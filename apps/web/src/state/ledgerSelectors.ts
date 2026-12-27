import { Schema } from "effect";
import { formatRate } from "#/design/MoneyText.ts";
import { Problem } from "#/i18n/problem.ts";
import { AuthState, UserProfile } from "#/state/session.ts";

export const BreakdownLine = Schema.Struct({
  otherUserId: Schema.String,
  otherName: Schema.String,
  direction: Schema.Literals(["credit", "debt"]),
  amountMinor: Schema.Number,
});
export type BreakdownLine = typeof BreakdownLine.Type;

export const SettlementPayment = Schema.Struct({
  fromUserId: Schema.String,
  toUserId: Schema.String,
  amountMinor: Schema.Number,
});
export type SettlementPayment = typeof SettlementPayment.Type;

export const RecurrenceFrequency = Schema.Literals(["weekly", "fortnightly", "monthly"]);
export type RecurrenceFrequency = typeof RecurrenceFrequency.Type;

export const ScheduledSettlementStatus = Schema.Literals(["active", "paused", "completed"]);
export type ScheduledSettlementStatus = typeof ScheduledSettlementStatus.Type;

export const ScheduledSettlementInfo = Schema.Struct({
  id: Schema.String,
  groupId: Schema.String,
  fromUser: Schema.String,
  toUser: Schema.String,
  baseAmountMinor: Schema.Number,
  note: Schema.NullOr(Schema.String),
  frequency: RecurrenceFrequency,
  startDate: Schema.String,
  endDate: Schema.NullOr(Schema.String),
  nextRunDate: Schema.NullOr(Schema.String),
  status: ScheduledSettlementStatus,
  createdBy: Schema.String,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type ScheduledSettlementInfo = typeof ScheduledSettlementInfo.Type;

export const MemberBalance = Schema.Struct({
  userId: Schema.String,
  name: Schema.String,
  fullName: Schema.String,
  email: Schema.String,
  initials: Schema.String,
  isMe: Schema.Boolean,
  netMinor: Schema.Number,
  breakdown: Schema.Array(BreakdownLine),
});
export type MemberBalance = typeof MemberBalance.Type;

export const ShareSummary = Schema.Struct({
  userId: Schema.String,
  name: Schema.String,
  amountMinor: Schema.Number,
});
export type ShareSummary = typeof ShareSummary.Type;

export const ReceiptLineItem = Schema.Struct({
  name: Schema.String,
  totalMinor: Schema.Number,
  assignedTo: Schema.Array(Schema.String),
});
export type ReceiptLineItem = typeof ReceiptLineItem.Type;

export const ReceiptDetails = Schema.Struct({
  receiptId: Schema.String,
  merchant: Schema.NullOr(Schema.String),
  items: Schema.Array(ReceiptLineItem),
  taxMinor: Schema.Number,
  tipMinor: Schema.Number,
  discountMinor: Schema.Number,
  needsReview: Schema.Boolean,
});
export type ReceiptDetails = typeof ReceiptDetails.Type;

export const ReceiptPreview = Schema.Struct({
  receiptId: Schema.String,
  contentType: Schema.String,
  dataBase64: Schema.String,
});
export type ReceiptPreview = typeof ReceiptPreview.Type;

export const SplitSpec = Schema.Union([
  Schema.Struct({
    mode: Schema.Literal("equal"),
    participants: Schema.Array(Schema.String),
  }),
  Schema.Struct({
    mode: Schema.Literal("weighted"),
    weights: Schema.Array(
      Schema.Struct({
        user_id: Schema.String,
        weight: Schema.Number,
      }),
    ),
  }),
  Schema.Struct({
    mode: Schema.Literal("exact"),
    splits: Schema.Array(
      Schema.Struct({
        user_id: Schema.String,
        amount_minor: Schema.Number,
      }),
    ),
  }),
]);
export type SplitSpec = typeof SplitSpec.Type;

export const RecurringExpenseInfo = Schema.Struct({
  id: Schema.String,
  groupId: Schema.String,
  description: Schema.String,
  paidBy: Schema.String,
  amountMinor: Schema.Number,
  currency: Schema.String,
  split: SplitSpec,
  frequency: RecurrenceFrequency,
  startDate: Schema.String,
  endDate: Schema.NullOr(Schema.String),
  nextRunDate: Schema.NullOr(Schema.String),
  status: ScheduledSettlementStatus,
  createdBy: Schema.String,
  /** An expense is due, but its day has no exchange rate yet. */
  waitingForRate: Schema.Boolean,
});
export type RecurringExpenseInfo = typeof RecurringExpenseInfo.Type;

/** The official exchange rate to use for an expense on `date`. */
export const DayRate = Schema.Struct({
  date: Schema.String,
  from: Schema.String,
  to: Schema.String,
  rate: Schema.String,
  /** Earlier than `date` when that day has no rate of its own. */
  rateDate: Schema.String,
});
export type DayRate = typeof DayRate.Type;

export const LedgerEntry = Schema.Struct({
  id: Schema.String,
  groupId: Schema.String,
  groupName: Schema.String,
  kind: Schema.Literals(["expense", "settlement"]),
  isoDate: Schema.String,
  title: Schema.String,
  payerId: Schema.String,
  payerName: Schema.String,
  payerIsMe: Schema.Boolean,
  /** Who a settlement went to. */
  payeeId: Schema.optional(Schema.String),
  amountMinor: Schema.Number,
  currency: Schema.String,
  baseCurrency: Schema.String,
  baseAmountMinor: Schema.Number,
  /** Rate into the base currency, for entries in another one. */
  fxRateValue: Schema.optional(Schema.String),
  fxIsEstimate: Schema.Boolean,
  impactType: Schema.Literals(["credit", "debt", "settled"]),
  impactMinor: Schema.Number,
  unsynced: Schema.Boolean,
  concurrentEditFlagged: Schema.Boolean,
  shares: Schema.Array(ShareSummary),
  receipt: Schema.NullOr(ReceiptDetails),
  note: Schema.optional(Schema.NullOr(Schema.String)),
  scheduledSettlementId: Schema.optional(Schema.NullOr(Schema.String)),
  recurringExpenseId: Schema.optional(Schema.NullOr(Schema.String)),
});
export type LedgerEntry = typeof LedgerEntry.Type;

export const FailedSyncItem = Schema.Struct({
  eventId: Schema.String,
  groupId: Schema.String,
  groupName: Schema.String,
  summary: Schema.String,
  /** Missing when a bug caused it, or when an older version saved it. */
  problem: Schema.NullOr(Problem),
  isoDate: Schema.String,
});
export type FailedSyncItem = typeof FailedSyncItem.Type;

export const GroupSnapshot = Schema.Struct({
  groupId: Schema.String,
  name: Schema.String,
  baseCurrency: Schema.String,
  fxRates: Schema.Record(Schema.String, Schema.String),
  pendingCount: Schema.Number,
  lastSeq: Schema.Number,
  yourNetMinor: Schema.Number,
  yourSyncedNetMinor: Schema.Number,
  members: Schema.Array(MemberBalance),
  entries: Schema.Array(LedgerEntry),
  failedItems: Schema.Array(FailedSyncItem),
  activeScheduledCount: Schema.optional(Schema.Number),
  activeRecurringCount: Schema.optional(Schema.Number),
});
export type GroupSnapshot = typeof GroupSnapshot.Type;

/** Scheduled settlements and repeating expenses that are still running. */
export const activeScheduleCount = (group: GroupSnapshot): number =>
  (group.activeScheduledCount ?? 0) + (group.activeRecurringCount ?? 0);

export const BankTransaction = Schema.Struct({
  id: Schema.String,
  isoDate: Schema.String,
  merchant: Schema.String,
  bank: Schema.String,
  amountMinor: Schema.Number,
  currency: Schema.String,
});
export type BankTransaction = typeof BankTransaction.Type;

/** What importing a Splitwise export would add; amounts are in the group's base currency. */
export const SplitwisePreview = Schema.Struct({
  members: Schema.Array(Schema.String),
  net_minor: Schema.Array(Schema.Number),
  expenses: Schema.Number,
  settlements: Schema.Number,
  no_effect: Schema.Number,
  already_recorded: Schema.Number,
});
export type SplitwisePreview = typeof SplitwisePreview.Type;

export const SplitwiseImportSummary = Schema.Struct({
  expenses: Schema.Number,
  settlements: Schema.Number,
  already_recorded: Schema.Number,
});
export type SplitwiseImportSummary = typeof SplitwiseImportSummary.Type;

export const WorkspaceSnapshot = Schema.Struct({
  currentUserId: Schema.String,
  currentUser: UserProfile,
  auth: AuthState,
  groups: Schema.Array(GroupSnapshot),
  bankInbox: Schema.Array(BankTransaction),
  totalPendingCount: Schema.Number,
  totalFailedCount: Schema.Number,
  /** Groups whose saved copy on this device could not be read. */
  unreadableGroupIds: Schema.Array(Schema.String),
});
export type WorkspaceSnapshot = typeof WorkspaceSnapshot.Type;

export const GroupInviteInfo = Schema.Struct({
  code: Schema.String,
  groupId: Schema.String,
  expiresAt: Schema.String,
  useCount: Schema.optional(Schema.Number),
});
export type GroupInviteInfo = typeof GroupInviteInfo.Type;

export const AccountExportResponse = Schema.StructWithRest(
  Schema.Struct({
    exported_at: Schema.String,
    profile: Schema.Json,
    groups: Schema.Array(Schema.Json),
    bank_inbox: Schema.Array(Schema.Json),
  }),
  [Schema.Record(Schema.String, Schema.Json)],
);
export type AccountExportResponse = typeof AccountExportResponse.Type;

const compareIsoDesc = (
  a: { readonly isoDate: string },
  b: { readonly isoDate: string },
): number => {
  if (b.isoDate < a.isoDate) return -1;
  if (b.isoDate > a.isoDate) return 1;
  return 0;
};

/** E.g. "1 USD = €0.92", for entries in another currency than their group's. */
export const fxRateLabel = (entry: LedgerEntry): string | null =>
  entry.fxRateValue === undefined
    ? null
    : `1 ${entry.currency} = ${formatRate(entry.fxRateValue, entry.baseCurrency)}`;

export const emptyWorkspace: WorkspaceSnapshot = {
  currentUserId: "",
  currentUser: {
    userId: "",
    displayName: "",
    email: "",
  },
  auth: {
    mode: "dev",
    oidcEnabled: false,
    neonAuthEnabled: false,
    allowDevAuth: true,
    devUsers: [],
  },
  groups: [],
  bankInbox: [],
  totalPendingCount: 0,
  totalFailedCount: 0,
  unreadableGroupIds: [],
};

export const findGroup = (
  workspace: WorkspaceSnapshot,
  groupId: string,
): GroupSnapshot | undefined =>
  workspace.groups.find((g) => g.groupId === groupId) ?? workspace.groups[0];

export const findEntry = (
  workspace: WorkspaceSnapshot,
  entryId: string | null,
): LedgerEntry | undefined => {
  if (!entryId) return undefined;
  for (const group of workspace.groups) {
    const hit = group.entries.find((e) => e.id === entryId);
    if (hit) return hit;
  }
  return undefined;
};

export const allEntriesSorted = (workspace: WorkspaceSnapshot): readonly LedgerEntry[] =>
  workspace.groups.flatMap((g) => g.entries).sort(compareIsoDesc);

/** Your simplified debts in the group, optionally only those with one person. */
export const debtsToSettle = (
  group: GroupSnapshot,
  withUserId: string | null = null,
): readonly BreakdownLine[] =>
  (group.members.find((m) => m.isMe)?.breakdown ?? []).filter(
    (line) => withUserId === null || line.otherUserId === withUserId,
  );

/** Payments between you and each person you owe or are owed, for the amounts entered. */
export const settlementsForGroup = (
  group: GroupSnapshot,
  withUserId: string | null,
  amounts: Readonly<Record<string, number>>,
): readonly SettlementPayment[] => {
  const me = group.members.find((m) => m.isMe);
  if (!me) return [];
  return debtsToSettle(group, withUserId).flatMap(({ otherUserId, direction }) => {
    const amountMinor = amounts[otherUserId];
    if (amountMinor === undefined) return [];
    return direction === "debt"
      ? { fromUserId: me.userId, toUserId: otherUserId, amountMinor }
      : { fromUserId: otherUserId, toUserId: me.userId, amountMinor };
  });
};
