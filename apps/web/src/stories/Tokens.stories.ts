import type { Html } from "@effect/ui/html";
import type { Meta, StoryObj } from "@storybook/html-vite";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  GroupsIcon,
  InboxTrayIcon,
  ListIcon,
  SettingsIcon,
} from "#/design/Icons.ts";
import { mountViewStory, storyGrid, storySection } from "#/stories/effectStory.ts";
import { Card, Heading, Inline, Stack, Text, type TextTone } from "#/ui/index.ts";

const meta = {
  title: "Foundation/Design Tokens",
} satisfies Meta;

export default meta;
type Story = StoryObj;

interface TokenSwatch {
  readonly token: string;
  readonly bgClass: string;
  readonly note?: string;
}

const SURFACE_SWATCHES: readonly TokenSwatch[] = [
  { token: "surface.canvas", bgClass: "bg-surface-canvas border border-surface-border" },
  { token: "surface.card", bgClass: "bg-surface-card border border-surface-border" },
  { token: "surface.subtle", bgClass: "bg-surface-subtle border border-surface-border" },
  { token: "surface.input", bgClass: "bg-surface-input border border-surface-input-border" },
  { token: "surface.border", bgClass: "bg-surface-border" },
  { token: "surface.hairline", bgClass: "bg-surface-hairline border border-surface-border" },
  { token: "surface.popover", bgClass: "bg-surface-popover" },
];

const ACTION_AND_MONEY_SWATCHES: readonly TokenSwatch[] = [
  { token: "action.primary", bgClass: "bg-action-primary" },
  { token: "action.primary-hover", bgClass: "bg-action-primary-hover" },
  {
    token: "action.secondary-bg",
    bgClass: "bg-action-secondary-bg border border-action-secondary-border",
  },
  { token: "money.credit", bgClass: "bg-money-credit" },
  { token: "money.debt", bgClass: "bg-money-debt" },
  { token: "money.neutral", bgClass: "bg-money-neutral" },
  { token: "focus.ring", bgClass: "bg-focus-ring" },
];

const STATUS_SWATCHES: readonly TokenSwatch[] = [
  { token: "sync.synced", bgClass: "bg-sync-synced-bg border border-sync-synced-border" },
  { token: "sync.pending", bgClass: "bg-sync-pending-bg border border-sync-pending-border" },
  { token: "sync.error", bgClass: "bg-sync-error-bg border border-sync-error-border" },
  { token: "bank.private", bgClass: "bg-bank-private-bg border border-bank-private-border" },
];

const renderSwatchCard = (h: Html.H<never>, item: TokenSwatch) =>
  Card(h, {
    padding: "sm",
    children: Inline(h, {
      gap: "sm-md",
      children: [
        h.span.class("h-10 w-10 shrink-0 rounded-md", item.bgClass),
        h.div
          .class("min-w-0")
          .children(
            Text(h, { as: "div", variant: "small", weight: "semibold", children: item.token }),
            item.note !== undefined &&
              Text(h, { as: "div", variant: "small", tone: "secondary", children: item.note }),
          ),
      ],
    }),
  });

export const Colors: Story = {
  render: () =>
    mountViewStory((h) =>
      Stack(h, {
        gap: "lg",
        children: [
          storySection(
            h,
            "Surfaces",
            storyGrid(
              h,
              SURFACE_SWATCHES.map((s) => renderSwatchCard(h, s)),
            ),
            "Toggle Light (Ledger Paper) and Dark (Midnight Ledger) in the toolbar.",
          ),
          storySection(
            h,
            "Actions, Money & Focus",
            storyGrid(
              h,
              ACTION_AND_MONEY_SWATCHES.map((s) => renderSwatchCard(h, s)),
            ),
          ),
          storySection(
            h,
            "Sync & Bank Status",
            storyGrid(
              h,
              STATUS_SWATCHES.map((s) => renderSwatchCard(h, s)),
            ),
          ),
        ],
      }),
    ),
};

const TEXT_TONES: readonly TextTone[] = [
  "primary",
  "secondary",
  "tertiary",
  "link",
  "credit",
  "debt",
  "warning",
  "error",
  "info",
  "inverse",
];

