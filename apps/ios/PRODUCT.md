# Product

<!-- impeccable:product-schema 1 -->

## Platform

ios

## Users

Primary users are people in small, trusted groups—partners, flatmates, close friends, and travel companions—who regularly share everyday or trip expenses and want an accurate, low-friction way to track and settle up on iPhone and iPad.

Distribution starts on TestFlight (invite-only / small beta), with the option to open publicly later.

## Product Purpose

The JGExpenses iOS app (`apps/ios`) is the native SwiftUI client for JGExpenses on iPhone and iPad. It gives groups instant, offline-first expense capture, exact per-person balances, receipt itemisation, and an owner-private bank statement inbox using native iOS navigation, gestures, and accessibility.

Success means users trust the numbers completely, capture expenses immediately regardless of connectivity, reconcile shared bank purchases without exposing personal spending, and retain full ownership of their data.

## Positioning

- **True offline-first capture and honest balances:** Thin SwiftUI client over the shared Rust domain and local-first sync engine (`core/core-uniffi`), with Swift supplying networking, storage, and email sign-in (`JGExpenses/Platform/`). Expense entry never blocks on network connectivity, unsynced state is surfaced inline and warned about before settling, odd pennies round fairly to the payer's own share, and balances across different people are never silently netted together (`You are owed` and `You owe` always remain separate).
- **Owner-private bank statement inbox:** Each person imports their own bank statements into a strictly private inbox and selectively splits shared purchases (once) into a group or dismisses personal transactions (`Not shared`), never exposing private bank activity inside shared group ledgers.
- **Calm, zero-bloat Splitwise replacement:** Non-commercial and free of daily expense caps, paywalls, and ad clutter, with direct Splitwise CSV import (including member mapping and deduplication preview).
- **Full data ownership and transparency:** Passwordless email OTP sign-in, full JSON export of profile, group ledgers, and bank inbox, and permanent account deletion (anonymizing historical shared expenses once balances are zero and pending changes are synced).

## Operating Context

- Native SwiftUI client targeting iPhone (including landscape rotation) and iPad (split view with `sidebarAdaptable` tabs), distributed via TestFlight.
- Universal invite links (`https://jgexpenses.joshuagawley.com/join/…`) open the app directly; an invite opened while signed out is preserved until after sign-in. Builds targeting another server paste the link or code under Groups → Join with invite.
- Covers real-world situations with intermittent or absent connectivity (travel, transit, restaurants, supermarkets), splitting itemised receipts, reconciling personal bank statements into group ledgers, and recording recurring shared obligations via scheduled settlements and repeating expenses.
- Groups-only mental model: two-person ledgers are simply groups (no separate Friends list).

## Capabilities and Constraints

### Confirmed capabilities
- Offline-first group ledgers with background/explicit sync, clear unsynced indicators, server-refusal diagnostics (`N could not sync`), and settlement warnings.
- Expense splitting by equal shares, exact amounts, share weights, or percentages, with fair odd-penny rounding to the payer.
- Multi-currency expenses converted to each group's base currency using daily ECB/Frankfurter FX rates, with plain-English offline estimated-rate fallback (`Est. rate`).
- Simplified group debts paired with unnetted cross-group `You are owed` and `You owe` summaries and pairwise breakdown sheets.
- Receipt uploads (JPEG, PNG, WebP, plain text) with AI line-item parsing and per-item participant assignment.
- Owner-private bank statement import supporting CSV presets (Monzo, Starling, Barclays, HSBC, Lloyds, Amex, Revolut, generic CSV) and OFX/QFX files; each transaction can be split once or dismissed as `Not shared` with undo.
- Scheduled recurring settlements and repeating expenses (weekly, fortnightly, monthly).
- Ledger search and filtering by description/merchant, member, date, type, and currency (balances always reflect the whole ledger).
- Splitwise CSV import with automatic member-matching suggestions and deduplication preview.
- Passwordless email OTP authentication (Neon Managed Auth), display-name onboarding, full JSON data export, and account deletion.

