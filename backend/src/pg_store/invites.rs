use chrono::{DateTime, Duration, Utc};
use jgexpenses_domain::Problem;
use sqlx::Row;
use uuid::Uuid;

use crate::{
    error::ApiError,
    group_log::GroupLog,
    store::{GroupInvite, GroupSummary, generate_invite_code},
};

use super::PgLedgerStore;

impl PgLedgerStore {
    pub async fn create_invite(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
        expires_in_hours: i64,
    ) -> Result<GroupInvite, ApiError> {
        self.verify_group_member(group_id, actor_id).await?;

        let mut tx = self.pool.begin().await?;

        let hours = expires_in_hours.clamp(1, 720);
        let expires_at = Utc::now() + Duration::hours(hours);
        let code = generate_invite_code();

        sqlx::query(
            "INSERT INTO group_invites (code, group_id, created_by, expires_at)
             VALUES ($1, $2, $3, $4)",
        )
        .bind(&code)
        .bind(group_id)
        .bind(actor_id)
        .bind(expires_at)
        .execute(&mut *tx)
        .await?;

        tx.commit().await?;

        Ok(GroupInvite {
            code,
            group_id,
            expires_at,
            use_count: 0,
        })
    }

    pub async fn list_active_invites(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
    ) -> Result<Vec<GroupInvite>, ApiError> {
        self.verify_group_member(group_id, actor_id).await?;

        let rows = sqlx::query(
            "SELECT code, group_id, expires_at, use_count
             FROM group_invites
             WHERE group_id = $1
               AND expires_at > NOW()
               AND (max_uses IS NULL OR use_count < max_uses)
             ORDER BY created_at DESC",
        )
        .bind(group_id)
        .fetch_all(&self.pool)
        .await?;

        let mut invites = Vec::with_capacity(rows.len());
        for row in rows {
            invites.push(GroupInvite {
                code: row.try_get("code")?,
                group_id: row.try_get("group_id")?,
                expires_at: row.try_get("expires_at")?,
                use_count: row.try_get("use_count")?,
            });
        }
        Ok(invites)
    }

    pub async fn revoke_invite(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
        code: &str,
    ) -> Result<(), ApiError> {
        self.verify_group_member(group_id, actor_id).await?;

        let res = sqlx::query("DELETE FROM group_invites WHERE group_id = $1 AND code = $2")
            .bind(group_id)
            .bind(code.trim())
            .execute(&self.pool)
            .await?;

        if res.rows_affected() == 0 {
            return Err(ApiError::NotFound(Problem::InviteNotFound.into()));
        }
        Ok(())
    }

    pub async fn join_by_invite(
        &self,
        code: &str,
        actor_id: Uuid,
    ) -> Result<GroupSummary, ApiError> {
        let mut tx = self.pool.begin().await?;

        let row = sqlx::query(
            "SELECT group_id, expires_at, max_uses, use_count
             FROM group_invites
             WHERE code = $1
             FOR UPDATE",
        )
        .bind(code.trim())
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| ApiError::NotFound(Problem::InviteNotFound.into()))?;

        let group_id: Uuid = row.try_get("group_id")?;
        let expires_at: DateTime<Utc> = row.try_get("expires_at")?;
        let max_uses: Option<i32> = row.try_get("max_uses")?;
        let use_count: i32 = row.try_get("use_count")?;

        let mut log = GroupLog::lock(&mut tx, group_id).await?;

        if expires_at < Utc::now() || max_uses.is_some_and(|m| use_count >= m) {
            return Err(ApiError::BadRequest(Problem::InviteExpired.into()));
        }

        Self::ensure_user_exists(&mut tx, actor_id).await?;
        if log
            .add_member(&mut tx, actor_id, actor_id, "member")
            .await?
        {
            sqlx::query("UPDATE group_invites SET use_count = use_count + 1 WHERE code = $1")
                .bind(code.trim())
                .execute(&mut *tx)
                .await?;
        }

        tx.commit().await?;

        self.fetch_group_summary(group_id).await
    }
}
