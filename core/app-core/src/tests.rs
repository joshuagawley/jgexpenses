use std::collections::HashMap;
use std::future::{Future as _, poll_fn};
use std::pin::pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::task::Poll;
use std::time::Duration;

use async_trait::async_trait;
use chrono::Utc;
use futures_executor::block_on;
use jgexpenses_domain::Problem;
use serde_json::{Value, json};

use crate::auth::{CONFIG_KEY, DEV_DEFAULT_USER_ID as ME, DEV_USER_KEY, PROFILE_KEY, SESSION_KEY};
use crate::core::lock;
use crate::workspace::GroupConfig;
use crate::{
    AppCore, AppError, ErrorKind, HttpRequest, HttpResponse, IdentityFailure, Labels, Platform,
};

const BOB: &str = "00000000-0000-0000-0000-0000000000b0";
const GROUP: &str = "0193b8a0-0000-7000-8000-0000000000aa";
const ROW: &str = "0193b8a0-0000-7000-8000-0000000000cc";

type Handler = dyn Fn(&HttpRequest) -> Option<(u16, Value)> + Send + Sync;

/// An in-memory device whose server answers with `handler`, or with the defaults of `respond`.
#[derive(Default)]
struct Device {
    storage: Mutex<HashMap<String, String>>,
    requests: Mutex<Vec<HttpRequest>>,
    slept: Mutex<Vec<Duration>>,
    handler: Mutex<Option<Box<Handler>>>,
    unreadable_key: Mutex<Option<String>>,
    /// Reading this key takes until it is cleared.
    slow_key: Mutex<Option<String>>,
    token: Mutex<Option<String>>,
    otp: Mutex<Option<IdentityFailure>>,
    offline: AtomicBool,
    dismissed: AtomicBool,
}

fn member(id: &str, name: &str) -> Value {
    json!({"user_id": id, "display_name": name, "email": format!("{}@example.com", name.to_lowercase())})
}

fn group(seq: i64) -> Value {
    json!({
        "group_id": GROUP,
        "name": "Flat",
        "base_currency": "GBP",
        "current_seq": seq,
        "members": [member(ME, "Me"), member(BOB, "Bob")],
    })
}

fn bank_row() -> Value {
    json!({
        "id": ROW,
        "iso_date": "2026-12-18T12:00:00Z",
        "merchant": "Waitrose",
        "bank": "Monzo",
        "amount_minor": 2450,
        "currency": "GBP",
    })
}

fn remote_expense(seq: i64, id: u8, title: &str) -> Value {
    json!({
        "event_id": format!("0193b8a0-0000-7000-8000-0000000010{id:02}"),
        "group_id": GROUP,
        "seq": seq,
        "actor_id": BOB,
        "created_at": "2026-12-01T12:00:00Z",
        "kind": {
            "type": "expense_created",
            "expense_id": format!("0193b8a0-0000-7000-8000-0000000020{id:02}"),
            "description": title,
            "paid_by": BOB,
            "original_amount": {"amount_minor": 2400, "currency": "GBP"},
            "fx_snapshot": {
                "rate_date": "2026-12-01",
                "rate": "1",
                "source": "manual",
                "base_currency": "GBP",
                "base_amount_minor": 2400,
            },
            "splits": [
                {"user_id": ME, "amount_minor": 1200},
                {"user_id": BOB, "amount_minor": 1200},
            ],
        },
    })
}

#[allow(clippy::needless_pass_by_value)]
fn page(new_seq: i64, has_more: bool, events: Value) -> Value {
    json!({
        "group_id": GROUP,
        "new_seq": new_seq,
        "has_more": has_more,
        "results": [],
        "fx_rates": [],
        "events": events,
    })
}

impl Device {
    fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }

    fn serve(
        &self,
        handler: impl Fn(&HttpRequest) -> Option<(u16, Value)> + Send + Sync + 'static,
    ) {
        *lock(&self.handler) = Some(Box::new(handler));
    }

    fn respond(&self, request: &HttpRequest) -> (u16, Value) {
        if self.offline.load(Ordering::SeqCst) {
            return (503, Value::Null);
        }
        if let Some(response) = lock(&self.handler).as_ref().and_then(|h| h(request)) {
            return response;
        }
        match (request.method, request.path.as_str()) {
            ("GET", "/v1/auth/config") => (200, auth_config(None, true, &[])),
            ("GET", "/v1/groups") => (200, json!({"groups": [group(0)]})),
            ("GET", "/v1/bank-inbox") => {
                let rows = if self.dismissed.load(Ordering::SeqCst) {
                    json!([])
                } else {
                    json!([bank_row()])
                };
                (200, json!({"transactions": rows}))
            }
            ("POST", path) if path == format!("/v1/bank-inbox/{ROW}/dismiss") => {
                self.dismissed.store(true, Ordering::SeqCst);
                (204, Value::Null)
            }
            ("POST", path) if path == format!("/v1/bank-inbox/{ROW}/restore") => {
                self.dismissed.store(false, Ordering::SeqCst);
                (204, Value::Null)
            }
            _ => (503, json!({"error": "unavailable"})),
        }
    }

    fn get(&self, key: &str) -> Option<String> {
        lock(&self.storage).get(key).cloned()
    }

    fn set(&self, key: &str, value: impl std::fmt::Display) {
        lock(&self.storage).insert(key.to_owned(), value.to_string());
    }

    fn sent(&self, method: &str, suffix: &str) -> Vec<Value> {
        lock(&self.requests)
            .iter()
            .filter(|r| r.method == method && r.path.ends_with(suffix))
            .map(|r| {
                r.body
                    .as_deref()
                    .map_or(Value::Null, |b| serde_json::from_str(b).unwrap())
            })
            .collect()
    }

    fn open(self: &Arc<Self>) -> AppCore {
        AppCore::new(Arc::clone(self) as Arc<dyn Platform>, Labels::english())
    }
}

