import { Context, Effect, Layer, Record } from "effect";
import { makeAccountOps } from "#/services/expenseSync/accountOperations.ts";
import type { ExpenseSyncError } from "#/services/expenseSync/errors.ts";
import { makeGroupOps } from "#/services/expenseSync/groupOperations.ts";
import { makeLedgerOps } from "#/services/expenseSync/ledgerOperations.ts";
import { makeReceiptOps } from "#/services/expenseSync/receiptOperations.ts";
import { makeSyncRuntime } from "#/services/expenseSync/runtime.ts";
import { makeScheduledSettlementOps } from "#/services/expenseSync/scheduledSettlementOperations.ts";
import { makeSyncEngineOps } from "#/services/expenseSync/syncEngine.ts";

type Operation =
  | Effect.Effect<unknown, ExpenseSyncError>
  | ((input: never) => Effect.Effect<unknown, ExpenseSyncError>);

const makeExpenseSync = Effect.gen(function* () {
  const rt = yield* makeSyncRuntime;
  const syncOps = yield* makeSyncEngineOps(rt);
  const { loadDayRate, ...ledgerOps } = makeLedgerOps(rt, syncOps);
  const { reportError, ...accountOps } = yield* makeAccountOps(rt, syncOps);

  /** Gives each operation a span and reports its failures, both under the operation's name. */
  const guardAll = <Ops extends Record<string, Operation>>(ops: Ops): Ops =>
    Record.map(ops, (op: Operation, name) => {
      const guarded = <A>(eff: Effect.Effect<A, ExpenseSyncError>) =>
        eff.pipe(
          Effect.tapError((err) => Effect.forkDetach(reportError(name)(err))),
          Effect.withSpan(`ExpenseSync.${name}`),
        );
      return Effect.isEffect(op) ? guarded(op) : (input: never) => guarded(op(input));
    }) as Ops;

  return {
    ...guardAll({
      loadWorkspace: syncOps.loadWorkspace,
      resetAndReloadWorkspace: syncOps.resetAndReloadWorkspace,
      syncAllGroups: syncOps.syncAllGroups,
      refreshWorkspace: syncOps.refreshWorkspace,
      dismissFailedSync: syncOps.dismissFailedSync,
      ...ledgerOps,
      ...makeGroupOps(rt, syncOps),
      ...makeScheduledSettlementOps(rt, syncOps),
      ...makeReceiptOps(rt, syncOps),
      ...accountOps,
    }),
    loadDayRate,
  };
});

export class ExpenseSync extends Context.Service<
  ExpenseSync,
  Effect.Success<typeof makeExpenseSync>
>()("app/ExpenseSync") {
  static readonly layerWasm = Layer.effect(ExpenseSync, makeExpenseSync);
}
