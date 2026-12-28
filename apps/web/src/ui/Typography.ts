import type { Html } from "@effect/ui/html";
import type { UiChildren } from "#/ui/tokens.ts";

export type TextTone =
  | "primary"
  | "secondary"
  | "tertiary"
  | "inverse"
  | "link"
  | "credit"
  | "debt"
  | "warning"
  | "error"
  | "info";

export type TextVariant = "display" | "title" | "body" | "small";
export type TextWeight = "normal" | "medium" | "semibold" | "bold";

const variantClass = (variant: TextVariant): string => {
  switch (variant) {
    case "display":
      return "text-display leading-[1.15] tracking-tight";
    case "title":
      return "text-title tracking-tight";
    case "body":
      return "text-body";
    case "small":
      return "text-small";
  }
};

const weightClass = (weight: TextWeight | undefined): string => {
  switch (weight) {
    case "normal":
      return "font-normal";
    case "medium":
      return "font-medium";
    case "semibold":
      return "font-semibold";
    case "bold":
      return "font-bold";
    case undefined:
      return "";
  }
};

const textToneClass = (tone: TextTone): string => {
  switch (tone) {
    case "primary":
      return "text-text-primary";
    case "secondary":
      return "text-text-secondary";
    case "tertiary":
      return "text-text-tertiary";
    case "inverse":
      return "text-text-inverse";
    case "link":
      return "text-text-link";
    case "credit":
      return "text-money-credit";
    case "debt":
      return "text-money-debt";
    case "warning":
      return "text-sync-pending";
    case "error":
      return "text-sync-error";
    case "info":
      return "text-bank-private-accent";
  }
};

export interface TextProps<C> {
  readonly as?: "span" | "p" | "div" | "strong" | undefined;
  readonly variant?: TextVariant | undefined;
  readonly weight?: TextWeight | undefined;
  readonly tone?: TextTone | undefined;
  readonly tabular?: boolean | undefined;
  readonly truncate?: boolean | undefined;
  readonly nowrap?: boolean | undefined;
  readonly className?: string | undefined;
  readonly children: C;
}

export const Text = <M, R = never>(h: Html.H<M>, props: TextProps<UiChildren<M, R>>) => {
  const cls = [
    variantClass(props.variant ?? "body"),
    weightClass(props.weight),
    textToneClass(props.tone ?? "primary"),
    props.tabular ? "tabular-nums lining-nums" : "",
    props.truncate ? "truncate" : "",
    props.nowrap ? "whitespace-nowrap" : "",
    props.className ?? "",
  ];

  switch (props.as ?? "span") {
    case "p":
      return h.p.class(...cls).children(props.children);
    case "div":
      return h.div.class(...cls).children(props.children);
    case "strong":
      return h.strong.class(...cls).children(props.children);
    case "span":
      return h.span.class(...cls).children(props.children);
  }
};

export interface HeadingProps<C> {
  readonly level?: 1 | 2 | 3 | 4 | undefined;
  /** Takes the focus after a navigation, so the keyboard and screen readers start at the new page. */
  readonly autoFocus?: boolean | undefined;
  readonly variant?: Extract<TextVariant, "display" | "title" | "body"> | undefined;
  readonly weight?: Extract<TextWeight, "semibold" | "bold"> | undefined;
  readonly tone?: TextTone | undefined;
  readonly className?: string | undefined;
  readonly children: C;
}

export const Heading = <M, R = never>(h: Html.H<M>, props: HeadingProps<UiChildren<M, R>>) => {
  const level = props.level ?? 2;
  const variant = props.variant ?? (level === 1 ? "title" : "body");
  const defaultWeight = level === 2 && variant === "body" ? "semibold" : "bold";
  const weight = props.weight ?? defaultWeight;
  const cls = [
    variantClass(variant),
    weightClass(weight),
    textToneClass(props.tone ?? "primary"),
    props.className ?? "",
  ];

  switch (level) {
    case 1:
      return props.autoFocus
        ? h.h1
            .attrs({ autofocus: "", tabindex: "-1" })
            .class(...cls, "focus:outline-none")
            .children(props.children)
        : h.h1.class(...cls).children(props.children);
    case 2:
      return h.h2.class(...cls).children(props.children);
    case 3:
      return h.h3.class(...cls).children(props.children);
    case 4:
      return h.h4.class(...cls).children(props.children);
  }
};
