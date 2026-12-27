import { Feature, UiSchema } from "@effect/ui";
import { Schema } from "effect";
import { ScheduleChange } from "#/commands/messages.ts";
import { RecurringExpenseInfo } from "#/state/ledgerSelectors.ts";

export const ScheduledDialogFeatureEvents = UiSchema.TaggedEnum({
  RequestedExpenseForm: {
    groupId: Schema.String,
    editing: Schema.NullOr(RecurringExpenseInfo),
  },
  /** The parent makes the change, as a save issued here would end with the dialog. */
  RequestedChange: { change: ScheduleChange },
  Closed: {},
});

export class ScheduledDialogFeature extends Feature.Service<ScheduledDialogFeature>()(
  "ScheduledDialog",
  {
    props: Schema.Struct({
      groupId: Schema.String,
      saving: Schema.Boolean,
      saveError: Schema.NullOr(Schema.String),
    }),
    events: ScheduledDialogFeatureEvents,
  },
) {}

export const ImportSplitwiseFeatureEvents = UiSchema.TaggedEnum({
  Imported: { groupId: Schema.String },
  Cancelled: {},
});

export class ImportSplitwiseFeature extends Feature.Service<ImportSplitwiseFeature>()(
  "ImportSplitwiseDialog",
  {
    props: Schema.Struct({ groupId: Schema.String }),
    events: ImportSplitwiseFeatureEvents,
  },
) {}

export class ReceiptItemAssignerFeature extends Feature.Service<ReceiptItemAssignerFeature>()(
  "ReceiptItemAssigner",
  {
    props: Schema.Struct({
      groupId: Schema.String,
      entryId: Schema.String,
      receiptId: Schema.optional(Schema.String),
      startOpen: Schema.optional(Schema.Boolean),
    }),
  },
) {}

export class SettingsViewFeature extends Feature.Service<SettingsViewFeature>()("SettingsView", {
  props: Schema.Struct({}),
}) {}
