import type { Html } from "@effect/ui/html";
import {
  AddMemberByEmail,
  CreateGroup,
  CreateGroupInvite,
  CreateScheduledSettlement,
  DeleteGroup,
  DeleteScheduledSettlement,
  GroupLedgerMessage,
  type GroupLedgerMsg,
  ImportSplitwise,
  ListGroupInvites,
  ListScheduledSettlements,
  PreviewSplitwise,
  RemoveGroupMember,
  RenameGroup,
  RevokeGroupInvite,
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
import { ScheduledSettlementsDialog } from "#/components/ScheduledSettlementsDialog.ts";
import { SettlementDialog } from "#/components/SettlementDialog.ts";
import { SplitBankDialog } from "#/components/SplitBankDialog.ts";
import type { BankTransaction, GroupSnapshot, WorkspaceSnapshot } from "#/state/ledgerSelectors.ts";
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
      RequestedPreview: ({ groupId, file }) =>
        GroupLedgerMessage.RequestedPreviewSplitwise({ groupId, file }),
      Submitted: ({ groupId, memberIds }) =>
        GroupLedgerMessage.SubmittedImportSplitwise({ groupId, memberIds }),
      Cancelled: () => GroupLedgerMessage.ClosedDialog(),
    },
  });

const renderNewExpenseDialog = (
  h: Html.H<GroupLedgerMsg>,
  { workspace, dayRate }: GroupLedgerModel,
  group: GroupSnapshot,
  bankTransaction?: BankTransaction,
) =>
  AddExpenseDialog(h, {
    key: `${group.groupId}:${bankTransaction?.id ?? "new"}`,
    props: { group, defaultPayerId: workspace.currentUserId, bankTransaction, dayRate },
    onEmit: {
      RequestedDayRate: (query) => GroupLedgerMessage.RequestedDayRate(query),
      Submitted: (payload) =>
        GroupLedgerMessage.SubmittedAddExpense({
          groupId: payload.groupId,
          paidBy: payload.paidBy,
          description: payload.description,
          amountMinor: payload.amountMinor,
          currency: payload.currency,
          split: payload.split,
          occurredOn: payload.occurredOn,
          dayRate: payload.dayRate,
          bankId: bankTransaction?.id,
        }),
      Cancelled: () => GroupLedgerMessage.ClosedDialog(),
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
      RequestedDayRate: (query) => GroupLedgerMessage.RequestedDayRate(query),
      Submitted: (payload) =>
        GroupLedgerMessage.SubmittedEditExpense({
          groupId: payload.groupId,
          expenseId: payload.expenseId ?? entry.id,
          paidBy: payload.paidBy,
          description: payload.description,
          amountMinor: payload.amountMinor,
          currency: payload.currency,
          split: payload.split,
          occurredOn: payload.occurredOn,
          dayRate: payload.dayRate,
        }),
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
          Submitted: ({ name, baseCurrency }) =>
            GroupLedgerMessage.SubmittedCreateGroup({ name, baseCurrency }),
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
            RequestedInvite: ({ groupId }) => GroupLedgerMessage.RequestedCreateInvite({ groupId }),
            RequestedAddEmail: ({ groupId, email }) =>
              GroupLedgerMessage.RequestedAddMemberByEmail({ groupId, email }),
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
            RequestedRename: ({ groupId, name }) =>
              GroupLedgerMessage.SubmittedRenameGroup({ groupId, name }),
            RequestedRemoveMember: ({ groupId, userId }) =>
              GroupLedgerMessage.RequestedRemoveMember({ groupId, userId }),
            RequestedRevokeInvite: ({ groupId, code }) =>
              GroupLedgerMessage.RequestedRevokeInvite({ groupId, code }),
            RequestedDeleteGroup: ({ groupId }) =>
              GroupLedgerMessage.RequestedDeleteGroup({ groupId }),
            RequestedImportSplitwise: ({ groupId }) =>
              GroupLedgerMessage.OpenedImportSplitwiseModal({ groupId }),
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
            Submitted: ({ bankId, groupId }) =>
              GroupLedgerMessage.PickedSplitBankGroup({ bankId, groupId }),
            Cancelled: () => closed,
          },
        })
      );
    }
    case "SplitBankExpense":
      return renderSplitBankExpense(h, model, dialog);
    case "SettleUp":
      return renderSettleUp(h, workspace, dialog);
    case "ScheduledSettlements": {
      const group = groupById(dialog.groupId);
      return (
        group !== undefined &&
        ScheduledSettlementsDialog(h, {
          key: group.groupId,
          props: {
            group,
            schedules: dialog.schedules,
            loading: h.isRunning(ListScheduledSettlements),
            busy:
              h.isRunning(CreateScheduledSettlement) ||
              h.isRunning(UpdateScheduledSettlement) ||
              h.isRunning(DeleteScheduledSettlement),
            online: model.online,
            error,
          },
          onEmit: {
            RequestedCreate: (payload) =>
              GroupLedgerMessage.SubmittedCreateScheduledSettlement(payload),
            RequestedUpdate: (payload) =>
              GroupLedgerMessage.SubmittedUpdateScheduledSettlement(payload),
            RequestedToggleStatus: ({ groupId, scheduleId, status }) =>
              GroupLedgerMessage.SubmittedUpdateScheduledSettlement({
                groupId,
                scheduleId,
                status,
              }),
            RequestedDelete: ({ groupId, scheduleId }) =>
              GroupLedgerMessage.RequestedDeleteScheduledSettlement({ groupId, scheduleId }),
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
