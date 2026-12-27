package com.jgexpenses.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSerializable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import com.jgexpenses.R
import com.jgexpenses.design.generated.DesignTokens
import com.jgexpenses.model.AppModel
import com.jgexpenses.model.Frequency
import com.jgexpenses.model.Group
import com.jgexpenses.model.LedgerDate
import com.jgexpenses.model.Money
import com.jgexpenses.model.Operation
import com.jgexpenses.model.RecurringExpense
import com.jgexpenses.model.RecurringSaved
import com.jgexpenses.model.Schedule
import com.jgexpenses.model.ScheduleDeleted
import com.jgexpenses.model.ScheduleSaved
import com.jgexpenses.model.ScheduleStatus
import com.jgexpenses.model.announcement
import com.jgexpenses.model.nameOf
import com.jgexpenses.model.settlementPreview
import com.jgexpenses.model.summary
import java.time.LocalDate
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

private const val MAX_NOTE_LENGTH = 120

/** What the sheet lists. */
private data class Schedules(val expenses: List<RecurringExpense>, val settlements: List<Schedule>)

/** [items] with [saved] in place of its older version, or first when it is new. */
private fun <T> replacing(items: List<T>, saved: T, id: (T) -> String): List<T> =
    if (items.any { id(it) == id(saved) }) {
        items.map { if (id(it) == id(saved)) saved else it }
    } else {
        listOf(saved) + items
    }

/** A group's repeating expenses and settlements. */
@Composable
fun SchedulesSheet(model: AppModel, group: Group, onClose: () -> Unit) {
    var schedules by remember { mutableStateOf<Schedules?>(null) }
    var isLoading by remember { mutableStateOf(true) }
    var isAddingExpense by rememberSaveable { mutableStateOf(false) }
    var isAddingSettlement by rememberSaveable { mutableStateOf(false) }
    // The expense or settlement being edited.
    var editingId by rememberSaveable { mutableStateOf<String?>(null) }
    var deletingExpense by remember { mutableStateOf<RecurringExpense?>(null) }
    var deletingSettlement by remember { mutableStateOf<Schedule?>(null) }
    val work = rememberWork()
    val scope = rememberCoroutineScope()
    val resources = LocalResources.current

    suspend fun load() {
        isLoading = true
        val expenses = model.load<List<RecurringExpense>>(Operation.ListRecurringExpenses(group.groupId))
        // One failure is enough to say so.
        val settlements = expenses?.let {
            model.load<List<Schedule>>(Operation.ListScheduledSettlements(group.groupId))
        }
        schedules = settlements?.let { Schedules(expenses, it) }
        isLoading = false
    }
    LaunchedEffect(group.groupId) { load() }

    fun keep(expense: RecurringExpense) {
        schedules = schedules?.let { it.copy(expenses = replacing(it.expenses, expense) { e -> e.id }) }
    }

    fun saved(result: ScheduleSaved) {
        schedules = schedules?.let { it.copy(settlements = replacing(it.settlements, result.schedule) { s -> s.id }) }
        if (result.materializedCount > 0) model.announce(result::announcement)
    }

    FullSheet(stringResource(R.string.schedules_title), onClose) {
        val loaded = schedules
        when {
            loaded != null -> {
                ExpenseSection(
                    loaded.expenses,
                    group,
                    enabled = !work.isBusy,
                    onAdd = { isAddingExpense = true },
                    onEdit = { editingId = it.id },
                    onStatus = { expense, status ->
                        work.launch {
                            val operation =
                                Operation.UpdateRecurringExpense(group.groupId, expense.id, status = status)
                            model.update<RecurringSaved>(operation)?.let {
                                keep(it.recurringExpense)
                                if (it.materializedCount > 0) model.announce(it::announcement)
                            }
                        }
                    },
                    onDelete = { deletingExpense = it },
                )
                SettlementSection(
                    loaded.settlements,
                    group,
                    enabled = !work.isBusy,
                    onAdd = { isAddingSettlement = true },
                    onEdit = { editingId = it.id },
                    onStatus = { schedule, status ->
                        work.launch {
                            val operation =
                                Operation.UpdateScheduledSettlement(group.groupId, schedule.id, status = status)
                            model.update<ScheduleSaved>(operation)?.let(::saved)
                        }
                    },
                    onDelete = { deletingSettlement = it },
                )
            }
            isLoading -> Hint(stringResource(R.string.loading), Modifier.padding(DesignTokens.spacingMd))
            else -> LoadFailed(stringResource(R.string.schedules_failed)) { scope.launch { load() } }
        }
    }

    val editedExpense = schedules?.expenses?.find { it.id == editingId }
    if (isAddingExpense || editedExpense != null) {
        ExpenseSheet(model, group, recurring = editedExpense, alwaysRepeats = true, onSaveRecurring = ::keep) {
            isAddingExpense = false
            editingId = null
        }
    }
    if (isAddingSettlement) ScheduleForm(model, group, null, ::saved) { isAddingSettlement = false }
    schedules?.settlements?.find { it.id == editingId }?.let {
        ScheduleForm(model, group, it, ::saved) { editingId = null }
    }
    deletingExpense?.let { expense ->
        ConfirmDialog(
            stringResource(R.string.recurring_delete_title),
            stringResource(R.string.action_delete),
            stringResource(R.string.recurring_delete_detail),
            destructive = true,
            onClose = { deletingExpense = null },
        ) {
            work.launch {
                val operation = Operation.DeleteRecurringExpense(group.groupId, expense.id)
                if (model.update<ScheduleDeleted>(operation) != null) {
                    schedules = schedules?.let { it.copy(expenses = it.expenses.filter { e -> e.id != expense.id }) }
                }
            }
        }
    }
    deletingSettlement?.let { schedule ->
        ConfirmDialog(
            stringResource(R.string.settlement_delete_title),
            stringResource(R.string.action_delete),
            stringResource(R.string.settlement_delete_detail),
            destructive = true,
            onClose = { deletingSettlement = null },
        ) {
            work.launch {
                val operation = Operation.DeleteScheduledSettlement(group.groupId, schedule.id)
                if (model.update<ScheduleDeleted>(operation) != null) {
                    schedules = schedules?.let {
                        it.copy(settlements = it.settlements.filter { s -> s.id != schedule.id })
                    }
                }
            }
        }
    }
}

