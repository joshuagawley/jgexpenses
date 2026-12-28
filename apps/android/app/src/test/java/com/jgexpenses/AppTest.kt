package com.jgexpenses

import com.jgexpenses.model.AppModel
import com.jgexpenses.model.AuthMode
import com.jgexpenses.model.CoreJson
import com.jgexpenses.model.FailedItem
import com.jgexpenses.model.LedgerDate
import com.jgexpenses.model.Money
import com.jgexpenses.model.coreLabels
import com.jgexpenses.platform.Cipher
import com.jgexpenses.platform.DevicePlatform
import com.jgexpenses.platform.DeviceStorage
import com.jgexpenses.platform.mergeCookies
import com.jgexpenses.ui.initialsOf
import java.io.File
import java.util.Locale
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import uniffi.jgexpenses_core_uniffi.MobileApp

/** Stands in for the Android Keystore, which only exists on a device. */
private object Reversed : Cipher {
    override fun encrypt(plain: ByteArray) = plain.reversedArray()
    override fun decrypt(sealed: ByteArray) = sealed.reversedArray()
}

class AppTest {
    @Test
    fun allTextIsInTheResources() {
        val interpolation = Regex("""\$\{(?:[^{}]|\{[^{}]*\})*\}|\$\w+""")
        val comment = Regex("""/\*[\s\S]*?\*/|//.*""")
        val literal = Regex(""""((?:[^"\\\n]|\\.)*)"""")
        val reads = Regex("""^\p{Lu}\p{Ll}|\p{L} \p{L}""")
        // Names of failures, date patterns, and a message for developers.
        val internal = Regex("""\w+Error|[dMy, ]+|Problems are only read""")
        val sources = listOf("ui", "model")
            .flatMap { File("src/main/java/com/jgexpenses/$it").listFiles().orEmpty().toList() }
        assertTrue(sources.size > 15)
        val found = sources.flatMap { file ->
            val code = file.readText().replace(comment, "").replace(interpolation, "")
            literal.findAll(code).map { it.groupValues[1] }
                .filter { reads.containsMatchIn(it) && !internal.matches(it) }
                .map { "${file.name}: $it" }
        }
        assertEquals(emptyList<String>(), found)
    }

    @get:Rule val folder = TemporaryFolder()

    @Test
    fun parsesAmounts() {
        val valid = listOf(
            Triple("16.40", 2, 1640L), Triple("16.4", 2, 1640L), Triple("16", 2, 1600L),
            Triple(".5", 2, 50L), Triple("16,40", 2, 1640L), Triple("1640", 0, 1640L),
            Triple("1.234", 3, 1234L), Triple("1000000000", 2, 100_000_000_000L),
        )
        valid.forEach { (text, exponent, minor) -> assertEquals(text, minor, Money.parse(text, exponent)) }
        val invalid = listOf(
            "", ".", "0", "0.00", "-5", "1.234", "1.2.3", "1,234.50", "abc", "1000000000.01",
            "99999999999999999999",
        )
        invalid.forEach { assertNull(it, Money.parse(it, 2)) }
    }

    @Test
    fun formatsWithTheLedgersDecimalPlaces() {
        assertEquals("£35.46", Money.format(-3546, "GBP"))
        assertEquals("JP¥1,640", Money.format(1640, "JPY"))
        assertEquals("£0.7912", Money.formatRate("0.7912", "GBP"))
    }

    private fun inRegion(tag: String, check: () -> Unit) {
        val usual = Locale.getDefault()
        Locale.setDefault(Locale.forLanguageTag(tag))
        try {
            check()
        } finally {
            Locale.setDefault(usual)
        }
    }

    @Test
    fun formatsMoneyAsTheRegionDoes() {
        inRegion("en-US") {
            assertEquals("¥1,640", Money.format(1640, "JPY"))
            assertEquals("€1,234.50", Money.format(123_450, "EUR"))
        }
        inRegion("de-DE") {
            assertEquals("1.234,50\u00a0€", Money.format(123_450, "EUR"))
            assertEquals("0,7912\u00a0£", Money.formatRate("0.7912", "GBP"))
            assertEquals("16,40", Money.input(1640, 2))
        }
    }

    @Test
    fun amountFieldsReadBackWhatTheyShowInEveryRegion() {
        listOf("en-GB", "en-US", "de-DE", "fr-FR", "de-CH", "ar-EG", "fa-IR").forEach { tag ->
            inRegion(tag) {
                listOf(5L to 2, 123_450L to 2, 1640L to 0, 1234L to 3).forEach { (minor, exponent) ->
                    assertEquals(tag, minor, Money.parse(Money.input(minor, exponent), exponent))
                }
            }
        }
    }

    @Test
    fun ordersDatesAsTheRegionDoes() {
        inRegion("en-US") {
            val date = LedgerDate.of("2026-09-04")
            assertEquals(
                listOf("Sep 4", "Sep 4, 2026", "September 4, 2026", "September 2026"),
                listOf(date.dayMonth, date.short, date.long, date.monthYear),
            )
        }
        // Month names stay in the language of the rest of the text.
        inRegion("de-DE") { assertEquals("4 Oct 2026", LedgerDate.of("2026-10-04").short) }
    }

    @Test
    fun readsTheDayWithoutMovingItBetweenTimeZones() {
        val date = LedgerDate.of("2026-12-14T23:59:59Z")
        assertEquals(listOf("14", "Dec", "December 2026"), listOf(date.day, date.month, date.monthYear))
        assertEquals("4 September 2026", LedgerDate.of("2026-09-04").long)
        assertEquals("4 Sep 2026", LedgerDate.of("2026-09-04").short)
        assertEquals("—", LedgerDate.of("nonsense").monthYear)
    }

    @Test
    fun mergesReplacesAndDropsCookies() {
        val first = mergeCookies(
            null,
            listOf("__Secure-a.token=x%2By; Path=/; Secure; HttpOnly", "b=1; Path=/"),
        )
        assertEquals("__Secure-a.token=x%2By; b=1", first)
        assertEquals("__Secure-a.token=x%2By; b=2", mergeCookies(first, listOf("b=2; Path=/")))
        assertEquals("b=1", mergeCookies(first, listOf("__Secure-a.token=; Path=/; Max-Age=0")))
        assertNull(mergeCookies("b=1", listOf("b=; Max-Age=0; Path=/")))
    }

    @Test
    fun storageEncryptsTheSession() {
        val storage = DeviceStorage(folder.root, Reversed)
        storage.set("jgexpenses:v4:me:groups", "[]")
        storage.set(DeviceStorage.SESSION_KEY, "secret")

        assertEquals("[]", storage.get("jgexpenses:v4:me:groups"))
        assertEquals("secret", storage.get(DeviceStorage.SESSION_KEY))
        assertFalse(folder.root.listFiles().orEmpty().any { "secret" in it.readText() })

        storage.remove(DeviceStorage.SESSION_KEY)
        storage.remove("never saved")
        assertNull(storage.get(DeviceStorage.SESSION_KEY))
    }

    @Test
    fun derivesMemberInitials() {
        assertEquals("?", initialsOf("   "))
        assertEquals("ME", initialsOf("Megan"))
        assertEquals("JG", initialsOf("Joshua Gawley"))
        assertEquals("JS", initialsOf("  Jane  Anne  Smith "))
    }

    @Test
    fun wordsWhatTheCoreReports() {
        fun reason(problem: String) = CoreJson.decodeFromString<FailedItem>(
            """{"eventId": "e", "groupId": "g", "groupName": "Trip", "summary": "Lunch", "problem": $problem}""",
        ).reason(EnglishResources)

        assertEquals("You are not a member of this group.", reason("""{"code": "notAMember"}"""))
        assertEquals(
            "There is no exchange rate from EUR to GBP.",
            reason("""{"code": "noExchangeRate", "from": "EUR", "to": "GBP"}"""),
        )
        assertEquals(
            "Receipt file must be between 1 byte and 8 MB.",
            reason("""{"code": "receiptSize", "maxMb": 8}"""),
        )
        assertEquals("The server did not accept this change.", reason("null"))
        assertEquals("The server did not accept this change.", reason("""{"code": "fromTheFuture"}"""))
    }

    @Test
    fun aFirstLaunchOfflineAsksTheUserToSignIn() = runBlocking {
        val model = launch()

        model.becameActive()
        assertEquals(AuthMode.Unauthenticated, model.state.value.workspace?.auth?.mode)
        assertNull(model.state.value.failure)

        assertFalse(model.sendCode("a@example.com"))
        assertTrue(model.state.value.failure?.invoke(EnglishResources).orEmpty().contains("connection"))
    }

    @Test
    fun keepsAnOpenedInviteUntilItIsAnswered() {
        val model = launch()
        model.open("https://x.example/settings")
        assertNull(model.state.value.pendingInvite)
        model.open("https://x.example/join/AB-12")
        assertEquals("AB-12", model.state.value.pendingInvite)

        val relaunched = launch()
        assertEquals("AB-12", relaunched.state.value.pendingInvite)
        relaunched.closeInvite()
        assertNull(launch().state.value.pendingInvite)
    }

    /** The app as it starts with what is saved in [folder], without a connection. */
    private fun launch(): AppModel {
        val storage = DeviceStorage(folder.root, Reversed)
        return AppModel(MobileApp(DevicePlatform("http://127.0.0.1:9", storage), coreLabels(EnglishResources)), storage)
    }
}
