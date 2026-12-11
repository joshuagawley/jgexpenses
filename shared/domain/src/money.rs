use std::fmt;

use serde::{Deserialize, Serialize};

use crate::DomainError;

/// Validated 3-letter uppercase ISO-4217 currency code.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct Currency([u8; 3]);

impl Currency {
    pub const GBP: Self = Self(*b"GBP");
    pub const EUR: Self = Self(*b"EUR");
    pub const USD: Self = Self(*b"USD");

    pub fn new(code: &str) -> Result<Self, DomainError> {
        let bytes = code.as_bytes();
        if bytes.len() != 3 || !bytes.iter().all(u8::is_ascii_uppercase) {
            return Err(DomainError::InvalidCurrency(code.to_owned()));
        }
        Ok(Self([bytes[0], bytes[1], bytes[2]]))
    }

    pub fn as_str(&self) -> &str {
        // Safe because constructor guarantees 3 ASCII uppercase bytes.
        std::str::from_utf8(&self.0).unwrap_or("GBP")
    }
}

impl fmt::Display for Currency {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl TryFrom<String> for Currency {
    type Error = DomainError;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        Self::new(&value)
    }
}

impl From<Currency> for String {
    fn from(value: Currency) -> Self {
        value.as_str().to_owned()
    }
}

/// Monetary amount stored in integer minor units (e.g. pence for GBP, cents for EUR/USD).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Money {
    pub amount_minor: i64,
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