@Composable
private fun ExpenseSection(
    expenses: List<RecurringExpense>,
    group: Group,
    enabled: Boolean,
    onAdd: () -> Unit,
    onEdit: (RecurringExpense) -> Unit,
    onStatus: (RecurringExpense, ScheduleStatus) -> Unit,
    onDelete: (RecurringExpense) -> Unit,
) {
    SectionHeader(stringResource(R.string.schedules_expenses))
    if (expenses.isEmpty()) {
        Text(
            stringResource(R.string.schedules_no_expenses),
            Modifier.padding(horizontal = DesignTokens.spacingMd),
        )
    }
    expenses.forEach { expense ->
        val payer = if (expense.paidBy == group.me?.userId) {
            stringResource(R.string.recurring_you_pay)
        } else {
            stringResource(R.string.recurring_person_pays, group.nameOf(LocalResources.current, expense.paidBy))
        }
        val count = expense.split.peopleCount
        ScheduleRow(
            expense.description,
            { MoneyText(expense.amountMinor, expense.currency) },
            expense.status,
            expense.summary(LocalResources.current),
            "$payer · ${pluralStringResource(R.plurals.recurring_split_between, count, count)}",
            enabled,
            onEdit = { onEdit(expense) },
            onStatus = { onStatus(expense, it) },
            onDelete = { onDelete(expense) },
        )
    }
    SectionButton(stringResource(R.string.schedules_add_expense), enabled, onAdd)
}

@Composable
private fun SettlementSection(
    settlements: List<Schedule>,
    group: Group,
    enabled: Boolean,
    onAdd: () -> Unit,
    onEdit: (Schedule) -> Unit,
    onStatus: (Schedule, ScheduleStatus) -> Unit,
    onDelete: (Schedule) -> Unit,
) {
    // A settlement is between two people.
    val canSettle = group.members.size >= 2
    SectionHeader(stringResource(R.string.schedules_settlements))
    if (settlements.isEmpty()) {
        Text(
            stringResource(if (canSettle) R.string.schedules_no_settlements else R.string.schedules_needs_member),
            Modifier.padding(horizontal = DesignTokens.spacingMd),
        )
    }
    settlements.forEach { schedule ->
        val resources = LocalResources.current
        val from = group.nameOf(resources, schedule.fromUser)
        val to = group.nameOf(resources, schedule.toUser)
        ScheduleRow(
            "$from → $to",
            { MoneyText(schedule.baseAmountMinor, group.baseCurrency) },
            schedule.status,
            schedule.timing(LocalResources.current),
            schedule.note.orEmpty(),
            enabled,
            onEdit = { onEdit(schedule) }.takeIf { canSettle },
            onStatus = { onStatus(schedule, it) },
            onDelete = { onDelete(schedule) },
        )
    }
    if (canSettle) SectionButton(stringResource(R.string.schedules_add_settlement), enabled, onAdd)
}

@Composable
fun SectionButton(text: String, enabled: Boolean = true, onClick: () -> Unit) = OutlinedButton(
    onClick,
    Modifier.padding(horizontal = DesignTokens.spacingMd, vertical = DesignTokens.spacingSm),
    enabled = enabled,
) { Text(text) }

