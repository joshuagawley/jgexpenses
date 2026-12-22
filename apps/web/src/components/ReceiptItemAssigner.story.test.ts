import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, Story, TestHost } from "@effect/ui/testing";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import {
  ApplyReceiptSplit,
  GroupLedgerMessage,
  LoadReceiptPreview,
  LoadWorkspace,
  ReparseReceipt,
  UploadReceipt,
} from "#/commands/WorkspaceCommands.ts";
import { GroupLedgerNoDeps } from "#/components/GroupLedger.ts";
import { ReceiptAssignerEvents, ReceiptItemAssigner } from "#/components/ReceiptItemAssigner.ts";
import { AppRoute } from "#/routes.ts";
import { CURRENT_USER_ID } from "#/services/expenseSync/mappers.ts";
import type { GroupSnapshot, LedgerEntry, WorkspaceSnapshot } from "#/state/ledgerSelectors.ts";

const OTHER_USER = "0193b8a0-0000-7000-8000-000000000020";
const GROUP_TWINS = "0193b8a0-0000-7000-8000-000000000001";

const makeGroup = (
  entryOverrides?: Partial<LedgerEntry>,
): {
  readonly group: GroupSnapshot;
  readonly entry: LedgerEntry;
  readonly workspace: WorkspaceSnapshot;
} => {
  const entry: LedgerEntry = {
    id: "exp-1",
    groupId: GROUP_TWINS,
    groupName: "Twins",
    kind: "expense",
    isoDate: "2026-12-18T10:00:00Z",
    title: "Tesco Express",
    payerId: CURRENT_USER_ID,
    payerName: "You",
    amountMinor: 1000,
    currency: "GBP",
    baseCurrency: "GBP",
    baseAmountMinor: 1000,
    fxRate: null,
    fxIsEstimate: false,
    impactType: "credit",
    impactMinor: 500,
    unsynced: false,
    concurrentEditFlagged: false,
    shares: [
      { userId: CURRENT_USER_ID, name: "You", amountMinor: 500 },
      { userId: OTHER_USER, name: "Nicholas Gawley", amountMinor: 500 },
    ],
    receipt: {
      receiptId: "rec-1",
      merchant: "Tesco",
      items: [
        { name: "Milk", totalMinor: 600, assignedTo: [] },
        { name: "Bread", totalMinor: 400, assignedTo: [] },
      ],
      taxMinor: 0,
      tipMinor: 0,
      discountMinor: 100,
      needsReview: true,
    },
    ...entryOverrides,
  };

  const group: GroupSnapshot = {
    groupId: GROUP_TWINS,
    name: "Twins",
    baseCurrency: "GBP",
    fxRates: {},
    pendingCount: 0,
    lastSeq: 1,
    yourNetMinor: 500,
    yourSyncedNetMinor: 500,
    members: [
      {
        userId: CURRENT_USER_ID,
        name: "You",
        fullName: "Joshua Gawley",
        email: "self@joshuagawley.com",
        initials: "JG",
        isMe: true,
        netMinor: 500,
        breakdown: [],
      },
      {
        userId: OTHER_USER,
        name: "Nicholas Gawley",
        fullName: "Nicholas Gawley",
        email: "nicholas@example.com",
        initials: "NG",
        isMe: false,
        netMinor: -500,
        breakdown: [],
      },
    ],
    entries: [entry],
    failedItems: [],
  };

  const workspace: WorkspaceSnapshot = {
    currentUserId: CURRENT_USER_ID,
    currentUser: {
      userId: CURRENT_USER_ID,
      displayName: "Joshua Gawley",
      email: "self@joshuagawley.com",
    },
    auth: {
      mode: "dev",
      oidcEnabled: false,
      neonAuthEnabled: false,
      allowDevAuth: true,
      devUsers: [],
    },
    groups: [group],
    bankInbox: [],
    totalPendingCount: 0,
    totalFailedCount: 0,
    unreadableGroupIds: [],
  };

  return { group, entry, workspace };
};

