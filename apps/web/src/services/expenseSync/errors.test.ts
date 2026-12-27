import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { fromAppError } from "#/services/expenseSync/errors.ts";

const handled = (thrown: unknown) =>
  Effect.runPromise(
    Effect.fail(fromAppError(thrown)).pipe(
      Effect.catchReason("ExpenseSyncError", "UnauthenticatedError", (reason) =>
        Effect.succeed(`signed out: ${reason.message}`),
      ),
      Effect.catch((err) => Effect.succeed(err.message)),
    ),
  );

describe("fromAppError", () => {
  it("separates an expired session from every other failure", async () => {
    const error = (kind: string) =>
      JSON.stringify({ kind, problem: { code: "notAMember" }, message: "No.", status: 401 });
    expect(await handled(error("UnauthenticatedError"))).toBe(
      "signed out: You are not a member of this group.",
    );
    expect(await handled(error("ApiRejectedError"))).toBe("You are not a member of this group.");
  });

  it("treats anything the app did not describe as a local failure", () => {
    const error = fromAppError(new Error("unreachable"));
    expect(error.reason).toMatchObject({
      kind: "LocalStateError",
      message: "Something went wrong. Please try again.",
      detail: "Error: unreachable",
    });
  });
});
