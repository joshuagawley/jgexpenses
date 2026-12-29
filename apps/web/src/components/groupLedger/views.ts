import { Html } from "@effect/ui/html";
import {
  GroupLedgerMessage,
  type GroupLedgerMsg,
  ImportBankStatement,
  JoinGroupByInvite,
  SendEmailOtp,
  SignOut,
  SyncAllGroups,
  UpdateDisplayName,
  VerifyEmailOtp,
} from "#/commands/WorkspaceCommands.ts";
import {
  DesktopSidebar,
  MobileAddExpenseFab,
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
  isPollPaused,
  pageTitleFor,
} from "#/components/groupLedger/model.ts";
import { JoinGroupView } from "#/components/JoinGroupView.ts";
import { LoadingMainColumn, LoadingRightRail } from "#/components/LoadingWorkspace.ts";
import { SignInView } from "#/components/SignInView.ts";
import { BankInboxList } from "#/design/BankInboxRow.ts";
import { ExpenseDetailCard } from "#/design/ExpenseDetailCard.ts";
import { ExpenseList } from "#/design/ExpenseRow.ts";
import { GroupBalanceCard, OverallBalancesCard } from "#/design/GroupBalanceCard.ts";
import { LedgerFilterBar, NoLedgerMatches } from "#/design/LedgerFilterBar.ts";
import { ReceiptItemAssignerFeature, SettingsViewFeature } from "#/features/appFeatures.ts";
import { messages } from "#/i18n/index.ts";
import { problemText } from "#/i18n/problem.ts";
import { AppRoute } from "#/routes.ts";
import { filterCurrencies, filterEntries, filterMembers, NO_FILTER } from "#/state/ledgerFilter.ts";
import type { GroupSnapshot, WorkspaceSnapshot } from "#/state/ledgerSelectors.ts";
import {
  allEntriesSorted,
  type FailedSyncItem,
  findEntry,
  type LedgerEntry,
} from "#/state/ledgerSelectors.ts";
import {
  Alert,
  Button,
  buttonClasses,
  Card,
  CardHeader,
  EmptyState,
  Heading,
  Inline,
  Stack,
  Text,
} from "#/ui/index.ts";

/** Where the skip link goes. */
export const MainContent = Html.ref("MainContent", "main");
/** Back button in the desktop detail rail, focused when a ledger row opens it. */
export const ExpenseDetailBack = Html.ref("ExpenseDetailBack", "button");
/** Per-row ledger buttons, keyed by entry id so closing the detail rail restores focus. */
export const ExpenseRowButton = Html.ref("ExpenseRowButton", "button");
/** Ledger search input, focused by the `/` keyboard shortcut. */
export const LedgerSearchInput = Html.ref("LedgerSearchInput", "input");

const renderMainHeaderActions = (
  h: Html.H<GroupLedgerMsg>,
  route: AppRoute,
  activeGroup: GroupSnapshot | undefined,
  showRightRail: boolean,
  showShortcuts: boolean,
) =>
  showRightRail &&
  activeGroup !== undefined &&
  Inline(h, {
    children: [
      route._tag !== "All" &&
        Button(h, {
          variant: "secondary",
          onPress: GroupLedgerMessage.OpenedInviteModal({
            groupId: activeGroup.groupId,
          }),
          children: messages.groups.invite,
        }),
      route._tag !== "All" &&
        Button(h, {
          variant: "secondary",
          onPress: GroupLedgerMessage.OpenedGroupSettingsModal({
            groupId: activeGroup.groupId,
          }),
          children: messages.groups.manage,
        }),
      Button(h, {
        variant: "primary",
        className: "max-lg:hidden",
        onPress: GroupLedgerMessage.OpenedAddModal(),
        children: showShortcuts
          ? [
              h.span.children(messages.ledger.add),
              h.kbd
                .attr("aria-hidden", "true")
                .class(
                  "ml-0.5 rounded border border-current/35 px-1 py-0.5 font-sans text-small leading-none font-medium",
                )
                .children("N"),
            ]
          : messages.ledger.add,
      }),
    ],
  });

