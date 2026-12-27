package com.jgexpenses.model

import android.content.res.Resources
import androidx.annotation.PluralsRes
import androidx.annotation.StringRes
import com.jgexpenses.R
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import uniffi.jgexpenses_core_uniffi.Problem

// What the core returns; see `core/app-core/src/workspace.rs`. Only fields the app shows are listed.

@Serializable
data class Workspace(
    val currentUser: UserProfile,
    val auth: AuthState,
    val groups: List<Group>,
    val bankInbox: List<BankTransaction>,
    /** Groups whose saved copy on this device could not be read. */
    val unreadableGroupIds: List<String>,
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
    /** Latest cached rates into the base currency, by currency. */
    val fxRates: Map<String, String>,
    val pendingCount: Int,
    val yourNetMinor: Long,
    /** Your balance as other members see it, without unsynced changes. */
    val yourSyncedNetMinor: Long,
    val members: List<Member>,
    val entries: List<LedgerEntry>,
    val failedItems: List<FailedItem>,
    val activeScheduledCount: Int,
    val activeRecurringCount: Int,
) {
    val me: Member? get() = members.find { it.isMe }
}

@Serializable
data class Member(
    val userId: String,
    val name: String,
    val fullName: String,
    val isMe: Boolean,
    val netMinor: Long,
    val breakdown: List<BreakdownLine>,
)

@Serializable
data class BreakdownLine(
    val otherUserId: String,
    val otherName: String,
    val direction: Impact,
    val amountMinor: Long,
)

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
    val payerId: String,
    val payerName: String,
    val payerIsMe: Boolean,
    /** Who a settlement went to. */
    val payeeId: String? = null,
    val amountMinor: Long,
    val currency: String,
    val baseCurrency: String,
    val baseAmountMinor: Long,
    /** Rate into the base currency, for entries in another one. */
    val fxRateValue: String? = null,
    val fxIsEstimate: Boolean,
    val impactType: Impact,
    val impactMinor: Long,
    val unsynced: Boolean,
    /** Offline edits by two people were merged into this entry. */
    val concurrentEditFlagged: Boolean,
    val shares: List<Share>,
    val receipt: Receipt? = null,
    val note: String? = null,
    val scheduledSettlementId: String? = null,
    /** The repeating expense that recorded this one. */
    val recurringExpenseId: String? = null,
) {
    /** E.g. "1 USD = £0.79", for entries in another currency than their group's. */
    val rateLabel: String?
        get() = fxRateValue?.let { "1 $currency = ${Money.formatRate(it, baseCurrency)}" }

    /** E.g. "Twins · You paid €10.00 (£8.55) · Est. rate". */
    fun detail(resources: Resources, showsGroup: Boolean): String = buildList {
        if (showsGroup) add(groupName)
        if (kind == EntryKind.Settlement) {
            note?.let(::add)
        } else {
            val converted =
                if (currency == baseCurrency) "" else " (${Money.format(baseAmountMinor, baseCurrency)})"
            val paid = Money.format(amountMinor, currency) + converted
            add(
                if (payerIsMe) {
                    resources.getString(R.string.entry_you_paid, paid)
                } else {
                    resources.getString(R.string.entry_person_paid, payerName, paid)
                },
            )
            if (fxIsEstimate) add(resources.getString(R.string.entry_estimated_rate))
            if (recurringExpenseId != null) add(resources.getString(R.string.entry_repeats))
        }
    }.joinToString(" · ")
}

@Serializable
data class Share(val userId: String, val name: String, val amountMinor: Long)

@Serializable
data class FailedItem(
    val eventId: String,
    val groupId: String,
    val groupName: String,
    val summary: String,
    /** Missing when a bug caused it, or when an older version saved it. */
    @Serializable(ProblemSerializer::class) val problem: Problem? = null,
) {
    fun reason(resources: Resources): String =
        problem?.text(resources) ?: resources.getString(R.string.problem_change_refused)
}

@Serializable
data class Receipt(
    val receiptId: String,
    val merchant: String? = null,
    val items: List<ReceiptItem>,
    val taxMinor: Long,
    val tipMinor: Long,
    val discountMinor: Long,
    val needsReview: Boolean,
)

@Serializable
data class ReceiptItem(val name: String, val totalMinor: Long, val assignedTo: List<String>)

@Serializable
data class BankTransaction(
    val id: String,
    val isoDate: String,
    val merchant: String,
    val bank: String,
    val amountMinor: Long,
    val currency: String,
)

@Serializable
enum class Frequency(@param:StringRes val label: Int, @param:StringRes val cadence: Int) {
    @SerialName("weekly") Weekly(R.string.frequency_weekly, R.string.cadence_weekly),
    @SerialName("fortnightly") Fortnightly(R.string.frequency_fortnightly, R.string.cadence_fortnightly),
    @SerialName("monthly") Monthly(R.string.frequency_monthly, R.string.cadence_monthly),
}

