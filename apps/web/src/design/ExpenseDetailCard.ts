import type { Html } from "@effect/ui/html";
import type { LedgerEntry } from "../services/ExpenseSync.ts";
import { formatDateParts, formatMinor } from "./MoneyText.ts";

export interface ExpenseDetailCardProps<M> {
  readonly entry: LedgerEntry;
  readonly closeLabel: string;
  readonly onClose: M;
}

/**
 * Right-rail / mobile sheet expense detail panel showing explicit per-member shares
 * so odd-penny splits visibly sum to the total, plus FX rate details when foreign.
 */
export const ExpenseDetailCard = <M>(h: Html.H<M>, props: ExpenseDetailCardProps<M>) => {
  const { entry } = props;
  const { day, monthShort } = formatDateParts(entry.isoDate);
  const paidDisplay =
    entry.currency !== "GBP"
      ? `${formatMinor(entry.amountMinor, entry.currency)} (${formatMinor(entry.baseAmountMinor, "GBP")})`
      : formatMinor(entry.amountMinor, entry.currency);

  const impactColor = entry.impactType === "credit" ? "text-money-credit" : "text-money-debt";
  const impactLabel = entry.impactType === "credit" ? "You lent" : "You borrowed";

  return h.div
    .class("rounded-lg border border-surface-border bg-surface-card p-5")
    .children(
      h.div
        .class("mb-3 flex items-center justify-between gap-3")
        .children(
          h.button
            .attr("type", "button")
            .class(
              "inline-flex items-center gap-1 text-small font-semibold text-text-link hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
            )
            .on("click", props.onClose)
            .children(`← ${props.closeLabel}`),
          h.span
            .class("shrink-0 text-small text-text-secondary tabular-nums")
            .children(`${day} ${monthShort}`),
        ),
      h.h3.class("text-body font-bold text-text-primary").children(entry.title),
      h.p
        .class("mt-0.5 text-small text-text-secondary tabular-nums")
        .children(
          entry.kind === "settlement"
            ? `Settled · ${formatMinor(entry.amountMinor, entry.currency)}`
            : `${entry.payerName} paid ${paidDisplay}`,
        ),
      entry.kind === "expense" &&
        h.div
          .class("mt-4 border-t border-surface-hairline pt-3")
          .children(
            h.div
              .class("space-y-1.5")
              .children(
                ...entry.shares.map((share) =>
                  h.div
                    .class("flex items-center justify-between gap-3 text-body")
                    .children(
                      h.span.class("min-w-0 truncate text-text-secondary").children(share.name),
                      h.span
                        .class("shrink-0 font-semibold text-text-primary tabular-nums")
                        .children(formatMinor(share.amountMinor, "GBP")),
                    ),
                ),
              ),
            h.div
              .class(
                "mt-3 flex items-center justify-between gap-3 border-t border-surface-hairline pt-3 text-body",
              )
              .children(
                h.span.class("font-medium", impactColor).children(impactLabel),
                h.span
                  .class("shrink-0 font-semibold tabular-nums", impactColor)
                  .children(formatMinor(entry.impactMinor, "GBP")),
              ),
          ),
      entry.fxRate !== null &&
        h.div
          .class(
            "mt-3 space-y-1.5 rounded-md border border-surface-border bg-surface-canvas p-3 text-small text-text-secondary tabular-nums",
          )
          .children(
            h.div
              .class("flex items-center justify-between gap-3")
              .children(
                h.span.children("Original amount"),
                h.strong
                  .class("shrink-0 text-text-primary")
                  .children(formatMinor(entry.amountMinor, entry.currency)),
              ),
            h.div
              .class("flex items-center justify-between gap-3")
              .children(
                h.span.children("Exchange rate"),
                h.strong.class("shrink-0 text-text-primary").children(entry.fxRate),
              ),
            h.div
              .class("flex items-center justify-between gap-3")
              .children(
                h.span.children("Group base (GBP)"),
                h.strong
                  .class("shrink-0 text-text-primary")
                  .children(formatMinor(entry.baseAmountMinor, "GBP")),
              ),
          ),
    );
};
