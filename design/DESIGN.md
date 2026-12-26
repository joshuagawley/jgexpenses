# JGExpenses Design System

> **Philosophy:** Shared **tokens, mental model, and domain components** across Web, iOS, and Android—paired with **platform-native navigation, typography sizing, and ergonomics**.

---

## 1. Visual Direction & Themes

- **Light default — City Ledger (`semantic.tokens.json`):** Calm `#F8FAFC` canvas, crisp `#FFFFFF` cards (`1px` `#E2E8F0` borders, `12px` radius), deep navy `#1E3A8A` primary actions, accessible emerald `#047857` credit, and rose `#BE123C` debt.
- **Dark pair — Obsidian Precision (`dark.tokens.json`):** Deep `#090B10` canvas, `#111520` cards (`1px` `#1E2433` borders), indigo `#4F46E5` primary actions, emerald `#34D399` credit, and rose `#FB7185` debt.
- **Accessibility floor:** Every text/background pair meets **WCAG 2.1 AA** (`≥ 4.5:1` normal text, `≥ 3.0:1` UI components such as field borders). `design/check-contrast.mjs` measures the pairs in both themes and fails `design:ci`; add a pair there when a colour is drawn on a new surface. Never fade text with opacity to make it quieter: use `text.secondary`. When the user asks iOS for more contrast, `contrast.tokens.json` replaces the coloured and muted text with pairs of at least `7:1`.
- **Selected states:** Never rely on a pale fill alone. Add a tick, an edge bar, or a solid `action.primary` fill, and expose the state to assistive technology.
- **Popover:** `surface.popover` is dark in both themes, so its content uses the dark theme's colours.
- **Single-source tokens (`design/tokens/*.tokens.json`):**
  - Authored in **W3C DTCG** JSON (`base.tokens.json`, `semantic.tokens.json`, `dark.tokens.json`, `contrast.tokens.json`).
  - Compiled via `moon run design:build` into:
    - **Web:** `apps/web/src/styles/tokens.css` (Tailwind v4 `@theme` Light defaults + `prefers-color-scheme: dark` / `[data-theme="dark"]` overrides).
    - **iOS:** `apps/ios/DesignSystem/Generated/DesignTokens.swift` (`DesignTokens` + `DesignTokens.Dark`, `LightContrast` and `DarkContrast`).
    - **Android:** `apps/android/app/src/main/java/com/jgexpenses/design/generated/DesignTokens.kt` (`DesignTokens` + `DesignTokens.Dark`).
  - **Rule:** UI components consume **semantic** tokens (`surface.*`, `text.*`, `action.*`, `money.*`, `sync.*`, `bank.*`, `focus.*`), never raw hex values or palette primitives.

---

## 2. Typography, Spacing & Copy Rules

- **Typeface:** `Geist` for both UI and monetary figures (`MoneyText`), offline-bundled via `@fontsource-variable/geist` on Web with verified OpenType `tnum` support, uniform pence (`£35.46`, never stepped decimals), and strict tabular lining numerals (`tabular-nums lining-nums`, `.monospacedDigit()`, `fontFeatureSettings = "tnum, lnum"`).
- **Desktop 4-step type scale:**
  - `Display` (`32px`, bold `700`) — Hero balance figure.
  - `Title` (`20px`, bold `700`) — Page title (`Twins`, `All expenses`, `Bank inbox`).
  - `Body` (`14px`, semibold `600` for row titles, card titles, and your share; medium `500` for buttons; regular `400` for day numbers and sidebar items).
  - `Small` (`12px`, medium/regular) — Paid totals, column labels, subtitles, month headers, dates, and pills.
- **Web sizes follow the browser:** Font tokens are generated in `rem`, and columns that hold text are sized in `rem`. Fields use `16px` text on touch screens, because iOS zooms the page into anything smaller.
- **Mobile type scale & targets:** Map roles to native **Apple HIG Dynamic Type** (`32 / 28 / 16–17 / 13 pt`) on iOS and **Material 3** typography on Android. Enforce minimum **`44 × 44 pt` (iOS)** / **`48 × 48 dp` (Android)** hit targets on every interactive control (`+`, `Settle up`, `Split`, `Not shared`, `View all`, back button).
- **Spacing & radii:** Strict spacing scale `4, 8, 12, 16, 24, 32, 48px`; radii `6px` (`sm`), `8px` (`md`), `12px` (`lg`), `9999px` (`pill`). Preserve generous outer margins around the centered Desktop workspace.
- **Sentence case everywhere:** Never use Title Case or ALL CAPS in UI chrome (`Bank inbox`, `Group balances`, `All expenses`, `December 2026`, `14 Dec`, `You lent`, `You borrowed`, `Settled`).
- **Locale-aware dates (`en-GB` default):** Day-first (`14` over `Dec`), left-aligned to the exact same vertical edge as month section headers (`December 2026`).

---

## 3. Core Financial UX Invariants (All 3 Platforms)

