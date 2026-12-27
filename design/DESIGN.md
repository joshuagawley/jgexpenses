# JGExpenses Design System

> **Philosophy:** Shared **tokens, mental model, and domain components** across Web, iOS, and Android—paired with **platform-native navigation, typography sizing, and ergonomics**.

---

## 1. Visual Direction & Themes

- **Light default — Ledger Paper (`semantic.tokens.json`):** Calm `#F5F7FA` canvas, crisp `#FFFFFF` cards (`1px` `#DCE3EC` borders, `12px` radius), Ledger Navy `#1D3E8A` primary actions and links (matching the app icon), teal `#0A6C7D` credit, and orange `#B03A0C` debt.
- **Dark pair — Midnight Ledger (`dark.tokens.json`):** Deep `#0B0F17` canvas, `#131926` cards (`1px` `#242E42` borders), Cobalt `#2354CC` primary actions with `#7AB3FF` links (continuous 220° hue family with Light), teal `#45D0D6` credit, and orange `#FF9466` debt.
- **Accessibility floor:** Every text/background pair meets **WCAG 2.1 AA** (`≥ 4.5:1` normal text, `≥ 3.0:1` UI components such as field borders). `design/check-contrast.mjs` measures the pairs in both themes and fails `design:ci`; add a pair there when a colour is drawn on a new surface. Never fade text with opacity to make it quieter: use `text.secondary`. When the user requests increased contrast, `contrast.tokens.json` replaces coloured text (including sync and bank privacy text), muted text, primary fill, and card borders with pairs of at least `7:1` across all three platforms, which the same script checks; row hairlines get stronger but stay decorative (`prefers-contrast: more` on Web, `LightContrast` / `DarkContrast` on iOS and Android). On Web, honour `prefers-reduced-transparency: reduce` with opaque `surface.card` fallbacks instead of blur/translucency.
- **Money and error colours:** Credit is teal and debt is orange, because green and red look nearly the same with red-green colour blindness. Always pair them with a label. Red (`sync.error`) is only for errors and deleting, and green (`sync.synced`) only for synced status.
- **Dark action fill:** `action.primary` is a fill, too dark to read as text on Midnight Ledger surfaces. Text actions, focus outlines, and ticks use `text.link`; on Android that is Material's `primary` role, and filled buttons take `primaryButtonColors()`.
- **Selected states:** Never rely on a pale fill alone. Add a tick, an edge bar, or a solid `action.primary` fill, and expose the state to assistive technology.
- **Popover:** `surface.popover` is dark in both themes, so its content uses the dark theme's colours.
- **Single-source tokens (`design/tokens/*.tokens.json`):**
  - Authored in **W3C DTCG** JSON (`base.tokens.json`, `semantic.tokens.json`, `dark.tokens.json`, `contrast.tokens.json`).
  - Compiled via `moon run design:build` into:
    - **Web:** `apps/web/src/styles/tokens.css` (Tailwind v4 `@theme` Light defaults + `prefers-color-scheme: dark` / `[data-theme="dark"]` + `prefers-contrast: more` overrides).
    - **iOS:** `apps/ios/DesignSystem/Generated/DesignTokens.swift` (`DesignTokens` + `Dark`, `LightContrast`, and `DarkContrast`).
    - **Android:** `apps/android/app/src/main/java/com/jgexpenses/design/generated/DesignTokens.kt` (`DesignTokens` + `Dark`, `LightContrast`, and `DarkContrast`).
  - **Rule:** UI components consume **semantic** tokens (`surface.*`, `text.*`, `action.*`, `money.*`, `sync.*`, `bank.*`, `focus.*`), never raw hex values or palette primitives.

---

## 2. Typography, Spacing & Copy Rules

- **Platform-native typefaces & tabular numerals:**
  - **Web:** `Geist Variable` (offline-bundled via `@fontsource-variable/geist`) with `tabular-nums lining-nums`.
  - **iOS:** Native `SF Pro` mapped to **Apple HIG Dynamic Type** with `.monospacedDigit()` on monetary figures and dates.
  - **Android:** Native `Roboto` mapped to **Material 3** typography (`sp`) with `fontFeatureSettings = "tnum, lnum"` on monetary figures and dates.
  - All monetary values render with uniform pence (`£35.46`, never stepped decimals).
- **Desktop 4-step type scale (Web):**
  - `Display` (`32px` / `2rem`, bold `700`) — Hero balance figure.
  - `Title` (`20px` / `1.25rem`, bold `700`) — Page title (`Twins`, `All expenses`, `Bank inbox`).
  - `Body` (`14px` / `0.875rem`, semibold `600` for row titles, card titles, and your share; medium `500` for buttons; regular `400` for day numbers and sidebar items).
  - `Small` (`12px` / `0.75rem`, medium/regular) — Paid totals, column labels, subtitles, month headers, dates, and pills.
