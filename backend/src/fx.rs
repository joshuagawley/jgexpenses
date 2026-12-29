use std::{
    collections::{BTreeMap, BTreeSet},
    str::FromStr,
    sync::Arc,
    time::Duration,
};

use chrono::{DateTime, Datelike, NaiveDate, Timelike, Utc, Weekday};
use jgexpenses_domain::{Currency, Decimal, FxRate, parse_currency};
use rust_decimal::RoundingStrategy;
use serde::Deserialize;
use sqlx::PgExecutor;
use tokio::sync::Mutex;

use crate::{
    error::ApiError,
    pg_store::{PgLedgerStore, fx::fx_rate_on_or_before},
};

#[derive(Debug, Deserialize)]
struct FrankfurterResponse {
    date: NaiveDate,
    rates: BTreeMap<String, serde_json::Number>,
}

#[derive(Debug, Clone)]
pub struct FxRefreshReport {
    pub rate_date: NaiveDate,
    pub base_currencies: Vec<Currency>,
    pub rates_upserted: usize,
}

#[derive(Clone)]
pub struct FrankfurterFxProvider {
    http: reqwest::Client,
    base_url: String,
}

impl FrankfurterFxProvider {
    pub fn new(base_url: &str) -> Self {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(15))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            http,
            base_url: base_url.trim_end_matches('/').to_owned(),
        }
    }

    pub async fn fetch_latest_eur_rates(
        &self,
    ) -> Result<(NaiveDate, BTreeMap<Currency, Decimal>), ApiError> {
        let url = format!("{}/latest?base=EUR", self.base_url);
        self.fetch_eur_rates_url(&url).await
    }

    async fn fetch_eur_rates_url(
        &self,
        url: &str,
    ) -> Result<(NaiveDate, BTreeMap<Currency, Decimal>), ApiError> {
        let resp = self
            .http
            .get(url)
            .send()
            .await
            .map_err(|e| ApiError::Internal(format!("FX feed request failed: {e}").into()))?;
        if !resp.status().is_success() {
            return Err(ApiError::Internal(
                format!("FX feed returned HTTP {}", resp.status()).into(),
            ));
        }
        let body: FrankfurterResponse = resp
            .json()
            .await
            .map_err(|e| ApiError::Internal(format!("decode FX feed payload: {e}").into()))?;

        let mut out = BTreeMap::new();
        for (code, raw_num) in body.rates {
            let Ok(currency) = parse_currency(code.trim()) else {
                continue;
            };
            let raw_str = raw_num.to_string();
            let Ok(rate) = Decimal::from_str(&raw_str) else {
                continue;
            };
            if rate > Decimal::ZERO {
                out.insert(currency, rate);
            }
        }
        Ok((body.date, out))
    }

    async fn fetch_daily_rates(
        &self,
        date: NaiveDate,
        base: Currency,
    ) -> Result<Vec<FxRate>, ApiError> {
        let url = format!("{}/{}?base=EUR", self.base_url, date.format("%Y-%m-%d"));
        let (rate_date, eur_rates) = self.fetch_eur_rates_url(&url).await?;
        Ok(compute_cross_rates(rate_date, &eur_rates, &[base]))
    }
}

/// Computes exact cross-rates (`1 unit of from = rate units of to`) from EUR-based ECB rates.
pub fn compute_cross_rates(
    rate_date: NaiveDate,
    eur_rates: &BTreeMap<Currency, Decimal>,
    target_bases: &[Currency],
) -> Vec<FxRate> {
    let mut all_eur = eur_rates.clone();
    all_eur.insert(Currency::EUR, Decimal::ONE);

    let targets: BTreeSet<Currency> = target_bases.iter().copied().collect();

    let mut out = Vec::new();
    for to in targets {
        let Some(&r_to) = all_eur.get(&to) else {
            continue;
        };
        if r_to <= Decimal::ZERO {
            continue;
        }
        for (&from, &r_from) in &all_eur {
            if from == to || r_from <= Decimal::ZERO {
                continue;
            }
            let Some(ratio) = r_to.checked_div(r_from) else {
                continue;
            };
            let rate = ratio.round_dp_with_strategy(8, RoundingStrategy::MidpointNearestEven);
            if rate > Decimal::ZERO {
                out.push(FxRate {
                    rate_date,
                    from,
                    to,
                    rate,
                });
            }
        }
    }
    out
}

