import type { Html } from "@effect/ui/html";

export const INPUT_BASE_CLS =
  "w-full rounded-md border bg-surface-input px-3 py-2 text-body text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring";
export const SELECT_CLS =
  "w-full rounded-md border border-action-secondary-border bg-surface-input px-3 py-2 text-body text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring";
export const PRIMARY_BTN_CLS =
  "rounded-md bg-action-primary px-3.5 py-2 text-body font-semibold text-text-inverse hover:bg-action-primary-hover";
export const SECONDARY_BTN_CLS =
  "rounded-md border border-action-secondary-border bg-action-secondary-bg px-3 py-2 text-body font-medium text-text-primary hover:bg-surface-canvas";
export const LABEL_TEXT_CLS = "text-small font-semibold text-text-secondary";

export const modalDialog = <M>(
  h: Html.H<M>,
  titleId: string,
  onCancel: M,
  maxWidthClass = "max-w-[400px]",
) =>
  h.dialog
    .modal(true)
    .attr("aria-labelledby", titleId)
    .class(
      "m-auto w-[calc(100%-2rem)] rounded-lg border border-surface-border bg-surface-card p-6 text-text-primary shadow-xl",
      maxWidthClass,
    )
    .on("cancel", onCancel);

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
