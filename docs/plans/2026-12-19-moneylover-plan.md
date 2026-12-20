# MoneyLover import — implementation plan (MTKR-366)

> **Synthetic data.** Every amount, name, note, category, account name and date in this file is synthetic (invented), never copied from a real export. Use only synthetic data in this file (MTKR-281).

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task by task.

**Goal:** Read MoneyLover's CSV export and merge it into the app's rows per MoneyLover account (augment, add, ignore), with splits, covers, transfers and re-imports, reusing the Import page, the staging database, `writeCommit`, Undo and the synced import tables.

**Architecture:** A MoneyLover file is staged like any file, but its lines never enter the bank path. The store keeps them out of `ReviewSnapshot.files` / `lines` and hands them, with the reads only they need, to a new slice `ReviewSnapshot.moneylover`. Pure modules in a new folder `src/import/moneylover/` key, match, group and re-import them, work out what each writes, and build their review lines (`buildMoneyLoverReview`), which the store joins to the bank review (`joinReviews`) for the page. Their commit units come from `planMoneyLoverCommit` and go through the unchanged `writeCommit` and `undoImport`; the only commit-side addition is a tombstone for R8b (`CommitUnit.forgets`). No migration.

**Tech stack:** Vue 3 + TypeScript, Pinia, wa-sqlite (tests use the in-memory `Database`), PapaParse (already a lazy chunk of the Revolut reader), Vitest, `startJourney()` for the journey. No new dependency.

**Spec:** [2026-12-19-moneylover-import-design.md](2026-12-19-moneylover-import-design.md) (binding; its tables M, W, S, T, R, O are the rules and are cited here by row id), with Pavel's answers of 2026-12-19 ([2026-12-19-moneylover-decisions.md](2026-12-19-moneylover-decisions.md)):
- four calls as recommended;
- **events are ignored** (`ml-events-to-journeys`): the Event column stays in `raw` only, no event question, no `ml_event` rule, no journey written, `OUTCOME_TAG_FIELDS` untouched;
- **both apps side by side** (`ml-category-on-augment`): wherever a MoneyLover line sits beside a row of the app, the review shows the app's and MoneyLover's category name and note, also when they agree (MLOVER-06.7).

Also binding: the manager's ruling **R-transfer-names** (design §2, §4): a transfer row is told by its note, and the transfer categories are learned per file. The pre-flight scan's rulings are applied in this text. The import's map: [docs/import-map.md](../import-map.md). Read the design and your task's files first; this plan does not repeat them.

## How this plan runs

