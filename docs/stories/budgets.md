# Budgets: stories

Prefix: BUDGET
Mined: 2026-12-09 at commit a5e2a9e from the docs; compared with the tests and the code on 2026-12-10 (docs/stories/coverage/budgets.md). Rules sourced to the app say so in Source.
Sources: docs/plans/2026-11-10-budgets-decisions.md (rounds 1 to 7, the design review, 8.1 to 8.11 with the notes of 18 and 24 Nov); docs/plans/2026-11-10-budgets-design.md §2 to §7, §10, §12; docs/plans/2026-11-14-budgets-data-design.md §1 to §6; docs/plans/2026-11-18-budgets-ux-fixes.md §1 to §6; "Calls made" of docs/plans/2026-11-14-budgets-step1-plan.md, 2026-11-14-budgets-step1-pages-plan.md, 2026-11-14-budgets-step2-plan.md, 2026-11-18-budgets-ux-fixes-plan.md (with its "Left for Pavel's call") and 2026-11-24-budgets-calendar-dials-plan.md; TASKS.md "Budgets (next)", "Hide amounts and Show by currency"; REQUIREMENTS.md "Budgets"; CLAUDE.md "Budgets", "Tags" (what a tag merge does to budgets, `AccountInBudgetsError`), "UI rules".

## BUDGET-01 Make a simple budget ("Food, 700 € a month")
The user makes a budget with a name, a rule and a limit, and leaves everything else at its default.
Where: the Budgets page, Add budget, the budget form (phone and PC)

- **BUDGET-01.1** (screen) The budget form asks first for the name, the colour and icon, the rule (what it counts and its conditions), the limit with its currency, the period and the group; carry-over, the start date, the "at most / at least" switch, the counting options and the pace sit under "More", each preset to a default, so a simple budget needs no more than a name, a rule and a limit.
  Example: the user types "Food", picks the category Food, types 700.00 €, keeps the period "Calendar month", presses Save and opens nothing under "More": the budget exists, with every "More" field at its default.
  Source: budgets-design §2 (anti-goals: "Food, 700 € a month" must not take more than a name, a category and an amount), §10.3.
- **BUDGET-01.2** (screen) A budget's currency is the base currency unless another is picked; its limit is in that currency.
  Example: base currency EUR; the budget "Tbilisi trip" picks GEL and a limit of 500.00 GEL, while "Food" keeps EUR.
  Source: budgets-design §4.4 (currency), §10.3 (item 3).
