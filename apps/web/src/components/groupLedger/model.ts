import { Command, type Component, UiSchema } from "@effect/ui";
import { ToastProvider } from "@effect/ui-kit";
import { Schema } from "effect";
import {
  AutoSyncGroups,
  type GroupLedgerMsg,
  LoadDayRate,
  RefreshWorkspace,
  ThemePreference,
} from "#/commands/WorkspaceCommands.ts";
import { formatMinor } from "#/design/MoneyText.ts";
import { AppNavigation, AppRoute } from "#/routes.ts";
import { LedgerFilter, NO_FILTER } from "#/state/ledgerFilter.ts";
import {
  DayRate,
  type FailedSyncItem,
  findGroup,
  GroupInviteInfo,
  type GroupSnapshot,
  ReceiptPreview,
  RecurringExpenseInfo,
  ScheduledSettlementInfo,
  SplitwisePreview,
  WorkspaceSnapshot,
} from "#/state/ledgerSelectors.ts";
import { formatDisplayDate } from "#/state/recurrence.ts";

export const activeGroupForRoute = (
  workspace: WorkspaceSnapshot,
  route: AppRoute,
  lastUsedGroupId: string,
): GroupSnapshot | undefined => {
  if (route._tag === "Group") return findGroup(workspace, route.params.groupId);
  return findGroup(workspace, lastUsedGroupId);
};

export const isNonGroupRoute = (route: AppRoute): boolean =>
  route._tag === "Inbox" || route._tag === "Settings" || route._tag === "Join";

export const isDataRoute = (route: AppRoute): boolean =>
  route._tag === "Home" ||
  route._tag === "Groups" ||
  route._tag === "Group" ||
  route._tag === "All" ||
  route._tag === "Inbox";

export const NO_LEDGER_FILTER_STATE = {
  ledgerFilter: NO_FILTER,
  ledgerFiltersOpen: false,
} as const;

export const SESSION_RESET_STATE = {
  ...NO_LEDGER_FILTER_STATE,
  selectedEntryId: null,
  receiptPreview: null,
  manualItemizerEntryId: null,
  mobileBalancesOpen: false,
  dialog: null,
  lastUsedGroupId: "",
  pendingSignInEmail: null,
  error: null,
} as const;

/** Closes the `tag` dialog when its request succeeds, leaving any other that has opened since. */
export const closeIf = (
  dialog: GroupLedgerModel["dialog"],
  tag: NonNullable<GroupLedgerModel["dialog"]>["_tag"],
) => (dialog?._tag === tag ? null : dialog);

/** Edits the settlements in the open schedules dialog for `groupId`, leaving any other as it is. */
export const withSchedules = (
  dialog: GroupLedgerModel["dialog"],
  groupId: string,
  edit: (schedules: readonly ScheduledSettlementInfo[]) => readonly ScheduledSettlementInfo[],
) =>
  dialog?._tag === "Scheduled" && dialog.groupId === groupId
    ? { ...dialog, schedules: edit(dialog.schedules) }
    : dialog;

/** `withSchedules` for the repeating expenses. */
export const withRecurring = (
  dialog: GroupLedgerModel["dialog"],
  groupId: string,
  edit: (recurring: readonly RecurringExpenseInfo[]) => readonly RecurringExpenseInfo[],
) =>
  dialog?._tag === "Scheduled" && dialog.groupId === groupId
    ? { ...dialog, recurring: edit(dialog.recurring) }
    : dialog;

/** Says what saving a repeating expense did, as the ledger may not show anything new yet. */
export const recurringSavedToast = (recurring: RecurringExpenseInfo, recorded: number) => {
  const outcome = [
    recorded > 0 && `${countOf(recorded, "expense")} recorded`,
    recurring.waitingForRate && "waiting for an exchange rate",
    recorded === 0 &&
      !recurring.waitingForRate &&
      recurring.nextRunDate !== null &&
      `next on ${formatDisplayDate(recurring.nextRunDate)}`,
  ].filter((part) => part !== false);
  return successToast(
    `recurring-saved-${recurring.id}`,
    ["Repeating expense saved", ...outcome].join(" · "),
  );
};

export const groupTransition = (workspace: WorkspaceSnapshot, groupId: string) => ({
  workspace,
  lastUsedGroupId: groupId,
  error: null,
});

