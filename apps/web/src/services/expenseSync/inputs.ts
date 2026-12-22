import { Schema } from "effect";
import {
  DayRate,
  ReceiptLineItem,
  RecurrenceFrequency,
  ScheduledSettlementStatus,
  SettlementPayment,
  SplitSpec,
} from "#/state/ledgerSelectors.ts";

const group = { groupId: Schema.String };
const file = { file: Schema.instanceOf(File) };
const expenseFields = {
  ...group,
  paidBy: Schema.String,
  description: Schema.String,
  amountMinor: Schema.Number,
  currency: Schema.String,
  occurredOn: Schema.optional(Schema.String),
  dayRate: Schema.optional(DayRate),
};

/** What each `ExpenseSync` operation takes. Messages and Commands reuse these fields. */
export const Inputs = {
  group,
  recordExpense: {
    ...expenseFields,
    split: Schema.optional(SplitSpec),
    /** The inbox row this expense splits, which leaves the inbox. */
    bankId: Schema.optional(Schema.String),
  },
  updateExpense: { ...expenseFields, expenseId: Schema.String, split: SplitSpec },
  loadDayRate: { from: Schema.String, to: Schema.String, date: Schema.String },
  deleteExpense: { ...group, expenseId: Schema.String },
  recordSettlement: { ...group, payments: Schema.Array(SettlementPayment) },
  updateSettlement: { ...group, settlementId: Schema.String, amountMinor: Schema.Number },
  deleteSettlement: { ...group, settlementId: Schema.String },
  bankRow: { bankId: Schema.String },
  file,
  previewSplitwise: { ...group, ...file },
  importSplitwise: { ...group, csv: Schema.String, memberIds: Schema.Array(Schema.String) },
  dismissFailedSync: { ...group, eventId: Schema.String },
  createGroup: { name: Schema.String, baseCurrency: Schema.String },
  renameGroup: { ...group, name: Schema.String },
  removeMember: { ...group, userId: Schema.String },
  revokeInvite: { ...group, code: Schema.String },
  addMemberByEmail: { ...group, email: Schema.String },
  joinByInvite: { code: Schema.String },
  createScheduledSettlement: {
    ...group,
    fromUser: Schema.String,
    toUser: Schema.String,
    baseAmountMinor: Schema.Number,
    note: Schema.NullOr(Schema.String),
    frequency: RecurrenceFrequency,
    startDate: Schema.String,
    endDate: Schema.NullOr(Schema.String),
  },
  updateScheduledSettlement: {
    ...group,
    scheduleId: Schema.String,
    fromUser: Schema.optional(Schema.String),
    toUser: Schema.optional(Schema.String),
    baseAmountMinor: Schema.optional(Schema.Number),
    note: Schema.optional(Schema.String),
    frequency: Schema.optional(RecurrenceFrequency),
    startDate: Schema.optional(Schema.String),
    endDate: Schema.optional(Schema.NullOr(Schema.String)),
    clearEndDate: Schema.optional(Schema.Boolean),
    status: Schema.optional(ScheduledSettlementStatus),
  },
  deleteScheduledSettlement: { ...group, scheduleId: Schema.String },
  uploadReceipt: { ...group, expenseId: Schema.String, ...file },
  receipt: { ...group, receiptId: Schema.String },
  applyReceiptSplit: {
    ...group,
    expenseId: Schema.String,
    receiptId: Schema.String,
    merchant: Schema.NullOr(Schema.String),
    items: Schema.Array(ReceiptLineItem),
    taxMinor: Schema.Number,
    tipMinor: Schema.Number,
    discountMinor: Schema.Number,
  },
  updateDisplayName: { displayName: Schema.String },
};

export type InputOf<K extends keyof typeof Inputs> = Schema.Struct<(typeof Inputs)[K]>["Type"];
