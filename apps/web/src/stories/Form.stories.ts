import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { Meta, StoryObj } from "@storybook/html-vite";
import { Redacted, Schema } from "effect";
import { mountComponentStory, storySection } from "#/stories/effectStory.ts";
import {
  Button,
  Card,
  CheckboxField,
  CopyableInput,
  FormSurface,
  NativeSelect,
  NumberInputField,
  OtpInputField,
  SegmentedControl,
  SelectField,
  Stack,
  SwitchField,
  Text,
  TextField,
} from "#/ui/index.ts";

const meta = {
  title: "UI/Form Controls",
} satisfies Meta;

export default meta;
type Story = StoryObj;

const TextMsg = UiSchema.TaggedEnum({
  ChangedEmpty: { value: Schema.String },
  ChangedFilled: { value: Schema.String },
  ChangedError: { value: Schema.String },
  ChangedTrailing: { value: Schema.String },
  ClickedTrailing: {},
});

const TextFieldsShowcase = Html.component({
  name: "TextFieldsShowcase",
  model: Schema.Struct({
    emptyVal: Schema.String,
    filledVal: Schema.String,
    errorVal: Schema.String,
    trailingVal: Schema.String,
    trailingClicks: Schema.Number,
  }),
  message: TextMsg,
}).make({
  init: () => ({
    emptyVal: "",
    filledVal: "Dishoom King's Cross",
    errorVal: "x",
    trailingVal: "£42.00",
    trailingClicks: 0,
  }),
  update: {
    ChangedEmpty: ($, { value }) => $.evolve({ emptyVal: value }),
    ChangedFilled: ($, { value }) => $.evolve({ filledVal: value }),
    ChangedError: ($, { value }) => $.evolve({ errorVal: value }),
    ChangedTrailing: ($, { value }) => $.evolve({ trailingVal: value }),
    ClickedTrailing: ($) => $.evolve({ trailingClicks: $.model.trailingClicks + 1 }),
  },
  view: (h, model) =>
    Card(h, {
      className: "max-w-[460px]",
      children: Stack(h, {
        gap: "md",
        children: [
          TextField(h, {
            key: "tf-empty",
            label: "Empty with placeholder & description",
            value: model.emptyVal,
            placeholder: "e.g. Friday dinner",
            description: "Shown to all members of Twins.",
            onInput: (value) => TextMsg.ChangedEmpty({ value }),
          }),
          TextField(h, {
            key: "tf-filled",
            label: "Filled",
            value: model.filledVal,
            onInput: (value) => TextMsg.ChangedFilled({ value }),
          }),
          TextField(h, {
            key: "tf-error",
            label: "Invalid / Error state",
            value: model.errorVal,
            error: "Title must be at least 2 characters.",
            onInput: (value) => TextMsg.ChangedError({ value }),
          }),
          TextField(h, {
            key: "tf-readonly",
            label: "Read-only",
            value: "Twins · GBP base",
            readOnly: true,
          }),
          TextField(h, {
            key: "tf-disabled",
            label: "Disabled",
            value: "Locked while syncing",
            disabled: true,
          }),
          TextField(h, {
            key: "tf-trailing",
            label: "Tabular with trailing action",
            value: model.trailingVal,
            tabular: true,
            onInput: (value) => TextMsg.ChangedTrailing({ value }),
            trailing: Button(h, {
              variant: "secondary",
              size: "sm",
              onPress: TextMsg.ClickedTrailing(),
              children: `Split (${model.trailingClicks})`,
            }),
          }),
        ],
      }),
    }),
});

export const TextFieldStates: Story = {
  render: () => mountComponentStory(TextFieldsShowcase, {}),
};

const NumMsg = UiSchema.TaggedEnum({
  ChangedEmpty: { value: Schema.NullOr(Schema.Number) },
  ChangedGbp: { value: Schema.NullOr(Schema.Number) },
  ChangedJpy: { value: Schema.NullOr(Schema.Number) },
  ChangedInvalid: { value: Schema.NullOr(Schema.Number) },
});

