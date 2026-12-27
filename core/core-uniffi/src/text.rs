//! What the apps put into words: every failure they can be told about, and the words they lend the
//! core. These repeat the types they expose, and do not compile unless they match.

use jgexpenses_app_core::Labels;
use jgexpenses_domain::Problem;

#[uniffi::remote(Enum)]
pub enum Problem {
    Unexpected,
    Offline,
    ServerUnavailable {
        status: u16,
    },
    RequestFailed {
        status: u16,
    },
    SessionExpired,
    AccountDeleted,
    AccountChanged,
    EmailSignInUnavailable,
    CodeNotSent,
    InvalidCode,
    TooManyAttempts,
    SignInIncomplete,
    DisplayNameEmpty,
    DisplayNameTooLong {
        max: u32,
    },
    AccountNotSettled {
        group: String,
    },
    GroupNotFound,
    NotAMember,
    GroupNameEmpty,
    GroupNameTooLong {
        max: u32,
    },
    GroupNotSettled,
    InvalidEmail,
    NoAccountWithEmail,
    MemberNotFound,
    MemberNotSettled,
    InviteNotFound,
    InviteExpired,
    DescriptionEmpty,
    InvalidAmount,
    SplitMismatch,
    SplitEmpty,
    PersonNotInGroup,
    ExactSplitNeedsGroupCurrency,
    NoExchangeRate {
        from: String,
        to: String,
    },
    FormerMemberBalance,
    SamePayerAndRecipient,
    NoteTooLong {
        max: u32,
    },
    ScheduleNotFound,
    StartDateTooEarly,
    EndDateBeforeStart,
    NothingLeftToRepeat,
    DueExpenseNeedsRate {
        description: String,
    },
    UnsupportedReceipt,
    ReceiptSize {
        max_mb: u32,
    },
    ReceiptNotFound,
    BankTransactionNotFound,
    BankTransactionUsed,
    StatementSize {
        max_mb: u32,
    },
    StatementNoDate,
    StatementNoMerchant,
    StatementNoAmount,
    StatementEmpty,
    StatementTooLong {
        max: u32,
    },
    UnreadableCsv,
    SplitwiseSize {
        max_mb: u32,
    },
    NotSplitwise,
    SplitwiseTotals,
    SplitwiseMembers,
    SplitwiseRowCurrency {
        row: String,
        base: String,
        currency: String,
    },
    SplitwiseRowColumns {
        row: String,
        expected: u32,
        found: u32,
    },
    SplitwiseRowValue {
        row: String,
        value: String,
    },
    SplitwiseRowUnbalanced {
        row: String,
    },
    SplitwiseRowPayers {
        row: String,
    },
    SplitwiseRowPayment {
        row: String,
    },
    SplitwiseRowShare {
        row: String,
    },
}

#[uniffi::remote(Record)]
pub struct Labels {
    pub you: String,
    pub former_member: String,
    pub you_paid: String,
    pub paid_you: String,
    pub paid: String,
    pub expense_edit: String,
    pub expense_deletion: String,
    pub settlement: String,
    pub settlement_edit: String,
    pub settlement_deletion: String,
    pub receipt_scan: String,
    pub other_change: String,
}

/// Reads a problem inside the core's JSON, or nothing if this version does not know it.
#[uniffi::export]
#[allow(clippy::needless_pass_by_value)]
pub fn problem_from_json(json: String) -> Option<Problem> {
    serde_json::from_str(&json).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_problems_it_knows() {
        let read = |json: &str| problem_from_json(json.to_owned());
        assert_eq!(
            read(r#"{"code": "receiptSize", "maxMb": 8}"#),
            Some(Problem::ReceiptSize { max_mb: 8 })
        );
        assert_eq!(read(r#"{"code": "fromTheFuture"}"#), None);
    }
}