#[async_trait]
impl Platform for Device {
    async fn http(&self, request: HttpRequest) -> Result<HttpResponse, String> {
        let (status, body) = self.respond(&request);
        lock(&self.requests).push(request);
        Ok(HttpResponse {
            status,
            body: if body.is_null() {
                String::new()
            } else {
                body.to_string()
            },
            retry_after: None,
        })
    }
    async fn storage_get(&self, key: &str) -> Result<Option<String>, String> {
        if lock(&self.unreadable_key).as_deref() == Some(key) {
            return Err("storage unavailable".to_owned());
        }
        poll_fn(|_| {
            if lock(&self.slow_key).as_deref() == Some(key) {
                Poll::Pending
            } else {
                Poll::Ready(())
            }
        })
        .await;
        Ok(self.get(key))
    }
    async fn storage_set(&self, key: &str, value: &str) -> Result<(), String> {
        self.set(key, value);
        Ok(())
    }
    async fn storage_remove(&self, key: &str) -> Result<(), String> {
        lock(&self.storage).remove(key);
        Ok(())
    }
    async fn sleep(&self, duration: Duration) {
        lock(&self.slept).push(duration);
    }
    fn warn(&self, _message: &str) {}
    async fn identity_token(&self, _url: &str, _force: bool) -> Option<String> {
        lock(&self.token).clone()
    }
    async fn identity_send_otp(&self, _url: &str, _email: &str) -> Result<(), IdentityFailure> {
        lock(&self.otp).clone().map_or(Ok(()), Err)
    }
    async fn identity_verify_otp(
        &self,
        _url: &str,
        _email: &str,
        _otp: &str,
    ) -> Result<(), IdentityFailure> {
        lock(&self.otp).clone().map_or(Ok(()), Err)
    }
    async fn identity_sign_out(&self, _url: &str) -> Result<(), String> {
        Ok(())
    }
}

#[allow(clippy::needless_pass_by_value)]
fn try_run(app: &AppCore, operation: Value) -> Result<Value, AppError> {
    block_on(app.execute_json(&operation.to_string())).map(|s| serde_json::from_str(&s).unwrap())
}

fn run(app: &AppCore, operation: Value) -> Value {
    try_run(app, operation).unwrap()
}

fn dinner() -> Value {
    json!({
        "op": "recordExpense",
        "groupId": GROUP,
        "paidBy": ME,
        "description": "Dinner",
        "amountMinor": 1000,
        "currency": "GBP",
    })
}

fn group_key() -> String {
    format!("jgexpenses:v4:{ME}:group:{GROUP}")
}

#[test]
fn operations_can_run_on_any_native_thread() {
    fn assert_send(_: &impl Send) {}
    let app = Device::new().open();
    assert_send(&app.execute_json(""));
}

// --- Offline data ---

#[test]
fn unsynced_changes_survive_reopening() {
    let device = Device::new();
    let app = device.open();
    run(&app, dinner());
    run(
        &app,
        json!({
            "op": "recordSettlement",
            "groupId": GROUP,
            "payments": [{"fromUserId": BOB, "toUserId": ME, "amountMinor": 200}],
        }),
    );

    let reopened = run(&device.open(), json!({"op": "loadWorkspace"}));
    assert_eq!(reopened["totalPendingCount"], 2);
    assert_eq!(reopened["unreadableGroupIds"], json!([]));
    assert_eq!(reopened["groups"][0]["yourNetMinor"], 300);
    assert_eq!(reopened["groups"][0]["yourSyncedNetMinor"], 0);
}

