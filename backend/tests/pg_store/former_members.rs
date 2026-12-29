//! Changing old entries must not reopen the balance of someone who is no longer in the group.

use std::time::Duration;

use jgexpenses_backend::{error::ApiError, pg_store::PgLedgerStore};
use jgexpenses_domain::{
    CommandResult, Currency, Decimal, EventKind, Problem, SplitShare, SyncRequest,
};
use sqlx::PgPool;
use uuid::Uuid;

use crate::common::{group_event, test_expense};

struct Trip {
    store: PgLedgerStore,
    group_id: Uuid,
    alice: Uuid,
    bob: Uuid,
    carol: Uuid,
    expense_id: Uuid,
    settlement_id: Uuid,
}

impl Trip {
    /// Alice paid for herself and Bob, and Bob paid her back, so everyone is settled.
    async fn settled(pool: PgPool) -> Result<Self, ApiError> {
        let store = PgLedgerStore::new(pool);
        let mut users = [Uuid::nil(); 3];
        for (user, name) in users.iter_mut().zip(["alice", "bob", "carol"]) {
            let email = format!("{name}@example.com");
            *user = store
                .upsert_oidc_user(&format!("oidc|{name}"), name, &email, true)
                .await?
                .summary
                .user_id;
        }
        let [alice, bob, carol] = users;
        let group_id = Uuid::now_v7();
        store
            .create_group(
                group_id,
                "Trip".into(),
                Currency::GBP,
                alice,
                vec![bob, carol],
            )
            .await?;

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
        let expense_id = shared.kind.expense_id().unwrap_or_default();
        let settlement_id = Uuid::now_v7();
        let paid_back = EventKind::SettlementRecorded {
            settlement_id,
            from_user: bob,
            to_user: alice,
            base_amount_minor: 500,
            note: None,
            scheduled_settlement_id: None,
        };
        let commands = vec![shared, group_event(group_id, alice, paid_back)];
        store
            .sync_group(alice, SyncRequest::new(group_id, 0, commands))
            .await?;
        Ok(Self {
            store,
            group_id,
            alice,
            bob,
            carol,
            expense_id,
            settlement_id,
        })
    }

    async fn leave(&self, user_id: Uuid) -> Result<(), ApiError> {
        self.store
            .remove_member(self.group_id, self.alice, user_id)
            .await?;
        Ok(())
    }

    /// Has Alice change Bob's settlement and delete the expense she shared with him, each of
    /// which moves his balance. Returns why each was refused, if it was.
    async fn change_old_entries(&self) -> Result<Vec<Result<(), Option<Problem>>>, ApiError> {
        let commands = [
            EventKind::SettlementPatched {
                settlement_id: self.settlement_id,
                base_amount_minor: 200,
            },
            EventKind::ExpenseDeleted {
                expense_id: self.expense_id,
            },
        ]
        .map(|kind| group_event(self.group_id, self.alice, kind));
        let response = self
            .store
            .sync_group(
                self.alice,
                SyncRequest::new(self.group_id, 0, commands.to_vec()),
            )
            .await?;
        Ok(response
            .results
            .into_iter()
            .map(|result| match result {
                CommandResult::Accepted { .. } => Ok(()),
                CommandResult::Rejected { problem, .. } => Err(problem),
            })
            .collect())
    }
}

const ACCEPTED: [Result<(), Option<Problem>>; 2] = [Ok(()), Ok(())];
const REFUSED: [Result<(), Option<Problem>>; 2] = [
    Err(Some(Problem::FormerMemberBalance)),
    Err(Some(Problem::FormerMemberBalance)),
];

#[sqlx::test(migrations = "./migrations")]
async fn old_entries_can_change_while_nobody_has_left(pool: PgPool) {
    let trip = Trip::settled(pool).await.unwrap();
    assert_eq!(trip.change_old_entries().await.unwrap(), ACCEPTED);
}

#[sqlx::test(migrations = "./migrations")]
async fn old_entries_are_kept_after_someone_leaves(pool: PgPool) {
    let trip = Trip::settled(pool).await.unwrap();
    trip.leave(trip.bob).await.unwrap();
    assert_eq!(trip.change_old_entries().await.unwrap(), REFUSED);
}

#[sqlx::test(migrations = "./migrations")]
async fn old_entries_can_change_once_everyone_who_left_is_back(pool: PgPool) {
    let trip = Trip::settled(pool).await.unwrap();
    trip.leave(trip.bob).await.unwrap();
    trip.store
        .add_member_by_email(trip.group_id, trip.alice, "bob@example.com")
        .await
        .unwrap();
    assert_eq!(trip.change_old_entries().await.unwrap(), ACCEPTED);
}

#[sqlx::test(migrations = "./migrations")]
async fn someone_rejoining_does_not_hide_that_another_member_left(pool: PgPool) {
    let trip = Trip::settled(pool).await.unwrap();
    trip.leave(trip.bob).await.unwrap();
    trip.leave(trip.carol).await.unwrap();
    trip.store
        .add_member_by_email(trip.group_id, trip.alice, "carol@example.com")
        .await
        .unwrap();
    assert_eq!(trip.change_old_entries().await.unwrap(), REFUSED);
}

#[sqlx::test(migrations = "./migrations")]
async fn old_entries_are_kept_after_an_account_is_deleted(pool: PgPool) {
    let trip = Trip::settled(pool).await.unwrap();
    trip.store.delete_account(trip.bob).await.unwrap();
    assert_eq!(trip.change_old_entries().await.unwrap(), REFUSED);
}

/// Waits until `count` queries are queued behind a lock in this test's database.
async fn blocked_queries(pool: &PgPool, count: i64) -> sqlx::Result<()> {
    loop {
        let blocked: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM pg_stat_activity
             WHERE datname = current_database() AND wait_event_type = 'Lock'",
        )
        .fetch_one(pool)
        .await?;
        if blocked == count {
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
}

/// Queues Bob's removal and Alice's edits behind a held group lock, then releases it, so that
/// the second one has already started when the first commits.
#[sqlx::test(migrations = "./migrations")]
async fn a_removal_and_an_edit_at_the_same_time_leave_nobody_owing(pool: PgPool) {
    for removal_first in [true, false] {
        let trip = Trip::settled(pool.clone()).await.unwrap();
        let mut holder = pool.begin().await.unwrap();
        sqlx::query("SELECT 1 FROM groups WHERE id = $1 FOR UPDATE")
            .bind(trip.group_id)
            .execute(&mut *holder)
            .await
            .unwrap();

        let removal = async {
            if !removal_first {
                blocked_queries(&pool, 1).await.unwrap();
            }
            trip.leave(trip.bob).await
        };
        let edits = async {
            if removal_first {
                blocked_queries(&pool, 1).await.unwrap();
            }
            trip.change_old_entries().await.unwrap()
        };
        let release = async {
            blocked_queries(&pool, 2).await.unwrap();
            holder.commit().await.unwrap();
        };
        let both = async { tokio::join!(removal, edits, release) };
        let (removed, edited, ()) = tokio::time::timeout(Duration::from_secs(30), both)
            .await
            .unwrap();

        if removal_first {
            removed.unwrap();
            assert_eq!(edited, REFUSED);
        } else {
            assert!(matches!(removed, Err(ApiError::Conflict(_))));
            assert_eq!(edited, ACCEPTED);
        }
    }
}
