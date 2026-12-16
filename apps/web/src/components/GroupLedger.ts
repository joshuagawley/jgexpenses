import { Command, Component, Head, Router } from "@effect/ui";
import { Html, HtmlHead, HtmlSubscription } from "@effect/ui/html";
import { Toaster, ToasterRelay, ToastProvider } from "@effect/ui-kit";
import { Layer, Schema } from "effect";
import {
  AddMemberByEmail,
  CreateGroup,
  CreateGroupInvite,
  DismissBankTx,
  GroupLedgerMessage,
  type GroupLedgerMsg,
  JoinGroupByInvite,
  LedgerCommandsLayer,
  LoadWorkspace,
  PersistTheme,
  RecordOfflineExpense,
  RecordSettlement,
  SendEmailOtp,
  SignOut,
  SplitBankTx,
  SwitchDevUser,
  SyncAllGroups,
  ThemePreference,
  VerifyEmailOtp,
} from "../commands/WorkspaceCommands.ts";
import { BankInboxList } from "../design/BankInboxRow.ts";
import { ExpenseDetailCard } from "../design/ExpenseDetailCard.ts";
import { ExpenseList } from "../design/ExpenseRow.ts";
import { AlertBanner, PRIMARY_BTN_CLS, SECONDARY_BTN_CLS } from "../design/FormPrimitives.ts";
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

const isNonGroupRoute = (route: AppRoute): boolean =>
  route._tag === "Inbox" || route._tag === "Settings" || route._tag === "Join";

const SESSION_RESET_STATE = {
  selectedEntryId: null,
  mobileBalancesOpen: false,
  lastUsedGroupId: "",
  pendingSignInEmail: null,
  error: null,
} as const;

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

import type { LedgerEntry } from "../state/ledgerSelectors.ts";

const GroupLedgerModel = Schema.Struct({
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
});
type GroupLedgerModel = typeof GroupLedgerModel.Type;

const renderLoadingScreen = (h: Html.H<GroupLedgerMsg>, error: string | null) =>
  h.div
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
          error !== null
            ? AlertBanner(h, error)
            : h.p.class("text-body text-text-secondary").children("Loading…"),
        ),
    );

const renderMainHeaderActions = (
  h: Html.H<GroupLedgerMsg>,
  route: AppRoute,
  activeGroup: GroupSnapshot | undefined,
  showRightRail: boolean,
) =>
  showRightRail &&
  activeGroup !== undefined &&
  h.div.class("flex items-center gap-2").children(
    route._tag !== "All" &&
      h.button
        .attr("type", "button")
        .class(
          "transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring lg:hidden",
          SECONDARY_BTN_CLS,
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
        "hidden transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring lg:inline-flex",
        PRIMARY_BTN_CLS,
      )
      .on("click", GroupLedgerMessage.OpenedAddModal())
      .children("+ Add expense"),
  );

