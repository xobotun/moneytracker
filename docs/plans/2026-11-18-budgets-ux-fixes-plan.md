# Budgets: UX review fixes — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the 37 findings of the black-box UX review of 18 Nov 2026 as Pavel triaged them, through shared widgets the whole app can use (one transaction row, one filter, one refusal pattern, one discard question, one look picker, one info hint, one two-word toggle, one setting for dates without a year).

**Architecture:** Wave 1 builds the shared pieces and the budgets logic the pages need, in three parallel tracks with disjoint files: the Transactions page's row and filter made reusable (A); the shared form pieces, applied at once to every budgets form (S); the budgets logic (E: verdicts, keep-outs in the live count, the suggestion's period count, upcoming changes, how long a restarted period runs). Wave 2 applies them page by page, in five parallel tracks (B a budget's page, C the budget form and period dialog, D the Budgets page, M moves, spreads and Count-in, F the rest of the app). Wave 3 is a browser pass and the docs.

**Tech stack:** Vue 3 + TypeScript, Pinia, PrimeVue, Tailwind v4, Vitest + Vue Test Utils, wa-sqlite (tests use the in-memory `Database`).

**Spec:** the task file [2026-11-18-budgets-ux-fixes.md](2026-11-18-budgets-ux-fixes.md), binding; its *(my call)* points are the design owner's decisions. Then the [budgets design](2026-11-10-budgets-design.md) and Pavel's words in the [decisions record](2026-11-10-budgets-decisions.md). Each task names its findings; read them before starting: `$FINDINGS/<slug>.md`, where `FINDINGS=/Users/pavel.maminov/work/playground/moneytracker/.claude/worktrees/budgets/.superpowers/sdd/2026-11-18-budgets-ux-fixes-plan/findings` (steps, what was seen, the doc citation, Pavel's verdict and comment verbatim, the screenshot path; `$FINDINGS/index.md` lists them all).

## How this plan runs

- **Base.** `budgets` at the commit that adds this plan. Never push, never touch `main`, never merge `main`.
- **Tracks and waves.** One worktree per track; inside a track the tasks run in the order written, each committed and reviewed before the next. The manager merges a track into `budgets` after its last task (E may merge early, see E).
  - **Wave 1**, from `budgets`, in parallel: **A** (A1–A2), **S** (S1–S6), **E** (E1–E5).
  - **Wave 2**, from `budgets` once A, S and E1–E4 are merged, in parallel: **B** (B1–B11), **C** (C1–C8), **D** (D1–D5), **M** (M1–M4), **F** (F1–F2). E5 may still be running then: B11 and M4, the last tasks of their tracks, start only after E5 is merged into `budgets` and `budgets` is merged into their worktree.
  - **Wave 3**, once wave 2 is merged: **Z1** (browser pass), then **Z2** (docs).
- **Worktrees.**
  ```bash
  cd /Users/pavel.maminov/work/playground/moneytracker
  git worktree add .claude/worktrees/ux-<track> -b ux-<track> budgets
  ln -s ../../../node_modules .claude/worktrees/ux-<track>/node_modules
  ```
  Tracks: `ux-a`, `ux-s`, `ux-e`, `ux-b`, `ux-c`, `ux-d`, `ux-m`, `ux-f`, `ux-z`.
- **The gate**, in the track's worktree, before the manager merges: `npm run lint && npm run type-check -- --force && npm run test:unit -- --run && npm run build`. `--force` because the symlinked `node_modules` shares one `tsbuildinfo`. The manager runs it again on `budgets` after each merge.
- **Looking at a UI change** (every task that changes a page says "Look" in its last step): Vite cannot serve the wa-sqlite wasm through the symlink. In the track's worktree: `mv node_modules node_modules.link && npm ci`, run `npm run dev -- --port <free port> --strictPort`, look at phone (390 px) and PC (1440 px) width, then `rm -rf node_modules && mv node_modules.link node_modules`. Never run `npm ci` through the symlink. A look that could not run is reported "not run".
- **Reports.** Each task reports the checks it ran and their results ("not run" when one could not run), any interface it changed, and the copy it chose where this plan left wording open.
- **Commits** end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Test fixtures.** Budget pages and dialogs: the harness in `src/components/budgets/__tests__/harness.ts` (today 14 Nov 2026, dates day first: "1 Nov", "20 Dec 2025"; three EUR budgets from 1 Oct, Food 700, Eating out 200 and Work money 150, in the groups Personal (once, keeps out of every group below) with Work money, and Household; `vi.mock('@/db/init', …dbInitMock)`). It has no income budget, envelope, trip, journey, transfers-into-accounts budget or #max tag: **wave-2 tests create such fixtures inline in the spec**, as `BudgetView.spec.ts:255-294` does. Only S edits `harness.ts` and `dbInitMock.ts` (wave 1); nothing edits them in wave 2, since fixtures added to the shared setup change other tracks' counts on merge. Logic: `src/budgets/__tests__/fixtures.ts` (`settings(over)`, `EUR(n)`, `tagRule`, `budgetRule`, `CALENDAR_MONTH`, `payday`, `group(...)`); `tag()` from `src/tags/__tests__/fixtures.ts`; `newMigratedDb()` from `src/sync/__tests__/helpers.ts`; the Transactions page: `src/components/transactions/__tests__/fixtures.ts`.

## Global Constraints

- **Copy is exact.** Every string this plan or the task file quotes is used as written, apart from amounts and dates, which render through `MoneyText` and the date settings (the task file's examples are month first: "Nov 1", "Sep 30").
- **Clickable things look clickable** (CLAUDE.md UI rules): every action is a PrimeVue `Button` (`text` + `severity="secondary"` for low emphasis); navigation inside text or a table is link-styled (the `link` variant, or an underline or chevron), never a Button that reads as plain text (memory "clickable-must-look-clickable"). Custom pickers keep a visible hover state.
- **Icon buttons carry a label where there is room:** `label` plus `:pt="{ label: { class: 'hidden md:inline' } }"`, and an `aria-label` naming the target ("Leave Rewe out of this budget").
- **One phone width:** below `md` (768 px) is a phone; every responsive class that tells phone from PC uses `md:`; never `sm:`/`lg:`/`xl:` for layout.
- **Derived values look derived:** fainter (`DERIVED_CLASS`), their source on hover or focus; they follow their source until typed over; a reset brings them back (the transaction dialog's exception stays as it is).
- **One widget per job** (memory "same-widgets-across-app"): a picker, hint, toggle, row or question that exists is reused or extended; never a third variant.
- **A transaction looks the same everywhere** (memory "transactions-look-uniform"): the Transactions page's row, through `TransactionItem` (A1).
- **Hide amounts holds:** every amount goes through `MoneyText` (or `NotePart` amounts), including new verdicts, notes and previews.
- **Tests must catch the bug:** write the test, see it fail on its assertion, then fix; for a test written after the fix, undo the fix and see it fail. Never loosen an assertion to get green.
- **Update every copy** (CLAUDE.md, ruling 4): a task that changes a rule ("Allotted" for "Available", a new budget's start, how long a restarted period runs, what a date view shows) greps its old words in `docs/`, `TASKS.md` and `src/` comments and updates every copy in the same commit. Code identifiers keep their names (`ledger.available`, `AvailableText`): a comment at their definition says what the page calls them.
- **Stores stay write-through;** database transactions stay short and never await the network.

## Review Focus

1. **A restarted period never swallows a scheduled change.** A "this period only" limit followed by a manual start keeps its limit on the days it covered, for both choices of how long the new period runs. Test: E5, "a manual start keeps a this-period-only limit on its days".
2. **The live count and the page agree.** For an existing budget behind a group that keeps money out, the form's count minus "of it kept out by other rules" equals the page's Spent so far (no forced rows). Test: E2, "the preview names what groups above keep out, and the rest is what the page counts"; C8 renders it.
3. **A new budget saved with the default start asks nothing and shows the limit typed.** Test: C2, "a new budget with the default start opens no scope pop-up, and its first period has the whole limit".
4. **The shared filter finds the same rows in memory as in SQL.** Test: A2, "matchesListFilter keeps exactly the rows listPage returns".
5. **The date view on another day leaves nothing out silently.** A budget archived after the date shows in its group; one archived before it and one starting after it are counted in the two lines. Test: D5, "a date in the past shows the budgets running then in their groups and counts the rest".
6. **Discarding needs a question only when something changed.** An unchanged form, or one whose only differences are derived values (start, period, look), closes at once. Test: S2, "an unchanged form, derived values included, closes on Escape without asking".

## Tracks and file ownership

Only the owning track edits a file in its wave. A wave-1 track may edit a file a wave-2 track owns, since wave 2 starts from the merged result.

| Track | Wave | Owns |
|---|---|---|
| A | 1 | `src/components/transactions/TransactionRow.vue`, `TransactionRowCompact.vue`, `TransactionDay.vue`, `TransactionFilterBar.vue`, `rowShared.ts`, `columns.ts`, new `TransactionItem.vue`, `TransactionFilterPanel.vue`, `TransactionFilterChips.vue`, `src/transactions/filter.ts`, `src/views/TransactionsView.vue` and their tests |
| S | 1 | `src/components/budgets/__tests__/harness.ts`, `dbInitMock.ts` (S6 adds `ensure`, resolving 0, to `StubRateService`: `useDayRates.ts:69` calls it); new `src/components/refusedSave.ts`, `FormRefusal.vue`, `useDiscardGuard.ts`, `LookFields.vue`, `InfoHint.vue`; `FooterQuestion.vue` (moved to `src/components/`); `src/components/DateInput.vue`; `src/format/date.ts`; `src/stores/layout.ts`, `layout-types.ts`; `src/views/useSettingsOptions.ts`, `SettingsView.vue`; `TransactionDialog.vue` (S1, S2 only); and, for applying its pieces: `BudgetEditDialog.vue`, `PeriodEditDialog.vue`, `GroupEditDialog.vue`, `MoveDialog.vue`, `SpreadDialog.vue`, `BudgetsView.vue`, `BudgetRow.vue`, `TotalText.vue`, `AvailableText.vue` |
| E | 1 | `src/budgets/*`, `src/stores/budgets.ts`, `src/db/repositories/budgets/*`, new `src/components/budgets/verdictText.ts`, `PeriodStartDialog.spec.ts` (only where rule 4 changes its expectations) |
| B | 2 | `src/views/BudgetView.vue`, `CountedRowItem.vue`, `BudgetDial.vue`, `BudgetGauge.vue`, `BudgetBar.vue`, `gaugeModel.ts`, `budgetPage.ts`, `MoveRowItem.vue`, `PeriodStartDialog.vue` and their tests |
| C | 2 | `BudgetEditDialog.vue`, `budgetForm.ts`, `RuleEditor.vue`, `ruleTree.ts`, `ruleText.ts`, `ConditionPicker.vue`, `PeriodEditDialog.vue`, `periodForm.ts`, `ChangeScopeDialog.vue`, `CarryOverFields.vue`, new `src/components/TwoStateToggle.vue` |
| D | 2 | `src/views/BudgetsView.vue`, `budgetsPage.ts`, `BudgetRow.vue`, `GroupEditDialog.vue` |
| M | 2 | `MoveDialog.vue`, `moveForm.ts`, `SpreadDialog.vue`, `spreadForm.ts`, `BudgetSelect.vue`, `CountInDialog.vue`; `src/stores/budgets.ts` (`purchaseName` only, M4) |
| F | 2 | `TagEditDialog.vue`, `src/components/accounts/AccountEditDialog.vue`, `GroupingEditDialog.vue`, `TransactionDialog.vue` (wording), `TransactionDialog.spec.ts`, `TransactionsView.dialog.spec.ts` |
| Z | 3 | `docs/plans/2026-11-10-budgets-design.md` (its status line, line 3, is Z2's alone), `2026-11-10-budgets-decisions.md`, `TASKS.md` (the pointers to this plan and the task file) |

File names without a folder are in `src/components/budgets/`. Wave-2 exceptions, each in the conflict appendix: M4 edits `purchaseName` in `src/stores/budgets.ts` after E5 is merged; rule-changing tasks edit their own section of the design doc and remove their own call from TASKS.md's budgets bullet (ruling 4), but never the design's status line or any other part of that bullet: Z2 owns them.

---

## Wave 1, Track A: the Transactions page's row and filter, reusable

Both tasks are extractions: the Transactions page keeps every existing test green and gains one test that it renders the shared component.

### Task A1: One transaction row (§1.1)

Read: `count-in-list-context`, `spread-name-differs`, `transaction-row-actions`, `scheduled-changes-invisible` (Pavel's words on uniform rows); the consumers are B7, M3 and M4.

**Files:**
- Create: `src/components/transactions/TransactionItem.vue`
- Modify: `TransactionRow.vue`, `TransactionRowCompact.vue`, `TransactionDay.vue`, `rowShared.ts`, `columns.ts` (all in `src/components/transactions/`), `src/views/TransactionsView.vue` (the rate pairs watch moves to `rowShared.ts`)
- Test: `src/components/transactions/__tests__/TransactionItem.spec.ts` (new), `TransactionRow.spec.ts`, `src/views/__tests__/TransactionsView.spec.ts`

**Interfaces:**
- Produces, in `rowShared.ts`:
  ```ts
  export interface RowAction { key: string; label: string; icon: string; ariaLabel: string; run: () => void }
  /** What a row needs outside the Transactions list: today, now, the device zone, and rate tables kept for the days of `rows` (the same pairs the list asks for). */
  export function useRowSupport(rows: () => readonly Transaction[]): {
    today: Readonly<Ref<string>>; now: Readonly<Ref<Date>>; deviceZone: string; tableFor: (day: string) => RateTable
  }
  ```
- Produces `TransactionItem.vue`: renders `TransactionRow` or `TransactionRowCompact` by `mode` (`mode?: 'full' | 'compact'`, defaulting to the device's row density, `layout.transactionRows`), passing everything through. Props: `mode?`, `transaction`, `today`, `now`, `deviceZone`, `tableFor` (required); `balance?` (null), `above?` (null), `continues?` (null), `order?: TransactionListOrder` (`'effective'`), `viewAccountId?` (null), `focus?` (null), `interactive?` (true), `buttonLabel?` (default `editLabel`), `actions?: readonly RowAction[]` (none). Slot `note`: one muted line under line 2. Emits `open: [id: UUID]`. Root carries `data-transaction-item`.
- Both row components take the same new props. `interactive: false` draws no row Button and opens nothing (a dialog's header). With `actions`, from `md` up each action is a small `text` `secondary` Button with icon and label inside the row, on the row's line (a trailing `actions` track: new layouts in `columns.ts`, the only place that writes `grid-cols`); below `md` one Button `⋯` (`pi pi-ellipsis-h`, the app's only ellipsis, `aria-label` "Actions for <row title>") opens a PrimeVue popup `Menu` of the same actions.

- [ ] **Step 1: Write the failing tests.**
  - TransactionItem.spec "draws the full row or the compact one by the device's row density": `layout.transactionRows = 'compact'` → a `TransactionRowCompact` is found; `'full'` → a `TransactionRow`.
  - "shows actions inside the row from md up and behind ⋯ on a phone": two actions; at PC width both Buttons render with their labels and `aria-label`s and clicking one runs it; with `useIsPhone` true only the `⋯` Button renders, and its menu lists both labels.
  - "a non-interactive row opens nothing": `interactive: false` → no `[data-row-button]`, a click emits no `open`.
  - "the note slot shows under line 2" and "buttonLabel names the row's Button".
  - "an explicit mode wins over the device's density": `layout.transactionRows = 'full'` with `mode: 'compact'` → a `TransactionRowCompact`.
  - TransactionsView.spec "renders its rows through the shared row": every list row is a `TransactionItem` (`findAllComponents(TransactionItem).length` equals the rows shown).
- [ ] **Step 2: Run them; they fail.** `npx vitest run src/components/transactions/__tests__/TransactionItem.spec.ts src/views/__tests__/TransactionsView.spec.ts`
- [ ] **Step 3: Implement.** `TransactionDay` renders `TransactionItem` instead of choosing between the two rows itself, and passes its own `mode` prop (the day's header layout already follows it, `columnLayout(props.mode, …)`; `TransactionDay.spec.ts` mounts with `mode: 'compact'` and never sets the store).
- [ ] **Step 4: Run the tests, then the Transactions page's whole suite** (`npx vitest run src/components/transactions src/views/__tests__/TransactionsView*.spec.ts`): all green, none edited except to add the new test.
- [ ] **Step 5: Look** at the Transactions page, full and compact, phone and PC: unchanged.
- [ ] **Step 6: Commit.** `feat(transactions): one transaction row for every list, with actions and a note`

### Task A2: The Transactions page's filter, reusable (§1.2)

Read: `count-in-list-context`; the consumer is M3.

**Files:**
- Create: `src/components/transactions/TransactionFilterPanel.vue`, `TransactionFilterChips.vue`
- Modify: `TransactionFilterBar.vue`, `src/transactions/filter.ts`
- Test: `src/transactions/__tests__/filter.spec.ts`, `src/components/transactions/__tests__/TransactionFilterPanel.spec.ts` (new), `TransactionFilterBar.spec.ts`, `src/views/__tests__/TransactionsView.spec.ts`

**Interfaces:**
- Produces `TransactionFilterPanel.vue`: the Filter Button (with the number picked, `activeFilterCount`) and its popover with the accounts picker and one picker per tag kind, exactly as the bar has them today, focus and Escape behaviour included. Props `state: ListFilterState`; default slot for more fields (the bar puts Jump to a date and Rows there); emits `change: [state: ListFilterState]`, `panel: [open: boolean]`.
- Produces `TransactionFilterChips.vue`: each account and tag picked as a chip that removes it. Props `state`; emits `change`.
- Produces in `filter.ts`:
  ```ts
  /** The same rows `TransactionsRepository.listPage` selects for `filter` (accounts, tags per kind with AND across kinds, search), for a list held in memory. Day bounds are ignored. */
  export function matchesListFilter(t: Transaction, filter: TransactionListFilter): boolean
  ```
- `TransactionFilterBar` keeps the page chrome (search, Jump to a date, Rows, Hide amounts, Add, the page bar) and composes the two new components.

- [ ] **Step 1: Write the failing tests.**
  - filter.spec "matchesListFilter keeps exactly the rows listPage returns": a migrated database (`newMigratedDb`) with about ten transactions over two accounts, a category tree, a merchant, a journey and a plain tag, a split, and descriptions; for each of these filters, the ids `listPage` returns (order aside) equal those `matchesListFilter` keeps from `list()`: one account; a parent category (its sub-category's rows included); a category and a journey (AND); two categories (OR); a search matching a description; a search matching a tag name; an account and a search.
  - TransactionFilterPanel.spec: picking an account emits `change` with it; the count reads 2 with an account and a tag.
  - TransactionsView.spec "renders the shared filter": the page has one `TransactionFilterPanel` and one `TransactionFilterChips`.
- [ ] **Step 2: Run them; they fail.**
- [ ] **Step 3: Implement.** `matchesListFilter` mirrors the repository's `tagMatchSql` per kind (a category part, the merchant, location or journey, or a plain tag).
- [ ] **Step 4: Run the filter specs and the Transactions page's suite;** `TransactionFilterBar.spec.ts` stays green unedited. `matchesListFilter` repeats `tagMatchSql` in TypeScript on purpose (the in-memory list needs it); the parity test is the guard, so it must cover each tag kind and the search.
- [ ] **Step 5: Look** at the Filter panel on both widths: unchanged.
- [ ] **Step 6: Commit.** `feat(transactions): the filter panel and chips as shared components, and an in-memory matcher`

---

## Wave 1, Track S: shared form pieces, applied to every budgets form

S runs before wave 2, so it may edit budgets files that wave 2 owns. The budgets forms are `BudgetEditDialog`, `PeriodEditDialog`, `GroupEditDialog`, `MoveDialog` and `SpreadDialog`. `PeriodStartDialog` is left to B11, which rebuilds it.

### Task S1: Refused saves, one pattern (§1.5)

Findings: `errors-out-of-view-phone`.

**Files:**
- Create: `src/components/refusedSave.ts`, `src/components/FormRefusal.vue`
- Modify: `TransactionDialog.vue` (its submit uses the helper), the five budgets forms
- Test: `src/components/__tests__/refusedSave.spec.ts` (new); `BudgetEditDialog.spec.ts`, `PeriodEditDialog.spec.ts`, `GroupEditDialog.spec.ts` (new if missing), `MoveDialog.spec.ts`, `SpreadDialog.spec.ts`; `TransactionDialog.spec.ts` unchanged and green

**Interfaces:**
- Produces:
  ```ts
  // refusedSave.ts
  /** Scrolls the element `inputId` into the middle of its scroller (`el.scrollIntoView?.({ block: 'center' })`: jsdom has no `scrollIntoView`, and `TransactionDialog.spec.ts` must stay unchanged), focuses it and selects an input's text. */
  export function revealRefusal(inputId: string): Promise<void>
  /** The first refused field in form order: `order` lists [error key, input id] as the form reads, top to bottom. */
  export function firstRefused<K extends string>(errors: Partial<Record<K, string>>, order: readonly (readonly [K, string])[]): { key: K; inputId: string; reason: string } | null
  /** The mark for a refused field that is not a PrimeVue input (a block of conditions, a group of radios). */
  export const INVALID_RING: string
  ```
  `FormRefusal.vue`: props `text: string | null`; one line, `role="alert"`, red text, placed at the start of a dialog's footer row, beside its buttons; `data-refusal`.
- Each budgets form, on a refused Save: `revealRefusal` on the first refused field; each refused field marked (PrimeVue `invalid` on inputs and `DateInput`, `aria-invalid="true"`, `INVALID_RING` around anything else); `FormRefusal` repeats the first reason. A whole-form refusal (the Spread's "The shares add up to…") focuses the last share. Errors keep showing next to their fields as today.

- [ ] **Step 1: Write the failing tests.**
  - refusedSave.spec: `revealRefusal('x')`, with `scrollIntoView` stubbed on the element, calls `scrollIntoView({ block: 'center' })` and `focus()` on `#x` and selects an input's text (jsdom mocks); `firstRefused` returns the first key in `order` that has an error.
  - BudgetEditDialog.spec "a refused Save shows the name: scrolled to, focused, marked, and said by the footer": a new budget with a condition and no name; click Add budget → `scrollIntoView` called on the name input, `document.activeElement` is it, it has `aria-invalid="true"`, and `[data-refusal]` reads "Give the budget a name.".
  - PeriodEditDialog.spec "a salary month with no salary rule shows the rule": Start on The salary, Save → the salary rule's box has `INVALID_RING`, focus is on its first control, `[data-refusal]` reads "Pick what the salary looks like: a category, a merchant or an account.".
  - One test each for GroupEditDialog (no name), MoveDialog (no amount) and SpreadDialog (shares not adding up): focus on the refused field, `[data-refusal]` holds the reason.
- [ ] **Step 2: Run them; they fail.**
- [ ] **Step 3: Implement,** then switch `TransactionDialog`'s refusal to `revealRefusal` (its `reveal` hook first, as now).
- [ ] **Step 4: Run the budgets component specs and `TransactionDialog.spec.ts`;** all green.
- [ ] **Step 5: Look** at New budget and the period dialog on a phone: a refused Save scrolls to the field, marks it and says why beside the buttons.
- [ ] **Step 6: Commit.** `feat: a refused save shows its field: scrolled to, focused, marked, said by the footer`

### Task S2: Unsaved changes are not lost on close (§1.6)

Findings: `escape-discards-edits`. The Undo after discarding is a later task (Z2 files it).

**Files:**
- Move: `src/components/transactions/dialog/FooterQuestion.vue` → `src/components/FooterQuestion.vue` (`git mv`; update `TransactionDialog.vue`'s import)
- Create: `src/components/useDiscardGuard.ts`
- Modify: the five budgets forms
- Test: `src/components/__tests__/useDiscardGuard.spec.ts` (new) and the five forms' specs

**Interfaces:**
- Produces:
  ```ts
  export function useDiscardGuard(o: {
    hasChanges: () => boolean
    close: () => void
  }): {
    asking: Readonly<Ref<boolean>>
    requestClose(): void // ✕, Escape, Cancel: closes at once when nothing changed, else asks
    keepEditing(): void // back to where the focus was
    discard(): void
  }
  ```
- Each budgets form: Escape and ✕ (`@update:visible` to false) and Cancel call `requestClose`; while asking, the footer is `FooterQuestion` with question "Discard your changes?", keep label "Keep editing", confirm label "Discard"; Escape while asking keeps editing; a landed Save closes without asking.
- `hasChanges` per form: what the form would save differs from what it opened with; a derived value left derived is no change (the budget's start, period, look and limit kind while derived). `BudgetEditDialog` compares `plainDraft()` with the draft it opened with; the others compare their drafts the same way; `SpreadDialog` has changes when any share was typed.

- [ ] **Step 1: Write the failing tests.**
  - useDiscardGuard.spec: no changes → `requestClose` calls `close`; changes → `asking` true and `close` not called; `discard` closes; `keepEditing` clears `asking`.
  - BudgetEditDialog.spec "Escape on a changed form asks before discarding": Edit Food, limit 999, Escape → still open, "Discard your changes?" shown; Keep editing → limit still 999; Escape, Discard → closed and Food's limit unchanged in the store.
  - BudgetEditDialog.spec "an unchanged form, derived values included, closes on Escape without asking": New budget, Escape → closed at once.
  - BudgetEditDialog.spec "Edit Food, then Escape, closes at once, with no question": open Food through `draftFromSettings`, change nothing, Escape → closed, no "Discard your changes?" (the derived-value watchers must not make the draft differ).
  - BudgetEditDialog.spec "Cancel asks too" and "a landed Save does not ask".
  - PeriodEditDialog, GroupEditDialog, MoveDialog, SpreadDialog: "Cancel on a changed form asks 'Discard your changes?'".
- [ ] **Step 2: Run them; they fail.**
- [ ] **Step 3: Implement.** Stacked dialogs keep their own Escape (`useCloseOnEscape`), as now.
- [ ] **Step 4: Run the budgets component specs and the transaction dialog's;** all green (the transaction dialog keeps its own words; F1 aligns them).
- [ ] **Step 5: Look:** Escape on a changed budget form, phone and PC.
- [ ] **Step 6: Commit.** `feat(budgets): a budgets form asks before discarding changes`

### Task S3: One colour-and-icon picker (§1.8)

Findings: `group-vs-budget-look`.

**Files:**
- Create: `src/components/LookFields.vue`
- Modify: `GroupEditDialog.vue`, `BudgetEditDialog.vue`
- Test: `src/components/__tests__/LookFields.spec.ts` (new), `BudgetEditDialog.spec.ts`, the group dialog's spec

**Interfaces:**
- Produces `LookFields.vue`: two fieldsets, **Icon** then **Colour** (legends "Icon", "Colour"), the existing `IconPicker` and `ColourPicker` (its custom-colour swatch included). Props: `v-model:icon` (`Icon | null`), `v-model:colour` (`string`), `v-model:open` (the icon dialog), `ownerNoun`, `fallback`, `iconSource?: string | null`, `colourSource?: string | null` (set while derived: `DERIVED_CLASS`, the source as title), `resetLabel?: string | null` (a reset Button under the pickers while set; emits `reset`).
- Both budgets dialogs render their look through it; the budget form keeps its derived look ("from the rule's first tag") and its reset.

- [ ] **Step 1: Write the failing tests.** LookFields.spec: legends read ["Icon", "Colour"] in that order; the custom colour input is there; a source makes the block faint with the source as title; the reset Button emits `reset`. BudgetEditDialog.spec and the group dialog's spec: each renders one `LookFields`.
- [ ] **Step 2: Run them; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the budgets component specs;** green.
- [ ] **Step 5: Look** at Edit group and Edit budget side by side: same order, same pickers.
- [ ] **Step 6: Commit.** `feat: one colour-and-icon picker for the group and budget dialogs`

### Task S4: The "(i)" info widget (§1.4)

Findings: `together-less-than-sum`.

**Files:**
- Create: `src/components/InfoHint.vue`
- Modify: `src/views/BudgetsView.vue` (the "Together" line)
- Test: `src/components/__tests__/InfoHint.spec.ts` (new), `src/views/__tests__/BudgetsView.spec.ts`

**Interfaces:**
- Produces `InfoHint.vue`: props `text: string`, `label: string` (the Button's `aria-label`, naming what it explains: "About Together"). A small rounded `text` `secondary` Button with `pi pi-info-circle` opening a PrimeVue `Popover` with `text`: on mouse hover, on keyboard focus, and toggled by a click or tap (phones have no hover); it closes on leaving, blur, Escape and a tap outside. The Button's `aria-describedby` points at a visually hidden copy of `text`. `data-info-hint`.
- The Budgets page: `<InfoHint text="Each transaction counted once." label="About Together" />` right after "Together".

- [ ] **Step 1: Write the failing tests.** InfoHint.spec: a click shows the text and a second click hides it; focus shows it; Escape hides it; the Button is described by the text. BudgetsView.spec "Together explains itself": the Household group's total line has an `InfoHint` whose text is "Each transaction counted once.".
- [ ] **Step 2: Run them; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the specs;** green.
- [ ] **Step 5: Look:** hover on PC, tap on a phone.
- [ ] **Step 6: Commit.** `feat: an info hint, first used for a group's Together`

### Task S5: A setting for dates shown without a year (§1.7)

Findings: `date-field-iso`.

Every date the app shows without a year goes through `formatShortDate` or `formatDayHeader` (checked: `src/format/date.ts` is the only formatter; `periodLabel` uses `formatShortDate`). Their callers, so a reviewer can check the reach: `TransactionDay.vue`, `TransactionRow.vue`, `TransactionRowCompact.vue`, `TransactionLaterBar.vue`, `rowShared.ts`, `dialog/TransactionDialog.vue`, `dialog/EntryChips.vue`, `src/transactions/draft.ts`, `src/stores/budgets.ts`, and in `src/components/budgets/`: `ChangeScopeDialog`, `BudgetRow`, `budgetPage`, `MoveRowItem`, `PeriodStartDialog`, `CountedRowItem`, `ArchiveChoiceDialog`, `CountInDialog`, `budgetForm`, `periodLabel`, `MoveDialog`/`moveForm`; `BudgetView.vue`, `BudgetsView.vue`. None of them changes.

**Files:**
- Modify: `src/format/date.ts`, `src/stores/layout-types.ts`, `src/stores/layout.ts`, `src/views/useSettingsOptions.ts`, `src/views/SettingsView.vue`, `src/components/DateInput.vue`, `src/views/BudgetsView.vue` (its date field)
- Test: `src/format/__tests__/date.spec.ts`, `src/stores/__tests__/layout.spec.ts`, `src/views/__tests__/SettingsView.spec.ts`, `src/components/__tests__/DateInput.spec.ts`, `src/views/__tests__/BudgetsView.spec.ts`

**Interfaces:**
- Produces in `date.ts`:
  ```ts
  export const SHORT_DATE_FORMATS = ['like-full', 'system', 'day-first', 'month-first'] as const
  export type ShortDateFormat = (typeof SHORT_DATE_FORMATS)[number]
  export interface DateTimeDisplay { time: TimeFormat; date: DateFormat; short?: ShortDateFormat } // absent means 'like-full'; `short` is optional so every existing `setDateTimeDisplay({ time, date })` call (38 of them, in specs A, B and F own) type-checks unchanged
  ```
  `formatShortDate` and `formatDayHeader` format a date of today's year by `short` (absent = `'like-full'`): `'like-full'` exactly as today (an ISO setting keeps the full ISO date), `'system'` the locale's day and month, `'day-first'` "12 Nov", `'month-first'` "Nov 12". A date of another year keeps the full date setting.
- Produces in the layout store: `shortDateFormat` (default `'like-full'`), `setShortDateFormat(value)` (optimistic, like `setDateFormat`), stored as `layout.shortDateFormat` in the device's `settings` table (`settingsKey`, `isShortDateFormat`, hydrated, mirrored into `date.ts`).
- Settings page: a Select "Dates without a year" under "Date format", each option with today's date as its example.
- Produces in `DateInput.vue`: `shortLabel?: boolean`. While set and the field is not focused, a committed day shows as `formatShortDate(day, today)`; focused, it shows the ISO text to type; typing and committing work as now.
- The Budgets page's date field uses `short-label`. Other date fields keep ISO (a call).

- [ ] **Step 1: Write the failing tests.**
  - date.spec: with `{ date: 'iso', short: 'day-first' }`, `formatShortDate('2026-11-12', '2026-11-18', 'en-GB')` is "12 Nov" and `'2025-11-12'` stays "2025-11-12"; `short: 'month-first'` gives "Nov 12"; `short: 'like-full'` with `date: 'iso'` gives "2026-11-12"; `formatDayHeader('2026-11-12', '2026-11-18', 'en-GB', { date: 'iso', short: 'day-first', … })` is "Thu, 12 Nov".
  - layout.spec: `setShortDateFormat('day-first')` persists `layout.shortDateFormat` and mirrors it; a malformed stored value hydrates as `'like-full'`.
  - SettingsView.spec "Dates without a year is its own setting": picking the "Nov 12"-style option calls `setShortDateFormat('month-first')`.
  - DateInput.spec "a short label until focused": with `shortLabel` and model `'2026-11-18'`, the input's value reads the short date; after focus it reads "2026-11-18".
  - BudgetsView.spec "the date field reads like the page's other dates": not focused, it shows the short date of the date shown.
- [ ] **Step 2: Run them; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the specs and `src/components/transactions`;** green.
- [ ] **Step 5: Look:** Settings with dates ISO and dates without a year "12 Nov"; the Budgets page's field and the Transactions page's day headers follow.
- [ ] **Step 6: Commit.** `feat(settings): a second date setting for dates shown without a year`

### Task S6: Amounts on one line, the missing rate below (Budgets page row)

Findings: `rate-note-wraps`.

**Files:**
- Modify: `TotalText.vue`, `AvailableText.vue`, `BudgetRow.vue`, `harness.ts` and `dbInitMock.ts` (in `src/components/budgets/__tests__/`: `StubRateService` gains `ensure`, resolving 0, beside `ensureMany`; the shared setup gains nothing else)
- Test: `TotalText.spec.ts`, `src/views/__tests__/BudgetsView.spec.ts`

**Interfaces:**
- Produces: `TotalText` and `AvailableText` take `withNote?: boolean` (default true); false leaves the missing-rate note out.
- `BudgetRow` writes "≥ 138,419.86€ / 3,000.00€" on one line (both with `withNote: false`) and, under it, one muted line `data-rate-note` with the note for every currency either amount lacks (`missingRateNote` over their union): "no DEMO → EUR rate". B1 uses the same split for the dial's centre.

- [ ] **Step 1: Write the failing tests.** TotalText.spec: `withNote: false` shows no note. BudgetsView.spec "a missing rate goes under the amounts, not between them": a budget whose spent lacks a KZT rate → the row's amounts line contains no "rate", and `[data-rate-note]` reads "no KZT → EUR rate".
- [ ] **Step 2: Run them; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the specs;** green.
- [ ] **Step 5: Look** at the income row at 390 px.
- [ ] **Step 6: Commit.** `fix(budgets): a row's missing-rate note sits under its amounts`

---

## Wave 1, Track E: budgets logic

Every new store function is additive: no wave-1 caller changes. E merges after E4, so wave 2 can start, and again after E5.

### Task E1: One verdict for a period: words, amount and tone

No finding of its own: B1, B3, B5 and M1 render it.

**Files:**
- Modify: `src/budgets/gauge.ts`
- Create: `src/components/budgets/verdictText.ts`
- Test: `src/budgets/__tests__/gauge.spec.ts`, `src/components/budgets/__tests__/verdictText.spec.ts` (new)

**Interfaces:**
- Produces in `gauge.ts`:
  ```ts
  export type PeriodVerdictKind = 'available' | 'overspent' | 'to_reach' | 'reached' | 'none'
  /** At most: from the ledger's `result` (never by_end against available), available (result ≥ 0) or overspent. At least: from what has been received so far (`spent`, the view's), against Allotted (`g.available`): to_reach with N = max(0, Allotted − spent), reached once spent ≥ Allotted; income expected later does not count. none without a number. `amount` = |result| or N, null with none. Why it is not `verdict()`: this gives the page an amount; `verdict()` gives the gauge a tone and a warning. */
  export function periodVerdict(g: GaugeInput, spent: number): { kind: PeriodVerdictKind; amount: number | null }
  ```
- Produces in `verdictText.ts`:
  ```ts
  export type VerdictMode = 'page' | 'history' | 'side'
  /** The verdict as words and an amount (NotePart, so Hide amounts holds), with the gauge's tone and its text class. The amount carries the by-the-end total's relation (≈ or a bound). */
  export function verdictParts(view: BudgetPeriodView, today: string, thresholds: readonly number[], mode: VerdictMode): { parts: NotePart[]; tone: GaugeTone; toneClass: string }
  ```
  Words (an amount where N stands):

  | kind | `page` | `history` | `side` |
  |---|---|---|---|
  | available | "Available N" | "within, N left" | "N left" |
  | overspent | "Overspent N" | "over by N" | "over by N" |
  | to_reach | "Still to reach N" | "short by N" | "N to reach" |
  | reached | "Target reached" | "reached" | "reached" |
  | none | "No number yet" | "no number" | "no number" |

  An envelope (`flow` 'nothing') in `side` mode reads "holds N". `tone` is `gaugeModel(...).tone`; `toneClass` maps it to the gauge's text colours.

- [ ] **Step 1: Write the failing tests.** gauge.spec: at most, available 700, result −241.96 → overspent 241.96; result 120 → available 120; at least, Allotted 1500, spent 300 → to_reach 1200; spent 1500 → reached; spent 1600 → reached; by_end null → none. verdictText.spec: a table over the three modes and five kinds asserting the text with amounts shown (`MoneyText` rendering aside, the parts) and that an overspent page verdict has the `over` tone; a running at-least income period with income expected later that would reach the target by its end (spent 300 of 1500, 1500 booked for later) still reads "Still to reach 1,200.00€" (a closed period has nothing later, so both readings agree there). `verdictParts` passes `view.spent`.
- [ ] **Step 2: Run them; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them;** green.
- [ ] **Step 5: Commit.** `feat(budgets): a period's verdict with its amount, in one place`

### Task E2: The live count names what other rules keep out

Prerequisite of C8 (`live-count-vs-page`).

**Files:**
- Modify: `src/budgets/engine.ts` (`RulePreview`, `preview`, `previewOf`), `src/stores/budgets.ts` (`preview`)
- Test: `src/budgets/__tests__/engine.spec.ts`, `src/stores/__tests__/budgets.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface RulePreview { transactions: number; total: Total; kept_out: Total }
  // store
  function preview(settings: BudgetSettings, range: PeriodRange, owner: ShortId | null, groupId?: ShortId | null): RulePreview
  ```
  `kept_out` is the part of `total` the counting policy would not count in this budget: what a group above keeps out of the budget's group, and what an earlier budget of a group that counts once took, by the arrangement in effect on each part's counting date. The budget sits at its own place when `groupId` is its group then; otherwise (a new budget, or a group changed in the form) last in `groupId`, or below the groups for null. `groupId` left out means the owner's group on each date (none for a new budget). Forced rows are not counted either way (the live count is before overrides, design §10.4).

- [ ] **Step 1: Write the failing tests.** engine.spec "the preview names what groups above keep out, and the rest is what the page counts": Personal (once, keeps out every group below) with Max (#max); Household (shared) with Food; Food's preview over November counts three transactions, 100 EUR, one a #max lunch of 30 → `kept_out` 30 exact, and `total − kept_out` equals Food's shown `spent` + `booked`. "a new budget in Household gets the same keep-out"; "a new budget in Personal after Max loses Max's parts to once". store spec: `preview(..., groupId)` passes the group through.
- [ ] **Step 2: Run them; they fail.**
- [ ] **Step 3: Implement** through the same counting-policy module the engine uses (`src/budgets/groupsPolicy.ts`), with the draft budget placed as above; no second copy of the policy.
- [ ] **Step 4: Run them, then the budgets suites;** green.
- [ ] **Step 5: Commit.** `feat(budgets): the rule preview says what other rules keep out`

### Task E3: The suggestion says how many periods it used

Prerequisite of C3 (`suggestion-unexplained`).

**Files:** Modify `src/budgets/engine.ts` (`suggestionOf`, the engine's `suggest`), `src/stores/budgets.ts`. Test: `engine.spec.ts`, `src/stores/__tests__/budgets.spec.ts`.

**Interfaces:**
- Produces: `suggestionOf(...)` and the engine's `suggest(...)` return `{ value: number; periods: number } | null` (`periods`: the complete, full-length periods the median used, at most 6). The store gains `suggestion(settings, owner, definition?): { value: number; periods: number } | null`; its `suggest` keeps its signature and returns `suggestion(...)?.value ?? null`.

- [ ] **Step 1: Write the failing test.** engine.spec: with four complete months of history the suggestion has `periods: 4`; with ten, `periods: 6`.
- [ ] **Step 2: Run it; it fails.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the budgets suites;** green.
- [ ] **Step 5: Commit.** `feat(budgets): a limit suggestion tells how many periods it comes from`

### Task E4: Upcoming changes of a budget's settings

Prerequisite of B6 (`scheduled-changes-invisible`) and C3 (its form note).

**Files:** Modify `src/stores/budgets.ts`. Test: `src/stores/__tests__/budgets.spec.ts`.

**Interfaces:**
- Produces:
  ```ts
  export interface UpcomingChange { from: string; field: keyof BudgetSettings; value: BudgetSettings[keyof BudgetSettings]; was: BudgetSettings[keyof BudgetSettings] }
  /** Every change of a setting that takes effect after `after`, as the engine applies the versions (call 47), one entry per field changed, by date. */
  function upcomingChanges(id: ShortId, after: string): UpcomingChange[]
  ```
  Unlike `laterChanges` it needs no patch and keeps a change equal to the current value out only when it equals the value before it. `UpcomingChange` is assignable to `LaterChange<BudgetSettings>` (`src/budgets/versions.ts`: the same `from`, `field`, `value`), so `laterChangeNote` takes it unchanged in B6 and C3.

- [ ] **Step 1: Write the failing test.** "lists a limit change saved from the next period": Work money 150 → 250 this period only (so 150 from 1 Dec) → `upcomingChanges(work, '2026-11-14')` is `[{ from: '2026-12-01', field: 'limit', value: EUR(150), was: EUR(250) }]`; `after: '2026-12-01'` gives none.
- [ ] **Step 2: Run it; it fails.**
- [ ] **Step 3: Implement** over the effective versions (`settingsInEffect`).
- [ ] **Step 4: Run the store spec;** green.
- [ ] **Step 5: Commit.** `feat(budgets): a budget's upcoming settings changes`

### Task E5: How long a restarted period runs

Findings: `new-period-runs-44-days` (the logic; B11 builds the dialog). The task file's §6, design owner's call: by default the new period ends where the current one would have ended, both pieces prorated; a second choice runs one full period; then the period's own rule; a "this period only" limit keeps applying to its days.

**Files:**
- Modify: `src/budgets/types.ts` (`PeriodStart`), `src/budgets/periods.ts` (rule 4 and its comment, `nearestStartIn`, `Piece`), `src/budgets/engine.ts` where it reads period starts (version landing, the page order, `spanDayOf`), `src/budgets/repository.ts`, `src/db/repositories/budgets/periods.ts` (the starts' JSON: `periodDays`, `periodDaysToColumn`, `budgetStartsToColumn`, `addStart`; `history.ts` handles no manual starts), `src/stores/budgets.ts` (`startPeriod`, new `previewStart`)
- Docs (ruling 4): `docs/plans/2026-11-14-budgets-data-design.md` lines 97-98 and 106 (the starts' format, which `runs` changes: edit in place); `docs/plans/2026-11-14-budgets-step1-plan.md` lines 102 and 862 (the old rule 4: a dated record, add a dated note under it, never rewrite it)
- Test: `src/budgets/__tests__/periods.spec.ts` (rewrite `:243-267`, the skip and keep, and `:278-285`, the chain; keep `:269-276`, "changes nothing with a manual start on a regular start", passing under the new rule), `engine.spec.ts`, `src/budgets/__tests__/repositoryContract.ts`, `src/db/repositories/budgets/__tests__/storage.spec.ts` (`:123-149` pins today's two formats), `src/stores/__tests__/budgets.spec.ts`; `PeriodStartDialog.spec.ts` only where its expected periods change

**Interfaces:**
- Produces:
  ```ts
  export type StartRuns = 'to_period_end' | 'one_period'
  export interface PeriodStart { /* as now */ runs: StartRuns }
  // store
  function startPeriod(periodId: ShortId, budgetId: ShortId | null, date: string, rewriteHistory?: boolean, runs?: StartRuns /* 'to_period_end' */): Promise<PeriodStart>
  /** The budget's periods around a start not yet made, as they would be: the piece the start cuts off, the new period, and the piece after it when `one_period` leaves one; each with its limit (prorated when cut short and the budget prorates). */
  function previewStart(budgetId: ShortId, periodId: ShortId, scope: 'all' | 'budget', date: string, runs: StartRuns): { period: PeriodRange; limit: MoneyAmount | null; prorated: boolean }[]
  ```
  A stored start without `runs` reads as `'to_period_end'`. Storage (`src/db/repositories/budgets/periods.ts`): a whole period's start is `"YYYY-MM-DD"` or `{"date": …, "runs": "one_period"}`; a budget's own is `{period_id, date}` with `runs` added only for `one_period`. Reading accepts either form; lists sort by date (not by the text of the array). `addStart` on a day that already has a start replaces its `runs` and keeps the id (it is name-based on the period, budget and day); so Undo after such a restart removes the start rather than restoring the previous choice, which is accepted.
- Rule 4, new (periods.ts comment and code). For a manual start D in a recurring stretch, R is the regular range holding D (salary starts included; for chains, the current grid) and L its length:
  - `to_period_end`: the running range ends on D − 1; the new one runs from D to R's end. Both are cut short with `full_days` = L. A start on R's first day changes nothing. There is no longer any skip to the following range.
  - `one_period`: the new range runs one full period from D: months and years kinds to the day before the same day `every` months or years later, or to the last day of that month when it has no such day (31 Oct runs to 30 Nov; a start on a month's last day that the definition's own day passes counts from that day); week kinds 7 × `every` days; chains re-anchor at D for the new range. On R's first day, when the calendar leaves R whole, one full period is R itself and changes nothing (a payday the weekend moved, the 31st's clamped day). It is not cut short. *(Amended 18 Nov in the E5 reviews: the month's-end clamp and the period's own start.)* The range before D is cut short with `full_days` = L. The day after the new range, unless it is a regular start, starts a range to the end of the regular range holding it, cut short with that range's length as `full_days`; then the regular rule. Chains, in both choices, return to their own anchor after the new range (`to_period_end` no longer re-anchors a chain at D at all).
  - One-offs: a start inside splits the range into two pieces, each cut short with `full_days` = the whole range's length; `one_period` is refused there ("A one-off period has no length to repeat.").
  - An earlier manual start never wins the nearest-start lookup for a period start of its own: in the one shared `restartsLanding`, which `nearestStartIn` and `followedIn` both call (`Piece` gains a `manual` flag), a regular or expected start, a salary's or a version's day that a manual start's range holds takes the first start after it, never the manual start before it. A day that only an earlier restart made a start, and that is no longer a start, takes the first start after the restart that made it; any other day keeps the nearest start for a settings version and its own day for the other followers (step 1 plan call 47; call 61 as amended). Each range still takes the settings in effect on its start. *(Amended 18 Nov in the E5 reviews.)* This one place covers all four followers of a period start: a settings version (call 47), a period definition saved "from the next period" (`followedIn`), a page order, and archive, unarchive and period switches (`spanDayOf`); so under `one_period` a restart never swallows a scheduled change (Review Focus 1).
  - Call 38a is decided (design owner, 18 Nov; accepted by Pavel, 18 Nov): a restarted period takes the settings in effect on its first day for its whole length, so with `one_period` a "this period only" 250 governs 18 Nov – 17 Dec, a change scheduled for 1 Dec applies from the period after, and the dialog previews it before Start (B11).
- Design §6.4 and the periods.ts rule-4 comment say this (ruling 4: grep "first regular start", "skipped", "not cut short" for the old words), and so do the data design and step-1 plan places listed under Files.

- [ ] **Step 1: Write the failing tests.**
  - periods.spec "a manual start runs to the period's end, both pieces cut short": Calendar month, start 18 Nov → [1–17 Nov, cut short, full_days 30], [18–30 Nov, cut short, full_days 30], [1–31 Dec, whole].
  - periods.spec "one full period, then back to the rule": `one_period` on 18 Nov → [1–17 Nov cut short 30], [18 Nov – 17 Dec, whole], [18–31 Dec, cut short, full_days 31], [1–31 Jan]. A weekly period started on a Wednesday with `one_period` never yields a range longer than 7 days.
  - engine.spec "a manual start keeps a this-period-only limit on its days": Work money 250 for November only (150 from 1 Dec, saved as the next period's start), prorating on. `to_period_end` on 18 Nov, this budget only: limits 141.67 (1–17 Nov), 108.33 (18–30 Nov), 150 (Dec). `one_period`: 141.67, 250 (18 Nov – 17 Dec), 150 × 14/31 = 67.74 (18–31 Dec).
  - repositoryContract.ts and storage.spec.ts: a start's `runs` survives writing and reading in both forms (a whole period's date or `{date, runs}`; a budget's `{period_id, date}` with `runs` only for `one_period`); a stored start without it reads `'to_period_end'`; a second `addStart` on the same day with the other `runs` replaces it and keeps the id.
  - periods.spec, one `days`-chain test per choice: after the new range the chain is back on its own anchor.
  - engine.spec, under `one_period`: a period-definition change saved "from the next period" and an archive "count this period and stop at the next" (Food archived with the stop on 1 Dec, then "Start a new period" on 18 Nov, only Food, One full period) both keep their 1 Dec day; the archive does not move to 18 Nov.
  - store spec: `previewStart` for both choices returns the pieces and limits above without writing anything; `startPeriod(…, 'one_period')` on a journey period is refused with "A one-off period has no length to repeat.".
- [ ] **Step 2: Run them; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run every budgets suite and `src/db/repositories/budgets`;** fix only expectations that pinned the old rule 4, and name each in the report. The report also names what stored chain starts now do (call 40's note to Pavel).
- [ ] **Step 5: Commit.** `feat(budgets): a restarted period runs to the period's end or one full period, prorated`

---

## Wave 2, Track B: a budget's page

Starts once A, S and E are merged. B1–B3 share the numbers block, B5–B6 the History, B7–B8 the rows: they run in that order.

### Task B1: "Allotted", and the verdict in the dial

Findings: `available-reads-as-left`, `dial-without-number`.

**Files:** Modify `src/views/BudgetView.vue`, `BudgetDial.vue`, `BudgetGauge.vue` (tick titles only), `gaugeModel.ts` (`gaugeLabel`), `budgetPage.ts`. Test: `src/views/__tests__/BudgetView.spec.ts`, `BudgetGauge.spec.ts`, `gaugeModel.spec.ts`. Fixtures inline (the harness's Food has spent 430, not 941.96); `harness.ts` is not edited.

**Interfaces:**
- Consumes: `verdictParts(view, today, thresholds, 'page')` (E1); `TotalText`/`AvailableText` `withNote` (S6); `InfoHint` (S4).
- Produces in `budgetPage.ts`: `numberLabels(settings: BudgetSettings, closed: boolean): NumberLabels` — the page's label for each number, B2 and B3 extend it; here only `allotted: 'Allotted'`.

Decisions:
- The row that holds limit + pile + moves reads **"Allotted"** (the breakdown under it as now). Design §11's row and `gaugeLabel`'s words ("… of 700.00€ allotted") change with it; identifiers stay.
- The verdict, coloured with the gauge's tone: "Available 120.00€" / "Overspent 241.96€". With the dial look it sits in the dial's middle: an HTML overlay that **`BudgetView` renders** as a sibling placed over the gauge, never inside `BudgetGauge`/`BudgetDial` (those are also drawn by `BudgetRow` in the dial look, and `BudgetGauge` wraps its children in `role="img"`, which would hide the verdict from screen readers and give every dial row a second verdict; `MoneyText` and Hide amounts work in an overlay), with a second line "<by the end> of <allotted>" ("≈ 941.96€ of 700.00€", any missing-rate note under it as in S6). With the bar look it is the first line above the numbers. It shows once.
- The ticks: each SVG tick gets a `<title>` ("Pace", "Limit") for hover; an `InfoHint`, also rendered by `BudgetView` beside the gauge and outside `role="img"`, label "About the ticks", text "The thin mark is the pace: where an even pace puts you today. The thick mark is the limit." gives them on focus and tap.

- [ ] **Step 1: Write the failing tests.** BudgetView.spec "an overspent budget says so in the dial": Food over by 241.96 → `[data-number="allotted"] dt` reads "Allotted"; `[data-verdict]` reads "Overspent 241.96€" (harness format) with the `over` tone class, and the line under it reads "941.96€ of 700.00€" (inline fixture); the fixture also has a Food row dated after today (or a move into Food), so the test discriminates: the line is the by-the-end total against Allotted (limit, pile and moves), and the assertion would fail if it read spent so far against the limit; with the bar look the verdict is above the numbers and nowhere else. BudgetGauge.spec: the label says "allotted", not "available"; the ticks have titles "Pace" and "Limit"; a row-size dial (as `BudgetRow` draws it) has no `[data-verdict]` and no `[data-info-hint]`.
- [ ] **Step 2: Run them; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the budgets view and component specs;** green.
- [ ] **Step 5: Look** at Food on both widths, dial and bar.
- [ ] **Step 6: Commit** with the design §11 row text: `feat(budgets): "Allotted", and the verdict with its amount in the dial`

### Task B2: Income budgets speak about income

Findings: `income-uses-spending-words`.

**Files:** `BudgetView.vue`, `budgetPage.ts`, `gaugeModel.ts` (aria words). Test: `BudgetView.spec.ts`, `budgetPage.spec.ts`.

Decisions (`numberLabels`):

| | spending | income | transfers into accounts |
|---|---|---|---|
| so far | "Spent so far" | "Received so far" | "Saved so far" |
| later | "Booked for later" | "Expected later" | "Booked for later" |
| the limit (breakdown) | "Limit" ("Target" for at least) | "Target" | "Target" |

- An "at least" budget shows no "Left per day"; its verdict is "Still to reach N" (N = max(0, Allotted − Received so far); income expected later does not count) or "Target reached" once received ≥ Allotted (E1's page words, computed from `view.spent`). Pace stays.
- No new field: `settings.flow` and `settings.limit_kind` decide (task file §2).

- [ ] **Step 1: Write the failing tests.** budgetPage.spec: `numberLabels` for each flow and limit kind (the table). BudgetView.spec "an income budget talks about income": an income budget made inline in the spec (the harness has none) shows "Received so far", "Expected later", "Target", the verdict "Still to reach …", and no `[data-number="left-per-day"]`; a transfers-into-accounts budget (inline) shows "Saved so far"; with income expected later that would reach the target by its end, the verdict still reads "Still to reach".
- [ ] **Step 2–4:** run (fail), implement, run (green).
- [ ] **Step 5: Look** at Demo income.
- [ ] **Step 6: Commit.** `feat(budgets): income and savings budgets use their own words`

### Task B3: Closed periods look closed

Findings: `closed-period-labels`.

**Files:** `BudgetView.vue`, `budgetPage.ts`. Test: `BudgetView.spec.ts`, `budgetPage.spec.ts`.

Decisions:
- A period whose end is before today shows: "Spent" ("Received", "Saved"), the Allotted row with its breakdown (the limit in it), the verdict in `history` mode ("over by 991.39€", "within, 81.10€ left", "short by N", "reached"), Last period and Fullness. No "Booked for later", "By the end", "Pace" or "Left per day".
- A visible line under the period label, `data-ended`: "This period ended on Sep 30". The "Showing …" banner with Back to today stays.

- [ ] **Step 1: Write the failing tests** (fixtures inline: Food over by 991.39 in October is not in the harness). "a closed period says it ended and drops the running numbers": show October → `[data-ended]` reads "This period ended on 31 Oct" (harness format); `[data-number="spent"] dt` reads "Spent"; no booked, by-end, pace or left-per-day rows; the verdict reads "over by …" or "within, … left". `numberLabels(s, true)` returns the closed set.
- [ ] **Step 2–4.**
- [ ] **Step 5: Look** at a past period of Food and of the trip.
- [ ] **Step 6: Commit.** `feat(budgets): a closed period shows its own labels and says it ended`

### Task B4: The rule line is labelled

Findings: `rule-summary-unlabelled`.

**Files:** `BudgetView.vue`. Test: `BudgetView.spec.ts`.

The line under the period reads "Counts: <summary>" ("Counts: Demo Food"); an envelope's reads "No transactions counted during this period".

- [ ] **Steps:** test "the rule line says what it is" (Food: `[data-rule]` is "Counts: Food"; an envelope made inline: "No transactions counted during this period"); run (fail); implement; run; commit `fix(budgets): label the rule line on a budget's page`.

### Task B5: History as a compact table

Findings: `history-rows`.

**Files:** `BudgetView.vue`. Test: `BudgetView.spec.ts`.

Decisions:
- `BudgetView.vue`'s own verdict-word map (lines 396-403) is deleted in favour of `verdictParts(…, 'history')` (E1); one place for the words.
- From `md` up a four-column grid with one header row: "Period", "Limit" ("Target" for at least), "Spent" (B2's words, closed: "Spent"/"Received"/"Saved"), "Verdict". Each period's dates are a link-styled Button (`link`) that shows the period. The verdict, in `history` mode, coloured with its tone, sits in the fourth column next to the numbers, not pushed to the far right.
- Below `md`: the header row is screen-reader only; each period reads on two lines, its link, then "limit · spent · verdict".
- Envelope rows keep "Held N" and the breakdown; settings-change rows span the width.

- [ ] **Steps:** tests "history is a table with one header" (one `[data-history-header]`, header texts as above), "the verdict carries its amount and colour" (October over → "over by …" with the over tone), "the period's dates look like a link" (the Button has the link variant); run (fail); implement; run; look at Food and Work money on both widths; commit `feat(budgets): history as a compact table with coloured verdicts`.

### Task B6: Scheduled changes are visible on the page

Findings: `scheduled-changes-invisible` (the page; C3 adds the form's note).

**Files:** `BudgetView.vue`, `budgetPage.ts`. Test: `BudgetView.spec.ts`.

**Interfaces:** Consumes `store.upcomingChanges(id, after)` (E4), `laterChangeNote` (`budgetForm.ts`, read only).

Decisions:
- `after` is the shown period's end (the date shown for a period with no end).
- Under the Limit line of the Allotted breakdown, one faint note per later limit change: "A change on Dec 1 still sets 200.00€.".
- At the top of History, every upcoming change, faint, `data-upcoming`: "From Dec 1: Limit 250.00€ → 200.00€ (scheduled)", other fields in the words History already uses for changes.

- [ ] **Steps:** test "a limit change for the next period shows under the limit and at the top of History" (Work money set to 150 from 1 Dec → the note under the limit and `[data-upcoming]` first in History; showing December, neither); run (fail); implement; run; commit `feat(budgets): show settings changes still to come on a budget's page`.

### Task B7: The page's transactions in the shared row, with their actions

Findings: `transaction-row-actions` (with Pavel's question under it: a kept-out transaction can be counted in, design owner's call).

**Files:** `CountedRowItem.vue`, `BudgetView.vue`, design §10.2 (the sentence on a row's "kept out by <group>" reason, which this task changes). Test: `BudgetView.spec.ts`; fixtures inline (the harness has no #max tag or transactions).

**Interfaces:** Consumes `TransactionItem`, `RowAction`, `useRowSupport` (A1).

Decisions:
- `CountedRowItem` becomes a thin wrapper of `TransactionItem`, so the row is the Transactions page's (category chips, ≈ amount, the device's row density). The list is grouped under plain day headers by counting date (`formatDayHeader`, no day totals); `order` is `'effective'` when the budget counts by the accounted day, else `'transaction_at'`; `focus` is the part's category for a split, so its chip leads with the part's amount.
- The note slot carries what is the budget's own: why ("forced in", "left out", "refund", …, the category link as now) and, when the amount the budget counts differs from what the row shows (a part, a refund's sign, another currency), "counts <amount>".
- Actions (`RowAction`s): counted by the rule, "Leave out of this budget" and, when spreadable, "Spread over periods…"; left out, "Count it again"; forced in, "Back to the rule" (and Spread when spreadable). `aria-label`s name the transaction, as now.
- Kept-out rows leave the main list: "Kept out by Personal: 82.51€" becomes a disclosure Button (`aria-expanded`) opening that group's kept-out rows, each with the action "Count in this budget" (`force(…, 'in')`; forcing wins over keep-outs, design §4.7). Rows counted once by another budget of the same group stay in the main list, as now.

- [ ] **Step 1: Write the failing tests.** "the page's rows are the Transactions page's row" (each row is a `TransactionItem`, a split row's chip shows its part); "actions sit in the row on a PC and behind ⋯ on a phone"; "a kept-out transaction can be counted in from its group's line" (open "Kept out by Personal" → the #max row with "Count in this budget"; clicking it forces it in and Spent grows by its amount); "a kept-out row is not in the main list" (before opening the line, the kept-out transaction is absent from the main list).
- [ ] **Step 2–4.**
- [ ] **Step 5: Look** at Food, phone and PC: a row is one or two lines.
- [ ] **Step 6: Commit.** `feat(budgets): a budget's transactions in the shared row; kept-out ones can be counted in`

### Task B8: "Back to the rule" can be undone

Findings: `back-to-rule-no-undo`.

**Files:** `BudgetView.vue`. Test: `BudgetView.spec.ts`.

Decision: `Undoable` gains `{ kind: 'force'; transactionId: UUID; budgetId: ShortId; was: 'in' }`; its toast text is "Back to the rule"; Undo forces it in again. Only "Back to the rule" offers it (the other actions leave the row on screen).

- [ ] **Steps:** test "Back to the rule offers Undo" (a forced-in row, Back to the rule → the toast "Back to the rule"; Undo → the row is forced in again); run (fail); implement; run; commit `feat(budgets): undo Back to the rule`.

### Task B9: A link back to Budgets

Findings: `no-back-link`.

**Files:** `BudgetView.vue`. Test: `BudgetView.spec.ts`.

Decision: above the title, on both widths, a link-styled Button (`link`, `pi pi-chevron-left`, label "Budgets", `aria-label` "Back to Budgets") to the Budgets page, carrying the `?date=` of this page's URL (`route.query.date`, the date asked for), never `store.shownDate` (B10 clamps that for one-off budgets). The Budgets page sets `store.shownDate` from its own URL on entry (its immediate watch on `dateInAddress`, checked), so the clamp does not follow it there. The label stays on a phone: it is the only way back there besides the system gesture.

- [ ] **Steps:** test "a budget's page links back to Budgets with its date" (`?date=2026-10-15` → the link's `to` is `/budgets?date=2026-10-15`); run (fail); implement; run; look; commit `feat(budgets): a back link on a budget's page`.

### Task B10: Period arrows

Findings: `journey-period-dead-end` (and the page side of `envelope-leftovers`, owned by C6). Design owner's call, task file §2.

**Files:** `BudgetView.vue`, `budgetPage.ts`. Test: `BudgetView.spec.ts`, `budgetPage.spec.ts`.

Decisions:
- One-off and no-period budgets (the settings name no period, or a named period whose definition then is a date range or a journey: read from `store.periods`/`store.periodVersions`) have **no Previous / Next arrows**. Opened on a date outside their one period, the page shows that period (the store's date shown clamped into it; the URL keeps the date asked for), with the closed labels (B3) when the period has ended and the running labels when it has not started yet (no third set: "Spent so far 0.00€" and "Booked for later" read correctly before a period starts), and a line `data-only`: "Counts only Sep 14 – Sep 30" (`periodLabel`; "Counts only from Sep 14" for one with no end). No "Showing …" banner or Back to today then.
- Recurring budgets on a date they do not count (before the start, archived): Previous shows the latest period before the date, Next the first one after, and each Button names its target ("‹ Sep 14 – Sep 30", "Oct 1 – Oct 31 ›"; on a phone the name is in the `aria-label`: "Previous period: Sep 14 – Sep 30"). The latest and first are found with `store.periodsOf`: `BudgetView`'s existing `periodBefore`/`periodAfter` move into `budgetPage.ts` as `periodsBeside(…)` (not `periodsAround`: `moveForm.ts` already exports one with another meaning, and `moveForm.ts` is M's), unit-tested in `budgetPage.spec.ts`.

- [ ] **Steps:** tests "a trip budget has no arrows and shows its one period from any date" (a trip budget made inline, with its September period, opened on 14 Nov: no arrow Buttons, its September period with "Counts only …" and closed labels), "an envelope has no arrows", "a recurring budget before its start names the first period on Next"; run (fail); implement; run; look at the trip and an envelope; commit with design §10.2's arrows sentence: `fix(budgets): no period arrows on one-off budgets; named targets on dates a budget does not count`.

### Task B11: Starting a new period shows what it does

Findings: `new-period-runs-44-days` (E5 built the rule).

**Files:** `PeriodStartDialog.vue`. Test: `PeriodStartDialog.spec.ts`.

**Interfaces:** Consumes `store.startPeriod(…, runs)`, `store.previewStart(…)` (E5); `revealRefusal`, `FormRefusal` (S1).

Decisions:
- A new choice "How long it runs", radios: "Until this period would have ended (<end>)" (`to_period_end`, preselected) and "One full period (until <end>)" (`one_period`); hidden for one-off periods.
  *Note, 18 Nov (final review):* the dialog no longer has a one-off case, since a one-off period is not restarted (call 36's note).
- Before Start, a line per piece from `previewStart`, `data-preview`: "<period label>: <limit>" ("Nov 1 – Nov 17: 141.67€", "Nov 18 – Nov 30: 108.33€"), a prorated limit faint with its source as title; it follows the date, the scope and the choice.
- Refusals follow S1's pattern.

- [ ] **Steps:** tests "Start shows the resulting periods and limits before it starts" (Work money, 18 Nov, only this budget: the two preview lines for the default; with One full period: "18 Nov – 17 Dec: 250.00€" and "18 Dec – 31 Dec: …"), "the choice reaches the store" (`startPeriod` called with `'one_period'`); run (fail); implement; run; look; commit `feat(budgets): Start a new period shows the periods and limits it makes`.

---

## Wave 2, Track C: the budget form, the rule editor, the period dialog

C1–C3 and C8 all edit `BudgetEditDialog`; the track's order keeps them apart.

### Task C1: Empty blocks are refused, and conditions read "when" / "not"

Findings: `empty-block-counts-nothing`.

**Files:** Create `src/components/TwoStateToggle.vue`. Modify `RuleEditor.vue`, `ruleTree.ts`, `budgetForm.ts` (`validateBudgetDraft`), `BudgetEditDialog.vue`, `PeriodEditDialog.vue` (its salary rule). Test: `src/components/__tests__/TwoStateToggle.spec.ts` (new), `RuleEditor.spec.ts`, `ruleTree.spec.ts`, `budgetForm.spec.ts`, `BudgetEditDialog.spec.ts`.

**Interfaces:**
- Produces `TwoStateToggle.vue`: `v-model: boolean`, props `offLabel: string`, `onLabel: string`, `ariaLabel: string`. A small `text` `secondary` Button that shows the word of its state and flips on click; `role="switch"`, `aria-checked`. One widget for every switch with two named states (no other was found, a call).
- Produces in `ruleTree.ts`: `emptyBlocks(rule: RuleNode): number[][]` (the paths of blocks with no condition).

Decisions:
- Each condition starts with the toggle "when" / "not" (off = "when"); each block with "<type> of" / "not <type> of" ("any of" / "not any of"). The "not" switch and its label go.
- A new block opens with a placeholder row "Pick a condition…" (a Button opening the condition picker); the block stays empty until one is picked.
- Save is refused while a block is empty: "This block is empty: add a condition or remove it." next to the block (`INVALID_RING`), through S1's pattern (the first empty block's placeholder takes the focus). The same in the period dialog's salary rule.

- [ ] **Steps:** tests: TwoStateToggle "shows the word of its state and flips"; RuleEditor "a condition reads when, then not" and "a new block opens with Pick a condition…"; `emptyBlocks` finds nested empty blocks; BudgetEditDialog "an empty block refuses Save next to the block" (Edit Food, Add block, Save → no scope pop-up, the block marked, `[data-refusal]` "This block is empty: add a condition or remove it."); run (fail); implement; run; look; commit `feat(budgets): refuse empty blocks; conditions read when / not`.

### Task C2: A new budget starts at the start of the current period

Findings: `first-period-prorated`, decided by Pavel. Manager's ruling 3 on the step-2 rules.

**Files:** `budgetForm.ts` (`newBudgetDraft`, the start's derivation), `BudgetEditDialog.vue` (the start field, the live count's range); docs: design §7 and the line at design L443 (Pavel's 14 Nov answer "a new budget starts on the day it is created (§7)": add a dated note under it, never reword it). Test: `budgetForm.spec.ts`, `BudgetEditDialog.spec.ts`.

Decisions:
- A new budget's start is a derived value: the start of the picked period's range holding today, for every kind of period (`placementPeriod`: the named period's own range, or Calendar month made on save). It is today only with no period, when no range of the picked period holds today (a journey not under way), or when the period is made in the form (its anchor or range start defaults to today, which makes the budget's start today for exactly those). A budget that joins an existing period does not relaunch it (Pavel, 14 Nov); this is the design owner's reading of Pavel's "period variants that explicitly require a starting date should by default start today" (decided 18 Nov; accepted by Pavel, 18 Nov): that sentence applies to the period's own start, not the budget's. It follows the period picked until typed over; faint, `DateInput`'s `source` "The start of the current period" or "Today: this period starts on its own date"; a reset Button "Use the period's start".
- The chain this keeps (ruling 3): the default start equals the start of the period holding today, so `saveNew`'s `d.start < from.start` is false and no scope pop-up opens; the budget is placed in its group from that same start (step 2 call 45); its first period is that whole period, not cut short, so the gauge shows the limit typed. A start typed earlier still asks the pop-up (step-2 P1).
- The live count covers the period holding today from the draft's start on (`previewRange` = [max(start, period start), period end]), the same start as the gauge.
- Update every copy (ruling 4): design §7's "When a new budget starts" ("on the day it is created") and the dated note at design L443, budget form comments, and TASKS.md's step-1 open call "a new budget's live count covering the whole period" (now answered): remove that call from the TASKS.md bullet, touching nothing else in it (Z2 owns the rest and the design's status line).

- [ ] **Steps:** tests: budgetForm.spec "a new budget's start follows its period" (Calendar month on 14 Nov → 1 Nov; an existing every-14-days period whose range holds today → that range's start, not today; a date-range period holding today → its start; a period made in the form with its anchor today → 14 Nov; no period → 14 Nov); BudgetEditDialog "a new budget with the default start opens no scope pop-up, and its first period has the whole limit" (Food-like budget, 830, in Household: Add budget → no pop-up; the store's view shows 1–30 Nov, not cut short, limit 830); "a typed earlier start still asks"; "the live count starts where the gauge starts" (typed start 10 Nov → the preview's range starts 10 Nov); run (fail); implement; run; look; commit `feat(budgets): a new budget starts with its current period`.

### Task C3: The suggestion says where it comes from; the limit shows a change still to come

Findings: `suggestion-unexplained` (and the form's note of `scheduled-changes-invisible`).

**Files:** `BudgetEditDialog.vue`. Test: `BudgetEditDialog.spec.ts`.

**Interfaces:** Consumes `store.suggestion(...)` (E3), `store.upcomingChanges(...)` (E4), `InfoHint` (S4), `laterChangeNote`. The form switches from `store.suggest` to `store.suggestion`; `suggest` stays in the store as E3 left it (C edits no store code).

Decisions:
- Under "Use 1,560.00€", a muted caption "median of the last 6 periods" (the number from `periods`; "median of the last period" for 1). Where the button and caption do not fit (the phone's row with the currency), the caption is an `InfoHint` with the same text.
- Under the Limit field, for an existing budget, one faint note per upcoming limit change after the period on screen: "A change on Dec 1 still sets 200.00€.".

- [ ] **Steps:** tests "the suggestion names its periods" (`[data-suggestion-source]` reads "median of the last 6 periods"), "a scheduled limit change shows under the field" (Work money with 150 from 1 Dec → the note); run (fail); implement; run; commit `feat(budgets): explain the limit suggestion; show a limit change still to come`.

### Task C4: The save pop-up explains itself

Findings: `scope-popup-no-consequences`.

**Files:** `ChangeScopeDialog.vue`, `BudgetEditDialog.vue`, `PeriodEditDialog.vue`. Test: `ChangeScopeDialog.spec.ts`, `BudgetEditDialog.spec.ts`.

**Interfaces:** `ChangeScopeDialog` gains `changes?: (string | MoneyAmount)[][]` (the title: what changed, "Limit 150.00€ → 250.00€", several joined by "; ") and `subject?: string` (default "the old settings"). Without `changes` the title stays "Change <what>". The Budgets page's reorder (`BudgetsView.vue`, D's file) passes `subject` "the old order" in D4; C keeps the default.

Decisions:
- The budget form passes the changed settings (`settingsChanges`-style lines from `budgetPage.ts`, read only) and `subject` "the old limit" when only the limit changed, else "the old settings"; the period dialog passes "the old definition". C does not edit `BudgetsView.vue`.
- After the list of choices, before the buttons, one line `data-consequence` for the choice picked: from this period on "Past periods keep <subject>."; from the next period on "This period finishes under <subject>."; this period only "The next period goes back to <subject>."; all history "Every period, past ones included, takes the change."; from today on "Days before today keep <subject>.".

- [ ] **Steps:** tests "the title names what changed" (Work money 150 → 250: the title reads "Limit 150.00€ → 250.00€"), "the line before the buttons explains the choice" (default "Past periods keep the old limit."; pick this period only → "The next period goes back to the old limit."); run (fail); implement; run; commit `feat(budgets): the scope pop-up names the change and what each choice does`.

### Task C5: A looping budget is shown, disabled

Findings: `picker-cycle-late`.

**Files:** `ConditionPicker.vue`. Test: the picker's spec (`RuleEditor.spec.ts` or new `ConditionPicker.spec.ts`).

Decisions: a budget whose rule would form a loop stays in the list, disabled, with the reason beside it ("would count Demo Food itself"); every budget item reads "<name>'s rule" ("Demo Food's rule"), as its chip does after picking.

- [ ] **Steps:** tests "a budget that would loop is listed, disabled, with why" and "budget items read Food's rule"; run (fail); implement; run; commit `fix(budgets): show a looping budget disabled in the condition picker`.

### Task C6: An envelope gets "No period"

Findings: `envelope-leftovers` (the form; B10 removes the arrows).

**Files:** `budgetForm.ts`, `BudgetEditDialog.vue`. Test: `budgetForm.spec.ts`, `BudgetEditDialog.spec.ts`.

Decision: picking "Nothing: an envelope" sets Period to "No period" as a derived value (faint, title "An envelope usually has no period"), until the user picks a period; picking another flow while the period is still derived brings back the derived default (C2's).

- [ ] **Steps:** tests "an envelope's period becomes No period, derived", "a period picked for an envelope stays"; run (fail); implement; run; commit `feat(budgets): an envelope defaults to no period`.

### Task C7: The period dialog: weekend days only when they matter; the Archive icon

Findings: `weekend-days-irrelevant`, `two-archive-buttons` (wording kept, icon added).

**Files:** `PeriodEditDialog.vue`. Test: `PeriodEditDialog.spec.ts`.

Decisions:
- The period code uses the weekend days only to move a start off a weekend (`offWeekend` in `periods.ts` returns at once for "none", for fixed and salary months alike; no other kind reads them; checked). So the weekend day boxes show only while "On a weekend day" moves the start (previous or next working day, picked or derived).
- The period's Archive button gets the budget's Archive icon (`pi pi-inbox`).

- [ ] **Steps:** tests "weekend days hide while the start stays on its day", "the period's Archive button has the inbox icon"; run (fail); implement; run; commit `fix(budgets): weekend days only when they move the start; the period's Archive icon`.

### Task C8: The live count mentions keep-outs

Findings: `live-count-vs-page`. Pavel's wording.

**Files:** `BudgetEditDialog.vue`. Test: `BudgetEditDialog.spec.ts` (the #max transaction and its Personal rule inline; the harness has no #max).

**Interfaces:** Consumes `store.preview(settings, range, owner, groupId)` and `RulePreview.kept_out` (E2).

Decision: the form passes the draft's group; when `kept_out` is not zero the count reads "33 transactions in this period, ≈ 1,024.47€; 82.51€ of it kept out by other rules" (amounts as `TotalText` shows them).

- [ ] **Steps:** test "the live count says what other rules keep out" (Edit Food in the harness household with Personal → the count ends "… of it kept out by other rules" with Max's amount); run (fail); implement; run; look; commit `feat(budgets): the live count says what other rules keep out`.

---

## Wave 2, Track D: the Budgets page

### Task D1: Group rules on the group header

Findings: `group-rules-invisible`.

**Files:** `BudgetsView.vue`. Test: `BudgetsView.spec.ts`.

Decision: after the group's name, small chips, `data-group-rules`: inside "Shared" or "Once"; toward the groups below "shared below", "keeps out below" or "keeps out of <names>" (chosen groups). Shown together they read "Once · keeps out below". Each chip's title is the group dialog's sentence for that switch.

- [ ] **Steps:** test "Personal's header shows Once · keeps out below"; run (fail); implement; run; look; commit `feat(budgets): a group's rules on its header`.

### Task D2: Hidden budgets are counted

Findings: `archived-count-zero`.

**Files:** `BudgetsView.vue`. Test: `BudgetsView.spec.ts`.

Decision: the section's Button reads "Archived budgets (0 · 1 hidden)" when any are hidden ("Archived budgets (2)" otherwise); with no archived budget left in view, "Show hidden (1)" shows without opening the empty section.

- [ ] **Steps:** tests for both; run (fail); implement; run; commit `fix(budgets): count hidden budgets in the archive's label`.

### Task D3: A new budget comes into view

Findings: `add-budget-no-feedback`. Pavel: instantly, not smoothly.

**Files:** `BudgetsView.vue`. Test: `BudgetsView.spec.ts`.

Decision: on the budget form's `saved`, once the new row is drawn, scroll it into view with `behavior: 'instant'` and highlight it briefly (a ring for about 2 s, `data-just-added`), without stealing focus.

- [ ] **Steps:** test "after Add budget the new row is scrolled to and highlighted" (`scrollIntoView` called with `behavior: 'instant'` on the new row; the row has `data-just-added`); run (fail); implement; run; look on a phone; commit `feat(budgets): bring a new budget into view`.

### Task D4: The header buttons

Findings: `reorder-primary`, `phone-header-labels`.

**Files:** `BudgetsView.vue`. Test: `BudgetsView.spec.ts`.

Decisions: the reorder mode's `ChangeScopeDialog` (`what="the page order"`) gets `subject="the old order"` (C4 added the prop; C keeps its default), so its pop-up reads "Past periods keep the old order.". In Reorder mode "Done" is the primary Button and "Add group" secondary (outlined). Sort by fullness and Reorder follow the same rule (label from `md` up, icon only below, `aria-label` always); the pressed Sort is filled (primary severity) with `pi pi-check` as its icon while pressed, `aria-pressed` as now.

- [ ] **Steps:** tests "Done is primary in reorder mode", "Sort and Reorder hide their labels below md alike", "a pressed Sort shows a check", "the reorder's pop-up reads 'Past periods keep the old order.'"; run (fail); implement; run; look at 390 px; commit `fix(budgets): Done is primary; header buttons follow one label rule`.

### Task D5: Another date shows the page as it was, or will be

Findings: `pre-start-layout-jumps` (decided by Pavel, 18 Nov; ruling 5).

**Files:** `budgetsPage.ts` (`pageSections`), `BudgetsView.vue`. Test: `budgetsPage.spec.ts`, `BudgetsView.spec.ts` (fixtures for archived budgets inline; `harness.ts` is not edited, so other tracks' counts hold).

Decisions:
- Only on a date other than today. Today's page stays as it is (the Archived section, "Starts …" rows).
- The groups, the order and the amounts are those in effect on the date (`store.arrangement` already is). A budget running on the date (its settings in effect then: `store.settingsAt(id, date)`) shows in its group as then, archived since or not, hidden or not.
- Budgets not running on the date leave the groups and are counted in two collapsed lines at the bottom: "6 budgets ended before Jul 15" (archived by then) and "2 budgets start after Jul 15" (first version after the date), each a disclosure Button listing its budgets' rows, faint. A line with none is not shown. The Archived budgets section is not shown on another date.
- The date banner adds "Order, groups and amounts as on Jul 15.".
- `inPageOrder` (the pickers' order) keeps today's behaviour.
- Update every copy: design §10.1 (Z2 folds the whole of task-file §8 there; this task writes its sentence).

- [ ] **Steps:** tests: budgetsPage.spec "a date in the past shows the budgets running then in their groups and counts the rest" (a budget archived after the date in its group; one archived before → ended; one starting after → start after); BudgetsView.spec "15 Jul: the note and the two lines" (the harness's three budgets all start 1 Oct → only "3 budgets start after 15 Jul", no ended line) and "today keeps the Archived section"; run (fail); implement; run; look at July and December; commit `feat(budgets): a date view shows the page as on that date`.

---

## Wave 2, Track M: moves, spreads and Count-in

M1–M3 run in any order; M4 runs last, after E5 is merged, since it edits `src/stores/budgets.ts`.

### Task M1: Moving money for an overspent budget

Findings: `move-from-overspent`, decided by Pavel.

**Files:** `moveForm.ts`, `MoveDialog.vue`, `BudgetSelect.vue`. Test: `moveForm.spec.ts`, `MoveDialog.spec.ts` (an overspent Food made inline; `harness.ts` is not edited). M does not edit the store or the engine.

**Interfaces:** Consumes `verdictParts(view, today, thresholds, 'side')` (E1). `BudgetSelect` gains `describe?: (id: ShortId) => NotePart[] | null` (shown after each item's name); `CarryOverFields` keeps not passing it.

Decisions: a new move opened from a budget whose shown period is over (verdict `overspent`) starts with that budget on the To side and From empty; Swap stays. Under each side, `data-side-state`: "Demo Food: over by 241.96€" (`side` words). A side's state shows only when its period is that budget's shown period or one of its history periods (`store.view(id)`: the period holding `shownDate` and up to 12 closed ones before it), and no state line shows otherwise (the period picker offers 12 periods after the current one too). The budget lists' `describe` uses `view(id).shown`.

- [ ] **Steps:** tests "a move from an overspent budget's page goes into it" (Food over → To is Food, From empty), "each side says how its budget stands", "the list shows what each budget holds"; run (fail); implement; run; look; commit `feat(budgets): a move for an overspent budget goes into it, and each side shows its state`.

### Task M2: The remainder follows

Findings: `spread-no-remainder`.

**Files:** `spreadForm.ts`, `SpreadDialog.vue`. Test: `spreadForm.spec.ts`, `SpreadDialog.spec.ts`.

Decisions: the last share is derived: the total minus the other shares, faint ("The rest of <total>") until typed over; erasing it brings the derived value back. "The shares add up to …" shows only when every share is typed. A derived last share is no change for S2's guard.

- [ ] **Steps:** tests "the last share follows the others" (54.69, first share typed 30 → last 24.69, derived), "the sum error waits until every share is typed"; run (fail); implement; run; commit `feat(budgets): a spread's last share follows the others`.

### Task M3: Count a transaction in, with the shared row and filter

Findings: `count-in-list-context`.

**Files:** `CountInDialog.vue`. Test: `src/components/budgets/__tests__/CountInDialog.spec.ts` (new if missing).

**Interfaces:** Consumes `TransactionItem`, `useRowSupport` (A1); `TransactionFilterPanel`, `TransactionFilterChips`, `matchesListFilter`, `toListFilter` (A2).

Decisions: the candidates are `TransactionItem` rows under day headers (picking a row = `open`; `buttonLabel` "Count <title> in <budget>"); above them the search box (into `state.q`), the Filter panel and its chips, over a local `ListFilterState` (not the URL); the candidates kept are those `matchesListFilter(t, toListFilter(state, tags, descriptions))` keeps.

- [ ] **Steps:** tests "candidates are the shared row, with category and converted amount", "the Filter panel narrows the candidates" (pick a category → only its rows), "picking a row counts it in"; run (fail); implement; run; look; commit `feat(budgets): Count a transaction in uses the shared row and filter`.

### Task M4: The spread names the purchase as its row does

Findings: `spread-name-differs`.

**Files:** `SpreadDialog.vue`, `src/stores/budgets.ts` (`purchaseName`). Test: `SpreadDialog.spec.ts`, `src/stores/__tests__/budgets.spec.ts`.

Decisions: the dialog's header is the row itself (`TransactionItem`, `interactive: false`); the moves' note names the purchase with the row's title (`rowText(t, …).title`), "Spread: Demo Corner Cafe", instead of the description first.

- [ ] **Steps:** tests "the Spread header is the transaction's row" and "a spread's moves are noted with the row's title"; run (fail); implement; run; commit `fix(budgets): the spread names the purchase as its row does`.

---

## Wave 2, Track F: the shared pieces in the rest of the app

Ruling 1: these apply wave 1's pieces outside budgets, as their own tasks, so Pavel or a reviewer can reject them alone. **Both are left for Pavel's call.**

### Task F1: The discard question and refused saves app-wide

**Files:** `TagEditDialog.vue`, `AccountEditDialog.vue`, `GroupingEditDialog.vue`, `TransactionDialog.vue`; tests `TagEditDialog.spec.ts`, the account dialogs' tests under `src/components/accounts/__tests__/` (new spec files where none covers the dialog), `TransactionDialog.spec.ts`, `TransactionsView.dialog.spec.ts`.

Decisions: the tag, account and account-group dialogs get `useDiscardGuard` (Escape, ✕ and Cancel ask "Discard your changes?") and S1's refusal pattern; the transaction dialog's question becomes "Discard your changes?" (one widget, one string), its pinned tests updated to the new words only.

- [ ] **Steps:** tests per dialog "Cancel on a changed form asks", "a refused Save focuses and marks the field"; run (fail); implement; run; commit `feat: ask before discarding, and show refused fields, in the tag and account dialogs`.

### Task F2: One colour-and-icon picker app-wide

**Files:** `TagEditDialog.vue`, `AccountEditDialog.vue`, `GroupingEditDialog.vue`; their specs.

Decision: each renders its look through `LookFields` (Icon, then Colour); the tag dialog's derived colour and inherited look keep their sources and reset.

- [ ] **Steps:** tests "each dialog renders LookFields"; run (fail); implement; run; look; commit `feat: one colour-and-icon picker in the tag and account dialogs`.

---

## Wave 3

### Task Z1: Browser pass

In a worktree of `budgets` with every track merged (`ux-z`), with a real install (see "Looking at a UI change"), on a fresh origin (`http://[::1]:<port>` keeps Pavel's data out) with the demo data from Settings, at 390 px and 1440 px:
- Walk task-file §7's last paragraph, which the review did not cover: Unarchive (each of its three choices); Add group and End group; "keep out of the chosen groups below"; saving a spread; a move between two periods of one budget; a transfers-into-accounts budget built end to end; period kinds other than monthly (every N days, the three week kinds, years, a date range, a journey, a payday month); "Show 12 more"; the desktop side of the off-screen errors (a short window).
- Walk every fix of this plan once, by finding slug, and the Review Focus list.
- File, do not fix: write `/Users/pavel.maminov/work/playground/moneytracker/.claude/worktrees/budgets/.superpowers/sdd/2026-11-18-budgets-ux-fixes-plan/qa-findings.md`, one entry per problem with the steps, what was seen, the width, a screenshot in `.playwright-mcp/` and a severity (major, moderate, minor, polish), and list what was walked without a problem.
- Report the checks run; anything not walked is "not run".

### Task Z2: Docs

**Files:** `docs/plans/2026-11-10-budgets-design.md`, `docs/plans/2026-11-10-budgets-decisions.md`, `TASKS.md`.

- The design: fold task-file §8 in, where earlier tasks have not already (C2 §7, E5 §6.4, D5 §10.1, B10 §10.2, B1–B3 §11): §7 the start default; §6.4 how a manual start runs; §10.1 the date view and its two lines; §10.2 no arrows for one-off and no-period budgets, named targets, closed-period labels and the "ended" line, kept-out transactions counted in; §11 "Allotted", the verdict in the dial, income and transfers-into-accounts words, closed-period labels. Add the status line's pointer (design L3, Z2's alone) to the task file and this plan. Check every §8 item is in, once.
- The decisions record: a new section "8.11 UX review (18 Nov), Pavel's comments as written" before "Open questions": for each finding with a comment, its slug and the comment copied verbatim from `$FINDINGS/<slug>.md`, plus his answer on `pre-start-layout-jumps` as the task file quotes it. Never reword an existing quote.
- TASKS.md, budgets section (Z2 owns the pointers and the long budgets bullet; wave-2 tasks only removed their own calls from it): the UX fixes done on `budgets`, with this plan's "Left for Pavel's call" items; the Undo after discarding (§1.6) as a later task; the browser pass's open findings as the manager directs.
- Commit: `docs(budgets): fold the UX fixes into the design and decisions`.

---

## Calls made

**The design owner's, in the task file (*my call*):**
1. A transaction a group above keeps out of a budget can be counted in it from the "Kept out by <group>" line, with "Count in this budget", because forcing a transaction in wins over keep-outs (design §4.7).
2. A budget with a one-off period (a date range or a journey) or with no period has no Previous / Next arrows; opened on a date outside its one period, its page shows that period with a note "Counts only <its dates>".
3. A recurring budget opened on a date it does not count (before its start, or while archived) keeps the docs' arrows: Previous goes to the latest period before that date, Next to the first one after, and each arrow names its target.
4. A period started by hand ends, by default, where the current period would have ended, with both pieces prorated; a second choice runs one full period from the new start; either way the period after goes back to the named period's own rule, and a "this period only" limit keeps applying to the days it covered.
5. The order of work: the shared transaction row and filter first, then refused saves and the discard question, then the Moderate and Major findings, then the rest.

**The manager's rulings:**
6. Each shared piece is built in one task that also applies it to every budgets form or switch, and a separate task applies it to the rest of the app, so it can be rejected alone.
7. The tracks are drawn by file ownership so they can run in parallel worktrees branched from `budgets`; inside a track the tasks run in order; the shared row, filter, refusal pattern and discard question merge first.
8. A new budget is still placed in its group from the period holding today, and setting its start earlier still asks the scope pop-up; the new default start (the start of the current period) is chosen so that, by default, the live count, the gauge and the placement all start on the same day.
9. Every task that changes a rule ("Allotted" for "Available", a new budget's start, how long a restarted period runs) updates every copy of the old words in `docs/`, `TASKS.md` and `src/` comments in the same commit.
10. On a past or future date, the Budgets page lists the budgets not running then in two collapsed lines at the bottom, "N budgets ended before <date>" and "N budgets start after <date>", and leaves out a line with none.

**This plan's (where the task file leaves a choice):**
11. The shared transaction row is a new `TransactionItem` that picks the full or compact row by the device's row density, so a budget's page shows a transaction exactly as the Transactions page does, density included.
12. A budget's page keeps the row's own amounts (the transaction's, with the "≈ €" conversion) and says what the budget counts in a note under it ("counts 54.69€") only when that differs from what the row shows, such as one part of a split or another currency.
13. A budget's page lists its transactions under plain day headers by the day the budget counts them on, without day totals.
14. The row's actions sit in the row as labelled text buttons from 768 px up, and behind one "⋯" button with a menu below it.
15. Transactions kept out of a budget by a group above leave the budget's main transaction list and are listed under their "Kept out by <group>" line; transactions counted only once by another budget of the same group stay in the main list without a new action.
16. Only the Filter panel (accounts and the five tag pickers) and its chips are extracted from the Transactions page's filter bar; the search box, Jump to a date, row density and Add stay page chrome, and the Count-in dialog keeps its own search box feeding the same filter state.
17. The Count-in dialog filters the budget's candidates in memory with a new `matchesListFilter`, tested to keep exactly the rows the Transactions page's database query returns.
18. The two-word toggle (`TwoStateToggle`) has one use: the rule editor, where conditions read "when" / "not" and blocks "any of" / "not any of"; the survey found no other switch with two named states (every other switch is on/off with one label, and the two-choice selectors show both choices already), so no app-wide toggle task exists.
19. The "(i)" widget opens on mouse hover, on keyboard focus and on a tap, and screen readers get its text as the button's description without opening it.
20. Refused saves use one helper for the transaction dialog and every budgets form: the first refused field is scrolled to the middle, focused and marked, and its reason is repeated in one line beside the footer buttons.
21. The budgets forms ask "Discard your changes?" (the task file's words) with "Keep editing" and "Discard"; derived values left derived do not count as changes.
22. The colour-and-icon picker shows Icon above Colour, the order the account, account group and budget group dialogs already use, so only the budget form changes order in budgets (and only the tag dialog in F2).
23. The setting for dates without a year offers "like dates with a year" (the default, so nothing changes until someone picks), the system's, "12 Nov" and "Nov 12"; a date of another year keeps the full date setting.
24. Only the Budgets page's date field shows the date as a short label until it is focused; other date fields (a budget's start, a period's dates, a transaction's date, a new period's start) keep showing ISO dates.
25. On the budget's page the verdict shows once: inside the dial when the page's gauge is a dial, otherwise as the first line above the numbers.
26. The line under the verdict sets what the period counts by its end against what it has allotted (limit, pile and moves), so the verdict's amount is their difference; with no pile and no moves that is the limit.
27. The dial's ticks are named by a hover title on each tick and by an "(i)" hint beside the dial for keyboard and touch.
28. An income budget's "Still to reach" is its Allotted minus what has been received so far, never below 0, and it reads "Target reached" once what has been received reaches Allotted, so income expected later in the period does not count, as the task file defines it (ruled at pre-flight).
29. A transfers-into-accounts budget says "Saved so far" and keeps "Booked for later"; an income budget says "Received so far" and "Expected later".
30. The verdict words for "at least" budgets, which the task file does not give, are "Still to reach N" and "Target reached" on the page, "short by N" and "reached" in History, "N to reach" and "reached" beside a move.
    *Amended 18 Nov (B2b, the design owner's words for a spending minimum):* a spending "at least" budget says "Still to spend N" on the page and "N to spend" beside a move, with "Target reached", "short by N" and "reached" as above; the words above stay those of income and transfers into accounts at least (call 82).
31. A closed period keeps its Allotted row with the breakdown, Last period and Fullness, and drops Booked for later, By the end, Pace and Left per day.
32. History is a four-column table from 768 px up and two lines per period below, its header then for screen readers only.
33. Upcoming settings changes show under the Limit line when they change the limit and at the top of History marked "(scheduled)"; the budget form shows the same note under its Limit field only.
34. "Back to the rule" is the only row action with an Undo, since the others leave the row on screen; its toast reads "Back to the rule".
35. The back link reads "Budgets" on every width and returns to the Budgets page on the date the budget's page shows.
36. Starting a new period offers "Until this period would have ended (<end>)" (preselected) and "One full period (until <end>)", and lists each resulting period with its limit before Start; a one-off period offers only the first.
    *Amended 18 Nov (final review, the manager's ruling):* a one-off period is not restarted at all: a budget's page does not offer "Start a new period" for a budget whose period on the date shown is a date range or a journey, and the store refuses a start in one with "A one-off period has its own dates: change them in the period instead.", so the dialog has no one-off case.
37. A manual start that runs one full period is followed by a short period up to the next regular start, prorated, rather than by a period long enough to reach the one after (which would bring back the 44-day period).
38. A settings version never lands on a manual start before its own day, so a manual start cannot pull a limit change that was saved for the next period back onto the restarted period.
38a. (Decided by the design owner on 18 Nov; accepted by Pavel, 18 Nov.) A restarted period takes the settings in effect on its first day for its whole length, so with "One full period" a "this period only" limit (November's 250.00€, restarted on 18 Nov) also governs the December days up to 17 Dec, which that choice never named; cutting the new period where the next version lands was not chosen, since it would bring back the short pieces the choice exists to avoid.
39. A manual start inside a date range or a journey splits it into two pieces, each prorated against the whole range.
    *Amended 18 Nov (final review, the manager's ruling):* the app no longer makes such a start (call 36's note); one already stored still splits the range this way.
40. Manual starts saved before this change, which carry no "how long it runs", are read as running until the period would have ended.
41. A new budget's start is a derived value that follows the period picked until typed over, with a reset: it is the start of the picked period's range holding today for every kind of period, and today only with no period, when no range holds today, or when the period is made in the form (ruled at pre-flight, confirmed by the design owner on 18 Nov).
42. The live count's keep-outs include what a "once" group gives to an earlier budget, and leave forced transactions out, as the live count always has.
43. The scope pop-up's consequence lines say "the old limit" when only the limit changed, "the old settings" for other budget changes, "the old definition" for a period and "the old order" for the page order.
44. The condition picker writes every budget as "<name>'s rule" and gives a looping one's reason as "would count <name> itself".
45. Picking "Nothing: an envelope" makes the period "No period" as a derived value; picking another kind brings the usual default back unless a period was picked.
46. The weekend day boxes show only while a start moves off a weekend, because no other period code reads them.
47. Group headers show their switches as two chips ("Once", "keeps out below"), each with the group dialog's sentence as its title.
48. After Add budget the new row is scrolled into view instantly and ringed for about two seconds.
49. The pressed Sort by fullness button is filled and shows a check mark.
50. The date view as on another date applies only to dates other than today; on today the page stays as it is, with its Archived section.
51. On another date a budget running then shows in its group whether it was archived or hidden later, and the Archived section is not shown.
52. A move opened from an overspent budget's page puts that budget on the To side and leaves From empty.
53. A spread's last share follows the others as a derived value; the sum error waits until every share is typed.
54. The Count-in dialog's rows are the shared row, picked by a click on the row, under the same Filter panel and chips as the Transactions page over a filter state of its own.
55. A spread's moves are noted with the row's title ("Spread: Demo Corner Cafe") instead of the description first, so the Moves section names the purchase as its row does.
56. The tag, account and account-group dialogs and the transaction dialog get the discard question, the refusal pattern and the look picker in their own tasks (F1, F2), so Pavel can keep or drop them.
57. `DateTimeDisplay.short` is optional, absent meaning "like dates with a year", so the 38 existing `setDateTimeDisplay({ time, date })` calls keep type-checking and S5 stays inside its own files (ruled at pre-flight).
58. `TransactionItem` takes an optional `mode` (full or compact) that defaults to the device's row density, and `TransactionDay` passes its own `mode`, so a day's rows follow its header layout and its specs stay unedited (ruled at pre-flight).
59. `revealRefusal` calls `scrollIntoView` only when the element has it, because jsdom has none, and its own spec stubs the method to assert the call (ruled at pre-flight).
60. A whole period's manual start is stored as a plain day or as `{date, runs}`, a budget's as `{period_id, date}` with `runs` added only for "one full period", and a second start on the same day replaces the first one's `runs` and keeps its id, so Undo after such a restart removes the start instead of restoring the old choice (ruled at pre-flight).
61. An earlier manual start never wins the shared nearest-start lookup, so under "One full period" a scheduled settings change, period-definition change, page order, archive or unarchive saved for the next period keeps its day instead of jumping back onto the restart (ruled at pre-flight).
    *Amended 18 Nov (E5 review rounds, the coordinator's rulings):* the protected days are a regular or expected start, a salary's own day or a version's day (a day that starts a range when nothing is started by hand); one of them that a range started by hand holds takes the first start after it. A day that only an earlier restart made a start (the day after a full period), and that is no longer a start, lands on the first start after the restart that made it, the start that follows the stretch it closed: after one full period from 18 Nov, a second restart on 3 Dec takes what was saved for 18 Dec on 3 Dec, and one on 25 Nov on 25 Nov, whichever choice it makes, and so for any number of restarts (the manager's final ruling). Any other day keeps the nearest-start rule (step 1 plan call 47): inside a full period from 18 Nov, 2 Dec lands on 18 Nov and 10 Dec on 18 Dec. An edit made after a restart writes a day whose landing a manual start decides back as saved, so a second restart or an Undo places it anew. "Stop at the next period" and the other followers of a period's start follow the same days, a salary's own day included (E5 re-review 4); any other day they keep, as step 1 plan call 47 says.
62. In both choices a chain period returns to its own anchor after the restarted range, and each choice has its own chain test, so stored chain starts stop re-anchoring the chain for good under the default (ruled at pre-flight).
63. The Budgets page's reorder passes "the old order" to the scope pop-up in D4, since that dialog sits in D's file, and C4 keeps the default words (ruled at pre-flight).
64. The Move dialog shows a side's state only when that side's period is its budget's shown period or one of its history periods, and shows no state line otherwise, so M needs no new store or engine accessor (ruled at pre-flight).
65. The dial's verdict overlay and its tick hint are drawn by the budget's page outside the gauge component, so the gauge's image role does not hide them and the Budgets page's dial rows grow no second verdict (ruled at pre-flight).
66. Wave-2 tests create their fixtures inline; only S edits the shared harness and database mock, in wave 1, adding the missing `ensure` to the rate stub; and the date view's test expects "3 budgets start after 15 Jul" from the harness's three budgets (ruled at pre-flight).
67. The period arrows' nearest-period lookup moves from the budget's page into `budgetPage.ts` under the name `periodsBeside`, because the Move form already exports a different `periodsAround` (ruled at pre-flight).
68. The Escape test for an unchanged Edit Food is part of S2, because an existing budget's derived-value watchers can write into its draft after it opens (ruled at pre-flight).
69. Only the last wave's docs task edits the design's status line and the TASKS.md pointers; every other task removes only its own call from the TASKS.md budgets bullet (ruled at pre-flight).
70. A new budget's start is the start of the picked period's range holding today for every kind, and "start today" applies to the period's own start only when the period is made in the form, which satisfies both Pavel's sentence and the task file's line (ruled at pre-flight).
71. A one-off period that has not started shows the running labels, with no third set of labels, because "Spent so far 0.00€" and "Booked for later" read correctly before it starts (ruled at pre-flight).
72. The row menu's icon is the horizontal ellipsis, the app's only one, matching the task file's "⋯" (ruled at pre-flight).
73. The lists of copies to update include the data design's description of the starts' format, the step-1 plan's old rule 4 (a dated note, not a rewrite) and Pavel's 14 Nov answer about a new budget's start (a dated note, never reworded) (ruled at pre-flight).
74. The budget page's own History verdict-word map is deleted in favour of the shared verdict words, and the period verdict's doc comment says why it differs from the gauge's `verdict()`, while the gauge's spoken label keeps its words (ruled at pre-flight).
75. The dial test adds a later-dated row or a move into the budget and asserts the by-the-end-against-Allotted reading, so a test that passes under both readings no longer pins neither (ruled at pre-flight).
76. The kept-out row's absence from the main list is asserted by B7's test, and B7 writes the design's sentence about a row's kept-out reason (ruled at pre-flight).
77. The in-memory filter repeating the database's tag match is accepted, and the parity test against the database query, which must cover each tag kind and the search, is its guard (ruled at pre-flight).
78. The form's live count places the draft's parts in the groups by each transaction's accounted date, as the engine places every row on the page, not by the day the draft counts it on, so its keep-outs agree with the page for a budget that counts by the day a transaction happened (ruled during the build).
79. The shared transaction row (`TransactionItem`) keeps an `<li>` as its root, so the Spread and Count-in dialogs wrap it in a `<ul>` (ruled during the build).
80. The look picker (`LookFields`) gives each part its own source and reset where its owner asks for them, with the source written as a line under the part, so the tag dialog keeps its inherited icon and colour, each with its own reset and a visible source, while the budget dialog keeps one reset for both (ruled during the build).
81. A budget's page treats a settings change as scheduled (a "still sets" note under the limit, a "(scheduled)" row at the top of History) only when it is dated after both today and the end of the period shown, since a change that has already happened is history (ruled during the build).
82. A budget's words follow its flow and its limit kind together: income at least (a target) reads "Received so far", "Expected later", "Target" and "Still to reach N" or "Target reached"; income at most (a cap) reads "Received so far", "Expected later", "Cap" and "Room left N" or "Over the cap by N", and "within, N left" or "over the cap by N" in History; transfers into accounts read like income with "Saved so far" and "Booked for later"; spending at least (a minimum) reads "Spent so far", "Booked for later", "Target" and "Still to spend N" or "Target reached"; only spending at most shows "Left per day"; the dial's colours, the result and the carry-over follow the limit kind alone (ruled during the build, after Pavel picked "Caps allowed, own words", replacing an earlier ruling that gave income and transfers into accounts the target's words whatever their limit kind).
83. "Over the cap by N" is written in red, while the gauge draws the part past a cap as it draws any overspend and a spending budget's "Overspent N" keeps the gauge's amber (ruled during the build).
84. A budget's transaction list and the Transactions page split their rows into days through one shared helper (`groupByDay`), so both pages group a day's rows the same way (ruled during the build).
85. The Spread and Count-in dialogs are 46 rem wide (the screen's width less 2 rem on a phone), so the shared row fits in them, rather than the shared row adapting to a narrow container (ruled during the build).
86. The Spread dialog's message about the sum is live: it shows beside the shares as soon as every share is an amount and the typed shares do not add up to the purchase, or the other shares already exceed it; a mistyped share's message waits for a refused Save, and the footer holds only the refused save's one line (ruled during the build).
87. The Count-in dialog's day headers carry no day totals, since it is a picker whose days mix rows that other rules count (ruled during the build).
88. The Spread dialog's Reset of a share shows only its icon on a phone, which CLAUDE.md's rule for icon buttons allows where there is no room for the label (ruled during the build).
89. A budget with no period, shown on another date than today, keeps the "Showing <date>" banner, since what an envelope holds changes with the date, while a one-off period with an end never shows it (ruled during the build).
90. A budget's row actions show their labels by the width of the list, not of the window: from 64 rem of list width a 15 rem track holds their short labels, and a narrower list puts them behind the same ⋯ menu the phone uses, in a 2.5 rem track (each Button keeps its name and title in the menu); it is the codebase's first container query (`@container`, `@5xl:` in `CountedRowList.vue`), and a phone shows the ⋯ menu as always (ruled during the build; listed for Pavel below).
91. A budget that does not count today (a finished date range, or a journey outside its dates) can still be archived, since archiving is the only way to retire it: its Archive dialog offers no choices, says "It counts nothing from <tomorrow> on; what it counted stays.", and stores the stop on tomorrow, so nothing it counted changes, a budget created today keeps its start, and the dialog and History name the same day (ruled during the build).
92. A budget whose own start is after today cannot be archived: its Archive dialog says "It starts on <day>: there is nothing to stop yet.", because the stored versions cannot say "never counts" and still keep the budget's settings for Unarchive (ruled during the build; listed for Pavel below).
93. The Budgets page offers "Add group" only in Reorder mode, as task D4 built it (ruled during the build).
94. The Transactions page's bar of rows dated later keeps writing the year on both dates of a range that lies within one year other than this one, because the Transactions page does not change in this iteration, while the budgets pages write that year once (ruled during the build).
95. Archive and Unarchive offer an Undo toast ("Budget archived", "Budget unarchived") as "New period started" does, and Undo restores exactly what they wrote (ruled during the build).
96. Under Hide amounts no amount reaches a title or an aria-label, and every amount written as text in the budgets dialogs reads "•••", the Spread dialog's sum messages and its footer refusal included (ruled during the build).
97. Under Hide amounts the amount inputs keep showing their numbers, typed and derived alike, a spread's shares included, as the budget form's limit and the Move amount already did (ruled during the build).
98. A transfers-into-accounts budget's rule line names its accounts ("Counts: transfers into Wallet, Savings"), followed by its rule when it has one, instead of "Counts: Any transaction" (ruled during the build).
99. The choice dialogs (Start a new period, Archive, Unarchive, Count in) close without asking "Discard your changes?", because a few radio choices are not typed work and task S2 gave the question to the five budgets forms only (ruled during the build; listed for Pavel below).
100. A one-off period (a date range or a journey) is not restarted: a budget's page does not offer "Start a new period" for a budget whose period on the date shown is one-off, and the store refuses a start in one with "A one-off period has its own dates: change them in the period instead.", because a start that split a one-off broke its page's one-period view (ruled during the build; listed for Pavel below).

## Left for Pavel's call

Pavel accepted each item marked so on 18 Nov, after each was explained to him: "All's good, thanks! And yeah, we aren't in production yet, so everything may change." (decisions record 8.11). The last five items came after that; Pavel accepted them on 24 Nov (decisions record 8.11, note of 24 Nov).

- F1: the discard question and the refusal pattern in the tag, account and account-group dialogs, and "Discard changes?" becoming "Discard your changes?" in the transaction dialog (call 56). Dropping it leaves two wordings for one question. *Accepted by Pavel, 18 Nov.*
- F2: the colour-and-icon picker in the tag, account and account-group dialogs, which moves the tag dialog's Icon above its Colour (calls 22, 56). *Accepted by Pavel, 18 Nov.*
- A budget's page following the device's full or compact row density (call 11). *Accepted by Pavel, 18 Nov.*
- Kept-out transactions moving out of a budget's main list (call 15). *Accepted by Pavel, 18 Nov.*
- The default of the new date setting: "like dates with a year", so Pavel picks "12 Nov" himself (call 23); and the short label only on the Budgets page's date field (call 24). *Accepted by Pavel, 18 Nov.*
- Manual starts saved before this change read as running until the period would have ended (call 40): Pavel's own test database may show different periods afterwards, and every stored manual start changes meaning: pieces next to it become cut short and prorated, which changes past verdicts, piles and carry-over; a start late in a period no longer swallows the next range; chain starts stop re-anchoring the chain for good (call 62). *Accepted by Pavel, 18 Nov.*
- With "One full period", a "this period only" limit governs the whole restarted period, December days included (call 38a): the one place E5 interprets the task file's "keeps applying to the days it covered" rather than executes it. The design owner decided it on 18 Nov (a restarted period takes the settings in effect on its first day; a change scheduled for 1 Dec applies from the period after; the dialog previews it before Start). Its two Undo edges, found in the E5 reviews: Undo of a full-period restart after a "this period only" limit was saved on it moves that limit to December; Undo of one after "stop at the next period" or a change "from the next period" was saved on it stops the budget on 18 Dec (December cut to 1–17 Dec), or applies the change from 1 Jan. *Accepted by Pavel, 18 Nov.*
- The reading of Pavel's "period variants that explicitly require a starting date should by default start today" (call 70): a new budget's start is the start of the picked period's range holding today, and only a period made new in the form (its own anchor or range start) starts today, so a budget joining an existing every-N-days period or a running trip does not relaunch it. Decided by the design owner on 18 Nov. *Accepted by Pavel, 18 Nov.*
- The line under the dial sets the by-the-end total against Allotted, not spent so far against the limit (call 26): it is the one reading in which that line agrees with the verdict once a pile or a move exists. *Accepted by Pavel, 18 Nov.*
- The date view only on dates other than today (call 50), and a budget archived later showing in its group on an earlier date (call 51). *Accepted by Pavel, 18 Nov.*
- The verdict words for "at least" budgets (call 30, as amended: a spending minimum says "Still to spend N"). *Accepted by Pavel, 18 Nov.*
- No app-wide task for the two-word toggle, since the survey found no other switch with two named states (call 18); Pavel may name one (the Transactions page's Full / Compact selector, say). *Accepted by Pavel, 18 Nov.*
- On a date other than today, the budgets not running then are counted in the two lines "N budgets ended before <date>" and "N budgets start after <date>", hidden ones included, so nothing disappears silently (D5). *Accepted by Pavel, 18 Nov.*
- The first container query (call 90): a budget's row actions show their labels by the list's own width, not the window's, from 64 rem of list width, and sit behind the ⋯ menu below it, on a PC too; CLAUDE.md's "One phone width" rule now says a container variant may size a part within the PC layout while phone vs PC stays `md:`. Pavel can drop it. *Accepted by Pavel, 24 Nov.*
- At 768 px with the sidebar open, a compact row's title column on a budget's page measures 0 px, against 11 px on the Transactions page: close to parity with a page that is itself unreadable there, not a fix (the B pass review's minor 6). *Accepted by Pavel, 24 Nov.*
- A budget whose own start is after today cannot be archived: its Archive dialog says "It starts on <day>: there is nothing to stop yet." (call 92). *Accepted by Pavel, 24 Nov.*
- The choice dialogs (Start a new period, Archive, Unarchive, Count in) close without asking "Discard your changes?" (call 99). *Accepted by Pavel, 24 Nov.*
- A one-off period (a date range or a journey) is not restarted: a budget's page offers no "Start a new period" for it, and the store refuses a start in it (calls 36 and 100). *Accepted by Pavel, 24 Nov.*

## Coverage

| Finding | Task | Finding | Task |
|---|---|---|---|
| `empty-block-counts-nothing` | C1 | `archived-count-zero` | D2 |
| `errors-out-of-view-phone` | S1 | `pre-start-layout-jumps` | D5 |
| `journey-period-dead-end` | B10 | `envelope-leftovers` | C6 (page side in B10) |
| `new-period-runs-44-days` | B11 (logic E5) | `history-rows` | B5 |
| `first-period-prorated` | C2 | `dial-without-number` | B1 |
| `available-reads-as-left` | B1 | `scope-popup-no-consequences` | C4 |
| `income-uses-spending-words` | B2 | `add-budget-no-feedback` | D3 |
| `scheduled-changes-invisible` | B6 (form note in C3, logic E4) | `together-less-than-sum` | S4 |
| `transaction-row-actions` | B7 (row A1) | `suggestion-unexplained` | C3 (logic E3) |
| `spread-no-remainder` | M2 | `back-to-rule-no-undo` | B8 |
| `escape-discards-edits` | S2 | `date-field-iso` | S5 |
| `group-rules-invisible` | D1 | `reorder-primary` | D4 |
| `live-count-vs-page` | C8 (logic E2) | `phone-header-labels` | D4 |
| `closed-period-labels` | B3 | `group-vs-budget-look` | S3 |
| `rule-summary-unlabelled` | B4 | `two-archive-buttons` | C7 |
| `spread-name-differs` | M4 (row A1) | `weekend-days-irrelevant` | C7 |
| `move-from-overspent` | M1 (words E1) | `no-back-link` | B9 |
| `count-in-list-context` | M3 (row A1, filter A2) | `rate-note-wraps` | S6 |
| `picker-cycle-late` | C5 | | |

37 findings, each owned by one task; a task in brackets builds a piece the owner uses.

## Appendix: conflict scan

### Tasks that share a file or an interface

| Tasks | Shared | What one produces, what the other expects | Risk |
|---|---|---|---|
| A1 → B7, M3, M4 | `TransactionItem`, `RowAction`, `useRowSupport` | A1: `interactive`, `buttonLabel`, `actions`, slot `note`, `order` | B7 needs `focus` for a split part and the note slot; M3 needs `buttonLabel`; M4 needs `interactive: false`. All in A1's Interfaces. |
| A2 → M3 | `TransactionFilterPanel`, `TransactionFilterChips`, `matchesListFilter` | A2: components over a `ListFilterState` prop, emits `change` | M3 holds the state locally; the panel must not read the URL. Stated in A2. |
| S1 → C1, B11, M1, M2, F1 | `revealRefusal`, `firstRefused`, `FormRefusal`, `INVALID_RING` | S1 wires the five forms with an order list | C1 adds the empty block to `BudgetEditDialog`'s order list and to the period dialog's; B11 adopts the pattern in `PeriodStartDialog`; M2 changes when the spread refuses. |
| S2 → C2, C6, M2, F1 | `useDiscardGuard`, `hasChanges` of each form, `FooterQuestion` moved | S2: "derived left derived is no change" | C2 (derived start), C6 (derived period) and M2 (derived last share) must keep their derived values out of `hasChanges`; F1 imports `FooterQuestion` from its new place. |
| S3 → C (BudgetEditDialog), F2 | `LookFields` | Icon then Colour, sources and reset | C tasks edit the same dialog after S3; F2 applies it to three more dialogs. |
| S4 → B1, C3 | `InfoHint` | `text`, `label` | none beyond the props |
| S5 → every date shown | `DateTimeDisplay.short` (optional), `DateInput.shortLabel` | absent or `'like-full'` keeps today's output | No spec adds `short`; `vue-tsc` stays green in the other tracks' files; the harness's day-first output is unchanged. |
| S6 → B1, D | `TotalText`/`AvailableText` `withNote`; `BudgetRow` | S6 already fixed `BudgetRow` | D edits `BudgetRow` neighbours only; B1 uses `withNote: false` in the dial. |
| S4, S5, S6 → D | `BudgetsView.vue`, `BudgetRow.vue` | edited in wave 1 before D starts | none (waves) |
| S1, S2 → F1 | `TransactionDialog.vue` | S1 swaps the focus code for the helper, S2 moves the import; F1 changes the question's words | none (waves) |
| E1 → B1, B2, B3, B5, M1 | `periodVerdict`, `verdictParts(view, today, thresholds, mode)` | the words table in E1 | B2's "Still to reach"/"Target reached" and B3/B5's history words come from E1; a task wanting other words changes E1's table, not its own copy. |
| E2 → C8 | `store.preview(…, groupId)`, `RulePreview.kept_out` | optional `groupId` | `RulePreview` gains a field: any test building a `RulePreview` literal adds `kept_out`. |
| E3 → C3 | `store.suggestion` | `suggest` kept as a wrapper | none: C3 only switches the form's call; the store is edited in wave 2 by M4 alone, after E5. |
| S → B, C, D, M | `harness.ts`, `dbInitMock.ts` | S6 adds `ensure` (resolving 0) to `StubRateService` in wave 1 | nothing edits them in wave 2; wave-2 tests build their fixtures inline, and D5 expects the harness's 3 budgets. |
| B10 ↔ M | `periodsAround` in `moveForm.ts` | B10 moves `periodBefore`/`periodAfter` into `budgetPage.ts` as `periodsBeside` | no second `periodsAround`. |
| M1 ↔ E, B | `store.view(id)` | M1 reads the shown and history periods only | no store or engine change in M1. |
| B1 ↔ D | `BudgetGauge`, `BudgetDial` | B1 draws the verdict and the tick hint in `BudgetView`, outside the gauge | the row-size dial `BudgetRow` draws has no verdict (B1's test). |
| E4 → B6, C3 | `store.upcomingChanges(id, after)` | entries per field, effective versions | B6 passes the shown period's end; C3 the period on screen's end; both render with `laterChangeNote`. |
| E5 → B11 | `startPeriod(…, runs)`, `previewStart(...)`, `PeriodStart.runs` | default `'to_period_end'` | E5 may edit `PeriodStartDialog.spec.ts` expectations; B11 edits the same spec only after E5 is merged into `ux-b`. Pavel's stored starts change meaning (call 40). |
| E5 ↔ design doc, Z2 | design §6.4 | E5 writes §6.4 | Z2 checks it rather than writing it again. |
| B1 → D | `gaugeLabel` words ("allotted") | B owns `gaugeModel.ts` | `BudgetRow`'s gauge label changes; only `BudgetGauge.spec.ts` (B's) pins the word. |
| B1, B2, B3 | `BudgetView.vue` numbers, `numberLabels` | B1 makes it, B2/B3 extend it | serial in B |
| B5, B6 | History in `BudgetView.vue` | B6 adds the scheduled rows on top of B5's table | serial in B |
| B7, B8 | rows and the Undo in `BudgetView.vue` | B8's force Undo on B7's actions | serial in B |
| B3 → B10 | closed labels | B10 shows a one-off's past period with them | serial in B |
| B9 ↔ B10 | the date a budget's page shows | B10 clamps `store.shownDate` for one-off budgets; B9's link reads the URL's date | none, as long as B9 never reads `store.shownDate` (stated in B9). |
| B10 ↔ C6 | `envelope-leftovers` | B10 removes an envelope's arrows; C6 makes the form pick No period | different files; both read "an envelope usually has no period" |
| C2, C3, C8 | `BudgetEditDialog.vue` live count and limit | C2 changes the count's range, C8 its text | serial in C |
| C4 → D4 | `ChangeScopeDialog.vue` | optional `changes`, `subject` | D4 passes `subject="the old order"` for the reorder in `BudgetsView.vue` (D's file); C4 keeps the default and does not edit that file. |
| C4 → `budgetPage.ts` | `settingsChanges` (read only) | owned by B | C4 imports it; B6 may add functions to the file but must keep `settingsChanges`' signature. |
| C3, B6 → `budgetForm.ts` | `laterChangeNote` (read only for B) | owned by C | B imports it; C must keep its signature. |
| D3 ↔ C | `BudgetEditDialog`'s `saved` emit | unchanged by C | none |
| D5 ↔ C5, M1 | `inPageOrder` (pickers' order) | D5 changes `pageSections` | `inPageOrder` keeps today's behaviour (stated in D5). |
| M1 ↔ C | `BudgetSelect.vue` | optional `describe` | `CarryOverFields` (C) passes nothing. |
| M4 ↔ E5 | `src/stores/budgets.ts` | M4 edits `purchaseName`, E5 `startPeriod` and `previewStart` | M4 starts only after E5 is merged and `budgets` is merged into `ux-m`. |
| C2, B1–B3, B10, D5, E5, Z2 | design doc, TASKS.md | each writes its own section (ruling 4) and removes only its own call from TASKS.md's budgets bullet | Different sections merge cleanly; the design's status line (L3) and the rest of that bullet are Z2's alone, so no two edits touch one line. Z2 then checks every task-file §8 item is in once. |

### Each task against itself

| Task | Agrees with itself? |
|---|---|
| A1 | Yes. The Transactions page renders `TransactionItem` and its tests stay unedited apart from the new one. |
| A2 | Yes. Search stays in the bar while Count-in feeds `state.q` itself; the matcher ignores day bounds, which Count-in does not use. |
| S1 | Yes. `PeriodStartDialog` is left to B11 on purpose. |
| S2 | Yes. The transaction dialog keeps "Discard changes?" until F1. |
| S3 | Yes. |
| S4 | Yes. |
| S5 | Yes. The default `'like-full'` reproduces today's output exactly, so only the new setting changes anything. |
| S6 | Yes. |
| E1 | Yes. The verdict comes from the ledger's `result`, as `verdict()` does. |
| E2 | Yes. "Kept out" covers groups above and a "once" group, not forced rows. |
| E3 | Yes. |
| E4 | Yes. |
| E5 | Yes, with one check for the reviewer: the engine test's 67.74 for 18–31 Dec assumes the stub takes the settings of its own start (150) and the budget prorates, and the 250 for 18 Nov – 17 Dec follows call 38a (decided by the design owner). |
| B1 | Yes. The verdict shows once (dial or bar). |
| B2 | Yes. "Still to reach" is Allotted minus received so far, as call 28 says. |
| B3 | Yes. |
| B4 | Yes. |
| B5 | Yes. |
| B6 | Yes. |
| B7 | Yes. Kept-out rows move to their line; "once" rows stay. |
| B8 | Yes. |
| B9 | Yes. It carries the URL's date, not the clamped one B10 sets. |
| B10 | Yes. A one-off budget's clamped date never shows the "Showing …" banner. |
| B11 | Yes. |
| C1 | Yes. |
| C2 | Yes. The default start equals the placement period's start, so no pop-up; a typed earlier start still asks. |
| C3 | Yes. |
| C4 | Yes. |
| C5 | Yes. |
| C6 | Yes. |
| C7 | Yes. |
| C8 | Yes. |
| D1 | Yes. |
| D2 | Yes. |
| D3 | Yes. |
| D4 | Yes. |
| D5 | Yes. Today's page is untouched; other dates hide the Archived section. |
| M1 | Yes. |
| M2 | Yes. |
| M3 | Yes. |
| M4 | Yes. |
| F1 | Yes. |
| F2 | Yes. |
| Z1 | Yes. |
| Z2 | Yes. |
