use std::collections::{HashMap, HashSet};

use jgexpenses_domain::{CommandResult, Problem, SyncRequest, SyncRequestRef, SyncResponse};
use uuid::Uuid;

use crate::{FailedCommand, GroupSyncEngine, SyncError};

impl GroupSyncEngine {
    /// Returns a borrowed view of the pending sync request so FFI/WASM can serialize without cloning `outbox`.
    pub fn sync_request_ref(&self) -> SyncRequestRef<'_> {
        SyncRequestRef {
            group_id: self.committed.group_id,
            last_seq: self.committed.last_seq,
            commands: &self.outbox,
            fx_since: self.fx_table.latest_rate_date(self.committed.base_currency),
            limit: None,
            bank_links: &self.bank_links,
        }
    }

    pub fn build_sync_request(&self) -> SyncRequest {
        SyncRequest {
            group_id: self.committed.group_id,
            last_seq: self.committed.last_seq,
            commands: self.outbox.clone(),
            fx_since: self.fx_table.latest_rate_date(self.committed.base_currency),
            limit: None,
            bank_links: self.bank_links.clone(),
        }
    }

    fn reconcile_outbox(
        &mut self,
        acked_ids: &HashSet<Uuid>,
        mut rejections: HashMap<Uuid, (String, Option<Problem>)>,
    ) {
        let mut failed_ids = (!rejections.is_empty()).then(|| {
            self.failed
                .iter()
                .map(|fc| fc.event.event_id)
                .collect::<HashSet<Uuid>>()
        });
        let mut remaining_outbox = Vec::with_capacity(self.outbox.len());
        for cmd in std::mem::take(&mut self.outbox) {
            if acked_ids.contains(&cmd.event_id) {
                continue;
            }
            if let Some((reason, problem)) = rejections.remove(&cmd.event_id) {
                if let Some(seen_failed) = failed_ids.as_mut()
                    && seen_failed.insert(cmd.event_id)
                {
                    self.failed.push(FailedCommand {
                        event: cmd,
                        reason,
                        problem,
                    });
                }
                continue;
            }
            remaining_outbox.push(cmd);
        }
        self.outbox = remaining_outbox;
        self.bank_links
            .retain(|event_id, _| self.outbox.iter().any(|e| e.event_id == *event_id));
    }

    /// Applies a server sync response: folds committed events, drops acked outbox entries,
    /// moves rejected commands into `failed`, and updates locally cached daily FX rates.
    pub fn apply_sync_response(&mut self, response: SyncResponse) -> Result<(), SyncError> {
        if response.group_id != self.committed.group_id {
            return Err(SyncError::GroupMismatch {
                expected: self.committed.group_id,
                actual: response.group_id,
            });
        }

        if self.outbox.is_empty() && response.results.is_empty() {
            for event in response.events {
                self.committed.apply_owned(event);
            }
        } else {
            let mut acked_ids =
                HashSet::with_capacity(response.events.len() + response.results.len());
            for event in response.events {
                acked_ids.insert(event.event_id);
                self.committed.apply_owned(event);
            }

            let mut rejections = HashMap::new();
            for result in response.results {
                match result {
                    CommandResult::Accepted { event_id, .. } => {
                        acked_ids.insert(event_id);
                    }
                    CommandResult::Rejected {
                        event_id,
                        reason,
                        problem,
                    } => {
                        rejections.insert(event_id, (reason, problem));
                    }
                }
            }

            if !self.outbox.is_empty() {
                self.reconcile_outbox(&acked_ids, rejections);
            }
        }

        if response.new_seq > self.committed.last_seq {
            self.committed.last_seq = response.new_seq;
        }

        for rate in response.fx_rates {
            self.fx_table.upsert(rate);
        }

        Ok(())
    }
}
