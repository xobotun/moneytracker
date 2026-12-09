# PERIOD coverage

Checked: 2026-12-10 against `src/` and its tests at commit f60cb5c; story file as of the same day.
Summary: 84 rules — tested 65, partly 11, untested 5, differs 0, not built 0, gap/conflict answered by the app 3, defects confirmed 0 / fixed 0.

Test paths are shortened: `P` = `src/budgets/__tests__/periods.spec.ts`, `E` = `src/budgets/__tests__/engine.spec.ts`, `S` = `src/stores/__tests__/budgets.spec.ts`, `D` = `src/components/budgets/__tests__/PeriodEditDialog.spec.ts`, `F` = `src/components/budgets/__tests__/periodForm.spec.ts`, `SD` = `src/components/budgets/__tests__/PeriodStartDialog.spec.ts`, `BV` = `src/views/__tests__/BudgetView.spec.ts`, `BE` = `src/components/budgets/__tests__/BudgetEditDialog.spec.ts`, `R` = `src/db/repositories/budgets/__tests__/storage.spec.ts`. Code: `periods.ts` = `src/budgets/periods.ts`, `store` = `src/stores/budgets.ts`.

| Rule | Status | Level | Tests | Code | Note |
|---|---|---|---|---|---|
| PERIOD-01.1 | tested | store | S › "changes a period definition from the next period"; D › "says how many budgets use the period" | store:1564 | The store test reads one budget's periods; the dialog test has the three users. |
| PERIOD-01.2 | tested | component | D › "says how many budgets use the period" | src/components/budgets/PeriodEditDialog.vue:232-235,673 | Also "Not used by any budget." |
| PERIOD-01.3 | tested | component | BE › "makes Calendar month on save when no period has that name"; `src/components/budgets/__tests__/budgetForm.spec.ts` › "Calendar month, made on save, starts on the 1st of the month holding today" | src/components/budgets/budgetForm.ts:30-42 | |
| PERIOD-01.4 | untested | — | none | src/components/budgets/PeriodEditDialog.vue:55; src/components/budgets/periodForm.ts:16-25 | No test lists the eight kinds or checks the week-kind selector; `KIND_OPTIONS` is built from the eight labels. |
| PERIOD-01.5 | tested | calc | F › "defaults for each kind" | src/components/budgets/periodForm.ts:46 | Asserts every default of the rule. |
| PERIOD-01.6 | tested | calc | F › "refuses every 0, day 32, a range ending before it starts, no journey, an empty salary rule"; D › "shows its field errors red in both themes" | src/components/budgets/periodForm.ts:91 | Empty name and month 13 included. |
| PERIOD-01.7 | partly | component | D › "refuses an empty block in the salary rule next to the block, and focuses its row"; D › "refuses a salary rule with no condition and stays open" | src/components/budgets/PeriodEditDialog.vue:197,221 | Focus and the repeated reason are asserted for the empty block; scrolling into view and the footer summary for the other fields (journey, day) are not. |
| PERIOD-02.1 | tested | calc | P › "counts every 3 months from the anchor, before it too" | periods.ts:763 | |
| PERIOD-02.2 | tested | calc | P › "takes a month day past the end as the last day" | periods.ts:763,919 | Same dates as the rule's example, in 2026. |
| PERIOD-02.3 | tested | calc | P › "moves a payday on Saturday 25 Oct 2025 to Friday 24 Oct" | periods.ts:763 | Asserts a 32-day month, not cut short; 28 and 33 days not asserted. |
| PERIOD-03.1 | tested | calc | P › "moves a payday on Saturday 25 Oct 2025 to Friday 24 Oct"; P › "shifts to the next working day or not at all" | periods.ts:887 | |
| PERIOD-03.2 | tested | calc | P › "starts on the salary day inside the window"; P › "one full period from a start the weekend moved is its regular range" | periods.ts:763 | |
| PERIOD-03.3 | untested | — | none | periods.ts:887 | Every test uses weekend `[6, 7]`; no calc test with Friday and Saturday. |
| PERIOD-03.4 | untested | — | none | periods.ts:887-892 | No test ticks all seven days (code returns the day unmoved). |
| PERIOD-03.5 | tested | component | D › "weekend days hide while the start stays on its day" | src/components/budgets/PeriodEditDialog.vue:127 | |
| PERIOD-03.6 | tested | component | D › "the picked weekend shift resets to the derived one"; D › "the derived weekend shift names its source in a faint line, and its Reset shows on a phone"; F › "the weekend shift follows the day until picked" | src/components/budgets/periodForm.ts:41; src/components/budgets/PeriodEditDialog.vue:156-161 | |
| PERIOD-04.1 | tested | component | D › "creates a payday period and emits it"; D › "a salary month with no salary rule shows the rule" | src/components/budgets/PeriodEditDialog.vue:426 | |
| PERIOD-04.2 | partly | calc | P › "starts on the salary day inside the window"; F › "defaults for each kind" (7 and 7) | periods.ts:808-846,909 | No test has two matches in one window (first wins); the editable day counts are not asserted. |
| PERIOD-04.3 | tested | component | D › "words the salary search as a salary, not as what a budget counts"; D › "refuses a salary rule with no condition and stays open" | `src/components/budgets/periodForm.ts:91` | |
| PERIOD-04.5 | tested | calc | P › "takes a salary booked ahead of today as arrived" | periods.ts:827 | |
| PERIOD-04.6 | tested | calc | P › "lets the running period run on while a late salary is awaited"; P › "estimates the boundary before the expected day while the window is open" | periods.ts:836-845 | |
| PERIOD-04.7 | tested | calc | P › "starts on a salary that came after the expected day"; P › "a salary that never arrives starts the period on the expected day" | periods.ts:836 | |
| PERIOD-04.8 | tested | calc | P › "starts on the salary day inside the window"; P › "tiles the days with the ranges periodAt gives, through definition changes and manual starts" | periods.ts:797,836 | No gap or overlap is asserted over salary kinds; the exact 23 Oct / 20 Nov example is not. |
| PERIOD-04.9 | untested | — | none | src/budgets/engine.ts:406-427 | No test changes the salary rule between versions and checks that a salary on the older day still counts. |
| PERIOD-04.10 | partly | repo | `src/db/__tests__/tagReferences.spec.ts` › "a salary rule in a named period's history is rewritten"; S › "keep history widens a payday month's salary rule, so the copy's salaries start it" | src/db/tagReferences.ts:46; src/sync/repairTags.ts:137 | Merge and keep history are asserted; the sync repair (`redirectTagReferencesByMap`) has no test on a period row. |
| PERIOD-04.11 | partly | repo | `src/db/repositories/__tests__/AccountsRepository.spec.ts` › "refuses to delete an account a named period's salary rule names"; "names every budget and period naming it, sorted" | src/db/budgetReferences.ts:46 | Archiving staying possible is not asserted here. Recheck: the refusal naming the period is asserted; that archiving the account stays possible is not. |
| PERIOD-04.12 | partly | calc | P › "a salary that never arrives starts the period on the expected day" | periods.ts:767-772,818-826 | The shifted expected day (24 Oct) is asserted; the window's own ends around it (16 Oct – 30 Oct) are not. |
| PERIOD-05.1 | tested | calc | P › "chains days, before the anchor too" | periods.ts:704 | |
| PERIOD-05.2 | partly | calc | P › "cuts calendar weeks at the month end"; P › "leaves a calendar week that fits its month whole" | periods.ts:714 | A Sunday week start is not asserted. Recheck: only Monday weeks are asserted with exact ranges; the Sunday-start example (1, 8, 15 Nov) is not, and the Wednesday start in the tiling test checks no dates. |
| PERIOD-05.3 | tested | calc | P › "restarts month weeks on the 1st" | periods.ts:729 | |
| PERIOD-05.4 | tested | calc | P › "chains weeks" | periods.ts:704 | Every 2 weeks only. |
| PERIOD-05.5 | tested | calc | P › "puts Feb 29 on Feb 28 in other years"; F › "defaults for each kind" | periods.ts:746 | Start 1 Feb is not asserted; the same code runs. |
| PERIOD-05.6 | tested | calc | P › "puts Feb 29 on Feb 28 in other years" | periods.ts:746 | |
| PERIOD-06.1 | partly | calc | P › "gives a date range one period"; F › "refuses every 0, day 32, a range ending before it starts, no journey, an empty salary rule" | periods.ts:619-623 | The reversed range giving no period is not asserted in `periodAt` (the form refuses it, and code returns none). |
| PERIOD-06.2 | tested | store | S › "a transaction on a journey with no typed dates gives its budget a period"; S › "reads the journey dates when working an edit out" | store:547-553,809 | A typed edit of the journey's dates (5–12 to 5–14 Dec) is not asserted; the same watcher serves both. |
| PERIOD-06.3 | tested | calc | P › "takes a journey's dates" | periods.ts:619 | |
| PERIOD-06.4 | partly | repo | `src/db/__tests__/tagReferences.spec.ts` › "a journey period's journey is rewritten" | src/db/tagReferences.ts:59 | Merge asserted; the sync repair has no test on a period row. |
| PERIOD-06.5 | app: no offer to add the journey to the rule is built; picking a journey only sets the period | — | none | src/components/budgets/BudgetEditDialog.vue | No test pins it; no code found that adds a journey to a rule when it is picked. |
| PERIOD-06.6 | tested | component | BE › "with no period the start says it is today, not that a period starts"; `src/components/budgets/__tests__/budgetForm.spec.ts` › "an envelope has none; every other flow has Calendar month" | src/components/budgets/budgetForm.ts:98 | |
| PERIOD-07.1 | tested | calc | P › "cuts calendar weeks at the month end"; P › "restarts month weeks on the 1st"; `src/budgets/__tests__/budgetPeriods.spec.ts` › "starts a budget created inside a calendar month cut short" | periods.ts:529; src/budgets/budgetPeriods.ts | |
| PERIOD-07.2 | tested | calc | P › "moves a payday on Saturday 25 Oct 2025 to Friday 24 Oct"; P › "takes a journey's dates" | periods.ts:649 | Asserts `cut_short: false`; the limit staying whole is E's "prorates a first period cut short, unless told not to". |
| PERIOD-07.3 | tested | calc | E › "prorates a first period cut short, unless told not to"; `src/components/budgets/__tests__/budgetPage.spec.ts` › "prorates a cut-short period by days, as the engine counts it" | src/budgets/engine.ts:938-945 | |
| PERIOD-07.4 | tested | page | `src/views/__tests__/BudgetsView.spec.ts` › "a prorated amount available looks derived, naming the days" | src/components/budgets/budgetPage.ts:81-101 | |
| PERIOD-07.5 | tested | calc | E › "prorates a first period cut short, unless told not to"; `src/budgets/__tests__/budgetPeriods.spec.ts` › "starts a budget created inside a calendar month cut short" | src/budgets/budgetPeriods.ts | Start 10 Nov, 21 days; 700 limit instead of the rule's 300. |
| PERIOD-08.1 | tested | page | BV › "Start a new period asks the whole named period or only this budget" | src/views/BudgetView.vue:785 | |
| PERIOD-08.2 | tested | page | BV › "Start a new period restarts the period the budget is on today, whatever period is shown"; S › "refuses an earlier day unless history is to be rewritten"; SD › "asks for rewrite history before a day in a closed period" | store:1608-1640 | |
| PERIOD-08.3 | tested | component | SD › "refuses at once a day no period of the budget holds, and Start stays refused"; S › "refuses a day no period holds, and writes nothing" | store:1639-1655 | |
| PERIOD-08.4 | tested | calc | P › "a manual start runs to the period's end, both pieces cut short"; S › "previews the periods a start would make and their limits, writing nothing" | periods.ts:567 | |
| PERIOD-08.5 | tested | calc | P › "one full period, then back to the rule"; S › "previews the periods a start would make and their limits, writing nothing" | periods.ts:567-600 | |
| PERIOD-08.6 | tested | calc | P › "one full period ends the day before the same day a period later, or on the last day of a month without it" | periods.ts:600,919 | |
| PERIOD-08.7 | tested | calc | P › "one full period from a start the weekend moved is its regular range"; P › "one full period from a period's own start on the 31st keeps the next month's start" | periods.ts:567 | |
| PERIOD-08.8 | tested | calc | P › "runs a chain's restarted range to the end of its own range, then back on its anchor"; P › "runs a chain one full period from the restart, then back on its anchor" | periods.ts:567 | |
| PERIOD-08.9 | partly | calc | P › "changes nothing with a manual start on a regular start" | periods.ts:567 | Restart on a regular start is asserted; a restart on the day a definition version starts is not. |
| PERIOD-08.10 | tested | component | SD › "shows the resulting periods and limits before it starts"; SD › "says where each choice ends and reaches the store with the choice" | store:1686 | |
| PERIOD-08.11 | tested | calc | E › "one full period: 250 for all of it, then 150 from the period after, prorated"; S › "starts one full period, which the budget then shows" | src/budgets/engine.ts:938 | |
| PERIOD-08.12 | tested | page | BV › "Start a new period offers Undo, and Undo takes the start back" | store:1741 | |
| PERIOD-08.13 | tested | page | BV › "never offers Start a new period on a one-off budget"; S › "refuses a start on a one-off period, whatever it runs, and writes nothing" | src/views/BudgetView.vue:718; store:1620,1655 | |
| PERIOD-08.14 | partly | page | BV › "an archived budget offers Unarchive and Hide; Hide then Unhide" | src/views/BudgetView.vue:718-724 | Start is absent there too, but because the archived budget has no shown period; the `!archived` guard is not isolated. |
| PERIOD-08.15 | tested | repo | `src/budgets/__tests__/repositoryContract.ts` › "keeps how long a start runs; a second start on its day replaces it, keeping the id"; R › "starts: a budget's own with their period, the whole period's as days" | src/db/repositories/budgets/periods.ts:290 | Undo of the second start is not asserted. |
| PERIOD-08.16 | tested | repo | R › "reads starts in either form, a start without runs running to the period end, by date" | src/db/repositories/budgets/periods.ts | |
| PERIOD-08.17 | tested | repo | `src/sync/__tests__/budgets.spec.ts` › "two devices adding starts to one period keep one list (%s)" | src/sync/__tests__/budgets.spec.ts:201 | Both owners (the period, one budget). |
| PERIOD-09.2 | tested | calc | `src/components/budgets/__tests__/budgetsPage.spec.ts` › "stepDate clamps 31 Jan + 1 month to 28 Feb" | src/components/budgets/budgetsPage.ts:177 | |
| PERIOD-09.5 | tested | page | BV › "steps to the next period, whose pile looks projected"; BV › "a date before the budget's start says when it starts" | src/views/BudgetView.vue:833-872 | The "Showing 20 Nov" banner is asserted in the startup test (BV:2042). |
| PERIOD-09.6 | tested | page | BV › "a recurring budget archived since names the last period before the date on Previous"; BV › "a date before the budget's start says when it starts" | src/views/BudgetView.vue:849-872 | Both buttons are named by target in separate tests, not in one case. |
| PERIOD-09.7 | tested | page | BV › "a trip budget has no arrows and shows its one period from any date"; BV › "an envelope has no arrows"; BV › "an envelope shown on a later date keeps its note and arrows away" | src/views/BudgetView.vue:243-247 | |
| PERIOD-09.9 | untested | — | none | src/db/repositories/budgets/periods.ts | An absence rule; no test asserts that a never-opened future period leaves no stored row. |
| PERIOD-09.10 | tested | calc | P › "estimates the boundary before the expected day while the window is open"; `src/views/__tests__/BudgetsView.spec.ts` › "an estimated period's label looks derived" | periods.ts:836-845 | |
| PERIOD-10.1 | tested | component | D › "renaming asks nothing" | src/components/budgets/PeriodEditDialog.vue | Other pages showing the new name are not mounted. |
| PERIOD-10.2 | tested | component | D › "counts from the named period's start, not a budget's"; D › "a changed definition asks the scope and changes from the next period"; `src/components/budgets/__tests__/ChangeScopeDialog.spec.ts` › ""All history" asks for rewrite history, typed exactly" | store:1564-1600 | |
| PERIOD-10.3 | tested | store | S › ""from this period on" in the period it was made in leaves the months before it"; S › ""this period only" on a month before its first version changes that month alone" | store:1576-1600 | |
| PERIOD-10.4 | tested | calc | P › "starts a period on a definition change, cut short"; P › "re-anchors a chain at a definition change and cuts the period before" | periods.ts:441-529 | |
| PERIOD-10.5 | tested | calc | `src/budgets/__tests__/versions.spec.ts` › "from this period on carries the field over a later change of another field"; F › "definitionChange keeps a later version's other fields" | src/components/budgets/periodForm.ts:155 | |
| PERIOD-10.6 | tested | calc | F › "definitionChange replaces a definition of another kind whole" | src/components/budgets/periodForm.ts:155 | |
| PERIOD-10.8 | tested | component | D › "Cancel on a changed form asks 'Discard your changes?'"; D › "Escape on a changed form asks, and Keep editing leaves what was typed"; D › "the close button on a changed form asks too"; D › "the close button and Escape on an unchanged form close at once" | src/components/budgets/PeriodEditDialog.vue:680 | Derived-only differences closing at once not asserted separately. |
| PERIOD-11.1 | tested | component | D › "archives an unused period"; D › "brings an archived period back" | store:1544; src/components/budgets/PeriodEditDialog.vue:690 | |
| PERIOD-11.2 | tested | component | D › "shows the refusal for a period in use and stays open"; S › "archives a named period only once no budget uses it" | store:1544-1549 | |
| PERIOD-11.3 | app: an archived budget no longer counts as using its period; its period can then be archived | store | S › "archives a named period only once no budget uses it" | store:1530-1541 | Pinned by the test: after Food is archived with `drop_current` the period archives. |
| PERIOD-11.4 | tested | component | D › "the period's Archive button has the inbox icon" | src/components/budgets/PeriodEditDialog.vue:690-691 | |
| PERIOD-12.1 | partly | component | BE › "with the default start asks no scope, and its first period has the whole limit" | src/components/budgets/budgetForm.ts:140 | "No other budget's period changes" is not asserted. Recheck: the first period 1-30 Nov with the whole limit is asserted; that the period is not restarted and no other budget's period changes is not. |
| PERIOD-13.1 | tested | calc | E › "applies a settings change from the nearest period start, the later one on a tie" | src/budgets/periods.ts:201-233; src/budgets/engine.ts:521 | |
| PERIOD-13.2 | tested | calc | E › ""stop at the next period" stops where an early salary starts it"; S › "stop today keeps its day after an early salary" | src/budgets/engine.ts:531-533 | |
| PERIOD-13.3 | tested | calc | P › "takes the first start after the restart for a day that starts a period without it"; P › "takes the nearest start for any other day a restart holds" | periods.ts:247-340 | |
| PERIOD-13.4 | tested | store | S › "the next period before a new budget's start is refused in words"; S › "the next period on a new budget's start day is refused as on or before it" | store | Refusal wording asserted for all three choices. |
| PERIOD-13.5 | app: a restart after an early salary moves what was saved for the payday off the salary's day, as the rule says (TASKS.md:710) | — | none | src/budgets/engine.ts:531-533 | No test pins this exact sequence; closest are S "saved on a salary booked ahead, then one full period over it" cases. |

