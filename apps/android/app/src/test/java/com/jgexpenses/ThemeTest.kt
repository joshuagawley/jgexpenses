package com.jgexpenses

import androidx.compose.material3.ColorScheme
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import com.jgexpenses.ui.Dark
import com.jgexpenses.ui.DarkContrast
import com.jgexpenses.ui.DarkContrastScheme
import com.jgexpenses.ui.DarkScheme
import com.jgexpenses.ui.LedgerColors
import com.jgexpenses.ui.Light
import com.jgexpenses.ui.LightContrast
import com.jgexpenses.ui.LightContrastScheme
import com.jgexpenses.ui.LightScheme
import org.junit.Assert.assertTrue
import org.junit.Test

class ThemeTest {
    private data class Theme(val name: String, val scheme: ColorScheme, val colors: LedgerColors, val needed: Float)

    private val themes = listOf(
        Theme("light", LightScheme, Light, AA),
        Theme("dark", DarkScheme, Dark, AA),
        Theme("light, increased contrast", LightContrastScheme, LightContrast, AAA),
        Theme("dark, increased contrast", DarkContrastScheme, DarkContrast, AAA),
    )

    /** Material draws text buttons, focused fields and the date picker's text in `primary`. */
    @Test
    fun primaryIsReadableAsText() = themes.forEach { (name, scheme, _, needed) ->
        val surfaces = listOf(
            scheme.surface, scheme.surfaceContainerLow, scheme.surfaceContainer, scheme.surfaceContainerHigh,
        )
        surfaces.forEach { check("$name: primary", scheme.primary, it, needed) }
        check("$name: onPrimary", scheme.onPrimary, scheme.primary, needed)
    }

    @Test
    fun filledControlsAndTintedPillsAreReadable() = themes.forEach { (name, _, colors, needed) ->
        check("$name: primary button", colors.textInverse, colors.actionPrimary, needed)
        check("$name: synced", colors.syncSynced, colors.syncSyncedBg, needed)
        check("$name: pending", colors.syncPending, colors.syncPendingBg, needed)
        check("$name: error", colors.syncError, colors.syncErrorBg, needed)
        check("$name: private", colors.bankPrivateAccent, colors.bankPrivateBg, needed)
    }

    private fun check(what: String, one: Color, other: Color, needed: Float) {
        val (darker, lighter) = listOf(one.luminance(), other.luminance()).sorted()
        val ratio = (lighter + 0.05f) / (darker + 0.05f)
        assertTrue("$what is $ratio:1, and needs $needed:1", ratio >= needed)
    }

    private companion object {
        const val AA = 4.5f
        const val AAA = 7f
    }
}
