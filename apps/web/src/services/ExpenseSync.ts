import {
  Context,
  Data,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Ref,
  Schedule,
  Schema,
  Semaphore,
} from "effect";
import { HttpClient, HttpClientError, HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import {
  type AccountExportResponse,
  Api,
  type BadRequestBody,
  type ClientErrorReport,
  type ConflictBody,
  type ForbiddenBody,
  type NotFoundBody,
  SyncRequest,
  type UnauthorizedBody,
} from "#/api/generated.ts";
import { AuthService, DEV_DEFAULT_USER_ID } from "#/services/AuthService.ts";
import { loadLedgerCore } from "#/state/ledgerCore.ts";
import {
  type BankTransaction,
  type GroupConfig,
  GroupConfigSchema,
  type GroupInviteInfo,
  type GroupSnapshot,
  type MemberProfile,
  projectGroupSnapshot,
  type ReceiptLineItem,
  type ReceiptPreview,
  type SettlementPayment,
  type SplitSpec,
  WasmGroupSnapshotSchema,
  type WorkspaceSnapshot,
} from "#/state/ledgerSelectors.ts";
import { WasmGroupClient } from "#/wasm/jgexpenses_core_wasm.js";

export {
  BankTransaction,
  BreakdownLine,
  FailedSyncItem,
  GroupInviteInfo,
  GroupSnapshot,
  LedgerEntry,
  MemberBalance,
  ReceiptDetails,
  ReceiptLineItem,
  ReceiptPreview,
  ShareSummary,
  SplitSpec,
  WorkspaceSnapshot,
} from "#/state/ledgerSelectors.ts";

export class UnauthenticatedError extends Data.TaggedError("UnauthenticatedError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class NetworkError extends Data.TaggedError("NetworkError")<{
  readonly message: string;
  readonly status?: number | undefined;
  readonly cause?: unknown;
}> {}

export class ApiRejectedError extends Data.TaggedError("ApiRejectedError")<{
  readonly status: number;
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class LocalStateError extends Data.TaggedError("LocalStateError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export type ExpenseSyncErrorReason =
  UnauthenticatedError | NetworkError | ApiRejectedError | LocalStateError;

export class ExpenseSyncError extends Data.TaggedError("ExpenseSyncError")<{
  readonly reason: ExpenseSyncErrorReason;
}> {
  get message(): string {
    return this.reason.message;
  }
}

export type ApiCallError = HttpClientError.HttpClientError | Schema.SchemaError | ApiErrorBody;

/** Typed error bodies the backend declares per endpoint, discriminated by `code`. */
export type ApiErrorBody =
  BadRequestBody | UnauthorizedBody | ForbiddenBody | NotFoundBody | ConflictBody;

const rejectedStatusByCode = {
  bad_request: 400,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
} as const;

const decodeWasmGroupSnapshot = Schema.decodeUnknownEffect(
  Schema.fromJsonString(WasmGroupSnapshotSchema),
);
const decodeSyncRequest = Schema.decodeUnknownEffect(Schema.fromJsonString(SyncRequest));

export const validatePositiveMinorAmount = (
  amountMinor: number,
): Effect.Effect<bigint, ExpenseSyncError> =>
  !Number.isSafeInteger(amountMinor) || amountMinor <= 0
    ? Effect.fail(
        new ExpenseSyncError({
          reason: new LocalStateError({
            message: "Amount must be a positive whole number within the supported limit.",
          }),
        }),
      )
    : Effect.succeed(BigInt(amountMinor));

export const decodeLocalSyncRequest = (
  json: string,
): Effect.Effect<SyncRequest, ExpenseSyncError> =>
  decodeSyncRequest(json).pipe(
    Effect.mapError(
      (err) =>
        new ExpenseSyncError({
          reason: new LocalStateError({
            message: `Could not prepare sync payload (an offline entry may have an out-of-range amount): ${err.message}`,
            cause: err,
          }),
        }),
    ),
  );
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

const MAX_STATEMENT_UPLOAD_BYTES = 5 * 1024 * 1024;
const GroupListSchema = Schema.Array(GroupConfigSchema);
const CachedBankTransactionSchema = Schema.Struct({
  id: Schema.String,
  isoDate: Schema.String,
  merchant: Schema.String,
  bank: Schema.String,
  amountMinor: Schema.Number,
  currency: Schema.optional(Schema.String),
});
const BankInboxSchema = Schema.Array(CachedBankTransactionSchema);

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

const ignoreWithWarning =
  (context: string) =>
  <A, E, R>(eff: Effect.Effect<A, E, R>): Effect.Effect<void, never, R> =>
    eff.pipe(
      Effect.tapError((err) => Effect.logWarning(`${context}: ${String(err)}`)),
      Effect.ignore,
    );

const extractGroupSnapshot = (
  cfg: GroupConfig,
  client: WasmGroupClient,
  currentUserId: string,
): Effect.Effect<GroupSnapshot, ExpenseSyncError> =>
  Effect.try({
    try: () => client.snapshot_json(),
    catch: (e) =>
      new ExpenseSyncError({
        reason: new LocalStateError({ message: String(e), cause: e }),
      }),
  }).pipe(
    Effect.flatMap((snapshotJson) =>
      decodeWasmGroupSnapshot(snapshotJson).pipe(
        Effect.mapError(
          (err) =>
            new ExpenseSyncError({
              reason: new LocalStateError({
                message: `Invalid local group snapshot: ${err.message}`,
                cause: err,
              }),
            }),
        ),
        Effect.map((snap) => projectGroupSnapshot(cfg, snap, currentUserId)),
      ),
    ),
  );

const isRetryableStatus = (status: number): boolean =>
  status >= 500 || status === 429 || status === 408;

const fromHttpClientError = (err: HttpClientError.HttpClientError): ExpenseSyncErrorReason => {
  if (err.reason._tag === "TransportError") {
    return new NetworkError({
      message: "Network request failed. Check your connection and try again.",
      cause: err,
    });
  }
  if (err.reason._tag === "StatusCodeError") {
    const status = err.reason.response.status;
    if (status === 401) {
      return new UnauthenticatedError({
        message: "Your session has expired. Please sign in again.",
        cause: err,
      });
    }
    if (isRetryableStatus(status)) {
      return new NetworkError({ message: err.message, status, cause: err });
    }
    return new ApiRejectedError({ status, message: err.message, cause: err });
  }
  return new LocalStateError({ message: err.message, cause: err });
};

export const toSyncError = (err: ApiCallError): ExpenseSyncError => {
  if (HttpClientError.isHttpClientError(err)) {
    return new ExpenseSyncError({ reason: fromHttpClientError(err) });
  }
  if (Schema.isSchemaError(err)) {
    return new ExpenseSyncError({
      reason: new LocalStateError({
        message: `Invalid server response: ${err.message}`,
        cause: err,
      }),
    });
  }
  const message = err.error.length > 0 ? err.error : `Request failed (${err.code})`;
  if (err.code === "unauthorized") {
    return new ExpenseSyncError({
      reason: new UnauthenticatedError({ message, cause: err }),
    });
  }
  return new ExpenseSyncError({
    reason: new ApiRejectedError({ status: rejectedStatusByCode[err.code], message, cause: err }),
  });
};

/** Failures that point at a client or API-contract bug; offline and expired sessions are expected. */
const isReportable = (err: ExpenseSyncError): boolean =>
  err.reason._tag === "LocalStateError" || err.reason._tag === "ApiRejectedError";

/** Sends each distinct reportable failure to the server log once per page load. */
export const makeErrorReporter = (
  send: (report: ClientErrorReport) => Effect.Effect<unknown, unknown>,
): Effect.Effect<(operation: string) => (err: ExpenseSyncError) => Effect.Effect<void>> =>
  Ref.make<ReadonlySet<string>>(new Set()).pipe(
    Effect.map((reported) => (operation) => (err) => {
      if (!isReportable(err)) return Effect.void;
      const key = `${operation}|${err.reason._tag}|${err.message}`;
      return Ref.modify(reported, (seen): [boolean, ReadonlySet<string>] =>
        seen.has(key) ? [false, seen] : [true, new Set(seen).add(key)],
      ).pipe(
        Effect.flatMap((isNew) =>
          isNew
            ? send({
                operation,
                kind: err.reason._tag,
                message: err.message,
                status: err.reason._tag === "ApiRejectedError" ? err.reason.status : null,
              }).pipe(Effect.ignore)
            : Effect.void,
        ),
      );
    }),
  );

const MAX_RECEIPT_UPLOAD_BYTES = 8 * 1024 * 1024;
const SUPPORTED_RECEIPT_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "text/plain"]);

const resolveReceiptContentType = (file: File): string | null => {
  const mime = file.type.trim().toLowerCase();
  if (SUPPORTED_RECEIPT_TYPES.has(mime)) return mime;
  const name = file.name.toLowerCase();
  if (name.endsWith(".txt")) return "text/plain";
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".webp")) return "image/webp";
  return null;
};

