import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { ToastProvider } from "@effect/ui-kit";
import type { Meta, StoryObj } from "@storybook/html-vite";
import { Schema } from "effect";
import { mountComponentStory, mountViewStory, storySection } from "#/stories/effectStory.ts";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Inline,
  Stack,
  StatusDot,
  Text,
  ToastViewport,
  type Tone,
} from "#/ui/index.ts";

const meta = {
  title: "UI/Feedback",
} satisfies Meta;

export default meta;
type Story = StoryObj;

const TONES: readonly Tone[] = ["neutral", "primary", "success", "warning", "danger", "info"];

export const Badges: Story = {
  render: () =>
    mountViewStory((h) =>
      Card(h, {
        className: "max-w-[560px]",
        children: Stack(h, {
          gap: "md",
          children: (["xs", "sm", "md"] as const).map((size) =>
            Inline(h, {
              wrap: true,
              gap: "sm",
              children: [
                Text(h, {
                  variant: "small",
                  tone: "secondary",
                  className: "w-10 shrink-0",
                  children: size,
                }),
                ...TONES.map((tone) => Badge(h, { tone, size, children: tone })),
                Badge(h, { tone: "info", size, tabular: true, children: "12" }),
              ],
            }),
          ),
        }),
      }),
    ),
};

export const StatusDots: Story = {
  render: () =>
    mountViewStory((h) =>
      Card(h, {
        className: "max-w-[440px]",
        children: Stack(h, {
          gap: "sm",
          children: [
            ...TONES.map((tone) => StatusDot(h, { tone, label: `${tone} status indicator` })),
            h.div.class("max-w-[200px] rounded-sm border border-surface-border px-2 py-1").children(
              StatusDot(h, {
                tone: "warning",
                truncate: true,
                label: "Includes 4 unsynced offline expenses awaiting network",
              }),
            ),
          ],
        }),
      }),
    ),
};

export const Alerts: Story = {
  render: () =>
    mountViewStory((h) =>
      Stack(h, {
        gap: "sm-md",
        className: "max-w-[520px]",
        children: [
          ...TONES.map((tone) =>
            Alert(h, {
              tone,
              message: `${tone} alert message`,
            }),
          ),
          Alert(h, {
            tone: "warning",
            role: "status",
            children: Text(h, {
              variant: "small",
              children: 'Rich children alert (role="status") with custom content.',
            }),
          }),
        ],
      }),
    ),
};

export const EmptyStates: Story = {
  render: () =>
    mountViewStory((h) =>
      Stack(h, {
        gap: "lg",
        className: "max-w-[520px]",
        children: [
          storySection(
            h,
            "Default with title & action",
            Card(h, {
              padding: "none",
              children: EmptyState(h, {
                title: "No shared expenses yet",
                message: "Add an expense offline or online to start tracking balances.",
                action: Button(h, { variant: "primary", size: "sm", children: "+ Add expense" }),
              }),
            }),
          ),
          storySection(
            h,
            "Compact without title",
            Card(h, {
              padding: "none",
              children: EmptyState(h, {
                compact: true,
                message: "Create a group or open an invite link to start sharing expenses.",
              }),
            }),
          ),
        ],
      }),
    ),
};

const ToastTriggerMsg = UiSchema.TaggedEnum({
  Trigger: {
    toastType: Schema.Literals(["success", "warning", "info", "danger"]),
    title: Schema.String,
    description: Schema.String,
  },
});

const ToastTriggerPanel = Html.component({
  name: "ToastTriggerPanel",
  model: Schema.Struct({ seq: Schema.Number }),
  message: ToastTriggerMsg,
}).make({
  init: () => ({ seq: 0 }),
  update: {
    Trigger: ($, { toastType, title, description }) => {
      const next = $.model.seq + 1;
      return $.evolve({ seq: next }).send(ToastProvider, {
        _tag: "RequestedAdd",
        toast: {
          id: `story-toast-${next}`,
          title,
          description,
          type: toastType,
        },
      });
    },
  },
  view: (h) =>
    Card(h, {
      className: "max-w-[520px]",
      children: Stack(h, {
        gap: "sm-md",
        children: [
          Text(h, {
            as: "p",
            variant: "small",
            tone: "secondary",
            children: "Click any button to trigger a live ToastProvider notification.",
          }),
          Inline(h, {
            wrap: true,
            gap: "sm",
            children: [
              Button(h, {
                variant: "primary",
                size: "sm",
                onPress: ToastTriggerMsg.Trigger({
                  toastType: "success",
                  title: "Expense saved",
                  description: "Synced across all group members.",
                }),
                children: "Success toast",
              }),
              Button(h, {
                variant: "secondary",
                size: "sm",
                onPress: ToastTriggerMsg.Trigger({
                  toastType: "warning",
                  title: "Saved offline",
                  description: "Queued for sync when reconnected.",
                }),
                children: "Warning toast",
              }),
              Button(h, {
                variant: "secondary",
                size: "sm",
                onPress: ToastTriggerMsg.Trigger({
                  toastType: "info",
                  title: "Bank statement imported",
                  description: "3 new private transactions in Bank inbox.",
                }),
                children: "Info toast",
              }),
              Button(h, {
                variant: "danger",
                size: "sm",
                onPress: ToastTriggerMsg.Trigger({
                  toastType: "danger",
                  title: "Sync failed",
                  description: "Server returned 503 Service Unavailable.",
                }),
                children: "Danger toast",
              }),
            ],
          }),
        ],
      }),
    }),
});

const ToastHost = Html.component({
  name: "ToastStoryHost",
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    ToastProvider(h, {
      props: { timeout: 5000 },
      view: (provider) => h.div.children(ToastTriggerPanel(h, {}), ToastViewport(h, { provider })),
    }),
});

export const Toasts: Story = {
  render: () => mountComponentStory(ToastHost, {}),
};
