use std::collections::{HashMap, HashSet};
use std::sync::{Arc, RwLock};

use chrono::{DateTime, Duration, NaiveDate, Utc};
use jgexpenses_domain::{Currency, Decimal, FxRate, GroupEvent};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{error::ApiError, pg_store::PgLedgerStore};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, utoipa::ToSchema)]
pub struct MemberSummary {
    pub user_id: Uuid,
    pub display_name: String,
    pub email: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, utoipa::ToSchema)]
pub struct GroupSummary {
    pub group_id: Uuid,
    pub name: String,
    #[schema(value_type = String, example = "GBP")]
    pub base_currency: Currency,
    pub current_seq: i64,
    pub members: Vec<MemberSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, utoipa::ToSchema)]
pub struct GroupInvite {
    pub code: String,
    pub group_id: Uuid,
    pub expires_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, utoipa::ToSchema)]
pub struct BankInboxItem {
    pub id: Uuid,
    pub iso_date: DateTime<Utc>,
    pub merchant: String,
    pub bank: String,
    pub amount_minor: i64,
    #[schema(value_type = String, example = "GBP")]
    pub currency: Currency,
}

#[derive(Debug, Clone)]
pub struct GroupRecord {
    pub id: Uuid,
    pub name: String,
    pub base_currency: Currency,
    pub members: Vec<MemberSummary>,
    pub member_ids: HashSet<Uuid>,
    pub events: Vec<GroupEvent>,
}

#[derive(Debug, Clone)]
struct MemoryBankTx {
    item: BankInboxItem,
    owner_id: Uuid,
    status: String,
    promoted_expense_id: Option<Uuid>,
}

#[derive(Debug, Clone)]
struct MemoryInvite {
    group_id: Uuid,
    expires_at: DateTime<Utc>,
    max_uses: Option<i32>,
    use_count: i32,
}

/// Unified persistence boundary supporting durable PostgreSQL in production/Docker
/// and a fast in-memory store for zero-DB local runs and unit tests.
#[derive(Clone)]
pub enum LedgerStore {
    Memory(Arc<MemoryEventStore>),
    Postgres(PgLedgerStore),
}

impl LedgerStore {
    pub async fn list_groups(&self, actor_id: Uuid) -> Result<Vec<GroupSummary>, ApiError> {
        match self {
            Self::Memory(mem) => mem.list_groups(actor_id),
            Self::Postgres(pg) => pg.list_groups(actor_id).await,
        }
    }

    pub async fn create_group(
        &self,
        group_id: Uuid,
        name: String,
        base_currency: Currency,
        creator_id: Uuid,
        member_ids: Vec<Uuid>,
    ) -> Result<GroupSummary, ApiError> {
        match self {
            Self::Memory(mem) => {
                mem.create_group(group_id, name, base_currency, creator_id, member_ids)
            }
            Self::Postgres(pg) => {
                pg.create_group(group_id, name, base_currency, creator_id, member_ids)
                    .await
            }
        }
    }

    pub async fn sync_group(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
        last_seq: i64,
        commands: Vec<GroupEvent>,
    ) -> Result<(i64, Vec<GroupEvent>, Vec<FxRate>), ApiError> {
        match self {
            Self::Memory(mem) => mem.sync_group(group_id, actor_id, last_seq, commands),
            Self::Postgres(pg) => pg.sync_group(group_id, actor_id, last_seq, commands).await,
        }
    }

    pub async fn list_bank_inbox(&self, actor_id: Uuid) -> Result<Vec<BankInboxItem>, ApiError> {
        match self {
            Self::Memory(mem) => mem.list_bank_inbox(actor_id),
            Self::Postgres(pg) => pg.list_bank_inbox(actor_id).await,
        }
    }

    pub async fn dismiss_bank_transaction(
        &self,
        actor_id: Uuid,
        tx_id: Uuid,
    ) -> Result<(), ApiError> {
        match self {
            Self::Memory(mem) => mem.dismiss_bank_transaction(actor_id, tx_id),
            Self::Postgres(pg) => pg.dismiss_bank_transaction(actor_id, tx_id).await,
        }
    }

    pub async fn promote_bank_transaction(
        &self,
        actor_id: Uuid,
        tx_id: Uuid,
        expense_id: Uuid,
    ) -> Result<(), ApiError> {
        match self {
            Self::Memory(mem) => mem.promote_bank_transaction(actor_id, tx_id, expense_id),
            Self::Postgres(pg) => {
                pg.promote_bank_transaction(actor_id, tx_id, expense_id)
                    .await
            }
        }
    }