#[test]
fn an_unreadable_saved_group_is_set_aside() {
    let device = Device::new();
    device.set(&group_key(), r#"{"outbox": [truncated"#);
    let after = run(&device.open(), dinner());

    assert_eq!(after["unreadableGroupIds"], json!([GROUP]));
    assert_eq!(after["totalPendingCount"], 1);
    let aside = format!("jgexpenses:v4:{ME}:unreadable-group:{GROUP}");
    assert_eq!(device.get(&aside).unwrap(), r#"{"outbox": [truncated"#);
}

#[test]
fn a_saved_group_is_left_alone_when_storage_cannot_be_read() {
    let device = Device::new();
    run(&device.open(), dinner());
    let saved = device.get(&group_key());
    *lock(&device.unreadable_key) = Some(group_key());

    let opened = run(&device.open(), json!({"op": "loadWorkspace"}));
    assert_eq!(opened["unreadableGroupIds"], json!([GROUP]));
    assert_eq!(device.get(&group_key()), saved);
}

#[test]
fn saved_groups_load_offline() {
    let device = Device::new();
    run(&device.open(), dinner());
    device.offline.store(true, Ordering::SeqCst);

    let offline = run(&device.open(), json!({"op": "loadWorkspace"}));
    assert_eq!(offline["groups"][0]["name"], "Flat");
    assert_eq!(offline["groups"][0]["entries"][0]["title"], "Dinner");
    assert_eq!(offline["bankInbox"][0]["merchant"], "Waitrose");
}

#[test]
fn a_saved_workspace_opens_without_waiting_for_the_server() {
    let device = Device::new();
    serve_auth(&device, auth_config(None, true, &[]));
    run(&device.open(), dinner());
    lock(&device.requests).clear();

    let app = device.open();
    let opened = run(&app, json!({"op": "loadWorkspace"}));
    assert_eq!(opened["groups"][0]["entries"][0]["title"], "Dinner");
    assert_eq!(opened["bankInbox"][0]["merchant"], "Waitrose");
    assert_eq!(opened["currentUser"]["displayName"], "Alice Prod");
    assert!(lock(&device.requests).is_empty());

    run(&app, json!({"op": "refreshWorkspace"}));
    run(&app, json!({"op": "refreshWorkspace"}));
    assert_eq!(device.sent("GET", "/v1/me").len(), 1);
    assert_eq!(device.sent("GET", "/v1/groups").len(), 2);
}

#[test]
fn a_saved_workspace_gives_way_when_the_server_names_someone_else() {
    let device = Device::new();
    serve_auth(&device, auth_config(None, false, &[]));
    device.set(SESSION_KEY, session("jwt", 300_000));
    run(&device.open(), dinner());

    let app = device.open();
    run(&app, json!({"op": "loadWorkspace"}));
    device.serve(|r| match r.path.as_str() {
        "/v1/auth/config" => Some((200, auth_config(None, false, &[]))),
        "/v1/me" => Some((
            200,
            json!({
                "user_id": BOB,
                "display_name": "Bob",
                "email": "bob@example.com",
                "needs_display_name": false,
            }),
        )),
        "/v1/groups" => Some((200, json!({"groups": []}))),
        _ => None,
    });
    let refreshed = run(&app, json!({"op": "refreshWorkspace"}));
    assert_eq!(refreshed["currentUser"]["userId"], BOB);
    assert_eq!(refreshed["groups"], json!([]));
    assert!(device.get(&group_key()).unwrap().contains("Dinner"));
}

#[test]
fn a_dismissal_can_be_undone_before_and_after_it_is_sent() {
    let device = Device::new();
    let app = device.open();
    let dismiss = json!({"op": "dismissBankTransaction", "bankId": ROW});
    let restore = json!({"op": "restoreBankTransaction", "bankId": ROW});
    run(&app, json!({"op": "loadWorkspace"}));

    device.offline.store(true, Ordering::SeqCst);
    run(&app, dismiss.clone());
    let undone = run(&app, restore.clone());
    assert_eq!(undone["bankInbox"][0]["merchant"], "Waitrose");
    device.offline.store(false, Ordering::SeqCst);
    let refreshed = run(&app, json!({"op": "refreshWorkspace"}));
    assert_eq!(refreshed["bankInbox"][0]["merchant"], "Waitrose");
    assert!(!device.dismissed.load(Ordering::SeqCst));

    run(&app, dismiss);
    assert!(device.dismissed.load(Ordering::SeqCst));
    device.offline.store(true, Ordering::SeqCst);
    let unreachable = try_run(&app, restore.clone()).unwrap_err();
    assert_eq!(unreachable.kind, ErrorKind::Network);
    device.offline.store(false, Ordering::SeqCst);
    let undone = run(&app, restore);
    assert_eq!(undone["bankInbox"][0]["merchant"], "Waitrose");
    assert!(!device.dismissed.load(Ordering::SeqCst));
}

#[test]
fn a_split_bank_row_stays_out_of_the_inbox_until_it_syncs() {
    let device = Device::new();
    let app = device.open();
    let mut split = dinner();
    split["occurredOn"] = json!("2026-12-18");
    split["bankId"] = json!(ROW);
    let after = run(&app, split.clone());
    assert_eq!(after["bankInbox"], json!([]));
    let date = after["groups"][0]["entries"][0]["isoDate"]
        .as_str()
        .unwrap();
    assert!(date.starts_with("2026-12-18T"), "{date}");

    let reopened = run(&device.open(), json!({"op": "loadWorkspace"}));
    assert_eq!(reopened["bankInbox"], json!([]));

    let again = try_run(&app, split).unwrap_err();
    assert_eq!(*again.problem, Problem::BankTransactionNotFound);
}

#[test]
fn an_offline_dismissal_is_sent_once_the_server_is_reachable() {
    let device = Device::new();
    let app = device.open();
    run(&app, json!({"op": "loadWorkspace"}));
    device.offline.store(true, Ordering::SeqCst);
    let dismissed = run(&app, json!({"op": "dismissBankTransaction", "bankId": ROW}));
    assert_eq!(dismissed["bankInbox"], json!([]));
    assert!(!device.dismissed.load(Ordering::SeqCst));

    device.offline.store(false, Ordering::SeqCst);
    let online = run(&device.open(), json!({"op": "refreshWorkspace"}));
    assert_eq!(online["bankInbox"], json!([]));
    assert!(device.dismissed.load(Ordering::SeqCst));
    assert_eq!(
        device.get(&format!("jgexpenses:v4:{ME}:bank-dismissals")),
        None
    );
}

#[test]
fn blank_member_names_fall_back_to_the_email() {
    let device = Device::new();
    device.serve(|r| {
        let mut flat = group(0);
        flat["members"][1] =
            json!({"user_id": BOB, "display_name": "   ", "email": "megan.s@example.com"});
        (r.path == "/v1/groups").then(|| (200, json!({"groups": [flat]})))
    });
    let workspace = run(&device.open(), json!({"op": "loadWorkspace"}));
    let bob = &workspace["groups"][0]["members"][1];
    assert_eq!(bob["name"], "megan.s");
    assert_eq!(bob["fullName"], "megan.s");
    assert_eq!(bob["initials"], "ME");
}

// --- Syncing ---

#[test]
fn refresh_pulls_without_sending_local_changes() {
    let device = Device::new();
    let app = device.open();
    run(&app, dinner());
    device.serve(|r| match r.path.as_str() {
        "/v1/groups" => Some((200, json!({"groups": [group(1)]}))),
        p if p.ends_with("/sync") => Some((
            200,
            page(1, false, json!([remote_expense(1, 1, "Remote brunch")])),
        )),
        _ => None,
    });

    let refreshed = run(&app, json!({"op": "refreshWorkspace"}));
    let flat = &refreshed["groups"][0];
    assert_eq!(flat["pendingCount"], 1);
    assert_eq!(flat["lastSeq"], 1);
    assert_eq!(flat["entries"][0]["title"], "Dinner");
    assert_eq!(flat["entries"][1]["title"], "Remote brunch");
    let requests = device.sent("POST", "/sync");
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0]["commands"], json!([]));
}