- **Before wave 1** `main` holds the approved design (with R-transfer-names in §2 and §4), the decisions record, `docs/stories/import-moneylover.md` and the MLOVER row of `docs/stories/README.md`, and `node scripts/check-stories.mjs` passes there. Without the area row the gate reads no MLOVER ID in a title. No transfer category name is needed from anyone: the reader learns them (Task 5).
- **Story IDs.** Every test of this plan names its rule at the start of its title (`it('MLOVER-04.1 adds to the one row of its day and amount', …)`), per CLAUDE.md. The IDs are those of `docs/stories/import-moneylover.md`, checked against it when this plan was written. The docs task (Task 28) checks every MLOVER ID used in a test against that file again. An ID that moved is retitled on the test's own branch; no test of this plan is tagged on `main` before it merges, so a retitle needs no `Behaviour-change:` line.
- **Branches and worktrees.** One branch per task, `mtkr-366-<task-slug>`, from local `main` when its wave starts, in `.claude/worktrees/mtkr-366-<task-slug>` with `node_modules` symlinked to the main checkout's. Never run `npm install`, `npm ci` or `npm prune` there (CLAUDE.md, Commands). No task adds a dependency.
- **What an implementer runs:**
  - `npm run lint`, `npm run type-check -- --force` (the symlinked `node_modules` shares vue-tsc's build info), and the affected specs (`npx vitest run <paths>`);
  - `npm run test:zones -- --changed` when it wrote a spec that names days or moments;
  - the property test (`src/import/moneylover/__tests__/moneylover.property.spec.ts`), once Task 18 has merged, when the task touches `src/import/moneylover/` or the store.

  A single-file run is for iterating; it is never the gate.
- **The gate runs at merge.** The manager (or a non-isolated merger agent) runs `scripts/merge-task.sh mtkr-366-<task-slug>` from the main checkout on `main` with a clean tree. The tasks of one wave merge one after another, in the order the wave's line says. The samples spec (Task 14) runs in every gate from then on, since the main checkout holds `report-samples/`.
- **Models.** Each task names its model. Implementers are Sonnet, and Opus where a decision table holds interacting rules. Reviewers are Sonnet with at least one probe, and Opus on Tasks 15, 16, 17, 19 and 20, which sit on the seams between the engine, its writes and the store. Run an Opus seam review after waves 4, 5 and 6.
- **The store contract.** Task 4 (wave 1) walks the page tasks screen by screen. It writes the store's reads, actions, returns, typed errors and the state that must survive a commit, an Undo, a reload or a second tab into `.superpowers/sdd/2026-12-19-moneylover/store-contract.md`. The manager pastes that list into the briefs of Tasks 19 and 20 as their contract, and page tasks cite it. A gap found after Task 19 or 20 merged becomes a small store task that merges before the page task needing it; a page task never patches the store on the side.
- **No dev-only harness.** Every screen is reachable in the browser by dropping the fixture files of Task 2 (a synthetic Revolut CSV first, then a MoneyLover export). Each page task runs its own browser check against `npm run dev` on a port of its own, with the Playwright headless MCP, and sends the screenshot paths to the manager before it runs the gate.
- **Shared files.**
  - CLAUDE.md and `docs/import-map.md` are edited by Task 28 only. Any other task reports the exact text its facts need, naming the section, and the manager hands it to Task 28.
  - `src/import/types.ts`, `src/db/types.ts` and `src/import/moneylover/types.ts` are edited by Task 1 only. Later tasks keep their own types in their own modules and export them from there. A task that needs a contract change stops and reports it; the manager routes it as a one-file contract task.
  - `src/stores/importReview.ts` is edited by Tasks 1 (two switches and `partAnswersKept`), 10, 19 and 20, each alone in its wave on that file.
- **Reports.** Each implementer reports the checks it ran with their results ("not run" when one could not run, "skipped" when a step said so), every call it made that this plan does not, and its CLAUDE.md / import-map text. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Waves** (a wave starts when the one before has merged; the order is the merge order):
  - Wave 1: Tasks 1, 2, 3, 4.
  - Wave 2: Tasks 5, 6, 7, 8, 9, 10.
  - Wave 3: Tasks 11, 12, 13, 14, 15.
  - Wave 4: Tasks 16, 17. Opus seam review of the engine.
  - Wave 5: Tasks 18, 19. Opus seam review of engine and store.
  - Wave 6: Tasks 20, 21. Opus seam review of the store's actions.
  - Wave 7: Tasks 22, 23, 24, 25.
  - Wave 8: Task 26, then Task 27, then Task 28 last.

## Global Constraints

- **Synthetic data only.** Every fixture, example and note is invented. Never copy a value, note, category, account name, date or amount from `report-samples/`, never open a real export to find a value, and keep the samples spec's assertions to zeros and booleans (Task 14).
- **No migration** (design §3.6). Should a task find it needs one, it stops and reports. A migration needed would be a new one (015, or staging 002), never an edit in place.
- **The bank import does not change.** Every existing spec stays green unedited. New behaviour goes into new spec files; no task edits, disables, skips or retitles a test already on `main`. Should one still have to change, the task stops and reports, since it would need a `Behaviour-change:` line.
- **Where MoneyLover lives.** MoneyLover code lives in `src/import/moneylover/`. A bank file is touched only by the task that names it, and only as far as its section says.
- **Never another field.** A MoneyLover line never writes the amount, the time, the account, the merchant, the place, the journey or the tags of a row it matched (MLOVER-06.2). It writes notes (`description__user`), category parts, and `description__auto` on a row it creates. The one exception is R8's update of a row the line's own Add made.
- **Transfers by their note** (R-transfer-names). A transfer row is one whose note, trimmed and in any letter case, starts with "Send to " or "Received from ". The transfer categories are learned per file, and a row in a learned transfer category without that note is a transfer too (one-sided). An adjustment is a row whose note, trimmed and in any case, is "Adjust Balance". No code or test names a real MoneyLover category.
- **Events are ignored.** The Event column is in `raw` only (MLOVER-01.4). Pairing twins by content still reads it (§3.2).
- **Zones.** The unit suite runs in Europe/Berlin. A MoneyLover line's `line_at_utc` is its date at 12:00 UTC (§3.2), the same in any run zone. A spec about days names the zone it reads them in and takes any other zone from `otherZone(at)` (`src/test-utils/zones.ts`), and it must pass under `npm run test:zones`.
- **Seeded random only.** Tests that generate cases use `seededRandom` and `distinctCases()` (`src/test-utils/seededRandom.ts`) and assert `cases.count`.
- **Database transactions** stay short and never await a fetch or a lazy `import()`; inside one, only `tx` is used. No transaction spans the app's database and staging.
- **The store is write-through.** A failed write leaves the state as it was.
- **Tests must catch the bug.** For a test written after its code: undo the code, see the assertion fail, restore. Every row of a decision table is one test, named by the row's story ID. The reviewer checks row by row.
- **UI rules (CLAUDE.md).**
  - Every action is a PrimeVue `Button`, labelled, with an `aria-label` that names its target.
  - A pre-pick or a pre-fill is drawn derived (`DERIVED_CLASS`), with its source on hover.
  - Phone and PC are told apart by `md:` only.
  - Use the existing pickers (`AccountPicker`, the category picker the import's prompts use) and the shared `FormRefusal` for a refusal.
- **Words.** The screen's words come from the design: "Augment", "Add", "Ignore", "Use MoneyLover's", "Keep both", "Use MoneyLover's category", "These rows are one charge", "Covers 3 of your rows", "Add as a new row", "Pick one of my rows…", "Waits for the bank's statement", "Account ignored", "No longer in MoneyLover", "Changed in MoneyLover". Internal names (`joined`, `skipped`, `augment`) stay out of the screen.

## Review Focus

1. **A re-import of the same export, renumbered and reordered, writes nothing:** Task 6, the row "two new rows, file order swapped"; Task 13, the R1 row; Task 18's first invariant; Task 27's re-import step.
2. **A note Pavel typed is never overwritten:** Task 7, the W3, R3 and "Keep both, then a new MoneyLover note" rows; Task 18's third invariant.
3. **Each leg has at most one claim group** (one line, one confirmed split's lines, or one covers line): Task 8, the "leg held" rows; Task 17, the RowTakenTwice row; Task 18's second invariant.
4. **Nothing synced is written for a line that waits quietly** (M14, M17, §4), and it counts as waiting nowhere: Task 8, the M14 and §4 rows; Task 17, the "folded" row; Task 21's count tests.
5. **The bank path is unchanged:** Task 10 (each reader of `import_lines`), Task 19 ("the bank review over a review with a MoneyLover file equals the bank review without it").

## File map

| File | Task | Responsibility |
|---|---|---|
| `src/import/types.ts`, `src/db/types.ts`, `src/import/moneylover/types.ts`, `src/import/reviewSetup.ts` (`ReviewSnapshot.moneylover`), `src/import/reviewPatch.ts` (`writtenOf`), `src/import/tolerances.ts` (`ML_TOLERANCES`), `src/import/review.ts` (`promptQuestion`), `src/import/autoSummary.ts` (`sourceName`), `src/stores/importReview.ts` (`MISSING_WORDS`, `promptRule`, `partAnswersKept`), `src/components/import/selection.ts`, `ruleWords.ts`, `fileLabels.ts` (`formatName`), `src/import/moneylover/__tests__/mlFixtures.ts` | 1 | The contract |
| `src/import/moneylover/__tests__/fixtures/*.csv`, `src/import/moneylover/__tests__/mlWorld.ts`, `.gitattributes` | 2 | Synthetic exports, the bank CSV and the app world they meet |
| `src/db/repositories/ImportLinesRepository.ts`, `src/import/commitPlan.ts` (`CommitUnit.forgets`), `src/import/commit.ts`, `src/import/undo.ts` | 3 | Reads, the tombstone, its Undo |
| `.superpowers/sdd/2026-12-19-moneylover/store-contract.md` | 4 | The store contract walk |
| `src/import/moneylover/reader.ts`, `src/import/detect.ts`, `src/import/fileType.ts` | 5 | The reader, learning the transfer categories |
| `src/import/moneylover/keys.ts` | 6 | Keys and occurrences |
| `src/import/moneylover/notes.ts`, `src/import/moneylover/splits.ts` | 7 | What a line writes: notes, parts, "still holds" |
| `src/import/moneylover/match.ts` | 8 | Candidates and one-to-one matching |
| `src/import/moneylover/groups.ts` | 9 | Splits and covers found by their sums |
| `src/stores/importReview.ts` (`readSnapshot`), `src/db/repositories/ImportLinesRepository.ts` (`examples`) | 10 | The bank's readers leave MoneyLover lines out; the lone leg widens |
| `src/import/moneylover/accounts.ts` | 11 | The account question's logic |
| `src/import/moneylover/transfers.ts`, `src/transactions/autoNote.ts` | 12 | Add and transfers |
| `src/import/moneylover/reimport.ts` | 13 | Re-import |
| `src/import/moneylover/snapshot.ts`, `src/import/moneylover/supersede.ts`, `src/import/moneylover/__tests__/moneylover.samples.spec.ts` | 14 | The slice's reads; the newer export; the local check over the real export |
| `src/import/moneylover/outcomes.ts` | 15 | What each outcome writes |
| `src/import/moneylover/review.ts`, `src/import/moneylover/words.ts` | 16 | The MoneyLover review |
| `src/import/moneylover/commitPlan.ts` | 17 | Its commit units |
| `src/import/moneylover/__tests__/moneylover.property.spec.ts`, `src/import/moneylover/__tests__/propertyWorld.ts` | 18 | The property test |
| `src/stores/importReview.ts` | 19 | The store: reads, build, commit |
| `src/stores/importReview.ts`, `src/db/repositories/ImportStagingRepository.ts` | 20 | The store: actions |
| `src/components/import/MoneyLoverCompare.vue`, `ReviewLineRow.vue`, `ReviewList.vue`, `resume.ts`, `ImportActionBar.vue`, `ImportDeviceFiles.vue` | 21 | Review rows: both apps side by side, the folds, the counts |
| `src/components/import/MoneyLoverAccounts.vue`, `src/views/ImportView.vue` | 22 | The account question; the banner's count |
| `src/components/import/ImportPrompts.vue` | 23 | The category question |
| `src/components/import/WaitPanel.vue`, `waitWords.ts`, `dialogLine.ts` | 24 | Deciding a MoneyLover line; its dialog |
| `src/components/import/ImportFileList.vue`, `ruleWords.ts`, `ImportRulesList.vue`, `ImportRuleDialog.vue`, `ImportResult.vue` | 25 | Small screens: the file list, the rules list, the result |
| `src/journeys/moneylover.journey.spec.ts` | 27 | The journey |
| page files only | 26 | The browser pass |
| `docs/import-map.md`, CLAUDE.md, the design, `docs/stories/coverage/` | 28 | Docs |

---

## Wave 1

### Task 1: The contract

**Files:** create `src/import/moneylover/types.ts`, `src/import/moneylover/__tests__/mlFixtures.ts`, `src/import/moneylover/__tests__/contract.spec.ts`; modify:
- `src/import/types.ts`, `src/db/types.ts`;
- `src/import/reviewSetup.ts` (the `ReviewSnapshot` interface only), `src/import/reviewPatch.ts` (`writtenOf` only), `src/import/tolerances.ts` (adds `ML_TOLERANCES`);
- `src/import/review.ts` (`promptQuestion` only), `src/import/autoSummary.ts` (`sourceName` only);
- `src/stores/importReview.ts` (`MISSING_WORDS`, `promptRule` and `partAnswersKept` only);
- `src/components/import/selection.ts` (`LACKS`, `ANSWERS`, the `PromptKey` switch), `src/components/import/ruleWords.ts` (the pattern switch), `src/components/import/fileLabels.ts` (`formatName`).

Any further file vue-tsc names for these widenings is this task's too: change it behaviour-neutrally and report it.

**Model:** Sonnet. **Depends on:** nothing.

The types every later task shares. Nothing behaves differently for a bank file: the widenings are optional fields and new union members, and the bank files above change only where the type-check asks, each with its final words. `src/import/types.ts` and `src/import/moneylover/types.ts` import from each other with `import type` only.

`src/import/types.ts`:

```ts
export type ImportSource = 'revolut-csv' | 'revolut-pdf' | 'revolut-savings-pdf' | 'moneylover-csv'
// STATEMENT_SOURCES is unchanged: MoneyLover is not a statement source (moneylover design §4).

/** How a MoneyLover account's rows that match nothing go in (moneylover design §3.1). */
export type MoneyLoverMode = 'augment' | 'add'

/** What only a MoneyLover row has (moneylover design §2, §4, ruling R-transfer-names). Its event stays in `raw` only (MLOVER-01.4). */
export interface MoneyLoverExtras {
  category: string // the Category column as written
  /**
   * By the note, trimmed and in any letter case: "Send to …" → `send`, "Received from …" →
   * `receive`; else, a row in a transfer category its file learned, by its sign (one-sided); else null.
   */
  transfer: 'send' | 'receive' | null
  /** The row's category is one its file learned as a transfer category. */
  transfer_category: boolean
  /** The note, trimmed and in any letter case, is "Adjust Balance" (M13). */
  adjustment: boolean
}
// ParsedLine gains:      ml?: MoneyLoverExtras        (absent on every bank line)
// PartAnswer becomes:    { account_id: ShortId; mode?: MoneyLoverMode } | { ignore: true } | { line_by_line: true }
// PartView.answer_source gains 'suggested' (a MoneyLover part's pre-pick, §3.1), and PartView gains
//                        add_count?: number   (an Add answer: the rows Import creates on it, MLOVER-02.6)
// LineChoice gains:      ml?: MoneyLoverChoice
export interface MoneyLoverChoice {
  note?: 'moneylover' | 'both' // W3, R3: absent = his note stays
  category?: true // W5, R7: "Use MoneyLover's category"
  split?: 'mine' | 'moneylover' // S5, R6: on the line a group is shown as
  covers?: UUID[] // M10 confirmed: the rows it covers, the head (smallest id) first
  missing?: 'delete' | 'keep' // R14, on a missing line's review line
  update?: true // R8: "Changed in MoneyLover" taken
  order?: 'take' | 'new' // R12: the survivor takes the earlier line, or is a new row
}
// StagedValueKey gains:  'ml_missing'   (Record<ref, LineChoice>: the choices of the review lines of
//                        recorded MoneyLover lines missing from the export, which have no staged line)
// WaitReason gains:      'ml_group' | 'ml_unmatched' | 'ml_his_split' | 'ml_update' | 'ml_missing' | 'ml_folded'
// Missing gains:         'ml_category'  (waits on the MoneyLover category question, MLOVER-09.1)
// PromptKey gains:       { kind: 'ml_category'; name: string }
// ReviewLine gains:      ml?: MoneyLoverLineView  (from './moneylover/types'; set on every MoneyLover line)
// WrittenFields gains (moneylover design §3.5):
//   leg?: ShortId                       the account of the leg the line holds (§3.3)
//   description__user?: string          the whole note field as written
//   description_kept?: string           Pavel's part kept before MoneyLover's ("Keep both", W3)
//   categories?: CategoryPart[]         the whole parts list as written, when the line wrote parts
//   covers?: { transaction_id: UUID; leg: ShortId; written: WrittenFields }[]   (§3.3 option A)
// CommitResult gains:    ml_corrections?: { account_id: ShortId; amount: MoneyAmount; at: LocalMoment }[]
//                        (MLOVER-08.1; Task 20 fills it, its rule there)
```

`src/db/types.ts`: `ImportRulePattern` gains `| { type: 'ml_category'; name: string }` (a MoneyLover category to an app category, §3.4). `ImportRuleOutcome` gains `mode?: 'augment' | 'add'` (a MoneyLover part rule's mode; `ruleId` leaves it out, so changing it updates the rule in place). "No category", allowed for a learned transfer category only, is an `ml_category` rule whose outcome is `{}`.

`src/import/moneylover/types.ts`, the seam of waves 3–6:

```ts
export const MONEYLOVER_SOURCE = 'moneylover-csv' as const
export const isMoneyLoverFile = (f: Pick<StagedFile, 'format'>): boolean => f.format === MONEYLOVER_SOURCE

/** The slice of a snapshot only MoneyLover lines read; `ReviewSnapshot.moneylover`, absent with no MoneyLover file in review. */
export interface MoneyLoverSnapshot {
  files: readonly StagedFile[] // the MoneyLover files in review: never in ReviewSnapshot.files
  lines: readonly StagedLine[] // their staged lines: never in ReviewSnapshot.lines
  missingChoices: ReadonlyMap<string, LineChoice> // staging's 'ml_missing'
  recorded: readonly ImportLine[] // every live 'moneylover-csv' line (`ofSource`)
  /** Live rows of every live account in the export's currencies, from its first day − 3 to now, and every row `recorded` names (transaction, covers). */
  rows: readonly Transaction[]
  /** Per row of `rows`, its live statement-source lines (O5, R14, S4's fee part). */
  statementLines: ReadonlyMap<UUID, readonly ImportLine[]>
  /** Per account, the day ('YYYY-MM-DD', home zone) of its newest statement line (M14, the §3.1 pre-pick). */
  statementDays: ReadonlyMap<ShortId, string>
  /** `${account}|${day}` of the statement lines staged in this review and not recorded (§4 "One review"). */
  stagedStatement: ReadonlySet<string>
  homeZone: string
}

export type MoneyLoverFold = 'account_ignored' | 'account_asked' | 'waits_for_statement'

/** Both apps side by side for one row of the app (MLOVER-06.7). */
export interface MoneyLoverCompare {
  transaction_id: UUID
  app: { categories: ShortId[]; note: string | null }
  moneylover: { ref: string | null; category: string; note: string }[]
}

/** A MoneyLover-only choice the panel offers; `decideMoneyLover` writes `set` into `LineChoice.ml` of each of `refs`. */
export interface MoneyLoverOffer {
  label: string
  set: MoneyLoverChoice
  refs: string[]
  chosen: boolean
}

/**
 * What Import writes for a MoneyLover review line. Task 15 works out each write (the patch of each
 * row, `{}` writing nothing, and the `written` of each line, by ref); Task 16 puts it on the line;
 * Task 17 only wraps it into units and records, so no write is worked out twice.
 */
export type MoneyLoverOutcome =
  // M1, M2, a proposal taken, a pick; a split when `refs` has 2–5 lines
  | { kind: 'augment'; transaction_id: UUID; leg: ShortId; refs: string[]; patch: TransactionUpdateInput; written: Record<string, WrittenFields>; replaces?: UUID }
  // M10 confirmed: the head first; `written` the head line's, its `covers` the other rows'
  | { kind: 'cover'; ref: string; rows: { transaction_id: UUID; leg: ShortId; patch: TransactionUpdateInput }[]; written: WrittenFields }
  // M16, T1, T2, T6, "Add as a new row"
  | { kind: 'create'; refs: string[]; id: UUID; input: TransactionCreateInput; written: Record<string, WrittenFields>; replaces?: UUID }
  // T5: a lone leg given its other side
  | { kind: 'other_side'; ref: string; transaction_id: UUID; patch: TransactionUpdateInput; written: WrittenFields }
  // R2, R5, R8 taken; `group`: the recorded lines of the group whose baseline is rewritten (B2)
  | { kind: 'update'; refs: string[]; transaction_id: UUID; patch: TransactionUpdateInput; written: Record<string, WrittenFields>; group: { line_id: UUID; written: WrittenFields }[]; replaces?: UUID }
  // Ignore, M13, R8b (`forgets` the old skipped line)
  | { kind: 'skip'; ref: string; forgets?: UUID }
  // R14: the row deleted, or kept and remembered
  | { kind: 'missing'; line_id: UUID; delete: boolean }

export interface MoneyLoverLineView {
  account: string // the MoneyLover account
  mode: MoneyLoverMode | 'ignore' | null // null: its account is asked (MLOVER-02.7)
  missing_line: UUID | null // a review line of a recorded line missing from the export: its id
  fold: MoneyLoverFold | null
  compare: MoneyLoverCompare[]
  offers: MoneyLoverOffer[]
  waits_on: PromptKey[] // the ml_category questions it waits for
  outcome: MoneyLoverOutcome | null // what Import writes; null while it waits
  proposed: MoneyLoverOutcome['kind'] | 'wait' | 'seen' // without Pavel's choices, for the decision log
  by: 'app' | 'pavel'
}

export interface MoneyLoverReview {
  lines: ReviewLine[] // each with `ml` set
  prompts: PromptKey[] // ml_category, in the order the categories first appear
  suggestions: ReadonlyMap<string, ShortId> // MoneyLover category → pre-filled app category (MLOVER-09.1)
  transferCategories: ReadonlySet<string> // the learned transfer categories of the staged lines: "No category" may answer these
  parts: ReadonlyMap<UUID, PartView[]> // per MoneyLover file
}

export interface MoneyLoverCommit {
  units: CommitUnit[]
  left: Record<string, UUID[]> // an entry for every MoneyLover ref it commits or takes out
  leaving: string[]
}
```

`ReviewSnapshot` (`reviewSetup.ts`) gains `moneylover?: MoneyLoverSnapshot`. `writtenOf` learns the five new keys, each taken only in its shape, as it takes the others. `ML_TOLERANCES` in `tolerances.ts`, each with a comment saying why, as the module's style is:

```ts
export const ML_TOLERANCES = {
  proposeDays: 3, // M3a: an exact row 2–3 days away is proposed, never taken (ml-date-window-proposal); also §4's fold window
  minorUnits: 1, // M5, M8: one minor unit off waits proposed
  nearPercent: 5, // M5a: a near row is within 5 % of the line…
  nearMinimum: { value: 200, scale: 2 }, // …or 2.00, whichever is more (in the line's currency's units)
  addGuardDays: 3, // M16: an Add row with an exact candidate within 3 days is never ticked
  splitMax: 5, // M7: up to 5 lines make one charge
  coverMax: 4, // M10: one line covers up to 4 rows
  suggestAgree: 3, // §3.4: a category pre-fill needs at least 3 agreeing one-to-one matches
} as const
```

Type-check fallout, with final words:
- `promptQuestion` says "Which category is MoneyLover's "<name>"?".
- `promptRule` gives `{ source: 'moneylover-csv', account_id: null, pattern: { type: 'ml_category', name }, outcome: { category_id: id } }`.
- `MISSING_WORDS` and `LACKS` say "the MoneyLover category"; `ANSWERS` maps `ml_category` to `ml_category`.
- `ruleWords.ts` reads "MoneyLover category "<name>" → <category>", or "→ no category".
- `formatName` gives "MoneyLover CSV", and `sourceName` (`autoSummary.ts`) "MoneyLover".
- `partAnswersKept` skips a `suggested` answer, as it skips `asked` and `kept` (neutral: MoneyLover file views have `parts: []`).
- `questionsFor` already passes over a `Missing` it does not map, and stays as it is.

`mlFixtures.ts` (tests only):
- `mlLine(over?: Partial<ParsedLine> & { ml?: Partial<MoneyLoverExtras> }): ParsedLine`: source `moneylover-csv`, `product` = account, `fee` 0, `balance` null, state `completed`, `raw` the nine fields;
- `mlFile(over?)`, `mlStaged(file, line, choice?)`;
- `mlRecorded(over?): ImportLine`: source `moneylover-csv`, `line_at_utc` 12:00 UTC of its date;
- `mlSnapshot(over?): ReviewSnapshot`, built on `snapshot()` of `src/import/__tests__/reviewFixtures.ts` with an empty `moneylover` slice.

**Tests** (`contract.spec.ts`):
- `MLOVER-06.3 writtenOf keeps a MoneyLover line's leg, note, kept part, parts and covers`;
- `MLOVER-06.3 writtenOf drops a malformed covers entry`;
- `MLOVER-09.1 a category answer keeps an ml_category rule of source moneylover-csv`;
- `MLOVER-02.7 a part rule's id leaves its mode out` (two outcomes that differ only in `mode` give one `ruleId`).

### Task 2: Synthetic exports and the world they meet

**Files:** create `src/import/moneylover/__tests__/fixtures/` with `export-1.csv`, `export-2.csv`, `export-older.csv`, `export-partial.csv`, `export-shuffled.csv`, `not-moneylover.csv` and `bank-main-card.csv`; create `src/import/moneylover/__tests__/mlWorld.ts`, `src/import/moneylover/__tests__/fixtures.spec.ts`; create `.gitattributes` with `src/import/moneylover/__tests__/fixtures/*.csv -text` (`core.autocrlf` is `input` and would strip the CRLF).

**Model:** Sonnet. **Depends on:** nothing.

One set of invented files, shared by the unit tests, the journey (Task 27) and every browser check. Every name and value below is invented; pick the exact amounts, keeping the relations each case needs. The transfer categories are invented too: "Money out" for the send rows and "Money in" for the receive rows (R-transfer-names: the reader learns them from the notes, so no test depends on MoneyLover's real labels).

The app world (`mlWorld.ts`, plain literals typed with today's `src/db/types.ts`):
- accounts "Main card" (EUR, not cash), "Wallet" (EUR, cash), "Kids wallet" (EUR, cash) and "Travel card" (USD, not cash, no rows);
- categories "Groceries", "Eating out", "Household", "Garden", "Tools", "Transport", "Gifts", "Fees", "Own moves";
- the bank lines of "Main card" in `bank-main-card.csv`, a Revolut CSV with `REVOLUT_CSV_HEADER`, all completed, between 2 and 10 Nov 2026;
- `ML_CASES`, which maps each case below to the IDs of its rows in `export-1.csv`.

The cases `export-1.csv` holds (UTF-8 with a BOM, CRLF, the nine columns in MoneyLover's order). The MoneyLover accounts are "Main card", "Wallet", "Kids wallet", "Old card" (no app account) and "Travel card".

| Case | MoneyLover rows | The app's side |
|---|---|---|
| M1, W1 | Main card, 3 Nov, −12.40, "Bakery", Groceries | bank line 3 Nov −12.40 |
| M2 | Main card, 4 Nov, −3.80 "Coffee" twice, Eating out | two bank lines 4 Nov −3.80 |
| W3 | Main card, 2 Nov, −7.00, "Bakery" | bank line 2 Nov −7.00, whose row Pavel noted "Bread and milk" (`ML_WORLD.edits`, set after the bank import) |
| M3a | Main card, 3 Nov, −25.00, "Dinner" | bank line 6 Nov −25.00, nothing within a day |
| M5 | Main card, 5 Nov, −10.00 | bank line 5 Nov −9.99 |
| M5a | Main card, 6 Nov, −22.00 | bank line 6 Nov −20.00 |
| M6 | Wallet, 2 Nov, −15.00 | bank line 2 Nov −15.00 on Main card only |
| M7 | Main card, 7 Nov, −18.00 Household and −12.00 Garden | bank line 7 Nov −30.00 |
| M10 | Main card, 8 Nov, −30.00, "Taxi to the airport" | bank lines 8 Nov −18.00 and −12.00, one text "City Taxi" |
| T3, M12 | Main card 10 Nov −50.00 "Send to Wallet" (Money out); Wallet 10 Nov +50.00 "Received from Main card" (Money in) | bank ATM line 10 Nov −50.00, which the cash rule makes a transfer to Wallet |
| T1 | Wallet −10.00 "Send to Kids wallet " (a trailing space), Kids wallet +10.00 "Received from Wallet", 9 Nov | none |
| T6 | Wallet −20.00 "Send to Old card", Old card +20.00 "Received from Wallet", 9 Nov | none |
| one-sided transfer | Wallet, 8 Nov, −5.00, "Pocket top-up", in Money out | none |
| M13 | Wallet, 5 Nov, +2.00, "Adjust Balance"; Kids wallet, 6 Nov, −1.00, " adjust balance " | none |
| M14 | Main card, 12 Nov, −8.00, "Lunch" | no bank line after 10 Nov |
| M15 | Main card, 2 Nov, −5.00, "Snacks" | no bank row near it |
| M16 | Wallet, 3 Nov, −4.50 "Ice cream" (Eating out) and 4 Nov −2.40 "Bus ticket" (Transport) | none |
| S6, MLOVER-09.1 | Wallet, 5 Nov, −6.00, "Flowers", Gifts, a category no rule maps | none |
| MLOVER-01.4 | Kids wallet, 6 Nov, −3.00, Event "Weekend trip" | none |
| MLOVER-01.2 | one row dated 31/02/2026 | none |
| MLOVER-02.2 | Travel card, two rows in USD | the Travel card account |

`export-2.csv`: export-1's rows renumbered and reordered, plus these changes:
- the M1 note becomes "Bakery, rye bread" (R2);
- the Garden member becomes "Tools" (R5);
- "Ice cream" becomes −5.40 (R8);
- one "Coffee" twin is deleted (R15);
- "Bus ticket" is deleted (R14);
- a new Wallet row is added on 11 Nov, −3.00, "Newspaper".

`export-older.csv` holds export-1's rows up to 6 Nov only (R16). `export-partial.csv` holds only Wallet's rows (R17). `export-shuffled.csv` holds export-1's rows with the columns in another order, the header in lower case, LF line ends and no BOM (MLOVER-01.1). `not-moneylover.csv` has eight of the nine columns.

**Tests** (`fixtures.spec.ts`):
- the export files start with the bytes EF BB BF and hold `\r\n`, and `export-shuffled.csv` holds neither;
- `bank-main-card.csv` reads as `revolut-csv` with no note, one line per bank line of `ML_WORLD`, and the ATM line of kind `atm`;
- every ID that `ML_CASES` names is in `export-1.csv`.

### Task 3: Reads, the tombstone and its Undo

**Files:** modify `src/db/repositories/ImportLinesRepository.ts`, `src/import/commitPlan.ts` (the `CommitUnit` type only), `src/import/commit.ts`, `src/import/undo.ts` (`undoBlockedIn`); create `src/db/repositories/__tests__/ImportLinesRepository.moneylover.spec.ts`, `src/import/__tests__/commitForgets.spec.ts`.

**Model:** Sonnet. **Depends on:** nothing.

- `ofSource(source: string): Promise<ImportLine[]>`: every live line of a source, by `line_at_utc`, then `id`.
- `newestStatementLines(): Promise<Map<ShortId, Date>>`: per account, the newest `line_at_utc` among its live `STATEMENT_SOURCES` lines (M14, the §3.1 pre-pick). `newestPerAccount` stays as it is.
- `tombstoneIn(tx, ids, stamp)`: soft-deletes the live lines among `ids`, stamped `stamp` (`deleted_at_utc` and `updated_at_utc`), and leaves the decision log untouched. `forgetIn` marks the newest record undone, which Undo's `putBackIn` would then carry back.
- `CommitUnit` gains `forgets?: UUID[]`: recorded lines this unit tombstones (R8b). `writeCommit` reads them with the unit's records in `linesIn` (so they land in the record's `rewritten`) and calls `tombstoneIn` after `recordIn`, in the same transaction. `undoImport` then puts them back live through `putBackIn`.
- `undoBlockedIn` counts a `rewritten` line as left by the Import when it is live with the Import's stamp, or deleted at that stamp (`deleted_at_utc` and `updated_at_utc` both `last.stamp`). Without this every Import holding an R8b tombstone could never be undone (`undo.ts`, `asLeft`). `LastCommit` does not change.

**Tests:**
- `MLOVER-03.8 a unit's forgets are tombstoned with the Import's stamp, their logs untouched`;
- `MLOVER-10.1 undoImport brings a tombstoned line back live, as it was`;
- `MLOVER-10.1 undoBlockedIn gives null for an Import whose only change since is its own tombstone`;
- and, untagged: `ofSource` gives a source's live lines only; `newestStatementLines` leaves out MoneyLover lines and deleted lines; a unit without `forgets` writes the same record as before.

### Task 4: The store contract walk

**Files:** create `.superpowers/sdd/2026-12-19-moneylover/store-contract.md` (the build's workspace; not committed, no branch, no gate).

**Model:** Sonnet. **Depends on:** nothing (it reads this plan, the design and the store at `main`).

Walk Tasks 21–25 screen by screen: the file list, the account question, the category question, the review's rows and folds, the panel, "Pick one of my rows…", the dialog of an Add line, the rules list, the result and the unfinished-import banner. For each screen write down what the store must give:
- the reads (computed refs and their types);
- the actions, with their signatures;
- what each action returns (a stamp for Undo);
- the typed errors each action throws, with their words;
- the state that must survive a commit, an Undo, a reload or a second tab.

Start from the reads and actions pinned in Tasks 19 and 20. Mark each one as covered by Task 19, covered by Task 20, or a gap. For each gap, name the screen that needs it and the design row behind it.

Also list:
- every place in `importReview.ts` that reads `snapshot.value.lines`, `review.value` or `stagedByRef`, and whether a MoneyLover ref reaching it is routed by Task 19 or 20, or must be refused (combine, uncombine, bulk edit);
- `pickableFor` and `pickPreview`, and what they give for a MoneyLover ref;
- the header's, the action bar's and the resume banner's counts of waiting lines, and where folded MoneyLover lines would be counted;
- every `fileOf(ref)` or ref-position parse that a missing line's ref `${fileId}:missing-${lineId}` meets.

Report the gaps to the manager; do not edit the plan.

---

## Wave 2

### Task 5: The reader, learning the transfer categories

**Files:** create `src/import/moneylover/reader.ts`, `src/import/moneylover/__tests__/reader.spec.ts`; modify `src/import/detect.ts` (`READERS` gains `moneyloverCsv`, after the Revolut readers), `src/import/fileType.ts` (`moneylover-csv` → `text/csv`).

**Model:** Sonnet. **Depends on:** Tasks 1, 2.

`export const moneyloverCsv: FormatReader`, design §2 and §4 with R-transfer-names. It reads with PapaParse and finds the columns by name in any order and letter case (`headerNames`, `hasColumns`, `canonicalHeader` from `revolutCsv.ts`). It recognises a file whose header holds the nine names. `readStatement` already decodes UTF-8 and `TextDecoder` drops the BOM.

Each row becomes a `ParsedLine`:
- `source` `moneylover-csv`; `product` the Account column; `currency`;
- `date` `YYYY-MM-DD` from `DD/MM/YYYY`; `started` and `completed` null;
- `amount` signed, at its written scale (at most two decimals);
- `fee` 0 in the currency; `balance` null; `state` `completed`; `pocket` null; `pdf` null;
- `text` the note;
- `type` the Category column, so the data fingerprint (`dataFingerprint`, STMT-01.15) tells apart two exports that differ only in a category;
- `kind` `transfer` for every transfer row, else `other`;
- `raw` the nine fields as written;
- `ml` `{ category, transfer, transfer_category, adjustment }`.

The transfer rows are found in two passes over the file's parsed rows:
1. classify each row by its note, trimmed and in any letter case: "Send to " → `send`, "Received from " → `receive`;
2. learn the file's transfer categories: the one category every `send` row shares, and the one every `receive` row shares. A side whose rows do not all share one category learns none;
3. a row in a learned category gets `transfer_category` true, and, when its note gave no side, `transfer` by its sign (a one-sided transfer row).

`adjustment` is true when the note, trimmed and in any letter case, is "Adjust Balance". A row whose date or amount cannot be read is left out and named in the file's note through `RowUnreadable` and `unreadNote` (`src/import/unreadRows.ts`), the spreadsheet row with the header as row 1. `period` is the first and the last date. `hints` hold the file name only. `balance_models` maps each account to `none`; the reader's own `balance_models` is `{}`, and `fee_on_top` is false.

**Decision table:**

| Story | Input | Outcome |
|---|---|---|
| MLOVER-01.1 | `export-1.csv` (BOM, CRLF, MoneyLover's column order) | format `moneylover-csv`, one line per readable row, `raw` holds nine fields |
| MLOVER-01.1 | `export-shuffled.csv` | the same lines as export-1, position aside |
| MLOVER-01.1 | `bank-main-card.csv` | `moneyloverCsv.recognises` is false; `readStatement` gives `revolut-csv` |
| MLOVER-01.1 | `export-1.csv` | `revolutCsv.recognises` is false |
| MLOVER-01.1 | `not-moneylover.csv` | not recognised: `readStatement` gives "Not recognised" |
| MLOVER-01.2 | a row dated 31/02/2026 | left out and named in the note in `unreadNote`'s words; the other rows staged |
| MLOVER-01.2 | an amount written `12,40` or `abc` | left out, named the same way |
| MLOVER-01.2 | every row unreadable | readable, no lines, the note names them (as Revolut's) |
| MLOVER-04.3 | note "Send to Wallet" | `transfer` `send`, `kind` `transfer` |
| MLOVER-04.3 | note "received from wallet" (lower case) | `receive` |
| MLOVER-04.3 | note "Send to Kids wallet " (a trailing space) | `send` |
| MLOVER-04.3 | export-1's "Pocket top-up" in Money out | `transfer_category` true, `transfer` `send` by its sign |
| MLOVER-04.3 | export-1's Money out rows | every one `transfer_category` true |
| MLOVER-04.3 | a literal file whose "Send to" rows are in two categories | those rows are still `send`; no send category is learned; the other rows of those categories are plain |
| MLOVER-08.1 | note "Adjust Balance" | `adjustment` true |
| MLOVER-08.1 | note " adjust balance " | true |
| MLOVER-08.1 | note "Adjust Balance later" | false |
| MLOVER-01.4 | Event "Weekend trip" | in `raw` only: not in `text`, `type` or `ml` |
| MLOVER-01.1 | a quoted note holding a comma and a doubled quote | read whole |
| MLOVER-01.1 | two exports equal but for one row's category | their `dataFingerprint`s differ |

### Task 6: Keys and occurrences

**Files:** create `src/import/moneylover/keys.ts`, `src/import/moneylover/__tests__/keys.spec.ts`.

**Model:** Opus. **Depends on:** Task 1.

Design §3.2, R11, R12, R15; MLOVER-03.1, 03.2.

```ts
export function mlLineKey(line: ParsedLine): string // `ml|${date}|${keyText(decimalOf(amount))}|${currency}`
export function mlLineAt(line: ParsedLine): Date // its date at 12:00:00.000Z
/** What step 1 of the pairing compares: account, note, category, event, Exclude Report (`raw`). */
export function mlContent(raw: Record<string, unknown>, withExclude?: boolean): string
export interface MlKeyInput { ref: string; account_id: ShortId; line: ParsedLine; file_order: number }
export interface MlKeyed extends KeyedLine {
  paired: 'content' | 'order' | null // how it found its recorded line; null: new
  recorded: ImportLine | null
}
export interface MlKeys {
  keyed: Map<string, MlKeyed>
  unpaired: ImportLine[] // recorded lines of the keys met that no row took: missing candidates
  uncertain: Set<string> // refs of a key group where a row paired by order and a line is unpaired (R12)
}
export function keyMoneyLover(inputs: readonly MlKeyInput[], recorded: readonly ImportLine[]): MlKeys
/** The pairing of two lists by content, then by order (§3.2); Task 14 reuses it between two exports. */
export function pairByContent<A, B>(
  a: readonly A[], b: readonly B[],
  contentA: (x: A) => string, contentB: (x: B) => string,
  orderA: (x: A) => number, orderB: (x: B) => number,
): { pairs: [A, B, 'content' | 'order'][]; leftA: A[]; leftB: B[] }
```

The id is `importLineId('moneylover-csv', account_id, line_key, occurrence)`. `text_match` is `textMatch(note)`. `bridges` is `[]`. Recorded lines are compared per account and key, live ones only.

**Decision table** (one app account, one key unless said):

| Story | Rows staged | Recorded lines | Outcome |
|---|---|---|---|
| MLOVER-03.1 | one | none | occurrence 1; id from source, account, key and 1 |
| MLOVER-03.1 | one, note "A" | none; then the same with note "B" | the same id: the note is not in the key |
| MLOVER-03.1 | one under ML account "Wallet", one under "Pocket money", both mapped to one app account | none | one key group, occurrences 1 and 2 |
| MLOVER-03.1 | the same row mapped to two app accounts | none | numbered under each account independently |
| MLOVER-03.2 | one, same content | 1 | paired by content, takes 1 |
| MLOVER-03.2 | one, note edited | 1 | paired by order, takes 1 |
| MLOVER-03.2 | A, B differing in note | 1 holds B's content, 2 holds A's | A takes 2, B takes 1 |
| MLOVER-03.2 | two identical twins | 1 and 2 identical | 1↔1, 2↔2 |
| MLOVER-03.2 (R11) | A unchanged (B deleted in MoneyLover) | 1 = A, 2 = B | A takes 1 by content; 2 unpaired; not uncertain |
| MLOVER-03.2 (R12) | A′ (A's note edited; B deleted) | 1 = A, 2 = B | A′ takes 1 by order; 2 unpaired; A′'s ref in `uncertain` |
| MLOVER-03.4 (R15) | X (one of identical twins X, X gone) | 1 = X, 2 = X | X takes 1; 2 unpaired |
| MLOVER-03.2 | two new rows | none | 1 and 2 in content order, then file order |
| MLOVER-03.2 | the same two new rows, file order swapped | none | the same ids as the row above |
| MLOVER-03.2 | a new row beside paired ones | 1 and 3 live | the new row takes 2 |
| MLOVER-03.1 | any | — | `line_at` is the date at 12:00Z whatever the run zone (passes under `test:zones`) |
| MLOVER-03.2 | export-1 keyed; then export-2's unchanged rows keyed against those lines | export-1's lines | every unchanged row pairs by content with its own line |

### Task 7: What a line writes: notes, parts and "still holds"

**Files:** create `src/import/moneylover/notes.ts`, `src/import/moneylover/splits.ts`, `src/import/moneylover/__tests__/notes.spec.ts`, `src/import/moneylover/__tests__/splits.spec.ts`.

**Model:** Opus. **Depends on:** Task 1.

Two pure modules on one seam, `WrittenFields`. Notes: design §6.1, S7's notes, W1–W3, R2–R4 (MLOVER-05.6, 06.1, 06.3). Parts: §6.2 S1–S6, §3.5 parts, R5–R7 (MLOVER-05.1, 05.2, 05.3, 05.5, 06.3, 06.5).

```ts
// notes.ts
/** The note a line writes: the Note column, null when empty, and null when it starts (trimmed, any case) with MoneyLover's wording "Send to " or "Received from ". */
export function mlNote(line: ParsedLine): string | null
/** A group's notes as one text (S7): the bank total's number taken out, case repeats and contained notes dropped, the rest joined by "; " in file order. */
export function joinedNote(notes: readonly (string | null)[], total: MoneyAmount): string | null
export interface NoteWrite {
  description__user: string | null | undefined // undefined: leaves the row's note alone
  written: Pick<WrittenFields, 'description__user' | 'description_kept'>
  offers: ('moneylover' | 'both')[] // offered beside his note (W3, R3)
  ticked: boolean
}
/** What a line's note does on `row`, given what it wrote before (`written`, absent on a first import) and Pavel's choice. */
export function noteWrite(
  row: Pick<Transaction, 'description__user'>,
  note: string | null,
  written: WrittenFields | null,
  choice: MoneyLoverChoice['note'],
): NoteWrite
/** §3.5: the row still holds the note the line wrote. */
export function noteHolds(written: WrittenFields, row: Pick<Transaction, 'description__user'>): boolean

// splits.ts
export interface SplitMember { ref: string; amount: MoneyAmount; category: ShortId | null | undefined } // undefined: unmapped; null: "No category"
export interface SplitInput {
  row: Transaction
  leg: ShortId
  members: readonly SplitMember[] // signed as the account saw them
  feePart: CategoryPart | null // the fee part a statement line's `written.fee_part` names
  feeCategory: ShortId | null
  written: WrittenFields | null // this group's baseline from an earlier Import
  resolve: (id: ShortId) => ShortId | null // tag ids through merges (`tagResolver`)
}
export type SplitOutcome =
  | { kind: 'parts'; categories: CategoryPart[]; highlight: boolean } // S1–S4
  | { kind: 'single'; category_id: ShortId | null } // S1a: no split, a plain augment; null: "No category", on a transfer (T7 review I1)
  | { kind: 'waits_category'; refs: string[] } // S6
  | { kind: 'waits_his_split' } // S5, R6: "Keep mine" is the default
  | { kind: 'waits_fee' } // S4: the fee is bigger than the largest part
export function splitOutcome(input: SplitInput, choice: MoneyLoverChoice['split']): SplitOutcome
/** §3.5: the row still holds the parts the line wrote: same categories (through `resolve`), each at its written amount scaled by total now / total then within one minor unit, the bank's fee part left out. */
export function partsHold(written: WrittenFields, row: Transaction, resolve: SplitInput['resolve'], feePart: CategoryPart | null): boolean
```

Each side's parts add up exactly to that side's total in every `parts` outcome (`assertParts`' rule, `transactionRules.ts`).

**Decision table** (notes):

| Story | Row's note | MoneyLover's note | Written before | Choice | Outcome |
|---|---|---|---|---|---|
| MLOVER-06.1 (W1) | empty | "Bakery" | none | — | writes "Bakery"; `written.description__user` "Bakery"; ticked |
| MLOVER-06.1 (W2) | "Bakery" | "Bakery" | none | — | writes nothing; `written` has no `description__user`; ticked |
| MLOVER-06.1 (W3) | "Bread and milk" | "Bakery" | none | — | writes nothing; offers `moneylover`, `both`; ticked |
| MLOVER-06.1 | "Bread and milk" | "Bakery" | none | `moneylover` | writes "Bakery"; written "Bakery" |
| MLOVER-06.1 | "Bread and milk" | "Bakery" | none | `both` | writes "Bread and milk; Bakery"; written that, `description_kept` "Bread and milk" |
| MLOVER-06.3 (R2) | "Bakery" | "Bakery, rye bread" | "Bakery" | — | writes "Bakery, rye bread"; ticked |
| MLOVER-06.3 (R3) | "Bread" (edited since) | "Bakery, rye bread" | "Bakery" | — | as W3: nothing written, offers, ticked |
| MLOVER-06.3 (R4) | empty | "Bakery, rye bread" | none (W2 or W3 kept his) | — | as W1 |
| MLOVER-06.1 | "Bread and milk; Bakery" | "Bakery 2" | written that, kept "Bread and milk" | — | writes "Bread and milk; Bakery 2"; kept unchanged |
| MLOVER-06.1 | empty | "Send to Kids wallet" | none | — | writes nothing; offers nothing |
| MLOVER-06.1 | empty | " received from wallet" | none | — | writes nothing (trimmed, any case) |
| MLOVER-06.1 | empty | "Pocket top-up" on a one-sided transfer row | none | — | writes "Pocket top-up" |
| MLOVER-05.6 | — | "Shop 18.00", "shop" on an 18.00 row | — | — | "Shop" |
| MLOVER-05.6 | — | "Shop 18" on an 18.00 row | — | — | "Shop" (the number's value counts, not its digits) |
| MLOVER-05.6 | — | "Coffee", "Coffee and cake" | — | — | "Coffee and cake" |
| MLOVER-05.6 | — | "Taxi", "Bus" | — | — | "Taxi; Bus" |
| MLOVER-05.6 | — | null, "Gift" | — | — | "Gift" |
| MLOVER-05.6 | — | all empty | — | — | null |

**Decision table** (parts; amounts as the account saw them):

| Story | The row now | Members | Outcome |
|---|---|---|---|
| MLOVER-05.1 (S1) | one part, 30.00 | 18.00 Household, 12.00 Garden | parts Household 18.00, Garden 12.00 |
| MLOVER-05.2 (S1) | one part, 30.00 | 10.00 Household, 8.00 Household, 12.00 Garden | Household 18.00, Garden 12.00 |
| MLOVER-05.5 (S1a) | one part, 30.00 | both Household | single Household |
| MLOVER-05.2 (S2) | 30.00 EUR paid, 3,300.00 AMD far side | 18.00, 12.00 | far parts 1,980.00 and 1,320.00; the far total stays |
| MLOVER-05.2 (S2) | 10.00 EUR, 33.33 far | three members of 3.33, 3.33, 3.34 | the far parts add up to 33.33; the rounding remainder goes to the largest part |
| MLOVER-05.2 (S3) | 30.00 | 18.00 Household + 12.01 Garden (M8) | the totals stay 30.00; the difference goes to the largest part: Household 17.99, Garden 12.01; `highlight` true |
| MLOVER-05.2 (S4) | 30.50 with the bank's 0.50 fee part | 18.00 Household + 12.50 Garden | the fee part 0.50 stays; the fee comes out of the largest part: Household 17.50, Garden 12.50 |
| MLOVER-05.2 (S4) | 2.00 with the bank's 1.50 fee part | 1.20 + 0.80 | `waits_fee` (the largest part, 1.20, is smaller than the fee) |
| MLOVER-05.2 (S4) | 30.50 with a 0.50 fee part | 30.00 Household + 0.50 in the fee category | the 0.50 member is the fee part: parts Household 30.00, fee 0.50; no second fee part |
| MLOVER-05.3 (S5) | two parts no line wrote | 18.00, 12.00 | `waits_his_split`; with `split: 'moneylover'`: parts |
| MLOVER-05.1 (S6) | one part | a member with `category` undefined | `waits_category` naming that member |
| MLOVER-06.3 (R5) | the parts as written | the category of one member changed | `partsHold` true, so the new parts are written |
| MLOVER-06.3 (R6) | Pavel moved 2.00 between the parts since | — | `partsHold` false: `waits_his_split` |
| MLOVER-06.3 | the bank rescaled 30.00 → 30.60 in proportion | — | holds |
| MLOVER-06.3 | the bank split off its 0.50 fee part since | — | holds |
| MLOVER-06.5 | a written category merged into another since | — | holds |

### Task 8: Candidates and one-to-one matching

**Files:** create `src/import/moneylover/match.ts`, `src/import/moneylover/__tests__/match.spec.ts`.

**Model:** Opus. **Depends on:** Task 1.

Design §5 candidates and order steps 2 and 3 (the groups are Task 9), M1–M6, M12–M17, §4 "One review with statements", O2; MLOVER-04.1–04.6, 07.1, 07.2, 07.3, 02.3, 08.1.

```ts
export interface MlMatchLine { ref: string; account: ShortId; day: string; amount: MoneyAmount /* signed, account side */; mode: MoneyLoverMode; file_order: number; adjustment: boolean }
/** Legs another MoneyLover line holds (`written.leg`, `covers`), less those held only by `missing` lines (S2). */
export function heldLegs(recorded: readonly ImportLine[], missing: ReadonlySet<UUID>): Set<string> // `${transaction_id}|${account}`
export type MlMatch =
  | { kind: 'match'; transaction_id: UUID; leg: ShortId; how: 'exact' | 'twins' }
  | { kind: 'proposed'; transaction_id: UUID; leg: ShortId; why: 'near_day' | 'days_2_3' | 'minor_unit' | 'other_account' }
  | { kind: 'ambiguous'; candidates: UUID[] }
  | { kind: 'near'; transaction_id: UUID } // M5a
  | { kind: 'none' }
export function matchMoneyLover(
  lines: readonly MlMatchLine[],
  rows: readonly Transaction[],
  held: ReadonlySet<string>,
  mapped: ReadonlySet<ShortId>, // the app accounts MoneyLover parts are answered with (for M6)
): Map<string, MlMatch>
/** §4: a line whose account has a staged statement line within `ML_TOLERANCES.proposeDays` of its day waits quietly. */
export function waitsForStagedStatement(line: Pick<MlMatchLine, 'account' | 'day'>, stagedStatement: ReadonlySet<string>): boolean
export type MlUnmatched =
  | { kind: 'waits_for_statement' } // M14
  | { kind: 'ask' } // M15: Add as a new row, Pick, Ignore; no default
  | { kind: 'add' } // M16, ticked
  | { kind: 'add_waits'; why: 'candidate' | 'near' | 'category' } // M16 that waits
export function unmatchedOutcome(
  line: MlMatchLine,
  ctx: { statementDay: string | null; category: ShortId | null | undefined; nearOrCandidate: 'candidate' | 'near' | null },
): MlUnmatched
```

A candidate is a live leg on the line's account in its currency, the account side of a two-currency row, not in `held`. The day is the row's own (`wallOf(t.transaction_at).day`). Adjustments (M13) never match: the review skips them by default. `file_order` is `ParsedLine.position`, never MoneyLover's ID column.

**Decision table:**

| Story | Line | Rows | Outcome |
|---|---|---|---|
| MLOVER-04.1 (M1) | −12.40, 3 Nov | one −12.40 on 3 Nov | match, exact |
| MLOVER-04.1 (M2) | two −3.80 on 4 Nov, file order a, b | rows at 09:00, 15:00 | a → 09:00, b → 15:00, twins |
| MLOVER-04.2 (M3) | 3 Nov | one exact on 4 Nov | proposed, `near_day` |
| MLOVER-04.2 (M3a) | 3 Nov | one exact on 6 Nov, nothing within a day | proposed, `days_2_3` |
| MLOVER-04.2 (M4) | 3 Nov | exact on 5 and 6 Nov | ambiguous |
| MLOVER-04.2 (M4) | one line, 3 Nov | two exact on 3 Nov | ambiguous |
| MLOVER-04.2 (M3a) | 3 Nov | one exact on 7 Nov | none |
| MLOVER-04.2 (M5) | −10.00 | −9.99 same day | proposed, `minor_unit` |
| MLOVER-04.5 (M5a) | −22.00 | −20.00 within a day (≤ 2.00 off) | near |
| MLOVER-04.5 (M5a) | −22.00 | −19.50 (2.50 off, over 5 % and 2.00) | none |
| MLOVER-04.2 (M6) | on Wallet, −15.00, 2 Nov | −15.00 on Main card only, which is mapped | proposed, `other_account`, leg Main card |
| MLOVER-04.2 (M6) | as above | −15.00 on an unmapped account | none |
| MLOVER-04.4 | −12.40 | the one row's leg is in `held` | none |
| MLOVER-04.4 | −12.40 | the leg held only by a missing line | match |
| MLOVER-04.4 | −12.40 | the row is claimed by a statement line | match (a bank hold is no obstacle) |
| MLOVER-04.3 (M12) | send −50.00 on Main card | a transfer Main card → Wallet of 50.00 | match through its Main card leg |
| MLOVER-04.3 (M12) | receive +50.00 on Wallet | the same transfer, its Main card leg held | match through its Wallet leg |
| MLOVER-04.1 | a 30.00 EUR line | a row paying 30.00 EUR for 3,300 AMD on another account side | matched by its EUR side |
| MLOVER-07.1 (M14) | unmatched, augment, day ≥ the newest statement day | — | `waits_for_statement` |
| MLOVER-07.1 (M14) | unmatched, augment, account with no statement lines | — | `waits_for_statement` |
| MLOVER-07.1 (§4) | its account has a staged statement line on its day | — | `waitsForStagedStatement` true (the review folds it before matching) |
| MLOVER-07.1 (§4) | its account has a staged statement line 3 days away | — | true |
| MLOVER-07.1 (§4) | the nearest staged statement line of its account is 4 days away, or on another account | — | false |
| MLOVER-07.2 (M15) | unmatched, augment, before the newest statement day | — | ask |
| MLOVER-07.3 (M16) | unmatched, add, category mapped, nothing within 3 days | — | add |
| MLOVER-04.6 (M16) | unmatched, add, an exact row 3 days away | — | `add_waits` candidate |
| MLOVER-04.6 (M16) | unmatched, add, a near row | — | `add_waits` near |
| MLOVER-07.3 (M16) | unmatched, add, category unmapped | — | `add_waits` category |

### Task 9: Splits and covers found by their sums

**Files:** create `src/import/moneylover/groups.ts`, `src/import/moneylover/__tests__/groups.spec.ts`.

**Model:** Opus. **Depends on:** Task 1 (its inputs are its own types; it uses nothing of Task 8).

Design §5 order step 3, M6a, M7–M11; MLOVER-04.7, 05.1, 05.4.

```ts
export interface GroupLine { ref: string; account: ShortId; day: string; amount: MoneyAmount; note: string | null; file_order: number }
export interface FreeLeg { transaction_id: UUID; account: ShortId; day: string; amount: MoneyAmount; merchant_id: ShortId | null; bank_text: string | null }
export type MlGroup =
  | { kind: 'split'; refs: string[]; transaction_id: UUID; leg: ShortId; off: boolean } // M7; `off`: one minor unit (M8)
  | { kind: 'covers'; ref: string; transaction_ids: UUID[]; preselected: boolean } // M10
export interface MlGroups { groups: MlGroup[]; contested: MlGroup[][] } // M11
/** Among the lines no match took and the legs no line took. */
export function findGroups(lines: readonly GroupLine[], legs: readonly FreeLeg[]): MlGroups
/** M6a: an M1 match whose note names, as a number, the total of another free leg a split with this line would complete exactly. */
export function splitHint(match: { ref: string; transaction_id: UUID }, line: GroupLine, lines: readonly GroupLine[], legs: readonly FreeLeg[]): MlGroup | null
```

The search stays within one account, one sign and a day of the leg. It is bounded by `ML_TOLERANCES.splitMax` and `coverMax`, and it must finish in under 200 ms over 1,500 lines and 1,500 legs (a test with a seeded random world).

**Decision table:**

| Story | Lines | Legs | Outcome |
|---|---|---|---|
| MLOVER-05.1 (M7) | −18.00, −12.00 on 7 Nov | −30.00 on 7 Nov | split |
| MLOVER-05.1 (M7) | five lines adding up | one leg | split |
| MLOVER-05.1 (M7) | six lines adding up | one leg | none |
| MLOVER-05.1 | −18.00 and +12.00 | −6.00 | none (one sign) |
| MLOVER-05.1 | the two lines on different accounts | — | none |
| MLOVER-05.1 | — | the leg 2 days away | none |
| MLOVER-05.2 (M8) | −18.00, −12.01 | −30.00 | split, `off` true |
| MLOVER-05.1 (M9) | −18.00, −12.02 | −30.00 | none |
| MLOVER-05.4 (M10) | −30.00 | −18.00, −12.00 on 8 Nov, one bank text | covers, preselected |
| MLOVER-05.4 (M10) | −30.00 | the same legs, different merchants and texts | covers, not preselected |
| MLOVER-05.4 (M10) | −40.00 | four legs adding up | covers |
| MLOVER-05.4 (M10) | −50.00 | five legs adding up | none |
| MLOVER-05.1 (M11) | three lines where two pairs each add up to the leg | one leg | contested: both splits, no default |
| MLOVER-05.4 (M11) | one line | two sets of legs adding up to it | contested |
| MLOVER-04.7 (M6a) | an M1 match "Shop 30.00" −18.00; a free line −12.00 | a free leg −30.00 | the split proposed |
| MLOVER-04.7 (M6a) | "Shop 45.00" | no leg of 45.00 | null |

### Task 10: The bank's readers leave MoneyLover lines out

**Files:** modify `src/stores/importReview.ts` (`readSnapshot` only), `src/db/repositories/ImportLinesRepository.ts` (`examples` only); create `src/stores/__tests__/importReviewMoneyLoverReaders.spec.ts`, `src/import/__tests__/loneLegMoneyLover.spec.ts`, `src/db/repositories/__tests__/ImportLinesRepository.examples.spec.ts`.

**Model:** Sonnet. **Depends on:** Tasks 1, 3.

Design §4 "Readers of `import_lines`", "Not in the memory", O4. One row per use of a reader that takes every source:

| Story | Use | Change | Test |
|---|---|---|---|
| MLOVER-06.2 | `readSnapshot`'s `recorded` (from `inPeriod`): the review's `linked`, fee parts, pending rows, the ranking's recorded evidence, the balance checks and the after-Import lists of rows no bank line matched | drop `source === 'moneylover-csv'` from `inPeriod`'s result | a MoneyLover line recorded on a bank row's day leaves that row in `unmatched_rows`, the bank line's ranking and its `linked` as without it |
| MLOVER-06.2 | `ImportLinesRepository.examples` (the memory) | `AND l.source <> 'moneylover-csv'` | a MoneyLover line with the bank text's `text_match` is no example |
| MLOVER-07.5 (O4) | `readSnapshot`'s `loneLegs` (`forTransactions` filtered to `STATEMENT_SOURCES`) | also take `moneylover-csv` lines in state `imported` (the row is the line's own, Add made it) whose row no statement line holds | the ATM line meets the cash income a MoneyLover line added as its other side and waits, never a second cash leg; it wins over the new transfer the cash rule would make |
| MLOVER-07.5 | the same filter | a `joined` MoneyLover line (it augmented a bank-made one-leg row) is never taken: `loneLegFor` reads a MoneyLover line as another bank and would match on amount within `transferDays`, past the same-second test | a bank-made expense a MoneyLover line augmented gives the same lone-leg result as with no MoneyLover line |
| MLOVER-03.6 | the same filter | an `imported` MoneyLover line whose row a statement line now holds (O5) is not taken: the statement line's own entry stands | the lone-leg result equals the one without the MoneyLover line |
| MLOVER-07.5 | `newestPerAccount` ("Imported so far") | none: keeps MoneyLover lines | an account with only MoneyLover lines is listed |
| MLOVER-07.5 | the "From the import of …" chip (`TransactionsRepository`) | none | a row a MoneyLover Import wrote shows under its stamp |
| — | `claimedTransactionIds` | none: already statement sources only | a MoneyLover line claims no row |

The O4 test in `loneLegMoneyLover.spec.ts` is a review-level test. Over `snapshot()` of `reviewFixtures.ts`, give `loneLegs` a cash income on Cash recorded by a `moneylover-csv` line, answer the cash prompt with Cash, and stage an ATM line of the same amount on the day: the line's proposal is the lone leg's other side (`reason` `lone_leg`), not a new transfer. Should the cash rule win, stop and report: the fix is in `review.ts`, which this task does not own.

---

## Wave 3

### Task 11: The account question's logic

**Files:** create `src/import/moneylover/accounts.ts`, `src/import/moneylover/__tests__/accounts.spec.ts`.

**Model:** Opus. **Depends on:** Tasks 1, 6.

Design §3.1; MLOVER-02.1–02.7.

```ts
/** Each MoneyLover file's parts (`partsOf`: one per MoneyLover account and currency), each answered: Pavel's staged answer ('asked'), else the live part rule ('rule'), else the pre-pick ('suggested'); `ranked` by currency, name and lines recorded; `recorded_on` and `conflict` as for a bank part. */
export function moneyLoverParts(s: ReviewSnapshot): Map<UUID, PartView[]>
/** The rule an answer keeps: source 'moneylover-csv', pattern part = the part key, outcome { account_id, mode } or { ignore }; `replaces` the live rules of the same part with another account or ignore. */
export function moneyLoverPartRule(part: PartKey, answer: { account_id: ShortId; mode: MoneyLoverMode } | { ignore: true }, live: readonly ImportRule[]): ImportRuleInput
/** Why an account answer cannot hold (MLOVER-02.4), in `recordedRefusal`'s words (`oneStatement.ts`); null when it can. */
export function moneyLoverAnswerRefusal(fileName: string, part: PartView, answer: PartAnswer, nameOf: (a: ShortId) => string): string | null
```

"Lines recorded" for a part: the app accounts that recorded MoneyLover lines of the same key and content (account aside) are recorded under. That is how a renamed account is recognised (MLOVER-02.5). An account in another currency, archived or deleted is never ranked.

**Decision table:**

| Story | Part | Evidence | Live rules | Outcome |
|---|---|---|---|---|
| MLOVER-02.2 | "Main card" EUR | an app account "Main card" EUR with statement lines | none | `{ Main card, augment }`, `suggested` |
| MLOVER-02.2 | "Wallet" EUR | app account "Wallet", cash | none | `{ Wallet, add }`, `suggested` |
| MLOVER-02.2 | "Travel card" USD | app account "Travel card", not cash, no statement lines | none | `{ ignore }`, `suggested`; Travel card first in `ranked` |
| MLOVER-02.2 | "Old card" | nothing | none | `{ ignore }`, `suggested`; `ranked` empty |
| MLOVER-02.5 | "Wallet 2" (renamed) | its rows recorded under Wallet as "Wallet" | none | `{ Wallet, add }`, `suggested` |
| MLOVER-02.1 | "Wallet" | — | `{ Wallet, add }` | that, `rule` |
| MLOVER-02.3 | "Old card" | — | `{ ignore }` | ignore, `rule` |
| MLOVER-02.1 | "Wallet" | staged answer `{ Kids wallet, add }` | `{ Wallet, add }` | the staged one, `asked` |
| MLOVER-02.7 | "Wallet" | — | `{ Wallet, add }` and `{ Kids wallet, add }` (two devices) | `answer` null, `conflict` names both |
| MLOVER-02.4 | "Wallet" | lines recorded under Wallet | answer `{ Kids wallet }` | `moneyLoverAnswerRefusal` gives `recordedRefusal`'s words |
| MLOVER-02.4 | as above | — | answer `{ ignore }` | null (ignoring adds nothing) |
| MLOVER-02.7 | — | — | `{ Wallet, add }` → answer `{ Wallet, augment }` | the same `ruleId`, no `replaces` |
| MLOVER-02.7 | — | — | `{ ignore }` → answer `{ Wallet, add }` | a new rule that `replaces` the ignore rule |
| MLOVER-02.7 | — | — | `{ Wallet, add }` → answer `{ Kids wallet, add }` | a new rule that `replaces` Wallet's |
| MLOVER-02.2 | "Main card" EUR | app accounts "Main card" in EUR and in USD | none | only the EUR one is ranked |

### Task 12: Add and transfers

**Files:** create `src/import/moneylover/transfers.ts`, `src/import/moneylover/__tests__/transfers.spec.ts`; modify `src/transactions/autoNote.ts` (`FIELD_LABELS` gains `category: 'Category'`) and create `src/transactions/__tests__/autoNoteMoneyLover.spec.ts`.

**Model:** Opus. **Depends on:** Tasks 1, 8.

Design §7 (Add, T1–T7), §4, R-transfer-names; MLOVER-07.3, 07.4, 07.6, 04.3. "A transfer category" below means one its file learned (`ml.transfer_category`).

```ts
/** What Add creates (§7): noon of its date in `zone`, source 'date', the mapped category (null on a transfer only), the note (`mlNote`) as `description__user`, no merchant, no journey, `description__auto` { source: 'MoneyLover', category }. */
export function addInput(line: ParsedLine, account: ShortId, category: ShortId | null, zone: string): TransactionCreateInput
export interface TransferSide { ref: string; line: ParsedLine; account: ShortId | null; mode: MoneyLoverMode | 'ignore'; match: MlMatch; outcome: 'matched' | 'waits' | 'unmatched' }
export type MlTransfer =
  | { kind: 'new_transfer'; refs: [string, string]; input: TransactionCreateInput } // T1, T2
  | { kind: 'waits_with_partner'; partner: string } // T4, T1a
  | { kind: 'route_offers'; transaction_ids: UUID[] } // T1a: the bank's same-route transfers within 3 days, no default
  | { kind: 'other_side'; transaction_id: UUID } // T5
  | { kind: 'lone'; input: TransactionCreateInput } // T6
  | { kind: 'alone' } // a fee row (T7): as any row
/** Partners: the other side of the same day, the opposite amount, one currency, on another MoneyLover account (T2: two currencies, each note naming the other's account). Several candidates: none. */
export function transferOutcomes(sides: readonly TransferSide[], rows: readonly Transaction[], zoneOf: (line: ParsedLine) => string): Map<string, MlTransfer>
```

**Decision table:**

| Story | Side | Partner | Outcome |
|---|---|---|---|
| MLOVER-07.3 | a Wallet row, unmatched, add, mapped | — | `addInput`: noon of its date in the zone, source `date`, the category, the note, `description__auto` { source, category } |
| MLOVER-07.4 (T1) | send on Wallet (add) | receive on Kids wallet (add), same day, opposite amount | one new transfer, its id from both lines (`importTransactionId`) |
| MLOVER-07.4 (T2) | send 10.00 EUR on Wallet | receive 11.00 USD on Travel (add), each note naming the other | one transfer with both amounts |
| MLOVER-07.4 (T2) | as above, the notes name no account | — | each side alone (T5 or T6) |
| MLOVER-07.4 (T2) | a one-sided send row in EUR | a receive in USD | no T2 transfer (a one-sided row names no account) |
| MLOVER-07.6 (T1a) | send on Main card (augment, waits M15) | receive on Wallet | both wait; the bank's same-route transfers within 3 days offered, no default; "Add as a new row" offers one new transfer |
| MLOVER-04.3 (T3) | receive on Wallet (add) | send on Main card matched to the ATM transfer whose other leg is on Wallet | matches that Wallet leg |
| MLOVER-07.4 (T4) | receive on Wallet | send on Main card still waits (M14 or asked) | waits with it, never added alone |
| MLOVER-07.4 (T5) | receive on Wallet | send matched to a one-leg expense | proposed as that row's other side |
| MLOVER-07.4 (T6) | send on Wallet | receive on Old card (ignored) | an expense on Wallet in the transfer category's mapped category; unmapped: it waits on the category |
| MLOVER-07.4 (T6) | the one-sided "Pocket top-up" in Money out | none | T6: an expense in Money out's mapped category |
| MLOVER-07.4 (T7) | a fee row beside a send row on Add | — | alone: a row of its own |
| MLOVER-01.4 | a row with an Event | — | the event is in neither the input nor `description__auto` |

### Task 13: Re-import

**Files:** create `src/import/moneylover/reimport.ts`, `src/import/moneylover/__tests__/reimport.spec.ts`.

**Model:** Opus. **Depends on:** Tasks 1, 6, 7.

Design §8 (R1–R18), O5; MLOVER-03.3–03.8, 06.3, 06.4.

```ts
export type MlSeen =
  | { kind: 'unchanged' } // R1
  | { kind: 'row_deleted' } // R9
  | { kind: 'ignored_before' } // R10
  | { kind: 'note'; holds: boolean; wrote: boolean } // R2, R3, R4
  | { kind: 'category'; holds: boolean; wrote: boolean } // R5, R6, R7
  | { kind: 'note_and_category'; note: { holds: boolean; wrote: boolean }; category: { holds: boolean; wrote: boolean } }
/** A staged row paired with its recorded line (`MlKeyed.recorded`), against its row now. */
export function seenOutcome(line: ParsedLine, recorded: ImportLine, row: Transaction | null, resolve: (id: ShortId) => ShortId | null, feePart: CategoryPart | null): MlSeen
/** R8: before matching, a new line and a missing line of the same app account and the same MoneyLover account, note, category and event, with the same date or the same amount. Several such pairs on one line: none (they wait). */
export function editedPairs(fresh: readonly { ref: string; line: ParsedLine; account: ShortId }[], missing: readonly ImportLine[]): Map<string, ImportLine>
/** Which recorded lines count as missing (R16, R17): of the export's MoneyLover accounts, dated within its first and last date, the export not older than the newest recorded line of those accounts. */
export function missingWindow(files: readonly StagedFile[], lines: readonly StagedLine[], recorded: readonly ImportLine[]): (line: ImportLine) => boolean
export type MlMissing = { kind: 'stays' } | { kind: 'ask' } | { kind: 'kept' } // R13, R14, R14 kept
export function missingOutcome(line: ImportLine, row: Transaction | null, statementLines: readonly ImportLine[]): MlMissing
```

"Kept" is the line's decision log holding a record whose `proposed.reason` is `ml_missing` and whose `chosen.outcome` is `record`, not undone. R8a is not a pair here: the moved row finds its row through matching, the leg held only by its missing line being a candidate (§5, S2; Task 16's MLOVER-03.7 row).

**Decision table:**

| Story | File now vs `raw` | `written` vs the row now | Outcome |
|---|---|---|---|
| MLOVER-03.3 (R1) | unchanged | anything (Pavel edited the note since) | `unchanged`: nothing written |
| MLOVER-06.3 (R2) | note changed | the row holds the written note | `note`, holds, wrote |
| MLOVER-06.3 (R3) | note changed | Pavel edited the note | `note`, not holds |
| MLOVER-06.3 (R4) | note changed | the line wrote no note | `note`, not wrote |
| MLOVER-06.3 (R5) | category changed | the parts held | `category`, holds, wrote |
| MLOVER-06.3 (R6) | category changed | the parts edited | `category`, not holds |
| MLOVER-06.3 (R7) | category changed | the line wrote no category (W5) | `category`, not wrote |
| MLOVER-03.5 (R8) | an Add row's amount changed (12.40 → 14.20) | — | `editedPairs` pairs it with its old line |
| MLOVER-03.5 (R8) | two new lines fit one missing line | — | no pair |
| MLOVER-03.7 (R8a) | the row moved to an account mapped to another app account | — | no pair (another app account) |
| MLOVER-03.3 (R9) | unchanged | the row deleted by Pavel | `row_deleted` |
| MLOVER-03.3 (R10) | recorded `skipped` | — | `ignored_before` |
| MLOVER-03.4 (R13) | missing, the line augmented | — | `stays` |
| MLOVER-03.4 (R14) | missing, the line made its row, no statement line holds it | — | `ask` |
| MLOVER-03.4 (R14) | as above, its log keeps "Keep it" | — | `kept` |
| MLOVER-03.6 (R14, O5) | missing, its Add row now held by a statement line | — | `stays` |
| MLOVER-03.4 (R16) | export-older: its last date before the newest recorded line of its accounts | — | `missingWindow` judges nothing missing |
| MLOVER-03.4 (R17) | export-partial (Wallet only) | — | only Wallet's lines within its dates can be missing |
| MLOVER-03.4 (R18) | two lines of one row from two devices' exports | — | the one this export lacks is missing: `stays` or `ask` as it is |
| MLOVER-06.5 | category changed | the written category was merged since | holds |

### Task 14: The slice's reads, the newer export, and the local check

**Files:** create `src/import/moneylover/snapshot.ts`, `src/import/moneylover/supersede.ts`, `src/import/moneylover/__tests__/snapshot.spec.ts`, `src/import/moneylover/__tests__/supersede.spec.ts`, `src/import/moneylover/__tests__/moneylover.samples.spec.ts` (run by `npm run test:samples`; `vitest.samples.config.ts` already takes `src/**/*.samples.spec.ts`).

**Model:** Sonnet. **Depends on:** Tasks 1, 3, 5, 6.

```ts
export interface MoneyLoverReads { importLines: ImportLinesRepository; transactions: TransactionsRepository }
/** Everything of `MoneyLoverSnapshot` but `stagedStatement`, which the store adds from the bank review. Each read on its own, outside any transaction. */
export function readMoneyLoverSnapshot(
  reads: MoneyLoverReads,
  input: { files: readonly StagedFile[]; lines: readonly StagedLine[]; missingChoices: ReadonlyMap<string, LineChoice>; accounts: readonly Account[]; homeZone: string },
): Promise<Omit<MoneyLoverSnapshot, 'stagedStatement'>>
export interface Supersede {
  remove: string[] // refs of older exports' lines of the accounts the newer one holds
  carry: { ref: string; choice: LineChoice }[] // each choice moved to the newer export's same line
  dropFiles: UUID[] // older exports left with no line that no Import read
}
/** MLOVER-01.3: a newer export staged beside older ones. */
export function supersede(older: readonly { file: StagedFile; lines: readonly StagedLine[] }[], newer: { file: StagedFile; lines: readonly StagedLine[] }): Supersede
```

`readMoneyLoverSnapshot` uses `ofSource`, `newestStatementLines` (days in `homeZone`), `listForImport` from the first day − 3, `findById` for the rows recorded lines name outside that range, and `forTransactions` filtered to `STATEMENT_SOURCES`.

`supersede` pairs lines by MoneyLover account, currency, date and amount, then by `pairByContent` (Task 6). It needs no app account, so a line of an ignored account carries its choice too. "Older" means an earlier `added_at`.

**Decision table (`supersede`):**

| Story | Staged | The newer export | Outcome |
|---|---|---|---|
| MLOVER-01.3 | export-1 with accounts Main card, Wallet | export-2, same accounts | export-1's lines removed; each choice on the same row of export-2 |
| MLOVER-01.3 | export-1 | export-partial (Wallet only) | only Wallet's lines of export-1 removed; Main card's stay |
| MLOVER-01.3 | export-1, never imported, all lines removed | export-2 | export-1 in `dropFiles` |
| MLOVER-01.3 | export-1, imported earlier (marker set), lines removed | export-2 | export-1 stays on the device |
| MLOVER-01.3 | his and his wife's exports, no account in common | — | nothing removed |
| MLOVER-01.3 | a choice on a row edited in export-2 (note changed) | — | carried by order, as `pairByContent` pairs it |
| MLOVER-01.3 | a choice on a row deleted in export-2 | — | dropped with its line |

Tests for `readMoneyLoverSnapshot` (in-memory database, `newMigratedDb`):
- `MLOVER-07.1 statementDays holds each account's newest statement day in the home zone`, with the zone from `otherZone`;
- `MLOVER-04.4 recorded lines name rows outside the window, and those rows are read`;
- `MLOVER-03.6 statementLines leaves MoneyLover lines out`.

The samples spec is modelled on `src/import/__tests__/revolut.samples.spec.ts`: skipped when `report-samples/` (or `MT_SAMPLES_DIR`) is absent. Run it from the worktree with `MT_SAMPLES_DIR` pointing at the main checkout's folder; from its merge on, every gate runs it, since the main checkout holds the folder. Files are found by format, never by name: every `.csv` there that `moneyloverCsv.recognises`. Assertions are booleans and counts compared with 0. No count from the files is written into the spec, and nothing prints, logs or quotes a value.
- `MLOVER-01.2` every MoneyLover export reads with no unread row (its note is null);
- `MLOVER-01.1` no MoneyLover export is recognised by a Revolut reader, and no Revolut file by `moneyloverCsv`;
- `MLOVER-04.3` per export, four booleans of R-transfer-names: the "Send to" rows share one category; the "Received from" rows share one; the two differ; some rows are adjustments;
- `MLOVER-03.1` two reads of one export give the same keys and `line_at`s;
- `MLOVER-03.3` self re-import: the export's lines recorded under one invented account per MoneyLover account, then the export keyed again against them: the rows not paired number 0, and the lines unpaired number 0;
- `MLOVER-03.2` with two exports present, the older one's lines recorded and the newer keyed: no newer row whose content equals an older row of its key goes unpaired.

### Task 15: What each outcome writes

**Files:** create `src/import/moneylover/outcomes.ts`, `src/import/moneylover/__tests__/outcomes.spec.ts`.

**Model:** Opus. **Depends on:** Tasks 1, 7.

The writes the outcomes of Task 1 carry, worked out once: each row's `patch` (`{}` writes nothing) and each line's `written`, through `noteWrite`, `joinedNote` and `splitOutcome` (Task 7) and `loneLegPatch` (`reviewPatch.ts`), with B2's group rewrite. Task 16 calls these and puts the result on the line's `ml.outcome`; Task 17 wraps it.

```ts
export interface WriteLine { ref: string; line: ParsedLine; category: ShortId | null | undefined; recorded: ImportLine | null }
export interface WriteContext { resolve: (id: ShortId) => ShortId | null; feeCategory: ShortId | null; feePart: CategoryPart | null }
/** A one-to-one augment (W1–W5) or a split (S1–S6) onto one leg; or why it waits. */
export function augmentWrite(row: Transaction, leg: ShortId, lines: readonly WriteLine[], choice: MoneyLoverChoice, ctx: WriteContext):
  | { patch: TransactionUpdateInput; written: Record<string, WrittenFields> }
  | { waits: Exclude<SplitOutcome['kind'], 'parts' | 'single'> }
/** M10 confirmed (S7): the note on each row, the head line's `written` with `covers`. */
export function coverWrite(rows: readonly { row: Transaction; leg: ShortId }[], line: WriteLine, choice: MoneyLoverChoice): { rows: { transaction_id: UUID; leg: ShortId; patch: TransactionUpdateInput }[]; written: WrittenFields }
/** What a create's lines record (`written`): the amounts, the moment, the note and the parts the input holds, each line its own `leg`. */
export function createWritten(input: TransactionCreateInput, lines: readonly { ref: string; leg: ShortId }[]): Record<string, WrittenFields>
/** T5: `loneLegPatch`, and the line's `written`. */
export function otherSideWrite(row: Transaction, line: ParsedLine, account: ShortId): { patch: TransactionUpdateInput; written: WrittenFields }
/** R2, R5 (the group's baselines rewritten, B2), and R8 taken on the line's own Add row (amount, time, parts in proportion). */
export function updateWrite(row: Transaction, lines: readonly WriteLine[], group: readonly ImportLine[], ctx: WriteContext, r8?: { line: ParsedLine }): { patch: TransactionUpdateInput; written: Record<string, WrittenFields>; group: { line_id: UUID; written: WrittenFields }[] }
```


**As built (docs pass, 2026-12-20; the signatures above are the plan's, the built ones are in `src/import/moneylover/outcomes.ts`):** `WriteWaits` is exported (`Exclude<SplitOutcome['kind'], 'parts' | 'single'>`); `coverWrite` takes `ctx` and rows with an optional `feePart`, returns `{ waits: 'waits_category' }` while MoneyLover's category has no answer, writes the note on every covered row and MoneyLover's category on each row that can take it (MLOVER-06.6), and reads no `choice.category`; `updateWrite`'s `group` is the row's recorded lines in file order, missing ones last, and for R8 it includes the other legs' lines; `SplitOutcome`'s `single.category_id` is `ShortId | null` (Task 7's block above).

**Decision table:**

| Story | Outcome | `patch` | `written` |
|---|---|---|---|
| MLOVER-06.1 | augment, W1 | `description__user` | `{ leg, description__user }` |
| MLOVER-06.1 | augment, W2 | `{}` | `{ leg }` |
| MLOVER-06.1 | augment, W3, no choice | `{}` | `{ leg }` |
| MLOVER-06.1 | augment, "Keep both" | "his; MoneyLover's" | `{ leg, description__user, description_kept }` |
| MLOVER-06.6 | augment, "Use MoneyLover's category" | `categories`: the mapped category over the row's totals | `{ leg, categories }` |
| MLOVER-05.1 | augment of a split's 2 refs | the parts and the joined note | each line: the whole note and the whole parts |
| MLOVER-05.1 (S6) | augment of a split with an unmapped member | — | `waits` `waits_category` |
| MLOVER-05.4 | cover of 2 rows | the note on each row | the head's, its `covers` holding the other row's leg and written |
| MLOVER-07.3 | create | — (`input`) | `{ leg, amount__from, amount__to, transaction_at, description__user, categories }` |
| MLOVER-07.4 | create of T1's 2 refs | — (one transfer) | each line its own `leg` |
| MLOVER-07.4 | other_side (T5) | `loneLegPatch` | `{ leg }` |
| MLOVER-06.4 | update (R2) of a split's line | the new note | the staged line's; each other line of the group in `group`, the same note and parts |
| MLOVER-03.5 | update taken on an Add row (R8) | amount, time and the parts in proportion | the new line's, as on a create |
| MLOVER-06.2 | every augment, cover and update but R8's | no amount, time, account, merchant, place, journey or tags | — |

---

## Wave 4

### Task 16: The MoneyLover review

**Files:** create `src/import/moneylover/review.ts`, `src/import/moneylover/words.ts`, `src/import/moneylover/__tests__/review.spec.ts`, `src/import/moneylover/__tests__/reviewWords.spec.ts`.

**Model:** Opus. **Depends on:** Tasks 6, 7, 8, 9, 11, 12, 13, 15.

```ts
/** Empty when `s.moneylover` is absent. Pure: the store calls it after the bank review. */
export function buildMoneyLoverReview(s: ReviewSnapshot): MoneyLoverReview
/** The bank review with the MoneyLover lines after its own: counts summed (a folded line counts in no group), prompts and new_tags joined, `before` the bank's. */
export function joinReviews(bank: Review, ml: MoneyLoverReview): Review
/** Why the line `ref`'s stored row decision did not stand in `ml` (the leg taken, another account, gone); null when it did. */
export function moneyLoverRowRefusal(ref: string, ml: MoneyLoverReview): string | null
```

The order is design §5's:
1. the parts' answers (Task 11; an ignored or asked account folds its lines);
2. keys and occurrences (Task 6);
3. a line whose account has a staged statement line within `proposeDays` of its day folds (`waitsForStagedStatement`, §4);
4. seen lines (Task 13) and R8 pairs (`editedPairs`) before matching;
5. one-to-one matching (Task 8) except M6a;
6. groups among the lines and legs left (Task 9, M6a);
7. transfers (Task 12);
8. the unmatched lines by mode (`unmatchedOutcome`);
9. missing lines (Task 13), each a review line of ref `${fileId}:missing-${lineId}` under the newest export that holds its account, its choices read from `missingChoices`.

Pavel's choices apply as `LineChoice.decision` (`add`, `pick`, `ignore`, `separate` for "Add as a new row", `new_transfer`), `LineChoice.ml`, and a kept edit made for a create line. A `pick` on a MoneyLover line is an augment of that row, never the bank's "corrects its amount and time" (MLOVER-06.2). A confirmed split is its member lines each deciding `add` onto the same row; the group shows as one review line on its first line in file order, `refs` all of them.

Each line gets:
- `ml.compare` for every row it sits beside: a match, each covered row, a conflict, each proposal and each candidate, with both apps' category and note, also when they agree (MLOVER-06.7);
- `ml.offers`, `ml.waits_on`, `missing` (`ml_category` while a category it writes is not mapped), `ml.outcome` (from Task 15's writers), `ml.proposed` and `ml.by`;
- the bank fields the page reads (`group`, `ticked`, `why`, `default_text`, `choices`, `preselected`, `candidates`, `proposal`, `preview`), with `proposal` null while it waits;
- `account_id`, `key` and `recorded`.

An Add row's zone comes from `zoneFor` over a `ZoneContext` of `rows` `s.moneylover.rows`, `journeys` `s.journeys`, `statementZone` the MoneyLover file's staged `zone` (the home zone), `zoneAt` `s.zoneAt` and `tolerances` `DEFAULT_TOLERANCES`.

Also built here:
- `prompts`: one `ml_category` per MoneyLover category a line would write (a split member, a create, T6) and no rule maps;
- `suggestions`: the app category most strict one-to-one matches of single-part rows hold, when at least `suggestAgree` agree;
- `transferCategories`: the categories of the staged lines with `ml.transfer_category`;
- `parts` from Task 11, with `add_count` the creates ticked on each Add part.

The words are in `words.ts`.

**Decision table** (each row a test over a hand-built `mlSnapshot`; "folded" means `group` `waits`, unticked, no proposal, counted in no group):

| Story | Case | group | ticked | outcome / offers |
|---|---|---|---|---|
| MLOVER-04.1 | M1, W1 | adds | yes | augment; compare shows both apps |
| MLOVER-06.1 | M1, W3 | adds | yes | augment; offers "Use MoneyLover's", "Keep both" |
| MLOVER-06.6 | M1, another category | adds | yes | augment; offer "Use MoneyLover's category" |
| MLOVER-06.7 | M1, the same category and note | adds | yes | compare still shows both apps |
| MLOVER-04.2 | M3, M3a, M5, M6 | waits | no | preselected `add` of the proposed row; candidates; compare for the proposed row |
| MLOVER-04.2 | M4 | waits | no | no preselected; compare for each candidate |
| MLOVER-04.5 | M5a, either mode | waits | no | choices Pick and "Add as a new row", no default |
| MLOVER-06.2 | a pick of a row | adds | yes | augment of that row: note and category only |
| MLOVER-05.1 | M7 | waits | no | "These rows are one charge"; offer to confirm; compare per member |
| MLOVER-05.1 | M7 confirmed, all categories mapped | adds | yes | augment of the group's refs |
| MLOVER-05.1 (S6) | M7 confirmed, a member unmapped | waits | no | `missing` `ml_category`, `waits_on` its prompt |
| MLOVER-05.3 | S5 | waits | no | offers Keep mine (default), Use MoneyLover's split |
| MLOVER-05.4 | M10 preselected | waits | no | preselected cover; compare per covered row |
| MLOVER-05.4 | M10 confirmed | adds | yes | cover |
| MLOVER-05.1 | M11 | waits | no | each group offered, none preselected |
| MLOVER-07.1 | M14 | folded `waits_for_statement` | no | nothing |
| MLOVER-07.1 | §4: a staged statement line of its account 2 days from its day | folded `waits_for_statement` | no | nothing |
| MLOVER-07.2 | M15 | waits | no | choices "Add as a new row", Pick, Ignore; no default |
| MLOVER-07.3 | M16 | new | yes | create; its moment noon of the date in `zoneFor`'s zone |
| MLOVER-04.6 | M16 with a candidate within 3 days | waits | no | create offered, unticked |
| MLOVER-02.3 | M17 | folded `account_ignored` | no | nothing |
| MLOVER-02.7 | an asked account | folded `account_asked` | no | nothing |
| MLOVER-08.1 | M13 | new | yes | skip; why "MoneyLover's balance adjustment: ignored" |
| MLOVER-07.4 | T1 | new | yes | create of both refs, one line |
| MLOVER-07.4 | T5 | waits | no | preselected `other_side` |
| MLOVER-03.3 | R1, R9, R10 | seen | no | nothing |
| MLOVER-06.3 | R2 or R5 | adds | yes | update; why "Updates the note MoneyLover gave" |
| MLOVER-06.3 | R6 | waits | no | Keep mine default; compare both splits |
| MLOVER-03.5 | R8 on an Add row | waits | no | offer "Changed in MoneyLover: 12.40 → 14.20", no default |
| MLOVER-03.5 | R8 whose old line augmented | adds | yes | matched afresh: augment of its old leg, `replaces` the old line |
| MLOVER-03.6 | R8 on a row a statement line holds | adds | yes | augment of that row, `replaces` the old line; no amount update offered |
| MLOVER-03.7 | R8a: the moved row's leg is held only by its missing old line under another app account | waits (M6) or adds | — | augment of that leg, `replaces` the missing line |
| MLOVER-03.8 | R8b | seen | no | skip with `forgets` the old line |
| MLOVER-03.2 | R12 | waits | no | the survivor and the missing line both shown; no default |
| MLOVER-03.4 | R14 | waits | no | "No longer in MoneyLover": delete or keep, no default |
| MLOVER-09.1 | three one-to-one matches agree on Groceries for "Food" | — | — | `suggestions` "Food" → Groceries |
| MLOVER-09.1 | two agree | — | — | no suggestion |
| MLOVER-09.1 | staged lines in the learned Money out and Money in | — | — | `transferCategories` holds both |
| MLOVER-02.6 | three creates ticked on Wallet | — | — | Wallet's part `add_count` 3 |
| MLOVER-06.2 | any augment | — | — | the outcome's patch names no amount, time, account, merchant, place, journey or tags |

Two more tests:
- `MLOVER-06.7 joinReviews keeps every bank line as it was, and counts no folded line`;
- `MLOVER-04.4 moneyLoverRowRefusal names the line holding a picked leg`.

### Task 17: Its commit units

**Files:** create `src/import/moneylover/commitPlan.ts`, `src/import/moneylover/__tests__/commitPlan.spec.ts`.

**Model:** Opus. **Depends on:** Tasks 1, 3, 15 (its end-to-end tests use Task 15's real writes; it runs beside Task 16, its table's review lines built by hand).

```ts
/** The units of the MoneyLover review lines among `refs` (`mode` 'ignore': Ignore selected records them skipped), the `left` entry of every MoneyLover ref it commits or takes out, and with `scope` 'review' the lines that leave unrecorded. Throws `RowTakenTwiceError` when Pavel's own choices give one leg to two lines. */
export function planMoneyLoverCommit(review: Review, refs: readonly string[], mode: 'import' | 'ignore', s: ReviewSnapshot, stamp: string, scope: CommitScope): MoneyLoverCommit
```

It works out no write of its own: each outcome's `patch` becomes an `update` (none for `{}`), a create's `input` a `create` on its `id`, and each line is recorded with the `written` the outcome gives it. The line's id, key, occurrence and `line_at` come from `ReviewLine.key`. Each recorded line gets a decision record (`decisionLog.ts`): `proposed` from `ml.proposed`, chosen by `ml.by`. `left` gives every ref `[]`. `leaving` holds seen lines that are not ticked; folded and waiting lines never leave.

**Decision table:**

| Story | Outcome | Writes | Records |
|---|---|---|---|
| MLOVER-06.1 | augment, `patch` `{}` | none | each ref `joined` on the row, with its `written` |
| MLOVER-06.1 | augment with a patch | one `update` | each ref `joined`, with its `written` |
| MLOVER-05.1 | augment of a split's refs | one `update` | every member `joined` in the same unit |
| MLOVER-05.4 | cover | one `update` per row with a patch | one line `joined` on the head (the foreign key's row), `written.covers` as given |
| MLOVER-07.3 | create | `create` on `id` | each ref `imported` on `id` |
| MLOVER-07.4 | other_side | one `update` | `joined` |
| MLOVER-06.4 | update with `group` | one `update` | the staged lines recorded with their new `raw` and `written`; each `group` line re-recorded with its new `written` and no new decision record |
| MLOVER-03.5 | update or augment with `replaces` | as above | the old line `replaced`, `replaced_by` the new line, in the same unit |
| MLOVER-03.8 | skip with `forgets` | none | the new line `skipped`; `forgets` the old one (Task 3) |
| MLOVER-08.1 | skip | none | `skipped`, transaction null |
| MLOVER-03.4 | missing, delete | `delete` of the row | the line re-recorded with a record chosen `delete` |
| MLOVER-03.4 | missing, keep | none | the line re-recorded with a record proposed `wait`, reason `ml_missing`, chosen `record` by `pavel` |
| MLOVER-07.1 | a folded or waiting line among `refs` | nothing | nothing; not in `leaving` |
| MLOVER-02.3 | `mode` 'ignore' over an augment | none | `skipped` |
| MLOVER-04.4 | two lines Pavel picked onto one leg | — | `RowTakenTwiceError` naming both |
| MLOVER-03.3 | a seen line, unticked, with scope `review` | — | in `leaving` with a `left` entry |

Two end-to-end tests over `newWorld()` of `src/import/__tests__/commitWorld.ts`, through Task 15's writers, `writeCommit` and `undoImport`:
- `MLOVER-10.1 Undo puts back notes and parts, deletes the rows it added, brings back a row it deleted and a tombstoned line, and puts back rewritten baselines`;
- `MLOVER-06.4 a later Import over a rewritten group reads no edit`.

---

## Wave 5

### Task 18: The property test

**Files:** create `src/import/moneylover/__tests__/moneylover.property.spec.ts`, `src/import/moneylover/__tests__/propertyWorld.ts`.

**Model:** Sonnet. **Depends on:** Tasks 14, 16, 17.

`propertyWorld.ts` is engine-level: an in-memory database (`newMigratedDb`, the `src/sync/__tests__/helpers.ts` seeds), the staging repository, then `readMoneyLoverSnapshot` → `buildMoneyLoverReview` → `planMoneyLoverCommit` → `writeCommit` → `undoImport`. It does not re-implement the store: `stagedStatement` is empty and no bank line is staged. Reuse one database per run where it can be reset.

The worlds come from `seededRandom`: 2–4 accounts (one cash), 5–20 bank rows on 3 days, 5–25 MoneyLover rows, a small domain of amounts so twins, splits and covers occur. Each world runs a random sequence of 4–10 actions:
- answer an account Augment, Add or Ignore;
- confirm a split or a covers group;
- take an offer ("Use MoneyLover's", "Keep both", "Use MoneyLover's category");
- pick, ignore, Import selected (a subset of the refs), Import all as is, Undo;
- stage the same export again, renumbered and shuffled;
- stage an edited export (a note, a category or an amount changed, a row deleted, a row added);
- a second tab's write, made straight through the repositories: Pavel types a note on a row, or a bank line adds to a row.

The invariants are checked after every step:
1. Staging the same export again right after an Import, renumbered and shuffled, plans no unit with a write (MLOVER-03.3).
2. Each leg is held by at most one claim group: one line, one confirmed split's lines, or one covers line, by `written.leg` and `covers` (MLOVER-04.4).
3. A note Pavel typed is never overwritten: it still stands, or stands first in a "Keep both" text, or "Use MoneyLover's" was chosen on that line (MLOVER-06.1).
4. Each side's parts add up exactly to that side's total on every row (MLOVER-05.2).
5. After Undo, every row and import line equals its state before that Import, stamps aside (MLOVER-10.1).

Run a fixed list of seeds whose number the implementer measures (about 40–60), assert `expect(cases.count).toBe(N)` for the distinct sequences (keyed by the world's seed and the actions' kinds and targets), and give the test an explicit timeout, as `src/sync/__tests__/restoresProperty.spec.ts` does. Report the run time. Titles start with the invariant's story ID. Every later task that touches `src/import/moneylover/` or the store runs this spec.

### Task 19: The store: reads, build, commit

**Files:** modify `src/stores/importReview.ts`; create `src/stores/__tests__/importReviewMoneyLover.spec.ts`.

**Model:** Opus. **Depends on:** Tasks 4 (its contract list), 10, 14, 16, 17.

Pinned reads (Tasks 21–25 use them):
- `files` holds the MoneyLover files too, each with `parts: []` and a new `StagedFileView.ml_accounts?: number`;
- `moneyloverParts: ComputedRef<readonly PartView[]>`, every MoneyLover file's parts;
- `mlCategorySuggestions: ComputedRef<ReadonlyMap<string, ShortId>>`;
- `mlTransferCategories: ComputedRef<ReadonlySet<string>>`;
- `review.lines` holds the MoneyLover lines with `ml`;
- `prompts` holds the `ml_category` prompts.

**Decision table** (routing):

| Story | Path | Bank lines | MoneyLover lines |
|---|---|---|---|
| MLOVER-06.2 | `readStaging` | `files`, `lines` as today | partitioned out by `isMoneyLoverFile` into the slice; `ml_missing` read |
| MLOVER-06.2 | `readSnapshot` | as today (Task 10's filters) | `readMoneyLoverSnapshot`, then `stagedStatement` from the bank review's lines not recorded and not dropped (`${account_id}|${day}`, home zone); the fold window is the review's (`waitsForStagedStatement`) |
| MLOVER-06.7 | `rebuild` | `reviewWithHolds(s)` | `buildMoneyLoverReview(s)`; held review `joinReviews(bank, ml)`; the bank `holds` kept for the bank's `rowRefusal` |
| MLOVER-06.2 | `holdReview`, `stagedByRef`, `withChoices` | `s.lines` | also `s.moneylover.lines` and `missingChoices` |
| MLOVER-06.2 | `commit` | `planCommit(bankReview, bankRefs, …)`, `leavingRefs`, `leftAs` | `planMoneyLoverCommit` for the MoneyLover refs; units, `left` and `leaving` joined; one `writeCommit` |
| MLOVER-03.4 | after a commit | — | the committed missing refs' entries leave `ml_missing` (a staging write of its own; a stale entry names a line no longer shown and is harmless) |
| MLOVER-06.2 | `fileViews` | as today | MoneyLover file views from the slice (`parts: []`, `ml_accounts`) |
| MLOVER-10.1 | Undo, last failure, line marks | generic | generic (a test: Undo of a MoneyLover Import) |
| MLOVER-01.3 | Discard | as today | `ImportStagingRepository.clear()` already deletes every staged value but the Undo record, `ml_missing` with them (a test, no code) |
| MLOVER-06.2 | `combine`, `uncombine`, `bulkEdit` | as today | refused for a MoneyLover ref, writing nothing (an Error in plain words) |

**Tests:**
- `MLOVER-06.2 the bank review over a review with a MoneyLover file equals the bank review without it`;
- `MLOVER-07.1 a MoneyLover line within three days of a staged statement line of its account waits folded, and after the statement's Import it matches the row it made` (O2);
- `MLOVER-10.1 Import, then Undo, of a MoneyLover export over the fixture world`;
- `MLOVER-06.2 Import all as is takes the bank and the MoneyLover lines in one Import`;
- `MLOVER-06.2 two tabs: a choice made in the other tab on a MoneyLover line is not lost` (as `importReviewTwoTabs.spec.ts` does it);
- `MLOVER-07.5 MoneyLover first: a row Add made on a day, then the bank statement: its line adds to that date-only row and makes no second one` (O5);
- `MLOVER-03.6 after that, a re-import of the export offers no amount update or delete of the row` (O5, B3).

---

## Wave 6

### Task 20: The store: actions

**Files:** modify `src/stores/importReview.ts`, `src/db/repositories/ImportStagingRepository.ts` (`removeFileIn(tx, id)`, if `removeFile` cannot run inside a staging transaction); create `src/stores/__tests__/importReviewMoneyLoverActions.spec.ts`.

**Model:** Opus. **Depends on:** Tasks 4, 11, 14, 16, 19.

```ts
answerMoneyLoverPart(fileId: UUID, part: PartKey, answer: { account_id: ShortId; mode: MoneyLoverMode } | { ignore: true }): Promise<void> // throws MoneyLoverAnswerRefusedError
answerMoneyLoverCategory(name: string, categoryId: ShortId | null): Promise<void> // null: only for a learned transfer category, else throws
decideMoneyLover(offer: MoneyLoverOffer): Promise<void>
correctToMoneyLover(accountId: ShortId): Promise<void> // the correction `result.ml_corrections` names
export class MoneyLoverAnswerRefusedError extends Error {} // its message: `moneyLoverAnswerRefusal`'s words
```

**MoneyLover's balance (MLOVER-08.1).** After an Import that skipped adjustment rows on an Add account, `CommitResult.ml_corrections` names that account when:
- MoneyLover's balance, the sum of every row of every MoneyLover account answered Add onto that app account (adjustments included), differs from the app's balance at the end of the export's last day (`balanceBefore` the next day);
- the export's first date is not later than the earliest recorded MoneyLover line of those MoneyLover accounts.

Otherwise it names none. Its `at` is the end of the export's last day, and its `amount` MoneyLover's balance.

**Decision table:**

| Story | Action | Outcome |
|---|---|---|
| MLOVER-02.1 | `answerMoneyLoverPart` with an account and a mode | the file's staged answer and a staged rule (`moneyLoverPartRule`), one staging transaction; one rebuild |
| MLOVER-02.4 | an account other than the part's `recorded_on` | `MoneyLoverAnswerRefusedError` with `moneyLoverAnswerRefusal`'s words, nothing written |
| MLOVER-02.7 | a mode change | the staged rule keeps its id |
| MLOVER-02.7 | Ignore → an account | the staged rule `replaces` the ignore rule |
| MLOVER-09.1 | `answerMoneyLoverCategory(name, id)` | a staged `ml_category` rule; the lines waiting on it are freed |
| MLOVER-09.1 | `answerMoneyLoverCategory(name, null)` for a category in `mlTransferCategories` | a staged rule with outcome `{}` |
| MLOVER-09.1 | `answerMoneyLoverCategory(name, null)` otherwise | throws, nothing written |
| MLOVER-06.1 | `decideMoneyLover` on a line's offer | `LineChoice.ml` merged on each of `offer.refs`, ticked, through `updateChoices` |
| MLOVER-03.4 | `decideMoneyLover` or `setTicked` on a missing line's ref | written into `ml_missing`, not into staged lines |
| MLOVER-04.2 | `decide(ref, { kind: 'add', … })` on a MoneyLover line | stored when the review built with it takes it; else `DecisionRefusedError` with `moneyLoverRowRefusal`'s words; `RowTakenTwiceError` when another line holds the leg |
| MLOVER-07.2 | `decide(ref, { kind: 'separate' })` ("Add as a new row") and `ignore` | stored, rebuilt |
| MLOVER-04.4 | `pickableFor` of a MoneyLover ref | the live legs of the line's account and currency within `PICK_DAYS` from `s.moneylover.rows`, less the legs other MoneyLover lines hold; no `claimed` filter (a bank hold is no obstacle) |
| MLOVER-06.2 | `pickPreview` of a MoneyLover ref | the augment's patch: note and category only |
| MLOVER-01.3 | staging a MoneyLover export beside an older one | in the drop's staging transaction: `supersede`'s removals, carried choices and dropped files |
| MLOVER-01.3 | a newer export staged in another tab (§10) | this tab's next commit of an older line says "This line is no longer in the review.", writing nothing for it |
| MLOVER-07.3 | `draftInputOf(ref)` of a create line | its create input; `keep` stores a kept edit that the review uses; `saveNow` commits it alone (scope `lines`) |
| MLOVER-08.1 | an Import that skipped adjustments on Wallet (Add), balances differing | `ml_corrections` names Wallet with MoneyLover's balance; `correctToMoneyLover` makes the correction through `useTransactionsStore().createCorrection` |
| MLOVER-08.1 | two MoneyLover accounts answered Add onto Wallet | the sum over both |
| MLOVER-08.1 | an export whose first date is later than the earliest recorded line of those accounts (R17) | none |
| MLOVER-08.1 | the balances agree at the export's last day | none |
| MLOVER-02.7 | `saveRule` of a MoneyLover part rule from the rules list (mode or account) | in place for a mode; with `replaces` for an account or Ignore |

### Task 21: Review rows: both apps side by side, the folds, the counts

**Files:** create `src/components/import/MoneyLoverCompare.vue` and `src/components/import/__tests__/MoneyLoverCompare.spec.ts`; modify `src/components/import/ReviewLineRow.vue`, `src/components/import/ReviewList.vue`, `src/components/import/resume.ts` (adds `foldedRefsOf`), `src/components/import/ImportActionBar.vue` (its waiting count), `src/components/import/ImportDeviceFiles.vue` (its count of staged lines); create `src/components/import/__tests__/ReviewListMoneyLover.spec.ts`, `src/components/import/__tests__/foldedCounts.spec.ts`.

**Model:** Sonnet. **Depends on:** Task 19.

- `MoneyLoverCompare` draws each `ml.compare` entry as two columns, "In the app" and "In MoneyLover". Each column holds the category name (tag path; for a split, every part) and the note; a missing one is "no note" or "no category". MoneyLover's side lists every row of a split. On a phone the columns stack under `md:`.
- `ReviewLineRow` shows it under every MoneyLover line that has entries. It hides Combine, Split up and bulk edit for MoneyLover lines, and offers Edit only on a line whose outcome is a create (the dialog itself is Task 24's).
- `ReviewList` shows lines with `ml.fold` folded under "Account ignored", "Account not answered" or "Waits for the bank's statement", each with its count, collapsed by default and opened by a `Button`, outside the Waits group's count.
- Folded lines count as waiting nowhere (a call made, F10): `foldedRefsOf(lines)` in `resume.ts` gives their refs, which the action bar's waiting count and `ImportDeviceFiles` leave out (the banner in `ImportView` is Task 22's, the result Task 25's).

**Tests:**
- `MLOVER-06.7 both apps' category and note show side by side on a one-to-one match, also when they agree`;
- `MLOVER-06.7 a split shows each MoneyLover row beside the row's parts`;
- `MLOVER-06.7 a covers line shows one comparison per covered row`;
- `MLOVER-07.1 lines waiting for the bank's statement are folded with their count, outside the Waits count`;
- `MLOVER-02.3 an ignored account's lines are folded`;
- `MLOVER-07.1 folded lines are not counted as waiting by the action bar or the device files`;
- `MLOVER-07.3 Edit is offered on a create line only`.

Run a browser check at both widths; it stops at the Edit button (Keep and Save now are checked in Task 24).

---

## Wave 7

### Task 22: The account question

**Files:** create `src/components/import/MoneyLoverAccounts.vue`, `src/components/import/__tests__/MoneyLoverAccounts.spec.ts`; modify `src/views/ImportView.vue` (mounts it beside `PartQuestions`; the banner's `resumeOf` also leaves out `foldedRefsOf`), `src/views/__tests__/ImportView.spec.ts` (a new `describe` block only, no existing test edited).

**Model:** Sonnet. **Depends on:** Tasks 19, 20, 21.

One row per MoneyLover account (`moneyloverParts`). Each row holds:
- the account's name and currency;
- an `AccountPicker` (the one `PartQuestions` uses) with "Ignore";
- a mode choice, "Augment" or "Add", shown once an account is picked;
- for Add, "42 new rows on Wallet" (`add_count`).

A `suggested` answer is drawn derived, with its source on hover. A conflict names both accounts with none picked. A refusal shows through `FormRefusal`. Answers go to `answerMoneyLoverPart`.

**Tests:**
- `MLOVER-02.2 the pre-picks are drawn derived`;
- `MLOVER-02.1 picking an account and a mode answers the account`;
- `MLOVER-02.6 an Add answer shows the rows it creates`;
- `MLOVER-02.4 an answer refused for recorded lines shows why and keeps the old answer`;
- `MLOVER-02.7 two devices' answers are named, none picked`;
- `MLOVER-07.1 the unfinished-import banner counts no folded line` (in `ImportView.spec.ts`).

Run a browser check at both widths.

### Task 23: The category question

**Files:** modify `src/components/import/ImportPrompts.vue`; create `src/components/import/__tests__/ImportPromptsMoneyLover.spec.ts`.

**Model:** Sonnet. **Depends on:** Tasks 19, 20.

The `ml_category` prompts go under the heading "MoneyLover categories", one row per category, each with the category picker the import's prompts use. A suggestion is pre-filled and drawn derived ("Most of your matched rows use Groceries"); it counts only once confirmed. "No category" is offered only for a learned transfer category (`mlTransferCategories`). Answers go to `answerMoneyLoverCategory`.

**Tests:**
- `MLOVER-09.1 each MoneyLover category is asked once, its suggestion drawn derived`;
- `MLOVER-09.1 a confirmed suggestion answers it`;
- `MLOVER-09.1 No category is offered for a learned transfer category only`.

Run a browser check.

### Task 24: Deciding a MoneyLover line, and its dialog

**Files:** modify `src/components/import/WaitPanel.vue`, `src/components/import/waitWords.ts`, `src/components/import/dialogLine.ts`; create `src/components/import/__tests__/WaitPanelMoneyLover.spec.ts`, `src/components/import/__tests__/dialogLineMoneyLover.spec.ts`.

**Model:** Sonnet. **Depends on:** Tasks 19, 20, 21.

- `WaitPanel` draws `ml.offers` as `Button`s that call `decideMoneyLover`, the chosen one marked.
- For a MoneyLover line the row choices are worded "Add as a new row" (`separate`), "Pick one of my rows…" (`RowPicker`, over `pickableFor`), "Ignore" and "A new transfer" (`new_transfer`, T1a).
- "Go to the question" goes to each of `ml.waits_on`.
- `MoneyLoverCompare` (Task 21) sits beside every proposed row.
- `dialogLine.ts` shows a MoneyLover line's nine fields under "MoneyLover's row" in place of the bank's line.

**Tests:**
- `MLOVER-06.1 Use MoneyLover's and Keep both are offered beside his note`;
- `MLOVER-05.1 a split is confirmed from the panel`;
- `MLOVER-05.3 Keep mine is the default on his own split`;
- `MLOVER-03.4 a row no longer in MoneyLover offers delete or keep, no default`;
- `MLOVER-03.5 a changed Add row offers the update, no default`;
- `MLOVER-07.2 an unmatched Augment row offers Add as a new row, Pick and Ignore`;
- `MLOVER-07.3 the dialog of a create line shows MoneyLover's row`.

Run a browser check at both widths, including Edit, Keep for import and Save now on an Add row.

### Task 25: Small screens: the file list, the rules list, the result

**Files:** modify `src/components/import/ImportFileList.vue`, `src/components/import/ruleWords.ts`, `src/components/import/ImportRulesList.vue`, `src/components/import/ImportRuleDialog.vue`, `src/components/import/ImportResult.vue`; create `src/components/import/__tests__/ImportFileListMoneyLover.spec.ts`, `src/components/import/__tests__/ImportRulesMoneyLover.spec.ts`, `src/components/import/__tests__/ImportResultMoneyLover.spec.ts`.

**Model:** Sonnet. **Depends on:** Tasks 19, 20, 21.

- **File list.** A MoneyLover file reads "MoneyLover CSV · 1,240 rows · 6 accounts", from `lines` and `ml_accounts`, with its unread-rows note in amber as Revolut's.
- **Rules list.** A MoneyLover part rule reads "MoneyLover · Wallet · EUR → Wallet (Add)" or "→ ignored"; `sourceName` gains `'moneylover-csv': 'MoneyLover'`. Its dialog edits the account (with Ignore) and the mode. A mode change saves in place; a change of account or Ignore saves a new rule with `replaces` the old one, through `saveRule`. An `ml_category` rule reads as Task 1 worded it and is edited and removed like a text rule.
- **Result.** For each of `result.ml_corrections`, the result offers "Set Wallet to 42.10 at <day>, as in MoneyLover" (a `Button`, amount through `MoneyText`), which calls `correctToMoneyLover` and then reads like the opening-money row once done. Its count of lines still staged leaves out `foldedRefsOf`.

**Tests:**
- `MLOVER-01.1 a MoneyLover export is named with its rows and accounts`;
- `MLOVER-01.2 its unread rows are named`;
- `MLOVER-02.7 a mode changed in the rules list updates the rule in place`;
- `MLOVER-02.7 Ignore changed to an account replaces the rule`;
- `MLOVER-09.1 a category rule reads and edits`;
- `MLOVER-08.1 a skipped adjustment on an Add account offers one correction`;
- `MLOVER-08.1 none is offered when the result names none`;
- `MLOVER-07.1 the result counts no folded line as still staged`.

Run a browser check of the result at both widths.

---

## Wave 8

### Task 26: The browser pass

**Files:** fixes in `src/components/import/*` and `src/views/ImportView.vue` only, each with a test; screenshots in `.playwright-mcp/mlover-*.png`.

**Model:** Sonnet. **Depends on:** every task of waves 1–7.

Restart the dev server with `--force` on a port of its own. Delete the headless browser's `moneytracker` and `moneytracker-import` databases. Walk the journey's flow at 390 × 844 and at 1440 × 900 with the Playwright headless MCP, using the fixture files. The walk covers the cross-screen flows only, since each page task checked its own screen: drop, accounts, categories, review, panel, Import, result, re-import, rules list, Undo.

First send the manager the screenshot paths. Then fix what the walk finds, each fix with a test, and run the gate. Report the time from the drop to the review on `export-1.csv` as a measurement.

### Task 27: The journey

**Files:** create `src/journeys/moneylover.journey.spec.ts`.

**Model:** Sonnet. **Depends on:** every task of waves 1–7. It merges after Task 26, whose fixes may change the words it reads.

Mock `@/db/init` as `accounts.journey.spec.ts` does. Drop the files through `[data-testid=import-picker]` as `timeZones.journey.spec.ts` does.

1. Seed `ML_WORLD`'s accounts and categories; drop `bank-main-card.csv`, answer it to Main card and the cash prompt to Wallet, then "Import all as is".
2. Type "Bread and milk" on the W3 row (`ML_WORLD.edits`) through the dialog.
3. Drop `export-1.csv`. See the pre-picks: Main card Augment, Wallet Add, Kids wallet Add, Old card and Travel card Ignore.
4. Answer the category question.
5. Confirm the split; take "Keep both" on the W3 row; Import.
6. Drop `export-2.csv`. See "Updates the note MoneyLover gave", "Changed in MoneyLover" and "No longer in MoneyLover". Answer them; Import.
7. Undo the last Import.

The tests, each with the spec's own `JOURNEY_TIMEOUT`:
- `MLOVER-02.2 MLOVER-02.1 the accounts are pre-picked and answered`;
- `MLOVER-05.1 a confirmed split becomes the bank row's parts`;
- `MLOVER-06.1 Keep both keeps his note first`;
- `MLOVER-03.3 MLOVER-06.3 the second export updates notes and adds no row twice` (the rows on each account counted before and after);
- `MLOVER-10.1 Undo puts the second Import back`.

### Task 28: Docs

**Files:** modify `docs/import-map.md` (a section "MoneyLover", `src/import/moneylover/` file by file, the store's additions, the `ml_missing` staged value, the readers that leave MoneyLover lines out), CLAUDE.md (Workflow's `src/import/` entry; the "Per-device state" staging values; the text the earlier tasks reported), the design where the build departed from it, `docs/stories/coverage/<the day it runs>-mlover.md` (the output of `npm run stories:coverage -- --area MLOVER`).

**Model:** Sonnet. **Depends on:** every other task; it merges last.

- Check every MLOVER ID used in a test title against `docs/stories/import-moneylover.md`; retitle any test whose ID moved, on this branch.
- List the MLOVER rules no test names, and report them to the manager.
- Every fact written here is checked in the code; lists of files and functions are copied from it.
- Grep the distinctive words of each changed fact in CLAUDE.md, `docs/` and `src/` comments, and update every copy.

---

## Calls made while planning

- **Transfers by their note** (the manager's ruling R-transfer-names, from counts of the real export): a transfer row is told by its note "Send to " or "Received from ", its file's transfer categories are learned from those rows, and a row in a learned category without the note is a one-sided transfer. No real MoneyLover category name is needed or written anywhere.
- A note that starts with "Send to " or "Received from " is not written at all (§6.1 says the wording "is left out" without saying how the rest is told apart).
- A line of an ignored account has no id, so a newer export carries choices by MoneyLover account, date, amount and content (`supersede`), not by import line id (§4 "the same id").
- A missing line has no staged line to hold Pavel's choice, so its review line uses the ref `${fileId}:missing-${lineId}` and its choices live in a new staged value, `ml_missing` (no migration: values are keyed text).
- A MoneyLover account whose two devices' rules disagree folds its lines under "Account not answered" until it is answered (§3.1 says only that it is asked).
- Folded lines (an ignored or asked account, M14, §4) count as waiting nowhere: not in the Waits group, the action bar, the banner or the result; they show only in their folds (pre-flight F10).
- §4's "statement lines staged in its days" is read as within `proposeDays` (3) of the line's day, so a MoneyLover line whose bank twin is staged a few days away waits too (pre-flight F11).
- R16's "newest recorded MoneyLover line" is taken among the export's own MoneyLover accounts, so a partial export of one account does not make a full one "older".
- MLOVER-08.1's correction compares MoneyLover's balance (every MoneyLover account answered Add onto the app account, adjustments included) with the app's at the end of the export's last day, and is set there, which is today for an export made today; none is offered for an export that does not reach back to the earliest recorded line (pre-flight F14).
- `ParsedLine.type` holds the MoneyLover category so that the data fingerprint (STMT-01.15) does not refuse an export that differs from a staged one only in a category.
- Combine, Split up and bulk edit are not offered on MoneyLover lines; their groups are the review's own splits and covers.
- The transaction dialog opens a MoneyLover line only when it creates a row; an augmenting line is decided in its panel.
- The Add row's Auto note holds "MoneyLover" and the category; the event is left out with the rest of the events.
- `planCommit` is not reused for MoneyLover lines as the design's §4 says: `planMoneyLoverCommit` produces the same `CommitUnit`s, which go through the unchanged `writeCommit`, so Undo and the decision log are reused.
- No dev-only harness: the fixture files reach every screen through the drop zone.
- The property test's "no app row gets two lines for one leg" is read as "at most one claim group per leg", since a confirmed split puts several lines on one leg by design.
- An Add row's zone comes from `zoneFor` over the MoneyLover slice's rows (pre-flight F7); two devices whose typed rows or journeys differ before a sync may write different zones for one added row, which the conflict note §3.5 already accepts covers (design §3.5 says so).