    pub async fn get_user_by_id(&self, user_id: Uuid) -> Result<Option<MemberSummary>, ApiError> {
        match self {
            Self::Memory(mem) => mem.get_user_by_id(user_id),
            Self::Postgres(pg) => pg.get_user_by_id(user_id).await,
        }
    }

    pub async fn list_dev_users(&self) -> Result<Vec<MemberSummary>, ApiError> {
        match self {
            Self::Memory(mem) => mem.list_dev_users(),
            Self::Postgres(pg) => pg.list_dev_users().await,
        }
    }

    pub async fn upsert_oidc_user(
        &self,
        oidc_subject: &str,
        display_name: &str,
        email: &str,
    ) -> Result<MemberSummary, ApiError> {
        match self {
            Self::Memory(mem) => mem.upsert_oidc_user(oidc_subject, display_name, email),
            Self::Postgres(pg) => pg.upsert_oidc_user(oidc_subject, display_name, email).await,
        }
    }

    pub async fn add_member_by_email(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
        email: &str,
    ) -> Result<GroupSummary, ApiError> {
        match self {
            Self::Memory(mem) => mem.add_member_by_email(group_id, actor_id, email),
            Self::Postgres(pg) => pg.add_member_by_email(group_id, actor_id, email).await,
        }
    }

    pub async fn create_invite(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
        expires_in_hours: i64,
    ) -> Result<GroupInvite, ApiError> {
        match self {
            Self::Memory(mem) => mem.create_invite(group_id, actor_id, expires_in_hours),
            Self::Postgres(pg) => pg.create_invite(group_id, actor_id, expires_in_hours).await,
        }
    }

    pub async fn join_by_invite(
        &self,
        code: &str,
        actor_id: Uuid,
    ) -> Result<GroupSummary, ApiError> {
        match self {
            Self::Memory(mem) => mem.join_by_invite(code, actor_id),
            Self::Postgres(pg) => pg.join_by_invite(code, actor_id).await,
        }
    }
}

/// Dev fixture IDs shared between `backend` and `apps/web` for immediate zero-config local sync.
pub mod dev_seed {
    use chrono::{DateTime, Utc};
    use jgexpenses_domain::Currency;
    use uuid::Uuid;

    use super::{BankInboxItem, MemberSummary};

    pub const USER_JOSHUA: &str = "0193b8a0-0000-7000-8000-000000000010";
    pub const USER_NICHOLAS: &str = "0193b8a0-0000-7000-8000-000000000020";
    pub const USER_MEGAN: &str = "0193b8a0-0000-7000-8000-000000000030";
    pub const USER_ROWAN: &str = "0193b8a0-0000-7000-8000-000000000040";
    pub const USER_DOM: &str = "0193b8a0-0000-7000-8000-000000000050";
    pub const USER_SPLODGE: &str = "0193b8a0-0000-7000-8000-000000000060";

    pub const GROUP_TWINS: &str = "0193b8a0-0000-7000-8000-000000000001";
    pub const GROUP_MEGAN_JOSH: &str = "0193b8a0-0000-7000-8000-000000000002";
    pub const GROUP_COAKHEADS: &str = "0193b8a0-0000-7000-8000-000000000003";

    pub const BANK_TX_1: &str = "0193b8a0-0000-7000-8000-00000000b001";
    pub const BANK_TX_2: &str = "0193b8a0-0000-7000-8000-00000000b002";
    pub const BANK_TX_3: &str = "0193b8a0-0000-7000-8000-00000000b003";

    fn parse_uuid(raw: &str) -> Uuid {
        Uuid::parse_str(raw).unwrap_or_else(|_| Uuid::nil())
    }

    pub fn users() -> Vec<MemberSummary> {
        vec![
            MemberSummary {
                user_id: parse_uuid(USER_JOSHUA),
                display_name: "Joshua Gawley".into(),
                email: "self@joshuagawley.com".into(),
            },
            MemberSummary {
                user_id: parse_uuid(USER_NICHOLAS),
                display_name: "Nicholas Gawley".into(),
                email: "nicholas@example.com".into(),
            },
            MemberSummary {
                user_id: parse_uuid(USER_MEGAN),
                display_name: "Megan S".into(),
                email: "megan@example.com".into(),
            },
            MemberSummary {
                user_id: parse_uuid(USER_ROWAN),
                display_name: "Rowan Browning".into(),
                email: "rowan@example.com".into(),
            },
            MemberSummary {
                user_id: parse_uuid(USER_DOM),
                display_name: "Dom K".into(),
                email: "dom@example.com".into(),
            },
            MemberSummary {
                user_id: parse_uuid(USER_SPLODGE),
                display_name: "Splodge".into(),
                email: "splodge@example.com".into(),
            },
        ]
    }

