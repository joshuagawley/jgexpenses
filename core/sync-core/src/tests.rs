use std::collections::BTreeMap;

use chrono::{NaiveDate, Utc};
use jgexpenses_domain::{
    CommandResult, Currency, Decimal, DomainError, EventKind, ExpensePatch, FxRate, FxSnapshot,
    FxSource, GroupEvent, Money, ReceiptSplitInput, SplitShare, SyncResponse,
};
use uuid::Uuid;

use crate::{FailedCommand, GroupSyncEngine, SplitSpec, SyncError, WeightedShare};

fn sync_against_log(engine: &mut GroupSyncEngine, server_log: &mut Vec<GroupEvent>) {
    let req = engine.build_sync_request();
    let mut results = Vec::new();
    for mut cmd in req.commands {
        if let Some(existing) = server_log.iter().find(|e| e.event_id == cmd.event_id) {
            results.push(CommandResult::Accepted {
                event_id: cmd.event_id,
                seq: existing.seq.unwrap_or(0),
            });
        } else {
            let next_seq = i64::try_from(server_log.len() + 1).unwrap_or(0);
            cmd.seq = Some(next_seq);
            results.push(CommandResult::Accepted {
                event_id: cmd.event_id,
                seq: next_seq,
            });
            server_log.push(cmd);
        }
    }
    let delta: Vec<GroupEvent> = server_log
        .iter()
        .filter(|e| e.seq.unwrap_or(0) > req.last_seq)
        .cloned()
        .collect();
    let new_seq = i64::try_from(server_log.len()).unwrap_or(0);
    engine
        .apply_sync_response(SyncResponse {
            group_id: req.group_id,
            new_seq,
            events: delta,
            fx_rates: vec![],
            results,
            has_more: false,
        })
        .ok();
}

#[test]
fn two_offline_clients_converge_via_append_only_sync() {
    let group_id = Uuid::now_v7();
    let alice = Uuid::from_u128(1);
    let bob = Uuid::from_u128(2);
    let now = Utc::now();
    let date = NaiveDate::from_ymd_opt(2026, 12, 11).unwrap();

    let mut phone_a = GroupSyncEngine::new(group_id, Currency::GBP);
    let mut phone_b = GroupSyncEngine::new(group_id, Currency::GBP);

    let eur_rate = FxRate {
        rate_date: date,
        from: Currency::EUR,
        to: Currency::GBP,
        rate: Decimal::new(85, 2),
    };
    phone_a.upsert_fx_rate(eur_rate);
    phone_b.upsert_fx_rate(eur_rate);

    // Phone A logs an offline EUR coffee on the Eurostar.
    phone_a
        .record_equal_expense(
            alice,
            alice,
            "Eurostar coffee".into(),
            Money::new(1000, Currency::EUR),
            &[alice, bob],
            now,
        )
        .unwrap();
    assert_eq!(phone_a.pending_count(), 1);
    assert_eq!(phone_a.effective_state().expenses.len(), 1);

    // Phone B logs an offline GBP Tesco shop simultaneously.
    phone_b
        .record_equal_expense(
            bob,
            bob,
            "Tesco Express".into(),
            Money::new(2000, Currency::GBP),
            &[alice, bob],
            now,
        )
        .unwrap();

    let mut server_log: Vec<GroupEvent> = Vec::new();
    sync_against_log(&mut phone_a, &mut server_log);
    sync_against_log(&mut phone_b, &mut server_log);
    sync_against_log(&mut phone_a, &mut server_log);

    assert_eq!(phone_a.pending_count(), 0);
    assert_eq!(phone_b.pending_count(), 0);
    assert_eq!(phone_a.committed, phone_b.committed);
    assert_eq!(phone_a.committed.expenses.len(), 2);
    // Alice paid £8.50 (425 each), Bob paid £20.00 (1000 each) => Alice owes Bob £5.75 (575p)
    let debts = phone_a.committed.simplified_debts();
    assert_eq!(debts.len(), 1);
    assert_eq!(debts[0].from, alice);
    assert_eq!(debts[0].to, bob);
    assert_eq!(debts[0].amount_minor, 575);

    // Verify full engine snapshot serializes cleanly to JSON (including FxTable).
    let snap = serde_json::to_string(&phone_a).unwrap();
    let restored: GroupSyncEngine = serde_json::from_str(&snap).unwrap();
    assert_eq!(restored, phone_a);
}

