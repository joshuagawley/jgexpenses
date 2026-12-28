import type { Html } from "@effect/ui/html";
import {
  GroupLedgerMessage,
  type GroupLedgerMsg,
  SyncAllGroups,
} from "#/commands/WorkspaceCommands.ts";
import { LoadingSidebarGroups } from "#/components/LoadingWorkspace.ts";
import { ExpenseDetailCard } from "#/design/ExpenseDetailCard.ts";
import {
  balancePresentation,
  computeOverallBalances,
  formatTotals,
  GroupBalanceCard,
  HeroBalance,
  ledgerEdgeRuleClass,
  OverallBalancesCard,
} from "#/design/GroupBalanceCard.ts";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  GroupsIcon,
  InboxTrayIcon,
  ListIcon,
  SettingsIcon,
} from "#/design/Icons.ts";
import { formatMinor } from "#/design/MoneyText.ts";
import { SyncStatusPill } from "#/design/SyncStatusPill.ts";
import { messages } from "#/i18n/index.ts";
import { AppRoute } from "#/routes.ts";
import {
  activeScheduleCount,
  type GroupSnapshot,
  type LedgerEntry,
} from "#/state/ledgerSelectors.ts";
import {
  Badge,
  BottomSheet,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Heading,
  IconButton,
  Inline,
  NavList,
  Stat,
  StatusDot,
  TabBar,
  Text,
  type UiChildren,
} from "#/ui/index.ts";

export interface DesktopSidebarProps {
  readonly route: AppRoute;
  readonly activeGroupId: string | undefined;
  readonly groups: readonly GroupSnapshot[];
  readonly inboxCount: number;
  readonly online?: boolean | undefined;
  readonly totalPendingCount?: number | undefined;
  readonly loading?: boolean | undefined;
}

const renderSidebarGroups = (
  h: Html.H<GroupLedgerMsg>,
  props: DesktopSidebarProps,
  isGroupView: boolean,
) => {
  if (props.loading) {
    return LoadingSidebarGroups(h);
  }
  if (props.groups.length === 0) {
    return Text(h, {
      as: "div",
      variant: "small",
      tone: "secondary",
      className: "px-2.5 py-2",
      children: messages.groups.none,
    });
  }
  return NavList(h, {
    key: "sidebar-groups",
    ariaLabel: messages.pages.groups,
    items: props.groups.map((grp) => {
      const isActive = isGroupView && props.activeGroupId === grp.groupId;
      const hasFailed = grp.failedItems.length > 0;
      const hasPending = grp.pendingCount > 0;
      let dotClass = isActive ? "bg-action-primary" : "bg-surface-border";
      if (hasFailed) {
        dotClass = "bg-sync-error";
      } else if (hasPending) {
        dotClass = "bg-sync-pending";
      }
      const statusParts: string[] = [];
      if (hasFailed) statusParts.push(messages.sync.failed(grp.failedItems.length));
      if (hasPending) statusParts.push(messages.sync.unsynced(grp.pendingCount));
      const statusNote = statusParts.join(", ");
      return {
        key: grp.groupId,
        href: AppRoute.Group.href({ params: { groupId: grp.groupId } }),
        label: grp.name,
        active: isActive,
        leading: h.span
          .class("grid h-4 w-4 shrink-0 place-items-center")
          .children(
            h.span.class("h-2 w-2 rounded-full", dotClass),
            statusNote.length > 0 && h.span.class("sr-only").children(statusNote),
          ),
      };
    }),
  });
};

