//! The append-only event log of one group, and the membership rows that mirror it.

use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::{DateTime, Utc};
use jgexpenses_domain::{
    CommandResult, Currency, EventKind, GroupEvent, GroupState, Problem, parse_currency,
};
use sqlx::{Postgres, Row, Transaction, postgres::PgRow, types::Json};
use uuid::Uuid;

use crate::error::{ApiError, Reason};

type Tx<'c> = Transaction<'c, Postgres>;

pub(crate) fn parse_db_currency(raw: &str, context: &str) -> Result<Currency, ApiError> {
    parse_currency(raw.trim()).map_err(|e| ApiError::Internal(format!("{context}: {e}").into()))
}

/// Reads a `seq, event_id, actor_id, payload, created_at` row.
pub(crate) fn event_from_row(group_id: Uuid, row: &PgRow) -> Result<GroupEvent, sqlx::Error> {
    let Json(kind): Json<EventKind> = row.try_get("payload")?;
    Ok(GroupEvent {
        event_id: row.try_get("event_id")?,
        group_id,
        seq: Some(row.try_get("seq")?),
        actor_id: row.try_get("actor_id")?,
        created_at: row.try_get("created_at")?,
        kind,
    })
}

/// A group's log, locked against other writers until the transaction ends.
///
/// Every write leaves the rows, their sequence numbers and `groups.current_seq` in step,
/// so callers only have to commit.
pub(crate) struct GroupLog {
    group_id: Uuid,
    base_currency: Currency,
    head: i64,
}

impl GroupLog {
    pub async fn lock(tx: &mut Tx<'_>, group_id: Uuid) -> Result<Self, ApiError> {
        let row =
            sqlx::query("SELECT current_seq, base_currency FROM groups WHERE id = $1 FOR UPDATE")
                .bind(group_id)
                .fetch_optional(&mut **tx)
                .await?
                .ok_or_else(|| ApiError::NotFound(Problem::GroupNotFound.into()))?;
        let base_raw: String = row.try_get("base_currency")?;
        Ok(Self {
            group_id,
            base_currency: parse_db_currency(&base_raw, "invalid currency in db")?,
            head: row.try_get("current_seq")?,
        })
    }

    pub const fn group_id(&self) -> Uuid {
        self.group_id
    }

    pub const fn base_currency(&self) -> Currency {
        self.base_currency
    }

    /// Sequence number of the latest event.
    pub const fn head(&self) -> i64 {
        self.head
    }

