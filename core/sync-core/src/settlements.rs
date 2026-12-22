use chrono::{DateTime, Utc};
use jgexpenses_domain::{DomainError, EventKind, GroupEvent};
use uuid::Uuid;

use crate::{GroupSyncEngine, SyncError};

impl GroupSyncEngine {
    /// Enqueues a settlement payment into the offline outbox.
    pub fn record_settlement(
        &mut self,
        actor_id: Uuid,
        from_user: Uuid,
        to_user: Uuid,
        base_amount_minor: i64,
        now: DateTime<Utc>,
    ) -> Result<&GroupEvent, SyncError> {
        if base_amount_minor <= 0 {
            return Err(DomainError::NegativeAmount(base_amount_minor).into());
        }
        let event = GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: self.committed.group_id,
            seq: None,
            actor_id,
            created_at: now,
            kind: EventKind::SettlementRecorded {
                settlement_id: Uuid::now_v7(),
                from_user,
                to_user,
                base_amount_minor,
                note: None,
                scheduled_settlement_id: None,
            },
        };
        Ok(self.push_outbox_event(event))
    }

    /// Changes the amount of a recorded settlement.
    pub fn update_settlement(
        &mut self,
        actor_id: Uuid,
        settlement_id: Uuid,
        base_amount_minor: i64,
        now: DateTime<Utc>,
    ) -> Result<&GroupEvent, SyncError> {
        if base_amount_minor <= 0 {
            return Err(DomainError::InvalidSettlementAmount(base_amount_minor).into());
        }
        if self.effective_settlement_amount(settlement_id)? == base_amount_minor {
            return Err(DomainError::EmptyPatch.into());
        }
        Ok(self.push_settlement_change(
            actor_id,
            EventKind::SettlementPatched {
                settlement_id,
                base_amount_minor,
            },
            now,
        ))
    }

    /// Removes a recorded settlement, which restores the debt it cleared.
    pub fn delete_settlement(
        &mut self,
        actor_id: Uuid,
        settlement_id: Uuid,
        now: DateTime<Utc>,
    ) -> Result<&GroupEvent, SyncError> {
        self.effective_settlement_amount(settlement_id)?;
        Ok(self.push_settlement_change(
            actor_id,
            EventKind::SettlementDeleted { settlement_id },
            now,
        ))
    }

    fn effective_settlement_amount(&self, settlement_id: Uuid) -> Result<i64, SyncError> {
        self.effective_state_cow()
            .settlements
            .get(&settlement_id)
            .map(|s| s.amount_minor)
            .ok_or(SyncError::SettlementNotFound(settlement_id))
    }

    fn push_settlement_change(
        &mut self,
        actor_id: Uuid,
        kind: EventKind,
        now: DateTime<Utc>,
    ) -> &GroupEvent {
        self.push_outbox_event(GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: self.committed.group_id,
            seq: None,
            actor_id,
            created_at: now,
            kind,
        })
    }
}
