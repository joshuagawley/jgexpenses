import { type Component, UiSchema, type Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import {
  Checkbox,
  type Dialog,
  Field,
  FileDrop,
  type FileDropRejectReason,
  Form,
  fieldValidationProps,
  OTPField,
  Select,
  Switch,
  ToggleGroup,
} from "@effect/ui-kit";
import { type ByteSize, Redacted, Schema } from "effect";
import { formatAmount, parseAmount } from "#/i18n/amountText.ts";
import { messages } from "#/i18n/index.ts";
import { Button } from "#/ui/Button.ts";
import {
  FOCUS_RING_CLS,
  FOCUS_RING_TIGHT_CLS,
  TOUCH_TARGET_CLS,
  type UiChildren,
} from "#/ui/tokens.ts";

/** iOS zooms the page when a field with text under 16px gets focus. */
const FIELD_TEXT_CLS = "text-body pointer-coarse:text-base";

export const INPUT_BASE_CLS = `w-full rounded-md border bg-surface-input px-3 py-2 ${FIELD_TEXT_CLS} text-text-primary placeholder:text-text-placeholder ${FOCUS_RING_TIGHT_CLS} ${TOUCH_TARGET_CLS}`;
export const LABEL_TEXT_CLS = "text-small font-semibold text-text-secondary";
export const FIELD_ERROR_CLS = "block text-small text-sync-error";

export const SELECT_TRIGGER_CLS = `flex w-full items-center justify-between gap-2 rounded-md border border-surface-input-border bg-surface-input px-3 py-2 text-left ${FIELD_TEXT_CLS} text-text-primary ${FOCUS_RING_TIGHT_CLS} ${TOUCH_TARGET_CLS}`;
const SELECT_TRIGGER_INLINE_CLS = SELECT_TRIGGER_CLS.replace("w-full", "min-w-0 max-w-full");
const SELECT_POSITIONER_CLS = "m-0 overflow-visible border-0 bg-transparent p-0";
const SELECT_POPUP_CLS =
  "max-h-60 min-w-[var(--anchor-width)] overflow-y-auto rounded-md border border-surface-border bg-surface-card p-1 shadow-lg";
const SELECT_ITEM_CLS =
  "flex cursor-pointer items-center justify-between gap-2 rounded-sm px-2.5 py-1.5 text-body text-text-primary pointer-coarse:min-h-[44px] data-[highlighted]:bg-surface-subtle data-[selected]:font-semibold";

export interface FormSurfaceProps<M, C> {
  readonly onSubmit: M;
  readonly className?: string | undefined;
  readonly children: C;
}

export const FormSurface = <M, R = never>(
  h: Html.H<M>,
  props: FormSurfaceProps<M, UiChildren<M, R>>,
) =>
  Form(h, {
    onEmit: { Submitted: () => props.onSubmit },
    view: (form) => form.root(h.form.class(props.className ?? "")).children(props.children),
  });

export interface TextFieldProps<M, T = false> {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  readonly field?: Validation.Field<unknown> | undefined;
  readonly error?: string | null | undefined;
  readonly description?: string | undefined;
  readonly type?: string | undefined;
  readonly name?: string | undefined;
  readonly placeholder?: string | undefined;
  readonly autoComplete?: string | undefined;
  readonly readOnly?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly tabular?: boolean | undefined;
  readonly attrs?: Readonly<Record<string, string>> | undefined;
  readonly inputClassName?: string | undefined;
  readonly initialFocusDialog?: Component.Headless.Parts<typeof Dialog> | undefined;
  readonly trailing?: T | undefined;
  readonly onInput?: ((value: string) => M) | undefined;
  readonly onBlur?: M | undefined;
}

const buildTextFieldAttrs = <M, T>(props: TextFieldProps<M, T>): Record<string, string> => {
  const attrs: Record<string, string> = { ...(props.attrs ?? {}) };
  if (props.type !== undefined) attrs.type = props.type;
  if (props.name !== undefined) attrs.name = props.name;
  if (props.placeholder !== undefined) attrs.placeholder = props.placeholder;
  if (props.autoComplete !== undefined) attrs.autocomplete = props.autoComplete;
  if (props.readOnly) attrs.readonly = "";
  return attrs;
};

const buildTextFieldControl = <M, T>(
  h: Html.H<M>,
  field: Component.Headless.Parts<typeof Field>,
  props: TextFieldProps<M, T>,
) => {
  let builder = field
    .control(h.input)
    .attrs(buildTextFieldAttrs(props))
    .class(
      props.trailing !== undefined ? "min-w-0 flex-1" : "",
      INPUT_BASE_CLS,
      props.tabular ? "tabular-nums" : "",
      props.inputClassName ?? "",
      props.error ? "border-sync-error" : "border-surface-input-border",
    )
    .value(props.value);

  if (props.onInput !== undefined) {
    const onInput = props.onInput;
    builder = builder.on("input", ({ value }) => onInput(value));
  }
  if (props.onBlur !== undefined) {
    builder = builder.on("blur", props.onBlur);
  }
  return props.initialFocusDialog ? props.initialFocusDialog.initialFocus(builder) : builder;
};

export const TextField = <M, R = never>(
  h: Html.H<M>,
  props: TextFieldProps<M, UiChildren<M, R>>,
) => {
  const fieldProps = props.field
    ? fieldValidationProps(props.field)
    : {
        invalid: props.error ? true : undefined,
        filled: props.value.length > 0,
        disabled: props.disabled,
      };

  return Field(h, {
    key: props.key,
    props: fieldProps,
    view: (field) => {
      const control = buildTextFieldControl(h, field, props);
      return field
        .root(h.div.class(props.trailing !== undefined ? "space-y-2" : "space-y-1"))
        .children(
          field.label(h.label.class("block", LABEL_TEXT_CLS)).children(props.label),
          props.trailing !== undefined
            ? h.div.class("flex gap-2").children(control, props.trailing)
            : control,
          props.description !== undefined &&
            field
              .description(h.p.class("text-small text-text-secondary"))
              .children(props.description),
          field.error(h.span.class(FIELD_ERROR_CLS))?.children(props.error ?? false),
        );
    },
  });
};

export interface FilePickerProps<M> {
  readonly key?: string | undefined;
  /** Names the picker for screen readers. */
  readonly ariaLabel: string;
  readonly label: string;
  readonly accept: readonly string[];
  readonly maxSize?: ByteSize.ByteSize | undefined;
  readonly busy?: boolean | undefined;
  readonly onPick: (file: File) => M;
  readonly onReject?: ((reason: FileDropRejectReason) => M) | undefined;
  readonly className?: string | undefined;
}

/** A secondary-button file drop zone and picker backed by `@effect/ui-kit` `FileDrop`. */
export const FilePicker = <M>(h: Html.H<M>, props: FilePickerProps<M>) =>
  FileDrop(h, {
    key: props.key ?? props.ariaLabel,
    props: {
      accept: [...props.accept],
      multiple: false,
      maxSize: props.maxSize,
      disabled: props.busy,
    },
    onEmit: {
      Picked: ({ files }) => {
        const file = files[0];
        return file ? props.onPick(file) : undefined;
      },
      Rejected: ({ reason }) => (props.onReject ? props.onReject(reason) : undefined),
    },
    view: (fileDrop) =>
      fileDrop
        .root(
          fileDrop.trigger(
            h.button
              .attr("aria-label", props.ariaLabel)
              .class(
                "inline-flex min-h-[36px] w-fit shrink-0 cursor-pointer items-center justify-center rounded-md border border-action-secondary-border bg-action-secondary-bg px-3 py-1.5 text-small font-semibold text-text-primary transition-colors hover:bg-surface-canvas data-[drag-over]:border-action-primary data-[drag-over]:bg-surface-subtle disabled:pointer-events-none disabled:opacity-50",
                FOCUS_RING_CLS,
                TOUCH_TARGET_CLS,
                props.className ?? "",
              ),
          ),
        )
        .children(props.label),
  });

/**
 * A validation message that belongs to no single field. The live region is always there, so screen
 * readers announce the message when it appears.
 */
export const FormMessage = <M>(h: Html.H<M>, message: string | null | undefined) =>
  h.div
    .attr("aria-live", "polite")
    .class(message ? "" : "sr-only")
    .children(message ? h.p.class(FIELD_ERROR_CLS, "tabular-nums").children(message) : false);

export interface CopyableInputProps<M> {
  readonly label: string;
  readonly value: string;
  readonly copied: boolean;
  readonly onCopy: M;
  readonly copyLabel?: string | undefined;
  readonly copiedLabel?: string | undefined;
  readonly description?: string | undefined;
  readonly className?: string | undefined;
}

export const CopyableInput = <M>(h: Html.H<M>, props: CopyableInputProps<M>) =>
  h.div.class("space-y-2", props.className ?? "").children(
    h.div.attr("aria-hidden", "true").class(LABEL_TEXT_CLS).children(props.label),
    h.div.class("flex gap-2").children(
      h.input
        .attrs({ type: "text", readonly: "", "aria-label": props.label })
        .value(props.value)
        .class(
          "min-w-0 flex-1 rounded-md border border-surface-input-border bg-surface-subtle px-3 py-2 text-small text-text-primary tabular-nums pointer-coarse:text-base",
          FOCUS_RING_TIGHT_CLS,
        ),
      Button(h, {
        variant: "primary",
        size: "sm",
        className: "shrink-0 px-3 py-2",
        onPress: props.onCopy,
        children: props.copied
          ? (props.copiedLabel ?? messages.actions.copied)
          : (props.copyLabel ?? messages.actions.copy),
      }),
    ),
    props.description !== undefined &&
      h.p.class("text-small text-text-secondary").children(props.description),
  );

const NumberInputMessage = UiSchema.TaggedEnum({
  Typed: { text: Schema.String },
  Stepped: { up: Schema.Boolean },
  Blurred: {},
});

const NumberInputEvents = UiSchema.TaggedEnum({
  Updated: { value: Schema.NullOr(Schema.Number) },
  Committed: { value: Schema.NullOr(Schema.Number) },
});

const DEFAULT_FRACTION_DIGITS = 3;

interface NumberRules {
  readonly fractionDigits?: number | undefined;
  readonly max?: number | undefined;
  readonly allowOutOfRange?: boolean | undefined;
}

const readNumber = (text: string, rules: NumberRules): number | null => {
  const value = parseAmount(text, rules.fractionDigits ?? DEFAULT_FRACTION_DIGITS);
  return value === null || rules.allowOutOfRange || rules.max === undefined
    ? value
    : Math.min(value, rules.max);
};

/**
 * A positive number typed as text. The kit's `NumberField` drops the thousands separator, so
 * it reads "16,40" as 1640 where commas group thousands; `parseAmount` does not.
 */
const NumberInputFieldInner = Html.component({
  name: "NumberInputField",
  props: Schema.Struct({
    label: Schema.String,
    name: Schema.String,
    value: Schema.NullOr(Schema.Number),
    error: Schema.optional(Schema.NullOr(Schema.String)),
    placeholder: Schema.optional(Schema.String),
    max: Schema.optional(Schema.Number),
    step: Schema.optional(Schema.Number),
    fractionDigits: Schema.optional(Schema.Number),
    allowOutOfRange: Schema.optional(Schema.Boolean),
    disabled: Schema.optional(Schema.Boolean),
    hideLabel: Schema.optional(Schema.Boolean),
    autoFocus: Schema.optional(Schema.Boolean),
    inputClassName: Schema.optional(Schema.String),
  }),
  /** What was typed, while it still says something the formatted value would not. */
  model: Schema.Struct({ text: Schema.NullOr(Schema.String) }),
  message: NumberInputMessage,
  events: NumberInputEvents,
  restore: false,
}).make({
  init: () => ({ text: null }),
  update: {
    Typed: ($, { text }) =>
      $.evolve({ text }).emit(NumberInputEvents.Updated({ value: readNumber(text, $.props) })),
    Stepped: ($, { up }) => {
      const { fractionDigits = DEFAULT_FRACTION_DIGITS, max, step = 1, value } = $.props;
      const next = Math.max(0, (value ?? 0) + (up ? step : -step));
      const rounded = Number(Math.min(next, max ?? next).toFixed(fractionDigits));
      return $.evolve({ text: null }).emit(NumberInputEvents.Updated({ value: rounded }));
    },
    Blurred: ($) => {
      const { text } = $.model;
      // Text that is not a number stays, so that it can be corrected.
      const unread = text !== null && text.trim() !== "" && readNumber(text, $.props) === null;
      return $.evolve({ text: unread ? text : null }).emit(
        NumberInputEvents.Committed({ value: $.props.value }),
      );
    },
  },
  view: (h, model) => {
    const { props } = h;
    const digits = props.fractionDigits ?? DEFAULT_FRACTION_DIGITS;
    const isCurrent = model.text !== null && readNumber(model.text, props) === props.value;
    const formatted = props.value === null ? "" : formatAmount(props.value, digits);
    const attrs: Record<string, string> = {
      type: "text",
      name: props.name,
      autocomplete: "off",
      inputmode: digits === 0 ? "numeric" : "decimal",
    };
    if (props.placeholder !== undefined) attrs.placeholder = props.placeholder;
    // What a dialog's `initialFocus` part sets, which cannot be passed in as a prop.
    if (props.autoFocus) attrs.autofocus = "";
    return Field(h, {
      key: props.name,
      props: {
        invalid: props.error ? true : undefined,
        filled: props.value !== null,
        disabled: props.disabled,
      },
      view: (field) =>
        field.root(h.div.class("space-y-1")).children(
          field
            .label(h.label.class(props.hideLabel ? "sr-only" : `block ${LABEL_TEXT_CLS}`))
            .children(props.label),
          field
            .control(h.input)
            .attrs(attrs)
            .class(
              INPUT_BASE_CLS,
              "tabular-nums",
              props.inputClassName ?? "",
              props.error ? "border-sync-error" : "border-surface-input-border",
            )
            .value(isCurrent ? (model.text ?? "") : formatted)
            .on("input", ({ value }) => NumberInputMessage.Typed({ text: value }))
            .on("blur", NumberInputMessage.Blurred())
            .on(
              "keydown",
              ({ key }) =>
                key === "ArrowUp" || key === "ArrowDown"
                  ? NumberInputMessage.Stepped({ up: key === "ArrowUp" })
                  : undefined,
              { preventDefault: true },
            ),
          field.error(h.span.class(FIELD_ERROR_CLS))?.children(props.error ?? false),
        ),
    });
  },
});

export interface NumberInputFieldProps<M> extends NumberRules {
  readonly key: string;
  readonly label: string;
  readonly name: string;
  readonly value: number | null;
  readonly error?: string | null | undefined;
  readonly placeholder?: string | undefined;
  readonly step?: number | undefined;
  readonly disabled?: boolean | undefined;
  readonly hideLabel?: boolean | undefined;
  /** Focused when the dialog around it opens. */
  readonly autoFocus?: boolean | undefined;
  readonly inputClassName?: string | undefined;
  readonly onChange: (value: number | null) => M;
  readonly onCommit?: ((value: number | null) => M) | undefined;
}

export const NumberInputField = <M>(
  h: Html.H<M>,
  { key, onChange, onCommit, ...props }: NumberInputFieldProps<M>,
) =>
  NumberInputFieldInner(h, {
    key,
    props,
    onEmit: {
      Updated: ({ value }) => onChange(value),
      Committed: ({ value }) => onCommit?.(value),
    },
  });

const SelectOptionSchema = Schema.Struct({
  value: Schema.String,
  label: Schema.String,
});
export type SelectOption = typeof SelectOptionSchema.Type;

const SelectFieldMessage = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  Picked: { value: Schema.String },
});