export const DesktopSidebar = (h: Html.H<GroupLedgerMsg>, props: DesktopSidebarProps) => {
  const isGroupView =
    props.route._tag === "Home" || props.route._tag === "Group" || props.route._tag === "Groups";

  return h.aside
    .attr("aria-label", messages.pages.primaryNavigation)
    .class("hidden flex-col lg:sticky lg:top-8 lg:flex lg:h-[calc(100dvh-4rem)] lg:self-start")
    .children(
      Text(h, {
        as: "div",
        weight: "bold",
        className: "px-2.5 pt-1 pb-6 tracking-tight",
        children: "JGExpenses",
      }),
      NavList(h, {
        key: "sidebar-primary",
        ariaLabel: messages.pages.mainViews,
        items: [
          {
            href: AppRoute.All.href(),
            label: messages.pages.allExpenses,
            active: props.route._tag === "All",
            leading: ListIcon(h, 16),
          },
          {
            href: AppRoute.Inbox.href(),
            label: messages.pages.bankInbox,
            active: props.route._tag === "Inbox",
            leading: InboxTrayIcon(h, 16, "text-bank-private-accent"),
            badge:
              props.inboxCount > 0
                ? Badge(h, {
                    tone: "info",
                    tabular: true,
                    children: String(props.inboxCount),
                  })
                : undefined,
          },
        ],
      }),
      Inline(h, {
        justify: "between",
        className: "px-2.5 pt-6 pb-2 text-small font-semibold text-text-secondary",
        children: [
          h.span.children(messages.pages.groups),
          Button(h, {
            variant: "link",
            size: "sm",
            className: "rounded-sm px-1.5 py-0.5 hover:bg-surface-subtle hover:no-underline",
            onPress: GroupLedgerMessage.OpenedCreateGroupModal(),
            children: messages.groups.addShort,
          }),
        ],
      }),
      renderSidebarGroups(h, props, isGroupView),
      h.div.class("mt-auto flex flex-col gap-2 pt-6").children(
        props.online === false &&
          h.div
            .attr("role", "status")
            .class("px-2.5")
            .children(
              StatusDot(h, {
                tone: "warning",
                label:
                  (props.totalPendingCount ?? 0) > 0
                    ? messages.sync.offlineUnsynced(props.totalPendingCount ?? 0)
                    : messages.sync.offline,
              }),
            ),
        NavList(h, {
          key: "sidebar-settings",
          ariaLabel: messages.pages.accountAndSettings,
          items: [
            {
              href: AppRoute.Settings.href(),
              label: messages.pages.settings,
              active: props.route._tag === "Settings",
              leading: SettingsIcon(h, 16),
            },
          ],
        }),
      ),
    );
};

export interface MobileTopBarProps {
  readonly route: AppRoute;
  readonly totalPendingCount: number;
  readonly totalFailedCount: number;
  readonly online: boolean;
  readonly hasError: boolean;
}

export const MobileTopBar = (h: Html.H<GroupLedgerMsg>, props: MobileTopBarProps) => {
  const showLedgerActions =
    props.route._tag !== "Inbox" && props.route._tag !== "Settings" && props.route._tag !== "Join";
  const inGroupDetail = props.route._tag === "Home" || props.route._tag === "Group";

  if (!inGroupDetail && !showLedgerActions) return false;

  return h.header
    .class(
      "sticky top-0 z-20 flex min-h-[52px] items-center bg-surface-canvas px-4 pt-2 lg:hidden",
      inGroupDetail ? "justify-between" : "justify-end",
    )
    .children(
      inGroupDetail &&
        h.a
          .attr("href", AppRoute.Groups.href())
          .class(
            "inline-flex min-h-[44px] min-w-[44px] items-center gap-1 pr-2 text-body font-medium text-text-link",
          )
          .children(ChevronLeftIcon(h, 16), h.span.children(messages.pages.groups)),
      Inline(h, {
        children: [
          showLedgerActions &&
            SyncStatusPill(h, {
              pendingCount: props.totalPendingCount,
              failedCount: props.totalFailedCount,
              syncing: h.isRunning(SyncAllGroups),
              online: props.online,
              hasError: props.hasError,
              onClick: GroupLedgerMessage.ClickedSync(),
            }),
          showLedgerActions &&
            IconButton(h, {
              ariaLabel: messages.expenseForm.addTitle,
              variant: "primary",
              onPress: GroupLedgerMessage.OpenedAddModal(),
              children: "+",
            }),
        ],
      }),
    );
};

export interface MobileTabBarProps {
  readonly route: AppRoute;
  readonly activeGroupId: string | undefined;
  readonly inboxCount: number;
}

export const MobileTabBar = (h: Html.H<GroupLedgerMsg>, props: MobileTabBarProps) => {
  const isGroupsTab =
    props.route._tag === "Home" || props.route._tag === "Groups" || props.route._tag === "Group";
  const groupsHref =
    props.route._tag !== "Group" && props.route._tag !== "Home" && props.activeGroupId
      ? AppRoute.Group.href({ params: { groupId: props.activeGroupId } })
      : AppRoute.Groups.href();

  return TabBar(h, {
    key: "mobile-tabs",
    ariaLabel: messages.pages.mobileNavigation,
    items: [
      {
        href: groupsHref,
        label: messages.pages.groups,
        active: isGroupsTab,
        icon: GroupsIcon(h, 18),
      },
      {
        href: AppRoute.All.href(),
        label: messages.pages.activity,
        active: props.route._tag === "All",
        icon: ListIcon(h, 18),
      },
      {
        href: AppRoute.Inbox.href(),
        label: messages.pages.inbox,
        active: props.route._tag === "Inbox",
        icon: InboxTrayIcon(h, 18),
        badge:
          props.inboxCount > 0
            ? Badge(h, {
                tone: "info",
                size: "xs",
                tabular: true,
                className: "absolute top-1.5 right-4",
                children: String(props.inboxCount),
              })
            : undefined,
      },
      {
        href: AppRoute.Settings.href(),
        label: messages.pages.settings,
        active: props.route._tag === "Settings",
        icon: SettingsIcon(h, 18),
      },
    ],
  });
};

