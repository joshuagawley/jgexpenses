use axum::{Json, extract::State, http::StatusCode};
use chrono::{DateTime, Utc};
use jgexpenses_domain::GroupEvent;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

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
    #[schema(ignore)]
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub allow_dev_auth: bool,
    #[schema(ignore)]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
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
    security(("bearer_auth" = [])),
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
    security(("bearer_auth" = [])),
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
    security(("bearer_auth" = [])),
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
    security(("bearer_auth" = [])),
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
    let groups = state.store.list_groups(user.user_id).await?;
    let group_ids: Vec<Uuid> = groups.iter().map(|g| g.group_id).collect();
    state
        .fetch_due_rates_for_groups(&group_ids, Utc::now())
        .await?;
    state.store.delete_account(user.user_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests;
