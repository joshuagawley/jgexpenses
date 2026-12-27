//! Runs each [`Operation`].

mod account;
mod groups;
mod imports;
mod ledger;
mod receipts;
mod recurring;
mod schedules;

use serde::{Deserialize, Serialize};

use crate::api::segment;
use crate::core::{AppCore, lock};
use crate::error::AppError;
use crate::operation::Operation;
use crate::workspace::Workspace;

pub(crate) fn json(value: &impl Serialize) -> Result<String, AppError> {
    Ok(serde_json::to_string(value)?)
}

pub(crate) fn group_path(group_id: &str, rest: &str) -> String {
    format!("/v1/groups/{}{rest}", segment(group_id))
}

/// A request without a body.
pub(crate) const NO_BODY: Option<&()> = None;

impl AppCore {
    /// Runs an operation given as JSON tagged with `op`, and returns its result as JSON.
    pub async fn execute_json(&self, operation: &str) -> Result<String, AppError> {
        let operation = serde_json::from_str(operation)
            .map_err(|e| AppError::local(format!("Invalid operation: {e}")))?;
        self.execute(operation).await
    }

    pub async fn execute(&self, operation: Operation) -> Result<String, AppError> {
        use Operation as Op;
        match operation {
            op @ (Op::LoadWorkspace
            | Op::SyncAllGroups
            | Op::RefreshWorkspace
            | Op::DismissFailedSync { .. }) => json(&self.workspace_op(op).await?),
            op @ (Op::SwitchDevUser { .. }
            | Op::SendEmailOtp { .. }
            | Op::VerifyEmailOtp { .. }
            | Op::SignOut
            | Op::UpdateDisplayName { .. }
            | Op::ExportAccountData
            | Op::DeleteAccount) => self.account_op(op).await,
            op @ (Op::RecordExpense { .. }
            | Op::UpdateExpense { .. }
            | Op::DeleteExpense { .. }
            | Op::RecordSettlement { .. }
            | Op::UpdateSettlement { .. }
            | Op::DeleteSettlement { .. }
            | Op::ApplyReceiptSplit(_)) => {
                self.ensure_initialized().await?;
                self.ledger_op(op).await?;
                json(&self.workspace().await?)
            }
            op => {
                if !matches!(op, Op::LoadDayRate { .. }) {
                    self.ensure_initialized().await?;
                }
                self.server_op(op).await
            }
        }
    }

    async fn workspace_op(&self, operation: Operation) -> Result<Workspace, AppError> {
        match operation {
            Operation::SyncAllGroups => self.sync_all_groups().await,
            Operation::RefreshWorkspace => self.refresh_workspace().await,
            Operation::DismissFailedSync { group_id, event_id } => {
                self.ensure_initialized().await?;
                self.change_group(&group_id, |engine, _| Ok(engine.dismiss_failed(event_id)))
                    .await?;
                self.workspace().await
            }
            _ => self.load_workspace().await,
        }
    }

    async fn server_op(&self, operation: Operation) -> Result<String, AppError> {
        use Operation as Op;
        match operation {
            op @ (Op::LoadDayRate { .. }
            | Op::DismissBankTransaction { .. }
            | Op::RestoreBankTransaction { .. }
            | Op::ImportBankStatement { .. }
            | Op::PreviewSplitwise { .. }
            | Op::ImportSplitwise { .. }) => self.import_op(op).await,
            op @ (Op::ListInvites { .. } | Op::CreateInvite { .. } | Op::RevokeInvite { .. }) => {
                self.invite_op(op).await
            }
            op @ (Op::ListScheduledSettlements { .. }
            | Op::CreateScheduledSettlement(_)
            | Op::UpdateScheduledSettlement(_)
            | Op::DeleteScheduledSettlement { .. }) => self.schedule_op(op).await,
            op @ (Op::ListRecurringExpenses { .. }
            | Op::CreateRecurringExpense(_)
            | Op::UpdateRecurringExpense(_)
            | Op::DeleteRecurringExpense { .. }) => self.recurring_op(op).await,
            op @ (Op::UploadReceipt { .. }
            | Op::ReparseReceipt { .. }
            | Op::LoadReceiptImage { .. }) => self.receipt_op(op).await,
            op => self.group_op(op).await,
        }
    }

    /// Sends a failure that points at a bug to the server log, once per distinct failure.
    /// `operation` is the JSON passed to `execute_json`.
    pub async fn report_error(&self, operation: &str, error: &AppError) {
        #[derive(Deserialize)]
        struct Tag {
            op: String,
        }

        let name =
            serde_json::from_str::<Tag>(operation).map_or_else(|_| "unknown".into(), |t| t.op);
        // Without a day's rate the expense keeps an estimate, so that failure is expected.
        if !error.is_reportable() || name == "loadDayRate" {
            return;
        }
        let key = (name.clone(), (error.kind, error.message.clone()));
        if !lock(&self.reported).insert(key) {
            return;
        }
        let body = serde_json::json!({
            "operation": name,
            "kind": error.kind,
            "message": error.message,
            "status": error.status,
        });
        // Reporting is best effort; the user already has the original error.
        let _ = self.send("POST", "/v1/client-errors", Some(&body), 0).await;
    }
}
