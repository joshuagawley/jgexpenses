package com.jgexpenses.model

import kotlinx.serialization.EncodeDefault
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

    /** [occurredOn] is `YYYY-MM-DD` in the user's time zone. */
    @Serializable @SerialName("recordExpense")
    data class RecordExpense(
        val groupId: String,
        val paidBy: String,
        val description: String,
        val amountMinor: Long,
        val currency: String,
        val occurredOn: String,
        val split: EqualSplit,
    ) : Operation

    @Serializable @SerialName("deleteExpense")
    data class DeleteExpense(val groupId: String, val expenseId: String) : Operation

    @Serializable @SerialName("deleteSettlement")
    data class DeleteSettlement(val groupId: String, val settlementId: String) : Operation

    companion object {
        fun delete(entry: LedgerEntry): Operation = when (entry.kind) {
            EntryKind.Expense -> DeleteExpense(entry.groupId, entry.id)
            EntryKind.Settlement -> DeleteSettlement(entry.groupId, entry.id)
        }
    }
}

@OptIn(ExperimentalSerializationApi::class)
@Serializable
data class EqualSplit(
    val participants: List<String>,
    @EncodeDefault val mode: String = "equal",
)
