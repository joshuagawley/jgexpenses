import { describe, expect, it } from "vitest";
import { currencySymbol, formatMinor } from "#/design/MoneyText.ts";

describe("formatMinor", () => {
  it("formats 2-decimal currencies (GBP, EUR) using 10^2 scaling", () => {
    expect(formatMinor(1234, "GBP")).toBe("£12.34");
    expect(formatMinor(-505, "GBP")).toBe("£5.05");
    expect(formatMinor(100, "EUR")).toBe("€1.00");
  });

  it("formats 0-decimal currencies (JPY) without dividing by 100", () => {
    const expected = new Intl.NumberFormat("en-GB", {
      style: "currency",
      currency: "JPY",
    }).format(1500);
    expect(formatMinor(1500, "JPY")).toBe(expected);
  });

  it("formats 3-decimal currencies (BHD) using 10^3 scaling", () => {
    const expected = new Intl.NumberFormat("en-GB", {
      style: "currency",
      currency: "BHD",
    }).format(1.234);
    expect(formatMinor(1234, "BHD")).toBe(expected);
  });
});

describe("currencySymbol", () => {
  it("resolves currency symbols for GBP, EUR, and USD", () => {
    expect(currencySymbol("GBP")).toBe("£");
    expect(currencySymbol("EUR")).toBe("€");
    expect(currencySymbol("USD")).toContain("$");
  });
});
