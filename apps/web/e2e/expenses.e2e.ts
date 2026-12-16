import { expect, test } from "@playwright/test";
import { addExpense, createGroup, sync, uniqueGroupName } from "#e2e/support.ts";

test("a new group's expense syncs to the server and survives a fresh device", async ({
  page,
  browser,
}) => {
  const group = uniqueGroupName();
  await createGroup(page, group);

  await addExpense(page, { description: "Dinner", amount: "30.00" });
  const row = page.getByRole("button", { name: /Dinner/ });
  await expect(row).toContainText("£30.00");
  await expect(row).toContainText("Unsynced");

  await sync(page);
  await expect(row).not.toContainText("Unsynced");

  // A fresh context has no local state, so anything it shows came from the server.
  const fresh = await (await browser.newContext()).newPage();
  await fresh.goto("/");
  await fresh.getByRole("link", { name: group }).click();
  await expect(fresh.getByRole("button", { name: /Dinner/ })).toContainText("£30.00");
});
