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
    error::{ApiError, BadRequestBody, ForbiddenBody, NotFoundBody, UnauthorizedBody},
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
    let response = state
        .store
        .sync_group(group_id, user.user_id, req.last_seq, req.commands)
        .await?;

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

        let sync_payload = serde_json::to_vec(&SyncRequest {
            group_id: created.group_id,
            last_seq: 0,
            commands: vec![event.clone(), event], // duplicate tests idempotency
        })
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
        let forbidden_payload = serde_json::to_vec(&SyncRequest {
            group_id: created.group_id,
            last_seq: 0,
            commands: vec![],
        })
        .unwrap();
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

        let payload = serde_json::to_vec(&SyncRequest {
            group_id: twins_id,
            last_seq: 2,
            commands: vec![bad_event.clone(), valid_event.clone()],
        })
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
        let mismatch_payload = serde_json::to_vec(&SyncRequest {
            group_id: Uuid::now_v7(),
            last_seq: 0,
            commands: vec![],
        })
        .unwrap();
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
}
