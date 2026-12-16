import type { Html } from "@effect/ui/html";
import { NavigationLinks } from "@effect/ui-kit";
import {
  GroupLedgerMessage,
  type GroupLedgerMsg,
  SyncAllGroups,
} from "../commands/WorkspaceCommands.ts";
import { ExpenseDetailCard } from "../design/ExpenseDetailCard.ts";
import {
  balancePresentation,
  computeOverallPeopleSummary,
  GroupBalanceCard,
  OverallBalancesCard,
} from "../design/GroupBalanceCard.ts";
import {
  ChevronLeftIcon,
  GroupsIcon,
  InboxTrayIcon,
  ListIcon,
  SettingsIcon,
} from "../design/Icons.ts";
import { formatMinor } from "../design/MoneyText.ts";
import { SyncStatusPill } from "../design/SyncStatusPill.ts";
import { AppRoute } from "../routes.ts";
import type { GroupSnapshot, LedgerEntry } from "../services/ExpenseSync.ts";

export interface DesktopSidebarProps {
  readonly route: AppRoute;
  readonly activeGroupId: string | undefined;
  readonly groups: readonly GroupSnapshot[];
  readonly inboxCount: number;
}

const SIDEBAR_LINK_BASE_CLS =
  "flex w-full items-center rounded-md border px-2.5 py-2 text-left text-body transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

const navLinkClasses = (active: boolean) =>
  active
    ? "border-surface-border bg-surface-card font-semibold text-text-primary shadow-xs"
    : "border-transparent font-medium text-text-secondary hover:bg-surface-subtle hover:text-text-primary";

