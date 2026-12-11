use std::collections::{HashMap, HashSet};
use std::sync::RwLock;

use chrono::NaiveDate;
use jgexpenses_domain::{Currency, Decimal, FxRate, GroupEvent};
use uuid::Uuid;

use crate::error::ApiError;

#[derive(Debug, Clone)]
pub struct GroupRecord {
    pub id: Uuid,
    pub name: String,
    pub base_currency: Currency,
    pub members: HashSet<Uuid>,
    pub events: Vec<GroupEvent>,
}

/// In-memory group event log store used for fast tests and zero-DB local smoke runs.
/// Replaced/backed by PostgreSQL `group_events` when `DATABASE_URL` is configured.
#[derive(Debug, Default)]
pub struct MemoryEventStore {
    groups: RwLock<HashMap<Uuid, GroupRecord>>,
    fx_rates: RwLock<Vec<FxRate>>,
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

        // Seed the local dev demo group matching `apps/web` so Sync works immediately in-memory.
        if let (Ok(group_id), Ok(alice), Ok(bob)) = (
            Uuid::parse_str("0193b8a0-0000-7000-8000-000000000001"),
            Uuid::parse_str("0193b8a0-0000-7000-8000-000000000010"),
            Uuid::parse_str("0193b8a0-0000-7000-8000-000000000020"),
        ) && let Ok(mut groups) = store.groups.write()
        {
            let mut members = HashSet::new();
            members.insert(alice);
            members.insert(bob);
            groups.insert(
                group_id,
                GroupRecord {
                    id: group_id,
                    name: "Flat 4B (Offline Demo)".into(),
                    base_currency: Currency::GBP,
                    members,
                    events: Vec::new(),
                },
            );
        }

        store
    }

    pub fn create_group(
        &self,
        group_id: Uuid,
        name: String,
        base_currency: Currency,
        creator_id: Uuid,
    ) -> Result<GroupRecord, ApiError> {
        let mut groups = self
            .groups
            .write()
            .map_err(|_| ApiError::Internal("store lock poisoned".into()))?;
        let mut members = HashSet::new();
        members.insert(creator_id);
        let record = GroupRecord {
            id: group_id,
            name,
            base_currency,
            members,
            events: Vec::new(),
        };
        groups.insert(group_id, record.clone());
        Ok(record)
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

        if !group.members.contains(&actor_id) {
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
}
