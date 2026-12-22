import { Command, UiSchema } from "@effect/ui";
import { type Context, Effect, Layer, Option, Schema } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { AppRoute } from "#/routes.ts";
import { type AuthError, AuthService } from "#/services/AuthService.ts";
import {
  ExpenseSync,
  type ExpenseSyncError,
  GroupInviteInfo,
  ReceiptLineItem,
  ReceiptPreview,
  RecurrenceFrequency,
  ScheduledSettlementInfo,
  ScheduledSettlementStatus,
  SplitSpec,
  SplitwiseImportSummary,
  SplitwisePreview,
  WorkspaceSnapshot,
} from "#/services/ExpenseSync.ts";
import { DayRate, SettlementPayment } from "#/state/ledgerSelectors.ts";

export const ThemePreference = Schema.Literals(["system", "light", "dark"]);
export type ThemePreference = typeof ThemePreference.Type;

export const THEME_STORAGE_KEY = "jgexpenses:theme";

export const readSavedTheme: Effect.Effect<ThemePreference, never, KeyValueStore.KeyValueStore> =
  KeyValueStore.KeyValueStore.use((kv) => kv.get(THEME_STORAGE_KEY)).pipe(
    Effect.map((saved) =>
      Option.getOrElse(Schema.decodeUnknownOption(ThemePreference)(saved), () => "system" as const),
    ),
    Effect.orElseSucceed(() => "system" as const),
  );

export const saveTheme = (
  theme: ThemePreference,
): Effect.Effect<void, never, KeyValueStore.KeyValueStore> =>
  KeyValueStore.KeyValueStore.use((kv) => kv.set(THEME_STORAGE_KEY, theme)).pipe(Effect.ignore);

