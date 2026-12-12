# Money Tracker: the stories build — design

**Status:** design 2026-12-10, from Pavel's answers (the Q&A record is [2026-12-10-stories-build-decisions.md](2026-12-10-stories-build-decisions.md)) and his scope note of the same day. Claude's calls are marked "(call)". The goals behind it are [2026-12-09-testing-design.md](2026-12-09-testing-design.md); the rules named here are in `docs/stories/`, and their `file:line` evidence in `docs/stories/coverage/`. Code facts were checked at commit 66b6efd.

The build delivers two things: the **test structure** (testing design §5, phase 3, with phase 4's behaviour-change check and a first slice of phase 5's browser tests) and the **fixes** found by phase 2. The new features and the improvements from Pavel's answers are designed in §8 and parked until both are done.

## 1. Scope

**1a. The fixes: 25.** TASKS.md "Testing: stories, rule IDs, journeys" → "Fixes found by phase 2" names 27 rule IDs; 22 of them are in this build. The other three are the known defects of TASKS.md "Known defects / open decisions" that the catalogue marks `[known defect]`. Each fix is specified in §2.

| Weight | Rule IDs |
|---|---|
| Data | STAGE-06.9, ACCT-04.2, SYNC-02.4, STAGE-16.10 |
| Numbers | MATCH-14.5, GAUGE-02.7, TXLIST-07.8, PILE-07.4, GAUGE-12.1, GAUGE-17.3 |
| Flow | APP-02.2, SYNC-03.2, SYNC-01.11, SYNC-02.2, TXLIST-17.4, TZ-04.7 (the Journeys tab's bar only), RATES-08.4, TXN-13.8, PILE-08.10, STMT-05.8, MATCH-14.11, SYNC-01.13 (the note under every provider only) |
| Known defects | APP-01.11, APP-08.5, TXLIST-11.7 |

Five rule IDs of the TASKS list are left out:
- **SYNC-12.6** (Supabase and S3 write the blob before the compare-and-swap) stays postponed, as TASKS.md "Known sync defects, postponed" says: it waits until Supabase or S3 is actually used.
- **PERIOD-13.5** is on the TASKS list and among Pavel's call answers. His scope note is newer, so it is parked with the answers (§8.4).
- **SYNC-10.3, SYNC-10.4 and SYNC-06.8**, the sync summary's notes, are parked with the sync history page that absorbs them (§8.3).

The list's "Test setup" line (the suite runs in the machine's zone) is built by §3.7.

**1b. The test structure (§3).** It covers rule IDs in test titles, a coverage report, the behaviour-change check at merge, journey tests over a real database, a small Playwright suite, and the time zone of the unit suite. Pavel: "Go as you see fit."

**1c. Parked (§8), per Pavel's note of 2026-12-10.** The parked items are the home time zone, the zone picker, the sync history page with its unread dot, and the improvements from his call answers: BUDGET-05.9, TAGS-11.9, MATCH-10.8, MATCH-12.14, the restores of ACCT-11.6 and TAGS-07.7, PERIOD-13.5 option A, and PILE-08.9 (still waiting for his yes).

**1d. Kept as built (record only, nothing to build):**
- TZ-12.2, imported trip lines with no journey;
- TZ-04.6 and TZ-04.7's "today" is the device's date. The Journeys bar's midnight re-read is a fix (§2.1);
- TZ-11.9, candidate zones from any account's rows;
- MATCH-15.2, the refund reference tie;
- SYNC-03.7, the first sync merges without asking;
- MATCH-07.9, exchanges stay expense plus income until a real exchange line appears. Pavel: "don't go overly heuristic".

Each of these rules' Source gets a line naming the 2026-12-10 answer.

## 2. The fixes

Every fix is built test first: a test titled with its rule ID (§3.1) fails on its assertion, then the fix makes it pass (CLAUDE.md, "Tests must catch the bug"). The same task updates the rule in `docs/stories/<area>.md`:
- it drops `[known defect]` or `[gap]` and writes the decided behaviour as the rule;
- it updates the file's "Gaps and conflicts" list;
- it leaves the dated `docs/stories/coverage/` snapshots alone (§3.8).

TASKS.md is updated by the manager once per wave, not by the tasks, because all 25 sit in one section of it.

### 2.1 App and tags

- **APP-02.2: an unknown address shows a way back.**
  - Now: `src/router/index.ts` has no catch-all route; its last route is `/settings` (`:63`).
  - Fix: add a catch-all route `/:pathMatch(.*)*` to a new `NotFoundView.vue`. It says the page does not exist and has a Button to the Transactions page. Its title and wording are a call.
  - Test: `src/router/__tests__/index.spec.ts`, and a Playwright journey (§3.6).
- **APP-01.11: a collapsed sidebar shows the current page.**
  - Now: the current item is marked only by `font-semibold` and `aria-current` (`src/components/AppSidebar.vue:89-90`), and neither shows when only icons are drawn.
  - Fix: the current item gets a visible background and icon colour that work without a label, in the same `:class`.
  - Test: `src/components/__tests__/navLinks.spec.ts`. It asserts the marker class on the collapsed sidebar's current item.
- **APP-08.5: Escape on a closed Select closes its dialog.**
  - Now: PrimeVue 4.5.4's `Select.onEscapeKey` always calls `stopPropagation()` (`node_modules/primevue/select/index.mjs:623-627`). The Dialog closes from a `keydown` listener on `document` that checks `event.code === 'Escape'` (`node_modules/primevue/dialog/index.mjs:304-313`), so it never hears the key. Only the Filter panel works around this, for its MultiSelect (`src/components/transactions/TransactionFilterPanel.vue:113-115`).
  - Fix (call): one capture-phase `keydown` listener on `document`, installed once by a new `installSelectEscape()`. It is called from a new `startAppWide()` in `src/startupWork.ts`, which `src/main.ts` calls after mounting and the journey helper (§3.5) calls too, so the journeys run the same wiring.
    - It acts when the Escape key's target is inside a PrimeVue Select whose combobox is not expanded, and the Select is inside an open dialog.
    - It then stops the event and dispatches a fresh `keydown` with `key` and `code` `Escape` on `document`, which the Dialog's listener hears.
    - An open list still closes first.
    - The task verifies which attribute marks a Select root in PrimeVue 4.5.4 (`data-pc-name`) before relying on it.
    - The Filter panel's own workaround stays.
  - Test: a new `src/composables/__tests__/selectEscape.spec.ts` that mounts a Dialog holding a Select, and, for APP-08.5's real-dialog case, one case in `src/components/budgets/__tests__/PeriodEditDialog.spec.ts` (plan call 6: the Tags dialog's own spec is GAUGE-02.7's, §2.5).
- **TZ-04.7 (the Journeys bar): the Journeys tab's current-journey bar moves at midnight.**
  - Now: it reads `todayLocal()` once (`src/views/TagsView.vue:338-339`).
  - Fix: take `today` from `useToday()` (`src/composables/useToday.ts`), which other pages already use.
  - The repository defaults of "End journey" and "Continue journey" read the day at the click and stay.
  - Test: `src/views/__tests__/TagsView.spec.ts`, with fake timers across midnight.

### 2.2 Accounts

- **ACCT-04.2: a currency change is refused while corrections use the account.**
  - Now: `update` checks only transactions (`src/stores/accounts.ts:188-191`).
  - Fix: also count corrections with `correctionCount` (`:215`), worded like the delete guard (`:232`).
  - Test: `src/stores/__tests__/accounts.spec.ts`, and the accounts journey (§3.5).

### 2.3 Transactions list and dialog

- **TXLIST-07.8 (call): a split's category chip shows the sum of its parts in the picked category.**
  - Now: `categorySummary` (`src/transactions/rowModel.ts:183`) takes the first focused part. The day header adds every focused part (`src/transactions/dayTotals.ts`).
  - Fix: sum the account side of every focused part, with the first part's category as the chip's name.
  - Test: `src/transactions/__tests__/rowModel.spec.ts`.
- **TXLIST-11.7: a typed ISO day in "Jump to a date" moves the list on Enter.**
  - Now: the field is PrimeVue's `DatePicker` (`src/components/transactions/TransactionFilterBar.vue:319`), which rewrites the text as it is typed.
  - Fix: replace it with the shared `DateInput` (`src/components/DateInput.vue`; `modelValue` is a day string, emitted through `update:modelValue`). The dialog already uses it, which follows the memory rule that the same widget does the same job. `dayTyped` (`:201`) and `takeTypedDay` (`:213`) adapt to a day string.
  - Test: `src/components/transactions/__tests__/TransactionFilterBar.spec.ts`.
- **TXN-13.8 (call): a second delete keeps the first row's Undo.**
  - Now: one `undoable` ref (`src/views/TransactionsView.vue:933`), which `onDeleted` (`:944`) overwrites.
  - Fix: a list of undo entries, each with its id, kind, error and attempts. Each entry has its own toast and its own 10-second time (`UNDO_SECONDS`). Ctrl/⌘+Z undoes the newest. The decision table is in §4.3.
  - Test: `src/views/__tests__/TransactionsView.dialog.spec.ts`.
