import { describe, expect, it } from "vitest";
import { formatDateParts, formatMinor, formatRate } from "#/design/MoneyText.ts";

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

  it("writes money as the region does", () => {
    expect(formatMinor(123_450, "EUR", "en-US")).toBe("€1,234.50");
    expect(formatMinor(123_450, "EUR", "de-DE")).toBe("1.234,50\u00a0€");
  });
});

describe("formatRate", () => {
  it("keeps every decimal place of the rate", () => {
    expect(formatRate("0.7912", "GBP")).toBe("£0.7912");
    expect(formatRate("0.7912", "GBP", "de-DE")).toBe("0,7912\u00a0£");
  });
});

describe("formatDateParts", () => {
  it("orders the day and month as the region does", () => {
    expect(formatDateParts("2026-10-04").dayMonth).toBe("4 Oct");
    expect(formatDateParts("2026-10-04", "en-US").dayMonth).toBe("Oct 4");
    expect(formatDateParts("2026-10-04").dayMonth).toBe("4 Oct");
  });

  it("gives every time of a UTC day the same parts, and the next day its own", () => {
    const parts = formatDateParts("2026-12-31T00:00:00Z");
    expect(parts).toMatchObject({ day: "31", monthShort: "Dec", monthYear: "December 2026" });
    expect(formatDateParts("2026-12-31T23:59:59Z")).toEqual(parts);
    expect(formatDateParts("2027-01-01T00:00:00Z")).toMatchObject({
      day: "01",
      monthYear: "January 2027",
    });
    expect(formatDateParts("1969-12-31").day).toBe("31");
  });
});
