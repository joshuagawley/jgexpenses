import { formatAmount } from "#/i18n/amountText.ts";
import { messages } from "#/i18n/index.ts";
import { currencyExponent } from "#/state/splitMath.ts";

export const MAX_EXPENSE_AMOUNT = 1_000_000_000;

/** E.g. "16.40", or "1640" for a currency without decimals. */
export const exampleAmount = (value: number, digits = 2): string =>
  digits === 0 ? String(value * 100) : formatAmount(value, digits, digits);

export const positiveAmountMessage = (example = 16.4): string =>
  messages.expenseForm.amountPositive(exampleAmount(example));

export const AMOUNT_LIMIT_MESSAGE = messages.expenseForm.amountTooLarge(
  formatAmount(MAX_EXPENSE_AMOUNT, 0),
);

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
): string | null => {
  if (!showError) return null;
  if (amount === null) return messages.expenseForm.amountRequired;
  if (!Number.isFinite(amount) || amount <= 0) {
    return positiveAmountMessage();
  }
  if (!isSupportedAmount(amount, currency)) {
    return AMOUNT_LIMIT_MESSAGE;
  }
  return null;
};
