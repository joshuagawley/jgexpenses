import { Command, type Query } from "@effect/ui";
import { type Context, Effect, type Schema } from "effect";
import { QueryError, toQueryError } from "#/queries/ledgerQueries.ts";
import { ExpenseSync } from "#/services/ExpenseSync.ts";
import type { ExpenseSyncError } from "#/services/expenseSync/errors.ts";
import { WorkspaceSnapshot } from "#/state/ledgerSelectors.ts";

export type Sync = Context.Service.Shape<typeof ExpenseSync>;

/** Identifies one Command in Layer types, as a class per Command would. */
interface CommandId<out Name extends string> {
  readonly commandName: Name;
}

/** A domain Command that calls `ExpenseSync` and surfaces typed `QueryError` failures. */
export const syncCommand = <
  const Name extends string,
  const Fields extends Schema.Struct.Fields,
  S extends Schema.Top,
>(
  name: Name,
  fields: Fields,
  success: S,
  run: (sync: Sync, args: Command.ArgsOf<Fields>) => Effect.Effect<S["Type"], ExpenseSyncError>,
  {
    mode = "queue",
    invalidates,
  }: {
    readonly mode?: Command.Mode;
    readonly invalidates?: (args: Command.ArgsOf<Fields>) => ReadonlyArray<Query.Target>;
  } = {},
) => {
  const command = Command.Service<CommandId<Name>>()(`ledger/${name}`, {
    args: fields,
    success,
    error: QueryError,
    mode,
    invalidates,
  });
  const layer = command.toLayer(
    Effect.gen(function* () {
      const sync = yield* ExpenseSync;
      return (args) => run(sync, args).pipe(Effect.mapError(toQueryError));
    }),
  );
  return Object.assign(command, { layer });
};

/** Shorthand for commands that mutate and return the updated `WorkspaceSnapshot`. */
export const workspaceCommand = <
  const Name extends string,
  const Fields extends Schema.Struct.Fields,
>(
  name: Name,
  fields: Fields,
  run: (
    sync: Sync,
    args: Command.ArgsOf<Fields>,
  ) => Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>,
  options?: {
    readonly mode?: Command.Mode;
    readonly invalidates?: (args: Command.ArgsOf<Fields>) => ReadonlyArray<Query.Target>;
  },
) => syncCommand(name, fields, WorkspaceSnapshot, run, options);
