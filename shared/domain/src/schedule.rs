use std::fmt;
use std::str::FromStr;

use chrono::{Datelike, Days, NaiveDate};
use serde::{Deserialize, Serialize};

use crate::DomainError;

/// Recurrence cadence for a scheduled settlement.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "snake_case")]
pub enum RecurrenceFrequency {
    Weekly,
    Fortnightly,
    Monthly,
}

impl RecurrenceFrequency {
    /// Returns the canonical snake-case string representation stored in Postgres.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Weekly => "weekly",
            Self::Fortnightly => "fortnightly",
            Self::Monthly => "monthly",
        }
    }

    /// Parses a persisted database frequency string.
    pub fn parse_db(raw: &str) -> Result<Self, DomainError> {
        raw.trim().parse()
    }
}

impl fmt::Display for RecurrenceFrequency {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for RecurrenceFrequency {
    type Err = DomainError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "weekly" => Ok(Self::Weekly),
            "fortnightly" => Ok(Self::Fortnightly),
            "monthly" => Ok(Self::Monthly),
            other => Err(DomainError::InvalidRecurrenceFrequency(other.to_owned())),
        }
    }
}

/// Lifecycle status of a scheduled settlement.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "snake_case")]
pub enum ScheduledSettlementStatus {
    Active,
    Paused,
    Completed,
}

impl ScheduledSettlementStatus {
    /// Returns the canonical snake-case string representation stored in Postgres.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Paused => "paused",
            Self::Completed => "completed",
        }
    }

    /// Parses a persisted database status string.
    pub fn parse_db(raw: &str) -> Result<Self, DomainError> {
        raw.trim().parse()
    }
}

impl fmt::Display for ScheduledSettlementStatus {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for ScheduledSettlementStatus {
    type Err = DomainError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "active" => Ok(Self::Active),
            "paused" => Ok(Self::Paused),
            "completed" => Ok(Self::Completed),
            other => Err(DomainError::InvalidScheduledSettlementStatus(
                other.to_owned(),
            )),
        }
    }
}

/// Number of calendar days in `(year, month)` (`month` in `1..=12`), handling leap years.
#[must_use]
pub const fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        2 => {
            let is_leap = (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0);
            if is_leap { 29 } else { 28 }
        }
        // April, June, September, November (and any out-of-range fallback)
        _ => 30,
    }
}

fn clamped_month_date(year: i32, month: u32, anchor_day: u32) -> Option<NaiveDate> {
    let day = anchor_day.clamp(1, days_in_month(year, month));
    NaiveDate::from_ymd_opt(year, month, day)
}

fn next_year_month(year: i32, month: u32) -> Option<(i32, u32)> {
    if month == 12 {
        year.checked_add(1).map(|y| (y, 1))
    } else {
        Some((year, month + 1))
    }
}

/// Advances `current` by one period of `frequency`, clamping monthly dates to `anchor_day`.
#[must_use]
pub fn advance_occurrence(
    current: NaiveDate,
    anchor_day: u32,
    frequency: RecurrenceFrequency,
) -> Option<NaiveDate> {
    match frequency {
        RecurrenceFrequency::Weekly => current.checked_add_days(Days::new(7)),
        RecurrenceFrequency::Fortnightly => current.checked_add_days(Days::new(14)),
        RecurrenceFrequency::Monthly => {
            let (next_year, next_month) = next_year_month(current.year(), current.month())?;
            clamped_month_date(next_year, next_month, anchor_day)
        }
    }
}

/// Collects up to `max_count` due occurrence dates starting from `next_run_date` on or before
/// `as_of` (and `end_date` if set), returning the due dates and the next scheduled run date.
#[must_use]
pub fn due_occurrences(
    next_run_date: NaiveDate,
    anchor_day: u32,
    frequency: RecurrenceFrequency,
    end_date: Option<NaiveDate>,
    as_of: NaiveDate,
    max_count: usize,
) -> (Vec<NaiveDate>, Option<NaiveDate>) {
    let mut due = Vec::new();
    let mut cursor = next_run_date;

    while cursor <= as_of && end_date.is_none_or(|end| cursor <= end) && due.len() < max_count {
        due.push(cursor);
        let Some(next) = advance_occurrence(cursor, anchor_day, frequency) else {
            return (due, None);
        };
        cursor = next;
    }

    let next_after = if end_date.is_some_and(|end| cursor > end) {
        None
    } else {
        Some(cursor)
    };
    (due, next_after)
}

/// Computes the first occurrence of a schedule starting on `start_date` that falls on or after
/// `on_or_after`, in O(1) time.
#[must_use]
pub fn first_occurrence_on_or_after(
    start_date: NaiveDate,
    frequency: RecurrenceFrequency,
    on_or_after: NaiveDate,
) -> Option<NaiveDate> {
    if start_date >= on_or_after {
        return Some(start_date);
    }

    match frequency {
        RecurrenceFrequency::Weekly => advance_fixed_interval(start_date, on_or_after, 7),
        RecurrenceFrequency::Fortnightly => advance_fixed_interval(start_date, on_or_after, 14),
        RecurrenceFrequency::Monthly => {
            let anchor_day = start_date.day();
            let candidate =
                clamped_month_date(on_or_after.year(), on_or_after.month(), anchor_day)?;
            if candidate >= on_or_after {
                Some(candidate)
            } else {
                advance_occurrence(candidate, anchor_day, RecurrenceFrequency::Monthly)
            }
        }
    }
}

