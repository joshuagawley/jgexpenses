use chrono::{NaiveDate, Utc};
use jgexpenses_backend::{error::ApiError, pg_store::PgLedgerStore};
use std::collections::BTreeSet;

use jgexpenses_domain::{
    CommandResult, Currency, Decimal, EventKind, ExpenseAmountPatch, ExpensePatch, FxSnapshot,
    FxSource, GroupEvent, GroupState, Money, SplitShare, SyncRequest,
};
use sqlx::PgPool;
use uuid::Uuid;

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
async fn sync_group_is_idempotent_and_decodes_fx_decimal(pool: PgPool) {
    sqlx::query(
        "INSERT INTO fx_rates (rate_date, from_currency, to_currency, rate)
         VALUES ($1, $2, $3, $4)",
    )
    .bind(NaiveDate::from_ymd_opt(2026, 12, 16).unwrap())
    .bind("EUR")
    .bind("GBP")
    .bind(Decimal::new(855, 3))
    .execute(&pool)
    .await
    .unwrap();

    let store = PgLedgerStore::new(pool);
    let alice = store
        .upsert_oidc_user("oidc|alice", "Alice", "alice@example.com", true)
        .await
        .unwrap()
        .summary;

    let group_id = Uuid::now_v7();
    store
        .create_group(
            group_id,
            "Ledger".into(),
            Currency::GBP,
            alice.user_id,
            Vec::new(),
        )
        .await
        .unwrap();

    let event_id = Uuid::now_v7();
    let expense_id = Uuid::now_v7();
    let event = GroupEvent {
        event_id,
        group_id,
        seq: None,
        actor_id: alice.user_id,
        created_at: Utc::now(),
        kind: EventKind::ExpenseCreated {
            occurred_on: None,
            expense_id,
            description: "Coffee".into(),
            paid_by: alice.user_id,
            original_amount: Money::new(500, Currency::EUR),
            fx_snapshot: FxSnapshot {
                rate_date: NaiveDate::from_ymd_opt(2026, 12, 16).unwrap(),
                rate: Decimal::new(855, 3),
                source: FxSource::DailyOfficial,
                base_currency: Currency::GBP,
                base_amount_minor: 428,
            },
            splits: vec![SplitShare {
                user_id: alice.user_id,
                amount_minor: 428,
            }],
        },
    };

    let resp1 = store
        .sync_group(
            alice.user_id,
            SyncRequest::new(group_id, 1, vec![event.clone()]),
        )
        .await
        .unwrap();
    assert_eq!(resp1.new_seq, 2);
    assert_eq!(resp1.events.len(), 1);
    assert_eq!(resp1.events[0].seq, Some(2));
    assert_eq!(resp1.fx_rates.len(), 1);
    assert_eq!(resp1.fx_rates[0].rate, Decimal::new(855, 3));
    assert_eq!(
        resp1.results,
        vec![CommandResult::Accepted { event_id, seq: 2 }]
    );

    // Replaying the same client event_id is idempotent and does not advance seq.
    let resp2 = store
        .sync_group(alice.user_id, SyncRequest::new(group_id, 2, vec![event]))
        .await
        .unwrap();
    assert_eq!(resp2.new_seq, 2);
    assert_eq!(resp2.events.len(), 0);
    assert_eq!(
        resp2.results,
        vec![CommandResult::Accepted { event_id, seq: 2 }]
    );
}