const SelectFieldEvents = UiSchema.TaggedEnum({
  Selected: { value: Schema.String },
});

const SelectFieldInner = Html.component({
  name: "SelectField",
  props: Schema.Struct({
    label: Schema.String,
    name: Schema.String,
    value: Schema.String,
    items: Schema.Array(SelectOptionSchema),
    disabled: Schema.optional(Schema.Boolean),
    inline: Schema.optional(Schema.Boolean),
    triggerClassName: Schema.optional(Schema.String),
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: SelectFieldMessage,
  events: SelectFieldEvents,
  restore: false,
}).make({
  init: () => ({ open: false }),
  update: {
    RequestedOpen: ($) => ($.props.disabled ? $ : $.evolve({ open: true })),
    RequestedClose: ($) => $.evolve({ open: false }),
    Picked: ($, { value }) => $.evolve({ open: false }).emit(SelectFieldEvents.Selected({ value })),
  },
  view: (h, model) =>
    Field(h, {
      key: h.props.name,
      props: { filled: h.props.value.length > 0, disabled: h.props.disabled },
      view: (field) =>
        Select(h, {
          props: {
            open: model.open && h.props.disabled !== true,
            value: h.props.value,
            items: [...h.props.items],
            name: h.props.name,
            disabled: field.disabled,
          },
          onEmit: {
            RequestedOpen: () => SelectFieldMessage.RequestedOpen(),
            RequestedClose: () => SelectFieldMessage.RequestedClose(),
            Picked: ({ value }) => SelectFieldMessage.Picked({ value: String(value) }),
            Settled: () => undefined,
          },
          view: (select) =>
            field
              .root(
                h.div.class(h.props.inline ? "flex max-w-full items-center gap-2" : "space-y-1"),
              )
              .children(
                select
                  .label(
                    h.div.class(
                      h.props.inline ? "shrink-0 text-body text-text-primary" : LABEL_TEXT_CLS,
                    ),
                  )
                  .children(h.props.label),
                field
                  .focusWithin(h.div.class(h.props.inline ? "min-w-0" : ""))
                  .children(
                    select
                      .trigger(
                        field.member(
                          h.button
                            .attr("type", "button")
                            .class(
                              h.props.triggerClassName ??
                                (h.props.inline ? SELECT_TRIGGER_INLINE_CLS : SELECT_TRIGGER_CLS),
                            ),
                        ),
                      )
                      .children(
                        select.value(h.span.class("truncate")),
                        select.icon(h.span.class("shrink-0 text-text-secondary")).children("▾"),
                      ),
                    select
                      .positioner(h.div.class(SELECT_POSITIONER_CLS))
                      .children(
                        select
                          .popup(h.div.class(SELECT_POPUP_CLS))
                          .children(
                            h.props.items.map(({ label: itemLabel, value: itemValue }) =>
                              select
                                .item({ element: h.div.class(SELECT_ITEM_CLS), value: itemValue })
                                .children(
                                  select.itemText(h.div).children(itemLabel),
                                  select
                                    .itemIndicator({ element: h.span, value: itemValue })
                                    ?.children("✓"),
                                ),
                            ),
                          ),
                      ),
                  ),
              ),
        }),
    }),
});

export interface SelectFieldProps<M, V extends string = string> {
  readonly key: string;
  readonly label: string;
  readonly name: string;
  readonly value: V;
  readonly items: readonly (SelectOption & { readonly value: V })[];
  readonly disabled?: boolean | undefined;
  /** Puts the label beside the control, so that fields can read as a sentence. */
  readonly inline?: boolean | undefined;
  readonly triggerClassName?: string | undefined;
  readonly onPicked: (value: V) => M;
}

export const SelectField = <M, V extends string = string>(
  h: Html.H<M>,
  props: SelectFieldProps<M, V>,
) =>
  SelectFieldInner(h, {
    key: props.key,
    props: {
      label: props.label,
      name: props.name,
      value: props.value,
      items: [...props.items],
      disabled: props.disabled,
      inline: props.inline,
      triggerClassName: props.triggerClassName,
    },
    onEmit: {
      Selected: ({ value }) => {
        const picked = props.items.find((item) => item.value === value);
        return picked && props.onPicked(picked.value);
      },
    },
  });

export interface NativeSelectProps<M> {
  readonly id?: string | undefined;
  readonly ariaLabel?: string | undefined;
  readonly name?: string | undefined;
  readonly value: string;
  readonly options: readonly SelectOption[];
  readonly disabled?: boolean | undefined;
  readonly className?: string | undefined;
  readonly onChange: (value: string) => M;
}

export const NativeSelect = <M>(h: Html.H<M>, props: NativeSelectProps<M>) => {
  const attrs: Record<string, string> = {};
  if (props.id !== undefined) {
    attrs.id = props.id;
  }
  if (props.ariaLabel !== undefined) {
    attrs["aria-label"] = props.ariaLabel;
  }
  if (props.name !== undefined) {
    attrs.name = props.name;
  }
  return h.select
    .attrs(attrs)
    .disabled(props.disabled === true)
    .class(
      "min-h-[36px] rounded-md border border-surface-input-border bg-surface-input px-3 py-1.5 text-text-primary",
      FIELD_TEXT_CLS,
      FOCUS_RING_TIGHT_CLS,
      TOUCH_TARGET_CLS,
      props.className ?? "",
    )
    .value(props.value)
    .on("change", ({ value }) => props.onChange(value))
    .children(...props.options.map((o) => h.option.attr("value", o.value).children(o.label)));
};

export interface OtpInputFieldProps<M> {
  readonly key: string;
  readonly label: string;
  readonly name: string;
  readonly value: Redacted.Redacted<string>;
  readonly length?: number | undefined;
  readonly validationType?: "numeric" | "alpha" | "alphanumeric" | "none" | undefined;
  readonly error?: string | null | undefined;
  readonly disabled?: boolean | undefined;
  readonly onChange: (value: Redacted.Redacted<string>) => M;
  readonly onComplete?: ((value: Redacted.Redacted<string>) => M) | undefined;
}

export const OtpInputField = <M>(h: Html.H<M>, props: OtpInputFieldProps<M>) => {
  const length = props.length ?? 6;
  return Field(h, {
    key: props.key,
    props: {
      invalid: props.error ? true : undefined,
      filled: Redacted.value(props.value).length > 0,
      disabled: props.disabled,
    },
    view: (field) =>
      field.root(h.div.class("space-y-1.5")).children(
        field.legend(h.span.class(LABEL_TEXT_CLS)).children(props.label),
        OTPField(h, {
          props: {
            value: props.value,
            length,
            name: props.name,
            validationType: props.validationType ?? "numeric",
            disabled: field.disabled,
          },
          onEmit: {
            Updated: ({ value }) => props.onChange(value),
            Completed: ({ value }) => (props.onComplete ? props.onComplete(value) : undefined),
            Rejected: () => undefined,
          },
          view: (otpField) =>
            otpField.root(field.group(h.div.class("grid grid-cols-6 gap-2"))).children(
              ...Array.from({ length: otpField.length }, (_, index) =>
                otpField.input({
                  element: field.member(
                    h.input.class(
                      "h-11 w-full rounded-md border bg-surface-input text-center font-semibold text-text-primary tabular-nums",
                      FIELD_TEXT_CLS,
                      FOCUS_RING_TIGHT_CLS,
                      props.error ? "border-sync-error" : "border-surface-input-border",
                    ),
                  ),
                  index,
                }),
              ),
            ),
        }),
        field.error(h.span.class(FIELD_ERROR_CLS))?.children(props.error ?? false),
      ),
  });
};

export interface SegmentedOption<V extends string> {
  readonly value: V;
  readonly label: string;
}

export interface SegmentedControlProps<M, V extends string> {
  readonly key?: string | undefined;
  readonly ariaLabel: string;
  readonly options: readonly SegmentedOption<V>[];
  readonly value: V;
  readonly onSelect: (value: V) => M;
  readonly className?: string | undefined;
}

export const SegmentedControl = <M, V extends string>(
  h: Html.H<M>,
  props: SegmentedControlProps<M, V>,
) =>
  ToggleGroup(h, {
    key: props.key ?? props.ariaLabel,
    props: {
      value: [props.value],
      items: props.options.map((option) => ({ value: option.value })),
      orientation: "horizontal",
      loopFocus: true,
    },
    onEmit: ({ value }) => {
      const next = value[0];
      return next !== undefined ? props.onSelect(next as V) : undefined;
    },
    view: (toggleGroup) =>
      toggleGroup
        .root(
          h.div
            .attr("aria-label", props.ariaLabel)
            .class(
              "inline-flex max-w-full flex-wrap rounded-md bg-surface-subtle p-1",
              props.className ?? "",
            ),
        )
        .children(
          ...props.options.map((option) => {
            const active = props.value === option.value;
            return toggleGroup
              .item({
                element: h.button.class(
                  "min-h-[36px] rounded-sm px-3 py-1.5 text-small font-semibold transition-colors",
                  FOCUS_RING_CLS,
                  TOUCH_TARGET_CLS,
                  active
                    ? "bg-surface-card text-text-primary shadow-xs"
                    : "text-text-secondary hover:text-text-primary",
                ),
                value: option.value,
              })
              .children(option.label);
          }),
        ),
  });

export interface CheckboxFieldProps<M> {
  readonly key?: string | undefined;
  readonly label: string;
  readonly checked: boolean;
  readonly disabled?: boolean | undefined;
  readonly name?: string | undefined;
  readonly value?: string | undefined;
  readonly onToggle: (checked: boolean) => M;
  readonly className?: string | undefined;
}

export const CheckboxField = <M>(h: Html.H<M>, props: CheckboxFieldProps<M>) =>
  Checkbox(h, {
    key: props.key ?? props.name ?? props.label,
    props: {
      checked: props.checked,
      disabled: props.disabled,
      name: props.name,
      value: props.value,
    },
    onEmit: {
      Toggled: ({ checked }) => props.onToggle(checked),
    },
    view: (checkbox) =>
      h.label
        .class(
          "inline-flex cursor-pointer items-center gap-2.5 text-body text-text-primary select-none",
          TOUCH_TARGET_CLS,
          checkbox.disabled ? "cursor-default opacity-50" : "",
          props.className ?? "",
        )
        .children(
          checkbox
            .root(
              h.button.class(
                "grid h-4 w-4 shrink-0 place-items-center rounded-sm border transition-colors",
                FOCUS_RING_CLS,
                checkbox.checked
                  ? "border-action-primary bg-action-primary text-text-inverse"
                  : "border-surface-input-border bg-surface-input",
              ),
            )
            .children(
              checkbox.checked
                ? checkbox
                    .indicator(h.span.class("text-[0.6875rem] leading-none font-bold"))
                    .children("✓")
                : checkbox.indicator(h.span),
            ),
          h.span.children(props.label),
        ),
  });

export interface SwitchFieldProps<M> {
  readonly label: string;
  readonly description?: string | undefined;
  readonly checked: boolean;
  readonly disabled?: boolean | undefined;
  readonly name?: string | undefined;
  readonly onToggle: (checked: boolean) => M;
  readonly className?: string | undefined;
}

export const SwitchField = <M>(h: Html.H<M>, props: SwitchFieldProps<M>) =>
  Switch(h, {
    props: {
      checked: props.checked,
      disabled: props.disabled,
      name: props.name,
    },
    onToggle: ({ checked }) => props.onToggle(checked),
    view: (parts) =>
      h.label
        .class(
          "inline-flex cursor-pointer items-center justify-between gap-3 select-none",
          TOUCH_TARGET_CLS,
          parts.disabled ? "cursor-default opacity-50" : "",
          props.className ?? "",
        )
        .children(
          h.span
            .class("min-w-0")
            .children(
              h.span.class("block text-body font-medium text-text-primary").children(props.label),
              props.description !== undefined &&
                h.span.class("block text-small text-text-secondary").children(props.description),
            ),
          parts
            .root(
              h.button.class(
                "relative inline-flex h-6 w-10 shrink-0 items-center rounded-pill border transition-colors",
                FOCUS_RING_CLS,
                parts.checked
                  ? "border-action-primary bg-action-primary"
                  : "border-surface-input-border bg-surface-subtle",
              ),
            )
            .children(
              parts.thumb(
                h.span.class(
                  "inline-block h-4 w-4 rounded-full bg-surface-card shadow-xs transition-transform",
                  parts.checked ? "translate-x-5" : "translate-x-1",
                ),
              ),
            ),
        ),
  });
