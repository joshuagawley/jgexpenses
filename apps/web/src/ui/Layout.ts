import type { Html } from "@effect/ui/html";
import { Separator } from "@effect/ui-kit";
import {
  type Padding,
  paddingClass,
  type Space,
  spaceGapClass,
  spaceYClass,
  type UiChildren,
} from "#/ui/tokens.ts";

export interface StackProps<C> {
  readonly as?: "div" | "section" | "main" | undefined;
  readonly gap?: Space | undefined;
  readonly align?: "stretch" | "start" | "center" | "end" | undefined;
  readonly className?: string | undefined;
  readonly children: C;
}

const stackAlignClass = (align: StackProps<unknown>["align"]): string => {
  switch (align) {
    case "start":
      return "items-start";
    case "center":
      return "items-center";
    case "end":
      return "items-end";
    case "stretch":
    case undefined:
      return "";
  }
};

export const Stack = <M, R = never>(h: Html.H<M>, props: StackProps<UiChildren<M, R>>) => {
  const cls = [
    "flex flex-col",
    spaceGapClass(props.gap ?? "md"),
    stackAlignClass(props.align),
    props.className ?? "",
  ];
  switch (props.as ?? "div") {
    case "section":
      return h.section.class(...cls).children(props.children);
    case "main":
      return h.main.class(...cls).children(props.children);
    case "div":
      return h.div.class(...cls).children(props.children);
  }
};

export interface InlineProps<C> {
  readonly gap?: Space | undefined;
  readonly align?: "center" | "start" | "end" | "baseline" | undefined;
  readonly justify?: "start" | "between" | "end" | "center" | undefined;
  readonly wrap?: boolean | undefined;
  readonly className?: string | undefined;
  readonly children: C;
}

const inlineAlignClass = (align: NonNullable<InlineProps<unknown>["align"]>): string => {
  switch (align) {
    case "start":
      return "items-start";
    case "end":
      return "items-end";
    case "baseline":
      return "items-baseline";
    case "center":
      return "items-center";
  }
};

const inlineJustifyClass = (justify: NonNullable<InlineProps<unknown>["justify"]>): string => {
  switch (justify) {
    case "between":
      return "justify-between";
    case "end":
      return "justify-end";
    case "center":
      return "justify-center";
    case "start":
      return "justify-start";
  }
};

export const Inline = <M, R = never>(h: Html.H<M>, props: InlineProps<UiChildren<M, R>>) =>
  h.div
    .class(
      "flex",
      spaceGapClass(props.gap ?? "sm"),
      inlineAlignClass(props.align ?? "center"),
      inlineJustifyClass(props.justify ?? "start"),
      props.wrap ? "flex-wrap" : "",
      props.className ?? "",
    )
    .children(props.children);

export interface DividerProps {
  readonly orientation?: "horizontal" | "vertical" | undefined;
  readonly decorative?: boolean | undefined;
  readonly spacing?: Extract<Space, "none" | "sm" | "md" | "lg"> | undefined;
  readonly className?: string | undefined;
}

const dividerSpacingClass = (
  orientation: "horizontal" | "vertical",
  spacing: NonNullable<DividerProps["spacing"]>,
): string => {
  if (spacing === "none") return "";
  if (orientation === "vertical") {
    switch (spacing) {
      case "sm":
        return "mx-2";
      case "md":
        return "mx-3";
      case "lg":
        return "mx-4";
    }
  }
  switch (spacing) {
    case "sm":
      return "my-2";
    case "md":
      return "my-3";
    case "lg":
      return "my-4";
  }
};

export const Divider = <M>(h: Html.H<M>, props: DividerProps = {}) => {
  const orientation = props.orientation ?? "horizontal";
  const base = orientation === "vertical" ? "w-px self-stretch" : "h-px w-full";
  const builder = Separator(h, {
    props: { orientation },
    element: props.decorative === false ? h.div : h.div.attr("role", "none"),
  });
  return builder.class(
    base,
    "bg-surface-hairline",
    dividerSpacingClass(orientation, props.spacing ?? "none"),
    props.className ?? "",
  );
};

export interface CardProps<C> {
  readonly as?: "div" | "section" | "article" | undefined;
  readonly padding?: Padding | undefined;
  readonly overflowHidden?: boolean | undefined;
  readonly elevated?: boolean | undefined;
  readonly className?: string | undefined;
  readonly children: C;
}

export const Card = <M, R = never>(h: Html.H<M>, props: CardProps<UiChildren<M, R>>) => {
  const cls = [
    "rounded-lg border border-surface-border bg-surface-card",
    paddingClass(props.padding ?? "lg"),
    props.overflowHidden ? "overflow-hidden" : "",
    props.elevated ? "shadow-sm" : "",
    props.className ?? "",
  ];
  switch (props.as ?? "div") {
    case "section":
      return h.section.class(...cls).children(props.children);
    case "article":
      return h.article.class(...cls).children(props.children);
    case "div":
      return h.div.class(...cls).children(props.children);
  }
};

export interface CardHeaderProps<T, A> {
  readonly title: T;
  readonly action?: A | undefined;
  readonly compact?: boolean | undefined;
  readonly className?: string | undefined;
}

export const CardHeader = <M, R = never>(
  h: Html.H<M>,
  props: CardHeaderProps<UiChildren<M, R>, UiChildren<M, R>>,
) =>
  h.div
    .class(
      "flex flex-wrap items-center justify-between gap-3 border-b border-surface-border",
      props.compact ? "px-4 py-3" : "px-4 py-4 lg:px-6",
      props.className ?? "",
    )
    .children(
      // The actions move under the title once it would have less room than this.
      h.div.class("min-w-0 flex-[1_1_8rem]").children(props.title),
      props.action ?? false,
    );

export interface CenteredPageProps<C> {
  readonly gap?: Space | undefined;
  readonly maxWidthClass?: string | undefined;
  readonly className?: string | undefined;
  readonly children: C;
}

export const CenteredPage = <M, R = never>(
  h: Html.H<M>,
  props: CenteredPageProps<UiChildren<M, R>>,
) =>
  h.div
    .class(
      "grid min-h-screen place-items-center bg-surface-canvas pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))]",
      props.className ?? "",
    )
    .children(
      Card(h, {
        elevated: true,
        padding: "lg",
        className: [
          "w-full",
          props.maxWidthClass ?? "max-w-[380px]",
          spaceYClass(props.gap ?? "lg"),
        ]
          .filter(Boolean)
          .join(" "),
        children: props.children,
      }),
    );
