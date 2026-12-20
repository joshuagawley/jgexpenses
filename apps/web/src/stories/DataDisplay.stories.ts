import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { Meta, StoryObj } from "@storybook/html-vite";
import { Schema } from "effect";
import {
  mountComponentStory,
  mountViewStory,
  storyGrid,
  storySection,
} from "#/stories/effectStory.ts";
import {
  Avatar,
  Button,
  Card,
  HoverCard,
  Inline,
  KeyValueRow,
  ListSectionHeader,
  SegmentedControl,
  SettingRow,
  Stack,
  Stat,
  SwitchField,
  Text,
} from "#/ui/index.ts";

const meta = {
  title: "UI/Data Display",
} satisfies Meta;

export default meta;
type Story = StoryObj;

const INLINE_AVATAR_DATA_URI =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#1e3a8a"/><text x="50%" y="55%" dominant-baseline="middle" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="16" font-weight="700">JG</text></svg>',
  );

export const Avatars: Story = {
  render: () =>
    mountViewStory((h) =>
      Card(h, {
        className: "max-w-[460px]",
        children: Stack(h, {
          gap: "md",
          children: [
            Inline(h, {
              gap: "md",
              children: [
                Avatar(h, { initials: "NP", size: "sm" }),
                Avatar(h, { initials: "NP", size: "md" }),
                Avatar(h, { initials: "NP", size: "lg" }),
                Text(h, { variant: "small", tone: "secondary", children: "Initials (sm, md, lg)" }),
              ],
            }),
            Inline(h, {
              gap: "md",
              children: [
                Avatar(h, {
                  initials: "JG",
                  src: INLINE_AVATAR_DATA_URI,
                  alt: "Jordan",
                  size: "md",
                }),
                Avatar(h, {
                  initials: "PS",
                  src: "invalid://broken-avatar",
                  alt: "Priya",
                  size: "md",
                }),
                Text(h, { variant: "small", tone: "secondary", children: "Image src + fallback" }),
              ],
            }),
          ],
        }),
      }),
    ),
};

export const Stats: Story = {
  render: () =>
    mountViewStory((h) =>
      storyGrid(
        h,
        [
          Card(h, {
            children: Stat(h, {
              label: "You are owed (display / credit)",
              value: "£35.46",
              size: "display",
              tone: "credit",
            }),
          }),
          Card(h, {
            children: Stat(h, {
              label: "You owe (lg / debt)",
              value: "£18.50",
              size: "lg",
              tone: "debt",
            }),
          }),
          Card(h, {
            children: Stat(h, {
              label: "All settled up (md / primary)",
              value: "£0.00",
              size: "md",
              tone: "primary",
            }),
          }),
          Card(h, {
            children: Stat(h, {
              label: "Right aligned (secondary)",
              value: "€42.00",
              size: "lg",
              tone: "secondary",
              align: "right",
            }),
          }),
        ],
        "grid-cols-1 sm:grid-cols-2",
      ),
    ),
};

export const KeyValueRows: Story = {
  render: () =>
    mountViewStory((h) =>
      Card(h, {
        className: "max-w-[400px]",
        children: Stack(h, {
          gap: "sm",
          children: [
            KeyValueRow(h, { label: "You", value: "£17.82" }),
            KeyValueRow(h, { label: "You lent", value: "£35.63", tone: "credit" }),
            KeyValueRow(h, { label: "You borrowed", value: "£4.27", tone: "debt" }),
            KeyValueRow(h, {
              label: "Exchange rate (small, regular weight)",
              value: "1 EUR = 0.855 GBP",
              size: "sm",
              boldValue: false,
            }),
            KeyValueRow(h, {
              label: "Very long member or merchant name that truncates gracefully before value",
              value: "£1,024.50",
            }),
          ],
        }),
      }),
    ),
};

