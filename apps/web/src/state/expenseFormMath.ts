import { Schema } from "effect";
import { formatDateParts, formatMinor } from "#/design/MoneyText.ts";
import { formatAmount } from "#/i18n/amountText.ts";
import { messages } from "#/i18n/index.ts";
import {
  fromMinorUnits,
  isSupportedAmount,
  localIsoDate,
  toMinorUnits,
} from "#/state/amountInput.ts";
import type {
  BankTransaction,
  DayRate,
  GroupSnapshot,
  LedgerEntry,
  RecurringExpenseInfo,
  SplitSpec,
} from "#/state/ledgerSelectors.ts";
import {
  convertToBaseMinor,
  currencyExponent,
  splitEqualForPayer,
  splitWeightedWithPayer,
} from "#/state/splitMath.ts";

export const SplitMode = Schema.Literals(["equal", "exact", "shares", "percent"]);
export type SplitMode = typeof SplitMode.Type;

export const SPLIT_MODE_OPTIONS = [
  { value: "equal", label: messages.split.equal },
  { value: "exact", label: messages.split.exact },
  { value: "shares", label: messages.split.shares },
  { value: "percent", label: messages.split.percent },
] as const;

const COMMON_CURRENCIES = ["GBP", "EUR", "USD"] as const;

export const buildCurrencyOptions = (
  group: GroupSnapshot,
  initialCurrency: string | undefined,
  /** Stays on offer when the expense moves to a group that has no rate for it. */
  selectedCurrency?: string,
): ReadonlyArray<{ readonly value: string; readonly label: string }> => {
  const seen = new Set<string>();
  const codes: string[] = [];
  const pushUnique = (code: string | undefined) => {
    if (code && !seen.has(code)) {
      seen.add(code);
      codes.push(code);
    }
  };

  pushUnique(group.baseCurrency);
  pushUnique(initialCurrency);
  const available = Object.keys(group.fxRates).sort();
  for (const code of COMMON_CURRENCIES) {
    if (code in group.fxRates) {
      pushUnique(code);
    }
  }
  for (const code of available) {
    pushUnique(code);
  }
  pushUnique(selectedCurrency);
  return codes.map((code) => ({ value: code, label: code }));
};

export const buildInitialPercentMap = (
  memberIds: readonly string[],
): Record<string, number | null> => {
  const out: Record<string, number | null> = {};
  if (memberIds.length === 0) return out;
  const baseBps = Math.floor(10000 / memberIds.length);
  const remainderBps = 10000 - baseBps * memberIds.length;
  memberIds.forEach((uid, idx) => {
    const bps = baseBps + (idx === 0 ? remainderBps : 0);
    out[uid] = bps / 100;
  });
  return out;
};

export interface Conversion {
  /** The expense total in the group's currency, or `null` without a usable amount or rate. */
  readonly targetBaseMinor: number | null;
  readonly dayRate?: DayRate | undefined;
  readonly unchanged: boolean;
}

/**
 * Mirrors the core: the official rate for the day if known, else the rate the expense already
 * has, else the latest cached rate. An edit that touches neither amount nor date keeps its total.
 */
export const convertExpense = (
  props: {
    readonly group: GroupSnapshot;
    readonly initialEntry?: LedgerEntry | undefined;
    readonly dayRate?: DayRate | null | undefined;
  },
  amount: number | null,
  currency: string,
  date: string,
): Conversion => {
  if (!isSupportedAmount(amount, currency)) return { targetBaseMinor: null, unchanged: false };
  const { group, initialEntry } = props;
  const origMinor = toMinorUnits(amount, currency);
  const sameCurrency = initialEntry?.currency === currency;
  if (
    sameCurrency &&
    origMinor === initialEntry?.amountMinor &&
    date === initialEntry.isoDate.slice(0, 10)
  ) {
    return { targetBaseMinor: initialEntry.baseAmountMinor, unchanged: true };
  }
  const found = props.dayRate;
  const dayRate =
    found?.from === currency && found.to === group.baseCurrency && found.date === date
      ? found
      : undefined;
  const existingRate = sameCurrency ? initialEntry?.fxRateValue : undefined;
  const rate = dayRate?.rate ?? existingRate ?? group.fxRates[currency];
  return {
    targetBaseMinor: convertToBaseMinor(origMinor, currency, group.baseCurrency, rate),
    dayRate,
    unchanged: false,
  };
};