const NumberFieldsShowcase = Html.component({
  name: "NumberFieldsShowcase",
  model: Schema.Struct({
    emptyVal: Schema.NullOr(Schema.Number),
    gbpVal: Schema.NullOr(Schema.Number),
    jpyVal: Schema.NullOr(Schema.Number),
    invalidVal: Schema.NullOr(Schema.Number),
  }),
  message: NumMsg,
}).make({
  init: () => ({
    emptyVal: null,
    gbpVal: 35.46,
    jpyVal: 2450,
    invalidVal: -5,
  }),
  update: {
    ChangedEmpty: ($, { value }) => $.evolve({ emptyVal: value }),
    ChangedGbp: ($, { value }) => $.evolve({ gbpVal: value }),
    ChangedJpy: ($, { value }) => $.evolve({ jpyVal: value }),
    ChangedInvalid: ($, { value }) => $.evolve({ invalidVal: value }),
  },
  view: (h, model) =>
    Card(h, {
      className: "max-w-[420px]",
      children: Stack(h, {
        gap: "md",
        children: [
          NumberInputField(h, {
            key: "num-empty",
            label: "Empty amount (GBP)",
            name: "num-empty",
            value: model.emptyVal,
            placeholder: "0.00",
            min: 0,
            step: 0.01,
            onChange: (value) => NumMsg.ChangedEmpty({ value }),
          }),
          NumberInputField(h, {
            key: "num-gbp",
            label: "2-decimal currency (GBP)",
            name: "num-gbp",
            value: model.gbpVal,
            min: 0,
            step: 0.01,
            format: { minimumFractionDigits: 2, maximumFractionDigits: 2 },
            onChange: (value) => NumMsg.ChangedGbp({ value }),
          }),
          NumberInputField(h, {
            key: "num-jpy",
            label: "0-decimal currency (JPY)",
            name: "num-jpy",
            value: model.jpyVal,
            min: 0,
            step: 1,
            format: { maximumFractionDigits: 0 },
            onChange: (value) => NumMsg.ChangedJpy({ value }),
          }),
          NumberInputField(h, {
            key: "num-err",
            label: "Error state",
            name: "num-err",
            value: model.invalidVal,
            error: "Amount must be greater than zero.",
            onChange: (value) => NumMsg.ChangedInvalid({ value }),
          }),
          NumberInputField(h, {
            key: "num-disabled",
            label: "Disabled",
            name: "num-disabled",
            value: 12.5,
            disabled: true,
            onChange: (value) => NumMsg.ChangedEmpty({ value }),
          }),
        ],
      }),
    }),
});

export const NumberInputFieldStates: Story = {
  render: () => mountComponentStory(NumberFieldsShowcase, {}),
};

const SelectMsg = UiSchema.TaggedEnum({
  OpenedSelect: {},
  ClosedSelect: {},
  PickedSelect: { value: Schema.String },
  PickedNative: { value: Schema.String },
});

