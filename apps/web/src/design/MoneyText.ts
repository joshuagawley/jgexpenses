import type { Html } from "@effect/ui/html";
import { messages } from "#/i18n/index.ts";
import { DATE_LOCALE, NUMBER_LOCALE } from "#/i18n/locale.ts";
import { ledgerCoreReady } from "#/state/ledgerCore.ts";
import { currency_exponent } from "#/wasm/jgexpenses_core_wasm.js";

export type MoneyTone = "credit" | "debt" | "neutral" | "muted";

export interface MoneyTextProps {
  readonly amountMinor: number;
  readonly currency: string;
  readonly baseAmountMinor?: number | undefined;
  readonly baseCurrency?: string | undefined;
  readonly tone?: MoneyTone | undefined;
  readonly className?: string | undefined;
}

interface CurrencyFormatEntry {
  readonly formatter: Intl.NumberFormat | null;
  readonly fractionDigits: number;
  readonly scale: number;
}

const currencyFormatCache = new Map<string, CurrencyFormatEntry>();

/**
 * `Intl` rounds some ISO 4217 currencies (e.g. HUF) to whole units, but ledger amounts
 * are stored in the Rust core's minor units, so its digit count wins once it has loaded.
 */
const getCurrencyFormat = (currency: string, locale = NUMBER_LOCALE): CurrencyFormatEntry => {
  const cacheKey = `${locale}:${currency}`;
  const cached = currencyFormatCache.get(cacheKey);
  if (cached !== undefined) return cached;

  let entry: CurrencyFormatEntry;
  try {
    const ledgerDigits = ledgerCoreReady() ? currency_exponent(currency) : undefined;
    const formatter = new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: ledgerDigits,
      maximumFractionDigits: ledgerDigits,
    });
    const fractionDigits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
    entry = {
      formatter,
      fractionDigits,
      scale: 10 ** fractionDigits,
    };
  } catch {
    entry = {
      formatter: null,
      fractionDigits: 2,
      scale: 100,
    };
  }
  if (ledgerCoreReady()) currencyFormatCache.set(cacheKey, entry);
  return entry;
};

const dateFormats = (locale: string) => {
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
  return {
    monthShort: format({ month: "short" }),
    dayMonth: format({ day: "numeric", month: "short" }),
    monthYear: format({ month: "long", year: "numeric" }),
  };
};

const REGION_DATE_FORMATS = dateFormats(DATE_LOCALE);

export const currencyExponent = (currency: string): number =>
  getCurrencyFormat(currency).fractionDigits;

/** What one unit of another currency is worth, with every decimal place of `rate`. */
export const formatRate = (rate: string, currency: string, locale = NUMBER_LOCALE): string => {
  const digits = rate.split(".")[1]?.length ?? 0;
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(Number(rate));
};

export const formatMinor = (minor: number, currency = "GBP", locale = NUMBER_LOCALE): string => {
  const entry = getCurrencyFormat(currency, locale);
  const absMajor = Math.abs(minor) / entry.scale;
  return entry.formatter
    ? entry.formatter.format(absMajor)
    : `${currency} ${absMajor.toFixed(entry.fractionDigits)}`;
};

export interface DateParts {
  /** "04" and "Sept", for showing one above the other. Side by side, use `dayMonth`. */
  readonly day: string;
  readonly monthShort: string;
  /** E.g. "4 Sept", in the region's order. */
  readonly dayMonth: string;
  readonly monthYear: string;
}

const DAY_MS = 86_400_000;
const regionDateParts = new Map<number, DateParts>();

const datePartsIn = (d: Date, formats: ReturnType<typeof dateFormats>): DateParts => ({
  day: String(d.getUTCDate()).padStart(2, "0"),
  monthShort: formats.monthShort.format(d),
  dayMonth: formats.dayMonth.format(d),
  monthYear: formats.monthYear.format(d),
});

export const formatDateParts = (isoDate: string, locale?: string): DateParts => {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) {
    return {
      day: "--",
      monthShort: "---",
      dayMonth: messages.dates.unknown,
      monthYear: messages.dates.unknown,
    };
  }
  if (locale !== undefined) return datePartsIn(d, dateFormats(locale));
  const day = Math.floor(d.getTime() / DAY_MS);
  const known = regionDateParts.get(day);
  if (known !== undefined) return known;
  const parts = datePartsIn(d, REGION_DATE_FORMATS);
  regionDateParts.set(day, parts);
  return parts;
};

const toneClass = (tone: MoneyTone): string => {
  switch (tone) {
    case "credit":
      return "text-money-credit";
    case "debt":
      return "text-money-debt";
    case "muted":
      return "text-text-secondary";
    case "neutral":
      return "text-money-neutral";
  }
};

/**
 * Shared design-system primitive matching `MoneyText` in `design/DESIGN.md`.
 * Uses Geist tabular lining numerals (`tabular-nums`) and uniform pence.
 */
export const MoneyText = <M>(h: Html.H<M>, props: MoneyTextProps) => {
  const tone = props.tone ?? "neutral";
  const primary = formatMinor(props.amountMinor, props.currency);
  const showConverted =
    props.baseCurrency !== undefined &&
    props.baseAmountMinor !== undefined &&
    props.currency !== props.baseCurrency;

  const label = showConverted
    ? `${primary} (${formatMinor(props.baseAmountMinor, props.baseCurrency)})`
    : primary;

  return h.span
    .class("font-sans tabular-nums lining-nums", toneClass(tone), props.className ?? "")
    .children(label);
};
