package com.jgexpenses.model

import java.math.BigDecimal
import java.text.NumberFormat
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.util.Currency
import java.util.Locale
import uniffi.jgexpenses_core_uniffi.MobileCoreException
import uniffi.jgexpenses_core_uniffi.currencyExponent

object Money {
    /** The same limit as the web app, in major units. */
    private const val MAX_MAJOR = 1_000_000_000L

    /** Decimal places the ledger uses, which differ from the system's for some currencies. */
    fun exponent(currency: String): Int = try {
        currencyExponent(currency).toInt()
    } catch (_: MobileCoreException) {
        2
    }

    /** The amount without its sign; labels and colour say which way it goes. */
    fun format(minor: Long, currency: String): String {
        val digits = exponent(currency)
        val format = NumberFormat.getCurrencyInstance(Locale.UK)
        format.currency = Currency.getInstance(currency)
        format.minimumFractionDigits = digits
        format.maximumFractionDigits = digits
        return format.format(BigDecimal.valueOf(minor, digits).abs())
    }

    /** Minor units for a typed amount such as "16.40", or null when it is not a valid one. */
    fun parse(text: String, exponent: Int): Long? = parseOrZero(text, exponent)?.takeIf { it > 0 }

    /** As [parse], but zero and an empty field are allowed. */
    fun parseOrZero(text: String, exponent: Int): Long? {
        if (text.isBlank()) return 0
        val match = AMOUNT.matchEntire(text.trim().replace(',', '.')) ?: return null
        val (whole, fraction) = match.destructured
        if (whole.isEmpty() && fraction.isEmpty() || fraction.length > exponent) return null
        val minor = (whole + fraction.padEnd(exponent, '0')).toLongOrNull() ?: return null
        val limit = BigDecimal.valueOf(MAX_MAJOR).movePointRight(exponent).toLong()
        return minor.takeIf { it <= limit }
    }

    /** Text for an amount field, which [parse] reads back. */
    fun input(minor: Long, exponent: Int): String = BigDecimal.valueOf(minor, exponent).toPlainString()

    private val AMOUNT = Regex("""([0-9]*)(?:\.([0-9]*))?""")
}

/** Ledger dates are days, so they are read from the text rather than moved between time zones. */
data class LedgerDate(val day: String, val month: String, val monthYear: String) {
    /** E.g. "14 Dec 2026". */
    val short get() = "$day $month ${monthYear.takeLast(4)}"

    companion object {
        private val UNKNOWN = LedgerDate("--", "---", "Unknown")

        // Not Locale.UK, which shortens September to "Sept".
        private val DAY = DateTimeFormatter.ofPattern("dd", Locale.ENGLISH)
        private val MONTH = DateTimeFormatter.ofPattern("MMM", Locale.ENGLISH)
        private val MONTH_YEAR = DateTimeFormatter.ofPattern("MMMM yyyy", Locale.ENGLISH)

        fun of(isoDate: String): LedgerDate = try {
            val date = LocalDate.parse(isoDate.take(10))
            LedgerDate(date.format(DAY), date.format(MONTH), date.format(MONTH_YEAR))
        } catch (_: DateTimeParseException) {
            UNKNOWN
        }
    }
}

/** E.g. "1 expense" or "2 expenses". */
fun countOf(count: Int, noun: String) = "$count $noun${if (count == 1) "" else "s"}"