const SelectShowcase = Html.component({
  name: "SelectShowcase",
  model: Schema.Struct({
    open: Schema.Boolean,
    currency: Schema.String,
    nativePayer: Schema.String,
  }),
  message: SelectMsg,
}).make({
  init: () => ({ open: false, currency: "GBP", nativePayer: "u-you" }),
  update: {
    OpenedSelect: ($) => $.evolve({ open: true }),
    ClosedSelect: ($) => $.evolve({ open: false }),
    PickedSelect: ($, { value }) => $.evolve({ currency: value, open: false }),
    PickedNative: ($, { value }) => $.evolve({ nativePayer: value }),
  },
  view: (h, model) =>
    Card(h, {
      className: "max-w-[380px]",
      children: Stack(h, {
        gap: "md",
        children: [
          SelectField(h, {
            key: "sel-currency",
            label: "SelectField (Headless popup)",
            name: "currency",
            open: model.open,
            value: model.currency,
            items: [
              { value: "GBP", label: "GBP (£)" },
              { value: "EUR", label: "EUR (€)" },
              { value: "USD", label: "USD ($)" },
              { value: "JPY", label: "JPY (¥)" },
            ],
            onRequestedOpen: SelectMsg.OpenedSelect(),
            onRequestedClose: SelectMsg.ClosedSelect(),
            onPicked: (value) => SelectMsg.PickedSelect({ value }),
          }),
          SelectField(h, {
            key: "sel-disabled",
            label: "SelectField (Disabled)",
            name: "currency-disabled",
            open: false,
            value: "GBP",
            disabled: true,
            items: [{ value: "GBP", label: "GBP (£)" }],
            onRequestedOpen: SelectMsg.OpenedSelect(),
            onRequestedClose: SelectMsg.ClosedSelect(),
            onPicked: (value) => SelectMsg.PickedSelect({ value }),
          }),
          h.div.class("space-y-1").children(
            Text(h, {
              as: "div",
              variant: "small",
              weight: "semibold",
              tone: "secondary",
              children: "NativeSelect (Default & Disabled)",
            }),
            Stack(h, {
              gap: "sm",
              children: [
                NativeSelect(h, {
                  ariaLabel: "Paid by",
                  value: model.nativePayer,
                  options: [
                    { value: "u-you", label: "Paid by You" },
                    { value: "u-nicholas", label: "Paid by Nicholas" },
                    { value: "u-priya", label: "Paid by Priya" },
                  ],
                  onChange: (value) => SelectMsg.PickedNative({ value }),
                }),
                NativeSelect(h, {
                  ariaLabel: "Disabled select",
                  value: "u-you",
                  disabled: true,
                  options: [{ value: "u-you", label: "Disabled native select" }],
                  onChange: (value) => SelectMsg.PickedNative({ value }),
                }),
              ],
            }),
          ),
        ],
      }),
    }),
});

export const SelectControls: Story = {
  render: () => mountComponentStory(SelectShowcase, {}),
};

const OtpMsg = UiSchema.TaggedEnum({
  ChangedEmpty: { value: Schema.Redacted(Schema.String) },
  ChangedPartial: { value: Schema.Redacted(Schema.String) },
  ChangedComplete: { value: Schema.Redacted(Schema.String) },
});

const OtpShowcase = Html.component({
  name: "OtpShowcase",
  model: Schema.Struct({
    emptyCode: Schema.Redacted(Schema.String),
    partialCode: Schema.Redacted(Schema.String),
    completeCode: Schema.Redacted(Schema.String),
  }),
  message: OtpMsg,
}).make({
  init: () => ({
    emptyCode: Redacted.make(""),
    partialCode: Redacted.make("482"),
    completeCode: Redacted.make("193847"),
  }),
  update: {
    ChangedEmpty: ($, { value }) => $.evolve({ emptyCode: value }),
    ChangedPartial: ($, { value }) => $.evolve({ partialCode: value }),
    ChangedComplete: ($, { value }) => $.evolve({ completeCode: value }),
  },
  view: (h, model) =>
    Card(h, {
      className: "max-w-[380px]",
      children: Stack(h, {
        gap: "md",
        children: [
          OtpInputField(h, {
            key: "otp-empty",
            label: "Empty 6-digit verification code",
            name: "otp-empty",
            value: model.emptyCode,
            onChange: (value) => OtpMsg.ChangedEmpty({ value }),
          }),
          OtpInputField(h, {
            key: "otp-partial",
            label: "Partially filled",
            name: "otp-partial",
            value: model.partialCode,
            onChange: (value) => OtpMsg.ChangedPartial({ value }),
          }),
          OtpInputField(h, {
            key: "otp-error",
            label: "Invalid / Error state",
            name: "otp-error",
            value: model.completeCode,
            error: "Verification code expired. Request a new code.",
            onChange: (value) => OtpMsg.ChangedComplete({ value }),
          }),
          OtpInputField(h, {
            key: "otp-disabled",
            label: "Disabled",
            name: "otp-disabled",
            value: Redacted.make("123456"),
            disabled: true,
            onChange: (value) => OtpMsg.ChangedEmpty({ value }),
          }),
        ],
      }),
    }),
});

export const OtpInputFieldStates: Story = {
  render: () => mountComponentStory(OtpShowcase, {}),
};

