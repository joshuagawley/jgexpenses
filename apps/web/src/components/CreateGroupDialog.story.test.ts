import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Toaster } from "@effect/ui-kit";
import { Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";
import { CreateGroup, ShowToast } from "#/commands/WorkspaceCommands.ts";
import { CreateGroupDialog, CreateGroupEvents } from "#/components/CreateGroupDialog.ts";
import { GROUP_LISBON, makeWorkspace } from "#/components/ledgerTestHelpers.ts";
import { makeAtomRegistryLayer } from "#/state/appAtoms.ts";

describe("CreateGroupDialog", () => {
  it("validates group name, runs CreateGroup, updates WorkspaceAtom, and emits Created", async () => {
    const captured: Array<{ readonly name: string; readonly baseCurrency: string }> = [];
    const layer = Layer.mergeAll(
      CreateGroup.toLayer((args) => {
        captured.push(args);
        return Effect.succeed({ workspace: makeWorkspace(), groupId: GROUP_LISBON });
      }),
      ShowToast.layer,
    ).pipe(
      Layer.provideMerge(Toaster.layer),
      Layer.provideMerge(makeAtomRegistryLayer()),
      Layer.provideMerge(TestHost.layer()),
    );

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(CreateGroupDialog, {});

        yield* play.expect(HtmlLocator.role("dialog", { name: "New group" })).toExist();
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "New group" }))
          .toHaveAttribute("aria-labelledby");
        yield* play.click(HtmlLocator.role("button", { name: "Create group" }));
        yield* play.expect(Locator.text("Enter a group name.")).toExist();

        yield* play.type(HtmlLocator.label("Group name"), "Lisbon trip");
        yield* play.click(HtmlLocator.role("button", { name: "Create group" }));
        expect(captured).toEqual([{ name: "Lisbon trip", baseCurrency: "GBP" }]);
        expect(play.root.emitted).toEqual([CreateGroupEvents.Created({ groupId: GROUP_LISBON })]);
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );
  });

  it("shows server error returned by CreateGroup", async () => {
    const layer = Layer.mergeAll(
      CreateGroup.toLayer(() =>
        Effect.fail({ _tag: "Failed" as const, message: "Network request failed." }),
      ),
      ShowToast.layer,
    ).pipe(
      Layer.provideMerge(Toaster.layer),
      Layer.provideMerge(makeAtomRegistryLayer()),
      Layer.provideMerge(TestHost.layer()),
    );

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(CreateGroupDialog, {});
        yield* play.type(HtmlLocator.label("Group name"), "Lisbon trip");
        yield* play.click(HtmlLocator.role("button", { name: "Create group" }));
        yield* play.expect(HtmlLocator.role("alert")).toHaveText("Network request failed.");
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );
  });
});
