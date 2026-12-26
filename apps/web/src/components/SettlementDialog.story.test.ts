import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { OTHER_USER, THIRD_USER } from "#/components/ledgerTestHelpers.ts";
import { SettlementDialog, SettlementEvents } from "#/components/SettlementDialog.ts";

describe("SettlementDialog", () => {
  const lines = [
    { id: OTHER_USER, label: "You pay Nicholas", amountMinor: 7_000 },
    { id: THIRD_USER, label: "You pay Megan", amountMinor: 3_000 },
  ];
  const props = {
    title: "Settle up",
    submitLabel: "Record payments",
    currency: "EUR",
    lines,
    warning: null,
  };

  it("starts from the full amounts and records only part of one debt", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(SettlementDialog, props);
        yield* play.click(HtmlLocator.role("button", { name: "Record payments" }));
        yield* play.type(HtmlLocator.label("You pay Nicholas (EUR)"), "25.50");
        yield* play.type(HtmlLocator.label("You pay Megan (EUR)"), "0");
        yield* play.click(HtmlLocator.role("button", { name: "Record payments" }));
        expect(play.root.emitted).toEqual([
          SettlementEvents.Submitted({
            amounts: { [OTHER_USER]: 7_000, [THIRD_USER]: 3_000 },
          }),
          SettlementEvents.Submitted({ amounts: { [OTHER_USER]: 2_550 } }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });

  it("shows the unsynced warning and refuses to record nothing", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(SettlementDialog, {
          ...props,
          lines: lines.slice(0, 1),
          warning: "Other members may see an older balance.",
        });
        yield* play.expect(Locator.text("Other members may see an older balance.")).toExist();
        yield* play.type(HtmlLocator.label("You pay Nicholas (EUR)"), "0");
        yield* play.click(HtmlLocator.role("button", { name: "Record payments" }));
        yield* play.expect(Locator.text("Enter an amount.")).toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Cancel" }));
        yield* play.click(HtmlLocator.role("button", { name: "Discard" }));
        expect(play.root.emitted).toEqual([SettlementEvents.Cancelled()]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });
});
