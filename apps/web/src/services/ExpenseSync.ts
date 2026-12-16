import { Context, Data, Effect, Layer, Option, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { make as makeApiClient, SyncRequest } from "../api/generated.ts";
import {
  BankTransaction,
  type GroupConfig,
  GroupConfigSchema,
  type GroupInviteInfo,
  type GroupSnapshot,
  type MemberProfile,
  projectGroupSnapshot,
  WasmGroupSnapshotSchema,
  type WorkspaceSnapshot,
} from "../state/ledgerSelectors.ts";
import initWasm, { WasmGroupClient } from "../wasm/jgexpenses_core_wasm.js";
import { AuthService, DEV_DEFAULT_USER_ID } from "./AuthService.ts";

export {
  BankTransaction,
  BreakdownLine,
  GroupInviteInfo,
  GroupSnapshot,
  LedgerEntry,
  MemberBalance,
  ShareSummary,
  WorkspaceSnapshot,
} from "../state/ledgerSelectors.ts";

export class ExpenseSyncError extends Data.TaggedError("ExpenseSyncError")<{
  readonly reason: string;
}> {}

const decodeWasmGroupSnapshot = Schema.decodeUnknownEffect(
  Schema.fromJsonString(WasmGroupSnapshotSchema),
);
const decodeSyncRequest = Schema.decodeUnknownEffect(Schema.fromJsonString(SyncRequest));
const WasmRecordedEventSchema = Schema.Struct({
  kind: Schema.optional(
    Schema.Struct({
      expense_id: Schema.optional(Schema.String),
    }),
  ),
});
const decodeWasmRecordedEvent = Schema.decodeUnknownEffect(
  Schema.fromJsonString(WasmRecordedEventSchema),
);

const GroupListSchema = Schema.Array(GroupConfigSchema);
const BankInboxSchema = Schema.Array(BankTransaction);

export const CURRENT_USER_ID = DEV_DEFAULT_USER_ID;

const computeInitials = (name: string): string => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "??";
  if (parts.length === 1) return (parts[0] ?? "").slice(0, 2).toUpperCase();
  return `${parts[0]?.[0] ?? ""}${parts[parts.length - 1]?.[0] ?? ""}`.toUpperCase();
};

const toMemberProfile = (
  member: { readonly user_id: string; readonly display_name: string; readonly email: string },
  currentUserId: string,
): MemberProfile => {
  const isMe = member.user_id === currentUserId;
  return {
    userId: member.user_id,
    name: isMe ? "You" : member.display_name,
    fullName: member.display_name,
    email: member.email,
    initials: computeInitials(member.display_name),
    isMe,
  };
};

const toGroupConfig = (
  api: {
    readonly group_id: string;
    readonly name: string;
    readonly base_currency: string;
    readonly current_seq?: number;
    readonly members: readonly {
      readonly user_id: string;
      readonly display_name: string;
      readonly email: string;
    }[];
  },
  currentUserId: string,
): GroupConfig => ({
  groupId: api.group_id,
  name: api.name,
  baseCurrency: api.base_currency,
  serverSeq: api.current_seq ?? 0,
  members: api.members.map((m) => toMemberProfile(m, currentUserId)),
});

const storageKeysFor = (userId: string) => ({
  groupsList: `jgexpenses:v4:${userId}:groups`,
  groupPrefix: `jgexpenses:v4:${userId}:group:`,
  bankInbox: `jgexpenses:v4:${userId}:bank-inbox`,
});

const extractGroupSnapshot = (
  cfg: GroupConfig,
  client: WasmGroupClient,
  currentUserId: string,
): Effect.Effect<GroupSnapshot, ExpenseSyncError> =>
  Effect.try({
    try: () => client.snapshot_json(),
    catch: (e) => new ExpenseSyncError({ reason: String(e) }),
  }).pipe(
    Effect.flatMap((snapshotJson) =>
      decodeWasmGroupSnapshot(snapshotJson).pipe(
        Effect.mapError(
          (e) => new ExpenseSyncError({ reason: `Invalid WASM state: ${e.message}` }),
        ),
        Effect.map((snap) => projectGroupSnapshot(cfg, snap, currentUserId)),
      ),
    ),
  );

const extractApiErrorMessage = (err: unknown): string | null => {
  if (!err || typeof err !== "object" || !("cause" in err)) return null;
  const cause = (err as { cause?: unknown }).cause;
  if (!cause || typeof cause !== "object" || !("error" in cause)) return null;
  const apiError = (cause as { error?: unknown }).error;
  return typeof apiError === "string" && apiError.length > 0 ? apiError : null;
};