- **RATES-08.4: the list's day headers try a failed rate again when the browser comes back online.**
  - Now: `need()` adds each pair to `seen` and never asks again (`src/views/useDayRates.ts:99-111`). The rates store forgets failures on `online` (`src/stores/rates.ts:76-78,104`).
  - Fix: `useDayRates` listens to `online` itself, removing the listener on dispose. It forgets the pairs that did not resolve and asks them again.
  - Test: `src/views/__tests__/useDayRates.spec.ts`.
- **TXLIST-17.4: rows a sync brings in appear on an open Transactions page**, in this tab and in other tabs.
  - Now: the page re-reads when the store's `revision` changes (`src/stores/transactions.ts:34,55`), and only own writes bump it. Settings' `afterSync` (`src/views/SettingsView.vue:79`) reads again only the currency formats and the budgets.
  - Fix:
    - Move the re-read into one function, `readAgainAfterSync()`, in a new `src/syncRefresh.ts` (beside `src/startupWork.ts`, since `src/sync/` imports no stores). It bumps the transactions revision and reads again the accounts, the tags, the currency formats and (`loadIfAny`) the budgets. Settings' `afterSync` calls it.
    - After a merge, the syncing tab posts `{ merged: true }` on a `BroadcastChannel('moneytracker-sync')` (call). A listener that `startAppWide()` starts (see APP-08.5) runs the same function in every other tab. The message carries no data.
    - Other tabs' own writes are not broadcast. That is the general two-tab question and is outside this fix.
  - Test: a new `src/__tests__/syncRefresh.spec.ts`, which uses Node's `BroadcastChannel` between two instances, and a `TransactionsView.spec.ts` case after a revision bump.

### 2.4 Sync and Settings

All five touch `src/views/useSyncSettings.ts` or `src/views/SettingsView.vue`, so one task does them in turn.

- **SYNC-03.2: one sync at a time across tabs.**
  - Now: `syncing` is a module-scope ref (`src/views/useSyncSettings.ts:63`, guard `:143`), so it holds within one tab. Nothing in `src/` uses Web Locks.
  - Fix: `syncNow` runs `runSync` inside `navigator.locks.request('moneytracker-sync', { ifAvailable: true }, …)`. When the lock is taken, the tab does not sync and Settings says "Another tab is syncing. Try again when it finishes." (call: the wording).
    - When `navigator.locks` is missing (jsdom, old browsers), the in-tab flag alone applies, as today.
    - The decision table is in §4.4.
  - Test: `src/views/__tests__/useSyncSettings.spec.ts` with a stubbed `navigator.locks`, and a two-tab Playwright journey (§3.6).
- **SYNC-02.4: a device that finds its own name on a remote it did not write merges instead of uploading over it.**
  - Now: `decideSync` returns `upload-local` whenever the remote's device name is ours (`src/sync/syncOrchestrator.ts:26-34`). The remote holds only the last uploader's name (`SyncMetadata.device`, `src/sync/types.ts`), so a duplicate name cannot be seen up front.
  - Fix (call):
    - `decideSync` also takes the last-known remote state, which `runSync` already loads through `deps.loadLastKnown`. It returns `upload-local` only when the remote's name is ours and its hash and `uploadedAtUtc` equal the last-known state, which this device saved after its own upload (`:155`).
    - Otherwise it merges, and the outcome carries `nameClash: true`. Settings then says that the remote was last written under this device's name by another device, and to rename one of them.
    - The name field also gets help text that each device needs its own name.
    - This answers the rule's open "refuse or warn": it warns, and the data is safe either way. The decision table is in §4.2.
  - Test: `src/sync/__tests__/syncOrchestrator.spec.ts`, and a two-device case in `src/sync/__tests__/cornerCases/`.
- **SYNC-01.11: blocked storage shows an error instead of throwing.**
  - Now: `stringStore`'s save calls `localStorage.setItem` unguarded (`src/sync/localState/storage.ts:68`). `getDeviceName` saves a minted name on its first read (`src/sync/localState/deviceName.ts:22-26`), so Settings cannot render when storage is blocked.
  - Fix: `getDeviceName` returns the minted name when the save throws. `saveProviderConfigNow` and `saveDeviceNameNow` catch the error and show "Could not save: this browser does not let the app store settings." beside the field (call: the wording). The old value is put back in the form.
  - Test: `src/views/__tests__/useSyncSettings.spec.ts` with a throwing `localStorage` stub, and `SettingsView.spec.ts` rendering with it.
- **SYNC-02.2 (the emptied name): an emptied device name is not saved.**
  - Now: `''` is stored, and after a reload `getDeviceName` mints a new random name (`deviceName.ts:22-26`).
  - Fix (call): on blur, a name that is empty after trimming puts the stored name back and saves nothing. A typed name is saved trimmed.
  - Test: `src/views/__tests__/useSyncSettings.spec.ts`.
- **SYNC-01.13 (call): the unmasked-lines note under every provider.**
  - Now: the note is under the GitHub provider only (`src/views/SettingsView.vue:714`).
  - Fix: show the same note under the Supabase and S3 blocks. The public-repository warning (`:750`) stays GitHub's.
  - Test: `src/views/__tests__/SettingsView.spec.ts`.

### 2.5 Budgets

Two tasks, split by story file (plan call 7): the GAUGE fixes, the engine (`src/budgets/engine.ts`) and GAUGE-02.7's `tagHistory.ts` and Tags dialog, and the PILE fixes (`moveForm.ts`, `MoveDialog`, the counted rows).

- **GAUGE-12.1: a group total needs a shared named period.**
  - Now: `groupTotalsOf` (`src/budgets/engine.ts:1194`) compares `period_id` and the end, so two budgets with no named period get a total.
  - Fix: also require `period_id !== null`, as the rule says ("share the named period").
  - Test: `src/budgets/__tests__/engine.spec.ts`.
- **GAUGE-17.3: periods with a missing rate are left out before the six are chosen.**
  - Now: `.slice(-SUGGESTION_PERIODS)` (`src/budgets/engine.ts:1680`) cuts first, and the missing-rate periods are dropped afterwards, which shrinks the sample.
  - Fix: drop the cut-short periods and the ones lacking a rate first, then take the last six.
  - Test: `src/budgets/__tests__/engine.spec.ts`.
- **GAUGE-02.7 (call): changing a category's income flag lists the budgets whose closed periods change and asks to confirm.** Ruled 2026-12-10: a warning, not a keep-history copy (a copy under the same parent would break the tag-name check, `TagsRepository.ts:284-304`); a save that changes both parent and flag keeps the move's keep-history handling and shows the flag's affected budgets in the same list.
  - Now: `TagEdit` covers only merge, move and delete (`src/budgets/tagHistory.ts:20-23`), and the dialog saves the flag at once.
  - Fix:
    - Add a `TagEdit` kind `income` with the tag's id and the new flag. `simulateTagEdit` sets the flag on the copy, including the children that inherit it.
    - `tagEditImpact` (`src/stores/budgets.ts:1925`) is already a before-and-after comparison of closed periods. The Tags dialog wraps the flag's save in `unlessPastChanges` (`src/components/tags/TagEditDialog.vue:465`), as a move does.
    - No keep history and no copy for the flag; the user confirms or cancels, and can switch the flag back.
    - This build does not depend on the parked BUDGET-05.9.
  - Test: `src/budgets/__tests__/tagHistory.spec.ts` and `src/components/tags/__tests__/TagEditDialog.spec.ts`.
- **PILE-07.4 (call): a warning when a move is larger than what the giving side holds.**
  - Now: `validateMove` (`src/components/budgets/moveForm.ts:69-91`) checks the amount and the sides only.
  - Fix: a separate `moveWarning(draft, holds)` returns a note, still allowed, when the amount exceeds what the giving period has available. That amount is the period's available amount as its gauge shows it, read from the budgets store's result; the plan names the accessor. Outside never warns. `MoveDialog` shows the note under the amount.
  - Test: `src/components/budgets/__tests__/moveForm.spec.ts` and `MoveDialog.spec.ts`.
- **PILE-08.10 (call): no Spread when the budget has no later period.**
  - Now: `spreadable` (`src/components/budgets/CountedRowItem.vue:61`) ignores later periods, and the store throws "The budget has no period for share N of the spread."
  - Fix: Spread is offered only when the budget has a period after the row's period. This is the lookup `SpreadDialog`'s `periods` already makes, factored into one helper both use.
  - Test: `src/components/budgets/__tests__/SpreadDialog.spec.ts`, plus a row-level case.

### 2.6 Import

No import session is running (checked 2026-12-10); these fixes run in wave 1.

- **STAGE-06.9: a kept edit is not dropped without a word when another line becomes the shown line.**
  - Now: `replacedLine` (`src/import/review.ts:1148`) builds the completed line's proposal without reading the kept edit (`editOf`, `:360`).
  - Fix (call: wait, not carry): when the line that becomes the shown one has a kept edit on the line it replaces, it goes to "waits", with the question whether to keep the edit or take the bank's. This covers a staged pending line completed by a later file, and the shown line's file removed while its copy in another file takes over.
    - This follows design §9.3 (an edited pending row makes its completed line wait) and Pavel's "But if there's something fishy, ask."
    - Carrying the fields over silently would hide a real difference, such as the bank's amount.
  - Test: `src/import/__tests__/review.spec.ts`, and `src/stores/__tests__/importReviewKeeps.spec.ts` for the store.
