import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { formatMinor } from "#/design/MoneyText.ts";
import { GroupSnapshot } from "#/services/ExpenseSync.ts";
import { type BreakdownLine, debtsToSettle } from "#/state/ledgerSelectors.ts";
import { ConfirmDialog } from "#/ui/index.ts";

const SettleWarningMessage = UiSchema.TaggedEnum({
  Confirmed: {},
  Dismissed: {},
});

export const SettleWarningEvents = UiSchema.TaggedEnum({
  Confirmed: {},
  Dismissed: {},
});

const describePayments = (debts: readonly BreakdownLine[], currency: string): string =>
  debts
    .map((d) => {
      const amount = formatMinor(d.amountMinor, currency);
      return d.direction === "debt"
        ? `You pay ${d.otherName} ${amount}.`
        : `${d.otherName} pays you ${amount}.`;
    })
    .join(" ");

/** Confirms a settlement that covers several people or relies on unsynced expenses. */
export const SettleWarningDialog = Html.component({
  name: "SettleWarningDialog",
  props: Schema.Struct({
    group: GroupSnapshot,
    withUserId: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({}),
  message: SettleWarningMessage,
  events: SettleWarningEvents,
}).make({
  init: () => ({}),
  update: {
    Confirmed: ($) => $.emit(SettleWarningEvents.Confirmed()),
    Dismissed: ($) => $.emit(SettleWarningEvents.Dismissed()),
  },
  view: (h) => {
    const { group, withUserId } = h.props;
    const debts = debtsToSettle(group, withUserId);
    const payments = describePayments(debts, group.baseCurrency);
    if (group.pendingCount === 0) {
      return ConfirmDialog(h, {
        title: `Record ${debts.length} ${debts.length === 1 ? "payment" : "payments"}?`,
        description: payments,
        cancelLabel: "Cancel",
        confirmLabel: "Record payments",
        onCancel: SettleWarningMessage.Dismissed(),
        onConfirm: SettleWarningMessage.Confirmed(),
      });
    }
    return ConfirmDialog(h, {
      title: "Unsynced expenses in this group",
      description: `${payments} Other members may see ${formatMinor(group.yourSyncedNetMinor, group.baseCurrency)} until ${group.pendingCount} unsynced ${group.pendingCount === 1 ? "expense syncs" : "expenses sync"}.`,
      cancelLabel: "Wait to sync",
      confirmLabel: "Settle anyway",
      onCancel: SettleWarningMessage.Dismissed(),
      onConfirm: SettleWarningMessage.Confirmed(),
    });
  },
});
