import { Command, Component, Head, Router, Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlCommand, HtmlHead, HtmlSubscription } from "@effect/ui/html";
import { Toaster, ToasterRelay, ToastProvider } from "@effect/ui-kit";
import { Cause, Layer, Schema, Stream } from "effect";
import {
  AddMemberByEmail,
  ApplyReceiptSplit,
  AutoSyncGroups,
  CreateGroup,
  CreateGroupInvite,
  CreateRecurringExpense,
  CreateScheduledSettlement,
  DeleteAccount,
  DeleteGroup,
  DeleteOfflineExpense,
  DeleteOfflineSettlement,
  DeleteRecurringExpense,
  DeleteScheduledSettlement,
  DismissBankTx,
  DismissFailedSync,
  ExportAccountData,
  GroupLedgerMessage,
  ImportBankStatement,
  ImportSplitwise,
  JoinGroupByInvite,
  LedgerCommandsLayer,
  ListGroupInvites,
  ListRecurringExpenses,
  ListScheduledSettlements,
  LoadReceiptPreview,
  LoadWorkspace,
  PersistShortcuts,
  PersistTheme,
  PreviewSplitwise,
  RecordOfflineExpense,
  RecordSettlement,
  RefreshWorkspace,
  RemoveGroupMember,
  RenameGroup,
  ReparseReceipt,
  RestoreBankTx,
  RevokeGroupInvite,
  SendEmailOtp,
  SignOut,
  SwitchDevUser,
  SyncAllGroups,
  ThemePreference,
  UpdateDisplayName,
  UpdateOfflineExpense,
  UpdateOfflineSettlement,
  UpdateRecurringExpense,
  UpdateScheduledSettlement,
  UploadReceipt,
  VerifyEmailOtp,
} from "#/commands/WorkspaceCommands.ts";
import {
  activeGroupForRoute,
  backgroundRefresh,
  bankRateCommands,
  canBackgroundRefresh,
  clearErrorToast,
  closeDismissedToast,
  closeIf,
  closeWorkspaceErrorToast,
  countOf,
  dayRateCommands,
  dismissedBankId,
  dismissedToast,
  documentTitleFor,
  errorToast,
  GroupLedgerModel,
  groupTransition,
  isDataRoute,
  isNonGroupRoute,
  loadedWorkspace,
  NO_LEDGER_FILTER_STATE,
  OpenDialog,
  pushGroupCommand,
  recurringSavedToast,
  SESSION_RESET_STATE,
  shouldAutoSync,
  successToast,
  withRecurring,
  withSchedules,
} from "#/components/groupLedger/model.ts";
import {
  MainContent,
  renderCompleteProfileView,
  renderSignInView,
  renderWorkspaceShell,
} from "#/components/groupLedger/views.ts";
import { LoadingFrostOverlay } from "#/components/LoadingWorkspace.ts";
import { AppNavigation, AppRoute } from "#/routes.ts";
import { debtsToSettle, emptyWorkspace, findEntry, findGroup } from "#/state/ledgerSelectors.ts";
import { Button, CenteredPage, Heading, Text, ToastViewport } from "#/ui/index.ts";

/** A press of Undo on a toast; `count` tells two presses for the same row apart. */
const UndoneDismissal = Schema.Struct({ bankId: Schema.String, count: Schema.Number });

const shellProps = {
  route: AppRoute,
  initialTheme: Schema.optional(ThemePreference),
  initialShortcuts: Schema.optional(Schema.Boolean),
};

const openScheduled = (groupId: string) => ({
  dialog: OpenDialog.Scheduled({ groupId, schedules: [], recurring: [] }),
  error: null,
});

const listScheduledCommands = (groupId: string) => [
  ListScheduledSettlements.make({ groupId }),
  ListRecurringExpenses.make({ groupId }),
];

