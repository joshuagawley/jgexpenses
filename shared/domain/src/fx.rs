use std::collections::BTreeMap;

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};

use crate::{Currency, DomainError, Money};

/// Scale factor for integer fixed-point FX rates (`1.0 = 1_000_000` micros).
pub const FX_SCALE: i128 = 1_000_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FxSource {
    CachedEstimate,
    DailyOfficial,
    BankSettled,
    Manual,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct FxRate {
    pub rate_date: NaiveDate,
    pub from: Currency,
    pub to: Currency,
    /// `1 unit of from = (rate_micros / 1_000_000) units of to`.
    pub rate_micros: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct FxSnapshot {
    pub rate_date: NaiveDate,
    pub rate_micros: i64,
    pub source: FxSource,
    pub base_currency: Currency,
    pub base_amount_minor: i64,
}

impl FxRate {
    /// Converts `amount` from `self.from` into `self.to` using deterministic half-up rounding.
    pub fn convert(&self, amount: Money, source: FxSource) -> Result<FxSnapshot, DomainError> {
        if amount.currency != self.from {
            return Err(DomainError::CurrencyMismatch {
                expected: self.from,
                actual: amount.currency,
            });
        }
        if self.rate_micros <= 0 {
            return Err(DomainError::InvalidFxRate(self.rate_micros));
        }

        let scaled = i128::from(amount.amount_minor)
            .checked_mul(i128::from(self.rate_micros))
            .ok_or(DomainError::Overflow)?;
        let rounded = if scaled >= 0 {
            (scaled + FX_SCALE / 2) / FX_SCALE
        } else {
            (scaled - FX_SCALE / 2) / FX_SCALE
        };
        let base_amount_minor = i64::try_from(rounded).map_err(|_| DomainError::Overflow)?;

        Ok(FxSnapshot {
            rate_date: self.rate_date,
            rate_micros: self.rate_micros,
            source,
            base_currency: self.to,
            base_amount_minor,
        })
    }
}

/// Locally cached FX rate table carried inside `sync-core` for offline conversions.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct FxTable {
    rates: BTreeMap<(Currency, Currency), FxRate>,
}

impl FxTable {
    pub fn upsert(&mut self, rate: FxRate) {
        self.rates.insert((rate.from, rate.to), rate);
    }

    pub fn get(&self, from: Currency, to: Currency) -> Option<FxRate> {
        self.rates.get(&(from, to)).copied()
    }

    pub fn convert_to_base(
        &self,
        amount: Money,
        base_currency: Currency,
        date: NaiveDate,
        source: FxSource,
    ) -> Result<FxSnapshot, DomainError> {
        if amount.currency == base_currency {
            return Ok(FxSnapshot {
                rate_date: date,
                rate_micros: 1_000_000,
                source,
                base_currency,
                base_amount_minor: amount.amount_minor,
            });
        }

        let rate = self
            .get(amount.currency, base_currency)
            .ok_or(DomainError::MissingFxRate {
                from: amount.currency,
                to: base_currency,
            })?;
        rate.convert(amount, source)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_eur_to_gbp_using_cached_rate() {
        let mut table = FxTable::default();
        let date = NaiveDate::from_ymd_opt(2026, 12, 11).unwrap();
        table.upsert(FxRate {
            rate_date: date,
            from: Currency::EUR,
            to: Currency::GBP,
            rate_micros: 855_000, // 1 EUR = 0.855 GBP
        });

        let snap = table
            .convert_to_base(
                Money::new(3000, Currency::EUR),
                Currency::GBP,
                date,
                FxSource::CachedEstimate,
            )
            .unwrap();
        assert_eq!(snap.base_amount_minor, 2565);
        assert_eq!(snap.base_currency, Currency::GBP);
        assert_eq!(snap.source, FxSource::CachedEstimate);
    }
}
