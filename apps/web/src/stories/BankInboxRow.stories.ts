import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { Meta, StoryObj } from "@storybook/html-vite";
import { Schema } from "effect";
import { BankInboxList } from "#/design/BankInboxRow.ts";
import { BankTransaction } from "#/state/ledgerSelectors.ts";
import { mountComponentStory } from "#/stories/effectStory.ts";
import { sampleBankTransactions } from "#/stories/fixtures.ts";
import { Alert, Button, Card, CardHeader, Heading, Inline } from "#/ui/index.ts";

const meta = {
  title: "Design System/BankInboxList",
} satisfies Meta;

export default meta;
type Story = StoryObj;

const InboxMsg = UiSchema.TaggedEnum({
  Dismissed: { bankId: Schema.String },
  SplitClicked: { bankId: Schema.String },
  ImportedFile: { fileName: Schema.String },
  Reset: {},
});

const BankInboxShowcase = Html.component({
  name: "BankInboxShowcase",
  props: Schema.Struct({
    initialTransactions: Schema.Array(BankTransaction),
    importing: Schema.Boolean,
  }),
  model: Schema.Struct({
    transactions: Schema.Array(BankTransaction),
    banner: Schema.NullOr(Schema.String),
  }),
  message: InboxMsg,
}).make({
  init: ($) => ({
    transactions: [...$.props.initialTransactions],
    banner: null,
  }),
  update: {
    Dismissed: ($, { bankId }) =>
      $.evolve({
        transactions: $.model.transactions.filter((tx) => tx.id !== bankId),
        banner: `Marked ${bankId} as not shared.`,
      }),
    SplitClicked: ($, { bankId }) => {
      const tx = $.model.transactions.find((t) => t.id === bankId);
      return $.evolve({
        banner: tx ? `Opening group picker to split "${tx.merchant}"…` : null,
      });
    },
    ImportedFile: ($, { fileName }) =>
      $.evolve({
        banner: `Selected "${fileName}" for private statement import.`,
      }),
    Reset: ($) =>
      $.evolve({
        transactions: [...$.props.initialTransactions],
        banner: null,
      }),
  },
  view: (h, model) =>
    Card(h, {
      as: "section",
      padding: "none",
      overflowHidden: true,
      className: "max-w-[660px]",
      children: [
        CardHeader(h, {
          title: Heading(h, { level: 1, children: "Bank inbox" }),
          action: Inline(h, {
            gap: "sm",
            children: [
              model.transactions.length !== h.props.initialTransactions.length &&
                Button(h, {
                  variant: "ghost",
                  size: "sm",
                  onPress: InboxMsg.Reset(),
                  children: "Reset demo",
                }),
            ],
          }),
        }),
        model.banner !== null &&
          h.div
            .class("border-b border-surface-hairline px-4 py-2 lg:px-6")
            .children(Alert(h, { tone: "info", role: "status", message: model.banner })),
        BankInboxList(h, {
          transactions: model.transactions,
          importing: h.props.importing,
          onImportFile: (file) => InboxMsg.ImportedFile({ fileName: file.name }),
          onDismiss: (bankId) => InboxMsg.Dismissed({ bankId }),
          onSplit: (bankId) => InboxMsg.SplitClicked({ bankId }),
        }),
      ],
    }),
});

export const PopulatedInteractive: Story = {
  render: () =>
    mountComponentStory(BankInboxShowcase, {
      initialTransactions: [...sampleBankTransactions],
      importing: false,
    }),
};

export const Importing: Story = {
  render: () =>
    mountComponentStory(BankInboxShowcase, {
      initialTransactions: [...sampleBankTransactions],
      importing: true,
    }),
};

export const Empty: Story = {
  render: () =>
    mountComponentStory(BankInboxShowcase, {
      initialTransactions: [],
      importing: false,
    }),
};

export const MobileViewport: Story = {
  globals: { viewport: { value: "mobile", isRotated: false } },
  render: () =>
    mountComponentStory(BankInboxShowcase, {
      initialTransactions: [...sampleBankTransactions],
      importing: false,
    }),
};
