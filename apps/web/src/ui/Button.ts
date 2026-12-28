import type { Html } from "@effect/ui/html";
import { type ButtonElement, Button as KitButton } from "@effect/ui-kit";
import { FOCUS_RING_CLS, type Size, TOUCH_TARGET_CLS, type UiChildren } from "#/ui/tokens.ts";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "link" | "danger";
export type ButtonSize = Size;

const variantClass = (variant: ButtonVariant): string => {
  switch (variant) {
    case "primary":
      return "rounded-md bg-action-primary font-semibold text-text-inverse hover:bg-action-primary-hover disabled:cursor-default disabled:opacity-50";
    case "secondary":
      return "rounded-md border border-action-secondary-border bg-action-secondary-bg font-medium text-text-primary hover:bg-surface-canvas disabled:cursor-default disabled:opacity-45";
    case "ghost":
      return "rounded-md font-medium text-text-secondary hover:bg-surface-subtle hover:text-text-primary disabled:cursor-default disabled:opacity-50";
    case "link":
      return "font-semibold text-text-link hover:underline disabled:cursor-default disabled:opacity-50";
    case "danger":
      return "rounded-md border border-sync-error-border bg-sync-error-bg font-semibold text-sync-error hover:opacity-90 disabled:cursor-default disabled:opacity-50";
  }
};

const sizeClass = (variant: ButtonVariant, size: ButtonSize): string => {
  if (variant === "link") {
    return size === "sm" ? "text-small" : "text-body";
  }
  switch (size) {
    case "sm":
      return "px-2.5 py-1.5 text-small";
    case "md":
      return variant === "secondary" ? "px-3 py-2 text-body" : "px-3.5 py-2 text-body";
    case "lg":
      return "px-4 py-2.5 text-body";
  }
};

const touchTargetClass = (touchTarget: boolean | "always" | undefined): string => {
  if (touchTarget === "always") return "min-h-[44px]";
  if (touchTarget === true) return "min-h-[44px] sm:min-h-0";
  return "";
};

export interface ButtonStyleOptions {
  readonly variant?: ButtonVariant | undefined;
  readonly size?: ButtonSize | undefined;
  readonly fullWidth?: boolean | undefined;
  readonly touchTarget?: boolean | "always" | undefined;
  readonly className?: string | undefined;
}

export const buttonClasses = (opts: ButtonStyleOptions = {}): string => {
  const variant = opts.variant ?? "secondary";
  const size = opts.size ?? "md";
  return [
    "inline-flex items-center justify-center gap-1.5 transition-colors",
    FOCUS_RING_CLS,
    TOUCH_TARGET_CLS,
    variantClass(variant),
    sizeClass(variant, size),
    opts.fullWidth ? "w-full" : "",
    touchTargetClass(opts.touchTarget),
    opts.className ?? "",
  ]
    .filter(Boolean)
    .join(" ");
};

export interface ButtonProps<M, C, R = never> extends ButtonStyleOptions {
  readonly type?: "button" | "submit" | "reset" | undefined;
  readonly disabled?: boolean | undefined;
  readonly focusableWhenDisabled?: boolean | undefined;
  readonly ariaLabel?: string | undefined;
  readonly element?: ButtonElement<M, R> | undefined;
  readonly onPress?: NoInfer<M> | undefined;
  readonly children: C;
}

export const Button = <M, RChild = never, RPart = never>(
  h: Html.H<M>,
  props: ButtonProps<M, UiChildren<M, RChild>, RPart>,
) => {
  let builder = KitButton<M, RPart>(h, {
    props: {
      type: props.type ?? "button",
      disabled: props.disabled,
      focusableWhenDisabled: props.focusableWhenDisabled,
    },
    ...(props.element !== undefined ? { element: props.element } : {}),
    ...(props.onPress !== undefined ? { onPress: props.onPress } : {}),
  }).class(buttonClasses(props));

  if (props.ariaLabel !== undefined) {
    builder = builder.attr("aria-label", props.ariaLabel);
  }
  return builder.children(props.children);
};

export interface IconButtonProps<M, C> {
  readonly ariaLabel: string;
  readonly variant?: Extract<ButtonVariant, "primary" | "secondary" | "ghost"> | undefined;
  readonly size?: ButtonSize | undefined;
  readonly rounded?: "md" | "full" | undefined;
  readonly touchTarget?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly focusableWhenDisabled?: boolean | undefined;
  readonly onPress?: NoInfer<M> | undefined;
  readonly className?: string | undefined;
  readonly children: C;
}

const iconSizeClass = (size: NonNullable<IconButtonProps<unknown, unknown>["size"]>): string => {
  switch (size) {
    case "sm":
      return "h-[30px] w-[30px] text-body";
    case "md":
      return "h-[34px] w-[34px] text-title leading-none";
    case "lg":
      return "h-10 w-10 text-title leading-none";
  }
};

export const IconButton = <M, R = never>(
  h: Html.H<M>,
  props: IconButtonProps<M, UiChildren<M, R>>,
) => {
  const variant = props.variant ?? "primary";
  const size = props.size ?? "md";
  const rounded = props.rounded === "md" ? "rounded-md" : "rounded-full";

  const visual = h.span
    .class(
      "grid place-items-center transition-colors",
      rounded,
      iconSizeClass(size),
      variantClass(variant),
      props.className ?? "",
    )
    .children(props.children);

  return KitButton<M>(h, {
    props: {
      type: "button",
      disabled: props.disabled,
      focusableWhenDisabled: props.focusableWhenDisabled,
    },
    ...(props.onPress !== undefined ? { onPress: props.onPress } : {}),
  })
    .attr("aria-label", props.ariaLabel)
    .class(
      "grid place-items-center",
      props.touchTarget === false ? "" : "h-[44px] w-[44px]",
      FOCUS_RING_CLS,
    )
    .children(visual);
};
