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
} as const;

export const groupTransition = (workspace: WorkspaceSnapshot, groupId: string) => ({
  workspace,
  lastUsedGroupId: groupId,
  error: null,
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
});
export type GroupLedgerModel = typeof GroupLedgerModel.Type;

export const canBackgroundRefresh = (model: GroupLedgerModel): boolean =>
  model.online &&
  model.workspaceLoaded &&
  model.workspace.auth.mode !== "unauthenticated" &&
  model.workspace.currentUser.needsDisplayName !== true;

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
  };
};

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