const renderEmptyGroupsState = (h: Html.H<GroupLedgerMsg>) =>
  h.div
    .class("space-y-3 p-6 text-center")
    .children(
      h.p
        .class("text-body text-text-secondary")
        .children("No groups yet. Create one to start tracking expenses."),
      h.button
        .attr("type", "button")
        .class(
          "rounded-md bg-action-primary px-4 py-2 text-body font-semibold text-text-inverse hover:bg-action-primary-hover",
        )
        .on("click", GroupLedgerMessage.OpenedCreateGroupModal())
        .children("+ New group"),
    );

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
  h.main.class("space-y-4").children(
    opts.showGroupSummary && activeGroup !== undefined && MobileGroupSummaryCard(h, activeGroup),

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
                renderMainHeaderActions(h, model.route, activeGroup, opts.showRightRail),
              ),
            renderRouteBody(h, model, activeGroup, opts.joiningInvite),
          ),
  );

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
      });
    } else if (model.route._tag === "All") {
      content = OverallBalancesCard(h, {
        groups: model.workspace.groups,
        totalPendingCount: model.workspace.totalPendingCount,
        onSettleGroup: (groupId) => GroupLedgerMessage.RequestedSettleGroup({ groupId }),
        onSyncNow: GroupLedgerMessage.ClickedSync(),
        syncing: opts.syncing,
        online: model.online,
      });
    } else if (activeGroup !== undefined) {
      content = GroupBalanceCard(h, {
        group: activeGroup,
        onSettleUp: GroupLedgerMessage.RequestedSettleGroup({ groupId: activeGroup.groupId }),
        onInvite: GroupLedgerMessage.OpenedInviteModal({ groupId: activeGroup.groupId }),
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

const renderActiveDialogs = (
  h: Html.H<GroupLedgerMsg>,
  model: GroupLedgerModel,
  activeGroup: GroupSnapshot | undefined,
  selectedEntry: LedgerEntry | undefined,
  inviteBusy: boolean,
) => {
  const settleWarnGroup = model.settleWarnGroupId
    ? findGroup(model.workspace, model.settleWarnGroupId)
    : undefined;
  const inviteGroup = model.inviteGroupId
    ? findGroup(model.workspace, model.inviteGroupId)
    : undefined;
  const splitBankItem = model.splitBankId
    ? model.workspace.bankInbox.find((b) => b.id === model.splitBankId)
    : undefined;

  return [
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
          busy: inviteBusy,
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
  ];
};

const documentTitleFor = (
  model: GroupLedgerModel,
  activeGroup: GroupSnapshot | undefined,
): string => {
  if (!model.workspaceLoaded) return "JGExpenses";
  if (model.workspace.auth.mode === "unauthenticated") return "Sign in · JGExpenses";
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
    HtmlSubscription.shortcuts([
      { key: "n", message: GroupLedgerMessage.OpenedAddModal() },
      { key: "Escape", message: GroupLedgerMessage.PressedEscape(), whileTyping: true },
    ]),
  ],
  update: {
    ChangedRoute: ($, { route }) => {
      const next = $.evolve({
        route,
        lastUsedGroupId: route._tag === "Group" ? route.params.groupId : $.model.lastUsedGroupId,
        mobileBalancesOpen: false,
        selectedEntryId: null,
        error: null,
      });
      return $.model.error !== null ? next.send(ToastProvider, closeWorkspaceErrorToast) : next;
    },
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
        isNonGroupRoute($.model.route)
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
      $.evolve(groupTransition(workspace, groupId)).run(pushGroupCommand(groupId)),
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
      $.evolve(groupTransition(workspace, groupId)).run(pushGroupCommand(groupId)),
    SelectedDevUser: ($, { userId }) =>
      $.evolve({
        ...SESSION_RESET_STATE,
        inviteGroupId: null,
        activeInviteCode: null,
      }).run(SwitchDevUser.make({ userId })),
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
    ClickedSignOut: ($) => $.evolve(SESSION_RESET_STATE).run(SignOut.make()),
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
      const next = $.evolve({ error: null }).run(SyncAllGroups.make());
      return $.model.error !== null ? next.send(ToastProvider, closeWorkspaceErrorToast) : next;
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
      const next = $.evolve({
        workspace,
        workspaceLoaded: true,
        lastUsedGroupId: keepExisting ? $.model.lastUsedGroupId : firstId,
        pendingSignInEmail: null,
        error: null,
      });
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
        inviteGroupId: null,
        activeInviteCode: null,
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
    if (!model.workspaceLoaded) {
      return renderLoadingScreen(h, model.error);
    }

    if (model.workspace.auth.mode === "unauthenticated") {
      return SignInView(h, {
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
          SubmittedOtp: ({ email, otp }) =>
            GroupLedgerMessage.RequestedVerifyEmailOtp({ email, otp }),
          RequestedResend: ({ email }) => GroupLedgerMessage.RequestedSendEmailOtp({ email }),
          ChangedEmail: () => GroupLedgerMessage.ResetSignInEmail(),
        },
      });
    }

    const activeGroup = activeGroupForRoute(model.workspace, model.route, model.lastUsedGroupId);
    const selectedEntry = findEntry(model.workspace, model.selectedEntryId);
    const inboxCount = model.workspace.bankInbox.length;
    const showRightRail = !isNonGroupRoute(model.route);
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

          renderMainColumn(h, model, activeGroup, {
            showRightRail,
            showGroupSummary,
            joiningInvite: h.isRunning(JoinGroupByInvite),
          }),

          renderRightRail(h, model, activeGroup, selectedEntry, {
            showRightRail,
            syncing: h.isRunning(SyncAllGroups),
          }),
        ),

      MobileTabBar(h, {
        route: model.route,
        activeGroupId: activeGroup?.groupId,
        inboxCount,
      }),

      ...renderActiveDialogs(
        h,
        model,
        activeGroup,
        selectedEntry,
        h.isRunning(CreateGroupInvite) || h.isRunning(AddMemberByEmail),
      ),
    );
  },
});

const GroupLedgerShell = Html.component({
  name: "GroupLedgerShell",
  props: Schema.Struct({
    route: AppRoute,
    initialTheme: Schema.optional(ThemePreference),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    ToastProvider(h, {
      props: { timeout: 6000 },
      view: (toastProvider) =>
        h.div.children(
          ToasterRelay(h, {}),
          GroupLedgerNoDeps(h, { key: "ledger", props: h.props }),
          toastProvider
            .viewport(
              h.div.class(
                "fixed right-4 bottom-20 left-4 z-50 m-0 flex flex-col gap-2 border-0 bg-transparent p-0 overflow-visible sm:left-auto sm:w-[360px] lg:bottom-4",
              ),
            )
            .children(
              ...toastProvider.toasts.map((toast) =>
                toastProvider
                  .root({
                    element: h.div.class(
                      "flex items-start justify-between gap-3 rounded-lg border border-sync-error-border bg-sync-error-bg px-4 py-3 text-small text-sync-error shadow-lg",
                    ),
                    toast,
                  })
                  .children(
                    toastProvider
                      .content({ element: h.div.class("min-w-0 flex-1"), toast })
                      .children(
                        toast.title !== undefined &&
                          toastProvider
                            .title({ element: h.div.class("font-medium"), toast })
                            .children(toast.title),
                        toast.description !== undefined &&
                          toastProvider
                            .description({
                              element: h.div.class("mt-0.5 text-text-secondary"),
                              toast,
                            })
                            .children(toast.description),
                      ),
                    toastProvider
                      .close({
                        element: h.button
                          .attr("type", "button")
                          .attr("aria-label", "Dismiss")
                          .class("shrink-0 font-semibold hover:underline"),
                        toast,
                      })
                      .children("Dismiss"),
                  ),
              ),
            ),
        ),
    }),
});

export const GroupLedger = GroupLedgerShell.pipe(
  Component.provide(Layer.merge(LedgerCommandsLayer, Toaster.layer)),
);
