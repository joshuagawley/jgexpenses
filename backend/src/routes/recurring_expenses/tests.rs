use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst},
    },
    time::Duration,
};

use axum::{
    Json as JsonBody,
    extract::Path as UrlPath,
    http::StatusCode,
    routing::{MethodRouter, get},
};
use chrono::{DateTime, Datelike, Days, NaiveDate, TimeDelta, Utc, Weekday};
use jgexpenses_domain::{
    Currency, Decimal, EventKind, Expense, FxRate, GroupState, Money, RecurrenceFrequency,
    ScheduledSettlementStatus, SplitShare, SplitSpec, SyncRequest, SyncResponse, WeightedShare,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tokio::time::timeout;
use uuid::Uuid;

use super::{ListRecurringExpensesResponse, SavedRecurringExpenseResponse, record_after_saving};
use crate::{
    due_items::DueCounts,
    error::ApiError,
    fx::{FrankfurterFxProvider, FxIngestor},
    group_log::{GroupLog, event_from_row},
    recurring_expenses::{CreateRecurringExpenseInput, UpdateRecurringExpenseInput},
    routes::{
        build_router,
        test_support::{json as body, send, send_json},
    },
    state::AppState,
    store::dev_seed,
};

const TODAY: &str = "2026-04-05";

fn id(raw: &str) -> Uuid {
    Uuid::parse_str(raw).unwrap()
}

fn day(raw: &str) -> NaiveDate {
    raw.parse().unwrap()
}

fn at(raw: &str) -> DateTime<Utc> {
    day(raw).and_hms_opt(18, 0, 0).unwrap().and_utc()
}

/// A GBP group of Joshua and Megan, without any stored exchange rates.
struct Flat {
    state: AppState,
    group: Uuid,
    joshua: Uuid,
    megan: Uuid,
}

impl Flat {
    async fn new(pool: PgPool) -> Self {
        let state = AppState::for_seeded_tests(pool).await;
        sqlx::query("DELETE FROM fx_rates")
            .execute(state.store.pool())
            .await
            .unwrap();
        let (group, joshua, megan) = (
            Uuid::now_v7(),
            id(dev_seed::USER_JOSHUA),
            id(dev_seed::USER_MEGAN),
        );
        state
            .store
            .create_group(group, "Flat".into(), Currency::GBP, joshua, vec![megan])
            .await
            .unwrap();
        Self {
            state,
            group,
            joshua,
            megan,
        }
    }

    /// Monthly rent of 1001 in `currency`, paid by Joshua and split equally.
    fn rent(&self, currency: Currency, start: &str) -> CreateRecurringExpenseInput {
        CreateRecurringExpenseInput {
            description: " Rent ".into(),
            paid_by: self.joshua,
            original_amount: Money::new(1001, currency),
            split: SplitSpec::Equal {
                participants: vec![self.joshua, self.megan],
            },
            frequency: RecurrenceFrequency::Monthly,
            start_date: day(start),
            end_date: None,
        }
    }

    async fn create(
        &self,
        input: CreateRecurringExpenseInput,
        now: &str,
    ) -> Result<Uuid, ApiError> {
        self.state
            .store
            .create_recurring_expense(self.group, self.joshua, input, at(now))
            .await
    }

    async fn update(
        &self,
        id: Uuid,
        input: UpdateRecurringExpenseInput,
        now: &str,
    ) -> Result<(), ApiError> {
        self.state
            .store
            .update_recurring_expense(self.group, id, self.joshua, input, at(now))
            .await
    }

    async fn record(&self, now: &str) -> usize {
        let counts = self.state.store.record_due_for_group(self.group, at(now));
        counts.await.unwrap().expenses
    }

    /// Fetches missing rates from `feed`, a route that answers for one date.
    async fn use_feed(&mut self, feed: MethodRouter) {
        let feed = axum::Router::new().route("/v1/{date}", feed);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/v1", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, feed).await.unwrap() });
        let store = self.state.store.clone();
        self.state.inner_mut().fx_ingestor =
            FxIngestor::new(FrankfurterFxProvider::new(&url), store, true);
    }

    /// The dates of the stored rates, one for each currency.
    async fn stored_days(&self) -> Vec<NaiveDate> {
        sqlx::query_scalar("SELECT rate_date FROM fx_rates ORDER BY rate_date")
            .fetch_all(self.state.store.pool())
            .await
            .unwrap()
    }

    async fn store_rate(&self, date: &str, rate: Decimal) {
        let rate = FxRate {
            rate_date: day(date),
            from: Currency::EUR,
            to: Currency::GBP,
            rate,
        };
        self.state.store.upsert_fx_rates(&[rate]).await.unwrap();
    }

    async fn delete_expense(&self, expense_id: Uuid) {
        let mut tx = self.state.store.pool().begin().await.unwrap();
        let mut log = GroupLog::lock(&mut tx, self.group).await.unwrap();
        let deleted = EventKind::ExpenseDeleted { expense_id };
        log.append(&mut tx, self.joshua, deleted).await.unwrap();
        tx.commit().await.unwrap();
    }

    /// The group's expenses by date, after checking that the log is valid. Reads the log
    /// itself, as syncing would record everything due by the real date.
    async fn expenses(&self) -> Vec<Expense> {
        let rows = sqlx::query(
            "SELECT seq, event_id, actor_id, payload, created_at
             FROM group_events WHERE group_id = $1 ORDER BY seq",
        )
        .bind(self.group)
        .fetch_all(self.state.store.pool())
        .await
        .unwrap();
        let events: Vec<_> = rows
            .iter()
            .map(|row| event_from_row(self.group, row).unwrap())
            .collect();
        let state = GroupState::replay_validated(self.group, Currency::GBP, &events).unwrap();
        let mut expenses: Vec<_> = state.expenses.into_values().collect();
        expenses.sort_by_key(|e| e.occurred_on);
        expenses
    }
}

#[sqlx::test(migrations = "./migrations")]
async fn api_creates_edits_and_deletes_and_expenses_sync(pool: PgPool) {
    let app = build_router(AppState::for_seeded_tests(pool).await);
    let url = format!("/v1/groups/{}/recurring-expenses", dev_seed::GROUP_TWINS);
    let (joshua, nicholas) = (id(dev_seed::USER_JOSHUA), id(dev_seed::USER_NICHOLAS));
    let twins = id(dev_seed::GROUP_TWINS);
    let request = json!({
        "description": "Rent",
        "paid_by": joshua,
        "original_amount": { "amount_minor": 1001, "currency": "GBP" },
        "split": { "mode": "equal", "participants": [joshua, nicholas] },
        "frequency": "monthly",
    });

    let created = send_json(&app, "POST", &url, joshua, request.to_string()).await;
    assert_eq!(created.status(), StatusCode::CREATED);
    let created: SavedRecurringExpenseResponse = body(created).await;
    assert_eq!(created.materialized_count, 1);
    let rent = created.recurring_expense;
    assert_eq!(rent.status, ScheduledSettlementStatus::Active);
    assert!(rent.next_run_date.unwrap() > Utc::now().date_naive());

    let outsider = send(&app, "GET", &url, dev_seed::USER_MEGAN).await;
    assert_eq!(outsider.status(), StatusCode::FORBIDDEN);

    let pull = serde_json::to_vec(&SyncRequest::new(twins, 0, vec![])).unwrap();
    let sync_url = format!("/v1/groups/{twins}/sync");
    let synced = send_json(&app, "POST", &sync_url, nicholas, pull.clone()).await;
    let synced: SyncResponse = body(synced).await;
    let ledger = GroupState::replay_validated(twins, Currency::GBP, &synced.events).unwrap();
    let expense = ledger
        .expenses
        .values()
        .find(|e| e.recurring_expense_id == Some(rent.id))
        .unwrap();
    // The odd penny goes to the payer.
    let share = |of| expense.splits.iter().find(|s| s.user_id == of).unwrap();
    assert_eq!(share(joshua).amount_minor, 501);
    assert_eq!(share(nicholas).amount_minor, 500);

    let one = format!("{url}/{}", rent.id);
    let change = json!({
        "original_amount": { "amount_minor": 1200, "currency": "GBP" },
        "status": "paused",
    });
    let updated = send_json(&app, "PATCH", &one, nicholas, change.to_string()).await;
    assert_eq!(updated.status(), StatusCode::OK);
    let updated: SavedRecurringExpenseResponse = body(updated).await;
    assert_eq!(updated.materialized_count, 0);
    let updated = updated.recurring_expense;
    assert_eq!(updated.original_amount.amount_minor, 1200);
    assert_eq!(updated.status, ScheduledSettlementStatus::Paused);

    let deleted = send(&app, "DELETE", &one, joshua).await;
    assert_eq!(deleted.status(), StatusCode::NO_CONTENT);
    let again = send(&app, "DELETE", &one, joshua).await;
    assert_eq!(again.status(), StatusCode::NOT_FOUND);
    let listed: ListRecurringExpensesResponse = body(send(&app, "GET", &url, joshua).await).await;
    assert_eq!(listed.recurring_expenses.len(), 0);
    let after: SyncResponse = body(send_json(&app, "POST", &sync_url, joshua, pull).await).await;
    assert_eq!(after.events.len(), synced.events.len());
}

#[sqlx::test(migrations = "./migrations")]
async fn missed_months_are_filled_in_once_on_their_own_dates(pool: PgPool) {
    let flat = Flat::new(pool).await;
    let mut rent = flat.rent(Currency::GBP, "2026-01-31");
    rent.end_date = Some(day("2026-03-31"));
    let rent = flat.create(rent, TODAY).await.unwrap();

    let all = flat.state.store.record_all_due(at(TODAY)).await.unwrap();
    let three = DueCounts {
        expenses: 3,
        settlements: 0,
    };
    assert_eq!(all, (1, three));
    let expenses = flat.expenses().await;
    let dates: Vec<_> = expenses.iter().map(|e| e.occurred_on).collect();
    assert_eq!(dates, ["2026-01-31", "2026-02-28", "2026-03-31"].map(day));
    assert!(expenses.iter().all(|e| e.description == "Rent"));

    // Rewinding the schedule, as a crash or a second server might, adds nothing.
    sqlx::query("UPDATE recurring_expenses SET next_run_date = start_date, status = 'active'")
        .execute(flat.state.store.pool())
        .await
        .unwrap();
    assert_eq!(flat.record(TODAY).await, 0);
    assert_eq!(flat.expenses().await.len(), 3);
    let done = flat.state.store.get_recurring_expense(flat.group, rent);
    let done = done.await.unwrap();
    assert_eq!(done.status, ScheduledSettlementStatus::Completed);
    assert_eq!(done.next_run_date, None);
}

#[sqlx::test(migrations = "./migrations")]
async fn expenses_that_another_sync_recorded_first_are_still_counted(pool: PgPool) {
    let flat = Flat::new(pool).await;
    let store = &flat.state.store;
    let before = store.group_seq(flat.group).await.unwrap();
    let rent = flat.rent(Currency::GBP, TODAY);
    flat.create(rent, TODAY).await.unwrap();
    assert_eq!(flat.record(TODAY).await, 1);

    let now = at(TODAY);
    let count = |seq| record_after_saving(&flat.state, flat.group, seq, now);
    assert_eq!(count(before).await.unwrap(), 1);
    let after = store.group_seq(flat.group).await.unwrap();
    assert_eq!(count(after).await.unwrap(), 0);
}

#[sqlx::test(migrations = "./migrations")]
async fn a_deleted_month_stays_deleted_and_edits_apply_to_later_ones(pool: PgPool) {
    let flat = Flat::new(pool).await;
    let rent = flat.rent(Currency::GBP, "2026-03-01");
    let rent = flat.create(rent, "2026-03-01").await.unwrap();
    assert_eq!(flat.record("2026-03-01").await, 1);
    let march = flat.expenses().await[0].expense_id;
    flat.delete_expense(march).await;

    let change = UpdateRecurringExpenseInput {
        original_amount: Some(Money::new(2000, Currency::GBP)),
        frequency: Some(RecurrenceFrequency::Weekly),
        ..Default::default()
    };
    // A new frequency starts from today, which has already been recorded.
    flat.update(rent, change, "2026-03-01").await.unwrap();
    assert_eq!(flat.record("2026-03-01").await, 0);
    assert_eq!(flat.record("2026-03-08").await, 1);

    let expenses = flat.expenses().await;
    assert_eq!(expenses.len(), 2);
    assert!(expenses[0].deleted);
    assert_eq!(expenses[0].original_amount.amount_minor, 1001);
    assert_eq!(expenses[1].original_amount.amount_minor, 2000);
}

#[sqlx::test(migrations = "./migrations")]
async fn dates_missed_while_paused_are_skipped(pool: PgPool) {
    let flat = Flat::new(pool).await;
    let rent = flat.rent(Currency::GBP, "2026-01-10");
    let rent = flat.create(rent, "2026-01-01").await.unwrap();
    let status = |status| UpdateRecurringExpenseInput {
        status: Some(status),
        ..Default::default()
    };
    let paused = status(ScheduledSettlementStatus::Paused);
    flat.update(rent, paused, "2026-01-01").await.unwrap();
    assert_eq!(flat.record("2026-03-01").await, 0);

    let active = status(ScheduledSettlementStatus::Active);
    flat.update(rent, active, "2026-03-01").await.unwrap();
    assert_eq!(flat.record("2026-03-10").await, 1);
    assert_eq!(flat.expenses().await[0].occurred_on, day("2026-03-10"));
}

#[sqlx::test(migrations = "./migrations")]
async fn an_expense_without_a_rate_waits_and_holds_nothing_else_up(pool: PgPool) {
    let flat = Flat::new(pool).await;
    let euros = flat.rent(Currency::EUR, "2026-03-02");
    let euros = flat.create(euros, TODAY).await.unwrap();
    let pounds = flat.rent(Currency::GBP, "2026-04-01");
    flat.create(pounds, TODAY).await.unwrap();

    // March has a rate close enough, but April's is missing.
    flat.store_rate("2026-02-27", Decimal::new(80, 2)).await;
    assert_eq!(flat.record("2026-04-03").await, 2);
    let waiting = flat.state.store.get_recurring_expense(flat.group, euros);
    let waiting = waiting.await.unwrap();
    assert_eq!(waiting.status, ScheduledSettlementStatus::Active);
    assert_eq!(waiting.next_run_date, Some(day("2026-04-02")));

    flat.store_rate("2026-04-02", Decimal::new(90, 2)).await;
    assert_eq!(flat.record("2026-04-03").await, 1);
    let expenses = flat.expenses().await;
    let april = expenses.last().unwrap();
    assert_eq!(april.occurred_on, day("2026-04-02"));
    assert_eq!(april.fx_snapshot.rate_date, day("2026-04-02"));
    // 1001 euro cents at 0.90 is 900.9p.
    assert_eq!(april.fx_snapshot.base_amount_minor, 901);
    let owed: i64 = april.splits.iter().map(|s| s.amount_minor).sum();
    assert_eq!(owed, 901);
}

#[sqlx::test(migrations = "./migrations")]
async fn the_daily_run_fetches_the_rate_for_each_due_date(pool: PgPool) {
    let mut flat = Flat::new(pool).await;
    flat.use_feed(get(|UrlPath(date): UrlPath<String>| async move {
        let rate = if date.starts_with("2026-03") {
            0.8
        } else {
            0.9
        };
        JsonBody(json!({ "base": "EUR", "date": date, "rates": { "GBP": rate } }))
    }))
    .await;

    let rent = flat.rent(Currency::EUR, "2026-03-02");
    flat.create(rent, TODAY).await.unwrap();
    let (groups, counts) = flat.state.record_all_due(at(TODAY)).await.unwrap();
    assert_eq!((groups, counts.expenses), (1, 2));
    let expenses = flat.expenses().await;
    let base: Vec<_> = expenses
        .iter()
        .map(|e| e.fx_snapshot.base_amount_minor)
        .collect();
    assert_eq!(base, [801, 901]);
}

/// A euro is worth as many pence as the day of the month, so mixing up days would show.
fn rates_of(date: &str) -> JsonBody<Value> {
    let rate = f64::from(day(date).day()) / 100.0;
    JsonBody(json!({ "base": "EUR", "date": date, "rates": { "GBP": rate, "USD": 1.1 } }))
}

#[sqlx::test(migrations = "./migrations")]
async fn a_backlog_fetches_a_few_days_at_once_and_each_day_once(pool: PgPool) {
    #[derive(Default)]
    struct Feed {
        asked: Mutex<Vec<String>>,
        running: AtomicUsize,
        peak: AtomicUsize,
    }
    let mut flat = Flat::new(pool).await;
    let feed = Arc::new(Feed::default());
    let serving = Arc::clone(&feed);
    flat.use_feed(get(move |UrlPath(date): UrlPath<String>| async move {
        serving.asked.lock().unwrap().push(date.clone());
        let running = serving.running.fetch_add(1, SeqCst) + 1;
        serving.peak.fetch_max(running, SeqCst);
        tokio::time::sleep(Duration::from_millis(50)).await;
        serving.running.fetch_sub(1, SeqCst);
        rates_of(&date)
    }))
    .await;

    // Something is due every day for five weeks, in two currencies.
    for currency in [Currency::EUR, Currency::USD] {
        for start in 2..=8 {
            let mut weekly = flat.rent(currency, &format!("2026-03-0{start}"));
            weekly.frequency = RecurrenceFrequency::Weekly;
            flat.create(weekly, TODAY).await.unwrap();
        }
    }
    let (_, counts) = flat.state.record_all_due(at(TODAY)).await.unwrap();
    assert_eq!(counts.expenses, 70);

    let mut asked = feed.asked.lock().unwrap().clone();
    asked.sort();
    let weekdays: Vec<_> = day("2026-03-02")
        .iter_days()
        .take_while(|d| *d <= day(TODAY))
        .filter(|d| !matches!(d.weekday(), Weekday::Sat | Weekday::Sun))
        .map(|d| d.to_string())
        .collect();
    assert_eq!(asked, weekdays);
    let peak = feed.peak.load(SeqCst);
    assert!((2..=4).contains(&peak), "{peak}");
    for expense in flat.expenses().await {
        let used = expense.fx_snapshot.rate_date;
        assert!(expense.occurred_on - used <= TimeDelta::days(2), "{used}");
        if expense.original_amount.currency == Currency::EUR {
            let pence = Decimal::new(i64::from(used.day()), 2);
            assert_eq!(expense.fx_snapshot.rate, pence, "{used}");
        }
    }
}

#[sqlx::test(migrations = "./migrations")]
async fn a_day_the_feed_refuses_holds_up_only_what_follows_it(pool: PgPool) {
    let mut flat = Flat::new(pool).await;
    let busy = Arc::new(AtomicBool::new(true));
    let refusing = Arc::clone(&busy);
    flat.use_feed(get(move |UrlPath(date): UrlPath<String>| async move {
        if refusing.load(SeqCst) && date.starts_with("2026-02") {
            return Err(StatusCode::TOO_MANY_REQUESTS);
        }
        Ok(rates_of(&date))
    }))
    .await;
    let rent = flat.rent(Currency::EUR, "2026-01-06");
    let rent = flat.create(rent, TODAY).await.unwrap();

    let (_, counts) = flat.state.record_all_due(at(TODAY)).await.unwrap();
    assert_eq!(counts.expenses, 1);
    let waiting = flat.state.store.get_recurring_expense(flat.group, rent);
    let next = waiting.await.unwrap().next_run_date;
    assert_eq!(next, Some(day("2026-02-06")));

    busy.store(false, SeqCst);
    let (_, counts) = flat.state.record_all_due(at(TODAY)).await.unwrap();
    assert_eq!(counts.expenses, 2);
    let expenses = flat.expenses().await;
    let own_rate = |e: &Expense| e.fx_snapshot.rate_date == e.occurred_on;
    assert!(expenses.iter().all(own_rate), "{expenses:?}");
}

#[sqlx::test(migrations = "./migrations")]
async fn giving_up_on_slow_rates_keeps_whole_days(pool: PgPool) {
    let mut flat = Flat::new(pool).await;
    let asked = Arc::new(AtomicUsize::new(0));
    let counting = Arc::clone(&asked);
    flat.use_feed(get(move |UrlPath(date): UrlPath<String>| async move {
        counting.fetch_add(1, SeqCst);
        if date != "2025-11-05" {
            std::future::pending::<()>().await;
        }
        rates_of(&date)
    }))
    .await;
    // Six months, of which only the first is answered.
    let rent = flat.rent(Currency::EUR, "2025-11-05");
    flat.create(rent, TODAY).await.unwrap();

    let run = flat.state.record_all_due(at(TODAY));
    assert!(timeout(Duration::from_secs(2), run).await.is_err());
    assert_eq!(asked.load(SeqCst), 5);
    assert_eq!(flat.stored_days().await, [day("2025-11-05"); 2]);
}

#[sqlx::test(migrations = "./migrations")]
async fn schedules_that_could_not_be_split_are_refused(pool: PgPool) {
    let flat = Flat::new(pool).await;
    let (joshua, megan) = (flat.joshua, flat.megan);
    let share = |user_id, amount_minor| SplitShare {
        user_id,
        amount_minor,
    };
    let exact = |shares: Vec<SplitShare>| SplitSpec::Exact { splits: shares };
    let equal = |participants| SplitSpec::Equal { participants };
    let refused = [
        (
            Currency::EUR,
            exact(vec![share(joshua, 1), share(megan, 1000)]),
        ),
        (
            Currency::GBP,
            exact(vec![share(joshua, 1), share(megan, 999)]),
        ),
        (Currency::GBP, equal(vec![])),
        (Currency::GBP, equal(vec![joshua, joshua, megan])),
        (
            Currency::GBP,
            equal(vec![joshua, id(dev_seed::USER_NICHOLAS)]),
        ),
    ];
    for (currency, split) in refused {
        let mut rent = flat.rent(currency, TODAY);
        rent.split = split.clone();
        let result = flat.create(rent, TODAY).await;
        assert!(matches!(result, Err(ApiError::BadRequest(_))), "{split:?}");
    }
    let mut free = flat.rent(Currency::GBP, TODAY);
    free.original_amount.amount_minor = 0;
    assert!(flat.create(free, TODAY).await.is_err());

    // Exact shares must still add up after the amount changes.
    let mut rent = flat.rent(Currency::GBP, TODAY);
    rent.split = exact(vec![share(joshua, 1), share(megan, 1000)]);
    let rent = flat.create(rent, TODAY).await.unwrap();
    let change = UpdateRecurringExpenseInput {
        original_amount: Some(Money::new(2000, Currency::GBP)),
        ..Default::default()
    };
    assert!(flat.update(rent, change, TODAY).await.is_err());
}

#[sqlx::test(migrations = "./migrations")]
async fn nobody_leaves_before_their_share_of_a_due_expense_appears(pool: PgPool) {
    let flat = Flat::new(pool).await;
    let store = &flat.state.store;
    let mut rent = flat.rent(Currency::EUR, TODAY);
    rent.start_date = Utc::now().date_naive() - Days::new(1);
    flat.create(rent, TODAY).await.unwrap();
    let refusal = async || {
        let removed = store.remove_member(flat.group, flat.joshua, flat.megan);
        let refusal = removed.await.unwrap_err();
        assert!(matches!(refusal, ApiError::Conflict(_)));
        refusal.to_string()
    };

    // Without a rate her share is unknown, so it cannot be ignored either.
    assert!(refusal().await.contains("waiting for an exchange rate"));
    let recent = (Utc::now().date_naive() - Days::new(5)).to_string();
    flat.store_rate(&recent, Decimal::ONE).await;
    assert!(refusal().await.contains("unsettled balance"));
    let deletion = store.delete_account(flat.megan).await;
    assert!(matches!(deletion, Err(ApiError::Conflict(_))));
}

#[sqlx::test(migrations = "./migrations")]
async fn someone_leaving_pauses_only_the_schedules_that_involve_them(pool: PgPool) {
    let flat = Flat::new(pool).await;
    let tomorrow = Utc::now().date_naive() + Days::new(1);
    let mut shared = flat.rent(Currency::GBP, TODAY);
    shared.start_date = tomorrow;
    let mut solo = shared.clone();
    solo.split = SplitSpec::Weighted {
        weights: [(flat.joshua, 1), (flat.megan, 0)]
            .map(|(user_id, weight)| WeightedShare { user_id, weight })
            .to_vec(),
    };
    let shared = flat.create(shared, TODAY).await.unwrap();
    let solo = flat.create(solo, TODAY).await.unwrap();
    let store = &flat.state.store;
    store
        .remove_member(flat.group, flat.joshua, flat.megan)
        .await
        .unwrap();

    let status = async |id| {
        let found = store.get_recurring_expense(flat.group, id).await;
        found.unwrap().status
    };
    assert_eq!(status(shared).await, ScheduledSettlementStatus::Paused);
    assert_eq!(status(solo).await, ScheduledSettlementStatus::Active);
    let groups = store.list_groups(flat.joshua).await.unwrap();
    let summary = groups.iter().find(|g| g.group_id == flat.group).unwrap();
    assert_eq!(summary.active_recurring_expense_count, 1);
    assert_eq!(summary.active_scheduled_settlement_count, 0);
    let resume = UpdateRecurringExpenseInput {
        status: Some(ScheduledSettlementStatus::Active),
        ..Default::default()
    };
    assert!(flat.update(shared, resume.clone(), TODAY).await.is_err());

    // Taking them out of the split lets it carry on.
    let resume = UpdateRecurringExpenseInput {
        split: Some(SplitSpec::Equal {
            participants: vec![flat.joshua],
        }),
        ..resume
    };
    flat.update(shared, resume, TODAY).await.unwrap();
    assert_eq!(status(shared).await, ScheduledSettlementStatus::Active);
}
