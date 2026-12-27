package com.jgexpenses.model

import android.content.res.Resources
import com.jgexpenses.R
import java.time.LocalDate
import java.time.format.TextStyle
import java.util.Locale

/** The last day every month has. */
private const val SHORTEST_MONTH = 28

/** E.g. "Repeats on day 31 of each month, or the last day of shorter months." */
fun Frequency.hint(resources: Resources, start: String): String {
    val date = LocalDate.parse(start)
    val weekday = date.dayOfWeek.getDisplayName(TextStyle.FULL, Locale.UK)
    return when (this) {
        Frequency.Weekly -> resources.getString(R.string.repeats_weekly, weekday)
        Frequency.Fortnightly -> resources.getString(R.string.repeats_fortnightly, weekday)
        Frequency.Monthly -> {
            val hasShorterMonths = date.dayOfMonth > SHORTEST_MONTH
            val text = if (hasShorterMonths) R.string.repeats_monthly_or_last_day else R.string.repeats_monthly
            resources.getString(text, date.dayOfMonth)
        }
    }
}

/** What a scheduled settlement will do. Whole sentences, as word order differs by language. */
fun Frequency.settlementPreview(
    resources: Resources,
    amount: String,
    from: String,
    to: String,
    start: String,
): String {
    val text = when (this) {
        Frequency.Weekly -> R.string.settlement_preview_weekly
        Frequency.Fortnightly -> R.string.settlement_preview_fortnightly
        Frequency.Monthly -> R.string.settlement_preview_monthly
    }
    return resources.getString(text, amount, from, to, start)
}

/** When a schedule records something, whatever that is. */
interface Recurring {
    val frequency: Frequency
    val startDate: String
    val endDate: String?
    val nextRunDate: String?
    val status: ScheduleStatus

    /** E.g. "Every month · Next 01 Jan 2027". */
    fun timing(resources: Resources): String = buildList {
        add(resources.getString(frequency.cadence))
        if (status == ScheduleStatus.Completed) {
            add(resources.getString(R.string.schedule_ended, LedgerDate.of(endDate ?: startDate).short))
        } else {
            nextRunDate?.let { add(resources.getString(R.string.schedule_next, LedgerDate.of(it).short)) }
            endDate?.let { add(resources.getString(R.string.schedule_ends, LedgerDate.of(it).short)) }
        }
    }.joinToString(" · ")
}

fun RecurringExpense.summary(resources: Resources): String = if (waitingForRate) {
    listOf(frequency.cadence, R.string.schedule_waiting_for_rate).joinToString(" · ") { resources.getString(it) }
} else {
    timing(resources)
}

/** E.g. "Repeating expense saved · 1 expense recorded". */
fun RecurringSaved.announcement(resources: Resources): String = buildList {
    add(resources.getString(R.string.recurring_saved))
    if (materializedCount > 0) {
        add(resources.getQuantityString(R.plurals.recurring_saved_recorded, materializedCount, materializedCount))
    }
    val next = recurringExpense.nextRunDate
    if (recurringExpense.waitingForRate) {
        add(resources.getString(R.string.recurring_saved_waiting_for_rate))
    } else if (materializedCount == 0 && next != null) {
        add(resources.getString(R.string.recurring_saved_next, LedgerDate.of(next).short))
    }
}.joinToString(" · ")

/** E.g. "Scheduled settlement saved · 1 payment recorded". */
fun ScheduleSaved.announcement(resources: Resources): String =
    resources.getQuantityString(R.plurals.settlement_saved_recorded, materializedCount, materializedCount)