#[sqlx::test(migrations = "./migrations")]
async fn bank_inbox_enforces_owner_privacy(pool: PgPool) {
    let store = PgLedgerStore::new(pool.clone());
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

    let tx1 = Uuid::now_v7();
    let tx2 = Uuid::now_v7();
    for (idx, tx_id) in [tx1, tx2].into_iter().enumerate() {
        sqlx::query(
            "INSERT INTO bank_transactions
             (id, user_id, external_tx_id, amount_minor, currency, merchant, booked_at)
             VALUES ($1, $2, $3, $4, 'GBP', $5, $6)",
        )
        .bind(tx_id)
        .bind(alice.user_id)
        .bind(format!("ext-{idx}"))
        .bind(1250_i64)
        .bind("Sainsbury's")
        .bind(Utc::now())
        .execute(&pool)
        .await
        .unwrap();
    }

    assert_eq!(store.list_bank_inbox(alice.user_id).await.unwrap().len(), 2);
    assert_eq!(store.list_bank_inbox(bob.user_id).await.unwrap().len(), 0);

    assert!(matches!(
        store.dismiss_bank_transaction(bob.user_id, tx1).await,
        Err(ApiError::NotFound(_))
    ));

    store
        .dismiss_bank_transaction(alice.user_id, tx1)
        .await
        .unwrap();

    let group_id = Uuid::now_v7();
    store
        .create_group(
            group_id,
            "Flat".into(),
            Currency::GBP,
            alice.user_id,
            vec![bob.user_id],
        )
        .await
        .unwrap();
    let push = |user: Uuid, bank_tx: Uuid| {
        let expense = test_expense(
            group_id,
            user,
            user,
            Currency::GBP,
            Decimal::ONE,
            vec![SplitShare {
                user_id: user,
                amount_minor: 1000,
            }],
        );
        let mut req = SyncRequest::new(group_id, 0, vec![expense]);
        req.bank_links = [(req.commands[0].event_id, bank_tx)].into();
        req
    };
    let accepted = async |user: Uuid, req: SyncRequest| {
        let response = store.sync_group(user, req).await.unwrap();
        matches!(response.results[0], CommandResult::Accepted { .. })
    };

    // Neither someone else's row nor a dismissed one can be split.
    assert!(!accepted(bob.user_id, push(bob.user_id, tx2)).await);
    assert!(!accepted(alice.user_id, push(alice.user_id, tx1)).await);
    assert_eq!(store.list_bank_inbox(alice.user_id).await.unwrap().len(), 1);

    // A rejected expense leaves the row in the inbox.
    let mut invalid = push(alice.user_id, tx2);
    invalid.commands[0].actor_id = bob.user_id;
    assert!(!accepted(alice.user_id, invalid).await);
    assert_eq!(store.list_bank_inbox(alice.user_id).await.unwrap().len(), 1);

    // The first device to sync spends the row; resending that sync is harmless, but a
    // second device's split of the same row is rejected.
    let first = push(alice.user_id, tx2);
    assert!(accepted(alice.user_id, first.clone()).await);
    assert!(accepted(alice.user_id, first.clone()).await);
    assert!(!accepted(alice.user_id, push(alice.user_id, tx2)).await);
    assert_eq!(store.list_bank_inbox(alice.user_id).await.unwrap().len(), 0);

    let log = store
        .sync_group(bob.user_id, SyncRequest::new(group_id, 0, Vec::new()))
        .await
        .unwrap();
    let state = GroupState::replay_validated(group_id, Currency::GBP, &log.events).unwrap();
    assert_eq!(state.expenses.len(), 1);
}

#[sqlx::test(migrations = "./migrations")]
async fn upsert_oidc_user_skips_unchanged_name_and_updates_on_change(pool: PgPool) {
    let store = PgLedgerStore::new(pool);

    let first = store
        .upsert_oidc_user("oidc|alice", "Alice", "alice@example.com", true)
        .await
        .unwrap()
        .summary;
    let second = store
        .upsert_oidc_user("oidc|alice", "Alice", "alice@example.com", true)
        .await
        .unwrap()
        .summary;
    assert_eq!(second, first);

    let updated = store
        .upsert_oidc_user("oidc|alice", "Alice Updated", "alice@example.com", true)
        .await
        .unwrap()
        .summary;
    assert_eq!(updated.user_id, first.user_id);
    assert_eq!(updated.display_name, "Alice Updated");
    assert_eq!(updated.email, "alice@example.com");

    let fetched = store.get_user_by_id(first.user_id).await.unwrap().unwrap();
    assert_eq!(fetched.display_name, "Alice Updated");
}