export const MobileGroupSummaryCard = (h: Html.H<GroupLedgerMsg>, group: GroupSnapshot) => {
  return Card(h, {
    padding: "none",
    overflowHidden: true,
    className: `lg:hidden ${ledgerEdgeRuleClass(group.yourNetMinor)}`,
    children: [
      Inline(h, {
        justify: "between",
        gap: "sm-md",
        wrap: true,
        className: "p-4",
        children: [
          h.div.children(
            HeroBalance(h, group.yourNetMinor, group.baseCurrency),
            group.pendingCount > 0 &&
              StatusDot(h, {
                tone: "warning",
                label: messages.sync.includesUnsynced(group.pendingCount),
                className: "mt-1.5",
              }),
          ),
          Button(h, {
            variant: "secondary",
            touchTarget: "always",
            disabled: group.yourNetMinor === 0,
            className: "shrink-0 px-3.5",
            onPress: GroupLedgerMessage.RequestedSettleGroup({
              groupId: group.groupId,
              withUserId: null,
            }),
            children: messages.settleUp.title,
          }),
        ],
      }),
      h.button
        .attr("type", "button")
        .class(
          "flex min-h-[44px] w-full items-center justify-between border-t border-surface-hairline px-4 text-small font-semibold text-text-link hover:bg-surface-canvas",
        )
        .on("click", GroupLedgerMessage.ToggledMobileBalancesSheet({ open: true }))
        .children(
          h.span.children(messages.balances.group),
          h.span
            .class("inline-flex items-center gap-0.5")
            .children(h.span.children(messages.balances.viewAll), ChevronRightIcon(h, 14)),
        ),
      h.button
        .attr("type", "button")
        .class(
          "flex min-h-[44px] w-full items-center justify-between border-t border-surface-hairline px-4 text-small font-medium text-text-secondary hover:bg-surface-canvas hover:text-text-primary",
        )
        .on("click", GroupLedgerMessage.OpenedScheduledModal({ groupId: group.groupId }))
        .children(
          h.span.children(messages.balances.scheduled),
          h.span
            .class("inline-flex items-center gap-0.5 tabular-nums text-text-link")
            .children(
              h.span.children(
                activeScheduleCount(group) > 0
                  ? messages.balances.activeSchedules(activeScheduleCount(group))
                  : messages.balances.setUpSchedule,
              ),
              ChevronRightIcon(h, 14),
            ),
        ),
    ],
  });
};

export const MobileOverallSummaryCard = (
  h: Html.H<GroupLedgerMsg>,
  groups: readonly GroupSnapshot[],
) => {
  const { people, totals } = computeOverallBalances(groups);
  const fallbackCurrency = groups[0]?.baseCurrency;
  const owedZero = totals.every((t) => t.owedToYouMinor === 0);
  const oweZero = totals.every((t) => t.youOweMinor === 0);
  return Card(h, {
    padding: "none",
    overflowHidden: true,
    className: "lg:hidden",
    children: [
      people.length === 0
        ? h.div.class("p-4").children(
            Text(h, {
              as: "div",
              variant: "title",
              weight: "bold",
              children: messages.balances.allSettledUp,
            }),
          )
        : Inline(h, {
            align: "start",
            justify: "between",
            gap: "sm-md",
            className: "p-4",
            children: [
              Stat(h, {
                label: messages.balances.youAreOwed,
                value: formatTotals(totals, "owedToYouMinor", fallbackCurrency),
                size: "lg",
                tone: owedZero ? "secondary" : "credit",
              }),
              Stat(h, {
                label: messages.balances.youOwe,
                value: formatTotals(totals, "youOweMinor", fallbackCurrency),
                size: "lg",
                tone: oweZero ? "secondary" : "debt",
                align: "right",
              }),
            ],
          }),
      h.button
        .attr("type", "button")
        .class(
          "flex min-h-[44px] w-full items-center justify-between border-t border-surface-hairline px-4 text-small font-semibold text-text-link hover:bg-surface-canvas",
        )
        .on("click", GroupLedgerMessage.ToggledMobileBalancesSheet({ open: true }))
        .children(
          h.span.children(messages.balances.byPerson),
          h.span
            .class("inline-flex items-center gap-0.5")
            .children(h.span.children(messages.balances.viewAll), ChevronRightIcon(h, 14)),
        ),
    ],
  });
};

