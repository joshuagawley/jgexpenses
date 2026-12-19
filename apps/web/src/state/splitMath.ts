export interface ComputedSplitShare {
  readonly userId: string;
  readonly amountMinor: number;
}

export interface WeightedSplitEntry {
  readonly userId: string;
  readonly weight: number;
}

export interface ReceiptSplitLineItem {
  readonly name: string;
  readonly totalMinor: number;
  readonly assignedTo: readonly string[];
}

export type ReceiptSplitPreviewResult =
  | {
      readonly ok: true;
      readonly grandTotalMinor: number;
      readonly shares: readonly ComputedSplitShare[];
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

export const currencyExponent = (currency: string): number => {
  try {
    return (
      new Intl.NumberFormat("en-GB", { style: "currency", currency }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
};

const parseDecimalRate = (raw: string): { readonly num: bigint; readonly scale: number } | null => {
  const trimmed = raw.trim();
  const match = /^(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) return null;
  const intPart = match[1] ?? "0";
  const fracPart = match[2] ?? "";
  const num = BigInt(`${intPart}${fracPart}`);
  if (num <= 0n) return null;
  return { num, scale: fracPart.length };
};

const compareUserIds = (a: string, b: string): number => {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
};

const compareRemainderEntries = (
  a: { readonly userId: string; readonly remainder: bigint },
  b: { readonly userId: string; readonly remainder: bigint },
  paidBy: string | undefined,
): number => {
  if (b.remainder !== a.remainder) {
    return b.remainder > a.remainder ? 1 : -1;
  }
  const aIsPayer = paidBy !== undefined && a.userId === paidBy ? 1 : 0;
  const bIsPayer = paidBy !== undefined && b.userId === paidBy ? 1 : 0;
  if (bIsPayer !== aIsPayer) {
    return bIsPayer - aIsPayer;
  }
  return compareUserIds(a.userId, b.userId);
};

/**
 * Converts `amountMinor` from `currency` into `baseCurrency` using exact BigInt banker's rounding
 * (`MidpointNearestEven`) matching `shared/domain/src/fx.rs::FxRate::convert`.
 */
export const convertToBaseMinor = (
  amountMinor: number,
  currency: string,
  baseCurrency: string,
  fxRates: Readonly<Record<string, string>>,
): number | null => {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) return null;
  if (currency === baseCurrency) return amountMinor;
  const rateRaw = fxRates[currency];
  if (rateRaw === undefined) return null;
  const parsed = parseDecimalRate(rateRaw);
  if (!parsed) return null;

  const fromExp = currencyExponent(currency);
  const toExp = currencyExponent(baseCurrency);
  const numerator = BigInt(amountMinor) * parsed.num * 10n ** BigInt(toExp);
  const denominator = 10n ** BigInt(fromExp + parsed.scale);

  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  const twiceRemainder = remainder * 2n;

  let rounded = quotient;
  if (twiceRemainder > denominator || (twiceRemainder === denominator && quotient % 2n !== 0n)) {
    rounded += 1n;
  }
  const asNum = Number(rounded);
  return Number.isSafeInteger(asNum) ? asNum : null;
};

const aggregateWeights = (
  weights: readonly WeightedSplitEntry[],
): { readonly aggregated: Map<string, bigint>; readonly totalWeight: bigint } | null => {
  const aggregated = new Map<string, bigint>();
  let totalWeight = 0n;
  for (const entry of weights) {
    if (!Number.isFinite(entry.weight) || entry.weight < 0) return null;
    const w = BigInt(Math.trunc(entry.weight));
    totalWeight += w;
    aggregated.set(entry.userId, (aggregated.get(entry.userId) ?? 0n) + w);
  }
  return totalWeight > 0n ? { aggregated, totalWeight } : null;
};

/**
 * Splits `totalMinor` proportionally by integer weights using Hamilton (largest-remainder) rounding.
 * Equal remainders break toward `paidBy` first, then ascending `userId`, matching Rust `split_weighted_with_payer`.
 */
export const splitWeightedWithPayer = (
  totalMinor: number,
  weights: readonly WeightedSplitEntry[],
  paidBy?: string | undefined,
): readonly ComputedSplitShare[] => {
  if (!Number.isSafeInteger(totalMinor) || totalMinor < 0 || weights.length === 0) {
    return [];
  }
  const grouped = aggregateWeights(weights);
  if (!grouped) return [];

  const total = BigInt(totalMinor);
  const entries: Array<{ userId: string; amount: bigint; remainder: bigint }> = [];
  let floorSum = 0n;

  for (const [userId, weight] of grouped.aggregated.entries()) {
    const numerator = total * weight;
    const floorVal = numerator / grouped.totalWeight;
    floorSum += floorVal;
    entries.push({ userId, amount: floorVal, remainder: numerator % grouped.totalWeight });
  }

  let leftover = total - floorSum;
  entries.sort((a, b) => compareRemainderEntries(a, b, paidBy));
  for (const entry of entries) {
    if (leftover <= 0n) break;
    entry.amount += 1n;
    leftover -= 1n;
  }

  entries.sort((a, b) => compareUserIds(a.userId, b.userId));
  return entries.map((e) => ({ userId: e.userId, amountMinor: Number(e.amount) }));
};

/**
 * Splits `totalMinor` equally across `participants`, absorbing odd pennies into `paidBy`.
 */
export const splitEqualForPayer = (
  totalMinor: number,
  participants: readonly string[],
  paidBy: string,
): readonly ComputedSplitShare[] =>
  splitWeightedWithPayer(
    totalMinor,
    participants.map((userId) => ({ userId, weight: 1 })),
    paidBy,
  );

const validateItemForReceipt = (item: ReceiptSplitLineItem): string | null => {
  if (item.name.trim().length === 0) {
    return "Each receipt item needs a name.";
  }
  if (!Number.isSafeInteger(item.totalMinor) || item.totalMinor < 0) {
    return "Each item price must be zero or positive.";
  }
  if (item.assignedTo.length === 0) {
    return `Assign "${item.name}" to at least one person.`;
  }
  return null;
};

const accumulateReceiptSubtotals = (
  items: readonly ReceiptSplitLineItem[],
  paidBy: string | undefined,
):
  | { readonly ok: true; readonly subtotals: Map<string, number>; readonly itemsTotal: number }
  | { readonly ok: false; readonly error: string } => {
  const subtotals = new Map<string, number>();
  let itemsTotal = 0;

  for (const item of items) {
    const err = validateItemForReceipt(item);
    if (err !== null) {
      return { ok: false, error: err };
    }
    itemsTotal += item.totalMinor;
    for (const share of splitEqualForPayer(item.totalMinor, item.assignedTo, paidBy ?? "")) {
      subtotals.set(share.userId, (subtotals.get(share.userId) ?? 0) + share.amountMinor);
    }
  }

  return subtotals.size === 0
    ? { ok: false, error: "Assign items to at least one person." }
    : { ok: true, subtotals, itemsTotal };
};

/**
 * Splits an itemized receipt with proportional tax, tip, and basket discount,
 * matching `shared/domain/src/splits.rs::split_receipt`.
 */
export const splitReceiptPreview = (input: {
  readonly items: readonly ReceiptSplitLineItem[];
  readonly taxMinor: number;
  readonly tipMinor: number;
  readonly discountMinor: number;
  readonly paidBy?: string | undefined;
}): ReceiptSplitPreviewResult => {
  if (input.taxMinor < 0 || input.tipMinor < 0 || input.discountMinor < 0) {
    return { ok: false, error: "Tax, tip, and discount must be zero or positive." };
  }
  if (input.items.length === 0) {
    return { ok: false, error: "Add at least one receipt item." };
  }

  const acc = accumulateReceiptSubtotals(input.items, input.paidBy);
  if (!acc.ok) return acc;

  const grandTotalMinor = acc.itemsTotal + input.taxMinor + input.tipMinor - input.discountMinor;
  if (grandTotalMinor < 0) {
    return { ok: false, error: "Discount exceeds items plus tax and tip." };
  }

  const weights: WeightedSplitEntry[] = [...acc.subtotals.entries()].map(([userId, weight]) => ({
    userId,
    weight,
  }));
  const effectiveWeights = weights.every((w) => w.weight === 0)
    ? weights.map((w) => ({ userId: w.userId, weight: 1 }))
    : weights;

  return {
    ok: true,
    grandTotalMinor,
    shares: splitWeightedWithPayer(grandTotalMinor, effectiveWeights, input.paidBy),
  };
};

export type InferredSplitDefaults =
  | {
      readonly mode: "equal";
      readonly selectedUserIds: readonly string[];
    }
  | {
      readonly mode: "exact";
      readonly exactMinorByUser: Readonly<Record<string, number>>;
    };

export const inferSplitDefaults = (
  baseAmountMinor: number,
  payerId: string,
  shares: readonly { readonly userId: string; readonly amountMinor: number }[],
  memberUserIds: readonly string[],
): InferredSplitDefaults => {
  const shareIds = shares.map((s) => s.userId);
  const equal = splitEqualForPayer(baseAmountMinor, shareIds, payerId);
  const equalByUser = new Map(equal.map((s) => [s.userId, s.amountMinor]));
  const isEqual =
    shares.length > 0 &&
    shares.length === equal.length &&
    shares.every((s) => equalByUser.get(s.userId) === s.amountMinor);

  if (isEqual) {
    return { mode: "equal", selectedUserIds: shareIds };
  }

  const exactMinorByUser: Record<string, number> = {};
  for (const uid of memberUserIds) {
    exactMinorByUser[uid] = 0;
  }
  for (const share of shares) {
    exactMinorByUser[share.userId] = share.amountMinor;
  }
  return { mode: "exact", exactMinorByUser };
};