/** One schedule and what can be done with it. */
@Composable
private fun ScheduleRow(
    title: String,
    amount: @Composable () -> Unit,
    status: ScheduleStatus,
    timing: String,
    detail: String,
    enabled: Boolean,
    /** Null while it cannot be edited. */
    onEdit: (() -> Unit)?,
    onStatus: (ScheduleStatus) -> Unit,
    onDelete: () -> Unit,
) {
    Column(Modifier.padding(horizontal = DesignTokens.spacingMd, vertical = DesignTokens.spacingSm)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(title, Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
            amount()
        }
        val isPaused = status == ScheduleStatus.Paused
        val colors = LocalLedgerColors.current
        Text(stringResource(status.label), color = if (isPaused) colors.pending else colors.settled)
        Hint(timing)
        if (detail.isNotEmpty()) Hint(detail)
        Row {
            if (status != ScheduleStatus.Completed) {
                onEdit?.let { TextButton(it, enabled = enabled) { Text(stringResource(R.string.action_edit)) } }
                TextButton(
                    { onStatus(if (isPaused) ScheduleStatus.Active else ScheduleStatus.Paused) },
                    enabled = enabled,
                ) { Text(stringResource(if (isPaused) R.string.action_resume else R.string.action_pause)) }
            }
            DangerButton(stringResource(R.string.action_delete), enabled, onDelete)
        }
    }
    HorizontalDivider()
}

@Serializable
private data class ScheduleFields(
    val from: String,
    val to: String,
    val amount: String,
    val frequency: Frequency,
    val start: String,
    val end: String?,
    val note: String,
)

@Composable
private fun ScheduleForm(
    model: AppModel,
    group: Group,
    schedule: Schedule?,
    onSave: (ScheduleSaved) -> Unit,
    onClose: () -> Unit,
) {
    val exponent = Money.exponent(group.baseCurrency)
    var fields by rememberSerializable {
        val payer = schedule?.fromUser ?: group.me?.userId.orEmpty()
        val initial = ScheduleFields(
            from = payer,
            to = schedule?.toUser ?: group.members.first { it.userId != payer }.userId,
            amount = schedule?.let { Money.input(it.baseAmountMinor, exponent) }.orEmpty(),
            frequency = schedule?.frequency ?: Frequency.Monthly,
            start = schedule?.startDate ?: LocalDate.now().toString(),
            end = schedule?.endDate,
            note = schedule?.note.orEmpty(),
        )
        mutableStateOf(initial)
    }
    val minor = Money.parse(fields.amount, exponent)
    val note = fields.note.trim()
    val end = fields.end
    val problem = when {
        fields.from == fields.to -> stringResource(R.string.problem_same_payer_and_recipient)
        end != null && end < fields.start -> stringResource(R.string.problem_end_date_before_start)
        note.length > MAX_NOTE_LENGTH -> stringResource(R.string.problem_note_too_long, MAX_NOTE_LENGTH)
        else -> null
    }

    suspend fun save(): Boolean {
        val amount = minor ?: return false
        val operation = if (schedule == null) {
            Operation.CreateScheduledSettlement(
                group.groupId, fields.from, fields.to, amount, note, fields.frequency, fields.start, end,
            )
        } else {
            Operation.UpdateScheduledSettlement(
                group.groupId, schedule.id, fields.from, fields.to, amount, note, fields.frequency,
                fields.start, end, clearEndDate = end == null,
            )
        }
        return model.update<ScheduleSaved>(operation)?.also(onSave) != null
    }

    FormSheet(
        stringResource(if (schedule == null) R.string.schedule_new_title else R.string.schedule_edit_title),
        stringResource(R.string.action_save),
        values = fields,
        canSubmit = minor != null && problem == null,
        onSubmit = ::save,
        onClose = onClose,
    ) {
        val people = group.members.map { it.userId to it.name }
        // In a group of two, choosing one person for both sides swaps them.
        val isPair = people.size == 2
        FormLabel(stringResource(R.string.schedule_from))
        Choice(people, fields.from) {
            fields = fields.copy(from = it, to = if (isPair && it == fields.to) fields.from else fields.to)
        }
        FormLabel(stringResource(R.string.schedule_to))
        Choice(people, fields.to) {
            fields = fields.copy(to = it, from = if (isPair && it == fields.from) fields.to else fields.from)
        }
        AmountField(
            stringResource(R.string.schedule_amount, group.baseCurrency),
            fields.amount,
            exponent,
            isError = fields.amount.isNotEmpty() && minor == null,
        ) { fields = fields.copy(amount = it) }
        FormLabel(stringResource(R.string.schedule_frequency))
        Choice(Frequency.entries.map { it to stringResource(it.label) }, fields.frequency) {
            fields = fields.copy(frequency = it)
        }
        DateRow(stringResource(R.string.expense_start_date), fields.start) { fields = fields.copy(start = it) }
        CheckRow(stringResource(R.string.recurring_end_date), end != null) {
            fields = fields.copy(end = if (it) fields.start else null)
        }
        if (end != null) DateRow(stringResource(R.string.recurring_ends), end) { fields = fields.copy(end = it) }
        OutlinedTextField(
            fields.note,
            { fields = fields.copy(note = it) },
            Modifier.fillMaxWidth(),
            label = { Text(stringResource(R.string.schedule_note)) },
            singleLine = true,
        )
        if (problem != null) {
            Problem(problem)
        } else if (minor != null) {
            Hint(
                fields.frequency.settlementPreview(
                    LocalResources.current,
                    amount = Money.format(minor, group.baseCurrency),
                    from = group.nameOf(LocalResources.current, fields.from),
                    to = group.nameOf(LocalResources.current, fields.to),
                    start = LedgerDate.of(fields.start).short,
                ),
            )
        }
    }
}
