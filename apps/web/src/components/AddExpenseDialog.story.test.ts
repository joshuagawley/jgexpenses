import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Toaster } from "@effect/ui-kit";
import { Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";
import {
  CreateRecurringExpense,
  RecordOfflineExpense,
  ShowToast,
  UpdateOfflineExpense,
  UpdateRecurringExpense,
} from "#/commands/WorkspaceCommands.ts";
import { AddExpenseDialog, AddExpenseEvents } from "#/components/AddExpenseDialog.ts";
import {
  GROUP_LISBON,
  GROUP_TWINS,
  makeWorkspace,
  OTHER_USER,
  THIRD_USER,
} from "#/components/ledgerTestHelpers.ts";
import { DayRateQuery } from "#/queries/ledgerQueries.ts";
import { makeAtomRegistryLayer } from "#/state/appAtoms.ts";
import type { DayRate, RecurringExpenseInfo } from "#/state/ledgerSelectors.ts";
import { CURRENT_USER_ID } from "#/state/session.ts";

const makeTestLayer = (opts?: {
  readonly online?: boolean;
  readonly dayRate?: (args: {
    readonly from: string;
    readonly to: string;
    readonly date: string;
  }) => DayRate | null;
}) => {
  const workspace = makeWorkspace();
  const recorded: Array<unknown> = [];
  const updated: Array<unknown> = [];
  const createdRecurring: Array<unknown> = [];
  const updatedRecurring: Array<unknown> = [];
  const rateRequests: Array<{ readonly from: string; readonly to: string; readonly date: string }> =
    [];

  const savedRecurring = (id: string, input: Record<string, unknown>): RecurringExpenseInfo => ({
    id,
    groupId: String(input.groupId),
    description: String(input.description),
    paidBy: String(input.paidBy),
    amountMinor: Number(input.amountMinor),
    currency: String(input.currency),
    split: input.split as RecurringExpenseInfo["split"],
    frequency: input.frequency as RecurringExpenseInfo["frequency"],
    startDate: String(input.startDate),
    endDate: (input.endDate as string | null) ?? null,
    nextRunDate: String(input.startDate),
    status: "active",
    createdBy: CURRENT_USER_ID,
    waitingForRate: false,
  });

  const layer = Layer.mergeAll(
    DayRateQuery.toLayer((args) => {
      rateRequests.push(args);
      return Effect.succeed(opts?.dayRate ? opts.dayRate(args) : null);
    }),
    RecordOfflineExpense.toLayer((args) => {
      recorded.push(args);
      return Effect.succeed(workspace);
    }),
    UpdateOfflineExpense.toLayer((args) => {
      updated.push(args);
      return Effect.succeed(workspace);
    }),
    CreateRecurringExpense.toLayer((args) => {
      createdRecurring.push(args);
      return Effect.succeed({
        workspace,
        recurringExpense: savedRecurring("rec-new", args),
        materializedCount: 0,
      });
    }),
    UpdateRecurringExpense.toLayer((args) => {
      updatedRecurring.push(args);
      return Effect.succeed({
        workspace,
        recurringExpense: savedRecurring(args.recurringExpenseId, args),
        materializedCount: 0,
      });
    }),
    ShowToast.layer.pipe(Layer.provide(Toaster.layer)),
  ).pipe(
    Layer.provideMerge(makeAtomRegistryLayer({ workspace, online: opts?.online ?? true })),
    Layer.provideMerge(TestHost.layer()),
  );

  return { layer, recorded, updated, createdRecurring, updatedRecurring, rateRequests };
};

describe("AddExpenseDialog", () => {
  it("validates fields with @effect/ui Validation and records via command", async () => {
    const group = makeWorkspace().groups[0];
    if (!group) throw new Error("Expected group fixture");
    const env = makeTestLayer();
    const today = new Date().toLocaleDateString("en-CA");

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group,
          defaultPayerId: CURRENT_USER_ID,
        });

        yield* play.expect(HtmlLocator.role("dialog", { name: "Add expense" })).toExist();
        yield* play.expect(HtmlLocator.label("Amount")).toHaveAttribute("autofocus");
        yield* play.expect(HtmlLocator.role("combobox", { name: "Paid by" })).toHaveText("you▾");
        yield* play
          .expect(HtmlLocator.role("combobox", { name: "and split" }))
          .toHaveText("equally▾");
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Add expense" }))
          .toHaveAttribute("aria-labelledby");
        yield* play.click(HtmlLocator.role("button", { name: "Save" }));
        yield* play.expect(Locator.text("Enter a description.")).toExist();
        yield* play.expect(Locator.text("Enter an amount.")).toExist();

        yield* play.type(HtmlLocator.label("Description"), "Milk");
        yield* play.type(HtmlLocator.label("Amount"), "500000000000000");
        yield* play.click(HtmlLocator.role("button", { name: "Save" }));
        yield* play.expect(Locator.text("Enter an amount up to 1,000,000,000.")).toExist();
        expect(env.recorded).toEqual([]);
        expect(play.root.emitted).toEqual([]);

        yield* play.type(HtmlLocator.label("Amount"), "1.75");
        yield* play.click(HtmlLocator.role("combobox", { name: "Currency" }));
        yield* play.click(HtmlLocator.role("option", { name: "EUR" }));
        yield* play.click(HtmlLocator.role("button", { name: "Save" }));

        expect(env.rateRequests).toContainEqual({
          from: "EUR",
          to: "GBP",
          date: today,
        });
        expect(env.recorded).toEqual([
          {
            groupId: GROUP_TWINS,
            paidBy: CURRENT_USER_ID,
            description: "Milk",
            amountMinor: 175,
            currency: "EUR",
            split: { mode: "equal", participants: [CURRENT_USER_ID, OTHER_USER] },
            occurredOn: today,
          },
        ]);
        expect(play.root.emitted).toEqual([
          AddExpenseEvents.Saved({ groupId: GROUP_TWINS, recurring: false }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(env.layer)),
    );
  });

  it("asks before closing a form that has something in it", async () => {
    const group = makeWorkspace().groups[0];
    if (!group) throw new Error("Expected group fixture");
    const env = makeTestLayer();

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group,
          defaultPayerId: CURRENT_USER_ID,
        });
        const question = Locator.text("Discard this expense?");

        yield* play.type(HtmlLocator.label("Description"), "Milk");
        yield* play.click(HtmlLocator.role("button", { name: "Cancel" }));
        yield* play.expect(question).toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Keep editing" }));
        yield* play.expect(question).toBeAbsent();
        yield* play.expect(HtmlLocator.label("Description")).toHaveValue("Milk");
        expect(play.root.emitted).toEqual([]);

        yield* play.click(HtmlLocator.role("button", { name: "Cancel" }));
        yield* play.click(HtmlLocator.role("button", { name: "Discard" }));
        expect(play.root.emitted).toEqual([AddExpenseEvents.Cancelled()]);
      }).pipe(Effect.scoped, Effect.provide(env.layer)),
    );
  });

  it("names the group, and offers the others only when there are some", async () => {
    const group = makeWorkspace().groups[0];
    if (!group) throw new Error("Expected group fixture");
    const lisbon = { ...group, groupId: GROUP_LISBON, name: "Lisbon trip" };
    const picker = HtmlLocator.role("combobox", { name: "Group" });

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group,
          groups: [group],
          defaultPayerId: CURRENT_USER_ID,
        });
        yield* play.expect(Locator.text("In Twins")).toExist();
        yield* play.expect(picker).toBeAbsent();
      }).pipe(Effect.scoped, Effect.provide(makeTestLayer().layer)),
    );

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group,
          groups: [group, lisbon],
          defaultPayerId: CURRENT_USER_ID,
        });
        yield* play.expect(picker).toHaveText("Twins▾");
        yield* play.click(picker);
        yield* play.click(HtmlLocator.role("option", { name: "Lisbon trip" }));
        expect(play.root.emitted).toEqual([
          AddExpenseEvents.PickedGroup({ groupId: GROUP_LISBON }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(makeTestLayer().layer)),
    );
  });

  it("closes an untouched form without asking", async () => {
    const group = makeWorkspace().groups[0];
    if (!group) throw new Error("Expected group fixture");
    const env = makeTestLayer();

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group,
          defaultPayerId: CURRENT_USER_ID,
        });
        yield* play.click(HtmlLocator.role("button", { name: "Cancel" }));
        expect(play.root.emitted).toEqual([AddExpenseEvents.Cancelled()]);
      }).pipe(Effect.scoped, Effect.provide(env.layer)),
    );
  });

  it("supports custom exact and weighted splits", async () => {
    const group = makeWorkspace().groups[0];
    if (!group) throw new Error("Expected group fixture");
    const env = makeTestLayer();

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group,
          defaultPayerId: CURRENT_USER_ID,
        });

        yield* play.type(HtmlLocator.label("Description"), "Hotel");
        yield* play.type(HtmlLocator.label("Date"), "2026-06-05");
        yield* play.type(HtmlLocator.label("Amount"), "30.00");

        // Switch to Exact mode and validate mismatch before fixing
        yield* play.click(HtmlLocator.role("combobox", { name: "and split" }));
        yield* play.click(HtmlLocator.role("option", { name: "by exact amounts" }));
        yield* play.type(HtmlLocator.label("You (GBP)"), "20");
        yield* play.type(HtmlLocator.label("Nicholas Gawley (GBP)"), "5");
        yield* play.expect(Locator.text("£5.00 left to assign.")).toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Save" }));
        expect(env.recorded).toEqual([]);
        expect(play.root.emitted).toEqual([]);

        yield* play.type(HtmlLocator.label("Nicholas Gawley (GBP)"), "10");
        yield* play.click(HtmlLocator.role("button", { name: "Save" }));
        expect(env.recorded).toEqual([
          {
            groupId: GROUP_TWINS,
            paidBy: CURRENT_USER_ID,
            description: "Hotel",
            amountMinor: 3000,
            currency: "GBP",
            split: {
              mode: "exact",
              splits: [
                { user_id: CURRENT_USER_ID, amount_minor: 2000 },
                { user_id: OTHER_USER, amount_minor: 1000 },
              ],
            },
            occurredOn: "2026-06-05",
          },
        ]);
        expect(play.root.emitted).toEqual([
          AddExpenseEvents.Saved({ groupId: GROUP_TWINS, recurring: false }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(env.layer)),
    );
  });
});

