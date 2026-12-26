//! Bank rows, statements, Splitwise exports and exchange rates.

use chrono::Utc;
use jgexpenses_domain::FxRate;
use jgexpenses_sync_core::{SplitwiseImportSummary, SplitwisePreview, parse_splitwise_csv};
use serde::Serialize;

use super::json;
use crate::api::{ImportedStatement, segment};
use crate::core::AppCore;
use crate::error::AppError;
use crate::operation::{DayRate, Operation};
use crate::upload::{UploadKind, check_upload};
use crate::workspace::Workspace;

#[derive(Serialize)]
struct SplitwiseImported {
    workspace: Workspace,
    summary: SplitwiseImportSummary,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StatementImported {
    workspace: Workspace,
    bank_name: String,
    imported_count: u64,
    duplicate_count: u64,
    skipped_count: u64,
}

impl AppCore {
    pub(crate) async fn import_op(&self, operation: Operation) -> Result<String, AppError> {
        match operation {
            Operation::LoadDayRate { from, to, date } => {
                let path = format!(
                    "/v1/fx/{}/{}/{}",
                    segment(&from),
                    segment(&to),
                    segment(&date)
                );
                let rate: FxRate = self.get(&path).await?;
                json(&DayRate {
                    date,
                    from,
                    to,
                    rate: rate.rate.to_string(),
                    rate_date: rate.rate_date.to_string(),
                })
            }
            Operation::DismissBankTransaction { bank_id } => {
                {
                    let mut state = self.state();
                    let row = state.bank_inbox.iter().find(|r| r.id == bank_id).cloned();
                    state.dismissed_rows.extend(row);
                }
                self.remove_bank_row(&bank_id).await;
                self.send_bank_dismissals(Some(&bank_id)).await;
                json(&self.workspace().await?)
            }
            Operation::RestoreBankTransaction { bank_id } => {
                self.restore_bank_row(&bank_id).await?;
                json(&self.workspace().await?)
            }
            Operation::ImportBankStatement { file_name, content } => {
                self.import_bank_statement(&file_name, &content).await
            }
            Operation::PreviewSplitwise { group_id, csv } => {
                check_upload(UploadKind::Splitwise, "", "", csv.len())?;
                let export = parse_splitwise_csv(&csv)?;
                let preview: SplitwisePreview =
                    self.state().engine(&group_id)?.preview_splitwise(&export)?;
                json(&preview)
            }
            Operation::ImportSplitwise {
                group_id,
                csv,
                member_ids,
            } => {
                let export = parse_splitwise_csv(&csv)?;
                let summary = self
                    .change_group(&group_id, |engine, actor| {
                        Ok(engine.import_splitwise(actor, &export, &member_ids, Utc::now())?)
                    })
                    .await?;
                json(&SplitwiseImported {
                    workspace: self.workspace().await?,
                    summary,
                })
            }
            _ => Err(AppError::local("Not an import operation")),
        }
    }

    async fn import_bank_statement(
        &self,
        file_name: &str,
        content: &str,
    ) -> Result<String, AppError> {
        check_upload(UploadKind::Statement, "", "", content.len())?;
        let sent_name = if file_name.is_empty() {
            "statement.csv"
        } else {
            file_name
        };
        let body = serde_json::json!({ "filename": sent_name, "content": content });
        let imported: ImportedStatement = self
            .call("POST", "/v1/bank-inbox/import", Some(&body))
            .await?;
        let waiting = self.send_bank_dismissals(None).await;
        self.replace_bank_inbox(imported.transactions, &waiting)
            .await;
        json(&StatementImported {
            workspace: self.workspace().await?,
            bank_name: imported.bank_name,
            imported_count: imported.imported_count,
            duplicate_count: imported.duplicate_count,
            skipped_count: imported.skipped_count,
        })
    }
}
