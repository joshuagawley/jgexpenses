import { expect, type Page } from "@playwright/test";

/** Seeded dev personas (backend `seed_dev_fixtures_if_empty`). */
export const Persona = {
  joshua: "Joshua Gawley",
  megan: "Megan S",
  rowan: "Rowan Browning",
} as const;

/** Switch the dev-auth user via Settings. New browser contexts default to Joshua. */
export const usePersona = async (page: Page, name: string) => {
  await page.goto("/#/settings");
  const picker = page.getByRole("combobox", { name: "Dev persona" });
  await picker.selectOption({ label: name });
  await expect(page.getByText(`${name} ·`)).toBeVisible();
};

/** Unique per test so parallel tests never share a group. */
export const uniqueGroupName = () => `E2E ${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

export const createGroup = async (page: Page, name: string) => {
  await page.goto("/");
  await page.getByRole("button", { name: "+ New" }).click();
  await page.getByRole("textbox", { name: "Group name" }).fill(name);
  await page.getByRole("button", { name: "Create group" }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
};

export const addExpense = async (
  page: Page,
  expense: { description: string; amount: string; paidBy?: string; date?: string },
) => {
  await page.getByRole("button", { name: "+ Add expense" }).click();
  const dialog = page.getByRole("dialog", { name: "Add expense" });
  await dialog.getByRole("textbox", { name: "Description" }).fill(expense.description);
  if (expense.date) await dialog.getByLabel("Date").fill(expense.date);
  await dialog.getByRole("textbox", { name: "Amount" }).fill(expense.amount);
  if (expense.paidBy) {
    await dialog.getByRole("combobox", { name: "Paid by" }).click();
    await page.getByRole("option", { name: expense.paidBy, exact: true }).click();
  }
  await dialog.getByRole("button", { name: "Save offline" }).click();
  await expect(dialog).toBeHidden();
};

export const sync = async (page: Page) => {
  await page.getByRole("button", { name: "Sync", exact: true }).click();
  await expect(page.getByText(/unsynced/i)).toHaveCount(0);
};

export const generateInviteLink = async (page: Page) => {
  await page.getByRole("button", { name: "Invite" }).click();
  const dialog = page.getByRole("dialog", { name: /^Invite to / });
  await dialog.getByRole("button", { name: "Generate invite link" }).click();
  const link = dialog.getByRole("textbox").first();
  await expect(link).toHaveValue(/\/#\/join\//);
  const url = await link.inputValue();
  await dialog.getByRole("button", { name: "Done" }).click();
  return url;
};
