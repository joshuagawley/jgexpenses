import type { Html } from "@effect/ui/html";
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
  readonly symbol: string;
}

const currencyFormatCache = new Map<string, CurrencyFormatEntry>();

/**
 * `Intl` rounds some ISO 4217 currencies (e.g. HUF) to whole units, but ledger amounts
 * are stored in the Rust core's minor units, so its digit count wins once it has loaded.
 */
const getCurrencyFormat = (currency: string): CurrencyFormatEntry => {
  const cached = currencyFormatCache.get(currency);
  if (cached !== undefined) return cached;

  let entry: CurrencyFormatEntry;
  try {
    const ledgerDigits = ledgerCoreReady() ? currency_exponent(currency) : undefined;
    const formatter = new Intl.NumberFormat("en-GB", {
      style: "currency",
      currency,
      minimumFractionDigits: ledgerDigits,
      maximumFractionDigits: ledgerDigits,
    });
    const fractionDigits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
    const symbolPart = formatter.formatToParts(0).find((p) => p.type === "currency");
    entry = {
      formatter,
      fractionDigits,
      scale: 10 ** fractionDigits,
      symbol: symbolPart?.value ?? currency,
    };
  } catch {
    entry = {
      formatter: null,
      fractionDigits: 2,
      scale: 100,
      symbol: currency,
    };
  }
  if (ledgerCoreReady()) currencyFormatCache.set(currency, entry);
  return entry;
};

const MONTH_SHORT_FMT = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });
const MONTH_YEAR_FMT = new Intl.DateTimeFormat("en-GB", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

export const currencyExponent = (currency: string): number =>
  getCurrencyFormat(currency).fractionDigits;

export const currencySymbol = (currency: string): string => getCurrencyFormat(currency).symbol;

export const formatMinor = (minor: number, currency = "GBP"): string => {
  const entry = getCurrencyFormat(currency);
  const absMajor = Math.abs(minor) / entry.scale;
  return entry.formatter
    ? entry.formatter.format(absMajor)
    : `${currency} ${absMajor.toFixed(entry.fractionDigits)}`;
};

export interface DateParts {
  readonly day: string;
  readonly monthShort: string;
  readonly monthYear: string;
}

export const formatDateParts = (isoDate: string): DateParts => {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) {
    return { day: "--", monthShort: "---", monthYear: "Unknown" };
  }
  return {
    day: String(d.getUTCDate()).padStart(2, "0"),
    monthShort: MONTH_SHORT_FMT.format(d),
    monthYear: MONTH_YEAR_FMT.format(d),
  };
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
    .class("font-sans tabular-nums", toneClass(tone), props.className ?? "")
    .children(label);
};