fn test_expense(
    group_id: Uuid,
    actor_id: Uuid,
    paid_by: Uuid,
    base_currency: Currency,
    rate: Decimal,
    splits: Vec<SplitShare>,
) -> GroupEvent {
    GroupEvent {
        event_id: Uuid::now_v7(),
        group_id,
        seq: None,
        actor_id,
        created_at: Utc::now(),
        kind: EventKind::ExpenseCreated {
            occurred_on: None,
            expense_id: Uuid::now_v7(),
            description: "Dinner".into(),
            paid_by,
            original_amount: Money::new(1000, Currency::GBP),
            fx_snapshot: FxSnapshot {
                rate_date: NaiveDate::from_ymd_opt(2026, 12, 16).unwrap_or_default(),
                rate,
                source: FxSource::DailyOfficial,
                base_currency,
                base_amount_minor: 1000,
            },
            splits,
        },
    }
}

#[sqlx::test(migrations = "./migrations")]
async fn sync_group_rejects_invalid_domain_events(pool: PgPool) {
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
            vec![bob.user_id],
        )
        .await
        .unwrap();

    let alice_split = vec![SplitShare {
        user_id: alice.user_id,
        amount_minor: 1000,
    }];
    let invalid_commands = vec![
        test_expense(
            group_id,
            alice.user_id,
            alice.user_id,
            Currency::GBP,
            Decimal::ONE,
            vec![SplitShare {
                user_id: alice.user_id,
                amount_minor: 900,
            }],
        ),
        test_expense(
            group_id,
            bob.user_id,
            alice.user_id,
            Currency::GBP,
            Decimal::ONE,
            alice_split.clone(),
        ),
        test_expense(
            group_id,
            alice.user_id,
            outsider,
            Currency::GBP,
            Decimal::ONE,
            alice_split.clone(),
        ),
        test_expense(
            group_id,
            alice.user_id,
            alice.user_id,
            Currency::EUR,
            Decimal::ONE,
            alice_split.clone(),
        ),
        test_expense(
            group_id,
            alice.user_id,
            alice.user_id,
            Currency::GBP,
            Decimal::new(2, 0),
            alice_split,
        ),
        GroupEvent {
            event_id: Uuid::now_v7(),
            group_id,
            seq: None,
            actor_id: alice.user_id,
            created_at: Utc::now(),
            kind: EventKind::SettlementRecorded {
                settlement_id: Uuid::now_v7(),
                from_user: alice.user_id,
                to_user: bob.user_id,
                base_amount_minor: 0,
                note: None,
                scheduled_settlement_id: None,
            },
        },
        GroupEvent {
            event_id: Uuid::now_v7(),
            group_id,
            seq: None,
            actor_id: alice.user_id,
            created_at: Utc::now(),
            kind: EventKind::ExpensePatched {
                expense_id: Uuid::now_v7(),
                patch: ExpensePatch::default(),
            },
        },
    ];

    let resp = store
        .sync_group(
            alice.user_id,
            SyncRequest::new(group_id, 2, invalid_commands.clone()),
        )
        .await
        .unwrap();
    assert_eq!(resp.new_seq, 2);
    assert_eq!(resp.events.len(), 0);
    assert_eq!(resp.results.len(), invalid_commands.len());
    for (cmd, result) in invalid_commands.iter().zip(resp.results.iter()) {
        assert!(matches!(
            result,
            CommandResult::Rejected { event_id, reason } if *event_id == cmd.event_id && !reason.is_empty()
        ));
    }
}