- **Web sizes follow the browser:** Font tokens are generated in `rem`, and columns that hold text are sized in `rem`. Fields use `16px` text on touch screens, because iOS zooms the page into anything smaller.
- **Mobile type scale & targets:** Enforce a minimum text size of **`11 pt / px`** on mobile (including tab badges). Enforce minimum **`44 × 44 pt` (iOS & touch Web)** / **`48 × 48 dp` (Android)** hit targets on every interactive control (`+`, `Settle up`, `Split`, `Not shared`, `View all`, back button).
- **Spacing & radii:** Strict spacing scale `4, 8, 12, 16, 24, 32, 48px`; radii `6px` (`sm`), `8px` (`md`), `12px` (`lg`), `9999px` (`pill`). Preserve generous outer margins around the centered Desktop workspace.
- **Sentence case everywhere:** Never use Title Case or ALL CAPS in UI chrome (`Bank inbox`, `Group balances`, `All expenses`, `December 2026`, `14 Dec`, `You lent`, `You borrowed`, `Settled`).
- **Locale-aware dates (`en-GB` default):** Day-first (`14` over `Dec`), left-aligned to the exact same vertical edge as month section headers (`December 2026`).

---

## 3. Core Financial UX Invariants (All 3 Platforms)

1. **Tabular Numerals Everywhere:** All monetary amounts align vertically across ledger rows and balance cards.
2. **Fair Odd-Penny Rounding:** When an expense splits with an odd penny, assign the extra penny to the payer's own share so counterparties are never overcharged (e.g. `£1.75 ÷ 2` paid by you → your share `£0.88`, `You lent £0.87`). Expense detail views list individual shares explicitly so they visibly sum to the total.
3. **Never Net Debts Across Different People:** On `All expenses`, show separate **`You are owed`** (teal) and **`You owe`** (orange) totals alongside per-person balances and individual settle actions.
4. **Offline-First Honesty:** Never block entry on network state. Mark unsynced rows inline (`• Unsynced`), display `Includes N unsynced expenses` under affected balances, and warn before settling while unsynced changes exist (showing what the counterparty currently sees). Keep Desktop sidebars uncluttered—do not place a global sync button in the sidebar footer. A change the server refuses shows as `N could not sync` in `sync.error`, with its reason, and stays on the device until dismissed.
5. **Owner-Private Bank Inbox:** `Bank inbox` is a dedicated top-level navigation destination (inbox tray icon + subtle sky count badge), never embedded inside shared group ledgers. Every row provides `Split` (opening a group picker defaulting to the last-used group) and `Not shared` (dismissing personal transactions). Keep transaction amounts right-aligned and prominent on every platform.
6. **Original + Converted FX Clarity:** Display original and converted amounts inline on one line (`€10.00 (£8.55)`), paired with plain-English `Est. rate` metadata when using an offline rate (avoid jargon like `"Cached FX"`).
7. **Nothing Entered Is Lost by Accident:** Closing a form with edits asks before discarding them; an untouched form just closes. `Not shared` acts at once and offers `Undo`.
8. **Clear Row Hierarchy & Colour Semantics:**
   - Paid totals sit in calm muted metadata (`Nicholas paid £38.96`, `You paid £40.00`); **your share** leads on the right with both label (`You lent` / `You borrowed`) and amount coloured teal/orange.
   - Repayments use the same row height and left text edge as expenses, showing `Settled` over the muted amount on the right.
   - In `Group balances`, colour only your own net status and pairwise breakdown, in teal (`You are owed`) and orange (`You owe`). Other members' (`Is owed` / `Owes`) stay in neutral `text.primary`: their debts are not yours, and may even be owed to you.

---

## 4. Information Architecture & Layout

- **Groups-only model:** Two-person ledgers (e.g. `Twins`) are simply Groups—no separate `Friends` list.
- **Unified surface & signature grammar:** All three clients place crisp `surface.card` containers (`1px/dp` `surface.border`, `12px/pt/dp` `radius.lg`) on `surface.canvas`, separated internally by `surface.hairline` dividers. On iOS 26 and later, cards in lists take the system's rounder section corners. The signature **Ledger Edge Rule** is a `4px/pt/dp` leading accent bar on the `GroupBalanceCard` (teal for credit, orange for debt, neutral border when settled—always paired with text labels).
- **Desktop Web (3-column centered workspace):**
  - **Left rail:** Plain `JGExpenses` wordmark, `All expenses`, `Bank inbox` (count badge), `Groups` list with `+` action (single aligned text edge), and `Settings` in the footer.
  - **Center ledger card:** Page title + `+ Add expense`; chronologically sorted (newest first), month-grouped uniform rows (`68px` min-height). On `All expenses`, each row prefixes its group name in the subtitle.
  - **Right rail:** `Group balances` (hero balance with Ledger Edge Rule and hover/focus pairwise popover, secondary `Settle up`, and other group members below with initials avatars—never repeating a duplicate `You` row—each with a hover/focus pairwise breakdown popover). Clicking any ledger row swaps the right rail to the expense/receipt detail view (`← Balances`).
