import { UiSchema } from "@effect/ui";
import { Effect, Option, Schema } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { AppRoute } from "#/routes.ts";
import { Inputs } from "#/services/expenseSync/inputs.ts";
import { LedgerFilter } from "#/state/ledgerFilter.ts";
import {
  DayRate,
  GroupInviteInfo,
  ReceiptPreview,
  RecurringExpenseInfo,
  ScheduledSettlementInfo,
  SplitwiseImportSummary,
  SplitwisePreview,
  WorkspaceSnapshot,
} from "#/state/ledgerSelectors.ts";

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

const SHORTCUTS_STORAGE_KEY = "jgexpenses:shortcuts";

/** Single-key shortcuts are on unless they were turned off in Settings. */
export const readSavedShortcuts: Effect.Effect<boolean, never, KeyValueStore.KeyValueStore> =
  KeyValueStore.KeyValueStore.use((kv) => kv.get(SHORTCUTS_STORAGE_KEY)).pipe(
    Effect.map((saved) => saved !== "off"),
    Effect.orElseSucceed(() => true),
  );

export const saveShortcuts = (
  enabled: boolean,
): Effect.Effect<void, never, KeyValueStore.KeyValueStore> =>
  KeyValueStore.KeyValueStore.use((kv) =>
    kv.set(SHORTCUTS_STORAGE_KEY, enabled ? "on" : "off"),
  ).pipe(Effect.ignore);

