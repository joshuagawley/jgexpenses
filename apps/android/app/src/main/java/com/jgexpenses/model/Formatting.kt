package com.jgexpenses.model

import java.math.BigDecimal
import java.text.DecimalFormatSymbols
import java.text.NumberFormat
import java.time.LocalDate
import java.time.chrono.IsoChronology
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeFormatterBuilder
import java.time.format.DateTimeParseException
import java.time.format.FormatStyle
import java.time.format.TextStyle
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
    fun format(minor: Long, currency: String): String =
        format(BigDecimal.valueOf(minor, exponent(currency)).abs(), currency)

    /** What one unit of another currency is worth, with every decimal place of [rate]. */
    fun formatRate(rate: String, currency: String): String =
        rate.toBigDecimalOrNull()?.let { format(it, currency) } ?: rate

    private fun format(major: BigDecimal, currency: String): String {
        val format = NumberFormat.getCurrencyInstance(numberLocale())
        format.currency = Currency.getInstance(currency)
        format.minimumFractionDigits = major.scale()
        format.maximumFractionDigits = major.scale()
        return format.format(major)
    }

    /** The user's own locale, but with the digits that [parse] reads. */
    private fun numberLocale(): Locale = Locale.Builder()
        .setLanguageTag(Locale.getDefault().toLanguageTag())
        .setUnicodeLocaleKeyword("nu", "latn")
        .build()

    /**
     * Minor units for a typed amount such as "16.40" or "16,40", or null when it is not a valid one.
     * Both separators work everywhere, as keyboards do not always offer the region's own.
     */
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
    fun input(minor: Long, exponent: Int): String {
        val text = BigDecimal.valueOf(minor, exponent).toPlainString()
        val separator = DecimalFormatSymbols.getInstance(numberLocale()).decimalSeparator
        // [parse] reads only these two.
        return if (separator == ',') text.replace('.', ',') else text
    }

    private val AMOUNT = Regex("""([0-9]*)(?:\.([0-9]*))?""")
}

/** The language of the app's text, which dates share. English is the only one so far. */
private val TEXT_LANGUAGE: Locale = Locale.ENGLISH

/** Ledger dates are days, so they are read from the text rather than moved between time zones. */
data class LedgerDate(
    /** "04" and "Sep", for showing one above the other. Side by side, use [dayMonth]. */
    val day: String,
    val month: String,
    /** E.g. "04 Sep", in the region's order. */
    val dayMonth: String,
    /** E.g. "September 2026". */
    val monthYear: String,
    /** E.g. "04 Sep 2026". */
    val short: String,
    /** E.g. "04 September 2026". */
    val long: String,
) {
    /** Patterns for a region. Month names follow the language alone, as British "Sept" is wider. */
    private class Styles(val region: Locale) {
        private val monthFirst = isMonthFirst(region)
        val day = style("dd")
        val month = style("MMM")
        val dayMonth = style(if (monthFirst) "MMM dd" else "dd MMM")
        val monthYear = style("MMMM yyyy")
        val short = style(if (monthFirst) "MMM dd, yyyy" else "dd MMM yyyy")
        val long = style(if (monthFirst) "MMMM dd, yyyy" else "dd MMMM yyyy")

        private fun style(pattern: String) = DateTimeFormatter.ofPattern(pattern, TEXT_LANGUAGE)
    }

    companion object {
        private val UNKNOWN = LedgerDate("--", "---", "Unknown", "Unknown", "Unknown", "Unknown")

        /** Kept while the region stays the same, which it may not while the app is open. */
        @Volatile
        private var latest = Styles(Locale.getDefault())

        private fun styles(): Styles {
            val region = Locale.getDefault()
            return latest.takeIf { it.region == region } ?: Styles(region).also { latest = it }
        }

        private fun isMonthFirst(region: Locale): Boolean {
            val locale = Locale.Builder().setLocale(TEXT_LANGUAGE).setRegion(region.country).build()
            val pattern = DateTimeFormatterBuilder.getLocalizedDateTimePattern(
                FormatStyle.MEDIUM,
                null,
                IsoChronology.INSTANCE,
                locale,
            )
            return pattern.indexOf('M') < pattern.indexOf('d')
        }

        fun of(isoDate: String): LedgerDate = try {
            val date = LocalDate.parse(isoDate.take(10))
            with(styles()) {
                LedgerDate(
                    day = date.format(day),
                    month = date.format(month),
                    dayMonth = date.format(dayMonth),
                    monthYear = date.format(monthYear),
                    short = date.format(short),
                    long = date.format(long),
                )
            }
        } catch (_: DateTimeParseException) {
            UNKNOWN
        }

        /** E.g. "Friday". */
        fun weekday(date: LocalDate): String = date.dayOfWeek.getDisplayName(TextStyle.FULL, TEXT_LANGUAGE)
    }
}

/** E.g. "1 expense" or "2 expenses". */
fun countOf(count: Int, noun: String) = "$count $noun${if (count == 1) "" else "s"}"
