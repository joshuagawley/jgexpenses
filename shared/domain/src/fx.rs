use std::collections::BTreeMap;

use chrono::NaiveDate;
pub use rust_decimal::Decimal;
use rust_decimal::RoundingStrategy;
use serde::{Deserialize, Deserializer, Serialize, Serializer};

use crate::{Currency, DomainError, Money};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "snake_case")]
pub enum FxSource {
    CachedEstimate,
    DailyOfficial,
    BankSettled,
    Manual,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct FxRate {
    pub rate_date: NaiveDate,
    #[cfg_attr(feature = "openapi", schema(value_type = String, example = "EUR"))]
    pub from: Currency,
    #[cfg_attr(feature = "openapi", schema(value_type = String, example = "GBP"))]
    pub to: Currency,
    /// Exact decimal exchange rate: `1 major unit of from = rate major units of to`.
    #[cfg_attr(feature = "openapi", schema(value_type = String, example = "0.855"))]
    pub rate: Decimal,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct FxSnapshot {
    pub rate_date: NaiveDate,
    #[cfg_attr(feature = "openapi", schema(value_type = String, example = "0.855"))]
    pub rate: Decimal,
    pub source: FxSource,
    #[cfg_attr(feature = "openapi", schema(value_type = String, example = "GBP"))]
    pub base_currency: Currency,
    pub base_amount_minor: i64,
}

impl FxRate {
    /// Converts `amount` from `self.from` into `self.to`, respecting each currency's
    /// ISO-4217 minor-unit exponent (e.g. 0 for JPY, 2 for GBP/EUR, 3 for BHD) and using
    /// banker's rounding (`MidpointNearestEven`).
    pub fn convert(&self, amount: Money, source: FxSource) -> Result<FxSnapshot, DomainError> {
        if amount.currency != self.from {
            return Err(DomainError::CurrencyMismatch {
                expected: self.from,
                actual: amount.currency,
            });
        }
        if self.rate <= Decimal::ZERO {
            return Err(DomainError::InvalidFxRate(self.rate));
        }

        let from_exp = u32::from(self.from.exponent().unwrap_or(2));
        let to_exp = u32::from(self.to.exponent().unwrap_or(2));

        let from_major = Decimal::new(amount.amount_minor, from_exp);
        let to_major = from_major
            .checked_mul(self.rate)
            .ok_or(DomainError::Overflow)?;
        let to_minor_scale = Decimal::from(10_i64.pow(to_exp));
        let to_minor_exact = to_major
            .checked_mul(to_minor_scale)
            .ok_or(DomainError::Overflow)?;
        let rounded =
            to_minor_exact.round_dp_with_strategy(0, RoundingStrategy::MidpointNearestEven);
        let base_amount_minor = i64::try_from(rounded).map_err(|_| DomainError::Overflow)?;

        Ok(FxSnapshot {
            rate_date: self.rate_date,
            rate: self.rate,
            source,
            base_currency: self.to,
            base_amount_minor,
        })
    }
}

/// Locally cached FX rate table carried inside `sync-core` for offline conversions.
///
/// Serializes as a JSON array of [`FxRate`] entries so snapshots remain valid JSON
/// across Rust, TypeScript, Swift, and Kotlin (JSON object keys must be strings).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FxTable {
    rates: BTreeMap<(Currency, Currency), FxRate>,
}

impl Serialize for FxTable {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_seq(self.rates.values())
    }
}

impl<'de> Deserialize<'de> for FxTable {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let entries = Vec::<FxRate>::deserialize(deserializer)?;
        let mut table = Self::default();
        for rate in entries {
            table.upsert(rate);
        }
        Ok(table)
    }
}

impl FxTable {
    pub fn upsert(&mut self, rate: FxRate) {
        if let Some(existing) = self.rates.get(&(rate.from, rate.to))
            && existing.rate_date > rate.rate_date
        {
            return;
        }
        self.rates.insert((rate.from, rate.to), rate);
    }

    /// Returns the newest cached rate date for the given target currency.
    #[must_use]
    pub fn latest_rate_date(&self, to: Currency) -> Option<NaiveDate> {
        self.rates
            .values()
            .filter(|r| r.to == to)
            .map(|r| r.rate_date)
            .max()
    }

    pub fn get(&self, from: Currency, to: Currency) -> Option<FxRate> {
        self.rates.get(&(from, to)).copied()
    }

    /// Iterates over all cached rates converting into `to`.
    pub fn iter_for_target(&self, to: Currency) -> impl Iterator<Item = &FxRate> {
        self.rates.values().filter(move |r| r.to == to)
    }

