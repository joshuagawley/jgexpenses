package com.jgexpenses.model

import android.content.res.Resources
import com.jgexpenses.R
import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.nullable
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import uniffi.jgexpenses_core_uniffi.Labels
import uniffi.jgexpenses_core_uniffi.Problem
import uniffi.jgexpenses_core_uniffi.problemFromJson

/** Why something failed. A new problem in the core does not build until it has a branch here. */
fun Problem.text(resources: Resources): String = when (this) {
    Problem.Unexpected -> resources.getString(R.string.problem_unexpected)
    Problem.Offline -> resources.getString(R.string.problem_offline)
    is Problem.ServerUnavailable -> resources.getString(R.string.problem_server_unavailable, status.toInt())
    is Problem.RequestFailed -> resources.getString(R.string.problem_request_failed, status.toInt())
    Problem.SessionExpired -> resources.getString(R.string.problem_session_expired)
    Problem.AccountDeleted -> resources.getString(R.string.problem_account_deleted)
    Problem.AccountChanged -> resources.getString(R.string.problem_account_changed)
    Problem.EmailSignInUnavailable -> resources.getString(R.string.problem_email_sign_in_unavailable)
    Problem.CodeNotSent -> resources.getString(R.string.problem_code_not_sent)
    Problem.InvalidCode -> resources.getString(R.string.problem_invalid_code)
    Problem.TooManyAttempts -> resources.getString(R.string.problem_too_many_attempts)
    Problem.SignInIncomplete -> resources.getString(R.string.problem_sign_in_incomplete)
    Problem.DisplayNameEmpty -> resources.getString(R.string.problem_display_name_empty)
    is Problem.DisplayNameTooLong -> resources.getString(R.string.problem_display_name_too_long, max.toInt())
    is Problem.AccountNotSettled -> resources.getString(R.string.problem_account_not_settled, group)
    Problem.GroupNotFound -> resources.getString(R.string.problem_group_not_found)
    Problem.NotAMember -> resources.getString(R.string.problem_not_a_member)
    Problem.GroupNameEmpty -> resources.getString(R.string.problem_group_name_empty)
    is Problem.GroupNameTooLong -> resources.getString(R.string.problem_group_name_too_long, max.toInt())
    Problem.GroupNotSettled -> resources.getString(R.string.problem_group_not_settled)
    Problem.InvalidEmail -> resources.getString(R.string.problem_invalid_email)
    Problem.NoAccountWithEmail -> resources.getString(R.string.problem_no_account_with_email)
    Problem.MemberNotFound -> resources.getString(R.string.problem_member_not_found)
    Problem.MemberNotSettled -> resources.getString(R.string.problem_member_not_settled)
    Problem.InviteNotFound -> resources.getString(R.string.problem_invite_not_found)
    Problem.InviteExpired -> resources.getString(R.string.problem_invite_expired)
    Problem.DescriptionEmpty -> resources.getString(R.string.problem_description_empty)
    Problem.InvalidAmount -> resources.getString(R.string.problem_invalid_amount)
    Problem.SplitMismatch -> resources.getString(R.string.problem_split_mismatch)
    Problem.SplitEmpty -> resources.getString(R.string.problem_split_empty)
    Problem.PersonNotInGroup -> resources.getString(R.string.problem_person_not_in_group)
    Problem.ExactSplitNeedsGroupCurrency -> resources.getString(R.string.problem_exact_split_needs_group_currency)
    is Problem.NoExchangeRate -> resources.getString(R.string.problem_no_exchange_rate, from, to)
    Problem.FormerMemberBalance -> resources.getString(R.string.problem_former_member_balance)
    Problem.SamePayerAndRecipient -> resources.getString(R.string.problem_same_payer_and_recipient)
    is Problem.NoteTooLong -> resources.getString(R.string.problem_note_too_long, max.toInt())
    Problem.ScheduleNotFound -> resources.getString(R.string.problem_schedule_not_found)
    Problem.StartDateTooEarly -> resources.getString(R.string.problem_start_date_too_early)
    Problem.EndDateBeforeStart -> resources.getString(R.string.problem_end_date_before_start)
    Problem.NothingLeftToRepeat -> resources.getString(R.string.problem_nothing_left_to_repeat)
    is Problem.DueExpenseNeedsRate -> resources.getString(R.string.problem_due_expense_needs_rate, description)
    Problem.UnsupportedReceipt -> resources.getString(R.string.problem_unsupported_receipt)
    is Problem.ReceiptSize -> resources.getString(R.string.problem_receipt_size, maxMb.toInt())
    Problem.ReceiptNotFound -> resources.getString(R.string.problem_receipt_not_found)
    Problem.BankTransactionNotFound -> resources.getString(R.string.problem_bank_transaction_not_found)
    Problem.BankTransactionUsed -> resources.getString(R.string.problem_bank_transaction_used)
    is Problem.StatementSize -> resources.getString(R.string.problem_statement_size, maxMb.toInt())
    Problem.StatementNoDate -> resources.getString(R.string.problem_statement_no_date)
    Problem.StatementNoMerchant -> resources.getString(R.string.problem_statement_no_merchant)
    Problem.StatementNoAmount -> resources.getString(R.string.problem_statement_no_amount)
    Problem.StatementEmpty -> resources.getString(R.string.problem_statement_empty)
    is Problem.StatementTooLong -> resources.getString(R.string.problem_statement_too_long, max.toInt())
    Problem.UnreadableCsv -> resources.getString(R.string.problem_unreadable_csv)
    is Problem.SplitwiseSize -> resources.getString(R.string.problem_splitwise_size, maxMb.toInt())
    Problem.NotSplitwise -> resources.getString(R.string.problem_not_splitwise)
    Problem.SplitwiseTotals -> resources.getString(R.string.problem_splitwise_totals)
    Problem.SplitwiseMembers -> resources.getString(R.string.problem_splitwise_members)
    is Problem.SplitwiseRowCurrency -> resources.getString(R.string.problem_splitwise_row_currency, row, base, currency)
    is Problem.SplitwiseRowColumns -> resources.getString(R.string.problem_splitwise_row_columns, row, expected.toInt(), found.toInt())
    is Problem.SplitwiseRowValue -> resources.getString(R.string.problem_splitwise_row_value, row, value)
    is Problem.SplitwiseRowUnbalanced -> resources.getString(R.string.problem_splitwise_row_unbalanced, row)
    is Problem.SplitwiseRowPayers -> resources.getString(R.string.problem_splitwise_row_payers, row)
    is Problem.SplitwiseRowPayment -> resources.getString(R.string.problem_splitwise_row_payment, row)
    is Problem.SplitwiseRowShare -> resources.getString(R.string.problem_splitwise_row_share, row)
}

