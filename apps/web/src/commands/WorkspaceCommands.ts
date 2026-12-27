import { Layer } from "effect";
import * as account from "#/commands/accountCommands.ts";
import * as expense from "#/commands/expenseCommands.ts";
import * as group from "#/commands/groupCommands.ts";
import * as imports from "#/commands/importCommands.ts";
import * as recurring from "#/commands/recurringCommands.ts";
import * as settlement from "#/commands/settlementCommands.ts";
import { ExpenseSync } from "#/services/ExpenseSync.ts";

export * from "#/commands/accountCommands.ts";
export * from "#/commands/expenseCommands.ts";
export * from "#/commands/groupCommands.ts";
export * from "#/commands/importCommands.ts";
export * from "#/commands/messages.ts";
export * from "#/commands/recurringCommands.ts";
export * from "#/commands/settlementCommands.ts";

const { PersistTheme, PersistShortcuts, ...commands } = {
  ...account,
  ...expense,
  ...group,
  ...imports,
  ...recurring,
  ...settlement,
};

export const LedgerCommandsLayer = Layer.mergeAll(
  PersistTheme.layer,
  PersistShortcuts.layer,
  ...Object.values(commands).map((command) => command.layer),
).pipe(Layer.provide(ExpenseSync.layerWasm));
