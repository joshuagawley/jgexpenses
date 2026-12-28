import type { Html } from "@effect/ui/html";
import { messages } from "#/i18n/index.ts";
import {
  Alert,
  Button,
  Card,
  CardHeader,
  Divider,
  Heading,
  Inline,
  Stack,
  Text,
} from "#/ui/index.ts";

const SIDEBAR_GROUP_ROWS = ["w-24", "w-28", "w-20"] as const;

const LEDGER_PLACEHOLDER_ROWS = [
  { title: "w-40", meta: "w-28", label: "w-14", amount: "w-12", tone: "bg-money-credit/25" },
  { title: "w-32", meta: "w-24", label: "w-16", amount: "w-14", tone: "bg-money-debt/25" },
  { title: "w-44", meta: "w-32", label: "w-12", amount: "w-12", tone: "bg-money-credit/25" },
  { title: "w-28", meta: "w-20", label: "w-12", amount: "w-14", tone: "bg-surface-border/70" },
  { title: "w-36", meta: "w-28", label: "w-16", amount: "w-12", tone: "bg-money-debt/25" },
] as const;

const MEMBER_PLACEHOLDER_ROWS = [
  { name: "w-28", balance: "w-24" },
  { name: "w-24", balance: "w-20" },
] as const;

export const LoadingSidebarGroups = <M>(h: Html.H<M>) =>
  h.div
    .class("flex flex-col gap-0.5")
    .children(
      ...SIDEBAR_GROUP_ROWS.map((width) =>
        h.div
          .class("flex items-center gap-2.5 rounded-md px-2.5 py-2")
          .children(
            h.span
              .class("grid h-4 w-4 shrink-0 place-items-center")
              .children(h.span.class("h-2 w-2 rounded-full bg-surface-border")),
            h.span.class("h-3.5 rounded-sm bg-surface-subtle", width),
          ),
      ),
    );

const renderMobileSummaryPlaceholder = <M>(h: Html.H<M>) =>
  Card(h, {
    padding: "none",
    overflowHidden: true,
    className: "lg:hidden",
    children: [
      Inline(h, {
        justify: "between",
        gap: "sm-md",
        className: "p-4",
        children: [
          h.div
            .class("space-y-2")
            .children(
              h.div.class("h-3 w-20 rounded-sm bg-surface-subtle"),
              h.div.class("h-8 w-28 rounded-sm bg-money-credit/25"),
            ),
          h.div.class(
            "h-11 w-24 shrink-0 rounded-md border border-surface-border bg-surface-subtle",
          ),
        ],
      }),
      h.div
        .class(
          "flex min-h-[44px] items-center justify-between border-t border-surface-hairline px-4",
        )
        .children(
          h.div.class("h-3 w-24 rounded-sm bg-surface-subtle"),
          h.div.class("h-3 w-12 rounded-sm bg-surface-subtle"),
        ),
    ],
  });

const renderLedgerPlaceholderRow = <M>(
  h: Html.H<M>,
  row: (typeof LEDGER_PLACEHOLDER_ROWS)[number],
) =>
  h.div
    .class(
      "grid min-h-[68px] grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-3 border-b border-surface-hairline px-4 py-3 last:border-b-0 lg:gap-4 lg:px-6",
    )
    .children(
      h.div
        .class("space-y-1.5")
        .children(
          h.div.class("h-3.5 w-5 rounded-sm bg-surface-subtle"),
          h.div.class("h-3 w-6 rounded-sm bg-surface-subtle"),
        ),
      h.div
        .class("min-w-0 space-y-2")
        .children(
          h.div.class("h-3.5 rounded-sm bg-surface-border/70", row.title),
          h.div.class("h-3 rounded-sm bg-surface-subtle", row.meta),
        ),
      h.div
        .class("flex shrink-0 flex-col items-end space-y-1.5")
        .children(
          h.div.class("h-3 rounded-sm bg-surface-subtle", row.label),
          h.div.class("h-3.5 rounded-sm", row.tone, row.amount),
        ),
    );

export interface LoadingMainColumnProps {
  readonly title: string;
  readonly showRightRail: boolean;
}

export const LoadingMainColumn = <M>(h: Html.H<M>, props: LoadingMainColumnProps) =>
  Stack(h, {
    as: "main",
    gap: "md",
    children: [
      props.showRightRail && renderMobileSummaryPlaceholder(h),
      Card(h, {
        as: "section",
        padding: "none",
        overflowHidden: true,
        children: [
          CardHeader(h, {
            title: Heading(h, { level: 1, children: props.title }),
            action:
              props.showRightRail &&
              h.div.class("hidden h-9 w-32 rounded-md bg-action-primary/20 lg:block"),
          }),
          h.div
            .class("border-b border-surface-hairline bg-surface-subtle/60 px-4 py-2 lg:px-6")
            .children(h.div.class("h-3 w-28 rounded-sm bg-surface-border/70")),
          ...LEDGER_PLACEHOLDER_ROWS.map((row) => renderLedgerPlaceholderRow(h, row)),
        ],
      }),
    ],
  });