#[test]
fn sync_reads_every_page_and_stops_when_the_server_stalls() {
    let device = Device::new();
    let app = device.open();
    run(&app, json!({"op": "loadWorkspace"}));
    device.serve(|r| {
        if r.path == "/v1/groups" {
            return Some((200, json!({"groups": [group(3)]})));
        }
        if !r.path.ends_with("/sync") {
            return None;
        }
        let body: Value = serde_json::from_str(r.body.as_deref()?).ok()?;
        Some(match body["last_seq"].as_i64()? {
            0 => (200, page(1, true, json!([remote_expense(1, 1, "One")]))),
            1 => (200, page(2, true, json!([remote_expense(2, 2, "Two")]))),
            // Claims there is more without moving on.
            seq => (200, page(seq, true, json!([]))),
        })
    });
    let synced = run(&app, json!({"op": "syncAllGroups"}));
    assert_eq!(synced["groups"][0]["lastSeq"], 2);
    assert_eq!(device.sent("POST", "/sync").len(), 3);
}

#[test]
fn sync_retries_transient_failures_but_not_rejections() {
    let device = Device::new();
    let app = device.open();
    run(&app, dinner());
    // Opening the app retries its own requests; only the sync's matter here.
    lock(&device.slept).clear();

    let failed = try_run(&app, json!({"op": "syncAllGroups"})).unwrap_err();
    assert_eq!(failed.kind, ErrorKind::Network);
    assert_eq!(failed.status, Some(503));
    assert_eq!(device.sent("POST", "/sync").len(), 4);
    let slept = lock(&device.slept).clone();
    assert_eq!(slept.len(), 3);
    assert!(slept.windows(2).all(|w| w[0] < w[1]), "{slept:?}");

    device.serve(|r| {
        r.path.ends_with("/sync").then(|| {
            (
                400,
                json!({
                    "code": "bad_request",
                    "error": "bad request: invalid splits",
                    "problem": {"code": "splitMismatch"},
                }),
            )
        })
    });
    let rejected = try_run(&app, json!({"op": "syncAllGroups"})).unwrap_err();
    assert_eq!(rejected.kind, ErrorKind::ApiRejected);
    assert_eq!(rejected.status, Some(400));
    assert_eq!(rejected.message, "bad request: invalid splits");
    assert_eq!(*rejected.problem, Problem::SplitMismatch);
    assert_eq!(device.sent("POST", "/sync").len(), 5);
}

#[test]
fn an_expired_session_is_reported_as_such() {
    let device = Device::new();
    let app = device.open();
    run(&app, dinner());
    device.serve(|r| (r.path == "/v1/groups").then_some((401, Value::Null)));
    let error = try_run(&app, json!({"op": "refreshWorkspace"})).unwrap_err();
    assert_eq!(error.kind, ErrorKind::Unauthenticated);
    assert_eq!(*error.problem, Problem::SessionExpired);
}

/// Another member can delete a group, or remove this user from it, after the list was fetched.
#[test]
fn a_group_lost_during_a_sync_does_not_stop_the_others() {
    const LOST: &str = "0193b8a0-0000-7000-8000-0000000000bb";
    for (status, code) in [(404, "not_found"), (403, "forbidden")] {
        let device = Device::new();
        let app = device.open();
        let groups = || {
            let mut lost = group(0);
            lost["group_id"] = json!(LOST);
            json!({"groups": [lost, group(1)]})
        };
        device.serve(move |r| (r.path == "/v1/groups").then(|| (200, groups())));
        run(&app, dinner());
        let mut lunch = dinner();
        lunch["groupId"] = json!(LOST);
        run(&app, lunch);

        device.serve(move |r| match r.path.as_str() {
            "/v1/groups" => Some((200, groups())),
            p if p.ends_with(&format!("{LOST}/sync")) => {
                Some((status, json!({"code": code, "error": "gone"})))
            }
            p if p.ends_with("/sync") => Some((
                200,
                page(1, false, json!([remote_expense(1, 1, "Remote brunch")])),
            )),
            _ => None,
        });
        let synced = run(&app, json!({"op": "syncAllGroups"}));
        assert_eq!(synced["groups"].as_array().unwrap().len(), 1, "{status}");
        assert_eq!(synced["groups"][0]["groupId"], GROUP);
        assert_eq!(synced["groups"][0]["lastSeq"], 1);
    }
}

