# Transactions List Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A read-only `/transactions` page listing transactions by day, with two row densities, three-currency amounts, a running balance for one account, filters, and dev-only demo data.

**Architecture:** Pure logic in a new `src/transactions/` module (filters, row model, running balance, day totals, demo data); one paged, filtered, keyset query in `TransactionsRepository` backed by two new expression indexes (migration 004); two composables in `src/views/` (the paged list, per-date rate tables); presentational components in `src/components/transactions/`; the page `src/views/TransactionsView.vue`.

**Tech Stack:** Vue 3 `<script setup>` + TypeScript, Pinia, PrimeVue 4 (Aura), Tailwind v4, wa-sqlite, Vitest + Vue Test Utils (jsdom).

**Spec:** [docs/plans/2026-10-28-transactions-list-design.md](2026-10-28-transactions-list-design.md) — read it in full before any task; section numbers below (§n) refer to it.

## Global Constraints

- Work in the worktree `.claude/worktrees/transactions-list`, branch `transactions-list`. Run commands there (`vitest.config.ts` excludes `.claude/worktrees/**` when run from the main checkout).
- Every task ends green on: `npm run test:unit -- --run`, `npm run type-check`, `npm run lint`, `npm run format`. Commit messages are conventional (`feat(transactions): …`) and end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- CLAUDE.md rules apply: every action is a PrimeVue `Button`; icon buttons get a label from `sm` up and an `aria-label` naming the target; derived values use `DERIVED_CLASS` (`src/components/derived.ts`) and a hover/focus title naming their source; every read-only money amount goes through `MoneyText.vue` (Hide amounts); never await network work inside `db.transaction`; repositories map columns with `src/db/columnMappers.ts`; ids are `UUID` / `ShortId`, money is `MoneyAmount`.
- Read-only: no row is clickable or looks clickable; no writes to transactions except the dev-only demo generator.
- The page's scroll container is `<main class="flex-1 min-w-0 overflow-auto">` in `AppLayout.vue`, not the window.
- Copy fixed by the spec: "Transactions"; "No transactions yet"; "Nothing matches"; "Clear filters"; "Filter"; override markers "accounted for 1 Nov" / "paid 28 Oct" with title "Date override: accounted for 1 Nov, paid on 28 Oct"; "Add demo transactions".
- Do not edit `TASKS.md` before Task 11.

## Review Focus

1. **Time zones near midnight** — a Tbilisi 01:00 on the 27th and a Berlin 23:00 on the 26th must land under the 27th and the 26th, days in order, rows never interleaved across days (Task 1 test `groups by the place's date even when moments cross`).
2. **Legs in another currency** — an account's leg in a different currency than the account moves neither its cached balance nor the running balance (Task 2 test `skips legs in another currency, like recalculateBalances`).
3. **Non-ASCII search** — "café" finds "Café", "рынок" finds "Рынок" in descriptions and tag names; SQLite `lower()`/`LIKE` fold ASCII only, so folding happens in JS (Task 3 test `finds descriptions and names ignoring case beyond ASCII`).
4. **No rate at all** — a day with a BTC expense and no BTC rate shows a bound and names the currency, never a wrong total; the row shows no ≈ line for it (Task 5 test `bounds a day with an amount that cannot be converted`).
5. **Dangling references after sync** — a transaction whose merchant, location or category tag is deleted or merged still renders: deleted tags are skipped, a merged one shows the tag it went into (Task 4 test `falls back when the merchant is deleted`).

---

### Task 1: The list query

**Files:**
- Create: `src/db/migrations/004_transaction_list.ts`
- Modify: `src/db/migrations/index.ts` (register in `ALL_MIGRATIONS`)
- Modify: `src/db/repositories/TransactionsRepository.ts` (export `TransactionCreateInput`; add the types and methods below)
- Modify: `src/db/tagReferences.ts` (export the private `arrayHas` and `PART_CATEGORY_ID` SQL helpers for reuse)
- Test: `src/db/repositories/__tests__/TransactionsRepository.list.spec.ts`