#[sqlx::test(migrations = "./migrations")]
async fn sync_group_accepts_valid_commands_even_when_batch_contains_invalid_command(pool: PgPool) {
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

    let group_a = Uuid::now_v7();
    let group_b = Uuid::now_v7();
    store
        .create_group(
            group_a,
            "Trip A".into(),
            Currency::GBP,
            alice.user_id,
            vec![bob.user_id],
        )
        .await
        .unwrap();
    store
        .create_group(
            group_b,
            "Trip B".into(),
            Currency::GBP,
            alice.user_id,
            vec![bob.user_id],
        )
        .await
        .unwrap();

    let valid_event = test_expense(
        group_a,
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
    let invalid_event = test_expense(
        group_a,
        alice.user_id,
        alice.user_id,
        Currency::GBP,
        Decimal::ONE,
        vec![SplitShare {
            user_id: outsider,
            amount_minor: 1000,
        }],
    );

    // Mixed batch + in-batch duplicate event_id: commits valid once, rejects invalid.
    let resp = store
        .sync_group(
            alice.user_id,
            SyncRequest::new(
                group_a,
                2,
                vec![
                    valid_event.clone(),
                    invalid_event.clone(),
                    valid_event.clone(),
                ],
            ),
        )
        .await
        .unwrap();
    assert_eq!(resp.new_seq, 3);
    assert_eq!(resp.events.len(), 1);
    assert_eq!(
        resp.results[0],
        CommandResult::Accepted {
            event_id: valid_event.event_id,
            seq: 3,
        }
    );
    assert!(matches!(
        &resp.results[1],
        CommandResult::Rejected { event_id, .. } if *event_id == invalid_event.event_id
    ));
    assert_eq!(
        resp.results[2],
        CommandResult::Accepted {
            event_id: valid_event.event_id,
            seq: 3,
        }
    );

    // Cross-group event_id reuse must be rejected, not silently accepted.
    let mut cross_group = valid_event.clone();
    cross_group.group_id = group_b;
    let cross_resp = store
        .sync_group(
            alice.user_id,
            SyncRequest::new(group_b, 2, vec![cross_group]),
        )
        .await
        .unwrap();
    assert_eq!(cross_resp.new_seq, 2);
    assert!(matches!(
        &cross_resp.results[0],
        CommandResult::Rejected { event_id, reason }
            if *event_id == valid_event.event_id && reason.contains("another group")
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
async fn sync_group_paginates_delta_events_without_skipping_history(pool: PgPool) {
    let store = PgLedgerStore::new(pool);
    let alice = store
        .upsert_oidc_user("oidc|alice", "Alice", "alice@example.com", true)
        .await
        .unwrap()
        .summary;
    let group_id = Uuid::now_v7();
    store
        .create_group(
            group_id,
            "Paginated".into(),
            Currency::GBP,
            alice.user_id,
            Vec::new(),
        )
        .await
        .unwrap();

    let mut commands = Vec::new();
    for _ in 0..4 {
        commands.push(test_expense(
            group_id,
            alice.user_id,
            alice.user_id,
            Currency::GBP,
            Decimal::ONE,
            vec![SplitShare {
                user_id: alice.user_id,
                amount_minor: 1000,
            }],
        ));
    }
    store
        .sync_group(alice.user_id, SyncRequest::new(group_id, 1, commands))
        .await
        .unwrap();

    let mut collected = Vec::new();
    let mut cursor = 0;
    let mut page_seqs = Vec::new();
    loop {
        let mut req = SyncRequest::new(group_id, cursor, Vec::new());
        req.limit = Some(2);
        let page = store.sync_group(alice.user_id, req).await.unwrap();
        page_seqs.push((page.new_seq, page.events.len(), page.has_more));
        collected.extend(page.events);
        cursor = page.new_seq;
        if !page.has_more {
            break;
        }
    }

    assert_eq!(page_seqs, vec![(2, 2, true), (4, 2, true), (5, 1, false)]);
    let replayed = GroupState::replay_validated(group_id, Currency::GBP, &collected).unwrap();
    assert_eq!(replayed.expenses.len(), 4);
}

#[sqlx::test(migrations = "./migrations")]
async fn sync_group_filters_fx_rates_by_base_currency_latest_date_and_watermark(pool: PgPool) {
    let dec10 = NaiveDate::from_ymd_opt(2026, 12, 10).unwrap();
    let dec12 = NaiveDate::from_ymd_opt(2026, 12, 12).unwrap();
    let dec15 = NaiveDate::from_ymd_opt(2026, 12, 15).unwrap();
    for (date, from, to, rate) in [
        (dec10, "EUR", "GBP", Decimal::new(850, 3)),
        (dec12, "EUR", "GBP", Decimal::new(855, 3)),
        (dec15, "USD", "EUR", Decimal::new(920, 3)),
    ] {
        sqlx::query(
            "INSERT INTO fx_rates (rate_date, from_currency, to_currency, rate) VALUES ($1, $2, $3, $4)",
        )
        .bind(date)
        .bind(from)
        .bind(to)
        .bind(rate)
        .execute(&pool)
        .await
        .unwrap();
    }

    let store = PgLedgerStore::new(pool.clone());
    let alice = store
        .upsert_oidc_user("oidc|alice", "Alice", "alice@example.com", true)
        .await
        .unwrap()
        .summary;
    let group_id = Uuid::now_v7();
    store
        .create_group(
            group_id,
            "FX".into(),
            Currency::GBP,
            alice.user_id,
            Vec::new(),
        )
        .await
        .unwrap();

    // Only the latest EUR->GBP rate is returned (no older date, no USD->EUR).
    let resp1 = store
        .sync_group(alice.user_id, SyncRequest::new(group_id, 1, Vec::new()))
        .await
        .unwrap();
    assert_eq!(resp1.fx_rates.len(), 1);
    assert_eq!(resp1.fx_rates[0].rate_date, dec12);
    assert_eq!(resp1.fx_rates[0].rate, Decimal::new(855, 3));

    // At watermark dec12, no FX rates are returned.
    let mut req2 = SyncRequest::new(group_id, 1, Vec::new());
    req2.fx_since = Some(dec12);
    let resp2 = store.sync_group(alice.user_id, req2).await.unwrap();
    assert_eq!(resp2.fx_rates.len(), 0);

    // After inserting a newer rate, watermark dec12 returns only dec15 EUR->GBP.
    sqlx::query(
        "INSERT INTO fx_rates (rate_date, from_currency, to_currency, rate) VALUES ($1, 'EUR', 'GBP', $2)",
    )
    .bind(dec15)
    .bind(Decimal::new(860, 3))
    .execute(&pool)
    .await
    .unwrap();
    let mut req3 = SyncRequest::new(group_id, 1, Vec::new());
    req3.fx_since = Some(dec12);
    let resp3 = store.sync_group(alice.user_id, req3).await.unwrap();
    assert_eq!(resp3.fx_rates.len(), 1);
    assert_eq!(resp3.fx_rates[0].rate_date, dec15);
}

#[sqlx::test(migrations = "./migrations")]
async fn custom_display_name_is_preserved_across_oidc_logins(pool: PgPool) {
    let store = PgLedgerStore::new(pool.clone());
    let alice = store
        .upsert_oidc_user("oidc|alice", "Alice", "alice@example.com", true)
        .await
        .unwrap()
        .summary;
    assert_eq!(alice.display_name, "Alice");

    let renamed = store
        .update_display_name(alice.user_id, "Alice Custom".into())
        .await
        .unwrap();
    assert_eq!(renamed.display_name, "Alice Custom");

    // Subsequent login on the same store (warm cache) and a fresh store (cold DB) preserves custom name.
    let same_store = store
        .upsert_oidc_user("oidc|alice", "Alice From IdP", "alice@example.com", true)
        .await
        .unwrap()
        .summary;
    assert_eq!(same_store.display_name, "Alice Custom");

    let fresh_store = PgLedgerStore::new(pool);
    let fresh_login = fresh_store
        .upsert_oidc_user("oidc|alice", "Alice From IdP", "alice@example.com", true)
        .await
        .unwrap()
        .summary;
    assert_eq!(fresh_login.display_name, "Alice Custom");
}

#[sqlx::test(migrations = "./migrations")]
async fn delete_account_requires_settled_balances_and_anonymizes_shared_history(pool: PgPool) {
    let store = PgLedgerStore::new(pool.clone());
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

    let shared_group = Uuid::now_v7();
    let solo_group = Uuid::now_v7();
    store
        .create_group(
            shared_group,
            "Flat".into(),
            Currency::GBP,
            alice.user_id,
            vec![bob.user_id],
        )
        .await
        .unwrap();
    store
        .create_group(
            solo_group,
            "Solo".into(),
            Currency::GBP,
            bob.user_id,
            Vec::new(),
        )
        .await
        .unwrap();

    let exp = test_expense(
        shared_group,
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
    store
        .sync_group(alice.user_id, SyncRequest::new(shared_group, 2, vec![exp]))
        .await
        .unwrap();

    // Unsettled balance blocks deletion.
    assert!(matches!(
        store.delete_account(bob.user_id).await,
        Err(ApiError::Conflict(_))
    ));

    // Settle Bob's debt to Alice.
    let settle = GroupEvent {
        event_id: Uuid::now_v7(),
        group_id: shared_group,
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
    store
        .sync_group(bob.user_id, SyncRequest::new(shared_group, 3, vec![settle]))
        .await
        .unwrap();

    store.delete_account(bob.user_id).await.unwrap();

    // Solo group was removed; shared group remains with MemberLeft and anonymized display name.
    let alice_groups = store.list_groups(alice.user_id).await.unwrap();
    assert_eq!(alice_groups.len(), 1);
    assert_eq!(alice_groups[0].members.len(), 1);
    let solo_exists: Option<(Uuid,)> = sqlx::query_as("SELECT id FROM groups WHERE id = $1")
        .bind(solo_group)
        .fetch_optional(&pool)
        .await
        .unwrap();
    assert!(solo_exists.is_none());

    let row: (String, Option<chrono::DateTime<Utc>>) =
        sqlx::query_as("SELECT display_name, deleted_at FROM users WHERE id = $1")
            .bind(bob.user_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(row.0, "Deleted user");
    assert!(row.1.is_some());

    let log = store
        .sync_group(alice.user_id, SyncRequest::new(shared_group, 0, Vec::new()))
        .await
        .unwrap();
    let replayed = GroupState::replay_validated(shared_group, Currency::GBP, &log.events).unwrap();
    assert_eq!(replayed.members, BTreeSet::from([alice.user_id]));
    assert_eq!(replayed.net_balances().values().sum::<i64>(), 0);
}

fn group_event(group_id: Uuid, actor_id: Uuid, kind: EventKind) -> GroupEvent {
    GroupEvent {
        event_id: Uuid::now_v7(),
        group_id,
        seq: None,
        actor_id,
        created_at: Utc::now(),
        kind,
    }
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

#[sqlx::test(migrations = "./migrations")]
async fn oidc_user_without_idp_name_flags_onboarding_until_display_name_is_set(pool: PgPool) {
    let store = PgLedgerStore::new(pool.clone());

    let first = store
        .upsert_oidc_user("oidc|otp-user", "otp.user", "otp.user@example.com", false)
        .await
        .unwrap();
    assert_eq!(first.summary.display_name, "otp.user");
    assert!(first.needs_display_name);

    store
        .update_display_name(first.summary.user_id, "OTP User".into())
        .await
        .unwrap();

    // Warm cache + cold DB both clear needs_display_name and keep custom display_name.
    let cached = store
        .upsert_oidc_user("oidc|otp-user", "otp.user", "otp.user@example.com", false)
        .await
        .unwrap();
    assert_eq!(cached.summary.display_name, "OTP User");
    assert!(!cached.needs_display_name);

    let fresh_store = PgLedgerStore::new(pool);
    let cold = fresh_store
        .upsert_oidc_user("oidc|otp-user", "otp.user", "otp.user@example.com", false)
        .await
        .unwrap();
    assert_eq!(cold.summary.display_name, "OTP User");
    assert!(!cold.needs_display_name);
}