export const GroupLedgerMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ChangedConnectivity: { online: Schema.Boolean },
  ChangedVisibility: { visible: Schema.Boolean },
  SelectedTheme: { theme: ThemePreference },
  SelectedEntry: { entryId: Schema.NullOr(Schema.String) },
  ToggledMobileBalancesSheet: { open: Schema.Boolean },
  OpenedAddModal: {},
  ClosedDialog: {},
  SubmittedAddExpense: {
    groupId: Schema.String,
    paidBy: Schema.String,
    description: Schema.String,
    amountMinor: Schema.Number,
    currency: Schema.String,
    split: Schema.optional(SplitSpec),
    occurredOn: Schema.optional(Schema.String),
    dayRate: Schema.optional(DayRate),
    bankId: Schema.optional(Schema.String),
  },
  RequestedDayRate: { from: Schema.String, to: Schema.String, date: Schema.String },
  LoadedDayRate: { dayRate: Schema.NullOr(DayRate) },
  OpenedEditModal: { entryId: Schema.String },
  SubmittedEditExpense: {
    groupId: Schema.String,
    expenseId: Schema.String,
    paidBy: Schema.String,
    description: Schema.String,
    amountMinor: Schema.Number,
    currency: Schema.String,
    split: SplitSpec,
    occurredOn: Schema.optional(Schema.String),
    dayRate: Schema.optional(DayRate),
  },
  RequestedDeleteEntry: { entryId: Schema.String },
  ConfirmedDeleteEntry: {},
  RequestedUploadReceipt: {
    groupId: Schema.String,
    expenseId: Schema.String,
    file: Schema.instanceOf(File),
  },
  RequestedReparseReceipt: {
    groupId: Schema.String,
    receiptId: Schema.String,
  },
  RequestedLoadReceiptPreview: { groupId: Schema.String, receiptId: Schema.String },
  LoadedReceiptPreview: { preview: ReceiptPreview },
  ClearedReceiptPreview: {},
  OpenedManualItemizer: { entryId: Schema.String },
  SubmittedReceiptSplit: {
    groupId: Schema.String,
    expenseId: Schema.String,
    receiptId: Schema.String,
    merchant: Schema.NullOr(Schema.String),
    items: Schema.Array(ReceiptLineItem),
    taxMinor: Schema.Number,
    tipMinor: Schema.Number,
    discountMinor: Schema.Number,
  },
  OpenedCreateGroupModal: {},
  SubmittedCreateGroup: { name: Schema.String, baseCurrency: Schema.String },
  CreatedGroupSucceeded: { workspace: WorkspaceSnapshot, groupId: Schema.String },
  OpenedInviteModal: { groupId: Schema.String },
  OpenedGroupSettingsModal: { groupId: Schema.String },
  LoadedGroupInvites: { groupId: Schema.String, invites: Schema.Array(GroupInviteInfo) },
  SubmittedRenameGroup: { groupId: Schema.String, name: Schema.String },
  RequestedRemoveMember: { groupId: Schema.String, userId: Schema.String },
  RemovedMemberSucceeded: {
    workspace: WorkspaceSnapshot,
    groupId: Schema.String,
    removedSelf: Schema.Boolean,
    groupDeleted: Schema.Boolean,
  },
  RequestedRevokeInvite: { groupId: Schema.String, code: Schema.String },
  RevokedInviteSucceeded: { groupId: Schema.String, code: Schema.String },
  RequestedDeleteGroup: { groupId: Schema.String },
  DeletedGroupSucceeded: { workspace: WorkspaceSnapshot, groupId: Schema.String },
  RequestedCreateInvite: { groupId: Schema.String },
  CreatedInviteSucceeded: { invite: GroupInviteInfo },
  RequestedAddMemberByEmail: { groupId: Schema.String, email: Schema.String },
  RequestedJoinInvite: { code: Schema.String },
  JoinedGroupSucceeded: { workspace: WorkspaceSnapshot, groupId: Schema.String },
  SelectedDevUser: { userId: Schema.String },
  ClickedSignIn: {},
  RequestedSendEmailOtp: { email: Schema.String },
  SentEmailOtpSucceeded: { email: Schema.String },
  RequestedVerifyEmailOtp: { email: Schema.String, otp: Schema.String },
  ResetSignInEmail: {},
  SubmittedDisplayName: { displayName: Schema.String },
  ClickedExportAccount: {},
  ExportedAccountSucceeded: { exportedAt: Schema.String },
  RequestedDeleteAccount: {},
  ConfirmedDeleteAccount: {},
  DeletedAccountSucceeded: { workspace: WorkspaceSnapshot },
  ClickedSignOut: {},
  RequestedSettleGroup: { groupId: Schema.String, withUserId: Schema.NullOr(Schema.String) },
  SubmittedSettleUp: { groupId: Schema.String, payments: Schema.Array(SettlementPayment) },
  SubmittedEditSettlement: {
    groupId: Schema.String,
    settlementId: Schema.String,
    amountMinor: Schema.Number,
  },
  OpenedScheduledSettlementsModal: { groupId: Schema.String },
  LoadedScheduledSettlements: {
    groupId: Schema.String,
    schedules: Schema.Array(ScheduledSettlementInfo),
  },
  SubmittedCreateScheduledSettlement: {
    groupId: Schema.String,
    fromUser: Schema.String,
    toUser: Schema.String,
    baseAmountMinor: Schema.Number,
    note: Schema.NullOr(Schema.String),
    frequency: RecurrenceFrequency,
    startDate: Schema.String,
    endDate: Schema.NullOr(Schema.String),
  },
  CreatedScheduledSettlementSucceeded: {
    workspace: WorkspaceSnapshot,
    groupId: Schema.String,
    schedule: ScheduledSettlementInfo,
    materializedCount: Schema.Number,
  },
  SubmittedUpdateScheduledSettlement: {
    groupId: Schema.String,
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
  UpdatedScheduledSettlementSucceeded: {
    workspace: WorkspaceSnapshot,
    groupId: Schema.String,
    schedule: ScheduledSettlementInfo,
    materializedCount: Schema.Number,
  },
  RequestedDeleteScheduledSettlement: { groupId: Schema.String, scheduleId: Schema.String },
  DeletedScheduledSettlementSucceeded: {
    workspace: WorkspaceSnapshot,
    groupId: Schema.String,
    scheduleId: Schema.String,
  },
  ClickedSplitBank: { bankId: Schema.String },
  PickedSplitBankGroup: { bankId: Schema.String, groupId: Schema.String },
  ClickedDismissBank: { bankId: Schema.String },
  RequestedImportBankStatement: { file: Schema.instanceOf(File) },
  AutoSynced: { workspace: WorkspaceSnapshot },
  OpenedImportSplitwiseModal: { groupId: Schema.String },
  RequestedPreviewSplitwise: { groupId: Schema.String, file: Schema.instanceOf(File) },
  LoadedSplitwisePreview: { groupId: Schema.String, csv: Schema.String, preview: SplitwisePreview },
  SubmittedImportSplitwise: { groupId: Schema.String, memberIds: Schema.Array(Schema.String) },
  ImportedSplitwiseSucceeded: {
    workspace: WorkspaceSnapshot,
    groupId: Schema.String,
    summary: SplitwiseImportSummary,
  },
  ImportedBankStatementSucceeded: {
    workspace: WorkspaceSnapshot,
    bankName: Schema.String,
    importedCount: Schema.Number,
    duplicateCount: Schema.Number,
    skippedCount: Schema.Number,
  },
  ClickedDismissFailedSync: { groupId: Schema.String, eventId: Schema.String },
  ClickedSync: {},
  FocusedWindow: {},
  PolledWorkspace: {},
  BackgroundRefreshFailed: {},
  RetriedWorkspaceLoad: {},
  ReloadedPage: {},
  PressedEscape: {},
  SucceededWorkspace: { workspace: WorkspaceSnapshot },
  FailedWorkspace: { reason: Schema.String },
  SessionExpired: { reason: Schema.String },
});
export type GroupLedgerMsg = typeof GroupLedgerMessage.Type;

