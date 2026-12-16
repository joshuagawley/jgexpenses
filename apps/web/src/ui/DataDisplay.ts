import type { Html } from "@effect/ui/html";
import { Avatar as KitAvatar } from "@effect/ui-kit";
import { FOCUS_RING_CLS, type Size, type UiChildren } from "#/ui/tokens.ts";

export interface AvatarProps {
  readonly initials: string;
  readonly src?: string | undefined;
  readonly alt?: string | undefined;
  readonly size?: Size | undefined;
  readonly className?: string | undefined;
}

const avatarSizeClass = (size: Size): string => {
  switch (size) {
    case "sm":
      return "h-7 w-7";
    case "md":
      return "h-[34px] w-[34px]";
    case "lg":
      return "h-10 w-10";
  }
};

export const Avatar = <M>(h: Html.H<M>, props: AvatarProps) => {
  const baseCls = [
    "grid shrink-0 place-items-center overflow-hidden rounded-full border border-surface-border bg-surface-subtle text-small font-semibold text-text-tertiary",
    avatarSizeClass(props.size ?? "md"),
    props.className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  if (props.src === undefined) {
    return h.span.class(baseCls).children(props.initials);
  }

  return KitAvatar(h, {
    props: { src: props.src },
    view: (avatar) =>
      avatar
        .root(h.span.class(baseCls))
        .children(
          avatar.image(
            h.img.attr("alt", props.alt ?? props.initials).class("h-full w-full object-cover"),
          ),
          avatar.fallback(h.span)?.children(props.initials),
        ),
  });
};

export interface KeyValueRowProps<V> {
  readonly label: string;
  readonly value: V;
  readonly tone?: "default" | "credit" | "debt" | undefined;
  readonly size?: "sm" | "md" | undefined;
  readonly boldValue?: boolean | undefined;
  readonly tabular?: boolean | undefined;
  readonly className?: string | undefined;
}

const keyValueToneClass = (
  tone: NonNullable<KeyValueRowProps<unknown>["tone"]>,
): { readonly label: string; readonly value: string } => {
  switch (tone) {
    case "credit":
      return { label: "text-money-credit font-medium", value: "text-money-credit" };
    case "debt":
      return { label: "text-money-debt font-medium", value: "text-money-debt" };
    case "default":
      return { label: "text-text-secondary", value: "text-text-primary" };
  }
};

export const KeyValueRow = <M, R = never>(
  h: Html.H<M>,
  props: KeyValueRowProps<UiChildren<M, R>>,
) => {
  const toneCls = keyValueToneClass(props.tone ?? "default");
  const sizeCls = props.size === "sm" ? "text-small" : "text-body";
  const valueWeight = props.boldValue === false ? "font-medium" : "font-semibold";

  return h.div
    .class(
      "flex items-center justify-between gap-3",
      sizeCls,
      props.tabular === false ? "" : "tabular-nums",
      props.className ?? "",
    )
    .children(
      h.span.class("min-w-0 truncate", toneCls.label).children(props.label),
      h.span.class("shrink-0", valueWeight, toneCls.value).children(props.value),
    );
};

export interface StatProps {
  readonly label: string;
  readonly value: string;
  readonly size?: "md" | "lg" | "display" | undefined;
  readonly tone?: "primary" | "secondary" | "credit" | "debt" | undefined;
  readonly align?: "left" | "right" | undefined;
  readonly className?: string | undefined;
}

const statSizeClass = (size: NonNullable<StatProps["size"]>): string => {
  switch (size) {
    case "md":
      return "text-title leading-[1.15]";
    case "lg":
      return "text-2xl leading-[1.15]";
    case "display":
      return "text-display leading-[1.15]";
  }
};

const statToneClass = (tone: NonNullable<StatProps["tone"]>): string => {
  switch (tone) {
    case "primary":
      return "text-text-primary";
    case "secondary":
      return "text-text-secondary";
    case "credit":
      return "text-money-credit";
    case "debt":
      return "text-money-debt";
  }
};

export const Stat = <M>(h: Html.H<M>, props: StatProps) =>
  h.div
    .class(props.align === "right" ? "text-right" : "", props.className ?? "")
    .children(
      h.div.class("text-small text-text-secondary").children(props.label),
      h.div
        .class(
          "mt-0.5 font-bold tracking-tight tabular-nums",
          statSizeClass(props.size ?? "display"),
          statToneClass(props.tone ?? "primary"),
        )
        .children(props.value),
    );

export interface ListSectionHeaderProps {
  readonly label: string;
  readonly className?: string | undefined;
}

export const ListSectionHeader = <M>(h: Html.H<M>, props: ListSectionHeaderProps) =>
  h.div
    .class(
      "border-b border-surface-hairline bg-surface-canvas px-4 py-1.5 text-small font-semibold text-text-secondary lg:px-6",
      props.className ?? "",
    )
    .children(props.label);

export interface SettingRowProps<C> {
  readonly title: string;
  readonly description?: string | undefined;
  readonly control: C;
  readonly className?: string | undefined;
}

export const SettingRow = <M, R = never>(h: Html.H<M>, props: SettingRowProps<UiChildren<M, R>>) =>
  h.div
    .class(
      "flex flex-col gap-3 px-4 py-5 sm:flex-row sm:items-center sm:justify-between lg:px-6",
      props.className ?? "",
    )
    .children(
      h.div.children(
        h.div.class("text-body font-semibold text-text-primary").children(props.title),
        props.description !== undefined &&
          h.div.class("mt-0.5 text-small text-text-secondary").children(props.description),
      ),
      props.control,
    );

export interface HoverCardProps<T, C> {
  readonly trigger: T;
  readonly content: C;
  readonly side?: "left" | "right" | undefined;
  readonly widthClass?: string | undefined;
  readonly triggerClassName?: string | undefined;
  readonly contentClassName?: string | undefined;
}

export const HoverCard = <M, R1 = never, R2 = never>(
  h: Html.H<M>,
  props: HoverCardProps<UiChildren<M, R1>, UiChildren<M, R2>>,
) => {
  const sideCls =
    props.side === "right"
      ? "left-[calc(100%+14px)] -translate-x-1 group-hover/bal:translate-x-0 group-focus-within/bal:translate-x-0"
      : "right-[calc(100%+14px)] translate-x-1 group-hover/bal:translate-x-0 group-focus-within/bal:translate-x-0";

  return h.div
    .attr("tabindex", "0")
    .class(
      "group/bal relative rounded-md transition-colors",
      FOCUS_RING_CLS,
      props.triggerClassName ?? "",
    )
    .children(
      props.trigger,
      h.div
        .attr("role", "tooltip")
        .class(
          "pointer-events-none invisible absolute top-1/2 z-30 -translate-y-1/2 rounded-lg border border-surface-border bg-surface-popover p-4 text-text-inverse opacity-0 shadow-xl transition-all duration-150 group-hover/bal:visible group-hover/bal:opacity-100 group-focus-within/bal:visible group-focus-within/bal:opacity-100",
          props.widthClass ?? "w-[268px]",
          sideCls,
          props.contentClassName ?? "",
        )
        .children(props.content),
    );
};
