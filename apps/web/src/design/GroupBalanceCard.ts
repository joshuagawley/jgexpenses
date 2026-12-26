import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { formatMinor } from "#/design/MoneyText.ts";
import type { BreakdownLine, GroupSnapshot } from "#/state/ledgerSelectors.ts";
import { debtsToSettle, MemberBalance } from "#/state/ledgerSelectors.ts";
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

export const balancePresentation = (
  minor: number,
  subject: "you" | "member",
): {
  readonly tone: "credit" | "debt" | "secondary";
  readonly heroTone: "credit" | "debt" | "primary";
  readonly label: string;
  readonly shortLabel: string;
  readonly prefix: string;
} => {
  if (minor > 0) {
    return {
      tone: "credit",
      heroTone: "credit",
      label: subject === "you" ? "You are owed" : "Is owed",
      shortLabel: subject === "you" ? "You are owed" : "Is owed",
      prefix: subject === "you" ? "You are owed " : "Is owed ",
    };
  }
  if (minor < 0) {
    return {
      tone: "debt",
      heroTone: "debt",
      label: subject === "you" ? "You owe" : "Owes",
      shortLabel: subject === "you" ? "You owe" : "Owes",
      prefix: subject === "you" ? "You owe " : "Owes ",
    };
  }
  return {
    tone: "secondary",
    heroTone: "primary",
    label: subject === "you" ? "All settled up" : "Settled up",
    shortLabel: "Settled up",
    prefix: "Settled up",
  };
};

const syncButtonLabel = (syncing: boolean | undefined, online: boolean | undefined): string => {
  if (syncing) return "Syncing…";
  if (online === false) return "Offline";
  return "Sync";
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
      className: "mt-2 text-small font-medium",
      children: [
        StatusDot(h, {
          tone: "warning",
          truncate: true,
          label: `Includes ${opts.pendingCount} unsynced ${opts.pendingCount === 1 ? "expense" : "expenses"}`,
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

const breakdownVerb = (isMe: boolean, isCredit: boolean): string => {
  if (isMe) return isCredit ? "You are owed " : "You owe ";
  return isCredit ? "Is owed " : "Owes ";
};

const renderBreakdownLine = <M>(
  h: Html.H<M>,
  b: BreakdownLine,
  isMe: boolean,
  currency: string,
  surface: "popover" | "card",
) => {
  const isCredit = b.direction === "credit";
  const verb = breakdownVerb(isMe, isCredit);
  const prep = isCredit ? " by " : " to ";
  const popoverAmtCls = isCredit ? "text-emerald-400" : "text-rose-400";
  const cardAmtCls = isCredit ? "text-money-credit" : "text-money-debt";

  return h.li
    .class("flex items-baseline gap-2")
    .children(
      h.span.class(
        "h-1 w-1 shrink-0 -translate-y-0.5 rounded-full",
        surface === "popover" ? "bg-slate-400" : "bg-text-tertiary",
      ),
      h.span.children(
        verb,
        h.span
          .class("font-semibold tabular-nums", surface === "popover" ? popoverAmtCls : cardAmtCls)
          .children(formatMinor(b.amountMinor, currency)),
        `${prep}${b.otherName}`,
      ),
    );
};

const renderPopoverContent = <M>(
  h: Html.H<M>,
  member: MemberBalance,
  groupName: string,
  baseCurrency: string,
) => [
  h.div.class("text-body font-bold text-white").children(member.fullName),
  h.div.class("mt-0.5 text-small text-slate-400").children(member.email),
  h.div.class("my-2.5 h-px bg-slate-700/60"),
  h.ul
    .class("space-y-1.5 text-small text-slate-200")
    .children(
      ...(member.breakdown.length === 0
        ? [h.li.children(`All settled up in ${groupName}`)]
        : member.breakdown.map((b) =>
            renderBreakdownLine(h, b, member.isMe, baseCurrency, "popover"),
          )),
    ),
];

/** The same breakdown written out in the card, for phones, where a popover has no room. */
const renderInlineBreakdown = <M>(h: Html.H<M>, member: MemberBalance, group: GroupSnapshot) =>
  member.breakdown.length > 0 &&
  h.ul
    .class("space-y-1.5 text-small text-text-primary", member.isMe ? "mt-2" : "pb-2 pl-[54px]")
    .children(
      ...member.breakdown.map((b) =>
        renderBreakdownLine(h, b, member.isMe, group.baseCurrency, "card"),
      ),
    );

const renderHeroStat = <M>(h: Html.H<M>, netMinor: number, baseCurrency: string) => {
  const { label, heroTone } = balancePresentation(netMinor, "you");
  return Stat(h, {
    label,
    value: formatMinor(netMinor, baseCurrency),
    size: "display",
    tone: heroTone,
  });
};

const OTHER_MEMBER_ROW_CLS = "flex items-center gap-3 p-2";

const renderOtherMember = <M>(h: Html.H<M>, member: MemberBalance, baseCurrency: string) => {
  const { tone, prefix } = balancePresentation(member.netMinor, "member");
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
            ? "Settled up"
            : h.span.children(
                prefix,
                h.strong.class("font-bold").children(formatMinor(member.netMinor, baseCurrency)),
              ),
      }),
    ),
  ];
};

