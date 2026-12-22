import { Command } from "@effect/ui";
import { Schema } from "effect";
import { matchSnapshot, matchWorkspace, syncCmd } from "#/commands/commandHelpers.ts";
import { GroupLedgerMessage } from "#/commands/messages.ts";

export class DismissBankTx extends Command.Service<DismissBankTx>()("ledger/DismissBankTx", {
  args: {
    bankId: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.dismissBankTransaction(args))),
  );
}

export class ImportBankStatement extends Command.Service<ImportBankStatement>()(
  "ledger/ImportBankStatement",
  {
    args: {
      file: Schema.instanceOf(File),
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.importBankStatement(args), (res) =>
          GroupLedgerMessage.ImportedBankStatementSucceeded(res),
        ),
    ),
  );
}

export class PreviewSplitwise extends Command.Service<PreviewSplitwise>()(
  "ledger/PreviewSplitwise",
  {
    args: { groupId: Schema.String, file: Schema.instanceOf(File) },
    success: GroupLedgerMessage,
    mode: "switch",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.previewSplitwise(args), ({ csv, preview }) =>
          GroupLedgerMessage.LoadedSplitwisePreview({ groupId: args.groupId, csv, preview }),
        ),
    ),
  );
}

export class ImportSplitwise extends Command.Service<ImportSplitwise>()("ledger/ImportSplitwise", {
  args: {
    groupId: Schema.String,
    csv: Schema.String,
    memberIds: Schema.Array(Schema.String),
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.importSplitwise(args), ({ workspace, summary }) =>
          GroupLedgerMessage.ImportedSplitwiseSucceeded({
            workspace,
            groupId: args.groupId,
            summary,
          }),
        ),
    ),
  );
}
