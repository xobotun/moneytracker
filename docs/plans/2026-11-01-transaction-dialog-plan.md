# Transaction Dialog Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add, edit and delete one transaction in a dialog on the Transactions page: expense, income or transfer, one or two currencies, splits, places from the position, journeys, new tags by name, typed vs. derived values, phone and PC.

**Architecture:** One database write creates the dialog's new tags and the transaction together (`TransactionsRepository`). A pure draft model (`src/transactions/draft.ts`, `draftSplit.ts`) holds only what the user typed; everything pre-filled is derived from it and a context (accounts, tags, rates, position, journey) on every read, so a late rate or position can only fill what is still derived. A composable (`useTransactionDialog`) wires the draft to the stores, rates and geolocation; a write-through store (`useTransactionsStore`) saves and tells the list. The dialog is two layouts (phone 2a, PC 2d) over shared field components, opened by the URL (`?new=`, `?edit=`) on `/transactions`.

**Tech Stack:** Vue 3 `<script setup>` + TypeScript, Pinia, PrimeVue 4 (Aura) + PrimeIcons, Tailwind v4, wa-sqlite, Vitest + Vue Test Utils (jsdom), Playwright (throwaway visual checks).

**Spec:** [design](2026-11-01-transaction-dialog-design.md) (§n below), [UX changes](2026-11-01-transaction-dialog-ux-changes.md) (UXn), [mockup](2026-11-01-transaction-dialog-mockup.dc.html) (frames 2a–2e). Read all three before any task. UX changes win on layout, wording and keys; where one changes **behaviour** significantly, the call is recorded in the design doc's "Rulings on UX round 1" and built as marked **Ruling:** at its task (Tasks 9, 11, 14). "Plan's call" marks a decision the spec left open or that the codebase forced.

## Global Constraints

- Work in `.claude/worktrees/transaction-dialog`, branch `transaction-dialog`; run every command there.
- TDD with Vitest + Vue Test Utils (jsdom): the failing test first. Repository and composable tests use a real database (`newMigratedDb()` from `src/sync/__tests__/helpers.ts`) behind `vi.mock('@/db/init')`, as `TransactionsView.spec.ts` does.
- Before each commit, all four green: `npm run lint`, `npm run type-check`, `npm run test:unit -- --run`, `npm run build`. Conventional messages (`feat(transactions): …`), ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Visual checks: throwaway Playwright specs `*.pw.ts` in `.playwright-mcp/dialog/` (git-ignored; never `*.spec.ts`, which Vitest collects; never committed), run with `npx playwright test <file> --config .playwright-mcp/dialog/pw.config.ts` (`testMatch: '**/*.pw.ts'`, `use: { channel: 'chrome', baseURL }`) against the agent's own `npm run dev -- --port <free port> --strictPort` (never 5180). Sizes 390 × 844 and 1280 × 800, light and dark. Demo data: Settings → Developer → "Add demo transactions". Position: `context.grantPermissions(['geolocation'])` + `context.setGeolocation(…)`. No migration in this plan, so no IndexedDB reset.
- Never await network work inside `db.transaction`; saving never waits for a rate or a position (§10).
- The dialog never creates a tag before Save: no `useTagsStore().resolvePlainTags` / `create` from it (both write at once). New tags go to `TransactionsRepository.create/update` with the transaction (Task 1); Cancel creates nothing.
- CLAUDE.md UI rules: every action a PrimeVue `Button`; icon buttons get `label` with `:pt="{ label: { class: 'hidden md:inline' } }"` and an `aria-label` naming the target; only `md:` tells phone from PC; derived values use `DERIVED_CLASS` (`src/components/derived.ts`) and a `title` naming the source, typed ones that replaced a derived value get a reset Button (new mode only).
- Aura light/dark, PrimeIcons, PrimeVue Buttons only: never the mockup's colours, font or Phosphor icons. Read-only amounts through `MoneyText.vue`; typed ones are inputs.
- Financial data write-through (repository first, then state); per-device prefs optimistic (`persistOptimistic` in `src/stores/layout.ts`). Domain types at the repository boundary (`MoneyAmount`, `LocalMoment`, `ShortId`, `UUID`).
- Copy fixed by the spec: kinds "Expense" / "Income" / "Transfer"; titles "New expense" (sr-only in new mode, UX2), "Edit transfer" (UX18); "Save", "Cancel"; "Enter saves · Esc closes"; "Create “Lolita”" with "New merchant, saved with this transaction" (UX11; a place: "New place, …"); "(archived)"; "Locating…", "No saved place here · position ±12 m", "Position not available", "New place here"; "Lisbon is under way. Join it on this device?" "Join" "Not now"; "On this journey on this device"; "Split", "Split into 2 categories", "Add a category", "Parts are 2.00 € short of 140.00 €", "Add 2.00 € to Office", "Add to Clothing", "Undo last edit"; "Use the rate: 1.86 €"; "Accounted for another day"; "Delete this transaction?" "Keep" "Delete"; "Transaction deleted" "Undo"; "Add" with the key "N"; "Amount keyboard" "Number pad" "Full keyboard"; shortcut "New expense". Amounts in copy are written by `formatMoney` (so "2.00€" where the currency format says so); tests build the expected text with it.
- Do not edit `TASKS.md` or the design doc before Task 19.

## Review Focus

1. **Late values over typed ones; typed input never lost** — a rate or a position arriving after the user typed the account amount, the merchant or the category must leave the typed value alone (§2 anti-goals). Task 7: `a late fix leaves a typed merchant alone`, `a late rate fills only a derived amount`. A kind switch, another account or Join keeps the typed amount: Task 4 `keeps the typed price when its derived currency moves`, Task 7 `a kind change of the target keeps the draft`, Task 10 `a kind switch keeps what was typed`.
2. **Reopening = exactly as saved; an unchanged Save writes nothing** — extra-precision split parts, a 3-decimal EUR amount, BTC to 8 decimals, a row from another zone, an override stored at another time of day. Task 4: `round-trips a saved row to an empty patch`.
3. **Typed input at the edges** — "1,234.50" must be refused, not saved as 1.234; "12,50" is 12.50; "−5" is refused; a wall time in the spring DST gap keeps its typed digits. Task 3 tests. Enter on text that does not parse refuses, never saving the last good value: Task 9 `Enter on an unparsed amount refuses and says why`, Task 16 `Enter on a bad date refuses Save and stays there`.
4. **Undo after the delete already synced** — the other device took the tombstone; the restore must come back there (the base, or the cutoff when there is none, marks it a one-sided change; only a delete made on the other device too wins, by `resolveConflict` rule 1). Task 1: `brings back on the other device a delete undone after it synced`.
5. **The list keeps the reader's place** — after Save or Undo, also when the saved row moved to another day above the view, and after Back with typed input (asks, stays). Task 12: `after a save the row in view stays where it was`; Task 10: `Back with a typed amount asks first and stays`.

---

### Task 1: One write for new tags and the transaction; restore

**Files:**
- Modify: `src/db/repositories/TagsRepository.ts` (export `insertTag`, unchanged)
- Modify: `src/db/repositories/TransactionsRepository.ts`
- Test: `src/db/repositories/__tests__/TransactionsRepository.newTags.spec.ts`, `src/sync/__tests__/cornerCases/transactions.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  export async function insertTag(tx: SqlExecutor, id: ShortId, input: TagCreateInput, now: string): Promise<void> // TagsRepository.ts, now exported
  export interface NewTagInput { id: ShortId; input: TagCreateInput }          // id minted by the caller (newShortId)
  export type TransactionUpdateInput                                         // the existing type, exported
  create(input: TransactionCreateInput, newTags?: readonly NewTagInput[]): Promise<Transaction>
  update(id: UUID, patch: TransactionUpdateInput, newTags?: readonly NewTagInput[]): Promise<void>
  restore(id: UUID): Promise<void>
  ```
- The new tags are inserted inside the same `writeRefreshingCaches` (then `writeRefreshingBalances`) transaction, **before** `assertTransactionRules`, in kind order `category, tag, journey, merchant, location` (a new merchant's default category and a new place's merchant may themselves be new; `assertDetailLinks` checks them), all with the write's `now`. `update` with an empty patch returns before anything, new tags included. `restore`: a live row → no-op (no stamp); a missing one → `Error('Transaction <id> not found')`; else `deleted_at_utc = NULL`, `updated_at_utc = now`, balances rebuilt; rules not re-checked (its references are its stored ones). No migration: `location_lat` / `location_lon` exist (`002`).

- [ ] **Step 1: Write the failing tests:** `creates new tags and the transaction in one write` (new category Khachapuri, new merchant Lolita with `default_category_id` = it, new location with position and `merchant_id` = Lolita, new plain tag; the row references all four; `TagDetailsRepository.values` shows the links); `creates nothing when the transaction is refused` (parts off by 0.01 → `PartsSumError`, tag count unchanged); `creates nothing when a new name is taken` (`DuplicateTagNameError`, no transaction); `update adds a new merchant with the patch`; `restore brings a deleted row back into its balance` (create 12.50 → `softDelete` → balance 0 → `restore` → `findById` not null, balance −12.50, `updated_at_utc` later than the delete: `vi.setSystemTime` a second on between the delete and the restore, so the two cannot tie); `restore of a live row stamps nothing`. Sync (in the transfer `describe`): `brings back on the other device a delete undone after it synced` (a deletes, a syncs, b syncs: gone; a restores, a syncs, b syncs: back on both, `expectSound`).
- [ ] **Step 2: Run** `npx vitest run src/db/repositories/__tests__/TransactionsRepository.newTags.spec.ts src/sync/__tests__/cornerCases/transactions.spec.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; the four checks.
- [ ] **Step 5: Commit** `feat(transactions): new tags in the transaction's write, and restore`.

