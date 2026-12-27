//! Recurring expenses. The server records each one when it is due, so these need a connection.

use chrono::{NaiveDate, Utc};
use jgexpenses_domain::{Money, RecurrenceFrequency, ScheduledSettlementStatus, SplitSpec};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{NO_BODY, group_path, json};
use crate::api::segment;
use crate::core::{AppCore, ScheduleKind};
use crate::error::AppError;
use crate::operation::{Operation, money};
use crate::workspace::Workspace;

const KIND: ScheduleKind = ScheduleKind::Expense;

/// The backend's create and update payload; absent fields are left alone.
#[derive(Default, Serialize)]
struct Payload {
    #[serde(skip_serializing_if = "Option::is_none")]
    description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    paid_by: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    original_amount: Option<Money>,
    #[serde(skip_serializing_if = "Option::is_none")]
    split: Option<SplitSpec>,
    #[serde(skip_serializing_if = "Option::is_none")]
    frequency: Option<RecurrenceFrequency>,
    #[serde(skip_serializing_if = "Option::is_none")]
    start_date: Option<NaiveDate>,
    #[serde(skip_serializing_if = "Option::is_none")]
    end_date: Option<NaiveDate>,
    #[serde(skip_serializing_if = "Option::is_none")]
    clear_end_date: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    status: Option<ScheduledSettlementStatus>,
}

/// A recurring expense as the backend sends it.
#[derive(Deserialize)]
struct Body {
    id: String,
    group_id: String,
    description: String,
    paid_by: String,
    original_amount: Money,
    split: SplitSpec,
    frequency: RecurrenceFrequency,
    start_date: NaiveDate,
    #[serde(default)]
    end_date: Option<NaiveDate>,
    #[serde(default)]
    next_run_date: Option<NaiveDate>,
    status: ScheduledSettlementStatus,
    created_by: String,
}

#[derive(Deserialize)]
struct SavedBody {
    recurring_expense: Body,
    materialized_count: u64,
}

#[derive(Deserialize)]
struct ListBody {
    recurring_expenses: Vec<Body>,
}

/// A recurring expense as clients show it. `split` has the shape that they send.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RecurringExpense {
    id: String,
    group_id: String,
    description: String,
    paid_by: String,
    amount_minor: i64,
    currency: &'static str,
    split: SplitSpec,
    frequency: RecurrenceFrequency,
    start_date: NaiveDate,
    end_date: Option<NaiveDate>,
    next_run_date: Option<NaiveDate>,
    status: ScheduledSettlementStatus,
    created_by: String,
    /// Whether an expense is due but has no exchange rate yet.
    waiting_for_rate: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Saved {
    workspace: Workspace,
    recurring_expense: RecurringExpense,
    materialized_count: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Deleted {
    workspace: Workspace,
    recurring_expense_id: String,
}

impl Body {
    fn is_active(&self) -> bool {
        self.status == ScheduledSettlementStatus::Active
    }

    fn into_view(self, base_currency: &str) -> RecurringExpense {
        let currency = self.original_amount.currency.code();
        // The backend records whatever it can before it answers.
        let is_due = self
            .next_run_date
            .is_some_and(|d| d <= Utc::now().date_naive());
        RecurringExpense {
            waiting_for_rate: self.is_active() && is_due && currency != base_currency,
            id: self.id,
            group_id: self.group_id,
            description: self.description,
            paid_by: self.paid_by,
            amount_minor: self.original_amount.amount_minor,
            currency,
            split: self.split,
            frequency: self.frequency,
            start_date: self.start_date,
            end_date: self.end_date,
            next_run_date: self.next_run_date,
            status: self.status,
            created_by: self.created_by,
        }
    }
}

impl AppCore {
    pub(crate) async fn recurring_op(&self, operation: Operation) -> Result<String, AppError> {
        match operation {
            Operation::ListRecurringExpenses { group_id } => {
                self.list_recurring_expenses(&group_id).await
            }
            Operation::CreateRecurringExpense(input) => {
                let split = match input.split {
                    Some(split) => split,
                    None => self.split_between_everyone(&input.group_id)?,
                };
                let payload = Payload {
                    original_amount: Some(money(input.amount_minor, &input.currency)?),
                    description: Some(input.description),
                    paid_by: Some(input.paid_by),
                    split: Some(split),
                    frequency: Some(input.frequency),
                    start_date: Some(input.start_date),
                    end_date: input.end_date,
                    ..Payload::default()
                };
                let path = group_path(&input.group_id, "/recurring-expenses");
                let saved = self.call("POST", &path, Some(&payload)).await?;
                self.apply_saved_recurring(&input.group_id, saved).await
            }
            Operation::UpdateRecurringExpense(input) => {
                let payload = Payload {
                    original_amount: input.money()?,
                    description: input.description,
                    paid_by: input.paid_by,
                    split: input.split,
                    frequency: input.frequency,
                    start_date: input.start_date,
                    end_date: input.end_date,
                    clear_end_date: input.clear_end_date,
                    status: input.status,
                };
                let path = recurring_path(&input.group_id, &input.recurring_expense_id);
                let saved = self.call("PATCH", &path, Some(&payload)).await?;
                self.apply_saved_recurring(&input.group_id, saved).await
            }
            Operation::DeleteRecurringExpense {
                group_id,
                recurring_expense_id,
            } => {
                let path = recurring_path(&group_id, &recurring_expense_id);
                self.send("DELETE", &path, NO_BODY, 0).await?;
                self.update_schedule_count(KIND, &group_id, Some((&recurring_expense_id, false)))
                    .await;
                json(&Deleted {
                    workspace: self.workspace().await?,
                    recurring_expense_id,
                })
            }
            _ => Err(AppError::local("Not a recurring expense operation")),
        }
    }

    async fn list_recurring_expenses(&self, group_id: &str) -> Result<String, AppError> {
        let list: ListBody = self
            .get(&group_path(group_id, "/recurring-expenses"))
            .await?;
        let active = list
            .recurring_expenses
            .iter()
            .filter(|r| r.is_active())
            .map(|r| r.id.clone())
            .collect();
        self.state()
            .active_schedules
            .insert((KIND, group_id.to_owned()), active);
        self.update_schedule_count(KIND, group_id, None).await;
        let base_currency = self.base_currency(group_id);
        let views: Vec<_> = list
            .recurring_expenses
            .into_iter()
            .map(|r| r.into_view(&base_currency))
            .collect();
        json(&views)
    }

    /// Records a saved schedule locally, pulling in any expenses it already produced.
    async fn apply_saved_recurring(
        &self,
        group_id: &str,
        saved: SavedBody,
    ) -> Result<String, AppError> {
        let recurring = saved.recurring_expense;
        let change = Some((recurring.id.as_str(), recurring.is_active()));
        self.update_schedule_count(KIND, group_id, change).await;
        if saved.materialized_count > 0 {
            self.sync_group(group_id, false).await?;
        }
        json(&Saved {
            workspace: self.workspace().await?,
            recurring_expense: recurring.into_view(&self.base_currency(group_id)),
            materialized_count: saved.materialized_count,
        })
    }

    fn base_currency(&self, group_id: &str) -> String {
        self.state()
            .groups
            .iter()
            .find(|g| g.group_id == group_id)
            .map_or_else(String::new, |g| g.base_currency.clone())
    }
}

fn recurring_path(group_id: &str, id: &str) -> String {
    group_path(group_id, &format!("/recurring-expenses/{}", segment(id)))
}