1. **Tabular Numerals Everywhere:** All monetary amounts align vertically across ledger rows and balance cards.
2. **Fair Odd-Penny Rounding:** When an expense splits with an odd penny, assign the extra penny to the payer's own share so counterparties are never overcharged (e.g. `£1.75 ÷ 2` paid by you → your share `£0.88`, `You lent £0.87`). Expense detail views list individual shares explicitly so they visibly sum to the total.
3. **Never Net Debts Across Different People:** On `All expenses`, show separate **`You are owed`** (emerald) and **`You owe`** (rose) totals alongside per-person balances and individual settle actions.
4. **Offline-First Honesty:** Never block entry on network state. Mark unsynced rows inline (`• Unsynced`), display `Includes N unsynced expenses` under affected balances, and warn before settling while unsynced changes exist (showing what the counterparty currently sees). Keep Desktop sidebars uncluttered—do not place a global sync button in the sidebar footer. A change the server refuses shows as `N could not sync` in `sync.error`, with its reason, and stays on the device until dismissed.
5. **Owner-Private Bank Inbox:** `Bank inbox` is a dedicated top-level navigation destination (inbox tray icon + subtle sky count badge), never embedded inside shared group ledgers. Every row provides `Split` (opening a group picker defaulting to the last-used group) and `Not shared` (dismissing personal transactions). Keep transaction amounts right-aligned and prominent on every platform.
6. **Original + Converted FX Clarity:** Display original and converted amounts inline on one line (`€10.00 (£8.55)`), paired with plain-English `Est. rate` metadata when using an offline rate (avoid jargon like `"Cached FX"`).
7. **Nothing Entered Is Lost by Accident:** Closing a form with edits asks before discarding them; an untouched form just closes. `Not shared` acts at once and offers `Undo`.
8. **Clear Row Hierarchy & Colour Semantics:**
   - Paid totals sit in calm muted metadata (`Nicholas paid £38.96`, `You paid £40.00`); **your share** leads on the right with both label (`You lent` / `You borrowed`) and amount coloured emerald/rose.
   - Repayments use the same row height and left text edge as expenses, showing `Settled` over the muted amount on the right.
   - In `Group balances`, colour only your own net status and pairwise breakdown, in emerald (`You are owed`) and rose (`You owe`). Other members' (`Is owed` / `Owes`) stay in neutral `text.primary`: their debts are not yours, and may even be owed to you.

---

## 4. Information Architecture & Layout

- **Groups-only model:** Two-person ledgers (e.g. `Twins`) are simply Groups—no separate `Friends` list.
- **Desktop Web (3-column centered workspace):**
  - **Left rail:** Plain `JGExpenses` wordmark, `All expenses`, `Bank inbox` (count badge), `Groups` list with `+` action (single aligned text edge), and `Settings` in the footer.
  - **Center ledger card:** Page title + `+ Add expense`; chronologically sorted (newest first), month-grouped uniform rows (`68px` min-height). On `All expenses`, each row prefixes its group name in the subtitle.
  - **Right rail:** `Group balances` (hero balance with hover/focus pairwise popover, `Settle up`, and other group members below—never repeating a duplicate `You` row—each with a hover/focus pairwise breakdown popover). Clicking any ledger row swaps the right rail to the expense/receipt detail view (`← Balances`).
- **Mobile (iOS / Android):**
  - **4-tab navigation** matching Desktop IA: `Groups`, `All expenses`, `Bank inbox`, `Settings`.
  - `Groups` tab opens the Groups index; inside a group, `‹ Groups` returns to the Groups index.
  - Top bar holds `+` (`44pt` target); compact balance card shows hero balance, `Settle up`, and a full-width `Group balances · View all ›` footer row opening a native bottom sheet. Tapping any row opens an expense/receipt detail bottom sheet.
  - **Wide screens:** the groups list and the open group sit side by side (iPad split view with `sidebarAdaptable` tabs; Android rail from `600dp`, two panes from `840dp`). Other lists stop at `720pt/dp` so names and amounts stay easy to pair. iPhone rotates.
  - **Large text:** at accessibility sizes (iOS) or `1.5×` and above (Android), a row's amount moves under its name and stays on one line. A group's title never shares its bar with the sync status when space is short.

---

## 5. Shared Component Vocabulary

Implement these components with matching names and states on Web, iOS, and Android:

| Component | Purpose | Key Tokens |
|---|---|---|
| `MoneyText` | Formats integer minor units with ISO-4217 currency, uniform pence, tabular lining digits, and credit/debt/neutral tone | `money.credit`, `money.debt`, `money.neutral`, `font.family.sans` |
| `SyncStatusPill` | Interactive sync indicator (mobile nav bar) & inline row `Unsynced` badge | `sync.synced*`, `sync.pending*`, `sync.error*` |
| `ExpenseRow` | Uniform-height month-grouped ledger item (day-first date, title, paid/FX/group metadata, coloured `You lent`/`You borrowed` share, or muted `Settled` payment) | `surface.card`, `surface.hairline`, `text.*`, `money.*` |
| `LedgerFilterBar` | Search by description or merchant plus member, date, type, and currency filters above a ledger, with a shown count, `Clear filters`, and an empty-results message; balances always cover the whole ledger | `surface.card`, `surface.input`, `text.*`, `action.secondary*` |
| `GroupBalanceCard` | Hero net balance + unsynced disclaimer + `Settle up` + per-member list with hover/focus pairwise popover (Desktop) or bottom sheet (Mobile) | `surface.card`, `surface.popover`, `money.*`, `action.secondary*` |
| `QuickAddExpense` | Zero-friction offline-capable expense form (modal on Desktop Web, bottom sheet on iOS/Android) | `surface.card`, `surface.input`, `action.primary` |
| `ReceiptItemAssigner` | Line-item checklist inside expense detail with participant chips and live fair-rounded split preview | `surface.card`, `action.primary`, `money.*` |
| `BankInboxRow` | Private UK bank transaction row with prominent right-aligned amount, `Not shared` dismiss, and `Split` group picker | `bank.private*`, `surface.card`, `action.secondary*` |

---

## 6. Token Update Workflow

1. Update primitives or semantic mappings in `design/tokens/base.tokens.json`, `design/tokens/semantic.tokens.json`, and `design/tokens/dark.tokens.json`.
2. Run `moon run design:build` to regenerate Web CSS, SwiftUI, and Jetpack Compose token files.
3. Run `moon run :fmt-check :lint :test` (and `moon run design:ci`, which also checks contrast) to verify all platforms stay green.
