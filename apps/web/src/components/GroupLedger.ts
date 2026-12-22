import { Command, Component, Head, Router, Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlHead, HtmlSubscription } from "@effect/ui/html";
import { Toaster, ToasterRelay, ToastProvider } from "@effect/ui-kit";
import { Cause, Layer, Schema, Stream } from "effect";
import {
  AddMemberByEmail,
  ApplyReceiptSplit,
  AutoSyncGroups,
  CreateGroup,
  CreateGroupInvite,
  CreateScheduledSettlement,
  DeleteAccount,
  DeleteGroup,
  DeleteOfflineExpense,
  DeleteOfflineSettlement,
  DeleteScheduledSettlement,
  DismissBankTx,
  DismissFailedSync,
  ExportAccountData,
  GroupLedgerMessage,
  type GroupLedgerMsg,
  ImportBankStatement,
  ImportSplitwise,
  JoinGroupByInvite,
  LedgerCommandsLayer,
  ListGroupInvites,
  ListScheduledSettlements,
  LoadDayRate,
  LoadReceiptPreview,
  LoadWorkspace,
  PersistTheme,
  PreviewSplitwise,
  RecordOfflineExpense,
  RecordSettlement,
  RefreshWorkspace,
  RemoveGroupMember,
  RenameGroup,
  ReparseReceipt,
  RevokeGroupInvite,
  SendEmailOtp,
  SignOut,
  SwitchDevUser,
  SyncAllGroups,
  ThemePreference,
  UpdateDisplayName,
  UpdateOfflineExpense,
  UpdateOfflineSettlement,
  UpdateScheduledSettlement,
  UploadReceipt,
  VerifyEmailOtp,
} from "#/commands/WorkspaceCommands.ts";
import { AddExpenseDialog } from "#/components/AddExpenseDialog.ts";
import {
  DesktopSidebar,
  MobileDetailSheet,
  MobileGroupSummaryCard,
  MobileGroupsIndex,
  MobileOverallSummaryCard,
  MobileTabBar,
  MobileTopBar,
} from "#/components/AppNavigation.ts";
import { CompleteProfileView } from "#/components/CompleteProfileView.ts";
import { CreateGroupDialog } from "#/components/CreateGroupDialog.ts";
import { GroupSettingsDialog } from "#/components/GroupSettingsDialog.ts";
import { ImportSplitwiseDialog } from "#/components/ImportSplitwiseDialog.ts";
import { InviteMembersDialog } from "#/components/InviteMembersDialog.ts";
import { JoinGroupView } from "#/components/JoinGroupView.ts";
import {
  LoadingFrostOverlay,
  LoadingMainColumn,
  LoadingRightRail,
} from "#/components/LoadingWorkspace.ts";
import { ReceiptItemAssigner } from "#/components/ReceiptItemAssigner.ts";
import { ScheduledSettlementsDialog } from "#/components/ScheduledSettlementsDialog.ts";
import { SettingsView } from "#/components/SettingsView.ts";
import { SettlementDialog } from "#/components/SettlementDialog.ts";
import { SignInView } from "#/components/SignInView.ts";
import { SplitBankDialog } from "#/components/SplitBankDialog.ts";
import { BankInboxList } from "#/design/BankInboxRow.ts";
import { ExpenseDetailCard } from "#/design/ExpenseDetailCard.ts";
import { ExpenseList } from "#/design/ExpenseRow.ts";
import { GroupBalanceCard, OverallBalancesCard } from "#/design/GroupBalanceCard.ts";
import { formatMinor } from "#/design/MoneyText.ts";
import { AppNavigation, AppRoute } from "#/routes.ts";
import {
  type BankTransaction,
  GroupInviteInfo,
  type GroupSnapshot,
  ScheduledSettlementInfo,
  SplitwisePreview,
  WorkspaceSnapshot,
} from "#/services/ExpenseSync.ts";
import {
  allEntriesSorted,
  DayRate,
  debtsToSettle,
  emptyWorkspace,
  type FailedSyncItem,
  findEntry,
  findGroup,
  type LedgerEntry,
  ReceiptPreview,
  settlementsForGroup,
} from "#/state/ledgerSelectors.ts";
import {
  Alert,
  Button,
  Card,
  CardHeader,
  CenteredPage,
  ConfirmDialog,
  EmptyState,
  Heading,
  Inline,
  Stack,
  ToastViewport,
} from "#/ui/index.ts";

const activeGroupForRoute = (
  workspace: WorkspaceSnapshot,
  route: AppRoute,
  lastUsedGroupId: string,
): GroupSnapshot | undefined => {
  if (route._tag === "Group") return findGroup(workspace, route.params.groupId);
  return findGroup(workspace, lastUsedGroupId);
};

const isNonGroupRoute = (route: AppRoute): boolean =>
  route._tag === "Inbox" || route._tag === "Settings" || route._tag === "Join";

const isDataRoute = (route: AppRoute): boolean =>
  route._tag === "Home" ||
  route._tag === "Groups" ||
  route._tag === "Group" ||
  route._tag === "All" ||
  route._tag === "Inbox";

