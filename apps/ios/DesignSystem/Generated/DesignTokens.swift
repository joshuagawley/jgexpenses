//
// DesignTokens.swift
//
// Do not edit directly, this file was auto-generated from design/tokens/*.tokens.json.

import SwiftUI

public enum DesignTokens {
    public static let actionPrimary = Color(red: 0.118, green: 0.227, blue: 0.541, opacity: 1) /** Primary CTA fill */
    public static let actionPrimaryHover = Color(red: 0.090, green: 0.180, blue: 0.431, opacity: 1) /** Primary CTA hover state */
    public static let actionSecondaryBg = Color(red: 1.000, green: 1.000, blue: 1.000, opacity: 1) /** Secondary outlined button surface */
    public static let actionSecondaryBorder = Color(red: 0.796, green: 0.835, blue: 0.882, opacity: 1) /** Secondary button border */
    public static let bankPrivateAccent = Color(red: 0.012, green: 0.412, blue: 0.631, opacity: 1) /** Distinct visual accent for owner-private UK Bank inbox badges */
    public static let bankPrivateBg = Color(red: 0.878, green: 0.949, blue: 0.996, opacity: 1) /** Owner-private Bank inbox badge/pill tint fill */
    public static let bankPrivateBorder = Color(red: 0.729, green: 0.902, blue: 0.992, opacity: 1) /** Owner-private Bank inbox badge border */
    public static let focusRing = Color(red: 0.118, green: 0.227, blue: 0.541, opacity: 1) /** Visible keyboard focus indicator ring */
    public static let fontFamilySans = "Geist" /** Primary UI and tabular numeral typeface (offline-bundled via @fontsource-variable/geist, verified OpenType tnum) */
    public static let fontSizeBody = CGFloat(14.0) /** Desktop rows, card titles, buttons, and share amounts */
    public static let fontSizeDisplay = CGFloat(32.0) /** Hero balance figure (Desktop & Mobile) */
    public static let fontSizeIosBody = CGFloat(16.0) /** iOS row titles, amounts, and primary controls */
    public static let fontSizeIosDisplay = CGFloat(32.0) /** iOS hero balance figure */
    public static let fontSizeIosFootnote = CGFloat(13.0) /** iOS metadata, dates, labels, and section headers */
    public static let fontSizeIosLargeTitle = CGFloat(28.0) /** iOS screen title */
    public static let fontSizeSmall = CGFloat(12.0) /** Desktop labels, subtitles, dates, paid totals, and month dividers */
    public static let fontSizeTitle = CGFloat(20.0) /** Desktop page title (group name, All expenses, Bank inbox) */
    public static let moneyCredit = Color(red: 0.016, green: 0.471, blue: 0.341, opacity: 1) /** Amount owed to the current user or lent */
    public static let moneyDebt = Color(red: 0.745, green: 0.071, blue: 0.235, opacity: 1) /** Amount owed by a member or borrowed */
    public static let moneyNeutral = Color(red: 0.059, green: 0.090, blue: 0.165, opacity: 1) /** Neutral transaction total or settled state */
    public static let radiusLg = CGFloat(12.0)
    public static let radiusMd = CGFloat(8.0)
    public static let radiusPill = CGFloat(9999.0)
    public static let radiusSm = CGFloat(6.0)
    public static let spacingLg = CGFloat(24.0)
    public static let spacingMd = CGFloat(16.0)
    public static let spacingSm = CGFloat(8.0)
    public static let spacingSmMd = CGFloat(12.0)
    public static let spacingXl = CGFloat(32.0)
    public static let spacingXs = CGFloat(4.0)
    public static let spacingXxl = CGFloat(48.0)
    public static let surfaceBorder = Color(red: 0.886, green: 0.910, blue: 0.941, opacity: 1) /** Structural card and panel border */
    public static let surfaceCanvas = Color(red: 0.973, green: 0.980, blue: 0.988, opacity: 1) /** Primary app background (City Ledger Light) */
    public static let surfaceCard = Color(red: 1.000, green: 1.000, blue: 1.000, opacity: 1) /** Elevated card / ledger container surface */
    public static let surfaceHairline = Color(red: 0.945, green: 0.961, blue: 0.976, opacity: 1) /** Row divider hairline inside cards */
    public static let surfaceInput = Color(red: 1.000, green: 1.000, blue: 1.000, opacity: 1) /** Form input background */
    public static let surfaceInputBorder = Color(red: 0.392, green: 0.455, blue: 0.545, opacity: 1) /** Form field border, at least 3:1 on every surface */
    public static let surfacePopover = Color(red: 0.059, green: 0.090, blue: 0.165, opacity: 1) /** High-contrast hover/focus balance breakdown popover background */
    public static let surfaceSubtle = Color(red: 0.945, green: 0.961, blue: 0.976, opacity: 1) /** Subtle hover / active neutral surface fill */
    public static let syncError = Color(red: 0.745, green: 0.071, blue: 0.235, opacity: 1) /** Sync or validation error text */
    public static let syncErrorBg = Color(red: 1.000, green: 0.945, blue: 0.949, opacity: 1) /** Sync or validation error surface tint */
    public static let syncErrorBorder = Color(red: 0.996, green: 0.804, blue: 0.827, opacity: 1) /** Sync or validation error border */
    public static let syncPending = Color(red: 0.573, green: 0.251, blue: 0.055, opacity: 1) /** Unsynced outbox text and inline row indicator */
    public static let syncPendingBg = Color(red: 0.996, green: 0.953, blue: 0.780, opacity: 1) /** Unsynced pill tint fill */
    public static let syncPendingBorder = Color(red: 0.992, green: 0.902, blue: 0.541, opacity: 1) /** Unsynced pill border */
    public static let syncSynced = Color(red: 0.016, green: 0.471, blue: 0.341, opacity: 1) /** Synced status text and indicator */
    public static let syncSyncedBg = Color(red: 0.925, green: 0.992, blue: 0.961, opacity: 1) /** Synced pill tint fill */
    public static let syncSyncedBorder = Color(red: 0.655, green: 0.953, blue: 0.816, opacity: 1) /** Synced pill border */
    public static let textInverse = Color(red: 1.000, green: 1.000, blue: 1.000, opacity: 1) /** Text on primary solid action buttons and dark popovers */
    public static let textLink = Color(red: 0.118, green: 0.227, blue: 0.541, opacity: 1) /** Inline links and iOS navigation back/action labels */
    public static let textPlaceholder = Color(red: 0.392, green: 0.455, blue: 0.545, opacity: 1) /** Example text in an empty field */
    public static let textPrimary = Color(red: 0.059, green: 0.090, blue: 0.165, opacity: 1) /** Primary body and heading ink */
    public static let textSecondary = Color(red: 0.278, green: 0.333, blue: 0.412, opacity: 1) /** Muted metadata, dates, and labels */
    public static let textTertiary = Color(red: 0.200, green: 0.255, blue: 0.333, opacity: 1) /** Subordinate body text and neutral avatars */

