import { Command, UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import {
  CreateScheduledSettlement,
  DeleteRecurringExpense,
  DeleteScheduledSettlement,
  toastError,
  toastSuccess,
  UpdateRecurringExpense,
  UpdateScheduledSettlement,
} from "#/commands/WorkspaceCommands.ts";
import {
  CommandFailedFields,
  queryErrorMessage,
  recurringSavedToast,
} from "#/components/dialogHelpers.ts";
import { formatMinor } from "#/design/MoneyText.ts";
import { ScheduledDialogFeatureEvents } from "#/features/appFeatures.ts";
import { messages } from "#/i18n/index.ts";
import {
  type QueryError,
  RecurringExpensesQuery,
  ScheduledSettlementsQuery,
} from "#/queries/ledgerQueries.ts";
import {
  fromMinorUnits,
  isSupportedAmount,
  MAX_EXPENSE_AMOUNT,
  toMinorUnits,
} from "#/state/amountInput.ts";
import { OnlineAtom, SessionErrorAtom, WorkspaceAtom } from "#/state/appAtoms.ts";
import {
  type GroupSnapshot,
  type MemberBalance,
  RecurrenceFrequency,
  RecurringExpenseInfo,
  ScheduledSettlementInfo,
  ScheduledSettlementStatus,
  WorkspaceSnapshot,
} from "#/state/ledgerSelectors.ts";
import {
  describeTiming,
  FREQUENCY_OPTIONS,
  formatDisplayDate,
  isValidIsoDate,
  recurrenceHint,
} from "#/state/recurrence.ts";
import { currencyExponent } from "#/state/splitMath.ts";
import {
  Alert,
  Badge,
  Button,
  Divider,
  FormMessage,
  FormSurface,
  Heading,
  Inline,
  ModalDialog,
  NumberInputField,
  SegmentedControl,
  SelectField,
  Stack,
  Text,
  TextField,
} from "#/ui/index.ts";

const MAX_NOTE_LENGTH = 120;

const todayIsoDate = (): string => new Date().toISOString().slice(0, 10);

const ScheduleForm = Validation.make(
  {
    fromUser: { required: "Select who pays." },
    toUser: {
      required: "Select who receives.",
      rules: [
        [
          (toUser, values) => toUser !== values.fromUser,
          "Payer and recipient must be different people.",
        ],
      ],
    },
    currency: {},
    amount: {
      value: Schema.NullOr(Schema.Number),
      isEmpty: (v) => v === null,
      required: "Enter an amount.",
      rules: [
        [(v) => v !== null && Number.isFinite(v) && v > 0, "Enter a positive amount (e.g. 20.00)."],
        [
          (v, values) => isSupportedAmount(v, values.currency),
          "Enter an amount up to 1,000,000,000.",
        ],
      ],
    },
    startDate: {
      required: "Choose a valid start date.",
      rules: [[(v) => isValidIsoDate(v), "Choose a valid start date."]],
    },
    endDate: {
      rules: [
        [(v) => isValidIsoDate(v), "Choose a valid end date."],
        [
          (v, values) => !isValidIsoDate(values.startDate) || v >= values.startDate,
          "End date must be on or after the start date.",
        ],
      ],
    },
    note: {
      rules: [
        [
          (v) => v.trim().length <= MAX_NOTE_LENGTH,
          `Note must be ${MAX_NOTE_LENGTH} characters or fewer.`,
        ],
      ],
    },
  },
  { mode: "onBlur" },
);

const fieldError = (field: Validation.Field<unknown>): string | null =>
  field._tag === "Invalid" ? (field.errors[0] ?? null) : null;

const defaultCounterparty = (members: readonly MemberBalance[], fromUser: string): string =>
  members.find((m) => m.userId !== fromUser)?.userId ?? fromUser;

const defaultPayer = (members: readonly MemberBalance[]): string =>
  members.find((m) => m.isMe)?.userId ?? members[0]?.userId ?? "";

const memberDisplayName = (group: GroupSnapshot, userId: string): string =>
  group.members.find((m) => m.userId === userId)?.name ?? "Former member";

const STATUS_BADGES = {
  active: { tone: "success", children: messages.schedules.status.active },
  paused: { tone: "warning", children: messages.schedules.status.paused },
  completed: { tone: "neutral", children: messages.schedules.status.completed },
} as const;

const ScheduleKind = Schema.Literals(["expense", "settlement"]);
type ScheduleKind = typeof ScheduleKind.Type;

const ScheduledMessage = UiSchema.TaggedEnum({
  OpenedAddForm: {},
  ClickedAddExpense: {},
  ClickedEditExpense: { recurring: RecurringExpenseInfo },
  StartedEdit: { schedule: ScheduledSettlementInfo },
  CancelledForm: {},
  SelectedFrom: { userId: Schema.String },
  SelectedTo: { userId: Schema.String },
  ChangedAmount: { value: Schema.NullOr(Schema.Number) },
  BlurredAmount: {},
  SelectedFrequency: { frequency: RecurrenceFrequency },
  ChangedStartDate: { value: Schema.String },
  ChangedEndDate: { value: Schema.String },
  ChangedNote: { value: Schema.String },
  SubmittedForm: {},
  ToggledStatus: {
    kind: ScheduleKind,
    scheduleId: Schema.String,
    status: ScheduledSettlementStatus,
  },
  RequestedConfirmDelete: { scheduleId: Schema.String },
  CancelledDelete: {},
  ConfirmedDelete: { kind: ScheduleKind, scheduleId: Schema.String },
  ClickedClose: {},
  KeptEditing: {},
  Discarded: {},
  ScheduleSaved: {
    workspace: WorkspaceSnapshot,
    schedule: ScheduledSettlementInfo,
    materializedCount: Schema.Number,
    verb: Schema.Literals(["saved", "updated"]),
  },
  RecurringSaved: {
    workspace: WorkspaceSnapshot,
    recurringExpense: RecurringExpenseInfo,
    materializedCount: Schema.Number,
  },
  Deleted: { workspace: WorkspaceSnapshot },
  Failed: CommandFailedFields,
});
type ScheduledMsg = typeof ScheduledMessage.Type;

export const ScheduledEvents = ScheduledDialogFeatureEvents;

const renderScheduleDeleteBar = (
  h: Html.H<ScheduledMsg>,
  kind: ScheduleKind,
  scheduleId: string,
  busy: boolean,
) =>
  Alert(h, {
    tone: "warning",
    children: Stack(h, {
      gap: "sm",
      children: [
        Text(h, {
          as: "p",
          variant: "small",
          weight: "medium",
          children:
            kind === "expense"
              ? messages.schedules.deleteExpenseWarning
              : messages.schedules.deleteSettlementWarning,
        }),
        Inline(h, {
          justify: "end",
          gap: "sm",
          children: [
            Button(h, {
              variant: "secondary",
              size: "sm",
              disabled: busy,
              onPress: ScheduledMessage.CancelledDelete(),
              children: messages.actions.cancel,
            }),
            Button(h, {
              variant: "danger",
              size: "sm",
              disabled: busy,
              onPress: ScheduledMessage.ConfirmedDelete({ kind, scheduleId }),
              children: messages.schedules.deleteSchedule,
            }),
          ],
        }),
      ],
    }),
  });

interface ScheduleCard {
  readonly kind: ScheduleKind;
  readonly id: string;
  readonly status: ScheduledSettlementStatus;
  readonly title: string;
  readonly amount: string;
  readonly timing: string;
  readonly detail: string | null;
  /** Null while it cannot be edited. */
  readonly onEdit: ScheduledMsg | null;
}

const renderScheduleActions = (h: Html.H<ScheduledMsg>, card: ScheduleCard, disabled: boolean) =>
  Inline(h, {
    gap: "xs",
    className: "mt-2",
    children: [
      card.onEdit !== null &&
        Button(h, {
          variant: "secondary",
          size: "sm",
          disabled,
          onPress: card.onEdit,
          children: messages.actions.edit,
        }),
      card.status !== "completed" &&
        Button(h, {
          variant: "secondary",
          size: "sm",
          disabled,
          onPress: ScheduledMessage.ToggledStatus({
            kind: card.kind,
            scheduleId: card.id,
            status: card.status === "active" ? "paused" : "active",
          }),
          children: card.status === "active" ? messages.actions.pause : messages.actions.resume,
        }),
      Button(h, {
        variant: "danger",
        size: "sm",
        disabled,
        onPress: ScheduledMessage.RequestedConfirmDelete({ scheduleId: card.id }),
        children: messages.actions.delete,
      }),
    ],
  });

const renderScheduleCard = (
  h: Html.H<ScheduledMsg>,
  card: ScheduleCard,
  opts: { readonly confirmingDelete: boolean; readonly disabled: boolean },
) =>
  h.div.class("rounded-md border border-surface-hairline bg-surface-canvas p-3").children(
    Inline(h, {
      justify: "between",
      align: "start",
      gap: "sm",
      children: [
        h.div.class("min-w-0 flex-1").children(
          Inline(h, {
            gap: "xs",
            align: "center",
            children: [
              Text(h, { as: "span", weight: "semibold", truncate: true, children: card.title }),
              Badge(h, { ...STATUS_BADGES[card.status], size: "xs" }),
            ],
          }),
          Text(h, {
            as: "div",
            variant: "small",
            tone: "secondary",
            className: "mt-0.5",
            children: card.timing,
          }),
          card.detail &&
            Text(h, {
              as: "div",
              variant: "small",
              tone: "primary",
              className: "mt-0.5",
              children: card.detail,
            }),
        ),
        Text(h, {
          as: "div",
          weight: "bold",
          tabular: true,
          className: "shrink-0",
          children: card.amount,
        }),
      ],
    }),
    opts.confirmingDelete
      ? h.div.class("mt-2").children(renderScheduleDeleteBar(h, card.kind, card.id, opts.disabled))
      : renderScheduleActions(h, card, opts.disabled),
  );

const settlementCard = (group: GroupSnapshot, schedule: ScheduledSettlementInfo): ScheduleCard => ({
  kind: "settlement",
  id: schedule.id,
  status: schedule.status,
  title: `${memberDisplayName(group, schedule.fromUser)} → ${memberDisplayName(group, schedule.toUser)}`,
  amount: formatMinor(schedule.baseAmountMinor, group.baseCurrency),
  timing: describeTiming(schedule),
  detail: schedule.note,
  onEdit:
    group.members.length >= 2 && schedule.status !== "completed"
      ? ScheduledMessage.StartedEdit({ schedule })
      : null,
});

const peopleInSplit = ({ split }: RecurringExpenseInfo): number => {
  switch (split.mode) {
    case "equal":
      return split.participants.length;
    case "weighted":
      return split.weights.length;
    case "exact":
      return split.splits.length;
  }
};

const expenseCard = (
  group: GroupSnapshot,
  recurring: RecurringExpenseInfo,
  settlementFormOpen: boolean,
): ScheduleCard => {
  const payer = group.members.find((m) => m.userId === recurring.paidBy);
  const paidBy = payer?.isMe
    ? messages.repeatingExpense.youPay
    : messages.repeatingExpense.personPays(payer?.name ?? "Former member");
  return {
    kind: "expense",
    id: recurring.id,
    status: recurring.status,
    title: recurring.description,
    amount: formatMinor(recurring.amountMinor, recurring.currency),
    timing: recurring.waitingForRate
      ? [messages.recurrence.cadence[recurring.frequency], messages.recurrence.waitingForRate].join(
          " · ",
        )
      : describeTiming(recurring),
    detail: `${paidBy} · ${messages.repeatingExpense.splitBetween(peopleInSplit(recurring))}`,
    // Its form replaces this screen, which would lose what is in the settlement form.
    onEdit:
      recurring.status === "completed" || settlementFormOpen
        ? null
        : ScheduledMessage.ClickedEditExpense({ recurring }),
  };
};

const renderSection = (
  h: Html.H<ScheduledMsg>,
  opts: {
    readonly title: string;
    readonly add: { readonly label: string; readonly onPress: ScheduledMsg } | null;
    readonly empty: string;
    readonly cards: readonly ScheduleCard[];
    readonly loading: boolean;
    readonly confirmDeleteId: string | null;
    readonly disabled: boolean;
  },
) =>
  Stack(h, {
    gap: "sm",
    children: [
      Inline(h, {
        justify: "between",
        align: "center",
        children: [
          Heading(h, { level: 3, children: opts.title }),
          opts.add !== null &&
            Button(h, {
              variant: "secondary",
              size: "sm",
              disabled: opts.disabled,
              onPress: opts.add.onPress,
              children: opts.add.label,
            }),
        ],
      }),
      opts.cards.length === 0 &&
        Text(h, {
          as: "p",
          variant: "small",
          tone: "secondary",
          children: opts.loading ? messages.schedules.loading : opts.empty,
        }),
      ...opts.cards.map((card) =>
        renderScheduleCard(h, card, {
          confirmingDelete: opts.confirmDeleteId === card.id,
          disabled: opts.disabled,
        }),
      ),
    ],
  });

const ScheduleFormModel = Schema.Struct({
  formOpen: Schema.Boolean,
  editingId: Schema.NullOr(Schema.String),
  form: ScheduleForm.State,
  frequency: RecurrenceFrequency,
  confirmDeleteId: Schema.NullOr(Schema.String),
  confirmingDiscard: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
});
type ScheduleFormModel = typeof ScheduleFormModel.Type;

const blankFormValues = (members: readonly MemberBalance[], currency: string) => {
  const fromUser = defaultPayer(members);
  return {
    fromUser,
    toUser: defaultCounterparty(members, fromUser),
    currency,
    amount: null,
    startDate: todayIsoDate(),
    endDate: "",
    note: "",
  };
};

const blankForm = (members: readonly MemberBalance[], currency: string): ScheduleFormModel => ({
  formOpen: false,
  editingId: null,
  form: ScheduleForm.init(blankFormValues(members, currency)),
  frequency: "monthly",
  confirmDeleteId: null,
  confirmingDiscard: false,
  error: null,
});

const scheduleFields = (schedule: ScheduledSettlementInfo, currency: string) => ({
  values: {
    fromUser: schedule.fromUser,
    toUser: schedule.toUser,
    currency,
    amount: fromMinorUnits(schedule.baseAmountMinor, currency),
    startDate: schedule.startDate,
    endDate: schedule.endDate ?? "",
    note: schedule.note ?? "",
  },
  frequency: schedule.frequency,
});

/** The open form holds something that closing the dialog would lose. */
const isEdited = (
  model: ScheduleFormModel,
  group: GroupSnapshot,
  schedules: readonly ScheduledSettlementInfo[],
): boolean => {
  const editing = schedules.find((s) => s.id === model.editingId);
  const saved = editing
    ? scheduleFields(editing, group.baseCurrency)
    : { values: blankFormValues(group.members, group.baseCurrency), frequency: "monthly" as const };
  const current = model.form.values;
  return (
    current.fromUser !== saved.values.fromUser ||
    current.toUser !== saved.values.toUser ||
    current.amount !== saved.values.amount ||
    model.frequency !== saved.frequency ||
    current.startDate !== saved.values.startDate ||
    current.endDate !== saved.values.endDate ||
    current.note !== saved.values.note
  );
};

const renderPreviewSummary = (
  h: Html.H<ScheduledMsg>,
  opts: {
    readonly group: GroupSnapshot;
    readonly fromUser: string;
    readonly toUser: string;
    readonly amount: number | null;
    readonly frequency: RecurrenceFrequency;
    readonly startDate: string;
  },
) => {
  if (!isSupportedAmount(opts.amount, opts.group.baseCurrency)) return false;
  if (opts.fromUser === opts.toUser) return false;
  return Text(h, {
    as: "p",
    variant: "small",
    tone: "secondary",
    className: "rounded-md bg-surface-subtle px-3 py-2",
    children: messages.schedules.settlementPreview[opts.frequency]({
      amount: formatMinor(
        toMinorUnits(opts.amount, opts.group.baseCurrency),
        opts.group.baseCurrency,
      ),
      from: memberDisplayName(opts.group, opts.fromUser),
      to: memberDisplayName(opts.group, opts.toUser),
      start: formatDisplayDate(opts.startDate),
    }),
  });
};

const renderScheduleForm = (
  h: Html.H<ScheduledMsg>,
  opts: ScheduleFormModel & {
    readonly group: GroupSnapshot;
    readonly disabled: boolean;
  },
) => {
  const exp = currencyExponent(opts.group.baseCurrency);
  const step = 1 / 10 ** exp;
  const memberItems = opts.group.members.map((m) => ({ value: m.userId, label: m.name }));
  const values = opts.form.values;
  const { fields } = ScheduleForm.validate(opts.form);
  const amountError = fieldError(fields.amount);
  const startError = fieldError(fields.startDate);
  const endError = fieldError(fields.endDate);
  const noteError = fieldError(fields.note);
  const samePersonError = fieldError(fields.toUser);

  return FormSurface(h, {
    onSubmit: ScheduledMessage.SubmittedForm(),
    children: Stack(h, {
      gap: "sm-md",
      children: [
        Heading(h, {
          level: 4,
          children: opts.editingId ? "Edit scheduled settlement" : "New scheduled settlement",
        }),
        h.div.class("grid grid-cols-1 gap-2 sm:grid-cols-2").children(
          SelectField(h, {
            key: "sched-from",
            label: "From",
            name: "fromUser",
            value: values.fromUser,
            items: memberItems,
            disabled: opts.disabled,
            onPicked: (userId) => ScheduledMessage.SelectedFrom({ userId }),
          }),
          SelectField(h, {
            key: "sched-to",
            label: "To",
            name: "toUser",
            value: values.toUser,
            items: memberItems,
            disabled: opts.disabled,
            onPicked: (userId) => ScheduledMessage.SelectedTo({ userId }),
          }),
        ),
        FormMessage(h, samePersonError),
        NumberInputField(h, {
          key: "sched-amount",
          label: `Fixed amount (${opts.group.baseCurrency})`,
          name: "amount",
          value: values.amount,
          error: amountError,
          disabled: opts.disabled,
          placeholder: exp === 0 ? "2000" : "20.00",
          min: 0,
          max: MAX_EXPENSE_AMOUNT,
          step,
          format: { minimumFractionDigits: 0, maximumFractionDigits: exp },
          allowOutOfRange: true,
          onChange: (value) => ScheduledMessage.ChangedAmount({ value }),
          onCommit: () => ScheduledMessage.BlurredAmount(),
        }),
        h.div.class("space-y-1").children(
          Text(h, {
            as: "div",
            variant: "small",
            weight: "semibold",
            tone: "secondary",
            children: "Frequency",
          }),
          SegmentedControl(h, {
            ariaLabel: "Recurrence frequency",
            options: FREQUENCY_OPTIONS,
            value: opts.frequency,
            onSelect: (frequency) => ScheduledMessage.SelectedFrequency({ frequency }),
          }),
        ),
        h.div.class("grid grid-cols-1 gap-2 sm:grid-cols-2").children(
          TextField(h, {
            key: "sched-start",
            label: "Start date",
            name: "startDate",
            type: "date",
            value: values.startDate,
            field: fields.startDate,
            error: startError,
            disabled: opts.disabled,
            onInput: (value) => ScheduledMessage.ChangedStartDate({ value }),
          }),
          TextField(h, {
            key: "sched-end",
            label: "End date (optional)",
            name: "endDate",
            type: "date",
            value: values.endDate,
            field: fields.endDate,
            error: endError,
            disabled: opts.disabled,
            onInput: (value) => ScheduledMessage.ChangedEndDate({ value }),
          }),
        ),
        Text(h, {
          as: "p",
          variant: "small",
          tone: "secondary",
          children: recurrenceHint(opts.frequency, values.startDate),
        }),
        TextField(h, {
          key: "sched-note",
          label: "Note (optional)",
          name: "note",
          type: "text",
          value: values.note,
          field: fields.note,
          error: noteError,
          disabled: opts.disabled,
          placeholder: "Rent transfer, utilities…",
          onInput: (value) => ScheduledMessage.ChangedNote({ value }),
        }),
        renderPreviewSummary(h, {
          group: opts.group,
          fromUser: values.fromUser,
          toUser: values.toUser,
          amount: values.amount,
          frequency: opts.frequency,
          startDate: values.startDate,
        }),
        Inline(h, {
          justify: "end",
          gap: "sm",
          children: [
            Button(h, {
              variant: "secondary",
              disabled: opts.disabled,
              onPress: ScheduledMessage.CancelledForm(),
              children: messages.actions.cancel,
            }),
            Button(h, {
              type: "submit",
              variant: "primary",
              disabled: opts.disabled,
              children: opts.editingId ? "Save changes" : "Schedule settlement",
            }),
          ],
        }),
      ],
    }),
  });
};

const findGroupById = (workspace: WorkspaceSnapshot, groupId: string) =>
  workspace.groups.find((g) => g.groupId === groupId);

const resultItems = <A>(res: AsyncResult.AsyncResult<readonly A[], QueryError>): readonly A[] =>
  AsyncResult.match(res, {
    onInitial: () => [],
    onFailure: () => [],
    onSuccess: ({ value }) => value,
  });

const resultError = queryErrorMessage;

export const ScheduledDialog = Html.component({
  name: "ScheduledDialog",
  props: Schema.Struct({
    groupId: Schema.String,
  }),
  model: ScheduleFormModel,
  message: ScheduledMessage,
  events: ScheduledEvents,
  reads: {
    workspace: WorkspaceAtom,
    online: OnlineAtom,
  },
  queries: {
    schedules: {
      query: ScheduledSettlementsQuery,
      args: ({ props }) => ({ groupId: props.groupId }),
    },
    recurring: {
      query: RecurringExpensesQuery,
      args: ({ props }) => ({ groupId: props.groupId }),
    },
  },
}).make({
  init: () => blankForm([], "GBP"),
  update: {
    OpenedAddForm: ($) => {
      const group = findGroupById($.reads.workspace, $.props.groupId);
      if (!group) return $;
      return $.set({ ...blankForm(group.members, group.baseCurrency), formOpen: true });
    },
    ClickedAddExpense: ($) =>
      $.emit(ScheduledEvents.RequestedExpenseForm({ groupId: $.props.groupId, editing: null })),
    ClickedEditExpense: ($, { recurring }) =>
      $.emit(
        ScheduledEvents.RequestedExpenseForm({
          groupId: $.props.groupId,
          editing: recurring,
        }),
      ),
    StartedEdit: ($, { schedule }) => {
      const group = findGroupById($.reads.workspace, $.props.groupId);
      if (!group) return $;
      const next = scheduleFields(schedule, group.baseCurrency);
      return $.evolve({
        formOpen: true,
        editingId: schedule.id,
        form: ScheduleForm.init(next.values),
        frequency: next.frequency,
        confirmDeleteId: null,
        error: null,
      });
    },
    CancelledForm: ($) => {
      const group = findGroupById($.reads.workspace, $.props.groupId);
      return $.set(blankForm(group?.members ?? [], group?.baseCurrency ?? "GBP"));
    },
    SelectedFrom: ($, { userId }) => {
      const members = findGroupById($.reads.workspace, $.props.groupId)?.members ?? [];
      const current = $.model.form.values;
      const nextTo =
        userId === current.toUser && members.length === 2 ? current.fromUser : current.toUser;
      const nextForm = ScheduleForm.change(
        ScheduleForm.change($.model.form, "fromUser", userId),
        "toUser",
        nextTo,
      );
      return $.evolve({ form: nextForm });
    },
    SelectedTo: ($, { userId }) => {
      const members = findGroupById($.reads.workspace, $.props.groupId)?.members ?? [];
      const current = $.model.form.values;
      const nextFrom =
        userId === current.fromUser && members.length === 2 ? current.toUser : current.fromUser;
      const nextForm = ScheduleForm.change(
        ScheduleForm.change($.model.form, "toUser", userId),
        "fromUser",
        nextFrom,
      );
      return $.evolve({ form: nextForm });
    },
    ChangedAmount: ($, { value }) =>
      $.evolve({ form: ScheduleForm.change($.model.form, "amount", value) }),
    BlurredAmount: ($) => $.evolve({ form: ScheduleForm.blur($.model.form, "amount") }),
    SelectedFrequency: ($, { frequency }) => $.evolve({ frequency }),
    ChangedStartDate: ($, { value }) =>
      $.evolve({ form: ScheduleForm.change($.model.form, "startDate", value) }),
    ChangedEndDate: ($, { value }) =>
      $.evolve({ form: ScheduleForm.change($.model.form, "endDate", value) }),
    ChangedNote: ($, { value }) =>
      $.evolve({ form: ScheduleForm.change($.model.form, "note", value) }),
    SubmittedForm: ($) => {
      const group = findGroupById($.reads.workspace, $.props.groupId);
      if (!group || !$.reads.online || group.members.length < 2) return $;
      const currency = group.baseCurrency;
      const submittedForm = ScheduleForm.submit(
        ScheduleForm.change($.model.form, "currency", currency),
      );
      const validated = ScheduleForm.validate(submittedForm);
      if (Option.isNone(validated.value) || validated.value.value.amount === null) {
        return $.evolve({ form: submittedForm });
      }

      const { editingId, frequency } = $.model;
      const { fromUser, toUser, amount, startDate } = validated.value.value;
      const note = validated.value.value.note.trim();
      const endDate = validated.value.value.endDate.trim() || null;
      const fields = {
        groupId: group.groupId,
        fromUser,
        toUser,
        baseAmountMinor: toMinorUnits(amount, currency),
        frequency,
        startDate,
        endDate,
      };
      const cmd = editingId
        ? UpdateScheduledSettlement.make({
            ...fields,
            scheduleId: editingId,
            note,
            clearEndDate: endDate === null,
          }).pipe(
            Command.match({
              onSuccess: (res) => ScheduledMessage.ScheduleSaved({ ...res, verb: "updated" }),
              onFailure: (error) => ScheduledMessage.Failed({ error }),
            }),
          )
        : CreateScheduledSettlement.make({ ...fields, note: note || null }).pipe(
            Command.match({
              onSuccess: (res) => ScheduledMessage.ScheduleSaved({ ...res, verb: "saved" }),
              onFailure: (error) => ScheduledMessage.Failed({ error }),
            }),
          );
      return $.set(blankForm(group.members, currency)).run(cmd);
    },
    ToggledStatus: ($, { kind, scheduleId, status }) => {
      const groupId = $.props.groupId;
      const cmd =
        kind === "expense"
          ? UpdateRecurringExpense.make({ groupId, recurringExpenseId: scheduleId, status }).pipe(
              Command.match({
                onSuccess: (res) => ScheduledMessage.RecurringSaved(res),
                onFailure: (error) => ScheduledMessage.Failed({ error }),
              }),
            )
          : UpdateScheduledSettlement.make({ groupId, scheduleId, status }).pipe(
              Command.match({
                onSuccess: (res) => ScheduledMessage.ScheduleSaved({ ...res, verb: "updated" }),
                onFailure: (error) => ScheduledMessage.Failed({ error }),
              }),
            );
      return $.evolve({ error: null }).run(cmd);
    },
    RequestedConfirmDelete: ($, { scheduleId }) => $.evolve({ confirmDeleteId: scheduleId }),
    CancelledDelete: ($) => $.evolve({ confirmDeleteId: null }),
    ConfirmedDelete: ($, { kind, scheduleId }) => {
      const groupId = $.props.groupId;
      const cmd =
        kind === "expense"
          ? DeleteRecurringExpense.make({ groupId, recurringExpenseId: scheduleId }).pipe(
              Command.match({
                onSuccess: ({ workspace }) => ScheduledMessage.Deleted({ workspace }),
                onFailure: (error) => ScheduledMessage.Failed({ error }),
              }),
            )
          : DeleteScheduledSettlement.make({ groupId, scheduleId }).pipe(
              Command.match({
                onSuccess: ({ workspace }) => ScheduledMessage.Deleted({ workspace }),
                onFailure: (error) => ScheduledMessage.Failed({ error }),
              }),
            );
      return $.evolve({ confirmDeleteId: null, error: null }).run(cmd);
    },
    ClickedClose: ($) => {
      const group = findGroupById($.reads.workspace, $.props.groupId);
      const schedules = resultItems($.queries.schedules);
      return group && $.model.formOpen && isEdited($.model, group, schedules)
        ? $.evolve({ confirmingDiscard: true })
        : $.emit(ScheduledEvents.Closed());
    },
    KeptEditing: ($) => $.evolve({ confirmingDiscard: false }),
    Discarded: ($) => $.emit(ScheduledEvents.Closed()),
    ScheduleSaved: ($, { workspace, schedule, materializedCount, verb }) => {
      const next = $.evolve({ error: null }).run(WorkspaceAtom.set(workspace));
      return materializedCount > 0
        ? next.run(
            toastSuccess(
              `sched-${verb}-${schedule.id}`,
              verb === "saved"
                ? messages.schedules.settlementSaved(materializedCount)
                : messages.schedules.settlementUpdated(materializedCount),
            ),
          )
        : next;
    },
    RecurringSaved: ($, { workspace, recurringExpense, materializedCount }) => {
      const next = $.evolve({ error: null }).run(WorkspaceAtom.set(workspace));
      return materializedCount > 0
        ? next.run(recurringSavedToast(recurringExpense, materializedCount))
        : next;
    },
    Deleted: ($, { workspace }) => $.evolve({ error: null }).run(WorkspaceAtom.set(workspace)),
    Failed: ($, { error }) =>
      error._tag === "Unauthenticated"
        ? $.evolve({ error: null }).run(SessionErrorAtom.set(error.message))
        : $.evolve({ error: error.message }).run(toastError(error.message)),
  },
  view: (h, model) => {
    const group = findGroupById(h.reads.workspace, h.props.groupId);
    if (!group) return h.span.attr("hidden", "");
    const online = h.reads.online;
    const busy =
      h.isRunning(CreateScheduledSettlement) ||
      h.isRunning(UpdateScheduledSettlement) ||
      h.isRunning(DeleteScheduledSettlement) ||
      h.isRunning(UpdateRecurringExpense) ||
      h.isRunning(DeleteRecurringExpense);
    const disabled = busy || !online;
    const canCreate = group.members.length >= 2;
    const showForm = canCreate && model.formOpen;
    const list = { confirmDeleteId: model.confirmDeleteId, disabled };
    const schedules = resultItems(h.queries.schedules);
    const recurring = resultItems(h.queries.recurring);
    const error =
      model.error ?? resultError(h.queries.schedules) ?? resultError(h.queries.recurring);

    return ModalDialog(h, {
      size: "lg",
      title: messages.schedules.title(group.name),
      closeLabel: messages.schedules.done,
      onClose: ScheduledMessage.ClickedClose(),
      discard: {
        open: model.confirmingDiscard,
        what: "schedule",
        onKeep: ScheduledMessage.KeptEditing(),
        onDiscard: ScheduledMessage.Discarded(),
      },
      children: () => [
        !online &&
          Alert(h, {
            tone: "warning",
            className: "mb-4",
            message: messages.schedules.offline,
          }),
        Alert(h, { tone: "danger", message: error, className: "mb-4" }),
        Stack(h, {
          gap: "md",
          className: "max-h-[75vh] overflow-y-auto pr-1",
          children: [
            renderSection(h, {
              ...list,
              title: messages.schedules.expenses,
              add: showForm
                ? null
                : {
                    label: messages.schedules.addExpense,
                    onPress: ScheduledMessage.ClickedAddExpense(),
                  },
              empty: messages.schedules.noExpenses,
              cards: recurring.map((r) => expenseCard(group, r, showForm)),
              loading: AsyncResult.isInitial(h.queries.recurring),
            }),
            Divider(h),
            renderSection(h, {
              ...list,
              title: messages.schedules.settlements,
              add:
                canCreate && !showForm
                  ? {
                      label: messages.schedules.addSettlement,
                      onPress: ScheduledMessage.OpenedAddForm(),
                    }
                  : null,
              empty: canCreate ? messages.schedules.noSettlements : messages.schedules.needsMember,
              cards: schedules.map((schedule) => settlementCard(group, schedule)),
              loading: AsyncResult.isInitial(h.queries.schedules),
            }),
            showForm && Divider(h),
            showForm && renderScheduleForm(h, { ...model, group, disabled }),
          ],
        }),
      ],
    });
  },
});
