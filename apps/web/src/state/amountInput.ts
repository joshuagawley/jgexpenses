import { currencyExponent } from "#/state/splitMath.ts";

export const MAX_EXPENSE_AMOUNT = 1_000_000_000;

/** Today as `YYYY-MM-DD` in the user's own time zone. */
export const localIsoDate = (): string => new Date().toLocaleDateString("en-CA");

export const toMinorUnits = (amount: number, currency: string): number =>
  Math.round(amount * 10 ** currencyExponent(currency));

export const fromMinorUnits = (minor: number, currency: string): number =>
  minor / 10 ** currencyExponent(currency);

export const isSupportedAmount = (amount: number | null, currency: string): amount is number =>
  amount !== null &&
  Number.isFinite(amount) &&
  amount > 0 &&
  amount <= MAX_EXPENSE_AMOUNT &&
  Number.isSafeInteger(toMinorUnits(amount, currency));

export const validateAmount = (
  amount: number | null,
  currency: string,
  showError: boolean,
  example = "16.40",
): string | null => {
  if (!showError) return null;
  if (amount === null) return "Enter an amount.";
  if (!Number.isFinite(amount) || amount <= 0) {
    return `Enter a positive amount (e.g. ${example}).`;
  }
  if (!isSupportedAmount(amount, currency)) {
    return "Enter an amount up to 1,000,000,000.";
  }
  return null;
};
