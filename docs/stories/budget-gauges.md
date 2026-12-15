# Budget gauges (what counts and what is shown): stories

Prefix: GAUGE
Mined: 2026-12-09 at commit a5e2a9e from the docs; compared with the tests and the code on 2026-12-10 (docs/stories/coverage/budget-gauges.md). Rules sourced to the app say so in Source.
Sources: docs/plans/2026-11-10-budgets-decisions.md (all rounds, 8.1–8.11 with the notes of 18 and 24 Nov); docs/plans/2026-11-10-budgets-design.md §2, §4, §5, §7 (suggestions), §7.1, §7.2, §8, §10.1, §10.2, §10.4, §10.6, §11, §12, §13, §14, §15, §17; docs/plans/2026-11-14-budgets-data-design.md §1, §4, §5, §6; docs/plans/2026-11-18-budgets-ux-fixes.md §1–§4; the "Calls made" of docs/plans/2026-11-14-budgets-step1-plan.md (with Tasks 2, 9, 10 and 11), docs/plans/2026-11-14-budgets-step1-pages-plan.md (with Tasks P2 and P3), docs/plans/2026-11-14-budgets-step2-plan.md (with Task 9), docs/plans/2026-11-18-budgets-ux-fixes-plan.md (with "Left for Pavel's call" and Tasks E1–E3, B1, B3–B5, B7, B8, C8, D5, M3, S4, S6) and docs/plans/2026-11-24-budgets-calendar-dials-plan.md (Calls R1–R8 and P1–P29, Tasks 2 and 3, "Calls made while building"); TASKS.md "Budgets (next)", "Performance follow-ups"; REQUIREMENTS.md "Budgets"; CLAUDE.md "Tags" (`is_income`), "Sync tables" and "Cached (derived) columns" (`budget_counts`), "UI rules". The main checkout's `.superpowers/sdd/` holds no build records for budgets.

## GAUGE-01 Know which transactions a budget's rule takes
The user writes a rule ("Food, but not #work") and needs to know exactly which transactions, and which parts of them, it takes.
Where: every budget's numbers and its list of rows; the rule itself is written in the budget form (BUDGET)

- **GAUGE-01.1** (calc) A tag condition takes the tag and every tag of its kind under it, as the tag tree is now. A category condition looks at each part's category, a merchant, place or journey condition at the transaction's own, and a #tag condition at its #tags.
  Example: Food has the sub-category Restaurants. A dinner of 40.00 € in Restaurants counts in a budget whose rule is Food; a 9.00 € taxi tagged #work counts in a budget on #work, whatever its category.
  Source: budgets-design §4.1, §7.2 ("Rules name tags by id and take each with its sub-tags as the tag tree is now"); budgets-step1-plan Task 2 (Matching).
- **GAUGE-01.2** (calc) A tag condition also takes the tag's deleted sub-tags and the transactions that still carry a deleted tag, and follows a merged tag to the tag it was merged into. The Transactions page's filter, unlike a rule, takes live sub-tags only.
  Example: #school, under #kids, was deleted while 3 transactions still carry it: a budget on #kids still counts all three, and a rule naming #school still matches them; the Transactions filter on #kids leaves them out.
  Source: budgets-design §4.1, §7.2; budgets-step1-plan call 58; budgets-step2-plan call 15; CLAUDE.md "Tags" (`forRules` against `live`).
- **GAUGE-01.3** (calc) An account condition takes a transaction with a leg on that account, on either side.
  Example: a transfer of 500.00 € from Card to Savings matches a condition on Savings and one on Card.
  Source: budgets-design §4.1; budgets-step1-plan Task 2 (Matching).
- **GAUGE-01.4** (calc) A condition naming another budget's rule uses that rule as written, in the version in effect on the transaction's day, not what is left of that budget after its groups keep things out. An archived budget's rule still applies as written.
  Example: Food's rule is "Food, but not the rule of Eating out". Eating out's rule was Restaurants until 9 Nov and Restaurants or Cafés from 10 Nov: a café receipt of 6.00 € on 5 Nov counts in Food, one on 12 Nov does not. After Eating out is archived on 1 Dec, a café receipt on 5 Dec still does not count in Food.
  Source: budgets-design §4.1, §10.5 ("Toward an archived budget"), §12 ("One that names an archived budget keeps working as written"); budgets-step1-plan call 64.
- **GAUGE-01.5** (calc) "Any transaction" matches everything. A loop of rules that name each other, which only a sync can bring because a save refuses one, matches nothing at the point where it comes back, before that condition's "not" is applied.
  Example: offline, the phone sets A's rule to "the rule of B" and the laptop sets B's to "the rule of A". After both sync, A counts 0.00 € and B counts 0.00 €. A condition written "not the rule of B" inside A would then match every transaction.
  Source: budgets-design §4.1 ("Any transaction"); budgets-step1-plan calls 8, 51, Task 2 (Matching).
- **GAUGE-01.6** (calc) A split counts part by part: category conditions look at the part's category, every other condition at the whole transaction, and the budget counts each part the rule holds for, with that part's amount.
  Example: Amazon, 140.00 € split into Clothing 60.00 € and Office 80.00 €, tagged #mia: "Clothing" counts 60.00 €, "#mia" counts 140.00 €, and "#mia and not Office" counts 60.00 €.
  Source: budgets-design §4.3.
- **GAUGE-01.7** (calc) An envelope (a budget that counts "Nothing") counts no transaction at all; what it holds comes only from moves and carry-over (PILE).
  Example: the envelope "Vacation fund" does not count a 300.00 € flight tagged #vacation, and its page has no transactions.
  Source: budgets-design §4.2 ("Nothing: an envelope"; Pavel, 14 Nov: "Looks good"), §10.2 ("An envelope's page").

## GAUGE-02 Count spending net of refunds, but never the salary
The user wants a refund from the supermarket to roll his grocery budget back, while a salary paid into the same account must not ("income and refund are different things", Pavel, 11 Nov).
Where: a budget's page, its numbers and its rows (phone and PC); the income flag itself is set on the Tags page (TAGS)

- **GAUGE-02.1** (calc) A spending budget counts the expenses its rule matches; an income its rule matches is a refund and subtracts.
  Example: the budget "Joint card" (rule: the account Joint) has groceries of 80.00 € and a REWE refund of 12.50 € into Joint, category Groceries: it counts 67.50 €.
  Source: budgets-design §4.2 (Spending); budgets-decisions 2.3 ("Spending, refunds subtract", picked), 8.7 point 2 (Pavel: "I expect the refund from REWE to roll back the budget by default – but a salary should not").
