package com.jgexpenses.model

import kotlinx.serialization.Serializable
import uniffi.jgexpenses_core_uniffi.filterLedger

/** Conditions on the ledger entries shown, in the shape the core reads. */
@Serializable
data class LedgerFilter(
    val text: String = "",
    val memberId: String? = null,
    /** First and last day to include, as `YYYY-MM-DD`. */
    val from: String? = null,
    val to: String? = null,
    val kind: EntryKind? = null,
    val currency: String? = null,
) {
    /** How many conditions are set besides the search text. */
    val conditionCount get() = listOfNotNull(memberId, from, to, kind, currency).size

    val isActive get() = text.isNotBlank() || conditionCount > 0

    /** The entries that match. The core decides, so every client finds the same ones. */
    fun matches(entries: List<LedgerEntry>): List<LedgerEntry> {
        if (!isActive) return entries
        val ids = filterLedger(CoreJson.encodeToString(entries), CoreJson.encodeToString(this)).toSet()
        return entries.filter { it.id in ids }
    }
}

/** Everyone in the groups, once each, with you first. */
val List<Group>.people: List<Member>
    get() = flatMap { it.members }.distinctBy { it.userId }.sortedWith(compareBy({ !it.isMe }, { it.name }))

val List<LedgerEntry>.currencies: List<String> get() = map { it.currency }.distinct().sorted()
