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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import com.jgexpenses.design.generated.DesignTokens
import com.jgexpenses.model.AppModel
import com.jgexpenses.model.Frequency
import com.jgexpenses.model.Group
import com.jgexpenses.model.LedgerDate
import com.jgexpenses.model.Money
import com.jgexpenses.model.Operation
import com.jgexpenses.model.Schedule
import com.jgexpenses.model.ScheduleDeleted
import com.jgexpenses.model.ScheduleSaved
import com.jgexpenses.model.ScheduleStatus
import com.jgexpenses.model.countOf
import com.jgexpenses.model.nameOf
import java.time.LocalDate
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

private const val MAX_NOTE_LENGTH = 120

/** A group's recurring payments. */
@Composable
fun SchedulesSheet(model: AppModel, group: Group, onClose: () -> Unit) {
    var schedules by remember { mutableStateOf<List<Schedule>?>(null) }
    var isCreating by rememberSaveable { mutableStateOf(false) }
    var editingId by rememberSaveable { mutableStateOf<String?>(null) }
    var deleting by remember { mutableStateOf<Schedule?>(null) }
    var isBusy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val canCreate = group.members.size >= 2

    LaunchedEffect(group.groupId) {
        schedules = model.load<List<Schedule>>(Operation.ListScheduledSettlements(group.groupId)).orEmpty()
    }

    fun run(work: suspend () -> Unit) {
        isBusy = true
        scope.launch {
            work()
            isBusy = false
        }
    }

    fun saved(result: ScheduleSaved) {
        val old = schedules.orEmpty()
        schedules = if (old.any { it.id == result.schedule.id }) {
            old.map { if (it.id == result.schedule.id) result.schedule else it }
        } else {
            listOf(result.schedule) + old
        }
        if (result.materializedCount > 0) {
            model.announce("Scheduled settlement saved · ${countOf(result.materializedCount, "payment")} recorded")
        }
    }

    FullSheet("Scheduled settlements", onClose) {
        val loaded = schedules
        if (loaded == null) {
            Hint("Loading…", Modifier.padding(DesignTokens.spacingMd))
        } else if (loaded.isEmpty()) {
            Text(
                if (canCreate) {
                    "No scheduled settlements yet. Set up a recurring fixed payment, such as a monthly rent share."
                } else {
                    "Add another member to this group before scheduling a settlement."
                },
                Modifier.padding(DesignTokens.spacingMd),
            )
        }
        loaded?.forEach { schedule ->
            ScheduleRow(
                schedule,
                group,
                enabled = !isBusy,
                onEdit = { editingId = schedule.id }.takeIf { canCreate },
                onToggle = {
                    val isActive = schedule.status == ScheduleStatus.Active
                    run {
                        model.update<ScheduleSaved>(
                            Operation.UpdateScheduledSettlement(
                                group.groupId,
                                schedule.id,
                                status = if (isActive) ScheduleStatus.Paused else ScheduleStatus.Active,
                            ),
                        )?.let(::saved)
                    }
                },
                onDelete = { deleting = schedule },
            )
            HorizontalDivider()
        }
        OutlinedButton(
            { isCreating = true },
            Modifier.padding(DesignTokens.spacingMd),
            enabled = canCreate && loaded != null,
        ) { Text("Add schedule") }
    }

    if (isCreating) ScheduleForm(model, group, null, ::saved) { isCreating = false }
    schedules?.find { it.id == editingId }?.let { ScheduleForm(model, group, it, ::saved) { editingId = null } }
    deleting?.let { schedule ->
        ConfirmDialog(
            "Delete this schedule?",
            "Delete",
            "Future payments stop. Past settlements stay in the ledger.",
            onClose = { deleting = null },
        ) {
            run {
                val operation = Operation.DeleteScheduledSettlement(group.groupId, schedule.id)
                if (model.update<ScheduleDeleted>(operation) != null) {
                    schedules = schedules?.filter { it.id != schedule.id }
                }
            }
        }
    }
}

