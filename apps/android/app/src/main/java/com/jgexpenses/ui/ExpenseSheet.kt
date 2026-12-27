package com.jgexpenses.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSerializable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.jgexpenses.R
import com.jgexpenses.design.generated.DesignTokens
import com.jgexpenses.model.AppModel
import com.jgexpenses.model.BankTransaction
import com.jgexpenses.model.DayRate
import com.jgexpenses.model.ExpenseFields
import com.jgexpenses.model.ExpenseForm
import com.jgexpenses.model.Frequency
import com.jgexpenses.model.Group
import com.jgexpenses.model.LedgerEntry
import com.jgexpenses.model.Money
import com.jgexpenses.model.RecurringExpense
import com.jgexpenses.model.RecurringSaved
import com.jgexpenses.model.SplitMode
import com.jgexpenses.model.announcement
import com.jgexpenses.model.hint

/**
 * Adds an expense, edits [entry], or splits [bank]. With [alwaysRepeats] it sets up a repeating
 * expense, or changes [recurring].
 */
@Composable
fun ExpenseSheet(
    model: AppModel,
    group: Group,
    entry: LedgerEntry? = null,
    bank: BankTransaction? = null,
    recurring: RecurringExpense? = null,
    alwaysRepeats: Boolean = false,
    onSaveRecurring: (RecurringExpense) -> Unit = {},
    onClose: () -> Unit,
) {
    val state by model.state.collectAsStateWithLifecycle()
    var fields by rememberSerializable {
        val initial = if (recurring != null) {
            ExpenseFields.of(group, recurring)
        } else {
            ExpenseFields.of(group, entry, bank).copy(repeats = Frequency.Monthly.takeIf { alwaysRepeats })
        }
        mutableStateOf(initial)
    }
    var dayRate by remember { mutableStateOf<DayRate?>(null) }
    val form = remember(group, entry, bank, recurring, fields, dayRate) {
        ExpenseForm(group, entry, bank, fields, dayRate, recurring)
    }
    LaunchedEffect(form.rateQuery) {
        form.rateQuery?.let { query -> model.dayRate(query)?.let { dayRate = it } }
    }

    val title = when {
        recurring != null -> stringResource(R.string.recurring_edit_title)
        alwaysRepeats -> stringResource(R.string.recurring_add_title)
        entry != null -> stringResource(R.string.expense_edit_title)
        bank != null -> stringResource(R.string.expense_split_title)
        else -> stringResource(R.string.expense_add_title)
    }
    val operation = form.operation
    val repeats = fields.repeats
    val resources = LocalResources.current

    suspend fun save(): Boolean {
        if (operation == null) return false
        if (repeats == null) return model.change(operation)
        val saved = model.update<RecurringSaved>(operation) ?: return false
        onSaveRecurring(saved.recurringExpense)
        model.announce(saved::announcement)
        return true
    }

    FormSheet(
        title,
        stringResource(R.string.action_save),
        values = fields,
        canSubmit = operation != null && (repeats == null || !state.isOffline),
        onSubmit = ::save,
        onClose = onClose,
    ) {
        OutlinedTextField(
            fields.title,
            { fields = fields.copy(title = it) },
            Modifier.fillMaxWidth(),
            label = { Text(stringResource(R.string.expense_description)) },
            keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences),
            singleLine = true,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(DesignTokens.spacingSm)) {
            val isInvalid = fields.amount.isNotEmpty() && form.amountMinor == null
            AmountField(
                stringResource(R.string.expense_amount),
                fields.amount,
                form.exponent,
                Modifier.weight(1f),
                note = form.conversionNote?.invoke(resources),
                isError = isInvalid,
            ) { fields = fields.copy(amount = it) }
            Dropdown(
                stringResource(R.string.expense_currency),
                form.currencies.map { it to it },
                fields.currency,
                Modifier.width(120.dp),
            ) {
                fields = fields.copy(currency = it)
            }
        }
        val dayLabel = stringResource(if (repeats == null) R.string.expense_date else R.string.expense_start_date)
        DateRow(dayLabel, fields.day) {
            fields = fields.copy(day = it)
        }
        FormLabel(stringResource(R.string.entry_paid_by))
        Choice(form.people.map { it.id to it.name }, fields.paidBy) { fields = fields.copy(paidBy = it) }
        // Only a new expense can be made to repeat.
        if (entry == null && bank == null) {
            val endProblem = form.endProblem?.invoke(resources)
            RepeatFields(fields, endProblem, alwaysRepeats, recurring != null, state.isOffline) {
                fields = it
            }
        }
        FormLabel(stringResource(R.string.split_title))
        Choice(SplitMode.entries.map { it to stringResource(it.label) }, fields.mode) {
            fields = fields.copy(mode = it)
        }
        form.people.forEach { person ->
            val id = person.id
            val share = form.split.amounts[id]?.let { Money.format(it, group.baseCurrency) }
            when (fields.mode) {
                SplitMode.Equal -> CheckRow(person.name, fields.includes(id), share) {
                    val before = fields.included ?: form.people.map { it.id }.toSet()
                    fields = fields.copy(included = if (it) before + id else before - id)
                }
                SplitMode.Exact -> AmountField(
                    "${person.name} (${group.baseCurrency})", fields.exact[id].orEmpty(), form.baseExponent,
                ) { fields = fields.copy(exact = fields.exact + (id to it)) }
                SplitMode.Shares -> AmountField(
                    stringResource(R.string.split_shares_of, person.name),
                    fields.shares[id].orEmpty(),
                    exponent = 0,
                    note = share,
                ) { fields = fields.copy(shares = fields.shares + (id to it)) }
                SplitMode.Percent -> AmountField(
                    "${person.name} (%)", fields.percents[id].orEmpty(), exponent = 2, note = share,
                ) { fields = fields.copy(percents = fields.percents + (id to it)) }
            }
        }
        form.split.problem?.let { Problem(it(resources)) }
    }
}

/** How often the expense repeats, and until when. */
@Composable
private fun RepeatFields(
    fields: ExpenseFields,
    endProblem: String?,
    alwaysRepeats: Boolean,
    isEditing: Boolean,
    isOffline: Boolean,
    onChange: (ExpenseFields) -> Unit,
) {
    FormLabel(stringResource(R.string.recurring_repeat))
    val never = stringResource(R.string.recurring_never)
    val frequencies = Frequency.entries.map { it to stringResource(it.label) }
    Choice(if (alwaysRepeats) frequencies else listOf(null to never) + frequencies, fields.repeats) {
        onChange(fields.copy(repeats = it))
    }
    val repeats = fields.repeats ?: return
    val end = fields.end
    CheckRow(stringResource(R.string.recurring_end_date), end != null) {
        onChange(fields.copy(end = if (it) fields.day else null))
    }
    if (end != null) DateRow(stringResource(R.string.recurring_ends), end) { onChange(fields.copy(end = it)) }
    if (endProblem != null) return Problem(endProblem)

    Hint(repeats.hint(LocalResources.current, fields.day))
    if (isEditing) Hint(stringResource(R.string.recurring_edit_note))
    if (isOffline) {
        Text(
            stringResource(if (alwaysRepeats) R.string.recurring_offline else R.string.recurring_offline_or_never),
            color = LocalLedgerColors.current.pending,
            style = MaterialTheme.typography.bodySmall,
        )
    }
}
