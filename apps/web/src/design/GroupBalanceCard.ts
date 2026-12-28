import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { ChevronRightIcon } from "#/design/Icons.ts";
import { formatMinor } from "#/design/MoneyText.ts";
import { aroundAmount } from "#/i18n/emphasis.ts";
import { messages } from "#/i18n/index.ts";
import type { BreakdownLine, GroupSnapshot } from "#/state/ledgerSelectors.ts";
import { activeScheduleCount, debtsToSettle, MemberBalance } from "#/state/ledgerSelectors.ts";
import {
  Avatar,
  Badge,
  Button,
  Card,
  Divider,
  Heading,
  HoverCard,
  Inline,
  Stack,
  Stat,
  StatusDot,
  Text,
} from "#/ui/index.ts";

interface BalancePresentation {
  readonly tone: "credit" | "debt" | "primary" | "secondary";
  readonly heroTone: "credit" | "debt" | "primary";
  readonly label: string;
  readonly shortLabel: string;
}

const outstanding = (tone: "credit" | "debt" | "primary", label: string): BalancePresentation => ({
  tone,
  heroTone: tone,
  label,
  shortLabel: label,
});

/** 4px leading Ledger Edge Rule (`design/DESIGN.md` §4): teal credit, orange debt, neutral settled. */
export const ledgerEdgeRuleClass = (minor: number): string => {
  if (minor > 0) return "border-l-4 border-l-money-credit";
  if (minor < 0) return "border-l-4 border-l-money-debt";
  return "border-l-4 border-l-surface-border";
};

/**
 * Only your own balances are coloured: what another member owes is no debt of yours, and may even
 * be owed to you.
 */
export const balancePresentation = (
  minor: number,
  subject: "you" | "member",
): BalancePresentation => {
  if (minor === 0) {
    return {
      tone: "secondary",
      heroTone: "primary",
      label: subject === "you" ? messages.balances.allSettledUp : messages.balances.settledUp,
      shortLabel: messages.balances.settledUp,
    };
  }
  if (subject === "member")
    return outstanding("primary", minor > 0 ? messages.balances.isOwed : messages.balances.owes);
  return minor > 0
    ? outstanding("credit", messages.balances.youAreOwed)
    : outstanding("debt", messages.balances.youOwe);
};

const syncButtonLabel = (syncing: boolean | undefined, online: boolean | undefined): string => {
  if (syncing) return messages.sync.syncing;
  if (online === false) return messages.sync.offline;
  return messages.sync.sync;
};

const renderUnsyncedNotice = <M>(
  h: Html.H<M>,
  opts: {
    readonly pendingCount: number;
    readonly onSyncNow: M | undefined;
    readonly syncing: boolean | undefined;
    readonly online: boolean | undefined;
  },
) => {
  const syncNow = opts.onSyncNow;
  return (
    opts.pendingCount > 0 &&
    Inline(h, {
      justify: "between",
      className: "mt-2 text-small font-medium tabular-nums lining-nums",
      children: [
        StatusDot(h, {
          tone: "warning",
          truncate: true,
          label: messages.sync.includesUnsyncedExpenses(opts.pendingCount),
        }),
        syncNow !== undefined &&
          Button(h, {
            variant: "link",
            size: "sm",
            disabled: opts.syncing === true || opts.online === false,
            className: "shrink-0",
            onPress: syncNow,
            children: syncButtonLabel(opts.syncing, opts.online),
          }),
      ],
    })
  );
};

const breakdownMessage = (isMe: boolean, isCredit: boolean) => {
  const { balances } = messages;
  if (isMe) return isCredit ? balances.youAreOwedBy : balances.youOweTo;
  return isCredit ? balances.isOwedBy : balances.owesTo;
};

const renderBreakdownLine = <M>(
  h: Html.H<M>,
  b: BreakdownLine,
  isMe: boolean,
  currency: string,
) => {
  const isCredit = b.direction === "credit";
  const message = breakdownMessage(isMe, isCredit);
  const [before, after] = aroundAmount((amount) => message(amount, b.otherName));
  const tone = isCredit ? "text-money-credit" : "text-money-debt";

  return h.li
    .class("flex items-baseline gap-2")
    .children(
      h.span.class("h-1 w-1 shrink-0 -translate-y-0.5 rounded-full bg-text-tertiary"),
      h.span.children(
        before,
        h.span
          .class("font-semibold tabular-nums lining-nums", isMe ? tone : "")
          .children(formatMinor(b.amountMinor, currency)),
        after,
      ),
    );
};