/// A platform that switches account while a sync is on the wire.
#[test]
fn a_sync_that_outlives_its_account_changes_nothing() {
    let device = Device::new();
    let app = Arc::new(device.open());
    run(&app, dinner());
    let saved = device.get(&group_key());
    let switching = Arc::downgrade(&app);
    device.serve(move |r| {
        r.path.ends_with("/sync").then(|| {
            let app = switching.upgrade().unwrap();
            app.state().epoch += 1;
            (200, page(1, false, json!([remote_expense(1, 1, "Late")])))
        })
    });
    let error = try_run(&app, json!({"op": "syncAllGroups"})).unwrap_err();
    assert_eq!(*error.problem, Problem::AccountChanged);
    assert_eq!(device.get(&group_key()), saved);
}

/// A list of groups that left the server before a group was added must not remove it again.
#[test]
fn a_refresh_that_a_new_group_overtakes_keeps_the_group() {
    const NEW: &str = "0193b8a0-0000-7000-8000-0000000000bb";
    for op in ["refreshWorkspace", "syncAllGroups"] {
        let device = Device::new();
        let app = Arc::new(device.open());
        run(&app, json!({"op": "loadWorkspace"}));
        let adding = Arc::downgrade(&app);
        device.serve(move |r| {
            if (r.method, r.path.as_str()) != ("GET", "/v1/groups") {
                return None;
            }
            let app = adding.upgrade().unwrap();
            let mut added = group(0);
            added["group_id"] = json!(NEW);
            let added = GroupConfig::from_api(serde_json::from_value(added).unwrap(), ME);
            // On its own thread, as this one is already running the refresh.
            std::thread::spawn(move || block_on(app.upsert_group(added)).unwrap())
                .join()
                .unwrap();
            Some((200, json!({"groups": [group(0)]})))
        });
        let refreshed = run(&app, json!({"op": op}));
        assert_eq!(refreshed["groups"][1]["groupId"], NEW, "{op}");

        // The next list is newer than the group, so what it says goes.
        device.serve(|_| None);
        let refreshed = run(&app, json!({"op": op}));
        assert_eq!(refreshed["groups"].as_array().unwrap().len(), 1, "{op}");
    }
}

// --- Validation and reporting ---

