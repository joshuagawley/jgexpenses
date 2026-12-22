import { Command } from "@effect/ui";
import { type Context, Effect, type Schema } from "effect";
import { GroupLedgerMessage, type GroupLedgerMsg } from "#/commands/messages.ts";
import { type AuthError, AuthService } from "#/services/AuthService.ts";
import { ExpenseSync } from "#/services/ExpenseSync.ts";
import type { ExpenseSyncError } from "#/services/expenseSync/errors.ts";
import type { WorkspaceSnapshot } from "#/state/ledgerSelectors.ts";

type WorkspaceCommandError = AuthError | ExpenseSyncError;
type Sync = Context.Service.Shape<typeof ExpenseSync>;
type Auth = Context.Service.Shape<typeof AuthService>;

export const succeeded = (workspace: WorkspaceSnapshot): GroupLedgerMsg =>
  GroupLedgerMessage.SucceededWorkspace({ workspace });

const toMessage = <A>(
  eff: Effect.Effect<A, WorkspaceCommandError>,
  onSuccess: (value: A) => GroupLedgerMsg,
  onFailure: (err: WorkspaceCommandError) => GroupLedgerMsg,
): Effect.Effect<GroupLedgerMsg> =>
  eff.pipe(
    Effect.map(onSuccess),
    Effect.catchReason("ExpenseSyncError", "UnauthenticatedError", (reason) =>
      Effect.succeed(GroupLedgerMessage.SessionExpired({ reason: reason.message })),
    ),
    Effect.catch((err) => Effect.succeed(onFailure(err))),
  );

/** Identifies one Command in Layer types, as a class per Command would. */
interface CommandId<out Name extends string> {
  readonly commandName: Name;
}

/** A Command that runs a workspace operation and reports its outcome as a ledger message. */
export const ledgerCommand = <
  const Name extends string,
  const Fields extends Schema.Struct.Fields,
  A,
>(
  name: Name,
  fields: Fields,
  run: (
    services: { readonly sync: Sync; readonly auth: Auth },
    args: Command.ArgsOf<Fields>,
  ) => Effect.Effect<A, WorkspaceCommandError>,
  onSuccess: (value: A, args: Command.ArgsOf<Fields>) => GroupLedgerMsg,
  {
    mode = "queue",
    onFailure = (err) => GroupLedgerMessage.FailedWorkspace({ reason: err.message }),
  }: {
    readonly mode?: Command.Mode;
    readonly onFailure?: (err: WorkspaceCommandError) => GroupLedgerMsg;
  } = {},
) => {
  const command = Command.Service<CommandId<Name>>()(`ledger/${name}`, {
    args: fields,
    success: GroupLedgerMessage,
    mode,
  });
  const layer = command.toLayer(
    Effect.gen(function* () {
      const services = { sync: yield* ExpenseSync, auth: yield* AuthService };
      return (args) => toMessage(run(services, args), (value) => onSuccess(value, args), onFailure);
    }),
  );
  return Object.assign(command, { layer });
};
