import { UiSchema } from "@effect/ui";
import { Schema } from "effect";
import { AppRoute } from "#/routes.ts";
import { Inputs } from "#/services/expenseSync/inputs.ts";
import { Outputs } from "#/services/expenseSync/outputs.ts";
import { ThemePreference } from "#/state/appAtoms.ts";
import { LedgerFilter } from "#/state/ledgerFilter.ts";
import { RecurringExpenseInfo, WorkspaceSnapshot } from "#/state/ledgerSelectors.ts";

export { ThemePreference };

/** A change to a group's schedules, by the operation that makes it. */
export const ScheduleChange = UiSchema.TaggedEnum({
  CreateSettlement: Inputs.createScheduledSettlement,
  UpdateSettlement: Inputs.updateScheduledSettlement,
  DeleteSettlement: Inputs.deleteScheduledSettlement,
  UpdateExpense: Inputs.updateRecurringExpense,
  DeleteExpense: Inputs.deleteRecurringExpense,
});
export type ScheduleChange = typeof ScheduleChange.Type;

/**
 * Slimmed root message set for `GroupLedger`.
 * Secondary dialogs and views own their own ExpenseSync commands and queries and write
 * updated workspaces directly to `WorkspaceAtom`. A command ends with the component that issued
 * it, so saves from a dialog that can close before they finish are issued here instead.
 */
export const GroupLedgerMessage = UiSchema.TaggedEnum({
  // Shell & environment
  ChangedRoute: { route: AppRoute },
  ChangedConnectivity: { online: Schema.Boolean },
  ChangedVisibility: { visible: Schema.Boolean },
  ChangedIdle: { idle: Schema.Boolean },
  ChangedWideScreen: { wideScreen: Schema.Boolean },
  SyncedTheme: { theme: ThemePreference },
  SyncedShortcuts: { enabled: Schema.Boolean },
  SyncedWorkspace: { workspace: WorkspaceSnapshot },
  SyncedSessionError: { reason: Schema.NullOr(Schema.String) },
  SkippedToContent: {},
  FocusedContent: {},
  PressedEscape: {},
  PressedSearchShortcut: {},

  // Ledger navigation & selection
  SelectedEntry: { entryId: Schema.NullOr(Schema.String) },
  ChangedLedgerFilter: { filter: LedgerFilter },
  ToggledLedgerFilters: {},
  ToggledMobileBalancesSheet: { open: Schema.Boolean },

  // Dialog lifecycle
  OpenedAddModal: {},
  OpenedEditModal: { entryId: Schema.String },
  RequestedDeleteEntry: { entryId: Schema.String },
  ConfirmedDeleteEntry: {},
  OpenedCreateGroupModal: {},
  OpenedJoinByCodeModal: {},
  SubmittedJoinByCode: { code: Schema.String },
  CreatedGroupSucceeded: { groupId: Schema.String },
  OpenedInviteModal: Inputs.group,
  OpenedGroupSettingsModal: Inputs.group,
  SubmittedRenameGroup: Inputs.renameGroup,
  SubmittedRemoveMember: Inputs.removeMember,
  SubmittedDeleteGroup: Inputs.group,
  LeftOrDeletedGroup: { workspace: WorkspaceSnapshot, ...Inputs.group },
  OpenedImportSplitwiseModal: Inputs.group,
  ImportedSplitwiseSucceeded: { groupId: Schema.String },
  RequestedSettleGroup: { groupId: Schema.String, withUserId: Schema.NullOr(Schema.String) },
  SubmittedSettleUp: Inputs.recordSettlement,
  SubmittedEditSettlement: Inputs.updateSettlement,
  OpenedScheduledModal: Inputs.group,
  SubmittedScheduleChange: { change: ScheduleChange },
  SavedScheduledSettlement: {
    ...Outputs.scheduledSettlementSaved.fields,
    verb: Schema.Literals(["saved", "updated"]),
  },
  SavedRecurringExpense: Outputs.recurringExpenseSaved.fields,
  OpenedRecurringExpenseForm: {
    groupId: Schema.String,
    editing: Schema.NullOr(RecurringExpenseInfo),
  },
  PickedExpenseGroup: { groupId: Schema.String },
  SavedExpenseDialog: { groupId: Schema.String, recurring: Schema.Boolean },
  ClosedDialog: {},

  // Bank inbox (main screen)
  ClickedSplitBank: Inputs.bankRow,
  PickedSplitBankGroup: { bankId: Schema.String, groupId: Schema.String },
  ClickedDismissBank: Inputs.bankRow,
  DismissedBankSucceeded: { workspace: WorkspaceSnapshot, ...Inputs.bankRow },
  UndidDismissBank: Inputs.bankRow,
  RequestedImportBankStatement: Inputs.file,
  ImportedBankStatementSucceeded: Outputs.bankStatementImported.fields,

  // Auth & profile gate (root screens)
  RequestedSendEmailOtp: Inputs.sendEmailOtp,
  SentEmailOtpSucceeded: Inputs.sendEmailOtp,
  RequestedVerifyEmailOtp: Inputs.verifyEmailOtp,
  ResetSignInEmail: {},
  SubmittedDisplayName: Inputs.updateDisplayName,
  SubmittedAddMember: Inputs.addMemberByEmail,
  ClickedSignOut: {},

  // Sync & workspace loading
  RequestedJoinInvite: Inputs.joinByInvite,
  JoinedGroupSucceeded: Outputs.inGroup.fields,
  ClickedDismissFailedSync: Inputs.dismissFailedSync,
  ClickedSync: {},
  FocusedWindow: {},
  PolledWorkspaceSucceeded: { workspace: WorkspaceSnapshot },
  AutoSynced: { workspace: WorkspaceSnapshot },
  BackgroundRefreshFailed: {},
  RefreshAged: {},
  RetriedWorkspaceLoad: {},
  ReloadedPage: {},
  SucceededWorkspace: {
    workspace: WorkspaceSnapshot,
    toast: Schema.optional(Schema.Struct({ id: Schema.String, title: Schema.String })),
  },
  FailedWorkspace: { reason: Schema.String },
  SessionExpired: { reason: Schema.String },
});
export type GroupLedgerMsg = typeof GroupLedgerMessage.Type;
