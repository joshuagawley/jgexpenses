import { UiSchema, View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { AlertDialog } from "@effect/ui-kit";
import { Schema } from "effect";
import {
  DIALOG_BACKDROP_CLS,
  DIALOG_POPUP_CLS,
  DIALOG_VIEWPORT_CLS,
  PRIMARY_BTN_CLS,
  SECONDARY_BTN_CLS,
} from "../design/FormPrimitives.ts";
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
    return AlertDialog(h, {
      props: { open: true },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => SettleWarningMessage.Dismissed(),
        Settled: () => undefined,
      },
      view: (alertDialog) =>
        alertDialog
          .portal(h.div)
          ?.children(
            alertDialog.backdrop(h.div.class(DIALOG_BACKDROP_CLS)),
            alertDialog
              .viewport(h.div.class(DIALOG_VIEWPORT_CLS))
              .children(
                alertDialog
                  .popup(h.div.class(DIALOG_POPUP_CLS, "max-w-[400px]"))
                  .children(
                    alertDialog
                      .title(h.h3.class("mb-2 text-body font-bold text-text-primary"))
                      .children("Unsynced expenses in this group"),
                    alertDialog
                      .description(h.p.class("mb-5 text-body text-text-secondary tabular-nums"))
                      .children(
                        `Other members may see ${formatMinor(group.yourSyncedNetMinor, group.baseCurrency)} until ${group.pendingCount} unsynced ${group.pendingCount === 1 ? "expense syncs" : "expenses sync"}.`,
                      ),
                    h.div
                      .class("flex justify-end gap-2")
                      .children(
                        alertDialog
                          .initialFocus(
                            alertDialog.close(
                              h.button.attr("type", "button").class(SECONDARY_BTN_CLS),
                            ),
                          )
                          .children("Wait to sync"),
                        h.button
                          .attr("type", "button")
                          .class(PRIMARY_BTN_CLS)
                          .on("click", SettleWarningMessage.Confirmed())
                          .children("Settle anyway"),
                      ),
                  ),
              ),
          ) ?? View.text(""),
    });
  },
});
