import type { Html } from "@effect/ui/html";

export type MoneyTone = "credit" | "debt" | "neutral";

export interface MoneyTextProps {
  readonly amountMinor: number;
  readonly currency: string;
  readonly baseAmountMinor?: number | undefined;
  readonly baseCurrency?: string | undefined;
  readonly tone?: MoneyTone | undefined;
}

const formatMinor = (minor: number, currency: string): string =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(minor / 100);

const toneClass = (tone: MoneyTone): string => {
  switch (tone) {
    case "credit":
      return "text-money-credit";
    case "debt":
      return "text-money-debt";
    case "neutral":
      return "text-money-neutral";
  }
};

/**
 * Shared design-system primitive matching `MoneyText` in `design/DESIGN.md`.
 * Enforces tabular numerals and displays original + group-base FX when foreign.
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

  return h.span.class("font-mono tabular-nums", toneClass(tone)).children(label);
};
