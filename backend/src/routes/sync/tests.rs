use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use chrono::{NaiveDate, Utc};
use http_body_util::BodyExt;
use jgexpenses_domain::{
    CommandResult, Currency, Decimal, EventKind, FxSnapshot, FxSource, GroupEvent, Money,
    SplitShare, SyncRequest, SyncResponse,
};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

use super::{CreateGroupResponse, ListGroupsResponse, ListInvitesResponse, RemoveMemberResponse};
use crate::{
    routes::build_router,
    state::AppState,
    store::{GroupInvite, GroupSummary, dev_seed},
};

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
        serde_json::from_slice(&add_resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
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
        serde_json::from_slice(&inv_resp.into_body().collect().await.unwrap().to_bytes()).unwrap();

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
        serde_json::from_slice(&join_resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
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
        serde_json::from_slice(&inv_resp.into_body().collect().await.unwrap().to_bytes()).unwrap();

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
        serde_json::from_slice(&remove_ok.into_body().collect().await.unwrap().to_bytes()).unwrap();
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
        serde_json::from_slice(&solo_resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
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
