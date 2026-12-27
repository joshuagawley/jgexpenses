//! Recurring expenses: a payer, an amount and a split rule that add an expense on each due date.

use std::collections::{BTreeSet, HashSet};

use chrono::{DateTime, NaiveDate, Utc};
use jgexpenses_domain::{
    Currency, DomainError, EventKind, FxSource, FxTable, GroupEvent, Money, RecurrenceFrequency,
    ScheduledSettlementStatus, SplitSpec,
};
use sqlx::{Postgres, Row, Transaction, postgres::PgRow, types::Json};
use uuid::Uuid;

use crate::{
    due_items::occurrence_timestamp,
    error::ApiError,
    fx::stored_rate_on,
    group_log::{GroupLog, parse_db_currency},
    pg_store::PgLedgerStore,
    schedule_timing::{Timing, TimingChange},
    scheduled_settlements::fetch_member_ids,
    store::RecurringExpense,
};

const EVENT_NS: Uuid = Uuid::from_u128(0x7c91_0d10_4a58_47c5_9c2e_8f2a_1100_0003);
const EXPENSE_NS: Uuid = Uuid::from_u128(0x7c91_0d10_4a58_47c5_9c2e_8f2a_1100_0004);

type Tx<'c> = Transaction<'c, Postgres>;

/// A `SELECT` of every column that [`from_row`] reads.
macro_rules! select {
    ($rest:literal) => {
        concat!(
            "SELECT id, group_id, description, paid_by, amount_minor, currency, split, frequency,
                    start_date, end_date, next_run_date, status, created_by, created_at, updated_at
             FROM recurring_expenses ",
            $rest
        )
    };
}

#[derive(Debug, Clone)]
pub struct CreateRecurringExpenseInput {
    pub description: String,
    pub paid_by: Uuid,
    pub original_amount: Money,
    pub split: SplitSpec,
    pub frequency: RecurrenceFrequency,
    pub start_date: NaiveDate,
    pub end_date: Option<NaiveDate>,
}

/// Absent fields are left alone.
#[derive(Debug, Clone, Default)]
pub struct UpdateRecurringExpenseInput {
    pub description: Option<String>,
    pub paid_by: Option<Uuid>,
    pub original_amount: Option<Money>,
    pub split: Option<SplitSpec>,
    pub frequency: Option<RecurrenceFrequency>,
    pub start_date: Option<NaiveDate>,
    pub end_date: Option<NaiveDate>,
    pub clear_end_date: bool,
    pub status: Option<ScheduledSettlementStatus>,
}

/// What each occurrence records.
struct Terms {
    description: String,
    paid_by: Uuid,
    original_amount: Money,
    split: SplitSpec,
}

impl Terms {
    fn checked(self, base_currency: Currency) -> Result<Self, ApiError> {
        let description = self.description.trim().to_owned();
        if description.is_empty() {
            return Err(bad_request(&DomainError::EmptyDescription));
        }
        let amount = self.original_amount;
        if amount.amount_minor <= 0 {
            return Err(ApiError::BadRequest(
                "recurring expense amount must be positive".into(),
            ));
        }
        if amount.currency != base_currency && matches!(self.split, SplitSpec::Exact { .. }) {
            return Err(ApiError::BadRequest(
                "exact amounts need the group's own currency, as the exchange rate changes \
                 each time; split by shares instead"
                    .into(),
            ));
        }
        let split = without_empty_shares(self.split);
        let mut seen = HashSet::new();
        if let Some(repeated) = participants(&split)
            .into_iter()
            .find(|id| !seen.insert(*id))
        {
            return Err(bad_request(&DomainError::DuplicateSplitUser(repeated)));
        }
        split
            .clone()
            .resolve(amount.amount_minor, self.paid_by)
            .map_err(|e| bad_request(&e))?;
        Ok(Self {
            description,
            split,
            ..self
        })
    }

    fn require_active_members(&self, members: &HashSet<Uuid>) -> Result<(), ApiError> {
        if everyone_is_member(self.paid_by, &self.split, members) {
            Ok(())
        } else {
            Err(ApiError::BadRequest(
                "the payer and everyone in the split must be active members of this group".into(),
            ))
        }
    }
}

fn bad_request(err: &DomainError) -> ApiError {
    ApiError::BadRequest(err.to_string())
}

/// Drops people who owe nothing, so that their leaving does not pause the schedule.
fn without_empty_shares(mut split: SplitSpec) -> SplitSpec {
    match &mut split {
        SplitSpec::Equal { .. } => {}
        SplitSpec::Weighted { weights } => weights.retain(|w| w.weight > 0),
        SplitSpec::Exact { splits } => splits.retain(|s| s.amount_minor != 0),
    }
    split
}

