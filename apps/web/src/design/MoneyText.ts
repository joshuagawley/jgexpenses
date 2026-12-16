import type { Html } from "@effect/ui/html";

export type MoneyTone = "credit" | "debt" | "neutral" | "muted";

export interface MoneyTextProps {
  readonly amountMinor: number;
  readonly currency: string;
  readonly baseAmountMinor?: number | undefined;
  readonly baseCurrency?: string | undefined;
  readonly tone?: MoneyTone | undefined;
  readonly className?: string | undefined;
}

export const currencySymbol = (currency: string): string => {
  try {
    const part = new Intl.NumberFormat("en-GB", { style: "currency", currency })
      .formatToParts(0)
      .find((p) => p.type === "currency");
    return part?.value ?? currency;
  } catch {
    return currency;
  }
};

export const formatMinor = (minor: number, currency = "GBP"): string => {
  const formatter = new Intl.NumberFormat("en-GB", { style: "currency", currency });
  const fractionDigits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  return formatter.format(Math.abs(minor) / 10 ** fractionDigits);
};

export const formatDateParts = (
  isoDate: string,
): { readonly day: string; readonly monthShort: string; readonly monthYear: string } => {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) {
    return { day: "--", monthShort: "---", monthYear: "Unknown" };
  }
  const day = String(d.getUTCDate()).padStart(2, "0");
  const monthShort = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" }).format(
    d,
  );
  const monthYear = new Intl.DateTimeFormat("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(d);
  return { day, monthShort, monthYear };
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
