import { Command } from "@effect/ui";
import { Schema } from "effect";
import { matchSnapshot, matchWorkspace, syncCmd } from "#/commands/commandHelpers.ts";
import { GroupLedgerMessage } from "#/commands/messages.ts";
import {
  RecurrenceFrequency,
  ScheduledSettlementStatus,
  SettlementPayment,
} from "#/state/ledgerSelectors.ts";

export class RecordSettlement extends Command.Service<RecordSettlement>()(
  "ledger/RecordSettlement",
  {
    args: {
      groupId: Schema.String,
      payments: Schema.Array(SettlementPayment),
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.recordSettlement(args))),
  );
}

export class UpdateOfflineSettlement extends Command.Service<UpdateOfflineSettlement>()(
  "ledger/UpdateOfflineSettlement",
  {
    args: {
      groupId: Schema.String,
      settlementId: Schema.String,
      amountMinor: Schema.Number,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.updateSettlement(args))),
  );
}

export class DeleteOfflineSettlement extends Command.Service<DeleteOfflineSettlement>()(
  "ledger/DeleteOfflineSettlement",
  {
    args: {
      groupId: Schema.String,
      settlementId: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.deleteSettlement(args))),
  );
}

export class ListScheduledSettlements extends Command.Service<ListScheduledSettlements>()(
  "ledger/ListScheduledSettlements",
  {
    args: {
      groupId: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.listScheduledSettlements(args), (schedules) =>
          GroupLedgerMessage.LoadedScheduledSettlements({ groupId: args.groupId, schedules }),
        ),
    ),
  );
}

export class CreateScheduledSettlement extends Command.Service<CreateScheduledSettlement>()(
  "ledger/CreateScheduledSettlement",
  {
    args: {
      groupId: Schema.String,
      fromUser: Schema.String,
      toUser: Schema.String,
      baseAmountMinor: Schema.Number,
      note: Schema.NullOr(Schema.String),
      frequency: RecurrenceFrequency,
      startDate: Schema.String,
      endDate: Schema.NullOr(Schema.String),
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(
          sync.createScheduledSettlement(args),
          ({ workspace, schedule, materializedCount }) =>
            GroupLedgerMessage.CreatedScheduledSettlementSucceeded({
              workspace,
              groupId: args.groupId,
              schedule,
              materializedCount,
            }),
        ),
    ),
  );
}

export class UpdateScheduledSettlement extends Command.Service<UpdateScheduledSettlement>()(
  "ledger/UpdateScheduledSettlement",
  {
    args: {
      groupId: Schema.String,
      scheduleId: Schema.String,
      fromUser: Schema.optional(Schema.String),
      toUser: Schema.optional(Schema.String),
      baseAmountMinor: Schema.optional(Schema.Number),
      note: Schema.optional(Schema.String),
      frequency: Schema.optional(RecurrenceFrequency),
      startDate: Schema.optional(Schema.String),
      endDate: Schema.optional(Schema.NullOr(Schema.String)),
      clearEndDate: Schema.optional(Schema.Boolean),
      status: Schema.optional(ScheduledSettlementStatus),
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(
          sync.updateScheduledSettlement(args),
          ({ workspace, schedule, materializedCount }) =>
            GroupLedgerMessage.UpdatedScheduledSettlementSucceeded({
              workspace,
              groupId: args.groupId,
              schedule,
              materializedCount,
            }),
        ),
    ),
  );
}

export class DeleteScheduledSettlement extends Command.Service<DeleteScheduledSettlement>()(
  "ledger/DeleteScheduledSettlement",
  {
    args: {
      groupId: Schema.String,
      scheduleId: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.deleteScheduledSettlement(args), ({ workspace, scheduleId }) =>
          GroupLedgerMessage.DeletedScheduledSettlementSucceeded({
            workspace,
            groupId: args.groupId,
            scheduleId,
          }),
        ),
    ),
  );
}
