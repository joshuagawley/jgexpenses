---
name: JGExpenses iOS
description: Native SwiftUI Ledger Paper design system for iPhone and iPad (generated from design/tokens/*.tokens.json).
colors:
  ledger-navy: "#1d3e8a"
  ledger-navy-hover: "#16306d"
  paper-canvas: "#f5f7fa"
  card-white: "#ffffff"
  paper-subtle: "#eef2f6"
  paper-border: "#dce3ec"
  paper-hairline: "#eef2f6"
  input-border: "#64748b"
  secondary-border: "#cbd5e1"
  popover-ink: "#0f172a"
  ink-primary: "#0f172a"
  ink-secondary: "#475569"
  ink-tertiary: "#334155"
  ink-placeholder: "#64748b"
  credit-teal: "#0a6c7d"
  debt-orange: "#b03a0c"
  sync-synced: "#047857"
  sync-synced-bg: "#ecfdf5"
  sync-synced-border: "#a7f3d0"
  sync-pending: "#92400e"
  sync-pending-bg: "#fef3c7"
  sync-pending-border: "#fde68a"
  sync-error: "#be123c"
  sync-error-bg: "#fff1f2"
  sync-error-border: "#fecdd3"
  bank-private: "#0369a1"
  bank-private-bg: "#e0f2fe"
  bank-private-border: "#bae6fd"
typography:
  display:
    fontFamily: "SF Pro, -apple-system, sans-serif"
    fontSize: "32pt"
    fontWeight: 700
    lineHeight: 1.15
    fontFeature: "\"tnum\", \"lnum\""
  title:
    fontFamily: "SF Pro, -apple-system, sans-serif"
    fontSize: "20pt"
    fontWeight: 700
    lineHeight: 1.25
  body:
    fontFamily: "SF Pro, -apple-system, sans-serif"
    fontSize: "17pt"
    fontWeight: 400
    lineHeight: 1.35
  small:
    fontFamily: "SF Pro, -apple-system, sans-serif"
    fontSize: "12pt"
    fontWeight: 500
    lineHeight: 1.3
rounded:
  sm: "6pt"
  md: "8pt"
  lg: "12pt"
  pill: "9999pt"
spacing:
  xs: "4pt"
  sm: "8pt"
  sm-md: "12pt"
  md: "16pt"
  lg: "24pt"
  xl: "32pt"
  xxl: "48pt"
components:
  button-primary:
    backgroundColor: "{colors.ledger-navy}"
    textColor: "{colors.card-white}"
    rounded: "{rounded.md}"
    height: "44pt"
  button-secondary:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.md}"
    height: "44pt"
  ledger-card:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.lg}"
    padding: "16pt"
  sync-pill-synced:
    backgroundColor: "{colors.sync-synced-bg}"
    textColor: "{colors.sync-synced}"
    rounded: "{rounded.pill}"
    padding: "4pt 8pt"
  bank-inbox-badge:
    backgroundColor: "{colors.bank-private-bg}"
    textColor: "{colors.bank-private}"
    rounded: "{rounded.pill}"
    padding: "4pt 8pt"
---

# Design System: JGExpenses iOS

## Overview

**Creative North Star: "Ledger Paper"**

JGExpenses iOS pairs the shared `Ledger Paper` (light) and `Midnight Ledger` (dark) token palette with Apple HIG-native SwiftUI navigation, Dynamic Type, sheets, and gestures. Generated tokens live in `DesignSystem/Generated/DesignTokens.swift` (compiled from `../../design/tokens/*.tokens.json` via `moon run design:build`) and are resolved adaptively through `DesignSystem/Theme.swift` for Light, Dark, and Increase Contrast (`LightContrast` / `DarkContrast`).

Every control feels built for iPhone and iPad—never ported from a website—while preserving exact financial honesty, colour-blind-safe credit/debt semantics, and offline-first clarity shared with Web and Android.

**Key Characteristics:**
- Native SwiftUI chrome (tab bar, navigation stack, sheets, left-edge swipe back) carrying crisp bordered `surface.card` containers on `surface.canvas`.
- Automatic `UIColor` trait-collection adaptation in `DesignSystem/Theme.swift` across Light, Dark, and `accessibilityContrast == .high` (`>= 7:1` contrast pairs).
- System `SF Pro` mapped to Apple HIG Dynamic Type (`11pt` floor, `17pt` body) with `.monospacedDigit()` on every monetary figure and date.
- Colour-blind-safe teal credit and orange debt always paired with explicit text labels (`You lent`, `You borrowed`, `You are owed`, `You owe`).
- Minimum `44 × 44 pt` hit targets and strict sentence case in `JGExpenses/Localizable.xcstrings`.

## Colors

All colours are exposed as static semantic properties on `Theme` in `DesignSystem/Theme.swift`, adapting automatically to system appearance and Increase Contrast.

### Primary
- **Ledger Navy** (`#1d3e8a` light / `#2354cc` dark, `Theme.action`): Primary filled button background and interactive brand tint.
- **Interactive Link Cobalt** (`#1d3e8a` light / `#7ab3ff` dark, `Theme.link`): Navigation back/action labels, inline links, and ticks. `Theme.selection` uses `link.opacity(0.08)` to highlight the currently inspected row beside the list on wide layouts.
- **High-Contrast Primary:** Under Increase Contrast, `LightContrast.actionPrimary` (`#16306d`) and `DarkContrast.actionPrimary` / `DarkContrast.textLink` (`#9ec8ff`) meet `>= 7:1`.

### Secondary
- **Credit Teal** (`#0a6c7d` light / `#45d0d6` dark, `Theme.money(.credit)` / `Theme.edgeRule(.credit)`): Credit balances, `You lent` shares, and the leading Ledger Edge Rule.
- **Debt Orange** (`#b03a0c` light / `#ff9466` dark, `Theme.money(.debt)` / `Theme.edgeRule(.debt)`): Debt balances, `You borrowed` shares, and the leading Ledger Edge Rule.
- **Bank Private Sky** (`#0369a1` accent, `#e0f2fe` bg, `#bae6fd` border light; `#38bdf8`, `#0c1b2a`, `#1e3a5f` dark, `Theme.bankPrivate*`): Owner-private `Bank inbox` count badges and header privacy cue.

### Tertiary
- **Sync Synced Emerald** (`#047857`, `#ecfdf5`, `#a7f3d0` light; `#34d399`, `#0d261f`, `#164e3b` dark, `Theme.syncSynced*`): Synced pill status only.
- **Sync Pending Amber** (`#92400e`, `#fef3c7`, `#fde68a` light; `#f59e0b`, `#2a1f0b`, `#6b470d` dark, `Theme.pending` / `Theme.syncPending*`): Inline unsynced markers and outbox warnings.
- **Sync Error Rose** (`#be123c`, `#fff1f2`, `#fecdd3` light; `#fb7185`, `#2d0d17`, `#881337` dark, `Theme.error` / `Theme.syncError*`): Sync failures (`N could not sync`) and destructive deletion only.

### Neutral
- **Paper Canvas** (`#f5f7fa` light / `#0b0f17` dark, `Theme.canvas`): Root background.
- **Card White** (`#ffffff` light / `#131926` dark, `Theme.card`): Grouped card and ledger surface.
- **Paper Subtle** (`#eef2f6` light / `#1b2334` dark, `Theme.subtle`): Subtle fills and avatar badges.
- **Paper Border** (`#dce3ec` light / `#242e42` dark, `Theme.border`): Structural `1pt` card outline (strengthens under Increase Contrast).
- **Paper Hairline** (`#eef2f6` light / `#1b2334` dark, `Theme.hairline`): Row divider inside cards.
- **Ink Primary** (`#0f172a` light / `#f4f7fb` dark, `Theme.textPrimary`): Headings, row titles, and neutral figures.
- **Ink Secondary** (`#475569` light / `#94a3b8` dark, `Theme.textSecondary`): Metadata, dates, paid totals, and settled values.
- **Ink Tertiary** (`#334155` light / `#cbd5e1` dark, `Theme.textTertiary`): Subordinate labels and avatar initials.
- **Text Inverse** (`#ffffff`, `Theme.textInverse`): Text on filled primary buttons.

### Named Rules
**The Teal-and-Orange Money Rule.** Never use green/red for credit/debt; always use `Theme.money(.credit)` / `Theme.money(.debt)` paired with plain-English labels.
**The Semantic-Tokens-Only Rule.** Views read from `Theme` (`DesignSystem/Theme.swift`), never raw hex values or `DesignTokens` directly (bypassing `Theme` breaks Dark Mode and Increase Contrast).
**The Dark-Action-Fill Rule.** `Theme.action` is a button fill; use `Theme.link` for text actions, ticks, and inline controls so Dark Mode contrast stays crisp.
**The No-Silent-Netting Rule.** Keep `You are owed` and `You owe` visibly separate across people and groups.

## Typography

**System Face:** Native `SF Pro` mapped exclusively to **Apple HIG Dynamic Type** text styles so every screen scales smoothly with the user's preferred reading size.

### Hierarchy
- **Display** (`32pt` hero figure, bold `700`, `.monospacedDigit()`): Hero net balance figure inside the balance card.
- **Title** (`20pt`, bold `700` / system navigation large titles on top-level tabs, inline inside detail views): Screen and section titles (`Groups`, `All expenses`, `Bank inbox`, `Settings`).
- **Body** (`17pt` Apple Body base, regular/semibold): Row titles, form fields, and sheet content.
- **Small** (`12pt`, `11pt` hard floor including tab badges): Paid totals, subtitles, month headers, dates, and status pills.
- **Large text adaptation:** At accessibility Dynamic Type sizes, a row's monetary amount moves cleanly under its title and stays on one line. A group title never shares the navigation bar with sync status when horizontal space is short.

## Layout

- **4-tab navigation (`JGExpenses/Views/RootView.swift`):** Single-word tab labels `Groups`, `Activity`, `Inbox`, `Settings` (screen navigation titles remain `Groups`, `All expenses`, `Bank inbox`, `Settings`).
- **Navigation hierarchy:** `Groups` tab opens the Groups index (`JGExpenses/Views/GroupsView.swift`); inside a group, `‹ Groups` returns to the index with the system left-edge swipe back gesture always active.
- **Safe area & rotation:** Lay out strictly inside safe-area insets (Dynamic Island, home indicator, notch). iPhone supports rotation.
- **iPad wide screens:** Split view with `sidebarAdaptable` tabs places the groups list and open group side by side. Other list screens cap width at `720pt` so names and amounts stay easy to pair.
- **Top bar:** Holds `+` (`44 × 44 pt` target) and avoids repeating the app wordmark above a page title.
- **Spacing rhythm:** Strict scale from `DesignTokens` (`4, 8, 12, 16, 24, 32, 48pt`).

## Elevation & Depth

JGExpenses iOS stays **flat and cleanly bordered**, letting native iOS materials handle bars and sheets while ledger cards use `1pt` `Theme.border` strokes over `Theme.canvas`.

### Shadow Vocabulary
- **Ledger cards:** No custom drop shadows; tonal separation between `Theme.canvas` and `Theme.card` with `1pt` `Theme.border` and `Theme.hairline` dividers.
- **Bars, tab bar, and bottom sheets:** Use native SwiftUI system materials and presentation detents rather than hand-rolled glassmorphism.

## Shapes

- **Small (`6pt`):** Micro-badges and compact status chips.
- **Medium (`8pt`):** Action buttons and form inputs.
- **Large (`12pt`):** Standard `LedgerCard` and balance containers. On iOS 26 and later, cards in lists adopt the system's rounder section corners.
- **Pill (`9999pt`):** `SyncStatusPill`, `Bank inbox` count badge, and circular member `Avatar` initials.
- **Ledger Edge Rule:** Leading `4pt` vertical bar (`Theme.edgeRule(_:)`) on the Hero Balance Card.

## Components

Core views live in `JGExpenses/Views/`.

- **Hero Balance Card (`JGExpenses/Views/Cards.swift`):** Compact card with `4pt` Ledger Edge Rule, hero balance (`All settled up` when zero without redundant `£0.00`), unsynced disclaimer when applicable, outlined/secondary `Settle up`, and a full-width `Group balances · View all` row opening a native bottom sheet with member initials avatars and pairwise breakdowns.
- **ExpenseRow (`JGExpenses/Views/Ledger.swift`):** Day-first date aligned with month header edges, title, calm muted paid/FX/group metadata (`Est. rate` inline offline), right-aligned coloured `You lent` / `You borrowed` share (or muted `Settled`), and `Theme.selection` highlight when shown side by side on iPad. Tapping opens an expense/receipt detail sheet.
- **LedgerFilterBar (`JGExpenses/Views/LedgerFilterBar.swift`):** Search and filter controls (member, date, type, currency) above a ledger with shown count, `Clear filters`, and empty-results state.
- **ExpenseSheet (`JGExpenses/Views/ExpenseSheet.swift`):** Bottom sheet asking for the group first for new expenses, supporting offline entry, split modes, repeating schedules, and discard confirmation when closed with edits.
- **ReceiptViews (`JGExpenses/Views/ReceiptViews.swift`):** Receipt upload, line-item checklist, participant chips, and live fair-rounded split preview.
- **InboxView (`JGExpenses/Views/InboxView.swift`):** Dedicated owner-private `Bank inbox` tab with `Private to you until split` sky privacy cue, right-aligned amounts, `Not shared` dismiss (with undo), and `Split` group picker defaulting to last-used group.
- **GroupSheets / SettlementSheets / SchedulesSheet:** Native sheets for group creation/settings, member invites, settling up (with unsynced warnings), and recurring schedules.
- **SettingsView (`JGExpenses/Views/SettingsView.swift`):** Sync status details, JSON export, Splitwise import entry, and account deletion.

## Do's and Don'ts

### Do:
- **Do** read every colour from `Theme` (`DesignSystem/Theme.swift`) so Dark Mode and Increase Contrast (`accessibilityContrast == .high`) adapt automatically.
- **Do** use Apple HIG Dynamic Type with an `11pt` floor and `.monospacedDigit()` on all monetary figures and dates.
- **Do** enforce `44 × 44 pt` minimum hit targets and preserve the left-edge swipe back gesture on every pushed view.
- **Do** keep all user-facing copy in `JGExpenses/Localizable.xcstrings` (`moon run ios:strings`) using strict sentence case and test with `-NSDoubleLocalizedStrings YES`.
- **Do** stack row amounts beneath names on a single line at accessibility Dynamic Type sizes.
- **Do** ask for the group first when creating a new expense in `ExpenseSheet`, and confirm before discarding unsaved edits.

### Don't:
- **Don't** reference raw hex values or bypass `Theme` to access light-only `DesignTokens` colours directly.
- **Don't** use hard-coded point sizes that ignore Dynamic Type or let text drop below `11pt`.
- **Don't** repeat the app wordmark above a page title or place `Bank inbox` inside shared group ledgers.
- **Don't** show a redundant `£0.00` beside `All settled up` on the Hero Balance Card.
- **Don't** use custom web-shaped navigation bars, custom back gestures, or hand-rolled blur/glass chrome.
- **Don't** crowd a group title and sync status onto the same bar line when horizontal space is short.
