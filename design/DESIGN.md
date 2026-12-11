# JGExpenses Design System

> **Philosophy:** Shared **tokens, mental model, and domain components** across Web, iOS, and Android—paired with **platform-native navigation and ergonomics**.

---

## 1. How Cross-Platform Consistency Works

1. **Single-Source Tokens (`design/tokens/*.tokens.json`):**
   - Authored in the **W3C Design Tokens (DTCG)** JSON format (`$type`, `$value`, `{alias}`).
   - Compiled by **Style Dictionary** (`just build-tokens`) into:
     - **Web:** `apps/web/src/styles/tokens.css` (Tailwind v4 `@theme` semantic utilities, e.g. `bg-surface-card`, `text-money-credit`, `bg-sync-pending`).
     - **iOS:** `apps/ios/DesignSystem/Generated/DesignTokens.swift` (`DesignTokens` Swift enum).
     - **Android:** `apps/android/app/src/main/java/com/jgexpenses/design/generated/DesignTokens.kt` (`DesignTokens` Compose object).
   - **Rule:** UI components consume **semantic** tokens (`surface.*`, `text.*`, `money.*`, `sync.*`, `bank.*`), never raw hex values or palette primitives. That way updating `design/tokens/` after sketching reskins all three platforms in one command.
2. **Shared Domain Logic (`core/`):**
   - Because `core/sync-core` computes `GroupState`, `DebtTransfer`, pending outbox counts, FX conversions, and receipt splits identically on Web (WASM), iOS (UniFFI), and Android (UniFFI), every screen renders the exact same state machine.
3. **Platform-Native Navigation & Chrome:**
   - **Web (`apps/web`):** Responsive layout, `@effect/ui` Elm Architecture, keyboard shortcuts.
   - **iOS (`apps/ios`):** `NavigationStack`, `TabView`, native `.sheet` drawers, SF Symbols.
   - **Android (`apps/android`):** Material 3 `NavigationBar`, FAB, `ModalBottomSheet`, Material Symbols.

---

## 2. Core Financial UX Invariants (All 3 Platforms)

1. **Tabular Numerals Everywhere:** All monetary amounts use tabular/monospaced figures (`tabular-nums` on Web, `.monospacedDigit()` on SwiftUI, `fontFeatureSettings = "tnum"` in Compose) so pence/cents columns align vertically.
2. **Offline-First Honesty:** Never block entry on network state. Offline actions immediately appear in the ledger with a `SyncStatusPill` (`Synced` vs `Sync (N offline)` vs `Sync error`).
3. **Private vs. Shared Visual Boundary:** UK Open Banking transactions live in a strictly owner-private **Bank Inbox** accented with `bank.privateAccent` and explicit lock/privacy affordance. Nothing becomes visible to a group until the user explicitly promotes it.
4. **Original + Converted FX Clarity:** Foreign expenses always show the original currency amount alongside the converted group-base currency equivalent (e.g. `€10.00 (£8.55)`).

---

## 3. Shared Component Vocabulary

Implement these components with matching names and props/states on Web, iOS, and Android:

| Component | Purpose | Key Tokens |
|---|---|---|
| `MoneyText` | Formats integer minor units with ISO-4217 currency + tabular digits + optional credit/debt tone | `money.credit`, `money.debt`, `money.neutral` |
| `SyncStatusPill` | Interactive badge/button showing online sync state & pending offline outbox count | `sync.synced`, `sync.pending`, `sync.error` |
| `ExpenseRow` | Ledger list item showing description, payer, original + base FX amount, and concurrent-edit badge | `surface.card`, `surface.border`, `text.*` |
| `GroupBalanceCard` | Top summary showing net balance and simplified debt transfers for the active group | `surface.card`, `money.*` |
| `QuickAddExpense` | Zero-friction offline-capable expense form (inline card on Web, bottom sheet on iOS/Android) | `surface.card`, `surface.input`, `action.primary` |
| `ReceiptItemAssigner` | Phase 2: Line-item checklist with participant chips and live penny-exact tax/discount preview | `surface.card`, `action.primary`, `money.neutral` |
| `BankInboxRow` | Phase 3: Private bank transaction row with 1-tap "Split in Group" promotion action | `bank.privateAccent`, `surface.card` |

---

## 4. Workflow After Sketching

1. Update colors, spacing, and radii in `design/tokens/base.tokens.json` and `design/tokens/semantic.tokens.json`.
2. Run `just build-tokens` to regenerate Web CSS, SwiftUI, and Jetpack Compose token files.
3. Run `just fmt && just lint && just test` to verify all platforms stay green.
