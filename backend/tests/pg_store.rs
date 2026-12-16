use chrono::{NaiveDate, Utc};
use jgexpenses_backend::{error::ApiError, pg_store::PgLedgerStore};
use jgexpenses_domain::{
    Currency, Decimal, EventKind, FxSnapshot, FxSource, GroupEvent, Money, SplitShare,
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
        .upsert_oidc_user("oidc|alice", "Alice", "alice@example.com")
        .await
        .unwrap();
    let bob = store
        .upsert_oidc_user("oidc|bob", "Bob", "bob@example.com")
        .await
        .unwrap();
    let charlie = store
        .upsert_oidc_user("oidc|charlie", "Charlie", "charlie@example.com")
        .await
        .unwrap();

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

    // Joining a second time is idempotent on membership.
    let rejoined = store
        .join_by_invite(&invite.code, bob.user_id)
        .await
        .unwrap();
    assert_eq!(rejoined.members.len(), 2);

    let with_charlie = store
        .add_member_by_email(group_id, alice.user_id, "CHARLIE@EXAMPLE.COM")
        .await
        .unwrap();
    assert_eq!(with_charlie.members.len(), 3);
    assert_eq!(store.list_groups(charlie.user_id).await.unwrap().len(), 1);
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
        .upsert_oidc_user("oidc|alice", "Alice", "alice@example.com")
        .await
        .unwrap();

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

    let (seq1, delta1, fx_rates) = store
        .sync_group(group_id, alice.user_id, 0, vec![event.clone()])
        .await
        .unwrap();
    assert_eq!(seq1, 1);
    assert_eq!(delta1.len(), 1);
    assert_eq!(delta1[0].seq, Some(1));
    assert_eq!(fx_rates.len(), 1);
    assert_eq!(fx_rates[0].rate, Decimal::new(855, 3));

    // Replaying the same client event_id is idempotent and does not advance seq.
    let (seq2, delta2, _) = store
        .sync_group(group_id, alice.user_id, 0, vec![event])
        .await
        .unwrap();
    assert_eq!(seq2, 1);
    assert_eq!(delta2.len(), 1);
}

#[sqlx::test(migrations = "./migrations")]
async fn bank_inbox_enforces_owner_privacy(pool: PgPool) {
    let store = PgLedgerStore::new(pool.clone());
    let alice = store
        .upsert_oidc_user("oidc|alice", "Alice", "alice@example.com")
        .await
        .unwrap();
    let bob = store
        .upsert_oidc_user("oidc|bob", "Bob", "bob@example.com")
        .await
        .unwrap();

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
    assert!(matches!(
        store
            .promote_bank_transaction(bob.user_id, tx2, Uuid::now_v7())
            .await,
        Err(ApiError::NotFound(_))
    ));

    store
        .dismiss_bank_transaction(alice.user_id, tx1)
        .await
        .unwrap();
    store
        .promote_bank_transaction(alice.user_id, tx2, Uuid::now_v7())
        .await
        .unwrap();
    assert_eq!(store.list_bank_inbox(alice.user_id).await.unwrap().len(), 0);
}

#[sqlx::test(migrations = "./migrations")]
async fn upsert_oidc_user_skips_unchanged_name_and_updates_on_change(pool: PgPool) {
    let store = PgLedgerStore::new(pool);

    let first = store
        .upsert_oidc_user("oidc|alice", "Alice", "alice@example.com")
        .await
        .unwrap();
    let second = store
        .upsert_oidc_user("oidc|alice", "Alice", "alice@example.com")
        .await
        .unwrap();
    assert_eq!(second, first);

    let updated = store
        .upsert_oidc_user("oidc|alice", "Alice Updated", "alice@example.com")
        .await
        .unwrap();
    assert_eq!(updated.user_id, first.user_id);
    assert_eq!(updated.display_name, "Alice Updated");
    assert_eq!(updated.email, "alice@example.com");

    let fetched = store.get_user_by_id(first.user_id).await.unwrap().unwrap();
    assert_eq!(fetched.display_name, "Alice Updated");
}

#[sqlx::test(migrations = "./migrations")]
async fn sync_group_rejects_invalid_domain_events(pool: PgPool) {
    let store = PgLedgerStore::new(pool);
    let alice = store
        .upsert_oidc_user("oidc|alice", "Alice", "alice@example.com")
        .await
        .unwrap();
    let bob = store
        .upsert_oidc_user("oidc|bob", "Bob", "bob@example.com")
        .await
        .unwrap();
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

    let make_expense = |actor_id: Uuid, paid_by: Uuid, splits: Vec<SplitShare>| GroupEvent {
        event_id: Uuid::now_v7(),
        group_id,
        seq: None,
        actor_id,
        created_at: Utc::now(),
        kind: EventKind::ExpenseCreated {
            expense_id: Uuid::now_v7(),
            description: "Dinner".into(),
            paid_by,
            original_amount: Money::new(1000, Currency::GBP),
            fx_snapshot: FxSnapshot {
                rate_date: NaiveDate::from_ymd_opt(2026, 12, 16).unwrap(),
                rate: Decimal::ONE,
                source: FxSource::DailyOfficial,
                base_currency: Currency::GBP,
                base_amount_minor: 1000,
            },
            splits,
        },
    };

    // Splits do not sum to base_amount_minor.
    let bad_sum = make_expense(
        alice.user_id,
        alice.user_id,
        vec![SplitShare {
            user_id: alice.user_id,
            amount_minor: 900,
        }],
    );
    assert!(matches!(
        store
            .sync_group(group_id, alice.user_id, 0, vec![bad_sum])
            .await,
        Err(ApiError::BadRequest(_))
    ));

    // Actor mismatch.
    let wrong_actor = make_expense(
        bob.user_id,
        alice.user_id,
        vec![SplitShare {
            user_id: alice.user_id,
            amount_minor: 1000,
        }],
    );
    assert!(matches!(
        store
            .sync_group(group_id, alice.user_id, 0, vec![wrong_actor])
            .await,
        Err(ApiError::BadRequest(_))
    ));

    // Non-member payer or split participant.
    let non_member = make_expense(
        alice.user_id,
        outsider,
        vec![SplitShare {
            user_id: alice.user_id,
            amount_minor: 1000,
        }],
    );
    assert!(matches!(
        store
            .sync_group(group_id, alice.user_id, 0, vec![non_member])
            .await,
        Err(ApiError::BadRequest(_))
    ));

    // Non-positive or self settlement.
    let zero_settlement = GroupEvent {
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
        },
    };
    assert!(matches!(
        store
            .sync_group(group_id, alice.user_id, 0, vec![zero_settlement])
            .await,
        Err(ApiError::BadRequest(_))
    ));
}