describe("AddExpenseDialog for a bank transaction", () => {
  it("starts from the merchant, amount and bank date, and allows an uneven split", async () => {
    const ws = makeWorkspace();
    const group = ws.groups[0];
    if (!group) throw new Error("Expected group fixture");
    const env = makeTestLayer();
    const bankTransaction = {
      id: "bank-1",
      isoDate: "2026-11-03T12:00:00Z",
      merchant: "Sainsbury's Local",
      bank: "Monzo",
      amountMinor: 1640,
      currency: "GBP",
    };

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group,
          defaultPayerId: CURRENT_USER_ID,
          bankTransaction,
        });
        yield* play.click(HtmlLocator.role("combobox", { name: "and split" }));
        yield* play.click(HtmlLocator.role("option", { name: "by exact amounts" }));
        yield* play.type(HtmlLocator.label("You (GBP)"), "6.40");
        yield* play.type(HtmlLocator.label("Nicholas Gawley (GBP)"), "10");
        yield* play.click(HtmlLocator.role("button", { name: "Save" }));
        expect(env.recorded).toEqual([
          {
            groupId: GROUP_TWINS,
            bankId: "bank-1",
            paidBy: CURRENT_USER_ID,
            description: "Sainsbury's Local",
            amountMinor: 1640,
            currency: "GBP",
            split: {
              mode: "exact",
              splits: [
                { user_id: CURRENT_USER_ID, amount_minor: 640 },
                { user_id: OTHER_USER, amount_minor: 1000 },
              ],
            },
            occurredOn: "2026-11-03",
          },
        ]);
        expect(play.root.emitted).toEqual([
          AddExpenseEvents.Saved({ groupId: GROUP_TWINS, recurring: false }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(env.layer)),
    );
  });
});

