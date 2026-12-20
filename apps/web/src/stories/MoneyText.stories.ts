import { Html } from "@effect/ui/html";
import type { Meta, StoryObj } from "@storybook/html-vite";
import { Schema } from "effect";
import { MoneyText, type MoneyTone } from "#/design/MoneyText.ts";
import { mountComponentStory, mountViewStory, storySection } from "#/stories/effectStory.ts";
import { Card, KeyValueRow, Stack, Text } from "#/ui/index.ts";

interface MoneyPlaygroundArgs {
  readonly amountMinor: number;
  readonly currency: string;
  readonly baseAmountMinor: number | undefined;
  readonly baseCurrency: string | undefined;
  readonly tone: MoneyTone;
}

const meta = {
  title: "Design System/MoneyText",
  argTypes: {
    amountMinor: { control: "number" },
    currency: { control: "select", options: ["GBP", "EUR", "USD", "JPY", "HUF"] },
    baseAmountMinor: { control: "number" },
    baseCurrency: { control: "select", options: [undefined, "GBP", "EUR", "USD"] },
    tone: { control: "select", options: ["credit", "debt", "neutral", "muted"] },
  },
} satisfies Meta<MoneyPlaygroundArgs>;

export default meta;

const MoneyPlayground = Html.component({
  name: "MoneyPlayground",
  props: Schema.Struct({
    amountMinor: Schema.Number,
    currency: Schema.String,
    baseAmountMinor: Schema.optional(Schema.Number),
    baseCurrency: Schema.optional(Schema.String),
    tone: Schema.Literals(["credit", "debt", "neutral", "muted"]),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    Card(h, {
      className: "max-w-[360px]",
      children: MoneyText(h, {
        amountMinor: h.props.amountMinor,
        currency: h.props.currency,
        baseAmountMinor: h.props.baseAmountMinor,
        baseCurrency: h.props.baseCurrency,
        tone: h.props.tone,
        className: "text-title font-bold",
      }),
    }),
});

export const Playground: StoryObj<MoneyPlaygroundArgs> = {
  args: {
    amountMinor: 1000,
    currency: "EUR",
    baseAmountMinor: 855,
    baseCurrency: "GBP",
    tone: "debt",
  },
  render: (args) => mountComponentStory(MoneyPlayground, args),
};

export const AllTonesAndCurrencies: StoryObj = {
  render: () =>
    mountViewStory((h) =>
      Stack(h, {
        gap: "lg",
        className: "max-w-[460px]",
        children: [
          storySection(
            h,
            "Semantic Tones",
            Card(h, {
              children: Stack(h, {
                gap: "sm",
                children: [
                  KeyValueRow(h, {
                    label: "credit (You lent / owed)",
                    value: MoneyText(h, { amountMinor: 3546, currency: "GBP", tone: "credit" }),
                  }),
                  KeyValueRow(h, {
                    label: "debt (You borrowed / owe)",
                    value: MoneyText(h, { amountMinor: 1850, currency: "GBP", tone: "debt" }),
                  }),
                  KeyValueRow(h, {
                    label: "neutral (Primary figure)",
                    value: MoneyText(h, { amountMinor: 5345, currency: "GBP", tone: "neutral" }),
                  }),
                  KeyValueRow(h, {
                    label: "muted (Settled repayment)",
                    value: MoneyText(h, { amountMinor: 2500, currency: "GBP", tone: "muted" }),
                  }),
                ],
              }),
            }),
          ),
          storySection(
            h,
            "Tabular Alignment, Minor Units & Inline FX",
            Card(h, {
              children: Stack(h, {
                gap: "sm",
                children: [
                  KeyValueRow(h, {
                    label: "GBP (2 decimals)",
                    value: MoneyText(h, { amountMinor: 3546, currency: "GBP", tone: "neutral" }),
                  }),
                  KeyValueRow(h, {
                    label: "USD (2 decimals)",
                    value: MoneyText(h, { amountMinor: 129900, currency: "USD", tone: "neutral" }),
                  }),
                  KeyValueRow(h, {
                    label: "JPY (0 decimals)",
                    value: MoneyText(h, { amountMinor: 2450, currency: "JPY", tone: "neutral" }),
                  }),
                  KeyValueRow(h, {
                    label: "HUF (Rust core minor exponent)",
                    value: MoneyText(h, { amountMinor: 150000, currency: "HUF", tone: "neutral" }),
                  }),
                  KeyValueRow(h, {
                    label: "Foreign FX inline",
                    value: MoneyText(h, {
                      amountMinor: 1000,
                      currency: "EUR",
                      baseAmountMinor: 855,
                      baseCurrency: "GBP",
                      tone: "credit",
                    }),
                  }),
                  Text(h, {
                    as: "p",
                    variant: "small",
                    tone: "secondary",
                    children: "All figures render with Geist tabular lining numerals.",
                  }),
                ],
              }),
            }),
          ),
        ],
      }),
    ),
};
