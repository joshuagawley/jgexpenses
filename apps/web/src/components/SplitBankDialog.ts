import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { formatMinor } from "#/design/MoneyText.ts";
import { messages } from "#/i18n/index.ts";
import { BankTransaction, GroupSnapshot } from "#/state/ledgerSelectors.ts";
import { DialogFooter, FormSurface, ModalDialog, SelectField } from "#/ui/index.ts";

const SplitBankMessage = UiSchema.TaggedEnum({
  ChangedGroup: { groupId: Schema.String },
  Submitted: {},
  Cancelled: {},
});

export const SplitBankEvents = UiSchema.TaggedEnum({
  Submitted: { bankId: Schema.String, groupId: Schema.String },
  Cancelled: {},
});

export const SplitBankDialog = Html.component({
  name: "SplitBankDialog",
  props: Schema.Struct({
    item: BankTransaction,
    groups: Schema.Array(GroupSnapshot),
    defaultGroupId: Schema.String,
  }),
  model: Schema.Struct({
    targetGroupId: Schema.String,
  }),
  message: SplitBankMessage,
  events: SplitBankEvents,
}).make({
  init: ($) => ({
    targetGroupId: $.props.defaultGroupId || $.props.groups[0]?.groupId || "",
  }),
  update: {
    ChangedGroup: ($, { groupId }) => $.evolve({ targetGroupId: groupId }),
    Cancelled: ($) => $.emit(SplitBankEvents.Cancelled()),
    Submitted: ($) => {
      const groupId = $.model.targetGroupId || $.props.groups[0]?.groupId;
      if (!groupId) return $.emit(SplitBankEvents.Cancelled());
      return $.emit(SplitBankEvents.Submitted({ bankId: $.props.item.id, groupId }));
    },
  },
  view: (h, model) =>
    ModalDialog(h, {
      title: messages.expenseForm.splitTitle,
      description: `${h.props.item.merchant} · ${formatMinor(h.props.item.amountMinor, h.props.item.currency)}`,
      onClose: SplitBankMessage.Cancelled(),
      children: () =>
        FormSurface(h, {
          onSubmit: SplitBankMessage.Submitted(),
          children: [
            SelectField(h, {
              key: "group",
              label: messages.inbox.group,
              name: "groupId",
              value: model.targetGroupId,
              items: h.props.groups.map((grp) => ({
                value: grp.groupId,
                label: grp.name,
              })),
              onPicked: (groupId) => SplitBankMessage.ChangedGroup({ groupId }),
            }),
            DialogFooter(h, {
              cancelLabel: messages.actions.cancel,
              onCancel: SplitBankMessage.Cancelled(),
              submitLabel: messages.actions.continue,
            }),
          ],
        }),
    }),
});
