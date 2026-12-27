import { Query } from "@effect/ui";
import { Effect, Layer, Schema } from "effect";
import { ExpenseSync } from "#/services/ExpenseSync.ts";
import type { ExpenseSyncError } from "#/services/expenseSync/errors.ts";
import { Inputs } from "#/services/expenseSync/inputs.ts";
import {
  DayRate,
  GroupInviteInfo,
  ReceiptPreview,
  RecurringExpenseInfo,
  ScheduledSettlementInfo,
  SplitwisePreview,
  WorkspaceSnapshot,
} from "#/state/ledgerSelectors.ts";

export const QueryError = Schema.Union([
  Schema.TaggedStruct("Unauthenticated", { message: Schema.String }),
  Schema.TaggedStruct("Failed", { message: Schema.String }),
]);
export type QueryError = typeof QueryError.Type;

export const toQueryError = (err: ExpenseSyncError): QueryError =>
  err.reason._tag === "UnauthenticatedError"
    ? { _tag: "Unauthenticated", message: err.message }
    : { _tag: "Failed", message: err.message };

/** Looks up the rate for a day. Without one the expense keeps an estimate, so failure is quiet. */
export class DayRateQuery extends Query.Service<DayRateQuery>()("ledger/DayRate", {
  args: Inputs.loadDayRate,
  success: Schema.NullOr(DayRate),
  staleTime: "10 minutes",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sync = yield* ExpenseSync;
      return (args) => sync.loadDayRate(args).pipe(Effect.orElseSucceed(() => null));
    }),
  );
}

export class ReceiptPreviewQuery extends Query.Service<ReceiptPreviewQuery>()(
  "ledger/ReceiptPreview",
  {
    args: Inputs.receipt,
    success: ReceiptPreview,
    error: QueryError,
    staleTime: "5 minutes",
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sync = yield* ExpenseSync;
      return (args) => sync.loadReceiptImage(args).pipe(Effect.mapError(toQueryError));
    }),
  );
}

export class GroupInvitesQuery extends Query.Service<GroupInvitesQuery>()("ledger/GroupInvites", {
  args: Inputs.group,
  success: Schema.Array(GroupInviteInfo),
  error: QueryError,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sync = yield* ExpenseSync;
      return (args) => sync.listInvites(args).pipe(Effect.mapError(toQueryError));
    }),
  );
}

export class ScheduledSettlementsQuery extends Query.Service<ScheduledSettlementsQuery>()(
  "ledger/ScheduledSettlements",
  {
    args: Inputs.group,
    success: Schema.Array(ScheduledSettlementInfo),
    error: QueryError,
    staleTime: "30 seconds",
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sync = yield* ExpenseSync;
      return (args) => sync.listScheduledSettlements(args).pipe(Effect.mapError(toQueryError));
    }),
  );
}

export class RecurringExpensesQuery extends Query.Service<RecurringExpensesQuery>()(
  "ledger/RecurringExpenses",
  {
    args: Inputs.group,
    success: Schema.Array(RecurringExpenseInfo),
    error: QueryError,
    staleTime: "30 seconds",
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sync = yield* ExpenseSync;
      return (args) => sync.listRecurringExpenses(args).pipe(Effect.mapError(toQueryError));
    }),
  );
}

export class PreviewSplitwiseQuery extends Query.Service<PreviewSplitwiseQuery>()(
  "ledger/PreviewSplitwise",
  {
    args: { groupId: Schema.String, csv: Schema.String },
    success: SplitwisePreview,
    error: QueryError,
    staleTime: "5 minutes",
    // Says which rows the group already has, so it must not outlast the dialog that asked.
    idleTimeToLive: 0,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sync = yield* ExpenseSync;
      return (args) => sync.previewSplitwiseCsv(args).pipe(Effect.mapError(toQueryError));
    }),
  );
}

export class WorkspacePollQuery extends Query.Service<WorkspacePollQuery>()(
  "ledger/WorkspacePoll",
  {
    args: { pending: Schema.Boolean },
    success: WorkspaceSnapshot,
    error: QueryError,
    staleTime: "30 seconds",
    refetchInterval: "30 seconds",
    // `pending` flips with every change, and a kept entry would show the workspace from before it.
    idleTimeToLive: 0,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sync = yield* ExpenseSync;
      return ({ pending }) =>
        (pending ? sync.syncAllGroups : sync.refreshWorkspace).pipe(Effect.mapError(toQueryError));
    }),
  );
}

export const LedgerQueriesLayer = Layer.mergeAll(
  DayRateQuery.layer,
  ReceiptPreviewQuery.layer,
  GroupInvitesQuery.layer,
  ScheduledSettlementsQuery.layer,
  RecurringExpensesQuery.layer,
  PreviewSplitwiseQuery.layer,
  WorkspacePollQuery.layer,
);
