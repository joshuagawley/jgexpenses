use std::collections::HashSet;

use chrono::{DateTime, NaiveDate, Utc};
use jgexpenses_domain::{EventKind, GroupEvent, RecurrenceFrequency, ScheduledSettlementStatus};
use sqlx::{Postgres, Row, Transaction, postgres::PgRow};
use uuid::Uuid;

use crate::{
    due_items::occurrence_timestamp,
    error::ApiError,
    group_log::GroupLog,
    pg_store::PgLedgerStore,
    schedule_timing::{Timing, TimingChange},
    store::ScheduledSettlement,
};

const SCHEDULED_EVENT_NS: Uuid = Uuid::from_u128(0x7c91_0d10_4a58_47c5_9c2e_8f2a_1100_0001);
const SCHEDULED_ITEM_NS: Uuid = Uuid::from_u128(0x7c91_0d10_4a58_47c5_9c2e_8f2a_1100_0002);
const MAX_NOTE_CHARS: usize = 120;

type Tx<'c> = Transaction<'c, Postgres>;

#[derive(Debug, Clone)]
pub struct CreateScheduledSettlementInput {
    pub from_user: Uuid,
    pub to_user: Uuid,
    pub base_amount_minor: i64,
    pub note: Option<String>,
    pub frequency: RecurrenceFrequency,
    pub start_date: NaiveDate,
    pub end_date: Option<NaiveDate>,
}

#[derive(Debug, Clone, Default)]
pub struct UpdateScheduledSettlementInput {
    pub from_user: Option<Uuid>,
    pub to_user: Option<Uuid>,
    pub base_amount_minor: Option<i64>,
    pub note: Option<String>,
    pub frequency: Option<RecurrenceFrequency>,
    pub start_date: Option<NaiveDate>,
    pub end_date: Option<NaiveDate>,
    pub clear_end_date: bool,
    pub status: Option<ScheduledSettlementStatus>,
}