#[test]
fn record_equal_expense_absorbs_odd_penny_into_payer_share() {
    let group_id = Uuid::now_v7();
    let alice = Uuid::from_u128(1);
    let bob = Uuid::from_u128(2);
    let now = Utc::now();

    let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
    engine
        .record_equal_expense(
            bob,
            bob,
            "Milk".into(),
            Money::new(175, Currency::GBP),
            &[alice, bob],
            now,
        )
        .unwrap();

    let balances = engine.effective_state().net_balances();
    // Bob paid £1.75, absorbs 88p share -> Bob is owed 87p, Alice owes 87p.
    assert_eq!(balances.get(&bob).copied(), Some(87));
    assert_eq!(balances.get(&alice).copied(), Some(-87));
}

#[test]
fn rejected_commands_move_to_failed_without_blocking_subsequent_syncs() {
    let group_id = Uuid::now_v7();
    let alice = Uuid::from_u128(1);
    let bob = Uuid::from_u128(2);
    let outsider = Uuid::from_u128(99);
    let now = Utc::now();

    let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
    let bad_ev_id = engine
        .record_equal_expense(
            alice,
            alice,
            "Ghost expense".into(),
            Money::new(1000, Currency::GBP),
            &[alice, outsider],
            now,
        )
        .unwrap()
        .event_id;
    let mut committed_good = engine
        .record_equal_expense(
            alice,
            alice,
            "Coffee".into(),
            Money::new(400, Currency::GBP),
            &[alice, bob],
            now,
        )
        .unwrap()
        .clone();
    let good_ev_id = committed_good.event_id;
    assert_eq!(engine.pending_count(), 2);

    committed_good.seq = Some(1);
    engine
        .apply_sync_response(SyncResponse {
            group_id,
            new_seq: 1,
            events: vec![committed_good],
            fx_rates: vec![],
            results: vec![
                CommandResult::Rejected {
                    event_id: bad_ev_id,
                    reason: format!("user {outsider} is not a member of this group"),
                    problem: None,
                },
                CommandResult::Accepted {
                    event_id: good_ev_id,
                    seq: 1,
                },
            ],
            has_more: false,
        })
        .unwrap();

    assert_eq!(engine.pending_count(), 0);
    assert_eq!(engine.failed_count(), 1);
    assert_eq!(engine.failed_commands()[0].event.event_id, bad_ev_id);
    assert_eq!(engine.effective_state().expenses.len(), 1);
    assert_eq!(engine.build_sync_request().commands.len(), 0);

    // Dismiss removes the failed entry cleanly.
    assert!(engine.dismiss_failed(bad_ev_id));
    assert!(!engine.dismiss_failed(bad_ev_id));
    assert_eq!(engine.failed_count(), 0);
}

#[test]
fn idempotent_accepted_result_clears_outbox_and_legacy_snapshot_deserializes() {
    let group_id = Uuid::now_v7();
    let alice = Uuid::from_u128(1);
    let bob = Uuid::from_u128(2);
    let now = Utc::now();

    let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
    let ev_id = engine
        .record_equal_expense(
            alice,
            alice,
            "Tea".into(),
            Money::new(300, Currency::GBP),
            &[alice, bob],
            now,
        )
        .unwrap()
        .event_id;

    // Simulate retry where delta events is empty because server already committed seq=1 <= last_seq.
    engine.committed.last_seq = 1;
    engine
        .apply_sync_response(SyncResponse {
            group_id,
            new_seq: 1,
            events: vec![],
            fx_rates: vec![],
            results: vec![CommandResult::Accepted {
                event_id: ev_id,
                seq: 1,
            }],
            has_more: false,
        })
        .unwrap();
    assert_eq!(engine.pending_count(), 0);

    // Legacy snapshot JSON without `"failed"` field must deserialize with empty failed list.
    let mut raw_val = serde_json::to_value(&engine).unwrap();
    raw_val.as_object_mut().unwrap().remove("failed");
    let legacy_json = serde_json::to_string(&raw_val).unwrap();
    let restored: GroupSyncEngine = serde_json::from_str(&legacy_json).unwrap();
    assert_eq!(restored.failed_count(), 0);
}

