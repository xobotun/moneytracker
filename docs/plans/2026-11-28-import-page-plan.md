# Import, part 2: the page — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Draw what the import store gives: the Import page (drop zone, files, the account question, the first-time questions, the review with its groups, boxes and waiting lines, the result after Import with Undo), the transaction dialog reused for an imported line ("Keep for import", "Save now"), a Transactions filter for an import's rows, the Online checkbox of a merchant, and the private-repository note and warning in Settings.

**Architecture:** P1 lays the ground alone: the route and nav item, `ImportView` switching on the store's phase, a component-test harness, the dialog seam, and **shells** of every component another task owns (final props and emits, an empty body), so the next wave's tasks run side by side and each owner fills its own. P13 adds the opening-money correction to P7's result. P11 drives the merged app in a browser and measures a big import. P12 (the PDF crop) is optional and built last. Pages call store actions only; nothing here classifies, guesses or matches.

**Tech Stack:** Vue 3 `<script setup>` + TypeScript, PrimeVue 4 (Aura), Tailwind v4, Pinia, Vitest + Vue Test Utils, the headless Playwright MCP browser.

**Spec:** [2026-11-28-import-design.md](2026-11-28-import-design.md) as revised on 29 Nov 2026 with both review rounds, §5, §9, §11.2, §12, §13 (binding), and the [mockup](2026-11-28-import-mockup.html), boards 1–8, where the design's header does not override it: Pavel's answers override the mockup on the words (Adds to your row, Two separate transactions, Ignore, Default:), outlined secondary buttons, no clickable chips in a row, the dialog's Save now, no fallback category in Import all as is, and pocket balance checks per format. Pavel's words: the [Q&A record](2026-11-28-import-decisions.md), "Review page, round 1" and "Context page, round 2". The store's API is Tasks 19 and 20 of [the engine plan](2026-11-28-import-engine-plan.md) (`src/stores/importReview.ts` as built is the source of truth), its contract `src/import/types.ts`.

## How this plan runs

Pavel (29 Nov 2026): "Subagent driven – and multilayered. `budget-import-brainstormer` will start `budget-import-manager-{1..N}` one by one when these will run out of context (>80% used). And `budget-import-manager-*` will spawn as much subagents in parallel as possible to implement those tasks."

