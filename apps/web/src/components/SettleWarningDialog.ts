import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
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
    return h.dialog
      .modal(true)
      .attr("aria-labelledby", "settle-warning-title")
      .class(
        "m-auto w-[calc(100%-2rem)] max-w-[400px] rounded-lg border border-surface-border bg-surface-card p-6 text-text-primary shadow-xl",
      )
      .on("cancel", SettleWarningMessage.Dismissed())
      .children(
        h.h3
          .attr("id", "settle-warning-title")
          .class("mb-2 text-body font-bold text-text-primary")
          .children("Unsynced expenses in this group"),
        h.p
          .class("mb-5 text-body text-text-secondary tabular-nums")
          .children(
            `Other members may see ${formatMinor(group.yourSyncedNetMinor, group.baseCurrency)} until ${group.pendingCount} unsynced ${group.pendingCount === 1 ? "expense syncs" : "expenses sync"}.`,
          ),
        h.div
          .class("flex justify-end gap-2")
          .children(
            h.button
              .attr("type", "button")
              .class(
                "rounded-md border border-action-secondary-border bg-action-secondary-bg px-3 py-2 text-body font-medium text-text-primary hover:bg-surface-canvas",
              )
              .on("click", SettleWarningMessage.Dismissed())
              .children("Wait to sync"),
            h.button
              .attr("type", "button")
              .class(
                "rounded-md bg-action-primary px-3.5 py-2 text-body font-semibold text-text-inverse hover:bg-action-primary-hover",
              )
              .on("click", SettleWarningMessage.Confirmed())
              .children("Settle anyway"),
          ),
      );
  },
});
