use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use uuid::Uuid;

use crate::{error::ApiError, state::AppState};

/// Authenticated principal extracted from a verified OIDC JWT (or local dev header).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuthenticatedUser {
    pub user_id: Uuid,
    pub display_name: String,
    pub email: String,
}

impl FromRequestParts<AppState> for AuthenticatedUser {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        if let Some(auth_header) = parts
            .headers
            .get(axum::http::header::AUTHORIZATION)
            .and_then(|h| h.to_str().ok())
        {
            let token = auth_header
                .strip_prefix("Bearer ")
                .ok_or_else(|| ApiError::Unauthorized("expected Bearer token".into()))?;
            let verifier = state
                .oidc
                .as_ref()
                .ok_or_else(|| ApiError::Unauthorized("OIDC verifier not configured".into()))?;
            let claims = verifier.verify(token).await?;
            let email = claims
                .email
                .clone()
                .unwrap_or_else(|| format!("{}@oidc.local", claims.sub));
            let display_name = claims
                .name
                .or(claims.preferred_username)
                .or_else(|| email.split('@').next().map(ToOwned::to_owned))
                .unwrap_or_else(|| "User".into());
            let member = state
                .store
                .upsert_oidc_user(&claims.sub, &display_name, &email)
                .await?;
            return Ok(Self {
                user_id: member.user_id,
                display_name: member.display_name,
                email: member.email,
            });
        }

        if state.allow_dev_auth
            && let Some(raw) = parts.headers.get("x-dev-user-id")
        {
            let value = raw
                .to_str()
                .map_err(|_| ApiError::Unauthorized("invalid x-dev-user-id header".into()))?;
            let user_id = Uuid::parse_str(value)
                .map_err(|_| ApiError::Unauthorized("x-dev-user-id must be a UUID".into()))?;
            if let Some(member) = state.store.get_user_by_id(user_id).await? {
                return Ok(Self {
                    user_id: member.user_id,
                    display_name: member.display_name,
                    email: member.email,
                });
            }
            return Ok(Self {
                user_id,
                display_name: format!("Member {}", &user_id.to_string()[..8]),
                email: format!("{user_id}@local.jgexpenses"),
            });
        }

        Err(ApiError::Unauthorized(
            "missing Authorization or x-dev-user-id header".into(),
        ))
    }
}