### Durable constraints
- **Native iOS parity within the adaptive product:** Share the exact domain rules, terminology, and mental model with the Web and Android apps (see `../../PRODUCT.md`) while honoring Apple HIG navigation, gestures, and system controls.
- **Localization hygiene:** All user-facing text lives in `JGExpenses/Localizable.xcstrings` (kept in sync via `moon run ios:strings`); tests fail on unlocalized strings or catalogue drift. Layouts must tolerate doubled strings (`-NSDoubleLocalizedStrings YES`).
- **Non-commercial:** Free of paywalls, paid tiers, daily expense limits, and advertising.
- **Financial & privacy invariants:** Integer minor-unit accounting; extra odd pennies go to the payer; never net debts across different people; former members leave only at zero net balance and later edits may never give them a balance again; bank transactions remain strictly owner-private and splittable at most once.
- **Native interaction rules:** Preserve left-edge swipe back, confirm before discarding edited forms, ask for the group first when adding a new expense, and keep group titles clear of sync status when space is short.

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
- **Public release timeline:** Criteria and timing for moving from invite-only TestFlight beta to open public availability.

## Brand Commitments

- **Current name:** `JGExpenses` (permanence undecided for public launch).
- **Voice & copy rules:** Calm, direct, plain-English financial copy (avoid technical jargon such as "Cached FX" in favour of `Est. rate`). Strict sentence case everywhere in UI chrome (no Title Case or ALL CAPS). Locale-aware dates (`en-GB` day-first default).
- **Existing brand assets:**
  - `JGExpenses/Assets.xcassets/AppIcon.appiconset/icon.png`
- **Design system:** Visual direction, tokens, and component contracts are defined in `DESIGN.md` (generated from `../../design/tokens/*.tokens.json` and aligned with `../../design/DESIGN.md`).

## Evidence on Hand

- `../../PRODUCT.md` — shared cross-platform product record.
- `../../GLOSSARY.md` — canonical domain language and avoided synonyms.
- `../../design/DESIGN.md` — canonical cross-platform design system specification and financial UX invariants.
- `README.md` — iOS build, localization, and invite-link workflows.
- `JGExpenses/Localizable.xcstrings` — string catalogue enforced by `JGExpensesTests/`.
- **Not on hand (do not fabricate):** No public user testimonials, case studies, press coverage, store ratings, usage benchmarks, or pricing tiers exist; the product is pre-public / invite-only beta.

## Product Principles

1. **Honest math, never hidden netting:** Always separate what you are owed from what you owe across different people, assign odd pennies to the payer, and preserve immutable zero-balance rules for former members.
2. **Offline-first without illusion:** Never block expense entry on network state, and surface unsynced changes and offline FX estimates plainly before users settle up.
3. **Strict privacy boundary for personal finances:** Keep imported bank transactions visible only to their owner until explicitly split into a shared group.
4. **One domain, native to iOS:** Keep rules, terminology, and mental model identical across Web, iOS, and Android while respecting Apple HIG conventions on iPhone and iPad.
5. **Calm utility over engagement:** Stay free of paywalls, ads, and social noise, with full data portability (Splitwise import, JSON export, clean deletion).

## Accessibility & Inclusion

- **WCAG 2.1 AA** contrast floor across Light and Dark appearances (`>= 4.5:1` for normal text, `>= 3.0:1` for UI components).
- **Increase Contrast** (`accessibilityContrast == .high`) switches to `LightContrast` / `DarkContrast` palettes (`>= 7:1` text and key border pairs).
- **Apple HIG Dynamic Type** across all screens; at accessibility sizes, a row's amount stacks beneath its name on a single line.
- Minimum **`44 × 44 pt`** hit targets on every interactive control and an **`11 pt`** text floor.
- Monospaced digits (`.monospacedDigit()`) on monetary figures and dates for crisp vertical scanning.
- Plain-English copy and strict terminology consistency to prevent ambiguity around money owed and paid.
