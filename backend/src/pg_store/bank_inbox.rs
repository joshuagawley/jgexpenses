use sqlx::Row;
use uuid::Uuid;

use crate::{
    bank_import::ParsedBankTransaction, error::ApiError, group_log::parse_db_currency,
    store::BankInboxItem,
};

use super::PgLedgerStore;

fn require_affected(rows: u64, tx_id: Uuid) -> Result<(), ApiError> {
    if rows == 0 {
        return Err(ApiError::NotFound(format!(
            "bank transaction {tx_id} not found"
        )));
    }
    Ok(())
}

impl PgLedgerStore {
    pub async fn list_bank_inbox(&self, actor_id: Uuid) -> Result<Vec<BankInboxItem>, ApiError> {
        let rows = sqlx::query(
            "SELECT id, booked_at, merchant, bank_name, amount_minor, currency
             FROM bank_transactions
             WHERE user_id = $1 AND status = 'booked' AND promoted_expense_id IS NULL
             ORDER BY booked_at DESC",
        )
        .bind(actor_id)
        .fetch_all(&self.pool)
        .await?;

        let mut items = Vec::with_capacity(rows.len());
        for row in rows {
            let currency_raw: String = row.try_get("currency")?;
            let currency = parse_db_currency(&currency_raw, "invalid bank tx currency")?;
            items.push(BankInboxItem {
                id: row.try_get("id")?,
                iso_date: row.try_get("booked_at")?,
                merchant: row.try_get("merchant")?,
                bank: row.try_get("bank_name")?,
                amount_minor: row.try_get("amount_minor")?,
                currency,
            });
        }
        Ok(items)
    }

    pub async fn import_bank_transactions(
        &self,
        user_id: Uuid,
        items: &[ParsedBankTransaction],
    ) -> Result<(usize, usize), ApiError> {
        if items.is_empty() {
            return Ok((0, 0));
        }
        let mut tx = self.pool.begin().await?;
        Self::ensure_active_user_in_tx(&mut tx, user_id).await?;

        let mut ids = Vec::with_capacity(items.len());
        let mut external_ids = Vec::with_capacity(items.len());
        let mut amounts = Vec::with_capacity(items.len());
        let mut currencies = Vec::with_capacity(items.len());
        let mut merchants = Vec::with_capacity(items.len());
        let mut banks = Vec::with_capacity(items.len());
        let mut booked_ats = Vec::with_capacity(items.len());

        for item in items {
            ids.push(Uuid::now_v7());
            external_ids.push(item.external_tx_id.as_str());
            amounts.push(item.amount_minor);
            currencies.push(item.currency.code());
            merchants.push(item.merchant.as_str());
            banks.push(item.bank_name.as_str());
            booked_ats.push(item.booked_at);
        }

        let inserted_ids: Vec<(Uuid,)> = sqlx::query_as(
            "INSERT INTO bank_transactions
                 (id, user_id, external_tx_id, amount_minor, currency, merchant, bank_name, booked_at, status)
             SELECT t.id, $1, t.external_tx_id, t.amount_minor, t.currency, t.merchant, t.bank_name, t.booked_at, 'booked'
             FROM UNNEST($2::uuid[], $3::text[], $4::bigint[], $5::text[], $6::text[], $7::text[], $8::timestamptz[])
               AS t(id, external_tx_id, amount_minor, currency, merchant, bank_name, booked_at)
             ON CONFLICT (user_id, external_tx_id) DO NOTHING
             RETURNING id",
        )
        .bind(user_id)
        .bind(&ids)
        .bind(&external_ids)
        .bind(&amounts)
        .bind(&currencies)
        .bind(&merchants)
        .bind(&banks)
        .bind(&booked_ats)
        .fetch_all(&mut *tx)
        .await?;

        tx.commit().await?;

        let imported = inserted_ids.len();
        let duplicates = items.len().saturating_sub(imported);
        Ok((imported, duplicates))
    }

    /// Puts a dismissed transaction back in the inbox. One that is already there stays there.
    pub async fn restore_bank_transaction(
        &self,
        actor_id: Uuid,
        tx_id: Uuid,
    ) -> Result<(), ApiError> {
        let res = sqlx::query(
            "UPDATE bank_transactions
             SET status = 'booked'
             WHERE id = $1 AND user_id = $2 AND promoted_expense_id IS NULL",
        )
        .bind(tx_id)
        .bind(actor_id)
        .execute(&self.pool)
        .await?;

        require_affected(res.rows_affected(), tx_id)
    }

    pub async fn dismiss_bank_transaction(
        &self,
        actor_id: Uuid,
        tx_id: Uuid,
    ) -> Result<(), ApiError> {
        let res = sqlx::query(
            "UPDATE bank_transactions
             SET status = 'dismissed'
             WHERE id = $1 AND user_id = $2",
        )
        .bind(tx_id)
        .bind(actor_id)
        .execute(&self.pool)
        .await?;

        require_affected(res.rows_affected(), tx_id)
    }
}
