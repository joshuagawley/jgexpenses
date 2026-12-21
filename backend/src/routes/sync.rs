use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use jgexpenses_domain::{Currency, SyncRequest, SyncResponse};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    auth::AuthenticatedUser,
    error::{
        ApiError, BadRequestBody, ConflictBody, ForbiddenBody, NotFoundBody, UnauthorizedBody,
    },
    state::AppState,
    store::{GroupInvite, GroupSummary, MemberSummary},
};

#[derive(Debug, Deserialize, utoipa::ToSchema)]
pub struct AddMemberRequest {
    pub email: String,
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
pub struct CreateInviteRequest {
    pub expires_in_hours: Option<i64>,
}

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

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct RemoveMemberResponse {
    pub group_deleted: bool,
    pub group: Option<GroupSummary>,
}

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct ListInvitesResponse {
    pub invites: Vec<GroupInvite>,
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

#[utoipa::path(
    post,
    path = "/v1/groups/{group_id}/members",
    tag = "Groups",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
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
        return Err(ApiError::BadRequest("enter a valid email address".into()));
    }
    let summary = state
        .store
        .add_member_by_email(group_id, user.user_id, email)
        .await?;
    Ok(Json(summary))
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

#[utoipa::path(
    delete,
    path = "/v1/groups/{group_id}/members/{user_id}",
    tag = "Groups",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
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
    let group = state
        .store
        .remove_member(group_id, user.user_id, target_user_id)
        .await?;
    Ok(Json(RemoveMemberResponse {
        group_deleted: group.is_none(),
        group,
    }))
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

#[cfg(test)]
mod tests {
    use axum::{
        body::Body,
        http::{Request, StatusCode},
    };
    use chrono::{NaiveDate, Utc};
    use http_body_util::BodyExt;
    use jgexpenses_domain::{
        Decimal, EventKind, FxSnapshot, FxSource, GroupEvent, Money, SplitShare,
    };
    use sqlx::PgPool;
    use tower::ServiceExt;

    use jgexpenses_domain::CommandResult;

    use super::*;
    use crate::{routes::build_router, store::dev_seed};