const renderEmptyGroupsState = (h: Html.H<GroupLedgerMsg>) =>
  Stack(h, {
    gap: "md",
    align: "center",
    className: "p-6 text-center",
    children: [
      EmptyState(h, {
        className: "p-0",
        message: messages.groups.noneCreate,
        action: Inline(h, {
          gap: "sm",
          justify: "center",
          wrap: true,
          children: [
            Button(h, {
              variant: "primary",
              className: "px-4 py-2",
              onPress: GroupLedgerMessage.OpenedCreateGroupModal(),
              children: messages.groups.add,
            }),
            Button(h, {
              variant: "secondary",
              className: "px-4 py-2",
              onPress: GroupLedgerMessage.OpenedJoinByCodeModal(),
              children: messages.groups.joinWithCode,
            }),
          ],
        }),
      }),
      Text(h, {
        as: "p",
        variant: "small",
        tone: "secondary",
        className: "max-w-[42ch]",
        children: messages.groups.emptyOrientation,
      }),
    ],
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
        searchRef: LedgerSearchInput,
        members: filterMembers(groups),
        currencies: filterCurrencies(entries),
        shownCount: shown.length,
        totalCount: entries.length,
        onToggle: GroupLedgerMessage.ToggledLedgerFilters(),
        onChange: (filter) => GroupLedgerMessage.ChangedLedgerFilter({ filter }),
      }),
    entries.length > 0 && shown.length === 0
      ? NoLedgerMatches(h, {
          onClear: GroupLedgerMessage.ChangedLedgerFilter({ filter: NO_FILTER }),
        })
      : ExpenseList(h, {
          entries: shown,
          selectedEntryId: model.selectedEntryId,
          showGroupName: isAll,
          rowRef: ExpenseRowButton,
          onSelectEntry: (entry) => GroupLedgerMessage.SelectedEntry({ entryId: entry.id }),
          onAddExpense:
            model.workspace.groups.length > 0 && activeGroup !== undefined
              ? GroupLedgerMessage.OpenedAddModal()
              : undefined,
          addExpenseLabel: messages.ledger.addFirst,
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
      return SettingsViewFeature.render(h, {
        key: "settings",
        props: {},
        fallback: () => h.span.attr("hidden", ""),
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
    case "NotFound":
      return EmptyState(h, {
        className: "p-6 py-6",
        message: messages.pages.notFoundDescription,
        action: h.a
          .attr("href", AppRoute.Groups.href())
          .class(buttonClasses({ variant: "primary" }))
          .children(messages.pages.backToGroups),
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
        h.div.class("font-semibold").children(messages.sync.failedTitle(items.length)),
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
                  h.div
                    .class("text-small")
                    .children(
                      item.problem ? problemText(item.problem) : messages.errors.changeRefused,
                    ),
                ),
              Button(h, {
                variant: "secondary",
                size: "sm",
                onPress: GroupLedgerMessage.ClickedDismissFailedSync({
                  groupId: item.groupId,
                  eventId: item.eventId,
                }),
                children: messages.actions.dismiss,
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
      message: messages.sync.unreadableGroups(names.join(", ")),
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
    readonly isGroupsIndex: boolean;
    readonly joiningInvite: boolean;
  },
) => {
  const failedItems = failedItemsForRoute(model, activeGroup);
  const showFailedGroupName =
    model.route._tag === "All" ||
    opts.isGroupsIndex ||
    failedItems.some((item) => item.groupId !== activeGroup?.groupId);
  const showMobileGroupSummary = opts.showGroupSummary && activeGroup !== undefined;
  const showMobileOverallSummary = model.route._tag === "All" && model.workspace.groups.length > 0;
  const showMobileSummaryHeader =
    !model.wideScreen && (showMobileGroupSummary || showMobileOverallSummary);

  return h.main
    .ref(MainContent)
    .attr("tabindex", "-1")
    .class("flex flex-col gap-4 focus:outline-none")
    .children(
      showMobileSummaryHeader &&
        Inline(h, {
          justify: "between",
          align: "center",
          gap: "sm-md",
          wrap: true,
          className: "px-1 lg:hidden",
          children: [
            Heading(h, {
              level: 1,
              autoFocus: model.navigated,
              children: pageTitleFor(model.route, activeGroup, model.wideScreen),
            }),
            renderMainHeaderActions(
              h,
              model.route,
              activeGroup,
              opts.showRightRail,
              model.shortcuts,
            ),
          ],
        }),

      showMobileGroupSummary && MobileGroupSummaryCard(h, activeGroup),

      showMobileOverallSummary && MobileOverallSummaryCard(h, model.workspace.groups),

      model.route._tag !== "NotFound" && renderUnreadableGroupsBanner(h, model.workspace),

      renderFailedSyncBanner(h, failedItems, showFailedGroupName),

      opts.isGroupsIndex
        ? MobileGroupsIndex(h, model.workspace.groups, model.navigated)
        : Card(h, {
            as: "section",
            padding: "none",
            overflowHidden: true,
            children: [
              !showMobileSummaryHeader &&
                CardHeader(h, {
                  title: Heading(h, {
                    level: 1,
                    autoFocus: model.navigated,
                    children: pageTitleFor(model.route, activeGroup, model.wideScreen),
                  }),
                  action: renderMainHeaderActions(
                    h,
                    model.route,
                    activeGroup,
                    opts.showRightRail,
                    model.shortcuts,
                  ),
                }),
              renderRouteBody(h, model, activeGroup, opts.joiningInvite),
            ],
          }),
    );
};

const renderEntryReceiptSlot = (
  h: Html.H<GroupLedgerMsg>,
  entry: LedgerEntry,
  keyPrefix: "desktop" | "mobile",
) => {
  if (entry.kind !== "expense") return undefined;
  return ReceiptItemAssignerFeature.render(h, {
    key: `${keyPrefix}:${entry.id}:${entry.receipt?.receiptId ?? "none"}:${entry.receipt?.items.length ?? 0}`,
    props: {
      groupId: entry.groupId,
      entryId: entry.id,
      receiptId: entry.receipt?.receiptId,
    },
    fallback: () => h.span.attr("hidden", ""),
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
        headingLevel: 2,
        back: {
          label: messages.balances.title,
          onPress: GroupLedgerMessage.SelectedEntry({ entryId: null }),
          ref: ExpenseDetailBack,
        },
        onEdit: GroupLedgerMessage.OpenedEditModal({ entryId: selectedEntry.id }),
        onDelete: GroupLedgerMessage.RequestedDeleteEntry({ entryId: selectedEntry.id }),
        receiptSlot: renderEntryReceiptSlot(h, selectedEntry, "desktop"),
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
        onSyncNow: GroupLedgerMessage.ClickedSync(),
        syncing: opts.syncing,
        online: model.online,
      });
    }
  }

  return h.aside
    .attr("aria-label", messages.balances.andDetails)
    .class(
      "hidden flex-col gap-4 lg:sticky lg:top-8 lg:flex lg:max-h-[calc(100dvh-4rem)] lg:self-start lg:overflow-y-auto",
    )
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

const shellLayoutState = (model: GroupLedgerModel) => {
  const isGroupsIndex =
    model.route._tag === "Groups" || (!model.wideScreen && model.route._tag === "Home");
  const activeGroup = activeGroupForRoute(
    model.workspace,
    model.route,
    model.lastUsedGroupId,
    model.wideScreen,
  );
  const showRightRail = !isNonGroupRoute(model.route) && !isGroupsIndex;
  const showGroupSummary =
    model.route._tag === "Group" || (model.route._tag === "Home" && model.wideScreen);
  const showMobileFab =
    model.workspaceLoaded &&
    !model.wideScreen &&
    (model.route._tag === "Group" || model.route._tag === "All") &&
    model.workspace.groups.length > 0 &&
    activeGroup !== undefined;
  return { isGroupsIndex, activeGroup, showRightRail, showGroupSummary, showMobileFab };
};

export const renderWorkspaceShell = (h: Html.H<GroupLedgerMsg>, model: GroupLedgerModel) => {
  const { isGroupsIndex, activeGroup, showRightRail, showGroupSummary, showMobileFab } =
    shellLayoutState(model);
  const selectedEntry = findEntry(model.workspace, model.selectedEntryId);
  const inboxCount = model.workspace.bankInbox.length;

  return h.div
    .attrs({
      "data-workspace-shell": "",
      ...(model.workspaceLoaded
        ? { "aria-hidden": undefined, inert: undefined }
        : { "aria-hidden": "true", inert: "" }),
    })
    .class(
      "min-h-screen bg-surface-canvas pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] lg:pb-0",
      showMobileFab
        ? "pb-[calc(9.5rem+env(safe-area-inset-bottom))]"
        : "pb-[calc(5rem+env(safe-area-inset-bottom))]",
    )
    .children(
      Button(h, {
        variant: "primary",
        className:
          "sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-[max(0.5rem,env(safe-area-inset-left))] focus:z-50 focus:px-3.5 focus:py-2",
        onPress: GroupLedgerMessage.SkippedToContent(),
        children: messages.pages.skipToContent,
      }),

      MobileTopBar(h, {
        route: model.route,
        totalPendingCount: model.workspace.totalPendingCount,
        totalFailedCount: model.workspace.totalFailedCount,
        online: model.online,
        paused: isPollPaused(model),
        hasError: model.error !== null,
      }),

      h.div
        .class(
          "mx-auto max-w-[45rem] px-4 py-3 lg:grid lg:max-w-[72.5rem] lg:grid-cols-[12.75rem_minmax(0,35rem)_16.5rem] lg:justify-center lg:gap-6 lg:px-8 lg:py-8",
        )
        .children(
          DesktopSidebar(h, {
            route: model.route,
            activeGroupId: activeGroup?.groupId,
            groups: model.workspace.groups,
            inboxCount,
            online: model.online,
            paused: isPollPaused(model),
            totalPendingCount: model.workspace.totalPendingCount,
            loading: !model.workspaceLoaded,
          }),

          model.workspaceLoaded
            ? renderMainColumn(h, model, activeGroup, {
                showRightRail,
                showGroupSummary,
                isGroupsIndex,
                joiningInvite: h.isRunning(JoinGroupByInvite),
              })
            : LoadingMainColumn(h, {
                title: pageTitleFor(model.route, activeGroup, model.wideScreen),
                showRightRail,
              }),

          model.workspaceLoaded
            ? renderRightRail(h, model, activeGroup, selectedEntry, {
                showRightRail,
                syncing: h.isRunning(SyncAllGroups),
              })
            : LoadingRightRail(h, { showRightRail }),
        ),

      showMobileFab && MobileAddExpenseFab(h),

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
              ? renderEntryReceiptSlot(h, selectedEntry, "mobile")
              : undefined,
        }),

      model.workspaceLoaded && renderDialog(h, model, activeGroup),
    );
};
