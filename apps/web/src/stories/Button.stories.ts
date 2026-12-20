import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { Meta, StoryObj } from "@storybook/html-vite";
import { Schema } from "effect";
import { mountComponentStory, mountViewStory, storySection } from "#/stories/effectStory.ts";
import {
  Button,
  type ButtonSize,
  type ButtonVariant,
  Card,
  IconButton,
  Inline,
  Stack,
  Text,
} from "#/ui/index.ts";

interface ButtonPlaygroundArgs {
  readonly label: string;
  readonly variant: ButtonVariant;
  readonly size: ButtonSize;
  readonly disabled: boolean;
  readonly focusableWhenDisabled: boolean;
  readonly fullWidth: boolean;
  readonly touchTarget: "none" | "responsive" | "always";
}

const meta = {
  title: "UI/Button",
  argTypes: {
    variant: {
      control: "select",
      options: ["primary", "secondary", "ghost", "link", "danger"],
    },
    size: {
      control: "select",
      options: ["sm", "md", "lg"],
    },
    touchTarget: {
      control: "select",
      options: ["none", "responsive", "always"],
    },
    disabled: { control: "boolean" },
    focusableWhenDisabled: { control: "boolean" },
    fullWidth: { control: "boolean" },
    label: { control: "text" },
  },
} satisfies Meta<ButtonPlaygroundArgs>;

export default meta;

const PlaygroundMsg = UiSchema.TaggedEnum({ Pressed: {} });

const resolveTouchTarget = (mode: "none" | "responsive" | "always"): boolean | "always" => {
  if (mode === "always") return "always";
  return mode === "responsive";
};

const ButtonPlayground = Html.component({
  name: "ButtonPlayground",
  props: Schema.Struct({
    label: Schema.String,
    variant: Schema.Literals(["primary", "secondary", "ghost", "link", "danger"]),
    size: Schema.Literals(["sm", "md", "lg"]),
    disabled: Schema.Boolean,
    focusableWhenDisabled: Schema.Boolean,
    fullWidth: Schema.Boolean,
    touchTarget: Schema.Literals(["none", "responsive", "always"]),
  }),
  model: Schema.Struct({ count: Schema.Number }),
  message: PlaygroundMsg,
}).make({
  init: () => ({ count: 0 }),
  update: {
    Pressed: ($) => $.evolve({ count: $.model.count + 1 }),
  },
  view: (h, model) =>
    Card(h, {
      children: Stack(h, {
        gap: "md",
        children: [
          Button(h, {
            variant: h.props.variant,
            size: h.props.size,
            disabled: h.props.disabled,
            focusableWhenDisabled: h.props.focusableWhenDisabled,
            fullWidth: h.props.fullWidth,
            touchTarget: resolveTouchTarget(h.props.touchTarget),
            onPress: PlaygroundMsg.Pressed(),
            children: h.props.label,
          }),
          Text(h, {
            variant: "small",
            tone: "secondary",
            tabular: true,
            children: `Pressed ${model.count} ${model.count === 1 ? "time" : "times"}`,
          }),
        ],
      }),
    }),
});

export const Playground: StoryObj<ButtonPlaygroundArgs> = {
  args: {
    label: "Settle up",
    variant: "primary",
    size: "md",
    disabled: false,
    focusableWhenDisabled: false,
    fullWidth: false,
    touchTarget: "none",
  },
  render: (args) => mountComponentStory(ButtonPlayground, args),
};

const VARIANTS: readonly ButtonVariant[] = ["primary", "secondary", "ghost", "link", "danger"];
const SIZES: readonly ButtonSize[] = ["sm", "md", "lg"];

export const AllVariantsAndStates: StoryObj = {
  render: () =>
    mountViewStory((h) =>
      Stack(h, {
        gap: "lg",
        children: [
          storySection(
            h,
            "Variants × Sizes",
            Card(h, {
              children: Stack(h, {
                gap: "md",
                children: VARIANTS.map((variant) =>
                  Inline(h, {
                    wrap: true,
                    gap: "sm-md",
                    children: [
                      Text(h, {
                        variant: "small",
                        tone: "secondary",
                        className: "w-20 shrink-0",
                        children: variant,
                      }),
                      ...SIZES.map((size) =>
                        Button(h, {
                          variant,
                          size,
                          children: `${variant} (${size})`,
                        }),
                      ),
                    ],
                  }),
                ),
              }),
            }),
          ),
          storySection(
            h,
            "Disabled, Focusable-When-Disabled & Mobile Touch Target",
            Card(h, {
              children: Stack(h, {
                gap: "md",
                children: [
                  Inline(h, {
                    wrap: true,
                    gap: "sm-md",
                    children: VARIANTS.map((variant) =>
                      Button(h, {
                        variant,
                        disabled: true,
                        children: `${variant} disabled`,
                      }),
                    ),
                  }),
                  Inline(h, {
                    wrap: true,
                    gap: "sm-md",
                    children: [
                      Button(h, {
                        variant: "danger",
                        disabled: true,
                        focusableWhenDisabled: true,
                        children: "Busy delete (aria-disabled)",
                      }),
                      Button(h, {
                        variant: "secondary",
                        touchTarget: "always",
                        children: "44px touch target",
                      }),
                    ],
                  }),
                  Button(h, {
                    variant: "primary",
                    fullWidth: true,
                    children: "Full width primary action",
                  }),
                ],
              }),
            }),
          ),
        ],
      }),
    ),
};

export const IconButtons: StoryObj = {
  render: () =>
    mountViewStory((h) =>
      storySection(
        h,
        "IconButton Variants, Sizes & Shapes",
        Card(h, {
          children: Stack(h, {
            gap: "md",
            children: (["primary", "secondary", "ghost"] as const).map((variant) =>
              Inline(h, {
                wrap: true,
                gap: "md",
                children: [
                  Text(h, {
                    variant: "small",
                    tone: "secondary",
                    className: "w-20 shrink-0",
                    children: variant,
                  }),
                  IconButton(h, { ariaLabel: `${variant} sm`, variant, size: "sm", children: "+" }),
                  IconButton(h, { ariaLabel: `${variant} md`, variant, size: "md", children: "+" }),
                  IconButton(h, { ariaLabel: `${variant} lg`, variant, size: "lg", children: "+" }),
                  IconButton(h, {
                    ariaLabel: `${variant} square`,
                    variant,
                    rounded: "md",
                    children: "×",
                  }),
                  IconButton(h, {
                    ariaLabel: `${variant} disabled`,
                    variant,
                    disabled: true,
                    children: "+",
                  }),
                ],
              }),
            ),
          }),
        }),
        "Minimum 44×44px accessible hit target by default (touchTarget !== false).",
      ),
    ),
};
