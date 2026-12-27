import { HtmlLocator, HtmlPlay, TestFiles } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Toaster } from "@effect/ui-kit";
import { Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";
import { ImportSplitwise, ReadSplitwiseFile, ShowToast } from "#/commands/WorkspaceCommands.ts";
import {
  ImportSplitwiseDialog,
  ImportSplitwiseEvents,
  suggestMemberIds,
} from "#/components/ImportSplitwiseDialog.ts";
import { PreviewSplitwiseQuery } from "#/queries/ledgerQueries.ts";
import { makeAtomRegistryLayer } from "#/state/appAtoms.ts";
import { emptyWorkspace, type SplitwisePreview } from "#/state/ledgerSelectors.ts";
import { sampleGroupOwed, sampleMembers } from "#/stories/fixtures.ts";

const preview: SplitwisePreview = {
  members: ["Jordan Green", "Priya S"],
  net_minor: [500, -500],
  expenses: 3,
  settlements: 1,
  no_effect: 0,
  already_recorded: 2,
};

const makeLayer = (previewData: SplitwisePreview, imported: Array<readonly string[]> = []) => {
  const workspace = { ...emptyWorkspace, groups: [sampleGroupOwed] };
  return Layer.mergeAll(
    ReadSplitwiseFile.toLayer(() => Effect.succeed("csv-data")),
    PreviewSplitwiseQuery.toLayer(() => Effect.succeed(previewData)),
    ImportSplitwise.toLayer((args) => {
      imported.push(args.memberIds);
      return Effect.succeed({
        workspace,
        summary: { expenses: 3, settlements: 1, already_recorded: 2 },
      });
    }),
    ShowToast.layer,
  ).pipe(
    Layer.provideMerge(Toaster.layer),
    Layer.provideMerge(makeAtomRegistryLayer({ workspace })),
    Layer.provideMerge(TestFiles.layer),
    Layer.provideMerge(TestHost.layer()),
  );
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
    const imported: Array<readonly string[]> = [];
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ImportSplitwiseDialog, { groupId: "g-twins" });
        yield* play.click(HtmlLocator.role("button", { name: "Splitwise export" }));
        yield* TestFiles.choose([new File(["csv"], "export.csv", { type: "text/csv" })]);

        yield* play.expect(Locator.text("Adds 3 expenses and 1 payment.")).toExist();
        yield* play.expect(Locator.text("2 rows are already here and will be skipped.")).toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Import" }));
        expect(imported).toEqual([["u-you", "u-priya"]]);
        expect(play.root.emitted).toEqual([ImportSplitwiseEvents.Imported({ groupId: "g-twins" })]);

        yield* play.click(HtmlLocator.role("combobox", { name: "Priya S · owes £5.00" }));
        yield* play.click(HtmlLocator.role("option", { name: "Jordan Green (You)" }));
        yield* play
          .expect(HtmlLocator.role("button", { name: "Import" }))
          .toHaveAttribute("disabled");
      }).pipe(Effect.scoped, Effect.provide(makeLayer(preview, imported))),
    );
  });

  it("asks for everyone to join before importing more people than the group has", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ImportSplitwiseDialog, { groupId: "g-twins" });
        yield* play.click(HtmlLocator.role("button", { name: "Splitwise export" }));
        yield* TestFiles.choose([new File(["csv"], "export.csv", { type: "text/csv" })]);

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
      }).pipe(
        Effect.scoped,
        Effect.provide(
          makeLayer({ ...preview, members: ["A", "B", "C", "D"], net_minor: [0, 0, 0, 0] }),
        ),
      ),
    );
  });
});
