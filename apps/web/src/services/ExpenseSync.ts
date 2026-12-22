import { Context, Effect, Layer } from "effect";
import type { AccountExportResponse } from "#/api/generated.ts";
import { makeAccountOps } from "#/services/expenseSync/accountOperations.ts";
import type { ExpenseSyncError } from "#/services/expenseSync/errors.ts";
import { makeGroupOps } from "#/services/expenseSync/groupOperations.ts";
import { makeLedgerOps } from "#/services/expenseSync/ledgerOperations.ts";
import { makeReceiptOps } from "#/services/expenseSync/receiptOperations.ts";
import { makeSyncRuntime } from "#/services/expenseSync/runtime.ts";
import { makeScheduledSettlementOps } from "#/services/expenseSync/scheduledSettlementOperations.ts";
import { makeSyncEngineOps } from "#/services/expenseSync/syncEngine.ts";
import type {
  DayRate,
  GroupInviteInfo,
  ReceiptLineItem,
  ReceiptPreview,
  RecurrenceFrequency,
  ScheduledSettlementInfo,
  ScheduledSettlementStatus,
  SettlementPayment,
  SplitSpec,
  SplitwiseImportSummary,
  SplitwisePreview,
  WorkspaceSnapshot,
} from "#/state/ledgerSelectors.ts";

export {
  type ApiCallError,
  type ApiErrorBody,
  ApiRejectedError,
  decodeLocalSyncRequest,
  drainSyncPages,
  ExpenseSyncError,
  type ExpenseSyncErrorReason,
  LocalStateError,
  makeErrorReporter,
  NetworkError,
  syncRetrySchedule,
  toSyncError,
  UnauthenticatedError,
  validatePositiveMinorAmount,
  withSyncRetry,
} from "#/services/expenseSync/errors.ts";
export { CURRENT_USER_ID } from "#/services/expenseSync/mappers.ts";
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
      const rt = yield* makeSyncRuntime;
      const syncOps = yield* makeSyncEngineOps(rt);
      const ledgerOps = makeLedgerOps(rt, syncOps);
      const groupOps = makeGroupOps(rt, syncOps);
      const scheduledOps = makeScheduledSettlementOps(rt, syncOps);
      const receiptOps = makeReceiptOps(rt, syncOps);
      const accountOps = yield* makeAccountOps(rt, syncOps);

      const guarded =
        (name: string) =>
        <A>(eff: Effect.Effect<A, ExpenseSyncError>): Effect.Effect<A, ExpenseSyncError> =>
          eff.pipe(
            Effect.tapError((err) => Effect.forkDetach(accountOps.reportError(name)(err))),
            Effect.withSpan(`ExpenseSync.${name}`),
          );

      return ExpenseSync.of({
        loadWorkspace: guarded("loadWorkspace")(syncOps.loadWorkspaceUnlocked),
        resetAndReloadWorkspace: guarded("resetAndReloadWorkspace")(
          syncOps.resetAndReloadWorkspaceUnlocked,
        ),
        recordExpense: (input) => guarded("recordExpense")(ledgerOps.recordExpense(input)),
        updateExpense: (input) => guarded("updateExpense")(ledgerOps.updateExpense(input)),
        loadDayRate: ledgerOps.loadDayRate,
        deleteExpense: (input) => guarded("deleteExpense")(ledgerOps.deleteExpense(input)),
        recordSettlement: (input) => guarded("recordSettlement")(ledgerOps.recordSettlement(input)),
        updateSettlement: (input) => guarded("updateSettlement")(ledgerOps.updateSettlement(input)),
        deleteSettlement: (input) => guarded("deleteSettlement")(ledgerOps.deleteSettlement(input)),
        dismissBankTransaction: (input) =>
          guarded("dismissBankTransaction")(ledgerOps.dismissBankTransaction(input)),
        importBankStatement: (input) =>
          guarded("importBankStatement")(ledgerOps.importBankStatement(input)),
        previewSplitwise: (input) => guarded("previewSplitwise")(ledgerOps.previewSplitwise(input)),
        importSplitwise: (input) => guarded("importSplitwise")(ledgerOps.importSplitwise(input)),
        syncGroup: (input) => guarded("syncGroup")(syncOps.syncGroup(input)),
        syncAllGroups: guarded("syncAllGroups")(syncOps.syncAllGroups),
        refreshWorkspace: guarded("refreshWorkspace")(syncOps.refreshWorkspace),
        dismissFailedSync: (input) =>
          guarded("dismissFailedSync")(syncOps.dismissFailedSync(input)),
        createGroup: (input) => guarded("createGroup")(groupOps.createGroup(input)),
        renameGroup: (input) => guarded("renameGroup")(groupOps.renameGroup(input)),
        deleteGroup: (input) => guarded("deleteGroup")(groupOps.deleteGroup(input)),
        removeMember: (input) => guarded("removeMember")(groupOps.removeMember(input)),
        listInvites: (input) => guarded("listInvites")(groupOps.listInvites(input)),
        revokeInvite: (input) => guarded("revokeInvite")(groupOps.revokeInvite(input)),
        createInvite: (input) => guarded("createInvite")(groupOps.createInvite(input)),
        addMemberByEmail: (input) => guarded("addMemberByEmail")(groupOps.addMemberByEmail(input)),
        joinByInvite: (input) => guarded("joinByInvite")(groupOps.joinByInvite(input)),
        listScheduledSettlements: (input) =>
          guarded("listScheduledSettlements")(scheduledOps.listScheduledSettlements(input)),
        createScheduledSettlement: (input) =>
          guarded("createScheduledSettlement")(scheduledOps.createScheduledSettlement(input)),
        updateScheduledSettlement: (input) =>
          guarded("updateScheduledSettlement")(scheduledOps.updateScheduledSettlement(input)),
        deleteScheduledSettlement: (input) =>
          guarded("deleteScheduledSettlement")(scheduledOps.deleteScheduledSettlement(input)),
        uploadReceipt: (input) => guarded("uploadReceipt")(receiptOps.uploadReceipt(input)),
        reparseReceipt: (input) => guarded("reparseReceipt")(receiptOps.reparseReceipt(input)),
        loadReceiptImage: (input) =>
          guarded("loadReceiptImage")(receiptOps.loadReceiptImage(input)),
        applyReceiptSplit: (input) =>
          guarded("applyReceiptSplit")(receiptOps.applyReceiptSplit(input)),
        updateDisplayName: (input) =>
          guarded("updateDisplayName")(accountOps.updateDisplayName(input)),
        exportAccountData: guarded("exportAccountData")(accountOps.exportAccountData),
        deleteAccount: guarded("deleteAccount")(accountOps.deleteAccount),
      });
    }),
  );
}
