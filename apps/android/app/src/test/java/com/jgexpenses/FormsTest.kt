package com.jgexpenses

import com.jgexpenses.model.AuthMode
import com.jgexpenses.model.AuthState
import com.jgexpenses.model.BreakdownLine
import com.jgexpenses.model.CoreJson
import com.jgexpenses.model.DayRate
import com.jgexpenses.model.EntryKind
import com.jgexpenses.model.ExactShare
import com.jgexpenses.model.ExpenseFields
import com.jgexpenses.model.ExpenseForm
import com.jgexpenses.model.Frequency
import com.jgexpenses.model.Group
import com.jgexpenses.model.Impact
import com.jgexpenses.model.InviteLink
import com.jgexpenses.model.LedgerEntry
import com.jgexpenses.model.LedgerFilter
import com.jgexpenses.model.Member
import com.jgexpenses.model.Money
import com.jgexpenses.model.Operation
import com.jgexpenses.model.Payment
import com.jgexpenses.model.Receipt
import com.jgexpenses.model.ReceiptForm
import com.jgexpenses.model.RecurringExpense
import com.jgexpenses.model.RecurringSaved
import com.jgexpenses.model.Share
import com.jgexpenses.model.SplitMode
import com.jgexpenses.model.SplitSpec
import com.jgexpenses.model.UserProfile
import com.jgexpenses.model.Workspace
import com.jgexpenses.model.announcement
import com.jgexpenses.model.hint
import com.jgexpenses.model.payment
import com.jgexpenses.model.people
import com.jgexpenses.model.settlementPreview
import com.jgexpenses.model.suggestMembers
import com.jgexpenses.model.summary
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val ME = "0193b8a0-0000-7000-8000-000000000010"
private const val MEGAN = "0193b8a0-0000-7000-8000-000000000030"
private const val DOM = "0193b8a0-0000-7000-8000-000000000050"

private fun member(id: String, name: String, isMe: Boolean = false) =
    Member(id, name, name, isMe, netMinor = 0, breakdown = emptyList())

private val trip = Group(
    groupId = "g",
    name = "Trip",
    baseCurrency = "GBP",
    fxRates = mapOf("EUR" to "0.85", "JPY" to "0.005"),
    pendingCount = 0,
    yourNetMinor = 0,
    yourSyncedNetMinor = 0,
    members = listOf(member(ME, "You", isMe = true), member(MEGAN, "Megan")),
    entries = emptyList(),
    failedItems = emptyList(),
    activeScheduledCount = 0,
    activeRecurringCount = 0,
)

private fun expense(
    vararg shares: Pair<String, Long>,
    amount: Long = 1000,
    currency: String = "GBP",
    base: Long = 1000,
) = LedgerEntry(
    id = "e",
    groupId = "g",
    groupName = "Trip",
    kind = EntryKind.Expense,
    isoDate = "2026-12-04T00:00:00Z",
    title = "Lunch",
    payerId = ME,
    payerName = "You",
    payerIsMe = true,
    amountMinor = amount,
    currency = currency,
    baseCurrency = "GBP",
    baseAmountMinor = base,
    fxRateValue = "0.80".takeIf { currency != "GBP" },
    fxIsEstimate = false,
    impactType = Impact.Credit,
    impactMinor = 0,
    unsynced = false,
    concurrentEditFlagged = false,
    shares = shares.map { (id, minor) -> Share(id, "Someone", minor) },
)

/** The core decides what matches; these check that it reads what Kotlin sends. */
class LedgerFilterTest {
    private val lunch = expense(ME to 500, MEGAN to 500).copy(
        id = "lunch",
        receipt = Receipt("r", "Pingo Doce", emptyList(), 0, 0, 0, needsReview = false),
    )
    private val hotel = expense(ME to 500, DOM to 500, currency = "EUR")
        .copy(id = "hotel", title = "Hotel", isoDate = "2026-11-30T00:00:00Z")
    private val payment = expense().copy(
        id = "payment",
        kind = EntryKind.Settlement,
        title = "Dom paid Megan",
        payerId = DOM,
        payeeId = MEGAN,
    )

    private fun found(filter: LedgerFilter) = filter.matches(listOf(lunch, payment, hotel)).map { it.id }