const toSyncError = (err: unknown): ExpenseSyncError => {
  const apiError = extractApiErrorMessage(err);
  if (apiError !== null) return new ExpenseSyncError({ reason: apiError });
  return new ExpenseSyncError({ reason: err instanceof Error ? err.message : String(err) });
};

export class ExpenseSync extends Context.Service<
  ExpenseSync,
  {
    readonly loadWorkspace: Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    readonly resetAndReloadWorkspace: Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    recordExpense(input: {
      readonly groupId: string;
      readonly paidBy: string;
      readonly description: string;
      readonly amountMinor: number;
      readonly currency: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    recordSettlement(input: {
      readonly groupId: string;
      readonly fromUserId: string;
      readonly toUserId: string;
      readonly amountMinor: number;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    splitBankTransaction(input: {
      readonly bankId: string;
      readonly groupId: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    dismissBankTransaction(input: {
      readonly bankId: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    syncGroup(input: {
      readonly groupId: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    readonly syncAllGroups: Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    createGroup(input: {
      readonly name: string;
      readonly baseCurrency: string;
    }): Effect.Effect<
      { readonly workspace: WorkspaceSnapshot; readonly groupId: string },
      ExpenseSyncError
    >;
    createInvite(input: {
      readonly groupId: string;
    }): Effect.Effect<GroupInviteInfo, ExpenseSyncError>;
    addMemberByEmail(input: {
      readonly groupId: string;
      readonly email: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    joinByInvite(input: {
      readonly code: string;
    }): Effect.Effect<
      { readonly workspace: WorkspaceSnapshot; readonly groupId: string },
      ExpenseSyncError
    >;
  }
>()("app/ExpenseSync") {
  static readonly layerWasm = Layer.effect(
    ExpenseSync,
    Effect.gen(function* () {
      const http = yield* HttpClient.HttpClient;
      const kv = yield* KeyValueStore.KeyValueStore;
      const auth = yield* AuthService;
      const groupListStore = KeyValueStore.toSchemaStore(kv, GroupListSchema);
      const bankInboxStore = KeyValueStore.toSchemaStore(kv, BankInboxSchema);
      const clients = new Map<string, WasmGroupClient>();
      let wasmReady = false;
      let initialized = false;
      let activeGroups: GroupConfig[] = [];
      let bankInbox: BankTransaction[] = [];

      const ensureWasmReady = Effect.tryPromise({
        try: async () => {
          if (!wasmReady) {
            await initWasm();
            wasmReady = true;
          }
        },
        catch: (e) => new ExpenseSyncError({ reason: `WASM init failed: ${String(e)}` }),
      });

      const currentUserIdEffect: Effect.Effect<string> = auth.getState.pipe(
        Effect.map((s) => s.currentUser.userId),
      );

      const persistGroupList = (userId: string): Effect.Effect<void> =>
        groupListStore.set(storageKeysFor(userId).groupsList, activeGroups).pipe(Effect.ignore);

      const persistGroupClient = (userId: string, groupId: string): Effect.Effect<void> => {
        const client = clients.get(groupId);
        if (!client) return Effect.void;
        return Effect.try({
          try: () => client.to_snapshot_json(),
          catch: () => undefined,
        }).pipe(
          Effect.flatMap((json) => kv.set(`${storageKeysFor(userId).groupPrefix}${groupId}`, json)),
          Effect.ignore,
        );
      };

      const persistBankInbox = (userId: string): Effect.Effect<void> =>
        bankInboxStore.set(storageKeysFor(userId).bankInbox, bankInbox).pipe(Effect.ignore);

      const loadGroupConfigs = (
        userId: string,
        keys: ReturnType<typeof storageKeysFor>,
        serverGroups: readonly GroupConfig[] | null,
      ): Effect.Effect<void> =>
        Effect.gen(function* () {
          if (serverGroups !== null) {
            activeGroups = [...serverGroups];
            yield* persistGroupList(userId);
            return;
          }
          const listOpt = yield* groupListStore
            .get(keys.groupsList)
            .pipe(Effect.orElseSucceed(() => Option.none()));
          activeGroups = Option.isSome(listOpt) ? [...listOpt.value] : [];
        });

      const tryRestoreClient = (savedClient: string | undefined): WasmGroupClient | null => {
        if (!savedClient) return null;
        try {
          return WasmGroupClient.from_snapshot_json(savedClient);
        } catch {
          return null;
        }
      };

      const restoreOrCreateClient = (
        userId: string,
        keys: ReturnType<typeof storageKeysFor>,
        cfg: GroupConfig,
      ): Effect.Effect<void> =>
        Effect.gen(function* () {
          if (clients.has(cfg.groupId)) return;
          const savedClient = yield* kv
            .get(`${keys.groupPrefix}${cfg.groupId}`)
            .pipe(Effect.orElseSucceed(() => undefined));
          const restored = tryRestoreClient(savedClient);
          if (restored) {
            clients.set(cfg.groupId, restored);
            return;
          }
          clients.set(cfg.groupId, new WasmGroupClient(cfg.groupId, cfg.baseCurrency));
          yield* persistGroupClient(userId, cfg.groupId);
        });

      const hydrateLocalForUser = (
        userId: string,
        serverGroups: readonly GroupConfig[] | null,
      ): Effect.Effect<void> =>
        Effect.gen(function* () {
          const keys = storageKeysFor(userId);
          const inboxOpt = yield* bankInboxStore
            .get(keys.bankInbox)
            .pipe(Effect.orElseSucceed(() => Option.none()));
          bankInbox = Option.isSome(inboxOpt) ? [...inboxOpt.value] : [];
          yield* loadGroupConfigs(userId, keys, serverGroups);

          for (const cfg of activeGroups) {
            yield* restoreOrCreateClient(userId, keys, cfg);
          }
        });

      const authedApi = makeApiClient(http, {
        transformClient: (client) =>
          auth.getHeaders.pipe(
            Effect.map((headers) =>
              HttpClient.mapRequest(client, (req) => HttpClientRequest.setHeaders(req, headers)),
            ),
          ),
      });

      const trySync = <A>(fn: () => A): Effect.Effect<A, ExpenseSyncError> =>
        Effect.try({
          try: fn,
          catch: (e) => new ExpenseSyncError({ reason: String(e) }),
        });

      const findGroupAndClient = (
        groupId: string,
      ): { readonly cfg: GroupConfig; readonly client: WasmGroupClient } => {
        const cfg = activeGroups.find((g) => g.groupId === groupId);
        const client = clients.get(groupId);
        if (!cfg || !client) throw new Error(`Unknown group ${groupId}`);
        return { cfg, client };
      };

      const syncOneGroup = (groupId: string): Effect.Effect<void, ExpenseSyncError> =>
        Effect.gen(function* () {
          const client = yield* trySync(() => {
            const found = clients.get(groupId);
            if (!found) throw new Error(`Unknown group ${groupId}`);
            return found;
          });
          const payload = yield* trySync(() => client.build_sync_request_json()).pipe(
            Effect.flatMap((json) =>
              decodeSyncRequest(json).pipe(
                Effect.mapError(
                  (e) => new ExpenseSyncError({ reason: `Invalid sync request: ${e.message}` }),
                ),
              ),
            ),
          );
          const resp = yield* authedApi
            .syncGroup(groupId, { payload })
            .pipe(Effect.mapError(toSyncError));
          yield* trySync(() => client.apply_sync_response_json(JSON.stringify(resp)));
          const uid = yield* currentUserIdEffect;
          yield* persistGroupClient(uid, groupId);
        });

      const refreshBankInboxFromServer = authedApi.listBankInbox(undefined).pipe(
        Effect.mapError(toSyncError),
        Effect.flatMap((payload) => {
          bankInbox = payload.transactions.map((t) => ({
            id: t.id,
            isoDate: t.iso_date,
            merchant: t.merchant,
            bank: t.bank,
            amountMinor: t.amount_minor,
          }));
          return currentUserIdEffect.pipe(Effect.flatMap(persistBankInbox));
        }),
        Effect.ignore,
      );

      const fetchServerGroups = currentUserIdEffect.pipe(
        Effect.flatMap((uid) =>
          authedApi.listGroups(undefined).pipe(
            Effect.mapError(toSyncError),
            Effect.map((payload) => payload.groups.map((g) => toGroupConfig(g, uid))),
          ),
        ),
      );

      const pullGroupsBehindServer = Effect.gen(function* () {
        for (const cfg of activeGroups) {
          const client = clients.get(cfg.groupId);
          if (client && cfg.serverSeq > 0 && Number(client.last_seq()) < cfg.serverSeq) {
            yield* syncOneGroup(cfg.groupId).pipe(Effect.ignore);
          }
        }
      });

      const bootstrapWorkspace = Effect.gen(function* () {
        yield* ensureWasmReady;
        const session = yield* auth.bootstrap;

        if (session.mode === "unauthenticated") {
          activeGroups = [];
          bankInbox = [];
          clients.clear();
          initialized = true;
          return;
        }

        const serverGroupsOpt = yield* fetchServerGroups.pipe(Effect.option);
        const serverGroups = Option.isSome(serverGroupsOpt) ? serverGroupsOpt.value : null;

        yield* hydrateLocalForUser(session.currentUser.userId, serverGroups);

        if (serverGroups !== null) {
          yield* pullGroupsBehindServer;
          yield* refreshBankInboxFromServer;
        }

        initialized = true;
      });

      const ensureInitialized = Effect.suspend(() =>
        initialized ? ensureWasmReady : bootstrapWorkspace,
      );

      const buildSnapshotOnly: Effect.Effect<WorkspaceSnapshot, ExpenseSyncError> = Effect.gen(
        function* () {
          const { currentUser, auth: authState } = yield* auth.getState;
          const groups = yield* Effect.all(
            activeGroups.map((cfg) => {
              const client = clients.get(cfg.groupId);
              if (!client) {
                return Effect.fail(
                  new ExpenseSyncError({ reason: `Missing group ${cfg.groupId}` }),
                );
              }
              return extractGroupSnapshot(cfg, client, currentUser.userId);
            }),
          );
          return {
            currentUserId: currentUser.userId,
            currentUser,
            auth: authState,
            groups,
            bankInbox: [...bankInbox],
            totalPendingCount: groups.reduce((acc, g) => acc + g.pendingCount, 0),
          };
        },
      );

      const loadWorkspace = bootstrapWorkspace.pipe(Effect.flatMap(() => buildSnapshotOnly));

      const resetAndReloadWorkspace = Effect.sync(() => {
        clients.clear();
        activeGroups = [];
        bankInbox = [];
        initialized = false;
      }).pipe(Effect.flatMap(() => loadWorkspace));

      const runAndSnapshot = <A>(eff: Effect.Effect<A, ExpenseSyncError>) =>
        ensureInitialized.pipe(Effect.andThen(eff), Effect.andThen(buildSnapshotOnly));

      const recordExpense = (input: {
        readonly groupId: string;
        readonly paidBy: string;
        readonly description: string;
        readonly amountMinor: number;
        readonly currency: string;
      }) =>
        runAndSnapshot(
          Effect.gen(function* () {
            const uid = yield* currentUserIdEffect;
            yield* trySync(() => {
              const { cfg, client } = findGroupAndClient(input.groupId);
              client.record_equal_expense(
                uid,
                input.paidBy,
                input.description,
                BigInt(input.amountMinor),
                input.currency,
                JSON.stringify(cfg.members.map((m) => m.userId)),
              );
            });
            yield* persistGroupClient(uid, input.groupId);
          }),
        );

      const recordSettlement = (input: {
        readonly groupId: string;
        readonly fromUserId: string;
        readonly toUserId: string;
        readonly amountMinor: number;
      }) =>
        runAndSnapshot(
          Effect.gen(function* () {
            const uid = yield* currentUserIdEffect;
            yield* trySync(() => {
              const client = clients.get(input.groupId);
              if (!client) throw new Error(`Unknown group ${input.groupId}`);
              client.record_settlement(
                uid,
                input.fromUserId,
                input.toUserId,
                BigInt(input.amountMinor),
              );
            });
            yield* persistGroupClient(uid, input.groupId);
          }),
        );

      const recordBankSplitLocally = (
        uid: string,
        input: { readonly bankId: string; readonly groupId: string },
      ): string => {
        const idx = bankInbox.findIndex((b) => b.id === input.bankId);
        if (idx === -1) throw new Error("Bank transaction not found");
        const [item] = bankInbox.splice(idx, 1);
        if (!item) throw new Error("Bank transaction not found");
        const { cfg, client } = findGroupAndClient(input.groupId);
        return client.record_equal_expense(
          uid,
          uid,
          item.merchant,
          BigInt(item.amountMinor),
          "GBP",
          JSON.stringify(cfg.members.map((m) => m.userId)),
        );
      };

      const splitBankTransaction = (input: { readonly bankId: string; readonly groupId: string }) =>
        runAndSnapshot(
          Effect.gen(function* () {
            const uid = yield* currentUserIdEffect;
            const evJson = yield* trySync(() => recordBankSplitLocally(uid, input));
            const expenseId = yield* decodeWasmRecordedEvent(evJson).pipe(
              Effect.map((ev) => ev.kind?.expense_id ?? null),
              Effect.orElseSucceed(() => null),
            );
            yield* persistGroupClient(uid, input.groupId);
            yield* persistBankInbox(uid);
            if (expenseId) {
              yield* authedApi
                .promoteBankTransaction(input.bankId, { payload: { expense_id: expenseId } })
                .pipe(Effect.ignore);
            }
          }),
        );

      const dismissBankTransaction = (input: { readonly bankId: string }) =>
        runAndSnapshot(
          Effect.gen(function* () {
            bankInbox = bankInbox.filter((b) => b.id !== input.bankId);
            const uid = yield* currentUserIdEffect;
            yield* persistBankInbox(uid);
            yield* authedApi.dismissBankTransaction(input.bankId, undefined).pipe(Effect.ignore);
          }),
        );

      const syncGroup = (input: { readonly groupId: string }) =>
        runAndSnapshot(syncOneGroup(input.groupId));

      const syncAllGroups = runAndSnapshot(
        Effect.gen(function* () {
          yield* Effect.forEach(activeGroups, (cfg) => syncOneGroup(cfg.groupId), {
            discard: true,
          });
          const res = yield* fetchServerGroups.pipe(Effect.option);
          if (Option.isSome(res)) {
            // Groups created or joined on another device have no local client yet.
            const uid = yield* currentUserIdEffect;
            yield* hydrateLocalForUser(uid, res.value);
            yield* pullGroupsBehindServer;
          }
          yield* refreshBankInboxFromServer;
        }),
      );

      const upsertGroupLocally = (cfg: GroupConfig): Effect.Effect<void> => {
        const idx = activeGroups.findIndex((g) => g.groupId === cfg.groupId);
        if (idx >= 0) {
          activeGroups[idx] = cfg;
        } else {
          activeGroups.push(cfg);
        }
        if (!clients.has(cfg.groupId)) {
          clients.set(cfg.groupId, new WasmGroupClient(cfg.groupId, cfg.baseCurrency));
        }
        return currentUserIdEffect.pipe(
          Effect.flatMap((uid) =>
            Effect.all([persistGroupList(uid), persistGroupClient(uid, cfg.groupId)], {
              discard: true,
            }),
          ),
        );
      };

      const createGroup = (input: { readonly name: string; readonly baseCurrency: string }) =>
        ensureInitialized.pipe(
          Effect.andThen(
            Effect.gen(function* () {
              const uid = yield* currentUserIdEffect;
              const created = yield* authedApi
                .createGroup({ payload: { name: input.name, base_currency: input.baseCurrency } })
                .pipe(Effect.mapError(toSyncError));
              const cfg = toGroupConfig(created, uid);
              yield* upsertGroupLocally(cfg);
              return { workspace: yield* buildSnapshotOnly, groupId: cfg.groupId };
            }),
          ),
        );

      const createInvite = (input: { readonly groupId: string }) =>
        ensureInitialized.pipe(
          Effect.andThen(
            authedApi
              .createGroupInvite(input.groupId, { payload: { expires_in_hours: 168 } })
              .pipe(Effect.mapError(toSyncError)),
          ),
          Effect.map(
            (inv): GroupInviteInfo => ({
              code: inv.code,
              groupId: inv.group_id,
              expiresAt: inv.expires_at,
            }),
          ),
        );

      const addMemberByEmail = (input: { readonly groupId: string; readonly email: string }) =>
        runAndSnapshot(
          Effect.gen(function* () {
            const uid = yield* currentUserIdEffect;
            const updated = yield* authedApi
              .addGroupMember(input.groupId, { payload: { email: input.email } })
              .pipe(Effect.mapError(toSyncError));
            yield* upsertGroupLocally(toGroupConfig(updated, uid));
          }),
        );

      const joinByInvite = (input: { readonly code: string }) =>
        ensureInitialized.pipe(
          Effect.andThen(
            Effect.gen(function* () {
              const uid = yield* currentUserIdEffect;
              const joined = yield* authedApi
                .joinGroupInvite(input.code, undefined)
                .pipe(Effect.mapError(toSyncError));
              const cfg = toGroupConfig(joined, uid);
              yield* upsertGroupLocally(cfg);
              yield* syncOneGroup(cfg.groupId).pipe(Effect.ignore);
              return { workspace: yield* buildSnapshotOnly, groupId: cfg.groupId };
            }),
          ),
        );

      return ExpenseSync.of({
        loadWorkspace,
        resetAndReloadWorkspace,
        recordExpense,
        recordSettlement,
        splitBankTransaction,
        dismissBankTransaction,
        syncGroup,
        syncAllGroups,
        createGroup,
        createInvite,
        addMemberByEmail,
        joinByInvite,
      });
    }),
  );
}
