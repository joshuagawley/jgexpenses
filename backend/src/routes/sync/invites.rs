use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    auth::AuthenticatedUser,
    error::{ApiError, BadRequestBody, ForbiddenBody, NotFoundBody, UnauthorizedBody},
    state::AppState,
    store::{GroupInvite, GroupSummary},
};

#[derive(Debug, Deserialize, utoipa::ToSchema)]
pub struct CreateInviteRequest {
    pub expires_in_hours: Option<i64>,
}

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct ListInvitesResponse {
    pub invites: Vec<GroupInvite>,
}

#[utoipa::path(
    post,
    path = "/v1/groups/{group_id}/invites",
    tag = "Groups",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier")
    ),
    request_body = CreateInviteRequest,
    responses(
        (status = 201, description = "Shareable invite link created", body = GroupInvite),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a member of this group", body = ForbiddenBody),
        (status = 404, description = "Group not found", body = NotFoundBody)
    )
)]
pub async fn create_group_invite(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(group_id): Path<Uuid>,
    body: Option<Json<CreateInviteRequest>>,
) -> Result<(StatusCode, Json<GroupInvite>), ApiError> {
    let hours = body.and_then(|b| b.0.expires_in_hours).unwrap_or(168);
    let invite = state
        .store
        .create_invite(group_id, user.user_id, hours)
        .await?;
    Ok((StatusCode::CREATED, Json(invite)))
}

#[utoipa::path(
    post,
    path = "/v1/invites/{code}/join",
    tag = "Groups",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    params(
        ("code" = String, Path, description = "Invite code")
    ),
    responses(
        (status = 200, description = "Joined group via invite code", body = GroupSummary),
        (status = 400, description = "Invite code has expired", body = BadRequestBody),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 404, description = "Invite code not found", body = NotFoundBody)
    )
)]
pub async fn join_group_invite(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(code): Path<String>,
) -> Result<Json<GroupSummary>, ApiError> {
    let summary = state.store.join_by_invite(&code, user.user_id).await?;
    Ok(Json(summary))
}

#[utoipa::path(
    get,
    path = "/v1/groups/{group_id}/invites",
    tag = "Groups",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier")
    ),
    responses(
        (status = 200, description = "Active group invite links", body = ListInvitesResponse),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a member of this group", body = ForbiddenBody),
        (status = 404, description = "Group not found", body = NotFoundBody)
    )
)]
pub async fn list_group_invites(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(group_id): Path<Uuid>,
) -> Result<Json<ListInvitesResponse>, ApiError> {
    let invites = state
        .store
        .list_active_invites(group_id, user.user_id)
        .await?;
    Ok(Json(ListInvitesResponse { invites }))
}

#[utoipa::path(
    delete,
    path = "/v1/groups/{group_id}/invites/{code}",
    tag = "Groups",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier"),
        ("code" = String, Path, description = "Invite code")
    ),
    responses(
        (status = 204, description = "Invite link revoked"),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a member of this group", body = ForbiddenBody),
        (status = 404, description = "Group or invite link not found", body = NotFoundBody)
    )
)]
pub async fn revoke_group_invite(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path((group_id, code)): Path<(Uuid, String)>,
) -> Result<StatusCode, ApiError> {
    state
        .store
        .revoke_invite(group_id, user.user_id, &code)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
