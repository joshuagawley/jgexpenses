use std::collections::BTreeSet;

use chrono::Utc;
use jgexpenses_backend::{error::ApiError, pg_store::PgLedgerStore};
use jgexpenses_domain::{
    CommandResult, Currency, Decimal, EventKind, ExpenseAmountPatch, ExpensePatch, GroupEvent,
    GroupState, SplitShare, SyncRequest,
};
use sqlx::PgPool;
use uuid::Uuid;

use crate::common::{group_event, test_expense};

#[sqlx::test(migrations = "./migrations")]
async fn seed_dev_fixtures_is_idempotent_and_lists_users(pool: PgPool) {
    let store = PgLedgerStore::new(pool);

    store.seed_dev_fixtures_if_empty().await.unwrap();
    store.seed_dev_fixtures_if_empty().await.unwrap();

    let dev_users = store.list_dev_users().await.unwrap();
    assert_eq!(dev_users.len(), 6);

    let joshua_id = dev_users[0].user_id;
    let groups = store.list_groups(joshua_id).await.unwrap();
    assert_ne!(groups.len(), 0);
}

async fn insert_schedules(
    pool: &PgPool,
    group_id: Uuid,
    from: Uuid,
    to: Uuid,
    statuses: [&[&str]; 2],
) -> sqlx::Result<()> {
    let [settlements, recurring] = statuses;
    for status in settlements {
        sqlx::query(
            "INSERT INTO scheduled_settlements
                 (id, group_id, from_user, to_user, base_amount_minor, frequency, start_date,
                  status, created_by)
             VALUES ($1, $2, $3, $4, 100, 'weekly', '2026-01-01', $5, $3)",
        )
        .bind(Uuid::now_v7())
        .bind(group_id)
        .bind(from)
        .bind(to)
        .bind(*status)
        .execute(pool)
        .await?;
    }
    for status in recurring {
        sqlx::query(
            "INSERT INTO recurring_expenses
                 (id, group_id, description, paid_by, amount_minor, currency, split,
                  participants, frequency, start_date, status, created_by)
             VALUES ($1, $2, 'Rent', $3, 100, 'GBP', '{}', ARRAY[$3], 'weekly', '2026-01-01',
                     $4, $3)",
        )
        .bind(Uuid::now_v7())
        .bind(group_id)
        .bind(from)
        .bind(*status)
        .execute(pool)
        .await?;
    }
    Ok(())
}

#[sqlx::test(migrations = "./migrations")]
async fn list_groups_orders_groups_and_members_and_counts_only_active_schedules(pool: PgPool) {
    let store = PgLedgerStore::new(pool.clone());
    let mut users = Vec::new();
    for name in ["alice", "bob", "carol"] {
        let user = store
            .upsert_oidc_user(
                &format!("oidc|{name}"),
                name,
                &format!("{name}@example.com"),
                true,
            )
            .await
            .unwrap();
        users.push(user.summary.user_id);
    }
    let [alice, bob, carol] = users[..] else {
        unreachable!()
    };

    // Ids run against creation and joining order, so sorting by id alone would fail.
    let [first, second, third, hidden] = [4, 3, 1, 2].map(Uuid::from_u128);
    for (group_id, owner, created_at) in [
        (first, alice, "2026-01-01T00:00:00Z"),
        (second, bob, "2026-01-02T00:00:00Z"),
        (third, alice, "2026-01-03T00:00:00Z"),
        (hidden, bob, "2026-01-01T12:00:00Z"),
    ] {
        store
            .create_group(group_id, "Trip".into(), Currency::GBP, owner, Vec::new())
            .await
            .unwrap();
        sqlx::query("UPDATE groups SET created_at = $2::text::timestamptz WHERE id = $1")
            .bind(group_id)
            .bind(created_at)
            .execute(&pool)
            .await
            .unwrap();
    }
    for (group_id, user_id, joined_at) in [
        (first, alice, "2026-01-03T00:00:00Z"),
        (first, bob, "2026-01-02T00:00:00Z"),
        (first, carol, "2026-01-01T00:00:00Z"),
        (second, bob, "2026-01-02T00:00:00Z"),
        (second, alice, "2026-01-03T00:00:00Z"),
        (hidden, carol, "2026-01-03T00:00:00Z"),
    ] {
        sqlx::query(
            "INSERT INTO group_members (group_id, user_id, joined_at)
             VALUES ($1, $2, $3::text::timestamptz)
             ON CONFLICT (group_id, user_id) DO UPDATE SET joined_at = EXCLUDED.joined_at",
        )
        .bind(group_id)
        .bind(user_id)
        .bind(joined_at)
        .execute(&pool)
        .await
        .unwrap();
    }

    let (active, paused, completed) = ("active", "paused", "completed");
    insert_schedules(
        &pool,
        first,
        alice,
        bob,
        [&[active, active, paused], &[active, paused, completed]],
    )
    .await
    .unwrap();
    insert_schedules(
        &pool,
        second,
        bob,
        alice,
        [&[paused], &[active, active, active]],
    )
    .await
    .unwrap();
    insert_schedules(&pool, hidden, bob, carol, [&[active], &[active]])
        .await
        .unwrap();

    let listed: Vec<_> = store
        .list_groups(alice)
        .await
        .unwrap()
        .into_iter()
        .map(|group| {
            let members: Vec<_> = group.members.iter().map(|m| m.user_id).collect();
            (
                group.group_id,
                members,
                group.active_scheduled_settlement_count,
                group.active_recurring_expense_count,
            )
        })
        .collect();
    assert_eq!(
        listed,
        [
            (first, vec![carol, bob, alice], 2, 1),
            (second, vec![bob, alice], 0, 3),
            (third, vec![alice], 0, 0),
        ]
    );
}

