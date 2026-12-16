import type { Html } from "@effect/ui/html";
import type { BreakdownLine, GroupSnapshot, MemberBalance } from "../services/ExpenseSync.ts";
import { formatMinor } from "./MoneyText.ts";

export const balancePresentation = (
  minor: number,
  subject: "you" | "member",
): {
  readonly toneClass: string;
  readonly heroToneClass: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly prefix: string;
} => {
  if (minor > 0) {
    return {
      toneClass: "text-money-credit",
      heroToneClass: "text-money-credit",
      label: subject === "you" ? "You are owed" : "Is owed",
      shortLabel: subject === "you" ? "You are owed" : "Is owed",
      prefix: subject === "you" ? "You are owed " : "Is owed ",
    };
  }
  if (minor < 0) {
    return {
      toneClass: "text-money-debt",
      heroToneClass: "text-money-debt",
      label: subject === "you" ? "You owe" : "Owes",
      shortLabel: subject === "you" ? "You owe" : "Owes",
      prefix: subject === "you" ? "You owe " : "Owes ",
    };
  }
  return {
    toneClass: "text-text-secondary",
    heroToneClass: "text-text-primary",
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
    h.div.class("mt-2 flex items-center justify-between gap-2 text-small font-medium").children(
      h.span
        .class("flex min-w-0 items-center gap-1.5 text-sync-pending")
        .children(
          h.span.class("h-1.5 w-1.5 shrink-0 rounded-full bg-sync-pending"),
          h.span
            .class("truncate")
            .children(
              `Includes ${opts.pendingCount} unsynced ${opts.pendingCount === 1 ? "expense" : "expenses"}`,
            ),
        ),
      syncNow !== undefined &&
        h.button
          .attr("type", "button")
          .disabled(opts.syncing === true || opts.online === false)
          .class(
            "shrink-0 font-semibold text-text-link hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-45",
          )
          .on("click", syncNow)
          .children(syncButtonLabel(opts.syncing, opts.online)),
    )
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

const renderPopover = <M>(h: Html.H<M>, member: MemberBalance, groupName: string) =>
  h.div
    .attr("role", "tooltip")
    .class(
      "pointer-events-none invisible absolute top-1/2 right-[calc(100%+14px)] z-30 w-[268px] -translate-y-1/2 translate-x-1 rounded-lg border border-surface-border bg-surface-popover p-4 text-text-inverse opacity-0 shadow-xl transition-all duration-150 group-hover/bal:visible group-hover/bal:translate-x-0 group-hover/bal:opacity-100 group-focus-within/bal:visible group-focus-within/bal:translate-x-0 group-focus-within/bal:opacity-100",
    )
    .children(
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
    );

const renderOtherMemberRow = <M>(h: Html.H<M>, member: MemberBalance, groupName: string) => {
  const { toneClass, prefix } = balancePresentation(member.netMinor, "member");
  return h.div
    .attr("tabindex", "0")
    .class(
      "group/bal relative flex items-center gap-3 rounded-md p-2 transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
    )
    .children(
      h.div
        .class(
          "grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full border border-surface-border bg-surface-subtle text-small font-semibold text-text-tertiary",
        )
        .children(member.initials),
      h.div
        .class("min-w-0 flex-1 leading-snug")
        .children(
          h.div.class("truncate text-body font-semibold text-text-primary").children(member.name),
          h.div
            .class("text-small font-medium tabular-nums", toneClass)
            .children(
              member.netMinor === 0
                ? "Settled up"
                : h.span.children(
                    prefix,
                    h.strong.class("font-bold").children(formatMinor(member.netMinor, "GBP")),
                  ),
            ),
        ),
      renderPopover(h, member, groupName),
    );
};

export interface GroupBalanceCardProps<M> {
  readonly group: GroupSnapshot;
  readonly onSettleUp: M;
  readonly onInvite?: M;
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
  const { label: statusText, heroToneClass: heroTone } = balancePresentation(
    group.yourNetMinor,
    "you",
  );

  return h.div.class("rounded-lg border border-surface-border bg-surface-card p-6").children(
    h.div
      .class("mb-3 flex items-center justify-between gap-2")
      .children(
        h.h2.class("text-body font-semibold text-text-primary").children("Group balances"),
        props.onInvite !== undefined &&
          h.button
            .attr("type", "button")
            .class(
              "text-small font-semibold text-text-link hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
            )
            .on("click", props.onInvite)
            .children("Invite"),
      ),
    h.div
      .attr("tabindex", "0")
      .class(
        "group/bal relative -mx-2 -mt-1.5 rounded-md px-2 py-1.5 transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
      )
      .children(
        h.div.class("text-small text-text-secondary").children(statusText),
        h.div
          .class(
            "mt-0.5 text-display leading-[1.15] font-bold tracking-tight tabular-nums",
            heroTone,
          )
          .children(formatMinor(group.yourNetMinor, group.baseCurrency)),
        me !== undefined && renderPopover(h, me, group.name),
      ),
    renderUnsyncedNotice(h, {
      pendingCount: group.pendingCount,
      onSyncNow: props.onSyncNow,
      syncing: props.syncing,
      online: props.online,
    }),
    h.div.class("mt-3").children(
      h.button
        .attr("type", "button")
        .disabled(group.yourNetMinor === 0)
        .class(
          "w-full rounded-md border border-action-secondary-border bg-action-secondary-bg px-3 py-2 text-body font-medium text-text-primary transition-colors hover:bg-surface-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:cursor-default disabled:opacity-45",
        )
        .on("click", props.onSettleUp)
        .children("Settle up"),
    ),
    h.div.class("my-4 h-px bg-surface-hairline"),
    h.div
      .class("-mx-2 flex flex-col gap-1")
      .children(...others.map((member) => renderOtherMemberRow(h, member, group.name))),
  );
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

  return h.div.class("rounded-lg border border-surface-border bg-surface-card p-6").children(
    h.h2.class("mb-3 text-body font-semibold text-text-primary").children("Overall balances"),
    h.div
      .class("flex flex-col gap-3")
      .children(
        h.div.children(
          h.div.class("text-small text-text-secondary").children("You are owed"),
          h.div
            .class(
              "text-2xl leading-[1.15] font-bold tracking-tight text-money-credit tabular-nums",
            )
            .children(formatMinor(owedToYouMinor, "GBP")),
        ),
        h.div.children(
          h.div.class("text-small text-text-secondary").children("You owe"),
          h.div
            .class("text-2xl leading-[1.15] font-bold tracking-tight text-money-debt tabular-nums")
            .children(formatMinor(youOweMinor, "GBP")),
        ),
      ),
    renderUnsyncedNotice(h, {
      pendingCount: props.totalPendingCount,
      onSyncNow: props.onSyncNow,
      syncing: props.syncing,
      online: props.online,
    }),
    h.div.class("my-4 h-px bg-surface-hairline"),
    people.length === 0
      ? h.p.class("text-small text-text-secondary").children("All settled up across all groups.")
      : h.div.class("flex flex-col gap-3").children(
          ...people.map((person) => {
            const tone = person.netMinor > 0 ? "text-money-credit" : "text-money-debt";
            const prefix = person.netMinor > 0 ? "Owes you " : "You owe ";
            return h.div
              .class("flex items-center justify-between gap-2")
              .children(
                h.div
                  .class("min-w-0")
                  .children(
                    h.div
                      .class("truncate text-body font-semibold text-text-primary")
                      .children(person.name),
                    h.div
                      .class("text-small font-medium tabular-nums", tone)
                      .children(
                        prefix,
                        h.strong.class("font-bold").children(formatMinor(person.netMinor, "GBP")),
                      ),
                  ),
                h.button
                  .attr("type", "button")
                  .class(
                    "shrink-0 rounded-md border border-action-secondary-border bg-action-secondary-bg px-2.5 py-1 text-small font-medium text-text-primary hover:bg-surface-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                  )
                  .on("click", props.onSettleGroup(person.groupId))
                  .children("Settle"),
              );
          }),
        ),
  );
};