describe("ReceiptItemAssigner", () => {
  it("toggles participant chips, computes proportional Clubcard discount, and emits Applied", async () => {
    const { group, entry } = makeGroup();

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ReceiptItemAssigner, {
          group,
          entry,
          uploading: false,
          loadingPreview: false,
          preview: null,
          startOpen: false,
        });

        yield* play.expect(Locator.text('Assign "Milk" to at least one person.')).toExist();

        yield* play.click(HtmlLocator.role("button", { name: "You for item 1" }));
        yield* play.click(HtmlLocator.role("button", { name: "Nicholas Gawley for item 2" }));

        // 600 + 400 - 100 discount = 900 -> 540 / 360
        yield* play.expect(Locator.text("£9.00")).toExist();
        yield* play.expect(Locator.text("£5.40")).toExist();
        yield* play.expect(Locator.text("£3.60")).toExist();

        yield* play.click(HtmlLocator.role("button", { name: "Apply itemized split" }));
        expect(play.root.emitted).toEqual([
          ReceiptAssignerEvents.Applied({
            receiptId: "rec-1",
            merchant: "Tesco",
            items: [
              { name: "Milk", totalMinor: 600, assignedTo: [CURRENT_USER_ID] },
              { name: "Bread", totalMinor: 400, assignedTo: [OTHER_USER] },
            ],
            taxMinor: 0,
            tipMinor: 0,
            discountMinor: 100,
          }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });

  it("supports adding/removing items and toggling text receipt preview", async () => {
    const { group, entry } = makeGroup({
      receipt: {
        receiptId: "rec-2",
        merchant: null,
        items: [],
        taxMinor: 0,
        tipMinor: 0,
        discountMinor: 0,
        needsReview: true,
      },
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ReceiptItemAssigner, {
          group,
          entry,
          uploading: false,
          loadingPreview: false,
          preview: {
            receiptId: "rec-2",
            contentType: "text/plain",
            dataBase64: btoa(
              String.fromCharCode(...new TextEncoder().encode("Tesco\nApples £2.00\n")),
            ),
          },
          startOpen: false,
        });

        yield* play.expect(Locator.text("Apples £2.00")).toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Re-parse" }));
        expect(play.root.emitted).toEqual([
          ReceiptAssignerEvents.RequestedReparse({ receiptId: "rec-2" }),
        ]);
        yield* play.click(HtmlLocator.role("button", { name: "Hide receipt" }));
        expect(play.root.emitted).toEqual([
          ReceiptAssignerEvents.RequestedReparse({ receiptId: "rec-2" }),
          ReceiptAssignerEvents.ClearedPreview(),
        ]);

        yield* play.type(HtmlLocator.role("textbox", { name: "Item name" }), "Coffee");
        yield* play.type(HtmlLocator.label("Item price"), "3.50");
        yield* play.click(HtmlLocator.role("button", { name: "Add" }));

        yield* play.expect(Locator.text("Coffee")).toExist();
        yield* play.expect(Locator.text("£3.50")).toExist();
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });

  it("dispatches UploadReceipt, LoadReceiptPreview, and ApplyReceiptSplit from GroupLedger", async () => {
    const { workspace } = makeGroup();
    const file = new File(["Tesco\nMilk £1.50\n"], "receipt.txt", { type: "text/plain" });

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* Story.make(GroupLedgerNoDeps, {
            route: AppRoute.Group({ params: { groupId: GROUP_TWINS } }),
          });
          s.expectExact(LoadWorkspace);
          s.resolve(LoadWorkspace, GroupLedgerMessage.SucceededWorkspace({ workspace }));

          s.send(
            GroupLedgerMessage.RequestedUploadReceipt({
              groupId: GROUP_TWINS,
              expenseId: "exp-1",
              file,
            }),
          ).expectExact(UploadReceipt);
          s.resolve(UploadReceipt, GroupLedgerMessage.SucceededWorkspace({ workspace }));

          s.send(
            GroupLedgerMessage.RequestedLoadReceiptPreview({
              groupId: GROUP_TWINS,
              receiptId: "rec-1",
            }),
          ).expectExact(LoadReceiptPreview);
          s.resolve(
            LoadReceiptPreview,
            GroupLedgerMessage.LoadedReceiptPreview({
              preview: {
                receiptId: "rec-1",
                contentType: "text/plain",
                dataBase64: btoa("Milk £1.50"),
              },
            }),
          );
          expect(s.model.receiptPreview?.receiptId).toBe("rec-1");

          s.send(
            GroupLedgerMessage.RequestedReparseReceipt({
              groupId: GROUP_TWINS,
              receiptId: "rec-1",
            }),
          ).expectExact(ReparseReceipt);
          s.resolve(ReparseReceipt, GroupLedgerMessage.SucceededWorkspace({ workspace }));

          s.send(
            GroupLedgerMessage.SubmittedReceiptSplit({
              groupId: GROUP_TWINS,
              expenseId: "exp-1",
              receiptId: "rec-1",
              merchant: "Tesco",
              items: [{ name: "Milk", totalMinor: 600, assignedTo: [CURRENT_USER_ID] }],
              taxMinor: 0,
              tipMinor: 0,
              discountMinor: 0,
            }),
          ).expectExact(ApplyReceiptSplit);
          s.resolve(ApplyReceiptSplit, GroupLedgerMessage.SucceededWorkspace({ workspace }));
        }),
      ),
    );
  });
});
