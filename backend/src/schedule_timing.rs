//! When a schedule runs: the dates shared by scheduled settlements and recurring expenses.

use chrono::{Datelike, Duration, NaiveDate};
use jgexpenses_domain::{
    RecurrenceFrequency, ScheduledSettlementStatus as Status, due_occurrences,
    first_occurrence_on_or_after,
};
use sqlx::{Row, postgres::PgRow};

use crate::error::ApiError;

const MAX_CATCHUP_OCCURRENCES: usize = 64;
const MAX_PAST_START_DAYS: i64 = 366;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Timing {
    pub frequency: RecurrenceFrequency,
    pub start_date: NaiveDate,
    pub end_date: Option<NaiveDate>,
    pub next_run_date: Option<NaiveDate>,
    pub status: Status,
}

/// Absent fields are left alone.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct TimingChange {
    pub frequency: Option<RecurrenceFrequency>,
    pub start_date: Option<NaiveDate>,
    pub end_date: Option<NaiveDate>,
    pub clear_end_date: bool,
    pub status: Option<Status>,
}

impl Timing {
    pub fn starting(
        frequency: RecurrenceFrequency,
        start_date: NaiveDate,
        end_date: Option<NaiveDate>,
        today: NaiveDate,
    ) -> Result<Self, ApiError> {
        check_start_age(start_date, today)?;
        check_order(start_date, end_date)?;
        Ok(Self {
            frequency,
            start_date,
            end_date,
            next_run_date: Some(start_date),
            status: Status::Active,
        })
    }

    pub fn from_row(row: &PgRow) -> Result<Self, ApiError> {
        let frequency: String = row.try_get("frequency")?;
        let status: String = row.try_get("status")?;
        Ok(Self {
            frequency: RecurrenceFrequency::parse_db(&frequency).map_err(|e| {
                ApiError::Internal(format!("invalid schedule frequency in db: {e}"))
            })?,
            start_date: row.try_get("start_date")?,
            end_date: row.try_get("end_date")?,
            next_run_date: row.try_get("next_run_date")?,
            status: Status::parse_db(&status)
                .map_err(|e| ApiError::Internal(format!("invalid schedule status in db: {e}")))?,
        })
    }

    /// Applies `change`. Dates missed while paused are skipped on resuming.
    pub fn changed(self, change: TimingChange, today: NaiveDate) -> Result<Self, ApiError> {
        let status = change.status.unwrap_or(self.status);
        if change.status == Some(Status::Completed) {
            return Err(ApiError::BadRequest(
                "status can only be set to active or paused".into(),
            ));
        }
        let next = Self {
            frequency: change.frequency.unwrap_or(self.frequency),
            start_date: change.start_date.unwrap_or(self.start_date),
            end_date: if change.clear_end_date {
                None
            } else {
                change.end_date.or(self.end_date)
            },
            ..self
        };
        if next.start_date != self.start_date {
            check_start_age(next.start_date, today)?;
        }
        check_order(next.start_date, next.end_date)?;

        if status == Status::Paused {
            return Ok(Self { status, ..next });
        }
        if self.status == Status::Active && next == self && self.next_run_date.is_some() {
            return Ok(self);
        }
        let next_run_date = first_occurrence_on_or_after(next.start_date, next.frequency, today)
            .filter(|date| next.end_date.is_none_or(|end| *date <= end))
            .ok_or_else(|| {
                ApiError::BadRequest("no future occurrences remain before the end date".into())
            })?;
        Ok(Self {
            next_run_date: Some(next_run_date),
            status: Status::Active,
            ..next
        })
    }

    /// Takes the dates due by `today`, moving on to the next one or completing.
    pub fn take_due(&mut self, today: NaiveDate) -> Vec<NaiveDate> {
        let Some(next_run_date) = self.next_run_date else {
            return Vec::new();
        };
        let (due, next) = due_occurrences(
            next_run_date,
            self.start_date.day(),
            self.frequency,
            self.end_date,
            today,
            MAX_CATCHUP_OCCURRENCES,
        );
        self.next_run_date = next;
        self.status = if next.is_some() {
            Status::Active
        } else {
            Status::Completed
        };
        due
    }
}

fn check_start_age(start_date: NaiveDate, today: NaiveDate) -> Result<(), ApiError> {
    if start_date < today - Duration::days(MAX_PAST_START_DAYS) {
        return Err(ApiError::BadRequest(
            "start date cannot be more than 1 year in the past".into(),
        ));
    }
    Ok(())
}

fn check_order(start_date: NaiveDate, end_date: Option<NaiveDate>) -> Result<(), ApiError> {
    if end_date.is_some_and(|end| end < start_date) {
        return Err(ApiError::BadRequest(
            "end date must be on or after start date".into(),
        ));
    }
    Ok(())
}
