import type { Html } from "@effect/ui/html";
import { Avatar as KitAvatar, Tooltip } from "@effect/ui-kit";
import type { TextTone } from "#/ui/Typography.ts";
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
      props.tabular === false ? "" : "tabular-nums lining-nums",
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
  readonly tone?: Extract<TextTone, "primary" | "secondary" | "credit" | "debt"> | undefined;
  readonly align?: "left" | "right" | undefined;
  readonly className?: string | undefined;
}

const statSizeClass = (size: NonNullable<StatProps["size"]>): string => {
  switch (size) {
    case "md":
      return "text-title leading-[1.15]";
    case "lg":
      return "text-title leading-[1.15]";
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
          "mt-0.5 font-bold tracking-tight tabular-nums lining-nums",
          statSizeClass(props.size ?? "display"),
          statToneClass(props.tone ?? "primary"),
        )
        .children(props.value),
    );

export interface ListSectionHeaderProps {
  readonly id?: string | undefined;
  readonly label: string;
  readonly className?: string | undefined;
}

export const ListSectionHeader = <M>(h: Html.H<M>, props: ListSectionHeaderProps) =>
  (props.id !== undefined ? h.h2.attr("id", props.id) : h.h2)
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
        h.h2.class("text-body font-semibold text-text-primary").children(props.title),
        props.description !== undefined &&
          h.div.class("mt-0.5 text-small text-text-secondary").children(props.description),
      ),
      props.control,
    );

export interface HoverCardProps<M, T, C> {
  readonly key?: string | undefined;
  readonly open: boolean;
  readonly onOpen: M;
  readonly onClose: M;
  readonly ariaLabel?: string | undefined;
  readonly trigger: T;
  readonly content: C;
  readonly side?: "left" | "right" | undefined;
  readonly widthClass?: string | undefined;
  readonly triggerClassName?: string | undefined;
  readonly contentClassName?: string | undefined;
}

/**
 * Shows more about its trigger on hover, keyboard focus or tap. Escape closes it, it flips to
 * stay on screen, and screen readers get the content as the trigger's description.
 */
export const HoverCard = <M, R1 = never, R2 = never>(
  h: Html.H<M>,
  props: HoverCardProps<M, UiChildren<M, R1>, UiChildren<M, R2>>,
) =>
  Tooltip(h, {
    ...(props.key !== undefined ? { key: props.key } : {}),
    props: {
      open: props.open,
      delay: 100,
      closeOnClick: false,
      describesTrigger: true,
      side: props.side ?? "left",
      sideOffset: 14,
    },
    onEmit: {
      RequestedOpen: () => props.onOpen,
      RequestedClose: () => props.onClose,
    },
    view: (tooltip) =>
      h.div.children(
        tooltip
          .trigger(
            (props.ariaLabel !== undefined
              ? h.button.attr("aria-label", props.ariaLabel)
              : h.button
            )
              .attr("type", "button")
              .class(
                "w-full rounded-md text-left transition-colors",
                FOCUS_RING_CLS,
                props.triggerClassName ?? "",
              )
              // A touch screen has no hover, so a tap toggles it too.
              .on("click", props.open ? props.onClose : props.onOpen),
          )
          .children(props.trigger),
        tooltip
          .positioner(h.div.class("m-0 overflow-visible border-0 bg-transparent p-0"))
          .children(
            tooltip
              .popup(
                h.div.class(
                  "rounded-lg border border-surface-border bg-surface-popover p-4 shadow-xl",
                  props.widthClass ?? "w-[16.75rem]",
                  props.contentClassName ?? "",
                ),
              )
              // Dark in both themes, so its content takes the dark theme's colours.
              .children(h.div.attr("data-theme", "dark").children(props.content)),
          ),
      ),
  });
