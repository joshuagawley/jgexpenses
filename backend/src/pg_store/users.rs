use std::{borrow::Cow, collections::HashMap, time::Instant};

use chrono::{DateTime, Utc};
use jgexpenses_domain::{EventKind, GroupEvent};
use sqlx::{Row, postgres::PgRow, types::Json};
use uuid::Uuid;

use crate::{
    due_items::record_due_before_leaving,
    error::ApiError,
    group_log::GroupLog,
    store::{BankInboxItem, GroupSummary, MemberSummary},
};

use super::{
    CachedOidcUser, OIDC_USER_CACHE_MAX_ENTRIES, OIDC_USER_CACHE_TTL, PgLedgerStore,
    member_from_row,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UserAccount {
    pub summary: MemberSummary,
    pub needs_display_name: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UserLookup {
    Active(MemberSummary),
    Deleted,
    NotFound,
}

#[derive(Debug, Clone)]
pub struct AccountExportData {
    pub profile: MemberSummary,
    pub groups: Vec<(GroupSummary, Vec<GroupEvent>)>,
    pub bank_inbox: Vec<BankInboxItem>,
}

impl PgLedgerStore {
    pub async fn lookup_user_by_id(&self, user_id: Uuid) -> Result<UserLookup, ApiError> {
        let row =
            sqlx::query("SELECT id, display_name, email, deleted_at FROM users WHERE id = $1")
                .bind(user_id)
                .fetch_optional(&self.pool)
                .await?;
        let Some(row) = row else {
            return Ok(UserLookup::NotFound);
        };
        let deleted_at: Option<DateTime<Utc>> = row.try_get("deleted_at")?;
        if deleted_at.is_some() {
            return Ok(UserLookup::Deleted);
        }
        Ok(UserLookup::Active(member_from_row(&row)?))
    }

    pub async fn get_user_by_id(&self, user_id: Uuid) -> Result<Option<MemberSummary>, ApiError> {
        match self.lookup_user_by_id(user_id).await? {
            UserLookup::Active(member) => Ok(Some(member)),
            UserLookup::Deleted | UserLookup::NotFound => Ok(None),
        }
    }

    pub async fn list_dev_users(&self) -> Result<Vec<MemberSummary>, ApiError> {
        let rows = sqlx::query(
            "SELECT id, display_name, email
             FROM users
             WHERE oidc_subject LIKE 'dev:%' AND deleted_at IS NULL
             ORDER BY created_at ASC, id ASC",
        )
        .fetch_all(&self.pool)
        .await?;

        rows.iter()
            .map(member_from_row)
            .collect::<Result<Vec<_>, _>>()
            .map_err(ApiError::from)
    }

    fn lookup_cached_oidc_user(
        &self,
        oidc_subject: &str,
        display_name: &str,
        has_idp_name: bool,
    ) -> Option<UserAccount> {
        let guard = self.oidc_cache.read().ok()?;
        let entry = guard.get(oidc_subject)?;
        let cache_valid = entry.custom_display_name
            || (!has_idp_name && !entry.summary.display_name.trim().is_empty())
            || (has_idp_name
                && entry.summary.display_name == display_name
                && !entry.needs_display_name);
        if entry.cached_at.elapsed() < OIDC_USER_CACHE_TTL && cache_valid {
            return Some(UserAccount {
                summary: entry.summary.clone(),
                needs_display_name: entry.needs_display_name,
            });
        }
        None
    }

    fn store_cached_oidc_user(
        &self,
        oidc_subject: &str,
        account: &UserAccount,
        custom_display_name: bool,
    ) {
        if let Ok(mut guard) = self.oidc_cache.write() {
            if !guard.contains_key(oidc_subject) && guard.len() >= OIDC_USER_CACHE_MAX_ENTRIES {
                guard.clear();
            }
            guard.insert(
                oidc_subject.to_owned(),
                CachedOidcUser {
                    cached_at: Instant::now(),
                    summary: account.summary.clone(),
                    custom_display_name,
                    needs_display_name: account.needs_display_name,
                },
            );
        }
    }

    fn evict_cached_oidc_user_by_id(&self, user_id: Uuid) {
        if let Ok(mut guard) = self.oidc_cache.write() {
            guard.retain(|_, entry| entry.summary.user_id != user_id);
        }
    }

    async fn resolve_existing_oidc_user(
        &self,
        existing: PgRow,
        display_name: &str,
        has_idp_name: bool,
    ) -> Result<(UserAccount, bool), ApiError> {
        let deleted_at: Option<DateTime<Utc>> = existing.try_get("deleted_at")?;
        if deleted_at.is_some() {
            return Err(ApiError::Unauthorized("account has been deleted".into()));
        }
        let id: Uuid = existing.try_get("id")?;
        let existing_name: String = existing.try_get("display_name")?;
        let existing_email: String = existing.try_get("email")?;
        let custom_display_name: bool = existing.try_get("custom_display_name")?;
        let existing_needs_name: bool = existing.try_get("needs_display_name")?;

        let (resolved_name, needs_display_name) = if custom_display_name {
            (existing_name, false)
        } else if has_idp_name {
            if existing_name != display_name || existing_needs_name {
                sqlx::query(
                    "UPDATE users SET display_name = $2, needs_display_name = FALSE WHERE id = $1",
                )
                .bind(id)
                .bind(display_name)
                .execute(&self.pool)
                .await?;
            }
            (display_name.to_owned(), false)
        } else if existing_name.trim().is_empty() {
            sqlx::query(
                "UPDATE users SET display_name = $2, needs_display_name = TRUE WHERE id = $1",
            )
            .bind(id)
            .bind(display_name)
            .execute(&self.pool)
            .await?;
            (display_name.to_owned(), true)
        } else {
            (existing_name, existing_needs_name)
        };

        Ok((
            UserAccount {
                summary: MemberSummary {
                    user_id: id,
                    display_name: resolved_name,
                    email: existing_email,
                },
                needs_display_name,
            },
            custom_display_name,
        ))
    }

    async fn insert_or_link_oidc_user(
        &self,
        oidc_subject: &str,
        display_name: &str,
        email: &str,
        has_idp_name: bool,
    ) -> Result<(UserAccount, bool), ApiError> {
        let trimmed_email = email.trim();
        let safe_email: Cow<'_, str> = if trimmed_email.is_empty() {
            Cow::Owned(format!("{oidc_subject}@oidc.local"))
        } else {
            Cow::Borrowed(trimmed_email)
        };

        let user_id = Uuid::now_v7();
        let row = sqlx::query(
            "INSERT INTO users (id, oidc_subject, display_name, email, needs_display_name)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (email) DO UPDATE
             SET oidc_subject = EXCLUDED.oidc_subject,
                 display_name = CASE
                     WHEN users.custom_display_name THEN users.display_name
                     WHEN $6 OR BTRIM(users.display_name) = '' THEN EXCLUDED.display_name
                     ELSE users.display_name
                 END,
                 needs_display_name = CASE
                     WHEN users.custom_display_name OR $6 THEN FALSE
                     WHEN BTRIM(users.display_name) = '' THEN TRUE
                     ELSE users.needs_display_name
                 END
             RETURNING id, display_name, email, custom_display_name, needs_display_name",
        )
        .bind(user_id)
        .bind(oidc_subject)
        .bind(display_name)
        .bind(safe_email.as_ref())
        .bind(!has_idp_name)
        .bind(has_idp_name)
        .fetch_one(&self.pool)
        .await?;

        let custom_display_name: bool = row.try_get("custom_display_name")?;
        let needs_display_name: bool = row.try_get("needs_display_name")?;
        Ok((
            UserAccount {
                summary: member_from_row(&row)?,
                needs_display_name,
            },
            custom_display_name,
        ))
    }

    pub async fn upsert_oidc_user(
        &self,
        oidc_subject: &str,
        display_name: &str,
        email: &str,
        has_idp_name: bool,
    ) -> Result<UserAccount, ApiError> {
        if let Some(cached) = self.lookup_cached_oidc_user(oidc_subject, display_name, has_idp_name)
        {
            return Ok(cached);
        }

        let (account, custom_display_name) = if let Some(existing) = sqlx::query(
            "SELECT id, display_name, email, custom_display_name, needs_display_name, deleted_at
             FROM users
             WHERE oidc_subject = $1",
        )
        .bind(oidc_subject)
        .fetch_optional(&self.pool)
        .await?
        {
            self.resolve_existing_oidc_user(existing, display_name, has_idp_name)
                .await?
        } else {
            self.insert_or_link_oidc_user(oidc_subject, display_name, email, has_idp_name)
                .await?
        };

        self.store_cached_oidc_user(oidc_subject, &account, custom_display_name);
        Ok(account)
    }

    pub async fn update_display_name(
        &self,
        user_id: Uuid,
        display_name: String,
    ) -> Result<MemberSummary, ApiError> {
        let mut tx = self.pool.begin().await?;
        Self::ensure_active_user_in_tx(&mut tx, user_id).await?;

        let row = sqlx::query(
            "UPDATE users
             SET display_name = $2, custom_display_name = TRUE, needs_display_name = FALSE
             WHERE id = $1
             RETURNING id, display_name, email",
        )
        .bind(user_id)
        .bind(&display_name)
        .fetch_one(&mut *tx)
        .await?;

        let summary = member_from_row(&row)?;
        tx.commit().await?;

        self.evict_cached_oidc_user_by_id(user_id);
        Ok(summary)
    }

    pub async fn export_user_data(
        &self,
        user_id: Uuid,
        fallback_profile: MemberSummary,
    ) -> Result<AccountExportData, ApiError> {
        let profile = match self.lookup_user_by_id(user_id).await? {
            UserLookup::Active(member) => member,
            UserLookup::Deleted => {
                return Err(ApiError::Unauthorized("account has been deleted".into()));
            }
            UserLookup::NotFound => fallback_profile,
        };

        let (group_summaries, bank_inbox) =
            tokio::try_join!(self.list_groups(user_id), self.list_bank_inbox(user_id))?;

        let mut events_by_group: HashMap<Uuid, Vec<GroupEvent>> =
            HashMap::with_capacity(group_summaries.len());
        if !group_summaries.is_empty() {
            let group_ids: Vec<Uuid> = group_summaries.iter().map(|g| g.group_id).collect();
            let event_rows = sqlx::query(
                "SELECT group_id, seq, event_id, actor_id, payload, created_at
                 FROM group_events
                 WHERE group_id = ANY($1)
                 ORDER BY group_id ASC, seq ASC",
            )
            .bind(&group_ids)
            .fetch_all(&self.pool)
            .await?;

            for row in event_rows {
                let gid: Uuid = row.try_get("group_id")?;
                let seq: i64 = row.try_get("seq")?;
                let event_id: Uuid = row.try_get("event_id")?;
                let actor_id: Uuid = row.try_get("actor_id")?;
                let Json(kind): Json<EventKind> = row.try_get("payload")?;
                let created_at: DateTime<Utc> = row.try_get("created_at")?;
                events_by_group.entry(gid).or_default().push(GroupEvent {
                    event_id,
                    group_id: gid,
                    seq: Some(seq),
                    actor_id,
                    created_at,
                    kind,
                });
            }
        }

        let groups = group_summaries
            .into_iter()
            .map(|group| {
                let events = events_by_group.remove(&group.group_id).unwrap_or_default();
                (group, events)
            })
            .collect();

        Ok(AccountExportData {
            profile,
            groups,
            bank_inbox,
        })
    }

    async fn leave_all_groups(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        user_id: Uuid,
    ) -> Result<(), ApiError> {
        let groups: Vec<(Uuid, String)> = sqlx::query_as(
            "SELECT g.id, g.name
             FROM groups g
             INNER JOIN group_members gm ON gm.group_id = g.id
             WHERE gm.user_id = $1
             ORDER BY g.id ASC
             FOR UPDATE OF g",
        )
        .bind(user_id)
        .fetch_all(&mut **tx)
        .await?;

        for (group_id, name) in groups {
            let mut log = GroupLog::lock(tx, group_id).await?;
            record_due_before_leaving(tx, &mut log, user_id, Utc::now()).await?;
            let state = log.state(tx).await?;
            if state.net_balances().get(&user_id).is_some_and(|&b| b != 0) {
                return Err(ApiError::Conflict(format!(
                    "Settle your balance in \"{name}\" before deleting your account."
                )));
            }
            log.remove_member(tx, user_id, user_id).await?;
        }
        Ok(())
    }

    pub async fn delete_account(&self, user_id: Uuid) -> Result<(), ApiError> {
        let mut tx = self.pool.begin().await?;
        Self::ensure_active_user_in_tx(&mut tx, user_id).await?;

        Self::leave_all_groups(&mut tx, user_id).await?;

        for table_sql in [
            "DELETE FROM bank_transactions WHERE user_id = $1",
            "DELETE FROM bank_connections WHERE user_id = $1",
            "DELETE FROM group_invites WHERE created_by = $1",
        ] {
            sqlx::query(table_sql)
                .bind(user_id)
                .execute(&mut *tx)
                .await?;
        }

        sqlx::query(
            "UPDATE users
             SET display_name = 'Deleted user',
                 email = $2,
                 oidc_subject = $3,
                 custom_display_name = TRUE,
                 deleted_at = NOW()
             WHERE id = $1",
        )
        .bind(user_id)
        .bind(format!("deleted-{user_id}@deleted.local"))
        .bind(format!("deleted:{user_id}"))
        .execute(&mut *tx)
        .await?;

        tx.commit().await?;
        self.evict_cached_oidc_user_by_id(user_id);
        Ok(())
    }
}
