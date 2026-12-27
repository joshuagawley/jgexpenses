use axum::http::StatusCode;
use chrono::{NaiveDate, Utc};
use jgexpenses_domain::{
    CommandResult, Currency, Decimal, EventKind, FxSnapshot, FxSource, GroupEvent, Money,
    SplitShare, SyncRequest, SyncResponse,
};
use sqlx::PgPool;
use uuid::Uuid;

use super::{CreateGroupResponse, ListGroupsResponse, ListInvitesResponse, RemoveMemberResponse};
use crate::{
    routes::{
        build_router,
        test_support::{json, send, send_json},
    },
    state::AppState,
    store::{GroupInvite, GroupSummary, dev_seed},
};

#[sqlx::test(migrations = "./migrations")]
async fn create_group_and_sync_events_idempotently(pool: PgPool) {
    let app = build_router(AppState::for_seeded_tests(pool).await);
    let user_id = Uuid::now_v7();

    let create_resp = send_json(
        &app,
        "POST",
        "/v1/groups",
        user_id,
        r#"{"name":"Flat 4B","base_currency":"GBP"}"#,
    )
    .await;
    assert_eq!(create_resp.status(), StatusCode::CREATED);
    let created: CreateGroupResponse = json(create_resp).await;

    let event = GroupEvent {
        event_id: Uuid::now_v7(),
        group_id: created.group_id,
        seq: None,
        actor_id: user_id,
        created_at: Utc::now(),
        kind: EventKind::ExpenseCreated {
            recurring_expense_id: None,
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

    let sync_resp = send_json(
        &app,
        "POST",
        format!("/v1/groups/{}/sync", created.group_id),
        user_id,
        sync_payload,
    )
    .await;

    assert_eq!(sync_resp.status(), StatusCode::OK);
    let synced: SyncResponse = json(sync_resp).await;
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
    let forbidden_resp = send_json(
        &app,
        "POST",
        format!("/v1/groups/{}/sync", created.group_id),
        outsider,
        forbidden_payload,
    )
    .await;
    assert_eq!(forbidden_resp.status(), StatusCode::FORBIDDEN);
}

#[sqlx::test(migrations = "./migrations")]
async fn list_groups_returns_only_callers_groups(pool: PgPool) {
    let app = build_router(AppState::for_seeded_tests(pool).await);

    let joshua_resp = send(&app, "GET", "/v1/groups", dev_seed::USER_JOSHUA).await;
    assert_eq!(joshua_resp.status(), StatusCode::OK);
    let listed: ListGroupsResponse = json(joshua_resp).await;
    assert_eq!(listed.groups.len(), 3);

    // Nicholas is only in Twins.
    let nick_resp = send(&app, "GET", "/v1/groups", dev_seed::USER_NICHOLAS).await;
    assert_eq!(nick_resp.status(), StatusCode::OK);
    let nick_listed: ListGroupsResponse = json(nick_resp).await;
    assert_eq!(nick_listed.groups.len(), 1);
    assert_eq!(nick_listed.groups[0].name, "Twins");
}

#[sqlx::test(migrations = "./migrations")]
async fn invites_and_add_by_email_add_members_dynamically(pool: PgPool) {
    let app = build_router(AppState::for_seeded_tests(pool).await);

    // Joshua creates a new holiday group.
    let created_resp = send_json(
        &app,
        "POST",
        "/v1/groups",
        dev_seed::USER_JOSHUA,
        r#"{"name":"Lisbon Trip","base_currency":"GBP"}"#,
    )
    .await;
    assert_eq!(created_resp.status(), StatusCode::CREATED);
    let created: CreateGroupResponse = json(created_resp).await;

    // Add Megan by email.
    let add_resp = send_json(
        &app,
        "POST",
        format!("/v1/groups/{}/members", created.group_id),
        dev_seed::USER_JOSHUA,
        r#"{"email":"megan@example.com"}"#,
    )
    .await;
    assert_eq!(add_resp.status(), StatusCode::OK);
    let updated: GroupSummary = json(add_resp).await;
    assert_eq!(updated.members.len(), 2);

    // Unknown email returns 404.
    let missing_email = send_json(
        &app,
        "POST",
        format!("/v1/groups/{}/members", created.group_id),
        dev_seed::USER_JOSHUA,
        r#"{"email":"stranger@example.com"}"#,
    )
    .await;
    assert_eq!(missing_email.status(), StatusCode::NOT_FOUND);

    // Non-member cannot add members.
    let non_member_add = send_json(
        &app,
        "POST",
        format!("/v1/groups/{}/members", created.group_id),
        dev_seed::USER_DOM,
        r#"{"email":"dom@example.com"}"#,
    )
    .await;
    assert_eq!(non_member_add.status(), StatusCode::FORBIDDEN);

    // Joshua generates a shareable invite link; Nicholas joins using it.
    let inv_resp = send_json(
        &app,
        "POST",
        format!("/v1/groups/{}/invites", created.group_id),
        dev_seed::USER_JOSHUA,
        r#"{"expires_in_hours":24}"#,
    )
    .await;
    assert_eq!(inv_resp.status(), StatusCode::CREATED);
    let invite: GroupInvite = json(inv_resp).await;

    let join_resp = send(
        &app,
        "POST",
        format!("/v1/invites/{}/join", invite.code),
        dev_seed::USER_NICHOLAS,
    )
    .await;
    assert_eq!(join_resp.status(), StatusCode::OK);
    let joined: GroupSummary = json(join_resp).await;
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
            recurring_expense_id: None,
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
            recurring_expense_id: None,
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

    let resp = send_json(
        &app,
        "POST",
        format!("/v1/groups/{twins_id}/sync"),
        dev_seed::USER_JOSHUA,
        payload,
    )
    .await;
    assert_eq!(resp.status(), StatusCode::OK);
    let synced: SyncResponse = json(resp).await;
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
    let bad_resp = send_json(
        &app,
        "POST",
        format!("/v1/groups/{twins_id}/sync"),
        dev_seed::USER_JOSHUA,
        mismatch_payload,
    )
    .await;
    assert_eq!(bad_resp.status(), StatusCode::BAD_REQUEST);
}

#[sqlx::test(migrations = "./migrations")]
async fn rename_delete_group_remove_member_and_revoke_invite_routes(pool: PgPool) {
    let app = build_router(AppState::for_seeded_tests(pool).await);

    let create_resp = send_json(
        &app,
        "POST",
        "/v1/groups",
        dev_seed::USER_JOSHUA,
        r#"{"name":"Old Name","base_currency":"GBP"}"#,
    )
    .await;
    assert_eq!(create_resp.status(), StatusCode::CREATED);
    let created: CreateGroupResponse = json(create_resp).await;

    // Empty rename returns 400; non-member rename returns 403; member rename returns 200.
    let empty_rename = send_json(
        &app,
        "PATCH",
        format!("/v1/groups/{}", created.group_id),
        dev_seed::USER_JOSHUA,
        r#"{"name":"   "}"#,
    )
    .await;
    assert_eq!(empty_rename.status(), StatusCode::BAD_REQUEST);

    let outsider_rename = send_json(
        &app,
        "PATCH",
        format!("/v1/groups/{}", created.group_id),
        dev_seed::USER_MEGAN,
        r#"{"name":"Hacked"}"#,
    )
    .await;
    assert_eq!(outsider_rename.status(), StatusCode::FORBIDDEN);

    let renamed_resp = send_json(
        &app,
        "PATCH",
        format!("/v1/groups/{}", created.group_id),
        dev_seed::USER_JOSHUA,
        r#"{"name":"New Name"}"#,
    )
    .await;
    assert_eq!(renamed_resp.status(), StatusCode::OK);
    let renamed: GroupSummary = json(renamed_resp).await;
    assert_eq!(renamed.name, "New Name");

    // Create invite, list active invites, revoke it, verify join fails with 404.
    let inv_resp = send_json(
        &app,
        "POST",
        format!("/v1/groups/{}/invites", created.group_id),
        dev_seed::USER_JOSHUA,
        r#"{"expires_in_hours":24}"#,
    )
    .await;
    let invite: GroupInvite = json(inv_resp).await;

    let list_inv_resp = send(
        &app,
        "GET",
        format!("/v1/groups/{}/invites", created.group_id),
        dev_seed::USER_JOSHUA,
    )
    .await;
    assert_eq!(list_inv_resp.status(), StatusCode::OK);
    let listed_invites: ListInvitesResponse = json(list_inv_resp).await;
    assert_eq!(listed_invites.invites.len(), 1);
    assert_eq!(listed_invites.invites[0].code, invite.code);

    let revoke_resp = send(
        &app,
        "DELETE",
        format!("/v1/groups/{}/invites/{}", created.group_id, invite.code),
        dev_seed::USER_JOSHUA,
    )
    .await;
    assert_eq!(revoke_resp.status(), StatusCode::NO_CONTENT);

    let revoked_join = send(
        &app,
        "POST",
        format!("/v1/invites/{}/join", invite.code),
        dev_seed::USER_MEGAN,
    )
    .await;
    assert_eq!(revoked_join.status(), StatusCode::NOT_FOUND);

    // Add Megan, add an expense so Megan owes Joshua, verify remove and delete return 409.
    send_json(
        &app,
        "POST",
        format!("/v1/groups/{}/members", created.group_id),
        dev_seed::USER_JOSHUA,
        r#"{"email":"megan@example.com"}"#,
    )
    .await;

    let joshua_id = Uuid::parse_str(dev_seed::USER_JOSHUA).unwrap();
    let megan_id = Uuid::parse_str(dev_seed::USER_MEGAN).unwrap();
    let exp = GroupEvent {
        event_id: Uuid::now_v7(),
        group_id: created.group_id,
        seq: None,
        actor_id: joshua_id,
        created_at: Utc::now(),
        kind: EventKind::ExpenseCreated {
            recurring_expense_id: None,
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
    send_json(
        &app,
        "POST",
        format!("/v1/groups/{}/sync", created.group_id),
        dev_seed::USER_JOSHUA,
        exp_payload,
    )
    .await;

    let blocked_remove = send(
        &app,
        "DELETE",
        format!("/v1/groups/{}/members/{}", created.group_id, megan_id),
        dev_seed::USER_JOSHUA,
    )
    .await;
    assert_eq!(blocked_remove.status(), StatusCode::CONFLICT);

    let blocked_delete = send(
        &app,
        "DELETE",
        format!("/v1/groups/{}", created.group_id),
        dev_seed::USER_JOSHUA,
    )
    .await;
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
    send_json(
        &app,
        "POST",
        format!("/v1/groups/{}/sync", created.group_id),
        dev_seed::USER_MEGAN,
        settle_payload,
    )
    .await;

    let remove_ok = send(
        &app,
        "DELETE",
        format!("/v1/groups/{}/members/{}", created.group_id, megan_id),
        dev_seed::USER_JOSHUA,
    )
    .await;
    assert_eq!(remove_ok.status(), StatusCode::OK);
    let removed_body: RemoveMemberResponse = json(remove_ok).await;
    assert!(!removed_body.group_deleted);
    assert_eq!(removed_body.group.unwrap().members.len(), 1);

    // Delete remaining group explicitly (204).
    let delete_ok = send(
        &app,
        "DELETE",
        format!("/v1/groups/{}", created.group_id),
        dev_seed::USER_JOSHUA,
    )
    .await;
    assert_eq!(delete_ok.status(), StatusCode::NO_CONTENT);

    // Removing the last member of a group auto-deletes it.
    let solo_resp = send_json(
        &app,
        "POST",
        "/v1/groups",
        dev_seed::USER_JOSHUA,
        r#"{"name":"Solo","base_currency":"GBP"}"#,
    )
    .await;
    let solo: CreateGroupResponse = json(solo_resp).await;
    let last_leave = send(
        &app,
        "DELETE",
        format!("/v1/groups/{}/members/{}", solo.group_id, joshua_id),
        dev_seed::USER_JOSHUA,
    )
    .await;
    assert_eq!(last_leave.status(), StatusCode::OK);
    let last_body: RemoveMemberResponse = json(last_leave).await;
    assert!(last_body.group_deleted);
    assert!(last_body.group.is_none());
}