/** Which rate was used, if saying so helps. */
export const rateNote = ({ dayRate, unchanged }: Conversion): readonly string[] => {
  if (unchanged) return [];
  if (dayRate === undefined) return [messages.expenseForm.estimatedRate];
  return [messages.expenseForm.ecbRate(formatDateParts(dayRate.rateDate).dayMonth)];
};

export interface ExpensePerson {
  readonly userId: string;
  readonly name: string;
}

/** The group's members, and anyone who has left but is part of `entry`. */
export const expensePeople = (
  group: GroupSnapshot,
  entry: LedgerEntry | undefined,
): readonly ExpensePerson[] => {
  const people = new Map<string, ExpensePerson>(group.members.map((m) => [m.userId, m]));
  if (entry !== undefined) {
    for (const person of [...entry.shares, { userId: entry.payerId, name: entry.payerName }]) {
      if (!people.has(person.userId)) people.set(person.userId, person);
    }
  }
  return [...people.values()];
};

export type SplitBuildResult =
  | {
      readonly ok: true;
      readonly split: SplitSpec;
      readonly preview: ReadonlyArray<{ readonly userId: string; readonly amountMinor: number }>;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly preview: ReadonlyArray<{ readonly userId: string; readonly amountMinor: number }>;
    };

export interface BuildSplitArgs {
  readonly splitMode: SplitMode;
  readonly people: readonly ExpensePerson[];
  readonly baseCurrency: string;
  readonly paidBy: string;
  readonly targetBaseMinor: number | null;
  /** Null for everyone. */
  readonly equalMemberIds: readonly string[] | null;
  readonly exactAmounts: Readonly<Record<string, number | null>>;
  readonly shareWeights: Readonly<Record<string, number | null>>;
  readonly percentValues: Readonly<Record<string, number | null>>;
}

const buildEqualSplit = (args: BuildSplitArgs): SplitBuildResult => {
  const participants = args.people
    .map((m) => m.userId)
    .filter((id) => args.equalMemberIds?.includes(id) ?? true);
  if (participants.length === 0) {
    return { ok: false, error: messages.split.nobody, preview: [] };
  }
  const preview =
    args.targetBaseMinor !== null
      ? splitEqualForPayer(args.targetBaseMinor, participants, args.paidBy)
      : [];
  return { ok: true, split: { mode: "equal", participants }, preview };
};

const buildExactSplit = (args: BuildSplitArgs): SplitBuildResult => {
  const baseCurrency = args.baseCurrency;
  const baseFactor = 10 ** currencyExponent(baseCurrency);
  const splits: Array<{ user_id: string; amount_minor: number }> = [];
  let sumMinor = 0;

  for (const member of args.people) {
    const raw = args.exactAmounts[member.userId] ?? 0;
    if (!Number.isFinite(raw) || raw < 0) {
      return { ok: false, error: messages.split.exactNegative, preview: [] };
    }
    const minor = Math.round(raw * baseFactor);
    sumMinor += minor;
    if (minor > 0) {
      splits.push({ user_id: member.userId, amount_minor: minor });
    }
  }
  const preview = splits.map((s) => ({ userId: s.user_id, amountMinor: s.amount_minor }));
  if (splits.length === 0) {
    return { ok: false, error: messages.split.exactEmpty, preview };
  }
  if (args.targetBaseMinor !== null && sumMinor !== args.targetBaseMinor) {
    const diff = args.targetBaseMinor - sumMinor;
    const hint =
      diff > 0
        ? messages.split.leftToAssign(formatMinor(diff, baseCurrency))
        : messages.split.overTotal(formatMinor(-diff, baseCurrency));
    return { ok: false, error: hint, preview };
  }
  return { ok: true, split: { mode: "exact", splits }, preview };
};

const buildSharesSplit = (args: BuildSplitArgs): SplitBuildResult => {
  const weights: Array<{ user_id: string; weight: number }> = [];
  for (const member of args.people) {
    const raw = args.shareWeights[member.userId] ?? 1;
    if (!Number.isFinite(raw) || raw < 0 || !Number.isInteger(raw)) {
      return { ok: false, error: messages.split.sharesWhole, preview: [] };
    }
    if (raw > 0) {
      weights.push({ user_id: member.userId, weight: raw });
    }
  }
  if (weights.length === 0) {
    return { ok: false, error: messages.split.sharesEmpty, preview: [] };
  }
  const preview =
    args.targetBaseMinor !== null
      ? splitWeightedWithPayer(
          args.targetBaseMinor,
          weights.map((w) => ({ userId: w.user_id, weight: w.weight })),
          args.paidBy,
        )
      : [];
  return { ok: true, split: { mode: "weighted", weights }, preview };
};

