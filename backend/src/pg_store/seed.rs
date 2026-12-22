use chrono::NaiveDate;
use uuid::Uuid;

use crate::{error::ApiError, group_log::GroupLog, store::dev_seed};

use super::PgLedgerStore;

impl PgLedgerStore {
    /// Idempotently seeds dev users, groups, UK FX rates, and owner-private bank inbox rows
    /// when `ALLOW_DEV_AUTH` is enabled so Docker Postgres works immediately with `apps/web`.
    pub async fn seed_dev_fixtures_if_empty(&self) -> Result<(), sqlx::Error> {
        let existing_users: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM users")
            .fetch_one(&self.pool)
            .await?;
        if existing_users.0 > 0 {
            return Ok(());
        }

        let mut tx = self.pool.begin().await?;
        Self::seed_dev_users(&mut tx).await?;
        Self::seed_dev_groups(&mut tx)
            .await
            .map_err(|e| sqlx::Error::AnyDriverError(Box::new(e)))?;
        Self::seed_dev_fx_rates(&mut tx).await?;
        Self::seed_dev_bank_inbox(&mut tx).await?;
        tx.commit().await?;
        tracing::info!("seeded dev fixtures into PostgreSQL");
        Ok(())
    }

    async fn seed_dev_users(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    ) -> Result<(), sqlx::Error> {
        for user in dev_seed::users() {
            sqlx::query(
                "INSERT INTO users (id, oidc_subject, display_name, email)
                 VALUES ($1, $2, $3, $4)
                 ON CONFLICT (id) DO NOTHING",
            )
            .bind(user.user_id)
            .bind(format!("dev:{}", user.user_id))
            .bind(&user.display_name)
            .bind(&user.email)
            .execute(&mut **tx)
            .await?;
        }
        Ok(())
    }

    async fn seed_dev_groups(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    ) -> Result<(), ApiError> {
        for (group_id, name, base_currency, member_raws) in dev_seed::groups() {
            sqlx::query(
                "INSERT INTO groups (id, name, base_currency, current_seq)
                 VALUES ($1, $2, $3, 0)
                 ON CONFLICT (id) DO NOTHING",
            )
            .bind(group_id)
            .bind(name)
            .bind(base_currency.code())
            .execute(&mut **tx)
            .await?;

            let mut log = GroupLog::lock(tx, group_id).await?;
            for raw in member_raws {
                if let Ok(uid) = Uuid::parse_str(raw) {
                    log.add_member(tx, uid, uid, "member").await?;
                }
            }
        }
        Ok(())
    }

    async fn seed_dev_fx_rates(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    ) -> Result<(), sqlx::Error> {
        let today = NaiveDate::from_ymd_opt(2026, 12, 11).unwrap_or(NaiveDate::MIN);
        for (from, rate) in [("EUR", "0.855"), ("USD", "0.785")] {
            sqlx::query(
                "INSERT INTO fx_rates (rate_date, from_currency, to_currency, rate)
                 VALUES ($1, $2, 'GBP', $3::numeric)
                 ON CONFLICT (rate_date, from_currency, to_currency) DO NOTHING",
            )
            .bind(today)
            .bind(from)
            .bind(rate)
            .execute(&mut **tx)
            .await?;
        }
        Ok(())
    }

    async fn seed_dev_bank_inbox(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    ) -> Result<(), sqlx::Error> {
        for (owner_id, item) in dev_seed::bank_inbox() {
            sqlx::query(
                "INSERT INTO bank_transactions (id, user_id, external_tx_id, amount_minor, currency, merchant, bank_name, booked_at, status)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'booked')
                 ON CONFLICT (id) DO NOTHING",
            )
            .bind(item.id)
            .bind(owner_id)
            .bind(format!("dev-{}", item.id))
            .bind(item.amount_minor)
            .bind(item.currency.code())
            .bind(&item.merchant)
            .bind(&item.bank)
            .bind(item.iso_date)
            .execute(&mut **tx)
            .await?;
        }
        Ok(())
    }
}
