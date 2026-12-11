use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use uuid::Uuid;

use crate::{error::ApiError, state::AppState};

/// Authenticated principal extracted from a verified OIDC JWT (or local dev header).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AuthenticatedUser {
    pub user_id: Uuid,
}

impl FromRequestParts<AppState> for AuthenticatedUser {
    type Rejection = ApiError;

    #[allow(clippy::unused_async_trait_impl)]
    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        if state.allow_dev_auth
            && let Some(raw) = parts.headers.get("x-dev-user-id")
        {
            let value = raw
                .to_str()
                .map_err(|_| ApiError::Unauthorized("invalid x-dev-user-id header".into()))?;
            let user_id = Uuid::parse_str(value)
                .map_err(|_| ApiError::Unauthorized("x-dev-user-id must be a UUID".into()))?;
            return Ok(Self { user_id });
        }

        let auth_header = parts
            .headers
            .get(axum::http::header::AUTHORIZATION)
            .and_then(|h| h.to_str().ok())
            .ok_or_else(|| ApiError::Unauthorized("missing Authorization header".into()))?;

        let _token = auth_header
            .strip_prefix("Bearer ")
            .ok_or_else(|| ApiError::Unauthorized("expected Bearer token".into()))?;

        // Phase 1 follow-up: validate RS256/ES256 signature against cached OIDC JWKS keys.
        Err(ApiError::Unauthorized(
            "OIDC JWKS verifier not yet configured".into(),
        ))
    }
}