/// The ECB has published reference rates since this day.
const FIRST_ECB_DATE: NaiveDate = NaiveDate::from_ymd_opt(1999, 1, 4).unwrap();

/// Longest run of days without a rate, such as Easter, plus some slack for a missed refresh.
const MAX_RATE_GAP: chrono::Duration = chrono::Duration::days(7);

fn last_weekday(date: NaiveDate) -> NaiveDate {
    let weekend_days = match date.weekday() {
        Weekday::Sat => 1,
        Weekday::Sun => 2,
        _ => 0,
    };
    date - chrono::Duration::days(weekend_days)
}

/// Returns the newest weekday ECB reference date expected to be available at `now`.
/// ECB publishes weekday rates around 16:00 CET (~15:00 UTC); we check 16:00 UTC.
pub fn latest_expected_ecb_date(now: DateTime<Utc>) -> NaiveDate {
    let today = now.date_naive();
    let offset_days = match now.weekday() {
        Weekday::Sat => 1,
        Weekday::Sun => 2,
        Weekday::Mon if now.hour() < 16 => 3,
        Weekday::Tue | Weekday::Wed | Weekday::Thu | Weekday::Fri if now.hour() < 16 => 1,
        _ => 0,
    };
    today - chrono::Duration::days(offset_days)
}

/// The weekday whose rate applies to `date`, unless the ECB had none that early.
pub(crate) fn rate_day(date: NaiveDate, now: DateTime<Utc>) -> Option<NaiveDate> {
    let day = last_weekday(date.min(latest_expected_ecb_date(now)));
    (day >= FIRST_ECB_DATE).then_some(day)
}

fn is_close_enough(rate: &FxRate, day: NaiveDate) -> bool {
    day - rate.rate_date <= MAX_RATE_GAP
}

/// Like [`FxIngestor::rate_on`], from the rates already stored and without fetching any.
pub(crate) async fn stored_rate_on(
    db: impl PgExecutor<'_>,
    from: Currency,
    to: Currency,
    date: NaiveDate,
    now: DateTime<Utc>,
) -> Result<Option<FxRate>, ApiError> {
    let Some(day) = rate_day(date, now) else {
        return Ok(None);
    };
    let stored = fx_rate_on_or_before(db, from, to, day).await?;
    Ok(stored.filter(|rate| is_close_enough(rate, day)))
}

#[derive(Clone)]
pub struct FxIngestor {
    provider: FrankfurterFxProvider,
    store: PgLedgerStore,
    enabled: bool,
    refresh_lock: Arc<Mutex<()>>,
}

impl FxIngestor {
    pub fn new(provider: FrankfurterFxProvider, store: PgLedgerStore, enabled: bool) -> Self {
        Self {
            provider,
            store,
            enabled,
            refresh_lock: Arc::new(Mutex::new(())),
        }
    }

    pub fn disabled(store: PgLedgerStore) -> Self {
        Self::new(
            FrankfurterFxProvider::new("https://api.frankfurter.dev/v1"),
            store,
            false,
        )
    }

    async fn active_bases(&self) -> Result<Vec<Currency>, ApiError> {
        let active = self.store.list_active_base_currencies().await?;
        let common = [Currency::GBP, Currency::EUR, Currency::USD];
        Ok(BTreeSet::from_iter(active.into_iter().chain(common))
            .into_iter()
            .collect())
    }

