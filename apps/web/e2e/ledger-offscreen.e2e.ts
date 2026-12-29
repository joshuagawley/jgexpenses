import { expect, test } from "@playwright/test";
import { addExpense, createGroup, uniqueGroupName } from "#e2e/support.ts";

test("a month below the screen can be found, focused and opened without scrolling to it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 320 });
  await createGroup(page, uniqueGroupName());
  for (const month of ["10", "09", "08", "07"]) {
    await addExpense(page, {
      description: `Rent ${month}`,
      amount: "10",
      date: `2026-${month}-05`,
    });
  }

  const last = page.getByRole("button", { name: /Rent 07/ });
  await expect(last).not.toBeInViewport();
  // Not in TypeScript's types. It searches as find-in-page does, here from the top again.
  const found = await page.evaluate("window.find('Rent 07', false, false, true)");
  expect(found).toBe(true);
  await expect(last).toBeInViewport();

  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(last).not.toBeInViewport();
  await last.focus();
  await expect(last).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(last).toHaveAttribute("aria-expanded", "true");
});