/** Reads a problem inside the core's JSON, as nothing if this version does not know its code. */
object ProblemSerializer : KSerializer<Problem?> {
    override val descriptor = JsonElement.serializer().nullable.descriptor

    override fun deserialize(decoder: Decoder): Problem? =
        problemFromJson((decoder as JsonDecoder).decodeJsonElement().toString())

    override fun serialize(encoder: Encoder, value: Problem?) = error("Problems are only read")
}

/** The words the core puts into the ledger. `{payer}` and `{payee}` stand for names. */
fun coreLabels(resources: Resources) = Labels(
    you = resources.getString(R.string.label_you),
    formerMember = resources.getString(R.string.label_former_member),
    youPaid = resources.getString(R.string.label_you_paid),
    paidYou = resources.getString(R.string.label_paid_you),
    paid = resources.getString(R.string.label_paid),
    expenseEdit = resources.getString(R.string.label_expense_edit),
    expenseDeletion = resources.getString(R.string.label_expense_deletion),
    settlement = resources.getString(R.string.label_settlement),
    settlementEdit = resources.getString(R.string.label_settlement_edit),
    settlementDeletion = resources.getString(R.string.label_settlement_deletion),
    receiptScan = resources.getString(R.string.label_receipt_scan),
    otherChange = resources.getString(R.string.label_other_change),
)
