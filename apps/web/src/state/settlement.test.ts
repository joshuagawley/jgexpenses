import { UiSchema } from "@effect/ui";
import { Html, HtmlServer } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  balancePresentation,
  computeOverallBalances,
  HeroBalance,
  ledgerEdgeRuleClass,
} from "#/design/GroupBalanceCard.ts";
import {
  type BreakdownLine,
  type GroupSnapshot,
  settlementsForGroup,
} from "#/state/ledgerSelectors.ts";

const ME = "00000000-0000-0000-0000-000000000001";
const BEA = "00000000-0000-0000-0000-000000000002";
const CAL = "00000000-0000-0000-0000-000000000003";

const member = (
  userId: string,
  name: string,
  netMinor: number,
  breakdown: readonly BreakdownLine[],
) => ({
  userId,
  name,
  fullName: name,
  email: `${name}@example.com`,
  initials: name.slice(0, 2),
  isMe: userId === ME,
  netMinor,
  breakdown,
});

const owes = (otherUserId: string, otherName: string, amountMinor: number): BreakdownLine => ({
  otherUserId,
  otherName,
  direction: "debt",
  amountMinor,
});
const isOwedBy = (otherUserId: string, otherName: string, amountMinor: number): BreakdownLine => ({
  otherUserId,
  otherName,
  direction: "credit",
  amountMinor,
});

const makeGroup = (
  groupId: string,
  baseCurrency: string,
  yourNetMinor: number,
  breakdown: readonly BreakdownLine[],
): GroupSnapshot => ({
  groupId,
  name: groupId,
  baseCurrency,
  fxRates: {},
  pendingCount: 0,
  lastSeq: 1,
  yourNetMinor,
  yourSyncedNetMinor: yourNetMinor,
  members: [
    member(ME, "You", yourNetMinor, breakdown),
    member(BEA, "Bea", 0, []),
    member(CAL, "Cal", 0, []),
  ],
  entries: [],
  failedItems: [],
});

describe("settlementsForGroup", () => {
  it("pays the member who is owed, not the first other member", () => {
    const group = makeGroup("trip", "GBP", -10_000, [owes(CAL, "Cal", 10_000)]);
    expect(settlementsForGroup(group, null, { [CAL]: 10_000 })).toEqual([
      { fromUserId: ME, toUserId: CAL, amountMinor: 10_000 },
    ]);
  });

  it("settles each debt separately, in part, or only the chosen person", () => {
    const group = makeGroup("trip", "GBP", -10_000, [
      owes(CAL, "Cal", 7_000),
      owes(BEA, "Bea", 3_000),
    ]);
    const full = { [CAL]: 7_000, [BEA]: 3_000 };
    expect(settlementsForGroup(group, null, full)).toEqual([
      { fromUserId: ME, toUserId: CAL, amountMinor: 7_000 },
      { fromUserId: ME, toUserId: BEA, amountMinor: 3_000 },
    ]);
    expect(settlementsForGroup(group, null, { [CAL]: 2_500 })).toEqual([
      { fromUserId: ME, toUserId: CAL, amountMinor: 2_500 },
    ]);
    expect(settlementsForGroup(group, BEA, full)).toEqual([
      { fromUserId: ME, toUserId: BEA, amountMinor: 3_000 },
    ]);
  });

  it("records the other person as payer when you are owed, and nothing when settled", () => {
    expect(
      settlementsForGroup(makeGroup("trip", "GBP", 500, [isOwedBy(BEA, "Bea", 500)]), null, {
        [BEA]: 500,
      }),
    ).toEqual([{ fromUserId: BEA, toUserId: ME, amountMinor: 500 }]);
    expect(settlementsForGroup(makeGroup("trip", "GBP", 0, []), null, {})).toEqual([]);
  });
});

describe("computeOverallBalances", () => {
  it("keeps the same person separate per group and totals each currency separately", () => {
    const { people, totals } = computeOverallBalances([
      makeGroup("home", "GBP", -1_000, [owes(BEA, "Bea", 1_000)]),
      makeGroup("lisbon", "EUR", 400, [isOwedBy(BEA, "Bea", 400)]),
      makeGroup("flat", "GBP", 250, [isOwedBy(BEA, "Bea", 250)]),
    ]);

    expect(people.map((p) => [p.groupId, p.baseCurrency, p.netMinor])).toEqual([
      ["home", "GBP", -1_000],
      ["lisbon", "EUR", 400],
      ["flat", "GBP", 250],
    ]);
    expect(totals).toEqual([
      { currency: "GBP", owedToYouMinor: 250, youOweMinor: 1_000 },
      { currency: "EUR", owedToYouMinor: 400, youOweMinor: 0 },
    ]);
  });
});

describe("balancePresentation", () => {
  it("colours only your own balances", () => {
    expect([1, -1, 0].map((minor) => balancePresentation(minor, "you").tone)).toEqual([
      "credit",
      "debt",
      "secondary",
    ]);
    expect([1, -1, 0].map((minor) => balancePresentation(minor, "member").tone)).toEqual([
      "primary",
      "primary",
      "secondary",
    ]);
  });
});

describe("ledgerEdgeRuleClass", () => {
  it("maps positive, negative, and settled balances to semantic leading edge rules", () => {
    expect(ledgerEdgeRuleClass(100)).toBe("border-l-4 border-l-money-credit");
    expect(ledgerEdgeRuleClass(-100)).toBe("border-l-4 border-l-money-debt");
    expect(ledgerEdgeRuleClass(0)).toBe("border-l-4 border-l-surface-border");
  });
});

describe("HeroBalance", () => {
  const render = (netMinor: number) => {
    const Host = Html.component({
      name: "HeroBalanceHost",
      model: Schema.Null,
      message: UiSchema.TaggedEnum({ Noop: {} }),
    }).make({
      init: () => null,
      update: ($) => $.model,
      view: (h) => HeroBalance(h, netMinor, "GBP"),
    });
    return Effect.runPromise(HtmlServer.renderToHtml(Host, {}));
  };

  it("shows the amount only while something is owed", async () => {
    const settled = await render(0);
    expect(settled.html).toContain("All settled up");
    expect(settled.html).not.toContain("£0.00");
    expect((await render(-500)).html).toContain("£5.00");
  });
});
