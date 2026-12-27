import { Html } from "@effect/ui/html";
import {
  DeleteAccount,
  ExportAccountData,
  GroupLedgerMessage,
  type GroupLedgerMsg,
  ImportBankStatement,
  JoinGroupByInvite,
  LoadReceiptPreview,
  ReparseReceipt,
  SendEmailOtp,
  SignOut,
  SyncAllGroups,
  UpdateDisplayName,
  UploadReceipt,
  VerifyEmailOtp,
} from "#/commands/WorkspaceCommands.ts";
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
import { renderDialog } from "#/components/groupLedger/dialogs.ts";
import {
  activeGroupForRoute,
  failedItemsForRoute,
  type GroupLedgerModel,
  isNonGroupRoute,
  pageTitleFor,
} from "#/components/groupLedger/model.ts";
import { JoinGroupView } from "#/components/JoinGroupView.ts";
import { LoadingMainColumn, LoadingRightRail } from "#/components/LoadingWorkspace.ts";
import { ReceiptItemAssigner } from "#/components/ReceiptItemAssigner.ts";
import { SettingsView } from "#/components/SettingsView.ts";
import { SignInView } from "#/components/SignInView.ts";
import { BankInboxList } from "#/design/BankInboxRow.ts";
import { ExpenseDetailCard } from "#/design/ExpenseDetailCard.ts";
import { ExpenseList } from "#/design/ExpenseRow.ts";
import { GroupBalanceCard, OverallBalancesCard } from "#/design/GroupBalanceCard.ts";
import { LedgerFilterBar, NoLedgerMatches } from "#/design/LedgerFilterBar.ts";
import type { AppRoute } from "#/routes.ts";
import { filterCurrencies, filterEntries, filterMembers } from "#/state/ledgerFilter.ts";
import type { GroupSnapshot, WorkspaceSnapshot } from "#/state/ledgerSelectors.ts";
import {
  allEntriesSorted,
  type FailedSyncItem,
  findEntry,
  findGroup,
  type LedgerEntry,
} from "#/state/ledgerSelectors.ts";
import { Alert, Button, Card, CardHeader, EmptyState, Heading, Inline, Stack } from "#/ui/index.ts";

/** Where the skip link goes. */
export const MainContent = Html.ref("MainContent", "main");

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
        className: "max-lg:hidden",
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

const renderLedger = (
  h: Html.H<GroupLedgerMsg>,
  model: GroupLedgerModel,
  activeGroup: GroupSnapshot | undefined,
) => {
  const isAll = model.route._tag === "All";
  const activeGroups = activeGroup === undefined ? [] : [activeGroup];
  const groups = isAll ? model.workspace.groups : activeGroups;
  const entries = isAll ? allEntriesSorted(model.workspace) : (activeGroup?.entries ?? []);
  const shown = filterEntries(entries, model.ledgerFilter);
  return h.div.children(
    entries.length > 0 &&
      LedgerFilterBar(h, {
        filter: model.ledgerFilter,
        open: model.ledgerFiltersOpen,
        members: filterMembers(groups),
        currencies: filterCurrencies(entries),
        shownCount: shown.length,
        totalCount: entries.length,
        onToggle: GroupLedgerMessage.ToggledLedgerFilters(),
        onChange: (filter) => GroupLedgerMessage.ChangedLedgerFilter({ filter }),
      }),
    entries.length > 0 && shown.length === 0
      ? NoLedgerMatches(h)
      : ExpenseList(h, {
          entries: shown,
          selectedEntryId: model.selectedEntryId,
          showGroupName: isAll,
          onSelectEntry: (entry) => GroupLedgerMessage.SelectedEntry({ entryId: entry.id }),
        }),
  );
};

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
        shortcuts: model.shortcuts,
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
      return renderLedger(h, model, activeGroup);
  }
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
                  h.div.class("text-small").children(item.reason),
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
  h.main
    .ref(MainContent)
    .attr("tabindex", "-1")
    .class("flex flex-col gap-4 focus:outline-none")
    .children(
      opts.showGroupSummary && activeGroup !== undefined && MobileGroupSummaryCard(h, activeGroup),

      model.route._tag === "All" && MobileOverallSummaryCard(h, model.workspace.groups),

      renderUnreadableGroupsBanner(h, model.workspace),

      renderFailedSyncBanner(
        h,
        failedItemsForRoute(model, activeGroup),
        model.route._tag === "All",
      ),

      model.route._tag === "Groups"
        ? MobileGroupsIndex(h, model.workspace.groups, model.navigated)
        : Card(h, {
            as: "section",
            padding: "none",
            overflowHidden: true,
            children: [
              CardHeader(h, {
                title: Heading(h, {
                  level: 1,
                  autoFocus: model.navigated,
                  children: pageTitleFor(model.route, activeGroup),
                }),
                action: renderMainHeaderActions(h, model.route, activeGroup, opts.showRightRail),
              }),
              renderRouteBody(h, model, activeGroup, opts.joiningInvite),
            ],
          }),
    );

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
        back: { label: "Balances", onPress: GroupLedgerMessage.SelectedEntry({ entryId: null }) },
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
        onScheduled: GroupLedgerMessage.OpenedScheduledModal({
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

export const renderSignInView = (h: Html.H<GroupLedgerMsg>, model: GroupLedgerModel) =>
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
      SubmittedEmail: GroupLedgerMessage.RequestedSendEmailOtp,
      SubmittedOtp: GroupLedgerMessage.RequestedVerifyEmailOtp,
      RequestedResend: GroupLedgerMessage.RequestedSendEmailOtp,
      ChangedEmail: () => GroupLedgerMessage.ResetSignInEmail(),
    },
  });

export const renderCompleteProfileView = (h: Html.H<GroupLedgerMsg>, model: GroupLedgerModel) =>
  CompleteProfileView(h, {
    key: `complete-profile:${model.workspace.currentUser.userId}`,
    props: {
      email: model.workspace.currentUser.email,
      busy: h.isRunning(UpdateDisplayName) || h.isRunning(SignOut),
      error: model.error,
    },
    onEmit: {
      Submitted: GroupLedgerMessage.SubmittedDisplayName,
      RequestedSignOut: () => GroupLedgerMessage.ClickedSignOut(),
    },
  });

export const renderWorkspaceShell = (h: Html.H<GroupLedgerMsg>, model: GroupLedgerModel) => {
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
    .class(
      "min-h-screen bg-surface-canvas pr-[env(safe-area-inset-right)] pb-[calc(5rem+env(safe-area-inset-bottom))] pl-[env(safe-area-inset-left)] lg:pb-0",
    )
    .children(
      Button(h, {
        variant: "primary",
        className:
          "sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-[max(0.5rem,env(safe-area-inset-left))] focus:z-50 focus:px-3.5 focus:py-2",
        onPress: GroupLedgerMessage.SkippedToContent(),
        children: "Skip to content",
      }),

      MobileTopBar(h, {
        route: model.route,
        totalPendingCount: model.workspace.totalPendingCount,
        totalFailedCount: model.workspace.totalFailedCount,
        online: model.online,
        hasError: model.error !== null,
      }),

      h.div
        .class(
          "mx-auto max-w-[72.5rem] px-4 py-3 lg:grid lg:grid-cols-[12.75rem_minmax(0,35rem)_16.5rem] lg:justify-center lg:gap-6 lg:px-8 lg:py-8",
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

      // On a wide screen the right rail shows this, and an open sheet would block the page.
      model.workspaceLoaded &&
        !model.wideScreen &&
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
