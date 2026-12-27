use axum::{
    Json,
    extract::{Path, State},
};
use chrono::Utc;
use jgexpenses_domain::Problem;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    auth::AuthenticatedUser,
    error::{
        ApiError, BadRequestBody, ConflictBody, ForbiddenBody, NotFoundBody, UnauthorizedBody,
    },
    state::AppState,
    store::GroupSummary,
};

#[derive(Debug, Deserialize, utoipa::ToSchema)]
pub struct AddMemberRequest {
    pub email: String,
}

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct RemoveMemberResponse {
    pub group_deleted: bool,
    pub group: Option<GroupSummary>,
}

#[utoipa::path(
    post,
    path = "/v1/groups/{group_id}/members",
    tag = "Groups",
    security(("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier")
    ),
    request_body = AddMemberRequest,
    responses(
        (status = 200, description = "Existing user added to group", body = GroupSummary),
        (status = 400, description = "Invalid email address", body = BadRequestBody),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a member of this group", body = ForbiddenBody),
        (status = 404, description = "Group or user email not found", body = NotFoundBody)
    )
)]
pub async fn add_group_member(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(group_id): Path<Uuid>,
    Json(req): Json<AddMemberRequest>,
) -> Result<Json<GroupSummary>, ApiError> {
    let email = req.email.trim();
    if email.is_empty() || !email.contains('@') {
        return Err(ApiError::BadRequest(Problem::InvalidEmail.into()));
    }
    let summary = state
        .store
        .add_member_by_email(group_id, user.user_id, email)
        .await?;
    Ok(Json(summary))
}

#[utoipa::path(
    delete,
    path = "/v1/groups/{group_id}/members/{user_id}",
    tag = "Groups",
    security(("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier"),
        ("user_id" = Uuid, Path, description = "User identifier to remove")
    ),
    responses(
        (status = 200, description = "Member removed or group deleted if last member left", body = RemoveMemberResponse),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a member of this group", body = ForbiddenBody),
        (status = 404, description = "Group or member not found", body = NotFoundBody),
        (status = 409, description = "Member has an unsettled balance", body = ConflictBody)
    )
)]
pub async fn remove_group_member(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path((group_id, target_user_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<RemoveMemberResponse>, ApiError> {
    state
        .store
        .verify_group_member(group_id, user.user_id)
        .await?;
    state
        .fetch_due_rates_for_groups(&[group_id], Utc::now())
        .await?;
    let group = state
        .store
        .remove_member(group_id, user.user_id, target_user_id)
        .await?;
    Ok(Json(RemoveMemberResponse {
        group_deleted: group.is_none(),
        group,
    }))
}
