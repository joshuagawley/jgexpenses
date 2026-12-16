use std::str::FromStr;

use chrono::{DateTime, Duration, NaiveDate, Utc};
use jgexpenses_domain::{Currency, Decimal, EventKind, FxRate, GroupEvent, parse_currency};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::{
    error::ApiError,
    store::{BankInboxItem, GroupInvite, GroupSummary, MemberSummary, dev_seed},
};

#[derive(Clone)]
pub struct PgLedgerStore {
    pool: PgPool,
}

impl PgLedgerStore {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }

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
            .execute(&mut *tx)
            .await?;
        }

        for (group_id, name, base_currency, member_raws) in dev_seed::groups() {
            sqlx::query(
                "INSERT INTO groups (id, name, base_currency, current_seq)
                 VALUES ($1, $2, $3, 0)
                 ON CONFLICT (id) DO NOTHING",
            )
            .bind(group_id)
            .bind(name)
            .bind(base_currency.code())
            .execute(&mut *tx)
            .await?;

            for raw in member_raws {
                if let Ok(uid) = Uuid::parse_str(raw) {
                    sqlx::query(
                        "INSERT INTO group_members (group_id, user_id, role)
                         VALUES ($1, $2, 'member')
                         ON CONFLICT (group_id, user_id) DO NOTHING",
                    )
                    .bind(group_id)
                    .bind(uid)
                    .execute(&mut *tx)
                    .await?;
                }
            }
        }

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
            .execute(&mut *tx)
            .await?;
        }

        for (owner_id, item) in dev_seed::bank_inbox() {
            sqlx::query(
                "INSERT INTO bank_transactions (id, user_id, external_tx_id, amount_minor, currency, merchant, booked_at, status)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, 'booked')
                 ON CONFLICT (id) DO NOTHING",
            )
            .bind(item.id)
            .bind(owner_id)
            .bind(format!("dev-{}", item.id))
            .bind(item.amount_minor)
            .bind(item.currency.code())
            .bind(&item.merchant)
            .bind(item.iso_date)
            .execute(&mut *tx)
            .await?;
        }

        tx.commit().await?;
        tracing::info!("seeded dev fixtures into PostgreSQL");
        Ok(())
    }

    async fn ensure_user_exists(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        user_id: Uuid,
    ) -> Result<(), ApiError> {
        sqlx::query(
            "INSERT INTO users (id, oidc_subject, display_name, email)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (id) DO NOTHING",
        )
        .bind(user_id)
        .bind(format!("auto:{user_id}"))
        .bind(format!("Member {}", &user_id.to_string()[..8]))
        .bind(format!("{user_id}@local.jgexpenses"))
        .execute(&mut **tx)
        .await
        .map_err(|e| ApiError::Internal(format!("ensure user failed: {e}")))?;
        Ok(())
    }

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
        .await
        .map_err(|e| ApiError::Internal(format!("list groups failed: {e}")))?;

        let mut out = Vec::with_capacity(rows.len());
        for row in rows {
            let group_id: Uuid = row.get("id");
            let name: String = row.get("name");
            let base_raw: String = row.get("base_currency");
            let base_currency = parse_currency(base_raw.trim())
                .map_err(|e| ApiError::Internal(format!("invalid currency in db: {e}")))?;
            let current_seq: i64 = row.get("current_seq");
            let members = self.fetch_members(group_id).await?;
            out.push(GroupSummary {
                group_id,
                name,
                base_currency,
                current_seq,
                members,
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
        .await
        .map_err(|e| ApiError::Internal(format!("fetch group members failed: {e}")))?;

        Ok(rows
            .into_iter()
            .map(|r| MemberSummary {
                user_id: r.get("id"),
                display_name: r.get("display_name"),
                email: r.get("email"),
            })
            .collect())
    }

    pub async fn create_group(
        &self,
        group_id: Uuid,
        name: String,
        base_currency: Currency,
        creator_id: Uuid,
        additional_members: Vec<Uuid>,
    ) -> Result<GroupSummary, ApiError> {
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| ApiError::Internal(format!("begin tx failed: {e}")))?;

        Self::ensure_user_exists(&mut tx, creator_id).await?;
        sqlx::query(
            "INSERT INTO groups (id, name, base_currency, current_seq)
             VALUES ($1, $2, $3, 0)",
        )
        .bind(group_id)
        .bind(&name)
        .bind(base_currency.code())
        .execute(&mut *tx)
        .await
        .map_err(|e| ApiError::Internal(format!("insert group failed: {e}")))?;

        for (idx, uid) in std::iter::once(creator_id)
            .chain(additional_members)
            .enumerate()
        {
            Self::ensure_user_exists(&mut tx, uid).await?;
            let role = if idx == 0 { "owner" } else { "member" };
            sqlx::query(
                "INSERT INTO group_members (group_id, user_id, role)
                 VALUES ($1, $2, $3)
                 ON CONFLICT (group_id, user_id) DO NOTHING",
            )
            .bind(group_id)
            .bind(uid)
            .bind(role)
            .execute(&mut *tx)
            .await
            .map_err(|e| ApiError::Internal(format!("insert group member failed: {e}")))?;
        }

        tx.commit()
            .await
            .map_err(|e| ApiError::Internal(format!("commit group tx failed: {e}")))?;

        let members = self.fetch_members(group_id).await?;
        Ok(GroupSummary {
            group_id,
            name,
            base_currency,
            current_seq: 0,
            members,
        })
    }

    pub async fn sync_group(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
        last_seq: i64,
        commands: Vec<GroupEvent>,
    ) -> Result<(i64, Vec<GroupEvent>, Vec<FxRate>), ApiError> {
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| ApiError::Internal(format!("begin sync tx failed: {e}")))?;

        // Lock the group row to assign strictly monotonic per-group sequence numbers.
        let group_row = sqlx::query("SELECT current_seq FROM groups WHERE id = $1 FOR UPDATE")
            .bind(group_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|e| ApiError::Internal(format!("lock group failed: {e}")))?
            .ok_or_else(|| ApiError::NotFound(format!("group {group_id} not found")))?;

        let is_member: Option<(i32,)> =
            sqlx::query_as("SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2")
                .bind(group_id)
                .bind(actor_id)
                .fetch_optional(&mut *tx)
                .await
                .map_err(|e| ApiError::Internal(format!("check membership failed: {e}")))?;

        if is_member.is_none() {
            return Err(ApiError::Forbidden("not a member of this group".into()));
        }

        let mut current_seq: i64 = group_row.get("current_seq");

        for cmd in commands {
            if cmd.group_id != group_id {
                return Err(ApiError::BadRequest("event group_id mismatch".into()));
            }
            let already_exists: Option<(i32,)> =
                sqlx::query_as("SELECT 1 FROM group_events WHERE event_id = $1")
                    .bind(cmd.event_id)
                    .fetch_optional(&mut *tx)
                    .await
                    .map_err(|e| ApiError::Internal(format!("dedup check failed: {e}")))?;
            if already_exists.is_some() {
                continue;
            }

            current_seq = current_seq
                .checked_add(1)
                .ok_or_else(|| ApiError::Internal("sequence overflow".into()))?;
            let kind_tag = event_kind_tag(&cmd.kind);
            let payload = serde_json::to_value(&cmd.kind)
                .map_err(|e| ApiError::Internal(format!("serialize event kind failed: {e}")))?;

            sqlx::query(
                "INSERT INTO group_events (group_id, seq, event_id, actor_id, kind, payload, created_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)",
            )
            .bind(group_id)
            .bind(current_seq)
            .bind(cmd.event_id)
            .bind(actor_id)
            .bind(kind_tag)
            .bind(payload)
            .bind(cmd.created_at)
            .execute(&mut *tx)
            .await
            .map_err(|e| ApiError::Internal(format!("insert group_event failed: {e}")))?;
        }

        sqlx::query("UPDATE groups SET current_seq = $1 WHERE id = $2")
            .bind(current_seq)
            .bind(group_id)
            .execute(&mut *tx)
            .await
            .map_err(|e| ApiError::Internal(format!("update current_seq failed: {e}")))?;

        let delta = Self::fetch_delta_events(&mut tx, group_id, last_seq).await?;
        let fx_rates = Self::fetch_fx_rates(&mut tx).await?;

        tx.commit()
            .await
            .map_err(|e| ApiError::Internal(format!("commit sync tx failed: {e}")))?;

        Ok((current_seq, delta, fx_rates))
    }

    async fn fetch_delta_events(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        group_id: Uuid,
        last_seq: i64,
    ) -> Result<Vec<GroupEvent>, ApiError> {
        let event_rows = sqlx::query(
            "SELECT seq, event_id, actor_id, payload, created_at
             FROM group_events
             WHERE group_id = $1 AND seq > $2
             ORDER BY seq ASC",
        )
        .bind(group_id)
        .bind(last_seq)
        .fetch_all(&mut **tx)
        .await
        .map_err(|e| ApiError::Internal(format!("fetch delta events failed: {e}")))?;

        let mut delta = Vec::with_capacity(event_rows.len());
        for row in event_rows {
            let seq: i64 = row.get("seq");
            let event_id: Uuid = row.get("event_id");
            let ev_actor_id: Uuid = row.get("actor_id");
            let payload: serde_json::Value = row.get("payload");
            let created_at: DateTime<Utc> = row.get("created_at");
            let kind: EventKind = serde_json::from_value(payload)
                .map_err(|e| ApiError::Internal(format!("deserialize event kind failed: {e}")))?;
            delta.push(GroupEvent {
                event_id,
                group_id,
                seq: Some(seq),
                actor_id: ev_actor_id,
                created_at,
                kind,
            });
        }
        Ok(delta)
    }

    async fn fetch_fx_rates(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    ) -> Result<Vec<FxRate>, ApiError> {
        let fx_rows = sqlx::query(
            "SELECT rate_date, from_currency, to_currency, rate::text AS rate_text
             FROM fx_rates
             ORDER BY rate_date DESC",
        )
        .fetch_all(&mut **tx)
        .await
        .map_err(|e| ApiError::Internal(format!("fetch fx_rates failed: {e}")))?;

        let mut fx_rates = Vec::with_capacity(fx_rows.len());
        for row in fx_rows {
            let rate_date: NaiveDate = row.get("rate_date");
            let from_raw: String = row.get("from_currency");
            let to_raw: String = row.get("to_currency");
            let rate_text: String = row.get("rate_text");
            let from = parse_currency(from_raw.trim())
                .map_err(|e| ApiError::Internal(format!("invalid fx from currency: {e}")))?;
            let to = parse_currency(to_raw.trim())
                .map_err(|e| ApiError::Internal(format!("invalid fx to currency: {e}")))?;
            let rate = Decimal::from_str(rate_text.trim())
                .map_err(|e| ApiError::Internal(format!("invalid fx decimal: {e}")))?;
            fx_rates.push(FxRate {
                rate_date,
                from,
                to,
                rate,
            });
        }
        Ok(fx_rates)
    }

    pub async fn list_bank_inbox(&self, actor_id: Uuid) -> Result<Vec<BankInboxItem>, ApiError> {
        let rows = sqlx::query(
            "SELECT id, booked_at, merchant, amount_minor, currency
             FROM bank_transactions
             WHERE user_id = $1 AND status = 'booked' AND promoted_expense_id IS NULL
             ORDER BY booked_at DESC",
        )
        .bind(actor_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| ApiError::Internal(format!("list bank inbox failed: {e}")))?;

        let mut items = Vec::with_capacity(rows.len());
        for row in rows {
            let currency_raw: String = row.get("currency");
            let currency = parse_currency(currency_raw.trim())
                .map_err(|e| ApiError::Internal(format!("invalid bank tx currency: {e}")))?;
            items.push(BankInboxItem {
                id: row.get("id"),
                iso_date: row.get("booked_at"),
                merchant: row.get("merchant"),
                bank: "Monzo".into(),
                amount_minor: row.get("amount_minor"),
                currency,
            });
        }
        Ok(items)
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
        .await
        .map_err(|e| ApiError::Internal(format!("dismiss bank tx failed: {e}")))?;

        if res.rows_affected() == 0 {
            return Err(ApiError::NotFound(format!(
                "bank transaction {tx_id} not found"
            )));
        }
        Ok(())
    }

    pub async fn promote_bank_transaction(
        &self,
        actor_id: Uuid,
        tx_id: Uuid,
        expense_id: Uuid,
    ) -> Result<(), ApiError> {
        let res = sqlx::query(
            "UPDATE bank_transactions
             SET status = 'promoted', promoted_expense_id = $3
             WHERE id = $1 AND user_id = $2",
        )
        .bind(tx_id)
        .bind(actor_id)
        .bind(expense_id)
        .execute(&self.pool)
        .await
        .map_err(|e| ApiError::Internal(format!("promote bank tx failed: {e}")))?;

        if res.rows_affected() == 0 {
            return Err(ApiError::NotFound(format!(
                "bank transaction {tx_id} not found"
            )));
        }
        Ok(())
    }

    pub async fn get_user_by_id(&self, user_id: Uuid) -> Result<Option<MemberSummary>, ApiError> {
        let row = sqlx::query("SELECT id, display_name, email FROM users WHERE id = $1")
            .bind(user_id)
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| ApiError::Internal(format!("get user failed: {e}")))?;

        Ok(row.map(|r| MemberSummary {
            user_id: r.get("id"),
            display_name: r.get("display_name"),
            email: r.get("email"),
        }))
    }

    pub async fn list_dev_users(&self) -> Result<Vec<MemberSummary>, ApiError> {
        let rows = sqlx::query(
            "SELECT id, display_name, email
             FROM users
             WHERE oidc_subject LIKE 'dev:%'
             ORDER BY created_at ASC, id ASC",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(|e| ApiError::Internal(format!("list dev users failed: {e}")))?;

        Ok(rows
            .into_iter()
            .map(|r| MemberSummary {
                user_id: r.get("id"),
                display_name: r.get("display_name"),
                email: r.get("email"),
            })
            .collect())
    }

    pub async fn upsert_oidc_user(
        &self,
        oidc_subject: &str,
        display_name: &str,
        email: &str,
    ) -> Result<MemberSummary, ApiError> {
        let safe_email = if email.trim().is_empty() {
            format!("{oidc_subject}@oidc.local")
        } else {
            email.trim().to_owned()
        };

        if let Some(existing) =
            sqlx::query("SELECT id, display_name, email FROM users WHERE oidc_subject = $1")
                .bind(oidc_subject)
                .fetch_optional(&self.pool)
                .await
                .map_err(|e| ApiError::Internal(format!("lookup oidc user failed: {e}")))?
        {
            let id: Uuid = existing.get("id");
            sqlx::query("UPDATE users SET display_name = $2 WHERE id = $1")
                .bind(id)
                .bind(display_name)
                .execute(&self.pool)
                .await
                .map_err(|e| ApiError::Internal(format!("update oidc user failed: {e}")))?;
            return Ok(MemberSummary {
                user_id: id,
                display_name: display_name.to_owned(),
                email: existing.get("email"),
            });
        }

        let user_id = Uuid::now_v7();
        let row = sqlx::query(
            "INSERT INTO users (id, oidc_subject, display_name, email)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (email) DO UPDATE
             SET oidc_subject = EXCLUDED.oidc_subject,
                 display_name = EXCLUDED.display_name
             RETURNING id, display_name, email",
        )
        .bind(user_id)
        .bind(oidc_subject)
        .bind(display_name)
        .bind(&safe_email)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| ApiError::Internal(format!("upsert oidc user failed: {e}")))?;

        Ok(MemberSummary {
            user_id: row.get("id"),
            display_name: row.get("display_name"),
            email: row.get("email"),
        })
    }

    async fn fetch_group_summary(&self, group_id: Uuid) -> Result<GroupSummary, ApiError> {
        let row =
            sqlx::query("SELECT id, name, base_currency, current_seq FROM groups WHERE id = $1")
                .bind(group_id)
                .fetch_optional(&self.pool)
                .await
                .map_err(|e| ApiError::Internal(format!("fetch group failed: {e}")))?
                .ok_or_else(|| ApiError::NotFound(format!("group {group_id} not found")))?;

        let base_raw: String = row.get("base_currency");
        let base_currency = parse_currency(base_raw.trim())
            .map_err(|e| ApiError::Internal(format!("invalid currency in db: {e}")))?;
        let members = self.fetch_members(group_id).await?;
        Ok(GroupSummary {
            group_id,
            name: row.get("name"),
            base_currency,
            current_seq: row.get("current_seq"),
            members,
        })
    }

    async fn ensure_group_member(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        group_id: Uuid,
        actor_id: Uuid,
    ) -> Result<(), ApiError> {
        let exists: Option<(i32,)> = sqlx::query_as("SELECT 1 FROM groups WHERE id = $1")
            .bind(group_id)
            .fetch_optional(&mut **tx)
            .await
            .map_err(|e| ApiError::Internal(format!("check group failed: {e}")))?;
        if exists.is_none() {
            return Err(ApiError::NotFound(format!("group {group_id} not found")));
        }

        let is_member: Option<(i32,)> =
            sqlx::query_as("SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2")
                .bind(group_id)
                .bind(actor_id)
                .fetch_optional(&mut **tx)
                .await
                .map_err(|e| ApiError::Internal(format!("check membership failed: {e}")))?;
        if is_member.is_none() {
            return Err(ApiError::Forbidden("not a member of this group".into()));
        }
        Ok(())
    }

    pub async fn add_member_by_email(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
        email: &str,
    ) -> Result<GroupSummary, ApiError> {
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| ApiError::Internal(format!("begin tx failed: {e}")))?;

        Self::ensure_group_member(&mut tx, group_id, actor_id).await?;

        let user_row: Option<(Uuid,)> =
            sqlx::query_as("SELECT id FROM users WHERE LOWER(email) = LOWER($1)")
                .bind(email.trim())
                .fetch_optional(&mut *tx)
                .await
                .map_err(|e| ApiError::Internal(format!("find user by email failed: {e}")))?;

        let (target_user_id,) = user_row.ok_or_else(|| {
            ApiError::NotFound(
                "No user found with that email — share an invite link instead.".into(),
            )
        })?;

        sqlx::query(
            "INSERT INTO group_members (group_id, user_id, role)
             VALUES ($1, $2, 'member')
             ON CONFLICT (group_id, user_id) DO NOTHING",
        )
        .bind(group_id)
        .bind(target_user_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| ApiError::Internal(format!("add group member failed: {e}")))?;

        tx.commit()
            .await
            .map_err(|e| ApiError::Internal(format!("commit add member tx failed: {e}")))?;

        self.fetch_group_summary(group_id).await
    }

    pub async fn create_invite(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
        expires_in_hours: i64,
    ) -> Result<GroupInvite, ApiError> {
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| ApiError::Internal(format!("begin tx failed: {e}")))?;

        Self::ensure_group_member(&mut tx, group_id, actor_id).await?;

        let hours = expires_in_hours.clamp(1, 720);
        let expires_at = Utc::now() + Duration::hours(hours);
        let code = format!("jg-{}", &Uuid::new_v4().simple().to_string()[..12]);

        sqlx::query(
            "INSERT INTO group_invites (code, group_id, created_by, expires_at)
             VALUES ($1, $2, $3, $4)",
        )
        .bind(&code)
        .bind(group_id)
        .bind(actor_id)
        .bind(expires_at)
        .execute(&mut *tx)
        .await
        .map_err(|e| ApiError::Internal(format!("create invite failed: {e}")))?;

        tx.commit()
            .await
            .map_err(|e| ApiError::Internal(format!("commit invite tx failed: {e}")))?;

        Ok(GroupInvite {
            code,
            group_id,
            expires_at,
        })
    }

    pub async fn join_by_invite(
        &self,
        code: &str,
        actor_id: Uuid,
    ) -> Result<GroupSummary, ApiError> {
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| ApiError::Internal(format!("begin tx failed: {e}")))?;

        let row = sqlx::query(
            "SELECT group_id, expires_at, max_uses, use_count
             FROM group_invites
             WHERE code = $1
             FOR UPDATE",
        )
        .bind(code.trim())
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| ApiError::Internal(format!("lookup invite failed: {e}")))?
        .ok_or_else(|| ApiError::NotFound("Invite link not found.".into()))?;

        let group_id: Uuid = row.get("group_id");
        let expires_at: DateTime<Utc> = row.get("expires_at");
        let max_uses: Option<i32> = row.get("max_uses");
        let use_count: i32 = row.get("use_count");

        if expires_at < Utc::now() || max_uses.is_some_and(|m| use_count >= m) {
            return Err(ApiError::BadRequest("Invite link has expired.".into()));
        }

        Self::ensure_user_exists(&mut tx, actor_id).await?;
        let inserted = sqlx::query(
            "INSERT INTO group_members (group_id, user_id, role)
             VALUES ($1, $2, 'member')
             ON CONFLICT (group_id, user_id) DO NOTHING",
        )
        .bind(group_id)
        .bind(actor_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| ApiError::Internal(format!("join group failed: {e}")))?;

        if inserted.rows_affected() > 0 {
            sqlx::query("UPDATE group_invites SET use_count = use_count + 1 WHERE code = $1")
                .bind(code.trim())
                .execute(&mut *tx)
                .await
                .map_err(|e| ApiError::Internal(format!("increment invite use failed: {e}")))?;
        }

        tx.commit()
            .await
            .map_err(|e| ApiError::Internal(format!("commit join tx failed: {e}")))?;

        self.fetch_group_summary(group_id).await
    }
}

fn event_kind_tag(kind: &EventKind) -> &'static str {
    match kind {
        EventKind::ExpenseCreated { .. } => "expense_created",
        EventKind::ExpensePatched { .. } => "expense_patched",
        EventKind::ExpenseDeleted { .. } => "expense_deleted",
        EventKind::SettlementRecorded { .. } => "settlement_recorded",
        EventKind::ReceiptParsed { .. } => "receipt_parsed",
    }
}
