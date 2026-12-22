import { Schema } from "effect";
import { currencySymbol } from "#/design/MoneyText.ts";
import { AuthState, UserProfile } from "#/services/AuthService.ts";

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
  amountMinor: Schema.Number,
  currency: Schema.String,
  baseCurrency: Schema.String,
  baseAmountMinor: Schema.Number,
  fxRate: Schema.NullOr(Schema.String),
  /** The bare rate behind `fxRate`. */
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
});
export type LedgerEntry = typeof LedgerEntry.Type;

export const FailedSyncItem = Schema.Struct({
  eventId: Schema.String,
  groupId: Schema.String,
  groupName: Schema.String,
  summary: Schema.String,
  reason: Schema.String,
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
});
export type GroupSnapshot = typeof GroupSnapshot.Type;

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

export const MemberProfileSchema = Schema.Struct({
  userId: Schema.String,
  name: Schema.String,
  fullName: Schema.String,
  email: Schema.String,
  initials: Schema.String,
  isMe: Schema.Boolean,
});
export type MemberProfile = typeof MemberProfileSchema.Type;

export const GroupConfigSchema = Schema.Struct({
  groupId: Schema.String,
  name: Schema.String,
  baseCurrency: Schema.String,
  serverSeq: Schema.Number,
  members: Schema.Array(MemberProfileSchema),
  activeScheduledCount: Schema.optional(Schema.Number),
});
export type GroupConfig = typeof GroupConfigSchema.Type;

const WasmSplitSchema = Schema.Struct({
  user_id: Schema.String,
  amount_minor: Schema.Number,
});

const WasmReceiptLineItemSchema = Schema.Struct({
  name: Schema.String,
  total_minor: Schema.Number,
  assigned_to: Schema.Array(Schema.String),
});

const WasmReceiptDetailsSchema = Schema.Struct({
  receipt_id: Schema.String,
  merchant: Schema.NullOr(Schema.String),
  items: Schema.Array(WasmReceiptLineItemSchema),
  tax_minor: Schema.Number,
  tip_minor: Schema.Number,
  discount_minor: Schema.Number,
  needs_review: Schema.Boolean,
});

const WasmExpenseSchema = Schema.Struct({
  expense_id: Schema.String,
  description: Schema.String,
  paid_by: Schema.String,
  original_amount: Schema.Struct({
    amount_minor: Schema.Number,
    currency: Schema.String,
  }),
  fx_snapshot: Schema.Struct({
    base_amount_minor: Schema.Number,
    base_currency: Schema.String,
    rate: Schema.String,
    source: Schema.String,
  }),
  splits: Schema.Array(WasmSplitSchema),
  deleted: Schema.Boolean,
  updated_at: Schema.String,
  occurred_on: Schema.String,
  concurrent_edit_flagged: Schema.optional(Schema.Boolean),
});

const WasmSettlementSchema = Schema.Struct({
  from: Schema.String,
  to: Schema.String,
  amount_minor: Schema.Number,
  created_at: Schema.String,
  note: Schema.optional(Schema.NullOr(Schema.String)),
  scheduled_settlement_id: Schema.optional(Schema.NullOr(Schema.String)),
});

const WasmDebtSchema = Schema.Struct({
  from: Schema.String,
  to: Schema.String,
  amount_minor: Schema.Number,
});

const WasmFailedCommandSchema = Schema.Struct({
  event_id: Schema.String,
  summary: Schema.String,
  reason: Schema.String,
  created_at: Schema.String,
});

