# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary users are people in small, trusted groups—partners, flatmates, close friends, and travel companions—who regularly share everyday or trip expenses and want an accurate, low-friction way to track and settle up on desktop or mobile browsers.

Distribution starts invite-only / small beta, with the option to open publicly later.

## Product Purpose

The JGExpenses web app (`apps/web`) is the offline-first Progressive Web App client for JGExpenses. It delivers the full group-expense ledger, pairwise balance inspection, receipt parsing, and owner-private bank statement inbox in the browser—and serves as the universal fallback when an invite link is opened without the native iOS or Android app installed.

Success means users trust the numbers completely, capture expenses immediately regardless of connectivity, reconcile shared bank purchases without exposing personal spending, and retain full ownership of their data.

## Positioning

- **True offline-first capture and honest balances:** Powered by the shared Rust/WASM domain and local-first sync engine (`core/core-wasm`). Expense entry never blocks on network connectivity. Unsynced state is surfaced inline and warned about before settling, odd pennies round fairly to the payer's own share, and balances across different people are never silently netted together (`You are owed` and `You owe` always remain separate).
- **Owner-private bank statement inbox:** Each person imports their own bank statements into a strictly private inbox and selectively splits shared purchases (once) into a group or dismisses personal transactions (`Not shared`), never exposing private bank activity inside shared group ledgers.
- **Calm, zero-bloat Splitwise replacement:** Non-commercial and free of daily expense caps, paywalls, and ad clutter, with direct Splitwise CSV import (including member mapping and deduplication preview).
- **Full data ownership and transparency:** Passwordless email OTP sign-in, full JSON export of profile, group ledgers, and bank inbox, and permanent account deletion (anonymizing historical shared expenses once balances are zero and pending changes are synced).

## Operating Context

- Desktop 3-column centered workspace and responsive 4-tab mobile web PWA built with Vite, TypeScript, `@effect/ui`, and Tailwind CSS v4 over the shared Rust/WASM core (`core/core-wasm`).
- Deployed as static Web/WASM assets on Cloud Run; serves invite links (`https://jgexpenses.joshuagawley.com/join/…`) whenever the native apps are not installed.
- Covers real-world situations with intermittent or absent connectivity (travel, transit, restaurants, supermarkets), splitting itemised receipts, reconciling personal bank statements into group ledgers, and recording recurring shared obligations via scheduled settlements and repeating expenses.
- Groups-only mental model: two-person ledgers are simply groups (no separate Friends list).

## Capabilities and Constraints

### Confirmed capabilities
- Offline-first group ledgers with background/explicit sync, clear unsynced indicators, server-refusal diagnostics (`N could not sync`), and settlement warnings.
- Expense splitting by equal shares, exact amounts, share weights, or percentages, with fair odd-penny rounding to the payer.
- Multi-currency expenses converted to each group's base currency using daily ECB/Frankfurter FX rates, with plain-English offline estimated-rate fallback (`Est. rate`).
- Simplified group debts paired with unnetted cross-group `You are owed` and `You owe` summaries and hover/focus pairwise breakdown popovers.
- Receipt uploads (JPEG, PNG, WebP, plain text) with AI line-item parsing and per-item participant assignment.
- Owner-private bank statement import supporting CSV presets (Monzo, Starling, Barclays, HSBC, Lloyds, Amex, Revolut, generic CSV) and OFX/QFX files; each transaction can be split once or dismissed as `Not shared` with undo.
- Scheduled recurring settlements and repeating expenses (weekly, fortnightly, monthly).
- Ledger search and filtering by description/merchant, member, date, type, and currency (balances always reflect the whole ledger).
- Splitwise CSV import with automatic member-matching suggestions and deduplication preview.
- Passwordless email OTP authentication (Neon Managed Auth), display-name onboarding, full JSON data export, and account deletion.

### Durable constraints
- **Web parity within the adaptive product:** Share the exact domain rules, terminology, and mental model with the native iOS and Android apps (see `../../PRODUCT.md`).
- **Non-commercial:** Free of paywalls, paid tiers, daily expense limits, and advertising.
- **Financial & privacy invariants:** Integer minor-unit accounting; extra odd pennies go to the payer; never net debts across different people; former members leave only at zero net balance and later edits may never give them a balance again; bank transactions remain strictly owner-private and splittable at most once.
- **Browser ergonomics:** No global sync button in the desktop sidebar footer; unsaved form edits prompt before discarding; `16px` minimum field text on touch screens to prevent iOS zoom.

