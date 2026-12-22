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
  ImportBankStatement,
  ImportSplitwise,
  JoinGroupByInvite,
  LedgerCommandsLayer,
  ListGroupInvites,
  ListScheduledSettlements,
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
import {
  activeGroupForRoute,
  backgroundRefresh,
  bankRateCommands,
  canBackgroundRefresh,
  closeIf,
  closeWorkspaceErrorToast,
  dayRateCommands,
  documentTitleFor,
  GroupLedgerModel,
  groupTransition,
  isDataRoute,
  isNonGroupRoute,
  loadedWorkspace,
  OpenDialog,
  pushGroupCommand,
  SESSION_RESET_STATE,
  shouldAutoSync,
  WORKSPACE_ERROR_TOAST_ID,
} from "#/components/groupLedger/model.ts";
import {
  renderCompleteProfileView,
  renderSignInView,
  renderWorkspaceShell,
} from "#/components/groupLedger/views.ts";
import { LoadingFrostOverlay } from "#/components/LoadingWorkspace.ts";
import { AppNavigation, AppRoute } from "#/routes.ts";
import { debtsToSettle, emptyWorkspace, findEntry } from "#/state/ledgerSelectors.ts";
import { Alert, Button, CenteredPage, Heading, ToastViewport } from "#/ui/index.ts";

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
