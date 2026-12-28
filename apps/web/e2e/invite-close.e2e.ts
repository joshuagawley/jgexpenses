import { expect, test } from "@playwright/test";
import { balances, createGroup, Persona, uniqueGroupName } from "#e2e/support.ts";

test("someone added by email shows up even when the dialog closes first", async ({ page }) => {
  const group = uniqueGroupName();
  await createGroup(page, group);
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/v1/groups/*/members", async (route) => {
    const response = await route.fetch();
    await released;
    await route.fulfill({ response });
  });

  await page.getByRole("main").getByRole("button", { name: "Invite", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: `Invite to ${group}` });
  await dialog.getByRole("textbox", { name: "Add by email" }).fill("megan@example.com");
  await dialog.getByRole("button", { name: "Add" }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
  release();

  await expect(balances(page)).toContainText(Persona.megan);
});