    /// Returns all cached rates converting into `to`.
    #[must_use]
    pub fn rates_for_target(&self, to: Currency) -> Vec<FxRate> {
        self.iter_for_target(to).copied().collect()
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
                rate: Decimal::ONE,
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
            rate: Decimal::new(855, 3), // 0.855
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

    #[test]
    fn respects_currency_exponents_for_zero_decimal_jpy() {
        let date = NaiveDate::from_ymd_opt(2026, 12, 11).unwrap();

        let jpy_to_gbp = FxRate {
            rate_date: date,
            from: Currency::JPY,
            to: Currency::GBP,
            rate: Decimal::new(512, 5), // 0.00512 GBP per 1 JPY
        };
        let snap = jpy_to_gbp
            .convert(Money::new(1000, Currency::JPY), FxSource::DailyOfficial)
            .unwrap();
        assert_eq!(snap.base_amount_minor, 512); // £5.12

        let gbp_to_jpy = FxRate {
            rate_date: date,
            from: Currency::GBP,
            to: Currency::JPY,
            rate: Decimal::new(1954, 1), // 195.4 JPY per 1 GBP
        };
        let snap_jpy = gbp_to_jpy
            .convert(Money::new(1000, Currency::GBP), FxSource::DailyOfficial)
            .unwrap();
        assert_eq!(snap_jpy.base_amount_minor, 1954); // ¥1954
    }

    #[test]
    fn fx_table_round_trips_through_json() {
        let mut table = FxTable::default();
        let date = NaiveDate::from_ymd_opt(2026, 12, 11).unwrap();
        table.upsert(FxRate {
            rate_date: date,
            from: Currency::EUR,
            to: Currency::GBP,
            rate: Decimal::new(855, 3),
        });

        let json = serde_json::to_string(&table).unwrap();
        let decoded: FxTable = serde_json::from_str(&json).unwrap();
        assert_eq!(decoded, table);
    }

    #[test]
    fn fx_table_upsert_preserves_newest_date_and_tracks_latest_rate_date() {
        let mut table = FxTable::default();
        let dec10 = NaiveDate::from_ymd_opt(2026, 12, 10).unwrap();
        let dec12 = NaiveDate::from_ymd_opt(2026, 12, 12).unwrap();
        let dec15 = NaiveDate::from_ymd_opt(2026, 12, 15).unwrap();

        table.upsert(FxRate {
            rate_date: dec12,
            from: Currency::EUR,
            to: Currency::GBP,
            rate: Decimal::new(855, 3),
        });
        // Older rate must not overwrite newer rate.
        table.upsert(FxRate {
            rate_date: dec10,
            from: Currency::EUR,
            to: Currency::GBP,
            rate: Decimal::new(800, 3),
        });
        assert_eq!(
            table.get(Currency::EUR, Currency::GBP).unwrap().rate,
            Decimal::new(855, 3)
        );
        // Same-date correction and newer date both update.
        table.upsert(FxRate {
            rate_date: dec12,
            from: Currency::EUR,
            to: Currency::GBP,
            rate: Decimal::new(860, 3),
        });
        assert_eq!(
            table.get(Currency::EUR, Currency::GBP).unwrap().rate,
            Decimal::new(860, 3)
        );
        // Rate for another target currency does not affect GBP's watermark.
        table.upsert(FxRate {
            rate_date: dec15,
            from: Currency::USD,
            to: Currency::EUR,
            rate: Decimal::new(920, 3),
        });
        assert_eq!(table.latest_rate_date(Currency::GBP), Some(dec12));
        assert_eq!(table.latest_rate_date(Currency::EUR), Some(dec15));
        assert_eq!(table.latest_rate_date(Currency::USD), None);
    }

    mod property_tests {
        use proptest::prelude::*;

        use super::*;

        fn test_currency() -> impl Strategy<Value = Currency> {
            prop_oneof![
                Just(Currency::GBP),
                Just(Currency::EUR),
                Just(Currency::USD),
                Just(Currency::JPY),
                Just(Currency::BHD),
            ]
        }

        proptest! {
            #[test]
            fn identity_fx_rate_preserves_minor_units(
                currency in test_currency(),
                amount_minor in 0_i64..=10_000_000,
            ) {
                let date = NaiveDate::from_ymd_opt(2026, 12, 16).unwrap();
                let fx = FxRate {
                    rate_date: date,
                    from: currency,
                    to: currency,
                    rate: Decimal::ONE,
                };
                let snap = fx
                    .convert(Money::new(amount_minor, currency), FxSource::DailyOfficial)
                    .unwrap();
                prop_assert_eq!(snap.base_amount_minor, amount_minor);
                prop_assert_eq!(snap.base_currency, currency);
            }

            #[test]
            fn positive_fx_conversion_produces_non_negative_minor_units(
                from in test_currency(),
                to in test_currency(),
                amount_minor in 0_i64..=1_000_000,
                rate_milli in 1_i64..=250_000,
            ) {
                let date = NaiveDate::from_ymd_opt(2026, 12, 16).unwrap();
                let fx = FxRate {
                    rate_date: date,
                    from,
                    to,
                    rate: Decimal::new(rate_milli, 3),
                };
                let snap = fx
                    .convert(Money::new(amount_minor, from), FxSource::CachedEstimate)
                    .unwrap();
                prop_assert!(snap.base_amount_minor >= 0);
                prop_assert_eq!(snap.base_currency, to);
            }
        }
    }
}
