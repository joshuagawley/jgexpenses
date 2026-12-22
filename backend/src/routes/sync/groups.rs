use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use jgexpenses_domain::Currency;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    auth::AuthenticatedUser,
    error::{
        ApiError, BadRequestBody, ConflictBody, ForbiddenBody, NotFoundBody, UnauthorizedBody,
    },
    state::AppState,
    store::{GroupSummary, MemberSummary},
};

#[derive(Debug, Deserialize, utoipa::ToSchema)]
pub struct CreateGroupRequest {
    pub name: String,
    #[schema(value_type = String, example = "GBP")]
    pub base_currency: Currency,
    #[serde(default)]
    pub member_ids: Vec<Uuid>,
}

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct CreateGroupResponse {
    pub group_id: Uuid,
    pub name: String,
    #[schema(value_type = String, example = "GBP")]
    pub base_currency: Currency,
    pub members: Vec<MemberSummary>,
}

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct ListGroupsResponse {
    pub groups: Vec<GroupSummary>,
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
pub struct UpdateGroupRequest {
    pub name: String,
}

#[utoipa::path(
    get,
    path = "/v1/groups",
    tag = "Groups",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    responses(
        (status = 200, description = "Groups the authenticated user belongs to", body = ListGroupsResponse),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody)
    )
)]
pub async fn list_groups(
    State(state): State<AppState>,
    user: AuthenticatedUser,
) -> Result<Json<ListGroupsResponse>, ApiError> {
    let groups = state.store.list_groups(user.user_id).await?;
    Ok(Json(ListGroupsResponse { groups }))
}

#[utoipa::path(
    post,
    path = "/v1/groups",
    tag = "Groups",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    request_body = CreateGroupRequest,
    responses(
        (status = 201, description = "Group created", body = CreateGroupResponse),
        (status = 400, description = "Invalid group request", body = BadRequestBody),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody)
    )
)]
pub async fn create_group(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Json(req): Json<CreateGroupRequest>,
) -> Result<(StatusCode, Json<CreateGroupResponse>), ApiError> {
    let name = req.name.trim().to_string();
    if name.is_empty() {
        return Err(ApiError::BadRequest("group name must not be empty".into()));
    }
    let group_id = Uuid::now_v7();
    let summary = state
        .store
        .create_group(
            group_id,
            name,
            req.base_currency,
            user.user_id,
            req.member_ids,
        )
        .await?;
    state
        .fx_ingestor
        .ensure_fresh_for_currency_bg(req.base_currency);

    Ok((
        StatusCode::CREATED,
        Json(CreateGroupResponse {
            group_id: summary.group_id,
            name: summary.name,
            base_currency: summary.base_currency,
            members: summary.members,
        }),
    ))
}

#[utoipa::path(
    patch,
    path = "/v1/groups/{group_id}",
    tag = "Groups",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier")
    ),
    request_body = UpdateGroupRequest,
    responses(
        (status = 200, description = "Group updated", body = GroupSummary),
        (status = 400, description = "Invalid group name", body = BadRequestBody),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a member of this group", body = ForbiddenBody),
        (status = 404, description = "Group not found", body = NotFoundBody)
    )
)]
pub async fn update_group(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(group_id): Path<Uuid>,
    Json(req): Json<UpdateGroupRequest>,
) -> Result<Json<GroupSummary>, ApiError> {
    let name = req.name.trim().to_string();
    if name.is_empty() {
        return Err(ApiError::BadRequest("group name must not be empty".into()));
    }
    if name.chars().count() > 80 {
        return Err(ApiError::BadRequest(
            "group name must be 80 characters or fewer".into(),
        ));
    }
    let summary = state
        .store
        .rename_group(group_id, user.user_id, name)
        .await?;
    Ok(Json(summary))
}

#[utoipa::path(
    delete,
    path = "/v1/groups/{group_id}",
    tag = "Groups",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier")
    ),
    responses(
        (status = 204, description = "Group deleted"),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a member of this group", body = ForbiddenBody),
        (status = 404, description = "Group not found", body = NotFoundBody),
        (status = 409, description = "Group has unsettled balances", body = ConflictBody)
    )
)]
pub async fn delete_group(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(group_id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    state.store.delete_group(group_id, user.user_id).await?;
    Ok(StatusCode::NO_CONTENT)
}
