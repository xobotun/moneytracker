# Category optional on transfers; no "To sort" — design (MTKR-291)

**Status:** design, 2026-12-15, written on `main` at ca34d72b (MTKR-312 merged). Not built. The stories it adds or changes are in this commit; every new or reworded rule that the app does not keep yet is marked `[known defect]` with `Defect: MTKR-291`, and the task that builds it removes the marker and its line under "Gaps and conflicts".

**Sources:** MTKR-291 (description rewritten 2026-12-15 with Pavel's answers); the calls page [Optional Category Calls](https://claude.ai/artifact/XLfAdjVrY9zwBexgFiaza2), archived in [docs/artifacts/2026-12-14-optional-category-calls/](../artifacts/2026-12-14-optional-category-calls/); category-vs-tag decisions [§2.2](2026-10-26-category-vs-tag-decisions.md#22-categories), [§2.5](2026-10-26-category-vs-tag-decisions.md#25-synonyms-merging-and-deleting), [§2.8](2026-10-26-category-vs-tag-decisions.md#28-transaction-kinds); [balance-corrections design](2026-11-29-balance-corrections-design.md); [import map](../import-map.md). The v1.1 follow-ups are MTKR-318 (link a transfer's fee to spending) and MTKR-319 (what a correction's category means).

## 1. What Pavel decided

- **Pavel, 2026-12-14:** "Expenses and incomes always must have a category. Transfers and corrections normally don't have it. Though they may." And: "We need to drop the "To Sort" category in imports. […] user will have to enter a correct category at the time of import, rather than later."
- **Call 1, A:** a budget rule that names a category does not catch a transfer with no category; a "transfers into accounts" budget with the rule "Any transaction" counts it; the budget's row note names "no category" as the reason. Note: "We will later add more budget rules".
- **Call 2, A:** a transfer with a fee stores the moved amount as a part with no category and the fee as a part in its fee category. Note: "Maybe we can make it link somehow? Let's create a ticket for it for `v1.1`. But since that isn't going to be right away, let's somehow make it now easily linkable in the future update."
- **Call 3, B:** a balance correction may carry a category as a label only; nothing counts it. Note: "Right now with no meaningful category. Make a ticket for `v1.1` to add categories logic for them. Change the migration in-place."
- **Call 4, C:** "There is no real database anywhere yet. Just remove "To Sort" creation from the code, no need for migrations."

## 2. The stored shape of "no category"

**One shape.** A transaction always has at least one category part. "No category" is a part whose `category_id` is `null`, and only a transfer may hold one:

- a transfer with no category at all: one part, `{category_id: null, amount__from: <total from>, amount__to: <total to>}`;
- a transfer with a fee and no category for what moved: `[{null, moved → moved}, {<fee category>, fee → 0}]`;
- a transfer with a category: as today.

`categories = '[]'` is never stored. Zero parts was rejected: the four per-part loops of the budget engine (`placementsOf`, the draft preview, the limit suggestion, `salaryDaysOf`), `countsAnyPart`, `CountedAmount.part` and `budget_counts` all index parts, so an empty list would need a "virtual whole part" in each of them, and a fee-carrying transfer needs a null part anyway. With one null part all of them work unchanged. Two shapes for one meaning would hash and merge as different rows.

**Where it is made canonical.** A pure `normalisedParts(t)` beside `assertParts` in `src/db/repositories/transactionRules.ts`: an empty list becomes one null part covering both totals. `TransactionsRepository` applies it in every write path before `assertTransactionRules` and before `categoryPartsToColumn`: create, revive, update (when the patch carries `categories`, over the totals after the patch), and the import's batch path. The rules then are:

- every part's category is set on an expense or an income: a null part there throws `NoCategoryError` ("An expense or an income needs a category");
- at most one null part: a second one throws `DuplicateReferenceError` ("no category is there twice"). The import's own helpers (`eachOnce`, `mergeParts`) sum two null parts into one, which is intended; `redirectParts` never makes a null part;
- the sums, the currencies and "each category once" as today, null parts skipped by `referencesOf`;
- new: a transfer switched to an expense or an income may not keep a deleted category it held: there the category is refused even though the stored row holds it (§7). An expense or an income that already held a deleted category keeps it on any edit, as every row keeps its deleted tags: Undo of a delete (`TransactionsRepository.restore`) revives a row without the rules, and the category may have been deleted meanwhile, since a deleted row's uses do not count (`countTagUsage`). (Corrected 2026-12-15 by the T1 review: the first version refused it on any expense or income, on the premise that only a transfer switched to one could bring it there.)

**Type and mappers.** `CategoryPart.category_id: ShortId | null` (`src/db/types.ts`). The type change is what finds every reader. `categoryPartsToColumn` writes the key always, as `"category_id":null`, in the fixed key order, so one meaning is one text for `rowHash`. `categoryPartsFromColumn` reads `null` as null. Two devices that import the same line write the same text: `planTransaction` puts the main part first, then the fee parts.

**Readers that already do the right thing.** SQL that reads a part's category through `PART_CATEGORY_ID` (`countTagUsage`, `deletedCategoriesInUse`, `tagMatchSql` of the list's filter, the redirects) compares with `=` or `IN`, and NULL never matches. `carried` in `src/aggregation/rule.ts` already returns `[null]` and checks `id !== null`, so a category condition does not hold for a null part and "Any transaction" does: that is call 1's counting, with no engine change. A negated condition ("not Groceries") holds for it, as for any part outside Groceries.