    @Test
    fun appliesEachConditionAndCombinations() {
        assertEquals(listOf("lunch", "payment", "hotel"), found(LedgerFilter()))
        assertEquals(listOf("lunch"), found(LedgerFilter(text = "PINGO")))
        assertEquals(listOf("lunch", "payment"), found(LedgerFilter(memberId = MEGAN)))
        assertEquals(listOf("payment"), found(LedgerFilter(kind = EntryKind.Settlement)))
        assertEquals(listOf("hotel"), found(LedgerFilter(currency = "EUR")))
        assertEquals(listOf("lunch", "payment"), found(LedgerFilter(from = "2026-12-04")))
        assertEquals(listOf("hotel"), found(LedgerFilter(to = "2026-11-30")))
        assertEquals(listOf("hotel"), found(LedgerFilter(memberId = DOM, kind = EntryKind.Expense)))
        assertEquals(emptyList<String>(), found(LedgerFilter(text = "hotel", currency = "GBP")))
    }

    @Test
    fun countsConditionsApartFromTheText() {
        assertFalse(LedgerFilter(text = " ").isActive)
        assertTrue(LedgerFilter(text = "x").isActive)
        assertEquals(0, LedgerFilter(text = "x").conditionCount)
        assertEquals(2, LedgerFilter(kind = EntryKind.Expense, from = "2026-12-04").conditionCount)
    }

    @Test
    fun offersEachMemberOnceWithYouFirst() {
        val other = trip.copy(members = listOf(member(DOM, "Dom"), member(ME, "You", isMe = true)))
        assertEquals(listOf(ME, DOM, MEGAN), listOf(trip, other).people.map { it.userId })
    }
}

class RepeatingExpenseTest {
    private fun form(change: ExpenseFields.() -> ExpenseFields) = ExpenseForm(
        trip, null, null, ExpenseFields.of(trip).copy(title = " Rent ", amount = "900", day = "2027-01-31").change(),
    )

    private fun rent(split: String, paidBy: String = ME) = CoreJson.decodeFromString<RecurringExpense>(
        """{"id": "r", "groupId": "g", "description": "Rent", "paidBy": "$paidBy", "amountMinor": 90000,
            "currency": "GBP", "split": $split, "frequency": "monthly", "startDate": "2027-01-31",
            "endDate": null, "nextRunDate": "2027-01-31", "status": "active", "createdBy": "$ME",
            "waitingForRate": false}""",
    )

    private fun editing(saved: RecurringExpense, change: ExpenseFields.() -> ExpenseFields = { this }) =
        ExpenseForm(trip, null, null, ExpenseFields.of(trip, saved).change(), recurring = saved)
            .operation as Operation.UpdateRecurringExpense?

    @Test
    fun savesWhatWasEntered() {
        assertTrue(form { this }.operation is Operation.RecordExpense)
        val monthly = form { copy(repeats = Frequency.Monthly) }.operation!!
        assertEquals(
            """{"op":"createRecurringExpense","groupId":"g","paidBy":"$ME","description":"Rent",""" +
                """"amountMinor":90000,"currency":"GBP","split":{"mode":"equal","participants":["$ME","$MEGAN"]},""" +
                """"frequency":"monthly","startDate":"2027-01-31"}""",
            CoreJson.encodeToString(Operation.serializer(), monthly),
        )
        val early = form { copy(repeats = Frequency.Monthly, end = "2027-01-30") }
        assertNotNull(early.endProblem)
        assertNull(early.operation)
        val ending = form { copy(repeats = Frequency.Monthly, end = "2027-01-31") }.operation
        assertEquals("2027-01-31", (ending as Operation.CreateRecurringExpense).endDate)
    }

    @Test
    fun foreignExpensesNeedNoRateButCannotHaveExactShares() {
        val weekly = form { copy(repeats = Frequency.Weekly, currency = "USD") }
        assertNull(weekly.rateQuery)
        assertNull(weekly.conversionNote)
        assertNotNull(weekly.operation)
        val exact = form {
            copy(repeats = Frequency.Weekly, currency = "USD", mode = SplitMode.Exact, exact = mapOf(ME to "900"))
        }
        assertTrue(exact.split.problem?.invoke(EnglishResources).orEmpty().startsWith("Exact amounts would stop adding up"))
        assertNull(exact.operation)
    }