    pub async fn refresh_all_active(&self) -> Result<FxRefreshReport, ApiError> {
        let _guard = self.refresh_lock.lock().await;
        let base_currencies = self.active_bases().await?;

        let (rate_date, eur_rates) = self.provider.fetch_latest_eur_rates().await?;
        let cross_rates = compute_cross_rates(rate_date, &eur_rates, &base_currencies);
        let rates_upserted = self.store.upsert_fx_rates(&cross_rates).await?;

        Ok(FxRefreshReport {
            rate_date,
            base_currencies,
            rates_upserted,
        })
    }

    /// The official rate for `date`: that weekday's, or the closest one before a day without any.
    /// Days the store lacks are fetched and kept.
    pub async fn rate_on(
        &self,
        from: Currency,
        to: Currency,
        date: NaiveDate,
    ) -> Result<Option<FxRate>, ApiError> {
        let Some(day) = rate_day(date, Utc::now()) else {
            return Ok(None);
        };
        let stored = fx_rate_on_or_before(self.store.pool(), from, to, day).await?;
        if stored.is_some_and(|r| r.rate_date == day) {
            return Ok(stored);
        }
        if self.enabled {
            match self.provider.fetch_daily_rates(day, to).await {
                Ok(rates) => {
                    self.store.upsert_fx_rates(&rates).await?;
                    return Ok(rates.into_iter().find(|r| r.from == from));
                }
                Err(err) => tracing::warn!(error = %err, %day, "historical FX fetch failed"),
            }
        }
        Ok(stored.filter(|rate| is_close_enough(rate, day)))
    }

    pub fn ensure_fresh_for_currency_bg(&self, base_currency: Currency) {
        if !self.enabled {
            return;
        }
        let ingestor = self.clone();
        tokio::spawn(async move {
            let expected = latest_expected_ecb_date(Utc::now());
            let latest = match ingestor.store.latest_fx_date_for(base_currency).await {
                Ok(date) => date,
                Err(err) => {
                    tracing::warn!(error = %err, currency = base_currency.code(), "failed to check latest FX date");
                    return;
                }
            };
            if latest.is_some_and(|d| d >= expected) {
                return;
            }
            match ingestor.refresh_all_active().await {
                Ok(report) => tracing::info!(
                    rate_date = %report.rate_date,
                    rates_upserted = report.rates_upserted,
                    currency = base_currency.code(),
                    "refreshed FX rates for currency"
                ),
                Err(err) => tracing::warn!(
                    error = %err,
                    currency = base_currency.code(),
                    "background FX refresh failed"
                ),
            }
        });
    }

