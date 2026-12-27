import { expect, test } from "@playwright/test";
import { addExpense, createGroup, sync, uniqueGroupName } from "#e2e/support.ts";

const REGIONS = [
  { locale: "en-GB", amount: "£1,234.50", taxi: "£16.40", field: "16.4", date: "05 Jun" },
  { locale: "en-US", amount: "£1,234.50", taxi: "£16.40", field: "16.4", date: "Jun 05" },
  { locale: "de-DE", amount: "1.234,50 £", taxi: "16,40 £", field: "16,4", date: "05 Jun" },
];

for (const { locale, amount, taxi, field, date } of REGIONS) {
  test.describe(locale, () => {
    test.use({ locale });

    test("reads either decimal separator, and shows amounts and dates its own way", async ({
      page,
    }) => {
      await createGroup(page, uniqueGroupName());
      await addExpense(page, { description: "Comma taxi", amount: "16,40", date: "2026-06-05" });
      await sync(page);
      await addExpense(page, { description: "Point taxi", amount: "16.40", date: "2026-06-05" });
      await sync(page);
      await addExpense(page, { description: "Rent", amount: "1.234,50", date: "2026-06-05" });
      await sync(page);

      const row = (name: RegExp) => page.getByRole("button", { name });
      await expect(row(/Comma taxi/)).toContainText(taxi);
      await expect(row(/Point taxi/)).toContainText(taxi);
      await expect(row(/Rent/)).toContainText(amount);

      await row(/Comma taxi/).click();
      await expect(page.getByText(date, { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      await expect(page.getByLabel("Amount", { exact: true })).toHaveValue(field);
    });
  });
}
