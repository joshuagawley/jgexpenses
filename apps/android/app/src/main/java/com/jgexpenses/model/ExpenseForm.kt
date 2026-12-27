package com.jgexpenses.model

import java.time.LocalDate
import kotlin.math.abs
import kotlinx.serialization.Serializable
import uniffi.jgexpenses_core_uniffi.MobileCoreException
import uniffi.jgexpenses_core_uniffi.previewFxConversion
import uniffi.jgexpenses_core_uniffi.previewWeightedSplitJson

/** European Central Bank rates start here. */
private const val FIRST_RATE_DATE = "1999-01-04"
private const val MAX_SHARES = 1000L

/** 100% as saved, in hundredths of a percent. */
private const val FULL_PERCENT = 10_000L

enum class SplitMode(val label: String) { Equal("Equal"), Exact("Exact"), Shares("Shares"), Percent("%") }

/** Someone an expense can be split with or paid by. */
data class Person(val id: String, val name: String)

/** What the user typed and chose. The maps hold text by person. */
@Serializable
data class ExpenseFields(
    val title: String = "",
    val amount: String = "",
    val currency: String,
    /** `YYYY-MM-DD`. */
    val day: String = LocalDate.now().toString(),
    val paidBy: String,
    val mode: SplitMode = SplitMode.Equal,
    /** Null until someone is ticked or unticked: everyone, with whoever joins meanwhile. */
    val included: Set<String>? = null,
    val exact: Map<String, String> = emptyMap(),
    val shares: Map<String, String>,
    val percents: Map<String, String>,
    /** How often the expense repeats, from [day] on, or null for one that does not. */
    val repeats: Frequency? = null,
    /** The last day it may repeat on. */
    val end: String? = null,
) {
    fun includes(id: String) = included?.contains(id) ?: true

    companion object {
        /** The fields for changing [recurring], a repeating expense of [group]. */
        fun of(group: Group, recurring: RecurringExpense): ExpenseFields {
            val ids = group.members.map { it.userId }
            val blank = of(group).copy(
                title = recurring.description,
                amount = Money.input(recurring.amountMinor, Money.exponent(recurring.currency)),
                currency = recurring.currency,
                day = recurring.startDate,
                // Someone who has left can no longer pay, so another payer must be picked.
                paidBy = recurring.paidBy.takeIf { it in ids }.orEmpty(),
                repeats = recurring.frequency,
                end = recurring.endDate,
            )
            return when (val split = recurring.split) {
                is SplitSpec.Equal -> blank.copy(included = split.participants.intersect(ids.toSet()))
                is SplitSpec.Weighted -> {
                    val weights = split.weights.associate { it.userId to it.weight }
                    if (weights.values.sum() == FULL_PERCENT) {
                        blank.copy(
                            mode = SplitMode.Percent,
                            percents = ids.associateWith { percentText(weights[it] ?: 0) },
                        )
                    } else {
                        blank.copy(
                            mode = SplitMode.Shares,
                            shares = ids.associateWith { "${weights[it] ?: 0}" },
                        )
                    }
                }
                is SplitSpec.Exact -> {
                    val exponent = Money.exponent(group.baseCurrency)
                    blank.copy(
                        mode = SplitMode.Exact,
                        exact = split.splits.filter { it.userId in ids }
                            .associate { it.userId to Money.input(it.amountMinor, exponent) },
                    )
                }
            }
        }

        /** The fields for a new expense in [group], for [entry], or for splitting [bank]. */
        fun of(group: Group, entry: LedgerEntry? = null, bank: BankTransaction? = null): ExpenseFields {
            val ids = people(group, entry).map { it.id }
            val base = 10_000 / ids.size.coerceAtLeast(1)
            val blank = ExpenseFields(
                currency = group.baseCurrency,
                paidBy = group.me?.userId.orEmpty(),
                shares = ids.associateWith { "1" },
                percents = ids.withIndex().associate { (index, id) ->
                    id to percentText(base + if (index == 0) 10_000L - base * ids.size else 0L)
                },
            )
            if (bank != null) {
                return blank.copy(
                    title = bank.merchant,
                    amount = Money.input(bank.amountMinor, Money.exponent(bank.currency)),
                    currency = bank.currency,
                    day = bank.isoDate.take(10),
                )
            }
            if (entry == null) return blank

            val current = entry.shares.associate { it.userId to it.amountMinor }
            val equal = divide(entry.baseAmountMinor, current.keys.sorted().map { Weight(it, 1) }, entry.payerId)
            val isEqual = current.isNotEmpty() && equal == current
            val exponent = Money.exponent(group.baseCurrency)
            return blank.copy(
                title = entry.title,
                amount = Money.input(entry.amountMinor, Money.exponent(entry.currency)),
                currency = entry.currency,
                day = entry.isoDate.take(10),
                paidBy = entry.payerId,
                mode = if (isEqual) SplitMode.Equal else SplitMode.Exact,
                included = if (isEqual) current.keys else ids.toSet(),
                exact = ids.associateWith { Money.input(current[it] ?: 0, exponent) },
                shares = ids.associateWith { if (it in current) "1" else "0" },
            )
        }
    }
}

