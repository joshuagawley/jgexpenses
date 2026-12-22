import { Command } from "@effect/ui";
import { Effect, Schema } from "effect";
import { matchSnapshot, matchWorkspace, syncCmd } from "#/commands/commandHelpers.ts";
import { GroupLedgerMessage } from "#/commands/messages.ts";
import { DayRate, ReceiptLineItem, SplitSpec } from "#/state/ledgerSelectors.ts";

export class RecordOfflineExpense extends Command.Service<RecordOfflineExpense>()(
  "ledger/RecordOfflineExpense",
  {
    args: {
      groupId: Schema.String,
      paidBy: Schema.String,
      description: Schema.String,
      amountMinor: Schema.Number,
      currency: Schema.String,
      split: Schema.optional(SplitSpec),
      occurredOn: Schema.optional(Schema.String),
      dayRate: Schema.optional(DayRate),
      bankId: Schema.optional(Schema.String),
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.recordExpense(args))),
  );
}

/** Looks up the rate for a day. Without one the expense keeps an estimate, so failure is quiet. */
export class LoadDayRate extends Command.Service<LoadDayRate>()("ledger/LoadDayRate", {
  args: {
    from: Schema.String,
    to: Schema.String,
    date: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        sync.loadDayRate(args).pipe(
          Effect.orElseSucceed(() => null),
          Effect.map((dayRate) => GroupLedgerMessage.LoadedDayRate({ dayRate })),
        ),
    ),
  );
}

export class UpdateOfflineExpense extends Command.Service<UpdateOfflineExpense>()(
  "ledger/UpdateOfflineExpense",
  {
    args: {
      groupId: Schema.String,
      expenseId: Schema.String,
      paidBy: Schema.String,
      description: Schema.String,
      amountMinor: Schema.Number,
      currency: Schema.String,
      split: SplitSpec,
      occurredOn: Schema.optional(Schema.String),
      dayRate: Schema.optional(DayRate),
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.updateExpense(args))),
  );
}

export class DeleteOfflineExpense extends Command.Service<DeleteOfflineExpense>()(
  "ledger/DeleteOfflineExpense",
  {
    args: {
      groupId: Schema.String,
      expenseId: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.deleteExpense(args))),
  );
}

export class UploadReceipt extends Command.Service<UploadReceipt>()("ledger/UploadReceipt", {
  args: {
    groupId: Schema.String,
    expenseId: Schema.String,
    file: Schema.instanceOf(File),
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.uploadReceipt(args))),
  );
}

export class ReparseReceipt extends Command.Service<ReparseReceipt>()("ledger/ReparseReceipt", {
  args: {
    groupId: Schema.String,
    receiptId: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.reparseReceipt(args))),
  );
}

export class LoadReceiptPreview extends Command.Service<LoadReceiptPreview>()(
  "ledger/LoadReceiptPreview",
  {
    args: {
      groupId: Schema.String,
      receiptId: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.loadReceiptImage(args), (preview) =>
          GroupLedgerMessage.LoadedReceiptPreview({ preview }),
        ),
    ),
  );
}

export class ApplyReceiptSplit extends Command.Service<ApplyReceiptSplit>()(
  "ledger/ApplyReceiptSplit",
  {
    args: {
      groupId: Schema.String,
      expenseId: Schema.String,
      receiptId: Schema.String,
      merchant: Schema.NullOr(Schema.String),
      items: Schema.Array(ReceiptLineItem),
      taxMinor: Schema.Number,
      tipMinor: Schema.Number,
      discountMinor: Schema.Number,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.applyReceiptSplit(args))),
  );
}
