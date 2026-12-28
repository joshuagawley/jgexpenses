---
name: JGExpenses Web
description: Calm, high-trust offline-first ledger design system for Web PWA (generated from design/tokens/*.tokens.json).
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
    fontFamily: "\"Geist Variable\", \"Geist\", -apple-system, BlinkMacSystemFont, \"SF Pro Text\", sans-serif"
    fontSize: "2rem"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.02em"
    fontFeature: "\"tnum\", \"lnum\""
  title:
    fontFamily: "\"Geist Variable\", \"Geist\", -apple-system, BlinkMacSystemFont, \"SF Pro Text\", sans-serif"
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.01em"
  body:
    fontFamily: "\"Geist Variable\", \"Geist\", -apple-system, BlinkMacSystemFont, \"SF Pro Text\", sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.45
    letterSpacing: "0em"
  small:
    fontFamily: "\"Geist Variable\", \"Geist\", -apple-system, BlinkMacSystemFont, \"SF Pro Text\", sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "0em"
rounded:
  sm: "6px"
  md: "8px"
  lg: "12px"
  pill: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  sm-md: "12px"
  md: "16px"
  lg: "24px"
  xl: "32px"
  xxl: "48px"
components:
  button-primary:
    backgroundColor: "{colors.ledger-navy}"
    textColor: "{colors.card-white}"
    rounded: "{rounded.md}"
    padding: "8px 14px"
  button-primary-hover:
    backgroundColor: "{colors.ledger-navy-hover}"
  button-secondary:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
  ledger-card:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.lg}"
    padding: "20px"
  sync-pill-synced:
    backgroundColor: "{colors.sync-synced-bg}"
    textColor: "{colors.sync-synced}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
  bank-inbox-badge:
    backgroundColor: "{colors.bank-private-bg}"
    textColor: "{colors.bank-private}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
---

# Design System: JGExpenses Web

## Overview

**Creative North Star: "Ledger Paper"**

JGExpenses Web adapts the cross-platform `Ledger Paper` design system (light default) and its `Midnight Ledger` dark pair for desktop and mobile browsers. Tokens are single-source W3C DTCG definitions in `../../design/tokens/*.tokens.json`, compiled via `moon run design:build` into Tailwind v4 `@theme` custom properties in `src/styles/tokens.css` and imported by `src/styles.css`.

The aesthetic is quiet, crisp, and accountable—built for reading shared financial records quickly without visual noise, marketing chrome, or ambiguous colour signals. Crisp white cards with hairline borders rest on a soft paper canvas; every monetary figure aligns vertically with tabular lining numerals; and status colour is reserved strictly for meaning (teal credit, orange debt, amber pending, emerald synced, rose error, sky owner-private bank inbox).

**Key Characteristics:**
- Crisp `1px` bordered cards on a calm canvas (`#f5f7fa` light / `#0b0f17` dark) with flat tonal layering instead of decorative shadows.
- Colour-blind-safe credit/debt palette (teal and orange), always paired with explicit text labels (`You lent`, `You borrowed`, `You are owed`, `You owe`).
- Offline-bundled `Geist Variable` typography (`@fontsource-variable/geist`) with a restrained 4-step `rem` scale and strict `tabular-nums lining-nums` on monetary values.
- Full system preference fidelity: dark theme (`prefers-color-scheme: dark` and `[data-theme="dark"]`), increased contrast (`prefers-contrast: more` meeting `7:1` pairs), and reduced transparency (`prefers-reduced-transparency: reduce`).
- Strict sentence case everywhere in UI chrome and `en-GB` day-first date alignment.

## Colors

A restrained, accessible paper-and-ink palette where colour signals financial direction, sync state, or owner privacy—never decoration.

### Primary
- **Ledger Navy** (`#1d3e8a`, token `--color-action-primary` / `--color-text-link` / `--color-focus-ring`): Primary action fill, inline links, active controls, and `2px` keyboard focus rings in light mode.
- **Ledger Navy Hover** (`#16306d`, token `--color-action-primary-hover`): Hover state for primary buttons and high-contrast light-mode link/primary token.
- **Midnight Ledger Primary:** In dark mode (`src/styles/tokens.css`), `action.primary` shifts to Cobalt `#2354cc` (hover `#1b43a8`) while `text.link` and `focus.ring` use Cobalt `#7ab3ff` so text actions stay readable on dark surfaces.

### Secondary
- **Credit Teal** (`#0a6c7d` light / `#45d0d6` dark, token `--color-money-credit`): Amounts owed to you or lent, and the leading Ledger Edge Rule accent when you are owed.
- **Debt Orange** (`#b03a0c` light / `#ff9466` dark, token `--color-money-debt`): Amounts you owe or borrowed, and the leading Ledger Edge Rule accent when you owe.
- **Bank Private Sky** (`#0369a1` text, `#e0f2fe` fill, `#bae6fd` border in light; `#38bdf8`, `#0c1b2a`, `#1e3a5f` in dark): Dedicated owner-private indicator for `Bank inbox` badges, count pills, and privacy header cues.

### Tertiary
- **Sync Synced Emerald** (`#047857`, `#ecfdf5`, `#a7f3d0` light; `#34d399`, `#0d261f`, `#164e3b` dark): Reserved strictly for synced status indicators.
- **Sync Pending Amber** (`#92400e`, `#fef3c7`, `#fde68a` light; `#f59e0b`, `#2a1f0b`, `#6b470d` dark): Reserved for inline unsynced outbox dots, badges, and disclaimers.
- **Sync Error Rose** (`#be123c`, `#fff1f2`, `#fecdd3` light; `#fb7185`, `#2d0d17`, `#881337` dark): Reserved strictly for sync/validation errors (`N could not sync`) and destructive delete actions.

### Neutral
- **Paper Canvas** (`#f5f7fa` light / `#0b0f17` dark, `--color-surface-canvas`): Page backdrop.
- **Card White** (`#ffffff` light / `#131926` dark, `--color-surface-card`): Elevated ledger containers, summary cards, and dialogs.
- **Paper Subtle** (`#eef2f6` light / `#1b2334` dark, `--color-surface-subtle`): Hover rows, neutral avatars, and subtle neutral pills.
- **Paper Border** (`#dce3ec` light / `#242e42` dark, `--color-surface-border`): Structural `1px` card and panel borders.
- **Paper Hairline** (`#eef2f6` light / `#1b2334` dark, `--color-surface-hairline`): Internal row dividers inside cards.
- **Input Border** (`#64748b`, `--color-surface-input-border`): Form field border guaranteeing `>= 3.0:1` non-text contrast in both themes.
- **Secondary Border** (`#cbd5e1` light / `#2e3b54` dark, `--color-action-secondary-border`): Outlined secondary button border.
- **Popover Ink** (`#0f172a` light / `#1e273a` dark, `--color-surface-popover`): Dark high-contrast pairwise breakdown popover in both themes.
- **Ink Primary** (`#0f172a` light / `#f4f7fb` dark, `--color-text-primary`): Headings, expense titles, and neutral monetary figures.
- **Ink Secondary** (`#475569` light / `#94a3b8` dark, `--color-text-secondary`): Muted metadata, paid totals, dates, and month headers. Never use opacity to fade text; use this token.
- **Ink Tertiary** (`#334155` light / `#cbd5e1` dark, `--color-text-tertiary`): Subordinate text and avatar initials.
- **Ink Placeholder** (`#64748b` light / `#94a3b8` dark, `--color-text-placeholder`): Empty-input example text.

### Named Rules
**The Teal-and-Orange Money Rule.** Use teal for credit and orange for debt (never red/green) because red-green colour blindness collapses those hues; always pair colour with a plain-English label.
**The Semantic-Tokens-Only Rule.** Components in `src/ui/` and `src/components/` consume Tailwind semantic tokens (`bg-surface-card`, `text-text-secondary`, `text-money-credit`) generated in `src/styles/tokens.css`, never raw hex values.
**The Dark-Action-Fill Rule.** In dark mode, `action.primary` (`#2354cc`) is strictly a button fill; inline text links, ticks, and focus rings use `text.link` (`#7ab3ff`) to preserve contrast on dark surfaces.
**The No-Silent-Netting Rule.** Keep `You are owed` (teal) and `You owe` (orange) visibly separated; never combine debts across different people into one number.

## Typography

**Display / Body / Label Font:** `Geist Variable` (offline-bundled via `@fontsource-variable/geist`), falling back to `"Geist", -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`. It provides crisp geometric clarity, strong small-size legibility, and verified OpenType tabular lining figures (`tnum`, `lnum`).

### Hierarchy
- **Display** (`2rem` / `32px`, bold `700`, line-height `1.15`, tracking `-0.02em`, `tabular-nums lining-nums`): Hero net balance figure on `GroupBalanceCard`.
- **Title** (`1.25rem` / `20px`, bold `700`, line-height `1.25`, tracking `-0.01em`): Page titles (`All expenses`, `Bank inbox`, group names).
- **Body** (`0.875rem` / `14px`, semibold `600` for row/card titles and your share; medium `500` for buttons; regular `400` for day numbers and sidebar items): Primary UI reading and interaction scale.
- **Small** (`0.75rem` / `12px`, medium `500` / regular `400`, line-height `1.4`): Paid totals, column labels, subtitles, month headers, dates, and status pills.
- **Touch input floor:** Form inputs render at `16px` on touch screens so iOS Safari does not auto-zoom on focus.

All font tokens are emitted in `rem` so browser font-size preferences scale cleanly; monetary values always render with uniform minor-unit decimals (e.g. `£35.46`).

## Layout

- **Desktop 3-column centered workspace:**
  - **Left rail:** Plain `JGExpenses` wordmark, `All expenses`, `Bank inbox` (with sky count badge), `Groups` list with `+` action on a single aligned text edge, and `Settings` in the footer (no global sync button in the sidebar footer).
  - **Center ledger card:** Page title paired with `+ Add expense`, `LedgerFilterBar`, and chronologically sorted (newest first) month-grouped uniform rows (`68px` min-height). On `All expenses`, row subtitles prefix the group name.
  - **Right rail:** `Group balances` (hero balance with Ledger Edge Rule, hover/focus pairwise popover, secondary `Settle up`, and other members with initials avatars—never repeating a duplicate `You` row). Selecting any ledger row swaps the right rail to the expense/receipt detail view (`← Balances`).
- **Mobile web:** Adapts to a 4-tab layout (`Groups`, `Activity`, `Inbox`, `Settings`) with screen headings matching desktop IA (`Groups`, `All expenses`, `Bank inbox`, `Settings`).
- **Spacing rhythm:** Strict scale from `src/styles/tokens.css` (`4px`, `8px`, `12px`, `16px`, `24px`, `32px`, `48px`). Outer margins stay generous around the centered desktop workspace.
- **Touch targets:** `TOUCH_TARGET_CLS` (`src/ui/tokens.ts`) raises controls to `44 × 44 px` minimum under `pointer-coarse:` while keeping desktop density compact for mouse pointers.

## Elevation & Depth

JGExpenses Web is **flat and bordered**—depth comes from crisp `1px` structural borders and tonal separation between `surface.canvas` and `surface.card`, not diffuse drop shadows.

### Shadow Vocabulary
- **Cards and ledger rows:** No drop shadow; use `1px solid var(--color-surface-border)` on `var(--color-surface-card)` with internal `1px` `var(--color-surface-hairline)` dividers.
- **Frosted chrome (reduced-transparency aware):** `.frosted-surface` and `.frosted-backdrop` in `src/styles.css` fall back to opaque `var(--color-surface-card)` with `backdrop-filter: none` under `prefers-reduced-transparency: reduce`.
- **Pairwise breakdown popover:** High-contrast dark surface (`var(--color-surface-popover)`) with inverse light text in both themes so it lifts cleanly above card borders.

## Shapes

- **Small (`6px`, `--radius-sm`):** Inline micro-badges and compact inner accents.
- **Medium (`8px`, `--radius-md`):** Primary, secondary, ghost, and danger buttons (`src/ui/Button.ts`), form inputs, and interactive controls.
- **Large (`12px`, `--radius-lg`):** `LedgerCard`, `GroupBalanceCard`, dialogs, and container panels.
- **Pill (`9999px`, `--radius-pill`):** `SyncStatusPill`, `Bank inbox` count badges, and circular `Avatar` initials badges.
- **Ledger Edge Rule:** A `4px` leading accent bar on `GroupBalanceCard` (teal credit, orange debt, neutral border settled).

## Components

Shared primitives live in `src/ui/` (`Button.ts`, `tokens.ts`, `Layout.ts`, `DataDisplay.ts`, `Feedback.ts`, `Form.ts`, `Navigation.ts`, `Overlay.ts`, `Typography.ts`) and feature views in `src/components/`.

- **Buttons (`src/ui/Button.ts`):** Crisp, restrained action controls (`rounded-md`, `transition-colors`, `2px` focus ring offset `2px`). Variants: `primary` (Ledger Navy fill, inverse white text, hover `#16306d`), `secondary` (white surface, `#cbd5e1` border, dark text, canvas hover), `ghost` (secondary text, subtle hover fill), `link` (Ledger Navy text link, underline hover), `danger` (rose tint surface, rose border, rose text). Disabled states use `opacity-50` (`opacity-45` secondary) and `cursor-default`.
- **SyncStatusPill:** Compact tinted pill (`rounded-pill`) with status dot for `synced` (emerald), `pending` (amber), and `error` (rose), plus inline `• Unsynced` row markers and `N could not sync` error details.
- **Avatar:** Circular initials badge (`surface.subtle` fill, `surface.border` ring, `text.tertiary` initials) used in `Group balances` member lists.
- **LedgerCard:** Primary white container (`surface.card`, `1px` `surface.border`, `12px` radius) grouping month-divided ledger rows, summaries, or inbox items with `surface.hairline` dividers.
- **ExpenseRow (`src/components/GroupLedger.ts`):** Uniform `68px` min-height row with left-aligned day-first date (`14` over `Dec`) matching month header edges, title, calm muted paid/FX/group metadata (`Est. rate` inline when offline), and right-aligned `You lent` / `You borrowed` share in teal/orange (or muted `Settled` payment).
- **LedgerFilterBar:** Search by description/merchant plus member, date, type, and currency filters above a ledger, showing result count, `Clear filters`, and empty-results copy; balances always reflect the whole ledger.
- **GroupBalanceCard (`src/components/GroupLedger.ts`):** Hero net balance (`display` scale, `tabular-nums`) with `4px` Ledger Edge Rule, unsynced count disclaimer when applicable, secondary `Settle up` button, and per-member list with initials avatars and hover/focus pairwise breakdown popovers (never duplicating `You`).
- **QuickAddExpense (`src/components/AddExpenseDialog.ts`):** Offline-capable modal dialog with group selector (moving a new expense to another group preserves description, date, and amount), amount first, description, natural-language payer/split sentence (`Paid by you and split equally`), date, and `Repeat`. Closing with edits confirms before discarding.
- **ReceiptItemAssigner (`src/components/ReceiptItemAssigner.ts`):** Line-item checklist inside expense detail with participant chips and live fair-rounded split preview.
- **BankInboxRow (`src/components/SplitBankDialog.ts` / inbox views):** Owner-private row with `bank.private*` privacy cue (`Private to you until split`), right-aligned amount, `Not shared` dismiss (with `Undo`), and `Split` group picker.

## Do's and Don'ts

### Do:
- **Do** use semantic Tailwind tokens from `src/styles/tokens.css` (generated by `moon run design:build`) for every colour, spacing, radius, and type size.
- **Do** pair credit teal (`#0a6c7d` / `#45d0d6`) and debt orange (`#b03a0c` / `#ff9466`) with plain-English labels (`You lent`, `You borrowed`, `You are owed`, `You owe`).
- **Do** apply `tabular-nums lining-nums` on every monetary amount and keep uniform pence (`£35.46`).
- **Do** use strict sentence case in UI chrome and `en-GB` day-first date alignment (`14 Dec`).
- **Do** preserve `2px` visible keyboard focus rings (`outline-focus-ring`, `2px` offset) and `44 × 44 px` coarse-pointer touch targets (`TOUCH_TARGET_CLS`).
- **Do** verify colour contrast changes with `moon run design:ci` (`design/check-contrast.mjs`) across light, dark, and increased-contrast modes.

### Don't:
- **Don't** hardcode raw hex values or palette primitives inside `src/ui/` or `src/components/`.
- **Don't** use green/red for credit/debt or use `sync.error` rose outside errors and destructive deletion.
- **Don't** fade text with opacity to make it quieter—use `text-text-secondary`.
- **Don't** rely on a pale fill alone to communicate selection; add a tick, edge bar, or solid `action.primary` fill plus accessible state.
- **Don't** net debts across different people into a single summary figure or place a global sync button in the desktop sidebar footer.
- **Don't** use Title Case, ALL CAPS, or technical FX jargon such as `"Cached FX"` (use `Est. rate`).
