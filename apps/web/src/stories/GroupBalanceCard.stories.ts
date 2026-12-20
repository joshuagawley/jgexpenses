import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { Meta, StoryObj } from "@storybook/html-vite";
import { Schema } from "effect";
import { GroupBalanceCard, OverallBalancesCard } from "#/design/GroupBalanceCard.ts";
import { GroupSnapshot } from "#/state/ledgerSelectors.ts";
import {
  mountComponentStory,
  mountViewStory,
  storyGrid,
  storySection,
} from "#/stories/effectStory.ts";
import {
  sampleGroupLisbon,
  sampleGroupOwed,
  sampleGroupOwing,
  sampleGroupSettled,
  sampleGroupUnsynced,
} from "#/stories/fixtures.ts";
import { Stack, Text } from "#/ui/index.ts";

const meta = {
  title: "Design System/Balance Cards",
} satisfies Meta;

export default meta;
type Story = StoryObj;

const BalMsg = UiSchema.TaggedEnum({
  Triggered: { label: Schema.String },
});

const GroupBalanceShowcase = Html.component({
  name: "GroupBalanceShowcase",
  props: Schema.Struct({
    group: GroupSnapshot,
    syncing: Schema.Boolean,
    online: Schema.Boolean,
  }),
  model: Schema.Struct({ lastAction: Schema.NullOr(Schema.String) }),
  message: BalMsg,
}).make({
  init: () => ({ lastAction: null }),
  update: {
    Triggered: ($, { label }) => $.evolve({ lastAction: label }),
  },
  view: (h, model) =>
    h.div.class("flex justify-end pr-4 pl-72").children(
      Stack(h, {
        gap: "sm",
        className: "w-[320px]",
        children: [
          GroupBalanceCard(h, {
            group: h.props.group,
            onSettleUp: BalMsg.Triggered({ label: `Settle up in ${h.props.group.name}` }),
            onInvite: BalMsg.Triggered({ label: `Invite to ${h.props.group.name}` }),
            onManage: BalMsg.Triggered({ label: `Manage ${h.props.group.name}` }),
            onSyncNow: BalMsg.Triggered({ label: "Sync now" }),
            syncing: h.props.syncing,
            online: h.props.online,
          }),
          model.lastAction !== null &&
            Text(h, {
              variant: "small",
              tone: "secondary",
              children: `Action: ${model.lastAction}`,
            }),
        ],
      }),
    ),
});

export const GroupOwedCredit: Story = {
  render: () =>
    mountComponentStory(GroupBalanceShowcase, {
      group: sampleGroupOwed,
      syncing: false,
      online: true,
    }),
};

export const GroupOwingDebt: Story = {
  render: () =>
    mountComponentStory(GroupBalanceShowcase, {
      group: sampleGroupOwing,
      syncing: false,
      online: true,
    }),
};

export const GroupSettled: Story = {
  render: () =>
    mountComponentStory(GroupBalanceShowcase, {
      group: sampleGroupSettled,
      syncing: false,
      online: true,
    }),
};

export const GroupUnsyncedStates: Story = {
  render: () =>
    mountViewStory((h) =>
      storySection(
        h,
        "Unsynced Notice Variants (Online · Syncing · Offline)",
        storyGrid(h, [
          GroupBalanceCard(h, {
            group: sampleGroupUnsynced,
            onSettleUp: undefined as never,
            onSyncNow: undefined as never,
            syncing: false,
            online: true,
          }),
          GroupBalanceCard(h, {
            group: sampleGroupUnsynced,
            onSettleUp: undefined as never,
            onSyncNow: undefined as never,
            syncing: true,
            online: true,
          }),
          GroupBalanceCard(h, {
            group: sampleGroupUnsynced,
            onSettleUp: undefined as never,
            onSyncNow: undefined as never,
            syncing: false,
            online: false,
          }),
        ]),
      ),
    ),
};

const OverallShowcase = Html.component({
  name: "OverallBalanceShowcase",
  props: Schema.Struct({
    groups: Schema.Array(GroupSnapshot),
    pendingCount: Schema.Number,
  }),
  model: Schema.Struct({ lastAction: Schema.NullOr(Schema.String) }),
  message: BalMsg,
}).make({
  init: () => ({ lastAction: null }),
  update: {
    Triggered: ($, { label }) => $.evolve({ lastAction: label }),
  },
  view: (h, model) =>
    Stack(h, {
      gap: "sm",
      className: "max-w-[340px]",
      children: [
        OverallBalancesCard(h, {
          groups: h.props.groups,
          totalPendingCount: h.props.pendingCount,
          onSettlePerson: (person) =>
            BalMsg.Triggered({ label: `Settle ${person.name} (${person.groupName})` }),
          onSyncNow: BalMsg.Triggered({ label: "Sync all groups" }),
          syncing: false,
          online: true,
        }),
        model.lastAction !== null &&
          Text(h, { variant: "small", tone: "secondary", children: `Action: ${model.lastAction}` }),
      ],
    }),
});

export const OverallBalancesMixed: Story = {
  render: () =>
    mountComponentStory(OverallShowcase, {
      groups: [sampleGroupOwed, sampleGroupOwing, sampleGroupLisbon],
      pendingCount: 3,
    }),
};

export const OverallBalancesSettled: Story = {
  render: () =>
    mountComponentStory(OverallShowcase, {
      groups: [sampleGroupSettled],
      pendingCount: 0,
    }),
};