const ToggleMsg = UiSchema.TaggedEnum({
  SelectedSplit: { value: Schema.Literals(["equal", "exact", "shares"]) },
  SelectedTheme: { value: Schema.Literals(["light", "dark"]) },
  ToggledCheckA: { checked: Schema.Boolean },
  ToggledCheckB: { checked: Schema.Boolean },
  ToggledSwitchA: { checked: Schema.Boolean },
  ToggledSwitchB: { checked: Schema.Boolean },
});

const TogglesShowcase = Html.component({
  name: "TogglesShowcase",
  model: Schema.Struct({
    splitMode: Schema.Literals(["equal", "exact", "shares"]),
    themePref: Schema.Literals(["light", "dark"]),
    checkA: Schema.Boolean,
    checkB: Schema.Boolean,
    switchA: Schema.Boolean,
    switchB: Schema.Boolean,
  }),
  message: ToggleMsg,
}).make({
  init: () => ({
    splitMode: "equal" as const,
    themePref: "light" as const,
    checkA: false,
    checkB: true,
    switchA: false,
    switchB: true,
  }),
  update: {
    SelectedSplit: ($, { value }) => $.evolve({ splitMode: value }),
    SelectedTheme: ($, { value }) => $.evolve({ themePref: value }),
    ToggledCheckA: ($, { checked }) => $.evolve({ checkA: checked }),
    ToggledCheckB: ($, { checked }) => $.evolve({ checkB: checked }),
    ToggledSwitchA: ($, { checked }) => $.evolve({ switchA: checked }),
    ToggledSwitchB: ($, { checked }) => $.evolve({ switchB: checked }),
  },
  view: (h, model) =>
    Card(h, {
      className: "max-w-[440px]",
      children: Stack(h, {
        gap: "lg",
        children: [
          storySection(
            h,
            "SegmentedControl",
            Stack(h, {
              gap: "sm",
              children: [
                SegmentedControl(h, {
                  ariaLabel: "Split mode",
                  options: [
                    { value: "equal", label: "Equal" },
                    { value: "exact", label: "Exact" },
                    { value: "shares", label: "Shares" },
                  ],
                  value: model.splitMode,
                  onSelect: (value) => ToggleMsg.SelectedSplit({ value }),
                }),
                SegmentedControl(h, {
                  ariaLabel: "Theme",
                  options: [
                    { value: "light", label: "Ledger Paper" },
                    { value: "dark", label: "Midnight Ledger" },
                  ],
                  value: model.themePref,
                  onSelect: (value) => ToggleMsg.SelectedTheme({ value }),
                }),
              ],
            }),
          ),
          storySection(
            h,
            "CheckboxField",
            Stack(h, {
              gap: "sm",
              children: [
                CheckboxField(h, {
                  key: "cb-a",
                  label: "Nicholas (unchecked)",
                  checked: model.checkA,
                  onToggle: (checked) => ToggleMsg.ToggledCheckA({ checked }),
                }),
                CheckboxField(h, {
                  key: "cb-b",
                  label: "Priya (checked)",
                  checked: model.checkB,
                  onToggle: (checked) => ToggleMsg.ToggledCheckB({ checked }),
                }),
                CheckboxField(h, {
                  key: "cb-dis-off",
                  label: "Disabled unchecked",
                  checked: false,
                  disabled: true,
                  onToggle: (checked) => ToggleMsg.ToggledCheckA({ checked }),
                }),
                CheckboxField(h, {
                  key: "cb-dis-on",
                  label: "Disabled checked",
                  checked: true,
                  disabled: true,
                  onToggle: (checked) => ToggleMsg.ToggledCheckB({ checked }),
                }),
              ],
            }),
          ),
          storySection(
            h,
            "SwitchField",
            Stack(h, {
              gap: "md",
              children: [
                SwitchField(h, {
                  label: "Offline background sync",
                  description: "Sync pending expenses automatically when reconnected.",
                  checked: model.switchA,
                  onToggle: (checked) => ToggleMsg.ToggledSwitchA({ checked }),
                }),
                SwitchField(h, {
                  label: "Estimated FX badges",
                  description: "Show Est. rate when using cached rates.",
                  checked: model.switchB,
                  onToggle: (checked) => ToggleMsg.ToggledSwitchB({ checked }),
                }),
                SwitchField(h, {
                  label: "Disabled switch",
                  checked: true,
                  disabled: true,
                  onToggle: (checked) => ToggleMsg.ToggledSwitchB({ checked }),
                }),
              ],
            }),
          ),
        ],
      }),
    }),
});

