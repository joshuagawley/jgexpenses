package com.jgexpenses.model

import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonClassDiscriminator

/** A request to the core; see `core/app-core/src/operation.rs`. */
@OptIn(ExperimentalSerializationApi::class)
@Serializable
@JsonClassDiscriminator("op")
sealed interface Operation {
    @Serializable @SerialName("loadWorkspace")
    data object LoadWorkspace : Operation

    @Serializable @SerialName("syncAllGroups")
    data object SyncAllGroups : Operation

    @Serializable @SerialName("signOut")
    data object SignOut : Operation

    @Serializable @SerialName("dismissFailedSync")
    data class DismissFailedSync(val groupId: String, val eventId: String) : Operation

    @Serializable @SerialName("switchDevUser")
    data class SwitchDevUser(val userId: String) : Operation

    @Serializable @SerialName("sendEmailOtp")
    data class SendEmailOtp(val email: String) : Operation

    @Serializable @SerialName("verifyEmailOtp")
    data class VerifyEmailOtp(val email: String, val otp: String) : Operation

    @Serializable @SerialName("updateDisplayName")
    data class UpdateDisplayName(val displayName: String) : Operation

    @Serializable @SerialName("refreshWorkspace")
    data object RefreshWorkspace : Operation

    @Serializable @SerialName("exportAccountData")
    data object ExportAccountData : Operation

    @Serializable @SerialName("deleteAccount")
    data object DeleteAccount : Operation

    /** [occurredOn] is `YYYY-MM-DD` in the user's time zone, and [bankId] the inbox row this splits. */
    @Serializable @SerialName("recordExpense")
    data class RecordExpense(
        val groupId: String,
        val bankId: String? = null,
        val paidBy: String,
        val description: String,
        val amountMinor: Long,
        val currency: String,
        val occurredOn: String,
        val dayRate: DayRate? = null,
        val split: SplitSpec,
    ) : Operation

    @Serializable @SerialName("updateExpense")
    data class UpdateExpense(
        val groupId: String,
        val expenseId: String,
        val paidBy: String,
        val description: String,
        val amountMinor: Long,
        val currency: String,
        val occurredOn: String,
        val dayRate: DayRate? = null,
        val split: SplitSpec,
    ) : Operation

    @Serializable @SerialName("deleteExpense")
    data class DeleteExpense(val groupId: String, val expenseId: String) : Operation

    @Serializable @SerialName("recordSettlement")
    data class RecordSettlement(val groupId: String, val payments: List<Payment>) : Operation

    @Serializable @SerialName("updateSettlement")
    data class UpdateSettlement(
        val groupId: String,
        val settlementId: String,
        val amountMinor: Long,
    ) : Operation

    @Serializable @SerialName("deleteSettlement")
    data class DeleteSettlement(val groupId: String, val settlementId: String) : Operation

    @Serializable @SerialName("loadDayRate")
    data class LoadDayRate(val from: String, val to: String, val date: String) : Operation

    @Serializable @SerialName("uploadReceipt")
    data class UploadReceipt(
        val groupId: String,
        val expenseId: String,
        val fileName: String,
        val mimeType: String,
        val dataBase64: String,
    ) : Operation

    @Serializable @SerialName("reparseReceipt")
    data class ReparseReceipt(val groupId: String, val receiptId: String) : Operation

    @Serializable @SerialName("loadReceiptImage")
    data class LoadReceiptImage(val groupId: String, val receiptId: String) : Operation

    @Serializable @SerialName("applyReceiptSplit")
    data class ApplyReceiptSplit(
        val groupId: String,
        val expenseId: String,
        val receiptId: String,
        val merchant: String? = null,
        val items: List<ReceiptItem>,
        val taxMinor: Long,
        val tipMinor: Long,
        val discountMinor: Long,
    ) : Operation

    @Serializable @SerialName("dismissBankTransaction")
    data class DismissBankTransaction(val bankId: String) : Operation

    @Serializable @SerialName("restoreBankTransaction")
    data class RestoreBankTransaction(val bankId: String) : Operation

    @Serializable @SerialName("importBankStatement")
    data class ImportBankStatement(val fileName: String, val content: String) : Operation

    @Serializable @SerialName("previewSplitwise")
    data class PreviewSplitwise(val groupId: String, val csv: String) : Operation

    @Serializable @SerialName("importSplitwise")
    data class ImportSplitwise(val groupId: String, val csv: String, val memberIds: List<String>) : Operation

    @Serializable @SerialName("createGroup")
    data class CreateGroup(val name: String, val baseCurrency: String) : Operation

    @Serializable @SerialName("renameGroup")
    data class RenameGroup(val groupId: String, val name: String) : Operation

