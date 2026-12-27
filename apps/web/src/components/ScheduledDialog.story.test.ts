import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Toaster } from "@effect/ui-kit";
import { Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";
import {
  CreateScheduledSettlement,
  DeleteRecurringExpense,
  DeleteScheduledSettlement,
  ShowToast,
  UpdateRecurringExpense,
  UpdateScheduledSettlement,
} from "#/commands/WorkspaceCommands.ts";
import { ScheduledDialog, ScheduledEvents } from "#/components/ScheduledDialog.ts";
import { RecurringExpensesQuery, ScheduledSettlementsQuery } from "#/queries/ledgerQueries.ts";
import { makeAtomRegistryLayer } from "#/state/appAtoms.ts";
import {
  emptyWorkspace,
  type GroupSnapshot,
  type RecurringExpenseInfo,
  type ScheduledSettlementInfo,
} from "#/state/ledgerSelectors.ts";
import { CURRENT_USER_ID } from "#/state/session.ts";

const OTHER_USER = "0193b8a0-0000-7000-8000-000000000020";
const GROUP_TWINS = "0193b8a0-0000-7000-8000-000000000001";

const makeGroup = (): GroupSnapshot => ({
  groupId: GROUP_TWINS,
  name: "Flat 4B",
  baseCurrency: "GBP",
  fxRates: {},
  pendingCount: 0,
  lastSeq: 1,
  yourNetMinor: 0,
  yourSyncedNetMinor: 0,
  activeScheduledCount: 1,
  members: [
    {
      userId: CURRENT_USER_ID,
      name: "You",
      fullName: "Joshua Gawley",
      email: "self@joshuagawley.com",
      initials: "JG",
      isMe: true,
      netMinor: 0,
      breakdown: [],
    },
    {
      userId: OTHER_USER,
      name: "Nicholas Gawley",
      fullName: "Nicholas Gawley",
      email: "nicholas@example.com",
      initials: "NG",
      isMe: false,
      netMinor: 0,
      breakdown: [],
    },
  ],
  entries: [],
  failedItems: [],
});

const SAMPLE_SCHEDULE: ScheduledSettlementInfo = {
  id: "sched-1",
  groupId: GROUP_TWINS,
  fromUser: CURRENT_USER_ID,
  toUser: OTHER_USER,
  baseAmountMinor: 2000,
  note: "Rent transfer",
  frequency: "monthly",
  startDate: "2027-01-01",
  endDate: "2027-12-01",
  nextRunDate: "2027-02-01",
  status: "active",
  createdBy: CURRENT_USER_ID,
  createdAt: "2027-01-01T09:00:00Z",
  updatedAt: "2027-01-01T09:00:00Z",
};

const RENT: RecurringExpenseInfo = {
  id: "rent",
  groupId: GROUP_TWINS,
  description: "Rent",
  paidBy: OTHER_USER,
  amountMinor: 90000,
  currency: "GBP",
  split: { mode: "equal", participants: [CURRENT_USER_ID, OTHER_USER] },
  frequency: "monthly",
  startDate: "2027-01-01",
  endDate: null,
  nextRunDate: "2027-02-01",
  status: "active",
  createdBy: CURRENT_USER_ID,
  waitingForRate: false,
};

const makeLayer = (opts?: {
  readonly schedules?: readonly ScheduledSettlementInfo[];
  readonly recurring?: readonly RecurringExpenseInfo[];
  readonly calls?: Array<readonly [string, unknown]>;
}) => {
  const workspace = { ...emptyWorkspace, groups: [makeGroup()] };
  const record = (name: string) => (args: unknown) => {
    opts?.calls?.push([name, args]);
  };
  return Layer.mergeAll(
    ScheduledSettlementsQuery.toLayer(() => Effect.succeed(opts?.schedules ?? [])),
    RecurringExpensesQuery.toLayer(() => Effect.succeed(opts?.recurring ?? [])),
    CreateScheduledSettlement.toLayer((args) => {
      record("create")(args);
      return Effect.succeed({ workspace, schedule: SAMPLE_SCHEDULE, materializedCount: 0 });
    }),
    UpdateScheduledSettlement.toLayer((args) => {
      record("update")(args);
      return Effect.succeed({ workspace, schedule: SAMPLE_SCHEDULE, materializedCount: 0 });
    }),
    DeleteScheduledSettlement.toLayer((args) => {
      record("delete")(args);
      return Effect.succeed({ workspace, scheduleId: args.scheduleId });
    }),
    UpdateRecurringExpense.toLayer((args) => {
      record("updateRecurring")(args);
      return Effect.succeed({ workspace, recurringExpense: RENT, materializedCount: 0 });
    }),
    DeleteRecurringExpense.toLayer((args) => {
      record("deleteRecurring")(args);
      return Effect.succeed({ workspace, recurringExpenseId: args.recurringExpenseId });
    }),
    ShowToast.layer,
  ).pipe(
    Layer.provideMerge(Toaster.layer),
    Layer.provideMerge(makeAtomRegistryLayer({ workspace, online: true })),
    Layer.provideMerge(TestHost.layer()),
  );
};

describe("ScheduledDialog", () => {
  it("validates fields and runs CreateScheduledSettlement for a monthly £20 settlement", async () => {
    const calls: Array<readonly [string, unknown]> = [];
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ScheduledDialog, { groupId: GROUP_TWINS });

        yield* play.expect(HtmlLocator.role("dialog", { name: "Scheduled · Flat 4B" })).toExist();
        yield* play.click(HtmlLocator.role("button", { name: "+ Add settlement" }));

        yield* play.click(HtmlLocator.role("button", { name: "Schedule settlement" }));
        yield* play.expect(Locator.text("Enter an amount.")).toExist();
        expect(calls).toEqual([]);

        yield* play.type(HtmlLocator.label("Fixed amount (GBP)"), "20");
        yield* play.type(HtmlLocator.label("Start date"), "2027-02-01");
        yield* play.type(HtmlLocator.label("End date (optional)"), "2027-01-15");
        yield* play.click(HtmlLocator.role("button", { name: "Schedule settlement" }));
        yield* play.expect(Locator.text("End date must be on or after the start date.")).toExist();
        expect(calls).toEqual([]);

        yield* play.type(HtmlLocator.label("End date (optional)"), "2027-12-01");
        yield* play.type(HtmlLocator.label("Note (optional)"), "Rent transfer");
        yield* play.click(HtmlLocator.role("button", { name: "Schedule settlement" }));

        expect(calls).toEqual([
          [
            "create",
            {
              groupId: GROUP_TWINS,
              fromUser: CURRENT_USER_ID,
              toUser: OTHER_USER,
              baseAmountMinor: 2000,
              note: "Rent transfer",
              frequency: "monthly",
              startDate: "2027-02-01",
              endDate: "2027-12-01",
            },
          ],
        ]);
      }).pipe(Effect.scoped, Effect.provide(makeLayer({ calls }))),
    );
  });

  it("supports editing, pausing/resuming, and inline-confirmed deleting of existing schedules", async () => {
    const calls: Array<readonly [string, unknown]> = [];
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ScheduledDialog, { groupId: GROUP_TWINS });

        yield* play.expect(Locator.text("You → Nicholas Gawley")).toExist();
        yield* play.expect(Locator.text("Rent transfer")).toExist();
        yield* play.expect(Locator.text("£20.00")).toExist();

        yield* play.click(HtmlLocator.role("button", { name: "Pause" }));
        yield* play.click(HtmlLocator.role("button", { name: "Edit" }));
        yield* play.type(HtmlLocator.label("Fixed amount (GBP)"), "25");
        yield* play.click(HtmlLocator.role("button", { name: "Fortnightly" }));
        yield* play.click(HtmlLocator.role("button", { name: "Save changes" }));
        yield* play.click(HtmlLocator.role("button", { name: "Delete" }));
        yield* play.click(HtmlLocator.role("button", { name: "Delete schedule" }));

        expect(calls).toEqual([
          ["update", { groupId: GROUP_TWINS, scheduleId: "sched-1", status: "paused" }],
          [
            "update",
            {
              groupId: GROUP_TWINS,
              scheduleId: "sched-1",
              fromUser: CURRENT_USER_ID,
              toUser: OTHER_USER,
              baseAmountMinor: 2500,
              note: "Rent transfer",
              frequency: "fortnightly",
              startDate: "2027-01-01",
              endDate: "2027-12-01",
              clearEndDate: false,
            },
          ],
          ["delete", { groupId: GROUP_TWINS, scheduleId: "sched-1" }],
        ]);
      }).pipe(Effect.scoped, Effect.provide(makeLayer({ schedules: [SAMPLE_SCHEDULE], calls }))),
    );
  });

  it("lists repeating expenses and asks to add, edit, pause and delete them", async () => {
    const calls: Array<readonly [string, unknown]> = [];
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ScheduledDialog, { groupId: GROUP_TWINS });

        yield* play.expect(Locator.text("Every month · Next 1 Feb 2027")).toExist();
        yield* play.expect(Locator.text("Nicholas Gawley pays · Split between 2 people")).toExist();

        yield* play.click(HtmlLocator.role("button", { name: "+ Add expense" }));
        yield* play.click(HtmlLocator.role("button", { name: "Edit" }));
        yield* play.click(HtmlLocator.role("button", { name: "Pause" }));
        yield* play.click(HtmlLocator.role("button", { name: "Delete" }));
        yield* play
          .expect(Locator.text("Stop repeating this expense? Past expenses stay in the ledger."))
          .toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Delete schedule" }));

        expect(play.root.emitted).toEqual([
          ScheduledEvents.RequestedExpenseForm({ groupId: GROUP_TWINS, editing: null }),
          ScheduledEvents.RequestedExpenseForm({ groupId: GROUP_TWINS, editing: RENT }),
        ]);
        const ids = { groupId: GROUP_TWINS, recurringExpenseId: "rent" };
        expect(calls).toEqual([
          ["updateRecurring", { ...ids, status: "paused" }],
          ["deleteRecurring", ids],
        ]);
      }).pipe(Effect.scoped, Effect.provide(makeLayer({ recurring: [RENT], calls }))),
    );
  });

  it("says when an expense waits for a rate, and keeps its form from replacing an open one", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ScheduledDialog, { groupId: GROUP_TWINS });
        yield* play.expect(Locator.text("Every month · Waiting for an exchange rate")).toExist();
        yield* play.expect(HtmlLocator.role("button", { name: "Edit" })).toExist();
        yield* play.click(HtmlLocator.role("button", { name: "+ Add settlement" }));
        yield* play.expect(HtmlLocator.role("button", { name: "Edit" })).toBeAbsent();
        yield* play.expect(HtmlLocator.role("button", { name: "+ Add expense" })).toBeAbsent();
      }).pipe(
        Effect.scoped,
        Effect.provide(
          makeLayer({ recurring: [{ ...RENT, currency: "EUR", waitingForRate: true }] }),
        ),
      ),
    );
  });
});
