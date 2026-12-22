use chrono::NaiveDate;
use jgexpenses_domain::{Currency, Decimal, FxRate};

use crate::{error::ApiError, group_log::parse_db_currency};

use super::PgLedgerStore;

impl PgLedgerStore {
    pub async fn list_active_base_currencies(&self) -> Result<Vec<Currency>, ApiError> {
        let rows: Vec<(String,)> = sqlx::query_as("SELECT DISTINCT base_currency FROM groups")
            .fetch_all(&self.pool)
            .await?;
        rows.into_iter()
            .map(|(raw,)| parse_db_currency(&raw, "invalid group base_currency in db"))
            .collect()
    }

    pub async fn latest_fx_date_for(
        &self,
        to_currency: Currency,
    ) -> Result<Option<NaiveDate>, ApiError> {
        let date: Option<NaiveDate> =
            sqlx::query_scalar("SELECT MAX(rate_date) FROM fx_rates WHERE to_currency = $1")
                .bind(to_currency.code())
                .fetch_one(&self.pool)
                .await?;
        Ok(date)
    }

    /// The newest stored rate dated `day` or earlier.
    pub async fn fx_rate_on_or_before(
        &self,
        from: Currency,
        to: Currency,
        day: NaiveDate,
    ) -> Result<Option<FxRate>, ApiError> {
        let row: Option<(NaiveDate, Decimal)> = sqlx::query_as(
            "SELECT rate_date, rate
             FROM fx_rates
             WHERE from_currency = $1 AND to_currency = $2 AND rate_date <= $3
             ORDER BY rate_date DESC
             LIMIT 1",
        )
        .bind(from.code())
        .bind(to.code())
        .bind(day)
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(|(rate_date, rate)| FxRate {
            rate_date,
            from,
            to,
            rate,
        }))
    }

    pub async fn upsert_fx_rates(&self, rates: &[FxRate]) -> Result<usize, ApiError> {
        if rates.is_empty() {
            return Ok(0);
        }
        let mut rate_dates = Vec::with_capacity(rates.len());
        let mut from_currencies = Vec::with_capacity(rates.len());
        let mut to_currencies = Vec::with_capacity(rates.len());
        let mut rate_values = Vec::with_capacity(rates.len());
        for fx in rates {
            rate_dates.push(fx.rate_date);
            from_currencies.push(fx.from.code());
            to_currencies.push(fx.to.code());
            rate_values.push(fx.rate);
        }

        let res = sqlx::query(
            "INSERT INTO fx_rates (rate_date, from_currency, to_currency, rate)
             SELECT t.rate_date, t.from_currency, t.to_currency, t.rate
             FROM UNNEST($1::date[], $2::text[], $3::text[], $4::numeric[])
               AS t(rate_date, from_currency, to_currency, rate)
             ON CONFLICT (rate_date, from_currency, to_currency)
             DO UPDATE SET rate = EXCLUDED.rate",
        )
        .bind(&rate_dates)
        .bind(&from_currencies)
        .bind(&to_currencies)
        .bind(&rate_values)
        .execute(&self.pool)
        .await?;

        Ok(usize::try_from(res.rows_affected()).unwrap_or(rates.len()))
    }
}
