import { type Browser, expect, type FileChooser, type Locator, type Page } from "@playwright/test";

/** Selects a file through a `FileDrop` button trigger (which opens a detached file chooser). */
export const pickFile = async (
  page: Page,
  trigger: Locator,
  file: Parameters<FileChooser["setFiles"]>[0],
) => {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), trigger.click()]);
  await chooser.setFiles(file);
};

/** Seeded dev personas (backend `seed_dev_fixtures_if_empty`). */
export const Persona = {
  joshua: "Joshua Gawley",
  megan: "Megan S",
  rowan: "Rowan Browning",
  nicholas: "Nicholas Gawley",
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
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  // The save is done once the row shows, so `sync` cannot pass before there is anything to send.
  await expect(page.getByRole("button", { name: expense.description }).first()).toBeVisible();
};

/** Waits for local changes to reach the server, which they do on their own while online. */
export const sync = async (page: Page) => {
  await expect(page.getByText(/unsynced/i)).toHaveCount(0);
};

export const generateInviteLink = async (page: Page) => {
  await page.getByRole("main").getByRole("button", { name: "Invite", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /^Invite to / });
  await dialog.getByRole("button", { name: "Generate invite link" }).click();
  const link = dialog.getByRole("textbox").first();
  await expect(link).toHaveValue(/^https?:\/\/[^/]+\/join\//);
  const url = await link.inputValue();
  await dialog.getByRole("button", { name: "Done" }).click();
  return url;
};

export const balances = (page: Page) =>
  page.getByRole("complementary", { name: "Balances and details" });

/** Records a payment for the whole debt, or for `amount` of it. */
export const settleUp = async (page: Page, amount?: string) => {
  await balances(page).getByRole("button", { name: "Settle up" }).click();
  const dialog = page.getByRole("dialog", { name: "Settle up" });
  if (amount) await dialog.getByRole("textbox").fill(amount);
  await dialog.getByRole("button", { name: "Record payment" }).click();
  await expect(dialog).toBeHidden();
};

/** Joshua creates a group and Megan joins it via an invite link, each in their own browser. */
export const groupWithTwoMembers = async (page: Page, browser: Browser) => {
  const group = uniqueGroupName();
  await createGroup(page, group);
  const link = await generateInviteLink(page);

  const megan = await (await browser.newContext()).newPage();
  await usePersona(megan, Persona.megan);
  await megan.goto(link);
  await megan.getByRole("button", { name: "Join group" }).click();
  await expect(megan.getByRole("heading", { level: 1, name: group })).toBeVisible();

  // Joshua must see Megan as a member before adding, or she won't be in the equal split.
  await page.reload();
  await expect(balances(page)).toContainText(Persona.megan);
  return { group, megan };
};

/** Holds back the server's replies to matching requests until the returned function is called. */
export const holdReplies = async (page: Page, method: string, url: string) => {
  let holding = true;
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    release = () => {
      holding = false;
      resolve();
    };
  });
  await page.route(url, async (route) => {
    if (!holding || route.request().method() !== method) return route.fallback();
    const response = await route.fetch();
    await released;
    await route.fulfill({ response });
  });
  return release;
};

const setVisibility = (page: Page, state: "hidden" | "visible") =>
  page.evaluate((next) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => next });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => next === "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    // The browser reports both when the user comes back to a tab.
    if (next === "visible") window.dispatchEvent(new Event("focus"));
  }, state);

/** Leaves the tab and comes back to it, which starts a new background poll. */
export const returnToTab = async (page: Page) => {
  await setVisibility(page, "hidden");
  await page.waitForTimeout(500);
  await setVisibility(page, "visible");
};
