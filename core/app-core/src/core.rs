//! Workspace state, its storage, and the sync loop.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use async_lock::Mutex as AsyncMutex;
use futures_util::future::join;
use futures_util::{StreamExt as _, TryStreamExt as _, stream};
use jgexpenses_domain::{Problem, SyncResponse, parse_currency};
use jgexpenses_sync_core::GroupSyncEngine;
use serde::Serialize;
use serde::de::DeserializeOwned;
use uuid::Uuid;

use crate::api::{self, BankInbox, Groups};
use crate::auth::{Auth, AuthMode};
use crate::error::{AppError, ErrorKind};
use crate::labels::Labels;
use crate::platform::{HttpResponse, Platform};
use crate::workspace::{
    BankTransaction, GroupConfig, GroupSnapshot, MemberProfile, Workspace, project,
};

const SYNC_RETRIES: u32 = 3;
const CONCURRENT_GROUPS: usize = 6;

/// Where a user's data is saved. Existing installs hold data here, so it must not change.
pub struct StorageKeys(String);

impl StorageKeys {
    pub fn new(user_id: &str) -> Self {
        Self(format!("jgexpenses:v4:{user_id}:"))
    }
    pub fn groups(&self) -> String {
        format!("{}groups", self.0)
    }
    pub fn group(&self, id: &str) -> String {
        format!("{}group:{id}", self.0)
    }
    pub fn unreadable_group(&self, id: &str) -> String {
        format!("{}unreadable-group:{id}", self.0)
    }
    pub fn bank_inbox(&self) -> String {
        format!("{}bank-inbox", self.0)
    }
    pub fn bank_dismissals(&self) -> String {
        format!("{}bank-dismissals", self.0)
    }
}

/// What a schedule adds to its group.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ScheduleKind {
    Settlement,
    Expense,
}

#[derive(Default)]
pub struct State {
    /// Changes whenever the workspace is reset, so work begun before a reset cannot land after it.
    pub epoch: u64,
    pub groups: Vec<GroupConfig>,
    /// Goes up with every change to `groups`, so a list fetched before one cannot undo it.
    pub groups_version: u64,
    pub bank_inbox: Vec<BankTransaction>,
    pub engines: HashMap<String, GroupSyncEngine>,
    pub unreadable: BTreeSet<String>,
    /// Views built since each group last changed, for `snapshot_user`.
    pub snapshots: HashMap<String, Arc<GroupSnapshot>>,
    snapshot_user: String,
    /// Whether the workspace was opened from saved data and the server has yet to confirm the user.
    unverified: bool,
    /// Rows dismissed since the app opened, so that a dismissal can be undone.
    pub dismissed_rows: Vec<BankTransaction>,
    /// Active schedules of each group whose schedules have been listed.
    pub active_schedules: HashMap<(ScheduleKind, String), HashSet<String>>,
}

impl State {
    fn reset(&mut self) {
        *self = Self {
            epoch: self.epoch + 1,
            groups_version: self.groups_version + 1,
            ..Self::default()
        };
    }

    pub fn engine(&mut self, group_id: &str) -> Result<&mut GroupSyncEngine, AppError> {
        self.engines
            .get_mut(group_id)
            .ok_or_else(|| unknown_group(group_id))
    }
}

/// The server's list of groups, and the `State::groups_version` it was asked for at.
struct FetchedGroups {
    groups: Vec<GroupConfig>,
    version: u64,
}

/// Whether a sync failed because the group was deleted or this user is no longer in it.
fn lost_group(error: &AppError) -> bool {
    error.kind == ErrorKind::ApiRejected && matches!(error.status, Some(403 | 404))
}

fn unknown_group(group_id: &str) -> AppError {
    AppError::bug(format!("Unknown group {group_id}"))
}

