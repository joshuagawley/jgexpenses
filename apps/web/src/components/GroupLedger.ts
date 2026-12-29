import { Command, Component, Head, Router, Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlCommand, HtmlHead, HtmlSubscription } from "@effect/ui/html";
import { Toaster, ToasterRelay, ToastProvider } from "@effect/ui-kit";
import { Cause, Effect, Layer, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import type { ScheduleChange } from "#/commands/messages.ts";
import {
  AddMemberByEmail,
  AutoSyncGroups,
  CreateScheduledSettlement,
  DeleteGroup,
  DeleteOfflineExpense,
  DeleteOfflineSettlement,
  DeleteRecurringExpense,
  DeleteScheduledSettlement,
  DismissBankTx,
  DismissFailedSync,
  GroupLedgerMessage,
  type GroupLedgerMsg,
  ImportBankStatement,
  JoinGroupByInvite,
  LedgerCommandsLayer,
  LoadWorkspace,
  PersistLastGroupId,
  RecordSettlement,
  RefreshWorkspace,
  RemoveGroupMember,
  RenameGroup,
  RestoreBankTx,
  SendEmailOtp,
  ShowToast,
  SignOut,
  SyncAllGroups,
  ThemePreference,
  toastClose,
  toastSuccess,
  UpdateDisplayName,
  UpdateOfflineSettlement,
  UpdateRecurringExpense,
  UpdateScheduledSettlement,
  VerifyEmailOtp,
} from "#/commands/WorkspaceCommands.ts";
import { queryErrorOf, recurringSavedToast } from "#/components/dialogHelpers.ts";
import {
  activeGroupForRoute,
  attended,
  canBackgroundRefresh,
  clearErrorToast,
  closeWorkspaceErrorToast,
  dismissedBankId,
  documentTitleFor,
  errorToast,
  GroupLedgerModel,
  groupTransition,
  isDataRoute,
  isFresh,
  isNonGroupRoute,
  isPolling,
  isPollPaused,
  loadedWorkspace,
  NO_LEDGER_FILTER_STATE,
  OpenDialog,
  pushGroupCommand,
  REFRESH_FRESH_FOR,
  refreshedWorkspace,
  SESSION_RESET_STATE,
  shouldAutoSync,
} from "#/components/groupLedger/model.ts";
import {
  ExpenseDetailBack,
  ExpenseRowButton,
  LedgerSearchInput,
  MainContent,
  renderCompleteProfileView,
  renderSignInView,
  renderWorkspaceShell,
} from "#/components/groupLedger/views.ts";
import { ImportSplitwiseDialog } from "#/components/ImportSplitwiseDialog.ts";
import { LoadingFrostOverlay } from "#/components/LoadingWorkspace.ts";
import { ReceiptItemAssigner } from "#/components/ReceiptItemAssigner.ts";
import { ScheduledDialog } from "#/components/ScheduledDialog.ts";
import { SettingsView } from "#/components/SettingsView.ts";
import {
  ImportSplitwiseFeature,
  ReceiptItemAssignerFeature,
  ScheduledDialogFeature,
  SettingsViewFeature,
} from "#/features/appFeatures.ts";
import { messages } from "#/i18n/index.ts";
import {
  LedgerQueriesLayer,
  type QueryError,
  WorkspacePollQuery,
} from "#/queries/ledgerQueries.ts";
import { AppNavigation, AppRoute } from "#/routes.ts";
import { ExpenseSync } from "#/services/ExpenseSync.ts";
import {
  OnlineAtom,
  SessionErrorAtom,
  ShortcutsAtom,
  ThemeAtom,
  WorkspaceAtom,
} from "#/state/appAtoms.ts";
import { emptyWorkspace, findEntry, type WorkspaceSnapshot } from "#/state/ledgerSelectors.ts";
import { idleChanges } from "#/state/userActivity.ts";
import { Button, CenteredPage, Heading, Text, ToastViewport } from "#/ui/index.ts";

/** A press of Undo on a toast; `count` tells two presses for the same row apart. */
const UndoneDismissal = Schema.Struct({ bankId: Schema.String, count: Schema.Number });

const shellProps = {
  route: AppRoute,
  initialTheme: Schema.optional(ThemePreference),
  initialShortcuts: Schema.optional(Schema.Boolean),
  initialLastUsedGroupId: Schema.optional(Schema.String),
};

const toFailureMsg = (error: QueryError): GroupLedgerMsg =>
  error._tag === "Unauthenticated"
    ? GroupLedgerMessage.SessionExpired({ reason: error.message })
    : GroupLedgerMessage.FailedWorkspace({ reason: error.message });

const matchWorkspace = <R, K extends Command.Kind>(
  cmd: Command.Unmatched<WorkspaceSnapshot, QueryError, R, K>,
  toast?: { readonly id: string; readonly title: string },
) =>
  cmd.pipe(
    Command.match({
      onSuccess: (workspace) => GroupLedgerMessage.SucceededWorkspace({ workspace, toast }),
      onFailure: toFailureMsg,
    }),
  );

const matchBackground = <R, K extends Command.Kind>(
  cmd: Command.Unmatched<WorkspaceSnapshot, QueryError, R, K>,
) =>
  cmd.pipe(
    Command.match({
      onSuccess: (workspace) => GroupLedgerMessage.AutoSynced({ workspace }),
      onFailure: (error) =>
        error._tag === "Unauthenticated"
          ? GroupLedgerMessage.SessionExpired({ reason: error.message })
          : GroupLedgerMessage.BackgroundRefreshFailed(),
    }),
  );

const makeScheduleChange = (change: ScheduleChange) => {
  switch (change._tag) {
    case "CreateSettlement":
      return CreateScheduledSettlement.make(change).pipe(
        Command.match({
          onSuccess: (res) =>
            GroupLedgerMessage.SavedScheduledSettlement({ ...res, verb: "saved" }),
          onFailure: toFailureMsg,
        }),
      );
    case "UpdateSettlement":
      return UpdateScheduledSettlement.make(change).pipe(
        Command.match({
          onSuccess: (res) =>
            GroupLedgerMessage.SavedScheduledSettlement({ ...res, verb: "updated" }),
          onFailure: toFailureMsg,
        }),
      );
    case "DeleteSettlement":
      return DeleteScheduledSettlement.make(change).pipe(
        Command.match({
          onSuccess: ({ workspace }) => GroupLedgerMessage.SucceededWorkspace({ workspace }),
          onFailure: toFailureMsg,
        }),
      );
    case "UpdateExpense":
      return UpdateRecurringExpense.make(change).pipe(
        Command.match({
          onSuccess: (res) => GroupLedgerMessage.SavedRecurringExpense(res),
          onFailure: toFailureMsg,
        }),
      );
    case "DeleteExpense":
      return DeleteRecurringExpense.make(change).pipe(
        Command.match({
          onSuccess: ({ workspace }) => GroupLedgerMessage.SucceededWorkspace({ workspace }),
          onFailure: toFailureMsg,
        }),
      );
  }
};

const persistLastGroupId = (groupId: string) =>
  PersistLastGroupId.make({ groupId }).pipe(Command.asNoop);

const signOutQuietly = () =>
  SignOut.make().pipe(
    Command.match({
      onSuccess: () => GroupLedgerMessage.BackgroundRefreshFailed(),
      onFailure: () => GroupLedgerMessage.BackgroundRefreshFailed(),
    }),
  );

const GroupLedgerDef = Html.component({
  name: "GroupLedger",
  props: Schema.Struct({
    ...shellProps,
    // The shell draws the toasts, and can only reach the ledger through its props.
    undoneDismissal: Schema.optional(UndoneDismissal),
  }),
  model: GroupLedgerModel,
  message: GroupLedgerMessage,
  reads: {
    workspace: {
      owner: WorkspaceAtom,
      onChange: (workspace) => GroupLedgerMessage.SyncedWorkspace({ workspace }),
    },
    theme: {
      owner: ThemeAtom,
      onChange: (theme) => GroupLedgerMessage.SyncedTheme({ theme }),
    },
    shortcuts: {
      owner: ShortcutsAtom,
      onChange: (enabled) => GroupLedgerMessage.SyncedShortcuts({ enabled }),
    },
    sessionError: {
      owner: SessionErrorAtom,
      onChange: (reason) => GroupLedgerMessage.SyncedSessionError({ reason }),
    },
  },
  queries: {
    poll: {
      query: WorkspacePollQuery,
      args: ({ model }) => (isPolling(model) ? {} : undefined),
      onChange: (result) => {
        // A refetch starts by repeating the last result, from before any change made since.
        if (result.waiting) return undefined;
        if (AsyncResult.isSuccess(result)) {
          return GroupLedgerMessage.PolledWorkspaceSucceeded({ workspace: result.value });
        }
        if (AsyncResult.isFailure(result)) {
          const err = queryErrorOf(result);
          return err._tag === "Unauthenticated"
            ? GroupLedgerMessage.SessionExpired({ reason: err.message })
            : GroupLedgerMessage.BackgroundRefreshFailed();
        }
        return undefined;
      },
    },
  },
});

export const GroupLedgerNoDeps = GroupLedgerDef.make({
  init: ($) =>
    $.set({
      route: $.props.route,
      theme: $.props.initialTheme ?? "system",
      shortcuts: $.props.initialShortcuts ?? true,
      navigated: false,
      online: true,
      visible: true,
      idle: false,
      wideScreen: true,
      lastUsedGroupId:
        $.props.route._tag === "Group"
          ? $.props.route.params.groupId
          : ($.props.initialLastUsedGroupId ?? ""),
      mobileBalancesOpen: false,
      selectedEntryId: null,
      ...NO_LEDGER_FILTER_STATE,
      dialog: null,
      workspace: emptyWorkspace,
      workspaceLoaded: false,
      pendingSignInEmail: null,
      error: null,
      refreshing: false,
      recentRefresh: null,
      changedSinceRefresh: false,
    }).run(matchWorkspace(LoadWorkspace.make())),
  head: ({ model }) => {
    const activeGroup = activeGroupForRoute(
      model.workspace,
      model.route,
      model.lastUsedGroupId,
      model.wideScreen,
    );
    return [
      Head.title(documentTitleFor(model, activeGroup)),
      ...(model.theme === "system" ? [] : [HtmlHead.htmlData("data-theme", model.theme)]),
    ];
  },
  subscriptions: ({ model, props }) => [
    Router.subscription(AppRoute, model.route, (route) =>
      GroupLedgerMessage.ChangedRoute({ route }),
    ),
    HtmlSubscription.onConnectivity((online) => GroupLedgerMessage.ChangedConnectivity({ online })),
    HtmlSubscription.onVisibility((visible) => GroupLedgerMessage.ChangedVisibility({ visible })),
    // Tailwind's `lg` breakpoint, where the right rail appears.
    HtmlSubscription.onMediaQuery("(min-width: 64rem)", (wideScreen) =>
      GroupLedgerMessage.ChangedWideScreen({ wideScreen }),
    ),
    HtmlSubscription.onWindow("focus", () => GroupLedgerMessage.FocusedWindow()),
    Subscription.make(
      "idle",
      idleChanges.pipe(Stream.map((idle) => GroupLedgerMessage.ChangedIdle({ idle }))),
    ),
    ...(props.undoneDismissal === undefined
      ? []
      : [
          Subscription.make(
            `undone-dismissal:${props.undoneDismissal.count}`,
            Stream.succeed(
              GroupLedgerMessage.UndidDismissBank({ bankId: props.undoneDismissal.bankId }),
            ),
          ),
        ]),
    ...(model.recentRefresh === null
      ? []
      : [
          Subscription.make(
            `refresh-age:${model.recentRefresh}`,
            Stream.fromEffect(
              Effect.sleep(REFRESH_FRESH_FOR).pipe(Effect.as(GroupLedgerMessage.RefreshAged())),
            ),
          ),
        ]),
    HtmlSubscription.shortcuts([
      ...(model.shortcuts &&
      model.route._tag !== "Groups" &&
      !(!model.wideScreen && model.route._tag === "Home") &&
      !isNonGroupRoute(model.route)
        ? [
            { key: "n", message: GroupLedgerMessage.OpenedAddModal() },
            { key: "/", message: GroupLedgerMessage.PressedSearchShortcut() },
          ]
        : []),
      // Only while there is something to close: a matched key is taken from an open popover.
      ...(model.selectedEntryId === null
        ? []
        : [
            {
              key: "Escape",
              message: GroupLedgerMessage.PressedEscape(),
              whileTyping: true,
            } as const,
          ]),
    ]),
  ],
  update: {
    ChangedRoute: ($, { route }) => {
      const nextGroupId = route._tag === "Group" ? route.params.groupId : $.model.lastUsedGroupId;
      const refreshes =
        canBackgroundRefresh($.model) &&
        isDataRoute(route) &&
        !isFresh($.model, $.queries.poll.waiting);
      const evolved = $.evolve({
        ...NO_LEDGER_FILTER_STATE,
        ...(refreshes ? { refreshing: true } : {}),
        route,
        navigated: true,
        lastUsedGroupId: nextGroupId,
        mobileBalancesOpen: false,
        selectedEntryId: null,
        error: null,
      });
      const persisted =
        route._tag === "Group" && route.params.groupId !== $.model.lastUsedGroupId
          ? evolved.run(persistLastGroupId(route.params.groupId))
          : evolved;
      const next = refreshes ? persisted.run(matchBackground(RefreshWorkspace.make())) : persisted;
      return clearErrorToast($, next);
    },
    ChangedConnectivity: ($, { online }) => {
      const reconnected = !$.model.online && online;
      if (reconnected && !$.model.workspaceLoaded && $.model.error !== null) {
        return $.evolve({ online, error: null }).run(
          OnlineAtom.set(online),
          matchWorkspace(LoadWorkspace.make()),
          closeWorkspaceErrorToast,
        );
      }
      if (
        reconnected &&
        $.model.workspace.auth.mode !== "unauthenticated" &&
        $.model.workspace.totalPendingCount > 0
      ) {
        return $.evolve({ online, error: null }).run(
          OnlineAtom.set(online),
          matchWorkspace(SyncAllGroups.make()),
        );
      }
      const next = { ...$.model, online };
      // A paused poll does not start again by itself, so catch up once.
      if (reconnected && next.visible && isPollPaused(next)) {
        return $.evolve({ online, refreshing: true }).run(
          OnlineAtom.set(online),
          matchBackground(RefreshWorkspace.make()),
        );
      }
      return $.evolve({ online }).run(OnlineAtom.set(online));
    },
    ChangedVisibility: ($, { visible }) => {
      if (visible && $.model.online && !$.model.workspaceLoaded && $.model.error !== null) {
        return $.evolve({ visible, error: null }).run(
          matchWorkspace(LoadWorkspace.make()),
          closeWorkspaceErrorToast,
        );
      }
      // The poll runs only while visible, so it fetches as it starts again.
      return $.evolve(visible ? attended($.model, true) : { visible });
    },
    ChangedIdle: ($, { idle }) => $.evolve(idle ? { idle } : attended($.model)),
    ChangedWideScreen: ($, { wideScreen }) => $.evolve({ wideScreen }),
    SyncedTheme: ($, { theme }) => $.evolve({ theme }),
    SyncedShortcuts: ($, { enabled }) => $.evolve({ shortcuts: enabled }),
    SyncedWorkspace: ($, { workspace }) => {
      if (workspace === $.model.workspace) return $;
      const userChanged =
        $.model.workspaceLoaded &&
        (workspace.currentUserId !== $.model.workspace.currentUserId ||
          workspace.auth.mode !== $.model.workspace.auth.mode);
      const base = userChanged ? { ...$.model, ...SESSION_RESET_STATE } : $.model;
      const evolved = $.evolve({
        ...(userChanged ? SESSION_RESET_STATE : {}),
        ...loadedWorkspace(base, workspace),
      });
      const cleared = userChanged ? evolved.run(persistLastGroupId("")) : evolved;
      const shown = clearErrorToast($, cleared);
      return shouldAutoSync(base, workspace)
        ? shown.run(matchBackground(AutoSyncGroups.make()))
        : shown;
    },
    SyncedSessionError: ($, { reason }) => {
      if (reason === null) return $;
      const signedOutWorkspace = {
        ...emptyWorkspace,
        auth: { ...$.model.workspace.auth, mode: "unauthenticated" as const },
      };
      return $.evolve({
        ...SESSION_RESET_STATE,
        workspace: signedOutWorkspace,
        error: reason,
      }).run(
        SessionErrorAtom.set(null),
        WorkspaceAtom.set(signedOutWorkspace),
        persistLastGroupId(""),
        signOutQuietly(),
        errorToast(reason),
      );
    },
    SkippedToContent: ($) =>
      $.run(HtmlCommand.focus(MainContent, () => GroupLedgerMessage.FocusedContent())),
    FocusedContent: ($) => $,
    PressedEscape: ($) => {
      const prevId = $.model.selectedEntryId;
      if (prevId === null) return $;
      const closed = $.evolve({ selectedEntryId: null });
      return $.model.wideScreen
        ? closed.run(
            HtmlCommand.focus(ExpenseRowButton.at(prevId), () =>
              GroupLedgerMessage.FocusedContent(),
            ),
          )
        : closed;
    },
    PressedSearchShortcut: ($) => {
      if (
        !$.model.shortcuts ||
        $.model.dialog !== null ||
        !$.model.workspaceLoaded ||
        $.model.workspace.auth.mode === "unauthenticated" ||
        $.model.workspace.currentUser.needsDisplayName === true ||
        $.model.route._tag === "Groups" ||
        (!$.model.wideScreen && $.model.route._tag === "Home") ||
        isNonGroupRoute($.model.route)
      ) {
        return $;
      }
      return $.run(HtmlCommand.focus(LedgerSearchInput, () => GroupLedgerMessage.FocusedContent()));
    },
    SelectedEntry: ($, { entryId }) => {
      const prevId = $.model.selectedEntryId;
      const nextId = prevId === entryId ? null : entryId;
      const next = $.evolve({ selectedEntryId: nextId });
      if (!$.model.wideScreen) return next;
      if (nextId !== null) {
        return next.run(
          HtmlCommand.focus(ExpenseDetailBack, () => GroupLedgerMessage.FocusedContent()),
        );
      }
      if (prevId !== null) {
        return next.run(
          HtmlCommand.focus(ExpenseRowButton.at(prevId), () => GroupLedgerMessage.FocusedContent()),
        );
      }
      return next;
    },
    ChangedLedgerFilter: ($, { filter }) => $.evolve({ ledgerFilter: filter }),
    ToggledLedgerFilters: ($) => $.evolve({ ledgerFiltersOpen: !$.model.ledgerFiltersOpen }),
    ToggledMobileBalancesSheet: ($, { open }) => $.evolve({ mobileBalancesOpen: open }),
    OpenedAddModal: ($) => {
      if (
        // The "n" shortcut also fires while another dialog is open.
        $.model.dialog !== null ||
        !$.model.workspaceLoaded ||
        $.model.workspace.auth.mode === "unauthenticated" ||
        $.model.workspace.currentUser.needsDisplayName === true ||
        $.model.workspace.groups.length === 0 ||
        $.model.route._tag === "Groups" ||
        (!$.model.wideScreen && $.model.route._tag === "Home") ||
        isNonGroupRoute($.model.route)
      ) {
        return $;
      }
      const { workspace, route, lastUsedGroupId, wideScreen } = $.model;
      const group = activeGroupForRoute(workspace, route, lastUsedGroupId, wideScreen);
      if (group === undefined) return $;
      return $.evolve({
        dialog: OpenDialog.AddExpense({ groupId: group.groupId }),
        error: null,
      });
    },
    PickedExpenseGroup: ($, { groupId }) =>
      $.evolve({ dialog: OpenDialog.AddExpense({ groupId }) }),
    OpenedEditModal: ($, { entryId }) =>
      $.evolve({ dialog: OpenDialog.EditEntry({ entryId }), error: null }),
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
          ? matchWorkspace(
              DeleteOfflineSettlement.make({ groupId: target.groupId, settlementId: target.id }),
              { id: `entry-deleted:${target.id}`, title: messages.entry.paymentDeleted },
            )
          : matchWorkspace(
              DeleteOfflineExpense.make({ groupId: target.groupId, expenseId: target.id }),
              { id: `entry-deleted:${target.id}`, title: messages.entry.expenseDeleted },
            ),
      );
    },
    OpenedCreateGroupModal: ($) => $.evolve({ dialog: OpenDialog.CreateGroup(), error: null }),
    OpenedJoinByCodeModal: ($) => $.evolve({ dialog: OpenDialog.JoinByCode(), error: null }),
    SubmittedJoinByCode: ($, { code }) =>
      $.evolve({ dialog: null, error: null }).run(
        AppNavigation.Join.push({ params: { code } }).pipe(Command.asNoop),
      ),
    CreatedGroupSucceeded: ($, { groupId }) => {
      const base = $.evolve({
        lastUsedGroupId: groupId,
        dialog: null,
        error: null,
        // This can arrive before the workspace that holds the group.
        changedSinceRefresh: true,
      }).run(
        pushGroupCommand(groupId),
        toastSuccess(`group-created:${groupId}`, messages.groups.created),
      );
      return clearErrorToast(
        $,
        groupId !== $.model.lastUsedGroupId ? base.run(persistLastGroupId(groupId)) : base,
      );
    },
    OpenedInviteModal: ($, { groupId }) =>
      $.evolve({ dialog: OpenDialog.Invite({ groupId }), error: null }),
    OpenedGroupSettingsModal: ($, { groupId }) =>
      $.evolve({ dialog: OpenDialog.ManageGroup({ groupId }), error: null }),
    SubmittedRenameGroup: ($, args) =>
      $.evolve({ error: null }).run(matchWorkspace(RenameGroup.make(args))),
    SubmittedRemoveMember: ($, args) =>
      $.evolve({ error: null }).run(
        RemoveGroupMember.make(args).pipe(
          Command.match({
            onSuccess: ({ workspace, removedSelf, groupDeleted }) =>
              removedSelf || groupDeleted
                ? GroupLedgerMessage.LeftOrDeletedGroup({ workspace, groupId: args.groupId })
                : GroupLedgerMessage.SucceededWorkspace({ workspace }),
            onFailure: toFailureMsg,
          }),
        ),
      ),
    SubmittedDeleteGroup: ($, args) =>
      $.evolve({ error: null }).run(
        DeleteGroup.make(args).pipe(
          Command.match({
            onSuccess: (workspace) =>
              GroupLedgerMessage.LeftOrDeletedGroup({ workspace, groupId: args.groupId }),
            onFailure: toFailureMsg,
          }),
        ),
      ),
    LeftOrDeletedGroup: ($, { workspace, groupId }) => {
      const { dialog, lastUsedGroupId, route } = $.model;
      const onScreen =
        (dialog?._tag === "ManageGroup" && dialog.groupId === groupId) ||
        (route._tag === "Group" && route.params.groupId === groupId) ||
        (route._tag === "Home" && lastUsedGroupId === groupId);
      if (!onScreen) {
        return clearErrorToast(
          $,
          $.evolve(loadedWorkspace($.model, workspace)).run(WorkspaceAtom.set(workspace)),
        );
      }
      const nextGroupId = workspace.groups[0]?.groupId ?? "";
      const base = $.evolve({
        ...groupTransition(workspace, nextGroupId),
        dialog: null,
        selectedEntryId: null,
      }).run(
        WorkspaceAtom.set(workspace),
        nextGroupId ? pushGroupCommand(nextGroupId) : AppNavigation.All.push().pipe(Command.asNoop),
      );
      return clearErrorToast(
        $,
        nextGroupId !== $.model.lastUsedGroupId ? base.run(persistLastGroupId(nextGroupId)) : base,
      );
    },
    OpenedImportSplitwiseModal: ($, { groupId }) =>
      $.evolve({ dialog: OpenDialog.ImportSplitwise({ groupId }), error: null }),
    ImportedSplitwiseSucceeded: ($, { groupId }) => {
      const base = $.evolve({
        lastUsedGroupId: groupId,
        dialog: null,
        error: null,
        changedSinceRefresh: true,
      }).run(pushGroupCommand(groupId));
      return clearErrorToast(
        $,
        groupId !== $.model.lastUsedGroupId ? base.run(persistLastGroupId(groupId)) : base,
      );
    },
    RequestedSettleGroup: ($, { groupId, withUserId }) =>
      $.evolve({
        dialog: OpenDialog.SettleUp({ groupId, withUserId }),
        mobileBalancesOpen: false,
        error: null,
      }),
    SubmittedSettleUp: ($, args) =>
      $.evolve({ dialog: null, error: null }).run(
        matchWorkspace(RecordSettlement.make(args), {
          id: "settlement-recorded",
          title: messages.settleUp.recorded,
        }),
      ),
    SubmittedEditSettlement: ($, { groupId, settlementId, amountMinor }) => {
      const entry = findEntry($.model.workspace, settlementId);
      const closed = $.evolve({ dialog: null, error: null });
      return entry?.amountMinor === amountMinor
        ? closed
        : closed.run(
            matchWorkspace(UpdateOfflineSettlement.make({ groupId, settlementId, amountMinor }), {
              id: `settlement-updated:${settlementId}`,
              title: messages.settleUp.updated,
            }),
          );
    },
    OpenedScheduledModal: ($, { groupId }) =>
      $.evolve({
        dialog: OpenDialog.Scheduled({ groupId }),
        mobileBalancesOpen: false,
        error: null,
      }),
    SubmittedScheduleChange: ($, { change }) =>
      $.evolve({ error: null }).run(makeScheduleChange(change)),
    SavedScheduledSettlement: ($, { workspace, schedule, materializedCount, verb }) => {
      const next = clearErrorToast(
        $,
        $.evolve(loadedWorkspace($.model, workspace)).run(WorkspaceAtom.set(workspace)),
      );
      return materializedCount > 0
        ? next.run(
            toastSuccess(
              `sched-${verb}-${schedule.id}`,
              verb === "saved"
                ? messages.schedules.settlementSaved(materializedCount)
                : messages.schedules.settlementUpdated(materializedCount),
            ),
          )
        : next;
    },
    SavedRecurringExpense: ($, { workspace, recurringExpense, materializedCount }) => {
      const next = clearErrorToast(
        $,
        $.evolve(loadedWorkspace($.model, workspace)).run(WorkspaceAtom.set(workspace)),
      );
      return materializedCount > 0
        ? next.run(recurringSavedToast(recurringExpense, materializedCount))
        : next;
    },
    OpenedRecurringExpenseForm: ($, { groupId, editing }) =>
      $.evolve({ dialog: OpenDialog.RecurringExpense({ groupId, editing }), error: null }),
    SavedExpenseDialog: ($, { groupId }) => {
      const base = $.evolve({ dialog: null, lastUsedGroupId: groupId, error: null }).run(
        pushGroupCommand(groupId),
      );
      return groupId !== $.model.lastUsedGroupId ? base.run(persistLastGroupId(groupId)) : base;
    },
    ClosedDialog: ($) => $.evolve({ dialog: null, error: null }),
    ClickedSplitBank: ($, { bankId }) => {
      const [only, ...others] = $.model.workspace.groups;
      if (only === undefined || others.length > 0) {
        return $.evolve({ dialog: OpenDialog.SplitBank({ bankId }), error: null });
      }
      const transaction = $.model.workspace.bankInbox.find((row) => row.id === bankId);
      if (transaction === undefined) return $;
      return $.evolve({
        dialog: OpenDialog.SplitBankExpense({ transaction, groupId: only.groupId }),
        error: null,
      });
    },
    PickedSplitBankGroup: ($, { bankId, groupId }) => {
      const transaction = $.model.workspace.bankInbox.find((row) => row.id === bankId);
      if (transaction === undefined) return $.evolve({ dialog: null });
      const base = $.evolve({
        dialog: OpenDialog.SplitBankExpense({ transaction, groupId }),
        lastUsedGroupId: groupId,
        error: null,
      });
      return groupId !== $.model.lastUsedGroupId ? base.run(persistLastGroupId(groupId)) : base;
    },
    ClickedDismissBank: ($, { bankId }) =>
      $.evolve({ error: null }).run(
        DismissBankTx.make({ bankId }).pipe(
          Command.match({
            onSuccess: (workspace) =>
              GroupLedgerMessage.DismissedBankSucceeded({ workspace, bankId }),
            onFailure: toFailureMsg,
          }),
        ),
      ),
    DismissedBankSucceeded: ($, { workspace, bankId }) => {
      const row = $.model.workspace.bankInbox.find((tx) => tx.id === bankId);
      const next = clearErrorToast(
        $,
        $.evolve(loadedWorkspace($.model, workspace)).run(WorkspaceAtom.set(workspace)),
      );
      const shown = row
        ? next.run(
            ShowToast.make({
              action: {
                _tag: "add",
                id: `bank-dismissed:${bankId}`,
                title: messages.inbox.markedNotShared(row.merchant),
                type: "info",
                timeout: 10_000,
              },
            }),
          )
        : next;
      return shouldAutoSync($.model, workspace)
        ? shown.run(matchBackground(AutoSyncGroups.make()))
        : shown;
    },
    UndidDismissBank: ($, { bankId }) =>
      $.evolve({ error: null }).run(
        matchWorkspace(RestoreBankTx.make({ bankId })),
        toastClose(`bank-dismissed:${bankId}`),
      ),
    RequestedImportBankStatement: ($, args) =>
      $.evolve({ error: null }).run(
        ImportBankStatement.make(args).pipe(
          Command.match({
            onSuccess: (res) => GroupLedgerMessage.ImportedBankStatementSucceeded(res),
            onFailure: toFailureMsg,
          }),
        ),
      ),
    ImportedBankStatementSucceeded: (
      $,
      { workspace, bankName, importedCount, duplicateCount, skippedCount },
    ) => {
      const parts = [messages.inbox.imported(importedCount, bankName)];
      if (duplicateCount > 0) parts.push(messages.inbox.duplicates(duplicateCount));
      if (skippedCount > 0) parts.push(messages.inbox.skipped(skippedCount));
      return clearErrorToast(
        $,
        $.evolve(loadedWorkspace($.model, workspace)).run(
          WorkspaceAtom.set(workspace),
          toastSuccess("bank-import-result", parts.join(" · ")),
        ),
      );
    },
    RequestedSendEmailOtp: ($, args) =>
      $.evolve({ error: null }).run(
        SendEmailOtp.make(args).pipe(
          Command.match({
            onSuccess: () => GroupLedgerMessage.SentEmailOtpSucceeded({ email: args.email.trim() }),
            onFailure: toFailureMsg,
          }),
        ),
      ),
    SentEmailOtpSucceeded: ($, { email }) => $.evolve({ pendingSignInEmail: email, error: null }),
    RequestedVerifyEmailOtp: ($, { email, otp }) =>
      $.evolve({ error: null }).run(matchWorkspace(VerifyEmailOtp.make({ email, otp }))),
    ResetSignInEmail: ($) => $.evolve({ pendingSignInEmail: null, error: null }),
    SubmittedAddMember: ($, args) =>
      $.evolve({ error: null }).run(matchWorkspace(AddMemberByEmail.make(args))),
    SubmittedDisplayName: ($, args) =>
      $.evolve({ error: null }).run(matchWorkspace(UpdateDisplayName.make(args))),
    ClickedSignOut: ($) =>
      $.evolve(SESSION_RESET_STATE).run(persistLastGroupId(""), matchWorkspace(SignOut.make())),
    RequestedJoinInvite: ($, args) =>
      $.evolve({ error: null }).run(
        JoinGroupByInvite.make(args).pipe(
          Command.match({
            onSuccess: (res) => GroupLedgerMessage.JoinedGroupSucceeded(res),
            onFailure: toFailureMsg,
          }),
        ),
      ),
    JoinedGroupSucceeded: ($, { workspace, groupId }) => {
      const base = $.evolve(groupTransition(workspace, groupId)).run(
        WorkspaceAtom.set(workspace),
        pushGroupCommand(groupId),
      );
      return clearErrorToast(
        $,
        groupId !== $.model.lastUsedGroupId ? base.run(persistLastGroupId(groupId)) : base,
      );
    },
    ClickedDismissFailedSync: ($, args) =>
      $.evolve({ error: null }).run(matchWorkspace(DismissFailedSync.make(args))),
    ClickedSync: ($) => {
      if (!$.model.online) return $;
      return clearErrorToast(
        $,
        $.evolve({ error: null }).run(matchWorkspace(SyncAllGroups.make())),
      );
    },
    FocusedWindow: ($) => {
      if (!canBackgroundRefresh($.model)) return $;
      if (isPollPaused($.model) && $.model.visible) return $.evolve(attended($.model));
      if ($.model.workspace.totalPendingCount > 0) {
        return $.run(matchBackground(AutoSyncGroups.make()));
      }
      if (isFresh($.model, $.queries.poll.waiting)) return $;
      return $.evolve({ refreshing: true }).run(matchBackground(RefreshWorkspace.make()));
    },
    PolledWorkspaceSucceeded: ($, { workspace }) =>
      clearErrorToast(
        $,
        $.evolve(refreshedWorkspace($.model, workspace)).run(WorkspaceAtom.set(workspace)),
      ),
    AutoSynced: ($, { workspace }) =>
      clearErrorToast(
        $,
        $.evolve(refreshedWorkspace($.model, workspace)).run(WorkspaceAtom.set(workspace)),
      ),
    BackgroundRefreshFailed: ($) => $.evolve({ refreshing: false }),
    RefreshAged: ($) => $.evolve({ recentRefresh: null }),
    RetriedWorkspaceLoad: ($) =>
      clearErrorToast($, $.evolve({ error: null }).run(matchWorkspace(LoadWorkspace.make()))),
    ReloadedPage: ($) => {
      if (typeof globalThis.window !== "undefined") {
        globalThis.window.location.reload();
      }
      return $;
    },
    SucceededWorkspace: ($, { workspace, toast }) => {
      const next = $.evolve(loadedWorkspace($.model, workspace)).run(WorkspaceAtom.set(workspace));
      const toasted = toast ? next.run(toastSuccess(toast.id, toast.title)) : next;
      const shown = clearErrorToast($, toasted);
      return shouldAutoSync($.model, workspace)
        ? shown.run(matchBackground(AutoSyncGroups.make()))
        : shown;
    },
    FailedWorkspace: ($, { reason }) => $.evolve({ error: reason }).run(errorToast(reason)),
    SessionExpired: ($, { reason }) => {
      const signedOutWorkspace = {
        ...emptyWorkspace,
        auth: { ...$.model.workspace.auth, mode: "unauthenticated" as const },
      };
      return $.evolve({
        ...SESSION_RESET_STATE,
        workspace: signedOutWorkspace,
        error: reason,
      }).run(
        WorkspaceAtom.set(signedOutWorkspace),
        persistLastGroupId(""),
        signOutQuietly(),
        errorToast(reason),
      );
    },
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
  PressedUndo: { bankId: Schema.String },
});