export const TogglesAndSegments: Story = {
  render: () => mountComponentStory(TogglesShowcase, {}),
};

const CopyMsg = UiSchema.TaggedEnum({ Copied: {}, Reset: {} });

const CopyableShowcase = Html.component({
  name: "CopyableShowcase",
  model: Schema.Struct({ copied: Schema.Boolean }),
  message: CopyMsg,
}).make({
  init: () => ({ copied: false }),
  update: {
    Copied: ($) => $.evolve({ copied: true }),
    Reset: ($) => $.evolve({ copied: false }),
  },
  view: (h, model) =>
    Card(h, {
      className: "max-w-[440px]",
      children: Stack(h, {
        gap: "md",
        children: [
          CopyableInput(h, {
            label: "Interactive invite link",
            value: "https://jgexpenses.app/#/join/twins-9f2a",
            copied: model.copied,
            description: "Share with group members to join offline or online.",
            onCopy: model.copied ? CopyMsg.Reset() : CopyMsg.Copied(),
          }),
          CopyableInput(h, {
            label: "Static copied state",
            value: "https://jgexpenses.app/#/join/lisbon-4c1b",
            copied: true,
            onCopy: CopyMsg.Reset(),
          }),
        ],
      }),
    }),
});

export const CopyableInputStates: Story = {
  render: () => mountComponentStory(CopyableShowcase, {}),
};

const FormMsg = UiSchema.TaggedEnum({
  ChangedName: { value: Schema.String },
  ChangedAmount: { value: Schema.NullOr(Schema.Number) },
  ToggledIncludeSelf: { checked: Schema.Boolean },
  Submitted: {},
});

const CompleteFormShowcase = Html.component({
  name: "CompleteFormShowcase",
  model: Schema.Struct({
    name: Schema.String,
    amount: Schema.NullOr(Schema.Number),
    includeSelf: Schema.Boolean,
    submittedSummary: Schema.NullOr(Schema.String),
  }),
  message: FormMsg,
}).make({
  init: () => ({
    name: "Dinner at Padella",
    amount: 48.5,
    includeSelf: true,
    submittedSummary: null,
  }),
  update: {
    ChangedName: ($, { value }) => $.evolve({ name: value }),
    ChangedAmount: ($, { value }) => $.evolve({ amount: value }),
    ToggledIncludeSelf: ($, { checked }) => $.evolve({ includeSelf: checked }),
    Submitted: ($) =>
      $.evolve({
        submittedSummary: `Submitted "${$.model.name}" (£${($.model.amount ?? 0).toFixed(2)}, self=${String($.model.includeSelf)})`,
      }),
  },
  view: (h, model) =>
    Card(h, {
      className: "max-w-[440px]",
      children: FormSurface(h, {
        onSubmit: FormMsg.Submitted(),
        children: Stack(h, {
          gap: "md",
          children: [
            TextField(h, {
              key: "form-title",
              label: "Description",
              value: model.name,
              onInput: (value) => FormMsg.ChangedName({ value }),
            }),
            NumberInputField(h, {
              key: "form-amt",
              label: "Amount (GBP)",
              name: "amount",
              value: model.amount,
              step: 0.01,
              format: { minimumFractionDigits: 2, maximumFractionDigits: 2 },
              onChange: (value) => FormMsg.ChangedAmount({ value }),
            }),
            CheckboxField(h, {
              key: "form-self",
              label: "Include You in equal split",
              checked: model.includeSelf,
              onToggle: (checked) => FormMsg.ToggledIncludeSelf({ checked }),
            }),
            Button(h, { type: "submit", variant: "primary", children: "Save expense" }),
            model.submittedSummary !== null &&
              Text(h, { variant: "small", tone: "credit", children: model.submittedSummary }),
          ],
        }),
      }),
    }),
});

export const CompleteFormSurface: Story = {
  render: () => mountComponentStory(CompleteFormShowcase, {}),
};
