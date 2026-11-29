# Requirements

## Core Data Model

### Accounts
- Track multiple accounts across different banks/ecosystems.
- A new account starts at a zero balance (there is no separate starting-balance field). Money already on it is entered as a **balance correction** (see Transactions), so it never counts as income and history imported from before it does not count it twice; the import is to offer turning an opening income entered earlier into one.
- An account is either **cash** (money in hand, like a wallet) or not; this is what reports split cash from non-cash by. An ATM withdrawal is a transfer into a cash account.

### Transactions
- Three kinds of transaction: **expense** (account → world), **income** (world → account), **transfer** (between accounts). There is no type field: the kind follows from which sides are accounts.
- Beside them, a **balance correction** sets an account's balance at a moment: the user types what the account holds (cash counted, the bank's figure), and the difference from the app's balance just before it is derived, never stored. It is not spending, income or savings, so budgets and reports never count it, and rows dated before it no longer change the balance after it.
- Each transaction has:
  - **Account currency amount** — what was debited/credited on the account.
  - **Purchase currency amount** — the actual currency of the purchase (e.g., spent 1200 KZT but it was really 900 AMD).
  - **Categories** (at least one, see Categories), a **merchant**, a **location**, a **journey** and plain **tags**: all of them tags of different kinds (see Tags).
  - **Datetime + timezone + location**: the device's position, matched to a known location, a hierarchy from country down to a single venue (FIAS-level granularity).
  - **Date override** — logical date can differ from transaction date (e.g., tickets bought in December for a January trip).
  - **Description** — the user's own note, and separately what an import read (OCR, bank API, bank statement, …), kept as JSON.
  - **Cash vs. non-cash** — taken from the account (see Accounts), not stored per transaction.

### Currency & Exchange Rates
- Store exchange rate history.
- Map any currency used across the entire history to a user-chosen base currency (USD/EUR/etc.).

### Categories
- Every transaction has at least one category: expenses, income and transfers alike. Each amount counts in exactly one category, so category totals do not overlap (tag totals do).
- A transaction can be split across several categories. Each part has both the *from* and the *to* amount; editing one recalculates the other at the transaction's own rate. See [docs/plans/2026-10-26-category-vs-tag-decisions.md](docs/plans/2026-10-26-category-vs-tag-decisions.md).

### Tags
- One tags table for five kinds: **category**, **merchant**, **location**, **journey** and plain **tag**. Only plain tags show as `#tag`; the other kinds have their own fields.
- Tags form a hierarchy within their kind and can be renamed.
- Tags support **synonyms**: `#wildberries` == `#wb`. Merging one tag into another makes its name a synonym.

### Time Periods
- Named time periods (e.g., vacations, rental stays at a specific apartment) that span date ranges. These are **journeys**: journey tags with start and end dates.
- Usable as aggregation intervals.

## Budgets
Agreed with Pavel 2026-11-10: [Q&A record](docs/plans/2026-11-10-budgets-decisions.md), [design](docs/plans/2026-11-10-budgets-design.md).
- A budget is a rule over tags of every kind (with and / or / not), accounts and what it counts (spending net of refunds, income, or savings as transfers into chosen accounts), with a limit for a period. A rule may reuse another budget's rule; single transactions can be forced in or left out.
- Gauges show, for the current or any past or future period: spent so far, what is booked for later in the period, where it will end, today's pace, the limit and the carry-over; and how earlier periods went.
- Limits, rules, groups and periods change over time, and past periods keep what applied then. A change asks whether it applies from this period on, from the next, to this period only, or to all history (only after typing "rewrite history"). A new limit can be suggested from the median or average spending (or limits) of past periods.
- Periods are named and shared by budgets: every N days, weeks (three kinds of week), months or years; a payday month that starts on a fixed day or when the salary arrives; one-off date ranges, journeys, or no period. A new period can be started by hand.
- Groups set priorities: by default a transaction counts in every budget it matches; a group can count it only once inside it, and keep what it counts out of groups below (personal money that must not leak into the family's budgets).
- Carry-over per budget: drop, keep in its own pile (with a cap and an expiry), or send to another budget's pile; leftover and overspend each their own way.
- Money can be moved between budgets and between periods of one budget (spreading a big purchase over months); a move is not a transaction.
- Income and refunds are different: a category can be an income category, whose income is earnings; income elsewhere is a refund that rolls a spending budget back.
- Budgets are never deleted: they are archived (kept with their history, out of the page's groups; the current period dropped, cut at today, or kept; never the past), and an archived one can be hidden from the archive list.
- Everything with more than one sensible meaning is a choice in the form, preset to a default; display preferences live in Settings.

## Aggregation & Reporting
- Aggregate by: time intervals (day/month/year/custom periods, journeys), categories, merchants, locations, tags, accounts, purchase currency, account currency, mapped base currency, cash vs. non-cash.

## Import
- Import bank statements (format TBD).
- Import push notifications (format TBD).

## Sync
- Offline-first: the app works fully standalone; sync is opportunistic when online.
- Multi-device: any number of user devices share one logical database via a chosen cloud target.
- Pluggable sync provider — at minimum Supabase, S3-compatible (Backblaze B2 / Cloudflare R2), and GitHub repository as candidates. One is active at a time; credentials for all three are persisted so switching is friction-free. **Implemented** (unit-tested against in-memory fakes; not yet verified against the live services): see [docs/plans/2026-05-28-sync-backends-plan.md](docs/plans/2026-05-28-sync-backends-plan.md) (GitHubCsvBackend, SqliteBlobBackend with Supabase + S3 transports).
- Each device has a user-editable name used as its identity in sync metadata; defaults to a UA-derived name with a random 8-char suffix to keep un-renamed devices distinguishable. **Implemented:** see [docs/plans/2026-05-28-sync-settings-plan.md](docs/plans/2026-05-28-sync-settings-plan.md).
- Settings exposes sync status as read-only data: last sync (timestamp, uploader, hash), current local-database hash, and the last cached remote snapshot. Opening Settings never triggers a network call. **Implemented:** see [docs/plans/2026-05-28-sync-settings-plan.md](docs/plans/2026-05-28-sync-settings-plan.md).
- Settings exposes per-provider credential fields. Stored plaintext in localStorage — the realistic threat model (XSS) already loses the whole SQLite database, so at-rest encryption of tokens gains nothing meaningful.
- All settings are per-device and never synced: the SQLite `settings` table (layout, theme) and the localStorage sync state (device name, provider config and credentials, sync snapshots, last error). Without its own provider config a device would not know where to sync from.
