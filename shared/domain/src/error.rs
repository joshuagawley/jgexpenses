use rust_decimal::Decimal;
use thiserror::Error;
use uuid::Uuid;

use crate::money::Currency;

#[derive(Debug, Error, Clone, PartialEq, Eq)]
pub enum DomainError {
    #[error("invalid ISO-4217 currency code: {0}")]
    InvalidCurrency(String),

    #[error("currency mismatch: expected {expected}, got {actual}")]
    CurrencyMismatch {
        expected: Currency,
        actual: Currency,
    },

    #[error("amount must be non-negative, got {0}")]
    NegativeAmount(i64),

    #[error("at least one participant is required")]
    EmptyParticipants,

    #[error("total weight must be positive")]
    InvalidWeight,

    #[error("arithmetic overflow")]
    Overflow,

    #[error("missing FX rate from {from} to {to}")]
    MissingFxRate { from: Currency, to: Currency },

    #[error("FX rate must be positive, got {0}")]
    InvalidFxRate(Decimal),

    #[error("split shares sum ({actual}) does not equal expected total ({expected})")]
    SplitSumMismatch { expected: i64, actual: i64 },

    #[error("event actor {actual} does not match authenticated user {expected}")]
    ActorMismatch { expected: Uuid, actual: Uuid },

    #[error("user {0} is not a member of this group")]
    NonMemberUser(Uuid),

    #[error("expense description must not be empty")]
    EmptyDescription,

    #[error("settlement amount must be positive, got {0}")]
    InvalidSettlementAmount(i64),

    #[error("settlement from_user and to_user must differ ({0})")]
    SelfSettlement(Uuid),
}
