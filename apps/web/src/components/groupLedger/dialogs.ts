import type { Html } from "@effect/ui/html";
import {
  AddMemberByEmail,
  CreateGroup,
  CreateGroupInvite,
  CreateRecurringExpense,
  CreateScheduledSettlement,
  DeleteGroup,
  DeleteRecurringExpense,
  DeleteScheduledSettlement,
  GroupLedgerMessage,
  type GroupLedgerMsg,
  ImportSplitwise,
  ListGroupInvites,
  ListRecurringExpenses,
  ListScheduledSettlements,
  PreviewSplitwise,
  RemoveGroupMember,
  RenameGroup,
  RevokeGroupInvite,
  UpdateRecurringExpense,
  UpdateScheduledSettlement,
} from "#/commands/WorkspaceCommands.ts";
import { AddExpenseDialog } from "#/components/AddExpenseDialog.ts";
import { CreateGroupDialog } from "#/components/CreateGroupDialog.ts";
import { GroupSettingsDialog } from "#/components/GroupSettingsDialog.ts";
import {
  type GroupLedgerModel,
  type ImportSplitwiseDialogState,
  unsyncedWarning,
} from "#/components/groupLedger/model.ts";
import { ImportSplitwiseDialog } from "#/components/ImportSplitwiseDialog.ts";
import { InviteMembersDialog } from "#/components/InviteMembersDialog.ts";
import { ScheduledDialog } from "#/components/ScheduledDialog.ts";
import { SettlementDialog } from "#/components/SettlementDialog.ts";
import { SplitBankDialog } from "#/components/SplitBankDialog.ts";
import type {
  BankTransaction,
  GroupSnapshot,
  RecurringExpenseInfo,
  WorkspaceSnapshot,
} from "#/state/ledgerSelectors.ts";
import { debtsToSettle, findEntry, settlementsForGroup } from "#/state/ledgerSelectors.ts";
import { ConfirmDialog } from "#/ui/index.ts";

const renderImportSplitwiseDialog = (
  h: Html.H<GroupLedgerMsg>,
  group: GroupSnapshot | undefined,
  dialog: ImportSplitwiseDialogState,
  error: string | null,
) =>
  group !== undefined &&
  ImportSplitwiseDialog(h, {
    // A new preview starts the member matching afresh.
    key: `${group.groupId}:${dialog.preview?.members.join("\u0000") ?? ""}:${dialog.csv?.length ?? 0}`,
    props: {
      group,
      preview: dialog.preview,
      loading: h.isRunning(PreviewSplitwise),
      busy: h.isRunning(ImportSplitwise),
      error,
    },
    onEmit: {
      RequestedPreview: GroupLedgerMessage.RequestedPreviewSplitwise,
      Submitted: GroupLedgerMessage.SubmittedImportSplitwise,
      Cancelled: () => GroupLedgerMessage.ClosedDialog(),
    },
  });

const renderNewExpenseDialog = (
  h: Html.H<GroupLedgerMsg>,
  { workspace, dayRate, online, error }: GroupLedgerModel,
  group: GroupSnapshot,
  bankTransaction?: BankTransaction,
) =>
  AddExpenseDialog(h, {
    key: `${group.groupId}:${bankTransaction?.id ?? "new"}`,
    props: {
      group,
      defaultPayerId: workspace.currentUserId,
      bankTransaction,
      dayRate,
      online,
      busy: h.isRunning(CreateRecurringExpense),
      error,
    },
    onEmit: {
      RequestedDayRate: GroupLedgerMessage.RequestedDayRate,
      Submitted: (payload) =>
        GroupLedgerMessage.SubmittedAddExpense({ ...payload, bankId: bankTransaction?.id }),
      SubmittedRepeating: GroupLedgerMessage.SubmittedCreateRecurringExpense,
      Cancelled: () => GroupLedgerMessage.ClosedDialog(),
    },
  });

const renderRecurringExpenseDialog = (
  h: Html.H<GroupLedgerMsg>,
  { workspace, dayRate, online, error }: GroupLedgerModel,
  group: GroupSnapshot,
  editing: RecurringExpenseInfo | null,
) =>
  AddExpenseDialog(h, {
    key: `${group.groupId}:recurring:${editing?.id ?? "new"}`,
    props: {
      group,
      defaultPayerId: workspace.currentUserId,
      recurring: editing,
      dayRate,
      online,
      busy: h.isRunning(CreateRecurringExpense) || h.isRunning(UpdateRecurringExpense),
      error,
    },
    onEmit: {
      RequestedDayRate: GroupLedgerMessage.RequestedDayRate,
      // This form always repeats.
      Submitted: () => GroupLedgerMessage.ClosedDialog(),
      SubmittedRepeating: ({ recurringExpenseId, ...fields }) =>
        recurringExpenseId === null
          ? GroupLedgerMessage.SubmittedCreateRecurringExpense(fields)
          : GroupLedgerMessage.SubmittedUpdateRecurringExpense({
              ...fields,
              recurringExpenseId,
              clearEndDate: fields.endDate === null,
            }),
      Cancelled: () => GroupLedgerMessage.OpenedScheduledModal({ groupId: group.groupId }),
    },
  });

