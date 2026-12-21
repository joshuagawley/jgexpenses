use std::collections::HashSet;

use chrono::{DateTime, Datelike, Duration, NaiveDate, NaiveTime, Utc};
use jgexpenses_domain::{
    EventKind, GroupEvent, RecurrenceFrequency, ScheduledSettlementStatus, due_occurrences,
    first_occurrence_on_or_after,
};
use sqlx::{Postgres, Row, Transaction, postgres::PgRow};
use uuid::Uuid;

use crate::{
    error::ApiError, group_log::GroupLog, pg_store::PgLedgerStore, store::ScheduledSettlement,
};

const SCHEDULED_EVENT_NS: Uuid = Uuid::from_u128(0x7c91_0d10_4a58_47c5_9c2e_8f2a_1100_0001);
const SCHEDULED_ITEM_NS: Uuid = Uuid::from_u128(0x7c91_0d10_4a58_47c5_9c2e_8f2a_1100_0002);
const MAX_CATCHUP_OCCURRENCES: usize = 64;
const MAX_PAST_START_DAYS: i64 = 366;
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
    let freq_raw: String = row.try_get("frequency")?;
    let status_raw: String = row.try_get("status")?;
    let frequency = RecurrenceFrequency::parse_db(&freq_raw)
        .map_err(|e| ApiError::Internal(format!("invalid schedule frequency in db: {e}")))?;
    let status = ScheduledSettlementStatus::parse_db(&status_raw)
        .map_err(|e| ApiError::Internal(format!("invalid schedule status in db: {e}")))?;

    Ok(ScheduledSettlement {
        id: row.try_get("id")?,
        group_id: row.try_get("group_id")?,
        from_user: row.try_get("from_user")?,
        to_user: row.try_get("to_user")?,
        base_amount_minor: row.try_get("base_amount_minor")?,
        note: row.try_get("note")?,
        frequency,
        start_date: row.try_get("start_date")?,
        end_date: row.try_get("end_date")?,
        next_run_date: row.try_get("next_run_date")?,
        status,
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

fn validate_schedule_fields(
    from_user: Uuid,
    to_user: Uuid,
    base_amount_minor: i64,
    start_date: NaiveDate,
    end_date: Option<NaiveDate>,
    check_start_age_for_today: Option<NaiveDate>,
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
    if let Some(today) = check_start_age_for_today
        && start_date < today - Duration::days(MAX_PAST_START_DAYS)
    {
        return Err(ApiError::BadRequest(
            "start date cannot be more than 1 year in the past".into(),
        ));
    }
    if let Some(end) = end_date
        && end < start_date
    {
        return Err(ApiError::BadRequest(
            "end date must be on or after start date".into(),
        ));
    }
    Ok(())
}

fn occurrence_timestamp(due_date: NaiveDate, now: DateTime<Utc>) -> DateTime<Utc> {
    if due_date == now.date_naive() {
        return now;
    }
    let noon = NaiveTime::from_hms_opt(12, 0, 0).unwrap_or(NaiveTime::MIN);
    due_date.and_time(noon).and_utc()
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

async fn fetch_member_ids(tx: &mut Tx<'_>, group_id: Uuid) -> Result<HashSet<Uuid>, ApiError> {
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

async fn advance_schedule_in_tx(
    tx: &mut Tx<'_>,
    schedule_id: Uuid,
    next_run_date: Option<NaiveDate>,
) -> Result<(), ApiError> {
    let next_status = if next_run_date.is_some() {
        ScheduledSettlementStatus::Active.as_str()
    } else {
        ScheduledSettlementStatus::Completed.as_str()
    };
    sqlx::query(
        "UPDATE scheduled_settlements
         SET next_run_date = $2, status = $3, updated_at = NOW()
         WHERE id = $1",
    )
    .bind(schedule_id)
    .bind(next_run_date)
    .bind(next_status)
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
    frequency: RecurrenceFrequency,
    start_date: NaiveDate,
    end_date: Option<NaiveDate>,
    next_run_date: Option<NaiveDate>,
    status: ScheduledSettlementStatus,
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
    let frequency = input.frequency.unwrap_or(existing.frequency);
    let start_date = input.start_date.unwrap_or(existing.start_date);
    let end_date = if input.clear_end_date {
        None
    } else {
        input.end_date.or(existing.end_date)
    };
    let target_status = match input.status {
        Some(ScheduledSettlementStatus::Completed) => {
            return Err(ApiError::BadRequest(
                "status can only be set to active or paused".into(),
            ));
        }
        Some(status) => status,
        None => existing.status,
    };

    let start_date_changed = input
        .start_date
        .is_some_and(|next| next != existing.start_date);
    validate_schedule_fields(
        from_user,
        to_user,
        base_amount_minor,
        start_date,
        end_date,
        start_date_changed.then_some(today),
    )?;
    if target_status == ScheduledSettlementStatus::Active {
        require_schedule_participants_active(members, from_user, to_user)?;
    }

    let schedule_changed = frequency != existing.frequency
        || start_date != existing.start_date
        || end_date != existing.end_date;
    let (status, next_run_date) = compute_updated_next_run(
        existing,
        target_status,
        frequency,
        start_date,
        end_date,
        schedule_changed,
        today,
    )?;

    Ok(ResolvedScheduleUpdate {
        from_user,
        to_user,
        base_amount_minor,
        note,
        frequency,
        start_date,
        end_date,
        next_run_date,
        status,
    })
}

fn compute_updated_next_run(
    existing: &ScheduledSettlement,
    target_status: ScheduledSettlementStatus,
    frequency: RecurrenceFrequency,
    start_date: NaiveDate,
    end_date: Option<NaiveDate>,
    schedule_changed: bool,
    today: NaiveDate,
) -> Result<(ScheduledSettlementStatus, Option<NaiveDate>), ApiError> {
    if target_status == ScheduledSettlementStatus::Paused {
        return Ok((ScheduledSettlementStatus::Paused, existing.next_run_date));
    }

    let resuming = existing.status != ScheduledSettlementStatus::Active;
    if !resuming
        && !schedule_changed
        && let Some(current_next) = existing.next_run_date
    {
        return Ok((ScheduledSettlementStatus::Active, Some(current_next)));
    }

    let next = first_occurrence_on_or_after(start_date, frequency, today)
        .filter(|date| end_date.is_none_or(|end| *date <= end));
    if next.is_none() {
        return Err(ApiError::BadRequest(
            "no future occurrences remain before the end date".into(),
        ));
    }
    Ok((ScheduledSettlementStatus::Active, next))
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
            let Some(next_run_date) = schedule.next_run_date else {
                continue;
            };
            let (due_dates, next_after) = due_occurrences(
                next_run_date,
                schedule.start_date.day(),
                schedule.frequency,
                schedule.end_date,
                today,
                MAX_CATCHUP_OCCURRENCES,
            );
            for due_date in due_dates {
                events.push(build_scheduled_event(&schedule, due_date, now));
            }
            advance_schedule_in_tx(tx, schedule.id, next_after).await?;
        }

        log.append_idempotent_batch(tx, &events).await
    }

    pub async fn materialize_due_for_group_if_needed(
        &self,
        group_id: Uuid,
        now: DateTime<Utc>,
    ) -> Result<usize, ApiError> {
        let has_due: bool = sqlx::query_scalar(
            "SELECT EXISTS (
                 SELECT 1
                 FROM scheduled_settlements
                 WHERE group_id = $1
                   AND status = 'active'
                   AND next_run_date IS NOT NULL
                   AND next_run_date <= $2
             )",
        )
        .bind(group_id)
        .bind(now.date_naive())
        .fetch_one(self.pool())
        .await?;

        if !has_due {
            return Ok(0);
        }

        let mut tx = self.pool().begin().await?;
        let mut log = GroupLog::lock(&mut tx, group_id).await?;
        let inserted = Self::materialize_due_for_group_in_tx(&mut tx, &mut log, now).await?;
        tx.commit().await?;
        Ok(inserted)
    }

    pub async fn materialize_all_due_scheduled_settlements(
        &self,
        now: DateTime<Utc>,
    ) -> Result<(usize, usize), ApiError> {
        let group_ids: Vec<Uuid> = sqlx::query_scalar(
            "SELECT DISTINCT group_id
             FROM scheduled_settlements
             WHERE status = 'active'
               AND next_run_date IS NOT NULL
               AND next_run_date <= $1
             ORDER BY group_id ASC",
        )
        .bind(now.date_naive())
        .fetch_all(self.pool())
        .await?;

        let mut groups_processed = 0_usize;
        let mut settlements_recorded = 0_usize;
        for group_id in group_ids {
            let mut tx = self.pool().begin().await?;
            let mut log = GroupLog::lock(&mut tx, group_id).await?;
            let recorded = Self::materialize_due_for_group_in_tx(&mut tx, &mut log, now).await?;
            tx.commit().await?;
            groups_processed += 1;
            settlements_recorded += recorded;
        }
        Ok((groups_processed, settlements_recorded))
    }

    pub async fn list_scheduled_settlements(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
        now: DateTime<Utc>,
    ) -> Result<Vec<ScheduledSettlement>, ApiError> {
        self.verify_group_member(group_id, actor_id).await?;
        self.materialize_due_for_group_if_needed(group_id, now)
            .await?;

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
        validate_schedule_fields(
            input.from_user,
            input.to_user,
            input.base_amount_minor,
            input.start_date,
            input.end_date,
            Some(today),
        )?;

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
        .bind(Some(input.start_date))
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
        .bind(resolved.frequency.as_str())
        .bind(resolved.start_date)
        .bind(resolved.end_date)
        .bind(resolved.next_run_date)
        .bind(resolved.status.as_str())
        .bind(now)
        .execute(&mut *tx)
        .await?;

        let materialized = if resolved.status == ScheduledSettlementStatus::Active
            && resolved.next_run_date.is_some_and(|d| d <= today)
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
