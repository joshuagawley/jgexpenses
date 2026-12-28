# Release Notes Style Guide

Release notes are written for people using JGExpenses, not engineers reading git history.

## Voice & Spelling

- Use plain, direct **British English** (for example: *colours*, *organise*, *plainer*, *favourite*, *synchronised*).
- Prefer short sentences describing what people can now do or what changed on screen.
- Avoid internal jargon (crates, WASM, UniFFI, endpoints, migrations, CI, selectors, refactors).

## Domain Terminology

Follow `GLOSSARY.md`:

| Use | Avoid |
| --- | --- |
| **Net balance** | Total, position |
| **Debt** | IOU, transfer |
| **Settlement** | Repayment, reimbursement |
| **Former member** | Removed user, inactive member |
| **Bank transaction** | Bank row, inbox item |

## Structure Template

Do **not** include a `# vX.Y.Z` heading — GitHub Releases already displays the release title as H1. Omit any section with no entries.

```markdown
One-sentence plain summary of what this release brings.

## New

- **Feature name.** Short explanation of what it lets you do and any notable limit (such as needing a connection).

## Better

- Cross-platform improvements first.

### Web

- Web-only improvements.

### iOS

- iOS-only improvements.

### Android

- Android-only improvements.

## Fixed

- User-visible bug fixes described by symptom and outcome.

**Full changelog**: https://github.com/joshuagawley/jgexpenses/compare/vPREV...vNEXT
```

## Filtering Commits

- **Include:** `feat`, user-facing `fix`, noticeable `perf`, and copy/UI/accessibility changes people will see or feel.
- **Omit:** `ci`, `chore`, `refactor`, `test`, `docs`, agent/tooling setup, and dependency bumps unless they fix a user-visible problem or change how the app behaves.
- **Combine** related commits (e.g. backend + core + web + iOS + Android for one feature) into a single bullet.

## Reference Excerpt (from `docs/releases/v0.3.0.md`)

```markdown
Repeating expenses, search and filters, a refreshed look, and a more forgiving app on every screen size.

## New

- **Repeating expenses.** Set an expense to repeat weekly, fortnightly or monthly when you add it. It is added to the group on each due date. Any member can edit, pause or delete the schedule, and expenses already recorded stay as they were. Setting up or changing a schedule needs a connection.
- **Search and filters.** Find entries in a group or in All expenses by description, member, date, type or currency. Balances always reflect the whole ledger. This works offline too.

## Better

- Saved data opens straight away, without waiting for the server.
- Only your own balances are coloured, so it is easier to see where you stand.

### iOS

- Swipe a bank transaction to split or dismiss it.

## Fixed

- Someone can no longer leave a group just before their share of a due expense or settlement appears.

**Full changelog**: https://github.com/joshuagawley/jgexpenses/compare/v0.2.1...v0.3.0
```
