import { Command } from "@effect/ui";
import { HtmlFiles } from "@effect/ui/html";
import { Toaster } from "@effect/ui-kit";
import { Effect, Layer, Schema } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { syncCommand, workspaceCommand } from "#/commands/commandHelpers.ts";
import {
  GroupInvitesQuery,
  ReceiptPreviewQuery,
  RecurringExpensesQuery,
  ScheduledSettlementsQuery,
} from "#/queries/ledgerQueries.ts";
import { Inputs } from "#/services/expenseSync/inputs.ts";
import { saveShortcuts, saveTheme, ThemePreference } from "#/state/appAtoms.ts";
import {
  AccountExportResponse,
  GroupInviteInfo,
  RecurringExpenseInfo,
  ScheduledSettlementInfo,
  SplitwiseImportSummary,
  WorkspaceSnapshot,
} from "#/state/ledgerSelectors.ts";

export * from "#/commands/messages.ts";
export {
  readSavedShortcuts,
  readSavedTheme,
  saveShortcuts,
  saveTheme,
  ThemePreference,
} from "#/state/appAtoms.ts";

// ---------------------------------------------------------------------------
// Workspace-returning commands
// ---------------------------------------------------------------------------

export const LoadWorkspace = workspaceCommand("LoadWorkspace", {}, (s) => s.loadWorkspace, {
  mode: "concurrent",
});
export const SyncAllGroups = workspaceCommand("SyncAllGroups", {}, (s) => s.syncAllGroups);
export const AutoSyncGroups = workspaceCommand("AutoSyncGroups", {}, (s) => s.syncAllGroups);
export const RefreshWorkspace = workspaceCommand("RefreshWorkspace", {}, (s) => s.refreshWorkspace);
export const DismissFailedSync = workspaceCommand(
  "DismissFailedSync",
  Inputs.dismissFailedSync,
  (s, a) => s.dismissFailedSync(a),
);
export const SwitchDevUser = workspaceCommand("SwitchDevUser", { userId: Schema.String }, (s, a) =>
  s.switchDevUser(a),
);
export const VerifyEmailOtp = workspaceCommand(
  "VerifyEmailOtp",
  { email: Schema.String, otp: Schema.String },
  (s, a) => s.verifyEmailOtp(a),
);
export const SignOut = workspaceCommand("SignOut", {}, (s) => s.signOut);
export const UpdateDisplayName = workspaceCommand(
  "UpdateDisplayName",
  Inputs.updateDisplayName,
  (s, a) => s.updateDisplayName(a),
);
export const DeleteAccount = workspaceCommand("DeleteAccount", {}, (s) => s.deleteAccount);
export const RecordOfflineExpense = workspaceCommand(
  "RecordOfflineExpense",
  Inputs.recordExpense,
  (s, a) => s.recordExpense(a),
);
export const UpdateOfflineExpense = workspaceCommand(
  "UpdateOfflineExpense",
  Inputs.updateExpense,
  (s, a) => s.updateExpense(a),
);
export const DeleteOfflineExpense = workspaceCommand(
  "DeleteOfflineExpense",
  Inputs.deleteExpense,
  (s, a) => s.deleteExpense(a),
);
export const RecordSettlement = workspaceCommand(
  "RecordSettlement",
  Inputs.recordSettlement,
  (s, a) => s.recordSettlement(a),
);
export const UpdateOfflineSettlement = workspaceCommand(
  "UpdateOfflineSettlement",
  Inputs.updateSettlement,
  (s, a) => s.updateSettlement(a),
);
export const DeleteOfflineSettlement = workspaceCommand(
  "DeleteOfflineSettlement",
  Inputs.deleteSettlement,
  (s, a) => s.deleteSettlement(a),
);
export const RenameGroup = workspaceCommand("RenameGroup", Inputs.renameGroup, (s, a) =>
  s.renameGroup(a),
);
export const DeleteGroup = workspaceCommand("DeleteGroup", Inputs.group, (s, a) =>
  s.deleteGroup(a),
);
export const AddMemberByEmail = workspaceCommand(
  "AddMemberByEmail",
  Inputs.addMemberByEmail,
  (s, a) => s.addMemberByEmail(a),
);
export const DismissBankTx = workspaceCommand("DismissBankTx", Inputs.bankRow, (s, a) =>
  s.dismissBankTransaction(a),
);
export const RestoreBankTx = workspaceCommand("RestoreBankTx", Inputs.bankRow, (s, a) =>
  s.restoreBankTransaction(a),
);
export const UploadReceipt = workspaceCommand(
  "UploadReceipt",
  Inputs.uploadReceipt,
  (s, a) => s.uploadReceipt(a),
  { invalidates: () => [ReceiptPreviewQuery] },
);
export const ReparseReceipt = workspaceCommand(
  "ReparseReceipt",
  Inputs.receipt,
  (s, a) => s.reparseReceipt(a),
  { invalidates: ({ groupId, receiptId }) => [ReceiptPreviewQuery.entry({ groupId, receiptId })] },
);
export const ApplyReceiptSplit = workspaceCommand(
  "ApplyReceiptSplit",
  Inputs.applyReceiptSplit,
  (s, a) => s.applyReceiptSplit(a),
);

