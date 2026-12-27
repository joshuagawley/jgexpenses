import { type Browser, devices, expect, type Locator, type Page, test } from "@playwright/test";
import {
  addExpense,
  balances,
  createGroup,
  generateInviteLink,
  Persona,
  sync,
  uniqueGroupName,
  usePersona,
} from "#e2e/support.ts";

/** Joshua's group with three other members and one expense they all share. */
const groupOfFour = async (page: Page, browser: Browser) => {
  const group = uniqueGroupName();
  await createGroup(page, group);
  const link = await generateInviteLink(page);
  for (const name of [Persona.megan, Persona.rowan, Persona.nicholas]) {
    const context = await browser.newContext();
    const member = await context.newPage();
    await usePersona(member, name);
    await member.goto(link);
    await member.getByRole("button", { name: "Join group" }).click();
    await expect(member.getByRole("heading", { level: 1, name: group })).toBeVisible();
    await context.close();
  }
  await page.reload();
  // The page opens with the members it saved, before the others joined.
  await expect(balances(page)).toContainText(Persona.nicholas);
  await addExpense(page, { description: "Villa deposit", amount: "80" });
  await sync(page);
  return group;
};

// Three members join in browsers of their own before each test starts.
test.describe.configure({ timeout: 60_000 });

const expectOnScreen = async (page: Page, target: Locator) => {
  const box = await target.boundingBox();
  const viewport = page.viewportSize();
  expect(box).not.toBeNull();
  expect(viewport).not.toBeNull();
  if (box === null || viewport === null) return;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
};

test("every split mode keeps Save on screen in short windows", async ({ page, browser }) => {
  await groupOfFour(page, browser);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.getByRole("button", { name: "Add expense", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add expense" });
  await dialog.getByRole("textbox", { name: "Amount" }).fill("80");
  const save = dialog.getByRole("button", { name: "Save" });

  // 640×400 is a 1280×800 laptop at 200% zoom.
  for (const size of [
    { width: 375, height: 667 },
    { width: 640, height: 400 },
  ]) {
    await page.setViewportSize(size);
    for (const mode of ["equally", "by exact amounts", "by shares", "by percentage"]) {
      await dialog.getByRole("combobox", { name: "and split" }).click();
      await page.getByRole("option", { name: mode }).click();
      await expectOnScreen(page, save);
    }
    await dialog.getByRole("combobox", { name: "Repeat" }).click();
    await page.getByRole("option", { name: "Monthly" }).click();
    await expectOnScreen(page, save);
    await dialog.getByRole("combobox", { name: "Repeat" }).click();
    await page.getByRole("option", { name: "Never" }).click();
    // The pinned buttons sit on the dialog's bottom edge, with no form showing beneath them.
    const edge = await dialog.boundingBox();
    const actions = await save.boundingBox();
    if (edge && actions) {
      expect(edge.y + edge.height - (actions.y + actions.height)).toBeLessThanOrEqual(20);
    }

    // The last share field can be reached and is not hidden behind the pinned buttons.
    await dialog.getByRole("combobox", { name: "and split" }).click();
    await page.getByRole("option", { name: "by exact amounts" }).click();
    const lastShare = dialog.getByRole("textbox").last();
    await lastShare.focus();
    const field = await lastShare.boundingBox();
    const footer = await save.boundingBox();
    expect(field).not.toBeNull();
    expect(footer).not.toBeNull();
    if (field && footer) expect(field.y + field.height).toBeLessThanOrEqual(footer.y);
  }
});

test("phone balances open in a modal sheet that spells out who owes whom", async ({
  browser,
  page: desktop,
}) => {
  const group = await groupOfFour(desktop, browser);
  const context = await browser.newContext({
    ...devices["iPhone SE (3rd gen)"],
    defaultBrowserType: "chromium",
  } as never);
  const page = await context.newPage();
  await page.goto("/");
  await page.goto("/#/groups");
  await page.getByRole("link", { name: group }).click();

  const opener = page.getByRole("button", { name: /Group balances/ });
  await opener.click();
  const sheet = page.getByRole("dialog", { name: "Balances" });
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveAttribute("aria-modal", "true");
  await expect(sheet.getByText("You are owed £20.00 by Megan S")).toBeVisible();

  const close = await sheet.getByRole("button", { name: "Close" }).boundingBox();
  expect(close?.height).toBeGreaterThanOrEqual(44);
  expect(close?.width).toBeGreaterThanOrEqual(44);

  // Focus stays inside, and returns to the button that opened the sheet.
  for (let i = 0; i < 8; i += 1) await page.keyboard.press("Tab");
  expect(await sheet.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(opener).toBeFocused();
  await context.close();
});

test("the desktop breakdown describes its member and closes with Escape", async ({
  browser,
  page,
}) => {
  await groupOfFour(page, browser);
  const member = page
    .getByRole("complementary", { name: "Balances and details" })
    .getByRole("button", { name: /Megan S/ });
  await member.hover();
  const popover = page.getByText("Owes £20.00 to You").first();
  await expect(popover).toBeVisible();
  await expect(member).toHaveAccessibleDescription(/Owes £20\.00 to You/);
  await page.keyboard.press("Escape");
  await expect(popover).toBeHidden();
});
