use chrono::{NaiveDate, Utc};
use jgexpenses_backend::pg_store::PgLedgerStore;
use jgexpenses_domain::{
    CommandResult, Currency, Decimal, EventKind, ExpensePatch, FxSnapshot, FxSource, GroupEvent,
    GroupState, Money, SplitShare, SyncRequest,
};
use sqlx::PgPool;
use uuid::Uuid;

use crate::common::test_expense;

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
            recurring_expense_id: None,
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
            CommandResult::Rejected { event_id, reason, .. } if *event_id == cmd.event_id && !reason.is_empty()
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
        CommandResult::Rejected { event_id, reason, .. }
            if *event_id == valid_event.event_id && reason.contains("another group")
    ));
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