@Composable
private fun ScheduleRow(
    schedule: Schedule,
    group: Group,
    enabled: Boolean,
    onEdit: (() -> Unit)?,
    onToggle: () -> Unit,
    onDelete: () -> Unit,
) {
    Column(Modifier.padding(horizontal = DesignTokens.spacingMd, vertical = DesignTokens.spacingSm)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                "${group.nameOf(schedule.fromUser)} → ${group.nameOf(schedule.toUser)}",
                Modifier.weight(1f),
                fontWeight = FontWeight.SemiBold,
            )
            MoneyText(schedule.baseAmountMinor, group.baseCurrency)
        }
        val isPaused = schedule.status == ScheduleStatus.Paused
        val colors = LocalLedgerColors.current
        Text(schedule.status.name, color = if (isPaused) colors.pending else colors.settled)
        Hint(schedule.summary)
        schedule.note?.takeIf { it.isNotEmpty() }?.let { Hint(it) }
        Row {
            if (schedule.status != ScheduleStatus.Completed) {
                onEdit?.let { TextButton(it, enabled = enabled) { Text("Edit") } }
                TextButton(onToggle, enabled = enabled) { Text(if (isPaused) "Resume" else "Pause") }
            }
            DangerButton("Delete", enabled, onDelete)
        }
    }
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
    var fields by rememberForm {
        val payer = schedule?.fromUser ?: group.me?.userId.orEmpty()
        ScheduleFields(
            from = payer,
            to = schedule?.toUser ?: group.members.first { it.userId != payer }.userId,
            amount = schedule?.let { Money.input(it.baseAmountMinor, exponent) }.orEmpty(),
            frequency = schedule?.frequency ?: Frequency.Monthly,
            start = schedule?.startDate ?: LocalDate.now().toString(),
            end = schedule?.endDate,
            note = schedule?.note.orEmpty(),
        )
    }
    val minor = Money.parse(fields.amount, exponent)
    val note = fields.note.trim()
    val end = fields.end
    val problem = when {
        fields.from == fields.to -> "Payer and recipient must be different people."
        end != null && end < fields.start -> "End date must be on or after the start date."
        note.length > MAX_NOTE_LENGTH -> "Note must be $MAX_NOTE_LENGTH characters or fewer."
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
        if (schedule == null) "New schedule" else "Edit schedule",
        "Save",
        values = fields,
        canSubmit = minor != null && problem == null,
        onSubmit = ::save,
        onClose = onClose,
    ) {
        val people = group.members.map { it.userId to it.name }
        // In a group of two, choosing one person for both sides swaps them.
        val isPair = people.size == 2
        FormLabel("From")
        Choice(people, fields.from) {
            fields = fields.copy(from = it, to = if (isPair && it == fields.to) fields.from else fields.to)
        }
        FormLabel("To")
        Choice(people, fields.to) {
            fields = fields.copy(to = it, from = if (isPair && it == fields.from) fields.to else fields.from)
        }
        AmountField(
            "Fixed amount (${group.baseCurrency})",
            fields.amount,
            exponent,
            isError = fields.amount.isNotEmpty() && minor == null,
        ) { fields = fields.copy(amount = it) }
        FormLabel("Frequency")
        Choice(Frequency.entries.map { it to it.label }, fields.frequency) { fields = fields.copy(frequency = it) }
        DateRow("Start date", fields.start) { fields = fields.copy(start = it) }
        CheckRow("End date", end != null) { fields = fields.copy(end = if (it) fields.start else null) }
        if (end != null) DateRow("Ends", end) { fields = fields.copy(end = it) }
        OutlinedTextField(
            fields.note,
            { fields = fields.copy(note = it) },
            Modifier.fillMaxWidth(),
            label = { Text("Note (optional)") },
            singleLine = true,
        )
        if (problem != null) {
            Problem(problem)
        } else if (minor != null) {
            Hint(
                "Records ${Money.format(minor, group.baseCurrency)} from ${group.nameOf(fields.from)} to " +
                    "${group.nameOf(fields.to)} ${fields.frequency.cadence.lowercase()} starting " +
                    "${LedgerDate.of(fields.start).short}, regardless of current balance.",
            )
        }
    }
}