- **STAGE-16.10 (call): a failed Import offers Undo beside its error when batches were written.**
  - Now: `commit` (`src/stores/importReview.ts:1388`) refreshes, says the failure and rethrows, and the page shows the error only.
  - Fix: when the failure leaves written batches with a stamp (`store.undoStamp`, refreshed by `refreshAll`), the page's error carries the result's Undo, saying "Imported N of M lines". The zero-written case keeps "Nothing was imported".
  - Test: `src/views/__tests__/ImportView.spec.ts`.
- **STMT-05.8 (call): a PDF or savings row whose only problem is an optional field is left out and named, while the rest of the file is read.**
  - Now: any unreadable row refuses the whole file. The PDF throws at `src/import/revolutPdf.ts:442-463`; savings throws through `fail` (`src/import/revolutSavings.ts:190`).
  - Fix:
    - The optional fields are the PDF's fee, its original-currency amount and its balance, and the savings statement's Balance.
    - The PDF already reads these as null when they are absent. What refuses its file today is such a field present but unreadable, which throws in `read` or `accountMoney` (`src/import/revolutPdf.ts:442,450`). The savings statement also refuses a row with no Balance (`fail(number, 'it has no Balance')`) or an unreadable one.
    - Those rows are left out and named in the file's note. The CSV's `RowUnreadable` and `unreadNote` (`src/import/revolutCsv.ts:64-65,114-125`) move to a new shared module for this.
    - An unreadable or missing date, amount or currency still refuses the file. So does the rule's own example, a row with two amounts under one column, since its amount cannot be read.
    - The failing tests: a PDF row with an unreadable fee, and a savings row with no Balance.
  - Test: `src/import/__tests__/revolutPdf.spec.ts` and `revolutSavings.spec.ts`.
- **MATCH-14.5: an archived category or merchant in an example counts as no outcome.**
  - Now: `liveTag` (`src/import/memory.ts:40`) checks only `deleted_at_utc`.
  - Fix: archived tags are left out of the examples' votes. If `liveTag`'s other callers must still accept archived tags (rule outcomes), the examples get their own check.
  - Test: `src/import/__tests__/memory.spec.ts`.
- **MATCH-14.11 (call): examples respect a merchant's automatic matching being off.**
  - Now: only `merchantByName` skips such a merchant (`src/import/memory.ts:145-151`).
  - Fix: the examples' merchant vote skips it too.
  - Test: `src/import/__tests__/memory.spec.ts`.

## 3. The test structure

### 3.1 Rule IDs in test titles

- **The title starts with the rule ID or IDs** it checks, then the outcome in plain words: `it('ACCT-04.2 refuses a currency change while corrections exist', …)`.
  - Several IDs are separated by spaces: `it('ACCT-07.1 ACCT-07.2 …')`.
  - The same goes for `it.each` and `test`.
  - A `describe` may name a story (`describe('ACCT-07 Correct a balance …')`) for reading, but only `it` and `test` titles count (not `test.describe` or `test.step` titles).
- **An ID is read only at the very start of a title**, and only with a prefix from the README's areas table (`docs/stories/README.md`). A title like "UTC-12 …" is never read as an ID.
- **New tests name their rule.** This applies to every fix in this build, the journeys, and from now on whenever a test checks a catalogue rule.
- **Existing tests get IDs area by area** (call): first ACCT and TZ, taking each rule's tests from the coverage files' Tests column (§6, wave 3). Other areas get IDs when a task touches them.
  - Adding an ID to an untagged test is not a behaviour change (§3.4).
- **CLAUDE.md, Working rules, gets the rule.** The README's "Keep it current" paragraph says a test checking a rule names it.

### 3.2 One parser for the catalogue and the test titles

`scripts/check-stories.mjs` exports nothing today.

- **`scripts/stories/catalogue.mjs`.** Its rule and story parsing moves here: rules with level, marker and `[retired …]`, and the prefixes of the areas table. `check-stories.mjs` imports it, and its output stays the same.
- **`scripts/stories/testTitles.mjs`.** It reads spec files with the TypeScript compiler API (`typescript` is a devDependency).
  - For every `it` and `test` call (with `.each`, `.skip`, `.only`, `.todo`, `.fails`) whose title is a string or template literal, it reports:
    - the file and line;
    - the `describe` chain;
    - the title and the IDs at its start;
    - the text and line range of the call;
    - the hooks (`beforeEach`, `beforeAll`, `afterEach`, `afterAll`) of each enclosing `describe`;
    - the header of each enclosing `describe`: its callee with its modifiers, and the arguments besides its title and callback (`describe`, `describe.skip`, `describe.each([…])`, `describe({ timeout: 10 })`).
  - Only Vitest's and Playwright's `it` and `test` count: imported from `vitest`, `@playwright/test` or a module of the project (a relative or `@/` import, such as `e2e/helpers.ts`), made with `.extend(…)`, or used as globals. A function, variable or parameter of that name is none (R1, 2026-12-10).
  - Playwright's calls are read for what they are: `test.describe` and its `.skip`, `.fixme`, `.only`, `.serial` and `.parallel` are describes; `test.beforeEach` and the other three are hooks; `test.step` is no test. A title-less `test.skip(…)`, `test.fixme()`, `test.fail()`, `test.slow()`, `test.use(…)` or `test.describe.configure(…)` at file or describe level is an annotation of every test there.
  - The suite has 4,854 `it(` and 39 `it.each(` calls; all must parse.
- **Tests:** `scripts/__tests__/catalogue.spec.ts` and `testTitles.spec.ts`, beside the existing `check-precache.spec.ts`.
- **The gate** gains a `stories` step that runs `check-stories.mjs` (call). It passes today: 1,408 rules, 0 errors.

### 3.3 The coverage report

`node scripts/story-coverage.mjs [--area ACCT] [--json]`, as `npm run stories:coverage`. It reads `docs/stories/*.md` and the titles of every `*.spec.ts` under `src/`, `scripts/` and `e2e/`, including the live and samples specs. Per area it prints:
- the count of live rules;
- the rules named by at least one test, with the test files;
- the rules named by none, with their level;
- the `[known defect]` rules that have a test, because those tests are expected to fail until the fix;
- tests naming an unknown ID or a `[retired]` one.

It only reports. It exits 0, or 1 when a file cannot be parsed. Its output replaces the hand-written coverage files' status column as the live matrix (§3.8).

### 3.4 The behaviour-change check

A test that checks a rule may change only on purpose, and the purpose is recorded. The check is `scripts/check-behaviour-change.mjs`, which runs as the gate step `behaviour` after `lint`, since lint may reformat. The decision table is in §4.1.

- **What it compares:**
  - **During `merge-task.sh`**, `MERGE_HEAD` exists. The base is `HEAD`, which is `main` before the merge, and the new side is the working tree, which holds the merge result.
  - **On a plain `npm run gate` in a branch**, the base is `git merge-base main HEAD` and the new side is the working tree.
  - **With no changes since the base**, the step reports "skipped".
