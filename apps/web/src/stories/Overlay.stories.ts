import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { Meta, StoryObj } from "@storybook/html-vite";
import { Schema } from "effect";
import { mountComponentStory } from "#/stories/effectStory.ts";
import {
  BottomSheet,
  Button,
  Card,
  ConfirmDialog,
  DialogFooter,
  Inline,
  ModalDialog,
  type ModalSize,
  Stack,
  Text,
  TextField,
} from "#/ui/index.ts";

const meta = {
  title: "UI/Overlay",
} satisfies Meta;

export default meta;
type Story = StoryObj;

const ModalMsg = UiSchema.TaggedEnum({
  Opened: { size: Schema.Literals(["sm", "md", "lg"]), dangerFooter: Schema.Boolean },
  Closed: {},
  ChangedNote: { value: Schema.String },
  Submitted: {},
});

const ModalShowcase = Html.component({
  name: "ModalShowcase",
  props: Schema.Struct({ initiallyOpen: Schema.Boolean }),
  model: Schema.Struct({
    open: Schema.Boolean,
    size: Schema.Literals(["sm", "md", "lg"]),
    dangerFooter: Schema.Boolean,
    note: Schema.String,
    status: Schema.String,
  }),
  message: ModalMsg,
}).make({
  init: ($) => ({
    open: $.props.initiallyOpen,
    size: "sm" as ModalSize,
    dangerFooter: false,
    note: "Dinner at Dishoom",
    status: "Ready",
  }),
  update: {
    Opened: ($, { size, dangerFooter }) => $.evolve({ open: true, size, dangerFooter }),
    Closed: ($) => $.evolve({ open: false, status: "Closed dialog" }),
    ChangedNote: ($, { value }) => $.evolve({ note: value }),
    Submitted: ($) => $.evolve({ open: false, status: `Submitted "${$.model.note}"` }),
  },
  view: (h, model) =>
    Card(h, {
      className: "max-w-[520px]",
      children: Stack(h, {
        gap: "md",
        children: [
          Inline(h, {
            wrap: true,
            gap: "sm",
            children: [
              Button(h, {
                variant: "primary",
                size: "sm",
                onPress: ModalMsg.Opened({ size: "sm", dangerFooter: false }),
                children: "Open sm modal",
              }),
              Button(h, {
                variant: "secondary",
                size: "sm",
                onPress: ModalMsg.Opened({ size: "md", dangerFooter: false }),
                children: "Open md modal",
              }),
              Button(h, {
                variant: "danger",
                size: "sm",
                onPress: ModalMsg.Opened({ size: "lg", dangerFooter: true }),
                children: "Open lg danger modal",
              }),
            ],
          }),
          Text(h, { variant: "small", tone: "secondary", children: `Status: ${model.status}` }),
          model.open &&
            ModalDialog(h, {
              open: model.open,
              size: model.size,
              title: `Add expense (${model.size})`,
              description: "Changes save locally right away and sync when online.",
              closeLabel: "Close",
              onClose: ModalMsg.Closed(),
              children: (dialog) =>
                Stack(h, {
                  gap: "md",
                  children: [
                    TextField(h, {
                      key: "modal-note",
                      label: "Description",
                      value: model.note,
                      initialFocusDialog: dialog,
                      onInput: (value) => ModalMsg.ChangedNote({ value }),
                    }),
                    DialogFooter(h, {
                      cancelLabel: "Cancel",
                      onCancel: ModalMsg.Closed(),
                      submitLabel: model.dangerFooter ? "Delete expense" : "Save expense",
                      submitVariant: model.dangerFooter ? "danger" : "primary",
                      submitDisabled: model.note.trim().length === 0,
                      onSubmitClick: ModalMsg.Submitted(),
                    }),
                  ],
                }),
            }),
        ],
      }),
    }),
});

export const ModalDialogInteractive: Story = {
  render: () => mountComponentStory(ModalShowcase, { initiallyOpen: false }),
};

export const ModalDialogOpen: Story = {
  render: () => mountComponentStory(ModalShowcase, { initiallyOpen: true }),
};

const ConfirmMsg = UiSchema.TaggedEnum({
  Opened: { variant: Schema.Literals(["primary", "danger"]) },
  Cancelled: {},
  Confirmed: {},
});

