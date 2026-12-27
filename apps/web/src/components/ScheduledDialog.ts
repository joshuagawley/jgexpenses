import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { formatMinor } from "#/design/MoneyText.ts";
import { Inputs } from "#/services/expenseSync/inputs.ts";
import {
  fromMinorUnits,
  isSupportedAmount,
  MAX_EXPENSE_AMOUNT,
  toMinorUnits,
  validateAmount as validatePositiveAmount,
} from "#/state/amountInput.ts";
import {
  type GroupSnapshot,
  GroupSnapshot as GroupSnapshotSchema,
  type MemberBalance,
  RecurrenceFrequency,
  RecurringExpenseInfo,
  ScheduledSettlementInfo,
  ScheduledSettlementStatus,
} from "#/state/ledgerSelectors.ts";
import {
  describeTiming,
  FREQUENCY_LABELS,
  FREQUENCY_OPTIONS,
  formatDisplayDate,
  recurrenceHint,
  validateDates,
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

const validateAmount = (amount: number | null, currency: string, showError: boolean) =>
  validatePositiveAmount(amount, currency, showError, "20.00");

const validateNote = (note: string): string | null =>
  note.trim().length > MAX_NOTE_LENGTH
    ? `Note must be ${MAX_NOTE_LENGTH} characters or fewer.`
    : null;

const defaultCounterparty = (members: readonly MemberBalance[], fromUser: string): string =>
  members.find((m) => m.userId !== fromUser)?.userId ?? fromUser;

const defaultPayer = (members: readonly MemberBalance[]): string =>
  members.find((m) => m.isMe)?.userId ?? members[0]?.userId ?? "";

const memberDisplayName = (group: GroupSnapshot, userId: string): string =>
  group.members.find((m) => m.userId === userId)?.name ?? "Former member";

const STATUS_BADGES = {
  active: { tone: "success", children: "Active" },
  paused: { tone: "warning", children: "Paused" },
  completed: { tone: "neutral", children: "Completed" },
} as const;

const ScheduleKind = Schema.Literals(["expense", "settlement"]);
type ScheduleKind = typeof ScheduleKind.Type;

const ScheduledMessage = UiSchema.TaggedEnum({
  OpenedAddForm: {},
  ClickedAddExpense: {},
  ClickedEditExpense: { recurring: RecurringExpenseInfo },
  StartedEdit: { schedule: ScheduledSettlementInfo },
  CancelledForm: {},
  RequestedOpenFrom: {},
  RequestedCloseFrom: {},
  SelectedFrom: { userId: Schema.String },
  RequestedOpenTo: {},
  RequestedCloseTo: {},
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
});
type ScheduledMsg = typeof ScheduledMessage.Type;

export const ScheduledEvents = UiSchema.TaggedEnum({
  RequestedCreate: Inputs.createScheduledSettlement,
  RequestedUpdate: {
    groupId: Schema.String,
    scheduleId: Schema.String,
    fromUser: Schema.String,
    toUser: Schema.String,
    baseAmountMinor: Schema.Number,
    note: Schema.String,
    frequency: RecurrenceFrequency,
    startDate: Schema.String,
    endDate: Schema.NullOr(Schema.String),
    clearEndDate: Schema.Boolean,
  },
  RequestedToggleStatus: {
    groupId: Schema.String,
    scheduleId: Schema.String,
    status: ScheduledSettlementStatus,
  },
  RequestedDelete: Inputs.deleteScheduledSettlement,
  RequestedExpenseForm: {
    groupId: Schema.String,
    editing: Schema.NullOr(RecurringExpenseInfo),
  },
  RequestedToggleExpense: {
    groupId: Schema.String,
    recurringExpenseId: Schema.String,
    status: ScheduledSettlementStatus,
  },
  RequestedDeleteExpense: Inputs.deleteRecurringExpense,
  Closed: {},
});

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
              ? "Stop repeating this expense? Past expenses stay in the ledger."
              : "Stop future payments from this schedule? Past settlements stay in the ledger.",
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
              children: "Cancel",
            }),
            Button(h, {
              variant: "danger",
              size: "sm",
              disabled: busy,
              onPress: ScheduledMessage.ConfirmedDelete({ kind, scheduleId }),
              children: "Delete schedule",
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
          children: "Edit",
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
          children: card.status === "active" ? "Pause" : "Resume",
        }),
      Button(h, {
        variant: "danger",
        size: "sm",
        disabled,
        onPress: ScheduledMessage.RequestedConfirmDelete({ scheduleId: card.id }),
        children: "Delete",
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
  const paidBy = payer?.isMe ? "You pay" : `${payer?.name ?? "Former member"} pays`;
  const people = peopleInSplit(recurring);
  return {
    kind: "expense",
    id: recurring.id,
    status: recurring.status,
    title: recurring.description,
    amount: formatMinor(recurring.amountMinor, recurring.currency),
    timing: recurring.waitingForRate
      ? `${FREQUENCY_LABELS[recurring.frequency]} · Waiting for an exchange rate`
      : describeTiming(recurring),
    detail: `${paidBy} · Split between ${people} ${people === 1 ? "person" : "people"}`,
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
          children: opts.loading ? "Loading…" : opts.empty,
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
  fromUser: Schema.String,
  toUser: Schema.String,
  fromSelectOpen: Schema.Boolean,
  toSelectOpen: Schema.Boolean,
  amount: Schema.NullOr(Schema.Number),
  amountTouched: Schema.Boolean,
  frequency: RecurrenceFrequency,
  startDate: Schema.String,
  endDate: Schema.String,
  note: Schema.String,
  submitted: Schema.Boolean,
  confirmDeleteId: Schema.NullOr(Schema.String),
  confirmingDiscard: Schema.Boolean,
});
type ScheduleFormModel = typeof ScheduleFormModel.Type;

const blankForm = (members: readonly MemberBalance[]): ScheduleFormModel => {
  const fromUser = defaultPayer(members);
  return {
    formOpen: false,
    editingId: null,
    fromUser,
    toUser: defaultCounterparty(members, fromUser),
    fromSelectOpen: false,
    toSelectOpen: false,
    amount: null,
    amountTouched: false,
    frequency: "monthly",
    startDate: todayIsoDate(),
    endDate: "",
    note: "",
    submitted: false,
    confirmDeleteId: null,
    confirmingDiscard: false,
  };
};

const scheduleFields = (schedule: ScheduledSettlementInfo, currency: string) => ({
  fromUser: schedule.fromUser,
  toUser: schedule.toUser,
  amount: fromMinorUnits(schedule.baseAmountMinor, currency),
  frequency: schedule.frequency,
  startDate: schedule.startDate,
  endDate: schedule.endDate ?? "",
  note: schedule.note ?? "",
});

/** The open form holds something that closing the dialog would lose. */
const isEdited = (
  model: ScheduleFormModel,
  group: GroupSnapshot,
  schedules: readonly ScheduledSettlementInfo[],
): boolean => {
  const editing = schedules.find((s) => s.id === model.editingId);
  const saved: Partial<ScheduleFormModel> = editing
    ? scheduleFields(editing, group.baseCurrency)
    : blankForm(group.members);
  return (
    model.fromUser !== saved.fromUser ||
    model.toUser !== saved.toUser ||
    model.amount !== saved.amount ||
    model.frequency !== saved.frequency ||
    model.startDate !== saved.startDate ||
    model.endDate !== saved.endDate ||
    model.note !== saved.note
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
  const formatted = formatMinor(
    toMinorUnits(opts.amount, opts.group.baseCurrency),
    opts.group.baseCurrency,
  );
  const fromName = memberDisplayName(opts.group, opts.fromUser);
  const toName = memberDisplayName(opts.group, opts.toUser);
  const cadence = FREQUENCY_LABELS[opts.frequency].toLowerCase();
  const startLabel = formatDisplayDate(opts.startDate);
  return Text(h, {
    as: "p",
    variant: "small",
    tone: "secondary",
    className: "rounded-md bg-surface-subtle px-3 py-2",
    children: `Records ${formatted} from ${fromName} to ${toName} ${cadence} starting ${startLabel}, regardless of current balance.`,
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
  const amountError = validateAmount(
    opts.amount,
    opts.group.baseCurrency,
    opts.amountTouched || opts.submitted,
  );
  const { startError, endError } = opts.submitted
    ? validateDates(opts.startDate, opts.endDate)
    : { startError: null, endError: null };
  const noteError = opts.submitted ? validateNote(opts.note) : null;
  const samePersonError =
    opts.submitted && opts.fromUser === opts.toUser
      ? "Payer and recipient must be different people."
      : null;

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
            open: opts.fromSelectOpen,
            value: opts.fromUser,
            items: memberItems,
            disabled: opts.disabled,
            onRequestedOpen: ScheduledMessage.RequestedOpenFrom(),
            onRequestedClose: ScheduledMessage.RequestedCloseFrom(),
            onPicked: (userId) => ScheduledMessage.SelectedFrom({ userId }),
          }),
          SelectField(h, {
            key: "sched-to",
            label: "To",
            name: "toUser",
            open: opts.toSelectOpen,
            value: opts.toUser,
            items: memberItems,
            disabled: opts.disabled,
            onRequestedOpen: ScheduledMessage.RequestedOpenTo(),
            onRequestedClose: ScheduledMessage.RequestedCloseTo(),
            onPicked: (userId) => ScheduledMessage.SelectedTo({ userId }),
          }),
        ),
        FormMessage(h, samePersonError),
        NumberInputField(h, {
          key: "sched-amount",
          label: `Fixed amount (${opts.group.baseCurrency})`,
          name: "amount",
          value: opts.amount,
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
            value: opts.startDate,
            error: startError,
            disabled: opts.disabled,
            onInput: (value) => ScheduledMessage.ChangedStartDate({ value }),
          }),
          TextField(h, {
            key: "sched-end",
            label: "End date (optional)",
            name: "endDate",
            type: "date",
            value: opts.endDate,
            error: endError,
            disabled: opts.disabled,
            onInput: (value) => ScheduledMessage.ChangedEndDate({ value }),
          }),
        ),
        Text(h, {
          as: "p",
          variant: "small",
          tone: "secondary",
          children: recurrenceHint(opts.frequency, opts.startDate),
        }),
        TextField(h, {
          key: "sched-note",
          label: "Note (optional)",
          name: "note",
          type: "text",
          value: opts.note,
          error: noteError,
          disabled: opts.disabled,
          placeholder: "Rent transfer, utilities…",
          onInput: (value) => ScheduledMessage.ChangedNote({ value }),
        }),
        renderPreviewSummary(h, opts),
        Inline(h, {
          justify: "end",
          gap: "sm",
          children: [
            Button(h, {
              variant: "secondary",
              disabled: opts.disabled,
              onPress: ScheduledMessage.CancelledForm(),
              children: "Cancel",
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

export const ScheduledDialog = Html.component({
  name: "ScheduledDialog",
  props: Schema.Struct({
    group: GroupSnapshotSchema,
    schedules: Schema.Array(ScheduledSettlementInfo),
    recurring: Schema.Array(RecurringExpenseInfo),
    loadingSchedules: Schema.Boolean,
    loadingRecurring: Schema.Boolean,
    busy: Schema.Boolean,
    online: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
  }),
  model: ScheduleFormModel,
  message: ScheduledMessage,
  events: ScheduledEvents,
}).make({
  init: ({ props }) => blankForm(props.group.members),
  update: {
    OpenedAddForm: ($) => $.set({ ...blankForm($.props.group.members), formOpen: true }),
    ClickedAddExpense: ($) =>
      $.emit(
        ScheduledEvents.RequestedExpenseForm({ groupId: $.props.group.groupId, editing: null }),
      ),
    ClickedEditExpense: ($, { recurring }) =>
      $.emit(
        ScheduledEvents.RequestedExpenseForm({
          groupId: $.props.group.groupId,
          editing: recurring,
        }),
      ),
    StartedEdit: ($, { schedule }) =>
      $.evolve({
        formOpen: true,
        editingId: schedule.id,
        ...scheduleFields(schedule, $.props.group.baseCurrency),
        amountTouched: false,
        submitted: false,
        confirmDeleteId: null,
      }),
    CancelledForm: ($) => $.set(blankForm($.props.group.members)),
    RequestedOpenFrom: ($) => $.evolve({ fromSelectOpen: true }),
    RequestedCloseFrom: ($) => $.evolve({ fromSelectOpen: false }),
    SelectedFrom: ($, { userId }) => {
      const members = $.props.group.members;
      const nextTo =
        userId === $.model.toUser && members.length === 2 ? $.model.fromUser : $.model.toUser;
      return $.evolve({ fromUser: userId, toUser: nextTo, fromSelectOpen: false });
    },
    RequestedOpenTo: ($) => $.evolve({ toSelectOpen: true }),
    RequestedCloseTo: ($) => $.evolve({ toSelectOpen: false }),
    SelectedTo: ($, { userId }) => {
      const members = $.props.group.members;
      const nextFrom =
        userId === $.model.fromUser && members.length === 2 ? $.model.toUser : $.model.fromUser;
      return $.evolve({ toUser: userId, fromUser: nextFrom, toSelectOpen: false });
    },
    ChangedAmount: ($, { value }) => $.evolve({ amount: value }),
    BlurredAmount: ($) => $.evolve({ amountTouched: true }),
    SelectedFrequency: ($, { frequency }) => $.evolve({ frequency }),
    ChangedStartDate: ($, { value }) => $.evolve({ startDate: value }),
    ChangedEndDate: ($, { value }) => $.evolve({ endDate: value }),
    ChangedNote: ($, { value }) => $.evolve({ note: value }),
    SubmittedForm: ($) => {
      if ($.props.busy || !$.props.online || $.props.group.members.length < 2) return $;
      const currency = $.props.group.baseCurrency;
      const { startError, endError } = validateDates($.model.startDate, $.model.endDate);
      const noteError = validateNote($.model.note);
      const amountValid = isSupportedAmount($.model.amount, currency);
      const diffUsers = $.model.fromUser !== $.model.toUser;
      if (!amountValid || !diffUsers || startError || endError || noteError) {
        return $.evolve({ submitted: true });
      }

      const { editingId, fromUser, toUser, frequency, startDate } = $.model;
      const note = $.model.note.trim();
      const endDate = $.model.endDate.trim() || null;
      const fields = {
        groupId: $.props.group.groupId,
        fromUser,
        toUser,
        baseAmountMinor: toMinorUnits($.model.amount, currency),
        frequency,
        startDate,
        endDate,
      };
      return $.set(blankForm($.props.group.members)).emit(
        editingId
          ? ScheduledEvents.RequestedUpdate({
              ...fields,
              scheduleId: editingId,
              note,
              clearEndDate: endDate === null,
            })
          : ScheduledEvents.RequestedCreate({ ...fields, note: note || null }),
      );
    },
    ToggledStatus: ($, { kind, scheduleId, status }) => {
      const { groupId } = $.props.group;
      return $.emit(
        kind === "expense"
          ? ScheduledEvents.RequestedToggleExpense({
              groupId,
              recurringExpenseId: scheduleId,
              status,
            })
          : ScheduledEvents.RequestedToggleStatus({ groupId, scheduleId, status }),
      );
    },
    RequestedConfirmDelete: ($, { scheduleId }) => $.evolve({ confirmDeleteId: scheduleId }),
    CancelledDelete: ($) => $.evolve({ confirmDeleteId: null }),
    ConfirmedDelete: ($, { kind, scheduleId }) => {
      const { groupId } = $.props.group;
      return $.evolve({ confirmDeleteId: null }).emit(
        kind === "expense"
          ? ScheduledEvents.RequestedDeleteExpense({ groupId, recurringExpenseId: scheduleId })
          : ScheduledEvents.RequestedDelete({ groupId, scheduleId }),
      );
    },
    ClickedClose: ($) =>
      isEdited($.model, $.props.group, $.props.schedules)
        ? $.evolve({ confirmingDiscard: true })
        : $.emit(ScheduledEvents.Closed()),
    KeptEditing: ($) => $.evolve({ confirmingDiscard: false }),
    Discarded: ($) => $.emit(ScheduledEvents.Closed()),
  },
  view: (h, model) => {
    const { group, schedules, recurring, busy, online, error } = h.props;
    const disabled = busy || !online;
    const canCreate = group.members.length >= 2;
    const showForm = canCreate && model.formOpen;
    const list = { confirmDeleteId: model.confirmDeleteId, disabled };

    return ModalDialog(h, {
      size: "lg",
      title: `Scheduled · ${group.name}`,
      closeLabel: "Done",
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
            message: "You are offline. Reconnect to change what is scheduled.",
          }),
        Alert(h, { tone: "danger", message: error, className: "mb-4" }),
        Stack(h, {
          gap: "md",
          className: "max-h-[75vh] overflow-y-auto pr-1",
          children: [
            renderSection(h, {
              ...list,
              title: "Expenses",
              add: showForm
                ? null
                : { label: "+ Add expense", onPress: ScheduledMessage.ClickedAddExpense() },
              empty: "Nothing repeats yet. Add rent, bills or anything else you share regularly.",
              cards: recurring.map((r) => expenseCard(group, r, showForm)),
              loading: h.props.loadingRecurring,
            }),
            Divider(h),
            renderSection(h, {
              ...list,
              title: "Settlements",
              add:
                canCreate && !showForm
                  ? { label: "+ Add settlement", onPress: ScheduledMessage.OpenedAddForm() }
                  : null,
              empty: canCreate
                ? "No scheduled settlements yet. Add a fixed payment that one of you makes regularly."
                : "Add another member to this group before scheduling a settlement.",
              cards: schedules.map((schedule) => settlementCard(group, schedule)),
              loading: h.props.loadingSchedules,
            }),
            showForm && Divider(h),
            showForm && renderScheduleForm(h, { ...model, group, disabled }),
          ],
        }),
      ],
    });
  },
});