    pub fn groups() -> Vec<(Uuid, &'static str, Currency, Vec<&'static str>)> {
        vec![
            (
                parse_uuid(GROUP_TWINS),
                "Twins",
                Currency::GBP,
                vec![USER_JOSHUA, USER_NICHOLAS],
            ),
            (
                parse_uuid(GROUP_MEGAN_JOSH),
                "Megan & Josh",
                Currency::GBP,
                vec![USER_JOSHUA, USER_MEGAN],
            ),
            (
                parse_uuid(GROUP_COAKHEADS),
                "Coakheads",
                Currency::GBP,
                vec![USER_JOSHUA, USER_ROWAN, USER_DOM, USER_SPLODGE],
            ),
        ]
    }

    pub fn bank_inbox() -> Vec<(Uuid, BankInboxItem)> {
        let owner = parse_uuid(USER_JOSHUA);
        let dt = |iso: &str| {
            DateTime::parse_from_rfc3339(iso).map_or_else(|_| Utc::now(), |d| d.with_timezone(&Utc))
        };
        vec![
            (
                owner,
                BankInboxItem {
                    id: parse_uuid(BANK_TX_1),
                    iso_date: dt("2026-12-14T11:30:00Z"),
                    merchant: "Sainsbury's Local".into(),
                    bank: "Monzo".into(),
                    amount_minor: 1640,
                    currency: Currency::GBP,
                },
            ),
            (
                owner,
                BankInboxItem {
                    id: parse_uuid(BANK_TX_2),
                    iso_date: dt("2026-12-13T09:15:00Z"),
                    merchant: "TfL Travel Charge".into(),
                    bank: "Monzo".into(),
                    amount_minor: 560,
                    currency: Currency::GBP,
                },
            ),
            (
                owner,
                BankInboxItem {
                    id: parse_uuid(BANK_TX_3),
                    iso_date: dt("2026-12-11T19:45:00Z"),
                    merchant: "Dishoom King's Cross".into(),
                    bank: "Monzo".into(),
                    amount_minor: 6850,
                    currency: Currency::GBP,
                },
            ),
        ]
    }
}

/// In-memory group event log store used for fast tests and zero-DB local smoke runs.
#[derive(Debug, Default)]
pub struct MemoryEventStore {
    groups: RwLock<HashMap<Uuid, GroupRecord>>,
    group_order: RwLock<Vec<Uuid>>,
    users: RwLock<HashMap<Uuid, MemberSummary>>,
    user_order: RwLock<Vec<Uuid>>,
    oidc_subjects: RwLock<HashMap<String, Uuid>>,
    invites: RwLock<HashMap<String, MemoryInvite>>,
    fx_rates: RwLock<Vec<FxRate>>,
    bank_inbox: RwLock<Vec<MemoryBankTx>>,
}

impl MemoryEventStore {
    pub fn with_default_uk_fx() -> Self {
        let store = Self::default();
        let today = NaiveDate::from_ymd_opt(2026, 12, 11).unwrap_or(NaiveDate::MIN);
        if let Ok(mut rates) = store.fx_rates.write() {
            rates.push(FxRate {
                rate_date: today,
                from: Currency::EUR,
                to: Currency::GBP,
                rate: Decimal::new(855, 3),
            });
            rates.push(FxRate {
                rate_date: today,
                from: Currency::USD,
                to: Currency::GBP,
                rate: Decimal::new(785, 3),
            });
        }

        let seed_users = dev_seed::users();
        let mut user_map = HashMap::new();
        let mut user_ids = Vec::new();
        for user in seed_users {
            user_ids.push(user.user_id);
            user_map.insert(user.user_id, user);
        }

        if let (
            Ok(mut users_lock),
            Ok(mut user_order_lock),
            Ok(mut groups_lock),
            Ok(mut order_lock),
        ) = (
            store.users.write(),
            store.user_order.write(),
            store.groups.write(),
            store.group_order.write(),
        ) {
            (*users_lock).clone_from(&user_map);
            *user_order_lock = user_ids;
            for (group_id, name, base_currency, member_raws) in dev_seed::groups() {
                let mut members = Vec::new();
                let mut member_ids = HashSet::new();
                for raw in member_raws {
                    if let Ok(uid) = Uuid::parse_str(raw) {
                        member_ids.insert(uid);
                        if let Some(profile) = user_map.get(&uid) {
                            members.push(profile.clone());
                        }
                    }
                }
                order_lock.push(group_id);
                groups_lock.insert(
                    group_id,
                    GroupRecord {
                        id: group_id,
                        name: name.into(),
                        base_currency,
                        members,
                        member_ids,
                        events: Vec::new(),
                    },
                );
            }
        }

        if let Ok(mut inbox_lock) = store.bank_inbox.write() {
            for (owner_id, item) in dev_seed::bank_inbox() {
                inbox_lock.push(MemoryBankTx {
                    item,
                    owner_id,
                    status: "booked".into(),
                    promoted_expense_id: None,
                });
            }
        }

        store
    }

