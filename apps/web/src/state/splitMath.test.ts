import { describe, expect, it } from "vitest";
import { formatMinor } from "#/design/MoneyText.ts";
import {
  convertToBaseMinor,
  currencyExponent,
  inferSplitDefaults,
  splitEqualForPayer,
  splitReceiptPreview,
  splitWeightedWithPayer,
} from "#/state/splitMath.ts";

const ALICE = "00000000-0000-0000-0000-000000000001";
const BOB = "00000000-0000-0000-0000-000000000002";
const CAROL = "00000000-0000-0000-0000-000000000003";

describe("splitMath", () => {
  it("converts foreign currencies with MidpointNearestEven banker's rounding", () => {
    expect(convertToBaseMinor(1000, "GBP", "GBP", {})).toBe(1000);
    expect(convertToBaseMinor(1000, "EUR", "GBP", { EUR: "0.855" })).toBe(855);
    // 100 * 0.125 = 12.5 -> ties to even (12)
    expect(convertToBaseMinor(100, "EUR", "GBP", { EUR: "0.125" })).toBe(12);
    // 100 * 0.135 = 13.5 -> ties to even (14)
    expect(convertToBaseMinor(100, "EUR", "GBP", { EUR: "0.135" })).toBe(14);
    // 1000 JPY (0 decimals) * 0.0052 -> 5.20 GBP = 520p
    expect(convertToBaseMinor(1000, "JPY", "GBP", { JPY: "0.0052" })).toBe(520);
    expect(convertToBaseMinor(1000, "USD", "GBP", { EUR: "0.855" })).toBeNull();
  });

  it("uses the ledger's minor units where browsers round them away", () => {
    // ISO 4217 gives HUF and IDR two decimals; some Intl versions report none.
    expect(currencyExponent("HUF")).toBe(2);
    expect(currencyExponent("IDR")).toBe(2);
    expect(formatMinor(1_000_000, "HUF")).toMatch(/10,000\.00$/);
    // 10,000.00 HUF * 0.0022 -> 22.00 GBP
    expect(convertToBaseMinor(1_000_000, "HUF", "GBP", { HUF: "0.0022" })).toBe(2200);
  });

  it("absorbs odd pennies into payer's share regardless of UUID sort order", () => {
    expect(splitEqualForPayer(175, [ALICE, BOB], BOB)).toEqual([
      { userId: ALICE, amountMinor: 87 },
      { userId: BOB, amountMinor: 88 },
    ]);
    expect(splitEqualForPayer(100, [ALICE, BOB, CAROL], CAROL)).toEqual([
      { userId: ALICE, amountMinor: 33 },
      { userId: BOB, amountMinor: 33 },
      { userId: CAROL, amountMinor: 34 },
    ]);
  });

  it("splits proportionally by weights with Hamilton largest remainder", () => {
    expect(
      splitWeightedWithPayer(
        1000,
        [
          { userId: ALICE, weight: 2 },
          { userId: BOB, weight: 1 },
        ],
        ALICE,
      ),
    ).toEqual([
      { userId: ALICE, amountMinor: 667 },
      { userId: BOB, amountMinor: 333 },
    ]);
  });

  it("allocates receipt tax, tip, and Clubcard discount proportionally", () => {
    const res = splitReceiptPreview({
      items: [
        { name: "Milk", totalMinor: 600, assignedTo: [ALICE] },
        { name: "Bread", totalMinor: 400, assignedTo: [BOB] },
      ],
      taxMinor: 0,
      tipMinor: 100,
      discountMinor: 100,
      paidBy: ALICE,
    });
    expect(res).toEqual({
      ok: true,
      grandTotalMinor: 1000,
      shares: [
        { userId: ALICE, amountMinor: 600 },
        { userId: BOB, amountMinor: 400 },
      ],
    });

    const discountOnly = splitReceiptPreview({
      items: [
        { name: "Milk", totalMinor: 600, assignedTo: [ALICE] },
        { name: "Bread", totalMinor: 400, assignedTo: [BOB] },
      ],
      taxMinor: 0,
      tipMinor: 0,
      discountMinor: 100,
      paidBy: ALICE,
    });
    expect(discountOnly).toEqual({
      ok: true,
      grandTotalMinor: 900,
      shares: [
        { userId: ALICE, amountMinor: 540 },
        { userId: BOB, amountMinor: 360 },
      ],
    });
  });

  it("splits a tip equally when every assigned item is free", () => {
    expect(
      splitReceiptPreview({
        items: [{ name: "Free starter", totalMinor: 0, assignedTo: [ALICE, BOB] }],
        taxMinor: 0,
        tipMinor: 500,
        discountMinor: 0,
        paidBy: ALICE,
      }),
    ).toEqual({
      ok: true,
      grandTotalMinor: 500,
      shares: [
        { userId: ALICE, amountMinor: 250 },
        { userId: BOB, amountMinor: 250 },
      ],
    });
    expect(
      splitReceiptPreview({
        items: [{ name: "Milk", totalMinor: 100, assignedTo: [ALICE] }],
        taxMinor: 0,
        tipMinor: 0,
        discountMinor: 200,
      }),
    ).toEqual({ ok: false, error: "Discount exceeds items plus tax and tip." });
  });

  it("infers equal vs exact split defaults for expense editing", () => {
    expect(
      inferSplitDefaults(
        175,
        BOB,
        [
          { userId: ALICE, amountMinor: 87 },
          { userId: BOB, amountMinor: 88 },
        ],
        [ALICE, BOB, CAROL],
      ),
    ).toEqual({
      mode: "equal",
      selectedUserIds: [ALICE, BOB],
    });

    expect(
      inferSplitDefaults(
        1000,
        ALICE,
        [
          { userId: ALICE, amountMinor: 700 },
          { userId: BOB, amountMinor: 300 },
        ],
        [ALICE, BOB],
      ),
    ).toEqual({
      mode: "exact",
      exactMinorByUser: { [ALICE]: 700, [BOB]: 300 },
    });
  });
});