#[sqlx::test(migrations = "./migrations")]
async fn group_lifecycle_members_and_invites(pool: PgPool) {
    let store = PgLedgerStore::new(pool);

    let alice = store
        .upsert_oidc_user("oidc|alice", "Alice", "alice@example.com", true)
        .await
        .unwrap()
        .summary;
    let bob = store
        .upsert_oidc_user("oidc|bob", "Bob", "bob@example.com", true)
        .await
        .unwrap()
        .summary;
    let charlie = store
        .upsert_oidc_user("oidc|charlie", "Charlie", "charlie@example.com", true)
        .await
        .unwrap()
        .summary;

    let group_id = Uuid::now_v7();
    let created = store
        .create_group(
            group_id,
            "Lisbon Trip".into(),
            Currency::EUR,
            alice.user_id,
            Vec::new(),
        )
        .await
        .unwrap();
    assert_eq!(created.members.len(), 1);
    assert_eq!(created.current_seq, 1);
    assert_eq!(store.list_groups(bob.user_id).await.unwrap().len(), 0);

    let invite = store
        .create_invite(group_id, alice.user_id, 24)
        .await
        .unwrap();
    assert!(invite.code.starts_with("jg-"));
    assert_eq!(invite.code.len(), 35);

    let joined = store
        .join_by_invite(&invite.code, bob.user_id)
        .await
        .unwrap();
    assert_eq!(joined.members.len(), 2);
    assert_eq!(joined.current_seq, 2);

    // Joining a second time is idempotent on membership and does not emit a duplicate event.
    let rejoined = store
        .join_by_invite(&invite.code, bob.user_id)
        .await
        .unwrap();
    assert_eq!(rejoined.members.len(), 2);
    assert_eq!(rejoined.current_seq, 2);

    let with_charlie = store
        .add_member_by_email(group_id, alice.user_id, "CHARLIE@EXAMPLE.COM")
        .await
        .unwrap();
    assert_eq!(with_charlie.members.len(), 3);
    assert_eq!(with_charlie.current_seq, 3);
    assert_eq!(store.list_groups(charlie.user_id).await.unwrap().len(), 1);

    let log = store
        .sync_group(alice.user_id, SyncRequest::new(group_id, 0, Vec::new()))
        .await
        .unwrap();
    assert_eq!(log.events.len(), 3);
    assert!(matches!(
        log.events[0].kind,
        EventKind::MemberJoined { user_id } if user_id == alice.user_id
    ));
    assert!(matches!(
        log.events[1].kind,
        EventKind::MemberJoined { user_id } if user_id == bob.user_id
    ));
    assert!(matches!(
        log.events[2].kind,
        EventKind::MemberJoined { user_id } if user_id == charlie.user_id
    ));
}