- **Whose IDs count: the base side's.** The tests checked are the tagged tests as they are on `main`. A test that gains its first ID is not checked. So the retitling wave needs no trailer, and a new tagged test never needs one.
- **When a base tagged test counts as changed.** Its counterpart in the new tree is the test with the same `describe` chain and title, in the same file or, after a move, in any spec file. Then:
  - **No counterpart:** it counts as deleted or retitled.
    - Exception: a test in the same file with the same text, whose title still carries all the old IDs, is a retitle only and does not count.
    - Exception: a test in the same file and describe chain whose title is the same once the IDs at its start are removed, and whose IDs include all the old ones, is its counterpart (IDs added while the body changed; R1, 2026-12-10). It is compared as below.
  - **Same TypeScript token stream:** it does not count. That covers comments and formatting.
  - **Old lines a subsequence of the new lines, all trimmed, inside the callback's body, with everything outside the body unchanged:** it does not count, because only lines were added (Pavel's "added lines alone don't count"). Lines added outside the callback (the options, the title, the callee) count.
    - Exception: a `timeout`, `retry` or `repeats` option (or a number argument, Vitest's timeout), on the test or on a describe holding it, changes no expectation and does not count; any other option (`skip`, `todo`, `only`, `fails`, `concurrent`, `sequential`, a spread) does (manager's ruling, 2026-12-10).
    - Exception: an added line that starts with `return` counts.
    - Exception: an added skip call in the body counts (`test.skip()`, `test.fixme()`, `test.fail()`, `test.info().skip()`, `ctx.skip()` on a callback parameter, a destructured `skip`).
    - A `test.step(…)` is part of its test: a change in it counts for the test, and its title is no test.
    - **A row added to a tagged `it.each` or `test.each` table** (an array literal) needs no record; a row whose values change, or a row removed, does.
  - **A describe header:** a change to the header of a describe holding it counts (`describe` becoming `describe.skip`, `.todo`, `.skipIf(…)` or `.each(…)`, `test.describe` becoming `test.describe.skip`, `.fixme` or `.serial`, or an option other than `timeout`, `retry` or `repeats` added); a plain `describe` or `test.describe` added or removed around it does not. A describe that was already skipped on `main` is not charged to the branch.
  - **A Playwright annotation:** a title-less `test.skip(…)`, `test.fixme()`, `test.fail()`, `test.use(…)` or `test.describe.configure(…)` at the file's level or a describe's, added, changed or removed, counts for each tagged test there, also those above it. `test.slow()` and a configure's `timeout` and `retries` do not.
  - **Anything else** counts as modified, including `it` becoming `it.skip`, `it.todo` or `it.fails`.
  - **A hook:** a modified or deleted line in a hook (Vitest's or Playwright's `test.beforeEach` and the like) of a `describe` that holds tagged tests counts for each of them, and so does a skip call added in such a hook. Its timeout does not (Vitest's number argument; Playwright's `test.setTimeout(…)`, `testInfo.setTimeout(…)` or `test.slow()` in it; manager's ruling, 2026-12-10).
- **The record: a trailer line.** The form is `Behaviour-change: <ID>[, <ID>…] <what changed> (<the decision or call behind it>)`.
  - **Where it is read from:**
    - commit messages of the branch (`git log base..HEAD`, or `HEAD..MERGE_HEAD` during a merge);
    - the `MT_TRAILERS` environment variable, which `merge-task.sh` fills from its `--trailer` options.
  - **It passes when** every ID of every changed test is named in some line with a non-empty reason after the IDs. Naming an ID the catalogue does not have is a warning.
  - **On failure** it lists each changed test: its file and line, its title, its IDs and what changed (deleted, retitled, modified, hook).
- **`scripts/merge-task.sh` changes:**
  - `--trailer` may be given more than once;
  - the trailers are exported as `MT_TRAILERS` for the gate;
  - the merge commit's message gets the `--trailer` lines and every `Behaviour-change:` line of the branch's commits, without duplicates, so the record lands on `main`'s first-parent history.
- **Known limit, stated in the script's header:** helpers and fixture files outside a spec file are not traced. A changed seed value in `src/components/budgets/__tests__/harness.ts` that changes what a tagged test means is not caught; review must.
- **Tests:** `scripts/__tests__/check-behaviour-change.spec.ts`, over temporary git repositories, one case per row of §4.1.

### 3.5 Journey tests: pages over a real database

- **`src/test-utils/journey.ts`.** It mounts `App.vue` with the real `routes` (`src/router`) on a memory history, Pinia and PrimeVue (Aura).
  - The database is a migrated in-memory one in `held`, using the `@/db/init` stand-in `src/components/budgets/__tests__/dbInitMock.ts`, as the budget and import page tests do. The staging database is included.
  - It uses `stubBrowser()` (`src/components/tags/__tests__/dom.ts:8`) and a fixed clock, hydrates the stores `src/main.ts` hydrates, and calls `startAppWide()` (§2.1, APP-08.5).
  - Shell trouble: if mounting the whole shell in jsdom fails (media queries, the map), the first task mounts each routed view inside the real router and the shell's navigation, and says so.
  - No new dependency (call): it builds on Vue Test Utils and the `dom.ts` helpers (`button(text)`, `choose`, `tick`, `pageText`) rather than adding Testing Library, since installs are restricted while worktrees exist.
- **The API drives by visible text:**
  - `goTo(path)` and `click(name)` (a Button's label or `aria-label`);
  - `fill(label, value)` and `choose(label, option)`;
  - `see(text)`, `notSee(text)` and `rowsUnder(dayHeader)`;
  - `seed.account(…)`, `seed.transaction(…)` and `seed.correction(…)` through the repositories.
- **Cross-zone rows are seeded through the repositories** with an explicit `localMoment(…, 'Asia/Tbilisi')`, as an import or another device would write them, because the zone picker was parked when this was written (built later in part 2, Z2; `src/journeys/zonePicker.journey.spec.ts` is the one journey that drives it).
- **The first journeys:**
  - **Accounts:**
    - ACCT-04.2 (the fix);
    - ACCT-07.1 and ACCT-07.3, correcting a balance from the statement;
    - ACCT-01.9, the Accounts page when the load fails;
    - ACCT-07.9, the correction dialog and Back;
    - ACCT-11.5, no list of deleted accounts.
  - **Time zones (the cross-zone cases `docs/stories/coverage/time-zones.md` lists as untested or partly tested), pinning today's kept behaviour:**
    - TZ-05.5, the list's order and running balance when moments cross midnight across zones;
    - TZ-07.2, two rows of different zones near a budget period's edge on the Budget page;
    - TZ-04.5 and TZ-04.6, the Accounts page's "Up to today" with a row from a zone ahead;
    - TZ-09.3, a Tbilisi row in a journey period;
    - TZ-12.5, an invented CSV dropped on the Import page whose line falls on a journey's last day.
- **Files:** `src/journeys/<area>.journey.spec.ts`, run by `test:unit` like any spec.

### 3.6 Playwright at phone and PC width

- **Replace the scaffold `e2e/vue.spec.ts`**, which still expects "You did it!", and rewrite `playwright.config.ts`:
  - **Projects:** Chromium only, as `phone` (390 × 844, touch) and `pc` (1440 × 900).
  - **Context:** `timezoneId: 'Europe/Berlin'`, `locale: 'en-GB'`, always headless (the memory rule: never Pavel's window).
  - **Server:** `npm run build-only` (plan call 23: `build` also runs the type-check, which needs `--force` in a worktree, and the postbuild precache check stays the gate's job) and then `npx vite preview --port 4317 --strictPort`, with `reuseExistingServer: false`.
    - The dedicated port means it never reuses an agent's dev server on 5173.
    - The preview of `dist` avoids the worktree's 403 for wa-sqlite's `.wasm`.
    - The journeys block the service worker (`serviceWorkers: 'block'`): Playwright's routes do not see requests a service worker handles, and none of these journeys needs offline. An offline journey later gets a context of its own.
  - **Each test:**
    - a fresh context, so the IndexedDB starts empty;
    - `page.clock.install` at 14 Nov 2026, 12:00 Berlin;
    - routes that answer the rate sources (the rates repository on `raw.githubusercontent.com`, and fawazahmed0) from fixed files.
  - **Fixtures are invented and typed through the UI** by helpers in `e2e/helpers.ts` (`addAccount`, `addExpense`). Demo data is not used because it exists only in DEV builds (`src/views/SettingsView.vue:26`).
- **The first journeys:**
  - the first visit: add an account, add an expense, then see the row on Transactions and the balance on Accounts;
  - correct a balance (ACCT-07.1);
  - an unknown address (APP-02.2);
  - SYNC-03.2 across two tabs: tab A holds the `moneytracker-sync` lock through `page.evaluate`, tab B presses Sync now with a stub GitHub provider whose requests are routed, and tab B shows the message;
  - screenshot baselines (`toHaveScreenshot`) of Transactions and Accounts with the fixtures, at both widths, stored per platform under `e2e/__screenshots__/`.
- **`npm run test:e2e`.** It is not in the gate yet (call), because:
  - it needs a production build and a browser (Playwright 1.58.2's Chromium 1208 would not install on 2026-12-10, so the config uses the installed Google Chrome, `channel: 'chrome'`);
  - its baselines are per platform and font, so CI on Linux would differ from the Mac;
  - the first baselines need Pavel's look;
  - each merge holds the merge lock, so minutes per merge add up.
  
  It joins the gate once its baselines have been stable for a week. The `Look-change:` trailer (testing design, phase 5) waits until then.

### 3.7 Time zones in tests

- **Pin the unit suite to Europe/Berlin.** `vitest.config.ts` sets `process.env.TZ = process.env.MT_TEST_TZ ?? 'Europe/Berlin'` at its top, before any worker starts, and so do `vitest.live.config.ts` and `vitest.samples.config.ts`.
  - **Verify in the first task** that the zone reaches the workers. A guard spec, `src/test-utils/__tests__/zonePin.spec.ts`, asserts `Intl.DateTimeFormat().resolvedOptions().timeZone` equals the expected zone. If the config route does not reach them, `test.env.TZ` in the configs sets it instead (plan call 20: the npm scripts stay as they are, so `package.json` keeps one owner). The config route reached them, so the fallback was not needed.
  - CI, which runs on Ubuntu in UTC, then runs in Berlin too.
- **The six tests that assume Berlin** choose their "other" zone per run. TASKS says 5, but the night's runs show 6 distinct tests (`tz-runs` in the session scratchpad):
  - `src/stores/__tests__/importReview.spec.ts` › "a CSV dropped again is read in the zone its lines were recorded in" (fails under Asia/Tbilisi);
  - `src/components/transactions/dialog/__tests__/TransactionDialog.spec.ts` › "names the zone of an edited row from elsewhere, which reopens as saved" (Tbilisi);
  - the same file › "edit opens as saved, titled with its date" (Tbilisi);
  - `src/components/transactions/dialog/__tests__/WhenField.spec.ts` › "names the zone of an edited row from elsewhere" (Tbilisi);
  - `TransactionDialog.spec.ts` › "a day moved across the fall-back takes the offset of its new day" (America/New_York);
  - `src/components/transactions/dialog/__tests__/EntryChips.spec.ts` › "a date only shows its day and no time" (Pacific/Kiritimati).
- **How the tests choose.** A helper `otherZone(at)` in a new `src/test-utils/zones.ts` returns the first of Asia/Tbilisi, Asia/Tokyo and America/Sao_Paulo (no daylight saving) whose offset at `at` differs from the run's zone.
  - It returns the expected words with it, written out literally ("Tbilisi time (UTC+4)"), not computed by the code under test.
  - The fall-back and date-only tests name the zone they are about instead of relying on the machine's zone.
- **`npm run test:zones`** (`scripts/test-zones.mjs`) runs Vitest once per zone (Asia/Tbilisi, America/New_York, Pacific/Kiritimati, UTC), with `MT_TEST_TZ` set.
  - By default it runs the zone-sensitive spec files: those whose text matches `zone|LocalMoment|localMoment|momentAt|momentFromWall|todayLocal|getTimezoneOffset|toLocale|new Date(20dd, `. That is 89 of 336 files today, and it prints the count.
  - `--all` runs the whole suite, about a minute per zone (the night's Berlin run took 61 s).
- **The gate** gains `test-zones-changed` (call). It runs, under the four zones, only the zone-sensitive spec files that the branch added or changed against the base of §3.4, so a new test that assumes Berlin fails at its birth. It is skipped when there are none.

### 3.8 The records

- **`docs/stories/coverage/`** keeps its dated snapshots. Its README says the live matrix is now `npm run stories:coverage`, and the snapshots are not edited by fix tasks (call).
- **CLAUDE.md, Commands**, gets the new commands:
  - `npm run stories:coverage`;
  - `npm run test:zones`;
  - the `behaviour`, `stories` and `test-zones-changed` gate steps and the `Behaviour-change:` trailer;
  - `merge-task.sh`'s repeatable `--trailer`;
  - the journey helper;
  - `npm run test:e2e` as rewritten;
  - the `check-stories.mjs` line, which says "not part of the gate yet".
- **CLAUDE.md, Working rules**, gets two rules: IDs in titles, and the suite pinned to Berlin.
- **TASKS.md**: "Rewrite the stale e2e spec" (Polish) is done by §3.6.
- **The testing design** §5 marks phases 3 and 4 as built and phase 5 as started.

## 4. Decision tables

Each row is one test.

### 4.1 The behaviour-change check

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
| 28 | `describe` became `describe.skip` around tagged tests | yes | their IDs |
| 29 | `skip: true` added in a tagged test's options | yes | its IDs |
| 30 | A row added to a tagged `.each` table: no; a row changed or removed: yes | its IDs, when it counts |
| 31 | A title-less `test.skip(…)`, `test.fixme()` or `test.fail()` added at a spec file's top level | yes, for each tagged test of the file | their IDs |
| 32 | A `test.skip()` or `test.skip(condition, …)` added in a `test.describe`, or a tagged test wrapped in a new `test.describe` that starts with one | yes, for each tagged test of that describe | their IDs |
| 33 | `test.describe` became `test.describe.skip` or `.fixme` around tagged tests | yes | their IDs |
| 34 | A line of a `test.beforeEach` in a `test.describe` holding tagged tests edited | yes, for each of them | their IDs |
| 35 | Tagged tests wrapped in a new plain `test.describe` | no | — |
| 36 | A skip call added in a hook (`test.skip()` in a `test.beforeEach`, a new hook holding one, `ctx.skip()` in a `beforeEach`) | yes, for each tagged test it covers | their IDs |
| 37 | `test.use(…)` or `test.describe.configure({ mode: … })` added at file or describe level | yes, for each tagged test there | their IDs |
| 38 | A line changed in a `test.step` of a tagged test, the step titled with another ID | yes, for the test only (a step is no test) | the test's IDs |
| 39 | A call of a function named `test` declared in the spec file changed | no (not Vitest's or Playwright's) | — |
| 40 | A second ID added to a tagged title and an expectation edited | yes (the same test, modified) | its old IDs |
| 41 | A second ID added to a tagged title, lines only added in its body | no | — |
| 42 | A describe's `timeout`, `retry` or `repeats` option added or changed | no (no expectation changes) | — |
| 43 | A tagged test's own `timeout`, `retry` or `repeats` option added or changed | no (no expectation changes) | — |
| 44 | A Vitest hook's timeout argument added, changed or removed | no (no expectation changes) | — |
| 45 | A Playwright hook's `test.setTimeout(…)`, `testInfo.setTimeout(…)` or `test.slow()` changed or removed | no (no expectation changes) | — |
| 46 | A Playwright test or hook gains or loses a trailing parameter (`testInfo`) that nothing in its body uses once its `setTimeout(…)` and `slow()` statements are left out; those statements changed, added or removed in a hook or test body | no (no expectation changes); any other use of the parameter keeps it and counts | — |
| 47 | `test.info().skip(…)` or `test.fail()` added in a hook, as in a test's body | yes, for each tagged test it covers | their IDs |

### 4.2 SYNC-02.4: which way a sync goes

| # | Hashes equal | Remote's device name | Last-known state of this device | Decision | Settings |
|---|---|---|---|---|---|
| 1 | yes | any | any | none | — |
| 2 | no | another name | any | merge | — |
| 3 | no | ours | equals the remote's hash and time | upload-local | — |
| 4 | no | ours | none (site data cleared, or a new device given the same name) | merge | name-clash note |
| 5 | no | ours | differs from the remote's | merge | name-clash note |
| 6 | no | ours, after this device renamed itself | — (the remote has the old name) | merge (the harmless re-merge of SYNC-02.2) | — |

### 4.3 TXN-13.8: Undo after two deletes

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

### 4.4 SYNC-03.2: two tabs

| # | Tab A | Tab B presses Sync now | Tab B |
|---|---|---|---|
| 1 | Not syncing | — | Syncs |
| 2 | Syncing (holds the lock) | yes | Does not sync; says another tab is syncing |
| 3 | Syncing in tab B itself | yes, again | Nothing starts (the in-tab flag, as today) |
| 4 | Closed or reloaded while syncing | yes | Syncs (the browser released the lock) |
| 5 | No `navigator.locks` | yes | The in-tab flag only |

### 4.5 STAGE-06.9: a kept edit when the shown line changes

| # | Case | Result |
|---|---|---|
| 1 | Staged pending line with a kept edit; its completed line arrives in a later file | Waits: keep the edit or take the bank's |
| 2 | The same, without a kept edit | Completes as today |
| 3 | The shown line's file is removed; its copy in another file becomes the line; the edit was on the removed copy | Waits, as in 1 |
| 4 | The edit was made for other lines | As today (R5): `choiceFor` drops it (`src/import/keptEdit.ts:38-44`) |

## 5. Design checklist answers (the build: test structure and fixes)

1. **Where the data lives.** The build adds no table and no migration.
   - The zone pin is an environment variable.
   - The coverage report prints and stores nothing.
   - Behaviour-change records are commit messages on `main`.
   - The Playwright baselines are files in `e2e/__screenshots__/`, committed.
   - Among the fixes:
     - the Undo list (TXN-13.8) is page state;
     - the sync lock (SYNC-03.2) is a browser Web Lock;
     - the sync broadcast (TXLIST-17.4) is a message with no data;
     - the device name (SYNC-01.11, SYNC-02.2) stays in localStorage under `moneytracker.sync.` (device-local);
     - GAUGE-02.7 writes only the tag's flag through the existing code.
2. **Sync, hashes, uploads.** Nothing new is stored in the app's database, so nothing new can ride along in a SQLite-blob upload.
   - SYNC-02.4 changes `decideSync` so that a sync merges in cases where it used to upload. It never uploads where it used to merge.
   - STMT-05.8 keeps its note in the staging database, which is never synced.
3. **A reload or a crash.**
   - The Undo list is lost on a reload, as the single toast is today.
   - A Web Lock is released when its tab closes or reloads, so a crashed sync cannot block the next one.
   - The other fixes change no write path.
4. **Two tabs or two devices.** SYNC-03.2 and TXLIST-17.4 are about exactly this (§2.3, §2.4, §4.4).
   - SYNC-02.4 is about two devices sharing a name (§4.2).
   - Playwright covers the two-tab sync once, and the journeys cover one tab.
5. **Files on a phone.** Not applicable: no fix changes how a file arrives or leaves. STMT-05.8 changes what is read from a PDF already dropped.
6. **Offline.** Nothing new needs the network.
   - The not-found page is a route chunk inside `dist`, precached like the others; the postbuild check stays green.
   - RATES-08.4 waits for `online`.
   - The Playwright suite answers the rate sources itself.
7. **Existing features touched:** budgets (GAUGE-02.7, GAUGE-12.1, GAUGE-17.3, PILE-07.4, PILE-08.10), the import (STAGE, MATCH, STMT), sync and Settings (SYNC), the Transactions page (TXLIST, TXN, RATES), the Tags page (TZ-04.7, GAUGE-02.7), the app shell (APP).
   - The test structure touches the gate and `merge-task.sh`, which every later merge runs through.
8. **Departures from CLAUDE.md.**
   - The gate gains the `stories`, `behaviour` and `test-zones-changed` steps, and CLAUDE.md's gate list and "Report what ran" are updated with them.
   - The unit suite no longer runs in the machine's zone.
   - Playwright stays out of the gate and CI for the reasons in §3.6. CLAUDE.md says the e2e suite is not in CI yet, so that is unchanged.
   - No departure from the SQLite, sync or migration rules.
   - No fact about the project's state was inferred.

## 6. Order of work and file collisions

| Group (one agent each) | Fixes or pieces | Files that make it one group |
|---|---|---|
| App | APP-02.2, APP-01.11, APP-08.5, TZ-04.7 | `src/router/index.ts`, `AppSidebar.vue`, `src/startupWork.ts`, `src/main.ts`, `TagsView.vue`, `docs/stories/app.md` |
| Accounts | ACCT-04.2 | `src/stores/accounts.ts` |
| Transactions | TXLIST-07.8, TXLIST-11.7, TXN-13.8, RATES-08.4 | `TransactionsView.vue`, `TransactionFilterBar.vue`, `rowModel.ts`, `useDayRates.ts` |
| Sync | SYNC-03.2, SYNC-02.4, SYNC-01.11, SYNC-02.2, SYNC-01.13, TXLIST-17.4 | `useSyncSettings.ts`, `SettingsView.vue`, `syncOrchestrator.ts`, `src/sync/localState/`, `src/syncRefresh.ts`, `src/startupWork.ts` (the broadcast listener) |
| Budgets, GAUGE | GAUGE-12.1, GAUGE-17.3, GAUGE-02.7 | `src/budgets/engine.ts`, `src/stores/budgets.ts`, `tagHistory.ts`, `TagEditDialog.vue` |
| Budgets, PILE | PILE-07.4, PILE-08.10 | `moveForm.ts`, `MoveDialog`, `CountedRowItem.vue` |
| Import | STAGE-06.9, STAGE-16.10, STMT-05.8, MATCH-14.5, MATCH-14.11 | `memory.ts`, `review.ts`, the readers |
| T1 zones in tests | §3.7 | `vitest*.config.ts`, the six spec files, `src/test-utils/zones.ts` |
| T2 parsers and report | §3.2, §3.3 | `scripts/stories/`, `check-stories.mjs` |
| T3 behaviour check | §3.4 (needs T2) | `scripts/check-behaviour-change.mjs`, `gate.sh`, `merge-task.sh` |
| T4 journeys | §3.5 (after the Accounts group) | `src/test-utils/journey.ts`, `src/journeys/` |
| T5 Playwright | §3.6 (after the App and Sync groups) | `playwright.config.ts`, `e2e/` |
| T6 retitling ACCT and TZ tests | §3.1 (last, after the fixes) | many spec files |

The waves:
The plan runs four waves (its call 13: the retitling of the existing tests needs the fixes' spec files, and the final pass needs a wave of its own):
- **Wave 1:** T1, T2, P1 and every fix group.
- **Wave 2:** T3, the journey helper, F11 (TXLIST-17.4), P2 and G1 (the retitling that does not touch the import's files).
- **Wave 3:** J2, G2 (the retitling that does), R1 (the review) and D1 (the records of §3.8).
- **Wave 4:** the fixes R1 asks for, then a final pass that runs `npm run test:zones -- --all` and `npm run stories:coverage`.

Collision notes:
- `startAppWide()` in `src/startupWork.ts` is created by App and extended by Sync (the broadcast listener): Sync merges after App, or creates it itself if it merges first.
- New files the build creates: `NotFoundView.vue`, `src/composables/selectEscape.ts` and its spec, `src/syncRefresh.ts` and its spec, the shared reader-note module (STMT-05.8), `scripts/stories/catalogue.mjs`, `scripts/stories/testTitles.mjs`, `scripts/story-coverage.mjs`, `scripts/check-behaviour-change.mjs`, `scripts/test-zones.mjs` and their specs, `src/test-utils/zones.ts`, `src/test-utils/journey.ts`, `src/test-utils/__tests__/zonePin.spec.ts`, `src/journeys/`, `e2e/helpers.ts`. Every other path cited here exists at 66b6efd.
- `docs/stories/budget-gauges.md`'s "Gaps and conflicts" list is touched by both budget groups. The second to merge rebases.
- Fix tasks do not edit TASKS.md or the coverage snapshots.

## 7. Calls

### 7.1 Calls made (Claude's, minor)

1. APP-02.2: the not-found page's wording, and its Button to Transactions.
2. APP-08.5: one document-level capture listener rather than a Select wrapper used in about 20 places.
3. TXLIST-17.4: a `BroadcastChannel` for other tabs after a merge only; other tabs' own writes stay out of scope.
4. SYNC-02.4: detect at sync time from the last-known state and warn; no refusal in Settings.
5. SYNC-01.11 and SYNC-03.2: the wording of the two messages.
6. SYNC-02.2: an empty name puts the stored name back.
7. STAGE-06.9: wait, rather than carry the edit's fields over.
8. STMT-05.8: the optional fields are the PDF's fee, original amount and balance, and the savings Balance.
9. PILE-07.4: "holds" means the giving period's available amount as its gauge shows it.
10. The journey helper uses no new dependency.
11. Existing tests get IDs in ACCT and TZ first, and elsewhere when a task touches them.
12. The gate gains `stories` and `test-zones-changed`.
13. Playwright stays out of the gate for now; it runs on port 4317 over `vite preview`, with fixtures typed through the UI.
14. Rows 6, 10 and the `return` rule of §4.1.
15. The coverage snapshots are left alone by the fix tasks.
16. GAUGE-12.1: a group total needs a named period, as the rule says. The code also gave one to budgets with no named period, and its intent was not recorded.
17. `startAppWide()` holds the app-wide wiring, so `src/main.ts` and the journeys share it.

### 7.2 Open calls for Pavel

None for this build. Every fix follows its rule or a call already recorded in `docs/stories/`, and the test structure is his "Go as you see fit". The open questions of the parked work are in §8.5. They are for the later build and block nothing here.

## 8. Parked (Pavel, 2026-12-10): after the test framework and the fixes

Pavel: "As for the new stuff: you are right, let's put it on hold for now. Let's do the test framework and other things – and then add new features and improvements." The designs below are precise enough for a later build to plan from. Its checklist answers are to be written then.

Note, 2026-12-10: [the part 2 plan](2026-12-10-stories-build-part2-plan.md) builds §8.1, §8.2, the restores of §8.3 and §8.4. The sync history page of §8.3 stays parked (decisions record, "part 2 of the build").

Note, 2026-12-12: part 2 of the stories build built §8.1 (the home zone: `synced_settings`, migration 011), §8.2 (the zone picker), the restores of §8.3 (`repairTags` for merchants, places and journeys, `repairAccounts`, plus A6's `repairMoves`) and all of §8.4 (BUDGET-05.9, TAGS-11.9, MATCH-10.8, MATCH-12.14, PERIOD-13.5, PILE-08.9). Still parked: the sync history page of §8.3.

### 8.1 Home time zone

Pavel: "add a new selector in the settings page like "home timezone", do not hardcode Berlin".

- **Storage:**
  - The base currency is stored in the SQLite `settings` table under `money.baseCurrency`, through `settingsKey` (`src/stores/moneySettings.ts:9-11,26,40`). The table is device-local and never synced (`src/sync/syncTables.ts:29`).
  - The home zone is stored the same way, under `time.homeZone`, by a new `useTimeSettingsStore` with `homeZone`, `hydrate` and `setHomeZone`. It is hydrated in `src/main.ts` beside the money settings.
  - A value `Intl` cannot use is ignored with a warning, as the money store does.
  - When unset, the home zone is the device's zone (`deviceZone()`, `src/format/date.ts:221`).
  - Note, 2026-12-10 (Pavel: "Hmm. Let's make this setting synced, then."): the home zone is **synced**, not stored in the device-local `settings` table. It lives in a new synced table, `synced_settings` (migration 011), under the key `time.homeZone`; its row's id is name-based, so two devices write one row and the later change wins. Unset, each device uses its own zone, and a cleared setting is a tombstone. `useTimeSettingsStore` reads it from there. The table, its sync paths and its checklist answers are in [the part 2 plan](2026-12-10-stories-build-part2-plan.md), Task S1.
  - Note, 2026-12-10, pre-flight (Pavel: "Make it unclearable?"; "Fall back to UTC+0 by default, I think. Or to the timezone of the first device that initialized the github repo, actually."): the home zone **cannot be cleared**, only changed to another zone, so "a cleared setting is a tombstone" above no longer applies: the app never writes a tombstone or a null value for it, and the merge's "a delete wins" rule never meets it. While no home zone exists, each device uses its own zone, or `Etc/UTC` when it cannot tell its zone. The first sync that uploads to a remote holding no home zone writes that device's zone as the home zone (a seed, stamped at the epoch, so any pick wins over it; two racing seeds settle on one by the merge's tie rule). Part 2 plan, Task S1 (the seed) and Task Z1 (its wiring into Settings' sync).
- **Settings:** a "Home time zone" control beside the base currency (`src/components/BaseCurrencySetting.vue`), using the shared zone picker (§8.2).
- **The hard-coded `Europe/Berlin` in app code.** `grep -rn "Europe/Berlin" src`, without tests, gives 18 lines:
  - **One functional literal:** `DEFAULT_ZONE` (`src/import/keys.ts:47`). Its uses change as follows.
    - `chooseZone` (`src/import/keys.ts:977-999`) takes the fallback as a parameter instead of `DEFAULT_ZONE`.
    - `zoneOf` (`src/stores/importReview.ts:1201-1235`, uses at `:1204,1208,1218`) passes the home zone. It is the statement zone's fallback, the first candidate, and the zone the lines are first read in.
    - `draftInputOf`'s fallback (`src/stores/importReview.ts:2160`) becomes the home zone.
    - `DEFAULT_ZONE` is removed.
  - **Dev-only demo data:** `src/transactions/demoData.ts:36,39,321,337,354,427,585,590,609,758` stays as it is (call). It is an invented story of Berlin, Tbilisi and Almaty, loaded only in DEV builds.
  - **Comments:** `src/stores/importReview.ts:1196,1198,1199`, `src/import/keys.ts:55`, `src/components/import/waitWords.ts:37`, `src/format/date.ts:220` and `src/db/LocalMoment.ts:6` are reworded where they state the fallback.
  - The PDF and savings readers carry no zone of their own. `zoneOf` gives every non-CSV file the fallback (`src/stores/importReview.ts:1205`).
  - Tests keep Europe/Berlin as their pinned zone.
- **Changing the home zone:**
  - It never rewrites stored rows.
  - Files already staged on the Import page keep the zone stored with them, which `ImportFileList`'s Change sets through `store.setZone` (`src/components/import/ImportFileList.vue:152-157`). Only files dropped afterwards take the new fallback.
  - New transactions and corrections default to the device's zone, not the home zone (Pavel's pick C for TZ-01.5).

### 8.2 Zone picker

Pavel: "With a location (like Europe/Moscow), and with the most frequently used locations on top of the select. Or with a manual override like "UTC+3", with no location specified."

- **One shared `ZonePicker.vue`** in `src/components/` (call: the name). It is used by:
  - the transaction dialog's time field (`src/components/transactions/dialog/WhenField.vue`, which today only names a saved zone, `:117-119`);
  - the balance correction form (`src/components/transactions/CorrectionDialog.vue`, which uses `deviceZone()` at `:67,104`);
  - Settings' home zone;
  - the import file list's zone choice, whose filtered `Select` over `zonesFor(file)` it replaces (`src/components/import/ImportFileList.vue:31-34,196-203`).
- **Options, in order:**
  1. "This device's zone".
  2. The frequent zones: the top 5 zones of live transactions by count. This needs a new `TransactionsRepository` query grouping live rows by `transaction_at_zone`. The home zone and the device's zone are always included.
  3. Every IANA zone of `Intl.supportedValuesOf('timeZone')`, with its city and current offset. The search matches city, region or offset.
  4. Whole-hour offsets "UTC−12 … UTC+14", stored as `Etc/GMT∓h`. IANA inverts the sign: "UTC+3" is stored as `Etc/GMT-3`. Only whole hours are offered; half-hour zones are reached by location.
- **Checked for `Etc/GMT-3`:**
  - `Intl` formats it as `GMT+03:00` (Node, 10 Dec), so `offsetMinutes` (`src/db/LocalMoment.ts:25-37`) and `momentAt` handle it.
  - `Intl.supportedValuesOf('timeZone')` does not list `Etc/GMT*` (checked: 418 zones, `Etc/GMT-3` absent), so the picker adds them itself.
  - **Needs care:** `zoneNote` (`src/transactions/entryInput.ts:90-99`) and `zoneCity` (`src/components/import/waitWords.ts:38-40`) take the last path segment, so they would write "GMT-3 time (UTC+3)" and "GMT-3". Both move to one shared `zoneName(zone)` that writes "UTC+3" for `Etc/GMT∓h` and the city otherwise.
  - The import's `tz-lookup` (`src/import/zones.ts`) returns location zones and is unaffected.
- **Defaults:**
  - A new entry defaults to the device's zone, drawn as derived with its source ("This device's zone") on hover. Picking a zone makes it typed.
  - There is no reset button (Pavel's dialog exception of 2026-11-03); "This device's zone" sits at the top of the list instead.
  - On an edit, picking another zone keeps the typed wall clock and moves the instant.
  - Note, 2026-12-10, pre-flight: the part 2 plan (Task Z2, "The save path", call 26) extends this to times the user did not type. A `now`, `bank` or `receipt` time keeps its instant and its source; a typed or unknown one keeps its wall clock and is stamped `typed`; a date only keeps its day and `date`. An edit that changes only the zone is saved.
- **No migration:** zones stay in `transaction_at_zone` (`src/db/migrations/002_domain_schema.ts:160`) and `corrected_at_zone` (`src/db/migrations/009_balance_corrections.ts:25`).

### 8.3 Sync history and restores

Pavel: "I'd say we need to create a sync history page that will have local conflicts (or lack of them) listed. Such scenarios as "something was deleted and then recovered" will go on this page – and we'll add a small red dot as in "you've got unread messages""

- **What the sync reports today:**
  - `runSync` returns `{ decision, conflicts, uploaded }` (`src/sync/types.ts:67-71`). Each conflict has a table, a key, both sides' rows, the winner and a resolution, including `loop-undone` and `delete-undone` from `repairTags` (`src/sync/types.ts:35-57`).
  - Settings keeps only the count (`LastSyncOutcome`, `src/views/useSyncSettings.ts:51-56`) in a per-instance ref (`:103`), lost on leaving the page.
  - Whether a merge ran without a base is decided inside `changeDetectorFor` (`src/sync/syncOrchestrator.ts:43-54`) and not reported.
- **Storage (call): a device-local table `sync_history`** in the app's database, added by a new migration 011 (note, 2026-12-12: migration 011 is `synced_settings`, built in part 2; sync history takes the next free number when built). It is never in `SYNC_TABLES` or `SYNC_COLUMNS`, so it is never merged, hashed or exported to GitHub's CSV files.
  - A SQLite-blob upload copies the whole database through `VACUUM INTO` (`src/sync/sqliteBlobCodec.ts:47`). The table rides along there, as `settings` and `sync_base` already do, and is never read from a downloaded remote: the merge reads `SYNC_TABLES` only (`src/sync/mergeEngine.ts:140`).
  - localStorage was rejected for this: the losing rows can be large, and it holds about 5 MB.
- **One entry holds:**
  - `id` (UUIDv7);
  - `at_utc`, the provider kind and the remote id;
  - the outcome: the decision, `aborted-app-outdated` or `error`, with its text;
  - `uploaded`;
  - counts: rows merged per table and conflicts;
  - the conflicts, as JSON: table, key, resolution, winner, and the losing side's values, with `DERIVED_COLUMNS` stripped (TASKS "Known defects": the accounts snapshot's cached balance);
  - the repairs, including the restores below;
  - the flags `without_base`, `remote_went_back` (the remote's `uploadedAtUtc` earlier than the last-known state's) and `name_clash` (§4.2).
  - This absorbs SYNC-10.3, SYNC-10.4 and SYNC-06.8, the summary's notes.
- **Retention:** the latest 100 entries (call).
- **The page:**
  - route `/settings/sync-history`, linked from Settings' "Last sync (this device)" block (`src/views/SettingsView.vue:407-409`);
  - newest first: quiet syncs are one line each, while entries with conflicts or repairs open to show each row's winner and loser.
- **The unread rule:**
  - An entry with conflicts, repairs, a flag or an error is unread until the page is opened.
  - Opening the page sets the read marker, which is per device in localStorage under the `moneytracker.sync.` prefix, to the newest entry's `at_utc`.
  - While anything is unread, a small red dot shows on the Settings item of the navigation (phone and PC) and on the link.
  - Other tabs follow the `storage` event.
- **Restores (ACCT-11.6, TAGS-07.7, Pavel's pick A).** A merchant, place or journey that a live transaction still references after the table merges is restored.
  - Step 2 of `repairTags` (`src/sync/repairTags.ts:45-51,148`) widens from categories (`deletedCategoriesInUse`, `src/db/tagReferences.ts:366`) to these kinds too, read through `transactions.merchant_id`, `location_id` and `journey_id` (`src/db/migrations/002_domain_schema.ts:173,176,177`).
  - Accounts get a new `repairAccounts(tx, before)`, run right after `repairTags` in `mergeDatabases` (`src/sync/mergeEngine.ts:145`) and before `recalculateBalances` (`:148`). It restores a deleted account that a live transaction (`account_id__from` or `__to`) or a live balance correction (`account_id`) references.
  - **Convergence (CLAUDE.md, "Repairs must make the devices converge"):** a restore takes the row as the side where it was live had it, stamped one millisecond after its delete or at the row's own time when that is later. That is the categories' rule, so every device writes the same row.
  - Each restore is returned as a `delete-undone` conflict and becomes a history entry ("Cash AMD was deleted on another device and restored: 2 transactions use it").
  - Note, 2026-12-10, pre-flight (restores): only a reference the deleting device had not seen restores. The repair compares the merged references with the live references the side holding the tombstone had before the merge. A merchant, place or journey deleted with its uses in view stays deleted (TAGS-07.1, TAGS-07.2), and rows 9–10 below follow that rule. See the part 2 plan, Task A4.

| # | Restores case | After the sync |
|---|---|---|
| 1 | An account deleted on A; B, offline, records 2 expenses on it | Restored on both; the expenses count in its balance; one entry, on the device whose merge restores it (part 2, call 1; the history page itself stays parked) |
| 2 | An account deleted on A, no live transaction or correction uses it | Stays deleted; no entry |
| 3 | An account deleted on A; only a live balance correction on B uses it | Restored |
| 4 | A merchant deleted on A; B records a row with it | Restored, as a merchant |
| 5 | A place deleted on A; B's row uses it | Restored |
| 6 | A journey deleted on A; B's row uses it | Restored |
| 7 | A merchant deleted on A; B's row with it was deleted too | Stays deleted |
| 8 | Both devices sync in either order | Same restored row on both (same stamp); the hashes match |
| 9 | After a restore, A deletes it again (its guards allow), and B adds no row | Stays deleted |
| 10 | After a restore, A deletes it again while B, offline, records another row | Restored again on the next merge, a new entry |
| 11 | A merged merchant (`merged_into_id` set) referenced by B's row | Not restored; the reference moves to the merge target (step 1, as today) |

### 8.4 The improvements from Pavel's answers

- **BUDGET-05.9: ask "rewrite history" whenever a change would alter a closed period of any budget.** His note: "Better to notify the user – but sometimes it is unavoidable." Built 2026-12-10 (part 2, Task A1): rows 1–16 of the part 2 plan's table, plus an unarchive from the period's start (row 17) and Keep history (row 18), the manager's rulings; the floors decide only where a place goes.
  - Today the question floors are the budget's own period that holds today: `placeKeptOnStartMove` and `startPlacePeriod` (`src/stores/budgets.ts:1157,1124`) for a start moved earlier, and `saveNew` (`src/components/budgets/BudgetEditDialog.vue:652`) for a new budget.
  - Build: reuse the before-and-after comparison of `tagEditImpact` (`src/stores/budgets.ts:1925-1937`, `pastDifferences` in `src/budgets/tagHistory.ts`) on a snapshot whose budget versions and arrangements carry the edit, and ask when any closed period differs. The floors are replaced by that comparison.

  | # | Change | Asks? |
  |---|---|---|
  | 1 | A start moved before the budget's own current period | yes (as today) |
  | 2 | A start moved earlier within its own current period; its group keeps money out of a group below, whose shorter budget has a closed period reached by it | yes (new) |
  | 3 | The same, but no closed period below changes | no |
  | 4 | A new budget in a group whose start reaches a closed period of a shorter budget below | yes (new) |
  | 5 | A new budget whose start reaches nothing closed | no |
  | 6 | A change "from the next period" | no (nothing past changes) |

- **TAGS-11.9: a merchant's name finds its stores in the Places filter.**
  - Today `tagMatches` (`src/tags/tree.ts:116`) matches a place's own names. The Merchant dropdown uses `linkFilter`. The link is `location_details.merchant_id` (`src/db/migrations/002_domain_schema.ts:60`).
  - Build: a place also matches when its linked merchant's names match.
  - Ranking (his "Rewe online" note): among siblings in the filtered tree, places matching by their own names come first, then those found through the merchant, each by name.
  - The dropdown stays.
- **MATCH-10.8: a pair with evidence adds to his typed transfer without waiting.** Today `matchPair` (`src/import/match.ts:356-399`) waits with `transfer_suggested` (`:398`).
  - Build: pass the pair's `evidence` (`src/import/pairs.ts:33`) into it. With `identifier` and exactly one near edge, it returns `added(…)`, as a single line with the same evidence does (R1.23).
- **MATCH-12.14: a completed line proposes its pending line within ±60 s.**
  - Today `pairing` in `lookUp` (`src/import/keys.ts:453,659-672`) needs the started moment to the second (`:665`).
  - Build: a third result, `near`, when both lines have a started moment within 60 s, on the same account, product and amount (within `pendingPercent`). It returns `pending_ambiguous` with a new reason, `moment` (`src/import/keys.ts:743-762`), so the line waits with the pending row proposed for his tick, never a silent completion.

  | # | Pending started / completed started | Result |
  |---|---|---|
  | 1 | 07:55:12 / 07:55:12 | completes (sure, as today) |
  | 2 | 07:55:12 / 07:55:40 (28 s) | waits, pending row proposed (`moment`) |
  | 3 | 07:55:12 / 07:56:12 (60 s exactly) | waits, proposed |
  | 4 | 07:55:12 / 07:56:13 (61 s) | new (as today) |
  | 5 | Two pending rows within 60 s, same amount | waits, `several`, no row preselected |
  | 6 | The pending row already completed (`replaced`) | not a candidate |
  | 7 | Within 60 s but another account or amount | new |
  | 8 | The pending row has no started time | by day, as today |

- **PERIOD-13.5, option A: a change saved for the payday applies from an early salary's day, even after a later whole-period restart.** His note: "new limits must apply on the 5-day period from 20th to 25th, and from 25th onwards too."
  - Today `landingOf` (`src/budgets/engine.ts:520`) and `nearestStartIn` (`src/budgets/periods.ts:205`) let the nearer restart take it; the comment at `src/budgets/periods.ts:91-95` leaves it open. Built (part 2, Task A2): option A, and option C for a late-entered salary (Pavel, 2026-12-11).
  - Build: a stored `from` that is an expected payday which an early salary replaced lands on the salary's start, whatever restart comes later (`restartsLanding`, `src/budgets/periods.ts:247`).
  - Test: his example. Payday 25 Nov, salary Fri 20 Nov, 400 € "from the next period" saved for 25 Nov, restart Thu 26 Nov. 400 € applies from 20 Nov.
- **PILE-08.9: WAITING for Pavel's yes.** Note, 2026-12-10: Pavel said yes ("Ah, yes.", decisions record); built by part 2, Task A6.
  - If yes:
    - `transactions.remove` (`src/stores/transactions.ts:80`) soft-deletes the moves whose `spread_of` (`src/db/migrations/008_budgets.ts:74`) is the purchase, in the same database transaction.
    - `restore` (`:85`) brings them back with the row's Undo.
    - An amount change shows a warning with "Redo the spread".
    - No migration.
  - If no: it stays as built, and the rule records his decline.

### 8.5 Open questions for that build (not for now)

- **The home zone is device-local, and line keys depend on the zone a file is read in.** A line's key is frozen once written (`src/import/keys.ts:40-45`). Two devices with different home zones that import the same CSV before syncing could read it in different zones and make two rows for one line.
  - `chooseZone` heals this once either device's rows are synced, since their zones become candidates. (Only from 3 shared lines, as built then; see the note of 2026-12-12.)
  - Before that build, decide: keep the home zone device-local (as Pavel's base currency is) and accept the rare case, or make the import's fallback a synced setting.
  - This is a data call: a duplicate row per line.
  - Note, 2026-12-10: answered. Pavel made the setting synced ("Let's make this setting synced, then."), so once it is set and synced every device reads files in the same zone. One case is left: with no home zone set, each device falls back to its own zone (part 2 plan, "Risks").
  - Note, 2026-12-10, pre-flight: the first upload to a remote without a home zone now seeds it (§8.1), so the case narrows to a second device importing before its first sync.
  - Note, 2026-12-12, final review of part 2 (I1): the healing above held only for a file sharing at least 3 completed lines with the earlier import, and the narrowing missed a case: a change of the synced home zone splits the keys the same way, on any device. A later export sharing 1 or 2 lines with an import read in the earlier zone was read in the new one, and those lines came in again (2 rows per payment). Fixed by the manager's ruling: `chooseZone` takes a zone that fits at least 1 recorded line while none fits the home zone (TZ-11.1, TZ-16.3). Three cases still bring lines in again (TZ-16.6, a `[gap]`): the earlier zone is no candidate (not this device's zone, and no row of the period carries it), a file shares lines with imports read in both zones, or the only shared lines were pending when imported (pending lines do not choose the zone).
  - Note, 2026-12-12: this question is closed. The setting is synced (part 2, S1 and Z1); what stays open is TZ-16.6, a `[gap]` in `docs/stories/time-zones.md`, and Pavel's call on the 1-line rule.
- **PILE-08.9** waits for his yes or no. Note, 2026-12-10: yes (decisions record). Note, 2026-12-12: closed, built in part 2, Task A6.