/** The group's members, and anyone who has left but is part of [entry]. */
private fun people(group: Group, entry: LedgerEntry?): List<Person> {
    val involved = entry?.let { it.shares.map { s -> Person(s.userId, s.name) } + Person(it.payerId, it.payerName) }
    return (group.members.map { Person(it.userId, it.name) } + involved.orEmpty()).distinctBy { it.id }
}

/** "33.34", or "50" for whole percentages. */
private fun percentText(hundredths: Long) =
    if (hundredths % 100 == 0L) "${hundredths / 100}" else Money.input(hundredths, 2)

/** [total] divided by the core, which gives odd pennies to whoever paid. */
internal fun divide(total: Long, weights: List<Weight>, paidBy: String): Map<String, Long> = try {
    readShares(previewWeightedSplitJson(total, CoreJson.encodeToString(weights), paidBy))
} catch (_: MobileCoreException) {
    emptyMap()
}

internal fun readShares(json: String): Map<String, Long> =
    CoreJson.decodeFromString<List<ExactShare>>(json).associate { it.userId to it.amountMinor }

internal fun convert(amountMinor: Long, from: String, to: String, rate: String): Long? = try {
    previewFxConversion(amountMinor, from, to, rate)
} catch (_: MobileCoreException) {
    null
}

/** How an expense will be divided. */
data class Split(
    /** Missing while the split is not valid; [problem] says why. */
    val spec: SplitSpec? = null,
    val problem: String? = null,
    /** Each person's share, once there is a total to divide. */
    val amounts: Map<String, Long> = emptyMap(),
)

