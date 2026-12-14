# Budgets phase 1, step 2: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put the budget data into six synced SQLite tables behind the step 1 repository interfaces: cumulative histories, the `budget_counts` audit table, cached tag subtrees, rule references that tag merges and account deletes respect, and sync. Budgets then persist and travel between devices.

**Architecture:** Migration `008_budgets` adds `budgets`, `budget_periods`, `budget_groups`, `budget_moves`, `budget_overrides` and `budget_counts`. A pure codec (`src/budgets/history.ts`) turns the expanded version lists that the engine and store already use into cumulative history entries and back, and builds the page order from the budgets' and groups' histories. SQLite repositories (`src/db/repositories/budgets/`) implement the step 1 interfaces with that codec and replace the in-memory ones. The budgets store stays the in-memory layer of data design §4. It loads at startup when any budget exists, keeps the expanded state and writes through. It also keeps `budget_counts` equal to what the engine places: each transaction write stores its own row, and every recompute checks the rest.

**Tech stack:** Vue 3 + TypeScript, Pinia, Vitest, wa-sqlite (tests use the in-memory `Database`), PrimeVue.

**Spec:** the data design, binding: `docs/plans/2026-11-14-budgets-data-design.md`. It is on `main` (commits 6698180, 64a829e) until the docs pass merges main into `budgets`, so read it with `git show main:docs/plans/2026-11-14-budgets-data-design.md`. Also: budgets design §12–§13 (the data design replaces its table list) and Pavel's words in [decisions](2026-11-10-budgets-decisions.md). Then step 1 as built: the contract `src/budgets/types.ts` and `src/budgets/repository.ts`, the contract tests `src/budgets/__tests__/repositoryContract.ts`, `src/budgets/engine.ts` and `src/stores/budgets.ts`. Last, the final fix wave's report, `.superpowers/sdd/2026-11-14-budgets-step1-pages-plan/final-fix-report.md`, for `ArrangementVersion.period_id`, row stamping (L6) and the payday-following days (L2). Read the data design and your task's files before you start. This plan does not repeat them.

## How this plan runs

- **Base.** `budgets` with step 1's final fix wave merged (8eba9ef, the merge of `budgets-final-fixes`, head bb6559d). Each task branches from `budgets` when its wave starts. Wave 0 fixes the two Important findings of the final re-review (`.superpowers/sdd/2026-11-14-budgets-step1-pages-plan/final-rereview.md`, New Breakage 1 and 2, plus its Minor 3). The coordinator's rulings on them are binding.
- **Worktrees.** One per task, merged into `budgets` by the manager after review. Never push, never touch `main`, never merge `main` (a docs pass does that).
  ```bash
  cd /Users/pavel.maminov/work/playground/moneytracker
  git worktree add .claude/worktrees/budgets2-<slug> -b budgets2-<slug> budgets
  ln -s ../../../node_modules .claude/worktrees/budgets2-<slug>/node_modules
  ```
  Slugs: `noperiod`, `follows`, `schema`, `history`, `fields`, `subtrees`, `sqlite`, `references`, `switch`, `counts`, `sync`, `measure`.
- **Waves.**
  - Wave 0: Task 0a, then Task 0b. Both edit `engine.ts` and `engine.spec.ts`, so they do not run side by side. Task 0a touches the engine only and needs no table.
  - Wave 1: Tasks 1–4 run in parallel, once wave 0 is merged.
  - Wave 2: Tasks 5 and 6 run in parallel, once wave 1 is merged.
  - Wave 3: Task 7.
  - Wave 4: Task 8.
  - Wave 5: Tasks 9 and 10 run in parallel.

  Tasks in one wave touch disjoint files (see the file map), except CLAUDE.md in wave 2: Tasks 5 and 6 edit different bullets of it, merged one after the other. Tasks 3, 7 and 8 all edit `src/stores/budgets.ts`, so they run in different waves.
- **The gate** runs before a merge, in the task's worktree: `npm run lint && npm run type-check -- --force && npm run test:unit -- --run && npm run build`. The manager runs it again on `budgets` after each merge. `--force` is needed because the symlinked `node_modules` shares one `tsbuildinfo` (step 1 ruling R8).
- **UI checks** (Task 3's dialog, Task 10's measurement) need a worktree with a real `npm ci`: Vite cannot serve the wa-sqlite wasm through the symlink (step 1 ruling).
- **Reports:** each task reports the checks it ran with their results ("not run" when one could not run) and any contract change it made. Only the manager edits TASKS.md, when merging. The one exception is Task 10's performance numbers.
- **Commits** end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Fixtures.**
  - From `src/budgets/__tests__/fixtures.ts`: `settings(over)` (spending, everything, 700 EUR, period `'month'`), `EUR(n)`, `tagRule`, `budgetRule`, `CALENDAR_MONTH`, `CALENDAR_WEEK`, `payday`, `group(id, inside, below, budgetIds)`, `DROP`.
  - `tag()` from `src/tags/__tests__/fixtures.ts`.
  - `newMigratedDb()` from `src/sync/__tests__/helpers.ts`.
  - Spec files are type-checked. Bare ids in the snippets below are shorthand for `asShortId` / `asUuid`.

## Global constraints

- **One migration,** `008_budgets`, appended to `ALL_MIGRATIONS` (the single list). Its `up` starts with `CREATE`. Earlier migrations stay as they are.
- **Columns:** affinity types only (TEXT, INTEGER, REAL). JSON columns are `TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(col))`; a nullable JSON column's CHECK passes on NULL. All six tables carry the three sync columns. Foreign keys are `ON DELETE RESTRICT`.
- **Ids:**
  - budgets, periods and groups: short ids (`newShortId`)
  - moves: UUIDv7 (`newId`)
  - overrides: `nameBasedId('budget_overrides', budget_id, transaction_id)`
  - `budget_counts.id`: the transaction's id
- **Histories (data design §2):**
  - The first entry is complete.
  - A later entry holds only the fields that changed; a changed field is stored whole, and a field turned off is stored as `null`.
  - Entries are ordered by `from`, no two on one day.
- **A write that changes nothing writes nothing.** An unchanged row keeps its `updated_at_utc`, which is part of the sync hash: a re-stamp would beat another device's real edit (step 1 L6).
- **`budget_counts`:**
  - never shown in the app
  - never soft-deleted: a transaction that counts nowhere keeps its row with empty lists
  - timestamps left out of the merge comparison and the hash
- **`ROWS_PER_CSV_FILE` never changes.**
- **Database transactions** stay short and never await the network or a lazy `import()`. Inside one, only `tx` is used.
- **Stores are write-through:** a failed write leaves the state as it was.
- **Unknown ids:**
  - These throw: `update`, `rename`, `setArchived`, `setHidden`, `replaceVersions`, `groups.update`, `moves.update`, `addStart`.
  - These do nothing: `moves.remove`, `moves.restore`, `overrides.clear`, `removeStart`.
- **CLAUDE.md working rules apply:**
  - Tests must catch the bug: undo the code, see the assertion fail, restore it.
  - Knowledge files hold only checked facts.
  - Update every copy: CLAUDE.md, `docs/` and `src/` comments, in the same commit.

## Review focus

1. A sync download of a remote written before migration 008 (no budget CSV files) imports and migrates instead of failing. Test: Task 1, "downloads a remote written before migration 008".
2. An edit that changes nothing leaves the budget row as it was: no write, same `updated_at_utc`. Test: Task 5, "a replaceVersions that changes nothing writes nothing".
3. An archived stretch survives storage: unarchiving after a reload still brings back the last settings. Tests: Task 2, "stores an archived stretch as counting false…", and Task 5's contract test "what was written reads back the same from new repositories".
4. A budget change that writes no transaction (here, a rule edit) rewrites exactly the counts it changes. Test: Task 8, "a rule change rewrites the counts it changes and no others".
5. A tag merge that reaches a device by sync redirects the tag inside budget rules, without stamping the row. Test: Task 6, "repairTags redirects a merged tag inside a budget rule without a stamp".

## File map

| File | Task | Responsibility |
|---|---|---|
| `src/budgets/engine.ts` (`viewsOf`) | 0a | A stretch with no named period shows the settings of the shown date |
| `src/budgets/types.ts`, `repository.ts`, `memoryRepositories.ts`, `engine.ts` (`spanDayOf`), `periods.ts` (`placedVersions`), `src/budgets/__tests__/fixtures.ts` | 0b | The `follows` marker: only versions saved as a period's start follow it |
| `src/db/migrations/008_budgets.ts`, `index.ts` | 1 | The six tables |
| `src/db/types.ts`, `src/budgets/types.ts` | 1 | Row types in the db layer; the budgets module re-exports them |
| `src/sync/syncTables.ts`, `syncColumns.ts`, `mergeEngine.ts`, `csvCodec.ts`, `GitHubCsvBackend.ts` | 1 | Sync registration, `budget_counts` merge rules, older remotes |
| `src/budgets/history.ts` | 2 | Cumulative history codec; page order from histories |
| `src/budgets/versions.ts`, `src/components/budgets/ChangeScopeDialog.vue`, `BudgetEditDialog.vue`, `budgetForm.ts` | 3 | Field-level saves and the scope pop-up's note |
| `src/tags/subtrees.ts`, `tree.ts`, `src/transactions/filter.ts`, `src/aggregation/rule.ts`, `src/stores/tags.ts` | 4 | The tag subtree cache |
| `src/budgets/repository.ts`, `src/budgets/types.ts` (a comment), `src/db/columnMappers.ts`, `src/db/repositories/budgets/*` | 5 | SQLite repositories and contract changes |
| `src/aggregation/ruleReferences.ts`, `src/db/tagReferences.ts`, `src/db/budgetReferences.ts`, `AccountsRepository.ts`, `src/db/errors.ts` | 6 | Tag ids in rule trees; accounts named by rules |
| `src/budgets/init.ts`, `memoryRepositories.ts` (deleted), `TagsRepository.ts`, `DemoDataSetting.vue` (its in-memory warning), the test files using the memory repos | 7 | SQLite in the app; archive and "keep history" atomic |
| `src/budgets/counts.ts`, `engine.ts`, `TransactionsRepository.ts`, `src/main.ts`, `SettingsView.vue`, `DemoDataSetting.vue` | 8 | `budget_counts` |
| `src/stores/budgets.ts` | 0b, 3, 7, 8 | One task per wave |
| `src/sync/__tests__/budgets.spec.ts`, `devices.ts` | 9 | Sync scenarios |
| `src/transactions/demoData.ts`, `src/budgets/demoBudgets.ts`, docs, TASKS.md | 10 | Three-years measurement; docs sweep |

---

## Wave 0: step 1's last two bugs

### Task 0a: A budget with no period shows the settings of the shown date

Final re-review, New Breakage 1:
- `engine.ts:766` takes a period's settings from its start, and `engine.ts:571` merges in only the latest limit fields.
- So after a change "From today on", a budget with no period still shows its first version's rule, flow and options. Both readers show them: the page summary (`BudgetView.vue:133-153`) and the form (`BudgetEditDialog.vue:162`, through `budgetForm.ts:140` `settingsShown`).

The ruling: for an open-ended budget, the engine exposes the settings in effect on the shown date. Rule, flow and options go by the day; the one limit is the latest. Both readers use them. Only the engine changes: both readers read `view.shown.settings` already, and the tests pin them.

**Files:**
- Modify `src/budgets/engine.ts`.
- Tests: `src/budgets/__tests__/engine.spec.ts`, `src/views/__tests__/BudgetView.spec.ts`, `src/components/budgets/__tests__/BudgetEditDialog.spec.ts`.

**Interfaces:**
- Produces: `BudgetPeriodView.settings` keeps its type; its comment says the following.
  - For the shown view of a stretch with no named period, it is the settings in effect on the shown date: what is counted goes by that day.
  - For a budget with no period, the limit, limit kind, currency, prorating, pace and carry-over are the latest version's, as `oneLimitWithoutPeriod` gives them.
  - Every other period keeps the settings in effect on its start.
- `viewsOf` gains the effective versions as a parameter; the memoized stage passes `eff`.

- [ ] **Step 1: Write the failing tests.**
  - engine.spec "a budget with no period shows the settings in effect on the shown date, with its one limit":
    - Fund: `period_id: null`, from `2026-01-01` with `rule: tagRule('food')`, `limit: EUR(100)`; a version from `2026-11-14` with `rule: tagRule('furniture')`, `limit: EUR(150)`
    - with `shownDate: '2026-11-14'`, `view.shown.settings` has `rule` `tagRule('furniture')` and `limit` `EUR(150)`
    - with `shownDate: '2026-11-01'`, it has `tagRule('food')` and `EUR(150)`
  - BudgetView.spec "a budget with no period shows its rule as changed from today" (harness):
    - Work money is set to no period (`all_history`)
    - then its rule goes to Restaurants with `changeSettings(…, 'from_this', shown)` (labelled "From today on")
    - `[data-rule]` reads Restaurants. Today it reads `#work`, the reviewer's probe.
  - BudgetEditDialog.spec "the form of a budget with no period opens on the rule changed from today": the same setup; Edit opens with the rule Restaurants, not `#work`.
