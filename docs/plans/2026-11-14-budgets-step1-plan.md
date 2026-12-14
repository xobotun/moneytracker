# Budgets phase 1, step 1: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build budgets' logic, API and data flow (periods, rules and amounts, versions, the groups policy, piles and moves, rates for many days, in-memory repositories, the income-category flag, the engine and the store), so the pages (a second plan) only draw what the store gives.

**Architecture:** Pure modules in `src/aggregation/` (rules, amounts, totals: reports' first slice) and `src/budgets/` (periods, versions, counting policy, piles, engine) over the committed contract (df42df0). Budget data lives behind the five repository interfaces of `src/budgets/repository.ts`, implemented in memory and handed out by `src/budgets/init.ts`; step 2 swaps in SQLite there. The only schema change is migration `007_income_categories` (Pavel, 14 Nov: "Small things, such as income category flag, refund flag on a transaction, or edits to the tags table are ok.").

**Status:** built on the `budgets` branch on 14 Nov 2026, with the pages plan, a final whole-branch review and its fix wave; the calls made while building are at the end, marked.

**Tech stack:** Vue 3 + TypeScript, Pinia, Vitest, wa-sqlite (tests use the in-memory `Database`), PrimeVue for the one dialog switch.

**Spec:** [2026-11-10-budgets-design.md](2026-11-10-budgets-design.md) (all of it), [decisions §8.7–§8.9](2026-11-10-budgets-decisions.md), TASKS.md "Budgets (next)". The contract: `src/aggregation/types.ts`, `src/budgets/types.ts`, `src/budgets/repository.ts`. Read the spec and the contract before your task; this plan references them and does not repeat them.

## How this plan runs

- **Worktrees.** Each task runs in its own worktree branched from `budgets`; the manager merges it into `budgets` after review. Never push, never touch `main`.
  ```bash
  cd /Users/pavel.maminov/work/playground/moneytracker
  git worktree add .claude/worktrees/budgets-<slug> -b budgets-<slug> budgets
  ln -s ../../../node_modules .claude/worktrees/budgets-<slug>/node_modules
  ```
  Slugs: `periods`, `aggregation`, `versions`, `piles` (Tasks 4 and 5 share it), `rates`, `memory`, `income`, `engine`, `store`, `tag-history`.
- **Waves.** Wave 1 = Tasks 1–8, in parallel, sharing only the contract. Task 4 (tests) runs first on `budgets-piles`; Task 5 continues on the same branch. Task 4's commit is never merged alone: its tests fail until Task 5, and the gate needs green. Wave 2 = Tasks 9, then 10, after wave 1 is merged. Wave 3 = the pages, in a second plan (below). Wave 4 = Task 11.
- **The gate** before the manager merges a task into `budgets`: `npm run lint`, `npm run type-check -- --force`, `npm run test:unit -- --run`, `npm run build`, all green in the task's worktree; the manager runs it again on `budgets` after each merge. `--force` because a worktree's `node_modules` is the symlink above: `vue-tsc --build` keeps its build info in `node_modules/.tmp`, shared by every worktree, and judges it up to date by file times. A single-file run (`npx vitest run <path>`) is for iterating only.
- **Each executor reports** the checks it ran and their results ("not run" when one could not run), the TASKS.md lines its work completes (the manager edits TASKS.md when merging, so parallel tasks do not collide there), and any contract change it made.
- **Commits** end with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Fixtures.** Build a `Tag` with `tag(id, over)` from `src/tags/__tests__/fixtures.ts`, never a literal: Task 8 adds a field to `Tag`, and the builder is the one place that changes. Transactions come from Task 2's `src/aggregation/__tests__/fixtures.ts`. The snippets write ids as bare strings for brevity, but spec files are type-checked (`tsconfig.vitest.json`): test helpers take plain strings and cast (`asShortId`, `asUuid`), or the spec wraps the literals. In wave 1, budget test helpers (a `BudgetSettings` or `CarryOver` builder) stay inside each task's own spec files: no wave-1 task creates `src/budgets/__tests__/fixtures.ts`, since two tasks adding it would collide on merge; Task 9 may gather them there.

## Global constraints

- Civil dates (`'YYYY-MM-DD'`) come from the date part of `transaction_at.local` / `date_override.local`, never from a `_utc` instant (design §4.5).
- Money stays exact (`sumMoney`, `MoneyAmount`) until it is converted; converted values are approximations and are never stored (CLAUDE.md "Money").
- Conversion uses the applied rate of the day the transaction happened (`happenedOn`), never its override day (design §4.4).
- Rates are fetched outside any database transaction; transaction bodies stay short and never await the network (CLAUDE.md "Concurrency").
- Stores are write-through: persist through the repository, then re-read (CLAUDE.md "Data & State").
- UI rules: every clickable is a PrimeVue `Button`; icon buttons carry a label on `md:` and up and an `aria-label` naming the target; only `md:` tells phone from PC; derived values look derived (`DERIVED_CLASS`, source on hover, a reset button).
- Tests must catch the bug: for a test written after its code, undo the code, see the assertion fail, restore it. Never loosen an assertion to get green.
- Knowledge files hold checked facts; when a task changes a fact written in CLAUDE.md, `docs/` or `src/` comments, it updates every copy in the same commit.

## Review focus

1. A date override puts a row in one period while its rate comes from the day it happened: Task 2, `countPart` test "counts an overridden row in its override's period at the rate of the day it happened".
2. A missing rate gives a bound naming the currency, never a smaller total: Task 2, `totalOf` test "a missing rate gives a lower bound naming the currency".
3. A salary that never arrives in its window: the period starts on the expected day: Task 1, "a salary that never arrives starts the period on the expected day".
4. A move named by a day whose period definition changed later still lands in the period holding that day: Task 4 (owned by Task 5), "a move lands in the period holding its day after the definition changed".
5. "This period only" writes two versions and the next period is back to the old settings: Task 3, "this period only writes two versions, the next period has the old value".

## File map

| File | Task | Responsibility |
|---|---|---|
| `src/budgets/periods.ts` | 1 | A named period's ranges: every definition kind, versions, manual starts, salary |
| `src/budgets/budgetPeriods.ts` | 1 | A budget's spans over its versions, and its periods cut at their edges |
| `src/aggregation/rule.ts` | 2 | Rule matching per part, rule context, cycles, tag ids |
| `src/aggregation/amounts.ts` | 2 | Counting date, the role and amount of one part |
| `src/aggregation/totals.ts` | 2 | `totalOf`: exact, ≈ or a bound naming missing currencies |
| `src/budgets/versions.ts` | 3 | Version lookup, the four change scopes, archive and unarchive |
| `src/budgets/policy.ts`, `groupsPolicy.ts` | 3 | The counting-policy interface and the groups policy |
| `src/budgets/piles.ts`, `spread.ts` | 4, 5 | The ledger (piles, carry-over, moves) and Spread over periods |
| `src/money/rateHistory.ts`, `rateService.ts`, providers | 6 | Rates for any day; year-file backfill |
| `src/budgets/memoryRepositories.ts`, `init.ts` | 7 | The in-memory repositories and their hand-out |
| migration 007, tags layers, `src/tags/income.ts`, tag dialog, `draft.ts` | 8 | The income-category flag |
| `src/budgets/engine.ts`, `gauge.ts`, `suggestions.ts` | 9 | One pass for all budgets, memoized; §11 numbers; the limit suggestion |
| `src/stores/budgets.ts`, `src/budgets/demoBudgets.ts` | 10 | The write-through store and the dev demo seed |
| `src/budgets/tagHistory.ts`, `TagHistoryDialog.vue` | 11 | Rewrite or keep history on tag edits |

---

## Wave 1

### Task 1: Periods

**Files:** create `src/budgets/periods.ts`, `src/budgets/budgetPeriods.ts`; tests `src/budgets/__tests__/periods.spec.ts`, `src/budgets/__tests__/budgetPeriods.spec.ts`.

**Interfaces**
- Consumes: `PeriodDefinition`, `PeriodRange`, `PeriodStart`, `BudgetSettings` (contract), `VersionInput` (repository.ts), `addDays` (`src/money/dates.ts`).
- Produces:
  ```ts
  // periods.ts
  export interface PeriodContext {
    versions: readonly VersionInput<PeriodDefinition>[] // one named period, by `from`; the first also governs every day before its `from`
    starts: readonly Pick<PeriodStart, 'budget_id' | 'date'>[] // manual starts; those whose budget_id is neither null nor budgetId are ignored
    budgetId: ShortId | null // null = the named period itself
    salaryDays: readonly string[] // sorted days of transactions matching the salary rule (the engine supplies them)
    journeyDates(id: ShortId): { start: string; end: string | null } | null // null = no start yet
    today: string
  }
  export function periodAt(ctx: PeriodContext, day: string): PeriodRange | null
  export function periodsBetween(ctx: PeriodContext, from: string, to: string): PeriodRange[] // ranges overlapping [from, to], in order
  export function daysBetween(from: string, to: string): number // inclusive count: ('2026-11-01', '2026-11-30') → 30
  // budgetPeriods.ts
  export interface BudgetSpan { from: string; to: string | null; period_id: ShortId | null } // `to` exclusive; null = open
  export function budgetSpans(versions: readonly VersionInput<BudgetSettings | null>[]): BudgetSpan[]
  export function budgetPeriodsBetween(spans: readonly BudgetSpan[], ctxFor: (periodId: ShortId) => PeriodContext, from: string, to: string): PeriodRange[]
  ```

**Rules the tests do not fully determine** (write them as the module comment):
1. Calendar kinds give regular starts: `months` on `day` (past a month's end = its last day) every `every` months counted from `anchor`, moved by `weekend_shift` when it falls on a `weekend` day (previous working day, next one, or none); `years` on `month`/`day` (Feb 29 → Feb 28 in other years) every `every` years from `anchor`; `calendar_weeks` on `week_start` every `every` weeks from the week holding `anchor`, cut at each month's end when `cut_at_month_end` (both pieces `cut_short`, `full_days` 7·every); `month_weeks` on the 1st, 8th, 15th, 22nd and 29th (the 29–end piece `cut_short`, `full_days` 7; none in a 28-day February). Chains: `days` every `every` days and `week_chain` every 7·`every` days from `anchor`. One-offs: `range` and `journey` give one range; a day outside it has none; a journey with no end gives `end: null, full_days: null`. Every recurring kind also runs back before its anchor.
2. Salary months (`salary` set): for each month the expected day E is the fixed day after the weekend shift; the window is [E − days_before, E + days_after]. The period starts on the first salary day inside the window; with none and the window over (today > E + days_after), on E. For the first month whose window is not over and has no salary yet, the running period ends today when today ≥ E, else on E − 1, and the next one starts the day after; every later boundary sits on its expected day. Every range whose start or end comes from a month whose window is not over and has no salary yet (the first such month and every later one: their boundaries are expected days, design §7.1) has `estimated: true`.
3. Versions: each version after the first starts a period on its `from` (D). `days`/`week_chain` count from D. For calendar kinds, when D is not a regular start of the new definition, the range from D to the next regular start is `cut_short` with `full_days` = the new definition's regular period holding D; the range D cuts off at its end is `cut_short` with its own definition's `full_days`. One-offs are clipped to their version's stretch.
4. Manual starts (filtered by `budgetId`): a start D ends the running range on D − 1 and starts one on D. The first regular start S after D is skipped when `daysBetween(D, S) − 1 < floor(L / 2)`, L = the length of the regular period holding D. Chains re-anchor at D. Ranges next to a manual start are not cut short (`full_days` = their own length).
   *Note, 18 Nov (UX fixes, E5):* this rule was replaced. No regular start is skipped any more: a start runs to the end of the regular range holding D (`runs: 'to_period_end'`, the default) or one full period (`'one_period'`), then the regular rule; the pieces next to it are cut short with the regular range's `full_days`, and a one-off's pieces with the whole range's; a chain no longer re-anchors at D, and after the new range counts from its own anchor again. The rule as built is the rule-4 comment in `src/budgets/periods.ts` (UX fixes plan calls 36–40).
5. A range that is not cut short has `full_days` = its own length.

- [ ] **Step 1: Write the failing tests.** Helpers in the spec: `month25(shift = 'previous', salary = null)` = `{ kind: 'months', every: 1, day: 25, anchor: '2020-01', weekend_shift: shift, weekend: [6, 7], salary }`; `ctx(def, over)` = versions `[{ from: '2020-01-01', value: def }]`, no starts, `budgetId: null`, no salary days, `journeyDates: () => null`, `today: '2026-11-14'`; `r(start, end, over)` = `{ start, end, cut_short: false, full_days: daysBetween(start, end), estimated: false, ...over }`; `SALARY = { rule: { type: 'everything' }, days_before: 7, days_after: 7 }`.
  ```ts
  // periods.spec.ts
  it('counts days inclusively', () => { // r() builds its full_days with daysBetween, so it is pinned here first
    expect(daysBetween('2026-11-01', '2026-11-30')).toBe(30)
    expect(daysBetween('2025-10-24', '2025-11-24')).toBe(32)
  })
  it('moves a payday on Saturday 25 Oct 2025 to Friday 24 Oct', () =>
    expect(periodAt(ctx(month25()), '2025-10-30')).toEqual(r('2025-10-24', '2025-11-24'))) // full_days 32
  it('shifts to the next working day or not at all', () => {
    expect(periodAt(ctx(month25('next')), '2025-10-30')!.start).toBe('2025-10-27')
    expect(periodAt(ctx(month25('none')), '2025-10-30')!.start).toBe('2025-10-25')
  })
  it('takes a month day past the end as the last day', () => {
    const def = { ...month25('none'), day: 31 }
    expect(periodAt(ctx(def), '2026-02-15')).toEqual(r('2026-01-31', '2026-02-27'))
    expect(periodAt(ctx(def), '2026-02-28')).toEqual(r('2026-02-28', '2026-03-30'))
  })
  it('counts every 3 months from the anchor, before it too', () => {
    const q = { ...month25('none'), day: 1, every: 3, anchor: '2026-01' }
    expect(periodAt(ctx(q), '2026-11-14')).toEqual(r('2026-10-01', '2026-12-31'))
    expect(periodAt(ctx(q), '2025-12-01')).toEqual(r('2025-10-01', '2025-12-31'))
  })
  it('puts Feb 29 on Feb 28 in other years', () => {
    const y = { kind: 'years', every: 1, month: 2, day: 29, anchor: 2024 }
    expect(periodAt(ctx(y), '2025-06-01')).toEqual(r('2025-02-28', '2026-02-27'))
    expect(periodAt(ctx(y), '2024-03-01')).toEqual(r('2024-02-29', '2025-02-27'))
  })
  it('chains days, before the anchor too', () => {
    const d = { kind: 'days', every: 10, anchor: '2026-11-01' }
    expect(periodAt(ctx(d), '2026-11-14')).toEqual(r('2026-11-11', '2026-11-20'))
    expect(periodAt(ctx(d), '2026-10-25')).toEqual(r('2026-10-22', '2026-10-31'))
  })
  it('chains weeks', () => expect(periodAt(ctx({ kind: 'week_chain', every: 2, anchor: '2026-11-02' }), '2026-11-20')).toEqual(r('2026-11-16', '2026-11-29')))
  it('cuts calendar weeks at the month end', () => {
    const w = { kind: 'calendar_weeks', every: 1, week_start: 1, cut_at_month_end: true, anchor: '2026-11-02' }
    expect(periodAt(ctx(w), '2026-11-14')).toEqual(r('2026-11-09', '2026-11-15'))
    expect(periodAt(ctx(w), '2026-11-30')).toEqual(r('2026-11-30', '2026-11-30', { cut_short: true, full_days: 7 }))
    expect(periodAt(ctx(w), '2026-12-01')).toEqual(r('2026-12-01', '2026-12-06', { cut_short: true, full_days: 7 }))
  })
  it('restarts month weeks on the 1st', () => {
    const m = ctx({ kind: 'month_weeks' })
    expect(periodAt(m, '2026-11-22')).toEqual(r('2026-11-22', '2026-11-28'))
    expect(periodAt(m, '2026-11-29')).toEqual(r('2026-11-29', '2026-11-30', { cut_short: true, full_days: 7 }))
    expect(periodsBetween(m, '2026-02-01', '2026-02-28').at(-1)).toEqual(r('2026-02-22', '2026-02-28'))
  })
  it('gives a date range one period', () => {
    const c = ctx({ kind: 'range', start: '2026-12-20', end: '2027-01-05' })
    expect(periodAt(c, '2026-12-25')).toEqual(r('2026-12-20', '2027-01-05')) // full_days 17
    expect(periodAt(c, '2027-01-06')).toBeNull()
  })
  it("takes a journey's dates", () => {
    const j = (dates) => ctx({ kind: 'journey', journey_id: 'lisbon' }, { journeyDates: () => dates })
    expect(periodAt(j({ start: '2026-06-01', end: '2026-06-10' }), '2026-06-05')).toEqual(r('2026-06-01', '2026-06-10'))
    expect(periodAt(j({ start: '2026-06-01', end: null }), '2026-07-01')).toEqual({ start: '2026-06-01', end: null, cut_short: false, full_days: null, estimated: false })
    expect(periodAt(j(null), '2026-06-05')).toBeNull()
  })
  it('starts on the salary day inside the window', () => {
    const c = ctx(month25('previous', SALARY), { salaryDays: ['2025-09-25', '2025-10-23', '2025-11-25'], today: '2025-12-01' })
    expect(periodAt(c, '2025-10-23')).toEqual(r('2025-10-23', '2025-11-24'))
    expect(periodAt(c, '2025-10-22')!.start).toBe('2025-09-25')
  })
  it('a salary that never arrives starts the period on the expected day', () => { // Review focus 3
    const c = ctx(month25('previous', SALARY), { salaryDays: ['2025-09-25', '2025-11-25'], today: '2025-12-01' })
    expect(periodAt(c, '2025-10-30')).toEqual(r('2025-10-24', '2025-11-24'))
  })
  it('lets the running period run on while a late salary is awaited', () => {
    const c = ctx(month25('previous', SALARY), { salaryDays: ['2025-09-25'], today: '2025-10-28' })
    expect(periodAt(c, '2025-10-28')).toEqual(r('2025-09-25', '2025-10-28', { estimated: true }))
    expect(periodAt(c, '2025-10-29')).toEqual(r('2025-10-29', '2025-11-24', { estimated: true }))
  })
  it('estimates the boundary before the expected day while the window is open', () => {
    const c = ctx(month25('previous', SALARY), { salaryDays: ['2025-09-25'], today: '2025-10-20' })
    expect(periodAt(c, '2025-10-20')).toEqual(r('2025-09-25', '2025-10-23', { estimated: true }))
    expect(periodAt(c, '2025-11-01')).toEqual(r('2025-10-24', '2025-11-24', { estimated: true }))
  })
  it('starts on a salary that came after the expected day', () => {
    const c = ctx(month25('previous', SALARY), { salaryDays: ['2025-09-25', '2025-10-29'], today: '2025-11-05' })
    expect(periodAt(c, '2025-10-28')).toEqual(r('2025-09-25', '2025-10-28'))
    expect(periodAt(c, '2025-10-29')!.start).toBe('2025-10-29')
  })
  // Manual starts. 25 Oct 2026 is a Sunday, so these use weekend_shift 'none'.
  it('skips a regular start less than half a period after a manual start', () =>
    expect(periodsBetween(ctx(month25('none'), { starts: [{ budget_id: null, date: '2026-11-20' }] }), '2026-10-25', '2026-12-31'))
      .toEqual([r('2026-10-25', '2026-11-19'), r('2026-11-20', '2026-12-24'), r('2026-12-25', '2027-01-24')]))
  it('keeps a regular start more than half a period after a manual start', () =>
    expect(periodsBetween(ctx(month25('none'), { starts: [{ budget_id: null, date: '2026-11-02' }] }), '2026-10-25', '2026-12-24'))
      .toEqual([r('2026-10-25', '2026-11-01'), r('2026-11-02', '2026-11-24'), r('2026-11-25', '2026-12-24')]))
  it('re-anchors a chain at a manual start', () => {
    const c = ctx({ kind: 'days', every: 10, anchor: '2026-11-01' }, { starts: [{ budget_id: null, date: '2026-11-14' }] })
    expect(periodAt(c, '2026-11-13')).toEqual(r('2026-11-11', '2026-11-13'))
    expect(periodAt(c, '2026-11-14')).toEqual(r('2026-11-14', '2026-11-23'))
  })
  it("ignores another budget's manual start", () =>
    expect(periodAt(ctx(month25('none'), { budgetId: 'food', starts: [{ budget_id: 'gifts', date: '2026-11-20' }] }), '2026-11-21')).toEqual(r('2026-10-25', '2026-11-24')))
  it('starts a period on a definition change, cut short', () => {
    const c = ctx(month25('none'), { versions: [{ from: '2020-01-01', value: { ...month25('none'), day: 1 } }, { from: '2026-11-01', value: month25('none') }] })
    expect(periodAt(c, '2026-10-15')).toEqual(r('2026-10-01', '2026-10-31'))
    expect(periodAt(c, '2026-11-10')).toEqual(r('2026-11-01', '2026-11-24', { cut_short: true, full_days: 31 }))
    expect(periodAt(c, '2026-11-30')).toEqual(r('2026-11-25', '2026-12-24'))
  })
  it('re-anchors a chain at a definition change and cuts the period before', () => {
    const c = ctx({ kind: 'days', every: 10, anchor: '2026-01-01' }, { versions: [
      { from: '2020-01-01', value: { kind: 'days', every: 10, anchor: '2026-01-01' } },
      { from: '2026-11-14', value: { kind: 'days', every: 7, anchor: '2026-01-01' } }] })
    expect(periodAt(c, '2026-11-13')).toEqual(r('2026-11-07', '2026-11-13', { cut_short: true, full_days: 10 }))
    expect(periodAt(c, '2026-11-14')).toEqual(r('2026-11-14', '2026-11-20'))
  })
  // budgetPeriods.spec.ts: S(period_id) = a BudgetSettings with that period; ctxFor = 'month' → calendar months, 'week' → calendar weeks from Monday
  it('starts a budget created inside a calendar month cut short', () => {
    const spans = budgetSpans([{ from: '2026-11-14', value: S('month') }])
    expect(spans).toEqual([{ from: '2026-11-14', to: null, period_id: 'month' }])
    expect(budgetPeriodsBetween(spans, ctxFor, '2026-11-01', '2026-12-31')).toEqual([r('2026-11-14', '2026-11-30', { cut_short: true, full_days: 30 }), r('2026-12-01', '2026-12-31')])
  })
  it('ends the period on the day before an archive', () =>
    expect(budgetPeriodsBetween(budgetSpans([{ from: '2026-10-01', value: S('month') }, { from: '2026-11-15', value: null }]), ctxFor, '2026-10-01', '2026-12-31'))
      .toEqual([r('2026-10-01', '2026-10-31'), r('2026-11-01', '2026-11-14', { cut_short: true, full_days: 30 })]))
  it('cuts both sides of a period switch', () =>
    expect(budgetPeriodsBetween(budgetSpans([{ from: '2026-10-01', value: S('month') }, { from: '2026-11-10', value: S('week') }]), ctxFor, '2026-11-01', '2026-11-22'))
      .toEqual([r('2026-11-01', '2026-11-09', { cut_short: true, full_days: 30 }), r('2026-11-10', '2026-11-15', { cut_short: true, full_days: 7 }), r('2026-11-16', '2026-11-22')]))
  it('gives no period one open-ended range', () =>
    expect(budgetPeriodsBetween(budgetSpans([{ from: '2026-03-01', value: S(null) }]), ctxFor, '2026-11-01', '2026-11-30'))
      .toEqual([{ start: '2026-03-01', end: null, cut_short: false, full_days: null, estimated: false }]))
  it('joins versions on one period into one span and splits at a gap', () => {
    expect(budgetSpans([{ from: '2026-10-01', value: S('month') }, { from: '2026-11-01', value: { ...S('month'), limit: EUR(800) } }])).toHaveLength(1)
    expect(budgetSpans([{ from: '2026-10-01', value: S('month') }, { from: '2026-11-01', value: null }, { from: '2026-12-01', value: S('month') }]))
      .toEqual([{ from: '2026-10-01', to: '2026-11-01', period_id: 'month' }, { from: '2026-12-01', to: null, period_id: 'month' }])
  })
  ```
- [ ] **Step 2: Run** `npx vitest run src/budgets/__tests__/periods.spec.ts src/budgets/__tests__/budgetPeriods.spec.ts`: FAIL (modules missing).
- [ ] **Step 3: Implement** the Interfaces block in the two files, by the rules above. A range clipped by a span edge in `budgetPeriodsBetween` is `cut_short` with the unclipped range's `full_days`.
- [ ] **Step 4: Run** the two files: PASS. Then the gate.
- [ ] **Step 5: Commit** `git add src/budgets/periods.ts src/budgets/budgetPeriods.ts src/budgets/__tests__/periods.spec.ts src/budgets/__tests__/budgetPeriods.spec.ts && git commit -m "feat(budgets): named periods and a budget's periods"`

### Task 2: Aggregation (rules, amounts, totals)

**Files:** create `src/aggregation/rule.ts`, `amounts.ts`, `totals.ts`, `src/aggregation/__tests__/fixtures.ts`; tests `src/aggregation/__tests__/rule.spec.ts`, `amounts.spec.ts`, `totals.spec.ts`. Modify (contract change) `src/aggregation/types.ts`: `Total.value: number | null`.

**Interfaces**
- Consumes: contract types; `Transaction`, `Tag`, `TagKind`; `subtreeIds` (`src/tags/tree.ts`; no longer since the Task 11 ruling: the rule context walks deleted tags too, the Tags page's tree does not), `mergeChainEnd` (`src/db/mergeChain.ts`), `happenedOn` (`src/transactions/rowModel.ts`), `RateTable`, `sumConverted`, `sumMoney`, `moneyToNumber`.
- Produces:
  ```ts
  // rule.ts
  export const ANY_TRANSACTION: RuleNode // { type: 'all', negated: false, children: [{ type: 'everything' }] }
  export interface RuleContext {
    tagKind(id: ShortId): TagKind | null // null = unknown tag
    subtree(id: ShortId): ReadonlySet<ShortId> // the tag, the end of its merge chain and every tag of its kind under that one, deleted ones included (Task 11 ruling: a deleted tag still counts under its parent)
    budgetRule(id: ShortId, day: string): RuleNode | null // the rule in effect on `day` (lastSettingsAt: an archived budget's rule still applies); null = none
  }
  export function makeRuleContext(tags: readonly Tag[], budgetRule: RuleContext['budgetRule']): RuleContext // tags: deleted ones included
  export function ruleMatches(rule: RuleNode, t: Transaction, part: number, day: string, ctx: RuleContext): boolean
  export function ruleCycle(budgetId: ShortId, rule: RuleNode, rulesOf: (id: ShortId) => readonly RuleNode[]): ShortId[] | null // ['A', 'B', 'A']
  export function ruleTagIds(rule: RuleNode): ShortId[] // distinct, in tree order
  // amounts.ts
  export interface AmountContext { currency: string; isIncomeCategory(id: ShortId): boolean; rateFor(day: string): RateTable }
  export function countingDate(t: Transaction, option: CountingOptions['date']): string
  export function countPart(t: Transaction, part: number, flow: CountedFlow, intoAccounts: ReadonlySet<ShortId>, options: CountingOptions, ctx: AmountContext): CountedAmount | null
  // totals.ts
  export function totalOf(amounts: readonly CountedAmount[], currency: string): Total
  ```
- Matching: a category condition looks at `t.categories[part].category_id`; merchant, location and journey at the transaction's id column; a plain tag at `t.tags`; an account at either leg. A budget condition evaluates that budget's rule on the same day; reaching a budget again inside its own evaluation, an unknown tag, a missing budget rule and an `all`/`any` with no children each match nothing, before `negated` is applied.
- Roles (`AmountRole`): spending: expense +1; income in an income category `earnings_ignored` 0; other income `refund` −1, or `refund_ignored` 0 with `options.refunds === 'ignore'`; transfers null. Income: income in an income category `earnings` +1; an expense in one `paid_back` −1; the rest null. Transfers in: from another account into one of `intoAccounts` `transfer_in` +1; from one of them to another account `transfer_out` −1; between two of them null; an expense from one `spent_from` −1; income into one `interest` +1 with `options.interest`, else `interest_ignored` 0; anything not touching them null. Nothing: null.
- Amount side: the account side is the leg on the account (expense, spent_from, transfer_out, paid_back: `amount__from`; income, refund, earnings, transfer_in, interest: `amount__to`), the price side the other; for a split, the part's `amount__from` / `amount__to`. `auto` = a side already in `ctx.currency`, else the account side. `converted` = amount × sign at `ctx.rateFor(happenedOn(t))`; 0 when sign is 0; null when there is no rate.
- `totalOf`: amounts with sign 0 are left out; the rest go to `sumConverted` as `{ amount: value × sign, inBase: converted }`. Empty → `{ value: 0, exact: sumMoney([], currency), relation: '≈', missing_rates: [] }`; all in `currency` → `value` = the exact sum, `exact` = it; otherwise `value` = the converted sum with `sumConverted`'s relation (≈, ≥ or ≤) and missing currencies. Several currencies that all lack a rate, with one sign, give a bound (`≥ 0` / `≤ 0`) naming them (ruling R11); one currency with no rate at all, or unconverted amounts of both signs, give `value: null`.

- [ ] **Step 1: Contract change.** In `src/aggregation/types.ts` make `Total.value: number | null` and extend its comment: "null when no bound can be given (amounts of both signs, or all of them in one currency, could not be converted): the gauge names `missing_rates` instead of a number".
- [ ] **Step 2: Write `fixtures.ts`**: `id = asShortId`; `part(category, cents, cur = 'EUR', toCents = cents, toCur = cur): CategoryPart`; `tx(over: Partial<Transaction>): Transaction` (an expense of 10.00 EUR from `'card'` on `2025-11-10T12:00:00.000+01:00` Europe/Berlin, one part `Groceries`); `applied(date, a, b, rate): AppliedRate`; `tables(byDay: Record<string, AppliedRate[]>): (day: string) => RateTable`.
- [ ] **Step 3: Write the failing tests.** Tags: categories `Food` > `Restaurants`, `Clothing`, `Office`, `Groceries`, `Salary`; `supermarket` merged into `Groceries`; `mia` (kind `tag`); a deleted category `old`. `INCOME = new Set(['Salary'])`.
  ```ts
  // rule.spec.ts
  const amazon = tx({ amount__from: eur(140), amount__to: eur(140), tags: ['mia'], categories: [part('Clothing', 6000), part('Office', 8000)] })
  const counted = (rule) => amazon.categories.reduce((s, p, i) => s + (ruleMatches(rule, amazon, i, '2025-11-10', ctx) ? p.amount__from.value / 100 : 0), 0)
  it('counts a split part by part (design §4.3)', () => {
    expect(counted(tagRule('Clothing'))).toBe(60)
    expect(counted(tagRule('mia'))).toBe(140)
    expect(counted(all([tagRule('mia'), tagRule('Office', true)]))).toBe(60)
  })
  it('takes a tag with its sub-tags', () => expect(ruleMatches(tagRule('Food'), tx({ categories: [part('Restaurants', 1000)] }), 0, D, ctx)).toBe(true))
  it('follows a merged tag to where it was merged', () => expect(ruleMatches(tagRule('supermarket'), tx({ categories: [part('Groceries', 1000)] }), 0, D, ctx)).toBe(true))
  it('still matches a deleted tag on the rows that carry it', () => expect(ruleMatches(tagRule('old'), tx({ categories: [part('old', 1000)] }), 0, D, ctx)).toBe(true))
  it('matches an account on either leg', () => expect(ruleMatches(accountRule('savings'), tx({ account_id__from: 'card', account_id__to: 'savings' }), 0, D, ctx)).toBe(true))
  it('matches nothing with an empty block, an unknown tag or a cycle', () => {
    expect(ruleMatches({ type: 'all', negated: false, children: [] }, tx({}), 0, D, ctx)).toBe(false)
    expect(ruleMatches({ type: 'all', negated: true, children: [] }, tx({}), 0, D, ctx)).toBe(true)
    expect(ruleMatches(tagRule('nope'), tx({}), 0, D, ctx)).toBe(false)
    // ctx.budgetRule: A → { budget B }, B → { budget A }
    expect(ruleMatches({ type: 'budget', id: 'A', negated: false }, tx({}), 0, D, cyclic)).toBe(false)
  })
  it('evaluates a budget condition with the rule in effect that day', () => { /* budgetRule('food', day) gives Food before 2025-11-01, Groceries from it */
    expect(ruleMatches({ type: 'budget', id: 'food', negated: false }, tx({ categories: [part('Restaurants', 1000)] }), 0, '2025-10-31', ctx)).toBe(true)
    expect(ruleMatches({ type: 'budget', id: 'food', negated: false }, tx({ categories: [part('Restaurants', 1000)] }), 0, '2025-11-01', ctx)).toBe(false)
  })
  it('finds a cycle through budget references', () => {
    expect(ruleCycle('A', { type: 'budget', id: 'B', negated: false }, (id) => (id === 'B' ? [{ type: 'budget', id: 'A', negated: true }] : []))).toEqual(['A', 'B', 'A'])
    expect(ruleCycle('A', tagRule('Food'), () => [])).toBeNull()
  })
  it('lists the tags a rule names', () => expect(ruleTagIds(all([tagRule('mia'), any([tagRule('Office'), tagRule('mia')])]))).toEqual(['mia', 'Office']))
  // amounts.spec.ts
  it('counts by the override date unless told otherwise, never by _utc', () => {
    const t = tx({ transaction_at: localMoment('2025-11-01T00:30:00.000+04:00', 'Asia/Tbilisi'), date_override: localMoment('2025-12-01T00:30:00.000+04:00', 'Asia/Tbilisi') })
    expect(countingDate(t, 'accounted')).toBe('2025-12-01')
    expect(countingDate(t, 'happened')).toBe('2025-11-01')
  })
  it("counts an overridden row in its override's period at the rate of the day it happened", () => { // Review focus 1
    const t = tx({ account_id__from: 'gel-card', amount__from: gel(30), amount__to: gel(30), categories: [part('Groceries', 3000, 'GEL')],
      transaction_at: localMoment('2025-10-31T20:00:00.000+04:00', 'Asia/Tbilisi'), date_override: localMoment('2025-11-01T12:00:00.000+04:00', 'Asia/Tbilisi') })
    const c = countPart(t, 0, 'spending', new Set(), OPTIONS, { currency: 'EUR', isIncomeCategory: (i) => INCOME.has(i),
      rateFor: tables({ '2025-10-31': [applied('2025-10-31', 'EUR', 'GEL', 3)], '2025-11-01': [applied('2025-11-01', 'EUR', 'GEL', 4)] }) })
    expect(c).toMatchObject({ counting_date: '2025-11-01', happened_on: '2025-10-31', role: 'expense', sign: 1, converted: 10 })
  })
  it('leaves a salary on the joint account out of a spending budget', () =>
    expect(countPart(income('joint', 'Salary', 3000_00), 0, 'spending', new Set(), OPTIONS, EUR_CTX)).toMatchObject({ role: 'earnings_ignored', sign: 0, converted: 0 }))
  it('subtracts a REWE refund, or ignores it when told', () => {
    expect(countPart(income('card', 'Groceries', 1250), 0, 'spending', new Set(), OPTIONS, EUR_CTX)).toMatchObject({ role: 'refund', sign: -1, converted: -12.5 })
    expect(countPart(income('card', 'Groceries', 1250), 0, 'spending', new Set(), { ...OPTIONS, refunds: 'ignore' }, EUR_CTX)).toMatchObject({ role: 'refund_ignored', sign: 0 })
  })
  it('counts earnings and what was paid back in an income budget', () => {
    expect(countPart(income('joint', 'Salary', 3000_00), 0, 'income', new Set(), OPTIONS, EUR_CTX)).toMatchObject({ role: 'earnings', sign: 1, converted: 3000 })
    expect(countPart(tx({ categories: [part('Salary', 1000)] }), 0, 'income', new Set(), OPTIONS, EUR_CTX)).toMatchObject({ role: 'paid_back', sign: -1 })
    expect(countPart(income('card', 'Groceries', 1250), 0, 'income', new Set(), OPTIONS, EUR_CTX)).toBeNull()
  })
  it('counts transfers into the chosen accounts', () => {
    const into = new Set(['savings', 'savings2'])
    expect(countPart(transfer('card', 'savings', 500_00), 0, 'transfers_in', into, OPTIONS, EUR_CTX)).toMatchObject({ role: 'transfer_in', sign: 1, converted: 500 })
    expect(countPart(transfer('savings', 'card', 200_00), 0, 'transfers_in', into, OPTIONS, EUR_CTX)).toMatchObject({ role: 'transfer_out', sign: -1 })
    expect(countPart(transfer('savings', 'savings2', 100_00), 0, 'transfers_in', into, OPTIONS, EUR_CTX)).toBeNull()
    expect(countPart(tx({ account_id__from: 'savings' }), 0, 'transfers_in', into, OPTIONS, EUR_CTX)).toMatchObject({ role: 'spent_from', sign: -1 })
    expect(countPart(income('savings', 'Interest', 400), 0, 'transfers_in', into, OPTIONS, EUR_CTX)).toMatchObject({ role: 'interest_ignored', sign: 0 })
    expect(countPart(income('savings', 'Interest', 400), 0, 'transfers_in', into, { ...OPTIONS, interest: true }, EUR_CTX)).toMatchObject({ role: 'interest', sign: 1 })
    expect(countPart(transfer('card', 'savings', 500_00), 0, 'spending', new Set(), OPTIONS, EUR_CTX)).toBeNull()
  })
  it('picks the side in the budget currency, else the account side', () => { // the fixture default: ₸12,500 from 'kaspi' for ₾65.00
    const t = kaspiForGel()
    expect(countPart(t, 0, 'spending', new Set(), OPTIONS, GEL_CTX)!.amount).toEqual(moneyAmount(6500, 2, 'GEL'))
    expect(countPart(t, 0, 'spending', new Set(), { ...OPTIONS, amount_side: 'account' }, GEL_CTX)!.amount.currency).toBe('KZT')
    expect(countPart(t, 0, 'spending', new Set(), OPTIONS, EUR_CTX)!.amount.currency).toBe('KZT')
  })
  it('counts nothing for an envelope', () => expect(countPart(tx({}), 0, 'nothing', new Set(), OPTIONS, EUR_CTX)).toBeNull())
  // totals.spec.ts
  it('adds amounts in the budget currency exactly', () => expect(totalOf([amt(60, 'EUR', 1), amt(80, 'EUR', 1), amt(20, 'EUR', -1), amt(5, 'EUR', 0)], 'EUR')).toEqual({ value: 120, exact: moneyAmount(12000, 2, 'EUR'), relation: '≈', missing_rates: [] }))
  it('a missing rate gives a lower bound naming the currency', () => // Review focus 2
    expect(totalOf([amt(100, 'EUR', 1), amt(52000, 'KZT', 1, null)], 'EUR')).toEqual({ value: 100, exact: null, relation: '≥', missing_rates: ['KZT'] }))
  it('gives no number when the left-out amounts have both signs', () =>
    expect(totalOf([amt(100, 'EUR', 1), amt(52000, 'KZT', 1, null), amt(1000, 'KZT', -1, null)], 'EUR')).toEqual({ value: null, exact: null, relation: '≈', missing_rates: ['KZT'] }))
  it('is zero for nothing', () => expect(totalOf([], 'EUR')).toEqual({ value: 0, exact: moneyAmount(0, 2, 'EUR'), relation: '≈', missing_rates: [] }))
  ```
  (Also in `fixtures.ts`: `eur(n)` / `gel(n)` = a `MoneyAmount` at scale 2; `tagRule(id, negated = false)`, `accountRule(id)`, `all(children)`, `any(children)` build `RuleNode`s; `amt(value, currency, sign, converted = value × sign)` builds a `CountedAmount`; `income(account, category, cents)` and `transfer(from, to, cents)` build those kinds in EUR; `kaspiForGel()` = ₸12,500 from `'kaspi'` for ₾65.00; `OPTIONS` = `{ date: 'accounted', refunds: 'subtract', later_dated: true, amount_side: 'auto', interest: false }`; `EUR_CTX` / `GEL_CTX` = an `AmountContext` in that currency with `INCOME` and fixed rates; `D = '2025-11-10'`.)
- [ ] **Step 4: Run** `npx vitest run src/aggregation`: FAIL.
- [ ] **Step 5: Implement** the three modules per the Interfaces block. `makeRuleContext` memoizes `subtree` per id (the engine asks once per part per rule).
- [ ] **Step 6: Run** `npx vitest run src/aggregation`: PASS; then the gate (the contract change must type-check everywhere).
- [ ] **Step 7: Commit** `git add src/aggregation && git commit -m "feat(aggregation): rules, counted amounts and totals"`

### Task 3: Versions and the counting policy

**Files:** create `src/budgets/versions.ts`, `src/budgets/policy.ts`, `src/budgets/groupsPolicy.ts`; tests `src/budgets/__tests__/versions.spec.ts`, `src/budgets/__tests__/groupsPolicy.spec.ts`.

**Interfaces**
- Consumes: `VersionInput`, `Arrangement`, `PlacementReason`, `BudgetSettings`.
- Produces:
  ```ts
  // versions.ts
  export function versionAt<T>(versions: readonly VersionInput<T>[], day: string): VersionInput<T> | null // the last with from ≤ day; null before the first
  export function lastSettingsAt<T>(versions: readonly VersionInput<T | null>[], day: string): T | null // the last non-null on or before day
  export type ChangeScope = 'from_this' | 'from_next' | 'this_only' | 'all_history'
  export function applyChange<T>(versions: readonly VersionInput<T>[], change: (old: T) => T, scope: ChangeScope, periodStart: string, nextStart: string | null, equal: (a: T, b: T) => boolean): VersionInput<T>[]
  export type ArchiveChoice = 'drop_current' | 'stop_today' | 'stop_next'
  export function archiveVersions<T>(versions: readonly VersionInput<T | null>[], choice: ArchiveChoice, periodStart: string, today: string, nextStart: string | null): VersionInput<T | null>[]
  export type UnarchiveChoice = 'current_start' | 'today' | 'next_start'
  export function unarchiveVersions<T>(versions: readonly VersionInput<T | null>[], choice: UnarchiveChoice, periodStart: string, today: string, nextStart: string | null, equal: (a: T | null, b: T | null) => boolean): VersionInput<T | null>[]
  export function sameValue(a: unknown, b: unknown): boolean // structural equality, key order ignored
  // policy.ts
  export interface PolicyCandidate { budget_id: ShortId; matches: boolean; forced: 'in' | 'out' | null } // every budget active on the day
  export interface Placement { budget_id: ShortId; counted: boolean; reason: PlacementReason } // one per candidate that matches or is forced
  export interface CountingPolicy { place(day: string, candidates: readonly PolicyCandidate[]): Placement[] }
  // groupsPolicy.ts
  export function groupsPolicy(arrangements: readonly VersionInput<Arrangement>[]): CountingPolicy
  ```
- `applyChange`: `from_this` ensures a version at `periodStart` (a copy of the one in effect) and changes it and every later one; `from_next` the same at `nextStart`; `this_only` ensures versions at `periodStart` and `nextStart` (the latter keeps the value in effect there before the change) and changes only those in [periodStart, nextStart); `all_history` changes every version. Then a version equal to the one before it is dropped (the first stays). `from_next` / `this_only` with `nextStart` null, and any scope but `all_history` with `periodStart` before the first version, throw `RangeError`.
- `archiveVersions`: puts `null` from `periodStart` / `today + 1` / `nextStart` and removes every version from that day on; `stop_next` without `nextStart`, and `drop_current` when that day is the first version's `from`, throw `RangeError`. `unarchiveVersions`: replaces the versions from the chosen day (`periodStart` / `today` / `nextStart`) on with the last non-null value, then merges equal neighbours.
- `groupsPolicy` (the only reader of groups in the codebase): the arrangement in effect on `day` (none: every candidate ungrouped, in the given order). Order: groups top-down, then `ungrouped` as one last group (`inside: 'shared'`, `below: { kind: 'shared' }`), then candidates in no list, as the last of `ungrouped`. A group is kept out when a group above counted the part and its `below` is `keep_out_all` or `keep_out` naming this group: its matching budgets get `{ kind: 'kept_out', group_id: <the keeping group>, by_budget_id: <the first budget there that counted it> }`. In a `once` group only the first counting budget counts; later matching ones get `{ kind: 'once', by_budget_id }`. Forced in always counts (`forced_in`), wins over keep-out and once, takes the part for "once" and counts as counted for the groups below; forced out never counts (`forced_out`) and does not count as counted.

- [ ] **Step 1: Write the failing tests.**
  ```ts
  // versions.spec.ts (values are numbers; equal = (a, b) => a === b; v(from, value) builds a VersionInput)
  it('finds the version in effect', () => {
    const vs = [v('2026-01-01', 'a'), v('2026-06-01', 'b')]
    expect(versionAt(vs, '2025-12-31')).toBeNull(); expect(versionAt(vs, '2026-05-31')!.value).toBe('a'); expect(versionAt(vs, '2026-06-01')!.value).toBe('b')
    expect(lastSettingsAt([v('2026-01-01', 'a'), v('2026-06-01', null)], '2026-08-01')).toBe('a')
  })
  const ch = (scope, vs = [v('2026-01-01', 700)], change = () => 800) => applyChange(vs, change, scope, '2026-11-01', '2026-12-01', eq)
  it('changes from this period on', () => expect(ch('from_this')).toEqual([v('2026-01-01', 700), v('2026-11-01', 800)]))
  it('changes from the next period on', () => expect(ch('from_next')).toEqual([v('2026-01-01', 700), v('2026-12-01', 800)]))
  it('this period only writes two versions, the next period has the old value', () => { // Review focus 5
    const out = ch('this_only')
    expect(out).toEqual([v('2026-01-01', 700), v('2026-11-01', 800), v('2026-12-01', 700)])
    expect(versionAt(out, '2026-12-15')!.value).toBe(700)
  })
  it('rewrites all history', () => expect(ch('all_history', [v('2026-01-01', 700), v('2026-06-01', 750)], (x) => x + 100)).toEqual([v('2026-01-01', 800), v('2026-06-01', 850)]))
  it('changes later versions too', () => expect(ch('from_this', [v('2026-01-01', 700), v('2026-12-01', 900)], (x) => x + 100)).toEqual([v('2026-01-01', 700), v('2026-11-01', 800), v('2026-12-01', 1000)]))
  it('merges equal neighbours, keeping the first', () => expect(applyChange([v('2026-01-01', 700), v('2026-11-01', 800)], () => 700, 'from_this', '2026-11-01', null, eq)).toEqual([v('2026-01-01', 700)]))
  it('refuses a next-period scope without a next period, and a day before the start', () => {
    expect(() => applyChange([v('2026-01-01', 700)], () => 800, 'this_only', '2026-11-01', null, eq)).toThrow(RangeError)
    expect(() => applyChange([v('2026-01-01', 700)], () => 800, 'from_this', '2025-11-01', '2025-12-01', eq)).toThrow(RangeError)
  })
  it('archives three ways', () => {
    const vs = [v('2026-01-01', 'S'), v('2026-12-01', 'S2')]
    expect(archiveVersions(vs, 'drop_current', '2026-11-01', '2026-11-14', '2026-12-01')).toEqual([v('2026-01-01', 'S'), v('2026-11-01', null)])
    expect(archiveVersions(vs, 'stop_today', '2026-11-01', '2026-11-14', '2026-12-01')).toEqual([v('2026-01-01', 'S'), v('2026-11-15', null)])
    expect(archiveVersions(vs, 'stop_next', '2026-11-01', '2026-11-14', '2026-12-01')).toEqual([v('2026-01-01', 'S'), v('2026-12-01', null)])
    expect(() => archiveVersions(vs, 'drop_current', '2026-01-01', '2026-01-10', '2026-02-01')).toThrow(RangeError)
  })
  it('unarchiving right back gives the list as before', () => {
    const vs = [v('2026-01-01', 'S')]
    expect(unarchiveVersions(archiveVersions(vs, 'stop_next', '2026-11-01', '2026-11-14', '2026-12-01'), 'current_start', '2026-11-01', '2026-11-14', '2026-12-01', eq)).toEqual(vs)
    expect(unarchiveVersions(archiveVersions(vs, 'stop_today', '2026-11-01', '2026-11-14', '2026-12-01'), 'today', '2026-11-01', '2026-11-14', '2026-12-01', eq)).toEqual(vs)
    expect(unarchiveVersions([v('2026-01-01', 'S'), v('2026-11-15', null)], 'next_start', '2026-11-01', '2026-11-14', '2026-12-01', eq)).toEqual([v('2026-01-01', 'S'), v('2026-11-15', null), v('2026-12-01', 'S')])
  })
  // groupsPolicy.spec.ts: design §5. PERSONAL = { group_id: 'personal', inside: 'once', below: { kind: 'keep_out_all' }, budget_ids: ['max'] };
  // HOUSEHOLD = { group_id: 'household', inside: 'shared', below: { kind: 'shared' }, budget_ids: ['food', 'eating_out'] }; TRIPS = { ..., budget_ids: ['lisbon'] }
  const policy = groupsPolicy([{ from: '2026-01-01', value: { groups: [PERSONAL, HOUSEHOLD, TRIPS], ungrouped: [] } }])
  const cands = (matching: string[], forced: Record<string, 'in' | 'out'> = {}) => ['max', 'food', 'eating_out', 'lisbon'].map((b) => ({ budget_id: b, matches: matching.includes(b), forced: forced[b] ?? null }))
  it("counts Max's lunch in Lisbon only in Max's money", () =>
    expect(policy.place('2026-11-10', cands(['max', 'food', 'eating_out', 'lisbon']))).toEqual([
      { budget_id: 'max', counted: true, reason: { kind: 'rule' } },
      { budget_id: 'food', counted: false, reason: { kind: 'kept_out', group_id: 'personal', by_budget_id: 'max' } },
      { budget_id: 'eating_out', counted: false, reason: { kind: 'kept_out', group_id: 'personal', by_budget_id: 'max' } },
      { budget_id: 'lisbon', counted: false, reason: { kind: 'kept_out', group_id: 'personal', by_budget_id: 'max' } }]))
  it('counts a family dinner in Lisbon in Food, Eating out and Lisbon 2026', () =>
    expect(policy.place('2026-11-10', cands(['food', 'eating_out', 'lisbon'])).filter((p) => p.counted).map((p) => p.budget_id)).toEqual(['food', 'eating_out', 'lisbon']))
  it("lets a forced-out lunch reach Food", () =>
    expect(policy.place('2026-11-10', cands(['max', 'food'], { max: 'out' }))).toEqual([
      { budget_id: 'max', counted: false, reason: { kind: 'forced_out' } }, { budget_id: 'food', counted: true, reason: { kind: 'rule' } }]))
  it('a forced-in budget counts past a keep-out', () =>
    expect(policy.place('2026-11-10', cands(['max'], { lisbon: 'in' })).at(-1)).toEqual({ budget_id: 'lisbon', counted: true, reason: { kind: 'forced_in' } }))
  it('counts once in a once group', () => {
    const once = groupsPolicy([{ from: '2026-01-01', value: { groups: [{ ...HOUSEHOLD, inside: 'once' }], ungrouped: [] } }])
    expect(once.place('2026-11-10', cands(['food', 'eating_out']))[1]).toEqual({ budget_id: 'eating_out', counted: false, reason: { kind: 'once', by_budget_id: 'food' } })
  })
  it("an arrangement from Dec 1 leaves November's placements alone", () => {
    const p = groupsPolicy([{ from: '2026-01-01', value: { groups: [HOUSEHOLD], ungrouped: ['max'] } }, { from: '2026-12-01', value: { groups: [PERSONAL, HOUSEHOLD], ungrouped: [] } }])
    expect(p.place('2026-11-20', cands(['max', 'food'])).filter((x) => x.counted).map((x) => x.budget_id)).toEqual(['food', 'max'])
    expect(p.place('2026-12-05', cands(['max', 'food'])).filter((x) => x.counted).map((x) => x.budget_id)).toEqual(['max'])
  })
  it('treats a budget in no list as the last ungrouped one', () =>
    expect(groupsPolicy([]).place('2026-11-10', cands(['food', 'lisbon'])).map((p) => p.budget_id)).toEqual(['food', 'lisbon']))
  ```
  Placements come out in policy order (groups top-down, then ungrouped, then the rest); only candidates that match or are forced appear.
- [ ] **Step 2: Run** `npx vitest run src/budgets/__tests__/versions.spec.ts src/budgets/__tests__/groupsPolicy.spec.ts`: FAIL.
- [ ] **Step 3: Implement** the three modules per the Interfaces block.
- [ ] **Step 4: Run** the two files: PASS; the gate.
- [ ] **Step 5: Commit** `git add src/budgets/versions.ts src/budgets/policy.ts src/budgets/groupsPolicy.ts src/budgets/__tests__/versions.spec.ts src/budgets/__tests__/groupsPolicy.spec.ts && git commit -m "feat(budgets): versions, change scopes and the groups counting policy"`

### Task 4: Piles and moves: the tests (a dedicated agent, Pavel's request)

**Files:** create `src/budgets/__tests__/piles.spec.ts`, `src/budgets/__tests__/moves.spec.ts`, on branch `budgets-piles`. No implementation: write the tests from design §8, §9 and Task 5's Interfaces block alone, before Task 5 exists. They fail on import until Task 5. Do not read Task 5's code (there is none yet) and do not loosen a test later to fit it; a test you find wrong goes back to the manager with the reason.

**Interfaces:** consumes exactly Task 5's Interfaces block.

- [ ] **Step 1: Write the tests.** Helpers: `p(start, end, over)` = a `LedgerPeriodInput` with `period` = that range (not cut short), `limit_kind: 'at_most'`, `currency: 'EUR'`, `limit: 100`, `counted: 0`, `carry_over: DROP` (leftover and overspend `{ to: 'drop' }`, expiry never); `OWN = { to: 'own', cap: null, past_cap: { to: 'drop' } }`; `run(budgets, moves = [], today = '2027-06-30', convert = same)` where `same(v, from, to)` returns v when the currencies match, else null. Every test also checks `result === kept + Σ sent.amount + dropped` for every period. Months are 2026.
  piles.spec.ts, with exact values:
  - 'drops a leftover by default': Oct counted 60 → `result 40, kept 0, dropped 40`; Nov `pile_at_start 0, available 100`.
  - 'keeps a leftover in its own pile': leftover OWN; Oct counted 60 → `kept 40`; Nov `pile_at_start 40, credit 40, available 140`; Nov counted 150 → `result -10, dropped -10, kept 0`.
  - 'keeps an overspend in its own pile': overspend OWN; Oct counted 130 → `kept -30`; Nov `available 70`.
  - 'caps a leftover and drops what passes it': cap `{ kind: 'amount', amount: 25.00 EUR }`; Oct counted 60 → `kept 25, dropped 15`.
  - 'sends what passes a times-limit cap to another budget': cap `{ kind: 'times_limit', times: 0.5 }`, past_cap to B; Oct counted 0 → `kept 50, sent [{ budget_id: 'B', amount: 50 }]`; B's Nov `carried_in 50`.
  - 'carries to another budget on the day after the period ends': A weekly Nov 2–8 counted 60, leftover to B; B monthly Oct and Nov → B Nov `carried_in 40`, B Oct `carried_in 0`.
  - 'converts a carry at the landing day': as above with B in GEL and `convert` = ×3 on '2026-11-09', ×2.9 on any other day → B Nov `carried_in 120`.
  - 'lowers the next target of an at-least budget that did better': `limit_kind 'at_least'`, limit 500, leftover OWN; Oct counted 600 → `result 100, kept 100`; Nov `available 400`; Nov counted 350 → `result -50`.
  - 'expires a layer after N periods, the oldest first': leftover OWN, expiry `{ kind: 'after_periods', periods: 2 }`, four months: counted 60, 80, 100 → P1 `kept 40`; P2 `kept 60`; P3 `result 60, dropped 40, kept 20`; P4 `pile_at_start 20`.
  - 'an overspend eats the oldest layer first': same, P3 counted 130 → `result 30, dropped 10, kept 20`.
  - 'clears the pile at the first period of a new year': expiry `year_end`, Nov, Dec 2026, Jan 2027, leftover OWN; counted 60, 100 → Dec `result 40, dropped 40, kept 0`; Jan `pile_at_start 0`.
  - 'converts the pile when the currency changes': Oct EUR counted 60 (leftover OWN), Nov GEL; `convert` ×3 → Nov `pile_at_start 120`.
  - 'projects future periods from their by-the-end amounts': today '2026-11-14'; Oct, Nov, Dec, leftover OWN; Oct counted 100, Nov counted 60 → Dec `pile_at_start 40`; Oct `closed true`, Nov `closed false`.
  - 'holds what reaches an envelope without a limit': B `limit: null`, counted 0, receiving A's Oct leftover 40 → B Nov `available 40, result 40`.
  - 'lets budgets feed each other in a circle': A and B, Oct and Nov, leftover of each to the other; A Oct counted 60, B Oct counted 70 → A Nov `carried_in 30, available 130`, B Nov `carried_in 40, available 140`.
  - 'drops a carry toward an archived budget': B with periods Oct and Nov (so only `archived_from` can stop the carry) and `archived_from '2026-11-01'`; A Oct counted 60, leftover to B → A Oct `sent [], dropped 40`; B Nov `carried_in 0`.
  - 'never carries out of an open-ended period': one period `{ start: '2026-03-01', end: null }` (leftover `drop`) counted 60 → `result 40, kept 40, sent [], dropped 0, closed false`.
  moves.spec.ts:
  - 'moves money between two budgets': 50 EUR from A (from_date '2026-11-10') to B (to_date '2026-11-20') → A Nov `moves_out 50, available 50`; B Nov `moves_in 50, available 150`.
  - 'tops up from Outside and takes out to Outside': 120 from Outside to B → B Nov `moves_in 120`; 30 from A to Outside → A Nov `moves_out 30`.
  - 'moves between two periods of one budget': 100 from A Dec (from_date '2026-12-05') to A Nov (to_date '2026-11-14') → Nov `moves_in 100`, Dec `moves_out 100`.
  - 'converts at the day it was made': 50 EUR from A to B (GEL), made_on '2026-11-10', convert ×3 that day, ×2.9 otherwise → B `moves_in 150`.
  - 'a move lands in the period holding its day after the definition changed' (Review focus 4): A's periods Oct 1–31, Nov 1–24 (`cut_short`, full_days 31), Nov 25–Dec 24; move M1 to_date '2026-11-10' → Nov 1–24 `moves_in`; M2 to_date '2026-11-28' → Nov 25–Dec 24 `moves_in`.
  - 'drops a move outside every period': to_date '2027-05-01' past A's last period → `dropped_moves ['m1']`, the giving side unchanged too.
  - 'drops a move toward an archived budget from its archive day on': B `archived_from '2026-11-15'` with a period Nov 1–30 (so only `archived_from` can drop it): to_date '2026-11-20' → dropped; to_date '2026-11-10' → lands.
  - 'drops a move without a rate and names the currency': EUR → GEL with `convert` returning null → `dropped_moves ['m1'], missing_rates ['EUR']`.
  - spreadPlan: `(500, 200, 200, 2)` → `[200, 150, 150]`; `(150, 200, 200, 2)` → `[150]`; `(100, 0, 45, 2)` → `[0, 33.33, 33.33, 33.34]`; `(500, -30, 200, 2)` → `[0, 166.66, 166.66, 166.68]`; limit 0 throws `RangeError`.
  - spreadMoves: budget 'food', transaction 'tx', period_days `['2026-11-14', '2026-12-01', '2027-01-01']`, amounts `[200, 150, 150]`, EUR, scale 2, made_on '2026-11-14', description 'IKEA' → two moves, the first `{ made_on: '2026-11-14', from_budget_id: 'food', from_date: '2026-12-01', to_budget_id: 'food', to_date: '2026-11-14', amount: moneyAmount(15000, 2, 'EUR'), note: 'Spread: IKEA', spread_of: 'tx' }`; an amount of 0 writes no move.
  - 'spreads 500 € of furniture over three months (design §9)': Nov counted 500, limit 200, the two spread moves → Nov `available 500, result 0`; Dec `moves_out 150, available 50`.
- [ ] **Step 2: Run** `npx vitest run src/budgets/__tests__/piles.spec.ts src/budgets/__tests__/moves.spec.ts`: FAIL on import (expected).
- [ ] **Step 3: Commit on `budgets-piles`** (not merged alone): `git add src/budgets/__tests__/piles.spec.ts src/budgets/__tests__/moves.spec.ts && git commit -m "test(budgets): piles and moves, written before the ledger"`

### Task 5: Piles and moves: the implementation

**Files:** create `src/budgets/piles.ts`, `src/budgets/spread.ts` on `budgets-piles`, starting from Task 4's commit. Change a Task 4 test only with the manager's agreement, and say why in the report.

**Interfaces**
- Consumes: `PeriodRange`, `CarryOver`, `BudgetMoveInput`, `moneyAmount`, `moneyToNumber`, `addDays`.
- Produces:
  ```ts
  // piles.ts
  export interface LedgerPeriodInput { period: PeriodRange; limit_kind: 'at_most' | 'at_least'; currency: string; limit: number | null /* prorated already */; counted: number /* by the end, signed, in currency */; carry_over: CarryOver }
  export interface LedgerBudgetInput { budget_id: ShortId; periods: readonly LedgerPeriodInput[] /* in order */; archived_from: string | null }
  export interface LedgerMove { id: UUID; made_on: string; from_budget_id: ShortId | null; from_date: string | null; to_budget_id: ShortId | null; to_date: string | null; amount: number /* the giving side's currency */; currency: string }
  export interface LedgerInput { budgets: readonly LedgerBudgetInput[]; moves: readonly LedgerMove[]; convert(value: number, from: string, to: string, day: string): number | null; today: string }
  export interface LedgerPeriod {
    period: PeriodRange; pile_at_start: number; moves_in: number; moves_out: number; carried_in: number
    credit: number // pile_at_start + moves_in − moves_out + carried_in
    available: number // at_most: (limit ?? 0) + credit; at_least (the target): (limit ?? 0) − credit
    result: number // at_most: available − counted; at_least: counted − available; + = leftover / doing better
    kept: number; sent: { budget_id: ShortId; amount: number }[]; dropped: number // result = kept + Σ sent + dropped
    closed: boolean // period.end < today
  }
  export interface LedgerResult { budgets: Map<ShortId, LedgerPeriod[]>; dropped_moves: UUID[]; missing_rates: string[] }
  export function computeLedger(input: LedgerInput): LedgerResult
  // spread.ts
  export function spreadPlan(purchase: number, room: number, limit: number, decimals: number): number[]
  export function spreadMoves(input: { budget_id: ShortId; transaction_id: UUID; period_days: readonly string[]; amounts: readonly number[]; currency: string; scale: number; made_on: string; description: string }): BudgetMoveInput[]
  ```
- **The pile algorithm** (Task 4's tests pin its outcomes; this is how):
  1. Process every budget's periods together, in order of `period.end` (null last), so every carry lands before its receiver is evaluated (a receiver's period holds `end + 1`, so it ends later).
  2. Moves first: each resolves to the giving budget's period holding `from_date` and the receiving one's holding `to_date`; a side that names a budget and finds no period, a receiver with `archived_from ≤ to_date`, or a conversion that returns null drops the whole move (`dropped_moves`; a missing rate adds `move.currency` to `missing_rates`). The receiving amount is converted at `made_on`; from Outside it is already in the receiver's currency.
  3. The pile is a list of layers `{ origin: period index, amount }` of one sign. A period's own net `n = result − pile_at_start`: with the pile's sign (or an empty pile) it becomes a new layer; against it, it eats the oldest layers first and any remainder becomes a layer of its own.
  4. The rule for the result's sign (`leftover` when > 0, `overspend` when < 0): `drop` → all `dropped`; `budget` → all `sent`; `own` → `kept`, and what passes the cap (an amount, or `times` × |this period's limit|) is trimmed from the newest layers and goes to `past_cap` (dropped or sent).
  5. Then expiry on the kept layers: `after_periods` N drops layers with `origin ≤ k − N` at the end of period k; `year_end` drops them all when the next period starts in a later calendar year. Expired money adds to this period's `dropped`.
  6. A send lands in the receiver's period holding `addDays(end, 1)`, converted at that day; a receiver archived by then, without such a period, or without a rate leaves it in the sender's `dropped` (a missing rate also names the currency). An open-ended period never ends: its whole result stays as `kept`, whatever the carry rule; nothing is sent or dropped.
  7. When the next period's currency differs, the kept layers are converted at this period's end.
- `spreadPlan`: in minor units; room clamped to [0, purchase]; the rest over `ceil(rest / limit)` next periods, each `floor(rest / n)`, the remainder on the last; `limit ≤ 0` throws `RangeError`. `spreadMoves`: a move from each later period's day into `period_days[0]` for each non-zero amount, noted `Spread: <description>`.

- [ ] **Step 1: Run** Task 4's tests: FAIL on import.
- [ ] **Step 2: Implement** `piles.ts` and `spread.ts`.
- [ ] **Step 3: Run** `npx vitest run src/budgets/__tests__/piles.spec.ts src/budgets/__tests__/moves.spec.ts`: PASS; the gate.
- [ ] **Step 4: Commit** `git add src/budgets/piles.ts src/budgets/spread.ts && git commit -m "feat(budgets): piles, carry-over, moves and spreading"`

### Task 6: Rates for many days

**Files:** create `src/money/rateHistory.ts`; modify `src/money/providers.ts` (`RateProvider.fetchYear?`), `src/money/providers/rateFile.ts` (`parseYearFile`), `src/money/providers/centralBanks.ts`, `src/money/rateService.ts` (`ensureMany`), `src/db/repositories/AppliedRatesRepository.ts` (`listAll`), CLAUDE.md (the Money paragraph: `RateHistory`, `ensureMany`); tests `src/money/__tests__/rateHistory.spec.ts`, `centralBanks.spec.ts`, `rateService.spec.ts`, `src/db/repositories/__tests__/AppliedRatesRepository.spec.ts`.

**Interfaces**
- Produces:
  ```ts
  export class RateHistory {
    static fromApplied(rows: readonly AppliedRate[]): RateHistory
    tableFor(day: string): RateTable // each pair's newest row with a rate dated on or before `day`; memoized per day
    hasOwn(day: string, x: string, y: string): boolean // a row with a rate dated exactly `day` (either order)
  }
  // AppliedRatesRepository (read-only)
  listAll(): Promise<AppliedRate[]> // every live row, NULL rates included, by date, currency_a, currency_b
  // providers.ts, RateProvider
  fetchYear?(year: number, today: string): Promise<ExchangeRateInput[]> // one row per publication day; [] when the file does not exist
  // rateFile.ts
  export function parseYearFile(body: unknown, home: string, provider: string): ExchangeRateInput[] // {"year": "2025", "<home>": {"YYYY-MM-DD": {"<code>": n}}}
  // RateService
  ensureMany(days: readonly string[], pairs: readonly (readonly [string, string])[]): Promise<number> // rows written
  ```
- Central banks: `fetchYear` reads `${RATES_REPO_URL}/${id}/years/${year}/currencies/${home}.json` (decisions record, the rates repo's year files), `[]` for a year before 2019 without asking; the current year's file goes through `downloadRateFile(..., latest = true)`, earlier ones are cached by the browser. fawazahmed0 has no year files.
- `ensureMany`: for every provider with `fetchYear` and every year of `days` (plus the year before for a day within `LOOKBACK_DAYS` of 1 January) download the year file once per session through the `fetches` memo (key `<id>|years/<YYYY>`, the current year's per device day), save each row with `exchangeRates.save`, and remember the newest publication day per provider and year. `mayAdd` then answers false for a day of a loaded year with a publication on or after it, so no day file is fetched for such a day. Then `ensureOne` each day and pair as `ensure` does. A year file that fails falls back to the day files. Offline nothing is fetched. All of it outside any database transaction.

- [ ] **Step 1: Write the failing tests.**
  ```ts
  // rateHistory.spec.ts: EUR/GEL 3.1 on 10-01, NULL on 10-12, 3.2 on 10-15 (2025)
  it('gives each day the newest rate up to it', () => {
    const h = RateHistory.fromApplied(rows)
    expect(h.tableFor('2025-09-30').convert(1, 'EUR', 'GEL')).toBeNull()
    expect(h.tableFor('2025-10-12').convert(1, 'EUR', 'GEL')).toBe(3.1)
    expect(h.tableFor('2025-10-15').convert(1, 'GEL', 'EUR')).toBeCloseTo(1 / 3.2)
    expect(h.tableFor('2026-01-01').convert(1, 'EUR', 'GEL')).toBe(3.2)
  })
  it("knows which days have a rate of their own", () => {
    expect(h.hasOwn('2025-10-15', 'GEL', 'EUR')).toBe(true); expect(h.hasOwn('2025-10-12', 'EUR', 'GEL')).toBe(false); expect(h.hasOwn('2025-10-13', 'EUR', 'GEL')).toBe(false)
  })
  // AppliedRatesRepository.spec.ts
  it('lists every live row, empty ones too', async () => { /* saveAuto 2025-10-02 EUR/USD, 2025-10-01 EUR/GEL, and a NULL row 2025-10-01 AMD/EUR */
    expect((await repo.listAll()).map((r) => [r.date, r.currency_a, r.currency_b, r.rate === null])).toEqual([['2025-10-01', 'AMD', 'EUR', true], ['2025-10-01', 'EUR', 'GEL', false], ['2025-10-02', 'EUR', 'USD', false]])
  })
  // centralBanks.spec.ts
  it('reads a year file', async () => {
    const urls: string[] = []; const bank = createCentralBank({ id: 'nbk', home: 'KZT' }, fakeFetch(urls, { year: '2025', kzt: { '2025-01-02': { eur: 0.0019, usd: 0.002 }, '2025-01-03': { eur: 0.00191 } } }))
    expect(await bank.fetchYear!(2025, '2026-11-14')).toEqual([
      { date: '2025-01-02', base_currency: 'KZT', provider: 'nbk', rates: { EUR: 0.0019, USD: 0.002 } }, { date: '2025-01-03', base_currency: 'KZT', provider: 'nbk', rates: { EUR: 0.00191 } }])
    expect(urls).toEqual(['https://raw.githubusercontent.com/xobotun/exchange-rates/main/v1/nbk/years/2025/currencies/kzt.json'])
  })
  it('has no year before 2019 and none for a 404', async () => { expect(await bank.fetchYear!(2018, TODAY)).toEqual([]); /* 404 → [] */ })
  // rateService.spec.ts: a fake level-10 provider with fetchYear publishing EUR→USD on 2025-03-03, 03-07 and 03-10
  it('fills many days from one year file', async () => {
    expect(await service.ensureMany(['2025-03-03', '2025-03-08', '2025-03-09'], [['EUR', 'USD']])).toBe(3)
    expect(bank.yearCalls).toEqual([2025]); expect(bank.calls).toEqual([])
    expect(await applied.find('2025-03-08', 'EUR', 'USD')).toMatchObject({ reference_date: '2025-03-07' })
  })
  it('loads the year before for a day in the first week of January', async () => {
    await service.ensureMany(['2025-01-02'], [['EUR', 'USD']]); expect([...bank.yearCalls].sort()).toEqual([2024, 2025])
  })
  it('falls back to day files when a year file fails', async () => {
    bank.failYear = true; await service.ensureMany(['2025-03-03'], [['EUR', 'USD']]); expect(bank.calls).toEqual(['2025-03-03'])
  })
  it('fetches nothing offline', async () => { /* online: () => false */ await service.ensureMany(['2025-03-03'], [['EUR', 'USD']]); expect(bank.yearCalls).toEqual([]) })
  ```
- [ ] **Step 2: Run** `npx vitest run src/money src/db/repositories/__tests__/AppliedRatesRepository.spec.ts`: FAIL.
- [ ] **Step 3: Implement** per the Interfaces block; add one sentence on `RateHistory` and `ensureMany` to CLAUDE.md's Money paragraph, and mark TASKS "Backfill history from the year files" for the manager in the report.
- [ ] **Step 4: Run** the same: PASS; the gate. `npm run test:live` is not needed (no live spec changes); say "not run".
- [ ] **Step 5: Commit** `git add src/money src/db/repositories CLAUDE.md && git commit -m "feat(rates): rates for any day and the year-file backfill"`

### Task 7: In-memory repositories

**Files:** create `src/budgets/memoryRepositories.ts`, `src/budgets/init.ts`, `src/budgets/__tests__/repositoryContract.ts`, `src/budgets/__tests__/repositories.spec.ts`; modify CLAUDE.md (Workflow "Code:" list: `src/aggregation/` (rules, amounts, totals), `src/budgets/` (periods, versions, policy, ledger, engine; in-memory repositories until step 2)).

**Interfaces**
- Consumes: `src/budgets/repository.ts` (all five interfaces), `newShortId`, `newId`, `nameBasedId`.
- Produces:
  ```ts
  export function createMemoryBudgetRepositories(now?: () => Date): BudgetRepositories
  // init.ts: step 2 swaps the SQLite implementation in here; src/db/init.ts stays untouched
  export function getBudgetRepositories(): BudgetRepositories // the in-memory ones, created on first use
  export function setBudgetRepositories(repos: BudgetRepositories | null): void // null: back to fresh in-memory ones (tests)
  // repositoryContract.ts: step 2 calls it again with a SQLite factory
  export function describeBudgetRepositories(name: string, make: (now: () => Date) => Promise<{ repos: BudgetRepositories; close?: () => Promise<void> }>): void
  ```
- Ids as the contract's comments say (short ids for budgets, periods and groups; UUIDv7 for starts and moves; `nameBasedId('budget_versions', budget_id, from)`, `('budget_period_versions', period_id, from)`, `('budget_arrangements', from)`, `('budget_overrides', budget_id, transaction_id)`). Every write stamps `updated_at_utc`; soft deletes set `deleted_at_utc`; lists return live rows in the documented order. Reads return copies (`structuredClone`), so a caller cannot change the stored rows. `replace…Versions` upserts by the name-based id (reviving a soft-deleted one), soft-deletes the rest, and throws on duplicate `from` days.

- [ ] **Step 1: Write the contract tests** in `repositoryContract.ts` (`describe(name, …)` around each) and `repositories.spec.ts` = `describeBudgetRepositories('in memory', async (now) => ({ repos: createMemoryBudgetRepositories(now) }))`. A stepping clock starts at `2026-11-14T10:00:00.000Z` and adds a second per call.
  - 'creates a budget with its first version': `create({ name: 'Food', colour: null, icon: null }, '2026-11-14', S)` → `id` 12 characters; `listVersions()` = `[{ id: nameBasedId('budget_versions', id, '2026-11-14'), budget_id: id, from: '2026-11-14', settings: S, deleted_at_utc: null }]` (toMatchObject).
  - 'lists budgets by creation then id'; 'update changes only name, colour and icon, and moves updated_at_utc'; 'findById gives null for an unknown id'.
  - 'unarchiving clears hidden; hiding an active budget throws'.
  - 'replaceVersions upserts by day and soft-deletes the rest': replace `[11-14 S, 12-01 S2]` → 2 rows; `[11-14 S]` → 1; `[11-14 S, 12-01 S3]` → the 12-01 row has its earlier id and `settings: S3`; `[11-14 S, 11-14 S2]` throws.
  - periods: create / list by name then id / rename / setArchived / listVersions / replaceVersions; 'adds and removes manual starts': `addStart('month', null, '2026-11-20')` → id matches `/^[0-9a-f]{8}-[0-9a-f]{4}-7/`; `listStarts()` by date then id; `removeStart(id)` → gone.
  - groups: create / list / update; 'replaces arrangements': ids `nameBasedId('budget_arrangements', from)`, listed by `from`.
  - moves: 'creates several in one call, lists by made_on then id'; 'update changes the note'; 'remove and restore (Undo)': `remove([id])` → absent; `restore([id])` → back, equal to before but for `updated_at_utc`.
  - overrides: `set(b, t, 'in')` → one row with id `nameBasedId('budget_overrides', b, t)`; `set(b, t, 'out')` → still one row, `force: 'out'`; `clear(b, t)` → `[]`; `set(b, t, 'in')` again → the same id.
  - 'hands out copies': changing a listed budget's `name` leaves `findById` unchanged.
  - init: `getBudgetRepositories()` twice → the same object; after `setBudgetRepositories(null)` → a new, empty one.
- [ ] **Step 2: Run** `npx vitest run src/budgets/__tests__/repositories.spec.ts`: FAIL.
- [ ] **Step 3: Implement** `memoryRepositories.ts` and `init.ts`; update CLAUDE.md's "Code:" list.
- [ ] **Step 4: Run**: PASS; the gate.
- [ ] **Step 5: Commit** `git add src/budgets CLAUDE.md && git commit -m "feat(budgets): in-memory repositories behind the step 1 interfaces"`

### Task 8: Income categories

**Files:** create `src/db/migrations/007_income_categories.ts`, `src/tags/income.ts`, tests `src/db/__tests__/incomeCategories.spec.ts`, `src/tags/__tests__/income.spec.ts`; modify `src/db/migrations/index.ts`, `src/db/types.ts` (`Tag.is_income: boolean | null`), `src/db/columnMappers.ts` (+ spec), `src/db/repositories/TagsRepository.ts` (+ spec), `src/sync/syncColumns.ts` (`syncColumns.spec.ts` must stay green), `src/components/tags/tagForm.ts` and `TagEditDialog.vue` (+ specs), `src/transactions/draft.ts` (+ `draft.spec.ts`), `src/transactions/demoData.ts`, every `Tag` literal and raw `INSERT INTO tags` the type-check or the suite points at (start with `src/tags/__tests__/fixtures.ts`; `grep -rn "retired_names" src`), CLAUDE.md (Tags paragraph; the flags sentence of "Type affinity awareness").

**Interfaces**
- Produces:
  ```ts
  // 007: ALTER TABLE tags ADD COLUMN is_income INTEGER CHECK (is_income IS NULL OR is_income IN (0, 1))
  export function booleanToNullableColumn(b: boolean | null): number | null
  export function booleanFromNullableColumn(n: number | null): boolean | null
  // Tag, TagRow, TagCreateInput, TagSaveInput, TagUpdateInput gain is_income (create/update optional, save required)
  export function isIncomeCategory(id: ShortId, byId: ReadonlyMap<ShortId, Tag>): boolean // own flag, else the nearest ancestor's; top-level null = false; unknown, non-category or a parent loop = false
  export function inheritedIncome(parentId: ShortId | null, byId: ReadonlyMap<ShortId, Tag>): { value: boolean; from: Tag | null } // what a category under parentId inherits, and from which tag (null = the default)
  ```
- The migration's comment says why the column is nullable: NULL = inherited from the parent, a top-level NULL = not income (like `colour` / `icon`), a deliberate exception to CLAUDE.md's `NOT NULL DEFAULT 0` flags; and that the schema version it bumps re-keys the sync base once, as 006's comment says. `ALTER TABLE ADD COLUMN` appends, so the `SYNC_COLUMNS.tags` descriptor `{ name: 'is_income', sqlType: 'INTEGER', nullable: true }` goes last, after `deleted_at_utc`.
- The repository writes the flag only on categories; any other kind stores NULL.
- Tag dialog, categories only: a `ToggleSwitch` "Income category". While the draft's `is_income` is null it shows `inheritedIncome(...)` in `DERIVED_CLASS` with a title naming the source ("Inherited from Earnings", or "Not inherited: a top-level category"); switching it makes it typed; a small reset `Button` (on hover or focus, `aria-label="Inherit the income flag"`) brings back null.
- Transaction dialog: in `newTagsOf` (`draft.ts`), a new category on an income draft (`d.kind === 'income'`) gets `is_income: true`, stored, not shown as derived (a call).
- `demoData.ts`: the `Demo Earnings` category is created with `is_income: true`.
- CLAUDE.md Tags paragraph, one sentence: categories carry `is_income` (NULL inherits the parent's, a top-level NULL is not income; `isIncomeCategory` in `src/tags/income.ts`): income in an income category is earnings, elsewhere a refund (budgets design §4.2). And the flags sentence of "Type affinity awareness" ("Flags are `INTEGER NOT NULL DEFAULT 0 …`") gains the exception: `tags.is_income` is nullable, NULL = inherited.

- [ ] **Step 1: Write the failing tests.**
  - incomeCategories.spec.ts: 'adds a nullable income flag that takes only 0 and 1': after `ALL_MIGRATIONS`, inserting a tag with `is_income` NULL, 0 and 1 succeeds; 2 throws a CHECK error; `PRAGMA table_info(tags)`'s last row is `{ name: 'is_income', type: 'INTEGER', notnull: 0 }`.
  - columnMappers.spec.ts: `booleanToNullableColumn(null) === null`, `(true) === 1`, `(false) === 0`; `booleanFromNullableColumn(null) === null`, `(1) === true`, `(0) === false`.
  - TagsRepository.spec.ts: 'stores a category's income flag, null by default': create → `is_income: null`; create with `true` → `true`; `save` with `false` → `false`; `update(id, { is_income: null })` → `null`; 'keeps the flag off other kinds': a merchant created with `is_income: true` → `null`.
  - income.spec.ts (`tag()` fixtures): `Earnings` (true) › `Salary` (null) › `Bonus` (null); `Earnings` › `Refunds` (false) › `Shop` (null); `Food` (null) → `isIncomeCategory('Salary')` true, `('Bonus')` true, `('Refunds')` false, `('Shop')` false, `('Food')` false, `('nope')` false; a two-tag parent loop → false; `inheritedIncome('Salary', byId)` → `{ value: true, from: <Earnings> }`; `inheritedIncome(null, byId)` → `{ value: false, from: null }`.
  - TagEditDialog.spec.ts: "shows a sub-category's inherited income flag as derived" (the switch is on, has `DERIVED_CLASS`, title "Inherited from Earnings"); "saves an own income flag and resets it to inherited"; 'shows no income switch for a merchant'.
  - draft.spec.ts: 'a category created on an income starts as an income category' (`toCreate(...).newTags[0].input.is_income === true`); 'one created on an expense does not' (`undefined`).
- [ ] **Step 2: Run** the six files: FAIL.
- [ ] **Step 3: Implement** the migration (registered in `ALL_MIGRATIONS`), mappers, type, repository, sync descriptor, helpers, dialog, draft, demo data; fix every `Tag` literal the type-check reports; add the CLAUDE.md sentence.
- [ ] **Step 4: Run** the six files and `npx vitest run src/sync`: PASS; the gate. Open the Tags page on a dev server of your own (`npm run dev -- --port <free port> --strictPort`) on a phone and a PC width, light and dark, and look at the switch; delete the `moneytracker` IndexedDB in that browser first only if you edited a migration in place (this task adds a new one, so not needed).
- [ ] **Step 5: Commit** `git add -A src CLAUDE.md && git commit -m "feat(tags): income categories (migration 007)"`

---

## Wave 2 (after wave 1 is merged into `budgets`)

### Task 9: The engine, the gauge and the suggestion

**Files:** create `src/budgets/engine.ts`, `src/budgets/gauge.ts`, `src/budgets/suggestions.ts`; tests `src/budgets/__tests__/engine.spec.ts`, `gauge.spec.ts`, `suggestions.spec.ts`.

**Interfaces**
- Consumes: Tasks 1, 2, 3, 5, 6 as their Interfaces blocks give them; `isIncomeCategory` (Task 8).
- Produces (as built, with what the pages and the final review added; the plan's first version is in git history):
  ```ts
  export interface EngineSnapshot {
    today: string; shownDate: string; historyLength: number // 12 on the pages; Infinity for Task 11
    transactions: readonly Transaction[]; tags: readonly Tag[] /* deleted included */; accounts: readonly Account[] /* not read yet */
    budgets: readonly Budget[]; budgetVersions: readonly BudgetVersion[]
    periods: readonly BudgetPeriod[]; periodVersions: readonly BudgetPeriodVersion[]; periodStarts: readonly PeriodStart[]
    arrangements: readonly ArrangementVersion[]; overrides: readonly BudgetOverride[]; moves: readonly BudgetMove[]
    rates: RateHistory; journeyDates: ReadonlyMap<ShortId, { start: string | null; end: string | null }>
  }
  export interface CountedRow extends CountedAmount { placement: Placement }
  export interface BudgetPeriodView {
    period: PeriodRange // the budget's own range, cut at its start, archive or switch: the periodStart a change scope takes
    settings: BudgetSettings; ledger: LedgerPeriod; spent: Total; booked: Total; by_end: Total
    available_missing_rates: string[] // currencies what is available lacks a rate for, through earlier periods feeding its pile (call 38); not this period's own totals, which name theirs
  }
  export interface BudgetView {
    budget: Budget
    shown: BudgetPeriodView | null // the period holding shownDate; null when the budget does not count then
    previous: BudgetPeriodView | null // "Last period" (§11)
    rows: CountedRow[] // the shown period's rows, counted or not (kept out, once, forced out), by counting date; with later_dated off, none after today
    also_counted_in: { budget_id: ShortId; total: Total }[] // this budget's amounts that another budget counted too
    kept_out_by: { group_id: ShortId; total: Total }[]
    history: BudgetPeriodView[] // closed periods before the shown one, newest first, at most historyLength
  }
  export interface RateNeed { day: string; from: string; to: string }
  export interface EngineResult {
    budgets: ReadonlyMap<ShortId, BudgetView>
    group_totals: ReadonlyMap<ShortId, Total | null> // §5: like with like only (pages plan call 6)
    rates_needed: RateNeed[] // converted amounts dated today or earlier whose day has no rate of its own
    dropped_moves: UUID[]
    missing_rates: string[] // the ledger's: currencies a move, a carry or a pile could not be converted from
    arrangements: readonly VersionInput<Arrangement>[] // the page orders as they apply (call 47)
  }
  export interface BudgetEngine {
    compute(s: EngineSnapshot): EngineResult
    preview(s: EngineSnapshot, settings: BudgetSettings, range: PeriodRange, owner: ShortId | null): RulePreview // the form's live count
    suggest(s: EngineSnapshot, settings: BudgetSettings, owner: ShortId | null, definition?: PeriodDefinition): number | null // call 35
  }
  export function createBudgetEngine(): BudgetEngine
  export function periodsOf(s: EngineSnapshot, budgetId: ShortId, from: string, to: string): PeriodRange[] // for Spread and the pages
  export function effectiveVersions(s: EngineSnapshot, budgetId: ShortId): VersionInput<BudgetSettings | null>[] // as they apply, for the store to edit
  export function countingSettings(versions: readonly VersionInput<BudgetSettings | null>[], accounted: string, happened: string): { settings: BudgetSettings; day: string } | null
  export function previewOf(s: EngineSnapshot, settings: BudgetSettings, range: PeriodRange, owner: ShortId | null): RulePreview
  export function suggestionOf(s: EngineSnapshot, settings: BudgetSettings, owner: ShortId | null, definition?: PeriodDefinition): number | null
  export function nextPeriodDayOf(s: EngineSnapshot, periodId: ShortId, budgetId: ShortId | null, end: string): string
  export function definitionsAsApplied(s: EngineSnapshot, periodId: ShortId): VersionInput<PeriodDefinition>[]
  export function namedPeriodAt(s: EngineSnapshot, periodId: ShortId, day: string): PeriodRange | null
  // gauge.ts
  export interface GaugeInput {
    period: PeriodRange; available: number; by_end: number | null
    result: number // the ledger's result, snapped within dust: its sign is the verdict
    limit_kind: 'at_most' | 'at_least'; pace: 'straight' | 'off'
  }
  export interface GaugeNumbers { days_gone: number; days_left: number | null /* null = open-ended */; pace: number | null; left_per_day: number | null; fullness: number | null }
  export type Verdict = 'within' | 'warning' | 'over' | 'none' | 'reached' | 'short'
  export function gaugeNumbers(g: GaugeInput, today: string): GaugeNumbers
  export function verdict(g: GaugeInput, today: string, thresholds: readonly number[] = [0.8, 1]): Verdict
  // suggestions.ts
  export function suggestLimit(spending: readonly number[]): number | null // oldest first; the median of the last 6, rounded to 10
  // src/aggregation/rule.ts (changed)
  export function ruleMatches(rule: RuleNode, t: Transaction, part: number, day: string, ctx: RuleContext, owner: ShortId | null = null): boolean // owner: the budget whose rule this is; reaching it again matches nothing
  ```
- **One pass:** per budget, its spans and periods from its first version up to the shown period's end (salary days: the days transactions matching the period's salary rule happened, by `happenedOn`); per transaction part, the policy day is its accounted date (override, else the day it happened); the candidates are the budgets whose settings are non-null on their own counting date; `matches` = the rule holds and `countPart` lists the part; overrides set `forced`; a forced-in transaction counts each part its flow can count. Placements feed each budget's periods; spent = counting date ≤ today, booked = later (only with `later_dated`), by_end = both. Limits are prorated (`limit × days / full_days`) when cut short and `prorate_cut_short`. `computeLedger` gets every budget's periods, the moves (`amount` as a number in its currency) and `convert` via `rates.tableFor(day)`; `counted` = `by_end.value`, or the sum of the converted amounts when it is null.
- **Memoized:** each stage caches on the identity of its inputs (rule context ← tags, budget versions; periods ← period versions, starts, salary days, today; placements ← transactions, overrides, arrangements, rule context; totals ← placements, rates; ledger ← totals, moves). `compute` with an unchanged snapshot returns the same object.
- Gauge: `days_gone` = days from the start to min(today, end), inclusive, 0 before the start; `days_left` = days from max(today, start) to the end, inclusive, 0 after it; `pace` = available × days_gone / period days when `straight`; `left_per_day` = (available − by_end) / days_left, never below 0 (call 36), for periods longer than a day with days left; `fullness` = by_end / available (null when available ≤ 0 or by_end null); open-ended periods give null days left, pace and left per day. `verdict` (as built: by the sign of the ledger's `result`, never by comparing by_end with available, which float dust can flip): with by_end null → `none`; at_most → `over` when result < 0, `warning` when fullness ≥ thresholds[0], else `within`; at_least → `none` while not closed, then `reached` (result ≥ 0) or `short`.

- [ ] **Step 1: Write the failing tests** (Task 2's fixtures, `tag()` fixtures, `createMemoryBudgetRepositories` not needed: snapshots are plain arrays).
  - engine.spec.ts: Food (category Food, 700 EUR, calendar month from 2026-10-01), today '2026-11-14', shownDate today.
    - 'counts the shown period': Nov expenses 100 + 200 + 130 EUR and one in Oct → `shown.spent.value 430`, `shown.period` Nov 1–30.
    - 'books later-dated rows for later': a row on Nov 20 of 50 → `booked.value 50, by_end.value 480`; with `later_dated: false` → `booked.value 0, by_end.value 430`.
    - 'places by groups (§5)': the groups of Task 3 → a family dinner in Lisbon is in Food's, Eating out's and Lisbon's rows with `counted: true`; Food's `also_counted_in` names `eating_out` and `lisbon`; Max's lunch is in Food's rows with reason `kept_out` and Food's `kept_out_by` = `[{ group_id: 'personal', total.value 12 }]`.
    - "lets a forced-out row reach the next group" (engine level).
    - 'gives a group total only when its budgets share a period': Household (Food and Eating out, both calendar months) with a 40 EUR restaurant row → `group_totals.get('household').value 40` (the part once, not twice); with Eating out on calendar weeks → `null`.
    - 'carries the pile from the start': leftover OWN, Oct by_end 600 → Nov `ledger.available 800`.
    - 'starts payday periods on salary days': a 25th payday period with a salary rule on category Salary and a salary that happened on 2026-10-23 → `shown.period.start '2026-10-23'`.
    - 'applies an archived budget's rule as written to a rule that names it'.
    - 'names a missing rate': a KZT row with no rate → `shown.spent.relation '≥'`, `shown.spent.missing_rates ['KZT']`, `shown.missing_rates ['KZT']`, and `rates_needed` holds `{ day: <its day>, from: 'KZT', to: 'EUR' }`; with leftover OWN and that row in October, November's `missing_rates` is `['KZT']` too. (As built, after the final review: the field is `available_missing_rates`, and the shown period's own KZT row leaves it `[]`; only October's carried pile makes November's `['KZT']`.)
    - 'lists history newest first, at most historyLength': 14 closed months, historyLength 12 → 12 entries, the first Oct 2026.
    - 'returns the same result for an unchanged snapshot': `compute(s) === compute(s)`.
    - 'memoized results equal a fresh computation after random edits': a seeded PRNG (mulberry32, seed 1) makes 60 edits (add, change or remove a transaction; a limit change through `applyChange` with a random scope; a move; an override; an arrangement version), each a new snapshot sharing the unchanged arrays; after each, `expect(engine.compute(s)).toEqual(createBudgetEngine().compute(s))`.
  - gauge.spec.ts: Nov 1–30, available 700, by_end 430, today '2026-11-14' → `days_gone 14, days_left 17`, pace ≈ 326.67, left_per_day ≈ 15.88, fullness ≈ 0.6143 (`toBeCloseTo`, 2–4 digits); verdicts at_most with by_end 559 / 560 / 700 / 701 → `within`, `warning`, `warning`, `over`; at_least open → `none`, closed with 650 of 700 → `short`, with 700 → `reached`; pace `off` → null; open-ended → null pace and left per day.
  - suggestions.spec.ts: `[612, 655, 580, 700, 640, 598]` → 630; `[500, 512, 498, 700, 640, 598, 300]` → 560; `[123]` → 120; `[]` → null.
- [ ] **Step 2: Run** `npx vitest run src/budgets/__tests__/engine.spec.ts src/budgets/__tests__/gauge.spec.ts src/budgets/__tests__/suggestions.spec.ts`: FAIL.
- [ ] **Step 3: Implement** the three modules.
- [ ] **Step 4: Run**: PASS; the gate.
- [ ] **Step 5: Commit** `git add src/budgets && git commit -m "feat(budgets): the engine, gauge numbers and the limit suggestion"`

### Task 10: The store and the demo seed

**Files:** create `src/stores/budgets.ts`, `src/budgets/demoBudgets.ts`; tests `src/stores/__tests__/budgets.spec.ts`, `src/budgets/__tests__/demoBudgets.spec.ts`; modify `src/components/DemoDataSetting.vue` (+ spec), `src/views/SettingsView.vue` (`afterSync`).

**Interfaces**
- Consumes: Task 9's engine and `periodsOf`; Task 3's scopes; Task 5's `spreadPlan` / `spreadMoves`; Task 6's `RateHistory`, `listAll`, `ensureMany`; Task 7's `getBudgetRepositories`; the transactions, tags, accounts stores.
- Produces (`useBudgetsStore`):
  ```ts
  state: { loaded: Ref<boolean>; error: Ref<string | null>; shownDate: Ref<string> /* today on every page entry; never saved */; result: ShallowRef<EngineResult | null> }
  load(): Promise<void> // the five repositories, every live transaction (TransactionsRepository.list()), applied rates (listAll), then compute
  view(id: ShortId): BudgetView | undefined
  createBudget(input: BudgetCreateInput, settings: BudgetSettings, from: string): Promise<Budget> // refuses a rule cycle (ruleCycle over every version)
  updateBudget(id: ShortId, patch: BudgetUpdateInput): Promise<void> // name, colour, icon: not versioned
  changeSettings(id: ShortId, change: (s: BudgetSettings) => BudgetSettings, scope: ChangeScope, shown: PeriodRange): Promise<void> // nextStart = shown.end + 1; refuses a rule cycle too
  archive(id: ShortId, choice: ArchiveChoice, shown: PeriodRange): Promise<void>; unarchive(id: ShortId, choice: UnarchiveChoice, shown: PeriodRange): Promise<void>
  hide(id: ShortId): Promise<void>; unhide(id: ShortId): Promise<void>
  createPeriod(name: string, definition: PeriodDefinition, from: string): Promise<BudgetPeriod>; renamePeriod(id: ShortId, name: string): Promise<void>; archivePeriod(id: ShortId, archived: boolean): Promise<void>
  changePeriod(id: ShortId, change: (d: PeriodDefinition) => PeriodDefinition, scope: ChangeScope, shown: PeriodRange): Promise<void>
  startPeriod(periodId: ShortId, budgetId: ShortId | null, date: string): Promise<PeriodStart>; removeStart(id: UUID): Promise<void>
  createGroup(input: BudgetGroupInput): Promise<BudgetGroup>; updateGroup(id: ShortId, patch: Partial<BudgetGroupInput>): Promise<void>
  arrange(change: (a: Arrangement) => Arrangement, scope: ChangeScope, shown: PeriodRange): Promise<void>
  createMoves(inputs: readonly BudgetMoveInput[]): Promise<BudgetMove[]>; updateMove(id: UUID, patch: Partial<BudgetMoveInput>): Promise<void>
  removeMoves(ids: readonly UUID[]): Promise<void>; restoreMoves(ids: readonly UUID[]): Promise<void> // Undo
  force(budgetId: ShortId, transactionId: UUID, force: 'in' | 'out' | null): Promise<void>
  spread(budgetId: ShortId, transaction: Transaction, amounts: readonly number[]): Promise<BudgetMove[]>
  ```
- Write-through: every action writes through the repository, then re-reads the lists it touched and recomputes; a failed write rethrows and leaves the state as it was. Recompute triggers: its own writes, the transactions store's `revision` (re-read transactions), the tags and accounts stores' arrays, rates written by `ensureMany` (re-read `listAll`), `shownDate`. After each compute, `rates_needed` goes to `getRateService().ensureMany` (outside any database transaction; errors logged, the bound stays), and when it wrote rows the rates are re-read. SettingsView's `afterSync` also calls `budgets.load()` when the store is loaded.
- `demoBudgets.ts`: `addDemoBudgets(repos: BudgetRepositories, tags: readonly Tag[], accounts: readonly Account[], today: string): Promise<number>` (budgets made). Over `demoData.ts`'s tags: periods "Calendar month" and "Demo payday month" (the 25th, salary rule on `Demo Salary`); budgets "Demo Food" (`Demo Food`, 700 EUR, leftover to the envelope), "Demo Eating out" (`Demo Restaurants`, 200 EUR), "Demo Caucasus trip" (journey `Demo Caucasus trip`, its journey period), "Demo work money" (`#Demo work`), "Demo income" (income, at least 3000 EUR, payday month), "Demo vacation fund" (an envelope, no period); groups Personal (once, keep out of every group below: Demo work money), Household (Demo Food, Demo Eating out), Trips (Demo Caucasus trip); one move of 120 EUR from Outside into the vacation fund. Throws `Error('Add demo transactions first.')` when `Demo Food` is missing.
- DemoDataSetting.vue: an "Add demo budgets" `Button` next to "Add demo transactions", and a `Message`: "Demo budgets live in memory until the budget tables come: a reload loses them."

- [ ] **Step 1: Write the failing tests.**
  - budgets.spec.ts (in-memory `Database` with migrations, `setBudgetRepositories(createMemoryBudgetRepositories(clock))`, a stub `RateService`): 'load computes every budget for today'; 'a transaction write recomputes' (create through the transactions store → `view('food').shown.spent.value` goes from 0 to 12.5); 'this period only writes two versions' (`listVersions()` has the two `from` days); 'archiving with drop_current leaves no shown period' (`view(id).shown === null`); 'remove and restore moves (Undo)'; 'force out and back' (the row's placement reason `forced_out`, then `rule`); 'a failed write leaves the state as it was' (a repository whose `create` rejects → the action rejects, `result` is the same object); 'asks for missing rates and recomputes when they arrive' (`ensureMany` called with the KZT day and pair; after it resolves with 1, `listAll` is read again); 'refuses a rule that reaches itself'; 'spreads a purchase' (500 EUR in a 200 EUR month with nothing spent before → two moves of 150 EUR noted `Spread: <description>`, the shown period's `ledger.available` 500); 'changes a period definition from the next period' (`listVersions()` of the period gains the next period's start); 'rearranges groups this period only' (two arrangement versions, the next period's equal to the old one); 'starts a period by hand for one budget' (`view(id).shown.period.start` is the manual day, another budget on the same period unchanged).
  - demoBudgets.spec.ts: after `addDemoTransactions(db, { now: new Date('2026-11-14T12:00:00Z') })` → `addDemoBudgets(...)` returns 6, the arrangement lists the three groups in order, one move of 120 EUR exists; without demo tags it throws 'Add demo transactions first.'.
  - DemoDataSetting.spec.ts: 'adds demo budgets' (the button calls `addDemoBudgets` and shows the count).
- [ ] **Step 2: Run** the three files: FAIL.
- [ ] **Step 3: Implement** the store, the seed, the button, the `afterSync` line.
- [ ] **Step 4: Run**: PASS; the gate.
- [ ] **Step 5: Commit** `git add src && git commit -m "feat(budgets): the budgets store and demo budgets"`

## Wave 3: pages (a second plan)

Written as `docs/plans/2026-11-14-budgets-step1-pages-plan.md` once Task 10's store API is merged, so it can name real actions and views. Its pages:
- the Budgets page `/budgets` (group blocks with bars, a date to show, Sort by fullness, the reorder mode, Add budget, the empty state, "Archived budgets (N)" and "Show hidden (N)");
- a budget's page `/budgets/:id` (dial, period navigation, history list, rows with why, also counted in / kept out by, actions, Undo for moves);
- the budget form with the rule editor, the §7 change pop-up (with "rewrite history" typed for all history), the archive and unarchive choices;
- the period dialog (every definition kind, Start a new period now / on a date, which asks "whole period or this budget");
- the Move dialog and the Spread over periods dialog;
- Settings → Budgets (device-local gauge looks and warning thresholds, through a `SettingsKey` and the layout store);
- the router entries and the navigation entry after Transactions.

## Wave 4

### Task 11: Tag edits and budget history (design §7.2)

**Files:** create `src/budgets/tagHistory.ts`, `src/components/tags/TagHistoryDialog.vue`; tests `src/budgets/__tests__/tagHistory.spec.ts`, `src/components/tags/__tests__/TagHistoryDialog.spec.ts`; modify `src/stores/budgets.ts` (+ spec), `src/components/tags/TagEditDialog.vue` (a save that changes `parent_id`; a delete of a tag with sub-tags) and `TagMergeDialog.vue` (merge) (+ their specs).

**Interfaces**
- Produces:
  ```ts
  export type TagEdit = { kind: 'merge'; source_id: ShortId; target_id: ShortId } | { kind: 'move'; id: ShortId; parent_id: ShortId | null } | { kind: 'delete'; id: ShortId }
  export interface PastChange { period: PeriodRange; currency: string; before: Total; after: Total } // as built: the budget's currency in that period
  export interface BudgetImpact { budget_id: ShortId; periods: PastChange[] } // closed periods that change, newest first
  export function editedTagId(edit: TagEdit): ShortId // as built: the tag archived when history is kept
  export function simulateTagEdit(tags: readonly Tag[], transactions: readonly Transaction[], edit: TagEdit, now: Date): { tags: Tag[]; transactions: Transaction[] }
  export function pastDifferences(before: EngineResult, after: EngineResult): BudgetImpact[]
  export function historyNote(edit: TagEdit, byId: ReadonlyMap<ShortId, Tag>, day: string): string // 'Replaced by Coffee under Leisure on 14 Nov 2026' | 'Replaced by Groceries on 14 Nov 2026' | 'Archived instead of deleted on 14 Nov 2026'
  export function withNote(description: string | null, note: string): string // after any existing text, never replacing it: 'Beans\n\n<note>' or '<note>'
  export function widenRule(rule: RuleNode, oldId: ShortId, newId: ShortId): RuleNode // each condition on oldId → { type: 'any', negated, children: [old, new] }
  // store
  tagEditImpact(edit: TagEdit): BudgetImpact[] // two fresh engine runs, historyLength Infinity
  impactOfTagEdit(edit: TagEdit): Promise<BudgetImpact[]> // as built: loads the store first, for the Tags page
  keepHistory(edit: TagEdit): Promise<void>
  ```
- Keep history: a move archives the tag and creates a copy under the new parent (its name, synonyms, look, income flag and details; its sub-tags stay under the archived tag); a merge archives the source instead of merging; deleting a parent archives it instead. The archived tag's `description` gets `withNote(...)`. For a move or merge, every budget whose rule names the old tag gets `widenRule` (old OR copy, or old OR merge target) through `changeSettings(..., 'from_this', <its current period>)`, and every named period whose salary search names it the same through `changePeriod(..., 'from_this', namedPeriodAt(id, today))` (coordinator ruling). Rewrite history: the edit as asked, after the user types "rewrite history". No impact: the edit goes ahead without asking. A rename asks nothing (not a `TagEdit`).

- [ ] **Step 1: Write the failing tests.**
  - tagHistory.spec.ts: categories Food › Coffee and Leisure; budgets Food (category Food) and Leisure (category Leisure), calendar months; a Coffee row of 5 EUR and a Groceries-under-Food row of 50 EUR on 2026-10-10, today '2026-11-14' → moving Coffee under Leisure: `[{ budget_id: 'food', periods: [{ Oct, before 55, after 50 }] }, { budget_id: 'leisure', periods: [{ Oct, before 0, after 5 }] }]`; an edit no rule reaches → `[]`; `historyNote({ kind: 'move', id: 'coffee', parent_id: 'leisure' }, byId, '2026-11-14')` → `'Replaced by Coffee under Leisure on 14 Nov 2026'`; `withNote('Beans and cups', n)` → `'Beans and cups\n\n' + n`, `withNote(null, n)` → `n`; `widenRule({ type: 'tag', id: 'coffee', negated: true }, 'coffee', 'coffee2')` → `{ type: 'any', negated: true, children: [{ type: 'tag', id: 'coffee', negated: false }, { type: 'tag', id: 'coffee2', negated: false }] }`; simulating a merge points the source's rows at the target and marks the source merged.
  - budgets.spec.ts: 'keep history on a move archives, copies, notes and widens': the old Coffee archived with the note appended to its description, a new Coffee under Leisure, the Coffee budget's version from its current period names both.
  - TagHistoryDialog.spec.ts: lists each budget's newest changed period with before → after and "and N earlier periods"; "Rewrite history" stays disabled until the field holds exactly `rewrite history`; "Keep history" emits `keep`.
  - TagEditDialog.spec.ts / TagMergeDialog.spec.ts: 'a move that changes a budget's past asks first'; 'a move that changes nothing saves at once'.
- [ ] **Step 2: Run** the files: FAIL.
- [ ] **Step 3: Implement**; the dialog follows the UI rules (Buttons, labels on `md:`, one phone width).
- [ ] **Step 4: Run**: PASS; the gate; look at the dialog on a phone and a PC width, light and dark.
- [ ] **Step 5: Commit** `git add src && git commit -m "feat(budgets): rewrite or keep history on tag edits"`

---

## Calls made (for Pavel to veto)

Calls 1–38 were in the plan as written. Those marked *(ruled during the build)* were made after it, while step 1 was built on 14 Nov: at the pre-flight check, by the coordinator after a task's report or review, or in the final whole-branch review; a marked sentence added to an older call is the part ruled then. *(Changed during the build)* says what a call replaced. *(Found during the build)* marks behaviour as built that a review noticed and nobody ruled on; "Left for Pavel's call" marks what waits for his decision. The pages' own calls are in [the pages plan](2026-11-14-budgets-step1-pages-plan.md).

1. A manual start on day D ends the running period on D − 1 and starts a new one on D; the next regular start is skipped when it comes less than half of the regular period holding D after D (the manual start stood in for it); every-N-days and week chains count on from D; and the periods next to a manual start are not treated as cut short.
   *Note, 18 Nov (UX fixes, E5):* replaced, together with calls 42 and 43: the new period runs until the period it cuts would have ended (both pieces cut short and prorated) or, when chosen, one full period, then the period's own rule; nothing is skipped, and every-N-days and week chains go back to their own anchor after the new range (UX fixes plan calls 36–40, 62; design §6.4).
2. When a named period's definition changes from day D, D always starts a period; chains count on from D, and for calendar-based definitions the stretch from D to the new definition's next start, and the old period that D cuts, are both treated as cut short, so their limits are prorated like a budget joining a running period.
3. A named period's first definition also governs every day before the period was created, so a budget with an earlier start date has periods back to that date. *(ruled during the build)* A definition changed from a later period keeps the old definition for every earlier day, those before the period was created included: when the change would replace the first definition, a copy of that definition is first written from an earlier day (the earliest budget start, or the day before the period shown).
4. A journey with a start but no end yet makes one open-ended period from its start; a journey with no start makes no period.
5. The salary that starts a payday month is found by the day the transaction happened, not by its date override.
6. While the salary window is still open and no salary has come, the running period ends today when the expected day has passed (or the day before the expected day when it has not), the next period starts the day after, and every later boundary sits on its expected day; all these ranges are marked as estimated.
7. A tag named in a budget rule also stands for the tag it was merged into, because step 1's rule trees are not rewritten by a tag merge in the database; step 2 adds rule trees to the tag-reference rewriting.
8. A budget condition that reaches itself again at runtime (a cycle that a save could not refuse, for example one brought in by sync) matches nothing, before its "not" is applied.
9. When unconvertible amounts of both signs make a bound impossible, a budget total shows no number and names the missing currencies; this changes the committed contract (`Total.value` may be null).
10. The counting policy (groups, keep-outs, once) uses the arrangement in effect on a transaction's accounted date (its date override when it has one), even for a budget that counts by the day a transaction happened.
11. A budget takes part in the counting policy for a split part when its rule holds and its kind of counting lists that part, including parts it lists without counting (earnings in a spending budget), so such parts are also kept out of the groups below.
12. A transaction forced into a budget counts each part that the budget's kind of counting can count, so a transfer forced into a spending budget counts nothing.
13. In a "count once" group, a budget with a transaction forced in takes that part for the group, and later budgets in the group get "counted once elsewhere"; a forced-in transaction still counts even when an earlier budget of the group took it.
14. "Drop the current period" is not offered while a budget is in its very first period, because it would leave no settings to unarchive; the other two archive choices remain.
15. Unarchiving replaces the versions from the chosen day on with the settings the budget had before archiving, so unarchiving right after archiving gives back exactly the versions before.
16. A pile is kept in layers by the period that added them: a period that underspends adds a layer, one that overspends eats the oldest layers first, and with an expiry of N periods a layer expires at the end of the Nth period after the one that added it.
17. When a pile passes its cap, the newest money is what is trimmed off and sent past the cap.
18. "Expires at the end of each year" clears the pile at the end of the last period that starts in a calendar year, so the first period of the new year starts with nothing.
19. A cap of "N times the limit" uses the limit of the period that is ending, prorated if it was cut short.
20. Carry-over toward a budget that cannot take it (archived by then, no period on the landing day, or no exchange rate) stays with the sender as dropped money; a move that cannot land is dropped as a whole, so neither budget changes, and the budget page lists it; a missing rate also names its currency.
21. A spread rounds each later period's share down to the currency's smallest unit and puts the remainder on the last period, and a period that is already overspent offers no room for the purchase itself.
22. The central-bank year files are fetched through a new optional `fetchYear` on rate providers; fawazahmed0 has no year files and keeps its day files.
23. Once a bank's year file is loaded, no day file is fetched for a day that the year file already covers; the previous year's file is loaded too for days in the first week of January; and the current year's file, which still grows, is fetched once per device day.
24. A read-only `AppliedRatesRepository.listAll()` is added, returning every live applied rate including the empty ones, so the budgets can convert each amount at its own day's rate.
25. The engine asks for rates only for days up to today that have no rate of their own; later days and days that already have one use the newest earlier rate.
26. The budgets store reads every live transaction with the existing `TransactionsRepository.list()`; narrowing the read to the dates budgets need waits for the three-years measurement, since the data design keeps no cache table. *(Changed during the build: it waited for step 2's cache table.)* *(Note, 15 Nov: the measurement kept the full read, 186 ms for 15,000 transactions on a desktop; TASKS.md "Performance follow-ups".)*
27. The in-memory budget repositories hand out copies of their rows and take an injectable clock, and `getBudgetRepositories()` creates them on first use; step 2 swaps the SQLite ones in at that same place.
28. The income flag is a nullable column: empty means "inherited from the parent", and a top-level category with nothing set is not income; this is a deliberate exception to the app's rule that flags are never empty, the same way colours and icons inherit.
29. The income flag is stored only on categories; merchants, places, journeys and plain tags always keep it empty.
30. A category created in the transaction dialog while entering an income is stored as an income category (not shown as a derived value), because it is created at the top level where there is nothing to inherit from; the design said "shown as a derived value" and is updated.
31. The demo data's "Demo Earnings" category is created as an income category.
32. Demo budgets live in memory until the budget tables come, so reloading the app loses them; their button sits next to "Add demo transactions" in Settings (development builds only). *(2026-11-14, step 2: demo budgets persist.)*
33. Keeping history on a tag move copies the tag's name, synonyms, look, income flag and details to the new tag, while its sub-tags stay under the archived one; rules that named the old tag get a new version from their current period that names the old tag or the copy.
34. The note on an archived tag ("Replaced by Coffee under Leisure on 14 Nov 2026") is appended to the tag's description after any text already there, so no new column is needed and nothing the user wrote is lost.
35. The limit suggestion is the median, rounded to 10 in the budget's currency, of what the rule as drafted in the form counts (before groups and forced transactions) in the last six complete, full-length periods of the budget's named period before the one holding today, from the first transaction on, the days before the budget's start included, so a new budget gets a suggestion too. Periods cut short and periods whose total lacks a rate are left out; with fewer than six such periods it is the median of those there are, and with none, or with no named period, there is no suggestion. A period that starts before the first transaction still counts as complete. *(Changed during the build, final review: the plan took the budget's own closed periods, its cut-short first one included, and gave a new budget no suggestion.)*
36. The pace line counts today as a day gone, and "left per day" counts today as a day left, so on any day both include today. *(ruled during the build)* "Left per day" is never below 0: past what is available nothing is left, and the gauge shows how far over.
37. Changing a budget's settings "from this period on" or "this period only" for a period before the budget's start is refused; moving the start date earlier is its own action in the budget form. *(ruled during the build)* A budget's start can only move earlier; a later start is refused, because it would delete the budget's history.
38. When a period's total has no number because amounts of both signs could not be converted, its pile is carried from the part that could be converted, and that period and every later one fed by its pile name the missing currencies, so the gauge shows the pile as approximate instead of silently smaller.
39. Carry-over sent to another budget lands on the day after the sending period ends, in the receiver's period that holds that day, converted at that day's rate. Landing on the last day itself would put it into a receiver's period that ends the same day, so two monthly budgets feeding each other could not both be worked out; this keeps "every amount moves forward in time" (design §8 now says so too) true. *(ruled during the build)*
40. A salary booked ahead of today, inside its window, counts as arrived, because the salary is already known. *(ruled during the build)*
41. Salary-month starts are a set of days, one per month; when windows are so wide that two months find the same salary, the two months make one period, with no gap and no overlap. *(ruled during the build)*
42. For the rule that skips a regular start after a manual start, a calendar week's cut at the month's end and the 1st of a month-week piece count as regular starts like any other, and the length compared with is that of the regular range holding the manual start, so a manual start on a regular start changes nothing. *(ruled during the build)*
    *Note, 18 Nov (UX fixes, E5):* nothing is skipped any more (call 1's note); a month-end cut of calendar weeks and the 1st of month weeks still count as regular starts, so a manual start on one changes nothing.
43. In a one-off period (a range or a journey), a manual start inside the range splits it into two periods, each at its own length, while a manual start outside the range is ignored because there is no length to give the new period. *(ruled during the build)*
    *Note, 18 Nov (UX fixes, E5):* the two pieces are now cut short and prorated against the whole range (UX fixes plan call 39); a journey with no end yet still has no length to prorate against.
    *Note, 18 Nov (UX fixes, final review):* the app no longer makes a start inside a one-off: the store refuses it, since a date range or a journey has its own dates (UX fixes plan call 36's note); a start already stored still splits it as above.
44. A period with no end, such as a journey that has not ended, is not treated as cut short when a version or a stretch edge cuts it, because it has no full length to prorate against; its full length is its own length once it has an end, and empty while it is open. *(ruled during the build)*
45. A manual start on the day a settings version starts changes nothing; a range or journey whose end comes before its start gives no period; an "every" below 1 counts as 1; and a weekend that covers all seven days moves nothing. *(ruled during the build)*
46. When an archive or a switch to another period cuts a salary-based period, the cut range keeps showing as estimated even if only its cut-off end was the estimate, because a range has one estimate flag and the cut edge does not clear it; this only affects whether the end is drawn faint. *(ruled during the build)*
47. A settings change applies from the start of its named period nearest to the day it was saved for, the later start on a tie, counting the period's regular starts, salary arrivals and manual starts but never the budget's own start, archive, unarchive or switch days. When that start comes before the budget's current stretch, the change applies from the stretch's first day; when it falls at or past the stretch's end, the change applies nowhere. A change saved for "the next period" of a payday month therefore lands on the right period whether the salary comes early or late, "this period only" restores the old settings at the right start, and archiving or switching periods never moves a change onto a period that has run. Only a budget's start, archive, unarchive or a switch to another named period cut a period short. An archive, an unarchive, a switch, a page order and a period definition dated on a regular expected start of its named period follow that period's actual start the same way (never before the first version or the budget's own start), while one dated on any other day stays on its day. While the next period's start still waits for a salary, "the next period" is saved as its expected payday, and the store writes a version back on that payday until the salary has come. Known until step 2: "keep the current period but stop counting" and unarchiving "from today" also follow the salary when their day falls on an expected payday, and "count this period and stop at the next" on a budget created after an expected payday whose salary is still awaited is refused with the wrong message (fixed in step 2's wave 0: only a version saved from a choice that names a period's start follows the salary, and the refusal names both days; step 2 plan calls 31–34). *(Changed during the build, three times: the plan applied a change from the start of the budget's period holding its day, which misfiled changes when a salary came late; the coordinator ruled the nearest period start, then the named period's own starts; the final review extended the rule to archives, unarchives, switches, page orders and period definitions.)*
    *Note, 18 Nov (UX fixes, E5):* on a day that a range started by hand holds, a manual start before the day no longer counts as the nearest start when the day is a period start of its own (a regular start, an expected payday while the salary is awaited, a salary's own day): the first start after it is taken instead, for settings changes and for everything that follows a period's start (UX fixes plan call 61), so a restart never pulls a change saved for the next period back onto itself. A day that only an earlier restart made a start (the day after a full period), and that is no longer a start, takes the first start after the restart that made it. Any other day keeps this call's rule, the restarts' starts counted: the nearest start for a settings change and for what follows a regular expected start, its own day for the rest (design §6.4).
48. When a budget's currency changes between periods, its pile converts at the rate of the first day of the next period, the same day a carry from another budget lands. Without a rate it carries nothing it cannot convert: that amount counts as kept in the period that ends, the next period starts without it, and the missing currency is named. *(ruled during the build)*
49. In a "once" group, a budget with a transaction forced into it counts that transaction even after an earlier budget of the group took the part, and the earlier budget keeps the part too. *(ruled during the build)*
50. A total over several currencies that all lack a rate, all on one side of zero, shows as a bound ("≥ 0 €") naming the currencies, like the day headers do. *(ruled during the build)*
51. Saving a budget is refused only when its rule reaches that budget itself through other budgets' rules; a loop among other budgets that does not come back to it is not refused, and at runtime such a loop (one only sync can make) matches nothing. *(ruled during the build)*
52. A move into an "at least" budget lowers its target for that period, and a move out raises it, the same way money moved into an "at most" budget raises what it may spend. *(ruled during the build)*
53. Nothing lands in an archived budget from its archive day on, that day included: a move or a carry toward it is judged by the day it would land. Carry-over that a budget sends to itself arrives in its next period as "carried in", like carry-over from another budget. *(ruled during the build)*
54. An overspend kept in a budget's own pile expires the way a leftover does (after N periods, or at the end of the year), so an expiry also forgives an overspend that was carried. *(ruled during the build)* Left for Pavel's call.
55. An amount within a billionth of zero counts as zero before any decision on its sign, so floating-point dust is never sent, dropped, kept as a layer of the pile or judged over the limit. *(ruled during the build)*
56. A settings change that reaches later versions leaves an archived stretch archived, so no change brings a budget back after its archive. *(ruled during the build)*
57. Every change to a budget's settings history works on the versions as they apply (each moved to the period start it applies from, those applying nowhere left out) and writes them back, so the stored days become the days the changes apply from and a later edit acts on the periods the user sees. *(ruled during the build)*
58. A tag in a budget rule stands for that tag and every tag of its kind under it, deleted ones included, because a deleted tag keeps its parent: deleting a tag that has no sub-tags therefore changes no budget's past and goes ahead without asking, while deleting one with sub-tags lifts them out and asks first. The Tags page's own tree and the Transactions filter still use live tags only. *(ruled during the build)*
59. Looking a tag up by name prefers an active tag to an archived one with the same main name, so a lookup finds the copy that "keep history" makes; an archived tag whose main name matches still beats an active tag that has the name only as a synonym. *(ruled during the build)* The second half is left for Pavel's call.
60. Keeping history on a tag move or merge also widens every named period's salary search that names the old tag, from the period holding today, so salaries tagged with the copy still start payday months. *(ruled during the build)*
61. When the budgets cannot be read, a tag edit that needs the history check is not saved and the dialog says it could not save, rather than letting the edit change budgets' past unchecked. *(ruled during the build)*
62. Keeping history on a tag move that also edits other fields first saves those edits on the tag where it is, so the archived tag and its copy both carry them; the copy gets no description. *(ruled during the build)*
63. Keeping history widens a budget's rule from its period holding today, or from its first period when it starts later. A budget archived by then is not widened, so unarchiving it gives back a rule that names only the archived tag. A budget with no period has no closed periods, so a tag edit never lists it among the changes, and its rule is widened from today. *(ruled during the build)*
64. A condition naming another budget uses that budget's rule as the engine applies it on the day; a budget condition inside a salary search uses the version saved for the day instead, so that periods, salary days and rules do not depend on each other in a circle. *(ruled during the build)*
65. Salary days are matched with the salary search of the period definition saved for the transaction's own day. *(ruled during the build)*
66. When a budget's counting-date option differs between a transaction's two days, the settings in effect on its accounted day decide and it counts on its accounted day; it drops out only when the day those settings send it to has no settings (before the budget's start, or archived). *(Changed during the build: the engine first left such a transaction out; the final review ruled that the accounted day decides.)*
67. Each budget's periods are worked out up to the latest of the date shown, the shown periods' ends and the days of every move, plus one day, so a spread from a later period and the carry-over of the shown period find where they land. *(ruled during the build)*
68. With "later-dated transactions" off, a budget's page does not list the rows dated after today either, because its gauge shows only up to today. *(ruled during the build)*
69. A period passes the currencies it lacks a rate for on to its own next period when either carry rule keeps money in its pile, and to a receiving budget when either rule, or what passes a cap, sends money there, whatever the sign of its result. *(ruled during the build)*
70. A gauge gives no verdict when the amount by the end has no number, and an open-ended period has no "days left". *(ruled during the build)*
71. A move or a spread names each period by a day inside it: a period with an end by its middle day (its start plus half its length, rounded down), so the move stays in that period when an early or late salary moves a payday month's estimated edges; an open-ended period by the day the move is made, or by its first day when it starts later, so the move never counts at dates before it was made. The spread's own share names the purchase's counting date, and an edited move keeps the day it has for a period with an end until another period is picked for that side. *(Changed during the build: the store first named a spread's later periods by their first day, and the Move dialog a side by the date it opened on.)*
72. Replacing a budget's, a named period's or the page order's list of versions writes only the rows whose value or deleted state changes; an unchanged row keeps its timestamps. *(ruled during the build)*
73. A budget with no period has one period, so a change of what it counts (its rule, what it counts, its accounts, its counting options, its place in a group) applies from the day the change is made, and the save pop-up offers "From today on" for it; its one limit, with the limit's kind, its currency, prorating, pace and carry-over, is always that of its latest version, and "all history" still rewrites everything. Known until step 2: after such a change its page and form still show the rule, flow and options it started with, although it counts by the new ones (fixed in step 2's wave 0: they show the settings of the date shown; step 2 plan call 30). *(ruled during the build)* Left for Pavel's call.
    *Note, 13 Dec 2026:* decided, Pavel 2026-12-13: "Yup, that's the intuitive and expected behaviour. At least, to me." The call stands as built (MTKR-115).
74. A refund into one of a "transfers into accounts" budget's accounts counts nothing (it is income into the account, counted only with the interest switch, and then as interest), although the spending from that account that it reverses counted against the budget. *(found during the build)* Left for Pavel's call.
    *Note, 14 Dec 2026:* decided, Pavel 2026-12-14, option B: "Yup, looks like making the expenses in the budget smaller is the right thing to do. Maybe we should also be able to split them? If that's hard to do, then not." A refund into those accounts now adds what it returns, in the period it arrives; only earnings there are interest (GAUGE-03.7, 03.8, MTKR-123). "Split them" is MTKR-305.
75. Merging a category into another keeps the target's own income flag, as it keeps its colour and icon, so the incomes of a merged income category can land in a category that is not one. *(found during the build)* Left for Pavel's call.
76. Deleting a parent category lifts its children to its own parent (to the top level when it has none), and a child that inherits the income flag then inherits it from there: under "Earnings" (an income category) with no flag of its own, "Salary" stops being an income category when "Earnings" is deleted and it lands at the top level. *(found during the build)* Left for Pavel's call.
77. A journey period follows the journey's dates as the Tags page has them (typed, or derived from its transactions), and the budgets are worked out again when those dates change, after a transaction is written too. *(ruled during the build)*
