use chrono::Utc;
use jgexpenses_backend::{error::ApiError, pg_store::PgLedgerStore};
use jgexpenses_domain::{CommandResult, Currency, Decimal, GroupState, SplitShare, SyncRequest};
use sqlx::PgPool;
use uuid::Uuid;

use crate::common::test_expense;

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
