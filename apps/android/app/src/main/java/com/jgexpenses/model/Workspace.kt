package com.jgexpenses.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

// What the core returns; see `core/app-core/src/workspace.rs`. Only fields the app shows are listed.

@Serializable
data class Workspace(
    val currentUser: UserProfile,
    val auth: AuthState,
    val groups: List<Group>,
    val totalPendingCount: Int,
    val totalFailedCount: Int,
) {
    /** Every group's entries, newest first. */
    val entries: List<LedgerEntry>
        get() = groups.flatMap { it.entries }.sortedByDescending { it.isoDate }

    /** What you owe and are owed per currency, never netted across people. */
    val totals: List<CurrencyTotals>
        get() = groups
            .flatMap { group -> group.me?.breakdown.orEmpty().map { group.baseCurrency to it } }
            .groupBy({ it.first }, { it.second })
            .map { (currency, lines) ->
                fun sum(direction: Impact) =
                    lines.filter { it.direction == direction }.sumOf { it.amountMinor }
                CurrencyTotals(currency, owedMinor = sum(Impact.Credit), oweMinor = sum(Impact.Debt))
            }
            .sortedBy { it.currency }
}

data class CurrencyTotals(val currency: String, val owedMinor: Long, val oweMinor: Long)

@Serializable
data class UserProfile(
    val userId: String,
    val displayName: String,
    val email: String,
    val needsDisplayName: Boolean? = null,
)

@Serializable
enum class AuthMode {
    @SerialName("oidc") Oidc,
    @SerialName("dev") Dev,
    @SerialName("unauthenticated") Unauthenticated,
}

@Serializable
data class AuthState(val mode: AuthMode, val devUsers: List<UserProfile>)

@Serializable
enum class Impact {
    @SerialName("credit") Credit,
    @SerialName("debt") Debt,
    @SerialName("settled") Settled;

    companion object {
        fun of(netMinor: Long) = when {
            netMinor > 0 -> Credit
            netMinor < 0 -> Debt
            else -> Settled
        }
    }
}

@Serializable
data class Group(
    val groupId: String,
    val name: String,
    val baseCurrency: String,
    val pendingCount: Int,
    val yourNetMinor: Long,
    val members: List<Member>,
    val entries: List<LedgerEntry>,
    val failedItems: List<FailedItem>,
) {
    val me: Member? get() = members.find { it.isMe }
}

@Serializable
data class Member(
    val userId: String,
    val name: String,
    val isMe: Boolean,
    val netMinor: Long,
    val breakdown: List<BreakdownLine>,
)

@Serializable
data class BreakdownLine(val otherUserId: String, val direction: Impact, val amountMinor: Long)

@Serializable
enum class EntryKind {
    @SerialName("expense") Expense,
    @SerialName("settlement") Settlement,
}

@Serializable
data class LedgerEntry(
    val id: String,
    val groupId: String,
    val groupName: String,
    val kind: EntryKind,
    val isoDate: String,
    val title: String,
    val payerName: String,
    val amountMinor: Long,
    val currency: String,
    val baseCurrency: String,
    val baseAmountMinor: Long,
    val fxIsEstimate: Boolean,
    val impactType: Impact,
    val impactMinor: Long,
    val unsynced: Boolean,
    val shares: List<Share>,
    val note: String? = null,
) {
    /** E.g. "Twins · You paid €10.00 (£8.55) · Est. rate". */
    fun detail(showsGroup: Boolean): String = buildList {
        if (showsGroup) add(groupName)
        if (kind == EntryKind.Settlement) {
            note?.let(::add)
        } else {
            val converted =
                if (currency == baseCurrency) "" else " (${Money.format(baseAmountMinor, baseCurrency)})"
            add("$payerName paid ${Money.format(amountMinor, currency)}$converted")
            if (fxIsEstimate) add("Est. rate")
        }
    }.joinToString(" · ")
}

@Serializable
data class Share(val userId: String, val name: String, val amountMinor: Long)

@Serializable
data class FailedItem(
    val eventId: String,
    val groupId: String,
    val summary: String,
    val reason: String,
)
