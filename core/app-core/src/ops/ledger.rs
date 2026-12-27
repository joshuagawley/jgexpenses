//! Changes to a group's ledger. These work offline and sync later.

use chrono::Utc;
use jgexpenses_domain::{LineItem, Problem, ReceiptSplitInput};
use jgexpenses_sync_core::SplitSpec;
use uuid::Uuid;

use crate::core::AppCore;
use crate::error::AppError;
use crate::operation::{ExpenseInput, Operation, Payment, ReceiptSplit};

impl AppCore {
    pub(crate) async fn ledger_op(&self, operation: Operation) -> Result<(), AppError> {
        match operation {
            Operation::RecordExpense { expense, bank_id } => {
                self.record_expense(expense, bank_id).await
            }
            Operation::UpdateExpense {
                expense,
                expense_id,
            } => self.update_expense(expense, expense_id).await,
            Operation::DeleteExpense {
                group_id,
                expense_id,
            } => {
                self.change_group(&group_id, |engine, actor| {
                    engine.delete_expense(actor, expense_id, Utc::now())?;
                    Ok(())
                })
                .await
            }
            Operation::RecordSettlement { group_id, payments } => {
                self.record_settlement(&group_id, &payments).await
            }
            Operation::UpdateSettlement {
                group_id,
                settlement_id,
                amount_minor,
            } => {
                let amount = amount_minor.get()?;
                self.change_group(&group_id, |engine, actor| {
                    engine.update_settlement(actor, settlement_id, amount, Utc::now())?;
                    Ok(())
                })
                .await
            }
            Operation::DeleteSettlement {
                group_id,
                settlement_id,
            } => {
                self.change_group(&group_id, |engine, actor| {
                    engine.delete_settlement(actor, settlement_id, Utc::now())?;
                    Ok(())
                })
                .await
            }
            Operation::ApplyReceiptSplit(split) => self.apply_receipt_split(split).await,
            _ => Err(AppError::bug("Not a ledger operation")),
        }
    }

    pub(super) fn split_between_everyone(&self, group_id: &str) -> Result<SplitSpec, AppError> {
        Ok(SplitSpec::Equal {
            participants: self
                .state()
                .groups
                .iter()
                .filter(|g| g.group_id == group_id)
                .flat_map(|g| &g.members)
                .map(|m| Uuid::parse_str(&m.user_id))
                .collect::<Result<_, _>>()?,
        })
    }

    async fn record_expense(
        &self,
        input: ExpenseInput,
        bank_id: Option<Uuid>,
    ) -> Result<(), AppError> {
        let money = input.money()?;
        let fx_rate = input.fx_rate()?;
        let bank_row = bank_id.map(|id| id.to_string());
        {
            let state = self.state();
            if let Some(row) = &bank_row
                && !state.bank_inbox.iter().any(|b| b.id == *row)
            {
                return Err(AppError::local(Problem::BankTransactionNotFound));
            }
        }
        let split = match input.split {
            Some(split) => split,
            None => self.split_between_everyone(&input.group_id)?,
        };
        self.change_group(&input.group_id, |engine, actor| {
            let event_id = engine
                .record_expense(
                    actor,
                    input.paid_by,
                    input.description,
                    money,
                    split,
                    input.occurred_on,
                    fx_rate,
                    Utc::now(),
                )?
                .event_id;
            if let Some(id) = bank_id {
                engine.link_bank_transaction(event_id, id);
            }
            Ok(())
        })
        .await?;
        if let Some(row) = bank_row {
            self.remove_bank_row(&row).await;
        }
        Ok(())
    }

    async fn update_expense(&self, input: ExpenseInput, expense_id: Uuid) -> Result<(), AppError> {
        let money = input.money()?;
        let fx_rate = input.fx_rate()?;
        self.change_group(&input.group_id, |engine, actor| {
            engine.update_expense(
                actor,
                expense_id,
                Some(input.description),
                Some(input.paid_by),
                Some(money),
                input.split,
                input.occurred_on,
                fx_rate,
                Utc::now(),
            )?;
            Ok(())
        })
        .await
    }

    async fn record_settlement(
        &self,
        group_id: &str,
        payments: &[Payment],
    ) -> Result<(), AppError> {
        let amounts = payments
            .iter()
            .map(|p| p.amount_minor.get())
            .collect::<Result<Vec<_>, _>>()?;
        self.change_group(group_id, |engine, actor| {
            for (p, amount) in payments.iter().zip(amounts) {
                engine.record_settlement(
                    actor,
                    p.from_user_id,
                    p.to_user_id,
                    amount,
                    Utc::now(),
                )?;
            }
            Ok(())
        })
        .await
    }

    async fn apply_receipt_split(&self, split: ReceiptSplit) -> Result<(), AppError> {
        let input = ReceiptSplitInput {
            items: split
                .items
                .into_iter()
                .map(|item| LineItem {
                    name: item.name,
                    total_minor: item.total_minor,
                    assigned_to: item.assigned_to,
                })
                .collect(),
            tax_minor: split.tax_minor,
            tip_minor: split.tip_minor,
            discount_minor: split.discount_minor,
            paid_by: None,
        };
        self.change_group(&split.group_id, |engine, actor| {
            engine.apply_receipt_split(
                actor,
                split.expense_id,
                split.receipt_id,
                split.merchant,
                input,
                Utc::now(),
            )?;
            Ok(())
        })
        .await
    }

    pub(crate) async fn remove_bank_row(&self, bank_id: &str) {
        self.state().bank_inbox.retain(|b| b.id != bank_id);
        self.save_bank_inbox().await;
    }
}