type WorkspaceCommandError = AuthError | ExpenseSyncError;

const matchWorkspace = <A>(
  eff: Effect.Effect<A, WorkspaceCommandError>,
  onSuccess: (value: A) => GroupLedgerMsg,
) =>
  eff.pipe(
    Effect.map(onSuccess),
    Effect.catchReason("ExpenseSyncError", "UnauthenticatedError", (reason) =>
      Effect.succeed(GroupLedgerMessage.SessionExpired({ reason: reason.message })),
    ),
    Effect.catch((err) =>
      Effect.succeed(GroupLedgerMessage.FailedWorkspace({ reason: err.message })),
    ),
  );

const matchSnapshot = (eff: Effect.Effect<WorkspaceSnapshot, WorkspaceCommandError>) =>
  matchWorkspace(eff, (workspace) => GroupLedgerMessage.SucceededWorkspace({ workspace }));

const matchBackgroundSnapshot = (eff: Effect.Effect<WorkspaceSnapshot, WorkspaceCommandError>) =>
  eff.pipe(
    Effect.map((workspace) => GroupLedgerMessage.SucceededWorkspace({ workspace })),
    Effect.catchReason("ExpenseSyncError", "UnauthenticatedError", (reason) =>
      Effect.succeed(GroupLedgerMessage.SessionExpired({ reason: reason.message })),
    ),
    Effect.catch(() => Effect.succeed(GroupLedgerMessage.BackgroundRefreshFailed())),
  );

const syncCmd = <H>(make: (sync: Context.Service.Shape<typeof ExpenseSync>) => H) =>
  Effect.gen(function* () {
    return make(yield* ExpenseSync);
  });

const authCmd = <H>(make: (auth: Context.Service.Shape<typeof AuthService>) => H) =>
  Effect.gen(function* () {
    return make(yield* AuthService);
  });

const authSyncCmd = <H>(
  make: (
    auth: Context.Service.Shape<typeof AuthService>,
    sync: Context.Service.Shape<typeof ExpenseSync>,
  ) => H,
) =>
  Effect.gen(function* () {
    return make(yield* AuthService, yield* ExpenseSync);
  });

export class LoadWorkspace extends Command.Service<LoadWorkspace>()("ledger/LoadWorkspace", {
  success: GroupLedgerMessage,
}) {
  static readonly layer = this.toLayer(syncCmd((sync) => () => matchSnapshot(sync.loadWorkspace)));
}