    @Test
    fun editingOpensTheSplitAsItWasSaved() {
        fun weighted(mine: Int, megans: Int) =
            """{"mode": "weighted", "weights": [{"user_id": "$ME", "weight": $mine}, """ +
                """{"user_id": "$MEGAN", "weight": $megans}]}"""
        val splits = listOf(
            """{"mode": "equal", "participants": ["$MEGAN"]}""" to SplitMode.Equal,
            weighted(2, 1) to SplitMode.Shares,
            weighted(3334, 6666) to SplitMode.Percent,
            """{"mode": "exact", "splits": [{"user_id": "$ME", "amount_minor": 30000}, """ +
                """{"user_id": "$MEGAN", "amount_minor": 60000}]}""" to SplitMode.Exact,
        )
        splits.forEach { (json, mode) ->
            val saved = rent(json)
            assertEquals(mode, ExpenseFields.of(trip, saved).mode)
            val operation = editing(saved)
            assertEquals(saved.split, operation?.split)
            assertEquals("r", operation?.recurringExpenseId)
            assertEquals(true, operation?.clearEndDate)
        }
    }

    @Test
    fun aPayerWhoLeftMustBeReplaced() {
        val saved = rent("""{"mode": "equal", "participants": ["$ME", "$MEGAN"]}""", paidBy = DOM)
        assertNull(editing(saved))
        assertEquals(MEGAN, editing(saved) { copy(paidBy = MEGAN) }?.paidBy)
    }

    @Test
    fun saysHowManyExpensesWereRecorded() {
        val saved = rent("""{"mode": "equal", "participants": ["$ME"]}""")
        val workspace = Workspace(
            currentUser = UserProfile(ME, "You", ""),
            auth = AuthState(AuthMode.Dev, devUsers = emptyList()),
            groups = emptyList(),
            bankInbox = emptyList(),
            unreadableGroupIds = emptyList(),
            totalPendingCount = 0,
            totalFailedCount = 0,
        )
        fun announcement(count: Int) = RecurringSaved(workspace, saved, count).announcement(EnglishResources)
        assertEquals("Repeating expense saved · next on 31 Jan 2027", announcement(0))
        assertEquals("Repeating expense saved · 1 expense recorded", announcement(1))
        assertEquals("Repeating expense saved · 2 expenses recorded", announcement(2))
    }

    @Test
    fun previewsAScheduledSettlement() {
        assertEquals(
            "Records £5.00 from You to Megan every 2 weeks starting 1 Jan 2027, regardless of current balance.",
            Frequency.Fortnightly.settlementPreview(EnglishResources, "£5.00", "You", "Megan", "1 Jan 2027"),
        )
    }

    @Test
    fun saysWhenItRepeats() {
        assertEquals("Repeats every Friday.", Frequency.Weekly.hint(EnglishResources, "2027-01-01"))
        assertEquals("Repeats on day 28 of each month.", Frequency.Monthly.hint(EnglishResources, "2027-01-28"))
        assertEquals(
            "Repeats on day 31 of each month, or the last day of shorter months.",
            Frequency.Monthly.hint(EnglishResources, "2027-01-31"),
        )
        val saved = rent("""{"mode": "equal", "participants": ["$ME"]}""")
        assertEquals("Every month · Next 31 Jan 2027", saved.summary(EnglishResources))
        assertEquals(
            "Every month · Waiting for an exchange rate",
            saved.copy(waitingForRate = true).summary(EnglishResources),
        )
        val recorded = expense(ME to 1000).copy(recurringExpenseId = "r")
        assertEquals("You paid £10.00 · Repeats", recorded.detail(EnglishResources, showsGroup = false))
    }
}

/** These use the core's own sums through its Kotlin binding. */
class FormsTest {
    private fun form(
        amount: String,
        mode: SplitMode = SplitMode.Equal,
        rate: DayRate? = null,
        change: ExpenseFields.() -> ExpenseFields = { this },
    ) = ExpenseForm(
        trip, null, null,
        ExpenseFields.of(trip).copy(title = " Lunch ", amount = amount, mode = mode).change(), rate,
    )

    private fun ExpenseForm.added() = operation as Operation.RecordExpense?

    @Test
    fun includesWhoeverJoinsWhileTheFormIsOpen() {
        val joined = trip.copy(members = trip.members + member(DOM, "Dom"))
        val fields = ExpenseFields.of(trip).copy(title = "Lunch", amount = "9")
        fun people(fields: ExpenseFields) =
            ExpenseForm(joined, null, null, fields, null).split.amounts.keys
        assertEquals(setOf(ME, MEGAN, DOM), people(fields))
        assertEquals(setOf(ME), people(fields.copy(included = setOf(ME))))
    }

