import { expect, test } from "@playwright/test";
import { addExpense, balances, createGroup, sync, uniqueGroupName } from "#e2e/support.ts";

test("searches and filters a ledger offline without changing its balance", async ({
  page,
  context,
}) => {
  await createGroup(page, uniqueGroupName());
  await addExpense(page, { description: "Airport taxi", amount: "30.00", date: "2026-06-05" });
  await addExpense(page, { description: "Wine bar", amount: "12.00", date: "2026-07-03" });
  await sync(page);
  const taxi = page.getByRole("button", { name: /Airport taxi/ });
  const wine = page.getByRole("button", { name: /Wine bar/ });
  const balance = await balances(page).innerText();

  await context.setOffline(true);
  await page.getByRole("searchbox", { name: "Search expenses" }).pressSequentially("TAXI");
  await expect(taxi).toBeVisible();
  await expect(wine).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Showing 1 of 2" })).toBeVisible();
  expect(await balances(page).innerText()).toBe(balance);

  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page.getByLabel("From", { exact: true }).fill("2026-07-01");
  await expect(page.getByText("No matches")).toBeVisible();

  await page.getByRole("search").getByRole("button", { name: "Clear filters" }).click();
  await expect(taxi).toBeVisible();
  await expect(wine).toBeVisible();

  await page.getByRole("combobox", { name: "Type" }).selectOption({ label: "Settlements" });
  await expect(page.getByText("No matches")).toBeVisible();
  await page.getByRole("combobox", { name: "Type" }).selectOption({ label: "Expenses" });
  await page.getByLabel("From", { exact: true }).fill("2026-07-01");
  await expect(wine).toBeVisible();
  await expect(taxi).toBeHidden();
});
