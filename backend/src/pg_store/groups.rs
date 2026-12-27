use std::collections::HashMap;

use chrono::Utc;
use jgexpenses_domain::Currency;
use sqlx::Row;
use uuid::Uuid;

use crate::{
    due_items::record_due_before_leaving,
    error::ApiError,
    group_log::{GroupLog, parse_db_currency},
    store::{GroupSummary, MemberSummary},
};

use super::{PgLedgerStore, member_from_row};

impl PgLedgerStore {
    pub async fn list_groups(&self, actor_id: Uuid) -> Result<Vec<GroupSummary>, ApiError> {
        let rows = sqlx::query(
            "SELECT g.id, g.name, g.base_currency, g.current_seq
             FROM groups g
             INNER JOIN group_members gm ON gm.group_id = g.id
             WHERE gm.user_id = $1
             ORDER BY g.created_at ASC, g.id ASC",
        )
        .bind(actor_id)
        .fetch_all(&self.pool)
        .await?;

        if rows.is_empty() {
            return Ok(Vec::new());
        }

        let mut group_ids = Vec::with_capacity(rows.len());
        for row in &rows {
            group_ids.push(row.try_get::<Uuid, _>("id")?);
        }

        let member_rows = sqlx::query(
            "SELECT gm.group_id, u.id, u.display_name, u.email
             FROM group_members gm
             INNER JOIN users u ON u.id = gm.user_id
             WHERE gm.group_id = ANY($1)
             ORDER BY gm.group_id ASC, gm.joined_at ASC, u.id ASC",
        )
        .bind(&group_ids)
        .fetch_all(&self.pool)
        .await?;

        let mut members_by_group: HashMap<Uuid, Vec<MemberSummary>> =
            HashMap::with_capacity(group_ids.len());
        for row in &member_rows {
            let gid: Uuid = row.try_get("group_id")?;
            members_by_group
                .entry(gid)
                .or_default()
                .push(member_from_row(row)?);
        }

        let active_counts: Vec<(Uuid, i64)> = sqlx::query_as(
            "SELECT group_id, COUNT(*)
             FROM scheduled_settlements
             WHERE group_id = ANY($1) AND status = 'active'
             GROUP BY group_id",
        )
        .bind(&group_ids)
        .fetch_all(&self.pool)
        .await?;
        let mut active_count_by_group: HashMap<Uuid, i64> = active_counts.into_iter().collect();

        let mut out = Vec::with_capacity(rows.len());
        for row in rows {
            let group_id: Uuid = row.try_get("id")?;
            let name: String = row.try_get("name")?;
            let base_raw: String = row.try_get("base_currency")?;
            let base_currency = parse_db_currency(&base_raw, "invalid currency in db")?;
            let current_seq: i64 = row.try_get("current_seq")?;
            out.push(GroupSummary {
                group_id,
                name,
                base_currency,
                current_seq,
                members: members_by_group.remove(&group_id).unwrap_or_default(),
                active_scheduled_settlement_count: active_count_by_group
                    .remove(&group_id)
                    .unwrap_or(0),
            });
        }
        Ok(out)
    }

    async fn fetch_members(&self, group_id: Uuid) -> Result<Vec<MemberSummary>, ApiError> {
        let rows = sqlx::query(
            "SELECT u.id, u.display_name, u.email
             FROM group_members gm
             INNER JOIN users u ON u.id = gm.user_id
             WHERE gm.group_id = $1
             ORDER BY gm.joined_at ASC, u.id ASC",
        )
        .bind(group_id)
        .fetch_all(&self.pool)
        .await?;

        rows.iter()
            .map(member_from_row)
            .collect::<Result<Vec<_>, _>>()
            .map_err(ApiError::from)
    }

