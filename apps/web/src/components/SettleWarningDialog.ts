import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { DialogFooter, modalDialog } from "../design/FormPrimitives.ts";
import { formatMinor } from "../design/MoneyText.ts";
import { GroupSnapshot } from "../services/ExpenseSync.ts";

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
    return modalDialog(h, "settle-warning-title", SettleWarningMessage.Dismissed()).children(
      h.h3
        .attr("id", "settle-warning-title")
        .class("mb-2 text-body font-bold text-text-primary")
        .children("Unsynced expenses in this group"),
      h.p
        .class("mb-5 text-body text-text-secondary tabular-nums")
        .children(
          `Other members may see ${formatMinor(group.yourSyncedNetMinor, group.baseCurrency)} until ${group.pendingCount} unsynced ${group.pendingCount === 1 ? "expense syncs" : "expenses sync"}.`,
        ),
      DialogFooter(h, {
        cancelLabel: "Wait to sync",
        onCancel: SettleWarningMessage.Dismissed(),
        submitLabel: "Settle anyway",
        onSubmitClick: SettleWarningMessage.Confirmed(),
        marginTopClass: "",
      }),
    );
  },
});
