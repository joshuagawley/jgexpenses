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
  type ScheduledSettlement as ApiScheduledSettlement,
  type BadRequestBody,
  type BankInboxItem,
  type ClientErrorReport,
  type ConflictBody,
  type ForbiddenBody,
  type NotFoundBody,
  SyncRequest,
  type UnauthorizedBody,
  type UpdateScheduledSettlementRequest,
} from "#/api/generated.ts";
import { AuthService, DEV_DEFAULT_USER_ID } from "#/services/AuthService.ts";
import { loadLedgerCore } from "#/state/ledgerCore.ts";
import {
  type BankTransaction,
  type DayRate,
  type GroupConfig,
  GroupConfigSchema,
  type GroupInviteInfo,
  type GroupSnapshot,
  type MemberProfile,
  projectGroupSnapshot,
  type ReceiptLineItem,
  type ReceiptPreview,
  type RecurrenceFrequency,
  type ScheduledSettlementInfo,
  type ScheduledSettlementStatus,
  type SettlementPayment,
  type SplitSpec,
  SplitwiseImportSummary,
  SplitwisePreview,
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
  RecurrenceFrequency,
  ScheduledSettlementInfo,
  ScheduledSettlementStatus,
  ShareSummary,
  SplitSpec,
  SplitwiseImportSummary,
  SplitwisePreview,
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
const decodeSplitwisePreview = Schema.decodeUnknownEffect(Schema.fromJsonString(SplitwisePreview));
const decodeSplitwiseImportSummary = Schema.decodeUnknownEffect(
  Schema.fromJsonString(SplitwiseImportSummary),
);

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

const fallbackDisplayName = (displayName: string, email: string): string => {
  const trimmed = displayName.trim();
  if (trimmed.length > 0) return trimmed;
  const localPart = (email.split("@")[0] ?? "").trim();
  return localPart.length > 0 ? localPart : "Member";
};

const normalizeMemberProfile = (member: MemberProfile): MemberProfile => {
  const safeName = fallbackDisplayName(member.fullName || member.name, member.email);
  return {
    ...member,
    name: member.isMe ? "You" : safeName,
    fullName: safeName,
    initials: computeInitials(safeName),
  };
};

const toMemberProfile = (
  member: { readonly user_id: string; readonly display_name: string; readonly email: string },
  currentUserId: string,
): MemberProfile => {
  const isMe = member.user_id === currentUserId;
  const safeName = fallbackDisplayName(member.display_name, member.email);
  return {
    userId: member.user_id,
    name: isMe ? "You" : safeName,
    fullName: safeName,
    email: member.email,
    initials: computeInitials(safeName),
    isMe,
  };
};

const toGroupConfig = (
  api: {
    readonly group_id: string;
    readonly name: string;
    readonly base_currency: string;
    readonly current_seq?: number;
    readonly active_scheduled_settlement_count?: number;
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
  activeScheduledCount: api.active_scheduled_settlement_count ?? 0,
});

const toScheduledSettlementInfo = (s: ApiScheduledSettlement): ScheduledSettlementInfo => ({
  id: s.id,
  groupId: s.group_id,
  fromUser: s.from_user,
  toUser: s.to_user,
  baseAmountMinor: s.base_amount_minor,
  note: s.note ?? null,
  frequency: s.frequency,
  startDate: s.start_date,
  endDate: s.end_date ?? null,
  nextRunDate: s.next_run_date ?? null,
  status: s.status,
  createdBy: s.created_by,
  createdAt: s.created_at,
  updatedAt: s.updated_at,
});

const storageKeysFor = (userId: string) => ({
  groupsList: `jgexpenses:v4:${userId}:groups`,
  groupPrefix: `jgexpenses:v4:${userId}:group:`,
  unreadableGroupPrefix: `jgexpenses:v4:${userId}:unreadable-group:`,
  bankInbox: `jgexpenses:v4:${userId}:bank-inbox`,
  bankDismissals: `jgexpenses:v4:${userId}:bank-dismissals`,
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
  /** Groups whose saved copy could not be read, so unsynced changes may be missing. */
  readonly unreadableGroupIds: ReadonlySet<string>;
}

const emptySyncState: SyncState = {
  activeGroups: [],
  bankInbox: [],
  clients: new Map(),
  snapshots: new Map(),
  snapshotUserId: "",
  unreadableGroupIds: new Set(),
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
      readonly occurredOn?: string | undefined;
      readonly dayRate?: DayRate | undefined;
      /** The inbox row this expense splits, which leaves the inbox. */
      readonly bankId?: string | undefined;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    updateExpense(input: {
      readonly groupId: string;
      readonly expenseId: string;
      readonly paidBy: string;
      readonly description: string;
      readonly amountMinor: number;
      readonly currency: string;
      readonly split: SplitSpec;
      readonly occurredOn?: string | undefined;
      readonly dayRate?: DayRate | undefined;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    loadDayRate(input: {
      readonly from: string;
      readonly to: string;
      readonly date: string;
    }): Effect.Effect<DayRate, ExpenseSyncError>;
    deleteExpense(input: {
      readonly groupId: string;
      readonly expenseId: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    recordSettlement(input: {
      readonly groupId: string;
      readonly payments: readonly SettlementPayment[];
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    updateSettlement(input: {
      readonly groupId: string;
      readonly settlementId: string;
      readonly amountMinor: number;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    deleteSettlement(input: {
      readonly groupId: string;
      readonly settlementId: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    dismissBankTransaction(input: {
      readonly bankId: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    previewSplitwise(input: {
      readonly groupId: string;
      readonly file: File;
    }): Effect.Effect<
      { readonly csv: string; readonly preview: SplitwisePreview },
      ExpenseSyncError
    >;
    importSplitwise(input: {
      readonly groupId: string;
      readonly csv: string;
      readonly memberIds: readonly string[];
    }): Effect.Effect<
      { readonly workspace: WorkspaceSnapshot; readonly summary: SplitwiseImportSummary },
      ExpenseSyncError
    >;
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
    readonly refreshWorkspace: Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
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
    listScheduledSettlements(input: {
      readonly groupId: string;
    }): Effect.Effect<readonly ScheduledSettlementInfo[], ExpenseSyncError>;
    createScheduledSettlement(input: {
      readonly groupId: string;
      readonly fromUser: string;
      readonly toUser: string;
      readonly baseAmountMinor: number;
      readonly note: string | null;
      readonly frequency: RecurrenceFrequency;
      readonly startDate: string;
      readonly endDate: string | null;
    }): Effect.Effect<
      {
        readonly workspace: WorkspaceSnapshot;
        readonly schedule: ScheduledSettlementInfo;
        readonly materializedCount: number;
      },
      ExpenseSyncError
    >;
    updateScheduledSettlement(input: {
      readonly groupId: string;
      readonly scheduleId: string;
      readonly fromUser?: string | undefined;
      readonly toUser?: string | undefined;
      readonly baseAmountMinor?: number | undefined;
      readonly note?: string | undefined;
      readonly frequency?: RecurrenceFrequency | undefined;
      readonly startDate?: string | undefined;
      readonly endDate?: string | null | undefined;
      readonly clearEndDate?: boolean | undefined;
      readonly status?: ScheduledSettlementStatus | undefined;
    }): Effect.Effect<
      {
        readonly workspace: WorkspaceSnapshot;
        readonly schedule: ScheduledSettlementInfo;
        readonly materializedCount: number;
      },
      ExpenseSyncError
    >;
    deleteScheduledSettlement(input: {
      readonly groupId: string;
      readonly scheduleId: string;
    }): Effect.Effect<
      { readonly workspace: WorkspaceSnapshot; readonly scheduleId: string },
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

      /** Sends dismissals the server has not confirmed and returns those still waiting. */
      const sendBankDismissals = (
        userId: string,
        added: readonly string[] = [],
      ): Effect.Effect<readonly string[]> =>
        bankDismissalsMutex.withPermit(
          Effect.gen(function* () {
            const key = storageKeysFor(userId).bankDismissals;
            const save = (ids: readonly string[]) =>
              (ids.length > 0 ? bankDismissalsStore.set(key, ids) : kv.remove(key)).pipe(
                ignoreWithWarning("Failed to save bank dismissals"),
              );
            const saved = yield* bankDismissalsStore.get(key).pipe(
              Effect.tapError((err) =>
                Effect.logWarning(`Failed to read bank dismissals: ${String(err)}`),
              ),
              Effect.orElseSucceed(() => Option.none()),
            );
            const queued = [...new Set([...Option.getOrElse(saved, () => []), ...added])];
            if (queued.length === 0) return [];
            if (added.length > 0) yield* save(queued);
            const waiting = yield* Effect.filter(queued, (id) =>
              authedApi["Bank inbox"].dismissBankTransaction({ params: { tx_id: id } }).pipe(
                Effect.mapError(toSyncError),
                Effect.as(false),
                Effect.catch((err) =>
                  Effect.as(
                    Effect.logWarning(`Failed to dismiss bank transaction ${id}: ${String(err)}`),
                    // A row the server no longer has needs no dismissing.
                    !(err.reason._tag === "ApiRejectedError" && err.reason.status === 404),
                  ),
                ),
              ),
            );
            yield* save(waiting);
            return waiting;
          }),
        );

      const replaceBankInbox = (
        userId: string,
        rows: readonly BankInboxItem[],
        waitingDismissals: readonly string[],
      ): Effect.Effect<void> =>
        Ref.update(stateRef, (s) => ({
          ...s,
          bankInbox: rows
            .filter((t) => !waitingDismissals.includes(t.id))
            .map((t) => ({
              id: t.id,
              isoDate: t.iso_date,
              merchant: t.merchant,
              bank: t.bank,
              amountMinor: t.amount_minor,
              currency: t.currency,
            })),
        })).pipe(Effect.andThen(persistBankInbox(userId)));

      const refreshBankInboxFromServer: Effect.Effect<boolean> = Effect.gen(function* () {
        const uid = yield* currentUserIdEffect;
        const waiting = yield* sendBankDismissals(uid);
        const { transactions } = yield* authedApi["Bank inbox"]
          .listBankInbox()
          .pipe(Effect.mapError(toSyncError));
        yield* replaceBankInbox(uid, transactions, waiting);
        return true;
      }).pipe(
        Effect.tapError((err) => Effect.logWarning(`Failed to refresh bank inbox: ${String(err)}`)),
        Effect.orElseSucceed(() => false),
      );

      const syncOneGroup = (
        groupId: string,
        opts?: { readonly pullOnly?: boolean },
      ): Effect.Effect<void, ExpenseSyncError> =>
        withGroupSyncLock(
          groupId,
          Effect.gen(function* () {
            const pullOnly = opts?.pullOnly === true;
            const { clients } = yield* Ref.get(stateRef);
            const client = clients.get(groupId);
            if (!client) {
              return yield* new ExpenseSyncError({
                reason: new LocalStateError({ message: `Unknown group ${groupId}` }),
              });
            }
            const uid = yield* currentUserIdEffect;
            const splitsBankRows = !pullOnly && client.pending_bank_tx_ids().length > 0;
            let dirty = false;
            yield* drainSyncPages(() =>
              Effect.gen(function* () {
                const { prevSeq, payload: decoded } = yield* withWasmLock(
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
                const payload = pullOnly ? { ...decoded, commands: [], bank_links: {} } : decoded;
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
                Effect.suspend(() => (dirty ? withWasmLock(saveGroup(uid, groupId)) : Effect.void)),
              ),
            );
            // Brings back any row whose split the server rejected.
            if (splitsBankRows) yield* refreshBankInboxFromServer;
          }),
        );

      const fetchServerGroups = currentUserIdEffect.pipe(
        Effect.flatMap((uid) =>
          authedApi.Groups.listGroups().pipe(
            Effect.mapError(toSyncError),
            Effect.map((payload) => payload.groups.map((g) => toGroupConfig(g, uid))),
          ),
        ),
      );

      const pullGroupsBehindServer = (opts?: {
        readonly pullOnly?: boolean;
      }): Effect.Effect<void, ExpenseSyncError> =>
        Effect.gen(function* () {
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
              syncOneGroup(cfg.groupId, opts).pipe(
                Effect.catchIf(
                  (err) => err.reason._tag !== "UnauthenticatedError",
                  (err) =>
                    Effect.logWarning(
                      `Failed to pull updates for group ${cfg.groupId}: ${String(err)}`,
                    ),
                ),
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
          yield* pullGroupsBehindServer();
        }
      });

      const [ensureInitialized, invalidateInitialized] = yield* Effect.cachedInvalidateWithTTL(
        bootstrapWorkspace,
        (exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero),
      );

      const buildSnapshotOnly: Effect.Effect<WorkspaceSnapshot, ExpenseSyncError> = withWasmLock(
        Effect.gen(function* () {
          const { currentUser, auth: authState } = yield* auth.getState;
          const {
            activeGroups,
            bankInbox,
            clients,
            snapshots,
            snapshotUserId,
            unreadableGroupIds,
          } = yield* Ref.get(stateRef);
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

      const loadWorkspaceUnlocked = invalidateInitialized.pipe(
        Effect.andThen(ensureInitialized),
        Effect.andThen(buildSnapshotOnly),
      );

      const resetAndReloadWorkspaceUnlocked = Ref.set(stateRef, emptySyncState).pipe(
        Effect.andThen(loadWorkspaceUnlocked),
      );

      const runAndSnapshot = <A>(eff: Effect.Effect<A, ExpenseSyncError>) =>
        ensureInitialized.pipe(Effect.andThen(eff), Effect.andThen(buildSnapshotOnly));

      const removeBankRow = (bankId: string): Effect.Effect<void> =>
        Ref.update(stateRef, (s) => ({
          ...s,
          bankInbox: s.bankInbox.filter((b) => b.id !== bankId),
        })).pipe(Effect.andThen(currentUserIdEffect), Effect.flatMap(persistBankInbox));

      const requireBankRow = (bankId: string) =>
        Ref.get(stateRef).pipe(
          Effect.flatMap(({ bankInbox }) =>
            bankInbox.some((b) => b.id === bankId)
              ? Effect.void
              : Effect.fail(
                  new ExpenseSyncError({
                    reason: new LocalStateError({ message: "Bank transaction not found" }),
                  }),
                ),
          ),
        );

      const wireDayRate = (dayRate: DayRate | undefined) =>
        dayRate && {
          rate_date: dayRate.rateDate,
          from: dayRate.from,
          to: dayRate.to,
          rate: dayRate.rate,
        };

      const recordExpense = (input: {
        readonly groupId: string;
        readonly paidBy: string;
        readonly description: string;
        readonly amountMinor: number;
        readonly currency: string;
        readonly split?: SplitSpec | undefined;
        readonly occurredOn?: string | undefined;
        readonly dayRate?: DayRate | undefined;
        readonly bankId?: string | undefined;
      }) =>
        runAndSnapshot(
          Effect.gen(function* () {
            const amountMinor = yield* validatePositiveMinorAmount(input.amountMinor);
            if (input.bankId !== undefined) yield* requireBankRow(input.bankId);
            yield* changeGroup(input.groupId, (client, uid, cfg) => {
              const split: SplitSpec = input.split ?? {
                mode: "equal",
                participants: cfg.members.map((m) => m.userId),
              };
              client.record_expense_json(
                uid,
                JSON.stringify({
                  paid_by: input.paidBy,
                  description: input.description,
                  amount_minor: Number(amountMinor),
                  currency_code: input.currency,
                  split,
                  occurred_on: input.occurredOn,
                  day_rate: wireDayRate(input.dayRate),
                  bank_tx_id: input.bankId,
                }),
              );
            });
            if (input.bankId !== undefined) yield* removeBankRow(input.bankId);
          }),
        );

      const updateExpense = (input: {
        readonly groupId: string;
        readonly expenseId: string;
        readonly paidBy: string;
        readonly description: string;
        readonly amountMinor: number;
        readonly currency: string;
        readonly split: SplitSpec;
        readonly occurredOn?: string | undefined;
        readonly dayRate?: DayRate | undefined;
      }) =>
        runAndSnapshot(
          validatePositiveMinorAmount(input.amountMinor).pipe(
            Effect.flatMap((amountMinor) =>
              changeGroup(input.groupId, (client, uid) => {
                client.update_expense_json(
                  uid,
                  JSON.stringify({
                    expense_id: input.expenseId,
                    description: input.description,
                    paid_by: input.paidBy,
                    amount_minor: Number(amountMinor),
                    currency_code: input.currency,
                    split: input.split,
                    occurred_on: input.occurredOn,
                    day_rate: wireDayRate(input.dayRate),
                  }),
                );
              }),
            ),
          ),
        );

      const loadDayRate = ({
        from,
        to,
        date,
      }: {
        readonly from: string;
        readonly to: string;
        readonly date: string;
      }) =>
        authedApi["Exchange rates"].getFxRate({ params: { from, to, date } }).pipe(
          Effect.mapError(toSyncError),
          Effect.map(
            (res): DayRate => ({
              date,
              from,
              to,
              rate: res.rate,
              rateDate: res.rate_date,
            }),
          ),
        );

      const deleteExpense = (input: { readonly groupId: string; readonly expenseId: string }) =>
        runAndSnapshot(
          changeGroup(input.groupId, (client, uid) => {
            client.delete_expense(uid, input.expenseId);
          }),
        );

      const recordSettlement = (input: {
        readonly groupId: string;
        readonly payments: readonly SettlementPayment[];
      }) =>
        runAndSnapshot(
          Effect.forEach(input.payments, (p) =>
            Effect.map(validatePositiveMinorAmount(p.amountMinor), (amount) => ({ ...p, amount })),
          ).pipe(
            Effect.flatMap((payments) =>
              changeGroup(input.groupId, (client, uid) => {
                for (const p of payments) {
                  client.record_settlement(uid, p.fromUserId, p.toUserId, p.amount);
                }
              }),
            ),
          ),
        );

      const updateSettlement = (input: {
        readonly groupId: string;
        readonly settlementId: string;
        readonly amountMinor: number;
      }) =>
        runAndSnapshot(
          validatePositiveMinorAmount(input.amountMinor).pipe(
            Effect.flatMap((amountMinor) =>
              changeGroup(input.groupId, (client, uid) => {
                client.update_settlement(uid, input.settlementId, amountMinor);
              }),
            ),
          ),
        );

      const deleteSettlement = (input: {
        readonly groupId: string;
        readonly settlementId: string;
      }) =>
        runAndSnapshot(
          changeGroup(input.groupId, (client, uid) => {
            client.delete_settlement(uid, input.settlementId);
          }),
        );

      const dismissBankTransaction = (input: { readonly bankId: string }) =>
        runAndSnapshot(
          Effect.gen(function* () {
            yield* removeBankRow(input.bankId);
            const uid = yield* currentUserIdEffect;
            yield* sendBankDismissals(uid, [input.bankId]);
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

      const invalidLocalResult = (err: Schema.SchemaError) =>
        new ExpenseSyncError({
          reason: new LocalStateError({
            message: `Invalid local result: ${err.message}`,
            cause: err,
          }),
        });

      const previewSplitwise = (input: { readonly groupId: string; readonly file: File }) =>
        ensureInitialized.pipe(
          Effect.andThen(
            Effect.gen(function* () {
              const csv = yield* readUploadText(input.file, "Splitwise export");
              const json = yield* withWasmLock(
                getGroupAndClient(input.groupId).pipe(
                  Effect.flatMap(({ client }) => trySync(() => client.preview_splitwise_json(csv))),
                ),
              );
              const preview = yield* decodeSplitwisePreview(json).pipe(
                Effect.mapError(invalidLocalResult),
              );
              return { csv, preview };
            }),
          ),
        );

      const importSplitwise = (input: {
        readonly groupId: string;
        readonly csv: string;
        readonly memberIds: readonly string[];
      }) =>
        ensureInitialized.pipe(
          Effect.andThen(
            Effect.gen(function* () {
              const json = yield* changeGroup(input.groupId, (client, uid) =>
                client.import_splitwise_json(
                  uid,
                  JSON.stringify({ csv: input.csv, member_ids: input.memberIds }),
                ),
              );
              const summary = yield* decodeSplitwiseImportSummary(json).pipe(
                Effect.mapError(invalidLocalResult),
              );
              return { workspace: yield* buildSnapshotOnly, summary };
            }),
          ),
        );

      const importBankStatement = (input: { readonly file: File }) =>
        ensureInitialized.pipe(
          Effect.andThen(
            Effect.gen(function* () {
              const content = yield* readUploadText(input.file, "Bank statement");
              const res = yield* authedApi["Bank inbox"]
                .importBankStatement({
                  payload: { filename: input.file.name || "statement.csv", content },
                })
                .pipe(Effect.mapError(toSyncError));
              const uid = yield* currentUserIdEffect;
              yield* replaceBankInbox(uid, res.transactions, yield* sendBankDismissals(uid));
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
          changeGroup(input.groupId, (client) => client.dismiss_failed(input.eventId)),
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

      const refreshWorkspace = runAndSnapshot(
        Effect.gen(function* () {
          const [serverGroups] = yield* Effect.all(
            [
              fetchServerGroups.pipe(
                Effect.catchIf(
                  (err) => err.reason._tag !== "UnauthenticatedError",
                  (err) =>
                    Effect.as(Effect.logWarning(`Failed to refresh groups: ${String(err)}`), null),
                ),
              ),
              refreshBankInboxFromServer,
            ],
            { concurrency: "unbounded" },
          );
          if (serverGroups !== null) {
            const uid = yield* currentUserIdEffect;
            yield* hydrateLocalForUser(uid, serverGroups, { skipBankInbox: true });
            yield* pullGroupsBehindServer({ pullOnly: true });
          }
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
            return { ...s, activeGroups, clients };
          });
          const uid = yield* currentUserIdEffect;
          yield* persistGroupList(uid);
          yield* withWasmLock(saveGroup(uid, cfg.groupId));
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

      const activeScheduleIdsByGroup = new Map<string, Set<string>>();

      const setGroupActiveScheduledCount = (groupId: string, count: number): Effect.Effect<void> =>
        Effect.gen(function* () {
          const uid = yield* currentUserIdEffect;
          yield* Ref.update(stateRef, (s) => {
            const snapshots = new Map(s.snapshots);
            snapshots.delete(groupId);
            return {
              ...s,
              activeGroups: s.activeGroups.map((cfg) =>
                cfg.groupId === groupId ? { ...cfg, activeScheduledCount: count } : cfg,
              ),
              snapshots,
            };
          });
          yield* persistGroupList(uid);
        });

      const syncActiveScheduleTracking = (
        groupId: string,
        schedules: readonly ScheduledSettlementInfo[],
      ): Effect.Effect<void> => {
        const activeIds = new Set(schedules.filter((s) => s.status === "active").map((s) => s.id));
        activeScheduleIdsByGroup.set(groupId, activeIds);
        return setGroupActiveScheduledCount(groupId, activeIds.size);
      };

      const applyScheduleStatusChange = (
        groupId: string,
        scheduleId: string,
        status: ScheduledSettlementStatus | "deleted",
      ): Effect.Effect<void> => {
        const tracked = activeScheduleIdsByGroup.get(groupId);
        if (tracked) {
          if (status === "active") {
            tracked.add(scheduleId);
          } else {
            tracked.delete(scheduleId);
          }
          return setGroupActiveScheduledCount(groupId, tracked.size);
        }
        if (status === "active") {
          return Ref.get(stateRef).pipe(
            Effect.flatMap((s) => {
              const current =
                s.activeGroups.find((g) => g.groupId === groupId)?.activeScheduledCount ?? 0;
              return setGroupActiveScheduledCount(groupId, current + 1);
            }),
          );
        }
        return Effect.void;
      };

      const listScheduledSettlements = (input: { readonly groupId: string }) =>
        ensureInitialized.pipe(
          Effect.andThen(
            authedApi.Groups.listScheduledSettlements({
              params: { group_id: input.groupId },
            }).pipe(Effect.mapError(toSyncError)),
          ),
          Effect.map((res) => res.scheduled_settlements.map(toScheduledSettlementInfo)),
          Effect.tap((schedules) => syncActiveScheduleTracking(input.groupId, schedules)),
        );

      const createScheduledSettlement = (input: {
        readonly groupId: string;
        readonly fromUser: string;
        readonly toUser: string;
        readonly baseAmountMinor: number;
        readonly note: string | null;
        readonly frequency: RecurrenceFrequency;
        readonly startDate: string;
        readonly endDate: string | null;
      }) =>
        ensureInitialized.pipe(
          Effect.andThen(validatePositiveMinorAmount(input.baseAmountMinor)),
          Effect.flatMap((amountMinor) =>
            Effect.gen(function* () {
              const res = yield* authedApi.Groups.createScheduledSettlement({
                params: { group_id: input.groupId },
                payload: {
                  from_user: input.fromUser,
                  to_user: input.toUser,
                  base_amount_minor: Number(amountMinor),
                  note: input.note,
                  frequency: input.frequency,
                  start_date: input.startDate,
                  end_date: input.endDate,
                },
              }).pipe(Effect.mapError(toSyncError));
              const schedule = toScheduledSettlementInfo(res.scheduled_settlement);
              yield* applyScheduleStatusChange(input.groupId, schedule.id, schedule.status);
              if (res.materialized_count > 0) {
                yield* syncOneGroup(input.groupId);
              }
              return {
                workspace: yield* buildSnapshotOnly,
                schedule,
                materializedCount: res.materialized_count,
              };
            }),
          ),
        );

      const buildUpdateSchedulePayload = (
        input: {
          readonly fromUser?: string | undefined;
          readonly toUser?: string | undefined;
          readonly note?: string | undefined;
          readonly frequency?: RecurrenceFrequency | undefined;
          readonly startDate?: string | undefined;
          readonly endDate?: string | null | undefined;
          readonly clearEndDate?: boolean | undefined;
          readonly status?: ScheduledSettlementStatus | undefined;
        },
        amountMinor: number | undefined,
      ): UpdateScheduledSettlementRequest => {
        const entries: ReadonlyArray<readonly [string, Schema.Json | undefined]> = [
          ["from_user", input.fromUser],
          ["to_user", input.toUser],
          ["base_amount_minor", amountMinor],
          ["note", input.note],
          ["frequency", input.frequency],
          ["start_date", input.startDate],
          ["end_date", input.endDate],
          ["clear_end_date", input.clearEndDate],
          ["status", input.status],
        ];
        return Object.fromEntries(
          entries.filter(
            (entry): entry is readonly [string, Schema.Json] => entry[1] !== undefined,
          ),
        );
      };

      const updateScheduledSettlement = (input: {
        readonly groupId: string;
        readonly scheduleId: string;
        readonly fromUser?: string | undefined;
        readonly toUser?: string | undefined;
        readonly baseAmountMinor?: number | undefined;
        readonly note?: string | undefined;
        readonly frequency?: RecurrenceFrequency | undefined;
        readonly startDate?: string | undefined;
        readonly endDate?: string | null | undefined;
        readonly clearEndDate?: boolean | undefined;
        readonly status?: ScheduledSettlementStatus | undefined;
      }) =>
        ensureInitialized.pipe(
          Effect.andThen(
            input.baseAmountMinor !== undefined
              ? Effect.map(validatePositiveMinorAmount(input.baseAmountMinor), Number)
              : Effect.succeed(undefined),
          ),
          Effect.flatMap((amountMinor) =>
            Effect.gen(function* () {
              const res = yield* authedApi.Groups.updateScheduledSettlement({
                params: { group_id: input.groupId, schedule_id: input.scheduleId },
                payload: buildUpdateSchedulePayload(input, amountMinor),
              }).pipe(Effect.mapError(toSyncError));
              const schedule = toScheduledSettlementInfo(res.scheduled_settlement);
              yield* applyScheduleStatusChange(input.groupId, schedule.id, schedule.status);
              if (res.materialized_count > 0) {
                yield* syncOneGroup(input.groupId);
              }
              return {
                workspace: yield* buildSnapshotOnly,
                schedule,
                materializedCount: res.materialized_count,
              };
            }),
          ),
        );

      const deleteScheduledSettlement = (input: {
        readonly groupId: string;
        readonly scheduleId: string;
      }) =>
        ensureInitialized.pipe(
          Effect.andThen(
            authedApi.Groups.deleteScheduledSettlement({
              params: { group_id: input.groupId, schedule_id: input.scheduleId },
            }).pipe(Effect.mapError(toSyncError)),
          ),
          Effect.andThen(applyScheduleStatusChange(input.groupId, input.scheduleId, "deleted")),
          Effect.andThen(buildSnapshotOnly),
          Effect.map((workspace) => ({
            workspace,
            scheduleId: input.scheduleId,
          })),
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
          changeGroup(input.groupId, (client, uid) => {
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
          }),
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
              needsDisplayName: updated.needs_display_name,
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
            kv.remove(keys.bankDismissals),
            ...activeGroups.flatMap((g) => [
              kv.remove(`${keys.groupPrefix}${g.groupId}`),
              kv.remove(`${keys.unreadableGroupPrefix}${g.groupId}`),
            ]),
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
        loadDayRate,
        deleteExpense: (input) => guarded("deleteExpense")(deleteExpense(input)),
        recordSettlement: (input) => guarded("recordSettlement")(recordSettlement(input)),
        updateSettlement: (input) => guarded("updateSettlement")(updateSettlement(input)),
        deleteSettlement: (input) => guarded("deleteSettlement")(deleteSettlement(input)),
        dismissBankTransaction: (input) =>
          guarded("dismissBankTransaction")(dismissBankTransaction(input)),
        importBankStatement: (input) => guarded("importBankStatement")(importBankStatement(input)),
        previewSplitwise: (input) => guarded("previewSplitwise")(previewSplitwise(input)),
        importSplitwise: (input) => guarded("importSplitwise")(importSplitwise(input)),
        syncGroup: (input) => guarded("syncGroup")(syncGroup(input)),
        syncAllGroups: guarded("syncAllGroups")(syncAllGroups),
        refreshWorkspace: guarded("refreshWorkspace")(refreshWorkspace),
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
        listScheduledSettlements: (input) =>
          guarded("listScheduledSettlements")(listScheduledSettlements(input)),
        createScheduledSettlement: (input) =>
          guarded("createScheduledSettlement")(createScheduledSettlement(input)),
        updateScheduledSettlement: (input) =>
          guarded("updateScheduledSettlement")(updateScheduledSettlement(input)),
        deleteScheduledSettlement: (input) =>
          guarded("deleteScheduledSettlement")(deleteScheduledSettlement(input)),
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
