import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { GROUP_LISBON, GROUP_TWINS, makeWorkspace } from "#/components/ledgerTestHelpers.ts";
import { SplitBankDialog, SplitBankEvents } from "#/components/SplitBankDialog.ts";

describe("SplitBankDialog", () => {
  it("selects target group with Select and emits Submitted", async () => {
    const ws = makeWorkspace();
    const item = ws.bankInbox[0];
    const twins = ws.groups[0];
    if (!item || !twins) throw new Error("Expected bank/group fixture");
    const lisbon = { ...twins, groupId: GROUP_LISBON, name: "Lisbon trip" };

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(SplitBankDialog, {
          item,
          groups: [twins, lisbon],
          defaultGroupId: GROUP_TWINS,
        });

        yield* play.expect(HtmlLocator.role("dialog", { name: "Split transaction" })).toExist();
        yield* play.expect(Locator.text("Sainsbury's Local · £16.40")).toExist();
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Split transaction" }))
          .toHaveAttribute("aria-labelledby");
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Split transaction" }))
          .toHaveAttribute("aria-describedby");
        yield* play.click(HtmlLocator.role("combobox", { name: "Group" }));
        yield* play.click(HtmlLocator.role("option", { name: "Lisbon trip" }));
        yield* play.click(HtmlLocator.role("button", { name: "Continue" }));
        expect(play.root.emitted).toEqual([
          SplitBankEvents.Submitted({
            bankId: item.id,
            groupId: GROUP_LISBON,
          }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });
});
