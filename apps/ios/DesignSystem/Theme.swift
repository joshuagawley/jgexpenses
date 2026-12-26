import SwiftUI

/// Semantic colours that follow the system appearance.
enum Theme {
    private typealias Light = DesignTokens
    private typealias Dark = DesignTokens.Dark

    static let canvas = adaptive(Light.surfaceCanvas, Dark.surfaceCanvas)
    static let card = adaptive(Light.surfaceCard, Dark.surfaceCard)
    static let action = adaptive(Light.actionPrimary, Dark.actionPrimary)
    static let link = adaptive(Light.textLink, Dark.textLink)
    /// Behind the row whose details are shown beside the list.
    static let selection = link.opacity(0.16)
    static let textPrimary = adaptive(Light.textPrimary, Dark.textPrimary)
    static let textSecondary = adaptive(Light.textSecondary, Dark.textSecondary)
    /// Text on a filled action button.
    static let textInverse = adaptive(Light.textInverse, Dark.textInverse)
    static let pending = adaptive(Light.syncPending, Dark.syncPending)
    static let error = adaptive(Light.syncError, Dark.syncError)

    static func money(_ impact: Impact) -> Color {
        switch impact {
        case .credit: adaptive(Light.moneyCredit, Dark.moneyCredit)
        case .debt: adaptive(Light.moneyDebt, Dark.moneyDebt)
        case .settled: textSecondary
        }
    }

    private static func adaptive(_ light: Color, _ dark: Color) -> Color {
        let (light, dark) = (UIColor(light), UIColor(dark))
        return Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? dark : light })
    }
}