**Interfaces:**
- Produces (in `TransactionsRepository.ts`):
  ```ts
  export type TransactionListOrder = 'effective' | 'transaction_at'
  export interface TagMatch { kind: TagKind; ids: readonly ShortId[] }   // TagKind: the existing kind union used by TagCreateInput.kind
  export interface TransactionListFilter {
    accountId?: ShortId                                            // either side
    tag?: TagMatch                                                 // AND
    search?: { ids: readonly UUID[]; tags: readonly TagMatch[] }   // OR over all of them
    fromDay?: string    // only rows whose day <= fromDay ('YYYY-MM-DD')
    afterDay?: string   // only rows whose day > afterDay
  }
  export interface TransactionListCursor { day: string; jd: number; id: UUID }
  export interface TransactionListRow { transaction: Transaction; day: string; cursor: TransactionListCursor }
  export interface AccountLeg { id: UUID; value: number; scale: number; currency: string }  // signed: + into, − out of the account
  listPage(q: { filter: TransactionListFilter; order: TransactionListOrder; before?: TransactionListCursor | null; limit: number }): Promise<TransactionListRow[]>
  accountLegs(accountId: ShortId): Promise<AccountLeg[]>          // live legs, oldest first: the `transaction_at` list order reversed (day, moment, id); was moment-only until the final review
  descriptions(): Promise<{ id: UUID; description: string }[]>  // live rows with a note or a bank text (the note, and `description__auto.text` when there is one, joined by a newline)
  ```
- Order and day (spec §3): `effective` → day `substr(COALESCE(date_override_local, transaction_at_local), 1, 10)`, moment `julianday(COALESCE(date_override_local, transaction_at_local))`; `transaction_at` → day `substr(transaction_at_local, 1, 10)`, moment `julianday(transaction_at_local)`. Sort `day DESC, moment DESC, id DESC`; `before` is the keyset `(day, moment, id) < cursor`. Live rows only.
- Migration 004 (`version: 4`), `up` starting with `CREATE`: two partial indexes `WHERE deleted_at_utc IS NULL` — `idx_transactions_list_effective` on (the effective day expression, the effective moment expression, `id`) and `idx_transactions_list_at` on (the `transaction_at` day expression, its moment expression, `id`). The ORDER BY text must match the index expressions character for character (see the comment at `002_domain_schema.ts:185-187`).
- Tag matching per kind: `category` → any part's category id in `ids` (`PART_CATEGORY_ID` over `json_each(categories)`); `merchant` / `location` / `journey` → the id column in `ids`; `tag` → `arrayHas` over `tags`. Pass id lists as one JSON parameter (`IN (SELECT value FROM json_each(?))`), never one `?` per id.

- [ ] **Step 1: Write the failing tests** (real database via `newMigratedDb()`; tags via `new TagsRepository(db).create`, accounts via `AccountsRepository`, transactions via `TransactionsRepository.create` so the rules apply):
  - `pages newest first and continues from the cursor` — 5 rows over 3 days, `limit: 2`; pages concatenate to all 5 in `(day, moment, id)` DESC order, no duplicates.
  - `sits an overridden row under its override in effective order and under its own date in transaction_at order` — paid 2026-10-28, override 2026-11-01: `day` is `'2026-11-01'` / `'2026-10-28'`.
  - `groups by the place's date even when moments cross` — `2026-10-27T01:00:00+04:00` (Asia/Tbilisi) and `2026-10-26T23:00:00+01:00` (Europe/Berlin): days `'2026-10-27'` then `'2026-10-26'`.
  - `filters by account on either side`, `filters by a category part, a merchant, a location, a journey and a plain tag` (one test per kind, sub-tag ids passed explicitly), `ORs the search ids and tag matches`, `honours fromDay and afterDay`, `leaves out deleted rows`.
  - `accountLegs signs legs and orders them by transaction_at` and `descriptions lists live rows with a description`.
  - `the migration creates both indexes` (query `sqlite_master`).