    pub(super) async fn fetch_group_summary(
        &self,
        group_id: Uuid,
    ) -> Result<GroupSummary, ApiError> {
        let row =
            sqlx::query("SELECT id, name, base_currency, current_seq FROM groups WHERE id = $1")
                .bind(group_id)
                .fetch_optional(&self.pool)
                .await?
                .ok_or_else(|| ApiError::NotFound(format!("group {group_id} not found")))?;

        let base_raw: String = row.try_get("base_currency")?;
        let base_currency = parse_db_currency(&base_raw, "invalid currency in db")?;
        let members = self.fetch_members(group_id).await?;
        let active_scheduled_settlement_count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM scheduled_settlements WHERE group_id = $1 AND status = 'active'",
        )
        .bind(group_id)
        .fetch_one(&self.pool)
        .await?;
        Ok(GroupSummary {
            group_id,
            name: row.try_get("name")?,
            base_currency,
            current_seq: row.try_get("current_seq")?,
            members,
            active_scheduled_settlement_count,
        })
    }

    pub async fn create_group(
        &self,
        group_id: Uuid,
        name: String,
        base_currency: Currency,
        creator_id: Uuid,
        additional_members: Vec<Uuid>,
    ) -> Result<GroupSummary, ApiError> {
        let mut tx = self.pool.begin().await?;

        Self::ensure_user_exists(&mut tx, creator_id).await?;
        sqlx::query(
            "INSERT INTO groups (id, name, base_currency, current_seq)
             VALUES ($1, $2, $3, 0)",
        )
        .bind(group_id)
        .bind(&name)
        .bind(base_currency.code())
        .execute(&mut *tx)
        .await?;

        let mut log = GroupLog::lock(&mut tx, group_id).await?;
        for (idx, uid) in std::iter::once(creator_id)
            .chain(additional_members)
            .enumerate()
        {
            Self::ensure_user_exists(&mut tx, uid).await?;
            let role = if idx == 0 { "owner" } else { "member" };
            log.add_member(&mut tx, creator_id, uid, role).await?;
        }

        tx.commit().await?;

        let members = self.fetch_members(group_id).await?;
        Ok(GroupSummary {
            group_id,
            name,
            base_currency,
            current_seq: log.head(),
            members,
            active_scheduled_settlement_count: 0,
        })
    }

    pub async fn add_member_by_email(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
        email: &str,
    ) -> Result<GroupSummary, ApiError> {
        let mut tx = self.pool.begin().await?;

        let mut log = GroupLog::lock(&mut tx, group_id).await?;
        log.require_member(&mut tx, actor_id).await?;

        let user_row: Option<(Uuid,)> = sqlx::query_as(
            "SELECT id FROM users WHERE LOWER(email) = LOWER($1) AND deleted_at IS NULL",
        )
        .bind(email.trim())
        .fetch_optional(&mut *tx)
        .await?;

        let (target_user_id,) = user_row.ok_or_else(|| {
            ApiError::NotFound(
                "No user found with that email — share an invite link instead.".into(),
            )
        })?;

        log.add_member(&mut tx, actor_id, target_user_id, "member")
            .await?;

        tx.commit().await?;

        self.fetch_group_summary(group_id).await
    }

    pub async fn rename_group(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
        name: String,
    ) -> Result<GroupSummary, ApiError> {
        let mut tx = self.pool.begin().await?;

        let log = GroupLog::lock(&mut tx, group_id).await?;
        log.require_member(&mut tx, actor_id).await?;

        sqlx::query("UPDATE groups SET name = $2 WHERE id = $1")
            .bind(group_id)
            .bind(&name)
            .execute(&mut *tx)
            .await?;

        tx.commit().await?;

        self.fetch_group_summary(group_id).await
    }

    pub async fn delete_group(&self, group_id: Uuid, actor_id: Uuid) -> Result<(), ApiError> {
        let mut tx = self.pool.begin().await?;

        let log = GroupLog::lock(&mut tx, group_id).await?;
        log.require_member(&mut tx, actor_id).await?;

        let state = log.state(&mut tx).await?;
        if state.net_balances().values().any(|&bal| bal != 0) {
            return Err(ApiError::Conflict(
                "All group balances must be settled before deleting this group.".into(),
            ));
        }

        sqlx::query("DELETE FROM groups WHERE id = $1")
            .bind(group_id)
            .execute(&mut *tx)
            .await?;

        tx.commit().await?;
        Ok(())
    }

    pub async fn remove_member(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
        target_user_id: Uuid,
    ) -> Result<Option<GroupSummary>, ApiError> {
        let mut tx = self.pool.begin().await?;

        let mut log = GroupLog::lock(&mut tx, group_id).await?;
        log.require_member(&mut tx, actor_id).await?;
        if !log.is_member(&mut tx, target_user_id).await? {
            return Err(ApiError::NotFound("member not found in this group".into()));
        }

        record_due_before_leaving(&mut tx, &mut log, target_user_id, Utc::now()).await?;
        let state = log.state(&mut tx).await?;
        let target_balance = state
            .net_balances()
            .get(&target_user_id)
            .copied()
            .unwrap_or(0);
        if target_balance != 0 {
            return Err(ApiError::Conflict(
                "Cannot remove a member with an unsettled balance. Settle up first.".into(),
            ));
        }

        let group_remains = log.remove_member(&mut tx, actor_id, target_user_id).await?;
        tx.commit().await?;
        if !group_remains {
            return Ok(None);
        }
        Ok(Some(self.fetch_group_summary(group_id).await?))
    }

    pub async fn verify_group_member(&self, group_id: Uuid, user_id: Uuid) -> Result<(), ApiError> {
        let row = sqlx::query(
            "SELECT (gm.user_id IS NOT NULL) AS is_member
             FROM groups g
             LEFT JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = $2
             WHERE g.id = $1",
        )
        .bind(group_id)
        .bind(user_id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("group {group_id} not found")))?;

        let is_member: bool = row.try_get("is_member")?;
        if !is_member {
            return Err(ApiError::Forbidden("not a member of this group".into()));
        }
        Ok(())
    }
}