export const Typography: Story = {
  render: () =>
    mountViewStory((h) =>
      Stack(h, {
        gap: "lg",
        children: [
          storySection(
            h,
            "Type Scale (Geist Variable)",
            Card(h, {
              children: Stack(h, {
                gap: "sm-md",
                children: [
                  Text(h, {
                    as: "div",
                    variant: "display",
                    weight: "bold",
                    tabular: true,
                    children: "Display · £1,234.56",
                  }),
                  Text(h, {
                    as: "div",
                    variant: "title",
                    weight: "bold",
                    children: "Title · Bank inbox & Group balances",
                  }),
                  Text(h, {
                    as: "div",
                    variant: "body",
                    weight: "semibold",
                    children: "Body Semibold · Dishoom King's Cross",
                  }),
                  Text(h, {
                    as: "div",
                    variant: "body",
                    weight: "medium",
                    children: "Body Medium · Settle up",
                  }),
                  Text(h, {
                    as: "div",
                    variant: "body",
                    weight: "normal",
                    children: "Body Regular · Sidebar item & day numeral",
                  }),
                  Text(h, {
                    as: "div",
                    variant: "small",
                    tone: "secondary",
                    tabular: true,
                    children: "Small · Nicholas paid £38.96 · 14 Dec 2026",
                  }),
                ],
              }),
            }),
          ),
          storySection(
            h,
            "Headings (Levels 1–4)",
            Card(h, {
              children: Stack(h, {
                gap: "sm",
                children: [
                  Heading(h, { level: 1, children: "Heading level 1 (default title)" }),
                  Heading(h, { level: 2, children: "Heading level 2 (default body semibold)" }),
                  Heading(h, { level: 3, children: "Heading level 3 (bold)" }),
                  Heading(h, { level: 4, children: "Heading level 4 (bold)" }),
                ],
              }),
            }),
          ),
          storySection(
            h,
            "Text Tones & Helpers",
            Card(h, {
              children: Stack(h, {
                gap: "sm",
                children: [
                  Inline(h, {
                    wrap: true,
                    gap: "sm-md",
                    children: TEXT_TONES.map((tone) =>
                      h.span
                        .class(
                          "rounded-sm px-2 py-1",
                          tone === "inverse" ? "bg-surface-popover" : "bg-surface-subtle",
                        )
                        .children(Text(h, { tone, weight: "medium", children: tone })),
                    ),
                  }),
                  h.div
                    .class("max-w-[220px] rounded-sm border border-surface-border px-2 py-1")
                    .children(
                      Text(h, {
                        as: "div",
                        truncate: true,
                        children: "Truncated long expense description that overflows the container",
                      }),
                    ),
                ],
              }),
            }),
          ),
        ],
      }),
    ),
};

const SPACING_SCALE = [
  { name: "xs (4px)", widthClass: "w-[4px]" },
  { name: "sm (8px)", widthClass: "w-[8px]" },
  { name: "sm-md (12px)", widthClass: "w-[12px]" },
  { name: "md (16px)", widthClass: "w-[16px]" },
  { name: "lg (24px)", widthClass: "w-[24px]" },
  { name: "xl (32px)", widthClass: "w-[32px]" },
  { name: "xxl (48px)", widthClass: "w-[48px]" },
] as const;

const RADII_SCALE = [
  { name: "sm (6px)", radiusClass: "rounded-sm" },
  { name: "md (8px)", radiusClass: "rounded-md" },
  { name: "lg (12px)", radiusClass: "rounded-lg" },
  { name: "pill (9999px)", radiusClass: "rounded-pill" },
] as const;

export const SpacingAndRadii: Story = {
  render: () =>
    mountViewStory((h) =>
      Stack(h, {
        gap: "lg",
        children: [
          storySection(
            h,
            "Spacing Scale",
            Card(h, {
              children: Stack(h, {
                gap: "sm",
                children: SPACING_SCALE.map((s) =>
                  Inline(h, {
                    gap: "md",
                    children: [
                      Text(h, {
                        variant: "small",
                        tone: "secondary",
                        className: "w-28 shrink-0",
                        children: s.name,
                      }),
                      h.span.class("h-3 rounded-sm bg-action-primary", s.widthClass),
                    ],
                  }),
                ),
              }),
            }),
          ),
          storySection(
            h,
            "Border Radii",
            storyGrid(
              h,
              RADII_SCALE.map((r) =>
                Card(h, {
                  padding: "sm",
                  children: Inline(h, {
                    gap: "sm-md",
                    children: [
                      h.span.class(
                        "h-10 w-16 shrink-0 border border-action-primary bg-surface-subtle",
                        r.radiusClass,
                      ),
                      Text(h, { variant: "small", weight: "semibold", children: r.name }),
                    ],
                  }),
                }),
              ),
              "grid-cols-2 sm:grid-cols-4",
            ),
          ),
        ],
      }),
    ),
};

export const Icons: Story = {
  render: () =>
    mountViewStory((h) =>
      storySection(
        h,
        "Shared Navigation & Chrome Icons",
        storyGrid(
          h,
          [
            { name: "ListIcon", render: (sz: number) => ListIcon(h, sz) },
            {
              name: "InboxTrayIcon",
              render: (sz: number) => InboxTrayIcon(h, sz, "text-bank-private-accent"),
            },
            { name: "GroupsIcon", render: (sz: number) => GroupsIcon(h, sz) },
            { name: "SettingsIcon", render: (sz: number) => SettingsIcon(h, sz) },
            { name: "ChevronLeftIcon", render: (sz: number) => ChevronLeftIcon(h, sz) },
            { name: "ChevronRightIcon", render: (sz: number) => ChevronRightIcon(h, sz) },
          ].map((icon) =>
            Card(h, {
              padding: "sm",
              children: Stack(h, {
                gap: "sm",
                children: [
                  Text(h, { variant: "small", weight: "semibold", children: icon.name }),
                  Inline(h, {
                    gap: "md",
                    children: [icon.render(16), icon.render(20), icon.render(24)],
                  }),
                ],
              }),
            }),
          ),
        ),
      ),
    ),
};
