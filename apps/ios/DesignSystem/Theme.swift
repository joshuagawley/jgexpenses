import SwiftUI

/// Semantic colours that follow the system appearance and its Increase Contrast setting.
enum Theme {
    private typealias Light = DesignTokens
    private typealias Dark = DesignTokens.Dark
    private typealias LightMore = DesignTokens.LightContrast
    private typealias DarkMore = DesignTokens.DarkContrast

    static let canvas = adaptive(Light.surfaceCanvas, Dark.surfaceCanvas)
    static let card = adaptive(Light.surfaceCard, Dark.surfaceCard)
    static let subtle = adaptive(Light.surfaceSubtle, Dark.surfaceSubtle)
    static let border = adaptive(
        Light.surfaceBorder, Dark.surfaceBorder,
        more: LightMore.surfaceBorder, DarkMore.surfaceBorder)
    static let hairline = adaptive(
        Light.surfaceHairline, Dark.surfaceHairline,
        more: LightMore.surfaceHairline, DarkMore.surfaceHairline)
    static let action = adaptive(
        Light.actionPrimary, Dark.actionPrimary, more: LightMore.actionPrimary, DarkMore.actionPrimary)
    static let link = adaptive(
        Light.textLink, Dark.textLink, more: LightMore.textLink, DarkMore.textLink)
    /// Over the card of the row whose details are shown beside the list. Any stronger, and the credit
    /// colour would be too hard to read on it.
    static let selection = link.opacity(0.08)
    static let textPrimary = adaptive(Light.textPrimary, Dark.textPrimary)
    static let textSecondary = adaptive(
        Light.textSecondary, Dark.textSecondary,
        more: LightMore.textSecondary, DarkMore.textSecondary)
    static let textTertiary = adaptive(Light.textTertiary, Dark.textTertiary)
    /// Text on a filled action button.
    static let textInverse = adaptive(Light.textInverse, Dark.textInverse)
    static let bankPrivateAccent = adaptive(
        Light.bankPrivateAccent, Dark.bankPrivateAccent,
        more: LightMore.bankPrivateAccent, DarkMore.bankPrivateAccent)
    static let bankPrivateBg = adaptive(Light.bankPrivateBg, Dark.bankPrivateBg)
    static let bankPrivateBorder = adaptive(Light.bankPrivateBorder, Dark.bankPrivateBorder)
    static let syncSynced = adaptive(
        Light.syncSynced, Dark.syncSynced, more: LightMore.syncSynced, DarkMore.syncSynced)
    static let syncSyncedBg = adaptive(Light.syncSyncedBg, Dark.syncSyncedBg)
    static let syncSyncedBorder = adaptive(Light.syncSyncedBorder, Dark.syncSyncedBorder)
    static let pending = adaptive(
        Light.syncPending, Dark.syncPending, more: LightMore.syncPending, DarkMore.syncPending)
    static let syncPendingBg = adaptive(Light.syncPendingBg, Dark.syncPendingBg)
    static let syncPendingBorder = adaptive(Light.syncPendingBorder, Dark.syncPendingBorder)
    static let error = adaptive(
        Light.syncError, Dark.syncError, more: LightMore.syncError, DarkMore.syncError)
    static let syncErrorBg = adaptive(Light.syncErrorBg, Dark.syncErrorBg)
    static let syncErrorBorder = adaptive(Light.syncErrorBorder, Dark.syncErrorBorder)

    private static let credit = adaptive(
        Light.moneyCredit, Dark.moneyCredit, more: LightMore.moneyCredit, DarkMore.moneyCredit)
    private static let debt = adaptive(
        Light.moneyDebt, Dark.moneyDebt, more: LightMore.moneyDebt, DarkMore.moneyDebt)

    static func money(_ impact: Impact) -> Color {
        switch impact {
        case .credit: credit
        case .debt: debt
        case .settled: textSecondary
        }
    }

    static func edgeRule(_ impact: Impact) -> Color {
        switch impact {
        case .credit: credit
        case .debt: debt
        case .settled: border
        }
    }

    private static func adaptive(_ light: Color, _ dark: Color) -> Color {
        adaptive(light, dark, more: light, dark)
    }

    private static func adaptive(
        _ light: Color, _ dark: Color, more lightMore: Color, _ darkMore: Color
    ) -> Color {
        let (light, dark) = (UIColor(light), UIColor(dark))
        let (lightMore, darkMore) = (UIColor(lightMore), UIColor(darkMore))
        return Color(
            uiColor: UIColor {
                let isDark = $0.userInterfaceStyle == .dark
                if $0.accessibilityContrast == .high { return isDark ? darkMore : lightMore }
                return isDark ? dark : light
            })
    }
}