#[test]
fn sync_response_folds_membership_events_into_committed_and_effective_state() {
    use std::collections::BTreeSet;

    let group_id = Uuid::now_v7();
    let alice = Uuid::from_u128(1);
    let bob = Uuid::from_u128(2);
    let now = Utc::now();

    let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
    engine
        .apply_sync_response(SyncResponse {
            group_id,
            new_seq: 3,
            events: vec![
                GroupEvent {
                    event_id: Uuid::now_v7(),
                    group_id,
                    seq: Some(1),
                    actor_id: alice,
                    created_at: now,
                    kind: EventKind::MemberJoined { user_id: alice },
                },
                GroupEvent {
                    event_id: Uuid::now_v7(),
                    group_id,
                    seq: Some(2),
                    actor_id: alice,
                    created_at: now,
                    kind: EventKind::MemberJoined { user_id: bob },
                },
                GroupEvent {
                    event_id: Uuid::now_v7(),
                    group_id,
                    seq: Some(3),
                    actor_id: alice,
                    created_at: now,
                    kind: EventKind::MemberLeft { user_id: bob },
                },
            ],
            fx_rates: vec![],
            results: vec![],
            has_more: false,
        })
        .unwrap();

    assert_eq!(engine.committed.members, BTreeSet::from([alice]));
    assert_eq!(engine.effective_state().members, BTreeSet::from([alice]));
}

#[test]
fn build_sync_request_sets_fx_watermark_for_group_base_currency() {
    let group_id = Uuid::now_v7();
    let dec10 = NaiveDate::from_ymd_opt(2026, 12, 10).unwrap();
    let dec15 = NaiveDate::from_ymd_opt(2026, 12, 15).unwrap();

    let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
    assert_eq!(engine.build_sync_request().fx_since, None);

    engine.upsert_fx_rate(FxRate {
        rate_date: dec10,
        from: Currency::EUR,
        to: Currency::GBP,
        rate: Decimal::new(855, 3),
    });
    engine.upsert_fx_rate(FxRate {
        rate_date: dec15,
        from: Currency::USD,
        to: Currency::EUR,
        rate: Decimal::new(920, 3),
    });
    assert_eq!(engine.build_sync_request().fx_since, Some(dec10));
}

#[test]
fn paginated_sync_advances_last_seq_per_page_without_skipping_events() {
    let group_id = Uuid::now_v7();
    let alice = Uuid::from_u128(1);
    let bob = Uuid::from_u128(2);
    let now = Utc::now();
    let dec10 = NaiveDate::from_ymd_opt(2026, 12, 10).unwrap();

    let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
    let mut committed_local = engine
        .record_equal_expense(
            alice,
            alice,
            "Local coffee".into(),
            Money::new(400, Currency::GBP),
            &[alice, bob],
            now,
        )
        .unwrap()
        .clone();
    let local_ev_id = committed_local.event_id;

    let make_remote = |seq, desc: &str| GroupEvent {
        event_id: Uuid::now_v7(),
        group_id,
        seq: Some(seq),
        actor_id: bob,
        created_at: now,
        kind: EventKind::ExpenseCreated {
            recurring_expense_id: None,
            occurred_on: None,
            expense_id: Uuid::now_v7(),
            description: desc.into(),
            paid_by: bob,
            original_amount: Money::new(500, Currency::GBP),
            fx_snapshot: FxSnapshot {
                rate_date: dec10,
                rate: Decimal::ONE,
                source: FxSource::DailyOfficial,
                base_currency: Currency::GBP,
                base_amount_minor: 500,
            },
            splits: vec![SplitShare {
                user_id: bob,
                amount_minor: 500,
            }],
        },
    };

    // Page 1 returns seq 1..=2 while local_ev landed at seq 4.
    committed_local.seq = Some(4);
    engine
        .apply_sync_response(SyncResponse {
            group_id,
            new_seq: 2,
            events: vec![make_remote(1, "E1"), make_remote(2, "E2")],
            fx_rates: vec![],
            results: vec![CommandResult::Accepted {
                event_id: local_ev_id,
                seq: 4,
            }],
            has_more: true,
        })
        .unwrap();
    assert_eq!(engine.pending_count(), 0);
    assert_eq!(engine.committed.last_seq, 2);

    // Page 2 delivers seq 3..=4 and completes sync.
    engine
        .apply_sync_response(SyncResponse {
            group_id,
            new_seq: 4,
            events: vec![make_remote(3, "E3"), committed_local],
            fx_rates: vec![],
            results: vec![],
            has_more: false,
        })
        .unwrap();
    assert_eq!(engine.committed.last_seq, 4);
    assert_eq!(engine.committed.expenses.len(), 4);
}

