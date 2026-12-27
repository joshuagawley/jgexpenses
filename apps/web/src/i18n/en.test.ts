import { describe, expect, it } from "vitest";
import { messages } from "#/i18n/index.ts";
import { pluralFor } from "#/i18n/plural.ts";

describe("messages", () => {
  it("words counts for one and for many", () => {
    const { repeatingExpense, schedules } = messages;
    expect(repeatingExpense.savedRecorded(1)).toBe("1 expense recorded");
    expect(repeatingExpense.savedRecorded(2)).toBe("2 expenses recorded");
    expect(repeatingExpense.splitBetween(1)).toBe("Split between 1 person");
    expect(schedules.settlementUpdated(2)).toBe(
      "Scheduled settlement updated · 2 payments recorded",
    );
  });

  it("previews a scheduled settlement as one sentence", () => {
    const preview = messages.schedules.settlementPreview.fortnightly({
      amount: "£5.00",
      from: "You",
      to: "Megan",
      start: "1 Jan 2027",
    });
    expect(preview).toBe(
      "Records £5.00 from You to Megan every 2 weeks starting 1 Jan 2027, regardless of current balance.",
    );
  });

  it("follows the plural rules of other languages", () => {
    const polish = pluralFor("pl");
    const forms = { one: "one", few: "few", many: "many", other: "other" };
    expect([1, 2, 5, 22].map((count) => polish(count, forms))).toEqual([
      "one",
      "few",
      "many",
      "few",
    ]);
  });
});
