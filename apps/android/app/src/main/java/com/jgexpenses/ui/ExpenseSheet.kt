package com.jgexpenses.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberBottomSheetState
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.jgexpenses.design.generated.DesignTokens
import com.jgexpenses.model.AppModel
import com.jgexpenses.model.EqualSplit
import com.jgexpenses.model.Group
import com.jgexpenses.model.LedgerDate
import com.jgexpenses.model.Money
import com.jgexpenses.model.Operation
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AddExpenseSheet(model: AppModel, group: Group, onClose: () -> Unit) {
    var title by rememberSaveable { mutableStateOf("") }
    var amount by rememberSaveable { mutableStateOf("") }
    var day by rememberSaveable { mutableStateOf(LocalDate.now().toString()) }
    var paidBy by rememberSaveable { mutableStateOf(group.me?.userId.orEmpty()) }
    var excluded by rememberSaveable { mutableStateOf(emptyList<String>()) }
    var picksDate by remember { mutableStateOf(false) }
    var isSaving by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    val exponent = remember(group.baseCurrency) { Money.exponent(group.baseCurrency) }
    val amountMinor = Money.parse(amount, exponent)
    val participants = group.members.map { it.userId } - excluded.toSet()

    fun save() {
        val expense = Operation.RecordExpense(
            groupId = group.groupId,
            paidBy = paidBy,
            description = title.trim(),
            amountMinor = amountMinor ?: return,
            currency = group.baseCurrency,
            occurredOn = day,
            split = EqualSplit(participants),
        )
        isSaving = true
        scope.launch {
            if (model.change(expense)) onClose()
            isSaving = false
        }
    }

    // Without a half-open stop, so the whole form shows at once.
    val sheet = rememberBottomSheetState(SheetValue.Hidden, setOf(SheetValue.Hidden, SheetValue.Expanded))
    ModalBottomSheet(onClose, sheetState = sheet) {
        Column(
            Modifier.verticalScroll(rememberScrollState()).padding(horizontal = DesignTokens.spacingMd),
            verticalArrangement = Arrangement.spacedBy(DesignTokens.spacingSm),
        ) {
            Text("Add expense", style = MaterialTheme.typography.titleLarge)
            OutlinedTextField(
                title,
                { title = it },
                Modifier.fillMaxWidth(),
                label = { Text("Description") },
                keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences),
                singleLine = true,
            )
            val invalid = amount.isNotEmpty() && amountMinor == null
            OutlinedTextField(
                amount,
                { amount = it },
                Modifier.fillMaxWidth(),
                label = { Text("Amount (${group.baseCurrency})") },
                textStyle = MaterialTheme.typography.bodyLarge.tabular,
                isError = invalid,
                supportingText = if (invalid) {
                    { Text("Enter a positive amount (e.g. ${if (exponent == 0) "1640" else "16.40"}).") }
                } else {
                    null
                },
                keyboardOptions = KeyboardOptions(
                    keyboardType = if (exponent == 0) KeyboardType.Number else KeyboardType.Decimal,
                ),
                singleLine = true,
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Date", Modifier.weight(1f))
                val date = LedgerDate.of(day)
                TextButton({ picksDate = true }) { Text("${date.day} ${date.monthYear}") }
            }
            Text("Paid by", style = MaterialTheme.typography.titleSmall)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(DesignTokens.spacingSm)) {
                group.members.forEach {
                    FilterChip(it.userId == paidBy, { paidBy = it.userId }, { Text(it.name) })
                }
            }
            Text("Split equally between", style = MaterialTheme.typography.titleSmall)
            group.members.forEach { member ->
                val isIn = member.userId !in excluded
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(isIn, role = Role.Checkbox) {
                        excluded = if (it) excluded - member.userId else excluded + member.userId
                    },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(member.name, Modifier.weight(1f))
                    Checkbox(isIn, onCheckedChange = null)
                }
            }
            Button(
                ::save,
                Modifier.fillMaxWidth().padding(vertical = DesignTokens.spacingMd),
                enabled = !isSaving && title.isNotBlank() && amountMinor != null && participants.isNotEmpty(),
            ) { Text("Save") }
        }
    }

    if (picksDate) {
        // The picker works in UTC midnights, whatever the device's time zone.
        val picker = rememberDatePickerState(
            LocalDate.parse(day).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
        )
        DatePickerDialog(
            onDismissRequest = { picksDate = false },
            confirmButton = {
                TextButton({
                    picker.selectedDateMillis?.let {
                        day = Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate().toString()
                    }
                    picksDate = false
                }) { Text("OK") }
            },
            dismissButton = { TextButton({ picksDate = false }) { Text("Cancel") } },
        ) { DatePicker(picker) }
    }
}
