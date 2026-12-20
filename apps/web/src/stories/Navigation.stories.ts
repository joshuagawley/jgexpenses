import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { Meta, StoryObj } from "@storybook/html-vite";
import { Schema } from "effect";
import { GroupsIcon, InboxTrayIcon, ListIcon, SettingsIcon } from "#/design/Icons.ts";
import { mountComponentStory } from "#/stories/effectStory.ts";
import { Badge, Card, NavList, SegmentedControl, Stack, TabBar, Text } from "#/ui/index.ts";

const meta = {
  title: "UI/Navigation",
} satisfies Meta;

export default meta;
type Story = StoryObj;

const NavMsg = UiSchema.TaggedEnum({
  PickedRoute: { key: Schema.Literals(["all", "inbox", "twins", "long", "settings"]) },
});

const DesktopNavShowcase = Html.component({
  name: "DesktopNavShowcase",
  model: Schema.Struct({
    activeKey: Schema.Literals(["all", "inbox", "twins", "long", "settings"]),
  }),
  message: NavMsg,
}).make({
  init: () => ({ activeKey: "twins" as const }),
  update: {
    PickedRoute: ($, { key }) => $.evolve({ activeKey: key }),
  },
  view: (h, model) =>
    Stack(h, {
      gap: "md",
      className: "max-w-[420px]",
      children: [
        SegmentedControl(h, {
          ariaLabel: "Active item",
          options: [
            { value: "all", label: "All" },
            { value: "inbox", label: "Inbox" },
            { value: "twins", label: "Twins" },
            { value: "long", label: "Long" },
            { value: "settings", label: "Settings" },
          ],
          value: model.activeKey,
          onSelect: (key) => NavMsg.PickedRoute({ key }),
        }),
        Card(h, {
          className: "max-w-[260px]",
          children: NavList(h, {
            key: "story-primary-nav",
            ariaLabel: "Main views",
            items: [
              {
                key: "all",
                href: "#all",
                label: "All expenses",
                active: model.activeKey === "all",
                leading: ListIcon(h, 16),
              },
              {
                key: "inbox",
                href: "#inbox",
                label: "Bank inbox",
                active: model.activeKey === "inbox",
                leading: InboxTrayIcon(h, 16, "text-bank-private-accent"),
                badge: Badge(h, { tone: "info", tabular: true, children: "3" }),
              },
              {
                key: "twins",
                href: "#twins",
                label: "Twins",
                active: model.activeKey === "twins",
                leading: h.span
                  .class("grid h-4 w-4 shrink-0 place-items-center")
                  .children(
                    h.span.class(
                      "h-2 w-2 rounded-full",
                      model.activeKey === "twins" ? "bg-action-primary" : "bg-surface-border",
                    ),
                  ),
              },
              {
                key: "long",
                href: "#long",
                label: "Summer Alps Roadtrip & Shared Chalet Group",
                active: model.activeKey === "long",
                leading: h.span
                  .class("grid h-4 w-4 shrink-0 place-items-center")
                  .children(
                    h.span.class(
                      "h-2 w-2 rounded-full",
                      model.activeKey === "long" ? "bg-action-primary" : "bg-surface-border",
                    ),
                  ),
              },
              {
                key: "settings",
                href: "#settings",
                label: "Settings",
                active: model.activeKey === "settings",
                leading: SettingsIcon(h, 16),
              },
            ],
          }),
        }),
      ],
    }),
});

export const DesktopNavList: Story = {
  render: () => mountComponentStory(DesktopNavShowcase, {}, { preventAnchorNavigation: true }),
};

const TabMsg = UiSchema.TaggedEnum({
  PickedTab: { tab: Schema.Literals(["groups", "all", "inbox", "settings"]) },
});

const TabShowcase = Html.component({
  name: "TabBarShowcase",
  model: Schema.Struct({ tab: Schema.Literals(["groups", "all", "inbox", "settings"]) }),
  message: TabMsg,
}).make({
  init: () => ({ tab: "groups" as const }),
  update: {
    PickedTab: ($, { tab }) => $.evolve({ tab }),
  },
  view: (h, model) =>
    h.div.class("min-h-screen bg-surface-canvas p-4 pb-24").children(
      Card(h, {
        children: Stack(h, {
          gap: "sm",
          children: [
            Text(h, { weight: "semibold", children: "Mobile TabBar" }),
            Text(h, {
              as: "p",
              variant: "small",
              tone: "secondary",
              children:
                "TabBar is fixed at the bottom below the lg breakpoint (lg:hidden). Use the toggle below to preview each active tab state.",
            }),
            SegmentedControl(h, {
              ariaLabel: "Active tab",
              options: [
                { value: "groups", label: "Groups" },
                { value: "all", label: "All" },
                { value: "inbox", label: "Inbox" },
                { value: "settings", label: "Settings" },
              ],
              value: model.tab,
              onSelect: (tab) => TabMsg.PickedTab({ tab }),
            }),
          ],
        }),
      }),
      TabBar(h, {
        key: "story-mobile-tabs",
        ariaLabel: "Mobile navigation",
        items: [
          {
            href: "#groups",
            label: "Groups",
            active: model.tab === "groups",
            icon: GroupsIcon(h, 18),
          },
          {
            href: "#all",
            label: "All expenses",
            active: model.tab === "all",
            icon: ListIcon(h, 18),
          },
          {
            href: "#inbox",
            label: "Bank inbox",
            active: model.tab === "inbox",
            icon: InboxTrayIcon(h, 18),
            badge: Badge(h, {
              tone: "info",
              size: "xs",
              tabular: true,
              className: "absolute top-1.5 right-4",
              children: "3",
            }),
          },
          {
            href: "#settings",
            label: "Settings",
            active: model.tab === "settings",
            icon: SettingsIcon(h, 18),
          },
        ],
      }),
    ),
});

export const MobileTabBarPrimitive: Story = {
  globals: { viewport: { value: "mobile", isRotated: false } },
  parameters: { layout: "fullscreen" },
  render: () => mountComponentStory(TabShowcase, {}, { preventAnchorNavigation: true }),
};
