package com.jgexpenses.model

import java.util.UUID
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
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
    data class Result(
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

    /** The new total and shares, failing with what is stopping them. */
    fun result(entry: LedgerEntry): kotlin.Result<Result> = runCatching {
        val exponent = Money.exponent(entry.currency)
        fun extra(text: String) = requireNotNull(Money.parseOrZero(text, exponent)) {
            "Tax, tip, and discount must be zero or positive."
        }
        val operation = Operation.ApplyReceiptSplit(
            groupId = entry.groupId,
            expenseId = entry.id,
            receiptId = entry.receipt?.receiptId ?: UUID.randomUUID().toString(),
            merchant = entry.receipt?.merchant,
            items = items,
            taxMinor = extra(tax),
            tipMinor = extra(tip),
            discountMinor = extra(discount),
        )
        require(items.isNotEmpty()) { "Add at least one receipt item." }
        items.find { it.assignedTo.isEmpty() }?.let {
            throw IllegalArgumentException("Assign “${it.name}” to at least one person.")
        }
        val shares = requireNotNull(preview(operation, entry.payerId)) {
            "Discount exceeds items plus tax and tip."
        }
        val total = shares.values.sum()
        val inBase = requireNotNull(baseShares(entry, total, shares)) {
            "No exchange rate for ${entry.currency} → ${entry.baseCurrency}."
        }
        Result(total, inBase, operation)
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
            val input = PreviewInput(
                split.items.map { PreviewItem(it.name, it.totalMinor, it.assignedTo) },
                split.taxMinor,
                split.tipMinor,
                split.discountMinor,
                paidBy,
            )
            readShares(previewReceiptSplitJson(CoreJson.encodeToString(input)))
        } catch (_: MobileCoreException) {
            null
        }
    }
}

@Serializable
private data class PreviewItem(
    val name: String,
    @SerialName("total_minor") val totalMinor: Long,
    @SerialName("assigned_to") val assignedTo: List<String>,
)

@Serializable
private data class PreviewInput(
    val items: List<PreviewItem>,
    @SerialName("tax_minor") val taxMinor: Long,
    @SerialName("tip_minor") val tipMinor: Long,
    @SerialName("discount_minor") val discountMinor: Long,
    @SerialName("paid_by") val paidBy: String,
)
