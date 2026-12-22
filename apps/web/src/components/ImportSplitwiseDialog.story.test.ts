import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import {
  ImportSplitwiseDialog,
  ImportSplitwiseEvents,
  suggestMemberIds,
} from "#/components/ImportSplitwiseDialog.ts";
import type { SplitwisePreview } from "#/state/ledgerSelectors.ts";
import { sampleGroupOwed, sampleMembers } from "#/stories/fixtures.ts";

const preview: SplitwisePreview = {
  members: ["Jordan Green", "Priya S"],
  net_minor: [500, -500],
  expenses: 3,
  settlements: 1,
  no_effect: 0,
  already_recorded: 2,
};

describe("ImportSplitwiseDialog", () => {
  it("matches Splitwise names on full name, then first name, then the last pair left", () => {
    expect(suggestMemberIds(["Priya S", "Jordan Green", "Nick"], sampleMembers)).toEqual([
      "u-priya",
      "u-you",
      "u-nicholas",
    ]);
    expect(suggestMemberIds(["Sam", "Alex"], sampleMembers)).toEqual(["", ""]);
  });

  it("imports with the suggested members and refuses one member standing for two people", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ImportSplitwiseDialog, {
          group: sampleGroupOwed,
          preview,
          loading: false,
          busy: false,
          error: null,
        });

        yield* play.expect(Locator.text("Adds 3 expenses and 1 payment.")).toExist();
        yield* play.expect(Locator.text("2 rows are already here and will be skipped.")).toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Import" }));
        expect(play.root.emitted).toEqual([
          ImportSplitwiseEvents.Submitted({ groupId: "g-twins", memberIds: ["u-you", "u-priya"] }),
        ]);

        yield* play.click(HtmlLocator.role("combobox", { name: "Priya S · owes £5.00" }));
        yield* play.click(HtmlLocator.role("option", { name: "Jordan Green (you)" }));
        yield* play
          .expect(HtmlLocator.role("button", { name: "Import" }))
          .toHaveAttribute("disabled");
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });

  it("asks for everyone to join before importing more people than the group has", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ImportSplitwiseDialog, {
          group: sampleGroupOwed,
          preview: { ...preview, members: ["A", "B", "C", "D"], net_minor: [0, 0, 0, 0] },
          loading: false,
          busy: false,
          error: null,
        });

        yield* play
          .expect(
            Locator.text(
              "The export has 4 people but this group has 3. Invite everyone first, then import.",
            ),
          )
          .toExist();
        yield* play
          .expect(HtmlLocator.role("button", { name: "Import" }))
          .toHaveAttribute("disabled");
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });
});