fn unwrap_created(
    ev: &GroupEvent,
) -> Option<(Uuid, jgexpenses_domain::FxSnapshot, Vec<SplitShare>)> {
    match &ev.kind {
        EventKind::ExpenseCreated {
            expense_id,
            fx_snapshot,
            splits,
            ..
        } => Some((*expense_id, *fx_snapshot, splits.clone())),
        _ => None,
    }
}

#[test]
fn record_expense_supports_weighted_and_exact_splits() {
    let group_id = Uuid::now_v7();
    let alice = Uuid::from_u128(1);
    let bob = Uuid::from_u128(2);
    let now = Utc::now();

    let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
    let weighted_ev = engine
        .record_expense(
            alice,
            alice,
            "Dinner",
            Money::new(1000, Currency::GBP),
            SplitSpec::Weighted {
                weights: vec![
                    WeightedShare {
                        user_id: alice,
                        weight: 2,
                    },
                    WeightedShare {
                        user_id: bob,
                        weight: 1,
                    },
                ],
            },
            None,
            None,
            now,
        )
        .unwrap();
    let (_, _, weighted_splits) = unwrap_created(weighted_ev).unwrap();
    assert_eq!(
        weighted_splits,
        vec![
            SplitShare {
                user_id: alice,
                amount_minor: 667,
            },
            SplitShare {
                user_id: bob,
                amount_minor: 333,
            },
        ]
    );

    let exact_err = engine.record_expense(
        alice,
        alice,
        "Bad exact",
        Money::new(1000, Currency::GBP),
        SplitSpec::Exact {
            splits: vec![
                SplitShare {
                    user_id: alice,
                    amount_minor: 500,
                },
                SplitShare {
                    user_id: bob,
                    amount_minor: 400,
                },
            ],
        },
        None,
        None,
        now,
    );
    assert!(matches!(
        exact_err,
        Err(SyncError::Domain(DomainError::SplitSumMismatch {
            expected: 1000,
            actual: 900
        }))
    ));
}

#[test]
fn update_and_delete_expense_preserve_fx_on_split_only_edits() {
    let alice = Uuid::from_u128(1);
    let bob = Uuid::from_u128(2);
    let now = Utc::now();

    let mut engine = GroupSyncEngine::new(Uuid::now_v7(), Currency::GBP);
    engine.upsert_fx_rate(FxRate {
        rate_date: NaiveDate::from_ymd_opt(2026, 12, 10).unwrap(),
        from: Currency::EUR,
        to: Currency::GBP,
        rate: Decimal::new(855, 3),
    });
    assert_eq!(
        engine.fx_rates_for_base().get("EUR").map(String::as_str),
        Some("0.855")
    );

    let created = engine
        .record_expense(
            alice,
            alice,
            "Paris lunch",
            Money::new(1000, Currency::EUR),
            SplitSpec::Equal {
                participants: vec![alice, bob],
            },
            None,
            None,
            now,
        )
        .unwrap();
    let (expense_id, initial_fx, _) = unwrap_created(created).unwrap();

    engine.upsert_fx_rate(FxRate {
        rate_date: NaiveDate::from_ymd_opt(2026, 12, 12).unwrap(),
        from: Currency::EUR,
        to: Currency::GBP,
        rate: Decimal::new(900, 3),
    });

    let patch_ev = engine
        .update_expense(
            alice,
            expense_id,
            Some("Paris bistro".into()),
            None,
            None,
            Some(SplitSpec::Exact {
                splits: vec![
                    SplitShare {
                        user_id: alice,
                        amount_minor: 500,
                    },
                    SplitShare {
                        user_id: bob,
                        amount_minor: 355,
                    },
                ],
            }),
            None,
            None,
            now,
        )
        .unwrap();
    assert!(matches!(
        &patch_ev.kind,
        EventKind::ExpensePatched { patch, .. }
        if patch.description.as_deref() == Some("Paris bistro")
            && patch.financial.as_ref().map(|f| f.fx_snapshot) == Some(initial_fx)
    ));

    let noop = engine.update_expense(
        alice,
        expense_id,
        Some("Paris bistro".into()),
        None,
        None,
        None,
        None,
        None,
        now,
    );
    assert!(matches!(
        noop,
        Err(SyncError::Domain(DomainError::EmptyPatch))
    ));
}

