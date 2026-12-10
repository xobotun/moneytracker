# The stories build: test structure and fixes — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the suite its structure (rule IDs in test titles, a coverage report, a behaviour-change check at merge, journey tests over a real database, a small Playwright suite, the unit suite pinned to one zone and run under four) and build the 25 fixes phase 2 found, each test first.

**Architecture:** Wave 1 builds the foundations that need nothing else (the zone pin, the catalogue and title parsers with the coverage report, the Playwright base) beside every fix, grouped so that no two tasks of a wave write the same file. Wave 2 builds what needs wave 1 merged: the behaviour-change check with the gate's new steps, the journey helper, the sync refresh across tabs, the Playwright journeys of two fixes, and the first tagging of existing tests. Wave 3 adds the cross-zone journeys, tags the import's tests, reviews the seams and writes the records. Wave 4 is the final pass.

**Tech Stack:** Node scripts in `scripts/` (plain `.mjs`, typed by JSDoc, type-checked through `tsconfig.node.json`), the TypeScript compiler API (`typescript`, a devDependency), Vitest + Vue Test Utils over jsdom, `@playwright/test` with Chromium 1208, installed by P1 Step 0, Vue 3, PrimeVue 4.5.4, Pinia, wa-sqlite.

**Spec:** [2026-12-10-stories-build-design.md](2026-12-10-stories-build-design.md), §1–§7 (binding). Its §8 "Parked" is not in this plan. Pavel's answers: [2026-12-10-stories-build-decisions.md](2026-12-10-stories-build-decisions.md). The rules each task names are in `docs/stories/`; their `file:line` evidence of 2026-12-10 is in `docs/stories/coverage/`.

## How this plan runs

- **Layers.** A manager runs the waves with the `feature-build-playbook` process: one implementer and one reviewer subagent per task, every task of a wave at once as soon as its own dependencies are merged, a seam review (Opus) after each wave.
- **Briefs and review packages.**
  - The ledger (`progress.md`), the handovers, the rules files and the answers (`answers.md`) are in the main checkout's `.superpowers/sdd/2026-12-10-stories-build/`. Briefs and review packages land in the scripts' default folder, `.superpowers/sdd/2026-12-10-stories-build-plan/`, named after this file.
  - A brief: `scripts/sdd/task-brief.sh -l .superpowers/sdd/2026-12-10-stories-build/progress.md docs/plans/2026-12-10-stories-build-plan.md <task id>` (ids as in the headings: `T1`, `F11`), so the brief gets the task's ROUTE lines from the build's ledger.
  - A review package: `scripts/sdd/review-package.sh docs/plans/2026-12-10-stories-build-plan.md main stories-<slug>`.
  - A brief holds only its task's section, so each dispatch also points the implementer at this plan's "How this plan runs" and "Global Constraints", which every task's requirements include.
- **Worktrees.** Each task works in `.claude/worktrees/stories-<slug>` on the branch `stories-<slug>`, with `node_modules` a symlink to the main checkout's. In such a worktree:
  - never run `npm install`, `npm ci` or `npm prune` (the hook refuses them; they rewrite the shared tree);
  - run `npm run type-check -- --force` (the build info in `node_modules/.tmp` is shared);
  - never run `git stash` (all worktrees share one stash);
  - the dev server answers 403 for wa-sqlite's `.wasm`; use the throwaway config of CLAUDE.md "Commands", or `npx vite preview` of a build.
- **Never open `report-samples/`**, and never put a value from it in a test, a fixture or a report. Every example and fixture is invented.
- **Merging.** From the main checkout, on `main`, with a clean tree: `scripts/merge-task.sh stories-<slug> -m "<subject>"`. It runs the gate once. Implementers run only the scoped checks their task names, never the full gate. After T3 merges, `--trailer` may be given more than once (T3).
- **Waves and dependencies.** A task starts once the tasks it names under "Needs" are merged; "Wave" only groups tasks that may run side by side.
  - **Wave 1:** T1, T2, P1, F1–F10 at once. No import session is running (checked 2026-12-10: no `import*` branch is ahead of `main`, and the last import merge is 551a974 of 2026-12-09 19:29). If Pavel opens an import session during the build, the manager holds F8–F10 and says so.
  - **After wave 1's merges**, the manager has a Sonnet agent run `node scripts/test-zones.mjs --all` on `main`. The wave-1 fixes' new tests have not met the other zones yet. Each failure becomes a small task of the wave in progress, fixing the test the way T1 fixed the six.
  - **Wave 2:** T3 (needs T1, T2), J1 (needs T1, F1, F2), F11 (needs F1, F4, F5), P2 (needs P1, F1, F5), G1 (needs T1, T2, F1–F7, whose spec files it retitles).
  - **Wave 3:** J2 (needs J1, F11), G2 (needs G1, F8, F9, F10, F11), R1 (needs every wave-2 task), D1 (needs every wave-2 task).
  - **Wave 4:** fixes R1 asks for, then V1.
- **Why four waves, not the sketch's three.** The tagging of existing tests rewrites spec files that the fixes write. It runs after them: G1 in wave 2, G2 in wave 3, once the import's fixes and F11 have merged. The final pass then needs a wave of its own.
- **Ownership of shared files.** Within one wave, each file below has one writer:
  - `package.json` and `scripts/gate.sh`: T3, in wave 2. T1 and T2 ship scripts run with `node`.
  - `CLAUDE.md`: T3 in wave 2 (its gate and merge lines), D1 in wave 3. No other task edits it.
  - `TASKS.md`: the manager, once per wave (design §2). The manager also marks TASKS "Rewrite the stale e2e spec" done when P1 merges.
  - `docs/stories/README.md`: D1. `docs/stories/coverage/*`: D1 edits its README only; nobody edits the dated area files (design §3.8, call 15).
  - **Story files, wave 1:**
    - `app.md`: F1.
    - `time-zones.md`: F1.
    - `accounts.md`: F2.
    - `transaction-dialog.md`: F3.
    - `transactions-list.md` and `rates.md`: F4.
    - `sync.md`: F5.
    - `budget-gauges.md`: F6.
    - `budget-piles.md`: F7.
    - `import-staging.md`: F8.
    - `import-statements.md`: F9.
    - `import-matching.md`: F10.
  - **Story files, wave 2:** `transactions-list.md` is F11's.
  - `docs/import-map.md`: F9.
  - **A line made wrong elsewhere.** A task whose change makes a line it does not own wrong, in CLAUDE.md, TASKS.md or a doc, puts the exact replacement text, with its file and section, in its report. The owner writes it.
- **Reports.** Each task ends with the checks it ran and their results. A check that could not run is "not run", never "passed". The report also lists its calls, as "(call: …)" lines, and the lines it made wrong elsewhere.

## Global Constraints

- **Test titles start with the rule IDs they check**, then the outcome: `it('ACCT-04.2 refuses a currency change while corrections exist', …)`.
  - Several IDs are separated by single spaces: `it('ACCT-07.1 ACCT-07.3 …')`.
  - IDs come only from the prefixes in the areas table of `docs/stories/README.md`.
  - This applies to `it`, `test`, `it.each` and `test.each`. A `describe` may name a story for reading; it does not count.
- **Every fix is test first.** A test titled with its rule ID fails on its assertion before the fix and passes after it. For a test written after its code, undo the code, see the test fail, then restore it. Never loosen an assertion.
- **A fixed rule is rewritten in place under its ID** in its story file. Rules marked `[gap]` or `[known defect]`, and plain rules alike (APP-02.2 is a plain rule):
  - the marker and the `Defect:` line go;
  - the rule states the behaviour now built, with an invented example;
  - its `Source:` keeps its records and adds `stories-build-design §2.<n> (2026-12-10)` and `app (<merge date>): <file>:<line>`;
  - its line in "Gaps and conflicts" goes.
  Rule IDs are never renumbered or reused.
- **`node scripts/check-stories.mjs` passes** after every story edit.
- **The coverage snapshots stay as they are:** fix tasks never edit `docs/stories/coverage/<area>.md` (design §2, §3.8).
- **No new dependency.** No `npm install` of any kind in a worktree.
- **The suite is pinned to Europe/Berlin once T1 merges.**
  - A test whose outcome depends on a zone names that zone explicitly. It never relies on the machine's zone.
  - Its "other" zone comes from `otherZone(at)` (T1).
- **UI rules (CLAUDE.md "UI rules"):**
  - every action is a PrimeVue `Button`;
  - phone versus PC is `md:` only;
  - an icon Button carries `label` plus `:pt="{ label: { class: 'hidden md:inline' } }"` and an `aria-label` naming its target;
  - every amount goes through `MoneyText`, so Hide amounts holds;
  - a derived value is drawn derived.
- **Exact copy:**
  - SYNC-03.2: "Another tab is syncing. Try again when it finishes."
  - SYNC-01.11: "Could not save: this browser does not let the app store settings."
  - STAGE-16.10: "Imported N of M lines" beside the Undo; "Nothing was imported" stays for zero.
  - Every other wording in this plan is the planner's call (listed at the end), and any wording not given is the builder's.
- **Checks each task runs:**
  - `npm run type-check -- --force`;
  - `npm run lint`, then commit what its `--fix` changed;
  - every spec file it names under **Files:**, through `npx vitest run <files>`;
  - `node scripts/check-stories.mjs` when it touched `docs/stories/`;
  - `npm run build` followed by `node scripts/check-tailwind-classes.mjs` when it added Tailwind classes;
  - once T1 has merged: `node scripts/test-zones.mjs --files <its new or changed spec files>`, so a test that assumes Berlin fails in its own task, as the gate's `test-zones-changed` would fail it at the merge.
  The gate runs at the merge.
- **Behaviour-change lines.** Once T3 has merged, a commit that changes a test which is tagged on `main` carries `Behaviour-change: <ID>[, <ID>…] <what changed> (<the decision behind it>)`.
  - A wave-1 fix that changes an existing test's expectation adds such a line too, as the record, though no check asks for it yet.

## Review Focus

1. **The behaviour check after `main` moved.** A tagged test that another merge changed on `main`, and that this branch never touched, is not charged to this branch. T3, rows 24 and 25.
2. **A spec file that does not parse.** The coverage report and the behaviour check name the file and exit 1, with no stack trace. T2, "exits 1 naming a file that does not parse"; T3, row 26.
3. **One journey leaking into the next.** A second journey in the same spec file starts from an empty database, with one Escape listener and no broadcast channel left open. J1, "a second journey starts clean" (the database and the Escape listener); J2, "a second journey leaves no BroadcastChannel open" (the channel F11 adds).
4. **A runner that already sets `TZ`** (CI images set `TZ=UTC`). The suite still runs in Berlin, unless `MT_TEST_TZ` says otherwise. T1, Step 5's `TZ=UTC` run of `zonePin.spec.ts`; R1 repeats it.
5. **Storage whose very accessor throws.** Some browsers throw a SecurityError on reading `window.localStorage` itself when site data is blocked. Settings renders and says it cannot save. F5, "SYNC-01.11 Settings renders when reading localStorage throws".

---

## Wave 1

### Task T1: The unit suite pinned to Berlin, the six tests that assumed it, `test-zones.mjs`

Design §3.7. Slug `zones`. Model: Sonnet. Needs: nothing.