### Confirmed domain terminology (`../../GLOSSARY.md`)
- **Net balance** (avoid: *Total*, *position*): what one member is owed or owes across a whole group, in the group's base currency.
- **Debt** (avoid: *IOU*, *transfer*): an amount one member owes another after the group's net balances have been simplified into the fewest practical payments.
- **Settlement** (avoid: *Repayment*, *reimbursement*): a recorded payment from one member to another that clears all or part of a debt.
- **Former member** (avoid: *Removed user*, *inactive member*): someone who has left a group with a zero net balance; their past expenses remain in history and no later change may give them a balance again.
- **Bank transaction** (avoid: *Bank row*, *inbox item*): a purchase imported from one person's bank statement, visible only to them, waiting in their bank inbox until split (once) or dismissed.

### Open / undecided decisions
- **Product name permanence:** Whether `JGExpenses` is the permanent public brand name or a working name to replace before any public launch.
- **Bank ingestion evolution:** Whether bank statement import remains file-based (CSV/OFX/QFX) or later adds live bank/Open Banking connections.
- **Locale expansion:** Whether localization expands beyond the current `en-GB` default and UK bank presets if opened publicly.
- **Public release timeline:** Criteria and timing for moving from invite-only beta to open public availability.

## Brand Commitments

- **Current name:** `JGExpenses` (permanence undecided for public launch).
- **Voice & copy rules:** Calm, direct, plain-English financial copy (avoid technical jargon such as "Cached FX" in favour of `Est. rate`). Strict sentence case everywhere in UI chrome (no Title Case or ALL CAPS). Locale-aware dates (`en-GB` day-first default).
- **Existing brand assets:**
  - `public/favicon.svg`
  - `public/apple-touch-icon.png`
  - `public/icons/icon-192.png`
  - `public/icons/icon-512.png`
  - `public/icons/icon-maskable-512.png`
- **Design system:** Visual direction, tokens, and component contracts are defined in `DESIGN.md` (generated from `../../design/tokens/*.tokens.json` and aligned with `../../design/DESIGN.md`).

## Evidence on Hand

- `../../PRODUCT.md` — shared cross-platform product record.
- `../../GLOSSARY.md` — canonical domain language and avoided synonyms.
- `../../design/DESIGN.md` — canonical cross-platform design system specification and financial UX invariants.
- `src/stories/` — Storybook stories and fixtures covering ledger, dialogs, filters, receipts, bank inbox, settings, and sign-in states.
- `e2e/` — Playwright end-to-end tests.
- **Not on hand (do not fabricate):** No public user testimonials, case studies, press coverage, store ratings, usage benchmarks, or pricing tiers exist; the product is pre-public / invite-only beta.

## Product Principles

1. **Honest math, never hidden netting:** Always separate what you are owed from what you owe across different people, assign odd pennies to the payer, and preserve immutable zero-balance rules for former members.
2. **Offline-first without illusion:** Never block expense entry on network state, and surface unsynced changes and offline FX estimates plainly before users settle up.
3. **Strict privacy boundary for personal finances:** Keep imported bank transactions visible only to their owner until explicitly split into a shared group.
4. **One domain, native to the browser:** Keep rules, terminology, and mental model identical across Web, iOS, and Android while honoring keyboard focus, URL navigation, and responsive desktop/mobile web ergonomics.
5. **Calm utility over engagement:** Stay free of paywalls, ads, and social noise, with full data portability (Splitwise import, JSON export, clean deletion).

## Accessibility & Inclusion

- **WCAG 2.1 AA** contrast floor across light and dark themes (`>= 4.5:1` for normal text, `>= 3.0:1` for UI components and field borders).
- High-contrast (`prefers-contrast: more`) and reduced-transparency (`prefers-reduced-transparency: reduce`) system preference support.
- Full keyboard navigation with visible `2px` focus rings (`2px` offset) on every interactive control.
- Minimum `44 × 44 px` hit targets on coarse-pointer (touch) devices and `16px` minimum input text size on touch screens to prevent iOS auto-zoom.
- Tabular lining numerals (`tabular-nums lining-nums`) everywhere monetary values appear.
- Plain-English copy and strict terminology consistency to prevent ambiguity around money owed and paid.
