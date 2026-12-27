use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use chrono::{NaiveDate, Utc};
use jgexpenses_domain::{
    Currency, EventKind, GroupState, RecurrenceFrequency, ScheduledSettlementStatus, SyncRequest,
    SyncResponse,
};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

use super::{
    CreateScheduledSettlementResponse, ListScheduledSettlementsResponse,
    RunScheduledSettlementsResponse, UpdateScheduledSettlementResponse,
};
use crate::{
    error::ApiError,
    routes::{
        build_router,
        test_support::{json, send, send_json},
    },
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
    let create_resp = send_json(&app, "POST", format!("/v1/groups/{twins}/scheduled-settlements"), dev_seed::USER_JOSHUA, format!(
                    r#"{{"from_user":"{joshua}","to_user":"{nicholas}","base_amount_minor":2000,"note":"Rent transfer","frequency":"monthly","start_date":"{today}"}}"#
                )).await;
    assert_eq!(create_resp.status(), StatusCode::CREATED);
    let created: CreateScheduledSettlementResponse = json(create_resp).await;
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
    let forbidden_resp = send(
        &app,
        "GET",
        format!("/v1/groups/{twins}/scheduled-settlements"),
        dev_seed::USER_MEGAN,
    )
    .await;
    assert_eq!(forbidden_resp.status(), StatusCode::FORBIDDEN);

    // Syncing returns the materialized SettlementRecorded event with metadata and passes replay_validated.
    let sync_resp = send_json(
        &app,
        "POST",
        format!("/v1/groups/{twins}/sync"),
        dev_seed::USER_NICHOLAS,
        serde_json::to_vec(&SyncRequest::new(twins, 0, vec![])).unwrap(),
    )
    .await;
    assert_eq!(sync_resp.status(), StatusCode::OK);
    let synced: SyncResponse = json(sync_resp).await;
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
    let patch_resp = send_json(
        &app,
        "PATCH",
        format!("/v1/groups/{twins}/scheduled-settlements/{schedule_id}"),
        dev_seed::USER_JOSHUA,
        r#"{"base_amount_minor":2500,"note":"","status":"paused"}"#,
    )
    .await;
    assert_eq!(patch_resp.status(), StatusCode::OK);
    let updated: UpdateScheduledSettlementResponse = json(patch_resp).await;
    assert_eq!(updated.materialized_count, 0);
    assert_eq!(updated.scheduled_settlement.base_amount_minor, 2500);
    assert_eq!(updated.scheduled_settlement.note, None);
    assert_eq!(
        updated.scheduled_settlement.status,
        ScheduledSettlementStatus::Paused
    );

    // List returns the updated schedule.
    let list_resp = send(
        &app,
        "GET",
        format!("/v1/groups/{twins}/scheduled-settlements"),
        dev_seed::USER_NICHOLAS,
    )
    .await;
    assert_eq!(list_resp.status(), StatusCode::OK);
    let listed: ListScheduledSettlementsResponse = json(list_resp).await;
    assert_eq!(listed.scheduled_settlements.len(), 1);

    // Delete removes the schedule while keeping the historical settlement in the ledger.
    let del_resp = send(
        &app,
        "DELETE",
        format!("/v1/groups/{twins}/scheduled-settlements/{schedule_id}"),
        dev_seed::USER_JOSHUA,
    )
    .await;
    assert_eq!(del_resp.status(), StatusCode::NO_CONTENT);

    let list_after = send(
        &app,
        "GET",
        format!("/v1/groups/{twins}/scheduled-settlements"),
        dev_seed::USER_JOSHUA,
    )
    .await;
    let listed_after: ListScheduledSettlementsResponse = json(list_after).await;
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
    let (groups, recorded) = state.store.record_all_due(apr5).await.unwrap();
    assert_eq!(groups, 1);
    assert_eq!(recorded.settlements, 2);

    // Re-running materialization does nothing.
    let (groups_again, recorded_again) = state.store.record_all_due(apr5).await.unwrap();
    assert_eq!(groups_again, 0);
    assert_eq!(recorded_again.settlements, 0);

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
async fn a_due_settlement_counts_before_someone_leaves(pool: PgPool) {
    let state = AppState::for_seeded_tests(pool).await;
    let joshua = Uuid::parse_str(dev_seed::USER_JOSHUA).unwrap();
    let megan = Uuid::parse_str(dev_seed::USER_MEGAN).unwrap();
    let group_id = Uuid::now_v7();
    let store = &state.store;
    store
        .create_group(group_id, "Flat".into(), Currency::GBP, joshua, vec![megan])
        .await
        .unwrap();
    let now = Utc::now();
    let input = CreateScheduledSettlementInput {
        from_user: megan,
        to_user: joshua,
        base_amount_minor: 1500,
        note: None,
        frequency: RecurrenceFrequency::Monthly,
        start_date: now.date_naive(),
        end_date: None,
    };
    // Created yesterday for today, and not recorded since.
    let yesterday = now - chrono::Days::new(1);
    let (_, recorded) = store
        .create_scheduled_settlement(group_id, joshua, input, yesterday)
        .await
        .unwrap();
    assert_eq!(recorded, 0);

    let removed = store.remove_member(group_id, joshua, megan).await;
    assert!(matches!(removed, Err(ApiError::Conflict(_))));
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
    let res: RunScheduledSettlementsResponse = json(ok).await;
    assert_eq!(res.groups_processed, 1);
    assert_eq!(res.settlements_recorded, 1);
}
