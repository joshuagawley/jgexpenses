package com.jgexpenses.ui

import android.app.UiModeManager
import android.os.Build
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.jgexpenses.design.generated.DesignTokens
import com.jgexpenses.model.Impact

/** Semantic colours that Material has no role for. */
@Immutable
data class LedgerColors(
    val credit: Color,
    val debt: Color,
    val settled: Color,
    val pending: Color,
    val actionPrimary: Color,
    val textInverse: Color,
    val textLink: Color,
    val textTertiary: Color,
    val surfaceCard: Color,
    val surfaceSubtle: Color,
    val surfaceBorder: Color,
    val surfaceHairline: Color,
    val actionSecondaryBg: Color,
    val actionSecondaryBorder: Color,
    val bankPrivateAccent: Color,
    val bankPrivateBg: Color,
    val bankPrivateBorder: Color,
    val syncSynced: Color,
    val syncSyncedBg: Color,
    val syncSyncedBorder: Color,
    val syncPending: Color,
    val syncPendingBg: Color,
    val syncPendingBorder: Color,
    val syncError: Color,
    val syncErrorBg: Color,
    val syncErrorBorder: Color,
) {
    fun of(impact: Impact) = when (impact) {
        Impact.Credit -> credit
        Impact.Debt -> debt
        Impact.Settled -> settled
    }
}

internal val Light = LedgerColors(
    credit = DesignTokens.moneyCredit,
    debt = DesignTokens.moneyDebt,
    settled = DesignTokens.textSecondary,
    pending = DesignTokens.syncPending,
    actionPrimary = DesignTokens.actionPrimary,
    textInverse = DesignTokens.textInverse,
    textLink = DesignTokens.textLink,
    textTertiary = DesignTokens.textTertiary,
    surfaceCard = DesignTokens.surfaceCard,
    surfaceSubtle = DesignTokens.surfaceSubtle,
    surfaceBorder = DesignTokens.surfaceBorder,
    surfaceHairline = DesignTokens.surfaceHairline,
    actionSecondaryBg = DesignTokens.actionSecondaryBg,
    actionSecondaryBorder = DesignTokens.actionSecondaryBorder,
    bankPrivateAccent = DesignTokens.bankPrivateAccent,
    bankPrivateBg = DesignTokens.bankPrivateBg,
    bankPrivateBorder = DesignTokens.bankPrivateBorder,
    syncSynced = DesignTokens.syncSynced,
    syncSyncedBg = DesignTokens.syncSyncedBg,
    syncSyncedBorder = DesignTokens.syncSyncedBorder,
    syncPending = DesignTokens.syncPending,
    syncPendingBg = DesignTokens.syncPendingBg,
    syncPendingBorder = DesignTokens.syncPendingBorder,
    syncError = DesignTokens.syncError,
    syncErrorBg = DesignTokens.syncErrorBg,
    syncErrorBorder = DesignTokens.syncErrorBorder,
)

internal val Dark = LedgerColors(
    credit = DesignTokens.Dark.moneyCredit,
    debt = DesignTokens.Dark.moneyDebt,
    settled = DesignTokens.Dark.textSecondary,
    pending = DesignTokens.Dark.syncPending,
    actionPrimary = DesignTokens.Dark.actionPrimary,
    textInverse = DesignTokens.Dark.textInverse,
    textLink = DesignTokens.Dark.textLink,
    textTertiary = DesignTokens.Dark.textTertiary,
    surfaceCard = DesignTokens.Dark.surfaceCard,
    surfaceSubtle = DesignTokens.Dark.surfaceSubtle,
    surfaceBorder = DesignTokens.Dark.surfaceBorder,
    surfaceHairline = DesignTokens.Dark.surfaceHairline,
    actionSecondaryBg = DesignTokens.Dark.actionSecondaryBg,
    actionSecondaryBorder = DesignTokens.Dark.actionSecondaryBorder,
    bankPrivateAccent = DesignTokens.Dark.bankPrivateAccent,
    bankPrivateBg = DesignTokens.Dark.bankPrivateBg,
    bankPrivateBorder = DesignTokens.Dark.bankPrivateBorder,
    syncSynced = DesignTokens.Dark.syncSynced,
    syncSyncedBg = DesignTokens.Dark.syncSyncedBg,
    syncSyncedBorder = DesignTokens.Dark.syncSyncedBorder,
    syncPending = DesignTokens.Dark.syncPending,
    syncPendingBg = DesignTokens.Dark.syncPendingBg,
    syncPendingBorder = DesignTokens.Dark.syncPendingBorder,
    syncError = DesignTokens.Dark.syncError,
    syncErrorBg = DesignTokens.Dark.syncErrorBg,
    syncErrorBorder = DesignTokens.Dark.syncErrorBorder,
)

internal val LightContrast = Light.copy(
    credit = DesignTokens.LightContrast.moneyCredit,
    debt = DesignTokens.LightContrast.moneyDebt,
    settled = DesignTokens.LightContrast.textSecondary,
    pending = DesignTokens.LightContrast.syncPending,
    actionPrimary = DesignTokens.LightContrast.actionPrimary,
    textLink = DesignTokens.LightContrast.textLink,
    bankPrivateAccent = DesignTokens.LightContrast.bankPrivateAccent,
    syncSynced = DesignTokens.LightContrast.syncSynced,
    surfaceBorder = DesignTokens.LightContrast.surfaceBorder,
    surfaceHairline = DesignTokens.LightContrast.surfaceHairline,
    actionSecondaryBorder = DesignTokens.LightContrast.actionSecondaryBorder,
    syncPending = DesignTokens.LightContrast.syncPending,
    syncError = DesignTokens.LightContrast.syncError,
)

