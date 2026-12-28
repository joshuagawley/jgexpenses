import type { Html } from "@effect/ui/html";
import {
  AddMemberByEmail,
  CreateScheduledSettlement,
  DeleteGroup,
  DeleteRecurringExpense,
  DeleteScheduledSettlement,
  GroupLedgerMessage,
  type GroupLedgerMsg,
  RemoveGroupMember,
  RenameGroup,
  UpdateRecurringExpense,
  UpdateScheduledSettlement,
} from "#/commands/WorkspaceCommands.ts";
import { AddExpenseDialog } from "#/components/AddExpenseDialog.ts";
import { CreateGroupDialog } from "#/components/CreateGroupDialog.ts";
import { GroupSettingsDialog } from "#/components/GroupSettingsDialog.ts";
import { type GroupLedgerModel, unsyncedWarning } from "#/components/groupLedger/model.ts";
import { InviteMembersDialog } from "#/components/InviteMembersDialog.ts";
import { JoinByCodeDialog } from "#/components/JoinByCodeDialog.ts";
import { SettlementDialog } from "#/components/SettlementDialog.ts";
import { SplitBankDialog } from "#/components/SplitBankDialog.ts";
import { ImportSplitwiseFeature, ScheduledDialogFeature } from "#/features/appFeatures.ts";
import { messages } from "#/i18n/index.ts";
import type {
  BankTransaction,
  GroupSnapshot,
  RecurringExpenseInfo,
  WorkspaceSnapshot,
} from "#/state/ledgerSelectors.ts";
import { debtsToSettle, findEntry, settlementsForGroup } from "#/state/ledgerSelectors.ts";
import { ConfirmDialog } from "#/ui/index.ts";

const renderNewExpenseDialog = (
  h: Html.H<GroupLedgerMsg>,
  workspace: WorkspaceSnapshot,
  group: GroupSnapshot,
  bankTransaction?: BankTransaction,
) =>
  AddExpenseDialog(h, {
    // Without the group, so that picking another one keeps what was entered.
    key: `expense:${bankTransaction?.id ?? "new"}`,
    props: {
      group,
      // The inbox asks for the group before it opens the form.
      groups: bankTransaction === undefined ? workspace.groups : undefined,
      defaultPayerId: workspace.currentUserId,
      bankTransaction,
    },
    onEmit: {
      PickedGroup: ({ groupId }) => GroupLedgerMessage.PickedExpenseGroup({ groupId }),
      Saved: (payload) => GroupLedgerMessage.SavedExpenseDialog(payload),
      Cancelled: () => GroupLedgerMessage.ClosedDialog(),
    },
  });

const renderRecurringExpenseDialog = (
  h: Html.H<GroupLedgerMsg>,
  workspace: WorkspaceSnapshot,
  group: GroupSnapshot,
  editing: RecurringExpenseInfo | null,
) =>
  AddExpenseDialog(h, {
    key: `${group.groupId}:recurring:${editing?.id ?? "new"}`,
    props: {
      group,
      defaultPayerId: workspace.currentUserId,
      recurring: editing,
    },
    onEmit: {
      PickedGroup: () => undefined,
      Saved: () => GroupLedgerMessage.OpenedScheduledModal({ groupId: group.groupId }),
      Cancelled: () => GroupLedgerMessage.OpenedScheduledModal({ groupId: group.groupId }),
    },
  });

const renderSplitBankExpense = (
  h: Html.H<GroupLedgerMsg>,
  workspace: WorkspaceSnapshot,
  { transaction, groupId }: { readonly transaction: BankTransaction; readonly groupId: string },
) => {
  const group = workspace.groups.find((g) => g.groupId === groupId);
  return group ? renderNewExpenseDialog(h, workspace, group, transaction) : false;
};

