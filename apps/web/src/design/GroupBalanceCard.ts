import type { Html } from "@effect/ui/html";
import { formatMinor } from "#/design/MoneyText.ts";
import type { BreakdownLine, GroupSnapshot, MemberBalance } from "#/services/ExpenseSync.ts";
import {
  Avatar,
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

const renderBreakdownLine = <M>(h: Html.H<M>, b: BreakdownLine, isMe: boolean) => {
  const isCredit = b.direction === "credit";
  const verb = breakdownVerb(isMe, isCredit);
  const prep = isCredit ? " by " : " to ";
  const amtCls = isCredit
    ? "font-semibold text-emerald-400 tabular-nums"
    : "font-semibold text-rose-400 tabular-nums";

  return h.li
    .class("flex items-baseline gap-2")
    .children(
      h.span.class("h-1 w-1 shrink-0 -translate-y-0.5 rounded-full bg-slate-400"),
      h.span.children(
        verb,
        h.span.class(amtCls).children(formatMinor(b.amountMinor, "GBP")),
        `${prep}${b.otherName}`,
      ),
    );
};

const renderPopoverContent = <M>(h: Html.H<M>, member: MemberBalance, groupName: string) => [
  h.div.class("text-body font-bold text-white").children(member.fullName),
  h.div.class("mt-0.5 text-small text-slate-400").children(member.email),
  h.div.class("my-2.5 h-px bg-slate-700/60"),
  h.ul
    .class("space-y-1.5 text-small text-slate-200")
    .children(
      ...(member.breakdown.length === 0
        ? [h.li.children(`All settled up in ${groupName}`)]
        : member.breakdown.map((b) => renderBreakdownLine(h, b, member.isMe))),
    ),
];

const renderOtherMemberRow = <M>(h: Html.H<M>, member: MemberBalance, groupName: string) => {
  const { tone, prefix } = balancePresentation(member.netMinor, "member");
  return HoverCard(h, {
    triggerClassName: "flex items-center gap-3 p-2 hover:bg-surface-subtle",
    trigger: [
      Avatar(h, { initials: member.initials }),
      h.div.class("min-w-0 flex-1 leading-snug").children(
        Text(h, { as: "div", weight: "semibold", truncate: true, children: member.name }),
        member.netMinor === 0
          ? Text(h, {
              as: "div",
              variant: "small",
              weight: "medium",
              tone,
              tabular: true,
              children: "Settled up",
            })
          : Text(h, {
              as: "div",
              variant: "small",
              weight: "medium",
              tone,
              tabular: true,
              children: h.span.children(
                prefix,
                h.strong.class("font-bold").children(formatMinor(member.netMinor, "GBP")),
              ),
            }),
      ),
    ],
    content: renderPopoverContent(h, member, groupName),
  });
};

export interface GroupBalanceCardProps<M> {
  readonly group: GroupSnapshot;
  readonly onSettleUp: M;
  readonly onInvite?: M;
  readonly onManage?: M;
  readonly onSyncNow?: M;
  readonly syncing?: boolean;
  readonly online?: boolean;
}

/**
 * Desktop right-rail `Group balances` card matching `design/DESIGN.md`.
 * Shows hero balance with hover/focus pairwise breakdown, unsynced disclaimer,
 * `Settle up`, and other group members below (never repeating a duplicate `You` row).
 */
export const GroupBalanceCard = <M>(h: Html.H<M>, props: GroupBalanceCardProps<M>) => {
  const { group } = props;
  const me = group.members.find((m) => m.isMe);
  const others = group.members.filter((m) => !m.isMe);
  const { label: statusText, heroTone } = balancePresentation(group.yourNetMinor, "you");

  const heroStat = Stat(h, {
    label: statusText,
    value: formatMinor(group.yourNetMinor, group.baseCurrency),
    size: "display",
    tone: heroTone,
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
      me !== undefined
        ? HoverCard(h, {
            triggerClassName: "-mx-2 -mt-1.5 px-2 py-1.5 hover:bg-surface-subtle",
            trigger: heroStat,
            content: renderPopoverContent(h, me, group.name),
          })
        : heroStat,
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
      Divider(h, { spacing: "lg" }),
      Stack(h, {
        gap: "xs",
        className: "-mx-2",
        children: others.map((member) => renderOtherMemberRow(h, member, group.name)),
      }),
    ],
  });
};

export interface PersonSummary {
  readonly userId: string;
  readonly name: string;
  readonly groupId: string;
  readonly groupName: string;
  readonly netMinor: number;
}

const addBreakdownToSummaryMap = (
  map: Map<string, PersonSummary>,
  grp: GroupSnapshot,
  me: MemberBalance,
): void => {
  for (const b of me.breakdown) {
    const signed = b.direction === "credit" ? b.amountMinor : -b.amountMinor;
    const prev = map.get(b.otherUserId);
    if (prev) {
      map.set(b.otherUserId, { ...prev, netMinor: prev.netMinor + signed });
      continue;
    }
    map.set(b.otherUserId, {
      userId: b.otherUserId,
      name: b.otherName,
      groupId: grp.groupId,
      groupName: grp.name,
      netMinor: signed,
    });
  }
};

export const computeOverallPeopleSummary = (
  groups: readonly GroupSnapshot[],
): {
  readonly people: readonly PersonSummary[];
  readonly owedToYouMinor: number;
  readonly youOweMinor: number;
} => {
  const map = new Map<string, PersonSummary>();
  for (const grp of groups) {
    const me = grp.members.find((m) => m.isMe);
    if (me) addBreakdownToSummaryMap(map, grp, me);
  }
  const people = Array.from(map.values()).filter((p) => p.netMinor !== 0);
  const owedToYouMinor = people
    .filter((p) => p.netMinor > 0)
    .reduce((acc, p) => acc + p.netMinor, 0);
  const youOweMinor = people
    .filter((p) => p.netMinor < 0)
    .reduce((acc, p) => acc + Math.abs(p.netMinor), 0);
  return { people, owedToYouMinor, youOweMinor };
};

export interface OverallBalancesCardProps<M> {
  readonly groups: readonly GroupSnapshot[];
  readonly totalPendingCount: number;
  readonly onSettleGroup: (groupId: string) => M;
  readonly onSyncNow?: M;
  readonly syncing?: boolean;
  readonly online?: boolean;
}

/**
 * Un-netted `Overall balances` card for `All expenses` (`design/DESIGN.md` §3.3).
 */
export const OverallBalancesCard = <M>(h: Html.H<M>, props: OverallBalancesCardProps<M>) => {
  const { people, owedToYouMinor, youOweMinor } = computeOverallPeopleSummary(props.groups);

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
            value: formatMinor(owedToYouMinor, "GBP"),
            size: "lg",
            tone: "credit",
          }),
          Stat(h, {
            label: "You owe",
            value: formatMinor(youOweMinor, "GBP"),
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
                        h.strong.class("font-bold").children(formatMinor(person.netMinor, "GBP")),
                      ),
                    }),
                  ),
                  Button(h, {
                    variant: "secondary",
                    size: "sm",
                    className: "shrink-0 py-1",
                    onPress: props.onSettleGroup(person.groupId),
                    children: "Settle",
                  }),
                ],
              });
            }),
          }),
    ],
  });
};
