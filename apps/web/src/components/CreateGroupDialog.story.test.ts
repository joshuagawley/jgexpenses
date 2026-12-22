import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { CreateGroupDialog, CreateGroupEvents } from "#/components/CreateGroupDialog.ts";

describe("CreateGroupDialog", () => {
  it("validates group name, reflects busy and error props, and emits Submitted event", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(CreateGroupDialog, { busy: false, error: null });

        yield* play.expect(HtmlLocator.role("dialog", { name: "New group" })).toExist();
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "New group" }))
          .toHaveAttribute("aria-labelledby");
        yield* play.click(HtmlLocator.role("button", { name: "Create group" }));
        yield* play.expect(Locator.text("Enter a group name.")).toExist();

        yield* play.type(HtmlLocator.label("Group name"), "Lisbon trip");
        yield* play.click(HtmlLocator.role("button", { name: "Create group" }));
        expect(play.root.emitted).toEqual([
          CreateGroupEvents.Submitted({
            name: "Lisbon trip",
            baseCurrency: "GBP",
          }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );

    await Effect.runPromise(
      Effect.gen(function* () {
        const busyPlay = yield* HtmlPlay.make(CreateGroupDialog, {
          busy: true,
          error: "Network request failed.",
        });
        yield* busyPlay.expect(HtmlLocator.role("alert")).toHaveText("Network request failed.");
        yield* busyPlay
          .expect(HtmlLocator.role("button", { name: "Creating…" }))
          .toHaveAttribute("disabled");
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });
});