/** A new or edited expense. The core does the sums; see `apps/web/src/state/expenseFormMath.ts`. */
class ExpenseForm(
    val group: Group,
    private val entry: LedgerEntry?,
    private val bank: BankTransaction?,
    private val fields: ExpenseFields,
    private val dayRate: DayRate? = null,
    /** The repeating expense being changed. */
    private val recurring: RecurringExpense? = null,
) {
    val people = people(group, entry)
    val exponent = Money.exponent(fields.currency)
    val baseExponent = Money.exponent(group.baseCurrency)
    val amountMinor = Money.parse(fields.amount, exponent)

    /** The group's currency first, then the expense's own, common ones and the rest. */
    val currencies: List<String>
        get() {
            val common = listOf("GBP", "EUR", "USD").filter { it in group.fxRates }
            val source = listOfNotNull(group.baseCurrency, entry?.currency, bank?.currency, recurring?.currency)
            return (source + common + group.fxRates.keys.sorted()).distinct()
        }

    /**
     * The official rate to look up, when the expense needs one. A repeating expense gets the rate of
     * each day it falls on, from the server.
     */
    val rateQuery: Operation.LoadDayRate? =
        if (fields.currency == group.baseCurrency || fields.day < FIRST_RATE_DATE || fields.repeats != null) {
            null
        } else {
            Operation.LoadDayRate(fields.currency, group.baseCurrency, fields.day)
        }

    /** The day's rate if it is for this currency and date. */
    private val fittingDayRate =
        dayRate?.takeIf { Operation.LoadDayRate(it.from, it.to, it.date) == rateQuery }

    /** Whether an edit leaves the amount and date alone, so the expense keeps its total. */
    private val keepsTotal = entry != null && entry.currency == fields.currency &&
        entry.amountMinor == amountMinor && entry.isoDate.take(10) == fields.day

    /**
     * The total in the group's currency, or null without a usable amount or rate. Mirrors the core:
     * the day's rate, else the one the expense already has, else the latest cached one.
     */
    val baseMinor: Long? = when {
        amountMinor == null -> null
        keepsTotal -> entry?.baseAmountMinor
        fields.currency == group.baseCurrency -> amountMinor
        else -> {
            val existing = entry?.takeIf { it.currency == fields.currency }?.fxRateValue
            val rate = fittingDayRate?.rate ?: existing ?: group.fxRates[fields.currency]
            rate?.let { convert(amountMinor, fields.currency, group.baseCurrency, it) }
        }
    }

    /** E.g. "≈ £12.40 in group currency · ECB rate for 4 Dec", for foreign amounts. */
    val conversionNote: String?
        get() {
            if (fields.currency == group.baseCurrency || amountMinor == null) return null
            if (baseMinor == null) {
                // The server looks up what a repeating expense needs.
                if (fields.repeats != null) return null
                return "No saved exchange rate for ${fields.currency} → ${group.baseCurrency}."
            }
            val note = "≈ ${Money.format(baseMinor, group.baseCurrency)} in group currency"
            if (keepsTotal) return note
            val date = fittingDayRate?.let { LedgerDate.of(it.rateDate) }
            return note + if (date == null) " · estimated rate" else " · ECB rate for ${date.day} ${date.month}"
        }

    val split: Split = when (fields.mode) {
        SplitMode.Equal -> equalSplit()
        SplitMode.Exact -> exactSplit()
        SplitMode.Shares -> sharesSplit()
        SplitMode.Percent -> percentSplit()
    }

    private fun equalSplit(): Split {
        val participants = people.map { it.id }.filter(fields::includes)
        if (participants.isEmpty()) return Split(problem = "Select at least one person to split with.")
        return Split(SplitSpec.Equal(participants), amounts = amounts(participants.map { Weight(it, 1) }))
    }

    private fun exactSplit(): Split {
        if (fields.repeats != null && fields.currency != group.baseCurrency) {
            return Split(
                problem = "Exact amounts would stop adding up as the exchange rate changes. " +
                    "Split by shares or % instead.",
            )
        }
        val entered = numbers(fields.exact, baseExponent)
            ?: return Split(problem = "Exact shares must be zero or positive.")
        if (entered.isEmpty()) return Split(problem = "Enter at least one share.")
        val amounts = entered.associate { it.userId to it.weight }
        val left = (baseMinor ?: 0) - amounts.values.sum()
        if (baseMinor != null && left != 0L) {
            val difference = Money.format(left, group.baseCurrency)
            val problem = if (left > 0) "$difference left to assign." else "$difference over total."
            return Split(problem = problem, amounts = amounts)
        }
        return Split(SplitSpec.Exact(entered.map { ExactShare(it.userId, it.weight) }), amounts = amounts)
    }

    private fun sharesSplit(): Split {
        val weights = numbers(fields.shares, 0)?.takeIf { all -> all.all { it.weight <= MAX_SHARES } }
            ?: return Split(problem = "Shares must be whole numbers from 0 to $MAX_SHARES.")
        if (weights.isEmpty()) return Split(problem = "Give at least one person 1 or more shares.")
        return Split(SplitSpec.Weighted(weights), amounts = amounts(weights))
    }

    /** Weights are hundredths of a percent. */
    private fun percentSplit(): Split {
        val weights = numbers(fields.percents, 2)
            ?: return Split(problem = "Percentages must be zero or positive, with at most 2 decimals.")
        val left = 10_000 - weights.sumOf { it.weight }
        if (left == 0L) return Split(SplitSpec.Weighted(weights), amounts = amounts(weights))
        val difference = percentText(abs(left))
        val problem = if (left > 0) "$difference% left to reach 100%." else "$difference% over 100%."
        return Split(problem = problem, amounts = amounts(weights))
    }

    /** Everyone's typed number, without zeros, or null when one is not valid. */
    private fun numbers(texts: Map<String, String>, exponent: Int): List<Weight>? = people
        .map { Weight(it.id, Money.parseOrZero(texts[it.id].orEmpty(), exponent) ?: return null) }
        .filter { it.weight > 0 }

    private fun amounts(weights: List<Weight>) =
        baseMinor?.let { divide(it, weights, fields.paidBy) }.orEmpty()

    val endProblem: String? = "End date must be on or after the start date."
        .takeIf { fields.repeats != null && fields.end != null && fields.end < fields.day }

    /** What saves the expense, or null while something is missing or wrong. */
    val operation: Operation?
        get() {
            if (fields.repeats != null) return repeating(fields.repeats)
            val description = fields.title.trim()
            val spec = split.spec
            if (description.isEmpty() || amountMinor == null || baseMinor == null || spec == null) return null
            val rate = fittingDayRate.takeUnless { keepsTotal }
            return if (entry == null) {
                Operation.RecordExpense(
                    group.groupId, bank?.id, fields.paidBy, description, amountMinor, fields.currency,
                    fields.day, rate, spec,
                )
            } else {
                Operation.UpdateExpense(
                    group.groupId, entry.id, fields.paidBy, description, amountMinor, fields.currency,
                    fields.day, rate, spec,
                )
            }
        }

    private fun repeating(frequency: Frequency): Operation? {
        val description = fields.title.trim()
        val spec = split.spec
        val isMissing = description.isEmpty() || fields.paidBy.isEmpty()
        if (isMissing || amountMinor == null || spec == null || endProblem != null) return null
        return if (recurring == null) {
            Operation.CreateRecurringExpense(
                group.groupId, fields.paidBy, description, amountMinor, fields.currency, spec, frequency,
                fields.day, fields.end,
            )
        } else {
            Operation.UpdateRecurringExpense(
                group.groupId, recurring.id, fields.paidBy, description, amountMinor, fields.currency, spec,
                frequency, fields.day, fields.end, clearEndDate = fields.end == null,
            )
        }
    }
}
