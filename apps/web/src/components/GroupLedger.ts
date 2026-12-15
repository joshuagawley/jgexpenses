import { Command, Component, Head, Router } from "@effect/ui";
import { Html, HtmlHead, HtmlSubscription } from "@effect/ui/html";
import { Schema } from "effect";
import {
  DismissBankTx,
  GroupLedgerMessage,
  LedgerCommandsLayer,
  LoadWorkspace,
  PersistTheme,
  RecordOfflineExpense,
  RecordSettlement,
  readSavedTheme,
  SplitBankTx,
  SyncAllGroups,
  ThemePreference,
} from "../commands/WorkspaceCommands.ts";
import { BankInboxList } from "../design/BankInboxRow.ts";
import { ExpenseDetailCard } from "../design/ExpenseDetailCard.ts";
import { ExpenseList } from "../design/ExpenseRow.ts";
import { GroupBalanceCard, OverallBalancesCard } from "../design/GroupBalanceCard.ts";
import { AppNavigation, AppRoute } from "../routes.ts";
import { type GroupSnapshot, WorkspaceSnapshot } from "../services/ExpenseSync.ts";
import {
  allEntriesSorted,
  buildSettlementCommandArgs,
  emptyWorkspace,
  findEntry,
  findGroup,
} from "../state/ledgerSelectors.ts";
import { AddExpenseDialog } from "./AddExpenseDialog.ts";
import {
  DesktopSidebar,
  MobileDetailSheet,
  MobileGroupSummaryCard,
  MobileGroupsIndex,
  MobileOverallSummaryCard,
  MobileTabBar,
  MobileTopBar,
} from "./AppNavigation.ts";
import { SettingsView } from "./SettingsView.ts";
import { SettleWarningDialog } from "./SettleWarningDialog.ts";
import { SplitBankDialog } from "./SplitBankDialog.ts";

const activeGroupForRoute = (
  workspace: WorkspaceSnapshot,
  route: AppRoute,
  lastUsedGroupId: string,
): GroupSnapshot | undefined => {
  if (route._tag === "Group") return findGroup(workspace, route.params.groupId);
  return findGroup(workspace, lastUsedGroupId);
};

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
    default:
      return activeGroup?.name ?? "Expenses";
  }
};

const GroupLedgerDef = Html.component({
  name: "GroupLedger",
  props: Schema.Struct({ route: AppRoute }),
  model: Schema.Struct({
    route: AppRoute,
    theme: ThemePreference,
    online: Schema.Boolean,
    lastUsedGroupId: Schema.String,
    mobileBalancesOpen: Schema.Boolean,
    selectedEntryId: Schema.NullOr(Schema.String),
    addModalOpen: Schema.Boolean,
    splitBankId: Schema.NullOr(Schema.String),
    settleWarnGroupId: Schema.NullOr(Schema.String),
    workspace: WorkspaceSnapshot,
    error: Schema.NullOr(Schema.String),
  }),
  message: GroupLedgerMessage,
});