- **Mobile (iOS / Android / Mobile Web):**
  - **4-tab navigation** with single-word labels matching Desktop IA: `Groups`, `Activity`, `Inbox`, `Settings` (screen navigation titles remain `Groups`, `All expenses`, `Bank inbox`, `Settings`).
  - `Groups` tab opens the Groups index; inside a group, `‹ Groups` returns to the Groups index.
  - Top bar holds `+` (`44pt/48dp` target) and avoids repeating the app wordmark above a page title; compact Hero Balance Card shows the Ledger Edge Rule, hero balance (showing clean `All settled up` when zero without a redundant `£0.00`), unified secondary/outlined `Settle up`, and a full-width `Group balances · View all` row opening a native bottom sheet with member initials avatars and pairwise breakdowns. Tapping any row opens an expense/receipt detail bottom sheet.
  - **Bank inbox privacy cue:** Show a subtle `bank.private*` privacy indicator (`Private to you until split`) in the Bank inbox header on all three platforms.
  - **Wide screens:** the groups list and the open group sit side by side (iPad split view with `sidebarAdaptable` tabs; Android rail from `600dp`, two panes from `840dp`). Other lists stop at `720pt/dp` so names and amounts stay easy to pair. iPhone rotates.
  - **Large text:** at accessibility sizes (iOS) or `1.5×` and above (Android), a row's amount moves under its name and stays on one line. A group's title never shares its bar with the sync status when space is short.

---

## 5. Shared Component Vocabulary

Implement these components with matching names and states on Web, iOS, and Android:

| Component | Purpose | Key Tokens |
|---|---|---|
| `MoneyText` | Formats integer minor units with ISO-4217 currency, uniform pence, tabular lining digits, and credit/debt/neutral tone | `money.credit`, `money.debt`, `money.neutral` |
| `SyncStatusPill` | Tinted dot + pill sync indicator (mobile nav bar & Settings) and inline row `Unsynced` badge across all 3 platforms | `sync.synced*`, `sync.pending*`, `sync.error*` |
| `Avatar` | Circular member initials badge used consistently inside `Group balances` cards and sheets | `surface.subtle`, `surface.border`, `text.tertiary` |
| `LedgerCard` | Crisp card container (`surface.card`, `1px/dp` `surface.border`, `radius.lg`) wrapping ledger sections, summaries, and inbox rows | `surface.card`, `surface.border`, `surface.hairline`, `radius.lg` |
| `ExpenseRow` | Uniform-height month-grouped ledger item (day-first date, title, paid/FX/group metadata, coloured `You lent`/`You borrowed` share, or muted `Settled` payment) with `surface.hairline` dividers | `surface.card`, `surface.hairline`, `text.*`, `money.*` |
| `LedgerFilterBar` | Search by description or merchant plus member, date, type, and currency filters above a ledger, with a shown count, `Clear filters`, and an empty-results message; balances always cover the whole ledger | `surface.card`, `surface.input`, `text.*`, `action.secondary*` |
| `GroupBalanceCard` | Hero net balance with 4px/pt/dp Ledger Edge Rule + unsynced disclaimer + secondary/outlined `Settle up` + per-member list with initials avatars and hover/focus pairwise popover (Desktop) or bottom sheet (Mobile) | `surface.card`, `surface.popover`, `money.*`, `action.secondary*` |
| `QuickAddExpense` | Zero-friction offline-capable expense form (modal on Desktop Web, bottom sheet on iOS/Android). It always says which group it is for: on Web a new expense can move to another group without losing its description, date or amount; iOS and Android ask for the group first. On Web the amount comes first, then the description, a sentence for who paid and how it is split (`Paid by you and split equally`), and last the date and `Repeat` | `surface.card`, `surface.input`, `action.primary` |
| `ReceiptItemAssigner` | Line-item checklist inside expense detail with participant chips and live fair-rounded split preview | `surface.card`, `action.primary`, `money.*` |
| `BankInboxRow` | Private UK bank transaction row with `bank.private*` privacy cue, prominent right-aligned amount, `Not shared` dismiss, and `Split` group picker | `bank.private*`, `surface.card`, `action.secondary*` |

---

## 6. Token Update Workflow

1. Update primitives or semantic mappings in `design/tokens/base.tokens.json`, `design/tokens/semantic.tokens.json`, and `design/tokens/dark.tokens.json`.
2. Run `moon run design:build` to regenerate Web CSS, SwiftUI, and Jetpack Compose token files.
3. Run `moon run :fmt-check :lint :test` (and `moon run design:ci`, which also checks contrast) to verify all platforms stay green.