#[test]
fn update_expense_ignores_the_order_of_unchanged_splits() {
    let (alice, bob) = (Uuid::from_u128(1), Uuid::from_u128(2));
    let now = Utc::now();
    let share = |user_id, amount_minor| SplitShare {
        user_id,
        amount_minor,
    };
    let mut engine = GroupSyncEngine::new(Uuid::now_v7(), Currency::GBP);
    let created = engine
        .record_expense(
            alice,
            alice,
            "Dinner",
            Money::new(1000, Currency::GBP),
            SplitSpec::Exact {
                splits: vec![share(alice, 300), share(bob, 700)],
            },
            None,
            None,
            now,
        )
        .unwrap();
    let (expense_id, _, _) = unwrap_created(created).unwrap();

    let renamed = engine
        .update_expense(
            alice,
            expense_id,
            Some("Supper".into()),
            None,
            None,
            Some(SplitSpec::Exact {
                splits: vec![share(bob, 700), share(alice, 300)],
            }),
            None,
            None,
            now,
        )
        .unwrap();
    assert!(matches!(
        &renamed.kind,
        EventKind::ExpensePatched { patch, .. } if patch.financial.is_none()
    ));
}

#[test]
fn update_expense_patches_occurred_on_only_when_it_changes() {
    let alice = Uuid::from_u128(1);
    let now = Utc::now();
    let mut engine = GroupSyncEngine::new(Uuid::now_v7(), Currency::GBP);
    let created = engine
        .record_expense(
            alice,
            alice,
            "Dinner",
            Money::new(1000, Currency::GBP),
            SplitSpec::Equal {
                participants: vec![alice],
            },
            None,
            None,
            now,
        )
        .unwrap();
    let (expense_id, _, _) = unwrap_created(created).unwrap();

    let same_day = engine.update_expense(
        alice,
        expense_id,
        None,
        None,
        None,
        None,
        Some(now.date_naive()),
        None,
        now,
    );
    assert!(matches!(
        same_day,
        Err(SyncError::Domain(DomainError::EmptyPatch))
    ));

    let june_5 = NaiveDate::from_ymd_opt(2026, 6, 5).unwrap();
    let redated = engine
        .update_expense(
            alice,
            expense_id,
            None,
            None,
            None,
            None,
            Some(june_5),
            None,
            now,
        )
        .unwrap();
    assert!(matches!(
        &redated.kind,
        EventKind::ExpensePatched { patch, .. }
        if patch.occurred_on == Some(june_5) && patch.financial.is_none()
    ));
    assert_eq!(
        engine.effective_state().expenses[&expense_id].occurred_on,
        june_5
    );
}

#[test]
fn single_expense_view_matches_effective_state_for_committed_and_offline_expenses() {
    let alice = Uuid::from_u128(1);
    let bob = Uuid::from_u128(2);
    let now = Utc::now();
    let mut engine = GroupSyncEngine::new(Uuid::now_v7(), Currency::GBP);
    let record = |engine: &mut GroupSyncEngine, name: &str| {
        let amount = Money::new(400, Currency::GBP);
        let event = engine
            .record_equal_expense(alice, alice, name.into(), amount, &[alice, bob], now)
            .unwrap()
            .clone();
        (event.kind.expense_id().unwrap(), event)
    };

    let (committed, event) = record(&mut engine, "Committed");
    engine.committed.apply(&event);
    engine.outbox.clear();
    let (offline, _) = record(&mut engine, "Offline");
    for (id, name) in [(committed, "Committed v2"), (offline, "Offline v2")] {
        let patch = ExpensePatch {
            description: Some(name.into()),
            ..ExpensePatch::default()
        };
        // Older than the expense, so the fold must flag a concurrent edit.
        let earlier = now - chrono::TimeDelta::minutes(5);
        engine.patch_expense(bob, id, patch, earlier);
    }
    let (deleted, _) = record(&mut engine, "Deleted");
    engine.delete_expense(alice, deleted, now).unwrap();

    let state = engine.effective_state();
    for id in [committed, offline] {
        let view = engine.resolve_effective_expense(id).unwrap();
        assert_eq!(&view, &state.expenses[&id]);
        assert!(view.concurrent_edit_flagged);
    }
    assert!(engine.resolve_effective_expense(deleted).is_none());
    assert!(engine.resolve_effective_expense(Uuid::now_v7()).is_none());
}