fn participants(split: &SplitSpec) -> Vec<Uuid> {
    match split {
        SplitSpec::Equal { participants } => participants.clone(),
        SplitSpec::Weighted { weights } => weights.iter().map(|w| w.user_id).collect(),
        SplitSpec::Exact { splits } => splits.iter().map(|s| s.user_id).collect(),
    }
}

fn everyone_is_member(paid_by: Uuid, split: &SplitSpec, members: &HashSet<Uuid>) -> bool {
    members.contains(&paid_by) && participants(split).iter().all(|id| members.contains(id))
}

fn from_row(row: &PgRow) -> Result<RecurringExpense, ApiError> {
    let timing = Timing::from_row(row)?;
    let currency: String = row.try_get("currency")?;
    let Json(split) = row.try_get("split")?;
    Ok(RecurringExpense {
        id: row.try_get("id")?,
        group_id: row.try_get("group_id")?,
        description: row.try_get("description")?,
        paid_by: row.try_get("paid_by")?,
        original_amount: Money::new(
            row.try_get("amount_minor")?,
            parse_db_currency(&currency, "invalid recurring expense currency in db")?,
        ),
        split,
        frequency: timing.frequency,
        start_date: timing.start_date,
        end_date: timing.end_date,
        next_run_date: timing.next_run_date,
        status: timing.status,
        created_by: row.try_get("created_by")?,
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
    })
}

const fn timing_of(expense: &RecurringExpense) -> Timing {
    Timing {
        frequency: expense.frequency,
        start_date: expense.start_date,
        end_date: expense.end_date,
        next_run_date: expense.next_run_date,
        status: expense.status,
    }
}

fn not_found(id: Uuid) -> ApiError {
    ApiError::NotFound(format!("recurring expense {id} not found"))
}

/// The expense for `due_date`, or `None` while its exchange rate is unknown.
async fn build_occurrence(
    tx: &mut Tx<'_>,
    expense: &RecurringExpense,
    base_currency: Currency,
    due_date: NaiveDate,
    now: DateTime<Utc>,
) -> Result<Option<Result<GroupEvent, DomainError>>, ApiError> {
    let amount = expense.original_amount;
    let mut rates = FxTable::default();
    if amount.currency != base_currency {
        let Some(rate) =
            stored_rate_on(&mut **tx, amount.currency, base_currency, due_date, now).await?
        else {
            return Ok(None);
        };
        rates.upsert(rate);
    }
    let event = rates
        .convert_to_base(amount, base_currency, due_date, FxSource::DailyOfficial)
        .and_then(|fx_snapshot| {
            let splits = expense
                .split
                .clone()
                .resolve(fx_snapshot.base_amount_minor, expense.paid_by)?;
            // The same IDs each time, so that no date is ever recorded twice.
            let key = format!("{}:{due_date}", expense.id);
            Ok(GroupEvent {
                event_id: Uuid::new_v5(&EVENT_NS, key.as_bytes()),
                group_id: expense.group_id,
                seq: None,
                // The payer is an active member, while the schedule's creator may have left.
                actor_id: expense.paid_by,
                created_at: occurrence_timestamp(due_date, now),
                kind: EventKind::ExpenseCreated {
                    expense_id: Uuid::new_v5(&EXPENSE_NS, key.as_bytes()),
                    description: expense.description.clone(),
                    paid_by: expense.paid_by,
                    original_amount: amount,
                    fx_snapshot,
                    splits,
                    occurred_on: Some(due_date),
                    recurring_expense_id: Some(expense.id),
                },
            })
        });
    Ok(Some(event))
}

