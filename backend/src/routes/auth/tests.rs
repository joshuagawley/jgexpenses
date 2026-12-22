use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use chrono::Utc;
use jsonwebtoken::jwk::JwkSet;
use jsonwebtoken::{Algorithm, EncodingKey, Header};
use serde::Serialize;
use serde_json::json;
use sqlx::PgPool;
use tower::ServiceExt;

use super::{AccountExportResponse, AuthConfigResponse, UserProfileResponse};
use crate::{
    oidc::OidcVerifier,
    routes::{
        build_router,
        test_support::{get, json, send, send_json},
    },
    state::AppState,
    store::dev_seed,
};

const TEST_ED25519_PKCS8_DER: &[u8] = &[
    0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
    0x9d, 0x61, 0xb1, 0x9d, 0xef, 0xfd, 0x5a, 0x60, 0xba, 0x84, 0x4a, 0xf4, 0x92, 0xec, 0x2c, 0xc4,
    0x44, 0x49, 0xc5, 0x69, 0x7b, 0x32, 0x69, 0x19, 0x70, 0x3b, 0xac, 0x03, 0x1c, 0xae, 0x7f, 0x60,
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

    let cfg_resp = get(&app, "/v1/auth/config").await;
    assert_eq!(cfg_resp.status(), StatusCode::OK);
    let cfg: AuthConfigResponse = json(cfg_resp).await;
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

    let neon_cfg_resp = get(&build_router(oidc_state), "/v1/auth/config").await;
    assert_eq!(neon_cfg_resp.status(), StatusCode::OK);
    let neon_cfg: AuthConfigResponse = json(neon_cfg_resp).await;
    assert!(neon_cfg.oidc_enabled);
    assert_eq!(
        neon_cfg.neon_auth_url.as_deref(),
        Some("https://auth.example.com/neondb/auth")
    );
}

#[sqlx::test(migrations = "./migrations")]
async fn me_supports_dev_and_oidc_bearer_tokens(pool: PgPool) {
    let app = build_router(AppState::for_seeded_tests(pool.clone()).await);

    let me_resp = send(&app, "GET", "/v1/me", dev_seed::USER_JOSHUA).await;
    assert_eq!(me_resp.status(), StatusCode::OK);
    let me: UserProfileResponse = json(me_resp).await;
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
    let alice: UserProfileResponse = json(oidc_me).await;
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
    let blank_profile: UserProfileResponse = json(blank_me).await;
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
    let completed_profile: UserProfileResponse = json(completed).await;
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
    let after_profile: UserProfileResponse = json(after_me).await;
    assert_eq!(after_profile.display_name, "Megan S");
    assert!(!after_profile.needs_display_name);
}

#[sqlx::test(migrations = "./migrations")]
async fn update_export_and_delete_me_routes(pool: PgPool) {
    let app = build_router(AppState::for_seeded_tests(pool).await);

    let bad_rename = send_json(
        &app,
        "PATCH",
        "/v1/me",
        dev_seed::USER_SPLODGE,
        r#"{"display_name":"  "}"#,
    )
    .await;
    assert_eq!(bad_rename.status(), StatusCode::BAD_REQUEST);

    let rename_ok = send_json(
        &app,
        "PATCH",
        "/v1/me",
        dev_seed::USER_SPLODGE,
        r#"{"display_name":"Splodge Renamed"}"#,
    )
    .await;
    assert_eq!(rename_ok.status(), StatusCode::OK);
    let updated: UserProfileResponse = json(rename_ok).await;
    assert_eq!(updated.display_name, "Splodge Renamed");
    assert!(!updated.needs_display_name);

    let export_resp = send(&app, "GET", "/v1/me/export", dev_seed::USER_JOSHUA).await;
    assert_eq!(export_resp.status(), StatusCode::OK);
    let export: AccountExportResponse = json(export_resp).await;
    assert_eq!(export.profile.display_name, "Joshua Gawley");
    assert_eq!(export.groups.len(), 3);
    assert_eq!(export.bank_inbox.len(), 3);

    // Delete Splodge (settled across Coakheads with 0 balance).
    let del_resp = send(&app, "DELETE", "/v1/me", dev_seed::USER_SPLODGE).await;
    assert_eq!(del_resp.status(), StatusCode::NO_CONTENT);

    // Deleted dev user is rejected with 401 on subsequent requests.
    let after_del = send(&app, "GET", "/v1/me", dev_seed::USER_SPLODGE).await;
    assert_eq!(after_del.status(), StatusCode::UNAUTHORIZED);
}