### Task 2: Per-device preferences, Settings → Money

Plan's call: they live in the layout store (keys `transactions.*`), which already hydrates at boot, saves optimistically and holds the other per-device Money settings (Hide amounts, Balances); the Settings refactor may move them.

**Files:**
- Modify: `src/stores/layout-types.ts`, `src/stores/layout.ts`, `src/views/useSettingsOptions.ts`, `src/views/SettingsView.vue` (Money section, after Balances)
- Test: `src/stores/__tests__/layout.spec.ts`, `src/views/__tests__/useSettingsOptions.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  export const AMOUNT_KEYBOARDS = ['number-pad', 'full'] as const; export type AmountKeyboard
  export interface LastAccounts { from: ShortId | null; to: ShortId | null }  // = DraftContext.lastAccounts (Task 4), no cast
  LayoutKeys.amountKeyboard = settingsKey<AmountKeyboard>('transactions.amountKeyboard')
  LayoutKeys.lastAccounts = settingsKey<LastAccounts>('transactions.lastAccounts')
  LayoutKeys.onJourney = settingsKey<boolean>('transactions.onJourney')
  LayoutKeys.offeredJourneys = settingsKey<ShortId[]>('transactions.offeredJourneys')
  isAmountKeyboard
  isLastAccounts(v): v is LastAccounts      // an object with exactly `from` and `to`, each null or a short id's shape
  isShortIdArray(v): v is ShortId[]         // an array of strings of a short id's shape (`SHORT_ID_LENGTH` base-62 characters)
  // layout store: refs amountKeyboard ('number-pad'), lastAccounts ({ from: null, to: null }), onJourney (false), offeredJourneys ([])
  setAmountKeyboard(v: AmountKeyboard); rememberAccounts(sides: Partial<Record<Side, ShortId>>) // keeps the side not given
  setOnJourney(on: boolean); markJourneyOffered(id: ShortId)                                   // adds once
  ```
- Settings → Money: a `Select` "Amount keyboard" (`id="amount-keyboard"`), options "Number pad" / "Full keyboard", hint "The keyboard a phone opens for amounts. Pick Full keyboard if the number pad has no comma or point.", errors as Balances does.

- [ ] **Step 1: Write the failing tests:** `hydrates, validates and persists the transaction prefs` (stored `{ from: 3 }`, `{ from: 'x' }` and `'x'` for the array are ignored with a warning; copy the pattern of the `balanceRows` tests); `rememberAccounts keeps the other side`; `markJourneyOffered adds once`; `Amount keyboard saves on this device and says when it could not`.
- [ ] **Step 2: Run** `npx vitest run src/stores/__tests__/layout.spec.ts src/views/__tests__/useSettingsOptions.spec.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; the four checks.
- [ ] **Step 5: Commit** `feat(settings): per-device transaction preferences and the amount keyboard`.

### Task 3: Typed input: amounts, dates, times, moments

**Files:**
- Modify: `src/db/LocalMoment.ts` (gain the zone helpers), `src/transactions/demoData.ts` (its call sites rewritten onto them; its private copies go), `src/format/currency.ts` (`finestDecimals`)
- Create: `src/transactions/entryInput.ts`
- Test: `src/db/__tests__/LocalMoment.spec.ts`, `src/transactions/__tests__/entryInput.spec.ts`, `src/format/__tests__/currency.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  // LocalMoment.ts — rewritten from demoData.ts's ms-based forms; offsetMinutes and offsetText move along, unexported
  export function momentAt(instant: Date, zone: string): LocalMoment                    // seconds and ms kept
  export function momentFromWall(day: string, time: string, zone: string): LocalMoment   // 'YYYY-MM-DD', 'HH:MM' → ':00.000' and the zone's offset then
  export function wallOf(m: LocalMoment): { day: string; time: string }                  // read from `local`, never converted
  // currency.ts
  export function finestDecimals(currency: string): number   // max(format decimals, −exponent of each unit): EUR 2, JPY 0, BTC 8
  // entryInput.ts
  export const MAX_AMOUNT_DECIMALS = 8
  export type AmountParse = { amount: MoneyAmount } | { error: string } | { empty: true }
  export function parseAmountInput(text: string, currency: string): AmountParse
  export function amountInputText(amount: MoneyAmount): string        // '12.50', scale as stored, '.' as the separator
  export function parseDateInput(text: string): string | null          // ISO 'YYYY-MM-DD' (also 'YYYY-M-D'), a real date (`isCalendarDate`)
  export function parseTimeInput(text: string): string | null          // 'H:MM', 'HH:MM', 'HMM', 'HHMM', 'H.MM', '2:32 pm' → 'HH:MM'
  export function timeInputText(time: string): string                  // by the clock preference ('14:32' / '02:32 PM')
  export function zoneNote(m: LocalMoment): string                     // 'Tbilisi time (UTC+4)'
  ```
- Plan's call (amounts, §6.2): spaces (also no-break) are dropped; exactly one "." or "," is the decimal point; no thousands separators; at most 8 decimals for any currency; the scale is what was typed ("12" → scale 0). Errors: a sign → "Type the amount without a sign"; two separators → "Use one decimal point, no thousands separators"; more than 8 decimals → "At most 8 decimals"; beyond a safe integer → "Too large"; anything else → "Not an amount". `zoneNote`: the zone's last segment with `_` as spaces; the offset from `local` as `UTC+4`, `UTC+5:30`, `UTC−3`, `UTC` for +00:00.
- demoData adapts (a rewrite of its call sites, not a move): `momentAt(t, zone)` → `momentAt(new Date(t), zone)`; `dayAt` builds `momentFromWall(addDays(home, −days), 'HH:MM', zone)` with `home = wallOf(momentAt(new Date(now), 'Europe/Berlin')).day` (`addDays` from `src/money/dates.ts`); `firstOfNextMonth` takes the zone's wall day the same way and builds the first of the next month at `'00:00'`. Its rows keep their moments.

- [ ] **Step 1: Write the failing tests:** `parseAmountInput`: `'12,50'` → 1250 @2 EUR; `'1 234.5'` → 12345 @1; `'12'` → 12 @0; `'0'` allowed; `'1,234.50'` → the two-separator error; `'-5'` and `'−5'` → the sign error; `'0.123456789'` → "At most 8 decimals"; `'99999999999.12345678'` → "Too large"; `'12a'` → "Not an amount"; `''` → empty. `amountInputText`: 1250 @2 → `'12.50'`, 12 @0 → `'12'`, 12505 @3 → `'12.505'`. `timeInputText('14:32')` → `'14:32'` on the 24-hour clock, `'02:32 PM'` on the 12-hour one. `momentFromWall('2026-07-01', '14:32', 'Europe/Berlin').local` = `'2026-07-01T14:32:00.000+02:00'`; `momentAt(new Date('2026-11-01T13:32:00Z'), 'Europe/Berlin').local` = `'2026-11-01T14:32:00.000+01:00'`; `keeps a wall time in the spring gap with the offset before the jump` (`'2026-03-29'`, `'02:30'` → `'2026-03-29T02:30:00.000+01:00'`); `wallOf` of `'2026-10-27T01:05:00+04:00'` → `{ day: '2026-10-27', time: '01:05' }`; `parseDateInput('2026-10-15')` → `'2026-10-15'`, `'2026-02-30'` → null; `parseTimeInput('905')` → `'09:05'` (HMM), `'1405'` → `'14:05'`, `'2:32 pm'` → `'14:32'`, `'25:00'` → null; `zoneNote` for Asia/Tbilisi +04:00, Asia/Kolkata +05:30, America/Sao_Paulo −03:00; `finestDecimals('BTC')` = 8. Demo data tests still pass.
- [ ] **Step 2: Run** `npx vitest run src/db/__tests__/LocalMoment.spec.ts src/transactions/__tests__/entryInput.spec.ts src/format src/transactions/__tests__/demoData.spec.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; the four checks.
- [ ] **Step 5: Commit** `feat(transactions): parsing typed amounts, dates and times`.

### Task 4: The draft model

**Files:**
- Create: `src/transactions/draft.ts`
- Test: `src/transactions/__tests__/draft.spec.ts` (accounts and tags from `src/components/transactions/__tests__/fixtures.ts` and `src/tags/__tests__/fixtures.ts`)

