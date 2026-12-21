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

    #[error("settlement note must be non-empty and at most 120 characters")]
    InvalidSettlementNote,

    #[error("invalid recurrence frequency: {0}")]
    InvalidRecurrenceFrequency(String),

    #[error("invalid scheduled settlement status: {0}")]
    InvalidScheduledSettlementStatus(String),

    #[error("expense patch must modify at least one field")]
    EmptyPatch,

    #[error("duplicate split entry for user {0}")]
    DuplicateSplitUser(Uuid),

    #[error(
        "same-currency FX snapshot must have rate 1 and matching amount (original={original_minor}, base={base_minor}, rate={rate})"
    )]
    InconsistentSameCurrencyFx {
        original_minor: i64,
        base_minor: i64,
        rate: rust_decimal::Decimal,
    },

    #[error("membership events are server-authored and cannot be pushed by clients")]
    ServerOnlyEvent,
}
