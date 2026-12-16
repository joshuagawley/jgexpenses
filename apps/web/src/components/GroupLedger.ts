import { Command, Component, Head, Router } from "@effect/ui";
import { Html, HtmlHead, HtmlSubscription } from "@effect/ui/html";
import { Schema } from "effect";
import {
  AddMemberByEmail,
  CreateGroup,
  CreateGroupInvite,
  DismissBankTx,
  GroupLedgerMessage,
  JoinGroupByInvite,
  LedgerCommandsLayer,
  LoadWorkspace,
  PersistTheme,
  RecordOfflineExpense,
  RecordSettlement,
  readSavedTheme,
  SendEmailOtp,
  SignOut,
  SplitBankTx,
  StartOidcSignIn,
  SwitchDevUser,
  SyncAllGroups,
  ThemePreference,
  VerifyEmailOtp,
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
import { CreateGroupDialog } from "./CreateGroupDialog.ts";
import { InviteMembersDialog } from "./InviteMembersDialog.ts";
import { JoinGroupView } from "./JoinGroupView.ts";
import { SettingsView } from "./SettingsView.ts";
import { SettleWarningDialog } from "./SettleWarningDialog.ts";
import { SignInView } from "./SignInView.ts";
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
    case "Join":
      return "Join group";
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
    createGroupModalOpen: Schema.Boolean,
    inviteGroupId: Schema.NullOr(Schema.String),
    activeInviteCode: Schema.NullOr(Schema.String),
    splitBankId: Schema.NullOr(Schema.String),
    settleWarnGroupId: Schema.NullOr(Schema.String),
    workspace: WorkspaceSnapshot,
    workspaceLoaded: Schema.Boolean,
    pendingSignInEmail: Schema.NullOr(Schema.String),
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
      createGroupModalOpen: false,
      inviteGroupId: null,
      activeInviteCode: null,
      splitBankId: null,
      settleWarnGroupId: null,
      workspace: emptyWorkspace,
      workspaceLoaded: false,
      pendingSignInEmail: null,
      error: null,
    }).run(LoadWorkspace.make()),
  head: ({ model }) => {
    const activeGroup = activeGroupForRoute(model.workspace, model.route, model.lastUsedGroupId);
    const title = !model.workspaceLoaded
      ? "JGExpenses"
      : model.workspace.auth.mode === "unauthenticated"
        ? "Sign in · JGExpenses"
        : `${pageTitleFor(model.route, activeGroup)} · JGExpenses`;
    return [
      Head.title(title),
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
      if (
        reconnected &&
        $.model.workspace.auth.mode !== "unauthenticated" &&
        $.model.workspace.totalPendingCount > 0
      ) {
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
      if (
        !$.model.workspaceLoaded ||
        $.model.workspace.auth.mode === "unauthenticated" ||
        $.model.workspace.groups.length === 0 ||
        $.model.route._tag === "Inbox" ||
        $.model.route._tag === "Settings" ||
        $.model.route._tag === "Join"
      ) {
        return $;
      }
      return $.evolve({ addModalOpen: true, error: null });
    },
    ClosedAddModal: ($) => $.evolve({ addModalOpen: false, error: null }),
    SubmittedAddExpense: ($, payload) =>
      $.evolve({ addModalOpen: false, error: null }).run(
        RecordOfflineExpense.make(payload),
        AppNavigation.Group.push({ params: { groupId: payload.groupId } }).pipe(Command.asNoop),
      ),
    OpenedCreateGroupModal: ($) => $.evolve({ createGroupModalOpen: true, error: null }),
    ClosedCreateGroupModal: ($) => $.evolve({ createGroupModalOpen: false, error: null }),
    SubmittedCreateGroup: ($, { name, baseCurrency }) =>
      $.evolve({ createGroupModalOpen: false, error: null }).run(
        CreateGroup.make({ name, baseCurrency }),
      ),
    CreatedGroupSucceeded: ($, { workspace, groupId }) =>
      $.evolve({
        workspace,
        lastUsedGroupId: groupId,
        error: null,
      }).run(AppNavigation.Group.push({ params: { groupId } }).pipe(Command.asNoop)),
    OpenedInviteModal: ($, { groupId }) =>
      $.evolve({ inviteGroupId: groupId, activeInviteCode: null, error: null }),
    ClosedInviteModal: ($) =>
      $.evolve({ inviteGroupId: null, activeInviteCode: null, error: null }),
    RequestedCreateInvite: ($, { groupId }) =>
      $.evolve({ error: null }).run(CreateGroupInvite.make({ groupId })),
    CreatedInviteSucceeded: ($, { invite }) =>
      $.evolve({
        activeInviteCode:
          $.model.inviteGroupId === invite.groupId ? invite.code : $.model.activeInviteCode,
        error: null,
      }),
    RequestedAddMemberByEmail: ($, { groupId, email }) =>
      $.evolve({ error: null }).run(AddMemberByEmail.make({ groupId, email })),
    RequestedJoinInvite: ($, { code }) =>
      $.evolve({ error: null }).run(JoinGroupByInvite.make({ code })),
    JoinedGroupSucceeded: ($, { workspace, groupId }) =>
      $.evolve({
        workspace,
        lastUsedGroupId: groupId,
        error: null,
      }).run(AppNavigation.Group.push({ params: { groupId } }).pipe(Command.asNoop)),
    SelectedDevUser: ($, { userId }) =>
      $.evolve({
        selectedEntryId: null,
        mobileBalancesOpen: false,
        inviteGroupId: null,
        activeInviteCode: null,
        lastUsedGroupId: "",
        error: null,
      }).run(SwitchDevUser.make({ userId })),
    ClickedSignIn: ($) => {
      if ($.model.workspace.auth.neonAuthEnabled) {
        return $.evolve({
          selectedEntryId: null,
          mobileBalancesOpen: false,
          lastUsedGroupId: "",
          pendingSignInEmail: null,
          error: null,
        }).run(SignOut.make());
      }
      const returnHash =
        typeof globalThis.window !== "undefined" ? globalThis.window.location.hash : "#/";
      return $.run(StartOidcSignIn.make({ returnHash }).pipe(Command.asNoop));
    },
    RequestedSendEmailOtp: ($, { email }) =>
      $.evolve({ error: null }).run(SendEmailOtp.make({ email })),
    SentEmailOtpSucceeded: ($, { email }) => $.evolve({ pendingSignInEmail: email, error: null }),
    RequestedVerifyEmailOtp: ($, { email, otp }) =>
      $.evolve({ error: null }).run(VerifyEmailOtp.make({ email, otp })),
    ResetSignInEmail: ($) => $.evolve({ pendingSignInEmail: null, error: null }),
    ClickedSignOut: ($) =>
      $.evolve({
        selectedEntryId: null,
        mobileBalancesOpen: false,
        lastUsedGroupId: "",
        pendingSignInEmail: null,
        error: null,
      }).run(SignOut.make()),
    RequestedSettleGroup: ($, { groupId }) => {
      const group = findGroup($.model.workspace, groupId);
      if (!group || group.yourNetMinor === 0) return $;
      if (group.pendingCount > 0) {
        return $.evolve({ settleWarnGroupId: group.groupId, mobileBalancesOpen: false });
      }
      const args = buildSettlementCommandArgs(group, $.model.workspace.currentUserId);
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
      const args = group
        ? buildSettlementCommandArgs(group, $.model.workspace.currentUserId)
        : null;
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
      const keepExisting =
        $.model.lastUsedGroupId &&
        workspace.groups.some((g) => g.groupId === $.model.lastUsedGroupId);
      return $.evolve({
        workspace,
        workspaceLoaded: true,
        lastUsedGroupId: keepExisting ? $.model.lastUsedGroupId : firstId,
        pendingSignInEmail: null,
        error: null,
      });
    },
    FailedWorkspace: ($, { reason }) => $.evolve({ error: reason }),
  },
  view: (h, model) => {
    if (!model.workspaceLoaded) {
      return h.div
        .class("grid min-h-screen place-items-center bg-surface-canvas px-4")
        .children(
          h.div
            .class(
              "w-full max-w-[380px] space-y-3 rounded-lg border border-surface-border bg-surface-card p-6 shadow-sm",
            )
            .children(
              h.h1
                .class("text-title font-bold tracking-tight text-text-primary")
                .children("JGExpenses"),
              model.error !== null
                ? h.div
                    .attr("role", "alert")
                    .class(
                      "rounded-md border border-sync-error-border bg-sync-error-bg px-3 py-2 text-small text-sync-error",
                    )
                    .children(model.error)
                : h.p.class("text-body text-text-secondary").children("Loading…"),
            ),
        );
    }

    const isUnauthenticated = model.workspace.auth.mode === "unauthenticated";
    if (isUnauthenticated) {
      return SignInView(h, {
        key: "sign-in",
        props: {
          neonAuthEnabled: model.workspace.auth.neonAuthEnabled,
          oidcEnabled: model.workspace.auth.oidcEnabled,
          pendingEmail: model.pendingSignInEmail,
          inviteCode: model.route._tag === "Join" ? model.route.params.code : null,
          busy: h.isRunning(SendEmailOtp) || h.isRunning(VerifyEmailOtp),
          error: model.error,
        },
        onEmit: {
          SubmittedEmail: ({ email }) => GroupLedgerMessage.RequestedSendEmailOtp({ email }),
          SubmittedOtp: ({ email, otp }) =>
            GroupLedgerMessage.RequestedVerifyEmailOtp({ email, otp }),
          RequestedResend: ({ email }) => GroupLedgerMessage.RequestedSendEmailOtp({ email }),
          ChangedEmail: () => GroupLedgerMessage.ResetSignInEmail(),
          RequestedOidcSignIn: () => GroupLedgerMessage.ClickedSignIn(),
        },
      });
    }

    const activeGroup = activeGroupForRoute(model.workspace, model.route, model.lastUsedGroupId);
    const selectedEntry = findEntry(model.workspace, model.selectedEntryId);
    const inboxCount = model.workspace.bankInbox.length;
    const settleWarnGroup = model.settleWarnGroupId
      ? findGroup(model.workspace, model.settleWarnGroupId)
      : undefined;
    const inviteGroup = model.inviteGroupId
      ? findGroup(model.workspace, model.inviteGroupId)
      : undefined;
    const splitBankItem = model.splitBankId
      ? model.workspace.bankInbox.find((b) => b.id === model.splitBankId)
      : undefined;
    const showRightRail =
      model.route._tag !== "Inbox" &&
      model.route._tag !== "Settings" &&
      model.route._tag !== "Join";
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
              model.inviteGroupId === null &&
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
                          activeGroup !== undefined &&
                          h.div.class("flex items-center gap-2").children(
                            model.route._tag !== "All" &&
                              h.button
                                .attr("type", "button")
                                .class(
                                  "rounded-md border border-action-secondary-border bg-action-secondary-bg px-3 py-2 text-body font-medium text-text-primary transition-colors hover:bg-surface-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring lg:hidden",
                                )
                                .on(
                                  "click",
                                  GroupLedgerMessage.OpenedInviteModal({
                                    groupId: activeGroup.groupId,
                                  }),
                                )
                                .children("Invite"),
                            h.button
                              .attr("type", "button")
                              .class(
                                "hidden rounded-md bg-action-primary px-3.5 py-2 text-body font-semibold text-text-inverse transition-colors hover:bg-action-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring lg:inline-flex",
                              )
                              .on("click", GroupLedgerMessage.OpenedAddModal())
                              .children("+ Add expense"),
                          ),
                      ),
                    model.route._tag === "Settings"
                      ? SettingsView(h, {
                          theme: model.theme,
                          currentUser: model.workspace.currentUser,
                          auth: model.workspace.auth,
                        })
                      : model.route._tag === "Join"
                        ? JoinGroupView(h, {
                            code: model.route.params.code,
                            joining: h.isRunning(JoinGroupByInvite),
                            authenticated: true,
                          })
                        : model.route._tag === "Inbox"
                          ? BankInboxList(h, {
                              transactions: model.workspace.bankInbox,
                              onDismiss: (bankId) =>
                                GroupLedgerMessage.ClickedDismissBank({ bankId }),
                              onSplit: (bankId) => GroupLedgerMessage.ClickedSplitBank({ bankId }),
                            })
                          : model.workspace.groups.length === 0
                            ? h.div
                                .class("space-y-3 p-6 text-center")
                                .children(
                                  h.p
                                    .class("text-body text-text-secondary")
                                    .children(
                                      "No groups yet. Create one to start tracking expenses.",
                                    ),
                                  h.button
                                    .attr("type", "button")
                                    .class(
                                      "rounded-md bg-action-primary px-4 py-2 text-body font-semibold text-text-inverse hover:bg-action-primary-hover",
                                    )
                                    .on("click", GroupLedgerMessage.OpenedCreateGroupModal())
                                    .children("+ New group"),
                                )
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
                        onInvite: GroupLedgerMessage.OpenedInviteModal({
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

      model.createGroupModalOpen &&
        CreateGroupDialog(h, {
          key: "create-group",
          props: {},
          onEmit: {
            Submitted: ({ name, baseCurrency }) =>
              GroupLedgerMessage.SubmittedCreateGroup({ name, baseCurrency }),
            Cancelled: () => GroupLedgerMessage.ClosedCreateGroupModal(),
          },
        }),

      inviteGroup !== undefined &&
        InviteMembersDialog(h, {
          key: inviteGroup.groupId,
          props: {
            group: inviteGroup,
            inviteCode: model.activeInviteCode,
            error: model.error,
            busy: h.isRunning(CreateGroupInvite) || h.isRunning(AddMemberByEmail),
          },
          onEmit: {
            RequestedInvite: ({ groupId }) => GroupLedgerMessage.RequestedCreateInvite({ groupId }),
            RequestedAddEmail: ({ groupId, email }) =>
              GroupLedgerMessage.RequestedAddMemberByEmail({ groupId, email }),
            Closed: () => GroupLedgerMessage.ClosedInviteModal(),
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
