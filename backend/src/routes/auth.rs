use axum::{Json, extract::State, http::StatusCode};
use chrono::{DateTime, Utc};
use jgexpenses_domain::GroupEvent;
use serde::{Deserialize, Serialize};

use crate::{
    auth::AuthenticatedUser,
    error::{ApiError, BadRequestBody, ConflictBody, UnauthorizedBody},
    state::AppState,
    store::{BankInboxItem, GroupSummary, MemberSummary},
};

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct AuthConfigResponse {
    pub oidc_enabled: bool,
    pub neon_auth_url: Option<String>,
    pub oidc_issuer: Option<String>,
    pub oidc_client_id: Option<String>,
    pub allow_dev_auth: bool,
    pub dev_users: Vec<MemberSummary>,
}

#[utoipa::path(
    get,
    path = "/v1/auth/config",
    tag = "Auth",
    responses(
        (status = 200, description = "Public client authentication configuration", body = AuthConfigResponse)
    )
)]
pub async fn auth_config(
    State(state): State<AppState>,
) -> Result<Json<AuthConfigResponse>, ApiError> {
    let dev_users = if state.allow_dev_auth {
        state.store.list_dev_users().await?
    } else {
        Vec::new()
    };

    Ok(Json(AuthConfigResponse {
        oidc_enabled: state.oidc.is_some(),
        neon_auth_url: state.neon_auth_url.clone(),
        oidc_issuer: state.oidc_issuer.clone(),
        oidc_client_id: state.oidc_client_id.clone(),
        allow_dev_auth: state.allow_dev_auth,
        dev_users,
    }))
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, utoipa::ToSchema)]
pub struct UserProfileResponse {
    pub user_id: uuid::Uuid,
    pub display_name: String,
    pub email: String,
    pub needs_display_name: bool,
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
pub struct UpdateProfileRequest {
    pub display_name: String,
}

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct ExportedGroup {
    pub group: GroupSummary,
    pub events: Vec<GroupEvent>,
}

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct AccountExportResponse {
    pub exported_at: DateTime<Utc>,
    pub profile: MemberSummary,
    pub groups: Vec<ExportedGroup>,
    pub bank_inbox: Vec<BankInboxItem>,
}

#[utoipa::path(
    get,
    path = "/v1/me",
    tag = "Auth",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    responses(
        (status = 200, description = "Authenticated user profile", body = UserProfileResponse),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody)
    )
)]
pub async fn me(user: AuthenticatedUser) -> Json<UserProfileResponse> {
    Json(UserProfileResponse {
        user_id: user.user_id,
        display_name: user.display_name,
        email: user.email,
        needs_display_name: user.needs_display_name,
    })
}

#[utoipa::path(
    patch,
    path = "/v1/me",
    tag = "Auth",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    request_body = UpdateProfileRequest,
    responses(
        (status = 200, description = "Display name updated", body = UserProfileResponse),
        (status = 400, description = "Invalid display name", body = BadRequestBody),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody)
    )
)]
pub async fn update_me(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Json(req): Json<UpdateProfileRequest>,
) -> Result<Json<UserProfileResponse>, ApiError> {
    let display_name = req.display_name.trim().to_string();
    if display_name.is_empty() {
        return Err(ApiError::BadRequest(
            "display name must not be empty".into(),
        ));
    }
    if display_name.chars().count() > 80 {
        return Err(ApiError::BadRequest(
            "display name must be 80 characters or fewer".into(),
        ));
    }
    let updated = state
        .store
        .update_display_name(user.user_id, display_name)
        .await?;
    Ok(Json(UserProfileResponse {
        user_id: updated.user_id,
        display_name: updated.display_name,
        email: updated.email,
        needs_display_name: false,
    }))
}

#[utoipa::path(
    get,
    path = "/v1/me/export",
    tag = "Auth",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    responses(
        (status = 200, description = "Exported user profile, groups, events, and bank inbox", body = AccountExportResponse),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody)
    )
)]
pub async fn export_me(
    State(state): State<AppState>,
    user: AuthenticatedUser,
) -> Result<Json<AccountExportResponse>, ApiError> {
    let fallback = MemberSummary {
        user_id: user.user_id,
        display_name: user.display_name,
        email: user.email,
    };
    let data = state.store.export_user_data(user.user_id, fallback).await?;
    Ok(Json(AccountExportResponse {
        exported_at: Utc::now(),
        profile: data.profile,
        groups: data
            .groups
            .into_iter()
            .map(|(group, events)| ExportedGroup { group, events })
            .collect(),
        bank_inbox: data.bank_inbox,
    }))
}

