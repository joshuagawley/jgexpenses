import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { formatMinor } from "../design/MoneyText.ts";
import { GroupSnapshot } from "../services/ExpenseSync.ts";
import { ConfirmDialog } from "../ui/index.ts";

const SettleWarningMessage = UiSchema.TaggedEnum({
  Confirmed: {},
  Dismissed: {},
});

export const SettleWarningEvents = UiSchema.TaggedEnum({
  Confirmed: {},
  Dismissed: {},
});

export const SettleWarningDialog = Html.component({
  name: "SettleWarningDialog",
  props: Schema.Struct({
    group: GroupSnapshot,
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
    const { group } = h.props;
    return ConfirmDialog(h, {
      title: "Unsynced expenses in this group",
      description: `Other members may see ${formatMinor(group.yourSyncedNetMinor, group.baseCurrency)} until ${group.pendingCount} unsynced ${group.pendingCount === 1 ? "expense syncs" : "expenses sync"}.`,
      cancelLabel: "Wait to sync",
      confirmLabel: "Settle anyway",
      onCancel: SettleWarningMessage.Dismissed(),
      onConfirm: SettleWarningMessage.Confirmed(),
    });
  },
});