- **Layers, handover, Claude's calls, reports, commits and the gate:** as in the engine plan's "How this plan runs" (one manager at a time; an implementer and a reviewer subagent per task, every task of a wave at once; `.superpowers/sdd/2026-11-28-import/handover-<k>.md` when a manager passes 80 % of its context; "(Claude's call: <call>)" steps built as written unless Pavel has answered since).
- **Waves:**
  - Wave 1: P1, once the engine plan's Task 19 is merged into `import`.
  - Wave 2: P2, P3, P4, P5, P8, P9, P10 at once, beside the engine plan's wave 7; P6 and P7 once the engine plan's Task 20 (Undo) is merged, since both offer Undo.
  - P13 once P7 is merged (it extends P7's result; corrections are merged into `main` already).
  - Wave 3: P11, with the engine plan, wave 2 and P13 merged.
  - Wave 4: P12 (optional, built last).
- **Worktrees:** as in the engine plan (`.claude/worktrees/import-<slug>`, the `node_modules` symlink, never push). Slugs: P1 `page-base`, P2 `page-start`, P3 `page-questions`, P4 `page-review`, P5 `page-wait`, P6 `page-dialog`, P7 `page-result`, P8 `page-rules`, P9 `page-settings`, P10 `page-online`, P11 `page-browser`, P12 `page-crop`, P13 `page-opening`.
- **Ownership:** wave 2's tasks never edit `src/stores/importReview.ts`, `src/import/`, `src/router/index.ts`, `src/stores/layout.ts`, `src/views/ImportView.vue` (one exception: P6 adds the Save-now toast there, since P1 runs before the engine plan's Task 20 brings `undoLast`), the harness, CLAUDE.md or docs, or a shell another task owns. A task that needs more from the store writes it in its report; it may compute from the store's public state in its own module meanwhile.
- **CLAUDE.md:** a task with siblings in its wave gives the exact CLAUDE.md text its facts need, with the section, in its report, and the manager writes it after the wave's merges. A task alone in its wave (P1; later P11 and P12) edits CLAUDE.md itself.
- **UI checks:** a task that draws something looks at it on a phone (390 px) and a PC (1280 px) width, light and dark, in a worktree with a real `npm ci` (Vite cannot serve the wa-sqlite wasm through the symlink), through the headless Playwright MCP (not Pavel's browser), screenshots in `.playwright-mcp/`, with made-up files only. A check that could not run is reported "not run".

## Global Constraints

- **Clickable things look clickable.** Every action is a PrimeVue `Button`. Secondary actions are **outlined** (`outlined` + `severity="secondary"`): "Import all as is", "Ignore selected", "Discard", "Decide" and the file list's actions (Pavel: ""Import all as is" has a border, I like it more. Please apply it to other similar buttons too."). The drop zone and any custom picker have a visible hover state.
- **No clickable parts inside a review row** (Pavel: "let's keep the clickability of subelements in a row to a minimum for now"): the row and its checkbox are the targets; category chips are not buttons. "Decide" is the one Button a waiting row carries (design §9.2).
- **The screen's words are Pavel's:** "Adds to your row", "Default: adds the bank's data to your row at 18:30", "Add to this row", "Use the bank's amount", "Two separate transactions", "Pick one of my rows…", "Combine into one", "Ignore", "Ignore selected", "Ignored earlier". "Join", "Skip", "Import as new" and "If ticked:" never appear on screen.
- **Icon buttons carry a text label where there is room:** `label` plus `:pt="{ label: { class: 'hidden md:inline' } }"`, and an `aria-label` naming the target (`Remove account-statement.csv`).
- **One phone width:** phone is below `md` (768 px); every class that tells phone from PC uses `md:`.
- **Derived values look derived:** a guess is drawn with `DERIVED_CLASS` (`src/components/derived.ts`) and a `title` naming its source ("from 12 earlier REWE.de lines", "rule: ATM → Cash EUR", "merchant name REWE"); what the bank states and what Pavel picks are drawn in normal text (design §10).
- **Transactions look uniform:** a review line is the Transactions page's own row (`TransactionItem`), as a budget's page does (`CountedRowItem.vue`).
- **Every amount goes through `MoneyText`**, so Hide amounts holds; no amount leaks through a `title` or an `aria-label` while amounts are hidden.
- **Nothing is written to synced tables before Import** (design §5); the review lives in the staging database on this device (design §6.3); "Keep for import" writes no transaction, "Save now" writes through the import's own commit path.
- **Refusals** use the app's one pattern for refused saves (`FormRefusal.vue`, `refusedSave.ts`).
- **Exact copy** where this plan, the design or the mockup quotes it (in Pavel's words where the design changed them); any other wording is the builder's.
- **Tests catch the bug:** behaviour through Vue Test Utils over the real store (the harness), not pixels; for a test written after its code, undo the code, see the assertion fail, restore. Never loosen an assertion.

## Review Focus

1. **A reload in the middle of a review** shows the same files, answers, ticks, decisions and kept edits: P4, "the review comes back after a reload with its ticks and decisions".
2. **Shift-click across a folded group or a group filter** ticks only the lines shown between the two boxes: P4, "a Shift range skips lines that are not shown".
3. **A group box over "Waits for you"** ticks the incomplete lines (the way through a first, years-long import) but never a locked one: P4, "a group box ticks incomplete lines and leaves locked ones".
4. **Closing the dialog of an imported line with Escape after an edit** asks "Discard your changes?" and keeps the line as it was: P6, "discarding an edited imported line keeps the staged line".
5. **Hide amounts on** hides every amount of the review, the Decide panel and the result's balance table: P4, P5 and P7, "hides amounts …".

## Component-test recipe (P1 builds it; every task uses it)

`src/components/import/__tests__/harness.ts`, in the shape of `src/components/budgets/__tests__/harness.ts` (its `dbInitMock.ts` reused through `vi.mock('@/db/init', …)`, with the import repositories', balance corrections' and staging database's getters the engine plan's Task 19 added there): a frozen clock at 28 Nov 2026 12:00 Berlin; day-first dates and a 24-hour clock (`setDateTimeDisplay`); a fresh Pinia; a migrated in-memory database, an in-memory staging database (`STAGING_MIGRATIONS`, engine Task 2) and the real repositories; seeded accounts Revolut EUR, Rainy day, Holiday, Joint EUR, Cash EUR (cash) and idbank AMD; categories Food › Groceries, Household, Bank fees, Taxes, Interest, Cash withdrawal, Savings; merchant Rewe (synonym `REWE.de`, default Groceries); the store's answers for fees, tax and cash EUR; then `useImportStore().load()`. `h.ids` holds every id. `h.drop(text, name?)` stages a CSV made with the engine's `csvFixtures.ts`. `h.month()` stages a made-up month that the harness builds itself from `csvFixtures.ts` (the engine plan's Task 21 builds its own, inside its spec), with its parts answered and, recorded first, earlier lines that make Lidl and Yerevan City known: a typed Rewe row −31.20 on 1 Nov 10:05 and its line (adds to your row), Lidl −12.34 known from earlier lines (new), Yerevan City −14.93 with a 0.15 fee, known from an earlier line (new), `nahkauf` −11.99 known nowhere (waits, incomplete), a pocket move of 200.00 (pair), Uber −7.90 on 7 Nov 18:30:20 with typed rows at 18:30:00 and 18:31:05 (waits, ambiguous), Lidl −12.40 on 9 Nov 09:12 with a typed row at 19:40 (waits, same day far), `RevPayment supporting withdrawal` −24.99 (waits, no pocket, locked), a reverted line (dropped). `h.mount(component, { props, path })` mounts with PrimeVue (Aura), the Pinia and a memory router over the app's `routes`, attached to `document.body`.

## File map

| Files | Task | Responsibility |
|---|---|---|
| `src/router/index.ts`, `src/stores/layout.ts`, `src/views/ImportView.vue`, the harness (reusing `src/components/budgets/__tests__/dbInitMock.ts` as the engine plan's Task 19 left it), the dialog seam; shells of every component below; `precache.config.json` (`mustList`) | P1 | Route, nav item, the page by phase; the precache check's required files |
| `src/components/import/{ImportDropZone,ImportFileList,ImportedSoFar,ImportResume}.vue` | P2 | Dropping files, the file list, what each account has imported, the unfinished import |
| `src/components/import/{PartQuestions,ImportPrompts}.vue`, `src/components/accounts/AccountEditDialog.vue` (`preset`, `saved`) | P3 | The account question; the first-time questions |
| `src/components/import/{ReviewHeader,ReviewList,ReviewGroup,ReviewLineRow,ImportActionBar,ImportAllConfirm}.vue`, `src/components/import/selection.ts`, `src/components/transactions/{TransactionItem,TransactionRow,TransactionRowCompact}.vue` (`guessed`) | P4 | The review |
| `src/components/import/{WaitPanel,RowPicker}.vue` | P5 | A waiting line decided in place; "Pick one of my rows…" |
| `src/views/useTransactionDialog.ts`, `src/components/transactions/dialog/{TransactionDialog,DialogFieldsPc,DialogFieldsPhone}.vue`, `useDialogFields.ts`, `src/transactions/draft.ts` (`draftFromInput`), `src/components/import/dialogLine.ts`, `src/views/ImportView.vue` (the Save-now toast only) | P6 (P1 declares the seam) | The dialog for an imported line |
| `src/components/import/ImportResult.vue`, `src/transactions/filter.ts`, `src/views/TransactionsView.vue`, `src/components/transactions/TransactionFilterChips.vue`, `TransactionsRepository.listPage` (`importedAt`) | P7 | After Import, Undo; the Transactions filter for an import's rows |
| `src/components/import/{ImportRulesList,ImportRuleDialog}.vue` | P8 | The rules list |
| `src/views/SettingsView.vue`, `src/sync/GitHubTransport.ts` | P9 | The private-repository note and the public-repository warning |
| `src/components/import/ImportResult.vue` (the correction), `src/stores/transactions.ts` (`convertIncomeToCorrection`), `src/stores/importReview.ts` (`recheckBalances`) | P13 | Opening money becomes a correction |
| `src/components/tags/{TagEditDialog,TagMergeDialog}.vue`, `src/components/tags/{tagForm,mergeForm}.ts` | P10 | A merchant's Online checkbox |

---

### Task P1: Route, nav, the page by phase, harness, shells, the dialog seam

**Files:** as in the file map (`precache.config.json` included); tests `src/router/__tests__/index.spec.ts` (mock `ImportView.vue` like the other views), `src/stores/__tests__/layout.spec.ts`, `src/components/__tests__/navLinks.spec.ts` (its route list gains `/import`), `src/views/__tests__/ImportView.spec.ts`.

**Interfaces:**
- Consumes: `useImportStore` (`phase`, `files`, `review`, `prompts`, `result`, `load`, `addFiles`, `keep`, `saveNow`, `dismissResult`).
- Route `{ path: '/import', name: 'import', meta: { title: 'Import' }, component: () => import('../views/ImportView.vue') }`; nav item `{ label: 'Import', icon: 'pi pi-upload', route: '/import' }`, right after Transactions.
- `ImportView.vue`: `PageTitle` "Import"; `store.load()` on entry; a local `showStart` (true on entry while files are staged and no result shows; false after Continue, a drop or an answer). By phase: `empty` (or `showStart`) → `ImportResume` (when files are staged), `ImportDropZone`, `ImportedSoFar`, `ImportRulesList`; `accounts` → `ImportFileList`, `ImportDropZone` (compact), `PartQuestions`; `review` → `ReviewHeader` (which renders `ImportFileList` itself behind its "Files" toggle, open while the review has no line: "Nothing to review in these files"; the view holds no state for it), `ImportPrompts`, `ReviewList`, `ImportActionBar`; `result` → `ImportResult`, whose `open(ref)` the view routes into the dialog seam like `ReviewList`'s.
- The dialog seam (declared here, filled by P6): `ReviewList`'s `open(ref)` sets the dialog's target `{ mode: 'import', line: dialogLineOf(ref) }`; the dialog's `kept` calls `store.keep`, its `savedNow` calls `store.saveNow`. P1 declares the `import` variant of `DialogTarget` and the `ImportDialogLine` type in `useTransactionDialog.ts` (exactly as in P6; until P6 an import target is treated as closed), the `kept` and `savedNow` emits in `TransactionDialog.vue` (both `[ref: string, edit: KeptEdit, also: { applyToOthers: boolean; always: boolean }]`, the arguments of `store.keep` and `store.saveNow`), and the shell `src/components/import/dialogLine.ts` with `dialogLineOf(ref: string): ImportDialogLine | null` (null until P6).
- Shells (final props and emits):
  ```ts
  ImportDropZone: props { compact?: boolean }; emits { dropped: [files: File[]] }
  ImportFileList: props { files: StagedFileView[] }
  ImportedSoFar: props {}
  ImportResume: props { waiting: number; period: string | null }; emits { continue: [] }
  PartQuestions: props { files: StagedFileView[] }; emits { done: []; cancel: [] }
  ImportPrompts: props { prompts: PromptKey[] }
  ReviewHeader: props { review: Review; files: StagedFileView[] }; emits { addFiles: []; discarded: [] }
  ReviewList: props { review: Review }; emits { open: [ref: string] }
  ImportActionBar: props { review: Review }
  WaitPanel: props { line: ReviewLine }; emits { close: [] }
  RowPicker: props { refs: string[] }; emits { picked: [transactionId: UUID]; close: [] } // "Pick one of my rows…" for one line or a selection of one account
  ImportResult: props { result: CommitResult }; emits { review: []; more: []; open: [ref: string] } // open: a line still waiting, into the dialog
  ImportRulesList: props {}
  ```
- The precache check (engine Task 5): with the route the app's build now reaches `pdfText.ts` and `zones.ts`, so P1 fills `precache.config.json`'s `mustList` with the pdf.js chunk (`assets/pdfjs-*.js`), the worker (`*pdf.worker*.mjs`) and the `tz` chunk (`assets/tz-*.js`), and its gate proves them listed.
- [ ] **Step 1: Write the failing tests.** index.spec "has the Import page"; layout.spec "lists Import right after Transactions" (`navItems[1]`); ImportView.spec: "shows the drop zone with nothing staged"; "asks for the accounts after a drop"; "offers to continue an unfinished review" (`h.month()` before mount → `ImportResume`; the shell's `continue` emitted with `vm.$emit` → `ReviewList`); "lists an unrecognised file in the review's file list" (asserted on the shells' props: `ReviewHeader`'s `files` holds the unrecognised file, since P2 and P4 fill the bodies later); "routes a waiting line of the result into the dialog" (the `ImportResult` shell's `open` emitted with a ref → the dialog's import target for that ref); "shows the result after Import"; "a kept edit and a Save now reach the store" (`TransactionDialog` stubbed; `kept` and `savedNow` emitted with a ref, an edit and `{ applyToOthers: true, always: false }` → `store.keep` and `store.saveNow` called with them).
- [ ] **Step 2: Run** `npx vitest run src/router/__tests__/index.spec.ts src/stores/__tests__/layout.spec.ts src/components/__tests__/navLinks.spec.ts src/views/__tests__/ImportView.spec.ts`: FAIL.
- [ ] **Step 3: Implement** the route, the nav item, the view, the harness, the seam and the shells with empty bodies.
- [ ] **Step 4: Run** the same: PASS; then the gate: its `npm run build` passes only when `dist/sw.js` lists all three `mustList` patterns. See it catch the bug once: with the `/import` route left out, the build fails naming the worker's pattern; restore the route.
- [ ] **Step 5: Commit** `git add src precache.config.json && git commit -m "feat(import): the Import page's route, nav item and shells"`

### Task P2: Dropping files, the file list, what was imported so far (boards 1, 2)

**Files:** `ImportDropZone.vue`, `ImportFileList.vue`, `ImportedSoFar.vue`, `ImportResume.vue` and their specs.

**Interfaces:**
- Consumes: the shells (P1); `useImportStore` (`files` with `missing_pockets`, `importedSoFar`, `addFiles`, `removeFile`, `setZone`); `useAccountsStore().accounts`; `formatDayHeader`, `formatMoment`.

- The drop zone takes one file or many by drag and drop; clicking it opens the file dialog with several files selectable (`<input type="file" multiple accept=".csv,.pdf,text/csv,application/pdf">`, visually hidden). It holds a visible `Button` "Choose files", its border turns green with the pointer over it or a drag above it, and it says "Drop statements here" / "or click to choose files: one file or many at once" / "Reads now: Revolut CSV, PDF and savings statements." (compact: "Drop more files here, or click to add"). A file already staged is named under the zone ("<name> is already in this review").
- The file list (board 2): per file its name, its format ("Revolut CSV", "Revolut PDF", "Revolut savings statement", "Not recognised" with the reason), one line of what it brought ("143 lines · 1 Nov – 28 Nov 2026 · Current and Deposit (two pockets)"; a PDF beside its CSV: "Matches the CSV line by line · adds the paid amount and currency for <n> foreign payments (<currencies>)"; a PDF alone: "<n> lines · dates only"), the zone line (`zone_note`, with an outlined "Change" Button opening a zone `Select` over `Intl.supportedValuesOf('timeZone')`, read through the cast `src/format/currency.ts` uses since the app's lib is ES2020, that calls `setZone`), and an outlined Remove (`aria-label` "Remove <name>"). Under the list, one line counts the reverted lines left out and the pending lines that come in now. When a Revolut statement's file has `missing_pockets`, it says so with an outlined "Add files" (the drop zone's picker): "Add your pockets' statements too (Holiday, Rainy day): each pocket's lines and balance are then checked" (design §12, round 2); it never blocks Review.
- Imported so far (board 1): every live account that is not cash, with "up to <day, time>" of its newest recorded line (the time only for a source with times) and its sources ("Revolut CSV + PDF"), else "never imported".
- The resume banner: "An import is not finished" / "<n> lines from <period> still wait for you." / Button "Continue the review".
- [ ] **Step 1: Write the failing tests.** ImportDropZone.spec: "a drop stages every file dropped"; "clicking the zone opens the picker for several files"; "shows the drag-over state". ImportFileList.spec: "names each file, its format and what it brought" (a CSV and its PDF → "Revolut CSV", "Revolut PDF", "Matches the CSV line by line"); "a PDF alone says it has dates only"; "an unrecognised file names the reason"; "asks for the pocket statements missing" (a CSV naming Rainy day and Holiday, no savings statement → the sentence with both names and an Add files Button; with Holiday's statement dropped → only Rainy day); "Remove takes a file's lines out"; "changing the zone keys the file again"; "the file actions are outlined Buttons". ImportedSoFar.spec: "lists what each account imported up to when, and the accounts never imported". ImportResume.spec: "Continue emits continue".
- [ ] **Step 2: Run** `npx vitest run src/components/import/__tests__/ImportDropZone.spec.ts src/components/import/__tests__/ImportFileList.spec.ts src/components/import/__tests__/ImportedSoFar.spec.ts src/components/import/__tests__/ImportResume.spec.ts`: FAIL.
- [ ] **Step 3: Implement** the four components.
- [ ] **Step 4: Run** the same: PASS; then the gate and the UI check (boards 1 and 2).
- [ ] **Step 5: Commit** `git add src/components/import && git commit -m "feat(import): drop files, list them, show what was imported"`

### Task P3: The account question and the first-time questions (board 2, design §11.2)

**Files:** `PartQuestions.vue`, `ImportPrompts.vue` and their specs; `AccountEditDialog.vue` (+ spec): an optional `preset: { name: string; currency: string; is_cash?: boolean } | null` prop and a `saved: [account: Account]` emit.

**Interfaces:**
- Consumes: the shells (P1); `useImportStore` (`files[].parts` with `ranked`, `answerPart`, `removeFile`, `prompts`, `answerPrompt`); `AccountPicker.vue`, `TagPicker.vue` (`src/components/transactions/dialog/`); `AccountEditDialog.vue`; `FormRefusal.vue`.

- A short line opens the question, for someone who does not know the file yet: "This file does not say which of your accounts it belongs to. For each part of it, pick the account in the app; the answers are remembered for the next import."
- Per file, "In the file" / "Account in the app" / "Why": each part's label (`Current · EUR`, `Deposit · "Rainy day"`, `Deposit · lines naming no pocket`, `Savings · "Test"`, a savings statement's pocket) and line count; the account picker lists the part's `ranked` accounts first, each with its reasons ("its lines were imported before", "the file's first balance continues its balance of 31 Oct", "your rule", "the same name"), the top one pre-picked and drawn derived; "New account" opens `AccountEditDialog` with `preset`, and the saved account answers the part; "Ignore these lines" answers `{ ignore: true }` ("Ignored lines are remembered and not offered again."). The part naming no pocket: "Decided line by line in the review". A part the evidence answered shows its answer and source with an outlined "Change".
- Footer: Cancel (removes the files still unanswered) and "Review <n> lines"; pressed while a part has no answer, it refuses with "<part> still needs an account".
- The first-time questions above the review: "Which cash account do ATM withdrawals in <currency> go to?", "Which category do fees go to?", "Which category does withheld tax go to?"; each calls `answerPrompt`, and the lines that needed it unlock.
- [ ] **Step 1: Write the failing tests.** PartQuestions.spec: "asks for each part with its line count"; "lists the ranked accounts first with their reasons, the top one derived"; "New account creates the pocket's account and answers the part"; "Ignore these lines answers ignore"; "Review refuses while a part has no account, naming it"; "Cancel removes the files still unanswered"; "a part the evidence answered shows its source and can be changed". ImportPrompts.spec: "asks for the fee category when a line needs it, and the line unlocks". AccountEditDialog.spec: "fills a new account from the preset and tells who saved".
- [ ] **Step 2: Run** `npx vitest run src/components/import/__tests__/PartQuestions.spec.ts src/components/import/__tests__/ImportPrompts.spec.ts src/components/accounts/__tests__/AccountEditDialog.spec.ts`: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same: PASS; then the gate and the UI check (board 2).
- [ ] **Step 5: Commit** `git add src/components && git commit -m "feat(import): the account and first-time questions"`

### Task P4: The review (boards 3, 6, design §9, §12)

**Files:** `ReviewHeader.vue`, `ReviewList.vue`, `ReviewGroup.vue`, `ReviewLineRow.vue`, `ImportActionBar.vue`, `ImportAllConfirm.vue`, `src/components/import/selection.ts` and their specs; `TransactionItem.vue`, `TransactionRow.vue`, `TransactionRowCompact.vue` (+ specs): an optional `guessed: { title: string | null; category: string | null } | null` prop drawing line 1 and the category chips with `DERIVED_CLASS` and the source as their `title`.

**Interfaces:**
- Consumes: the shells (P1, `RowPicker` and `WaitPanel` among them, filled by P5; `ImportFileList`, filled by P2); `useImportStore` (`review`, `files`, `setTicked`, `importSelected`, `importAllAsIs`, `allAsIsCounts`, `ignoreSelected`, `discard`, `combine`, `uncombine`, `decide`); `TransactionItem`, `MoneyText`, `RowActions` (the `⋯` menu), `useIsPhone`.
- Produces: `selection.ts`: `rangeRefs(shown: readonly string[], from: string, to: string): string[]`; `groupState(lines: readonly ReviewLine[]): 'all' | 'some' | 'none'` (locked and not offered lines left out; incomplete lines in); `guessWords(source: GuessSource, tagsById): string`.

- The header (board 3): the files in one line ("Revolut CSV + PDF · 1–28 Nov · 143 lines"), "Files" (the header renders `ImportFileList` itself under this toggle, open while the review has no line), Add files, Discard (outlined; asks "Discard this review? Nothing is recorded, and a later import offers these lines again."), and the balances before Import, one per balance group ("Revolut EUR: the file continues your balance of 31 Oct", "Rainy day + Holiday: differs by 12.40 €").
- A group filter (`SelectButton`): All, Waits for you, New, Transfer pairs, Completes a pending one, Adds to your row, Seen before, Dropped, with counts; board 6's short labels on a phone. Under it (PC): "Click a line to edit it · Shift-click a box to select a range".
- Groups in `GROUP_ORDER`, each with its title, count, a line of explanation and a group box; Waits, New, Transfer pairs and Completes open, Adds to your row, Seen before and Dropped folded with "Unfold"; the first 50 rows and "Show all <n>". Seen before names "Ignored earlier" and "its transaction was deleted" on its rows.
- A row: a box, then `TransactionItem` with the line's `preview` (or, for an incomplete line, its preview with no category chip and "No category yet" in the note), `guessed`, and its `note` slot: the bank's text and account, `why` (amber Waits, blue Adds, violet Completes), for a waiting line "Default: <default_text>" and an outlined "Decide" (opens `WaitPanel` under the row; when the panel emits `close`, the row gives the focus back to Decide). A row with `highlight` (Pavel's amount differs by more than the fee explains, design §9.3) is drawn highlighted: an amber left border and its two amounts side by side in the note. A combined row shows "<n> lines combined" and its lines' texts, and an outlined "Split up" in its note's place of Decide (`uncombine`). No other part of the row is a Button: clicking the row opens the dialog (`open(ref)`); a Seen or Dropped row opens nothing.
- Boxes: a click ticks one; Shift + click ticks or unticks the range over the rows shown (`rangeRefs`); a group box ticks its offered rows, incomplete ones included; a locked box is disabled ("Pick one of the choices first") and no range or group box ticks it. On a phone, long-press a row (500 ms), then long-press another: the rows between are selected.
- The action bar (sticky, board 3): "<n> selected" and its breakdown ("3 new, 1 pending completion, 88 adding to your rows"), "“Import all as is” takes the <n> lines that are complete and don't wait; the <m> that wait stay here unless ticked", Ignore selected and Import all as is (outlined), Import selected (primary); with two or more lines of one account selected, "Combine into one" (outlined; `combine`) and, with lines of one account selected, "Pick one of my rows…" (outlined; opens `RowPicker` for the selection, design §9.8; on its `picked`, the bar calls `combine(refs)`, then `decide(refs[0], { kind: 'pick', transaction_id })`, as the engine plan's Task 19 states). Lines of several accounts selected: both are disabled with the title "Select lines of one account". The phone's bottom bar (board 6): the count, a `⋯` Menu (Import all as is, Ignore selected, Discard) and "Import <n>". Import all as is asks `ImportAllConfirm` first ("Import <total> lines as they are? <waitingLeft> lines that wait, <incompleteLeft> of them missing a category, stay here unless ticked."). A failed action shows its error in the bar.
- [ ] **Step 1: Write the failing tests** (over `h.month()`). ReviewList.spec: "draws the groups in order, the last three folded, in Pavel's words" (titles; no text "Join", "Skip", "Import as new" or "If ticked" anywhere; a waiting row says "Default: …"); "a row is the Transactions row with its guesses faint and their source on hover"; "an incomplete line shows no category and waits"; "no part of a row but the row and its box is clickable" (the row's chips are not Buttons; Decide is the only Button inside a waiting row); "a click ticks one box, Shift + click the range"; "a Shift range skips lines that are not shown"; "a group box ticks incomplete lines and leaves locked ones" (Waits' box → Uber, Lidl and `nahkauf` ticked, `RevPayment` not); "long-press, then long-press another, selects the range on a phone"; "the review comes back after a reload with its ticks and decisions"; "hides amounts in the rows and the bar"; "Decide gets the focus back when the panel closes" (`WaitPanel` stubbed to emit `close`). ImportActionBar.spec: "Import all as is asks with the counts first" (4 complete rows; 4 waiting, 1 of them incomplete); "Import selected imports the ticked lines and shows the result"; "Ignore selected moves the lines to Seen before as Ignored earlier"; "Combine into one makes three taxi lines one row, and Split up undoes it" (three lines of idbank AMD → one row of their sum; lines of two accounts → the Button disabled); "Pick one of my rows for a selection adds them all to the row picked" (`RowPicker` stubbed to emit `picked` → the lines combined, the pick decided on the first); "a highlighted row shows both amounts"; "Discard asks, then empties the review"; "the secondary actions are outlined Buttons". selection.spec: `rangeRefs` either way; `groupState`. TransactionRow.spec: "draws guessed parts faint with their source".
- [ ] **Step 2: Run** `npx vitest run src/components/import/__tests__ src/components/transactions/__tests__`: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same: PASS; then the gate and the UI check (boards 3 and 6; 1,600 made-up lines: scrolling, a Shift range and Unfold stay quick).
- [ ] **Step 5: Commit** `git add src/components && git commit -m "feat(import): the review"`

### Task P5: A waiting line, decided in place (board 4, design §9.2)

**Files:** `WaitPanel.vue`, `RowPicker.vue` and their specs.

**Interfaces:**
- Consumes: the `WaitPanel` and `RowPicker` shells; `ReviewLine` (`reason`, `why`, `candidates`, `choices`, `preselected`, `highlight`); `useImportStore` (`staged`, `review`, `decide`); `pickableFor` (rows of the lines' account within `PICK_DAYS` of their days); `TransactionItem`; `MoneyText`.

- Under the row, framed in amber: "Why it waits: <why>."; "From the statement: <type> · "<text>" · started <day time> (<zone> time) · completed <day time> · <amount> · fee <fee>" (a dated line: "booked <day>"); the candidate rows, each with its time, label, account, category, "typed by you" or "time typed as now", its gap ("20 s from the bank's time", "exactly one hour off") and "Add to this row"; then one Button per remaining choice in `choices` order: "Use the bank's amount", "Two separate transactions", "Pick one of my rows…" (opens `RowPicker`), "Ignore" (a line naming no pocket has it only when its file answered a pocket: the panel shows the `choices` the review gives), one per pocket or account for a line naming none, "Same money: make it one transfer" (a transfer between banks or a lone first leg), "Update it" / "Keep mine", "Delete it" / "Keep it" ("Keep it" decides `{ kind: 'ignore' }`: the reverted line is recorded as ignored, so a later statement does not offer it again). The `preselected` choice is the primary Button (the till an hour off). Under Ignore: "Ignore is remembered: a later statement with this line will not offer it again." A choice calls `decide`; the panel closes, the line moves to its group, ticked. Escape and Close emit `close`; the row (P4) gives the focus back to Decide.
- [ ] **Step 1: Write the failing tests.** "names why it waits and the statement's line"; "adds to the row picked" (the 18:31:05 Uber row → `{ kind: 'add', transaction_id, use_bank_amount: false }`; the line under Adds to your row, ticked); "uses the bank's amount when asked"; "keeps two separate transactions" (Lidl → New, ticked); "ignores" (→ Seen before, "Ignored by you", ticked); "picks a pocket and unlocks the box"; "puts the preselected choice first for a till an hour off"; "makes a lone first leg one transfer"; "Pick one of my rows shows the correction before it is chosen" (Pavel's row −18.30 at 15:30, three hours and 1.7 % from the line → the picker lists it; choosing it shows "−18.30 € → −18.62 €, 15:30 → 18:31" and decides `{ kind: 'pick', transaction_id }`); "the picker reaches beyond the automatic windows" (a row 9 days away is listed; one 15 days away is not); "closes on Escape and on Close" (`close` emitted); "hides amounts".
- `RowPicker`: Pavel's rows of the account around the line's day (`PICK_DAYS`), newest first, each as the Transactions row with its gap from the bank's line ("3 h from the bank's time, 1.7 % in euros"); choosing one shows what the bank's line will change on it (its amount and time; "nothing of yours changes" otherwise) and "Use this row" confirms, emitting `picked`. For one line, the panel then decides `{ kind: 'pick', transaction_id }`. For a selection of several lines (P4's action bar) the change shown is their sum, and on `picked` the bar combines them and decides the pick on the first (P4; the engine plan's Task 19).
- [ ] **Step 2: Run** `npx vitest run src/components/import/__tests__/WaitPanel.spec.ts src/components/import/__tests__/RowPicker.spec.ts`: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same: PASS; then the gate and the UI check (board 4; the phone's "Tap to decide").
- [ ] **Step 5: Commit** `git add src/components/import && git commit -m "feat(import): decide a waiting line in place; pick one of my rows"`

### Task P6: The transaction dialog for an imported line (board 5, design §12)

**Files:** `src/transactions/draft.ts` (+ spec), `src/views/useTransactionDialog.ts` (+ spec), `TransactionDialog.vue`, `DialogFieldsPc.vue`, `DialogFieldsPhone.vue`, `useDialogFields.ts` (+ `TransactionDialog.spec.ts`), `src/components/import/dialogLine.ts` (+ spec), `src/views/ImportView.vue` (+ `ImportView.spec.ts`; the Save-now toast only, the one wave-2 edit of that file).

**Interfaces:**
- Consumes: `KeptEdit`, `ReviewLine`, `Guess` (contract); `useImportStore` (`review`, `staged`, `saveNow`, `undoLast`, `canUndo`); `toCreate`, `resolveDraft`; the seam P1 declared. Starts once the engine plan's Task 20 is merged.
- Produces:
  ```ts
  export function draftFromInput(input: TransactionCreateInput): TransactionDraft // an edit draft; draftFromTransaction(t) becomes draftFromInput(t)
  export type DialogTarget = { mode: 'new'; kind: TransactionKind } | { mode: 'edit'; id: UUID } | { mode: 'import'; line: ImportDialogLine }
  export interface ImportDialogLine {
    ref: string; input: TransactionCreateInput; newTags: NewTagInput[]
    hints: Partial<Record<'account' | 'amount' | 'merchant' | 'category' | 'when', { text: string; guessed: boolean; value: unknown }>>
    raw: string; sameText: number; textLabel: string; accountLabel: string
    newMerchant: string | null // "Create merchant "nahkauf"" offered under the merchant field
  }
  keep(): Promise<KeptEdit> // the composable: the draft as toCreate resolves it; writes nothing; refuses while blocked
  ```
- With an import target: titled "Edit imported line", the account and the moment under the title; no Delete; in place of Save, two primary Buttons, "Keep for import" (emits `kept`) and "Save now" (emits `savedNow`, the view calls `store.saveNow`: this one line is imported at once, the dialog closes, a toast says "Imported <title>" with Undo while `canUndo`; P6 adds that `UndoToast` to `ImportView.vue`, its Undo calling `store.undoLast`, since P1 ran before the engine plan's Task 20 brought `undoLast`); the raw line below the fields, read-only; "Create merchant "<name>"" as an unticked checkbox under the merchant field when `newMerchant` is set (a review row has no clickable parts, so the offer lives here); "Apply to the <n> other "<text>" lines in this import" (ticked, shown while `sameText` > 0); "Always use this for "<text>" on <account> (a rule, ahead of the guesses)" (unticked); the footer note "“Keep for import” waits for Import on the page; “Save now” imports this line at once". An edit draft asks for no position and offers no journey; "Discard your changes?" compares with the draft it opened with. A hint shows under its field; a guessed value is drawn derived while it equals `hints[field].value`.
- `dialogLineOf(ref)`: the line's kept edit, else its preview; hints from its `guess` and the statement; `raw` from `store.staged`; `sameText` from the review lines with the same `key.text_match`; `newMerchant` from `guess.new_merchant`.
- [ ] **Step 1: Write the failing tests.** draft.spec "a create input opens as an edit draft with every field typed". dialogLine.spec "builds the dialog's line from a review line". TransactionDialog.spec: "an imported line opens titled Edit imported line with Keep for import and Save now"; "Keep for import writes no transaction and gives the edit back"; "Save now imports the line at once" (its transaction exists; the other lines stay staged); ImportView.spec "Save now shows a toast with Undo, and Undo stages the line again"; "offers to create the new merchant, unticked"; "a guess is faint until changed"; "shows the statement's line"; "Apply to others is ticked and Always is not"; "discarding an edited imported line keeps the staged line"; "asks for no position on an imported line".
- [ ] **Step 2: Run** `npx vitest run src/transactions/__tests__/draft.spec.ts src/components/import/__tests__/dialogLine.spec.ts src/views/__tests__/useTransactionDialog.spec.ts src/components/transactions/dialog/__tests__/TransactionDialog.spec.ts src/views/__tests__/ImportView.spec.ts`: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same: PASS; then the gate and the UI check (board 5, phone and PC).
- [ ] **Step 5: Commit** `git add src && git commit -m "feat(import): edit an imported line in the transaction dialog"`

### Task P7: After Import, Undo, and the Transactions filter for an import (board 7, design §9.6)

Starts once the engine plan's Task 20 is merged (as P6 does).

**Files:** `ImportResult.vue` (+ spec); `src/transactions/filter.ts`, `TransactionsView.vue`, `TransactionFilterChips.vue`, `TransactionsRepository.listPage` (+ their specs).

**Interfaces:**
- Consumes: the `ImportResult` shell (its `open(ref)` emit, which `ImportView` routes into the dialog, P1); `CommitResult` (`stamp`, `lines`, `files`, `created`, `pairs`, `added`, `completed`, `ignored`, `not_again`, `still_waiting`, `after` with each check's `waiting`, `ignored`, `unmatched_rows`, `probable_opening`); `useImportStore` (`undoLast`, `canUndo`, `undoBlocked`, `staged`); `MoneyText`.
- Produces: `ListFilterState.importedAt: string | null` (URL `imported=`); `TransactionListFilter.importedAt?: string`.

- The result: "Imported <lines> lines from <files> files"; one line per outcome ("<n> new transactions", "<n> transfers between your own accounts", "<n> rows you typed got the bank's data; nothing of yours changed", "<n> pending rows updated", "<n> ignored", "<n> not imported again", "<n> still wait for you here; they stay until you decide"); Buttons "Show these <n> in Transactions" (`/transactions?imported=<stamp>`), "Review the <n> that wait", "Import more files", and "Undo this import" (outlined; shown while `canUndo`, else `undoBlocked`'s sentence; `undoLast` sets `result` to null, the engine plan's Task 20, so the page shows the review again). "Balances against the statement", one row per balance group (Account / App / Statement): "✓ matches", a difference "differs by <d>: <the lines still waiting>", and with `probable_opening` "This income may be your starting money counted twice, or a row recorded differently:" with a link opening it (`/transactions?edit=<id>`) — it never says the row is wrong. Under each row of the table, what did not match in the statement's period (design §11.2, round 2): "Your rows no bank line matched" (`unmatched_rows`, each opening in the transaction dialog), "Lines still waiting" (`waiting`, each emitting `open(ref)`, which opens the imported line's dialog) and "Lines you ignored" (`ignored`: each entry's `text`, `day` and `amount`, which the engine plan's Task 17 puts in `BalanceCheck.ignored`).
- The Transactions page: a chip "From the import of <day, time>" that clears the `imported` parameter; the repository selects rows whose live import lines carry that stamp.
- [ ] **Step 1: Write the failing tests.** ImportResult.spec: "words what the import did"; "Show these opens the Transactions list filtered to the import"; "Undo takes the import back and returns to the review" (`undoLast` called; the review shows the lines again); "says why Undo is gone once a row changed"; "explains a difference by the waiting lines"; "links a possible starting income without calling it wrong"; "lists the rows and lines that did not match" (a typed row with no bank line → under "Your rows no bank line matched", opening its dialog; an ignored line → its text, day and amount; a waiting line → `open` emitted with its ref); "hides amounts in the balance table". filter.spec "reads and writes the imported parameter". TransactionsRepository.list.spec "lists only the rows of one import". TransactionsView.spec "shows the import chip and clears it".
- [ ] **Step 2: Run** `npx vitest run src/components/import/__tests__/ImportResult.spec.ts src/transactions/__tests__/filter.spec.ts src/db/repositories/__tests__/TransactionsRepository.list.spec.ts src/views/__tests__/TransactionsView.spec.ts`: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same: PASS; then the gate and the UI check (board 7, the Transactions chip).
- [ ] **Step 5: Commit** `git add src && git commit -m "feat(import): the result of an import, its Undo, and the Transactions filter"`

### Task P8: The rules list (design §6.2)

**Files:** `ImportRulesList.vue`, `ImportRuleDialog.vue` and their specs.

**Interfaces:**
- Consumes: the `ImportRulesList` shell; `useImportStore` (`rules`, `saveRule`, `removeRule`); `ImportRule`, `ImportRuleInput`; `AccountPicker`, `TagPicker`; `UndoToast.vue`.

- Under "Imported so far", a folded "Rules" section listing each live rule in words: "Revolut CSV · Current · EUR → Revolut EUR", "Revolut CSV · Savings · "Test" → ignored", ""REWE.de" on Revolut EUR → Rewe · Food › Groceries", "Card ****5678 → idbank AMD", "ATM withdrawals in EUR → Cash EUR", "Fees → Bank fees", "Withheld tax → Taxes", "Top-ups from card *1234 → <account>". Each has Edit (`ImportRuleDialog`; Save calls `saveRule`) and Delete (`removeRule`, then an Undo toast). "Add a card or IBAN" (outlined) opens `ImportRuleDialog` for an identifier rule: a masked card or an IBAN and one of Pavel's accounts (Claude's call: identifiers kept as rules; how such a rule is made is this plan's call 3).
- [ ] **Step 1: Write the failing tests.** "lists every rule in words"; "edits a rule's outcome"; "deletes a rule and undoes it"; "adds a card as one of your accounts" (`****5678` → idbank AMD → an `identifier` rule).
- [ ] **Step 2: Run** `npx vitest run src/components/import/__tests__/ImportRulesList.spec.ts src/components/import/__tests__/ImportRuleDialog.spec.ts`: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same: PASS; then the gate and the UI check.
- [ ] **Step 5: Commit** `git add src/components/import && git commit -m "feat(import): list and edit the import rules"`

### Task P9: The repository must be private (board 8, design §13)

**Files:** `src/views/SettingsView.vue`, `src/sync/GitHubTransport.ts` (+ `SettingsView.spec.ts`, `GitHubTransport.spec.ts`).

**Interfaces:**
- Consumes: the GitHub block of `SettingsView.vue` (`gh-repo`, `onValidateGitHub`); `GitHubTransport.validate`.
- Produces: `GitHubTransport.validate(): Promise<{ private: boolean }>` (GitHub's `private` field of `GET /repos/{repo}`).

- Under the Repository field, always (Settings opens with no network call): "Keep this repository private. It holds all your data as plain CSV files, and imports add the bank's lines as they came: names, IBANs, card and ID numbers."
- After a Validate that works, a public repository adds a warning next to "Connected.": "This repository is public: anyone can read your data, the imported bank lines included. Make it private on GitHub."
- [ ] **Step 1: Write the failing tests.** SettingsView.spec "says under the GitHub repository that it should be private" (the exact text after `#gh-repo`'s row) and "warns after Validate when the repository is public"; GitHubTransport.spec "validate tells whether the repository is private" (a stubbed `fetch` answering `{ private: false }`).
- [ ] **Step 2: Run** `npx vitest run src/views/__tests__/SettingsView.spec.ts src/sync/__tests__/GitHubTransport.spec.ts`: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same: PASS; then the gate.
- [ ] **Step 5: Commit** `git add src && git commit -m "feat(settings): the sync repository should be private, and Validate says when it is not"`

### Task P10: A merchant's Online checkbox (design §6.6, §8.4)

**Files:** `src/components/tags/TagEditDialog.vue`, `tagForm.ts`, `TagMergeDialog.vue`, `mergeForm.ts` (+ their specs).

**Interfaces:**
- Consumes: `TagDetailValues.is_online` and the merge's detail conflicts (engine Task 3). Engine Task 3 already touched `tagForm.ts` and `TagMergeDialog.vue` where its type change forced it (the field carried, no checkbox, no words); this task adds the checkbox and the conflict's words on top.

- The Tags page's merchant dialog gains a checkbox beside "Automatic matching": "Online shop (no physical place)"; saved with the merchant's details. The merge dialog names the conflict "Online shop" and offers either side, as for the other merchant fields.
- [ ] **Step 1: Write the failing tests.** TagEditDialog.spec "marks a merchant as an online shop" (tick → `details.is_online` true after Save); TagMergeDialog.spec "asks which side's Online shop to keep".
- [ ] **Step 2: Run** `npx vitest run src/components/tags/__tests__/TagEditDialog.spec.ts src/components/tags/__tests__/TagMergeDialog.spec.ts`: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same: PASS; then the gate and the UI check (the merchant dialog, phone and PC).
- [ ] **Step 5: Commit** `git add src/components/tags && git commit -m "feat(tags): mark a merchant as an online shop"`

### Task P11: The browser pass and the measurement

**Files:** fixes in the page's files only; the numbers go to the report (the manager puts them in TASKS.md "Performance follow-ups").

- [ ] **Step 1:** In a worktree with a real `npm ci`: `npm run build` (the precache check passes), then `npm run dev -- --port <port> --strictPort --force`, the headless Playwright MCP, fresh `moneytracker` and `moneytracker-import` IndexedDB databases (the app's and the staging database). Made-up statement files written by a script in the scratchpad (never committed, never copied from `report-samples/`): a month of a personal account with pockets, its PDF and one pocket's savings statement, an overlapping second export, a joint account's month with the transfers between the two.
- [ ] **Step 2:** Walk boards 1–8 on a PC (1280 px) and a phone (390 px), light and dark: drop each source alone and together, the account question (with New account), the review (groups, boxes, Shift and long-press ranges, Decide with each choice, the dialog with Keep for import, Save now and Apply to others), Import selected, Import all as is (incomplete lines stay), the result, Undo, Show these in Transactions, a reload mid-review, the second export and the PDF after its CSV (nothing doubled), Discard, the Settings note, a merchant's Online checkbox. Offline: with the network off after the first visit, a PDF still reads. Each finding is fixed here, with a test that catches it, or reported with its file:line and trigger.
- [ ] **Step 3: Measure** Import all as is of a made-up year (about 1,600 lines) and three years (about 5,000) into the persisted database on a desktop browser: the time from the click to the result, and the longest gap of a 100 ms timer meanwhile (design §14).
- [ ] **Step 4:** Restart the review server for Pavel (`npm run dev -- --port <port> --strictPort --force`, CLAUDE.md "Commands"); the gate; commit the fixes `git add src && git commit -m "fix(import): browser pass"`.

---

### Task P12 (optional, built last): A crop of the PDF next to the raw line (design §12)

**Files:** `src/components/import/PdfCrop.vue` (+ spec), `TransactionDialog.vue` (the import look), `src/import/pdfText.ts` (`renderArea`).

**Interfaces:**
- Consumes: `ImportStagingRepository.content(fileId)` (the PDF's bytes, kept by `addFiles`); `PdfExtras.area`; `loadPdfjs`.
- Produces: `renderArea(bytes: ArrayBuffer, area: { page: number; top: number; bottom: number }, pdfjs: PdfjsLike): Promise<HTMLCanvasElement>`.

- While the line's PDF is staged, the dialog shows the line's area of the page, rendered by pdf.js, next to the raw line, its alternative text the raw line. A CSV line linked to a PDF line shows the PDF's crop.
- [ ] **Step 1: Write the failing tests.** PdfCrop.spec "renders the line's area" (`renderArea` stubbed: it was called with the staged PDF's bytes and the line's `pdf.area`, and the canvas it returned is shown); "shows nothing without a staged PDF".
- [ ] **Step 2: Run** `npx vitest run src/components/import/__tests__/PdfCrop.spec.ts`: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same: PASS; then the gate and the UI check (a made-up PDF).
- [ ] **Step 5: Commit** `git add src && git commit -m "feat(import): show the PDF's line in the dialog"`

### Task P13: Opening money becomes a correction (design §11.2)

Starts once P7 is merged. Balance corrections are merged into `main` (merge 28824ca; `docs/plans/2026-11-29-balance-corrections-design.md`, its §8 on the import's opening money).

**Files:** `src/components/import/ImportResult.vue` (+ spec), `src/stores/transactions.ts` (+ spec), `src/stores/importReview.ts` (`recheckBalances`).

**Interfaces:**
- Consumes: `TransactionsRepository.convertIncomeToCorrection(id: UUID, balance?: MoneyAmount): Promise<BalanceCorrection>` (soft-deletes the income and puts a correction of its account at its moment, holding `balance`, else the income's own amount on the account; refuses anything but a live income); `BalanceCheck.probable_opening`.
- Produces: `useTransactionsStore().convertIncomeToCorrection(id: UUID, balance?: MoneyAmount): Promise<BalanceCorrection>` (the repository call, then what `written` does); `useImportStore().recheckBalances(): Promise<void>` (works `result.after` out again).

- Where the result names a possible starting income, it also offers "Turn into a correction" (outlined). It asks first: "Turn the income of <amount> on <day> into a balance correction? The income goes, and <account> is set to <amount> at that moment." Confirmed, it calls `convertIncomeToCorrection(id)` with no balance (the income's own amount, as the corrections design says, so history imported from before it is not counted twice), then `recheckBalances`, and the row's difference shows again. A refusal (the row is no longer a live income) shows next to the Button.
- [ ] **Step 1: Write the failing tests.** ImportResult.spec "offers to turn a possible starting income into a correction" (a result whose check names an income of 500.00 → the Button; confirmed → the income is gone, a correction of 500.00 at its moment exists, and the check's difference is worked out again); "shows the refusal when the row is no longer an income". transactions.spec "convertIncomeToCorrection re-reads the accounts and bumps the revision".
- [ ] **Step 2: Run** `npx vitest run src/components/import/__tests__/ImportResult.spec.ts src/stores/__tests__/transactions.spec.ts src/stores/__tests__/importReview.spec.ts`: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same: PASS; then the gate and the UI check.
- [ ] **Step 5: Commit** `git add src && git commit -m "feat(import): turn a possible starting income into a balance correction"`

---

## Calls made while planning (for Pavel to veto)

1. **Sensible.** "Create merchant "nahkauf"" is offered in the dialog, as an unticked checkbox under the merchant field, since a review row has no clickable parts.
2. **Sensible.** "Save now" closes the dialog and leaves the review on screen, without the summary; a toast names the imported line and offers Undo while nothing has changed it.
3. **May be controversial · confirmed by Pavel, 2026-11-29.** A masked card or an IBAN is made one of Pavel's accounts through "Add a card or IBAN" in the rules list (identifiers kept as rules is Claude's call); the design names no other place where such a rule is made.
4. **Sensible.** The account question lists the ranked accounts first, each with the reasons it ranks, the best one pre-picked and drawn as a suggestion.
5. **Sensible.** A group box over "Waits for you" ticks the incomplete lines too, so a first, years-long import goes in by selecting them and importing; locked lines are never ticked by it.
6. **Sensible.** The result never calls the possible starting income wrong; it names it with a link, and "Turn into a correction" asks before it changes anything.
7. **Sensible.** "Combine into one" and "Pick one of my rows…" for a selection sit in the action bar and need lines of one account; a combined row can be split up again before Import.
8. **Sensible.** A line whose amount Pavel changed by more than the fee explains is highlighted with an amber edge and shows both amounts in its note.

## Calls made while building

(Each implementer lists its calls in its report, one standalone sentence each; the manager adds them here after the merge.)