internal val DarkContrast = Dark.copy(
    credit = DesignTokens.DarkContrast.moneyCredit,
    debt = DesignTokens.DarkContrast.moneyDebt,
    settled = DesignTokens.DarkContrast.textSecondary,
    pending = DesignTokens.DarkContrast.syncPending,
    actionPrimary = DesignTokens.DarkContrast.actionPrimary,
    textLink = DesignTokens.DarkContrast.textLink,
    bankPrivateAccent = DesignTokens.DarkContrast.bankPrivateAccent,
    syncSynced = DesignTokens.DarkContrast.syncSynced,
    surfaceBorder = DesignTokens.DarkContrast.surfaceBorder,
    surfaceHairline = DesignTokens.DarkContrast.surfaceHairline,
    actionSecondaryBorder = DesignTokens.DarkContrast.actionSecondaryBorder,
    syncPending = DesignTokens.DarkContrast.syncPending,
    syncError = DesignTokens.DarkContrast.syncError,
)

val LocalLedgerColors = staticCompositionLocalOf { Light }

internal val LightScheme = lightColorScheme(
    primary = DesignTokens.actionPrimary,
    onPrimary = DesignTokens.textInverse,
    secondary = DesignTokens.actionPrimary,
    onSecondary = DesignTokens.textInverse,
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
    onError = DesignTokens.textInverse,
    inverseSurface = DesignTokens.surfacePopover,
    inverseOnSurface = DesignTokens.Dark.textPrimary,
    inversePrimary = DesignTokens.Dark.textLink,
)

/**
 * Material also draws text, focus outlines and ticks in `primary`, and the dark action fill is too
 * dark for those. Filled controls take the action colours from [primaryButtonColors] instead.
 */
internal val DarkScheme = darkColorScheme(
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

internal val LightContrastScheme = LightScheme.copy(
    primary = DesignTokens.LightContrast.actionPrimary,
    secondary = DesignTokens.LightContrast.actionPrimary,
    onSecondaryContainer = DesignTokens.LightContrast.textLink,
    onSurfaceVariant = DesignTokens.LightContrast.textSecondary,
    outline = DesignTokens.LightContrast.surfaceInputBorder,
    outlineVariant = DesignTokens.LightContrast.surfaceBorder,
    error = DesignTokens.LightContrast.syncError,
)

internal val DarkContrastScheme = DarkScheme.copy(
    primary = DesignTokens.DarkContrast.textLink,
    secondary = DesignTokens.DarkContrast.textLink,
    onSecondaryContainer = DesignTokens.DarkContrast.textLink,
    onSurfaceVariant = DesignTokens.DarkContrast.textSecondary,
    outline = DesignTokens.DarkContrast.surfaceInputBorder,
    outlineVariant = DesignTokens.DarkContrast.surfaceBorder,
    error = DesignTokens.DarkContrast.syncError,
    inversePrimary = DesignTokens.DarkContrast.textLink,
)

@Composable
fun isHighContrast(): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return false
    val context = LocalContext.current
    val manager = remember(context) { context.getSystemService(UiModeManager::class.java) }
    var highContrast by remember(manager) { mutableStateOf((manager?.contrast ?: 0f) >= 0.5f) }
    DisposableEffect(manager) {
        if (manager == null) return@DisposableEffect onDispose {}
        val listener = UiModeManager.ContrastChangeListener { contrast ->
            highContrast = contrast >= 0.5f
        }
        manager.addContrastChangeListener(context.mainExecutor, listener)
        onDispose { manager.removeContrastChangeListener(listener) }
    }
    return highContrast
}

@Composable
fun AppTheme(
    dark: Boolean = isSystemInDarkTheme(),
    highContrast: Boolean = isHighContrast(),
    content: @Composable () -> Unit,
) {
    val ledgerColors = when {
        dark && highContrast -> DarkContrast
        dark -> Dark
        highContrast -> LightContrast
        else -> Light
    }
    val colorScheme = when {
        dark && highContrast -> DarkContrastScheme
        dark -> DarkScheme
        highContrast -> LightContrastScheme
        else -> LightScheme
    }
    CompositionLocalProvider(LocalLedgerColors provides ledgerColors) {
        MaterialTheme(colorScheme = colorScheme, content = content)
    }
}

@Composable
fun primaryButtonColors() = ButtonDefaults.buttonColors(
    containerColor = LocalLedgerColors.current.actionPrimary,
    contentColor = LocalLedgerColors.current.textInverse,
)

@Composable
fun secondaryButtonColors() = ButtonDefaults.outlinedButtonColors(
    containerColor = LocalLedgerColors.current.actionSecondaryBg,
    contentColor = MaterialTheme.colorScheme.onSurface,
)

@Composable
fun secondaryButtonBorder(enabled: Boolean = true) = BorderStroke(
    1.dp,
    if (enabled) LocalLedgerColors.current.actionSecondaryBorder else LocalLedgerColors.current.surfaceHairline,
)
