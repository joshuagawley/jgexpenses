import type { Html } from "@effect/ui/html";
import {
  conditionCount,
  type FilterMember,
  isFiltering,
  type LedgerFilter,
  NO_FILTER,
} from "#/state/ledgerFilter.ts";
import {
  Button,
  buttonClasses,
  EmptyState,
  INPUT_BASE_CLS,
  NativeSelect,
  TextField,
} from "#/ui/index.ts";

export interface LedgerFilterBarProps<M> {
  readonly filter: LedgerFilter;
  readonly open: boolean;
  readonly members: readonly FilterMember[];
  readonly currencies: readonly string[];
  readonly shownCount: number;
  readonly totalCount: number;
  readonly onToggle: M;
  readonly onChange: (filter: LedgerFilter) => M;
}

const PANEL_ID = "ledger-filters";
const SELECT_CLS = "h-11 w-full lg:h-9";

const orNull = (value: string): string | null => (value === "" ? null : value);

const renderConditions = <M>(h: Html.H<M>, props: LedgerFilterBarProps<M>) => {
  const { filter } = props;
  const change = (part: Partial<LedgerFilter>) => props.onChange({ ...filter, ...part });
  return h.div
    .attr("id", PANEL_ID)
    .class("grid grid-cols-2 gap-3")
    .children(
      NativeSelect(h, {
        ariaLabel: "Member",
        value: filter.memberId ?? "",
        className: SELECT_CLS,
        options: [
          { value: "", label: "All members" },
          ...props.members.map((m) => ({ value: m.userId, label: m.name })),
        ],
        onChange: (value) => change({ memberId: orNull(value) }),
      }),
      NativeSelect(h, {
        ariaLabel: "Type",
        value: filter.kind ?? "",
        className: SELECT_CLS,
        options: [
          { value: "", label: "All types" },
          { value: "expense", label: "Expenses" },
          { value: "settlement", label: "Settlements" },
        ],
        onChange: (value) =>
          change({ kind: value === "expense" || value === "settlement" ? value : null }),
      }),
      TextField(h, {
        key: "ledger-filter-from",
        label: "From",
        type: "date",
        value: filter.from ?? "",
        attrs: filter.to === null ? {} : { max: filter.to },
        onInput: (value) => change({ from: orNull(value) }),
      }),
      TextField(h, {
        key: "ledger-filter-to",
        label: "To",
        type: "date",
        value: filter.to ?? "",
        attrs: filter.from === null ? {} : { min: filter.from },
        onInput: (value) => change({ to: orNull(value) }),
      }),
      NativeSelect(h, {
        ariaLabel: "Currency",
        value: filter.currency ?? "",
        className: SELECT_CLS,
        options: [
          { value: "", label: "All currencies" },
          ...props.currencies.map((currency) => ({ value: currency, label: currency })),
        ],
        onChange: (value) => change({ currency: orNull(value) }),
      }),
    );
};

/** Search and filters over a ledger. Balances never depend on them. */
export const LedgerFilterBar = <M>(h: Html.H<M>, props: LedgerFilterBarProps<M>) => {
  const { filter } = props;
  const count = conditionCount(filter);
  return h.div
    .attr("role", "search")
    .class("space-y-3 border-b border-surface-hairline px-4 py-3 lg:px-6")
    .children(
      h.div.class("flex gap-2").children(
        h.input
          .attrs({
            type: "search",
            "aria-label": "Search expenses",
            placeholder: "Description or merchant",
            autocomplete: "off",
          })
          .class(INPUT_BASE_CLS, "min-w-0 flex-1 border-action-secondary-border")
          .value(filter.text)
          .on("input", ({ value }) => props.onChange({ ...filter, text: value })),
        h.button
          .attrs({
            type: "button",
            "aria-expanded": props.open ? "true" : "false",
            ...(props.open ? { "aria-controls": PANEL_ID } : {}),
          })
          .class(buttonClasses({ variant: "secondary", touchTarget: true, className: "shrink-0" }))
          .on("click", props.onToggle)
          .children(count > 0 ? `Filters (${count})` : "Filters"),
      ),
      props.open && renderConditions(h, props),
      isFiltering(filter) &&
        h.div
          .class("flex items-center justify-between gap-3 text-small text-text-secondary")
          .children(
            h.span
              .attr("role", "status")
              .class("tabular-nums")
              .children(`Showing ${props.shownCount} of ${props.totalCount}`),
            Button(h, {
              variant: "link",
              size: "sm",
              touchTarget: true,
              onPress: props.onChange(NO_FILTER),
              children: "Clear filters",
            }),
          ),
    );
};

/** Stands in for the ledger when filters leave nothing to show. */
export const NoLedgerMatches = <M>(h: Html.H<M>) =>
  EmptyState(h, {
    title: "No matches",
    message: "Nothing in this ledger matches your search and filters.",
  });