export class RecordOfflineExpense extends Command.Service<RecordOfflineExpense>()(
  "ledger/RecordOfflineExpense",
  {
    args: {
      groupId: Schema.String,
      paidBy: Schema.String,
      description: Schema.String,
      amountMinor: Schema.Number,
      currency: Schema.String,
      split: Schema.optional(SplitSpec),
      occurredOn: Schema.optional(Schema.String),
      dayRate: Schema.optional(DayRate),
      bankId: Schema.optional(Schema.String),
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.recordExpense(args))),
  );
}

/** Looks up the rate for a day. Without one the expense keeps an estimate, so failure is quiet. */
export class LoadDayRate extends Command.Service<LoadDayRate>()("ledger/LoadDayRate", {
  args: {
    from: Schema.String,
    to: Schema.String,
    date: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        sync.loadDayRate(args).pipe(
          Effect.orElseSucceed(() => null),
          Effect.map((dayRate) => GroupLedgerMessage.LoadedDayRate({ dayRate })),
        ),
    ),
  );
}

export class UpdateOfflineExpense extends Command.Service<UpdateOfflineExpense>()(
  "ledger/UpdateOfflineExpense",
  {
    args: {
      groupId: Schema.String,
      expenseId: Schema.String,
      paidBy: Schema.String,
      description: Schema.String,
      amountMinor: Schema.Number,
      currency: Schema.String,
      split: SplitSpec,
      occurredOn: Schema.optional(Schema.String),
      dayRate: Schema.optional(DayRate),
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.updateExpense(args))),
  );
}

export class DeleteOfflineExpense extends Command.Service<DeleteOfflineExpense>()(
  "ledger/DeleteOfflineExpense",
  {
    args: {
      groupId: Schema.String,
      expenseId: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.deleteExpense(args))),
  );
}

export class UploadReceipt extends Command.Service<UploadReceipt>()("ledger/UploadReceipt", {
  args: {
    groupId: Schema.String,
    expenseId: Schema.String,
    file: Schema.instanceOf(File),
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.uploadReceipt(args))),
  );
}

export class ReparseReceipt extends Command.Service<ReparseReceipt>()("ledger/ReparseReceipt", {
  args: {
    groupId: Schema.String,
    receiptId: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.reparseReceipt(args))),
  );
}

export class LoadReceiptPreview extends Command.Service<LoadReceiptPreview>()(
  "ledger/LoadReceiptPreview",
  {
    args: {
      groupId: Schema.String,
      receiptId: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.loadReceiptImage(args), (preview) =>
          GroupLedgerMessage.LoadedReceiptPreview({ preview }),
        ),
    ),
  );
}

export class ApplyReceiptSplit extends Command.Service<ApplyReceiptSplit>()(
  "ledger/ApplyReceiptSplit",
  {
    args: {
      groupId: Schema.String,
      expenseId: Schema.String,
      receiptId: Schema.String,
      merchant: Schema.NullOr(Schema.String),
      items: Schema.Array(ReceiptLineItem),
      taxMinor: Schema.Number,
      tipMinor: Schema.Number,
      discountMinor: Schema.Number,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.applyReceiptSplit(args))),
  );
}

export class RecordSettlement extends Command.Service<RecordSettlement>()(
  "ledger/RecordSettlement",
  {
    args: {
      groupId: Schema.String,
      payments: Schema.Array(SettlementPayment),
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.recordSettlement(args))),
  );
}

export class UpdateOfflineSettlement extends Command.Service<UpdateOfflineSettlement>()(
  "ledger/UpdateOfflineSettlement",
  {
    args: {
      groupId: Schema.String,
      settlementId: Schema.String,
      amountMinor: Schema.Number,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.updateSettlement(args))),
  );
}

export class DeleteOfflineSettlement extends Command.Service<DeleteOfflineSettlement>()(
  "ledger/DeleteOfflineSettlement",
  {
    args: {
      groupId: Schema.String,
      settlementId: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.deleteSettlement(args))),
  );
}

export class ListScheduledSettlements extends Command.Service<ListScheduledSettlements>()(
  "ledger/ListScheduledSettlements",
  {
    args: {
      groupId: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.listScheduledSettlements(args), (schedules) =>
          GroupLedgerMessage.LoadedScheduledSettlements({ groupId: args.groupId, schedules }),
        ),
    ),
  );
}

