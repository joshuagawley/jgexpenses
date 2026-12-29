import { Command, type Component, UiSchema } from "@effect/ui";
import { Schema } from "effect";
import {
  type GroupLedgerMsg,
  ThemePreference,
  toastClose,
  toastError,
  WORKSPACE_ERROR_TOAST_ID,
} from "#/commands/WorkspaceCommands.ts";
import { formatMinor } from "#/design/MoneyText.ts";
import { messages } from "#/i18n/index.ts";
import { AppNavigation, AppRoute } from "#/routes.ts";
import { LedgerFilter, NO_FILTER } from "#/state/ledgerFilter.ts";
import {
  BankTransaction,
  type FailedSyncItem,
  findGroup,
  type GroupSnapshot,
  RecurringExpenseInfo,
  WorkspaceSnapshot,
} from "#/state/ledgerSelectors.ts";

export const activeGroupForRoute = (
  workspace: WorkspaceSnapshot,
  route: AppRoute,
  lastUsedGroupId: string,
  wideScreen = true,
): GroupSnapshot | undefined => {
  if (route._tag === "NotFound" || route._tag === "Groups") return undefined;
  if (route._tag === "Group") return findGroup(workspace, route.params.groupId);
  if (!wideScreen && route._tag === "Home") return undefined;
  return findGroup(workspace, lastUsedGroupId);
};

export const isNonGroupRoute = (route: AppRoute): boolean =>
  route._tag === "Inbox" ||
  route._tag === "Settings" ||
  route._tag === "Join" ||
  route._tag === "NotFound";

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
  mobileBalancesOpen: false,
  dialog: null,
  lastUsedGroupId: "",
  pendingSignInEmail: null,
  error: null,
  refreshing: false,
  recentRefresh: null,
} as const;

export const groupTransition = (workspace: WorkspaceSnapshot, groupId: string) => ({
  workspace,
  lastUsedGroupId: groupId,
  error: null,
  changedSinceRefresh: true,
});

export const pushGroupCommand = (groupId: string) =>
  AppNavigation.Group.push({ params: { groupId } }).pipe(Command.asNoop);

export const pageTitleFor = (
  route: AppRoute,
  activeGroup: GroupSnapshot | undefined,
  wideScreen = true,
): string => {
  switch (route._tag) {
    case "Settings":
      return messages.pages.settings;
    case "Inbox":
      return messages.pages.bankInbox;
    case "All":
      return messages.pages.allExpenses;
    case "Groups":
      return messages.pages.groups;
    case "Join":
      return messages.pages.joinGroup;
    case "NotFound":
      return messages.pages.notFound;
    case "Home":
      return wideScreen ? (activeGroup?.name ?? messages.pages.groups) : messages.pages.groups;
    default:
      return activeGroup?.name ?? messages.pages.groups;
  }
};

export const documentTitleFor = (
  model: GroupLedgerModel,
  activeGroup: GroupSnapshot | undefined,
): string => {
  if (!model.workspaceLoaded) return "JGExpenses";
  if (model.workspace.auth.mode === "unauthenticated")
    return `${messages.pages.signIn} · JGExpenses`;
  if (model.workspace.currentUser.needsDisplayName === true) {
    return `${messages.pages.setDisplayName} · JGExpenses`;
  }
  return `${pageTitleFor(model.route, activeGroup, model.wideScreen)} · JGExpenses`;
};

/** The modal dialog on screen. Dialogs own their own ephemeral data via queries and local model. */
export const OpenDialog = UiSchema.TaggedEnum({
  AddExpense: { groupId: Schema.String },
  EditEntry: { entryId: Schema.String },
  DeleteEntry: { entryId: Schema.String },
  CreateGroup: {},
  JoinByCode: {},
  Invite: { groupId: Schema.String },
  ManageGroup: { groupId: Schema.String },
  SplitBank: { bankId: Schema.String },
  /** Holds the row itself, which can leave the inbox while the form is open. */
  SplitBankExpense: { transaction: BankTransaction, groupId: Schema.String },
  SettleUp: { groupId: Schema.String, withUserId: Schema.NullOr(Schema.String) },
  Scheduled: { groupId: Schema.String },
  /** Adds or changes a repeating expense, then goes back to `Scheduled`. */
  RecurringExpense: { groupId: Schema.String, editing: Schema.NullOr(RecurringExpenseInfo) },
  ImportSplitwise: { groupId: Schema.String },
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
  /** No input for `IDLE_AFTER_MS`, so the background poll rests until the next one. */
  idle: Schema.Boolean,
  /** Wide enough for the right rail, which replaces the phone sheet. */
  wideScreen: Schema.Boolean,
  lastUsedGroupId: Schema.String,
  mobileBalancesOpen: Schema.Boolean,
  selectedEntryId: Schema.NullOr(Schema.String),
  ledgerFilter: LedgerFilter,
  ledgerFiltersOpen: Schema.Boolean,
  dialog: Schema.NullOr(OpenDialog),
  workspace: WorkspaceSnapshot,
  workspaceLoaded: Schema.Boolean,
  pendingSignInEmail: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
  /** A refresh is running, started by a page change, a window focus or a return to the tab. */
  refreshing: Schema.Boolean,
  /** Numbers the last successful background refresh, until it is `REFRESH_FRESH_FOR` old. */
  recentRefresh: Schema.NullOr(Schema.Number),
  /** The workspace changed since the last refresh: a new group has no exchange rates until one. */
  changedSinceRefresh: Schema.Boolean,
});
export type GroupLedgerModel = typeof GroupLedgerModel.Type;

