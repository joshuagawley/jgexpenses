import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { AddExpenseDialog, AddExpenseEvents } from "#/components/AddExpenseDialog.ts";
import {
  GROUP_TWINS,
  makeWorkspace,
  OTHER_USER,
  THIRD_USER,
} from "#/components/ledgerTestHelpers.ts";
import type { RecurringExpenseInfo } from "#/state/ledgerSelectors.ts";
import { CURRENT_USER_ID } from "#/state/session.ts";

describe("AddExpenseDialog", () => {
  it("validates fields with @effect/ui Validation and emits typed Submitted event", async () => {
    const group = makeWorkspace().groups[0];
    if (!group) throw new Error("Expected group fixture");

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group,
          defaultPayerId: CURRENT_USER_ID,
        });

        yield* play.expect(HtmlLocator.role("dialog", { name: "Add expense" })).toExist();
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
        expect(play.root.emitted).toEqual([]);

        yield* play.type(HtmlLocator.label("Amount"), "1.75");
        yield* play.click(HtmlLocator.role("combobox", { name: "Currency" }));
        yield* play.click(HtmlLocator.role("option", { name: "EUR" }));
        yield* play.click(HtmlLocator.role("button", { name: "Save" }));
        expect(play.root.emitted).toEqual([
          AddExpenseEvents.RequestedDayRate({
            from: "EUR",
            to: "GBP",
            date: new Date().toLocaleDateString("en-CA"),
          }),
          AddExpenseEvents.Submitted({
            groupId: GROUP_TWINS,
            expenseId: null,
            paidBy: CURRENT_USER_ID,
            description: "Milk",
            amountMinor: 175,
            currency: "EUR",
            split: { mode: "equal", participants: [CURRENT_USER_ID, OTHER_USER] },
            occurredOn: new Date().toLocaleDateString("en-CA"),
          }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });

  it("asks before closing a form that has something in it", async () => {
    const group = makeWorkspace().groups[0];
    if (!group) throw new Error("Expected group fixture");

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
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });

  it("closes an untouched form without asking", async () => {
    const group = makeWorkspace().groups[0];
    if (!group) throw new Error("Expected group fixture");

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group,
          defaultPayerId: CURRENT_USER_ID,
        });
        yield* play.click(HtmlLocator.role("button", { name: "Cancel" }));
        expect(play.root.emitted).toEqual([AddExpenseEvents.Cancelled()]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });

  it("supports custom exact and weighted splits", async () => {
    const group = makeWorkspace().groups[0];
    if (!group) throw new Error("Expected group fixture");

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
        yield* play.click(HtmlLocator.role("button", { name: "Exact" }));
        yield* play.type(HtmlLocator.label("You (GBP)"), "20");
        yield* play.type(HtmlLocator.label("Nicholas Gawley (GBP)"), "5");
        yield* play.expect(Locator.text("£5.00 left to assign.")).toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Save" }));
        expect(play.root.emitted).toEqual([]);

        yield* play.type(HtmlLocator.label("Nicholas Gawley (GBP)"), "10");
        yield* play.click(HtmlLocator.role("button", { name: "Save" }));
        expect(play.root.emitted).toEqual([
          AddExpenseEvents.Submitted({
            groupId: GROUP_TWINS,
            expenseId: null,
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
          }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });
});

describe("AddExpenseDialog for a bank transaction", () => {
  it("starts from the merchant, amount and bank date, and allows an uneven split", async () => {
    const ws = makeWorkspace();
    const group = ws.groups[0];
    if (!group) throw new Error("Expected group fixture");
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
        yield* play.click(HtmlLocator.role("button", { name: "Exact" }));
        yield* play.type(HtmlLocator.label("You (GBP)"), "6.40");
        yield* play.type(HtmlLocator.label("Nicholas Gawley (GBP)"), "10");
        yield* play.click(HtmlLocator.role("button", { name: "Save" }));
        expect(play.root.emitted).toEqual([
          AddExpenseEvents.Submitted({
            groupId: GROUP_TWINS,
            expenseId: null,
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
          }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });
});

describe("AddExpenseDialog exchange rates", () => {
  const eurRate = (date: string, rate: string) => ({
    date,
    from: "EUR",
    to: "GBP",
    rate,
    rateDate: date,
  });

  it("asks for the rate of the chosen day and submits the one that fits", async () => {
    const group = makeWorkspace().groups[0];
    if (!group) throw new Error("Expected group fixture");
    const fill = (dayRate: ReturnType<typeof eurRate>) =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group,
          defaultPayerId: CURRENT_USER_ID,
          dayRate,
        });
        yield* play.type(HtmlLocator.label("Description"), "Hotel");
        yield* play.type(HtmlLocator.label("Amount"), "10");
        yield* play.type(HtmlLocator.label("Date"), "2026-06-05");
        yield* play.click(HtmlLocator.role("combobox", { name: "Currency" }));
        yield* play.click(HtmlLocator.role("option", { name: "EUR" }));
        return play;
      });

    await Effect.runPromise(
      Effect.gen(function* () {
        const june = eurRate("2026-06-05", "0.8");
        const play = yield* fill(june);
        yield* play
          .expect(Locator.text("≈ £8.00 in group currency · ECB rate for 05 Jun"))
          .toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Save" }));
        expect(play.root.emitted).toMatchObject([
          { _tag: "RequestedDayRate", from: "EUR", to: "GBP", date: "2026-06-05" },
          { _tag: "Submitted", amountMinor: 1000, dayRate: june },
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );

    await Effect.runPromise(
      Effect.gen(function* () {
        // A rate left over from another day is not used: the cached 0.855 is, as an estimate.
        const play = yield* fill(eurRate("2026-06-04", "0.5"));
        yield* play.expect(Locator.text("≈ £8.55 in group currency · estimated rate")).toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Save" }));
        const submitted = play.root.emitted.at(-1);
        expect(submitted).toMatchObject({ _tag: "Submitted", amountMinor: 1000 });
        expect(submitted).not.toHaveProperty("dayRate.rate");
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });
});

describe("AddExpenseDialog for an expense shared with someone who has left", () => {
  const expenseWithFormerMember = (
    payer: { readonly payerId: string; readonly payerName: string },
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
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* rename(
          expenseWithFormerMember({ payerId: CURRENT_USER_ID, payerName: "You" }, 500, 500),
        );
        expect(play.root.emitted).toMatchObject([
          {
            _tag: "Submitted",
            description: "Hostel",
            split: { mode: "equal", participants: [CURRENT_USER_ID, THIRD_USER] },
          },
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });

  it("keeps their unequal share, and them as the payer", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* rename(
          expenseWithFormerMember({ payerId: THIRD_USER, payerName: "Member" }, 300, 700),
        );
        yield* play.expect(HtmlLocator.role("combobox", { name: "Paid by" })).toHaveText("Member▾");
        expect(play.root.emitted).toMatchObject([
          {
            _tag: "Submitted",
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
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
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
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group: flat(),
          defaultPayerId: CURRENT_USER_ID,
          online: true,
        });
        const endDate = HtmlLocator.label("End date (optional)");
        yield* play.expect(endDate).toBeAbsent();
        yield* play.click(HtmlLocator.role("button", { name: "Monthly" }));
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
        expect(play.root.emitted).toEqual([]);

        yield* play.type(endDate, "2027-12-31");
        yield* play.click(save);
        expect(play.root.emitted).toEqual([
          AddExpenseEvents.SubmittedRepeating({
            groupId: GROUP_TWINS,
            recurringExpenseId: null,
            description: "Rent",
            paidBy: CURRENT_USER_ID,
            amountMinor: 90000,
            currency: "GBP",
            split: { mode: "equal", participants: [CURRENT_USER_ID, OTHER_USER] },
            frequency: "monthly",
            startDate: "2027-01-31",
            endDate: "2027-12-31",
          }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });

  it("offline, saves nothing until Repeat is set back to Never", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group: flat(),
          defaultPayerId: CURRENT_USER_ID,
          online: false,
        });
        yield* play.type(HtmlLocator.label("Description"), "Rent");
        yield* play.type(HtmlLocator.label("Amount"), "900");
        yield* play.click(HtmlLocator.role("button", { name: "Weekly" }));
        yield* play.expect(Locator.text("You are offline")).toExist();
        yield* play.click(save);
        expect(play.root.emitted).toEqual([]);

        yield* play.click(HtmlLocator.role("button", { name: "Never" }));
        yield* play.click(save);
        expect(play.root.emitted.map((event) => event._tag)).toEqual(["Submitted"]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });

  it("refuses exact amounts in a foreign currency", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group: flat(),
          defaultPayerId: CURRENT_USER_ID,
          recurring: { ...RENT, paidBy: OTHER_USER, currency: "EUR" },
          online: true,
        });
        yield* play.click(HtmlLocator.role("button", { name: "Exact" }));
        yield* play.expect(Locator.text("Exact amounts would stop adding up")).toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Save changes" }));
        expect(play.root.emitted).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });

  it("starts from the saved schedule, and needs a new payer if theirs has left", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group: flat(),
          defaultPayerId: CURRENT_USER_ID,
          recurring: RENT,
          online: true,
        });
        const saveChanges = HtmlLocator.role("button", { name: "Save changes" });
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Edit repeating expense" }))
          .toExist();
        yield* play.expect(HtmlLocator.role("button", { name: "Never" })).toBeAbsent();
        yield* play.expect(HtmlLocator.label("You %")).toHaveValue("60");
        yield* play.click(saveChanges);
        yield* play.expect(Locator.text("Select who paid.")).toExist();
        expect(play.root.emitted).toEqual([]);

        yield* play.click(HtmlLocator.role("combobox", { name: "Paid by" }));
        yield* play.click(HtmlLocator.role("option", { name: "Nicholas Gawley" }));
        yield* play.click(saveChanges);
        expect(play.root.emitted).toEqual([
          AddExpenseEvents.SubmittedRepeating({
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
          }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });
});