    @Test
    fun givesTheOddPennyToThePayer() {
        val form = form("10.01")
        assertEquals(mapOf(ME to 501L, MEGAN to 500L), form.split.amounts)
        assertEquals("Lunch", form.added()?.description)
        assertEquals(SplitSpec.Equal(listOf(ME, MEGAN)), form.added()?.split)
    }

    @Test
    fun exactSharesMustAddUp() {
        fun exact(vararg texts: Pair<String, String>) = form("10", SplitMode.Exact) { copy(exact = texts.toMap()) }
        assertEquals("Enter at least one share.", exact().split.problem?.invoke(EnglishResources))
        assertEquals("£6.00 left to assign.", exact(ME to "4").split.problem?.invoke(EnglishResources))
        assertEquals("£1.00 over total.", exact(ME to "4", MEGAN to "7").split.problem?.invoke(EnglishResources))
        assertNull(exact(ME to "4", MEGAN to "7").operation)
        assertEquals(
            SplitSpec.Exact(listOf(ExactShare(ME, 400), ExactShare(MEGAN, 600))),
            exact(ME to "4", MEGAN to "6").added()?.split,
        )
    }

    @Test
    fun weighsSharesAndPercentages() {
        fun shares(megan: String) = form("9", SplitMode.Shares) { copy(shares = shares + (MEGAN to megan)) }
        assertEquals(mapOf(ME to 300L, MEGAN to 600L), shares("2").split.amounts)
        assertNull(shares("1.5").operation)

        assertEquals(mapOf(ME to 500L, MEGAN to 500L), form("10", SplitMode.Percent).split.amounts)
        fun percent(mine: String, megans: String) =
            form("10", SplitMode.Percent) { copy(percents = mapOf(ME to mine, MEGAN to megans)) }
        assertEquals("16.66% left to reach 100%.", percent("33.34", "50").split.problem?.invoke(EnglishResources))
        assertEquals(mapOf(ME to 333L, MEGAN to 667L), percent("33.34", "66.66").split.amounts)
    }

    @Test
    fun convertsAtTheDaysRateOnlyForItsDay() {
        val rate = DayRate("2026-12-04", "EUR", "GBP", "0.9", rateDate = "2026-12-03")
        fun foreign(currency: String, day: String, rate: DayRate?) =
            form("100", rate = rate) { copy(currency = currency, day = day) }

        val estimated = foreign("EUR", "2026-12-04", null)
        assertEquals(8500L, estimated.baseMinor)
        assertTrue(estimated.conversionNote?.invoke(EnglishResources).orEmpty().endsWith("estimated rate"))
        val official = foreign("EUR", "2026-12-04", rate)
        assertEquals(9000L, official.baseMinor)
        assertEquals("≈ £90.00 in group currency · ECB rate for 3 Dec", official.conversionNote?.invoke(EnglishResources))
        assertNotNull(official.added()?.dayRate)
        val otherDay = foreign("EUR", "2026-12-05", rate)
        assertEquals(8500L, otherDay.baseMinor)
        assertNull(otherDay.added()?.dayRate)
        assertEquals(50L, foreign("JPY", "2026-12-05", rate).baseMinor)
        assertNull(foreign("USD", "2026-12-05", rate).operation)
    }

    @Test
    fun editingKeepsTheTotalUntilTheAmountChanges() {
        val entry = expense(ME to 400, MEGAN to 400, amount = 1000, currency = "EUR", base = 800)
        val rate = DayRate("2026-12-04", "EUR", "GBP", "0.9", rateDate = "2026-12-04")
        val fields = ExpenseFields.of(trip, entry)
        assertEquals(SplitMode.Equal, fields.mode)
        val unchanged = ExpenseForm(trip, entry, null, fields, rate)
        assertEquals(800L, unchanged.baseMinor)
        assertNull((unchanged.operation as Operation.UpdateExpense).dayRate)
        assertEquals(1800L, ExpenseForm(trip, entry, null, fields.copy(amount = "20"), rate).baseMinor)
    }