describe("AddExpenseDialog exchange rates", () => {
  const eurRate = (date: string, rate: string): DayRate => ({
    date,
    from: "EUR",
    to: "GBP",
    rate,
    rateDate: date,
  });

  it("queries the rate for the chosen day and submits the one that fits", async () => {
    const group = makeWorkspace().groups[0];
    if (!group) throw new Error("Expected group fixture");

    const june = eurRate("2026-06-05", "0.8");
    const matchingEnv = makeTestLayer({ dayRate: () => june });
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group,
          defaultPayerId: CURRENT_USER_ID,
        });
        yield* play.type(HtmlLocator.label("Description"), "Hotel");
        yield* play.type(HtmlLocator.label("Amount"), "10");
        yield* play.type(HtmlLocator.label("Date"), "2026-06-05");
        yield* play.click(HtmlLocator.role("combobox", { name: "Currency" }));
        yield* play.click(HtmlLocator.role("option", { name: "EUR" }));
        yield* play
          .expect(Locator.text("≈ £8.00 in group currency · ECB rate for 5 Jun"))
          .toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Save" }));
        expect(matchingEnv.rateRequests).toContainEqual({
          from: "EUR",
          to: "GBP",
          date: "2026-06-05",
        });
        expect(matchingEnv.recorded).toMatchObject([{ amountMinor: 1000, dayRate: june }]);
      }).pipe(Effect.scoped, Effect.provide(matchingEnv.layer)),
    );

    // A rate from another day is not used: the cached 0.855 is, as an estimate.
    const staleEnv = makeTestLayer({ dayRate: () => eurRate("2026-06-04", "0.5") });
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group,
          defaultPayerId: CURRENT_USER_ID,
        });
        yield* play.type(HtmlLocator.label("Description"), "Hotel");
        yield* play.type(HtmlLocator.label("Amount"), "10");
        yield* play.type(HtmlLocator.label("Date"), "2026-06-05");
        yield* play.click(HtmlLocator.role("combobox", { name: "Currency" }));
        yield* play.click(HtmlLocator.role("option", { name: "EUR" }));
        yield* play.expect(Locator.text("≈ £8.55 in group currency · estimated rate")).toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Save" }));
        expect(staleEnv.recorded).toMatchObject([{ amountMinor: 1000 }]);
        expect(staleEnv.recorded[0]).not.toHaveProperty("dayRate.rate");
      }).pipe(Effect.scoped, Effect.provide(staleEnv.layer)),
    );
  });
});