    pub async fn is_member(&self, tx: &mut Tx<'_>, user_id: Uuid) -> Result<bool, ApiError> {
        Ok(sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2)",
        )
        .bind(self.group_id)
        .bind(user_id)
        .fetch_one(&mut **tx)
        .await?)
    }

    pub async fn require_member(&self, tx: &mut Tx<'_>, user_id: Uuid) -> Result<(), ApiError> {
        if self.is_member(tx, user_id).await? {
            Ok(())
        } else {
            Err(ApiError::Forbidden(Problem::NotAMember.into()))
        }
    }

    /// Folds the whole log. Cost grows with the group's history.
    pub async fn state(&self, tx: &mut Tx<'_>) -> Result<GroupState, ApiError> {
        let rows = sqlx::query(
            "SELECT seq, event_id, actor_id, payload, created_at
             FROM group_events
             WHERE group_id = $1
             ORDER BY seq ASC",
        )
        .bind(self.group_id)
        .fetch_all(&mut **tx)
        .await?;
        Ok(self.fold(&rows)?)
    }

    /// Folds the whole log if anyone who left is not back in `members`, or returns `None`
    /// without loading it.
    async fn state_if_anyone_left(
        &self,
        tx: &mut Tx<'_>,
        members: &HashSet<Uuid>,
    ) -> Result<Option<GroupState>, ApiError> {
        let members: Vec<Uuid> = members.iter().copied().collect();
        let rows = sqlx::query(
            "SELECT seq, event_id, actor_id, payload, created_at
             FROM group_events
             WHERE group_id = $1
               AND EXISTS (
                   SELECT 1 FROM group_events
                   WHERE group_id = $1 AND kind = 'member_left'
                     AND (payload->>'user_id')::uuid <> ALL($2)
               )
             ORDER BY seq ASC",
        )
        .bind(self.group_id)
        .bind(&members)
        .fetch_all(&mut **tx)
        .await?;
        if rows.is_empty() {
            return Ok(None);
        }
        Ok(Some(self.fold(&rows)?))
    }

    fn fold(&self, rows: &[PgRow]) -> Result<GroupState, sqlx::Error> {
        let mut state = GroupState::new(self.group_id, self.base_currency);
        for row in rows {
            state.apply_owned(event_from_row(self.group_id, row)?);
        }
        Ok(state)
    }

    /// Adds a member, returning `false` if they already belong to the group.
    pub async fn add_member(
        &mut self,
        tx: &mut Tx<'_>,
        actor_id: Uuid,
        user_id: Uuid,
        role: &str,
    ) -> Result<bool, ApiError> {
        let inserted = sqlx::query(
            "INSERT INTO group_members (group_id, user_id, role)
             VALUES ($1, $2, $3)
             ON CONFLICT (group_id, user_id) DO NOTHING",
        )
        .bind(self.group_id)
        .bind(user_id)
        .bind(role)
        .execute(&mut **tx)
        .await?
        .rows_affected();
        if inserted == 0 {
            return Ok(false);
        }
        self.append(tx, actor_id, EventKind::MemberJoined { user_id })
            .await?;
        Ok(true)
    }

    /// Removes a member, returning `false` if that emptied the group and so deleted it.
    /// The caller checks that their balance is settled.
    pub async fn remove_member(
        &mut self,
        tx: &mut Tx<'_>,
        actor_id: Uuid,
        user_id: Uuid,
    ) -> Result<bool, ApiError> {
        sqlx::query("DELETE FROM group_members WHERE group_id = $1 AND user_id = $2")
            .bind(self.group_id)
            .bind(user_id)
            .execute(&mut **tx)
            .await?;
        let deleted = sqlx::query(
            "DELETE FROM groups
             WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM group_members WHERE group_id = $1)",
        )
        .bind(self.group_id)
        .execute(&mut **tx)
        .await?
        .rows_affected();
        if deleted > 0 {
            return Ok(false);
        }
        sqlx::query(
            "UPDATE scheduled_settlements
             SET status = 'paused', updated_at = NOW()
             WHERE group_id = $1 AND status = 'active' AND (from_user = $2 OR to_user = $2)",
        )
        .bind(self.group_id)
        .bind(user_id)
        .execute(&mut **tx)
        .await?;
        sqlx::query(
            "UPDATE recurring_expenses
             SET status = 'paused', updated_at = NOW()
             WHERE group_id = $1 AND status = 'active'
               AND (paid_by = $2 OR $2 = ANY(participants))",
        )
        .bind(self.group_id)
        .bind(user_id)
        .execute(&mut **tx)
        .await?;
        self.append(tx, actor_id, EventKind::MemberLeft { user_id })
            .await?;
        Ok(true)
    }

    /// Appends one server-authored event without validating it.
    pub async fn append(
        &mut self,
        tx: &mut Tx<'_>,
        actor_id: Uuid,
        kind: EventKind,
    ) -> Result<(), ApiError> {
        let event = GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: self.group_id,
            seq: None,
            actor_id,
            created_at: Utc::now(),
            kind,
        };
        self.insert(tx, &[event]).await
    }

    /// Appends a batch of events idempotently, skipping any `event_id` already in the log.
    pub async fn append_idempotent_batch(
        &mut self,
        tx: &mut Tx<'_>,
        events: &[GroupEvent],
    ) -> Result<usize, ApiError> {
        if events.is_empty() {
            return Ok(0);
        }
        let known = Self::known_events(tx, events).await?;
        let fresh: Vec<GroupEvent> = events
            .iter()
            .filter(|e| !known.contains_key(&e.event_id))
            .cloned()
            .collect();
        let count = fresh.len();
        self.insert(tx, &fresh).await?;
        Ok(count)
    }

    /// Validates each client command and appends the accepted ones. Resubmitting a command
    /// that is already in the log accepts it again at its original sequence number.
    ///
    /// `bank_links` names the actor's bank transaction that a new expense splits. The row is
    /// spent with the expense, so a row split twice (say, on two offline devices) is rejected.
    pub async fn submit(
        &mut self,
        tx: &mut Tx<'_>,
        actor_id: Uuid,
        commands: Vec<GroupEvent>,
        bank_links: &BTreeMap<Uuid, Uuid>,
    ) -> Result<Vec<CommandResult>, ApiError> {
        let members: HashSet<Uuid> =
            sqlx::query_scalar("SELECT user_id FROM group_members WHERE group_id = $1")
                .bind(self.group_id)
                .fetch_all(&mut **tx)
                .await?
                .into_iter()
                .collect();
        if !members.contains(&actor_id) {
            return Err(ApiError::Forbidden(Problem::NotAMember.into()));
        }

        let mut known = Self::known_events(tx, &commands).await?;
        // Only edits to existing expenses and settlements can disturb the settled balance of someone
        // who left, so only they pay for folding the log, and only if someone has left.
        let mut state = if commands.iter().any(|c| rewrites_balances(&c.kind)) {
            self.state_if_anyone_left(tx, &members).await?
        } else {
            None
        };

        let mut results = Vec::with_capacity(commands.len());
        let mut accepted = Vec::with_capacity(commands.len());
        let mut seq = self.head;
        for cmd in commands {
            let event_id = cmd.event_id;
            let mut verdict = self.check(&cmd, actor_id, &members, &known, state.as_ref());
            if let (Ok(None), Some(&bank_tx_id), EventKind::ExpenseCreated { expense_id, .. }) =
                (&verdict, bank_links.get(&event_id), &cmd.kind)
                && !spend_bank_transaction(tx, actor_id, bank_tx_id, *expense_id).await?
            {
                verdict = Err(Problem::BankTransactionUsed.into());
            }
            match verdict {
                Ok(Some(seq)) => results.push(CommandResult::Accepted { event_id, seq }),
                Ok(None) => {
                    if let Some(state) = &mut state {
                        state.apply(&cmd);
                    }
                    seq += 1;
                    known.insert(event_id, (self.group_id, seq));
                    accepted.push(cmd);
                    results.push(CommandResult::Accepted { event_id, seq });
                }
                Err(why) => {
                    let (reason, problem) = why.into_parts();
                    results.push(CommandResult::Rejected {
                        event_id,
                        reason,
                        problem,
                    });
                }
            }
        }
        self.insert(tx, &accepted).await?;
        Ok(results)
    }

    /// Returns the existing sequence number of a repeated command, `None` for a valid new
    /// one, or the reason to reject it.
    fn check(
        &self,
        cmd: &GroupEvent,
        actor_id: Uuid,
        members: &HashSet<Uuid>,
        known: &HashMap<Uuid, (Uuid, i64)>,
        state: Option<&GroupState>,
    ) -> Result<Option<i64>, Reason> {
        if cmd.group_id != self.group_id {
            return Err("event group_id mismatch".into());
        }
        match known.get(&cmd.event_id) {
            Some(&(group_id, seq)) if group_id == self.group_id => return Ok(Some(seq)),
            Some(_) => return Err("event_id already exists in another group".into()),
            None => {}
        }
        cmd.validate(actor_id, self.base_currency, members)
            .map_err(|e| Reason::from(&e))?;

        if let Some(state) = state
            && rewrites_balances(&cmd.kind)
        {
            let before = state.net_balances();
            let mut next = state.clone();
            next.apply(cmd);
            let reopens = next.net_balances().into_iter().any(|(user_id, balance)| {
                !members.contains(&user_id)
                    && balance != 0
                    && before.get(&user_id).copied().unwrap_or(0) != balance
            });
            if reopens {
                return Err(Problem::FormerMemberBalance.into());
            }
        }
        Ok(None)
    }

    async fn known_events(
        tx: &mut Tx<'_>,
        commands: &[GroupEvent],
    ) -> Result<HashMap<Uuid, (Uuid, i64)>, ApiError> {
        let ids: Vec<Uuid> = commands.iter().map(|c| c.event_id).collect();
        let rows: Vec<(Uuid, Uuid, i64)> = sqlx::query_as(
            "SELECT event_id, group_id, seq FROM group_events WHERE event_id = ANY($1)",
        )
        .bind(&ids)
        .fetch_all(&mut **tx)
        .await?;
        Ok(rows
            .into_iter()
            .map(|(event_id, group_id, seq)| (event_id, (group_id, seq)))
            .collect())
    }

    async fn insert(&mut self, tx: &mut Tx<'_>, events: &[GroupEvent]) -> Result<(), ApiError> {
        if events.is_empty() {
            return Ok(());
        }
        let first = self.head + 1;
        let event_ids: Vec<Uuid> = events.iter().map(|e| e.event_id).collect();
        let actor_ids: Vec<Uuid> = events.iter().map(|e| e.actor_id).collect();
        let kinds: Vec<&str> = events.iter().map(|e| event_kind_tag(&e.kind)).collect();
        let payloads: Vec<Json<&EventKind>> = events.iter().map(|e| Json(&e.kind)).collect();
        let created_ats: Vec<DateTime<Utc>> = events.iter().map(|e| e.created_at).collect();
        self.head = sqlx::query_scalar(
            "WITH inserted AS (
                 INSERT INTO group_events
                     (group_id, seq, event_id, actor_id, kind, payload, created_at)
                 SELECT $1, $2 + t.ord - 1, t.event_id, t.actor_id, t.kind, t.payload, t.created_at
                 FROM UNNEST($3::uuid[], $4::uuid[], $5::text[], $6::jsonb[], $7::timestamptz[])
                   WITH ORDINALITY AS t(event_id, actor_id, kind, payload, created_at, ord)
                 RETURNING seq
             )
             UPDATE groups SET current_seq = (SELECT MAX(seq) FROM inserted)
             WHERE id = $1
             RETURNING current_seq",
        )
        .bind(self.group_id)
        .bind(first)
        .bind(&event_ids)
        .bind(&actor_ids)
        .bind(&kinds)
        .bind(&payloads)
        .bind(&created_ats)
        .fetch_one(&mut **tx)
        .await?;
        Ok(())
    }
}