export const GroupLedgerMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ChangedConnectivity: { online: Schema.Boolean },
  ChangedVisibility: { visible: Schema.Boolean },
  ChangedWideScreen: { wideScreen: Schema.Boolean },
  SelectedTheme: { theme: ThemePreference },
  ToggledShortcuts: { enabled: Schema.Boolean },
  SkippedToContent: {},
  FocusedContent: {},
  SelectedEntry: { entryId: Schema.NullOr(Schema.String) },
  ChangedLedgerFilter: { filter: LedgerFilter },
  ToggledLedgerFilters: {},
  ToggledMobileBalancesSheet: { open: Schema.Boolean },
  OpenedAddModal: {},
  ClosedDialog: {},
  SubmittedAddExpense: Inputs.recordExpense,
  RequestedDayRate: Inputs.loadDayRate,
  LoadedDayRate: { dayRate: Schema.NullOr(DayRate) },
  OpenedEditModal: { entryId: Schema.String },
  SubmittedEditExpense: Inputs.updateExpense,
  RequestedDeleteEntry: { entryId: Schema.String },
  ConfirmedDeleteEntry: {},
  RequestedUploadReceipt: Inputs.uploadReceipt,
  RequestedReparseReceipt: Inputs.receipt,
  RequestedLoadReceiptPreview: Inputs.receipt,
  LoadedReceiptPreview: { preview: ReceiptPreview },
  ClearedReceiptPreview: {},
  OpenedManualItemizer: { entryId: Schema.String },
  SubmittedReceiptSplit: Inputs.applyReceiptSplit,
  OpenedCreateGroupModal: {},
  SubmittedCreateGroup: Inputs.createGroup,
  CreatedGroupSucceeded: { workspace: WorkspaceSnapshot, groupId: Schema.String },
  OpenedInviteModal: Inputs.group,
  OpenedGroupSettingsModal: Inputs.group,
  LoadedGroupInvites: { groupId: Schema.String, invites: Schema.Array(GroupInviteInfo) },
  SubmittedRenameGroup: Inputs.renameGroup,
  RequestedRemoveMember: Inputs.removeMember,
  RemovedMemberSucceeded: {
    workspace: WorkspaceSnapshot,
    groupId: Schema.String,
    removedSelf: Schema.Boolean,
    groupDeleted: Schema.Boolean,
  },
  RequestedRevokeInvite: Inputs.revokeInvite,
  RevokedInviteSucceeded: Inputs.revokeInvite,
  RequestedDeleteGroup: Inputs.group,
  DeletedGroupSucceeded: { workspace: WorkspaceSnapshot, groupId: Schema.String },
  RequestedCreateInvite: Inputs.group,
  CreatedInviteSucceeded: { invite: GroupInviteInfo },
  RequestedAddMemberByEmail: Inputs.addMemberByEmail,
  RequestedJoinInvite: Inputs.joinByInvite,
  JoinedGroupSucceeded: { workspace: WorkspaceSnapshot, groupId: Schema.String },
  SelectedDevUser: { userId: Schema.String },
  ClickedSignIn: {},
  RequestedSendEmailOtp: { email: Schema.String },
  SentEmailOtpSucceeded: { email: Schema.String },
  RequestedVerifyEmailOtp: { email: Schema.String, otp: Schema.String },
  ResetSignInEmail: {},
  SubmittedDisplayName: Inputs.updateDisplayName,
  ClickedExportAccount: {},
  ExportedAccountSucceeded: { exportedAt: Schema.String },
  RequestedDeleteAccount: {},
  ConfirmedDeleteAccount: {},
  DeletedAccountSucceeded: { workspace: WorkspaceSnapshot },
  ClickedSignOut: {},
  RequestedSettleGroup: { groupId: Schema.String, withUserId: Schema.NullOr(Schema.String) },
  SubmittedSettleUp: Inputs.recordSettlement,
  SubmittedEditSettlement: Inputs.updateSettlement,
  OpenedScheduledModal: Inputs.group,
  OpenedRecurringExpenseForm: {
    groupId: Schema.String,
    /** Null for a new one. */
    editing: Schema.NullOr(RecurringExpenseInfo),
  },
  LoadedRecurringExpenses: {
    groupId: Schema.String,
    recurring: Schema.Array(RecurringExpenseInfo),
  },
  SubmittedCreateRecurringExpense: Inputs.createRecurringExpense,
  CreatedRecurringExpenseSucceeded: {
    workspace: WorkspaceSnapshot,
    groupId: Schema.String,
    recurringExpense: RecurringExpenseInfo,
    materializedCount: Schema.Number,
  },
  SubmittedUpdateRecurringExpense: Inputs.updateRecurringExpense,
  UpdatedRecurringExpenseSucceeded: {
    workspace: WorkspaceSnapshot,
    groupId: Schema.String,
    recurringExpense: RecurringExpenseInfo,
    materializedCount: Schema.Number,
  },
  RequestedDeleteRecurringExpense: Inputs.deleteRecurringExpense,
  DeletedRecurringExpenseSucceeded: {
    workspace: WorkspaceSnapshot,
    ...Inputs.deleteRecurringExpense,
  },
  LoadedScheduledSettlements: {
    groupId: Schema.String,
    schedules: Schema.Array(ScheduledSettlementInfo),
  },
  SubmittedCreateScheduledSettlement: Inputs.createScheduledSettlement,
  CreatedScheduledSettlementSucceeded: {
    workspace: WorkspaceSnapshot,
    groupId: Schema.String,
    schedule: ScheduledSettlementInfo,
    materializedCount: Schema.Number,
  },
  SubmittedUpdateScheduledSettlement: Inputs.updateScheduledSettlement,
  UpdatedScheduledSettlementSucceeded: {
    workspace: WorkspaceSnapshot,
    groupId: Schema.String,
    schedule: ScheduledSettlementInfo,
    materializedCount: Schema.Number,
  },
  RequestedDeleteScheduledSettlement: Inputs.deleteScheduledSettlement,
  DeletedScheduledSettlementSucceeded: {
    workspace: WorkspaceSnapshot,
    groupId: Schema.String,
    scheduleId: Schema.String,
  },
  ClickedSplitBank: Inputs.bankRow,
  PickedSplitBankGroup: { bankId: Schema.String, groupId: Schema.String },
  ClickedDismissBank: Inputs.bankRow,
  DismissedBankSucceeded: { workspace: WorkspaceSnapshot, ...Inputs.bankRow },
  UndidDismissBank: Inputs.bankRow,
  RequestedImportBankStatement: Inputs.file,
  AutoSynced: { workspace: WorkspaceSnapshot },
  OpenedImportSplitwiseModal: Inputs.group,
  RequestedPreviewSplitwise: Inputs.previewSplitwise,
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
  ClickedDismissFailedSync: Inputs.dismissFailedSync,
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