fn scheduled_from_row(row: &PgRow) -> Result<ScheduledSettlement, ApiError> {
    let timing = Timing::from_row(row)?;

    Ok(ScheduledSettlement {
        id: row.try_get("id")?,
        group_id: row.try_get("group_id")?,
        from_user: row.try_get("from_user")?,
        to_user: row.try_get("to_user")?,
        base_amount_minor: row.try_get("base_amount_minor")?,
        note: row.try_get("note")?,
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

fn normalize_note(note: Option<String>) -> Result<Option<String>, ApiError> {
    let Some(raw) = note else {
        return Ok(None);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.chars().count() > MAX_NOTE_CHARS {
        return Err(ApiError::BadRequest(format!(
            "note must be {MAX_NOTE_CHARS} characters or fewer"
        )));
    }
    Ok(Some(trimmed.to_owned()))
}

const fn timing_of(schedule: &ScheduledSettlement) -> Timing {
    Timing {
        frequency: schedule.frequency,
        start_date: schedule.start_date,
        end_date: schedule.end_date,
        next_run_date: schedule.next_run_date,
        status: schedule.status,
    }
}

fn validate_transfer(
    from_user: Uuid,
    to_user: Uuid,
    base_amount_minor: i64,
) -> Result<(), ApiError> {
    if base_amount_minor <= 0 {
        return Err(ApiError::BadRequest(
            "scheduled settlement amount must be positive".into(),
        ));
    }
    if from_user == to_user {
        return Err(ApiError::BadRequest(
            "payer and recipient must be different group members".into(),
        ));
    }
    Ok(())
}

fn build_scheduled_event(
    schedule: &ScheduledSettlement,
    due_date: NaiveDate,
    now: DateTime<Utc>,
) -> GroupEvent {
    let key = format!("{}:{due_date}", schedule.id);
    GroupEvent {
        event_id: Uuid::new_v5(&SCHEDULED_EVENT_NS, key.as_bytes()),
        group_id: schedule.group_id,
        seq: None,
        // Use `from_user` (verified active member) so replay remains valid even if creator leaves.
        actor_id: schedule.from_user,
        created_at: occurrence_timestamp(due_date, now),
        kind: EventKind::SettlementRecorded {
            settlement_id: Uuid::new_v5(&SCHEDULED_ITEM_NS, key.as_bytes()),
            from_user: schedule.from_user,
            to_user: schedule.to_user,
            base_amount_minor: schedule.base_amount_minor,
            note: schedule.note.clone(),
            scheduled_settlement_id: Some(schedule.id),
        },
    }
}

pub(crate) async fn fetch_member_ids(
    tx: &mut Tx<'_>,
    group_id: Uuid,
) -> Result<HashSet<Uuid>, ApiError> {
    let ids: Vec<Uuid> =
        sqlx::query_scalar("SELECT user_id FROM group_members WHERE group_id = $1")
            .bind(group_id)
            .fetch_all(&mut **tx)
            .await?;
    Ok(ids.into_iter().collect())
}

async fn fetch_schedule_in_tx(
    tx: &mut Tx<'_>,
    group_id: Uuid,
    schedule_id: Uuid,
    for_update: bool,
) -> Result<ScheduledSettlement, ApiError> {
    let sql = if for_update {
        "SELECT id, group_id, from_user, to_user, base_amount_minor, note, frequency,
                start_date, end_date, next_run_date, status, created_by, created_at, updated_at
         FROM scheduled_settlements
         WHERE id = $1 AND group_id = $2
         FOR UPDATE"
    } else {
        "SELECT id, group_id, from_user, to_user, base_amount_minor, note, frequency,
                start_date, end_date, next_run_date, status, created_by, created_at, updated_at
         FROM scheduled_settlements
         WHERE id = $1 AND group_id = $2"
    };
    let row = sqlx::query(sql)
        .bind(schedule_id)
        .bind(group_id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| {
            ApiError::NotFound(format!("scheduled settlement {schedule_id} not found"))
        })?;
    scheduled_from_row(&row)
}

async fn pause_schedule_in_tx(tx: &mut Tx<'_>, schedule_id: Uuid) -> Result<(), ApiError> {
    sqlx::query(
        "UPDATE scheduled_settlements
         SET status = 'paused', updated_at = NOW()
         WHERE id = $1",
    )
    .bind(schedule_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn save_progress_in_tx(
    tx: &mut Tx<'_>,
    schedule_id: Uuid,
    timing: Timing,
) -> Result<(), ApiError> {
    sqlx::query(
        "UPDATE scheduled_settlements
         SET next_run_date = $2, status = $3, updated_at = NOW()
         WHERE id = $1",
    )
    .bind(schedule_id)
    .bind(timing.next_run_date)
    .bind(timing.status.as_str())
    .execute(&mut **tx)
    .await?;
    Ok(())
}

fn require_schedule_participants_active(
    members: &HashSet<Uuid>,
    from_user: Uuid,
    to_user: Uuid,
) -> Result<(), ApiError> {
    if !members.contains(&from_user) || !members.contains(&to_user) {
        return Err(ApiError::BadRequest(
            "payer and recipient must both be active members of this group".into(),
        ));
    }
    Ok(())
}

struct ResolvedScheduleUpdate {
    from_user: Uuid,
    to_user: Uuid,
    base_amount_minor: i64,
    note: Option<String>,
    timing: Timing,
}

fn resolve_schedule_update(
    existing: &ScheduledSettlement,
    input: UpdateScheduledSettlementInput,
    members: &HashSet<Uuid>,
    today: NaiveDate,
) -> Result<ResolvedScheduleUpdate, ApiError> {
    let from_user = input.from_user.unwrap_or(existing.from_user);
    let to_user = input.to_user.unwrap_or(existing.to_user);
    let base_amount_minor = input
        .base_amount_minor
        .unwrap_or(existing.base_amount_minor);
    let note = match input.note {
        Some(raw) => normalize_note(Some(raw))?,
        None => existing.note.clone(),
    };
    validate_transfer(from_user, to_user, base_amount_minor)?;
    let timing = timing_of(existing).changed(
        TimingChange {
            frequency: input.frequency,
            start_date: input.start_date,
            end_date: input.end_date,
            clear_end_date: input.clear_end_date,
            status: input.status,
        },
        today,
    )?;
    if timing.status == ScheduledSettlementStatus::Active {
        require_schedule_participants_active(members, from_user, to_user)?;
    }

    Ok(ResolvedScheduleUpdate {
        from_user,
        to_user,
        base_amount_minor,
        note,
        timing,
    })
}

impl PgLedgerStore {
    pub(crate) async fn materialize_due_for_group_in_tx(
        tx: &mut Tx<'_>,
        log: &mut GroupLog,
        now: DateTime<Utc>,
    ) -> Result<usize, ApiError> {
        let today = now.date_naive();
        let rows = sqlx::query(
            "SELECT id, group_id, from_user, to_user, base_amount_minor, note, frequency,
                    start_date, end_date, next_run_date, status, created_by, created_at, updated_at
             FROM scheduled_settlements
             WHERE group_id = $1
               AND status = 'active'
               AND next_run_date IS NOT NULL
               AND next_run_date <= $2
             ORDER BY next_run_date ASC, id ASC
             FOR UPDATE",
        )
        .bind(log.group_id())
        .bind(today)
        .fetch_all(&mut **tx)
        .await?;

        if rows.is_empty() {
            return Ok(0);
        }

        let members = fetch_member_ids(tx, log.group_id()).await?;
        let mut events = Vec::new();

        for row in &rows {
            let schedule = scheduled_from_row(row)?;
            if !members.contains(&schedule.from_user) || !members.contains(&schedule.to_user) {
                pause_schedule_in_tx(tx, schedule.id).await?;
                continue;
            }
            let mut timing = timing_of(&schedule);
            for due_date in timing.take_due(today) {
                events.push(build_scheduled_event(&schedule, due_date, now));
            }
            save_progress_in_tx(tx, schedule.id, timing).await?;
        }

        log.append_idempotent_batch(tx, &events).await
    }

    pub async fn list_scheduled_settlements(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
        now: DateTime<Utc>,
    ) -> Result<Vec<ScheduledSettlement>, ApiError> {
        self.verify_group_member(group_id, actor_id).await?;
        self.record_due_for_group(group_id, now).await?;

        let rows = sqlx::query(
            "SELECT id, group_id, from_user, to_user, base_amount_minor, note, frequency,
                    start_date, end_date, next_run_date, status, created_by, created_at, updated_at
             FROM scheduled_settlements
             WHERE group_id = $1
             ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END,
                      next_run_date ASC NULLS LAST,
                      created_at DESC",
        )
        .bind(group_id)
        .fetch_all(self.pool())
        .await?;

        rows.iter().map(scheduled_from_row).collect()
    }

    pub async fn create_scheduled_settlement(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
        input: CreateScheduledSettlementInput,
        now: DateTime<Utc>,
    ) -> Result<(ScheduledSettlement, usize), ApiError> {
        let today = now.date_naive();
        let note = normalize_note(input.note)?;
        validate_transfer(input.from_user, input.to_user, input.base_amount_minor)?;
        let timing = Timing::starting(input.frequency, input.start_date, input.end_date, today)?;

        let mut tx = self.pool().begin().await?;
        let mut log = GroupLog::lock(&mut tx, group_id).await?;
        let members = fetch_member_ids(&mut tx, group_id).await?;
        if !members.contains(&actor_id) {
            return Err(ApiError::Forbidden("not a member of this group".into()));
        }
        require_schedule_participants_active(&members, input.from_user, input.to_user)?;

        let schedule_id = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO scheduled_settlements
                 (id, group_id, from_user, to_user, base_amount_minor, note, frequency,
                  start_date, end_date, next_run_date, status, created_by, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'active', $11, $12, $12)",
        )
        .bind(schedule_id)
        .bind(group_id)
        .bind(input.from_user)
        .bind(input.to_user)
        .bind(input.base_amount_minor)
        .bind(&note)
        .bind(input.frequency.as_str())
        .bind(input.start_date)
        .bind(input.end_date)
        .bind(timing.next_run_date)
        .bind(actor_id)
        .bind(now)
        .execute(&mut *tx)
        .await?;

        let materialized = if input.start_date <= today {
            Self::materialize_due_for_group_in_tx(&mut tx, &mut log, now).await?
        } else {
            0
        };
        let schedule = fetch_schedule_in_tx(&mut tx, group_id, schedule_id, false).await?;
        tx.commit().await?;
        Ok((schedule, materialized))
    }

    pub async fn update_scheduled_settlement(
        &self,
        group_id: Uuid,
        schedule_id: Uuid,
        actor_id: Uuid,
        input: UpdateScheduledSettlementInput,
        now: DateTime<Utc>,
    ) -> Result<(ScheduledSettlement, usize), ApiError> {
        let today = now.date_naive();
        let mut tx = self.pool().begin().await?;
        let mut log = GroupLog::lock(&mut tx, group_id).await?;
        let members = fetch_member_ids(&mut tx, group_id).await?;
        if !members.contains(&actor_id) {
            return Err(ApiError::Forbidden("not a member of this group".into()));
        }

        let existing = fetch_schedule_in_tx(&mut tx, group_id, schedule_id, true).await?;
        let resolved = resolve_schedule_update(&existing, input, &members, today)?;

        sqlx::query(
            "UPDATE scheduled_settlements
             SET from_user = $3,
                 to_user = $4,
                 base_amount_minor = $5,
                 note = $6,
                 frequency = $7,
                 start_date = $8,
                 end_date = $9,
                 next_run_date = $10,
                 status = $11,
                 updated_at = $12
             WHERE id = $1 AND group_id = $2",
        )
        .bind(schedule_id)
        .bind(group_id)
        .bind(resolved.from_user)
        .bind(resolved.to_user)
        .bind(resolved.base_amount_minor)
        .bind(&resolved.note)
        .bind(resolved.timing.frequency.as_str())
        .bind(resolved.timing.start_date)
        .bind(resolved.timing.end_date)
        .bind(resolved.timing.next_run_date)
        .bind(resolved.timing.status.as_str())
        .bind(now)
        .execute(&mut *tx)
        .await?;

        let materialized = if resolved.timing.status == ScheduledSettlementStatus::Active
            && resolved.timing.next_run_date.is_some_and(|d| d <= today)
        {
            Self::materialize_due_for_group_in_tx(&mut tx, &mut log, now).await?
        } else {
            0
        };
        let updated = fetch_schedule_in_tx(&mut tx, group_id, schedule_id, false).await?;
        tx.commit().await?;
        Ok((updated, materialized))
    }

    pub async fn delete_scheduled_settlement(
        &self,
        group_id: Uuid,
        schedule_id: Uuid,
        actor_id: Uuid,
    ) -> Result<(), ApiError> {
        self.verify_group_member(group_id, actor_id).await?;
        let res = sqlx::query("DELETE FROM scheduled_settlements WHERE id = $1 AND group_id = $2")
            .bind(schedule_id)
            .bind(group_id)
            .execute(self.pool())
            .await?;
        if res.rows_affected() == 0 {
            return Err(ApiError::NotFound(format!(
                "scheduled settlement {schedule_id} not found"
            )));
        }
        Ok(())
    }
}
