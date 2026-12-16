import { type Component, type Validation, View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Dialog, Field, fieldValidationProps } from "@effect/ui-kit";

export const INPUT_BASE_CLS =
  "w-full rounded-md border bg-surface-input px-3 py-2 text-body text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring";
export const SELECT_CLS =
  "w-full rounded-md border border-action-secondary-border bg-surface-input px-3 py-2 text-body text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring";
export const PRIMARY_BTN_CLS =
  "rounded-md bg-action-primary px-3.5 py-2 text-body font-semibold text-text-inverse hover:bg-action-primary-hover";
export const SECONDARY_BTN_CLS =
  "rounded-md border border-action-secondary-border bg-action-secondary-bg px-3 py-2 text-body font-medium text-text-primary hover:bg-surface-canvas";
export const LABEL_TEXT_CLS = "text-small font-semibold text-text-secondary";
export const DIALOG_BACKDROP_CLS = "fixed inset-0 bg-slate-900/45 backdrop-blur-[2px]";
export const DIALOG_VIEWPORT_CLS = "fixed inset-0 grid place-items-center p-4";
export const DIALOG_POPUP_CLS =
  "w-full rounded-lg border border-surface-border bg-surface-card p-6 text-text-primary shadow-xl";
export const FIELD_ERROR_CLS = "block text-small text-sync-error";

export const ModalDialog = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  props: {
    readonly onClose: M;
    readonly maxWidthClass?: string;
    readonly children: (dialog: Component.Headless.Parts<typeof Dialog>) => C;
  },
) =>
  Dialog(h, {
    props: { open: true },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => props.onClose,
      Settled: () => undefined,
    },
    view: (dialog) =>
      dialog
        .portal(h.div)
        ?.children(
          dialog.backdrop(h.div.class(DIALOG_BACKDROP_CLS)),
          dialog
            .viewport(h.div.class(DIALOG_VIEWPORT_CLS))
            .children(
              dialog
                .popup(h.div.class(DIALOG_POPUP_CLS, props.maxWidthClass ?? "max-w-[400px]"))
                .children(props.children(dialog)),
            ),
        ) ?? View.text(""),
  });

export const FieldInput = <M>(
  h: Html.H<M>,
  props: {
    readonly key: string;
    readonly label: string;
    readonly value: string;
    readonly field: Validation.Field<unknown>;
    readonly error: string | null;
    readonly attrs: Readonly<Record<string, string>>;
    readonly extraInputClass?: string;
    readonly initialFocusDialog?: Component.Headless.Parts<typeof Dialog>;
    readonly onInput: (value: string) => M;
    readonly onBlur: M;
  },
) =>
  Field(h, {
    key: props.key,
    props: fieldValidationProps(props.field),
    view: (field) => {
      const control = field
        .control(h.input)
        .attrs(props.attrs)
        .class(
          INPUT_BASE_CLS,
          props.extraInputClass ?? "",
          props.error !== null ? "border-sync-error" : "border-action-secondary-border",
        )
        .value(props.value)
        .on("input", ({ value }) => props.onInput(value))
        .on("blur", props.onBlur);
      return field
        .root(h.div.class("space-y-1"))
        .children(
          field.label(h.label.class("block", LABEL_TEXT_CLS)).children(props.label),
          props.initialFocusDialog ? props.initialFocusDialog.initialFocus(control) : control,
          field.error(h.span.class(FIELD_ERROR_CLS))?.children(props.error),
        );
    },
  });

export const AlertBanner = <M>(h: Html.H<M>, message: string | null, extraClass = "") =>
  message !== null &&
  h.div
    .attr("role", "alert")
    .class(
      "rounded-md border border-sync-error-border bg-sync-error-bg px-3 py-2 text-small text-sync-error",
      extraClass,
    )
    .children(message);

export const FieldError = <M>(h: Html.H<M>, error: string | null) =>
  error !== null &&
  h.span.attr("role", "alert").class("block text-small text-sync-error").children(error);

export const TextField = <M>(
  h: Html.H<M>,
  props: {
    readonly label: string;
    readonly value: string;
    readonly error: string | null;
    readonly attrs: Readonly<Record<string, string>>;
    readonly extraInputClass?: string;
    readonly onInput: (value: string) => M;
    readonly onBlur: M;
  },
) =>
  h.div.class("space-y-1").children(
    h.label.class("block space-y-1").children(
      h.span.class(LABEL_TEXT_CLS).children(props.label),
      h.input
        .attrs({
          ...props.attrs,
          "aria-invalid": props.error !== null ? "true" : "false",
        })
        .class(
          INPUT_BASE_CLS,
          props.extraInputClass ?? "",
          props.error !== null ? "border-sync-error" : "border-action-secondary-border",
        )
        .value(props.value)
        .on("input", ({ value }) => props.onInput(value))
        .on("blur", props.onBlur),
    ),
    FieldError(h, props.error),
  );

export const DialogFooter = <M>(
  h: Html.H<M>,
  props: {
    readonly cancelLabel: string;
    readonly onCancel: M;
    readonly submitLabel: string;
    readonly onSubmitClick?: M;
    readonly marginTopClass?: string;
  },
) => {
  const submitBtn =
    props.onSubmitClick !== undefined
      ? h.button
          .attr("type", "button")
          .class(PRIMARY_BTN_CLS)
          .on("click", props.onSubmitClick)
          .children(props.submitLabel)
      : h.button.attr("type", "submit").class(PRIMARY_BTN_CLS).children(props.submitLabel);

  return h.div
    .class("flex justify-end gap-2", props.marginTopClass ?? "mt-5")
    .children(
      h.button
        .attr("type", "button")
        .class(SECONDARY_BTN_CLS)
        .on("click", props.onCancel)
        .children(props.cancelLabel),
      submitBtn,
    );
};
