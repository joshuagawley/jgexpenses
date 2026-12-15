pub use iso_currency::Currency;
use serde::{Deserialize, Serialize};

use crate::DomainError;

/// Parses a 3-letter ISO-4217 currency code into an [`iso_currency::Currency`].
pub fn parse_currency(code: &str) -> Result<Currency, DomainError> {
    Currency::from_code(code).ok_or_else(|| DomainError::InvalidCurrency(code.to_owned()))
}

/// Monetary amount stored in integer minor units (e.g. pence for GBP, cents for EUR/USD).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct Money {
    pub amount_minor: i64,
    #[cfg_attr(feature = "openapi", schema(value_type = String, example = "GBP"))]
    pub currency: Currency,
}

impl Money {
    pub const fn new(amount_minor: i64, currency: Currency) -> Self {
        Self {
            amount_minor,
            currency,
        }
    }

    pub fn checked_add(self, rhs: Self) -> Result<Self, DomainError> {
        if self.currency != rhs.currency {
            return Err(DomainError::CurrencyMismatch {
                expected: self.currency,
                actual: rhs.currency,
            });
        }
        let amount_minor = self
            .amount_minor
            .checked_add(rhs.amount_minor)
            .ok_or(DomainError::Overflow)?;
        Ok(Self {
            amount_minor,
            currency: self.currency,
        })
    }

    pub fn checked_sub(self, rhs: Self) -> Result<Self, DomainError> {
        if self.currency != rhs.currency {
            return Err(DomainError::CurrencyMismatch {
                expected: self.currency,
                actual: rhs.currency,
            });
        }
        let amount_minor = self
            .amount_minor
            .checked_sub(rhs.amount_minor)
            .ok_or(DomainError::Overflow)?;
        Ok(Self {
            amount_minor,
            currency: self.currency,
        })
    }
}
