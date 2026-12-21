use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
};
use chrono::{NaiveDate, Utc};
use jgexpenses_domain::{RecurrenceFrequency, ScheduledSettlementStatus};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    auth::AuthenticatedUser,
    error::{ApiError, BadRequestBody, ForbiddenBody, NotFoundBody, UnauthorizedBody},
    routes::fx::authorize_internal_scheduler,
    scheduled_settlements::{CreateScheduledSettlementInput, UpdateScheduledSettlementInput},
    state::AppState,
    store::ScheduledSettlement,
};

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct ListScheduledSettlementsResponse {
    pub scheduled_settlements: Vec<ScheduledSettlement>,
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
pub struct CreateScheduledSettlementRequest {
    pub from_user: Uuid,
    pub to_user: Uuid,
    pub base_amount_minor: i64,
    #[serde(default)]
    pub note: Option<String>,
    pub frequency: RecurrenceFrequency,
    #[serde(default)]
    pub start_date: Option<NaiveDate>,
    #[serde(default)]
    pub end_date: Option<NaiveDate>,
}

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct CreateScheduledSettlementResponse {
    pub scheduled_settlement: ScheduledSettlement,
    pub materialized_count: usize,
}

#[derive(Debug, Default, Deserialize, utoipa::ToSchema)]
pub struct UpdateScheduledSettlementRequest {
    #[serde(default)]
    pub from_user: Option<Uuid>,
    #[serde(default)]
    pub to_user: Option<Uuid>,
    #[serde(default)]
    pub base_amount_minor: Option<i64>,
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default)]
    pub frequency: Option<RecurrenceFrequency>,
    #[serde(default)]
    pub start_date: Option<NaiveDate>,
    #[serde(default)]
    pub end_date: Option<NaiveDate>,
    #[serde(default)]
    pub clear_end_date: bool,
    #[serde(default)]
    pub status: Option<ScheduledSettlementStatus>,
}

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct UpdateScheduledSettlementResponse {
    pub scheduled_settlement: ScheduledSettlement,
    pub materialized_count: usize,
}

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct RunScheduledSettlementsResponse {
    pub groups_processed: usize,
    pub settlements_recorded: usize,
}

#[utoipa::path(
    get,
    path = "/v1/groups/{group_id}/scheduled-settlements",
    tag = "Groups",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier")
    ),
    responses(
        (status = 200, description = "Scheduled settlements configured for this group", body = ListScheduledSettlementsResponse),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a member of this group", body = ForbiddenBody),
        (status = 404, description = "Group not found", body = NotFoundBody)
    )
)]
pub async fn list_scheduled_settlements(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(group_id): Path<Uuid>,
) -> Result<Json<ListScheduledSettlementsResponse>, ApiError> {
    let scheduled_settlements = state
        .store
        .list_scheduled_settlements(group_id, user.user_id, Utc::now())
        .await?;
    Ok(Json(ListScheduledSettlementsResponse {
        scheduled_settlements,
    }))
}

#[utoipa::path(
    post,
    path = "/v1/groups/{group_id}/scheduled-settlements",
    tag = "Groups",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier")
    ),
    request_body = CreateScheduledSettlementRequest,
    responses(
        (status = 201, description = "Scheduled settlement created", body = CreateScheduledSettlementResponse),
        (status = 400, description = "Invalid scheduled settlement", body = BadRequestBody),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a member of this group", body = ForbiddenBody),
        (status = 404, description = "Group not found", body = NotFoundBody)
    )
)]
pub async fn create_scheduled_settlement(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(group_id): Path<Uuid>,
    Json(req): Json<CreateScheduledSettlementRequest>,
) -> Result<(StatusCode, Json<CreateScheduledSettlementResponse>), ApiError> {
    let now = Utc::now();
    let input = CreateScheduledSettlementInput {
        from_user: req.from_user,
        to_user: req.to_user,
        base_amount_minor: req.base_amount_minor,
        note: req.note,
        frequency: req.frequency,
        start_date: req.start_date.unwrap_or_else(|| now.date_naive()),
        end_date: req.end_date,
    };
    let (scheduled_settlement, materialized_count) = state
        .store
        .create_scheduled_settlement(group_id, user.user_id, input, now)
        .await?;
    Ok((
        StatusCode::CREATED,
        Json(CreateScheduledSettlementResponse {
            scheduled_settlement,
            materialized_count,
        }),
    ))
}

