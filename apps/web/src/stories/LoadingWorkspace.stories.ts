import type { Meta, StoryObj } from "@storybook/html-vite";
import {
  LoadingFrostOverlay,
  LoadingMainColumn,
  LoadingRightRail,
  LoadingSidebarGroups,
} from "#/components/LoadingWorkspace.ts";
import { mountViewStory } from "#/stories/effectStory.ts";
import { Card, Stack, Text } from "#/ui/index.ts";

const meta = {
  title: "UI/Loading Skeletons",
} satisfies Meta;

export default meta;
type Story = StoryObj;

export const WorkspaceSkeletons: Story = {
  render: () =>
    mountViewStory((h) =>
      h.div
        .class(
          "mx-auto grid max-w-[1160px] grid-cols-1 gap-6 lg:grid-cols-[220px_minmax(0,1fr)_300px]",
        )
        .children(
          Card(h, {
            padding: "sm",
            children: Stack(h, {
              gap: "sm",
              children: [
                Text(h, {
                  variant: "small",
                  weight: "semibold",
                  tone: "secondary",
                  children: "Groups",
                }),
                LoadingSidebarGroups(h),
              ],
            }),
          }),
          LoadingMainColumn(h, { title: "Twins", showRightRail: true }),
          LoadingRightRail(h, { showRightRail: true }),
        ),
    ),
};

export const FrostOverlayLoading: Story = {
  parameters: { layout: "fullscreen" },
  render: () =>
    mountViewStory((h) =>
      h.div
        .class("min-h-screen p-8")
        .children(
          LoadingMainColumn(h, { title: "Twins", showRightRail: true }),
          LoadingFrostOverlay(h, { loaded: false, error: null }),
        ),
    ),
};

export const FrostOverlayError: Story = {
  parameters: { layout: "fullscreen" },
  render: () =>
    mountViewStory((h) =>
      h.div.class("min-h-screen p-8").children(
        LoadingMainColumn(h, { title: "Twins", showRightRail: true }),
        LoadingFrostOverlay(h, {
          loaded: false,
          error: "Unable to connect to local ledger. Check your browser storage permissions.",
        }),
      ),
    ),
};