- **BUDGET-01.3** (screen) The budget's colour and icon follow the rule's first tag until the user picks one; until then they look derived.
  Example: the rule's first tag is the category Food, drawn green with a fork icon; the form shows the green fork faint. The user picks blue: from then on it is drawn as typed and no longer follows the rule.
  Source: budgets-design §10.3 (item 1: "from the rule's first tag until picked, as a derived value"); budgets-decisions 6.4 (colour and icon: taken from the rule's first tag, or picked).
- **BUDGET-01.4** (screen) The colour-and-icon picker in the budget form is the app's one picker, Icon above Colour, as in the account, account-group and budget-group dialogs.
  Example: the budget form shows the Icon part above the Colour part, as the group dialog does.
  Source: budgets-ux-fixes §1.8 (`group-vs-budget-look`; Pavel: "Try to use the same widgets across the app"); ux-fixes-plan call 22.
- **BUDGET-01.5** (data) Save is refused, with the reason shown, for an empty name, a limit that is not above 0 (an envelope needs none), a transfers-into-accounts budget with no "Into accounts", a "to another budget" carry-over with no target budget picked, a cap that is not above 0 and an expiry of less than 1 period; the form stays open with what was typed and nothing is stored.
  Example: the user types a rule and a period but leaves the name empty and presses Save: the name field is marked and the reason is repeated beside Save; a limit of 0.00 € is refused the same way, while an envelope with no limit saves.
  Source: step1-pages-plan Task P4 (`validateBudgetDraft`: "name; a limit above 0 except for an envelope; Into accounts for transfers in; a target budget wherever 'another budget' is picked; a cap above 0; expiry periods ≥ 1"); ux-fixes-plan Task S1 (the refused name is scrolled to, focused, marked). Answers the earlier gap.
- **BUDGET-01.7** (screen) The Budgets page with no budget shows an empty state that explains a budget in one sentence and offers the first one.
  Example: on a fresh database the Budgets page shows the one-sentence explanation and an Add budget button, and no group blocks.
  Source: budgets-design §10.1 (Add budget; an empty state).
- **BUDGET-01.8** (screen) After Add budget saves, the page scrolls to the new budget's row at once (no smooth animation) and rings it for about two seconds; the Dials view rings the new tile the same way; the Calendar view does neither.
  Example: with fifteen budgets on the page, the user adds "Books": the page jumps to the "Books" row without animating, and the row shows a ring that fades after about two seconds.
  Source: budgets-ux-fixes §4 (`add-budget-no-feedback`; Pavel: "Scroll down, please. But not in a dramatic way, in an instant one."); ux-fixes-plan call 48; calendar-dials-plan "Calls made while building", Task 2 and Task 4.

## BUDGET-02 Say what a budget counts
The user writes the rule of a budget with tags, accounts and other budgets' rules, and says whether it counts spending, income, transfers into accounts or nothing.
Where: the budget form's rule editor (phone and PC)

- **BUDGET-02.1** (screen) The rule is a list of conditions under "Count transactions that match all of:", each a tag of any kind, an account, or another budget's rule, each with a toggle reading "when" or "not" (a button showing the word of its state). A condition can be a block with its own list whose toggle reads "any of" / "not any of" (or "all of" / "not all of"); blocks nest up to four levels, alternating, and a deeper rule saved elsewhere still shows and can be edited.
  Example: "Food but not #work": the list holds "when" the category Food and "not" the tag #work. "Any of" a block holding the account Wallet and the account Joint card, with "when" Food beside it, counts Food bought on either account.
  Source: budgets-design §10.4; ux-fixes §1.3 and §3 (`empty-block-counts-nothing`; Pavel: "I propose to use here 'when'/'not' <condition>. This way it'll be less misleading than always displaying 'not'."); step1-pages-plan call 16; ux-fixes-plan call 18.
- **BUDGET-02.2** (screen) A new budget's rule starts as "Any transaction"; the first condition picked replaces it, and removing the last condition brings "Any transaction" back instead of leaving an empty rule.
  Example: the new form shows "Any transaction"; the user picks the category Food and the rule reads as Food alone; removing that condition shows "Any transaction" again.
  Source: budgets-decisions 8.7 point 1 and 8.8 (empty rule: "+"; Pavel: "let's prefill the default rule to be 'any transaction'"); budgets-design §4.1; step1-pages-plan call 15.
- **BUDGET-02.3** (screen) A block with no condition is refused on Save with a note next to it, "This block is empty: add a condition or remove it."; a new block opens with a placeholder row, "Pick a condition…".
  Example: the user adds a block, leaves it empty and presses Save: the refusal appears beside that block and the budget is not saved.
  Source: budgets-ux-fixes §3 (`empty-block-counts-nothing`).
- **BUDGET-02.4** (screen) Another budget appears in the condition picker as "<name>'s rule", so it never shares a label with a category of the same name. A budget whose rule would loop back stays in the list, disabled, with the reason "would count <name> itself".
  Example: editing Food, the picker lists Eating out as "Eating out's rule", and Food's own entry as disabled with a reason naming Food; the category Food is a different entry.
  Source: budgets-decisions 8.11 (`picker-cycle-late`; Pavel: "Show the category to the user so they will know that nothing has bugged out – but forbid to select it, because it'll form a loop."); ux-fixes-plan call 44.
- **BUDGET-02.5** (data) Saving a budget is refused only when its rule reaches that budget itself through other budgets' rules; a loop among other budgets that does not come back to it is not refused. A rule that names another budget uses that budget's rule as written, never what is left of it after keep-outs.
  Example: Food's rule names Eating out and Eating out's rule names Food: saving either is refused. Food names Lunch, and Lunch and Snacks name each other: Food saves.
  Source: budgets-design §4.1; step1-plan call 51 (refused only when it reaches itself) and call 8 (a loop that only sync can make matches nothing).
- **BUDGET-02.6** (calc) A tag in a rule stands for itself and all the tags of its kind below it, deleted ones included; the Transactions list's filter takes live ones only.
  Example: Food has the sub-tags Restaurants and Groceries, and Groceries was deleted last year: a rule on Food still matches a transaction tagged Groceries. The Transactions filter on Food does not offer Groceries.
  Source: budgets-design §4.1 and §7.2 (deleting a tag keeps its parent); step1-plan call 58; step2-plan call 15.
- **BUDGET-02.7** (screen) The budget says what it counts: spending (the default), income, transfers into accounts, or nothing (an envelope). A transfers-into-accounts budget names the real accounts in a required field "Into accounts", and its rule, if any, only narrows further.
  Example: a savings goal "Vacation fund" counts transfers into the account Vacation account: its "Into accounts" holds Vacation account, its rule is "Any transaction", it has no period; an empty "Into accounts" is refused.
  Source: budgets-decisions 2.3 (Pavel picked all four, "Also configurable in the budget rule UI") and 8.8 (savings accounts); budgets-design §4.1 and §4.2.
- **BUDGET-02.8** (screen) Picking "Nothing: an envelope" sets the period to "No period" as a derived value the user can change; picking another kind brings the usual default back unless a period was picked.
  Example: the user switches Vacation fund to "Nothing: an envelope": the Period field shows "No period" faint. Choosing the period "Calendar month" by hand keeps it, even after the kind is switched again.
  Source: budgets-ux-fixes §3 (`envelope-leftovers`; Pavel: "Yup"); ux-fixes-plan call 45.
- **BUDGET-02.9** (screen) A budget's limit means "at most" for spending and "at least" for income and for transfers into accounts, and a switch turns either way, so caps on income or on transfers into accounts and minimums on spending are allowed.
  Example: a mini-job's monthly earnings limit is an income budget switched to "at most" (a cap); at least 50.00 € a month on books is a spending budget switched to "at least". The words each case shows are GAUGE's.
  Source: budgets-design §4.2; budgets-decisions 8.11 (the question "Caps allowed, own words" answered in the UX review's follow-up); ux-fixes §2 (income budgets speak about income).
- **BUDGET-02.10** (screen) Under the rule editor the form shows a plain summary and a live count, both derived: the count is what the rule and the kind of counting list in the period holding today (a new budget's, from its draft start on), before groups, keep-outs and forced transactions, and it says how much of the amount other budgets' rules keep out.
  Example: the draft rule matches 34 transactions worth 612.00 € this period, and 82.51 € of that sum is kept out by other budgets' groups: the count says 34 transactions, 612.00 €, with a mention of the 82.51 € kept out by other rules.
  Source: budgets-design §10.4; ux-fixes §3 (`live-count-vs-page`; Pavel: "Or rather '82.51€ of it kept out by other rules'. I suspect there may be more budgets in that list."); step1-pages-plan call 17; ux-fixes-plan calls 42 and 78.

## BUDGET-03 Change a budget without rewriting its past
The user changes a limit or a rule today and decides from when the change applies, so October still shows October's limit.
Where: the budget form's Save, the "from when" pop-up (phone and PC)

- **BUDGET-03.1** (screen) Saving a budget opens one pop-up when anything kept per period changed (the limit, the rule and what it counts, the counting options, the currency, carry-over, the period, the group and the place on the page): "from this period on" (the default), "from the next period on", "this period only", and "all history". A changed name, colour or icon asks nothing and shows everywhere, past periods included. Changed settings and a changed group are asked together, once.
  Example: Food has 700.00 € a month, and today (18 Nov 2026) the user raises it to 800.00 € and renames Food to "Groceries" in one save: the pop-up asks once about the limit; the new name shows on every past period at once.
  Source: budgets-decisions 8.2 (Pavel: "Ask with a pop-up. Changing a budget rule that was active for five years will retroactively bastardize the history."; all four choices, "from this period on" first as the default); budgets-design §7; step1-pages-plan call 11.
- **BUDGET-03.2** (data) "From this period on" applies the new setting to the period on screen and later ones; "from the next period on" lets the period on screen finish under the old setting; "this period only" applies it to the period on screen and returns to the old one from the next period.
  Example: Calendar month, Food at 700.00 €, today 18 Nov, new limit 800.00 €. From this period on: October 700.00 €, November and December 800.00 €. From the next period on: November 700.00 €, December 800.00 €. This period only: November 800.00 €, December 700.00 € again.
  Source: budgets-design §7; budgets-data-design §2 (what each choice writes).
- **BUDGET-03.3** (data) "All history" applies the new setting to every period, past ones included, and is offered only after a second pop-up in which the user types "rewrite history".
  Example: the user picks "all history" for 800.00 €: a second pop-up asks for "rewrite history"; typing something else keeps it closed and nothing changes; once typed, August to November all show 800.00 €.
  Source: budgets-decisions 8.2 (Pavel: "ask a second pop-up that will require user to explicitly write 'rewrite history', or something") and 8.6 (kept, "behind the typing"); budgets-design §7.
- **BUDGET-03.4** (screen) The pop-up's title names what changed, and below the choices, before the buttons, one line explains the chosen choice in terms of what stays: "the old limit" when only the limit changed, "the old settings" for other budget changes, "the old definition" for a period and "the old order" for the page order.
  Example: the user changes the limit from 150.00 € to 250.00 €: the title reads "Limit 150.00€ → 250.00€", and with "from this period on" chosen the line says "Past periods keep the old limit."; with "this period only" it says "The next period goes back to the old limit."
  Source: budgets-ux-fixes §3 (`scope-popup-no-consequences`; Pavel: "I think we could add an explanation after the list, but before the buttons"); ux-fixes-plan call 43 and call 63.
- **BUDGET-03.5** (screen) The pop-up counts from the period on screen, which may be a future one; the same pop-up serves the reorder mode and the period dialog.
  Example: for Gifts, next year's birthday: the user steps to November 2027, changes the limit to 300.00 € and picks "this period only": the budget has two new limit rows, 300.00 € from the November 2027 period and the old limit again from the December 2027 period.
  Source: budgets-design §7.1 ("Editing a future period"), §10.3; budgets-decisions 8.4.
- **BUDGET-03.6** (screen) When a later change to the same field is already scheduled, the pop-up says that it still applies, with its amount; a later change whose value equals the new one is left out of the note and dropped by the save.
  Example: December already has a scheduled limit of 900.00 €. The user sets 800.00 € "from this period on" on 18 Nov: the note reads "A change on 1 Dec still sets 900.00 €."; December still gets 900.00 €. Had the scheduled value been 800.00 €, no note appears and that entry is dropped.
  Source: budgets-data-design §2 (a later entry for the same field still wins; "the pop-up says so"); step2-plan calls 13, 41 and 42; budgets-ux-fixes §2 (`scheduled-changes-invisible`; Pavel: "Yup, a note 'A change on Dec 1 still sets 200.00€.' sounds nice.").
- **BUDGET-03.7** (data) A change scheduled for another field keeps applying on top of a new one, and a later entry for the same field wins from its own day.
  Example: a rule change is already scheduled from 1 Dec; today (18 Nov) the user raises the limit to 800.00 € "from this period on": on 5 Dec the budget has the 800.00 € limit and the scheduled new rule. Had a limit change also been scheduled for 1 Dec, that limit would win from 1 Dec.
  Source: budgets-data-design §2.
- **BUDGET-03.8** (data) Each change is saved as an entry that holds only the fields that changed, from its day; a changed field is stored whole (a new rule is the whole new rule), a field turned off as an explicit empty value; "all history" writes the field into the first entry, removes it from every later one and drops an entry left empty.
  Example: Food has 650.00 € from 25 Aug, 700.00 € from 23 Oct, and a new rule from 25 Nov. Setting the limit to 750.00 € for all history makes the first entry 750.00 €, removes the 23 Oct limit, drops that now empty entry, and keeps the 25 Nov rule change.
  Source: budgets-data-design §2 (Pavel: "When storing histories in a json, please make them cumulative. If only a `limit` changed, do not reiterate the entire state."; "that'll be much simpler than doing patches").
- **BUDGET-03.9** (data) A save that changes nothing writes nothing: a history is compared as it decodes, so an unchanged budget keeps its last-edited stamp.
  Example: the user opens Food, changes nothing about its settings and presses Save, or saves the same limit again: the budget's row is not written and its stamp is the same afterwards.
  Source: budgets-data-design (summary in CLAUDE.md "Budgets": "A write that changes nothing writes nothing"); step2-plan calls 28 and 72.
- **BUDGET-03.10** (data) A change "from this period on" or "this period only" for a period before the budget's start is refused.
  Example: Food starts 1 Nov; looking at its October period, the user changes the limit "from this period on": it is refused. Moving the start earlier is its own action in the form (BUDGET-05.7).
  Source: step1-plan call 37.
- **BUDGET-03.11** (screen) An archived budget's settings cannot be edited in the form until it is unarchived; its name, colour and icon still can.
  Example: Edit on an archived "Old gym" lets the user rename it, and the limit and rule are not editable.
  Source: step1-pages-plan call 13.
- **BUDGET-03.12** (screen) A budget with no period has one period, so the pop-up offers "from today on" instead of "from this period on": a change of what it counts applies from the day it is made, its one limit (with its kind, currency, prorating, pace and carry-over) is always the latest, and "all history" still rewrites everything. Its page and form show the settings of the date shown.
  Example: an envelope-like project budget "Renovation" with no period: the user changes its rule on 18 Nov and picks "from today on": transactions dated before 18 Nov are still counted by the old rule, later ones by the new; the limit change takes effect for the whole budget at once.
  Source: budgets-design §7 (marked there "a call for Pavel"); step1-plan call 73 and step2-plan call 30 (decided, Pavel 2026-12-13: "Yup, that's the intuitive and expected behaviour. At least, to me." (MTKR-115)).
- **BUDGET-03.13** (data) A choice that names the next period while the next period's start is an estimate (a payday month waiting for its salary) is saved on the expected payday and applies from the period's actual start once the salary has come, early or late. A choice that names a literal day ("from today on", "stop counting today") keeps its day.
  Example: payday month, expected start 25 Dec; "from the next period on" is saved today for 25 Dec. The salary arrives on 22 Dec: the change applies from 22 Dec. If the user had typed a start date of 25 Dec by hand, it stays on 25 Dec. How periods and salary days are found is PERIOD's.
  Source: budgets-design §7.1 (last bullet); step2-plan calls 31, 32, 37 to 39.
- **BUDGET-03.14** (screen) The budget form's Limit field shows, faintly under it, a scheduled change that will change the limit.
  Example: Food's limit is 200.00 € now and 250.00 € from 1 Dec: under the Limit field the form shows a faint note naming 1 Dec and 250.00 €.
  Source: budgets-ux-fixes §2 (`scheduled-changes-invisible`); ux-fixes-plan call 33 (the form shows the same note under its Limit field only).

## BUDGET-04 See how a budget's settings changed
The user wants to see which of a budget's settings changed and when, and which changes are still to come.
Where: a budget's page, History (phone and PC)

- **BUDGET-04.1** (screen) History shows each settings change, archive and unarchive once, on the day it applies (where a period started by hand moved it, the day it moved to), between the periods they started; those still to come sit at the top.
  Example: Food's limit changed from 700.00 € to 800.00 € from 1 Nov: History shows one line, "Limit 700.00 € → 800.00 €", at the November period and no second line at the day it was saved.
  Source: budgets-design §10.2 (History); budgets-design §7 ("The budget's page shows the history of its settings"); TASKS "Budgets (next)", UX review fixes (History lists each settings change once on the day it applies).
- **BUDGET-04.2** (screen) A change dated after today reads "(scheduled)" next to it. The note under the number it changes, and the change's place at the top of History, hold only for a change dated after both today and the end of the period shown.
  Example: today 18 Nov, viewing November (ends 30 Nov): a limit change dated 1 Dec reads "(scheduled)" at the top of History and the note "A change on Dec 1 still sets 200.00€." shows under the limit; one dated 25 Nov also reads "(scheduled)" but has no note and no place at the top; one dated 12 Nov is history, with no mark.
  Source: budgets-ux-fixes §2 (`scheduled-changes-invisible`); ux-fixes-plan calls 33 and 81; budgets-design §10.2. app (2026-12-10): `src/views/BudgetView.vue:651` (the mark: after today), `:620` (the note and top placement); the mark no longer follows the ux-fixes record's "after both today and the end of the period shown".
- **BUDGET-04.3** (screen) A limit change in History is written with amounts, so Hide amounts hides them; no amount reaches a title or an aria-label while amounts are hidden.
  Example: with Hide amounts on, the line "Limit 700 € → 800 €" shows the amounts hidden.
  Source: step1-pages-plan call 38; ux-fixes-plan call 96.

## BUDGET-05 Start a budget now or in the past
The user adds a budget today and says from when it counts, usually from the start of the current period or from an earlier date to see history.
Where: the budget form's start date (More), the Budgets page (phone and PC)

- **BUDGET-05.1** (screen) By default a new budget starts at the start of the picked period's range that holds today, for every kind of period, so its first period is never cut short.
  Example: Calendar month, today 18 Nov 2026: the default start is 1 Nov and the first period is the whole of November, so a limit of 700.00 € is the full 700.00 €, not 17/30 of it. An existing "every 14 days" period whose ranges are 5 to 18 Nov and 19 Nov to 2 Dec gives the start 5 Nov.
  Source: budgets-ux-fixes §3 (`first-period-prorated`; Pavel: "Yes, please default the start to the start of the current period."); budgets-design §7 (when a new budget starts; replaces the day it is created, Pavel 14 Nov); ux-fixes-plan calls 41 and 70.
- **BUDGET-05.2** (screen) The start is a derived value that follows the period picked until typed over, with a reset "Use the period's start".
  Example: the user switches the period from "Calendar month" to the 14-day period: the start field changes from 1 Nov to 5 Nov, faint. After typing 1 Oct into it, it stays 1 Oct, and the reset brings back the period's start.
  Source: budgets-design §7; ux-fixes-plan call 41. See also PERIOD-12.1 for joining a running period as it runs.
- **BUDGET-05.4** (screen) The start is today only when the budget has no period, when no range of the picked period holds today (a journey not under way), or when the period is made new in the form and needs a start of its own (every N days, a chain of 7-day weeks, a date range), which then take today as their anchor or range start.
  Example: the user picks "No period" on 18 Nov: the start is 18 Nov. A journey that begins on 2 Dec gives 18 Nov as the start too, since no range holds today.
  Source: budgets-ux-fixes §3 (Pavel: "Only the period variants that explicitly require a starting date should by default start today."); budgets-decisions 8.8 (new budget start) with its note of 18 Nov; ux-fixes-plan call 70, accepted by Pavel 18 Nov ("Left for Pavel's call").
- **BUDGET-05.5** (screen) A start can be set earlier and the budget counts its own money from it (BUDGET-05.8); a date before the budget's start has no period of it, so the budget's page reads "Starts <day>" there (GAUGE-13.7), while what was spent before the start still feeds the limit suggestion.
  Example: Food is made on 18 Nov with the start 1 Oct: September and October count Food's transactions with verdicts; opened on 15 Sep, Food's page reads "Starts 1 Oct" with no numbers, and the September receipts still enter the suggestion for the limit.
  Source: step1-pages-plan Task P3 (test "a date before the budget's start says when it starts") and its Review focus 2; step1-plan call 35 (the days before the start feed the suggestion); overrides budgets-design §7 ("periods before it show spending only, without a verdict"), which the built pages replaced. The first reading of this rule took "periods before it" as the periods after the typed start.
- **BUDGET-05.6** (data) A new budget joins its group from the period holding today. When its start is earlier than that period, saving first asks the scope pop-up for its place in the group ("from this period on" by default; "all history" only after typing "rewrite history"), and the budget is made only once a choice is picked, so Cancel creates nothing.
  Example: today 18 Nov, Food starts 1 Oct and goes into the group Household. Save asks first. "From this period on" places Food in Household from 1 Nov; "all history" places it from 1 Oct. Cancel leaves no budget.
  Source: budgets-design §7 (final review, 14 Nov); step1-pages-plan call 10. See also PERIOD-13.1.
- **BUDGET-05.7** (data) A budget's start can only be moved earlier: a later start is refused because it would delete history. The form moves the start before saving anything else, so a refused start saves nothing and the form stays open with what was typed.
  Example: Food starts 1 Nov; the user types 15 Nov as its start and changes the limit: Save is refused, and the limit is not saved either.
  Source: step1-plan call 37; step1-pages-plan call 29.
- **BUDGET-05.8** (data) Moving an existing budget's start earlier counts its own money back from the new start, but its place in the group goes back no further than the start of its period holding today, and stays on the start when that is in a period now closed; when the budget is in a group on its start and the new start is before the day its place stays from, the form first asks, as for a new budget.
  Example: today 18 Nov, Food (monthly, in the group Household) starts 1 Nov; the user moves its start to 1 Sep: September and October count Food's transactions, while its place in Household stays from 1 Nov unless the user answers the scope question with "all history".
  Source: step2-plan call 51 (the manager's ruling, with refinement) and call 36.
- **BUDGET-05.9** (data) A change to the budgets' set-up that would change a closed period of any budget asks first. That covers a budget's start moved earlier, a new budget, a budget's settings or group changed by a scope, the Budgets page's reorder and group switches (a group added, ended or switched), a named period's changed definition, archiving with "drop this period", unarchiving from the start of the current period, "Start a new period on a date", and "Keep history" on the Tags page, whose widened rules count a merge target's rows from the current period on (the question then lists what Keep changes too, and Keep needs the typed words as well; a Keep that changes none needs nothing typed). The question lists the budgets whose closed periods change, each with its newest such period before → after and how many earlier ones change too; a period whose total stays while what is left changes (an earlier period carries more or less into it) shows what is left before → after, and a closed period the change makes part of the running one names that period and what it has spent so far (its rows up to today, as its gauge shows). It saves only once the user has typed exactly "rewrite history", and Cancel writes nothing that question covers (a start an earlier question of the same save already saved stays saved). Where a scope question is asked, each answer that changes a closed period lists the changes under it and needs the typed words before it saves (all history always does), and an answer that changes none saves as picked; where none is asked, a confirmation shows the list, the typed field, Save and Cancel. A change that alters no closed period, such as one from the next period on, asks nothing. Acts on a past period itself save without the question, as editing a transaction does: a move dated in a closed period, counting a row in or out of a budget, and spreading a purchase. A start moved earlier never asks about the moved budget's own periods: the periods it gains, the closed period its old start cut, and what its own carry-over then shifts into its later closed periods all change unasked, and only other budgets' closed periods are listed; a new budget's own periods never count either. The place of a moved or new budget still goes back only to the start of its own period holding today unless the user answers "all history" (BUDGET-05.8); that floor says where the place goes, not whether to ask.
  Example: today 14 Nov 2026; Food (weekly, group "Below") has a 10.00 € transaction on 4 Nov; Groceries (monthly, group "Top", which keeps out what it counts) starts on 10 Nov. The user edits Groceries to start on 1 Nov and presses Save: the form lists "Food: 2 Nov – 8 Nov: 10.00 € → 0.00 €" and saves only once "rewrite history" is typed; Cancel leaves Groceries starting on 10 Nov and the form open with the new start typed. Moving Groceries' start to 1 Nov when Food has no transaction before 10 Nov saves at once. Another budget, Pantry, in no group with a 100.00 € limit, keeps its leftovers and spent 30.00 € on 10 Sep and 60.00 € in October: moving its start from 1 Oct to 1 Sep changes October's left from +40.00 € to +110.00 € (September's 70.00 € carried in), and nothing is asked.
  Source: step2-plan calls 51, 57; budgets-decisions 8.2; budgets-design §2 (anti-goals); Pavel, 2026-12-10 (decisions record; "Better to notify the user – but sometimes it is unavoidable.", dep-group-start pick A: whenever; step 2 call 57, the group place's floor, decided, Pavel 2026-12-14: settled as dep-group-start A); stories-build-design §8.4; the manager's rulings on A1, 2026-12-10 (an unarchive from the period's start asks too; so does a Keep history that changes a closed period, as the F6 I1 ruling did for the income flag; on the A1 review, I1: a moved budget's own periods are left out, on Pavel's calls page; on direct acts on a past period, call-direct-past-acts: a move, a count in or out and a spread save without the question); app (2026-12-10): `src/stores/budgets.ts:2191` (pastChangeOf), `src/stores/budgets.ts:2355` (keepHistoryImpact), `src/components/budgets/RewriteHistoryField.vue:3`, `src/components/tags/TagHistoryDialog.vue:131`, `src/components/budgets/BudgetEditDialog.vue:698`, `src/components/budgets/ChangeScopeDialog.vue:128`, `src/views/BudgetsView.vue:675`, `src/components/budgets/PeriodEditDialog.vue:303`, `src/components/budgets/ArchiveChoiceDialog.vue:165`, `src/components/budgets/PeriodStartDialog.vue:114`.

- **BUDGET-05.10** (screen) Every place that asks the user to type "rewrite history" says, in muted text under the field, why the words are needed there: the change would recount periods that have already ended, so their old results would change, and the app never does that unasked. The field names that text as its description (`aria-describedby`), and one shared component draws it, so all places look alike.
  Example: today 14 Nov 2026; Groceries (monthly, group "Top") moves its place in the group back to 1 Nov with "all history": under "Type rewrite history to go on." the scope pop-up reads "Why you type it: this choice reaches back into periods that have already ended, including those of budgets below this one in its group, and recounts them. ...". The same kind of line sits under the field in the budget form's confirmation, "Start a new period", the archive dialog and the Tags page's history question, each worded for its change.
  Source: MTKR-183 (decided, Pavel 2026-12-14: settled as dep-group-start A, "Just make sure to show to user why we are forcing them type "rewrite history" there", widened: "make sure that we have this explanation everywhere on the "rewrite history" calls"); app: `src/components/budgets/RewriteHistoryField.vue`, `ChangeScopeDialog.vue`, `BudgetEditDialog.vue`, `PeriodStartDialog.vue`, `ArchiveChoiceDialog.vue`, `src/components/tags/TagHistoryDialog.vue`.

## BUDGET-06 Group budgets and set which one wins
The user groups budgets (Household, Personal, Trips) and says how a group's budgets share a transaction and whether the groups below may count it.
Where: the Budgets page (reorder mode), the group dialog (phone and PC)

- **BUDGET-06.1** (screen) The Budgets page is the priority list: groups from top to bottom, budgets inside each group from top to bottom; budgets in no group sit below the groups and behave like one last group with both switches at their defaults.
  Example: groups Personal, Household, Trips in that order, and Gifts in no group: the page lists Personal, then Household, then Trips, then Gifts below them; Personal wins over Household over Trips.
  Source: budgets-design §5 (my call for ungrouped budgets); budgets-decisions 3.1 ("The order on the Budgets page is the priority").
- **BUDGET-06.2** (data) Each group has two switches. Inside: "shared" (default), where a transaction counts in every budget of the group whose rule it matches, or "once", where it counts only in the first one in page order. Toward the groups below: "shared" (default), or "keep out" of every group below, or of chosen groups below.
  Example: Personal (inside once, below keep out) holds Max's money (#max). Household (shared, shared) holds Food and Eating out. Trips (shared, shared) holds Lisbon 2026. Max's lunch in Lisbon counts only in Max's money; a family dinner in Lisbon counts in Food, Eating out and Lisbon 2026. What each budget then shows is GAUGE's.
  Source: budgets-decisions 3.1 (Claude's proposal, picked "Two switches per group") and 6.1 (keep out gets a target: every group below, or chosen ones); budgets-design §5; REQUIREMENTS "Budgets".
- **BUDGET-06.3** (data) A group can keep things out only of groups below it, so the order on the page always says who wins.
  Example: Household cannot keep out what it counts from Personal when Personal sits above it; Personal can keep out of Household.
  Source: budgets-design §5.
- **BUDGET-06.4** (calc) Creating a group that keeps out what a budget counted changes the past only from the period the pop-up names; with "all history" (and "rewrite history" typed) it changes closed periods too.
  Example: Food counted 150.00 € in November (including Max's 12.00 € lunch on 10 Nov) and 200.00 € in October (including Max's 20.00 € lunch on 12 Oct). Today is 18 Nov and the user creates Personal (Max's money, keep out below) "from this period on": November's Food becomes 138.00 € and October stays 200.00 €. With "all history", October's Food becomes 180.00 € too.
  Source: budgets-design §5 ("Creating Max's money today keeps Max's lunches out of Food from this period on; with 'all history' (and 'rewrite history' typed) it takes them out of Food's past too"); budgets-decisions 8.2.
- **BUDGET-06.5** (screen) A group header shows its switches as two small chips, "Once" and "keeps out below", each with the group dialog's sentence in an info hint beside it (not as a title).
  Example: Personal's header shows "Once" and "keeps out below"; hovering or focusing the info hint beside "Once" shows the dialog's sentence for the inside switch.
  Source: budgets-ux-fixes §4 (`group-rules-invisible`: "Once · keeps out below"; Pavel: "Yeah, please."); ux-fixes-plan call 47. app (2026-12-10): `src/components/budgets/budgetsPage.ts:36-52`; no title on the chip, asserted at `src/views/__tests__/BudgetsView.spec.ts:386`, where ux-fixes §4 says "as its title".
- **BUDGET-06.6** (screen) A group's block background is derived from the group's colour, as on the Accounts page; the group dialog asks for a name, icon, colour and the two switches.
  Example: a green group gets a pale green block in the light theme; the dialog offers no separate background colour.
  Source: budgets-design §10.1 ("the block's tint derived from the group's colour"); budgets-decisions 3.1; accounts catalogue ACCT-01.7 for the Accounts page.
- **BUDGET-06.7** (data) A budget's group and its place in it, and a group's place among groups, its switches and its end, are kept per period like other settings: changing any of them goes through the "from when" pop-up. Budgets with the same place on two devices are ordered by id, the same on every device.
  Example: the user moves Food from Household to Personal "from the next period on": this period Food stays in Household. Two budgets both left at place 3 by two phones sort by their ids on both.
  Source: budgets-design §7 (what is kept per period); budgets-data-design §3.
- **BUDGET-06.8** (screen) The page is not re-sorted on each visit; "Sort by fullness" is a toggle that lists all budgets fullest first, groups set aside, until the user leaves the page, and the pressed button is filled with a check mark.
  Example: the user opens Budgets (groups in priority order), presses "Sort by fullness": a flat list, fullest first; leaving and returning shows the groups again.
  Source: budgets-decisions 5.2 (Pavel: "Groups, priority order – let's not make it reordered every time a user enters the page. Though add a toggle like 'group by cash' – 'sort by fullness' until the user exits the page."); ux-fixes-plan call 49.

## BUDGET-07 Rearrange groups and budgets on the Budgets page
The user changes the order of the groups and budgets, moves a budget to another group, and adds or ends groups.
Where: the Budgets page, Reorder mode (phone and PC)

- **BUDGET-07.1** (screen) Reordering, adding, editing and ending groups, and moving budgets between groups happen only in Reorder mode, by dragging or with up and down buttons; dragging does nothing outside Reorder mode. The drag and button behaviour is as on the Accounts page.
  Example: outside Reorder mode the page shows no "Add group" and dragging a budget row moves nothing; in Reorder mode the user drags Eating out into Household.
  Source: budgets-design §10.1 (Reorder mode "as on Accounts"); step1-pages-plan calls 34 and 93; accounts catalogue ACCT-05.1 to ACCT-05.3.
- **BUDGET-07.2** (screen) In Reorder mode "Done" is the primary button and "Add group" is secondary.
  Example: the footer shows Done filled and Add group outlined.
  Source: budgets-ux-fixes §4 (`reorder-primary`; fix, no comment).
- **BUDGET-07.3** (screen) Reorder gathers every change and asks once, on Done, from which period they apply; "this period" there is the period most of the budgets on the page use, or the calendar month when none has a period, and the pop-up names its dates and says "the old order".
  Example: twelve budgets on the page, nine on "Payday month": Done offers the choices counted from the Payday month period holding today.
  Source: step1-pages-plan call 7; ux-fixes-plan call 63.
- **BUDGET-07.4** (data) A new group is created only when Done is pressed (after the period is picked), so Cancel in Reorder mode or in that pop-up leaves nothing behind; a changed name, icon or colour of an existing group is saved at once.
  Example: the user adds the group "Trips", then presses Cancel: no group "Trips" exists. Renaming "Household" to "Home" in its dialog saves immediately, with nothing else to confirm.
  Source: step1-pages-plan call 8; accounts catalogue ACCT-05.5 for the same behaviour on the Accounts page.
- **BUDGET-07.5** (data) Ending a group never deletes it: from the chosen period on its budgets move to the top of the budgets below the groups, and it is removed from any other group's "keep out of" list.
  Example: the group Trips ends from this period; Lisbon 2026 appears first among the budgets below the groups from then on, and Personal's list of groups to keep out no longer names Trips. Past periods keep Trips.
  Source: step1-pages-plan call 9; budgets-design §10.5 (groups are ended, never deleted).
- **BUDGET-07.6** (screen) The page offers its actions and date controls only once every list has been read, so a failed or unfinished read can never let a reorder write an arrangement over the stored ones.
  Example: the budgets read fails on opening: the page does not offer Reorder or the date controls.
  Source: step1-pages-plan call 35.
- **BUDGET-07.7** (screen) Sort by fullness and Reorder are List tools: they are hidden in the Calendar and Dials views, and the view switch is hidden while reordering. Which view is open is kept on the device; the date shown is not.
  Example: in Calendar view the page offers no Sort by fullness and no Reorder; while reordering in List there is no List / Calendar / Dials switch.
  Source: calendar-dials-plan Calls R1, P14; TASKS "Calendar and Dials views (24 Nov)".
- **BUDGET-07.8** (data) A reorder is an edit of every budget it moves, so each moved budget's row is stamped and wins or loses as a whole against another device's edit of that budget, a limit change on another phone included.
  Example: the phone moves Food up two places; the laptop, offline, raises Food's limit to 800.00 € at about the same time: after both sync the later of the two whole rows wins, and the other edit (the move or the new limit) is lost for Food.
  Source: step2-plan call 55 (decided, Pavel 2026-12-13: "Yeah, budget order is crucial for the spending rules. It's all-or-nothing. I suggest we leave it as is – both devices sync the same data in fullest, not a diff." (MTKR-112)); budgets-data-design §1 and §3.
- **BUDGET-07.9** (screen) The Budgets page is opened from the navigation (after Transactions) and the navigation marks Budgets as the current page on a budget's own page too, in the sidebar and in the top bar.
  Example: on a budget's page the Budgets item in the sidebar is shown as current.
  Source: budgets-design §10.1; step1-pages-plan call 37.
- **BUDGET-07.10** (screen) Each group's header on the Budgets page has a chevron button, "Collapse Household" / "Expand Household", that folds the group's budgets away and back; a folded group keeps its header and its "Together" total. The fold is remembered on this device, across reloads, and is not synced. Reorder mode shows every group open and without the chevron.
  Example: the user folds "Household": its budgets disappear and its "Together" line stays; "Reorder" shows its budgets again, and after Done or Cancel it is folded as before.
  Source: MTKR-295 (Pavel on MTKR-285, 2026-12-13: "Please also make other groupings (tags and budgets, I suppose?) collapsible too."); same as ACCT-05.9.

## BUDGET-08 Put away a budget I no longer use
The user archives a budget that is over, brings it back when it is needed again, and hides an archived one from the list; no budget is ever deleted.
Where: the budget form's footer and a budget's page; the Archived budgets section (phone and PC)

- **BUDGET-08.1** (screen) There is no way to delete a budget: no button, in the form or on a budget's page, removes one.
  Example: the form's footer and the budget's page actions offer Archive and, for archived ones, Unarchive and Hide, and no Delete.
  Source: budgets-decisions 8.6 (Pavel: "Let's not delete budgets, only archive them. And hide from archive. Let's not overwrite the history."); budgets-design §10.5; REQUIREMENTS "Budgets".
- **BUDGET-08.2** (data) Archiving asks how the current period ends, with three choices and never the past: "drop the current period" (the budget stops at the period's start), "keep the current period, but stop counting anymore" (it ends today, cut short), "continue counting in this period, and drop the next one" (it stops at the next period). The last is preselected.
  Example: Calendar month, today 18 Nov, Gym archived. Drop: November does not count it at all. Keep but stop: it counts 1 to 18 Nov, cut short. Stop at the next: it counts all of November and nothing from 1 Dec. October and earlier are unchanged in each case.
  Source: budgets-decisions 8.7 point 8 (Pavel's three options); budgets-design §10.5; step1-pages-plan call 14.
- **BUDGET-08.3** (screen) "Drop the current period" is not offered while a budget is in its very first period.
  Example: Gym starts 1 Nov and is archived on 18 Nov: Drop is not offered, the other two are.
  Source: step1-plan call 14.
- **BUDGET-08.4** (screen) A budget that does not count today (a finished date range, a journey outside its dates) offers no choice when archived: the dialog says "It counts nothing from Nov 19 on; what it counted stays." and stops it from tomorrow; Unarchive brings it back from today.
  Example: today 18 Nov; the budget for a trip that ended 10 Nov is archived: the dialog shows that sentence, History shows the same day, and what the trip counted does not change.
  Source: budgets-design §10.5; ux-fixes-plan call 91.
- **BUDGET-08.5** (screen) A budget whose own start is after today cannot be archived: its Archive dialog says "It starts on <day>: there is nothing to stop yet."
  Example: Summer 2027, a budget starting 1 Jun 2027, opened on 18 Nov 2026: Archive shows the sentence with 1 Jun 2027 and nothing can be confirmed.
  Source: ux-fixes-plan call 92, accepted by Pavel, 24 Nov (budgets-decisions 8.11 note of 24 Nov: "Still, I think I agree with all of them."); budgets-design §10.5.
- **BUDGET-08.6** (screen) An archived budget leaves the page's groups, the totals, Reorder mode and the pickers, and is listed, faint, in a collapsed "Archived budgets (N)" section at the bottom of the page on today only; each opens its own page with its history. The count names hidden ones too, and "Show hidden" is reachable without opening an empty section.
  Example: one archived budget, hidden: the heading reads "Archived budgets (0 · 1 hidden)" and "Show hidden" is offered right there.
  Source: budgets-design §10.5, §10.1; budgets-ux-fixes §4 (`archived-count-zero`: "Archived budgets (0 · 1 hidden)"); ux-fixes-plan call 50.
- **BUDGET-08.7** (screen) Unarchive offers three choices, from the start of the current period (preselected), from today, or from the next period, and puts the budget back in its group and place with exactly the settings it had before archiving.
  Example: Gym was in Household, third place, limit 40.00 €, and was archived on 18 Nov with "stop at the next period"; unarchived from the start of the current period it is third in Household again with 40.00 €.
  Source: budgets-design §10.5 (my call); step1-plan call 15; step1-pages-plan call 14.
- **BUDGET-08.8** (screen) Archive and Unarchive offer an Undo toast ("Budget archived", "Budget unarchived"); Undo puts back exactly what they wrote (the settings, the archive day, hidden or not) and is refused once the budget has changed since.
  Example: the user archives Gym and presses Undo at once: Gym is back as it was. If the budget's limit was changed after archiving, Undo is refused.
  Source: budgets-design §10.5; ux-fixes-plan call 95.
- **BUDGET-08.9** (screen) Hide, on an archived budget, takes it out of the Archived budgets list; "Show hidden (N)" shows the hidden ones faint, each with Unhide; hiding changes nothing else, so a hidden budget's history and past keep-outs stay.
  Example: Gym is archived and hidden: the list no longer shows it; "Show hidden (1)" reveals it with Unhide; Gym's past periods still count as before.
  Source: budgets-decisions 8.6 ("And hide from archive"); budgets-design §10.5 (my call); budgets-ux-fixes §4 (`archived-count-zero`).
- **BUDGET-08.10** (screen) An archived budget's own page says so at the top, "Archived on 14 Nov", followed by "· Hidden" while it is hidden.
  Example: Gym archived on 14 Nov and hidden: its page opens with "Archived on 14 Nov · Hidden".
  Source: budgets-design §10.2; step1-pages-plan call 44.
- **BUDGET-08.11** (data) The budget's Archive and Unarchive act on the period that holds today: on a budget's page they are hidden while a past or future period is shown, and a "Back to today" button leads back to them; from the form they act on today's period whatever date is shown.
  Example: viewing September on Gym's page, there is no Archive button but a "Back to today" one.
  Source: step1-pages-plan call 27.
- **BUDGET-08.12** (data) Another budget's rule may still name an archived budget and it applies as written; the sender's form shows an archived budget as "(archived)". What carry-over and moves toward an archived budget do is PILE's.
  Example: Food's rule says "not Eating out's rule"; Eating out is archived: Food still excludes what Eating out's rule matches. The budget picker in Move shows "Eating out (archived)" only while it is the picked value.
  Source: budgets-design §10.5 ("Toward an archived budget"); step1-pages-plan call 31.
- **BUDGET-08.13** (screen) The Archive button carries an icon, and the named period's Archive button has the same icon; the wording stays.
  Example: both Archive buttons show the same icon with their label.
  Source: budgets-decisions 8.11 (`two-archive-buttons`, won't fix the wording; Pavel: "Add an icon, but wording is good."); ux-fixes plan task C7.
- **BUDGET-08.14** (data) A named period no budget uses any more can be archived, never deleted.
  Example: after the last budget on the period "Wife's payday" leaves it, the period can be archived and stays in the data.
  Source: budgets-design §10.5 (my call); TASKS "Budgets (next)" (named periods no budget uses archived).

## BUDGET-09 Edit tags and accounts without bending budgets' history
The user merges, moves or deletes a tag, or deletes an account, and wants his budgets' past to stay as it was unless he decides otherwise.
Where: the Tags page's dialogs and the Accounts page's account dialog (phone and PC); the budgets they name

- **BUDGET-09.1** (data) A tag merge rewrites every reference to the merged tag, in every history entry of every budget's rule, in a named period's salary rule and a journey period's journey; a rule or a history that names none of the merged tags is not written.
  Example: Food's rule names Supermarket in its 1 Aug entry; Supermarket is merged into Groceries: the entry now names Groceries; Gifts, which never named either, keeps its stamp.
  Source: CLAUDE.md "Tags" (`TagsRepository.merge`); budgets-data-design §6 (tag ids inside every history entry's rule trees); budgets-design §12 (References from JSON).
- **BUDGET-09.3** (data) With "keep history" (the Tags page's question, TAGS-14.2), every budget rule that named the old tag gets a new version, from the budget's period holding today (or its first period when it starts later), that names the copy, or the merge target, as well; a payday period's salary search naming it gets the same. An archived budget is not widened, and a budget with no period is widened from today. The tag changes (TAGS-14.3) and every widened rule are written together, or nothing.
  Example: Coffee moves from Food to Leisure with "keep history": Food's rule keeps counting the archived Coffee, and a budget "Coffee" (rule: Coffee) counts the archived Coffee's October receipts and, from November, the new Coffee's receipts too; when the save fails, neither the copy nor any widened rule exists, and Coffee is still a live tag under Food.
  Source: budgets-design §7.2; budgets-decisions 8.9 ("with 'keep history', rules that named the old tag also count the copy from the current period": "yup"); step1-plan calls 33, 34 and 60.; budgets-step2-plan call 22 (written together); budgets-step1-plan call 63 (a budget with no period). See also TAGS-14.3 for what happens to the tags themselves.
- **BUDGET-09.5** (data) A tag edit that changes no budget's past goes ahead without asking, and so does a merge that arrives by sync, which was confirmed on the other device and is recomputed silently. Deleting a tag with no sub-tags changes no budget's past, since a deleted tag keeps its parent; deleting one with sub-tags lifts them out and asks first.
  Example: deleting the unused tag #oldtrip asks nothing; deleting "Eating out" with the sub-tags Pizza and Sushi asks, with the differences listed.
  Source: budgets-design §7.2; step1-plan call 58. See also TAGS-14.1 for the question the Tags page asks before an edit that changes the past.
- **BUDGET-09.6** (screen) When the budgets cannot be read, a tag edit that needs the history check is not saved, and the dialog says it could not save.
  Example: the budget tables fail to load while the user merges two tags: the merge is not written and the dialog reports it.
  Source: step1-plan call 61.
- **BUDGET-09.7** (screen) A deleted tag in a rule keeps matching the transactions that still carry it and shows struck through in the editor; a rule never brings a deleted tag back.
  Example: Food's rule names the deleted tag #lunchbox: the editor shows #lunchbox struck through, and transactions carrying it still count.
  Source: budgets-design §7.2 and §12 (References from JSON).
- **BUDGET-09.9** (sync) When "keep history" is half-applied across devices, the later whole-row save wins and nothing repairs it: phone A's widened rule can lose to phone B's later save of the same budget while the copied tag and the archived old tag survive, so transactions tagged with the copy stop counting in that budget from that period on. Decided, Pavel 2026-12-13: "Hmm. Let's keep as-is, but will review in v1.1" (MTKR-113); it stands as built (the Tags page side is TAGS-14.3, the counts GAUGE-18.1).
  Example: on phone A the user moves Coffee under Leisure with "keep history" at 10:00 (Food's rule is widened to name the new Coffee); on phone B, offline, the user raises Food's limit at 10:05; after both sync, B's whole Food row wins and the rule again names only the archived Coffee: purchases tagged with the new Coffee no longer count in Food.
  Source: step2-plan call 56 (decided, Pavel 2026-12-13: "Hmm. Let's keep as-is, but will review in v1.1" (MTKR-113)); budgets-data-design §1 ("The cost, accepted").

## BUDGET-11 Open a budget's page and act on it
The user opens a budget from the Budgets page and uses the actions on its page.
Where: a budget's page (phone and PC)

- **BUDGET-11.1** (screen) A budget's page has a back link "Budgets" in its header, on every width, that returns to the Budgets page on the date the budget's page shows.
  Example: viewing Food on 15 Jul on a phone, the link "Budgets" returns to the Budgets page showing 15 Jul.
  Source: budgets-ux-fixes §2 (`no-back-link`; Pavel: "I'd say it's a 'Moderate' issue. :D"); ux-fixes-plan call 35.
- **BUDGET-11.2** (screen) The page's actions are Edit, Move money (PILE), Start a new period now / on a date (PERIOD), Archive or Unarchive, and Hide or Unhide for an archived one.
  Example: Food's page offers Edit, Move money, Start a new period, Archive; archived Gym's page offers Unarchive and Hide.
  Source: budgets-design §10.2 (Actions).
- **BUDGET-11.3** (screen) Both budget pages read the store again every time they are opened, so what changed elsewhere (a sync, a tag edit) shows at once.
  Example: after a sync brings a new limit, opening Food shows it without a reload.
  Source: step1-pages-plan call 28.
- **BUDGET-11.4** (screen) While budgets exist, the Budgets page never shows its empty state and a budget's page never says "This budget is not there.", whatever read is still unfinished.
  Example: at startup on the Budgets page the page waits for the load and then shows the budgets, with no empty-state flash.
  Source: step2-plan call 52.

## BUDGET-12 Fix a refused form or leave one half-typed
The user makes a mistake in a budgets form, or presses Escape with changes typed.
Where: the budget form, the period dialog, the group dialog, the Move and Spread dialogs (phone and PC)

- **BUDGET-12.1** (screen) A refused Save scrolls the first refused field to the middle, focuses it and marks the field itself, not only red text, and repeats a one-line reason beside the footer buttons; nothing is marked before the first Save attempt.
  Example: on a phone the user presses Save with an empty block far above the footer: the form scrolls to that block, focuses it, rings it and shows the reason beside Save.
  Source: budgets-ux-fixes §1.5 (`errors-out-of-view-phone`; Pavel: "Also, highlight the field, not just make the red text."); ux-fixes-plan call 20; accounts catalogue ACCT-03.8 for the same pattern. See also PERIOD-01.7, ACCT-03.8 and TAGS-02.7 for the same pattern on other forms.
- **BUDGET-12.2** (screen) Escape, the close button or Cancel on a budgets form with changes asks "Discard your changes?" with "Keep editing" and "Discard"; a derived value left derived is no change.
  Example: the user types a new name in the budget form and presses Escape: the question appears. Opening the form and pressing Escape at once closes it; so does a form where only derived fields moved.
  Source: budgets-ux-fixes §1.6 (`escape-discards-edits`; Pavel: "Also, there should be an 'undo' action later, as with categories, iirc."); ux-fixes-plan calls 21 and 68. See also PERIOD-10.8 (the period dialog), ACCT-03.9 and TAGS-02.8.
- **BUDGET-12.3** (screen) The choice dialogs (Start a new period, Archive, Unarchive, Count in) close without asking "Discard your changes?", since a few radio choices are not typed work.
  Example: the user opens Archive, ticks a choice and presses Escape: the dialog closes with no question.
  Source: ux-fixes-plan call 99, accepted by Pavel, 24 Nov.
- **BUDGET-12.4** (screen) Under Hide amounts every amount written as text in the budgets dialogs shows "•••" and no amount reaches a title or an aria-label; the amount inputs keep showing their numbers.
  Example: with Hide amounts on, the Spread dialog's sum message shows "•••" while the typed shares stay readable in their inputs.
  Source: ux-fixes-plan calls 96 and 97; calendar-dials-plan Call R7.
- **BUDGET-12.5** (screen) A budgets form shows only the settings that are relevant to what is chosen in it.
  Example: the weekend-day boxes of a period dialog show only while the start moves off a weekend (PERIOD-03.5).
  Source: budgets-decisions 8.11 (`weekend-days-irrelevant`; Pavel: "forms should show only relevant settings"); ux-fixes-plan call 46. See also PERIOD-03.5.

## BUDGET-13 Edit budgets on two devices
The user edits budgets on his phone and his wife on hers, offline, and both sync later.
Where: sync, the Budgets page on both devices

- **BUDGET-13.2** (sync) A merge of two histories entry by entry is not built; the accepted cost is the whole-row win of SYNC-06.5.
  Example: the same two edits as above never combine into a budget with both changes.
  Source: budgets-data-design §1 ("A merge of the two histories entry by entry is a possible later refinement, not built now.").
- **BUDGET-13.3** (sync) The budgets are read again after a sync that merged or succeeded, and after a tag merge, so what arrived shows without a reload.
  Example: the laptop's new budget "Books" appears on the phone's Budgets page after the sync finishes.
  Source: CLAUDE.md "Cached (derived) columns" (the budgets store, `loadIfAny`); step2-plan call 2. See also SYNC-08.4.
- **BUDGET-13.5** (sync) A remote written by an app older than the budget tables downloads without failing (SYNC-09.2); one written by a newer app keeps its unknown history fields through an edit on this device. A budget whose history cannot be read stops the budgets from loading, with a message naming the budget.
  Example: a download from a remote made before the budgets existed completes without an error; a budget with an unreadable history makes the budgets fail to load and the message names that budget.
  Source: step2-plan calls 12, 25, 26 and 29.

## BUDGET-14 Try budgets with demo data
The user wants budgets filled in to look around.
Where: Settings, development builds (CONF holds the page)

- **BUDGET-14.1** (data) The demo budgets button sits beside "Add demo transactions" in Settings in development builds only, and the demo budgets it makes persist in the database like any budget.
  Example: in a development build the user presses it: the Budgets page lists demo budgets, and after a reload they are still there.
  Source: step1-plan call 32 (changed: "2026-11-14, step 2: demo budgets persist"); step2-plan call 23; TASKS "Budgets (next)".
- **BUDGET-14.2** (data) The three-years dataset of 15,000 demo transactions has no button; it is made by calling `addDemoTransactions` with its `count` and `days` (there is no console hook in the app; in the dev server a module import reaches it), for measuring.
  Example: no button in Settings makes the three-years dataset; a developer calls `addDemoTransactions` with 15,000 transactions over three years.
  Source: step2-plan call 23. app (2026-12-10): `src/transactions/demoData.ts:20`; no console hook was found in `src/`, where step2-plan call 23 says "from the browser console".

## Decided, not built yet

- Limits that follow history automatically (recomputed at each period's start, shown as a derived value), and configurable limit suggestions (median or average, spending or limits, 1 to 12 periods, rounding, skipping journey periods): later, with analytics. Source: budgets-design §7, §14; budgets-decisions 8.7 point 6 (Pavel: "Let's postpone any graphs and 'smart history' until we're doing analytics").
- A pace that follows the usual spending curve, charts of a budget's history, the read-only overlap map of two or three groups. Source: budgets-design §5, §14; TASKS "Later, with analytics".
- Phase 2: the transaction dialog's budget list, a budget as a filter and a strip of pinned budgets on the Transactions page, notifications at the thresholds (per device, per budget, synced spending), and a refund switch on income transactions. Source: budgets-design §14; TASKS "Phase 2, around the app"; budgets-decisions 4.2, 7.3, 8.8.
- More rule terms (purchase currency, cash or not, amount range, note text) and a daily digest of notifications: a TODO to decide. Source: budgets-decisions 4.3, 7.3; TASKS "TODO, to decide".
- An Undo after discarding a form's changes, like the app's other undoable actions. Source: budgets-ux-fixes §1.6; TASKS "Later" under "UX review fixes".

## Declined or undecided

- Deleting a budget: declined; budgets are only archived and hidden ("Let's not delete budgets, only archive them. And hide from archive. Let's not overwrite the history."). Source: budgets-decisions 8.6.
- Venn bubbles as the editor of how groups overlap: not chosen; the list is the editor. Source: budgets-decisions 6.1.
- Settings that cascade from app defaults to groups to budgets: not wanted; a choice with several meanings is a selector in the form with a default. Source: budgets-decisions 6.2.
- A starting pile as a setting: offered, not ticked (PILE holds the rest). Source: budgets-decisions 7.2.
- Zero-based budgeting (every euro assigned): not asked for, left out. Source: budgets-design §2.
- Decided, Pavel 2026-12-13, the behaviour as built stands: a budget with no period changing from the day of the change (BUDGET-03.12, MTKR-115: "Yup, that's the intuitive and expected behaviour. At least, to me."); a reorder as an edit of every budget it moves (BUDGET-07.8, MTKR-112: "Yeah, budget order is crucial for the spending rules. It's all-or-nothing. I suggest we leave it as is – both devices sync the same data in fullest, not a diff."); "keep history" half-applied across devices (BUDGET-09.9, MTKR-113: "Hmm. Let's keep as-is, but will review in v1.1"). Source: step1-plan call 73; step2-plan calls 55, 56.
- Starting a new period on an archived budget is not offered (PERIOD's). Source: step1-pages-plan call 40 ("Left for Pavel's call"); TASKS "UX review fixes (18 Nov)". An early-salary restart's effect on a saved payday change is settled: PERIOD-13.5 (Pavel, 2026-12-10, option A; 2026-12-11, option C).

## Gaps and conflicts


## Boundary notes

- BUDGET-06.5: whether a group with both switches at their defaults shows any chip is not in the records; the rule says nothing about it.