const renderEditEntry = (
  h: Html.H<GroupLedgerMsg>,
  workspace: WorkspaceSnapshot,
  entryId: string,
) => {
  const entry = findEntry(workspace, entryId);
  const group = entry && workspace.groups.find((g) => g.groupId === entry.groupId);
  if (!entry || !group) return false;
  if (entry.kind === "settlement") {
    return SettlementDialog(h, {
      key: `edit:${entry.id}`,
      props: {
        title: messages.settleUp.editTitle,
        submitLabel: messages.actions.saveChanges,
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
    props: { group, defaultPayerId: workspace.currentUserId, initialEntry: entry },
    onEmit: {
      PickedGroup: () => undefined,
      Saved: (payload) => GroupLedgerMessage.SavedExpenseDialog(payload),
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
  const isPayment = entry.kind === "settlement";
  return ConfirmDialog(h, {
    title: isPayment ? messages.entry.deletePaymentTitle : messages.entry.deleteExpenseTitle,
    description: messages.entry.deleteWarning(entry.title),
    cancelLabel: messages.actions.cancel,
    confirmLabel: isPayment ? messages.entry.deletePayment : messages.entry.deleteExpense,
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
      title: messages.settleUp.title,
      submitLabel: debts.length === 1 ? messages.settleUp.recordOne : messages.settleUp.recordMany,
      currency: group.baseCurrency,
      lines: debts.map((d) => ({
        id: d.otherUserId,
        label:
          d.direction === "debt"
            ? messages.settleUp.youPay(d.otherName)
            : messages.settleUp.paysYou(d.otherName),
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
  const { dialog, workspace } = model;
  if (dialog === null) return false;
  const closed = GroupLedgerMessage.ClosedDialog();
  const groupById = (groupId: string) => workspace.groups.find((g) => g.groupId === groupId);

  switch (dialog._tag) {
    case "AddExpense": {
      const group = groupById(dialog.groupId);
      return group !== undefined && renderNewExpenseDialog(h, workspace, group);
    }
    case "EditEntry":
      return renderEditEntry(h, workspace, dialog.entryId);
    case "DeleteEntry":
      return renderDeleteEntry(h, workspace, dialog.entryId);
    case "CreateGroup":
      return CreateGroupDialog(h, {
        key: "create-group",
        props: {},
        onEmit: {
          Created: ({ groupId }) => GroupLedgerMessage.CreatedGroupSucceeded({ groupId }),
          Cancelled: () => closed,
        },
      });
    case "JoinByCode":
      return JoinByCodeDialog(h, {
        key: "join-by-code",
        props: {},
        onEmit: {
          Submitted: ({ code }) => GroupLedgerMessage.SubmittedJoinByCode({ code }),
          Cancelled: () => closed,
        },
      });
    case "Invite":
      return InviteMembersDialog(h, {
        key: dialog.groupId,
        props: {
          groupId: dialog.groupId,
          adding: h.isRunning(AddMemberByEmail),
          addError: model.error,
        },
        onEmit: {
          RequestedAddMember: ({ email }) =>
            GroupLedgerMessage.SubmittedAddMember({ groupId: dialog.groupId, email }),
          Closed: () => closed,
        },
      });
    case "ManageGroup": {
      const group = groupById(dialog.groupId);
      return (
        group !== undefined &&
        GroupSettingsDialog(h, {
          key: `${group.groupId}:${group.name}`,
          props: {
            groupId: group.groupId,
            initialName: group.name,
            saving:
              h.isRunning(RenameGroup) ||
              h.isRunning(RemoveGroupMember) ||
              h.isRunning(DeleteGroup),
            saveError: model.error,
          },
          onEmit: {
            RequestedImportSplitwise: GroupLedgerMessage.OpenedImportSplitwiseModal,
            RequestedRename: ({ name }) =>
              GroupLedgerMessage.SubmittedRenameGroup({ groupId: group.groupId, name }),
            RequestedRemoveMember: ({ userId }) =>
              GroupLedgerMessage.SubmittedRemoveMember({ groupId: group.groupId, userId }),
            RequestedDeleteGroup: () =>
              GroupLedgerMessage.SubmittedDeleteGroup({ groupId: group.groupId }),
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
      return renderSplitBankExpense(h, workspace, dialog);
    case "SettleUp":
      return renderSettleUp(h, workspace, dialog);
    case "RecurringExpense": {
      const group = groupById(dialog.groupId);
      return (
        group !== undefined && renderRecurringExpenseDialog(h, workspace, group, dialog.editing)
      );
    }
    case "Scheduled":
      return ScheduledDialogFeature.render(h, {
        key: dialog.groupId,
        props: {
          groupId: dialog.groupId,
          saving:
            h.isRunning(CreateScheduledSettlement) ||
            h.isRunning(UpdateScheduledSettlement) ||
            h.isRunning(DeleteScheduledSettlement) ||
            h.isRunning(UpdateRecurringExpense) ||
            h.isRunning(DeleteRecurringExpense),
          saveError: model.error,
        },
        onEmit: {
          RequestedExpenseForm: GroupLedgerMessage.OpenedRecurringExpenseForm,
          RequestedChange: GroupLedgerMessage.SubmittedScheduleChange,
          Closed: () => closed,
        },
        fallback: () => h.span.attr("hidden", ""),
      });
    case "ImportSplitwise":
      return ImportSplitwiseFeature.render(h, {
        key: dialog.groupId,
        props: { groupId: dialog.groupId },
        onEmit: {
          Imported: ({ groupId }) => GroupLedgerMessage.ImportedSplitwiseSucceeded({ groupId }),
          Cancelled: () => closed,
        },
        fallback: () => h.span.attr("hidden", ""),
      });
  }
};