    #[sqlx::test(migrations = "./migrations")]
    async fn create_group_and_sync_events_idempotently(pool: PgPool) {
        let app = build_router(AppState::for_seeded_tests(pool).await);
        let user_id = Uuid::now_v7();

        let create_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/v1/groups")
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", user_id.to_string())
                    .body(Body::from(r#"{"name":"Flat 4B","base_currency":"GBP"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(create_resp.status(), StatusCode::CREATED);
        let body = create_resp.into_body().collect().await.unwrap().to_bytes();
        let created: CreateGroupResponse = serde_json::from_slice(&body).unwrap();

        let event = GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: created.group_id,
            seq: None,
            actor_id: user_id,
            created_at: Utc::now(),
            kind: EventKind::ExpenseCreated {
                occurred_on: None,
                expense_id: Uuid::now_v7(),
                description: "Sainsburys".into(),
                paid_by: user_id,
                original_amount: Money::new(1500, Currency::GBP),
                fx_snapshot: FxSnapshot {
                    rate_date: NaiveDate::from_ymd_opt(2026, 12, 11).unwrap(),
                    rate: Decimal::ONE,
                    source: FxSource::DailyOfficial,
                    base_currency: Currency::GBP,
                    base_amount_minor: 1500,
                },
                splits: vec![SplitShare {
                    user_id,
                    amount_minor: 1500,
                }],
            },
        };

        let sync_payload = serde_json::to_vec(&SyncRequest::new(
            created.group_id,
            0,
            vec![event.clone(), event], // duplicate tests idempotency
        ))
        .unwrap();

        let sync_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/groups/{}/sync", created.group_id))
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", user_id.to_string())
                    .body(Body::from(sync_payload))
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(sync_resp.status(), StatusCode::OK);
        let sync_bytes = sync_resp.into_body().collect().await.unwrap().to_bytes();
        let synced: SyncResponse = serde_json::from_slice(&sync_bytes).unwrap();
        assert_eq!(synced.new_seq, 2);
        assert_eq!(synced.events.len(), 2);
        assert_eq!(synced.fx_rates.len(), 2);
        assert_eq!(synced.results.len(), 2);
        assert!(matches!(
            synced.results[0],
            CommandResult::Accepted { seq: 2, .. }
        ));
        assert!(matches!(
            synced.results[1],
            CommandResult::Accepted { seq: 2, .. }
        ));

        // Non-member cannot sync the group.
        let outsider = Uuid::now_v7();
        let forbidden_payload =
            serde_json::to_vec(&SyncRequest::new(created.group_id, 0, vec![])).unwrap();
        let forbidden_resp = app
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/groups/{}/sync", created.group_id))
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", outsider.to_string())
                    .body(Body::from(forbidden_payload))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(forbidden_resp.status(), StatusCode::FORBIDDEN);
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn list_groups_returns_only_callers_groups(pool: PgPool) {
        let app = build_router(AppState::for_seeded_tests(pool).await);

        let joshua_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/v1/groups")
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(joshua_resp.status(), StatusCode::OK);
        let bytes = joshua_resp.into_body().collect().await.unwrap().to_bytes();
        let listed: ListGroupsResponse = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(listed.groups.len(), 3);

        // Nicholas is only in Twins.
        let nick_resp = app
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/v1/groups")
                    .header("x-dev-user-id", dev_seed::USER_NICHOLAS)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(nick_resp.status(), StatusCode::OK);
        let nick_bytes = nick_resp.into_body().collect().await.unwrap().to_bytes();
        let nick_listed: ListGroupsResponse = serde_json::from_slice(&nick_bytes).unwrap();
        assert_eq!(nick_listed.groups.len(), 1);
        assert_eq!(nick_listed.groups[0].name, "Twins");
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn invites_and_add_by_email_add_members_dynamically(pool: PgPool) {
        let app = build_router(AppState::for_seeded_tests(pool).await);

        // Joshua creates a new holiday group.
        let created_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/v1/groups")
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::from(
                        r#"{"name":"Lisbon Trip","base_currency":"GBP"}"#,
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(created_resp.status(), StatusCode::CREATED);
        let created: CreateGroupResponse =
            serde_json::from_slice(&created_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();

        // Add Megan by email.
        let add_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/groups/{}/members", created.group_id))
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::from(r#"{"email":"megan@example.com"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(add_resp.status(), StatusCode::OK);
        let updated: GroupSummary =
            serde_json::from_slice(&add_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(updated.members.len(), 2);

        // Unknown email returns 404.
        let missing_email = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/groups/{}/members", created.group_id))
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::from(r#"{"email":"stranger@example.com"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(missing_email.status(), StatusCode::NOT_FOUND);

        // Non-member cannot add members.
        let non_member_add = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/groups/{}/members", created.group_id))
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_DOM)
                    .body(Body::from(r#"{"email":"dom@example.com"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(non_member_add.status(), StatusCode::FORBIDDEN);

        // Joshua generates a shareable invite link; Nicholas joins using it.
        let inv_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/groups/{}/invites", created.group_id))
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::from(r#"{"expires_in_hours":24}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(inv_resp.status(), StatusCode::CREATED);
        let invite: GroupInvite =
            serde_json::from_slice(&inv_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();

        let join_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/invites/{}/join", invite.code))
                    .header("x-dev-user-id", dev_seed::USER_NICHOLAS)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(join_resp.status(), StatusCode::OK);
        let joined: GroupSummary =
            serde_json::from_slice(&join_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(joined.members.len(), 3);
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn sync_reports_per_command_rejections_without_blocking_valid_events(pool: PgPool) {
        let app = build_router(AppState::for_seeded_tests(pool).await);
        let joshua_id = Uuid::parse_str(dev_seed::USER_JOSHUA).unwrap();
        let twins_id = Uuid::parse_str(dev_seed::GROUP_TWINS).unwrap();

        let bad_event = GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: twins_id,
            seq: None,
            actor_id: joshua_id,
            created_at: Utc::now(),
            kind: EventKind::ExpenseCreated {
                occurred_on: None,
                expense_id: Uuid::now_v7(),
                description: "Bad split".into(),
                paid_by: joshua_id,
                original_amount: Money::new(1000, Currency::GBP),
                fx_snapshot: FxSnapshot {
                    rate_date: NaiveDate::from_ymd_opt(2026, 12, 16).unwrap(),
                    rate: Decimal::ONE,
                    source: FxSource::DailyOfficial,
                    base_currency: Currency::GBP,
                    base_amount_minor: 1000,
                },
                splits: vec![SplitShare {
                    user_id: joshua_id,
                    amount_minor: 500,
                }],
            },
        };
        let valid_event = GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: twins_id,
            seq: None,
            actor_id: joshua_id,
            created_at: Utc::now(),
            kind: EventKind::ExpenseCreated {
                occurred_on: None,
                expense_id: Uuid::now_v7(),
                description: "Valid coffee".into(),
                paid_by: joshua_id,
                original_amount: Money::new(400, Currency::GBP),
                fx_snapshot: FxSnapshot {
                    rate_date: NaiveDate::from_ymd_opt(2026, 12, 16).unwrap(),
                    rate: Decimal::ONE,
                    source: FxSource::DailyOfficial,
                    base_currency: Currency::GBP,
                    base_amount_minor: 400,
                },
                splits: vec![SplitShare {
                    user_id: joshua_id,
                    amount_minor: 400,
                }],
            },
        };

        let payload = serde_json::to_vec(&SyncRequest::new(
            twins_id,
            2,
            vec![bad_event.clone(), valid_event.clone()],
        ))
        .unwrap();

        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/groups/{twins_id}/sync"))
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::from(payload))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        let synced: SyncResponse = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(synced.new_seq, 3);
        assert_eq!(synced.events.len(), 1);
        assert_eq!(synced.events[0].event_id, valid_event.event_id);
        assert_eq!(synced.results.len(), 2);
        assert!(matches!(
            &synced.results[0],
            CommandResult::Rejected { event_id, .. } if *event_id == bad_event.event_id
        ));
        assert!(matches!(
            &synced.results[1],
            CommandResult::Accepted { event_id, seq: 3 } if *event_id == valid_event.event_id
        ));

        // Framing mismatch on request body group_id vs path still returns 400.
        let mismatch_payload =
            serde_json::to_vec(&SyncRequest::new(Uuid::now_v7(), 0, vec![])).unwrap();
        let bad_resp = app
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/groups/{twins_id}/sync"))
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::from(mismatch_payload))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(bad_resp.status(), StatusCode::BAD_REQUEST);
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn rename_delete_group_remove_member_and_revoke_invite_routes(pool: PgPool) {
        let app = build_router(AppState::for_seeded_tests(pool).await);

        let create_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/v1/groups")
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::from(r#"{"name":"Old Name","base_currency":"GBP"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(create_resp.status(), StatusCode::CREATED);
        let created: CreateGroupResponse =
            serde_json::from_slice(&create_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();

        // Empty rename returns 400; non-member rename returns 403; member rename returns 200.
        let empty_rename = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("PATCH")
                    .uri(format!("/v1/groups/{}", created.group_id))
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::from(r#"{"name":"   "}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(empty_rename.status(), StatusCode::BAD_REQUEST);

        let outsider_rename = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("PATCH")
                    .uri(format!("/v1/groups/{}", created.group_id))
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_MEGAN)
                    .body(Body::from(r#"{"name":"Hacked"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(outsider_rename.status(), StatusCode::FORBIDDEN);

        let renamed_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("PATCH")
                    .uri(format!("/v1/groups/{}", created.group_id))
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::from(r#"{"name":"New Name"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(renamed_resp.status(), StatusCode::OK);
        let renamed: GroupSummary =
            serde_json::from_slice(&renamed_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(renamed.name, "New Name");

        // Create invite, list active invites, revoke it, verify join fails with 404.
        let inv_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/groups/{}/invites", created.group_id))
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::from(r#"{"expires_in_hours":24}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        let invite: GroupInvite =
            serde_json::from_slice(&inv_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();

        let list_inv_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri(format!("/v1/groups/{}/invites", created.group_id))
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(list_inv_resp.status(), StatusCode::OK);
        let listed_invites: ListInvitesResponse = serde_json::from_slice(
            &list_inv_resp
                .into_body()
                .collect()
                .await
                .unwrap()
                .to_bytes(),
        )
        .unwrap();
        assert_eq!(listed_invites.invites.len(), 1);
        assert_eq!(listed_invites.invites[0].code, invite.code);

        let revoke_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("DELETE")
                    .uri(format!(
                        "/v1/groups/{}/invites/{}",
                        created.group_id, invite.code
                    ))
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(revoke_resp.status(), StatusCode::NO_CONTENT);

        let revoked_join = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/invites/{}/join", invite.code))
                    .header("x-dev-user-id", dev_seed::USER_MEGAN)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(revoked_join.status(), StatusCode::NOT_FOUND);

        // Add Megan, add an expense so Megan owes Joshua, verify remove and delete return 409.
        app.clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/groups/{}/members", created.group_id))
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::from(r#"{"email":"megan@example.com"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();

        let joshua_id = Uuid::parse_str(dev_seed::USER_JOSHUA).unwrap();
        let megan_id = Uuid::parse_str(dev_seed::USER_MEGAN).unwrap();
        let exp = GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: created.group_id,
            seq: None,
            actor_id: joshua_id,
            created_at: Utc::now(),
            kind: EventKind::ExpenseCreated {
                occurred_on: None,
                expense_id: Uuid::now_v7(),
                description: "Coffee".into(),
                paid_by: joshua_id,
                original_amount: Money::new(600, Currency::GBP),
                fx_snapshot: FxSnapshot {
                    rate_date: NaiveDate::from_ymd_opt(2026, 12, 16).unwrap(),
                    rate: Decimal::ONE,
                    source: FxSource::DailyOfficial,
                    base_currency: Currency::GBP,
                    base_amount_minor: 600,
                },
                splits: vec![
                    SplitShare {
                        user_id: joshua_id,
                        amount_minor: 300,
                    },
                    SplitShare {
                        user_id: megan_id,
                        amount_minor: 300,
                    },
                ],
            },
        };
        let exp_payload =
            serde_json::to_vec(&SyncRequest::new(created.group_id, 2, vec![exp])).unwrap();
        app.clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/groups/{}/sync", created.group_id))
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::from(exp_payload))
                    .unwrap(),
            )
            .await
            .unwrap();

        let blocked_remove = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("DELETE")
                    .uri(format!(
                        "/v1/groups/{}/members/{}",
                        created.group_id, megan_id
                    ))
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(blocked_remove.status(), StatusCode::CONFLICT);

        let blocked_delete = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("DELETE")
                    .uri(format!("/v1/groups/{}", created.group_id))
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(blocked_delete.status(), StatusCode::CONFLICT);

        // Settle Megan's debt, then remove Megan and finally delete the settled group.
        let settle = GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: created.group_id,
            seq: None,
            actor_id: megan_id,
            created_at: Utc::now(),
            kind: EventKind::SettlementRecorded {
                settlement_id: Uuid::now_v7(),
                from_user: megan_id,
                to_user: joshua_id,
                base_amount_minor: 300,
                note: None,
                scheduled_settlement_id: None,
            },
        };
        let settle_payload =
            serde_json::to_vec(&SyncRequest::new(created.group_id, 3, vec![settle])).unwrap();
        app.clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/groups/{}/sync", created.group_id))
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_MEGAN)
                    .body(Body::from(settle_payload))
                    .unwrap(),
            )
            .await
            .unwrap();

        let remove_ok = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("DELETE")
                    .uri(format!(
                        "/v1/groups/{}/members/{}",
                        created.group_id, megan_id
                    ))
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(remove_ok.status(), StatusCode::OK);
        let removed_body: RemoveMemberResponse =
            serde_json::from_slice(&remove_ok.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert!(!removed_body.group_deleted);
        assert_eq!(removed_body.group.unwrap().members.len(), 1);

        // Delete remaining group explicitly (204).
        let delete_ok = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("DELETE")
                    .uri(format!("/v1/groups/{}", created.group_id))
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(delete_ok.status(), StatusCode::NO_CONTENT);

        // Removing the last member of a group auto-deletes it.
        let solo_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/v1/groups")
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::from(r#"{"name":"Solo","base_currency":"GBP"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        let solo: CreateGroupResponse =
            serde_json::from_slice(&solo_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        let last_leave = app
            .oneshot(
                Request::builder()
                    .method("DELETE")
                    .uri(format!(
                        "/v1/groups/{}/members/{}",
                        solo.group_id, joshua_id
                    ))
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(last_leave.status(), StatusCode::OK);
        let last_body: RemoveMemberResponse =
            serde_json::from_slice(&last_leave.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert!(last_body.group_deleted);
        assert!(last_body.group.is_none());
    }
}
