import { expect, type Page, test } from "@playwright/test";
import {
  balances,
  createGroup,
  generateInviteLink,
  groupWithTwoMembers,
  holdReplies,
  Persona,
  uniqueGroupName,
  usePersona,
} from "#e2e/support.ts";

const manage = async (page: Page, group: string) => {
  await page.getByRole("button", { name: "Manage" }).click();
  return page.getByRole("dialog", { name: `Manage ${group}` });
};

// Groups are deleted as Rowan: other tests sync all of Joshua's groups at the same time, and one
// deleted halfway through fails that sync.
test.describe("closing group settings before a change is saved", () => {
  test("still shows the new name", async ({ page }) => {
    const group = uniqueGroupName();
    await createGroup(page, group);
    const release = await holdReplies(page, "PATCH", "**/v1/groups/*");

    const dialog = await manage(page, group);
    await dialog.getByRole("textbox", { name: "Group name" }).fill(`${group} Renamed`);
    await dialog.getByRole("button", { name: "Save" }).click();
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toBeHidden();
    release();

    await expect(page.getByRole("heading", { level: 1, name: `${group} Renamed` })).toBeVisible();
  });

  test("still shows that a member is gone", async ({ page, browser }) => {
    const { group } = await groupWithTwoMembers(page, browser);
    const release = await holdReplies(page, "DELETE", "**/v1/groups/*/members/*");

    const dialog = await manage(page, group);
    await dialog.getByRole("button", { name: "Remove" }).click();
    await dialog.getByRole("button", { name: "Remove member" }).click();
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toBeHidden();
    release();

    await expect(balances(page)).not.toContainText(Persona.megan);
  });

  test("still removes a deleted group", async ({ page }) => {
    await usePersona(page, Persona.rowan);
    const group = uniqueGroupName();
    await createGroup(page, group);
    const release = await holdReplies(page, "DELETE", "**/v1/groups/*");

    const dialog = await manage(page, group);
    await dialog.getByRole("button", { name: "Delete group" }).click();
    await dialog.getByRole("button", { name: "Confirm delete" }).click();
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toBeHidden();
    release();

    await expect(page.getByRole("link", { name: group })).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: group })).toHaveCount(0);
  });

  test("still shows that an invite link is revoked", async ({ page }) => {
    const group = uniqueGroupName();
    await createGroup(page, group);
    await generateInviteLink(page);
    const release = await holdReplies(page, "DELETE", "**/v1/groups/*/invites/*");

    const dialog = await manage(page, group);
    await dialog.getByRole("button", { name: "Revoke" }).click();
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toBeHidden();
    release();

    await manage(page, group);
    await expect(dialog.getByText("No active invite links.")).toBeVisible();
  });

  test("leaves the reader where they went meanwhile", async ({ page }) => {
    await usePersona(page, Persona.rowan);
    const other = uniqueGroupName();
    await createGroup(page, other);
    const group = uniqueGroupName();
    await createGroup(page, group);
    const release = await holdReplies(page, "DELETE", "**/v1/groups/*");

    const dialog = await manage(page, group);
    await dialog.getByRole("button", { name: "Delete group" }).click();
    await dialog.getByRole("button", { name: "Confirm delete" }).click();
    await dialog.getByRole("button", { name: "Done" }).click();
    await page.getByRole("link", { name: other }).click();
    await page.getByRole("button", { name: "+ Add expense" }).click();
    const add = page.getByRole("dialog", { name: "Add expense" });
    await add.getByRole("textbox", { name: "Description" }).fill("Lunch");
    release();

    await expect(page.getByRole("link", { name: group, includeHidden: true })).toHaveCount(0);
    await expect(add.getByRole("textbox", { name: "Description" })).toHaveValue("Lunch");
  });
});