export const ListSectionHeaders: Story = {
  render: () =>
    mountViewStory((h) =>
      Card(h, {
        padding: "none",
        overflowHidden: true,
        className: "max-w-[520px]",
        children: [
          ListSectionHeader(h, { label: "December 2026" }),
          h.div.class("px-4 py-3 text-body text-text-secondary").children("December entries…"),
          ListSectionHeader(h, { label: "November 2026" }),
          h.div.class("px-4 py-3 text-body text-text-secondary").children("November entries…"),
        ],
      }),
    ),
};

const SettingsRowMsg = UiSchema.TaggedEnum({
  Toggled: { checked: Schema.Boolean },
  SelectedTheme: { value: Schema.Literals(["system", "light", "dark"]) },
});

const SettingsRowsShowcase = Html.component({
  name: "SettingsRowsShowcase",
  model: Schema.Struct({
    autoSync: Schema.Boolean,
    theme: Schema.Literals(["system", "light", "dark"]),
  }),
  message: SettingsRowMsg,
}).make({
  init: () => ({ autoSync: true, theme: "system" as const }),
  update: {
    Toggled: ($, { checked }) => $.evolve({ autoSync: checked }),
    SelectedTheme: ($, { value }) => $.evolve({ theme: value }),
  },
  view: (h, model) =>
    Card(h, {
      padding: "none",
      overflowHidden: true,
      className: "max-w-[680px] divide-y divide-surface-hairline",
      children: [
        SettingRow(h, {
          title: "Appearance",
          description: "Choose City Ledger, Obsidian Precision, or follow system.",
          control: SegmentedControl(h, {
            ariaLabel: "Theme",
            options: [
              { value: "system", label: "System" },
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
            ],
            value: model.theme,
            onSelect: (value) => SettingsRowMsg.SelectedTheme({ value }),
          }),
        }),
        SettingRow(h, {
          title: "Offline queue alerts",
          description: "Warn before settling up when local expenses are unsynced.",
          control: SwitchField(h, {
            label: "Enabled",
            checked: model.autoSync,
            onToggle: (checked) => SettingsRowMsg.Toggled({ checked }),
          }),
        }),
        SettingRow(h, {
          title: "Export account data",
          description: "Download a JSON snapshot of your groups and balances.",
          control: Button(h, { variant: "secondary", size: "sm", children: "Export JSON" }),
        }),
      ],
    }),
});

export const SettingRows: Story = {
  render: () => mountComponentStory(SettingsRowsShowcase, {}),
};

export const HoverCards: Story = {
  render: () =>
    mountViewStory((h) =>
      storySection(
        h,
        "HoverCard (Hover or focus triggers to reveal pairwise popovers)",
        h.div.class("flex flex-col items-center gap-8 py-12").children(
          Card(h, {
            className: "w-[280px]",
            children: Stack(h, {
              gap: "md",
              children: [
                HoverCard(h, {
                  side: "right",
                  triggerClassName: "p-2 hover:bg-surface-subtle",
                  trigger: Text(h, {
                    weight: "semibold",
                    children: "Hover / focus → right popover",
                  }),
                  content: Stack(h, {
                    gap: "xs",
                    children: [
                      Text(h, {
                        variant: "small",
                        tone: "inverse",
                        weight: "bold",
                        children: "Nicholas Patel",
                      }),
                      Text(h, { variant: "small", tone: "inverse", children: "Owes you £21.46" }),
                    ],
                  }),
                }),
                HoverCard(h, {
                  side: "left",
                  triggerClassName: "p-2 hover:bg-surface-subtle",
                  trigger: Text(h, {
                    weight: "semibold",
                    children: "← Hover / focus left popover",
                  }),
                  content: Stack(h, {
                    gap: "xs",
                    children: [
                      Text(h, {
                        variant: "small",
                        tone: "inverse",
                        weight: "bold",
                        children: "Priya Shah",
                      }),
                      Text(h, { variant: "small", tone: "inverse", children: "Owes you £14.00" }),
                    ],
                  }),
                }),
              ],
            }),
          }),
        ),
      ),
    ),
};
