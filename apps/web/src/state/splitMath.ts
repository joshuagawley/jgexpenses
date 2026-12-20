import { Schema } from "effect";
import {
  preview_fx_conversion,
  preview_receipt_split_json,
  preview_weighted_split_json,
} from "#/wasm/jgexpenses_core_wasm.js";

export { currencyExponent } from "#/design/MoneyText.ts";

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

const decodeShares = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Array(Schema.Struct({ user_id: Schema.String, amount_minor: Schema.Number })),
  ),
);

const toShares = (sharesJson: string): readonly ComputedSplitShare[] =>
  decodeShares(sharesJson).map((s) => ({ userId: s.user_id, amountMinor: s.amount_minor }));

/** Converts `amountMinor` into `baseCurrency`, or `null` if it has no usable rate. */
export const convertToBaseMinor = (
  amountMinor: number,
  currency: string,
  baseCurrency: string,
  fxRates: Readonly<Record<string, string>>,
): number | null => {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) return null;
  if (currency === baseCurrency) return amountMinor;
  const rate = fxRates[currency];
  if (rate === undefined) return null;
  try {
    const base = Number(preview_fx_conversion(BigInt(amountMinor), currency, baseCurrency, rate));
    return Number.isSafeInteger(base) ? base : null;
  } catch {
    return null;
  }
};

/** Splits `totalMinor` by integer weights, or returns no shares if the input is invalid. */
export const splitWeightedWithPayer = (
  totalMinor: number,
  weights: readonly WeightedSplitEntry[],
  paidBy?: string | undefined,
): readonly ComputedSplitShare[] => {
  if (!Number.isSafeInteger(totalMinor)) return [];
  try {
    return toShares(
      preview_weighted_split_json(
        BigInt(totalMinor),
        JSON.stringify(weights.map((w) => ({ user_id: w.userId, weight: w.weight }))),
        paidBy,
      ),
    );
  } catch {
    return [];
  }
};

/** Splits `totalMinor` equally across `participants`, absorbing odd pennies into `paidBy`. */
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

/** Splits an itemized receipt, sharing tax, tip and discount in proportion to each person's items. */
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
  for (const item of input.items) {
    const error = validateItemForReceipt(item);
    if (error !== null) return { ok: false, error };
  }
  try {
    const shares = toShares(
      preview_receipt_split_json(
        JSON.stringify({
          items: input.items.map((i) => ({
            name: i.name,
            total_minor: i.totalMinor,
            assigned_to: i.assignedTo,
          })),
          tax_minor: input.taxMinor,
          tip_minor: input.tipMinor,
          discount_minor: input.discountMinor,
          paid_by: input.paidBy,
        }),
      ),
    );
    const grandTotalMinor = shares.reduce((sum, s) => sum + s.amountMinor, 0);
    return { ok: true, grandTotalMinor, shares };
  } catch {
    // The checks above cover every other reason the core rejects a receipt.
    return { ok: false, error: "Discount exceeds items plus tax and tip." };
  }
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
