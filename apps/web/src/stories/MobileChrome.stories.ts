import { Html } from "@effect/ui/html";
import type { Meta, StoryObj } from "@storybook/html-vite";
import { Schema } from "effect";
import { GroupLedgerMessage, type GroupLedgerMsg } from "#/commands/messages.ts";
import {
  MobileGroupSummaryCard,
  MobileGroupsIndex,
  MobileOverallSummaryCard,
  MobileTabBar,
  MobileTopBar,
} from "#/components/AppNavigation.ts";
import { AppRoute } from "#/routes.ts";
import { mountComponentStory, storySection } from "#/stories/effectStory.ts";
import {
  sampleGroupLisbon,
  sampleGroupOwed,
  sampleGroupOwing,
  sampleGroupSettled,
  sampleGroupUnsynced,
} from "#/stories/fixtures.ts";
import { Card, Stack, Text } from "#/ui/index.ts";

const meta = {
  title: "Mobile/Navigation & Summary Cards",
  globals: {
    viewport: { value: "mobile", isRotated: false },
  },
} satisfies Meta;

export default meta;
type Story = StoryObj;

const makeMobileStoryHost = (
  name: string,
  view: (
    h: Html.H<GroupLedgerMsg>,
    lastAction: string | null,
  ) => ReturnType<typeof Stack<GroupLedgerMsg>>,
) => {
  const Comp = Html.component({
    name,
    model: Schema.Struct({ lastAction: Schema.NullOr(Schema.String) }),
    message: GroupLedgerMessage,
  }).make({
    init: () => ({ lastAction: null }),
    update: ($, msg) => $.evolve({ lastAction: msg._tag }),
    view: (h, model) => view(h, model.lastAction),
  });

  return mountComponentStory(Comp, {}, { preventAnchorNavigation: true });
};

export const MobileTopBarStates: Story = {
  render: () =>
    makeMobileStoryHost("MobileTopBarStory", (h, lastAction) =>
      Stack(h, {
        gap: "md",
        children: [
          storySection(
            h,
            "Groups Index (Synced)",
            MobileTopBar(h, {
              route: AppRoute.Groups(),
              totalPendingCount: 0,
              totalFailedCount: 0,
              online: true,
              hasError: false,
            }),
          ),
          storySection(
            h,
            "Group Detail (‹ Groups + Unsynced)",
            MobileTopBar(h, {
              route: AppRoute.Group({ params: { groupId: "g-twins" } }),
              totalPendingCount: 2,
              totalFailedCount: 0,
              online: true,
              hasError: false,
            }),
          ),
          storySection(
            h,
            "All Expenses (Offline)",
            MobileTopBar(h, {
              route: AppRoute.All(),
              totalPendingCount: 3,
              totalFailedCount: 0,
              online: false,
              hasError: false,
            }),
          ),
          storySection(
            h,
            "Group Detail (Sync Error)",
            MobileTopBar(h, {
              route: AppRoute.Group({ params: { groupId: "g-twins" } }),
              totalPendingCount: 0,
              totalFailedCount: 1,
              online: true,
              hasError: false,
            }),
          ),
          storySection(
            h,
            "Bank Inbox (No ledger actions)",
            MobileTopBar(h, {
              route: AppRoute.Inbox(),
              totalPendingCount: 0,
              totalFailedCount: 0,
              online: true,
              hasError: false,
            }),
          ),
          lastAction !== null &&
            Text(h, { variant: "small", tone: "secondary", children: `Action: ${lastAction}` }),
        ],
      }),
    ),
};

export const MobileTabBarStates: Story = {
  parameters: { layout: "fullscreen" },
  render: () =>
    makeMobileStoryHost("MobileTabBarStory", (h) =>
      Stack(h, {
        gap: "md",
        className: "min-h-screen bg-surface-canvas p-4 pb-24",
        children: [
          Card(h, {
            children: Stack(h, {
              gap: "sm",
              children: [
                Text(h, { weight: "semibold", children: "MobileTopBar + MobileTabBar" }),
                Text(h, {
                  as: "p",
                  variant: "small",
                  tone: "secondary",
                  children:
                    "Shows the 4-tab bottom bar (Groups, All expenses, Bank inbox with count badge, Settings) in mobile viewport.",
                }),
              ],
            }),
          }),
          MobileTabBar(h, {
            route: AppRoute.Inbox(),
            activeGroupId: "g-twins",
            inboxCount: 3,
          }),
        ],
      }),
    ),
};

export const MobileGroupSummaryCards: Story = {
  render: () =>
    makeMobileStoryHost("MobileGroupSummaryStory", (h, lastAction) =>
      Stack(h, {
        gap: "md",
        children: [
          storySection(h, "You are owed (Credit)", MobileGroupSummaryCard(h, sampleGroupOwed)),
          storySection(h, "You owe (Debt + Unsynced)", MobileGroupSummaryCard(h, sampleGroupOwing)),
          storySection(h, "Includes 2 unsynced", MobileGroupSummaryCard(h, sampleGroupUnsynced)),
          storySection(h, "All settled up", MobileGroupSummaryCard(h, sampleGroupSettled)),
          lastAction !== null &&
            Text(h, { variant: "small", tone: "secondary", children: `Action: ${lastAction}` }),
        ],
      }),
    ),
};

export const MobileOverallSummaryCardStory: Story = {
  render: () =>
    makeMobileStoryHost("MobileOverallSummaryStory", (h, lastAction) =>
      Stack(h, {
        gap: "md",
        children: [
          MobileOverallSummaryCard(h, [sampleGroupOwed, sampleGroupOwing, sampleGroupLisbon]),
          lastAction !== null &&
            Text(h, { variant: "small", tone: "secondary", children: `Action: ${lastAction}` }),
        ],
      }),
    ),
};

export const MobileGroupsIndexStates: Story = {
  render: () =>
    makeMobileStoryHost("MobileGroupsIndexStory", (h, lastAction) =>
      Stack(h, {
        gap: "lg",
        children: [
          storySection(
            h,
            "Populated Groups Index",
            MobileGroupsIndex(
              h,
              [sampleGroupOwed, sampleGroupOwing, sampleGroupSettled, sampleGroupLisbon],
              false,
            ),
          ),
          storySection(h, "Empty Groups Index", MobileGroupsIndex(h, [], false)),
          lastAction !== null &&
            Text(h, { variant: "small", tone: "secondary", children: `Action: ${lastAction}` }),
        ],
      }),
    ),
};