const renderSplitBankExpense = (
  h: Html.H<GroupLedgerMsg>,
  model: GroupLedgerModel,
  { bankId, groupId }: { readonly bankId: string; readonly groupId: string },
) => {
  const item = model.workspace.bankInbox.find((b) => b.id === bankId);
  const group = model.workspace.groups.find((g) => g.groupId === groupId);
  return item && group ? renderNewExpenseDialog(h, model, group, item) : false;
};

const renderEditEntry = (
  h: Html.H<GroupLedgerMsg>,
  { workspace, dayRate }: GroupLedgerModel,
  entryId: string,
) => {
  const entry = findEntry(workspace, entryId);
  const group = entry && workspace.groups.find((g) => g.groupId === entry.groupId);
  if (!entry || !group) return false;
  if (entry.kind === "settlement") {
    return SettlementDialog(h, {
      key: `edit:${entry.id}`,
      props: {
        title: "Edit payment",
        submitLabel: "Save changes",
        currency: entry.currency,
        lines: [{ id: entry.id, label: entry.title, amountMinor: entry.amountMinor }],
        warning: null,
      },
      onEmit: {
        Submitted: ({ amounts }) =>
          GroupLedgerMessage.SubmittedEditSettlement({
            groupId: entry.groupId,
            settlementId: entry.id,
            amountMinor: amounts[entry.id] ?? entry.amountMinor,
          }),
        Cancelled: () => GroupLedgerMessage.ClosedDialog(),
      },
    });
  }
  return AddExpenseDialog(h, {
    key: `edit:${entry.id}`,
    props: { group, defaultPayerId: workspace.currentUserId, initialEntry: entry, dayRate },
    onEmit: {
      RequestedDayRate: GroupLedgerMessage.RequestedDayRate,
      Submitted: (payload) =>
        GroupLedgerMessage.SubmittedEditExpense({
          ...payload,
          expenseId: payload.expenseId ?? entry.id,
        }),
      // A recorded expense cannot be made to repeat.
      SubmittedRepeating: () => GroupLedgerMessage.ClosedDialog(),
      Cancelled: () => GroupLedgerMessage.ClosedDialog(),
    },
  });
};

const renderDeleteEntry = (
  h: Html.H<GroupLedgerMsg>,
  workspace: WorkspaceSnapshot,
  entryId: string,
) => {
  const entry = findEntry(workspace, entryId);
  if (!entry) return false;
  const noun = entry.kind === "settlement" ? "payment" : "expense";
  return ConfirmDialog(h, {
    title: `Delete ${noun}?`,
    description: `Remove "${entry.title}" from the group ledger? This queues an offline deletion that syncs to all members.`,
    cancelLabel: "Cancel",
    confirmLabel: `Delete ${noun}`,
    confirmVariant: "danger",
    onCancel: GroupLedgerMessage.ClosedDialog(),
    onConfirm: GroupLedgerMessage.ConfirmedDeleteEntry(),
  });
};

const renderSettleUp = (
  h: Html.H<GroupLedgerMsg>,
  workspace: WorkspaceSnapshot,
  { groupId, withUserId }: { readonly groupId: string; readonly withUserId: string | null },
) => {
  const group = workspace.groups.find((g) => g.groupId === groupId);
  if (!group) return false;
  const debts = debtsToSettle(group, withUserId);
  return SettlementDialog(h, {
    key: `settle:${groupId}`,
    props: {
      title: "Settle up",
      submitLabel: debts.length === 1 ? "Record payment" : "Record payments",
      currency: group.baseCurrency,
      lines: debts.map((d) => ({
        id: d.otherUserId,
        label: d.direction === "debt" ? `You pay ${d.otherName}` : `${d.otherName} pays you`,
        amountMinor: d.amountMinor,
      })),
      warning: unsyncedWarning(group),
    },
    onEmit: {
      Submitted: ({ amounts }) =>
        GroupLedgerMessage.SubmittedSettleUp({
          groupId,
          payments: settlementsForGroup(group, withUserId, amounts),
        }),
      Cancelled: () => GroupLedgerMessage.ClosedDialog(),
    },
  });
};

