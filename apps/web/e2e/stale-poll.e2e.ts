import { expect, test } from "@playwright/test";
import { addExpense, createGroup, sync, uniqueGroupName } from "#e2e/support.ts";

test("a new expense stays on screen while its sync is slow", async ({ page }) => {
  await createGroup(page, uniqueGroupName());
  await sync(page);

  // Every change starts two syncs. Holding the first lets the background poll's finish.
  const held: Array<() => void> = [];
  let holdNext = false;
  await page.route("**/v1/groups", async (route) => {
    if (holdNext) {
      holdNext = false;
      await new Promise<void>((resolve) => held.push(resolve));
    }
    await route.continue();
  });
  const releaseHeld = () => {
    for (const resolve of held.splice(0)) resolve();
  };

  holdNext = true;
  await addExpense(page, { description: "Dinner", amount: "30.00" });
  await sync(page);
  releaseHeld();
  // Lets the released sync finish, so that the next change starts its own.
  await page.waitForTimeout(500);

  // The poll's earlier results are from before this expense and must not replace it.
  await page.route("**/v1/groups/*/sync", (route) => route.abort());
  holdNext = true;
  await page.getByRole("button", { name: "+ Add expense" }).click();
  const dialog = page.getByRole("dialog", { name: "Add expense" });
  await dialog.getByRole("textbox", { name: "Description" }).fill("Taxi home");
  await dialog.getByRole("textbox", { name: "Amount" }).fill("12.00");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await page.waitForTimeout(500);
  await expect(page.getByRole("button", { name: "Taxi home" }).first()).toBeVisible();
  releaseHeld();
});