#[sqlx::test(migrations = "./migrations")]
async fn membership_events_enable_historical_replay_after_member_leaves_and_reject_client_forgery(
    pool: PgPool,
) {
    let store = PgLedgerStore::new(pool);
    let alice = store
        .upsert_oidc_user("oidc|alice", "Alice", "alice@example.com", true)
        .await
        .unwrap()
        .summary;
    let bob = store
        .upsert_oidc_user("oidc|bob", "Bob", "bob@example.com", true)
        .await
        .unwrap()
        .summary;
    let outsider = Uuid::now_v7();
    let group_id = Uuid::now_v7();
    store
        .create_group(
            group_id,
            "Trip".into(),
            Currency::GBP,
            alice.user_id,
            Vec::new(),
        )
        .await
        .unwrap();
    store
        .add_member_by_email(group_id, alice.user_id, "bob@example.com")
        .await
        .unwrap();

    let shared_exp = test_expense(
        group_id,
        alice.user_id,
        alice.user_id,
        Currency::GBP,
        Decimal::ONE,
        vec![
            SplitShare {
                user_id: alice.user_id,
                amount_minor: 500,
            },
            SplitShare {
                user_id: bob.user_id,
                amount_minor: 500,
            },
        ],
    );
    let r1 = store
        .sync_group(
            alice.user_id,
            SyncRequest::new(group_id, 2, vec![shared_exp]),
        )
        .await
        .unwrap();
    assert_eq!(r1.new_seq, 3);

    // Bob owes Alice £5 so removing him is rejected with 409 Conflict until settled.
    assert!(matches!(
        store
            .remove_member(group_id, alice.user_id, bob.user_id)
            .await,
        Err(ApiError::Conflict(_))
    ));

    let settle = GroupEvent {
        event_id: Uuid::now_v7(),
        group_id,
        seq: None,
        actor_id: bob.user_id,
        created_at: Utc::now(),
        kind: EventKind::SettlementRecorded {
            settlement_id: Uuid::now_v7(),
            from_user: bob.user_id,
            to_user: alice.user_id,
            base_amount_minor: 500,
            note: None,
            scheduled_settlement_id: None,
        },
    };
    let settled = store
        .sync_group(bob.user_id, SyncRequest::new(group_id, 3, vec![settle]))
        .await
        .unwrap();
    assert_eq!(settled.new_seq, 4);

    let after_leave = store
        .remove_member(group_id, alice.user_id, bob.user_id)
        .await
        .unwrap()
        .expect("group remains while alice is still a member");
    assert_eq!(after_leave.current_seq, 5);
    assert_eq!(after_leave.members.len(), 1);

    let forged_join = GroupEvent {
        event_id: Uuid::now_v7(),
        group_id,
        seq: None,
        actor_id: alice.user_id,
        created_at: Utc::now(),
        kind: EventKind::MemberJoined { user_id: outsider },
    };
    let stale_bob_exp = test_expense(
        group_id,
        alice.user_id,
        alice.user_id,
        Currency::GBP,
        Decimal::ONE,
        vec![SplitShare {
            user_id: bob.user_id,
            amount_minor: 1000,
        }],
    );
    let alice_only_exp = test_expense(
        group_id,
        alice.user_id,
        alice.user_id,
        Currency::GBP,
        Decimal::ONE,
        vec![SplitShare {
            user_id: alice.user_id,
            amount_minor: 1000,
        }],
    );
    let r2 = store
        .sync_group(
            alice.user_id,
            SyncRequest::new(
                group_id,
                5,
                vec![forged_join, stale_bob_exp, alice_only_exp],
            ),
        )
        .await
        .unwrap();
    assert_eq!(r2.new_seq, 6);
    assert!(matches!(&r2.results[0], CommandResult::Rejected { .. }));
    assert!(matches!(&r2.results[1], CommandResult::Rejected { .. }));
    assert!(matches!(
        &r2.results[2],
        CommandResult::Accepted { seq: 6, .. }
    ));

    let full = store
        .sync_group(alice.user_id, SyncRequest::new(group_id, 0, Vec::new()))
        .await
        .unwrap();
    let replayed = GroupState::replay_validated(group_id, Currency::GBP, &full.events).unwrap();
    assert_eq!(replayed.members, BTreeSet::from([alice.user_id]));
    assert_eq!(replayed.expenses.len(), 2);
    assert_eq!(replayed.net_balances().values().sum::<i64>(), 0);
}