const renderCrashFallback = (h: Html.H<typeof ShellMessage.Type>, cause: Cause.Cause<unknown>) =>
  CenteredPage(h, {
    gap: "md",
    children: [
      Heading(h, { level: 1, children: messages.loading.crashTitle }),
      Text(h, {
        as: "p",
        children: messages.loading.crashMessage,
      }),
      Button(h, {
        variant: "primary",
        fullWidth: true,
        onPress: ShellMessage.Reloaded(),
        children: messages.loading.reloadPage,
      }),
      h.details
        .class("text-small text-text-secondary")
        .children(
          h.summary.class("cursor-pointer py-2").children(messages.loading.technicalDetails),
          h.pre
            .class("max-h-60 overflow-auto whitespace-pre-wrap break-words")
            .children(Cause.pretty(cause)),
        ),
    ],
  });

const GroupLedgerShell = Html.component({
  name: "GroupLedgerShell",
  props: Schema.Struct(shellProps),
  model: Schema.Struct({ undoneDismissal: Schema.UndefinedOr(UndoneDismissal) }),
  message: ShellMessage,
}).make({
  init: () => ({ undoneDismissal: undefined }),
  update: {
    Reloaded: ($) => {
      if (typeof globalThis.window !== "undefined") {
        globalThis.window.location.reload();
      }
      return $.model;
    },
    PressedUndo: ($, { bankId }) => ({
      undoneDismissal: { bankId, count: ($.model.undoneDismissal?.count ?? 0) + 1 },
    }),
  },
  view: (h, model) =>
    ToastProvider(h, {
      props: { timeout: 6000 },
      view: (toastProvider) =>
        h.div.children(
          ToasterRelay(h, {}),
          GroupLedgerNoDeps(h, {
            key: "ledger",
            props: { ...h.props, undoneDismissal: model.undoneDismissal },
            fallback: (failure) => renderCrashFallback(h, failure.cause),
          }),
          ToastViewport(h, {
            provider: toastProvider,
            actionFor: (toastId) => {
              const bankId = dismissedBankId(toastId);
              return bankId === undefined
                ? undefined
                : { label: messages.actions.undo, onPress: ShellMessage.PressedUndo({ bankId }) };
            },
          }),
        ),
    }),
});

const ServicesLayer = Layer.mergeAll(LedgerCommandsLayer, LedgerQueriesLayer).pipe(
  Layer.provide(ExpenseSync.layerWasm),
  Layer.provideMerge(Toaster.layer),
);

export const AppFeaturesLayer = Layer.mergeAll(
  ScheduledDialogFeature.toLayer(ScheduledDialog),
  ImportSplitwiseFeature.toLayer(ImportSplitwiseDialog),
  ReceiptItemAssignerFeature.toLayer(ReceiptItemAssigner),
  SettingsViewFeature.toLayer(SettingsView),
);

export const GroupLedger = GroupLedgerShell.pipe(
  Component.provide(Layer.provideMerge(AppFeaturesLayer, ServicesLayer)),
);
