import type { Html } from "@effect/ui/html";
import { NavigationLinks } from "@effect/ui-kit";
import { FOCUS_RING_CLS, FOCUS_RING_INSET_CLS, type UiNode } from "#/ui/tokens.ts";

const NAV_LINK_BASE_CLS = `flex w-full items-center rounded-md border px-2.5 py-2 text-left text-body transition-colors pointer-coarse:min-h-[44px] ${FOCUS_RING_CLS}`;

const navLinkStateClass = (active: boolean): string =>
  active
    ? "border-surface-border bg-surface-card font-semibold text-text-primary shadow-[inset_3px_0_0_var(--color-focus-ring)]"
    : "border-transparent font-medium text-text-secondary hover:bg-surface-subtle hover:text-text-primary";

interface NavItem<M> {
  readonly href: string;
  readonly label: string;
  readonly active: boolean;
  readonly badge?: UiNode<M> | undefined;
}

interface NavProps<Item> {
  readonly key: string;
  readonly ariaLabel: string;
  readonly items: readonly Item[];
  readonly className?: string | undefined;
}

export interface NavListItem<M> extends NavItem<M> {
  readonly key?: string | undefined;
  readonly leading?: UiNode<M> | undefined;
}

export interface NavListProps<M> extends NavProps<NavListItem<M>> {
  readonly as?: "nav" | "div" | undefined;
  readonly ariaLabelledBy?: string | undefined;
}

const renderNavLinkContent = <M>(h: Html.H<M>, item: NavListItem<M>) => {
  const labelSpan = h.span.class("truncate").children(item.label);
  if (item.badge !== undefined) {
    return [
      h.span.class("flex min-w-0 items-center gap-2.5").children(item.leading ?? false, labelSpan),
      item.badge,
    ];
  }
  return [item.leading ?? false, labelSpan];
};

const navLinkClass = <M>(item: NavListItem<M>) => [
  NAV_LINK_BASE_CLS,
  item.badge !== undefined ? "justify-between" : "gap-2.5",
  navLinkStateClass(item.active),
];

export const NavList = <M>(h: Html.H<M>, props: NavListProps<M>) => {
  if (props.as === "div") {
    const listAttrs =
      props.ariaLabelledBy !== undefined
        ? { "aria-labelledby": props.ariaLabelledBy }
        : { "aria-label": props.ariaLabel };
    return h.div.class(props.className ?? "").children(
      h.ul
        .attrs(listAttrs)
        .class("flex flex-col gap-0.5")
        .children(
          ...props.items.map((item) => {
            const li = item.key !== undefined ? h.li.key(item.key) : h.li;
            const link = h.a
              .attr("href", item.href)
              .attrs({
                "aria-current": item.active ? "page" : undefined,
                "data-active": item.active ? "" : undefined,
              })
              .class(...navLinkClass(item));
            return li.children(link.children(...renderNavLinkContent(h, item)));
          }),
        ),
    );
  }

  return NavigationLinks(h, {
    key: props.key,
    props: { orientation: "vertical" },
    view: (navigationLinks) =>
      navigationLinks
        .root(h.nav.attr("aria-label", props.ariaLabel).class(props.className ?? ""))
        .children(
          navigationLinks.list(h.ul.class("flex flex-col gap-0.5")).children(
            props.items.map((item) => {
              const li = item.key !== undefined ? h.li.key(item.key) : h.li;
              const link = navigationLinks.link({
                element: h.a.attr("href", item.href).class(...navLinkClass(item)),
                active: item.active,
              });
              return navigationLinks
                .item(li)
                .children(link.children(...renderNavLinkContent(h, item)));
            }),
          ),
        ),
  });
};

export interface TabBarItem<M> extends NavItem<M> {
  readonly icon: UiNode<M>;
}

export type TabBarProps<M> = NavProps<TabBarItem<M>>;

const tabGridClass = (count: number): string => {
  switch (count) {
    case 2:
      return "grid-cols-2";
    case 3:
      return "grid-cols-3";
    case 5:
      return "grid-cols-5";
    default:
      return "grid-cols-4";
  }
};

export const TabBar = <M>(h: Html.H<M>, props: TabBarProps<M>) =>
  NavigationLinks(h, {
    key: props.key,
    props: { orientation: "horizontal" },
    view: (navigationLinks) =>
      navigationLinks
        .root(
          h.nav
            .attr("aria-label", props.ariaLabel)
            .class(
              "fixed right-0 bottom-0 left-0 z-20 border-t border-surface-border bg-surface-card pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] lg:hidden",
              props.className ?? "",
            ),
        )
        .children(
          navigationLinks.list(h.ul.class("grid h-16", tabGridClass(props.items.length))).children(
            props.items.map((item) =>
              navigationLinks.item(h.li.class("flex")).children(
                navigationLinks
                  .link({
                    element: h.a
                      .attr("href", item.href)
                      .class(
                        "flex w-full flex-col items-center justify-center gap-1 text-small",
                        FOCUS_RING_INSET_CLS,
                        item.active
                          ? "font-semibold text-text-link shadow-[inset_0_2px_0_var(--color-focus-ring)]"
                          : "font-medium text-text-secondary",
                      ),
                    active: item.active,
                  })
                  .children(
                    item.badge !== undefined
                      ? h.span.class("relative inline-flex").children(item.icon, item.badge)
                      : item.icon,
                    h.span.children(item.label),
                  ),
              ),
            ),
          ),
        ),
  });