describe("AddExpenseDialog for an expense shared with someone who has left", () => {
  const expenseWithFormerMember = (
    payer: { readonly payerId: string; readonly payerName: string; readonly payerIsMe: boolean },
    ...amounts: readonly [number, number]
  ) => ({
    id: "0193b8a0-0000-7000-8000-0000000000e1",
    groupId: GROUP_TWINS,
    groupName: "Twins",
    kind: "expense" as const,
    isoDate: "2026-06-05T12:00:00Z",
    title: "Hotel",
    ...payer,
    amountMinor: 1000,
    currency: "GBP",
    baseCurrency: "GBP",
    baseAmountMinor: 1000,
    fxIsEstimate: false,
    impactType: "credit" as const,
    impactMinor: 500,
    unsynced: false,
    concurrentEditFlagged: false,
    shares: [
      { userId: CURRENT_USER_ID, name: "You", amountMinor: amounts[0] },
      { userId: THIRD_USER, name: "Member", amountMinor: amounts[1] },
    ],
    receipt: null,
  });

  const rename = (initialEntry: ReturnType<typeof expenseWithFormerMember>) => {
    const group = makeWorkspace().groups[0];
    if (!group) throw new Error("Expected group fixture");
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(AddExpenseDialog, {
        group,
        defaultPayerId: CURRENT_USER_ID,
        initialEntry,
      });
      yield* play.type(HtmlLocator.label("Description"), "Hostel");
      yield* play.click(HtmlLocator.role("button", { name: "Save changes" }));
      return play;
    });
  };

  it("keeps their equal share", async () => {
    const env = makeTestLayer();
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* rename(
          expenseWithFormerMember(
            { payerId: CURRENT_USER_ID, payerName: "You", payerIsMe: true },
            500,
            500,
          ),
        );
        expect(env.updated).toMatchObject([
          {
            description: "Hostel",
            split: { mode: "equal", participants: [CURRENT_USER_ID, THIRD_USER] },
          },
        ]);
        expect(play.root.emitted).toEqual([
          AddExpenseEvents.Saved({ groupId: GROUP_TWINS, recurring: false }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(env.layer)),
    );
  });

  it("keeps their unequal share, and them as the payer", async () => {
    const env = makeTestLayer();
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* rename(
          expenseWithFormerMember(
            { payerId: THIRD_USER, payerName: "Member", payerIsMe: false },
            300,
            700,
          ),
        );
        yield* play.expect(HtmlLocator.role("combobox", { name: "Paid by" })).toHaveText("Member▾");
        expect(env.updated).toMatchObject([
          {
            paidBy: THIRD_USER,
            split: {
              mode: "exact",
              splits: [
                { user_id: CURRENT_USER_ID, amount_minor: 300 },
                { user_id: THIRD_USER, amount_minor: 700 },
              ],
            },
          },
        ]);
        expect(play.root.emitted).toEqual([
          AddExpenseEvents.Saved({ groupId: GROUP_TWINS, recurring: false }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(env.layer)),
    );
  });
});

