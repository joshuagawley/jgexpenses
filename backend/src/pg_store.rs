use std::{
    borrow::Cow,
    collections::{HashMap, HashSet},
    sync::{Arc, RwLock},
    time::{Duration as StdDuration, Instant},
};

use chrono::{DateTime, Duration, NaiveDate, Utc};
use jgexpenses_domain::{
    CommandResult, Currency, DEFAULT_SYNC_PAGE_LIMIT, Decimal, EventKind, FxRate, GroupEvent,
    GroupState, MAX_SYNC_PAGE_LIMIT, SyncRequest, SyncResponse, parse_currency,
};
use serde::Serialize;
use sqlx::{PgPool, Row, postgres::PgRow, types::Json};
use uuid::Uuid;

use crate::{
    bank_import::ParsedBankTransaction,
    error::ApiError,
    ports::ParsedReceipt,
    store::{
        BankInboxItem, GroupInvite, GroupSummary, MemberSummary, dev_seed, generate_invite_code,
    },
};

#[derive(Debug, Clone)]
pub struct ReceiptRecord {
    pub id: Uuid,
    pub group_id: Uuid,
    pub expense_id: Option<Uuid>,
    pub uploaded_by: Uuid,
    pub object_key: String,
    pub parse_status: String,
    pub parsed_payload: Option<ParsedReceipt>,
    pub created_at: DateTime<Utc>,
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

fn member_from_row(row: &PgRow) -> Result<MemberSummary, sqlx::Error> {
    Ok(MemberSummary {
        user_id: row.try_get("id")?,
        display_name: row.try_get("display_name")?,
        email: row.try_get("email")?,
    })
}

#[derive(Serialize)]
struct ReceiptParsedEventRef<'a> {
    #[serde(rename = "type")]
    kind_type: &'static str,
    expense_id: Uuid,
    receipt_id: Uuid,
    merchant: &'a Option<String>,
    items: &'a [jgexpenses_domain::LineItem],
    tax_minor: i64,
    tip_minor: i64,
    discount_minor: i64,
    needs_review: bool,
}

fn parse_db_currency(raw: &str, context: &str) -> Result<Currency, ApiError> {
    parse_currency(raw.trim()).map_err(|e| ApiError::Internal(format!("{context}: {e}")))
}

async fn insert_group_member(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    group_id: Uuid,
    user_id: Uuid,
    role: &str,
) -> Result<u64, sqlx::Error> {
    sqlx::query(
        "INSERT INTO group_members (group_id, user_id, role)
         VALUES ($1, $2, $3)
         ON CONFLICT (group_id, user_id) DO NOTHING",
    )
    .bind(group_id)
    .bind(user_id)
    .bind(role)
    .execute(&mut **tx)
    .await
    .map(|r| r.rows_affected())
}

fn require_affected(rows: u64, tx_id: Uuid) -> Result<(), ApiError> {
    if rows == 0 {
        return Err(ApiError::NotFound(format!(
            "bank transaction {tx_id} not found"
        )));
    }
    Ok(())
}

const OIDC_USER_CACHE_TTL: StdDuration = StdDuration::from_secs(60);
const OIDC_USER_CACHE_MAX_ENTRIES: usize = 1024;

#[derive(Clone)]
struct CachedOidcUser {
    cached_at: Instant,
    summary: MemberSummary,
    custom_display_name: bool,
}

#[derive(Clone)]
pub struct PgLedgerStore {
    pool: PgPool,
    oidc_cache: Arc<RwLock<HashMap<String, CachedOidcUser>>>,
}

