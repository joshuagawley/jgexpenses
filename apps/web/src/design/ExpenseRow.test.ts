import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { TestHost } from "@effect/ui/testing";
import { Effect, Schema } from "effect";
import { expect, it } from "vitest";
import { ExpenseList } from "#/design/ExpenseRow.ts";
import { LedgerEntry } from "#/state/ledgerSelectors.ts";
import { sampleEntries } from "#/stories/fixtures.ts";

const Message = UiSchema.TaggedEnum({ Selected: { entryId: Schema.String } });

const select = (entry: LedgerEntry) => Message.Selected({ entryId: entry.id });

const List = Html.component({
  name: "List",
  props: Schema.Struct({ entries: Schema.Array(LedgerEntry) }),
  model: Schema.Struct({ selectedId: Schema.NullOr(Schema.String) }),
  message: Message,
}).make({
  init: () => ({ selectedId: null }),
  update: { Selected: ($, { entryId }) => $.evolve({ selectedId: entryId }) },
  view: (h, model) =>
    ExpenseList(h, {
      entries: h.props.entries,
      selectedEntryId: model.selectedId,
      showGroupName: false,
      onSelectEntry: select,
    }),
});

it("draws a row again when its entry or its selection changes", async () => {
  const [plain, other] = sampleEntries.map((entry) => ({
    ...entry,
    unsynced: false,
    concurrentEditFlagged: false,
  })) as unknown as readonly [LedgerEntry, LedgerEntry];
  const row = (name: RegExp) => HtmlLocator.role("button", { name });
  const dinner = new RegExp(plain.title);

  await Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(List, { entries: [plain, other] });
      expect(play.root.text()).not.toMatch(/Unsynced|Check shares/);

      play.root.setProps({ entries: [{ ...plain, unsynced: true }, other] });
      yield* play.expect(row(new RegExp(`${plain.title}.*Unsynced`))).toExist();

      play.root.setProps({ entries: [{ ...plain, concurrentEditFlagged: true }, other] });
      yield* play.expect(row(new RegExp(`${plain.title}.*Check shares`))).toExist();
      expect(play.root.text()).not.toContain("Unsynced");

      yield* play.click(row(dinner));
      yield* play.expect(row(dinner)).toHaveAttribute("aria-expanded", "true");
      yield* play.click(row(new RegExp(other.title)));
      yield* play.expect(row(dinner)).toHaveAttribute("aria-expanded", "false");
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
  );
});