export const DesktopSidebar = (h: Html.H<GroupLedgerMsg>, props: DesktopSidebarProps) => {
  const isGroupView =
    props.route._tag === "Home" ||
    props.route._tag === "Group" ||
    props.route._tag === "Groups" ||
    props.route._tag === "NotFound";

  return h.aside
    .attr("aria-label", "Primary navigation")
    .class("hidden flex-col lg:sticky lg:top-8 lg:flex lg:h-[calc(100dvh-4rem)] lg:self-start")
    .children(
      h.div
        .class("px-2.5 pt-1 pb-6 text-body font-bold tracking-tight text-text-primary")
        .children("JGExpenses"),
      NavigationLinks(h, {
        key: "sidebar-primary",
        props: { orientation: "vertical" },
        view: (navigationLinks) =>
          navigationLinks.root(h.nav.attr("aria-label", "Main views")).children(
            navigationLinks.list(h.ul.class("flex flex-col gap-0.5")).children(
              navigationLinks.item(h.li).children(
                navigationLinks
                  .link({
                    element: h.a
                      .attr("href", AppRoute.All.href())
                      .class(
                        SIDEBAR_LINK_BASE_CLS,
                        "justify-between",
                        navLinkClasses(props.route._tag === "All"),
                      ),
                    active: props.route._tag === "All",
                  })
                  .children(
                    h.span
                      .class("flex min-w-0 items-center gap-2.5")
                      .children(ListIcon(h, 16), "All expenses"),
                  ),
              ),
              navigationLinks.item(h.li).children(
                navigationLinks
                  .link({
                    element: h.a
                      .attr("href", AppRoute.Inbox.href())
                      .class(
                        SIDEBAR_LINK_BASE_CLS,
                        "justify-between",
                        navLinkClasses(props.route._tag === "Inbox"),
                      ),
                    active: props.route._tag === "Inbox",
                  })
                  .children(
                    h.span
                      .class("flex min-w-0 items-center gap-2.5")
                      .children(InboxTrayIcon(h, 16, "text-bank-private-accent"), "Bank inbox"),
                    props.inboxCount > 0 &&
                      h.span
                        .class(
                          "rounded-pill border border-bank-private-border bg-bank-private-bg px-2 py-0.5 text-small font-semibold text-bank-private-accent tabular-nums",
                        )
                        .children(String(props.inboxCount)),
                  ),
              ),
            ),
          ),
      }),
      h.div
        .class(
          "flex items-center justify-between px-2.5 pt-6 pb-2 text-small font-semibold text-text-secondary",
        )
        .children(
          h.span.children("Groups"),
          h.button
            .attr("type", "button")
            .class(
              "rounded-sm px-1.5 py-0.5 text-small font-semibold text-text-link hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
            )
            .on("click", GroupLedgerMessage.OpenedCreateGroupModal())
            .children("+ New"),
        ),
      props.groups.length === 0
        ? h.div.class("px-2.5 py-2 text-small text-text-secondary").children("No groups yet")
        : NavigationLinks(h, {
            key: "sidebar-groups",
            props: { orientation: "vertical" },
            view: (navigationLinks) =>
              navigationLinks.root(h.nav.attr("aria-label", "Groups")).children(
                navigationLinks.list(h.ul.class("flex flex-col gap-0.5")).children(
                  props.groups.map((grp) => {
                    const isActive = isGroupView && props.activeGroupId === grp.groupId;
                    return navigationLinks.item(h.li.key(grp.groupId)).children(
                      navigationLinks
                        .link({
                          element: h.a
                            .attr("href", AppRoute.Group.href({ params: { groupId: grp.groupId } }))
                            .class(SIDEBAR_LINK_BASE_CLS, "gap-2.5", navLinkClasses(isActive)),
                          active: isActive,
                        })
                        .children(
                          h.span
                            .class("grid h-4 w-4 shrink-0 place-items-center")
                            .children(
                              h.span.class(
                                "h-2 w-2 rounded-full",
                                isActive ? "bg-action-primary" : "bg-surface-border",
                              ),
                            ),
                          h.span.class("truncate").children(grp.name),
                        ),
                    );
                  }),
                ),
              ),
          }),
      h.div.class("mt-auto pt-6").children(
        NavigationLinks(h, {
          key: "sidebar-settings",
          props: { orientation: "vertical" },
          view: (navigationLinks) =>
            navigationLinks.root(h.nav.attr("aria-label", "Account and settings")).children(
              navigationLinks.list(h.ul).children(
                navigationLinks.item(h.li).children(
                  navigationLinks
                    .link({
                      element: h.a
                        .attr("href", AppRoute.Settings.href())
                        .class(
                          SIDEBAR_LINK_BASE_CLS,
                          "gap-2.5",
                          navLinkClasses(props.route._tag === "Settings"),
                        ),
                      active: props.route._tag === "Settings",
                    })
                    .children(SettingsIcon(h, 16), h.span.children("Settings")),
                ),
              ),
            ),
        }),
      ),
    );
};

export interface MobileTopBarProps {
  readonly route: AppRoute;
  readonly totalPendingCount: number;
  readonly online: boolean;
  readonly hasError: boolean;
}

export const MobileTopBar = (h: Html.H<GroupLedgerMsg>, props: MobileTopBarProps) => {
  const showLedgerActions =
    props.route._tag !== "Inbox" && props.route._tag !== "Settings" && props.route._tag !== "Join";
  const inGroupDetail =
    props.route._tag === "Home" || props.route._tag === "Group" || props.route._tag === "NotFound";

  return h.header
    .class(
      "sticky top-0 z-20 flex min-h-[52px] items-center justify-between bg-surface-canvas px-4 pt-2 lg:hidden",
    )
    .children(
      inGroupDetail
        ? h.a
            .attr("href", AppRoute.Groups.href())
            .class(
              "inline-flex min-h-[44px] min-w-[44px] items-center gap-1 pr-2 text-body font-medium text-text-link",
            )
            .children(ChevronLeftIcon(h, 16), h.span.children("Groups"))
        : h.span
            .class("text-body font-bold tracking-tight text-text-primary")
            .children("JGExpenses"),
      h.div.class("flex items-center gap-2").children(
        showLedgerActions &&
          SyncStatusPill(h, {
            pendingCount: props.totalPendingCount,
            syncing: h.isRunning(SyncAllGroups),
            online: props.online,
            hasError: props.hasError,
            onClick: GroupLedgerMessage.ClickedSync(),
          }),
        showLedgerActions &&
          h.button
            .attr("type", "button")
            .attr("aria-label", "Add expense")
            .class("grid h-[44px] w-[44px] place-items-center")
            .on("click", GroupLedgerMessage.OpenedAddModal())
            .children(
              h.span
                .class(
                  "grid h-[34px] w-[34px] place-items-center rounded-full bg-action-primary text-title leading-none text-text-inverse hover:bg-action-primary-hover",
                )
                .children("+"),
            ),
      ),
    );
};