    pub fn list_groups(&self, actor_id: Uuid) -> Result<Vec<GroupSummary>, ApiError> {
        let groups = self
            .groups
            .read()
            .map_err(|_| ApiError::Internal("store lock poisoned".into()))?;
        let order = self
            .group_order
            .read()
            .map_err(|_| ApiError::Internal("store lock poisoned".into()))?;

        let mut out = Vec::new();
        for id in order.iter() {
            if let Some(group) = groups.get(id)
                && group.member_ids.contains(&actor_id)
            {
                let current_seq = i64::try_from(group.events.len())
                    .map_err(|_| ApiError::Internal("sequence overflow".into()))?;
                out.push(GroupSummary {
                    group_id: group.id,
                    name: group.name.clone(),
                    base_currency: group.base_currency,
                    current_seq,
                    members: group.members.clone(),
                });
            }
        }
        Ok(out)
    }

    pub fn create_group(
        &self,
        group_id: Uuid,
        name: String,
        base_currency: Currency,
        creator_id: Uuid,
        additional_members: Vec<Uuid>,
    ) -> Result<GroupSummary, ApiError> {
        let users = self
            .users
            .read()
            .map_err(|_| ApiError::Internal("store lock poisoned".into()))?;
        let mut groups = self
            .groups
            .write()
            .map_err(|_| ApiError::Internal("store lock poisoned".into()))?;
        let mut order = self
            .group_order
            .write()
            .map_err(|_| ApiError::Internal("store lock poisoned".into()))?;

        let mut member_ids = HashSet::new();
        let mut members = Vec::new();
        for uid in std::iter::once(creator_id).chain(additional_members) {
            if member_ids.insert(uid) {
                let profile = users.get(&uid).cloned().unwrap_or_else(|| MemberSummary {
                    user_id: uid,
                    display_name: format!("Member {}", &uid.to_string()[..8]),
                    email: format!("{uid}@local.jgexpenses"),
                });
                members.push(profile);
            }
        }

        let summary = GroupSummary {
            group_id,
            name: name.clone(),
            base_currency,
            current_seq: 0,
            members: members.clone(),
        };

        order.push(group_id);
        groups.insert(
            group_id,
            GroupRecord {
                id: group_id,
                name,
                base_currency,
                members,
                member_ids,
                events: Vec::new(),
            },
        );
        Ok(summary)
    }

    pub fn sync_group(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
        last_seq: i64,
        commands: Vec<GroupEvent>,
    ) -> Result<(i64, Vec<GroupEvent>, Vec<FxRate>), ApiError> {
        let mut groups = self
            .groups
            .write()
            .map_err(|_| ApiError::Internal("store lock poisoned".into()))?;
        let group = groups
            .get_mut(&group_id)
            .ok_or_else(|| ApiError::NotFound(format!("group {group_id} not found")))?;

        if !group.member_ids.contains(&actor_id) {
            return Err(ApiError::Forbidden("not a member of this group".into()));
        }

        for mut cmd in commands {
            if cmd.group_id != group_id {
                return Err(ApiError::BadRequest("event group_id mismatch".into()));
            }
            // Idempotent deduplication by client-generated UUIDv7 event_id.
            if group.events.iter().any(|e| e.event_id == cmd.event_id) {
                continue;
            }
            let next_seq = i64::try_from(group.events.len() + 1)
                .map_err(|_| ApiError::Internal("sequence overflow".into()))?;
            cmd.seq = Some(next_seq);
            cmd.actor_id = actor_id;
            group.events.push(cmd);
        }

        let new_seq = i64::try_from(group.events.len())
            .map_err(|_| ApiError::Internal("sequence overflow".into()))?;
        let delta: Vec<GroupEvent> = group
            .events
            .iter()
            .filter(|e| e.seq.unwrap_or(0) > last_seq)
            .cloned()
            .collect();

        let fx_rates = self
            .fx_rates
            .read()
            .map_err(|_| ApiError::Internal("fx lock poisoned".into()))?
            .clone();

        Ok((new_seq, delta, fx_rates))
    }

