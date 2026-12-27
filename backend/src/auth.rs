use jgexpenses_domain::Problem;
use std::borrow::Cow;

use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use uuid::Uuid;

use crate::{error::ApiError, pg_store::UserLookup, state::AppState};

/// Authenticated principal extracted from a verified OIDC JWT (or local dev header).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuthenticatedUser {
    pub user_id: Uuid,
    pub display_name: String,
    pub email: String,
    pub needs_display_name: bool,
}

fn non_empty_trimmed(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|s| !s.is_empty())
}

async fn authenticate_bearer(
    auth_header: &str,
    state: &AppState,
) -> Result<AuthenticatedUser, ApiError> {
    let token = auth_header
        .strip_prefix("Bearer ")
        .ok_or_else(|| ApiError::Unauthorized("expected Bearer token".into()))?;
    let verifier = state
        .oidc
        .as_ref()
        .ok_or_else(|| ApiError::Unauthorized("OIDC verifier not configured".into()))?;
    let claims = verifier.verify(token).await?;
    let email = non_empty_trimmed(claims.email.as_deref())
        .map_or_else(|| format!("{}@oidc.local", claims.sub), str::to_owned);
    let idp_display_name = non_empty_trimmed(claims.name.as_deref())
        .or_else(|| non_empty_trimmed(claims.preferred_username.as_deref()));
    let has_idp_name = idp_display_name.is_some();
    let display_name: Cow<'_, str> = idp_display_name
        .or_else(|| non_empty_trimmed(email.split('@').next()))
        .map_or(Cow::Borrowed("User"), Cow::Borrowed);
    let account = state
        .store
        .upsert_oidc_user(&claims.sub, &display_name, &email, has_idp_name)
        .await?;
    Ok(AuthenticatedUser {
        user_id: account.summary.user_id,
        display_name: account.summary.display_name,
        email: account.summary.email,
        needs_display_name: account.needs_display_name,
    })
}

async fn authenticate_dev(
    raw: &axum::http::HeaderValue,
    state: &AppState,
) -> Result<AuthenticatedUser, ApiError> {
    let value = raw
        .to_str()
        .map_err(|_| ApiError::Unauthorized("invalid x-dev-user-id header".into()))?;
    let user_id = Uuid::parse_str(value)
        .map_err(|_| ApiError::Unauthorized("x-dev-user-id must be a UUID".into()))?;
    match state.store.lookup_user_by_id(user_id).await? {
        UserLookup::Active(member) => {
            return Ok(AuthenticatedUser {
                user_id: member.user_id,
                display_name: member.display_name,
                email: member.email,
                needs_display_name: false,
            });
        }
        UserLookup::Deleted => {
            return Err(ApiError::Unauthorized(Problem::AccountDeleted.into()));
        }
        UserLookup::NotFound => {}
    }
    let mut buf = Uuid::encode_buffer();
    let prefix = &user_id.hyphenated().encode_lower(&mut buf)[..8];
    Ok(AuthenticatedUser {
        user_id,
        display_name: format!("Member {prefix}"),
        email: format!("{user_id}@local.jgexpenses"),
        needs_display_name: false,
    })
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
            return authenticate_bearer(auth_header, state).await;
        }

        if state.allow_dev_auth
            && let Some(raw) = parts.headers.get("x-dev-user-id")
        {
            return authenticate_dev(raw, state).await;
        }

        Err(ApiError::Unauthorized(
            "missing Authorization or x-dev-user-id header".into(),
        ))
    }
}
