use std::collections::BTreeMap;

use chrono::{NaiveDate, Utc};
use jgexpenses_domain::{
    CommandResult, Currency, DEFAULT_SYNC_PAGE_LIMIT, Decimal, FxRate, GroupEvent,
    MAX_SYNC_PAGE_LIMIT, SyncRequest, SyncResponse,
};
use sqlx::Row;
use uuid::Uuid;

use crate::{
    error::ApiError,
    group_log::{GroupLog, event_from_row, parse_db_currency},
};

use super::PgLedgerStore;

impl PgLedgerStore {
    pub async fn sync_group(
        &self,
        actor_id: Uuid,
        req: SyncRequest,
    ) -> Result<SyncResponse, ApiError> {
        self.materialize_due_for_group_if_needed(req.group_id, Utc::now())
            .await?;

        let page_limit = req
            .limit
            .unwrap_or(DEFAULT_SYNC_PAGE_LIMIT)
            .clamp(1, MAX_SYNC_PAGE_LIMIT);

        let (current_seq, base_currency, results) = if req.commands.is_empty() {
            let (seq, currency) = self.read_pull_group_meta(req.group_id, actor_id).await?;
            (seq, currency, Vec::new())
        } else {
            self.push_sync_commands(req.group_id, actor_id, req.commands, &req.bank_links)
                .await?
        };

        // Read delta events and FX rates concurrently outside the FOR UPDATE transaction.
        let ((delta, has_more), fx_rates) = tokio::try_join!(
            self.fetch_delta_events(req.group_id, req.last_seq, page_limit),
            self.fetch_fx_rates(base_currency, req.fx_since),
        )?;

        let last_returned_seq = delta.last().and_then(|e| e.seq);
        let new_seq = if has_more {
            last_returned_seq.unwrap_or(req.last_seq)
        } else {
            last_returned_seq.map_or(current_seq, |last| current_seq.max(last))
        };

        Ok(SyncResponse {
            group_id: req.group_id,
            new_seq,
            events: delta,
            fx_rates,
            results,
            has_more,
        })
    }

    async fn read_pull_group_meta(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
    ) -> Result<(i64, Currency), ApiError> {
        let group_row = sqlx::query(
            "SELECT g.current_seq, g.base_currency, (gm.user_id IS NOT NULL) AS is_member
             FROM groups g
             LEFT JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = $2
             WHERE g.id = $1",
        )
        .bind(group_id)
        .bind(actor_id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("group {group_id} not found")))?;

        let is_member: bool = group_row.try_get("is_member")?;
        if !is_member {
            return Err(ApiError::Forbidden("not a member of this group".into()));
        }

        let base_raw: String = group_row.try_get("base_currency")?;
        let base_currency = parse_db_currency(&base_raw, "invalid currency in db")?;
        Ok((group_row.try_get("current_seq")?, base_currency))
    }

    async fn push_sync_commands(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
        commands: Vec<GroupEvent>,
        bank_links: &BTreeMap<Uuid, Uuid>,
    ) -> Result<(i64, Currency, Vec<CommandResult>), ApiError> {
        let mut tx = self.pool.begin().await?;
        let mut log = GroupLog::lock(&mut tx, group_id).await?;
        let results = log.submit(&mut tx, actor_id, commands, bank_links).await?;
        tx.commit().await?;
        Ok((log.head(), log.base_currency(), results))
    }

    async fn fetch_delta_events(
        &self,
        group_id: Uuid,
        last_seq: i64,
        limit: u32,
    ) -> Result<(Vec<GroupEvent>, bool), ApiError> {
        let fetch_limit = i64::from(limit) + 1;
        let mut event_rows = sqlx::query(
            "SELECT seq, event_id, actor_id, payload, created_at
             FROM group_events
             WHERE group_id = $1 AND seq > $2
             ORDER BY seq ASC
             LIMIT $3",
        )
        .bind(group_id)
        .bind(last_seq)
        .bind(fetch_limit)
        .fetch_all(&self.pool)
        .await?;

        let limit_usize = usize::try_from(limit).unwrap_or(usize::MAX);
        let has_more = event_rows.len() > limit_usize;
        event_rows.truncate(limit_usize);

        let delta = event_rows
            .iter()
            .map(|row| event_from_row(group_id, row))
            .collect::<Result<Vec<_>, _>>()?;
        Ok((delta, has_more))
    }

    async fn fetch_fx_rates(
        &self,
        base_currency: Currency,
        fx_since: Option<NaiveDate>,
    ) -> Result<Vec<FxRate>, ApiError> {
        let fx_rows = sqlx::query(
            "SELECT DISTINCT ON (from_currency)
                 rate_date, from_currency, to_currency, rate
             FROM fx_rates
             WHERE to_currency = $1
               AND ($2::date IS NULL OR rate_date > $2)
             ORDER BY from_currency, rate_date DESC",
        )
        .bind(base_currency.code())
        .bind(fx_since)
        .fetch_all(&self.pool)
        .await?;

        let mut fx_rates = Vec::with_capacity(fx_rows.len());
        for row in fx_rows {
            let rate_date: NaiveDate = row.try_get("rate_date")?;
            let from_raw: String = row.try_get("from_currency")?;
            let to_raw: String = row.try_get("to_currency")?;
            let rate: Decimal = row.try_get("rate")?;
            let from = parse_db_currency(&from_raw, "invalid fx from currency")?;
            let to = parse_db_currency(&to_raw, "invalid fx to currency")?;
            fx_rates.push(FxRate {
                rate_date,
                from,
                to,
                rate,
            });
        }
        Ok(fx_rates)
    }
}
