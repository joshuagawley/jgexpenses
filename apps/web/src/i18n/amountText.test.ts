import { describe, expect, it } from "vitest";
import { formatAmount, parseAmount } from "#/i18n/amountText.ts";

describe("parseAmount", () => {
  it.each(["en-GB", "en-US", "de-DE", "fr-FR", "de-CH"])(
    "reads either decimal separator in %s",
    (locale) => {
      for (const text of ["16.40", "16,40", "16.4", "16,4"]) {
        expect(parseAmount(text, 2, locale), text).toBe(16.4);
      }
      expect(parseAmount("16", 2, locale)).toBe(16);
      expect(parseAmount("16,", 2, locale)).toBe(16);
      expect(parseAmount(".5", 2, locale)).toBe(0.5);
      expect(parseAmount("1,234.50", 2, locale)).toBe(1234.5);
      expect(parseAmount("1.234,50", 2, locale)).toBe(1234.5);
      expect(parseAmount("1,234,567", 2, locale)).toBe(1_234_567);
    },
  );

  it("goes by the region when one separator could mean either", () => {
    expect(parseAmount("1,234", 3, "en-GB")).toBe(1234);
    expect(parseAmount("1.234", 3, "en-GB")).toBe(1.234);
    expect(parseAmount("1.234", 3, "de-DE")).toBe(1234);
    expect(parseAmount("1,234", 3, "de-DE")).toBe(1.234);
  });

  it("rejects what is not an amount", () => {
    for (const text of ["", ".", ",", "-5", "abc", "1.2.3", "1.234", "12,34.50", "1,234.5.0"]) {
      expect(parseAmount(text, 2, "en-GB"), text).toBeNull();
    }
    expect(parseAmount("16.40", 0, "en-GB")).toBeNull();
  });

  it.each(["en-GB", "en-US", "en-IN", "de-DE", "fr-FR", "de-CH", "sv-SE"])(
    "reads back what fields show in %s",
    (locale) => {
      for (const [value, digits] of [
        [0.05, 2],
        [1234.5, 2],
        [1_000_000_000, 2],
        [1640, 0],
        [1.234, 3],
      ] as const) {
        expect(parseAmount(formatAmount(value, digits, 0, locale), digits, locale)).toBe(value);
      }
    },
  );
});