const SESSION_RESET_STATE = {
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
const closeIf = (
  dialog: GroupLedgerModel["dialog"],
  tag: NonNullable<GroupLedgerModel["dialog"]>["_tag"],
) => (dialog?._tag === tag ? null : dialog);

const groupTransition = (workspace: WorkspaceSnapshot, groupId: string) => ({
  workspace,
  lastUsedGroupId: groupId,
  error: null,
});

const pushGroupCommand = (groupId: string) =>
  AppNavigation.Group.push({ params: { groupId } }).pipe(Command.asNoop);

const pageTitleFor = (route: AppRoute, activeGroup: GroupSnapshot | undefined): string => {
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

/** The modal dialog on screen. Data that only matters while a dialog is open lives in it. */
const OpenDialog = UiSchema.TaggedEnum({
  AddExpense: {},
  EditEntry: { entryId: Schema.String },
  DeleteEntry: { entryId: Schema.String },
  CreateGroup: {},
  Invite: { groupId: Schema.String, code: Schema.NullOr(Schema.String) },
  ManageGroup: { groupId: Schema.String, invites: Schema.Array(GroupInviteInfo) },
  SplitBank: { bankId: Schema.String },
  SplitBankExpense: { bankId: Schema.String, groupId: Schema.String },
  SettleUp: { groupId: Schema.String, withUserId: Schema.NullOr(Schema.String) },
  ScheduledSettlements: {
    groupId: Schema.String,
    schedules: Schema.Array(ScheduledSettlementInfo),
  },
  ImportSplitwise: {
    groupId: Schema.String,
    csv: Schema.NullOr(Schema.String),
    preview: Schema.NullOr(SplitwisePreview),
  },
  DeleteAccount: {},
});

const GroupLedgerModel = Schema.Struct({
  route: AppRoute,
  theme: ThemePreference,
  online: Schema.Boolean,
  visible: Schema.Boolean,
  lastUsedGroupId: Schema.String,
  mobileBalancesOpen: Schema.Boolean,
  selectedEntryId: Schema.NullOr(Schema.String),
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
type GroupLedgerModel = typeof GroupLedgerModel.Type;

const canBackgroundRefresh = (model: GroupLedgerModel): boolean =>
  model.online &&
  model.workspaceLoaded &&
  model.workspace.auth.mode !== "unauthenticated" &&
  model.workspace.currentUser.needsDisplayName !== true;

/** Online with local changes the server has not seen: send them without waiting for Sync. */
const shouldAutoSync = (model: GroupLedgerModel, workspace: WorkspaceSnapshot): boolean =>
  canBackgroundRefresh({ ...model, workspace, workspaceLoaded: true }) &&
  workspace.totalPendingCount > 0;

/** Pending changes are sent; otherwise only remote updates are pulled. */
const backgroundRefresh = (workspace: WorkspaceSnapshot) =>
  workspace.totalPendingCount > 0 ? AutoSyncGroups.make() : RefreshWorkspace.make();

const loadedWorkspace = (model: GroupLedgerModel, workspace: WorkspaceSnapshot) => {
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

const renderMainHeaderActions = (
  h: Html.H<GroupLedgerMsg>,
  route: AppRoute,
  activeGroup: GroupSnapshot | undefined,
  showRightRail: boolean,
) =>
  showRightRail &&
  activeGroup !== undefined &&
  Inline(h, {
    children: [
      route._tag !== "All" &&
        Button(h, {
          variant: "secondary",
          className: "lg:hidden",
          onPress: GroupLedgerMessage.OpenedInviteModal({
            groupId: activeGroup.groupId,
          }),
          children: "Invite",
        }),
      route._tag !== "All" &&
        Button(h, {
          variant: "secondary",
          className: "lg:hidden",
          onPress: GroupLedgerMessage.OpenedGroupSettingsModal({
            groupId: activeGroup.groupId,
          }),
          children: "Manage",
        }),
      Button(h, {
        variant: "primary",
        className: "hidden lg:inline-flex",
        onPress: GroupLedgerMessage.OpenedAddModal(),
        children: "+ Add expense",
      }),
    ],
  });

const renderEmptyGroupsState = (h: Html.H<GroupLedgerMsg>) =>
  EmptyState(h, {
    className: "p-6 py-6",
    message: "No groups yet. Create one to start tracking expenses.",
    action: Button(h, {
      variant: "primary",
      className: "px-4 py-2",
      onPress: GroupLedgerMessage.OpenedCreateGroupModal(),
      children: "+ New group",
    }),
  });

const renderRouteBody = (
  h: Html.H<GroupLedgerMsg>,
  model: GroupLedgerModel,
  activeGroup: GroupSnapshot | undefined,
  joiningInvite: boolean,
) => {
  switch (model.route._tag) {
    case "Settings":
      return SettingsView(h, {
        theme: model.theme,
        currentUser: model.workspace.currentUser,
        auth: model.workspace.auth,
        savingName: h.isRunning(UpdateDisplayName),
        exporting: h.isRunning(ExportAccountData),
        deletingAccount: h.isRunning(DeleteAccount),
        hasUnsettledBalances: model.workspace.groups.some((g) => g.yourNetMinor !== 0),
        hasPendingChanges: model.workspace.totalPendingCount > 0,
      });
    case "Join":
      return JoinGroupView(h, {
        code: model.route.params.code,
        joining: joiningInvite,
        authenticated: true,
      });
    case "Inbox":
      return BankInboxList(h, {
        transactions: model.workspace.bankInbox,
        importing: h.isRunning(ImportBankStatement),
        onImportFile: (file) => GroupLedgerMessage.RequestedImportBankStatement({ file }),
        onDismiss: (bankId) => GroupLedgerMessage.ClickedDismissBank({ bankId }),
        onSplit: (bankId) => GroupLedgerMessage.ClickedSplitBank({ bankId }),
      });
    default:
      if (model.workspace.groups.length === 0) {
        return renderEmptyGroupsState(h);
      }
      return ExpenseList(h, {
        entries:
          model.route._tag === "All"
            ? allEntriesSorted(model.workspace)
            : (activeGroup?.entries ?? []),
        selectedEntryId: model.selectedEntryId,
        showGroupName: model.route._tag === "All",
        onSelectEntry: (entry) => GroupLedgerMessage.SelectedEntry({ entryId: entry.id }),
      });
  }
};

const WORKSPACE_ERROR_TOAST_ID = "workspace-error";

const closeWorkspaceErrorToast = {
  _tag: "RequestedClose" as const,
  id: WORKSPACE_ERROR_TOAST_ID,
};

const failedItemsForRoute = (
  model: GroupLedgerModel,
  activeGroup: GroupSnapshot | undefined,
): readonly FailedSyncItem[] => {
  if (isNonGroupRoute(model.route) || model.route._tag === "Groups") return [];
  if (model.route._tag === "All") {
    return model.workspace.groups.flatMap((g) => g.failedItems);
  }
  return activeGroup?.failedItems ?? [];
};

const renderFailedSyncBanner = (
  h: Html.H<GroupLedgerMsg>,
  items: readonly FailedSyncItem[],
  showGroupName: boolean,
) => {
  if (items.length === 0) return false;
  return Alert(h, {
    tone: "danger",
    children: Stack(h, {
      gap: "sm",
      children: [
        h.div
          .class("font-semibold")
          .children(`Could not sync ${items.length} ${items.length === 1 ? "change" : "changes"}`),
        ...items.map((item) =>
          Inline(h, {
            align: "center",
            justify: "between",
            gap: "sm",
            children: [
              h.div
                .class("min-w-0 flex-1")
                .children(
                  h.div
                    .class("font-medium")
                    .children(showGroupName ? `${item.groupName}: ${item.summary}` : item.summary),
                  h.div.class("text-xs opacity-90").children(item.reason),
                ),
              Button(h, {
                variant: "secondary",
                size: "sm",
                onPress: GroupLedgerMessage.ClickedDismissFailedSync({
                  groupId: item.groupId,
                  eventId: item.eventId,
                }),
                children: "Dismiss",
              }),
            ],
          }),
        ),
      ],
    }),
  });
};

const renderUnreadableGroupsBanner = (h: Html.H<GroupLedgerMsg>, workspace: WorkspaceSnapshot) => {
  const names = workspace.groups
    .filter((g) => workspace.unreadableGroupIds.includes(g.groupId))
    .map((g) => g.name);
  return (
    names.length > 0 &&
    Alert(h, {
      tone: "warning",
      message: `The copy of ${names.join(", ")} saved on this device could not be read, so it is being reloaded from the server. Changes you had not synced may be missing.`,
    })
  );
};

const renderMainColumn = (
  h: Html.H<GroupLedgerMsg>,
  model: GroupLedgerModel,
  activeGroup: GroupSnapshot | undefined,
  opts: {
    readonly showRightRail: boolean;
    readonly showGroupSummary: boolean;
    readonly joiningInvite: boolean;
  },
) =>
  Stack(h, {
    as: "main",
    gap: "md",
    children: [
      opts.showGroupSummary && activeGroup !== undefined && MobileGroupSummaryCard(h, activeGroup),

      model.route._tag === "All" && MobileOverallSummaryCard(h, model.workspace.groups),

      renderUnreadableGroupsBanner(h, model.workspace),

      renderFailedSyncBanner(
        h,
        failedItemsForRoute(model, activeGroup),
        model.route._tag === "All",
      ),

      model.route._tag === "Groups"
        ? MobileGroupsIndex(h, model.workspace.groups)
        : Card(h, {
            as: "section",
            padding: "none",
            overflowHidden: true,
            children: [
              CardHeader(h, {
                title: Heading(h, {
                  level: 1,
                  children: pageTitleFor(model.route, activeGroup),
                }),
                action: renderMainHeaderActions(h, model.route, activeGroup, opts.showRightRail),
              }),
              renderRouteBody(h, model, activeGroup, opts.joiningInvite),
            ],
          }),
    ],
  });

const resolveGroup = (
  workspace: WorkspaceSnapshot,
  groupId: string,
  activeGroup: GroupSnapshot | undefined,
): GroupSnapshot | undefined =>
  activeGroup?.groupId === groupId ? activeGroup : findGroup(workspace, groupId);

const renderEntryReceiptSlot = (
  h: Html.H<GroupLedgerMsg>,
  model: GroupLedgerModel,
  entry: LedgerEntry,
  activeGroup: GroupSnapshot | undefined,
  keyPrefix: "desktop" | "mobile",
) => {
  if (entry.kind !== "expense") return undefined;
  const entryGroup = resolveGroup(model.workspace, entry.groupId, activeGroup);
  if (!entryGroup) return undefined;
  return ReceiptItemAssigner(h, {
    key: `${keyPrefix}:${entry.id}:${entry.receipt?.receiptId ?? "none"}:${entry.receipt?.items.length ?? 0}`,
    props: {
      group: entryGroup,
      entry,
      uploading: h.isRunning(UploadReceipt),
      reparsing: h.isRunning(ReparseReceipt),
      loadingPreview: h.isRunning(LoadReceiptPreview),
      preview:
        entry.receipt && model.receiptPreview?.receiptId === entry.receipt.receiptId
          ? model.receiptPreview
          : null,
      startOpen: model.manualItemizerEntryId === entry.id,
    },
    onEmit: {
      UploadedFile: ({ file }) =>
        GroupLedgerMessage.RequestedUploadReceipt({
          groupId: entry.groupId,
          expenseId: entry.id,
          file,
        }),
      RequestedPreview: ({ receiptId }) =>
        GroupLedgerMessage.RequestedLoadReceiptPreview({
          groupId: entry.groupId,
          receiptId,
        }),
      ClearedPreview: () => GroupLedgerMessage.ClearedReceiptPreview(),
      RequestedReparse: ({ receiptId }) =>
        GroupLedgerMessage.RequestedReparseReceipt({
          groupId: entry.groupId,
          receiptId,
        }),
      OpenedManual: () => GroupLedgerMessage.OpenedManualItemizer({ entryId: entry.id }),
      Applied: ({ receiptId, merchant, items, taxMinor, tipMinor, discountMinor }) =>
        GroupLedgerMessage.SubmittedReceiptSplit({
          groupId: entry.groupId,
          expenseId: entry.id,
          receiptId,
          merchant,
          items,
          taxMinor,
          tipMinor,
          discountMinor,
        }),
    },
  });
};

const renderRightRail = (
  h: Html.H<GroupLedgerMsg>,
  model: GroupLedgerModel,
  activeGroup: GroupSnapshot | undefined,
  selectedEntry: LedgerEntry | undefined,
  opts: { readonly showRightRail: boolean; readonly syncing: boolean },
) => {
  let content: unknown = false;
  if (opts.showRightRail) {
    if (selectedEntry !== undefined) {
      content = ExpenseDetailCard(h, {
        entry: selectedEntry,
        closeLabel: "Balances",
        onClose: GroupLedgerMessage.SelectedEntry({ entryId: null }),
        onEdit: GroupLedgerMessage.OpenedEditModal({ entryId: selectedEntry.id }),
        onDelete: GroupLedgerMessage.RequestedDeleteEntry({ entryId: selectedEntry.id }),
        receiptSlot: renderEntryReceiptSlot(h, model, selectedEntry, activeGroup, "desktop"),
      });
    } else if (model.route._tag === "All") {
      content = OverallBalancesCard(h, {
        groups: model.workspace.groups,
        totalPendingCount: model.workspace.totalPendingCount,
        onSettlePerson: ({ groupId, userId }) =>
          GroupLedgerMessage.RequestedSettleGroup({ groupId, withUserId: userId }),
        onSyncNow: GroupLedgerMessage.ClickedSync(),
        syncing: opts.syncing,
        online: model.online,
      });
    } else if (activeGroup !== undefined) {
      content = GroupBalanceCard(h, {
        group: activeGroup,
        onSettleUp: GroupLedgerMessage.RequestedSettleGroup({
          groupId: activeGroup.groupId,
          withUserId: null,
        }),
        onScheduled: GroupLedgerMessage.OpenedScheduledSettlementsModal({
          groupId: activeGroup.groupId,
        }),
        onInvite: GroupLedgerMessage.OpenedInviteModal({ groupId: activeGroup.groupId }),
        onManage: GroupLedgerMessage.OpenedGroupSettingsModal({ groupId: activeGroup.groupId }),
        onSyncNow: GroupLedgerMessage.ClickedSync(),
        syncing: opts.syncing,
        online: model.online,
      });
    }
  }

  return h.aside
    .attr("aria-label", "Balances and details")
    .class("hidden flex-col gap-4 lg:sticky lg:top-8 lg:flex lg:self-start")
    .children(content as Parameters<Html.H<GroupLedgerMsg>["aside"]["children"]>[number]);
};

type ImportSplitwiseDialogState = Extract<
  NonNullable<GroupLedgerModel["dialog"]>,
  { readonly _tag: "ImportSplitwise" }
>;

const renderImportSplitwiseDialog = (
  h: Html.H<GroupLedgerMsg>,
  group: GroupSnapshot | undefined,
  dialog: ImportSplitwiseDialogState,
  error: string | null,
) =>
  group !== undefined &&
  ImportSplitwiseDialog(h, {
    // A new preview starts the member matching afresh.
    key: `${group.groupId}:${dialog.preview?.members.join("\u0000") ?? ""}:${dialog.csv?.length ?? 0}`,
    props: {
      group,
      preview: dialog.preview,
      loading: h.isRunning(PreviewSplitwise),
      busy: h.isRunning(ImportSplitwise),
      error,
    },
    onEmit: {
      RequestedPreview: ({ groupId, file }) =>
        GroupLedgerMessage.RequestedPreviewSplitwise({ groupId, file }),
      Submitted: ({ groupId, memberIds }) =>
        GroupLedgerMessage.SubmittedImportSplitwise({ groupId, memberIds }),
      Cancelled: () => GroupLedgerMessage.ClosedDialog(),
    },
  });

/** ECB rates start in 1999; this also skips years that are still being typed. */
const FIRST_RATE_DATE = "1999-01-04";

const dayRateCommands = (from: string, to: string, date: string) =>
  from === to || date < FIRST_RATE_DATE ? [] : [LoadDayRate.make({ from, to, date })];

const bankRateCommands = (workspace: WorkspaceSnapshot, bankId: string, groupId: string) => {
  const item = workspace.bankInbox.find((b) => b.id === bankId);
  const group = workspace.groups.find((g) => g.groupId === groupId);
  return item && group
    ? dayRateCommands(item.currency, group.baseCurrency, item.isoDate.slice(0, 10))
    : [];
};

const renderNewExpenseDialog = (
  h: Html.H<GroupLedgerMsg>,
  { workspace, dayRate }: GroupLedgerModel,
  group: GroupSnapshot,
  bankTransaction?: BankTransaction,
) =>
  AddExpenseDialog(h, {
    key: `${group.groupId}:${bankTransaction?.id ?? "new"}`,
    props: { group, defaultPayerId: workspace.currentUserId, bankTransaction, dayRate },
    onEmit: {
      RequestedDayRate: (query) => GroupLedgerMessage.RequestedDayRate(query),
      Submitted: (payload) =>
        GroupLedgerMessage.SubmittedAddExpense({
          groupId: payload.groupId,
          paidBy: payload.paidBy,
          description: payload.description,
          amountMinor: payload.amountMinor,
          currency: payload.currency,
          split: payload.split,
          occurredOn: payload.occurredOn,
          dayRate: payload.dayRate,
          bankId: bankTransaction?.id,
        }),
      Cancelled: () => GroupLedgerMessage.ClosedDialog(),
    },
  });

const renderSplitBankExpense = (
  h: Html.H<GroupLedgerMsg>,
  model: GroupLedgerModel,
  { bankId, groupId }: { readonly bankId: string; readonly groupId: string },
) => {
  const item = model.workspace.bankInbox.find((b) => b.id === bankId);
  const group = model.workspace.groups.find((g) => g.groupId === groupId);
  return item && group ? renderNewExpenseDialog(h, model, group, item) : false;
};

const renderEditEntry = (
  h: Html.H<GroupLedgerMsg>,
  { workspace, dayRate }: GroupLedgerModel,
  entryId: string,
) => {
  const entry = findEntry(workspace, entryId);
  const group = entry && workspace.groups.find((g) => g.groupId === entry.groupId);
  if (!entry || !group) return false;
  if (entry.kind === "settlement") {
    return SettlementDialog(h, {
      key: `edit:${entry.id}`,
      props: {
        title: "Edit payment",
        submitLabel: "Save changes",
        currency: entry.currency,
        lines: [{ id: entry.id, label: entry.title, amountMinor: entry.amountMinor }],
        warning: null,
      },
      onEmit: {
        Submitted: ({ amounts }) =>
          GroupLedgerMessage.SubmittedEditSettlement({
            groupId: entry.groupId,
            settlementId: entry.id,
            amountMinor: amounts[entry.id] ?? entry.amountMinor,
          }),
        Cancelled: () => GroupLedgerMessage.ClosedDialog(),
      },
    });
  }
  return AddExpenseDialog(h, {
    key: `edit:${entry.id}`,
    props: { group, defaultPayerId: workspace.currentUserId, initialEntry: entry, dayRate },
    onEmit: {
      RequestedDayRate: (query) => GroupLedgerMessage.RequestedDayRate(query),
      Submitted: (payload) =>
        GroupLedgerMessage.SubmittedEditExpense({
          groupId: payload.groupId,
          expenseId: payload.expenseId ?? entry.id,
          paidBy: payload.paidBy,
          description: payload.description,
          amountMinor: payload.amountMinor,
          currency: payload.currency,
          split: payload.split,
          occurredOn: payload.occurredOn,
          dayRate: payload.dayRate,
        }),
      Cancelled: () => GroupLedgerMessage.ClosedDialog(),
    },
  });
};

const renderDeleteEntry = (
  h: Html.H<GroupLedgerMsg>,
  workspace: WorkspaceSnapshot,
  entryId: string,
) => {
  const entry = findEntry(workspace, entryId);
  if (!entry) return false;
  const noun = entry.kind === "settlement" ? "payment" : "expense";
  return ConfirmDialog(h, {
    title: `Delete ${noun}?`,
    description: `Remove "${entry.title}" from the group ledger? This queues an offline deletion that syncs to all members.`,
    cancelLabel: "Cancel",
    confirmLabel: `Delete ${noun}`,
    confirmVariant: "danger",
    onCancel: GroupLedgerMessage.ClosedDialog(),
    onConfirm: GroupLedgerMessage.ConfirmedDeleteEntry(),
  });
};

const unsyncedWarning = (group: GroupSnapshot): string | null =>
  group.pendingCount === 0
    ? null
    : `Other members may see ${formatMinor(group.yourSyncedNetMinor, group.baseCurrency)} until ${group.pendingCount} unsynced ${group.pendingCount === 1 ? "change syncs" : "changes sync"}.`;

const renderSettleUp = (
  h: Html.H<GroupLedgerMsg>,
  workspace: WorkspaceSnapshot,
  { groupId, withUserId }: { readonly groupId: string; readonly withUserId: string | null },
) => {
  const group = workspace.groups.find((g) => g.groupId === groupId);
  if (!group) return false;
  const debts = debtsToSettle(group, withUserId);
  return SettlementDialog(h, {
    key: `settle:${groupId}`,
    props: {
      title: "Settle up",
      submitLabel: debts.length === 1 ? "Record payment" : "Record payments",
      currency: group.baseCurrency,
      lines: debts.map((d) => ({
        id: d.otherUserId,
        label: d.direction === "debt" ? `You pay ${d.otherName}` : `${d.otherName} pays you`,
        amountMinor: d.amountMinor,
      })),
      warning: unsyncedWarning(group),
    },
    onEmit: {
      Submitted: ({ amounts }) =>
        GroupLedgerMessage.SubmittedSettleUp({
          groupId,
          payments: settlementsForGroup(group, withUserId, amounts),
        }),
      Cancelled: () => GroupLedgerMessage.ClosedDialog(),
    },
  });
};

const renderDialog = (
  h: Html.H<GroupLedgerMsg>,
  model: GroupLedgerModel,
  activeGroup: GroupSnapshot | undefined,
) => {
  const { dialog, workspace, error } = model;
  if (dialog === null) return false;
  const closed = GroupLedgerMessage.ClosedDialog();
  const groupById = (groupId: string) => workspace.groups.find((g) => g.groupId === groupId);

  switch (dialog._tag) {
    case "AddExpense":
      return activeGroup !== undefined && renderNewExpenseDialog(h, model, activeGroup);
    case "EditEntry":
      return renderEditEntry(h, model, dialog.entryId);
    case "DeleteEntry":
      return renderDeleteEntry(h, workspace, dialog.entryId);
    case "CreateGroup":
      return CreateGroupDialog(h, {
        key: "create-group",
        props: { busy: h.isRunning(CreateGroup), error },
        onEmit: {
          Submitted: ({ name, baseCurrency }) =>
            GroupLedgerMessage.SubmittedCreateGroup({ name, baseCurrency }),
          Cancelled: () => closed,
        },
      });
    case "Invite": {
      const group = groupById(dialog.groupId);
      return (
        group !== undefined &&
        InviteMembersDialog(h, {
          key: group.groupId,
          props: {
            group,
            inviteCode: dialog.code,
            error,
            busy: h.isRunning(CreateGroupInvite) || h.isRunning(AddMemberByEmail),
          },
          onEmit: {
            RequestedInvite: ({ groupId }) => GroupLedgerMessage.RequestedCreateInvite({ groupId }),
            RequestedAddEmail: ({ groupId, email }) =>
              GroupLedgerMessage.RequestedAddMemberByEmail({ groupId, email }),
            Closed: () => closed,
          },
        })
      );
    }
    case "ManageGroup": {
      const group = groupById(dialog.groupId);
      return (
        group !== undefined &&
        GroupSettingsDialog(h, {
          key: `${group.groupId}:${group.name}`,
          props: {
            group,
            invites: dialog.invites,
            loadingInvites: h.isRunning(ListGroupInvites),
            busy:
              h.isRunning(RenameGroup) ||
              h.isRunning(RemoveGroupMember) ||
              h.isRunning(RevokeGroupInvite) ||
              h.isRunning(DeleteGroup),
            error,
          },
          onEmit: {
            RequestedRename: ({ groupId, name }) =>
              GroupLedgerMessage.SubmittedRenameGroup({ groupId, name }),
            RequestedRemoveMember: ({ groupId, userId }) =>
              GroupLedgerMessage.RequestedRemoveMember({ groupId, userId }),
            RequestedRevokeInvite: ({ groupId, code }) =>
              GroupLedgerMessage.RequestedRevokeInvite({ groupId, code }),
            RequestedDeleteGroup: ({ groupId }) =>
              GroupLedgerMessage.RequestedDeleteGroup({ groupId }),
            RequestedImportSplitwise: ({ groupId }) =>
              GroupLedgerMessage.OpenedImportSplitwiseModal({ groupId }),
            Closed: () => closed,
          },
        })
      );
    }
    case "SplitBank": {
      const item = workspace.bankInbox.find((b) => b.id === dialog.bankId);
      return (
        item !== undefined &&
        SplitBankDialog(h, {
          key: item.id,
          props: {
            item,
            groups: workspace.groups,
            defaultGroupId: model.lastUsedGroupId || activeGroup?.groupId || "",
          },
          onEmit: {
            Submitted: ({ bankId, groupId }) =>
              GroupLedgerMessage.PickedSplitBankGroup({ bankId, groupId }),
            Cancelled: () => closed,
          },
        })
      );
    }
    case "SplitBankExpense":
      return renderSplitBankExpense(h, model, dialog);
    case "SettleUp":
      return renderSettleUp(h, workspace, dialog);
    case "ScheduledSettlements": {
      const group = groupById(dialog.groupId);
      return (
        group !== undefined &&
        ScheduledSettlementsDialog(h, {
          key: group.groupId,
          props: {
            group,
            schedules: dialog.schedules,
            loading: h.isRunning(ListScheduledSettlements),
            busy:
              h.isRunning(CreateScheduledSettlement) ||
              h.isRunning(UpdateScheduledSettlement) ||
              h.isRunning(DeleteScheduledSettlement),
            online: model.online,
            error,
          },
          onEmit: {
            RequestedCreate: (payload) =>
              GroupLedgerMessage.SubmittedCreateScheduledSettlement(payload),
            RequestedUpdate: (payload) =>
              GroupLedgerMessage.SubmittedUpdateScheduledSettlement(payload),
            RequestedToggleStatus: ({ groupId, scheduleId, status }) =>
              GroupLedgerMessage.SubmittedUpdateScheduledSettlement({
                groupId,
                scheduleId,
                status,
              }),
            RequestedDelete: ({ groupId, scheduleId }) =>
              GroupLedgerMessage.RequestedDeleteScheduledSettlement({ groupId, scheduleId }),
            Closed: () => closed,
          },
        })
      );
    }
    case "ImportSplitwise":
      return renderImportSplitwiseDialog(h, groupById(dialog.groupId), dialog, error);
    case "DeleteAccount":
      return ConfirmDialog(h, {
        title: "Delete your account?",
        description:
          'Your profile and private bank inbox will be permanently deleted. Historical expenses you participated in will remain in shared groups under "Deleted user".',
        cancelLabel: "Cancel",
        confirmLabel: "Delete my account",
        confirmVariant: "danger",
        onCancel: closed,
        onConfirm: GroupLedgerMessage.ConfirmedDeleteAccount(),
      });
  }
};

const renderSignInView = (h: Html.H<GroupLedgerMsg>, model: GroupLedgerModel) =>
  SignInView(h, {
    key: "sign-in",
    props: {
      neonAuthEnabled: model.workspace.auth.neonAuthEnabled,
      pendingEmail: model.pendingSignInEmail,
      inviteCode: model.route._tag === "Join" ? model.route.params.code : null,
      busy: h.isRunning(SendEmailOtp) || h.isRunning(VerifyEmailOtp),
      error: model.error,
    },
    onEmit: {
      SubmittedEmail: ({ email }) => GroupLedgerMessage.RequestedSendEmailOtp({ email }),
      SubmittedOtp: ({ email, otp }) => GroupLedgerMessage.RequestedVerifyEmailOtp({ email, otp }),
      RequestedResend: ({ email }) => GroupLedgerMessage.RequestedSendEmailOtp({ email }),
      ChangedEmail: () => GroupLedgerMessage.ResetSignInEmail(),
    },
  });

const renderCompleteProfileView = (h: Html.H<GroupLedgerMsg>, model: GroupLedgerModel) =>
  CompleteProfileView(h, {
    key: `complete-profile:${model.workspace.currentUser.userId}`,
    props: {
      email: model.workspace.currentUser.email,
      busy: h.isRunning(UpdateDisplayName) || h.isRunning(SignOut),
      error: model.error,
    },
    onEmit: {
      Submitted: ({ displayName }) => GroupLedgerMessage.SubmittedDisplayName({ displayName }),
      RequestedSignOut: () => GroupLedgerMessage.ClickedSignOut(),
    },
  });

const renderWorkspaceShell = (h: Html.H<GroupLedgerMsg>, model: GroupLedgerModel) => {
  const activeGroup = activeGroupForRoute(model.workspace, model.route, model.lastUsedGroupId);
  const selectedEntry = findEntry(model.workspace, model.selectedEntryId);
  const inboxCount = model.workspace.bankInbox.length;
  const showRightRail = !isNonGroupRoute(model.route);
  const showGroupSummary =
    model.route._tag === "Home" || model.route._tag === "Group" || model.route._tag === "NotFound";

  return h.div
    .attrs({
      "data-workspace-shell": "",
      ...(model.workspaceLoaded
        ? { "aria-hidden": undefined, inert: undefined }
        : { "aria-hidden": "true", inert: "" }),
    })
    .class("min-h-screen bg-surface-canvas pb-20 lg:pb-0")
    .children(
      MobileTopBar(h, {
        route: model.route,
        totalPendingCount: model.workspace.totalPendingCount,
        online: model.online,
        hasError: model.error !== null || model.workspace.totalFailedCount > 0,
      }),

      h.div
        .class(
          "mx-auto max-w-[1160px] px-4 py-3 lg:grid lg:grid-cols-[204px_minmax(0,560px)_264px] lg:justify-center lg:gap-6 lg:px-8 lg:py-8",
        )
        .children(
          DesktopSidebar(h, {
            route: model.route,
            activeGroupId: activeGroup?.groupId,
            groups: model.workspace.groups,
            inboxCount,
            loading: !model.workspaceLoaded,
          }),

          model.workspaceLoaded
            ? renderMainColumn(h, model, activeGroup, {
                showRightRail,
                showGroupSummary,
                joiningInvite: h.isRunning(JoinGroupByInvite),
              })
            : LoadingMainColumn(h, {
                title: pageTitleFor(model.route, activeGroup),
                showRightRail,
              }),

          model.workspaceLoaded
            ? renderRightRail(h, model, activeGroup, selectedEntry, {
                showRightRail,
                syncing: h.isRunning(SyncAllGroups),
              })
            : LoadingRightRail(h, { showRightRail }),
        ),

      MobileTabBar(h, {
        route: model.route,
        activeGroupId: activeGroup?.groupId,
        inboxCount,
      }),

      model.workspaceLoaded &&
        (selectedEntry !== undefined || model.mobileBalancesOpen) &&
        MobileDetailSheet(h, {
          route: model.route,
          selectedEntry,
          activeGroup,
          groups: model.workspace.groups,
          totalPendingCount: model.workspace.totalPendingCount,
          receiptSlot:
            selectedEntry !== undefined
              ? renderEntryReceiptSlot(h, model, selectedEntry, activeGroup, "mobile")
              : undefined,
        }),

      model.workspaceLoaded && renderDialog(h, model, activeGroup),
    );
};

const documentTitleFor = (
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

const GroupLedgerDef = Html.component({
  name: "GroupLedger",
  props: Schema.Struct({
    route: AppRoute,
    initialTheme: Schema.optional(ThemePreference),
  }),
  model: GroupLedgerModel,
  message: GroupLedgerMessage,
});

export const GroupLedgerNoDeps = GroupLedgerDef.make({
  init: ($) =>
    $.set({
      route: $.props.route,
      theme: $.props.initialTheme ?? "system",
      online: true,
      visible: true,
      lastUsedGroupId: $.props.route._tag === "Group" ? $.props.route.params.groupId : "",
      mobileBalancesOpen: false,
      selectedEntryId: null,
      dialog: null,
      dayRate: null,
      receiptPreview: null,
      manualItemizerEntryId: null,
      workspace: emptyWorkspace,
      workspaceLoaded: false,
      pendingSignInEmail: null,
      error: null,
    }).run(LoadWorkspace.make()),
  head: ({ model }) => {
    const activeGroup = activeGroupForRoute(model.workspace, model.route, model.lastUsedGroupId);
    return [
      Head.title(documentTitleFor(model, activeGroup)),
      ...(model.theme === "system" ? [] : [HtmlHead.htmlData("data-theme", model.theme)]),
    ];
  },
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) =>
      GroupLedgerMessage.ChangedRoute({ route }),
    ),
    HtmlSubscription.onConnectivity((online) => GroupLedgerMessage.ChangedConnectivity({ online })),
    HtmlSubscription.onVisibility((visible) => GroupLedgerMessage.ChangedVisibility({ visible })),
    HtmlSubscription.onWindow("focus", () => GroupLedgerMessage.FocusedWindow()),
    ...(canBackgroundRefresh(model) && model.visible
      ? [
          Subscription.make(
            "workspace-poll",
            Stream.tick("30 seconds").pipe(
              Stream.drop(1),
              Stream.as(GroupLedgerMessage.PolledWorkspace()),
            ),
          ),
        ]
      : []),
    HtmlSubscription.shortcuts([
      { key: "n", message: GroupLedgerMessage.OpenedAddModal() },
      { key: "Escape", message: GroupLedgerMessage.PressedEscape(), whileTyping: true },
    ]),
  ],
  update: {
    ChangedRoute: ($, { route }) => {
      const evolved = $.evolve({
        route,
        lastUsedGroupId: route._tag === "Group" ? route.params.groupId : $.model.lastUsedGroupId,
        mobileBalancesOpen: false,
        selectedEntryId: null,
        receiptPreview: null,
        manualItemizerEntryId: null,
        error: null,
      });
      const next =
        canBackgroundRefresh($.model) && isDataRoute(route)
          ? evolved.run(RefreshWorkspace.make())
          : evolved;
      return $.model.error !== null ? next.send(ToastProvider, closeWorkspaceErrorToast) : next;
    },
    ChangedConnectivity: ($, { online }) => {
      const reconnected = !$.model.online && online;
      if (reconnected && !$.model.workspaceLoaded && $.model.error !== null) {
        const next = $.evolve({ online, error: null }).run(LoadWorkspace.make());
        return next.send(ToastProvider, closeWorkspaceErrorToast);
      }
      if (
        reconnected &&
        $.model.workspace.auth.mode !== "unauthenticated" &&
        $.model.workspace.totalPendingCount > 0
      ) {
        return $.evolve({ online, error: null }).run(SyncAllGroups.make());
      }
      return $.evolve({ online });
    },
    ChangedVisibility: ($, { visible }) => {
      const evolved = $.evolve({ visible });
      if (visible && $.model.online && !$.model.workspaceLoaded && $.model.error !== null) {
        return $.evolve({ visible, error: null })
          .run(LoadWorkspace.make())
          .send(ToastProvider, closeWorkspaceErrorToast);
      }
      if (visible && canBackgroundRefresh($.model)) {
        return evolved.run(SyncAllGroups.make());
      }
      return evolved;
    },
    SelectedTheme: ($, { theme }) =>
      $.evolve({ theme }).run(PersistTheme.make({ theme }).pipe(Command.asNoop)),
    SelectedEntry: ($, { entryId }) =>
      $.evolve({
        selectedEntryId: $.model.selectedEntryId === entryId ? null : entryId,
        receiptPreview: null,
        manualItemizerEntryId: null,
      }),
    ToggledMobileBalancesSheet: ($, { open }) => $.evolve({ mobileBalancesOpen: open }),
    OpenedAddModal: ($) => {
      if (
        // The "n" shortcut also fires while another dialog is open.
        $.model.dialog !== null ||
        !$.model.workspaceLoaded ||
        $.model.workspace.auth.mode === "unauthenticated" ||
        $.model.workspace.currentUser.needsDisplayName === true ||
        $.model.workspace.groups.length === 0 ||
        isNonGroupRoute($.model.route)
      ) {
        return $;
      }
      return $.evolve({ dialog: OpenDialog.AddExpense(), error: null });
    },
    ClosedDialog: ($) => $.evolve({ dialog: null, error: null }),
    SubmittedAddExpense: ($, payload) =>
      $.evolve({ dialog: null, error: null }).run(
        RecordOfflineExpense.make(payload),
        AppNavigation.Group.push({ params: { groupId: payload.groupId } }).pipe(Command.asNoop),
      ),
    RequestedDayRate: ($, { from, to, date }) => $.run(...dayRateCommands(from, to, date)),
    LoadedDayRate: ($, { dayRate }) => (dayRate === null ? $ : $.evolve({ dayRate })),
    OpenedEditModal: ($, { entryId }) => {
      const entry = findEntry($.model.workspace, entryId);
      return $.evolve({ dialog: OpenDialog.EditEntry({ entryId }), error: null }).run(
        ...(entry
          ? dayRateCommands(entry.currency, entry.baseCurrency, entry.isoDate.slice(0, 10))
          : []),
      );
    },
    SubmittedEditExpense: ($, payload) =>
      $.evolve({ dialog: null, error: null }).run(UpdateOfflineExpense.make(payload)),
    RequestedDeleteEntry: ($, { entryId }) =>
      $.evolve({ dialog: OpenDialog.DeleteEntry({ entryId }), error: null }),
    ConfirmedDeleteEntry: ($) => {
      const { dialog } = $.model;
      if (dialog?._tag !== "DeleteEntry") return $;
      const target = findEntry($.model.workspace, dialog.entryId);
      if (!target) return $.evolve({ dialog: null });
      return $.evolve({
        dialog: null,
        selectedEntryId: $.model.selectedEntryId === target.id ? null : $.model.selectedEntryId,
        error: null,
      }).run(
        target.kind === "settlement"
          ? DeleteOfflineSettlement.make({ groupId: target.groupId, settlementId: target.id })
          : DeleteOfflineExpense.make({ groupId: target.groupId, expenseId: target.id }),
      );
    },
    RequestedUploadReceipt: ($, { groupId, expenseId, file }) =>
      $.evolve({ error: null, receiptPreview: null }).run(
        UploadReceipt.make({ groupId, expenseId, file }),
      ),
    RequestedReparseReceipt: ($, { groupId, receiptId }) =>
      $.evolve({ error: null }).run(ReparseReceipt.make({ groupId, receiptId })),
    RequestedLoadReceiptPreview: ($, { groupId, receiptId }) =>
      $.evolve({ error: null }).run(LoadReceiptPreview.make({ groupId, receiptId })),
    LoadedReceiptPreview: ($, { preview }) => $.evolve({ receiptPreview: preview, error: null }),
    ClearedReceiptPreview: ($) => $.evolve({ receiptPreview: null }),
    OpenedManualItemizer: ($, { entryId }) => $.evolve({ manualItemizerEntryId: entryId }),
    SubmittedReceiptSplit: ($, payload) =>
      $.evolve({ manualItemizerEntryId: null, error: null }).run(ApplyReceiptSplit.make(payload)),
    OpenedCreateGroupModal: ($) => $.evolve({ dialog: OpenDialog.CreateGroup(), error: null }),
    SubmittedCreateGroup: ($, { name, baseCurrency }) =>
      $.evolve({ error: null }).run(CreateGroup.make({ name, baseCurrency })),
    CreatedGroupSucceeded: ($, { workspace, groupId }) => {
      const next = $.evolve({
        ...groupTransition(workspace, groupId),
        dialog: closeIf($.model.dialog, "CreateGroup"),
      }).run(pushGroupCommand(groupId));
      return $.model.error !== null ? next.send(ToastProvider, closeWorkspaceErrorToast) : next;
    },
    OpenedInviteModal: ($, { groupId }) =>
      $.evolve({ dialog: OpenDialog.Invite({ groupId, code: null }), error: null }),
    OpenedGroupSettingsModal: ($, { groupId }) =>
      $.evolve({ dialog: OpenDialog.ManageGroup({ groupId, invites: [] }), error: null }).run(
        ListGroupInvites.make({ groupId }),
      ),
    LoadedGroupInvites: ($, { groupId, invites }) => {
      const { dialog } = $.model;
      return dialog?._tag === "ManageGroup" && dialog.groupId === groupId
        ? $.evolve({ dialog: { ...dialog, invites } })
        : $;
    },
    SubmittedRenameGroup: ($, { groupId, name }) =>
      $.evolve({ error: null }).run(RenameGroup.make({ groupId, name })),
    RequestedRemoveMember: ($, { groupId, userId }) =>
      $.evolve({ error: null }).run(RemoveGroupMember.make({ groupId, userId })),
    RemovedMemberSucceeded: ($, { workspace, removedSelf, groupDeleted }) => {
      if (removedSelf || groupDeleted) {
        const nextGroupId = workspace.groups[0]?.groupId ?? "";
        const next = $.evolve({
          ...groupTransition(workspace, nextGroupId),
          dialog: closeIf($.model.dialog, "ManageGroup"),
          selectedEntryId:
            $.model.selectedEntryId &&
            workspace.groups.some((g) => g.entries.some((e) => e.id === $.model.selectedEntryId))
              ? $.model.selectedEntryId
              : null,
        }).run(
          nextGroupId
            ? pushGroupCommand(nextGroupId)
            : AppNavigation.All.push().pipe(Command.asNoop),
        );
        return $.model.error !== null ? next.send(ToastProvider, closeWorkspaceErrorToast) : next;
      }
      const next = $.evolve({ workspace, error: null });
      return $.model.error !== null ? next.send(ToastProvider, closeWorkspaceErrorToast) : next;
    },
    RequestedRevokeInvite: ($, { groupId, code }) =>
      $.evolve({ error: null }).run(RevokeGroupInvite.make({ groupId, code })),
    RevokedInviteSucceeded: ($, { groupId, code }) => {
      const { dialog } = $.model;
      if (dialog?._tag !== "ManageGroup" || dialog.groupId !== groupId) return $;
      const next = $.evolve({
        dialog: { ...dialog, invites: dialog.invites.filter((inv) => inv.code !== code) },
        error: null,
      });
      return $.model.error !== null ? next.send(ToastProvider, closeWorkspaceErrorToast) : next;
    },
    RequestedDeleteGroup: ($, { groupId }) =>
      $.evolve({ error: null }).run(DeleteGroup.make({ groupId })),
    DeletedGroupSucceeded: ($, { workspace }) => {
      const nextGroupId = workspace.groups[0]?.groupId ?? "";
      const next = $.evolve({
        ...groupTransition(workspace, nextGroupId),
        dialog: closeIf($.model.dialog, "ManageGroup"),
        selectedEntryId: null,
      }).run(
        nextGroupId ? pushGroupCommand(nextGroupId) : AppNavigation.All.push().pipe(Command.asNoop),
      );
      return $.model.error !== null ? next.send(ToastProvider, closeWorkspaceErrorToast) : next;
    },
    RequestedCreateInvite: ($, { groupId }) =>
      $.evolve({ error: null }).run(CreateGroupInvite.make({ groupId })),
    CreatedInviteSucceeded: ($, { invite }) => {
      const { dialog } = $.model;
      return $.evolve({
        dialog:
          dialog?._tag === "Invite" && dialog.groupId === invite.groupId
            ? { ...dialog, code: invite.code }
            : dialog,
        error: null,
      });
    },
    RequestedAddMemberByEmail: ($, { groupId, email }) =>
      $.evolve({ error: null }).run(AddMemberByEmail.make({ groupId, email })),
    RequestedJoinInvite: ($, { code }) =>
      $.evolve({ error: null }).run(JoinGroupByInvite.make({ code })),
    JoinedGroupSucceeded: ($, { workspace, groupId }) => {
      const next = $.evolve(groupTransition(workspace, groupId)).run(pushGroupCommand(groupId));
      return $.model.error !== null ? next.send(ToastProvider, closeWorkspaceErrorToast) : next;
    },
    SelectedDevUser: ($, { userId }) =>
      $.evolve(SESSION_RESET_STATE).run(SwitchDevUser.make({ userId })),
    ClickedSignIn: ($) => {
      if ($.model.workspace.auth.neonAuthEnabled) {
        return $.evolve(SESSION_RESET_STATE).run(SignOut.make());
      }
      return $;
    },
    RequestedSendEmailOtp: ($, { email }) =>
      $.evolve({ error: null }).run(SendEmailOtp.make({ email })),
    SentEmailOtpSucceeded: ($, { email }) => $.evolve({ pendingSignInEmail: email, error: null }),
    RequestedVerifyEmailOtp: ($, { email, otp }) =>
      $.evolve({ error: null }).run(VerifyEmailOtp.make({ email, otp })),
    ResetSignInEmail: ($) => $.evolve({ pendingSignInEmail: null, error: null }),
    SubmittedDisplayName: ($, { displayName }) =>
      $.evolve({ error: null }).run(UpdateDisplayName.make({ displayName })),
    ClickedExportAccount: ($) => $.evolve({ error: null }).run(ExportAccountData.make()),
    ExportedAccountSucceeded: ($) =>
      $.evolve({ error: null }).send(ToastProvider, {
        _tag: "RequestedAdd",
        toast: {
          id: "account-exported",
          title: "Account data exported",
          type: "success",
        },
      }),
    RequestedDeleteAccount: ($) => $.evolve({ dialog: OpenDialog.DeleteAccount(), error: null }),
    ConfirmedDeleteAccount: ($) =>
      $.evolve({ dialog: null, error: null }).run(DeleteAccount.make()),
    DeletedAccountSucceeded: ($, { workspace }) =>
      $.evolve({
        ...SESSION_RESET_STATE,
        workspace,
      })
        .run(AppNavigation.Home.push().pipe(Command.asNoop))
        .send(ToastProvider, {
          _tag: "RequestedAdd",
          toast: {
            id: "account-deleted",
            title: "Account deleted",
            type: "success",
          },
        }),
    ClickedSignOut: ($) => $.evolve(SESSION_RESET_STATE).run(SignOut.make()),
    RequestedSettleGroup: ($, { groupId, withUserId }) => {
      const group = $.model.workspace.groups.find((g) => g.groupId === groupId);
      if (!group || debtsToSettle(group, withUserId).length === 0) return $;
      return $.evolve({
        dialog: OpenDialog.SettleUp({ groupId, withUserId }),
        mobileBalancesOpen: false,
        error: null,
      });
    },
    SubmittedSettleUp: ($, { groupId, payments }) =>
      $.evolve({ dialog: null, error: null }).run(RecordSettlement.make({ groupId, payments })),
    SubmittedEditSettlement: ($, { groupId, settlementId, amountMinor }) => {
      const entry = findEntry($.model.workspace, settlementId);
      const closed = $.evolve({ dialog: null, error: null });
      return entry?.amountMinor === amountMinor
        ? closed
        : closed.run(UpdateOfflineSettlement.make({ groupId, settlementId, amountMinor }));
    },
    OpenedScheduledSettlementsModal: ($, { groupId }) =>
      $.evolve({
        dialog: OpenDialog.ScheduledSettlements({ groupId, schedules: [] }),
        mobileBalancesOpen: false,
        error: null,
      }).run(ListScheduledSettlements.make({ groupId })),
    LoadedScheduledSettlements: ($, { groupId, schedules }) => {
      const { dialog } = $.model;
      return dialog?._tag === "ScheduledSettlements" && dialog.groupId === groupId
        ? $.evolve({ dialog: { ...dialog, schedules } })
        : $;
    },
    SubmittedCreateScheduledSettlement: ($, payload) =>
      $.evolve({ error: null }).run(CreateScheduledSettlement.make(payload)),
    CreatedScheduledSettlementSucceeded: (
      $,
      { workspace, groupId, schedule, materializedCount },
    ) => {
      const { dialog } = $.model;
      const nextDialog =
        dialog?._tag === "ScheduledSettlements" && dialog.groupId === groupId
          ? { ...dialog, schedules: [schedule, ...dialog.schedules] }
          : dialog;
      const evolved = $.evolve({ workspace, dialog: nextDialog, error: null });
      const next =
        materializedCount > 0
          ? evolved.send(ToastProvider, {
              _tag: "RequestedAdd",
              toast: {
                id: `sched-created-${schedule.id}`,
                title: `Scheduled settlement saved · ${materializedCount} ${materializedCount === 1 ? "payment" : "payments"} recorded`,
                type: "success",
              },
            })
          : evolved;
      return $.model.error !== null ? next.send(ToastProvider, closeWorkspaceErrorToast) : next;
    },
    SubmittedUpdateScheduledSettlement: ($, payload) =>
      $.evolve({ error: null }).run(UpdateScheduledSettlement.make(payload)),
    UpdatedScheduledSettlementSucceeded: (
      $,
      { workspace, groupId, schedule, materializedCount },
    ) => {
      const { dialog } = $.model;
      const nextDialog =
        dialog?._tag === "ScheduledSettlements" && dialog.groupId === groupId
          ? {
              ...dialog,
              schedules: dialog.schedules.map((s) => (s.id === schedule.id ? schedule : s)),
            }
          : dialog;
      const evolved = $.evolve({ workspace, dialog: nextDialog, error: null });
      const next =
        materializedCount > 0
          ? evolved.send(ToastProvider, {
              _tag: "RequestedAdd",
              toast: {
                id: `sched-updated-${schedule.id}`,
                title: `Scheduled settlement updated · ${materializedCount} ${materializedCount === 1 ? "payment" : "payments"} recorded`,
                type: "success",
              },
            })
          : evolved;
      return $.model.error !== null ? next.send(ToastProvider, closeWorkspaceErrorToast) : next;
    },
    RequestedDeleteScheduledSettlement: ($, { groupId, scheduleId }) =>
      $.evolve({ error: null }).run(DeleteScheduledSettlement.make({ groupId, scheduleId })),
    DeletedScheduledSettlementSucceeded: ($, { workspace, groupId, scheduleId }) => {
      const { dialog } = $.model;
      const nextDialog =
        dialog?._tag === "ScheduledSettlements" && dialog.groupId === groupId
          ? {
              ...dialog,
              schedules: dialog.schedules.filter((s) => s.id !== scheduleId),
            }
          : dialog;
      const next = $.evolve({ workspace, dialog: nextDialog, error: null });
      return $.model.error !== null ? next.send(ToastProvider, closeWorkspaceErrorToast) : next;
    },
    OpenedImportSplitwiseModal: ($, { groupId }) =>
      $.evolve({
        dialog: OpenDialog.ImportSplitwise({ groupId, csv: null, preview: null }),
        error: null,
      }),
    RequestedPreviewSplitwise: ($, { groupId, file }) =>
      $.evolve({ error: null }).run(PreviewSplitwise.make({ groupId, file })),
    LoadedSplitwisePreview: ($, { groupId, csv, preview }) => {
      const { dialog } = $.model;
      return dialog?._tag === "ImportSplitwise" && dialog.groupId === groupId
        ? $.evolve({ dialog: { ...dialog, csv, preview } })
        : $;
    },
    SubmittedImportSplitwise: ($, { groupId, memberIds }) => {
      const { dialog } = $.model;
      if (dialog?._tag !== "ImportSplitwise" || dialog.csv === null) return $;
      return $.evolve({ error: null }).run(
        ImportSplitwise.make({ groupId, csv: dialog.csv, memberIds }),
      );
    },
    ImportedSplitwiseSucceeded: ($, { workspace, groupId, summary }) => {
      const parts = [
        `Imported ${summary.expenses} ${summary.expenses === 1 ? "expense" : "expenses"} and ${summary.settlements} ${summary.settlements === 1 ? "payment" : "payments"} from Splitwise`,
      ];
      if (summary.already_recorded > 0) parts.push(`${summary.already_recorded} already here`);
      const next = $.evolve({ workspace, dialog: null, error: null })
        .send(ToastProvider, {
          _tag: "RequestedAdd",
          toast: { id: "splitwise-import-result", title: parts.join(" · "), type: "success" },
        })
        .run(AppNavigation.Group.push({ params: { groupId } }).pipe(Command.asNoop));
      const synced = shouldAutoSync($.model, workspace) ? next.run(AutoSyncGroups.make()) : next;
      return $.model.error !== null ? synced.send(ToastProvider, closeWorkspaceErrorToast) : synced;
    },
    ClickedSplitBank: ($, { bankId }) => {
      const [only, ...others] = $.model.workspace.groups;
      if (only === undefined || others.length > 0) {
        return $.evolve({ dialog: OpenDialog.SplitBank({ bankId }), error: null });
      }
      return $.evolve({
        dialog: OpenDialog.SplitBankExpense({ bankId, groupId: only.groupId }),
        error: null,
      }).run(...bankRateCommands($.model.workspace, bankId, only.groupId));
    },
    PickedSplitBankGroup: ($, { bankId, groupId }) =>
      $.evolve({
        dialog: OpenDialog.SplitBankExpense({ bankId, groupId }),
        lastUsedGroupId: groupId,
        error: null,
      }).run(...bankRateCommands($.model.workspace, bankId, groupId)),
    ClickedDismissBank: ($, { bankId }) =>
      $.evolve({ error: null }).run(DismissBankTx.make({ bankId })),
    RequestedImportBankStatement: ($, { file }) =>
      $.evolve({ error: null }).run(ImportBankStatement.make({ file })),
    ImportedBankStatementSucceeded: (
      $,
      { workspace, bankName, importedCount, duplicateCount, skippedCount },
    ) => {
      const parts = [`${importedCount} imported from ${bankName}`];
      if (duplicateCount > 0) parts.push(`${duplicateCount} already in inbox`);
      if (skippedCount > 0) parts.push(`${skippedCount} credits/transfers skipped`);
      const next = $.evolve({ workspace, error: null }).send(ToastProvider, {
        _tag: "RequestedAdd",
        toast: {
          id: "bank-import-result",
          title: parts.join(" · "),
          type: "success",
        },
      });
      return $.model.error !== null ? next.send(ToastProvider, closeWorkspaceErrorToast) : next;
    },
    ClickedDismissFailedSync: ($, { groupId, eventId }) =>
      $.evolve({ error: null }).run(DismissFailedSync.make({ groupId, eventId })),
    ClickedSync: ($) => {
      if (!$.model.online) return $;
      const next = $.evolve({ error: null }).run(SyncAllGroups.make());
      return $.model.error !== null ? next.send(ToastProvider, closeWorkspaceErrorToast) : next;
    },
    FocusedWindow: ($) =>
      canBackgroundRefresh($.model) ? $.run(backgroundRefresh($.model.workspace)) : $,
    PolledWorkspace: ($) =>
      canBackgroundRefresh($.model) ? $.run(backgroundRefresh($.model.workspace)) : $,
    BackgroundRefreshFailed: ($) => $,
    RetriedWorkspaceLoad: ($) => {
      const next = $.evolve({ error: null }).run(LoadWorkspace.make());
      return $.model.error !== null ? next.send(ToastProvider, closeWorkspaceErrorToast) : next;
    },
    ReloadedPage: ($) => {
      if (typeof globalThis.window !== "undefined") {
        globalThis.window.location.reload();
      }
      return $;
    },
    PressedEscape: ($) => {
      if ($.model.selectedEntryId !== null || $.model.mobileBalancesOpen) {
        return $.evolve({ selectedEntryId: null, mobileBalancesOpen: false });
      }
      return $;
    },
    SucceededWorkspace: ($, { workspace }) => {
      const next = $.evolve(loadedWorkspace($.model, workspace));
      const shown =
        $.model.error !== null ? next.send(ToastProvider, closeWorkspaceErrorToast) : next;
      return shouldAutoSync($.model, workspace) ? shown.run(AutoSyncGroups.make()) : shown;
    },
    // Not chained into another sync: changes still pending wait for the next poll.
    AutoSynced: ($, { workspace }) => {
      const next = $.evolve(loadedWorkspace($.model, workspace));
      return $.model.error !== null ? next.send(ToastProvider, closeWorkspaceErrorToast) : next;
    },
    FailedWorkspace: ($, { reason }) =>
      $.evolve({ error: reason }).send(ToastProvider, {
        _tag: "RequestedAdd",
        toast: {
          id: WORKSPACE_ERROR_TOAST_ID,
          title: reason,
          type: "error",
          priority: "high",
        },
      }),
    SessionExpired: ($, { reason }) =>
      $.evolve({
        ...SESSION_RESET_STATE,
        workspace: {
          ...emptyWorkspace,
          auth: {
            ...$.model.workspace.auth,
            mode: "unauthenticated",
          },
        },
        error: reason,
      })
        .run(SignOut.make().pipe(Command.asNoop))
        .send(ToastProvider, {
          _tag: "RequestedAdd",
          toast: {
            id: WORKSPACE_ERROR_TOAST_ID,
            title: reason,
            type: "error",
            priority: "high",
          },
        }),
  },
  view: (h, model) => {
    const renderScreen = () => {
      if (model.workspaceLoaded && model.workspace.auth.mode === "unauthenticated") {
        return renderSignInView(h, model);
      }
      if (model.workspaceLoaded && model.workspace.currentUser.needsDisplayName === true) {
        return renderCompleteProfileView(h, model);
      }
      return renderWorkspaceShell(h, model);
    };

    return h.div.children(
      renderScreen(),
      LoadingFrostOverlay(h, {
        loaded: model.workspaceLoaded,
        error: model.error,
        onRetry: GroupLedgerMessage.RetriedWorkspaceLoad(),
        onReload: GroupLedgerMessage.ReloadedPage(),
      }),
    );
  },
});

const ShellMessage = UiSchema.TaggedEnum({
  Reloaded: {},
});

const renderCrashFallback = (h: Html.H<typeof ShellMessage.Type>, cause: Cause.Cause<unknown>) =>
  CenteredPage(h, {
    gap: "md",
    children: [
      Heading(h, { level: 1, children: "Something went wrong" }),
      Alert(h, {
        tone: "danger",
        message: Cause.pretty(cause),
      }),
      Button(h, {
        variant: "primary",
        fullWidth: true,
        onPress: ShellMessage.Reloaded(),
        children: "Reload page",
      }),
    ],
  });

const GroupLedgerShell = Html.component({
  name: "GroupLedgerShell",
  props: Schema.Struct({
    route: AppRoute,
    initialTheme: Schema.optional(ThemePreference),
  }),
  model: Schema.Null,
  message: ShellMessage,
}).make({
  init: () => null,
  update: {
    Reloaded: ($) => {
      if (typeof globalThis.window !== "undefined") {
        globalThis.window.location.reload();
      }
      return $.model;
    },
  },
  view: (h) =>
    ToastProvider(h, {
      props: { timeout: 6000 },
      view: (toastProvider) =>
        h.div.children(
          ToasterRelay(h, {}),
          GroupLedgerNoDeps(h, {
            key: "ledger",
            props: h.props,
            fallback: (failure) => renderCrashFallback(h, failure.cause),
          }),
          ToastViewport(h, { provider: toastProvider }),
        ),
    }),
});

export const GroupLedger = GroupLedgerShell.pipe(
  Component.provide(Layer.merge(LedgerCommandsLayer, Toaster.layer)),
);