export interface MobileTabBarProps {
  readonly route: AppRoute;
  readonly activeGroupId: string | undefined;
  readonly inboxCount: number;
}

const tabClasses = (active: boolean) =>
  active ? "font-semibold text-text-link" : "font-medium text-text-secondary";

export const MobileTabBar = (h: Html.H<GroupLedgerMsg>, props: MobileTabBarProps) => {
  const isGroupsTab =
    props.route._tag === "Home" ||
    props.route._tag === "Groups" ||
    props.route._tag === "Group" ||
    props.route._tag === "NotFound";
  const groupsHref =
    props.route._tag !== "Group" && props.route._tag !== "Home" && props.activeGroupId
      ? AppRoute.Group.href({ params: { groupId: props.activeGroupId } })
      : AppRoute.Groups.href();

  return NavigationLinks(h, {
    key: "mobile-tabs",
    props: { orientation: "horizontal" },
    view: (navigationLinks) =>
      navigationLinks
        .root(
          h.nav
            .attr("aria-label", "Mobile navigation")
            .class(
              "fixed right-0 bottom-0 left-0 z-20 h-[64px] border-t border-surface-border bg-surface-card lg:hidden",
            ),
        )
        .children(
          navigationLinks.list(h.ul.class("grid h-full grid-cols-4")).children(
            navigationLinks.item(h.li.class("flex")).children(
              navigationLinks
                .link({
                  element: h.a
                    .attr("href", groupsHref)
                    .class(
                      "flex w-full flex-col items-center justify-center gap-1 text-small",
                      tabClasses(isGroupsTab),
                    ),
                  active: isGroupsTab,
                })
                .children(GroupsIcon(h, 18), h.span.children("Groups")),
            ),
            navigationLinks.item(h.li.class("flex")).children(
              navigationLinks
                .link({
                  element: h.a
                    .attr("href", AppRoute.All.href())
                    .class(
                      "flex w-full flex-col items-center justify-center gap-1 text-small",
                      tabClasses(props.route._tag === "All"),
                    ),
                  active: props.route._tag === "All",
                })
                .children(ListIcon(h, 18), h.span.children("All expenses")),
            ),
            navigationLinks.item(h.li.class("flex")).children(
              navigationLinks
                .link({
                  element: h.a
                    .attr("href", AppRoute.Inbox.href())
                    .class(
                      "relative flex w-full flex-col items-center justify-center gap-1 text-small",
                      tabClasses(props.route._tag === "Inbox"),
                    ),
                  active: props.route._tag === "Inbox",
                })
                .children(
                  InboxTrayIcon(h, 18),
                  h.span.children("Bank inbox"),
                  props.inboxCount > 0 &&
                    h.span
                      .class(
                        "absolute top-1.5 right-4 rounded-pill border border-bank-private-border bg-bank-private-bg px-1.5 text-[10px] font-semibold text-bank-private-accent tabular-nums",
                      )
                      .children(String(props.inboxCount)),
                ),
            ),
            navigationLinks.item(h.li.class("flex")).children(
              navigationLinks
                .link({
                  element: h.a
                    .attr("href", AppRoute.Settings.href())
                    .class(
                      "flex w-full flex-col items-center justify-center gap-1 text-small",
                      tabClasses(props.route._tag === "Settings"),
                    ),
                  active: props.route._tag === "Settings",
                })
                .children(SettingsIcon(h, 18), h.span.children("Settings")),
            ),
          ),
        ),
  });
};