#[test]
fn delete_expense_marks_deleted_and_rejects_repeat_delete() {
    let group_id = Uuid::now_v7();
    let alice = Uuid::from_u128(1);
    let bob = Uuid::from_u128(2);
    let now = Utc::now();

    let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
    let created = engine
        .record_expense(
            alice,
            alice,
            "Coffee",
            Money::new(400, Currency::GBP),
            SplitSpec::Equal {
                participants: vec![alice, bob],
            },
            None,
            None,
            now,
        )
        .unwrap();
    let (expense_id, _, _) = unwrap_created(created).unwrap();

    engine.delete_expense(alice, expense_id, now).unwrap();
    assert!(
        engine
            .effective_state()
            .expenses
            .get(&expense_id)
            .unwrap()
            .deleted
    );
    assert!(matches!(
        engine.delete_expense(alice, expense_id, now),
        Err(SyncError::ExpenseNotFound(_))
    ));
}

#[test]
fn apply_receipt_split_records_receipt_and_updates_expense_splits() {
    let group_id = Uuid::now_v7();
    let alice = Uuid::from_u128(1);
    let bob = Uuid::from_u128(2);
    let now = Utc::now();

    let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
    let created = engine
        .record_expense(
            alice,
            alice,
            "Tesco",
            Money::new(1000, Currency::GBP),
            SplitSpec::Equal {
                participants: vec![alice, bob],
            },
            None,
            None,
            now,
        )
        .unwrap();
    let (expense_id, _, _) = unwrap_created(created).unwrap();
    let receipt_id = Uuid::now_v7();

    let events = engine
        .apply_receipt_split(
            alice,
            expense_id,
            receipt_id,
            Some("Tesco Express".into()),
            ReceiptSplitInput {
                items: vec![
                    jgexpenses_domain::LineItem {
                        name: "Milk".into(),
                        total_minor: 600,
                        assigned_to: vec![alice],
                    },
                    jgexpenses_domain::LineItem {
                        name: "Bread".into(),
                        total_minor: 400,
                        assigned_to: vec![bob],
                    },
                ],
                tax_minor: 0,
                tip_minor: 0,
                discount_minor: 100,
                paid_by: None,
            },
            now,
        )
        .unwrap();
    assert_eq!(events.len(), 2);

    let effective = engine.effective_state();
    let expense = effective.expenses.get(&expense_id).unwrap();
    assert_eq!(expense.original_amount.amount_minor, 900);
    assert_eq!(expense.fx_snapshot.base_amount_minor, 900);
    assert_eq!(
        expense.splits,
        vec![
            SplitShare {
                user_id: alice,
                amount_minor: 540,
            },
            SplitShare {
                user_id: bob,
                amount_minor: 360,
            },
        ]
    );
    let receipt = effective.receipts.get(&expense_id).unwrap();
    assert!(!receipt.needs_review);
    assert_eq!(receipt.discount_minor, 100);
}

#[test]
fn pending_item_ids_deduplicates_preserving_first_seen_order() {
    let group_id = Uuid::now_v7();
    let alice = Uuid::from_u128(1);
    let bob = Uuid::from_u128(2);
    let now = Utc::now();

    let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
    let first = engine
        .record_expense(
            alice,
            alice,
            "First",
            Money::new(1000, Currency::GBP),
            SplitSpec::Equal {
                participants: vec![alice, bob],
            },
            None,
            None,
            now,
        )
        .unwrap();
    let (first_id, _, _) = unwrap_created(first).unwrap();

    let second = engine
        .record_expense(
            alice,
            alice,
            "Second",
            Money::new(2000, Currency::GBP),
            SplitSpec::Equal {
                participants: vec![alice, bob],
            },
            None,
            None,
            now,
        )
        .unwrap();
    let (second_id, _, _) = unwrap_created(second).unwrap();

    engine
        .update_expense(
            alice,
            first_id,
            Some("First edited".into()),
            None,
            None,
            None,
            None,
            None,
            now,
        )
        .unwrap();

    assert_eq!(engine.pending_item_ids(), vec![first_id, second_id]);
}

