import SwiftUI

/// Semantic colours that follow the system appearance and its Increase Contrast setting.
enum Theme {
    private typealias Light = DesignTokens
    private typealias Dark = DesignTokens.Dark
    private typealias LightMore = DesignTokens.LightContrast
    private typealias DarkMore = DesignTokens.DarkContrast

    static let canvas = adaptive(Light.surfaceCanvas, Dark.surfaceCanvas)
    static let card = adaptive(Light.surfaceCard, Dark.surfaceCard)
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
    /// Text on a filled action button.
    static let textInverse = adaptive(Light.textInverse, Dark.textInverse)
    static let pending = adaptive(
        Light.syncPending, Dark.syncPending, more: LightMore.syncPending, DarkMore.syncPending)
    static let error = adaptive(
        Light.syncError, Dark.syncError, more: LightMore.syncError, DarkMore.syncError)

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