export const MobileGroupSummaryCard = (h: Html.H<GroupLedgerMsg>, group: GroupSnapshot) => {
  const { heroToneClass: tone, label } = balancePresentation(group.yourNetMinor, "you");

  return h.div
    .class("overflow-hidden rounded-lg border border-surface-border bg-surface-card lg:hidden")
    .children(
      h.div.class("flex items-center justify-between gap-3 p-4").children(
        h.div.children(
          h.div.class("text-small text-text-secondary").children(label),
          h.div
            .class("mt-0.5 text-display leading-[1.15] font-bold tracking-tight tabular-nums", tone)
            .children(formatMinor(group.yourNetMinor, group.baseCurrency)),
          group.pendingCount > 0 &&
            h.div
              .class("mt-1.5 flex items-center gap-1.5 text-small font-medium text-sync-pending")
              .children(
                h.span.class("h-1.5 w-1.5 rounded-full bg-sync-pending"),
                `Includes ${group.pendingCount} unsynced`,
              ),
        ),
        h.button
          .attr("type", "button")
          .disabled(group.yourNetMinor === 0)
          .class(
            "min-h-[44px] shrink-0 rounded-md border border-action-secondary-border bg-action-secondary-bg px-3.5 text-body font-medium text-text-primary disabled:opacity-45",
          )
          .on("click", GroupLedgerMessage.RequestedSettleGroup({ groupId: group.groupId }))
          .children("Settle up"),
      ),
      h.button
        .attr("type", "button")
        .class(
          "flex min-h-[44px] w-full items-center justify-between border-t border-surface-hairline px-4 text-small font-semibold text-text-link hover:bg-surface-canvas",
        )
        .on("click", GroupLedgerMessage.ToggledMobileBalancesSheet({ open: true }))
        .children(h.span.children("Group balances"), h.span.children("View all ›")),
    );
};

export const MobileOverallSummaryCard = (
  h: Html.H<GroupLedgerMsg>,
  groups: readonly GroupSnapshot[],
) => {
  const overall = computeOverallPeopleSummary(groups);
  return h.div
    .class("overflow-hidden rounded-lg border border-surface-border bg-surface-card lg:hidden")
    .children(
      h.div
        .class("flex items-start justify-between gap-3 p-4")
        .children(
          h.div.children(
            h.div.class("text-small text-text-secondary").children("You are owed"),
            h.div
              .class("text-2xl font-bold text-money-credit tabular-nums")
              .children(formatMinor(overall.owedToYouMinor, "GBP")),
          ),
          h.div
            .class("text-right")
            .children(
              h.div.class("text-small text-text-secondary").children("You owe"),
              h.div
                .class("text-2xl font-bold text-money-debt tabular-nums")
                .children(formatMinor(overall.youOweMinor, "GBP")),
            ),
        ),
      h.button
        .attr("type", "button")
        .class(
          "flex min-h-[44px] w-full items-center justify-between border-t border-surface-hairline px-4 text-small font-semibold text-text-link hover:bg-surface-canvas",
        )
        .on("click", GroupLedgerMessage.ToggledMobileBalancesSheet({ open: true }))
        .children(h.span.children("Balances by person"), h.span.children("View all ›")),
    );
};

