import { ledgerCommand } from "#/commands/commandHelpers.ts";
import { GroupLedgerMessage } from "#/commands/messages.ts";
import { Inputs } from "#/services/expenseSync/inputs.ts";

export const ListRecurringExpenses = ledgerCommand(
  "ListRecurringExpenses",
  Inputs.group,
  (sync, args) => sync.listRecurringExpenses(args),
  (recurring, { groupId }) => GroupLedgerMessage.LoadedRecurringExpenses({ groupId, recurring }),
);

export const CreateRecurringExpense = ledgerCommand(
  "CreateRecurringExpense",
  Inputs.createRecurringExpense,
  (sync, args) => sync.createRecurringExpense(args),
  (result, { groupId }) =>
    GroupLedgerMessage.CreatedRecurringExpenseSucceeded({ ...result, groupId }),
);

export const UpdateRecurringExpense = ledgerCommand(
  "UpdateRecurringExpense",
  Inputs.updateRecurringExpense,
  (sync, args) => sync.updateRecurringExpense(args),
  (result, { groupId }) =>
    GroupLedgerMessage.UpdatedRecurringExpenseSucceeded({ ...result, groupId }),
);

export const DeleteRecurringExpense = ledgerCommand(
  "DeleteRecurringExpense",
  Inputs.deleteRecurringExpense,
  (sync, args) => sync.deleteRecurringExpense(args),
  (result, { groupId }) =>
    GroupLedgerMessage.DeletedRecurringExpenseSucceeded({ ...result, groupId }),
);