**Interfaces:**
- Consumes: Task 1 `NewTagInput`, `TransactionUpdateInput`; Task 3; `recompute`, `typeTotal`, `emptySplit`, `Side` (`src/money/split.ts`); `TransactionKind` (`rowModel.ts`); `effectiveCurrency` (`journeys.ts`); `newTagLook` (`look.ts`); `formatShortDate`.
- Produces:
  ```ts
  export type UserValue<T> = { value: T } | null              // null: not typed — the app's value shows
  export interface NewTag { id: ShortId; kind: TagKind; name: string }
  export interface DraftPart { key: string; categoryId: ShortId; amount: Record<Side, MoneyAmount | null> }
  export interface TransactionDraft {
    mode: 'new' | 'edit'; kind: TransactionKind
    account: Record<Side, UserValue<ShortId | null>>
    amount: Record<Side, MoneyAmount | null>                   // typed totals only
    priceCurrency: UserValue<string>                           // the world side's currency (expense: to, income: from)
    category: UserValue<ShortId | null>
    split: boolean; parts: DraftPart[]                         // split: the parts stand for the category (0+ parts, Task 5); edit: stored parts when 2+
    merchant: UserValue<ShortId | null>; place: UserValue<ShortId | null>; journey: UserValue<ShortId | null>
    tags: ShortId[]; description: string
    when: UserValue<{ day: string; time: string }>; zone: string; overrideDay: string | null
    position: { lat: number; lon: number } | null; newTags: NewTag[]
    lastEdit: { key: string | null; side: Side } | null; undo: TransactionDraft | null   // set in Task 5; `undo.undo` is always null;
  }                                                             //   hasChanges and toPatch ignore both
  export interface DraftContext {
    accountsById: ReadonlyMap<ShortId, Account>; tagsById: ReadonlyMap<ShortId, Tag>
    details: ReadonlyMap<ShortId, TagDetailValues>              // the tags store's detailsById
    listAccountId: ShortId | null; lastAccounts: Record<Side, ShortId | null>
    openedAt: LocalMoment; today: string; baseCurrency: string
    matchedPlace: ShortId | null; journey: ShortId | null       // Task 6; the journey under way when On a journey is on
    rate(day: string, from: string, to: string): { rate: number; date: string } | null   // to = from × rate
  }
  export interface Shown<T> { value: T; typed: boolean; source: string | null; resettable: boolean }
  export type DraftField = 'account' | 'amount' | 'category' | 'parts'
  export interface ResolvedDraft {
    account: Record<Side, Shown<ShortId | null>>; currency: Record<Side, string>
    priceSide: Side | null; second: Side                        // second amount: expense from, income to, transfer to
    priceCurrency: Shown<string>; amount: Record<Side, Shown<MoneyAmount | null>>   // value null: empty
    twoCurrencies: boolean
    rate: { day: { rate: number; date: string } | null; own: number | null; gapPercent: number | null
            dayAmount: MoneyAmount | null }                     // the second amount at the day's rate: what "Use the rate" brings back (Task 13)
    category: Shown<ShortId | null>; merchant: Shown<ShortId | null>; place: Shown<ShortId | null>; journey: Shown<ShortId | null>
    when: Shown<{ day: string; time: string }>
    moment: LocalMoment                                         // what Save writes as transaction_at
    blocked: { field: DraftField; side: Side | null; reason: string } | null   // side: which account or amount; null for a category
  }                                                             // Task 5 adds `split: SplitView | null`
  newDraft(kind: TransactionKind, openedAt: LocalMoment): TransactionDraft
  draftFromTransaction(t: Transaction): TransactionDraft        // mode 'edit': every field typed; split and parts when 2+
  resolveDraft(d: TransactionDraft, ctx: DraftContext): ResolvedDraft
  switchKind(d, kind); setAccount(d, side, id | null); typeAmount(d, side, amount | null); resetAmount(d, side)
  setPriceCurrency(d, code); resetPriceCurrency(d)
  setTag(d, field: 'category' | 'merchant' | 'place' | 'journey', id | null); resetTag(d, field)
  createTag(d, kind: TagKind, name: string): { draft: TransactionDraft; id: ShortId }   // pending until Save
  setWhen(d, w); resetWhen(d); setOverride(d, day | null); setTags(d, ids); setDescription(d, text); setPosition(d, p | null)
  hasChanges(d: TransactionDraft, stored: Transaction | null): boolean
  toCreate(d, r: ResolvedDraft): { input: TransactionCreateInput; newTags: NewTagInput[] }
  toPatch(d, r: ResolvedDraft, stored: Transaction): { patch: TransactionUpdateInput; newTags: NewTagInput[] }
  ```