    pub fn list_bank_inbox(&self, actor_id: Uuid) -> Result<Vec<BankInboxItem>, ApiError> {
        let inbox = self
            .bank_inbox
            .read()
            .map_err(|_| ApiError::Internal("inbox lock poisoned".into()))?;
        let mut items: Vec<BankInboxItem> = inbox
            .iter()
            .filter(|tx| {
                tx.owner_id == actor_id && tx.status == "booked" && tx.promoted_expense_id.is_none()
            })
            .map(|tx| tx.item.clone())
            .collect();
        items.sort_by_key(|a| std::cmp::Reverse(a.iso_date));
        Ok(items)
    }

    pub fn dismiss_bank_transaction(&self, actor_id: Uuid, tx_id: Uuid) -> Result<(), ApiError> {
        let mut inbox = self
            .bank_inbox
            .write()
            .map_err(|_| ApiError::Internal("inbox lock poisoned".into()))?;
        let tx = inbox
            .iter_mut()
            .find(|tx| tx.item.id == tx_id && tx.owner_id == actor_id)
            .ok_or_else(|| ApiError::NotFound(format!("bank transaction {tx_id} not found")))?;
        tx.status = "dismissed".into();
        Ok(())
    }

    pub fn promote_bank_transaction(
        &self,
        actor_id: Uuid,
        tx_id: Uuid,
        expense_id: Uuid,
    ) -> Result<(), ApiError> {
        let mut inbox = self
            .bank_inbox
            .write()
            .map_err(|_| ApiError::Internal("inbox lock poisoned".into()))?;
        let tx = inbox
            .iter_mut()
            .find(|tx| tx.item.id == tx_id && tx.owner_id == actor_id)
            .ok_or_else(|| ApiError::NotFound(format!("bank transaction {tx_id} not found")))?;
        tx.status = "promoted".into();
        tx.promoted_expense_id = Some(expense_id);
        Ok(())
    }

    pub fn get_user_by_id(&self, user_id: Uuid) -> Result<Option<MemberSummary>, ApiError> {
        let users = self
            .users
            .read()
            .map_err(|_| ApiError::Internal("user lock poisoned".into()))?;
        Ok(users.get(&user_id).cloned())
    }

    pub fn list_dev_users(&self) -> Result<Vec<MemberSummary>, ApiError> {
        let users = self
            .users
            .read()
            .map_err(|_| ApiError::Internal("user lock poisoned".into()))?;
        let order = self
            .user_order
            .read()
            .map_err(|_| ApiError::Internal("user lock poisoned".into()))?;
        Ok(order
            .iter()
            .filter_map(|id| users.get(id).cloned())
            .collect())
    }

    pub fn upsert_oidc_user(
        &self,
        oidc_subject: &str,
        display_name: &str,
        email: &str,
    ) -> Result<MemberSummary, ApiError> {
        let mut subjects = self
            .oidc_subjects
            .write()
            .map_err(|_| ApiError::Internal("oidc subject lock poisoned".into()))?;
        let mut users = self
            .users
            .write()
            .map_err(|_| ApiError::Internal("user lock poisoned".into()))?;

        if let Some(existing_id) = subjects.get(oidc_subject).copied() {
            let summary = MemberSummary {
                user_id: existing_id,
                display_name: display_name.to_owned(),
                email: email.to_owned(),
            };
            users.insert(existing_id, summary.clone());
            return Ok(summary);
        }

        let user_id = Uuid::now_v7();
        let summary = MemberSummary {
            user_id,
            display_name: display_name.to_owned(),
            email: email.to_owned(),
        };
        subjects.insert(oidc_subject.to_owned(), user_id);
        users.insert(user_id, summary.clone());
        Ok(summary)
    }

