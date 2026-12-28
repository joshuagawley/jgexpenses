import type { Renderer } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { messages } from "#/i18n/index.ts";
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
  LABEL_TEXT_CLS,
  NativeSelect,
  type SelectOption,
  TextField,
} from "#/ui/index.ts";

export interface LedgerFilterBarProps<M> {
  readonly filter: LedgerFilter;
  readonly open: boolean;
  readonly searchRef?: Renderer.Ref<HTMLInputElement> | undefined;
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

const renderLabeledSelect = <M>(
  h: Html.H<M>,
  opts: {
    readonly id: string;
    readonly label: string;
    readonly value: string;
    readonly options: readonly SelectOption[];
    readonly onChange: (value: string) => M;
  },
) =>
  h.div.class("space-y-1").children(
    h.label.attr("for", opts.id).class("block", LABEL_TEXT_CLS).children(opts.label),
    NativeSelect(h, {
      id: opts.id,
      value: opts.value,
      className: SELECT_CLS,
      options: opts.options,
      onChange: opts.onChange,
    }),
  );

const renderConditions = <M>(h: Html.H<M>, props: LedgerFilterBarProps<M>) => {
  const { filter } = props;
  const change = (part: Partial<LedgerFilter>) => props.onChange({ ...filter, ...part });
  return h.div
    .attr("id", PANEL_ID)
    .class("grid grid-cols-2 gap-3")
    .children(
      renderLabeledSelect(h, {
        id: "ledger-filter-member",
        label: messages.ledger.member,
        value: filter.memberId ?? "",
        options: [
          { value: "", label: messages.ledger.allMembers },
          ...props.members.map((m) => ({ value: m.userId, label: m.name })),
        ],
        onChange: (value) => change({ memberId: orNull(value) }),
      }),
      renderLabeledSelect(h, {
        id: "ledger-filter-type",
        label: messages.ledger.type,
        value: filter.kind ?? "",
        options: [
          { value: "", label: messages.ledger.allTypes },
          { value: "expense", label: messages.ledger.expenses },
          { value: "settlement", label: messages.ledger.settlements },
        ],
        onChange: (value) =>
          change({ kind: value === "expense" || value === "settlement" ? value : null }),
      }),
      TextField(h, {
        key: "ledger-filter-from",
        label: messages.ledger.from,
        type: "date",
        value: filter.from ?? "",
        attrs: filter.to === null ? {} : { max: filter.to },
        onInput: (value) => change({ from: orNull(value) }),
      }),
      TextField(h, {
        key: "ledger-filter-to",
        label: messages.ledger.to,
        type: "date",
        value: filter.to ?? "",
        attrs: filter.from === null ? {} : { min: filter.from },
        onInput: (value) => change({ to: orNull(value) }),
      }),
      props.currencies.length > 1 &&
        renderLabeledSelect(h, {
          id: "ledger-filter-currency",
          label: messages.ledger.currency,
          value: filter.currency ?? "",
          options: [
            { value: "", label: messages.ledger.allCurrencies },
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
  const active = isFiltering(filter);
  return h.div
    .attr("role", "search")
    .class("space-y-3 border-b border-surface-hairline px-4 py-3 lg:px-6")
    .children(
      h.div.class("flex gap-2").children(
        (props.searchRef !== undefined ? h.input.ref(props.searchRef) : h.input)
          .attrs({
            type: "search",
            "aria-label": messages.ledger.search,
            placeholder: messages.ledger.searchHint,
            autocomplete: "off",
          })
          .class(INPUT_BASE_CLS, "min-w-0 flex-1 border-surface-input-border")
          .value(filter.text)
          .on("input", ({ value }) => props.onChange({ ...filter, text: value })),
        h.button
          .attrs({
            type: "button",
            "aria-expanded": props.open ? "true" : "false",
            ...(props.open ? { "aria-controls": PANEL_ID } : {}),
          })
          .class(
            buttonClasses({
              variant: "secondary",
              touchTarget: true,
              className: "shrink-0 tabular-nums",
            }),
          )
          .on("click", props.onToggle)
          .children(count > 0 ? messages.ledger.filtersOn(count) : messages.ledger.filters),
      ),
      props.open && renderConditions(h, props),
      h.div
        .class(
          active
            ? "flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-small text-text-secondary"
            : "sr-only",
        )
        .children(
          h.span
            .attr("role", "status")
            .class("tabular-nums")
            .children(
              active
                ? `${messages.ledger.showing(props.shownCount, props.totalCount)} · ${messages.ledger.balancesReflectAll}`
                : "",
            ),
          active &&
            Button(h, {
              variant: "link",
              size: "sm",
              touchTarget: true,
              onPress: props.onChange(NO_FILTER),
              children: messages.ledger.clearFilters,
            }),
        ),
    );
};

/** Stands in for the ledger when filters leave nothing to show. */
export const NoLedgerMatches = <M>(h: Html.H<M>, props?: { readonly onClear?: M }) =>
  EmptyState(h, {
    title: messages.ledger.noMatchesTitle,
    message: messages.ledger.noMatches,
    action:
      props?.onClear !== undefined
        ? Button(h, {
            variant: "secondary",
            onPress: props.onClear,
            children: messages.ledger.clearFilters,
          })
        : undefined,
  });