export const renderDialog = (
  h: Html.H<GroupLedgerMsg>,
  model: GroupLedgerModel,
  activeGroup: GroupSnapshot | undefined,
) => {
  const { dialog, workspace, error } = model;
  if (dialog === null) return false;
  const closed = GroupLedgerMessage.ClosedDialog();
  const groupById = (groupId: string) => workspace.groups.find((g) => g.groupId === groupId);

  switch (dialog._tag) {
    case "AddExpense":
      return activeGroup !== undefined && renderNewExpenseDialog(h, model, activeGroup);
    case "EditEntry":
      return renderEditEntry(h, model, dialog.entryId);
    case "DeleteEntry":
      return renderDeleteEntry(h, workspace, dialog.entryId);
    case "CreateGroup":
      return CreateGroupDialog(h, {
        key: "create-group",
        props: { busy: h.isRunning(CreateGroup), error },
        onEmit: {
          Submitted: GroupLedgerMessage.SubmittedCreateGroup,
          Cancelled: () => closed,
        },
      });
    case "Invite": {
      const group = groupById(dialog.groupId);
      return (
        group !== undefined &&
        InviteMembersDialog(h, {
          key: group.groupId,
          props: {
            group,
            inviteCode: dialog.code,
            error,
            busy: h.isRunning(CreateGroupInvite) || h.isRunning(AddMemberByEmail),
          },
          onEmit: {
            RequestedInvite: GroupLedgerMessage.RequestedCreateInvite,
            RequestedAddEmail: GroupLedgerMessage.RequestedAddMemberByEmail,
            Closed: () => closed,
          },
        })
      );
    }
    case "ManageGroup": {
      const group = groupById(dialog.groupId);
      return (
        group !== undefined &&
        GroupSettingsDialog(h, {
          key: `${group.groupId}:${group.name}`,
          props: {
            group,
            invites: dialog.invites,
            loadingInvites: h.isRunning(ListGroupInvites),
            busy:
              h.isRunning(RenameGroup) ||
              h.isRunning(RemoveGroupMember) ||
              h.isRunning(RevokeGroupInvite) ||
              h.isRunning(DeleteGroup),
            error,
          },
          onEmit: {
            RequestedRename: GroupLedgerMessage.SubmittedRenameGroup,
            RequestedRemoveMember: GroupLedgerMessage.RequestedRemoveMember,
            RequestedRevokeInvite: GroupLedgerMessage.RequestedRevokeInvite,
            RequestedDeleteGroup: GroupLedgerMessage.RequestedDeleteGroup,
            RequestedImportSplitwise: GroupLedgerMessage.OpenedImportSplitwiseModal,
            Closed: () => closed,
          },
        })
      );
    }
    case "SplitBank": {
      const item = workspace.bankInbox.find((b) => b.id === dialog.bankId);
      return (
        item !== undefined &&
        SplitBankDialog(h, {
          key: item.id,
          props: {
            item,
            groups: workspace.groups,
            defaultGroupId: model.lastUsedGroupId || activeGroup?.groupId || "",
          },
          onEmit: {
            Submitted: GroupLedgerMessage.PickedSplitBankGroup,
            Cancelled: () => closed,
          },
        })
      );
    }
    case "SplitBankExpense":
      return renderSplitBankExpense(h, model, dialog);
    case "SettleUp":
      return renderSettleUp(h, workspace, dialog);
    case "RecurringExpense": {
      const group = groupById(dialog.groupId);
      return group !== undefined && renderRecurringExpenseDialog(h, model, group, dialog.editing);
    }
    case "Scheduled": {
      const group = groupById(dialog.groupId);
      return (
        group !== undefined &&
        ScheduledDialog(h, {
          key: group.groupId,
          props: {
            group,
            schedules: dialog.schedules,
            recurring: dialog.recurring,
            loadingSchedules: h.isRunning(ListScheduledSettlements),
            loadingRecurring: h.isRunning(ListRecurringExpenses),
            busy:
              h.isRunning(CreateScheduledSettlement) ||
              h.isRunning(UpdateScheduledSettlement) ||
              h.isRunning(DeleteScheduledSettlement) ||
              h.isRunning(UpdateRecurringExpense) ||
              h.isRunning(DeleteRecurringExpense),
            online: model.online,
            error,
          },
          onEmit: {
            RequestedCreate: GroupLedgerMessage.SubmittedCreateScheduledSettlement,
            RequestedUpdate: GroupLedgerMessage.SubmittedUpdateScheduledSettlement,
            RequestedToggleStatus: GroupLedgerMessage.SubmittedUpdateScheduledSettlement,
            RequestedDelete: GroupLedgerMessage.RequestedDeleteScheduledSettlement,
            RequestedExpenseForm: GroupLedgerMessage.OpenedRecurringExpenseForm,
            RequestedToggleExpense: GroupLedgerMessage.SubmittedUpdateRecurringExpense,
            RequestedDeleteExpense: GroupLedgerMessage.RequestedDeleteRecurringExpense,
            Closed: () => closed,
          },
        })
      );
    }
    case "ImportSplitwise":
      return renderImportSplitwiseDialog(h, groupById(dialog.groupId), dialog, error);
    case "DeleteAccount":
      return ConfirmDialog(h, {
        title: "Delete your account?",
        description:
          'Your profile and private bank inbox will be permanently deleted. Historical expenses you participated in will remain in shared groups under "Deleted user".',
        cancelLabel: "Cancel",
        confirmLabel: "Delete my account",
        confirmVariant: "danger",
        onCancel: closed,
        onConfirm: GroupLedgerMessage.ConfirmedDeleteAccount(),
      });
  }
};
