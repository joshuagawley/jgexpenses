import { Component } from "@effect/ui";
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
import { ReceiptPreviewQuery } from "#/queries/ledgerQueries.ts";
import { makeAtomRegistryLayer } from "#/state/appAtoms.ts";
import {
  emptyWorkspace,
  type GroupSnapshot,
  type LedgerEntry,
  type ReceiptPreview,
} from "#/state/ledgerSelectors.ts";
import { mountComponentStory } from "#/stories/effectStory.ts";
import { sampleEntries, sampleGroupOwed, sampleReceiptPreview } from "#/stories/fixtures.ts";
import { Card } from "#/ui/index.ts";

const meta = {
  title: "Design System/ReceiptItemAssigner",
} satisfies Meta;

export default meta;
type Story = StoryObj;

const makeStoryAssigner = (opts: {
  readonly group: GroupSnapshot;
  readonly entry: LedgerEntry;
  readonly preview?: ReceiptPreview;
  readonly startOpen?: boolean;
}) => {
  const workspace = {
    ...emptyWorkspace,
    groups: [{ ...opts.group, entries: [opts.entry] }],
  };
  const fakeLayer = Layer.mergeAll(
    ReceiptPreviewQuery.toLayer(({ receiptId }) =>
      Effect.succeed({ ...(opts.preview ?? sampleReceiptPreview), receiptId }),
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
    name: "ReceiptAssignerShowcase",
    props: Schema.Struct({}),
    model: Schema.Null,
    message: Schema.Never,
  })
    .make({
      init: () => null,
      update: ($) => $.model,
      view: (h) =>
        Card(h, {
          padding: "md",
          className: "max-w-[400px]",
          children: ReceiptItemAssigner(h, {
            key: `story-assigner-${opts.entry.id}`,
            props: {
              groupId: opts.group.groupId,
              entryId: opts.entry.id,
              receiptId: opts.entry.receipt?.receiptId,
              startOpen: opts.startOpen,
            },
          }),
        }),
    })
    .pipe(Component.provide(fakeLayer));
};

const [dinner, , fxTrain, , groceries] = sampleEntries;

export const Collapsed: Story = {
  render: () => {
    if (!dinner) return document.createElement("div");
    return mountComponentStory(makeStoryAssigner({ group: sampleGroupOwed, entry: dinner }), {});
  },
};

export const InteractiveItemizedSplit: Story = {
  render: () => {
    if (!groceries) return document.createElement("div");
    return mountComponentStory(
      makeStoryAssigner({
        group: sampleGroupOwed,
        entry: {
          ...groceries,
          receipt: groceries.receipt ? { ...groceries.receipt, needsReview: false } : null,
        },
        startOpen: true,
      }),
      {},
    );
  },
};

export const NeedsReviewAndTextPreview: Story = {
  render: () => {
    if (!groceries) return document.createElement("div");
    return mountComponentStory(
      makeStoryAssigner({
        group: sampleGroupOwed,
        entry: groceries,
        preview: sampleReceiptPreview,
        startOpen: true,
      }),
      {},
    );
  },
};

export const ForeignCurrencySplit: Story = {
  render: () => {
    if (!fxTrain) return document.createElement("div");
    return mountComponentStory(
      makeStoryAssigner({ group: sampleGroupOwed, entry: fxTrain, startOpen: true }),
      {},
    );
  },
};

export const ValidationError: Story = {
  render: () => {
    if (!groceries) return document.createElement("div");
    return mountComponentStory(
      makeStoryAssigner({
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
        startOpen: true,
      }),
      {},
    );
  },
};
