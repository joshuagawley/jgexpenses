use std::collections::BTreeSet;

use chrono::Utc;
use jgexpenses_backend::{error::ApiError, pg_store::PgLedgerStore};
use jgexpenses_domain::{
    Currency, Decimal, EventKind, GroupEvent, GroupState, SplitShare, SyncRequest,
};
use sqlx::PgPool;
use uuid::Uuid;

use crate::common::test_expense;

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
