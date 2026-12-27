import type { Component } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import type { ToastProvider } from "@effect/ui-kit";
import { messages } from "#/i18n/index.ts";
import {
  FOCUS_RING_CLS,
  TOUCH_TARGET_CLS,
  type Tone,
  toneDotClass,
  toneSurfaceClass,
  toneTextClass,
  type UiChildren,
} from "#/ui/tokens.ts";

export interface BadgeProps<C> {
  readonly tone?: Tone | undefined;
  readonly size?: "xs" | "sm" | "md" | undefined;
  readonly tabular?: boolean | undefined;
  readonly className?: string | undefined;
  readonly children: C;
}

const badgeSizeClass = (size: NonNullable<BadgeProps<unknown>["size"]>): string => {
  switch (size) {
    case "xs":
      return "min-w-[1.125rem] px-1.5 text-[0.6875rem] leading-tight";
    case "sm":
      return "px-2 py-0.5 text-small";
    case "md":
      return "px-2.5 py-1 text-small";
  }
};

export const Badge = <M, R = never>(h: Html.H<M>, props: BadgeProps<UiChildren<M, R>>) =>
  h.span
    .class(
      "inline-flex items-center justify-center rounded-pill border font-semibold",
      toneSurfaceClass(props.tone ?? "neutral"),
      badgeSizeClass(props.size ?? "sm"),
      props.tabular ? "tabular-nums" : "",
      props.className ?? "",
    )
    .children(props.children);

export interface StatusDotProps {
  readonly tone?: Tone | undefined;
  readonly label: string;
  readonly truncate?: boolean | undefined;
  readonly nowrap?: boolean | undefined;
  readonly className?: string | undefined;
}

export const StatusDot = <M>(h: Html.H<M>, props: StatusDotProps) => {
  const tone = props.tone ?? "warning";
  return h.span
    .class(
      "inline-flex min-w-0 items-center gap-1.5 text-small font-medium",
      toneTextClass(tone),
      props.nowrap ? "whitespace-nowrap" : "",
      props.className ?? "",
    )
    .children(
      h.span.class("h-1.5 w-1.5 shrink-0 rounded-full", toneDotClass(tone)),
      h.span.class(props.truncate ? "truncate" : "").children(props.label),
    );
};

export interface AlertProps<C> {
  readonly tone?: Tone | undefined;
  readonly message?: string | null | undefined;
  readonly children?: C | undefined;
  readonly role?: "alert" | "status" | "none" | undefined;
  readonly className?: string | undefined;
}

export const Alert = <M, R = never>(h: Html.H<M>, props: AlertProps<UiChildren<M, R>>) => {
  if (props.children === undefined && (props.message === null || props.message === undefined)) {
    return false;
  }
  const tone = props.tone ?? "danger";
  const role = props.role ?? (tone === "danger" ? "alert" : "none");
  const base = h.div.class(
    "rounded-md border px-3 py-2 text-small",
    toneSurfaceClass(tone),
    props.className ?? "",
  );
  const el = role === "none" ? base : base.attr("role", role);
  if (props.children !== undefined) {
    return el.children(props.children);
  }
  return el.children(props.message ?? false);
};

export interface EmptyStateProps<A> {
  readonly title?: string | undefined;
  readonly message: string;
  readonly action?: A | undefined;
  readonly compact?: boolean | undefined;
  readonly className?: string | undefined;
}

export const EmptyState = <M, R = never>(h: Html.H<M>, props: EmptyStateProps<UiChildren<M, R>>) =>
  h.div
    .class(
      "space-y-3 text-center",
      props.compact ? "px-4 py-8" : "px-6 py-12",
      props.className ?? "",
    )
    .children(
      props.title !== undefined &&
        h.div.class("text-body font-semibold text-text-primary").children(props.title),
      h.p.class("text-body text-text-secondary").children(props.message),
      props.action ?? false,
    );

export interface ToastAction<M> {
  readonly label: string;
  readonly onPress: M;
}

export interface ToastViewportProps<M> {
  readonly provider: Component.Headless.Parts<typeof ToastProvider>;
  readonly dismissLabel?: string | undefined;
  /** The button a toast offers besides Dismiss, chosen by its `id`. */
  readonly actionFor?: ((toastId: string) => ToastAction<M> | undefined) | undefined;
  readonly className?: string | undefined;
}

const toastToneClass = (type: string | undefined): string => {
  switch (type) {
    case "success":
      return toneSurfaceClass("success");
    case "warning":
      return toneSurfaceClass("warning");
    case "info":
      return toneSurfaceClass("info");
    default:
      return toneSurfaceClass("danger");
  }
};

const TOAST_BUTTON_CLS = `shrink-0 rounded-sm font-semibold hover:underline ${FOCUS_RING_CLS} ${TOUCH_TARGET_CLS}`;

export const ToastViewport = <M>(h: Html.H<M>, props: ToastViewportProps<M>) => {
  const { provider } = props;
  const dismissLabel = props.dismissLabel ?? messages.actions.dismiss;
  return provider
    .viewport(
      h.div.class(
        // `top-auto` undoes the browser's `inset: 0` for popovers, which would pin toasts to the top,
        // and `w-auto` its shrink-to-fit width.
        "fixed top-auto right-[max(1rem,env(safe-area-inset-right))] bottom-[calc(5rem+env(safe-area-inset-bottom))] left-[max(1rem,env(safe-area-inset-left))] z-50 w-auto m-0 flex flex-col gap-2 overflow-visible border-0 bg-transparent p-0 sm:left-auto sm:w-[360px] lg:bottom-4",
        props.className ?? "",
      ),
    )
    .children(
      ...provider.toasts.map((toast) => {
        const action = props.actionFor?.(toast.id);
        return provider
          .root({
            element: h.div.class(
              "flex items-center justify-between gap-3 rounded-lg border px-4 py-3 text-small shadow-lg",
              toastToneClass(toast.type),
            ),
            toast,
          })
          .children(
            provider
              .content({ element: h.div.class("min-w-0 flex-1"), toast })
              .children(
                toast.title !== undefined &&
                  provider
                    .title({ element: h.div.class("font-medium"), toast })
                    .children(toast.title),
                toast.description !== undefined &&
                  provider
                    .description({ element: h.div.class("mt-0.5 text-text-secondary"), toast })
                    .children(toast.description),
              ),
            action !== undefined &&
              provider
                .action({ element: h.button.class(TOAST_BUTTON_CLS), toast })
                .on("click", action.onPress)
                .children(action.label),
            provider
              .close({
                element: h.button.attr("aria-label", dismissLabel).class(TOAST_BUTTON_CLS),
                toast,
              })
              .children(dismissLabel),
          );
      }),
    );
};