- Rules (§5, §6, decisions §2.3, §2.6, §2.8):
  - Sides: expense = account `from`, price `to`; income = price `from`, account `to`; transfer = two accounts. A side's currency: its account's; the price side's: `priceCurrency` typed, else the shown journey's `effectiveCurrency`, else the account's, else the base currency (sources "from Lisbon", "the account's currency", "the base currency").
  - **Only new drafts derive.** Edit: nothing derived, nothing resettable, an untyped amount is empty.
  - One currency (Plan's call): one amount; typing it writes both sides, equal to the digit and scale, never through the rate. Two currencies: the untyped side from `recompute` at `ctx.rate(rateDay, from, to)`, `rateDay` = the shown day, never after `ctx.today` (as the list); no rate → empty, source null. Source "rate of 1 Nov". `dayAmount` = the second amount at the day's rate, from the same `recompute` as the derived value (so "Use the rate" shows what a reset gives), new mode with a day rate and a price only, else null. `own` = price ÷ account amount (transfer: to ÷ from) once both are typed; `gapPercent` = (typed second ÷ `dayAmount` − 1) × 100, one decimal, new mode with a day rate only.
  - Accounts (new): the list's one account (`listAccountId`) on the kind's account side (a transfer's From), else `lastAccounts[side]`; never archived or missing ones; a transfer's To never equals its From. Sources "the list's account", "last used".
  - Place: `ctx.matchedPlace`, in a new expense only. Merchant: the shown place's `merchant_id`; category (no split): the shown merchant's `default_category_id`; both only when the tag is live and not archived (Plan's call: filling in is offering). Sources "from the place", "Rewe's default". Journey: `ctx.journey` on a new expense or income, never on a transfer (hidden, saved null, kept for switching back); source "under way". When: `wallOf(ctx.openedAt)`, source "now".
  - Kind switch (Plan's call, §6.1 "keeps every value that still fits"): expense ↔ income swaps the sides (accounts, amounts, parts); to or from a transfer the sides stay (transfer → expense keeps From, drops To; → income keeps To, drops From).
  - Typed amounts when a currency moves (§2 anti-goal "typed input is lost"; the till: the amount, then "oh, the other card"): the price side's typed digits (total and parts) stay, now in the side's new currency, whether `setPriceCurrency` moved it or the derived price currency followed another account or the journey's currency (Join, Task 17). A typed amount is dropped only where a side's meaning changes: an account side whose account moves to another currency (a transfer's From or To; the typed bank charge of an expense or income), and the account side's copy of a one-currency amount once the currencies part (it was never typed on its own; a new draft then derives it from the rate).
  - `blocked`, first that applies, with its `side`: no account → "Pick an account to save" (the kind's account side; transfer: "Pick the account to transfer from" / "… to", side `from` / `to`); the same account twice → "Pick two different accounts" (side `to`); the price (transfer: From) amount empty → "Type the amount to save" (`priceSide`; transfer `from`); the second empty → "Type the amount in GEL to save" (`second`); no category outside a split → "Pick a category to save" (side null). Zero is fine.
  - `hasChanges` (never `lastEdit` or `undo`): new → anything typed, a tag, a description, an override; edit → `toPatch` not empty. `toCreate`: one category → one part with both totals; `location_lat/lon` = `position` only for an expense; journey null on a transfer; `r.moment` is `ctx.openedAt` itself while `when` is untyped (seconds kept), else `momentFromWall(day, time, d.zone)`; override = the override day at the transaction's wall time, in its zone (Plan's call, §11). `toPatch`: only fields that differ from `stored` (amounts by value, scale and currency; `when` equal to `wallOf(stored)` is left out; the override left out while its day equals `wallOf(stored.date_override).day`, whatever time it was stored at; edits keep `stored.transaction_at.zone`); unchanged → `{}`. New tags: only those still referenced; top level, `newTagLook(kind)`; a place gets `position` (6 decimals) and the shown merchant, a merchant the category when there is a single one.
  - Stored parts (Plan's call: here, so the round trip holds before Task 5; Task 5 adds derived parts and the gap): `draftFromTransaction` takes 2+ stored parts as a split, every part amount typed; `toPatch` compares them with the stored ones part by part (category, both sides by value, scale and currency) and writes `categories` as they are when any differs.

- [ ] **Step 1: Write the failing tests:** `a new expense pre-fills the last-used account, its currency and now` (sources "last used", "the account's currency", "now"; blocked "Type the amount to save"); `one currency writes both sides exactly` (typed 12.505 → both `12505 @3`); `derives the account amount from the day's rate and names it` (800 AMD, rate 430.1 on 1 Nov → 1.86 € derived, source "rate of 1 Nov"); `leaves the second amount empty without a rate and asks for it` ("Type the amount in EUR to save"); `shows the own rate and its gap once both are typed` (1.89 € → own 423.28, gap 1.6, `dayAmount` 1.86 €); `a late rate fills only a derived amount` (resolve with no rate, type the account amount, resolve with a rate → typed stays); `follows the place to the merchant and the merchant to its category` and `a typed merchant brings its own category while the category is derived`; `skips an archived merchant`; `a late place leaves a typed category`; `switching expense to income swaps the sides`, `transfer to expense keeps From and drops To`; `keeps the typed price when its derived currency moves` (12.50 typed on a EUR account, a GEL card picked → 12.50 GEL, typed; with Lisbon's AMD filling in → 12.50 AMD, the EUR side derived from the rate); `drops a typed account-side amount when its account moves to another currency` (a transfer's To; an expense's typed bank charge); `asks for two different accounts` (side `to`); `names the side of a missing amount` (a two-currency transfer's empty To → side `to`; an expense's empty account amount without a rate → `from`); `an edit draft derives nothing`; `round-trips a saved row to an empty patch` (a 3-decimal EUR expense, a split with extra-precision parts, a BTC transfer at 8 decimals, a Tbilisi row read on a Berlin device, an override stored at 00:00 as the demo rent: `draftFromTransaction` → `toPatch` = `{}`; then one changed amount → a patch with both sides and the single category's part); `a single category holds the whole amount after an edit`; `hasChanges ignores pre-filled values`; `new tags carry the place's position and merchant and the merchant's category` (look: an icon of `KIND_ICONS`, a colour of `COLOUR_PRESETS`); `a tag created and then replaced is not created`; `stores the position for expenses only`.
- [ ] **Step 2: Run** `npx vitest run src/transactions/__tests__/draft.spec.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; the four checks.
- [ ] **Step 5: Commit** `feat(transactions): the dialog's draft, typed and derived`.

### Task 5: Splits in the draft

**Files:**
- Modify: `src/money/split.ts` (`finestDecimals` instead of `usualDecimals` in the arithmetic), `src/transactions/draft.ts` (`ResolvedDraft` gains `split: SplitView | null`, filled by `resolveDraft`; the split rules in `blocked`; `toCreate` writes the parts, derived amounts as `split` shows them; `toCreate` and `toPatch` write a one-part split as a single category; `typeAmount`/`resetAmount` record `lastEdit` and `undo`). Stored parts in edit are Task 4's.
- Create: `src/transactions/draftSplit.ts`
- Test: `src/money/__tests__/split.spec.ts`, `src/transactions/__tests__/draftSplit.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface SplitView {
    parts: { key: string; categoryId: ShortId; amount: Record<Side, Shown<MoneyAmount>> }[]
    total: Record<Side, MoneyAmount>
    notes: SplitNote[]; fixes: GapFix[]
  }
  export type SplitNote =
    | { kind: 'gap'; side: Side; difference: MoneyAmount; text: string }   // "Parts are 2.00 € short of 140.00 €" / "… over …"
    | { kind: 'negative'; key: string; text: string }                      // "Trade-in is below zero"
    | { kind: 'rates'; text: string }                                      // "Parts no longer share one rate"
  export interface GapFix { label: string; key: string; side: Side }      // "Add 2.00 € to Office", "Add to Clothing"; over: "Take 2.00 € from Office", "Take from Clothing"
  startSplit(d, r: ResolvedDraft); addPart(d, categoryId); removePart(d, key); typePartAmount(d, key, side, amount | null); resetPartAmount(d, key, side)
  undoLastEdit(d); applyGapFix(d, r: ResolvedDraft, fix: GapFix)
  ```
- Plan's call (BTC, §3 "up to 8 decimals"): `usualDecimals` gives BTC 2, so a derived BTC amount would round to 0.00; the arithmetic uses `finestDecimals` (BTC 8, every other seeded code unchanged). The split is explicit (`d.split`): `startSplit(d, r)` turns it on and moves the shown category (`r.category`, a derived one included) into the first part, typed; none shown → no parts. A part is added only with a category. `removePart` leaving one part ends the split (that category, typed, single, §6.5); removing the only part leaves an empty split. A split with one part saves as that single category (one part with both totals); a split with no parts is blocked. One currency: typing a part writes both its sides. Every amount edit — `typeAmount`, `resetAmount` (Task 4's, changed here) and the part edits — sets `lastEdit` and `undo` = the draft before it with its own `undo` set to null, so undos never chain. Fixes (UX14): the part edited last first ("Add 2.00 € to Office"), then each other part ("Add to Clothing"); they show only for a `gap`, in new and edit mode. `blocked`: a split with no parts → "Pick a category to save" (`category`, side null; Task 15 focuses Add a category); a gap → "Parts must add up to 140.00 €" (`parts`, the gap's side; the side's total). Notes one per line (UX15).

- [ ] **Step 1: Write the failing tests:** split.spec `derives a BTC amount to the satoshi`. draftSplit: `walks the worked example of decisions §2.4` (steps 1–5: Groceries `0.60 €` typed → 200 AMD, Gifts 1.61 € → `600 AMD` typed, a `rates` note); `parts typed short block Save and offer the gap to the part edited last first` (140 € = Clothing 60 + Office 78 typed last → blocked "Parts must add up to 140.00 €", fixes `["Add 2.00 € to Office", "Add to Clothing"]`); `a fix closes the gap`; `an edited total keeps the parts and shows the gap`; `Split moves a derived category into the first part` (the merchant's default category → part 1, typed); `a split with one part saves as its single category`; `a split with no parts asks for a category`; `removing down to one part goes back to a typed single category`; `warns about a negative part and a rate split, one line each`; `Undo last edit puts the amounts back` (after a total edit too; `undo.undo` null; `hasChanges` and `toPatch` unmoved by `lastEdit` and `undo`).
- [ ] **Step 2: Run** `npx vitest run src/money/__tests__/split.spec.ts src/transactions/__tests__/draftSplit.spec.ts src/transactions/__tests__/draft.spec.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; the four checks.
- [ ] **Step 5: Commit** `feat(transactions): category splits in the draft, with gap fixes`.

### Task 6: Place matching and the position

**Files:**
- Create: `src/transactions/placeMatch.ts`, `src/composables/useGeolocation.ts`
- Test: `src/transactions/__tests__/placeMatch.spec.ts`, `src/composables/__tests__/useGeolocation.spec.ts`

**Interfaces:**
- Consumes: the result of `TagDetailsRepository.nearestLocations(lat, lon, NEARBY_METRES, NEARBY_COUNT + 1)` (already live, unarchived, containing circles first, smallest first; `metres` 0 inside).
- Produces:
  ```ts
  export const NEARBY_METRES = 500; export const NEARBY_COUNT = 5
  export interface Nearby { id: ShortId; name: string; metres: number }
  export interface FoundPlace { tag: Tag; metres: number; autoMatch: boolean }
  export function matchPlace(found: readonly FoundPlace[]): ShortId | null
  export function nearbyPlaces(found: readonly FoundPlace[], shown: ShortId | null): Nearby[]
  export type PositionStatus = 'idle' | 'locating' | 'fixed' | 'unavailable'
  export interface Fix { lat: number; lon: number; accuracy: number }
  export function useGeolocation(): { status: Ref<PositionStatus>; fix: Ref<Fix | null>; request(): void }
  ```
- `matchPlace` = the first with `metres === 0 && autoMatch` (§6.7), else null; `nearbyPlaces` = every one found but `shown` (the place the field shows, filled in or picked), at most 5, in order. (As built: the plan first had one `matchPlace` returning both.) `useGeolocation`: `getCurrentPosition` with `{ enableHighAccuracy: true, timeout: 20_000, maximumAge: 60_000 }`; coordinates to 6 decimals (as the tag dialog), accuracy to whole metres; no API or an error → 'unavailable'; a request while locating does nothing; an answer after the scope is disposed is dropped.

- [ ] **Step 1: Write the failing tests:** `fills in the smallest circle around the position` (mall r 200 and shop r 20 both containing → shop); `never fills in a place with matching off` (shop off, mall on → mall; shop first in nearby); `offers up to five others, nearest edge first`; `fills in nothing outside every circle`; geolocation with a stubbed `navigator.geolocation`: `rounds the fix`, `reports a refusal as unavailable`, `drops an answer after disposal`.
- [ ] **Step 2: Run** `npx vitest run src/transactions/__tests__/placeMatch.spec.ts src/composables/__tests__/useGeolocation.spec.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; the four checks.
- [ ] **Step 5: Commit** `feat(transactions): matching the position to a place`.

### Task 7: The transactions store and the dialog composable

**Files:**
- Create: `src/stores/transactions.ts`, `src/views/useTransactionDialog.ts`
- Test: `src/stores/__tests__/transactions.spec.ts`, `src/views/__tests__/useTransactionDialog.spec.ts`

**Interfaces:**
- Consumes: Tasks 1–6; `useDayRates` (`need`, `tableFor`); `currentJourney`, `buildTree`; `deviceZone`; `useToday`.
- Produces:
  ```ts
  export const useTransactionsStore // { revision: Ref<number>; find(id: UUID): Promise<Transaction | null>;
    // create(input, newTags): Promise<Transaction>; update(id, patch, newTags): Promise<void>; remove(id): Promise<void>; restore(id): Promise<void> }
  export type DialogTarget = { mode: 'new'; kind: TransactionKind } | { mode: 'edit'; id: UUID }
  export function useTransactionDialog(target: Ref<DialogTarget | null>, listAccountId: Ref<ShortId | null>): {
    draft: Ref<TransactionDraft | null>; resolved: ComputedRef<ResolvedDraft | null>; stored: Ref<Transaction | null>
    loadError: Ref<string | null>; saving: Ref<boolean>; saveError: Ref<string | null>
    position: { status: Ref<PositionStatus>; fix: Ref<Fix | null>; nearby: Ref<Nearby[]>; request(): void }
    journeyOffer: ComputedRef<Tag | null>                       // the rule below; Task 17 shows it
    change(edit: (d: TransactionDraft) => TransactionDraft): void
    createTag(kind: TagKind, name: string): ShortId
    hasChanges: ComputedRef<boolean>
    save(): Promise<UUID>                                       // rejects while `blocked`; remembers the accounts
    remove(): Promise<UUID>
  }
  ```
- Store: each write goes to the repository first, then reloads the accounts store (balances) and, with new tags, the tags store, then `revision++`; a failed write rethrows and changes nothing. Composable: a target that differs from the last only in `kind` (new → new: the kind switch, Task 10, rewrites `?new=`) → `switchKind` on the current draft, so the typed values stay (§6.1); any other new target → `newDraft(kind, momentAt(new Date(), deviceZone()))`; a new expense asks for the position at once (Plan's call: on every device; a PC that refuses is not asked again by the browser); a fix → `setPosition` and `matchPlace(await nearestLocations(…))`; a new income or transfer asks only when the Place field opens (Task 14). Two currencies in a new draft → `need(rateDay, [[from, to]])`; `ctx.rate` reads `tableFor(rateDay)` (`convert(1, …)`, `source(…).date`). `ctx.journey` = the current journey when `layout.onJourney`. `journeyOffer` (§6.8, UX12) = the journey under way (`currentJourney`) for a new expense or income while `layout.onJourney` is off and its id is not in `offeredJourneys` as read once when the draft opened (Plan's call: so marking it offered, Task 17, does not hide it at once); never on a transfer (Plan's call: a transfer takes no journey, so Join would fill nothing). Edit → `find(id)`; missing → `loadError` "This transaction is not there any more." `save` builds from `resolved` as it is (no fetch), then `layout.rememberAccounts` with the kind's account sides; a refused write sets `saveError` "Could not save. <message>" and reloads the tags (a name taken meanwhile is then offered).

- [ ] **Step 1: Write the failing tests:** store `bumps the revision after each write, not after a failure`, `reloads the balances`. Composable (real database, fake geolocation and rate service): `the till: a known place, an amount and Save make the row` (place, merchant, category, `location_lat/lon` stored); `a late fix leaves a typed merchant alone`; `a late rate fills only a derived amount`; `saving does not wait for the network` (`ensure` never settles; `save` resolves); `Cancel creates nothing` (a created tag, no save → tag count unchanged); `remembers the accounts used`; `a kind change of the target keeps the draft` (an amount typed, target new expense → new income: the amount stays, on the income's side); `offers the journey under way until it has been offered on this device` (switch off, Lisbon under way → Lisbon; `markJourneyOffered` → still Lisbon in this draft; the next new draft → null; a transfer → null; the switch on → null); `a place created at the till fills in the next visit` (Ruling, Task 14: at a fix, new merchant Lolita, new category, `createTag('location', 'Lolita')`, Save; a new expense with a fix 3 m away → place, merchant and category derived); `opens an edited row exactly as saved, and an unchanged save writes nothing` (`updated_at_utc` unchanged); `says when the row is gone`.
- [ ] **Step 2: Run** `npx vitest run src/stores/__tests__/transactions.spec.ts src/views/__tests__/useTransactionDialog.spec.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; the four checks.
- [ ] **Step 5: Commit** `feat(transactions): the dialog's state over the stores, rates and position`.

### Task 8: Tag pickers with Create

**Files:**
- Create: `src/transactions/tagPicking.ts`, `src/components/transactions/dialog/TagPicker.vue`
- Test: `src/transactions/__tests__/tagPicking.spec.ts`, `src/components/transactions/dialog/__tests__/TagPicker.spec.ts`

**Interfaces:**
- Consumes: `tagSuggestions`, `tagMatches`, `tagPath`, `pathLabel`, `heldOption` (`tree.ts`); `mergedNamesByTag`, `foldCase`; `TagOptionLabel.vue`; `NewTag`.
- Produces:
  ```ts
  export const KIND_NOUNS: Record<TagKind, string>   // category, merchant, place, journey, tag
  export type PickerOption = { type: 'tag'; option: TagSuggestion; archived: boolean; pending: boolean } | { type: 'create'; name: string }
  export function pickerOptions(tags: readonly Tag[], kind: TagKind, query: string,
    merged: ReadonlyMap<ShortId, readonly string[]>, pending: readonly NewTag[], exclude?: ReadonlySet<ShortId>): PickerOption[]
  // TagPicker.vue props: { kind; modelValue: ShortId | null | ShortId[]; multiple?: boolean; pending: readonly NewTag[];
  //   source?: string | null (derived: faint + title); resettable?: boolean; placeholder?: string; inputId?: string; invalid?: boolean }
  // emits: update:modelValue, create [name: string], reset [], open-change [open: boolean] (for Escape, as the account dialog's lists)
  // exposes: { focus(query?: string): void }   // query typed into the input, caret at the end, options open (New place here, Task 14)
  ```
- Matching (§6.4, §7): name, other names (synonyms, merged) or path, live and active tags; a live archived tag whose name or other name equals the query (case-folded) is offered as "Lolita (archived)" instead of Create; Create only when no live tag of the kind (any parent) and no pending one has the name; a pending tag of the name is offered instead of a second Create. Create's option shows "Create “Lolita”" over "New merchant, saved with this transaction"; its accessible name joins them with ", ". A held tag the picker does not offer shows through `heldOption` ("(deleted)" / "(archived)"). Enter picks the highlighted option and never submits the form (`ChipsInput` shows the pattern).

- [ ] **Step 1: Write the failing tests:** `offers active tags by name, other name or path`; `offers an archived namesake, marked, instead of Create`; `offers Create only when no live tag of the kind has the name`; `offers a tag created in this dialog instead of a second Create`; `ignores a blank query and trims the name`; component: `picking Create emits create with the name` (option text "Create “Lolita”" and "New merchant, saved with this transaction"); `shows a derived value faint with its source and a reset Button`; `Enter picks the highlighted option without submitting`; `multiple holds several plain tags`; `focus with a query types it in and offers Create`.
- [ ] **Step 2: Run** `npx vitest run src/transactions/__tests__/tagPicking.spec.ts src/components/transactions/dialog` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; the four checks.
- [ ] **Step 5: Commit** `feat(transactions): tag pickers that create tags on save`.

### Task 9: The dialog, the PC form and the keys (2d)

**Files:**
- Create: `src/components/transactions/dialog/TransactionDialog.vue`, `DialogFieldsPc.vue`, `AmountInput.vue`, `AccountPicker.vue`, `FooterQuestion.vue`, `src/composables/useIsPhone.ts`
- Test: `src/components/transactions/dialog/__tests__/TransactionDialog.spec.ts`

**Interfaces:**
- Consumes: Tasks 7–8; `CurrencyInput.vue` (preferred: `currenciesByUse`); `accounts.sections`.
- Produces:
  ```ts
  // TransactionDialog.vue props: { target: DialogTarget | null; listAccountId: ShortId | null }
  //   emits: close [], saved [id: UUID], deleted [id: UUID] (Task 18), kind [kind: TransactionKind]
  //   exposes: { hasChanges: boolean; askDiscard(): void }   // hasChanges: false once closing (saved, deleted, discarded);
  //                                                          //   true while a field's text does not parse
  export function useIsPhone(): Readonly<Ref<boolean>>   // matchMedia('(max-width: 767.98px)'); false without matchMedia
  // AmountInput.vue: v-model MoneyAmount | null — null while the text is empty (no error) or does not parse (the text stays;
  //   a model value arriving meanwhile does not rewrite it); props { currency; sign: '−' | '+' | ''; source?; resettable?; big?; inputId; invalid? }
  //   emits: error [reason: string | null] (`parseAmountInput`'s error, also shown under the field)
  //   inputmode 'decimal' (Number pad) or 'text' (Full keyboard) from the layout store
  // AccountPicker.vue: v-model ShortId | null; props { variant: 'line' | 'field'; prefix?: 'from' | 'to'; source?; exclude?; heldId?; inputId; invalid? }
  //   PrimeVue Select over accounts.sections (groups), archived held one "(archived)"
  // FooterQuestion.vue: props { question: string; keepLabel: string; confirmLabel: string; confirmSeverity?: 'danger' }
  //   emits: keep [], confirm []; replaces the footer in place, the keep Button focused on mount (Discard here, Delete in Task 18)
  ```
- Plan's call: phone and PC differ in DOM (chips vs. open fields, tab order), not just CSS, so `TransactionDialog` picks `DialogFieldsPc` or (Task 11) `DialogFieldsPhone` by `useIsPhone()`. PC (UX16, 2d): a centred modal (`w-[40rem] max-w-[calc(100vw-2rem)]`, the list dimmed); header: kind `SelectButton` (aria-label "Kind"), ✕ Button "Close"; an sr-only `<h2>` "New expense". Labelled rows in this DOM (= tab) order: Amount + currency (a transfer has no currency field: each amount is in its account's), Account (transfer: From + To), Merchant (on income and transfer a "Merchant" Button at the end of the form while empty, §6.4), Category, Tags, Note (`InputText`, placeholder "Description"); Tasks 13–17 add the account amount, Split, When, Place and Journey rows at their places. Footer: "Enter saves · Esc closes" (`hidden md:inline`), Cancel, Save. Keys (UX17): Enter in a one-line field saves unless the event was handled (an open picker); the field parses its text first, so Enter on text that does not parse refuses with that field's reason and never saves the last good value; Ctrl/⌘ + Enter saves from anywhere; Escape closes an open picker only, else closes (asking first); the amount has the focus on open. **Ruling** (design doc, Rulings on UX round 1: UX13 vs §8): Save is never disabled. Save, Enter and Ctrl/⌘ + Enter take one path. A field whose text does not parse holds null and refuses like `blocked`: the fields report their `error`s to `TransactionDialog` (`inputErrors`, input id → reason), and the save path checks them first, in tab order, then `resolved.blocked`. While either refuses it writes nothing, sets `submitted` (as `AccountEditDialog`) and focuses that field: an input error by its input id, `blocked` by its field and side (the price amount; the account `Select`, a transfer's From or To; the category picker; the second amount: Task 13; `parts`: Task 15). `shownBlock = submitted ? (the first input error ?? resolved.blocked) : null` drives that field's `invalid` with the reason under it and the reason line right above Save; it is live, so the line names what is still missing and goes when nothing is. Before the first press nothing shows: a new expense never opens under "Type the amount to save". `saveError` (Task 7) shows above Save (`role="alert"`), the dialog staying open. Closing with `hasChanges` (✕, Escape, a click outside, Cancel) replaces the footer with `FooterQuestion` "Discard your changes?" + "Keep editing" (focused) + "Discard" (Plan's call: the delete question's form, UX19). Once the dialog is closing — saved, deleted (Task 18) or discarded — `hasChanges` is false, so the page's route guard (Task 10) does not ask again.

- [ ] **Step 1: Write the failing tests** (PC, real database): `adds an expense with the keyboard alone` (type 12,50, pick the category by typing and Enter, Enter → `saved` with a row of 12.50 EUR); `Enter in an open picker picks, not saves`; `Ctrl+Enter saves from the Note`; `nothing says Save is blocked before it is pressed` (a new expense: Save enabled, no reason line, no field `invalid`); `pressing Save with no category writes nothing and says so above Save and at the field` ("Pick a category to save", focus on the category input, no row); `Enter and Ctrl+Enter refuse like Save`; `Enter on an unparsed amount refuses and says why` (12,50 typed, then `12a` and Enter: "Not an amount" under the field and above Save, the focus there, no row); `a missing To account gets the focus` (a transfer with From only: the To `Select` focused, "Pick the account to transfer to"); `the reason line follows what is still missing and goes once nothing is`; `a refused write says why above Save` (a new merchant whose name a tag created meanwhile took: "Could not save. …" in a `role="alert"`, the dialog open); `Escape with typed input asks before closing`, `Keep editing keeps it`; `Escape with only pre-filled values closes`; `hasChanges is false once saved or discarded`; `tab order follows the form` (the ids in order); `Merchant on an income hides behind a Button`.
- [ ] **Step 2: Run** `npx vitest run src/components/transactions/dialog` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; the four checks.
- [ ] **Step 5: Commit** `feat(transactions): the transaction dialog on the PC`.

### Task 10: The URL, Back, the start page and the shortcut

**Files:**
- Create: `src/transactions/dialogUrl.ts`
- Modify: `src/views/TransactionsView.vue` (mount the dialog), `src/router/index.ts` (the `/` Home route becomes a redirect to `/transactions`; `routes` exported for the test), `src/stores/layout.ts` (nav items: Home goes), `vite.config.ts` (manifest)
- Kept: `src/views/HomeView.vue` and `src/components/__tests__/HomeView.spec.ts` stay untouched (Plan's call: a placeholder with nothing left to show, no longer routed or in the navigation). Delete no files in this task: the two are deleted at hand-off, outside this plan.
- Test: `src/transactions/__tests__/dialogUrl.spec.ts`, `src/views/__tests__/TransactionsView.dialog.spec.ts` (new), `src/views/__tests__/TransactionsView.spec.ts` (its mount and `@/db/init` mock must still serve a page that now holds the dialog), `src/router/__tests__/index.spec.ts` (new), `src/components/__tests__/navLinks.spec.ts`

**Interfaces:**
- Produces: `export const DIALOG_PARAMS = ['new', 'edit'] as const`; `dialogTargetFromQuery(query: LocationQuery): DialogTarget | null` (`new` other than the three kinds → expense; `edit` not a UUID → null); `dialogQuery(target: DialogTarget): Record<string, string>`.
- §4: the page opens the dialog with `router.push` (the list's other parameters kept), so the phone's Back closes it; a reload or the shortcut opens it from the URL. Closing (✕, Cancel, Save, Delete): `router.back()` when this page pushed the entry, else `router.replace` without the dialog parameters (Plan's call: a flag the page sets on push, so a deep link never leaves the app). A kind switch in a new dialog `replace`s `new=`; the draft keeps its typed values (Task 7: a target that changes only its kind switches the draft). `onBeforeRouteUpdate` / `onBeforeRouteLeave`: leaving the dialog parameters while `hasChanges` → `askDiscard()` and `false`; Discard then navigates again. Save, Delete and Discard set `hasChanges` false before closing (Task 9), so their close passes the guard without a second question. `/` redirects to `/transactions`; Home leaves `navItems`. Focus return on close: Task 12, which builds the openers. Manifest: `shortcuts: [{ name: 'New expense', short_name: 'Expense', url: 'transactions?new=expense', icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }] }]` — relative, so it holds under `base` `/moneytracker/`.

- [ ] **Step 1: Write the failing tests:** dialogUrl round trip and fallbacks; view: `?new=income opens a new income`; `a reload with ?edit=<id> opens it`; `Back with nothing typed closes`; `Back with a typed amount asks first and stays` (route still has `new`); `Discard closes and stays closed` (no second question, no loop); `Save closes without asking` (a typed new expense saved: the route loses `new`, no "Discard your changes?"); `an unknown id says so and closes`; `a kind switch rewrites ?new without a history entry`; `a kind switch keeps what was typed` (an amount typed, Income picked: the URL says `new=income`, the amount still there); router `/ leads to /transactions`; navLinks: no "Home".
- [ ] **Step 2: Run** `npx vitest run src/transactions/__tests__/dialogUrl.spec.ts src/views/__tests__/TransactionsView.dialog.spec.ts src/views/__tests__/TransactionsView.spec.ts src/router/__tests__/index.spec.ts src/components/__tests__/navLinks.spec.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; the four checks; `npm run build` and `grep -o '"shortcuts":\[[^]]*\]' dist/manifest.webmanifest` shows "New expense".
- [ ] **Step 5: Commit** `feat(transactions): the dialog in the URL; the app opens on Transactions`.

### Task 11: The phone layout (2a)

**Files:**
- Create: `src/components/transactions/dialog/DialogFieldsPhone.vue`, `EntryChips.vue`, `src/composables/useVisualViewport.ts`
- Modify: `TransactionDialog.vue`
- Test: `src/components/transactions/dialog/__tests__/EntryChips.spec.ts`, `DialogFieldsPhone.spec.ts`, `src/composables/__tests__/useVisualViewport.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  export function useVisualViewport(): { height: Readonly<Ref<number | null>>; offsetTop: Readonly<Ref<number>> }  // null without window.visualViewport
  export type ChipField = 'when' | 'place' | 'journey' | 'tags' | 'note' | 'override'
  // EntryChips.vue props: { resolved: ResolvedDraft; draft: TransactionDraft; open: ReadonlySet<ChipField> }  emits: open [field: ChipField]
  ```
- UX1–6: full screen below `md` (the classes `IconDialog` uses, `max-md:m-0! … max-md:rounded-none!`, except its `h-dvh!` / `max-h-dvh!`: an `!important` class beats an inline height, so here `max-md:h-[var(--vv-height,100dvh)]! max-md:max-h-[var(--vv-height,100dvh)]!` and the top from `--vv-top`, both variables set inline from `useVisualViewport`) so the footer sits on the keyboard; the fields keep Task 9's input ids, so a refused Save focuses them here too; header row: ✕ left, the kind `SelectButton` in place of the title (the sr-only `<h2>` stays); then the amount (`big`, the largest text on screen, a faint "−" expense / "+" income / none for transfers, `aria-hidden`), the currency; the account line (`AccountPicker variant="line"`, "from Revolut EUR" / "to …" with " · last used" faint); Merchant (on an income or transfer the "Merchant" Button while empty, as on the PC), Category; the chip row. Chips are `Button`s (`size="small" rounded`): filled `severity="secondary"` showing the value, faint when derived ("Now, 14:32"; the place's name; "#weekly-shop"; the note; "Accounted for 1 Nov"; the journey's name), `outlined` with a `+` icon when empty ("Tags", "Note", "Place", "Accounted for…", "Journey"), in the PC's field order: When, Place, Journey, Tags, Note, Accounted for. **Ruling** (design doc, Rulings on UX round 1: UX6 vs §6.8): the Journey chip is on every expense and income, new and edit — the journey's name when set, outlined "Journey" while empty; none on transfers. Tapping one opens its field above the chip row, focused; it stays open (Plan's call). Footer: the journey offer slot, the reason line (after a press, Task 9's ruling), Save full width.

- [ ] **Step 1: Write the failing tests:** chips `label the values, faint when derived` ("Now, 14:32" with `DERIVED_CLASS`; "Tags" and "Journey" outlined while empty; no journey chip on a transfer); `an edited expense without a journey still offers the Journey chip`; `a tapped chip opens its field, focused, and leaves the row`; phone: `puts Save above the keyboard` (stub `visualViewport` height 500 → the dialog's `--vv-height` is `500px`, its classes hold no `h-dvh!`); `the number pad by default, the full keyboard by the setting` (`inputmode` decimal / text); `the amount has the focus and the sign of the kind`; `the kind switch stands in for the title, which stays for screen readers`.
- [ ] **Step 2: Run** `npx vitest run src/components/transactions/dialog src/composables` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; the four checks; a `*.pw.ts` check at 390 × 844 and at 390 × 520 (the number pad's room): 2a's Save visible without scrolling, light and dark; and at 390 × 844 with `window.visualViewport` reporting 520 px (an init script overriding its `height`, then a `resize` event), Save's bottom edge at or above 520 (above the number pad, not under it); each with all six chips (Journey empty, the place's name long, e.g. "Rewe Alexanderplatz"). This check verifies the Journey ruling: if the sixth chip wraps Save under, report it for Task 19 rather than dropping the chip.
- [ ] **Step 5: Commit** `feat(transactions): the transaction dialog on the phone`.

### Task 12: The list: Add, N, rows that open, keeping the place

**Files:**
- Modify: `src/components/transactions/TransactionFilterBar.vue` (Add), `TransactionRow.vue`, `TransactionRowCompact.vue`, `TransactionDay.vue` (emit `open`), `src/views/useTransactionList.ts`, `src/views/TransactionsView.vue`
- Test: `src/views/__tests__/useTransactionList.spec.ts`, `src/views/__tests__/TransactionsView.dialog.spec.ts`, `src/components/transactions/__tests__/TransactionRow.spec.ts`

**Interfaces:**
- Produces: `useTransactionList(...)` gains `openings: Ref<number>` (bumped by each `reload` that lands, not by `refresh`) and `refresh(): Promise<void>` — re-reads the span on screen: the future block, `past` from its first day (today when `atTop`) down to its last loaded day, whole days, and the balances; `startDay`, `done`, `atTop` kept. `TransactionDay` / rows emit `open [id: UUID]`; the filter bar emits `add`.
- §4 / UX17: the PC "Add" Button (`icon="pi pi-plus"`, a `<kbd>N</kbd>` after the label, `aria-keyshortcuts="N"`, in a `hidden md:flex` wrapper in the toolbar row); the phone's floating round Button (`aria-label="New expense"`) in a `sticky bottom-4 mt-auto` row at the end of the page, `md:hidden`, the page's root made `min-h-full flex flex-col` so the row reaches the corner on a short list too (Plan's call: sticky in `<main>`, the page's scroller, so it sits above a bottom navigation with nothing measured). N (no modifier, nothing editable focused, no dialog or overlay open) opens a new expense. Rows (Plan's call): a PrimeVue `Button` (`text`, `severity="secondary"`, `absolute inset-0`, `aria-label="Edit <title>, <time>"`) is the row's first child, giving hover, the focus ring and Enter; the content stays above it (a `relative z-[1]` wrapper, the Button with no z-index above it) and keeps its pointer events (no `pointer-events-none`: the ≈ cells', override markers' and times' hover titles must keep working); a click on the `<li>` outside any inner button opens the row. No button sits inside another. On close (Task 10) the focus goes back to what opened the dialog — the Add button, the floating button, the row — when still there. After a save or an undo (`useTransactionsStore().revision`): `held = topRow()`, `await list.refresh()`, `holdRow(held)` (Plan's call: the view's existing row hold, not a jump); the opening watcher moves from `watch(future, …)` to `watch(list.openings, …)`.

- [ ] **Step 1: Write the failing tests:** list `refresh keeps the pages loaded and the jump` (after `loadMore` and a new row: same span plus the row, `startDay` and `openings` unchanged); view `Add opens a new expense`, `N opens a new expense, not while typing`, `a row opens its edit dialog by click and by Enter`, `after a save the row in view stays where it was` (a row saved on a day above the view; the held row's offset restored, no scroll to today), `the floating button is for phones only`; `closing gives the focus back to what opened it` (the Add button; a row); row `the content stacks above the row's Button and keeps its pointer events` (the content wrapper `relative z-[1]`, the Button before it without a z-index, no `pointer-events-none` on the content; jsdom has no stacking, so this asserts the classes).
- [ ] **Step 2: Run** `npx vitest run src/views src/components/transactions` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; the four checks; a `*.pw.ts` check at 1280 × 800 over the demo rows: hovering a ≈ cell and an override marker shows its title, Hide amounts' button reveals inside a row, and a click on the row's content opens its dialog.
- [ ] **Step 5: Commit** `feat(transactions): add and edit from the list, which keeps its place`.

### Task 13: Two currencies (2b, 2d)

**Files:**
- Create: `src/components/transactions/dialog/AccountAmount.vue`, `RateLine.vue`, `rateLine.ts`
- Modify: `DialogFieldsPc.vue`, `DialogFieldsPhone.vue`, `TransactionDialog.vue` (the second amount as a focus target)
- Test: `src/components/transactions/dialog/__tests__/AccountAmount.spec.ts`, `src/components/transactions/dialog/__tests__/rateLine.spec.ts`, `src/components/transactions/dialog/__tests__/TransactionDialog.spec.ts` (the refused save)

**Interfaces:**
- Consumes: Task 4 `ResolvedDraft.rate` (`dayAmount`, `own`, `gapPercent`, `day.date`), `blocked.side`.
- Produces: `formatRate(n: number): string` in `RateLine.vue`'s module (`rateLine.ts`): 2 decimals from 1 up, else 4 significant digits.
- UX7–8, §6.2: the second amount sits next to its account and registers with Task 9's focus map as `amount` on `resolved.second` (a transfer's To); a refused save for it ("Type the amount in KZT to save") on the phone first turns the dashed Button into the field, then focuses it. Derived (phone): a dashed `Button` (`outlined`, `border-dashed`), "≈ 3,412.50 ₸" (`MoneyText`) over "rate of 1 Nov · tap to type"; tapping turns it into an `AmountInput` with the focus. PC: an `AmountInput`, faint while derived, `title` "rate of 1 Nov". No rate: empty, placeholder "Amount in KZT", "no rate · type it". Both typed: `RateLine` "423.28 AMD per € · +1.8% over the rate of 24 Oct" (the mockup's form: the own rate by `formatRate`, the gap from `resolved.rate.gapPercent`; "−0.4% under …", "at the rate of 24 Oct" under 0.05 %) and Button "Use the rate: 1.86 €" (`icon="pi pi-replay"`, the amount `formatMoney(resolved.rate.dayAmount)`, never recomputed here; resets the second amount). Tests build the expected texts from their own inputs (`formatRate`, `formatMoney`, the computed gap), not from the mockup's numbers: 800 AMD, 1.89 € and 430.1 give +1.6%. Edit: the own rate only ("3.10 GEL per €", 2e) — Plan's call: edit mode looks up no rate (§5). Transfers: the To amount beside To.

- [ ] **Step 1: Write the failing tests:** `formatRate`: 423.2804 → `'423.28'`, 1 → `'1.00'`, 0.0023256 → `'0.002326'`; `a derived amount is a dashed button that turns into a field` ; `with no rate the field is empty and asks for the amount`; `a refused save opens and focuses the second amount` (phone and PC: "Type the amount in KZT to save", the focus in the second amount's input); `both typed show the rate, the gap and Use the rate` (texts built as above; the button shows `dayAmount` and resets); `edit shows only the own rate`.
- [ ] **Step 2: Run** `npx vitest run src/components/transactions/dialog` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; the four checks.
- [ ] **Step 5: Commit** `feat(transactions): two currencies in the dialog`.

### Task 14: The place (2b)

**Files:**
- Create: `src/components/transactions/dialog/PlaceField.vue`
- Modify: `DialogFieldsPc.vue`, `DialogFieldsPhone.vue`, `EntryChips.vue`
- Test: `src/components/transactions/dialog/__tests__/PlaceField.spec.ts`

- UX9–10, §6.7: the Place `TagPicker` (kind location); under it the status — "Locating…" (also the chip's label meanwhile), "No saved place here · position ±12 m" when nothing matched, and the nearby chips (Buttons: name and `formatMetres`, "Stamba Café 40 m") plus "New place here". On the phone the field opens by itself when no place matched and nearby ones exist. "Position not available" once, faint, on the phone; on the PC Place just stays empty (UX10). A new income or transfer asks for the position when the field opens and only offers the nearby chips: nothing filled in, nothing stored (Plan's call, §6.7). **Ruling** (design doc, Rulings on UX round 1: UX9 vs §7): "New place here" (shown only with a fix) calls `TagPicker.focus(name)` on the Place picker with the shown merchant's name, a pending one included: typed in, caret at the end, not selected, options open, so Enter on "Create “Lolita”" ("New place, saved with this transaction") makes it; without a merchant the picker opens empty for a name. A name a live place already has (a chain's other store, "Rewe") offers that place, not Create (§7), and the caret at the end lets the user type on ("Rewe Rustaveli"). On Save the place takes the position, the 10 m radius and the merchant shown then (Tasks 1, 4).

- [ ] **Step 1: Write the failing tests:** `shows the matched place faint, its source the position`; `opens by itself with nearby chips when nothing matched` (phone); `a nearby chip picks the place and its merchant follows`; `New place here types the merchant's name into the Place picker and offers Create` (the Create option is offered, nothing is picked yet, the caret at the end); `New place here without a merchant opens an empty Place picker`; `says Position not available once on the phone, nothing on the PC`; `an income asks for the position only when Place opens`.
- [ ] **Step 2: Run** `npx vitest run src/components/transactions/dialog` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; the four checks; a `*.pw.ts` check with `setGeolocation` inside a demo place and beside one.
- [ ] **Step 5: Commit** `feat(transactions): the place from the position`.

### Task 15: The split (2c)

**Files:**
- Create: `src/components/transactions/dialog/SplitEditor.vue`
- Modify: `DialogFieldsPc.vue`, `DialogFieldsPhone.vue`
- Test: `src/components/transactions/dialog/__tests__/SplitEditor.spec.ts`

- §6.5, UX14–15: a "Split" Button (`icon="pi pi-sitemap"`, label from `md` up on the phone row, always on the PC) beside the category, calling `startSplit(draft, resolved)` (the shown category, a derived one included, becomes the first part); while `draft.split` the editor replaces the category field, and a refused save on `category` (a split with no parts) focuses Add a category. The editor: "Split into 2 categories"; a row per part (category name, its amount, both sides with two currencies, faint while derived, a remove Button `aria-label="Remove Clothing"`); "Add a category" (`TagPicker`, Create included); the totals row (`MoneyText`, the transaction's own amounts); one `Message severity="warn"` with the notes one per line, the gap fixes as Buttons, "Undo last edit" with the rates note. Task 9's ruling here: the box shows as soon as it has something to say, Save pressed or not (§6.5: the gap "is shown"); only the reason line above Save ("Parts must add up to 140.00 €") waits for a press. That press focuses the amount of the part edited last (else the first part) on the side with the gap, not a fix Button, so a second Enter cannot change an amount.

- [ ] **Step 1: Write the failing tests:** `Split moves the category into the first part and opens Add a category` (a derived one too); `Save with an empty split asks for a category at Add a category`; `typed parts short of the total show the gap and the fixes, and a fix closes it` ("Parts are 2.00 € short of 140.00 €", "Add 2.00 € to Office", shown before any press of Save); `Save with a gap names it above Save and goes to the part edited last`; `two currencies show both amounts per part`; `removing down to one part returns to the category field`.
- [ ] **Step 2: Run** `npx vitest run src/components/transactions/dialog` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; the four checks.
- [ ] **Step 5: Commit** `feat(transactions): splitting a transaction over categories`.

### Task 16: When, the zone and Accounted for

**Files:**
- Create: `src/components/DateInput.vue`, `src/components/TimeInput.vue`, `src/components/transactions/dialog/WhenField.vue`
- Modify: `DialogFieldsPc.vue`, `DialogFieldsPhone.vue`, `EntryChips.vue`
- Test: `src/components/__tests__/DateInput.spec.ts`, `src/components/transactions/dialog/__tests__/WhenField.spec.ts`, `src/components/transactions/dialog/__tests__/TransactionDialog.spec.ts`

**Interfaces:**
- Produces: `DateInput.vue` (v-model `string | null` 'YYYY-MM-DD', null while the text is not a date; emits `error [reason: string | null]`; an `InputText` plus a Button "Pick a date" `icon="pi pi-calendar"` opening a `Popover` with an inline `DatePicker`; the text is parsed on Enter and blur, Enter's parse landing before Task 9's save path reads `inputErrors`); `TimeInput.vue` (v-model 'HH:MM' | null, the same way). `WhenField` passes their `error`s on with their input ids.
- Plan's call (§6.6, TASKS "Known defects"): the DatePicker is replaced for typing, not fixed: the field types and shows ISO whatever the date setting (statement work types ISO; the chip and the edit title follow the setting). A bad date says "Not a date: type it as 2026-10-24" (a bad time, Plan's call: "Not a time: type it as 14:32"), the text stays, the model holds null and the draft keeps its last good `when` — but the error refuses Save like `blocked` (Task 9), focusing the field, so neither Save nor Enter writes the last good value. Row (2d): Date, Time, Button "Accounted for another day" → a second `DateInput` and a Button "Remove" (`aria-label="Not accounted for another day"`). Edit mode with a zone other than `deviceZone()`: "Tbilisi time (UTC+4), kept as saved" (`zoneNote`). Phone chip: "Now, 14:32" while derived, else "Today, 14:32" / "24 Oct, 19:05" (`dayName`, `formatShortDate`, `timeInputText`).

- [ ] **Step 1: Write the failing tests:** `typing 2026-10-15 keeps it` (Enter → model `'2026-10-15'`, text unchanged: the TASKS defect); `a bad date says so and holds null` (`2026-02-30` + Enter → "Not a date: type it as 2026-10-24", model null, the text kept); dialog `Enter on a bad date refuses Save and stays there` (no row, the reason above Save, the focus in the date field); `the calendar picks a date`; `accounted for stores the day at the transaction's time`; `names the zone of an edited row from elsewhere`; `a typed time is no longer derived`.
- [ ] **Step 2: Run** `npx vitest run src/components/__tests__/DateInput.spec.ts src/components/transactions/dialog` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; the four checks.
- [ ] **Step 5: Commit** `feat(transactions): date, time and accounted-for in the dialog`.

### Task 17: The journey

**Files:**
- Create: `src/components/transactions/dialog/JourneyOffer.vue`
- Modify: `src/views/TagsView.vue` (the current-journey bar), `src/components/tags/TagEditDialog.vue` (Continue journey turns the switch on), `DialogFieldsPc.vue`, `DialogFieldsPhone.vue`, `TransactionDialog.vue` (the offer above Save)
- Test: `src/views/__tests__/TagsView.spec.ts`, `src/components/tags/__tests__/TagEditDialog.spec.ts`, `src/components/transactions/dialog/__tests__/JourneyOffer.spec.ts`

- §6.8, UX12: the Journeys tab's current-journey bar gets a `ToggleSwitch` "On this journey on this device" (`layout.onJourney`, optimistic, an error line on failure); `TagEditDialog` calls `layout.setOnJourney(true)` after `store.continueJourney` resolves. The Journey `TagPicker` (not on transfers) and the phone's Journey chip (Task 11's ruling: also while empty, also in edit mode); the derived journey and its currency come from Task 4. The offer, a single line above the reason line and Save: "Lisbon is under way. Join it on this device?" + "Not now" (`text severity="secondary"`) + "Join" — whenever Task 7's `journeyOffer` holds a journey (a new expense or income, the switch off, a journey under way, not yet offered as of the draft's opening). Plan's call: not on transfers, where §6.8 says "a new transaction" — a transfer takes no journey, so Join would fill nothing. Plan's call: `markJourneyOffered` as soon as it shows ("the device remembers which it offered"); it keeps showing until Join, Not now (a flag in the dialog) or the dialog closes. Join → `setOnJourney(true)`: the journey and its currency fill in, derived; a typed amount keeps its digits in that currency (Task 4).

- [ ] **Step 1: Write the failing tests:** TagsView `the switch keeps this device on the journey`; TagEditDialog `Continue journey turns the switch on`; offer `offers a journey under way once, and keeps it while the dialog is open` (marked offered at once, still shown; the next new expense shows none), `Not now hides it`, `Join fills in the journey and its currency, keeping a typed amount` (12.50 typed, Join → 12.50 in Lisbon's currency, typed), `not on transfers`; phone `the Journey chip gives one expense a journey and leaves the switch off`.
- [ ] **Step 2: Run** `npx vitest run src/views/__tests__/TagsView.spec.ts src/components/tags src/components/transactions/dialog` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; the four checks.
- [ ] **Step 5: Commit** `feat(transactions): journeys in the dialog, and On a journey per device`.

### Task 18: Edit mode, delete and Undo (2e)

**Files:**
- Create: `src/components/transactions/UndoToast.vue`
- Modify: `TransactionDialog.vue`, `src/views/TransactionsView.vue`
- Test: `src/components/transactions/dialog/__tests__/TransactionDialog.spec.ts`, `src/components/transactions/__tests__/UndoToast.spec.ts`, `src/views/__tests__/TransactionsView.dialog.spec.ts`

**Interfaces:**
- Produces: `UndoToast.vue` props `{ text: string; seconds: number }`, emits `undo`, `expire`; counts down once a second, `role="status"`.
- §9, UX18–19: edit header "Edit expense" / "Edit income" / "Edit transfer" with "Fri, 30 Oct, 09:12" under it (`formatDayHeader`, `timeInputText`), the kind switch beside it; every value typed, no reset Buttons; an archived account held as "Revolut EUR (archived)", deleted or archived tags through `heldOption`. Footer: "Delete" (`icon="pi pi-trash"`, `severity="danger" text`, `aria-label="Delete this transaction"`) at the left; it replaces the footer in place with Task 9's `FooterQuestion`: "Delete this transaction?" + "Keep" (focused) + "Delete" (`confirmSeverity="danger"`). Delete → `remove`, close without "Discard your changes?" (`hasChanges` false once closing, Task 9; also after an edit), toast "Transaction deleted" + "Undo" + "10 s" counting down for 10 seconds; Undo → `restore`, the list refreshes in place (Task 12). Plan's call: a page-local toast (PrimeVue `Message` + `Button`) in the same sticky bottom row as the floating button, at its left — PrimeVue's `Toast` is fixed to the viewport and would cover the bottom navigation, and it needs a `ToastService` the app and the view's tests do not have.

- [ ] **Step 1: Write the failing tests:** `edit opens as saved, titled with its date`; `Delete asks in the footer with the focus on Keep, and Enter keeps it`; `Delete removes the row and offers Undo for 10 seconds` (fake timers: "10 s" → "9 s"; gone after 10); `Delete after an edit closes without asking` (an amount changed, then Delete: the route loses `edit`, no "Discard your changes?"); `Undo brings the row back in place`; `keeps an archived account, marked`.
- [ ] **Step 2: Run** `npx vitest run src/components/transactions src/views/__tests__/TransactionsView.dialog.spec.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; the four checks.
- [ ] **Step 5: Commit** `feat(transactions): edit, delete and undo`.

### Task 19: Browser check, docs

**Files:**
- Modify: `docs/plans/2026-11-01-transaction-dialog-design.md` (an "As built" section: what differs, the rulings on UX round 1 as built, limits found), `TASKS.md` (Done: "Transaction dialog"; CRUD UI → Transactions items built; the DatePicker defect closed for the dialog; follow-ups found)

- [ ] **Step 1:** `*.pw.ts` checks at 390 × 844 and 1280 × 800, light and dark, after "Add demo transactions": the till (a demo place via `setGeolocation`, the amount, Save: nothing else touched, the row in place); each frame's state (UX "Check when done"): an unknown place abroad, a new merchant (2b's reason line after a press of Save, by the ruling), an unbalanced split, a typed bank charge, an edit with another zone, delete then Undo; PC keyboard only from N to Save; Back on a phone viewport with typed input; the manifest shortcut URL. Screenshots under `.playwright-mcp/dialog/`.
- [ ] **Step 2:** Fix what the check finds (each fix with a test where one fits); the four checks green.
- [ ] **Step 3:** Update the docs; commit `docs: transaction dialog as built`.
