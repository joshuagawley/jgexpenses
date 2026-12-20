import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { Meta, StoryObj } from "@storybook/html-vite";
import { Schema } from "effect";
import { ReceiptItemAssigner } from "#/components/ReceiptItemAssigner.ts";
import { ExpenseDetailCard } from "#/design/ExpenseDetailCard.ts";
import { LedgerEntry } from "#/state/ledgerSelectors.ts";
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

const DetailShowcase = Html.component({
  name: "ExpenseDetailShowcase",
  props: Schema.Struct({
    entry: LedgerEntry,
    withReceiptSlot: Schema.Boolean,
    editable: Schema.Boolean,
  }),
  model: Schema.Struct({
    lastAction: Schema.NullOr(Schema.String),
  }),
  message: DetailMsg,
}).make({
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
          entry: h.props.entry,
          closeLabel: "Balances",
          onClose: DetailMsg.Action({ label: "Closed detail" }),
          onEdit: h.props.editable ? DetailMsg.Action({ label: "Opened edit modal" }) : undefined,
          onDelete: h.props.editable
            ? DetailMsg.Action({ label: "Requested delete confirmation" })
            : undefined,
          receiptSlot: h.props.withReceiptSlot
            ? ReceiptItemAssigner(h, {
                key: "detail-receipt",
                props: {
                  group: sampleGroupOwed,
                  entry: h.props.entry,
                  uploading: false,
                  loadingPreview: false,
                  preview: sampleReceiptPreview,
                  startOpen: true,
                },
                onEmit: {
                  UploadedFile: ({ file }) => DetailMsg.Action({ label: `Uploaded ${file.name}` }),
                  RequestedPreview: ({ receiptId }) =>
                    DetailMsg.Action({ label: `Requested preview (${receiptId})` }),
                  ClearedPreview: () => DetailMsg.Action({ label: "Cleared preview" }),
                  RequestedReparse: ({ receiptId }) =>
                    DetailMsg.Action({ label: `Requested re-parse (${receiptId})` }),
                  OpenedManual: () => DetailMsg.Action({ label: "Opened manual itemizer" }),
                  Applied: ({ items }) =>
                    DetailMsg.Action({ label: `Applied ${items.length} receipt items` }),
                },
              })
            : undefined,
        }),
        model.lastAction !== null &&
          Text(h, { variant: "small", tone: "secondary", children: `Event: ${model.lastAction}` }),
      ],
    }),
});

const [dinner, , fxTrain, settlement, groceries] = sampleEntries;

export const StandardExpense: Story = {
  render: () => {
    if (!dinner) return document.createElement("div");
    return mountComponentStory(DetailShowcase, {
      entry: dinner,
      withReceiptSlot: false,
      editable: true,
    });
  },
};

export const ForeignCurrencyFX: Story = {
  render: () => {
    if (!fxTrain) return document.createElement("div");
    return mountComponentStory(DetailShowcase, {
      entry: { ...fxTrain, concurrentEditFlagged: false },
      withReceiptSlot: false,
      editable: true,
    });
  },
};

export const ConcurrentEditWarning: Story = {
  render: () => {
    if (!fxTrain) return document.createElement("div");
    return mountComponentStory(DetailShowcase, {
      entry: fxTrain,
      withReceiptSlot: false,
      editable: true,
    });
  },
};

export const SettlementDetail: Story = {
  render: () => {
    if (!settlement) return document.createElement("div");
    return mountComponentStory(DetailShowcase, {
      entry: settlement,
      withReceiptSlot: false,
      editable: false,
    });
  },
};

export const WithReceiptSlot: Story = {
  render: () => {
    if (!groceries) return document.createElement("div");
    return mountComponentStory(DetailShowcase, {
      entry: groceries,
      withReceiptSlot: true,
      editable: true,
    });
  },
};
