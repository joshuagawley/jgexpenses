import { expect, test } from "@playwright/test";
import { addExpense, createGroup, sync, uniqueGroupName } from "#e2e/support.ts";

test("syncing still works after the same user creates a group on another device", async ({
  page,
  browser,
}) => {
  const group = uniqueGroupName();
  await createGroup(page, group);

  // Second device, same (default) user, creates a group this device has never seen.
  const otherDevice = await (await browser.newContext()).newPage();
  const otherGroup = uniqueGroupName();
  await createGroup(otherDevice, otherGroup);
  await addExpense(otherDevice, { description: "Groceries", amount: "12.00" });
  await sync(otherDevice);

  await addExpense(page, { description: "Coffee", amount: "4.20" });
  await sync(page);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("link", { name: otherGroup }).click();
  await expect(page.getByRole("button", { name: /Groceries/ })).toHaveAccessibleName(/£12\.00/);
});