/// The application behind every client: one signed-in user's groups, kept usable offline.
pub struct AppCore {
    pub(crate) platform: Arc<dyn Platform>,
    pub(crate) auth: Auth,
    labels: Labels,
    state: Mutex<State>,
    /// Held while a group changes and is saved, so saves land in the order changes were made.
    changes: AsyncMutex<()>,
    dismissals: AsyncMutex<()>,
    /// One sync per group at a time.
    group_syncs: Mutex<HashMap<String, Arc<AsyncMutex<()>>>>,
    initialized: AsyncMutex<bool>,
    /// Held while the server is asked who the user is.
    verifying: AsyncMutex<()>,
    pub(crate) reported: Mutex<HashSet<(String, AppErrorKey)>>,
}

pub type AppErrorKey = (ErrorKind, String);

pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl AppCore {
    #[must_use]
    pub fn new(platform: Arc<dyn Platform>, labels: Labels) -> Self {
        Self {
            labels,
            auth: Auth::new(Arc::clone(&platform)),
            platform,
            state: Mutex::default(),
            changes: AsyncMutex::default(),
            dismissals: AsyncMutex::default(),
            group_syncs: Mutex::default(),
            initialized: AsyncMutex::default(),
            verifying: AsyncMutex::default(),
            reported: Mutex::default(),
        }
    }

    pub(crate) fn state(&self) -> MutexGuard<'_, State> {
        lock(&self.state)
    }

    pub(crate) fn user_id(&self) -> String {
        self.auth.user().user_id
    }

    // --- Requests ---

    pub(crate) async fn send(
        &self,
        method: &'static str,
        path: &str,
        body: Option<&(impl Serialize + Sync)>,
        retries: u32,
    ) -> Result<HttpResponse, AppError> {
        let request = api::request(method, path, self.auth.headers().await, body)?;
        api::send(&*self.platform, request, retries).await
    }

    pub(crate) async fn get<T: DeserializeOwned>(&self, path: &str) -> Result<T, AppError> {
        api::decode(&self.send("GET", path, None::<&()>, 0).await?)
    }

    pub(crate) async fn call<T: DeserializeOwned>(
        &self,
        method: &'static str,
        path: &str,
        body: Option<&(impl Serialize + Sync)>,
    ) -> Result<T, AppError> {
        api::decode(&self.send(method, path, body, 0).await?)
    }

    // --- Storage ---

    fn warn_failed(&self, what: &str, result: Result<(), String>) {
        if let Err(e) = result {
            self.platform.warn(&format!("{what}: {e}"));
        }
    }

    async fn save(&self, key: &str, value: &(impl Serialize + Sync)) {
        let result = match serde_json::to_string(value) {
            Ok(json) => self.platform.storage_set(key, &json).await,
            Err(e) => Err(e.to_string()),
        };
        self.warn_failed(&format!("Failed to save {key}"), result);
    }

    pub(crate) async fn remove(&self, key: &str) {
        let result = self.platform.storage_remove(key).await;
        self.warn_failed(&format!("Failed to remove {key}"), result);
    }

    async fn read<T: DeserializeOwned>(&self, key: &str) -> Option<T> {
        let parsed = match self.platform.storage_get(key).await {
            Ok(None) => return None,
            Ok(Some(json)) => serde_json::from_str(&json).map_err(|e| e.to_string()),
            Err(e) => Err(e),
        };
        parsed
            .inspect_err(|e| self.platform.warn(&format!("Failed to read {key}: {e}")))
            .ok()
    }

    pub(crate) async fn save_groups(&self) {
        let groups = self.state().groups.clone();
        self.save(&StorageKeys::new(&self.user_id()).groups(), &groups)
            .await;
    }

    pub(crate) async fn save_bank_inbox(&self) {
        let rows = self.state().bank_inbox.clone();
        self.save(&StorageKeys::new(&self.user_id()).bank_inbox(), &rows)
            .await;
    }

    /// Saves a group's engine and drops the view built from its previous state.
    /// Call with `changes` held.
    async fn save_engine(&self, user_id: &str, group_id: &str) {
        let json = {
            let mut state = self.state();
            state.snapshots.remove(group_id);
            state.engines.get(group_id).map(serde_json::to_string)
        };
        let result = match json {
            None => return,
            Some(Ok(json)) => {
                let key = StorageKeys::new(user_id).group(group_id);
                self.platform.storage_set(&key, &json).await
            }
            Some(Err(e)) => Err(e.to_string()),
        };
        self.warn_failed(&format!("Failed to save group {group_id}"), result);
    }

    // --- Changing groups ---

    /// Applies one local change to a group and saves it. Changes run alone, so a sync response
    /// can never land halfway through one.
    pub(crate) async fn change_group<A>(
        &self,
        group_id: &str,
        change: impl FnOnce(&mut GroupSyncEngine, Uuid) -> Result<A, AppError>,
    ) -> Result<A, AppError> {
        let _changing = self.changes.lock().await;
        let user_id = self.user_id();
        let actor = Uuid::parse_str(&user_id)?;
        let result = {
            let mut state = self.state();
            change(state.engine(group_id)?, actor)
        };
        self.save_engine(&user_id, group_id).await;
        result
    }

    /// Adds or updates a group the server just told us about.
    pub(crate) async fn upsert_group(&self, config: GroupConfig) -> Result<(), AppError> {
        let _changing = self.changes.lock().await;
        let group_id = config.group_id.clone();
        {
            let mut state = self.state();
            if !state.engines.contains_key(&group_id) {
                let engine = new_engine(&config)?;
                state.engines.insert(group_id.clone(), engine);
            }
            state.groups_version += 1;
            match state.groups.iter_mut().find(|g| g.group_id == group_id) {
                Some(existing) => *existing = config,
                None => state.groups.push(config),
            }
        }
        self.save_groups().await;
        self.save_engine(&self.user_id(), &group_id).await;
        Ok(())
    }

    pub(crate) async fn forget_group(&self, group_id: &str) {
        let _changing = self.changes.lock().await;
        {
            let mut state = self.state();
            state.groups_version += 1;
            state.groups.retain(|g| g.group_id != group_id);
            state.engines.remove(group_id);
            state.snapshots.remove(group_id);
        }
        self.save_groups().await;
        self.remove(&StorageKeys::new(&self.user_id()).group(group_id))
            .await;
    }

    /// Hides a group the server no longer offers this user, as a refresh would. What was saved of
    /// it stays, in case it comes back.
    async fn unlist_group(&self, group_id: &str) {
        {
            let mut state = self.state();
            state.groups_version += 1;
            state.groups.retain(|g| g.group_id != group_id);
            state.snapshots.remove(group_id);
        }
        self.save_groups().await;
    }

    // --- Loading ---

    /// Reads a group's engine from this device, and whether what was saved could be read. `None` if
    /// the group is already open or cannot be.
    async fn restore_engine(
        &self,
        keys: &StorageKeys,
        config: &GroupConfig,
    ) -> Option<(GroupSyncEngine, bool)> {
        let id = &config.group_id;
        if self.state().engines.contains_key(id) {
            return None;
        }
        let (saved, readable) = match self.platform.storage_get(&keys.group(id)).await {
            Ok(None) => (None, true),
            Ok(Some(json)) => match serde_json::from_str::<GroupSyncEngine>(&json) {
                Ok(engine) => (Some(engine), true),
                Err(e) => {
                    self.platform
                        .warn(&format!("Failed to read saved group {id}: {e}"));
                    let kept = self
                        .platform
                        .storage_set(&keys.unreadable_group(id), &json)
                        .await;
                    self.warn_failed(&format!("Failed to set aside saved group {id}"), kept);
                    (None, false)
                }
            },
            Err(e) => {
                self.platform
                    .warn(&format!("Failed to read saved group {id}: {e}"));
                (None, false)
            }
        };
        // A new engine is empty, so the next sync reloads the whole group from the server.
        saved
            .map_or_else(|| new_engine(config), Ok)
            .inspect_err(|e| self.platform.warn(&format!("Cannot open group {id}: {e}")))
            .ok()
            .map(|engine| (engine, readable))
    }

    /// Opens the server's groups, or the saved ones without them. A list that a later change has
    /// overtaken is dropped, as the next refresh brings a newer one.
    async fn hydrate(&self, server_groups: Option<FetchedGroups>, load_inbox: bool) {
        let keys = StorageKeys::new(&self.user_id());
        if load_inbox {
            let rows = self.read(&keys.bank_inbox()).await.unwrap_or_default();
            self.state().bank_inbox = rows;
        }
        let fetched_at = server_groups.as_ref().map(|fetched| fetched.version);
        let groups = match server_groups {
            Some(fetched) => fetched.groups,
            None => self
                .read::<Vec<GroupConfig>>(&keys.groups())
                .await
                .unwrap_or_default()
                .into_iter()
                .map(|mut g| {
                    g.members = g
                        .members
                        .into_iter()
                        .map(MemberProfile::normalized)
                        .collect();
                    g
                })
                .collect(),
        };
        let mut restored = Vec::new();
        for config in &groups {
            if let Some(engine) = self.restore_engine(&keys, config).await {
                restored.push((config.group_id.clone(), engine));
            }
        }
        {
            // Listed together with their engines, as other work can view the workspace at any time.
            let mut state = self.state();
            if fetched_at.is_some_and(|version| version != state.groups_version) {
                return;
            }
            for (id, (engine, readable)) in restored {
                if !readable {
                    state.unreadable.insert(id.clone());
                }
                state.engines.entry(id).or_insert(engine);
            }
            state.groups_version += 1;
            state.groups = groups;
            state.snapshots.clear();
        }
        if fetched_at.is_some() {
            self.save_groups().await;
        }
    }

    async fn fetch_groups(&self) -> Result<FetchedGroups, AppError> {
        let me = self.user_id();
        let version = self.state().groups_version;
        let body: Groups = self.get("/v1/groups").await?;
        let groups = body
            .groups
            .into_iter()
            .map(|g| GroupConfig::from_api(g, &me))
            .collect();
        Ok(FetchedGroups { groups, version })
    }

    async fn bootstrap(&self) -> Result<(), AppError> {
        if self.auth.bootstrap().await == AuthMode::Unauthenticated {
            self.state().reset();
            return Ok(());
        }
        let (groups, inbox_fetched) = join(self.fetch_groups(), self.refresh_bank_inbox()).await;
        let groups = groups.ok();
        let online = groups.is_some();
        self.hydrate(groups, !inbox_fetched).await;
        if online {
            self.pull_groups_behind(false).await?;
        }
        Ok(())
    }

    /// Opens the last user's workspace from this device alone, so a slow connection cannot hold it
    /// up. Returns whether there was one.
    async fn open_saved(&self) -> bool {
        if !self.auth.restore().await {
            return false;
        }
        let key = StorageKeys::new(&self.user_id()).groups();
        if self.read::<Vec<GroupConfig>>(&key).await.is_none() {
            return false;
        }
        self.hydrate(None, true).await;
        self.state().unverified = true;
        true
    }

    /// Asks the server who the user is, if the workspace was opened without doing so.
    async fn verify_user(&self) -> Result<(), AppError> {
        let _verifying = self.verifying.lock().await;
        if !self.state().unverified {
            return Ok(());
        }
        let opened_for = self.user_id();
        let mode = self.auth.verify().await?;
        if mode == AuthMode::Unauthenticated {
            self.state().reset();
        } else if self.user_id() != opened_for {
            self.state().reset();
            self.hydrate(None, true).await;
        }
        self.state().unverified = false;
        Ok(())
    }

    /// Loads the workspace on first use, from this device if it can. Concurrent callers wait for
    /// the same load.
    pub(crate) async fn ensure_initialized(&self) -> Result<(), AppError> {
        let mut initialized = self.initialized.lock().await;
        if !*initialized {
            if !self.open_saved().await {
                self.bootstrap().await?;
            }
            *initialized = true;
        }
        Ok(())
    }

    /// Opens the workspace the first time, and reloads it from the server after that.
    pub(crate) async fn load_workspace(&self) -> Result<Workspace, AppError> {
        if *self.initialized.lock().await {
            return self.reload().await;
        }
        self.ensure_initialized().await?;
        self.workspace().await
    }

    async fn reload(&self) -> Result<Workspace, AppError> {
        {
            let mut initialized = self.initialized.lock().await;
            *initialized = false;
            self.bootstrap().await?;
            self.state().unverified = false;
            *initialized = true;
        }
        self.workspace().await
    }

    pub(crate) async fn reset_and_reload(&self) -> Result<Workspace, AppError> {
        self.state().reset();
        self.reload().await
    }

    // --- Bank inbox ---

    /// Puts a dismissed row back in the inbox.
    pub(crate) async fn restore_bank_row(&self, bank_id: &str) -> Result<(), AppError> {
        let _sending = self.dismissals.lock().await;
        let key = StorageKeys::new(&self.user_id()).bank_dismissals();
        let mut queued: Vec<String> = self.read(&key).await.unwrap_or_default();
        if queued.iter().any(|id| id == bank_id) {
            // The server has not heard of the dismissal, so there is nothing to undo there.
            queued.retain(|id| id != bank_id);
            self.save(&key, &queued).await;
        } else {
            let path = format!("/v1/bank-inbox/{}/restore", api::segment(bank_id));
            self.send("POST", &path, None::<&()>, 0).await?;
        }
        {
            let mut state = self.state();
            let at = state.dismissed_rows.iter().position(|r| r.id == bank_id);
            if let Some(row) = at.map(|i| state.dismissed_rows.remove(i))
                && state.bank_inbox.iter().all(|r| r.id != bank_id)
            {
                // Newest first, as the server lists them.
                let i = state
                    .bank_inbox
                    .partition_point(|r| r.iso_date > row.iso_date);
                state.bank_inbox.insert(i, row);
            }
        }
        self.save_bank_inbox().await;
        Ok(())
    }

    /// Sends dismissals the server has not confirmed and returns those still waiting.
    pub(crate) async fn send_bank_dismissals(&self, added: Option<&str>) -> Vec<String> {
        let _sending = self.dismissals.lock().await;
        let key = StorageKeys::new(&self.user_id()).bank_dismissals();
        let mut queued: Vec<String> = self.read(&key).await.unwrap_or_default();
        if let Some(id) = added
            && !queued.iter().any(|q| q == id)
        {
            queued.push(id.to_owned());
            self.save(&key, &queued).await;
        }
        if queued.is_empty() {
            return queued;
        }
        let mut waiting = Vec::new();
        for id in queued {
            let path = format!("/v1/bank-inbox/{}/dismiss", api::segment(&id));
            match self.send("POST", &path, None::<&()>, 0).await {
                Ok(_) => {}
                // A row the server no longer has needs no dismissing.
                Err(e) if e.kind == ErrorKind::ApiRejected && e.status == Some(404) => {}
                Err(e) => {
                    self.platform
                        .warn(&format!("Failed to dismiss bank transaction {id}: {e}"));
                    waiting.push(id);
                }
            }
        }
        if waiting.is_empty() {
            self.remove(&key).await;
        } else {
            self.save(&key, &waiting).await;
        }
        waiting
    }

    pub(crate) async fn replace_bank_inbox(&self, rows: Vec<api::BankRow>, waiting: &[String]) {
        self.state().bank_inbox = rows
            .into_iter()
            .filter(|r| !waiting.contains(&r.id))
            .map(Into::into)
            .collect();
        self.save_bank_inbox().await;
    }

    /// Returns whether the server answered.
    async fn refresh_bank_inbox(&self) -> bool {
        let waiting = self.send_bank_dismissals(None).await;
        match self.get::<BankInbox>("/v1/bank-inbox").await {
            Ok(inbox) => {
                self.replace_bank_inbox(inbox.transactions, &waiting).await;
                true
            }
            Err(e) => {
                self.platform
                    .warn(&format!("Failed to refresh bank inbox: {e}"));
                false
            }
        }
    }

    // --- Syncing ---

    /// The next sync request of a group, with the sequence number it starts from.
    fn sync_request(&self, group_id: &str, pull_only: bool) -> Result<(i64, String), AppError> {
        let mut state = self.state();
        let engine = state.engine(group_id)?;
        let mut request = engine.sync_request_ref();
        let no_links = BTreeMap::new();
        if pull_only {
            request.commands = &[];
            request.bank_links = &no_links;
        }
        Ok((request.last_seq, serde_json::to_string(&request)?))
    }

    /// Applies one page of a sync and returns whether to ask for another.
    async fn apply_page(
        &self,
        group_id: &str,
        epoch: u64,
        from_seq: i64,
        response: SyncResponse,
    ) -> Result<bool, AppError> {
        let _changing = self.changes.lock().await;
        let has_more = response.has_more;
        let advanced = {
            let mut state = self.state();
            if state.epoch != epoch {
                return Err(AppError::new(ErrorKind::Network, Problem::AccountChanged));
            }
            let engine = state.engine(group_id)?;
            engine.apply_sync_response(response)?;
            engine.committed.last_seq > from_seq
        };
        self.save_engine(&self.user_id(), group_id).await;
        Ok(has_more && advanced)
    }

    pub(crate) async fn sync_group(&self, group_id: &str, pull_only: bool) -> Result<(), AppError> {
        let turn = Arc::clone(
            lock(&self.group_syncs)
                .entry(group_id.to_owned())
                .or_default(),
        );
        let _syncing = turn.lock().await;
        let (epoch, splits_bank_rows) = {
            let mut state = self.state();
            let epoch = state.epoch;
            let engine = state.engine(group_id)?;
            let splits = !pull_only && engine.pending_bank_tx_ids().next().is_some();
            (epoch, splits)
        };
        let path = format!("/v1/groups/{}/sync", api::segment(group_id));
        loop {
            let (from_seq, body) = self.sync_request(group_id, pull_only)?;
            let mut request = api::request("POST", &path, self.auth.headers().await, None::<&()>)?;
            request.body = Some(body);
            let response = api::send(&*self.platform, request, SYNC_RETRIES).await?;
            let page = api::decode(&response)?;
            if !self.apply_page(group_id, epoch, from_seq, page).await? {
                break;
            }
        }
        // Brings back any row whose split the server rejected.
        if splits_bank_rows {
            self.refresh_bank_inbox().await;
        }
        Ok(())
    }

    async fn pull_groups_behind(&self, pull_only: bool) -> Result<(), AppError> {
        let behind: Vec<String> = {
            let state = self.state();
            state
                .groups
                .iter()
                .filter(|g| {
                    state
                        .engines
                        .get(&g.group_id)
                        .is_some_and(|e| e.committed.last_seq < g.server_seq)
                })
                .map(|g| g.group_id.clone())
                .collect()
        };
        let pulls: Vec<_> = behind
            .iter()
            .map(|id| async move {
                match self.sync_group(id, pull_only).await {
                    Err(e) if e.kind != ErrorKind::Unauthenticated => {
                        self.platform
                            .warn(&format!("Failed to pull updates for group {id}: {e}"));
                        Ok(())
                    }
                    result => result,
                }
            })
            .collect();
        stream::iter(pulls)
            .buffer_unordered(CONCURRENT_GROUPS)
            .try_collect()
            .await
    }

    pub(crate) async fn sync_all_groups(&self) -> Result<Workspace, AppError> {
        self.ensure_initialized().await?;
        self.verify_user().await?;
        let (server_groups, _) = join(self.fetch_groups(), self.refresh_bank_inbox()).await;
        let online = server_groups.is_ok();
        if let Ok(groups) = server_groups {
            self.hydrate(Some(groups), false).await;
        }
        let to_sync: Vec<String> = {
            let state = self.state();
            state
                .groups
                .iter()
                .filter(|g| {
                    !online
                        || state.engines.get(&g.group_id).is_some_and(|e| {
                            e.pending_count() > 0 || e.committed.last_seq < g.server_seq
                        })
                })
                .map(|g| g.group_id.clone())
                .collect()
        };
        let syncs: Vec<_> = to_sync
            .iter()
            .map(|id| async move {
                match self.sync_group(id, false).await {
                    Err(e) if lost_group(&e) => {
                        self.platform.warn(&format!("Lost group {id}: {e}"));
                        self.unlist_group(id).await;
                        Ok(())
                    }
                    result => result,
                }
            })
            .collect();
        stream::iter(syncs)
            .buffer_unordered(CONCURRENT_GROUPS)
            .try_collect::<()>()
            .await?;
        self.workspace().await
    }

    /// Pulls what changed on the server without sending local changes.
    pub(crate) async fn refresh_workspace(&self) -> Result<Workspace, AppError> {
        self.ensure_initialized().await?;
        if let Err(e) = self.verify_user().await {
            self.platform
                .warn(&format!("Failed to check who is signed in: {e}"));
            return self.workspace().await;
        }
        let (server_groups, _) = join(self.fetch_groups(), self.refresh_bank_inbox()).await;
        match server_groups {
            Ok(groups) => {
                self.hydrate(Some(groups), false).await;
                self.pull_groups_behind(true).await?;
            }
            Err(e) if e.kind == ErrorKind::Unauthenticated => return Err(e),
            Err(e) => self
                .platform
                .warn(&format!("Failed to refresh groups: {e}")),
        }
        self.workspace().await
    }

    // --- Viewing ---

    /// The workspace to render, rebuilding only groups that changed.
    pub(crate) async fn workspace(&self) -> Result<Workspace, AppError> {
        let _changing = self.changes.lock().await;
        let user = self.auth.user();
        let auth = self.auth.view();
        let mut state = self.state();
        let state = &mut *state;
        if state.snapshot_user != user.user_id {
            state.snapshots.clear();
            state.snapshot_user.clone_from(&user.user_id);
        }
        let mut groups = Vec::with_capacity(state.groups.len());
        for config in &state.groups {
            let id = &config.group_id;
            let snapshot = if let Some(cached) = state.snapshots.get(id) {
                Arc::clone(cached)
            } else {
                let engine = state
                    .engines
                    .get(id)
                    .ok_or_else(|| AppError::bug(format!("Missing local state for group {id}")))?;
                let built = Arc::new(project(config, engine, &user.user_id, &self.labels));
                state.snapshots.insert(id.clone(), Arc::clone(&built));
                built
            };
            groups.push(snapshot);
        }
        // The server lists a row until its split syncs, so hide it here meanwhile.
        let splitting: HashSet<String> = state
            .engines
            .values()
            .flat_map(GroupSyncEngine::pending_bank_tx_ids)
            .map(|id| id.to_string())
            .collect();
        Ok(Workspace {
            current_user_id: user.user_id.clone(),
            current_user: user,
            auth,
            bank_inbox: state
                .bank_inbox
                .iter()
                .filter(|row| !splitting.contains(&row.id))
                .cloned()
                .collect(),
            total_pending_count: groups.iter().map(|g| g.pending_count).sum(),
            total_failed_count: groups.iter().map(|g| g.failed_items.len()).sum(),
            unreadable_group_ids: state.unreadable.iter().cloned().collect(),
            groups,
        })
    }
}

fn new_engine(config: &GroupConfig) -> Result<GroupSyncEngine, AppError> {
    Ok(GroupSyncEngine::new(
        Uuid::parse_str(&config.group_id)?,
        parse_currency(&config.base_currency)?,
    ))
}
