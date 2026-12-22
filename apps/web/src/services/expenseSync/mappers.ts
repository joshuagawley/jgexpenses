import { Effect, Schema } from "effect";
import type { ScheduledSettlement as ApiScheduledSettlement } from "#/api/generated.ts";
import { DEV_DEFAULT_USER_ID } from "#/services/AuthService.ts";
import { ExpenseSyncError, LocalStateError } from "#/services/expenseSync/errors.ts";
import {
  type BankTransaction,
  type DayRate,
  type GroupConfig,
  GroupConfigSchema,
  type GroupSnapshot,
  type MemberProfile,
  projectGroupSnapshot,
  type ScheduledSettlementInfo,
  SplitwiseImportSummary,
  SplitwisePreview,
  WasmGroupSnapshotSchema,
} from "#/state/ledgerSelectors.ts";
import type { WasmGroupClient } from "#/wasm/jgexpenses_core_wasm.js";

export const decodeWasmGroupSnapshot = Schema.decodeUnknownEffect(
  Schema.fromJsonString(WasmGroupSnapshotSchema),
);
export const decodeSplitwisePreview = Schema.decodeUnknownEffect(
  Schema.fromJsonString(SplitwisePreview),
);
export const decodeSplitwiseImportSummary = Schema.decodeUnknownEffect(
  Schema.fromJsonString(SplitwiseImportSummary),
);

export const MAX_STATEMENT_UPLOAD_BYTES = 5 * 1024 * 1024;
export const GroupListSchema = Schema.Array(GroupConfigSchema);
const CachedBankTransactionSchema = Schema.Struct({
  id: Schema.String,
  isoDate: Schema.String,
  merchant: Schema.String,
  bank: Schema.String,
  amountMinor: Schema.Number,
  currency: Schema.optional(Schema.String),
});
export const BankInboxSchema = Schema.Array(CachedBankTransactionSchema);

export const CURRENT_USER_ID = DEV_DEFAULT_USER_ID;

export const computeInitials = (name: string): string => {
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

export const normalizeMemberProfile = (member: MemberProfile): MemberProfile => {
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

export const toGroupConfig = (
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

export const toScheduledSettlementInfo = (s: ApiScheduledSettlement): ScheduledSettlementInfo => ({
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

export const wireDayRate = (dayRate: DayRate | undefined) =>
  dayRate && {
    rate_date: dayRate.rateDate,
    from: dayRate.from,
    to: dayRate.to,
    rate: dayRate.rate,
  };

export const storageKeysFor = (userId: string) => ({
  groupsList: `jgexpenses:v4:${userId}:groups`,
  groupPrefix: `jgexpenses:v4:${userId}:group:`,
  unreadableGroupPrefix: `jgexpenses:v4:${userId}:unreadable-group:`,
  bankInbox: `jgexpenses:v4:${userId}:bank-inbox`,
  bankDismissals: `jgexpenses:v4:${userId}:bank-dismissals`,
});

export const ignoreWithWarning =
  (context: string) =>
  <A, E, R>(eff: Effect.Effect<A, E, R>): Effect.Effect<void, never, R> =>
    eff.pipe(
      Effect.tapError((err) => Effect.logWarning(`${context}: ${String(err)}`)),
      Effect.ignore,
    );

export const extractGroupSnapshot = (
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

export const MAX_RECEIPT_UPLOAD_BYTES = 8 * 1024 * 1024;
const SUPPORTED_RECEIPT_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "text/plain"]);

export const resolveReceiptContentType = (file: File): string | null => {
  const mime = file.type.trim().toLowerCase();
  if (SUPPORTED_RECEIPT_TYPES.has(mime)) return mime;
  const name = file.name.toLowerCase();
  if (name.endsWith(".txt")) return "text/plain";
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".webp")) return "image/webp";
  return null;
};

export const bytesToBase64 = (bytes: Uint8Array): string => {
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

export interface SyncState {
  readonly activeGroups: readonly GroupConfig[];
  readonly bankInbox: readonly BankTransaction[];
  readonly clients: ReadonlyMap<string, WasmGroupClient>;
  readonly snapshots: ReadonlyMap<string, GroupSnapshot>;
  readonly snapshotUserId: string;
  /** Groups whose saved copy could not be read, so unsynced changes may be missing. */
  readonly unreadableGroupIds: ReadonlySet<string>;
}

export const emptySyncState: SyncState = {
  activeGroups: [],
  bankInbox: [],
  clients: new Map(),
  snapshots: new Map(),
  snapshotUserId: "",
  unreadableGroupIds: new Set(),
};