export const pushGroupCommand = (groupId: string) =>
  AppNavigation.Group.push({ params: { groupId } }).pipe(Command.asNoop);

export const pageTitleFor = (route: AppRoute, activeGroup: GroupSnapshot | undefined): string => {
  switch (route._tag) {
    case "Settings":
      return "Settings";
    case "Inbox":
      return "Bank inbox";
    case "All":
      return "All expenses";
    case "Groups":
      return "Groups";
    case "Join":
      return "Join group";
    default:
      return activeGroup?.name ?? "Expenses";
  }
};

export const documentTitleFor = (
  model: GroupLedgerModel,
  activeGroup: GroupSnapshot | undefined,
): string => {
  if (!model.workspaceLoaded) return "JGExpenses";
  if (model.workspace.auth.mode === "unauthenticated") return "Sign in · JGExpenses";
  if (model.workspace.currentUser.needsDisplayName === true) {
    return "Set display name · JGExpenses";
  }
  return `${pageTitleFor(model.route, activeGroup)} · JGExpenses`;
};

/** The modal dialog on screen. Data that only matters while a dialog is open lives in it. */
export const OpenDialog = UiSchema.TaggedEnum({
  AddExpense: {},
  EditEntry: { entryId: Schema.String },
  DeleteEntry: { entryId: Schema.String },
  CreateGroup: {},
  Invite: { groupId: Schema.String, code: Schema.NullOr(Schema.String) },
  ManageGroup: { groupId: Schema.String, invites: Schema.Array(GroupInviteInfo) },
  SplitBank: { bankId: Schema.String },
  SplitBankExpense: { bankId: Schema.String, groupId: Schema.String },
  SettleUp: { groupId: Schema.String, withUserId: Schema.NullOr(Schema.String) },
  Scheduled: {
    groupId: Schema.String,
    schedules: Schema.Array(ScheduledSettlementInfo),
    recurring: Schema.Array(RecurringExpenseInfo),
  },
  /** Adds or changes a repeating expense, then goes back to `Scheduled`. */
  RecurringExpense: { groupId: Schema.String, editing: Schema.NullOr(RecurringExpenseInfo) },
  ImportSplitwise: {
    groupId: Schema.String,
    csv: Schema.NullOr(Schema.String),
    preview: Schema.NullOr(SplitwisePreview),
  },
  DeleteAccount: {},
});

export const GroupLedgerModel = Schema.Struct({
  route: AppRoute,
  theme: ThemePreference,
  /** Single-key shortcuts, which Settings can turn off. */
  shortcuts: Schema.Boolean,
  /** The page changed since the app opened, so its heading takes the focus. */
  navigated: Schema.Boolean,
  online: Schema.Boolean,
  visible: Schema.Boolean,
  /** Wide enough for the right rail, which replaces the phone sheet. */
  wideScreen: Schema.Boolean,
  lastUsedGroupId: Schema.String,
  mobileBalancesOpen: Schema.Boolean,
  selectedEntryId: Schema.NullOr(Schema.String),
  ledgerFilter: LedgerFilter,
  ledgerFiltersOpen: Schema.Boolean,
  dialog: Schema.NullOr(OpenDialog),
  /** Last exchange rate looked up; the expense form uses it only if it fits. */
  dayRate: Schema.NullOr(DayRate),
  receiptPreview: Schema.NullOr(ReceiptPreview),
  manualItemizerEntryId: Schema.NullOr(Schema.String),
  workspace: WorkspaceSnapshot,
  workspaceLoaded: Schema.Boolean,
  pendingSignInEmail: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
});
export type GroupLedgerModel = typeof GroupLedgerModel.Type;

export type ImportSplitwiseDialogState = Extract<
  NonNullable<GroupLedgerModel["dialog"]>,
  { readonly _tag: "ImportSplitwise" }
>;

export const canBackgroundRefresh = (model: GroupLedgerModel): boolean =>
  model.online &&
  model.workspaceLoaded &&
  model.workspace.auth.mode !== "unauthenticated" &&
  model.workspace.currentUser.needsDisplayName !== true;