export interface LoadingRightRailProps {
  readonly showRightRail: boolean;
}

export const LoadingRightRail = <M>(h: Html.H<M>, props: LoadingRightRailProps) =>
  h.aside
    .attr("aria-label", messages.balances.andDetails)
    .class("hidden flex-col gap-4 lg:sticky lg:top-8 lg:flex lg:self-start")
    .children(
      props.showRightRail &&
        Card(h, {
          padding: "lg",
          children: [
            h.div.class("mb-3 h-4 w-28 rounded-sm bg-surface-border/70"),
            h.div
              .class("space-y-2")
              .children(
                h.div.class("h-3 w-20 rounded-sm bg-surface-subtle"),
                h.div.class("h-8 w-28 rounded-sm bg-money-credit/25"),
              ),
            h.div.class(
              "mt-4 h-9 w-full rounded-md border border-surface-border bg-surface-subtle",
            ),
            Divider(h, { spacing: "lg" }),
            Stack(h, {
              gap: "sm",
              children: MEMBER_PLACEHOLDER_ROWS.map((member) =>
                h.div
                  .class("flex items-center gap-3 py-1")
                  .children(
                    h.div.class("h-8 w-8 shrink-0 rounded-full bg-surface-subtle"),
                    h.div
                      .class("min-w-0 flex-1 space-y-1.5")
                      .children(
                        h.div.class("h-3.5 rounded-sm bg-surface-border/70", member.name),
                        h.div.class("h-3 rounded-sm bg-surface-border/70", member.balance),
                      ),
                  ),
              ),
            }),
          ],
        }),
    );

export interface LoadingFrostOverlayProps<M = never> {
  readonly loaded: boolean;
  readonly error: string | null;
  readonly onRetry?: M | undefined;
  readonly onReload?: M | undefined;
}

const renderFrostBody = <M>(h: Html.H<M>, props: LoadingFrostOverlayProps<M>) => {
  if (!props.loaded && props.error !== null) {
    return Stack(h, {
      gap: "sm",
      children: [
        Alert(h, { tone: "danger", message: props.error }),
        (props.onRetry !== undefined || props.onReload !== undefined) &&
          Inline(h, {
            gap: "sm",
            children: [
              props.onRetry !== undefined &&
                Button(h, {
                  variant: "primary",
                  size: "sm",
                  onPress: props.onRetry,
                  children: messages.loading.tryAgain,
                }),
              props.onReload !== undefined &&
                Button(h, {
                  variant: "secondary",
                  size: "sm",
                  onPress: props.onReload,
                  children: messages.loading.reloadPage,
                }),
            ],
          }),
      ],
    });
  }
  return Inline(h, {
    gap: "sm",
    children: [
      h.span
        .attr("aria-hidden", "true")
        .class(
          "h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-surface-border border-t-action-primary motion-reduce:animate-none",
        ),
      Text(h, { as: "p", tone: "secondary", children: messages.loading.loading }),
    ],
  });
};

export const LoadingFrostOverlay = <M>(h: Html.H<M>, props: LoadingFrostOverlayProps<M>) => {
  const active = !props.loaded;
  const showAlert = active && props.error !== null;

  return h.div
    .attrs({
      "data-loading-frost": active ? "active" : "cleared",
      role: active && !showAlert ? "status" : undefined,
      "aria-live": active && !showAlert ? "polite" : undefined,
      "aria-busy": active && !showAlert ? "true" : undefined,
      "aria-hidden": props.loaded ? "true" : undefined,
      inert: props.loaded ? "" : undefined,
    })
    .class(
      "fixed inset-0 z-40 grid place-items-center px-4 transition-[opacity,background-color,backdrop-filter,visibility] duration-150 ease-out motion-reduce:transition-none",
      active
        ? "visible bg-surface-canvas/55 opacity-100 backdrop-blur-sm frosted-backdrop"
        : "pointer-events-none invisible bg-surface-canvas/0 opacity-0 backdrop-blur-[0px]",
    )
    .children(
      h.div
        .class(
          "frosted-surface w-full max-w-[340px] space-y-3 rounded-lg border border-surface-border/80 bg-surface-card/85 p-6 shadow-lg backdrop-blur-md transition-[opacity,transform] duration-150 ease-out motion-reduce:transition-none",
          active ? "scale-100 opacity-100" : "scale-95 opacity-0",
        )
        .children(
          Text(h, { as: "div", variant: "title", weight: "bold", children: "JGExpenses" }),
          renderFrostBody(h, props),
        ),
    );
};
