# Budgets: design

**Status:** Draft for Pavel's review, 2026-11-10; a builder check ran, the three open questions are answered (§16), and Pavel is reading it before the plan. Points marked *(my call)* were decided by Claude while writing this and can be vetoed. The questions and answers it comes from are in [the Q&A record](2026-11-10-budgets-decisions.md). A page to read it with mock-ups: [2026-11-10-budgets-design.html](2026-11-10-budgets-design.html) (this file stays the source of truth).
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
- Limits that follow history automatically, a pace that follows the usual spending curve, skipping journey months in the pace, the overlap map (phase 3).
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
- a **tag** of any kind, standing for itself and its sub-tags (as the Transactions list's filter does): category, merchant, location, journey, plain tag;
- an **account** (a transaction with a leg on it);
- **another budget's rule** ("Food, but not the rule of Eating out"). It is the other rule as written (the version in effect on the same date, §7), not what is left of that budget after keep-outs, so it never depends on the page order. A rule that reaches itself through such references is refused when saved.

An empty rule matches nothing *(my call)*.

### 4.2 What a budget counts

Each budget says what it counts, in the rule's part of the form:
- **Spending** (default): expenses, money from an account to the world. A **refund** is any income the rule matches, by all its conditions, not only its categories; it subtracts. Configurable: refunds subtract (default) or are ignored *(my call: transactions carry no refund marker, the kind follows only from which sides are accounts)*. So a gift paid onto Max's card subtracts from "#max or Max's card" spending unless that budget ignores refunds or its rule leaves the gift's category out. That matches how a category's total nets expenses and income (category decisions §2.2).
- **Income**: money from the world to an account. Spending the rule matches subtracts, by the same switch.
- **Savings** *(my call)*: a savings budget names its savings accounts in a field of its own ("Into accounts", required), not in the rule; the rule, if any, only narrows further (category Savings, a tag). It counts transfers from any other account into these accounts, minus transfers from them to any other account. A transfer between two of them counts nothing. Money spent straight from them subtracts. Income paid straight into them (interest) does not count, unless a switch says so.

Transfers between own accounts never count as spending or income, the same rule reports will follow (TASKS "Aggregation & reporting").

**The limit means "at most" for spending and "at least" for income and savings.** A switch can turn either way *(my call: "everything configurable")*.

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

**What a group counts, for "once" and "keep out"**, is decided per transaction by its budgets' rules, at every date, whatever their periods and start dates, using the rules, switches and order in effect on the transaction's counting date (§7). A transaction left out of a budget (§4.7) is not counted by it, so it reaches the groups below; one forced in is counted. Creating Max's money today keeps Max's lunches out of Food from this period on; with "all history" (and "rewrite history" typed) it takes them out of Food's past too. An archived budget leaves the priority list from this period on or from the next, never for the past (§10.5).

Example (from the Q&A):

| Group | Inside | Below | Budgets |
|---|---|---|---|
| Personal | once | keep out of every group below | Max's money (#max, or the account "Max's card") |
| Household | shared | shared | Food (Food), Eating out (Food › Restaurants) |
| Trips | shared | shared | Lisbon 2026 (journey Lisbon) |

Max's lunch in Lisbon counts only in Max's money. A family dinner in Lisbon counts in Food, Eating out and Lisbon 2026.

A **group total** is shown when all its budgets use the same period: what the group's budgets counted, each part once *(my call)*. It is set against the sum of their limits only in a group that counts once inside. In a shared group, nested budgets (Food and Eating out) would add a limit twice, so the total shows without one. Otherwise the group shows no total.

The Venn idea from the Q&A ("bubbles that overlap") is not the editor: a picture can show who overlaps whom, but not who wins. It returns in phase 3 as a read-only **overlap map** (pick two or three groups, see this period's money in each region, tap a region for its transactions). Until then, a budget's page lists in words where else its money counts and what was kept out of it (§10.2).

## 6. Periods

### 6.1 Named and shared

A period is defined once, named, and picked by any number of budgets ("Payday month", "Calendar month", "Calendar week", "My wife's payday month"). Changing a period changes every budget that uses it, and its dialog says how many do. The app starts with "Calendar month" *(my call)*.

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

Every budget's page has **Start a new period now / on a date…**. It records a manual start that overrides the period's own rule from that date on. It asks each time (decided in the review, 2026-11-10): start the whole named period anew ("Payday month: 8 budgets"), or only this budget, which then has its own start while the others keep the period's rule.

### 6.5 Periods cut short

A period is **cut short** when the calendar cuts it: the short last week of "weeks restart on the 1st", a calendar week cut at a month's end, and a budget's first period when it starts inside one. A budget has no end date: it is archived instead *(my call)*. A payday month that is 28 or 33 days long is not cut short; it is just that month. Per budget, a cut-short period's limit is prorated by days (default on) or kept whole.

## 7. Limits

- **Changes keep the history** (Pavel, review 2026-11-10: "Changing a budget rule that was active for five years will retroactively bastardize the history"). Everything that changes what counts or what is available is kept per period: the limit, the rule and what it counts, the counting options, the currency, carry-over, the period a budget uses, a group's switches, which group a budget is in and the page order, and a period's definition. Saving such a change opens a pop-up; its choices count from the period on screen, which can be a future one (§7.1):
  - **from this period on** (default): the current period and later ones use the new setting, past periods keep theirs;
  - **from the next period on**: the current period finishes under the old setting;
  - **this period only**: the next period goes back to the old setting;
  - **all history**: every period, past ones included, uses the new setting. A second pop-up asks the user to type "rewrite history" first.
- Names, colours and icons are not kept per period: a rename shows everywhere *(my call)*.
- The budget's page shows the history of its settings (limit changes, rule changes) next to the periods they started.
- A new budget starts with the current period *(my call)*. Its start date can be set earlier; periods before it show spending only, without a verdict. That spending still feeds the suggestions.
- **Suggestions** sit next to the limit field: the median of the spending over the last 6 complete periods, rounded to 10 in the budget's currency (default). Configurable: median or average, spending or limits, the last 1, 3, 6 or 12 periods (or any number), the rounding, and leaving out periods that had a journey. Picking a suggestion makes it a typed value.
- **A limit that follows history** (phase 3, per budget): instead of a fixed amount, the limit is recomputed at the start of each period by the suggestion maths. It is shown as a derived value (fainter, its source on hover).
- A budget is never deleted, only archived (and then possibly hidden): it leaves the page and keeps its history. Archiving takes it out of the priority list from this period on or from the next, never for the past (§10.5).

### 7.1 What is stored, and future periods

Pavel asked in the review (2026-11-10) how future budgets are kept, whether next month's and next year's can be seen and edited ("I think we should"), and suggested storing a future one only once a transaction lands in it.

- **No period is stored, past or future.** A period's gauge is computed each time from the budget's settings in effect then (§7), the transactions whose counting date falls in it, the moves and the forced transactions. A stored period would go stale whenever a transaction in it is edited, a rate arrives or a sync brings a row.
- **What is stored are the user's decisions, each from a date:** setting versions and limits (from a period start), manual period starts, moves, forced in / left out. A future period gets rows only when the user decides something for it; a transaction dated in it needs none. This is Pavel's "only when needed", applied to decisions rather than to periods.
- **Any period can be shown**, past or future: the Budgets page has a date to show (§10.1), and a budget's page steps through its periods both ways.
- **Editing a future period:** the §7 pop-up counts from the period on screen. Raising Gifts for next year's birthday: step to November 2027, change the limit, pick "this period only". That writes two limit rows: the new one from that period, the old one again from the next.
- **What a future gauge can only estimate** is shown as derived (fainter, "≈", its source on hover) *(my call)*:
  - the pile at its start, projected as if the periods in between end at their "by the end" amounts;
  - the boundaries of a salary-linked period, at the expected days until the salary arrives;
  - amounts in other currencies, at the newest known rate, since no rate exists for a day after today (`useDayRates` never resolves one);
  - phase 3: a limit that follows history.

## 8. Carry-over

Each budget chooses, for its **leftover** and its **overspend**, the same way for both by default, or separately:
- **drop it** (default): each period starts fresh;
- **keep it in its own pile**: a leftover adds to the next period, an overspend takes from it;
- **send it to another budget's pile** (Food's leftover feeds the Travel budget).

And, for its own pile:
- a **cap**: an amount, or N times the limit (no cap by default). The leftover and the overspend each have their own cap and their own destination for what goes past it: dropped (default) or sent to another budget ("Max's overspend past the cap goes into the family budget");
- an **expiry**: never (default), after N periods (the oldest part first), or at the end of each year.

A pile starts at 0: a starting amount was offered as a setting and not picked. Money a budget already has (Max's 120 € saved) comes in as a move from outside (§9).

What a period has available = its limit (prorated if cut short) + the pile at its start + moves in − moves out.

Piles are **computed from the history, never stored** *(my call)*: they follow the periods' totals, so a corrected transaction from last month corrects this month's pile. Something sent to another budget lands in that budget's pile on the day the sending period ends, whatever the receiver's period. Budgets feeding each other in a circle are fine, since every amount moves forward in time.

## 9. Moves between budgets

Pavel asked whether budgets should be treated as accounts, so that money can move between them. Decided in the review (2026-11-10, "Envelopes + moves"): **budgets are not accounts**. No money moves on any bank, nothing changes a balance, and the Accounts page and its totals stay untouched. But their piles behave like envelopes:
- a **move** records a date, a source budget (or none: a top-up from outside), a target budget, an amount in the source's currency (converted to the target's at that date's rate), and a note;
- a move made by hand ("Move 50 € from Food to Travel") is a row and syncs;
- carry-over sending (§8) is computed, not written as rows *(my call)*;
- a move raises what the target has available, and lowers the source's, in the periods holding its date. It never counts as spending.

The alternative, budgets as virtual accounts, would mix envelopes into the account balances and totals; it was not picked, nor was "no moves at all".

## 10. Pages

### 10.1 The Budgets page

A new page "Budgets" in the navigation, after Transactions *(my call)*.
- Group blocks in priority order, as on Accounts (the block's tint derived from the group's colour), each budget a row: icon and colour, name, period label, a bar, "430 / 700 €".
- The bar shows spent so far (solid), booked for later (lighter), the pace tick, the limit; a part past the limit is red, and the row turns amber past the first warning threshold (80 % by default).
- A group shows its total under its header when it has one (§5).
- **A date to show** (§7.1): today by default; step back or forward by a week or a month, or pick a date. Every budget shows its period that holds that date (next week's weekly ones, next month's monthly ones, next year's birthday Gifts). A banner names the date, with Back to today. Not remembered *(my call)*.
- **Sort by fullness**: a toggle (like Accounts' "Show by currency") that lists all budgets fullest first, groups set aside, until the user leaves the page. It is not remembered.
- **Reorder** mode, as on Accounts: add, edit and end groups (name, icon, colour, the two switches; ending one moves its budgets below the groups from a period on, §10.5); reorder groups and budgets and move budgets between groups, by drag or by the up/down buttons.
- **Add budget**; an empty state that explains a budget in one sentence and offers the first one.

### 10.2 A budget's page

Opened from its row (`/budgets/:id`).
- A dial: the share spent, booked for later, the pace tick; next to it the numbers of §11.
- Previous / next period, to look at any past or future period the same way (§7.1).
- History: one bar per past period with its limit as a line (the last 12, scrolling further back).
- The transactions counted in the shown period, each with the amount that counts (the part, for a split) and why when it is not plain: "forced in", "kept out by Personal". Tapping one opens the transaction dialog. Each row offers **Leave out of this budget**; a **Count a transaction in…** action picks one that does not match.
- "Also counted in: Lisbon 2026 210 €, Eating out 160 €" and "Kept out by Personal: 45 €".
- Actions: Edit, Move to another budget (§9), Start a new period now / on a date (§6.4), Archive or Unarchive, and Hide or Unhide for an archived one (§10.5).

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
- A list of conditions under "Count transactions that match **all** of:", each a tag, an account, or another budget's rule, each with a "not" switch. A condition can be a block "**any** of:" holding its own list, and blocks can nest.
- The usual case, one category, is one condition: the form starts with an empty category picker.
- Under the editor, a plain summary ("Food, but not #work, on any account") and a live count ("34 transactions in this period, 612 €"), both derived.
- The stored rule is a tree of any depth; the editor shows nesting by indentation. How deep the editor lets the user go is left to the builder.

### 10.5 Archive and hide; nothing is deleted

Pavel, review 2026-11-10: "Let's not delete budgets, only archive them. And hide from archive. Let's not overwrite the history." (A first version of this section had a soft delete; it is gone.)
- **Budgets are never deleted.** No button removes one, so no budget's past ever changes because another one went away.
- **Archive** (in the budget form's footer and among a budget's page actions) keeps the budget and its history. It leaves the page's groups, the totals, the reorder mode and the pickers. Its place in the priority list ends from this period on or from the next, asked in a smaller pop-up: archiving never offers "this period only" or "all history", so its past keep-outs always stay *(my call)*. Archived budgets are listed, faint, in a collapsed "Archived budgets (N)" section at the bottom of the Budgets page, as archived accounts are; each opens its page, history included.
- **Unarchive** puts it back in its group and place, from this period on or from the next.
- **Hide** (on an archived budget) takes it out of the "Archived budgets" list. A "Show hidden (N)" link at the end of that list shows the hidden ones, faint, each with **Unhide** *(my call)*. Hiding changes nothing else: a hidden budget's history and past keep-outs stay exactly as they were.
- The row stores both (`archived_at_utc`, `hidden_at_utc`; NULL = not). `deleted_at_utc` exists as on every domain table, but nothing in the app sets it.
- **Toward an archived budget** *(my calls)*: another budget's rule may still name it (its rule applies as written); carry-over or a move toward it from its archive date on is dropped, and the sender's form shows it as "(archived)".
- **The same holds for groups and periods** *(my call)*: the reorder mode ends a group from a period on instead of deleting it (its budgets move below the groups from then), and a named period no budget uses any more can be archived. Neither changes a past period.

### 10.6 Settings → Budgets (per device)

- How a gauge looks in lists (bars by default, or dials) and on a budget's page (a dial by default, or a bar).
- Warning thresholds: 80 % and 100 % by default, or the user's own steps.
- Phase 2: notifications on or off, the transaction dialog's list (§14).

## 11. A gauge's numbers

| Number | Meaning |
|---|---|
| Spent so far | What counts in the period, dated up to today. |
| Booked for later | What counts in the period, dated after today. |
| By the end | Spent so far + booked for later. |
| Available | The limit (prorated if cut short) + the pile at the start + moves in − moves out. |
| Pace | Straight: available × days gone / days in the period. Phase 3: the median or average curve of the last 1–12 periods, optionally without periods that had a journey. Or off. Per budget. |
| Left per day | (Available − by the end) / days left, today included; for periods longer than a day. |
| Last period | Its available amount and what it counted. |
| Fullness | By the end / available; sorts the page and (phase 2) the dialog's list. |

## 12. Data

Table and column names are proposals for the builder *(my call)*; the conventions in CLAUDE.md apply (types, sync columns, short ids, money triplets, JSON columns with `json_valid`).

- `budget_periods`: short id, name, the definition (kind and parameters, a JSON object read through a typed union and its mappers).
- `budget_period_starts`: manual starts (§6.4), one row each (UUIDv7), so two devices adding starts both keep theirs; a budget id when the start is for one budget only (NULL = the whole period).
- `budget_groups`: short id, name, icon, colour, `sort_order`, the inside switch, the keep-out switch and its chosen groups (JSON array of group ids).
- `budgets`: short id (referenced from other budgets' rules, moves and carry-over), name, icon, colour, `group_id` (NULL = no group), `sort_order`, what it counts, the rule (JSON tree), currency, `period_id`, start date, `archived_at_utc` and `hidden_at_utc` (NULL = not, §10.5), the counting options, the pace, carry-over (JSON object).
- `budget_limits`: UUIDv7, budget, the period start it applies from, the amount (money), how it is set (fixed; following history in phase 3, with its parameters).
- `budget_overrides`: forced in / left out; the id is `nameBasedId(budget, transaction)`, so the same override made on two devices merges into one row.
- `budget_moves`: UUIDv7, date, source budget (NULL = from outside), target budget, amount, note.

**Versions (§7).** The list above is drawn flat. What §7 keeps per period lives in version rows: each budget, group and period is one row for the thing itself (id, name, look, archived) plus its versions, each effective from a period start. The page order and group membership are versioned too. A version's id is `nameBasedId(thing, date)`, so the same date's version written on two devices merges into one row. "This period only" writes two versions: the new one, and the old one again from the next period. "All history" retires the older versions. How the rows are split is left to the builder; the rule is that every period is computed with the versions in effect on its start date, and every transaction with those in effect on its counting date.

All are synced domain tables: the three sync columns, listed in `SYNC_TABLES` with parents first (periods and groups, then budgets, then limits, starts and moves; overrides after `transactions`), described in `SYNC_COLUMNS`, covered by `syncColumns.spec.ts`. One new migration (`007`).

Device-local: the gauge looks and thresholds (the `settings` table, through the layout or money settings store); later the notifications switch, the pinned strip and the dialog's list. The fullness sort is not stored at all.

**References from JSON.** Rules hold tag ids, account ids and budget ids inside a JSON tree.
- Tags: `src/db/tagReferences.ts` knows two kinds of reference today (`SINGLE_REFERENCES`, `TAG_LIST_TABLES`). Rule trees become a third, rewritten by `redirectTagReferencesByMap`, so a tag merge and the sync repairs (`repairTags`) redirect them. `countTagUsage` does not count rule references *(my call)*: a deleted tag in a rule matches nothing and shows struck through in the editor. A rule never brings a deleted tag back.
- Accounts: deleting an account is refused while a live budget's rule names it *(my call, as with transactions)*. Archiving stays possible.
- Budgets are never deleted (§10.5), so a rule, a group's keep-out list or a carry-over destination never points at a missing one. One that names an archived budget keeps working as written; carry-over and moves toward it stop from its archive date on.

## 13. Computing

- **An aggregation module, reports' first slice** (`src/aggregation/` *(my call)*): pure functions that take transaction rows with their parts, a rule, a date range, the counting options and a rate lookup, and return totals per period with their relation (≈ or a bound) and the missing currencies. Budgets (`src/budgets/`) build on it: periods, the top-down group evaluation, piles, moves, suggestions.
- Reading: the live transactions of the date range on screen (current periods and the history shown), in one query. The rules are evaluated in TypeScript; narrowing the query by tags or accounts in SQL is a later optimisation (TASKS "Performance follow-ups" has the scale numbers).
- Rates: each amount is converted at the applied rate of the day it happened (§4.4). The dates are ensured with `RateService.ensure` **outside any database transaction**, and the gauge shows a bound until they arrive. A year of history needs past rates: the parked "backfill history from the year files" (TASKS, Exchange rates) becomes a phase 1 dependency.
- Nothing is cached in the database *(my call)*. Gauges are recomputed when a transaction is written (the transactions store's revision), a budget, group, period, limit, override or move changes, and after a sync merge. A cache, if ever needed, follows the `DERIVED_COLUMNS` pattern.

## 14. Phases

**Phase 1, the core (usable on its own):** the aggregation module; budgets with rules, what they count, currency, limits over time, counting options, forcing in and out, carry-over and moves; named periods of every kind, including the payday month and the manual start; groups with the two switches; the Budgets page (bars, sort by fullness, reorder mode); a budget's page (dial, history, period navigation, transactions, suggestions); Settings → Budgets (looks, thresholds); the rates backfill.

**Phase 2, around the app:**
- The transaction dialog: the budgets the transaction touches and what is left in them. Per device: with one budget touched, always show it; with several, show those past the threshold, fullest first; or all; or none.
- The Transactions page: a budget as a filter (a gauge opens the list filtered to it), and a strip of pinned budgets.
- Notifications at the thresholds: on or off per device and per budget, and whether a purchase synced from the other phone notifies too. They fire only while the app runs or syncs (a PWA has no server push here).

**Phase 3, smarter:** limits that follow history; the pace curve from past periods, optionally without journey periods; the overlap map.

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

## 17. Calls made while writing

Marked *(my call)* above; collected here for review:
- An empty rule matches nothing. A forced-in transaction counts whole, and forcing wins over keep-outs.
- "Tags only for now" read as: none of the four extra terms. Accounts and what the budget counts stay, since savings needs accounts.
- The amount side defaults to the side already in the budget's currency, else the account side, converted.
- "At most / at least" switch per budget. An "at least" budget shows no warning colour during a period, turns red only for a period that ended short, carries "better" and "shortfall", and sorts after the "at most" ones.
- A refund is any income the rule matches (all its conditions); the per-budget switch can ignore refunds.
- A savings budget names its accounts in its own required field; the rule only narrows. Spending straight from them subtracts; interest counts only with a switch.
- What a group keeps out is decided at every date, with the settings in effect then; a left-out transaction reaches the groups below. Archiving goes through the same pop-up as other changes. No end date on budgets.
- Kept per period: everything that changes what counts or what is available, the page order and group membership included; names, colours and icons are not. Versions merge across devices by thing and date.
- Ungrouped budgets act as a last group with default switches. A group total only when its budgets share a period, set against their summed limits only in a "once" group.
- The app starts with one period, "Calendar month".
- Salary search: 7 days before to 7 days after the expected day; if nothing arrives by then, the period starts on the expected day.
- Picking a journey as the period offers to add it to the rule; "no period" for projects.
- A new budget starts with the current period. Budgets can be archived.
- Piles computed, never stored; carry-over sending is computed, moves by hand are rows.
- Deleted tags in rules match nothing and show struck through; an account named by a live rule cannot be deleted.
- Nothing cached in the database; recompute on writes and syncs. No period stored, past or future; a future gauge's estimates (pile, salary days, rates) look derived.
- The Budgets page's date to show steps by a week or a month, or is picked; it is not remembered.
- Archiving asks only "from this period on / from the next", never the past. Hidden budgets come back through "Show hidden (N)". Carry-over and moves toward an archived budget are dropped from its archive date on. Groups are ended and unused periods archived, never deleted.
- The Budgets page comes after Transactions in the navigation.

## 18. Left to the builder

- The table and column names, the JSON shapes of rules, period definitions and carry-over, and their TypeScript types and mappers.
- How deep the rule editor lets conditions nest, and how it reads on a phone.
- The dial's drawing, and the exact colours (from the theme's tokens).
- How many history periods load at once, and whether the transactions query needs narrowing in SQL.
- The wording of every label.
