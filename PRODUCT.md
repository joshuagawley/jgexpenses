# Product

<!-- impeccable:product-schema 1 -->

## Platform

adaptive

## Users

Primary users are people in small, trusted groups—partners, flatmates, close friends, and travel companions—who regularly share everyday or trip expenses and want an accurate, low-friction way to track and settle up.

Distribution starts invite-only / small beta, with the option to open publicly later.

## Product Purpose

JGExpenses is an offline-first shared expense tracker for small groups paired with a private bank statement inbox for each person. It exists so groups can record shared spending anywhere, inspect exact per-person balances without surprises, and settle up cleanly—without paywalls, ads, or social clutter.

Success means groups trust the numbers completely, capture expenses immediately regardless of connectivity, reconcile shared bank purchases without exposing personal spending, and retain full ownership of their data.

## Positioning

- **True offline-first capture and honest balances:** Expense entry never blocks on network connectivity. Unsynced state is surfaced inline and warned about before settling, odd pennies round fairly to the payer's own share, and balances across different people are never silently netted together (`You are owed` and `You owe` always remain separate).
- **Owner-private bank statement inbox:** Each person imports their own bank statements into a strictly private inbox and selectively splits shared purchases (once) into a group or dismisses personal transactions (`Not shared`), never exposing private bank activity inside shared group ledgers.
- **Calm, zero-bloat Splitwise replacement:** Non-commercial and free of daily expense caps, paywalls, and ad clutter, with direct Splitwise CSV import (including member mapping and deduplication preview).
- **Full data ownership and transparency:** Passwordless email OTP sign-in, full JSON export of profile, group ledgers, and bank inbox, and permanent account deletion (anonymizing historical shared expenses once balances are zero and pending changes are synced).

## Operating Context

- Used across three client apps sharing one Rust domain and local-first sync engine (`shared/domain`, `core/*`): Web PWA (`apps/web`), native iOS SwiftUI (`apps/ios`), and native Android Jetpack Compose (`apps/android`).
- Covers real-world situations with intermittent or absent connectivity (travel, transit, restaurants, supermarkets), splitting itemised receipts, reconciling personal bank statements into group ledgers, and recording recurring shared obligations via scheduled settlements.
- Groups-only mental model: two-person ledgers are simply groups (no separate Friends list). Members join via invite links, which open the iOS and Android apps where installed and the web app otherwise, or by pasting a link or code.
- Current deployment targets Cloud Run (API + static Web/WASM), TestFlight (iOS), and Google Play Internal testing (Android).

## Capabilities and Constraints

### Confirmed capabilities
- Offline-first group ledgers with background/explicit sync and clear unsynced indicators and settlement warnings.
- Expense splitting by equal shares, exact amounts, share weights, or percentages, with fair odd-penny rounding to the payer.
- Multi-currency expenses converted to each group's base currency using daily ECB/Frankfurter FX rates, with plain-English offline estimated-rate fallback (`Est. rate`).
- Simplified group debts paired with unnetted cross-group `You are owed` and `You owe` summaries.
- Receipt uploads (JPEG, PNG, WebP, plain text) with AI line-item parsing and per-item participant assignment.
- Owner-private bank statement import supporting CSV presets (Monzo, Starling, Barclays, HSBC, Lloyds, Amex, Revolut, generic CSV) and OFX/QFX files; each transaction can be split once or dismissed as `Not shared`.
- Scheduled recurring settlements (weekly, fortnightly, monthly).
- Repeating expenses (weekly, fortnightly, monthly), recorded on the day they are due and editable by any member.
- Ledger search and filtering by description/merchant, member, date, type, and currency (balances always reflect the whole ledger).
- Splitwise CSV import with automatic member-matching suggestions and deduplication preview.
- Passwordless email OTP authentication (Neon Managed Auth), display-name onboarding, full JSON data export, and account deletion.

### Durable constraints
- **Adaptive multi-platform product:** Share one mental model, domain rules, and terminology across Web PWA, native iOS, and native Android while adapting navigation and ergonomics to each OS.
- **Non-commercial:** Free of paywalls, paid tiers, daily expense limits, and advertising.
- **Financial & privacy invariants:** Integer minor-unit accounting; extra odd pennies go to the payer; never net debts across different people; former members leave only at zero net balance and later edits may never give them a balance again; bank transactions remain strictly owner-private and splittable at most once.

### Confirmed domain terminology (`GLOSSARY.md`)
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
  - Web favicon & PWA icons: `apps/web/public/favicon.svg`, `apps/web/public/apple-touch-icon.png`, `apps/web/public/icons/icon-192.png`, `apps/web/public/icons/icon-512.png`, `apps/web/public/icons/icon-maskable-512.png`
  - iOS app icon: `apps/ios/JGExpenses/Assets.xcassets/AppIcon.appiconset/icon.png`
  - Android launcher & navigation drawables: `apps/android/app/src/main/res/`
- **Existing design system:** Visual direction, tokens, and component contracts live separately in `design/DESIGN.md` and `design/tokens/`.

## Evidence on Hand

- `GLOSSARY.md` — canonical domain language and avoided synonyms.
- `design/DESIGN.md` — established cross-platform design system specification and financial UX invariants.
- Implemented multi-platform application (`apps/web`, `apps/ios`, `apps/android`, `backend`, `shared/domain`, `core/*`), Storybook stories and fixtures (`apps/web/src/stories/`), and Playwright E2E tests (`apps/web/e2e/`).
- **Not on hand (do not fabricate):** No public user testimonials, case studies, press coverage, store ratings, usage benchmarks, or pricing tiers exist; the product is pre-public / invite-only beta.

## Product Principles

1. **Honest math, never hidden netting:** Always separate what you are owed from what you owe across different people, assign odd pennies to the payer, and preserve immutable zero-balance rules for former members.
2. **Offline-first without illusion:** Never block expense entry on network state, and surface unsynced changes and offline FX estimates plainly before users settle up.
3. **Strict privacy boundary for personal finances:** Keep imported bank transactions visible only to their owner until explicitly split into a shared group.
4. **One domain, native to each OS:** Keep rules, terminology, and mental model identical across Web, iOS, and Android while respecting each platform's native interaction conventions.
5. **Calm utility over engagement:** Stay free of paywalls, ads, and social noise, with full data portability (Splitwise import, JSON export, clean deletion).

## Accessibility & Inclusion

- **WCAG 2.1 AA** contrast floor across all surfaces (`>= 4.5:1` for normal text, `>= 3.0:1` for UI components).
- Platform-native accessibility and ergonomics: Apple HIG Dynamic Type and minimum `44 × 44 pt` hit targets on iOS; Material 3 type scaling and minimum `48 × 48 dp` hit targets on Android.
- Tabular lining numerals everywhere monetary values are shown so figures align cleanly for scanning.
- Plain-English copy and strict terminology consistency to prevent ambiguity around money owed and paid.
