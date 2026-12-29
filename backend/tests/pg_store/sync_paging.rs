use jgexpenses_backend::{error::ApiError, pg_store::PgLedgerStore};
use jgexpenses_domain::{Currency, Decimal, SplitShare, SyncRequest};
use sqlx::PgPool;
use uuid::Uuid;

use crate::common::test_expense;

/// Creates a group holding `count` events, counting the creator's own `MemberJoined`.
async fn group_with_events(store: &PgLedgerStore, count: usize) -> Result<(Uuid, Uuid), ApiError> {
    let alice = store
        .upsert_oidc_user("oidc|alice", "Alice", "alice@example.com", true)
        .await?
        .summary
        .user_id;
    let group_id = Uuid::now_v7();
    store
        .create_group(
            group_id,
            "Long history".into(),
            Currency::GBP,
            alice,
            Vec::new(),
        )
        .await?;
    let commands = (1..count)
        .map(|_| {
            test_expense(
                group_id,
                alice,
                alice,
                Currency::GBP,
                Decimal::ONE,
                vec![SplitShare {
                    user_id: alice,
                    amount_minor: 1000,
                }],
            )
        })
        .collect();
    store
        .sync_group(alice, SyncRequest::new(group_id, 0, commands))
        .await?;
    Ok((group_id, alice))
}

#[sqlx::test(migrations = "./migrations")]
async fn sync_without_a_limit_returns_500_events_per_page(pool: PgPool) {
    let store = PgLedgerStore::new(pool);
    let (group_id, alice) = group_with_events(&store, 501).await.unwrap();

    let first = store
        .sync_group(alice, SyncRequest::new(group_id, 0, Vec::new()))
        .await
        .unwrap();
    assert_eq!(
        (first.events.len(), first.new_seq, first.has_more),
        (500, 500, true)
    );

    let second = store
        .sync_group(alice, SyncRequest::new(group_id, first.new_seq, Vec::new()))
        .await
        .unwrap();
    assert_eq!(
        (second.events.len(), second.new_seq, second.has_more),
        (1, 501, false)
    );
    assert_eq!(second.events[0].seq, Some(501));
}

#[sqlx::test(migrations = "./migrations")]
async fn sync_honours_an_explicit_limit_below_the_default(pool: PgPool) {
    let store = PgLedgerStore::new(pool);
    let (group_id, alice) = group_with_events(&store, 501).await.unwrap();

    let mut req = SyncRequest::new(group_id, 0, Vec::new());
    req.limit = Some(100);
    let page = store.sync_group(alice, req).await.unwrap();
    assert_eq!(
        (page.events.len(), page.new_seq, page.has_more),
        (100, 100, true)
    );
}
