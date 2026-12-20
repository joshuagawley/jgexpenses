import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { Meta, StoryObj } from "@storybook/html-vite";
import { Schema } from "effect";
import { ExpenseList } from "#/design/ExpenseRow.ts";
import { mountComponentStory } from "#/stories/effectStory.ts";
import { sampleEntries } from "#/stories/fixtures.ts";
import { Card, CardHeader, Heading, Text } from "#/ui/index.ts";

const meta = {
  title: "Design System/ExpenseList",
} satisfies Meta;

export default meta;
type Story = StoryObj;

const ExpenseMsg = UiSchema.TaggedEnum({
  Selected: { entryId: Schema.String },
});

const ExpenseListShowcase = Html.component({
  name: "ExpenseListShowcase",
  props: Schema.Struct({
    title: Schema.String,
    showGroupName: Schema.Boolean,
    empty: Schema.Boolean,
  }),
  model: Schema.Struct({
    selectedId: Schema.NullOr(Schema.String),
  }),
  message: ExpenseMsg,
}).make({
  init: () => ({ selectedId: "e-dinner" }),
  update: {
    Selected: ($, { entryId }) =>
      $.evolve({ selectedId: $.model.selectedId === entryId ? null : entryId }),
  },
  view: (h, model) =>
    Card(h, {
      as: "section",
      padding: "none",
      overflowHidden: true,
      className: "max-w-[660px]",
      children: [
        CardHeader(h, {
          title: Heading(h, { level: 1, children: h.props.title }),
          action: Text(h, {
            variant: "small",
            tone: "secondary",
            children: model.selectedId ? `Selected: ${model.selectedId}` : "Click a row",
          }),
        }),
        ExpenseList(h, {
          entries: h.props.empty ? [] : sampleEntries,
          selectedEntryId: model.selectedId,
          showGroupName: h.props.showGroupName,
          onSelectEntry: (entry) => ExpenseMsg.Selected({ entryId: entry.id }),
        }),
      ],
    }),
});

export const GroupLedgerStates: Story = {
  render: () =>
    mountComponentStory(ExpenseListShowcase, {
      title: "Twins",
      showGroupName: false,
      empty: false,
    }),
};

export const AllExpensesMode: Story = {
  render: () =>
    mountComponentStory(ExpenseListShowcase, {
      title: "All expenses",
      showGroupName: true,
      empty: false,
    }),
};

export const Empty: Story = {
  render: () =>
    mountComponentStory(ExpenseListShowcase, {
      title: "Running club",
      showGroupName: false,
      empty: true,
    }),
};

export const MobileViewport: Story = {
  globals: { viewport: { value: "mobile", isRotated: false } },
  render: () =>
    mountComponentStory(ExpenseListShowcase, {
      title: "Twins",
      showGroupName: false,
      empty: false,
    }),
};