export class CreateScheduledSettlement extends Command.Service<CreateScheduledSettlement>()(
  "ledger/CreateScheduledSettlement",
  {
    args: {
      groupId: Schema.String,
      fromUser: Schema.String,
      toUser: Schema.String,
      baseAmountMinor: Schema.Number,
      note: Schema.NullOr(Schema.String),
      frequency: RecurrenceFrequency,
      startDate: Schema.String,
      endDate: Schema.NullOr(Schema.String),
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(
          sync.createScheduledSettlement(args),
          ({ workspace, schedule, materializedCount }) =>
            GroupLedgerMessage.CreatedScheduledSettlementSucceeded({
              workspace,
              groupId: args.groupId,
              schedule,
              materializedCount,
            }),
        ),
    ),
  );
}

export class UpdateScheduledSettlement extends Command.Service<UpdateScheduledSettlement>()(
  "ledger/UpdateScheduledSettlement",
  {
    args: {
      groupId: Schema.String,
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
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(
          sync.updateScheduledSettlement(args),
          ({ workspace, schedule, materializedCount }) =>
            GroupLedgerMessage.UpdatedScheduledSettlementSucceeded({
              workspace,
              groupId: args.groupId,
              schedule,
              materializedCount,
            }),
        ),
    ),
  );
}

export class DeleteScheduledSettlement extends Command.Service<DeleteScheduledSettlement>()(
  "ledger/DeleteScheduledSettlement",
  {
    args: {
      groupId: Schema.String,
      scheduleId: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.deleteScheduledSettlement(args), ({ workspace, scheduleId }) =>
          GroupLedgerMessage.DeletedScheduledSettlementSucceeded({
            workspace,
            groupId: args.groupId,
            scheduleId,
          }),
        ),
    ),
  );
}

export class DismissBankTx extends Command.Service<DismissBankTx>()("ledger/DismissBankTx", {
  args: {
    bankId: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.dismissBankTransaction(args))),
  );
}

export class ImportBankStatement extends Command.Service<ImportBankStatement>()(
  "ledger/ImportBankStatement",
  {
    args: {
      file: Schema.instanceOf(File),
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.importBankStatement(args), (res) =>
          GroupLedgerMessage.ImportedBankStatementSucceeded(res),
        ),
    ),
  );
}

export class PreviewSplitwise extends Command.Service<PreviewSplitwise>()(
  "ledger/PreviewSplitwise",
  {
    args: { groupId: Schema.String, file: Schema.instanceOf(File) },
    success: GroupLedgerMessage,
    mode: "switch",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.previewSplitwise(args), ({ csv, preview }) =>
          GroupLedgerMessage.LoadedSplitwisePreview({ groupId: args.groupId, csv, preview }),
        ),
    ),
  );
}

export class ImportSplitwise extends Command.Service<ImportSplitwise>()("ledger/ImportSplitwise", {
  args: {
    groupId: Schema.String,
    csv: Schema.String,
    memberIds: Schema.Array(Schema.String),
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.importSplitwise(args), ({ workspace, summary }) =>
          GroupLedgerMessage.ImportedSplitwiseSucceeded({
            workspace,
            groupId: args.groupId,
            summary,
          }),
        ),
    ),
  );
}

export class SyncGroup extends Command.Service<SyncGroup>()("ledger/SyncGroup", {
  args: {
    groupId: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.syncGroup(args))),
  );
}

export class SyncAllGroups extends Command.Service<SyncAllGroups>()("ledger/SyncAllGroups", {
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(syncCmd((sync) => () => matchSnapshot(sync.syncAllGroups)));
}

/**
 * Sends pending local changes without being asked. Failures stay quiet so a flaky
 * connection does not raise error toasts; the next poll tries again.
 */
export class AutoSyncGroups extends Command.Service<AutoSyncGroups>()("ledger/AutoSyncGroups", {
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => () =>
        sync.syncAllGroups.pipe(
          Effect.map((workspace) => GroupLedgerMessage.AutoSynced({ workspace })),
          Effect.catchReason("ExpenseSyncError", "UnauthenticatedError", (reason) =>
            Effect.succeed(GroupLedgerMessage.SessionExpired({ reason: reason.message })),
          ),
          Effect.catch(() => Effect.succeed(GroupLedgerMessage.BackgroundRefreshFailed())),
        ),
    ),
  );
}