    public enum Dark {
        public static let actionPrimary = Color(red: 0.310, green: 0.275, blue: 0.898, opacity: 1) /** Primary CTA fill */
        public static let actionPrimaryHover = Color(red: 0.263, green: 0.220, blue: 0.792, opacity: 1) /** Primary CTA hover state */
        public static let actionSecondaryBg = Color(red: 0.086, green: 0.110, blue: 0.173, opacity: 1) /** Secondary outlined button surface */
        public static let actionSecondaryBorder = Color(red: 0.169, green: 0.208, blue: 0.298, opacity: 1) /** Secondary button border */
        public static let bankPrivateAccent = Color(red: 0.220, green: 0.741, blue: 0.973, opacity: 1)
        public static let bankPrivateBg = Color(red: 0.047, green: 0.106, blue: 0.165, opacity: 1)
        public static let bankPrivateBorder = Color(red: 0.118, green: 0.227, blue: 0.373, opacity: 1)
        public static let focusRing = Color(red: 0.506, green: 0.549, blue: 0.973, opacity: 1)
        public static let moneyCredit = Color(red: 0.204, green: 0.827, blue: 0.600, opacity: 1) /** Amount owed to the current user or lent */
        public static let moneyDebt = Color(red: 0.984, green: 0.443, blue: 0.522, opacity: 1) /** Amount owed by a member or borrowed */
        public static let moneyNeutral = Color(red: 0.973, green: 0.980, blue: 0.988, opacity: 1) /** Neutral transaction total or settled state */
        public static let surfaceBorder = Color(red: 0.118, green: 0.141, blue: 0.200, opacity: 1) /** Structural card and panel border */
        public static let surfaceCanvas = Color(red: 0.035, green: 0.043, blue: 0.063, opacity: 1) /** Primary app background (Obsidian Precision Dark) */
        public static let surfaceCard = Color(red: 0.067, green: 0.082, blue: 0.125, opacity: 1) /** Elevated card / ledger container surface */
        public static let surfaceHairline = Color(red: 0.094, green: 0.118, blue: 0.173, opacity: 1) /** Row divider hairline inside cards */
        public static let surfaceInput = Color(red: 0.035, green: 0.043, blue: 0.063, opacity: 1) /** Form input background */
        public static let surfaceInputBorder = Color(red: 0.392, green: 0.455, blue: 0.545, opacity: 1) /** Form field border, at least 3:1 on every surface */
        public static let surfacePopover = Color(red: 0.106, green: 0.133, blue: 0.204, opacity: 1) /** Elevated hover/focus balance breakdown popover background */
        public static let surfaceSubtle = Color(red: 0.086, green: 0.110, blue: 0.173, opacity: 1) /** Subtle hover / active surface fill */
        public static let syncError = Color(red: 0.984, green: 0.443, blue: 0.522, opacity: 1)
        public static let syncErrorBg = Color(red: 0.176, green: 0.051, blue: 0.090, opacity: 1)
        public static let syncErrorBorder = Color(red: 0.533, green: 0.075, blue: 0.216, opacity: 1)
        public static let syncPending = Color(red: 0.961, green: 0.620, blue: 0.043, opacity: 1)
        public static let syncPendingBg = Color(red: 0.165, green: 0.122, blue: 0.043, opacity: 1)
        public static let syncPendingBorder = Color(red: 0.420, green: 0.278, blue: 0.051, opacity: 1)
        public static let syncSynced = Color(red: 0.204, green: 0.827, blue: 0.600, opacity: 1)
        public static let syncSyncedBg = Color(red: 0.051, green: 0.149, blue: 0.122, opacity: 1)
        public static let syncSyncedBorder = Color(red: 0.086, green: 0.306, blue: 0.231, opacity: 1)
        public static let textInverse = Color(red: 1.000, green: 1.000, blue: 1.000, opacity: 1) /** Text on primary solid action buttons */
        public static let textLink = Color(red: 0.506, green: 0.549, blue: 0.973, opacity: 1) /** Inline links and iOS navigation back/action labels */
        public static let textPlaceholder = Color(red: 0.580, green: 0.639, blue: 0.722, opacity: 1) /** Example text in an empty field */
        public static let textPrimary = Color(red: 0.973, green: 0.980, blue: 0.988, opacity: 1) /** Primary body and heading ink */
        public static let textSecondary = Color(red: 0.580, green: 0.639, blue: 0.722, opacity: 1) /** Muted metadata, dates, and labels */
        public static let textTertiary = Color(red: 0.796, green: 0.835, blue: 0.882, opacity: 1) /** Subordinate body text and neutral avatars */
    }

