import { Layer } from "effect";
import * as account from "#/commands/accountCommands.ts";
import * as expense from "#/commands/expenseCommands.ts";
import * as group from "#/commands/groupCommands.ts";
import * as imports from "#/commands/importCommands.ts";
import * as settlement from "#/commands/settlementCommands.ts";
import { AuthService } from "#/services/AuthService.ts";
import { ExpenseSync } from "#/services/ExpenseSync.ts";

export * from "#/commands/accountCommands.ts";
export * from "#/commands/expenseCommands.ts";
export * from "#/commands/groupCommands.ts";
export * from "#/commands/importCommands.ts";
export * from "#/commands/messages.ts";
export * from "#/commands/settlementCommands.ts";

const { PersistTheme, ...commands } = {
  ...account,
  ...expense,
  ...group,
  ...imports,
  ...settlement,
};

export const LedgerCommandsLayer = Layer.mergeAll(
  PersistTheme.layer,
  ...Object.values(commands).map((command) => command.layer),
).pipe(Layer.provide(ExpenseSync.layerWasm.pipe(Layer.provideMerge(AuthService.layerLive))));