export class RefreshWorkspace extends Command.Service<RefreshWorkspace>()(
  "ledger/RefreshWorkspace",
  {
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => () => matchBackgroundSnapshot(sync.refreshWorkspace)),
  );
}

export class DismissFailedSync extends Command.Service<DismissFailedSync>()(
  "ledger/DismissFailedSync",
  {
    args: {
      groupId: Schema.String,
      eventId: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.dismissFailedSync(args))),
  );
}

export class CreateGroup extends Command.Service<CreateGroup>()("ledger/CreateGroup", {
  args: {
    name: Schema.String,
    baseCurrency: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.createGroup(args), ({ workspace, groupId }) =>
          GroupLedgerMessage.CreatedGroupSucceeded({ workspace, groupId }),
        ),
    ),
  );
}

export class CreateGroupInvite extends Command.Service<CreateGroupInvite>()(
  "ledger/CreateGroupInvite",
  {
    args: {
      groupId: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.createInvite(args), (invite) =>
          GroupLedgerMessage.CreatedInviteSucceeded({ invite }),
        ),
    ),
  );
}

export class AddMemberByEmail extends Command.Service<AddMemberByEmail>()(
  "ledger/AddMemberByEmail",
  {
    args: {
      groupId: Schema.String,
      email: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.addMemberByEmail(args))),
  );
}

export class RenameGroup extends Command.Service<RenameGroup>()("ledger/RenameGroup", {
  args: {
    groupId: Schema.String,
    name: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.renameGroup(args))),
  );
}

export class DeleteGroup extends Command.Service<DeleteGroup>()("ledger/DeleteGroup", {
  args: {
    groupId: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.deleteGroup(args), (workspace) =>
          GroupLedgerMessage.DeletedGroupSucceeded({ workspace, groupId: args.groupId }),
        ),
    ),
  );
}

export class RemoveGroupMember extends Command.Service<RemoveGroupMember>()(
  "ledger/RemoveGroupMember",
  {
    args: {
      groupId: Schema.String,
      userId: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.removeMember(args), ({ workspace, removedSelf, groupDeleted }) =>
          GroupLedgerMessage.RemovedMemberSucceeded({
            workspace,
            groupId: args.groupId,
            removedSelf,
            groupDeleted,
          }),
        ),
    ),
  );
}

export class ListGroupInvites extends Command.Service<ListGroupInvites>()(
  "ledger/ListGroupInvites",
  {
    args: {
      groupId: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.listInvites(args), (invites) =>
          GroupLedgerMessage.LoadedGroupInvites({ groupId: args.groupId, invites }),
        ),
    ),
  );
}

export class RevokeGroupInvite extends Command.Service<RevokeGroupInvite>()(
  "ledger/RevokeGroupInvite",
  {
    args: {
      groupId: Schema.String,
      code: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.revokeInvite(args), () =>
          GroupLedgerMessage.RevokedInviteSucceeded({ groupId: args.groupId, code: args.code }),
        ),
    ),
  );
}

export class JoinGroupByInvite extends Command.Service<JoinGroupByInvite>()(
  "ledger/JoinGroupByInvite",
  {
    args: {
      code: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.joinByInvite(args), ({ workspace, groupId }) =>
          GroupLedgerMessage.JoinedGroupSucceeded({ workspace, groupId }),
        ),
    ),
  );
}