async fn save_progress(tx: &mut Tx<'_>, id: Uuid, timing: Timing) -> Result<(), ApiError> {
    sqlx::query(
        "UPDATE recurring_expenses
         SET next_run_date = $2, status = $3, updated_at = NOW()
         WHERE id = $1",
    )
    .bind(id)
    .bind(timing.next_run_date)
    .bind(timing.status.as_str())
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// The expenses due from one schedule, and its timing after them. A date without a stored
/// exchange rate stays due, and an expense that can no longer be split pauses the schedule.
async fn take_due_events(
    tx: &mut Tx<'_>,
    expense: &RecurringExpense,
    base_currency: Currency,
    now: DateTime<Utc>,
) -> Result<(Vec<GroupEvent>, Timing), ApiError> {
    let mut timing = timing_of(expense);
    let mut events = Vec::new();
    for due_date in timing.take_due(now.date_naive()) {
        let status = match build_occurrence(tx, expense, base_currency, due_date, now).await? {
            Some(Ok(event)) => {
                events.push(event);
                continue;
            }
            Some(Err(err)) => {
                tracing::error!(error = %err, id = %expense.id, "paused a recurring expense");
                ScheduledSettlementStatus::Paused
            }
            None => {
                tracing::warn!(id = %expense.id, %due_date, "no exchange rate; will retry");
                ScheduledSettlementStatus::Active
            }
        };
        timing.next_run_date = Some(due_date);
        timing.status = status;
        break;
    }
    Ok((events, timing))
}

/// Adds the group's due expenses to its log, pausing any whose people have left.
pub(crate) async fn record_due_in_tx(
    tx: &mut Tx<'_>,
    log: &mut GroupLog,
    now: DateTime<Utc>,
) -> Result<usize, ApiError> {
    let rows = sqlx::query(select!(
        "WHERE group_id = $1 AND status = 'active' AND next_run_date <= $2
         ORDER BY next_run_date ASC, id ASC
         FOR UPDATE"
    ))
    .bind(log.group_id())
    .bind(now.date_naive())
    .fetch_all(&mut **tx)
    .await?;
    if rows.is_empty() {
        return Ok(0);
    }

    let members = fetch_member_ids(tx, log.group_id()).await?;
    let mut events = Vec::new();
    for row in &rows {
        let expense = from_row(row)?;
        let mut timing = timing_of(&expense);
        if everyone_is_member(expense.paid_by, &expense.split, &members) {
            let (due, next) = take_due_events(tx, &expense, log.base_currency(), now).await?;
            events.extend(due);
            timing = next;
        } else {
            timing.status = ScheduledSettlementStatus::Paused;
        }
        save_progress(tx, expense.id, timing).await?;
    }
    log.append_idempotent_batch(tx, &events).await
}

impl PgLedgerStore {
    /// The exchange rates needed by expenses that are due, in `group_ids` or in every group.
    pub async fn rates_for_due_expenses(
        &self,
        group_ids: Option<&[Uuid]>,
        now: DateTime<Utc>,
    ) -> Result<BTreeSet<(Currency, Currency, NaiveDate)>, ApiError> {
        let today = now.date_naive();
        let rows = sqlx::query(
            "SELECT r.currency, g.base_currency, r.frequency, r.start_date, r.end_date,
                    r.next_run_date, r.status
             FROM recurring_expenses r
             INNER JOIN groups g ON g.id = r.group_id
             WHERE r.status = 'active' AND r.next_run_date <= $1
               AND r.currency <> g.base_currency
               AND ($2::uuid[] IS NULL OR r.group_id = ANY($2))",
        )
        .bind(today)
        .bind(group_ids)
        .fetch_all(self.pool())
        .await?;

        let mut needed = BTreeSet::new();
        for row in &rows {
            let currency = |column| -> Result<Currency, ApiError> {
                let raw: String = row.try_get(column)?;
                parse_db_currency(&raw, "invalid currency in db")
            };
            let (from, to) = (currency("currency")?, currency("base_currency")?);
            let due = Timing::from_row(row)?.take_due(today);
            needed.extend(due.into_iter().map(|date| (from, to, date)));
        }
        Ok(needed)
    }

    pub async fn group_base_currency(&self, group_id: Uuid) -> Result<Currency, ApiError> {
        let raw: String = sqlx::query_scalar("SELECT base_currency FROM groups WHERE id = $1")
            .bind(group_id)
            .fetch_optional(self.pool())
            .await?
            .ok_or_else(|| ApiError::NotFound(format!("group {group_id} not found")))?;
        parse_db_currency(&raw, "invalid currency in db")
    }

    pub async fn list_recurring_expenses(
        &self,
        group_id: Uuid,
    ) -> Result<Vec<RecurringExpense>, ApiError> {
        let rows = sqlx::query(select!(
            "WHERE group_id = $1
             ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END,
                      next_run_date ASC NULLS LAST,
                      created_at DESC"
        ))
        .bind(group_id)
        .fetch_all(self.pool())
        .await?;
        rows.iter().map(from_row).collect()
    }

    pub async fn get_recurring_expense(
        &self,
        group_id: Uuid,
        id: Uuid,
    ) -> Result<RecurringExpense, ApiError> {
        let row = sqlx::query(select!("WHERE id = $1 AND group_id = $2"))
            .bind(id)
            .bind(group_id)
            .fetch_optional(self.pool())
            .await?
            .ok_or_else(|| not_found(id))?;
        from_row(&row)
    }

    /// Saves a new recurring expense, leaving any dates already due to be recorded next.
    pub async fn create_recurring_expense(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
        input: CreateRecurringExpenseInput,
        now: DateTime<Utc>,
    ) -> Result<Uuid, ApiError> {
        let mut tx = self.pool().begin().await?;
        let log = GroupLog::lock(&mut tx, group_id).await?;
        log.require_member(&mut tx, actor_id).await?;
        let terms = Terms {
            description: input.description,
            paid_by: input.paid_by,
            original_amount: input.original_amount,
            split: input.split,
        }
        .checked(log.base_currency())?;
        let timing = Timing::starting(
            input.frequency,
            input.start_date,
            input.end_date,
            now.date_naive(),
        )?;
        terms.require_active_members(&fetch_member_ids(&mut tx, group_id).await?)?;

        let id = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO recurring_expenses
                 (id, group_id, description, paid_by, amount_minor, currency, split, participants,
                  frequency, start_date, end_date, next_run_date, status, created_by, created_at,
                  updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $15)",
        )
        .bind(id)
        .bind(group_id)
        .bind(&terms.description)
        .bind(terms.paid_by)
        .bind(terms.original_amount.amount_minor)
        .bind(terms.original_amount.currency.code())
        .bind(Json(&terms.split))
        .bind(participants(&terms.split))
        .bind(timing.frequency.as_str())
        .bind(timing.start_date)
        .bind(timing.end_date)
        .bind(timing.next_run_date)
        .bind(timing.status.as_str())
        .bind(actor_id)
        .bind(now)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(id)
    }

    /// Changes later occurrences. Expenses already recorded stay as they are.
    /// The last entry in a group's log.
    pub async fn group_seq(&self, group_id: Uuid) -> Result<i64, ApiError> {
        Ok(
            sqlx::query_scalar("SELECT current_seq FROM groups WHERE id = $1")
                .bind(group_id)
                .fetch_one(self.pool())
                .await?,
        )
    }

    /// How many expenses schedules have added to a group's log after `seq`.
    pub async fn recurring_expenses_since(
        &self,
        group_id: Uuid,
        seq: i64,
    ) -> Result<usize, ApiError> {
        let count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM group_events
             WHERE group_id = $1 AND seq > $2 AND kind = 'expense_created'
               AND payload ->> 'recurring_expense_id' IS NOT NULL",
        )
        .bind(group_id)
        .bind(seq)
        .fetch_one(self.pool())
        .await?;
        Ok(usize::try_from(count).unwrap_or(0))
    }

    pub async fn update_recurring_expense(
        &self,
        group_id: Uuid,
        id: Uuid,
        actor_id: Uuid,
        input: UpdateRecurringExpenseInput,
        now: DateTime<Utc>,
    ) -> Result<(), ApiError> {
        let mut tx = self.pool().begin().await?;
        let log = GroupLog::lock(&mut tx, group_id).await?;
        log.require_member(&mut tx, actor_id).await?;
        let row = sqlx::query(select!("WHERE id = $1 AND group_id = $2 FOR UPDATE"))
            .bind(id)
            .bind(group_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| not_found(id))?;
        let existing = from_row(&row)?;

        let timing = timing_of(&existing).changed(
            TimingChange {
                frequency: input.frequency,
                start_date: input.start_date,
                end_date: input.end_date,
                clear_end_date: input.clear_end_date,
                status: input.status,
            },
            now.date_naive(),
        )?;
        let terms = Terms {
            description: input.description.unwrap_or(existing.description),
            paid_by: input.paid_by.unwrap_or(existing.paid_by),
            original_amount: input.original_amount.unwrap_or(existing.original_amount),
            split: input.split.unwrap_or(existing.split),
        }
        .checked(log.base_currency())?;
        if timing.status == ScheduledSettlementStatus::Active {
            terms.require_active_members(&fetch_member_ids(&mut tx, group_id).await?)?;
        }

        sqlx::query(
            "UPDATE recurring_expenses
             SET description = $2, paid_by = $3, amount_minor = $4, currency = $5, split = $6,
                 participants = $7, frequency = $8, start_date = $9, end_date = $10,
                 next_run_date = $11, status = $12, updated_at = $13
             WHERE id = $1",
        )
        .bind(id)
        .bind(&terms.description)
        .bind(terms.paid_by)
        .bind(terms.original_amount.amount_minor)
        .bind(terms.original_amount.currency.code())
        .bind(Json(&terms.split))
        .bind(participants(&terms.split))
        .bind(timing.frequency.as_str())
        .bind(timing.start_date)
        .bind(timing.end_date)
        .bind(timing.next_run_date)
        .bind(timing.status.as_str())
        .bind(now)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    pub async fn delete_recurring_expense(&self, group_id: Uuid, id: Uuid) -> Result<(), ApiError> {
        let deleted = sqlx::query("DELETE FROM recurring_expenses WHERE id = $1 AND group_id = $2")
            .bind(id)
            .bind(group_id)
            .execute(self.pool())
            .await?
            .rows_affected();
        if deleted == 0 {
            return Err(not_found(id));
        }
        Ok(())
    }
}