const renderMobileGroupRow = (h: Html.H<GroupLedgerMsg>, grp: GroupSnapshot) => {
  const { toneClass: tone, shortLabel: label } = balancePresentation(grp.yourNetMinor, "you");
  return h.a
    .attr("href", AppRoute.Group.href({ params: { groupId: grp.groupId } }))
    .class(
      "flex min-h-[68px] w-full items-center justify-between border-b border-surface-hairline px-4 py-3 text-left last:border-b-0 hover:bg-surface-canvas",
    )
    .children(
      h.div.children(
        h.div.class("text-body font-semibold text-text-primary").children(grp.name),
        h.div.class("text-small text-text-secondary").children(`${grp.members.length} people`),
      ),
      h.div
        .class("text-right tabular-nums")
        .children(
          h.div.class("text-small font-medium", tone).children(label),
          grp.yourNetMinor !== 0 &&
            h.div
              .class("text-body font-semibold", tone)
              .children(formatMinor(grp.yourNetMinor, grp.baseCurrency)),
        ),
    );
};

export const MobileGroupsIndex = (h: Html.H<GroupLedgerMsg>, groups: readonly GroupSnapshot[]) =>
  h.section
    .class("overflow-hidden rounded-lg border border-surface-border bg-surface-card")
    .children(
      h.div
        .class("flex items-center justify-between border-b border-surface-border px-4 py-3")
        .children(
          h.span.class("text-title font-bold text-text-primary").children("Groups"),
          h.button
            .attr("type", "button")
            .class(
              "min-h-[36px] rounded-md bg-action-primary px-3 py-1.5 text-small font-semibold text-text-inverse hover:bg-action-primary-hover",
            )
            .on("click", GroupLedgerMessage.OpenedCreateGroupModal())
            .children("+ New group"),
        ),
      ...(groups.length === 0
        ? [
            h.div
              .class("px-4 py-8 text-center text-body text-text-secondary")
              .children("Create a group or open an invite link to start sharing expenses."),
          ]
        : groups.map((grp) => renderMobileGroupRow(h, grp))),
    );

export interface MobileDetailSheetProps {
  readonly route: AppRoute;
  readonly selectedEntry: LedgerEntry | undefined;
  readonly activeGroup: GroupSnapshot | undefined;
  readonly groups: readonly GroupSnapshot[];
  readonly totalPendingCount: number;
}

type MobileSheetCard = ReturnType<typeof OverallBalancesCard<GroupLedgerMsg>>;

const wrapMobileBalanceSheet = (h: Html.H<GroupLedgerMsg>, card: MobileSheetCard) =>
  h.div.class("space-y-3").children(
    h.div.class("flex justify-end").children(
      h.button
        .attr("type", "button")
        .class("text-small font-semibold text-text-link")
        .on("click", GroupLedgerMessage.ToggledMobileBalancesSheet({ open: false }))
        .children("Close"),
    ),
    card,
  );

const renderMobileDetailContent = (h: Html.H<GroupLedgerMsg>, props: MobileDetailSheetProps) => {
  if (props.selectedEntry !== undefined) {
    return ExpenseDetailCard(h, {
      entry: props.selectedEntry,
      closeLabel: "Close",
      onClose: GroupLedgerMessage.SelectedEntry({ entryId: null }),
    });
  }
  if (props.route._tag === "All") {
    return wrapMobileBalanceSheet(
      h,
      OverallBalancesCard(h, {
        groups: props.groups,
        totalPendingCount: props.totalPendingCount,
        onSettleGroup: (groupId) => GroupLedgerMessage.RequestedSettleGroup({ groupId }),
      }),
    );
  }
  if (props.activeGroup !== undefined) {
    return wrapMobileBalanceSheet(
      h,
      GroupBalanceCard(h, {
        group: props.activeGroup,
        onSettleUp: GroupLedgerMessage.RequestedSettleGroup({
          groupId: props.activeGroup.groupId,
        }),
      }),
    );
  }
  return false;
};

export const MobileDetailSheet = (h: Html.H<GroupLedgerMsg>, props: MobileDetailSheetProps) =>
  h.div
    .class("fixed inset-0 z-40 flex items-end bg-slate-900/40 lg:hidden")
    .children(
      h.div
        .class("max-h-[80vh] w-full overflow-y-auto rounded-t-2xl bg-surface-card p-4 pb-8")
        .children(renderMobileDetailContent(h, props)),
    );