#[utoipa::path(
    patch,
    path = "/v1/groups/{group_id}/scheduled-settlements/{schedule_id}",
    tag = "Groups",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier"),
        ("schedule_id" = Uuid, Path, description = "Scheduled settlement identifier")
    ),
    request_body = UpdateScheduledSettlementRequest,
    responses(
        (status = 200, description = "Scheduled settlement updated", body = UpdateScheduledSettlementResponse),
        (status = 400, description = "Invalid scheduled settlement update", body = BadRequestBody),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a member of this group", body = ForbiddenBody),
        (status = 404, description = "Group or scheduled settlement not found", body = NotFoundBody)
    )
)]
pub async fn update_scheduled_settlement(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path((group_id, schedule_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<UpdateScheduledSettlementRequest>,
) -> Result<Json<UpdateScheduledSettlementResponse>, ApiError> {
    let input = UpdateScheduledSettlementInput {
        from_user: req.from_user,
        to_user: req.to_user,
        base_amount_minor: req.base_amount_minor,
        note: req.note,
        frequency: req.frequency,
        start_date: req.start_date,
        end_date: req.end_date,
        clear_end_date: req.clear_end_date,
        status: req.status,
    };
    let (scheduled_settlement, materialized_count) = state
        .store
        .update_scheduled_settlement(group_id, schedule_id, user.user_id, input, Utc::now())
        .await?;
    Ok(Json(UpdateScheduledSettlementResponse {
        scheduled_settlement,
        materialized_count,
    }))
}

#[utoipa::path(
    delete,
    path = "/v1/groups/{group_id}/scheduled-settlements/{schedule_id}",
    tag = "Groups",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier"),
        ("schedule_id" = Uuid, Path, description = "Scheduled settlement identifier")
    ),
    responses(
        (status = 204, description = "Scheduled settlement deleted"),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a member of this group", body = ForbiddenBody),
        (status = 404, description = "Group or scheduled settlement not found", body = NotFoundBody)
    )
)]
pub async fn delete_scheduled_settlement(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path((group_id, schedule_id)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, ApiError> {
    state
        .store
        .delete_scheduled_settlement(group_id, schedule_id, user.user_id)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    post,
    path = "/v1/internal/scheduled-settlements/run",
    tag = "System",
    security(("bearer_auth" = [])),
    responses(
        (status = 200, description = "Materialized due scheduled settlements into group logs", body = RunScheduledSettlementsResponse),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody)
    )
)]
pub async fn run_scheduled_settlements(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<RunScheduledSettlementsResponse>, ApiError> {
    authorize_internal_scheduler(&headers, &state).await?;
    let (groups_processed, settlements_recorded) = state
        .store
        .materialize_all_due_scheduled_settlements(Utc::now())
        .await?;
    Ok(Json(RunScheduledSettlementsResponse {
        groups_processed,
        settlements_recorded,
    }))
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
        Currency, EventKind, GroupState, RecurrenceFrequency, ScheduledSettlementStatus,
        SyncRequest, SyncResponse,
    };
    use sqlx::PgPool;
    use tower::ServiceExt;
    use uuid::Uuid;

    use super::{
        CreateScheduledSettlementResponse, ListScheduledSettlementsResponse,
        RunScheduledSettlementsResponse, UpdateScheduledSettlementResponse,
    };
    use crate::{
        routes::build_router,
        scheduled_settlements::{CreateScheduledSettlementInput, UpdateScheduledSettlementInput},
        state::AppState,
        store::dev_seed,
    };

    #[sqlx::test(migrations = "./migrations")]
    async fn scheduled_settlement_crud_materializes_and_syncs(pool: PgPool) {
        let app = build_router(AppState::for_seeded_tests(pool).await);
        let twins = Uuid::parse_str(dev_seed::GROUP_TWINS).unwrap();
        let joshua = Uuid::parse_str(dev_seed::USER_JOSHUA).unwrap();
        let nicholas = Uuid::parse_str(dev_seed::USER_NICHOLAS).unwrap();
        let today = Utc::now().date_naive();

        // Create a monthly £20 scheduled settlement starting today -> materializes 1 event immediately.
        let create_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/groups/{twins}/scheduled-settlements"))
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::from(format!(
                        r#"{{"from_user":"{joshua}","to_user":"{nicholas}","base_amount_minor":2000,"note":"Rent transfer","frequency":"monthly","start_date":"{today}"}}"#
                    )))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(create_resp.status(), StatusCode::CREATED);
        let created: CreateScheduledSettlementResponse =
            serde_json::from_slice(&create_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(created.materialized_count, 1);
        assert_eq!(created.scheduled_settlement.base_amount_minor, 2000);
        assert_eq!(
            created.scheduled_settlement.note.as_deref(),
            Some("Rent transfer")
        );
        assert_eq!(
            created.scheduled_settlement.status,
            ScheduledSettlementStatus::Active
        );
        assert!(created.scheduled_settlement.next_run_date.unwrap() > today);

        // Non-member cannot list or create scheduled settlements.
        let forbidden_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri(format!("/v1/groups/{twins}/scheduled-settlements"))
                    .header("x-dev-user-id", dev_seed::USER_MEGAN)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(forbidden_resp.status(), StatusCode::FORBIDDEN);

        // Syncing returns the materialized SettlementRecorded event with metadata and passes replay_validated.
        let sync_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/groups/{twins}/sync"))
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_NICHOLAS)
                    .body(Body::from(
                        serde_json::to_vec(&SyncRequest::new(twins, 0, vec![])).unwrap(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(sync_resp.status(), StatusCode::OK);
        let synced: SyncResponse =
            serde_json::from_slice(&sync_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        let state = GroupState::replay_validated(twins, Currency::GBP, &synced.events).unwrap();
        assert_eq!(state.settlements.len(), 1);
        let settlement = state.settlements.values().next().unwrap();
        assert_eq!(settlement.amount_minor, 2000);
        assert_eq!(settlement.note.as_deref(), Some("Rent transfer"));
        assert_eq!(
            settlement.scheduled_settlement_id,
            Some(created.scheduled_settlement.id)
        );
        // Fixed amount always applies even with 0 prior expenses: Joshua +2000, Nicholas -2000.
        assert_eq!(state.net_balances().get(&joshua).copied(), Some(2000));
        assert_eq!(state.net_balances().get(&nicholas).copied(), Some(-2000));

        // Pause and update amount/note via PATCH.
        let schedule_id = created.scheduled_settlement.id;
        let patch_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("PATCH")
                    .uri(format!(
                        "/v1/groups/{twins}/scheduled-settlements/{schedule_id}"
                    ))
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::from(
                        r#"{"base_amount_minor":2500,"note":"","status":"paused"}"#,
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(patch_resp.status(), StatusCode::OK);
        let updated: UpdateScheduledSettlementResponse =
            serde_json::from_slice(&patch_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(updated.materialized_count, 0);
        assert_eq!(updated.scheduled_settlement.base_amount_minor, 2500);
        assert_eq!(updated.scheduled_settlement.note, None);
        assert_eq!(
            updated.scheduled_settlement.status,
            ScheduledSettlementStatus::Paused
        );

        // List returns the updated schedule.
        let list_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri(format!("/v1/groups/{twins}/scheduled-settlements"))
                    .header("x-dev-user-id", dev_seed::USER_NICHOLAS)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(list_resp.status(), StatusCode::OK);
        let listed: ListScheduledSettlementsResponse =
            serde_json::from_slice(&list_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(listed.scheduled_settlements.len(), 1);

        // Delete removes the schedule while keeping the historical settlement in the ledger.
        let del_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("DELETE")
                    .uri(format!(
                        "/v1/groups/{twins}/scheduled-settlements/{schedule_id}"
                    ))
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(del_resp.status(), StatusCode::NO_CONTENT);

        let list_after = app
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri(format!("/v1/groups/{twins}/scheduled-settlements"))
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let listed_after: ListScheduledSettlementsResponse =
            serde_json::from_slice(&list_after.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(listed_after.scheduled_settlements.len(), 0);
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn materialization_is_idempotent_handles_monthly_rollover_and_end_date(pool: PgPool) {
        let state = AppState::for_seeded_tests(pool.clone()).await;
        let twins = Uuid::parse_str(dev_seed::GROUP_TWINS).unwrap();
        let joshua = Uuid::parse_str(dev_seed::USER_JOSHUA).unwrap();
        let nicholas = Uuid::parse_str(dev_seed::USER_NICHOLAS).unwrap();

        let jan31 = NaiveDate::from_ymd_opt(2026, 1, 31).unwrap();
        let mar31 = NaiveDate::from_ymd_opt(2026, 3, 31).unwrap();
        let t0 = jan31.and_hms_opt(9, 0, 0).unwrap().and_utc();

        // Create as of Jan 31 with end_date Mar 31 -> fires Jan 31 immediately.
        let (created, count) = state
            .store
            .create_scheduled_settlement(
                twins,
                joshua,
                CreateScheduledSettlementInput {
                    from_user: joshua,
                    to_user: nicholas,
                    base_amount_minor: 2000,
                    note: Some("Rent".into()),
                    frequency: RecurrenceFrequency::Monthly,
                    start_date: jan31,
                    end_date: Some(mar31),
                },
                t0,
            )
            .await
            .unwrap();
        assert_eq!(count, 1);
        assert_eq!(
            created.next_run_date,
            Some(NaiveDate::from_ymd_opt(2026, 2, 28).unwrap())
        );

        // Catch up as of Apr 5 -> fires Feb 28 and Mar 31 (preserving 31st anchor!) and completes.
        let apr5 = NaiveDate::from_ymd_opt(2026, 4, 5)
            .unwrap()
            .and_hms_opt(8, 0, 0)
            .unwrap()
            .and_utc();
        let (groups, recorded) = state
            .store
            .materialize_all_due_scheduled_settlements(apr5)
            .await
            .unwrap();
        assert_eq!(groups, 1);
        assert_eq!(recorded, 2);

        // Re-running materialization does nothing.
        let (groups_again, recorded_again) = state
            .store
            .materialize_all_due_scheduled_settlements(apr5)
            .await
            .unwrap();
        assert_eq!(groups_again, 0);
        assert_eq!(recorded_again, 0);

        let listed = state
            .store
            .list_scheduled_settlements(twins, joshua, apr5)
            .await
            .unwrap();
        assert_eq!(listed[0].status, ScheduledSettlementStatus::Completed);
        assert_eq!(listed[0].next_run_date, None);

        let sync_res = state
            .store
            .sync_group(joshua, SyncRequest::new(twins, 0, vec![]))
            .await
            .unwrap();
        let settlement_dates: Vec<NaiveDate> = sync_res
            .events
            .iter()
            .filter_map(|e| match e.kind {
                EventKind::SettlementRecorded { .. } => Some(e.created_at.date_naive()),
                _ => None,
            })
            .collect();
        assert_eq!(
            settlement_dates,
            vec![jan31, NaiveDate::from_ymd_opt(2026, 2, 28).unwrap(), mar31]
        );
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn removing_member_auto_pauses_schedule_and_blocks_resume(pool: PgPool) {
        let state = AppState::for_seeded_tests(pool).await;
        let joshua = Uuid::parse_str(dev_seed::USER_JOSHUA).unwrap();
        let megan = Uuid::parse_str(dev_seed::USER_MEGAN).unwrap();
        let group_id = Uuid::now_v7();
        state
            .store
            .create_group(group_id, "Flat".into(), Currency::GBP, joshua, vec![megan])
            .await
            .unwrap();

        let now = Utc::now();
        let tomorrow = now.date_naive() + chrono::Days::new(1);
        let (schedule, count) = state
            .store
            .create_scheduled_settlement(
                group_id,
                joshua,
                CreateScheduledSettlementInput {
                    from_user: megan,
                    to_user: joshua,
                    base_amount_minor: 1500,
                    note: None,
                    frequency: RecurrenceFrequency::Monthly,
                    start_date: tomorrow,
                    end_date: None,
                },
                now,
            )
            .await
            .unwrap();
        assert_eq!(count, 0);
        assert_eq!(schedule.status, ScheduledSettlementStatus::Active);

        // Remove Megan (balance is 0) -> schedule auto-pauses.
        state
            .store
            .remove_member(group_id, joshua, megan)
            .await
            .unwrap();

        let listed = state
            .store
            .list_scheduled_settlements(group_id, joshua, now)
            .await
            .unwrap();
        assert_eq!(listed[0].status, ScheduledSettlementStatus::Paused);

        // Resuming a schedule involving a former member fails validation.
        let resume_err = state
            .store
            .update_scheduled_settlement(
                group_id,
                schedule.id,
                joshua,
                UpdateScheduledSettlementInput {
                    status: Some(ScheduledSettlementStatus::Active),
                    ..Default::default()
                },
                now,
            )
            .await;
        assert!(resume_err.is_err());
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn internal_scheduler_endpoint_requires_auth_and_runs_due_schedules(pool: PgPool) {
        let mut state = AppState::for_seeded_tests(pool).await;
        let twins = Uuid::parse_str(dev_seed::GROUP_TWINS).unwrap();
        let joshua = Uuid::parse_str(dev_seed::USER_JOSHUA).unwrap();
        let nicholas = Uuid::parse_str(dev_seed::USER_NICHOLAS).unwrap();

        // Insert a past-due schedule row directly so it's due when the endpoint runs.
        let yesterday = Utc::now().date_naive() - chrono::Days::new(1);
        state
            .store
            .create_scheduled_settlement(
                twins,
                joshua,
                CreateScheduledSettlementInput {
                    from_user: joshua,
                    to_user: nicholas,
                    base_amount_minor: 1000,
                    note: Some("Internet".into()),
                    frequency: RecurrenceFrequency::Weekly,
                    start_date: yesterday + chrono::Days::new(7),
                    end_date: None,
                },
                Utc::now(),
            )
            .await
            .unwrap();
        sqlx::query("UPDATE scheduled_settlements SET start_date = $1, next_run_date = $1")
            .bind(yesterday)
            .execute(state.store.pool())
            .await
            .unwrap();

        {
            let inner = state.inner_mut();
            inner.allow_dev_auth = false;
            inner.fx_refresh_token = Some("sched-secret".into());
        }
        let app = build_router(state);

        let unauth = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/v1/internal/scheduled-settlements/run")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(unauth.status(), StatusCode::UNAUTHORIZED);

        let ok = app
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/v1/internal/scheduled-settlements/run")
                    .header("authorization", "Bearer sched-secret")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(ok.status(), StatusCode::OK);
        let res: RunScheduledSettlementsResponse =
            serde_json::from_slice(&ok.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(res.groups_processed, 1);
        assert_eq!(res.settlements_recorded, 1);
    }
}