- [ ] **Step 2: Run the tests; they fail.** Command: `npx vitest run src/budgets/__tests__/engine.spec.ts src/views/__tests__/BudgetView.spec.ts src/components/budgets/__tests__/BudgetEditDialog.spec.ts`
- [ ] **Step 3: Implement it in `viewsOf`.**
- [ ] **Step 4: Run the tests, then the gate.** Both pass.
- [ ] **Step 5: Commit.** `git add src && git commit -m "fix(budgets): a budget with no period shows the settings of the date shown"`

### Task 0b: Only versions saved as a period's start follow it

Final re-review, New Breakage 2 and Minor 3:
- `spanDayOf` (`engine.ts:480`) moves any archive, unarchive or switch dated on an expected payday. So "stop today" (`versions.ts:168` writes tomorrow) and "unarchive today" (`:193`) follow the salary on a payday: corners 1a–1d.
- On a budget made after the expected payday while the salary is awaited, "from the next period" and "this period only" are refused with the raw "No version in effect on 2026-11-25". "Stop at the next" gets the wrong message.

The ruling: a version saved from a period-relative choice carries a marker saying it follows its period's start, as `ArrangementVersion.period_id` does for page orders. Only marked versions move; unmarked ones stay literal. The marker goes into the cumulative history entries (Task 2). The refusals get user-facing words.

**Files:**
- Modify:
  - `src/budgets/types.ts`, `repository.ts`, `memoryRepositories.ts`
  - `src/budgets/engine.ts`, its header comment (lines 64-70) and `spanDayOf`'s doc included: only a marked version follows its period's start. The `budgets-docs` branch rewords the same header lines; on a merge conflict, this task's wording wins.
  - `src/budgets/periods.ts`
  - `src/stores/budgets.ts`
  - `src/budgets/__tests__/fixtures.ts`: `version` and `periodVersion` take `follows`, default false
- Tests: `repositoryContract.ts`, `engine.spec.ts`, `periods.spec.ts`, `src/stores/__tests__/budgets.spec.ts`.
- The existing L2 tests that save period-relative versions (engine.spec "a span change saved for an estimated payday", periods.spec "a definition change dated on an expected payday", the store spec "choices counted from an estimated payday follow the salary") mark those versions `follows: true`. Their expected values stay.

**Interfaces:**
```ts
// repository.ts
/**
 * A version as written. `follows`: its day was saved as the start of its period (from this or the
 * next period on, this period only, drop this period, stop at the next, unarchive from a period's
 * start), so it follows that period's actual start while the start moves (final review L2). Left
 * out = false: the day stays (stop today, unarchive today, a start date, L3's copy).
 */
export interface FollowingVersion<T> extends VersionInput<T> { follows?: boolean }
// BudgetsRepository.replaceVersions(budgetId, versions: readonly FollowingVersion<BudgetSettings | null>[])
// BudgetPeriodsRepository.replaceVersions(periodId, versions: readonly FollowingVersion<PeriodDefinition>[])
// types.ts
BudgetVersion.follows: boolean
BudgetPeriodVersion.follows: boolean
```

**Rules:**
1. **The days a choice names:**

   | Choice | Days named |
   |---|---|
   | `from_this` | the shown start |
   | `from_next` | the next day (`nextDay`) |
   | `this_only` | both |
   | `all_history` | none new |
   | archive `drop_current` | the shown start |
   | archive `stop_next` | the next day |
   | archive `stop_today` | none |
   | unarchive `current_start` | the shown start |
   | unarchive `next_start` | the next day |
   | unarchive `today` | none |
   | `setStart` | none |
   | L3's copy in `changePeriod` | none |

   `changePeriod`'s scopes name days as settings choices do.
2. **The written list.** A store helper, `marked(next, namedDays, storedMarkers)`, makes each version `follows: true` when the stored version for its day was marked, or else when the choice named its day, as `arrange` does with `saved` and `named`. `effectiveVersions` and `definitionsAsApplied` (for writing) keep each version's `follows`, so a list written back keeps its markers. In the memory repository, a changed `follows` alone is a change (L6).
3. **The engine.**
   - `spanDayOf` moves a version only when it is marked.
   - `periods.ts` `placedVersions`: a definition version follows (`isExpectedStartIn`, `followedIn`) only when it is marked.
   - Settings changes inside a stretch keep landing by call 47. Every one comes from a period-relative choice.
4. **Refusals.** When the next day a choice names is on or before the budget's first version's day, the store throws before any write (`d` = `formatShortDate(day, today)`):
   - `from_next` and `this_only`: `The next period starts with the salary expected on ${d(next)}, before this budget's start on ${d(start)}. Save it from this period on instead.` *(Final fix wave: "on or before", since the two days can be the same.)*
   - `stop_next`: the same, ending `Stop it today instead.`

The setup is the reviewer's store probes (`/private/tmp/claude-501/-Users-pavel-maminov-work-playground-moneytracker/5de26a40-d652-4b95-b6dc-297789e37dc0/scratchpad/rereview-probes/rr_storeProbes.block.ts`):
- Payday, `payday(tagRule(salary))` from 2020-01-01
- Payday food: 700 EUR on Payday, from `2026-10-01`
- a salary on 23 Oct

- [ ] **Step 1: Write the failing tests.**
  - Contract "replaceVersions keeps follows as written, false when left out; a changed follows alone is a change", for budgets and for periods: `listVersions().map((v) => v.follows)` is `[false, true]`; flipping one marker stamps only that version.
  - periods.spec "an unmarked definition version stays on its day": the existing early-salary case with the version unmarked → a range ends on 24 Nov and the next starts on 25 Nov.
  - Store spec, porting corners 1a–1d:
    - "stop today keeps its day after an early salary" (1a): salary on 23 Nov; today 24 Nov; spend 30 on 23 Nov and 20 on 24 Nov; `archive(…, 'stop_today', shown)` → `view.shown.period` is `2026-11-23`–`2026-11-24`, `cut_short: true`, `spent.value` 50.
    - "stop today keeps its day when the salary comes late" (1b): today 24 Nov; spend 20; stop today; spend 40 on 25 Nov and 10 on 26 Nov; salary on 27 Nov; today 28 Nov → `previous.period` is `2026-10-23`–`2026-11-24`, `cut_short: true`, `spent.value` 20.
    - "unarchive today counts from today while the salary is awaited" (1c): on 14 Nov stop today; today 25 Nov; spend 15 on 25 Nov; unarchive `today` → `shown.period.start` is `'2026-11-25'` and `spent.value` 15. The same on 26 Nov.
    - "unarchive today after an early salary counts from today" (1d): on 14 Nov stop today; salary on 23 Nov; spend 30 on 23 Nov; today 25 Nov; unarchive `today` → `shown.period.start` is `'2026-11-25'` and `spent.value` 0.
  - Store spec, two more:
    - "a stored marker survives a later edit": on 24 Nov while the salary is awaited, `stop_next` (stored on 25 Nov, `follows: true`); then a `from_this` change of the limit → the 25 Nov version still has `follows: true`.
    - "the next period before a new budget's start is refused in words" (Minor 3): today 26 Nov, the salary awaited, Late made on Payday from 26 Nov.
      - `changeSettings(late, …, 'from_next', shown)` rejects with `'The next period starts with the salary expected on 25 Nov, before this budget's start on 26 Nov. Save it from this period on instead.'`; `'this_only'` likewise.
      - `archive(late, 'stop_next', shown)` rejects with `'The next period starts with the salary expected on 25 Nov, before this budget's start on 26 Nov. Stop it today instead.'` *(Final fix wave: both say "on or before" now.)*
      - Nothing is written.
- [ ] **Step 2: Run the tests; they fail.** Command: `npx vitest run src/budgets/__tests__ src/stores/__tests__/budgets.spec.ts`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests, then the gate.** Both pass.
- [ ] **Step 5: Commit.** `git add src && git commit -m "fix(budgets): only versions saved as a period's start follow it; stop and unarchive today keep their day"`

---

## Wave 1

### Task 1: Schema and sync registration

**Files:**
- Create `src/db/migrations/008_budgets.ts` and the test `src/db/__tests__/budgetsSchema.spec.ts`.
- Modify:
  - `src/db/migrations/index.ts` and `src/db/types.ts`
  - `src/budgets/types.ts`: delete the moved types and re-export them (`export type { Budget, BudgetPeriod, BudgetGroup, BudgetMove, BudgetOverride } from '@/db/types'`), so no import elsewhere changes; update its header comment.
  - `src/sync/syncTables.ts`, `syncColumns.ts`, `mergeEngine.ts`, `csvCodec.ts` and `GitHubCsvBackend.ts`
  - CLAUDE.md, the "Sync tables" bullet
- Tests: `syncTables.spec.ts`, `hashDatabase.spec.ts`, `mergeTable.spec.ts`, `csvCodec.spec.ts` and `GitHubCsvBackend.spec.ts` (all under `src/sync/__tests__/`). `syncColumns.spec.ts` covers the descriptors on its own.

**Interfaces:**
- Produces, in `src/db/types.ts`:
  - `Budget`, `BudgetPeriod`, `BudgetGroup`, `BudgetMove` and `BudgetOverride`, moved unchanged from `src/budgets/types.ts`
  - the new types:
    ```ts
    export type NotCountedWhy = 'left_out' | 'kept_out' | 'once'
    export interface BudgetCountValues {
      counted: ShortId[] // budgets that counted a part of the transaction, by id
      not_counted: { budget_id: ShortId; why: NotCountedWhy }[] // matched or forced, counted no part, by budget_id
    }
    export interface BudgetCounts extends BudgetCountValues {
      id: UUID // the transaction's id
      created_at_utc: Date
      updated_at_utc: Date
      deleted_at_utc: Date | null // never set
    }
    ```
- Produces, in `syncColumns.ts`: `RECOMPUTED_TABLES: ReadonlySet<string>` = `new Set(['budget_counts'])`. These are tables each device recomputes: a conflict there is settled and not reported.

**Schema** (column order = `SYNC_COLUMNS` order; each table ends with `created_at_utc TEXT NOT NULL, updated_at_utc TEXT NOT NULL, deleted_at_utc TEXT`):

