import { HtmlLocator } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { Effect, Layer } from "effect";
import { expect, it } from "vitest";
import { LoadWorkspace, RefreshWorkspace, SyncAllGroups } from "#/commands/WorkspaceCommands.ts";
import {
  GROUP_LISBON,
  GROUP_TWINS,
  makeBaseCommandsLayer,
  makeWorkspace,
  OTHER_USER,
  runGroupLedgerPlay,
  THIRD_USER,
} from "#/components/ledgerTestHelpers.ts";
import { WorkspacePollQuery } from "#/queries/ledgerQueries.ts";
import { AppRoute } from "#/routes.ts";
import { filterMembers } from "#/state/ledgerFilter.ts";
import type { LedgerEntry } from "#/state/ledgerSelectors.ts";
import { CURRENT_USER_ID } from "#/state/session.ts";

const entry = (
  fields: Pick<LedgerEntry, "id" | "title" | "isoDate"> & Partial<LedgerEntry>,
): LedgerEntry => ({
  groupId: GROUP_TWINS,
  groupName: "Twins",
  kind: "expense",
  payerId: CURRENT_USER_ID,
  payerName: "You",
  payerIsMe: true,
  amountMinor: 1000,
  currency: "GBP",
  baseCurrency: "GBP",
  baseAmountMinor: 1000,
  fxIsEstimate: false,
  impactType: "credit",
  impactMinor: 500,
  unsynced: false,
  concurrentEditFlagged: false,
  shares: [
    { userId: CURRENT_USER_ID, name: "You", amountMinor: 500 },
    { userId: OTHER_USER, name: "Nicholas Gawley", amountMinor: 500 },
  ],
  receipt: null,
  ...fields,
});

const makeLedgers = () => {
  const base = makeWorkspace();
  const twins = base.groups[0];
  if (!twins) throw new Error("Expected group fixture");
  const third = {
    userId: THIRD_USER,
    name: "Megan S",
    fullName: "Megan S",
    email: "megan@example.com",
    initials: "MS",
    isMe: false,
    netMinor: 0,
    breakdown: [],
  };
  const receipt = {
    receiptId: "r-1",
    merchant: "Pingo Doce",
    items: [],
    taxMinor: 0,
    tipMinor: 0,
    discountMinor: 0,
    needsReview: false,
  };
  return {
    ...base,
    groups: [
      {
        ...twins,
        entries: [
          entry({
            id: "paid",
            title: "Nicholas paid you",
            isoDate: "2026-12-18T12:00:00Z",
            kind: "settlement",
            payerId: OTHER_USER,
            payerName: "Nicholas",
            payerIsMe: false,
            payeeId: CURRENT_USER_ID,
            impactType: "settled",
            shares: [],
          }),
          entry({ id: "milk", title: "Milk", isoDate: "2026-12-10T12:00:00Z" }),
          entry({ id: "shop", title: "Groceries", isoDate: "2026-11-02T12:00:00Z", receipt }),
        ],
      },
      {
        ...twins,
        groupId: GROUP_LISBON,
        name: "Lisbon trip",
        members: [...twins.members, third],
        entries: [
          entry({
            id: "tram",
            title: "Tram",
            isoDate: "2026-12-11T12:00:00Z",
            groupId: GROUP_LISBON,
            groupName: "Lisbon trip",
            currency: "EUR",
            payerId: THIRD_USER,
            payerName: "Megan",
            payerIsMe: false,
          }),
        ],
      },
    ],
  };
};

const commands = () => {
  const loaded = Effect.succeed(makeLedgers());
  return Layer.mergeAll(
    makeBaseCommandsLayer(),
    LoadWorkspace.toLayer(() => loaded),
    SyncAllGroups.toLayer(() => loaded),
    RefreshWorkspace.toLayer(() => loaded),
    WorkspacePollQuery.toLayer(() => loaded),
  );
};

const row = (name: RegExp) => HtmlLocator.role("button", { name });
const control = (role: "combobox" | "searchbox", name: string) => HtmlLocator.role(role, { name });
const clear = HtmlLocator.role("button", { name: "Clear filters" });

it("searches and filters all expenses, and clears back to the whole ledger", async () => {
  await runGroupLedgerPlay({
    name: "TestAllFilterShell",
    route: AppRoute.All(),
    url: "/all",
    commands: commands(),
    body: (play) =>
      Effect.gen(function* () {
        const search = control("searchbox", "Search expenses");
        yield* play.expect(row(/Milk/)).toExist();
        yield* play.expect(clear).toBeAbsent();

        yield* play.type(search, "pingo");
        yield* play.expect(row(/Groceries/)).toExist();
        yield* play.expect(row(/Milk/)).toBeAbsent();
        yield* play.expect(Locator.text("Showing 1 of 4")).toExist();

        yield* play.type(search, "sushi");
        yield* play.expect(Locator.text("No matches")).toExist();
        yield* play.click(Locator.inside(HtmlLocator.role("search"), clear));
        yield* play.expect(row(/Milk/)).toExist();
        yield* play.expect(clear).toBeAbsent();

        yield* play.click(HtmlLocator.role("button", { name: "Filters" }));
        yield* play.change(control("combobox", "Member"), THIRD_USER);
        yield* play.expect(row(/Tram/)).toExist();
        yield* play.expect(Locator.text("Showing 1 of 4")).toExist();
        yield* play.click(clear);

        yield* play.change(control("combobox", "Currency"), "GBP");
        yield* play.change(control("combobox", "Type"), "expense");
        yield* play.expect(Locator.text("Showing 2 of 4")).toExist();
        yield* play.type(HtmlLocator.label("From"), "2026-12-01");
        yield* play.type(HtmlLocator.label("To"), "2026-12-31");
        yield* play.expect(row(/Milk/)).toExist();
        yield* play.expect(Locator.text("Showing 1 of 4")).toExist();
        yield* play.expect(HtmlLocator.role("button", { name: "Filters (4)" })).toExist();
      }),
  });
});

it("keeps a group's balance whole while its ledger is filtered", async () => {
  await runGroupLedgerPlay({
    name: "TestGroupFilterShell",
    route: AppRoute.Group({ params: { groupId: GROUP_TWINS } }),
    url: `/groups/${GROUP_TWINS}`,
    commands: commands(),
    body: (play) =>
      Effect.gen(function* () {
        const balances = Locator.attr("aria-label", "Balances and details");
        yield* play.expect(balances).toHaveText(/£0\.87/);
        yield* play.type(control("searchbox", "Search expenses"), "nothing like this");
        yield* play.expect(Locator.text("Showing 0 of 3")).toExist();
        yield* play.expect(balances).toHaveText(/£0\.87/);
      }),
  });
});

it("offers each member once, with you first", () => {
  expect(filterMembers(makeLedgers().groups).map((m) => m.name)).toEqual([
    "You",
    "Megan S",
    "Nicholas Gawley",
  ]);
});