describe("AddExpenseDialog for a repeating expense", () => {
  const flat = () => {
    const group = makeWorkspace().groups[0];
    if (!group) throw new Error("Expected group fixture");
    return group;
  };
  const RENT: RecurringExpenseInfo = {
    id: "rent",
    groupId: GROUP_TWINS,
    description: "Rent",
    paidBy: THIRD_USER,
    amountMinor: 90000,
    currency: "GBP",
    split: {
      mode: "weighted",
      weights: [
        { user_id: CURRENT_USER_ID, weight: 6000 },
        { user_id: OTHER_USER, weight: 4000 },
      ],
    },
    frequency: "fortnightly",
    startDate: "2027-01-01",
    endDate: "2027-06-01",
    nextRunDate: "2027-02-01",
    status: "paused",
    createdBy: CURRENT_USER_ID,
    waitingForRate: false,
  };
  const save = HtmlLocator.role("button", { name: "Save" });

  it("saves a schedule instead of a single expense once Repeat is chosen", async () => {
    const env = makeTestLayer({ online: true });
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group: flat(),
          defaultPayerId: CURRENT_USER_ID,
        });
        const endDate = HtmlLocator.label("End date (optional)");
        yield* play.expect(endDate).toBeAbsent();
        yield* play.click(HtmlLocator.role("combobox", { name: "Repeat" }));
        yield* play.click(HtmlLocator.role("option", { name: "Monthly" }));
        yield* play.type(HtmlLocator.label("Description"), "Rent");
        yield* play.type(HtmlLocator.label("Start date"), "2027-01-31");
        yield* play.type(HtmlLocator.label("Amount"), "900");
        yield* play
          .expect(
            Locator.text("Repeats on day 31 of each month, or the last day of shorter months"),
          )
          .toExist();

        yield* play.type(endDate, "2027-01-01");
        yield* play.click(save);
        yield* play.expect(Locator.text("End date must be on or after the start date.")).toExist();
        expect(env.createdRecurring).toEqual([]);
        expect(play.root.emitted).toEqual([]);

        yield* play.type(endDate, "2027-12-31");
        yield* play.click(save);
        expect(env.createdRecurring).toEqual([
          {
            groupId: GROUP_TWINS,
            description: "Rent",
            paidBy: CURRENT_USER_ID,
            amountMinor: 90000,
            currency: "GBP",
            split: { mode: "equal", participants: [CURRENT_USER_ID, OTHER_USER] },
            frequency: "monthly",
            startDate: "2027-01-31",
            endDate: "2027-12-31",
          },
        ]);
        expect(play.root.emitted).toEqual([
          AddExpenseEvents.Saved({ groupId: GROUP_TWINS, recurring: true }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(env.layer)),
    );
  });

  it("offline, saves nothing until Repeat is set back to Never", async () => {
    const env = makeTestLayer({ online: false });
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group: flat(),
          defaultPayerId: CURRENT_USER_ID,
        });
        yield* play.type(HtmlLocator.label("Description"), "Rent");
        yield* play.type(HtmlLocator.label("Amount"), "900");
        yield* play.click(HtmlLocator.role("combobox", { name: "Repeat" }));
        yield* play.click(HtmlLocator.role("option", { name: "Weekly" }));
        yield* play.expect(Locator.text("You are offline")).toExist();
        yield* play.click(save);
        expect(env.createdRecurring).toEqual([]);
        expect(env.recorded).toEqual([]);
        expect(play.root.emitted).toEqual([]);

        yield* play.click(HtmlLocator.role("combobox", { name: "Repeat" }));
        yield* play.click(HtmlLocator.role("option", { name: "Never" }));
        yield* play.click(save);
        expect(env.recorded).toHaveLength(1);
        expect(play.root.emitted).toEqual([
          AddExpenseEvents.Saved({ groupId: GROUP_TWINS, recurring: false }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(env.layer)),
    );
  });

  it("refuses exact amounts in a foreign currency", async () => {
    const env = makeTestLayer({ online: true });
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group: flat(),
          defaultPayerId: CURRENT_USER_ID,
          recurring: { ...RENT, paidBy: OTHER_USER, currency: "EUR" },
        });
        yield* play.click(HtmlLocator.role("combobox", { name: "and split" }));
        yield* play.click(HtmlLocator.role("option", { name: "by exact amounts" }));
        yield* play.expect(Locator.text("Exact amounts would stop adding up")).toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Save changes" }));
        expect(env.updatedRecurring).toEqual([]);
        expect(play.root.emitted).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(env.layer)),
    );
  });

  it("starts from the saved schedule, and needs a new payer if theirs has left", async () => {
    const env = makeTestLayer({ online: true });
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group: flat(),
          defaultPayerId: CURRENT_USER_ID,
          recurring: RENT,
        });
        const saveChanges = HtmlLocator.role("button", { name: "Save changes" });
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Edit repeating expense" }))
          .toExist();
        yield* play.click(HtmlLocator.role("combobox", { name: "Repeat" }));
        yield* play.expect(HtmlLocator.role("option", { name: "Monthly" })).toExist();
        yield* play.expect(HtmlLocator.role("option", { name: "Never" })).toBeAbsent();
        yield* play.click(HtmlLocator.role("option", { name: "Fortnightly" }));
        yield* play.expect(HtmlLocator.label("You %")).toHaveValue("60");
        yield* play.click(saveChanges);
        yield* play.expect(Locator.text("Select who paid.")).toExist();
        expect(env.updatedRecurring).toEqual([]);
        expect(play.root.emitted).toEqual([]);

        yield* play.click(HtmlLocator.role("combobox", { name: "Paid by" }));
        yield* play.click(HtmlLocator.role("option", { name: "Nicholas Gawley" }));
        yield* play.click(saveChanges);
        expect(env.updatedRecurring).toEqual([
          {
            groupId: GROUP_TWINS,
            recurringExpenseId: "rent",
            description: "Rent",
            paidBy: OTHER_USER,
            amountMinor: 90000,
            currency: "GBP",
            split: RENT.split,
            frequency: "fortnightly",
            startDate: "2027-01-01",
            endDate: "2027-06-01",
            clearEndDate: false,
          },
        ]);
        expect(play.root.emitted).toEqual([
          AddExpenseEvents.Saved({ groupId: GROUP_TWINS, recurring: true }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(env.layer)),
    );
  });
});
