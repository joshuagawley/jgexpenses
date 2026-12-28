import { Query } from "@effect/ui";
import { Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";
import { makeWorkspace } from "#/components/ledgerTestHelpers.ts";
import { WorkspacePollQuery } from "#/queries/ledgerQueries.ts";
import { ExpenseSync } from "#/services/ExpenseSync.ts";
import { ExpenseSyncError, UnauthenticatedError } from "#/services/expenseSync/errors.ts";

type Sync = typeof ExpenseSync.Service;

const poll = (sync: Pick<Sync, "refreshWorkspace" | "syncAllGroups">) => {
  const layer = WorkspacePollQuery.layer.pipe(
    Layer.provide(Layer.succeed(ExpenseSync, sync as Sync)),
    Layer.provideMerge(Query.layer()),
  );
  return Effect.runPromise(
    Effect.result(WorkspacePollQuery.get({})).pipe(Effect.provide(layer), Effect.scoped),
  );
};

describe("WorkspacePollQuery", () => {
  const clean = makeWorkspace();
  const pending = makeWorkspace({ totalPendingCount: 1 });

  it("only pulls when nothing is waiting to be sent", async () => {
    const result = await poll({
      refreshWorkspace: Effect.succeed(clean),
      syncAllGroups: Effect.die("must not sync"),
    });
    expect(result).toMatchObject({ _tag: "Success", success: clean });
  });

  it("sends what is still waiting after the pull", async () => {
    const result = await poll({
      refreshWorkspace: Effect.succeed(pending),
      syncAllGroups: Effect.succeed(clean),
    });
    expect(result).toMatchObject({ _tag: "Success", success: clean });
  });

  it("reports an expired session from the pull or the sync", async () => {
    const expired = Effect.fail(
      new ExpenseSyncError({ reason: new UnauthenticatedError({ message: "Sign in again." }) }),
    );
    const failure = {
      _tag: "Failure",
      failure: { _tag: "Unauthenticated", message: "Sign in again." },
    };
    expect(
      await poll({ refreshWorkspace: expired, syncAllGroups: Effect.succeed(clean) }),
    ).toMatchObject(failure);
    expect(
      await poll({ refreshWorkspace: Effect.succeed(pending), syncAllGroups: expired }),
    ).toMatchObject(failure);
  });
});
