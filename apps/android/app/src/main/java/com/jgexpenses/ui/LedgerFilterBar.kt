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
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import com.jgexpenses.R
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
            label = { Text(stringResource(R.string.filter_search)) },
            placeholder = { Text(stringResource(R.string.filter_search_hint)) },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            singleLine = true,
        )
        val count = filter.conditionCount
        OutlinedButton(onChoose) {
            Text(
                if (count > 0) {
                    stringResource(R.string.filter_title_count, count)
                } else {
                    stringResource(R.string.filter_title)
                },
            )
        }
    }
    if (filter.isActive) {
        Column {
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Hint(stringResource(R.string.filter_showing, shownCount, totalCount))
                TextButton({ onChange(LedgerFilter()) }) { Text(stringResource(R.string.filter_clear)) }
            }
            Hint(stringResource(R.string.filter_balances_full_ledger))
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
) = FullSheet(stringResource(R.string.filter_title), onClose) {
    Column(
        Modifier.padding(horizontal = DesignTokens.spacingMd),
        verticalArrangement = Arrangement.spacedBy(DesignTokens.spacingSm),
    ) {
        Dropdown(
            stringResource(R.string.filter_member),
            listOf(null to stringResource(R.string.filter_all_members)) + groups.people.map { it.userId to it.name },
            filter.memberId,
        ) { onChange(filter.copy(memberId = it)) }
        FormLabel(stringResource(R.string.filter_type))
        Choice(
            listOf(
                null to stringResource(R.string.filter_all_types),
                EntryKind.Expense to stringResource(R.string.filter_expenses),
                EntryKind.Settlement to stringResource(R.string.filter_settlements),
            ),
            filter.kind,
        ) { onChange(filter.copy(kind = it)) }
        Dropdown(
            stringResource(R.string.expense_currency),
            listOf(null to stringResource(R.string.filter_all_currencies)) + entries.currencies.map { it to it },
            filter.currency,
        ) { onChange(filter.copy(currency = it)) }
        OptionalDay(stringResource(R.string.filter_from), stringResource(R.string.filter_from_date), filter.from) {
            onChange(filter.copy(from = it))
        }
        OptionalDay(stringResource(R.string.filter_to), stringResource(R.string.filter_to_date), filter.to) {
            onChange(filter.copy(to = it))
        }
        if (filter.isActive) TextButton({ onChange(LedgerFilter()) }) { Text(stringResource(R.string.filter_clear)) }
    }
}

@Composable
private fun OptionalDay(label: String, dateLabel: String, day: String?, onChange: (String?) -> Unit) {
    CheckRow(label, day != null) { onChange(if (it) LocalDate.now().toString() else null) }
    if (day != null) DateRow(dateLabel, day, onChange)
}