## Findings

- PERIOD-06.5 (flow): the design says picking a journey as the period offers to add it to the rule; no code does it, and the records do not say what the offer looks like. `src/components/budgets/BudgetEditDialog.vue`. Weight: flow.
- PERIOD-13.5 (data): a whole-period restart soon after an early salary takes a limit change saved "from the next period" for the payday off the salary's day, so 20–25 Nov revert to the old limit and a budget stopped "at the next period" counts those days again; the design owner has not settled the target. `src/budgets/engine.ts:531-533`. Weight: data.
- Untested rules the code handles (no defect seen): PERIOD-03.3 and 03.4 (`periods.ts:887`), 04.9 (`src/budgets/engine.ts:406-427`), 01.4 (`PeriodEditDialog.vue:55`), 09.9.

## Tested behaviour with no rule

- `src/components/budgets/__tests__/ChangeScopeDialog.spec.ts` › "disables the next-period choices for an open-ended period" and "counts a period with no end from today, and says so": a journey period with no end offers no "next period" scope and counts from today.
- `src/views/__tests__/BudgetView.spec.ts` › "a date before the budget's start says when it starts": the page reads "Starts 1 Oct" with Previous disabled.
- `src/views/__tests__/BudgetView.spec.ts` › "a budget that went from monthly to a trip has arrows before and none after the change" (and the three mirror cases): arrows follow the period's kind from the change day.
- `src/views/__tests__/BudgetView.spec.ts` › "the period's dates look like a link": the period label looks clickable.
- `src/components/budgets/__tests__/PeriodEditDialog.spec.ts` › "Escape in the salary search's picker closes the picker, not the period dialog" (and the calendar variants): Escape closes the innermost open picker first.
- `src/components/budgets/__tests__/PeriodEditDialog.spec.ts` › "Keep editing after Cancel returns the focus to the first field": focus goes back to the form.
- `src/components/budgets/__tests__/PeriodEditDialog.spec.ts` › "its footer wraps, so the refusal is not squeezed beside the buttons on a phone": the refusal stays readable on a phone.
- `src/components/budgets/__tests__/PeriodStartDialog.spec.ts` › "Escape in its calendar closes the calendar, not the dialog".
- `src/stores/__tests__/budgets.spec.ts` › "keeps showing today after midnight, and another date stays": the shown date follows the device's day only when it was today.
- `src/budgets/__tests__/periods.spec.ts` › "a definition change dated on an expected payday" cases ("an unmarked definition version stays on its day"): a change not saved as a period start stays on its own day while a salary is awaited.
