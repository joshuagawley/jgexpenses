import { Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import {
  GroupLedgerMessage,
  GroupLedgerNoDeps,
  LoadSnapshot,
  RecordOfflineExpense,
} from "./GroupLedger.ts";

describe("GroupLedger", () => {
  it("records an offline expense and updates pending outbox count", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* Story.make(GroupLedgerNoDeps, { groupName: "Flat 4B" });
          s.expectExact(LoadSnapshot);
          s.resolve(
            LoadSnapshot,
            GroupLedgerMessage.SucceededLoadSnapshot({
              snapshot: { pendingCount: 0, lastSeq: 0, expenses: [] },
            }),
          );

          s.send(GroupLedgerMessage.UpdatedDescription({ value: "Tesco Express" }));
          s.send(GroupLedgerMessage.UpdatedAmount({ value: "12.50" }));
          s.send(GroupLedgerMessage.SubmittedExpenseForm()).expectExact(RecordOfflineExpense);

          s.resolve(
            RecordOfflineExpense,
            GroupLedgerMessage.SucceededRecordExpense({
              snapshot: {
                pendingCount: 1,
                lastSeq: 0,
                expenses: [
                  {
                    expenseId: "exp-1",
                    description: "Tesco Express",
                    amountMinor: 1250,
                    currency: "GBP",
                    baseAmountMinor: 1250,
                  },
                ],
              },
            }),
          );

          expect(s.model.pendingCount).toBe(1);
          expect(s.model.expenses).toHaveLength(1);
          expect(s.model.description).toBe("");
        }),
      ),
    );
  });
});
