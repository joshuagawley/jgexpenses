import { Schema, Struct } from "effect";
import {
  DayRate,
  ReceiptDetails,
  RecurrenceFrequency,
  ScheduledSettlementStatus,
  SettlementPayment,
  SplitSpec,
} from "#/state/ledgerSelectors.ts";

const group = { groupId: Schema.String };
const file = { file: Schema.instanceOf(File) };
const splitwiseCsv = { ...group, csv: Schema.String };
const expenseFields = {
  ...group,
  paidBy: Schema.String,
  description: Schema.String,
  amountMinor: Schema.Number,
  currency: Schema.String,
  occurredOn: Schema.optional(Schema.String),
  dayRate: Schema.optional(DayRate),
};

const scheduledSettlement = {
  fromUser: Schema.String,
  toUser: Schema.String,
  baseAmountMinor: Schema.Number,
  note: Schema.NullOr(Schema.String),
  frequency: RecurrenceFrequency,
  startDate: Schema.String,
  endDate: Schema.NullOr(Schema.String),
};
const recurringExpense = {
  description: Schema.String,
  paidBy: Schema.String,
  amountMinor: Schema.Number,
  currency: Schema.String,
  split: SplitSpec,
  frequency: RecurrenceFrequency,
  startDate: Schema.String,
  endDate: Schema.NullOr(Schema.String),
};
/** What only an existing schedule can change. */
const scheduleChange = {
  clearEndDate: Schema.optional(Schema.Boolean),
  status: Schema.optional(ScheduledSettlementStatus),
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
  loadDayRate: Struct.pick(DayRate.fields, ["from", "to", "date"]),
  deleteExpense: { ...group, expenseId: Schema.String },
  recordSettlement: { ...group, payments: Schema.Array(SettlementPayment) },
  updateSettlement: { ...group, settlementId: Schema.String, amountMinor: Schema.Number },
  deleteSettlement: { ...group, settlementId: Schema.String },
  bankRow: { bankId: Schema.String },
  file,
  previewSplitwise: { ...group, ...file },
  previewSplitwiseCsv: splitwiseCsv,
  importSplitwise: { ...splitwiseCsv, memberIds: Schema.Array(Schema.String) },
  dismissFailedSync: { ...group, eventId: Schema.String },
  switchDevUser: { userId: Schema.String },
  sendEmailOtp: { email: Schema.String },
  verifyEmailOtp: { email: Schema.String, otp: Schema.String },
  createGroup: { name: Schema.String, baseCurrency: Schema.String },
  renameGroup: { ...group, name: Schema.String },
  removeMember: { ...group, userId: Schema.String },
  revokeInvite: { ...group, code: Schema.String },
  addMemberByEmail: { ...group, email: Schema.String },
  joinByInvite: { code: Schema.String },
  createScheduledSettlement: { ...group, ...scheduledSettlement },
  updateScheduledSettlement: {
    ...group,
    scheduleId: Schema.String,
    ...Struct.map(scheduledSettlement, Schema.optional),
    /** Cleared with "", as null would leave it alone. */
    note: Schema.optional(Schema.String),
    ...scheduleChange,
  },
  deleteScheduledSettlement: { ...group, scheduleId: Schema.String },
  createRecurringExpense: { ...group, ...recurringExpense },
  updateRecurringExpense: {
    ...group,
    recurringExpenseId: Schema.String,
    /** `amountMinor` and `currency` change together. */
    ...Struct.map(recurringExpense, Schema.optional),
    ...scheduleChange,
  },
  deleteRecurringExpense: { ...group, recurringExpenseId: Schema.String },
  uploadReceipt: { ...group, expenseId: Schema.String, ...file },
  receipt: { ...group, receiptId: Schema.String },
  applyReceiptSplit: {
    ...group,
    expenseId: Schema.String,
    ...Struct.omit(ReceiptDetails.fields, ["needsReview"]),
  },
  updateDisplayName: { displayName: Schema.String },
};

export type InputOf<K extends keyof typeof Inputs> = Schema.Struct<(typeof Inputs)[K]>["Type"];