#[sqlx::test(migrations = "./migrations")]
async fn old_entries_cannot_reopen_the_balance_of_someone_who_left(pool: PgPool) {
    let store = PgLedgerStore::new(pool);
    let alice = store
        .upsert_oidc_user("oidc|alice", "Alice", "alice@example.com", true)
        .await
        .unwrap()
        .summary
        .user_id;
    let bob = store
        .upsert_oidc_user("oidc|bob", "Bob", "bob@example.com", true)
        .await
        .unwrap()
        .summary
        .user_id;
    let group_id = Uuid::now_v7();
    store
        .create_group(group_id, "Trip".into(), Currency::GBP, alice, vec![bob])
        .await
        .unwrap();

    let halves = [alice, bob].map(|user_id| SplitShare {
        user_id,
        amount_minor: 500,
    });
    let shared = test_expense(
        group_id,
        alice,
        alice,
        Currency::GBP,
        Decimal::ONE,
        halves.to_vec(),
    );
    let expense_id = shared.kind.expense_id().unwrap();
    let settled = group_event(
        group_id,
        alice,
        EventKind::SettlementRecorded {
            settlement_id: Uuid::now_v7(),
            from_user: bob,
            to_user: alice,
            base_amount_minor: 500,
            note: None,
            scheduled_settlement_id: None,
        },
    );
    let settlement_id = settled.kind.settlement_id().unwrap();
    store
        .sync_group(
            alice,
            SyncRequest::new(group_id, 0, vec![shared.clone(), settled]),
        )
        .await
        .unwrap();
    store.remove_member(group_id, alice, bob).await.unwrap();

    // Alice's own later expense, created and deleted in one batch, touches nobody else.
    let solo = test_expense(
        group_id,
        alice,
        alice,
        Currency::GBP,
        Decimal::ONE,
        vec![SplitShare {
            user_id: alice,
            amount_minor: 1000,
        }],
    );
    let solo_id = solo.kind.expense_id().unwrap();
    let EventKind::ExpenseCreated {
        original_amount,
        fx_snapshot,
        ..
    } = shared.kind
    else {
        unreachable!()
    };
    let patch = |patch| EventKind::ExpensePatched { expense_id, patch };
    let commands = [
        patch(ExpensePatch {
            financial: Some(ExpenseAmountPatch {
                original_amount,
                fx_snapshot,
                splits: vec![SplitShare {
                    user_id: alice,
                    amount_minor: 1000,
                }],
            }),
            ..ExpensePatch::default()
        }),
        EventKind::ExpenseDeleted { expense_id },
        patch(ExpensePatch {
            description: Some("Dinner in Rome".into()),
            ..ExpensePatch::default()
        }),
        patch(ExpensePatch {
            paid_by: Some(alice),
            ..ExpensePatch::default()
        }),
        solo.kind,
        EventKind::ExpenseDeleted {
            expense_id: solo_id,
        },
        EventKind::SettlementPatched {
            settlement_id,
            base_amount_minor: 200,
        },
        EventKind::SettlementDeleted { settlement_id },
    ]
    .map(|kind| group_event(group_id, alice, kind));

    let response = store
        .sync_group(alice, SyncRequest::new(group_id, 0, commands.to_vec()))
        .await
        .unwrap();
    let accepted: Vec<bool> = response
        .results
        .iter()
        .map(|r| matches!(r, CommandResult::Accepted { .. }))
        .collect();
    assert_eq!(
        accepted,
        [false, false, true, true, true, true, false, false]
    );
    assert!(matches!(
        &response.results[1],
        CommandResult::Rejected { reason, .. } if reason.contains("Add them back")
    ));

    let state = GroupState::replay_validated(group_id, Currency::GBP, &response.events).unwrap();
    assert_eq!(state.net_balances().get(&bob).copied().unwrap_or(0), 0);

    // Once Bob is back, the same delete goes through.
    store
        .add_member_by_email(group_id, alice, "bob@example.com")
        .await
        .unwrap();
    let retry = group_event(group_id, alice, EventKind::ExpenseDeleted { expense_id });
    let response = store
        .sync_group(alice, SyncRequest::new(group_id, 0, vec![retry]))
        .await
        .unwrap();
    assert!(matches!(
        response.results[0],
        CommandResult::Accepted { .. }
    ));
}
