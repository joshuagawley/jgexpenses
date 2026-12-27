use serde::{Deserialize, Deserializer, Serialize};

use crate::DomainError;

/// A failure a user can be told about, as a code and the values its text needs. Each app words
/// these in its own language. The text here is English, for logs and for app versions that
/// predate the codes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, thiserror::Error)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(tag = "code", rename_all = "camelCase")]
pub enum Problem {
    #[error("Something went wrong. Please try again.")]
    Unexpected,
    #[error("Network request failed. Check your connection and try again.")]
    Offline,
    #[error("The server is unavailable ({status}). Try again shortly.")]
    ServerUnavailable { status: u16 },
    #[error("Request failed ({status})")]
    RequestFailed { status: u16 },

    #[error("Your session has expired. Please sign in again.")]
    SessionExpired,
    #[error("This account has been deleted.")]
    AccountDeleted,
    #[error("Sync stopped because the account changed.")]
    AccountChanged,
    #[error("Email sign-in is not configured on this server.")]
    EmailSignInUnavailable,
    #[error("Could not send sign-in code.")]
    CodeNotSent,
    #[error("That code is invalid or expired. Check your email or request a new one.")]
    InvalidCode,
    #[error("Too many attempts. Request a new code.")]
    TooManyAttempts,
    #[error("Signed in, but could not retrieve an access token. Please try again.")]
    SignInIncomplete,
    #[error("Display name must not be empty.")]
    DisplayNameEmpty,
    #[error("Display name must be {max} characters or fewer.")]
    DisplayNameTooLong { max: u32 },
    #[error("Settle your balance in \"{group}\" before deleting your account.")]
    AccountNotSettled { group: String },

    #[error("This group no longer exists.")]
    GroupNotFound,
    #[error("You are not a member of this group.")]
    NotAMember,
    #[error("Group name must not be empty.")]
    GroupNameEmpty,
    #[error("Group name must be {max} characters or fewer.")]
    GroupNameTooLong { max: u32 },
    #[error("All group balances must be settled before deleting this group.")]
    GroupNotSettled,
    #[error("Enter a valid email address.")]
    InvalidEmail,
    #[error("No user found with that email — share an invite link instead.")]
    NoAccountWithEmail,
    #[error("That person is no longer in this group.")]
    MemberNotFound,
    #[error("Cannot remove a member with an unsettled balance. Settle up first.")]
    MemberNotSettled,
    #[error("Invite link not found.")]
    InviteNotFound,
    #[error("Invite link has expired.")]
    InviteExpired,

    #[error("Enter a description.")]
    DescriptionEmpty,
    #[error("Amount must be a positive whole number within the supported limit.")]
    InvalidAmount,
    #[error("The split does not add up to the total.")]
    SplitMismatch,
    #[error("Choose at least one person to split between.")]
    SplitEmpty,
    #[error("Everyone involved must be a member of this group.")]
    PersonNotInGroup,
    #[error(
        "Exact amounts need the group's own currency, as the exchange rate changes each time. Split by shares instead."
    )]
    ExactSplitNeedsGroupCurrency,
    #[error("There is no exchange rate from {from} to {to}.")]
    NoExchangeRate { from: String, to: String },
    #[error(
        "This would change the balance of someone who has left the group. Add them back first."
    )]
    FormerMemberBalance,
    #[error("Payer and recipient must be different people.")]
    SamePayerAndRecipient,
    #[error("Note must be {max} characters or fewer.")]
    NoteTooLong { max: u32 },
    #[error("This schedule no longer exists.")]
    ScheduleNotFound,
    #[error("Start date cannot be more than 1 year in the past.")]
    StartDateTooEarly,
    #[error("End date must be on or after the start date.")]
    EndDateBeforeStart,
    #[error("Nothing is left to repeat before the end date.")]
    NothingLeftToRepeat,
    #[error(
        "\"{description}\" is due but waiting for an exchange rate. Try again later, or pause it first."
    )]
    DueExpenseNeedsRate { description: String },

    #[error("Unsupported receipt format. Choose a JPEG, PNG, WebP, or text file.")]
    UnsupportedReceipt,
    #[error("Receipt file must be between 1 byte and {max_mb} MB.")]
    ReceiptSize {
        #[serde(rename = "maxMb")]
        max_mb: u32,
    },
    #[error("This receipt no longer exists.")]
    ReceiptNotFound,

    #[error("This bank transaction is no longer in your inbox.")]
    BankTransactionNotFound,
    #[error("This bank transaction has already been split or dismissed.")]
    BankTransactionUsed,
    #[error("Bank statement must be between 1 byte and {max_mb} MB.")]
    StatementSize {
        #[serde(rename = "maxMb")]
        max_mb: u32,
    },
    #[error("This statement has no date column.")]
    StatementNoDate,
    #[error("This statement has no merchant or description column.")]
    StatementNoMerchant,
    #[error("This statement has no amount or debit column.")]
    StatementNoAmount,
    #[error("This statement has no transactions.")]
    StatementEmpty,
    #[error("This statement has more than {max} transactions.")]
    StatementTooLong { max: u32 },
    #[error("This file is not a readable CSV.")]
    UnreadableCsv,

    #[error("Splitwise export must be between 1 byte and {max_mb} MB.")]
    SplitwiseSize {
        #[serde(rename = "maxMb")]
        max_mb: u32,
    },
    #[error("This is not a Splitwise group export.")]
    NotSplitwise,
    #[error("The rows add up to different balances from the export's \"Total balance\" row.")]
    SplitwiseTotals,
    #[error("Choose a different group member for each Splitwise name.")]
    SplitwiseMembers,
    /// `row` is the row's date and description, in all of these.
    #[error("{row}: only {base} rows can be imported into this group, not {currency}.")]
    SplitwiseRowCurrency {
        row: String,
        base: String,
        currency: String,
    },
    #[error("{row}: expected {expected} columns, found {found}.")]
    SplitwiseRowColumns {
        row: String,
        expected: u32,
        found: u32,
    },
    #[error("{row}: could not read \"{value}\".")]
    SplitwiseRowValue { row: String, value: String },
    #[error("{row}: member amounts do not add up to zero.")]
    SplitwiseRowUnbalanced { row: String },
    #[error("{row}: more than one person paid, which this app cannot record.")]
    SplitwiseRowPayers { row: String },
    #[error("{row}: a payment must be from one person to one other.")]
    SplitwiseRowPayment { row: String },
    #[error("{row}: a share is larger than the cost.")]
    SplitwiseRowShare { row: String },
}

