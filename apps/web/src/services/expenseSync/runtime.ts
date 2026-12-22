import { Duration, Effect, Exit, Option, Ref, Schema, Semaphore } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { Api } from "#/api/generated.ts";
import { AuthService } from "#/services/AuthService.ts";
import { ExpenseSyncError, LocalStateError, withSyncRetry } from "#/services/expenseSync/errors.ts";
import {
  BankInboxSchema,
  emptySyncState,
  extractGroupSnapshot,
  GroupListSchema,
  ignoreWithWarning,
  MAX_STATEMENT_UPLOAD_BYTES,
  normalizeMemberProfile,
  type SyncState,
  storageKeysFor,
} from "#/services/expenseSync/mappers.ts";
import { loadLedgerCore } from "#/state/ledgerCore.ts";
import type { GroupConfig, GroupSnapshot, WorkspaceSnapshot } from "#/state/ledgerSelectors.ts";
import { WasmGroupClient } from "#/wasm/jgexpenses_core_wasm.js";

export const makeSyncRuntime = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;
  const kv = yield* KeyValueStore.KeyValueStore;
  const auth = yield* AuthService;
  const groupListStore = KeyValueStore.toSchemaStore(kv, GroupListSchema);
  const bankInboxStore = KeyValueStore.toSchemaStore(kv, BankInboxSchema);
  const bankDismissalsStore = KeyValueStore.toSchemaStore(kv, Schema.Array(Schema.String));
  const stateRef = yield* Ref.make<SyncState>(emptySyncState);
  const wasmMutex = yield* Semaphore.make(1);
  const withWasmLock = <A, E, R>(eff: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    wasmMutex.withPermit(eff);
  const bankDismissalsMutex = yield* Semaphore.make(1);
  const groupSyncLocks = new Map<string, Semaphore.Semaphore>();
  const withGroupSyncLock = <A, E, R>(
    groupId: string,
    eff: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E, R> => {
    let lock = groupSyncLocks.get(groupId);
    if (!lock) {
      lock = Semaphore.makeUnsafe(1);
      groupSyncLocks.set(groupId, lock);
    }
    return lock.withPermit(eff);
  };

  const ensureWasmReady = yield* Effect.cachedWithTTL(
    Effect.tryPromise({
      try: () => loadLedgerCore(),
      catch: (e) =>
        new ExpenseSyncError({
          reason: new LocalStateError({
            message: `WASM init failed: ${String(e)}`,
            cause: e,
          }),
        }),
    }),
    (exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero),
  );

  const trySync = <A>(fn: () => A): Effect.Effect<A, ExpenseSyncError> =>
    Effect.try({
      try: fn,
      catch: (e) =>
        new ExpenseSyncError({
          reason: new LocalStateError({ message: String(e), cause: e }),
        }),
    });

  const currentUserIdEffect: Effect.Effect<string> = auth.getState.pipe(
    Effect.map((s) => s.currentUser.userId),
  );

  const persistGroupList = (userId: string): Effect.Effect<void> =>
    Ref.get(stateRef).pipe(
      Effect.flatMap((s) => groupListStore.set(storageKeysFor(userId).groupsList, s.activeGroups)),
      ignoreWithWarning("Failed to persist group list"),
    );

  const persistGroupClient = (userId: string, groupId: string): Effect.Effect<void> =>
    Ref.get(stateRef).pipe(
      Effect.flatMap((s) => {
        const client = s.clients.get(groupId);
        if (!client) return Effect.void;
        return Effect.try({
          try: () => client.to_snapshot_json(),
          catch: (e) => e,
        }).pipe(
          Effect.flatMap((json) => kv.set(`${storageKeysFor(userId).groupPrefix}${groupId}`, json)),
          ignoreWithWarning(`Failed to persist WASM snapshot for group ${groupId}`),
        );
      }),
    );

  const persistBankInbox = (userId: string): Effect.Effect<void> =>
    Ref.get(stateRef).pipe(
      Effect.flatMap((s) => bankInboxStore.set(storageKeysFor(userId).bankInbox, s.bankInbox)),
      ignoreWithWarning("Failed to persist bank inbox"),
    );

  /** Saves a group's client and drops the snapshot built from its previous state. */
  const saveGroup = (userId: string, groupId: string): Effect.Effect<void> =>
    Ref.update(stateRef, (s) => {
      if (!s.snapshots.has(groupId)) return s;
      const snapshots = new Map(s.snapshots);
      snapshots.delete(groupId);
      return { ...s, snapshots };
    }).pipe(Effect.andThen(persistGroupClient(userId, groupId)));

  const loadGroupConfigs = (
    userId: string,
    keys: ReturnType<typeof storageKeysFor>,
    serverGroups: readonly GroupConfig[] | null,
  ): Effect.Effect<void> =>
    Effect.gen(function* () {
      if (serverGroups !== null) {
        yield* Ref.update(stateRef, (s) => ({
          ...s,
          activeGroups: [...serverGroups],
          snapshots: new Map(),
        }));
        yield* persistGroupList(userId);
        return;
      }
      const listOpt = yield* groupListStore.get(keys.groupsList).pipe(
        Effect.tapError((err) =>
          Effect.logWarning(`Failed to read cached group list: ${String(err)}`),
        ),
        Effect.orElseSucceed(() => Option.none()),
      );
      yield* Ref.update(stateRef, (s) => ({
        ...s,
        activeGroups: Option.isSome(listOpt)
          ? listOpt.value.map((cfg) => ({
              ...cfg,
              members: cfg.members.map(normalizeMemberProfile),
            }))
          : [],
        snapshots: new Map(),
      }));
    });

  /** Reads a saved client, or `null` if the group has none. */
  const readSavedClient = (
    keys: ReturnType<typeof storageKeysFor>,
    groupId: string,
  ): Effect.Effect<WasmGroupClient | null, unknown> =>
    Effect.gen(function* () {
      const saved = yield* kv.get(`${keys.groupPrefix}${groupId}`);
      if (!saved) return null;
      return yield* trySync(() => WasmGroupClient.from_snapshot_json(saved)).pipe(
        Effect.tapError(() =>
          kv
            .set(`${keys.unreadableGroupPrefix}${groupId}`, saved)
            .pipe(ignoreWithWarning(`Failed to set aside saved group ${groupId}`)),
        ),
      );
    });

  const restoreOrCreateClient = (
    keys: ReturnType<typeof storageKeysFor>,
    { groupId, baseCurrency }: GroupConfig,
  ): Effect.Effect<void> =>
    Effect.gen(function* () {
      if ((yield* Ref.get(stateRef)).clients.has(groupId)) return;
      const saved = yield* readSavedClient(keys, groupId).pipe(
        Effect.tapError((err) =>
          Effect.logWarning(`Failed to read saved group ${groupId}: ${String(err)}`),
        ),
        Effect.option,
      );
      // A new client is empty, so the next sync reloads the whole group from the server.
      const client = Option.getOrNull(saved) ?? new WasmGroupClient(groupId, baseCurrency);
      yield* Ref.update(stateRef, (s) =>
        s.clients.has(groupId)
          ? s
          : {
              ...s,
              clients: new Map(s.clients).set(groupId, client),
              unreadableGroupIds: Option.isNone(saved)
                ? new Set(s.unreadableGroupIds).add(groupId)
                : s.unreadableGroupIds,
            },
      );
    });

  const hydrateLocalForUser = (
    userId: string,
    serverGroups: readonly GroupConfig[] | null,
    opts?: { readonly skipBankInbox?: boolean },
  ): Effect.Effect<void> =>
    Effect.gen(function* () {
      const keys = storageKeysFor(userId);
      if (!opts?.skipBankInbox) {
        const inboxOpt = yield* bankInboxStore.get(keys.bankInbox).pipe(
          Effect.tapError((err) =>
            Effect.logWarning(`Failed to read cached bank inbox: ${String(err)}`),
          ),
          Effect.orElseSucceed(() => Option.none()),
        );
        yield* Ref.update(stateRef, (s) => ({
          ...s,
          bankInbox: Option.isSome(inboxOpt)
            ? inboxOpt.value.map((t) => ({
                ...t,
                currency: t.currency ?? "GBP",
              }))
            : [],
        }));
      }
      yield* loadGroupConfigs(userId, keys, serverGroups);

      const { activeGroups } = yield* Ref.get(stateRef);
      yield* Effect.forEach(activeGroups, (cfg) => restoreOrCreateClient(keys, cfg), {
        concurrency: 6,
        discard: true,
      });
    });

  const authedHttp = HttpClient.mapRequestEffect(http, (req) =>
    auth.getHeaders.pipe(Effect.map((headers) => HttpClientRequest.setHeaders(req, headers))),
  );
  const authedApi = yield* HttpApiClient.makeWith(Api, { httpClient: authedHttp });
  const syncApi = yield* HttpApiClient.makeWith(Api, {
    httpClient: withSyncRetry(authedHttp),
  });

  const getGroupAndClient = (
    groupId: string,
  ): Effect.Effect<
    { readonly cfg: GroupConfig; readonly client: WasmGroupClient },
    ExpenseSyncError
  > =>
    Ref.get(stateRef).pipe(
      Effect.flatMap((s) => {
        const cfg = s.activeGroups.find((g) => g.groupId === groupId);
        const client = s.clients.get(groupId);
        if (!cfg || !client) {
          return Effect.fail(
            new ExpenseSyncError({
              reason: new LocalStateError({ message: `Unknown group ${groupId}` }),
            }),
          );
        }
        return Effect.succeed({ cfg, client });
      }),
    );

  /**
   * Applies one local change to a group and saves it. `change` runs alone, so a sync
   * response can never land halfway through it.
   */
  const changeGroup = <A>(
    groupId: string,
    change: (client: WasmGroupClient, userId: string, cfg: GroupConfig) => A,
  ): Effect.Effect<A, ExpenseSyncError> =>
    withWasmLock(
      Effect.gen(function* () {
        const userId = yield* currentUserIdEffect;
        const { cfg, client } = yield* getGroupAndClient(groupId);
        return yield* trySync(() => change(client, userId, cfg)).pipe(
          Effect.ensuring(saveGroup(userId, groupId)),
        );
      }),
    );

  const buildSnapshotOnly: Effect.Effect<WorkspaceSnapshot, ExpenseSyncError> = withWasmLock(
    Effect.gen(function* () {
      const { currentUser, auth: authState } = yield* auth.getState;
      const { activeGroups, bankInbox, clients, snapshots, snapshotUserId, unreadableGroupIds } =
        yield* Ref.get(stateRef);
      const userChanged = snapshotUserId !== currentUser.userId;
      const baseSnapshots = userChanged ? new Map<string, GroupSnapshot>() : snapshots;
      const nextSnapshots = new Map<string, GroupSnapshot>();
      let extractedAny = userChanged;

      const groups = yield* Effect.all(
        activeGroups.map((cfg) => {
          const cached = baseSnapshots.get(cfg.groupId);
          if (cached !== undefined) {
            nextSnapshots.set(cfg.groupId, cached);
            return Effect.succeed(cached);
          }
          const client = clients.get(cfg.groupId);
          if (!client) {
            return Effect.fail(
              new ExpenseSyncError({
                reason: new LocalStateError({
                  message: `Missing local state for group ${cfg.groupId}`,
                }),
              }),
            );
          }
          extractedAny = true;
          return extractGroupSnapshot(cfg, client, currentUser.userId).pipe(
            Effect.tap((snap) =>
              Effect.sync(() => {
                nextSnapshots.set(cfg.groupId, snap);
              }),
            ),
          );
        }),
      );

      if (extractedAny || nextSnapshots.size !== baseSnapshots.size) {
        yield* Ref.update(stateRef, (s) => ({
          ...s,
          snapshots: nextSnapshots,
          snapshotUserId: currentUser.userId,
        }));
      }

      // The server lists a row until its split syncs, so hide it here meanwhile.
      const splitting = new Set(
        [...clients.values()].flatMap((client) => client.pending_bank_tx_ids()),
      );

      return {
        currentUserId: currentUser.userId,
        currentUser,
        auth: authState,
        groups,
        bankInbox: bankInbox.filter((row) => !splitting.has(row.id)),
        totalPendingCount: groups.reduce((acc, g) => acc + g.pendingCount, 0),
        totalFailedCount: groups.reduce((acc, g) => acc + g.failedItems.length, 0),
        unreadableGroupIds: [...unreadableGroupIds],
      };
    }),
  );

  const readUploadText = (file: File, what: string) =>
    file.size === 0 || file.size > MAX_STATEMENT_UPLOAD_BYTES
      ? Effect.fail(
          new ExpenseSyncError({
            reason: new LocalStateError({
              message: `${what} must be between 1 byte and 5 MB.`,
            }),
          }),
        )
      : Effect.tryPromise({
          try: () => file.text(),
          catch: (e) =>
            new ExpenseSyncError({
              reason: new LocalStateError({
                message: `Failed to read ${what.toLowerCase()} file: ${String(e)}`,
                cause: e,
              }),
            }),
        });

  return {
    kv,
    auth,
    bankDismissalsStore,
    bankDismissalsMutex,
    stateRef,
    withWasmLock,
    withGroupSyncLock,
    ensureWasmReady,
    trySync,
    currentUserIdEffect,
    persistGroupList,
    persistBankInbox,
    saveGroup,
    hydrateLocalForUser,
    authedApi,
    syncApi,
    getGroupAndClient,
    changeGroup,
    buildSnapshotOnly,
    readUploadText,
  };
});

export type SyncRuntime = Effect.Success<typeof makeSyncRuntime>;