const renderPopoverContent = <M>(
  h: Html.H<M>,
  member: MemberBalance,
  groupName: string,
  baseCurrency: string,
) => [
  h.div.class("text-body font-bold text-text-primary").children(member.fullName),
  h.div.class("mt-0.5 text-small text-text-secondary").children(member.email),
  h.div.class("my-2.5 h-px bg-text-secondary/30"),
  h.ul
    .class("space-y-1.5 text-small text-text-primary")
    .children(
      ...(member.breakdown.length === 0
        ? [h.li.children(messages.balances.allSettledUpIn(groupName))]
        : member.breakdown.map((b) => renderBreakdownLine(h, b, member.isMe, baseCurrency))),
    ),
];

/** The same breakdown written out in the card, for phones, where a popover has no room. */
const renderInlineBreakdown = <M>(h: Html.H<M>, member: MemberBalance, group: GroupSnapshot) =>
  member.breakdown.length > 0 &&
  h.ul
    .class("space-y-1.5 text-small text-text-primary", member.isMe ? "mt-2" : "pb-2 pl-[3.375rem]")
    .children(
      ...member.breakdown.map((b) => renderBreakdownLine(h, b, member.isMe, group.baseCurrency)),
    );

/** Your balance in a group. Once settled, the words stand alone: `£0.00` would only repeat them. */
export const HeroBalance = <M>(h: Html.H<M>, netMinor: number, baseCurrency: string) => {
  const { label, heroTone } = balancePresentation(netMinor, "you");
  if (netMinor === 0) {
    return Text(h, { as: "div", variant: "title", weight: "bold", children: label });
  }
  return Stat(h, {
    label,
    value: formatMinor(netMinor, baseCurrency),
    size: "display",
    tone: heroTone,
  });
};

const OTHER_MEMBER_ROW_CLS = "flex items-center gap-3 p-2";

const renderOtherMember = <M>(h: Html.H<M>, member: MemberBalance, baseCurrency: string) => {
  const { tone } = balancePresentation(member.netMinor, "member");
  const [before, after] = aroundAmount(
    member.netMinor > 0 ? messages.balances.isOwedAmount : messages.balances.owesAmount,
  );
  return [
    Avatar(h, { initials: member.initials }),
    h.div.class("min-w-0 flex-1 leading-snug").children(
      Text(h, { as: "div", weight: "semibold", truncate: true, children: member.name }),
      Text(h, {
        as: "div",
        variant: "small",
        weight: "medium",
        tone,
        tabular: true,
        children:
          member.netMinor === 0
            ? messages.balances.settledUp
            : h.span.children(
                before,
                h.strong.class("font-bold").children(formatMinor(member.netMinor, baseCurrency)),
                after,
              ),
      }),
    ),
  ];
};

const MemberHoverMessage = UiSchema.TaggedEnum({ Opened: {}, Closed: {} });

/** A member's balance that shows who owes whom on hover, focus or tap. */
const memberTriggerLabel = (member: MemberBalance, baseCurrency: string): string => {
  const amount = formatMinor(member.netMinor, baseCurrency);
  if (member.isMe) {
    if (member.netMinor === 0)
      return messages.balances.viewBreakdown(messages.balances.allSettledUp);
    const summary =
      member.netMinor > 0
        ? messages.balances.youAreOwedAmount(amount)
        : messages.balances.youOweAmount(amount);
    return messages.balances.viewBreakdown(summary);
  }
  let status = messages.balances.settledUp;
  if (member.netMinor > 0) status = messages.balances.isOwedAmount(amount);
  else if (member.netMinor < 0) status = messages.balances.owesAmount(amount);
  return messages.balances.viewBreakdown(`${member.name}, ${status}`);
};

