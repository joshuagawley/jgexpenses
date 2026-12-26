import { ledgerCommand, succeeded } from "#/commands/commandHelpers.ts";
import { GroupLedgerMessage } from "#/commands/messages.ts";
import { Inputs } from "#/services/expenseSync/inputs.ts";

export const DismissBankTx = ledgerCommand(
  "DismissBankTx",
  Inputs.bankRow,
  (sync, args) => sync.dismissBankTransaction(args),
  (workspace, { bankId }) => GroupLedgerMessage.DismissedBankSucceeded({ workspace, bankId }),
);

export const RestoreBankTx = ledgerCommand(
  "RestoreBankTx",
  Inputs.bankRow,
  (sync, args) => sync.restoreBankTransaction(args),
  succeeded,
);

export const ImportBankStatement = ledgerCommand(
  "ImportBankStatement",
  Inputs.file,
  (sync, args) => sync.importBankStatement(args),
  (result) => GroupLedgerMessage.ImportedBankStatementSucceeded(result),
);

export const PreviewSplitwise = ledgerCommand(
  "PreviewSplitwise",
  Inputs.previewSplitwise,
  (sync, args) => sync.previewSplitwise(args),
  (result, { groupId }) => GroupLedgerMessage.LoadedSplitwisePreview({ ...result, groupId }),
  { mode: "switch" },
);

export const ImportSplitwise = ledgerCommand(
  "ImportSplitwise",
  Inputs.importSplitwise,
  (sync, args) => sync.importSplitwise(args),
  (result, { groupId }) => GroupLedgerMessage.ImportedSplitwiseSucceeded({ ...result, groupId }),
);
