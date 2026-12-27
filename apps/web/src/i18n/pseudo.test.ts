import { describe, expect, it } from "vitest";
import { en } from "#/i18n/en.ts";
import { pseudo } from "#/i18n/pseudo.ts";

describe("pseudo", () => {
  const text = pseudo(en);

  it("disguises text but not the values in it", () => {
    expect(text.actions.cancel).toBe("[Cáñçél~~]");
    expect(text.balances.youOweTo("£5.00", "Megan")).toBe("[Ýóú ówé £5.00 tó Megan~~~~~~~~]");
    expect(text.errors.noExchangeRate({ from: "EUR", to: "GBP" })).toContain("EUR tó GBP");
  });

  it("keeps the names the core fills in", () => {
    expect(text.labels.paid).toContain("{payer} páíd {payee}");
  });
});
