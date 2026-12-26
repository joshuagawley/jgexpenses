package com.jgexpenses.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import com.jgexpenses.design.generated.DesignTokens
import com.jgexpenses.model.EntryKind
import com.jgexpenses.model.Group
import com.jgexpenses.model.LedgerEntry
import com.jgexpenses.model.LedgerFilter
import com.jgexpenses.model.currencies
import com.jgexpenses.model.people
import java.time.LocalDate

/** Search and filters over a ledger. Balances never depend on them. */
@Composable
fun LedgerFilterBar(
    filter: LedgerFilter,
    shownCount: Int,
    totalCount: Int,
    onChange: (LedgerFilter) -> Unit,
    onChoose: () -> Unit,
) = Column(Modifier.padding(horizontal = DesignTokens.spacingMd, vertical = DesignTokens.spacingSm)) {
    Row(
        horizontalArrangement = Arrangement.spacedBy(DesignTokens.spacingSm),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        OutlinedTextField(
            filter.text,
            { onChange(filter.copy(text = it)) },
            Modifier.weight(1f),
            label = { Text("Search") },
            placeholder = { Text("Description or merchant") },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            singleLine = true,
        )
        val count = filter.conditionCount
        OutlinedButton(onChoose) { Text(if (count > 0) "Filters ($count)" else "Filters") }
    }
    if (filter.isActive) {
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Hint("Showing $shownCount of $totalCount")
            TextButton({ onChange(LedgerFilter()) }) { Text("Clear filters") }
        }
    }
}

@Composable
fun LedgerFilterSheet(
    filter: LedgerFilter,
    groups: List<Group>,
    entries: List<LedgerEntry>,
    onChange: (LedgerFilter) -> Unit,
    onClose: () -> Unit,
) = FullSheet("Filters", onClose) {
    Column(
        Modifier.padding(horizontal = DesignTokens.spacingMd),
        verticalArrangement = Arrangement.spacedBy(DesignTokens.spacingSm),
    ) {
        Dropdown(
            "Member",
            listOf(null to "All members") + groups.people.map { it.userId to it.name },
            filter.memberId,
        ) { onChange(filter.copy(memberId = it)) }
        FormLabel("Type")
        Choice(
            listOf(null to "All types", EntryKind.Expense to "Expenses", EntryKind.Settlement to "Settlements"),
            filter.kind,
        ) { onChange(filter.copy(kind = it)) }
        Dropdown(
            "Currency",
            listOf(null to "All currencies") + entries.currencies.map { it to it },
            filter.currency,
        ) { onChange(filter.copy(currency = it)) }
        OptionalDay("From", filter.from) { onChange(filter.copy(from = it)) }
        OptionalDay("To", filter.to) { onChange(filter.copy(to = it)) }
        if (filter.isActive) TextButton({ onChange(LedgerFilter()) }) { Text("Clear filters") }
    }
}

@Composable
private fun OptionalDay(label: String, day: String?, onChange: (String?) -> Unit) {
    CheckRow(label, day != null) { onChange(if (it) LocalDate.now().toString() else null) }
    if (day != null) DateRow("$label date", day, onChange)
}
