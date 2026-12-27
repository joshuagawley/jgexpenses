package com.jgexpenses.ui

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSerializable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import com.jgexpenses.R
import com.jgexpenses.model.AppModel
import com.jgexpenses.model.Group
import com.jgexpenses.model.Impact
import com.jgexpenses.model.LedgerEntry
import com.jgexpenses.model.Money
import com.jgexpenses.model.Operation
import com.jgexpenses.model.debts
import com.jgexpenses.model.payment
import com.jgexpenses.model.unsyncedWarning

/** Records payments for your debts in a group, starting from the full amounts. */
@Composable
fun SettleUpSheet(model: AppModel, group: Group, withUserId: String? = null, onClose: () -> Unit) {
    val exponent = Money.exponent(group.baseCurrency)
    val lines = group.debts(withUserId)
    var amounts by rememberSerializable {
        mutableStateOf(lines.associate { it.otherUserId to Money.input(it.amountMinor, exponent) })
    }
    val minors = lines.map { Money.parseOrZero(amounts[it.otherUserId].orEmpty(), exponent) }
    // Lines left empty or at zero are skipped.
    val payments = lines.zip(minors).mapNotNull { (line, minor) ->
        minor?.takeIf { it > 0 }?.let { group.payment(line, it) }
    }

    FormSheet(
        stringResource(R.string.settle_title),
        stringResource(if (lines.size == 1) R.string.action_record else R.string.action_record_all),
        values = amounts,
        canSubmit = null !in minors && payments.isNotEmpty(),
        onSubmit = { model.change(Operation.RecordSettlement(group.groupId, payments)) },
        onClose = onClose,
    ) {
        group.unsyncedWarning(LocalResources.current)?.let { Text(it, color = LocalLedgerColors.current.pending) }
        lines.zip(minors).forEach { (line, minor) ->
            val label = if (line.direction == Impact.Debt) R.string.settle_you_pay else R.string.settle_pays_you
            AmountField(
                stringResource(label, line.otherName, group.baseCurrency),
                amounts[line.otherUserId].orEmpty(),
                exponent,
                isError = minor == null,
            ) { amounts = amounts + (line.otherUserId to it) }
        }
    }
}

@Composable
fun EditPaymentSheet(model: AppModel, entry: LedgerEntry, onClose: () -> Unit) {
    val exponent = Money.exponent(entry.currency)
    var amount by rememberSaveable { mutableStateOf(Money.input(entry.amountMinor, exponent)) }
    val minor = Money.parse(amount, exponent)
    FormSheet(
        stringResource(R.string.settle_edit),
        stringResource(R.string.action_save),
        values = amount,
        canSubmit = minor != null,
        onSubmit = {
            minor == entry.amountMinor ||
                minor != null && model.change(Operation.UpdateSettlement(entry.groupId, entry.id, minor))
        },
        onClose = onClose,
    ) {
        AmountField("${entry.title} (${entry.currency})", amount, exponent, isError = minor == null) { amount = it }
    }
}