- **GAUGE-02.2** (calc) Income in an income category is earnings, never a refund: a spending budget leaves it out (its row's words are GAUGE-10.2).
  Example: a salary of 3,000.00 € into Joint, category Salary (an income category), leaves "Joint card" at 67.50 €, and the salary's row reads "earnings, not counted".
  Source: budgets-design §4.2 (Income categories); REQUIREMENTS "Budgets"; budgets-step1-pages-plan call 23, Task P3 (`whyOf`).
- **GAUGE-02.3** (calc) A category is an income category by its own flag, or by its parent's when it sets none; a top-level category that sets none is not one.
  Example: Earnings is an income category and Salary under it sets nothing: Salary's incomes are earnings. The top-level "Gifts received" sets nothing: a 50.00 € gift into Joint subtracts from "Joint card" as a refund.
  Source: CLAUDE.md "Tags" (`is_income`: "NULL inherits the parent's, a top-level NULL is not income"); budgets-design §4.2, §12; budgets-step1-plan call 28.
- **GAUGE-02.4** (calc) A budget can ignore refunds instead: they then count nothing.
  Example: "Joint card" set to ignore refunds counts 80.00 €; the REWE row reads "refund, not counted".
  Source: budgets-design §4.2 ("Per budget, refunds can also be ignored altogether"); budgets-decisions 6.3 (Refunds, picked as configurable); budgets-step1-pages-plan Task P3 (`whyOf`).
- **GAUGE-02.5** (calc) An income budget counts earnings (income in an income category) and subtracts spending in an income category; a refund in any other category is not income and is not listed.
  Example: "Income on Joint" (income, rule: the account Joint) has a salary of 3,000.00 € and an expense of 200.00 € in Salary (salary paid back, its row reading "paid back"): it counts 2,800.00 €. The REWE refund of 12.50 € in Groceries is not on its page.
  Source: budgets-design §4.2 (Income; "Refunds in other categories are not income"), §17; budgets-step1-plan Task 2 (Roles). "Is not listed" is derived, not stated: such a part has no role in an income budget (Task 2, Roles), and a page lists only the parts a budget counts or that a group or an override keeps from it (budgets-step1-plan Task 9, `rows`).
- **GAUGE-02.6** (calc) Transfers between the user's own accounts never count as spending or income, whatever the rule.
  Example: moving 100.00 € from Joint to Wallet adds nothing to "Joint card" and nothing to "Income on Joint".
  Source: budgets-design §4.2 ("Transfers between own accounts never count as spending or income"); budgets-step1-plan Task 2 (Roles: transfers count nothing in spending and income budgets).
- **GAUGE-02.7** (screen) Changing a category's income flag (on, off, or back to inherited) asks first when it changes budgets' past: the Tags page lists the budgets whose closed periods change, before → after, and saves the flag only through "Rewrite history", enabled once the user has typed exactly "rewrite history" (as for a move, TAGS-14.2); Cancel saves nothing, and a change that alters no closed period saves at once. There is no "Keep history" for the flag: no copy is made and nothing is archived, and switching the flag back undoes it. Sub-categories that inherit the flag change with it; one with its own flag does not, and the rows of a category merged away count by the category they went to. A save that moves the category and changes its flag asks once, listing what the two change together (TAGS-14.1). "Keep history" is offered only when the move itself changes the past and the new flag, set on the tag where it is, changes no closed period; keeping history then puts the new flag on the archived tag as well as on the copy. When the flag would change a closed period there, only "Rewrite history" (typed) and Cancel are offered, with a note that changing the parent and the flag in two saves keeps the move's history. The list, for the flag as for a move, a merge or a delete, also names a closed period whose total stays while what is left changes (an earlier period carries more or less into it), with what is left before → after (BUDGET-05.9). When "Keep history" itself would change a closed period (the rules it widens count a merge target's rows from the current period on, and a group keeps them out of a shorter budget below), the question lists those periods under Keep too, and Keep needs "rewrite history" typed as Rewrite does; a Keep that changes none needs nothing typed. A Keep refused on a name clash at the new parent saves nothing, the flag included.
  Example: on 14 Nov the user marks "Gifts received" as an income category: the Tags page lists "Joint card: October 30.00 € → 80.00 €", since October's 50.00 € gift would stop subtracting as a refund. Typing "rewrite history" and pressing "Rewrite history" saves the flag; Cancel leaves "Gifts received" as it was. Marking "Leisure", which has no incomes, saves at once.
  Source: budgets-design §7.2 (only merges, moves and deleted parents are named; "Renaming, recolouring, archiving and other names change nothing"), §4.2 ("The flag is for budgets"); stories-build-design §2.5 (2026-12-10; ruled 2026-12-10 "I11 revised": a warning, not a keep-history copy, since a copy under the same parent would take the tag's name; a save changing both parent and flag keeps the move's keep-history handling, with the flag's budgets in the same list; the manager's ruling on the F6 review, I1, 2026-12-10: no Keep history when that flag changes a closed period where the tag is, after Pavel's answer dep-group-start, pick A: ask "rewrite history" whenever the change would alter a closed period of any budget); app (2026-12-10): `src/components/tags/TagEditDialog.vue:554`, `src/components/tags/TagHistoryDialog.vue:96`, `src/budgets/tagHistory.ts:106`; row 12 of BUDGET-05.9: `src/budgets/tagHistory.ts:211`, `src/components/budgets/PastChangesList.vue:46`.
- **GAUGE-02.8** (calc) An income can carry its own refund switch, which wins over its category (GAUGE-02.1, 02.2 and 02.3 hold for an income with no switch set): marked a refund, a spending budget subtracts it (or counts nothing of it when that budget ignores refunds, GAUGE-02.4), even in an income category; marked earnings, a spending budget leaves it out, even outside an income category. The switch means nothing on an expense or a transfer.
  Example: a 40.00 € repayment of a loan into Joint, category Salary and marked a refund, takes 40.00 € off "Joint card". A 30.00 € gift into Joint, category Groceries and marked earnings, leaves "Joint card" alone and its row reads "earnings, not counted".
  Source: MTKR-172; budgets-design §4.2 ("an income transaction also gets a refund switch … to mark one income as a refund, or not, whatever its category"); budgets-decisions 8.8 (Pavel: "schedule it for later (phase 2, iirc)"); Pavel, 14 Nov: "refund flag on a transaction … ok".
- **GAUGE-02.9** (calc) In an income budget, an income counts as earnings when the switch says so, in any category, and an income marked a refund is not listed, even in an income category; spending in an income category still subtracts (GAUGE-02.5).
  Example: "Income on Joint" counts the 30.00 € gift in Groceries marked earnings, and does not list the 40.00 € Salary row marked a refund.
  Source: MTKR-172; budgets-design §4.2 (Income: "Refunds in other categories are not income").

## GAUGE-03 Track money saved into chosen accounts
The user sets a savings goal on real accounts ("move at least 500 € to savings each month") and wants only real saving to count.
Where: a "transfers into accounts" budget's page and row (phone and PC)

- **GAUGE-03.1** (calc) A "transfers into accounts" budget counts transfers from any other account into its accounts, minus transfers from them to any other account; a transfer between two of its accounts counts nothing.
  Example: "Savings" names Savings and Savings2. Card → Savings 500.00 €, Savings → Card 200.00 € and Savings → Savings2 100.00 €: it counts 300.00 €, and the 200.00 € row reads "moved out".
  Source: budgets-design §4.2 (Transfers into accounts); budgets-decisions 2.3 ("Savings via transfers", picked); budgets-step1-plan Task 2 (Roles); budgets-step1-pages-plan Task P3 (`whyOf`).
- **GAUGE-03.2** (calc) Money spent straight from those accounts subtracts.
  Example: an expense of 50.00 € paid from Savings lowers the 300.00 € to 250.00 €; its row reads "spent from it".
  Source: budgets-design §4.2 ("Money spent straight from them subtracts"); budgets-step1-pages-plan Task P3 (`whyOf`).
- **GAUGE-03.3** (calc) Interest paid into those accounts is income, not a transfer: it counts only while the budget's interest switch is on.
  Example: 4.00 € of interest into Savings leaves the budget at 250.00 € (its row reading "interest, not counted"); with the switch on, it counts 254.00 €.
  Source: budgets-design §4.2, §17; budgets-step1-plan Task 2 (Roles); budgets-step1-pages-plan Task P3 (`whyOf`).
- **GAUGE-03.4** (calc) [retired 2026-12-14: replaced by GAUGE-03.7; Pavel picked option B on MTKR-123, so a refund gives back what the spending took] A refund into one of those accounts counts nothing (as income it counts only with the interest switch, and then as interest), although the spending it reverses subtracted.
  Example: a 50.00 € purchase paid from Savings takes 50.00 € off the budget; its 50.00 € refund into Savings gives nothing back, so the pair leaves the budget 50.00 € lower.
  Source: budgets-step1-plan call 74 (found during the build; left for Pavel's call, still open in TASKS "Budgets (next)"); it follows budgets-design §4.2 (income into those accounts counts only as interest, with the switch). Not marked [conflict]: Pavel's "I expect the refund from REWE to roll back the budget" (budgets-decisions 8.7 point 2) speaks of spending budgets.
- **GAUGE-03.5** (calc) The budget's rule, if it has one, only narrows what its accounts give.
  Example: "Savings" with the rule category Savings counts a 500.00 € transfer into Savings in the category Savings, and not a 100.00 € one in the category Repayment.
  Source: budgets-design §4.2 ("the rule, if any, only narrows further"), §17.
- **GAUGE-03.6** (screen) Its page's rule line names its accounts, followed by its rule when it has one.
  Example: "Savings" with no rule reads "Counts: transfers into Savings, Savings2".
  Source: budgets-ux-fixes-plan call 98 (accepted with every UX-fixes call, budgets-decisions 8.11, note of 24 Nov).
- **GAUGE-03.7** (calc) A refund into one of those accounts adds what it returns, in the period of its own counting date, whatever the interest switch says; earlier periods stay as they were. The switch that makes a spending budget ignore refunds (GAUGE-02.4) is not this budget's. Its row reads "refund", or "marked as a refund" (GAUGE-10.2). A negative part of an income (a tax or a fee taken from what arrives) is no refund of its own while a part of that income that adds is earnings: it counts with that interest (GAUGE-03.3).
  Example: "Trip fund" names Savings. In October 200.00 € moved in and a 50.00 € flight paid from Savings leave it at 150.00 €. The flight's 50.00 € refund into Savings on 20 October makes October 200.00 €; arriving on 3 November instead, it leaves October at 150.00 € and November counts 50.00 €. A partial refund of 20.00 € on 20 October makes October 170.00 €. A deposit interest line of 0.23 € into Savings (Interest +0.31 €, Taxes −0.08 €, MATCH-07.4) counts nothing with the interest switch off and 0.23 € with it on.
  Source: MTKR-123 (Pavel, 2026-12-14, option B on the batch calls page: "Yup, looks like making the expenses in the budget smaller is the right thing to do."); replaces GAUGE-03.4 (budgets-step1-plan call 74). The negative part: MTKR-123 review, 2026-12-14 (a tax withheld from imported interest must not count as a refund).
- **GAUGE-03.8** (calc) An income into one of those accounts in a category marked income is income, whatever it is (interest, a salary, a gift): it counts only while the interest switch is on (GAUGE-03.3). An income in a category not marked income is a refund and counts back (GAUGE-03.7). The income's own refund switch wins over its category (GAUGE-02.8), and a split counts part by part until that switch is set.
  Example: 4.00 € of bank interest into Savings in "Bank interest", an income category, reads "interest, not counted" with the interest switch off and counts 4.00 € with it on. A 50.00 € refund of a flight into Savings in "Travel", not an income category, counts 50.00 €, switch or not. An income of 54.00 € split into Travel 50.00 € and Bank interest 4.00 € counts 50.00 € with the switch off.
  Source: MTKR-123 (Pavel, 2026-12-14, answering the savings income call with A: "Err. All interest is to be explicitly marked as income – there's no distinction between interest, salary or money found on the street – the user may want to use a different category, but app-wise it's all income. Refunds are on categories that aren't marked as income categories."); GAUGE-02.8 (MTKR-172).
- **GAUGE-03.9** (calc) [known defect] A transfer with no category into or out of those accounts counts under a rule that names no category, such as "Any transaction" (GAUGE-03.1). A rule that names a category leaves it out, like every other rule, and the budget's list still shows it, with the note "no category, not counted"; it is not recorded among the budgets that matched it (GAUGE-19.1).
  Example: "Vacation fund" watches the Vacation account with the rule category Savings. 300.00 € moved from Card to Vacation with no category leaves the gauge as it was and is listed "no category, not counted"; with the rule "Any transaction" it counts 300.00 €.
  Source: MTKR-291 call 1 A (Pavel, 2026-12-15; note: "We will later add more budget rules"); category-optional-design §5.
  Defect: MTKR-291, designed in docs/plans/2026-12-15-category-optional-design.md, not built yet (task T2).

## GAUGE-04 Keep personal money out of the family's budgets
The user lets a dinner in Lisbon count in Food and in the Lisbon trip at once, while Max's personal money must not leak into any other budget ("Max's personal money should take precedence, and transactions there not leak to anywhere else", Pavel, 10 Nov).
Where: the order of the Budgets page; a budget's page ("Also counted in", "Kept out by"); the groups and their switches are set in reorder mode (BUDGET)

- **GAUGE-04.1** (calc) By default a transaction counts in every budget whose rule it matches.
  Example: a family dinner of 60.00 €, category Restaurants, journey Lisbon, counts in Food, Eating out and Lisbon 2026.
  Source: budgets-decisions 2.1 (Pavel: "all budgets are by default permissive and sharing"); budgets-design §5.
- **GAUGE-04.2** (calc) The page order is the priority: groups from top to bottom, then the budgets inside each from top to bottom. Budgets in no group act as one last group with both switches at their defaults.
  Example: groups Personal, Household and Trips, then the ungrouped "Gifts": Gifts is weighed after Trips, shares what it counts and keeps nothing out.
  Source: budgets-decisions 3.1 (Claude's proposal "Two switches per group", picked); budgets-design §5.
- **GAUGE-04.3** (calc) In a group that counts "once" inside, a part counts only in the group's first matching budget in page order; the later ones do not count it, and list it in their main list with "counted in <that budget>".
  Example: Household set to once, Food above Eating out: the 60.00 € dinner counts in Food; Eating out's page lists it with "counted in Food" and counts 0.00 € for it.
  Source: budgets-design §5; budgets-step1-pages-plan Task P3 (`whyOf`); budgets-ux-fixes-plan call 15.
- **GAUGE-04.4** (calc) A group set to keep out of every group below, or of chosen groups below, stops those groups counting what it counted; a group can keep out only groups below it.
  Example: Personal (once, keep out of every group below) holds Max's money (#max, or the account "Max's card"). Max's lunch of 12.00 € in Lisbon, tagged #max, counts only in Max's money: not in Food, Eating out or Lisbon 2026.
  Source: budgets-decisions 3.1, 6.1 ("keep out" gets a target: every group below, or chosen groups); budgets-design §5. See also BUDGET-05.8 and BUDGET-05.9 for how far a budget placed in a group reaches back.
- **GAUGE-04.5** (calc) A part that a budget's rule matches but its flow lists without counting (earnings in a spending budget) still takes part in the priorities, so a group that keeps out keeps it out of the groups below.
  Example: Max's salary of 500.00 € into Joint, tagged #max, category Salary, is "earnings, not counted" in Max's money, and "Income on Joint" in Household below does not count it either.
  Source: budgets-step1-plan call 11.
- **GAUGE-04.6** (calc) A transaction is placed by the groups, switches and order in effect on its accounted day (its date override when it has one), even in a budget that counts by the day it happened.
  Example: Personal is created from 1 Dec, "from this period on". Max's lunch on 20 Nov still counts in Food; one on 5 Dec counts only in Max's money; one that happened on 30 Nov with an override to 1 Dec counts only in Max's money.
  Source: budgets-design §5 ("using the rules, switches and order in effect on the transaction's counting date"); budgets-step1-plan call 10; budgets-ux-fixes-plan call 78.
- **GAUGE-04.7** (screen) A budget's page says in words where else its money counts and what was kept out of it: "Also counted in: …" with each other budget and its amount, and "Kept out by <group>: …" with the amount.
  Example: Food's November page reads "Also counted in: Lisbon 2026 60.00 €, Eating out 60.00 €" and "Kept out by Personal: 12.00 €".
  Source: budgets-design §10.2, §5 ("a budget's page lists in words where else its money counts and what was kept out of it").

## GAUGE-05 Count a transaction in, or leave it out, by hand
The user decides that one purchase belongs in a budget its rule misses, or does not belong in one it matches ("optionally to forcefully exclude a specific transaction from a budget – or to forcefully add it", Pavel, 10 Nov).
Where: a budget's page: a row's actions, "Count a transaction in…", the "Kept out by" line (phone and PC)

- **GAUGE-05.1** (calc) "Leave out of this budget" stops that budget counting the transaction, which then reaches the groups below as if the budget had not matched it.
  Example: Max's lunch of 12.00 €, left out of Max's money, counts in Food again.
  Source: budgets-decisions 6.3 (Pavel's words above); budgets-design §4.7, §5 ("A transaction left out of a budget is not counted by it, so it reaches the groups below").
- **GAUGE-05.2** (calc) A transaction counted in by hand counts whatever the rule says and whatever a group above keeps out; it counts every part the budget's flow can count, and the groups below treat it as counted.
  Example: a 25.00 € taxi with no Lisbon tag, counted into Lisbon 2026, adds 25.00 € to it. Max's lunch, kept out of Food by Personal, counted into Food by hand, adds 12.00 € to Food.
  Source: budgets-design §4.7 ("Forcing wins over the rule and over keep-outs from groups above"), §5; budgets-step1-plan calls 12, 13; budgets-ux-fixes-plan call 1.
- **GAUGE-05.3** (data) Counting in a transaction the budget could never count is refused: a transfer into a spending budget, anything into an envelope.
  Example: counting the 500.00 € transfer Card → Savings into Food is refused, and nothing is stored.
  Source: budgets-step1-pages-plan call 39; budgets-step1-plan call 12.
- **GAUGE-05.4** (screen) "Count a transaction in…" offers only transactions of the shown period that the budget can count and does not count yet, drawn as the Transactions page's rows under day headers without day totals, with a search box and the Transactions page's Filter panel and chips; picking a row counts it in.
  Example: on Food's November page the dialog lists a 9.00 € bakery receipt filed under Gifts, but not the transfer Card → Savings; picking the category Groceries in its Filter panel leaves only Groceries rows.
  Source: budgets-design §10.2; budgets-decisions 8.11 (`count-in-list-context`: "we need to extract the filter from the transacctions page and put it here too"); budgets-ux-fixes §1.1, §1.2; budgets-step1-pages-plan call 39, Task P3 (`countInCandidates`); budgets-ux-fixes-plan Task M3, calls 54, 87.
- **GAUGE-05.5** (screen) A row left out offers "Count it again"; a row counted in by hand offers "Back to the rule", after which a toast reading "Back to the rule" offers Undo.
  Example: on Lisbon 2026's page the taxi counted in by hand → "Back to the rule" takes its 25.00 € off and the toast offers Undo; Undo counts it in again.
  Source: budgets-ux-fixes §2 ("Back to the rule" can be undone); budgets-step1-pages-plan Task P3; budgets-ux-fixes-plan Task B8, call 34.
- **GAUGE-05.6** (screen) Rows that a group above keeps out leave the main list: the line "Kept out by <group>: …" opens into them, and each offers "Count in this budget", which counts it in by hand.
  Example: Food's page shows "Kept out by Personal: 12.00 €"; opened, it lists Max's lunch with "Count in this budget"; pressing it raises Food's spent so far by 12.00 € and the row then reads "forced in".
  Source: budgets-decisions 8.11 (`transaction-row-actions`: "shouldn't the 'left out options' have a way to force these into this budget?"); budgets-ux-fixes §2; budgets-ux-fixes-plan calls 1, 15 (accepted by Pavel, 18 Nov), Task B7.
- **GAUGE-05.7** (calc) In a group that counts once, a transaction counted by hand into a later budget counts there as well, and the earlier budget keeps it too.
  Example: Household (once): the 60.00 € dinner counts in Food; counted into Eating out by hand, it counts 60.00 € in each.
  Source: budgets-step1-plan calls 13, 49.
- **GAUGE-05.8** (calc) A transaction counted in or left out by hand that is then deleted simply stops counting.
  Example: deleting the taxi counted into Lisbon 2026 lowers it by 25.00 €, and nothing else changes.
  Source: budgets-design §4.7 ("A forced transaction that is deleted simply stops counting").
- **GAUGE-05.9** (screen) A row's actions sit inside the row on a PC, where the button reads "Leave out" and carries the full words as its title. They move behind a ⋯ menu on a phone, and on a PC whenever the list is under 64 rem wide, the sidebar open or not.
  Example: at 1440 px with the sidebar closed, Food's rows show "Leave out" on the row's line; at 390 px each row has a ⋯ whose menu holds "Leave out of this budget".
  Source: budgets-design §10.2; budgets-decisions 8.11 (`transaction-row-actions`: "On phone, put it behind the breadcrumbs, and on PC – there's enough space in the row itself"); budgets-ux-fixes-plan call 90 (accepted by Pavel, 24 Nov), which replaced call 14; CLAUDE.md "UI rules" (One phone width).
- **GAUGE-05.10** (screen) The "Count in" choice dialog closes without asking "Discard your changes?".
  Example: in "Count a transaction in…" the user types "bakery" into its search and presses Escape: the dialog closes at once.
  Source: budgets-ux-fixes-plan call 99 (accepted by Pavel, 24 Nov).
- **GAUGE-05.11** (sync) The same transaction counted in, or left out, of the same budget on two devices is one record after the sync.
  Example: offline, both phones leave Max's lunch out of Max's money; after both sync there is one such record, and Food counts the lunch once.
  Source: budgets-design §12 (`budget_overrides`: "the same override made on two devices merges into one row").
- **GAUGE-05.12** (sync) A transaction counted in and the same transaction left out of one budget on two devices before either syncs are one record, so the later save wins whole; a "Back to the rule" on one device is a delete of that record, settled like any other delete (SYNC).
  Example: offline, the phone counts the 25.00 € taxi into Lisbon 2026 and the laptop leaves it out of Lisbon 2026; after both sync there is one record, with whichever choice was saved later, and Lisbon 2026 counts the taxi only if that is "counted in".
  Source: budgets-data-design §6 (`budget_overrides`: id = `nameBasedId(budget, transaction)`, `force` 'in' or 'out'; a row syncs whole, latest wins, §1); step1-plan Task 5 (setting 'in' and then 'out' leaves one row, `force: 'out'`). Derived from these, not stated for two devices; answers the earlier gap.

## GAUGE-06 Count in the budget's currency, by the day that matters
The user keeps budgets in euros (or in lari for a trip) while paying in several currencies, and files some purchases into another month than the one they happened in.
Where: every amount, total and row of the budgets pages

- **GAUGE-06.1** (calc) Each budget has a currency, the base currency unless another is chosen; its limit, pile and gauge are in it.
  Example: base currency EUR; the budget "Tbilisi trip", in GEL with a limit of 1,500.00 GEL, shows its gauge in GEL.
  Source: budgets-design §4.4; budgets-decisions 7.1 (Budget currency, picked as configurable).
- **GAUGE-06.2** (calc) By default ("auto") the side of a transaction already in the budget's currency counts exactly; otherwise the amount that left or reached the account counts, converted. A budget can instead always take the account side, or always the price side, converted when needed.
  Example: 12,500 KZT paid from Kaspi KZT for a price of 65.00 GEL: the GEL trip budget counts 65.00 GEL exactly; set to the account side, it counts the 12,500 KZT converted. A EUR budget counts the 12,500 KZT converted, ≈ 24.04 € at 1 EUR = 520 KZT.
  Source: budgets-design §4.4; budgets-decisions 6.3 (Which amount side), 8.8 (Pavel: "Make a selector in the budget, yeah"); budgets-step1-plan Task 2 (Amount side).
- **GAUGE-06.4** (calc) When amounts lack a rate, the total is a bound that names the missing currency: a lower bound when the amounts left out add to it, an upper bound when they take from it. With left-out amounts of both signs it has no number and names the currency only.
  Example: Food holds 100.00 € and 52,000 KZT with no KZT → EUR rate: "≥ 100.00 €" with "no KZT → EUR rate". With a KZT refund of 1,000 KZT also unconverted, Food shows no number and names KZT.
  Source: budgets-design §2 (anti-goals: "a missing exchange rate silently makes a total smaller"), §4.4; budgets-step1-plan call 9, Task 2 (`totalOf`).
- **GAUGE-06.5** (calc) When every amount lacks a rate: amounts in several currencies, all on one side of zero, give "≥ 0" (or "≤ 0") naming them; amounts all in one currency give no number, naming it.
  Example: a EUR budget whose only rows are 52,000 KZT and 20,000 AMD, neither with a rate, shows "≥ 0.00 €" naming KZT and AMD. With only the 52,000 KZT row, it shows no number and names KZT.
  Source: budgets-step1-plan call 50 (several currencies); the one-currency half is derived from one line of budgets-step1-plan Task 2's contract (`totalOf`: "one currency with no rate at all, or unconverted amounts of both signs, give value: null"), read as "every amount in one currency that has no rate".
- **GAUGE-06.6** (screen) An amount names a missing rate exactly when it lacks one itself: Allotted lacks one only through what earlier periods fed it (its pile, carry-over sent to it), never through this period's own rows, which spent so far and by the end name.
  Example: an unconverted 52,000 KZT row in October, kept in Food's pile, makes November's Allotted name "no KZT → EUR rate"; a KZT row dated in November names it beside spent so far and by the end, not beside Allotted.
  Source: budgets-design §11 (last paragraph); budgets-step1-pages-plan call 48; budgets-step1-plan call 38.
- **GAUGE-06.7** (screen) A missing rate for a day up to today is fetched in the background; meanwhile the gauge shows the bound, and it shows the converted amount once the rate arrives. Nothing on the budgets pages waits for the network.
  Example: offline, Food reads "≥ 100.00 €" with its 52,000 KZT row; back online, once that day's rate arrives (1 EUR = 520 KZT), Food reads ≈ 200.00 €.
  Source: budgets-design §13 (Rates: "the gauge shows a bound until they arrive"), §15 ("missing rates, which never block a gauge"); budgets-step1-plan call 25, Task 10 (missing rates go to the rate service, then the budgets are worked out again).
- **GAUGE-06.8** (calc) A day after today has no rate of its own: an amount dated then uses the newest known rate, and a future period's gauge draws such amounts as derived (faint, "≈", the source on hover).
  Example: a 5,200 KZT dinner booked for 10 Dec, with the newest KZT rate 1 EUR = 520 KZT, counts ≈ 10.00 € in Food's December, drawn faint.
  Source: budgets-design §7.1 ("amounts in other currencies, at the newest known rate, since no rate exists for a day after today"); budgets-step1-plan call 25. See also TZ-08.3.
- **GAUGE-06.10** (calc) When a budget's date option changes between a transaction's two days, the settings in effect on its accounted day decide; it drops out only when the day they send it to has no settings (before the budget's start, or archived).
  Example: a budget counts by the day it happened until 31 Oct and by the accounted day from 1 Nov: an expense that happened on 31 Oct, filed to 1 Nov, counts once, in November. A budget started on 1 Nov that counts by the day it happened sends the same expense to 31 Oct, before its start, and does not count it.
  Source: budgets-design §4.5 (final review, 14 Nov); budgets-step1-plan call 66. See also TZ-07.3 for the counting date.
- **GAUGE-06.11** (calc) Rows dated after today inside the period are booked for later and count in "by the end". A budget can switch this off: then its gauge counts only up to today, and its page does not list the later rows.
  Example: Food has 430.00 € up to 14 Nov and a 50.00 € dinner on 20 Nov: booked for later 50.00 €, by the end 480.00 €. Switched off, by the end is 430.00 € and the dinner is not in Food's list.
  Source: budgets-design §4.6; budgets-decisions 6.3 (Later-dated rows); budgets-step1-plan call 68, Task 9 (engine.spec). See also GAUGE-07.1.

## GAUGE-07 See where a budget stands this period
The user opens one budget to see what is spent, what is still coming, what was allotted, and whether he will end within it.
Where: a budget's page (phone and PC)

- **GAUGE-07.1** (calc) Spent so far is what counts in the period dated up to today, booked for later what counts in it dated after today, and by the end is both. See also TZ-07.4.
  Example: Food (700.00 €, calendar month), today 14 Nov: November rows of 100.00, 200.00 and 130.00 € and a 50.00 € row on 20 Nov give spent so far 430.00 €, booked for later 50.00 € and by the end 480.00 €.
  Source: budgets-design §11; budgets-decisions 1.2 (Pavel: "what the current limit is, and will be by the end of period (we have transactions that will happen or are accounted in the future)"); budgets-step1-plan Task 9 (engine.spec).
- **GAUGE-07.2** (calc) Allotted is the limit (prorated when the period is cut short), plus the pile at the start, plus moves in, minus moves out. Its breakdown names each part, and lists moves in, moves out and carried in only when they are not zero. [retired 2026-12-13: replaced by GAUGE-07.14; Pavel: show them even at zero]
  Example: limit 700.00 €, pile at the start 100.00 €, 50.00 € moved in from Outside and 30.00 € moved out to Travel: Allotted 820.00 €, with all four in the breakdown. With no moves, the breakdown shows only the limit and the pile.
  Source: budgets-design §8 ("What a period has allotted"), §11; budgets-decisions 8.11 (`available-reads-as-left`: Pavel, "Maybe reword 'available' into 'allotted'?"); budgets-ux-fixes §2; budgets-step1-pages-plan call 40 (left for Pavel's call).
- **GAUGE-07.3** (calc) A period cut short has its limit prorated by days, unless the budget keeps it whole. Which periods are cut short is PERIOD's.
  Example: a 300.00 € monthly budget whose start was typed as 18 Nov: its first period, 18–30 Nov, is allotted 130.00 € (13 of 30 days); kept whole, 300.00 €.
  Source: budgets-design §6.5, §8; budgets-decisions 3.3 (Pavel: "if the period cuts short, its limit should be reduced proportionally. Configurable.").
- **GAUGE-07.4** (screen) The verdict shows once, in the gauge's colour: "Available N" or "Overspent N", N being Allotted minus by the end. With the dial look it sits in the dial's middle, with "<by the end> of <allotted>" under it; with the bar look it is the first line above the numbers.
  Example: Allotted 820.00 €, by the end 1,061.96 €: the dial's middle reads "Overspent 241.96 €" with "1,061.96 € of 820.00 €" under it.
  Source: budgets-design §10.2, §11; budgets-decisions 8.11 (`available-reads-as-left`, `dial-without-number`); budgets-ux-fixes-plan calls 25, 26 (accepted by Pavel, 18 Nov), which override budgets-ux-fixes §2 ("spent of limit").
- **GAUGE-07.5** (calc) Pace is Allotted × days gone ÷ days in the period, today counting as gone, or off. Left per day is (Allotted − by the end) ÷ days left, today counting as left, never below 0; it shows only for a spending "at most" budget whose period is longer than a day and has an end.
  Example: 1–30 Nov, Allotted 700.00 €, by the end 430.00 €, today 14 Nov: 14 days gone and 17 left; pace ≈ 326.67 €, left per day ≈ 15.88 €. With by the end at 750.00 €, left per day is 0.00 €.
  Source: budgets-design §11; budgets-decisions 6.4 (Pace marker); budgets-step1-plan call 36, Task 9 (gauge.spec); budgets-ux-fixes-plan call 82.
- **GAUGE-07.6** (calc) Fullness is by the end ÷ Allotted, with no number when nothing is allotted; Last period shows the previous period's Allotted and what it counted.
  Example: by the end 430.00 € of Allotted 700.00 €: fullness about 61 %. Last period: October, Allotted 700.00 €, counted 612.00 €.
  Source: budgets-design §11; budgets-step1-plan Task 9 (Gauge: no fullness when what is allotted is 0 or less).
- **GAUGE-07.7** (screen) The gauge's ticks are named: hovering the thin one says "Pace", the thick one "Limit", and an "About the ticks" hint beside the gauge explains both on focus and on a tap.
  Example: tapping "About the ticks" on a phone shows "The thin mark is the pace: where an even pace puts you today. The thick mark is the limit."
  Source: budgets-design §10.2; budgets-ux-fixes §2; budgets-ux-fixes-plan Task B1, call 27.
- **GAUGE-07.8** (screen) The line under the period reads "Counts: <the rule's summary>"; an envelope's reads "No transactions counted during this period".
  Example: Food's page reads "Counts: Food"; the Vacation fund's reads "No transactions counted during this period".
  Source: budgets-decisions 8.11 (`rule-summary-unlabelled`: Pavel, "Maybe 'no transactions counted during this period'?"); budgets-ux-fixes §2; budgets-ux-fixes-plan Task B4.
- **GAUGE-07.9** (screen) When by the end has no number (amounts of both signs without a rate), the gauge gives no verdict, reads "No number yet" and names the missing currency.
  Example: Food with an unconverted 52,000 KZT expense and an unconverted 1,000 KZT refund reads "No number yet" with "no KZT → EUR rate".
  Source: budgets-step1-plan call 70; budgets-ux-fixes-plan Task E1 (the words table).
- **GAUGE-07.10** (screen) An envelope shows what it holds, "Holds N", instead of a gauge, and has no spending numbers and no transactions; how its money came and went is PILE's.
  Example: the Vacation fund, fed 120.00 € from Outside, reads "Holds 120.00 €" on its page and on its Budgets-page row.
  Source: budgets-design §10.1, §10.2; budgets-step1-pages-plan calls 5, 42.

- **GAUGE-07.12** (calc) A period exactly at its limit is not over: the verdict reads "Available 0.00 €", and an amount within a billionth of zero counts as zero, so rounding dust never makes a budget over.
  Example: Food with 700.00 € by the end of 700.00 € allotted reads "Available 0.00 €"; with 701.00 €, "Overspent 1.00 €".
  Source: budgets-step1-plan call 55, Task 9 (gauge.spec: by the end 700 of 700 is a warning, 701 is over; the verdict goes by the sign of the result); budgets-ux-fixes-plan Task E1 (available when the result is 0 or more).
- **GAUGE-07.13** (screen) When refunds exceed expenses and a spending budget's counted total is below zero, the bar and dial draw nothing filled (clamped at zero); the verdict follows Allotted minus by the end, and Fullness is the signed ratio.
  Example: Food, Allotted 700.00 €, has 30.00 € of expenses and a 50.00 € refund: by the end is −20.00 €, the verdict reads "Available 720.00 €", the bar is empty and Fullness is the negative ratio.
  Source: budgets-design §11 (Fullness = by the end / allotted; the verdict); budgets-step1-pages-plan call 33 (the bar's scale); budgets-step1-plan Task 9 (Gauge: fullness has no number only when what is allotted is 0 or less). app (2026-12-10): `src/components/budgets/gaugeModel.ts:92-94`; `src/budgets/gauge.ts:50`.
- **GAUGE-07.14** (screen) A budget's Allotted breakdown always lists Moves in, Moves out and Carried in, also when each is 0.00, so a period whose carry-ins and move-outs cancel still shows them. An envelope's Holds breakdown shows the three rows at zero too; only the period history's held-flows list (PILE) leaves out parts that are 0.
  Example: a period with no moves reads "Moves in 0.00 €", "Moves out 0.00 €" and "Carried in 0.00 €" under the limit and the pile; with +50 and +100 carried in and 150 moved out, all three show.
  Source: MTKR-129 (Pavel, 2026-12-13: "I'd still show them, even at zero"); replaces GAUGE-07.2's last clause.
## GAUGE-08 Follow an income or savings target, or a cap, in its own words
The user tracks a salary he expects at least, savings he wants to reach, or earnings he must stay under, and the page should talk about receiving and saving, not spending ("alternative wording depending on this flag, even if it is derived", Pavel, 18 Nov).
Where: a budget's page; the Budgets page

- **GAUGE-08.1** (screen) A budget's labels follow what it counts and its kind of limit. Income reads "Received so far" and "Expected later"; transfers into accounts "Saved so far" and "Booked for later"; spending "Spent so far" and "Booked for later". A limit that wants at least that much is a "Target"; an income or transfers-into-accounts limit at most is a "Cap"; a spending one at most is the "Limit".
  Example: "Salary" (income, at least 3,000.00 €) shows "Received so far", "Expected later" and "Target"; "Mini-job" (income, at most 538.00 €) shows "Cap".
  Source: budgets-design §11; budgets-decisions 8.11 (`income-uses-spending-words`; and "Caps allowed, own words", 18 Nov); budgets-ux-fixes §2; budgets-ux-fixes-plan call 82 (accepted by Pavel, 24 Nov).
- **GAUGE-08.2** (calc) A target's verdict is "Still to reach N", N being Allotted minus what is received (saved) so far and never below 0, or "Target reached" once that reaches Allotted; what is expected later does not count. A spending minimum reads "Still to spend N".
  Example: Salary, target 3,000.00 €, 1,200.00 € received so far and 2,000.00 € expected later: "Still to reach 1,800.00 €". "Books" (spending, at least 50.00 €) with 20.00 € spent: "Still to spend 30.00 €".
  Source: budgets-design §11; budgets-ux-fixes-plan calls 28, 30 (as amended), 82.
- **GAUGE-08.3** (calc) A cap's verdict is "Room left N" or "Over the cap by N", worked out like Available and Overspent (Allotted minus by the end); "Over the cap by N" is written in red.
  Example: Mini-job, cap 538.00 €, with 400.00 € received: "Room left 138.00 €"; with 600.00 €: "Over the cap by 62.00 €" in red.
  Source: budgets-design §11; budgets-ux-fixes §2; budgets-ux-fixes-plan calls 82, 83.
- **GAUGE-08.4** (screen) Only a spending "at most" budget shows "Left per day".
  Example: Salary, Mini-job and Books show no Left per day; Food does.
  Source: budgets-design §11 ("Only spending at most shows 'Left per day'"); budgets-ux-fixes-plan call 82.
- **GAUGE-08.5** (screen) While its period runs, an "at least" budget shows no warning colour: its row never turns amber, its pace tick shows without colour, and its gauge fills on past the target without turning red.
  Example: Salary with 3,200.00 € received of its 3,000.00 € target on 20 Nov: its bar runs past the target tick and is not red, and its row is not amber.
  Source: budgets-design §4.2 ("An 'at least' budget"); budgets-step1-pages-plan calls 33, 36.
- **GAUGE-08.6** (screen) Once an "at least" period has ended, History shows it red when it fell short of the target and green when it reached it.
  Example: October's Salary, 2,800.00 € of 3,000.00 €: "short by 200.00 €" in red; November's, 3,000.00 €: "reached" in green.
  Source: budgets-design §4.2, §11; budgets-ux-fixes-plan call 30.

## GAUGE-09 Read a period that has ended as a result
The user looks back at September or October and wants a plain result (spent this, over by that), not running numbers.
Where: a budget's page on a past period, and its History (phone and PC)

- **GAUGE-09.1** (screen) A period that ended before today says so under its dates, "This period ended on <its last day>", besides the page's "Showing …" banner.
  Example: Food's page stepped back to October reads "This period ended on 31 Oct".
  Source: budgets-design §10.2; budgets-decisions 8.11 (`closed-period-labels`: "show somewhere in visible font that this budget period has ended"); budgets-ux-fixes §2; budgets-ux-fixes-plan Task B3.
- **GAUGE-09.2** (screen) A closed period reads "Spent" ("Received", "Saved") without "so far", keeps Allotted with its breakdown, Last period and Fullness, gives the verdict in History's words, and shows no Booked for later, By the end, Pace or Left per day.
  Example: Food's October, Allotted 700.00 € and 791.39 € spent, reads "Spent 791.39 €" and "over by 91.39 €", with no Pace and no Left per day.
  Source: budgets-design §11 (A closed period); budgets-ux-fixes §2; budgets-ux-fixes-plan Task B3, call 31.
- **GAUGE-09.3** (screen) History's verdicts are "within, N left" or "over by N" for a spending limit, "reached" or "short by N" for a target, and "within, N left" or "over the cap by N" for a cap, each in its tone and set close to the numbers.
  Example: September "within, 81.10 € left" (618.90 € of 700.00 €); October "over by 91.39 €".
  Source: budgets-design §11; budgets-decisions 8.11 (`history-rows`: "that 'over/within' is too far away on the right on the PC"); budgets-ux-fixes §2; budgets-ux-fixes-plan Task B5, calls 30, 82.
- **GAUGE-09.4** (screen) History lists the last 12 closed periods, newest first, with "Show 12 more" below. From 768 px it is a table headed Period, Limit (Target for "at least"), Spent and Verdict; below 768 px each period takes two lines. A period's dates are a link that shows that period.
  Example: on 14 Nov, Food, running since 2024, lists October back to November last year; "Show 12 more" adds the 12 months before; tapping "1 Sep – 30 Sep" shows September.
  Source: budgets-design §10.2; budgets-step1-pages-plan call 24; budgets-ux-fixes-plan Task B5, call 32.
- **GAUGE-09.5** (screen) An envelope's History rows read "Held N", with the parts of how it got there that are not zero, and no limit, by the end or verdict.
  Example: the Vacation fund's October row reads "Held 120.00 €".
  Source: budgets-design §10.2; budgets-step1-pages-plan call 42.
- **GAUGE-09.6** (screen) A one-off period that has not started yet shows the running labels.
  Example: "Lisbon 2026", a journey from 1 Dec, viewed on 14 Nov shows "Spent so far 0.00 €" and, under "Booked for later", a 400.00 € hotel booked for 2 Dec.
  Source: budgets-ux-fixes-plan call 71.

## GAUGE-10 See the transactions behind a budget's numbers
The user wants to trace every amount a gauge counts: which transactions, with which amount, and why ("every gauge must list its transactions, the amount each one counts with, and why", design anti-goal).
Where: a budget's page, its list of transactions (phone and PC)

- **GAUGE-10.1** (screen) The page lists the shown period's transactions in the Transactions page's own row (category chips, the ≈ amount, the device's row density), under plain day headers by the day the budget counts them on, with no day totals.
  Example: Food's November lists the 130.00 € market receipt of 12 Nov under its day's header, drawn exactly as on the Transactions page, compact when the device's density is compact; the header shows no day total.
  Source: budgets-design §10.2; budgets-decisions 8.11 (`scheduled-changes-invisible`: "use the same format of rows … that we use on the 'transactions' page"; `spread-name-differs`: "We need to show transactions as uniformly across the app as we can"); budgets-ux-fixes §1.1; budgets-ux-fixes-plan calls 11, 13, 84 (accepted by Pavel, 18 Nov).
- **GAUGE-10.2** (screen) [known defect] A row's note says why, when the reason is not plain: "forced in", "left out", "kept out by <group>", "counted in <budget>", "refund", "refund, not counted", "earnings, not counted" (with a link to the category), "marked as a refund", "marked as a refund, not counted" or "marked as earnings, not counted" (the income's own switch is the reason, GAUGE-02.8: no link), "paid back", "moved out", "spent from it", "interest", "interest, not counted" or "no category, not counted" (GAUGE-03.9). An expense, earnings in an income budget and a transfer into a savings budget's accounts carry no reason.
  Example: on "Joint card", the REWE refund reads "refund" and the salary "earnings, not counted"; the 80.00 € of groceries carries no reason.
  Source: budgets-design §4.2 ("a budget's transaction list labels income rows 'refund' or 'earnings, not counted', with a link to the category"), §10.2; budgets-step1-pages-plan Task P3 (`whyOf`); budgets-ux-fixes-plan Task B7; MTKR-291 call 1 A ("no category").
  Defect: MTKR-291, designed in docs/plans/2026-12-15-category-optional-design.md, not built yet (task T2).
- **GAUGE-10.3** (screen) For a split, the row's category chip leads with the part the budget counts.
  Example: on "Clothing", the Amazon row's chip leads with Clothing 60.00 €, not Office 80.00 €.
  Source: budgets-ux-fixes-plan Task B7 (the row's `focus` is the part's category).
- **GAUGE-10.4** (screen) A split with several parts counted in one budget is listed as one row per counted part, keyed by transaction and part and sorted by part; each row's chip leads with its own part.
  Example: On a budget whose rule is #mia, the Amazon split (Clothing 60.00 €, Office 80.00 €) counts 140.00 € and lists as two rows: 60.00 € led by Clothing and 80.00 € led by Office.
  Source: budgets-design §4.3, §10.2; budgets-step1-plan Task 9 (the page's rows are counted amounts, one per part); budgets-ux-fixes-plan Task B7. app (2026-12-10): `src/components/budgets/CountedRowList.vue:94`; `src/views/BudgetView.vue:391`.
- **GAUGE-10.5** (screen) Rows the budget does not count for a reason of its own (left out, counted once by an earlier budget) stay in the list; rows a group above keeps out are listed only under the "Kept out by" line (GAUGE-05.6).
  Example: Eating out's page lists the dinner with "counted in Food"; Max's lunch is not in its list but under "Kept out by Personal: 12.00 €".
  Source: budgets-ux-fixes-plan call 15 (accepted by Pavel, 18 Nov), Task B7.
- **GAUGE-10.6** (screen) Tapping a row opens the transaction dialog over the budget's page, as the Transactions page does; on a phone, Back closes it.
  Example: tapping the market receipt opens its dialog over Food's page; Back on the phone closes the dialog and leaves Food's page as it was.
  Source: budgets-design §10.2 ("Tapping one opens the transaction dialog"); budgets-step1-pages-plan call 3.
- **GAUGE-10.7** (screen) The link on an "earnings, not counted" row opens the Tags page with that category's dialog, once: a reload, or a switch of kind, does not open it again.
  Example: the link on the salary's row opens Salary's dialog on the Tags page; after a reload the Tags page shows no dialog.
  Source: budgets-design §4.2 ("with a link to the category, so a wrong flag shows where it matters"); budgets-step1-pages-plan calls 23, 32.

- **GAUGE-10.8** (screen) A row's note adds "counts N" when the amount the budget counts differs from the row's own amount: a part of a split, or another currency.
  Example: on the budget "Clothing", the Amazon row of 140.00 € reads "counts 60.00 €"; on a GEL budget, a 20.00 € row reads "counts 60.00 GEL" at 1 EUR = 3 GEL.
  Source: budgets-design §10.2 ("when the amount the budget counts differs from the one the row shows (a part, a refund's sign, another currency), 'counts 60.00 €'"); budgets-ux-fixes-plan call 12, Task B7.
## GAUGE-11 Scan every budget at a glance
The user opens the Budgets page to see, for every budget, how much of it is used and which ones are close to or over the limit.
Where: the Budgets page, List view (phone and PC); the gauge look and thresholds are per-device settings (CONF)

- **GAUGE-11.1** (screen) Each budget's row shows its icon and colour, its name, its period's dates, a bar, and spent so far against Allotted, with what is booked for later added as "+N later".
  Example: Food reads 430.00 € against 700.00 €, with "+50.00 € later".
  Source: budgets-design §10.1; budgets-step1-pages-plan call 4, Task P2.
- **GAUGE-11.2** (screen) The bar shows spent so far solid, booked for later lighter, the pace tick and the limit; the part past the limit is red. The bar's scale is the largest of Allotted, by the end and spent so far.
  Example: Food with 650.00 € spent and 100.00 € booked of 700.00 € draws its last 50.00 € past the limit in red, on a scale of 750.00 €.
  Source: budgets-design §10.1; budgets-decisions 5.1 ("Bar with markers"; picked "Bars in lists, dial on its page"); budgets-step1-pages-plan call 33.
- **GAUGE-11.3** (screen) An "at most" row (a spending limit or a cap) turns amber once by the end reaches the first warning threshold (80 % by default) and stays amber past the limit. The bar and its colours go by the end of the period, not by spent so far.
  Example: Food with 430.00 € spent and 140.00 € booked (by the end 570.00 € of 700.00 €, 81 %) is amber, though 430.00 € alone is 61 %. By the end at 559.00 € (79.9 %) is not amber; at 560.00 € (80 %) it is; at 700.00 € it is amber with nothing red; at 701.00 € its last 1.00 € is red.
  Source: budgets-design §10.1; budgets-decisions 6.4 (Warning thresholds); budgets-step1-pages-plan calls 4, 36; budgets-step1-plan Task 9 (gauge.spec verdicts).
- **GAUGE-11.4** (screen) A prorated Allotted is drawn as derived, its title naming the days ("Prorated: 17 of 30 days"); so is what an open-ended period holds at a date after today.
  Example: the 300.00 € budget started on 18 Nov shows 130.00 € faint, titled "Prorated: 13 of 30 days".
  Source: budgets-design §10.1; budgets-step1-pages-plan calls 41, 43.
- **GAUGE-11.5** (screen) A missing rate is named on its own line under the row's amounts.
  Example: "≥ 420.00 € / 700.00 €" on one line and "no KZT → EUR rate" on the line under it.
  Source: budgets-decisions 8.11 (`rate-note-wraps`: "it'll be good to have it look like '≥ 138,419.86€ / 3,000.00€' and ' no DEMO → EUR rate ' below"); budgets-ux-fixes-plan Task S6.
- **GAUGE-11.6** (screen) A budget with no period holding the date shown reads "Starts <day>" when it starts later, or "Not counting on <day>", instead of a gauge.
  Example: on 14 Nov a budget starting 1 Dec reads "Starts 1 Dec"; "Lisbon 2026", whose journey ran 1–10 Oct, reads "Not counting on 14 Nov".
  Source: budgets-step1-pages-plan Task P2; calendar-dials-plan P23, P29, Task 2 (`noPeriodText`). Design §7's "periods before it show spending only, without a verdict" is overridden for a budget's page: see GAUGE-13.7.
- **GAUGE-11.7** (screen) "Sort by fullness" lists every budget fullest first, groups set aside: the "at most" budgets first, then the "at least" ones, least reached first, then envelopes and budgets with no number. It lasts until the user leaves the page, is never remembered, and while pressed the button is filled and shows a check mark.
  Example: Eating out at 95 %, Food at 61 %, Salary at 40 % of its target and the Vacation fund sort as Eating out, Food, Salary, Vacation fund; after opening Transactions and coming back, the groups show again.
  Source: budgets-decisions 5.2 (Pavel: "let's not make it reordered every time a user enters the page. Though add a toggle like … 'sort by fullness' until the user exits the page"); budgets-design §4.2, §10.1; budgets-step1-pages-plan Task P2 (`byFullness`); budgets-ux-fixes-plan call 49.
- **GAUGE-11.8** (screen) The look of gauges and the warning thresholds are kept per device: bars in lists and a dial on a budget's page by default, each changeable; thresholds typed as percentages, one to five rising steps, 80 and 100 by default, the first one turning a gauge amber.
  Example: on the laptop the user types the thresholds "70, 100": Food at 72 % by the end turns amber there, and is not amber on the phone.
  Source: budgets-design §10.6; budgets-decisions 5.1, 6.2 (Pavel: "things like 'bar or gauge' can be put into settings, I suppose"), 6.4; budgets-step1-pages-plan call 18.
- **GAUGE-11.9** (screen) A gauge's spoken label gives a bound as a bound ("at least 69 %") and names the missing currency; it names no amount while amounts are hidden (APP).
  Example: Food at ≥ 69 % with a KZT row unconverted is read out as "at least 69 %" with "no KZT → EUR rate".
  Source: budgets-step1-pages-plan call 30.

- **GAUGE-11.11** (screen) Only the first warning threshold is read (the amber tone, the calendar legend); later thresholds are stored and do nothing.
  Example: The user types the thresholds "70, 90, 100": Food turns amber at 70 % by the end; nothing changes at 90 % or 100 %.
  Source: budgets-step1-pages-plan call 18; budgets-design §10.6, §14 (notifications at the thresholds, phase 2); budgets-decisions 6.4 (Warning thresholds), 7.3. app (2026-12-10): `src/budgets/gauge.ts:87-88`; `src/components/budgets/calendarModel.ts:268`.
## GAUGE-12 See what a group spends together
The user wants one figure for a group of like budgets (the household's spending this month) without counting a purchase twice.
Where: a group block on the Budgets page (phone and PC)

- **GAUGE-12.1** (calc) A group shows a total under its header only when two or more of its active budgets that count something share a named period and its end, one currency, the same flow and the same kind of limit; envelopes take no part, and budgets with no named period share none.
  Example: Household holds Food (700.00 €) and Eating out (200.00 €), both on Calendar month, in EUR, spending at most: it shows a total. With Eating out on Calendar week, or in GEL, it shows none. Trips holds "Lisbon 2026" and "Porto 2026", journey budgets with no named period: it shows none.
  Source: budgets-decisions 4.1 (picked "Shows a total — a group gauge adds up its budgets (each transaction once) when they share a period"); budgets-design §5; budgets-step1-pages-plan call 6; stories-build-design §2.5 (2026-12-10); app (2026-12-10): `src/budgets/engine.ts:1214`.
- **GAUGE-12.2** (calc) The total counts each transaction part once, however many of the group's budgets count it.
  Example: shared Household: Food counts 430.00 €, including a 40.00 € dinner that Eating out counts too: the total is 430.00 €, not 470.00 €.
  Source: budgets-decisions 4.1; budgets-design §5; budgets-step1-plan Task 9 (engine.spec: "the part once, not twice").
- **GAUGE-12.3** (calc) Only in a group that counts once inside is the total set against the sum of its budgets' Allotted; in a shared group it shows on its own.
  Example: Household set to once shows "Together" 430.00 € against 900.00 €; set to shared, "Together" 430.00 € alone.
  Source: budgets-design §5; budgets-step1-pages-plan call 6.
- **GAUGE-12.4** (screen) An "(i)" beside "Together" explains it: "Each transaction counted once."
  Example: tapping the (i) on a phone shows "Each transaction counted once."; hovering it on a PC does the same.
  Source: budgets-decisions 8.11 (`together-less-than-sum`: "Create a new '(i)' widget to be reused app-wide"); budgets-ux-fixes §4; budgets-ux-fixes-plan Task S4, call 19.
- **GAUGE-12.5** (calc) A group total that lacks a rate is a bound naming the missing currency, like any total.
  Example: Household's rows include 52,000 KZT with no rate beside 430.00 €: "Together" reads "≥ 430.00 €" with "no KZT → EUR rate".
  Source: budgets-design §11 (last paragraph: "on both pages and in group totals"); budgets-step1-pages-plan call 48.

## GAUGE-13 See budgets as they stood, or will stand, on another date
The user looks at last July or next month: the budgets of that date, their numbers then, and what can only be estimated ahead ("if the user added something to the next month and wants to see the next month's and weeks budgets, do we have a way to do so? I think we should", Pavel, 10 Nov).
Where: the Budgets page's date controls; a budget's page on a past or future period

- **GAUGE-13.1** (screen) The Budgets page shows today by default; the user can step a week or a month back or forward, or pick a date, and every budget then shows its period holding that date, under a banner naming the date with "Back to today".
  Example: on 14 Nov, +1 month shows 14 Dec: monthly budgets show December, a weekly one the week holding 14 Dec, and the banner offers "Back to today".
  Source: budgets-decisions 8.4; budgets-design §7.1, §10.1; budgets-step1-pages-plan Task P2.
- **GAUGE-13.2** (screen) The date shown is a view choice only: it is in the page's address, so Back returns to it, and opening a budget from its row keeps it, while Budgets opened from the navigation shows today and nothing is kept on the device.
  Example: on 14 Dec the user opens Food: Food's December shows; Back returns to the Budgets page on 14 Dec; Budgets from the navigation shows 14 Nov.
  Source: budgets-decisions 8.8 (Pavel: "If that's a UI-only thing, don't make the device remember it"); budgets-design §10.1; budgets-step1-pages-plan calls 1, 2.
- **GAUGE-13.3** (screen) On a date other than today, the groups, their order and the amounts are those in effect on that date, and the banner says so: "Order, groups and amounts as on <date>."
  Example: Personal was made on 1 Oct: on 15 Jul the page shows no Personal group, and the banner reads "Order, groups and amounts as on 15 Jul.".
  Source: budgets-decisions 8.11 (`pre-start-layout-jumps`: "The historical view should represent what the order was back then at a given date"); budgets-design §10.1; budgets-ux-fixes-plan Task D5, call 50 (accepted by Pavel, 18 Nov).
- **GAUGE-13.4** (screen) On such a date, a budget counting then shows in its group as it was, whether archived or hidden since or not; the others leave the groups and are counted in two collapsed lines at the bottom, "N budgets ended before <date>" and "N budgets start after <date>", each opening onto their faint rows. A line with none is not shown, and the Archived budgets section shows on today only.
  Example: on 15 Jul, with "Old gym" and "Old car" archived in June and Food, Eating out and Work money started on 1 Oct, the bottom reads "2 budgets ended before 15 Jul" and "3 budgets start after 15 Jul".
  Source: budgets-ux-fixes §4 (Pavel, 18 Nov: "looks good. Maybe even separate that 6 are further in the past, and 2 are from the future"); budgets-design §10.1; budgets-ux-fixes-plan calls 10, 51 (accepted by Pavel, 18 Nov).
- **GAUGE-13.5** (screen) A future period's estimates are drawn as derived (faint, "≈", the source on hover): the pile at its start, projected as if the periods before it end at their by-the-end amounts, and amounts in other currencies at the newest known rate.
  Example: Food's December shows its pile at the start faint, titled "Projected: the periods before it end at their by-the-end amounts".
  Source: budgets-design §7.1 ("What a future gauge can only estimate"); budgets-step1-pages-plan Task P3.
- **GAUGE-13.6** (calc) A budget with no period, or a journey not ended, shown on another date holds only what has landed by then: at a past date its Allotted leaves out the moves that came later, while its by the end still counts every row up to today.
  Example: "Renovation" (no period, 10,000.00 €) gets a 2,000.00 € move in on 1 Nov; shown on 15 Oct, its Allotted is 10,000.00 €, while its by the end still includes a 500.00 € purchase of 3 Nov.
  Source: budgets-design §8 (An open-ended period); budgets-step1-pages-plan calls 41, 46 (call 46 decided, Pavel 2026-12-13: "I suppose we'll keep it as built for now. If I will feel we'll need to change the behaviour, I'll file a new ticket then. :)" (MTKR-132)). See also PILE-05.3 for what such a budget holds.

- **GAUGE-13.7** (screen) A date before a budget's start has no period of that budget: its page reads "Starts <day>" there, with no numbers, and its arrows step to the nearest periods; what was spent before the start still feeds the limit suggestion (GAUGE-17.2).
  Example: Food starts on 1 Oct; opened on 15 Sep, its page reads "Starts 1 Oct" and Next goes to October.
  Source: budgets-step1-pages-plan Task P3 (test "a date before the budget's start says when it starts"; Review focus 2); budgets-ux-fixes §2 ("Period arrows": before its start a recurring budget keeps its arrows); ux-fixes-plan call 3 and its test "a recurring budget before its start names the first period on Next"; overrides budgets-design §7 ("periods before it show spending only, without a verdict"), which the pages plan, a build record that carries a test, replaced; it outranks the design (README, source order 3 over 4).
- **GAUGE-13.8** (screen) The date field shows the date as a short label until focused, in the user's format, while the picker keeps ISO while typing; only the Budgets page's date field does this.
  Example: the field shows "12 Nov"; focusing it shows 2026-11-12 for typing.
  Source: budgets-decisions 8.11 (`date-field-iso`; Pavel: "But I like the way it shows ISO in the selector, and '12 Nov' in the label."); ux-fixes-plan calls 23 and 24.

## GAUGE-14 See budgets on a month calendar
The user wants the whole month at once: every budget's periods as bars across the days, coloured by how they went or are going ("Seems about right", Pavel on the mock-up, 24 Nov).
Where: the Budgets page, Calendar view (phone and PC)

- **GAUGE-14.1** (screen) A List / Calendar / Dials switch sits in the Budgets page's header, labelled from 768 px and icons only below. The device keeps the view chosen, never the date; Sort by fullness and Reorder belong to List only, and the switch hides while reordering.
  Example: the user picks Calendar on the phone and reloads: Calendar again, on today; the laptop still shows List.
  Source: budgets-design §10.1 (Views), §10.6; calendar-dials-plan "What Pavel asked (24 Nov)", R1, P14, P28; TASKS "Budgets (next)" (Calendar and Dials views).
- **GAUGE-14.2** (screen) Calendar shows the month holding the date shown, week by week from Monday: each budget is a lane in its group (the group's name in a column on the left, the budget's in the next), and each of its periods a bar across its days.
  Example: for November 2026 the first week runs Mon 26 Oct – Sun 1 Nov; Food's lane has October's bar ending on 31 Oct and November's starting on 1 Nov.
  Source: budgets-design §10.1 (Views); calendar-dials-plan "What Pavel asked (24 Nov)", P16.
- **GAUGE-14.3** (screen) A bar's colour is its gauge's tone by the period's end: sky, amber from the first warning threshold, red over the limit or short of a target, green for a target reached; an ended period shows how full it ended.
  Example: Food's October, 672.00 € of 700.00 €, is amber with "96 %"; Eating out's, 230.00 € of 200.00 €, is red.
  Source: budgets-design §10.1 (Views); calendar-dials-plan R2, P4, P5, P7.
- **GAUGE-14.4** (calc) A running period is striped up to today with how full it is so far (spent so far ÷ Allotted, "N % so far"), and its days still to come are dashed, with "≈ N %" by its end only when something is booked for later; its colour already follows where it will end.
  Example: Food on 14 Nov, 427.00 € spent so far of 700.00 € and 63.00 € booked: striped to 14 Nov with "61 % so far", dashed after with "≈ 70 %". With nothing booked, the dashed part has no label.
  Source: budgets-design §10.1 (Views); calendar-dials-plan P3, P4, P8.
- **GAUGE-14.5** (screen) A bound shows as a bound ("≥ 61 %"), never a plain smaller percentage, and the period's title names the missing rate.
  Example: Food with an unconverted KZT row reads "≥ 61 % so far", and its title names "no KZT → EUR rate".
  Source: calendar-dials-plan Review Focus 3, P7.
- **GAUGE-14.6** (screen) Hovering a period names the budget, the period and the gauge's words ("<budget> · <period>: <gauge label>"), with "N % so far; " before them while it runs and "not started" before it starts. A period whose dates hang on a salary still to come is drawn faint, its title adding "(expected payday; moves when the salary arrives)". Clicking a period opens it on its budget's page.
  Example: hovering Food's November shows "Food · 1 Nov – 30 Nov: 61 % so far; …"; clicking it opens Food's page on November.
  Source: budgets-design §10.1 (Views); calendar-dials-plan P26, P27, Task 4 calls (a period on an expected payday looks derived).
- **GAUGE-14.7** (screen) The month bar (previous month, the month's name, next month, Today) moves the date shown as List's date controls do; Today is disabled while today shows.
  Example: on 14 Nov, "next month" shows December 2026 with the "Showing 14 Dec" banner; Today goes back to November.
  Source: budgets-design §10.1 (Views); calendar-dials-plan R3, P11, P12, P13.
- **GAUGE-14.8** (screen) Envelopes and other budgets whose shown period has no end get no lane: they show below the weeks as dials under "Budgets with no period". Every listed budget is a lane or a dial, exactly once.
  Example: the Vacation fund and the open-ended "Renovation" are dials below the calendar; Food has a lane and no dial.
  Source: calendar-dials-plan "What Pavel asked (24 Nov)" (Pavel: "For the calendar, please show the envelopes/piles below the calendar in form [of] dials"), R5, P10, P24, Review Focus 2, Task 3 calls (every budget whose shown period has no end); budgets-design §10.1.
- **GAUGE-14.9** (screen) [retired 2026-12-12: replaced by GAUGE-14.14; MTKR-182 gave a budget with a period in the month a lane] On a date other than today, a budget not counting on that date gets no lane, even when one of its periods lies in the month; it is counted in the collapsed lines below instead.
  Example: "Gym", a monthly budget whose start was typed as 20 Sep, shown on 15 Sep: its first period, 20–30 Sep, lies in September, but Gym gets no lane and is counted in "N budgets start after 15 Sep".
  Source: calendar-dials-plan Task 4 calls (Known limit), Review Focus 2; budgets-design §10.1; TASKS "Budgets (next)" (Calendar and Dials views: "Known limit").
- **GAUGE-14.10** (screen) A legend above the weeks reads "under 80 %", "80 % or more", "over or short", "target reached", "so far" and "still to come", where 80 is the device's first warning threshold.
  Example: with the thresholds "70, 100" the legend reads "under 70 %" and "70 % or more".
  Source: calendar-dials-plan P25, Task 4 calls (the legend above the weeks).
- **GAUGE-14.11** (screen) On a phone the calendar fits the width with no sideways scroll: group and budget names are cut with an ellipsis and shown whole on hover or a tap, the weekday header stays on top, and today is a bold number ("14 · today" from 768 px).
  Example: at 390 px, "Household" shows cut short in the group column and whole when tapped, and scrolling down keeps the weekday header in view.
  Source: calendar-dials-plan R6, P16, P17, P19, P20, Task 4 calls (the dense group cell).
- **GAUGE-14.12** (screen) An envelope's period inside a lane shows no percentage.
  Example: a budget that was an envelope for part of November has no label on that piece, and its title reads "An envelope holding …".
  Source: calendar-dials-plan Task 3 calls (fix round 1, the manager's ruling).
- **GAUGE-14.13** (screen) While amounts are hidden (APP), no amount shows in any text, title or spoken label of Calendar, of the dials below it, or of Dials.
  Example: with Hide amounts on, hovering Food's November names its dates and "61 % so far" but no euro amount, and the Vacation fund's dial shows no amount.
  Source: budgets-design §10.1 (Views: "no amount while amounts are hidden"); calendar-dials-plan R7, Review Focus 4.
- **GAUGE-14.14** (screen) [retired 2026-12-12: replaced by GAUGE-14.15; MTKR-268 found the wording missed two cases where the code follows the page's own rules: the group as on the date shown, and archived budgets] On a date other than today, a budget not counting on that date but with a period in the month shown gets a lane with those periods, in its group, and is not counted in the collapsed lines below; a budget with no period in the month gets no lane and is counted in those lines.
  Example: "Gym", a monthly budget whose start was typed as 20 Sep, shown on 15 Sep: its first period, 20-30 Sep, lies in September, so Gym has a lane with that bar and is not in "N budgets start after 15 Sep"; a budget starting in October gets no lane and is counted there.
  Source: MTKR-182; calendar-dials-plan Task 4 calls (Known limit), Review Focus 2; budgets-design §10.1.
- **GAUGE-14.15** (screen) On a date other than today, a budget that is not archived, does not count on that date, but has a period in the month shown gets a lane with those periods and is not counted in the collapsed lines below; a budget with no period in the month gets no lane and is counted in those lines; an archived budget gets no lane. A lane sits in the budget's group as on the date shown (as the page's "groups as on <date>" banner says): under "No group" when the budget was not in its group yet then.
  Example: "Gym", a monthly budget whose start was typed as 20 Sep and which joins Household on 25 Sep, shown on 15 Sep: its first period, 20-30 Sep, lies in September, so Gym has a lane under "No group" and is not in "N budgets start after 15 Sep"; shown on 26 Sep, the lane is under Household. A budget starting in October gets no lane and is counted there; Gym, once archived, gets no lane.
  Source: MTKR-268 (replaces GAUGE-14.14, from MTKR-182); budgets-design §10.1.

## GAUGE-15 See every budget as a dial
The user wants a compact board of dials, grouped as on the list, envelopes included.
Where: the Budgets page, Dials view (phone and PC)

- **GAUGE-15.1** (screen) Dials shows every listed budget as a dial with its name and a few words, grouped as List groups them with the group's name on the left edge, envelopes included; a click opens the budget's page, and a phone shows two columns.
  Example: Food, 430.00 € by the end of 700.00 €, has a tile reading "Food" with "270.00 € left"; the Vacation fund's reads "holds 120.00 €".
  Source: budgets-design §10.1 (Views); calendar-dials-plan R4, P22, P24.
- **GAUGE-15.2** (screen) A tile's words are the short verdict in its tone ("N left", "over by N", "N to reach", "reached", "holds N"); a budget with no period on the date shows an empty dial space and List's words ("Starts <day>", "Not counting on <day>").
  Example: Eating out, 230.00 € of 200.00 €, reads "over by 30.00 €"; a budget starting 1 Dec reads "Starts 1 Dec".
  Source: calendar-dials-plan P22, P23; budgets-ux-fixes-plan Task E1 (the words table, `side`).
- **GAUGE-15.3** (screen) Dials keeps List's date controls, and offers neither Sort by fullness nor Reorder.
  Example: in Dials, +1 week shows each dial's period holding 21 Nov, and no Sort by fullness button shows.
  Source: calendar-dials-plan P13, P14, Task 2 calls.
- **GAUGE-15.4** (screen) After "Add budget" in Dials, the new budget's tile is scrolled into view at once and ringed briefly; in Calendar nothing scrolls.
  Example: adding "Pets" in Dials jumps to its tile, ringed for about two seconds.
  Source: calendar-dials-plan Task 2 calls (preflight F11), Task 4 calls; budgets-ux-fixes-plan call 48.

## GAUGE-16 Check what a rule counts while writing it
The user writes or changes a rule and wants to see, before saving, how much it takes this period and how much other budgets would keep from it.
Where: the budget form, under the rule editor (phone and PC); the form and the editor themselves are BUDGET's

- **GAUGE-16.1** (calc) Under the rule editor, a live count gives how many transactions the rule as drafted counts in the period holding today, and their total, before groups, keep-outs and transactions counted in or left out by hand.
  Example: while editing Food on 14 Nov the form reads "34 transactions in this period, 612.00 €".
  Source: budgets-design §10.4 ("a live count ('34 transactions in this period, 612 €')"); budgets-step1-pages-plan call 17.
- **GAUGE-16.2** (calc) When groups would keep part of that total from the budget, the count adds "; N of it kept out by other rules", counting both what a group above keeps out and what an earlier budget of a "once" group takes; the draft sits at its own place in its group, or last in a group newly picked in the form. When no transaction is counted in or left out by hand, the total minus N is what the budget's gauge counts.
  Example: Food's draft, in Household below Personal, reads "33 transactions in this period, ≈ 1,024.47 €; 82.51 € of it kept out by other rules", and Food, with nothing counted in or left out by hand, counts 941.96 € by the end.
  Source: budgets-decisions 8.11 (`live-count-vs-page`: Pavel, "Or rather '82.51€ of it kept out by other rules'. I suspect there may be more budgets in that list."); budgets-ux-fixes §3; budgets-ux-fixes-plan Tasks E2, C8, call 42.
- **GAUGE-16.3** (calc) In the live count, another budget's rule is read as the gauges read it, by the version in effect on each day, and each part is placed in the groups by its accounted day, so the count agrees with the budget's page.
  Example: Eating out's rule takes Cafés from 10 Nov: in a draft "Food, but not the rule of Eating out", a 6.00 € café receipt of 5 Nov counts and one of 12 Nov does not, as on Food's page.
  Source: budgets-step1-pages-plan call 17 (ruled during the build); budgets-ux-fixes-plan call 78.
- **GAUGE-16.4** (calc) A new budget's live count covers its period holding today from the draft's start on, the same start as its first gauge.
  Example: a new monthly budget "Pets" drafted on 14 Nov counts from 1 Nov; with its start typed as 10 Nov, it counts from 10 Nov.
  Source: budgets-step1-pages-plan call 17 (answered 18 Nov); budgets-ux-fixes §3 (a new budget's start; "The live count in the form uses the same start as the gauge"); budgets-ux-fixes-plan call 41.

## GAUGE-17 Pick a limit from what I usually spend
The user setting a limit wants a number based on what the rule spent before ("set the new limit based off the median or average spending … during the previous 1-3-6-12 months", Pavel, 10 Nov; for now a placeholder, 14 Nov).
Where: the budget form, next to the limit field (phone and PC)

- **GAUGE-17.1** (calc) Next to the limit field, one suggestion: the median of what the rule as drafted counted in the last six complete, full-length periods of the budget's named period before the one holding today, rounded to 10 in the budget's currency.
  Example: the last six months counted 612, 655, 580, 700, 640 and 598 €: the median is 626.00 €, and the suggestion is 630.00 €.
  Source: budgets-design §7 (Suggestions); budgets-decisions 1.2, 7.1 (Suggestion maths: "[median of spending over the last 6 periods, rounded to 10]"), 8.8 (Pavel: "Phase 1, that'll be a placeholder for now"); budgets-step1-plan call 35, Task 9 (suggestions.spec).
- **GAUGE-17.2** (calc) The periods count from the first transaction on, the days before the budget's start included, so a new budget gets a suggestion too; groups and transactions counted in or left out by hand play no part.
  Example: a new budget "Coffee" drafted on 14 Nov, with café receipts since March, gets a suggestion from May to October.
  Source: budgets-design §7; budgets-step1-plan call 35.
- **GAUGE-17.3** (calc) Periods cut short and periods whose total lacks a rate are left out before the last six are taken, so an older complete period takes the place of one lacking a rate; with fewer than six left, the suggestion is the median of those there are; with none, or with no named period, there is no suggestion.
  Example: with only four complete months, 500, 520, 480 and 560 €, the median and the suggestion are 510.00 €; a budget with no period gets no suggestion. With seven complete months, April to October, and October's KZT purchase lacking a rate, April to September are used: 400, 500, 520, 480, 560 and 600 €, a median of 510.00 €, and the caption names 6 periods.
  Source: budgets-step1-plan call 35; budgets-ux-fixes-plan Task E3; stories-build-design §2.5 (2026-12-10); app (2026-12-10): `src/budgets/engine.ts:1697`.
- **GAUGE-17.4** (screen) The suggestion says where it comes from, in a caption under it or an "(i)" where there is no room: the median of the number of periods it used. Picking it makes it a typed value.
  Example: "Use 630.00 €" with "median of the last 6 periods" under it; with four months, the caption names 4 periods; once picked, the limit reads 630.00 € as typed, not faint.
  Source: budgets-ux-fixes §3 (`suggestion-unexplained`); budgets-ux-fixes-plan Tasks E3, C3; budgets-design §7 ("Picking a suggestion makes it a typed value").

## GAUGE-18 Change a tag without rewriting budgets' past
The user merges, moves or deletes tags on the Tags page, and wants budgets' past periods left alone unless he says otherwise ("I'd prefer that tag renames and merges wouldn't affect the historical budgets, somehow", Pavel, 14 Nov).
Where: the Tags page's tag and merge dialogs (TAGS), and every budget whose rule names the tag

- **GAUGE-18.1** (calc) Rules name tags by id, and a tag stands for its sub-tags as the tree is now, so a merge, a move under another parent, or deleting a tag that has sub-tags changes budgets' past periods; renaming, recolouring, archiving and other names change no number.
  Example: today is 14 Nov; moving Coffee from Food to Leisure takes a 5.00 € Coffee receipt of 10 Oct out of Food's October (55.00 € → 50.00 €) and into Leisure's (0.00 € → 5.00 €). Renaming Coffee to "Café" changes no number.
  Source: budgets-design §7.2; budgets-decisions 8.9 (Pavel, on renames: "Yeah, that's just a rename"); budgets-step1-plan Task 11 (tagHistory.spec). See also BUDGET-09.9 for keep history half-applied across devices.
- **GAUGE-18.7** (calc) With Keep history, every budget rule that named the old tag gets a new version, from the budget's period holding today (or its first period when it starts later), that names the copy, or the merge target, as well; a payday period's salary search naming it gets the same. An archived budget is not widened, and a budget with no period is widened from today.
  Example: the budget "Coffee" (rule: Coffee) still counts the archived Coffee's October receipts and, from November, the new Coffee's receipts too.
  Source: budgets-design §7.2; budgets-decisions 8.9 (Pavel: "yup"); budgets-step1-plan calls 33, 60, 63.
- **GAUGE-18.8** (data) Keep history writes the tag changes and every widened rule together, or nothing.
  Example: when the save fails, neither the copy nor any widened rule exists, and Coffee is still a live tag under Food.
  Source: budgets-step2-plan call 22.
- **GAUGE-18.12** (calc) Merging a category into another keeps the target's own income flag, so a merged income category's incomes can turn into refunds in spending budgets, past periods included. Decided: kept as built (Pavel, 2026-12-13, MTKR-126).
  Example: "Bonus" (an income category) is merged into "Other income" (no flag): a 300.00 € bonus into Joint now subtracts from "Joint card" as a refund, in October too.
  Source: budgets-step1-plan call 75 (found during the build; left for Pavel's call). See also TAGS-06.12.
- **GAUGE-18.13** (calc) [retired 2026-12-13: replaced by GAUGE-18.14; Pavel ruled that a deleted income parent's children stay income] Deleting a parent category lifts its children to its own parent, or to the top level, and a child that inherits the income flag then inherits it from there.
  Example: Salary, under Earnings (an income category that no transaction uses itself), sets no flag of its own; deleting Earnings puts Salary at the top level, where it is not an income category, so a 3,000.00 € salary into Joint becomes a refund in "Joint card".
  Source: budgets-step1-plan call 76 (found during the build; left for Pavel's call). See also TAGS-09.5.

- **GAUGE-18.14** (calc) Deleting a parent category on this device keeps an inheriting child's income value (TAGS-09.7), so its incomes stay earnings in spending budgets.
  Example: Salary, under Earnings (an income category), sets no flag of its own; deleting Earnings puts Salary at the top level with the flag on, so a 3,000.00 € salary into Joint is still earnings, not a refund in "Joint card".
  Source: MTKR-126 (Pavel, 2026-12-13). See also TAGS-09.7.

## GAUGE-19 Find out later which budget counted a transaction
Pavel wants a record of what counted where, and why, readable in the GitHub repository and never shown in the app ("please make an audit log that will show what counted and what not – it should be only visible to the github repo as a table, not on a UI", 14 Nov).
Where: no page; the synced table `budget_counts`, read in the GitHub repository's data files

- **GAUGE-19.1** (data) For every transaction that counted in at least one budget, or that a budget's rule matched without counting it, the app keeps one row under the transaction's id: the budgets it counted in, and the budgets that matched but did not count it, each with why (left out, kept out by a group above, or counted once by an earlier budget).
  Example: Max's lunch has a row: counted in Max's money; not counted by Food and by Lisbon 2026, both "kept out".
  Source: budgets-data-design §5 (Pavel: "I meant to track what transaction counted into which budget – and why"); budgets-decisions 8.8; budgets-step2-plan call 16.
- **GAUGE-19.2** (screen) The table is never shown in the app.
  Example: no page or dialog of the app shows Max's lunch's row; it is read in the GitHub repository.
  Source: budgets-decisions 8.8 (Pavel's words above); budgets-data-design §5 ("Never shown in the app"); CLAUDE.md "Cached (derived) columns" ("never read by the app").
- **GAUGE-19.3** (data) Each budget is named once per transaction: as counted when it counted any part, otherwise as not counted with the reason of the first part; both lists are sorted by budget id, so reordering the page alone rewrites no row.
  Example: swapping Food and Eating out in a shared group leaves every row as it was.
  Source: budgets-step2-plan call 16.
- **GAUGE-19.4** (data) A transaction's row is written in the same database transaction as the transaction itself. When the budgets are not loaded yet, or that write fails, the transaction is still saved and the next check writes its row.
  Example: right after the app starts, before the budgets load, the user saves a 4.50 € coffee: it is saved, and its row appears once the budgets have loaded.
  Source: budgets-data-design §5 ("written for a transaction in the same database transaction that writes it"); budgets-step2-plan call 18; CLAUDE.md "Cached (derived) columns".
- **GAUGE-19.5** (data) Whenever the counts change (a rule, the page order, a group switch, a transaction counted in or left out, a tag change), the rows that now differ are rewritten in the background; a limit or carry-over change rewrites none, and a row that does not change is not written.
  Example: raising Food's limit from 700.00 € to 800.00 € writes no row; leaving Max's lunch out of Max's money rewrites that one row.
  Source: budgets-data-design §5 ("A limit or carry-over change counts nothing differently, so it rewrites no row"); budgets-step2-plan calls 17, 53; CLAUDE.md "Cached (derived) columns".
- **GAUGE-19.6** (data) A deleted transaction's row is emptied, never deleted, and a transaction that leaves every budget keeps its row with empty lists.
  Example: after Max's lunch is deleted, its row stays with both lists empty.
  Source: budgets-data-design §5 ("nothing is ever deleted"); budgets-step2-plan call 19.
- **GAUGE-19.7** (sync) The rows sync, but every device works them out itself: two devices' differing rows are no conflict, the newer row wins the merge, and the next computation after the sync rewrites what the merge left stale.
  Example: the phone and the laptop write Max's lunch's row at different minutes with different lists: the sync reports no conflict, and after the phone's next load both hold the lists its budgets give.
  Source: budgets-data-design §5 ("Derived, like `applied_rates`"); budgets-step2-plan call 11, Task 9 ("counts written on two devices converge without a conflict"); CLAUDE.md "Sync tables" (`RECOMPUTED_TABLES`), "Cached (derived) columns".
- **GAUGE-19.8** (sync) Only the GitHub sync keeps the rows' history; Supabase and S3 keep only their latest state.
  Example: after three syncs to GitHub, the repository's history shows Max's lunch's row as it was at each; with S3, only its current row is stored.
  Source: budgets-data-design §5.
- **GAUGE-19.9** (calc) After a transaction is saved, deleted or restored, the budgets show, and the counts rows hold, exactly what reading every transaction again would give: the store reads only the transactions that write named, never all of them, unless it cannot tell which changed (a sync merge, an import).
  Example: with 15,000 transactions, saving Max's lunch reads that one row, and Food's gauge and Max's lunch's row are the same as after a full reload.
  Source: MTKR-188 (the three-years measurement: 460 ms from a save to the new result); budgets-step2-plan Task 10 final review.

## Decided, not built yet

- The transaction dialog shows the budgets a transaction touches and what is left in them; per device: with one budget, always; with several, those past the threshold, fullest first; or all; or none (phase 2). Source: budgets-decisions 4.2, 6.4; budgets-design §14; TASKS "Budgets (next)", Phase 2.
- The Transactions page takes a budget as a filter (a gauge opens the list filtered to it) and gets a strip of pinned budgets (phase 2). Source: budgets-decisions 4.2; budgets-design §14; TASKS "Budgets (next)", Phase 2.
- Notifications at the warning thresholds, on or off per device and per budget, a purchase synced from the other phone notifying too (phase 2). Source: budgets-decisions 4.2, 7.3; budgets-design §14; TASKS "Budgets (next)", Phase 2.
- Configurable suggestions: median or average, spending or limits, the last 1, 3, 6 or 12 periods, the rounding, leaving out periods with a journey. Source: budgets-decisions 7.1; budgets-design §7; TASKS "Budgets (next)" (step 1, the budget form bullet).
- A limit that follows history, recomputed at each period's start and drawn as derived, per budget (later, with analytics). Source: budgets-decisions 3.4 ("Both, per budget"), 8.7 point 6; budgets-design §7, §14; TASKS "Budgets (next)", "Later, with analytics".
- A pace that follows the median or average of the last 1–12 periods, optionally without periods that had a journey (later, with analytics). Source: budgets-decisions 6.4; budgets-design §11, §14; TASKS "Budgets (next)", "Later, with analytics".
- A read-only overlap map of two or three groups, with this period's money in each region (later, with analytics). Source: budgets-decisions 6.1; budgets-design §5, §14.
- Charts of a budget's history, the past periods as bars with the limit as a line (later, with analytics; History is a list until then). Source: budgets-decisions 5.1, 8.7 point 6 (Pavel: "Let's postpone any graphs and 'smart history' until we're doing analytics"); budgets-design §10.2, §14.

## Declined or undecided

- A group with a limit of its own (Household: 2,000 € a month): not picked; a group only shows a total (GAUGE-12). Source: budgets-decisions 4.1 (picked "Shows a total" over "Its own limit too").
- "Keep out" set per budget instead of per group: not picked. Source: budgets-decisions 3.1 (picked "Two switches per group").
- Venn bubbles as the editor of how groups overlap: not picked; the priority list decides, and a read-only overlap map comes later. Source: budgets-decisions 6.1 (picked "List edits, Venn shows"); budgets-design §5.
- More rule terms (purchase currency, cash or not, amount range, text in the note): "Tags only for now", kept as a TODO to decide. Source: budgets-decisions 4.3, 8.8; budgets-design §2, §14; TASKS "Budgets (next)", "TODO, to decide".
- A daily digest of notifications instead of instant ones: a TODO to decide. Source: budgets-decisions 7.3; budgets-design §14.
- Splitting a refund (Pavel, 2026-12-14, on MTKR-123: "Maybe we should also be able to split them? If that's hard to do, then not."): undecided which reading he meant: a split over categories (built, GAUGE-03.8), a spread over periods, or a late refund given back to its payment's period. Source: MTKR-305.
- Decided, Pavel 2026-12-13, built as the rule says: an open-ended spending budget at a past date leaving later moves out while counting rows up to today (GAUGE-13.6; MTKR-132: "I suppose we'll keep it as built for now. If I will feel we'll need to change the behaviour, I'll file a new ticket then. :)"). Source: budgets-step1-pages-plan call 46.
- A parent delete that arrives by sync does not write the inherited income flag onto the lifted children (GAUGE-18.14 covers a delete made on this device); the merge keeping the target's flag is decided as built (GAUGE-18.12). Source: MTKR-126.
- Decided, Pavel 2026-12-13, built as the rule says: Keep history half-applied across devices, with no repair (BUDGET-09.9; MTKR-113: "Hmm. Let's keep as-is, but will review in v1.1"). Source: budgets-step2-plan call 56.

## Gaps and conflicts

- GAUGE-03.9 [known defect] A transfer with no category under a rule naming a category, and its note: MTKR-291, not built yet (T2).
- GAUGE-10.2 [known defect] The note "no category, not counted": MTKR-291, not built yet (T2).

## Boundary notes

- Status: TASKS lists budgets under To Do "Budgets (next)" with each step "done on the `budgets` branch", and the Calendar and Dials views "on the `budgets-views` branch" without "done"; design §10.1 (Views) and TASKS's Budgets page bullet ("since 24 Nov also a Calendar and a Dials view") treat them as built, so they are written as built.
