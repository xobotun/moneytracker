# Budgets: design

**Status:** Draft for Pavel's review, 2026-11-10; a builder check ran, the three open questions are answered (§16). Pavel's second review (11 Nov) and his answers on the page (14 Nov) are folded in. Pavel handed phase 1 to implementation on 14 Nov, without the tables: those wait for the data discussion (§12, §17); the income flag is the exception, built in step 1 (§14). Step 1 is built on the `budgets` branch: [the step 1 plan](2026-11-14-budgets-step1-plan.md) (logic and store) and [the pages plan](2026-11-14-budgets-step1-pages-plan.md), each with the calls made while building it. The data discussion took place the same day: [the data design](2026-11-14-budgets-data-design.md) replaces §12's table list, and [the step 2 plan](2026-11-14-budgets-step2-plan.md) built it on the same branch (14–15 Nov), with the calls made while building it. Pavel's black-box UX review of the branch (18 Nov) is folded in: [the task file](2026-11-18-budgets-ux-fixes.md) and [its plan](2026-11-18-budgets-ux-fixes-plan.md), built on the same branch on 18 Nov, with the calls made while building it; Pavel's comments are in the Q&A record's 8.11. Points marked *(my call)* were decided by Claude while writing this and can be vetoed. The questions and answers it comes from are in [the Q&A record](2026-11-10-budgets-decisions.md). A page to read it with mock-ups: [2026-11-10-budgets-design.html](2026-11-10-budgets-design.html) (this file stays the source of truth).
**Builds on:** [category-vs-tag decisions](2026-10-26-category-vs-tag-decisions.md) (categories are the budget buckets: "if a transaction should be counted in exactly one bucket for budgeting, it is a category"; §2.2 reporting; §2.3 typed and derived values), [exchange-rates decisions](2026-10-25-exchange-rates-decisions.md) (reports convert each transaction at its own date's rate), [transaction dialog](2026-11-01-transaction-dialog-design.md), the Accounts page (groups and the reorder mode, TASKS "Accounts UI").
**Users:** Pavel and his wife, one shared household database synced between their devices.

---

## 1. Why

Pavel's wife wants budgeting before reports. A budget is a rule over categories and tags with a limit for a period. Its gauge says whether this period is within the limit or over it, where the period will end, and how it compares with earlier periods. The household has its own rhythm: a month that starts on payday (the 25th, or earlier when the 25th falls on a weekend), weekly and yearly budgets, trips with their own budget, and personal money that must not leak into the family's budgets.

Budgets also need the app's first real aggregation: "what went out in Food this period, in euros, at each day's rate". That is the first slice of reports, built so reports can use it later.

## 2. Goals, non-goals, anti-goals

**Goals**
- Define budgets as rules over tags of every kind, accounts and the kind of transaction, joined with and / or / not, reusing other budgets' rules.
- See every budget's gauge for the current period: spent so far, what is booked for later in the period, where it will end, today's pace, the limit, and the carry-over.
- See any past period the same way, and the history of a budget at a glance; suggest a new limit from past spending or limits.
- Periods of every common shape, defined once and shared by budgets, including a payday month that follows the actual salary.
- Groups with priorities, so a transaction can count in Food and in the Lisbon trip at once, while Max's personal money counts nowhere else.
- Everything configurable where more than one sensible meaning exists, with a default so a new budget needs only a name, a rule and a limit.
- Offline, phone and PC, light and dark, touch and keyboard, synced like every other domain table.

**Non-goals (phase 1)**
- The transaction dialog's budget list, the Transactions page's budget filter and strip, notifications (phase 2, §14).
- Limits that follow history automatically, a pace that follows the usual spending curve, skipping journey months in the pace, the overlap map, and charts of a budget's history: these wait for analytics (Pavel, 11 Nov: "Let's postpone any graphs and 'smart history' until we're doing analytics").
- More rule terms (purchase currency, cash, amount range, note text) and a daily digest (TODO, to be decided).
- Zero-based budgeting, where every euro of income is assigned to a budget *(my call: not asked for)*.
- Recurring transactions: "booked for later" counts only the later-dated transactions already entered.

**Anti-goals: it fails, even if it works, when**
- a gauge counts something the user cannot trace: every gauge must list its transactions, the amount each one counts with, and why (rule, forced in, kept out by another group);
- changing a limit, a rule or a group today changes the verdict of a past period without the user typing "rewrite history" (§7);
- a missing exchange rate silently makes a total smaller: the gauge shows a bound and names the currency, as the day headers do;
- Max's money shows up in a budget its group keeps it out of;
- the form makes a simple budget ("Food, 700 € a month") take more than a name, a category and an amount.

## 3. Concepts

| Word | Meaning |
|---|---|
| **Budget** | A rule, what it counts, a currency, a limit that can change over time, a period, carry-over settings, counting options, a look. |
| **Rule** | Which transactions count, and for a split, which of its parts. |
| **Period** | A named, shared way of cutting time ("Payday month", "Calendar week"). Budgets pick one. |
| **Group** | An ordered block of budgets with two switches: how its budgets share, and whether what it counts is kept out of groups below. |
| **Pile** | What a budget carries from one period to the next (leftover or overspend), like an envelope. |
| **Move** | Money moved from one budget's pile to another's: by hand, or by a carry-over rule (§9). |

## 4. Rules

### 4.1 Terms

A rule is a tree of conditions joined with **all of** (and), **any of** (or) and **not**:
- a **tag** of any kind, standing for itself and its sub-tags, deleted ones included (§7.2; the Transactions list's filter takes only live ones): category, merchant, location, journey, plain tag;
- an **account** (a transaction with a leg on it);
- **another budget's rule** ("Food, but not the rule of Eating out"). It is the other rule as written (the version in effect on the same date, §7), not what is left of that budget after keep-outs, so it never depends on the page order. A rule that reaches itself through such references is refused when saved.

A new budget's rule starts as **Any transaction**, a condition that matches everything; the first condition picked replaces it (Pavel, 11 Nov). An empty rule matches nothing *(my call)*. "Any transaction" with an account and no period mirrors a real account: a "transfers into accounts" budget into "Vacation account", any transaction, no period, shows what that account has received from the others. (That is a different thing from an envelope, a budget that counts no transactions at all, §4.2.)

### 4.2 What a budget counts

Each budget says what it counts, in the rule's part of the form:
- **Spending** (default): expenses, money from an account to the world. Income the rule matches is a **refund** and subtracts (money back from REWE), unless it is in an **income category** (below): then it is earnings, and a spending budget leaves it out (the salary on the joint account). Per budget, refunds can also be ignored altogether.
- **Income**: earnings, money from the world to an account in an income category. Spending in an income category subtracts (a salary paid back). Refunds in other categories are not income *(my call)*.
- **Transfers into accounts**, a savings goal on real accounts ("move at least 500 € to savings each month", picked in round 2) *(my call)*: the budget names the real accounts in a field of its own ("Into accounts", required); the rule, if any, only narrows further (category Savings, a tag). It counts transfers from any other account into these accounts, minus transfers from them to any other account. A transfer between two of them counts nothing. Money spent straight from them subtracts. Interest that the bank pays into such an account is income, not a transfer, so it does not count unless a switch on the budget says so. A refund into them gives back what the spending took: it adds, in the period it arrives, switch or not (Pavel, 14 Dec 2026, MTKR-123, option B). An income in a category marked income is income, whatever it is (interest, a salary, money found), and counts only with that switch; an income in any other category is a refund, the refund switch below winning over the category (Pavel, 14 Dec 2026, MTKR-123: "app-wise it's all income").
- **Nothing: an envelope** (Pavel, 14 Nov: "I suppose a 'savings budget' is a 'budget with no rules, but with incoming transfers from other budgets'"): the budget counts no transactions at all. What it holds comes only from moves and carry-over sent by other budgets (§8, §9), and money leaves it by a move to the budget that spends it. A "Vacation fund" fed by Food's leftovers, later moved to "Lisbon 2026", is one. It usually has no period. Confirmed by Pavel, 14 Nov: "Looks good".

Transfers between own accounts never count as spending or income, the same rule reports will follow (TASKS "Aggregation & reporting").

**Income categories** (Pavel, 11 Nov: "income and refund are different things"; a salary must not roll back a budget, a REWE refund must). A category can be marked **income category** on the Tags page, a flag like an account's cash flag: income in it is earnings, never a refund. Its sub-categories inherit it unless they set their own. No rule then needs "not Salary". So that it is not one more thing to remember *(my calls)*:
- a category created in the transaction dialog while entering an income starts as an income category, the flag stored on it (it is created at the top level, where there is nothing to inherit; the step 1 plan, 14 Nov, changed this from "shown as a derived value");
- the starter categories, when they come (TASKS, Later), ship with it set on Salary and the like;
- a budget's transaction list labels income rows "refund" or "earnings, not counted", with a link to the category, so a wrong flag shows where it matters.

The flag is for budgets; category reports keep netting expenses and income (category decisions §2.2) *(my call)*. Pavel, 14 Nov: "please make it an 'income' flag for now". Later, in phase 2 with the editing of the transactions view, an income transaction also gets a **refund** switch (shown on incomes into an account), to mark one income as a refund, or not, whatever its category.

**The limit means "at most" for spending and "at least" for income and for transfers into accounts.** A switch can turn either way *(my call: "everything configurable")*.

An **"at least" budget** *(my calls)*:
- Its gauge shows the progress toward the target. During a period it shows no warning colour, since income often arrives in one payment. The pace tick is shown, without colour.
- When a period ends short of the target, that period is red in the history; a reached target is green.
- For carry-over (§8), its "leftover" is doing better than the target (more earned or saved) and its "overspend" is falling short. Carrying the better part makes the next period easier (a lower target), carrying the shortfall makes it harder. The same holds for "at most" budgets: a leftover leaves more to spend, an overspend less.
- Sort by fullness lists the "at least" budgets after the "at most" ones, the least reached first.

### 4.3 Splits

A transaction split over categories counts part by part. The rule is checked once per part: category conditions look at the part's category, every other condition looks at the whole transaction. The budget counts the parts for which the rule holds, each with its own amount. A rule without category conditions therefore counts every part, which is the whole amount.

Example: Amazon, 140 € split into Clothing 60 € and Office 80 €, tagged #mia. "Clothing" counts 60 €; "#mia" counts 140 €; "#mia and not Office" counts 60 €.

### 4.4 Currency and amounts

Each budget has a currency: the base currency by default, any currency when chosen (a Tbilisi trip in GEL). Its limit, pile and gauge are in it.

Which side of a transaction counts is configurable:
- **auto** (default): the side already in the budget's currency, exactly; otherwise the amount that left (or reached) the account, converted;
- **always the account side**, converted when needed;
- **always the price side**, converted when needed.

Conversion uses the applied rate of the day the transaction **happened**, never its date override, even when the override decides the period (§4.5). This is the exchange-rates decisions' rule 6 ("the money changed hands on the real date; the override only files it into a reporting period"), and `dayTotals` already does it. A converted total is an approximation shown with "≈"; when a rate is missing, the total is a bound ("≥ 430 €, no rate for KZT yet"), as the day headers do (`dayTotals`).

### 4.5 Dates

A transaction belongs to the period that holds its **counting date**: by default the date it is accounted for (its date override) when it has one, otherwise the day it happened. A budget can switch to "always the day it happened".

The date is the civil date in the transaction's own zone, the date part of `transaction_at_local` / `date_override_local`. It is never taken from a `_utc` instant.

When a budget changes this option between a transaction's two days (a version starting between them), the settings in effect on the accounted day decide, and the transaction counts on the accounted day. It drops out only when the day the settings send it to has no settings (before the budget's start, or archived) (final review, 14 Nov).

### 4.6 Later-dated transactions

A transaction dated later than today but inside the period is **booked for later**. It shows as its own segment of the bar and in "by the end of the period". A budget can switch this off: then the gauge shows only up to today.

### 4.7 Forcing a transaction in or out

On a budget's page, any transaction can be **left out** of that budget, and any transaction can be **counted in** it. Forcing wins over the rule and over keep-outs from groups above *(my call: the user put it there on purpose)*. A forced-in transaction counts whole (every part) *(my call)*. A forced transaction that is deleted simply stops counting.

## 5. Groups and priority

The Budgets page is the priority list: groups from top to bottom, budgets inside each group from top to bottom. It is arranged in a reorder mode, as on the Accounts page. Budgets in no group sit below the groups and behave like one last group with both switches at their defaults *(my call)*.

Each group has two switches:
- **Inside:** *shared* (default): a transaction counts in every budget of the group whose rule it matches. *Once*: it counts only in the first one, in page order.
- **Toward the groups below:** *shared* (default): groups below count it too. *Keep out of every group below*, or *keep out of chosen groups below*: what this group counts is not counted by those groups.

Groups are evaluated from the top. A part reaches a group unless a group above that counted it keeps it out of this one. A group can only keep things out of groups **below** it, so the order on the page always says who wins.

**What a group counts, for "once" and "keep out"**, is decided per transaction by its budgets' rules, at every date, whatever their periods and start dates, using the rules, switches and order in effect on the transaction's counting date (§7). A transaction left out of a budget (§4.7) is not counted by it, so it reaches the groups below; one forced in is counted. Creating Max's money today keeps Max's lunches out of Food from this period on; with "all history" (and "rewrite history" typed) it takes them out of Food's past too. An archived budget leaves the priority list at the start of the current period, today, or at the next period; never for the past (§10.5).

Example (from the Q&A):

| Group | Inside | Below | Budgets |
|---|---|---|---|
| Personal | once | keep out of every group below | Max's money (#max, or the account "Max's card") |
| Household | shared | shared | Food (Food), Eating out (Food › Restaurants) |
| Trips | shared | shared | Lisbon 2026 (journey Lisbon) |

Max's lunch in Lisbon counts only in Max's money. A family dinner in Lisbon counts in Food, Eating out and Lisbon 2026.

**Built to be replaced** (Pavel, 11 Nov: groups with priorities may not be the final shape). The groups are one **counting policy**: a module that takes the parts of the transactions in a date range and the budgets' rules in effect, and answers which budgets count each part, and why. Nothing else reads groups. Periods, limits, piles, moves, versions, the cache and the pages take only the policy's answer. Under the data design (2026-11-14-budgets-data-design.md §3), a group's place and switches live in the group's own history, and a budget's history holds only which group it is in and its place there. Another policy would bring its own fields in those histories; periods, piles, moves and the counted totals would not change.

A **group total** adds only like with like: it is shown when two or more of the group's active budgets that count something (envelopes take no part) use the same named period with the same end, one currency, the same flow and the same kind of limit (spending "at most" with spending "at most"). It is what they counted, each part once *(my call)*. It is set against the sum of what they have allotted (their limits plus piles and moves, as their rows show) only in a group that counts once inside. In a shared group, nested budgets (Food and Eating out) would add an amount twice, so the total shows without one. Otherwise the group shows no total. (Changed while building step 1, 14 Nov: the design had "all its budgets use the same period", set against "the sum of their limits"; see the pages plan's calls.)

