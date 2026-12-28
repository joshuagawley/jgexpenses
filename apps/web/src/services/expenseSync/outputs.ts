import { Schema } from "effect";
import {
  RecurringExpenseInfo,
  ScheduledSettlementInfo,
  SplitwiseImportSummary,
  WorkspaceSnapshot,
} from "#/state/ledgerSelectors.ts";

const workspace = { workspace: WorkspaceSnapshot };

/**
 * What `ExpenseSync` operations return besides a bare workspace or a ledger type. Commands reuse
 * these, and Messages their `fields`.
 */
export const Outputs = {
  inGroup: Schema.Struct({ ...workspace, groupId: Schema.String }),
  memberRemoved: Schema.Struct({
    ...workspace,
    removedSelf: Schema.Boolean,
    groupDeleted: Schema.Boolean,
  }),
  bankStatementImported: Schema.Struct({
    ...workspace,
    bankName: Schema.String,
    importedCount: Schema.Number,
    duplicateCount: Schema.Number,
    skippedCount: Schema.Number,
  }),
  splitwiseImported: Schema.Struct({ ...workspace, summary: SplitwiseImportSummary }),
  scheduledSettlementSaved: Schema.Struct({
    ...workspace,
    schedule: ScheduledSettlementInfo,
    materializedCount: Schema.Number,
  }),
  scheduledSettlementDeleted: Schema.Struct({ ...workspace, scheduleId: Schema.String }),
  recurringExpenseSaved: Schema.Struct({
    ...workspace,
    recurringExpense: RecurringExpenseInfo,
    materializedCount: Schema.Number,
  }),
  recurringExpenseDeleted: Schema.Struct({ ...workspace, recurringExpenseId: Schema.String }),
};