- [ ] **Step 2: Run** `npx vitest run src/db/repositories/__tests__/TransactionsRepository.list.spec.ts` — expect FAIL (`listPage` is not a function).
- [ ] **Step 3: Implement** the migration, the exports and the three methods. Rows map through the existing private `rowToTransaction`.
- [ ] **Step 4: Run** the same command — expect PASS; then the full check set.
- [ ] **Step 5: Commit** `feat(transactions): a paged, filtered list query with list indexes`.

### Task 2: Running balance

**Files:**
- Create: `src/transactions/runningBalance.ts`
- Test: `src/transactions/__tests__/runningBalance.spec.ts`

**Interfaces:**
- Consumes: `AccountLeg` (Task 1).
- Produces: `runningBalances(legs: readonly AccountLeg[], currency: string): Map<UUID, MoneyAmount>` — the balance after each leg, oldest first, starting from zero; exact (BigInt, brought to the largest scale seen so far, as `recalculateBalances` does); a leg in another currency leaves the balance unchanged and still gets an entry.

- [ ] **Step 1: Write the failing tests:** `sums signed legs exactly across scales` (`-2370 @2`, `+100000 @2`, `-5 @1` → after each: `-23.70`, `976.30`, `975.80`); `skips legs in another currency, like recalculateBalances` (seed a real account with mixed legs, assert the last entry equals the account's balance after `recalculateBalances`); `empty legs give an empty map`.
- [ ] **Step 2: Run** `npx vitest run src/transactions/__tests__/runningBalance.spec.ts` — expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — expect PASS; full checks.
- [ ] **Step 5: Commit** `feat(transactions): running balance per account`.

### Task 3: Filters and the URL

**Files:**
- Create: `src/transactions/filter.ts`
- Test: `src/transactions/__tests__/filter.spec.ts`

**Interfaces:**
- Consumes: `TransactionListFilter`, `TagMatch` (Task 1); `subtreeIds`, `tagMatches` (`src/tags/tree.ts`); `mergedNamesByTag`, `foldCase` (`src/tags/otherNames.ts`).
- Produces:
  ```ts
  export interface ListFilterState { accountId: ShortId | null; tagId: ShortId | null; date: string | null; q: string }
  export const EMPTY_FILTER: ListFilterState
  export function filterFromQuery(query: LocationQuery): ListFilterState        // keys account, tag, date, q; a malformed date is dropped
  export function filterToQuery(state: ListFilterState): Record<string, string> // empty values omitted
  export function activeFilterCount(state: ListFilterState): number             // account + tag + date (the search box is not counted)
  export function toListFilter(state: ListFilterState, tags: readonly Tag[], descriptions: readonly { id: UUID; description: string }[]): TransactionListFilter
  export function focusCategories(state: ListFilterState, tags: readonly Tag[]): ReadonlySet<ShortId> | null  // the category filter's subtree, else null
  ```
- `toListFilter`: `tag` = the filtered tag's kind and `subtreeIds` (spec §7: sub-tags included); `search` (only when `q.trim()` is non-empty) = description ids whose folded text contains the folded query, plus, per kind, live tags (not deleted) for which `tagMatches` holds on their own names (no subtree, spec §7); `accountId` passes through. `fromDay`/`afterDay` are set by the list composable, not here.

- [ ] **Step 1: Write the failing tests:** `round-trips the URL query`; `drops a malformed date`; `counts active filters`; `includes sub-tags for the tag filter`; `finds descriptions and names ignoring case beyond ASCII` ("café" ↔ "Café", "рынок" ↔ "Рынок", a merged name finds the live tag); `search matches a tag itself, not its children`; `focusCategories is set only for a category filter`.
- [ ] **Step 2: Run** `npx vitest run src/transactions/__tests__/filter.spec.ts` — FAIL.
- [ ] **Step 3: Implement.** If `foldCase` only lowercases, keep it (accents are a later item: TASKS "Forgiving search").
- [ ] **Step 4: Run** — PASS; full checks.
- [ ] **Step 5: Commit** `feat(transactions): list filters kept in the URL`.

### Task 4: The row model

**Files:**
- Create: `src/transactions/rowModel.ts`
- Test: `src/transactions/__tests__/rowModel.spec.ts` (use `tag()` / `byId()` from `src/tags/__tests__/fixtures.ts`)

**Interfaces:**
- Consumes: `Transaction`, `Account`, `Tag`, `TransactionListOrder`; `effectiveLook`, `TagLook` (`src/tags/look.ts`); `formatShortDate` is Task 6's — take a `formatDate: (day: string) => string` parameter instead so this task does not depend on it.
- Produces:
  ```ts
  export type TransactionKind = 'expense' | 'income' | 'transfer'
  export function transactionKind(t: Transaction): TransactionKind
  export function happenedOn(t: Transaction): string                         // transaction_at.local date part: the rate date (spec §8)
  export interface AmountCell { amount: MoneyAmount; sign: '−' | '+' | ''; inBase: boolean }
  export function amountCells(t: Transaction, base: string, viewAccountId: ShortId | null): AmountCell[]
  export interface RowText { title: string; description: string | null; account: string | null }
  export function rowText(t: Transaction, ctx: RowContext): RowText
  export interface RowContext { tagsById: ReadonlyMap<ShortId, Tag>; accountsById: ReadonlyMap<ShortId, Account>; viewAccountId: ShortId | null }
  export function rowLook(t: Transaction, ctx: RowContext): TagLook | 'transfer'
  export interface CategorySummary { categoryId: ShortId; extra: number; part: MoneyAmount | null }
  export function categorySummary(t: Transaction, focus: ReadonlySet<ShortId> | null): CategorySummary | null
  export function overrideMarker(t: Transaction, order: TransactionListOrder, formatDate: (day: string) => string): { text: string; title: string } | null
  export function notYetHappened(t: Transaction, now: Date): boolean
  export function compactText(t: Transaction, above: Transaction | null, ctx: RowContext): string
  ```
- Rules, from the spec: `amountCells` §4 (account side first; the other side only when its currency differs; `inBase` when the cell's currency is the base; expense account cell `−`, income `+`, transfer `''` unless `viewAccountId` is one side, then that side first with `−`/`+`); `rowText` §4 lines 1–2 (merchant, else location, both as "Merchant · Location", transfer "From → To", else the description moves up, else the largest part's category name; `account` is null when `viewAccountId` matches or for transfers); `rowLook` §4 icon fallback (merchant → location → largest part's category); `categorySummary` largest part by the account-side amount, `extra` = other parts, with `focus` the first matching part leads and `part` is its account-side amount; `overrideMarker` §3 (`transaction_at` order + override → "accounted for <override day>"; `effective` order + override → "paid <transaction day>"; no override → null); `notYetHappened` compares the instant of `transaction_at.local` with `now`; `compactText` §5 neighbour rule (same day is the caller's job: pass `above = null` at a day's first row). A deleted tag is skipped as if absent; a merged tag resolves through `merged_into_id` to the live tag.

- [ ] **Step 1: Write the failing tests**, one per spec example: the three §4 amount cases with base EUR (KZT→GEL: 2 cells, neither in base; EUR→GEL: 2 cells, first in base; KZT→KZT: 1 cell), an income, a transfer in both currencies, a transfer seen from each side; `titles a row with merchant and location`; `falls back when the merchant is deleted`; `shows the tag a merged merchant went into`; `leads with the focused category and its part` (Clothing 60 + Office 80); `marks an override in both orders`; `fades only rows that have not happened`; the §5 compact examples (description alone under a same-category neighbour; merchant · category · tags without a description).
- [ ] **Step 2: Run** `npx vitest run src/transactions/__tests__/rowModel.spec.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; full checks.
- [ ] **Step 5: Commit** `feat(transactions): row model for the list`.

### Task 5: Conversions and day totals

**Files:**
- Modify: `src/money/totals.ts` (extract and export `sumConverted`; `totalView` uses it, its tests unchanged)
- Modify: `src/money/rates.ts` (`RateTable.source`)
- Create: `src/transactions/dayTotals.ts`
- Test: `src/money/__tests__/totals.spec.ts`, `src/money/__tests__/rates.spec.ts`, `src/transactions/__tests__/dayTotals.spec.ts`

**Interfaces:**
- Consumes: `transactionKind`, `happenedOn` (Task 4); `BalanceView`, `Converted` (`totals.ts`); `RateTable` (`rates.ts`).
- Produces:
  ```ts
  export function sumConverted(entries: readonly { amount: MoneyAmount; inBase: number | null }[], base: string): BalanceView   // totals.ts; same bound and missingRates rules as totalView
  RateTable.prototype.source(from: string, to: string): { date: string; provider: string } | null  // the row a conversion used
  export function toBase(amount: MoneyAmount, base: string, table: RateTable): number | null  // dayTotals.ts; exact when already base
  export function dayTotals(rows: readonly Transaction[], base: string, tableFor: (day: string) => RateTable, focus: ReadonlySet<ShortId> | null): { spent: BalanceView | null; earned: BalanceView | null }
  ```
- `dayTotals` (spec §8): positive magnitudes; expenses → spent, incomes → earned, transfers neither; per transaction, a side already in base is used exactly, else the account side converted with `tableFor(happenedOn(t))`; with `focus`, only parts whose category is in it, by the same rule per part; `null` when the day has none of that kind.

- [ ] **Step 1: Write the failing tests:** `sumConverted bounds like totalView` (reuse a `totalView` case); `source names the date and provider of the row used, including a fallback`; `dayTotals uses the base side exactly`; `converts at the date the transaction happened, not its override`; `leaves transfers out`; `counts only the focused parts of a split` (Clothing 60 of 140 → spent 60); `bounds a day with an amount that cannot be converted` (BTC, no rate → relation `≥`, `missingRates: ['BTC']`).
- [ ] **Step 2: Run** `npx vitest run src/money src/transactions/__tests__/dayTotals.spec.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; full checks.
- [ ] **Step 5: Commit** `feat(transactions): day totals in the base currency`.

### Task 6: Date and time formats

**Files:**
- Modify: `src/format/date.ts`
- Test: `src/format/__tests__/date.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  export function formatDayHeader(day: string, today: string, locale?: string): string  // "Mon, 26 Oct"; "Mon, 26 Oct 2025" when the year differs from today's
  export function formatShortDate(day: string, today: string, locale?: string): string  // "1 Nov"; "1 Nov 2025" when the year differs
  export function formatTimeOfDay(local: string, locale?: string): string             // the wall time written in the offset-bearing ISO: "14:30" (12-hour where the locale uses it)
  export function deviceZone(): string                                                 // Intl resolved time zone
  ```
- Format the calendar values as written (build the `Date` in UTC from the string's parts and format with `timeZone: 'UTC'`), never through the device zone.

- [ ] **Step 1: Write the failing tests** with locale `en-GB`: the four functions, incl. a year boundary, and `formatTimeOfDay('2026-10-27T01:05:00+04:00')` → `"01:05"` whatever the test machine's zone.
- [ ] **Step 2: Run** `npx vitest run src/format/__tests__/date.spec.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; full checks.
- [ ] **Step 5: Commit** `feat(format): day headers and times of day`.

### Task 7: Rates per date

**Files:**
- Create: `src/views/useDayRates.ts`
- Test: `src/views/__tests__/useDayRates.spec.ts`

**Interfaces:**
- Consumes: `getRateService()`, `getAppliedRatesRepository()` (`src/db/init.ts`); `RateService.ensure(date, pairs): Promise<number>`; `AppliedRatesRepository.listNewestRates(date)`; `RateTable.fromApplied`.
- Produces: `useDayRates(): { tableFor(day: string): RateTable; need(day: string, pairs: readonly (readonly [string, string])[]): void; version: Ref<number> }`.
- Behaviour (spec §8): `need` for a new day loads its table from the database at once (`fromApplied(listNewestRates(day))`), then runs `ensure(day, pairs)` in the background and reloads that day's table when it wrote rows; new pairs for a known day ensure only those; at most 2 days ensure at a time (a queue); failures are `console.warn`ed and leave the stored table; `tableFor` returns `RateTable.empty` until loaded; `version` increments on every table change. Offline needs no special case (the service already downloads nothing then).

- [ ] **Step 1: Write the failing tests** with `vi.mock('@/db/init')` and a fake service/repository: `serves the stored table before the network answers`; `reloads a day after ensure wrote rows`; `ensures at most two days at once`; `a failed ensure keeps the stored table`.
- [ ] **Step 2: Run** `npx vitest run src/views/__tests__/useDayRates.spec.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; full checks.
- [ ] **Step 5: Commit** `feat(transactions): rate tables per day, filled in the background`.

### Task 8: Row and day components

**Files:**
- Create: `src/components/transactions/TransactionAmounts.vue`, `TransactionRow.vue`, `TransactionRowCompact.vue`, `TransactionDay.vue`
- Test: `src/components/transactions/__tests__/TransactionRow.spec.ts`, `TransactionDay.spec.ts`

**Interfaces:**
- Consumes: Tasks 4–7; `MoneyText.vue`, `IconBadge.vue`, `TagChip.vue`, `DERIVED_CLASS`; `useTagsStore`, `useAccountsStore`, `useMoneySettingsStore`.
- Produces:
  ```ts
  // TransactionDay.vue props
  { day: string; today: string; rows: readonly { transaction: Transaction; balance: MoneyAmount | null }[];
    mode: 'full' | 'compact'; order: TransactionListOrder; viewAccountId: ShortId | null;
    focus: ReadonlySet<ShortId> | null; tableFor: (day: string) => RateTable; now: Date }
  // TransactionRow.vue / TransactionRowCompact.vue: the same per-row subset plus { transaction; balance; above (compact only) }
  ```
- Markup (spec §4, §5, §8, §11): `TransactionDay` is a `<section>` with an `<h3>` header (`formatDayHeader`, spent as `MoneyText` with `−` and the `BalanceView` prefix/bound, earned with `+` only when present, missing rates named like `BalanceDisplay`) and a `<ul>` of rows. Full row: icon (`IconBadge` from `rowLook`, ⇄ for transfers) with the time below (`formatTimeOfDay`, title = zone when ≠ `deviceZone()`); line 1 title; line 2 override marker (`pi pi-calendar`, `DERIVED_CLASS`, its title) · description · account; line 3 `TagChip`s (category summary "+N", with a focused part "Clothing €60 +1", journey, plain tags); right: `TransactionAmounts` (large cells, ≈ base under each non-base cell in `DERIVED_CLASS` with a title "at the rate of 26 Oct" / "at the rate of 24 Oct (newest before 26 Oct)" from `RateTable.source`, no ≈ line when the conversion is null). Income in green, transfer in grey (`text-muted-color`), expense normal; `opacity-85` when `notYetHappened`. The balance: a right column when given, hidden below `sm` in full mode (`hidden sm:block`), always shown in compact. Compact row: `compactText`, the first amount cell, the balance. Every amount through `MoneyText`; render the `−`/`+` sign as text beside it rather than through `MoneyText`'s `signed` prop, which colours negatives red (expenses stay normal text). Accessible names per §11: a ≈ cell reads "≈ €23.10 at the 26 Oct rate", a balance "balance €1,180.80".

- [ ] **Step 1: Write the failing tests:** `renders the three §4 amount layouts` (texts and order); `shows ≈ under non-base cells only, faint, with the rate's date`; `marks an override`; `fades a row that has not happened`; `colours income and transfers`; `hides every amount with Hide amounts on` (the setting `MoneyText.vue` reads); `compact rows apply the neighbour rule within a day`; `day header shows spent, earned when present, and a bound with the missing currency`.
- [ ] **Step 2: Run** `npx vitest run src/components/transactions` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; full checks.
- [ ] **Step 5: Commit** `feat(transactions): row and day components`.

### Task 9: The page

**Files:**
- Create: `src/views/TransactionsView.vue`, `src/views/useTransactionList.ts`, `src/components/transactions/TransactionFilterBar.vue`
- Modify: `src/stores/layout-types.ts`, `src/stores/layout.ts` (`transactionRows`), `src/router/index.ts` (lazy `/transactions`), the nav items in `src/stores/layout.ts` (first: `{ label: 'Transactions', icon: 'pi pi-list', route: '/transactions' }`)
- Test: `src/views/__tests__/TransactionsView.spec.ts`, `src/views/__tests__/useTransactionList.spec.ts`, `src/stores/__tests__/layout.spec.ts`, `src/components/__tests__/navLinks.spec.ts`

**Interfaces:**
- Consumes: Tasks 1–8.
- Produces:
  ```ts
  // layout-types.ts — same pattern as tagRows
  export const TRANSACTION_ROW_STYLES = ['full', 'compact'] as const
  export type TransactionRowStyle = (typeof TRANSACTION_ROW_STYLES)[number]
  LayoutKeys.transactionRows = settingsKey<TransactionRowStyle>('layout.transactionRows'); isTransactionRowStyle
  // layout.ts: transactionRows ref (default 'full'), hydrated, setTransactionRows (optimistic)
  // useTransactionList.ts
  export function useTransactionList(params: Ref<{ filter: TransactionListFilter; order: TransactionListOrder; today: string; startDay: string | null; accountId: ShortId | null }>): {
    future: Ref<TransactionListRow[]>; past: Ref<TransactionListRow[]>; balances: Ref<ReadonlyMap<UUID, MoneyAmount>>;
    loading: Ref<boolean>; done: Ref<boolean>; error: Ref<string | null>; loadMore(): Promise<void>; reload(): Promise<void> }
  ```
- `useTransactionList`: on `reload` (and whenever `params` change) — `future` = all rows with `afterDay: today` (only when `startDay` is null), `past` = the first page with `fromDay: startDay ?? today`; `loadMore` appends the next page by cursor; page size 50; when `accountId` is set, `balances = runningBalances(await accountLegs(accountId), account currency)`.
- `TransactionsView` (spec §2, §3, §7): order = `accountId ? 'transaction_at' : 'effective'`; filter state from the route query (`filterFromQuery`; changes via `router.replace` like TagsView's `kind`); `toListFilter` with the tags store and `descriptions()` (loaded once per page visit, only when `q` is set); groups `future` + `past` into days in order; after the first render scrolls the main container so today's (or `startDay`'s) first day is at the top, with no animation; an `IntersectionObserver` sentinel after the last day calls `loadMore`; "Jump to a date" sets `date` in the URL (= `startDay`) and shows a "Back to today" Button while set; asks `useDayRates.need(happenedOn(t), pairs)` for the rows on screen; reloads when shown again (`onActivated` is not used — reload on mount). Filter bar: `InputText` search (debounced 250 ms into `q`), a "Filter" `Button` with the active count opening a `Popover` with an account `Select` (active accounts, then archived ones marked "(archived)"), a tag `Select` grouped by kind with path labels (archived offered and marked) and a `DatePicker`; active filters as removable chip Buttons ("Remove filter Kaspi KZT"); the density `SelectButton` beside it, like TagsView's (`aria-label` "Rows: full or compact (kept on this device)"). Empty states and errors per §2. Page shell like AccountsView (a `Card`); the day list sits in a column `max-w-3xl mx-auto` so PC rows don't stretch (my call: AccountsView has no centred column to copy).

- [ ] **Step 1: Write the failing tests:** layout `transactionRows` hydrates, validates and persists (copy `layout.spec.ts:108-118`); nav lists Transactions first; `useTransactionList pages and resets on a filter change`; `computes balances only for one account`; view: `opens with today's day at the top and future days above` (assert `scrollTop` set to today's header offset, no `scrollTo` with `behavior: 'smooth'`), `keeps filters in the URL`, `shows the running balance with one account and orders by when it happened`, `shows "No transactions yet" and "Nothing matches" with Clear filters`, `switches density and remembers it`.
- [ ] **Step 2: Run** `npx vitest run src/views/__tests__/TransactionsView.spec.ts src/views/__tests__/useTransactionList.spec.ts src/stores src/components/__tests__/navLinks.spec.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; full checks.
- [ ] **Step 5: Commit** `feat(transactions): the Transactions page`.

### Task 10: Demo data (dev builds only)

**Files:**
- Create: `src/transactions/demoData.ts`, `src/components/DemoDataSetting.vue`
- Modify: `src/views/SettingsView.vue` (a last `Divider` section "Developer", rendered only when `import.meta.env.DEV`; the component is loaded with `defineAsyncComponent(() => import(...))` so production bundles leave it out)
- Test: `src/transactions/__tests__/demoData.spec.ts`

**Interfaces:**
- Consumes: the repositories (`TransactionCreateInput` from Task 1, `AccountCreateInput`, `TagCreateInput`, tag details).
- Produces: `addDemoTransactions(db: Database, options?: { count?: number; seed?: number; now?: Date }): Promise<number>` (default count 300, a seeded PRNG so tests are stable; returns rows created).
- Spec §9: creates what is missing first, named "Demo …" (EUR card, KZT card, GEL card, EUR cash; categories with sub-categories incl. a transfers category if the rules need one on transfers; a few merchants, locations linked to them, a journey, plain tags); then the mix over the 90 days before `now`: expenses, incomes, transfers (same and different currencies), foreign purchases (2 and 3 currencies per row, fixed demo rates), splits, with and without descriptions, runs of the same category, one date override into next month, two not-yet-happened rows, zones Europe/Berlin, Asia/Tbilisi, Asia/Almaty. Writes go through the repositories one transaction at a time (rules and balances apply). The Settings section's Button "Add demo transactions" reports "Added 300 demo transactions." and a warning line "Demo rows sync like any others."

- [ ] **Step 1: Write the failing tests:** `creates the demo accounts and tags once` (second run reuses them); `creates the requested count, all passing the rules`; `covers the mix` (at least one of each: income, transfer, cross-currency transfer, 3-currency row, split, override, future row, each zone).
- [ ] **Step 2: Run** `npx vitest run src/transactions/__tests__/demoData.spec.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; full checks; `npm run build` and confirm no `demoData` chunk in `dist/assets`.
- [ ] **Step 5: Commit** `feat(transactions): dev-only demo transactions`.

### Task 11: Browser check, docs

**Files:**
- Modify: `docs/plans/2026-10-28-transactions-list-design.md` (an "As built" section: what differs from the design, limits found), `TASKS.md` (Done: "Transactions list"; the CRUD UI → Transactions list item and its filters marked built; follow-ups found)

- [ ] **Step 1:** `npm run dev` in the worktree; with the Playwright MCP browser (delete the `moneytracker` IndexedDB first: migration 004 is new, 002 changed earlier), add demo data in Settings, open `/transactions` at 390×844 and 1280×800. Check: opens at today with future rows above; both densities; the three amount layouts; ≈ lines fill in; override markers in both orders; one account → running balance (equals the Accounts page for the newest row), order by when it happened; each filter, chips, Clear filters, search with a non-ASCII word; Jump to a date and Back to today; endless scroll; Hide amounts; dark mode. Screenshots under `.playwright-mcp/`.
- [ ] **Step 2:** Fix what the check finds (each fix with a test where one fits), full checks green.
- [ ] **Step 3:** Update the docs; commit `docs: transactions list as built`.