/// Marks an inbox row as split into `expense_id`, returning `false` if it is not there to spend.
async fn spend_bank_transaction(
    tx: &mut Tx<'_>,
    owner_id: Uuid,
    bank_tx_id: Uuid,
    expense_id: Uuid,
) -> Result<bool, ApiError> {
    let spent = sqlx::query(
        "UPDATE bank_transactions
         SET status = 'promoted', promoted_expense_id = $3
         WHERE id = $1 AND user_id = $2
           AND status = 'booked' AND promoted_expense_id IS NULL",
    )
    .bind(bank_tx_id)
    .bind(owner_id)
    .bind(expense_id)
    .execute(&mut **tx)
    .await?
    .rows_affected();
    Ok(spent > 0)
}

/// Whether an event can change balances that earlier events already settled.
const fn rewrites_balances(kind: &EventKind) -> bool {
    match kind {
        EventKind::ExpenseDeleted { .. }
        | EventKind::SettlementPatched { .. }
        | EventKind::SettlementDeleted { .. } => true,
        EventKind::ExpensePatched { patch, .. } => {
            patch.paid_by.is_some() || patch.financial.is_some()
        }
        EventKind::ExpenseCreated { .. }
        | EventKind::SettlementRecorded { .. }
        | EventKind::ReceiptParsed { .. }
        | EventKind::MemberJoined { .. }
        | EventKind::MemberLeft { .. } => false,
    }
}

const fn event_kind_tag(kind: &EventKind) -> &'static str {
    match kind {
        EventKind::ExpenseCreated { .. } => "expense_created",
        EventKind::ExpensePatched { .. } => "expense_patched",
        EventKind::ExpenseDeleted { .. } => "expense_deleted",
        EventKind::SettlementRecorded { .. } => "settlement_recorded",
        EventKind::SettlementPatched { .. } => "settlement_patched",
        EventKind::SettlementDeleted { .. } => "settlement_deleted",
        EventKind::ReceiptParsed { .. } => "receipt_parsed",
        EventKind::MemberJoined { .. } => "member_joined",
        EventKind::MemberLeft { .. } => "member_left",
    }
}
