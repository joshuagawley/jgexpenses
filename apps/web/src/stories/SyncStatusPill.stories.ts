import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { Meta, StoryObj } from "@storybook/html-vite";
import { Schema } from "effect";
import { SyncStatusPill } from "#/design/SyncStatusPill.ts";
import { mountComponentStory } from "#/stories/effectStory.ts";
import { Card, Inline, Stack, Text } from "#/ui/index.ts";

interface SyncPillPlaygroundArgs {
  readonly pendingCount: number;
  readonly syncing: boolean;
  readonly online: boolean;
  readonly hasError: boolean;
}

const meta = {
  title: "Design System/SyncStatusPill",
  argTypes: {
    pendingCount: { control: { type: "number", min: 0, max: 20 } },
    syncing: { control: "boolean" },
    online: { control: "boolean" },
    hasError: { control: "boolean" },
  },
} satisfies Meta<SyncPillPlaygroundArgs>;

export default meta;

const PillMsg = UiSchema.TaggedEnum({ Clicked: { label: Schema.String } });

const SyncPillPlayground = Html.component({
  name: "SyncPillPlayground",
  props: Schema.Struct({
    pendingCount: Schema.Number,
    syncing: Schema.Boolean,
    online: Schema.Boolean,
    hasError: Schema.Boolean,
  }),
  model: Schema.Struct({ clicks: Schema.Number }),
  message: PillMsg,
}).make({
  init: () => ({ clicks: 0 }),
  update: {
    Clicked: ($) => $.evolve({ clicks: $.model.clicks + 1 }),
  },
  view: (h, model) =>
    Card(h, {
      className: "max-w-[360px]",
      children: Stack(h, {
        gap: "sm",
        children: [
          Inline(h, {
            children: [
              SyncStatusPill(h, {
                pendingCount: h.props.pendingCount,
                syncing: h.props.syncing,
                online: h.props.online,
                hasError: h.props.hasError,
                onClick: PillMsg.Clicked({ label: "playground" }),
              }),
            ],
          }),
          Text(h, {
            variant: "small",
            tone: "secondary",
            tabular: true,
            children: `Sync clicks: ${model.clicks}`,
          }),
        ],
      }),
    }),
});

export const Playground: StoryObj<SyncPillPlaygroundArgs> = {
  args: {
    pendingCount: 2,
    syncing: false,
    online: true,
    hasError: false,
  },
  render: (args) => mountComponentStory(SyncPillPlayground, args),
};

const MatrixShowcase = Html.component({
  name: "SyncPillMatrix",
  model: Schema.Struct({ lastClicked: Schema.NullOr(Schema.String) }),
  message: PillMsg,
}).make({
  init: () => ({ lastClicked: null }),
  update: {
    Clicked: ($, { label }) => $.evolve({ lastClicked: label }),
  },
  view: (h, model) =>
    Card(h, {
      className: "max-w-[540px]",
      children: Stack(h, {
        gap: "md",
        children: [
          Inline(h, {
            wrap: true,
            gap: "sm-md",
            children: [
              SyncStatusPill(h, {
                pendingCount: 0,
                syncing: false,
                online: true,
                hasError: false,
                onClick: PillMsg.Clicked({ label: "Synced" }),
              }),
              SyncStatusPill(h, {
                pendingCount: 1,
                syncing: false,
                online: true,
                hasError: false,
                onClick: PillMsg.Clicked({ label: "1 unsynced" }),
              }),
              SyncStatusPill(h, {
                pendingCount: 3,
                syncing: false,
                online: true,
                hasError: false,
                onClick: PillMsg.Clicked({ label: "3 unsynced" }),
              }),
              SyncStatusPill(h, {
                pendingCount: 2,
                syncing: true,
                online: true,
                hasError: false,
                onClick: PillMsg.Clicked({ label: "Syncing" }),
              }),
              SyncStatusPill(h, {
                pendingCount: 0,
                syncing: false,
                online: false,
                hasError: false,
                onClick: PillMsg.Clicked({ label: "Offline" }),
              }),
              SyncStatusPill(h, {
                pendingCount: 2,
                syncing: false,
                online: false,
                hasError: false,
                onClick: PillMsg.Clicked({ label: "Offline · 2 unsynced" }),
              }),
              SyncStatusPill(h, {
                pendingCount: 1,
                syncing: false,
                online: true,
                hasError: true,
                onClick: PillMsg.Clicked({ label: "Sync error" }),
              }),
            ],
          }),
          Text(h, {
            variant: "small",
            tone: "secondary",
            children: model.lastClicked
              ? `Last clicked: ${model.lastClicked}`
              : "Click an enabled pill (Offline and Syncing are disabled).",
          }),
        ],
      }),
    }),
});

export const AllStates: StoryObj = {
  render: () => mountComponentStory(MatrixShowcase, {}),
};