export const GroupLedgerNoDeps = GroupLedgerDef.make({
  init: ($) =>
    $.set({
      route: $.props.route,
      theme: readSavedTheme(),
      online: true,
      lastUsedGroupId: $.props.route._tag === "Group" ? $.props.route.params.groupId : "",
      mobileBalancesOpen: false,
      selectedEntryId: null,
      addModalOpen: false,
      splitBankId: null,
      settleWarnGroupId: null,
      workspace: emptyWorkspace,
      error: null,
    }).run(LoadWorkspace.make()),
  head: ({ model }) => {
    const activeGroup = activeGroupForRoute(model.workspace, model.route, model.lastUsedGroupId);
    const title = pageTitleFor(model.route, activeGroup);
    return [
      Head.title(`${title} · JGExpenses`),
      ...(model.theme === "system" ? [] : [HtmlHead.htmlData("data-theme", model.theme)]),
    ];
  },
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) =>
      GroupLedgerMessage.ChangedRoute({ route }),
    ),
    HtmlSubscription.onConnectivity((online) => GroupLedgerMessage.ChangedConnectivity({ online })),
    HtmlSubscription.shortcuts([
      { key: "n", message: GroupLedgerMessage.OpenedAddModal() },
      { key: "Escape", message: GroupLedgerMessage.PressedEscape(), whileTyping: true },
    ]),
  ],
  update: {
    ChangedRoute: ($, { route }) =>
      $.evolve({
        route,
        lastUsedGroupId: route._tag === "Group" ? route.params.groupId : $.model.lastUsedGroupId,
        mobileBalancesOpen: false,
        selectedEntryId: null,
        error: null,
      }),
    ChangedConnectivity: ($, { online }) => {
      const reconnected = !$.model.online && online;
      if (reconnected && $.model.workspace.totalPendingCount > 0) {
        return $.evolve({ online, error: null }).run(SyncAllGroups.make());
      }
      return $.evolve({ online });
    },
    SelectedTheme: ($, { theme }) =>
      $.evolve({ theme }).run(PersistTheme.make({ theme }).pipe(Command.asNoop)),
    SelectedEntry: ($, { entryId }) =>
      $.evolve({
        selectedEntryId: $.model.selectedEntryId === entryId ? null : entryId,
      }),
    ToggledMobileBalancesSheet: ($, { open }) => $.evolve({ mobileBalancesOpen: open }),
    OpenedAddModal: ($) => {
      if ($.model.route._tag === "Inbox" || $.model.route._tag === "Settings") return $;
      return $.evolve({ addModalOpen: true, error: null });
    },
    ClosedAddModal: ($) => $.evolve({ addModalOpen: false, error: null }),
    SubmittedAddExpense: ($, payload) =>
      $.evolve({ addModalOpen: false, error: null }).run(
        RecordOfflineExpense.make(payload),
        AppNavigation.Group.push({ params: { groupId: payload.groupId } }).pipe(Command.asNoop),
      ),
    RequestedSettleGroup: ($, { groupId }) => {
      const group = findGroup($.model.workspace, groupId);
      if (!group || group.yourNetMinor === 0) return $;
      if (group.pendingCount > 0) {
        return $.evolve({ settleWarnGroupId: group.groupId, mobileBalancesOpen: false });
      }
      const args = buildSettlementCommandArgs(group);
      if (!args) return $;
      return $.evolve({ mobileBalancesOpen: false, error: null }).run(RecordSettlement.make(args));
    },
    DismissedSettleWarning: ($) => $.evolve({ settleWarnGroupId: null }),
    ConfirmedSettleAnyway: ($) => {
      const targetId =
        $.model.settleWarnGroupId ??
        activeGroupForRoute($.model.workspace, $.model.route, $.model.lastUsedGroupId)?.groupId ??
        "";
      const group = findGroup($.model.workspace, targetId);
      const args = group ? buildSettlementCommandArgs(group) : null;
      if (!args) return $.evolve({ settleWarnGroupId: null });
      return $.evolve({ settleWarnGroupId: null, error: null }).run(RecordSettlement.make(args));
    },
    ClickedSplitBank: ($, { bankId }) => $.evolve({ splitBankId: bankId, error: null }),
    ClosedSplitModal: ($) => $.evolve({ splitBankId: null }),
    SubmittedSplitBank: ($, { bankId, groupId }) =>
      $.evolve({ splitBankId: null, lastUsedGroupId: groupId, error: null }).run(
        SplitBankTx.make({ bankId, groupId }),
        AppNavigation.Group.push({ params: { groupId } }).pipe(Command.asNoop),
      ),
    ClickedDismissBank: ($, { bankId }) =>
      $.evolve({ error: null }).run(DismissBankTx.make({ bankId })),
    ClickedSync: ($) => {
      if (!$.model.online) return $;
      return $.evolve({ error: null }).run(SyncAllGroups.make());
    },
    PressedEscape: ($) => {
      if ($.model.selectedEntryId !== null || $.model.mobileBalancesOpen) {
        return $.evolve({ selectedEntryId: null, mobileBalancesOpen: false });
      }
      return $;
    },
    SucceededWorkspace: ($, { workspace }) => {
      const firstId = workspace.groups[0]?.groupId ?? "";
      return $.evolve({
        workspace,
        lastUsedGroupId: $.model.lastUsedGroupId || firstId,
        error: null,
      });
    },
    FailedWorkspace: ($, { reason }) => $.evolve({ error: reason }),
  },
  view: (h, model) => {
    const activeGroup = activeGroupForRoute(model.workspace, model.route, model.lastUsedGroupId);
    const selectedEntry = findEntry(model.workspace, model.selectedEntryId);
    const inboxCount = model.workspace.bankInbox.length;
    const settleWarnGroup = model.settleWarnGroupId
      ? findGroup(model.workspace, model.settleWarnGroupId)
      : undefined;
    const splitBankItem = model.splitBankId
      ? model.workspace.bankInbox.find((b) => b.id === model.splitBankId)
      : undefined;
    const showRightRail = model.route._tag !== "Inbox" && model.route._tag !== "Settings";
    const showGroupSummary =
      model.route._tag === "Home" ||
      model.route._tag === "Group" ||
      model.route._tag === "NotFound";

    return h.div.class("min-h-screen bg-surface-canvas pb-20 lg:pb-0").children(
      MobileTopBar(h, {
        route: model.route,
        totalPendingCount: model.workspace.totalPendingCount,
        online: model.online,
        hasError: model.error !== null,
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
          }),

          h.main.class("space-y-4").children(
            model.error !== null &&
              h.div
                .attr("role", "alert")
                .class(
                  "rounded-lg border border-sync-error-border bg-sync-error-bg px-4 py-3 text-body text-sync-error",
                )
                .children(model.error),

            showGroupSummary && activeGroup !== undefined && MobileGroupSummaryCard(h, activeGroup),

            model.route._tag === "All" && MobileOverallSummaryCard(h, model.workspace.groups),

            model.route._tag === "Groups"
              ? MobileGroupsIndex(h, model.workspace.groups)
              : h.section
                  .class("overflow-hidden rounded-lg border border-surface-border bg-surface-card")
                  .children(
                    h.div
                      .class(
                        "flex items-center justify-between gap-3 border-b border-surface-border px-4 py-4 lg:px-6",
                      )
                      .children(
                        h.h1
                          .class("text-title font-bold tracking-tight text-text-primary")
                          .children(pageTitleFor(model.route, activeGroup)),
                        showRightRail &&
                          h.button
                            .attr("type", "button")
                            .class(
                              "hidden rounded-md bg-action-primary px-3.5 py-2 text-body font-semibold text-text-inverse transition-colors hover:bg-action-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring lg:inline-flex",
                            )
                            .on("click", GroupLedgerMessage.OpenedAddModal())
                            .children("+ Add expense"),
                      ),
                    model.route._tag === "Settings"
                      ? SettingsView(h, { theme: model.theme })
                      : model.route._tag === "Inbox"
                        ? BankInboxList(h, {
                            transactions: model.workspace.bankInbox,
                            onDismiss: (bankId) =>
                              GroupLedgerMessage.ClickedDismissBank({ bankId }),
                            onSplit: (bankId) => GroupLedgerMessage.ClickedSplitBank({ bankId }),
                          })
                        : ExpenseList(h, {
                            entries:
                              model.route._tag === "All"
                                ? allEntriesSorted(model.workspace)
                                : (activeGroup?.entries ?? []),
                            selectedEntryId: model.selectedEntryId,
                            showGroupName: model.route._tag === "All",
                            onSelectEntry: (entry) =>
                              GroupLedgerMessage.SelectedEntry({ entryId: entry.id }),
                          }),
                  ),
          ),

          h.aside
            .attr("aria-label", "Balances and details")
            .class("hidden flex-col gap-4 lg:sticky lg:top-8 lg:flex lg:self-start")
            .children(
              !showRightRail
                ? false
                : selectedEntry !== undefined
                  ? ExpenseDetailCard(h, {
                      entry: selectedEntry,
                      closeLabel: "Balances",
                      onClose: GroupLedgerMessage.SelectedEntry({ entryId: null }),
                    })
                  : model.route._tag === "All"
                    ? OverallBalancesCard(h, {
                        groups: model.workspace.groups,
                        totalPendingCount: model.workspace.totalPendingCount,
                        onSettleGroup: (groupId) =>
                          GroupLedgerMessage.RequestedSettleGroup({ groupId }),
                        onSyncNow: GroupLedgerMessage.ClickedSync(),
                        syncing: h.isRunning(SyncAllGroups),
                        online: model.online,
                      })
                    : activeGroup !== undefined &&
                      GroupBalanceCard(h, {
                        group: activeGroup,
                        onSettleUp: GroupLedgerMessage.RequestedSettleGroup({
                          groupId: activeGroup.groupId,
                        }),
                        onSyncNow: GroupLedgerMessage.ClickedSync(),
                        syncing: h.isRunning(SyncAllGroups),
                        online: model.online,
                      }),
            ),
        ),

      MobileTabBar(h, {
        route: model.route,
        activeGroupId: activeGroup?.groupId,
        inboxCount,
      }),

      (selectedEntry !== undefined || model.mobileBalancesOpen) &&
        MobileDetailSheet(h, {
          route: model.route,
          selectedEntry,
          activeGroup,
          groups: model.workspace.groups,
          totalPendingCount: model.workspace.totalPendingCount,
        }),

      model.addModalOpen &&
        activeGroup !== undefined &&
        AddExpenseDialog(h, {
          key: activeGroup.groupId,
          props: {
            group: activeGroup,
            defaultPayerId: model.workspace.currentUserId,
          },
          onEmit: {
            Submitted: (payload) => GroupLedgerMessage.SubmittedAddExpense(payload),
            Cancelled: () => GroupLedgerMessage.ClosedAddModal(),
          },
        }),

      splitBankItem !== undefined &&
        SplitBankDialog(h, {
          key: splitBankItem.id,
          props: {
            item: splitBankItem,
            groups: model.workspace.groups,
            defaultGroupId: model.lastUsedGroupId || activeGroup?.groupId || "",
          },
          onEmit: {
            Submitted: ({ bankId, groupId }) =>
              GroupLedgerMessage.SubmittedSplitBank({ bankId, groupId }),
            Cancelled: () => GroupLedgerMessage.ClosedSplitModal(),
          },
        }),

      settleWarnGroup !== undefined &&
        SettleWarningDialog(h, {
          key: settleWarnGroup.groupId,
          props: { group: settleWarnGroup },
          onEmit: {
            Confirmed: () => GroupLedgerMessage.ConfirmedSettleAnyway(),
            Dismissed: () => GroupLedgerMessage.DismissedSettleWarning(),
          },
        }),
    );
  },
});

export const GroupLedger = GroupLedgerNoDeps.pipe(Component.provide(LedgerCommandsLayer));
