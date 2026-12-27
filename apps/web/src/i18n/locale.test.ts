import { expect, it } from "vitest";
import { regionLocales } from "#/i18n/locale.ts";

it("takes numbers from the user's locale, and dates from their region", () => {
  expect(regionLocales("en-US")).toEqual({ numbers: "en-US-u-nu-latn", dates: "en-US" });
  expect(regionLocales("de-DE").dates).toBe("en-DE");
  expect(regionLocales("de").dates).toBe("en-DE");
  expect(regionLocales("en").dates).toBe("en-GB");
});