    @Test
    fun editingKeepsUnequalAndFormerMembersShares() {
        val unequal = ExpenseFields.of(trip, expense(ME to 300, MEGAN to 700))
        assertEquals(SplitMode.Exact, unequal.mode)
        assertEquals(mapOf(ME to "3.00", MEGAN to "7.00"), unequal.exact)

        val entry = expense(ME to 500, DOM to 500)
        val withFormer = ExpenseForm(trip, entry, null, ExpenseFields.of(trip, entry))
        assertEquals(listOf(ME, MEGAN, DOM), withFormer.people.map { it.id })
        assertEquals(SplitSpec.Equal(listOf(ME, DOM)), (withFormer.operation as Operation.UpdateExpense).split)
    }

    @Test
    fun receiptsShareTaxAndConvertToTheGroupsCurrency() {
        val entry = expense(ME to 1000, amount = 1250, currency = "EUR", base = 1000)
        val empty = ReceiptForm.of(entry)
        assertEquals("Add at least one receipt item.", empty.result(entry).problem?.invoke(EnglishResources))
        assertNull(empty.adding("Pizza", "-1", entry, trip.members))
        val items = empty.adding(" Pizza ", "10", entry, trip.members)!!
            .adding("Wine", "10", entry, trip.members)!!
            .items
        val form = empty.copy(items = listOf(items[0], items[1].copy(assignedTo = listOf(MEGAN))), tax = "5")
        val result = form.result(entry).split!!
        assertEquals(2500L, result.totalMinor)
        assertEquals(mapOf(ME to 500L, MEGAN to 1500L), result.shares)
        assertEquals(listOf("Pizza", "Wine"), result.operation.items.map { it.name })

        assertNull(form.copy(discount = "100").result(entry).split)
        assertNull(form.copy(items = items.map { it.copy(assignedTo = emptyList()) }).result(entry).split)
    }

    @Test
    fun readsInviteLinksAndCodes() {
        listOf("join/AB-12", "#/join/AB-12", "join/AB-12/", "join/AB-12?utm_source=chat").forEach {
            assertEquals("AB-12", InviteLink.code(" https://x.example/$it "))
        }
        assertEquals("AB-12", InviteLink.code(InviteLink.url("AB-12", "https://x.example")))
        assertEquals("AB12", InviteLink.code("AB12"))
        listOf("", "https://x.example/", "https://x.example/join/", "two words")
            .forEach { assertNull(it, InviteLink.code(it)) }
    }

    @Test
    fun matchesSplitwiseNames() {
        val members = listOf(member(ME, "Joshua Gawley"), member(MEGAN, "Megan S"), member(DOM, "Dom K"))
        val names = listOf("megan jones", "Joshua Gawley", "D")
        assertEquals(listOf(MEGAN, ME, DOM), suggestMembers(names, members))
        assertEquals(listOf(null, null), suggestMembers(listOf("A", "B"), members))
    }

    @Test
    fun paysInTheDirectionOfTheDebt() {
        val owe = BreakdownLine(MEGAN, "Megan", Impact.Debt, 5)
        assertEquals(Payment(ME, MEGAN, 5), trip.payment(owe, 5))
        assertEquals(Payment(MEGAN, ME, 5), trip.payment(owe.copy(direction = Impact.Credit), 5))
    }

    @Test
    fun amountFieldsReadBackWhatTheyShow() {
        listOf(Triple(5L, 2, "0.05"), Triple(1640L, 0, "1640"), Triple(1234L, 3, "1.234")).forEach { (minor, exponent, text) ->
            assertEquals(text, Money.input(minor, exponent))
            assertEquals(minor, Money.parse(text, exponent))
        }
        assertEquals(0L, Money.parseOrZero("", 2))
        assertNull(Money.parseOrZero("x", 2))
    }

    @Test
    fun encodesOperationsAsTheCoreReadsThem() {
        fun json(operation: Operation) = CoreJson.encodeToString(Operation.serializer(), operation)
        val expense = form("10") { copy(day = "2026-12-04") }.operation!!
        assertEquals(
            """{"op":"recordExpense","groupId":"g","paidBy":"$ME","description":"Lunch","amountMinor":1000,""" +
                """"currency":"GBP","occurredOn":"2026-12-04",""" +
                """"split":{"mode":"equal","participants":["$ME","$MEGAN"]}}""",
            json(expense),
        )
        assertEquals("""{"op":"exportAccountData"}""", json(Operation.ExportAccountData))
    }
}