#[utoipa::path(
    delete,
    path = "/v1/me",
    tag = "Auth",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    responses(
        (status = 204, description = "Account deleted and anonymized in shared ledgers"),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 409, description = "Unsettled group balance prevents account deletion", body = ConflictBody)
    )
)]
pub async fn delete_me(
    State(state): State<AppState>,
    user: AuthenticatedUser,
) -> Result<StatusCode, ApiError> {
    state.store.delete_account(user.user_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use axum::{
        body::Body,
        http::{Request, StatusCode},
    };
    use chrono::Utc;
    use http_body_util::BodyExt;
    use jsonwebtoken::jwk::JwkSet;
    use jsonwebtoken::{Algorithm, EncodingKey, Header};
    use serde::Serialize;
    use serde_json::json;
    use sqlx::PgPool;
    use tower::ServiceExt;

    use super::{AccountExportResponse, AuthConfigResponse, UserProfileResponse};
    use crate::{oidc::OidcVerifier, routes::build_router, state::AppState, store::dev_seed};

    const TEST_ED25519_PKCS8_DER: &[u8] = &[
        0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04,
        0x20, 0x9d, 0x61, 0xb1, 0x9d, 0xef, 0xfd, 0x5a, 0x60, 0xba, 0x84, 0x4a, 0xf4, 0x92, 0xec,
        0x2c, 0xc4, 0x44, 0x49, 0xc5, 0x69, 0x7b, 0x32, 0x69, 0x19, 0x70, 0x3b, 0xac, 0x03, 0x1c,
        0xae, 0x7f, 0x60,
    ];
    const TEST_ED25519_X: &str = "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo";

    #[derive(Serialize)]
    struct Claims<'a> {
        sub: &'a str,
        iss: &'a str,
        aud: &'a str,
        exp: usize,
        email: &'a str,
        name: &'a str,
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn auth_config_exposes_dev_and_neon_auth_settings(pool: PgPool) {
        let app = build_router(AppState::for_seeded_tests(pool.clone()).await);

        let cfg_resp = app
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/v1/auth/config")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(cfg_resp.status(), StatusCode::OK);
        let cfg_bytes = cfg_resp.into_body().collect().await.unwrap().to_bytes();
        let cfg: AuthConfigResponse = serde_json::from_slice(&cfg_bytes).unwrap();
        assert!(!cfg.oidc_enabled);
        assert!(cfg.neon_auth_url.is_none());
        assert!(cfg.allow_dev_auth);
        assert_eq!(cfg.dev_users.len(), 6);

        let jwks: JwkSet = serde_json::from_value(json!({
            "keys": [{
                "kty": "OKP",
                "crv": "Ed25519",
                "alg": "EdDSA",
                "use": "sig",
                "kid": "k1",
                "x": TEST_ED25519_X
            }]
        }))
        .unwrap();
        let mut oidc_state = AppState::for_tests_with_pool(pool);
        {
            let inner = oidc_state.inner_mut();
            inner.allow_dev_auth = false;
            inner.neon_auth_url = Some("https://auth.example.com/neondb/auth".into());
            inner.oidc_issuer = Some("https://auth.example.com".into());
            inner.oidc_client_id = Some("jgexpenses-web".into());
            inner.oidc = Some(OidcVerifier::from_static_jwks(
                "https://auth.example.com".into(),
                Some("jgexpenses-web".into()),
                jwks,
            ));
        }

        let neon_cfg_resp = build_router(oidc_state)
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/v1/auth/config")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(neon_cfg_resp.status(), StatusCode::OK);
        let neon_cfg_bytes = neon_cfg_resp
            .into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes();
        let neon_cfg: AuthConfigResponse = serde_json::from_slice(&neon_cfg_bytes).unwrap();
        assert!(neon_cfg.oidc_enabled);
        assert_eq!(
            neon_cfg.neon_auth_url.as_deref(),
            Some("https://auth.example.com/neondb/auth")
        );
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn me_supports_dev_and_oidc_bearer_tokens(pool: PgPool) {
        let app = build_router(AppState::for_seeded_tests(pool.clone()).await);

        let me_resp = app
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/v1/me")
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(me_resp.status(), StatusCode::OK);
        let me_bytes = me_resp.into_body().collect().await.unwrap().to_bytes();
        let me: UserProfileResponse = serde_json::from_slice(&me_bytes).unwrap();
        assert_eq!(me.display_name, "Joshua Gawley");
        assert!(!me.needs_display_name);

        // OIDC mode provisions user via /v1/me using Bearer JWT.
        let jwks: JwkSet = serde_json::from_value(json!({
            "keys": [{
                "kty": "OKP",
                "crv": "Ed25519",
                "alg": "EdDSA",
                "use": "sig",
                "kid": "k1",
                "x": TEST_ED25519_X
            }]
        }))
        .unwrap();
        let mut oidc_state = AppState::for_tests_with_pool(pool);
        {
            let inner = oidc_state.inner_mut();
            inner.allow_dev_auth = false;
            inner.oidc_issuer = Some("https://auth.example.com".into());
            inner.oidc_client_id = Some("jgexpenses-web".into());
            inner.oidc = Some(OidcVerifier::from_static_jwks(
                "https://auth.example.com".into(),
                Some("jgexpenses-web".into()),
                jwks,
            ));
        }
        let oidc_app = build_router(oidc_state);

        let mut header = Header::new(Algorithm::EdDSA);
        header.kid = Some("k1".into());
        let token = jsonwebtoken::encode(
            &header,
            &Claims {
                sub: "oidc|alice",
                iss: "https://auth.example.com",
                aud: "jgexpenses-web",
                exp: usize::try_from(Utc::now().timestamp() + 300).unwrap_or(0),
                email: "alice@example.com",
                name: "Alice Smith",
            },
            &EncodingKey::from_ed_der(TEST_ED25519_PKCS8_DER),
        )
        .unwrap();

        let oidc_me = oidc_app
            .clone()
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/v1/me")
                    .header("authorization", format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(oidc_me.status(), StatusCode::OK);
        let oidc_bytes = oidc_me.into_body().collect().await.unwrap().to_bytes();
        let alice: UserProfileResponse = serde_json::from_slice(&oidc_bytes).unwrap();
        assert_eq!(alice.display_name, "Alice Smith");
        assert_eq!(alice.email, "alice@example.com");
        assert!(!alice.needs_display_name);

        // Blank-name OTP JWT falls back to email prefix and flags needs_display_name until updated.
        let blank_token = jsonwebtoken::encode(
            &header,
            &Claims {
                sub: "oidc|megan-otp",
                iss: "https://auth.example.com",
                aud: "jgexpenses-web",
                exp: usize::try_from(Utc::now().timestamp() + 300).unwrap_or(0),
                email: "megan.otp@example.com",
                name: "",
            },
            &EncodingKey::from_ed_der(TEST_ED25519_PKCS8_DER),
        )
        .unwrap();

        let blank_me = oidc_app
            .clone()
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/v1/me")
                    .header("authorization", format!("Bearer {blank_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(blank_me.status(), StatusCode::OK);
        let blank_profile: UserProfileResponse =
            serde_json::from_slice(&blank_me.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(blank_profile.display_name, "megan.otp");
        assert!(blank_profile.needs_display_name);

        let completed = oidc_app
            .clone()
            .oneshot(
                Request::builder()
                    .method("PATCH")
                    .uri("/v1/me")
                    .header("authorization", format!("Bearer {blank_token}"))
                    .header("content-type", "application/json")
                    .body(Body::from(r#"{"display_name":"Megan S"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(completed.status(), StatusCode::OK);
        let completed_profile: UserProfileResponse =
            serde_json::from_slice(&completed.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(completed_profile.display_name, "Megan S");
        assert!(!completed_profile.needs_display_name);

        let after_me = oidc_app
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/v1/me")
                    .header("authorization", format!("Bearer {blank_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(after_me.status(), StatusCode::OK);
        let after_profile: UserProfileResponse =
            serde_json::from_slice(&after_me.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(after_profile.display_name, "Megan S");
        assert!(!after_profile.needs_display_name);
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn update_export_and_delete_me_routes(pool: PgPool) {
        let app = build_router(AppState::for_seeded_tests(pool).await);

        let bad_rename = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("PATCH")
                    .uri("/v1/me")
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_SPLODGE)
                    .body(Body::from(r#"{"display_name":"  "}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(bad_rename.status(), StatusCode::BAD_REQUEST);

        let rename_ok = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("PATCH")
                    .uri("/v1/me")
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_SPLODGE)
                    .body(Body::from(r#"{"display_name":"Splodge Renamed"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(rename_ok.status(), StatusCode::OK);
        let updated: UserProfileResponse =
            serde_json::from_slice(&rename_ok.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(updated.display_name, "Splodge Renamed");
        assert!(!updated.needs_display_name);

        let export_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/v1/me/export")
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(export_resp.status(), StatusCode::OK);
        let export: AccountExportResponse =
            serde_json::from_slice(&export_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(export.profile.display_name, "Joshua Gawley");
        assert_eq!(export.groups.len(), 3);
        assert_eq!(export.bank_inbox.len(), 3);

        // Delete Splodge (settled across Coakheads with 0 balance).
        let del_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("DELETE")
                    .uri("/v1/me")
                    .header("x-dev-user-id", dev_seed::USER_SPLODGE)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(del_resp.status(), StatusCode::NO_CONTENT);

        // Deleted dev user is rejected with 401 on subsequent requests.
        let after_del = app
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/v1/me")
                    .header("x-dev-user-id", dev_seed::USER_SPLODGE)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(after_del.status(), StatusCode::UNAUTHORIZED);
    }
}