#[test]
fn apply_sync_response_handles_empty_outbox_and_dedups_rejected_commands() {
    let group_id = Uuid::now_v7();
    let alice = Uuid::from_u128(1);
    let now = Utc::now();

    let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
    let incoming = GroupEvent {
        event_id: Uuid::now_v7(),
        group_id,
        seq: Some(1),
        actor_id: alice,
        created_at: now,
        kind: EventKind::MemberJoined { user_id: alice },
    };
    engine
        .apply_sync_response(SyncResponse {
            group_id,
            new_seq: 1,
            events: vec![incoming],
            fx_rates: vec![],
            results: vec![],
            has_more: false,
        })
        .unwrap();
    assert_eq!(engine.committed.last_seq, 1);
    assert!(engine.committed.members.contains(&alice));

    let bad_ev = engine
        .record_expense(
            alice,
            alice,
            "Bad",
            Money::new(500, Currency::GBP),
            SplitSpec::Equal {
                participants: vec![alice],
            },
            None,
            None,
            now,
        )
        .unwrap()
        .clone();
    engine.failed.push(FailedCommand {
        event: bad_ev.clone(),
        reason: "already failed".into(),
        problem: None,
    });
    engine
        .apply_sync_response(SyncResponse {
            group_id,
            new_seq: 1,
            events: vec![],
            fx_rates: vec![],
            results: vec![CommandResult::Rejected {
                event_id: bad_ev.event_id,
                reason: "duplicate rejection".into(),
                problem: None,
            }],
            has_more: false,
        })
        .unwrap();
    assert_eq!(engine.pending_count(), 0);
    assert_eq!(engine.failed_count(), 1);
}

#[test]
fn foreign_expenses_use_the_rate_of_their_day_and_keep_it_when_edited() {
    let alice = Uuid::from_u128(1);
    let now = Utc::now();
    let eur = |amount| Money::new(amount, Currency::EUR);
    let alone = || SplitSpec::Equal {
        participants: vec![alice],
    };
    let rate_on = |month, thousandths| FxRate {
        rate_date: NaiveDate::from_ymd_opt(2026, month, 5).unwrap(),
        from: Currency::EUR,
        to: Currency::GBP,
        rate: Decimal::new(thousandths, 3),
    };
    let mut engine = GroupSyncEngine::new(Uuid::now_v7(), Currency::GBP);
    engine.upsert_fx_rate(rate_on(12, 900));
    let (june, july) = (rate_on(6, 800), rate_on(7, 850));

    let created = engine
        .record_expense(
            alice,
            alice,
            "Hotel",
            eur(1000),
            alone(),
            None,
            Some(june),
            now,
        )
        .unwrap();
    let (id, fx, _) = unwrap_created(created).unwrap();
    assert_eq!((fx.base_amount_minor, fx.rate_date), (800, june.rate_date));
    assert_eq!(fx.source, FxSource::DailyOfficial);

    let mut edit = |amount, day_rate| {
        engine
            .update_expense(
                alice,
                id,
                None,
                None,
                Some(eur(amount)),
                Some(alone()),
                None,
                day_rate,
                now,
            )
            .unwrap();
        engine.effective_state().expenses[&id].fx_snapshot
    };
    // Offline, a new amount keeps June's rate instead of taking December's.
    assert_eq!(edit(2000, None).base_amount_minor, 1600);
    // Moving the expense to July converts the same amount again.
    assert_eq!(edit(2000, Some(july)).base_amount_minor, 1700);

    let dollars = FxRate {
        to: Currency::USD,
        ..june
    };
    assert!(matches!(
        engine.record_expense(
            alice,
            alice,
            "Taxi",
            eur(500),
            alone(),
            None,
            Some(dollars),
            now
        ),
        Err(SyncError::Domain(DomainError::CurrencyMismatch { .. }))
    ));
}