    pub fn add_member_by_email(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
        email: &str,
    ) -> Result<GroupSummary, ApiError> {
        let target_user = {
            let users = self
                .users
                .read()
                .map_err(|_| ApiError::Internal("user lock poisoned".into()))?;
            let needle = email.trim();
            users
                .values()
                .find(|u| u.email.eq_ignore_ascii_case(needle))
                .cloned()
                .ok_or_else(|| {
                    ApiError::NotFound(
                        "No user found with that email — share an invite link instead.".into(),
                    )
                })?
        };

        let mut groups = self
            .groups
            .write()
            .map_err(|_| ApiError::Internal("store lock poisoned".into()))?;
        let group = groups
            .get_mut(&group_id)
            .ok_or_else(|| ApiError::NotFound(format!("group {group_id} not found")))?;
        if !group.member_ids.contains(&actor_id) {
            return Err(ApiError::Forbidden("not a member of this group".into()));
        }

        if group.member_ids.insert(target_user.user_id) {
            group.members.push(target_user);
        }
        let current_seq = i64::try_from(group.events.len())
            .map_err(|_| ApiError::Internal("sequence overflow".into()))?;
        Ok(GroupSummary {
            group_id: group.id,
            name: group.name.clone(),
            base_currency: group.base_currency,
            current_seq,
            members: group.members.clone(),
        })
    }

    pub fn create_invite(
        &self,
        group_id: Uuid,
        actor_id: Uuid,
        expires_in_hours: i64,
    ) -> Result<GroupInvite, ApiError> {
        {
            let groups = self
                .groups
                .read()
                .map_err(|_| ApiError::Internal("store lock poisoned".into()))?;
            let group = groups
                .get(&group_id)
                .ok_or_else(|| ApiError::NotFound(format!("group {group_id} not found")))?;
            if !group.member_ids.contains(&actor_id) {
                return Err(ApiError::Forbidden("not a member of this group".into()));
            }
        }

        let hours = expires_in_hours.clamp(1, 720);
        let expires_at = Utc::now() + Duration::hours(hours);
        let code = generate_invite_code();

        let mut invites = self
            .invites
            .write()
            .map_err(|_| ApiError::Internal("invite lock poisoned".into()))?;
        invites.insert(
            code.clone(),
            MemoryInvite {
                group_id,
                expires_at,
                max_uses: None,
                use_count: 0,
            },
        );
        Ok(GroupInvite {
            code,
            group_id,
            expires_at,
        })
    }

    pub fn join_by_invite(&self, code: &str, actor_id: Uuid) -> Result<GroupSummary, ApiError> {
        let group_id = {
            let mut invites = self
                .invites
                .write()
                .map_err(|_| ApiError::Internal("invite lock poisoned".into()))?;
            let invite = invites
                .get_mut(code.trim())
                .ok_or_else(|| ApiError::NotFound("Invite link not found.".into()))?;
            if invite.expires_at < Utc::now()
                || invite.max_uses.is_some_and(|m| invite.use_count >= m)
            {
                return Err(ApiError::BadRequest("Invite link has expired.".into()));
            }
            invite.use_count += 1;
            invite.group_id
        };

        let actor_profile = {
            let users = self
                .users
                .read()
                .map_err(|_| ApiError::Internal("user lock poisoned".into()))?;
            users
                .get(&actor_id)
                .cloned()
                .unwrap_or_else(|| MemberSummary {
                    user_id: actor_id,
                    display_name: format!("Member {}", &actor_id.to_string()[..8]),
                    email: format!("{actor_id}@local.jgexpenses"),
                })
        };

        let mut groups = self
            .groups
            .write()
            .map_err(|_| ApiError::Internal("store lock poisoned".into()))?;
        let group = groups
            .get_mut(&group_id)
            .ok_or_else(|| ApiError::NotFound(format!("group {group_id} not found")))?;
        if group.member_ids.insert(actor_id) {
            group.members.push(actor_profile);
        }
        let current_seq = i64::try_from(group.events.len())
            .map_err(|_| ApiError::Internal("sequence overflow".into()))?;
        Ok(GroupSummary {
            group_id: group.id,
            name: group.name.clone(),
            base_currency: group.base_currency,
            current_seq,
            members: group.members.clone(),
        })
    }
}

pub(crate) fn generate_invite_code() -> String {
    format!("jg-{}", Uuid::new_v4().simple())
}

#[cfg(test)]
mod tests {
    use super::generate_invite_code;

    #[test]
    fn generate_invite_code_uses_full_uuid_v4_entropy() {
        let first = generate_invite_code();
        let second = generate_invite_code();

        assert!(first.starts_with("jg-"));
        assert_eq!(first.len(), 35);
        assert!(second.starts_with("jg-"));
        assert_eq!(second.len(), 35);
        assert_ne!(first, second);
    }
}