fn advance_fixed_interval(
    start_date: NaiveDate,
    on_or_after: NaiveDate,
    period_days: i64,
) -> Option<NaiveDate> {
    let delta_days = (on_or_after - start_date).num_days();
    let steps = (delta_days + period_days - 1) / period_days;
    let total_days = u64::try_from(steps.checked_mul(period_days)?).ok()?;
    start_date.checked_add_days(Days::new(total_days))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(y: i32, m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, day).unwrap()
    }

    #[test]
    fn weekly_and_fortnightly_advance_cleanly() {
        assert_eq!(
            advance_occurrence(d(2026, 12, 1), 1, RecurrenceFrequency::Weekly),
            Some(d(2026, 12, 8))
        );
        assert_eq!(
            advance_occurrence(d(2026, 12, 21), 21, RecurrenceFrequency::Fortnightly),
            Some(d(2027, 1, 4))
        );
    }

    #[test]
    fn monthly_clamps_to_month_end_and_restores_anchor_day() {
        // Non-leap year: Jan 31 -> Feb 28 -> Mar 31 -> Apr 30 -> May 31
        let jan = d(2026, 1, 31);
        let feb = advance_occurrence(jan, 31, RecurrenceFrequency::Monthly).unwrap();
        assert_eq!(feb, d(2026, 2, 28));
        let mar = advance_occurrence(feb, 31, RecurrenceFrequency::Monthly).unwrap();
        assert_eq!(mar, d(2026, 3, 31));
        let apr = advance_occurrence(mar, 31, RecurrenceFrequency::Monthly).unwrap();
        assert_eq!(apr, d(2026, 4, 30));
        let may = advance_occurrence(apr, 31, RecurrenceFrequency::Monthly).unwrap();
        assert_eq!(may, d(2026, 5, 31));

        // Leap year: Jan 31 2024 -> Feb 29 2024 -> Mar 31 2024
        let leap_feb =
            advance_occurrence(d(2024, 1, 31), 31, RecurrenceFrequency::Monthly).unwrap();
        assert_eq!(leap_feb, d(2024, 2, 29));
        let leap_mar = advance_occurrence(leap_feb, 31, RecurrenceFrequency::Monthly).unwrap();
        assert_eq!(leap_mar, d(2024, 3, 31));
    }

    #[test]
    fn due_occurrences_respects_end_date_and_max_count() {
        // End date inclusive: Dec 1 and Dec 15 are both due; Dec 29 exceeds end_date -> None.
        let (due, next) = due_occurrences(
            d(2026, 12, 1),
            1,
            RecurrenceFrequency::Fortnightly,
            Some(d(2026, 12, 15)),
            d(2026, 12, 31),
            10,
        );
        assert_eq!(due, vec![d(2026, 12, 1), d(2026, 12, 15)]);
        assert_eq!(next, None);

        // Max count caps batch and preserves next_run_date.
        let (capped, next_after_cap) = due_occurrences(
            d(2026, 1, 1),
            1,
            RecurrenceFrequency::Monthly,
            None,
            d(2026, 6, 1),
            3,
        );
        assert_eq!(capped, vec![d(2026, 1, 1), d(2026, 2, 1), d(2026, 3, 1)]);
        assert_eq!(next_after_cap, Some(d(2026, 4, 1)));
    }

    #[test]
    fn first_occurrence_on_or_after_jumps_accurately() {
        assert_eq!(
            first_occurrence_on_or_after(
                d(2027, 1, 5),
                RecurrenceFrequency::Weekly,
                d(2026, 12, 21)
            ),
            Some(d(2027, 1, 5))
        );
        assert_eq!(
            first_occurrence_on_or_after(
                d(2026, 1, 1),
                RecurrenceFrequency::Weekly,
                d(2026, 1, 15)
            ),
            Some(d(2026, 1, 15))
        );
        assert_eq!(
            first_occurrence_on_or_after(
                d(2026, 1, 1),
                RecurrenceFrequency::Weekly,
                d(2026, 1, 16)
            ),
            Some(d(2026, 1, 22))
        );
        assert_eq!(
            first_occurrence_on_or_after(
                d(2026, 1, 1),
                RecurrenceFrequency::Fortnightly,
                d(2026, 1, 16)
            ),
            Some(d(2026, 1, 29))
        );
        assert_eq!(
            first_occurrence_on_or_after(
                d(2025, 1, 31),
                RecurrenceFrequency::Monthly,
                d(2026, 2, 28)
            ),
            Some(d(2026, 2, 28))
        );
        assert_eq!(
            first_occurrence_on_or_after(
                d(2025, 1, 31),
                RecurrenceFrequency::Monthly,
                d(2026, 3, 1)
            ),
            Some(d(2026, 3, 31))
        );
        assert_eq!(
            first_occurrence_on_or_after(
                d(2026, 1, 5),
                RecurrenceFrequency::Monthly,
                d(2026, 12, 6)
            ),
            Some(d(2027, 1, 5))
        );
    }

    #[test]
    fn frequency_and_status_round_trip() {
        for freq in [
            RecurrenceFrequency::Weekly,
            RecurrenceFrequency::Fortnightly,
            RecurrenceFrequency::Monthly,
        ] {
            assert_eq!(RecurrenceFrequency::parse_db(freq.as_str()).unwrap(), freq);
        }
        assert!(RecurrenceFrequency::parse_db("daily").is_err());

        for status in [
            ScheduledSettlementStatus::Active,
            ScheduledSettlementStatus::Paused,
            ScheduledSettlementStatus::Completed,
        ] {
            assert_eq!(
                ScheduledSettlementStatus::parse_db(status.as_str()).unwrap(),
                status
            );
        }
        assert!(ScheduledSettlementStatus::parse_db("cancelled").is_err());
    }
}