#[test]
fn settlements_can_be_corrected_and_deleted_offline() {
    let alice = Uuid::from_u128(1);
    let bob = Uuid::from_u128(2);
    let now = Utc::now();
    let mut engine = GroupSyncEngine::new(Uuid::now_v7(), Currency::GBP);
    let recorded = engine.record_settlement(bob, bob, alice, 500, now).unwrap();
    let id = recorded.kind.settlement_id().unwrap();

    engine.update_settlement(alice, id, 200, now).unwrap();
    assert_eq!(engine.effective_state().net_balances()[&bob], 200);
    assert_eq!(engine.pending_item_ids(), [id]);
    assert!(matches!(
        engine.update_settlement(alice, id, 200, now),
        Err(SyncError::Domain(DomainError::EmptyPatch))
    ));

    engine.delete_settlement(alice, id, now).unwrap();
    assert!(engine.effective_state().settlements.is_empty());
    assert!(matches!(
        engine.delete_settlement(alice, id, now),
        Err(SyncError::SettlementNotFound(missing)) if missing == id
    ));
}

#[test]
fn bank_link_travels_beside_the_split_until_the_server_answers() {
    let alice = Uuid::from_u128(1);
    let bank_tx = Uuid::from_u128(99);
    let mut engine = GroupSyncEngine::new(Uuid::now_v7(), Currency::GBP);
    let amount = Money::new(2450, Currency::GBP);
    let event_id = engine
        .record_expense(
            alice,
            alice,
            "Waitrose",
            amount,
            SplitSpec::Equal {
                participants: vec![alice],
            },
            None,
            None,
            Utc::now(),
        )
        .unwrap()
        .event_id;
    engine.link_bank_transaction(event_id, bank_tx);

    let req = engine.build_sync_request();
    assert_eq!(req.bank_links, BTreeMap::from([(event_id, bank_tx)]));
    // Other members read the event itself, so it must not name the bank row.
    let event_json = serde_json::to_string(&req.commands[0]).unwrap();
    assert!(!event_json.contains(&bank_tx.to_string()));

    let respond = |results| SyncResponse {
        group_id: req.group_id,
        new_seq: 0,
        events: vec![],
        fx_rates: vec![],
        results,
        has_more: false,
    };
    engine.apply_sync_response(respond(vec![])).unwrap();
    assert_eq!(engine.pending_bank_tx_ids().collect::<Vec<_>>(), [bank_tx]);

    let rejected = CommandResult::Rejected {
        event_id,
        reason: "already split".into(),
        problem: None,
    };
    engine.apply_sync_response(respond(vec![rejected])).unwrap();
    assert_eq!(engine.pending_bank_tx_ids().count(), 0);
    assert_eq!(engine.failed_count(), 1);
}

#[test]
fn engines_saved_before_bank_links_still_load() {
    let engine = GroupSyncEngine::new(Uuid::now_v7(), Currency::GBP);
    let mut saved = serde_json::to_value(&engine).unwrap();
    saved.as_object_mut().unwrap().remove("bank_links").unwrap();
    let restored: GroupSyncEngine = serde_json::from_value(saved).unwrap();
    assert_eq!(restored, engine);
}

#[test]
fn snapshot_omits_deleted_expenses_and_reports_pending_count() {
    let group_id = Uuid::now_v7();
    let alice = Uuid::from_u128(1);
    let now = Utc::now();

    let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
    let kept_ev = engine
        .record_expense(
            alice,
            alice,
            "Kept",
            Money::new(1000, Currency::GBP),
            SplitSpec::Equal {
                participants: vec![alice],
            },
            None,
            None,
            now,
        )
        .unwrap()
        .clone();
    let deleted_ev = engine
        .record_expense(
            alice,
            alice,
            "Deleted",
            Money::new(500, Currency::GBP),
            SplitSpec::Equal {
                participants: vec![alice],
            },
            None,
            None,
            now,
        )
        .unwrap()
        .clone();
    let EventKind::ExpenseCreated {
        expense_id: deleted_id,
        ..
    } = deleted_ev.kind
    else {
        unreachable!();
    };
    let EventKind::ExpenseCreated {
        expense_id: kept_id,
        ..
    } = kept_ev.kind
    else {
        unreachable!();
    };
    engine.delete_expense(alice, deleted_id, now).unwrap();

    assert_eq!(engine.pending_count(), 3);

    let val: serde_json::Value = serde_json::from_str(&engine.snapshot_json().unwrap()).unwrap();
    let expenses = val["expenses"].as_object().unwrap();
    assert_eq!(expenses.len(), 1);
    assert!(expenses.contains_key(&kept_id.to_string()));
    assert!(!expenses.contains_key(&deleted_id.to_string()));
    assert_eq!(val["pending_count"].as_u64(), Some(3));
}