/** Online with local changes the server has not seen: send them without waiting for Sync. */
export const shouldAutoSync = (model: GroupLedgerModel, workspace: WorkspaceSnapshot): boolean =>
  canBackgroundRefresh({ ...model, workspace, workspaceLoaded: true }) &&
  workspace.totalPendingCount > 0;

/** Pending changes are sent; otherwise only remote updates are pulled. */
export const backgroundRefresh = (workspace: WorkspaceSnapshot) =>
  workspace.totalPendingCount > 0 ? AutoSyncGroups.make() : RefreshWorkspace.make();

export const loadedWorkspace = (model: GroupLedgerModel, workspace: WorkspaceSnapshot) => {
  const keepExisting =
    model.lastUsedGroupId && workspace.groups.some((g) => g.groupId === model.lastUsedGroupId);
  return {
    workspace,
    workspaceLoaded: true,
    lastUsedGroupId: keepExisting ? model.lastUsedGroupId : (workspace.groups[0]?.groupId ?? ""),
    pendingSignInEmail: null,
    error: null,
  };
};

const DISMISSED_TOAST_PREFIX = "bank-dismissed:";

/** The inbox row a toast offers to put back. */
export const dismissedBankId = (toastId: string): string | undefined =>
  toastId.startsWith(DISMISSED_TOAST_PREFIX)
    ? toastId.slice(DISMISSED_TOAST_PREFIX.length)
    : undefined;

export const dismissedToast = (bankId: string, merchant: string) => ({
  _tag: "RequestedAdd" as const,
  toast: {
    id: `${DISMISSED_TOAST_PREFIX}${bankId}`,
    title: `${merchant} marked as not shared`,
    type: "info" as const,
    timeout: 10_000,
  },
});

export const closeDismissedToast = (bankId: string) => ({
  _tag: "RequestedClose" as const,
  id: `${DISMISSED_TOAST_PREFIX}${bankId}`,
});

const WORKSPACE_ERROR_TOAST_ID = "workspace-error";

export const closeWorkspaceErrorToast = {
  _tag: "RequestedClose" as const,
  id: WORKSPACE_ERROR_TOAST_ID,
};

/** Replaces the shown error, so a handler that recovers from one also closes its toast. */
export const clearErrorToast = <R>(
  before: { readonly model: GroupLedgerModel },
  next: Component.Step<GroupLedgerModel, GroupLedgerMsg, never, R>,
) => (before.model.error !== null ? next.send(ToastProvider, closeWorkspaceErrorToast) : next);

export const successToast = (id: string, title: string) => ({
  _tag: "RequestedAdd" as const,
  toast: { id, title, type: "success" as const },
});

export const errorToast = (title: string) => ({
  _tag: "RequestedAdd" as const,
  toast: { id: WORKSPACE_ERROR_TOAST_ID, title, type: "error" as const, priority: "high" as const },
});

export const countOf = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

export const failedItemsForRoute = (
  model: GroupLedgerModel,
  activeGroup: GroupSnapshot | undefined,
): readonly FailedSyncItem[] => {
  if (isNonGroupRoute(model.route) || model.route._tag === "Groups") return [];
  if (model.route._tag === "All") {
    return model.workspace.groups.flatMap((g) => g.failedItems);
  }
  return activeGroup?.failedItems ?? [];
};

/** ECB rates start in 1999; this also skips years that are still being typed. */
export const FIRST_RATE_DATE = "1999-01-04";

export const dayRateCommands = (from: string, to: string, date: string) =>
  from === to || date < FIRST_RATE_DATE ? [] : [LoadDayRate.make({ from, to, date })];

export const bankRateCommands = (workspace: WorkspaceSnapshot, bankId: string, groupId: string) => {
  const item = workspace.bankInbox.find((b) => b.id === bankId);
  const group = workspace.groups.find((g) => g.groupId === groupId);
  return item && group
    ? dayRateCommands(item.currency, group.baseCurrency, item.isoDate.slice(0, 10))
    : [];
};

export const unsyncedWarning = (group: GroupSnapshot): string | null =>
  group.pendingCount === 0
    ? null
    : `Other members may see ${formatMinor(group.yourSyncedNetMinor, group.baseCurrency)} until ${group.pendingCount} unsynced ${group.pendingCount === 1 ? "change syncs" : "changes sync"}.`;
