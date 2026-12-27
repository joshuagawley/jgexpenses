import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Toaster } from "@effect/ui-kit";
import { Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";
import {
  ApplyReceiptSplit,
  ReparseReceipt,
  ShowToast,
  UploadReceipt,
} from "#/commands/WorkspaceCommands.ts";
import { ReceiptItemAssigner } from "#/components/ReceiptItemAssigner.ts";
import { ReceiptPreviewQuery } from "#/queries/ledgerQueries.ts";
import { makeAtomRegistryLayer } from "#/state/appAtoms.ts";
import type {
  GroupSnapshot,
  LedgerEntry,
  ReceiptPreview,
  WorkspaceSnapshot,
} from "#/state/ledgerSelectors.ts";
import { CURRENT_USER_ID } from "#/state/session.ts";

const OTHER_USER = "0193b8a0-0000-7000-8000-000000000020";
const GROUP_TWINS = "0193b8a0-0000-7000-8000-000000000001";

const makeGroup = (
  entryOverrides?: Partial<LedgerEntry>,
): { readonly workspace: WorkspaceSnapshot } => {
  const entry: LedgerEntry = {
    id: "exp-1",
    groupId: GROUP_TWINS,
    groupName: "Twins",
    kind: "expense",
    isoDate: "2026-12-18T10:00:00Z",
    title: "Tesco Express",
    payerId: CURRENT_USER_ID,
    payerName: "You",
    payerIsMe: true,
    amountMinor: 1000,
    currency: "GBP",
    baseCurrency: "GBP",
    baseAmountMinor: 1000,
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

  return {
    workspace: {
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
    },
  };
};

const makeTestLayer = (workspace: WorkspaceSnapshot, preview?: ReceiptPreview) => {
  const uploaded: Array<unknown> = [];
  const reparsed: Array<unknown> = [];
  const applied: Array<unknown> = [];
  const previewRequests: Array<unknown> = [];

  const layer = Layer.mergeAll(
    ReceiptPreviewQuery.toLayer((args) => {
      previewRequests.push(args);
      return Effect.succeed(
        preview ?? {
          receiptId: args.receiptId,
          contentType: "text/plain",
          dataBase64: btoa("Milk £1.50"),
        },
      );
    }),
    UploadReceipt.toLayer((args) => {
      uploaded.push(args);
      return Effect.succeed(workspace);
    }),
    ReparseReceipt.toLayer((args) => {
      reparsed.push(args);
      return Effect.succeed(workspace);
    }),
    ApplyReceiptSplit.toLayer((args) => {
      applied.push(args);
      return Effect.succeed(workspace);
    }),
    ShowToast.layer.pipe(Layer.provide(Toaster.layer)),
  ).pipe(
    Layer.provideMerge(makeAtomRegistryLayer({ workspace })),
    Layer.provideMerge(TestHost.layer()),
  );

  return { layer, uploaded, reparsed, applied, previewRequests };
};

describe("ReceiptItemAssigner", () => {
  it("toggles participant chips, computes proportional Clubcard discount, and applies split", async () => {
    const { workspace } = makeGroup();
    const env = makeTestLayer(workspace);

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ReceiptItemAssigner, {
          groupId: GROUP_TWINS,
          entryId: "exp-1",
          receiptId: "rec-1",
          startOpen: false,
        });

        yield* play.expect(Locator.text('Assign "Milk" to at least one person.')).toExist();

        yield* play.click(HtmlLocator.role("button", { name: "You for item 1" }));
        yield* play.click(HtmlLocator.role("button", { name: "Nicholas Gawley for item 2" }));

        // 600 + 400 - 100 discount = 900 -> 540 / 360
        yield* play.expect(Locator.text("£9.00")).toExist();
        yield* play.expect(Locator.text("£5.40")).toExist();
        yield* play.expect(Locator.text("£3.60")).toExist();

        yield* play.click(HtmlLocator.role("button", { name: "Apply item split" }));
        expect(env.applied).toEqual([
          {
            groupId: GROUP_TWINS,
            expenseId: "exp-1",
            receiptId: "rec-1",
            merchant: "Tesco",
            items: [
              { name: "Milk", totalMinor: 600, assignedTo: [CURRENT_USER_ID] },
              { name: "Bread", totalMinor: 400, assignedTo: [OTHER_USER] },
            ],
            taxMinor: 0,
            tipMinor: 0,
            discountMinor: 100,
          },
        ]);
      }).pipe(Effect.scoped, Effect.provide(env.layer)),
    );
  });

  it("loads receipt preview via query, reparses, hides preview, and adds items", async () => {
    const { workspace } = makeGroup({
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
    const env = makeTestLayer(workspace, {
      receiptId: "rec-2",
      contentType: "text/plain",
      dataBase64: btoa(String.fromCharCode(...new TextEncoder().encode("Tesco\nApples £2.00\n"))),
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ReceiptItemAssigner, {
          groupId: GROUP_TWINS,
          entryId: "exp-1",
          receiptId: "rec-2",
          startOpen: false,
        });

        yield* play.click(HtmlLocator.role("button", { name: "View receipt" }));
        yield* play.expect(Locator.text("Apples £2.00")).toExist();
        expect(env.previewRequests).toEqual([{ groupId: GROUP_TWINS, receiptId: "rec-2" }]);

        yield* play.click(HtmlLocator.role("button", { name: "Read receipt again" }));
        expect(env.reparsed).toEqual([{ groupId: GROUP_TWINS, receiptId: "rec-2" }]);

        yield* play.click(HtmlLocator.role("button", { name: "Hide receipt" }));
        yield* play.expect(Locator.text("Apples £2.00")).toBeAbsent();

        yield* play.type(HtmlLocator.role("textbox", { name: "Item name" }), "Coffee");
        yield* play.type(HtmlLocator.label("Item price"), "3.50");
        yield* play.click(HtmlLocator.role("button", { name: "Add" }));

        yield* play.expect(Locator.text("Coffee")).toExist();
        yield* play.expect(Locator.text("£3.50")).toExist();
      }).pipe(Effect.scoped, Effect.provide(env.layer)),
    );
  });

  it("uploads a receipt file directly through UploadReceipt command", async () => {
    const { workspace } = makeGroup({ receipt: null });
    const file = new File(["Tesco\nMilk £1.50\n"], "receipt.txt", { type: "text/plain" });
    const env = makeTestLayer(workspace);

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ReceiptItemAssigner, {
          groupId: GROUP_TWINS,
          entryId: "exp-1",
          startOpen: false,
        });

        yield* play.drop(HtmlLocator.role("button", { name: "Upload receipt" }), { files: [file] });
        yield* play.expect(HtmlLocator.role("button", { name: "Upload receipt" })).toExist();
        expect(env.uploaded).toHaveLength(1);
        expect(env.uploaded[0]).toMatchObject({
          groupId: GROUP_TWINS,
          expenseId: "exp-1",
          file,
        });
      }).pipe(Effect.scoped, Effect.provide(env.layer)),
    );
  });
});
