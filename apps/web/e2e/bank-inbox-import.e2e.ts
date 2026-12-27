import { expect, type Page, test } from "@playwright/test";
import { createGroup, holdReplies, pickFile, sync, uniqueGroupName } from "#e2e/support.ts";

const openInbox = async (page: Page) => {
  await page.getByRole("link", { name: "Bank inbox" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Bank inbox" })).toBeVisible();
};

/** A one-purchase Monzo export. The inbox outlives each test, so `merchant` must be unique. */
const monzoExport = (merchant: string) => ({
  name: "monzo-export.csv",
  mimeType: "text/csv",
  buffer: Buffer.from(
    [
      "Transaction ID,Date,Time,Type,Name,Emoji,Category,Amount,Currency,Local amount,Local currency,Notes and #tags,Address,Receipt,Description,Category split,Money Out,Money In",
      `tx_${merchant},18/12/2026,12:30:00,Card payment,${merchant},,Groceries,-24.50,GBP,-24.50,GBP,,,,,WAITROSE,,-24.50,`,
      `tx_credit_${merchant},18/12/2026,13:00:00,Faster payment,Salary,,Income,1500.00,GBP,1500.00,GBP,,,,,,,1500.00`,
    ].join("\n"),
  ),
});

/** The innermost element holding both the merchant and its buttons. */
const inboxRow = (page: Page, merchant: string) =>
  page
    .locator("div")
    .filter({ hasText: merchant })
    .filter({ has: page.getByRole("button", { name: "Split" }) })
    .last();

const splitInto = async (page: Page, merchant: string, group: string) => {
  await inboxRow(page, merchant).getByRole("button", { name: "Split" }).click();
  const dialog = page.getByRole("dialog", { name: "Split transaction" });
  await dialog.getByRole("combobox", { name: "Group" }).click();
  await page.getByRole("option", { name: group, exact: true }).click();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByLabel("Date")).toHaveValue("2026-12-18");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { level: 1, name: group })).toBeVisible();
  // The save is done once the row shows, so `sync` cannot pass before there is anything to send.
  await expect(page.getByRole("button", { name: merchant }).first()).toBeVisible();
};

test("imports a CSV bank statement into the private inbox, deduplicates re-imports, and splits into a group", async ({
  page,
}) => {
  const group = uniqueGroupName();
  const merchant = `Waitrose ${group}`;
  await createGroup(page, group);
  await openInbox(page);

  const importButton = page.getByRole("button", { name: "Import bank statement" });
  await pickFile(page, importButton, monzoExport(merchant));
  await expect(inboxRow(page, merchant)).toContainText("£24.50");
  await expect(page.getByText(/1 imported from Monzo/)).toBeVisible();

  // Re-importing the exact same CSV deduplicates instead of creating a duplicate inbox item.
  await pickFile(page, importButton, monzoExport(merchant));
  await expect(page.getByText(/0 imported from Monzo · 1 already in inbox/)).toBeVisible();

  await splitInto(page, merchant, group);
  await expect(page.getByRole("button", { name: merchant })).toContainText("£24.50");
  await sync(page);

  await openInbox(page);
  await expect(page.getByText(merchant)).toHaveCount(0);
});

test("rejects a bank transaction that another device has already split", async ({
  page,
  browser,
}) => {
  const group = uniqueGroupName();
  const merchant = `Ocado ${group}`;
  await createGroup(page, group);
  await openInbox(page);
  await pickFile(
    page,
    page.getByRole("button", { name: "Import bank statement" }),
    monzoExport(merchant),
  );
  await expect(inboxRow(page, merchant)).toBeVisible();

  const otherDevice = await (await browser.newContext()).newPage();
  await otherDevice.goto("/");
  await openInbox(otherDevice);
  await expect(inboxRow(otherDevice, merchant)).toBeVisible();

  await splitInto(page, merchant, group);
  await sync(page);

  await splitInto(otherDevice, merchant, group);
  await sync(otherDevice);
  await expect(otherDevice.getByText(/already been split or dismissed/)).toBeVisible();
  await expect(otherDevice.getByRole("button", { name: merchant })).toHaveCount(1);
});

/** Imports one row and opens its expense form. */
const openSplitForm = async (page: Page) => {
  const group = uniqueGroupName();
  const merchant = `Boots ${group}`;
  await createGroup(page, group);
  await openInbox(page);
  await pickFile(
    page,
    page.getByRole("button", { name: "Import bank statement" }),
    monzoExport(merchant),
  );
  await inboxRow(page, merchant).getByRole("button", { name: "Split" }).click();
  const dialog = page.getByRole("dialog", { name: "Split transaction" });
  await dialog.getByRole("combobox", { name: "Group" }).click();
  await page.getByRole("option", { name: group, exact: true }).click();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByLabel("Date")).toHaveValue("2026-12-18");
  return { group, merchant, dialog };
};

const refresh = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

test("keeps the split form open when its row leaves the inbox", async ({ page }) => {
  const { dialog } = await openSplitForm(page);
  await dialog.getByRole("textbox", { name: "Description" }).fill("Shampoo");

  await page.route("**/v1/bank-inbox", (route) => route.fulfill({ json: { transactions: [] } }));
  await refresh(page);
  await expect(page.getByRole("link", { name: /^Bank inbox \d/, includeHidden: true })).toHaveCount(
    0,
  );

  await expect(dialog.getByRole("textbox", { name: "Description" })).toHaveValue("Shampoo");
});

test("opens the group after a split even when a refresh lands during the save", async ({
  page,
}) => {
  // Stretches the moment between recording the expense and reporting it saved.
  await page.addInitScript(() => {
    const slow = { armed: false, waiting: false, release: (): void => undefined };
    Object.assign(window, { slow });
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      const request = put.call(this, value, key);
      if (!slow.armed || !`${key} ${JSON.stringify(value)}`.includes(":bank-inbox")) return request;
      slow.armed = false;
      // The save is reported when its transaction completes.
      const { transaction } = this;
      Object.defineProperty(transaction, "oncomplete", {
        set: (done: (event: Event) => void) => {
          transaction.addEventListener("complete", (event) => {
            slow.waiting = true;
            slow.release = () => done.call(transaction, event);
          });
        },
      });
      return request;
    };
  });
  const { group, dialog } = await openSplitForm(page);

  const release = await holdReplies(page, "GET", "**/v1/groups");
  const inbox = page.waitForResponse("**/v1/bank-inbox");
  await refresh(page);
  await inbox;
  await page.waitForTimeout(300);
  await page.evaluate(() => Object.assign(Reflect.get(window, "slow"), { armed: true }));
  await dialog.getByRole("button", { name: "Save" }).click();
  await page.waitForFunction(() => Reflect.get(window, "slow").waiting);
  release();
  await page.waitForTimeout(500);
  await page.evaluate(() => Reflect.get(window, "slow").release());

  await expect(page.getByRole("heading", { level: 1, name: group })).toBeVisible();
});
