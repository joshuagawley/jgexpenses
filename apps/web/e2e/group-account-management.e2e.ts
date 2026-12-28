import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import {
  addExpense,
  createGroup,
  generateInviteLink,
  Persona,
  settleUp,
  sync,
  uniqueGroupName,
  usePersona,
} from "#e2e/support.ts";

test("renames a group, revokes an active invite link, removes a settled member, and deletes a settled group", async ({
  page,
  browser,
}) => {
  const group = uniqueGroupName();
  const renamed = `${group} Renamed`;
  await createGroup(page, group);

  // Rename the group via Manage dialog and verify persistence across reload
  await page.getByRole("button", { name: "Manage" }).click();
  let manageDialog = page.getByRole("dialog", { name: `Manage ${group}` });
  await manageDialog.getByRole("textbox", { name: "Group name" }).fill(renamed);
  await manageDialog.getByRole("button", { name: "Save" }).click();
  manageDialog = page.getByRole("dialog", { name: `Manage ${renamed}` });
  await expect(manageDialog).toBeVisible();
  await manageDialog.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("heading", { level: 1, name: renamed })).toBeVisible();

  await page.reload();
  await page.getByRole("link", { name: renamed }).click();
  await expect(page.getByRole("heading", { level: 1, name: renamed })).toBeVisible();

  // Generate an invite link, then revoke it in Manage and confirm joining with it fails
  const inviteUrl = await generateInviteLink(page);
  await page.getByRole("button", { name: "Manage" }).click();
  manageDialog = page.getByRole("dialog", { name: `Manage ${renamed}` });
  await manageDialog.getByRole("button", { name: "Revoke" }).click();
  await expect(manageDialog.getByText("No active invite links.")).toBeVisible();
  await manageDialog.getByRole("button", { name: "Done" }).click();

  const megan = await (await browser.newContext()).newPage();
  await usePersona(megan, Persona.megan);
  await megan.goto(inviteUrl);
  await megan.getByRole("button", { name: "Join group" }).click();
  await expect(megan.getByRole("heading", { level: 1, name: renamed })).toHaveCount(0);

  // Add Megan by email and record a shared expense so Megan has an unsettled balance
  await page.getByRole("main").getByRole("button", { name: "Invite", exact: true }).click();
  const inviteDialog = page.getByRole("dialog", { name: `Invite to ${renamed}` });
  await inviteDialog.getByRole("textbox", { name: "Add by email" }).fill("megan@example.com");
  await inviteDialog.getByRole("button", { name: "Add" }).click();
  await inviteDialog.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("complementary", { name: "Balances and details" })).toContainText(
    Persona.megan,
  );

  await addExpense(page, { description: "Lunch", amount: "20.00" });
  await sync(page);

  // Member removal and group deletion are blocked while unsettled
  await page.getByRole("button", { name: "Manage" }).click();
  manageDialog = page.getByRole("dialog", { name: `Manage ${renamed}` });
  await expect(manageDialog.getByRole("button", { name: "Remove" })).toBeDisabled();
  await expect(manageDialog.getByRole("button", { name: "Delete group" })).toBeDisabled();
  await manageDialog.getByRole("button", { name: "Done" }).click();

  // Megan settles up, then Joshua removes Megan and deletes the empty group
  await megan.goto("/");
  await megan.getByRole("link", { name: renamed }).click();
  await settleUp(megan);
  await expect(megan.getByRole("complementary", { name: "Balances and details" })).toContainText(
    "All settled up",
  );
  await sync(megan);

  await page.reload();
  await page.getByRole("link", { name: renamed }).click();
  await page.getByRole("button", { name: "Manage" }).click();
  manageDialog = page.getByRole("dialog", { name: `Manage ${renamed}` });
  await manageDialog.getByRole("button", { name: "Remove" }).click();
  await manageDialog.getByRole("button", { name: "Remove member" }).click();
  await expect(manageDialog).not.toContainText(Persona.megan);

  await manageDialog.getByRole("button", { name: "Delete group" }).click();
  await manageDialog.getByRole("button", { name: "Confirm delete" }).click();
  await expect(manageDialog).toBeHidden();
  await expect(page.getByRole("link", { name: renamed })).toHaveCount(0);
});

test("edits display name in Settings and exports account data as JSON", async ({ page }) => {
  await usePersona(page, "Splodge");

  const nameInput = page.getByRole("textbox", { name: "Display name" });
  await nameInput.fill("Splodge E2E");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Splodge E2E ·")).toBeVisible();

  await page.reload();
  await expect(page.getByText("Splodge E2E ·")).toBeVisible();

  // Restore original seeded persona name so shared E2E DB stays clean
  await page.getByRole("textbox", { name: "Display name" }).fill("Splodge");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Splodge ·")).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download JSON" }).click(),
  ]);
  const downloadPath = await download.path();
  expect(downloadPath).toBeTruthy();
  const payload = JSON.parse(await readFile(downloadPath as string, "utf8")) as {
    readonly profile?: { readonly display_name?: string };
    readonly groups?: unknown;
  };
  expect(payload.profile?.display_name).toBe("Splodge");
  expect(Array.isArray(payload.groups)).toBe(true);
});
