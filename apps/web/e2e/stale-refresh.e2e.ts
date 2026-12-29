import { expect, test } from "@playwright/test";
import { createGroup, returnToTab, uniqueGroupName } from "#e2e/support.ts";

/** A promise that something else settles. */
const signal = () => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
};

test("a refresh that began before a group was created keeps the expense being typed", async ({
  page,
}) => {
  await createGroup(page, uniqueGroupName());

  // Holds one refresh's list of groups back until after the next group exists.
  const held = signal();
  const released = signal();
  await page.route(
    "**/v1/groups",
    async (route) => {
      const response = await route.fetch();
      held.resolve();
      await released.promise;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  await page.getByRole("link", { name: "All expenses" }).first().click();
  // A new page alone does not refresh so soon after the last one.
  await returnToTab(page);
  await held.promise;

  const group = uniqueGroupName();
  await page.getByRole("button", { name: "+ New" }).click();
  await page.getByRole("textbox", { name: "Group name" }).fill(group);
  await page.getByRole("button", { name: "Create group" }).click();
  await expect(page.getByRole("heading", { level: 1, name: group })).toBeVisible();

  await page.getByRole("button", { name: "+ Add expense" }).click();
  const dialog = page.getByRole("dialog", { name: "Add expense" });
  await dialog.getByRole("textbox", { name: "Description" }).fill("Lunch");
  const refreshed = page.waitForResponse("**/v1/groups");
  released.resolve();
  await refreshed;
  // Nothing on the page marks the end of a refresh that changes nothing.
  await page.waitForTimeout(500);

  await expect(dialog.getByRole("textbox", { name: "Description" })).toHaveValue("Lunch");
});