| Table | Columns |
|---|---|
| `budget_periods` | `id TEXT PRIMARY KEY` (short id), `name TEXT NOT NULL`, `history` (JSON, definition entries), `starts` (JSON, the whole period's manual starts, `'YYYY-MM-DD'`), `archived_at_utc TEXT` |
| `budget_groups` | `id`, `name TEXT NOT NULL`, `icon TEXT NOT NULL CHECK (json_valid(icon))`, `colour TEXT NOT NULL`, `history` (JSON: place, inside, below, ended) |
| `budgets` | `id`, `name TEXT NOT NULL`, `colour TEXT` (NULL = derived), `icon TEXT CHECK (icon IS NULL OR json_valid(icon))`, `history` (JSON), `starts` (JSON, this budget's own manual starts, `{period_id, date}`), `archived_at_utc TEXT`, `hidden_at_utc TEXT` |
| `budget_moves` | `id` (UUIDv7), `made_on TEXT NOT NULL`, `budget_id__from TEXT REFERENCES budgets(id)`, `budget_id__to TEXT REFERENCES budgets(id)`, `period_date__from TEXT`, `period_date__to TEXT`, `amount_value INTEGER NOT NULL`, `amount_scale INTEGER NOT NULL`, `amount_currency TEXT NOT NULL`, `note TEXT`, `spread_of TEXT REFERENCES transactions(id)`; `CHECK ((budget_id__from IS NULL) = (period_date__from IS NULL))`, the same for `__to`, `CHECK (budget_id__from IS NOT NULL OR budget_id__to IS NOT NULL)` |
| `budget_overrides` | `id`, `budget_id TEXT NOT NULL REFERENCES budgets(id)`, `transaction_id TEXT NOT NULL REFERENCES transactions(id)`, `force TEXT NOT NULL CHECK (force IN ('in', 'out'))` |
| `budget_counts` | `id TEXT PRIMARY KEY REFERENCES transactions(id)`, `counted` (JSON), `not_counted` (JSON) |

*Note, 18 Nov (UX fixes, E5):* the `starts` items above gained an optional `runs`: a whole period's start is a day or `{date, runs: "one_period"}`, a budget's `{period_id, date}` with `runs` added only for one full period; a start without it runs until the period would have ended (data design §6, UX fixes plan call 60).

`SYNC_TABLES` gains, after `transactions` and in this order: `budget_periods`, `budget_groups`, `budgets`, `budget_moves`, `budget_overrides`, `budget_counts`. Moves come after transactions because `spread_of` refers to one. Every pk is `id`. `EQUALITY_IGNORED_COLUMNS.budget_counts = ['created_at_utc', 'updated_at_utc']`.

- [ ] **Step 1: Write the failing tests.**
  - budgetsSchema.spec "creates the six budget tables at version 8":
    - the budget tables in `sqlite_master`, by name, are `['budget_counts', 'budget_groups', 'budget_moves', 'budget_overrides', 'budget_periods', 'budgets']`
    - `MAX(version)` in `migrations` is `8`
  - budgetsSchema.spec, the refusals:
    - "refuses a history that is not JSON" (`history = 'not json'` → rejects `/CHECK constraint failed/`)
    - "refuses a force other than in or out" (`'maybe'`)
    - "refuses a move side with a budget and no day"
    - "refuses a count for a transaction that does not exist" (`/FOREIGN KEY constraint failed/`)
  - syncTables.spec:
    - the name set has 16 tables, with `toHaveLength(16)`
    - order: `transactions` comes before `budget_moves`, `budget_overrides` and `budget_counts`; `budget_periods` and `budget_groups` come before `budgets`; `budgets` comes before `budget_moves` and `budget_overrides`
    - the pk map lists `id` for the six
  - hashDatabase.spec "ignores budget_counts' timestamps, not its lists": two databases with the same count row stamped differently hash equal; `counted` `'["a"]'` vs `'["b"]'` hash differently.
  - mergeTable.spec "settles a budget_counts row both sides changed by the newer, without a conflict":
    - local `counted '["a"]'`, updated `2026-05-01T01:00:00.000Z`; remote `'["b"]'`, updated `…02:00…`
    - a cutoff detector that marks both as changed
    - the result is `[]`, and the local row's `counted` is `'["b"]'`
  - csvCodec.spec:
    - "importAllTables skips a table the database lacks when the bundle has none": a database at `ALL_MIGRATIONS.slice(0, 7)`, a bundle of the ten older tables → resolves.
    - "importAllTables still refuses a missing file for a table the database has" → rejects `/missing CSV for "tags"/`.
  - GitHubCsvBackend.spec "downloads a remote written before migration 008", in the shape of the existing v6-remote test:
    - metadata `migrationVersion: 7`; files for the ten older tables only
    - `downloadDatabase()` resolves, and its `sqlite_master` has no `budgets`
    - after `runMigrations(downloaded, ALL_MIGRATIONS)` and `mergeDatabases` into a fresh local database, the local tags hold the remote's tag
  - Before running: grep `src/db/__tests__` and `src/sync/__tests__` for a pinned schema version or migration count (7). Move any you find to 8. None was found when this plan was written.
- [ ] **Step 2: Run the tests; they fail.** Command: `npx vitest run src/db/__tests__/budgetsSchema.spec.ts src/sync/__tests__/syncTables.spec.ts src/sync/__tests__/hashDatabase.spec.ts src/sync/__tests__/mergeTable.spec.ts src/sync/__tests__/csvCodec.spec.ts src/sync/__tests__/GitHubCsvBackend.spec.ts`
- [ ] **Step 3: Implement.**
  - The migration, the types, and the sync lists.
  - `mergeTable`: for a table in `RECOMPUTED_TABLES`, a conflict is settled by `resolveConflict` as today but not pushed to `conflicts`.
  - `importAllTables`: a `SYNC_TABLES` table that the database does not have and the bundle has no entry for is skipped.
  - `GitHubCsvBackend.downloadDatabase`: build and migrate the database first. A table it lacks needs no files and is left out of the bundle. Files for such a table are skipped too, as old-layout paths are, so the existing v6-remote test, which injects a file for every `SYNC_TABLES` table, stays green, and a remote newer than the app still reaches the orchestrator's `aborted-app-outdated`.
  - CLAUDE.md "Sync tables": the six budget tables; `budget_counts` is ignored like `applied_rates` (timestamps) and settled silently (`RECOMPUTED_TABLES`); a remote older than a table imports without it.
- [ ] **Step 4: Run the tests, then the gate.** Both pass.
- [ ] **Step 5: Commit.** `git add -A src CLAUDE.md && git commit -m "feat(budgets): migration 008 and sync registration for the budget tables"`

### Task 2: Cumulative histories

**Files:**
- Create `src/budgets/history.ts`.
- Test: `src/budgets/__tests__/history.spec.ts`.

**Interfaces:**
- Consumes:
  - `BudgetSettings`, `PeriodDefinition`, `Arrangement`, `GroupInside`, `GroupBelow` (types.ts)
  - `VersionInput`, `ArrangementVersionInput` (repository.ts, with `period_id?`), `FollowingVersion` (Task 0b)
  - `sameValue`, `versionAt` (versions.ts)
- Produces:
  ```ts
  /** One entry of a `history` column (data design §2). */
  export interface HistoryEntry {
    from: string // 'YYYY-MM-DD'
    set: Record<string, unknown> // the fields that change from `from` on; the first entry has them all
    period_id?: ShortId // page-order fields only: the named period whose start `from` was saved as (step 1 L2); never inherited
    follows?: true // the settings (a budget) or the definition (a period) starting on `from` were saved as their period's start (Task 0b); never inherited
  }
  export interface Anchored<T> extends VersionInput<T> { period_id: ShortId | null }
  /** A budget's place on the page; place null = not placed (the groups policy lists it after the placed ungrouped budgets). */
  export interface Place { group_id: ShortId | null; place: number | null }
  export const NOT_PLACED: Place // { group_id: null, place: null }
  export interface BudgetTimelines { settings: FollowingVersion<BudgetSettings | null>[]; places: Anchored<Place>[] }
  export interface GroupState { place: number; inside: GroupInside; below: GroupBelow; ended: boolean }
  export function encodeBudgetHistory(t: BudgetTimelines): HistoryEntry[]
  export function decodeBudgetHistory(entries: readonly HistoryEntry[], what: string): BudgetTimelines
  export function encodePeriodHistory(versions: readonly FollowingVersion<PeriodDefinition>[]): HistoryEntry[]
  export function decodePeriodHistory(entries: readonly HistoryEntry[], what: string): FollowingVersion<PeriodDefinition>[]
  export function encodeGroupHistory(versions: readonly Anchored<GroupState>[]): HistoryEntry[]
  export function decodeGroupHistory(entries: readonly HistoryEntry[], what: string): Anchored<GroupState>[]
  export function assembleArrangements(
    places: ReadonlyMap<ShortId, readonly Anchored<Place>[]>,
    groups: ReadonlyMap<ShortId, readonly Anchored<GroupState>[]>,
  ): (ArrangementVersionInput & { period_id: ShortId | null })[]
  export function disassembleArrangements(
    versions: readonly ArrangementVersionInput[],
    budgetIds: readonly ShortId[],
    groupIds: readonly ShortId[],
  ): { places: Map<ShortId, Anchored<Place>[]>; groups: Map<ShortId, Anchored<GroupState>[]> }
  ```

**Rules** (write them as the module comment):

1. **A budget's fields** are the `BudgetSettings` keys plus three more:
   - `counting`: false means archived from that day, so the settings are null; the other fields keep the last settings.
   - `group_id` and `place`.

   The first entry has every field. Otherwise decode throws `<what>: its first history entry lacks <field>`, naming the first missing field in the order `flow, rule, into_accounts, limit_kind, limit, currency, period_id, options, prorate_cut_short, pace, carry_over, counting, group_id, place`. Encode throws a `RangeError` when the first settings are null. Keys the app does not know are kept through decode and encode.
2. **Encoding a budget:**
   - The days are both timelines' days from the first settings day on. A places version from before that day folds into it.
   - The state on a day is the settings in effect, plus the place in effect (`NOT_PLACED` before any).
   - An entry sets each field that differs (`sameValue`) from the day before. An entry that would set nothing is dropped.
   - An entry carries `period_id` when a places version with a non-null `period_id` starts on its day and changes the place.
   - An entry carries `follows: true` when the settings version starting on its day is marked (`follows`, Task 0b).
3. **Decoding a budget** replays the entries.
   - Days must strictly increase. Otherwise it throws `<what>: history days out of order`.
   - Each `set` must be an object.
   - Both timelines drop equal neighbours. A places version takes the `period_id` of the entry that changed it.
   - A settings version starting on an entry with `follows: true` gets `follows: true`; every other has no `follows` key.
4. **Periods.** The first entry is the whole definition. A later definition of another kind is stored whole; one of the same kind stores its changed keys. On decode, an entry whose `kind` differs from the definition before it replaces that definition; otherwise it merges into it. `follows` is stored as in rules 2 and 3.
5. **Groups.** The first entry is complete. `period_id` works as in rule 2. Equal neighbours are dropped. A group never placed has `[]`.
6. **Assembling the page order:**
   - The days are every `from` of every places and group version.
   - On day d, the groups are those whose state on d exists and is not ended, by `place` then id.
   - A group's `budget_ids` are the budgets whose place on d is non-null and in that group, by `place` then id. `ungrouped` is the same with `group_id` null.
   - A budget whose group is not listed that day is left unlisted.
   - `period_id` is the smallest non-null `period_id` among the versions starting on d.
   - Each arrangement equal to the one before is dropped. A leading empty one (`{ groups: [], ungrouped: [] }`) is dropped too.
7. **Disassembling** sorts the versions by `from`. It throws when:
   - two versions start on one day: `Two page orders start on <d>`
   - an id is unknown: `Budget <id> not found` / `Group <id> not found`
   - a budget is listed twice in one version: `Budget <id> is listed twice on <d>`

   A budget gets, per version, `{group_id, index}` where it is listed and `NOT_PLACED` where it is not, with the version's `period_id`. A group gets `{place: index, inside, below, ended: false}` where it is listed. When it is absent after having been listed, it gets `ended: true` with its last values; before it is first listed, nothing. Equal neighbours are dropped.

Spec constants: `S = settings({ period_id: 'pay', limit: EUR(650) })`, `S700 = { ...S, limit: EUR(700) }`, `S750 = { ...S, limit: EUR(750) }`, `R = { type: 'all', negated: false, children: [tagRule('food'), tagRule('work', true)] }`.

- [ ] **Step 1: Write the failing tests.**
  ```ts
  it('stores the first entry complete and later ones with only what changed (data design §2)', () => {
    const t: BudgetTimelines = {
      settings: [
        { from: '2026-08-25', value: S },
        { from: '2026-10-23', value: S700 },
        { from: '2026-11-25', value: { ...S700, rule: R } },
      ],
      places: [{ from: '2026-08-25', value: { group_id: 'household', place: 1 }, period_id: null }],
    }
    const entries = encodeBudgetHistory(t)
    expect(entries).toEqual([
      { from: '2026-08-25', set: { ...S, counting: true, group_id: 'household', place: 1 } },
      { from: '2026-10-23', set: { limit: { value: 70000, scale: 2, currency: 'EUR' } } },
      { from: '2026-11-25', set: { rule: R } },
    ])
    expect(decodeBudgetHistory(entries, 'Food')).toEqual(t)
  })
  ```
  - "all history leaves the field in the first entry only, and an emptied entry goes": settings `[Aug 25 S750, Oct 23 S750, Nov 25 {…S750, rule: R}]` → `[{ from: '2026-08-25', set: {…S750, counting: true, group_id: null, place: null} }, { from: '2026-11-25', set: { rule: R } }]`.
  - "stores a field turned off as null": `[Aug 25 S, Oct 23 {…S, limit: null}]` → second entry `{ from: '2026-10-23', set: { limit: null } }`.
  - "stores an archived stretch as counting false, and the next entry differs from the last settings":
    - `[Aug 25 S, Oct 1 null, Nov 1 S700]` → `[full, { from: '2026-10-01', set: { counting: false } }, { from: '2026-11-01', set: { counting: true, limit: {70000, 2, 'EUR'} } }]`
    - decode gives back `[S, null, S700]` on the same days
  - "refuses a history that starts archived": encode with first settings null → `RangeError`.
  - "keeps keys it does not know": a first entry with `future: 1` decodes to settings holding `future: 1`, and `encode(decode(x))` equals `x`.
  - "refuses a first entry that lacks a field": `[{ from: '2026-08-25', set: { flow: 'spending' } }]` → throws `'Food: its first history entry lacks rule'`.
  - "refuses days out of order" → `'Food: history days out of order'`.
  - "a place change carries the period its day was saved as":
    - places `[Aug 25 NOT_PLACED null, Dec 1 {household, 0} 'pay']` → entry `{ from: '2026-12-01', set: { group_id: 'household', place: 0 }, period_id: 'pay' }`
    - decode gives back `period_id: 'pay'` on Dec 1
  - "a place from before the start folds into the first entry": places `[Jan 1 {null, 2}]`, settings `[Aug 25 S]` → one entry, with `place: 2`.
  - "a version saved as its period's start keeps its marker": settings `[Aug 25 S, { from: '2026-11-25', value: S700, follows: true }]` → the second entry is `{ from: '2026-11-25', set: { limit: {70000, 2, 'EUR'} }, follows: true }`; decode gives back `follows: true` on Nov 25 and no `follows` key on Aug 25. The same for a period definition.
  - "stores a definition change of the same kind as its keys, another kind whole": `[Jan 1 CALENDAR_MONTH, Mar 1 {…CALENDAR_MONTH, day: 25}, May 1 CALENDAR_WEEK]` → `[{Jan 1 CALENDAR_MONTH}, {Mar 1 {day: 25}}, {May 1 CALENDAR_WEEK}]`, and round-trips.
  - "a group's history: complete first entry, ended later": `[Nov 1 {0, 'once', {kind: 'keep_out_all'}, false}, Dec 1 {…, ended: true}]` → `[{Nov 1 all four}, {Dec 1 {ended: true}}]`, and round-trips.
  - "assembles the page order on each day":
    - places: work `{personal, 0}`, eat `{household, 0}`, food `{household, 1}`, misc `NOT_PLACED`, all from Nov 1
    - groups: personal `{0, once, keep_out_all}` from Nov 1; household `{1, shared, shared}` from Nov 1, ended Dec 1
    - result: `[{ from: '2026-11-01', value: { groups: [group('personal', 'once', {kind:'keep_out_all'}, ['work']), group('household', 'shared', {kind:'shared'}, ['eat', 'food'])], ungrouped: [] }, period_id: null }, { from: '2026-12-01', value: { groups: [group('personal', …, ['work'])], ungrouped: [] }, period_id: null }]`
  - "orders equal places by id": two ungrouped budgets `b2` and `a1`, both at place 0 → `ungrouped: ['a1', 'b2']`.
  - "drops a leading empty order": only misc, `NOT_PLACED` → `[]`.
  - "disassembles what it assembles": `V = [{ from: '2026-11-14', value: { groups: [group('g', 'shared', {kind:'shared'}, [])], ungrouped: ['food'] }, period_id: null }, { from: '2026-12-01', value: { groups: [], ungrouped: [] }, period_id: 'month' }]` → `assembleArrangements(...disassembleArrangements(V, ['food'], ['g']))` equals `V`.
  - "refuses two orders on one day, an unknown id and a budget listed twice" → the three messages of rule 7.
- [ ] **Step 2: Run the tests; they fail.** Command: `npx vitest run src/budgets/__tests__/history.spec.ts`
- [ ] **Step 3: Implement the signatures above** in `src/budgets/history.ts`, following the rules.
- [ ] **Step 4: Run the tests, then the gate.** Both pass.
- [ ] **Step 5: Commit.** `git add src/budgets && git commit -m "feat(budgets): cumulative histories and the page order from them"`

### Task 3: Field-level saves (data design §2: a later change of the same field still wins)

**Files:**
- Modify:
  - `src/budgets/versions.ts`
  - `src/stores/budgets.ts`
  - `src/components/budgets/ChangeScopeDialog.vue`, `BudgetEditDialog.vue` and `budgetForm.ts`
- Tests: `src/budgets/__tests__/versions.spec.ts`, `src/stores/__tests__/budgets.spec.ts`, `src/components/budgets/__tests__/ChangeScopeDialog.spec.ts`, `BudgetEditDialog.spec.ts`, `budgetForm.spec.ts`.

**Interfaces:**
- Consumes: `ChangeScope`, `sameValue`, `versionAt` (versions.ts); the store's `settingsInputs`, `fromChangeDay`, `nextDay`, `periodIdIn` and `assertNoCycle` (as of bb6559d).
- Produces:
  ```ts
  // versions.ts
  export interface LaterChange<T> { from: string; field: keyof T & string; value: unknown }
  /**
   * Sets `patch`'s fields by `scope`. From the scope's first day on, a field takes the new value
   * until a later version that changed that field itself (compared with the version before it;
   * archived (null) versions are skipped and stay null): that change still wins from its day.
   * "This period only" puts each field's old value back at `nextStart`; "all history" sets the
   * field in every version. Equal neighbours are dropped. Same RangeErrors as applyChange.
   */
  export function applyFieldChange<T extends object>(
    versions: readonly VersionInput<T | null>[], patch: Partial<T>, scope: ChangeScope,
    periodStart: string, nextStart: string | null,
  ): VersionInput<T | null>[]
  /** The later versions that still set a field of `patch` after that change (none for all history). */
  export function laterFieldChanges<T extends object>(
    versions: readonly VersionInput<T | null>[], patch: Partial<T>, scope: ChangeScope,
    periodStart: string, nextStart: string | null,
  ): LaterChange<T>[]
  // store
  saveSettings(id: ShortId, patch: Partial<BudgetSettings>, scope: ChangeScope, period: PeriodRange): Promise<void>
  laterChanges(id: ShortId, patch: Partial<BudgetSettings>, scope: ChangeScope, period: PeriodRange): LaterChange<BudgetSettings>[]
  // budgetForm.ts
  export function laterChangeNote(change: LaterChange<BudgetSettings>, today: string): string
  // ChangeScopeDialog prop
  notes?: (scope: ChangeScope) => string[] // shown under the choices, for the chosen scope
  ```
- `saveSettings` takes `changeSettings`'s guards, day choices, markers and refusals (Task 0b) and cycle check, but uses `applyFieldChange`.
- `changeSettings` stays: "keep history" widens every version's rule with it.
- `BudgetEditDialog.onScope` calls `saveSettings(budget.id, patch, scope, period)`.
- The dialog's `notes` is built from `store.laterChanges` with the same patch, using `periodIdFor(d.period)`.
- Note copy is `A change on ${formatShortDate(from, today)} still sets ${what}.` with these values for `what`:

  | Field | `what` |
  |---|---|
  | `limit` | the amount as `formatMoney` writes it, or `no limit` when null |
  | `flow` | `what it counts` |
  | `rule` | `the rule` |
  | `into_accounts` | `the accounts` |
  | `limit_kind` | `the kind of limit` |
  | `currency` | `the currency` |
  | `period_id` | `the period` |
  | `options` | `the counting options` |
  | `prorate_cut_short` | `prorating` |
  | `pace` | `the pace` |
  | `carry_over` | `the carry-over` |

- [ ] **Step 1: Write the failing tests.** In versions.spec, `T = { limit: number; rule: string }` and `v(from, limit, rule)` builds a version.
  - "from this period on keeps a later change of the same field": `[v(Oct 1, 700, 'a'), v(Dec 1, 900, 'a')]`, patch `{limit: 800}`, `from_this`, Nov 1 / Dec 1 → `[v(Oct 1, 700, 'a'), v(Nov 1, 800, 'a'), v(Dec 1, 900, 'a')]`.
  - "…carries the field over a later change of another field": `[v(Oct 1, 700, 'a'), v(Dec 1, 700, 'b')]` → `[v(Oct 1, 700, 'a'), v(Nov 1, 800, 'a'), v(Dec 1, 800, 'b')]`.
  - "this period only puts the old value back at the next start": `[v(Oct 1, 700, 'a')]`, `this_only`, Nov 1 / Dec 1 → `[v(Oct 1, 700, 'a'), v(Nov 1, 800, 'a'), v(Dec 1, 700, 'a')]`.
  - "all history sets the field in every version": `[v(Oct 1, 700, 'a'), v(Dec 1, 900, 'b')]` → `[v(Oct 1, 800, 'a'), v(Dec 1, 800, 'b')]`.
  - "an archived stretch stays archived and does not stop the field": `[v(Oct 1, 700, 'a'), {Nov 1 null}, v(Dec 1, 700, 'a')]`, `from_this` Oct 1 / Nov 1 → `[v(Oct 1, 800, 'a'), {Nov 1 null}, v(Dec 1, 800, 'a')]`.
  - "laterFieldChanges names the later change that still wins": the first case gives `[{ from: '2026-12-01', field: 'limit', value: 900 }]`; with `all_history`, `[]`.
  - "refuses a day before the first version" (`RangeError`) and "refuses from_next without a next start" (`RangeError`).
  - Store spec, "saveSettings from this period on keeps a later limit":
    - create Groceries (`settings({ period_id: month, limit: EUR(700) })`, from `2026-10-01`)
    - add a Dec 1 version at `EUR(900)` with `repos.budgets.replaceVersions`
    - call `saveSettings(id, { limit: EUR(800) }, 'from_this', nov)`, where `nov` = Nov 1–30, full_days 30
    - `versionsOf(id).map((v) => [v.from, v.settings?.limit?.value])` is `[['2026-10-01', 70000], ['2026-11-01', 80000], ['2026-12-01', 90000]]`
    - `laterChanges(id, { limit: EUR(800) }, 'from_this', nov)` is `[{ from: '2026-12-01', field: 'limit', value: EUR(900) }]`
  - budgetForm.spec "laterChangeNote": `{ from: '2026-12-01', field: 'limit', value: EUR(900) }` with today `2026-11-14` → `` `A change on 1 Dec still sets ${formatMoney(EUR(900))}.` ``; `field: 'rule'` → `'A change on 1 Dec still sets the rule.'`.
  - ChangeScopeDialog.spec "shows the notes for the chosen scope": `notes = (s) => (s === 'all_history' ? [] : ['A change on 1 Dec still sets the rule.'])`. The text shows for the preselected scope and is gone after picking All history.
  - BudgetEditDialog.spec "the scope pop-up names a later change of the same field" (harness):
    - Food gets a Dec 1 version at `EUR(900)`
    - open Food, type limit 800, Save
    - the pop-up contains `` `A change on 1 Dec still sets ${formatMoney(EUR(900))}.` ``
    - confirm From this period on → `versionsOf(food)` limits are `[70000, 80000, 90000]` from Oct 1, Nov 1, Dec 1
- [ ] **Step 2: Run the tests; they fail.** Command: `npx vitest run src/budgets/__tests__/versions.spec.ts src/stores/__tests__/budgets.spec.ts src/components/budgets/__tests__/budgetForm.spec.ts src/components/budgets/__tests__/ChangeScopeDialog.spec.ts src/components/budgets/__tests__/BudgetEditDialog.spec.ts`
- [ ] **Step 3: Implement the signatures above.**
- [ ] **Step 4: Run the tests, then the gate.** Both pass. In a real-`npm ci` worktree, open the pop-up once in the browser and look at the note: it stays inside the dialog on a phone width (375 px) and on a PC width.
- [ ] **Step 5: Commit.** `git add src && git commit -m "feat(budgets): a save writes only the changed fields; a later change of the same field still wins"`

### Task 4: Tag subtree cache

**Files:**
- Create `src/tags/subtrees.ts` and its test `src/tags/__tests__/subtrees.spec.ts`.
- Modify:
  - `src/tags/tree.ts`: `subtreeIds` keeps its signature and returns `new Set(subtreesOf(tags).live(id))`.
  - `src/transactions/filter.ts`: `withSubtrees` uses `subtreesOf(tags).live`.
  - `src/aggregation/rule.ts`: `makeRuleContext` keeps its signature; `subtree` is `subtreesOf(tags).forRules` and `tagKind` is `subtreesOf(tags).kindOf`.
  - `src/stores/tags.ts`: `subtrees`.
- The existing specs of tree, filter, rule and the tags store must stay green unchanged.

**Interfaces:**
```ts
export interface TagSubtrees {
  /** The tag and its live descendants of its kind, as the Tags page's tree has them (the old `subtreeIds`). */
  live(id: ShortId): ReadonlySet<ShortId>
  /** For rules (budgets design §7.2): the tag, the end of its merge chain and every tag of that one's kind under it, deleted ones included. */
  forRules(id: ShortId): ReadonlySet<ShortId>
  kindOf(id: ShortId): TagKind | null
}
/** One per tags array (keyed by `toRaw(tags)` in a WeakMap); each tag's sets built on first ask and kept. */
export function subtreesOf(tags: readonly Tag[]): TagSubtrees
// tags store
const subtrees: ComputedRef<TagSubtrees> // subtreesOf(tags.value)
```
The Transactions filter keeps live sub-tags only. Budget rules keep deleted sub-tags and merged tags (step 1 rulings).

- [ ] **Step 1: Write the failing tests.** Tags: food; restaurants (under food); cafes (under restaurants, deleted); snacks (under cafes); coffee (merged into food, deleted).
  - "one object per array": `subtreesOf(a)` is `subtreesOf(a)`, and `subtreesOf(reactive(a))` is `subtreesOf(a)`; `subtreesOf([...a])` is not.
  - "live: the tag and its live descendants": `live('food')` equals `new Set(['food', 'restaurants'])`.
  - "forRules: through the merge chain, deleted included": `forRules('coffee')` equals `new Set(['coffee', 'food', 'restaurants', 'cafes', 'snacks'])`.
  - "a parent loop is walked once": a under b, b under a → `live('a')` equals `new Set(['a', 'b'])`.
  - "asks once per tag": `live('food')` is the same Set object on a second call.
- [ ] **Step 2: Run the tests; they fail.** Command: `npx vitest run src/tags/__tests__/subtrees.spec.ts`
- [ ] **Step 3: Implement the module and switch the three callers.**
- [ ] **Step 4: Run the tests, then the gate.** Both pass. Run `npx vitest run src/tags src/transactions src/aggregation src/stores/__tests__/tags.spec.ts` first.
- [ ] **Step 5: Commit.** `git add src && git commit -m "feat(tags): cache each tag's subtree per tags array"`

---

## Wave 2 (after wave 1 is merged)

### Task 5: SQLite repositories

**Files:**
- Create `src/db/repositories/budgets/` with `budgets.ts`, `periods.ts`, `groups.ts`, `moves.ts`, `overrides.ts`, `counts.ts` and `index.ts`.
- Test: `src/db/repositories/budgets/__tests__/storage.spec.ts`.
- Modify:
  - `src/budgets/repository.ts` (the contract)
  - `src/budgets/types.ts`: the `PeriodStart.id` comment (name-based on period, budget or all, and day; no longer UUIDv7)
  - `src/db/columnMappers.ts` (+ spec)
  - `src/budgets/__tests__/repositoryContract.ts`
  - `src/budgets/__tests__/repositories.spec.ts`: the contract runs on SQLite only; `memoryRepositories.ts` stays until Task 7 but no longer meets the contract.
  - `src/budgets/memoryRepositories.ts`, as a stopgap so the app and the tests that still use it type-check until Task 7 deletes it: `counts` over a `Map` with the same write rule, `writeVersionsIn` running its own `replaceVersions` per list (ignoring `tx`), and `setArchived`'s `versions` applied through its `replaceVersions`.
  - CLAUDE.md: one new bullet, "Budgets", under SQLite conventions, after "Cached (derived) columns".

**Interfaces:**
- Consumes:
  - Task 2's codec
  - Task 1's tables and the `BudgetCounts` / `BudgetCountValues` types
  - `ArrangementVersionInput` (bb6559d)
- Produces:
  ```ts
  // repository.ts (contract changes)
  setArchived(id: ShortId, archived: boolean, versions?: readonly FollowingVersion<BudgetSettings | null>[]): Promise<void> // one row update
  // addStart: one start per (period, budget or the whole period, day); adding it again returns the one there; throws for an unknown period or budget
  export interface BudgetCountsRepository {
    list(): Promise<BudgetCounts[]> // every row, by id
    /** Each row whose values differ from the stored ones (no row = empty), in one database transaction; returns how many it wrote. */
    write(rows: readonly { id: UUID; values: BudgetCountValues }[]): Promise<number>
  }
  export interface VersionChanges {
    budgets?: ReadonlyMap<ShortId, readonly FollowingVersion<BudgetSettings | null>[]>
    periods?: ReadonlyMap<ShortId, readonly FollowingVersion<PeriodDefinition>[]>
  }
  export interface BudgetRepositories {
    budgets; periods; groups; moves; overrides // as before
    counts: BudgetCountsRepository
    /** replaceVersions' writes for several budgets and periods, on a database transaction the caller holds. */
    writeVersionsIn(tx: SqlExecutor, changes: VersionChanges): Promise<void>
  }
  // src/db/repositories/budgets/index.ts
  export function createSqliteBudgetRepositories(db: Database, now?: () => Date): BudgetRepositories
  // src/db/repositories/budgets/counts.ts
  export const EMPTY_COUNTS: BudgetCountValues // { counted: [], not_counted: [] }
  export function sameCounts(a: BudgetCountValues, b: BudgetCountValues): boolean
  /** Inserts, updates or leaves the row; never deletes; a missing row with empty values stays missing. Returns whether it wrote. */
  export async function writeCountsIn(tx: SqlExecutor, id: UUID, values: BudgetCountValues, now: string): Promise<boolean>
  // columnMappers.ts
  export function historyToColumn(entries: readonly HistoryEntry[]): string
  export function historyFromColumn(text: string, what: string): HistoryEntry[] // throws `<what>: its history is not a list of entries`
  export function countValuesToColumns(v: BudgetCountValues): { counted: string; not_counted: string }
  export function countValuesFromRow(row: { counted: string; not_counted: string }): BudgetCountValues
  ```

**Rules:**

1. **Budgets.**
   - `create`: the history is `encodeBudgetHistory({ settings: [{ from, value: settings }], places: [{ from, value: NOT_PLACED, period_id: null }] })`; `starts` is `'[]'`.
   - `listVersions` decodes each live row and gives its settings timeline as `BudgetVersion`s:
     - `id`: `nameBasedId('budget_versions', budget_id, from)`
     - `follows`: `true` where the entry has it, else `false`. `replaceVersions` and `setArchived` take `FollowingVersion`s, so a changed marker alone changes the column text and is written.
     - `created_at_utc` / `updated_at_utc`: the row's
     - `deleted_at_utc`: null
     - order: `budget_id`, then `from`
   - `replaceVersions` checks for distinct days before any write, keeps the row's places, encodes, and writes `history` and `updated_at_utc` only when the column text changes. When the first settings day moves earlier (`setStart`), the first place (the old first entry's) moves to the new first day with it: a place folded into the first entry (a new budget placed from the period holding today) holds from the start, as the first settings do. *(Changed in the final fix wave, call 51: it moves back no further than the floor `setStart` passes, the start of the budget's period holding today (never later than the old start), unless "all history" was asked; without a floor no place moves.)*
   - `setArchived`, with or without `versions`, is one UPDATE that is skipped when nothing changes. Clearing it also clears `hidden_at_utc`.
2. **Periods.**
   - The same as budgets, with `encodePeriodHistory`; versions use `nameBasedId('budget_period_versions', period_id, from)`.
   - `budget_periods.starts` holds sorted distinct days; `budgets.starts` holds `{period_id, date}`, sorted by date, then period.
   - A `PeriodStart` gets `id` `nameBasedId('budget_period_starts', period_id, budget_id ?? 'all', date)` and its row's timestamps.
   - `removeStart` finds the start by that id and takes it out of its array.
3. **Groups.**
   - `create` writes `history` `'[]'`.
   - `listArrangements` is `assembleArrangements` over every live budget's places and every live group's history, each as an `ArrangementVersion`:
     - `id`: `nameBasedId('budget_arrangements', from)`
     - `period_id`: as assembled
     - timestamps: the latest `updated_at_utc` among the rows holding an entry that day
     - `deleted_at_utc`: null
   - `replaceArrangements` is `disassembleArrangements` over the live ids. It re-encodes each budget (settings kept) and each group, writing only the changed rows, all in one database transaction.
4. **Moves.**
   - Columns: `from_budget_id` → `budget_id__from`, `from_date` → `period_date__from`, and the same for `to`; `amount` → `amount_value` / `_scale` / `_currency`; `note` through `optionalTextToColumn`.
   - `update` ignores a key given as `undefined`.
5. **Overrides** behave as in step 1.
6. **Every repository** stamps from `now()` and writes nothing when nothing changes.

**Contract changes** (`repositoryContract.ts`). The factory's result gains `reopen(): Promise<BudgetRepositories>`: repositories built again over the same store. Versions and page orders now take their rows' stamps (call 4), so the per-version and per-order stamp assertions (`stamp(after, '2026-11-14')` equal to before; `anchored[0].updated_at_utc` equal to `two[0]`'s) are replaced by the row checks below, not kept.
- "replaceVersions stamps only the rows it changes" now checks the budget row: the same list leaves `findById(b).updated_at_utc` unchanged, and a change moves it on. "replaceVersions leaves other budgets alone" also checks the other row's `updated_at_utc`. The periods test does the same with `findById(p)`. Task 0b's `follows` test now checks the row: `follows` reads back `[false, true]`, and flipping it alone moves the row's `updated_at_utc` on.
- "replaces arrangements":
  - the same list again leaves `groups.list()` and `budgets.list()` stamps unchanged
  - `period_id`s read back `[null, month]`
  - a changed `period_id` alone moves the group row's `updated_at_utc` on
  - the last step expects `one` to equal `[]` (a leading empty order is no order)
- "adds and removes manual starts":
  - `late.id` is `nameBasedId('budget_period_starts', p.id, 'all', '2026-11-20')`
  - `early.id` is `nameBasedId('budget_period_starts', p.id, food.id, '2026-11-18')`
  - adding `late` again returns it, and `listStarts()` still has two
- New: "addStart throws for an unknown period or budget".
- New: "archives with its versions in one call":
  - `setArchived(b, true, [{ from: '2026-11-14', value: S }, { from: '2026-12-01', value: null }])` → archived, settings `[S, null]`
  - `setArchived(b, false, [Nov 14 S, Dec 1 null, Jan 1 2027 S])` → `archived_at_utc` and `hidden_at_utc` null, settings `[S, null, S]`
- New: "what was written reads back the same from new repositories" (Review focus 3):
  - writes: create, a version list with a null stretch, a start, an order with a group, a move, an override
  - each list of `await reopen()` equals the original's
  - unarchiving through the reopened repositories brings back `S`
- New: "unknown ids". These throw: `budgets.update`, `setArchived`, `setHidden`, `replaceVersions`, `periods.rename`, `periods.setArchived`, `periods.replaceVersions`, `groups.update`, `moves.update`. These resolve and change nothing: `moves.remove`, `moves.restore`, `overrides.clear`, `removeStart`.
- New: "moves.update ignores a key given as undefined": `update(m.id, { note: undefined, made_on: '2026-11-15' })` keeps the note `'x'`.
- New: "counts are written only when they change, and never deleted":
  - `write([{ id: t1, values: { counted: [b], not_counted: [] } }])` → 1; the same again → 0
  - `write([{ id: t1, values: EMPTY_COUNTS }])` → 1, and `list()` holds t1 with `counted: []`
  - `write([{ id: t2, values: EMPTY_COUNTS }])` → 0, and there is no t2 row

- [ ] **Step 1: Write the failing tests:** the contract changes above, plus storage.spec.
  - "a budget row holds its history as cumulative entries": `JSON.parse(SELECT history)` after the data design §2 example (Task 2's first test, through `create` and `replaceVersions`) equals Task 2's `entries`.
  - "an order change writes places and the group's history and leaves the settings":
    - the first budget entry has `group_id: g`, `place: 0`
    - the group's history is `[{ from: '2026-11-14', set: { place: 0, inside: 'shared', below: { kind: 'shared' }, ended: false } }]`
  - "starts: a budget's own with their period, the whole period's as days": `budgets.starts` is `` `[{"period_id":"${p}","date":"2026-11-18"}]` `` and `budget_periods.starts` is `'["2026-11-20"]'`.
  - "a move's columns" → `[null, null, dest, '2026-11-20', 1000, 2, 'EUR', null, null]` for `budget_id__from, period_date__from, budget_id__to, period_date__to, amount_value, amount_scale, amount_currency, note, spread_of`.
  - "a replaceVersions that changes nothing writes nothing" (Review focus 2): `db.mutationCounter` and the row's `updated_at_utc` are the same before and after.
  - "moving the start earlier keeps the first place": Food created on 14 Nov, an order from 1 Nov puts it in group g (folded into the 14 Nov entry); `replaceVersions` with the first version on 1 Nov → the 1 Nov entry has `group_id: g`, and `listArrangements()` lists Food in g from 1 Nov. *(Final fix wave, call 51: the call passes the floor, 1 Nov; a start on 1 Sep keeps the place from 1 Nov, and with no floor no place moves.)*
  - "refuses a malformed history, naming the budget": `UPDATE budgets SET history = '{"a":1}'` → `listVersions()` rejects `/Food: its history is not a list of entries/`.
  - "writeVersionsIn writes nothing when the caller's transaction fails": inside `db.transaction`, call `writeVersionsIn(tx, { budgets: new Map([[b, [Nov 14 S, Dec 1 S2]]]) })`, then throw → `listVersions()` is unchanged.
  - columnMappers.spec: `historyFromColumn('[{"from":"2026-01-01","set":{}}]', 'X')` round-trips; `'[{"from":1,"set":{}}]'` throws `/X: its history is not a list of entries/`.
- [ ] **Step 2: Run the tests; they fail.** Command: `npx vitest run src/budgets/__tests__/repositories.spec.ts src/db/repositories/budgets src/db/__tests__/columnMappers.spec.ts`. `repositories.spec.ts` builds each run over `newMigratedDb()`; its `newTransactionId` creates an account and a transaction through `AccountsRepository` and `TransactionsRepository`, and its `reopen` is `createSqliteBudgetRepositories(db, now)`.
- [ ] **Step 3: Implement** the repositories, the mappers and the contract edits, plus the CLAUDE.md bullet. The bullet says:
  - the six tables and the cumulative `history` (`src/budgets/history.ts`)
  - the `starts` columns
  - `budget_counts` (per transaction, never shown, derived)
  - the repositories in `src/db/repositories/budgets/`, implementing `src/budgets/repository.ts`
  - a write that changes nothing writes nothing
- [ ] **Step 4: Run the tests, then the gate.** Both pass.
- [ ] **Step 5: Commit.** `git add -A src CLAUDE.md && git commit -m "feat(budgets): SQLite repositories behind the budget interfaces"`

### Task 6: Tag and account references in rules

**Files:**
- Create `src/aggregation/ruleReferences.ts` (+ spec) and `src/db/budgetReferences.ts`.
- Modify:
  - `src/db/tagReferences.ts`
  - `src/db/repositories/AccountsRepository.ts` (`softDelete`)
  - `src/db/errors.ts`
  - CLAUDE.md, the Tags bullet: "rewrites every reference" now includes rule trees in budget and period histories, and a journey period's journey; accounts named by rules cannot be deleted.
- Tests: `tagReferences.spec.ts`, `src/sync/__tests__/repairTags.spec.ts`, `AccountsRepository.spec.ts`.
- Budget rows are inserted with raw SQL and literal history JSON; no Task 5 code is needed.

**Interfaces:**
```ts
// ruleReferences.ts
export function redirectRuleTags(rule: RuleNode, redirects: ReadonlyMap<ShortId, ShortId>): RuleNode // the same object when nothing is redirected
export function ruleNamesAccount(rule: RuleNode, accountId: ShortId): boolean
// budgetReferences.ts
/** Names of the live budgets (a rule or into_accounts in any history entry) and named periods (a salary rule in any entry) naming the account, sorted. */
export async function namesNamingAccount(ex: SqlExecutor, accountId: ShortId): Promise<string[]>
// errors.ts
export class AccountInBudgetsError extends Error { constructor(readonly names: string[]) } // message: `It is named in the rules of ${names.join(', ')}.`
```

`redirectTagReferencesByMap` also rewrites:
- each history entry's `set.rule` in `budgets`
- each entry's `set.salary.rule` in `budget_periods`, when `set.salary` is an object
- each entry's `set.journey_id` in `budget_periods`, when it is a string: merged journeys drop out of `allJourneyDates`, so a journey period left naming one would make no period

The rewrite works on rows of any liveness, from the raw `HistoryEntry` JSON. A row whose text does not change is not written. `bump: true` stamps live rows. A history that is not a list of entries is left as it is, with a `console.warn`, as `writeBack` does today.

`AccountsRepository.softDelete` runs in one database transaction. It throws `AccountInBudgetsError` when `namesNamingAccount` is not empty.

- [ ] **Step 1: Write the failing tests.**
  - ruleReferences.spec:
    - "redirects tag conditions at any depth, keeping negation": `all[tag a, any[not tag b, account x], budget c]` with `{a→A, b→B}` → `all[tag A, any[not tag B, account x], budget c]`.
    - "the same object when nothing is redirected" (`toBe`).
    - "ruleNamesAccount finds an account condition at any depth, not a tag or budget with that id".
  - tagReferences.spec "a merge rewrites a tag inside a budget rule in every entry and stamps the row":
    - the budget's history is `[{ from: '2026-10-01', set: {…settings({ rule: tagRule('coffee') }), counting: true, group_id: null, place: null} }, { from: '2026-12-01', set: { rule: { type: 'any', negated: false, children: [tagRule('coffee'), tagRule('tea')] } } }]`, with `updated_at_utc` `'2026-01-01T00:00:00.000Z'`
    - `redirectTagReferences(tx, coffee, groceries, { bump: true, now: '2026-11-14T10:00:00.000Z' })` → both rules name groceries, and `updated_at_utc` is `'2026-11-14T10:00:00.000Z'`
  - tagReferences.spec, three more:
    - "a sync repair rewrites it without a stamp" (`bump: false`) → `updated_at_utc` is still `'2026-01-01…'`.
    - "a salary rule in a named period's history is rewritten".
    - "a journey period's journey is rewritten": a period `{ kind: 'journey', journey_id: trip }`, trip merged into tour → the entry names tour.
    - "a history that is not a list is left as it is, with a warning".
  - repairTags.spec "redirects a merged tag inside a budget rule without a stamp" (Review focus 5): coffee is merged into groceries; the budget's rule is `tagRule('coffee')`, updated `T0` → after `repairTags`, the rule names groceries and `updated_at_utc` is `T0`.
  - AccountsRepository.spec:
    - "refuses to delete an account a budget rule names in a later history entry" → rejects `AccountInBudgetsError` with `names: ['Food']`.
    - "…one in a budget's into_accounts".
    - "…one a named period's salary rule names" → `names: ['Payday month']`.
    - "deletes an account no rule names".
- [ ] **Step 2: Run the tests; they fail.** Command: `npx vitest run src/aggregation src/db/__tests__/tagReferences.spec.ts src/sync/__tests__/repairTags.spec.ts src/db/repositories/__tests__/AccountsRepository.spec.ts`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests, then the gate.** Both pass.
- [ ] **Step 5: Commit.** `git add -A src CLAUDE.md && git commit -m "feat(budgets): tag merges and repairs reach budget rules; accounts named by rules stay"`

---

## Wave 3

### Task 7: Switch the app to SQLite; archive and "keep history" in one transaction

**Files:**
- Modify:
  - `src/budgets/init.ts`
  - `src/stores/budgets.ts` (`archive`, `unarchive`, `keepHistory`, `widenRules`)
  - `src/db/repositories/TagsRepository.ts`
  - `src/budgets/demoBudgets.ts`: the header now says the budgets persist.
  - `src/components/DemoDataSetting.vue`: the warning "Demo budgets live in memory until the budget tables come: a reload loses them." goes, and with it its test in `DemoDataSetting.spec.ts` ("says the demo budgets live in memory").
  - CLAUDE.md: line 20, "in-memory repositories until step 2" becomes the SQLite repositories.
  - docs/plans/2026-11-14-budgets-step1-plan.md: call 32 gets a dated note, "2026-11-14, step 2: demo budgets persist".
- Delete `src/budgets/memoryRepositories.ts`.
- Move these tests to `createSqliteBudgetRepositories(db, clock)` over their own database:
  - `src/components/budgets/__tests__/harness.ts`
  - `src/components/tags/__tests__/TagEditDialog.spec.ts`, `TagMergeDialog.spec.ts`, `TagHistoryDialog.spec.ts`
  - `src/views/__tests__/BudgetsView.spec.ts`
  - `src/components/__tests__/DemoDataSetting.spec.ts`
  - `src/budgets/__tests__/demoBudgets.spec.ts` and `repositories.spec.ts`
  - `src/stores/__tests__/budgets.spec.ts`
- Tests: `TagsRepository.spec.ts`, the store spec, `demoBudgets.spec.ts`, `repositories.spec.ts`.

**Interfaces:**
- Consumes: Task 5's `createSqliteBudgetRepositories`, `setArchived(…, versions)`, `writeVersionsIn` and `VersionChanges`.
- Produces:
  ```ts
  // init.ts
  export function getBudgetRepositories(): BudgetRepositories // createSqliteBudgetRepositories(getDatabase()) on first use
  export function setBudgetRepositories(repos: BudgetRepositories | null): void // null: built again on the next use
  // TagsRepository
  export interface KeepHistoryInput {
    id: ShortId // the old tag: its description becomes `description`, and it is archived
    description: string
    copy: { id: ShortId; input: TagCreateInput } | null // a move's copy, its id minted by the caller
  }
  archiveWithHistory(input: KeepHistoryInput, alongside: (tx: SqlExecutor) => Promise<void>): Promise<void> // one database transaction: copy, note and archive, then `alongside`
  ```

**The store:**
- `archive` / `unarchive` make one `setArchived(id, archived, versions)` call, with the versions marked as Task 0b marks them.
- `keepHistory` reads first, plans, then writes once:
  1. Reads: the old tag, a move's details, and the merge target.
  2. Plans: the copy's id (`newShortId()`), the note (`historyNote`, `withNote`), and every widened version list as `VersionChanges`, marked as `from_this` marks them (Task 0b). `widenRules` becomes a pure planner. The budget lists are planned on the snapshot with the widened period definitions already in it, as the sequential writes used to see them.
  3. Writes: `getTagsRepository().archiveWithHistory(input, (tx) => getBudgetRepositories().writeVersionsIn(tx, changes))`.
  4. Then it re-reads, as before.

- [ ] **Step 1: Write the failing tests.**
  - TagsRepository.spec:
    - "archiveWithHistory inserts the copy, notes and archives the old tag, then runs alongside, in one transaction"
    - "…rolls all of it back when alongside throws": no copy, the old tag is not archived, its description is unchanged
  - Store spec:
    - "archive writes the versions and the mark in one call": a spy on `repos.budgets.setArchived` sees one call with 3 arguments, and `replaceVersions` is not called.
    - "a failed archive changes nothing": `setArchived` rejects once with `new Error('disk')` → `archive` rejects; `versionsOf` and `budgets` are unchanged.
    - "keep history is one transaction: a failing budget write leaves the tags as they were": `writeVersionsIn` rejects once → `keepHistory({ kind: 'move', id: coffee, parent_id: leisure })` rejects; coffee is not archived, its description is unchanged, and `tagsRepo.list('category')` holds one Coffee.
    - "keep history refused by a taken name writes nothing": a Coffee already under Leisure → rejects `DuplicateTagNameError`, and nothing changes.
  - demoBudgets.spec "the demo budgets are read back from the database": the names in a fresh `createSqliteBudgetRepositories(db).budgets.list()` are `['Demo Food', 'Demo Eating out', 'Demo Caucasus trip', 'Demo work money', 'Demo income', 'Demo vacation fund']`.
  - repositories.spec "hands out SQLite repositories over the app database until reset", with `@/db/init` mocked so that `getDatabase` gives a migrated database.
- [ ] **Step 2: Run the tests; they fail.** Command: `npx vitest run src/db/repositories/__tests__/TagsRepository.spec.ts src/stores/__tests__/budgets.spec.ts src/budgets/__tests__`
- [ ] **Step 3: Implement, then switch the test files.** `grep -rn "memoryRepositories\|createMemoryBudgetRepositories" src docs/plans/2026-11-14-budgets-step2-plan.md` must list only this plan.
- [ ] **Step 4: Run the gate.** It passes.
- [ ] **Step 5: Commit.** `git add -A src CLAUDE.md docs && git commit -m "feat(budgets): the app stores budgets in SQLite; archive and keep history write once"`

---

## Wave 4

### Task 8: `budget_counts`

**Files:**
- Create `src/budgets/counts.ts` (+ spec) and `src/db/repositories/__tests__/TransactionsRepository.counts.spec.ts`.
- Modify:
  - `src/budgets/engine.ts`
  - `src/db/repositories/TransactionsRepository.ts`
  - `src/stores/budgets.ts`
  - `src/main.ts`: after mount, `useBudgetsStore().loadIfAny()` in the background, with failures logged. *(Changed in the final fix wave, call 52: once the page the app opened on has shown its content, `ensureLoaded()`.)*
  - `src/views/SettingsView.vue`: `afterSync` calls `budgets.loadIfAny()`.
  - `src/components/DemoDataSetting.vue`: after adding transactions or budgets, `budgets.loadIfAny()`.
  - CLAUDE.md, "Cached (derived) columns": `budget_counts` is derived per transaction, kept by the budgets store, never read by the app.
- Tests: `engine.spec.ts`, the store spec, `DemoDataSetting.spec.ts`.

**Interfaces:**
- Consumes:
  - `Placement`, `PlacementReason`
  - the engine's placements stage (bb6559d)
  - Task 5's `counts` repository, `writeCountsIn`, `EMPTY_COUNTS` and `sameCounts`
- Produces:
  ```ts
  // src/budgets/counts.ts
  export function whyOf(reason: PlacementReason): NotCountedWhy | null // forced_out → 'left_out', kept_out → 'kept_out', once → 'once', counting reasons → null
  /** One transaction's placements over all its parts, in part order: counted = every budget counting a part; not_counted = the others, with the first part's reason; both by budget id. */
  export function countValuesOf(placements: Iterable<Placement>): BudgetCountValues
  // engine.ts
  EngineResult.counts: ReadonlyMap<UUID, BudgetCountValues> // every live transaction some budget placed; a memoized stage over the placements
  BudgetEngine.countsFor(s: EngineSnapshot, t: Transaction): BudgetCountValues // `t` alone, with the snapshot's stages; EMPTY_COUNTS when no budget places it
  // TransactionsRepository
  export type BudgetCounter = (t: Transaction) => BudgetCountValues
  setBudgetCounter(counter: BudgetCounter | null): void
  // store
  loadIfAny(): Promise<void> // load() when loaded, or when any budget exists; else nothing
  whenCountsWritten(): Promise<void> // the counts check in flight, if any
  ```

**Rules:**
- **`TransactionsRepository`.** `writeRefreshingBalances` becomes `writeRefreshingCaches`. After the write, in the same database transaction, it does this when a counter is set:
  1. Reads the row, live or not.
  2. Works out the values: `EMPTY_COUNTS` for a deleted row, else `counter(row)`.
  3. Calls `writeCountsIn(tx, id, values, now)`.

  A counter that throws is caught with a `console.warn`. The transaction still commits, without counts.
- **Store, `load()`:**
  - reads `counts.list()` into a plain `Map` (the stored counts)
  - registers `(t) => engine.countsFor(snapshotNow(), t)` with `getTransactionsRepository().setBudgetCounter`
- **Store, after every recompute** whose `result.counts` is a new object:
  - The rows to write are the ids in the stored or computed counts whose computed values (`EMPTY_COUNTS` when absent) differ from the stored ones (`EMPTY_COUNTS` when absent).
  - They go to `counts.write` in the background, one check at a time. A check asked during another runs after it, with the newest counts.
  - The stored map is updated afterwards.
  - A failure goes to `failedInBackground('Could not write which budgets counted the transactions', e)`.

- [ ] **Step 1: Write the failing tests.**
  - counts.spec:
    - "counted: each budget that counted a part, by id": placements `[{b2, counted, rule}, {a1, counted, rule}]` → `{ counted: ['a1', 'b2'], not_counted: [] }`.
    - "a budget counted in one part and kept out of another is counted" → `{ counted: ['a1'], not_counted: [] }`.
    - "a budget counted in no part says why, from its first part": `[{c3, once by a1}, {c3, forced_out}]` → `not_counted: [{ budget_id: 'c3', why: 'once' }]`.
    - "whyOf" covers all five reasons.
  - engine.spec:
    - "counts who counted a transaction and who matched but did not": A and B both use `tagRule('food')` in a once group `[A, B]`; t is food, 10 EUR → `result.counts.get(t.id)` is `{ counted: ['A'], not_counted: [{ budget_id: 'B', why: 'once' }] }`; a transport transaction is not in the map.
    - "countsFor agrees with compute; a transaction no budget places gives EMPTY_COUNTS".
    - "counts keeps its identity when only the shown date changes" (`toBe`).
  - TransactionsRepository.counts.spec:
    - "create writes the counts in the same database transaction": with the counter giving `{ counted: ['food00000000'], not_counted: [] }`, the row's `counted` is `'["food00000000"]'`.
    - "a refused create writes no counts": a deleted category is refused by the rules, and `budget_counts` stays empty.
    - "update rewrites the row only when the values change": same values → same `updated_at_utc`; other values → later.
    - "delete empties the row and keeps it": `counted` is `'[]'` and `deleted_at_utc` is NULL.
    - "a counter that throws does not stop the save": the transaction exists, no counts row, and `console.warn` was called.
    - "no counter, no counts".
  - Store spec:
    - "load fills in the counts of transactions written before": t1 is Food → after `load()` and `whenCountsWritten()`, `counts.list()` is `[{ id: t1, counted: [foodBudget], not_counted: [] }]`.
    - "a transaction saved after load carries its counts at once": the row exists right after `transactions.create` resolves, before any check.
    - "a rule change rewrites the counts it changes and no others" (Review focus 4):
      - budgets: Food (`tagRule(food)`) and Other (`tagRule(transport)`)
      - t1 and t2 are food, t3 transport, t4 fun
      - after load: t1 and t2 count in food, t3 in other, and t4 has no row; note t3's `updated_at_utc`
      - `changeSettings(food, (s) => ({ ...s, rule: tagRule(fun) }), 'all_history', shown)`, then `whenCountsWritten()`
      - t1 and t2 now hold `{ counted: [], not_counted: [] }`, t4 counts in food, and t3 is unchanged, its `updated_at_utc` included
    - "a counts write that fails is kept in error, not thrown": `counts.write` rejects once → `error` matches `/Could not write which budgets counted the transactions/`.
    - "loadIfAny reads nothing while there is no budget": `loaded` is false; once a budget exists, true.
  - DemoDataSetting.spec "adding demo budgets loads the budgets".
  - Test teardown: every spec that loads the budgets store (the pages harness's `teardownHarness`, the tag dialog specs, BudgetsView.spec, the store spec) awaits `store.whenCountsWritten()` before `db.close()`. A background write after close would otherwise log to stderr, and the specs keep stderr clean (final fix report).
  - Every `vi.mock('@/db/init')` that the store reaches must hand out a transactions repository with `setBudgetCounter`. The store spec and `src/components/budgets/__tests__/dbInitMock.ts` hand out the real one; check the others the gate trips on.
- [ ] **Step 2: Run the tests; they fail.** Command: `npx vitest run src/budgets/__tests__/counts.spec.ts src/budgets/__tests__/engine.spec.ts src/db/repositories/__tests__/TransactionsRepository.counts.spec.ts src/stores/__tests__/budgets.spec.ts src/components/__tests__/DemoDataSetting.spec.ts`
- [ ] **Step 3: Implement the signatures above.**
- [ ] **Step 4: Run the tests, then the gate.** Both pass.
- [ ] **Step 5: Commit.** `git add -A src CLAUDE.md && git commit -m "feat(budgets): budget_counts written with each transaction and kept by the budgets store"`

---

## Wave 5

### Task 9: Sync scenarios

**Files:**
- Create `src/sync/__tests__/budgets.spec.ts`.
- Modify `src/sync/__tests__/devices.ts`: `Device` gains `budgets: BudgetRepositories`, built with `createSqliteBudgetRepositories(db)`.
- A defect found here is fixed in its owning module, with a test there, in this task.

Each scenario runs for both backends, as `describe.each(['memory', 'github'] as const)`. The github runs make every JSON column go through the CSV round trip. Clock: `at(C)`, `minute(n)`. A and B have synced the shared data at `C`. Food is `settings({ limit: EUR(650) })` from `2026-08-25`.

- [ ] **Step 1: Write the tests.**
  - "two devices edit one budget before syncing: the later save wins the whole row":
    - at `minute(1)`, A replaces the versions with `[Aug 25 S650, Oct 23 S700]`; at `minute(2)`, B with `[Aug 25 S650, Nov 25 {…S650, rule: R}]`
    - A syncs, B syncs, A syncs
    - both `listVersions()` give `[Aug 25 S650, Nov 25 {…S650, rule: R}]`: A's Oct change is lost, the cost data design §1 accepts
    - the two databases hash equal
  - "a tag merge synced from another device rewrites the budget rule":
    - Food's rule is `tagRule(coffee)`
    - at `minute(1)`, B merges coffee into groceries and syncs; at `minute(2)`, A sets Food's limit to 700 and syncs
    - on A, Food's rule names groceries, and its row's `updated_at_utc` is `minute(2)`
    - after B syncs, both rows are equal and the databases hash equal
  - "counts written on two devices converge without a conflict":
    - A writes `{ counted: [food] }` at `minute(1)`; B writes the same at `minute(2)`
    - after the syncs, both outcomes have `conflicts` 0
    - then A writes `{ counted: [] }` and B writes `{ counted: [food, other] }`
    - after the syncs, `conflicts` is again 0 and both rows equal B's
  - "two devices adding starts to one period keep one list": A adds `2026-11-20` and B adds `2026-11-25` → after syncing, both hold the same single list, the later row's (data design §6).
  - "a move's note with a comma and quotes survives the round trip": the note `Sofa, "big"` reads back equal on B.
- [ ] **Step 2: Run the tests.** Command: `npx vitest run src/sync/__tests__/budgets.spec.ts`. A failure is a defect: fix it in its module, with a test there that fails without the fix.
- [ ] **Step 3: Run the gate.** It passes.
- [ ] **Step 4: Commit.** `git add -A src && git commit -m "test(budgets): sync scenarios for the budget tables"`

### Task 10: Three-years measurement and the docs sweep

**Files:**
- Modify:
  - `src/transactions/demoData.ts`: `DemoOptions.days`, default `90`, replacing the constant `DEMO_DAYS`.
  - `src/budgets/demoBudgets.ts`: `addDemoBudgets(repos, tags, accounts, today, options?: { monthsBack?: number })`, default `3`.
  - Their specs.
  - TASKS.md: "Performance follow-ups", a "Budgets, three years" group.
  - CLAUDE.md:
    - the Requirements budgets bullet: phase 1 built, data in six tables, with a link to the data design
    - the Tags bullet: one sentence on `subtreesOf`
  - `docs/plans/2026-11-10-budgets-design.md` (the docs pass on `budgets-docs` already rewrites its status line, §12 and §13, and the store's "step 2's cache table" comment; edit only what is still untrue once it has merged, and add the numbers):
    - the §12 status line: the table list is replaced by the data design
    - §13: no closed-period cache table until a measurement asks; the numbers measured

- [ ] **Step 1: Write the failing tests.**
  - demoData.spec: "spans `days` days": with `{ count: 400, days: 1095, now }`, the earliest row is 1094 or 1095 days before `now`'s date.
  - demoBudgets.spec: "starts monthsBack months back": with `monthsBack: 36` and today `2026-11-14`, Demo Food's first version is from `2023-11-01`.
- [ ] **Step 2: Run the tests; they fail. Implement; run them again; they pass.**
- [ ] **Step 3: Measure** in Chrome on a desktop, through the Playwright MCP, in a worktree with a real `npm ci` and a fresh `moneytracker` database.
  1. Seed from the page: `await (await import('/src/transactions/demoData.ts')).addDemoTransactions((await import('/src/db/init.ts')).getDatabase(), { count: 15000, days: 1095, seed: 1 })`.
  2. Time 5 saves, through the transactions store, with no budget yet. This is the baseline.
  3. Add demo budgets with `monthsBack: 36`, then reload.
  4. Take the median of 5 runs each for:
     - (a) `budgets.load()` (pinia: `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('budgets')`)
     - (b) navigating to `/budgets` until the first bar shows
     - (c) a transaction save with budgets loaded, against the baseline
     - (d) from a save to the budgets' new result
  5. Restart the review server as CLAUDE.md says.
- [ ] **Step 4: Write it down.**
  - Add the numbers to TASKS "Performance follow-ups", with the phone estimate (×3–5, as there).
  - Rule: if (b) is over 1000 ms, or (c) is more than 100 ms over the baseline, say so in the report as "a measurement asks for the closed-period cache". Build nothing.
  - Then the docs sweep: CLAUDE.md and the design lines above. Grep `in memory|in-memory|step 2` in CLAUDE.md, docs/plans/2026-11-10-budgets-design.md and `src/budgets`, and correct what step 2 made untrue.
- [ ] **Step 5: Run the gate, then commit.** `git add -A src docs CLAUDE.md TASKS.md && git commit -m "docs(budgets): three-years measurement; step 2 facts in the docs"`

---

## Calls made (for Pavel to veto)

1. The step 1 domain types and repository interfaces stay as the shape of the in-memory layer: the SQLite repositories decode each cumulative history into the version lists that the engine and the store already use, and encode them back on write, so the engine and the pages do not change because of storage.
2. The budgets store is the in-memory layer of data design §4: it already loads everything, keeps the expanded settings and writes through, so no separate layer is added; it now also loads at app start when any budget exists, and again after every sync.
3. The in-memory repositories are deleted once the SQLite ones replace them, and every test that used them runs on SQLite repositories over its own in-memory database instead.
4. Since settings versions, manual starts and page orders are no longer rows of their own, the repositories make up their ids and timestamps: the same name-based ids as in step 1 and the timestamps of the row that holds them (nothing in the app reads them).
5. A budget's history also records whether it counts (`counting: false` from an archive day), so an archived stretch is stored without losing the settings that unarchiving brings back.
6. A budget that was never placed on the Budgets page keeps an empty `place` and is listed after the placed budgets below the groups, as in step 1; a budget whose group has ended on a day is treated the same way that day.
7. The named period that a page-order change was counted from (the `period_id` that step 1's final fixes added to page orders) is stored on the history entries of the budgets and groups that change on that day, and later entries do not inherit it.
8. When the page order is read back, a leading empty order and any order equal to the one before it are dropped, so a page-order version that changes nothing on its day is not kept, and neither is its named period.
9. A budget's own manual starts are stored together with the named period they start (`{period_id, date}`), and a whole period's starts as plain dates; a start's id is name-based on the period, the budget (or "all") and the day, so adding the same start twice keeps one.
   *Note, 18 Nov (UX fixes, E5):* a start that runs one full period carries `runs` (`{date, runs}` for a whole period's, `{period_id, date, runs}` for a budget's), and adding a start on a day that has one replaces its `runs`, keeping its id (UX fixes plan call 60).
10. Moves come after transactions in the sync order, not before as the data design lists them, because a spread's move refers to its transaction.
11. A sync conflict on a `budget_counts` row is settled by the newer row and is not reported as a conflict, since the next computation rewrites the row anyway.
12. A sync download of a remote written by an app that predates migration 008 skips the budget tables it does not have instead of failing.
13. Saving a budget's settings from this period or from the next period writes only the fields that changed, so a later change of the same field still wins from its own day, and the scope pop-up names it ("A change on 1 Dec still sets 900.00 €."); "all history" still sets the field everywhere.
14. Changes to a named period's definition and to the page order keep step 1's behaviour, where a change carries into every later version, because they are rarer and a page-order edit cannot be split into fields.
15. The tag subtree cache lives in `src/tags/subtrees.ts`, is built once per tags array and is exposed by the tags store; the Transactions filter keeps counting live sub-tags only, while budget rules keep counting deleted sub-tags and merged tags.
16. `budget_counts` lists each budget once per transaction: as counted when it counted any part, otherwise as not counted with the reason from its first part ("left_out", "kept_out" or "once"); both lists are sorted by budget id, so reordering the page alone rewrites nothing.
17. `budget_counts` is kept right by comparing the engine's placements with the stored rows after every computation and writing only the rows that differ, instead of working out which dates a change affects; the same check after each load covers sync merges, tag merges and demo data.
18. A transaction write computes its counts from the budgets as last loaded, inside its own database transaction; when that fails or the budgets are not loaded yet, the transaction is still saved and the next check writes its counts.
19. Deleting a transaction empties its `budget_counts` row instead of deleting the row.
20. An account cannot be deleted while any history entry of any budget names it in a rule or as an account money goes into, or while any named period's salary rule names it; archived budgets count too.
21. Archiving and unarchiving write the settings and the archived mark in one update of the budget row.
22. "Keep history" on a tag edit is first planned in full (the copy's id, the note, every widened rule) and then written in one database transaction together with the tag changes.
23. Demo budgets now persist in the database; the three-years dataset is reachable only from the browser console, for the measurement.
24. No closed-period cache table is built; the three-years measurement reports whether one is needed (the Budgets page taking over 1 second, or a transaction save slowed by more than 100 ms, on a desktop). Measured 15 Nov with 15,000 transactions over three years: the app opened on the Budgets page showed its first bar in 0.8–0.9 s (~0.5 s without a load race that shows the empty page first) and a save took 41 ms against 22 ms with no budget, so none is needed; the numbers, the phone estimate and what else the measurement found are in TASKS.md "Performance follow-ups".
25. Fields in a budget's history that this app does not know are kept through reading and writing, so settings added by a newer app survive an edit from an older one.
26. A budget history that cannot be read stops the budgets from loading, with a message naming the budget, rather than leaving that budget out.
27. Besides the primary keys, the budget tables get no index, and the only foreign keys are those of moves and overrides (to budgets and transactions) and of counts (to the transaction).
28. A write that changes nothing writes nothing, including archiving a budget that is already archived.
29. The flip side of call 25: a budget whose first history entry lacks a known field cannot be read. A settings field added later must therefore come with a default for older histories (or a rewrite of them), or every budget stops loading.
30. A budget in a stretch with no named period, archived or not, shows its settings, and opens its form, as they are on the date shown, and counts each transaction by the settings in effect on that transaction's own counting day, later-dated ones included; its limit, kind of limit, currency, prorating, pace and carry-over are still those of its latest version. *(Changed during the build: the plan said "like any other period with no end"; the coordinator ruled that it holds for a stretch with no named period, and that each row counts by its own day's settings.)*
31. A budget version or a period definition follows its period's actual start only when it was saved from a choice that names a period's start: from this or the next period on, this period only, dropping this period, stopping at the next, or unarchiving from a period's start. "Stop today", "unarchive today", a start date, and the copy that keeps an old definition for earlier days all stay on their own day.
32. That marker is stored in the history entry as `follows: true` and never passed on to later entries, and a changed marker alone counts as a change to the row.
33. Settings changes within a stretch keep landing at their named period's nearest start (call 47), marked or not, because every one of them comes from a period-relative choice.
34. On a budget created on or after an expected payday whose salary has not come yet, "from the next period", "this period only" and "stop at the next" are refused with a message that names both days and the choice to make instead.
35. A tag merge, and the sync repair after one, also moves a journey period to the journey it was merged into, as it moves the tags in rules: a merged journey has no dates of its own, so the period would otherwise end.
36. Moving a budget's start earlier carries its first place on the page back with it, as it carries its first settings: a new budget placed from the start of the period holding today keeps that place when its start moves to that day. *(Narrowed by call 51: no further back than the start of the budget's period holding today, and not at all from a start in a period now closed, unless asked.)*
37. When two choices that each name a period's start save a version on the same day, the stored version keeps its marker; a literal choice (stop counting today, unarchive today, "from today on") always writes its day unmarked, whatever version it replaces there. *(ruled during the build)*
38. "From today on", which a budget with no period offers instead of "from this period on", names a literal day: its version is unmarked and stays on that day. *(ruled during the build)*
39. A marked version keeps the day it was saved on only while the period start it follows is an estimate; once the salary has come, the store writes it at the period's actual start, still marked. *(ruled during the build)*
40. What the store shows and checks reads the engine's effective versions: the settings on a day (`settingsAt`), the count-in guard (`countingSettingsOf`), a spread, and the budgets using a named period (`budgetsUsing`); the stored versions (`settingsInputs`) are read only to write. *(ruled during the build)*
41. The scope pop-up's note about a later change shows its amounts through the app's money display, so Hide amounts hides them. *(ruled during the build)*
42. A later change whose value equals the new value is left out of the scope pop-up's note and dropped by the save. *(ruled during the build)*
43. A page-order write rebuilds each group's history from the four fields this app knows (place, inside, below, ended), unlike a budget's history (call 25): a field added to group histories later must come with a migration. *(ruled during the build)*
44. The tag and account repositories' tests run every migration, since a tag merge and an account delete read the budget tables. *(ruled during the build)*
45. A new budget's first place on the page folds into its first history entry, from its own start day rather than from the start of the period holding today: it counts nothing before its start, so no group keeps out anything differently. *(ruled during the build)*
46. The counts check after a save always rewrites the row that save's counter wrote, whatever the stored copy says: a tag created in the same save is unknown to the counter until the tags are read again. *(ruled during the build)*
47. `main.ts` imports the budgets store dynamically after the app mounts, so the store and its engine stay out of the first bundle. *(ruled during the build)* Since call 52, only once the page the app opened on has shown its content.
48. A counts check never writes a row for a transaction the store has not read: a row a save stored waits for a read of the transactions started after that save, and `TransactionsRepository.deletedIds()` tells a deleted transaction, whose row is emptied, from one not read yet. *(ruled during the build)* Since call 54 the counts repository's `deletedTransactionIds()` does, for the deleted transactions that have a row.
49. The sync orchestrator tells its caller each time a merge is committed to the local database (an optional `SyncDeps.onMerged()`), and the Settings page reads the data again (`afterSync`) once for every sync that succeeded or merged: after a success from the `try` block, and from `finally` only when a merge landed and `afterSync` has not run since, so also when the upload fails after a merge or loses to an upload by a newer app. *(ruled during the build; corrected in the final fix wave: it said "from `finally`" for both)*
50. The demo transactions pin their oldest past row to the first moment of their span, so the rows cover all of the `days` days (the default 90 included) whatever the seed. *(ruled during the build)*
51. Moving a budget's start earlier moves what the budget itself counts back to the new start, but its place on the page never goes back before the start of the budget's period holding today (the floor a new budget is placed from, step 1 pages review P1; today itself with no named period), and never moves later: from a start in a period now closed the place stays on that start. That floor is the budget's own period, so when budgets below its group have shorter periods, the group can still keep money out of one of their closed periods unasked: with today 14 Nov, Food (weekly) in group Below with 10 € on 4 Nov, and Groceries (monthly) in group Top placed from 1 Nov, Edit Groceries to Start 1 Nov and Save asks nothing, and Food's closed week 2-8 Nov goes from 10 to 0 (the same for a new budget started on 1 Nov, since step 1); see call 57. When the budget is in a group on its start and the new start is before the day its place stays from, the budget form first asks, as for a new budget: from this period on (the default) keeps the place there; all history, after typing "rewrite history", places it from the new start. Nothing is saved before a choice is picked, and a settings change in the same save asks its own scope next. *(ruled during the build; refined after the fix wave's report: the first wording kept the place from the start of the period that held the old start, which reached into a closed period when that period had ended)*
52. The budgets store runs one load at a time: a load asked while one runs joins it when it is a page entered; a caller after a write that load may not have read (a tag merge, keep history, a sync merge, demo data, or a write of its own) does not join it but waits for it and then runs one more load, which every such caller meanwhile shares *(refined after the fix wave's report)*. The store is marked loaded only once every list holds a read that no later read overtook, a list a write read again meanwhile being read again first, so a Budgets page never shows its empty state, or a budget's page "This budget is not there.", while budgets exist. The startup's load waits until the page the app opened on has shown its content (the Transactions page holds it until its first rows are on screen; any other page once it has mounted), joins a Budgets page's load in flight, and reads nothing once the store is loaded. *(ruled during the build)*
53. A counts check writes its `budget_counts` rows 500 at a time, each batch in a database transaction of its own (one read of the rows that differ, then one upsert), so a save waits for one batch, not for the whole write; the store's copy of the stored rows is updated batch by batch, and the database itself leaves an equal row unwritten, so a stale copy after overlapping loads writes nothing that is already right. *(ruled during the build)*
54. The deleted transactions a counts check tells from those not read yet are only those with a `budget_counts` row, the only ones it could write (a deleted transaction with no row needs none): they are read as the counts rows minus the live transactions, each side through a covering index, instead of scanning the transactions table on every load and save. No schema change. *(ruled during the build)*
55. A reorder of the Budgets page is an edit of every budget it moves: each moved budget's row is stamped, so across devices it wins or loses whole-row against another device's edits of that budget (a limit changed on another phone in the same window included), budget by budget, and two budgets can end up on one place (ties go by id). This follows from data design §1 and §3 (whole-row merges, the place a budget field). *(found during the build)* Left for Pavel's call.
    *Note, 13 Dec 2026:* decided, Pavel 2026-12-13: "Yeah, budget order is crucial for the spending rules. It's all-or-nothing. I suggest we leave it as is – both devices sync the same data in fullest, not a diff." The call stands as built (MTKR-112).
56. "Keep history" can end up half-applied across devices: phone A's widened rule can lose to phone B's later save of the same budget while the copied tag and the archived old tag survive, so transactions tagged with the copy stop counting in that budget from that period on, and no repair restores the rule (the old tag is archived, not merged). A per-row merge cannot keep that cross-table write together; keeping it would need a decision such as widening again after a merge while an archived "kept history" tag is still the only one a rule names. *(found during the build)* Left for Pavel's call.
    *Note, 13 Dec 2026:* decided, Pavel 2026-12-13: "Hmm. Let's keep as-is, but will review in v1.1" (MTKR-113). The call stands as built; the v1.1 review is a ticket of its own (see the budgets epic, MTKR-9).
57. Which floor a budget's group place gets when budgets below have shorter periods is open: the moved (or new) budget's own period holding today (as built, calls 51 and step 1 P1), which can reach into a closed period of a budget below with shorter periods unasked, the latest such start among the budgets the group keeps money out of, or always asking when a budget below has shorter periods. *(found in the final re-review)* Left for Pavel's call.
    *Decided, Pavel 2026-12-14 (MTKR-183): settled as his earlier `dep-group-start` pick A, no change to the rule. His note: "Just make sure to show to user why we are forcing them type \"rewrite history\" there"; and, widening it: "Actually, please make sure that we have this explanation everywhere on the \"rewrite history\" calls." Built as BUDGET-05.10.*