    pub fn spawn_startup_catchup(&self) {
        if !self.enabled {
            return;
        }
        let ingestor = self.clone();
        tokio::spawn(async move {
            let expected = latest_expected_ecb_date(Utc::now());
            let bases = match ingestor.active_bases().await {
                Ok(list) => list,
                Err(err) => {
                    tracing::warn!(error = %err, "startup FX catch-up failed to list active currencies");
                    return;
                }
            };

            let mut needs_refresh = false;
            for currency in bases {
                match ingestor.store.latest_fx_date_for(currency).await {
                    Ok(Some(d)) if d >= expected => {}
                    Ok(_) => {
                        needs_refresh = true;
                        break;
                    }
                    Err(err) => {
                        tracing::warn!(error = %err, currency = currency.code(), "startup FX date check failed");
                        return;
                    }
                }
            }
            if !needs_refresh {
                return;
            }
            match ingestor.refresh_all_active().await {
                Ok(report) => tracing::info!(
                    rate_date = %report.rate_date,
                    rates_upserted = report.rates_upserted,
                    "startup FX catch-up complete"
                ),
                Err(err) => tracing::warn!(error = %err, "startup FX catch-up failed"),
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;

    use super::*;

    #[test]
    fn computes_cross_rates_with_bankers_rounding() {
        let mut eur_rates = BTreeMap::new();
        // 1 EUR = 0.8550 GBP, 1 EUR = 1.0800 USD, 1 EUR = 165.00 JPY
        eur_rates.insert(Currency::GBP, Decimal::new(855, 3));
        eur_rates.insert(Currency::USD, Decimal::new(108, 2));
        eur_rates.insert(Currency::JPY, Decimal::new(165, 0));

        let date = NaiveDate::from_ymd_opt(2026, 12, 18).unwrap();
        let rates = compute_cross_rates(date, &eur_rates, &[Currency::GBP, Currency::EUR]);

        let find = |from: Currency, to: Currency| {
            rates
                .iter()
                .find(|r| r.from == from && r.to == to)
                .map(|r| r.rate)
        };

        assert_eq!(
            find(Currency::EUR, Currency::GBP),
            Some(Decimal::new(855, 3))
        );
        // 1 USD = 0.855 / 1.08 = 0.7916666666... -> 0.79166667
        assert_eq!(
            find(Currency::USD, Currency::GBP),
            Some(Decimal::new(79_166_667, 8))
        );
        // 1 JPY = 0.855 / 165 = 0.0051818181... -> 0.00518182
        assert_eq!(
            find(Currency::JPY, Currency::GBP),
            Some(Decimal::new(518_182, 8))
        );
        // 1 GBP = 1 / 0.855 = 1.1695906432... -> 1.16959064
        assert_eq!(
            find(Currency::GBP, Currency::EUR),
            Some(Decimal::new(116_959_064, 8))
        );
        assert!(find(Currency::GBP, Currency::GBP).is_none());
    }

    #[test]
    fn resolves_latest_expected_ecb_date_around_weekends_and_cutoff() {
        let fri = NaiveDate::from_ymd_opt(2026, 12, 18).unwrap();
        let thu = NaiveDate::from_ymd_opt(2026, 12, 17).unwrap();

        // Friday before 16:00 UTC -> Thursday
        let fri_morning = Utc.with_ymd_and_hms(2026, 12, 18, 10, 0, 0).unwrap();
        assert_eq!(latest_expected_ecb_date(fri_morning), thu);

        // Friday after 16:00 UTC -> Friday
        let fri_evening = Utc.with_ymd_and_hms(2026, 12, 18, 16, 30, 0).unwrap();
        assert_eq!(latest_expected_ecb_date(fri_evening), fri);

        // Saturday & Sunday -> Friday
        let sat = Utc.with_ymd_and_hms(2026, 12, 19, 12, 0, 0).unwrap();
        let sun = Utc.with_ymd_and_hms(2026, 12, 20, 12, 0, 0).unwrap();
        assert_eq!(latest_expected_ecb_date(sat), fri);
        assert_eq!(latest_expected_ecb_date(sun), fri);

        // Monday before 16:00 UTC -> Friday
        let mon_morning = Utc.with_ymd_and_hms(2026, 12, 21, 9, 0, 0).unwrap();
        assert_eq!(latest_expected_ecb_date(mon_morning), fri);
    }

    #[tokio::test]
    async fn frankfurter_provider_fetches_and_computes_cross_rates() {
        use axum::{Json, routing::get};

        let app = axum::Router::new().route(
            "/v1/2026-12-18",
            get(|| async {
                Json(serde_json::json!({
                    "amount": 1.0,
                    "base": "EUR",
                    "date": "2026-12-18",
                    "rates": {
                        "GBP": 0.855,
                        "USD": 1.08,
                        "UNKNOWN_CCY": 1.23
                    }
                }))
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base_url = format!("http://{}/v1", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

        let provider = FrankfurterFxProvider::new(&base_url);
        let date = NaiveDate::from_ymd_opt(2026, 12, 18).unwrap();
        let rates = provider
            .fetch_daily_rates(date, Currency::GBP)
            .await
            .unwrap();
        assert_eq!(rates.len(), 2); // EUR->GBP and USD->GBP
        assert!(rates.iter().any(|r| r.from == Currency::EUR
            && r.to == Currency::GBP
            && r.rate == Decimal::new(855, 3)));
    }
}
