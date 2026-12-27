package com.jgexpenses.model

import androidx.annotation.StringRes
import com.jgexpenses.R
import java.util.UUID
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNamingStrategy
import uniffi.jgexpenses_core_uniffi.MobileCoreException
import uniffi.jgexpenses_core_uniffi.previewReceiptSplitJson

/** The line items of a receipt and who had each, as the user is editing them. */
@Serializable
data class ReceiptForm(
    val items: List<ReceiptItem>,
    val tax: String,
    val tip: String,
    val discount: String,
) {
    /** The [split] the form makes, or the [problem] that stops it. */
    data class Result(val split: Applied? = null, val problem: Message? = null)

    data class Applied(
        /** In the expense's currency. */
        val totalMinor: Long,
        /** In the group's currency, by person. */
        val shares: Map<String, Long>,
        val operation: Operation.ApplyReceiptSplit,
    )

    /** The form with an item that everyone had, or null if its name or price is not valid. */
    fun adding(name: String, price: String, entry: LedgerEntry, members: List<Member>): ReceiptForm? {
        val minor = Money.parseOrZero(price, Money.exponent(entry.currency))
        if (name.isBlank() || price.isBlank() || minor == null) return null
        return copy(items = items + ReceiptItem(name.trim(), minor, members.map { it.userId }))
    }

    /** The new total and shares, or what is stopping them. */
    fun result(entry: LedgerEntry): Result {
        fun problem(@StringRes id: Int, vararg args: Any) = Result(problem = message(id, *args))
        val exponent = Money.exponent(entry.currency)
        val (taxMinor, tipMinor, discountMinor) = listOf(tax, tip, discount).map {
            Money.parseOrZero(it, exponent) ?: return problem(R.string.receipt_extras_invalid)
        }
        if (items.isEmpty()) return problem(R.string.receipt_no_items)
        items.find { it.assignedTo.isEmpty() }?.let { return problem(R.string.receipt_unassigned, it.name) }
        val operation = Operation.ApplyReceiptSplit(
            groupId = entry.groupId,
            expenseId = entry.id,
            receiptId = entry.receipt?.receiptId ?: UUID.randomUUID().toString(),
            merchant = entry.receipt?.merchant,
            items = items,
            taxMinor = taxMinor,
            tipMinor = tipMinor,
            discountMinor = discountMinor,
        )
        val shares = preview(operation, entry.payerId) ?: return problem(R.string.receipt_discount_too_large)
        val total = shares.values.sum()
        val inBase = baseShares(entry, total, shares)
            ?: return problem(R.string.receipt_no_rate, entry.currency, entry.baseCurrency)
        return Result(Applied(total, inBase, operation))
    }

    companion object {
        fun of(entry: LedgerEntry): ReceiptForm {
            val exponent = Money.exponent(entry.currency)
            fun text(minor: Long?) = if (minor == null || minor <= 0) "" else Money.input(minor, exponent)
            return ReceiptForm(
                items = entry.receipt?.items.orEmpty(),
                tax = text(entry.receipt?.taxMinor),
                tip = text(entry.receipt?.tipMinor),
                discount = text(entry.receipt?.discountMinor),
            )
        }

        private fun baseShares(entry: LedgerEntry, total: Long, shares: Map<String, Long>): Map<String, Long>? {
            if (entry.currency == entry.baseCurrency) return shares
            val base = if (total == entry.amountMinor) {
                entry.baseAmountMinor
            } else {
                entry.fxRateValue?.let { convert(total, entry.currency, entry.baseCurrency, it) }
            }
            val weights = shares.toSortedMap().map { (id, minor) -> Weight(id, minor) }
            return base?.let { divide(it, weights, entry.payerId) }
        }

        private fun preview(split: Operation.ApplyReceiptSplit, paidBy: String): Map<String, Long>? = try {
            val input = PreviewInput(split.items, split.taxMinor, split.tipMinor, split.discountMinor, paidBy)
            readShares(previewReceiptSplitJson(LedgerJson.encodeToString(input)))
        } catch (_: MobileCoreException) {
            null
        }
    }
}

/** Writes what the core's ledger types read, which keep Rust's names in JSON. */
@OptIn(ExperimentalSerializationApi::class)
private val LedgerJson = Json { namingStrategy = JsonNamingStrategy.SnakeCase }

@Serializable
private data class PreviewInput(
    val items: List<ReceiptItem>,
    val taxMinor: Long,
    val tipMinor: Long,
    val discountMinor: Long,
    val paidBy: String,
)