const bytesToBase64 = (bytes: Uint8Array): string => {
  const withNative = bytes as Uint8Array & { readonly toBase64?: () => string };
  if (typeof withNative.toBase64 === "function") {
    return withNative.toBase64();
  }
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(chunks.join(""));
};

export const syncRetrySchedule = Schedule.exponential("250 millis").pipe(Schedule.jittered);

export const withSyncRetry = (client: HttpClient.HttpClient): HttpClient.HttpClient =>
  HttpClient.retryTransient(client, { schedule: syncRetrySchedule, times: 3 });

export const drainSyncPages = <E>(
  step: () => Effect.Effect<{ readonly hasMore: boolean; readonly advanced: boolean }, E>,
): Effect.Effect<number, E> =>
  Effect.gen(function* () {
    let pages = 0;
    while (true) {
      const { hasMore, advanced } = yield* step();
      pages += 1;
      if (!hasMore || !advanced) {
        return pages;
      }
    }
  });

interface SyncState {
  readonly activeGroups: readonly GroupConfig[];
  readonly bankInbox: readonly BankTransaction[];
  readonly clients: ReadonlyMap<string, WasmGroupClient>;
  readonly snapshots: ReadonlyMap<string, GroupSnapshot>;
  readonly snapshotUserId: string;
}

