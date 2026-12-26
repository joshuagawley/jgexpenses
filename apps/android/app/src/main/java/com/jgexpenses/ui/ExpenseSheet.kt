package com.jgexpenses.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.jgexpenses.design.generated.DesignTokens
import com.jgexpenses.model.AppModel
import com.jgexpenses.model.BankTransaction
import com.jgexpenses.model.DayRate
import com.jgexpenses.model.ExpenseFields
import com.jgexpenses.model.ExpenseForm
import com.jgexpenses.model.Group
import com.jgexpenses.model.LedgerEntry
import com.jgexpenses.model.Money
import com.jgexpenses.model.SplitMode

/** Adds an expense, edits [entry], or splits [bank]. */
@Composable
fun ExpenseSheet(
    model: AppModel,
    group: Group,
    entry: LedgerEntry? = null,
    bank: BankTransaction? = null,
    onClose: () -> Unit,
) {
    var fields by rememberForm { ExpenseFields.of(group, entry, bank) }
    var dayRate by remember { mutableStateOf<DayRate?>(null) }
    val form = remember(group, entry, bank, fields, dayRate) {
        ExpenseForm(group, entry, bank, fields, dayRate)
    }
    LaunchedEffect(form.rateQuery) {
        form.rateQuery?.let { query -> model.dayRate(query)?.let { dayRate = it } }
    }

    val title = when {
        entry != null -> "Edit expense"
        bank != null -> "Split transaction"
        else -> "Add expense"
    }
    val operation = form.operation
    FormSheet(
        title,
        "Save",
        values = fields,
        canSubmit = operation != null,
        onSubmit = { operation != null && model.change(operation) },
        onClose = onClose,
    ) {
        OutlinedTextField(
            fields.title,
            { fields = fields.copy(title = it) },
            Modifier.fillMaxWidth(),
            label = { Text("Description") },
            keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences),
            singleLine = true,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(DesignTokens.spacingSm)) {
            val isInvalid = fields.amount.isNotEmpty() && form.amountMinor == null
            AmountField(
                "Amount",
                fields.amount,
                form.exponent,
                Modifier.weight(1f),
                note = form.conversionNote,
                isError = isInvalid,
            ) { fields = fields.copy(amount = it) }
            Dropdown("Currency", form.currencies.map { it to it }, fields.currency, Modifier.width(120.dp)) {
                fields = fields.copy(currency = it)
            }
        }
        DateRow("Date", fields.day) { fields = fields.copy(day = it) }
        FormLabel("Paid by")
        Choice(form.people.map { it.id to it.name }, fields.paidBy) { fields = fields.copy(paidBy = it) }
        FormLabel("Split")
        Choice(SplitMode.entries.map { it to it.label }, fields.mode) { fields = fields.copy(mode = it) }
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
                    "${person.name} (shares)", fields.shares[id].orEmpty(), exponent = 0, note = share,
                ) { fields = fields.copy(shares = fields.shares + (id to it)) }
                SplitMode.Percent -> AmountField(
                    "${person.name} (%)", fields.percents[id].orEmpty(), exponent = 2, note = share,
                ) { fields = fields.copy(percents = fields.percents + (id to it)) }
            }
        }
        form.split.problem?.let { Problem(it) }
    }
}
