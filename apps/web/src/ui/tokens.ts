import type { View } from "@effect/ui";

export type UiNode<M, R = never> = View.Content<M, R> | string | false | null | undefined;
export type UiChildren<M, R = never> = UiNode<M, R> | ReadonlyArray<UiNode<M, R>>;

export const FOCUS_RING_CLS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
export const FOCUS_RING_INSET_CLS =
  "focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring";
export const FOCUS_RING_TIGHT_CLS = "focus-visible:outline-2 focus-visible:outline-focus-ring";

/** Raises a control to the 44px minimum on touch screens, keeping it compact for a mouse. */
export const TOUCH_TARGET_CLS = "pointer-coarse:min-h-[44px] pointer-coarse:min-w-[44px]";

export type Tone = "neutral" | "primary" | "success" | "warning" | "danger" | "info";
export type Space = "none" | "xs" | "sm" | "sm-md" | "md" | "lg" | "xl";
/** The spaces a card can have inside it. */
export type Padding = Extract<Space, "none" | "sm" | "md" | "lg">;
export type Size = "sm" | "md" | "lg";

export const toneSurfaceClass = (tone: Tone): string => {
  switch (tone) {
    case "neutral":
      return "border-surface-border bg-surface-subtle text-text-secondary";
    case "primary":
      return "border-action-primary bg-action-primary text-text-inverse";
    case "success":
      return "border-sync-synced-border bg-sync-synced-bg text-sync-synced";
    case "warning":
      return "border-sync-pending-border bg-sync-pending-bg text-sync-pending";
    case "danger":
      return "border-sync-error-border bg-sync-error-bg text-sync-error";
    case "info":
      return "border-bank-private-border bg-bank-private-bg text-bank-private-accent";
  }
};

export const toneTextClass = (tone: Tone): string => {
  switch (tone) {
    case "neutral":
      return "text-text-secondary";
    case "primary":
      return "text-text-link";
    case "success":
      return "text-sync-synced";
    case "warning":
      return "text-sync-pending";
    case "danger":
      return "text-sync-error";
    case "info":
      return "text-bank-private-accent";
  }
};

export const toneDotClass = (tone: Tone): string => {
  switch (tone) {
    case "neutral":
      return "bg-surface-border";
    case "primary":
      return "bg-action-primary";
    case "success":
      return "bg-sync-synced";
    case "warning":
      return "bg-sync-pending";
    case "danger":
      return "bg-sync-error";
    case "info":
      return "bg-bank-private-accent";
  }
};

export const spaceGapClass = (space: Space): string => {
  switch (space) {
    case "none":
      return "gap-0";
    case "xs":
      return "gap-1";
    case "sm":
      return "gap-2";
    case "sm-md":
      return "gap-3";
    case "md":
      return "gap-4";
    case "lg":
      return "gap-6";
    case "xl":
      return "gap-8";
  }
};

export const spaceYClass = (space: Space): string => {
  switch (space) {
    case "none":
      return "space-y-0";
    case "xs":
      return "space-y-1";
    case "sm":
      return "space-y-2";
    case "sm-md":
      return "space-y-3";
    case "md":
      return "space-y-4";
    case "lg":
      return "space-y-6";
    case "xl":
      return "space-y-8";
  }
};

export const paddingClass = (space: Padding): string => {
  switch (space) {
    case "none":
      return "";
    case "sm":
      return "p-4";
    case "md":
      return "p-5";
    case "lg":
      return "p-6";
  }
};
