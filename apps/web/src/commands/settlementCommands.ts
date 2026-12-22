import { ledgerCommand, succeeded } from "#/commands/commandHelpers.ts";
import { GroupLedgerMessage } from "#/commands/messages.ts";
import { Inputs } from "#/services/expenseSync/inputs.ts";

export const RecordSettlement = ledgerCommand(
  "RecordSettlement",
  Inputs.recordSettlement,
  ({ sync }, args) => sync.recordSettlement(args),
  succeeded,
);

export const UpdateOfflineSettlement = ledgerCommand(
  "UpdateOfflineSettlement",
  Inputs.updateSettlement,
  ({ sync }, args) => sync.updateSettlement(args),
  succeeded,
);

export const DeleteOfflineSettlement = ledgerCommand(
  "DeleteOfflineSettlement",
  Inputs.deleteSettlement,
  ({ sync }, args) => sync.deleteSettlement(args),
  succeeded,
);

export const ListScheduledSettlements = ledgerCommand(
  "ListScheduledSettlements",
  Inputs.group,
  ({ sync }, args) => sync.listScheduledSettlements(args),
  (schedules, { groupId }) => GroupLedgerMessage.LoadedScheduledSettlements({ groupId, schedules }),
);

export const CreateScheduledSettlement = ledgerCommand(
  "CreateScheduledSettlement",
  Inputs.createScheduledSettlement,
  ({ sync }, args) => sync.createScheduledSettlement(args),
  (result, { groupId }) =>
    GroupLedgerMessage.CreatedScheduledSettlementSucceeded({ ...result, groupId }),
);

export const UpdateScheduledSettlement = ledgerCommand(
  "UpdateScheduledSettlement",
  Inputs.updateScheduledSettlement,
  ({ sync }, args) => sync.updateScheduledSettlement(args),
  (result, { groupId }) =>
    GroupLedgerMessage.UpdatedScheduledSettlementSucceeded({ ...result, groupId }),
);

export const DeleteScheduledSettlement = ledgerCommand(
  "DeleteScheduledSettlement",
  Inputs.deleteScheduledSettlement,
  ({ sync }, args) => sync.deleteScheduledSettlement(args),
  (result, { groupId }) =>
    GroupLedgerMessage.DeletedScheduledSettlementSucceeded({ ...result, groupId }),
);
