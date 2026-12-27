//! Everything a client can ask for, as one JSON-tagged enum shared by all bindings.

use chrono::NaiveDate;
use jgexpenses_domain::{
    FxRate, Money, RecurrenceFrequency, ScheduledSettlementStatus, parse_currency,
};
use jgexpenses_sync_core::SplitSpec;
use serde::{Deserialize, Deserializer, Serialize};
use uuid::Uuid;

use crate::error::AppError;

/// Largest integer that every client can represent exactly.
const MAX_SAFE_INTEGER: i64 = (1 << 53) - 1;

/// A positive amount of minor units, checked when used so the user gets a clear message.
#[derive(Debug, Clone, Copy)]
pub struct Amount(Option<i64>);

impl<'de> Deserialize<'de> for Amount {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        serde_json::Number::deserialize(deserializer).map(|n| Self(n.as_i64()))
    }
}

impl Amount {
    pub fn get(self) -> Result<i64, AppError> {
        self.0
            .filter(|minor| (1..=MAX_SAFE_INTEGER).contains(minor))
            .ok_or_else(|| {
                AppError::local(
                    "Amount must be a positive whole number within the supported limit.",
                )
            })
    }
}

pub fn money(amount: Amount, currency: &str) -> Result<Money, AppError> {
    Ok(Money::new(amount.get()?, parse_currency(currency)?))
}

/// The official exchange rate to use for an expense on `date`.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DayRate {
    pub date: String,
    pub from: String,
    pub to: String,
    pub rate: String,
    /// Earlier than `date` when that day has no rate of its own.
    pub rate_date: String,
}

