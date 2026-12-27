package com.jgexpenses

import com.jgexpenses.model.AppModel
import com.jgexpenses.model.AuthMode
import com.jgexpenses.model.LedgerDate
import com.jgexpenses.model.Money
import com.jgexpenses.platform.Cipher
import com.jgexpenses.platform.DevicePlatform
import com.jgexpenses.platform.DeviceStorage
import com.jgexpenses.platform.mergeCookies
import com.jgexpenses.ui.initialsOf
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
    }

    @Test
    fun readsTheDayWithoutMovingItBetweenTimeZones() {
        assertEquals(LedgerDate("14", "Dec", "December 2026"), LedgerDate.of("2026-12-14T23:59:59Z"))
        assertEquals("04 Sep 2026", LedgerDate.of("2026-09-04").short)
        assertEquals("Unknown", LedgerDate.of("nonsense").monthYear)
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

    /** Runs the real Rust core through its Kotlin binding, against a port nothing listens on. */
    @Test
    fun aFirstLaunchOfflineAsksTheUserToSignIn() = runBlocking {
        val storage = DeviceStorage(folder.root, Reversed)
        val model = AppModel(MobileApp(DevicePlatform("http://127.0.0.1:9", storage)))

        model.becameActive()
        assertEquals(AuthMode.Unauthenticated, model.state.value.workspace?.auth?.mode)
        assertNull(model.state.value.failure)

        assertFalse(model.sendCode("a@example.com"))
        assertTrue(model.state.value.failure.orEmpty().contains("connection"))
    }
}
