import { Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Toaster } from "@effect/ui-kit";
import type { Meta, StoryObj } from "@storybook/html-vite";
import { Effect, Layer, Schema } from "effect";
import {
  ApplyReceiptSplit,
  ReparseReceipt,
  ShowToast,
  UploadReceipt,
} from "#/commands/WorkspaceCommands.ts";
import { ReceiptItemAssigner } from "#/components/ReceiptItemAssigner.ts";
import { ExpenseDetailCard } from "#/design/ExpenseDetailCard.ts";
import { ReceiptPreviewQuery } from "#/queries/ledgerQueries.ts";
import { makeAtomRegistryLayer } from "#/state/appAtoms.ts";
import { emptyWorkspace, type LedgerEntry } from "#/state/ledgerSelectors.ts";
import { mountComponentStory } from "#/stories/effectStory.ts";
import { sampleEntries, sampleGroupOwed, sampleReceiptPreview } from "#/stories/fixtures.ts";
import { Stack, Text } from "#/ui/index.ts";

const meta = {
  title: "Design System/ExpenseDetailCard",
} satisfies Meta;

export default meta;
type Story = StoryObj;

const DetailMsg = UiSchema.TaggedEnum({
  Action: { label: Schema.String },
});

const makeDetailShowcase = (opts: {
  readonly entry: LedgerEntry;
  readonly withReceiptSlot: boolean;
  readonly editable: boolean;
}) => {
  const workspace = {
    ...emptyWorkspace,
    groups: [{ ...sampleGroupOwed, entries: [opts.entry] }],
  };
  const fakeLayer = Layer.mergeAll(
    ReceiptPreviewQuery.toLayer(({ receiptId }) =>
      Effect.succeed({ ...sampleReceiptPreview, receiptId }),
    ),
    UploadReceipt.toLayer(() => Effect.succeed(workspace)),
    ReparseReceipt.toLayer(() => Effect.succeed(workspace)),
    ApplyReceiptSplit.toLayer(() => Effect.succeed(workspace)),
    ShowToast.layer,
  ).pipe(
    Layer.provideMerge(Toaster.layer),
    Layer.provideMerge(makeAtomRegistryLayer({ workspace })),
  );

  return Html.component({
    name: "ExpenseDetailShowcase",
    props: Schema.Struct({}),
    model: Schema.Struct({
      lastAction: Schema.NullOr(Schema.String),
    }),
    message: DetailMsg,
  })
    .make({
      init: () => ({ lastAction: null }),
      update: {
        Action: ($, { label }) => $.evolve({ lastAction: label }),
      },
      view: (h, model) =>
        Stack(h, {
          gap: "sm",
          className: "max-w-[380px]",
          children: [
            ExpenseDetailCard(h, {
              entry: opts.entry,
              back: { label: "Balances", onPress: DetailMsg.Action({ label: "Closed detail" }) },
              onEdit: opts.editable ? DetailMsg.Action({ label: "Opened edit modal" }) : undefined,
              onDelete: opts.editable
                ? DetailMsg.Action({ label: "Requested delete confirmation" })
                : undefined,
              receiptSlot: opts.withReceiptSlot
                ? ReceiptItemAssigner(h, {
                    key: "detail-receipt",
                    props: {
                      groupId: sampleGroupOwed.groupId,
                      entryId: opts.entry.id,
                      receiptId: opts.entry.receipt?.receiptId,
                      startOpen: true,
                    },
                  })
                : undefined,
            }),
            model.lastAction !== null &&
              Text(h, {
                variant: "small",
                tone: "secondary",
                children: `Event: ${model.lastAction}`,
              }),
          ],
        }),
    })
    .pipe(Component.provide(fakeLayer));
};

const [dinner, , fxTrain, settlement, groceries] = sampleEntries;

export const StandardExpense: Story = {
  render: () => {
    if (!dinner) return document.createElement("div");
    return mountComponentStory(
      makeDetailShowcase({ entry: dinner, withReceiptSlot: false, editable: true }),
      {},
    );
  },
};

export const ForeignCurrencyEstimate: Story = {
  render: () => {
    if (!fxTrain) return document.createElement("div");
    return mountComponentStory(
      makeDetailShowcase({ entry: fxTrain, withReceiptSlot: false, editable: true }),
      {},
    );
  },
};

export const SettlementDetail: Story = {
  render: () => {
    if (!settlement) return document.createElement("div");
    return mountComponentStory(
      makeDetailShowcase({ entry: settlement, withReceiptSlot: false, editable: true }),
      {},
    );
  },
};

export const WithReceiptAssigner: Story = {
  render: () => {
    if (!groceries) return document.createElement("div");
    return mountComponentStory(
      makeDetailShowcase({ entry: groceries, withReceiptSlot: true, editable: true }),
      {},
    );
  },
};

export const Uneditable: Story = {
  render: () => {
    if (!dinner) return document.createElement("div");
    return mountComponentStory(
      makeDetailShowcase({ entry: dinner, withReceiptSlot: false, editable: false }),
      {},
    );
  },
};
