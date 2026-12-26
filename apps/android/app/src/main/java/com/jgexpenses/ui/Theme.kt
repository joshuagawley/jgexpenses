package com.jgexpenses.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import com.jgexpenses.design.generated.DesignTokens
import com.jgexpenses.model.Impact

/** Semantic colours that Material has no role for. */
@Immutable
data class LedgerColors(val credit: Color, val debt: Color, val settled: Color, val pending: Color) {
    fun of(impact: Impact) = when (impact) {
        Impact.Credit -> credit
        Impact.Debt -> debt
        Impact.Settled -> settled
    }
}

private val Light = LedgerColors(
    DesignTokens.moneyCredit, DesignTokens.moneyDebt, DesignTokens.textSecondary, DesignTokens.syncPending,
)
private val Dark = LedgerColors(
    DesignTokens.Dark.moneyCredit,
    DesignTokens.Dark.moneyDebt,
    DesignTokens.Dark.textSecondary,
    DesignTokens.Dark.syncPending,
)

val LocalLedgerColors = staticCompositionLocalOf { Light }

private val LightScheme = lightColorScheme(
    primary = DesignTokens.actionPrimary,
    onPrimary = Color.White,
    secondary = DesignTokens.actionPrimary,
    onSecondary = Color.White,
    secondaryContainer = DesignTokens.surfaceSubtle,
    onSecondaryContainer = DesignTokens.actionPrimary,
    background = DesignTokens.surfaceCanvas,
    onBackground = DesignTokens.textPrimary,
    surface = DesignTokens.surfaceCanvas,
    onSurface = DesignTokens.textPrimary,
    surfaceVariant = DesignTokens.surfaceSubtle,
    onSurfaceVariant = DesignTokens.textSecondary,
    surfaceContainer = DesignTokens.surfaceCard,
    surfaceContainerLow = DesignTokens.surfaceCanvas,
    surfaceContainerHigh = DesignTokens.surfaceCard,
    surfaceContainerHighest = DesignTokens.surfaceSubtle,
    outline = DesignTokens.surfaceInputBorder,
    outlineVariant = DesignTokens.surfaceBorder,
    error = DesignTokens.syncError,
    onError = Color.White,
    inverseSurface = DesignTokens.surfacePopover,
    inverseOnSurface = DesignTokens.Dark.textPrimary,
    inversePrimary = DesignTokens.Dark.textLink,
)

private val DarkScheme = darkColorScheme(
    primary = DesignTokens.Dark.textLink,
    onPrimary = DesignTokens.Dark.surfaceCanvas,
    secondary = DesignTokens.Dark.textLink,
    onSecondary = DesignTokens.Dark.surfaceCanvas,
    secondaryContainer = DesignTokens.Dark.surfaceSubtle,
    onSecondaryContainer = DesignTokens.Dark.textLink,
    background = DesignTokens.Dark.surfaceCanvas,
    onBackground = DesignTokens.Dark.textPrimary,
    surface = DesignTokens.Dark.surfaceCanvas,
    onSurface = DesignTokens.Dark.textPrimary,
    surfaceVariant = DesignTokens.Dark.surfaceSubtle,
    onSurfaceVariant = DesignTokens.Dark.textSecondary,
    surfaceContainer = DesignTokens.Dark.surfaceCard,
    surfaceContainerLow = DesignTokens.Dark.surfaceCanvas,
    surfaceContainerHigh = DesignTokens.Dark.surfaceCard,
    surfaceContainerHighest = DesignTokens.Dark.surfaceSubtle,
    outline = DesignTokens.Dark.surfaceInputBorder,
    outlineVariant = DesignTokens.Dark.surfaceBorder,
    error = DesignTokens.Dark.syncError,
    onError = DesignTokens.Dark.surfaceCanvas,
    inverseSurface = DesignTokens.Dark.surfacePopover,
    inverseOnSurface = DesignTokens.Dark.textPrimary,
    inversePrimary = DesignTokens.Dark.textLink,
)

enum class Appearance { System, Light, Dark }

@Composable
fun Appearance.isDark() = when (this) {
    Appearance.System -> isSystemInDarkTheme()
    Appearance.Light -> false
    Appearance.Dark -> true
}

@Composable
fun AppTheme(dark: Boolean, content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalLedgerColors provides if (dark) Dark else Light) {
        MaterialTheme(colorScheme = if (dark) DarkScheme else LightScheme, content = content)
    }
}