export class SwitchDevUser extends Command.Service<SwitchDevUser>()("ledger/SwitchDevUser", {
  args: {
    userId: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    authSyncCmd(
      (auth, sync) => (args) =>
        matchSnapshot(
          auth.switchDevUser(args.userId).pipe(Effect.flatMap(() => sync.resetAndReloadWorkspace)),
        ),
    ),
  );
}

export class SendEmailOtp extends Command.Service<SendEmailOtp>()("ledger/SendEmailOtp", {
  args: {
    email: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    authCmd(
      (auth) => (args) =>
        matchWorkspace(auth.sendEmailOtp(args.email), () =>
          GroupLedgerMessage.SentEmailOtpSucceeded({ email: args.email.trim() }),
        ),
    ),
  );
}

export class VerifyEmailOtp extends Command.Service<VerifyEmailOtp>()("ledger/VerifyEmailOtp", {
  args: {
    email: Schema.String,
    otp: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    authSyncCmd(
      (auth, sync) => (args) =>
        matchSnapshot(
          auth
            .verifyEmailOtp(args.email, args.otp)
            .pipe(Effect.flatMap(() => sync.resetAndReloadWorkspace)),
        ),
    ),
  );
}

const triggerJsonDownload = (filename: string, data: unknown): void => {
  if (typeof document === "undefined" || typeof URL.createObjectURL !== "function") return;
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};

export class UpdateDisplayName extends Command.Service<UpdateDisplayName>()(
  "ledger/UpdateDisplayName",
  {
    args: {
      displayName: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.updateDisplayName(args))),
  );
}

export class ExportAccountData extends Command.Service<ExportAccountData>()(
  "ledger/ExportAccountData",
  {
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => () =>
        matchWorkspace(sync.exportAccountData, (res) => {
          const dateTag = res.exported_at.slice(0, 10);
          triggerJsonDownload(`jgexpenses-export-${dateTag}.json`, res);
          return GroupLedgerMessage.ExportedAccountSucceeded({ exportedAt: res.exported_at });
        }),
    ),
  );
}

export class DeleteAccount extends Command.Service<DeleteAccount>()("ledger/DeleteAccount", {
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => () =>
        matchWorkspace(sync.deleteAccount, (workspace) =>
          GroupLedgerMessage.DeletedAccountSucceeded({ workspace }),
        ),
    ),
  );
}

export class SignOut extends Command.Service<SignOut>()("ledger/SignOut", {
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    authSyncCmd(
      (auth, sync) => () =>
        matchSnapshot(auth.signOut.pipe(Effect.flatMap(() => sync.resetAndReloadWorkspace))),
    ),
  );
}

export class PersistTheme extends Command.Service<PersistTheme>()("ledger/PersistTheme", {
  args: {
    theme: ThemePreference,
  },
  success: Schema.Void,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const kv = yield* KeyValueStore.KeyValueStore;
      return (args: { readonly theme: ThemePreference }) =>
        Effect.provideService(saveTheme(args.theme), KeyValueStore.KeyValueStore, kv);
    }),
  );
}

const ServicesLayer = ExpenseSync.layerWasm.pipe(Layer.provideMerge(AuthService.layerLive));

export const LedgerCommandsLayer = Layer.mergeAll(
  LoadWorkspace.layer,
  RecordOfflineExpense.layer,
  UpdateOfflineExpense.layer,
  DeleteOfflineExpense.layer,
  UploadReceipt.layer,
  ReparseReceipt.layer,
  LoadReceiptPreview.layer,
  ApplyReceiptSplit.layer,
  LoadDayRate.layer,
  RecordSettlement.layer,
  UpdateOfflineSettlement.layer,
  DeleteOfflineSettlement.layer,
  ListScheduledSettlements.layer,
  CreateScheduledSettlement.layer,
  UpdateScheduledSettlement.layer,
  DeleteScheduledSettlement.layer,
  DismissBankTx.layer,
  ImportBankStatement.layer,
  PreviewSplitwise.layer,
  ImportSplitwise.layer,
  SyncGroup.layer,
  SyncAllGroups.layer,
  AutoSyncGroups.layer,
  RefreshWorkspace.layer,
  DismissFailedSync.layer,
  CreateGroup.layer,
  RenameGroup.layer,
  DeleteGroup.layer,
  RemoveGroupMember.layer,
  ListGroupInvites.layer,
  RevokeGroupInvite.layer,
  CreateGroupInvite.layer,
  AddMemberByEmail.layer,
  JoinGroupByInvite.layer,
  SwitchDevUser.layer,
  SendEmailOtp.layer,
  VerifyEmailOtp.layer,
  UpdateDisplayName.layer,
  ExportAccountData.layer,
  DeleteAccount.layer,
  SignOut.layer,
  PersistTheme.layer,
).pipe(Layer.provide(ServicesLayer));