**Readers that need a guard (no behaviour change).** `roleOf` calls `ctx.isIncomeCategory(p.category_id)` before its switch, and `withheldFromEarnings` likewise: `AmountContext.isIncomeCategory` takes `ShortId | null` and answers false for null. Also `whyOf` in `src/components/budgets/budgetPage.ts`, `redirectParts`, `tagHistory.ts`, `dayTotals.ts`, `filter.ts` (`carriesTag`), `changedElsewhere.ts`, and the import's code until T4 rewrites it. Two guards must not skip a null part, or they teach the wrong category:
- `mainCategory` (`memory.ts`): the biggest part still decides, and when that part has no category the answer is null, never the next part. Skipping the null part of an ATM withdrawal (no category 100.00 €, Bank fees 2.00 €) would teach the memory Bank fees for the next withdrawal, whose moved part `eachOnce` would then merge into the fee part.
- `mainCategoryOf` (`keptEdit.ts`): a null part takes part in the ranking by size; when the largest part outside the fee and tax categories has no category, the edit has no main category.

**The GitHub CSV round trip** (MTKR-291's open question). `transactions.categories` is a TEXT column: `exportTableToCsvFiles` writes the stored text, and `importCsvIntoTable` reads it back with `json_extract(value, '$.categories')` as the same string (`src/sync/csvCodec.ts`; only a nullable TEXT column turns `''` into NULL). Both `[]` and a null part round-trip. T1 adds a round-trip test with a null part.

**The salary rule** (MTKR-291's other open question). `salaryDaysOf` checks a payday month's salary rule against every transaction, transfers included, as before. A transfer with no category is caught only by a salary rule with no category condition, like every other rule. Nothing changes there.

## 3. Three "no category" states

| State | Kinds | Stored | Transaction dialog | Import review | Repository |
|---|---|---|---|---|---|
| **None by choice** | transfer | yes, a null part | the category empty, a split part "No category"; Save writes it | a proposal with a null part is complete | accepted on a transfer |
| **Must pick** | expense, income | never | the same empty value refuses Save: "Pick a category to save" | the plan's main part is a null part; `missingOf` adds `category` because of the kind; the line waits, ticked or not | `NoCategoryError` |
| **Waits on a fee question** | any, import only | never | a part under its `FEE_STAND_IN` id (`TransactionDraft.standIns`), drawn as no answer | `WaitingPart` (`Proposal.waiting`, `KeptEdit.waiting`) | never sees it: `planCommit` throws first, and a stand-in id is no tag (`TagNotFoundError`) |

- **None by choice and must pick** are one value, a null category, told apart by the kind. No transaction can be both: a transfer may have none, an expense or an income must have one. The dialog's `blockedBy`, the review's `missingOf` and the repository's `assertParts` each read the kind.
- **Waiting on a fee question** never uses null. It lives outside `categories` in the review and the kept edit, or under a stand-in id in the dialog, as MTKR-312 built it. Keep for import turns a stand-in back into `waiting`.
- **The import's `WaitingPart` narrows** to the fee and tax slots. `planTransaction` writes a main part with no guess as a null part in `categories`, not as a waiting `category` part. So `waiting` means only state 3.
- **A kept edit whose category was deleted since** (`applyEdit` resolves it to null) becomes a null part. It goes in with no category on a transfer and waits on an expense or an income (call made, §13).
- **The dialog draft.** `DraftPart.categoryId` becomes `ShortId | null`, null being the "No category" part. `TransactionDraft.category` already holds null for none.

## 4. The fee part's identity (call 2's note)

**What the stored data already says.**

- **The shape.** Every fee part the import writes on a transfer has its receiving side (`amount__to`) at 0 and the fee on its paying side. `revolutPlan.ts` writes it so for an ATM withdrawal, an outgoing line naming the other account, a pair and an incoming line in one currency. In `reviewPatch.ts`, `addPatch`, `completePatch` and `feeChangePatch` hand `withSideAmount` a fee only for a line on the paying side, so a fee split onto a row of Pavel's has 0 on the other side.
- **The line's record.** `import_lines.written.fee_part` (synced) records the fee part a line that pays out wrote, with its category and both amounts (`feePartPut` in `commitPlan.ts`). `heldFeePart` tells whether the row still holds it as written.
- **The one exception.** In `shapeSingle`'s money-in branch, a line coming in from an account in another currency gets `feeOnPaying` = 0. Its fee part is 0 → 0, and the fee disappears into the moved part's rate.

**Decision: no new field.** A transfer's fee part is a part with a category whose receiving side is 0 while its paying side is not. That holds whatever category the moved part has: none, or one the user or the memory gave. MATCH-07.10 states it as a data rule, so a test keeps it true. T4 makes two fixes:
- **The money-in exception:** the fee's paying side becomes the fee converted at the rate the paying total uses (`farSide`), and the moved part's paying side becomes the paying total minus that.
- **`applyEdit`'s spread.** A kept edit of a transfer between currencies whose typed far amount differs from its parts' receiving sides is spread by `inProportion(parts.map((c) => c.amount__from), amountTo)`. The weights are the paying sides, so the fee part would take a share of the far amount. The spread must leave a part whose receiving side is 0 at 0, and spread over the other parts.

**It survives** the dialog edits that leave the fee part alone. A user who types an amount on the fee part's receiving side has made the part his own, as `heldFeePart` already treats a fee part he changed.

**A known limit.** Each category takes one part (`eachOnce` in the plan, `redirectParts` in a tag merge). When the moved amount is in the fee's own category, the two parts become one and the fee is no longer told apart: a rule or the memory gave the moved part the fee category, or the user merged the moved part's category into the fee's. Neither happens with the defaults of call 2 A, where the moved amount has no category.

**Rejected:** a `fee` flag in the part JSON. Every constructor and merger of parts, the dialog and the tag merge would have to carry it, and it would change the text, so the hash, of every fee part. The shape already tells the fee apart. MTKR-318 can count or link a fee part by its shape, and an imported one also by its import line.

## 5. Budgets (T2)

**Counting needs no change** (§2): a null part is a part. A transfer with no category counts in a "transfers into accounts" budget whose rule holds for it ("Any transaction", an account condition), and not under a rule that names a category.

**The "no category" note (call 1).** Today a part that no budget's rule catches is not on any budget's page (`placementsOf` skips it). New:

- **When it applies.** In `placementsOf`, a part with no category of a budget counting `transfers_in` qualifies when all of these hold:
  - the flow lists the part: `countPart` is not null, so the transfer touches the budget's accounts;
  - the budget's rule in effect does not hold for it;
  - the rule names at least one category: a plain (not negated) condition on a category, reached through plain (not negated) groups (narrowed 2026-12-15 by the T2 review: a negated category holds for a part with no category, so the rule's real reason is another condition);
  - the part is not forced in or out.
- **What it does.** Such a part is listed on that budget's page with a new `PlacementReason` `{ kind: 'no_category' }`. It counts nothing: its sign is 0, like `earnings_ignored`, and it is in no total.
  - It never goes through the groups' policy, so no other budget's placement changes.
  - It is not stored in `budget_counts`: `countsOf` leaves it out, and `whyOf` in `src/budgets/counts.ts` gives null. GAUGE-19.1 already speaks of rows "counted or matched" only, so the synced derived table does not change.
- **Its note.** `budgetPage.ts`'s `whyOf` shows "no category, not counted", in the form of "interest, not counted".
- **A compound rule** ("category Savings or merchant Bank") gets the note whenever the rule names a category and does not hold for the part, even when another condition also fails. Pavel's "We will later add more budget rules" may refine this.
- **Forced in,** such a part counts, as any forced part does (GAUGE-05).

## 6. A correction's category (T1 data, T3 screen)

**Data (T1).**
- `balance_corrections.category_id TEXT REFERENCES tags(id) ON DELETE RESTRICT -- short id of a category; NULL = none (a label only)`, after `note` in migration 009, edited in place.
- `SYNC_COLUMNS.balance_corrections` gains `{ name: 'category_id', sqlType: 'TEXT', nullable: true }` after `note`.
- `BalanceCorrection.category_id: ShortId | null`, mapped by `shortIdFromNullableColumn`.
- `BalanceCorrectionsRepository.create` and `update` take it and check it with `assertTagReferences`: the tag exists, is a category, and is live unless the stored correction already holds it.
- **Nothing counts it.** Budgets, the aggregation, day totals and balances never read corrections' categories (ACCT-07.11 stands).

**On screen (T3).**
- **The correction dialog** gets an optional "Category" picker. It is a single category, never split; any live, unarchived category is offered, an income one or not. A held deleted or archived one shows as "(deleted)" or "(archived)", as the other pickers do. Picking one counts as typing for "Discard your changes?".
- **The row** in the Transactions list shows the category chip, as a transaction row does.
- **Filter and search.** `showsCorrection` shows a correction under a filter that picks only categories when its category is among the picked ones and their sub-categories. Any other tag kind picked still hides it, and so does the import chip. Under a search it shows when its note or its category's name matches.

**Tags (T3).**
- `SINGLE_REFERENCES` gains `['balance_corrections', 'category_id']`, so a merge and sync's redirect move it. `tagMergeUndo`'s `TABLES` gains `['balance_corrections', 'id']`, so Undo of a merge puts it back.
- `countTagUsage` counts live corrections too, for TAGS-06.4's and TAGS-07.1's numbers.
- A correction never stops a category's delete, and `deletedCategoriesInUse` ignores corrections (§7).

**Turning an income into a correction** carries no category: STAGE-15.3 stands. The converted income is opening money whose category belongs to the income, and MTKR-319 decides what a correction's category means.

**Not built here:** MTKR-313, "Correct balance" in the new-transaction dialog.

## 7. Tags (T3)

**Deleting a category.**
- **Used by any live expense or income** (any part): it can still only be merged. The dialog says "An expense or an income needs a category, so a category one uses can only be merged into another one." `softDelete` throws `CategoryInUseError` only for such uses. The dialog's `mustMerge` asks a new count of those uses; the confirmation's number stays `countTagUsage`.
- **Used only by transfers or corrections, or by nothing:** it is deleted after TAGS-07.1's confirmation, like any tag. Those rows keep it, hidden, and get it back when it is restored (TAGS-07.2). The confirmation's count includes corrections; its words ("Used by N transactions or accounts") stay.
- **This departs from the brief and the ticket**, which say the delete clears the category from those transfers. It is open call 1 (§12), built as recommended until Pavel answers. TAGS-07.4, SYNC-07.10, TXN-03.19's deleted case and §2's refusal of a deleted category on a transfer switched to an expense hang on it. The reference is kept, as for every other tag kind, for three reasons:
  - Restore still brings it back everywhere.
  - A savings budget whose rule names the category keeps counting those transfers in closed periods, because a rule still matches a deleted tag: "deleting a tag without sub-tags changes no budget's past" ([budgets design §7.2](2026-11-10-budgets-design.md#72-tag-changes-and-history)). Clearing the references would silently rewrite that history; GAUGE-02.7's "Rewrite history" shows the app asks before it does that.
  - No synced rows are rewritten.
  The transfers still lose the category from view, as the ticket asked.

**Sync** (SYNC-07.3, SYNC-07.10) follows TAGS-07.7, Pavel's pick A of 2026-12-10 for merchants, places and journeys: a delete made with its uses in view stands, and a use the deleting device never saw restores.
- `deletedCategoriesInUse` counts only parts of live expenses and incomes (`account_id__from IS NULL OR account_id__to IS NULL`). A category deleted on one device that an expense or an income on another device uses comes back, as now: such a use can never have been in view, since the delete was refused while it existed.
- `deletedTagsInUse` (read on each side before the merge and on the merged rows after it) also lists deleted categories with their users on transfers' parts (`transactions:<id>`) and on corrections (`balance_corrections:<id>`). `unseenUseSide` then restores a category that another device put, offline, on a transfer or a correction the deleting device never saw. One deleted with those uses in view stays deleted, hidden on those rows.
- Every device computes the same from the rows, so the devices converge.

**A deleted category on a transfer switched to an expense or an income** counts as none. The dialog shows the category as none and asks for one; the repository refuses it (§2).

## 8. The import (T4)

**What goes:**

| What | Where | Instead |
|---|---|---|
| `TO_SORT`, `toSortIdsOf`, `stagedToSort`, `anyToSort`, `toSort()`, the staged "To sort" tag | `review.ts` | nothing: no category is a null part |
| `withToSort` | `revolutPlan.ts` | nothing |
| `toSortIds` | the store; `commitPlan.ts` (`feeIds(toSortIds)`) | `feeIds` takes the fee answer only |
| `withFeePart`'s exception for a row "all in To sort" | `review.ts` | none: a row with no category is no exception |
| `mainCategoryOf`'s `toSort` parameter | `keptEdit.ts` | gone; a null part is no main category |
| the review's "To sort" stand-in in the dialog: `ImportDialogLine.standIn`, `toSortIdOf`, `toSortStandIn`, the `sorts` stand-ins | `useTransactionDialog.ts`, `dialogLine.ts`, the `standIn` prop of `TransactionDialog.vue`, `SplitEditor.vue` and `useDialogFields.ts` | the plan's null main part, which the dialog shows as "No category" (TXN-06.16) |
| the placeholder `'no-category'` and `categories: []` in `keep()` | `useTransactionDialog.ts` | the draft's own parts, a no-category part included |
| the own-moves question | below | nothing |

**The own-moves question goes:**
- the `Missing`, `PromptKey` and `GuessSource` member `transfer_category`, and `StagedAnswers.transfer`;
- `answersOf`'s `transfer` rule, `promptRule`'s case and `reviewSetup.ts`'s `transfer`;
- `createFrom`'s `pair` mapping, and the pair's fallback to `answers.transfer` in `review.ts`;
- the words in `selection.ts`, `dialogLine.ts` and `importReview.ts` (`MISSING_WORDS`), and `ruleWords.ts`'s case `transfer`;
- the `ImportRulePattern` member `{ type: 'transfer' }` in `src/db/types.ts`. The readers that pick rules by type (`answersOf`, `memory.ts`, `accounts.ts`, `pairs.ts`) pass over a leftover one, but the Rules list's `matchWords` would have no words for it: §14's reset after T4 removes any such row.

**What changes:**
- **`planTransaction`:** the main slot with no guess becomes a null part. `missing` gets `category` only when the shape is not a transfer (a side is the world). Fee and tax slots with no answer wait as before.
- **`missingOf`:** `category` when the input is an expense or an income and a part has no category, or it has no part while no fee waits.
- **`importable`:** a line is importable only when nothing is missing. `CATEGORY_MISSING` loses `transfer_category`; it still says what a proposal may lack, and every member is now held back, so `HELD_BACK` folds into `importable`. Save now's refusal names what is missing (`notYet`), as for a rate.
- **Kept edits:**
  - `feesOfEdit`'s "an edit with no part at all" becomes "an edit with no category of its own": its main part has none, and the plan's fee parts wait as before.
  - `applyEdit` keeps a deleted category's part as a null part (§3).
- **The memory:**
  - `mainCategory` keeps "the biggest part decides" and answers null when that part has none (§2). Such an example votes for none (`{ value: null }` in `decide`, as the other-account guess does), so moves of a text mostly filed with none get none. The same answer feeds the lines an Import took in `stagedChoices`, which then lead with no category.
  - Rules and examples still give a move a category the user gave such moves (open call 2, §12).
- **`dialogInputOf`:** the plan's input already holds the null main part, so the fee parts that wait are always shown; the branch "with no To sort, the fee parts are not shown" goes.
- **The fee part's identity:** the money-in fix and the `applyEdit` spread fix of §4.
- **"Import all as is"** asks "Import <n> lines as they are? <m> lines that wait stay here unless ticked; <k> of them lack a category or an account and stay until it is given." (STAGE-08.3).

**What of MTKR-312 stays:**
- the fee stand-ins (`FEE_STAND_IN`), `waiting`, `fee_slots`, `fee_fit`;
- `fee_part` with its reopen (`withMainOf`), and STAGE-08.17 and 08.18 reworded without "To sort".
- The `fee_part` reopen is not only for edits kept before MTKR-312. It also serves an edit whose dialog did not show a fee slot the plan now has, for example an edit taken over from a line it now shows in place of. So it stays.

**Optional simplification:** since no staged edit from before MTKR-312 exists (call 4 C), `KeptEdit.fee_slots` may become required and the `fee_slots === undefined` branches go. T4 decides by how much it shortens `feesOfEdit`.

## 9. Other readers (T1)

- **The Transactions row's chip** (`largestPart`, `rowModel.ts`; TXLIST-02.5) leads with the largest part that has a category, and "+N" counts only parts with one. A transfer with no category shows no chip. An ATM withdrawal of no category 100.00 € plus Bank fees 2.00 € shows the chip "Bank fees". Under a category filter the row leads with the matching part, as today (TXLIST-07.8). The badge (TXLIST-02.1) is not affected: a transfer shows ⇄.
- **The list's category filter** never shows a transfer with no category. A transfer whose fee part matches shows under that category, with the fee part's amount in the day header (TXLIST-07.7). No "No category" filter is added.
- **Spending, income and day totals** do not change: they leave transfers out (TXLIST-07.7).
- **The dialog:**
  - `blockedBy` asks for a category only on an expense or an income.
  - `categoriesOf` writes a whole null part on a transfer with none.
  - `draftFromInput` opens a null part as none, or as the "No category" part of a split.
  - The kind switch keeps whatever the category was (TXN-03.2) and invents none (TXN-03.19).
  - On a transfer, clearing a split part's category makes it the "No category" part. A transfer holds at most one, so clearing a second one adds it to that part.
- **Demo data** (`demoData.ts`) loses "Demo Money moves" › "Demo Transfers". Its transfers are written with no category.

## 10. Stories

The next free IDs were taken on `main` at ca34d72b. The clash check of the ticket-pipeline retro found no unmerged `mtkr-*` or `docs-*` branch that adds a story ID.

| ID | Change | Task | Tagged tests that change |
|---|---|---|---|
| TXN-03.9 | narrowed to the journey; the category moves to TXN-03.18 | — | none |
| TXN-03.18 | **new**: a transfer's category is optional | T1 | — |
| TXN-03.19 | **new**: a kind switch invents no category; a deleted one counts as none | T1 | — |
| TXN-06.1 | narrowed to expenses and incomes | — | none |
| TXN-06.11 | narrowed to expenses and incomes | — | none |
| TXN-06.16 | **new**: the "No category" part of a transfer's split | T1 | — |
| TXN-11.2 | "no category" narrowed to an expense or an income | — | none |
| ACCT-07.2 | "no category" dropped from what a correction lacks | T1 | `balanceCorrectionsSchema.spec.ts` (column list) |
| ACCT-07.14 | **new**: a correction's category, a label only (data) | T1 | — |
| ACCT-07.15 | **new**: the correction dialog's Category field | T3 | — |
| TXLIST-02.5 | reworded: a split's chip skips a part with no category | T1 | none expected |
| TXLIST-13.4 | narrowed to a correction with no category | — | none |
| TXLIST-13.10 | **new**: a correction's category in the row, the filter and the search | T3 | — |
| GAUGE-03.9 | **new**: a transfer with no category, and the "no category" note | T2 | — |
| GAUGE-10.2 | reworded: the note list gains "no category, not counted" | T2 | none expected |
| TAGS-06.14 | **new**: a merge moves a correction's category; Undo restores it | T3 | — |
| TAGS-07.4 | reworded: only an expense or income use forces a merge | T3 | none |
| SYNC-07.3 | narrowed to a live expense or income | — | none |
| SYNC-07.10 | **new**: a category only transfers or corrections use: a delete in view stands, an unseen use restores | T3 | — |
| MATCH-06.7 | "To sort" dropped from its last sentence | — | none |
| MATCH-07.3 | example reworded: the top-up's moved amount has no category | T4 | any asserting its category |
| MATCH-07.7 | reworded: only an expense or an income needs a category | T4 | none |
| MATCH-07.10 | **new**: the fee part's shape on a transfer | T4 | — |
| MATCH-08.4 | **retired**, replaced by MATCH-08.5 | T4 | none |
| MATCH-08.5 | **new**: a move between own accounts needs no category; no question | T4 | — |
| MATCH-14.8 | reworded: no "To sort"; an expense or income waits, a transfer goes in | T4 | none |
| MATCH-14.12 | "To sort" dropped; MATCH-08.5 named | — | any that assert "To sort" |
| MATCH-14.14 | "To sort" → "kept with no category" | — | `importReviewSpread.spec.ts`: its title names To sort |
| STAGE-04.9 | "never gives To sort" dropped | — | any that assert it |
| STAGE-04.16 | reworded: no faint "To sort" part | T4 | `useTransactionDialogFeeParts.spec.ts` (the "To sort" case) |
| STAGE-07.1 | reworded: the own-moves question goes | T4 | any naming it |
| STAGE-07.10 | reworded: its own-moves words go | T4 | any naming it |
| STAGE-08.2 | reworded: a ticked incomplete line no longer goes in | T4 | any naming it |
| STAGE-08.3 | reworded: the question's words | T4 | `ImportActionBar.spec.ts` if it checks them |
| STAGE-08.4 | **retired**, replaced by STAGE-08.19 | T4 | none |
| STAGE-08.6 | **retired**, replaced by STAGE-08.19 | T4 | none |
| STAGE-08.17 | reworded without "To sort" | T4 | the cases on "To sort" in `importReviewFeeOpen.spec.ts`, `useTransactionDialogFeeParts.spec.ts` and `review.spec.ts` |
| STAGE-08.18 | "other than To sort" dropped | T4 | the case on "To sort" in `importReviewFeeOpen.spec.ts`, if any |
| STAGE-08.19 | **new**: an expense or income line with no category waits, ticked or not | T4 | — |
| STAGE-16.6 | "To sort" dropped from the list | — | any that assert it |

- **Behaviour-change lines.** A task that changes, deletes or retitles a test tagged with one of these IDs gives `Behaviour-change: <ID> <what changed> (MTKR-291, <the call>)` in its commit or through `merge-task.sh --trailer`. `useTransactionDialogToSort.spec.ts` goes whole in T4.
- **Rules only narrowed** (TXN-03.9, TXN-06.1, TXN-06.11, TXN-11.2, ACCT-07.2, TXLIST-13.4, SYNC-07.3, MATCH-06.7, MATCH-14.12, MATCH-14.14, STAGE-04.9, STAGE-16.6) still hold of today's app and carry no marker.
- **Every new or reworded rule** that today's app does not keep is marked `[known defect]`. The task in the table removes the marker and its gaps line. This is new for a design commit: some of these rules have tagged tests that pass on `main` today (STAGE-08.17 alone has about 20), for the parts of the rule that do not change.
- **STAGE's "Declined or undecided" line on page call 42** is closed: it stood on "To sort".

## 11. The build split

**Order: T1, then T2, T3 and T4 in parallel. T1 goes first, alone.** The type change breaks type-check in about 30 files at once. T1 leaves everything compiling, and T2, T3 and T4 start in parallel once it merged. Each later task owns its files exclusively; the files T1 touches only for a null guard are T1's until it merges.

- **T1: the data rule, the dialog and the corrections' column.** Review: yes (synced shape, sums, schema).
  - It owns:
    - `src/db/types.ts`, `src/db/columnMappers.ts`, `src/db/errors.ts`;
    - `src/db/repositories/transactionRules.ts`, `src/db/repositories/TransactionsRepository.ts`, `src/db/repositories/BalanceCorrectionsRepository.ts`;
    - `src/db/migrations/009_balance_corrections.ts`, `src/sync/syncColumns.ts` and their specs;
    - `src/transactions/draft.ts`, `draftSplit.ts`, `rowModel.ts`, `filter.ts`, `dayTotals.ts`, `changedElsewhere.ts`, `demoData.ts`;
    - `src/components/transactions/dialog/SplitEditor.vue` (the "No category" part) and the category picker if it needs a clear;
    - `src/components/transactions/rowShared.ts`, `TransactionRowCompact.vue`;
    - `src/aggregation/amounts.ts`, `src/aggregation/rule.ts`.
  - It adds null guards with no behaviour change in `src/db/tagReferences.ts`, `src/budgets/tagHistory.ts`, `src/components/budgets/`, `src/import/`, `src/stores/importReview.ts`, `src/components/import/` and `src/views/useTransactionDialog.ts`.
  - Its tests:
    - the rules: a null part refused on an expense or an income, `[]` normalised, two null parts refused;
    - a CSV round trip with a null part;
    - the draft's kind rules and the demo data;
    - an engine test that a transfer with no category counts under "Any transaction" and not under a category rule (GAUGE-03.1, GAUGE-03.5).
  - Its stories: TXN-03.18, 03.19, 06.16, TXLIST-02.5, ACCT-07.14.
- **T2: the budgets' "no category" note.** Review: yes (budgets). It owns `src/budgets/engine.ts`, `src/budgets/types.ts`, `src/budgets/counts.ts`, `src/components/budgets/budgetPage.ts` (and `CountedRowItem.vue` if the note needs it). Stories: GAUGE-03.9, GAUGE-10.2.
- **T3: tags and corrections on screen.** Review: yes (tags, sync repair).
  - It owns:
    - `src/db/repositories/TagsRepository.ts`, `src/db/tagReferences.ts` (`deletedCategoriesInUse`, `deletedTagsInUse`, `SINGLE_REFERENCES`, `countTagUsage`), `src/db/tagMergeUndo.ts`, `src/sync/repairTags.ts`;
    - `src/components/tags/TagEditDialog.vue`, `src/stores/tags.ts`;
    - `src/components/transactions/CorrectionDialog.vue`, `CorrectionRow.vue`;
    - `src/transactions/correctionForm.ts`, `correctionRows.ts`;
    - `src/views/useTransactionList.ts` and `src/stores/transactions.ts` for the corrections' search.
  - Stories: TAGS-06.14, TAGS-07.4, SYNC-07.10, ACCT-07.15, TXLIST-13.10.
- **T4: the import.** Review: yes (import writes).
  - It owns:
    - `src/import/` (`types.ts`, `revolutPlan.ts`, `review.ts`, `reviewSetup.ts`, `keptEdit.ts`, `commitPlan.ts`, `memory.ts`, `reviewPatch.ts`);
    - `src/stores/importReview.ts`, `src/components/import/`;
    - `src/views/useTransactionDialog.ts`;
    - `src/components/transactions/dialog/TransactionDialog.vue`, `SplitEditor.vue` (its `standIn` prop only), `useDialogFields.ts`;
    - `src/transactions/draft.ts` (the comment on `PartStandIn`);
    - the `ImportRulePattern` member in `src/db/types.ts` (no other task touches that file after T1);
    - `docs/import-map.md`.
  - Stories: MATCH-07.3, 07.7, 07.10, 08.4 (retired), 08.5, 14.8; STAGE-04.16, 07.1, 07.10, 08.2, 08.3, 08.4 (retired), 08.6 (retired), 08.17, 08.18, 08.19.

T4 is the largest. If it must be cut, its own-moves question (MATCH-08.5, STAGE-07.1, STAGE-07.10) is the part that can go second, after the "To sort" removal.

**CLAUDE.md** is the coordinator's. The facts that change:
- "Tags": a part's category may be null, on a transfer only; never an empty list.
- `TagsRepository.merge`: also a correction's category.
- "Sync tables": `balance_corrections.category_id`.
- "Requirements", balance corrections: a category as a label only.

## 12. Open business calls

Both are built as recommended until Pavel answers. Each is cheap to change before real data exists.

**Call 1. Deleting a category that only transfers or corrections use: keep it on them, hidden, or clear it from them?**
- **Now:** a category any transaction uses cannot be deleted, only merged. The brief and the ticket say such a category "may be deleted, and those transfers lose it".
- **A, recommended:** it is deleted like any other tag. The transfers and corrections keep the reference, hidden, and get it back when it is restored (TAGS-07.2).
- **B:** the delete clears it from those transfers and corrections: they become rows with no category, and a restore does not give it back.
- **Example:** Savings is used by 12 transfers, and the budget "Vacation fund" has the rule category Savings. With A the 12 transfers show no category, the budget's closed months keep counting them, and Restore brings Savings back on all 12. With B the 12 transfers have no category for good, and the budget's closed months lose those 12 transfers without asking.
- **Why A:** every other tag kind is deleted this way. It changes no budget's past (budgets design §7.2), and GAUGE-02.7 shows the app asks before it rewrites history. A rewrites no synced rows.
- **If the guess is wrong:** going from A to B means a rewrite of those rows on delete, and a question for budgets whose rules name the category (T3, about a day). TAGS-07.4, SYNC-07.10, TXN-03.19's deleted case and §2's refusal of a deleted category on a transfer switched to an expense are written for A. Under B a transfer never holds a deleted category, so the last two become moot but harmless.

**Call 2. Does the import's memory still give a move between the user's own accounts a category?**
- **Now:** the memory (a rule, or the category earlier lines of the same text got) beats the one-time answer (MATCH-08.4).
- **A, recommended:** the memory and the user's rules still apply; only the one-time answer goes. An earlier move of the text that has no category votes for none, so a text mostly filed with none gets none.
- **B:** every move imports with no category, whatever the memory says.
- **Example:** the user filed his last five "To EUR Trip fund" moves under Travel savings. With A the next one takes Travel savings; with B it has none, and he files it again each time.
- **Why A:** it follows Pavel's "though they may" without asking, the way every other line learns from his choices (MATCH-14). An "Always" rule he ticked for that text is his explicit choice, and B would ignore it.
- **If the guess is wrong,** it is cheap to change: one branch in the memory, no stored data. MATCH-08.5 is written for A.
- **2026-12-15, the coordinator's call after the T4 review:** a vote for none from the memory does not stop a line following another line's choice in this review (MATCH-14.12): with five earlier "To EUR Trip fund" moves in no category, a category kept on one such line in the review is followed by the others of its text; with none kept, the vote for none stands. A real category from the memory still beats following. A pair still reads the memory alone (MATCH-14.12), so a pocket move's two lines follow no choice.

## 13. Calls made

- "No category" is one part with a null category, never an empty list; the repository makes `[]` canonical and refuses a second null part. **Sensible.**
- The import's helpers sum two null parts into one; the repository refuses them. **Sensible.**
- A transfer switched to an expense or an income may not keep a deleted category; an expense or an income that already held one keeps it (an Undo of its delete can bring it back after the category was deleted). **Sensible.**
- A transfer's fee part is told by its shape: receiving side 0, paying side the fee. No flag is added. The import's one exception, an incoming fee between two currencies, gets the converted fee on its paying side, and `applyEdit`'s spread of a typed far amount leaves the fee's receiving side at 0. **Sensible.**
- `mainCategory` and `mainCategoryOf` let the biggest part decide, so a transfer whose biggest part has no category teaches no category, never its fee's. **Sensible.**
- The budget note reads "no category, not counted". It shows only on a "transfers into accounts" budget whose rule names a category, and is never stored in `budget_counts`. A compound rule shows it whenever the rule names a category and fails. **May be controversial** (the compound case).
- A correction's category may be any live category, an income one or not; single, never split. The row shows it as a chip, the category filter and the search find it, and the import chip still hides it. **Sensible.**
- Turning an income into a correction carries no category (STAGE-15.3 stands). **Sensible.**
- After a sync, a category deleted with its transfer and correction uses in view stays deleted, and one that another device used unseen on a transfer or a correction comes back, as TAGS-07.7 does for a merchant. **Sensible:** it follows Pavel's pick A of 2026-12-10.
- The delete confirmation counts corrections among the uses, under its present words "transactions or accounts". **Sensible.**
- The Transactions row's chip leads with the largest part that has a category. **Sensible.**
- In a transfer's split, clearing a second part's category adds it to the existing "No category" part. **Sensible.**
- A kept edit on a transfer whose category was deleted since goes in with no category; on an expense or an income it waits. **Sensible.**
- On a row of the user's, a line whose fee needs a part of its own waits for the fee question; no row is an exception any more. **Sensible.**
- "Import all as is" asks with the words of §8. **Sensible.**
- Demo transfers have no category, and "Demo Money moves" › "Demo Transfers" are no longer made. **Sensible.**

## 14. Resets and records

- **Migration 009 is edited in place** (T1). Delete the local `moneytracker` IndexedDB database (also the Playwright MCP browser's) and reset any test remote.
- **The staging database must be reset after T4** (call 4 C; Discard, or delete the `moneytracker-import` IndexedDB database). A staging database from before T4 may hold the staged "To sort" tag and kept edits whose parts name it. T4's review no longer knows that id, so an Import would create "To sort" as an ordinary category.
- **Do both resets once, after the later of T1 and T4 lands.** An app database used for importing before T4 may hold a `transfer` import rule (the removed own-moves answer), which the Rules list could not word.
- **Records noted in this commit, Pavel's words untouched:**
  - dated notes under category-vs-tag decisions §2.2, §2.5 (Deleting) and §2.8;
  - a dated note in the budgets design §7.2 ("A category in use cannot be deleted at all");
  - a dated note in the corrections design ("Calls made", What a correction is);
  - dated notes in the import design §9.5, §10 and §11.1.
- **`docs/import-map.md`** describes code, so T4 updates it when the code changes.
