import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import {
  ScheduledSettlementsDialog,
  ScheduledSettlementsEvents,
} from "#/components/ScheduledSettlementsDialog.ts";
import { CURRENT_USER_ID } from "#/services/expenseSync/mappers.ts";
import type { GroupSnapshot, ScheduledSettlementInfo } from "#/state/ledgerSelectors.ts";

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

describe("ScheduledSettlementsDialog", () => {
  it("validates fields and emits RequestedCreate for a monthly £20 settlement", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ScheduledSettlementsDialog, {
          group: makeGroup(),
          schedules: [],
          loading: false,
          busy: false,
          online: true,
          error: null,
        });

        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Scheduled settlements · Flat 4B" }))
          .toExist();

        // Submitting without an amount shows validation error.
        yield* play.click(HtmlLocator.role("button", { name: "Schedule settlement" }));
        yield* play.expect(Locator.text("Enter an amount.")).toExist();
        expect(play.root.emitted).toEqual([]);

        // End date before start date shows date validation error.
        yield* play.type(HtmlLocator.label("Fixed amount (GBP)"), "20");
        yield* play.type(HtmlLocator.label("Start date"), "2027-02-01");
        yield* play.type(HtmlLocator.label("End date (optional)"), "2027-01-15");
        yield* play.click(HtmlLocator.role("button", { name: "Schedule settlement" }));
        yield* play.expect(Locator.text("End date must be on or after the start date.")).toExist();
        expect(play.root.emitted).toEqual([]);

        // Valid input emits RequestedCreate with minor units, frequency, dates, and note.
        yield* play.type(HtmlLocator.label("End date (optional)"), "2027-12-01");
        yield* play.type(HtmlLocator.label("Note (optional)"), "Rent transfer");
        yield* play.click(HtmlLocator.role("button", { name: "Schedule settlement" }));

        expect(play.root.emitted).toEqual([
          ScheduledSettlementsEvents.RequestedCreate({
            groupId: GROUP_TWINS,
            fromUser: CURRENT_USER_ID,
            toUser: OTHER_USER,
            baseAmountMinor: 2000,
            note: "Rent transfer",
            frequency: "monthly",
            startDate: "2027-02-01",
            endDate: "2027-12-01",
          }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });

  it("supports editing, pausing/resuming, and inline-confirmed deleting of existing schedules", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ScheduledSettlementsDialog, {
          group: makeGroup(),
          schedules: [SAMPLE_SCHEDULE],
          loading: false,
          busy: false,
          online: true,
          error: null,
        });

        yield* play.expect(Locator.text("You → Nicholas Gawley")).toExist();
        yield* play.expect(Locator.text("Rent transfer")).toExist();
        yield* play.expect(Locator.text("£20.00")).toExist();

        // Pause
        yield* play.click(HtmlLocator.role("button", { name: "Pause" }));
        expect(play.root.emitted[0]).toEqual(
          ScheduledSettlementsEvents.RequestedToggleStatus({
            groupId: GROUP_TWINS,
            scheduleId: "sched-1",
            status: "paused",
          }),
        );

        // Edit amount and frequency
        yield* play.click(HtmlLocator.role("button", { name: "Edit" }));
        yield* play.type(HtmlLocator.label("Fixed amount (GBP)"), "25");
        yield* play.click(HtmlLocator.role("button", { name: "Fortnightly" }));
        yield* play.click(HtmlLocator.role("button", { name: "Save changes" }));
        expect(play.root.emitted[1]).toEqual(
          ScheduledSettlementsEvents.RequestedUpdate({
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
          }),
        );

        // Inline delete confirmation
        yield* play.click(HtmlLocator.role("button", { name: "Delete" }));
        yield* play.click(HtmlLocator.role("button", { name: "Delete schedule" }));
        expect(play.root.emitted[2]).toEqual(
          ScheduledSettlementsEvents.RequestedDelete({
            groupId: GROUP_TWINS,
            scheduleId: "sched-1",
          }),
        );
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });
});