const MemberHoverMessage = UiSchema.TaggedEnum({ Opened: {}, Closed: {} });

/** A member's balance that shows who owes whom on hover, focus or tap. */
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
    return HoverCard(h, {
      open: model.open,
      onOpen: MemberHoverMessage.Opened(),
      onClose: MemberHoverMessage.Closed(),
      triggerClassName: member.isMe
        ? "-mx-2 -mt-1.5 px-2 py-1.5 hover:bg-surface-subtle"
        : `${OTHER_MEMBER_ROW_CLS} hover:bg-surface-subtle`,
      trigger: member.isMe
        ? renderHeroStat(h, member.netMinor, baseCurrency)
        : renderOtherMember(h, member, baseCurrency),
      content: renderPopoverContent(h, member, groupName, baseCurrency),
    });
  },
});

export interface GroupBalanceCardProps<M> {
  readonly group: GroupSnapshot;
  readonly onSettleUp: M;
  readonly onScheduled?: M;
  readonly onInvite?: M;
  readonly onManage?: M;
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
  const heroStat = renderHeroStat(h, group.yourNetMinor, group.baseCurrency);
  const hoverCard = (member: MemberBalance) =>
    MemberHoverCard(h, {
      key: member.userId,
      props: { member, groupName: group.name, baseCurrency: group.baseCurrency },
    });

  return Card(h, {
    padding: "lg",
    children: [
      Inline(h, {
        justify: "between",
        className: "mb-3",
        children: [
          Heading(h, { level: 2, weight: "semibold", children: "Group balances" }),
          (props.onInvite !== undefined || props.onManage !== undefined) &&
            Inline(h, {
              gap: "md",
              children: [
                props.onInvite !== undefined &&
                  Button(h, {
                    variant: "link",
                    size: "sm",
                    onPress: props.onInvite,
                    children: "Invite",
                  }),
                props.onManage !== undefined &&
                  Button(h, {
                    variant: "link",
                    size: "sm",
                    onPress: props.onManage,
                    children: "Manage",
                  }),
              ],
            }),
        ],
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
          children: "Settle up",
        }),
      ),
      props.onScheduled !== undefined &&
        (() => {
          const activeCount = group.activeScheduledCount ?? 0;
          return Button(h, {
            variant: "ghost",
            size: "sm",
            fullWidth: true,
            className: "mt-1.5 justify-between border border-surface-hairline px-3 py-1.5",
            onPress: props.onScheduled,
            children: [
              h.span.children("Scheduled settlements"),
              activeCount > 0
                ? Badge(h, {
                    tone: "neutral",
                    size: "xs",
                    tabular: true,
                    children: `${activeCount} active`,
                  })
                : Text(h, {
                    as: "span",
                    variant: "small",
                    tone: "secondary",
                    children: "Set up ›",
                  }),
            ],
          });
        })(),
      Divider(h, { spacing: "lg" }),
      Stack(h, {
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
): string => {
  const nonZero = totals.filter((t) => t[side] !== 0);
  if (nonZero.length === 0) return formatMinor(0, totals[0]?.currency);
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

  return Card(h, {
    padding: "lg",
    children: [
      Heading(h, {
        level: 2,
        weight: "semibold",
        className: "mb-3",
        children: "Overall balances",
      }),
      Stack(h, {
        gap: "sm-md",
        children: [
          Stat(h, {
            label: "You are owed",
            value: formatTotals(totals, "owedToYouMinor"),
            size: "lg",
            tone: "credit",
          }),
          Stat(h, {
            label: "You owe",
            value: formatTotals(totals, "youOweMinor"),
            size: "lg",
            tone: "debt",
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
            children: "All settled up across all groups.",
          })
        : Stack(h, {
            gap: "sm-md",
            children: people.map((person) => {
              const tone = person.netMinor > 0 ? "credit" : "debt";
              const prefix = person.netMinor > 0 ? "Owes you " : "You owe ";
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
                        prefix,
                        h.strong
                          .class("font-bold")
                          .children(formatMinor(person.netMinor, person.baseCurrency)),
                        ` · ${person.groupName}`,
                      ),
                    }),
                  ),
                  Button(h, {
                    variant: "secondary",
                    size: "sm",
                    className: "shrink-0 py-1",
                    onPress: props.onSettlePerson(person),
                    children: "Settle",
                  }),
                ],
              });
            }),
          }),
    ],
  });
};