const emptySyncState: SyncState = {
  activeGroups: [],
  bankInbox: [],
  clients: new Map(),
  snapshots: new Map(),
  snapshotUserId: "",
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
      readonly split?: SplitSpec | undefined;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    updateExpense(input: {
      readonly groupId: string;
      readonly expenseId: string;
      readonly paidBy: string;
      readonly description: string;
      readonly amountMinor: number;
      readonly currency: string;
      readonly split: SplitSpec;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    deleteExpense(input: {
      readonly groupId: string;
      readonly expenseId: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    recordSettlement(input: {
      readonly groupId: string;
      readonly payments: readonly SettlementPayment[];
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    splitBankTransaction(input: {
      readonly bankId: string;
      readonly groupId: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    dismissBankTransaction(input: {
      readonly bankId: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    importBankStatement(input: { readonly file: File }): Effect.Effect<
      {
        readonly workspace: WorkspaceSnapshot;
        readonly bankName: string;
        readonly importedCount: number;
        readonly duplicateCount: number;
        readonly skippedCount: number;
      },
      ExpenseSyncError
    >;
    syncGroup(input: {
      readonly groupId: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    readonly syncAllGroups: Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    dismissFailedSync(input: {
      readonly groupId: string;
      readonly eventId: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    createGroup(input: {
      readonly name: string;
      readonly baseCurrency: string;
    }): Effect.Effect<
      { readonly workspace: WorkspaceSnapshot; readonly groupId: string },
      ExpenseSyncError
    >;
    renameGroup(input: {
      readonly groupId: string;
      readonly name: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    deleteGroup(input: {
      readonly groupId: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    removeMember(input: { readonly groupId: string; readonly userId: string }): Effect.Effect<
      {
        readonly workspace: WorkspaceSnapshot;
        readonly removedSelf: boolean;
        readonly groupDeleted: boolean;
      },
      ExpenseSyncError
    >;
    listInvites(input: {
      readonly groupId: string;
    }): Effect.Effect<readonly GroupInviteInfo[], ExpenseSyncError>;
    revokeInvite(input: {
      readonly groupId: string;
      readonly code: string;
    }): Effect.Effect<void, ExpenseSyncError>;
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
    uploadReceipt(input: {
      readonly groupId: string;
      readonly expenseId: string;
      readonly file: File;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    reparseReceipt(input: {
      readonly groupId: string;
      readonly receiptId: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    loadReceiptImage(input: {
      readonly groupId: string;
      readonly receiptId: string;
    }): Effect.Effect<ReceiptPreview, ExpenseSyncError>;
    applyReceiptSplit(input: {
      readonly groupId: string;
      readonly expenseId: string;
      readonly receiptId: string;
      readonly merchant: string | null;
      readonly items: readonly ReceiptLineItem[];
      readonly taxMinor: number;
      readonly tipMinor: number;
      readonly discountMinor: number;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    updateDisplayName(input: {
      readonly displayName: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    readonly exportAccountData: Effect.Effect<AccountExportResponse, ExpenseSyncError>;
    readonly deleteAccount: Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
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
      const stateRef = yield* Ref.make<SyncState>(emptySyncState);
      const wasmMutex = yield* Semaphore.make(1);
      const withWasmLock = <A, E, R>(eff: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
        wasmMutex.withPermit(eff);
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

      const currentUserIdEffect: Effect.Effect<string> = auth.getState.pipe(
        Effect.map((s) => s.currentUser.userId),
      );

      const persistGroupList = (userId: string): Effect.Effect<void> =>
        Ref.get(stateRef).pipe(
          Effect.flatMap((s) =>
            groupListStore.set(storageKeysFor(userId).groupsList, s.activeGroups),
          ),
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
              Effect.flatMap((json) =>
                kv.set(`${storageKeysFor(userId).groupPrefix}${groupId}`, json),
              ),
              ignoreWithWarning(`Failed to persist WASM snapshot for group ${groupId}`),
            );
          }),
        );

      const persistBankInbox = (userId: string): Effect.Effect<void> =>
        Ref.get(stateRef).pipe(
          Effect.flatMap((s) => bankInboxStore.set(storageKeysFor(userId).bankInbox, s.bankInbox)),
          ignoreWithWarning("Failed to persist bank inbox"),
        );

      const invalidateGroupSnapshot = (groupId: string): Effect.Effect<void> =>
        Ref.update(stateRef, (s) => {
          if (!s.snapshots.has(groupId)) return s;
          const snapshots = new Map(s.snapshots);
          snapshots.delete(groupId);
          return { ...s, snapshots };
        });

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
            activeGroups: Option.isSome(listOpt) ? [...listOpt.value] : [],
            snapshots: new Map(),
          }));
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
          const existingState = yield* Ref.get(stateRef);
          if (existingState.clients.has(cfg.groupId)) return;
          const savedClient = yield* kv.get(`${keys.groupPrefix}${cfg.groupId}`).pipe(
            Effect.tapError((err) =>
              Effect.logWarning(
                `Failed to read cached WASM snapshot for group ${cfg.groupId}: ${String(err)}`,
              ),
            ),
            Effect.orElseSucceed(() => undefined),
          );
          const restored = tryRestoreClient(savedClient);
          const client = restored ?? new WasmGroupClient(cfg.groupId, cfg.baseCurrency);
          yield* Ref.update(stateRef, (s) => {
            if (s.clients.has(cfg.groupId)) return s;
            const nextClients = new Map(s.clients);
            nextClients.set(cfg.groupId, client);
            return { ...s, clients: nextClients };
          });
          if (!restored) {
            yield* persistGroupClient(userId, cfg.groupId);
          }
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
          yield* Effect.forEach(activeGroups, (cfg) => restoreOrCreateClient(userId, keys, cfg), {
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

      const trySync = <A>(fn: () => A): Effect.Effect<A, ExpenseSyncError> =>
        Effect.try({
          try: fn,
          catch: (e) =>
            new ExpenseSyncError({
              reason: new LocalStateError({ message: String(e), cause: e }),
            }),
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

      const syncOneGroup = (groupId: string): Effect.Effect<void, ExpenseSyncError> =>
        withGroupSyncLock(
          groupId,
          Effect.gen(function* () {
            const { clients } = yield* Ref.get(stateRef);
            const client = clients.get(groupId);
            if (!client) {
              return yield* new ExpenseSyncError({
                reason: new LocalStateError({ message: `Unknown group ${groupId}` }),
              });
            }
            const uid = yield* currentUserIdEffect;
            let dirty = false;
            yield* drainSyncPages(() =>
              Effect.gen(function* () {
                const { prevSeq, payload } = yield* withWasmLock(
                  trySync(() => ({
                    prevSeq: Number(client.last_seq()),
                    reqJson: client.build_sync_request_json(),
                  })).pipe(
                    Effect.flatMap(({ prevSeq, reqJson }) =>
                      decodeLocalSyncRequest(reqJson).pipe(
                        Effect.map((payload) => ({ prevSeq, payload })),
                      ),
                    ),
                  ),
                );
                const resp = yield* syncApi.Groups.syncGroup({
                  params: { group_id: groupId },
                  payload,
                }).pipe(Effect.mapError(toSyncError));
                const nextSeq = yield* withWasmLock(
                  trySync(() => {
                    client.apply_sync_response_json(JSON.stringify(resp));
                    return Number(client.last_seq());
                  }),
                );
                dirty = true;
                return {
                  hasMore: resp.has_more,
                  advanced: nextSeq > prevSeq,
                };
              }),
            ).pipe(
              Effect.ensuring(
                Effect.suspend(() =>
                  dirty
                    ? withWasmLock(
                        Effect.all(
                          [persistGroupClient(uid, groupId), invalidateGroupSnapshot(groupId)],
                          { discard: true },
                        ),
                      )
                    : Effect.void,
                ),
              ),
            );
          }),
        );

      const refreshBankInboxFromServer: Effect.Effect<boolean> = authedApi["Bank inbox"]
        .listBankInbox()
        .pipe(
          Effect.mapError(toSyncError),
          Effect.flatMap((payload) =>
            Ref.update(stateRef, (s) => ({
              ...s,
              bankInbox: payload.transactions.map((t) => ({
                id: t.id,
                isoDate: t.iso_date,
                merchant: t.merchant,
                bank: t.bank,
                amountMinor: t.amount_minor,
                currency: t.currency,
              })),
            })).pipe(
              Effect.andThen(currentUserIdEffect),
              Effect.flatMap(persistBankInbox),
              Effect.as(true),
            ),
          ),
          Effect.tapError((err) =>
            Effect.logWarning(`Failed to refresh bank inbox: ${String(err)}`),
          ),
          Effect.orElseSucceed(() => false),
        );

      const fetchServerGroups = currentUserIdEffect.pipe(
        Effect.flatMap((uid) =>
          authedApi.Groups.listGroups().pipe(
            Effect.mapError(toSyncError),
            Effect.map((payload) => payload.groups.map((g) => toGroupConfig(g, uid))),
          ),
        ),
      );

      const pullGroupsBehindServer = Effect.gen(function* () {
        const { activeGroups, clients } = yield* Ref.get(stateRef);
        const behind = activeGroups.filter((cfg) => {
          const client = clients.get(cfg.groupId);
          return (
            client !== undefined && cfg.serverSeq > 0 && Number(client.last_seq()) < cfg.serverSeq
          );
        });
        yield* Effect.forEach(
          behind,
          (cfg) =>
            syncOneGroup(cfg.groupId).pipe(
              ignoreWithWarning(`Failed to pull updates for group ${cfg.groupId}`),
            ),
          { concurrency: 6, discard: true },
        );
      });

      const bootstrapWorkspace: Effect.Effect<void, ExpenseSyncError> = Effect.gen(function* () {
        const [, session] = yield* Effect.all([ensureWasmReady, auth.bootstrap], {
          concurrency: "unbounded",
        });

        if (session.mode === "unauthenticated") {
          yield* Ref.set(stateRef, emptySyncState);
          return;
        }

        const [serverGroupsOpt, serverInboxFetched] = yield* Effect.all(
          [fetchServerGroups.pipe(Effect.option), refreshBankInboxFromServer],
          { concurrency: "unbounded" },
        );
        const serverGroups = Option.isSome(serverGroupsOpt) ? serverGroupsOpt.value : null;

        yield* hydrateLocalForUser(session.currentUser.userId, serverGroups, {
          skipBankInbox: serverInboxFetched,
        });

        if (serverGroups !== null) {
          yield* pullGroupsBehindServer;
        }
      });

      const [ensureInitialized, invalidateInitialized] = yield* Effect.cachedInvalidateWithTTL(
        bootstrapWorkspace,
        (exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero),
      );

      const buildSnapshotOnly: Effect.Effect<WorkspaceSnapshot, ExpenseSyncError> = withWasmLock(
        Effect.gen(function* () {
          const { currentUser, auth: authState } = yield* auth.getState;
          const { activeGroups, bankInbox, clients, snapshots, snapshotUserId } =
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

          return {
            currentUserId: currentUser.userId,
            currentUser,
            auth: authState,
            groups,
            bankInbox: [...bankInbox],
            totalPendingCount: groups.reduce((acc, g) => acc + g.pendingCount, 0),
            totalFailedCount: groups.reduce((acc, g) => acc + g.failedItems.length, 0),
          };
        }),
      );

      const loadWorkspaceUnlocked = invalidateInitialized.pipe(
        Effect.andThen(ensureInitialized),
        Effect.andThen(buildSnapshotOnly),
      );

      const resetAndReloadWorkspaceUnlocked = Ref.set(stateRef, emptySyncState).pipe(
        Effect.andThen(loadWorkspaceUnlocked),
      );

      const runAndSnapshot = <A>(eff: Effect.Effect<A, ExpenseSyncError>) =>
        ensureInitialized.pipe(Effect.andThen(eff), Effect.andThen(buildSnapshotOnly));

      const recordExpense = (input: {
        readonly groupId: string;
        readonly paidBy: string;
        readonly description: string;
        readonly amountMinor: number;
        readonly currency: string;
        readonly split?: SplitSpec | undefined;
      }) =>
        runAndSnapshot(
          withWasmLock(
            Effect.gen(function* () {
              const amountMinor = yield* validatePositiveMinorAmount(input.amountMinor);
              const uid = yield* currentUserIdEffect;
              const { cfg, client } = yield* getGroupAndClient(input.groupId);
              const split: SplitSpec = input.split ?? {
                mode: "equal",
                participants: cfg.members.map((m) => m.userId),
              };
              yield* trySync(() => {
                client.record_expense_json(
                  uid,
                  JSON.stringify({
                    paid_by: input.paidBy,
                    description: input.description,
                    amount_minor: Number(amountMinor),
                    currency_code: input.currency,
                    split,
                  }),
                );
              });
              yield* invalidateGroupSnapshot(input.groupId);
              yield* persistGroupClient(uid, input.groupId);
            }),
          ),
        );

      const updateExpense = (input: {
        readonly groupId: string;
        readonly expenseId: string;
        readonly paidBy: string;
        readonly description: string;
        readonly amountMinor: number;
        readonly currency: string;
        readonly split: SplitSpec;
      }) =>
        runAndSnapshot(
          withWasmLock(
            Effect.gen(function* () {
              const amountMinor = yield* validatePositiveMinorAmount(input.amountMinor);
              const uid = yield* currentUserIdEffect;
              const { client } = yield* getGroupAndClient(input.groupId);
              yield* trySync(() => {
                client.update_expense_json(
                  uid,
                  JSON.stringify({
                    expense_id: input.expenseId,
                    description: input.description,
                    paid_by: input.paidBy,
                    amount_minor: Number(amountMinor),
                    currency_code: input.currency,
                    split: input.split,
                  }),
                );
              });
              yield* invalidateGroupSnapshot(input.groupId);
              yield* persistGroupClient(uid, input.groupId);
            }),
          ),
        );

      const deleteExpense = (input: { readonly groupId: string; readonly expenseId: string }) =>
        runAndSnapshot(
          withWasmLock(
            Effect.gen(function* () {
              const uid = yield* currentUserIdEffect;
              const { client } = yield* getGroupAndClient(input.groupId);
              yield* trySync(() => {
                client.delete_expense(uid, input.expenseId);
              });
              yield* invalidateGroupSnapshot(input.groupId);
              yield* persistGroupClient(uid, input.groupId);
            }),
          ),
        );

      const recordSettlement = (input: {
        readonly groupId: string;
        readonly payments: readonly SettlementPayment[];
      }) =>
        runAndSnapshot(
          withWasmLock(
            Effect.gen(function* () {
              const payments = yield* Effect.forEach(input.payments, (p) =>
                Effect.map(validatePositiveMinorAmount(p.amountMinor), (amount) => ({
                  ...p,
                  amount,
                })),
              );
              const uid = yield* currentUserIdEffect;
              const { client } = yield* getGroupAndClient(input.groupId);
              yield* trySync(() => {
                for (const p of payments) {
                  client.record_settlement(uid, p.fromUserId, p.toUserId, p.amount);
                }
              });
              yield* invalidateGroupSnapshot(input.groupId);
              yield* persistGroupClient(uid, input.groupId);
            }),
          ),
        );

      const splitBankTransaction = (input: { readonly bankId: string; readonly groupId: string }) =>
        runAndSnapshot(
          Effect.gen(function* () {
            const expenseId = yield* withWasmLock(
              Effect.gen(function* () {
                const uid = yield* currentUserIdEffect;
                const { bankInbox } = yield* Ref.get(stateRef);
                const item = bankInbox.find((b) => b.id === input.bankId);
                if (!item) {
                  return yield* new ExpenseSyncError({
                    reason: new LocalStateError({ message: "Bank transaction not found" }),
                  });
                }
                const { cfg, client } = yield* getGroupAndClient(input.groupId);
                const evJson = yield* trySync(() =>
                  client.record_equal_expense(
                    uid,
                    uid,
                    item.merchant,
                    BigInt(item.amountMinor),
                    item.currency,
                    JSON.stringify(cfg.members.map((m) => m.userId)),
                  ),
                );
                yield* Ref.update(stateRef, (s) => ({
                  ...s,
                  bankInbox: s.bankInbox.filter((b) => b.id !== input.bankId),
                }));
                const id = yield* decodeWasmRecordedEvent(evJson).pipe(
                  Effect.map((ev) => ev.kind?.expense_id ?? null),
                  Effect.tapError((err) =>
                    Effect.logWarning(`Failed to decode WASM recorded event: ${String(err)}`),
                  ),
                  Effect.orElseSucceed(() => null),
                );
                yield* invalidateGroupSnapshot(input.groupId);
                yield* persistGroupClient(uid, input.groupId);
                yield* persistBankInbox(uid);
                return id;
              }),
            );
            if (expenseId) {
              yield* authedApi["Bank inbox"]
                .promoteBankTransaction({
                  params: { tx_id: input.bankId },
                  payload: { expense_id: expenseId },
                })
                .pipe(ignoreWithWarning(`Failed to promote bank transaction ${input.bankId}`));
            }
          }),
        );

      const dismissBankTransaction = (input: { readonly bankId: string }) =>
        runAndSnapshot(
          Effect.gen(function* () {
            yield* Ref.update(stateRef, (s) => ({
              ...s,
              bankInbox: s.bankInbox.filter((b) => b.id !== input.bankId),
            }));
            const uid = yield* currentUserIdEffect;
            yield* persistBankInbox(uid);
            yield* authedApi["Bank inbox"]
              .dismissBankTransaction({ params: { tx_id: input.bankId } })
              .pipe(ignoreWithWarning(`Failed to dismiss bank transaction ${input.bankId}`));
          }),
        );

      const importBankStatement = (input: { readonly file: File }) =>
        ensureInitialized.pipe(
          Effect.andThen(
            Effect.gen(function* () {
              if (input.file.size === 0 || input.file.size > MAX_STATEMENT_UPLOAD_BYTES) {
                return yield* new ExpenseSyncError({
                  reason: new LocalStateError({
                    message: "Bank statement must be between 1 byte and 5 MB.",
                  }),
                });
              }
              const content = yield* Effect.tryPromise({
                try: () => input.file.text(),
                catch: (e) =>
                  new ExpenseSyncError({
                    reason: new LocalStateError({
                      message: `Failed to read statement file: ${String(e)}`,
                      cause: e,
                    }),
                  }),
              });
              const res = yield* authedApi["Bank inbox"]
                .importBankStatement({
                  payload: { filename: input.file.name || "statement.csv", content },
                })
                .pipe(Effect.mapError(toSyncError));
              const uid = yield* currentUserIdEffect;
              yield* Ref.update(stateRef, (s) => ({
                ...s,
                bankInbox: res.transactions.map((t) => ({
                  id: t.id,
                  isoDate: t.iso_date,
                  merchant: t.merchant,
                  bank: t.bank,
                  amountMinor: t.amount_minor,
                  currency: t.currency,
                })),
              }));
              yield* persistBankInbox(uid);
              return {
                workspace: yield* buildSnapshotOnly,
                bankName: res.bank_name,
                importedCount: res.imported_count,
                duplicateCount: res.duplicate_count,
                skippedCount: res.skipped_count,
              };
            }),
          ),
        );

      const syncGroup = (input: { readonly groupId: string }) =>
        runAndSnapshot(syncOneGroup(input.groupId));

      const dismissFailedSync = (input: { readonly groupId: string; readonly eventId: string }) =>
        runAndSnapshot(
          withWasmLock(
            Effect.gen(function* () {
              const { client } = yield* getGroupAndClient(input.groupId);
              yield* trySync(() => client.dismiss_failed(input.eventId));
              const uid = yield* currentUserIdEffect;
              yield* invalidateGroupSnapshot(input.groupId);
              yield* persistGroupClient(uid, input.groupId);
            }),
          ),
        );

      const syncAllGroups = runAndSnapshot(
        Effect.gen(function* () {
          const [serverGroupsOpt] = yield* Effect.all(
            [fetchServerGroups.pipe(Effect.option), refreshBankInboxFromServer],
            { concurrency: "unbounded" },
          );
          const serverGroups = Option.isSome(serverGroupsOpt) ? serverGroupsOpt.value : null;
          if (serverGroups !== null) {
            const uid = yield* currentUserIdEffect;
            yield* hydrateLocalForUser(uid, serverGroups, { skipBankInbox: true });
          }
          const { activeGroups, clients } = yield* Ref.get(stateRef);
          const groupsToSync = activeGroups.filter((cfg) => {
            if (serverGroups === null) return true;
            const client = clients.get(cfg.groupId);
            if (!client) return false;
            return client.pending_count() > 0 || Number(client.last_seq()) < cfg.serverSeq;
          });
          yield* Effect.forEach(groupsToSync, (cfg) => syncOneGroup(cfg.groupId), {
            concurrency: 6,
            discard: true,
          });
        }),
      );

      const upsertGroupLocally = (cfg: GroupConfig): Effect.Effect<void, ExpenseSyncError> =>
        Effect.gen(function* () {
          const current = yield* Ref.get(stateRef);
          const newClient = current.clients.has(cfg.groupId)
            ? null
            : yield* trySync(() => new WasmGroupClient(cfg.groupId, cfg.baseCurrency));
          yield* Ref.update(stateRef, (s) => {
            const idx = s.activeGroups.findIndex((g) => g.groupId === cfg.groupId);
            const activeGroups =
              idx >= 0
                ? s.activeGroups.map((g, i) => (i === idx ? cfg : g))
                : [...s.activeGroups, cfg];
            const clients = new Map(s.clients);
            if (!clients.has(cfg.groupId) && newClient !== null) {
              clients.set(cfg.groupId, newClient);
            }
            const snapshots = new Map(s.snapshots);
            snapshots.delete(cfg.groupId);
            return { ...s, activeGroups, clients, snapshots };
          });
          const uid = yield* currentUserIdEffect;
          yield* Effect.all([persistGroupList(uid), persistGroupClient(uid, cfg.groupId)], {
            discard: true,
          });
        });

      const createGroup = (input: { readonly name: string; readonly baseCurrency: string }) =>
        ensureInitialized.pipe(
          Effect.andThen(
            Effect.gen(function* () {
              const uid = yield* currentUserIdEffect;
              const created = yield* authedApi.Groups.createGroup({
                payload: { name: input.name, base_currency: input.baseCurrency },
              }).pipe(Effect.mapError(toSyncError));
              const cfg = toGroupConfig(created, uid);
              yield* upsertGroupLocally(cfg);
              return { workspace: yield* buildSnapshotOnly, groupId: cfg.groupId };
            }),
          ),
        );

      const removeGroupLocally = (groupId: string): Effect.Effect<void> =>
        Effect.gen(function* () {
          yield* Ref.update(stateRef, (s) => {
            const activeGroups = s.activeGroups.filter((g) => g.groupId !== groupId);
            const clients = new Map(s.clients);
            clients.delete(groupId);
            const snapshots = new Map(s.snapshots);
            snapshots.delete(groupId);
            return { ...s, activeGroups, clients, snapshots };
          });
          const uid = yield* currentUserIdEffect;
          yield* Effect.all(
            [
              persistGroupList(uid),
              kv
                .remove(`${storageKeysFor(uid).groupPrefix}${groupId}`)
                .pipe(ignoreWithWarning(`Failed to remove cached group ${groupId}`)),
            ],
            { discard: true },
          );
        });

      const renameGroup = (input: { readonly groupId: string; readonly name: string }) =>
        runAndSnapshot(
          Effect.gen(function* () {
            const uid = yield* currentUserIdEffect;
            const updated = yield* authedApi.Groups.updateGroup({
              params: { group_id: input.groupId },
              payload: { name: input.name },
            }).pipe(Effect.mapError(toSyncError));
            yield* upsertGroupLocally(toGroupConfig(updated, uid));
          }),
        );

      const deleteGroup = (input: { readonly groupId: string }) =>
        runAndSnapshot(
          Effect.gen(function* () {
            yield* authedApi.Groups.deleteGroup({
              params: { group_id: input.groupId },
            }).pipe(Effect.mapError(toSyncError));
            yield* removeGroupLocally(input.groupId);
          }),
        );

      const removeMember = (input: { readonly groupId: string; readonly userId: string }) =>
        ensureInitialized.pipe(
          Effect.andThen(
            Effect.gen(function* () {
              const uid = yield* currentUserIdEffect;
              const res = yield* authedApi.Groups.removeGroupMember({
                params: { group_id: input.groupId, user_id: input.userId },
              }).pipe(Effect.mapError(toSyncError));
              const removedSelf = input.userId === uid;
              if (res.group_deleted || removedSelf || !res.group) {
                yield* removeGroupLocally(input.groupId);
              } else {
                yield* upsertGroupLocally(toGroupConfig(res.group, uid));
                yield* syncOneGroup(input.groupId).pipe(
                  ignoreWithWarning(`Failed to sync group ${input.groupId} after member removal`),
                );
              }
              return {
                workspace: yield* buildSnapshotOnly,
                removedSelf,
                groupDeleted: res.group_deleted,
              };
            }),
          ),
        );

      const listInvites = (input: { readonly groupId: string }) =>
        ensureInitialized.pipe(
          Effect.andThen(
            authedApi.Groups.listGroupInvites({
              params: { group_id: input.groupId },
            }).pipe(Effect.mapError(toSyncError)),
          ),
          Effect.map((res) =>
            res.invites.map(
              (inv): GroupInviteInfo => ({
                code: inv.code,
                groupId: inv.group_id,
                expiresAt: inv.expires_at,
                useCount: inv.use_count,
              }),
            ),
          ),
        );

      const revokeInvite = (input: { readonly groupId: string; readonly code: string }) =>
        ensureInitialized.pipe(
          Effect.andThen(
            authedApi.Groups.revokeGroupInvite({
              params: { group_id: input.groupId, code: input.code },
            }).pipe(Effect.mapError(toSyncError)),
          ),
          Effect.asVoid,
        );

      const createInvite = (input: { readonly groupId: string }) =>
        ensureInitialized.pipe(
          Effect.andThen(
            authedApi.Groups.createGroupInvite({
              params: { group_id: input.groupId },
              payload: { expires_in_hours: 168 },
            }).pipe(Effect.mapError(toSyncError)),
          ),
          Effect.map(
            (inv): GroupInviteInfo => ({
              code: inv.code,
              groupId: inv.group_id,
              expiresAt: inv.expires_at,
              useCount: inv.use_count,
            }),
          ),
        );

      const addMemberByEmail = (input: { readonly groupId: string; readonly email: string }) =>
        runAndSnapshot(
          Effect.gen(function* () {
            const uid = yield* currentUserIdEffect;
            const updated = yield* authedApi.Groups.addGroupMember({
              params: { group_id: input.groupId },
              payload: { email: input.email },
            }).pipe(Effect.mapError(toSyncError));
            yield* upsertGroupLocally(toGroupConfig(updated, uid));
          }),
        );

      const joinByInvite = (input: { readonly code: string }) =>
        ensureInitialized.pipe(
          Effect.andThen(
            Effect.gen(function* () {
              const uid = yield* currentUserIdEffect;
              const joined = yield* authedApi.Groups.joinGroupInvite({
                params: { code: input.code },
              }).pipe(Effect.mapError(toSyncError));
              const cfg = toGroupConfig(joined, uid);
              yield* upsertGroupLocally(cfg);
              yield* syncOneGroup(cfg.groupId).pipe(
                ignoreWithWarning(`Failed to sync newly joined group ${cfg.groupId}`),
              );
              return { workspace: yield* buildSnapshotOnly, groupId: cfg.groupId };
            }),
          ),
        );

      const uploadReceipt = (input: {
        readonly groupId: string;
        readonly expenseId: string;
        readonly file: File;
      }) =>
        runAndSnapshot(
          Effect.gen(function* () {
            const contentType = resolveReceiptContentType(input.file);
            if (!contentType) {
              return yield* new ExpenseSyncError({
                reason: new LocalStateError({
                  message: "Unsupported receipt format. Choose a JPEG, PNG, WebP, or text file.",
                }),
              });
            }
            if (input.file.size === 0 || input.file.size > MAX_RECEIPT_UPLOAD_BYTES) {
              return yield* new ExpenseSyncError({
                reason: new LocalStateError({
                  message: "Receipt file must be between 1 byte and 8 MB.",
                }),
              });
            }
            const buffer = yield* Effect.tryPromise({
              try: () => input.file.arrayBuffer(),
              catch: (e) =>
                new ExpenseSyncError({
                  reason: new LocalStateError({
                    message: `Failed to read receipt file: ${String(e)}`,
                    cause: e,
                  }),
                }),
            });
            const dataBase64 = bytesToBase64(new Uint8Array(buffer));
            yield* authedApi.Receipts.uploadReceipt({
              params: { group_id: input.groupId, expense_id: input.expenseId },
              payload: { content_type: contentType, data_base64: dataBase64 },
            }).pipe(Effect.mapError(toSyncError));
            yield* syncOneGroup(input.groupId);
          }),
        );

      const reparseReceipt = (input: { readonly groupId: string; readonly receiptId: string }) =>
        runAndSnapshot(
          Effect.gen(function* () {
            yield* authedApi.Receipts.reparseReceipt({
              params: { group_id: input.groupId, receipt_id: input.receiptId },
            }).pipe(Effect.mapError(toSyncError));
            yield* syncOneGroup(input.groupId);
          }),
        );

      const loadReceiptImage = (input: { readonly groupId: string; readonly receiptId: string }) =>
        ensureInitialized.pipe(
          Effect.andThen(
            authedApi.Receipts.getReceiptImage({
              params: { group_id: input.groupId, receipt_id: input.receiptId },
            }).pipe(
              Effect.mapError(toSyncError),
              Effect.map(
                (res): ReceiptPreview => ({
                  receiptId: input.receiptId,
                  contentType: res.content_type,
                  dataBase64: res.data_base64,
                }),
              ),
            ),
          ),
        );

      const applyReceiptSplit = (input: {
        readonly groupId: string;
        readonly expenseId: string;
        readonly receiptId: string;
        readonly merchant: string | null;
        readonly items: readonly ReceiptLineItem[];
        readonly taxMinor: number;
        readonly tipMinor: number;
        readonly discountMinor: number;
      }) =>
        runAndSnapshot(
          withWasmLock(
            Effect.gen(function* () {
              const uid = yield* currentUserIdEffect;
              const { client } = yield* getGroupAndClient(input.groupId);
              yield* trySync(() => {
                client.apply_receipt_split_json(
                  uid,
                  JSON.stringify({
                    expense_id: input.expenseId,
                    receipt_id: input.receiptId,
                    merchant: input.merchant,
                    items: input.items.map((item) => ({
                      name: item.name,
                      total_minor: item.totalMinor,
                      assigned_to: [...item.assignedTo],
                    })),
                    tax_minor: input.taxMinor,
                    tip_minor: input.tipMinor,
                    discount_minor: input.discountMinor,
                    paid_by: null,
                  }),
                );
              });
              yield* invalidateGroupSnapshot(input.groupId);
              yield* persistGroupClient(uid, input.groupId);
            }),
          ),
        );

      const reportError = yield* makeErrorReporter((payload) =>
        authedApi.Diagnostics.reportClientError({ payload }),
      );

      const updateDisplayName = (input: { readonly displayName: string }) =>
        runAndSnapshot(
          Effect.gen(function* () {
            const updated = yield* authedApi.Auth.updateMe({
              payload: { display_name: input.displayName },
            }).pipe(Effect.mapError(toSyncError));
            const profile = {
              userId: updated.user_id,
              displayName: updated.display_name,
              email: updated.email,
            };
            yield* auth.setProfile(profile);
            const initials = computeInitials(profile.displayName);
            yield* Ref.update(stateRef, (s) => ({
              ...s,
              activeGroups: s.activeGroups.map((cfg) => ({
                ...cfg,
                members: cfg.members.map((m) =>
                  m.userId === profile.userId
                    ? { ...m, fullName: profile.displayName, initials }
                    : m,
                ),
              })),
              snapshots: new Map(),
            }));
            yield* persistGroupList(profile.userId);
          }),
        );

      const exportAccountData = ensureInitialized.pipe(
        Effect.andThen(authedApi.Auth.exportMe().pipe(Effect.mapError(toSyncError))),
      );

      const deleteAccount = Effect.gen(function* () {
        yield* ensureInitialized;
        const uid = yield* currentUserIdEffect;
        const { activeGroups } = yield* Ref.get(stateRef);
        yield* authedApi.Auth.deleteMe().pipe(Effect.mapError(toSyncError));
        const keys = storageKeysFor(uid);
        yield* Effect.all(
          [
            kv.remove(keys.groupsList),
            kv.remove(keys.bankInbox),
            ...activeGroups.map((g) => kv.remove(`${keys.groupPrefix}${g.groupId}`)),
          ],
          { discard: true },
        ).pipe(ignoreWithWarning("Failed to clean up local account cache"));
        yield* auth.clearSavedDevUser;
        yield* auth.signOut;
        return yield* resetAndReloadWorkspaceUnlocked;
      });

      const guarded =
        (name: string) =>
        <A>(eff: Effect.Effect<A, ExpenseSyncError>): Effect.Effect<A, ExpenseSyncError> =>
          eff.pipe(
            Effect.tapError((err) => Effect.forkDetach(reportError(name)(err))),
            Effect.withSpan(`ExpenseSync.${name}`),
          );

      return ExpenseSync.of({
        loadWorkspace: guarded("loadWorkspace")(loadWorkspaceUnlocked),
        resetAndReloadWorkspace: guarded("resetAndReloadWorkspace")(
          resetAndReloadWorkspaceUnlocked,
        ),
        recordExpense: (input) => guarded("recordExpense")(recordExpense(input)),
        updateExpense: (input) => guarded("updateExpense")(updateExpense(input)),
        deleteExpense: (input) => guarded("deleteExpense")(deleteExpense(input)),
        recordSettlement: (input) => guarded("recordSettlement")(recordSettlement(input)),
        splitBankTransaction: (input) =>
          guarded("splitBankTransaction")(splitBankTransaction(input)),
        dismissBankTransaction: (input) =>
          guarded("dismissBankTransaction")(dismissBankTransaction(input)),
        importBankStatement: (input) => guarded("importBankStatement")(importBankStatement(input)),
        syncGroup: (input) => guarded("syncGroup")(syncGroup(input)),
        syncAllGroups: guarded("syncAllGroups")(syncAllGroups),
        dismissFailedSync: (input) => guarded("dismissFailedSync")(dismissFailedSync(input)),
        createGroup: (input) => guarded("createGroup")(createGroup(input)),
        renameGroup: (input) => guarded("renameGroup")(renameGroup(input)),
        deleteGroup: (input) => guarded("deleteGroup")(deleteGroup(input)),
        removeMember: (input) => guarded("removeMember")(removeMember(input)),
        listInvites: (input) => guarded("listInvites")(listInvites(input)),
        revokeInvite: (input) => guarded("revokeInvite")(revokeInvite(input)),
        createInvite: (input) => guarded("createInvite")(createInvite(input)),
        addMemberByEmail: (input) => guarded("addMemberByEmail")(addMemberByEmail(input)),
        joinByInvite: (input) => guarded("joinByInvite")(joinByInvite(input)),
        uploadReceipt: (input) => guarded("uploadReceipt")(uploadReceipt(input)),
        reparseReceipt: (input) => guarded("reparseReceipt")(reparseReceipt(input)),
        loadReceiptImage: (input) => guarded("loadReceiptImage")(loadReceiptImage(input)),
        applyReceiptSplit: (input) => guarded("applyReceiptSplit")(applyReceiptSplit(input)),
        updateDisplayName: (input) => guarded("updateDisplayName")(updateDisplayName(input)),
        exportAccountData: guarded("exportAccountData")(exportAccountData),
        deleteAccount: guarded("deleteAccount")(deleteAccount),
      });
    }),
  );
}
