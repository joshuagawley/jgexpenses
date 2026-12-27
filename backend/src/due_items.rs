//! Adds recurring expenses and scheduled settlements to group logs once they are due.

use chrono::NaiveDate;
use chrono::{DateTime, NaiveTime, Utc};
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

use crate::{error::ApiError, group_log::GroupLog, pg_store::PgLedgerStore, recurring_expenses};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct DueCounts {
    pub expenses: usize,
    pub settlements: usize,
}

/// When an occurrence is recorded as created: now if due today, else noon on its day.
pub(crate) fn occurrence_timestamp(due_date: NaiveDate, now: DateTime<Utc>) -> DateTime<Utc> {
    if due_date == now.date_naive() {
        return now;
    }
    let noon = NaiveTime::from_hms_opt(12, 0, 0).unwrap_or(NaiveTime::MIN);
    due_date.and_time(noon).and_utc()
}

pub(crate) async fn record_due_in_tx(
    tx: &mut Transaction<'_, Postgres>,
    log: &mut GroupLog,
    now: DateTime<Utc>,
) -> Result<DueCounts, ApiError> {
    Ok(DueCounts {
        expenses: recurring_expenses::record_due_in_tx(tx, log, now).await?,
        settlements: PgLedgerStore::materialize_due_for_group_in_tx(tx, log, now).await?,
    })
}

/// Records what is due before `user_id` leaves, so that their balance includes it. Refuses if
/// an expense of theirs still waits for an exchange rate, as it would be lost once they go.
pub(crate) async fn record_due_before_leaving(
    tx: &mut Transaction<'_, Postgres>,
    log: &mut GroupLog,
    user_id: Uuid,
    now: DateTime<Utc>,
) -> Result<(), ApiError> {
    record_due_in_tx(tx, log, now).await?;
    let waiting: Option<String> = sqlx::query_scalar(
        "SELECT description FROM recurring_expenses
         WHERE group_id = $1 AND status = 'active' AND next_run_date <= $2
           AND (paid_by = $3 OR $3 = ANY(participants))
         LIMIT 1",
    )
    .bind(log.group_id())
    .bind(now.date_naive())
    .bind(user_id)
    .fetch_optional(&mut **tx)
    .await?;
    waiting.map_or(Ok(()), |description| {
        Err(ApiError::Conflict(format!(
            "\"{description}\" is due but waiting for an exchange rate. \
             Try again later, or pause it first."
        )))
    })
}

impl PgLedgerStore {
    /// Records what is due in one group. An expense without a stored exchange rate stays due.
    pub async fn record_due_for_group(
        &self,
        group_id: Uuid,
        now: DateTime<Utc>,
    ) -> Result<DueCounts, ApiError> {
        let has_due: bool = sqlx::query_scalar(
            "SELECT EXISTS (
                 SELECT 1 FROM scheduled_settlements
                 WHERE group_id = $1 AND status = 'active' AND next_run_date <= $2
             ) OR EXISTS (
                 SELECT 1 FROM recurring_expenses
                 WHERE group_id = $1 AND status = 'active' AND next_run_date <= $2
             )",
        )
        .bind(group_id)
        .bind(now.date_naive())
        .fetch_one(self.pool())
        .await?;
        if !has_due {
            return Ok(DueCounts::default());
        }

        let mut tx = self.pool().begin().await?;
        let mut log = GroupLog::lock(&mut tx, group_id).await?;
        let counts = record_due_in_tx(&mut tx, &mut log, now).await?;
        tx.commit().await?;
        Ok(counts)
    }

    /// Records what is due in every group, returning how many groups had something due.
    /// A group that fails does not hold up the rest, but its error is still returned.
    pub async fn record_all_due(&self, now: DateTime<Utc>) -> Result<(usize, DueCounts), ApiError> {
        let group_ids: Vec<Uuid> = sqlx::query_scalar(
            "SELECT group_id FROM scheduled_settlements
             WHERE status = 'active' AND next_run_date <= $1
             UNION
             SELECT group_id FROM recurring_expenses
             WHERE status = 'active' AND next_run_date <= $1
             ORDER BY group_id ASC",
        )
        .bind(now.date_naive())
        .fetch_all(self.pool())
        .await?;

        let mut total = DueCounts::default();
        let mut failed = None;
        for &group_id in &group_ids {
            match self.record_due_for_group(group_id, now).await {
                Ok(counts) => {
                    total.expenses += counts.expenses;
                    total.settlements += counts.settlements;
                }
                Err(err) => {
                    tracing::error!(error = %err, %group_id, "recording due items failed");
                    failed.get_or_insert(err);
                }
            }
        }
        failed.map_or(Ok((group_ids.len(), total)), Err)
    }
}