const GroupLedgerDef = Html.component({
  name: "GroupLedger",
  props: Schema.Struct({
    ...shellProps,
    // The shell draws the toasts, and can only reach the ledger through its props.
    undoneDismissal: Schema.optional(UndoneDismissal),
  }),
  model: GroupLedgerModel,
  message: GroupLedgerMessage,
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
      wideScreen: true,
      lastUsedGroupId: $.props.route._tag === "Group" ? $.props.route.params.groupId : "",
      mobileBalancesOpen: false,
      selectedEntryId: null,
      ...NO_LEDGER_FILTER_STATE,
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
    // What is saved on the device shows first, so the server is asked as soon as it is on screen.
    ...(canBackgroundRefresh(model)
      ? [Subscription.make("refresh-on-open", Stream.succeed(GroupLedgerMessage.PolledWorkspace()))]
      : []),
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
      ...(model.shortcuts ? [{ key: "n", message: GroupLedgerMessage.OpenedAddModal() }] : []),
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
      const evolved = $.evolve({
        ...NO_LEDGER_FILTER_STATE,
        route,
        navigated: true,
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
      return clearErrorToast($, next);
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
    ChangedWideScreen: ($, { wideScreen }) => $.evolve({ wideScreen }),
    SelectedTheme: ($, { theme }) =>
      $.evolve({ theme }).run(PersistTheme.make({ theme }).pipe(Command.asNoop)),
    ToggledShortcuts: ($, { enabled }) =>
      $.evolve({ shortcuts: enabled }).run(PersistShortcuts.make({ enabled }).pipe(Command.asNoop)),
    SkippedToContent: ($) =>
      $.run(HtmlCommand.focus(MainContent, () => GroupLedgerMessage.FocusedContent())),
    FocusedContent: ($) => $,
    SelectedEntry: ($, { entryId }) =>
      $.evolve({
        selectedEntryId: $.model.selectedEntryId === entryId ? null : entryId,
        receiptPreview: null,
        manualItemizerEntryId: null,
      }),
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
    RequestedUploadReceipt: ($, args) =>
      $.evolve({ error: null, receiptPreview: null }).run(UploadReceipt.make(args)),
    RequestedReparseReceipt: ($, args) => $.evolve({ error: null }).run(ReparseReceipt.make(args)),
    RequestedLoadReceiptPreview: ($, args) =>
      $.evolve({ error: null }).run(LoadReceiptPreview.make(args)),
    LoadedReceiptPreview: ($, { preview }) => $.evolve({ receiptPreview: preview, error: null }),
    ClearedReceiptPreview: ($) => $.evolve({ receiptPreview: null }),
    OpenedManualItemizer: ($, { entryId }) => $.evolve({ manualItemizerEntryId: entryId }),
    SubmittedReceiptSplit: ($, payload) =>
      $.evolve({ manualItemizerEntryId: null, error: null }).run(ApplyReceiptSplit.make(payload)),
    OpenedCreateGroupModal: ($) => $.evolve({ dialog: OpenDialog.CreateGroup(), error: null }),
    SubmittedCreateGroup: ($, { name, baseCurrency }) =>
      $.evolve({ error: null }).run(CreateGroup.make({ name, baseCurrency })),
    CreatedGroupSucceeded: ($, { workspace, groupId }) => {
      return clearErrorToast(
        $,
        $.evolve({
          ...groupTransition(workspace, groupId),
          dialog: closeIf($.model.dialog, "CreateGroup"),
        }).run(pushGroupCommand(groupId)),
      );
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
    SubmittedRenameGroup: ($, args) => $.evolve({ error: null }).run(RenameGroup.make(args)),
    RequestedRemoveMember: ($, args) => $.evolve({ error: null }).run(RemoveGroupMember.make(args)),
    RemovedMemberSucceeded: ($, { workspace, removedSelf, groupDeleted }) => {
      if (removedSelf || groupDeleted) {
        const nextGroupId = workspace.groups[0]?.groupId ?? "";
        return clearErrorToast(
          $,
          $.evolve({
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
          ),
        );
      }
      return clearErrorToast($, $.evolve({ workspace, error: null }));
    },
    RequestedRevokeInvite: ($, args) => $.evolve({ error: null }).run(RevokeGroupInvite.make(args)),
    RevokedInviteSucceeded: ($, { groupId, code }) => {
      const { dialog } = $.model;
      if (dialog?._tag !== "ManageGroup" || dialog.groupId !== groupId) return $;
      return clearErrorToast(
        $,
        $.evolve({
          dialog: { ...dialog, invites: dialog.invites.filter((inv) => inv.code !== code) },
          error: null,
        }),
      );
    },
    RequestedDeleteGroup: ($, args) => $.evolve({ error: null }).run(DeleteGroup.make(args)),
    DeletedGroupSucceeded: ($, { workspace }) => {
      const nextGroupId = workspace.groups[0]?.groupId ?? "";
      return clearErrorToast(
        $,
        $.evolve({
          ...groupTransition(workspace, nextGroupId),
          dialog: closeIf($.model.dialog, "ManageGroup"),
          selectedEntryId: null,
        }).run(
          nextGroupId
            ? pushGroupCommand(nextGroupId)
            : AppNavigation.All.push().pipe(Command.asNoop),
        ),
      );
    },
    RequestedCreateInvite: ($, args) => $.evolve({ error: null }).run(CreateGroupInvite.make(args)),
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
    RequestedAddMemberByEmail: ($, args) =>
      $.evolve({ error: null }).run(AddMemberByEmail.make(args)),
    RequestedJoinInvite: ($, args) => $.evolve({ error: null }).run(JoinGroupByInvite.make(args)),
    JoinedGroupSucceeded: ($, { workspace, groupId }) => {
      return clearErrorToast(
        $,
        $.evolve(groupTransition(workspace, groupId)).run(pushGroupCommand(groupId)),
      );
    },
    SelectedDevUser: ($, args) => $.evolve(SESSION_RESET_STATE).run(SwitchDevUser.make(args)),
    ClickedSignIn: ($) => {
      if ($.model.workspace.auth.neonAuthEnabled) {
        return $.evolve(SESSION_RESET_STATE).run(SignOut.make());
      }
      return $;
    },
    RequestedSendEmailOtp: ($, args) => $.evolve({ error: null }).run(SendEmailOtp.make(args)),
    SentEmailOtpSucceeded: ($, { email }) => $.evolve({ pendingSignInEmail: email, error: null }),
    RequestedVerifyEmailOtp: ($, { email, otp }) =>
      $.evolve({ error: null }).run(VerifyEmailOtp.make({ email, otp })),
    ResetSignInEmail: ($) => $.evolve({ pendingSignInEmail: null, error: null }),
    SubmittedDisplayName: ($, args) => $.evolve({ error: null }).run(UpdateDisplayName.make(args)),
    ClickedExportAccount: ($) => $.evolve({ error: null }).run(ExportAccountData.make()),
    ExportedAccountSucceeded: ($) =>
      $.evolve({ error: null }).send(
        ToastProvider,
        successToast("account-exported", "Account data exported"),
      ),
    RequestedDeleteAccount: ($) => $.evolve({ dialog: OpenDialog.DeleteAccount(), error: null }),
    ConfirmedDeleteAccount: ($) =>
      $.evolve({ dialog: null, error: null }).run(DeleteAccount.make()),
    DeletedAccountSucceeded: ($, { workspace }) =>
      $.evolve({
        ...SESSION_RESET_STATE,
        workspace,
      })
        .run(AppNavigation.Home.push().pipe(Command.asNoop))
        .send(ToastProvider, successToast("account-deleted", "Account deleted")),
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
    SubmittedSettleUp: ($, args) =>
      $.evolve({ dialog: null, error: null }).run(RecordSettlement.make(args)),
    SubmittedEditSettlement: ($, { groupId, settlementId, amountMinor }) => {
      const entry = findEntry($.model.workspace, settlementId);
      const closed = $.evolve({ dialog: null, error: null });
      return entry?.amountMinor === amountMinor
        ? closed
        : closed.run(UpdateOfflineSettlement.make({ groupId, settlementId, amountMinor }));
    },
    OpenedScheduledModal: ($, { groupId }) =>
      $.evolve({
        ...openScheduled(groupId),
        mobileBalancesOpen: false,
      }).run(...listScheduledCommands(groupId)),
    OpenedRecurringExpenseForm: ($, { groupId, editing }) => {
      const group = findGroup($.model.workspace, groupId);
      return $.evolve({
        dialog: OpenDialog.RecurringExpense({ groupId, editing }),
        error: null,
      }).run(
        ...(group && editing
          ? dayRateCommands(editing.currency, group.baseCurrency, editing.startDate)
          : []),
      );
    },
    LoadedRecurringExpenses: ($, { groupId, recurring }) =>
      $.evolve({ dialog: withRecurring($.model.dialog, groupId, () => recurring) }),
    SubmittedCreateRecurringExpense: ($, payload) =>
      $.evolve({ error: null }).run(CreateRecurringExpense.make(payload)),
    CreatedRecurringExpenseSucceeded: (
      $,
      { workspace, groupId, recurringExpense, materializedCount },
    ) => {
      const toast = recurringSavedToast(recurringExpense, materializedCount);
      const { dialog } = $.model;
      if (dialog?._tag === "RecurringExpense") {
        const next = $.evolve({ workspace, ...openScheduled(groupId) })
          .run(...listScheduledCommands(groupId))
          .send(ToastProvider, toast);
        return clearErrorToast($, next);
      }
      const next = $.evolve({ workspace, dialog: closeIf(dialog, "AddExpense"), error: null })
        .run(pushGroupCommand(groupId))
        .send(ToastProvider, toast);
      return clearErrorToast($, next);
    },
    SubmittedUpdateRecurringExpense: ($, payload) =>
      $.evolve({ error: null }).run(UpdateRecurringExpense.make(payload)),
    UpdatedRecurringExpenseSucceeded: (
      $,
      { workspace, groupId, recurringExpense, materializedCount },
    ) => {
      const { dialog } = $.model;
      if (dialog?._tag === "RecurringExpense") {
        const next = $.evolve({ workspace, ...openScheduled(groupId) })
          .run(...listScheduledCommands(groupId))
          .send(ToastProvider, recurringSavedToast(recurringExpense, materializedCount));
        return clearErrorToast($, next);
      }
      const replaced = withRecurring(dialog, groupId, (all) =>
        all.map((r) => (r.id === recurringExpense.id ? recurringExpense : r)),
      );
      const next = $.evolve({ workspace, dialog: replaced, error: null });
      return clearErrorToast(
        $,
        materializedCount > 0
          ? next.send(ToastProvider, recurringSavedToast(recurringExpense, materializedCount))
          : next,
      );
    },
    RequestedDeleteRecurringExpense: ($, args) =>
      $.evolve({ error: null }).run(DeleteRecurringExpense.make(args)),
    DeletedRecurringExpenseSucceeded: ($, { workspace, groupId, recurringExpenseId }) => {
      const dialog = withRecurring($.model.dialog, groupId, (all) =>
        all.filter((r) => r.id !== recurringExpenseId),
      );
      return clearErrorToast($, $.evolve({ workspace, dialog, error: null }));
    },
    LoadedScheduledSettlements: ($, { groupId, schedules }) =>
      $.evolve({ dialog: withSchedules($.model.dialog, groupId, () => schedules) }),
    SubmittedCreateScheduledSettlement: ($, payload) =>
      $.evolve({ error: null }).run(CreateScheduledSettlement.make(payload)),
    CreatedScheduledSettlementSucceeded: (
      $,
      { workspace, groupId, schedule, materializedCount },
    ) => {
      const dialog = withSchedules($.model.dialog, groupId, (all) => [schedule, ...all]);
      const next = $.evolve({ workspace, dialog, error: null });
      return clearErrorToast(
        $,
        materializedCount > 0
          ? next.send(
              ToastProvider,
              successToast(
                `sched-created-${schedule.id}`,
                `Scheduled settlement saved · ${countOf(materializedCount, "payment")} recorded`,
              ),
            )
          : next,
      );
    },
    SubmittedUpdateScheduledSettlement: ($, payload) =>
      $.evolve({ error: null }).run(UpdateScheduledSettlement.make(payload)),
    UpdatedScheduledSettlementSucceeded: (
      $,
      { workspace, groupId, schedule, materializedCount },
    ) => {
      const dialog = withSchedules($.model.dialog, groupId, (all) =>
        all.map((s) => (s.id === schedule.id ? schedule : s)),
      );
      const next = $.evolve({ workspace, dialog, error: null });
      return clearErrorToast(
        $,
        materializedCount > 0
          ? next.send(
              ToastProvider,
              successToast(
                `sched-updated-${schedule.id}`,
                `Scheduled settlement updated · ${countOf(materializedCount, "payment")} recorded`,
              ),
            )
          : next,
      );
    },
    RequestedDeleteScheduledSettlement: ($, args) =>
      $.evolve({ error: null }).run(DeleteScheduledSettlement.make(args)),
    DeletedScheduledSettlementSucceeded: ($, { workspace, groupId, scheduleId }) => {
      const dialog = withSchedules($.model.dialog, groupId, (all) =>
        all.filter((s) => s.id !== scheduleId),
      );
      return clearErrorToast($, $.evolve({ workspace, dialog, error: null }));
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
        `Imported ${countOf(summary.expenses, "expense")} and ${countOf(summary.settlements, "payment")} from Splitwise`,
      ];
      if (summary.already_recorded > 0) parts.push(`${summary.already_recorded} already here`);
      const next = $.evolve({ workspace, dialog: null, error: null })
        .send(ToastProvider, successToast("splitwise-import-result", parts.join(" · ")))
        .run(AppNavigation.Group.push({ params: { groupId } }).pipe(Command.asNoop));
      const synced = shouldAutoSync($.model, workspace) ? next.run(AutoSyncGroups.make()) : next;
      return clearErrorToast($, synced);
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
    DismissedBankSucceeded: ($, { workspace, bankId }) => {
      const row = $.model.workspace.bankInbox.find((tx) => tx.id === bankId);
      const next = clearErrorToast($, $.evolve({ workspace, error: null }));
      const shown = row ? next.send(ToastProvider, dismissedToast(bankId, row.merchant)) : next;
      return shouldAutoSync($.model, workspace) ? shown.run(AutoSyncGroups.make()) : shown;
    },
    UndidDismissBank: ($, { bankId }) =>
      $.evolve({ error: null })
        .run(RestoreBankTx.make({ bankId }))
        .send(ToastProvider, closeDismissedToast(bankId)),
    RequestedImportBankStatement: ($, args) =>
      $.evolve({ error: null }).run(ImportBankStatement.make(args)),
    ImportedBankStatementSucceeded: (
      $,
      { workspace, bankName, importedCount, duplicateCount, skippedCount },
    ) => {
      const parts = [`${importedCount} imported from ${bankName}`];
      if (duplicateCount > 0) parts.push(`${duplicateCount} already in inbox`);
      if (skippedCount > 0) parts.push(`${skippedCount} credits/transfers skipped`);
      return clearErrorToast(
        $,
        $.evolve({ workspace, error: null }).send(
          ToastProvider,
          successToast("bank-import-result", parts.join(" · ")),
        ),
      );
    },
    ClickedDismissFailedSync: ($, args) =>
      $.evolve({ error: null }).run(DismissFailedSync.make(args)),
    ClickedSync: ($) => {
      if (!$.model.online) return $;
      return clearErrorToast($, $.evolve({ error: null }).run(SyncAllGroups.make()));
    },
    FocusedWindow: ($) =>
      canBackgroundRefresh($.model) ? $.run(backgroundRefresh($.model.workspace)) : $,
    PolledWorkspace: ($) =>
      canBackgroundRefresh($.model) ? $.run(backgroundRefresh($.model.workspace)) : $,
    BackgroundRefreshFailed: ($) => $,
    RetriedWorkspaceLoad: ($) => {
      return clearErrorToast($, $.evolve({ error: null }).run(LoadWorkspace.make()));
    },
    ReloadedPage: ($) => {
      if (typeof globalThis.window !== "undefined") {
        globalThis.window.location.reload();
      }
      return $;
    },
    PressedEscape: ($) => $.evolve({ selectedEntryId: null }),
    SucceededWorkspace: ($, { workspace }) => {
      const next = $.evolve(loadedWorkspace($.model, workspace));
      const shown = clearErrorToast($, next);
      return shouldAutoSync($.model, workspace) ? shown.run(AutoSyncGroups.make()) : shown;
    },
    // Not chained into another sync: changes still pending wait for the next poll.
    AutoSynced: ($, { workspace }) => {
      return clearErrorToast($, $.evolve(loadedWorkspace($.model, workspace)));
    },
    FailedWorkspace: ($, { reason }) =>
      $.evolve({ error: reason }).send(ToastProvider, errorToast(reason)),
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
        .send(ToastProvider, errorToast(reason)),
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
      Heading(h, { level: 1, children: "Something went wrong" }),
      Text(h, {
        as: "p",
        children:
          "The page stopped working. Everything you had saved is still on this device. Reload to carry on.",
      }),
      Button(h, {
        variant: "primary",
        fullWidth: true,
        onPress: ShellMessage.Reloaded(),
        children: "Reload page",
      }),
      h.details
        .class("text-small text-text-secondary")
        .children(
          h.summary.class("cursor-pointer py-2").children("Technical details"),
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
                : { label: "Undo", onPress: ShellMessage.PressedUndo({ bankId }) };
            },
          }),
        ),
    }),
});

export const GroupLedger = GroupLedgerShell.pipe(
  Component.provide(Layer.merge(LedgerCommandsLayer, Toaster.layer)),
);