const MemberHoverCard = Html.component({
  name: "MemberHoverCard",
  props: Schema.Struct({
    member: MemberBalance,
    groupName: Schema.String,
    baseCurrency: Schema.String,
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: MemberHoverMessage,
}).make({
  init: () => ({ open: false }),
  update: {
    Opened: ($) => $.evolve({ open: true }),
    Closed: ($) => $.evolve({ open: false }),
  },
  view: (h, model) => {
    const { member, groupName, baseCurrency } = h.props;
    const disclosure = ChevronRightIcon(h, 14, "shrink-0 text-text-tertiary");
    return HoverCard(h, {
      open: model.open,
      onOpen: MemberHoverMessage.Opened(),
      onClose: MemberHoverMessage.Closed(),
      ariaLabel: memberTriggerLabel(member, baseCurrency),
      triggerClassName: member.isMe
        ? "-mx-2 -mt-1.5 px-2 py-1.5 hover:bg-surface-subtle"
        : `${OTHER_MEMBER_ROW_CLS} hover:bg-surface-subtle`,
      trigger: member.isMe
        ? h.div
            .class("flex items-center justify-between gap-2")
            .children(HeroBalance(h, member.netMinor, baseCurrency), disclosure)
        : [...renderOtherMember(h, member, baseCurrency), disclosure],
      content: renderPopoverContent(h, member, groupName, baseCurrency),
    });
  },
});

export interface GroupBalanceCardProps<M> {
  readonly group: GroupSnapshot;
  readonly onSettleUp: M;
  readonly onScheduled?: M;
  readonly onInvite?: M;
  readonly onSyncNow?: M;
  readonly syncing?: boolean;
  readonly online?: boolean;
  /** Writes each breakdown out in the card instead of in a popover, for the phone sheet. */
  readonly inlineBreakdown?: boolean;
}

/**
 * `Group balances` card matching `design/DESIGN.md`: the desktop right rail and the phone sheet.
 * Shows hero balance with pairwise breakdown, unsynced disclaimer,
 * `Settle up`, and other group members below (never repeating a duplicate `You` row).
 */
export const GroupBalanceCard = <M>(h: Html.H<M>, props: GroupBalanceCardProps<M>) => {
  const { group } = props;
  const me = group.members.find((m) => m.isMe);
  const others = group.members.filter((m) => !m.isMe);
  const heroStat = HeroBalance(h, group.yourNetMinor, group.baseCurrency);
  const hoverCard = (member: MemberBalance) =>
    MemberHoverCard(h, {
      key: member.userId,
      props: { member, groupName: group.name, baseCurrency: group.baseCurrency },
    });

  return Card(h, {
    padding: "lg",
    className: ledgerEdgeRuleClass(group.yourNetMinor),
    children: [
      Heading(h, {
        level: 2,
        weight: "semibold",
        className: "mb-3",
        children: messages.balances.group,
      }),
      me !== undefined && !props.inlineBreakdown ? hoverCard(me) : heroStat,
      me !== undefined && props.inlineBreakdown && renderInlineBreakdown(h, me, group),
      renderUnsyncedNotice(h, {
        pendingCount: group.pendingCount,
        onSyncNow: props.onSyncNow,
        syncing: props.syncing,
        online: props.online,
      }),
      h.div.class("mt-3").children(
        Button(h, {
          variant: "secondary",
          fullWidth: true,
          disabled: group.yourNetMinor === 0,
          onPress: props.onSettleUp,
          children: messages.settleUp.title,
        }),
      ),
      props.onScheduled !== undefined &&
        (() => {
          const activeCount = activeScheduleCount(group);
          return Button(h, {
            variant: "ghost",
            size: "sm",
            fullWidth: true,
            className: "mt-1.5 border border-surface-hairline px-3 py-1.5",
            onPress: props.onScheduled,
            children: h.span.class("flex w-full items-center justify-between gap-2").children(
              h.span.children(messages.balances.scheduled),
              activeCount > 0
                ? Badge(h, {
                    tone: "neutral",
                    size: "sm",
                    tabular: true,
                    children: messages.balances.activeSchedules(activeCount),
                  })
                : h.span
                    .class("inline-flex items-center gap-0.5 text-small text-text-secondary")
                    .children(
                      h.span.children(messages.balances.setUpSchedule),
                      ChevronRightIcon(h, 14),
                    ),
            ),
          });
        })(),
      others.length > 0 && Divider(h, { spacing: "lg" }),
      others.length === 0
        ? Inline(h, {
            justify: "between",
            align: "center",
            gap: "sm",
            className: "mt-3 border-t border-surface-hairline pt-3",
            children: [
              Text(h, {
                as: "span",
                variant: "small",
                tone: "secondary",
                children: messages.groups.noOtherMembers,
              }),
              props.onInvite !== undefined &&
                Button(h, {
                  variant: "secondary",
                  size: "sm",
                  className: "shrink-0",
                  onPress: props.onInvite,
                  children: messages.groups.invite,
                }),
            ],
          })
        : Stack(h, {
            gap: "xs",
            className: "-mx-2",
            children: others.map((member) =>
              props.inlineBreakdown
                ? h.div
                    .key(member.userId)
                    .children(
                      h.div
                        .class(OTHER_MEMBER_ROW_CLS)
                        .children(renderOtherMember(h, member, group.baseCurrency)),
                      renderInlineBreakdown(h, member, group),
                    )
                : hoverCard(member),
            ),
          }),
      Text(h, {
        as: "p",
        variant: "small",
        tone: "secondary",
        className: "mt-3",
        children: messages.balances.simplifiedDebtsHint,
      }),
    ],
  });
};

export interface PersonSummary {
  readonly userId: string;
  readonly name: string;
  readonly groupId: string;
  readonly groupName: string;
  readonly baseCurrency: string;
  readonly netMinor: number;
}

export interface CurrencyTotals {
  readonly currency: string;
  readonly owedToYouMinor: number;
  readonly youOweMinor: number;
}

/** One row per person per group, with totals kept apart by currency. */
export const computeOverallBalances = (
  groups: readonly GroupSnapshot[],
): { readonly people: readonly PersonSummary[]; readonly totals: readonly CurrencyTotals[] } => {
  const people = groups.flatMap((group) =>
    debtsToSettle(group).map((line) => ({
      userId: line.otherUserId,
      name: line.otherName,
      groupId: group.groupId,
      groupName: group.name,
      baseCurrency: group.baseCurrency,
      netMinor: line.direction === "credit" ? line.amountMinor : -line.amountMinor,
    })),
  );
  const totals = new Map<string, CurrencyTotals>();
  for (const { baseCurrency: currency, netMinor } of people) {
    const prev = totals.get(currency) ?? { currency, owedToYouMinor: 0, youOweMinor: 0 };
    totals.set(currency, {
      currency,
      owedToYouMinor: prev.owedToYouMinor + Math.max(netMinor, 0),
      youOweMinor: prev.youOweMinor + Math.max(-netMinor, 0),
    });
  }
  return { people, totals: [...totals.values()] };
};

export const formatTotals = (
  totals: readonly CurrencyTotals[],
  side: "owedToYouMinor" | "youOweMinor",
  fallbackCurrency?: string,
): string => {
  const nonZero = totals.filter((t) => t[side] !== 0);
  if (nonZero.length === 0) return formatMinor(0, totals[0]?.currency ?? fallbackCurrency);
  return nonZero.map((t) => formatMinor(t[side], t.currency)).join(" + ");
};

export interface OverallBalancesCardProps<M> {
  readonly groups: readonly GroupSnapshot[];
  readonly totalPendingCount: number;
  readonly onSettlePerson: (person: PersonSummary) => M;
  readonly onSyncNow?: M;
  readonly syncing?: boolean;
  readonly online?: boolean;
}

/**
 * Un-netted `Overall balances` card for `All expenses` (`design/DESIGN.md` §3.3).
 */
export const OverallBalancesCard = <M>(h: Html.H<M>, props: OverallBalancesCardProps<M>) => {
  const { people, totals } = computeOverallBalances(props.groups);
  const fallbackCurrency = props.groups[0]?.baseCurrency;
  const owedZero = totals.every((t) => t.owedToYouMinor === 0);
  const oweZero = totals.every((t) => t.youOweMinor === 0);

  return Card(h, {
    padding: "lg",
    children: [
      Heading(h, {
        level: 2,
        weight: "semibold",
        className: "mb-3",
        children: messages.balances.overall,
      }),
      people.length === 0
        ? Text(h, {
            as: "div",
            variant: "title",
            weight: "bold",
            children: messages.balances.allSettledUp,
          })
        : Stack(h, {
            gap: "sm-md",
            children: [
              Stat(h, {
                label: messages.balances.youAreOwed,
                value: formatTotals(totals, "owedToYouMinor", fallbackCurrency),
                size: "lg",
                tone: owedZero ? "secondary" : "credit",
              }),
              Stat(h, {
                label: messages.balances.youOwe,
                value: formatTotals(totals, "youOweMinor", fallbackCurrency),
                size: "lg",
                tone: oweZero ? "secondary" : "debt",
              }),
            ],
          }),
      renderUnsyncedNotice(h, {
        pendingCount: props.totalPendingCount,
        onSyncNow: props.onSyncNow,
        syncing: props.syncing,
        online: props.online,
      }),
      Divider(h, { spacing: "lg" }),
      people.length === 0
        ? Text(h, {
            as: "p",
            variant: "small",
            tone: "secondary",
            children: messages.balances.allSettledUpEverywhere,
          })
        : Stack(h, {
            gap: "sm-md",
            children: people.map((person) => {
              const tone = person.netMinor > 0 ? "credit" : "debt";
              const [before, after] = aroundAmount(
                person.netMinor > 0
                  ? messages.balances.owesYouAmount
                  : messages.balances.youOweAmount,
              );
              return Inline(h, {
                justify: "between",
                children: [
                  h.div.class("min-w-0").children(
                    Text(h, {
                      as: "div",
                      weight: "semibold",
                      truncate: true,
                      children: person.name,
                    }),
                    Text(h, {
                      as: "div",
                      variant: "small",
                      weight: "medium",
                      tone,
                      tabular: true,
                      children: h.span.children(
                        before,
                        h.strong
                          .class("font-bold")
                          .children(formatMinor(person.netMinor, person.baseCurrency)),
                        `${after} · ${person.groupName}`,
                      ),
                    }),
                  ),
                  Button(h, {
                    variant: "secondary",
                    size: "sm",
                    className: "shrink-0 py-1",
                    onPress: props.onSettlePerson(person),
                    children: messages.balances.settle,
                  }),
                ],
              });
            }),
          }),
    ],
  });
};