const renderMobileGroupRow = (h: Html.H<GroupLedgerMsg>, grp: GroupSnapshot) => {
  const { tone, shortLabel: label } = balancePresentation(grp.yourNetMinor, "you");
  return h.a
    .attr("href", AppRoute.Group.href({ params: { groupId: grp.groupId } }))
    .class(
      "flex min-h-[68px] w-full items-center justify-between border-b border-surface-hairline px-4 py-3 text-left last:border-b-0 hover:bg-surface-canvas",
    )
    .children(
      h.div.children(
        Text(h, { as: "div", weight: "semibold", children: grp.name }),
        Text(h, {
          as: "div",
          variant: "small",
          tone: "secondary",
          children: messages.counts.people(grp.members.length),
        }),
      ),
      h.div.class("text-right tabular-nums").children(
        Text(h, { as: "div", variant: "small", weight: "medium", tone, children: label }),
        grp.yourNetMinor !== 0 &&
          Text(h, {
            as: "div",
            weight: "semibold",
            tone,
            children: formatMinor(grp.yourNetMinor, grp.baseCurrency),
          }),
      ),
    );
};

export const MobileGroupsIndex = (
  h: Html.H<GroupLedgerMsg>,
  groups: readonly GroupSnapshot[],
  navigated: boolean,
) =>
  Card(h, {
    as: "section",
    padding: "none",
    overflowHidden: true,
    children: [
      CardHeader(h, {
        compact: true,
        title: Heading(h, { level: 1, autoFocus: navigated, children: messages.pages.groups }),
        action: Button(h, {
          variant: "primary",
          size: "sm",
          className: "min-h-[36px] px-3",
          onPress: GroupLedgerMessage.OpenedCreateGroupModal(),
          children: messages.groups.add,
        }),
      }),
      ...(groups.length === 0
        ? [
            EmptyState(h, {
              compact: true,
              message: messages.groups.noneCreateOrJoin,
            }),
          ]
        : groups.map((grp) => renderMobileGroupRow(h, grp))),
    ],
  });

export interface MobileDetailSheetProps<R = never> {
  readonly route: AppRoute;
  readonly selectedEntry: LedgerEntry | undefined;
  readonly activeGroup: GroupSnapshot | undefined;
  readonly groups: readonly GroupSnapshot[];
  readonly totalPendingCount: number;
  readonly receiptSlot?: UiChildren<GroupLedgerMsg, R> | undefined;
}

const renderMobileDetailContent = <R = never>(
  h: Html.H<GroupLedgerMsg>,
  props: MobileDetailSheetProps<R>,
) => {
  if (props.selectedEntry !== undefined) {
    return ExpenseDetailCard(h, {
      entry: props.selectedEntry,
      onEdit: GroupLedgerMessage.OpenedEditModal({ entryId: props.selectedEntry.id }),
      onDelete: GroupLedgerMessage.RequestedDeleteEntry({ entryId: props.selectedEntry.id }),
      receiptSlot: props.receiptSlot,
    });
  }
  if (props.route._tag === "All") {
    return OverallBalancesCard(h, {
      groups: props.groups,
      totalPendingCount: props.totalPendingCount,
      onSettlePerson: ({ groupId, userId }) =>
        GroupLedgerMessage.RequestedSettleGroup({ groupId, withUserId: userId }),
    });
  }
  if (props.activeGroup !== undefined) {
    return GroupBalanceCard(h, {
      group: props.activeGroup,
      inlineBreakdown: true,
      onSettleUp: GroupLedgerMessage.RequestedSettleGroup({
        groupId: props.activeGroup.groupId,
        withUserId: null,
      }),
      onScheduled: GroupLedgerMessage.OpenedScheduledModal({
        groupId: props.activeGroup.groupId,
      }),
    });
  }
  return false;
};

export const MobileDetailSheet = <R = never>(
  h: Html.H<GroupLedgerMsg>,
  props: MobileDetailSheetProps<R>,
) =>
  BottomSheet(h, {
    title: props.selectedEntry !== undefined ? messages.entry.title : messages.balances.title,
    onClose:
      props.selectedEntry !== undefined
        ? GroupLedgerMessage.SelectedEntry({ entryId: null })
        : GroupLedgerMessage.ToggledMobileBalancesSheet({ open: false }),
    children: renderMobileDetailContent(h, props),
  });