export const WasmGroupSnapshotSchema = Schema.Struct({
  last_seq: Schema.Number,
  expenses: Schema.Record(Schema.String, WasmExpenseSchema),
  settlements: Schema.Record(Schema.String, WasmSettlementSchema),
  receipts: Schema.optional(Schema.Record(Schema.String, WasmReceiptDetailsSchema)),
  fx_rates: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  net_balances: Schema.Record(Schema.String, Schema.Number),
  committed_balances: Schema.Record(Schema.String, Schema.Number),
  debts: Schema.Array(WasmDebtSchema),
  pending_ids: Schema.Array(Schema.String),
  pending_count: Schema.Number,
  failed_commands: Schema.Array(WasmFailedCommandSchema),
});
export type WasmGroupSnapshot = typeof WasmGroupSnapshotSchema.Type;

export const shortName = (profile: MemberProfile | undefined): string => {
  if (!profile) return "Member";
  if (profile.isMe) return "You";
  return profile.name.split(" ")[0] ?? profile.name;
};

type WasmExpense = typeof WasmExpenseSchema.Type;
type WasmDebt = typeof WasmDebtSchema.Type;
type WasmReceiptDetails = typeof WasmReceiptDetailsSchema.Type;

const toReceiptDetails = (r: WasmReceiptDetails | undefined): ReceiptDetails | null =>
  r
    ? {
        receiptId: r.receipt_id,
        merchant: r.merchant,
        items: r.items.map((item) => ({
          name: item.name,
          totalMinor: item.total_minor,
          assignedTo: [...item.assigned_to],
        })),
        taxMinor: r.tax_minor,
        tipMinor: r.tip_minor,
        discountMinor: r.discount_minor,
        needsReview: r.needs_review,
      }
    : null;

const compareIsoDesc = (
  a: { readonly isoDate: string },
  b: { readonly isoDate: string },
): number => {
  if (b.isoDate < a.isoDate) return -1;
  if (b.isoDate > a.isoDate) return 1;
  return 0;
};

const pushBreakdown = (
  byMember: Map<string, BreakdownLine[]>,
  memberId: string,
  line: BreakdownLine,
): void => {
  const existing = byMember.get(memberId);
  if (existing) {
    existing.push(line);
  } else {
    byMember.set(memberId, [line]);
  }
};

const buildBreakdownsByMember = (
  debts: readonly WasmDebt[],
  profileById: ReadonlyMap<string, MemberProfile>,
): Map<string, BreakdownLine[]> => {
  const byMember = new Map<string, BreakdownLine[]>();
  for (const d of debts) {
    pushBreakdown(byMember, d.to, {
      otherUserId: d.from,
      otherName: profileById.get(d.from)?.name ?? "Member",
      direction: "credit",
      amountMinor: d.amount_minor,
    });
    pushBreakdown(byMember, d.from, {
      otherUserId: d.to,
      otherName: profileById.get(d.to)?.name ?? "Member",
      direction: "debt",
      amountMinor: d.amount_minor,
    });
  }
  return byMember;
};

const projectExpenseEntry = (
  e: WasmExpense,
  cfg: GroupConfig,
  currentUserId: string,
  profileById: ReadonlyMap<string, MemberProfile>,
  pendingSet: ReadonlySet<string>,
  receipt: WasmReceiptDetails | undefined,
): LedgerEntry => {
  const payerProfile = profileById.get(e.paid_by);
  const myShare = e.splits.find((s) => s.user_id === currentUserId)?.amount_minor ?? 0;
  const yourNet =
    e.paid_by === currentUserId ? e.fx_snapshot.base_amount_minor - myShare : -myShare;
  const isForeign = e.original_amount.currency !== e.fx_snapshot.base_currency;

  return {
    id: e.expense_id,
    groupId: cfg.groupId,
    groupName: cfg.name,
    kind: "expense",
    // The day it happened, with the last edit's time of day to order entries within a day.
    isoDate: `${e.occurred_on}${e.updated_at.slice(10)}`,
    title: e.description,
    payerId: e.paid_by,
    payerName: shortName(payerProfile),
    amountMinor: e.original_amount.amount_minor,
    currency: e.original_amount.currency,
    baseCurrency: cfg.baseCurrency,
    baseAmountMinor: e.fx_snapshot.base_amount_minor,
    fxRate: isForeign
      ? `1 ${e.original_amount.currency} = ${currencySymbol(e.fx_snapshot.base_currency)}${e.fx_snapshot.rate}`
      : null,
    ...(isForeign ? { fxRateValue: e.fx_snapshot.rate } : {}),
    fxIsEstimate: isForeign && e.fx_snapshot.source === "cached_estimate",
    impactType: yourNet >= 0 ? "credit" : "debt",
    impactMinor: Math.abs(yourNet),
    unsynced: pendingSet.has(e.expense_id),
    concurrentEditFlagged: e.concurrent_edit_flagged ?? false,
    shares: e.splits.map((s) => ({
      userId: s.user_id,
      name: profileById.get(s.user_id)?.name ?? "Member",
      amountMinor: s.amount_minor,
    })),
    receipt: toReceiptDetails(receipt),
  };
};