// ---------------------------------------------------------------------------
// Non-workspace domain commands
// ---------------------------------------------------------------------------

const InGroupResult = Schema.Struct({
  workspace: WorkspaceSnapshot,
  groupId: Schema.String,
});

const ScheduleSavedResult = Schema.Struct({
  workspace: WorkspaceSnapshot,
  schedule: ScheduledSettlementInfo,
  materializedCount: Schema.Number,
});

const RecurringSavedResult = Schema.Struct({
  workspace: WorkspaceSnapshot,
  recurringExpense: RecurringExpenseInfo,
  materializedCount: Schema.Number,
});

export const SendEmailOtp = syncCommand(
  "SendEmailOtp",
  { email: Schema.String },
  Schema.Null,
  (s, a) => s.sendEmailOtp(a),
);

export const ExportAccountData = syncCommand("ExportAccountData", {}, AccountExportResponse, (s) =>
  s.exportAccountData.pipe(
    Effect.tap((res) =>
      HtmlFiles.download(
        new File(
          [JSON.stringify(res, null, 2)],
          `jgexpenses-export-${res.exported_at.slice(0, 10)}.json`,
          { type: "application/json" },
        ),
      ),
    ),
  ),
);

export const CreateGroup = syncCommand("CreateGroup", Inputs.createGroup, InGroupResult, (s, a) =>
  s.createGroup(a),
);

export const CreateGroupInvite = syncCommand(
  "CreateGroupInvite",
  Inputs.group,
  GroupInviteInfo,
  (s, a) => s.createInvite(a),
  { invalidates: ({ groupId }) => [GroupInvitesQuery.entry({ groupId })] },
);

export const RevokeGroupInvite = syncCommand(
  "RevokeGroupInvite",
  Inputs.revokeInvite,
  Schema.Null,
  (s, a) => s.revokeInvite(a),
  { invalidates: ({ groupId }) => [GroupInvitesQuery.entry({ groupId })] },
);

export const RemoveGroupMember = syncCommand(
  "RemoveGroupMember",
  Inputs.removeMember,
  Schema.Struct({
    workspace: WorkspaceSnapshot,
    removedSelf: Schema.Boolean,
    groupDeleted: Schema.Boolean,
  }),
  (s, a) => s.removeMember(a),
);

export const JoinGroupByInvite = syncCommand(
  "JoinGroupByInvite",
  Inputs.joinByInvite,
  InGroupResult,
  (s, a) => s.joinByInvite(a),
);

export const ImportBankStatement = syncCommand(
  "ImportBankStatement",
  Inputs.file,
  Schema.Struct({
    workspace: WorkspaceSnapshot,
    bankName: Schema.String,
    importedCount: Schema.Number,
    duplicateCount: Schema.Number,
    skippedCount: Schema.Number,
  }),
  (s, a) => s.importBankStatement(a),
);

export const ReadSplitwiseFile = syncCommand(
  "ReadSplitwiseFile",
  Inputs.file,
  Schema.String,
  (s, a) => s.readSplitwiseFile(a),
  { mode: "switch" },
);

export const ImportSplitwise = syncCommand(
  "ImportSplitwise",
  Inputs.importSplitwise,
  Schema.Struct({
    workspace: WorkspaceSnapshot,
    summary: SplitwiseImportSummary,
  }),
  (s, a) => s.importSplitwise(a),
);

export const CreateScheduledSettlement = syncCommand(
  "CreateScheduledSettlement",
  Inputs.createScheduledSettlement,
  ScheduleSavedResult,
  (s, a) => s.createScheduledSettlement(a),
  { invalidates: ({ groupId }) => [ScheduledSettlementsQuery.entry({ groupId })] },
);

export const UpdateScheduledSettlement = syncCommand(
  "UpdateScheduledSettlement",
  Inputs.updateScheduledSettlement,
  ScheduleSavedResult,
  (s, a) => s.updateScheduledSettlement(a),
  { invalidates: ({ groupId }) => [ScheduledSettlementsQuery.entry({ groupId })] },
);

export const DeleteScheduledSettlement = syncCommand(
  "DeleteScheduledSettlement",
  Inputs.deleteScheduledSettlement,
  Schema.Struct({ workspace: WorkspaceSnapshot, scheduleId: Schema.String }),
  (s, a) => s.deleteScheduledSettlement(a),
  { invalidates: ({ groupId }) => [ScheduledSettlementsQuery.entry({ groupId })] },
);

