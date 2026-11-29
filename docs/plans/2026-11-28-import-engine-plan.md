# Import, part 1: the engine — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Read every Revolut source (the CSV, the account PDF and the per-pocket savings statement), each alone or together, keep the review on the device, classify every line against the table of lines and the transactions already in the app, guess what new lines are, and commit an import (create or add to transactions, record every line with its decision), so that the page (part 2) only draws what the import store gives.

**Architecture:** A new migration `010_import` (after corrections' `009_balance_corrections`) adds two synced tables (`import_lines` with its decision log, `import_rules`); the review's three staging tables live in a second SQLite database on the device, never synced, hashed, merged or uploaded (Task 2); `transactions.transaction_at_source` and `merchant_details.is_online` go into `002_domain_schema.ts`, which creates those tables (nothing is live yet, so migrations are edited in place). Pure modules in `src/import/` parse files into one line shape (PDF parsers through one shared date and number module), rank the app's accounts for each part of a file, compute line keys and the bridges between sources of one account, pair own transfers, match lines to transactions under one tolerance module, guess from rules and the memory, and turn each Revolut line type into a proposed transaction. `buildReview` puts them together over a snapshot the store reads. A bulk write path on `TransactionsRepository` commits in even batches. The Pinia store `useImportStore` is write-through over the staging tables.

**Tech Stack:** Vue 3 + TypeScript, Pinia, wa-sqlite (tests use the in-memory `Database`), PapaParse (lazy, as `csvCodec.ts` loads it), `pdfjs-dist` 6.5.438 and `@photostructure/tz-lookup` 11.8.0 (both new, lazy, precached), Vitest.

**Spec:** [2026-11-28-import-design.md](2026-11-28-import-design.md) as revised on 29 Nov 2026 with both review rounds (binding; its header lists where Pavel's answers override the [mockup](2026-11-28-import-mockup.html)), and Pavel's words in the [Q&A record](2026-11-28-import-decisions.md), "Review page, round 1" and "Context page, round 2". Balance corrections are merged (`docs/plans/2026-11-29-balance-corrections-design.md`; `TransactionsRepository.convertIncomeToCorrection`). The sample layouts: the analysis report of Pavel's statements, which the manager pastes into each brief; it lives outside the repository and is never committed, since it names the sample files and cards' last four digits. Read the design and your task's files before you start; this plan does not repeat them. The page plan, [2026-11-28-import-page-plan.md](2026-11-28-import-page-plan.md), consumes Task 19's store.

## How this plan runs

Pavel (29 Nov 2026): "Subagent driven – and multilayered. `budget-import-brainstormer` will start `budget-import-manager-{1..N}` one by one when these will run out of context (>80% used). And `budget-import-manager-*` will spawn as much subagents in parallel as possible to implement those tasks."

- **Layers.** `budget-import-brainstormer` holds the design and talks to Pavel. It starts one manager at a time, `budget-import-manager-1`, then `-2`, … A manager runs the plans: for each task an implementer subagent in its own worktree, then a reviewer subagent on the result, and every task of a wave at once.
- **Waves** (tasks in one wave touch disjoint files; a wave starts when the one before is merged):
  - Wave 1: Task 1.
  - Wave 2: Tasks 2, 3, 4, 5, 6, 8; Task 5 is merged last.
  - Wave 3: Tasks 7, 9, 10, 11, 12, 13, 14, 15, 16; Task 15 is merged last.
  - Wave 4: Task 17. Wave 5: Task 18. Wave 6: Task 19.
  - Wave 7: Tasks 20 and 22 at once; Task 21 once Task 20 is merged (its end-to-end test undoes an import), beside Task 22.
  - The page plan starts after wave 6 and runs beside wave 7 (its file map is disjoint from Tasks 20–22); its P6 and P7 wait for Task 20. Its P14 (Android's "Send to") edits `vite.config.ts`, `precache.config.json`, `scripts/check-precache.mjs` (Task 5's, merged long before) and `public/`, which no task of wave 7 touches.
- **Worktrees.** One per task, branched from `import` when its wave starts, merged back by the manager after review. Never push, never touch `main`.
  ```bash
  cd /Users/pavel.maminov/work/playground/moneytracker
  git worktree add .claude/worktrees/import-<slug> -b import-<slug> import
  ln -s ../../../node_modules .claude/worktrees/import-<slug>/node_modules
  ```
  A task that adds a dependency (Tasks 5 and 15) gets a `node_modules` of its own instead (`rm node_modules && npm ci`, then the install). The manager merges it last in its wave and then runs `npm ci` in the main checkout, so later worktrees' symlinks see the package, but only once no worktree of that wave is still working: `npm ci` first deletes `node_modules`, from under every sibling's symlink. No sibling needs the new packages: Task 8 does not import `pdfText.ts`, and Tasks 9 and 10 take `TextRun` from the contract.
- **The gate** before a merge, in the task's worktree: `npm run lint && npm run type-check -- --force && npm run test:unit -- --run && npm run build` (from Task 5 on, `npm run build` ends with the precache check: the size limit always, and the files `precache.config.json`'s `mustList` names, which page Task P1 fills once the Import page makes them reachable). `--force` because the symlinked `node_modules` shares `vue-tsc`'s build info between worktrees. The manager runs the gate again on `import` after each merge. A single-file run (`npx vitest run <path>`) is for iterating only.
- **Claude's calls.** Pavel answered every provisional call in round 2. Two steps still rest on Claude's own calls, marked "(Claude's call: <call>)": identifiers kept as rules, and the zone from a row's coordinates (asked in chat, no answer yet). They are built as written; before dispatching such a task the manager asks the brainstormer whether Pavel has answered since and adjusts the step.
- **Handover.** When a manager's context passes 80 % or the plans are done, it starts no new task, waits for the tasks in flight (or records where they stand), and writes `.superpowers/sdd/2026-11-28-import/handover-<k>.md` (git-ignored by `.git/info/exclude`):
  1. done tasks, each with its merge commit on `import`;
  2. tasks in flight: worktree, branch, last state, what is left;
  3. open calls: Claude's calls Pavel answered since and the steps they changed; "Calls made while building" entries waiting for a ruling; review findings not fixed yet;
  4. the branch state: `import`'s head, the gate's last result there, any uncommitted file;
  5. next: the wave and the tasks to start;
  6. lessons: what bit (a flaky test, a tool, a convention).
  It then tells the brainstormer, which starts manager k + 1 with the note's path. A new manager reads this plan, the page plan, the design and the newest handover note before anything else.
- **Reports.** Each implementer reports the checks it ran and their results ("not run" when one could not run), the TASKS.md lines its work completes (only the manager edits TASKS.md), and every call it made that this plan does not; implementers never edit the plan files, and the manager adds the calls to "Calls made while building" below after the merge.
- **Shared files in a wave with siblings.** Tasks of one wave are merged one after another, so:
  - **CLAUDE.md:** a task with siblings in its wave does not edit it. Its report gives the exact CLAUDE.md text its facts need, with the section, and the manager writes it after the wave's merges. A task alone in its wave (Tasks 17, 18, 19; page Task P1) edits CLAUDE.md itself, and Task 22 does the final docs pass.
  - **The contract `src/import/types.ts`:** a task with siblings in its wave adds no types to it; its new types stay in its own module and are exported from there. Only a task alone in its wave (Tasks 17, 18, 19) edits the contract.
- **Commits** end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Before the first task** the manager commits the design files and both plans on `import`, so every worktree has them.
- **Fixtures.** Every value is made up, in the samples' exact layouts; never copy a value from `report-samples/`. Task 1 creates `src/import/__tests__/fixtures.ts` (`line(over)`, `eur(cents)`, `stagedFile(over)`); Task 8 adds `csvFixtures.ts`, Task 5 `runFixtures.ts`, so parallel tasks never edit one fixture file. Tags come from `tag()` (`src/tags/__tests__/fixtures.ts`), databases from `newMigratedDb()` and `seedAccount` / `seedTag` / `seedTransaction` (`src/sync/__tests__/helpers.ts`). Bare ids in the snippets are shorthand for `asShortId` / `asUuid`.

## Global Constraints

- No server: files are read in the browser, and every part of the import works offline from the first visit, pdf.js included (design §3, §12).
- Migrations are edited in place while nothing is live (CLAUDE.md's development clause; Pavel: "since there is nothing live yet, we can change the existing migrations, that's not a problem yet."): the two new columns go into `002_domain_schema.ts`, the import's tables into one new migration, `010_import.ts`. After a migration is edited in place, the local IndexedDB, the Playwright browser's `moneytracker` database and any test remote are reset (design §3).
- No AI reading of any file (Pavel: "Not multimodal-AI-imported, not yet."), no masking of the raw lines (Pavel: "do not mask data – I'll keep my repo private."), no summing of lines: one statement line is one transaction (Pavel: "One entry in a report must match to one transaction exactly.").
- Nothing is written to synced tables before Import (design §5 step 4); the review lives in the staging database, a second SQLite database persisted on the device in its own IndexedDB database (`moneytracker-import`), so staged files never leave the device: not in a sync, a hash, a merge or a SQLite-blob upload (design §6.3; Pavel, 2026-11-29: "it'll be nice to have the data temporarily stored on the device"). No transaction spans the two databases (no ATTACH): a commit writes the app's database first, then clears the committed lines from staging.
- Statement files stay on the device (design §12.1; Pavel, 2026-11-29): every dropped or received file keeps its bytes in the staging database after Import, until Pavel removes it, and can be downloaded again byte for byte under its original name. A commit clears staged lines and marks the file imported; it never deletes a file.
- SQLite conventions (CLAUDE.md): affinity types only; `_utc` instants; `_local` + `_zone` moments; money as `_value` / `_scale` / `_currency`; JSON columns `CHECK (json_valid(col))`; flags `INTEGER NOT NULL DEFAULT 0 CHECK (col IN (0, 1))`; sync columns on synced tables; foreign keys `ON DELETE RESTRICT`; a migration's `up` starts with a statement keyword.
- Every synced table is in `SYNC_TABLES` (parents before children) and `SYNC_COLUMNS`; `ROWS_PER_CSV_FILE` never changes.
- Database transactions stay short and never await the network or a lazy `import()`; inside one, only `tx` is used.
- A transaction keeps at least one category part, and each side's parts add up exactly to that side's amount (`transactionRules.ts`).
- Matching does not learn: a fixed score only breaks ties, every number it uses lives in the tolerance module (design §8.6), and every decision is kept in the decision log (design §6.1).
- "Import all as is" creates only complete transactions (Pavel: "I want only valid transactions to be created via "Import all as is"").
- A line that adds to a row only fills what the row lacks, and makes its time more precise; it never changes amounts, categories, account, place or note unless Pavel picks "Use the bank's amount" or "Pick one of my rows…", or the fee rule of §9.3 applies (the fee goes into its own part; a row holding the price without the fee gets the fee part, call 5) (design §9.3). "Edited since" compares only the fields a line wrote (design §9.7).
- The import never creates a merchant by itself (design §10).
- The screen's words are Pavel's: "Adds to your row", "Two separate transactions", "Ignore", "Default:" (never "If ticked:"), "Pick one of my rows…", "Combine into one"; internal state names (`joined`, `skipped`) stay in the database only (design §9.1, §9.2).
- Stores are write-through: a failed write leaves the state as it was.
- Tests must catch the bug: for a test written after its code, undo the code, see the assertion fail, restore it. Never loosen an assertion.
- Knowledge files hold checked facts; a task that changes a fact written in `docs/` or `src/` comments updates every copy in the same commit. A fact written in CLAUDE.md: a task with siblings in its wave gives the exact new CLAUDE.md text in its report and the manager writes it after the wave's merges; a task alone in its wave updates CLAUDE.md in its own commit ("How this plan runs").

## Review Focus

1. **Sources of one account that overlap** (two CSV exports, a CSV then its PDF, a PDF then its CSV, a savings statement beside them) add each line once and only add what the earlier source lacked: Task 11, "a PDF line finds its CSV line recorded earlier through the bridge" and "a second export after the first adds only its new lines"; Task 21, "a PDF imported after its CSV adds nothing and brings the paid amounts".
2. **Two equal small payments seconds apart, both typed by hand,** pair with their own rows in time order; neither is dropped and neither row is claimed twice: Task 14, "pairs twins in time order".
3. **"Import all as is" over lines the memory cannot place** creates no transaction without a category; they stay waiting until ticked: Task 17, "Import all as is leaves an incomplete line"; Task 19, "Import all as is creates only complete transactions".
4. **A batch that fails halfway through a long import** leaves the earlier batches written and every other line staged, and no line is recorded without its transaction: Task 18, "a refused batch keeps the earlier batches and stages the rest".
5. **A line whose transaction Pavel deleted, imported again by hand,** brings the same transaction back instead of failing on its id: Task 7, "a create on a deleted id revives it"; Task 18, "importing a line again revives its deleted transaction".
6. **A file stays on the device after Import** and downloads byte for byte under its name, until Pavel removes it: Task 18, "the commit keeps the file on the device, marked imported"; Task 19, "keeps an imported file on the device and downloads it byte for byte under its name"; Task 21, "a file is still listed and downloadable after Import".

## File map

| File | Task | Responsibility |
|---|---|---|
| `src/db/migrations/002_domain_schema.ts` (two columns), `010_import.ts`, `index.ts`; `src/db/__tests__/importSchema.spec.ts`; `src/db/types.ts` (import rows); `src/db/repositories/TransactionsRepository.ts` (exports `rowToTransaction` and `TransactionRow`); `src/import/types.ts`; `src/import/__tests__/fixtures.ts`; `src/sync/syncTables.ts`, `syncColumns.ts`; CLAUDE.md | 1 | Tables and columns, the contract, sync registration |
| `src/db/repositories/Import{Lines,Rules,Staging}Repository.ts`, `src/db/init.ts`, `src/db/tagReferences.ts`; the staging database: `src/db/Database.ts` (its IndexedDB name option), `src/db/migrations/staging/` (`STAGING_MIGRATIONS`), `src/db/migrations/010_import.ts` (staged tables out), `src/db/__tests__/importSchema.spec.ts`, `stagingSchema.spec.ts`, `src/sync/syncTables.ts` (comment) | 2 | Reading and writing the import tables; rules' tags follow merges; the staging database, which keeps each file's bytes after Import |
| `src/db/types.ts` (`Transaction`, `TagDetailValues`), `TransactionsRepository.ts` (the column only), `TagDetailsRepository.ts`, `TagsRepository.ts` (merge conflicts), `src/transactions/draft.ts` | 3 | Where a time came from; online merchants |
| `src/import/parse/{dates,numbers,months}.ts` | 4 | One date and number module for every PDF parser |
| `src/import/pdfText.ts`, `src/import/__tests__/runFixtures.ts`, `package.json`, `vite.config.ts`, `precache.config.json`, `scripts/check-precache.mjs` (+ `scripts/__tests__/check-precache.spec.ts`) | 5 | pdf.js, offline, and the precache check |
| `src/db/LocalMoment.ts`, `src/import/tolerances.ts`, `src/import/textMatch.ts` | 6 | Instants with seconds; every tolerance and weight in one place; the bank text's match form |
| `TransactionsRepository.ts` (bulk path, reads, search), `src/db/balances.ts`, `src/stores/transactions.ts`, `src/components/budgets/CountInDialog.vue` (its search's copy of `descriptions()`, as built) | 7 | The bulk write path and the reads the import needs |
| `src/import/revolutCsv.ts`, `src/import/detect.ts`, `src/import/__tests__/csvFixtures.ts` | 8 | The Revolut CSV; the format registry |
| `src/import/revolutPdf.ts`; `src/import/revolutCsv.ts` (exports `POCKET_PRODUCTS`, as built) | 9 | The Revolut account PDF, alone |
| `src/import/revolutSavings.ts` | 10 | The Revolut savings statement |
| `src/import/keys.ts`, `src/import/bridges.ts`, `src/import/decimals.ts`; `src/import/tolerances.ts` (`pendingDays`) (as built) | 11 | Line keys, occurrences, bridges between sources, lookups in the table of lines |
| `src/import/accounts.ts`, `src/import/parts.ts`, `src/import/balanceModels.ts` | 12 | The shared account ranking, the parts of a file, balance models per format |
| `src/import/pairs.ts` | 13 | Own transfers, identifier evidence, the lone first leg |
| `src/import/match.ts`; `src/import/tolerances.ts` (`typedMinuteSeconds`, as built) | 14 | Matching lines to transactions, one-to-one |
| `src/import/memory.ts`, `src/import/zones.ts`, `package.json`, `vite.config.ts`; `src/import/tolerances.ts` (`memory`, as built) | 15 | Guesses; the zone of a new transaction |
| `src/import/revolutPlan.ts`, `src/import/autoSummary.ts`, `src/transactions/autoNote.ts`; `src/import/types.ts` (`Missing` gains `rate`, the one word the review allowed, as built) | 16 | Each Revolut line as a transaction; completeness; the summary |
| `src/import/review.ts`, `src/import/balanceCheck.ts`, `src/import/__tests__/reviewFixtures.ts`, `src/import/detect.ts` (registry wiring, the PDF branch of `readStatement`), `src/import/types.ts` (`BalanceCheck.ignored`; the comment that a PDF line's fee is in `pdf.fee`; whatever a line missing `rate` needs), `src/import/revolutPlan.ts` (exports `feeOf`) | 17 | The review |
| `src/import/commitPlan.ts`, `src/import/commit.ts`, `src/import/decisionLog.ts`; `src/db/uuid.ts` (the time-ordered deterministic id), `src/import/keys.ts` (`importTransactionId`), `src/sync/csvCodec.ts` and `src/sync/GitHubCsvBackend.ts` (comments); CLAUDE.md | 18 | Committing in even batches, with the decision log |
| `src/stores/importReview.ts`, `src/import/saveFile.ts` (Download's save), `src/components/budgets/__tests__/dbInitMock.ts` (the import and correction getters) | 19 | `useImportStore`, with the files kept on the device and the files another app shares |
| `src/import/undo.ts`, `src/import/commit.ts` (the undo record), `src/stores/importReview.ts` (undo) | 20 | Undo of an import |
| `src/import/__tests__/endToEnd.spec.ts`, `src/sync/__tests__/import.spec.ts` | 21 | Headless end to end; sync scenarios |
| `src/import/__tests__/revolut.samples.spec.ts`, `vitest.samples.config.ts`, `vitest.config.ts`, `package.json` (script), CLAUDE.md | 22 | The local check over the real files; docs |

---

## Wave 1

### Task 1: Tables, columns, the contract and sync registration

**Files:**
- Create: `src/db/migrations/010_import.ts`, `src/import/types.ts`, `src/import/__tests__/fixtures.ts`, `src/db/__tests__/importSchema.spec.ts`.
- Modify: `src/db/migrations/002_domain_schema.ts` (two columns, in place), `src/db/migrations/index.ts`, `src/db/types.ts` (the import row types only), `src/db/repositories/TransactionsRepository.ts` (exports `rowToTransaction` and `TransactionRow`, the `export` keyword only), `src/sync/syncTables.ts`, `src/sync/syncColumns.ts`, CLAUDE.md ("Workflow", "Per-device state", "Sync columns on every domain table", "Sync tables").
- Tests: `src/sync/__tests__/syncTables.spec.ts`, `hashDatabase.spec.ts`, `mergeDatabases.spec.ts`, `csvCodec.spec.ts`, `GitHubCsvBackend.spec.ts`, `src/db/__tests__/balanceCorrectionsSchema.spec.ts` (its version pin), `domainSchema.spec.ts`. `syncColumns.spec.ts` covers the descriptors by itself.

**Schema.** `010_import` (column order = `SYNC_COLUMNS` order; synced tables end with `created_at_utc TEXT NOT NULL, updated_at_utc TEXT NOT NULL, deleted_at_utc TEXT`):

| Table | Columns |
|---|---|
| `import_lines` (synced) | `id TEXT PRIMARY KEY` (UUIDv5, `importLineId`), `source TEXT NOT NULL`, `account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT`, `line_key TEXT NOT NULL`, `occurrence INTEGER NOT NULL CHECK (occurrence >= 1)`, `line_at_utc TEXT NOT NULL` (the line's bank moment), `state TEXT NOT NULL CHECK (state IN ('imported','joined','skipped','pending','replaced'))`, `replaced_by TEXT REFERENCES import_lines(id) ON DELETE RESTRICT`, `transaction_id TEXT REFERENCES transactions(id) ON DELETE RESTRICT`, `text_match TEXT NOT NULL`, `kind TEXT NOT NULL`, `raw TEXT NOT NULL CHECK (json_valid(raw))`, `written TEXT CHECK (json_valid(written))`, `decision TEXT CHECK (json_valid(decision))`; `CHECK ((state = 'skipped') = (transaction_id IS NULL))`, `CHECK ((state = 'replaced') = (replaced_by IS NOT NULL))` |
| `import_rules` (synced) | `id TEXT PRIMARY KEY` (UUIDv5, `ruleId`), `source TEXT` (NULL = any), `account_id TEXT REFERENCES accounts(id) ON DELETE RESTRICT` (NULL = any), `pattern TEXT NOT NULL CHECK (json_valid(pattern))`, `outcome TEXT NOT NULL CHECK (json_valid(outcome))` |
| `import_staged_files` (device-local) | `id TEXT PRIMARY KEY` (UUIDv7), `name TEXT NOT NULL`, `format TEXT NOT NULL`, `content_hash TEXT NOT NULL UNIQUE`, `added_at_utc TEXT NOT NULL`, `zone TEXT NOT NULL`, `zone_source TEXT NOT NULL CHECK (zone_source IN ('default','overlap','typed'))`, `answers TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(answers))`, `hints TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(hints))`, `linked_to TEXT`, `note TEXT`, `content BLOB` (the PDF's bytes, kept only for the dialog's crop, page plan Task P12) |
| `import_staged_lines` (device-local) | `ref TEXT PRIMARY KEY` (`<file id>:<position>`), `file_id TEXT NOT NULL REFERENCES import_staged_files(id) ON DELETE RESTRICT`, `position INTEGER NOT NULL`, `line TEXT NOT NULL CHECK (json_valid(line))`, `choice TEXT CHECK (json_valid(choice))` |
| `import_staged_values` (device-local) | `key TEXT PRIMARY KEY`, `value TEXT NOT NULL CHECK (json_valid(value))` |

Indexes: `import_lines(source, account_id, line_key)`, `import_lines(text_match)`, `import_lines(transaction_id)`, `import_lines(account_id, line_at_utc)`. Every column carries its comment, as `008_budgets.ts` does. Every foreign key is `ON DELETE RESTRICT` (CLAUDE.md, design §6.1), the staged line's file included, so removing a staged file deletes its staged lines first (Task 2). As built, 010 also holds the three `import_staged_*` tables; Task 2 moves them to the staging database (Pavel, 2026-11-29: staged files never leave the device), where the file table keeps its period and an imported marker, and every file's bytes sit in a fourth table, `import_staged_contents` (design §12.1, §6.3).

In `002_domain_schema.ts`, edited in place (design §6.6):
- `transactions` gains `transaction_at_source TEXT CHECK (transaction_at_source IS NULL OR transaction_at_source IN ('typed','now','bank','receipt'))` right after `transaction_at_zone` — NULL = unknown (a row saved before the dialog set it, or demo data).
- `merchant_details` gains `is_online INTEGER NOT NULL DEFAULT 0 CHECK (is_online IN (0, 1))` right after `auto_match`.

`SYNC_TABLES` gains, after `balance_corrections` (so after `accounts` and `transactions`) and directly before `budget_periods`: `import_lines`, then `import_rules`; every existing table keeps its place. `SYNC_COLUMNS.transactions` and `.merchant_details` gain the new columns at those places.

**Interfaces:**
- Produces, in `src/db/types.ts`:
  ```ts
  export type ImportLineState = 'imported' | 'joined' | 'skipped' | 'pending' | 'replaced' // internal; the screen says "Adds to your row", "Ignored"
  export interface ImportLine {
    id: UUID; source: string; account_id: ShortId; line_key: string; occurrence: number; line_at_utc: Date
    state: ImportLineState; replaced_by: UUID | null; transaction_id: UUID | null
    text_match: string; kind: string; raw: Record<string, unknown>
    written: Record<string, unknown> | null // the transactions columns this line wrote, and their values
    decision: DecisionLog | null
    created_at_utc: Date; updated_at_utc: Date; deleted_at_utc: Date | null
  }
  export type ImportRulePattern =
    | { type: 'part'; part: string } // a part of a file (`PartKey`) → an account, or ignore
    | { type: 'text'; text: string; prefix: boolean; kind: string | null; sign: 1 | -1 | null }
    | { type: 'identifier'; identifier: string } // a masked card (`****1234`) or an IBAN → one of Pavel's accounts (Claude's call: identifiers kept as rules, design §6.2)
    | { type: 'cash'; currency: string } | { type: 'fee' } | { type: 'tax' }
    | { type: 'card'; card: string } // a top-up from an external card → the paying account
  export interface ImportRuleOutcome { account_id?: ShortId; ignore?: true; merchant_id?: ShortId | null; category_id?: ShortId; other_account_id?: ShortId }
  export interface ImportRule { id: UUID; source: string | null; account_id: ShortId | null; pattern: ImportRulePattern; outcome: ImportRuleOutcome; created_at_utc: Date; updated_at_utc: Date; deleted_at_utc: Date | null }
  ```
- Produces, `src/import/types.ts` (the contract every later task uses; a task with siblings in its wave adds no types to it and keeps its new types in its own module; only a task alone in its wave (Tasks 17, 18, 19) extends it, in its own commit, and says so in the report):
  ```ts
  export type ImportSource = 'revolut-csv' | 'revolut-pdf' | 'revolut-savings-pdf'
  export type FileFormat = ImportSource | 'unknown'
  export const STATEMENT_SOURCES: readonly ImportSource[] // all three: one statement family per account (design §7)
  export type LineKind = 'card_payment' | 'card_refund' | 'rev_payment' | 'transfer' | 'top_up' | 'card_top_up' | 'interest' | 'atm' | 'charge' | 'other'
  export type BankState = 'completed' | 'pending' | 'reverted'
  export type BalanceModel = 'per_line' | 'shared_by_pockets' | 'per_pocket' | 'none' // declared by each format per product (design §11.2)
  export interface AccountHints { iban: string | null; card: string | null; currency: string | null; file_name: string; pockets: string[]; first_balance: MoneyAmount | null }
  export interface PdfExtras {
    purchase: MoneyAmount | null; rate: string | null; to: string | null; city: string | null
    card: string | null; reference: string | null; iban: string | null; fee: MoneyAmount | null
    area: { page: number; top: number; bottom: number } | null // where the row sits, for the dialog's crop
  }
  export interface ParsedLine {
    source: ImportSource; position: number; product: string; currency: string
    pocket: string | null // the pocket a Deposit or Savings line names in its text; a savings statement line: its pocket
    started: string | null; completed: string | null // 'YYYY-MM-DD HH:MM:SS' as written (CSV); null otherwise
    date: string | null // a PDF line's 'YYYY-MM-DD': the booking date, or the start date in Pending and Reverted
    amount: MoneyAmount // CSV: Amount, signed; PDF: the account side, signed by its column
    fee: MoneyAmount; balance: MoneyAmount | null
    kind: LineKind; type: string; state: BankState; text: string
    pdf: PdfExtras | null; raw: Record<string, string>
  }
  export interface TextRun { page: number; x: number; y: number; size: number; width: number; text: string } // a run of text on a PDF page, as pdf.js places it, in PDF units, y up: what the PDF parsers read (Task 5's `extractRuns` makes them; Task 8's `FormatReader` takes them; Tasks 9 and 10 read them)
  export interface ParsedFile { format: FileFormat; lines: ParsedLine[]; note: string | null; period: { from: string; to: string } | null; hints: AccountHints; balance_models: Record<string, BalanceModel> }
  export type PartKey = string // `${source}|${product}|${currency}|${pocket ?? ''}`
  export type PartAnswer = { account_id: ShortId } | { ignore: true } | { line_by_line: true }
  export interface StagedFile { id: UUID; name: string; format: FileFormat; content_hash: string; added_at: Date; zone: string; zone_source: 'default' | 'overlap' | 'typed'; answers: Record<PartKey, PartAnswer>; hints: AccountHints; linked_to: UUID | null; note: string | null }
  export type Decision =
    | { kind: 'add'; transaction_id: UUID; use_bank_amount: boolean } // "Add to this row", "Use the bank's amount"
    | { kind: 'separate' } // "Two separate transactions"
    | { kind: 'ignore' }
    | { kind: 'pocket'; account_id: ShortId } | { kind: 'account'; account_id: ShortId }
    | { kind: 'link_transfer'; transaction_id: UUID } // a transfer between banks, or a lone first leg
    | { kind: 'pick'; transaction_id: UUID } // "Pick one of my rows…": adds to that row and corrects its amount and time (design §9.3)
    | { kind: 'update_pending'; overwrite: boolean } | { kind: 'delete_pending' } | { kind: 'import_again' }
  export interface KeptEdit { input: TransactionCreateInput; newTags: NewTagInput[] }
  export interface LineChoice { ticked?: boolean; decision?: Decision; edit?: KeptEdit; create_merchant?: boolean; combine?: string } // combine: the ref of the first line of a "Combine into one" group (design §9.8)
  export interface StagedLine { ref: string; file_id: UUID; line: ParsedLine; choice: LineChoice | null }
  export type StagedValueKey = 'answers' | 'rules' | 'new_tags' | 'last_commit'
  export interface StagedAnswers { cash: Record<string, ShortId>; fee: ShortId | null; tax: ShortId | null }
  export interface StagedTag { id: ShortId; kind: 'category' | 'merchant'; name: string }
  export type ReviewGroup = 'waits' | 'new' | 'pair' | 'completes' | 'adds' | 'seen' | 'dropped'
  export const GROUP_ORDER: readonly ReviewGroup[] = ['waits', 'new', 'pair', 'completes', 'adds', 'seen', 'dropped']
  export type WaitReason =
    | 'ambiguous' | 'near_day' | 'booking_date' | 'foreign_amount_differs' | 'foreign_likely' | 'same_day_far' | 'now_time' | 'hour_off'
    | 'transfer_suggested' | 'lone_leg' | 'changed' | 'pending_edited' | 'pending_reverted' | 'amount_differs' | 'no_pocket' | 'no_account' | 'incomplete'
  export type Missing = 'category' | 'fee_category' | 'tax_category' | 'cash_account' | 'account'
  export type GuessSource =
    | { kind: 'rule'; rule_id: UUID } | { kind: 'examples'; count: number; agreeing: number; streak: boolean; line_ids: UUID[] } // streak: "the last 3 in a row"; line_ids: the import lines whose examples backed the guess (design §6.1)
    | { kind: 'merchant_name'; merchant_id: ShortId } | { kind: 'merchant_default'; merchant_id: ShortId }
    | { kind: 'refunded'; transaction_id: UUID } | { kind: 'identifier'; rule_id: UUID }
    | { kind: 'journey'; journey_id: ShortId } | { kind: 'typed_row'; transaction_id: UUID } | { kind: 'coordinates'; transaction_id: UUID } | { kind: 'statement' }
  export interface Guessed<T> { value: T; source: GuessSource }
  export interface Guess { merchant: Guessed<ShortId | null>; category: Guessed<ShortId> | null; other_account: Guessed<ShortId | null>; new_merchant: string | null; zone: Guessed<string> }
  export interface KeyedLine { ref: string; account_id: ShortId; source: ImportSource; line_key: string; occurrence: number; id: UUID; line_at: Date; text_match: string; bridges: string[] }
  export interface Candidate { transaction: Transaction; score: number; gap_seconds: number | null; day_offset: number; exact_amount: boolean; reasons: string[] }
  export type Proposal =
    | { action: 'create'; id: UUID; input: TransactionCreateInput }
    | { action: 'revive'; id: UUID; input: TransactionCreateInput }
    | { action: 'add'; transaction_id: UUID; patch: TransactionUpdateInput } // adds to a row, a bridged source, a lone leg made a transfer
    | { action: 'complete'; transaction_id: UUID; patch: TransactionUpdateInput | null }
    | { action: 'record'; transaction_id: UUID | null; patch: TransactionUpdateInput | null }
    | { action: 'ignore' } | { action: 'delete'; transaction_id: UUID }
  export interface DecisionRecord {
    at: string // ISO instant of the Import
    proposed: { outcome: Proposal['action'] | 'wait'; reason: WaitReason | null; candidates: { transaction_id: UUID; score: number; reasons: string[] }[]; guesses: { field: 'merchant' | 'category' | 'other_account' | 'zone'; value: string | null; source: GuessSource }[] }
    chosen: { outcome: Proposal['action']; transaction_id: UUID | null; by: 'app' | 'pavel' }
    undone_at?: string
  }
  export interface DecisionLog { records: DecisionRecord[] } // every record kept, newest last
  export interface ReviewLine {
    ref: string; refs: string[]; group: ReviewGroup; reason: WaitReason | null; missing: Missing[]; highlight: boolean // highlight: Pavel's amount differs by more than the fee explains (design §9.3)
    why: string; default_text: string | null; choices: Decision[]; preselected: Decision | null // default_text: "Default: …", what importing it without deciding does
    candidates: Candidate[]; locked: boolean; ticked: boolean; bridged: boolean
    account_id: ShortId | null; key: KeyedLine | null; proposal: Proposal | null
    preview: Transaction | null; guess: Guess | null; recorded: ImportLine | null; transaction_deleted: boolean
  }
  export interface PartView { file_id: UUID; key: PartKey; product: string; currency: string; pocket: string | null; lines: number; answer: PartAnswer | null; answer_source: 'asked' | 'recorded' | 'balance' | 'identifier' | 'rule' | null; ranked: RankedAccount[] }
  export interface RankedAccount { account_id: ShortId; score: number; reasons: string[] }
  export type PromptKey = { kind: 'cash'; currency: string } | { kind: 'fee' } | { kind: 'tax' }
  export interface BalanceCheck {
    model: BalanceModel; account_ids: ShortId[]; app: MoneyAmount; statement: MoneyAmount
    waiting: string[] // refs of the lines still staged on these accounts
    ignored: UUID[] // import_lines ids ignored in the statement's period
    unmatched_rows: UUID[] // Pavel's rows in the period that no bank line was matched to or added to (design §11.2)
    probable_opening: UUID | null
  }
  export interface Review { lines: ReviewLine[]; counts: Record<ReviewGroup, number>; prompts: PromptKey[]; before: BalanceCheck[] }
  export interface CommitResult { stamp: string; lines: number; files: number; created: number; pairs: number; added: number; completed: number; ignored: number; not_again: number; still_waiting: number; after: BalanceCheck[] }
  ```
- Produces, in `src/db/repositories/TransactionsRepository.ts`: `export type TransactionRow` and `export function rowToTransaction(row: TransactionRow): Transaction`, unchanged but exported, so Task 2 maps a transaction through it (no copy) and Task 3 adds its new field to it.
- Produces, `src/import/__tests__/fixtures.ts`: `eur(cents)`; `line(over)` (a completed Revolut CSV card payment: `Current`, EUR, `Lidl`, −12.34, fee 0, balance 456.78, started `2026-01-02 18:41:07`, completed `2026-01-03 11:20:45`); `stagedFile(over)` (zone `Europe/Berlin`, `default`).

- [ ] **Step 1: Write the failing tests.**
  - importSchema.spec "creates the import tables at version 10": the five tables in `sqlite_master`; `MAX(version)` is 10.
  - domainSchema.spec "creates the time source and online columns": `transactions.transaction_at_source` after `transaction_at_zone`, `merchant_details.is_online` after `auto_match`; a merchant inserted without it has 0.
  - importSchema.spec, refusals: a state outside the five, a skipped line with a transaction, a replaced line without `replaced_by`, raw that is not JSON (`/CHECK constraint failed/`), a line for an unknown account (`/FOREIGN KEY constraint failed/`); domainSchema.spec: a time source `'guessed'`, `is_online = 2`.
  - balanceCorrectionsSchema.spec: its `MAX(version)` check (`toBe(9)`) becomes "version 9 is applied", as `budgetsSchema.spec` already checks version 8 (its subject is migration 009, so the assertion stays exact).
  - syncTables.spec: 19 tables (`toHaveLength(17)` → 19); `accounts` and `transactions` before `import_lines`; `accounts` before `import_rules`; pks `id`. Grep `src/db/__tests__` and `src/sync/__tests__` for other pins of 17 tables or version 9 and move them.
  - hashDatabase.spec "hashes import lines and rules"; mergeDatabases.spec "merges a replaced pending line whose replacement comes later in the table" (deferred foreign keys); csvCodec.spec "round-trips an import line's raw and decision JSON with commas, quotes and a newline".
  - GitHubCsvBackend.spec "downloads a remote written before migration 010", in the shape of the v7 test: metadata `migrationVersion: 9`, files for the seventeen older tables (written by this code, so with the two new 002 columns: a remote written before the in-place edit is reset, not read) → resolves; after `runMigrations` and `mergeDatabases` into a fresh database, the local tags hold the remote's tag.
- [ ] **Step 2: Run** `npx vitest run src/db/__tests__/importSchema.spec.ts src/db/__tests__/domainSchema.spec.ts src/db/__tests__/balanceCorrectionsSchema.spec.ts src/sync/__tests__`: the new tests FAIL.
- [ ] **Step 3: Implement** the 002 edit, `010_import`, the types, the contract, the fixtures, `SYNC_TABLES` and `SYNC_COLUMNS` (nothing in `DERIVED_COLUMNS`, `EQUALITY_IGNORED_COLUMNS`, `RECOMPUTED_TABLES` or `ROW_RANK`). The `syncTables.ts` comment says `import_lines` references itself like `tags`, which the deferred foreign-key checks cover. CLAUDE.md: "Sync tables" names the two import tables, their place, the self-reference and the two new columns; "Per-device state" and "Sync columns on every domain table" name the `import_staged_*` tables (as built, device-local like `settings`, riding along unread in a SQLite-blob upload; Task 2 then moved them to the staging database and rewrote those two places); "Workflow" names `src/import/` with its contract.
- [ ] **Step 4: Run** the same: PASS; then the gate.
- [ ] **Step 5: Commit** `git add -A src CLAUDE.md && git commit -m "feat(import): migration 010, two columns in 002, the import contract and sync registration"`. Since 002 was edited in place, the manager then resets the local IndexedDB, the Playwright browser's `moneytracker` database and any test remote (CLAUDE.md "Migrations"; design §3), and says so in the handover note.

---

## Wave 2

### Task 2: The import repositories

**Files:** create `src/db/repositories/ImportLinesRepository.ts`, `ImportRulesRepository.ts`, `ImportStagingRepository.ts` and their specs; create the staging database's schema, `src/db/migrations/staging/001_import_staging.ts` and `src/db/migrations/staging/index.ts` (`STAGING_MIGRATIONS`, that database's own list, never `ALL_MIGRATIONS`), and `src/db/__tests__/stagingSchema.spec.ts`; modify `src/db/Database.ts` (an option naming the IndexedDB database `IDBBatchAtomicVFS` persists to, `moneytracker` by default), `src/db/migrations/010_import.ts` (the three `import_staged_*` tables leave it, edited in place) and `src/db/__tests__/importSchema.spec.ts` (their tests move to `stagingSchema.spec.ts`), `src/sync/syncTables.ts` (its comment on the staged tables), `src/db/init.ts` (getters `getImportLinesRepository`, `getImportRulesRepository`; the staging database: `initStagingDatabase()`, `getStagingDatabase()`, `getImportStagingRepository()` over it; reset and closed in `closeDatabase`), `src/db/tagReferences.ts` (+ `src/db/__tests__/tagReferences.spec.ts`, `src/sync/__tests__/repairTags.spec.ts`).

**Interfaces:**
- Produces:
  ```ts
  // ImportLinesRepository.ts
  export type ImportLineWrite = Omit<ImportLine, 'created_at_utc' | 'updated_at_utc' | 'deleted_at_utc' | 'decision'> & { decision: DecisionRecord[] } // the new decision records only; recordIn appends them to the stored log
  export interface ImportExample { line: ImportLine; transaction: Transaction } // the transaction as it is now
  export interface ImportedSoFar { account_id: ShortId; sources: string[]; line_at: Date }
  export class ImportLinesRepository {
    constructor(db: Database)
    forKeys(source: string, lineKeys: readonly string[]): Promise<ImportLine[]> // live, any account
    inPeriod(accountIds: readonly ShortId[], from: Date, to: Date): Promise<ImportLine[]> // live rows by line_at_utc: the bridges and the pending rows read these
    claimedTransactionIds(accountIds: readonly ShortId[]): Promise<Map<ShortId, Set<UUID>>> // per account: the transactions its live rows of a statement source point to
    examples(textMatches: readonly string[], merchantIds: readonly ShortId[] = []): Promise<ImportExample[]> // live imported/joined rows with a live transaction: those with one of the text_matches, and those whose transaction carries one of the merchants
    forTransactions(ids: readonly UUID[]): Promise<ImportLine[]> // the lines that wrote to these transactions
    newestPerAccount(): Promise<ImportedSoFar[]>
    recordIn(tx: SqlExecutor, rows: readonly ImportLineWrite[], stamp: string): Promise<void> // upsert; appends each write's decision records to the stored log
    forgetIn(tx: SqlExecutor, ids: readonly UUID[], stamp: string): Promise<void> // soft delete; marks the newest decision record `undone_at`
  }
  // ImportRulesRepository.ts
  export type ImportRuleInput = Pick<ImportRule, 'source' | 'account_id' | 'pattern' | 'outcome'>
  export function ruleId(rule: ImportRuleInput): UUID
  export class ImportRulesRepository { constructor(db: Database); list(): Promise<ImportRule[]>; saveIn(tx: SqlExecutor, rules: readonly ImportRuleInput[], stamp: string): Promise<void>; remove(id: UUID): Promise<void> }
  // ImportStagingRepository.ts, over the staging database
  export class ImportStagingRepository {
    constructor(db: Database) // the staging database, never the app's
    transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> // one transaction of the staging database, for the *In methods below
    files(): Promise<StagedFile[]>; lines(): Promise<StagedLine[]>; content(fileId: UUID): Promise<Uint8Array | null>
    addFile(file: StagedFile, lines: readonly ParsedLine[], content: Uint8Array, period: ParsedFile['period']): Promise<UUID> // every file's bytes (design §12.1) go to `import_staged_contents`; the period is the parser's; returns the id the lines went under (a kept file dropped again keeps its own row, so not always `file.id`)
    hasContent(hash: string): Promise<boolean>
    updateFile(id: UUID, patch: Partial<Pick<StagedFile, 'zone' | 'zone_source' | 'answers' | 'linked_to' | 'note'>>): Promise<void>
    removeFile(id: UUID): Promise<void> // deletes the file's staged lines first (the staging schema's foreign key is ON DELETE RESTRICT, like every foreign key)
    setChoices(changes: readonly { ref: string; choice: LineChoice | null }[]): Promise<void>
    value<T>(key: PlainValueKey): Promise<T | null>; setValue<T>(key: PlainValueKey, value: T | null): Promise<void>
    valueIn<T>(tx: SqlExecutor, key: PlainValueKey, value: T | null): Promise<void> // tx: a transaction of the staging database (this repository's `transaction`), as for the two below
    removeLinesIn(tx: SqlExecutor, refs: readonly string[]): Promise<void> // the lines only: a file stays when its last line goes (design §12.1)
    setImportedIn(tx: SqlExecutor, fileIds: readonly UUID[], at: Date | null): Promise<FileMarker[]> // sets the imported marker; returns each file's former one, for `last_commit`
    keptFiles(): Promise<KeptFile[]> // "Files on this device", newest dropped first; `download(fileId): Promise<FileDownload | null>` gives the name and bytes
    lastCommit(): Promise<LastCommit | null>; setLastCommitIn(tx: SqlExecutor, commit: LastCommit | null): Promise<void> // `last_commit` has its own typed codec; `PlainValueKey = Exclude<StagedValueKey, 'last_commit'>`
    restoreIn(tx: SqlExecutor, files: readonly FileMarker[], lines: readonly StagedLine[]): Promise<void> // for Undo: puts back the lines and only each file's imported marker (`FileMarker = { id, imported_at }`), never its review answers; skips the lines of a file removed since
    clear(): Promise<void> // Discard: every staged line, and the files no Import has read; imported files and `last_commit` stay
  }
  ```
- `recordIn` upserts by id: a new id is inserted with both stamps `stamp`; an existing one, live or deleted, gets every field written, `updated_at_utc = stamp`, `deleted_at_utc = NULL`, and its `decision.records` gains the write's new records (earlier ones are kept, design §6.1). A write carries only its new record or records, never the whole log.
- `examples` maps each transaction through `rowToTransaction` (exported from `TransactionsRepository.ts` by Task 1), never a copy of it. With `merchantIds`, it also returns the live imported or joined lines whose live transaction carries one of those merchants (the memory's merchant group, design §10); the store first guesses the merchants, then reads these (Task 19).
- `ruleId`: a `part` rule is `nameBasedId('import_rule', source ?? '', 'part', part, outcome.account_id ?? 'ignore')` (several accounts may claim one part); any other rule `nameBasedId('import_rule', source ?? '', account_id ?? '', <pattern as canonical JSON>)` (stating it again replaces its outcome). `saveIn` upserts like `recordIn`.
- `tagReferences.ts`: the tag ids in `import_rules.outcome` join `redirectTagReferencesByMap` (which `redirectTagReferences` calls), in the budgets' way: a row is stamped only under `opts.bump` (`TagsRepository.merge` passes `true`, `repairTags` `false`), and a row naming none of the merged tags is not written.
- **The staging database** (design §6.3; Pavel, 2026-11-29: staged files never leave the device). A second SQLite database persisted on the device: its own `Database` instance (each one loads its own wa-sqlite module, so Asyncify's one in-flight operation per module holds for each), opened with `persist: true`, its own file (`moneytracker-import.db`) and its own IndexedDB database (`moneytracker-import`, through the new `Database` option), so an unfinished review survives a reload or a closed tab. Its schema is `STAGING_MIGRATIONS`, applied by the same `runMigrations`: the `import_staged_*` tables as 010 built them (comments, `ON DELETE RESTRICT`), but for the file table's columns in the next bullet and the fourth table, `import_staged_contents`, which leave `010_import.ts`. The databases are never ATTACHed: `IDBBatchAtomicVFS` makes each file atomic on its own, so ATTACH would not give one transaction across both. `initStagingDatabase()` opens it once (a second call waits for the same open), and the import store's `load()` awaits it, so the app's start does not open it. Since it is not the app's database, nothing in it is synced, hashed, merged or written into a SQLite-blob upload. Tests use an in-memory staging database migrated with `STAGING_MIGRATIONS`.
- **Files stay on the device** (design §12.1; Pavel, 2026-11-29). `import_staged_files` differs from 010's in its columns, and the bytes of every file, CSV and unrecognised ones too, are in a table of their own, `import_staged_contents (file_id, content BLOB NOT NULL)`, written once, so an answer about a file never rewrites them (the staging database has four tables); the other columns are the first and last day its lines cover, given when it is staged from the parser's `ParsedFile.period` (`period_from`, `period_to`, `'YYYY-MM-DD'`, NULL for a file with no line); and an imported marker (`imported_at_utc`, NULL while it is only in review, set by the commit, Task 18). The repository keeps the file row after a commit: `removeLinesIn` clears lines and never a file. It also lists every kept file (name, format, period, size as `length(content)`, imported marker, staged lines left), returns one file's name and bytes, sets the imported marker of files in a staging transaction, gives a file its former marker back in `restoreIn` (Undo), and removes a file with its staged lines (`removeFile`). `files()` gives the files in review: not imported yet, or with lines still staged. `addFile` on a hash already kept with no line staged stages the new lines under that file's row (a kept file dropped again is read into the review again). The exact names are in the Task 2 interface above (as built): `KeptFile`, `FileMarker`, `FileDownload`, `LastCommit` and `PlainValueKey` are exported by `ImportStagingRepository.ts`.
- CLAUDE.md "Tags" lists what a tag merge rewrites; "Per-device state" and "Sync columns on every domain table" name the `import_staged_*` tables as tables of the app's database (and "Per-device state" gains that the staging database keeps each statement file's bytes until Pavel removes it, design §12.1); "Migrations" calls `ALL_MIGRATIONS` the single list ("never keep a second list"), which `STAGING_MIGRATIONS` must be named beside, as the staging database's own; and "Workflow" says to delete the Playwright browser's `moneytracker` database after an in-place migration edit, now `moneytracker-import` too after a staging schema edit. This wave has siblings, so the task does not edit CLAUDE.md: its report gives the exact new text for those five places (and a sixth, "Concurrency": two databases, two locks), and the manager writes it after the wave.

- [ ] **Step 1: Write the failing tests.**
  - ImportLinesRepository.spec: "records a line and reads it back by key" (every field); "recording an id again overwrites it, brings a forgotten row back and keeps its earlier decision records" (two records after the second `recordIn`); "forgetting marks the newest decision undone"; "forKeys finds a key under any account"; "inPeriod reads the rows of the accounts by their moment"; "examples read the transaction as it is now"; "examples leave out deleted transactions and ignored lines"; "examples also find the lines whose transaction carries one of the merchants"; "claimedTransactionIds gives each account its own claimed rows and leaves out ignored lines" (a transaction claimed by a line of one account is under that account only); "newestPerAccount gives each account's newest moment and its sources".
  - ImportRulesRepository.spec: "a part rule per account keeps two accounts for one part"; "stating a text rule again replaces its outcome"; "an identifier rule is one row per identifier"; "remove forgets it; saving it again brings it back".
  - ImportStagingRepository.spec: "adds a file with its lines and reads them back" (MoneyAmounts round-trip); "keeps every file's bytes and its period" (a CSV's bytes come back byte for byte under its name); "a file dropped twice is found by its hash"; "setChoices writes several choices in one go"; "removeLinesIn keeps the file when its last line goes"; "lists the kept files with their size, period and imported marker"; "a kept file not in review takes its lines again under the same row"; "removeFile takes the file's staged lines with it"; "restoreIn puts lines and a file's former marker back"; "clear empties the review and keeps the imported files".
  - stagingSchema.spec: "creates the staging tables in the staging database" (the four tables in its `sqlite_master`, and none in the app's database at version 10; the bytes table refuses bytes with no file and NULL bytes); the refusals `importSchema.spec` held for them (a staged line for an unknown file, `/FOREIGN KEY constraint failed/`; a line that is not JSON, `/CHECK constraint failed/`), and a file without bytes (`/NOT NULL constraint failed/`).
  - tagReferences.spec "a merge redirects a rule's merchant and category"; repairTags.spec "repairTags redirects a merged tag inside an import rule without a stamp".
- [ ] **Step 2: Run** `npx vitest run src/db/repositories/__tests__/ImportLinesRepository.spec.ts src/db/repositories/__tests__/ImportRulesRepository.spec.ts src/db/repositories/__tests__/ImportStagingRepository.spec.ts src/db/__tests__/tagReferences.spec.ts src/sync/__tests__/repairTags.spec.ts src/db/__tests__/stagingSchema.spec.ts src/db/__tests__/importSchema.spec.ts`: the new tests FAIL.
- [ ] **Step 3: Implement** the staging database (the `Database` option, `STAGING_MIGRATIONS`, the getters), the staged tables out of 010, the three repositories (row mappers at the boundary), the getters and the redirects.
- [ ] **Step 4: Run** the same: PASS; then the gate.
- [ ] **Step 5: Commit** `git add src && git commit -m "feat(import): repositories for lines, rules and staging; staging in its own database"`. Since 010 was edited in place, the manager then resets the local IndexedDB (`moneytracker`), the Playwright browser's `moneytracker` database and any test remote (CLAUDE.md "Migrations").

### Task 3: Where a time came from; online merchants (design §6.6)

**Files:** modify `src/db/types.ts` (`Transaction.transaction_at_source`, `TagDetailValues.is_online`, `MerchantDetails.is_online`), `src/db/repositories/TransactionsRepository.ts` (read and write the column only: the new field goes into `TransactionRow` and `rowToTransaction`, which Task 1 exported and Task 2 maps through, and into the writes), `TagDetailsRepository.ts` (`merchant: ['default_category_id', 'auto_match', 'is_online']`), `TagsRepository.ts` (the merge's detail conflicts), `src/transactions/draft.ts`; their specs. The required new fields also break files no sibling of this wave touches, which this task fixes only as far as the type-check asks (carry the field, no new behaviour): `src/components/tags/tagForm.ts`, `src/components/tags/TagMergeDialog.vue`, `src/transactions/demoData.ts`, the test fixtures that build a whole `Transaction` or `TagDetailValues`, and any other file the type-check names. The columns are Task 1's (in `002_domain_schema.ts`).

**Interfaces:**
- Produces: `export type TimeSource = 'typed' | 'now' | 'bank' | 'receipt'` in `src/db/types.ts` (as Pavel confirmed, design §6.6); `Transaction.transaction_at_source: TimeSource | null`; `TransactionCreateInput` and `TransactionUpdateInput` take it as optional (create: `?? null`). `TagDetailValues.is_online: boolean | null` (merchants only; `false` when unset).
- The dialog sets the source through the draft: `toCreate` gives `typed` when `r.when.typed`, else `now`; `toPatch` gives `typed` when the wall clock changed. A merge with differing `is_online` values asks like the other `merchant_details` fields (a `TagDetailConflict`).
- [ ] **Step 1: Write the failing tests.** TransactionsRepository.spec "stores where a time came from" (create with `bank` → read back `bank`; created without → NULL; update to `typed`). draft.spec "a new draft's time left to now saves as now, a typed one as typed"; "an edit that changes the time saves it as typed; one that does not leaves the source". TagDetailsRepository.spec "a merchant is not online until marked" and "stores is_online". TagsRepository.spec "a merge asks when the merchants differ on online".
- [ ] **Step 2: Run** `npx vitest run src/db/repositories/__tests__/TransactionsRepository.spec.ts src/transactions/__tests__/draft.spec.ts src/db/repositories/__tests__/TagDetailsRepository.spec.ts src/db/repositories/__tests__/TagsRepository.spec.ts`: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same: PASS; then the gate.
- [ ] **Step 5: Commit** `git add src && git commit -m "feat(transactions): record where a time came from; online merchants"`

### Task 4: One date and number module for every PDF parser (design §7.4)

**Files:** create `src/import/parse/dates.ts`, `numbers.ts`, `months.ts` and `src/import/parse/__tests__/{dates,numbers}.spec.ts`.

**Interfaces:**
- Produces:
  ```ts
  // dates.ts
  export type DateOrder = 'DMY' | 'MDY' | 'YMD' | 'YDM'
  export interface DateStyle { order: DateOrder; twoDigitYear: boolean }
  export function inferDateStyle(samples: readonly string[], fallback: DateOrder): DateStyle | { error: string } // one style per file, never per line
  export function parseDate(text: string, style: DateStyle): string | null // 'YYYY-MM-DD'
  // numbers.ts
  export interface NumberStyle { decimal: '.' | ','; group: '' | ',' | '.' | ' ' | "'" }
  export function inferNumberStyle(samples: readonly string[]): NumberStyle | { error: string }
  export function parseAmount(text: string, style: NumberStyle): { value: number; scale: number; currency: string | null; negative: boolean } | null // exact decimals, never floats
  // months.ts
  export const MONTH_NAMES: ReadonlyMap<string, number> // folded name or abbreviation → 1–12
  ```
- Covered, from the Wikipedia article "List of date formats by country" (read 29 Nov 2026) within design §7.4's list:
  - **Orders:** DMY (most of Europe, Armenia, Russia, Kazakhstan in Russian, the UK, Ireland), MDY (the United States, the Philippines), YMD (ISO, China, Japan, Korea, Hungary, Lithuania, Sweden). YDM (Kazakh short form `yyyy.dd.mm`) only when a parser declares it; it is never inferred.
  - **Separators:** `.`, `/`, `-`, space, and combinations with a trailing dot (`28.11.2026.`, Hungarian `2026. 11. 28.`, German long `28. November 2026`); the CJK markers `年 月 日` and Korean `년 월 일`; a Russian or Kazakh year marker `г.` / `ж.` dropped; a comma after the day (`Nov 3, 2026`).
  - **Months:** names and abbreviations in English, German, Russian (nominative and genitive: `ноябрь` / `ноября`), Armenian (`նոյեմբեր`, and the genitive `նոյեմբերի`), Kazakh (`қараша`) and Roman numerals (`d-XII-yyyy`, Romania); case-folded, with or without a trailing dot.
  - **Years:** 4 digits; 2 digits read as 2000–2069 for `00`–`69` and 1900–1999 for `70`–`99`. Leading zeros optional.
  - **Inference:** any first or second field above 12 decides DMY or MDY for the whole file; all fields ≤ 12 → the parser's declared default; a four-digit first field → YMD.
  - **Not covered** (named in a comment): weekday names, English ordinals (`28th`), Spanish `d de mmmm de yyyy`, era years (Japan, Taiwan ROC), Buddhist-era years (Thailand), right-to-left Persian dates.
- Numbers (design §7.4): `1,234.56`, `1.234,56`, `1 234,56` (space, U+00A0, U+202F), `1'234.56`; a leading or trailing symbol (`€`, `$`, `֏`, `₸`) or ISO code; signs `-`, `−` (U+2212), a trailing minus and parentheses; inferred per file (a value with both separators decides; one separator followed by exactly three digits in every sample is a group separator).
- A file whose dates or numbers the module cannot read gives `{ error }`; the parser lists the file as not recognised with that reason.
- [ ] **Step 1: Write the failing tests.** dates.spec: "reads each order once inferred" (`['03.11.2026', '28.11.2026']` → DMY, `parseDate('03.11.2026')` → `2026-11-03`; `['11/03/2026', '11/28/2026']` → MDY; `['2026-11-28']` → YMD); "a file of small days takes the declared default" (`['03.11.2026', '04.11.2026']`, fallback MDY → MDY); "reads month names in every listed language" (`Nov 3, 2026`, `3. November 2026`, `3 ноября 2026 г.`, `3 նոյեմբերի 2026`, `3 қараша 2026`, `3-XI-2026`, `2026年11月3日`, `2026. 11. 3.` → all `2026-11-03`); "reads two-digit years" (`03.11.26` → 2026, `03.11.71` → 1971); "never infers the Kazakh year-day-month" (`2026.03.11` → YMD → `2026-03-11`; declared YDM → `2026-11-03`); "a file of mixed orders is an error". numbers.spec: "reads each grouping" (`1,234.56`, `1.234,56`, `1 234,56` with each of the three spaces, `1'234.56` → 123456 at scale 2); "reads signs and currencies" (`-12.34`, `−12.34`, `12.34-`, `(12.34)` → negative; `€1,234.56` currency `€`; `8,000.00 AMD` currency `AMD`; `$12.34` → `$`); "infers grouping from the file" (`['1,234', '12,345']` alone → `{ decimal: '.', group: ',' }`); "an unreadable number is an error".
- [ ] **Step 2: Run** `npx vitest run src/import/parse`: FAIL (modules missing).
- [ ] **Step 3: Implement.** Parsing builds `MoneyAmount`-ready integers from the digits, never through `parseFloat`.
- [ ] **Step 4: Run** the same: PASS; then the gate.
- [ ] **Step 5: Commit** `git add src/import/parse && git commit -m "feat(import): one date and number module for every PDF parser"`

### Task 5: pdf.js, offline, and the precache check (design §12)

**Files:** create `src/import/pdfText.ts`, `src/import/__tests__/pdfText.spec.ts`, `src/import/__tests__/runFixtures.ts`, `precache.config.json`, `scripts/check-precache.mjs`, `scripts/__tests__/check-precache.spec.ts`; modify `package.json` / `package-lock.json`, `vite.config.ts`.

**Interfaces:**
- Consumes: `TextRun` from the contract `src/import/types.ts` (Task 1); this task does not declare it.
- Produces:
  ```ts
  export interface PdfjsLike { getDocument(src: { data: Uint8Array }): { promise: Promise<PdfDocLike>; destroy(): Promise<void> } } // `destroy` ends the loading task's worker (pdf.js 6.5's document has none)
  export function loadPdfjs(): Promise<PdfjsLike> // import('pdfjs-dist/legacy/build/pdf.mjs') and its worker (`pdfjs-dist/legacy/build/pdf.worker.min.mjs?url`), once; a failed load is forgotten
  export function extractRuns(bytes: ArrayBuffer, pdfjs: PdfjsLike): Promise<TextRun[]> // x = t[4], y = t[5], size = hypot(t[2], t[3]); by page, y descending, x
  ```
  `runFixtures.ts` (also `fakePdfjs(pages: TextRun[][])` and `fakePdfjsOfItems(...)`, the shared fake pdf.js every PDF parser's spec reuses): `ACCOUNT_COLUMNS`, the account statement's header: `Date` (x 40), `Description` (x 120), `Money out` (x 380), `Money in` (x 450), `Balance` (x 520); `page(n, rows, columns = ACCOUNT_COLUMNS)` builds runs with the header it is given, body at size 9, sub-lines at size 7, and page furniture, each row's values under the column of the same name; `row(date, title, { out?, in?, balance?, sub?: string[], more?: Record<string, string> })` (`more`: a value under any other column by its name, such as the savings statement's `Gross interest`; Task 10 passes its own header: Date, Description, Gross interest, Money in, Money out, Balance).
- **Dependency:** `pdfjs-dist` 6.5.438, pinned exactly, its legacy build (the modern one calls `URL.parse`, `Map.prototype.getOrInsertComputed` and `Math.sumPrecise` unshimmed; the legacy one shims them but still needs `Promise.withResolvers`: Chrome and Edge 119, Firefox 121, Safari 17.4) (`--save-exact`; published 1 Nov 2026, the latest; its `engines` asks Node ≥ 22.13, CI's Node 22 is newer).
- **Offline:** the pdf.js chunk is named (`build.rollupOptions.output.manualChunks` as a function: any module under `node_modules/pdfjs-dist/` goes to `pdfjs`; the object form `{ pdfjs: ['pdfjs-dist'] }` emitted an empty chunk and a warning while nothing imports pdf.js) and the worker is emitted as an asset; Workbox `globPatterns` gains `mjs`, and `maximumFileSizeToCacheInBytes` is set explicitly from `precache.config.json` (`{ "maximumFileSizeToCacheInBytes": 2097152, "mustList": [] }`; the limit raised there, with a reason, only if a file needs it). `scripts/check-precache.mjs` exports `checkPrecache(distDir, config)` and runs it on `dist` when invoked directly: it reads the built `sw.js` precache manifest, always fails when a built file is over the limit (naming it), and fails when a pattern in `mustList` matches no manifest entry (naming the pattern). `mustList` stays empty here: nothing the app's entry reaches imports `pdfText.ts` until the Import page has its route, so no build emits the worker yet; page Task P1 fills it with the pdf.js chunk (`assets/pdfjs-*.js`), the worker (`*pdf.worker*.mjs`) and Task 15's `tz` chunk, and its gate proves them listed. `package.json` gains `"postbuild": "node scripts/check-precache.mjs"`, so every `npm run build` (the gate, Deploy) runs it.
- [ ] **Step 1: Write the failing tests.** pdfText.spec "maps pdf.js items to runs, top to bottom": a fake `PdfjsLike` with two pages; items `{ str, transform: [9,0,0,9,40,700], width }` → runs in order, `size` 9, empty strings dropped. check-precache.spec, over made-up `dist` folders (a `sw.js` with a precache manifest and the files it names, written to a temporary folder): "passes when every file is under the limit and mustList is empty"; "fails on a file over the limit, naming it"; "fails when a mustList pattern matches no manifest entry, naming the pattern"; "passes when every mustList pattern is listed".
- [ ] **Step 2: Run** `npx vitest run src/import/__tests__/pdfText.spec.ts scripts/__tests__/check-precache.spec.ts`: FAIL.
- [ ] **Step 3: Implement.** In the worktree: `rm node_modules && npm ci && npm install --save-exact pdfjs-dist@6.5.438`; the adapter, the chunk, the config, the script.
- [ ] **Step 4: Run** the same: PASS; then the gate (the check runs with an empty `mustList`: the size limit only). The spec stands for the manual checks: each of its failing cases fails for the right reason. The adapter over the real pdf.js is not run by the gate (Task 22's local check runs it).
- [ ] **Step 5: Commit** `git add package.json package-lock.json vite.config.ts precache.config.json scripts src/import && git commit -m "feat(import): pdf.js, precached for offline use, with a build check"`

### Task 6: Instants with seconds, and every tolerance in one place (design §8.6)

**Files:** modify `src/db/LocalMoment.ts` (+ `LocalMoment.spec.ts`); create `src/import/tolerances.ts`, `src/import/__tests__/tolerances.spec.ts`, `src/import/textMatch.ts`, `src/import/__tests__/textMatch.spec.ts` (the bank text's match form, here in wave 2 so that Tasks 11 and 15 both import it in wave 3).

**Interfaces:**
- Produces:
  ```ts
  // LocalMoment.ts
  export function momentFromWallSeconds(day: string, time: string /* 'HH:MM:SS' */, zone: string): LocalMoment // as momentFromWall, keeping the seconds
  // tolerances.ts
  export interface Tolerances {
    sameMomentSeconds: number // 60
    hourOffSeconds: number // 3600
    minorUnits: number // 1
    nearPercent: number // 3
    transferDays: number // 5
    bookingLookbackDays: number // 5 (booking-dated PDF lines, design §7.2)
    typedZoneHours: number // 36
    refundDays: number // 90 (refunds, design §11.1)
    pendingPercent: number // 10
    score: { exact: number; minorUnit: number; time: number; merchant: number; cityAgrees: number; lead: number } // 100, 50, 10, 20, 10, 20
    // Added in wave 3, as built:
    pendingDays: number // 7 (Task 11): a booking-dated line completes a pending row from its start day to this many days after
    typedMinuteSeconds: number // 60 (Task 14; provisional, for Pavel): a time typed without seconds stands for its whole minute, [m, m + 60 s)
    memory: { sample: number; streak: number; alike: { amount: number; account: number; source: number; kind: number; sign: number; near: number }; nearPercent: number } // (Task 15) 10, 3, { 32, 16, 8, 4, 2, 1 }, 20
  }
  export const DEFAULT_TOLERANCES: Tolerances
  export const PAIR_OVERRIDES: Readonly<Record<string, Partial<Tolerances>>> // key `EUR/KZT`, codes sorted; empty for now
  export function tolerancesFor(currencyA: string, currencyB: string): Tolerances
  // textMatch.ts
  export function textMatch(text: string): string
  export function merchantText(text: string): string
  ```
- Each default carries a comment saying why. `sameMomentSeconds` says why it is ±60 s rather than the same clock minute: a receipt printed at 12:30:58 and a bank entry at 12:31:03 are the same payment in different minutes (design §8.1, Pavel: "Just add a comment somewhere why we decided to do so."). `PAIR_OVERRIDES`' comment shows how a pair is tuned (Pavel: "Or 3.5% for KZT, and 0.25% for EUR"). No city weight is negative (design §8.4).
- `textMatch`: NFKD with combining marks dropped, lowercase, non-letters as spaces, English month names and words holding a digit dropped, spaces collapsed. `merchantText`: the `*city` suffix and trailing digits removed, case kept.
- [ ] **Step 1: Write the failing tests.** LocalMoment.spec "keeps the seconds of a wall clock" (`momentFromWallSeconds('2026-01-02', '18:41:07', 'Europe/Berlin').local` → `'2026-01-02T18:41:07.000+01:00'`). tolerances.spec "gives the defaults for any pair"; "an override for a pair applies whichever way round" (a test-only override `EUR/KZT: { nearPercent: 3.5 }` through a `vi.mock` of the overrides → `tolerancesFor('KZT', 'EUR').nearPercent` 3.5, `transferDays` 5); "no weight is negative". textMatch.spec: the two interest wordings alike; `REWE.de` → `rewe de`; `Top-up by *1234` → `top up by`; `ALDI SÜD` → `aldi sud`; `merchantText('Flixbus*Munchen')` → `Flixbus`.
- [ ] **Step 2: Run** `npx vitest run src/db/__tests__/LocalMoment.spec.ts src/import/__tests__/tolerances.spec.ts src/import/__tests__/textMatch.spec.ts`: FAIL.
- [ ] **Step 3: Implement.** `momentFromWallSeconds` reuses `fromWallMs`.
- [ ] **Step 4: Run** the same: PASS; then the gate.
- [ ] **Step 5: Commit** `git add src && git commit -m "feat(import): instants with seconds; one tolerance module; the text match"`

### Task 8: The Revolut CSV, and the format registry

**Files:** create `src/import/revolutCsv.ts`, `src/import/detect.ts`, `src/import/__tests__/csvFixtures.ts`, `revolutCsv.spec.ts`, `detect.spec.ts`.

**Interfaces:**
- Produces:
  ```ts
  // revolutCsv.ts
  export const REVOLUT_CSV_HEADER = 'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance'
  export const revolutCsv: FormatReader
  export function pocketOf(text: string): string | null
  export function kindOf(type: string, text: string): LineKind
  export const REVOLUT_BALANCE_MODELS: Record<string, BalanceModel> // { Current: 'per_line', Deposit: 'shared_by_pockets', Savings: 'shared_by_pockets' }: the pocket-sum rule lives here only
  // detect.ts
  export interface ReadFile { name: string; bytes: ArrayBuffer }
  export interface FormatReader { format: ImportSource; balance_models: Record<string, BalanceModel>; recognises(file: ReadFile, text: string | null, runs: readonly TextRun[] | null): boolean; read(file: ReadFile, text: string | null, runs: readonly TextRun[] | null): Promise<ParsedFile> } // TextRun from the contract; balance_models: how each product's balance works (revolutCsv: REVOLUT_BALANCE_MODELS), so the review finds a staged file's models by its format (Task 17)
  export const READERS: FormatReader[] // revolutCsv now; Task 17 adds the PDF and savings readers
  export interface ReadResult extends ParsedFile { content_hash: string } // SHA-256 hex (crypto.subtle)
  export function readStatement(file: ReadFile): Promise<ReadResult> // text for a CSV; the first reader that recognises it; else 'unknown', note 'Not recognised' (a PDF too, until Task 17 adds the PDF branch)
  ```
- `pocketOf`: `To EUR <name>`, `From EUR <name>` (any three-letter currency), `Net Interest Paid to '<name>' for …`, `Net interest paid to "<name>" for …`; anything else (`From Instant Access Savings`, `RevPayment supporting withdrawal`) → null; set on Deposit and Savings lines only. `kindOf` as design §11.1's types (`Topup` / `Deposit` → top_up unless the text starts with `Top-up by *` → card_top_up). The file's `hints`: currency, file name, pockets, the first balance per product; no IBAN (the CSV has none).
- This task does not import `pdfText.ts` (Task 5 builds it in the same wave): `TextRun` comes from the contract, and `readStatement` passes no runs and lists a PDF as not recognised. Task 17 adds the PDF branch (`loadPdfjs` + `extractRuns`) with the PDF readers.
- [ ] **Step 1: Write the failing tests.** `csvFixtures.ts`: `csv(...rows)` (the header, LF) and `row(over)` in the analysis report's layout. revolutCsv.spec: "reads every field of a completed card payment" (`Card Payment,Current,2026-01-02 18:41:07,2026-01-03 11:20:45,Lidl,-12.34,0.00,EUR,COMPLETED,456.78` → amount −1234/2, balance 45678/2, `raw` holds the ten fields); "keeps a quoted description with a comma and doubled quotes" (pocket `Holiday`); "reads pending and reverted lines without completion and balance"; "reads a BOM and CRLF line ends"; "names the pocket of Deposit lines only"; "tells a card top-up from a SEPA top-up"; "reports its hints and balance models"; "refuses another header". detect.spec: "recognises a Revolut CSV by its header"; "lists anything else as not recognised" (a PDF included, until Task 17); "hashes the bytes".
- [ ] **Step 2: Run** `npx vitest run src/import/__tests__/revolutCsv.spec.ts src/import/__tests__/detect.spec.ts`: FAIL.
- [ ] **Step 3: Implement.** Amounts parse as exact decimals.
- [ ] **Step 4: Run** the same: PASS; then the gate.
- [ ] **Step 5: Commit** `git add src/import && git commit -m "feat(import): read the Revolut CSV; the format registry"`

---

## Wave 3

### Task 7: The bulk write path and the reads the import needs

**Files:** modify `src/db/repositories/TransactionsRepository.ts`, `src/db/balances.ts`, `src/stores/transactions.ts`; tests `src/db/repositories/__tests__/TransactionsRepository.bulk.spec.ts`, `TransactionsRepository.spec.ts`, `src/db/__tests__/balances.spec.ts`, `src/stores/__tests__/transactions.spec.ts`.

**Interfaces:**
- Produces:
  ```ts
  export type BulkWrite =
    | { op: 'create'; id: UUID; input: TransactionCreateInput } // on a deleted id: revived, every field from input
    | { op: 'update'; id: UUID; patch: TransactionUpdateInput }
    | { op: 'delete'; id: UUID }
  writeBatch(writes: readonly BulkWrite[], newTags: readonly NewTagInput[], stamp: string, alsoIn?: (tx: SqlExecutor) => Promise<void>): Promise<void>
  listForImport(accountIds: readonly ShortId[], fromDay: string): Promise<Transaction[]> // live, a leg on any of them, day ≥ fromDay
  rowsAround(from: Date, to: Date): Promise<Transaction[]> // live rows of any account in the window: the zone's sources (journeys, typed rows, coordinates)
  // balances.ts
  export function balanceBefore(db: SqlExecutor, accountId: ShortId, at: Date): Promise<MoneyAmount> // recalculateBalances' rule up to the instant: the last live correction before it, plus the legs after that correction
  // stores/transactions.ts
  wroteMany(madeTags: boolean): Promise<void> // the store's private `written(madeTags)`, exposed under this name (no copy of it)
  ```
- `writeBatch`: one database transaction: the new tags, each write with `assertTransactionRules`, then `alsoIn(tx)`, then `recalculateBalances(tx, <every account touched, before and after>)` once, then each written id's budget counts through the counter (as `writeCounts`). Every write stamped `stamp`. A `create` on a live id throws `Transaction <id> exists`; any throw rolls back the whole batch, `alsoIn`'s writes included. `create`, `update` and `softDelete` share the insert and update code with it. (As built: a `delete` of an id the database never held throws `Transaction <id> not found`, and a row already deleted is not stamped again, so Task 20 never pre-filters its ids.)
- `descriptions()` also returns `json_extract(description__auto, '$.text')` (joined to the note by a newline), so search finds the bank's text (design §6.4). (As built: `CountInDialog.vue`'s search builds the same text, the bank's only when it is a string.)
- **Grep check** (design §6.5): `TRANSACTION_ORDER_BY` and `TransactionListCursor.id` use the id only to break ties; grep `src` for other readers of time in a transaction id and list any in the report. (As built: the GitHub CSV layout reads id order too, `src/sync/csvCodec.ts` and `GitHubCsvBackend.ts`, which put a table's rows into files in primary-key order; the manager's ruling makes import ids time-ordered as well as deterministic, design §6.5, built by Task 18.)
- [ ] **Step 1: Write the failing tests.** bulk.spec: "writes a batch with the ids given" (`created_at_utc` = the stamp); "rebuilds each touched account's balance once" (the real `recalculateBalances` wrapped in a `vi.fn` through `vi.mock` → one call with both ids; balances right); "a create on a deleted id revives it"; "a refused write rolls back the batch and its alsoIn" (a `settings` row inserted by `alsoIn` is not there); "stores each row's budget counts through the counter"; "lists the rows on the accounts from a day on"; "lists the rows around a moment". TransactionsRepository.spec "search finds the bank's text of an imported row". balances.spec "gives the balance before an instant" (two legs either side → only the earlier) and "starts from the last correction before the instant". transactions.spec "wroteMany re-reads the accounts and bumps the revision".
- [ ] **Step 2: Run** `npx vitest run src/db/repositories/__tests__/TransactionsRepository.bulk.spec.ts src/db/repositories/__tests__/TransactionsRepository.spec.ts src/db/__tests__/balances.spec.ts src/stores/__tests__/transactions.spec.ts`: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same: PASS; then the gate.
- [ ] **Step 5: Commit** `git add src && git commit -m "feat(transactions): a bulk write path and the reads an import needs"`

### Task 9: The Revolut account PDF, alone (design §7.2)

**Files:** create `src/import/revolutPdf.ts`, `src/import/__tests__/revolutPdf.spec.ts`.

**Interfaces:**
- Consumes: `TextRun` (the contract, Task 1); `runFixtures.ts` (Task 5); `inferDateStyle`, `parseDate`, `inferNumberStyle`, `parseAmount` (Task 4); `pocketOf`, `REVOLUT_BALANCE_MODELS` (Task 8).
- Produces: `export const revolutPdf: FormatReader` (recognises `Revolut Bank UAB` and a section heading; never a `Savings Statement`; `balance_models`: `REVOLUT_BALANCE_MODELS`).
- Reading follows the analysis report's parsing rules: sections (`Pending from …` → pending, `date` = start date, no balance; `Account transactions from …` → Current; `Deposit transactions from …` → Deposit; `Personal and Group Pockets` → Savings; `Reverted from …` → reverted, dated by start); a row starts at a date run in the date column; normal-size lines continue the title; small sub-lines `To:`, `From:`, `Card:`, `Reference:`, `Fee:`, the rate line and the original amount in the Money out column; the row's amount from the normal-size run only, its sign from the column; the payee's IBAN from a `To: <payee>, <IBAN>` sub-line; `pdf.area` from the row's runs; page furniture and the repeated header skipped. Dates and numbers through Task 4's module (the date style inferred over the file, default MDY for this format). The header gives `hints.iban` and the account name. A line's `raw` holds the row's own fields as the file gives them (its column texts and sub-lines, unparsed); what a recorded line keeps is Task 11's `rawOf`. Without a CSV it is a complete source: kinds from the text and sub-lines (`Card:` → card_payment or card_refund by column, `Net Interest` → interest, `Cash withdrawal at` → atm, `To EUR` / `From EUR` → transfer, `Top-up by *` → card_top_up, `Payment from` → top_up, else transfer out or top_up in).
- As built (and the review's ruling): the text rules come before `Card:` (an ATM line carries a `Card:` too); an out amount equal to its `Fee:` sub-line is a `charge`, checked before `Card:`; a pocket product's line that is not interest is a transfer. `ParsedLine.fee` is 0 on every PDF line and the fee is in `pdf.fee`, since `amount` is already the account side: a consumer reads a line's fee through `feeOf(line)` (`revolutPlan.ts`; Task 17 exports it), never `line.fee` alone. The header's account name comes from `readRevolutPdfHeader(runs)` (`AccountHints` has no field for it). The pocket products are one list, `POCKET_PRODUCTS` in `revolutCsv.ts`. A PDF whose dates or numbers cannot be read is listed as "Not readable" with the reason (design §7.4).
- [ ] **Step 1: Write the failing tests.** "reads a card payment with its acceptor and card" (`Jan 3, 2026` / `Lidl` / out `€12.34` / balance `€456.78` / `To: Lidl Filiale, Berlin, DEU`, `Card: ******1234` → `date` `2026-01-03`, amount −1234/2, kind card_payment, `pdf.city` `Berlin`); "takes a foreign payment's amount from the normal-size run" (out `€20.20`, small `€20.00`, `Fee: €0.20`, the rate line, small `8,000.00 AMD` → amount −2020/2, `pdf.fee` 20/2, `pdf.purchase` 800000/2 AMD); "reads a dollar original amount"; "reads the payee's IBAN on a transfer" (`To: A Person, DE00 0000 0000 0000 0000 00` → `pdf.iban`); "joins a title wrapped onto a second line"; "reads the sections" (Pending, Deposit, Reverted); "gives each row its area on the page"; "reads the account's IBAN from the header"; "skips page furniture and the repeated header"; "refuses a file whose dates the module cannot read, with the reason" (as built: listed as "Not readable").
- [ ] **Step 2: Run** `npx vitest run src/import/__tests__/revolutPdf.spec.ts`: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same: PASS; then the gate.
- [ ] **Step 5: Commit** `git add src/import && git commit -m "feat(import): read the Revolut account PDF on its own"`

### Task 10: The Revolut savings statement (design §7.3)

**Files:** create `src/import/revolutSavings.ts`, `src/import/__tests__/revolutSavings.spec.ts`.

**Interfaces:**
- Consumes: `TextRun` (the contract, Task 1); `runFixtures.ts`' `page(n, rows, columns)` and `row()` (Task 5); Task 4's date and number module.
- Produces: `export const revolutSavings: FormatReader` (recognises `Savings Statement` and Revolut's name); lines with `source: 'revolut-savings-pdf'`, `product: 'Deposit'`, `pocket` from the line texts (`Deposit to "<pocket>"`, `Withdrawal from "<pocket>"`, `Net interest paid to "<pocket>" for …`), `date`, `amount` (Money in positive, Money out negative), `balance` (the pocket's own), kinds `transfer` or `interest`; `balance_models: { Deposit: 'per_pocket' }`, declared on the reader and on each file it reads; `hints.pockets` the one pocket named.
- Its columns are Date | Description | Gross interest | Money in | Money out | Balance; the "Gross interest" column holds a rate and is kept in `raw` only. A line's `raw` holds the row's own fields as the file gives them (its column texts, unparsed); what a recorded line keeps is Task 11's `rawOf`. A date wrapped onto two lines (`Aug 10,` / `2026`) and a row split across a page break are joined. Dates and numbers through Task 4's module. (As built, the review's hardening: a file naming other than exactly one pocket, or a line naming none, is not readable; a negative Money in or Balance is refused; a number opens a row only as a date, so a note starting with a digit ends the table.)
- [ ] **Step 1: Write the failing tests** (runs in the savings layout, made in the spec with `runFixtures.ts`' `page(n, rows, columns)` given the savings header, Date, Description, Gross interest, Money in, Money out, Balance, and `row()` with `more` for the rate): "reads a deposit, a withdrawal and an interest line with the pocket's balance"; "keeps the rate column out of the amount"; "joins a date wrapped onto two lines"; "joins a row split across pages"; "names the pocket in its hints"; "is not taken for an account PDF, nor the other way round".
- [ ] **Step 2: Run** `npx vitest run src/import/__tests__/revolutSavings.spec.ts`: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same: PASS; then the gate.
- [ ] **Step 5: Commit** `git add src/import && git commit -m "feat(import): read the Revolut savings statement"`

### Task 11: Keys, occurrences, bridges and the table of lines (design §7)

**Files:** create `src/import/keys.ts`, `src/import/bridges.ts` and their specs.

**Interfaces:**
- Produces:
  ```ts
  // keys.ts
  export const DEFAULT_ZONE = 'Europe/Berlin'
  export function instantOfWall(wall: string, zone: string): Date
  export function isSyntheticTime(at: Date): boolean // exactly 00:00:00.000 UTC
  export function lineAt(line: ParsedLine, zone: string): Date // Started; a dated line: its date at 00:00Z
  export function lineKeyOf(line: ParsedLine, zone: string): string
  export function importLineId(source: string, accountId: ShortId, lineKey: string, occurrence: number): UUID
  export function importTransactionId(lineIds: readonly UUID[]): UUID // the smallest (as built: nameBasedId('import_transaction', smallest); Task 18 makes it time-ordered as well, design §6.5)
  export function rawOf(line: ParsedLine): Record<string, unknown> // what a recorded line keeps in `raw`: the file's own fields plus `parsed`
  export interface KeyInput { ref: string; file_id: UUID; account_id: ShortId; line: ParsedLine; zone: string }
  export function assignOccurrences(lines: readonly KeyInput[]): { keyed: KeyedLine[]; copies: string[] }
  export type Recorded =
    | { kind: 'new' } | { kind: 'seen'; row: ImportLine } | { kind: 'bridged'; row: ImportLine }
    | { kind: 'changed'; row: ImportLine; fields: ('fee' | 'balance')[] }
    | { kind: 'completes'; pending: ImportLine } | { kind: 'pending_reverted'; pending: ImportLine }
    | { kind: 'pending_ambiguous'; pending: ImportLine[]; reverted: boolean; reason: 'several' | 'text' } // as built: maybe the completed (reverted: the reverted) version of a pending row, not surely; waits with it proposed, never new; one row per candidate transaction
  export function pocketAccountsOf(answers: Readonly<Record<PartKey, PartAnswer>>, line: ParsedLine): ShortId[] // as built: the accounts its file answered for a pocket of the line's source, product and currency, by id; none for a line naming a pocket
  export function lookUp(keyed: readonly KeyedLine[], lines: ReadonlyMap<string, ParsedLine>, recorded: readonly ImportLine[], tolerances: Tolerances, pocketAccounts: ReadonlyMap<string, readonly ShortId[]> /* as built: ref → pocketAccountsOf(file.answers, line) */): Map<string, Recorded>
  export function chooseZone(lines: readonly ParsedLine[], candidates: readonly string[], recordedKeys: ReadonlySet<string>): { zone: string; source: 'default' | 'overlap' }
  // bridges.ts
  export function bridgesOf(line: ParsedLine, zone: string): string[]
  export function bridgesOfRecorded(row: ImportLine): string[] // the same keys, worked out from `raw.parsed`
  export function bridgeInReview(keyed: readonly KeyedLine[], lines: ReadonlyMap<string, ParsedLine>): Map<string, string> // ref → the ref of the line it is the same as, in another source of the same account (as built: `lines` gives each keyed line's parsed line, to order them as lookUp does)
  // decimals.ts (as built): Decimal, decimalOf, parseDecimal, decimalText, keyText, aligned, minus, compareDecimals, the exact decimals keys.ts and bridges.ts share
  ```
- Keys (design §7.1–§7.3): CSV completed `csv|${product}|${started ISO}|${completed ISO}|${amount}|${currency}`; CSV pending `csv|${product}|${started ISO}|${amount}|${currency}|pending`; PDF `pdf|${section}|${date}|${amount}|${balance}`, where `section` is the line's `product` for a completed line; PDF pending `pdf|pending|${date}|${amount}|${textMatch(title)}`; savings `sav|${date}|${amount}|${balance}`. (As built: a reverted line has a key of its own, its pending key with `reverted` for `pending` (`csv|…|reverted`, `pdf|reverted|…`), so it never reads as its pending line; amounts in keys and bridges are written with two decimals at least (`keyText`), so a key does not depend on how many decimals a file wrote.) Occurrences per account and key, ordered by Balance, then file and position. Several files of one account and source in one review: the largest per-file count; the other copies go to `copies`.
- Bridges (design §7.2, §7.3): `stmt|${product}|${completion day}|${debited amount}|${balance}` for a completed CSV line (Completed day, `Amount − Fee`) and for a completed PDF line (`date`, amount); `stmt-pending|${start day}|${amount}|${textMatch(text)}` for pending lines of both; `pocket|${day}|${credited amount}` for a Deposit line naming a pocket (the CSV's Started day, the PDF's date) and for a savings line. (As built, the review's ruling: for every completed Deposit line, naming its pocket or not, looked up only under the account the line is keyed under; lines naming their pocket pair first.) The savings bridge carries no balance: the CSV and the account PDF hold only the pockets' combined balance. Bridge keys are counted by occurrence like line keys.
- `rawOf(line)`: this task owns the shape of a recorded line's `raw`: the file's own fields as given (`line.raw`, design §6.1) plus `parsed: { product, pocket, started, completed, date, amount, fee, balance, state, text }`, amounts as decimal strings. Task 18 records `rawOf(line)`; `bridgesOfRecorded` and `changed` read `parsed`, never the file's own fields.
- `lookUp` (as built; the first text said "the first *m* lines are `seen`"): a line is `seen` when a live row of the same account, source, key and occurrence exists (seen by occurrence identity), or `changed` when Fee or Balance differ from the row's `raw.parsed`. While a key's live rows are occurrences 1…m this is "the first m lines are seen, the rest are new with occurrence m + 1, …", and after an undone import a new line never takes a live row's id. Then a line whose bridge matches a live row of another statement source of the same account is `bridged` (seen through the bridge). Pending rows (the review's ruling, across sources): a completed line that is neither `completes` a live pending-key row (any state but `replaced`) of an account it is looked up under, with the same product, the same sign and the account side within `pendingPercent`: at the same Started second when both have one (settled first, the closest amounts first), else by the day (a Started day equal to a PDF pending row's date; a booking day from the row's start day to `pendingDays` after it). A reverted line in the same place is `pending_reverted` (a reverted PDF line on the start day), and reverted lines claim first. By the day, a line completes a row by itself only when no other line wants that row and the texts agree; otherwise it is `pending_ambiguous` (`several` or `text`). Rows of one transaction are one candidate. A pending row is retired once its own hold (the account, the start, the net amount) is recorded completed with a Started time or as a `replaced` pending row on its transaction, or recorded reverted with a Started time; a hold of another account never retires it. A reverted line recorded with only its day blocks its hold's rows from pairing by the day: only a completed line at the row's own Started second completes it. The lesser line of a bridge within the review does not search. A line naming no pocket is looked up under its own account and under the accounts `pocketAccounts` gives for its ref (`pocketAccountsOf`: those its file answered for a pocket of the same product and currency).
- `chooseZone` (time zones still discussed in chat; design §7.1): the candidate under which most completed keys are already recorded, when that is at least 3 and more than under `DEFAULT_ZONE`; else `DEFAULT_ZONE`.
- [ ] **Step 1: Write the failing tests.** keys.spec: "converts Berlin wall clocks to instants"; "keys a line in the repeated hour the same way twice" (`2026-10-25 02:30:00`); "tells a synthetic time"; "keys a completed CSV line" (the fixture → `'csv|Current|2026-01-02T17:41:07.000Z|2026-01-03T10:20:45.000Z|-12.34|EUR'`); "keys a pending line with its marker"; "keys a PDF and a savings line"; "keys the en-gb and en-us copies of a line alike"; "orders twins by balance"; "two files of one account count a key once"; "a second export after the first adds only its new lines" (two rows recorded for a key held three times → two `seen`, one new with occurrence 3); "derives line and transaction ids from their parts"; "rawOf keeps the file's fields and the parsed ones, amounts as decimal strings"; "finds the pending row of a completed line" (−7.90 → −8.10 `completes`; −9.00 `new`); "finds a pending row a typed row was added to"; "a reverted line proposes undoing its pending row"; "a changed fee is a change, a changed text is not"; "chooses the zone the recorded keys were made under". bridges.spec: "a PDF line finds its CSV line recorded earlier through the bridge" (CSV `Yerevan City` −14.78 fee 0.15 completed `2026-01-04 06:02:10` balance 442.07, recorded; PDF `Jan 4, 2026` out `€14.93` balance `€442.07` → `bridged`); "a CSV line finds its PDF line recorded earlier"; "a savings line finds its CSV Deposit line" (interest started `2026-01-04 04:37:21`, Amount 0.12 Fee 0.03 → `pocket|2026-01-04|0.09`); "bridges a CSV and a PDF line within one review"; "twins bridge in order".
- [ ] **Step 2: Run** `npx vitest run src/import/__tests__/keys.spec.ts src/import/__tests__/bridges.spec.ts`: FAIL.
- [ ] **Step 3: Implement.** `textMatch` comes from `textMatch.ts` (Task 6, merged in wave 2); no copy of it.
- [ ] **Step 4: Run** the same: PASS; then the gate.
- [ ] **Step 5: Commit** `git add src/import && git commit -m "feat(import): line keys, occurrences, bridges and lookups"`

### Task 12: The shared account ranking, parts and balance models (design §11.2)

**Files:** create `src/import/accounts.ts`, `src/import/parts.ts`, `src/import/balanceModels.ts` and their specs.

**Interfaces:**
- Produces:
  ```ts
  // accounts.ts
  export interface RankInput { hints: AccountHints; part: { key: PartKey; product: string; currency: string; pocket: string | null }; recorded: ShortId[]; continues: ShortId[]; rules: readonly ImportRule[]; accounts: readonly Account[] }
  export const ACCOUNT_SCORE = { recorded: 100, identifier: 90, balance: 80, rule: 60, sameName: 30, fileName: 10 } as const
  export function rankAccounts(input: RankInput): ScoredAccount[] // live accounts in the part's currency, best first; reasons as the account question shows them (as built: ScoredAccount = RankedAccount & { evidence: AccountEvidence[] }, so an answer's source comes from structured evidence)
  export function answerFromRanking(ranked: readonly RankedAccount[], rules: readonly ImportRule[], key: PartKey): Pick<PartView, 'answer' | 'answer_source'>
  export function answerPart(part: PartShape, allParts: readonly PartShape[], ranked: readonly ScoredAccount[], rules: readonly ImportRule[]): Pick<PartView, 'answer' | 'answer_source'> // as built, the review's one call: { line_by_line: true } for a pocket product's lines naming no pocket (isLineByLine), else answerFromRanking
  export function openingBalance(hints: AccountHints, lines: readonly ParsedLine[], rule: { feeOnTop: boolean }): MoneyAmount | null // as built: the balance before the first line carrying hints.first_balance, balance − amount (+ fee when the format charges it on top; Revolut's does); the caller compares it with each account's balance then to fill `continues`
  // parts.ts
  export function partKeyOf(line: ParsedLine): PartKey
  export function partsOf(fileId: UUID, lines: readonly ParsedLine[]): Omit<PartView, 'answer' | 'answer_source' | 'ranked'>[]
  export function isLineByLine(part: PartShape, all: readonly PartShape[]): boolean // as built; PartShape = what partsOf gives
  // balanceModels.ts
  export function balanceGroups(files: readonly StagedFile[], models: Record<UUID, Record<string, BalanceModel>>, answers: (file: UUID, part: PartKey) => ShortId | null, parts: Record<UUID, readonly PartShape[]> /* as built: each file's partsOf */): BalanceGroup[] // { model, file_id, product, account_ids }
  ```
- `rankAccounts`: lines of the part already recorded under an account (`recorded`), an `identifier` rule matching the header IBAN or card, an opening balance equal to the account's balance before the first line (`continues`), a `part` rule, the account named like the pocket, the file name naming the account; each adds its `ACCOUNT_SCORE`, a scored list with reasons, no learning. `answerFromRanking`: the top account answers the part without asking when it has `recorded`, `identifier` or `balance` among its reasons and leads the next by at least 20, or when exactly one `part` rule names the part's `key`; an ignore rule naming the key answers `{ ignore: true }` (`answer_source` `rule`), since it names no account to rank; else no answer. The part naming no pocket is answered `line_by_line`; a savings statement's part is its pocket.
- `balanceGroups`: a `per_line` product is one group per account; `shared_by_pockets` sums the accounts the product's parts were answered with (Revolut's Deposit, declared in `revolutCsv.ts` only); `per_pocket` one group per pocket; `none` no group. Nothing here knows Revolut. (As built: groups go by the parts' own product and currency, so a shared product in EUR and USD makes two groups; a part answered `line_by_line` or left out has no account and joins no group.)
- [ ] **Step 1: Write the failing tests.** accounts.spec: "recorded lines rank an account first and answer the part"; "a header IBAN that an identifier rule names answers the part" (Claude's call: identifiers kept as rules); "a continuing balance answers the part"; "two part rules for Current only rank" (no answer; both listed with "your rule"); "an ignore rule answers the part" (`{ ignore: true }`, from the rule); "a pocket ranks the account of the same name"; "only accounts in the part's currency are ranked". parts.spec: "lists Current, each pocket, and the lines naming no pocket"; "the lines naming no pocket are decided line by line"; "a savings statement has one part, its pocket". balanceModels.spec: "sums the pockets of a product declared shared"; "a per-line product checks one account"; "a format declaring none is not checked".
- [ ] **Step 2: Run** `npx vitest run src/import/__tests__/accounts.spec.ts src/import/__tests__/parts.spec.ts src/import/__tests__/balanceModels.spec.ts`: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same: PASS; then the gate.
- [ ] **Step 5: Commit** `git add src/import && git commit -m "feat(import): rank accounts for every parser; balance models per format"`

### Task 13: Own transfers, evidence and the lone first leg (design §8.5)

**Files:** create `src/import/pairs.ts`, `src/import/__tests__/pairs.spec.ts`.

**Interfaces:**
- Produces:
  ```ts
  export interface PairLine { ref: string; file_id: UUID; source: string /* as built: the statement family; its first word is the bank */; day: string /* as built: the civil day at the bank's place ('YYYY-MM-DD'), from the file's zone, worked out by the caller */; account_id: ShortId; product: string; at: Date; timed: boolean; amount: MoneyAmount; kind: LineKind; text: string; iban: string | null }
  export interface Pair { out: string; in: string; evidence: 'same_second' | 'identifier' }
  export function pairTransfers(lines: readonly PairLine[], rules: readonly ImportRule[], rateOn: (day: string, from: string, to: string) => number | null, tolerances: (a: string, b: string) => Tolerances): Pair[]
  export function identifierIn(text: string, iban: string | null, rules: readonly ImportRule[]): { account_id: ShortId; rule_id: UUID } | null // `****1234`, `*1234`, an IBAN
  export interface LoneLeg { transaction: Transaction; line: ImportLine } // a one-leg row of another of Pavel's accounts, made by a statement line
  export type RateOn = (day: string, from: string, to: string) => number | null // as built, exported
  export function loneLegFor(line: PairLine, legs: readonly LoneLeg[], tol: Tolerances, rateOn: RateOn | null /* as built, required: null never matches two currencies */): LoneLeg | null
  ```
- Within one bank, automatic: legs within one file first (different accounts, the same second, opposite amounts), then across files among the lines left (both of kind transfer), preferring Current legs and the same description shape. (As built, the review's rulings: two lines of one bank, the first word of `source`, pair only at the same second, and the window applies only between banks; the window and the rate's day are `PairLine.day`; same-second pairing scores every candidate edge and takes the best first, so input order does not matter; an IBAN rule must have an IBAN's shape, and an identifier two accounts match gives none.) A payment from a pocket (pocket −x, Current +x, the payment −x) gives one pair and leaves the payment.
- Between banks: a line whose text or IBAN names an identifier a rule maps to one of Pavel's accounts pairs with that account's leg (a line in the review, opposite sign, within `transferDays` and `nearPercent` at the day's rate) automatically, listed as a pair (Claude's call: identifiers kept as rules). A transfer row of that account is Task 14's: with this evidence it adds to it automatically. Without evidence, no automatic pair (Task 14 proposes it, waiting).
- `loneLegFor`: a live expense from, or income into, another of Pavel's accounts, made by a statement line, with the opposite amount at the same second (Revolut to Revolut) or within `transferDays` and `nearPercent` (between banks) → the line is its other side; the review proposes turning it into a transfer, waiting (design §8.5, Pavel: "automatically turn it into a transfer – but mark it for the user to confirm anyways").
- [ ] **Step 1: Write the failing tests.** "pairs a pocket move"; "pairs the pocket legs of a payment from a pocket and leaves the payment"; "pairs the personal and the joint account across files"; "pairs within the file before across files at one second"; "does not pair different seconds, equal signs or one account"; "finds a masked card in the text" (`Transfer to ****5678` and a rule `****5678` → idbank AMD); "pairs on evidence across banks" (Revolut −200.00 on 12 Nov naming `****5678`; an idbank line +77,600 AMD on 13 Nov, the day's rate 390 → one pair, `identifier`); "no evidence, no automatic pair across banks"; "finds the lone first leg" (an expense of 50.00 from the personal account recorded at 10:00:00, a joint line +50.00 at 10:00:00 → that leg).
- [ ] **Step 2: Run** `npx vitest run src/import/__tests__/pairs.spec.ts`: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same: PASS; then the gate.
- [ ] **Step 5: Commit** `git add src/import && git commit -m "feat(import): own transfers, identifier evidence, the lone first leg"`

### Task 14: Matching lines to transactions (design §8)

**Files:** create `src/import/match.ts`, `src/import/__tests__/match.spec.ts`.

**Interfaces:**
- Produces:
  ```ts
  export interface MatchLine {
    ref: string; account_id: ShortId; at: Date; timed: boolean; booking_dated: boolean // a card line of a PDF read without its CSV
    day: string; amount: MoneyAmount; fee: MoneyAmount /* zero when none */; purchase: MoneyAmount | null
    kind: LineKind; merchant: ShortId | null; city: string | null; other_account: ShortId | null // other_account: evidence of another of Pavel's accounts (an identifier rule)
    counterpart: ShortId | null // as built, required (the review's ruling): the other side known without evidence, an ATM line's answered cash account; else null
  } // as built: `amount` is the account side, signed (accountSide); `fee` is positive either way, the price being amount + fee; `day` is the bank's civil day at its place (a booking-dated line: its booking date), from the caller
  export interface MatchContext { claimed: (accountId: ShortId, id: UUID) => boolean /* the row is claimed by a statement line of that account */; placeNames(locationId: ShortId): readonly string[]; isOnline(merchantId: ShortId): boolean; tolerances(a: string, b: string): Tolerances }
  export type MatchResult =
    | { kind: 'add'; candidate: Candidate; candidates: Candidate[] }
    | { kind: 'wait'; reason: Extract<WaitReason, 'ambiguous' | 'near_day' | 'booking_date' | 'foreign_amount_differs' | 'foreign_likely' | 'same_day_far' | 'now_time' | 'hour_off' | 'transfer_suggested'>; candidates: Candidate[]; preselected: Decision | null }
    | { kind: 'none' }
  export function matchLines(lines: readonly MatchLine[], rows: readonly Transaction[], ctx: MatchContext): Map<string, MatchResult>
  ```
- The rules, as design §8 states them, every number from the tolerance module: a candidate is a live row with a leg on the line's account, its sign the line's, not claimed by a statement line of the line's own account (`claimed(line.account_id, id)` false; a row claimed only by another account's line stays a candidate, design §7). Timed: the leg's amount equal, or within `minorUnits`; for a line with a fee (`MatchLine.fee`, which Task 17 fills with `feeOf(line)`, since a PDF line's fee is in `pdf.fee` and its `ParsedLine.fee` is 0; `MatchLine` is this task's own type), a leg equal to the price without the fee (|Amount|) also counts as equal, since the fee explains the difference (design §9.3; call 5); the row's instant within `sameMomentSeconds`. Score: `exact` or `minorUnit`, plus `time × (S − gap) / S`, plus `merchant` when the row's merchant is the line's guess, plus `cityAgrees` when the line's city is among the row's place's names; a city that disagrees changes nothing, and an online merchant's lines ignore the city (design §8.4). Date-only: the exact purchase amount and currency on the row's world side, else the account side within one minor unit; the line's own date first, the day before and after only when it has none (a ±1-day match waits `near_day`). A booking-dated card line looks from its booking date back `bookingLookbackDays`, and a match there waits `booking_date` (design §7.2, confirmed in round 2).
- Assignment: lines and rows sharing candidates form groups; a group of k lines and k rows of one account with equal amounts that pair in time order is assigned in that order (twins); otherwise each line, best score first, takes its best free candidate when it leads the next by `score.lead`, else waits `ambiguous`.
- Lines with no candidate: with a purchase side, a row with that purchase within `sameMomentSeconds` whose account side differs waits `foreign_amount_differs` (equal: it adds); CSV only, a two-currency row within `sameMomentSeconds` and `nearPercent` waits `foreign_likely`; a row exactly `hourOffSeconds` away (± `sameMomentSeconds`) with the same account and amount waits `hour_off`, with `preselected` "add to this row" (design §8.1); a row of the same account and amount the same day whose time came from `now` waits `now_time`, proposing to add; another row the same day more than `sameMomentSeconds` away waits `same_day_far` (ticking keeps "Two separate transactions"); a transfer line with evidence (`other_account` set) and a transfer row between its account and that one within `transferDays` and `nearPercent` adds to that row automatically (`add`; the review shows it under Transfer pairs, design §8.5); a transfer line with a transfer row on its account within `transferDays` and `nearPercent`, no evidence, waits `transfer_suggested`. Else `none`.
- `Candidate.reasons` name the facts ("same minute, exact amount", "20 s apart, within 0.01 €", "same date", "one day earlier", "exactly one hour off", "time typed as now"), kept in the decision log.
- As built, the review's rulings: every pre-selected add keeps Pavel's amounts (`use_bank_amount: false`), "Use the bank's amount" being offered, never pre-selected; a row typed without seconds stands for its whole minute, [m, m + `typedMinuteSeconds`) (provisional, for Pavel; design §8.1); an ATM line with a `counterpart` is suggested only transfer rows into that account, and one without is shown them with none proposed; every day rule compares `MatchLine.day` with the row's own wall date; timed lines are assigned before dated ones; twins need two lines or more, are looked for among exact amounts first, and are not paired beside a free row that leads, or, outside their group, ties; in the evidence, ±1-day, booking and `transfer_suggested` steps the nearer day scores higher and two lines about as near to one row both wait. Several waits may still list one contested row, so the review (Tasks 17 and 18) guards against two lines adding to one row.
- [ ] **Step 1: Write the failing tests.** "adds to a row of the same minute and amount" (line −12.40 at 09:12:30 Berlin, row at 09:12 → `add`, gap 30); "adds within one minor unit when it is the only one"; "matches across zones by the instant" (row `2026-11-07T22:30:20.000+05:00` Asia/Almaty, line `2026-11-07 18:30:20` Berlin → gap 0); "never pairs rows whole hours apart"; "waits when two rows fit" (Uber −7.90 at 18:30:20; rows at 18:30:00 and 18:31:05 → `ambiguous`); "a merchant that agrees decides"; "pairs twins in time order" (lines −2.50 at 10:00:01 and 10:00:14; rows at the same moments); "a disagreeing city costs nothing" (two rows, one at a place named Berlin, the line's city Köln → still `ambiguous`); "an online merchant ignores the city"; "matches a direct debit by its date"; "a match only a day away waits"; "a booking-dated card line looks back five days and waits" (booked 6 Nov, row on 4 Nov → `booking_date`); "a row holding the price without the fee is the same payment" (line Amount −14.78, Fee 0.15; a row of 14.78 at the same minute → `add`, `exact_amount` true, reason "the fee explains 0.15"); "adds a foreign payment by its purchase side, and waits when the euros differ"; "suggests a two-currency row near in euros without the PDF" (1.7 % → `foreign_likely`; 4.4 % → `none`); "proposes a receipt an hour off as the same payment" (row 13:04:20 summer time, line 14:04:10 → `hour_off`, `preselected` add); "a row typed as now the same day waits as likely" (`now_time`); "a row the same day but later waits as two separate"; "a row claimed by a line of the same account is no candidate; one claimed only by another account's line still is"; "suggests a transfer typed a day later"; "a transfer line with evidence adds to the transfer row typed a day later" (a Revolut EUR line −200.00 whose `other_account` is idbank AMD, Pavel's transfer row from Revolut EUR to idbank AMD a day later at the day's rate → `add`; without `other_account`, the same row → `transfer_suggested`); "every reason is named" (each result's candidates carry `reasons`).
- [ ] **Step 2: Run** `npx vitest run src/import/__tests__/match.spec.ts`: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same: PASS; then the gate.
- [ ] **Step 5: Commit** `git add src/import && git commit -m "feat(import): match lines to transactions"`

### Task 15: The memory and the zone of a new transaction (design §10, §11.4)

**Files:** create `src/import/memory.ts`, `src/import/zones.ts` and their specs; modify `package.json` / `package-lock.json` (`@photostructure/tz-lookup`), `vite.config.ts` (its chunk). `textMatch` and `merchantText` come from `textMatch.ts` (Task 6).

**Interfaces:**
- Produces:
  ```ts
  // memory.ts
  export interface MemoryLine { ref: string; source: string; account_id: ShortId; kind: LineKind; amount: MoneyAmount; text: string; text_match: string; at: Date; reference: string | null }
  export interface MemoryContext { rules: readonly ImportRule[]; examples: readonly ImportExample[]; tags: readonly Tag[]; details: ReadonlyMap<ShortId, TagDetailValues>; accounts: readonly Account[]; refundable: readonly Transaction[]; tolerances: Tolerances }
  export function guessLine(line: MemoryLine, ctx: MemoryContext): Omit<Guess, 'zone'>
  export function guessMerchant(line: MemoryLine, ctx: Omit<MemoryContext, 'examples' | 'refundable'>): Guessed<ShortId> | null // the merchant step alone (rules, then merchant names), pure: the store reads the examples of the merchants it gives before calling guessLine (Task 19)
  // zones.ts
  export interface ZoneContext { rows: readonly Transaction[]; journeys: ReadonlyMap<ShortId, Pick<JourneyDates, 'start' | 'end'>> /* the tags store's journeyDatesById; a journey with no start is skipped */; statementZone: string; zoneAt: ((lat: number, lon: number) => string) | null; tolerances: Tolerances }
  export function zoneFor(at: Date, ctx: ZoneContext): Guessed<string>
  export function loadZoneLookup(): Promise<(lat: number, lon: number) => string> // import('@photostructure/tz-lookup'), once
  ```
- As built: `ImportExample` is the one Task 2's `ImportLinesRepository.ts` exports; the memory's numbers are `Tolerances.memory` (`sample` 10, `streak` 3, the `alike` weights, `nearPercent` 20; Task 6's module); a rule saying `merchant_id: null` stops every merchant guess and the new-merchant offer; a merchant from a rule never brings a `new_merchant`; nothing found for the merchant or the other account has an `examples` source with `count: 0`, so "is a guess" keys off a non-null value.
- Order (design §10): live `text` rules whose tags and accounts are live, most specific first; then examples; then merchant names (`textMatch(merchantText(text))` equal to a merchant's name, synonym or merged name, skipping `auto_match` off; the default category from `merchant_details`); nothing found → merchant null and **category null** (the line is incomplete, design §9.2). A refund: after the rules, the newest earlier payment on its account to the same merchant or `text_match` for exactly its amount within `refundDays` gives its category; with the PDF, the same reference first. `new_merchant` = `merchantText(text)` for a card, rev payment or refund line with no merchant guessed and no merchant of that name (and none with it as another name; a name that only starts the same is no match).
- Examples (design §10, round 2): the group is the earlier lines with the same `text_match`, and, when a rule or a merchant name gives the line's merchant, the lines whose transaction carries that merchant. Each example scores how alike it is: exactly the same amount 32, the same account 16, the same source 8, the same kind 4, the same sign 2, an amount within 20 % 1 (so "PayPal −24.91" goes like the last "PayPal −24.91", whatever other PayPal lines say). The most alike examples (the highest score present) form the sample; take its last 10 by moment. If the 3 newest agree, they decide (`streak: true`, "Household: the last 3 in a row"); otherwise each outcome scores the sum of its examples' weights, 10 for the newest down to 1 for the tenth, the highest wins, and a tie goes to the outcome whose newest example is newer ("Food: 7 of the last 10"). Each field (merchant, category, other account) is decided on its own; `count` is the sample's size, `agreeing` the winner's examples in it, `line_ids` the sample's import line ids (the decision log keeps which examples backed a guess, design §6.1).
- `zoneFor` (design §11.4): the zone of Pavel's rows in a journey whose dates cover `at` (the nearest such row; a journey with no start is skipped); else the nearest typed row within `typedZoneHours`, a typed row being one whose `transaction_at_source` is `typed` or `now` (an imported row's is `bank`); else the statement's zone. When the chosen row has coordinates and `zoneAt` is given, the zone comes from them (Claude's call: the zone from a row's coordinates, asked in chat); a row's stored zone is never rewritten.
- **Dependency:** `@photostructure/tz-lookup` 11.8.0, pinned exactly (5 Nov 2026; CC0; no dependencies; about 88 KB with its boundary data inside, so it works offline). Loaded lazily, outside any database transaction, in a named chunk (`tz: ['@photostructure/tz-lookup']`); page Task P1 adds that chunk to the precache check's `mustList`, once the Import page makes it reachable.
- [ ] **Step 1: Write the failing tests.** memory.spec: "a rule beats the examples"; "an account rule beats a rule for any account"; "a year of Food is not undone by one Household" (nine Food examples, then the newest Household: Household weighs 10, Food 9 + 8 + … + 1 = 45 → Food, `{ count: 10, agreeing: 9, streak: false }`, `line_ids` the ten examples' import line ids); "the last 3 in a row decide" (seven Food, then three Household, newest last → Household, `streak: true`); "a tie goes to the newer outcome" (weights equal → the outcome whose newest example is newer); "only the last 10 count" (three old Household lines, then ten Food → the sample holds the ten Food, `agreeing: 10`); "the exact amount is the most alike" (PayPal −24.91 once as Mobile phone, PayPal −9.99 five times as Music, all on the same account → for a −24.91 line, Mobile phone); "an example on the same account beats more examples elsewhere"; "reads what the transaction says now"; "leaves out examples whose transaction is deleted"; "finds a merchant by a synonym, and its default category"; "the merchant step alone gives a rule's merchant, then a merchant name" (`guessMerchant`); "skips a merchant whose auto match is off, and offers no new one of that name"; "nothing known leaves the category empty" (`category` null); "offers a new merchant for an unknown shop"; "a refund takes the category of a payment of exactly its amount within 90 days" (refund +20.00 on 30 Nov; Amazon −20.00 Electronics on 7 Nov and −35.00 Books on 20 Nov → Electronics; the −20.00 on 1 Aug alone → no refund guess). zones.spec: "a journey covering the moment gives its rows' zone" (a journey 1–10 Nov with a row in Asia/Yerevan; a typed Berlin row 2 hours away → Asia/Yerevan, `journey`); "else a typed row within 36 hours" (35 h → its zone; 37 h → the statement's); "a journey with no start is skipped"; "coordinates beat the stored zone" (a row saved in Europe/Berlin at 40.18, 44.51 with a stub `zoneAt` → `Asia/Yerevan`, `coordinates`) (Claude's call: the zone from a row's coordinates); "an imported row is no typed row" (a row whose source is `bank` is passed over; one whose source is `now` counts as typed).
- [ ] **Step 2: Run** `npx vitest run src/import/__tests__/memory.spec.ts src/import/__tests__/zones.spec.ts`: FAIL.
- [ ] **Step 3: Implement.** In the worktree: `rm node_modules && npm ci && npm install --save-exact @photostructure/tz-lookup@11.8.0`; the chunk.
- [ ] **Step 4: Run** the same: PASS; then the gate.
- [ ] **Step 5: Commit** `git add package.json package-lock.json vite.config.ts src/import && git commit -m "feat(import): guess what a line is; the zone of a new transaction"`

### Task 16: What each Revolut line becomes, and completeness (design §11.1, §9.2)

**Files:** create `src/import/revolutPlan.ts`, `src/import/autoSummary.ts` and their specs; modify `src/transactions/autoNote.ts` (+ spec).

**Interfaces:**
- Produces:
  ```ts
  export type PlanUnit =
    | { kind: 'single'; line: ParsedLine; account_id: ShortId; at: Date; timed: boolean }
    | { kind: 'pair'; out: ParsedLine; in: ParsedLine; from: ShortId; to: ShortId; at: Date; timed: boolean }
  export interface PlanContext { fee: ShortId | null; tax: ShortId | null; cash: Readonly<Record<string, ShortId>>; zone: string; rateOn(day: string, from: string, to: string): number | null; currencyOf(account: ShortId): string | null /* as built, required: null = the line's own */ }
  export interface WaitingPart { slot: 'category' | 'fee' | 'tax'; from: MoneyAmount; to: MoneyAmount } // as built: a part that waits for a category, with its own amounts
  export type Planned = { input: TransactionCreateInput; missing: []; waiting: [] } | { input: TransactionCreateInput | null; missing: Missing[]; waiting: WaitingPart[] } // as built: `waiting` replaces a hidden WeakMap
  export function planTransaction(unit: PlanUnit, guess: Omit<Guess, 'zone'>, ctx: PlanContext): Planned
  export function accountSide(line: ParsedLine): MoneyAmount // CSV: Amount − Fee; a PDF or savings line: amount
  export function withToSort(input: TransactionCreateInput | null, missing: readonly Missing[], toSort: ShortId, waiting: readonly WaitingPart[] = [] /* as built: Planned.waiting */): TransactionCreateInput | null // fills missing categories with "To sort"; null while an account, a cash account or the rate is missing
  export function autoSummary(line: ParsedLine): Record<string, unknown>
  ```
- `planTransaction` follows design §11.1 row by row (amounts exact, parts adding up per side): card and rev payments (the fee part; the purchase side from the PDF, the fee part 0 there); refunds; top-ups and `Payment from …` (an income, or a transfer from `guess.other_account`); card top-ups (unequal sides in one currency); pairs; ATM (into `ctx.cash[currency]`, the fee part 0 on the cash side); interest (+Amount Interest, −Fee tax); charges (the fee alone). A line with evidence of another of Pavel's accounts and no leg found (no line in the review paired with it, Task 13, and no transfer row it adds to, Task 14) becomes a transfer to it, its other side at the day's rate when the currencies differ (as built, the review's ruling: the account's currency from `ctx.currencyOf`; with no rate that day the far side is 0 and `missing` holds `rate`, incomplete but not locked, for Pavel to type; a PDF purchase in the account's own currency is ignored). `transaction_at` = `momentAt(unit.at, ctx.zone)` for a timed line, noon of its date for a dated one; `transaction_at_source` `bank` (as built: nothing here marks a noon time; Task 18 records the planned time in `written.transaction_at`, and a later CSV line tells that a noon came from a date by its recorded line's `raw.parsed.started` being null, call 1); `description__auto` = `autoSummary(line)`.
- `missing` (design §9.2): `category` when the guess has none, `fee_category` / `tax_category` when a fee or tax part needs one not answered, `cash_account` for an ATM line in a currency with no cash account; `rate` (as built, the review's ruling) for a transfer between currencies whose day has no rate, its far side planned at 0; `account` is never set here: the review sets it for a line whose own account is undecided. A line missing only categories is incomplete and tickable; one missing `rate` is incomplete, not locked, until Pavel types the far amount; one missing an account is locked (call 4).
- `autoSummary` keys, empty ones left out: `text`, `source` (`Revolut CSV`, `Revolut PDF`, `Revolut CSV + PDF`, `Revolut savings statement`), `type`, `started`, `completed`, `booked`, `fee`, `paid`, `rate`, `at`, `card`, `reference`, `iban`. `autoNoteText` keeps `text` first and words the rest (`Statement:`, `Type:`, `Started:`, `Completed:`, `Booked:`, `Fee:`, `Paid:`, `Rate:`, `At:`, `Card:`, `Reference:`, `IBAN:`); the PROVISIONAL note in `autoNote.ts` becomes a pointer to this format.
- [ ] **Step 1: Write the failing tests.** A helper asserts each side's parts add up. "a card payment is an expense in the guessed category"; "a weekend fee is a part of its own" (−14.78, fee 0.15 → 14.93; parts 14.78 and 0.15); "with the PDF the purchase side is the paid amount" (5,800.00 AMD; the fee part 0.00 AMD); "a PDF line alone is dated at noon of its booking date, source bank"; "a refund is an income"; "a payment from one of your accounts is a transfer"; "a card top-up with a fee has unequal sides in one currency" (100.00 / 99.00; parts 99/99 and 1/0); "an ATM withdrawal moves money into the cash account"; "interest is one income with a negative tax part" (0.14, −0.04 → 0.10); "a charge is the fee alone"; "a pair is one transfer"; "a line with evidence and no leg is a transfer at the day's rate" (−200.00 EUR, rate 390 → 78,000.00 AMD); "a line nothing covers is incomplete" (`missing: ['category']`, input with no category part); "a missing cash account locks the line" (`missing: ['cash_account']`); "withToSort fills the missing categories"; autoSummary "summarises a linked line, leaving out empty fields"; autoNote "words the import's summary" (`{ text: 'REWE.de', source: 'Revolut CSV', fee: '0.15' }` → `REWE.de\nStatement: Revolut CSV\nFee: 0.15`).
- [ ] **Step 2: Run** `npx vitest run src/import/__tests__/revolutPlan.spec.ts src/import/__tests__/autoSummary.spec.ts src/transactions/__tests__/autoNote.spec.ts`: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same: PASS; then the gate.
- [ ] **Step 5: Commit** `git add src && git commit -m "feat(import): what each Revolut line becomes; complete or not"`

---

## Wave 4

### Task 17: The review (design §5 steps 5–7, §9)

**Files:** create `src/import/review.ts`, `src/import/balanceCheck.ts`, `src/import/__tests__/reviewFixtures.ts`, `review.spec.ts`, `balanceCheck.spec.ts`; modify `src/import/detect.ts` (`READERS` gains `revolutPdf`, `revolutSavings`; `readStatement` gains the PDF branch: a PDF's runs through `loadPdfjs` + `extractRuns` from Task 5's `pdfText.ts`, outside any database transaction) and `detect.spec.ts`, `src/import/types.ts` (`BalanceCheck.ignored`; a comment on `ParsedLine.fee` that a PDF line's fee is in `pdf.fee`; whatever a line missing `rate` needs; this task is alone in its wave), `src/import/revolutPlan.ts` (export `feeOf`, module-private as Task 16 left it).

**Interfaces:**
- Produces:
  ```ts
  export interface ReviewSnapshot {
    files: readonly StagedFile[]; lines: readonly StagedLine[]
    answers: StagedAnswers; newTags: readonly StagedTag[]
    recorded: readonly ImportLine[] // forKeys of the staged keys, plus inPeriod of the involved accounts
    claimed: ReadonlyMap<ShortId, ReadonlySet<UUID>> // claimedTransactionIds: per account, the rows its statement lines claimed
    rules: readonly ImportRule[]; examples: readonly ImportExample[]
    transactions: readonly Transaction[] // listForImport from the files' first day − transferDays
    refundable: readonly Transaction[] // listForImport from the files' first day − refundDays: the payments a refund may name (Task 15)
    around: readonly Transaction[] // rowsAround the files' period ± typedZoneHours
    loneLegs: readonly LoneLeg[]
    accounts: readonly Account[]; tags: readonly Tag[]; details: ReadonlyMap<ShortId, TagDetailValues>
    journeys: ReadonlyMap<ShortId, Pick<JourneyDates, 'start' | 'end'>> // the tags store's journeyDatesById
    zoneAt: ((lat: number, lon: number) => string) | null; rateOn(day: string, from: string, to: string): number | null
    balances: ReadonlyMap<string, MoneyAmount> // `${account_id}|${ISO}` → balanceBefore, for the instants balanceInstants names
    pickable: ReadonlyMap<string, readonly Transaction[]> // ref → Pavel's rows of its account within PICK_DAYS of its day, for "Pick one of my rows…"
  }
  export const PICK_DAYS = 14 // how far "Pick one of my rows…" looks around a line's day (design §18 leaves it to the builder)
  export function balanceInstants(s: Omit<ReviewSnapshot, 'balances'>): { account_id: ShortId; at: Date }[]
  export function missingPocketStatements(files: readonly StagedFile[], lines: readonly StagedLine[]): string[] // pockets named by a Revolut statement's lines with no savings statement among the files (design §12)
  export function buildReview(s: ReviewSnapshot): Review
  export function allAsIsRefs(review: Review): string[] // every row of New, Transfer pairs, Completes and Adds to your row, every bridged line, plus the ticked rows of Waits and Seen before
  export function tickedRefs(review: Review): string[] // the ticked rows, plus every bridged line (it goes without a tick)
  export function balancesBefore(s: ReviewSnapshot): BalanceCheck[]
  export function balancesAfter(s: ReviewSnapshot, review: Review): BalanceCheck[]
  ```
- In order: drop the 0.00 lines (`dropped`); lines of parts answered `ignore` → `seen` ("Ignored by your rule"); each line's account (a part's answer, from `answerPart(part, allParts, ranked, rules)`, Task 12's one call, which itself answers `{ line_by_line: true }` for a pocket product's lines naming no pocket; a line naming no pocket: a savings statement in the review that names it, its `pocket` decision, or `waits` `no_pocket`, locked); within the review, bridged lines become one line (`bridgeInReview(keyed, lines)`, Task 11: the CSV's key and time, the PDF's or savings statement's details through `withPdf`-like merging); key and look up (Task 11: `lookUp(keyed, lines, recorded, tolerances, pocketAccounts)`, its fifth argument built per ref with `pocketAccountsOf(file.answers, line)` from each `StagedFile.answers`), reverted lines included: a reverted line is keyed and looked up before it is dropped, since one that finds its pending row is `pending_reverted` (or `pending_ambiguous` with `reverted`), and only the others are `dropped`; pair (Task 13: each `PairLine` with `day`, the bank's civil day at its place from the file's zone, and `source`; `loneLegFor(line, legs, tol, s.rateOn)`; a line whose identifier names another of Pavel's accounts gets it as `other_account`); guess (Task 15, with `refundable`) and the zone (`zoneFor`); match the rest (Task 14: each `MatchLine` with `amount` = `accountSide(line)` (Task 16), never `ParsedLine.amount`; `fee` = `feeOf(line)` (`revolutPlan.ts`, exported by this task; it falls back to `pdf.fee`), never `ParsedLine.fee` alone, which is 0 on a PDF line; `day` the bank's civil day at its place (a booking-dated line: its booking date); `counterpart` the cash account answered for an ATM line's currency, else null; `ctx.placeNames` with the names of the places a location lies within as well; and `claimed` as `(account, id) => s.claimed.get(account)?.has(id) ?? false`; an `add` on evidence of another of Pavel's accounts shows under Transfer pairs) and the lone legs (Task 13: `waits` `lone_leg`, its proposal an `add` that turns the leg into a transfer); plan (Task 16: `PlanContext.currencyOf` from the accounts, required; `withToSort(input, missing, toSort, planned.waiting)`).
- Task 9's PDF lines: `amount` is the account's net side and `date` the booking date (the start date in Pending and Reverted), which Task 11's keys and bridges assume. This task adds to the contract's `ParsedLine.fee` a comment that a PDF line's fee is in `pdf.fee`.
- What `lookUp` found (Task 11): `pending_ambiguous` waits with reason `ambiguous`, its `pending` rows (one per transaction) the candidates to complete or, with `reverted`, to undo; it is never `new`. A waiting line's proposals leave out a pending row another line of the review has taken (a reverted Kiosk −7.50 and a completed Corner Bakery −7.90 both found one hold by its day: once one takes it, the other no longer proposes it). A `completes` or `pending_reverted` whose pending row's transaction is deleted (`lookUp` cannot see a transaction's liveness; Pavel may have deleted it, or accepted a twin's undo) never completes a tombstone: the line offers `import_again` (which group shows it, and with which words, is this task's call, recorded).
- `readStatement`'s PDF branch: a file's "Not readable" reason (`error`, which may quote statement text) is shown on screen only: never logged, never put in the sync error state, never sent anywhere.
- A `create` proposal's id comes from `importTransactionId` (Task 11), never `nameBasedId` directly: Task 18 makes that id time-ordered as well as deterministic (design §6.5) by changing the function and its callers.
- Groups, words and defaults (design §9.1, §9.2): New, Adds to your row, Transfer pair and Completes ticked; Waits unticked; Seen and Dropped not offered. `why` and `default_text` in Pavel's words ("Default: adds the bank's data to your row at 18:30"; for `same_day_far`, "Default: two separate transactions"). `choices` in this order where they apply: add to a candidate, use the bank's amount, two separate transactions, pick one of my rows (offered on every line that is not seen or dropped, with `pickable`), ignore, a pocket or an account, link the transfer, update or keep, delete; `preselected` from the match. A line with no account of its own (one naming no pocket) is offered Ignore only when its file answered a pocket of the same product and currency (Task 18 records it under the first such account by id, where Task 11's `lookUp` looks for it); otherwise it offers the pocket and account choices only. Whether a `transfer_suggested` match's choice is Task 14's `add` or the contract's `link_transfer` is this task's call, recorded. Two lines never add to one row: several waits may list one contested row (Task 14), and a manual pick may name a row another line takes, so when a decision gives a row to one line, the review drops it from the other lines' candidates and refuses a second `add` or `pick` on it. A dated line that settled in Task 14's first step never saw its ±1-day rows; "Pick one of my rows…", offered on every line, is how Pavel gives it another.
- Incomplete lines (`missing` holds only categories) wait with reason `incomplete`, tickable; ticked, their proposal fills "To sort" (`withToSort`): a live category named "To sort" when one exists, else one minted once in the staged `new_tags` (design §9.5: created the first time it is needed). A line missing an account is locked.
- A line missing `rate` (Task 16: a transfer between currencies whose day has no rate) has an input whose far side is 0. "Import all as is" and the ticks take a line as complete by `missing.length === 0`, never by `input !== null`, and `withToSort` refuses a line while `rate` is missing; a kept edit that types the far amount rebuilds the far side's parts and drops `rate` from `missing` (else `PartsSumError`, or `withToSort` keeps refusing it). Which wait reason and words such a line shows is this task's call (the contract's `WaitReason` has none for it, and this task alone edits the contract), recorded.
- Every pair (a pocket move, an own transfer) needs a category part (transaction rules): Task 15's guess, or a default this task chooses and records as a call; else every pair would be incomplete although Transfer pairs are ticked by default. `withToSort` on a pair in `allAsIsRefs` must give a complete transfer.
- The fee and Pavel's amount (design §9.3, round 2): where a line meets a row of Pavel's (a pending completion, a changed line), an amount equal to the bank's amount plus the fee (what left the account) is no edit and no conflict — the fee still goes into its own fee part; an amount that differs by anything the fee does not explain waits (`amount_differs`, or `pending_edited` for a completion) with `highlight: true`. A pick is Pavel's own choice: it does not wait (confirmed by Pavel, 2026-11-29), and its `highlight` shows the correction it makes.
- "Pick one of my rows…" (design §9.3): a `pick` decision makes the line `adds` with the proposal `add` to that row, correcting its account-side amount (the parts in proportion) and its time to the bank's, the change in `preview`.
- "Combine into one" (design §9.8): lines of one account whose choices share a `combine` group become one row (`refs` all of them): the proposal `create` of one transaction of their sum (the id from the smallest line id, the first line's guesses, every line's text in `description__auto`), or, with a `pick` decision on the group (held on its first line's choice, Task 19), an `add` to that row. Nothing combines lines by itself.
- `seen`: a key seen → `recorded`, `transaction_deleted` when its transaction is deleted, an ignored one or a deleted one offers `import_again`. A `bridged` line is `seen` with `bridged: true` and the proposal `add` that records it `joined` and brings what the earlier source lacked: a CSV after its PDF the Started moment (when the PDF line's written `transaction_at` still holds), a PDF after its CSV the purchase side, the acceptor and the IBAN in the summary; it goes with the next Import without a tick (call 2): `allAsIsRefs` and `tickedRefs` always include it, and Task 18's `leavingRefs` never does (design §7.2). `changed` waits; ticking records the new raw and puts the new fee into the fee part while the fee part still holds what the line wrote (design §9.3). `completes`: proposal `complete` when every field the pending line wrote holds its value, else `waits` `pending_edited`. `pending_reverted` waits; ticking deletes (`delete_pending`), and its other choice, "Keep it", is `ignore`; either way Task 18 records the reverted line `skipped`, so a later export sees it.
- A decision moves the line to its group and ticks it (an `ignore` → `seen`, "Ignored by you", proposal `ignore`). A kept edit replaces the plan's input except `description__auto` and a `transaction_at` whose wall clock and zone are unchanged (the line's own, with seconds); with such an unchanged time it also keeps the plan's `transaction_at_source` (`bank`), and a changed time becomes `typed`. Kept edits', staged rules' and staged new tags' tag ids follow merges through the merge chain (`mergeChainEnd`, `src/db/mergeChain.ts`), since a tag merge does not rewrite the staging database; a kept edit naming a deleted tag drops that field back to the guess; an id not in the tags table yet is a tag still to be created.
- Balances (design §11.2) through `balanceGroups(files, models, answers, parts)` (Task 12; its fourth argument is each file's `partsOf`), each staged file's balance models found through `READERS` by `file.format` (the reader's `balance_models`, Task 8). A part answered `line_by_line` has no account, so a shared group's sum may leave out an account only such lines touch: this task decides whether to add it, and records the call. Before Import, each group's opening balance (`openingBalance(hints, lines, { feeOnTop })`, Task 12; `feeOnTop` is the format's, Revolut's true; where a format declares it is this task's call) against the app's balance before its first line; after Import, the app's balance through the Started moment (or the date) of the group's last completed line against that line's balance, `waiting` naming the lines still staged there, `ignored` the lines ignored in the period, each with its text, day and amount from `recorded` (this task changes `BalanceCheck.ignored` in the contract to `{ id: UUID; text: string; day: string; amount: MoneyAmount }[]`), `unmatched_rows` Pavel's rows on its accounts in the statement's period that no bank line was matched to or added to (design §11.2, round 2), and `probable_opening` an income on one of its accounts that no import line made, in the file's period, equal to the difference within one minor unit (it is named, never called wrong). Every app balance comes from `s.balances` (corrections included).
- [ ] **Step 1: Write the failing tests** (`reviewFixtures.ts`: `snapshot(over)` with accounts Revolut EUR, Rainy day, Holiday, Cash EUR, Joint EUR, idbank AMD; categories Food › Groceries, Household, Bank fees, Taxes, Interest; merchant Rewe (synonym `REWE.de`, default Groceries); answers fee, tax and cash EUR; one CSV answered `Current` → Revolut EUR, `Rainy day` → Rainy day; `rateOn` stubbed).
  - "groups a statement as the mockup does" (a typed Rewe row −31.20 at 10:05 and its line at 10:05:12 → `adds`; a known Lidl line → `new`; a pocket move → one `pair` row with both refs; a reverted line → `dropped`; counts).
  - "Import all as is leaves an incomplete line" (`nahkauf` −11.99, nothing known → `waits` `incomplete`, unticked, not in `allAsIsRefs`; ticked → its proposal's category is the minted To sort).
  - "a line naming no pocket waits, locked, until a savings statement or Pavel names it" (with a staged savings statement naming Holiday on that day and amount → assigned to Holiday).
  - "a PDF imported after its CSV adds to the same transaction" (CSV recorded with a transaction; the PDF line → `seen`, `bridged`, proposal `add` with the AMD purchase side).
  - "a bridged line goes with Import selected without a tick" (in `tickedRefs` and `allAsIsRefs` while unticked).
  - "a CSV imported after its PDF brings the times" (the PDF line wrote noon, `bank`; the CSV line's proposal sets the Started moment).
  - "an amount holding the fee is no edit; one 0.07 € off waits, highlighted" (a pending −14.78 line, Pavel changed its row to −14.93 (fee 0.15 included) → the completion goes in with a fee part of 0.15; changed to −14.85 → `pending_edited`, `highlight: true`).
  - "Pick one of my rows corrects the row picked" (Pavel's row −18.30 three hours from the line −18.62 → `pick` → `adds`, the preview's amount −18.62 and the bank's time).
  - "three lines combined become one transaction of their sum" (taxi lines −2,000, −1,500 and −2,000 AMD sharing a `combine` group → one row, `refs` three, the proposal's amount −5,500 AMD).
  - "names the pocket statements missing" (a CSV naming Rainy day and Holiday, a savings statement of Holiday staged → `missingPocketStatements` `['Rainy day']`).
  - "a lone first leg is proposed as a transfer and waits" (`lone_leg`, the proposal turns the expense into a transfer to Joint EUR).
  - "a receipt an hour off is proposed as the same payment" (`hour_off`, `preselected` add).
  - "a transfer naming one of your accounts adds to the transfer row you typed" (an identifier rule maps `****5678` to idbank AMD; Pavel's transfer row a day later → under Transfer pairs, proposal `add`, no second transfer).
  - "a line naming no pocket offers Ignore only when its file answered a pocket" (answered Holiday → Ignore among the choices; no pocket answered → only the pocket and account choices).
  - "a kept edit with the bank's time keeps the source bank; one with a changed time is typed".
  - "To sort is reused when a live category of that name exists" (no new tag staged).
  - "a refund takes the category of a payment from before the files" (the payment 40 days before the file's first day, in `refundable`).
  - "a reverted line kept is ignored" ("Keep it" → `ignore`, the line under Seen before).
  - "a seen line is not offered, an ignored one can be imported again"; "Decide moves a line to the group it chose, ticked"; "a kept edit replaces the guess but keeps the summary and the seconds"; "completes a pending row, and asks when the fields it wrote were edited" (an edited note does not count; an edited amount does); "two files of one account show each line once"; "the words are Pavel's" (`why` and `default_text` hold "Default: adds the bank's data to your row at …", never "joins" or "If ticked").
  - "a reverted line is keyed before it is dropped and proposes undoing its pending row" (a recorded CSV pending row; its reverted line → `waits` `pending_reverted`; a reverted line with no pending row → `dropped`).
  - "a completion found only by its day waits with its pending rows offered" (two equal holds on one day, a PDF line booked two days later → `waits` `ambiguous`, both rows among the candidates).
  - "a waiting line no longer proposes a hold another line took" (Kiosk −7.50 reverted and Corner Bakery −7.90 completed, one hold found by its day).
  - "a completion whose transaction was deleted offers import again" (the pending row's transaction deleted → `import_again` among the choices, no `complete` proposal).
  - "a line naming no pocket is looked up under its file's pocket accounts" (recorded under the Holiday account; its file answered Holiday → `seen`).
  - "a PDF line's fee reaches matching" (a PDF card line out €14.93 with `Fee: €0.15`, read without its CSV, so booking-dated; a typed row of 14.78 two days before its booking date → `waits` `booking_date`, its candidate `exact_amount` true with the reason "the fee explains 0.15").
  - "an ATM line is suggested only the move into its cash account" (the cash account answered for EUR; a transfer row to another bank the same day is not proposed).
  - "two lines never add to one row" (two waits listing one row: an `add` decided for one drops it from the other; a second `pick` of it is refused).
  - "a transfer with no rate waits until its far amount is typed" (−200.00 EUR with evidence of idbank AMD, no rate → waits, not in `allAsIsRefs`, ticked it imports nothing; a kept edit with 78,000.00 AMD → complete, `rate` gone).
  - "a pocket move goes in with Import all as is" (its pair has a category part and is in `allAsIsRefs`, complete).
  - detect.spec: "recognises a Revolut PDF and a savings statement" (each through a fake `PdfjsLike` whose runs are made with `runFixtures.ts`); "lists a PDF whose dates cannot be read as Not readable, with the reason".
  - balanceCheck.spec: "a file whose opening balance continues the account's says so" (1,240.18 before the first line; first line Balance 1,227.84 after −12.34); "pockets of a product declared shared are compared as one sum, and a per-pocket statement per pocket"; "after Import a difference names the waiting lines, the ignored lines and the rows no bank line matched" (a typed row of the period with no line → in `unmatched_rows`; an ignored line → in `ignored` with its text, day and amount); "an app balance starts from a correction"; "names a possible starting income without calling it wrong".
- [ ] **Step 2: Run** `npx vitest run src/import/__tests__/review.spec.ts src/import/__tests__/balanceCheck.spec.ts src/import/__tests__/detect.spec.ts`: FAIL.
- [ ] **Step 3: Implement** `buildReview`, `allAsIsRefs`, `tickedRefs`, the balance checks, the registry wiring and `readStatement`'s PDF branch.
- [ ] **Step 4: Run** the same: PASS; then the gate.
- [ ] **Step 5: Commit** `git add src/import && git commit -m "feat(import): build the review"`

---

## Wave 5

### Task 18: Committing an import, with the decision log (design §6.1, §9.3–§9.5, §9.7, §14)

**Files:** create `src/import/commitPlan.ts`, `src/import/commit.ts`, `src/import/decisionLog.ts` and their specs; modify `src/db/uuid.ts` (+ its spec: the time-ordered deterministic id), `src/import/keys.ts` (`importTransactionId`) and its callers, the comment over `ROWS_PER_CSV_FILE` in `src/sync/csvCodec.ts` and the README text in `src/sync/GitHubCsvBackend.ts`, and CLAUDE.md ("Primary keys"; this task is alone in its wave).

**Interfaces:**
- Produces:
  ```ts
  // commitPlan.ts
  export const MAX_BATCH = 300
  export function batchSizes(lines: number, maxBatch = MAX_BATCH): number[] // n = ceil(N / maxBatch) batches of ceil(N / n) lines: 302 → [151, 151]
  export interface CommitUnit { refs: string[]; writes: BulkWrite[]; records: ImportLineWrite[]; newTags: NewTagInput[]; outcome: 'created' | 'pair' | 'added' | 'completed' | 'ignored' | 'deleted' | 'recorded' }
  export function planCommit(review: Review, refs: readonly string[], mode: 'import' | 'ignore', snapshot: ReviewSnapshot, stamp: string): CommitUnit[]
  export function leavingRefs(review: Review, snapshot: ReviewSnapshot, committed: readonly string[]): string[] // seen (unticked; never a bridged line, which is committed), dropped, copies, and the lines of PDFs and savings statements whose CSV leaves
  export function batchesOf(units: readonly CommitUnit[], maxBatch = MAX_BATCH): CommitUnit[][] // filled up to batchSizes' size without splitting a unit; if a batch would then pass maxBatch, one more batch is added and the units spread again
  // decisionLog.ts
  export function decisionFor(line: ReviewLine, chosen: DecisionRecord['chosen'], at: string): DecisionRecord
  // commit.ts
  export interface CommitDeps { transactions: TransactionsRepository; lines: ImportLinesRepository; rules: ImportRulesRepository; staging: ImportStagingRepository /* over the staging database */ }
  export function writeCommit(deps: CommitDeps, units: readonly CommitUnit[], extras: { rules: ImportRuleInput[]; leaving: string[] }, stamp: string, opts?: { maxBatch?: number }): Promise<{ written: CommitUnit[]; error: Error | null }> // opts.maxBatch goes to batchesOf (tests pass 1)
  ```
- Units: `create` (id `importTransactionId`, recorded `imported`, or `pending` for a pending line); `revive` (a `create` write on the existing id); `add` — fills only what the row lacks (the merchant, the purchase side with the parts' world sides in proportion and the remainder on the largest part, `description__auto` when NULL), makes the time more precise (a `now` time takes the bank's moment and source `bank`; a typed time to the minute gains the bank's seconds and keeps `typed`, call 3), and with `use_bank_amount` changes every category part in proportion to its amount, the remainder on the largest part (design §9.3); the lone-leg `add` sets the missing account and its side, making a transfer; recorded `joined`. `complete` (the completed line under its own key, `imported` or `joined` like its pending row, the pending row `replaced` with `replaced_by`; the update rescales a split's parts in proportion, so a receipt's item parts take a new amount, design §9.7). `ignore` (`skipped`, no transaction; a line with no account of its own, one naming no pocket, is recorded under the first account, by id, that its file answered for a pocket of the same product and currency, where Task 11's `lookUp` finds it again; Task 17 offers Ignore only when there is one). `delete` (a soft delete; the pending row is marked so no later line completes it, see "Pending rows" below, and the reverted line is recorded `skipped`, so a later export sees it; "Keep it" is an `ignore` and records it `skipped` too). `record` (the raw written again; the fee part updated when §9.3's rule allows).
- Round 2 (design §9.3, §9.8): a `pick` unit is an `add` that also sets the row's account-side amount (its parts in proportion, the remainder on the largest) and its moment to the bank's, its record's decision `by: 'pavel'`, proposed nothing. A combined group is one unit: a `create` of their sum (every line recorded `imported` to it) or, picked, an `add` to that row (every line `joined`). The fee: an `add` or `complete` onto a row whose amount holds the bank's amount plus the fee splits the fee into its own fee part (the purchase part reduced by it), no conflict; a row holding the price without the fee (matched because the fee explains the difference, Task 14) gets the fee part added and its total raised to what left the account (call 5).
- Every record's `raw` is `rawOf(line)` (Task 11): the file's own fields plus `parsed`.
- **Ids** (design §6.5; the manager's ruling, 2026-11-29): a transaction the import creates takes "a UUIDv7-shaped id whose 48-bit ms time is the line's moment and whose remaining bits come from the name hash of the line key", made by a new helper beside `nameBasedId` in `src/db/uuid.ts`. `importTransactionId` (`keys.ts`, today `nameBasedId('import_transaction', <the smallest line id>)`) uses it, so two devices still make the same id, and the GitHub CSV files, sliced by id order with `ROWS_PER_CSV_FILE` fixed, do not churn after an import. Twins of one key at one moment must still get different ids, so the hash covers the occurrence as the line id does. Which line's moment a pair's or a combined group's id takes is this task's call, recorded. The comment in `csvCodec.ts` and the README in `GitHubCsvBackend.ts` then count imported transactions among the time-ordered tables, and CLAUDE.md "Primary keys" names the helper.
- **The stamp** is minted at commit time, when Import is pressed, not when the review was built, so a merge that falls back to the timestamp cutoff sees the commit as new.
- **A row deleted since the snapshot:** inside each batch's database transaction, before an `add`, `complete` or `record` unit writes to a row, re-read whether the row is live; a row deleted after the snapshot (by Pavel or a sync) refuses that unit, its line staged again for the next review, and a tombstone is never patched. Undo (Task 20) is excepted.
- **A partial commit:** when a later batch throws, the caller (Task 19's store) still calls `wroteMany` for the batches already written.
- **`written`:** `written.transaction_at` is the planned `transaction_at` (Task 16's); a dated line's noon is told by its recorded line's `raw.parsed.started` being null (call 1), with no flag. The tag ids in a recorded line's `written` are resolved through the merge chain (`mergeChainEnd`) before "edited since" compares them.
- **Pending rows:** a completion replaces every pending row of its hold on the transaction, each `replaced` with `replaced_by` the completed line's row, never only the proposed one: a CSV pending row and a PDF pending row of one hold share one transaction, and a leftover pending row could later be completed by a different payment. An accepted revert (`delete_pending`) also marks its pending row so it is never a candidate again; which state, within 010's checks, is this task's call, recorded (for instance `replaced`, `replaced_by` the reverted line's row).
- **One row, one line:** a line is complete by `missing.length === 0`, never `input !== null` (a line missing `rate` has an input whose far side is 0): a line still missing `rate`, an account or a cash account is never written, while a ticked line missing only categories goes in through `withToSort` ("To sort", design §9.5); and `planCommit` refuses a commit in which two units add to one row (two waits may list one contested row; a manual pick may name a row another line takes), naming the lines.
- `written` holds, per line, the transactions columns it set or filled and their values; "edited since" compares only those (design §9.7). Every record carries `decisionFor`: what was proposed (the outcome, every candidate with its score and reasons, each guess with its source) and what was chosen, by the app (a line that went in by its default) or by Pavel (a tick on a waiting line, a decision, an edit), at the stamp.
- `writeCommit`, per batch: first one `writeBatch` on the app's database, its `alsoIn` recording the batch's lines (the first batch also saves the staged rules and creates every unit's `newTags` once, ids the tags table already holds left out); then one transaction of the staging database (`staging.transaction`) takes the batch's lines out of staging (`removeLinesIn`) and sets the imported marker (the stamp) of the files those lines came from. After the last batch that staging step also removes `extras.leaving` (they count in `not_again`), sets the marker of their files and of every file in review left with no staged line (an unrecognised one too), and clears `rules` (`valueIn('rules', null)`). `setImportedIn` returns each file's former marker (`FileMarker[]`); a file touched by several batches of one commit keeps its FIRST former marker, and the staging step ends by writing `last_commit` (`setLastCommitIn(tx, { stamp, created, added, pending, recorded, files, lines })`, Task 20 gives the fields' meaning). Tag ids in staged rules, new tags and kept edits are not redirected by a tag merge (staging is another database): resolve them through the merge chain (`src/db/mergeChain.ts`) before use. No step deletes a file row: the files stay on the device, with their bytes, until Pavel removes them (design §12.1; Task 2's repository). No transaction spans the two databases (no ATTACH, design §6.3). A comment in `commit.ts` says why clearing staging after the main write is safe: should the staging step fail, or the tab close in between, the lines stay staged though recorded, and a repeated commit adds nothing, since their keys find them recorded and they come back as "seen before". One stamp for every batch. A batch that throws stops the commit: earlier batches stay, its lines and later ones stay staged, and the error is returned with what was written; a staging step that throws stops it the same way, its batch written.
- [ ] **Step 1: Write the failing tests.** commitPlan.spec: "splits 302 lines into two batches of 151" (`batchSizes(302)` → `[151, 151]`; 300 → `[300]`; 601 → `[201, 201, 199]`); "batches never split a unit, and none passes 300" (599 singles then a pair at lines 300–301: no batch holds more than 300); "a new line creates a transaction with an id from its line"; "a pair creates one transaction from the smaller line id"; "an add fills only what the row lacks"; "an add gives a one-currency row the paid foreign amount"; "using the bank's amount changes every part in proportion" (15.00 + 3.30 = 18.30 → 18.62: 15.26 and 3.36; with a remainder: 20.00 + 5.00 + 5.00 = 30.00 → 30.20: 5.03 and 5.03, and the cent of rounding goes to the largest, 20.14); "a time typed as now takes the bank's moment" (`now` 18:42 → 18:30:20, `bank`); "a typed time to the minute gains the seconds" (18:30 → 18:30:20, still `typed`); "a lone first leg becomes a transfer"; "completing a pending row replaces it in the same unit and rescales item parts" (parts Groceries 10.00 + Household 4.78 written by a receipt-like edit, amount 14.78 → 15.12: 10.23 and 4.89); "a categories edit does not block a pending update of the amount" (`written` holds amount and fee part only); "ignore records the line without a transaction"; "ignoring a line naming no pocket records it under the file's first pocket account" (two pocket accounts answered → the one with the smaller id); "deleting a reverted pending row records the reverted line as ignored"; "a pick corrects the row and logs Pavel's choice" (row −18.30 at 15:30, line −18.62 at 18:31:04 → patch amount −18.62 and the bank's moment; `by: 'pavel'`, `outcome: 'add'`); "a combined group creates one transaction of their sum" (three taxi lines → one `create` of −5,500.00 AMD, three records pointing to it); "a combined group picked adds all lines to one row" (three `joined` records, one `update`); "a row holding the fee gets its fee part split out" (row −14.93 one part Groceries, line −14.78 fee 0.15 → parts Groceries 14.78, Bank fees 0.15, total unchanged); "a row holding the price without the fee gets the fee added" (row −14.78 → total −14.93, a fee part 0.15); "every record carries its decision" (a waiting line ticked by Pavel → `by: 'pavel'`, its two candidates with scores and reasons; a New line → `by: 'app'`); "leavingRefs takes the unticked seen lines but never a bridged one"; "an imported transaction's id is the same on every device and sorts by its line's moment" (uuid.spec too: the helper's time bits are the moment, the rest the name hash); "twins of one key at one moment get different ids"; "a completion replaces every pending row of its hold" (a CSV and a PDF pending row on one transaction → both `replaced`); "an accepted revert marks its pending row so no later line completes it"; "two units adding to one row are refused"; "a line still missing its rate is never written". decisionLog.spec: "decisionFor records the candidates, the guesses and who chose" (each candidate's score and reasons, each guess's field, value and source, `chosen.by`). commit.spec: "writes transactions, records lines and takes them out of staging"; "the commit keeps the file on the device, marked imported" (a CSV whose every line is committed: no staged line is left, the file row is still there with the commit's stamp as its imported marker, and its bytes come back unchanged; a second file with a line still waiting keeps that line and gets the marker too); "the second import of the same file adds nothing"; "importing a line again revives its deleted transaction"; "a refused batch keeps the earlier batches and stages the rest" (three units, `writeCommit(…, { maxBatch: 1 })`; the second names a category deleted after the review → error; the first recorded with its transaction; the rest staged and unrecorded); "a failure after the main write leaves the lines staged, and a repeated commit adds nothing" (a staging repository whose `removeLinesIn` throws once: the batch's transactions and records exist, its lines are still staged; the review rebuilt from them shows them under Seen before; committing again creates no transaction); "saves the staged rules and creates each new tag once"; "stamps every row of one import alike"; "an add onto a row deleted after the review is refused and its line stays staged".
- [ ] **Step 2: Run** `npx vitest run src/import/__tests__/commitPlan.spec.ts src/import/__tests__/commit.spec.ts src/import/__tests__/decisionLog.spec.ts`: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same: PASS; then the gate.
- [ ] **Step 5: Commit** `git add src/import && git commit -m "feat(import): commit in even batches, with the decision log"`

---

## Wave 6

### Task 19: The import store

**Files:** create `src/stores/importReview.ts`, `src/stores/__tests__/importReview.spec.ts`, `src/import/saveFile.ts` (Download's save); modify `src/components/budgets/__tests__/dbInitMock.ts` (getters for the three import repositories and `getBalanceCorrectionsRepository`, and the staging database: `initStagingDatabase`, `getStagingDatabase`, with `getImportStagingRepository` over a second in-memory database migrated with `STAGING_MIGRATIONS`; Task 21 and page Task P1 reuse it).

**Interfaces:**
- Produces (the page plan uses exactly these names):
  ```ts
  export type ImportPhase = 'empty' | 'accounts' | 'review' | 'result'
  export interface StagedFileView extends StagedFile { lines: number; parts: PartView[]; zone_note: string | null; missing_pockets: string[] } // a file in review; missing_pockets: missingPocketStatements, on a Revolut statement's file (design §12)
  export interface DeviceFileView { id: UUID; name: string; format: FileFormat; period: { from: string; to: string } | null; size: number; imported_at: Date | null; waiting: number } // a file kept on the device (design §12.1); waiting: its lines still staged
  // staged: Ref<readonly StagedLine[]>, the staged lines as parsed (the page's Decide panel, dialog and result read them)
  // deviceFiles: Ref<readonly DeviceFileView[]>, every file kept on the device, newest first ("Files on this device")
  // received: Ref<{ added: string[]; already: string[] } | null>, the names receiveShared last staged and those already kept; cleared by the next addFiles or answer
  export const useImportStore = defineStore('import', () => ({
    loaded, error, phase, files, review, prompts, answers, staged, result, importedSoFar, rules, deviceFiles, received,
    load(): Promise<void>,
    addFiles(files: readonly File[]): Promise<{ added: string[]; already: string[] }>,
    receiveShared(files: readonly File[]): Promise<{ added: string[]; already: string[] }>, // files another app shared to the app ("Send to", page Task P14), staged as addFiles stages a drop
    removeFile(id: UUID): Promise<void>, // a file in review or a kept one: the file and its staged lines leave the device; recorded lines and transactions stay
    downloadFile(id: UUID): Promise<File>, // the kept bytes as a File under the original name, handed to saveFile
    answerPart(fileId: UUID, part: PartKey, answer: PartAnswer): Promise<void>,
    setZone(fileId: UUID, zone: string): Promise<void>,
    answerPrompt(prompt: PromptKey, id: ShortId): Promise<void>,
    setTicked(refs: readonly string[], ticked: boolean): Promise<void>,
    decide(ref: string, decision: Decision): Promise<void>,
    keep(ref: string, edit: KeptEdit, also: { applyToOthers: boolean; always: boolean }): Promise<void>,
    saveNow(ref: string, edit: KeptEdit, also: { applyToOthers: boolean; always: boolean }): Promise<void>, // keeps the edit, then imports this row through the same commit path
    setCreateMerchant(ref: string, on: boolean): Promise<void>,
    combine(refs: readonly string[]): Promise<void>, // lines of one account; refuses otherwise ("Combine lines of one account only")
    pickableFor(refs: readonly string[]): Transaction[], // Pavel's rows of the lines' account within PICK_DAYS of their days, for "Pick one of my rows…"
    uncombine(ref: string): Promise<void>,
    importSelected(): Promise<CommitResult>, importAllAsIs(): Promise<CommitResult>,
    allAsIsCounts, // ComputedRef<{ total: number; waitingTicked: number; waitingLeft: number; incompleteLeft: number }>
    ignoreSelected(): Promise<void>, discard(): Promise<void>, dismissResult(): void, // discard: every staged line, and the files no Import has read, leave the device; imported files stay (design §9.5, §12.1)
    saveRule(rule: ImportRuleInput): Promise<void>, removeRule(id: UUID): Promise<void>,
  }))
  ```
- `files` holds the files in review only: not imported yet, or with lines still staged (Task 2's `files()`); `deviceFiles` holds every kept file. `phase`: `result` while `result` is set; else `accounts` while a file in review has a part with no answer; else `review` while any file is in review; else `empty`, though files stay on the device. `setTicked` writes the choices and patches `ticked` in the held review without rebuilding it.
- Files on the device (design §12.1). `downloadFile` reads the file's name and bytes from staging, builds a `File` (a Blob under the original name; type `text/csv` for a CSV, `application/pdf` for a PDF, else `application/octet-stream`) and hands it to `saveFile` (`src/import/saveFile.ts`: an object URL on a hidden link whose `download` is the name, clicked, then revoked), and returns it. `removeFile` and `discard` re-read `deviceFiles`, and every commit (Import, Save now, Ignore selected, Undo) does too. `receiveShared` stages its files through the same path as `addFiles` and sets `received`, so the page can say which files came from another app.
- The snapshot's reads: `balanceBefore` (Task 7) for every instant `balanceInstants` names; Pavel's rows of each line's account within `PICK_DAYS` (`listForImport`) for `pickable`; `forKeys` and `inPeriod` (the lines recorded), `claimedTransactionIds` (per account), `examples` (first the merchants Task 15's `guessMerchant` gives the staged lines, then `examples(textMatches, merchantIds)`), `listForImport(accounts, firstDay − refundDays)` for `refundable`, `forTransactions` of the one-leg rows on Pavel's other accounts (the lone legs), `listForImport`, `rowsAround`, the tags store's `journeyDatesById`; for the account ranking, `forKeys` per part and `balanceBefore` per account in the part's currency; `rateOn` from `RateHistory` (`src/money/rateHistory.ts`, built from `AppliedRatesRepository.listAll`), the missing days asked of `RateService.ensureMany` in the background as the budgets store does, the review rebuilt when they arrive. The snapshot's `answers` are the live `cash`, `fee` and `tax` rules overlaid by the staged ones.
- A combined group's decision lives on its first line's choice (the ref `combine` names), and `decide` on any member writes it there. A pick for a selection is `combine(refs)` followed by `decide(refs[0], { kind: 'pick', transaction_id })`; the page follows this.
- The tag ids of staged rules, staged new tags and kept edits are resolved through the merge chain (`mergeChainEnd`, `src/db/mergeChain.ts`) before use: a tag merge does not rewrite the staging database.
- The first time a file is kept (`addFiles`, `receiveShared`), the store calls `navigator.storage.persist()` once, when the API exists, since staging may hold the only copy of a file received through "Send to" (a call, sensible); a refusal or a missing API changes nothing.
- A file's "Not readable" reason (`ReadResult.error`, which may quote statement text) is shown on screen only: never logged, never put in the sync error state, never sent anywhere.
- When `writeCommit` returns an error, the store still calls `wroteMany` for the batches it wrote (Task 18), then shows the error.
- Staging is the staging database (Task 2): `load()` first awaits `initStagingDatabase()`, and the snapshot reads the files in review, the staged lines and the values from it and everything else from the app's database, never in one transaction across both.
- Every other action writes to staging (or commits), then rebuilds the review from a fresh snapshot, every read and every lazy load (`loadPdfjs`, `loadZoneLookup`) outside any database transaction. `addFiles` reads each file (`readStatement`), names in `already` a hash already in review, stages the rest with every file's bytes (for Download and the page plan's crop) and the first and last day of its lines, links them, and chooses each CSV's zone. A hash kept on the device but not in review (imported, every line gone) is read into the review again under its own row (Task 2), as dropping a file that had left staging did before, so its lines show as Seen before or come back after an Undo whose staging step failed (Task 20). `keep` with `applyToOthers` copies the merchant and category to the other staged lines with the same `text_match` that have no edit of their own; `always` stages a `text` rule. `answerPart` stages a `part` rule, and `answerPrompt` a `cash`, `fee` or `tax` rule; each is saved with the Import like the others. Import takes one stamp, plans, writes, re-reads (`wroteMany`), sets `result` (with `balancesAfter`), refreshes `importedSoFar`, rebuilds. `saveNow` writes no `result`; the review rebuilds without the row.
- [ ] **Step 1: Write the failing tests** (a migrated in-memory database and an in-memory staging database behind `@/db/init`, through `src/components/budgets/__tests__/dbInitMock.ts` with the getters this task adds there; `File`s made from `csvFixtures.ts`): "stages a dropped CSV and asks for its accounts"; "a file dropped twice is staged once"; "a new store instance finds the staged review" (answers, ticks, decisions, kept edits); "answers move to the review"; "a range of boxes ticks in one write"; "Decide moves the line and ticks it"; "Keep for import with apply to others copies the category to the same text"; "Always stages a rule written with the import"; "Save now imports one row and leaves the rest staged" (its transaction exists; `phase` stays `review`); "Import selected writes the ticked lines and leaves the rest staged"; "Import all as is creates only complete transactions" (an incomplete `nahkauf` line stays waiting; `allAsIsCounts.incompleteLeft` 1); "Ignore selected remembers the lines as ignored" (`skipped` rows); "combine and uncombine three lines of one account, and refuse lines of two accounts"; "a pick is kept as a decision and survives a reload"; "a pick for a selection combines the lines and decides on the first" (`decide` on another member writes the first line's choice); "after an Import the fee question is not asked again" (the `fee` rule is saved with it, so a later review, after a Discard too, does not ask); "a refund finds a payment from before the files"; "names the pocket statements missing on the file"; "Discard forgets the review and records nothing" (the files not imported leave `deviceFiles`, an imported one stays); "removing a file takes its lines out"; "changing a file's zone keys its lines again"; "lines not offered leave staging with an Import"; "keeps an imported file on the device and downloads it byte for byte under its name" (Import every line of a dropped CSV: `phase` is `empty`, `deviceFiles` lists it with its period, size and imported marker, and `downloadFile` gives a `File` of that name and type whose bytes equal the dropped ones, `saveFile` mocked); "a file dropped again after its Import is read into the review again, its lines seen before"; "removing a kept file takes it off the device and leaves its transactions"; "the first kept file asks the browser to keep its storage" (`navigator.storage.persist` mocked: called once; without it nothing fails); "a refused batch still re-reads what the earlier batches wrote" (`wroteMany` called); "shared files are staged as a drop stages them and named as received" (`receiveShared` with a CSV and a PDF → both staged, `received.added` names them; one already in review → in `received.already`).
- [ ] **Step 2: Run** `npx vitest run src/stores/__tests__/importReview.spec.ts`: FAIL.
- [ ] **Step 3: Implement** `useImportStore` and `saveFile`.
- [ ] **Step 4: Run** the same: PASS; then the gate.
- [ ] **Step 5: Commit** `git add src && git commit -m "feat(import): the import store"`

---

## Wave 7

### Task 20: Undo of an import (design §9.6)

**Files:** create `src/import/undo.ts`, `src/import/__tests__/undo.spec.ts`; modify `src/import/commit.ts` (it writes the record, in its staging step), `src/stores/importReview.ts` (`undoLast(): Promise<void>`, `canUndo: ComputedRef<boolean>`, `undoBlocked: ComputedRef<string | null>`) and its spec.

- The commit writes, in the staging step after its last batch (Task 18), `last_commit` (the staging database's `import_staged_values`): the stamp, the transactions it created, for each row it added to the values its lines replaced, the pending rows it replaced with their former state, the import line ids it recorded, the staged lines it removed, and each file's imported marker before it (`files: FileMarker[]`, from `setImportedIn`; the commit deletes no file, design §12.1). The record's shape is `LastCommit` in `ImportStagingRepository.ts` (`stamp`, `created`, `added`, `pending`, `recorded`, `files`, `lines`; instants as ISO text in storage, a codec makes them `Date`s and the lines' money and moments again); this task may rename its fields, and the codec changes with them. Discard keeps it. `canUndo`: every such transaction and import line is live and still carries the stamp (nothing edited it since, by Pavel or a sync); else `undoBlocked` says why ("Undo takes back exactly what this import did, while nothing has changed those rows since; it goes once you edit one of them or a sync brings changes.").
- `writeBatch` (Task 7) throws on a `delete` of an id this device never held (`Transaction <id> not found`) and rolls the whole Undo batch back: treat that as a hard error (nothing is undone, the reason shown), and never pre-filter the ids by `deleted_at_utc`: a row already deleted is a safe no-op in the batch (its tombstone is not stamped again).
- `undoLast`, first one `writeBatch` on the app's database: soft-deletes the created transactions, writes back the replaced values, puts back the pending rows (state `pending`, `replaced_by` NULL, the transaction's former fields), forgets its lines (`forgetIn`: they stay in the decision log as undone); balances and budget counts with it. Then one transaction of the staging database reads `lastCommit()`, restores the staged lines and each file's former marker (`restoreIn(tx, last.files, last.lines)`, the marker only: answers Pavel gave after the Import survive) and clears `last_commit` (`setLastCommitIn(tx, null)`); like the Task 18 step, it resolves tag ids in the kept edits through the merge chain and compares "edited since" on the resolved ids: the app's database first, as the commit does; should that staging step fail, the import is still undone in the app, and dropping the files again brings its lines back (a kept file not in review is read into it again, Task 19). The lines of a file Pavel removed from the device since are not put back; dropping that file again brings them back the same way. It then sets the store's `result` to null, so the page returns to the review (page Task P7).
- [ ] **Step 1: Write the failing tests.** undo.spec: "undo removes what the import created and gives back what it added" (the added Rewe row's `description__auto` NULL again); "undo puts the pending rows back"; "undo stages the lines again" (the same refs; their file's imported marker is back to what it was); "undo after the file was removed undoes the import and stages nothing of that file"; "undo keeps the decision log, marked undone"; "no undo once a row changed since" (edit one created row → `canUndo` false, `undoBlocked` set); "importing again after undo revives the same ids"; "an Undo whose batch throws undoes nothing" (`writeBatch` throwing, as it does with `Transaction <id> not found` for an id this database never held: the error is shown, every created row is still live, `last_commit` is kept); importReview.spec "undo clears the result".
- [ ] **Step 2: Run** `npx vitest run src/import/__tests__/undo.spec.ts src/stores/__tests__/importReview.spec.ts`: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same: PASS; then the gate.
- [ ] **Step 5: Commit** `git add src && git commit -m "feat(import): undo an import"`

### Task 21: End to end, and sync

Starts once Task 20 is merged (its last end-to-end test undoes an import), beside Task 22.

**Files:** create `src/import/__tests__/endToEnd.spec.ts`, `src/sync/__tests__/import.spec.ts` (reuse `src/sync/__tests__/devices.ts`, and `src/components/budgets/__tests__/dbInitMock.ts` as Task 19 completed it, with its staging database).

- [ ] **Step 1: Write the tests.** endToEnd.spec, through the store over one in-memory database and an in-memory staging database, with a made-up month of the personal account as a CSV, its PDF (`extractRuns` mocked) and one pocket's savings statement, and a typed row for one of its payments: "a month goes in with its typed row added to" (counts per group; the typed row keeps its amount and gains `description__auto` and the bank's seconds; balances equal the statement's last balance); "importing an overlapping export adds nothing it already had"; "a PDF imported after its CSV adds nothing and brings the paid amounts"; "a CSV imported after its PDF adds nothing and brings the times"; "a savings statement assigns the line naming no pocket"; "three taxi lines combined go in as one ride"; "a pending line is updated by its completed line"; "an undone import leaves nothing but its log"; "a file is still listed and downloadable after Import" (after the month's Import, the CSV, the PDF and the savings statement are each in `deviceFiles`, marked imported with their periods, and `downloadFile` gives each one's bytes unchanged under its name; design §12.1). sync/import.spec: "two devices importing the same file end with one row per line"; "a pending row replaced on one device merges on the other"; "an import rule stated on two devices is one row"; "the decision logs of one line on two devices: the newer row wins"; "a SQLite-blob upload holds no staged row" (while a review is staged, the uploaded blob of the app's database, opened again, has no `import_staged_` table and no staged line: the staging database is not in it).
- [ ] **Step 2: Check that they catch the bug.** They should pass; for each, break the code it covers once (the occurrence count, the bridge, the deterministic id, the deferred foreign keys, a staged table created in the app's database, a commit that deletes a file whose last line goes) and see it fail on its assertion, then restore.
- [ ] **Step 3: Run** `npx vitest run src/import/__tests__/endToEnd.spec.ts src/sync/__tests__/import.spec.ts`: PASS; then the gate.
- [ ] **Step 4: Commit** `git add src && git commit -m "test(import): end to end and sync scenarios"`

### Task 22: The local check over the real files, and the docs

**Files:** create `src/import/__tests__/revolut.samples.spec.ts`, `vitest.samples.config.ts`; modify `vitest.config.ts` (exclude `**/*.samples.spec.ts`), `package.json` (script `test:samples`: `vitest run --config vitest.samples.config.ts`), CLAUDE.md, the final docs pass ("Commands": `npm run test:samples`; "Workflow": `src/import/parse/` and the import's modules added to the `src/import/` entry Task 1 wrote, `useImportStore` in `src/stores/`; the two new columns are already in "Sync tables" from Task 1; and every CLAUDE.md text the earlier tasks reported, which the manager wrote after their waves, checked against the code).

- **Checks no gate runs,** routed here from earlier tasks unless page Tasks P1 or P11 already ran them, each reported "run: passed" or "not run": a real offline run of the built app (vite-plugin-pwa's `registerType: 'prompt'` and no `clientsClaim`, so the first session after install is not controlled by the service worker and fetches the lazy pdf.js and `tz` chunks from the network; a PDF then reads offline from a later visit on), GitHub Pages serving the `.mjs` worker with a JavaScript type, `loadPdfjs` run in a real browser, and the `moneytracker-import` IndexedDB database created on the first drop and surviving a reload with the review in it.
- **Decided:** a local-only spec over the real files in the git-ignored `report-samples/` (`MT_SAMPLES_DIR`, default `<cwd>/report-samples`), excluded from `test:unit` and CI like `*.live.spec.ts`, its own Node config and script, every `describe` skipped when the folder is absent. Files found by pattern (`account-statement_*.csv`, `account-statement_*.pdf`, `savings_statement_*.pdf`), never by name; PDFs read through `pdfjs-dist/legacy/build/pdf.mjs`. Invariants only, as counts and booleans (`expect(n).toBe(0)`, never `toEqual` on lines), so a failure prints no bank value: every line of every file parses; every completed line continues its balance (per its declared model); every line gets a distinct id after occurrences; importing one export of an account after another adds 0 lines over their overlap; every completed PDF line bridges to exactly one CSV line; every savings line bridges to one CSV Deposit line; every pair `pairTransfers` finds has opposite amounts. No count from the files is written into the spec.
- [ ] **Step 1:** write the spec and the config; `npm run test:samples` in the main checkout (where `report-samples/` is) must pass; in a worktree it reports the suite skipped. Report it as "run in the main checkout: passed" or "not run".
- [ ] **Step 2:** the docs as listed; the design's §16 open points get a dated note for anything the real files settled (only what the check proved).
- [ ] **Step 3: Run** the gate (it must not pick up the samples spec: `npm run test:unit -- --run` lists no `*.samples.spec.ts`).
- [ ] **Step 4: Commit** `git add src vitest.samples.config.ts vitest.config.ts package.json CLAUDE.md docs && git commit -m "test(import): a local check over the real statements; docs"`

---

## Calls made while planning (for Pavel to veto)

Pavel's two rounds settled every call of the first plan; these are the plan's own calls that remain, and the new ones of this revision.

1. **Sensible.** A line that has only a date (a PDF or savings line read without its CSV) gets noon of that date as its time, with the time source "bank"; what the line wrote is kept with it, so a later CSV line of the same payment replaces that time with the bank's moment.
2. **Sensible · confirmed by Pavel, 2026-11-29.** A line found through the bridge to a source imported earlier shows under "Seen before" and goes in with the next Import without a tick: it is recorded as added to the same transaction and brings only what the earlier source lacked (the times, the paid amounts, the acceptor, the IBAN).
3. **Sensible.** A typed time to the minute that gains the bank's seconds keeps its source "typed"; a time that came from "now" and takes the bank's moment becomes "bank".
4. **Sensible.** A line missing only a category (its own, the fee's or the tax's) waits as incomplete and can be ticked on purpose; a line missing an account (a pocket, a cash account) is locked until the account is picked.
5. **May be controversial · confirmed by Pavel, 2026-11-29.** A row that holds the price without the fee (what the till showed) is the same payment as a bank line with a fee when everything else matches, since the fee explains the difference; the import then adds the fee as its own part and raises the row's total to what left the account.
6. **May be controversial.** A line whose text names one of Pavel's accounts by an identifier, when that account's side is not in the app yet, becomes a transfer to that account, its other side at the day's rate when the currencies differ.
7. **Sensible · confirmed by Pavel, 2026-11-29.** The savings statement finds its lines in the CSV and the account PDF by day and credited amount only, since those files hold the pockets' combined balance, not each pocket's.
8. **Sensible.** Every decision record of a line is kept, newest last, so an import that is undone and then imported again shows both.
9. **Sensible.** The account question answers a part without asking when lines already recorded, an identifier rule or a continuing balance point to one account clearly, or exactly one rule names the part.
10. **Sensible.** Batches are filled up to ⌈N / n⌉ lines without splitting a transfer pair, a pending completion or a combined group, so a batch may hold a line more or less than its neighbours; one that would pass 300 makes one batch more.
11. **Sensible.** The date module also reads the Kazakh year.day.month form when a parser declares it, never by inference, and reads two-digit years 00–69 as 2000–2069 and 70–99 as 1970–1999.
12. **Sensible (dependencies).** pdf.js is `pdfjs-dist` 6.5.438 and the time-zone lookup `@photostructure/tz-lookup` 11.8.0, both pinned exactly, each in a named chunk that the service worker precaches at install, and every build, from page Task P1 on (once the Import page makes them reachable), checks that both chunks and the pdf.js worker are in the precache manifest and under its size limit.
13. **Sensible.** "Pick one of my rows…" offers Pavel's rows of the line's account from 14 days before its day to 14 days after.
14. **Sensible.** Lines combined into one transaction take the first line's guesses, every line's bank text goes into its summary, and its id comes from the smallest of their line ids.
15. **Sensible.** How alike an earlier line is: exactly the same amount 32, the same account 16, the same source 8, the same kind 4, the same sign 2, an amount within 20 % 1; the most alike lines present form the sample of the last 10.
16. **Sensible.** The memory's sample also takes the earlier lines whose transaction carries the line's merchant, when a rule or a merchant name gives it; in the weighted vote, a tie goes to the outcome whose newest line is newer.
17. **Sensible · confirmed by Pavel, 2026-11-29.** After Import, Pavel's rows that no bank line matched and the lines still waiting open in the dialog; the ignored lines are listed with their text, day and amount, since they have no transaction to open.
18. **Sensible.** Now that imported files stay on the device (design §12.1), Discard keeps its meaning for the review: the staged lines and the files no Import has read leave the device, as before, and imported files stay; the page's confirmation says that the files not imported go.
19. **Sensible.** A file kept on the device and dropped again is read into the review again under its own row when none of its lines is staged, as a file that had left staging was before, so its lines show as Seen before; dropping it again is also how the lines come back after an Undo whose staging step failed or after the file was removed.
20. **Sensible.** A file's imported marker is the stamp of the last commit that took lines from it (Import selected, Import all as is, Save now, Ignore selected), and its period is the first and last day of its lines, not the period a statement's header names. (As built, Task 2: the period is the parser's `ParsedFile.period`, given to `addFile`.)

## Calls made while building

(Each implementer lists its calls in its report, one standalone sentence each; the manager adds them here after the merge.)

1. Staging lives in a second on-device SQLite database rather than an ATTACHed one, because IDBBatchAtomicVFS makes each file atomic on its own, so ATTACH would not give one transaction across both; the commit clears staged rows after the main write instead (sensible).
2. Task 1: Every foreign key of migration 010 is `ON DELETE RESTRICT`, including a staged line's file, so removing a staged file deletes its staged lines first (sensible).
3. Task 1: `import_lines` and `import_rules` sit in `SYNC_TABLES` directly before `budget_periods`, after `balance_corrections`, which leaves every existing table in its place (sensible).
4. Task 1: Where the masked AMD card is a test's own value in the plans, it is `****5678` rather than `****1234`, so one rules list never names the same card as both Pavel's AMD card and an external card; the generic examples keep `****1234` (may be controversial).
5. Task 1: The column `import_lines.text__match` is named `text_match`, because the `__` rule of CLAUDE.md needs a sibling column and there is none (the review's ruling) (sensible).
6. Task 2: `addFile` returns the id the lines went under, because a kept file dropped again takes its lines under its own row, so a caller that links files by id needs the id actually used (may be controversial).
7. Task 2: A kept file dropped again keeps its original name, drop time, bytes, period and imported marker, and takes the new drop's review answers (zone, zone source, answers, hints, link, note) (sensible).
8. Task 2: A file in review dropped again is refused by the unique hash, and the caller checks `hasContent` first (sensible).
9. Task 2: A file's period comes from the parser's `ParsedFile.period`, given to `addFile`, not from its lines (the review's ruling; it replaces the first version's period computed from the lines) (sensible).
10. Task 2: `setImportedIn` returns each file's former marker as a `FileMarker[]`, so the commit can record it for Undo inside the same staging transaction (sensible).
11. Task 2: `restoreIn` restores only a file's imported marker, never its review answers, so what Pavel answered after the Import survives an Undo (sensible).
12. Task 2: `restoreIn` leaves out the lines of a file removed since the Import, because a file cannot come back without its bytes, and dropping the file again stages its lines again; a line already staged is kept as it is (sensible).
13. Task 2: `removeFile` and `clear` clear other files' links to a removed file, because `linked_to` has no foreign key and a dangling link would otherwise survive (sensible).
14. Task 2: The bytes of every kept file live in their own staging table, `import_staged_contents`, so an answer about a file never rewrites them (the review's ruling; design §6.3 has a dated note) (sensible).
15. Task 2: Discard keeps `last_commit`, so the last Import can still be undone after the rest of the review is discarded (provisional, for Pavel).
16. Task 2: `last_commit` has its own typed record, `LastCommit`, with a codec at the repository boundary, and `value`, `setValue` and `valueIn` refuse that key at the type level; its fields come from Task 20's sentence, and Task 20 may rename them (sensible).
17. Task 2: A malformed decision log reads as one with no records, its other keys kept, in every reader, rather than failing the read (sensible).
18. Task 2: `keptFiles` lists newest dropped first with each file's staged lines left, and lists a file whose bytes row is missing with size 0 so it can still be removed (sensible).
19. Task 2: `examples` returns each line once, newest first, whether found by its text or by its transaction's merchant, and leaves out a line whose transaction was deleted between the two reads (sensible).
20. Task 2: `claimedTransactionIds` puts every account asked for in the map, with an empty set when it claims none; `newestPerAccount` counts ignored lines too, since they were seen (sensible).
21. Task 2: `recordIn` keeps a NULL decision log for a line with no records, and gathers both writes' records, in order, when one call writes the same line twice (sensible).
22. Task 2: `ImportRulesRepository.list()` returns live rules oldest first, and `remove` stamps the current instant and leaves an already removed rule alone (sensible).
23. Task 2: Staged lines, file hints and kept edits come back with their MoneyAmounts and LocalMoments made again (frozen and checked) at the repository boundary, and `setChoices` keeps the last choice when one call gives the same ref twice (sensible).
24. Task 3: A merchant with no details row reads as `is_online = false`, like `auto_match` defaults to on, while non-merchant tags keep `is_online = null` in `TagDetailValues` (sensible).
25. Task 3: In the tag merge dialog `is_online` is a two-sided flag with no "Another" choice, like `auto_match` (sensible).
26. Task 3: A transaction edit that does not change the wall clock leaves `transaction_at_source` untouched; one that changes it stamps `typed`, even if the old source was `bank` (sensible).
27. Task 3: The Tags page merchant dialog has no Online checkbox yet; the draft only carries the value, and Page Task P10 adds the checkbox (may be controversial).
28. Task 4: `parseDate` rejects a numeric date whose year position or width does not match the file's style, and enforces valid calendar days (31.02 is no date, leap years count) (sensible).
29. Task 4: A date with a month name or a Roman numeral ignores the style's order and finds the year by its width, and month-name samples carry no order evidence but still count for the year width (sensible).
30. Task 4: With the fallback year-day-month, a file whose dates start with a four-digit year is read year-day-month; with any other fallback it is year-month-day; a year-last file whose fields all fit within 12 and whose fallback is year-month-day or year-day-month is an error, not a guess (sensible).
31. Task 4: Month-words-only and empty samples give an error instead of a style; a dot-grouped file with no decimals (`1.234.567`) defaults its decimal separator to a comma (sensible).
32. Task 4: An ambiguous "1,234" is read as a decimal with three digits when a space or another group separator is already known, and a leading "0" before a single separator is always a decimal (may be controversial).
33. Task 4: A currency in an amount is a symbol, three capital letters, or a code in the optional `currencies` allow-list that `parseAmount` and `inferNumberStyle` take (a lowercase `usd` or a dotted `руб.` needs the list, so parsers pass it); `12.34 CR`, `Total 12.34` and a currency on both sides make the amount null (sensible).
34. Task 4: A number above the safe integer is "too large" (an error in style inference, null from `parseAmount`), since amounts are fiat only for now (sensible).
35. Task 4: Error messages quote the offending sample text, so user text appears in the not-recognised reason (the reviewer accepted it) (may be controversial).
36. Task 4: The Armenian genitive is read by its suffix `ի`, and the Kazakh month names only in the nominative (sensible).
37. Task 5: `extractRuns` drops runs that hold only spaces and keeps every other run's text untrimmed, so x and width still describe the text as pdf.js placed it, and it hands pdf.js a copy of the bytes because pdf.js takes ownership of a typed array (sensible).
38. Task 5: `PdfjsLike.getDocument` also returns `destroy()`, one member more than the brief, because pdf.js 6.5's document has none; `extractRuns` ends each PDF's worker through the loading task after reading and when the PDF fails to open (sensible).
39. Task 5: `loadPdfjs` forgets every failed load, including one that fails after the imports, so the next PDF tries again instead of keeping the rejection for the session (sensible).
40. Task 5: The pdf.js chunk is named with the function form of `manualChunks`, not the object form of the brief, because the object form emitted an empty `assets/pdfjs-*.js` chunk and a build warning while nothing imports pdf.js (sensible).
41. Task 5: The app loads pdf.js's legacy build (the review's ruling): the modern build calls `URL.parse`, `Map.prototype.getOrInsertComputed` and `Math.sumPrecise` without shims, and the legacy one shims them, at about 1.33 MB for the worker; the floor is Chrome and Edge 119, Firefox 121 and Safari 17.4, since `Promise.withResolvers` is not shimmed (sensible).
42. Task 5: The postbuild size check covers every file in `dist`, not only the files the precache's `globPatterns` take, so a big file of an unlisted type (a large image) also fails the build, and the limit would need raising or the check narrowing then (may be controversial).
43. Task 5: A file exactly at the limit passes; a `mustList` pattern is matched against the whole manifest URL with `*` standing for any characters, slashes included; the check fails when `sw.js` or its precache manifest cannot be read (sensible).
44. Task 5: The size-failure message tells a file no glob pattern takes to have its type added to `globPatterns` and the limit raised, with the reason, if it must work offline, or to be kept out of `dist` (sensible).
45. Task 5: The shared fake pdf.js (`fakePdfjs`, `fakePdfjsOfItems` in `runFixtures.ts`) throws when a run's page differs from its place in `pages`, so a fixture mistake fails loudly, and the item-level fake serves what runs cannot express (marked content, a rotated transform, a PDF that fails to open) (sensible).
46. Task 5: The fixtures put each value at its column's x, place furniture above the header and below y 80, and let a line break in a date or title wrap it onto the next normal-size line; `row()` puts its small sub-lines only under Description, so Task 9 places small runs in Money out by hand or widens `sub` (sensible).
47. Task 6: `PAIR_OVERRIDES` lives in its own module `pairOverrides.ts`, re-exported from `tolerances.ts`, so a test can replace it with `vi.mock` (a module cannot mock its own export) (sensible).
48. Task 6: `textMatch` drops whitespace-separated words holding a digit before turning punctuation into spaces, so `ab12-cd` goes whole, and drops month words (full names, three-letter abbreviations and `sept`); `merchantText` also trims whitespace (sensible).
49. Task 6: A tolerance override merges its `score` object key by key over the defaults (sensible).
50. Task 8: The file's `first_balance` hint is the balance of the first line of the per-line product (Current) in file order that has one, else null, because the hint holds one amount and a Deposit pocket's balance comes first in real exports (the review's ruling; Task 12 derives the opening from it, and the pockets' parts are ranked from their own lines) (sensible).
51. Task 8: `period` is the earliest to the latest day among all Started and Completed dates, and an empty Fee reads as 0.00 (sensible).
52. Task 8: A row with an unknown State, a non-numeric Amount, Fee or Balance, or a PapaParse error makes `read` throw, naming the row as a spreadsheet shows it (header = row 1), rather than skipping the line; `readStatement` catches the throw per file, so an unreadable file is listed as format `unknown` with the note "Not readable" and the message in `error`, and the other files are still read (sensible).
53. Task 8: `Exchange` and any unlisted Type map to kind `other`; `pocketOf` also reads `To` and `From` plus a three-letter currency followed by the pocket name, and the interest wording case-insensitively, greedy between the quotes so `'Pavel's fund'` parses (sensible).
54. Task 8: The CSV is read with the delimiter pinned to a comma, `-0.00` reads as 0, and a `%PDF-` file is never decoded as text (sensible).
55. Task 8: A file's "not readable" reason, which may quote statement text, is shown on screen only: never logged, never put in the sync error state, never sent anywhere (a manager constraint for Tasks 17 and 19 and the page plan) (sensible).
56. Task 7: A `create` on a deleted id revives the row with every field from the input, keeps its original `created_at_utc` and stamps only `updated_at_utc` (sensible).
57. Task 7: A row created and deleted in the same batch gets no `budget_counts` row, as `writeCountsIn` already rules for empty counts (sensible).
58. Task 7: `rowsAround` includes both ends of its window, and `listForImport` compares the day at the place (`substr(transaction_at_local, 1, 10)`), as the Transactions list does (sensible).
59. Task 7: `balanceBefore` bounds rows by instant while keeping the statement's order of day, then instant, between a correction and the legs after it, so a leg on a later day but an earlier instant than the correction (a rare case across zones) counts only when it is before the instant asked for (may be controversial).
60. Task 7: A note with no bank text, or bank text with no note, appears alone in `descriptions()`, and the search of `CountInDialog.vue` adds the bank text only when it is a string, where the SQL would also return a non-string value as text (sensible).
61. Task 7: A batch `delete` of an id the database never held throws `Transaction <id> not found`, and a row already deleted is not stamped again, since a newer stamp could beat another device's revival (sensible).
62. Task 7: The transactions an import creates take an id that is deterministic and time-ordered, "a UUIDv7-shaped id whose 48-bit ms time is the line's moment and whose remaining bits come from the name hash of the line key", because the GitHub CSV layout puts a table's rows into files in primary-key order and random UUIDv5 ids would rewrite most transaction files after every import (the manager's ruling, a design change: design §6.5; Task 18 builds it) (sensible).
63. Task 9: A PDF line's fee lives in `pdf.fee` and its `ParsedLine.fee` is 0, because its `amount` already is the account side with the fee included, so `amount − fee` is the account side for every source and Task 12's `openingBalance` is right with `feeOnTop` true; a consumer reads a line's fee through `feeOf(line)` in `revolutPlan.ts`, never `line.fee` alone (may be controversial).
64. Task 9: A PDF line whose amount is out, not zero and the same size as its `Fee:` sub-line is a `charge`, the CSV's 0.00 Amount with the whole charge in Fee, checked before the `Card:` rule (the review's ruling) (sensible).
65. Task 9: The text rules for a PDF line's kind come before the `Card:` rule, because an ATM withdrawal also carries a `Card:` sub-line and the brief's order would make it a card payment (sensible).
66. Task 9: In a pocket product (Deposit, Savings), a PDF line that is not interest is a transfer in either direction, as every such line is in the CSV, so money into a pocket is never a top-up (sensible).
67. Task 9: The other side's IBAN is read from a `From:` sub-line as well as from `To:`, since a payer's IBAN is the same evidence of another account as a payee's (sensible).
68. Task 9: `pdf.to`, `pdf.city` and `pdf.iban` come from the `To:` sub-line, or from `From:` when there is no `To:`, so a card refund names its acceptor and city (may be controversial).
69. Task 9: A `To:` or `From:` sub-line ending in an IBAN gives `iban` and, as `to`, everything before it, with no city; any other gives `to` from its first comma part and `city` from its second, and a third part (a region or country code) stays in `raw` only (sensible).
70. Task 9: IBANs from a PDF's header and sub-lines are stored without spaces, since they are identifiers, while `raw` keeps them as written (sensible).
71. Task 9: `pdf.rate` is the rate line without its `Revolut Rate ` prefix, the ECB part included (sensible).
72. Task 9: An original amount written with a symbol that the en-US table `CURRENCY_SYMBOLS` does not list gives no `purchase`, and its text stays in `raw` (sensible).
73. Task 9: The PDF's Pending and Reverted lines are the `Current` product, as every such line in the samples is a Current card payment (sensible).
74. Task 9: A PDF's period is the one its section headings state, the earliest `from` to the latest `to`, not its lines' first and last dates, so days after the last line still count as the statement's (sensible).
75. Task 9: A heading-shaped line naming a section the reader does not know makes the file not readable only when a row starts under it, so no table under it is read with the previous section's product (sensible).
76. Task 9: A PDF row with no normal-size amount, with amounts both out and in, or with two amounts under one column makes the file not readable, with the reason (sensible).
77. Task 9: A PDF row ends at its page's end, and a page that does not repeat the header row keeps the previous page's columns (sensible).
78. Task 9: A PDF line's currency is the one in the statement's title (`EUR Statement`), and an amount whose symbol names another currency makes the file not readable (sensible).
79. Task 9: The account name in a PDF's header is read only by `readRevolutPdfHeader(runs)`, because `AccountHints` has no field for it and a task with siblings in its wave adds nothing to the contract (sensible).
80. Task 9: The pocket products are one list, `POCKET_PRODUCTS` in `revolutCsv.ts`, which both Revolut statement readers use (the review's ruling) (sensible).
81. Task 10: A savings statement is recognised only when the PDF names Revolut as well as "Savings Statement", so another bank's savings statement is not read as Revolut's (sensible).
82. Task 10: A savings statement's period is its first and last lines' dates, not the header's "Period:" text (sensible).
83. Task 10: A savings row with both or neither of Money in and Money out, or with no Balance, makes the whole file not readable rather than being skipped, and so do amounts in two currencies in one statement (sensible).
84. Task 10: A savings line's `type` is "Deposit", "Withdrawal" or "Interest", since the statement has no Type column, and its fee is zero (sensible).
85. Task 10: A savings statement must name exactly one pocket, on every line; a negative Money in or Balance is refused; and a number opens a row only as a date, so a note starting with a digit ends the table (the review's hardening ruling) (sensible).
86. Task 11: A reverted line gets a key of its own (`csv|…|reverted`, `pdf|reverted|…`), so it never reads as its pending line, and once recorded as ignored a later export sees it (sensible).
87. Task 11: Bridge days are the days the file wrote (the CSV's Completed or Started text, the PDF's date), not the UTC day of the line's instant, so `bridgesOf` does not use its `zone` argument (sensible).
88. Task 11: Amounts in keys and bridges are written in one form, with two decimals at least and more only where a digit needs them, so a key does not depend on how many decimals a file wrote, while `raw.parsed` keeps each amount at its own scale and `changed` compares values (sensible).
89. Task 11: A line is `seen` only when a live row of the same account, source, key and occurrence exists, which equals the plan's "the first m lines are seen" while the live occurrences are 1…m and keeps a new line from taking a live row's id after an earlier import was undone (may be controversial; the review kept it).
90. Task 11: Twins of one key are numbered by their balance, compared as numbers, then by file id and position, and lines without a balance by file and position alone; these numbers go into persisted ids for good (sensible).
91. Task 11: When several files of one account and source hold a key, occurrence n is kept from the first file, by id, that holds it n times, and the same line in the other files goes to `copies` (sensible).
92. Task 11: A bridge is counted against each other source on its own, and a line's place counts all the review's lines of its account and source with that bridge, seen ones included, so one bank line recorded from both the CSV and the PDF counts once for a savings line (sensible).
93. Task 11: Lines and recorded rows of one bridge pair in data order (a line naming its pocket first, then the written Completed time, else Started, else the date, then Started, then the position or occurrence), in `lookUp` and `bridgeInReview` alike (sensible).
94. Task 11: A line with several bridges tries them from the most specific kind to the least (`stmt`, then `stmt-pending`, then `pocket`) and takes the first that finds a counterpart its source has not already taken (sensible).
95. Task 11: The CSV's pending bridge uses `Amount − Fee`, like its completed bridge, because the PDF prints the net amount (sensible).
96. Task 11: Every completed Deposit line gets a `pocket` bridge (the CSV's Started day, the PDF's date), whether or not its text names the pocket, looked up only under the account the line is keyed under, while reverted lines have no bridges (the review's ruling) (sensible).
97. Task 11: `lookUp` takes a fifth argument, `pocketAccounts` (each ref to the accounts a line naming no pocket is also looked up under), which the review builds with `pocketAccountsOf(file.answers, line)` from the file's answers, instead of reading the file from the ref (the review's ruling) (sensible).
98. Task 11: A completed line completes a recorded pending row of another source too: at the same Started second when both have one, settled first with the closest amounts first, else by the day (a CSV line's Started day equal to a PDF pending row's date, a PDF line's booking day from the row's start day to `pendingDays`, 7, after it, a reverted PDF line on the start day), always with the same sign and the net amount within `pendingPercent` (the review's ruling) (sensible).
99. Task 11: By the day, a line completes a pending row by itself only when the texts agree and no other line wants that row; otherwise it is `pending_ambiguous` (`text` or `several`) and waits with the completion proposed, never `new`; reverted lines claim first, and the lesser line of an in-review bridge does not search (the review's ruling) (sensible).
100. Task 11: The amount tolerance across sources reuses `pendingPercent`, the 10 % written for pending holds, rather than adding a new one (sensible).
101. Task 11: Rows of one transaction are one candidate for a completion, represented by the row of the line's own source, else by the row of the greater source (sensible).
102. Task 11: A savings statement line never searches for a pending row, since a pocket's statement lists none (sensible).
103. Task 11: The lesser line of an in-review bridge is `new` in `lookUp`'s result, because the review merges it into the line it bridges to (sensible).
104. Task 11: A pending row is retired only when its own hold ends: a hold is the account, the start (the Started second, else the start day) and the net amount, and it ends when a live statement row of the same account records it as a `replaced` pending row or as a completed line with a Started time on the row's own transaction, or as reverted with a Started time on any transaction; another line on the transaction, and a hold of another account such as the other leg of an own transfer, never retire it (the review's rulings, rounds 2 and 3) (sensible).
105. Task 11: A completed line ends a hold only when it has a Started time, since a PDF's completed line carries its booking day, not its start, and its amount must equal the hold's exactly; a fee added at booking is still covered by the pending row in state `replaced` (sensible).
106. Task 11: A recorded reverted line known only by its day (the PDF's) does not end its hold but blocks the pending rows of the same account, day and amount: such a row is completed only by a completed line at its own Started second, never by the day and never by a reverted line, while a reverted line with a Started time still ends its hold outright (the review's ruling, round 4) (sensible).
107. Task 11: Pairing twin holds purely by the day is not attempted, so a pending row known only from the PDF and blocked by a recorded reverted line of its day and amount is never completed by its own completed line, which comes out `new`; it needs two equal holds on one day, one of them reverted, both known only from the PDF (sensible; a known rare limit, parked).
108. Task 11: A PDF reverted line dated by its day may propose undoing the twin of its hold: with two equal holds of one day pending it waits `several` with both and Pavel picks, and with only the other twin pending it proposes that twin alone, since nothing tells them apart (sensible; a known rare limit, parked).
109. Task 11: A blocked hold's own CSV reverted line, which has a Started time, comes out `new`, so its transaction is never offered for undoing (sensible; low, recorded at the task's completion).
110. Task 11: The first parked limit, pairing twin holds purely by the day, also covers a CSV pending hold that, once blocked, has its completion arrive from a PDF first: the duplicate stays, and a later CSV completion bridges to the PDF's new row (sensible; low, recorded at the task's completion).
111. Task 11: `chooseZone` reports `overlap` whenever the chosen zone has at least 3 recorded keys, Europe/Berlin included, and `default` only when the zone is an assumption; ties go to Europe/Berlin, then to the earlier candidate (sensible).
112. Task 11: `bridgeInReview` maps the lesser source's ref to the greater's in `STATEMENT_SOURCES` order (a PDF line to its CSV line, a savings line to its CSV line or, when the review holds no CSV line for it, to its PDF line), a chain resolves to the CSV line, and it takes the parsed lines as a second argument so it orders them as `lookUp` does (sensible).
113. Task 11: A completed PDF or savings line without a balance gets an empty balance part in its key instead of failing the review, and a recorded row whose `raw.parsed` is missing or unreadable has no bridges and is never `changed` (sensible).
114. Task 11: The exact decimals that keys and bridges share live in their own module, `src/import/decimals.ts` (the review's ruling) (sensible).
115. Task 12: Deleted and archived accounts are not ranked, and every live account in the part's currency is listed, those with score 0 last in the accounts' order, so the question can offer them all (sensible).
116. Task 12: `answerPart(part, allParts, ranked, rules)` is the review's one call for a part's answer: `{ line_by_line: true }` for a pocket product's lines naming no pocket when the file has a part naming a pocket in that product (`isLineByLine`), else what `answerFromRanking` gives (the review's ruling) (sensible).
117. Task 12: A part rule answers only when its account is in the ranked list, so in the part's currency; several rules naming one account count as one; and any ignore rule naming the part answers ignore before ranking (sensible).
118. Task 12: Identifier rules match the header's IBAN or card ignoring spaces and case, and an account name shorter than 3 characters never matches a file name (sensible).
119. Task 12: `openingBalance(hints, lines, { feeOnTop })` derives the balance before the first line from `hints.first_balance` as the balance minus the amount, plus the fee when the format charges it on top (Revolut's does), and the caller fills `continues` by comparing it with the app's balance at that moment (the review's ruling) (sensible).
120. Task 12: `rankAccounts` returns `ScoredAccount`s, each with its evidence as structured data, and an answer's source comes from that evidence, so a ranked account without evidence never answers from its reasons' words (the review's ruling) (sensible).
121. Task 12: `balanceGroups(files, models, answers, parts)` takes each file's parts as a fourth argument and groups by the parts' own product and currency (shared: product and currency; per pocket: also the pocket; per line: product and account), and a part with no account joins no group (the review's ruling) (sensible).
122. Task 13: Both lines of a same-second pair must be of kind transfer, so the payment of a payment from a pocket (a card payment line) is never paired (sensible).
123. Task 13: A same-second pair needs both lines timed at the same whole second with exactly opposite amounts in one currency, each signed as its account saw it (sensible).
124. Task 13: Same-second pairing scores every candidate edge (a Current leg on either side +2 each, the same description shape +1) and takes the best first, ties broken by ref, so the result does not depend on the input's order (the review's ruling) (sensible).
125. Task 13: `PairLine` carries `day`, the civil day at the bank's place from the file's zone, which the caller works out, and the transfer window and the rate's day use it; a lone leg's day is its transaction's own local day (the review's ruling) (sensible).
126. Task 13: Two lines of one bank, the first word of `PairLine.source`, pair only at the same second, and the transfer window applies only between banks (the review's ruling) (sensible).
127. Task 13: An evidence pair converts at the rate of the outgoing line's day or, failing agreement, of the incoming line's day, and several legs of the named account equally near in days make no automatic pair (sensible).
128. Task 13: A masked identifier matches on its digits (`****5678` and `*5678` alike); an IBAN rule must have an IBAN's shape and matches ignoring spaces and case, between non-alphanumeric boundaries; and an identifier that two accounts' rules match gives none (the review's ruling) (sensible).
129. Task 13: `loneLegFor(line, legs, tol, rateOn)` takes the rate as a required argument (`RateOn | null`, exported), so no caller can silently drop cross-currency lone legs, and with no rate it never matches two currencies (the review's ruling) (sensible).
130. Task 13: `loneLegFor` uses the import line's bank moment for the leg's time, needs the leg's import line to point at its transaction, ignores deleted rows, and lets the nearest in time win, two equally near giving none (sensible).
131. Task 14: `MatchLine.amount` is the account side, signed (a Revolut CSV line's `Amount − Fee`, a PDF line's amount), and the price without the fee is `amount + fee`, the fee positive either way (−14.93 + 0.15 = −14.78; interest 0.10 + 0.04 = 0.14) (sensible).
132. Task 14: A booking-dated card line waits `booking_date` even when the row is on the booking date itself, since design §7.2 says a row found there never goes in by itself (sensible).
133. Task 14: A row whose paid side is in the currency of the line's foreign purchase matches only when that side equals the purchase exactly, and any other row matches by its account side, so a row typed at the till with another price is a different payment (sensible).
134. Task 14: Defaults never change Pavel's amounts: a line waiting `foreign_amount_differs` or `foreign_likely` has "Add to this row" keeping his amounts as its default, and "Use the bank's amount" is offered, never pre-selected (the review's ruling) (sensible).
135. Task 14: A line waiting `near_day`, `booking_date`, `hour_off`, `now_time` or `transfer_suggested` that the assignment gives a row defaults to "Add to this row" without the bank's amount, a `same_day_far` line to "Two separate transactions", and a wait whose rows are still to be chosen among has no default (sensible).
136. Task 14: The rules run per account in this order: confident candidates, evidence, ±1 day or the booking window, `foreign_likely`, `hour_off`, `now_time`, `transfer_suggested`, `same_day_far`, `none`, so a transfer named by an identifier rule adds to Pavel's transfer row before a day rule could make it wait (sensible).
137. Task 14: A row given to one line of an account, as an add or as a waiting line's default, is offered to no other line of that account, and a row a line is still choosing among is never added to or proposed by a later step: the later line waits too, listing it (sensible).
138. Task 14: When a row is taken, the lines still undecided are looked at again, so a line that could not choose between two rows takes the one its rival left (sensible).
139. Task 14: A best candidate leads when it is at least `score.lead` ahead, so the same merchant (20) decides between two rows when the merchant's row is no farther in time (sensible).
140. Task 14: Lines with a time of day are assigned before dated lines, so a row within a minute of a card line is never given to a direct debit dated that day, and a dated line's candidate on its own date scores the full `time` weight (sensible).
141. Task 14: One minor unit is the last digit the bank writes, the scale of the line's amount, since `MatchContext` carries no currency table (sensible).
142. Task 14: Every day rule compares `MatchLine.day`, the bank's civil day at its place that the caller works out as for `PairLine.day`, with the row's own wall date, so matching and pairing agree at midnight (the review's ruling) (sensible).
143. Task 14: The acceptor's city agrees when it equals one of the place's names ignoring accents and case, and `MatchContext.placeNames` includes the names of the places the location lies within, which the review supplies (sensible).
144. Task 14: The city is ignored when either the line's guessed merchant or the row's merchant is online (sensible).
145. Task 14: The kinds of line that may be suggested as a transfer without evidence are transfer, top_up, card_top_up and atm; a line with a `counterpart`, a required `MatchLine` field holding an ATM line's answered cash account, is suggested only transfer rows with that account on the other side, and an ATM line whose cash account is not known yet is shown such rows with none proposed (the review's ruling) (sensible).
146. Task 14: A transfer row's leg is compared within the pair's `nearPercent` only when the row's two sides are in different currencies; a one-currency transfer needs the exact amount, one minor unit, or the fee to explain it (sensible).
147. Task 14: A line whose evidence points to another account is not suggested transfer rows to a third account (sensible).
148. Task 14: When a no-candidate rule finds several rows, it lists them all and proposes none (`same_day_far` keeps "Two separate transactions"), and a line with several evidence rows waits `ambiguous` unless they pair as twins (sensible).
149. Task 14: A booking-dated or ±1-day match whose paid side agrees but whose euros differ waits with the date as its reason, its default keeping Pavel's amounts and the candidate's reasons naming the differing amounts (sensible).
150. Task 14: Each line looks only at rows within max(`transferDays`, `bookingLookbackDays`, 1) + 2 days of its moment, a search bound that covers the zones, not a matching rule (sensible).
151. Task 14: A waiting line's candidates leave out every row another line of the account was added to or got as its default, and a wait left with no row becomes a new transaction (sensible).
152. Task 14: A row whose time was typed without seconds (":00", its source `typed` or unknown) stands for its whole minute, the line measured against [m, m + `typedMinuteSeconds`), so a receipt printed at 12:30:58 and typed "12:30" pairs with Revolut's 12:31:03, while every other row keeps ±60 s on the instant; `gap_seconds` still reports the plain distance, and the reasons add "typed to the minute" (the review's ruling; design §8.1 keeps ±60 s until Pavel confirms) (provisional, for Pavel).
153. Task 14: Twins are not paired when a line has another free row leading its time-order row by `score.lead`, or a row outside the twins' group that leads or ties within `score.lead`; the twins' own rows tie by construction and still need a full lead, and such lines go through the usual best-first choice (the review's rulings, rounds 1 to 3) (sensible).
154. Task 14: Twins are looked for among exact amounts first, so a third line one cent off does not break two equal lines and their two rows; twins found by a no-candidate rule, such as two rows typed as "now", get their rows as defaults in time order; and a lone line is never a twin (sensible).
155. Task 14: Evidence, ±1-day, booking and `transfer_suggested` edges score the nearer day higher, and in those steps a line does not take a row that another undecided line, whose best row it is too, scores within `score.lead` of it: both wait with no default; same-minute matching keeps giving one add and one new line for two equal lines and one row (the review's ruling) (sensible).
156. Task 14: A wait with no default keeps its step's reason when it lists one row and is `ambiguous` when it lists two or more, except a dated line whose only row on its own date another line is still choosing among, which waits `ambiguous` with that one row (sensible).
157. Task 14: The no-candidate rules run one at a time over all the lines still without a row, each through the same assignment (twins, then best first), so a line goes to the next rule only when the current one finds no free row for it (sensible).
158. Task 14: When one line's only candidate is a row another line also fits, the first line takes it and the other line then takes the row left to it, so two lines a cent apart may each add to a row a cent off when both pairings are plausible (sensible).
159. Task 15: A rule is decided per field: the most specific matching rule that sets a field wins, so one rule for the merchant and another for the category both apply (sensible).
160. Task 15: Rule specificity orders an exact text over a prefix, then an account, a source, a kind, a sign, a longer text, and then the newer rule (sensible).
161. Task 15: A text rule matches the line's `text_match` after its own text is folded with `textMatch`, and a prefix rule is a plain string prefix (sensible).
162. Task 15: A rule whose merchant, category, other account or account is deleted is skipped as a whole, since a rule's tags and accounts must be live (sensible).
163. Task 15: A rule may say `merchant_id: null`, "no merchant for this text"; then no merchant is guessed from names or examples, and no new merchant is offered (the review's ruling for the offer) (may be controversial).
164. Task 15: The merchant comes from a rule, then the examples (a non-null winner), then a merchant name, and a merchant found by its name also brings that merchant's lines into the sample (sensible).
165. Task 15: A merchant found under the line's own name beats one found by a synonym, which beats one found by a retired or merged name, and ties left between merchants go by id (the review's ruling for the ties) (sensible).
166. Task 15: A merchant's default category is used whether the merchant came from a name, a rule or the examples (sensible).
167. Task 15: An example's category is its transaction's largest part on the account side, so a fee part never outvotes the purchase (sensible).
168. Task 15: Examples are lines strictly earlier than the line, and two lines of one transaction (its CSV and its PDF line) count once, as the newer (sensible).
169. Task 15: An example's amount is read from its transaction's leg on the example line's account, and only in the line's currency for the "same amount" and "within 20 %" scores (sensible).
170. Task 15: A deleted or archived tag or account in an example counts as no outcome for the category, and as none for the merchant and the other account (sensible).
171. Task 15: When nothing was found for the merchant or the other account, the source is an `examples` source with `count: 0`, since the contract has no "nothing" source, so whatever shows a guess must key off a non-null value (may be controversial).
172. Task 15: A refund matches only payments on its account, earlier than it, of exactly its amount, within `refundDays`, to the guessed merchant or with the same `text_match`, newest first, and the same `description__auto.reference` is tried first with no amount or day limit (may be controversial for the reference).
173. Task 15: `new_merchant` is offered only for card payment, rev payment and card refund lines whose `merchantText` matches no live merchant's name, synonym, retired or merged name, whatever its `auto_match`, and never when a rule gave the merchant (sensible).
174. Task 15: The memory's numbers live in the tolerance module as `Tolerances.memory` (`sample` 10, `streak` 3, the `alike` weights 32, 16, 8, 4, 2 and 1, `nearPercent` 20), and an examples guess's `count` is the sample's size (the review's ruling) (sensible).
175. Task 15: A journey with no end is taken as still going, and its rows for the zone leave out imported ones (`bank`) but include rows with no source, Pavel's older rows (may be controversial).
176. Task 15: The day a moment falls on in a journey is read in the statement's zone, and a failed coordinates lookup or a null `zoneAt` keeps the row's stored zone (sensible).
177. Task 15: The `tz` chunk is named by the same `manualChunks` function as Task 5's pdf.js chunk, and no build emits it until the Import page reaches `zones.ts` (sensible).
178. Task 16: A transfer to or from an account in another currency takes that account's currency from `PlanContext.currencyOf`, now required, null meaning the line's own currency (the review's ruling) (sensible).
179. Task 16: A transfer between currencies with no rate for its day is planned with the far side at 0 and `missing: ['rate']`, a new word in the contract's `Missing`: incomplete but not locked, so Pavel types the amount that arrived, and `withToSort` refuses the line while `rate` is missing so a tick never imports the 0 (the review's ruling) (may be controversial).
180. Task 16: A line whose cash account is missing gets `input: null` and `missing: ['cash_account']`, and `withToSort` returns null for it (sensible).
181. Task 16: Every proposal, transfers and ATM lines included, needs a category part because `assertParts` requires one, so a transfer or an ATM line with no guessed category is incomplete (`category`) (sensible).
182. Task 16: A charge uses only the fee category and never asks for `category` (sensible).
183. Task 16: `planTransaction` returns the parts that wait for a category in `Planned.waiting`, and `withToSort(input, missing, toSort, waiting)` gives "To sort" to exactly those parts, while an input edited after planning gets one "To sort" part with what its parts leave over (the review's ruling, replacing a hidden WeakMap) (sensible).
184. Task 16: A pair's summary and `transaction_at` come from its `out` line (sensible).
185. Task 16: A dated line is placed at noon of its own date (`date`, else the completed or started day), falling back to the day of `unit.at` in the zone (sensible).
186. Task 16: The summary's `at` key joins the PDF's acceptor and city, `paid` is the purchase amount with its currency, and `fee` is plain digits (sensible).
187. Task 16: A same-currency expense carries the same parts on both sides, the fee part is 0 on the purchase side only when the purchase currency differs, and a PDF purchase in the account's own currency is ignored (the review's ruling for the last) (sensible).
188. Task 16: Nothing in the plan marks a noon time as coming from a date: every line's `transaction_at_source` is `bank`, the commit keeps the planned time in `written.transaction_at`, and a later CSV line tells that a noon came from a date by its recorded line's `raw.parsed.started` being null (may be controversial).