impl PgLedgerStore {
    pub fn new(pool: PgPool) -> Self {
        Self {
            pool,
            oidc_cache: Arc::new(RwLock::new(HashMap::new())),
        }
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
        Self::seed_dev_users(&mut tx).await?;
        Self::seed_dev_groups(&mut tx).await?;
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
    ) -> Result<(), sqlx::Error> {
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

            let initial_seq: i64 =
                sqlx::query_scalar("SELECT current_seq FROM groups WHERE id = $1 FOR UPDATE")
                    .bind(group_id)
                    .fetch_one(&mut **tx)
                    .await?;
            let mut current_seq = initial_seq;
            for raw in member_raws {
                if let Ok(uid) = Uuid::parse_str(raw)
                    && insert_group_member(tx, group_id, uid, "member").await? > 0
                {
                    current_seq += 1;
                    let kind = EventKind::MemberJoined { user_id: uid };
                    Self::insert_event_row(
                        tx,
                        group_id,
                        current_seq,
                        Uuid::now_v7(),
                        uid,
                        "member_joined",
                        Json(&kind),
                        Utc::now(),
                    )
                    .await?;
                }
            }
            if current_seq != initial_seq {
                sqlx::query("UPDATE groups SET current_seq = $1 WHERE id = $2")
                    .bind(current_seq)
                    .bind(group_id)
                    .execute(&mut **tx)
                    .await?;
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

    async fn ensure_user_exists(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        user_id: Uuid,
    ) -> Result<(), ApiError> {
        let mut buf = Uuid::encode_buffer();
        let prefix = &user_id.hyphenated().encode_lower(&mut buf)[..8];
        sqlx::query(
            "INSERT INTO users (id, oidc_subject, display_name, email)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (id) DO NOTHING",
        )
        .bind(user_id)
        .bind(format!("auto:{user_id}"))
        .bind(format!("Member {prefix}"))
        .bind(format!("{user_id}@local.jgexpenses"))
        .execute(&mut **tx)
        .await?;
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

        let mut current_seq: i64 = 0;
        for (idx, uid) in std::iter::once(creator_id)
            .chain(additional_members)
            .enumerate()
        {
            Self::ensure_user_exists(&mut tx, uid).await?;
            let role = if idx == 0 { "owner" } else { "member" };
            if insert_group_member(&mut tx, group_id, uid, role).await? > 0 {
                let kind = EventKind::MemberJoined { user_id: uid };
                Self::append_membership_event(
                    &mut tx,
                    group_id,
                    &mut current_seq,
                    creator_id,
                    &kind,
                )
                .await?;
            }
        }
        if current_seq > 0 {
            Self::update_group_seq(&mut tx, group_id, current_seq).await?;
        }

        tx.commit().await?;

        let members = self.fetch_members(group_id).await?;
        Ok(GroupSummary {
            group_id,
            name,
            base_currency,
            current_seq,
            members,
        })
    }

    pub async fn sync_group(
        &self,
        actor_id: Uuid,
        req: SyncRequest,
    ) -> Result<SyncResponse, ApiError> {
        let page_limit = req
            .limit
            .unwrap_or(DEFAULT_SYNC_PAGE_LIMIT)
            .clamp(1, MAX_SYNC_PAGE_LIMIT);

        let (current_seq, base_currency, results) = if req.commands.is_empty() {
            let (seq, currency) = self.read_pull_group_meta(req.group_id, actor_id).await?;
            (seq, currency, Vec::new())
        } else {
            self.push_sync_commands(req.group_id, actor_id, req.commands)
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
    ) -> Result<(i64, Currency, Vec<CommandResult>), ApiError> {
        let mut tx = self.pool.begin().await?;

        // Lock the group row only for the write phase to assign monotonic sequence numbers.
        let group_row =
            sqlx::query("SELECT current_seq, base_currency FROM groups WHERE id = $1 FOR UPDATE")
                .bind(group_id)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| ApiError::NotFound(format!("group {group_id} not found")))?;

        let base_raw: String = group_row.try_get("base_currency")?;
        let base_currency = parse_db_currency(&base_raw, "invalid currency in db")?;

        let member_rows: Vec<(Uuid,)> =
            sqlx::query_as("SELECT user_id FROM group_members WHERE group_id = $1")
                .bind(group_id)
                .fetch_all(&mut *tx)
                .await?;
        let members: HashSet<Uuid> = member_rows.into_iter().map(|(id,)| id).collect();

        if !members.contains(&actor_id) {
            return Err(ApiError::Forbidden("not a member of this group".into()));
        }

        let initial_seq: i64 = group_row.try_get("current_seq")?;
        let (current_seq, results) = Self::apply_sync_commands(
            &mut tx,
            group_id,
            actor_id,
            base_currency,
            &members,
            initial_seq,
            commands,
        )
        .await?;

        if current_seq != initial_seq {
            Self::update_group_seq(&mut tx, group_id, current_seq).await?;
        }

        tx.commit().await?;

        Ok((current_seq, base_currency, results))
    }

    async fn fetch_known_events(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        commands: &[GroupEvent],
    ) -> Result<HashMap<Uuid, (Uuid, i64)>, ApiError> {
        if commands.is_empty() {
            return Ok(HashMap::new());
        }
        let ids: Vec<Uuid> = commands.iter().map(|c| c.event_id).collect();
        let rows: Vec<(Uuid, Uuid, i64)> = sqlx::query_as(
            "SELECT event_id, group_id, seq FROM group_events WHERE event_id = ANY($1)",
        )
        .bind(&ids)
        .fetch_all(&mut **tx)
        .await?;
        Ok(rows
            .into_iter()
            .map(|(event_id, gid, seq)| (event_id, (gid, seq)))
            .collect())
    }

    async fn apply_sync_commands(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        group_id: Uuid,
        actor_id: Uuid,
        base_currency: Currency,
        members: &HashSet<Uuid>,
        mut current_seq: i64,
        commands: Vec<GroupEvent>,
    ) -> Result<(i64, Vec<CommandResult>), ApiError> {
        let mut known_events = Self::fetch_known_events(tx, &commands).await?;
        let mut results = Vec::with_capacity(commands.len());
        let mut batch = EventInsertBatch::with_capacity(commands.len());

        for cmd in commands {
            if cmd.group_id != group_id {
                results.push(CommandResult::Rejected {
                    event_id: cmd.event_id,
                    reason: "event group_id mismatch".into(),
                });
                continue;
            }
            if let Some(&(existing_group_id, existing_seq)) = known_events.get(&cmd.event_id) {
                if existing_group_id == group_id {
                    results.push(CommandResult::Accepted {
                        event_id: cmd.event_id,
                        seq: existing_seq,
                    });
                } else {
                    results.push(CommandResult::Rejected {
                        event_id: cmd.event_id,
                        reason: "event_id already exists in another group".into(),
                    });
                }
                continue;
            }
            if let Err(err) = cmd.validate(actor_id, base_currency, members) {
                results.push(CommandResult::Rejected {
                    event_id: cmd.event_id,
                    reason: err.to_string(),
                });
                continue;
            }

            current_seq = current_seq
                .checked_add(1)
                .ok_or_else(|| ApiError::Internal("sequence overflow".into()))?;
            let payload_json = serde_json::to_string(&cmd.kind)
                .map_err(|e| ApiError::Internal(format!("serialize event payload: {e}")))?;

            batch.push(
                current_seq,
                cmd.event_id,
                event_kind_tag(&cmd.kind),
                payload_json,
                cmd.created_at,
            );

            known_events.insert(cmd.event_id, (group_id, current_seq));
            results.push(CommandResult::Accepted {
                event_id: cmd.event_id,
                seq: current_seq,
            });
        }

        batch.insert(tx, group_id, actor_id).await?;

        Ok((current_seq, results))
    }

    async fn lock_group_seq(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        group_id: Uuid,
    ) -> Result<i64, ApiError> {
        let row = sqlx::query("SELECT current_seq FROM groups WHERE id = $1 FOR UPDATE")
            .bind(group_id)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or_else(|| ApiError::NotFound(format!("group {group_id} not found")))?;
        Ok(row.try_get("current_seq")?)
    }

    async fn update_group_seq(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        group_id: Uuid,
        current_seq: i64,
    ) -> Result<(), ApiError> {
        sqlx::query("UPDATE groups SET current_seq = $1 WHERE id = $2")
            .bind(current_seq)
            .bind(group_id)
            .execute(&mut **tx)
            .await?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    async fn insert_event_row<P: Serialize + Sync>(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        group_id: Uuid,
        seq: i64,
        event_id: Uuid,
        actor_id: Uuid,
        kind_tag: &str,
        payload: Json<P>,
        created_at: DateTime<Utc>,
    ) -> Result<(), sqlx::Error> {
        sqlx::query(
            "INSERT INTO group_events (group_id, seq, event_id, actor_id, kind, payload, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7)",
        )
        .bind(group_id)
        .bind(seq)
        .bind(event_id)
        .bind(actor_id)
        .bind(kind_tag)
        .bind(payload)
        .bind(created_at)
        .execute(&mut **tx)
        .await?;
        Ok(())
    }

    async fn append_group_event(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        group_id: Uuid,
        seq: i64,
        event_id: Uuid,
        actor_id: Uuid,
        kind: &EventKind,
        created_at: DateTime<Utc>,
    ) -> Result<(), ApiError> {
        let kind_tag = event_kind_tag(kind);
        Self::insert_event_row(
            tx,
            group_id,
            seq,
            event_id,
            actor_id,
            kind_tag,
            Json(kind),
            created_at,
        )
        .await?;
        Ok(())
    }

    async fn append_membership_event(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        group_id: Uuid,
        current_seq: &mut i64,
        actor_id: Uuid,
        kind: &EventKind,
    ) -> Result<(), ApiError> {
        *current_seq = current_seq
            .checked_add(1)
            .ok_or_else(|| ApiError::Internal("sequence overflow".into()))?;
        Self::append_group_event(
            tx,
            group_id,
            *current_seq,
            Uuid::now_v7(),
            actor_id,
            kind,
            Utc::now(),
        )
        .await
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

        let mut delta = Vec::with_capacity(event_rows.len());
        for row in event_rows {
            let seq: i64 = row.try_get("seq")?;
            let event_id: Uuid = row.try_get("event_id")?;
            let ev_actor_id: Uuid = row.try_get("actor_id")?;
            let Json(kind): Json<EventKind> = row.try_get("payload")?;
            let created_at: DateTime<Utc> = row.try_get("created_at")?;
            delta.push(GroupEvent {
                event_id,
                group_id,
                seq: Some(seq),
                actor_id: ev_actor_id,
                created_at,
                kind,
            });
        }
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
        .await?;

        require_affected(res.rows_affected(), tx_id)
    }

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
    ) -> Option<MemberSummary> {
        let guard = self.oidc_cache.read().ok()?;
        let entry = guard.get(oidc_subject)?;
        if entry.cached_at.elapsed() < OIDC_USER_CACHE_TTL
            && (entry.custom_display_name || entry.summary.display_name == display_name)
        {
            return Some(entry.summary.clone());
        }
        None
    }

    fn store_cached_oidc_user(
        &self,
        oidc_subject: &str,
        summary: &MemberSummary,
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
                    summary: summary.clone(),
                    custom_display_name,
                },
            );
        }
    }

    fn evict_cached_oidc_user_by_id(&self, user_id: Uuid) {
        if let Ok(mut guard) = self.oidc_cache.write() {
            guard.retain(|_, entry| entry.summary.user_id != user_id);
        }
    }

    pub async fn upsert_oidc_user(
        &self,
        oidc_subject: &str,
        display_name: &str,
        email: &str,
    ) -> Result<MemberSummary, ApiError> {
        if let Some(cached) = self.lookup_cached_oidc_user(oidc_subject, display_name) {
            return Ok(cached);
        }

        let (summary, custom_display_name) = if let Some(existing) = sqlx::query(
            "SELECT id, display_name, email, custom_display_name, deleted_at
             FROM users
             WHERE oidc_subject = $1",
        )
        .bind(oidc_subject)
        .fetch_optional(&self.pool)
        .await?
        {
            let deleted_at: Option<DateTime<Utc>> = existing.try_get("deleted_at")?;
            if deleted_at.is_some() {
                return Err(ApiError::Unauthorized("account has been deleted".into()));
            }
            let id: Uuid = existing.try_get("id")?;
            let existing_name: String = existing.try_get("display_name")?;
            let existing_email: String = existing.try_get("email")?;
            let custom_display_name: bool = existing.try_get("custom_display_name")?;
            let resolved_name = if custom_display_name || existing_name == display_name {
                existing_name
            } else {
                sqlx::query("UPDATE users SET display_name = $2 WHERE id = $1")
                    .bind(id)
                    .bind(display_name)
                    .execute(&self.pool)
                    .await?;
                display_name.to_owned()
            };
            (
                MemberSummary {
                    user_id: id,
                    display_name: resolved_name,
                    email: existing_email,
                },
                custom_display_name,
            )
        } else {
            let trimmed_email = email.trim();
            let safe_email: Cow<'_, str> = if trimmed_email.is_empty() {
                Cow::Owned(format!("{oidc_subject}@oidc.local"))
            } else {
                Cow::Borrowed(trimmed_email)
            };

            let user_id = Uuid::now_v7();
            let row = sqlx::query(
                "INSERT INTO users (id, oidc_subject, display_name, email)
                 VALUES ($1, $2, $3, $4)
                 ON CONFLICT (email) DO UPDATE
                 SET oidc_subject = EXCLUDED.oidc_subject,
                     display_name = CASE
                         WHEN users.custom_display_name THEN users.display_name
                         ELSE EXCLUDED.display_name
                     END
                 RETURNING id, display_name, email, custom_display_name",
            )
            .bind(user_id)
            .bind(oidc_subject)
            .bind(display_name)
            .bind(safe_email.as_ref())
            .fetch_one(&self.pool)
            .await?;

            let custom_display_name: bool = row.try_get("custom_display_name")?;
            (member_from_row(&row)?, custom_display_name)
        };

        self.store_cached_oidc_user(oidc_subject, &summary, custom_display_name);
        Ok(summary)
    }

    async fn fetch_group_summary(&self, group_id: Uuid) -> Result<GroupSummary, ApiError> {
        let row =
            sqlx::query("SELECT id, name, base_currency, current_seq FROM groups WHERE id = $1")
                .bind(group_id)
                .fetch_optional(&self.pool)
                .await?
                .ok_or_else(|| ApiError::NotFound(format!("group {group_id} not found")))?;

        let base_raw: String = row.try_get("base_currency")?;
        let base_currency = parse_db_currency(&base_raw, "invalid currency in db")?;
        let members = self.fetch_members(group_id).await?;
        Ok(GroupSummary {
            group_id,
            name: row.try_get("name")?,
            base_currency,
            current_seq: row.try_get("current_seq")?,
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
            .await?;
        if exists.is_none() {
            return Err(ApiError::NotFound(format!("group {group_id} not found")));
        }

        let is_member: Option<(i32,)> =
            sqlx::query_as("SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2")
                .bind(group_id)
                .bind(actor_id)
                .fetch_optional(&mut **tx)
                .await?;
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
        let mut tx = self.pool.begin().await?;

        let mut current_seq = Self::lock_group_seq(&mut tx, group_id).await?;
        Self::ensure_group_member(&mut tx, group_id, actor_id).await?;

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

        if insert_group_member(&mut tx, group_id, target_user_id, "member").await? > 0 {
            let kind = EventKind::MemberJoined {
                user_id: target_user_id,
            };
            Self::append_membership_event(&mut tx, group_id, &mut current_seq, actor_id, &kind)
                .await?;
            Self::update_group_seq(&mut tx, group_id, current_seq).await?;
        }

        tx.commit().await?;

        self.fetch_group_summary(group_id).await
    }

    async fn lock_group_meta(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        group_id: Uuid,
    ) -> Result<(i64, Currency), ApiError> {
        let row =
            sqlx::query("SELECT current_seq, base_currency FROM groups WHERE id = $1 FOR UPDATE")
                .bind(group_id)
                .fetch_optional(&mut **tx)
                .await?
                .ok_or_else(|| ApiError::NotFound(format!("group {group_id} not found")))?;
        let current_seq: i64 = row.try_get("current_seq")?;
        let base_raw: String = row.try_get("base_currency")?;
        let base_currency = parse_db_currency(&base_raw, "invalid currency in db")?;
        Ok((current_seq, base_currency))
    }

    async fn load_group_state_in_tx(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        group_id: Uuid,
        base_currency: Currency,
    ) -> Result<GroupState, ApiError> {
        let rows = sqlx::query(
            "SELECT seq, event_id, actor_id, payload, created_at
             FROM group_events
             WHERE group_id = $1
             ORDER BY seq ASC",
        )
        .bind(group_id)
        .fetch_all(&mut **tx)
        .await?;

        let mut state = GroupState::new(group_id, base_currency);
        for row in rows {
            let seq: i64 = row.try_get("seq")?;
            let event_id: Uuid = row.try_get("event_id")?;
            let actor_id: Uuid = row.try_get("actor_id")?;
            let Json(kind): Json<EventKind> = row.try_get("payload")?;
            let created_at: DateTime<Utc> = row.try_get("created_at")?;
            state.apply_owned(GroupEvent {
                event_id,
                group_id,
                seq: Some(seq),
                actor_id,
                created_at,
                kind,
            });
        }
        Ok(state)
    }

    pub async fn rename_group(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
        name: String,
    ) -> Result<GroupSummary, ApiError> {
        let mut tx = self.pool.begin().await?;

        Self::lock_group_seq(&mut tx, group_id).await?;
        Self::ensure_group_member(&mut tx, group_id, actor_id).await?;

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

        let (_, base_currency) = Self::lock_group_meta(&mut tx, group_id).await?;
        Self::ensure_group_member(&mut tx, group_id, actor_id).await?;

        let state = Self::load_group_state_in_tx(&mut tx, group_id, base_currency).await?;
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

        let (mut current_seq, base_currency) = Self::lock_group_meta(&mut tx, group_id).await?;
        Self::ensure_group_member(&mut tx, group_id, actor_id).await?;

        let is_target_member: Option<(i32,)> =
            sqlx::query_as("SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2")
                .bind(group_id)
                .bind(target_user_id)
                .fetch_optional(&mut *tx)
                .await?;
        if is_target_member.is_none() {
            return Err(ApiError::NotFound("member not found in this group".into()));
        }

        let state = Self::load_group_state_in_tx(&mut tx, group_id, base_currency).await?;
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

        sqlx::query("DELETE FROM group_members WHERE group_id = $1 AND user_id = $2")
            .bind(group_id)
            .bind(target_user_id)
            .execute(&mut *tx)
            .await?;

        let (remaining_members,): (i64,) =
            sqlx::query_as("SELECT COUNT(*) FROM group_members WHERE group_id = $1")
                .bind(group_id)
                .fetch_one(&mut *tx)
                .await?;

        if remaining_members == 0 {
            sqlx::query("DELETE FROM groups WHERE id = $1")
                .bind(group_id)
                .execute(&mut *tx)
                .await?;
            tx.commit().await?;
            return Ok(None);
        }

        let kind = EventKind::MemberLeft {
            user_id: target_user_id,
        };
        Self::append_membership_event(&mut tx, group_id, &mut current_seq, actor_id, &kind).await?;
        Self::update_group_seq(&mut tx, group_id, current_seq).await?;

        tx.commit().await?;

        Ok(Some(self.fetch_group_summary(group_id).await?))
    }

    pub async fn create_invite(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
        expires_in_hours: i64,
    ) -> Result<GroupInvite, ApiError> {
        let mut tx = self.pool.begin().await?;

        Self::ensure_group_member(&mut tx, group_id, actor_id).await?;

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
            return Err(ApiError::NotFound("Invite link not found.".into()));
        }
        Ok(())
    }

    async fn ensure_active_user_in_tx(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        user_id: Uuid,
    ) -> Result<(), ApiError> {
        let existing: Option<(Option<DateTime<Utc>>,)> =
            sqlx::query_as("SELECT deleted_at FROM users WHERE id = $1 FOR UPDATE")
                .bind(user_id)
                .fetch_optional(&mut **tx)
                .await?;
        match existing {
            Some((Some(_),)) => Err(ApiError::Unauthorized("account has been deleted".into())),
            Some((None,)) => Ok(()),
            None => Self::ensure_user_exists(tx, user_id).await,
        }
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
             SET display_name = $2, custom_display_name = TRUE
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

    async fn lock_settled_groups_for_user(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        user_id: Uuid,
    ) -> Result<Vec<(Uuid, i64)>, ApiError> {
        let group_rows = sqlx::query(
            "SELECT g.id, g.name, g.base_currency, g.current_seq
             FROM groups g
             INNER JOIN group_members gm ON gm.group_id = g.id
             WHERE gm.user_id = $1
             ORDER BY g.id ASC
             FOR UPDATE OF g",
        )
        .bind(user_id)
        .fetch_all(&mut **tx)
        .await?;

        let mut locked_groups = Vec::with_capacity(group_rows.len());
        for row in group_rows {
            let group_id: Uuid = row.try_get("id")?;
            let name: String = row.try_get("name")?;
            let base_raw: String = row.try_get("base_currency")?;
            let base_currency = parse_db_currency(&base_raw, "invalid currency in db")?;
            let current_seq: i64 = row.try_get("current_seq")?;

            let state = Self::load_group_state_in_tx(tx, group_id, base_currency).await?;
            let my_balance = state.net_balances().get(&user_id).copied().unwrap_or(0);
            if my_balance != 0 {
                return Err(ApiError::Conflict(format!(
                    "Settle your balance in \"{name}\" before deleting your account."
                )));
            }
            locked_groups.push((group_id, current_seq));
        }
        Ok(locked_groups)
    }

    async fn detach_user_from_groups(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        user_id: Uuid,
        locked_groups: Vec<(Uuid, i64)>,
    ) -> Result<(), ApiError> {
        for (group_id, mut current_seq) in locked_groups {
            sqlx::query("DELETE FROM group_members WHERE group_id = $1 AND user_id = $2")
                .bind(group_id)
                .bind(user_id)
                .execute(&mut **tx)
                .await?;

            let (remaining,): (i64,) =
                sqlx::query_as("SELECT COUNT(*) FROM group_members WHERE group_id = $1")
                    .bind(group_id)
                    .fetch_one(&mut **tx)
                    .await?;

            if remaining == 0 {
                sqlx::query("DELETE FROM groups WHERE id = $1")
                    .bind(group_id)
                    .execute(&mut **tx)
                    .await?;
            } else {
                let kind = EventKind::MemberLeft { user_id };
                Self::append_membership_event(tx, group_id, &mut current_seq, user_id, &kind)
                    .await?;
                Self::update_group_seq(tx, group_id, current_seq).await?;
            }
        }
        Ok(())
    }

    pub async fn delete_account(&self, user_id: Uuid) -> Result<(), ApiError> {
        let mut tx = self.pool.begin().await?;
        Self::ensure_active_user_in_tx(&mut tx, user_id).await?;

        let locked_groups = Self::lock_settled_groups_for_user(&mut tx, user_id).await?;
        Self::detach_user_from_groups(&mut tx, user_id, locked_groups).await?;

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
        .ok_or_else(|| ApiError::NotFound("Invite link not found.".into()))?;

        let group_id: Uuid = row.try_get("group_id")?;
        let expires_at: DateTime<Utc> = row.try_get("expires_at")?;
        let max_uses: Option<i32> = row.try_get("max_uses")?;
        let use_count: i32 = row.try_get("use_count")?;

        let mut current_seq = Self::lock_group_seq(&mut tx, group_id).await?;

        if expires_at < Utc::now() || max_uses.is_some_and(|m| use_count >= m) {
            return Err(ApiError::BadRequest("Invite link has expired.".into()));
        }

        Self::ensure_user_exists(&mut tx, actor_id).await?;
        let inserted = insert_group_member(&mut tx, group_id, actor_id, "member").await?;

        if inserted > 0 {
            sqlx::query("UPDATE group_invites SET use_count = use_count + 1 WHERE code = $1")
                .bind(code.trim())
                .execute(&mut *tx)
                .await?;
            let kind = EventKind::MemberJoined { user_id: actor_id };
            Self::append_membership_event(&mut tx, group_id, &mut current_seq, actor_id, &kind)
                .await?;
            Self::update_group_seq(&mut tx, group_id, current_seq).await?;
        }

        tx.commit().await?;

        self.fetch_group_summary(group_id).await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn save_receipt_and_append_event(
        &self,
        receipt_id: Uuid,
        group_id: Uuid,
        expense_id: Uuid,
        uploaded_by: Uuid,
        object_key: String,
        parse_status: &str,
        parsed: ParsedReceipt,
    ) -> Result<ReceiptRecord, ApiError> {
        let mut tx = self.pool.begin().await?;
        let mut current_seq = Self::lock_group_seq(&mut tx, group_id).await?;
        Self::ensure_group_member(&mut tx, group_id, uploaded_by).await?;

        let now = Utc::now();

        sqlx::query(
            "INSERT INTO receipts
                 (id, group_id, expense_id, uploaded_by, object_key, parse_status, parsed_payload, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
        )
        .bind(receipt_id)
        .bind(group_id)
        .bind(expense_id)
        .bind(uploaded_by)
        .bind(&object_key)
        .bind(parse_status)
        .bind(Json(&parsed))
        .bind(now)
        .execute(&mut *tx)
        .await?;

        current_seq = current_seq
            .checked_add(1)
            .ok_or_else(|| ApiError::Internal("sequence overflow".into()))?;

        let payload_ref = ReceiptParsedEventRef {
            kind_type: "receipt_parsed",
            expense_id,
            receipt_id,
            merchant: &parsed.merchant,
            items: &parsed.items,
            tax_minor: parsed.tax_minor,
            tip_minor: parsed.tip_minor,
            discount_minor: parsed.discount_minor,
            needs_review: true,
        };
        Self::insert_event_row(
            &mut tx,
            group_id,
            current_seq,
            Uuid::now_v7(),
            uploaded_by,
            "receipt_parsed",
            Json(&payload_ref),
            now,
        )
        .await?;
        Self::update_group_seq(&mut tx, group_id, current_seq).await?;
        tx.commit().await?;

        Ok(ReceiptRecord {
            id: receipt_id,
            group_id,
            expense_id: Some(expense_id),
            uploaded_by,
            object_key,
            parse_status: parse_status.to_owned(),
            parsed_payload: Some(parsed),
            created_at: now,
        })
    }

    pub async fn update_receipt_parse_and_append_event(
        &self,
        receipt_id: Uuid,
        group_id: Uuid,
        caller_id: Uuid,
        parse_status: &str,
        parsed: ParsedReceipt,
    ) -> Result<ReceiptRecord, ApiError> {
        let mut tx = self.pool.begin().await?;
        let mut current_seq = Self::lock_group_seq(&mut tx, group_id).await?;
        Self::ensure_group_member(&mut tx, group_id, caller_id).await?;

        let row = sqlx::query(
            "UPDATE receipts
             SET parse_status = $3, parsed_payload = $4
             WHERE id = $1 AND group_id = $2
             RETURNING id, group_id, expense_id, uploaded_by, object_key, parse_status, created_at",
        )
        .bind(receipt_id)
        .bind(group_id)
        .bind(parse_status)
        .bind(Json(&parsed))
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("receipt {receipt_id} not found")))?;

        let expense_id: Option<Uuid> = row.try_get("expense_id")?;
        if let Some(exp_id) = expense_id {
            current_seq = current_seq
                .checked_add(1)
                .ok_or_else(|| ApiError::Internal("sequence overflow".into()))?;
            let now = Utc::now();
            let payload_ref = ReceiptParsedEventRef {
                kind_type: "receipt_parsed",
                expense_id: exp_id,
                receipt_id,
                merchant: &parsed.merchant,
                items: &parsed.items,
                tax_minor: parsed.tax_minor,
                tip_minor: parsed.tip_minor,
                discount_minor: parsed.discount_minor,
                needs_review: true,
            };
            Self::insert_event_row(
                &mut tx,
                group_id,
                current_seq,
                Uuid::now_v7(),
                caller_id,
                "receipt_parsed",
                Json(&payload_ref),
                now,
            )
            .await?;
            Self::update_group_seq(&mut tx, group_id, current_seq).await?;
        }

        let record = ReceiptRecord {
            id: row.try_get("id")?,
            group_id: row.try_get("group_id")?,
            expense_id,
            uploaded_by: row.try_get("uploaded_by")?,
            object_key: row.try_get("object_key")?,
            parse_status: row.try_get("parse_status")?,
            parsed_payload: Some(parsed),
            created_at: row.try_get("created_at")?,
        };
        tx.commit().await?;
        Ok(record)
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

    pub async fn get_receipt(
        &self,
        group_id: Uuid,
        receipt_id: Uuid,
        caller_id: Uuid,
    ) -> Result<ReceiptRecord, ApiError> {
        let row = sqlx::query(
            "SELECT
                 (gm.user_id IS NOT NULL) AS is_member,
                 r.id AS r_id,
                 r.group_id AS r_group_id,
                 r.expense_id AS r_expense_id,
                 r.uploaded_by AS r_uploaded_by,
                 r.object_key AS r_object_key,
                 r.parse_status AS r_parse_status,
                 r.parsed_payload AS r_parsed_payload,
                 r.created_at AS r_created_at
             FROM groups g
             LEFT JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = $2
             LEFT JOIN receipts r ON r.group_id = g.id AND r.id = $3
             WHERE g.id = $1",
        )
        .bind(group_id)
        .bind(caller_id)
        .bind(receipt_id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("group {group_id} not found")))?;

        let is_member: bool = row.try_get("is_member")?;
        if !is_member {
            return Err(ApiError::Forbidden("not a member of this group".into()));
        }

        let id: Option<Uuid> = row.try_get("r_id")?;
        let id = id.ok_or_else(|| ApiError::NotFound(format!("receipt {receipt_id} not found")))?;
        let parsed_payload: Option<Json<ParsedReceipt>> = row.try_get("r_parsed_payload")?;

        Ok(ReceiptRecord {
            id,
            group_id: row.try_get("r_group_id")?,
            expense_id: row.try_get("r_expense_id")?,
            uploaded_by: row.try_get("r_uploaded_by")?,
            object_key: row.try_get("r_object_key")?,
            parse_status: row.try_get("r_parse_status")?,
            parsed_payload: parsed_payload.map(|j| j.0),
            created_at: row.try_get("r_created_at")?,
        })
    }
}

struct EventInsertBatch {
    seqs: Vec<i64>,
    event_ids: Vec<Uuid>,
    kinds: Vec<&'static str>,
    payloads: Vec<String>,
    created_ats: Vec<DateTime<Utc>>,
}

impl EventInsertBatch {
    fn with_capacity(cap: usize) -> Self {
        Self {
            seqs: Vec::with_capacity(cap),
            event_ids: Vec::with_capacity(cap),
            kinds: Vec::with_capacity(cap),
            payloads: Vec::with_capacity(cap),
            created_ats: Vec::with_capacity(cap),
        }
    }

    fn push(
        &mut self,
        seq: i64,
        event_id: Uuid,
        kind: &'static str,
        payload: String,
        created_at: DateTime<Utc>,
    ) {
        self.seqs.push(seq);
        self.event_ids.push(event_id);
        self.kinds.push(kind);
        self.payloads.push(payload);
        self.created_ats.push(created_at);
    }

    async fn insert(
        &self,
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        group_id: Uuid,
        actor_id: Uuid,
    ) -> Result<(), ApiError> {
        if self.seqs.is_empty() {
            return Ok(());
        }
        sqlx::query(
            "INSERT INTO group_events (group_id, seq, event_id, actor_id, kind, payload, created_at)
             SELECT $1, t.seq, t.event_id, $2, t.kind, t.payload::jsonb, t.created_at
             FROM UNNEST($3::bigint[], $4::uuid[], $5::text[], $6::text[], $7::timestamptz[])
               AS t(seq, event_id, kind, payload, created_at)",
        )
        .bind(group_id)
        .bind(actor_id)
        .bind(&self.seqs)
        .bind(&self.event_ids)
        .bind(&self.kinds)
        .bind(&self.payloads)
        .bind(&self.created_ats)
        .execute(&mut **tx)
        .await?;
        Ok(())
    }
}

fn event_kind_tag(kind: &EventKind) -> &'static str {
    match kind {
        EventKind::ExpenseCreated { .. } => "expense_created",
        EventKind::ExpensePatched { .. } => "expense_patched",
        EventKind::ExpenseDeleted { .. } => "expense_deleted",
        EventKind::SettlementRecorded { .. } => "settlement_recorded",
        EventKind::ReceiptParsed { .. } => "receipt_parsed",
        EventKind::MemberJoined { .. } => "member_joined",
        EventKind::MemberLeft { .. } => "member_left",
    }
}

#[cfg(test)]
mod tests {
    use jgexpenses_domain::{EventKind, LineItem};
    use uuid::Uuid;

    use super::ReceiptParsedEventRef;

    #[test]
    fn receipt_parsed_event_ref_matches_event_kind_json() {
        let expense_id = Uuid::now_v7();
        let receipt_id = Uuid::now_v7();
        let merchant = Some("Tesco".to_owned());
        let items = vec![LineItem {
            name: "Milk".into(),
            total_minor: 150,
            assigned_to: vec![],
        }];

        let ref_val = serde_json::to_value(&ReceiptParsedEventRef {
            kind_type: "receipt_parsed",
            expense_id,
            receipt_id,
            merchant: &merchant,
            items: &items,
            tax_minor: 10,
            tip_minor: 20,
            discount_minor: 5,
            needs_review: true,
        })
        .unwrap();

        let owned_val = serde_json::to_value(&EventKind::ReceiptParsed {
            expense_id,
            receipt_id,
            merchant,
            items,
            tax_minor: 10,
            tip_minor: 20,
            discount_minor: 5,
            needs_review: true,
        })
        .unwrap();

        assert_eq!(ref_val, owned_val);
    }
}