const ConfirmShowcase = Html.component({
  name: "ConfirmShowcase",
  props: Schema.Struct({ initiallyOpen: Schema.Boolean }),
  model: Schema.Struct({
    open: Schema.Boolean,
    variant: Schema.Literals(["primary", "danger"]),
    result: Schema.String,
  }),
  message: ConfirmMsg,
}).make({
  init: ($) => ({
    open: $.props.initiallyOpen,
    variant: "danger" as const,
    result: "Idle",
  }),
  update: {
    Opened: ($, { variant }) => $.evolve({ open: true, variant }),
    Cancelled: ($) => $.evolve({ open: false, result: "Cancelled" }),
    Confirmed: ($) => $.evolve({ open: false, result: `Confirmed (${$.model.variant})` }),
  },
  view: (h, model) =>
    Card(h, {
      className: "max-w-[440px]",
      children: Stack(h, {
        gap: "md",
        children: [
          Inline(h, {
            gap: "sm",
            children: [
              Button(h, {
                variant: "primary",
                size: "sm",
                onPress: ConfirmMsg.Opened({ variant: "primary" }),
                children: "Primary confirm",
              }),
              Button(h, {
                variant: "danger",
                size: "sm",
                onPress: ConfirmMsg.Opened({ variant: "danger" }),
                children: "Danger confirm",
              }),
            ],
          }),
          Text(h, {
            variant: "small",
            tone: "secondary",
            children: `Last action: ${model.result}`,
          }),
          model.open &&
            ConfirmDialog(h, {
              open: model.open,
              title: model.variant === "danger" ? "Delete expense?" : "Record settlement?",
              description:
                model.variant === "danger"
                  ? "This removes the expense from Twins for everyone in the group."
                  : "Mark £35.46 as settled between You and Nicholas.",
              cancelLabel: "Keep",
              confirmLabel: model.variant === "danger" ? "Delete" : "Confirm",
              confirmVariant: model.variant,
              onCancel: ConfirmMsg.Cancelled(),
              onConfirm: ConfirmMsg.Confirmed(),
            }),
        ],
      }),
    }),
});

export const ConfirmDialogInteractive: Story = {
  render: () => mountComponentStory(ConfirmShowcase, { initiallyOpen: false }),
};

export const ConfirmDialogOpen: Story = {
  render: () => mountComponentStory(ConfirmShowcase, { initiallyOpen: true }),
};

const SheetMsg = UiSchema.TaggedEnum({
  SetOpen: { open: Schema.Boolean },
});

const BottomSheetShowcase = Html.component({
  name: "BottomSheetShowcase",
  model: Schema.Struct({ open: Schema.Boolean }),
  message: SheetMsg,
}).make({
  init: () => ({ open: true }),
  update: {
    SetOpen: ($, { open }) => $.evolve({ open }),
  },
  view: (h, model) =>
    h.div.class("min-h-screen bg-surface-canvas p-4").children(
      Card(h, {
        children: Stack(h, {
          gap: "sm",
          children: [
            Text(h, { weight: "semibold", children: "Mobile BottomSheet" }),
            Text(h, {
              as: "p",
              variant: "small",
              tone: "secondary",
              children:
                "BottomSheet is shown below the lg breakpoint (lg:hidden). Switch to Mobile iOS or Android viewport if needed.",
            }),
            Button(h, {
              variant: "primary",
              size: "sm",
              onPress: SheetMsg.SetOpen({ open: true }),
              children: "Open bottom sheet",
            }),
          ],
        }),
      }),
      model.open &&
        BottomSheet(h, {
          children: Stack(h, {
            gap: "md",
            children: [
              Inline(h, {
                justify: "between",
                children: [
                  Text(h, { variant: "title", weight: "bold", children: "Group balances" }),
                  Button(h, {
                    variant: "link",
                    size: "sm",
                    onPress: SheetMsg.SetOpen({ open: false }),
                    children: "Close",
                  }),
                ],
              }),
              Text(h, {
                as: "p",
                variant: "small",
                tone: "secondary",
                children: "Nicholas owes you £21.46 · Priya owes you £14.00",
              }),
              Button(h, {
                variant: "secondary",
                fullWidth: true,
                touchTarget: "always",
                onPress: SheetMsg.SetOpen({ open: false }),
                children: "Done",
              }),
            ],
          }),
        }),
    ),
});

export const BottomSheetMobile: Story = {
  globals: { viewport: { value: "mobile", isRotated: false } },
  parameters: { layout: "fullscreen" },
  render: () => mountComponentStory(BottomSheetShowcase, {}),
};