export const projectGroupSnapshot = (
  cfg: GroupConfig,
  snap: WasmGroupSnapshot,
  currentUserId: string,
): GroupSnapshot => {
  const pendingSet = new Set(snap.pending_ids);
  const profileById = new Map(cfg.members.map((m) => [m.userId, m]));
  const receipts = snap.receipts ?? {};

  const breakdownsByMember = buildBreakdownsByMember(snap.debts, profileById);
  const members: MemberBalance[] = cfg.members.map((m) => ({
    ...m,
    netMinor: snap.net_balances[m.userId] ?? 0,
    breakdown: breakdownsByMember.get(m.userId) ?? [],
  }));

  const expenseEntries: LedgerEntry[] = Object.values(snap.expenses)
    .filter((e) => !e.deleted)
    .map((e) =>
      projectExpenseEntry(e, cfg, currentUserId, profileById, pendingSet, receipts[e.expense_id]),
    );

  const settlementEntries: LedgerEntry[] = Object.entries(snap.settlements).map(
    ([settlementId, s]) => {
      const fromProfile = profileById.get(s.from);
      const toProfile = profileById.get(s.to);
      const fromLabel = shortName(fromProfile);
      const toLabel = toProfile?.isMe ? "you" : shortName(toProfile);
      return {
        id: settlementId,
        groupId: cfg.groupId,
        groupName: cfg.name,
        kind: "settlement" as const,
        isoDate: s.created_at,
        title: `${fromLabel} paid ${toLabel}`,
        payerId: s.from,
        payerName: fromLabel,
        amountMinor: s.amount_minor,
        currency: cfg.baseCurrency,
        baseCurrency: cfg.baseCurrency,
        baseAmountMinor: s.amount_minor,
        fxRate: null,
        fxIsEstimate: false,
        impactType: "settled" as const,
        impactMinor: s.amount_minor,
        unsynced: pendingSet.has(settlementId),
        concurrentEditFlagged: false,
        shares: [],
        receipt: null,
        note: s.note ?? null,
        scheduledSettlementId: s.scheduled_settlement_id ?? null,
      };
    },
  );

  const entries = [...expenseEntries, ...settlementEntries].sort(compareIsoDesc);

  const failedItems: FailedSyncItem[] = snap.failed_commands.map((fc) => ({
    eventId: fc.event_id,
    groupId: cfg.groupId,
    groupName: cfg.name,
    summary: fc.summary,
    reason: fc.reason,
    isoDate: fc.created_at,
  }));

  return {
    groupId: cfg.groupId,
    name: cfg.name,
    baseCurrency: cfg.baseCurrency,
    fxRates: snap.fx_rates ?? {},
    pendingCount: snap.pending_count,
    lastSeq: snap.last_seq,
    yourNetMinor: snap.net_balances[currentUserId] ?? 0,
    yourSyncedNetMinor: snap.committed_balances[currentUserId] ?? 0,
    members,
    entries,
    failedItems,
    activeScheduledCount: cfg.activeScheduledCount ?? 0,
  };
};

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