impl DayRate {
    fn to_fx_rate(&self) -> Result<FxRate, AppError> {
        Ok(serde_json::from_value(serde_json::json!({
            "rate_date": self.rate_date,
            "from": self.from,
            "to": self.to,
            "rate": self.rate,
        }))?)
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpenseInput {
    pub group_id: String,
    pub paid_by: Uuid,
    pub description: String,
    pub amount_minor: Amount,
    pub currency: String,
    #[serde(default)]
    pub occurred_on: Option<NaiveDate>,
    #[serde(default)]
    pub day_rate: Option<DayRate>,
    /// Defaults to an equal split between all members of a new expense.
    #[serde(default)]
    pub split: Option<SplitSpec>,
}

impl ExpenseInput {
    pub fn money(&self) -> Result<Money, AppError> {
        money(self.amount_minor, &self.currency)
    }

    pub fn fx_rate(&self) -> Result<Option<FxRate>, AppError> {
        self.day_rate.as_ref().map(DayRate::to_fx_rate).transpose()
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Payment {
    pub from_user_id: Uuid,
    pub to_user_id: Uuid,
    pub amount_minor: Amount,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptItemInput {
    pub name: String,
    pub total_minor: i64,
    pub assigned_to: Vec<Uuid>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptSplit {
    pub group_id: String,
    pub expense_id: Uuid,
    pub receipt_id: Uuid,
    pub merchant: Option<String>,
    pub items: Vec<ReceiptItemInput>,
    pub tax_minor: i64,
    pub tip_minor: i64,
    pub discount_minor: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewSchedule {
    pub group_id: String,
    pub from_user: Uuid,
    pub to_user: Uuid,
    pub base_amount_minor: Amount,
    pub note: Option<String>,
    pub frequency: RecurrenceFrequency,
    pub start_date: String,
    pub end_date: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleChanges {
    pub group_id: String,
    pub schedule_id: String,
    #[serde(default)]
    pub from_user: Option<Uuid>,
    #[serde(default)]
    pub to_user: Option<Uuid>,
    #[serde(default)]
    pub base_amount_minor: Option<Amount>,
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default)]
    pub frequency: Option<RecurrenceFrequency>,
    #[serde(default)]
    pub start_date: Option<String>,
    #[serde(default)]
    pub end_date: Option<String>,
    #[serde(default)]
    pub clear_end_date: Option<bool>,
    #[serde(default)]
    pub status: Option<ScheduledSettlementStatus>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewRecurringExpense {
    pub group_id: String,
    pub description: String,
    pub paid_by: Uuid,
    pub amount_minor: Amount,
    pub currency: String,
    /// Defaults to an equal split between all members.
    #[serde(default)]
    pub split: Option<SplitSpec>,
    pub frequency: RecurrenceFrequency,
    pub start_date: NaiveDate,
    #[serde(default)]
    pub end_date: Option<NaiveDate>,
}

/// Absent fields are left alone. The amount and its currency change together.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurringExpenseChanges {
    pub group_id: String,
    pub recurring_expense_id: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub paid_by: Option<Uuid>,
    #[serde(default)]
    pub amount_minor: Option<Amount>,
    #[serde(default)]
    pub currency: Option<String>,
    #[serde(default)]
    pub split: Option<SplitSpec>,
    #[serde(default)]
    pub frequency: Option<RecurrenceFrequency>,
    #[serde(default)]
    pub start_date: Option<NaiveDate>,
    #[serde(default)]
    pub end_date: Option<NaiveDate>,
    #[serde(default)]
    pub clear_end_date: Option<bool>,
    #[serde(default)]
    pub status: Option<ScheduledSettlementStatus>,
}

impl RecurringExpenseChanges {
    pub fn money(&self) -> Result<Option<Money>, AppError> {
        match (self.amount_minor, &self.currency) {
            (Some(amount), Some(currency)) => Ok(Some(money(amount, currency)?)),
            (None, None) => Ok(None),
            _ => Err(AppError::local(
                "The amount and its currency must change together.",
            )),
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Operation {
    LoadWorkspace,
    SyncAllGroups,
    RefreshWorkspace,
    DismissFailedSync {
        group_id: String,
        event_id: Uuid,
    },

    SwitchDevUser {
        user_id: String,
    },
    SendEmailOtp {
        email: String,
    },
    VerifyEmailOtp {
        email: String,
        otp: String,
    },
    SignOut,
    UpdateDisplayName {
        display_name: String,
    },
    ExportAccountData,
    DeleteAccount,

    RecordExpense {
        #[serde(flatten)]
        expense: ExpenseInput,
        /// The inbox row this expense splits, which leaves the inbox.
        #[serde(default)]
        bank_id: Option<Uuid>,
    },
    UpdateExpense {
        #[serde(flatten)]
        expense: ExpenseInput,
        expense_id: Uuid,
    },
    DeleteExpense {
        group_id: String,
        expense_id: Uuid,
    },
    LoadDayRate {
        from: String,
        to: String,
        date: String,
    },
    RecordSettlement {
        group_id: String,
        payments: Vec<Payment>,
    },
    UpdateSettlement {
        group_id: String,
        settlement_id: Uuid,
        amount_minor: Amount,
    },
    DeleteSettlement {
        group_id: String,
        settlement_id: Uuid,
    },

    DismissBankTransaction {
        bank_id: String,
    },
    /// Undoes `DismissBankTransaction`.
    RestoreBankTransaction {
        bank_id: String,
    },
    ImportBankStatement {
        file_name: String,
        content: String,
    },
    PreviewSplitwise {
        group_id: String,
        csv: String,
    },
    ImportSplitwise {
        group_id: String,
        csv: String,
        member_ids: Vec<Uuid>,
    },

    CreateGroup {
        name: String,
        base_currency: String,
    },
    RenameGroup {
        group_id: String,
        name: String,
    },
    DeleteGroup {
        group_id: String,
    },
    RemoveMember {
        group_id: String,
        user_id: String,
    },
    ListInvites {
        group_id: String,
    },
    CreateInvite {
        group_id: String,
    },
    RevokeInvite {
        group_id: String,
        code: String,
    },
    AddMemberByEmail {
        group_id: String,
        email: String,
    },
    JoinByInvite {
        code: String,
    },

    ListScheduledSettlements {
        group_id: String,
    },
    CreateScheduledSettlement(NewSchedule),
    UpdateScheduledSettlement(ScheduleChanges),
    DeleteScheduledSettlement {
        group_id: String,
        schedule_id: String,
    },

    ListRecurringExpenses {
        group_id: String,
    },
    CreateRecurringExpense(NewRecurringExpense),
    UpdateRecurringExpense(RecurringExpenseChanges),
    DeleteRecurringExpense {
        group_id: String,
        recurring_expense_id: String,
    },

    UploadReceipt {
        group_id: String,
        expense_id: String,
        file_name: String,
        mime_type: String,
        data_base64: String,
    },
    ReparseReceipt {
        group_id: String,
        receipt_id: String,
    },
    LoadReceiptImage {
        group_id: String,
        receipt_id: String,
    },
    ApplyReceiptSplit(ReceiptSplit),
}
