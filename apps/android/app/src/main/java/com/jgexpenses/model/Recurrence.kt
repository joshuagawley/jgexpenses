package com.jgexpenses.model

import java.time.LocalDate
import java.time.format.TextStyle
import java.util.Locale

/** The last day every month has. */
private const val SHORTEST_MONTH = 28

/** E.g. "Repeats on day 31 of each month, or the last day of shorter months". */
fun Frequency.hint(start: String): String {
    val date = LocalDate.parse(start)
    val weekday = date.dayOfWeek.getDisplayName(TextStyle.FULL, Locale.UK)
    return when (this) {
        Frequency.Weekly -> "Repeats every $weekday"
        Frequency.Fortnightly -> "Repeats every second $weekday"
        Frequency.Monthly -> {
            val shorter = if (date.dayOfMonth > SHORTEST_MONTH) ", or the last day of shorter months" else ""
            "Repeats on day ${date.dayOfMonth} of each month$shorter"
        }
    }
}

/** When a schedule records something, whatever that is. */
interface Recurring {
    val frequency: Frequency
    val startDate: String
    val endDate: String?
    val nextRunDate: String?
    val status: ScheduleStatus

    /** E.g. "Every month · Next 1 Jan 2027". */
    val timing: String
        get() = buildList {
            add(frequency.cadence)
            if (status == ScheduleStatus.Completed) {
                add("Ended ${LedgerDate.of(endDate ?: startDate).short}")
            } else {
                nextRunDate?.let { add("Next ${LedgerDate.of(it).short}") }
                endDate?.let { add("Ends ${LedgerDate.of(it).short}") }
            }
        }.joinToString(" · ")
}

val RecurringExpense.summary: String
    get() = if (waitingForRate) "${frequency.cadence} · Waiting for an exchange rate" else timing

/** E.g. "Repeating expense saved · 1 expense recorded". */
val RecurringSaved.announcement: String
    get() = buildList {
        add("Repeating expense saved")
        if (materializedCount > 0) add("${countOf(materializedCount, "expense")} recorded")
        val next = recurringExpense.nextRunDate
        if (recurringExpense.waitingForRate) {
            add("waiting for an exchange rate")
        } else if (materializedCount == 0 && next != null) {
            add("next on ${LedgerDate.of(next).short}")
        }
    }.joinToString(" · ")