The Venn idea from the Q&A ("bubbles that overlap") is not the editor: a picture can show who overlaps whom, but not who wins. It returns with analytics as a read-only **overlap map** (pick two or three groups, see this period's money in each region, tap a region for its transactions). Until then, a budget's page lists in words where else its money counts and what was kept out of it (§10.2).

## 6. Periods

### 6.1 Named and shared

A period is defined once, named, and picked by any number of budgets ("Payday month", "Calendar month", "Calendar week", "My wife's payday month"). Changing a period changes every budget that uses it, and its dialog says how many do. The change counts from the period the §7 pop-up names; every earlier day keeps the old definition, the days before the period was made included (final review, 14 Nov). The app starts with "Calendar month" *(my call)*.

### 6.2 Recurring periods

- **Every N days**, from a start date.
- **Every N weeks**, in one of three ways (all three asked for):
  - calendar weeks starting on a chosen weekday (Monday by default), optionally cut at the end of each month;
  - weeks that restart on the 1st of each month: 1–7, 8–14, 15–21, 22–28, and a short 29–end;
  - a chain of 7×N-day periods from a start date.
- **Every N months**, starting on a chosen day of the month (a day past a month's end means its last day), and the start comes from:
  - **a fixed day**, moved when it falls on a weekend: to the previous working day (default), the next one, or not at all; which days are the weekend is configurable (Saturday and Sunday by default). Public holidays are not known to the app.
  - **a transaction**: a rule (the same editor as budgets' rules) finds the salary. The period starts on the date of the first matching transaction near the expected day. A late salary makes the current period run on until it arrives. *(My call:)* the search looks from 7 days before to 7 days after the expected day (configurable); if nothing arrives by the end of that window, the new period starts on the expected day. Past periods follow the salaries in the history.
- **Every N years**, from a chosen day and month (1 January by default).

### 6.3 One-off periods

- **A date range.**
- **A journey's dates**: its typed start and end, or the dates the Tags page derives when they are empty. Picking a journey as the period does not add it to the rule; the form offers to *(my call)*.
- **No period**: all time, for a project ("#renovation: 10 000 € in total") *(my idea in the playback, not objected to)*.

### 6.4 Starting a new period by hand

A budget's page has **Start a new period now / on a date…** on a date one of the budget's periods holds (not on a date it does not count), never for a one-off period (§6.3: a date range or a journey has its own dates, changed in the period). It records a manual start that overrides the period's own rule from that date on. It asks each time (decided in the review, 2026-11-10): start the whole named period anew ("Payday month: 8 budgets"), or only this budget, which then has its own start while the others keep the period's rule.

It restarts the period the budget is on today, whatever period the page shows. **On a date** takes any day from the start of the period holding today on (the named period's own range, or the budget's own for "only this budget"); an earlier day would re-cut periods that have closed, so it is taken only after typing "rewrite history". A start needs a period of the budget holding its day: on a day none holds (a journey outside its dates, a day before the budget's start) there is nothing to start anew, so the dialog says "No period of this budget holds Nov 18." as soon as the day is chosen and Start stays refused, and the store refuses it too (UX fixes Z1, the manager's ruling, 18 Nov). A new start offers Undo (final review, 14 Nov).

**How long the new period runs** (UX fixes, 18 Nov: the task file's §6, the design owner's call). By default it ends where the period it cuts would have ended, and both pieces are cut short and prorated like any period the calendar cuts short (§6.5): a calendar month restarted on Nov 18 gives Nov 1–17 with 17/30 of the limit and Nov 18–30 with 13/30, then December as usual. The other choice, **one full period**, runs a whole period from the start, not cut short: Nov 18 – Dec 17 (a month runs to the day before the same day a month later, or to the last day of a month that has no such day, so Oct 31 runs to Nov 30 and leaves no one-day period; from a period's own start, one full period is that period, so a payday the weekend moved to Friday Oct 23 runs to Nov 24, and a period on the 31st restarted on Oct 31 runs to Nov 29 and on Nov 30 to Dec 30; a week runs 7 days, so a weekly period never becomes a fortnight); the piece from the day after it to the next regular start (Dec 18–31) is cut short and prorated. In both, the period after goes back to the period's own rule: an every-N-days or week chain counts from its own anchor again, never from the manual start. A period takes the settings in effect on its first day, with no per-day limits inside it, so with one full period a "this period only" limit for November (250.00€) covers all of Nov 18 – Dec 17, and a change scheduled for Dec 1 applies from the period after; the dialog shows the resulting dates and limits before Start (design owner, 18 Nov; accepted by Pavel, 18 Nov). A date range or a journey is not restarted: it has its own dates, which are changed in the period, so the page does not offer Start there and the store refuses a start in it, "A one-off period has its own dates: change them in the period instead." (UX fixes final review, the manager's ruling, 18 Nov: a start splitting a one-off broke its page's one-period view); a start already stored in one still splits it into two pieces, each prorated against the whole range. A start made before this choice existed runs to the period's end. **Where what was saved for a period's start lands** once periods are started by hand is one rule (UX fixes plan call 61; the manager's rulings, 18 Nov), for a settings change, a period definition, a page order, an archive, an unarchive and a switch alike: a period start of its own (a regular start, the payday expected while the salary is awaited, whenever the salary then comes, or a salary's own day) that a range started by hand holds lands on the first start after it, never on the restart before it, so a restart never swallows a change scheduled after it; a day that only an earlier restart made a start, and that is no longer a start, lands on the first start after the restart that made it, the start that follows the stretch it closed (with one full period from Nov 18, a "this period only" limit or a change saved "from the next period" on it goes with a second restart on Dec 3 to Dec 3, and with one on Nov 25 to Nov 25, whichever choice that restart makes); any other day, a start of its own that no range started by hand holds included, goes by the rule without restarts (§7, §7.1, step 1 plan call 47) with the restarts' starts counted: a settings change, and what follows a period's start on a regular expected start, to the nearest start, the rest staying on its day (inside a full period Nov 18 – Dec 17, a change dated Dec 2 lands on Nov 18 and one dated Dec 10 on Dec 18). So a salary that comes early takes what was saved for its payday while its day is still a start, whatever restart comes after it (PERIOD-13.5, option A; Pavel, 10 Dec 2026: "new limits must apply on the 5-day period from 20th to 25th, and from 25th onwards too"): with a payday on the 25th and the salary on Nov 20, what was saved for Nov 25 applies from Nov 20 after a restart on Nov 22, on Nov 25 or on Nov 26 and later, so Nov 20–25 keeps it; one full period from Nov 10 that holds a salary on Nov 23 leaves that day no start and sends it to Dec 10. A choice made from a period that a restart began, while that restart still exists and the salary is dated before it, lands from the first start after the restart's period, as it did before; the app records the restart's date with the choice (`from_restart`, `place_from_restart`, budgets data design §2), and so does something else of the same kind saved for a day between the salary's day and the payday (Pavel, 11 Dec 2026, option C, on the late-salary choice; PERIOD-13.5, part 2 of the stories build, Task A2). An edit made after a restart keeps such a change on the day it was saved for, so a second restart or an Undo places it anew (E5 review, 18 Nov); a change saved for a payday that an early salary replaced is the exception, a departure from that ruling: an edit writes it back on the salary's day, where it lands with restarts or none.

### 6.5 Periods cut short

A period is **cut short** when the calendar cuts it: the short last week of "weeks restart on the 1st", a calendar week cut at a month's end, and a budget's first period when it starts inside one; so are the pieces a period started by hand cuts (§6.4). A budget has no end date: it is archived instead *(my call)*. A payday month that is 28 or 33 days long is not cut short; it is just that month. Per budget, a cut-short period's limit is prorated by days (default on) or kept whole.

## 7. Limits

- **Changes keep the history** (Pavel, review 2026-11-10: "Changing a budget rule that was active for five years will retroactively bastardize the history"). Everything that changes what counts or what is available is kept per period: the limit, the rule and what it counts, the counting options, the currency, carry-over, the period a budget uses, a group's switches, which group a budget is in and the page order, and a period's definition. Saving such a change opens a pop-up; its choices count from the period on screen, which can be a future one (§7.1):
  - **from this period on** (default): the current period and later ones use the new setting, past periods keep theirs;
  - **from the next period on**: the current period finishes under the old setting;
  - **this period only**: the next period goes back to the old setting;
  - **all history**: every period, past ones included, uses the new setting. A second pop-up asks the user to type "rewrite history" first.
- In plain words: **a budget remembers its old settings.** Change Food's limit from 700 € to 800 € today, or its rule, and October still shows October's limit and rule; the change shows from the period the pop-up says. This is about settings, not about storing periods (§7.1). Names, colours and icons are the exception: they are not remembered per period, so a rename shows everywhere, past periods included *(my call)*.
- The budget's page shows the history of its settings (limit changes, rule changes) next to the periods they started.
- **When a new budget starts** (Pavel, 14 Nov: on the day it is created; read again on 18 Nov, see the note below): by default at the start of the picked period's range that holds today, for every kind of period (Calendar month, made on save or existing: the 1st; an existing every-14-days period: the start of its current range). A budget that picks an existing named period joins it as it runs: the period is not restarted (Pavel, 14 Nov: "If a budget joins an existing period, do not relaunch it"), and the budget's first period is that whole period, not cut short, so its gauge shows the limit typed. It is today only with no period, when no range of the picked period holds today (a journey not under way), or when the period is made in the form (a period not tied to the calendar, every N days or a chain of 7-day weeks, takes its own anchor or range start as today, which makes the budget's start today too). The start is a derived value that follows the period picked until typed over, with a reset "Use the period's start". *(18 Nov, the design owner's reading of Pavel's "period variants that explicitly require a starting date should by default start today": that sentence is about the period's own start, not the budget's; accepted by Pavel, 18 Nov, Q&A record 8.11.)* Its start date can be set earlier; periods before it show spending only, without a verdict, and that spending still feeds the suggestions. A new budget joins its group from the period holding today; when its start is set earlier than that, saving first asks the pop-up for its place in the group (from this period on by default; all history only after typing "rewrite history"), and the budget is made only once a choice is picked (final review, 14 Nov). An existing budget's start moved earlier counts its own money back from the new start, but its place in the group goes back no further than the start of its period holding today, and stays on a start in a period now closed; placing it there earlier asks the same pop-up (step 2 final review, 15 Nov; step 2 plan call 51).
- **A budget with no period** has only one period, so for it the pop-up offers **from today on** instead of "from this period on": a change of what it counts (the rule, what it counts, the accounts, the counting options, its place in a group) applies from the day it is made, and its one limit (with the limit's kind, currency, prorating, pace and carry-over) is always the latest; all history still rewrites everything (final review, 14 Nov; a call for Pavel). Its page and form show the settings in effect on the date shown, and each transaction counts by the settings of its own counting day (step 2 plan call 30; in step 1 they still showed the rule, flow and options it started with, fixed in step 2's wave 0).
- **Suggestions** sit next to the limit field. Phase 1 has them as a placeholder (Pavel, 14 Nov: "Phase 1, that'll be a placeholder for now"): one suggestion, the median of the spending over the last 6 complete periods, rounded to 10 in the budget's currency *(my reading of "placeholder")*. As built in step 1 (final review, 14 Nov): the periods are those of the budget's named period, complete and full length, before the one holding today, from the first transaction on, the days before the budget's start included, so a new budget gets a suggestion too; each counted with the rule as drafted in the form, before groups and forced transactions; periods cut short and periods whose total lacks a rate are left out; no named period, no suggestion. Later they become configurable: median or average, spending or limits, the last 1, 3, 6 or 12 periods (or any number), the rounding, and leaving out periods that had a journey. Picking a suggestion makes it a typed value.
- **A limit that follows history** (later, with analytics; per budget): instead of a fixed amount, the limit is recomputed at the start of each period by the suggestion maths. It is shown as a derived value (fainter, its source on hover).
- A budget is never deleted, only archived (and then possibly hidden): it leaves the page and keeps its history. Archiving takes it out of the priority list at the start of the current period, today, or at the next period; never for the past (§10.5).

### 7.1 What is stored, and future periods

Pavel asked in the review (2026-11-10) how future budgets are kept, whether next month's and next year's can be seen and edited ("I think we should"), and suggested storing a future one only once a transaction lands in it.

- **No period is stored as the truth, past or future.** A period's gauge is computed from the budget's settings in effect then (§7), the transactions whose counting date falls in it, the moves and the forced transactions. Results are cached for speed (§13), but the cache is never the truth: it is rebuilt whenever something under it changes.
- **Why not store past periods** (Pavel, 11 Nov: "are we sure it is wise?"). A stored period would be a second truth that goes stale: a purchase from last month entered today, a better rate for an old day, a row synced from the other phone, a tag merge (§7.2). Computing keeps every view in step. Past verdicts stay put because settings are kept per period. The cache gives the speed, and tests check that the cache always equals a fresh computation, over random edits.
- **What is stored are the user's decisions, each from a date:** setting versions and limits (from a period start), manual period starts, moves, forced in / left out. A future period gets rows only when the user decides something for it; a transaction dated in it needs none. This is Pavel's "only when needed", applied to decisions rather than to periods.
- **Any period can be shown**, past or future: the Budgets page has a date to show (§10.1), and a budget's page steps through its periods both ways.
- **Editing a future period:** the §7 pop-up counts from the period on screen. Raising Gifts for next year's birthday: step to November 2027, change the limit, pick "this period only". That writes two limit rows: the new one from that period, the old one again from the next.
- **What a future gauge can only estimate** is shown as derived (fainter, "≈", its source on hover) *(my call)*:
  - the pile at its start, projected as if the periods in between end at their "by the end" amounts;
  - the boundaries of a salary-linked period, at the expected days until the salary arrives;
  - amounts in other currencies, at the newest known rate, since no rate exists for a day after today (`useDayRates` never resolves one);
  - what an open-ended period holds at a date after today: what has landed by then (§8);
  - later, with analytics: a limit that follows history.
- **A choice that names the next period while its start is an estimate follows the salary** (final review, 14 Nov). "From the next period on", "this period only", "count this period and stop at the next", unarchiving "from the next period", and a page order or a period definition from the next period are saved on the expected payday; once the salary comes, early or late, they apply from the period's actual start (where periods are started by hand, §6.4 says where). Anything dated on another day stays on its day: only a version saved from a choice that names a period's start follows the salary, and its history entry says so (`follows: true`); "keep the current period but stop counting", unarchiving "from today" and "from today on" keep their day even on an expected payday (step 2 plan calls 31–32; in step 1 the first two followed the salary there too, fixed in step 2's wave 0).

### 7.2 Tag changes and history

Pavel asked (11 Nov) how merging tags affects budget history. Rules name tags by id and take each with its sub-tags as the tag tree is **now**; the tree is not kept per period. So some edits on the Tags page change budgets' past:
- **Merging** Supermarket into Groceries rewrites every reference to Supermarket, rules included (`tagReferences.ts`). A budget on Groceries now also counts Supermarket's old transactions, in past periods too, and one on Supermarket now counts Groceries'. A merge says "these were always the same thing".
- **Moving** a tag under another parent: Coffee moved from Food to Leisure leaves Food's past and joins Leisure's.
- **Deleting** a tag that has sub-tags: they move up to its parent, out of its subtree. Deleting itself keeps the references (`TagsRepository.softDelete`), so a rule that names a deleted tag still matches the transactions that carry it; the editor shows it struck through. A deleted tag also keeps its parent, so a rule on the parent still counts its transactions: deleting a tag without sub-tags changes no budget's past (coordinator ruling, 14 Nov). A category in use cannot be deleted at all. *(Note, 2026-12-15, MTKR-291: only a category that an expense or an income uses; one that only transfers use is deleted and they keep it, hidden, so a rule naming it still counts them, [2026-12-15-category-optional-design.md](2026-12-15-category-optional-design.md) §7.)*
- Renaming, recolouring, archiving and other names change nothing.
- (2026-12-10, stories build §2.5, "I11 revised" and the F6 review: a category's income flag also changes the past; it asks "rewrite history" typed, without Keep history; a save that also moves the category keeps the move's Keep history only when the flag changes no closed period where the tag is.)

Before such an edit, the Tags page works out which budgets' past periods change and by how much ("Food: October 612 → 655 €, and 4 earlier periods") and offers two ways (Pavel, 14 Nov: "I'd prefer that tag renames and merges wouldn't affect the historical budgets"; "add an option to enter 'rewrite history', or to archive the old one, and create a copy of the tag"; phase 1):
- **Rewrite history:** the edit as asked, after typing "rewrite history".
- **Keep history:** the old tag is archived and a copy takes its place for what comes next. Moving Coffee from Food to Leisure: the archived Coffee stays under Food with its old transactions, and a new Coffee under Leisure gets the new ones. Merging Supermarket into Groceries: Supermarket is archived instead of merged, and new purchases go to Groceries. Deleting a parent with sub-tags: the parent is archived instead (archiving keeps the tree). The archived tag carries a note saying what happened ("Replaced by Coffee under Leisure on 14 Nov 2026"), appended to its description after any text already there. Budget rules that named the old tag get a new version, from the current period on, that names the copy (or the merge target) too, so they keep counting what comes next *(my call)*; a named period whose salary search names it gets the same, so salaries tagged with the copy still start payday months (coordinator ruling, 14 Nov).

When no budget's past would change, the edit goes ahead as today, without asking. Renaming never changes a budget's numbers (rules name tags by id), so a rename asks nothing *(my call: Pavel suggested the two ways for renames too; they only matter for merges, moves and deleted parents)*. A merge that arrives by sync was confirmed on the other device; this one recomputes without asking.

## 8. Carry-over

Each budget chooses, for its **leftover** and its **overspend**, the same way for both by default, or separately:
- **drop it** (default): each period starts fresh;
- **keep it in its own pile**: a leftover adds to the next period, an overspend takes from it;
- **send it to another budget's pile** (Food's leftover feeds the Travel budget).

And, for its own pile:
- a **cap**: an amount, or N times the limit (no cap by default). The leftover and the overspend each have their own cap and their own destination for what goes past it: dropped (default) or sent to another budget ("Max's overspend past the cap goes into the family budget");
- an **expiry**: never (default), after N periods (the oldest part first), or at the end of each year.

A pile starts at 0: a starting amount was offered as a setting and not picked. Money a budget already has (Max's 120 € saved) comes in as a move from outside (§9).

What a period has allotted (its "Allotted", §11) = its limit (prorated if cut short) + the pile at its start + moves in − moves out.

An **open-ended period** (a budget with no period, a journey not ended) holds only what has landed by the date shown: a move by its day on that side, a carry by its landing day. Shown at a date after today, that amount is a projection (§7.1) (ruled while building step 1, 14 Nov: before, an envelope showed money that would only arrive later).

Piles are **computed from the history, never stored** *(my call)*: they follow the periods' totals, so a corrected transaction from last month corrects this month's pile. Something sent to another budget lands in that budget's pile on the day after the sending period ends, whatever the receiver's period. Budgets feeding each other in a circle are fine, since every amount moves forward in time.

## 9. Moves between budgets and periods

Budgets are envelopes, not accounts (decided 2026-11-10, "Envelopes + moves"; budgets as virtual accounts would mix envelopes into the account balances and totals). A **move** shifts money between piles:
- from one budget's period to another budget's period, or between two periods of the same budget, or from or to **Outside** (a top-up, or taking money out of an envelope);
- a period is named by a date inside it, so a move survives a change of the period's definition: it then belongs to whichever period holds that date. The app picks the day *(calls made while building step 1, 14 Nov)*: a period with an end by its middle day (start + floor(length / 2)), far from both edges, so the move stays in that period when an early or late salary moves a payday month's estimated edges; an open-ended period by the day the move is made (or its first day, when it starts later), so the move never counts at dates before it was made. The Move dialog and Spread's later periods both do so; the spread's own share names the purchase's counting date. An edited move keeps the day it has for a period with an end until another period is picked for that side;
- it records the date it was made, the amount in the giving side's currency (converted to the receiving side's at that date's rate), and a note.

**A move is not a transaction** (Pavel, 11 Nov: "I doubt we will need a similar UI with merchant, categories and locations. But comments/description seem plausible"). It has no account, merchant, category, place or journey; no bank balance or Accounts total changes; it never counts as spending. It raises what the receiving period has allotted and lowers the giving one's.

**The Move dialog**, from a budget's page: amount, from (budget and period, or Outside), to (budget and period, or Outside), note. Moves show on the budget's page as their own rows ("50 € to Travel, 1 Dec – 31 Dec"), in a Moves section below its transactions. A move can be edited and removed like a transaction, with Undo (Pavel, 14 Nov). Its change history is the GitHub history of the `budget_moves` table, which records every move as it was at each sync (data design §5).

**Spreading a purchase over periods** (Pavel, 11 Nov: 500 € of furniture against 200 € a month, "200 EUR for the current month, and 150 for each next and the 3rd"). A transaction row on a budget's page offers **Spread over periods…**: one amount per period, prefilled with what this period has left and the rest evenly over the next ones (200 now, 150 in December, 150 in January), all editable. It writes moves that borrow from those periods into this one, each noted "Spread: <the purchase>". November then holds the whole 500 €, and December shows 50 € available. Decided (Pavel, 14 Nov): the purchase stays one transaction at one moment, "what the bank sees"; the spread exists only in budgeting.

Carry-over sending (§8) is computed, not written as moves *(my call)*. Moves made by hand are rows and sync.

## 10. Pages

### 10.1 The Budgets page

A new page "Budgets" in the navigation, after Transactions *(my call)*.
- Group blocks in priority order, as on Accounts (the block's tint derived from the group's colour), each budget a row: icon and colour, name, period label, a bar, "430 / 700 €".
- The bar shows spent so far (solid), booked for later (lighter), the pace tick, the limit; a part past the limit is red, and the row turns amber past the first warning threshold (80 % by default). An envelope's row shows what it holds ("Holds 120 €") instead of a bar. An amount the app works out looks derived, its source on hover: what a period cut short has allotted (prorated), what an open-ended period holds at a date after today.
- A group shows its total under its header when it has one (§5).
- **A date to show** (§7.1): today by default; step back or forward by a week or a month, or pick a date (the Calendar view steps it by a month, see Views below). Every budget shows its period that holds that date (next week's weekly ones, next month's monthly ones, next year's birthday Gifts). A banner names the date, with Back to today. It is a view choice only: leaving the page goes back to today, and nothing is saved on the device (Pavel, 14 Nov: "If that's a UI-only thing, don't make the device remember it"). On a date other than today the page is as it was, or will be (Pavel, 18 Nov): the groups, their order and the amounts are those in effect on the date, and the banner says so ("Order, groups and amounts as on 15 Jul."). A budget counting on the date shows in its group as then, archived since or not, hidden or not; the others, hidden ones included, leave the groups and are counted in two collapsed lines at the bottom, "6 budgets ended before 15 Jul" (archived by then) and "2 budgets start after 15 Jul" (not started yet), each opening its budgets' rows, faint; a line with none is not shown, and the Archived budgets section shows on today only.
- **Sort by fullness**: a toggle (like Accounts' "Show by currency") that lists all budgets fullest first, groups set aside, until the user leaves the page. It is not remembered.
- **Views** (24 Nov): a List / Calendar / Dials switch in the page header (icons only on a phone). The device keeps the view chosen, like its other looks (§10.6); the date shown is still never kept. List is the page as this section describes it, and Sort by fullness and Reorder are its tools only. **Calendar** shows the month holding the date shown, week by week from Monday: each listed budget is a lane in its group (the group's name in a column on the left, the budget's in the next column), and each of its periods a bar across its days. A bar's colour is its gauge's tone by the period's end (sky, amber from the first warning threshold, red over the limit or short of a target, green a target reached), with how full it ended ("96 %"); a running period is striped up to today, with how full so far ("61 % so far"), and the days still to come are dashed, with "≈ 70 %" by its end when something is booked for later. Hovering a period names the budget, the period and the gauge's words (no amount while amounts are hidden); clicking it opens it on its budget's page. The month bar (the previous and next month, Today) moves the date shown, so the banner, the address and the two collapsed lines behave as with the date controls; on a date other than today a budget not counting then but with a period in the month shown still gets a lane with those periods (MTKR-182), and only one with no period in the month is counted in those lines. Envelopes and other budgets with no period get no lane: they show below the weeks as dials. **Dials** shows each listed budget as a dial with its name and a few words ("120 € left", "holds 640 €"), grouped as the List groups them, envelopes included. Details: [the views plan](2026-11-24-budgets-calendar-dials-plan.md).
- **Reorder** mode, as on Accounts: add, edit and end groups (name, icon, colour, the two switches; ending one moves its budgets below the groups from a period on, §10.5); reorder groups and budgets and move budgets between groups, by drag or by the up/down buttons.
- **Add budget**; an empty state that explains a budget in one sentence and offers the first one.

### 10.2 A budget's page

Opened from its row (`/budgets/:id`).
- A dial: the share spent, booked for later, the pace tick; the verdict in its middle ("Available 120 €" / "Overspent 241.96 €", with "<by the end> of <allotted>" under it; above the numbers with the bar look); next to it the numbers of §11. The ticks have hover titles and an "About the ticks" hint.
- Previous / next period, to look at any past or future period the same way (§7.1). A budget with a one-off period (a date range or a journey) or with no period has only one period, so it has no arrows, and a one-off period is not restarted (§6.4); opened on a date outside that period, its page shows the period with a note, "Counts only 14 Sep – 30 Sep". A recurring budget opened on a date it does not count (before its start, or while archived) keeps them: Previous goes to the latest period before that date and Next to the first one after, each Button named by its target ("14 Sep – 30 Sep") (UX fixes, 18 Nov, the design owner's call); like any page off today's period it says "Showing Nov 20" with Back to today, on the days between an archive and an unarchive "from the next period" too (UX fixes Z1, the manager's ruling, 18 Nov).
- A period that has ended says so under its dates, "This period ended on 30 Sep", and shows its numbers as results (§11).
- History: a list of past periods, each with its dates, limit, what it counted, and within or over (the last 12, and a "Show 12 more" button). Between them, each settings change, archive and unarchive once, on the day it applies (where a restart moved it, §6.4, not the day it was saved for); those still to come after the period shown sit at the top, and one on a day after today reads "(scheduled)" wherever it is listed (UX fixes Z1, the manager's ruling, 18 Nov). A chart of it comes with analytics (Pavel, 11 Nov: graphs wait for analytics).
- **An envelope's page** (it counts nothing) shows what it holds, "Holds 120 €", with how money came and went: the pile at the start, moves in and out, carried in, and where its own carry-over went ("Carried out to Food"). It has no gauge, no spending numbers and no transactions; its Moves section shows even when empty ("No moves yet."). Its history rows read "Held 50 €" with the same breakdown (rulings while building step 1, 14 Nov).
- An archived budget's page says so at the top: "Archived on 14 Nov", with "· Hidden" while hidden.
- The transactions counted in the shown period, in the Transactions page's own row (category chips, ≈ amount, the device's row density) under plain day headers by counting date. The row's note says what is the budget's own: why when it is not plain ("forced in", "left out", "refund") and, when the amount the budget counts differs from the one the row shows (a part, a refund's sign, another currency), "counts 60.00 €". Tapping one opens the transaction dialog. Each row offers **Leave out of this budget** (inside the row on a PC, on the row's line, where its Button reads "Leave out" to fit the actions track and the full words are its title; behind the same ⋯ menu on a phone, and on a PC where the list is under 64 rem wide, the sidebar open or not, so the title keeps its room); a **Count a transaction in…** action picks one that does not match.
- "Also counted in: Lisbon 2026 210 €, Eating out 160 €" and "Kept out by Personal: 45 €". The latter is a line that opens into the rows that group kept out, which stay off the main list; each offers **Count in this budget**, which forces it in (design owner's call: forcing wins over keep-outs, §4.7).
- Actions: Edit, Move money (§9), Start a new period now / on a date (§6.4), Archive or Unarchive, and Hide or Unhide for an archived one (§10.5).

### 10.3 The budget form

A dialog like the account dialog. A simple budget fills only the first fields; everything else has a default and sits under "More".
1. Name; colour and icon (from the rule's first tag until picked, as a derived value).
2. Rule: what it counts (spending, income, savings) and the conditions (§10.4).
3. Limit, with its suggestions; the currency.
4. Period: pick a named one, or create or edit one in its own dialog.
5. Group.
6. More: carry-over (§8), start date, the "at most / at least" switch, counting options (date, refunds, later-dated, amount side, prorating), pace (straight or off in phase 1).

Saving an existing budget opens the §7 pop-up when anything kept per period changed (from this period on / from the next / this period only / all history). The reorder mode and the period dialog do the same.

### 10.4 The rule editor

The hardest piece of UI (Pavel: "That'll be hell of a UI to figure out").
- A list of conditions under "Count transactions that match **all** of:", each a tag, an account, or another budget's rule, each with a "when" / "not" toggle (a button showing the word of its state: "when" counts what matches, "not" counts what does not). A condition can be a block holding its own list, whose toggle reads "any of" / "not any of" (or "all of" / "not all of"), and blocks can nest.
- The rule starts as "Any transaction" (§4.1); the usual case, one category, replaces it with one condition.
- Under the editor, a plain summary ("Food, but not #work, on any account") and a live count ("34 transactions in this period, 612 €"), both derived.
- The stored rule is a tree of any depth; the editor shows nesting by indentation. How deep the editor lets the user go is left to the builder.

### 10.5 Archive and hide; nothing is deleted

Pavel, review 2026-11-10: "Let's not delete budgets, only archive them. And hide from archive. Let's not overwrite the history." (A first version of this section had a soft delete; it is gone.)
- **Budgets are never deleted.** No button removes one, so no budget's past ever changes because another one went away.
- **Archive** (in the budget form's footer and among a budget's page actions) keeps the budget and its history. It leaves the page's groups, the totals, the reorder mode and the pickers. Archiving asks how the current period ends (Pavel, 11 Nov): **drop the current period** (the budget stops at its start), **keep the current period but stop counting** (it ends today, cut short), or **count this period and stop at the next**. It never offers "all history", so earlier periods and their keep-outs always stay. A budget that does not count today (a date range that has ended, a journey outside its dates) has no current period to end: Archive offers no choice, says "It counts nothing from Nov 19 on; what it counted stays." (the stop is stored on tomorrow, so a budget created today keeps its start, and History says the same day) and stops it, so a journey not started yet never counts; Unarchive brings such a budget back from today. One that has not started yet has nothing to stop (UX fixes Z1, the manager's ruling, 18 Nov). Archive and Unarchive offer Undo, as a new start does: it puts back exactly what they wrote (the versions, the archive day, hidden or not), and is refused once the budget has changed since (UX fixes Z1, the manager's ruling, 18 Nov). Archived budgets are listed, faint, in a collapsed "Archived budgets (N)" section at the bottom of the Budgets page, as archived accounts are; each opens its page, history included.
- **Unarchive** puts it back in its group and place, with the same three choices the other way round: from the start of the current period, from today, or from the next period *(my call)*.
- **Hide** (on an archived budget) takes it out of the "Archived budgets" list. A "Show hidden (N)" link at the end of that list shows the hidden ones, faint, each with **Unhide** *(my call)*. Hiding changes nothing else: a hidden budget's history and past keep-outs stay exactly as they were.
- The row stores both (`archived_at_utc`, `hidden_at_utc`; NULL = not). `deleted_at_utc` exists as on every domain table, but nothing in the app sets it.
- **Toward an archived budget** *(my calls)*: another budget's rule may still name it (its rule applies as written); carry-over or a move toward it from its archive date on is dropped, and the sender's form shows it as "(archived)".
- **The same holds for groups and periods** *(my call)*: the reorder mode ends a group from a period on instead of deleting it (its budgets move below the groups from then), and a named period no budget uses any more can be archived. Neither changes a past period.

### 10.6 Settings → Budgets (per device)

- How a gauge looks in lists (bars by default, or dials) and on a budget's page (a dial by default, or a bar).
- Warning thresholds: 80 % and 100 % by default, or the user's own steps.
- The Budgets page's view (List, Calendar or Dials) is kept on the device from the page's own switch.
- Phase 2: notifications on or off, the transaction dialog's list (§14).

## 11. A gauge's numbers

| Number | Meaning |
|---|---|
| Spent so far | What counts in the period, dated up to today. |
| Booked for later | What counts in the period, dated after today. |
| By the end | Spent so far + booked for later. |
| Allotted | The limit (prorated if cut short) + the pile at the start + moves in − moves out. The page's word for it is "Allotted"; "Available" is the verdict's, what is left of it ("Available 120 €", "Overspent 241.96 €"). In code the ledger field stays `available`. |
| Pace | Straight: allotted × days gone / days in the period, or off; per budget. Later, with analytics: the median or average curve of the last 1–12 periods, optionally without periods that had a journey. |
| Left per day | (Allotted − by the end) / days left, today included, never below 0 (past what is allotted nothing is left; the gauge shows how far over); for periods longer than a day. |
| Last period | Its allotted amount and what it counted. |
| Fullness | By the end / allotted; sorts the page and (phase 2) the dialog's list. |

Income budgets word the same numbers as "Received so far" and "Expected later", transfers into accounts as "Saved so far" (and "Booked for later"). The flow and the limit kind decide the rest; nothing is stored. A limit that wants at least that much is a "Target" (income, transfers into accounts, and a spending minimum such as at least 50 € a month on books): the verdict is "Still to reach N" (spending: "Still to spend N"), N = allotted − received (spent) so far, income expected later does not count, or "Target reached". An income or transfers-into-accounts limit at most is a "Cap" (a mini-job earnings limit, a tax-free allowance): "Room left N" or "Over the cap by N" in red, computed like Available / Overspent. Only spending at most shows "Left per day". Closed periods and History: target and spending minimum "reached" / "short by N"; cap "within, N left" / "over the cap by N". The dial's colours and the carry-over follow the limit kind.

A closed period (one that ended before today) reads as a result (UX fixes, 18 Nov): "Spent" ("Received", "Saved") without "so far"; Allotted with its breakdown, Last period and Fullness; the verdict in History's words ("over by 991.39 €", "within, 81.10 € left", and those above); no Booked for later, By the end, Pace or Left per day. Its page says that it ended (§10.2).

An amount names a missing rate ("no KZT → EUR rate", beside "≈" or a bound) exactly when it lacks one itself, on both pages and in group totals (final review, 14 Nov). What is allotted lacks one only through what earlier periods fed it (its pile, carry-over sent to it, and their conversions), never through this period's own spending, which spent so far and by the end name.

## 12. Data

**The tables are in the [data design](2026-11-14-budgets-data-design.md)**, agreed with Pavel on 14 Nov in the data discussion this section had left open. It replaces the table list this section had (with `budget_limits`, `budget_period_starts` and version rows beside each budget, period and group): six synced tables, `budgets`, `budget_periods`, `budget_groups`, `budget_moves`, `budget_overrides` and `budget_counts`, in one migration, `008`. A budget, a named period and a group each keep their dated history inside their own row, as a cumulative JSON history (data design §1, §2); manual starts are JSON arrays on the period's or the budget's row. Table and column names are proposals for the builder *(my call)*; the conventions in CLAUDE.md apply (types, sync columns, short ids, money triplets, JSON columns with `json_valid`). What follows still holds.

- Income categories (§4.2): a nullable `tags.is_income` column (NULL = inherited from the parent; a top-level NULL is not income), synced like the other tags columns. Built in step 1 with migration `007_income_categories` (Pavel, 14 Nov: "Small things, such as income category flag, refund flag on a transaction, or edits to the tags table are ok.").
- `budget_overrides`: forced in / left out; the id is `nameBasedId(budget, transaction)`, so the same override made on two devices merges into one row.
- `budget_moves`: the date it was made, the giving budget and a date inside its period (NULL = Outside), the receiving budget and a date inside its period (NULL = Outside), amount, note, and the purchase a spread borrowed for (`spread_of`, NULL = made by hand).

Step 1 was built without tables for budget data: logic, API and pages over an in-memory store behind repository interfaces (`src/budgets/repository.ts`, §14); step 2 put the SQLite repositories (`src/db/repositories/budgets/`) behind the same interfaces and deleted the in-memory ones. Two things in those interfaces came from building step 1, and step 2 keeps them: a page order saved by a choice that names a period records that period (`ArrangementVersion.period_id`, nullable), so it can follow the period's actual start (§7.1); and replacing a version list writes the budget's or period's row only when its decoded history changes, pinned in `src/budgets/__tests__/repositoryContract.ts`, which the SQLite repositories pass.

**Audit log** (Pavel, 14 Nov: "please make an audit log that will show what counted and what not – it should be only visible to the github repo as a table, not on a UI"; for moves: "please create an internal audit log just in case"). Settled in the data discussion (data design §5): the `budget_counts` table, one row per transaction with the budgets it counted in and those whose rule matched but did not count it, and why; never shown in the app, synced, so the GitHub repo holds at every sync which transaction counted where. The moves' change history is the GitHub history of `budget_moves`; there is no separate change-log table.

**Versions (§7).** What §7 keeps per period lives in each row's history: the first entry complete, each later one holding only the fields that change from its date on (data design §2, which also says what each choice of the pop-up writes). The page order and group membership are kept there too: a budget's group and place in its history, a group's place and switches in the group's (data design §3). The rule is unchanged: every period is computed with the settings in effect on its start date, and every transaction with those in effect on its counting date, except in a stretch with no named period, where each row counts by its own counting day's settings and the view shows the shown date's (step 2 plan call 30); step 1 decides where a change applies (a change lands on its named period's start nearest its day, step 1 plan call 47, except where restarts decide it, §6.4).

All are synced domain tables: the three sync columns, listed in `SYNC_TABLES` with parents first, described in `SYNC_COLUMNS`, covered by `syncColumns.spec.ts`. All six come after `transactions`: periods and groups, then budgets, then moves, overrides and counts, since a spread's move, an override and a counts row each reference a transaction (step 2 plan call 10; data design §6 had moves before `transactions`).

Device-local: the gauge looks and thresholds (the `settings` table, through the layout store: `budgets.listGauge`, `budgets.pageGauge`, `budgets.thresholds`); later the notifications switch, the pinned strip and the dialog's list. The fullness sort is not stored at all.

**References from JSON.** Rules hold tag ids, account ids and budget ids inside a JSON tree.
- Tags: `src/db/tagReferences.ts` knows three kinds of reference: single id columns (`SINGLE_REFERENCES`), lists of ids (`TAG_LIST_TABLES`) and the histories of budgets and named periods (`HISTORY_TABLES`: a budget's rule, a payday month's salary rule and a journey period's journey, in every entry), all rewritten by `redirectTagReferencesByMap`, so a tag merge and the sync repairs (`repairTags`) redirect them. `countTagUsage` does not count rule references *(my call)*. A deleted tag in a rule keeps matching the transactions that still carry it and shows struck through in the editor (§7.2); a rule never brings a deleted tag back.
- Accounts: deleting an account is refused while a budget's rule or `into_accounts`, or a named period's salary rule, names it in any history entry, archived budgets included (`AccountInBudgetsError`, `src/db/budgetReferences.ts`; step 2 plan call 20) *(my call, as with transactions)*. Archiving stays possible.
- Budgets are never deleted (§10.5), so a rule, a group's keep-out list or a carry-over destination never points at a missing one. One that names an archived budget keeps working as written; carry-over and moves toward it stop from its archive date on.

## 13. Computing

- **An aggregation module, reports' first slice** (`src/aggregation/` *(my call)*): pure functions that take transaction rows with their parts, a rule, a date range, the counting options and a rate lookup, and return totals per period with their relation (≈ or a bound) and the missing currencies. Budgets (`src/budgets/`) build on it: periods, the top-down group evaluation, piles, moves, suggestions.
- Reading: the live transactions of the date range on screen (current periods and the history shown), in one query. The rules are evaluated in TypeScript; narrowing the query by tags or accounts in SQL is a later optimisation (TASKS "Performance follow-ups" has the scale numbers). The store reads every live transaction (step 1 plan call 26); the three-years measurement (15 Nov) kept it: 186 ms for 15,000 transactions on a desktop, though at startup, when any budget exists, it delayed the Transactions page's first row (TASKS "Performance follow-ups"); since the step 2 final fix wave the startup's read waits until the page the app opened on has shown its content (step 2 plan call 52).
- Rates: each amount is converted at the applied rate of the day it happened (§4.4). The dates are ensured with `RateService.ensureMany` **outside any database transaction**, and the gauge shows a bound until they arrive. A year of history needs past rates: the "backfill history from the year files" (TASKS, Exchange rates) was built in step 1 (`ensureMany` loads the central banks' year files; `RateHistory` gives each day's rates).
- **One pass, then cached** (Pavel, 11 Nov: "Maybe calculate all budgets for the current date in one pass, and cache until something changes in app?"):
  - **One pass:** every live budget is computed together for the date shown. One query reads the transactions of the dates needed; each part is checked once against every rule, then the counting policy (§5) assigns it. A transaction write does not reread everything for each budget.
  - **In memory:** the results stay until something changes: a transaction written (the transactions store's revision), a budget, group, period, limit, override or move changed, rates arriving for a shown day, a sync merge.
  - **No cache table** (data design §1, 14 Nov). Closed periods' totals stay in memory. A carry-over budget started years ago rereads its years once per change. If a measurement shows that is too slow, a device-local table of closed periods' totals comes back as a cache, never the truth: cleared by what touches it, like the in-memory totals. The three-years measurement (15 Nov) did not ask for one on a desktop: opening the app on the Budgets page showed the first bar in 0.8–0.9 s (the rule: over 1 s; ~0.5 s without a load race that shows the empty page first, TASKS; the race is gone since the step 2 final fix wave, call 52), and a transaction save took 41 ms with the budgets loaded against 22 ms without (the rule: over 100 ms slower); a phone is estimated at three to five times that.
  - **The settings come from the in-memory layer** (data design §4): the budgets store, which reads the budget tables, the transactions and the stored counts at startup when any budget exists, once the first page has shown its content (then on entering a budgets page, after a sync and after a tag merge), replays the histories into full settings per date and matches rules through the tags store's cache of tag subtrees (`subtreesOf`).
  - Tests check that the in-memory totals always equal a fresh computation over random edits. A three-years demo dataset (15,000 transactions, the demo budgets from 36 months back) measured the Budgets page and a transaction save on a desktop, with an estimate for phones: the numbers are in TASKS "Performance follow-ups".

## 14. Phases

**Phase 1, the core (usable on its own):** the aggregation module, computed in one pass and cached (§13); budgets with rules (starting as "Any transaction"), what they count, income categories on the Tags page, currency, limits over time, counting options, forcing in and out, carry-over; moves between budgets and periods, and spreading a purchase; named periods of every kind, including the payday month and the manual start; groups with the two switches, as a replaceable counting policy; the Budgets page (bars, a date to show, sort by fullness, reorder mode); a budget's page (dial, history as a list, period navigation, transactions); the limit suggestion in the budget form; archive and hide; the Tags page's warning when an edit changes budgets' past (§7.2); Settings → Budgets (looks, thresholds); the rates backfill.

**Phase 1 is built in two steps** (Pavel, 14 Nov): first everything except the tables, over repository interfaces with an in-memory implementation, shaped like the app's other repositories and stores so the SQLite implementation slots in later; then, after the data discussion, the tables, the migration and sync (the data discussion, 14 Nov, settled them: the data design's six tables in migration `008`, `budget_counts` as the audit log, and no cache table, §12, §13). The first step adds no table for budget data. Small storage changes are allowed in it (Pavel, 14 Nov: "Small things, such as income category flag, refund flag on a transaction, or edits to the tags table are ok."): the income flag is built in step 1 with migration `007_income_categories` (a nullable `tags.is_income`, synced), read-only queries are added to existing repositories where a task needs one (`AppliedRatesRepository.listAll`), and the archived tag's note is appended to the tag's description, so the Tags page parts of both are built in step 1 too. Beyond the flag and that query, step 1 changes two behaviours in `src/db/` and `src/sync/`: `TagsRepository.findByName` ranks an active tag before an archived one, so a lookup by name finds the copy that "keep history" makes (§7.2); and the GitHub CSV import reads only the columns the database has, so a remote written before `007` still downloads. The refund switch stays in phase 2. The plans: [step 1](2026-11-14-budgets-step1-plan.md) and [its pages](2026-11-14-budgets-step1-pages-plan.md), built on the `budgets` branch on 14 Nov; [step 2](2026-11-14-budgets-step2-plan.md), built there on 14–15 Nov.

**Phase 2, around the app:**
- A **refund** switch on income transactions, with the editing of the transactions view (§4.2).
- The transaction dialog: the budgets the transaction touches and what is left in them. Per device: with one budget touched, always show it; with several, show those past the threshold, fullest first; or all; or none.
- The Transactions page: a budget as a filter (a gauge opens the list filtered to it), and a strip of pinned budgets.
- Notifications at the thresholds: on or off per device and per budget, and whether a purchase synced from the other phone notifies too. They fire only while the app runs or syncs (a PWA has no server push here).

**Later, with analytics** (no longer a budgets phase): limits that follow history; the pace curve from past periods, optionally without journey periods; the overlap map; charts of a budget's history.

**TODO (to decide later):** more rule terms (purchase currency, cash or not, amount range, note text); a daily digest of notifications.

## 15. Constraints

- Offline-first: nothing here needs the network except missing rates, which never block a gauge.
- Write-through stores (CLAUDE.md "Data & State"): a budgets store persists, then re-reads.
- Database transactions stay short and never await the network (CLAUDE.md "Concurrency").
- Civil dates for periods, never `_utc` (§4.5).
- Money stays exact (`sumMoney`) until it is converted; converted totals are approximations and never stored.
- UI rules of CLAUDE.md: clickable things are Buttons, icon buttons carry labels on wide screens, one phone width (`md:`), derived values look derived.
- Sync: new tables are domain tables (§12); tag merges and repairs reach rule trees.

## 16. Open questions for Pavel

1. ~~**Moves between budgets (§9)**~~ — answered 2026-11-10: envelopes with moves, not accounts.
2. ~~**Start a new period by hand (§6.4)**~~ — answered 2026-11-10: it asks each time, the whole named period or only this budget.
3. ~~**Rules and groups over time (§5, §7)**~~ — answered 2026-11-10: kept per period. A change asks from this period on (default), from the next period on, this period only, or all history; all history needs "rewrite history" typed in a second pop-up.

Second review (11 Nov), folded in: a rule starts as "Any transaction" (§4.1); income categories (§4.2); groups as a replaceable counting policy (§5); why past periods are not stored, and the cache (§7.1, §13); tag changes and history (§7.2); moves between periods and spreading a purchase (§9); archiving's three choices (§10.5); charts and smart history wait for analytics (§14). New questions are at the end of §17.

## 17. Calls made while writing

Marked *(my call)* above; collected here for review:
- An empty rule matches nothing; a new rule starts as "Any transaction". A forced-in transaction counts whole, and forcing wins over keep-outs.
- "Tags only for now" read as: none of the four extra terms. Accounts and what the budget counts stay, since savings needs accounts.
- The amount side defaults to the side already in the budget's currency, else the account side, converted.
- "At most / at least" switch per budget. An "at least" budget shows no warning colour during a period, turns red only for a period that ended short, carries "better" and "shortfall", and sorts after the "at most" ones.
- A refund is income the rule matches outside income categories; income budgets count only income categories. A category created while entering an income starts as an income category (stored on it; first "derived", changed by the step 1 plan); budgets' transaction lists label "refund" / "earnings, not counted". The flag does not change category reports.
- A savings budget names its accounts in its own required field; the rule only narrows. Spending straight from them subtracts; interest counts only with a switch.
- What a group keeps out is decided at every date, with the settings in effect then; a left-out transaction reaches the groups below. Archiving goes through the same pop-up as other changes. No end date on budgets.
- Kept per period: everything that changes what counts or what is available, the page order and group membership included; names, colours and icons are not. Versions merge across devices by thing and date.
- Ungrouped budgets act as a last group with default switches. A group total only when its budgets share a period, set against their summed limits only in a "once" group. (Step 1 narrowed it to like with like, set against what they have available, §5.)
- The app starts with one period, "Calendar month".
- Salary search: 7 days before to 7 days after the expected day; if nothing arrives by then, the period starts on the expected day.
- Picking a journey as the period offers to add it to the rule; "no period" for projects.
- A new budget starts with the current period. Budgets can be archived.
- Piles computed, never stored as the truth; carry-over sending is computed, moves by hand are rows. A move names its periods by a date inside them (step 1: the middle day, or the made day for an open-ended period, §9); Spread prefills this period's room, then even amounts.
- A deleted tag in a rule keeps matching the transactions that carry it, struck through; an account named by a live rule cannot be deleted (widened in step 2: by any budget's rule or `into_accounts`, or a named period's salary rule, archived budgets included, §12). Tag edits that change budgets' past are announced with the differences; sync-brought merges recompute silently.
- One pass for all budgets, results kept in memory until something changes; closed periods' totals in a device-local cache table, cleared by what touches them, checked against fresh computation in tests (the data design drops the cache table until a measurement asks for one, §13). No period stored as the truth; a future gauge's estimates (pile, salary days, rates) look derived.
- The history on a budget's page is a list of past periods; charts wait for analytics.
- The Budgets page's date to show steps by a week or a month, or is picked; it is not remembered.
- Archiving asks: drop the current period / keep it but stop counting today / count it and stop at the next; Unarchive offers the same three the other way round. Never the past. Hidden budgets come back through "Show hidden (N)". Carry-over and moves toward an archived budget are dropped from its archive date on. Groups are ended and unused periods archived, never deleted.
- The Budgets page comes after Transactions in the navigation.

### New questions (11 Nov, after the second review)

1. **Income categories (§4.2).** A flag on a category ("income category"), inherited by its sub-categories; a category created on an income starts with it on; income budgets count only income categories. Is this the shape you want, or should income and refunds be told apart another way (by merchant, or a "refund" switch in the transaction dialog)?
2. **Moves once made (§9).** Can a move be edited and removed like a transaction (with Undo), or does it stay once saved and get corrected by a move back, so history is never overwritten?
3. **Spreading a purchase (§9).** Two ways to put 500 € of furniture into November, December and January:
   - (a) moves borrow from the next periods: November counts 500 € with 500 € available; December counts nothing, with 50 € available;
   - (b) the purchase itself is split over the periods: November counts 200 €, December 150 € of 200 €.
   The design has (a), since you named moves. Which do you want?
4. **Tag edits that change budgets' past (§7.2).** When a merge, a move under another parent or a deleted parent changes past periods, should the Tags page only show the differences, or also ask you to type "rewrite history"?
5. **Suggestions for a limit (§7).** You asked for them in the first round (median or average of the last 1–12 periods). Do they stay in phase 1, or wait for analytics with the other "smart history"?

**Answered on the page (14 Nov)**, folded in above: 1, the income flag now and a refund switch on income transactions in phase 2 (§4.2); 2, moves are editable and removable with Undo, plus an audit log (§9, §12); 3, (a), the spread exists only in budgeting (§9); 4, "rewrite history" or keep history by archiving the old tag and making a copy, in phase 1 (§7.2); 5, phase 1, as a placeholder (§7). On the calls: the amount side is a selector in the budget (as designed); a new budget starts on the day it is created (§7; *note, 18 Nov: now by default at the start of its period holding today, §7*); the date shown on the Budgets page is a view choice only (§10.1); "kept per period" is explained in plain words (§7); a dedicated agent writes the tests for piles and moves; the audit log (§12).

Confirmed by Pavel (14 Nov, in the terminal): a rename asks nothing ("that's just a rename. Maybe for a typo, maybe for a clarification"); with "keep history", rules that named the old tag also count the copy from the current period ("yup"); envelopes that count nothing are the "savings budget", and "transfers into accounts" stays a kind of its own ("Looks good").

### Questions for the next session

1. **The audit log (§12).** One row per budget-related write, plus one row per closed period with what it counted and left out: is that what you meant, and does the closed-period row belong in it?
2. **The tables (§12).** The data discussion you asked for, before the tables are built.

**Answered in the data discussion (14 Nov):** both, in [the data design](2026-11-14-budgets-data-design.md). The audit log is the `budget_counts` table, which transaction counted in which budget and why, and the moves' change history is the GitHub history of `budget_moves` (data design §5); the tables are six, each budget, period and group keeping its history in its own row (data design §1).

## 18. Left to the builder

- The table and column names, the JSON shapes of rules, period definitions and carry-over, and their TypeScript types and mappers.
- How deep the rule editor lets conditions nest, and how it reads on a phone.
- The dial's drawing, and the exact colours (from the theme's tokens).
- How many history periods load at once, and whether the transactions query needs narrowing in SQL.
- The wording of every label.
