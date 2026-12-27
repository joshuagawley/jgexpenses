//! Scheduled settlements.

use jgexpenses_domain::{RecurrenceFrequency, ScheduledSettlementStatus};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{NO_BODY, group_path, json};
use crate::api::segment;
use crate::core::{AppCore, ScheduleKind};
use crate::error::AppError;
use crate::operation::{Amount, Operation};
use crate::workspace::Workspace;

const KIND: ScheduleKind = ScheduleKind::Settlement;

/// The backend's schedule create and update payload; absent fields are left alone.
#[derive(Default, Serialize)]
struct SchedulePayload<'a> {
    #[serde(skip_serializing_if = "Option::is_none")]
    from_user: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    to_user: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    base_amount_minor: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    note: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    frequency: Option<RecurrenceFrequency>,
    #[serde(skip_serializing_if = "Option::is_none")]
    start_date: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    end_date: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    clear_end_date: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    status: Option<ScheduledSettlementStatus>,
}

#[derive(Deserialize)]
struct SavedSchedule {
    scheduled_settlement: Schedule,
    materialized_count: u64,
}

#[derive(Deserialize)]
struct Schedules {
    scheduled_settlements: Vec<Schedule>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ScheduleSaved {
    workspace: Workspace,
    schedule: Schedule,
    materialized_count: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ScheduleDeleted {
    workspace: Workspace,
    schedule_id: String,
}

/// Snake case from the backend, camel case to clients.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all(serialize = "camelCase"))]
pub struct Schedule {
    id: String,
    group_id: String,
    from_user: String,
    to_user: String,
    base_amount_minor: i64,
    #[serde(default)]
    note: Option<String>,
    frequency: RecurrenceFrequency,
    start_date: String,
    #[serde(default)]
    end_date: Option<String>,
    #[serde(default)]
    next_run_date: Option<String>,
    status: ScheduledSettlementStatus,
    created_by: String,
    created_at: String,
    updated_at: String,
}

impl AppCore {
    pub(crate) async fn schedule_op(&self, operation: Operation) -> Result<String, AppError> {
        match operation {
            Operation::ListScheduledSettlements { group_id } => {
                let list: Schedules = self
                    .get(&group_path(&group_id, "/scheduled-settlements"))
                    .await?;
                let active = list
                    .scheduled_settlements
                    .iter()
                    .filter(|s| s.status == ScheduledSettlementStatus::Active)
                    .map(|s| s.id.clone())
                    .collect();
                self.state()
                    .active_schedules
                    .insert((KIND, group_id.clone()), active);
                self.update_schedule_count(KIND, &group_id, None).await;
                json(&list.scheduled_settlements)
            }
            Operation::CreateScheduledSettlement(input) => {
                let payload = SchedulePayload {
                    from_user: Some(input.from_user),
                    to_user: Some(input.to_user),
                    base_amount_minor: Some(input.base_amount_minor.get()?),
                    note: input.note.as_deref(),
                    frequency: Some(input.frequency),
                    start_date: Some(&input.start_date),
                    end_date: input.end_date.as_deref(),
                    ..SchedulePayload::default()
                };
                let path = group_path(&input.group_id, "/scheduled-settlements");
                let saved = self.call("POST", &path, Some(&payload)).await?;
                self.apply_saved_schedule(&input.group_id, saved).await
            }
            Operation::UpdateScheduledSettlement(input) => {
                let payload = SchedulePayload {
                    from_user: input.from_user,
                    to_user: input.to_user,
                    base_amount_minor: input.base_amount_minor.map(Amount::get).transpose()?,
                    note: input.note.as_deref(),
                    frequency: input.frequency,
                    start_date: input.start_date.as_deref(),
                    end_date: input.end_date.as_deref(),
                    clear_end_date: input.clear_end_date,
                    status: input.status,
                };
                let path = schedule_path(&input.group_id, &input.schedule_id);
                let saved = self.call("PATCH", &path, Some(&payload)).await?;
                self.apply_saved_schedule(&input.group_id, saved).await
            }
            Operation::DeleteScheduledSettlement {
                group_id,
                schedule_id,
            } => {
                let path = schedule_path(&group_id, &schedule_id);
                self.send("DELETE", &path, NO_BODY, 0).await?;
                self.update_schedule_count(KIND, &group_id, Some((&schedule_id, false)))
                    .await;
                json(&ScheduleDeleted {
                    workspace: self.workspace().await?,
                    schedule_id,
                })
            }
            _ => Err(AppError::local("Not a schedule operation")),
        }
    }

    /// Records a saved schedule locally, pulling in any settlements it already produced.
    async fn apply_saved_schedule(
        &self,
        group_id: &str,
        saved: SavedSchedule,
    ) -> Result<String, AppError> {
        let schedule = saved.scheduled_settlement;
        let active = schedule.status == ScheduledSettlementStatus::Active;
        self.update_schedule_count(KIND, group_id, Some((&schedule.id, active)))
            .await;
        if saved.materialized_count > 0 {
            self.sync_group(group_id, false).await?;
        }
        json(&ScheduleSaved {
            workspace: self.workspace().await?,
            schedule,
            materialized_count: saved.materialized_count,
        })
    }

    /// Updates a group's count of active schedules after `change`: a schedule and whether it is
    /// now active. Before the schedules are listed, only new active ones can be counted.
    pub(super) async fn update_schedule_count(
        &self,
        kind: ScheduleKind,
        group_id: &str,
        change: Option<(&str, bool)>,
    ) {
        {
            let mut state = self.state();
            let state = &mut *state;
            state.groups_version += 1;
            let Some(group) = state.groups.iter_mut().find(|g| g.group_id == group_id) else {
                return;
            };
            let count = match kind {
                ScheduleKind::Settlement => &mut group.active_scheduled_count,
                ScheduleKind::Expense => &mut group.active_recurring_count,
            };
            let tracked = state.active_schedules.get_mut(&(kind, group_id.to_owned()));
            match (tracked, change) {
                (Some(tracked), change) => {
                    match change {
                        Some((id, true)) => {
                            tracked.insert(id.to_owned());
                        }
                        Some((id, false)) => {
                            tracked.remove(id);
                        }
                        None => {}
                    }
                    *count = i64::try_from(tracked.len()).unwrap_or(i64::MAX);
                }
                (None, Some((_, true))) => *count += 1,
                (None, _) => return,
            }
            state.snapshots.remove(group_id);
        }
        self.save_groups().await;
    }
}

fn schedule_path(group_id: &str, schedule_id: &str) -> String {
    group_path(
        group_id,
        &format!("/scheduled-settlements/{}", segment(schedule_id)),
    )
}
