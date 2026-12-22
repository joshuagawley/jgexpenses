mod groups;
mod invites;
mod members;
#[cfg(test)]
mod tests;

pub use groups::*;
pub use invites::*;
pub use members::*;

use axum::{
    Json,
    extract::{Path, State},
};
use jgexpenses_domain::{SyncRequest, SyncResponse};
use uuid::Uuid;

use crate::{
    auth::AuthenticatedUser,
    error::{ApiError, BadRequestBody, ForbiddenBody, NotFoundBody, UnauthorizedBody},
    state::AppState,
};

#[utoipa::path(
    post,
    path = "/v1/groups/{group_id}/sync",
    tag = "Groups",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier")
    ),
    request_body = SyncRequest,
    responses(
        (status = 200, description = "Events synced idempotently with per-command outcomes and delta returned", body = SyncResponse),
        (status = 400, description = "Request body group_id does not match URL path", body = BadRequestBody),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a member of this group", body = ForbiddenBody),
        (status = 404, description = "Group not found", body = NotFoundBody)
    )
)]
pub async fn sync_group(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(group_id): Path<Uuid>,
    Json(req): Json<SyncRequest>,
) -> Result<Json<SyncResponse>, ApiError> {
    if req.group_id != group_id {
        return Err(ApiError::BadRequest(
            "request body group_id does not match URL path".into(),
        ));
    }
    let response = state.store.sync_group(user.user_id, req).await?;

    Ok(Json(response))
}
