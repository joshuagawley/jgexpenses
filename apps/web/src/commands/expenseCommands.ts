import { Effect } from "effect";
import { ledgerCommand, succeeded } from "#/commands/commandHelpers.ts";
import { GroupLedgerMessage } from "#/commands/messages.ts";
import { Inputs } from "#/services/expenseSync/inputs.ts";

export const RecordOfflineExpense = ledgerCommand(
  "RecordOfflineExpense",
  Inputs.recordExpense,
  ({ sync }, args) => sync.recordExpense(args),
  succeeded,
);

/** Looks up the rate for a day. Without one the expense keeps an estimate, so failure is quiet. */
export const LoadDayRate = ledgerCommand(
  "LoadDayRate",
  Inputs.loadDayRate,
  ({ sync }, args) => sync.loadDayRate(args).pipe(Effect.orElseSucceed(() => null)),
  (dayRate) => GroupLedgerMessage.LoadedDayRate({ dayRate }),
  { mode: "switch" },
);

export const UpdateOfflineExpense = ledgerCommand(
  "UpdateOfflineExpense",
  Inputs.updateExpense,
  ({ sync }, args) => sync.updateExpense(args),
  succeeded,
);

export const DeleteOfflineExpense = ledgerCommand(
  "DeleteOfflineExpense",
  Inputs.deleteExpense,
  ({ sync }, args) => sync.deleteExpense(args),
  succeeded,
);

export const UploadReceipt = ledgerCommand(
  "UploadReceipt",
  Inputs.uploadReceipt,
  ({ sync }, args) => sync.uploadReceipt(args),
  succeeded,
);

export const ReparseReceipt = ledgerCommand(
  "ReparseReceipt",
  Inputs.receipt,
  ({ sync }, args) => sync.reparseReceipt(args),
  succeeded,
);

export const LoadReceiptPreview = ledgerCommand(
  "LoadReceiptPreview",
  Inputs.receipt,
  ({ sync }, args) => sync.loadReceiptImage(args),
  (preview) => GroupLedgerMessage.LoadedReceiptPreview({ preview }),
);

export const ApplyReceiptSplit = ledgerCommand(
  "ApplyReceiptSplit",
  Inputs.applyReceiptSplit,
  ({ sync }, args) => sync.applyReceiptSplit(args),
  succeeded,
);
