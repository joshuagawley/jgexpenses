import type { Meta, StoryObj } from "@storybook/html-vite";
import { mountViewStory, storyGrid, storySection } from "#/stories/effectStory.ts";
import {
  Button,
  Card,
  CardHeader,
  CenteredPage,
  Divider,
  Heading,
  Inline,
  Stack,
  Text,
} from "#/ui/index.ts";

const meta = {
  title: "UI/Layout",
} satisfies Meta;

export default meta;
type Story = StoryObj;

export const CardsAndHeaders: Story = {
  render: () =>
    mountViewStory((h) =>
      Stack(h, {
        gap: "lg",
        children: [
          storySection(
            h,
            "Card Padding & Elevation",
            storyGrid(
              h,
              [
                Card(h, {
                  padding: "none",
                  overflowHidden: true,
                  children: [
                    CardHeader(h, {
                      compact: true,
                      title: Heading(h, { level: 2, children: "Compact header" }),
                      action: Button(h, { variant: "primary", size: "sm", children: "+ Add" }),
                    }),
                    h.div
                      .class("p-4")
                      .children(
                        Text(h, { variant: "small", children: "padding: none + overflowHidden" }),
                      ),
                  ],
                }),
                Card(h, {
                  padding: "sm",
                  children: Text(h, { children: "padding: sm (16px)" }),
                }),
                Card(h, {
                  padding: "md",
                  children: Text(h, { children: "padding: md (20px)" }),
                }),
                Card(h, {
                  padding: "lg",
                  elevated: true,
                  children: Text(h, { children: "padding: lg (24px) + elevated" }),
                }),
              ],
              "grid-cols-1 sm:grid-cols-2",
            ),
          ),
          storySection(
            h,
            "CardHeader (Default)",
            Card(h, {
              padding: "none",
              overflowHidden: true,
              children: [
                CardHeader(h, {
                  title: Heading(h, { level: 1, children: "Twins" }),
                  action: Button(h, { variant: "primary", size: "sm", children: "+ Add expense" }),
                }),
                h.div
                  .class("p-4 lg:p-6")
                  .children(
                    Text(h, { tone: "secondary", children: "Card body below default header" }),
                  ),
              ],
            }),
          ),
        ],
      }),
    ),
};

export const StackAndInline: Story = {
  render: () =>
    mountViewStory((h) =>
      Stack(h, {
        gap: "lg",
        children: [
          storySection(
            h,
            "Stack Alignments (gap: sm)",
            storyGrid(
              h,
              (["stretch", "start", "center", "end"] as const).map((align) =>
                Card(h, {
                  padding: "sm",
                  children: Stack(h, {
                    gap: "xs",
                    align,
                    children: [
                      Text(h, { variant: "small", tone: "secondary", children: `align: ${align}` }),
                      h.span
                        .class("rounded-sm bg-surface-subtle px-2 py-1 text-small")
                        .children("Item A"),
                      h.span
                        .class("rounded-sm bg-surface-subtle px-2 py-1 text-small")
                        .children("Longer item B"),
                    ],
                  }),
                }),
              ),
              "grid-cols-1 sm:grid-cols-2",
            ),
          ),
          storySection(
            h,
            "Inline Justify & Wrap",
            Stack(h, {
              gap: "sm",
              children: (["start", "between", "center", "end"] as const).map((justify) =>
                Card(h, {
                  padding: "sm",
                  children: Inline(h, {
                    justify,
                    wrap: true,
                    children: [
                      Text(h, {
                        variant: "small",
                        tone: "secondary",
                        children: `justify: ${justify}`,
                      }),
                      h.span
                        .class("rounded-sm bg-surface-subtle px-2 py-1 text-small")
                        .children("Chip 1"),
                      h.span
                        .class("rounded-sm bg-surface-subtle px-2 py-1 text-small")
                        .children("Chip 2"),
                    ],
                  }),
                }),
              ),
            }),
          ),
        ],
      }),
    ),
};

export const Dividers: Story = {
  render: () =>
    mountViewStory((h) =>
      Card(h, {
        className: "max-w-[500px]",
        children: Stack(h, {
          gap: "md",
          children: [
            Text(h, {
              variant: "small",
              weight: "semibold",
              children: "Horizontal decorative (none/sm/md/lg)",
            }),
            Text(h, { variant: "small", tone: "secondary", children: "Above divider" }),
            Divider(h, { spacing: "sm" }),
            Text(h, { variant: "small", tone: "secondary", children: "Between sm and lg" }),
            Divider(h, { spacing: "lg" }),
            Text(h, { variant: "small", tone: "secondary", children: "Semantic separator below" }),
            Divider(h, { decorative: false, spacing: "md" }),
            Inline(h, {
              className: "h-10",
              children: [
                Text(h, { variant: "small", children: "Left" }),
                Divider(h, { orientation: "vertical", spacing: "md" }),
                Text(h, { variant: "small", children: "Middle" }),
                Divider(h, { orientation: "vertical", spacing: "md" }),
                Text(h, { variant: "small", children: "Right" }),
              ],
            }),
          ],
        }),
      }),
    ),
};

export const CenteredPageShell: Story = {
  parameters: { layout: "fullscreen" },
  render: () =>
    mountViewStory((h) =>
      CenteredPage(h, {
        gap: "md",
        children: [
          Heading(h, { level: 1, children: "JGExpenses" }),
          Text(h, {
            as: "p",
            tone: "secondary",
            children: "CenteredPage wraps auth, join, and fallback screens in an elevated card.",
          }),
          Button(h, { variant: "primary", fullWidth: true, children: "Continue" }),
        ],
      }),
    ),
};
