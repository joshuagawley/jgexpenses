import { describe, expect, it } from "vitest";
import { fxRateLabel, type LedgerEntry } from "#/state/ledgerSelectors.ts";

const entry: LedgerEntry = {
  id: "exp-1",
  groupId: "g-1",
  groupName: "Lisbon Trip",
  kind: "expense",
  isoDate: "2026-12-13T10:00:00Z",
  title: "Airport Coffee",
  payerId: "u-1",
  payerName: "You",
  payerIsMe: true,
  amountMinor: 1000,
  currency: "USD",
  baseCurrency: "EUR",
  baseAmountMinor: 920,
  fxIsEstimate: true,
  impactType: "credit",
  impactMinor: 460,
  unsynced: false,
  concurrentEditFlagged: false,
  shares: [],
  receipt: null,
};

describe("fxRateLabel", () => {
  it("shows the rate in the group's currency, for foreign entries only", () => {
    expect(fxRateLabel({ ...entry, fxRateValue: "0.92" })).toBe("1 USD = €0.92");
    expect(fxRateLabel({ ...entry, currency: "EUR" })).toBeNull();
  });
});