    public enum LightContrast {
        public static let actionPrimary = Color(red: 0.090, green: 0.180, blue: 0.431, opacity: 1) /** Primary CTA fill */
        public static let moneyCredit = Color(red: 0.024, green: 0.373, blue: 0.275, opacity: 1) /** Amount owed to the current user or lent */
        public static let moneyDebt = Color(red: 0.624, green: 0.071, blue: 0.224, opacity: 1) /** Amount owed by the current user or borrowed */
        public static let syncError = Color(red: 0.624, green: 0.071, blue: 0.224, opacity: 1) /** Sync or validation error text */
        public static let syncPending = Color(red: 0.471, green: 0.208, blue: 0.059, opacity: 1) /** Unsynced outbox text */
        public static let textLink = Color(red: 0.090, green: 0.180, blue: 0.431, opacity: 1) /** Inline links and action labels */
        public static let textSecondary = Color(red: 0.200, green: 0.255, blue: 0.333, opacity: 1) /** Muted metadata, dates, and labels */
    }

    public enum DarkContrast {
        public static let actionPrimary = Color(red: 0.263, green: 0.220, blue: 0.792, opacity: 1) /** Primary CTA fill */
        public static let moneyCredit = Color(red: 0.431, green: 0.906, blue: 0.718, opacity: 1) /** Amount owed to the current user or lent */
        public static let moneyDebt = Color(red: 0.992, green: 0.643, blue: 0.686, opacity: 1) /** Amount owed by the current user or borrowed */
        public static let syncError = Color(red: 0.992, green: 0.643, blue: 0.686, opacity: 1) /** Sync or validation error text */
        public static let syncPending = Color(red: 0.984, green: 0.749, blue: 0.141, opacity: 1) /** Unsynced outbox text */
        public static let textLink = Color(red: 0.647, green: 0.706, blue: 0.988, opacity: 1) /** Inline links and action labels */
        public static let textSecondary = Color(red: 0.796, green: 0.835, blue: 0.882, opacity: 1) /** Muted metadata, dates, and labels */
    }
}