    @Serializable @SerialName("deleteGroup")
    data class DeleteGroup(val groupId: String) : Operation

    @Serializable @SerialName("removeMember")
    data class RemoveMember(val groupId: String, val userId: String) : Operation

    @Serializable @SerialName("listInvites")
    data class ListInvites(val groupId: String) : Operation

    @Serializable @SerialName("createInvite")
    data class CreateInvite(val groupId: String) : Operation

    @Serializable @SerialName("revokeInvite")
    data class RevokeInvite(val groupId: String, val code: String) : Operation

    @Serializable @SerialName("addMemberByEmail")
    data class AddMemberByEmail(val groupId: String, val email: String) : Operation

    @Serializable @SerialName("joinByInvite")
    data class JoinByInvite(val code: String) : Operation

    @Serializable @SerialName("listScheduledSettlements")
    data class ListScheduledSettlements(val groupId: String) : Operation

    @Serializable @SerialName("createScheduledSettlement")
    data class CreateScheduledSettlement(
        val groupId: String,
        val fromUser: String,
        val toUser: String,
        val baseAmountMinor: Long,
        val note: String,
        val frequency: Frequency,
        val startDate: String,
        val endDate: String? = null,
    ) : Operation

    /** Fields left out stay as they are, so removing the end date takes [clearEndDate]. */
    @Serializable @SerialName("updateScheduledSettlement")
    data class UpdateScheduledSettlement(
        val groupId: String,
        val scheduleId: String,
        val fromUser: String? = null,
        val toUser: String? = null,
        val baseAmountMinor: Long? = null,
        val note: String? = null,
        val frequency: Frequency? = null,
        val startDate: String? = null,
        val endDate: String? = null,
        val clearEndDate: Boolean? = null,
        val status: ScheduleStatus? = null,
    ) : Operation

    @Serializable @SerialName("deleteScheduledSettlement")
    data class DeleteScheduledSettlement(val groupId: String, val scheduleId: String) : Operation

    @Serializable @SerialName("listRecurringExpenses")
    data class ListRecurringExpenses(val groupId: String) : Operation

    @Serializable @SerialName("createRecurringExpense")
    data class CreateRecurringExpense(
        val groupId: String,
        val paidBy: String,
        val description: String,
        val amountMinor: Long,
        val currency: String,
        val split: SplitSpec,
        val frequency: Frequency,
        val startDate: String,
        val endDate: String? = null,
    ) : Operation

    /** Fields left out stay as they are, so removing the end date takes [clearEndDate]. */
    @Serializable @SerialName("updateRecurringExpense")
    data class UpdateRecurringExpense(
        val groupId: String,
        val recurringExpenseId: String,
        val paidBy: String? = null,
        val description: String? = null,
        val amountMinor: Long? = null,
        val currency: String? = null,
        val split: SplitSpec? = null,
        val frequency: Frequency? = null,
        val startDate: String? = null,
        val endDate: String? = null,
        val clearEndDate: Boolean? = null,
        val status: ScheduleStatus? = null,
    ) : Operation

    @Serializable @SerialName("deleteRecurringExpense")
    data class DeleteRecurringExpense(val groupId: String, val recurringExpenseId: String) : Operation

    companion object {
        fun delete(entry: LedgerEntry): Operation = when (entry.kind) {
            EntryKind.Expense -> DeleteExpense(entry.groupId, entry.id)
            EntryKind.Settlement -> DeleteSettlement(entry.groupId, entry.id)
        }
    }
}

@OptIn(ExperimentalSerializationApi::class)
@Serializable
@JsonClassDiscriminator("mode")
sealed interface SplitSpec {
    val peopleCount: Int

    @Serializable @SerialName("equal")
    data class Equal(val participants: List<String>) : SplitSpec {
        override val peopleCount get() = participants.size
    }

    @Serializable @SerialName("weighted")
    data class Weighted(val weights: List<Weight>) : SplitSpec {
        override val peopleCount get() = weights.size
    }

    @Serializable @SerialName("exact")
    data class Exact(val splits: List<ExactShare>) : SplitSpec {
        override val peopleCount get() = splits.size
    }
}

// The core's ledger types keep Rust's names in JSON.

@Serializable
data class Weight(@SerialName("user_id") val userId: String, val weight: Long)

@Serializable
data class ExactShare(
    @SerialName("user_id") val userId: String,
    @SerialName("amount_minor") val amountMinor: Long,
)

/** The official exchange rate for an expense on [date]; [rateDate] is earlier if that day has none. */
@Serializable
data class DayRate(
    val date: String,
    val from: String,
    val to: String,
    val rate: String,
    val rateDate: String,
)

@Serializable
data class Payment(val fromUserId: String, val toUserId: String, val amountMinor: Long)
