import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { Meta, StoryObj } from "@storybook/html-vite";
import { Schema } from "effect";
import { ReceiptItemAssigner } from "#/components/ReceiptItemAssigner.ts";
import { GroupSnapshot, LedgerEntry, ReceiptPreview } from "#/state/ledgerSelectors.ts";
import { mountComponentStory } from "#/stories/effectStory.ts";
import { sampleEntries, sampleGroupOwed, sampleReceiptPreview } from "#/stories/fixtures.ts";
import { Card, Stack, Text } from "#/ui/index.ts";

const meta = {
  title: "Design System/ReceiptItemAssigner",
} satisfies Meta;

export default meta;
type Story = StoryObj;

const AssignerHostMsg = UiSchema.TaggedEnum({
  UploadedFile: { fileName: Schema.String },
  RequestedPreview: { receiptId: Schema.String },
  ClearedPreview: {},
  RequestedReparse: { receiptId: Schema.String },
  OpenedManual: {},
  Applied: { count: Schema.Number },
});

const AssignerShowcase = Html.component({
  name: "ReceiptAssignerShowcase",
  props: Schema.Struct({
    group: GroupSnapshot,
    entry: LedgerEntry,
    uploading: Schema.Boolean,
    reparsing: Schema.Boolean,
    loadingPreview: Schema.Boolean,
    initialPreview: Schema.NullOr(ReceiptPreview),
    startOpen: Schema.Boolean,
  }),
  model: Schema.Struct({
    preview: Schema.NullOr(ReceiptPreview),
    startOpen: Schema.Boolean,
    lastEvent: Schema.NullOr(Schema.String),
  }),
  message: AssignerHostMsg,
}).make({
  init: ($) => ({
    preview: $.props.initialPreview,
    startOpen: $.props.startOpen,
    lastEvent: null,
  }),
  update: {
    UploadedFile: ($, { fileName }) => $.evolve({ lastEvent: `Uploaded "${fileName}"` }),
    RequestedPreview: ($, { receiptId }) =>
      $.evolve({
        preview: { ...sampleReceiptPreview, receiptId },
        lastEvent: `Opened preview (${receiptId})`,
      }),
    ClearedPreview: ($) => $.evolve({ preview: null, lastEvent: "Closed preview" }),
    RequestedReparse: ($, { receiptId }) =>
      $.evolve({ lastEvent: `Requested re-parse (${receiptId})` }),
    OpenedManual: ($) => $.evolve({ startOpen: true, lastEvent: "Opened manual itemizer" }),
    Applied: ($, { count }) => $.evolve({ lastEvent: `Applied itemized split (${count} items)` }),
  },
  view: (h, model) =>
    Stack(h, {
      gap: "sm",
      className: "max-w-[400px]",
      children: [
        Card(h, {
          padding: "md",
          children: ReceiptItemAssigner(h, {
            key: `story-assigner-${h.props.entry.id}`,
            props: {
              group: h.props.group,
              entry: h.props.entry,
              uploading: h.props.uploading,
              reparsing: h.props.reparsing,
              loadingPreview: h.props.loadingPreview,
              preview: model.preview,
              startOpen: model.startOpen,
            },
            onEmit: {
              UploadedFile: ({ file }) => AssignerHostMsg.UploadedFile({ fileName: file.name }),
              RequestedPreview: ({ receiptId }) => AssignerHostMsg.RequestedPreview({ receiptId }),
              ClearedPreview: () => AssignerHostMsg.ClearedPreview(),
              RequestedReparse: ({ receiptId }) => AssignerHostMsg.RequestedReparse({ receiptId }),
              OpenedManual: () => AssignerHostMsg.OpenedManual(),
              Applied: ({ items }) => AssignerHostMsg.Applied({ count: items.length }),
            },
          }),
        }),
        model.lastEvent !== null &&
          Text(h, { variant: "small", tone: "secondary", children: `Event: ${model.lastEvent}` }),
      ],
    }),
});

const [dinner, , fxTrain, , groceries] = sampleEntries;

export const Collapsed: Story = {
  render: () => {
    if (!dinner) return document.createElement("div");
    return mountComponentStory(AssignerShowcase, {
      group: sampleGroupOwed,
      entry: dinner,
      uploading: false,
      reparsing: false,
      loadingPreview: false,
      initialPreview: null,
      startOpen: false,
    });
  },
};

export const Uploading: Story = {
  render: () => {
    if (!dinner) return document.createElement("div");
    return mountComponentStory(AssignerShowcase, {
      group: sampleGroupOwed,
      entry: dinner,
      uploading: true,
      reparsing: false,
      loadingPreview: false,
      initialPreview: null,
      startOpen: false,
    });
  },
};

export const InteractiveItemizedSplit: Story = {
  render: () => {
    if (!groceries) return document.createElement("div");
    return mountComponentStory(AssignerShowcase, {
      group: sampleGroupOwed,
      entry: {
        ...groceries,
        receipt: groceries.receipt ? { ...groceries.receipt, needsReview: false } : null,
      },
      uploading: false,
      reparsing: false,
      loadingPreview: false,
      initialPreview: null,
      startOpen: true,
    });
  },
};

export const NeedsReviewAndTextPreview: Story = {
  render: () => {
    if (!groceries) return document.createElement("div");
    return mountComponentStory(AssignerShowcase, {
      group: sampleGroupOwed,
      entry: groceries,
      uploading: false,
      reparsing: false,
      loadingPreview: false,
      initialPreview: sampleReceiptPreview,
      startOpen: true,
    });
  },
};

export const ForeignCurrencySplit: Story = {
  render: () => {
    if (!fxTrain) return document.createElement("div");
    return mountComponentStory(AssignerShowcase, {
      group: sampleGroupOwed,
      entry: fxTrain,
      uploading: false,
      reparsing: false,
      loadingPreview: false,
      initialPreview: null,
      startOpen: true,
    });
  },
};

export const ValidationError: Story = {
  render: () => {
    if (!groceries) return document.createElement("div");
    return mountComponentStory(AssignerShowcase, {
      group: sampleGroupOwed,
      entry: {
        ...groceries,
        receipt: {
          receiptId: "r-invalid",
          merchant: "Waitrose",
          items: [{ name: "Artisan olive oil", totalMinor: 650, assignedTo: [] }],
          taxMinor: 0,
          tipMinor: 0,
          discountMinor: 0,
          needsReview: true,
        },
      },
      uploading: false,
      reparsing: false,
      loadingPreview: false,
      initialPreview: null,
      startOpen: true,
    });
  },
};