@Serializable
enum class ScheduleStatus(@param:StringRes val label: Int) {
    @SerialName("active") Active(R.string.schedule_status_active),
    @SerialName("paused") Paused(R.string.schedule_status_paused),
    @SerialName("completed") Completed(R.string.schedule_status_completed),
}

@Serializable
data class Schedule(
    val id: String,
    val groupId: String,
    val fromUser: String,
    val toUser: String,
    val baseAmountMinor: Long,
    val note: String? = null,
    override val frequency: Frequency,
    override val startDate: String,
    override val endDate: String? = null,
    override val nextRunDate: String? = null,
    override val status: ScheduleStatus,
) : Recurring

@Serializable
data class RecurringExpense(
    val id: String,
    val groupId: String,
    val description: String,
    val paidBy: String,
    val amountMinor: Long,
    val currency: String,
    val split: SplitSpec,
    override val frequency: Frequency,
    override val startDate: String,
    override val endDate: String? = null,
    override val nextRunDate: String? = null,
    override val status: ScheduleStatus,
    /** An expense is due, but its day has no exchange rate yet. */
    val waitingForRate: Boolean,
) : Recurring

@Serializable
data class Invite(val code: String, val expiresAt: String, val useCount: Int)

@Serializable
data class ReceiptImage(val contentType: String, val dataBase64: String)

/** What importing a Splitwise export would add, in the group's base currency. */
@Serializable
data class SplitwisePreview(
    val members: List<String>,
    @SerialName("net_minor") val netMinor: List<Long>,
    val expenses: Int,
    val settlements: Int,
    @SerialName("no_effect") val noEffect: Int,
    @SerialName("already_recorded") val alreadyRecorded: Int,
) {
    fun balance(resources: Resources, index: Int, currency: String): String {
        val net = netMinor.getOrElse(index) { 0 }
        if (net == 0L) return resources.getString(R.string.splitwise_settled)
        val sentence = if (net > 0) R.string.balance_is_owed_amount else R.string.balance_owes_amount
        return resources.getString(sentence, Money.format(net, currency))
    }

    fun summary(resources: Resources): List<String> = buildList {
        if (expenses + settlements == 0) {
            add(resources.getString(R.string.splitwise_nothing_new))
        } else {
            add(resources.expensesAndPayments(R.string.splitwise_adds, expenses, settlements))
        }
        fun skipped(@PluralsRes reason: Int, count: Int) {
            if (count > 0) add(resources.getQuantityString(reason, count, count))
        }
        skipped(R.plurals.splitwise_already_here, alreadyRecorded)
        skipped(R.plurals.splitwise_no_effect, noEffect)
    }
}

/** [sentence] about how many expenses and payments a Splitwise export has. */
private fun Resources.expensesAndPayments(@StringRes sentence: Int, expenses: Int, payments: Int) = getString(
    sentence,
    getQuantityString(R.plurals.count_expenses, expenses, expenses),
    getQuantityString(R.plurals.count_payments, payments, payments),
)

/** Results that carry the changed workspace. */
sealed interface WorkspaceResult {
    val workspace: Workspace
}

@Serializable
data class InGroup(override val workspace: Workspace, val groupId: String) : WorkspaceResult

@Serializable
data class MemberRemoved(override val workspace: Workspace, val removedSelf: Boolean) : WorkspaceResult

@Serializable
data class StatementImported(
    override val workspace: Workspace,
    val bankName: String,
    val importedCount: Int,
    val duplicateCount: Int,
    val skippedCount: Int,
) : WorkspaceResult {
    fun summary(resources: Resources): String = buildList {
        add(resources.getString(R.string.inbox_imported, importedCount, bankName))
        if (duplicateCount > 0) add(resources.getString(R.string.inbox_duplicates, duplicateCount))
        if (skippedCount > 0) add(resources.getString(R.string.inbox_skipped, skippedCount))
    }.joinToString(" · ")
}

@Serializable
data class SplitwiseSummary(
    val expenses: Int,
    val settlements: Int,
    @SerialName("already_recorded") val alreadyRecorded: Int,
) {
    fun announcement(resources: Resources): String {
        val imported = resources.expensesAndPayments(R.string.splitwise_imported, expenses, settlements)
        if (alreadyRecorded == 0) return imported
        return "$imported · ${resources.getString(R.string.splitwise_imported_skipped, alreadyRecorded)}"
    }
}

@Serializable
data class SplitwiseImported(
    override val workspace: Workspace,
    val summary: SplitwiseSummary,
) : WorkspaceResult

@Serializable
data class ScheduleSaved(
    override val workspace: Workspace,
    val schedule: Schedule,
    val materializedCount: Int,
) : WorkspaceResult

@Serializable
data class RecurringSaved(
    override val workspace: Workspace,
    val recurringExpense: RecurringExpense,
    val materializedCount: Int,
) : WorkspaceResult

@Serializable
data class ScheduleDeleted(override val workspace: Workspace) : WorkspaceResult