export const CreateRecurringExpense = syncCommand(
  "CreateRecurringExpense",
  Inputs.createRecurringExpense,
  RecurringSavedResult,
  (s, a) => s.createRecurringExpense(a),
  { invalidates: ({ groupId }) => [RecurringExpensesQuery.entry({ groupId })] },
);

export const UpdateRecurringExpense = syncCommand(
  "UpdateRecurringExpense",
  Inputs.updateRecurringExpense,
  RecurringSavedResult,
  (s, a) => s.updateRecurringExpense(a),
  { invalidates: ({ groupId }) => [RecurringExpensesQuery.entry({ groupId })] },
);

export const DeleteRecurringExpense = syncCommand(
  "DeleteRecurringExpense",
  Inputs.deleteRecurringExpense,
  Schema.Struct({ workspace: WorkspaceSnapshot, recurringExpenseId: Schema.String }),
  (s, a) => s.deleteRecurringExpense(a),
  { invalidates: ({ groupId }) => [RecurringExpensesQuery.entry({ groupId })] },
);

// ---------------------------------------------------------------------------
// Host / persistence / toast commands
// ---------------------------------------------------------------------------

export class PersistTheme extends Command.Service<PersistTheme>()("ledger/PersistTheme", {
  args: { theme: ThemePreference },
  success: Schema.Void,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const kv = yield* KeyValueStore.KeyValueStore;
      return ({ theme }) =>
        Effect.provideService(saveTheme(theme), KeyValueStore.KeyValueStore, kv);
    }),
  );
}

export class PersistShortcuts extends Command.Service<PersistShortcuts>()(
  "ledger/PersistShortcuts",
  {
    args: { enabled: Schema.Boolean },
    success: Schema.Void,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const kv = yield* KeyValueStore.KeyValueStore;
      return ({ enabled }) =>
        Effect.provideService(saveShortcuts(enabled), KeyValueStore.KeyValueStore, kv);
    }),
  );
}

export const ToastAction = Schema.Union([
  Schema.Struct({
    _tag: Schema.Literal("add"),
    id: Schema.String,
    title: Schema.String,
    type: Schema.Literals(["success", "error", "info", "warning"]),
    timeout: Schema.optional(Schema.Number),
    priority: Schema.optional(Schema.Literals(["high", "low"])),
  }),
  Schema.Struct({
    _tag: Schema.Literal("close"),
    id: Schema.String,
  }),
]);

export class ShowToast extends Command.Service<ShowToast>()("ledger/ShowToast", {
  args: { action: ToastAction },
  mode: "concurrent",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const toaster = yield* Toaster;
      return ({ action }) =>
        action._tag === "close"
          ? toaster.close(action.id)
          : toaster.add({
              id: action.id,
              title: action.title,
              type: action.type,
              timeout: action.timeout,
              priority: action.priority,
            });
    }),
  );
}

export const toastSuccess = (id: string, title: string) =>
  ShowToast.make({ action: { _tag: "add", id, title, type: "success" } });

export const WORKSPACE_ERROR_TOAST_ID = "workspace-error";

export const toastError = (title: string, id = WORKSPACE_ERROR_TOAST_ID) =>
  ShowToast.make({ action: { _tag: "add", id, title, type: "error", priority: "high" } });

export const toastClose = (id: string) => ShowToast.make({ action: { _tag: "close", id } });

const syncCommandLayers = [
  LoadWorkspace,
  SyncAllGroups,
  AutoSyncGroups,
  RefreshWorkspace,
  DismissFailedSync,
  SwitchDevUser,
  VerifyEmailOtp,
  SignOut,
  UpdateDisplayName,
  DeleteAccount,
  RecordOfflineExpense,
  UpdateOfflineExpense,
  DeleteOfflineExpense,
  RecordSettlement,
  UpdateOfflineSettlement,
  DeleteOfflineSettlement,
  RenameGroup,
  DeleteGroup,
  AddMemberByEmail,
  DismissBankTx,
  RestoreBankTx,
  UploadReceipt,
  ReparseReceipt,
  ApplyReceiptSplit,
  SendEmailOtp,
  ExportAccountData,
  CreateGroup,
  CreateGroupInvite,
  RevokeGroupInvite,
  RemoveGroupMember,
  JoinGroupByInvite,
  ImportBankStatement,
  ReadSplitwiseFile,
  ImportSplitwise,
  CreateScheduledSettlement,
  UpdateScheduledSettlement,
  DeleteScheduledSettlement,
  CreateRecurringExpense,
  UpdateRecurringExpense,
  DeleteRecurringExpense,
].map((c) => c.layer);

export const LedgerCommandsLayer = Layer.mergeAll(
  PersistTheme.layer,
  PersistShortcuts.layer,
  ShowToast.layer,
  ...syncCommandLayers,
);
