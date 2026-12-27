use chrono::{NaiveDate, Utc};
use jgexpenses_domain::{
    Currency, Decimal, EventKind, FxSnapshot, FxSource, GroupEvent, Money, SplitShare,
};
use uuid::Uuid;

pub(crate) fn test_expense(
    group_id: Uuid,
    actor_id: Uuid,
    paid_by: Uuid,
    base_currency: Currency,
    rate: Decimal,
    splits: Vec<SplitShare>,
) -> GroupEvent {
    GroupEvent {
        event_id: Uuid::now_v7(),
        group_id,
        seq: None,
        actor_id,
        created_at: Utc::now(),
        kind: EventKind::ExpenseCreated {
            recurring_expense_id: None,
            occurred_on: None,
            expense_id: Uuid::now_v7(),
            description: "Dinner".into(),
            paid_by,
            original_amount: Money::new(1000, Currency::GBP),
            fx_snapshot: FxSnapshot {
                rate_date: NaiveDate::from_ymd_opt(2026, 12, 16).unwrap_or_default(),
                rate,
                source: FxSource::DailyOfficial,
                base_currency,
                base_amount_minor: 1000,
            },
            splits,
        },
    }
}

pub(crate) fn group_event(group_id: Uuid, actor_id: Uuid, kind: EventKind) -> GroupEvent {
    GroupEvent {
        event_id: Uuid::now_v7(),
        group_id,
        seq: None,
        actor_id,
        created_at: Utc::now(),
        kind,
    }
}