#[test]
fn an_expense_can_be_saved_while_a_refresh_opens_a_new_group() {
    const NEW: &str = "0193b8a0-0000-7000-8000-0000000000bb";
    let device = Device::new();
    let app = device.open();
    run(&app, json!({"op": "loadWorkspace"}));
    device.serve(|r| {
        let mut new = group(0);
        new["group_id"] = json!(NEW);
        (r.path == "/v1/groups").then(|| (200, json!({"groups": [group(0), new]})))
    });
    *lock(&device.slow_key) = Some(format!("jgexpenses:v4:{ME}:group:{NEW}"));

    block_on(async {
        let mut refresh = pin!(app.execute_json(r#"{"op": "refreshWorkspace"}"#));
        let opening = poll_fn(|cx| Poll::Ready(refresh.as_mut().poll(cx).is_pending())).await;
        assert!(opening);
        let saved = app.execute_json(&dinner().to_string()).await.unwrap();
        let saved: Value = serde_json::from_str(&saved).unwrap();
        assert_eq!(saved["groups"][0]["entries"][0]["title"], "Dinner");

        *lock(&device.slow_key) = None;
        let refreshed: Value = serde_json::from_str(&refresh.await.unwrap()).unwrap();
        assert_eq!(refreshed["groups"].as_array().unwrap().len(), 2);
        assert_eq!(refreshed["totalPendingCount"], 1);
    });
}

#[test]
fn amounts_must_be_positive_whole_and_safe() {
    let app = Device::new().open();
    for invalid in [
        json!(0),
        json!(-100),
        json!(12.5),
        json!(50_000_000_000_000_000_i64),
    ] {
        let mut expense = dinner();
        expense["amountMinor"] = invalid.clone();
        let error = try_run(&app, expense).unwrap_err();
        assert_eq!(error.kind, ErrorKind::LocalState);
        assert_eq!(*error.problem, Problem::InvalidAmount, "{invalid}");
    }
}

#[test]
fn bugs_are_reported_once_and_expected_failures_never() {
    let device = Device::new();
    let app = device.open();
    let report = |op: &str, error: AppError| {
        block_on(app.report_error(&json!({"op": op}).to_string(), &error));
    };
    let broken = AppError::bug("snapshot decode failed");
    report("syncAllGroups", broken.clone());
    report("syncAllGroups", broken.clone());
    report("loadDayRate", broken);
    report(
        "syncAllGroups",
        AppError::new(ErrorKind::Network, Problem::Offline),
    );
    report(
        "loadWorkspace",
        AppError::new(ErrorKind::Unauthenticated, Problem::SessionExpired),
    );
    report(
        "createGroup",
        AppError::new(ErrorKind::ApiRejected, Problem::InviteExpired).with_status(400),
    );
    assert_eq!(
        device.sent("POST", "/v1/client-errors"),
        [
            json!({
                "operation": "syncAllGroups",
                "kind": "LocalStateError",
                "message": "snapshot decode failed",
                "status": null,
            }),
            json!({
                "operation": "createGroup",
                "kind": "ApiRejectedError",
                "message": "Invite link has expired.",
                "status": 400,
            }),
        ]
    );
}

#[test]
fn receipts_are_checked_before_they_are_sent() {
    use crate::{UploadKind, check_upload};
    let check = |name, mime, size| check_upload(UploadKind::Receipt, name, mime, size);
    assert_eq!(check("a.bin", " IMAGE/PNG ", 1).unwrap(), "image/png");
    assert_eq!(check("a.JPEG", "", 1).unwrap(), "image/jpeg");
    assert!(check("a.pdf", "application/pdf", 1).is_err());
    assert!(check("a.png", "", 0).is_err());
    assert!(check("a.png", "", 8 * 1024 * 1024).is_ok());
    assert!(check("a.png", "", 8 * 1024 * 1024 + 1).is_err());
}

// --- Groups and schedules ---

#[test]
fn leaving_a_group_forgets_it() {
    let device = Device::new();
    let app = device.open();
    run(&app, dinner());
    device.serve(|r| (r.method == "DELETE").then(|| (200, json!({"group_deleted": false}))));
    let left = run(
        &app,
        json!({"op": "removeMember", "groupId": GROUP, "userId": ME}),
    );
    assert_eq!(left["removedSelf"], true);
    assert_eq!(left["workspace"]["groups"], json!([]));
    assert_eq!(device.get(&group_key()), None);
}

#[test]
fn schedule_changes_update_the_active_count() {
    let schedule = |id: &str, status: &str| {
        json!({
            "id": id, "group_id": GROUP, "from_user": ME, "to_user": BOB,
            "base_amount_minor": 500, "frequency": "monthly", "start_date": "2026-12-01",
            "status": status, "created_by": ME, "created_at": "2026-12-01T00:00:00Z",
            "updated_at": "2026-12-01T00:00:00Z",
        })
    };
    let device = Device::new();
    let app = device.open();
    device.serve(move |r| match r.method {
        "GET" if r.path.ends_with("/scheduled-settlements") => Some((
            200,
            json!({"scheduled_settlements": [schedule("a", "active"), schedule("b", "paused")]}),
        )),
        "PATCH" => Some((
            200,
            json!({"scheduled_settlement": schedule("b", "active"), "materialized_count": 0}),
        )),
        "DELETE" => Some((204, Value::Null)),
        _ => None,
    });
    let count = |w: &Value| w["groups"][0]["activeScheduledCount"].as_i64().unwrap();

    let listed = run(
        &app,
        json!({"op": "listScheduledSettlements", "groupId": GROUP}),
    );
    assert_eq!(listed[0]["baseAmountMinor"], 500);
    assert_eq!(count(&run(&app, json!({"op": "loadWorkspace"}))), 0);
    let listed_again = run(
        &app,
        json!({"op": "listScheduledSettlements", "groupId": GROUP}),
    );
    assert_eq!(listed_again, listed);
    let resumed = run(
        &app,
        json!({
            "op": "updateScheduledSettlement",
            "groupId": GROUP,
            "scheduleId": "b",
            "status": "active",
        }),
    );
    assert_eq!(count(&resumed["workspace"]), 2);
    assert_eq!(device.sent("PATCH", "/b"), [json!({"status": "active"})]);
    let deleted = run(
        &app,
        json!({"op": "deleteScheduledSettlement", "groupId": GROUP, "scheduleId": "a"}),
    );
    assert_eq!(count(&deleted["workspace"]), 1);
}

fn recurring(id: &str, currency: &str, next: &str, status: &str) -> Value {
    json!({
        "id": id, "group_id": GROUP, "description": "Rent", "paid_by": ME,
        "original_amount": {"amount_minor": 1001, "currency": currency},
        "split": {"mode": "equal", "participants": [ME, BOB]},
        "frequency": "monthly", "start_date": "2026-12-01", "next_run_date": next,
        "status": status, "created_by": ME, "created_at": "2026-12-01T00:00:00Z",
        "updated_at": "2026-12-01T00:00:00Z",
    })
}

#[test]
fn a_new_recurring_expense_brings_in_what_it_already_recorded() {
    let device = Device::new();
    let app = device.open();
    device.serve(|r| match (r.method, r.path.as_str()) {
        ("POST", path) if path.ends_with("/recurring-expenses") => Some((
            201,
            json!({
                "recurring_expense": recurring("a", "GBP", "2999-01-01", "active"),
                "materialized_count": 1,
            }),
        )),
        ("POST", path) if path.ends_with("/sync") => {
            let mut rent = remote_expense(1, 1, "Rent");
            rent["kind"]["recurring_expense_id"] = json!(ROW);
            Some((200, page(1, false, json!([rent]))))
        }
        _ => None,
    });

    let created = run(
        &app,
        json!({
            "op": "createRecurringExpense",
            "groupId": GROUP,
            "description": "Rent",
            "paidBy": ME,
            "amountMinor": 1001,
            "currency": "GBP",
            "frequency": "monthly",
            "startDate": "2026-12-01",
        }),
    );
    // Without a split, everyone shares it equally.
    assert_eq!(
        device.sent("POST", "/recurring-expenses"),
        [json!({
            "description": "Rent",
            "paid_by": ME,
            "original_amount": {"amount_minor": 1001, "currency": "GBP"},
            "split": {"mode": "equal", "participants": [ME, BOB]},
            "frequency": "monthly",
            "start_date": "2026-12-01",
        })]
    );
    assert_eq!(created["materializedCount"], 1);
    assert_eq!(created["recurringExpense"]["amountMinor"], 1001);
    assert_eq!(created["recurringExpense"]["currency"], "GBP");
    let group = &created["workspace"]["groups"][0];
    assert_eq!(group["activeRecurringCount"], 1);
    assert_eq!(group["activeScheduledCount"], 0);
    assert_eq!(group["entries"][0]["recurringExpenseId"], ROW);
}

#[test]
fn recurring_expense_changes_update_the_active_count() {
    let device = Device::new();
    let app = device.open();
    device.serve(|r| match r.method {
        "GET" if r.path.ends_with("/recurring-expenses") => Some((
            200,
            json!({"recurring_expenses": [
                recurring("a", "EUR", "2026-12-01", "active"),
                recurring("b", "EUR", "2026-12-01", "paused"),
                recurring("c", "EUR", "2999-01-01", "active"),
            ]}),
        )),
        "PATCH" => Some((
            200,
            json!({
                "recurring_expense": recurring("b", "EUR", "2999-01-01", "active"),
                "materialized_count": 0,
            }),
        )),
        "DELETE" => Some((204, Value::Null)),
        _ => None,
    });
    let count = |w: &Value| w["groups"][0]["activeRecurringCount"].as_i64().unwrap();
    let change = |fields: Value| {
        let mut operation = json!({
            "op": "updateRecurringExpense", "groupId": GROUP, "recurringExpenseId": "b",
        });
        let changes = fields.as_object().unwrap().clone();
        operation.as_object_mut().unwrap().extend(changes);
        try_run(&app, operation)
    };

    let listed = run(
        &app,
        json!({"op": "listRecurringExpenses", "groupId": GROUP}),
    );
    // Only an active expense that is still due waits for a rate.
    let waiting: Vec<_> = (0..3).map(|i| &listed[i]["waitingForRate"]).collect();
    assert_eq!(waiting, [true, false, false]);

    let resumed = change(json!({"status": "active", "amountMinor": 5, "currency": "EUR"}));
    assert_eq!(count(&resumed.unwrap()["workspace"]), 3);
    assert_eq!(
        device.sent("PATCH", "/recurring-expenses/b"),
        [json!({"status": "active", "original_amount": {"amount_minor": 5, "currency": "EUR"}})]
    );
    let half = change(json!({"amountMinor": 5})).unwrap_err();
    assert_eq!(half.kind, ErrorKind::LocalState);
    assert_eq!(device.sent("PATCH", "/recurring-expenses/b").len(), 1);

    let deleted = run(
        &app,
        json!({"op": "deleteRecurringExpense", "groupId": GROUP, "recurringExpenseId": "a"}),
    );
    assert_eq!(count(&deleted["workspace"]), 2);
    assert_eq!(deleted["recurringExpenseId"], "a");
}

#[test]
fn recurring_expenses_need_a_connection() {
    let device = Device::new();
    let app = device.open();
    run(&app, json!({"op": "loadWorkspace"}));
    device.offline.store(true, Ordering::SeqCst);
    let list = json!({"op": "listRecurringExpenses", "groupId": GROUP});
    assert!(try_run(&app, list).is_err());
    assert_eq!(run(&app, dinner())["totalPendingCount"], 1);
}

// --- Signing in ---

fn auth_config(neon: Option<&str>, dev: bool, users: &[Value]) -> Value {
    json!({
        "oidc_enabled": !dev,
        "neon_auth_url": neon,
        "allow_dev_auth": dev,
        "dev_users": users,
    })
}

fn serve_auth(device: &Device, config: Value) {
    device.serve(move |r| match r.path.as_str() {
        "/v1/auth/config" => Some((200, config.clone())),
        "/v1/me" => Some((
            200,
            json!({
                "user_id": ME,
                "display_name": "Alice Prod",
                "email": "alice@prod.example",
                "needs_display_name": false,
            }),
        )),
        _ => None,
    });
}

fn session(token: &str, lifetime_ms: i64) -> Value {
    json!({"accessToken": token, "expiresAtMs": Utc::now().timestamp_millis() + lifetime_ms})
}

fn last_headers(device: &Device) -> HashMap<String, String> {
    let requests = lock(&device.requests);
    let last = requests.iter().rfind(|r| r.path == "/v1/groups").unwrap();
    last.headers.clone().into_iter().collect()
}

#[test]
fn a_saved_session_works_offline_even_after_it_expires() {
    let device = Device::new();
    serve_auth(&device, auth_config(None, false, &[]));
    device.set(SESSION_KEY, session("live-jwt", 300_000));
    let online = run(&device.open(), json!({"op": "loadWorkspace"}));
    assert_eq!(online["auth"]["mode"], "oidc");
    assert_eq!(last_headers(&device)["authorization"], "Bearer live-jwt");

    device.offline.store(true, Ordering::SeqCst);
    for lifetime in [300_000, -60_000] {
        device.set(SESSION_KEY, session("jwt", lifetime));
        let offline = run(&device.open(), json!({"op": "loadWorkspace"}));
        assert_eq!(offline["auth"]["mode"], "oidc");
        assert_eq!(offline["auth"]["allowDevAuth"], false);
        assert_eq!(
            offline["currentUser"],
            json!({
                "userId": ME,
                "displayName": "Alice Prod",
                "email": "alice@prod.example",
                "needsDisplayName": false,
            })
        );
    }
}

#[test]
fn without_a_session_production_stays_signed_out() {
    let device = Device::new();
    serve_auth(&device, auth_config(None, false, &[]));
    device.set(SESSION_KEY, "{not valid json");
    let app = device.open();
    assert_eq!(
        run(&app, json!({"op": "loadWorkspace"}))["auth"]["mode"],
        "unauthenticated"
    );
    device.offline.store(true, Ordering::SeqCst);
    let offline = run(&device.open(), json!({"op": "loadWorkspace"}));
    assert_eq!(offline["auth"]["mode"], "unauthenticated");
}

#[test]
fn a_first_launch_offline_is_signed_out_until_the_server_answers() {
    let device = Device::new();
    serve_auth(
        &device,
        auth_config(Some("https://auth.example"), false, &[]),
    );
    device.offline.store(true, Ordering::SeqCst);
    let app = device.open();
    let send = json!({"op": "sendEmailOtp", "email": "alice@prod.example"});
    assert_eq!(
        run(&app, json!({"op": "loadWorkspace"}))["auth"]["mode"],
        "unauthenticated"
    );
    assert_eq!(
        try_run(&app, send.clone()).unwrap_err().kind,
        ErrorKind::Network
    );

    device.offline.store(false, Ordering::SeqCst);
    try_run(&app, send).unwrap();
}

#[test]
fn a_deleted_dev_user_falls_back_to_the_first_remaining_one() {
    let device = Device::new();
    let users = [member(ME, "Alice"), member(BOB, "Bob")];
    serve_auth(&device, auth_config(None, true, &users));
    device.set(DEV_USER_KEY, "0193b8a0-0000-7000-8000-999999999999");
    let app = device.open();
    run(&app, json!({"op": "loadWorkspace"}));
    assert_eq!(device.get(DEV_USER_KEY).as_deref(), Some(ME));

    run(&app, json!({"op": "switchDevUser", "userId": BOB}));
    assert_eq!(last_headers(&device)["x-dev-user-id"], BOB);
}

#[test]
fn a_dev_user_keeps_their_name_offline() {
    let device = Device::new();
    serve_auth(&device, auth_config(None, true, &[]));
    run(&device.open(), json!({"op": "loadWorkspace"}));
    device.offline.store(true, Ordering::SeqCst);
    let offline = run(&device.open(), json!({"op": "loadWorkspace"}));
    assert_eq!(offline["auth"]["mode"], "dev");
    assert_eq!(offline["currentUser"]["displayName"], "Alice Prod");
}

#[test]
fn an_expiring_token_is_refreshed_before_use() {
    let device = Device::new();
    serve_auth(
        &device,
        auth_config(Some("https://auth.example"), false, &[]),
    );
    device.set(SESSION_KEY, session("old", 30_000));
    *lock(&device.token) = Some("new.jwt.token".to_owned());
    run(&device.open(), json!({"op": "loadWorkspace"}));
    assert_eq!(
        last_headers(&device)["authorization"],
        "Bearer new.jwt.token"
    );
    assert!(device.get(SESSION_KEY).unwrap().contains("new.jwt.token"));
}

#[test]
fn email_sign_in_explains_what_went_wrong() {
    let device = Device::new();
    let send = json!({"op": "sendEmailOtp", "email": " alice@example.com "});
    serve_auth(&device, auth_config(None, false, &[]));
    let error = try_run(&device.open(), send.clone()).unwrap_err();
    assert_eq!(error.kind, ErrorKind::AuthNotConfigured);
    assert_eq!(*error.problem, Problem::EmailSignInUnavailable);

    serve_auth(
        &device,
        auth_config(Some("https://auth.example"), false, &[]),
    );
    let app = device.open();
    run(&app, send);
    let verify = json!({"op": "verifyEmailOtp", "email": "a@example.com", "otp": "123456"});
    *lock(&device.otp) = Some(IdentityFailure {
        rejected: true,
        code: Some("INVALID_OTP".to_owned()),
        message: Some("nope".to_owned()),
    });
    let rejected = try_run(&app, verify.clone()).unwrap_err();
    assert_eq!(rejected.kind, ErrorKind::OtpRejected);
    assert_eq!(*rejected.problem, Problem::InvalidCode);

    *lock(&device.otp) = None;
    let missing = try_run(&app, verify.clone()).unwrap_err();
    assert_eq!(missing.kind, ErrorKind::TokenUnavailable);

    *lock(&device.token) = Some("signed.in.jwt".to_owned());
    assert_eq!(run(&app, verify)["auth"]["mode"], "oidc");
}

#[test]
fn signing_out_and_deleting_the_account_clear_what_they_should() {
    let device = Device::new();
    serve_auth(&device, auth_config(None, false, &[]));
    device.set(SESSION_KEY, session("live-jwt", 300_000));
    let app = device.open();
    run(&app, dinner());
    let out = run(&app, json!({"op": "signOut"}));
    assert_eq!(out["auth"]["mode"], "unauthenticated");
    assert_eq!(out["groups"], json!([]));
    assert_eq!(device.get(PROFILE_KEY), None);
    assert_eq!(device.get(SESSION_KEY), None);
    assert!(device.get(&group_key()).is_some(), "unsynced work is kept");

    device.set(SESSION_KEY, session("live-jwt", 300_000));
    let app = device.open();
    device.serve(|r| match (r.method, r.path.as_str()) {
        ("DELETE", "/v1/me") => Some((204, Value::Null)),
        ("GET", "/v1/auth/config") => Some((200, auth_config(None, false, &[]))),
        _ => None,
    });
    device.set(
        PROFILE_KEY,
        json!({"userId": ME, "displayName": "A", "email": "a@b.c"}),
    );
    run(&app, json!({"op": "deleteAccount"}));
    let left: Vec<String> = lock(&device.storage).keys().cloned().collect();
    assert_eq!(left, [CONFIG_KEY]);
}