export const canBackgroundRefresh = (model: GroupLedgerModel): boolean =>
  model.online &&
  model.workspaceLoaded &&
  model.workspace.auth.mode !== "unauthenticated" &&
  model.workspace.currentUser.needsDisplayName !== true;

/** Only for lack of input: a change still waiting to be sent keeps the poll going. */
export const isPollPaused = (model: GroupLedgerModel): boolean =>
  canBackgroundRefresh(model) && model.idle && model.workspace.totalPendingCount === 0;

export const isPolling = (model: GroupLedgerModel): boolean =>
  canBackgroundRefresh(model) && model.visible && !isPollPaused(model);

/** Someone is at the page, so the poll runs, and fetches at once if it had stopped. */
export const attended = (model: GroupLedgerModel, visible = model.visible) => {
  const present = { visible, idle: false };
  const pollStarts = isPolling({ ...model, ...present }) && !isPolling(model);
  return { ...present, refreshing: pollStarts || model.refreshing };
};

/** How long a successful background refresh stands in for the next page change or window focus. */
export const REFRESH_FRESH_FOR = "3 seconds";

/** The workspace is up to date or about to be, with nothing local left to send. */
export const isFresh = (model: GroupLedgerModel, polling: boolean): boolean =>
  model.workspace.totalPendingCount === 0 &&
  !model.changedSinceRefresh &&
  (polling || model.refreshing || model.recentRefresh !== null);

/** Online with local changes the server has not seen: send them without waiting for Sync. */
export const shouldAutoSync = (model: GroupLedgerModel, workspace: WorkspaceSnapshot): boolean =>
  canBackgroundRefresh({ ...model, workspace, workspaceLoaded: true }) &&
  workspace.totalPendingCount > 0;

export const loadedWorkspace = (model: GroupLedgerModel, workspace: WorkspaceSnapshot) => {
  const keepExisting =
    model.lastUsedGroupId && workspace.groups.some((g) => g.groupId === model.lastUsedGroupId);
  return {
    workspace,
    workspaceLoaded: true,
    lastUsedGroupId: keepExisting ? model.lastUsedGroupId : (workspace.groups[0]?.groupId ?? ""),
    pendingSignInEmail: null,
    error: null,
    changedSinceRefresh: true,
  };
};

/** The workspace from a background refresh, which then stands in for the next one. */
export const refreshedWorkspace = (model: GroupLedgerModel, workspace: WorkspaceSnapshot) => ({
  ...loadedWorkspace(model, workspace),
  changedSinceRefresh: false,
  refreshing: false,
  recentRefresh: (model.recentRefresh ?? 0) + 1,
});

const DISMISSED_TOAST_PREFIX = "bank-dismissed:";

/** The inbox row a toast offers to put back. */
export const dismissedBankId = (toastId: string): string | undefined =>
  toastId.startsWith(DISMISSED_TOAST_PREFIX)
    ? toastId.slice(DISMISSED_TOAST_PREFIX.length)
    : undefined;

export const closeWorkspaceErrorToast = toastClose(WORKSPACE_ERROR_TOAST_ID);

/** Replaces the shown error, so a handler that recovers from one also closes its toast. */
export const clearErrorToast = <R>(
  before: { readonly model: GroupLedgerModel },
  next: Component.Step<GroupLedgerModel, GroupLedgerMsg, never, R>,
) => (before.model.error !== null ? next.run(closeWorkspaceErrorToast) : next);

export const errorToast = (title: string) => toastError(title);

export const failedItemsForRoute = (
  model: GroupLedgerModel,
  activeGroup: GroupSnapshot | undefined,
): readonly FailedSyncItem[] => {
  if (isNonGroupRoute(model.route)) return [];
  if (
    model.route._tag === "All" ||
    model.route._tag === "Groups" ||
    (model.wideScreen && model.workspace.totalFailedCount > 0)
  ) {
    return model.workspace.groups.flatMap((g) => g.failedItems);
  }
  return activeGroup?.failedItems ?? [];
};

export const unsyncedWarning = (group: GroupSnapshot): string | null =>
  group.pendingCount === 0
    ? null
    : messages.sync.othersSee(
        formatMinor(group.yourSyncedNetMinor, group.baseCurrency),
        group.pendingCount,
      );
