import { NUMBER_LOCALE } from "#/i18n/locale.ts";

/** A number as an amount field shows it, with at least `minDigits` decimal places. */
export const formatAmount = (
  value: number,
  maxDigits: number,
  minDigits = 0,
  locale = NUMBER_LOCALE,
): string =>
  new Intl.NumberFormat(locale, {
    minimumFractionDigits: minDigits,
    maximumFractionDigits: maxDigits,
  }).format(value);

const decimalSeparator = (locale: string): string =>
  new Intl.NumberFormat(locale).formatToParts(0.1).find((part) => part.type === "decimal")?.value ??
  ".";

const GROUPED = /^\d{1,3}(?:[.,]\d{2,3})*[.,]\d{3}$/;

/** Where the decimals start, or -1 when every separator in `text` groups thousands. */
const decimalIndex = (text: string, locale: string): number => {
  const separators = text.match(/[.,]/g) ?? [];
  const last = separators.at(-1);
  if (last === undefined) return -1;
  const index = text.lastIndexOf(last);
  // "1,234.50" and "1.234,50": the last of two kinds is the decimal one.
  if (new Set(separators).size > 1) return index;
  if (separators.length > 1) return -1;
  // "16,40" is not 1640 anywhere, but "1,234" is 1234 where commas group thousands.
  return last === decimalSeparator(locale) || !GROUPED.test(text) ? index : -1;
};

/**
 * Reads a typed amount, or gives null when it is not one. Either separator can start the
 * decimals, as people and keyboards do not always use their region's.
 */
export const parseAmount = (
  text: string,
  maxDigits: number,
  locale = NUMBER_LOCALE,
): number | null => {
  const compact = text.replace(/[\s'’]/g, "");
  if (!/^[\d.,]*\d[\d.,]*$/.test(compact)) return null;
  const index = decimalIndex(compact, locale);
  const whole = index === -1 ? compact : compact.slice(0, index);
  const fraction = index === -1 ? "" : compact.slice(index + 1);
  if (fraction.length > maxDigits) return null;
  if (/[.,]/.test(whole) && !GROUPED.test(whole)) return null;
  return Number(`${whole.replace(/[.,]/g, "") || "0"}.${fraction || "0"}`);
};