impl Problem {
    /// Reads a problem that a newer server may have added, which is `None` here.
    pub fn deserialize_known<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<Option<Self>, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Sent {
            Known(Problem),
            Other(serde::de::IgnoredAny),
        }

        Ok(match Option::<Sent>::deserialize(deserializer)? {
            Some(Sent::Known(problem)) => Some(problem),
            Some(Sent::Other(_)) | None => None,
        })
    }
}

impl DomainError {
    /// What to tell the user, unless this can only come from a bug.
    #[must_use]
    pub fn problem(&self) -> Option<Problem> {
        Some(match self {
            Self::EmptyParticipants | Self::InvalidWeight => Problem::SplitEmpty,
            Self::SplitSumMismatch { .. } => Problem::SplitMismatch,
            Self::MissingFxRate { from, to } => Problem::NoExchangeRate {
                from: from.code().to_owned(),
                to: to.code().to_owned(),
            },
            Self::NonMemberUser(_) => Problem::PersonNotInGroup,
            Self::EmptyDescription => Problem::DescriptionEmpty,
            Self::NegativeAmount(_) | Self::InvalidSettlementAmount(_) | Self::Overflow => {
                Problem::InvalidAmount
            }
            Self::SelfSettlement(_) => Problem::SamePayerAndRecipient,
            Self::InvalidSettlementNote => Problem::NoteTooLong { max: 120 },
            Self::InvalidCurrency(_)
            | Self::CurrencyMismatch { .. }
            | Self::InvalidFxRate(_)
            | Self::ActorMismatch { .. }
            | Self::InvalidRecurrenceFrequency(_)
            | Self::InvalidScheduledSettlementStatus(_)
            | Self::EmptyPatch
            | Self::DuplicateSplitUser(_)
            | Self::InconsistentSameCurrencyFx { .. }
            | Self::ServerOnlyEvent => return None,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[derive(Debug, PartialEq, Deserialize)]
    struct Body {
        #[serde(default, deserialize_with = "Problem::deserialize_known")]
        problem: Option<Problem>,
    }

    #[test]
    fn crosses_the_wire_as_a_code_with_its_values() {
        let problem = Problem::ReceiptSize { max_mb: 8 };
        let wire = json!({"code": "receiptSize", "maxMb": 8});
        assert_eq!(serde_json::to_value(&problem).unwrap(), wire);
        let body: Body = serde_json::from_value(json!({"problem": wire})).unwrap();
        assert_eq!(body.problem, Some(problem));
    }

    #[test]
    fn a_code_this_version_does_not_know_is_not_an_error() {
        for body in [
            json!({"problem": {"code": "addedLater", "x": 1}}),
            json!({"problem": null}),
            json!({}),
        ] {
            let body: Body = serde_json::from_value(body).unwrap();
            assert_eq!(body.problem, None);
        }
    }
}
