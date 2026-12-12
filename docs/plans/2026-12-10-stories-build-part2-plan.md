# The stories build, part 2: Pavel's improvements, the home time zone, the zone picker and the open fixes — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build what Pavel's answers of 2026-12-10 asked for and the first part of the build parked:
- the improvements BUDGET-05.9, TAGS-11.9, MATCH-10.8, MATCH-12.14, the restores of ACCT-11.6 and TAGS-07.7, PERIOD-13.5 option A and PILE-08.9;
- the home time zone, synced across devices, which replaces the hard-coded Europe/Berlin;
- the zone picker;
- the deferred minors and small open tasks the first part left in TASKS.md, and the phone nitpick from the Playwright baselines.

Each change is built test first, with its rule ID in the test's title, and updates its rule in `docs/stories/`.

Pre-flight, 2026-12-10: the plan was edited for the pre-flight scan's blocking and important findings (`.superpowers/sdd/2026-12-10-stories-build/preflight-scan-part2.md`) and for Pavel's two lines on the home zone that afternoon ("Make it unclearable?"; "Fall back to UTC+0 by default, I think. Or to the timezone of the first device that initialized the github repo, actually."). The rulings are in `progress-part2.md`, "Pre-flight".

**Architecture:**
- **Wave 5** builds everything that needs nothing else: the synced settings table (S1), four Opus improvements (A1–A4) and four groups of minors (N1–N4). No two of them write the same file.
- **Wave 6** opens with a seam review of wave 5 (R2). Then come the tasks that wait for a wave-5 file or output:
  - TAGS-11.9 (A5) and the Accounts row (N6), once the restores have written `tags.md` and `accounts.md`;
  - PILE-08.9 (A6), once BUDGET-05.9 has written the budgets store;
  - the dialog minors (N5), once BUDGET-05.9 has written `TagEditDialog.spec.ts` if it had to;
  - the home zone in the import (Z1), once S1, MATCH-12.14 and the import, sync and journey minors have merged.
- **Wave 7** holds the zone picker with the Settings control (Z2).
- **Wave 8** fixes the flaky timings (N7), once Z2 has changed `TransactionDialog.spec.ts`. Then it runs the final pass (V2), SDD's final review and its fixes, and the closing records (D2).

**Tech Stack:** Vue 3, PrimeVue 4.5.4, Pinia, wa-sqlite, Vitest + Vue Test Utils over jsdom, the journey helper (`src/test-utils/journey.ts`), `@playwright/test` on `channel: 'chrome'`, Node scripts in `scripts/`.

**Spec:**
- [2026-12-10-stories-build-design.md](2026-12-10-stories-build-design.md) §8 is binding in these parts:
  - §8.1, with the dated note on its storage: the home zone is synced;
  - §8.2;
  - from §8.3, only the restores; the sync history page stays parked;
  - §8.4, whose decision tables this plan extends with rows of its own (each extension is a call below).
  - The design's §1–§7 are the first part's.
- Pavel's answers: [2026-12-10-stories-build-decisions.md](2026-12-10-stories-build-decisions.md), including its dated notes of the afternoon (the scope, PILE-08.9's yes, the zone scope, the synced home zone).
- The first part: [2026-12-10-stories-build-plan.md](2026-12-10-stories-build-plan.md). Its "How this plan runs" and "Global Constraints" apply here, except where the sections below differ. Its "Calls made while building" stand.

**Not in this plan:**
- the sync history page with its unread dot, which absorbs SYNC-10.3, SYNC-10.4 and SYNC-06.8 (design §8.3; still parked);
- SYNC-12.6 (postponed until Supabase or S3 is used).

## How this plan runs

- **Layers:** as in the first part. A manager runs the waves with the `feature-build-playbook` process: one implementer, one test-writer and one reviewer per task, and a seam review (Opus) after a wave that merges two or more tasks into one module.
- **The ledger is a new file:** `.superpowers/sdd/2026-12-10-stories-build/progress-part2.md` in the main checkout, beside the first part's.
  - The rules files are part 2's own copies there: `implementer-rules-part2.md` and `reviewer-rules-part2.md` (this plan's constraints, owners and ledger). `answers.md` is reused.
  - Briefs: `scripts/sdd/task-brief.sh -l .superpowers/sdd/2026-12-10-stories-build/progress-part2.md docs/plans/2026-12-10-stories-build-part2-plan.md <task id>`. A new ledger keeps the first part's ROUTE lines out of this part's briefs.
  - Review packages: `scripts/sdd/review-package.sh docs/plans/2026-12-10-stories-build-part2-plan.md main stories-<slug>`.
  - Briefs and review packages land in the scripts' default folder, `.superpowers/sdd/2026-12-10-stories-build-part2-plan/`. The ledger, the rules files and `answers.md` stay in `.superpowers/sdd/2026-12-10-stories-build/`.
  - Each dispatch also points the implementer at this plan's "How this plan runs" and "Global Constraints", and at the first part's.