**Files:**
Modify: `vitest.config.ts`, `vitest.live.config.ts`, `vitest.samples.config.ts`, `src/stores/__tests__/importReview.spec.ts`, `src/components/transactions/dialog/__tests__/TransactionDialog.spec.ts`, `src/components/transactions/dialog/__tests__/WhenField.spec.ts`, `src/components/transactions/dialog/__tests__/EntryChips.spec.ts`
Create: `src/test-utils/zones.ts`, `src/test-utils/__tests__/zones.spec.ts`, `src/test-utils/__tests__/zonePin.spec.ts`, `scripts/test-zones.mjs`, `scripts/__tests__/test-zones.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  // src/test-utils/zones.ts
  export const OTHER_ZONES: readonly { zone: string; words: string }[]
  // Asia/Tbilisi, Asia/Tokyo, America/Sao_Paulo, in this order (no daylight saving).
  // `words` is what the app writes for the zone, typed out literally after reading
  // `zoneNote` (src/transactions/entryInput.ts): e.g. "Tbilisi time (UTC+4)".
  export function otherZone(at: Date): { zone: string; words: string }
  // The first of OTHER_ZONES whose offset at `at` differs from the run's zone.
  ```
  ```js
  // scripts/test-zones.mjs
  export const ZONES = ['Asia/Tbilisi', 'America/New_York', 'Pacific/Kiritimati', 'UTC']
  export function isZoneSensitive(text) // boolean; the pattern of design §3.7
  export function zoneSensitiveFiles(root) // string[]: *.spec.ts under src/ matching isZoneSensitive
  export function runZones(files, zones = ZONES) // Promise<{ zone, code, summary }[]>
  // CLI: node scripts/test-zones.mjs [--all] [--files <f>…]
  ```
  The CLI runs `npx vitest run <files>` once per zone, with `MT_TEST_TZ` set. It prints one line per zone (its exit code and Vitest's counts) and the number of files. It exits 1 when any zone failed. With no files, it prints "skipped" and exits 0. T3 adds `--changed`.

- [ ] **Step 1: Write the failing tests.**
  - `zonePin.spec.ts`: "runs in the pinned zone": `Intl.DateTimeFormat().resolvedOptions().timeZone` equals `process.env.MT_TEST_TZ ?? 'Europe/Berlin'`. A runner that already sets `TZ` is checked by a command in Step 5, not by a test that spawns Vitest inside the suite.
  - `zones.spec.ts`:
    - "otherZone gives Tbilisi unless the run is at UTC+4, then Tokyo";
    - "its words are literal", asserting the table entries against strings typed in the test.
  - `test-zones.spec.ts`:
    - "isZoneSensitive matches the design's pattern" (one line per alternative, and one non-match);
    - "zoneSensitiveFiles counts the suite's files" (more than 0, all `*.spec.ts`);
    - "no files prints skipped".
- [ ] **Step 2: Run** `npx vitest run src/test-utils scripts/__tests__/test-zones.spec.ts`: FAIL.
- [ ] **Step 3: Pin the zone.** Each of the three configs sets `process.env.TZ = process.env.MT_TEST_TZ ?? 'Europe/Berlin'` at its top. If `zonePin.spec.ts` shows that the workers do not get it, also set `test.env.TZ` to the same value in each config. Do not change npm scripts. Write `zones.ts` and `test-zones.mjs`.
- [ ] **Step 4: Fix the six tests** listed in design §3.7, bodies only, titles unchanged:
  - the Tbilisi ones take `otherZone(at)` and its `words`;
  - the fall-back test names `Europe/Berlin` as its row's zone;
  - the date-only test names the zone it is about.
- [ ] **Step 5: Run** `npx vitest run src/test-utils scripts/__tests__/test-zones.spec.ts` and the four spec files: PASS. Then `TZ=UTC npx vitest run src/test-utils/__tests__/zonePin.spec.ts`: PASS, so a runner that sets `TZ` still runs in Berlin. Then `node scripts/test-zones.mjs --all`: every zone passes. Fix any other test that fails under a zone the same way and list it in the report, since TASKS saw three zones and not UTC. Then `npm run test:unit -- --run`: PASS.
- [ ] **Step 6: Commit** `test(zones): pin the unit suite to Berlin; the six tests choose their other zone; test-zones.mjs`.

**Acceptance:**
- `node scripts/test-zones.mjs --all` passes under all four zones.
- The default run prints its file count, about 89.
- `MT_TEST_TZ=Asia/Tbilisi npx vitest run src/test-utils/__tests__/zonePin.spec.ts` passes.

### Task T2: One parser for the catalogue and the test titles; the coverage report

Design §3.2, §3.3. Slug `coverage`. Model: Sonnet. Needs: nothing.

**Files:**
Create: `scripts/stories/catalogue.mjs`, `scripts/stories/testTitles.mjs`, `scripts/story-coverage.mjs`, `scripts/__tests__/catalogue.spec.ts`, `scripts/__tests__/testTitles.spec.ts`, `scripts/__tests__/story-coverage.spec.ts`
Modify: `scripts/check-stories.mjs` (imports the parsing; its output unchanged)

**Interfaces:**
- Produces:
  ```js
  // scripts/stories/catalogue.mjs
  /** @typedef {{ prefix: string, file: string, area: string }} Area */
  /** @typedef {{ id: string, story: string, level: 'calc'|'data'|'screen'|'sync',
   *   marker: ''|'gap'|'conflict'|'known defect'|'retired', file: string, line: number }} CatalogueRule */
  export function readAreas(readmeText) // Area[], from the areas table
  export function readCatalogue(dir, readmePath) // { areas: Area[], prefixes: Set<string>, rules: CatalogueRule[] }
  // plus what check-stories.mjs needs to keep its checks (its per-file parser, moved here)

  // scripts/stories/testTitles.mjs
  /** @typedef {{ file: string, line: number, kind: 'it'|'test', modifiers: string[],
   *   describe: string[], title: string, ids: string[], text: string, textWithoutTitle: string,
   *   startLine: number, endLine: number, titleStart: number, titleEnd: number }} TestEntry */
  /** @typedef {{ file: string, describe: string[], name: 'beforeEach'|'beforeAll'|'afterEach'|'afterAll',
   *   text: string, startLine: number, endLine: number }} HookEntry */
  export function readSpec(source, file, prefixes)
  // { tests: TestEntry[], hooks: HookEntry[], dynamic: number[], parseErrors: string[] }
  export function idsAtStart(title, prefixes) // string[]
  export function listSpecFiles(root) // *.spec.ts under src/, scripts/, e2e/; skips node_modules, dist, .claude
  ```
- Notes on `readSpec`:
  - `text` is the whole call: for `it.each(table)(title, fn)` that is the outer call, table included.
  - `textWithoutTitle` is that text with the title literal replaced by `''`.
  - `titleStart` and `titleEnd` are absolute offsets of the title literal, quotes included.
  - `dynamic` lists the lines of calls whose title is not a string or template literal.
  - A template literal's title is its raw text.
  - `describe` is the chain of enclosing `describe` titles, `'<expr>'` where a title is not a literal.
  - `idsAtStart` reads `<PREFIX>-<NN>.<n>` tokens from the title's start, each followed by a space or the end, stopping at the first other token. Only prefixes in `prefixes` count.
- Produces: `node scripts/story-coverage.mjs [--area ACCT] [--json]` and `coverage(root, { area }?)`. It prints the per-area lists of design §3.3, and also the number of tests read and of dynamic titles. It exits 0, or 1 when a file has parse errors.

- [ ] **Step 1: Write the failing tests.**
  - `catalogue.spec.ts`:
    - "reads the areas table's prefixes and files";
    - "reads rules with level, marker and retired" (a made-up folder);
    - "check-stories output is unchanged": run the CLI with `--dir`/`--readme` over a made-up stories folder in the test. The folder has a gap, a conflict, a known defect, a retired rule, one error and one warning. Compare with the output the pre-move script gave for that folder, pasted into the test as a literal. The byte-for-byte check over the real `docs/stories/` is Step 3's scratchpad diff only, never a committed test: the fix tasks drop markers from the real catalogue, so a golden copy of its output would fail every later merge that edits a story.
  - `testTitles.spec.ts`:
    - "reads it, test, it.each and test.each with their describe chain";
    - "reads skip, only, todo and fails as modifiers";
    - "reads a template-literal title";
    - "reports a dynamic title";
    - "reads only IDs at the very start" (`'UTC-12 offset'` gives none, since UTC is no prefix; `'ACCT-04.2 ACCT-07.1 refuses'` gives two; `'refuses ACCT-04.2'` gives none; `'TZ-4.7 …'` gives none);
    - "gives each describe's hooks with their text";
    - "the text of it.each includes its table";
    - "textWithoutTitle blanks the title only".
  - `story-coverage.spec.ts`, over a made-up stories folder and specs:
    - "lists named and unnamed rules per area with the test files";
    - "lists known-defect rules that have a test";
    - "lists unknown and retired IDs in titles";
    - "--area limits the output";
    - "--json gives the same lists";
    - "exits 1 naming a file that does not parse".
- [ ] **Step 2: Run** `npx vitest run scripts/__tests__/catalogue.spec.ts scripts/__tests__/testTitles.spec.ts scripts/__tests__/story-coverage.spec.ts`: FAIL.
- [ ] **Step 3: Implement.**
  - Save `node scripts/check-stories.mjs` output to the scratchpad, move the parsing, and diff the output after the move: identical.
  - Use `ts.createSourceFile` (ScriptKind TS). Parse errors come from `parseDiagnostics`.
- [ ] **Step 4: Run** the three specs: PASS. Then `node scripts/story-coverage.mjs`:
  - it reads at least 4,893 tests (4,854 `it(` and 39 `it.each(` at 66b6efd), with 0 parse errors;
  - an area shows named rules only for wave-1 fix tests already merged into this branch.
  Then `node scripts/check-stories.mjs`: 0 errors.
- [ ] **Step 5: Commit** `feat(stories): one parser for the catalogue and test titles; the coverage report`.

**Acceptance:**
- `check-stories.mjs` prints byte for byte what it printed before: over the real catalogue in Step 3's scratchpad diff, and over the test's made-up folder in `catalogue.spec.ts`.
- `story-coverage.mjs` reads every spec file of the repository with no parse error.
- It names its dynamic-title count.

### Task P1: Playwright at phone and PC width: the config, helpers, first journeys, baselines

Design §3.6 (all but the APP-02.2 and SYNC-03.2 journeys, which are P2's). Slug `e2e`. Model: Sonnet. Needs: nothing.

**Files:**
Modify: `playwright.config.ts`, `.gitignore` (`/test-results/`), `e2e/tsconfig.json` if its includes need it
Delete: `e2e/vue.spec.ts`
Create: `e2e/helpers.ts`, `e2e/firstVisit.spec.ts`, `e2e/correctBalance.spec.ts`, `e2e/looks.spec.ts`, `e2e/fixtures/rates/` (invented rate files), `e2e/__screenshots__/` (the baselines)

**Interfaces:**
- Produces, in `e2e/helpers.ts`:
  - `test`: Playwright's `test` extended with the per-test setup below;
  - `addAccount(page, { name, currency, cash? })`;
  - `addExpense(page, { account, amount, category?, day? })`;
  - `openPage(page, name)`, where name is the navigation label;
  - `NOW` = 14 Nov 2026 12:00 Berlin.
- **The config:**
  - projects `phone` (Chromium, 390 × 844, `hasTouch`, `isMobile`) and `pc` (Chromium, 1440 × 900);
  - `use`: `timezoneId: 'Europe/Berlin'`, `locale: 'en-GB'`, `headless: true` always, `serviceWorkers: 'block'`, `baseURL: 'http://localhost:4317'`;
  - `webServer`: `npm run build-only && npx vite preview --port 4317 --strictPort`, with `reuseExistingServer: false`;
  - `snapshotPathTemplate: '{testDir}/__screenshots__/{platform}/{projectName}/{testFilePath}/{arg}{ext}'`;
  - `reporter: 'list'`.
- **Per test:**
  - a fresh context;
  - `page.clock.install({ time: NOW })`;
  - `context.route('**/*', …)`: localhost:4317 passes through; the rates repository (`RATES_REPO_URL`, `src/money/providers/centralBanks.ts`) and fawazahmed0's two hosts (`src/money/providers/fawazahmed0.ts`) are answered from `e2e/fixtures/rates/`, in the shapes `rateFile.ts` and `fawazahmed0.ts` read; every other request is aborted.

- [ ] **Step 0: Install the browser.** The installed `@playwright/test` and `playwright-core` (1.58.2) need Chromium revision 1208, and `~/Library/Caches/ms-playwright/` holds only revision 1248, so every `npx playwright test` would fail at launch with "Executable doesn't exist".
  - Run `npx playwright install chromium`. It downloads revision 1208 and its headless shell into `~/Library/Caches/ms-playwright/`. It is not an npm install: it leaves `node_modules` untouched, the install hook does not match it, and it is allowed by the pre-flight ruling of 2026-12-10 (`progress.md`, B2).
  - Check that `node -e "console.log(require('fs').existsSync(require('playwright-core').chromium.executablePath()))"` prints `true`.
  - If the download fails, set `channel: 'chrome'` (Google Chrome is in `/Applications`) in both projects, and report it as a call.
- [ ] **Step 1: Write the journeys.** Titles name their rules: look the IDs up in `accounts.md`, `transaction-dialog.md` and `transactions-list.md`.
  - `firstVisit.spec.ts`: add an account (Wallet, EUR, cash), add an expense of 12.50 € today, see the row on Transactions and −12.50 € on Accounts.
  - `correctBalance.spec.ts`: "ACCT-07.1 …", where Wallet holds 150.00 €, the user types 123.79 €, and the difference is −26.21 €.
  - `looks.spec.ts`: `toHaveScreenshot` of Transactions and Accounts with two accounts and three expenses, `animations: 'disabled'`, at both projects.
- [ ] **Step 2: Run** `npx playwright test` with the scaffold still present: the old spec fails ("You did it!"). Delete it.
- [ ] **Step 3: Run** `npx playwright test --update-snapshots`, then `npx playwright test` twice: PASS both times, with no screenshot diff on the second run. Look at every baseline PNG and send their paths to the manager before merging (they need Pavel's look).
- [ ] **Step 4: Commit** `test(e2e): Playwright at phone and PC width with invented fixtures and baselines`.

**Acceptance:**
- `npm run test:e2e` passes twice in a row on this Mac.
- No request leaves localhost unanswered.
- The suite is not in the gate (design §3.6).

### Task F1: App and tags: APP-02.2, APP-01.11, APP-08.5, TZ-04.7; `startAppWide()`

Design §2.1, §1d (the time-zone lines). Slug `app`. Model: Sonnet. Needs: nothing.

**Files:**
Modify: `src/router/index.ts`, `src/components/AppSidebar.vue`, `src/startupWork.ts`, `src/main.ts`, `src/views/TagsView.vue`, `src/router/__tests__/index.spec.ts`, `src/components/__tests__/navLinks.spec.ts`, `src/__tests__/startupWork.spec.ts`, `src/views/__tests__/TagsView.spec.ts`, `src/components/budgets/__tests__/PeriodEditDialog.spec.ts`, `docs/stories/app.md`, `docs/stories/time-zones.md`
Create: `src/views/NotFoundView.vue`, `src/composables/selectEscape.ts`, `src/composables/__tests__/selectEscape.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  // src/composables/selectEscape.ts
  export function installSelectEscape(doc?: Document): () => void // idempotent; the function uninstalls
  // src/startupWork.ts
  export function startAppWide(): () => void // installs the app-wide wiring; the function undoes it
  ```
  `src/main.ts` calls `startAppWide()` right after `app.mount('#app')`. F11 adds its listener inside `startAppWide()`, and J1 calls it.
- The route is `{ path: '/:pathMatch(.*)*', name: 'not-found', meta: { title: 'Page not found' }, component: () => import('../views/NotFoundView.vue') }`, last in the list.
- `NotFoundView` (call: the wording) shows `PageTitle` "Page not found", then "There is no page at this address.", then a Button "Go to Transactions" to `/transactions`.

- [ ] **Step 1: Write the failing tests.**
  - `index.spec.ts`: "APP-02.2 an unknown address shows Page not found with a way to Transactions".
  - `navLinks.spec.ts`: "APP-01.11 the collapsed sidebar marks the current page's item". The current item carries the background and icon-colour classes, and the others do not.
  - `selectEscape.spec.ts`, on a Dialog holding a Select:
    - "APP-08.5 Escape on a closed Select closes its dialog";
    - "APP-08.5 an open list closes first, the dialog stays";
    - "a Select outside a dialog is left alone";
    - "installing twice handles one Escape once";
    - "the returned function uninstalls".
  - `PeriodEditDialog.spec.ts`: "APP-08.5 Escape on a closed Select closes the period dialog". The spec calls `installSelectEscape()` in `beforeEach` and its stop in `afterEach`.
  - `startupWork.spec.ts`: "startAppWide installs the Escape handling and its stop removes it".
  - `TagsView.spec.ts`: "TZ-04.7 the current-journey bar moves at midnight". Use fake timers from 23:59 on a journey's last day to 00:01: the bar shows the next journey, or none.
- [ ] **Step 2: Run** `npx vitest run src/router/__tests__/index.spec.ts src/components/__tests__/navLinks.spec.ts src/composables/__tests__/selectEscape.spec.ts src/components/budgets/__tests__/PeriodEditDialog.spec.ts src/__tests__/startupWork.spec.ts src/views/__tests__/TagsView.spec.ts`: FAIL.
- [ ] **Step 3: Implement** design §2.1.
  - Check which attribute marks a Select's root in PrimeVue 4.5.4 (`data-pc-name`) in `node_modules/primevue/select/index.mjs` before relying on it. The capture listener acts only when the Escape key's target is inside a Select root whose combobox has `aria-expanded="false"`, and that root is inside an open dialog. It then stops the event and dispatches a fresh `keydown` with `key` and `code` `'Escape'` on `document`.
  - The Filter panel's own workaround stays.
  - For APP-01.11, pick classes the classes check accepts.
- [ ] **Step 4: Update the stories.**
  - `app.md`: APP-02.2, APP-01.11, APP-08.5, and its Gaps list.
  - `time-zones.md`:
    - TZ-04.7 becomes a plain rule: "today" is the device's date, Pavel's A of 2026-12-10, and an open page's "today" moves at midnight, the Journeys bar included;
    - TZ-12.2, TZ-04.6 and TZ-11.9 are kept as built (design §1d): drop a `[conflict]` marker and its Gaps line, and add a Source line naming the 2026-12-10 answer from the decisions record.
- [ ] **Step 5: Run** the specs of Step 2: PASS. Also run `npm run build && node scripts/check-tailwind-classes.mjs` and `node scripts/check-stories.mjs`.
- [ ] **Step 6: Commit** `fix(app): a not-found page, the collapsed sidebar's current page, Escape on a closed Select, the journey bar at midnight`.

**Acceptance:**
- The postbuild precache check passes with the new route chunk.
- `startAppWide()` is the only new call in `main.ts`.

### Task F2: Accounts: ACCT-04.2

Design §2.2. Slug `accounts`. Model: Sonnet. Needs: nothing.

**Files:**
Modify: `src/stores/accounts.ts`, `src/stores/__tests__/accounts.spec.ts`, `docs/stories/accounts.md`

- [ ] **Step 1: Write the failing tests** in `accounts.spec.ts`:
  - "ACCT-04.2 refuses a currency change while only corrections use the account". Wallet, EUR, has one live correction and no transaction. The change to USD rejects, worded like the delete guard (`:232`), and Wallet stays EUR.
  - "ACCT-04.2 an account with neither may still change its currency".
- [ ] **Step 2: Run** `npx vitest run src/stores/__tests__/accounts.spec.ts`: the first test FAILS.
- [ ] **Step 3: Implement.** `update` also counts corrections, with `correctionCount` (`:215`).
- [ ] **Step 4: Update** ACCT-04.2 and its Gaps line in `accounts.md`. Run the spec and `node scripts/check-stories.mjs`: PASS.
- [ ] **Step 5: Commit** `fix(accounts): refuse a currency change while corrections use the account`.

**Acceptance:** the store refuses the change in both cases the rule names (transactions, corrections), and the refusal's words match the delete guard's.

### Task F3: Undo after two deletes: TXN-13.8

Design §2.3, §4.3. Slug `undo`. Model: Opus (a decision table). Needs: nothing.

**Files:**
Modify: `src/views/TransactionsView.vue`, `src/components/transactions/UndoToast.vue`, `src/views/__tests__/TransactionsView.dialog.spec.ts`, `src/views/__tests__/TransactionsView.corrections.spec.ts` (its "deletes it with Undo" test, `:337`, drives the toast this task changes), `src/components/transactions/__tests__/UndoToast.spec.ts`, `docs/stories/transaction-dialog.md`

**Interfaces:**
- One `undoable` ref (`TransactionsView.vue:933`) becomes a list of entries, `{ id, kind: 'transaction' | 'correction', error: string | null, attempts: number, expiresAt: number }`.
- Each entry has its own toast and its own `UNDO_SECONDS` (10 s).
- Ctrl/⌘+Z undoes the newest entry whose toast is open.
- `UndoToast` gains a prop `keys?: boolean` (default true). Today each toast adds its own `keydown` listener on `document` (`UndoToast.vue:45-52`), the first one mounted handles Ctrl/⌘+Z and the others return on `defaultPrevented`, so with two toasts open the oldest would be undone. The page sets `keys` to true only on the newest entry's toast, so one toast listens for Ctrl/⌘+Z. Its other users (`BudgetView.vue`, `ImportView.vue`, `ImportRulesList.vue`) keep the default and behave as today.

| # | What happens | Toasts and Undo |
|---|---|---|
| 1 | Delete A | A's toast, 10 s |
| 2 | Delete A, then B 6 s later | A's toast (4 s left) and B's (10 s) |
| 3 | Then Undo on A's toast | A comes back; B's toast stays |
| 4 | Then Ctrl/⌘+Z | B comes back (the newest) |
| 5 | A's time runs out | A's toast goes; B's stays |
| 6 | Undo of A fails | A's toast says why and gets 10 s again; B's is untouched |
| 7 | Delete a transaction, then a correction | Each Undo restores its own kind |
| 8 | Leave the page | All toasts go (as today) |

- [ ] **Step 1: Write the failing tests**, one per row, titled "TXN-13.8 <row's outcome>", with fake timers. Row 4's test is "TXN-13.8 Ctrl/⌘+Z with two toasts open restores the newest". `UndoToast.spec.ts`: "a toast with keys off leaves Ctrl/⌘+Z alone" and "by default a toast still answers Ctrl/⌘+Z".
- [ ] **Step 2: Run** `npx vitest run src/views/__tests__/TransactionsView.dialog.spec.ts src/components/transactions/__tests__/UndoToast.spec.ts`: rows 2–7 and the keys-off test FAIL.
- [ ] **Step 3: Implement** the list. `onDeleted` (`:944`) appends instead of overwriting.
- [ ] **Step 4: Update** TXN-13.8 in `transaction-dialog.md`. Run the three spec files and `node scripts/check-stories.mjs`: PASS.
- [ ] **Step 5: Commit** `fix(transactions): each delete keeps its own Undo`.

**Acceptance:** every row of the table has its test. The existing single-delete and correction Undo tests pass unchanged, or their change carries a `Behaviour-change:` line.

### Task F4: Transactions list and rates: TXLIST-07.8, TXLIST-11.7, RATES-08.4

Design §2.3. Slug `txlist`. Model: Sonnet. Needs: nothing.

**Files:**
Modify: `src/transactions/rowModel.ts`, `src/components/transactions/TransactionFilterBar.vue`, `src/views/useDayRates.ts`, `src/transactions/__tests__/rowModel.spec.ts`, `src/components/transactions/__tests__/TransactionFilterBar.spec.ts`, `src/views/__tests__/useDayRates.spec.ts`, `src/views/__tests__/TransactionsView.spec.ts` (its "Jump to a date" helpers, `:1078-1100`, drive the `DatePicker` this task replaces), `docs/stories/transactions-list.md`, `docs/stories/rates.md`

- [ ] **Step 1: Write the failing tests.**
  - `rowModel.spec.ts`: "TXLIST-07.8 a split's chip shows the sum of its parts in the picked category". Filter Food; Groceries 12.00 € plus Café 8.00 €; the chip reads 20.00 € under the first part's category.
  - `TransactionFilterBar.spec.ts`:
    - "TXLIST-11.7 a typed ISO day moves the list on Enter" (type `2026-10-15`, Enter, and `jump` is emitted with `'2026-10-15'`);
    - "TXLIST-11.7 Escape drops a typed day";
    - "TXLIST-11.7 a day passed through while typing does not jump" (`2026-10-1` and no Enter: nothing is emitted).
  - `useDayRates.spec.ts`:
    - "RATES-08.4 asks a failed pair again when the browser comes back online";
    - "RATES-08.4 a resolved pair is not asked again";
    - "RATES-08.4 stops listening once disposed".
- [ ] **Step 2: Run** the three spec files: FAIL.
- [ ] **Step 3: Implement** design §2.3:
  - `categorySummary` sums the account side of every focused part;
  - the shared `DateInput` replaces the `DatePicker`, and `dayTyped` and `takeTypedDay` take a day string;
  - `useDayRates` listens to `online` and forgets the pairs that did not resolve.
  Adapt the `TransactionsView.spec.ts` helpers to `DateInput`; the tests' expectations stay.
- [ ] **Step 4: Update** TXLIST-07.8 and TXLIST-11.7 in `transactions-list.md`, RATES-08.4 in `rates.md`, and their Gaps lists. Run the three specs, `TransactionsView.spec.ts` and `node scripts/check-stories.mjs`: PASS.
- [ ] **Step 5: Commit** `fix(transactions): a split chip's sum, a typed jump day, rates retried online`.

**Acceptance:**
- The chip and the day header agree on a split.
- "Jump to a date" uses the same `DateInput` as the dialog.
- `useDayRates` leaves no `online` listener after dispose.

### Task F5: Sync and Settings: SYNC-03.2, SYNC-02.4, SYNC-01.11, SYNC-02.2, SYNC-01.13

Design §2.4, §4.2, §4.4, §1d (SYNC-03.7). Slug `sync`. Model: Opus (two decision tables). Needs: nothing.

**Files:**
Modify: `src/sync/syncOrchestrator.ts`, `src/sync/types.ts`, `src/sync/localState/storage.ts`, `src/sync/localState/deviceName.ts`, `src/views/useSyncSettings.ts`, `src/views/SettingsView.vue`, `src/sync/__tests__/syncOrchestrator.spec.ts`, `src/sync/__tests__/localState/deviceName.spec.ts`, `src/sync/__tests__/localState/storage.spec.ts`, `src/views/__tests__/useSyncSettings.spec.ts`, `src/views/__tests__/SettingsView.spec.ts`, `docs/stories/sync.md`
Create: `src/sync/__tests__/cornerCases/sameName.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  export function decideSync(
    localHash: string,
    remoteMeta: SyncMetadata,
    deviceName: string,
    lastKnown: RemoteState | null,
  ): { decision: SyncDecision; nameClash: boolean }
  // SyncOutcome gains `nameClash?: true`; LastSyncOutcome gains `nameClash: boolean`.
  ```
- Settings' notes (call: the wording):
  - a sync with a name clash: "The remote was last written under this device's name by another device. Give each device its own name.";
  - the device-name field's help text: "Each device needs a name of its own."

SYNC-02.4, which way a sync goes:

| # | Hashes equal | Remote's device name | Last-known state of this device | Decision | Settings |
|---|---|---|---|---|---|
| 1 | yes | any | any | none | — |
| 2 | no | another name | any | merge | — |
| 3 | no | ours | equals the remote's hash and time | upload-local | — |
| 4 | no | ours | none (site data cleared, or a new device given the same name) | merge | name-clash note |
| 5 | no | ours | differs from the remote's | merge | name-clash note |
| 6 | no | ours, after this device renamed itself | — (the remote has the old name) | merge (the harmless re-merge of SYNC-02.2) | — |

SYNC-03.2, two tabs:

| # | Tab A | Tab B presses Sync now | Tab B |
|---|---|---|---|
| 1 | Not syncing | — | Syncs |
| 2 | Syncing (holds the lock) | yes | Does not sync; says "Another tab is syncing. Try again when it finishes." |
| 3 | Syncing in tab B itself | yes, again | Nothing starts (the in-tab flag, as today) |
| 4 | Closed or reloaded while syncing | yes | Syncs (the browser released the lock): P2's Playwright journey |
| 5 | No `navigator.locks` | yes | The in-tab flag only |

- [ ] **Step 1: Write the failing tests.**
  - `syncOrchestrator.spec.ts`: rows 1–6 of the first table, titled "SYNC-02.4 …".
  - `sameName.spec.ts`: "SYNC-02.4 two devices with one name merge instead of uploading over each other". Use the cornerCases fixtures: the laptop's newer rows survive the phone's sync.
  - `useSyncSettings.spec.ts`:
    - rows 1, 2, 3 and 5 of the second table, titled "SYNC-03.2 …", with a stubbed `navigator.locks` whose `request(name, { ifAvailable: true }, cb)` calls `cb(null)` when held;
    - "SYNC-01.11 a refused save shows the message and puts the old value back" (provider config and device name);
    - "SYNC-02.2 an emptied name puts the stored name back and saves nothing";
    - "SYNC-02.2 a typed name is saved trimmed".
  - `deviceName.spec.ts`: "SYNC-01.11 getDeviceName returns the minted name when the save throws".
  - `storage.spec.ts`: "SYNC-01.11 a read falls back to the default when reading localStorage throws" (the getter itself throws). If it passes before any change, keep it as the pin and leave `storage.ts` alone.
  - `SettingsView.spec.ts`:
    - "SYNC-01.11 Settings renders when storage refuses writes";
    - "SYNC-01.11 Settings renders when reading localStorage throws" (the getter itself throws);
    - "SYNC-01.13 the unmasked-lines note shows under GitHub, Supabase and S3";
    - "SYNC-01.13 the public-repository warning stays GitHub's";
    - "SYNC-02.4 Settings says when the remote was written under this name by another device";
    - "SYNC-02.4 the name field says each device needs its own name".
- [ ] **Step 2: Run** the five spec files and `sameName.spec.ts`: FAIL.
- [ ] **Step 3: Implement** design §2.4:
  - `syncNow` runs `runSync` inside `navigator.locks.request('moneytracker-sync', { ifAvailable: true }, …)` when `navigator.locks` exists;
  - `runSync` passes `deps.loadLastKnown()` to `decideSync`.
- [ ] **Step 4: Update** `sync.md`: SYNC-03.2, SYNC-02.4 (it warns; design §2.4), SYNC-01.11, SYNC-02.2, SYNC-01.13 and the Gaps list. Also SYNC-03.7, kept as built (design §1d): add a Source line naming the 2026-12-10 answer. Run all specs of Step 2 and `node scripts/check-stories.mjs`: PASS.
- [ ] **Step 5: Commit** `fix(sync): one sync across tabs, a shared name merges, blocked storage, an emptied name, the note under every provider`.

**Acceptance:** `decideSync` never returns `upload-local` where it used to return `merge` (design §5.2). A test asserts rows 2 and 4 to 6.

### Task F6: Budget gauges: GAUGE-12.1, GAUGE-17.3, GAUGE-02.7

Design §2.5. Slug `gauges`. Model: Opus (the tag-history simulation and the confirm list interact). Needs: nothing.

**Files:**
Modify: `src/budgets/engine.ts`, `src/budgets/tagHistory.ts`, `src/stores/budgets.ts`, `src/components/tags/TagEditDialog.vue`, `src/components/tags/TagHistoryDialog.vue`, `src/budgets/__tests__/engine.spec.ts`, `src/budgets/__tests__/tagHistory.spec.ts`, `src/components/tags/__tests__/TagEditDialog.spec.ts`, `src/components/tags/__tests__/TagHistoryDialog.spec.ts`, `src/stores/__tests__/budgets.spec.ts`, `docs/stories/budget-gauges.md`

**Interfaces:**
- `TagEdit` gains `{ kind: 'income'; id: ShortId; is_income: boolean | null }`. Here `null` means "inherits the parent's".
  - `editedTagId` gives `id`.
  - `simulateTagEdit` sets `is_income` on the copy of the tag. Sub-categories that inherit follow through `isIncomeCategory`.
  - `historyNote` gains the income case.
  - No `keepHistory` for an income edit: no copy is made (a copy under the same parent would break `assertNamesFree`, `src/db/repositories/TagsRepository.ts:284-304`). Ruled 2026-12-10, "Ruling: I11 revised" in `progress.md`. F6 never touches `TagsRepository.ts`.
- `TagHistoryDialog`'s `what` (`TagHistoryDialog.vue:44-67`) gains the income case, worded as a warning that lists the budgets, with a confirm and a cancel and no Keep-history choice. Today any kind other than a move or a merge falls through to the delete wording ("Deleting …", "… is archived instead of deleted").

GAUGE-02.7, an income-flag change on a category C, is a warning, not a "keep history" copy (ruled 2026-12-10, plan call 26). The save lists the budgets whose closed periods would change and asks to confirm; no copy is made. One test per row. S is a sub-category of C.

| # | The edit | What the save does |
|---|---|---|
| 1 | C's flag changes (off → on, on → off, own → inherited) and the simulation shows closed periods that change | The confirm list names the budgets and their closed periods; on confirm, C's flag is saved and its past rows count by the new flag (a refund becomes earnings or the reverse); no copy, nothing archived |
| 2 | C's flag changes and no closed period changes | Saves at once, with no question |
| 3 | C's flag changes, and S inherits it (`is_income` null) | S follows, so its rows count in the simulation, and the list names the periods S's rows change |
| 4 | C's flag changes, and S has its own flag, or S is a merged tombstone | S is unchanged (its own flag wins; a merged one's rows count by the category they were redirected to, GAUGE-18.12) |
| 5 | Parent and flag changed together | One confirm list: the move's existing keep-history handling (TAGS-14.3) stays as it is, and the flag's affected budgets join the same list |
| 6 | The user cancels the list | Nothing is saved |

A category merged *into* C is not a sub-category: its rows are C's now, and they count as C's own (row 1).

- [ ] **Step 1: Write the failing tests.** Each row of the table above gets its own test, titled "GAUGE-02.7 <row's outcome>"; the tests below cover some rows already.
  - `engine.spec.ts`:
    - "GAUGE-12.1 two budgets with no named period get no group total" (two journey budgets in one group);
    - "GAUGE-12.1 two Calendar-month budgets still get one";
    - "GAUGE-17.3 an older complete period takes the place of one lacking a rate". Seven complete months, the newest lacking a rate: the median of the six with a rate, and the caption counts six.
  - `tagHistory.spec.ts`:
    - "GAUGE-02.7 marking a category income turns its past refunds into earnings in the simulation";
    - "GAUGE-02.7 an inheriting sub-category follows";
    - "GAUGE-02.7 pastDifferences lists the closed period that changes".
  - `TagEditDialog.spec.ts`:
    - "GAUGE-02.7 saving a changed income flag lists the budgets whose closed periods change";
    - "GAUGE-02.7 a flag change that alters no closed period saves at once";
    - "GAUGE-02.7 parent and flag changed together show one list";
    - "GAUGE-02.7 cancelling the list saves nothing".
  - `TagHistoryDialog.spec.ts`: "GAUGE-02.7 the question names the income change and the affected budgets, with confirm and cancel only".
- [ ] **Step 2: Run** the five spec files: FAIL.
- [ ] **Step 3: Implement** design §2.5.
  - `groupTotalsOf` also requires `period_id !== null`.
  - The suggestion drops the cut-short and rate-less periods before it takes `SUGGESTION_PERIODS`.
  - The dialog wraps the flag's save in `unlessPastChanges` (`TagEditDialog.vue:465`), as the move at `:543` does.
  - If an existing test pinned the old group total or the old sample, change it and add a `Behaviour-change:` line to the commit.
- [ ] **Step 4: Update** `budget-gauges.md`: GAUGE-12.1, GAUGE-17.3, GAUGE-02.7, and all three Gaps lines. Run the specs and `node scripts/check-stories.mjs`: PASS.
- [ ] **Step 5: Commit** `fix(budgets): group totals need a named period; suggestions skip rate-less periods; the income flag asks before rewriting history`.

**Acceptance:**
- A flag change that alters a closed period never saves without the question.
- A flag change that alters closed periods asks first, lists the budgets, and saves nothing on cancel; one that alters none saves at once.
- No group total appears without a named period.

### Task F7: Budget piles: PILE-07.4, PILE-08.10

Design §2.5. Slug `piles`. Model: Sonnet. Needs: nothing.

**Files:**
Modify: `src/components/budgets/moveForm.ts`, `src/components/budgets/MoveDialog.vue`, `src/components/budgets/spreadForm.ts`, `src/components/budgets/SpreadDialog.vue`, `src/components/budgets/CountedRowItem.vue`, `src/components/budgets/__tests__/moveForm.spec.ts`, `src/components/budgets/__tests__/MoveDialog.spec.ts`, `src/components/budgets/__tests__/spreadForm.spec.ts`, `src/components/budgets/__tests__/SpreadDialog.spec.ts`, `src/views/__tests__/BudgetView.spec.ts`, `docs/stories/budget-piles.md`

**Interfaces:**
- PILE-07.4:
  ```ts
  // moveForm.ts
  export function moveWarning(
    d: MoveDraft,
    holds: { amount: number; currency: string } | null,
  ): { amount: number; currency: string } | null
  // the holds, when the parsed amount is above them; null otherwise
  ```
  - `holds` is what the giving period has available as its gauge shows it: `ledger.available` of the giving side's period in `[view.shown, ...view.history]` of `store.view(id)`. That is the lookup `stateOf` in `MoveDialog.vue` makes; factor it into one function both use.
    - Note, 2026-12-10 (the final review found it, I1): this line was wrong. `ledger.available` is the allotment, not what the gauge shows as available. Now: a spending or income cap's signed `ledger.result` (its available less what is counted), an envelope's `ledger.available`, none for an at-least budget or a period with no number; the edited move's own amount added, then floored at 0 (`availableToGive`, `verdictText.ts`; the From line's envelope "holds N" reads the same function, and a cap's "N left" / "over by N" is the same figure, |`result`|).
  - When the move being edited gives from the same budget and period, its own saved amount is added back.
  - `MoveDialog` shows under the amount (call: the wording): "More than this period has available: <MoneyText>. You can still save."
- PILE-08.10:
  ```ts
  // spreadForm.ts
  export function sharePeriods(
    periodsOf: (from: string, to: string) => PeriodRange[],
    countingDate: string,
    count: number,
  ): (PeriodRange | undefined)[]
  export function hasLaterPeriod(periodsOf: (from: string, to: string) => PeriodRange[], countingDate: string): boolean
  ```
  `SpreadDialog`'s `periods` (`:100`) becomes `sharePeriods`. `CountedRowItem`'s `spreadable` also needs `hasLaterPeriod`.

- [ ] **Step 1: Write the failing tests.**
  - `moveForm.spec.ts`, titled "PILE-07.4 …":
    - an amount above what the giving period has available gives the warning, and `validateMove` has no error;
    - an amount equal to it gives none;
    - Outside as the giving side gives none;
    - no period found gives none;
    - an edited move: the period shows 30.00 € available after its own 50.00 € move, so editing it to 70.00 € gives none and to 90.00 € gives the warning with 80.00 €.
  - `MoveDialog.spec.ts`:
    - "PILE-07.4 the note shows under the amount and Save stays enabled";
    - "PILE-07.4 the note's amount hides with Hide amounts".
  - `spreadForm.spec.ts`:
    - "PILE-08.10 hasLaterPeriod is false for a one-off period";
    - "PILE-08.10 hasLaterPeriod is true for a calendar month";
    - "sharePeriods gives the purchase's period, then each next".
  - `SpreadDialog.spec.ts`: its existing cases pass through `sharePeriods`.
  - `BudgetView.spec.ts`:
    - "PILE-08.10 a journey budget's counted row offers no Spread";
    - "PILE-08.10 a monthly budget's row still does".
- [ ] **Step 2: Run** the five spec files: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Update** PILE-07.4, PILE-08.10 and their Gaps lines in `budget-piles.md`. PILE-08.9 is parked and stays. Run the specs and `node scripts/check-stories.mjs`: PASS.
- [ ] **Step 5: Commit** `fix(budgets): warn when a move is above what the period holds; no Spread without a later period`.

**Acceptance:**
- The warning never blocks Save.
- Spread is never offered where the store would throw "The budget has no period for share N of the spread."
- `SpreadDialog` and the row use the one helper.

### Task F8: Import review: STAGE-06.9, STAGE-16.10

Design §2.6, §4.5. Slug `import-review`. Model: Opus (a decision table). Needs: nothing.

**Files:**
Modify: `src/import/review.ts`, `src/stores/importReview.ts`, `src/views/ImportView.vue`, `src/import/__tests__/review.spec.ts`, `src/stores/__tests__/importReviewKeeps.spec.ts`, `src/views/__tests__/ImportView.spec.ts`, `docs/stories/import-staging.md`; `src/components/import/waitWords.ts` and `src/components/import/ImportResult.vue` only if the wait's question or the Undo need words or a prop there

Read the current `replacedLine`, `editOf`, `completion`, `failureWords` and `undoStamp` before writing.

**Interfaces:**
- STAGE-16.10's "Imported N of M lines" needs the written and planned counts, which only the store has: `failureWords(written, planned, stuck, reason)` (`src/stores/importReview.ts:524`) is called at `:1489`, just before `throw failed`, and the page gets only the error and `store.undoStamp`.
- The store keeps the failed commit's `{ stamp, written, planned }`, e.g. in a `lastFailure` ref that the next commit clears. The page shows the Undo with "Imported N of M lines" when `lastFailure.stamp === store.undoStamp`.
- `failureWords` stays the error's text, unchanged. `src/stores/__tests__/importReview.spec.ts`, which asserts those words (`:1419`, `:2042`), is T1's in this wave and stays out of F8. The store's own test of `lastFailure` goes in `importReviewKeeps.spec.ts`. If the error's text and the new line say the same thing twice on the page, the page decides how to show them, without changing `failureWords`.

STAGE-06.9, a kept edit when the shown line changes:

| # | Case | Result |
|---|---|---|
| 1 | Staged pending line with a kept edit; its completed line arrives in a later file | Waits: keep the edit or take the bank's |
| 2 | The same, without a kept edit | Completes as today |
| 3 | The shown line's file is removed; its copy in another file becomes the line; the edit was on the removed copy | Waits, as in 1 |
| 4 | The edit was made for other lines | As today (R5): `choiceFor` drops it (`src/import/keptEdit.ts:38-44`) |

- [ ] **Step 1: Write the failing tests.**
  - `review.spec.ts`: rows 1–4, titled "STAGE-06.9 …". The wait uses the reason and answers the edited-pending case already uses (design §9.3), if one fits. Otherwise add a reason and its words.
  - `importReviewKeeps.spec.ts`:
    - "STAGE-06.9 a kept edit survives a later file and the line waits". Run it through the store: drop, keep, drop the completing file, reload.
    - "STAGE-16.10 a failed commit keeps its stamp and counts, and the next commit clears them".
  - `ImportView.spec.ts`:
    - "STAGE-16.10 a failed Import that wrote batches offers Undo beside its error, saying Imported N of M lines" (the repository's write fails on the second batch);
    - "STAGE-16.10 Undo there undoes the written batches";
    - "STAGE-16.10 a failed Import that wrote nothing says Nothing was imported and offers no Undo".
- [ ] **Step 2: Run** the three spec files: FAIL.
- [ ] **Step 3: Implement** design §2.6. The line that becomes the shown one reads the kept edit of the line it replaces. The page's error carries the Undo when `store.undoStamp` names the failed commit.
- [ ] **Step 4: Update** STAGE-06.9, STAGE-16.10 and the Gaps list in `import-staging.md`. Run the specs and `node scripts/check-stories.mjs`: PASS.
- [ ] **Step 5: Commit** `fix(import): a kept edit makes its completing line wait; Undo beside a failed Import`.

**Acceptance:**
- Every row of the table has its test.
- No kept edit is dropped without a question.
- A partly written Import is always undoable from its error.

### Task F9: Import statements: STMT-05.8

Design §2.6. Slug `import-read`. Model: Sonnet. Needs: nothing.

**Files:**
Modify: `src/import/revolutPdf.ts`, `src/import/revolutSavings.ts`, `src/import/revolutCsv.ts`, `src/import/__tests__/revolutPdf.spec.ts`, `src/import/__tests__/revolutSavings.spec.ts`, `docs/stories/import-statements.md`, `docs/import-map.md`
Create: `src/import/unreadRows.ts`, `src/import/__tests__/unreadRows.spec.ts`

**Interfaces:**
- `src/import/unreadRows.ts` exports `class RowUnreadable extends Error` and `unreadNote(unread: { row: number; reason: string }[]): string | null`, moved from `revolutCsv.ts:64-65,114-125` unchanged.
- The PDF and savings readers fill the result's `note` (`src/import/types.ts:100,121`), which the store already shows.

- [ ] **Step 1: Write the failing tests.**
  - `revolutPdf.spec.ts`:
    - "STMT-05.8 a row with an unreadable fee is left out and named; the other rows are read";
    - the same for an unreadable original-currency amount and an unreadable balance;
    - "STMT-05.8 an unreadable amount, date or currency still refuses the file";
    - "STMT-05.8 two amounts under one column still refuse the file".
  - `revolutSavings.spec.ts`:
    - "STMT-05.8 a row with no Balance is left out and named";
    - "STMT-05.8 an unreadable Balance is left out and named";
    - "STMT-05.8 a row with both or neither of Money in and Money out still refuses the file".
  - `unreadRows.spec.ts`: the note's words for one and several rows, as the CSV wrote them.
  - Every value is invented.
- [ ] **Step 2: Run** the three spec files: FAIL. `revolutCsv.spec.ts` still passes.
- [ ] **Step 3: Implement** design §2.6. Add the new module to `docs/import-map.md`.
- [ ] **Step 4: Update** STMT-05.8 and its Gaps line in `import-statements.md`. Run the specs, `src/import/__tests__/revolutCsv.spec.ts` and `node scripts/check-stories.mjs`: PASS.
- [ ] **Step 5: Commit** `fix(import): a PDF or savings row whose optional field is unreadable is left out and named`.

**Acceptance:**
- A file is refused only for a row whose date, amount or currency cannot be read.
- The CSV's notes read as before.
- No test value comes from a real statement.

### Task F10: Import matching: MATCH-14.5, MATCH-14.11

Design §2.6, §1d (MATCH-15.2, MATCH-07.9). Slug `import-match`. Model: Sonnet. Needs: nothing.

**Files:**
Modify: `src/import/memory.ts`, `src/import/__tests__/memory.spec.ts`, `docs/stories/import-matching.md`

- [ ] **Step 1: Write the failing tests** in `memory.spec.ts`:
  - "MATCH-14.5 an archived merchant in earlier examples gives no merchant guess";
  - "MATCH-14.5 an archived category gives no category guess";
  - "MATCH-14.11 a merchant with automatic matching off is not guessed from examples";
  - "a rule's outcome naming an archived tag behaves as before". Read the MATCH rules first to see whether rule outcomes accept archived tags.
- [ ] **Step 2: Run** `npx vitest run src/import/__tests__/memory.spec.ts`: the first three FAIL.
- [ ] **Step 3: Implement.** The examples' votes skip archived tags and merchants with `auto_match` off. If `liveTag`'s other callers (`memory.ts:91-92`, rule outcomes) must still accept archived tags, the examples get their own check (design §2.6).
- [ ] **Step 4: Update** `import-matching.md`:
  - MATCH-14.5, MATCH-14.11 and the Gaps list;
  - MATCH-15.2 and MATCH-07.9, kept as built (design §1d): add a Source line naming the 2026-12-10 answer, with Pavel's "don't go overly heuristic" for MATCH-07.9.
  Run the spec and `node scripts/check-stories.mjs`: PASS.
- [ ] **Step 5: Commit** `fix(import): examples skip archived tags and merchants kept out of matching`.

**Acceptance:**
- The examples' votes and `merchantByName` agree on which merchants may be guessed.
- Rule outcomes behave as before.

## Wave 2

### Task T3: The behaviour-change check and the gate's new steps

Design §3.4, §3.2 (the `stories` step), §3.7 (`test-zones-changed`), §4.1. Slug `behaviour`. Model: Opus (a decision table). Needs: T1, T2.

**Files:**
Create: `scripts/check-behaviour-change.mjs`, `scripts/lib/gitBase.mjs`, `scripts/__tests__/check-behaviour-change.spec.ts`
Modify: `scripts/test-zones.mjs`, `scripts/__tests__/test-zones.spec.ts`, `scripts/gate.sh`, `scripts/merge-task.sh`, `package.json`, `CLAUDE.md`

**Interfaces:**
- Consumes: `readSpec`, `idsAtStart`, `listSpecFiles` (T2); `readCatalogue` (T2); `isZoneSensitive`, `runZones`, `ZONES` (T1).
- Produces:
  ```js
  // scripts/lib/gitBase.mjs
  export function diffBase(root) // { mode: 'merge' | 'branch', base: string }
  // merge: MERGE_HEAD exists, base = HEAD; branch: base = `git merge-base main HEAD`
  export function changedFiles(root, base) // tracked changes against base in the working tree, plus untracked files
  export function branchMessages(root, mode, base) // commit bodies: HEAD..MERGE_HEAD (merge) or base..HEAD (branch)
  // scripts/check-behaviour-change.mjs
  export function checkBehaviourChange({ root, trailers }) // { status: 'skipped'|'passed'|'failed', changed, warnings }
  // CLI: node scripts/check-behaviour-change.mjs; exit 0 on skipped or passed, 1 on failed
  ```
- **How the check reads changes.**
  - It reads only spec files that changed since the base: the base side through `git show <base>:<path>`, the new side from disk.
  - The base side's tagged tests are the ones checked. A test that gains its first ID is not checked.
  - A base test's counterpart, found in this order:
    1. the same file (following `git diff -M` renames) with the same `describe` chain and title;
    2. exactly one changed spec file with the same chain and title (a move);
    3. a test in the same file whose `textWithoutTitle` has the same token stream and whose IDs include all the old IDs, which is a retitle only and does not count.
  - With no counterpart, the test counts as "deleted or retitled".
  - With a counterpart, nothing counts when the token streams match (TypeScript's scanner, trivia skipped). Nothing counts either when the old call's trimmed non-empty lines are a subsequence of the new call's and no added line starts with `return`. Anything else counts as "modified".
  - **Hooks.** A hook whose `describe` chain is a prefix of a tagged test's chain counts for that test when it was deleted or one of its old lines is missing from it (row 12). A file's top-level hooks count as a root `describe`'s.
- **Trailers.**
  - The lines read are `^Behaviour-change: <ID>(, <ID>)* <reason>$`, from `branchMessages` and from `MT_TRAILERS` (newline-separated).
  - The check passes when every ID of every changed test is named in a line with a non-empty reason.
  - An ID the catalogue lacks is a warning.
  - On failure it lists each changed test: file:line, title, IDs, and deleted, retitled, modified or hook.
  - With no changed spec file it prints "behaviour: skipped (no changes since <base>)".
- **`merge-task.sh`:**
  - `--trailer` may repeat;
  - the trailers are exported as `MT_TRAILERS` before the gate runs;
  - the merge commit's message is the subject, a blank line, then the `--trailer` lines and every `Behaviour-change:` line of `git log --format=%B HEAD..MERGE_HEAD`, without duplicates.
  - The header comment states the known limit: helpers outside spec files are not traced (design §3.4).
- **`scripts/test-zones.mjs --changed`:** the zone-sensitive spec files in `changedFiles(root, diffBase(root).base)` that exist on disk, lie under `src/` or `scripts/`, and are not `*.live.spec.ts` or `*.samples.spec.ts`, run under `ZONES`. `runZones` passes `--passWithNoTests`. It prints "skipped" when there are none. (Vitest exits 1 when none of the files it is given is a test file its config includes, which an e2e, live or samples spec alone would cause; a deleted spec file cannot be read at all.)
- **`scripts/gate.sh`:** the steps become `lint, behaviour, stories, type-check, test-unit, test-zones-changed, build, classes, test-samples`.
  - `behaviour` runs `node scripts/check-behaviour-change.mjs`.
  - `stories` runs `node scripts/check-stories.mjs`.
  - `test-zones-changed` runs `node scripts/test-zones.mjs --changed`.
  - Each new step gets a `key_count` line: the script's summary line.
  - `GATE_ONLY` accepts the new names.
- **`package.json`:** add `"stories:coverage": "node scripts/story-coverage.mjs"` and `"test:zones": "node scripts/test-zones.mjs"`.
- **`CLAUDE.md`:** the `npm run gate` and `scripts/merge-task.sh` lines of "Commands", the `check-stories.mjs` line (now in the gate), and "The local merge is the gate" and "Report what ran" of "Working rules" name the new steps and the repeatable `--trailer`.

The decision table: design §4.1, rows 1–18, plus rows 19–27. Each row is one test in `check-behaviour-change.spec.ts`, over a temporary git repository with `main` and a branch, specs written as text.

| # | Change between base and new | Counts? | Trailer needed |
|---|---|---|---|
| 1 | Lines only added inside a tagged test | no | — |
| 2 | An added line inside a tagged test starts with `return` | yes | its IDs |
| 3 | An expected value edited in a tagged test (`toBe(10)` → `toBe(12)`) | yes | its IDs |
| 4 | A tagged test deleted | yes | its IDs |
| 5 | One of two IDs dropped from a tagged title, body unchanged | yes (no counterpart keeps both IDs) | both IDs |
| 6 | A second ID added to a tagged title, body unchanged | no (a retitle keeping the old IDs) | — |
| 7 | Its first ID added to an untagged test | no (base side untagged) | — |
| 8 | A tagged test moved to another file unchanged | no | — |
| 9 | Its spec file renamed, tests unchanged | no | — |
| 10 | A lint-only reformat of a tagged test | no (same token stream) | — |
| 11 | `it(` became `it.skip(` | yes | its IDs |
| 12 | A line of a `beforeEach` in a describe holding tagged tests edited | yes, for each of them | their IDs |
| 13 | A tagged test changed, the trailer names other IDs | fails, listing the test | — |
| 14 | A tagged test changed, the trailer names the ID with no reason | fails | — |
| 15 | A tagged test changed, the branch's commit carries the trailer | passes; the merge commit gets the line | — |
| 16 | A tagged test changed, `merge-task.sh --trailer` carries it | passes | — |
| 17 | The trailer names an ID the catalogue lacks, alongside the right one | passes with a warning | — |
| 18 | A helper outside spec files changed | not seen (the known limit) | — |
| 19 | A line deleted inside a tagged test (an `expect` removed) | yes | its IDs |
| 20 | A tagged title reworded, all its IDs kept, body unchanged | no (a retitle) | — |
| 21 | Any change inside an untagged test | no | — |
| 22 | The `describe` around tagged tests renamed, bodies unchanged | no (a retitle: same file, same text, IDs kept) | — |
| 23 | A case removed from a tagged `it.each` table | yes (the table is part of the call) | its IDs |
| 24 | A tagged test changed on `main` by an earlier merge; the branch leaves it alone | no (base is HEAD during the merge, the merge base on a branch) | — |
| 25 | No change since the base | skipped | — |
| 26 | A changed spec file that does not parse | fails, naming the file | — |
| 27 | A top-level `beforeEach` (outside any describe) edited in a file with tagged tests | yes, for each tagged test of the file | their IDs |

Rows 15 and 16 run `scripts/merge-task.sh` in the temporary repository with `GATE_CMD="node <abs>/scripts/check-behaviour-change.mjs"`, and read the merge commit's message.

- [ ] **Step 1: Write the failing tests:**
  - rows 1–27 of the table;
  - `test-zones.spec.ts`: "--changed runs only the zone-sensitive changed files", "--changed with none prints skipped" and "--changed ignores e2e, live, samples and deleted spec files".
- [ ] **Step 2: Run** `npx vitest run scripts/__tests__/check-behaviour-change.spec.ts scripts/__tests__/test-zones.spec.ts`: FAIL.
- [ ] **Step 3: Implement** the check, `gitBase.mjs`, `--changed`, then the edits to `gate.sh`, `merge-task.sh`, `package.json` and `CLAUDE.md`.
- [ ] **Step 4: Run** the two specs: PASS. Then, in this worktree:
  - `GATE_ONLY=behaviour,stories,test-zones-changed bash scripts/gate.sh`: behaviour is skipped or passes, stories passes, and test-zones-changed runs or is skipped.
  - `bash scripts/hooks/test-hooks.sh` still passes.
- [ ] **Step 5: Commit** `feat(gate): the behaviour-change check, the stories and test-zones-changed steps, repeatable trailers`.

**Acceptance:**
- Every row has its test.
- The merge of this branch itself passes the gate's new steps.
- CLAUDE.md names the new steps in each place that lists the gate.

### Task J1: The journey helper and the accounts journeys

Design §3.5 (the helper and the accounts journeys). Slug `journeys`. Model: Sonnet; its reviewer Opus (the first task to use F1's and F2's merged output). Needs: T1 (its zone runs), F1, F2.

**Files:**
Create: `src/test-utils/journey.ts`, `src/test-utils/__tests__/journey.spec.ts`, `src/journeys/accounts.journey.spec.ts`

**Interfaces:**
- Consumes: `startAppWide` (F1); `held` and `dbInit` (`src/components/budgets/__tests__/dbInitMock.ts`); `stubBrowser`, `settle`, `button`, `choose`, `pageText` (`src/components/tags/__tests__/dom.ts`).
- Produces:
  ```ts
  // src/test-utils/journey.ts
  export interface Journey {
    goTo(path: string): Promise<void>
    click(name: string): Promise<void> // a Button by its label or aria-label
    fill(label: string, value: string): Promise<void>
    choose(label: string, option: string): Promise<void>
    see(text: string): void // throws with the page's text when absent
    notSee(text: string): void
    rowsUnder(dayHeader: string): string[]
    seed: {
      account(input: { name: string; currency: string; is_cash?: boolean }): Promise<Account>
      transaction(input: TransactionInput): Promise<Transaction>
      correction(input: BalanceCorrectionInput): Promise<BalanceCorrection>
    }
    unmount(): Promise<void> // also runs startAppWide's stop and closes both databases
  }
  export function startJourney(options?: { now?: string; path?: string }): Promise<Journey>
  // now: an ISO instant, by default 2026-11-14T11:00:00Z (12:00 Berlin)
  ```
- **The spec file's preamble.** Each journey spec starts with `vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)`. A `vi.mock` must sit in the spec, so the helper's header documents it.
- **What `startJourney` sets up:**
  - the app's database, migrated in memory, and the staging database (`STAGING_MIGRATIONS`), both in `held`;
  - fake timers at `now`;
  - `stubBrowser()`;
  - `fetch` stubbed to fail, so no rate is fetched unless a test seeds applied rates;
  - Pinia;
  - PrimeVue (Aura);
  - the real `routes` on a memory history;
  - the hydration `main.ts` does: layout, money settings, currency formats;
  - `startAppWide()`;
  - `App.vue` mounted, attached to `document.body`.
- **If the whole shell does not mount in jsdom,** the helper mounts each routed view inside the real router and the shell's navigation instead, and the report says so (design §3.5).

- [ ] **Step 1: Write the failing tests.**
  - `journey.spec.ts`:
    - "a journey opens a page by its address and sees its title";
    - "click, fill and choose drive a dialog";
    - "a second journey starts clean": an account seeded in the first is absent; one Escape on a closed Select closes its dialog once. (The broadcast channel is F11's, a wave-2 sibling, so J2 checks it.)
  - `accounts.journey.spec.ts`, each titled with its IDs:
    - ACCT-04.2 (the account dialog refuses USD for Wallet with one correction);
    - ACCT-07.1 and ACCT-07.3 (correct a balance from the statement);
    - ACCT-01.9 (the Accounts page when the load fails);
    - ACCT-07.9 (the correction dialog and Back);
    - ACCT-11.5 (no list of deleted accounts).
    Read each rule's example in `accounts.md` and use its values.
- [ ] **Step 2: Run** `npx vitest run src/test-utils/__tests__/journey.spec.ts src/journeys`: FAIL.
- [ ] **Step 3: Implement** the helper.
- [ ] **Step 4: Run** the same twice: PASS. Then `node scripts/test-zones.mjs --files src/test-utils/__tests__/journey.spec.ts src/journeys/accounts.journey.spec.ts`: every zone passes. Also run `npm run test:unit -- --run` once: the journeys do not slow the suite by more than about 20 s (report the number).
- [ ] **Step 5: Commit** `test(journeys): pages over a real database; the accounts journeys`.

**Acceptance:**
- The helper drives pages by visible text only.
- Every journey names its rules.
- Two journeys in one file share nothing.
- The report says whether the whole shell mounted or the fallback was needed.

### Task F11: Rows a sync brings in appear on an open Transactions page: TXLIST-17.4

Design §2.3 (TXLIST-17.4). Slug `sync-refresh`. Model: Sonnet. Needs: F1, F4, F5 (F4 writes `TransactionsView.spec.ts` and `transactions-list.md` in wave 1).

**Files:**
Create: `src/syncRefresh.ts`, `src/__tests__/syncRefresh.spec.ts`
Modify: `src/startupWork.ts`, `src/stores/transactions.ts`, `src/views/SettingsView.vue`, `src/views/useSyncSettings.ts`, `src/__tests__/startupWork.spec.ts`, `src/views/__tests__/TransactionsView.spec.ts`, `src/views/__tests__/useSyncSettings.spec.ts`, `docs/stories/transactions-list.md`

**Interfaces:**
- Consumes: `startAppWide` (F1); Settings' `afterSync` and `SyncDeps.onMerged` as F5 left them.
- Produces:
  ```ts
  // src/syncRefresh.ts
  export function readAgainAfterSync(): Promise<void>
  // bumps the transactions revision, then reads again the accounts, the tags, the currency
  // formats and (loadIfAny) the budgets; the budgets store imported lazily, as main.ts does,
  // so it stays out of the first bundle
  export function announceMerge(): void // posts { merged: true } on BroadcastChannel('moneytracker-sync')
  export function listenForMerges(onMerge?: () => Promise<void>): () => void
  // default readAgainAfterSync; does nothing without BroadcastChannel
  // src/stores/transactions.ts
  markChanged(): void // bumps `revision`
  ```
- `startAppWide()` also calls `listenForMerges()`, and its stop closes the channel.
- Settings' `afterSync` calls `readAgainAfterSync()`. The tab posts `announceMerge()` exactly when a merge committed into its database (`onMerged`), never after an upload alone.

- [ ] **Step 1: Write the failing tests.**
  - `syncRefresh.spec.ts`:
    - "TXLIST-17.4 readAgainAfterSync bumps the revision and reads the stores again";
    - "TXLIST-17.4 a merge announced in one tab reads again in another", with two `BroadcastChannel` instances in Node;
    - "the message carries no data";
    - "listenForMerges does nothing without BroadcastChannel";
    - "its stop closes the channel".
  - `TransactionsView.spec.ts`: "TXLIST-17.4 an open Transactions page shows a row a sync merged in". Write a row through the repository, call `readAgainAfterSync()`, and the row shows.
  - `startupWork.spec.ts`: "startAppWide listens for merges; its stop closes the channel".
  - `useSyncSettings.spec.ts`:
    - "TXLIST-17.4 a merge is announced to other tabs";
    - "an upload alone is not".
- [ ] **Step 2: Run** the four spec files: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Update** TXLIST-17.4 in `transactions-list.md`. Run the specs, `npm run build` (the first bundle holds no budgets store: compare `dist/assets/index-*.js` for the string `useBudgetsStore` against `main`), and `node scripts/check-stories.mjs`.
- [ ] **Step 5: Commit** `fix(sync): rows a sync merged in appear on an open Transactions page, in every tab`.

**Acceptance:**
- A merge in one tab refreshes every open tab.
- An upload alone refreshes none.
- The broadcast carries no data.
- The first bundle does not grow by the budgets store.

### Task P2: The Playwright journeys of the fixes: APP-02.2, SYNC-03.2

Design §3.6 (the unknown address and the two-tab sync). Slug `e2e-journeys`. Model: Sonnet. Needs: P1, F1, F5.

**Files:**
Create: `e2e/notFound.spec.ts`, `e2e/syncTabs.spec.ts`
Modify: `e2e/helpers.ts`

**Interfaces:**
- Consumes: `test`, `addAccount`, `openPage` (P1).
- Produces, in `e2e/helpers.ts`: `useStubGitHub(context)`. It sets up the GitHub provider in Settings with invented credentials, and routes `api.github.com` to answers an empty repository gives.

- [ ] **Step 1: Write the journeys.**
  - `notFound.spec.ts`: "APP-02.2 an unknown address shows Page not found and leads to Transactions", at both widths.
  - `syncTabs.spec.ts`, with two pages in one context:
    - "SYNC-03.2 a second tab does not sync while the first holds the lock". Tab A holds `moneytracker-sync` through `page.evaluate(() => navigator.locks.request('moneytracker-sync', () => new Promise(() => {})))`. Tab B presses Sync now and shows "Another tab is syncing. Try again when it finishes."
    - "SYNC-03.2 closing the tab that held the lock lets the other sync" (row 4 of F5's table).
- [ ] **Step 2: Run** `npx playwright test e2e/notFound.spec.ts e2e/syncTabs.spec.ts` twice: PASS both times. Then `npm run test:e2e`: PASS.
- [ ] **Step 3: Commit** `test(e2e): the unknown address and one sync across two tabs`.

**Acceptance:**
- Both journeys pass twice in a row.
- No request reaches the real GitHub.
- The suite stays out of the gate.

### Task G1: Tag the ACCT and TZ tests, outside the import

Design §3.1 (existing tests get IDs, ACCT and TZ first). Slug `tags-acct-tz`. Model: Sonnet. Needs: T1, T2, F1–F7.

**Files:**
Create: `scripts/stories/tag-tests.mjs`, `scripts/__tests__/tag-tests.spec.ts`
Modify (titles only): `src/aggregation/__tests__/amounts.spec.ts`, `src/budgets/__tests__/engine.spec.ts`, `src/budgets/__tests__/periods.spec.ts`, `src/components/accounts/__tests__/AccountEditDialog.spec.ts`, `src/components/accounts/__tests__/BalanceDisplay.spec.ts`, `src/components/accounts/__tests__/GroupingEditDialog.spec.ts`, `src/components/accounts/__tests__/accountForm.spec.ts`, `src/components/accounts/__tests__/accountTags.spec.ts`, `src/components/accounts/__tests__/byCurrency.spec.ts`, `src/components/accounts/__tests__/groupTint.spec.ts`, `src/components/budgets/__tests__/CountInDialog.spec.ts`, `src/components/budgets/__tests__/budgetPage.spec.ts`, `src/components/transactions/__tests__/TransactionDay.spec.ts`, `src/components/transactions/__tests__/TransactionRow.spec.ts`, `src/components/transactions/dialog/__tests__/TransactionDialog.spec.ts`, `src/components/transactions/dialog/__tests__/WhenField.spec.ts`, `src/composables/__tests__/useToday.spec.ts`, `src/db/__tests__/LocalMoment.spec.ts`, `src/db/__tests__/balanceCorrectionsSchema.spec.ts`, `src/db/__tests__/balances.spec.ts`, `src/db/__tests__/columnMappers.spec.ts`, `src/db/__tests__/uuid.spec.ts`, `src/db/repositories/__tests__/AccountGroupingsRepository.spec.ts`, `src/db/repositories/__tests__/AccountsRepository.spec.ts`, `src/db/repositories/__tests__/BalanceCorrectionsRepository.spec.ts`, `src/db/repositories/__tests__/TagDetailsRepository.spec.ts`, `src/db/repositories/__tests__/TransactionsRepository.corrections.spec.ts`, `src/db/repositories/__tests__/TransactionsRepository.list.spec.ts`, `src/db/repositories/__tests__/TransactionsRepository.spec.ts`, `src/format/__tests__/date.spec.ts`, `src/money/__tests__/totals.spec.ts`, `src/stores/__tests__/accounts.spec.ts`, `src/stores/__tests__/budgets.spec.ts`, `src/stores/__tests__/tags.spec.ts`, `src/sync/__tests__/cornerCases/archive.spec.ts`, `src/sync/__tests__/corrections.spec.ts`, `src/sync/__tests__/hashDatabase.spec.ts`, `src/sync/__tests__/mergeDatabases.spec.ts`, `src/sync/__tests__/mergeTable.spec.ts`, `src/sync/__tests__/resolveConflict.spec.ts`, `src/tags/__tests__/journeys.spec.ts`, `src/transactions/__tests__/correctionForm.spec.ts`, `src/transactions/__tests__/correctionRows.spec.ts`, `src/transactions/__tests__/dayTotals.spec.ts`, `src/transactions/__tests__/draft.spec.ts`, `src/transactions/__tests__/listOrder.spec.ts`, `src/transactions/__tests__/rowModel.spec.ts`, `src/transactions/__tests__/runningBalance.spec.ts`, `src/views/__tests__/AccountsView.spec.ts`, `src/views/__tests__/BudgetView.spec.ts`, `src/views/__tests__/TransactionsView.corrections.spec.ts`, `src/views/__tests__/usePointerDrag.spec.ts`

These are the spec files that `docs/stories/coverage/accounts.md` and `time-zones.md` cite, minus the import's and minus `TransactionsView.spec.ts` (F11 writes it in this wave). G2 does those.

**Interfaces:**
- Consumes: `readSpec`, `idsAtStart`, `readCatalogue` (T2).
- Produces: `node scripts/stories/tag-tests.mjs --areas ACCT,TZ [--include <path prefix>]… [--exclude <path prefix>]… [--dry-run]`.
  - It reads each area's coverage file (prefix to file through the areas table) and its Tests column's `<path> › "<title>"` citations.
  - It tags the citations of rows whose status is `tested`, `partly` or `defect fixed`, and of `app: …` rows whose rule now has no marker in the catalogue.
  - It skips rows `differs` and `defect confirmed`, rules marked `[gap]`, `[conflict]`, `[known defect]` or `[retired …]`, and IDs the title already has.
  - It inserts the IDs right after the title literal's opening quote, in catalogue order, after any IDs already there, and touches nothing else (it writes only within `titleStart`–`titleEnd`).
  - It prints: tests tagged and files; citations not found; citations matching several tests; rows skipped by status. A second run tags 0.

- [ ] **Step 1: Write the failing tests** in `tag-tests.spec.ts`, over a made-up stories folder, coverage file and spec:
  - "tags a cited test with its rule";
  - "adds a second rule after an ID already there";
  - "skips differs rows and marked rules";
  - "keeps single quotes, double quotes and template literals valid";
  - "reports a citation not found and one matching two tests, and tags neither";
  - "changes nothing outside the title literals";
  - "a second run tags nothing".
- [ ] **Step 2: Run** `npx vitest run scripts/__tests__/tag-tests.spec.ts`: FAIL.
- [ ] **Step 3: Implement** the tool.
- [ ] **Step 4: Run it.** `node scripts/stories/tag-tests.mjs --areas ACCT,TZ --exclude src/import --exclude src/components/import --exclude src/stores/__tests__/importReview --exclude src/sync/__tests__/import.spec.ts --exclude src/views/__tests__/TransactionsView.spec.ts`.
  - Resolve each citation not found or matching several tests by reading the spec. Tag it by hand, title only, when exactly one test is the cited one; otherwise list it in the report.
  - Never edit a test body.
- [ ] **Step 5: Run** the 52 spec files with `npx vitest run`: the same number of tests pass as before the run (record both numbers). Then:
  - `node scripts/story-coverage.mjs --area ACCT` and `--area TZ`: report the named and unnamed counts;
  - `node scripts/stories/tag-tests.mjs … --dry-run` with the same options: 0 to tag.
- [ ] **Step 6: Commit** `test(stories): tag the ACCT and TZ tests with their rule IDs`. Titles only, so no trailer is needed (T3 rows 6, 7, 20).

**Acceptance:**
- Every changed line lies within a title literal.
- The test count is unchanged.
- The report lists each citation left untagged, with its reason.

## Wave 3

### Task J2: The cross-zone journeys: TZ coverage's untested cases

Design §3.5 (the time-zone journeys). Slug `tz-journeys`. Model: Sonnet. Needs: J1, F11.

**Files:**
Create: `src/journeys/timeZones.journey.spec.ts`, `src/journeys/fixtures/journey-statement.csv` (invented)
Modify: `src/test-utils/journey.ts` (more `seed` helpers, if needed: a journey tag, a budget, a named period), `src/test-utils/__tests__/journey.spec.ts`, `src/test-utils/zones.ts`, `src/test-utils/__tests__/zones.spec.ts`

**Interfaces:**
- Consumes: `startJourney`, `Journey` (J1); `listenForMerges` inside `startAppWide()` (F11).
- Produces, in `src/test-utils/zones.ts`: `aheadZone(at: Date): string | null`, the first of a literal list (e.g. Pacific/Kiritimati, Pacific/Tongatapu, Asia/Tokyo, Asia/Tbilisi) whose date at `at` is later than the run zone's date, or null.
- "A row from a zone ahead" is ahead of the device's zone, which is the run's `TZ`. Under `MT_TEST_TZ=Asia/Tbilisi` a Tbilisi row is not ahead, and under Pacific/Kiritimati (UTC+14) no zone is. So the TZ-04.6 journey takes its row's zone from `aheadZone(now)`, picks `now` an hour before the run zone's midnight, and is `it.skipIf(aheadZone(now) === null)` with a comment (a run at UTC+14). Check TZ-04.5's journey the same way.
- Rows of another zone are seeded through the repositories, with an explicit `localMoment(…, 'Asia/Tbilisi')`, as an import or another device writes them (the zone picker is parked).
- Each journey pins today's kept behaviour.

- [ ] **Step 1: Write the journeys**, each titled with its IDs, with the examples of `time-zones.md` where they fit:
  - TZ-05.5: the list's order and running balance when moments cross midnight across zones;
  - TZ-07.2: two rows of different zones near a budget period's edge, on the Budget page;
  - TZ-04.5 and TZ-04.6: the Accounts page's "Up to today" with a row from a zone ahead;
  - TZ-09.3: a Tbilisi row in a journey period;
  - TZ-12.5: the invented CSV dropped on the Import page, whose line falls on a journey's last day.
  - `journey.spec.ts`: "a second journey leaves no BroadcastChannel open" (F11's listener closed by `unmount`).
  - `zones.spec.ts`: "aheadZone gives a zone whose date is later than the run zone's, or null at UTC+14".
- [ ] **Step 2: Run** `npx vitest run src/journeys/timeZones.journey.spec.ts src/test-utils/__tests__/journey.spec.ts src/test-utils/__tests__/zones.spec.ts`.
  - A journey that fails shows a difference from its rule. Do not change the app: report it with the rule, the path and what the page shows, and mark the test `it.fails` with a comment naming the report.
  - The rest PASS.
  - Then `node scripts/test-zones.mjs --files src/journeys/timeZones.journey.spec.ts src/test-utils/__tests__/journey.spec.ts src/test-utils/__tests__/zones.spec.ts`: every zone passes, since these journeys name their zones and take a zone ahead from `aheadZone`; a TZ-04.5 or TZ-04.6 journey skipped under Pacific/Kiritimati counts as passing, and the report says so.
- [ ] **Step 3: Commit** `test(journeys): the cross-zone cases TZ coverage listed as untested`.

**Acceptance:**
- Each case of design §3.5's time-zone list has a journey titled with its IDs.
- Each difference found is reported, with the app unchanged.
- The CSV is invented.

**Routed from earlier tasks:**
- TZ-05.5's rule is "a transfer … both accounts' statements show it on the same day at the same time" (the ATM-withdrawal example). The journey uses that example: a Tbilisi transfer from Revolut EUR to Cash GEL, listed under one day and time in both accounts. It is not "the list's order and running balance when moments cross midnight", which comes from the coverage file's partly note (from scan M14).
- `src/components/budgets/__tests__/dbInitMock.ts` still lacks `getSyncBackend` and `applyProviderConfig`, which `SettingsView.vue` imports: a journey that opens Settings adds both getters, and the file goes into Modify (from the J1 report).

### Task G2: Tag the ACCT and TZ tests of the import, and the rest

Design §3.1. Slug `tags-import`. Model: Sonnet. Needs: G1, F8, F9, F10, F11.

**Files:**
Modify (titles only): `src/components/import/__tests__/ImportFileList.spec.ts`, `src/components/import/__tests__/RowPicker.spec.ts`, `src/components/import/__tests__/WaitPanel.spec.ts`, `src/import/__tests__/bridges.spec.ts`, `src/import/__tests__/commitPlan.spec.ts`, `src/import/__tests__/dateOnly.spec.ts`, `src/import/__tests__/keys.spec.ts`, `src/import/__tests__/match.spec.ts`, `src/import/__tests__/pairs.spec.ts`, `src/import/__tests__/review.spec.ts`, `src/import/__tests__/revolutPlan.spec.ts`, `src/import/__tests__/zones.spec.ts`, `src/stores/__tests__/importReview.spec.ts`, `src/stores/__tests__/importReviewDateOnly.spec.ts`, `src/sync/__tests__/import.spec.ts`, `src/views/__tests__/TransactionsView.spec.ts`

- [ ] **Step 1: Run** `node scripts/stories/tag-tests.mjs --areas ACCT,TZ --include <each file above>`. Resolve the citations not found or ambiguous as G1 did, titles only.
- [ ] **Step 2: Run** the 16 spec files: the same number of tests pass as before. Then `node scripts/stories/tag-tests.mjs --areas ACCT,TZ --dry-run` over the whole repository: 0 to tag. Then `node scripts/story-coverage.mjs --area ACCT` and `--area TZ`.
- [ ] **Step 3: Commit** `test(stories): tag the import's ACCT and TZ tests`. No trailer is needed.

**Acceptance:**
- Every ACCT and TZ citation of the coverage files is tagged, or is listed with its reason.
- Titles only.
- The test count is unchanged.

### Task R1: The seam review of the test infrastructure

Slug none: read-only, from the main checkout. Model: Opus. Needs: every wave-2 task.

**Files:** none (a report to the manager; findings with evidence).

- [ ] **Step 1: Review** T1, T2, T3, J1, P1, P2 and F11's wiring as merged, against design §3 and §4.1. Probe each, rather than reading only:
  - On a throwaway branch from `main` in a fresh worktree, change an expectation in a tagged test. `npm run gate` fails at `behaviour`, naming it. Add a `Behaviour-change:` commit line and it passes. Then delete the worktree.
  - Compare `npm run stories:coverage -- --area ACCT` with a hand count of ten ACCT rules.
  - Run `npx vitest run src/journeys --sequence.shuffle` twice.
  - Check that `test-zones-changed` picks exactly the zone-sensitive files a branch changed.
  - Run `TZ=UTC npx vitest run src/test-utils/__tests__/zonePin.spec.ts`: it still reports Berlin.
  - Check that a merge commit made by `merge-task.sh` carries the branch's `Behaviour-change:` lines.
- [ ] **Step 2: Report** findings in the shape CLAUDE.md asks for: file:line, a concrete trigger and the path to it. Each finding that needs code becomes a wave-4 task, R1a, R1b and so on, which the manager adds.

**Acceptance:** each probe of Step 1 has been run and its result reported, "run" or "not run". No finding is a "could theoretically".

**Routed from earlier tasks:**
- The first probe as written stops at `test-unit`, because a changed expectation makes the tagged test fail. Run `GATE_ONLY=lint,behaviour bash scripts/gate.sh` for both halves, or delete an `expect` line (the behaviour table's row 19), which keeps the test green (from scan M9).
- T2's `readSpec` reads Playwright's `test.describe` as a test and does not see `test.beforeEach`; no e2e spec used either when T3 was written (P2 may have). Check that the coverage report and the behaviour check count e2e specs right (from the T3 report).

### Task D1: The records

Design §3.8, §3.1 (the working rule). Slug `records`. Model: Sonnet. Needs: every wave-2 task.

**Files:**
Modify: `CLAUDE.md`, `docs/stories/README.md`, `docs/stories/coverage/README.md`, `docs/plans/2026-12-09-testing-design.md`

- [ ] **Step 1: Update CLAUDE.md** with what was checked in the merged code.
  - **Commands:**
    - `npm run stories:coverage`;
    - `npm run test:zones` (with `--all`);
    - the journey helper `src/test-utils/journey.ts` and `src/journeys/`;
    - `src/test-utils/zones.ts`;
    - `npm run test:e2e` as rewritten: port 4317, `vite preview` of a build, phone and PC projects, baselines in `e2e/__screenshots__/`, not in the gate.
  - **Working rules:**
    - test titles start with the rule IDs they check;
    - the unit suite is pinned to Europe/Berlin (`MT_TEST_TZ` overrides it), and a test names the zone it depends on.
  - **Workflow:** the code list gains `src/syncRefresh.ts` and `startAppWide()` in `src/startupWork.ts`.
  - The replacement lines other tasks reported, checked against the code.
  - Grep for the distinctive words of each changed fact (CLAUDE.md "Update every copy").
- [ ] **Step 2: Update the docs.**
  - `docs/stories/README.md` "Keep it current": a test that checks a rule names its ID.
  - `docs/stories/coverage/README.md`:
    - the live matrix is now `npm run stories:coverage`;
    - the dated area files stay as snapshots and fix tasks do not edit them, because they carry what titles cannot: the code citations, the partly notes, the findings, the tested behaviour with no rule, and the areas whose tests are not tagged yet.
  - `2026-12-09-testing-design.md` §5: phases 3 and 4 built, phase 5 started.
- [ ] **Step 3: Run** `node scripts/check-stories.mjs` and `npm run lint`.
- [ ] **Step 4: Commit** `docs: the stories build's commands, rules and records`.

**Acceptance:**
- Every command and file named in CLAUDE.md exists in the merged code.
- No dated coverage file is edited.

**Routed from earlier tasks:**
- The design lags the plan's calls. Align §2.1's test file (`TagEditDialog.spec.ts`; plan call 6: `PeriodEditDialog.spec.ts`), §3.6's `npm run build` (call 23: `build-only`), §3.7's fallback "the npm scripts set TZ" (call 20: `test.env.TZ`), §2.5's engine/store split (call 7) and §6's three waves (call 13). Add `docs/plans/2026-12-10-stories-build-design.md` to Modify (from scan M12).
- T3's fix round changes what design §3.2, §3.4 and §4.1 say about the behaviour check (describe headers counted; added lines exempt only inside the callback; skipped describes on main not charged; `it.each` added rows exempt). The replacement texts are under "Docs facts" in `reports/T3-impl.md`, fix round 1.
- CLAUDE.md "Commands" gains: `node scripts/story-coverage.mjs [--root <dir>]` (the coverage report, T2); `npm run test:zones` and `npm run stories:coverage` (T3's npm scripts); the `npm run test:e2e` line (it builds and serves `vite preview` on port 4317 and needs Google Chrome, `channel: 'chrome'`, since Chromium 1208 failed to install; P1); the journey helper `startJourney` in `src/test-utils/journey.ts` (pages over a real database, the whole App shell in jsdom with `stubs: { transition: false }` and an IntersectionObserver stub) and the journey specs in `src/journeys/*.journey.spec.ts` (J1).
- MATCH-14.5's and MATCH-14.11's Source lines in `docs/stories/import-matching.md` cite `src/import/memory.ts:442` and `:410`; after the import seam fix they are `:443` and `:411` (recheck on main). MATCH-15.2's Source line cites `src/import/memory.ts:343-348`; point it at the acceptor-reference path (357-359 at F10's head 4844b2b; recheck on main).
- Merge 7ba8b41 (the Transactions seam fix) changed a RATES-08.4-tagged test's expectation (`useDayRates`, partial batch) with no `Behaviour-change:` line (only TXLIST-11.7 was recorded); the records note it once (from T3 review r1's replay of 15 merges).

## Wave 4

### Task V1: The final pass

Design §6 (the final pass). Slug none: from the main checkout once every other task, the R1 fixes included, is merged. Model: Sonnet.

**Files:** none (a report to the manager).

- [ ] **Step 1: Run** on `main`:
  - `npm run test:zones -- --all`: every zone passes;
  - `npm run stories:coverage -- --json` into the ledger folder, and paste the ACCT and TZ summaries in the report;
  - `npm run test:e2e`: both projects pass and no screenshot differs;
  - `npm run gate`: every step passes, the new ones named in its summary.
- [ ] **Step 2: Report** each command's exit code and key count. Give the paths of the Playwright baselines for Pavel's look. Each failure becomes a task, V1a, V1b and so on, which the manager adds; V1 runs again once they merge.

**Acceptance:** all four commands exit 0 on `main`, each reported with its own exit code and count.

**Routed from earlier tasks:**
- The import's "N lines could not be put back into the review, since their files were removed" note never shows when Undo is pressed on the result screen (two files imported, one removed): the page's phase watcher dismisses it once the restored lines return (seam-import fix review, probe P2). A small fix with a test, or a ledger ruling.

---

## Calls made while planning

These stand unless the manager or Pavel objects. None changes what the app counts, stores or refuses beyond the design, except call 26, which settles what the design left open about inheriting sub-categories (a candidate medium call for Pavel's calls page).

1. **TXLIST-17.4 is its own wave-2 task (F11),** not part of the Sync group (design §6). It extends `startAppWide()` (F1) and Settings' `afterSync` (F5), so it runs after both. That clears the wave-1 overlaps on `src/startupWork.ts`, `SettingsView.vue` and `transactions-list.md`.
2. **Playwright is split.** P1 (wave 1) holds the config, helpers, the first visit, ACCT-07.1 and the baselines. P2 (wave 2) holds the APP-02.2 and SYNC-03.2 journeys, which need F1 and F5. The sketch put Playwright in wave 1 and the design in wave 2; this starts it early.
3. **One owner for `package.json` and `scripts/gate.sh`: T3, in wave 2.** It adds `stories:coverage`, `test:zones` and the three gate steps. T1 and T2 ship scripts run with `node`.
4. **The base logic lives in T3** (`scripts/lib/gitBase.mjs`), which also adds `test-zones.mjs --changed`.
5. **The journey helper stays in wave 2** (design §6, not the sketch's wave 1). It calls F1's `startAppWide()`, and its first journey is F2's fix.
6. **APP-08.5's real-dialog case goes in `PeriodEditDialog.spec.ts`,** not `TagEditDialog.spec.ts` (design §2.1). F6 writes the latter in the same wave for GAUGE-02.7.
7. **The budget fixes are split by story file:** F6 holds every GAUGE fix (engine and GAUGE-02.7) and F7 the PILE fixes (design §6 split engine from store). The three GAUGE lines in "Gaps and conflicts" are adjacent.
8. **The import fixes are split in three by file:** F8 (STAGE), F9 (STMT, which owns `docs/import-map.md`) and F10 (MATCH). The transactions fixes are split in two: F3 (TXN-13.8, with its own table) and F4.
9. **§1d's Source lines go to the wave-1 task that owns each story file:**
   - F1: TZ-12.2, TZ-04.6 and TZ-11.9;
   - F5: SYNC-03.7;
   - F10: MATCH-15.2 and MATCH-07.9.
   So no story file has two writers in a wave, and the import file's lines land with their owner.
10. **Tagging covers ACCT and TZ only** (design §3.1, call 11; the sketch said every folder).
    - It runs through a small reusable tool, `scripts/stories/tag-tests.mjs`.
    - It tags citations of rows `tested`, `partly` and `defect fixed`, and `app:` rows whose rule is now unmarked. A `partly` test does check part of its rule; the snapshot keeps what it misses.
    - It skips `differs` and `defect confirmed` rows, whose cited tests pin what the rule calls wrong.
    - Citations not found or matching several tests are resolved by hand or listed.
11. **The tagging runs in two tasks with disjoint files.** G1 (wave 2) does all but the import's files and `TransactionsView.spec.ts`. G2 (wave 3) does those, after the import fixes and F11.
12. **The coverage snapshots are not replaced** (design §3.8). Their README points to `npm run stories:coverage` as the live matrix. Fix tasks do not edit the coverage rows (design §2 and call 15), though the brief asked for "its coverage row".
13. **A fourth wave holds the final pass** (V1) and R1's fixes.
14. **The behaviour check's details:**
    - the counterpart order of T3;
    - "same text" means the call with its title blanked;
    - top-level hooks count as a root `describe`'s;
    - it reads only spec files changed since the base;
    - rows 19–27 are added to design §4.1.
15. **`startAppWide()` returns a stop function,** which the journeys need to run cleanly one after another.
16. **`src/syncRefresh.ts` imports the budgets store lazily,** as `main.ts` does, since `startupWork.ts` is in the first bundle.
17. **Wording:**
    - the not-found page: "Page not found", "There is no page at this address.", "Go to Transactions";
    - PILE-07.4's note;
    - SYNC-02.4's note and help text.
18. **PILE-07.4, editing a move:** its own saved amount counts as available when the giving budget and period stay the same. Otherwise every edit of a move would warn.
19. **A fixed rule's Source** keeps its records and adds the design section and `app (<merge date>)`.
20. **The zone pin's fallback is `test.env.TZ`** in the configs, not the npm scripts, so `package.json` keeps one owner.
21. **No property test task:** the build adds no module of money rules, and its fixes are point fixes with their own tables. **No dev-only UI harness:** the journey helper and Playwright drive the pages, and each fix's screen is reached by a component or page test.
22. **GAUGE-02.7's edit** is `{ kind: 'income'; id; is_income: boolean | null }`; it is a confirm-list warning with no copy (call 26).
23. **Playwright's server runs `npm run build-only`, not `npm run build`** (design §3.6). `build` also runs the type-check, which needs `--force` in a worktree and adds about a minute. The postbuild precache check stays the gate's job.
24. **A J2 journey that shows a difference from its rule is marked `it.fails`** with a comment naming the report, and the app is left unchanged. J2 pins today's behaviour (design §3.5). A difference becomes a fix decided by the manager or Pavel, not a side change in a test task.
25. **A `test-zones.mjs --all` run after wave 1's merges, and four-zone runs inside each later task.** The wave-1 fixes start beside T1, so their new tests would otherwise meet the other zones only at V1.
26. **GAUGE-02.7 is a warning, not a Keep-history copy** (ruled 2026-12-10, "Ruling: I11 revised" in `progress.md`, replacing Claude's call at the pre-flight, finding I11).
    - Changing a category's income flag lists the budgets whose closed periods would change and asks to confirm. No copy is made: a copy under the same parent would break `assertNamesFree` (`TagsRepository.ts:284-304`), and F6 never touches `TagsRepository.ts`. This follows Pavel's note on BUDGET-05.9, "Better to notify the user – but sometimes it is unavoidable".
    - A save that changes both parent and flag keeps the move's existing keep-history handling and shows the flag's affected budgets in the same confirmation list.
    - A wrong guess means no way to keep the old counts for a flag change; the user can undo by switching the flag back.

## Calls made while building

(Tasks add theirs here through the manager.)
