import { describe, expect, it } from "vitest";
import {
  type GroupConfig,
  projectGroupSnapshot,
  type WasmGroupSnapshot,
} from "#/state/ledgerSelectors.ts";

const USER_ME = "00000000-0000-0000-0000-000000000001";
const USER_OTHER = "00000000-0000-0000-0000-000000000002";
const GROUP_EUR = "00000000-0000-0000-0000-000000000010";

const groupConfig: GroupConfig = {
  groupId: GROUP_EUR,
  name: "Lisbon Trip",
  baseCurrency: "EUR",
  serverSeq: 2,
  members: [
    {
      userId: USER_ME,
      name: "You",
      fullName: "Alice Example",
      email: "alice@example.com",
      initials: "AE",
      isMe: true,
    },
    {
      userId: USER_OTHER,
      name: "Bob Example",
      fullName: "Bob Example",
      email: "bob@example.com",
      initials: "BE",
      isMe: false,
    },
  ],
};

describe("projectGroupSnapshot", () => {
  it("projects balances, non-GBP FX labels, settlement timestamps, and unsynced flags", () => {
    const raw: WasmGroupSnapshot = {
      last_seq: 2,
      expenses: {
        "exp-1": {
          expense_id: "exp-1",
          description: "Airport Coffee",
          paid_by: USER_ME,
          original_amount: { amount_minor: 1000, currency: "USD" },
          fx_snapshot: {
            base_amount_minor: 920,
            base_currency: "EUR",
            rate: "0.92",
            source: "cached_estimate",
          },
          splits: [
            { user_id: USER_ME, amount_minor: 460 },
            { user_id: USER_OTHER, amount_minor: 460 },
          ],
          deleted: false,
          updated_at: "2026-12-15T10:00:00Z",
          occurred_on: "2026-12-13",
        },
        "exp-deleted": {
          expense_id: "exp-deleted",
          description: "Deleted",
          paid_by: USER_ME,
          original_amount: { amount_minor: 500, currency: "EUR" },
          fx_snapshot: {
            base_amount_minor: 500,
            base_currency: "EUR",
            rate: "1",
            source: "daily_official",
          },
          splits: [{ user_id: USER_ME, amount_minor: 500 }],
          deleted: true,
          updated_at: "2026-12-15T11:00:00Z",
          occurred_on: "2026-12-15",
        },
      },
      settlements: {
        "settle-1": {
          from: USER_OTHER,
          to: USER_ME,
          amount_minor: 200,
          created_at: "2026-12-16T09:30:00Z",
        },
      },
      net_balances: {
        [USER_ME]: 260,
        [USER_OTHER]: -260,
      },
      committed_balances: {
        [USER_ME]: 460,
        [USER_OTHER]: -460,
      },
      debts: [{ from: USER_OTHER, to: USER_ME, amount_minor: 260 }],
      pending_ids: ["settle-1"],
      pending_count: 1,
      failed_commands: [],
    };

    const snapshot = projectGroupSnapshot(groupConfig, raw, USER_ME);

    expect(snapshot.yourNetMinor).toBe(260);
    expect(snapshot.yourSyncedNetMinor).toBe(460);
    expect(snapshot.pendingCount).toBe(1);
    expect(snapshot.failedItems).toEqual([]);
    expect(snapshot.members[0]?.breakdown).toEqual([
      {
        otherUserId: USER_OTHER,
        otherName: "Bob Example",
        direction: "credit",
        amountMinor: 260,
      },
    ]);

    expect(snapshot.entries).toHaveLength(2);
    const [settlement, expense] = snapshot.entries;
    expect(settlement).toMatchObject({
      id: "settle-1",
      kind: "settlement",
      isoDate: "2026-12-16T09:30:00Z",
      title: "Bob paid you",
      impactType: "settled",
      impactMinor: 200,
      unsynced: true,
    });
    expect(expense).toMatchObject({
      id: "exp-1",
      isoDate: "2026-12-13T10:00:00Z",
      kind: "expense",
      fxRate: "1 USD = €0.92",
      fxIsEstimate: true,
      impactType: "credit",
      impactMinor: 460,
      unsynced: false,
    });
  });

  it("projects failed sync commands into failedItems", () => {
    const raw: WasmGroupSnapshot = {
      last_seq: 2,
      expenses: {},
      settlements: {},
      net_balances: {},
      committed_balances: {},
      debts: [],
      pending_ids: [],
      pending_count: 0,
      failed_commands: [
        {
          event_id: "ev-bad-1",
          summary: "Ghost Dinner",
          reason: "user is not a member of this group",
          created_at: "2026-12-16T12:00:00Z",
        },
      ],
    };

    const snapshot = projectGroupSnapshot(groupConfig, raw, USER_ME);
    expect(snapshot.failedItems).toEqual([
      {
        eventId: "ev-bad-1",
        groupId: GROUP_EUR,
        groupName: "Lisbon Trip",
        summary: "Ghost Dinner",
        reason: "user is not a member of this group",
        isoDate: "2026-12-16T12:00:00Z",
      },
    ]);
  });

  it("projects receipt details, concurrent edit flag, and cached fx_rates", () => {
    const raw: WasmGroupSnapshot = {
      last_seq: 3,
      expenses: {
        "exp-rec": {
          expense_id: "exp-rec",
          description: "Supermarket",
          paid_by: USER_ME,
          original_amount: { amount_minor: 1000, currency: "EUR" },
          fx_snapshot: {
            base_amount_minor: 1000,
            base_currency: "EUR",
            rate: "1",
            source: "daily_official",
          },
          splits: [
            { user_id: USER_ME, amount_minor: 600 },
            { user_id: USER_OTHER, amount_minor: 400 },
          ],
          deleted: false,
          updated_at: "2026-12-17T10:00:00Z",
          occurred_on: "2026-12-17",
          concurrent_edit_flagged: true,
        },
      },
      settlements: {},
      receipts: {
        "exp-rec": {
          receipt_id: "rec-1",
          merchant: "Pingo Doce",
          items: [{ name: "Wine", total_minor: 600, assigned_to: [USER_ME] }],
          tax_minor: 0,
          tip_minor: 0,
          discount_minor: 0,
          needs_review: true,
        },
      },
      fx_rates: { USD: "0.92" },
      net_balances: { [USER_ME]: 400, [USER_OTHER]: -400 },
      committed_balances: { [USER_ME]: 400, [USER_OTHER]: -400 },
      debts: [{ from: USER_OTHER, to: USER_ME, amount_minor: 400 }],
      pending_ids: [],
      pending_count: 0,
      failed_commands: [],
    };

    const snapshot = projectGroupSnapshot(groupConfig, raw, USER_ME);
    expect(snapshot.fxRates).toEqual({ USD: "0.92" });
    expect(snapshot.entries[0]).toMatchObject({
      id: "exp-rec",
      baseCurrency: "EUR",
      concurrentEditFlagged: true,
      receipt: {
        receiptId: "rec-1",
        merchant: "Pingo Doce",
        needsReview: true,
        items: [{ name: "Wine", totalMinor: 600, assignedTo: [USER_ME] }],
      },
    });
  });

  it("projects scheduled settlement note, scheduledSettlementId, and activeScheduledCount", () => {
    const raw: WasmGroupSnapshot = {
      last_seq: 4,
      expenses: {},
      settlements: {
        "sched-settle-1": {
          from: USER_ME,
          to: USER_OTHER,
          amount_minor: 2000,
          created_at: "2027-01-01T12:00:00Z",
          note: "Rent transfer",
          scheduled_settlement_id: "sched-1",
        },
      },
      net_balances: { [USER_ME]: 2000, [USER_OTHER]: -2000 },
      committed_balances: { [USER_ME]: 2000, [USER_OTHER]: -2000 },
      debts: [{ from: USER_OTHER, to: USER_ME, amount_minor: 2000 }],
      pending_ids: [],
      pending_count: 0,
      failed_commands: [],
    };

    const snapshot = projectGroupSnapshot(
      { ...groupConfig, activeScheduledCount: 2 },
      raw,
      USER_ME,
    );
    expect(snapshot.activeScheduledCount).toBe(2);
    expect(snapshot.entries[0]).toMatchObject({
      id: "sched-settle-1",
      kind: "settlement",
      title: "You paid Bob",
      note: "Rent transfer",
      scheduledSettlementId: "sched-1",
    });
  });
});