- **Task ids** do not collide with the first part's ids or with the reviewers' severity labels (`C1`, `I1`, `M1` in the ledger's Verdict lines):
  - `S1` is the synced settings table;
  - `A1`–`A6` are the improvements from Pavel's answers;
  - `Z1` and `Z2` are the home zone and the picker;
  - `N1`–`N7` are the minors and small open tasks;
  - `R2` is the seam review, `V2` the final pass and `D2` the closing records.
- **Worktrees:** `.claude/worktrees/stories-<slug>` on branch `stories-<slug>`, where every slug starts with `p2-` (e.g. `stories-p2-synced-settings`), with `node_modules` linked to the main checkout's. The first part's branches are kept (`stories-sync`, `stories-piles`, `stories-zones`, …), and the `p2-` prefix keeps the names apart. The worktree rules of the first part hold:
  - never `npm install`, `npm ci` or `npm prune`;
  - `npm run type-check -- --force`;
  - never `git stash`;
  - the dev server's `.wasm` 403 and the throwaway config of CLAUDE.md "Commands".
- **Never open `report-samples/`**, and never put a value from it in a test, a fixture or a report.
- **Merging:** from the main checkout, `scripts/merge-task.sh stories-<slug> -m "<subject>"`, with one `--trailer "Behaviour-change: …"` per changed tagged test the branch's commits do not already carry.
- **Waves and dependencies.** A task starts once the tasks under its "Needs" are merged. "Wave" only groups tasks that may run side by side.
  - **Wave 5:** S1, A1, A2, A3, A4, N1, N2, N3 and N4 at once.
    - No import session runs. Check that no `import*` branch is ahead of `main` before A3 and N3 start. If Pavel opens one, the manager holds A3, N3 and Z1 and says so.
    - Four Opus implementers in one wave do not fit one 5-hour window. Start the Sonnet tasks first, and the Opus ones as the window allows (manager brief, "Usage checks").
  - **After wave 5's merges:**
    - a Sonnet agent runs `npm run test:zones -- --all` on `main`; each failure becomes a small task of wave 6;
    - R2 runs.
  - **Wave 6:**
    - R2, which needs every wave-5 task;
    - A5 (needs A4);
    - A6 (needs A1 and R2's budget findings routed);
    - Z1 (needs S1, A3, N2, N3, N4, and R2's import and sync findings routed);
    - N6 (needs A4);
    - N5 (needs A1, which may change a GAUGE-02.7 test in `TagEditDialog.spec.ts`).
  - **Wave 7:** Z2 (needs S1, Z1, A6, N1, N2, N5).
  - **Wave 8:**
    - N7 (needs N1, A6, N6 and Z2, which all write its spec files);
    - V2 (needs every other task);
    - then SDD's final whole-branch review (Opus) and its fix wave;
    - then D2.
- **Seam reviews:**
  - R2 after wave 5. Wave 5 merges A1 and A2 into `src/budgets/`, A3 and N3 into `src/import/`, and S1 and A4 into `src/sync/`.
  - Waves 6, 7 and 8 merge no two tasks into one module. The zone chain (S1 → Z1 → Z2) crosses sync, the import and the transaction dialog, so S1's, Z1's and Z2's reviewers are Opus instead.
- **Ownership of shared files.** Within one wave, each file below has one writer:
  - `CLAUDE.md`: D2 (wave 8), and Z2 (wave 7) for the one `transaction_at_source` sentence of "Sync tables" only. Any other task that makes a line wrong there puts the exact replacement text, with its section, in its report.
  - `TASKS.md`: the manager, once per wave.
  - **Story files:**
    - wave 5:
      - `time-zones.md`: S1 (the new story TZ-16);
      - `budgets.md` and `budget-gauges.md`: A1;
      - `budget-periods.md`: A2;
      - `import-matching.md`: A3;
      - `accounts.md`, `tags.md` and `sync.md`: A4;
      - `transaction-dialog.md`: N1;
      - `import-staging.md`: N3.
    - wave 6:
      - `tags.md`: A5;
      - `budget-piles.md`: A6;
      - `time-zones.md` and `import-statements.md`: Z1;
      - `accounts.md`: N6;
      - `app.md`: N5.
    - wave 7: `time-zones.md` and `transaction-dialog.md`: Z2.
    - wave 8: none but D2's.
  - `docs/import-map.md`: A3 (wave 5), Z1 (wave 6), Z2 (wave 7).
  - `docs/scenarios/2026-05-22-database-sync-scenarios.md`: A4.
  - `docs/plans/2026-12-10-stories-build-design.md`: N4 (wave 5, a row of §4.1), D2 (wave 8).
  - `docs/plans/2026-11-28-import-engine-plan.md`: Z2 (wave 7, a dated note under its call 26).
  - **Code files with a writer in two waves:**
    - `src/syncRefresh.ts`: N2 (5), then Z1 (6);
    - `src/views/useSyncSettings.ts` and its spec: N2 (5), then Z1 (6), which wires S1's seed into `syncNow`;
    - `src/test-utils/journey.ts`: N4 (5), then Z1 (6);
    - `src/import/keys.ts`: A3 (5), then Z1 (6);
    - `src/stores/importReview.ts`: N3 (5), then Z1 (6);
    - `src/stores/budgets.ts`: A1 (5), then A6 (6);
    - `src/views/SettingsView.vue`: N2 (5), then Z2 (7);
    - `src/db/repositories/TransactionsRepository.ts`: A6 (6), then Z2 (7);
    - `src/components/budgets/__tests__/dbInitMock.ts`: S1 (5), then Z1 or Z2 if they need a getter.
- **Reports:** as in the first part:
  - the checks run and their results ("not run" is never "passed");
  - the calls made, as "(call: …)" lines;
  - the lines made wrong elsewhere, with their replacement text;
  - the `npm run stories:coverage -- --area <PREFIX>` named and unnamed counts of the task's areas, before and after.

## Global Constraints

The first part's Global Constraints hold. These change or add to them:

- **An improved rule is rewritten in place under its ID** in its story file:
  - its `[gap]` or `[conflict]` marker goes;
  - it states the behaviour now built, with an invented example;
  - its `Source:` keeps its records and adds `Pavel, 2026-12-10 (decisions record)`, the design section (`stories-build-design §8.<n>`) and `app (<merge date>): <file>:<line>`;
  - its line under "Gaps and conflicts" goes;
  - a line under "Declined or undecided" or "Decided, not built yet" that it settles is updated or removed.
  - A case Pavel's answer leaves open stays visible as a new `[gap]` rule under the next free ID, as A6 does for PILE-08.11.
- **Test titles start with the rule IDs they check** (CLAUDE.md, Working rules), so `npm run stories:coverage` counts them. Every row of a task's decision table has a test titled with the row's rule ID.
- **Behaviour-change lines.** Each task names the tagged IDs whose tests it expects to change. A commit that changes, disables, deletes or retitles a test tagged on `main` carries `Behaviour-change: <ID>[, <ID>…] <what changed> (<the decision behind it>)`. Removing an ID from a title is a retitle and needs the line.
- **Zones in tests:**
  - The suite is pinned to Europe/Berlin.
  - Once S1 has merged, a test whose outcome depends on the home zone sets it explicitly (S1's store, or the repository in a journey) and never relies on the device fallback.
  - Each task runs `npm run test:zones -- --files <its new or changed spec files>`.
- **No new dependency, no migration but S1's.** S1 adds migration 011. Every other task changes no schema: PILE-08.9's moves already carry `spread_of`.
- **UI rules** of CLAUDE.md:
  - every action is a PrimeVue `Button`;
  - phone versus PC is `md:` only;
  - an icon Button carries `label`, `:pt="{ label: { class: 'hidden md:inline' } }"` and an `aria-label` naming its target;
  - amounts go through `MoneyText`;
  - a derived value is drawn derived.
  - Same widgets across the app: a list of changed closed periods reuses the one the tag history shows, and a zone choice is the one picker.
- **Exact copy:** the wordings given in the tasks are the planner's calls (listed at the end); any wording not given is the builder's.
- **Checks each task runs:**
  - `npm run type-check -- --force`;
  - `npm run lint`, committing what `--fix` changed;
  - every spec file under its **Files:**, through `npx vitest run <files>`;
  - `npm run test:zones -- --files <its new or changed spec files>`;
  - `node scripts/check-stories.mjs` when it touched `docs/stories/`;
  - `npm run stories:coverage -- --area <PREFIX>` for each area it tags;
  - `npm run build && node scripts/check-tailwind-classes.mjs` when it added Tailwind classes.
  - The gate runs at the merge.

## Review Focus

1. **A past-changing budget save with no question.** Every scoped write of the budgets store asks: the budget form (start, new budget, settings, group), the Budgets page's edits, the period dialog and an archive that drops the current period. A1, rows 2, 4, 8, 9, 9a, 10 and 14.
2. **Restores that do not converge, or that undo a deliberate delete.** Two devices that sync in either order end with byte-equal rows and equal hashes, and a delete made with its uses in view stays. A4, rows 8, 16–18 and the property test.
3. **A delete path that skips the spread's moves.** The dialog, the list and the import's Undo all go through the one repository path. A6, rows 1 and 5.
4. **A synced setting on every sync path:** the GitHub CSV files, a remote written before the table existed, the SQLite blob, the hash and a merge; and the home zone's seed in every branch of `runSync`. S1, rows 3, 6–8 and 11–19.
5. **The sign of `Etc/GMT`.** "UTC+3" is stored as `Etc/GMT-3` and read back as "UTC+3" everywhere, the zone note included. Z2, row 7.

---

## Wave 5

### Task S1: Settings every device shares: the `synced_settings` table and the home zone's store

Design §8.1 with its dated notes (Pavel: "Let's make this setting synced, then."; "Make it unclearable?"; "Fall back to UTC+0 by default, I think. Or to the timezone of the first device that initialized the github repo, actually."). Slug `p2-synced-settings`. Model: Sonnet; its reviewer Opus (a seam with sync, and the seed in the sync orchestrator). Needs: nothing.

**Files:**
Create: `src/db/migrations/011_synced_settings.ts`, `src/db/repositories/SyncedSettingsRepository.ts`, `src/db/SyncedSettingKey.ts`, `src/sync/seedSettings.ts`, `src/stores/timeSettings.ts`, `src/db/__tests__/syncedSettingsSchema.spec.ts`, `src/db/repositories/__tests__/SyncedSettingsRepository.spec.ts`, `src/stores/__tests__/timeSettings.spec.ts`, `src/sync/__tests__/cornerCases/syncedSettings.spec.ts`
Modify: `src/db/migrations/index.ts`, `src/sync/syncTables.ts`, `src/sync/syncColumns.ts`, `src/sync/syncOrchestrator.ts`, `src/db/init.ts`, `src/main.ts`, `src/components/budgets/__tests__/dbInitMock.ts`, `src/sync/__tests__/syncTables.spec.ts`, `src/sync/__tests__/csvCodec.spec.ts`, `src/sync/__tests__/GitHubCsvBackend.spec.ts`, `src/sync/__tests__/sqliteBlobCodec.spec.ts`, `src/sync/__tests__/syncOrchestrator.spec.ts`, `docs/stories/time-zones.md`

**Design checklist answers:**
- **Where the data lives:** in the app's SQLite database, in a new synced table `synced_settings` (migration 011). It does not go in the device-local `settings` table (migration 001), which stays never synced.
- **The table:**
  ```sql
  CREATE TABLE synced_settings (
    id             TEXT PRIMARY KEY,  -- UUIDv5: nameBasedId('synced_settings', key), so two devices write one row
    key            TEXT NOT NULL,     -- e.g. 'time.homeZone'
    value          TEXT NOT NULL CHECK (json_valid(value)),  -- JSON, encoded as settings.value is
    created_at_utc TEXT NOT NULL,     -- a seed: EPOCH_UTC
    updated_at_utc TEXT NOT NULL,     -- a seed: EPOCH_UTC, so any pick wins over it
    deleted_at_utc TEXT               -- sync convention; never set by the app (a setting is never cleared)
  )
  ```
  The `up` starts with `CREATE`. No seed rows. No index: the id is derived from the key.
- **Sync:**
  - It is listed in `SYNC_TABLES`, after `currency_formats`. It references nothing, so the order between parents and children is unaffected.
  - It is described in `SYNC_COLUMNS`, and `syncColumns.spec.ts` checks the descriptor against the schema.
  - Through GitHub it is written as `data/synced_settings-NNNN.csv`; in a SQLite-blob upload it rides along. It is hashed, and merged row by row through the sync base like any domain table.
- **Two devices:**
  - Both write the same row, by its name-based id. Of two picks, the later `updated_at_utc` wins, as for every row.
  - **The home zone cannot be cleared** (Pavel, 2026-12-10: "Make it unclearable?"). Once set, it can only be changed to another zone. The repository has no clear, the store's `setHomeZone` takes a zone only, and Settings offers no empty choice (Z2). The app never writes `deleted_at_utc` or a null value here, so the merge's "a delete wins" rule (`src/sync/resolveConflict.ts:34-35`) never meets this table.
  - A set that writes the stored value again writes nothing, so it cannot win a merge it should not. The one exception is a seed: picking the seeded zone writes it as a pick, with real stamps.
- **The seed** (Pavel, 2026-12-10: "Fall back to UTC+0 by default, I think. Or to the timezone of the first device that initialized the github repo, actually." Claude's reading):
  - While no home-zone row exists, each device uses its own zone (`deviceZone()`), so a device that never syncs acts as the first device. A device that cannot tell its zone (`Intl` gives none, or one it cannot use) uses `Etc/UTC`.
  - When a sync is about to upload to a remote that holds no home zone, it first writes this device's zone as the home zone. The upload carries it, and every other device takes it from there.
    - `seedHomeZone(db)` (`src/sync/seedSettings.ts`) does the write, and `runSync` gets it as `SyncDeps.seedSettings`.
    - It writes only when the local database holds no home-zone row at that point.
    - In every branch that uploads, a local database with no row means the remote has none either: first-sync-upload (an empty remote), upload-local (the remote is this device's own last upload), merge (the merged rows), `none` (equal hashes).
    - A device that cannot tell its zone seeds nothing.
  - `runSync` calls it:
    - before the first-sync upload;
    - after a merge, before its upload;
    - before an upload-local;
    - on `none`, where a seed it wrote is then uploaded (compare-and-swap against the remote it read).
    - It does not call it on `aborted-app-outdated`.
  - Without `seedSettings` in `SyncDeps`, nothing is seeded. The existing sync tests and the two-device harness (`src/sync/__tests__/devices.ts`, which no wave-5 task edits) run as today. Z1 wires the seed into `useSyncSettings.syncNow` in wave 6, since `useSyncSettings.ts` is N2's in this wave.
  - **A seed is stamped `EPOCH_UTC`** (`created_at_utc` and `updated_at_utc`), as migration seeds carry fixed stamps. So any pick wins over a seed, whatever the clocks: a derived value never beats a typed one (CLAUDE.md, UI rules).
  - Two seeds that race (two devices' first syncs) carry equal stamps. The merge's tie rule (`resolveConflict` rule 4, by content) keeps the same one on both devices, so they converge on one of the two zones. With the cutoff detector (no base) neither seed counts as changed, and the same rule settles them. (Ruling "B1 seed" in the ledger: this departs from "latest wins" for two seeds.)
  - `SyncDeps` is declared in `src/sync/syncOrchestrator.ts`, not in `src/sync/types.ts` (A4's in this wave). `SyncOutcome` is unchanged.
- **Unset:** nothing is written until the user picks a zone or a sync seeds one.
- **An invalid value from another device**, one that is not a string or that `Intl` cannot use here, is ignored with a warning. That device uses its own zone (or `Etc/UTC`), and the row is never rewritten.
- **A remote written before the table existed:**
  - `GitHubCsvBackend.downloadDatabase` builds the database at the remote's schema version and fetches no file for the table;
  - `importAllTables` skips a table the database lacks when the bundle has none;
  - the migrations add the table before the merge (`migrate` in `useSyncSettings.syncNow`).
  - It holds no home zone, so the first upload after the update seeds one (row 12). Pavel's remote is such a remote.
  - A remote at version 11 read by an app at 10 aborts as `aborted-app-outdated`, as today.
- **Offline:** everything works offline; a seed waits for the next sync.
- **No live data yet** (memory note, 2026-11-29): a new migration is used anyway, so devices with older test data upgrade cleanly.

**Interfaces:**
- Produces:
  ```ts
  // src/db/SyncedSettingKey.ts
  export interface SyncedSettingKey<T> { key: string; readonly _t?: T }
  export function syncedSettingKey<T>(key: string): SyncedSettingKey<T>
  export const HOME_ZONE: SyncedSettingKey<string>   // 'time.homeZone'
  // src/db/repositories/SyncedSettingsRepository.ts
  export class SyncedSettingsRepository {
    get<T>(key: SyncedSettingKey<T>): Promise<{ value: T; seeded: boolean } | null> // null when absent; seeded = stamped EPOCH_UTC
    set<T>(key: SyncedSettingKey<T>, value: T): Promise<void>     // an equal value writes nothing, unless the row is a seed
    seed<T>(key: SyncedSettingKey<T>, value: T): Promise<boolean> // writes only when no row exists, stamped EPOCH_UTC; true when it wrote
    // no clear: a set row is never removed
  }
  // src/db/init.ts
  export function getSyncedSettingsRepository(): SyncedSettingsRepository
  // src/sync/seedSettings.ts
  export function seedHomeZone(db: Database): Promise<boolean> // this device's zone, when Intl can use it; true when it wrote
  // src/sync/syncOrchestrator.ts, in SyncDeps
  seedSettings?: (db: Database) => Promise<boolean>
  // src/stores/timeSettings.ts
  export const TimeKeys = { homeZone: HOME_ZONE }
  export const useTimeSettingsStore: () => {
    homeZone: Ref<string | null>          // the stored zone; null when no row, or its value is invalid
    seeded: Ref<boolean>                  // the stored zone came from a seed (Z2 draws it derived)
    effectiveHomeZone: ComputedRef<string> // homeZone ?? the device's zone ?? 'Etc/UTC'
    hydrate(): Promise<void>
    setHomeZone(zone: string): Promise<void> // throws on a zone Intl cannot use, changing nothing; takes no null
  }
  ```
- `src/main.ts` hydrates it beside the money settings.
- Its re-read after a sync is Z1's: `src/syncRefresh.ts` is N2's in this wave. So is the journey helper's hydration (`journey.ts` is N4's). The successful sync's re-read (`readAgain` in `syncNow`) also picks up a seed this device wrote.

**Rows** (one test each, titled with the TZ-16 rule they check):

| # | Case | Outcome |
|---|---|---|
| 1 | Nothing set; device in Asia/Tokyo | `effectiveHomeZone` is Asia/Tokyo; no row written |
| 2 | Set Asia/Tbilisi, then set Asia/Tbilisi again | one row; the second set writes nothing (`updated_at_utc` unchanged) |
| 3 | A sets Asia/Tbilisi, B (offline) sets America/New_York later; both sync, either order | both hold New_York; the hashes match |
| 4 | A set row is never cleared | the repository has no clear; `setHomeZone` takes no null (`@ts-expect-error`); Settings offers no empty choice (Z2, row 12) |
| 5 | Nothing set; the device cannot tell its zone (`deviceZone()` stubbed to give none, or `Mars/Base`) | `effectiveHomeZone` is `Etc/UTC`; `seedHomeZone` writes nothing |
| 6 | A remote with no `synced_settings` (written at version 10) | downloads, migrates, merges; the local row survives |
| 7 | The GitHub CSV round trip | the row comes back field for field, a seed's `EPOCH_UTC` stamps too |
| 8 | A SQLite-blob upload and download | the row rides along |
| 9 | A stored value `Intl` cannot use (written raw) | ignored with a warning; the device's zone; the row untouched |
| 10 | A and B each set Asia/Tbilisi while offline | both hold Asia/Tbilisi with the later stamps; the merge treats it as any row both sides changed (no special case), and the test pins whether it is counted as a conflict |
| 11 | First sync to an empty remote; nothing set; device Europe/Berlin | the upload carries the home zone Europe/Berlin, stamped `EPOCH_UTC` |
| 12 | A merge with a remote that holds no home zone, a version-10 remote included; nothing set here | the merged database gets this device's zone before the upload |
| 13 | An upload-local with no home-zone row | seeded before the upload |
| 14 | `none` (equal hashes), neither side holds a row | seeded, then uploaded |
| 15 | The remote holds a home zone (a seed or a pick); nothing set here | nothing seeded; this device takes the remote's |
| 16 | A remote written by a newer app (`aborted-app-outdated`) | nothing seeded, nothing written |
| 17 | A (Europe/Berlin) and B (Asia/Tbilisi), neither set, sync for the first time in one race; B's upload loses the compare-and-swap and B retries | both end with the same one of the two zones; the hashes match |
| 18 | B picked Asia/Tbilisi offline at 10:00, before its first sync; A's first sync seeded Europe/Berlin at 10:05 | after both sync, Asia/Tbilisi on both: a pick wins over a seed whatever the clocks |
| 19 | The user picks the zone a seed holds | written as a pick (real stamps); `seeded` is false afterwards |
| 20 | `runSync` without `seedSettings` | nothing seeded in any branch (the existing sync tests' worlds) |

- [ ] **Step 1: Write the failing tests:**
  - the schema spec: the columns, their affinities, the `json_valid` check, the migration version;
  - the repository spec: rows 2, 4 and 19 at the repository level, and `seed` (writes only when no row exists, with `EPOCH_UTC` stamps; `get` reports `seeded`);
  - the store spec: rows 1, 5 and 9, and a refused `setHomeZone('Mars/Base')`;
  - `cornerCases/syncedSettings.spec.ts`: rows 3, 10 and 18 with the two-device harness (`devices.ts`). The harness passes no `seedSettings`, so row 18 writes A's seed with `SyncedSettingsRepository.seed` on A's `device.db` before A syncs;
  - `syncOrchestrator.spec.ts`: rows 11–17 and 20, with `seedSettings` passed to `runSync` (row 17 with two local databases and one backend);
  - `GitHubCsvBackend.spec.ts`: rows 6 and 7;
  - `sqliteBlobCodec.spec.ts`: row 8;
  - the table lists in `syncTables.spec.ts` and `csvCodec.spec.ts` gain the table.
- [ ] **Step 2: Run** the specs: FAIL.
- [ ] **Step 3: Implement.** Follow commit 2413148 (migration 009, `balance_corrections`) as the pattern for what a new synced table touches. Build the repository from `device.db` in the two-device tests; do not edit `src/sync/__tests__/devices.ts`, `src/sync/__tests__/helpers.ts` or `src/sync/__tests__/fakes.ts` (A4 uses them in this wave). Do not edit `src/views/useSyncSettings.ts` (N2's) or `src/sync/types.ts` (A4's).
- [ ] **Step 4: Stories.** Add `## TZ-16 Set the home time zone` to `time-zones.md`, after TZ-15:
  - **TZ-16.1** (sync) The home time zone is one setting for all the user's devices. Set on one, it shows on the others after a sync, and of two picks the later wins. Once set, it cannot be cleared, only changed to another zone.
  - **TZ-16.2** (data) While no home zone exists, or it is set to a zone this device cannot use, each device uses its own zone, and a device that cannot tell its zone uses UTC. Nothing is written for it.
  - **TZ-16.5** (sync) Before anyone picks a home zone, a device's sync to a remote that holds none sets it to that device's zone, and every device takes it from there. A pick on any device wins over it. Placed after TZ-16.2; Z1 and Z2 insert TZ-16.3 and TZ-16.4 before it.
  - Each with invented examples, and `Source: Pavel, 2026-12-10 (decisions record: "Let's make this setting synced, then."; "Make it unclearable?"; "Fall back to UTC+0 by default, I think. Or to the timezone of the first device that initialized the github repo, actually.")`.
  - Run `node scripts/check-stories.mjs`.
- [ ] **Step 5: Run** the specs, `src/sync/__tests__/syncColumns.spec.ts`, `src/sync/__tests__/hashDatabase.spec.ts`, `src/sync/__tests__/mergeDatabases.spec.ts` and `src/sync/__tests__/convergence.spec.ts`: PASS. Then `npm run test:zones -- --files <the new specs>`.
- [ ] **Step 6: Commit** `feat(sync): synced_settings, settings every device shares; the home zone's store and its seed`.

**Acceptance:**
- Every row has its test.
- `syncColumns.spec.ts` passes with the new descriptor.
- No setting of the device-local `settings` table moves.
- No existing `runSync` test's expectation changes: without `seedSettings`, `runSync` behaves as today.
- The report lists CLAUDE.md's "Sync tables" and "Per-device state" replacement lines for D2.

### Task A1: BUDGET-05.9: ask "rewrite history" whenever a change would alter a closed period of any budget

Design §8.4 (BUDGET-05.9), and the TASKS deferred minor "Tag history [src/budgets/tagHistory.ts]". Slug `p2-budget-past`. Model: Opus (a decision table). Needs: nothing.

**Files:**
Modify: `src/stores/budgets.ts`, `src/budgets/tagHistory.ts`, `src/components/budgets/BudgetEditDialog.vue`, `src/components/budgets/ChangeScopeDialog.vue`, `src/components/budgets/PeriodEditDialog.vue`, `src/views/BudgetsView.vue`, `src/components/tags/TagHistoryDialog.vue`, `src/stores/__tests__/budgets.spec.ts`, `src/budgets/__tests__/tagHistory.spec.ts`, `src/components/budgets/__tests__/BudgetEditDialog.spec.ts`, `src/components/budgets/__tests__/ChangeScopeDialog.spec.ts`, `src/components/budgets/__tests__/PeriodEditDialog.spec.ts`, `src/views/__tests__/BudgetsView.spec.ts`, `src/components/tags/__tests__/TagEditDialog.spec.ts` (only where row 12 changes a tagged test's list), `src/components/budgets/ArchiveChoiceDialog.vue`, `src/components/budgets/__tests__/ArchiveChoiceDialog.spec.ts`, `src/components/budgets/PeriodStartDialog.vue` and `src/components/budgets/__tests__/PeriodStartDialog.spec.ts` (only for row 16), `docs/stories/budgets.md`, `docs/stories/budget-gauges.md`
Create: `src/components/budgets/PastChangesList.vue`, `src/components/budgets/__tests__/PastChangesList.spec.ts`

Read first:
- `startPlacePeriod` and `placeKeptOnStartMove` (`src/stores/budgets.ts:1113-1166`);
- `tagEditImpacts` (`:1937`), which works the engine out on a snapshot carrying an edit;
- `pastDifferences` (`src/budgets/tagHistory.ts:166`);
- `saveNew` and `saveExisting` (`BudgetEditDialog.vue:652,691`);
- the typed step of `ChangeScopeDialog.vue` (`CONFIRM_TEXT`, `:47`);
- F6's income-flag warning (first part, calls 26 and 53), which is the precedent: a list of the changed closed periods, "rewrite history" typed, and Cancel.

**Interfaces:**
- Produces, in the store:
  ```ts
  pastChangeOf(edit: BudgetEdit): BudgetImpact[]
  // BudgetEdit: a start moved (id, from, scope), a new budget placed (draft, group, scope, from),
  // a budget's settings change (id, patch, scope, period), an arrangement change (mutate, scope, from),
  // a named period's change (id, patch, scope, from), an archive (id, choice, shown).
  // Works the budgets out before and after on a snapshot that carries the edit (as tagEditImpacts does),
  // and returns the closed periods (end before today) that differ.
  ```
- **Every scoped write asks.** The store's writes that take a scope, checked 2026-12-10, are `setStart`, `createBudget` with `arrange` (a new budget), `saveSettings` (`BudgetEditDialog.vue:832`), `arrange` (the budget form's group, and the Budgets page's edits: reorder, a group's switches, adding or ending a group; `BudgetsView.vue:681`) and `changePeriod` (`PeriodEditDialog.vue:303`). Each runs the comparison before it writes. A write added later must too.
- **Archiving with "drop this period"** (`store.archive(id, 'drop_current', shown)`, `src/stores/budgets.ts:1380`, called from `ArchiveChoiceDialog.vue:163`) ends the budget at the start of its period holding today. In a keep-out group, the days of that period before today stop being kept out, and what they kept out flows to the groups below (the mechanism of row 2). The pre-flight scan inferred this without running it (Pavel's dep-group-start pick A: "whenever"). A1's first test of row 14 confirms it; if the comparison shows no change, A1 drops rows 14 and 15 and records why as a call.
- **Check `startPeriod`** (`PeriodStartDialog.vue:157`, `src/stores/budgets.ts:1640`): it keeps its own floor (`periodStartFloor`, `:1609`) with a typed question before it. If a restart inside the current period can change another budget's closed period, it asks too (row 16). Otherwise A1 records why not as a call and drops row 16.
- It leaves out the edited budget's own periods that the edit creates: those before its old start, or every period of a new budget. They are what the user asked for (call).
- `pastDifferences` also lists a closed period whose counted total stays the same but whose result changes: the amount left or over, which the carry-over feeds (`ledger.result`). Such a row shows its result before → after. That is the tag-history minor, and tag edits and the income flag get it too.
- `PastChangesList.vue`: the closed-period list that `TagHistoryDialog` shows today, moved out so the budget questions show the same widget. `TagHistoryDialog` uses it.
- `ChangeScopeDialog` gains a prop `impactOf?: (scope: ChangeScope) => BudgetImpact[]`:
  - an answer whose impact is not empty shows the list under it, and needs "rewrite history" typed before it saves;
  - "all history" keeps its typed step and shows its list too.
- A save with no scope question today (rows 2 and 4) opens a confirmation: the list, "Type rewrite history to save it anyway.", Save (enabled once typed) and Cancel.

**The table** (the design's rows 1–6, extended; each row is one test titled "BUDGET-05.9 …"):

| # | Change | Today | After |
|---|---|---|---|
| 1 | A start moved before the budget's own current period, budget in a group | the scope question | the same question; each answer that changes another budget's closed period lists it and needs "rewrite history" typed; an answer that changes none saves as picked |
| 2 | A start moved earlier within its own current period; its group keeps money out of a group below whose shorter budget has a closed period reached | saved silently | the confirmation; typed → saved, placed from the new start; Cancel → nothing saved |
| 3 | The same, but no closed period below changes | saved | saved, no question |
| 4 | A new budget in a group, starting within its current period, reaching a closed period of a shorter budget below | made silently | the confirmation (new); Cancel → no budget is made |
| 5 | A new budget whose start reaches nothing closed | made | made, no question |
| 6 | Any change "from the next period" | no question | no question (nothing past changes) |
| 7 | A new budget starting before its current period, in a group | the scope question | as row 1 |
| 8 | A budget moved to another group, "from this period on" or "this period only", reaching a shorter budget's closed period | the scope pop-up, saved | the pop-up lists the changes; typed to save |
| 9 | The Budgets page's edits (a reorder, a group's switches such as keep-out, a group added or ended), "from this period on", reaching a closed period | the scope pop-up, saved | as row 8 |
| 9a | A budget's settings (rules, limit, flow) changed "from this period on" in a keep-out group, reaching a shorter budget's closed period below | the scope pop-up, saved | as row 8 |
| 10 | A named period's change "from this period on" (`PeriodEditDialog`) that moves a start into a closed period of a budget on it | the scope pop-up, saved | as row 8 |
| 11 | An ungrouped budget's start moved earlier | saved | saved, no question (its own new periods do not count; it keeps no money out) |
| 12 | A closed period whose counted total stays but whose carry-over result changes | not listed | listed with its result before → after (tag edits and the income flag too) |
| 13 | Cancel on any of these questions | — | nothing that question covers is written; a write the same save confirmed earlier stays, as today (`saveExisting` writes the start first and asks the settings' scope later, `BudgetEditDialog.vue:691-720`); a new budget is made only after its last question (`makeAndPlace`); the form keeps its draft |
| 14 | A grouped budget in a keep-out group archived with "drop this period", reaching a shorter budget's closed period below | archived silently | the confirmation (typed "rewrite history"); Cancel → not archived |
| 15 | The same with "stop today" or "stop at the next period" | archived | archived, no question (nothing past changes) |
| 16 | A restart inside the current period (`startPeriod`) that changes another budget's closed period, if A1's check finds it can | the period dialog's own floor | the confirmation, with the list |

The design's example is row 2: today 14 Nov 2026; Food is weekly in group "Below", with a 10.00 € transaction on 4 Nov; Groceries is monthly in group "Top", which keeps out what it counts. Moving Groceries' start from 10 Nov to 1 Nov lists Food's week 2–8 Nov, 10.00 € → 0.00 €.

- [ ] **Step 1: Write the failing tests.**
  - The store: rows 2–6 and 11–13 through `pastChangeOf`.
  - `tagHistory.spec.ts`: row 12, and that existing differences are unchanged.
  - `BudgetEditDialog.spec.ts`: rows 1–5, 7 and 13 through the dialog.
  - `ChangeScopeDialog.spec.ts`: the list under an answer, and the typed step for an answer with changes.
  - `BudgetsView.spec.ts`: row 9, one case per kind of edit;
  - `BudgetEditDialog.spec.ts` also row 9a.
  - `PeriodEditDialog.spec.ts`: row 10. Leave its APP-08.5 test alone.
  - `PastChangesList.spec.ts`: a total row, a result row, and Hide amounts.
  - `ArchiveChoiceDialog.spec.ts` and the store: rows 14 and 15. Write row 14's store test first: it confirms or refutes the inference above.
  - `PeriodStartDialog.spec.ts`: row 16, only if the check finds the case.
- [ ] **Step 2: Run** them: rows 1 (the list), 2, 4, 7–10, 9a, 12 and 14 (16 if kept) FAIL.
- [ ] **Step 3: Implement.** Do not edit `src/budgets/__tests__/fixtures.ts` or `ledgerHelpers.ts` (A2 uses them in this wave); add local helpers in the spec. The floors in `startPlacePeriod` and `placeKeptOnStartMove` stop deciding whether to ask; the comparison does (design). Where they still decide where a place goes for "from this period on", they stay.
- [ ] **Step 4: Stories:**
  - BUDGET-05.9 becomes a plain rule with the built behaviour and row 2's example. Its `[conflict]`, its Gaps line and its "Declined or undecided" clause go;
  - `budget-gauges.md:550`'s line naming BUDGET-05.9 as unanswered goes;
  - the GAUGE rule of the tag-history question gains row 12's sentence.
  - Then `node scripts/check-stories.mjs`.
- [ ] **Step 5: Run** the specs, `src/components/tags/__tests__/TagEditDialog.spec.ts` (it reads the impacts; N5 writes it next wave), `npm run test:zones -- --files <changed specs>`, and `npm run build && node scripts/check-tailwind-classes.mjs`.
- [ ] **Step 6: Commit** `feat(budgets): ask "rewrite history" whenever a save would change a closed period (BUDGET-05.9)`.

**Behaviour-change IDs expected:** GAUGE-02.7 if a tagged income-flag test's list changes (row 12); none otherwise.

**Acceptance:**
- Every row has its test.
- No save path above writes a change to a closed period without the typed confirmation.
- The tag history, the income flag and the budget questions show one list widget.

### Task A2: PERIOD-13.5, option A: what already applied stays applied after an early salary and a later restart

Design §8.4 (PERIOD-13.5). Slug `p2-early-salary`. Model: Opus (a decision table). Needs: nothing.

**Files:**
Modify: `src/budgets/periods.ts`, `src/budgets/engine.ts`, `src/budgets/__tests__/periods.spec.ts`, `src/budgets/__tests__/engine.spec.ts`, `docs/stories/budget-periods.md`

Read first:
- `restartsLanding` and `nearestStartIn` (`src/budgets/periods.ts:205,247`) and the open comment at `:91-95`;
- `landingOf` (`src/budgets/engine.ts:520`).

**The rule:** a stored `from` that is an expected payday, which an early salary replaced, lands on the salary's start, whatever restart comes after the salary's day.

**The table.** Every row has a payday month with payday 25 Nov 2026 and a change of 400 € (from 300 €) saved "from the next period" for 25 Nov. Each row is one test titled "PERIOD-13.5 …":

| # | Salary | Restart | The 400 € applies from |
|---|---|---|---|
| 1 | Fri 20 Nov (early) | whole period, Thu 26 Nov | 20 Nov (Pavel's example; today it moves to 26 Nov) |
| 2 | 20 Nov | none | 20 Nov (as today) |
| 3 | 20 Nov | whole period, Sun 22 Nov (between salary and payday) | 20 Nov; the restart's period from 22 Nov has 400 € too |
| 4 | 20 Nov | whole period, Wed 18 Nov (before the salary came) | as today: the rule covers restarts after the salary's day; the test pins today's day |
| 5 | Wed 25 Nov (on time) | whole period, 26 Nov | 25 Nov (as today) |
| 6 | Fri 27 Nov (late) | whole period, 28 Nov | as today (the rule is about an early salary) |
| 7 | 20 Nov; the budget stopped "at the next period" for 25 Nov | whole period, 26 Nov | stops from 20 Nov: 20–25 Nov is not counted (the rule's own case, budget-periods.md PERIOD-13.5) |
| 8 | 20 Nov | only this budget's period, 26 Nov | 20 Nov |
| 9 | 20 Nov; a page order or group change saved "from the next period" for 25 Nov | whole period, 26 Nov | applies from 20 Nov |

- [ ] **Step 1: Write the tests.**
  - First the "as today" rows (2, 4, 5, 6). Each passes before the fix.
  - Then rows 1, 3, 7, 8 and 9, in `periods.spec.ts` for the landing and `engine.spec.ts` for the counted amounts. Use the dates above, which are invented.
- [ ] **Step 2: Run** `npx vitest run src/budgets/__tests__/periods.spec.ts src/budgets/__tests__/engine.spec.ts`: rows 1, 3, 7, 8 and 9 FAIL; the others pass.
- [ ] **Step 3: Implement** (without editing `src/budgets/__tests__/fixtures.ts` or `ledgerHelpers.ts`, which A1 uses in this wave) the rule in `restartsLanding` (or where the salary's replacement of the expected payday is known), and reword the comment at `:91-95` to state it.
- [ ] **Step 4: Stories:**
  - PERIOD-13.5 becomes a plain rule with Pavel's example. Its `[gap]`, its Gaps line and its "Declined or undecided" line go;
  - the source adds his note, "new limits must apply on the 5-day period from 20th to 25th, and from 25th onwards too".
  - Then `node scripts/check-stories.mjs`.
- [ ] **Step 5: Run** the specs, `src/budgets/__tests__/budgetPeriods.spec.ts`, `src/stores/__tests__/budgets.spec.ts` (read only, to see nothing else moved) and `npm run test:zones -- --files <changed specs>`.
- [ ] **Step 6: Commit** `feat(budgets): a change saved for the payday stays on an early salary's day after a later restart (PERIOD-13.5)`.

**Behaviour-change IDs expected:** none; PERIOD tests are not tagged yet. A changed existing expectation still gets its line.

**Acceptance:**
- Every row has its test.
- Rows 2, 4, 5 and 6 pass unchanged before and after the fix.
- The TASKS line "For the design owner" (`TASKS.md`, Budgets) is answered; the manager edits it.

#### A2 round 4 (2026-12-11): option C

Pavel picked option C on call-late-salary-choice: a marker in the history entry that tells a choice made from a restart's period apart from a payday change saved earlier (answers.md; "just don't make a full-fledged audit log"). There is no live app, so the stored format changes in place. This amendment replaces the round-1 target ("the salary-first result in every order") and PERIOD-13.6's refusals.

Revised the same day after the reviewer's attack on the table (`reports/p2-A2-review-table.md`; the manager's ruling takes all five changes):
- the marker names its restart;
- each part of a budget entry has its own marker;
- the same-day page order is a stated limit;
- every order-dependent row is listed;
- five smaller fixes.

**The marker: `from_restart: 'YYYY-MM-DD'`, the date of the manual start the choice was counted from.** It is one optional key per part, each beside the part's existing marker:
- **On a budget's history entry:**
  - `from_restart` for the settings part (settings, archives, unarchives), beside `follows`;
  - `place_from_restart` for the place part, beside `period_id`.

  Each is set and decoded only for its own part, as the codec does with `follows` and `period_id` today. A choice of one part never marks the other.
- **On a group's history entry:** `place_from_restart`, beside `period_id`.
- **On a named period's history entry:** `from_restart`, beside `follows`.
- **In the domain types:**
  - `FollowingVersion` (settings and definitions) and `Anchored` (places and group states) carry the date;
  - `BudgetVersion`, `BudgetPeriodVersion` and `ArrangementVersion` carry it as a field;
  - an assembled page order carries the date of a marked version starting that day, the smallest when several are marked, as `period_id` does.

**Who sets it.** The save that creates an entry, or changes its value, on a day its choice names, when the period the choice is counted from began with a manual start on that date:
- a budget's settings, archive or unarchive: the whole period's start, or the budget's own;
- a definition or a page order: the named period's whole restart.

The named days:
- the period's start, for "from this period on" and "this period only";
- the next period's start, for "from the next period", "this period only"'s restore, "stop at the next period" and "unarchive from the next period".

An entry the save leaves as it was keeps its marker, or its lack of one (S5, S11). These never set it:
- a field `applyFieldChange` copies into a later entry;
- a write-back that moves an entry to the day it applies from;
- a tag merge, a repair, demo data.

Equality ignores the marker, and the marker alone never makes a write (row N). It is never cleared: an undone restart is handled by the rule below, not by clearing.

**The engine's rule** (PERIOD-13.5 as rebuilt). An entry dated on an expected payday that an early salary replaced moves back to the salary's day only when all of these hold:
1. **It is not held by its marker.** An entry is held when both of these are true:
   - its `from_restart` date names a live manual start: the whole period's, or for a budget's settings, archives and unarchives also the budget's own;
   - the early salary that replaced its payday is dated before that date.

   An entry with no marker, or with a marker that is not holding it, behaves as row 3.
2. **No other entry of the same timeline is saved for a day after the salary's day and before the payday** (the round-3 direction). The timelines are a budget's settings versions, a named period's definitions, and the page orders. A place-only change of a budget never holds its settings change, nor the reverse.
   - *Note, build (2026-12-11):* strictly after the salary's day. An entry on the salary's day itself, such as a budget's own start there, is overridden by the payday change, as it is with no restart. This is the reviewer's round-2 M2 row, where 20–24 Nov gets 400 €.
3. **The salary's day still starts a range.**

Otherwise the entry lands as on `main`: a start of its own that a restart's range holds goes to the first start after it (rule 4).

**Why the restart's date, not a flag or the day of saving:**
- **Not a flag:** a plain flag cannot tell its own restart from a later, unrelated one (M1b), nor from a restart made again after an Undo (M3b).
- **Not the day of saving:** compared with the restart's date, it calls a payday change saved before a backdated restart "after the restart" (M2). `PeriodStartDialog` allows that backdating: any day from the start of the period holding today, and earlier with "rewrite history". It would also need a zone to name "today".
- **The date needs no zone:** it is synced data, a manual start's date, so every device computes the same.

**The table.** Shared by every row unless it says otherwise:
- **The payday month:** the 25th (a weekend moves it to the Friday before), a salary window from 7 days before to 7 days after, October's salary on Fri 23 Oct, Pay food at 300 € from 1 Oct.
- **C:** 400 € saved "from the next period" on Sat 14 Nov, stored as `25 Nov, follows`, with no marker.
- **The salary:** S, dated Fri 20 Nov. "First" means it is entered before the restart, on 21 Nov. "Last" means it is entered on 27 Nov, after the restart and the edits.
- **The restart:** the whole period's.
- **Entries** are written as `day value [f = follows] [r22 = from_restart on that restart's date]`.
- **Order:** "same" in the Order column means the result does not depend on when S is entered; "limit" means it does (see the list after the table).

| # | What is stored | Restart; salary | Expected (the day each entry applies from) | Order |
|---|---|---|---|---|
| 1 | C | Thu 26 Nov; S | C from 20 Nov: 20–25 Nov and the period from 26 Nov at 400 € | same |
| 2 | C | none; S | C from 20 Nov | same |
| 3 | C | Sun 22 Nov; S | C from 20 Nov: 20–21 Nov and 22 Nov – 24 Dec at 400 € | same |
| 4 | C | Wed 18 Nov; S | to the period's end: C from 20 Nov; one full period: 18 Nov – 17 Dec at 300 €, C from 18 Dec | same |
| 5 | C | Thu 26 Nov; salary Wed 25 Nov | C from 25 Nov | same |
| 6 | C | Sat 28 Nov; salary Fri 27 Nov | C from 27 Nov | same |
| 7 | `25 Nov null f` (stop at the next period, saved 14 Nov) | Thu 26 Nov; S | stops from 20 Nov: 20–25 Nov uncounted | same |
| 8 | C | Pay food's own, Thu 26 Nov; S | C from 20 Nov | same |
| 9 | a page order `25 Nov @payday` (saved 14 Nov) | Thu 26 Nov; S | the order from 20 Nov | same |
| P11 | on 23 Nov, "from this period on": (a) rule Groceries, (b) 350 €. Stored: `20 Nov 400 € f` (C written back on the salary's day, no marker), `22 Nov f r22` = (a) 400 € Groceries, (b) 350 € | 22 Nov; S first | as built: 20–21 Nov 400 € Food; from 22 Nov, for good, (a) 400 € Groceries, (b) 350 € | limit, with P10 |
| P10 | the same edit, S unknown. Stored: `22 Nov f r22` = (a) 300 € Groceries, (b) 350 €; C = (a) `25 Nov 400 € Groceries f` (the rule copied by `applyFieldChange`, no marker), (b) `25 Nov 400 € f` | 22 Nov; S last | `main`'s: C does not move (22 Nov is saved between), so C from 25 Dec. 20–21 Nov 300 € Food; 22 Nov – 24 Dec (a) 300 € Groceries, (b) 350 €; from 25 Dec (a) 400 € Groceries, (b) 400 € | limit |
| S5 | (round 2) "this period only" 350 € on 23 Nov, S unknown: `22 Nov 350 € f r22`; C untouched (its value already is the restore), no marker | 22 Nov; S last | `main`'s: 20–21 Nov 300 €; 22 Nov – 24 Dec 350 €; from 25 Dec 400 € | limit |
| S11 | (round 2) "this period only" for the rule (Groceries) on 23 Nov, C setting the limit: `22 Nov 300 € Groceries f r22`; C's entry already holds Food, so the save leaves it unchanged and unmarked | 22 Nov; S last | `main`'s: 22 Nov – 24 Dec Groceries at 300 €; from 25 Dec C (400 € Food) | limit (wider than S5's: see the list) |
| AR | (round 2) page order "from this period on" on 23 Nov (Treats into Top), payday order waiting: `22 Nov T(A) @payday r22`, `25 Nov T(C₀) @payday` (no marker; the edit is written into it) | 22 Nov; S last | `main`'s: the 25 Nov order from 25 Dec; 20–21 Nov the old order; 22 Nov – 24 Dec T(A). No closed period changes and nothing is asked | limit |
| AR first | the same with S first: the payday order written back on 20 Nov (round 2's store change) | 22 Nov; S first | as built in round 2: 20–21 Nov C₀; from 22 Nov T(C₀); nothing asked | limit, with AR |
| H1 | (round 3) no payday change; "this period only" 350 € on 23 Nov: `22 Nov 350 € f r22`, `25 Nov 300 € f r22` (the restore the save made) | 22 Nov; S last | `main`'s: 22 Nov – 24 Dec 350 €; from 25 Dec 300 €. With S first the restore is saved on 25 Dec, the same | same |
| H2 | as H1 with the rule (Groceries, then Food back) | 22 Nov; S last | 22 Nov – 24 Dec Groceries; from 25 Dec Food | same |
| AR3 | (round 3) no payday order; page order "this period only": `22 Nov T(A) r22`, `25 Nov A r22` | 22 Nov; S last | `main`'s: T(A) for 22 Nov – 24 Dec; from 25 Dec A | same |
| S14 | (round 3) no payday change; 350 € "from the next period" chosen on 23 Nov in the restart's period: `25 Nov 350 € f r22` | 22 Nov; S last | `main`'s: 300 € to 24 Dec; 350 € from 25 Dec. Row 3 stores the same without the marker and gets 20 Nov. With S first the choice is saved on 25 Dec, the same | same |
| S14b | C waiting, then 350 € "from the next period" chosen on 23 Nov: the save changes C, so `25 Nov 350 € f r22` | 22 Nov; S last | `main`'s: 300 € to 24 Dec; 350 € from 25 Dec | limit |
| R2 | (round 3) "stop at the next period" chosen on 23 Nov in the restart's period: `25 Nov null f r22` | 22 Nov; S last | `main`'s: counts 20–21 Nov and 22 Nov – 24 Dec; stops from 25 Dec | same |
| U | Pay food archived since 1 Nov; "unarchive from the next period" chosen on 23 Nov in the restart's period: `25 Nov 300 € f r22` | 22 Nov; S last | counts again from 25 Dec. Without the marker, from 20 Nov. With S first the unarchive is saved on 25 Dec, the same | same |
| D | a definition "from the next period" chosen on 23 Nov in the restart's period (the 15th's months): `25 Nov f r22` | 22 Nov; S last | `main`'s: the new definition from 25 Dec. Without the marker, from 20 Nov | same |
| D2 | (round 2) a definition change waiting for 25 Nov (no marker), then "from this period on" a definition edit on 23 Nov: `22 Nov f r22` | 22 Nov; S last | `main`'s: 20–21 Nov on the old definition; from 22 Nov the waiting one, which the edit was written into (it lands on the edit's day; build, call 2) | limit |
| X1 | Y moves into group G "from the next period" on 14 Nov (Y's 25 Nov entry: place, `period_id`, no place marker); on 23 Nov Y's limit "from the next period" in the restart's period (the same entry's settings part: `from_restart` 22 Nov) | 22 Nov; S last | the page order from 20 Nov (its place part unmarked, nothing saved between); Y's limit from 25 Dec (held). With S first, the order lands on 20 Nov and the limit is saved on 25 Dec, the same | same |
| X2 | the reverse: Y's limit "from the next period" on 14 Nov (no marker); on 23 Nov Y into G "from the next period" in the restart's period (place part marked 22 Nov) | 22 Nov; S last | Y's limit from 20 Nov; the page order from 25 Dec. With S first, the same | same |
| X3 | the same-day page order: Y into G saved for 25 Nov on 14 Nov (no marker); on 23 Nov Z into H "from the next period" in the restart's period, written into the same 25 Nov order, so the order is marked 22 Nov | 22 Nov; S last | the whole 25 Nov order, Y's move included, from 25 Dec. With S first: Y's move from 20 Nov, Z's from 25 Dec | limit |
| M1 | S14's entry; December's salary early on Fri 18 Dec, no restart in December | 22 Nov; S last, December's entered by 28 Dec | yes, it moves to that salary's day: 350 € from 18 Dec (the restart's range now ends on 17 Dec; rule 4's first start after it). A marked entry on 25 Dec (H1 with S first) is not held (its salary, 18 Dec, is after 22 Nov) and moves to 18 Dec | same |
| M1b | H1 with S first (the restore `25 Dec 300 € f r22`); on 21 Dec a new restart; December's salary dated 18 Dec, entered after that restart | 22 Nov and 21 Dec; December's salary last | the restore from 18 Dec (not held: 18 Dec is after its restart's 22 Nov), so 300 € from 18 Dec; 350 € ends on 17 Dec. A flag would hold it to 24 Jan | same |
| M2 | C saved on Sun 22 Nov from the period 23 Oct – 24 Nov (no restart then), so no marker; on 23 Nov a restart dated **21 Nov** | 21 Nov (made on 23 Nov); S last | C from 20 Nov, row 3's answer: the choice was made before the restart existed. A day-of-saving marker (22 Nov > 21 Nov) would give 25 Dec | same |
| M3 | S14's entry, the restart then undone | none; S last | from 20 Nov, as row 2: no live start on 22 Nov, so it is not held | same |
| M3b | S14's entry; the 22 Nov restart undone, then a new restart on Mon 23 Nov, made after the choice | 23 Nov; S last | as row 3: from 20 Nov (no live start on 22 Nov; the choice was made before the 23 Nov restart). A flag would hold it to 25 Dec | same |
| M4a | C, a restart on the payday itself, no edit | Wed 25 Nov; S | C from 20 Nov: 20–24 Nov and from 25 Nov at 400 € (round 1's call) | same |
| M4b | S first; on 26 Nov "from this period on" 350 € in the restart's period: `20 Nov 400 € f` (C written back), `25 Nov 350 € f r25` | 25 Nov; S first | 20–24 Nov 400 €; 350 € from 25 Nov (held: S is before 25 Nov) | limit, with M4c |
| M4c | S unknown; the same edit changes C itself (same day): `25 Nov 350 € f r25` | 25 Nov; S last | `main`'s: 20–24 Nov 300 €; 350 € from 25 Nov | limit |
| N | M4a's world with S unknown; "from this period on" with nothing changed | 25 Nov; S last | the save writes nothing and marks nothing; M4a's answer stays: C from 20 Nov. A save that changes another field on C's day marks it (M4c's class) | same |

**The rows that depend on when the salary is entered.** Each is a stated limit under the round-3 ruling, and each matches what the user saw when he chose. The departure goes to Pavel as call-late-salary-after-restart.

| Rows | Salary entered first | Salary entered last |
|---|---|---|
| P11 / P10 (a) | 20–21 Nov 400 € Food; 400 € Groceries from 22 Nov, for good | 20–21 Nov 300 € Food; 300 € Groceries 22 Nov – 24 Dec; 400 € Groceries from 25 Dec |
| P11 / P10 (b) | 20–21 Nov 400 €; 350 € from 22 Nov, for good | 20–21 Nov 300 €; 350 € 22 Nov – 24 Dec; 400 € from 25 Dec (the scope pop-up had named C as a later change, and the user kept it) |
| S5 | 20–21 Nov 400 €; 350 € 22 Nov – 24 Dec; 400 € from 25 Dec | 20–21 Nov 300 €; the rest the same |
| S11 (build review) | 20–21 Nov 400 € Food; 400 € Groceries 22 Nov – 24 Dec; 400 € Food from 25 Dec | 20–21 Nov 300 € Food; 300 € Groceries 22 Nov – 24 Dec; 400 € Food from 25 Dec (the P10 (a) class: the one period itself keeps the old limit) |
| S3 (build review) | the edit sets C's own value (400 €) from 22 Nov: 400 € from 20 Nov | the store drops C as an equal neighbour of the edit: 20–21 Nov 300 €, 400 € from 22 Nov |
| S4 (build review) | an edit to 300 € from 22 Nov: 400 € on 20–21 Nov, 300 € from 22 Nov for good | the edit changed nothing when made (300 € then) and left no trace: 400 € from 20 Nov for good |
| S14b | 400 € 20 Nov – 24 Dec; 350 € from 25 Dec | 300 € to 24 Dec (C's 400 € was overwritten on the same day); 350 € from 25 Dec |
| AR / AR first | 20–21 Nov C₀; T(C₀) from 22 Nov | 20–21 Nov the old order; T(A) 22 Nov – 24 Dec; T(C₀) from 25 Dec |
| M4b / M4c | 20–24 Nov 400 €; 350 € from 25 Nov | 20–24 Nov 300 €; 350 € from 25 Nov |
| X3 | Y's move from 20 Nov; Z's from 25 Dec | both from 25 Dec |
| D2 | 20–21 Nov on the definition waiting for the payday | 20–21 Nov on the old definition (its full days and prorating only); from 22 Nov the same in both orders: the waiting definition the edit was written into lands on the edit's day, not on 25 Dec (build, call 2) |

**Could the marker make these agree?** Only by keeping round 1's ranking (`rankedByLanding`, `changedFields`), which brings S5's loss back: the one-period change never ends (the reviewer's §6). The table keeps the round-3 direction instead.

**"This period only"'s restore, written by the app (the r2 ambiguity).** It needs no separate mark:
- a restore that a save from a restart's period creates carries the marker like the choice (H1, H2, AR3);
- where the restore day already holds a payday entry whose value is the restore, the save leaves it unchanged and unmarked, and the entry saved for the restart's day keeps it on `main`'s answer (S5, S11);
- with no restart, an unmarked restore moves to the early salary's day, which is where that period really ends.

Other ambiguities go to D2 and the brainstormer.

**No row is without a right answer.** The order-dependent ones above are stated limits. Option A's fallback is not needed.

**Writers the marker must pass through unchanged.** Each rebuilds entries or versions from named fields and would drop a key it does not name, so each gets a round-trip test in the build:
1. **The codec** (`src/budgets/history.ts`):
   - `encode`/`decodeBudgetHistory`: the two parts' markers separately;
   - `encode`/`decodePeriodHistory`;
   - `encode`/`decodeGroupHistory`;
   - `assembleArrangements` and `disassembleArrangements`.
2. **The column mappers** `historyToColumn` and `historyFromColumn` (`src/db/columnMappers.ts`).
3. **The row and domain mappers** for `BudgetVersion`, `BudgetPeriodVersion`, `ArrangementVersion` and the `Anchored` places and group states:
   - the repositories' `listVersions` and `listArrangements`;
   - the store's `withBudgetVersions` and `withPeriodVersions`;
   - the engine's `budgetVersionsOf` and `definitionsOf`.
4. **The three budget repositories** (`src/db/repositories/budgets/`):
   - `budgets.ts`: create, `changedBudgetHistory`, `replaceBudgetVersionsIn`, `archive`, `restoreArchived`, `listVersions`;
   - `groups.ts`: `replaceArrangements`, which rewrites budgets' and groups' histories, and `listArrangements`;
   - `periods.ts`: create, replace versions, `listVersions`.
5. **The tag merge's rule rewrite** `redirectHistory` (`src/db/tagReferences.ts`), which copies entries whole, and **`repairTags`** (`src/sync/repairTags.ts`) through it.
6. **Keep history:** `TagsRepository.archiveWithHistory`, through `writeVersionsIn`; `widenRules` and `keepHistory` (`src/stores/budgets.ts`).
7. **A1's `pastChangeOf` simulation** (`withEdit` → `withBudgetVersions`, `withPeriodVersions`, `arrangementsAsRead`): it must build the same entries, markers included, as the real write.
8. **`marked`** (`src/stores/budgets.ts`): it builds `{from, value, follows}`. It must set the marker only on entries the save creates or changes on a named day, and carry an existing entry's marker for every other day, because `applyFieldChange` and `changed` return `{from, value}`.
9. **`archiveStateOf`** (`src/stores/budgets.ts`), the archive's Undo record: it builds `{from, value, follows}`. An Undo through `restoreArchived` must not clear markers.
10. **The store's other version writers:** `settingsWritten`, `periodChange`, `arrangementChange`, the start move.
11. **The engine's write-backs:** `effectiveVersions`, `definitionsAsApplied` (`effectiveDefinitions`), `arrangementsAsApplied`, and `latestSavedKeepingFollows` (`src/budgets/versions.ts`).
12. **Sync** merges and hashes whole rows, so nothing there handles entries.

The build also tests that:
- a save that changes nothing writes nothing (row N);
- `changedBudgetHistory`, which compares the written history with the stored one, never writes for a marker alone.

**Built in earlier rounds and removed in this one** (the new rule makes them dead or wrong):
- PERIOD-13.6's refusals, for settings and page orders, with their tests. The rule is marked retired, never deleted.
- Round 1's `rankedByLanding` and `changedFields`.
- Round 2's payday-restart guard: replaced by the marker (M4b).
- Round 2's page-order clamp: replaced by the round-3 direction.
- The tests of each.

### Task A3: Import matching: MATCH-12.14 (a pending line within ±60 s) and MATCH-10.8 (an evidence pair adds without waiting)

Design §8.4 (MATCH-12.14, MATCH-10.8). Slug `p2-import-match`. Model: Opus (a decision table). Needs: nothing (see "Wave 5" on the import session).

**Files:**
Modify: `src/import/keys.ts`, `src/import/match.ts`, `src/import/review.ts`, `src/import/__tests__/keys.spec.ts`, `src/import/__tests__/match.spec.ts`, `src/import/__tests__/review.spec.ts`, `docs/stories/import-matching.md`, `docs/import-map.md`

Read first:
- `lookUp` (`src/import/keys.ts:425-780`): `pairing` (`:659`), the second phase (`:690-710`), the day phase, and `Recorded`'s `pending_ambiguous` (`:350-360`);
- `holdsInReview` (`src/import/keys.ts:836`, its pending branch at `:922`), which also calls `lookUp`;
- the review's waiting ambiguous lines (`src/import/review.ts:1407-1580`);
- `matchPair` (`src/import/match.ts:356`) and its call (`review.ts:1766`);
- `Pair.evidence` (`src/import/pairs.ts:33`).

**MATCH-12.14:**
- `pairing` gains a third result, `near`, when both lines have a started moment within 60 s (not the same second), on the same account, the same product, and amounts within `pendingPercent`.
- A `near` candidate never completes by itself. It gives `pending_ambiguous` with a new reason, `moment`, when it is the line's one candidate that no other line wants, and `several` otherwise.
- The review words its wait (call): "Your pending row may be it: it started 28 s earlier." (or "later"). The default stays as for `text`: it completes the pending row on the user's tick.
- A `dayBlocked` row pairs only at its own second, as today.

| # | Pending started / line started | Result |
|---|---|---|
| 1 | 07:55:12 / 07:55:12 | completes (sure, as today) |
| 2 | 07:55:12 / 07:55:40 (28 s) | waits, `moment`, the pending row proposed |
| 3 | 07:55:12 / 07:56:12 (60 s) | waits, proposed |
| 4 | 07:55:12 / 07:56:13 (61 s) | new (as today) |
| 5 | 07:55:40 / 07:55:12 (the line 28 s earlier) | waits, proposed |
| 6 | Two pending rows (two transactions) within 60 s, same amount | waits, `several`, no row preselected |
| 7 | One row at the same second and one 20 s away | the same-second row completes; the near row stays for other lines |
| 8 | Two completed lines, each 20 s from one pending row | both wait, `several`, no default |
| 9 | The pending row already completed (`replaced`, or claimed in the second phase) | not a candidate |
| 10 | Within 60 s, another account | new |
| 11 | Within 60 s, the amount outside `pendingPercent` | new |
| 12 | Within 60 s, another product | new |
| 13 | The pending row has no started time (a PDF's pending line) | by day, as today |
| 14 | A reverted line 30 s from a pending row | waits, the pending row proposed for deletion (`delete_pending` as default) (call) |
| 15 | A `dayBlocked` row, 20 s away | new (as today: only its own second pairs it) |
| 16 | Pending and completed lines both staged in one review (the pending line from an earlier file, not imported yet), 28 s apart | the pending line waits `pending_completed` with the completed line proposed (`holdsInReview`) |
| 17 | The user picks "a transaction of its own" on a `moment` wait | a new transaction beside the pending one (as for `text`) |

**MATCH-10.8:**
- `matchPair` takes the pair's `evidence` (`review.ts:1766` passes `pair.evidence`).
- With `identifier` and exactly one near row, it returns `added(…)`, as a single line with the same evidence does (R1.23).

| # | Pair evidence | Rows within the add window | Rows within `transferDays` | Result |
|---|---|---|---|---|
| 1 | `identifier` | none | one | added to it (new) |
| 2 | `identifier` | none | two | waits, `transfer_suggested`, none preselected (as today) |
| 3 | `same_second` | none | one | waits, `transfer_suggested`, proposed (as today) |
| 4 | `identifier` | one | — | added (as today) |
| 5 | `identifier` | none | one, claimed by another line | not a candidate (as today) |

- [ ] **Step 1: Write the failing tests:**
  - `keys.spec.ts`: rows 1–15 of MATCH-12.14 against `lookUp`, and row 16 against `holdsInReview`;
  - `review.spec.ts`: rows 2 (the wait's words and its default), 14 and 17 through the review;
  - `match.spec.ts`: MATCH-10.8 rows 1–5.
  - Every moment and amount is invented.
- [ ] **Step 2: Run** the three specs: MATCH-12.14 rows 2, 3, 5, 6, 8, 14 and 16 and MATCH-10.8 row 1 FAIL.
- [ ] **Step 3: Implement.** Update the `lookUp` comment (point 3) and the `Recorded` comment for `moment`.
- [ ] **Step 4: Stories, and the import map:**
  - MATCH-12.14 becomes a plain rule with row 2's example. Its `[gap]`, its Gaps line and its "Declined or undecided" line ("Whether a Revolut line keeps its started time…") go, or the last says what the samples have not shown;
  - MATCH-10.8 becomes a plain rule with its example, minus `[conflict]` and its Gaps line;
  - `docs/import-map.md` gets the new reason where it lists `lookUp`'s results, if it lists them.
  - Then `node scripts/check-stories.mjs`.
- [ ] **Step 5: Run** the specs, `src/stores/__tests__/importReview.spec.ts`, `src/stores/__tests__/importReviewDecide.spec.ts` (both read only) and `npm run test:zones -- --files <changed specs>`.
- [ ] **Step 6: Commit** `feat(import): a completed line proposes its pending line within 60 s; an evidence pair adds to the typed transfer (MATCH-12.14, MATCH-10.8)`.

**Behaviour-change IDs expected:** none; the MATCH area is not tagged beyond the first part's fixes. A changed tagged test still gets its line.

**Acceptance:**
- Every row of both tables has its test.
- No `near` candidate completes without the user's tick.
- The import's line keys are unchanged; `npm run test:samples` runs at the gate.

### Task A4: Restores: an account, merchant, place or journey that another device used, unseen by the deleting one, comes back after a sync (ACCT-11.6, TAGS-07.7)

Design §8.3 (the restores only; no sync history). Slug `p2-restores`. Model: Opus (a decision table, convergence). Needs: nothing.

**Files:**
Modify: `src/sync/repairTags.ts`, `src/db/tagReferences.ts`, `src/sync/mergeEngine.ts`, `src/sync/types.ts`, `src/sync/__tests__/repairTags.spec.ts`, `src/sync/__tests__/mergeDatabases.spec.ts`, `docs/stories/accounts.md`, `docs/stories/tags.md`, `docs/stories/sync.md`, `docs/scenarios/2026-05-22-database-sync-scenarios.md`
Create: `src/sync/repairAccounts.ts`, `src/sync/__tests__/repairAccounts.spec.ts`, `src/sync/__tests__/cornerCases/restores.spec.ts`, `src/sync/__tests__/restoresProperty.spec.ts`

Read first:
- `repairTags`'s step 2 (`src/sync/repairTags.ts:45-51,148`) and `deletedCategoriesInUse` (`src/db/tagReferences.ts:366`);
- `mergeDatabases` (`src/sync/mergeEngine.ts:115-160`);
- CLAUDE.md "Repairs must make the devices converge".
- the deletes these restores must leave alone: `TagsRepository.softDelete` (`src/db/repositories/TagsRepository.ts:897-903`, which guards categories only), TAGS-07.1 and TAGS-07.2 (`docs/stories/tags.md:217-221`), and the accounts store's guard (`src/stores/accounts.ts:210-248`; `AccountsRepository.softDelete` checks budgets only, `:293-303`).
- Checked 2026-12-10: deleting a tag writes only its `tags` row and lifts its children (`TagsRepository.softDelete`); deleting an account writes only its `accounts` row. So a restore has no detail row to bring back.

**Build:**
- **Only the race restores** (Ruling B2: Pavel's card asked about "Something deleted on one device but used offline on another"). A deleted, unmerged account, merchant, place or journey is restored only when a live transaction references it (for an account, also a live balance correction) that **the side holding the tombstone did not have, live with that reference, before the merge**.
  - The side holding the tombstone is the side whose row was a tombstone before the merge; the merged tombstone came from it.
  - A delete made with its uses in view stands: TAGS-07.1 allows deleting a merchant, place or journey in use, and the rows keep it, hidden (TAGS-07.2). The categories' step stays as it is (any live use restores), since a category in use cannot be deleted on a device.
  - Accounts follow the same rule. The accounts store refuses to delete an account with live transactions or corrections (ACCT-11.2, ACCT-11.3), so in practice every live use of a deleted account came from the other side.
- **The mechanism: a per-side snapshot taken before the merge,** as `tagsBefore` is.
  - `mergeDatabases` reads each side's live references before the table merges, beside `tagsBefore`: transaction id → `merchant_id`, `location_id`, `journey_id`, `account_id__from`, `account_id__to`; correction id → `account_id`. It may limit them to the ids either side holds as a tombstone. It passes them to `repairTags` step 2 (a `deletedTagsInUse` beside `deletedCategoriesInUse`) and to `repairAccounts(tx, before)`, with an accounts snapshot (scan M12).
  - A reference counts by the merged rows after step 1's redirect. A reference the redirect made (a tag merged into the deleted one on the other side) is one the tombstone side did not have, so it restores, as the categories' step counts "moved there by the redirect".
  - Every device that makes this merge computes the same set from the same two before-states. The first merge that brings the tombstone and the unseen use together restores. Its restored row then wins on every other device by plain change detection, since that device's tombstone is unchanged against its base.
  - Not timestamps: a row recorded offline at 09:00 and unseen by a 10:00 delete must restore, and a hidden row edited after a deliberate delete must not.
- **Limits, stated in the stories and in A4's report:**
  - both sides holding the tombstone: it stays deleted, since no side used it live unseen;
  - a transaction's delete undone on the deleting device after the tag's or account's delete: that device has the use in view, so it stays deleted (hidden, TAGS-07.2).
- `repairAccounts(tx, before)` runs right after `repairTags` in `mergeDatabases` and before `recalculateBalances`.
- **Convergence:** a restore takes the row as the side where it was live had it, stamped one millisecond after its delete, or at the row's own time when that is later: the categories' rule. Every device then writes the same row.
- **The trace without a history page:** each restore is returned as a `delete-undone` conflict on its table (`accounts` or `tags`). Settings counts it in the last sync's conflicts, as it counts the categories' restores today. No sync history entry is written; that page is parked. The `delete-undone` comment in `src/sync/types.ts` names the new kinds.

| # | Case | After both devices synced |
|---|---|---|
| 1 | An account deleted on A; B, offline, records 2 expenses on it | restored on both; its balance counts them; one `delete-undone` conflict on each device |
| 2 | An account deleted on A; nothing live uses it | stays deleted; no conflict |
| 3 | An account deleted on A; only a live balance correction on B uses it | restored |
| 4 | A merchant deleted on A; B records a row with it | restored, as a merchant |
| 5 | A place deleted on A; B's row uses it | restored |
| 6 | A journey deleted on A; B's row uses it | restored |
| 7 | A merchant deleted on A; B's row with it was deleted too | stays deleted |
| 8 | Both devices sync, in either order | the same restored row on both (same stamp); the hashes match |
| 9 | After a restore, A deletes it again (its guards allow); B adds no row | stays deleted |
| 10 | After a restore, A deletes it again while B, offline, records another row | restored again on the next merge, a new conflict |
| 11 | A merged merchant (`merged_into_id` set) referenced by B's row | not restored; the reference moves to the merge target (step 1, as today) |
| 12 | A place restored whose linked merchant is deleted, and no live row uses that merchant | the place is live; the merchant stays deleted; the place's row shows its merchant as deleted (as today) |
| 13 | An account restored whose group was deleted meanwhile | shows with the accounts in no group (ACCT-05.8) |
| 14 | Something named only by an import rule's outcome, a journey period or a budget's rule | stays deleted (only live transactions, and for accounts live corrections, count) |
| 15 | A restored merchant, place or journey whose parent is deleted | comes back under the parent's nearest live ancestor, or at the top level (step 3) |
| 16 | A merchant used by 3 live rows is deleted on A, and both devices had those rows; A syncs, then B | stays deleted on both; no conflict; the rows keep it, hidden (TAGS-07.2) |
| 17 | The same for a place, and for a journey | stays deleted on both; no conflict |
| 18 | A deletes a merchant used by 3 rows; B, offline, adds a 4th row with it | restored on both (the 4th row's reference came from B); one `delete-undone` conflict |
| 19 | Both sides hold the merchant's tombstone, and a live row references it | stays deleted (a limit: no side used it unseen) |
| 20 | On A, a row's delete is undone after the merchant it uses was deleted | stays deleted after the sync (a limit: A had the use in view) |

Rows 1, 3–6 and 10 are races: in each, the using row is one the deleting side did not have.

**The property test** (`restoresProperty.spec.ts`; `seededRandom` and `distinctCases()` from `src/test-utils/seededRandom.ts`, the two-device harness from `devices.ts`):
- random sequences of: create an account, merchant, place or journey; record a row using one; delete one; delete a row; sync A; sync B. A device may stay offline for several steps.
  - The generator deletes an account only when the deleting device has no live transaction or correction on it (ACCT-11.2, ACCT-11.3, the store's guard). It deletes a tag of these kinds freely (TAGS-07.1).
  - It records which references each device had live when it deleted.
- After each sequence, both devices sync twice, in a random order. Then assert, each in one direction:
  - the hashes are equal;
  - no live transaction or correction references a deleted account;
  - no spurious restore: a tag deleted with every live use in view, on a device whose delete no new use elsewhere raced, stays deleted;
  - every reported restore names a live reference the deleting side did not have.
- Report `cases.count`, not runs. A4's report names any case these invariants do not cover.

- [ ] **Step 1: Write the failing tests:**
  - `repairAccounts.spec.ts`: rows 1–3, 9, 10 and 13 at the repair level;
  - `repairTags.spec.ts`: rows 4–7, 11, 12, 14, 15, 19 and 20;
  - `cornerCases/restores.spec.ts`: rows 1, 4, 8, 16, 17 and 18 with two devices;
  - the property test.
  - Titles: "ACCT-11.6 …" for accounts, "TAGS-07.7 …" for the tag kinds, "SYNC-07.3 …" where a test checks the sync result's report.
- [ ] **Step 2: Run** them: FAIL.
- [ ] **Step 3: Implement.** Do not edit `src/sync/__tests__/devices.ts`, `src/sync/__tests__/helpers.ts` or `src/sync/__tests__/fakes.ts` (S1 uses them in this wave); seed through `device.db` and the repositories.
- [ ] **Step 4: Stories and the scenarios doc:**
  - ACCT-11.6 and TAGS-07.7 become plain rules with the design's examples. Their `[gap]`, their Gaps lines and their "Declined or undecided" lines go; the source keeps Pavel's earlier "3 — no" and adds his pick A of 2026-12-10. Each says: restored when another device used it after the delete, unseen by the deleting device; a delete made with its uses in view stands (TAGS-07.1); and the two limits (rows 19 and 20);
  - SYNC-07.3 widens to the four kinds;
  - the "Tag repairs" section of `docs/scenarios/2026-05-22-database-sync-scenarios.md` gains the restores and `repairAccounts`.
  - Then `node scripts/check-stories.mjs`.
- [ ] **Step 5: Run** the specs, `src/sync/__tests__/convergence.spec.ts`, `src/sync/__tests__/cornerCases/categories.spec.ts`, `src/sync/__tests__/hashDatabase.spec.ts`, `npm run test:zones -- --files <changed specs>` and `npm run stories:coverage -- --area ACCT`.
- [ ] **Step 6: Commit** `feat(sync): restore an account, merchant, place or journey another device used unseen (ACCT-11.6, TAGS-07.7)`.

**Behaviour-change IDs expected:** ACCT-11.6 if a tagged test pinned the old "stays deleted" (check `stories:coverage -- --area ACCT`); SYNC-07.3 if a tagged test names categories only.

**Acceptance:**
- Every row has its test.
- The property test reports its distinct cases.
- The report gives the CLAUDE.md replacement for "restore categories still in use" (Sync tables) for D2.

### Task N1: Transactions page minors: Jump to a date, rates on reconnect, Undo toasts, the TZ-04.1 test

The TASKS deferred minors "Jump to a date" (both lines), "Rates for a pair" and "Undo toasts", and the TZ-04.1 part of "Import tests". Slug `p2-txpage-minors`. Model: Sonnet. Needs: nothing.

**Files:**
Modify: `src/components/DateInput.vue`, `src/components/__tests__/DateInput.spec.ts`, `src/components/transactions/TransactionFilterBar.vue`, `src/components/transactions/__tests__/TransactionFilterBar.spec.ts`, `src/views/useDayRates.ts`, `src/views/__tests__/useDayRates.spec.ts`, `src/views/TransactionsView.vue`, `src/components/transactions/UndoToast.vue`, `src/components/transactions/__tests__/UndoToast.spec.ts`, `src/views/__tests__/TransactionsView.dialog.spec.ts`, `src/views/__tests__/TransactionsView.spec.ts`, `docs/stories/transaction-dialog.md`

- **Jump to a date:**
  - `DateInput`'s calendar opens on the month of the day typed so far, once it parses as a whole ISO day, not on the current month. This holds in the transaction dialog's date field too.
  - A keyboard-only close of the panel (Shift+Tab to Filter, then Enter) takes the typed day like a tap outside. The first part's seam fix 1 says a day is taken when the reader closed the panel.
  - `DateInput` unmounted while its calendar is open leaves no `keydown` listener on `document`. Close the overlay first, or remove the listener; the test counts the document's listeners.
- **Rates for a pair:**
  - A pair whose ask on `online` again gave only an earlier day's rate is not asked again on later `online` events while the page stays open. It is asked again when the page opens again or the day changes (call; the first part's calls 43 and 107 accepted one ask, and this keeps it to one per visit).
  - A pair a partly written batch resolved counts as resolved.
- **Undo toasts:**
  - Stacked toasts share one width at PC width: the key hint no longer widens the newest one, or each toast reserves its room.
  - A test pins call 38 of the first part: re-deleting an id with a live entry drops the old entry and adds the new one at the end.
  - On a re-read after another tab's merge (the `revision` watch), an entry whose row is live again is dropped and its toast goes (call). Add a sentence to TXN-13.8.
- **TZ-04.1:** the test "TZ-04.1 unfolds and folds the Later rows in place…" (`TransactionsView.spec.ts:618`) checks only the unfolding.
  - Strengthen it to check what TZ-04.1 says: "today" is the device's date, and a row of a later day sits under Later. Name the zones.
  - If that cannot be done in this spec, drop the ID from its title (`Behaviour-change: TZ-04.1 …`) and say so.

- [ ] **Step 1: Write the failing tests**, one per point above. Tagged ones: "TXLIST-11.7 …" (Jump to a date), "RATES-08.4 …" (rates), "TXN-13.8 …" (toasts), and TZ-04.1.
- [ ] **Step 2: Run** the specs: FAIL, except the call-38 pin, which passes.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Stories:** TXN-13.8 gains the sentence about a row another tab brought back. Run `node scripts/check-stories.mjs`.
- [ ] **Step 5: Run** the specs, `src/components/transactions/dialog/__tests__/WhenField.spec.ts` (`DateInput` is shared) and `npm run test:zones -- --files <changed specs>`.
- [ ] **Step 6: Commit** `fix(transactions): Jump to a date's calendar and keyboard close, one re-ask per visit, toasts of restored rows`.

**Behaviour-change IDs expected:** TXLIST-11.7, RATES-08.4 and TXN-13.8 where an existing tagged test's expectation changes; TZ-04.1.

**Acceptance:** each minor has a test that failed before its fix, except the call-38 pin.

### Task N2: Sync and Settings minors: the refused-save message, Settings after another tab's sync, the sync refresh

The TASKS deferred minors "Sync settings", "Settings after a sync" and "Sync refresh". Slug `p2-sync-minors`. Model: Sonnet. Needs: nothing.

**Files:**
Modify: `src/views/SettingsView.vue`, `src/views/useSyncSettings.ts`, `src/syncRefresh.ts`, `src/views/__tests__/SettingsView.spec.ts`, `src/views/__tests__/useSyncSettings.spec.ts`, `src/__tests__/syncRefresh.spec.ts`

- **The refused-save message.** Reproduce it first: under refused storage, type a token, then click a provider radio; the one message moves under the radios while the token field empties.
  - If that is exactly what the first part's calls 46 (the old value comes back) and 52 (one message under the Active choice) give, it stands. Pin it with a test titled "SYNC-01.11 …" and say so in the report.
  - Otherwise make the token's refusal show once under the Active choice like the radios'.
- **Settings after another tab's sync.** A receiving tab's Settings page reads the last-known remote state and the last sync error again from storage (the `moneytracker.sync.` keys) when another tab's merge is announced.
  - Its own "last sync" line, which tells of the sync this tab ran, goes once another tab's sync is newer (call).
  - Use `listenForMerges`' callback or a `storage` event. Test it with two instances.
- **The sync refresh:**
  - The entry chunk: `readAgainAfterSync` imports the accounts, tags, currency-formats and transactions stores lazily, as it already imports the budgets store. Compare `dist/assets/index-*.js` sizes with `main` after `npm run build` and report both. If the shell imports those stores anyway, so the chunk does not shrink, say so; the point then stands.
  - The `budget_counts` race: the merging tab announces the merge once its own `readAgainAfterSync()` has settled, the budgets load and its counts rewrite included. The receiving tab then reads rows already rewritten. The first part's call 98 stays: a merge whose upload failed still announces.

- [ ] **Step 1: Write the failing tests:** the receiving tab's state, the announce order, and the refused-save case. Title them "TXLIST-17.4 …" where they extend that rule's tests.
- [ ] **Step 2: Run** the three specs: FAIL, or the refused-save pin passes (see above).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the specs, `src/__tests__/startupWork.spec.ts` and `npm run build`. Report the entry chunk's size before and after.
- [ ] **Step 5: Commit** `fix(sync): Settings follows another tab's sync; the merge is announced after this tab's re-read`.

**Behaviour-change IDs expected:** TXLIST-17.4 if the announce order changes a tagged test; SYNC-01.11 if one changes.

**Acceptance:**
- A receiving tab's Settings shows the newest last-known state.
- The report names the entry chunk's sizes.

### Task N3: Import minors: the failed Import's page, held-back Imports, `discard()`, the readers' string checks, the TZ-12.4 tag

The TASKS deferred minors "Import page" (both lines), "Statement readers" and the TZ-12.4 part of "Import tests". Slug `p2-import-minors`. Model: Sonnet. Needs: nothing.

**Files:**
Modify: `src/views/ImportView.vue`, `src/stores/importReview.ts`, `src/import/unreadRows.ts`, `src/import/revolutSavings.ts`, `src/import/revolutPdf.ts`, `src/views/__tests__/ImportView.spec.ts`, `src/stores/__tests__/importReviewKeeps.spec.ts`, `src/stores/__tests__/importReviewTwoTabs.spec.ts`, `src/import/__tests__/unreadRows.spec.ts`, `src/import/__tests__/revolutSavings.spec.ts`, `src/import/__tests__/revolutPdf.spec.ts`, `src/import/__tests__/zones.spec.ts`, `docs/stories/import-staging.md`

- **A held-back Import with seen-before lines staged** still replaces the failed record. Fix it: an Import whose every picked line was held back keeps the failed record and its Undo, whether or not seen-before lines are staged (STAGE-16.10, STAGE-08.16). Test: "STAGE-16.10 …".
- **`discard()`** clears `store.undoError`. The page's `dismissedError` workaround goes if nothing else needs it.
- **Tests of their own:** Save now clears `failed_import`; another tab reads `failed_import` (`importReviewTwoTabs.spec.ts`).
- **The counts said twice** (the first part's ruling I6): the page shows each count once. `failureWords` stays the error's text, and STAGE-16.10's exact copy, "Imported N of M lines", stays beside the Undo. The page decides how.
- **The phone layout of the failed-Import section:** look at it at 390 px through the headless Playwright MCP, opening and closing your own tab, and fix what crowds. Send the screenshot paths with the report (`.playwright-mcp/<name>.png`).
- **The readers' string-coupled checks** (`unreadRows.ts:34`, `revolutSavings.ts:226`) use a typed error or code instead of matching message text. The notes' words are unchanged.
- **Stands:** a PDF whose every row is left out is read with no lines and a note, while such a savings file is refused. That is the first part's calls 74 and 75, ruled at wave 1's triage as rare and cheap to change.
- **TZ-12.4** on "TZ-12.2 TZ-12.4 a journey with no start is skipped" (`zones.spec.ts:85`) checks no clause of TZ-12.4. Remove TZ-12.4 from its title, with `Behaviour-change: TZ-12.2, TZ-12.4 retitled: TZ-12.4 dropped from the title; the test checks TZ-12.2 only (G2 deferred minor)`. The trailer names both IDs: the gate's `behaviour` step requires every ID of a changed test (`scripts/check-behaviour-change.mjs:657`).

- [ ] **Step 1: Write the failing tests:** the held-back case, `discard()`, the two staging-value tests, and the readers' typed errors.
- [ ] **Step 2: Run** the specs: the held-back case and `discard()` FAIL.
- [ ] **Step 3: Implement.** Look at the phone layout. Retitle the TZ-12.4 test.
- [ ] **Step 4: Stories:** STAGE-16.10 or STAGE-08.16 gains "seen-before lines staged or not" if its text leaves that open. Run `node scripts/check-stories.mjs`.
- [ ] **Step 5: Run** the specs, `src/stores/__tests__/importReview.spec.ts` (read only), `npm run test:zones -- --files <changed specs>` and `npm run stories:coverage -- --area TZ`.
- [ ] **Step 6: Commit** `fix(import): a held-back Import keeps the failed record; discard clears the Undo error; typed checks in the readers`.

**Behaviour-change IDs expected:** TZ-12.2 and TZ-12.4 (the retitle); STAGE-16.10 if a tagged expectation changes.

**Acceptance:**
- The screenshots are in the report.
- No reader's note changes its words.

### Task N4: Test tools: the journey helper, the behaviour check, the tag tool

The TASKS deferred minors "Journey helper" (both lines), "Behaviour check" and "Tag tool". Slug `p2-test-tools`. Model: Sonnet. Needs: nothing.

**Files:**
Modify: `src/test-utils/journey.ts`, `src/test-utils/__tests__/journey.spec.ts`, `scripts/check-behaviour-change.mjs`, `scripts/__tests__/check-behaviour-change.spec.ts`, `scripts/stories/tag-tests.mjs`, `scripts/__tests__/tag-tests.spec.ts`, `docs/plans/2026-12-10-stories-build-design.md`

- **The journey helper:**
  - `rowsUnder` searches the topmost open dialog (`[role="dialog"]`) when one is open, and the page otherwise (call).
  - `goTo(path, { remount: true })` leaves and re-enters the page, so it reads its stores again. Without the option, `goTo` behaves as today. The header comment says when to use it.
- **The behaviour check:**
  - A hook or test that gains a `testInfo` parameter used only for `testInfo.setTimeout(…)` needs no record; any other use of it still counts.
  - Add the two forms the ledger noted with no test: `test.info().skip()` and `test.fail()` count.
  - Add the rows to design §4.1's table.
- **The tag tool** lists citations with no quoted title ("cited without a title: <file> › <text>", with their count) instead of ignoring them.

- [ ] **Step 1: Write the failing tests:** `rowsUnder` with the Count-in dialog open, `goTo` with `remount`, the `testInfo` timeout rows, the two skip forms, and the tag tool's list.
- [ ] **Step 2: Run** the three specs: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the specs, `npx vitest run src/journeys` twice, and `GATE_ONLY=behaviour bash scripts/gate.sh` on the branch.
- [ ] **Step 5: Commit** `test(tools): rowsUnder in the open dialog, goTo remount, testInfo timeouts free, untitled citations listed`.

**Acceptance:**
- The journeys pass unchanged.
- The report gives the CLAUDE.md replacement for the gate's `behaviour` line ("a timeout … need none") for D2.

## Wave 6

### Task R2: The seam review of wave 5

Slug none: read-only, from the main checkout. Model: Opus. Needs: every wave-5 task.

**Files:** none (a report to the manager; findings with evidence).

- [ ] **Step 1: Review the seams, probing rather than only reading:**
  - **Budgets (A1 × A2).** With an early salary and a later restart (A2, row 1), move a budget's start earlier (A1, row 2). Does the question list the periods the engine now counts? Does PERIOD-13.5's landing change what `pastChangeOf` compares?
  - **The import (A3 × N3).** Stage a `moment` wait line, hold it back, and Import the rest while a failed record stands. Is the record kept? Does the wait's line survive Undo?
  - **Sync (S1 × A4).** Merge a remote with a `synced_settings` row and a restore in one merge. Do the hashes match on both devices? Does `repairAccounts` run before `recalculateBalances`? Run the property test with another seed.
  - Run `npm run test:zones -- --all` and `npm run stories:coverage -- --json`.
- [ ] **Step 2: Report** findings as CLAUDE.md asks (file:line, a concrete trigger, the path). Each finding that needs code becomes a ROUTE line to A6 (budgets), Z1 (import, sync) or a small task of wave 6 (R2a, R2b…).

**Acceptance:** each probe is reported as run or not run. No finding is a "could theoretically".

### Task A5: TAGS-11.9: a merchant's name finds its stores in the Places filter

Design §8.4 (TAGS-11.9). Slug `p2-places-filter`. Model: Sonnet. Needs: A4 (`tags.md`).

**Files:**
Modify: `src/tags/tree.ts`, `src/views/TagsView.vue`, `src/tags/__tests__/tree.spec.ts`, `src/views/__tests__/TagsView.spec.ts`, `docs/stories/tags.md`

**Interfaces:**
- `tagMatches` (`src/tags/tree.ts:116`) stays.
- A new `placeMatch(tag, query, merged, merchantNames): 'own' | 'merchant' | null` matches a place by its own names first, then by its linked merchant's names (`location_details.merchant_id`, through `store.detailLinks`).
- The tree's sort among siblings, while filtering: places matching by their own names first, then those found through the merchant, each by name.
- The Merchant dropdown stays.

| # | Places | Typed | Shown, in order |
|---|---|---|---|
| 1 | "Rewe online" (no merchant); "Alexanderplatz" (merchant Rewe) | "Rewe" | Rewe online, then Alexanderplatz |
| 2 | "Alexanderplatz" (merchant Rewe, whose other name is "REWE Markt") | "markt" | Alexanderplatz |
| 3 | A place whose merchant is deleted | the merchant's name | not shown (a deleted merchant's names do not match) |
| 4 | "Rewe online"; "Alexanderplatz" (merchant Rewe); the Merchant dropdown set to Lidl | "Rewe" | nothing (the dropdown still filters) |
| 5 | A merchant merged into Rewe; a place linked to the merged one | "Rewe" | shown (links follow the merge, as `detailLinks` does) |
| 6 | Places under a parent "Berlin", matching through the merchant | "Rewe" | "Berlin" shown as their ancestor, open |

The examples are invented, from the design's "Rewe online" note.

- [ ] **Step 1: Write the failing tests:** `tree.spec.ts` (rows 1–3 and 5 for `placeMatch` and the order) and `TagsView.spec.ts` (rows 1, 4 and 6), titled "TAGS-11.9 …".
- [ ] **Step 2: Run:** FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Stories:** TAGS-11.9 becomes a plain rule with row 1's example and Pavel's note on the ranking. Its `[conflict]`, its Gaps line and the "Decided, not built yet" line (`tags.md:412`) go, if the dialog part stays undecided. Run `node scripts/check-stories.mjs`.
- [ ] **Step 5: Run** the specs, the map's spec (`src/tags/__tests__/locationsMap.spec.ts`, since the map shows what the filter lets through) and `npm run test:zones -- --files <changed specs>`.
- [ ] **Step 6: Commit** `feat(tags): a merchant's name finds its stores in the Places filter, own names first (TAGS-11.9)`.

**Acceptance:**
- Every row has its test.
- The map shows the same places as the list.

### Task A6: PILE-08.9: a deleted purchase takes its spread with it; an amount change offers to redo it

Design §8.4 (PILE-08.9; Pavel's yes of 2026-12-10), and the TASKS deferred minor "Move dialog". Slug `p2-spread-follows`. Model: Sonnet, with the table below (the brief's model; its rows interact little). Needs: A1 (`src/stores/budgets.ts`, `budgets.spec.ts`), and R2's budget findings routed.

**Files:**
Modify: `src/db/repositories/TransactionsRepository.ts`, `src/db/repositories/budgets/moves.ts`, `src/budgets/repository.ts`, `src/stores/transactions.ts`, `src/stores/budgets.ts`, `src/components/budgets/CountedRowItem.vue`, `src/components/budgets/SpreadDialog.vue`, `src/components/budgets/spreadForm.ts`, `src/components/budgets/MoveDialog.vue`, `src/views/BudgetView.vue`, `src/components/transactions/dialog/TransactionDialog.vue`, `src/db/repositories/__tests__/TransactionsRepository.spec.ts`, `src/db/repositories/__tests__/TransactionsRepository.bulk.spec.ts`, `src/stores/__tests__/budgets.spec.ts`, `src/stores/__tests__/transactions.spec.ts`, `src/components/budgets/__tests__/SpreadDialog.spec.ts`, `src/components/budgets/__tests__/spreadForm.spec.ts`, `src/components/budgets/__tests__/MoveDialog.spec.ts`, `src/views/__tests__/BudgetView.spec.ts`, `src/components/transactions/dialog/__tests__/TransactionDialog.spec.ts`, `docs/stories/budget-piles.md`

Read first:
- `softDelete`, `restore` and `writeBatch`'s delete and revive (`src/db/repositories/TransactionsRepository.ts:345,700-730,974,1025`);
- the store's `spread` (`src/stores/budgets.ts:1874`);
- `CountedRowItem`'s `spreadable` (`:63`).

**Build:**
- **One delete path.** The moves go inside `softDeleteRow` (`TransactionsRepository.ts:345`), which all three deletes call: `softDelete`, `writeBatch`'s delete and `convertIncomeToCorrection` (`:1004`). Whenever a transaction is soft-deleted, the live moves whose `spread_of` is it are soft-deleted in the same database transaction, with the same `deleted_at_utc` stamp.
- **Undo.** `restore` brings back the moves whose `spread_of` is it and whose `deleted_at_utc` equals the transaction's.
- The budgets store reads its moves again after such a delete or restore, as it reads after a transaction write.

| # | What happens | The moves (`spread_of` = the purchase) | What the user sees |
|---|---|---|---|
| 1 | The purchase is deleted (dialog or list) | its live spread moves are soft-deleted in the same database transaction, with its stamp | the Budget page shows neither |
| 2 | Undo of that delete | the moves deleted with it come back | as before the delete |
| 3 | One move of the spread was deleted by hand earlier; then the purchase is deleted and undone | the hand-deleted move stays deleted | — |
| 4 | A move made by hand (`spread_of` null) | untouched | — |
| 5 | The import's Undo deletes a spread purchase (`writeBatch` delete) | soft-deleted too, with the same stamp | — |
| 6 | The import revives a deleted purchase (`writeBatch` create over a tombstone) | stay deleted: a revive is not an Undo (call) | the purchase without a spread |
| 7 | The purchase's amount is changed in the transaction dialog | unchanged | a note under the amount (call): "This purchase is spread over later periods of <budget>. After this change the spread no longer fits: use Redo the spread on its row on <budget>'s page."; Save stays enabled |
| 8 | Its day, category or note changed | unchanged | no note (PILE-08.11 keeps the day and budget cases open) |
| 9 | A counted purchase with live spread moves, on the Budget page | — | its row offers "Redo the spread…" (short "Redo spread", aria "Redo the spread of <name>…") in place of "Spread over periods…"; the dialog opens prefilled for the current amount (`spreadPlan`) |
| 10 | Redo, then Save | the old spread's moves soft-deleted and the new ones written, in one database transaction | the new moves |
| 11 | Redo, then Cancel | unchanged | — |
| 12 | Another device deletes the purchase | the moves' tombstones arrive with it (written there in the same transaction) | as row 1 |
| 13 | A deletes the purchase while B, offline, spreads it | after the sync the purchase is deleted and B's moves stay live (a limit, rare; call) | B's moves still shift money |
| 14 | A deletes the purchase; B, offline, edits it later | after the sync the purchase is back (B's edit is later) and its moves stay deleted (a limit, like row 13) | the purchase without a spread |
| 15 | An income turned into a correction (`convertIncomeToCorrection`) | its spread moves, if any, go with it (the same path) | — |

**The "Move dialog" minor:**
- the note gets an `aria-describedby`;
- `hasLaterPeriod` is worked out once per list render, not per row;
- the `sharePeriods` test title gains `PILE-08.10`. Adding an ID needs no record.

- [ ] **Step 1: Write the failing tests:**
  - the repositories: rows 1–6, 12 and 15;
  - the stores: rows 1, 2 and 10;
  - `TransactionDialog.spec.ts`: rows 7 and 8;
  - `BudgetView.spec.ts`: rows 9–11;
  - `SpreadDialog.spec.ts`: the prefilled redo;
  - `MoveDialog.spec.ts`: the `aria-describedby`.
  - Titles: "PILE-08.9 …"; rows 13 and 14 "PILE-08.9 … (a limit)", in the two-device harness if it reaches budgets, else in the repository spec as two databases merged.
- [ ] **Step 2: Run:** FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Stories:**
  - PILE-08.9 becomes a plain rule: delete, Undo, the amount note and Redo, with the IKEA example (500.00 € spread as two 150.00 € moves; deleted, the moves go; Undo brings them back).
  - Add **PILE-08.11** (data) `[gap]`: what a spread's moves do when the purchase's day or counting budget changes. Pavel's yes named the delete and the amount only.
  - The Gaps list follows.
  - Then `node scripts/check-stories.mjs`.
- [ ] **Step 5: Run** the specs, `src/views/__tests__/TransactionsView.dialog.spec.ts` (Undo goes through `restore`), `npm run test:zones -- --files <changed specs>` and `npm run build && node scripts/check-tailwind-classes.mjs`.
- [ ] **Step 6: Commit** `feat(budgets): a deleted purchase takes its spread along, Undo brings it back; Redo the spread (PILE-08.9)`.

**Behaviour-change IDs expected:** PILE-08.10 only if an expectation changes (the retitle is free); TXN-13.8 if an Undo test's expectation changes.

**Acceptance:**
- Every row has its test.
- No migration.
- Every transaction delete goes through `softDeleteRow`, and so through the one path.

#### Routes (from the ledger, 2026-12-11)

- `hasLaterPeriod` is called per row in `src/components/budgets/CountedRowList.vue:102`, which is not in the Files block: add `CountedRowList.vue` to Modify (no other wave-6 task writes it) (from scan-p2 M2)

### Task Z1: The home zone in the import: `DEFAULT_ZONE` goes

Design §8.1 ("The hard-coded Europe/Berlin", "Changing the home zone"). Slug `p2-home-zone`. Model: Sonnet; its reviewer Opus (the first task on S1's store and the import's keys, and the seed's wiring into the sync). Needs: S1, A3 (`keys.ts`), N2 (`syncRefresh.ts`, `useSyncSettings.ts`), N3 (`importReview.ts`), N4 (`journey.ts`), and R2's import and sync findings routed.

**Files:**
Modify: `src/import/keys.ts`, `src/stores/importReview.ts`, `src/syncRefresh.ts`, `src/test-utils/journey.ts`, `src/import/__tests__/keys.spec.ts`, `src/stores/__tests__/importReview.spec.ts`, `src/stores/__tests__/importReviewDateOnly.spec.ts`, `src/__tests__/syncRefresh.spec.ts`, `src/journeys/timeZones.journey.spec.ts`, `src/import/__tests__/revolut.samples.spec.ts`, `src/import/__tests__/endToEnd.spec.ts`, `src/views/useSyncSettings.ts`, `src/views/__tests__/useSyncSettings.spec.ts`, `docs/stories/time-zones.md`, `docs/stories/import-statements.md`, `docs/import-map.md`

**Build** (design §8.1):
- `chooseZone` (`src/import/keys.ts:980`) takes the fallback as a parameter. `DEFAULT_ZONE` (`:47`) is removed.
- `zoneOf` (`src/stores/importReview.ts:1239`) passes `useTimeSettingsStore().effectiveHomeZone`. It is the statement zone's fallback, the first candidate, the zone the lines are first read in, and every non-CSV file's zone.
- `draftInputOf`'s fallback (`:2316`) becomes the home zone.
- `readAgainAfterSync` hydrates the time settings again, so a home zone set or seeded on another device, or seeded by this device's sync, is used after a sync.
- **The seed's wiring:** `useSyncSettings.syncNow` passes `seedSettings: seedHomeZone` to `runSync` (S1 built both, `src/sync/seedSettings.ts` and `SyncDeps.seedSettings`). A test in `useSyncSettings.spec.ts` whose sync now also uploads a seed sets a home zone in its setup (added lines), or its changed expectation carries a Behaviour-change line.
- `startJourney` hydrates them as `main.ts` does.
- Comments that state the fallback are reworded: `keys.ts:55`, `importReview.ts:1234-1237`. Demo data and comments that only use Berlin as an example stay.
- Changing the home zone never rewrites stored rows. A file already staged keeps the zone stored with it (`store.setZone`); only files dropped afterwards take the new fallback.
- Tests that relied on the old Berlin default set the home zone to Europe/Berlin explicitly. Under `test:zones`, the device's zone is no longer Berlin.
  - `revolut.samples.spec.ts` keeps `const zone = 'Europe/Berlin'` as a literal in place of `DEFAULT_ZONE`: Pavel's statements are read in his home zone, and the samples config pins Berlin.
  - `endToEnd.spec.ts` sets the home zone to Europe/Berlin in its setup (S1's store): it drops CSVs through the store and matches them against rows typed at Berlin wall clocks, with no harness pinning the zone.

| # | Home zone | File | Its lines are read in |
|---|---|---|---|
| 1 | Asia/Tbilisi | a CSV; nothing recorded | Asia/Tbilisi |
| 2 | unset; device Europe/Berlin | a CSV; nothing recorded | Europe/Berlin |
| 3 | unset; device America/New_York | a CSV; nothing recorded | America/New_York |
| 4 | Asia/Tbilisi | a CSV whose lines (3 or more) are recorded under Berlin rows | Europe/Berlin (the overlap wins, as today) |
| 5 | Asia/Tbilisi | a PDF or a savings statement | Asia/Tbilisi |
| 6 | changed after a file was staged | the staged file / a file dropped afterwards | its stored zone / the new home zone |
| 7 | set to a zone this device cannot use | a CSV | the device's zone (S1's store ignores it) |
| 8 | any | the user picked the file's zone (Change) | that zone (as today) |
| 9 | set on device A; B syncs | a CSV dropped on B afterwards | A's home zone |
| 10 | never picked; A's first sync seeded Europe/Berlin; B (device Asia/Tbilisi) syncs | a CSV dropped on B afterwards | Europe/Berlin |
| 11 | none on the remote; this device syncs (`syncNow`) | — | the sync seeds this device's zone, and after it the store holds it with `seeded` true |

- [ ] **Step 1: Write the failing tests:**
  - `keys.spec.ts`: `chooseZone` with a given fallback, rows 1–4;
  - the store specs: rows 1–8;
  - `syncRefresh.spec.ts`: row 9, the re-read;
  - `useSyncSettings.spec.ts`: rows 10 and 11, the seed through `syncNow`.
  - Titles: "TZ-11.1 …", "TZ-11.2 …", "TZ-12.2 …", "TZ-16.3 …", "TZ-16.5 …" (the seed).
- [ ] **Step 2: Run:** FAIL.
- [ ] **Step 3: Implement.** Grep `DEFAULT_ZONE` in `src` including tests, and `Europe/Berlin` in `src` without tests. Report every line left, and why.
- [ ] **Step 4: Stories and the map:**
  - TZ-11.1 and TZ-11.2 say "the home zone" in place of Europe/Berlin;
  - TZ-12.2's statement zone follows;
  - STMT-06.13's "with none, Berlin" becomes the home zone; its `[gap]` about a second import stays;
  - add **TZ-16.3** (data): changing the home zone never rewrites stored rows; staged files keep their zone, and only files dropped afterwards take the new one;
  - the "Declined or undecided" line naming TZ-11.2's call settles: Pavel asked for the home zone;
  - `docs/import-map.md`, where it names the fallback.
  - Then `node scripts/check-stories.mjs`.
- [ ] **Step 5: Run** the specs, `npx vitest run src/journeys`, `npm run test:zones -- --all` (the fallback now follows the device), and `npm run stories:coverage -- --area TZ`.
  - Every other spec that `test:zones -- --all` shows depends on the old fallback sets the home zone in its own setup, by added lines only. The `behaviour` step charges a hook only when it loses a line (`scripts/check-behaviour-change.mjs:38-41,640-647`), so an added setup line needs no Behaviour-change record. Name each such spec in the report.
  - If one is a file another wave-6 task writes (A6: `TransactionDialog.spec.ts`), stop and tell the manager.
- [ ] **Step 6: Commit** `feat(import): read statements in the home zone, not a hard-coded Berlin`.

**Behaviour-change IDs expected:** TZ-11.1, TZ-11.2 and TZ-12.2 where a tagged test's fallback expectation changes; TZ-12.5 if its journey's setup changes; STMT-06.13 if tagged; a tagged `useSyncSettings.spec.ts` test (SYNC-…) whose expectation changes because the sync now seeds.

**Acceptance:**
- No functional `Europe/Berlin` is left in app code.
- `test:zones -- --all` passes in every zone.
- Every row has its test.

#### Routes (from the ledger, 2026-12-11)

- S1's report adds the checklist answers the plan leaves out: reload (write-through: the repository writes, then the store applies), two tabs (a second tab keeps the old home zone until it reloads or a sync's merge re-reads; until then its Import page reads new files in the old fallback, which `chooseZone` heals once a line is recorded under the old zone and none under the new, or 3 lines are (final review I1)), features touched (the import's fallback, the Settings control, the seed in `runSync`) and departures (the seed's epoch stamp). For the import: `zoneOf` awaits `useTimeSettingsStore().hydrate()` (one row) before choosing, so a tab reads the stored zone at each file drop (from scan-p2 M6, reworded for the unclearable, seeded home zone)
- `timeSettings.spec.ts` names zones, so the gate's `test-zones-changed` runs it under four zones. S1's rows 1 and 5 set the device's zone inside the test (`process.env.TZ`, as `src/components/import/__tests__/harness.ts:198-200` does, or a stubbed `deviceZone`) and restore it afterwards; the import task's rows 2–3 likewise (from scan-p2 M7)
- "`startJourney` hydrates them as `main.ts` does" also needs the synced-settings repository in the journey's `held` (`src/test-utils/journey.ts:259-275` fills one slot per repository), or `getSyncedSettingsRepository()` throws in journeys: add the slot that the `dbInitMock` getter reads, beside `held.settings` (from scan-p2 M8)
- S1 review M4 — `effectiveHomeZone` (src/stores/timeSettings.ts:21) caches the device's zone in a computed over the non-reactive `deviceZone()`; Z1 uses it as the import's fallback: read the device zone when it is needed. M5 — three `deviceZone` functions (src/db/SyncedSettingKey.ts:34, src/format/date.ts:221, src/stores/importReview.ts:343, which passes `Etc/Unknown` through to :980 and :1253): Z1 makes the import use one, S1's (from S1 review r1)
- once the seed is wired into syncNow, a `none` sync with no home zone uploads once; SYNC-03.3 in docs/stories/sync.md ("a sync changes nothing") becomes wrong: apply S1's replacement line from reports/p2-S1-impl.md (sync.md has no wave-6 owner) (from S1 review r1 M2)
- S1's M2 replacement lines (SYNC-03.3, the scenarios doc's line 24, Settings' `{none, uploaded: true}` summary) are corrected in reports/p2-S1-review-r2.md (M2′: the two exceptions, and a branch on `uploaded` that fits "Synced at {time}: {label}."): use that wording, not p2-S1-impl.md's (from S1 review r2)
- R2 I1 — MATCH-12.9's ±60 s guard (src/import/keys.ts:676-700) reads only staged pending lines; after a commit that takes the pending line P out of staging (a failed Import's batch split, Save now, Import selected with C unticked) a line C of the same statement proposes completing P (update_pending preselected) or a reverted one deleting it; feed the file's left_lines (leftOf, in lookUpReview, keys.ts:1088) into lookUp's near guard; test each of the three triggers, expecting main's answer (C new) (from R2 seam, reports/p2-R2-seam.md §6)

### Task N6: The Accounts row on the phone; the Playwright tidy

TASKS "Improvements": Pavel's nitpick on the baselines (answers.md, look-e2e-baselines). Also the TASKS deferred minors "Playwright helpers" and "Playwright suite". Slug `p2-accounts-row`. Model: Sonnet. Needs: A4 (`accounts.md`).

**Files:**
Modify: `src/components/transactions/correctionLook.ts`, `src/views/AccountsView.vue`, `src/views/__tests__/AccountsView.spec.ts`, `e2e/helpers.ts`, `e2e/helpersUnit.spec.ts`, `e2e/syncTabs.spec.ts`, `e2e/fixture.spec.ts`, `e2e/__screenshots__/darwin/phone/looks.spec.ts/accounts.png`, `e2e/__screenshots__/darwin/pc/looks.spec.ts/accounts.png`, `e2e/__screenshots__/darwin/phone/looks.spec.ts/transactions.png`, `e2e/__screenshots__/darwin/pc/looks.spec.ts/transactions.png`, `docs/stories/accounts.md`

- **The icon.** Pavel: "on the phone – it's just three circles … I guess we need to choose a different icon for this button."
  - One new icon for every correction button: `CORRECTION_ICON` in `correctionLook.ts`. Its three users follow: the Accounts row, the statement header and the filter bar.
  - Pick one that reads at phone size, and show two or three candidates side by side in the report's screenshots (call: the pick).
- **The phone spacing.** Pavel: "these two buttons take too much screen space within a row, that the balance is moved to the center … utilize screenspace on a phone more efficiently, but not too cramped."
  - Below `md:`, the row keeps the balance beside the name, right-aligned.
  - Either tighten the two icon Buttons, or put them behind the ⋯ menu the phone uses elsewhere (`RowActions`) (call, decided with screenshots).
  - PC is unchanged.
- **The Playwright helpers:**
  - the category step's `expect().toPass` logs each failed attempt and gives up after about 5 s;
  - the TagPicker step waits for the typed query's results before it picks.
- **The Playwright suite:**
  - the title starting "P1" in `helpersUnit.spec.ts` loses that prefix;
  - journey 2's final `toBeHidden` in `syncTabs.spec.ts` first asserts the element was shown;
  - the ESLint warning in `fixture.spec.ts` goes.
  - The Prettier reflow and the file outside P2's list are history: nothing to change.
- **The baselines.** Run `npx playwright test --update-snapshots`, then `npm run test:e2e` twice with no diff. Look at every PNG.
  - The report gives their paths.
  - The manager puts them on a look page for Pavel and opens it in his browser with `Artifact` action `open`. Pavel, 2026-12-10: "Next time please open it in the browser for me".

- [ ] **Step 1: Write the failing tests:** `AccountsView.spec.ts` "ACCT-07.3 every button that opens the correction carries the correction icon" (the new class) and the phone row's layout classes.
- [ ] **Step 2: Run:** FAIL.
- [ ] **Step 3: Implement.** Make the e2e changes, regenerate the baselines, and look.
- [ ] **Step 4: Stories:** ACCT-07.3's "bullseye icon" becomes the new icon's name, with `Source: Pavel, 2026-12-10 (answers.md, look-e2e-baselines)`. Run `node scripts/check-stories.mjs`.
- [ ] **Step 5: Run** the specs, `src/components/transactions/__tests__/TransactionFilterBar.spec.ts` (read only), `npm run test:e2e` twice, `npm run build && node scripts/check-tailwind-classes.mjs`, and `npm run stories:coverage -- --area ACCT`.
- [ ] **Step 6: Commit** `fix(accounts): a clearer correction icon and a phone row that keeps the balance in place; Playwright tidy`.

**Behaviour-change IDs expected:** ACCT-07.3 where a tagged test asserts the icon or the row's buttons.

**Acceptance:**
- `npm run test:e2e` passes twice in a row.
- The baselines are regenerated.
- Pavel's look is asked for before the merge.

### Task N5: Escape in every select inside a dialog; the income flag's refused Keep

The TASKS deferred minors "Escape handling in selects" and "Income-flag change". Slug `p2-dialog-minors`. Model: Sonnet. Needs: A1 (it may change a GAUGE-02.7 test in `TagEditDialog.spec.ts`).

**Files:**
Modify: `src/composables/selectEscape.ts`, `src/composables/__tests__/selectEscape.spec.ts`, `src/components/tags/TagEditDialog.vue`, `src/components/tags/__tests__/TagEditDialog.spec.ts`, `docs/stories/app.md`

- **Escape:**
  - The popover test fails with the old `[role="dialog"]` guard. Undo the fix, see it fail, restore.
  - MultiSelect, AutoComplete and TreeSelect follow APP-08.5: Escape on a closed one inside an open dialog closes the dialog, and an open list closes first. Check each one's root attribute in `node_modules/primevue/*/index.mjs` (PrimeVue 4.5.4) before relying on it.
  - The tests go in `selectEscape.spec.ts`; `PeriodEditDialog.spec.ts` keeps its one APP-08.5 test as A1 left it. Z2's picker relies on this.
- **The income flag:** a Keep refused on a name clash saves nothing, the flag included. The name check runs before the first write, or the save makes one write. Test: "GAUGE-02.7 a Keep refused on a name clash leaves the flag as it was".

- [ ] **Step 1: Write the failing tests:** the three components' Escape, and the refused Keep.
- [ ] **Step 2: Run:** FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Stories:** APP-08.5 names the select kinds it covers, if it names only Select. Run `node scripts/check-stories.mjs`.
- [ ] **Step 5: Run** the specs and `npm run test:zones -- --files <changed specs>`.
- [ ] **Step 6: Commit** `fix(app): Escape on every closed select closes its dialog; a refused Keep saves no flag`.

**Behaviour-change IDs expected:** APP-08.5 if the popover test's expectation changes.

**Acceptance:** each fix's test failed before it.

## Wave 7

### Task Z2: The zone picker: the transaction dialog, the correction form, the import's file list, and Settings' home zone

Design §8.2, and §8.1's "Settings". Slug `p2-zone-picker`. Model: Opus (many interacting rules; call). Needs: S1, Z1 (`time-zones.md`), A6 (`TransactionsRepository.ts`), N1 (`DateInput`, `transaction-dialog.md`), N2 (`SettingsView.vue`), N5 (Escape on AutoComplete and the other selects).

**Files:**
Create: `src/components/ZonePicker.vue`, `src/format/zoneName.ts`, `src/components/HomeZoneSetting.vue`, `src/components/__tests__/ZonePicker.spec.ts`, `src/format/__tests__/zoneName.spec.ts`, `src/components/__tests__/HomeZoneSetting.spec.ts`, `src/journeys/zonePicker.journey.spec.ts`
Modify: `src/components/transactions/dialog/WhenField.vue`, `src/components/transactions/CorrectionDialog.vue`, `src/components/import/ImportFileList.vue`, `src/components/import/waitWords.ts`, `src/transactions/entryInput.ts`, `src/transactions/draft.ts`, `src/views/SettingsView.vue`, `src/db/repositories/TransactionsRepository.ts`, `src/components/transactions/dialog/__tests__/WhenField.spec.ts`, `src/components/transactions/dialog/__tests__/TransactionDialog.spec.ts` (its zone-note tests), `src/views/__tests__/TransactionsView.corrections.spec.ts`, `src/components/import/__tests__/ImportFileList.spec.ts`, `src/transactions/__tests__/draft.spec.ts`, `src/db/repositories/__tests__/TransactionsRepository.list.spec.ts`, `src/transactions/correctionForm.ts`, `src/transactions/__tests__/correctionForm.spec.ts`, `CLAUDE.md` (the one `transaction_at_source` sentence of "Sync tables"), `docs/plans/2026-11-28-import-engine-plan.md` (a dated note under its call 26), `docs/stories/time-zones.md`, `docs/stories/transaction-dialog.md`, `docs/import-map.md`

The dialog's new tests go in `WhenField.spec.ts` and the journey. `TransactionDialog.spec.ts` changes only where it asserts the old "kept as saved" note.

**Interfaces:**
- Produces:
  ```ts
  // src/format/zoneName.ts
  export function zoneName(zone: string): string        // "UTC+3" for Etc/GMT-3, "Tbilisi" for Asia/Tbilisi
  export function etcZoneOf(hours: number): string      // +3 → "Etc/GMT-3" (IANA inverts the sign)
  // src/db/repositories/TransactionsRepository.ts
  zoneCounts(limit: number): Promise<{ zone: string; count: number }[]> // live rows grouped by transaction_at_zone, most first
  ```
  ```vue
  <!-- src/components/ZonePicker.vue -->
  <ZonePicker v-model="zone" :derived="boolean" :also="string[]" :label="string" />
  <!-- emits update:modelValue; `also`: extra zones for the frequent group (the import file's candidates) -->
  ```
- `zoneNote` (`src/transactions/entryInput.ts:90`) and `zoneCity` (`src/components/import/waitWords.ts:38`) both call `zoneName`. An `Etc/GMT` zone reads "UTC+3 time", never "GMT-3".
- **Options, in order** (design §8.2):
  1. "This device's zone (<city>, UTC±h)";
  2. the frequent zones: the top 5 by `zoneCounts`, plus the home zone and the device's zone always, plus `also`;
  3. every IANA zone of `Intl.supportedValuesOf('timeZone')`, with its city and current offset. The search matches city, region or offset ("+3", "UTC+3");
  4. "UTC−12" … "UTC+14", whole hours, stored as `Etc/GMT∓h`.
- **Default:** a new entry takes the device's zone, drawn derived, with "This device's zone" on hover. Picking a zone makes it typed. There is no reset button (Pavel's dialog exception of 2026-11-03); "This device's zone" sits at the top.
- **Settings:** `HomeZoneSetting.vue` sits beside `BaseCurrencySetting` in `SettingsView.vue`.
  - Label "Home time zone"; help "Statements are read in this zone when nothing else tells. The same on all your devices." (call).
  - **No empty choice** (Pavel, 2026-12-10: "Make it unclearable?"). Every pick sets the synced setting through `setHomeZone(zone)`. "This device's zone (<city>, UTC±h)" stores that zone by its name, as any other pick. No option clears it.
  - Before any home zone exists, the control shows this device's zone drawn derived, with "This device's zone: no home zone is set yet" on hover. A seeded home zone (`seeded`, S1) is drawn derived too, with "Taken from the first device that synced" on hover. A picked one is drawn typed.

**What happens to the moment when the zone changes** (call 26, and a question for Pavel: the design says "on an edit, picking another zone keeps the typed wall clock", and these rows extend it to times the user did not type; Ruling C4 in the ledger):

| # | Entry | Time source | Picking another zone |
|---|---|---|---|
| 1 | new, time untouched | `now` | keeps the instant; the wall clock shows the new zone's time; the source stays `now` |
| 2 | new, a date or time typed | `typed` | keeps the typed wall clock; the instant moves |
| 3 | edit | `typed`, or none (NULL: saved before the column) | keeps the wall clock; the instant moves (design); stamps `typed` |
| 4 | edit | `now` or `receipt` | keeps the instant (it was the clock's or the receipt's, not typed); the wall clock follows the new zone; the source stays |
| 5 | edit of an imported row | `bank` | keeps the bank's instant; the wall clock and the day follow the new zone; the source stays `bank` |
| 6 | the typed wall clock does not exist in the new zone (a spring-forward gap) | any kept wall clock | read as a typed time in a gap is read today (`momentAt`); the test pins it |
| 7 | "UTC+3" picked | — | stored `Etc/GMT-3`; shown "UTC+3"; the zone note says "UTC+3 time" |
| 8 | an edit of a row saved in another zone | — | the picker shows the saved zone as typed; the "kept as saved" note goes (the picker names it) |
| 9 | Escape on the closed picker inside the dialog / with its list open | — | closes the dialog / closes the list (APP-08.5) |
| 10 | the correction form (no source column) | new: as rows 1–2; edit: as row 3 | the same (TZ-10.1); an edit that changes only the zone is saved |
| 11 | the import file list | — | the pick is `store.setZone` and keys the file again (TZ-11.3); the file's candidates lead the frequent group |
| 12 | Settings' home zone | — | a pick sets the synced setting, "This device's zone" included (stored by its name); no choice clears it; a seeded zone and an unset one are drawn derived; no stored row changes (TZ-16.3) |
| 13 | edit | `date` (a date only) | keeps its day; saved at `DATE_ONLY_TIME` (noon) of that day in the new zone; stays `date` |

**The save path** (the code today cannot carry rows 1, 3–5 and 13):
- `toPatch` writes `transaction_at` when the zone changed, as when the wall clock changed. Today `wallChanged = !sameSaved(d, r, stored)` (`src/transactions/draft.ts:1068-1069`) compares the day and time only (`sameSaved`, `sameWall`, `:827-835`), so an edit that changes only the zone saves nothing.
- A zone change that keeps the instant (rows 1, 4, 5) keeps the source (`now`, `receipt`, `bank`). A wall clock the user types still stamps `typed` (`editedSource`, `:838`). A typed or unknown source whose wall clock is kept in the new zone stamps `typed` (row 3).
- A date only keeps `date` and its day (row 13).
- `toKeptEdit` (`:977-985`) follows the same rule for an imported line's dialog: today it stamps `typed` on any zone change.
- A correction (`src/transactions/correctionForm.ts:29-44`, its patch at `:63-71`) has no source column: a new one follows rows 1–2, an edit keeps the wall clock as row 3, and it is saved when only its zone changes.

**Design checklist answers:**
- **Data:** no new storage. Zones stay in `transaction_at_zone` and `corrected_at_zone`; the home zone is S1's synced setting.
- **Sync:** nothing new.
- **Two tabs:** Settings in another tab shows the old home zone until it reads again (after a sync's merge, Z1).
- **Offline:** `Intl.supportedValuesOf` and `zoneCounts` need no network.
- **Features touched:** the dialog's save path, kept edits, corrections, the import file list, Settings, and `e2e/helpers.ts` `addExpense` (scan M9).
- **Departure from CLAUDE.md:** a zone change that keeps the instant does not stamp `typed`. Z2 rewrites CLAUDE.md's sentence "an edit that changes the wall clock stamps `typed`" (Sync tables) to say: an edit that changes the wall clock by typing stamps `typed`; a zone change keeps a `now`, `bank` or `receipt` time's instant and source, keeps a typed (or unknown) wall clock and stamps `typed`, and keeps a date only's day and `date`.
  - Z2 greps the sentence's distinctive words ("stamps `typed`", "changes the wall clock") in CLAUDE.md, `docs/` and `src/` comments, and updates every copy in the same commit. Copies found so far (2026-12-10, a grep of two phrases; Z2 greps again): `CLAUDE.md` "Sync tables"; `docs/stories/time-zones.md` TZ-03.3 (its rule, example and Source); `docs/plans/2026-11-28-import-engine-plan.md` call 26, which gets a dated note under it (a planning record: corrected by a note, not reworded); and the comment on `editedSource` (`src/transactions/draft.ts:837`).

**The TZ-11.3 minor** ("Import tests"): split "TZ-11.3 the file actions are outlined Buttons" (`ImportFileList.spec.ts:318`) into a TZ-11.3 test for the zone's Change, now the picker, and an untagged test for Download and Remove.

- [ ] **Step 1: Write the failing tests:**
  - `zoneName.spec.ts`: row 7, a city, and the sign table −12 … +14;
  - `ZonePicker.spec.ts`: the option order, the search by city, region and offset, the derived default and row 9;
  - `WhenField.spec.ts`: rows 1–6 and 8;
  - `TransactionsView.corrections.spec.ts` and `correctionForm.spec.ts`: row 10, and a correction saved when only its zone changes;
  - `draft.spec.ts`: the save path, `toPatch` and `toKeptEdit`, for rows 1, 3, 4, 5 and 13;
  - `ImportFileList.spec.ts`: row 11 and the split;
  - `HomeZoneSetting.spec.ts`: row 12;
  - the repository: `zoneCounts`;
  - `zonePicker.journey.spec.ts`: TZ-01.5's case. Back home in Berlin, type a purchase of 18:00 on 14 Jan and pick Tbilisi. The row lands at 18:00 on 14 Jan under Tbilisi's offset, and sorts by that instant among the day's rows. Seed the zones before the first `goTo`.
  - Titles: TZ-01.3, TZ-01.5, TZ-03.1, TZ-03.2, TZ-03.3, TZ-10.1, TZ-11.3, TZ-16.4 and TXN-10.12 onward, as each test checks.
- [ ] **Step 2: Run:** FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Stories:**
  - TZ-01.3: the zone has a field, the picker;
  - TZ-01.5: its `[conflict]` goes; the rule is Pavel's pick C;
  - TZ-03.1, TZ-03.2 and TZ-10.1: the picker and rows 3–5 and 13;
  - TZ-03.3: the source rule of "The save path" (with CLAUDE.md and the engine plan's note, see the design checklist answers);
  - TZ-11.3: Change is the picker;
  - add **TZ-16.4** (screen): Settings' Home time zone;
  - TXN-10.11 and TXN-12.4: the zone now has a field;
  - add **TXN-10.12** onward for the picker's options, its derived default and "UTC±h";
  - the "Declined or undecided" line on a zone per place gains that a zone is now picked by hand (Pavel, 2026-12-10).
  - Then `node scripts/check-stories.mjs`.
- [ ] **Step 5: Run** the specs, `src/transactions/__tests__/entryInput.spec.ts` if it exists, `src/components/import/__tests__/WaitPanel.spec.ts`, `npm run test:zones -- --files <changed specs>`, `npm run test:e2e` (`addExpense` types into the When field), `npm run build && node scripts/check-tailwind-classes.mjs`, and `npm run stories:coverage -- --area TZ` and `--area TXN`.
- [ ] **Step 6: Commit** `feat(time): a zone picker in the dialog, the correction form, the import's file list and Settings' home zone`.

**Behaviour-change IDs expected:**
- TZ-01.3, TZ-03.1, TZ-10.1 and TZ-11.3 (the split);
- TZ-03.2 and TZ-03.3 if their tagged tests change;
- any TZ-tagged test asserting "<city> time (UTC±h), kept as saved".

**Acceptance:**
- Every row has its test.
- `test:zones` passes for the changed specs.
- `npm run test:e2e` passes with no screenshot diff.
- The derived default looks derived.
- An edit that changes only the zone is saved, with the source the save path gives; CLAUDE.md's sentence and its copies state that rule.

#### Routes (from the ledger, 2026-12-11)

- `addExpense` in `e2e/helpers.ts` types into the When field, which gains the picker; `e2e/helpers.ts` is not in the Files block, and the Accounts-row task writes it in wave 6: add `e2e/helpers.ts` to Modify, "only if `test:e2e` needs it", and the Accounts-row task to Needs (from scan-p2 M9)
- `zoneCounts` groups all live transactions on each picker open; there is no index on `transaction_at_zone`, and corrections' `corrected_at_zone` is left out. Read it once per dialog open; whether corrections count is the builder's call, noted in the report (from scan-p2 M15)
- S1 review M5 — `setHomeZone` stores a zone name as typed (`asia/tokyo`, `+05:00` pass `isUsableZone`): store the canonical name (`new Intl.DateTimeFormat('en', { timeZone }).resolvedOptions().timeZone`); and M2 — Settings' summary for `{none, uploaded: true}` (SettingsView.vue:93) says "already in sync, nothing to do": use S1's replacement line (from S1 review r1)
- S1's M2 replacement lines (SYNC-03.3, the scenarios doc's line 24, Settings' `{none, uploaded: true}` summary) are corrected in reports/p2-S1-review-r2.md (M2′: the two exceptions, and a branch on `uploaded` that fits "Synced at {time}: {label}."): use that wording, not p2-S1-impl.md's (from S1 review r2)
- Z1 review M5 and M6 — the time-settings store stays stale after a seed whose upload failed (re-read after a failed upload), and the import UI keeps two zone readers: Z2 re-reads after a failed upload and uses one reader for Settings' home-zone control and the picker (from Z1 review r1)

## Wave 8

### Task N7: Flaky timings: the tests that fail under load or across midnight

TASKS, "Testing": the two "Small open task" lines (test timing, clock flake). Slug `p2-flakes`. Model: Sonnet. Needs: N1, A6, N6, Z2 (each writes one of its spec files).

**Files:**
Modify: `src/components/transactions/dialog/__tests__/TransactionDialog.spec.ts`, `src/views/__tests__/BudgetView.spec.ts`, `src/views/__tests__/AccountsView.spec.ts`, `src/views/__tests__/TransactionsView.spec.ts`

The cases:
- **Under load:**
  - `TransactionDialog.spec.ts` "offers to create the new merchant, unticked";
  - `BudgetView.spec.ts` "names the budget on a phone too…" and "a budget's page links back to Budgets with its date".
- **Across midnight:** `AccountsView.spec.ts` and `TransactionsView.spec.ts` failed 8 tests under Pacific/Kiritimati when the wall clock crossed that zone's midnight mid-run.

- [ ] **Step 1: Reproduce.** Run each test 20 times while the whole suite runs beside it (load), and the midnight ones with the clock set a minute before the run zone's midnight. Record the failures.
- [ ] **Step 2: Fix the cause:**
  - a test that reads "today" twice reads it once, under fake timers;
  - a wait on rendering waits for the element, not a fixed time.
  - A larger timeout is free under the behaviour check, but it is not a fix. Use it only with the cause named.
- [ ] **Step 3: Run** the four specs 20 times under load and `npm run test:zones -- --files <the four>`: no failure.
- [ ] **Step 4: Commit** `test: the timing and midnight flakes fixed at their cause`.

**Behaviour-change IDs expected:** none (bodies only); a tagged test whose expectation changes gets its line.

**Acceptance:** 20 runs under load pass, with the numbers in the report.

### Task V2: The final pass

Slug none: from the main checkout, once every other task and every R2 fix has merged. Model: Sonnet.

**Files:** none (a report to the manager).

- [ ] **Step 1: Run** on `main`:
  - `npm run test:zones -- --all`;
  - `npm run stories:coverage -- --json` into the ledger folder. Paste the BUDGET, PERIOD, PILE, MATCH, TAGS, ACCT, TZ, SYNC and TXN summaries;
  - `npm run test:e2e` twice;
  - `npm run gate`.
- [ ] **Step 2: Report** each command's exit code and key count. Each failure becomes a task, V2a, V2b and so on.
- Then the manager runs SDD's final whole-branch review (Opus, from the merge base of part 2 to `main`) and its fix wave, as in the first part.

**Acceptance:** all four commands exit 0 on `main`.

### Task D2: The closing records

Slug `p2-records`. Model: Sonnet, with a Sonnet fact-check before the merge (the first part's call 147). Needs: V2 and the final review's fixes.

**Files:**
Modify: `CLAUDE.md`, `docs/plans/2026-12-10-stories-build-design.md`, `docs/plans/2026-12-10-stories-build-part2-plan.md`, `docs/stories/coverage/README.md`, `TASKS.md`

- [ ] **Step 1: CLAUDE.md**, from the merged code and the tasks' reported replacement lines:
  - **"Sync tables":** `synced_settings` (migration 011) and where it sits in `SYNC_TABLES`, the home zone's seed (`SyncDeps.seedSettings`, stamped `EPOCH_UTC`), and that it is never cleared; the repairs restore merchants, places, journeys and accounts that another device used unseen by the deleting one; `repairAccounts`. The `transaction_at_source` sentence is Z2's (wave 7): check it against the merged code.
  - **"Per-device state":** the home zone is synced, seeded by the first device that uploads to a remote without one, and never cleared; the `settings` table stays device-local.
  - **Workflow's code list:** `src/stores/timeSettings.ts`, `src/components/ZonePicker.vue`, `src/format/zoneName.ts`.
  - **Commands:** the journey helper's `goTo` `remount` option and `rowsUnder` in a dialog; the gate's `behaviour` line (the `testInfo` timeout).
  - Grep each changed fact's distinctive words and update every copy.
- [ ] **Step 2: The design:**
  - §8's opening says what part 2 built;
  - §8.3 says the sync history page stays parked;
  - §8.5 closes the questions that are answered.
- [ ] **Step 3: This plan:** fill "Calls made while building" from the ledger's `Ruling:` lines and the tasks' "(call: …)" lines. Each item is a standalone sentence labelled sensible or may be controversial.
- [ ] **Step 4: TASKS.md:**
  - the done lines, each with its task and merge;
  - part 2's own deferred minors, with their modules;
  - the parked sync history page stays.
- [ ] **Step 5: Run** `node scripts/check-stories.mjs` and `npm run lint`.
- [ ] **Step 6: Commit** `docs: part 2's records`.

**Acceptance:**
- Every command, file and table named in CLAUDE.md exists in the merged code.
- The fact-check finds nothing open.

#### Routes (from the ledger, 2026-12-11)

- design §8.3's parked sync history takes "a new migration 011" for `sync_history`, which part 2 now takes for `synced_settings`: add a dated note to §8.3, "migration 011 is `synced_settings` (part 2); sync history takes the next free number when built" (from scan-p2 M10)
- S1 review M2 — docs/scenarios/2026-05-22-database-sync-scenarios.md:24 "Nothing to do." becomes wrong once a seed uploads on `none`: apply S1's replacement line (from S1 review r1)
- S1's M2 replacement lines (SYNC-03.3, the scenarios doc's line 24, Settings' `{none, uploaded: true}` summary) are corrected in reports/p2-S1-review-r2.md (M2′: the two exceptions, and a branch on `uploaded` that fits "Synced at {time}: {label}."): use that wording, not p2-S1-impl.md's (from S1 review r2)
- A3 makes the import design (docs/plans/2026-11-28-import-design.md) §7.1 and §8.5 out of date (the ±60 s pending proposal, an evidence pair adding without waiting): apply the replacement sentences under "Docs facts" in reports/p2-A3-impl.md (from A3's report)
- A2 makes the budgets design §6.4 (line 178) and the budgets decisions record (line 594, a dated note under it, never rewording Pavel's words) state PERIOD-13.5's old behaviour: apply the replacement text under "Docs facts" in reports/p2-A2-impl.md; its three TASKS.md lines go in the manager's wave-5 TASKS update (from A2's report)
- A1 makes TAGS-14.2 (docs/stories/tags.md) wrong; its replacement text is under "Docs facts" in reports/p2-A1-impl.md once A1's fix round lands: apply it if A1 has merged before A5's last commit, otherwise D2 applies it (from A1 review r1 M2)
- N6 makes TXLIST-13.1 (docs/stories/transactions-list.md, "badge is a bullseye") wrong: the correction badge is now a check in a circle (`check-circle`) (from N6's report)
- A2's M1 and M2 — design §6.4's last sentence and docs/stories/budgets.md:367 ("an early-salary restart's effect on a saved payday change is parked") state the old rule: use the replacement text in reports/p2-A2-impl.md's Docs facts after A2's fix round (from A2 review r1)
- N5 makes GAUGE-02.7 (docs/stories/budget-gauges.md) incomplete: add "A Keep refused on a name clash at the new parent saves nothing, the flag included." (from N5's report)
- A2's history marker changes `HistoryEntry` (src/budgets/history.ts): the budgets data design §2 and CLAUDE.md "Budgets" (the cumulative JSON history) must name the new field and what writes it (from A2 round 4)
- A6's post-merge repair (`repairMoves`: live moves of a deleted purchase are soft-deleted, stamped from the purchase's delete) joins CLAUDE.md "Sync tables" (the repairs run after every table merge) and the sync scenarios doc's "Tag repairs" section, or a new "Budget repairs" heading (from A6 test-writer finding)

---

## Calls made while planning

These stand unless the manager or Pavel objects. Items 8, 10, 19, 26, 32 and 33 change what the app asks, stores or shows in ways the design leaves open; they are candidates for Pavel's calls page once their tasks pass review.

1. **The scope** follows Pavel's lines of 2026-12-10 (decisions record, dated notes):
   - the improvements;
   - the home zone (synced) and the picker;
   - the deferred minors and the baseline nitpick.
   - The sync history page stays parked with SYNC-10.3, SYNC-10.4 and SYNC-06.8, and SYNC-12.6 stays postponed. (sensible)
2. **The two "Small open task" lines of TASKS "Testing" are in (N7),** under Pavel's "All other improvements and fixes". They touch only tests. (sensible)
3. **Ids A, S, Z and N, and R2, V2 and D2,** not I and M, which are the ledger's severity labels. Part 2 also gets a new ledger file and `p2-` slugs, because the first part's branches are kept. (sensible)
4. **MATCH-10.8 and MATCH-12.14 are one task (A3),** since both write `src/import/review.ts` and `import-matching.md`. (sensible)
5. **Three minors join a task on the same files:**
   - the tag-history minor joins BUDGET-05.9 (A1), which reuses `pastDifferences`;
   - the Move-dialog minor joins PILE-08.9 (A6), on `CountedRowItem.vue` and `spreadForm.ts`;
   - the "Import tests" minor is split by file: TZ-04.1 to N1, TZ-12.4 to N3 and TZ-11.3 to Z2. (sensible)
6. **A table extension recorded as a call** stands unless the task's review finds it contradicts the design. (sensible)
7. **BUDGET-05.9's comparison leaves out the edited budget's own new periods** (before its old start, or all of a new budget's), since creating them is the edit's purpose. (sensible)
8. **BUDGET-05.9 asks at every scoped write of the budgets store that would change a closed period.** That covers the budget form (start, new budget, settings, group), the Budgets page's edits (reorder, group switches, groups added or ended) and the named period's dialog, beyond the design's table, because Pavel's pick was "whenever". (may be controversial)
9. **BUDGET-05.9's question offers no answer that avoids the change:** Pavel declined option B (the automatic floor). Cancel keeps the form's draft. (may be controversial)
10. **A closed period whose counted total stays but whose carry-over result changes is listed** in every past-change question, tag edits and the income flag included. This settles the "Declined to judge" item 1 of the first part's final review. (may be controversial)
11. **One list widget for changed closed periods** (`PastChangesList.vue`), moved out of the tag history. (sensible)
12. **PERIOD-13.5's rule covers a one-budget restart and changes of page order and group too.** A restart before the salary came, and a late salary, keep today's landing. (sensible)
13. **MATCH-12.14's ±60 s applies to reverted lines too,** proposing the pending row's deletion. A `dayBlocked` row still pairs only at its own second. (may be controversial)
14. **MATCH-12.14's wait says** "Your pending row may be it: it started 28 s earlier." (or "later"). (sensible)
15. **A restore leaves no history entry;** it is a `delete-undone` conflict that Settings counts. Something named only by an import rule, a journey period or a budget is not restored. (sensible)
16. **The restores get a seeded two-device property test,** the playbook's property test for the one change here that touches convergence. (sensible)
17. **No dev-only UI harness,** as in the first part (call 21): the journey helper and Playwright reach every screen. (sensible)
18. **PILE-08.9 deletes the spread's moves on every transaction delete path,** the import's Undo included. A revive by the import does not bring them back. (sensible)
19. **PILE-08.9's warning sits under the amount in the transaction dialog,** and "Redo the spread…" sits on the purchase's row on the Budget page, replacing "Spread over periods…" for a purchase already spread. Redo replaces the old moves in one database transaction. (may be controversial)
20. **A change of a spread purchase's day or counting budget leaves its moves as they are,** recorded as the `[gap]` PILE-08.11, because Pavel's yes named the delete and the amount only. (sensible)
21. **A purchase deleted on one device while another, offline, spreads it keeps the offline spread's moves** after the sync. It is recorded as a limit; a repair would need the restores' convergence machinery for a rare case. (sensible)
22. **A6 runs on Sonnet,** the brief's model, with its table, because its rows interact little. (sensible)
23. **The home zone is a synced setting in a new `synced_settings` table** (Pavel: "Let's make this setting synced, then."), keyed by a name-based id. It cannot be cleared, only changed (Pavel: "Make it unclearable?"), and a value a device cannot use is ignored there. This replaces the device-local call, which is superseded. (sensible)
24. **The zone work runs S1 → Z1 → Z2.** The picker task owns the Settings control, so `SettingsView.vue` and `time-zones.md` have one writer per wave. (sensible)
25. **Z2 runs on Opus:** its rows interact (defaults, typed versus clock times, `Etc/GMT`, gaps). The brief named no model for it. (sensible)
26. **A clock-sourced time (`now`, `bank`, `receipt`) keeps its instant and its source when its zone is changed; a typed one, or one of unknown source, keeps its wall clock and is stamped `typed`; a date only keeps its day and `date`** (Z2, rows 1–5 and 13). The design says only "keeps the typed wall clock", and CLAUDE.md's "an edit that changes the wall clock stamps `typed`" is rewritten by Z2. (may be controversial)
27. **In the import's file list, the picker's frequent group starts with the file's candidate zones.** (sensible)
28. **The frequent zones come from `TransactionsRepository.zoneCounts`,** so Z2 follows A6 on that file. (sensible)
29. **Wording:**
    - the PILE-08.9 note and "Redo the spread…";
    - the MATCH-12.14 wait;
    - "Home time zone" and its help;
    - "This device's zone (<city>, UTC±h)". (sensible)
30. **The minors' small rulings:**
    - one re-ask per visit for rates;
    - a toast goes when another tab brings its row back;
    - Settings drops its own last-sync line after a newer sync in another tab;
    - `rowsUnder` searches the open dialog;
    - `goTo` gains `remount`;
    - the token/radio message stands if it is calls 46 and 52;
    - the PDF-versus-savings difference stands (calls 74, 75). (sensible)
31. **One new icon for every correction button,** and ACCT-07.3 is rewritten. The pick and the phone layout are decided with screenshots Pavel looks at. (sensible)
32. **A restore happens only for the race** (pre-flight Ruling B2): a deleted account, merchant, place or journey comes back only when a live row uses it that the deleting device had not seen, read from each side's live references before the merge. A delete made with its uses in view stays, as TAGS-07.1 allows, which narrows Pavel's pick A to the case his card asked about. (may be controversial)
33. **Before anyone picks a home zone, the first device that uploads to a remote without one writes its own zone as the home zone** (Pavel: "Fall back to UTC+0 by default, I think. Or to the timezone of the first device that initialized the github repo, actually."). The seed is stamped at the epoch, so any pick wins over it, and two racing seeds settle on one of the two by the merge's tie rule. A device that cannot tell its zone uses UTC and seeds nothing. (may be controversial)
34. **Archiving with "drop this period" asks "rewrite history" when it would change a closed period of another budget** (A1, row 14, if A1's first test confirms the case), following Pavel's "whenever". (sensible)

## Risks

- **No home zone yet, two devices in different zones.** Each device then falls back to its own zone, so two devices in different zones that import the same CSV before either has synced its lines key them differently, where before both used Berlin. `chooseZone` heals it once a recorded line has synced and none fits the reading device's home zone, or once three or more recorded lines have synced (final review I1, 2026-12-12). The first upload seeds the home zone (S1, rows 11–14), so the case narrows to imports made on a second device before its first sync. A change of the home zone splits the keys the same way, on any device: a later export is read in the zone its recorded completed lines fit while none fits the new home zone (TZ-16.3), except in the three cases of TZ-16.6 (`[gap]`).
- **Wave 5 holds four Opus implementers.** The manager starts them as the 5-hour window allows. BUDGET-05.9 and the restores are the largest.
- **BUDGET-05.9 works the budgets out twice per save,** as tag edits already do. A save on a large history is slower; A1's report gives the time of row 2's save over the demo budgets.

## Calls made while building

Filled by D2 on 2026-12-12 from the ledger's `Ruling:` lines (`.superpowers/sdd/2026-12-10-stories-build/progress-part2.md`) and the implementers' "Calls made" (`reports/p2-*-impl.md`). Each call is a standalone sentence, labelled "(sensible)" or "(may be controversial)"; a call a later ruling replaced says so and by what. Process calls (staffing, reviewers, file ownership, merge mechanics) and calls about layout or wording only are left out. Calls that went to Pavel's pages are marked so and appear here with their answers where he gave one.

### S1: the `synced_settings` table and the home zone's store
- The home zone can never be cleared: no delete or null write exists, so the sync never has a delete-against-edit case on it, and a user who wants "no home zone" picks the zone they are in (the manager's ruling B1 after Pavel's answer; it replaced an earlier ruling that kept a live row with a null value). (sensible)
- The first sync that uploads to a remote with no home zone writes this device's own zone as the home zone, stamped with the epoch so any pick beats it, and a device that cannot tell its zone writes nothing and uses UTC (ruling B1 seed, from Pavel's "Fall back to UTC+0 by default"). (sensible)
- On an "already in sync" sync (equal hashes), a device with no home-zone row still uploads once so that its seed reaches the remote, so one extra upload per device can happen before a home zone exists. (may be controversial)
- Saving the home zone that is already stored writes nothing, and saving over a seeded zone rewrites it as a real pick. (sensible)
- A device whose browser reports a zone this device cannot use is treated as one that cannot tell its zone. (sensible)
- A failure to read the home zone at the app's start only warns, and the app carries on with the device's own zone. (sensible)
- A seed that loses to a pick, or to another device's seed, is settled without a conflict note, while a pick against a pick still counts as a conflict. (sensible)
- A sync does not seed on a remote written by a newer app. (sensible)

### Z1: the import reads in the home zone
- A file's note "Times are read as X time ..., this device is set to Y" shows whenever the home zone differs from the device's zone and no recorded line decides the zone. (sensible)
- The import re-reads the home zone from the database for every file, because a second tab or a sync may have changed it meanwhile. (sensible)
- A file already staged keeps the zone stored with it when the home zone changes later (TZ-16.3). (sensible)
- The "left lines" guard of MATCH-12.9 blocks only the ±60 s pairing, not the same-second and by-day ones, which follows the story's wording. (sensible)

### Z2: the zone picker and Settings' home zone
- An edit that changes only a transaction's zone is saved: a `now`, `bank` or `receipt` time keeps its instant and source, a typed or unknown time keeps its wall clock and becomes `typed`, and a date-only time keeps its day (ruling C4). (sensible)
- A typed or unknown wall clock kept in another zone keeps its seconds, for transactions and corrections alike. (sensible)
- Whether a `now`, `bank` or `receipt` time is untouched is decided by comparing the shown wall clock with the saved instant's in the current zone, so retyping the same time keeps the bank's instant and source. (sensible)
- Picking "This device's zone" in a new transaction or correction makes the zone derived again, while in Settings it is stored as a pick. (sensible)
- A zone picked in a new transaction counts as typed, so closing the dialog asks "Discard your changes?". (sensible)
- The picker's most-used group also holds the zone it currently shows, so a zone the browser's list lacks (an old alias, UTC) is always available. (sensible)
- The zone counts that rank the picker's list count transactions only, not balance corrections, and are read once when the list first opens. (sensible)
- "UTC+0" is stored as `UTC`, the spelling browsers give `Etc/UTC` and `Etc/GMT`. (sensible)
- An offset such as "+05:00" is stored as its canonical `Etc/GMT` name (the review's M1). This replaced the first call, which stored what the browser gave back. (sensible)
- A zone-only edit leaves a row's "accounted for" day at its stored moment and zone, since only its day is ever read, so TZ-06.1's "at the transaction's wall time in its zone" holds only for the override as first written. (may be controversial)
- The import file list's "also" choice offers the file's own zone only, because the other candidates the import tried are not stored with the file. (sensible)
- A file's zone note keeps the import's own sentence before the picker when there is one. (sensible)
- A line given a zone whose file's zone changes later keeps its old moment and becomes typed, as every kept time edit already did (deferred to TASKS). (sensible)
- Z2's edits outside its file list stand: the transaction dialog asks "Discard your changes?" once for an Escape on a closed select, and rows titled with an offset zone now say "UTC+3" (ruling after the review). (sensible)

### A1: BUDGET-05.9, "rewrite history" whenever a closed period would change
- A start moved earlier leaves out all of the moved budget's own closed periods (the days it gains, the period its old start cut, and what its own carry-over then carries into its later closed periods) as what the start asks for, while carry-over it sends to another budget still counts. (may be controversial; Pavel's page: call-own-start-earlier)
- Direct acts on a past period (a move dated in a closed period, counting a row in or out, a spread of a purchase) save without the question, as a transaction edit does, and BUDGET-05.9's first sentence says so. (may be controversial; Pavel's page: call-direct-past-acts)
- Archiving with "drop this period" asks "rewrite history" when it would change another budget's closed period (rows 14 and 15), and a whole-period start inside the current period asks it when it re-cuts another budget's closed period (row 16), following Pavel's pick that the question is asked whenever. (sensible)
- An unarchive "from the start of the current period" that changes another budget's closed period asks the same question (row 17, the manager's ruling). (sensible)
- "Keep history" on the Tags page that would itself change a closed period (through the rules it widens and a group's keep-out) lists those periods and needs "rewrite history" typed; a Keep that changes none needs nothing typed (row 18, the manager's ruling). (sensible)
- A period that a change newly closes inside the current period is not counted as a changed closed period, so only periods closed before the change are compared. (sensible)
- Every new budget is checked, in a group or not, because what an ungrouped budget's earlier periods carry to another budget can reach that budget's closed periods. (sensible)
- A row whose total stays but whose result changes is listed, with what is left shown signed ("left +690.00 € → +700.00 €"). (sensible)
- The store's writes do not refuse by themselves: the asking is in the pages, before each write, and a write added later must call `pastChangeOf`. (sensible)
- Cancel writes nothing that its question covers, a start that an earlier question of the same save already saved stays saved, and a new budget is made only after its last question. (sensible)
- The question's Rewrite button keeps its outlined style so that Keep stays the primary choice, and Enter in the Tags dialog never chooses Rewrite when the user means Keep (the fix round's rulings). (sensible)

### A2: PERIOD-13.5, what was saved for the payday after an early salary
- What was saved for an expected payday applies from an early salary's day, whatever restart comes after the salary's day, including a restart on the payday itself and a one-full-period restart after the salary's day; a late or awaited salary never qualifies. (sensible; Pavel's option A)
- A restart dated before the salary keeps today's landing in both choices (to the period's end, or one full period). (sensible)
- An edit made after such a restart writes the change back on the salary's day, and a definition saved "from the next period" follows the same rule. (sensible)
- Once this merged, closed periods that the old landing had put on the old limit show the new limit with no question asked, since that is the fix Pavel asked for and there is no live data. (sensible)
- Superseded rulings, all replaced by the option C ruling in the next item (Pavel's answer of 2026-12-11 to call-late-salary-choice): the target "salary-first result in every order"; the refusal of "this period only" for a budget with a pending payday change (call-this-period-only-refused); PERIOD-13.6, which extended that refusal to page orders; the round-2 page-order guard; and the round-3 direction "never move the payday change behind anything saved from the salary's day on" (call-late-salary-after-restart). Each refusal patched one trigger of the same cause, a salary dated before a restart but entered after it.
- Option C (Pavel, 2026-12-11, call-late-salary-choice, with "make the history less ambiguous"): a history entry saved from a restart's period carries that restart's date (`from_restart` and `place_from_restart`), the choice then stays on its own landing while that restart exists and the salary is dated before it, and something else of the same kind saved between the salary's day and the payday keeps its own day; every history writer carries the marker unchanged. PERIOD-13.6 is retired. (may be controversial; confirmed by Pavel)
- A restart on the payday itself with an edit made before a late salary is entered, and a page-order or definition edit after a restart between the salary and the payday, stay order-dependent and are stated as limits in PERIOD-13.5 (the limits Pavel accepted with option C). (sensible)
- An entry on the salary's day itself, such as a budget's own start there, is overridden by the payday change, as it is with no restart. (sensible)
- A start moved earlier writes its new first version without a marker, since it names a literal day. (sensible)
- A definition edit made from a restart's period is written into the waiting definition, which lands on the edit's day, so the days from the salary's day to the restart keep the old definition (full days and prorating only). (sensible)
- A marker alone never makes a write, and an "all history" change sets no marker. (sensible)

### A3: MATCH-12.14 and MATCH-10.8
- The ±60 s window is the matching's existing "same moment" tolerance (`tolerances.sameMomentSeconds`, 60 by default), counting both ends: 60 s waits and 61 s is new. (sensible)
- A completed line whose one candidate transaction holds a CSV row found near and a PDF row found by its day waits as `moment` and never completes by itself. (sensible)
- A reverted line and a completed line that both started near one pending row each wait for it with no default, and each says another line may be it too, rather than letting one take the row. (may be controversial)
- A reverted line near a pending row proposes deleting that row as its default. (sensible)
- A staged pending line near a recorded completed line now waits for Pavel's "This is it" instead of going in as `replaced`; the same second still goes in without a tick. (sensible)
- A staged pending line waiting only on near completed lines also offers "Two separate transactions"; a wait by day or by text keeps "This is it" and Ignore only (MATCH-12.10). (sensible)
- A pending row completed from a `moment` wait keeps the pending row's time, as a text completion does. (sensible)
- An evidence pair is matched against the add window first and only then looked at further, and when two far pairs want one row both wait with no default. (sensible)
- Superseded: the first fix round applied MATCH-12.9 ("a statement lists each payment once") to every pairing, by day and by second too (may be controversial). The ruling after the review narrowed it back to the ±60 s branch, because the widening opened a silent completion that main does not have, so the day and same-second pairings stay as on main.
- A line or pending row at the synthetic 00:00 UTC still completes at its own exact second as before; only the 60 s window skips it. (sensible)

### A4: the restores of ACCT-11.6 and TAGS-07.7
- An account, merchant, place or journey comes back only in the race: a live transaction (for an account, also a live correction) uses it, which the side holding the tombstone did not have live before the merge; a delete made with its uses in view stands (ruling B2). (sensible)
- A restore is reported once, by the device whose merge restores it, and the other device takes the row by plain change detection, so in one sync order the deleting device sees its item come back with no note. (may be controversial)
- A use counts as the pair (using row, referenced id), so a row later moved onto the deleted thing counts as unseen. (sensible)
- A thing that only one side has, held there as a tombstone, stays deleted. (sensible)
- Only a transaction's merchant, place or journey counts as a use: plain #tags, a place's merchant, an account's tags, import rules, budget rules and journey periods do not. (sensible)
- A restored account keeps its group even when that group is deleted, and shows with the ungrouped accounts. (sensible)
- A restored account's tags that are not a list are left as they are. (sensible)
- The limit that a note can be lost with a lost upload is stated in the stories rather than fixed in the orchestrator. (sensible)

### A5: TAGS-11.9
- A parent that is kept only for its matches ranks by its best child. (sensible)

### A6: PILE-08.9, a deleted purchase takes its spread with it
- A purchase that another device deleted stays deleted when a later edit of it arrives, because the sync settles delete against edit as delete-wins, and its spread's moves stay deleted with it (the brief's row 14 corrected). (sensible)
- Overruled: the brief's row 13 stated "A deletes the purchase while B, offline, redoes its spread" as a limit. The ruling after the test-writer's failing test replaced it with a post-merge repair (`repairMoves`) that soft-deletes every live move of a deleted purchase, stamped from the purchase's delete, so every device writes the same rows and an Undo brings them back. (sensible)
- "Redo the spread" replaces only the moves of that budget, and another budget's spread of the same purchase stays. (sensible)
- The redo's prefill takes the old spread's borrowed amount out of the period's room, so the offer is not too generous. (sensible)
- The note that the spread no longer fits appears once the amount is committed, also for a re-typed amount that differs in digits (100 against 100.00), and names every budget that spreads it. (sensible)

### N1 to N6: the minors
- N1: a pair asked again on `online` that still has no rate of its day is not asked again until the page is opened again, while a thrown ask is asked again on the next `online`. (sensible)
- N1: another tab's restore removes the row's Undo toast, except while that row's own Undo is running. (sensible)
- N2: a receiving tab drops its own "last sync" line once another tab's sync is announced. (sensible)
- N3: a held-back Import's action bar says the reason without counts, while the failed-Import section keeps the exact counts. (sensible)
- N3: seen-before lines stay staged after a held-back Import until the next Import that writes. (sensible)
- N4: a trailing unused parameter of a test or hook callback is read as absent in the behaviour check, a timeout statement changed or removed inside a test body counts for nothing, and `goTo` with `remount` to another address pushes a normal history entry. (sensible)
- N5: a name clash for a Keep is judged against the live tags the store holds, ignoring case and counting synonyms, as the repository does; a Keep refused on a clash saves nothing, the flag included. (sensible)
- N6: the correct-balance icon is `check-circle` (Pavel is not sold on it and postponed changing it), and the phone's Accounts row is tightened instead of moving a button behind the menu. (may be controversial)

### N7 and the final review
- N7 got no separate test-writer or reviewer, because its change is test timing only, shown by before and after failure counts. (sensible)
- Final I1: `chooseZone` takes a zone that fits at least 1 recorded completed line while none fits the home zone, so a home-zone change never imports lines again; a zone fitting recorded lines beats the setting. (sensible)
- Final I1 departs from R1.26's "at least three", which Pavel agreed to on the import design's card; it stays built and goes to Pavel as one call (call-zone-from-one-line), recommendation keep. (may be controversial)
- When the home zone fits even 1 recorded line, another zone still needs 3 and more than the home zone to win. (sensible)
- A zone chosen by 1 or 2 recorded lines carries the source `overlap`, so the file list and the review title say the zone comes from earlier imports. (sensible)
- Pending lines are no evidence for the file's zone, so an export whose only shared line was pending when imported is read in the new home zone and imports that payment again (TZ-16.6, a `[gap]`). (may be controversial)
- The two other TZ-16.6 cases (the earlier zone is no candidate, and a file sharing lines with imports read in both zones) are recorded as a `[gap]` and not fixed. (may be controversial)
- Final I2: the import's Undo of a delete it made brings the purchase back together with the spread moves that went with the delete, stamped with the Undo's own stamp as `restore` does. (sensible)
- Two devices that each redo a spread offline keep both spreads, stated in PILE-08.9 as a limit, and the report of a redo against a delete (the old moves' two tombstones as conflicts) is deferred to TASKS. (sensible)
