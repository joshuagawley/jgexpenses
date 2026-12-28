---
name: JGExpenses Android
description: Native Jetpack Compose Material 3 Ledger Paper design system for Android (generated from design/tokens/*.tokens.json).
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
    fontFamily: "Roboto, sans-serif"
    fontSize: "32sp"
    fontWeight: 700
    lineHeight: 1.15
    fontFeature: "\"tnum\", \"lnum\""
  title:
    fontFamily: "Roboto, sans-serif"
    fontSize: "20sp"
    fontWeight: 700
    lineHeight: 1.25
  body:
    fontFamily: "Roboto, sans-serif"
    fontSize: "14sp"
    fontWeight: 400
    lineHeight: 1.45
  small:
    fontFamily: "Roboto, sans-serif"
    fontSize: "12sp"
    fontWeight: 500
    lineHeight: 1.35
rounded:
  sm: "6dp"
  md: "8dp"
  lg: "12dp"
  pill: "9999dp"
spacing:
  xs: "4dp"
  sm: "8dp"
  sm-md: "12dp"
  md: "16dp"
  lg: "24dp"
  xl: "32dp"
  xxl: "48dp"
components:
  button-primary:
    backgroundColor: "{colors.ledger-navy}"
    textColor: "{colors.card-white}"
    rounded: "{rounded.md}"
    height: "48dp"
  button-secondary:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.md}"
    height: "48dp"
  ledger-card:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.lg}"
    padding: "16dp"
  sync-pill-synced:
    backgroundColor: "{colors.sync-synced-bg}"
    textColor: "{colors.sync-synced}"
    rounded: "{rounded.pill}"
    padding: "4dp 8dp"
  bank-inbox-badge:
    backgroundColor: "{colors.bank-private-bg}"
    textColor: "{colors.bank-private}"
    rounded: "{rounded.pill}"
    padding: "4dp 8dp"
---

# Design System: JGExpenses Android

## Overview

**Creative North Star: "Ledger Paper"**

JGExpenses Android pairs the shared `Ledger Paper` (light) and `Midnight Ledger` (dark) token system with Material 3 navigation, predictive Back, edge-to-edge insets, and Jetpack Compose ergonomics. Tokens are generated from `../../design/tokens/*.tokens.json` via `moon run design:build` into `app/src/main/java/com/jgexpenses/design/generated/DesignTokens.kt`, then mapped to `LedgerColors` (`Light`, `Dark`, `LightContrast`, `DarkContrast`) and Material 3 `ColorScheme` in `app/src/main/java/com/jgexpenses/ui/Theme.kt`.

Every screen feels unmistakably native to Android—never an iOS app wearing Android skin—while maintaining exact financial rules, terminology, and colour-blind-safe money semantics with Web and iOS.

**Key Characteristics:**
- Material 3 navigation matching viewport width (bottom bar on phones, navigation rail from `600dp`, two-pane groups/ledger layout from `840dp`).
- `LedgerColors` composition local providing semantic money, sync, and bank-privacy roles that Material 3 lacks, switching automatically for Dark Mode and High Contrast (`>= 7:1` pairs).
- System `Roboto` mapped to the Material 3 type scale (`sp`) with `fontFeatureSettings = "tnum, lnum"` on every monetary figure and date.
- Colour-blind-safe teal credit and orange debt always paired with explicit text labels (`You lent`, `You borrowed`, `You are owed`, `You owe`).
- Minimum `48 × 48 dp` hit targets, edge-to-edge window insets, predictive Back, and strict sentence case in `app/src/main/res/values/strings.xml`.

## Colors

Semantic roles live in `LedgerColors` and the Material 3 `ColorScheme` inside `app/src/main/java/com/jgexpenses/ui/Theme.kt`.

### Primary
- **Ledger Navy** (`#1d3e8a` light / `#2354cc` dark, `actionPrimary`): Filled primary button background (`primaryButtonColors()`).
- **Interactive Link Cobalt** (`#1d3e8a` light / `#7ab3ff` dark, `textLink` and Material `primary` role in dark mode): Text buttons, ticks, links, and active indicators so dark-theme text stays readable.
- **High-Contrast Primary:** `LightContrast.actionPrimary` (`#16306d`) and `DarkContrast.actionPrimary` / `DarkContrast.textLink` (`#9ec8ff`) meet `>= 7:1` under system High Contrast.

### Secondary
- **Credit Teal** (`#0a6c7d` light / `#45d0d6` dark, `LedgerColors.credit`): Credit balances, `You lent` shares, and the leading Ledger Edge Rule.
- **Debt Orange** (`#b03a0c` light / `#ff9466` dark, `LedgerColors.debt`): Debt balances, `You borrowed` shares, and the leading Ledger Edge Rule.
- **Bank Private Sky** (`#0369a1` accent, `#e0f2fe` bg, `#bae6fd` border light; `#38bdf8`, `#0c1b2a`, `#1e3a5f` dark, `bankPrivate*`): Owner-private `Bank inbox` badge and header privacy cue.

### Tertiary
- **Sync Synced Emerald** (`#047857`, `#ecfdf5`, `#a7f3d0` light; `#34d399`, `#0d261f`, `#164e3b` dark, `syncSynced*`): Synced status indicators only.
- **Sync Pending Amber** (`#92400e`, `#fef3c7`, `#fde68a` light; `#f59e0b`, `#2a1f0b`, `#6b470d` dark, `pending` / `syncPending*`): Inline unsynced outbox dots and warnings.
- **Sync Error Rose** (`#be123c`, `#fff1f2`, `#fecdd3` light; `#fb7185`, `#2d0d17`, `#881337` dark, `syncError*`): Sync failures (`N could not sync`) and destructive deletion only.

### Neutral
- **Paper Canvas** (`#f5f7fa` light / `#0b0f17` dark, `surface.canvas`): Root app background.
- **Card White** (`#ffffff` light / `#131926` dark, `surfaceCard`): Ledger and summary containers.
- **Paper Subtle** (`#eef2f6` light / `#1b2334` dark, `surfaceSubtle`): Hover/pressed tints and neutral avatars.
- **Paper Border** (`#dce3ec` light / `#242e42` dark, `surfaceBorder`): Structural `1dp` card border (strengthens in High Contrast).
- **Paper Hairline** (`#eef2f6` light / `#1b2334` dark, `surfaceHairline`): Internal row dividers.
- **Ink Primary** (`#0f172a` light / `#f4f7fb` dark, `textPrimary`): Headings, row titles, and neutral amounts.
- **Ink Secondary** (`#475569` light / `#94a3b8` dark, `textSecondary` / `settled`): Metadata, dates, paid totals, and settled values.
- **Ink Tertiary** (`#334155` light / `#cbd5e1` dark, `textTertiary`): Subordinate labels and avatar initials.
- **Text Inverse** (`#ffffff`, `textInverse`): Text on filled primary buttons.

### Named Rules
**The Teal-and-Orange Money Rule.** Never use green/red for credit/debt; always use `LedgerColors.of(impact)` paired with plain-English labels.
**The Material-Primary-Role Rule.** In Dark Mode, Material's `primary` role is `textLink` (`#7ab3ff`) so text actions and indicators stay legible; filled buttons explicitly use `primaryButtonColors()` (`actionPrimary` `#2354cc`).
**The Semantic-Tokens-Only Rule.** Composables read from `LedgerColors` and `MaterialTheme.colorScheme` (`app/src/main/java/com/jgexpenses/ui/Theme.kt`), never raw hex values or light-only `DesignTokens` directly.
**The No-Silent-Netting Rule.** Keep `You are owed` and `You owe` visibly separate across people and groups.

## Typography

**System Face:** Native `Roboto` mapped to the **Material 3** type scale using `sp` units exclusively so text respects the user's system font scale.

### Hierarchy
- **Display** (`32sp`, bold `700`, `fontFeatureSettings = "tnum, lnum"`): Hero net balance figure.
- **Title** (`20sp`, bold `700`): Top app bar and section titles (`Groups`, `All expenses`, `Bank inbox`, `Settings`).
- **Body** (`14sp` base, regular/medium/semibold): Row titles, buttons, form controls, and share amounts.
- **Small** (`12sp`, `11sp` hard floor): Paid totals, subtitles, month headers, dates, and status pills.
- **Large font scale:** At `1.5×` system font scale and above, a row's monetary amount moves cleanly beneath its name on a single line. A group title never shares its top app bar with the sync status when horizontal space is short.

## Layout

- **Adaptive Material navigation (`app/src/main/java/com/jgexpenses/ui/App.kt` & `Screens.kt`):**
  - **Compact width (`< 600dp`):** Bottom navigation bar with 4 single-word destinations: `Groups`, `Activity`, `Inbox`, `Settings` (screen titles remain `Groups`, `All expenses`, `Bank inbox`, `Settings`).
  - **Medium width (`600dp – 839dp`):** Navigation rail instead of a phone bottom bar.
  - **Expanded width (`>= 840dp`):** Two-pane layout showing the groups list and the open group side by side.
- **List measure cap:** Non-split lists cap width at `720dp` so names and right-aligned amounts remain easy to pair.
- **Edge-to-edge & Back:** Apply status bar, navigation bar, display cutout, and IME window insets everywhere; honor predictive Back and the system Back button.
- **Spacing rhythm:** Strict scale from `DesignTokens` (`4, 8, 12, 16, 24, 32, 48dp`).

## Elevation & Depth

JGExpenses Android is **flat and bordered**—surface separation uses `1dp` `surfaceBorder` outlines and subtle Material 3 tonal levels instead of arbitrary drop shadows.

### Shadow Vocabulary
- **Ledger cards:** `surfaceCard` over `surface.canvas` with `1dp` `surfaceBorder` and internal `surfaceHairline` dividers.
- **Transient feedback & dialogs:** Material snackbars (with `Undo` for `Not shared`) for non-blocking feedback; modal sheets and Material dialogs for decisions that must interrupt.

## Shapes

- **Small (`6dp`):** Micro-badges and compact status chips.
- **Medium (`8dp`):** Action buttons and outlined text fields.
- **Large (`12dp`):** `LedgerCard` and hero balance card containers.
- **Pill (`9999dp`):** `SyncStatusPill`, `Bank inbox` count badges, and circular member `Avatar` initials.
- **Ledger Edge Rule:** Leading `4dp` vertical accent bar on the Hero Balance Card (teal credit, orange debt, neutral border settled).

## Components

Core composables live in `app/src/main/java/com/jgexpenses/ui/`.

- **Hero Balance Card & ExpenseRow (`Ledger.kt`):** Compact card with `4dp` Ledger Edge Rule, hero balance (`All settled up` when zero without redundant `£0.00`), unsynced disclaimer, outlined `Settle up`, and `Group balances · View all` opening a modal bottom sheet. Ledger rows align day-first dates with month headers, show muted paid/FX/group metadata (`Est. rate` inline offline), and right-align coloured `You lent` / `You borrowed` shares (or muted `Settled`).
- **LedgerFilterBar (`LedgerFilterBar.kt`):** Search and filter controls (member, date, type, currency) with shown count, `Clear filters`, and empty-results message.
- **ExpenseSheet (`ExpenseSheet.kt`):** Modal bottom sheet asking for the group first for new expenses, supporting offline entry, split modes, repeating schedules, and discard confirmation when closed with edits.
- **ReceiptViews (`ReceiptViews.kt`):** Receipt upload, line-item checklist, participant chips, and live fair-rounded split preview.
- **InboxScreen (`InboxScreen.kt`):** Dedicated owner-private `Bank inbox` destination with `Private to you until split` sky privacy cue, prominent right-aligned amounts, `Not shared` dismiss (with snackbar `Undo`), and `Split` group picker defaulting to last-used group.
- **Forms / GroupSheets / SettlementSheets / SchedulesSheet:** Material 3 inputs, group settings/invites, settling up (with unsynced warnings), and recurring schedule management.
- **SignInScreen (`SignInScreen.kt`):** Passwordless email OTP sign-in and display-name onboarding.

## Do's and Don'ts

### Do:
- **Do** read colours from `LedgerColors` and `MaterialTheme.colorScheme` (`Theme.kt`) so Dark Mode and High Contrast adapt automatically.
- **Do** use `primaryButtonColors()` for filled primary buttons and `textLink` (`primary` in Dark Mode) for text actions and indicators.
- **Do** use `sp` units on the Material 3 type scale with `fontFeatureSettings = "tnum, lnum"` on all monetary figures and dates.
- **Do** enforce `48 × 48 dp` minimum touch targets with at least `8dp` breathing room between adjacent controls.
- **Do** stack row amounts beneath names on a single line at `1.5×` font scale and above, and adapt navigation across `600dp` rail and `840dp` two-pane widths.
- **Do** keep all user-facing copy in `app/src/main/res/values/strings.xml` using strict sentence case, and verify with `en-XA` and `ar-XB` pseudolocales.

### Don't:
- **Don't** hardcode raw hex values or read light-only `DesignTokens` directly from composables.
- **Don't** use fixed `px` text sizes, iOS-shaped switches/dialogs, or a phone bottom bar untouched on tablets (`>= 600dp`).
- **Don't** use toast notifications where an actionable Material snackbar belongs (e.g. `Not shared` undo).
- **Don't** show a redundant `£0.00` beside `All settled up` or embed `Bank inbox` inside shared group ledgers.
- **Don't** hijack predictive Back or skip edge-to-edge window insets.
- **Don't** crowd a group title and sync status onto the same app bar line when horizontal space is short.