const buildPercentSplit = (args: BuildSplitArgs): SplitBuildResult => {
  const weights: Array<{ user_id: string; weight: number }> = [];
  let sumBps = 0;
  for (const member of args.people) {
    const raw = args.percentValues[member.userId] ?? 0;
    if (!Number.isFinite(raw) || raw < 0) {
      return { ok: false, error: messages.split.percentNegative, preview: [] };
    }
    const bps = Math.round(raw * 100);
    sumBps += bps;
    if (bps > 0) {
      weights.push({ user_id: member.userId, weight: bps });
    }
  }
  const preview =
    args.targetBaseMinor !== null && weights.length > 0
      ? splitWeightedWithPayer(
          args.targetBaseMinor,
          weights.map((w) => ({ userId: w.user_id, weight: w.weight })),
          args.paidBy,
        )
      : [];
  if (sumBps !== 10000 || weights.length === 0) {
    const diff = Math.abs(10000 - sumBps) / 100;
    const diffPct = formatAmount(diff, 2, Number.isInteger(diff) ? 0 : 2);
    const msg =
      sumBps < 10000 ? messages.split.percentLeft(diffPct) : messages.split.percentOver(diffPct);
    return { ok: false, error: msg, preview };
  }
  return { ok: true, split: { mode: "weighted", weights }, preview };
};

export const buildSplitSpec = (args: BuildSplitArgs): SplitBuildResult => {
  switch (args.splitMode) {
    case "equal":
      return buildEqualSplit(args);
    case "exact":
      return buildExactSplit(args);
    case "shares":
      return buildSharesSplit(args);
    case "percent":
      return buildPercentSplit(args);
  }
};

/** Starting field values: from the expense being edited, the bank row being split, or blank. */
export const initialFields = (
  source: LedgerEntry | BankTransaction | undefined,
  baseCurrency: string,
  defaultPayerId: string,
) => {
  if (source === undefined) {
    return {
      values: {
        description: "",
        currency: baseCurrency,
        payerId: defaultPayerId,
        occurredOn: localIsoDate(),
      },
      amount: null,
    };
  }
  return {
    values: {
      description: "merchant" in source ? source.merchant : source.title,
      currency: source.currency,
      payerId: "merchant" in source ? defaultPayerId : source.payerId,
      occurredOn: source.isoDate.slice(0, 10),
    },
    amount: fromMinorUnits(source.amountMinor, source.currency),
  };
};

/** The split part of the form for a saved `split`, leaving out anyone who is not in `memberIds`. */
const splitFields = (split: SplitSpec, memberIds: readonly string[], baseCurrency: string) => {
  switch (split.mode) {
    case "equal":
      return {
        splitMode: "equal" as const,
        equalMemberIds: memberIds.filter((id) => split.participants.includes(id)),
      };
    case "exact": {
      const minorByUser = new Map(split.splits.map((s) => [s.user_id, s.amount_minor]));
      return {
        splitMode: "exact" as const,
        exactAmounts: Object.fromEntries(
          memberIds.map((id) => [id, fromMinorUnits(minorByUser.get(id) ?? 0, baseCurrency)]),
        ),
      };
    }
    case "weighted": {
      const weightByUser = new Map(split.weights.map((w) => [w.user_id, w.weight]));
      const total = split.weights.reduce((sum, w) => sum + w.weight, 0);
      const values = (scale: number) =>
        Object.fromEntries(memberIds.map((id) => [id, (weightByUser.get(id) ?? 0) / scale]));
      // Percentages are saved as hundredths of a percent.
      return total === 10_000
        ? { splitMode: "percent" as const, percentValues: values(100) }
        : { splitMode: "shares" as const, shareWeights: values(1) };
    }
  }
};

/** Starting form values for changing a repeating expense. */
export const recurringFields = (recurring: RecurringExpenseInfo, group: GroupSnapshot) => {
  const memberIds = group.members.map((m) => m.userId);
  return {
    values: {
      description: recurring.description,
      currency: recurring.currency,
      // Someone who has left can no longer pay, so another payer must be picked.
      payerId: memberIds.includes(recurring.paidBy) ? recurring.paidBy : "",
      occurredOn: recurring.startDate,
    },
    amount: fromMinorUnits(recurring.amountMinor, recurring.currency),
    split: splitFields(recurring.split, memberIds, group.baseCurrency),
  };
};
