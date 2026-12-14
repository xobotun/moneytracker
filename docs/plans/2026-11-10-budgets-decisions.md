# Money Tracker: Budgets — Q&A record

**Status:** Q&A with Pavel Maminov, 2026-11-10. The design built from it is [2026-11-10-budgets-design.md](2026-11-10-budgets-design.md).
**Scope:** Budgets: rules over tags, limits, periods, groups, carry-over, gauges, and where they show in the app
**Users:** Pavel and his wife (shared household)

This is a record of the questions and the answers, in the order they came. Pavel's words are quoted as he wrote them (obvious typos fixed). Anything Claude proposed and Pavel accepted is marked **Claude's proposal**.

---

## Where we started

Pavel's opening request: he had planned to build reports next, "but my wife said that we should start working on budgeting first". In his words: "declare some rules on categories and tags – and there will be gauges that will tell me if I'm over the budget or within it. There are also different periods to consider, and also historical data."

What the check of TASKS and REQUIREMENTS found:

- REQUIREMENTS said nothing about budgets.
- TASKS had budgets under **Later**: "Budgets per journey or category … later, a feature of its own (periods, rollover, alerts)". The ideas doc (2026-10-28) said to revisit them after reports exist.
- The category decisions doc (2026-10-26) has the rule of thumb: "If a transaction should be counted in exactly one bucket for budgeting, it is a category." Categories were meant as budget buckets.
- Nothing adds up spending yet ("spent in Food this month, in the base currency" is the first piece of reports). Budgets would build it as a shared module that reports reuse later.
- Adding up a month of mixed currencies needs each day's rate. That makes the parked task "backfill rates from the year files" real.
- Main had no way to add a transaction (the list was read-only, demo data only). But the transaction form already existed on the `transaction-dialog` branch. At Pavel's request ("I believe we already have a form. If it is not merged yet, please merge.") it was merged into main during the session as `1d04b27`, after type-check, all 2202 unit tests and lint passed. This overtook the round 1 question about order.

---

## Round 1

The first attempt at this round was sent back unanswered: Pavel wanted a way to type his own answer. The same four questions were asked again with an "I'll type my own" option.

### 1.1 Order: budgets and the transaction form

*Asked:* "The big gap: there is no way to enter a real transaction yet, only demo data. How should budgets sit against the transaction form?"

- Budgets now, form next (recommended) — budgets built against demo data; the form next.
- Form first, then budgets.
- Budgets + a bare quick-add — a minimal "add expense" until the full form lands.
- I'll type my own.

**Pick:** I'll type my own. **Pavel:** "I believe we already have a form. If it is not merged yet, please merge."

**Overtaken:** the form was on the `transaction-dialog` branch and is now merged (see above).

### 1.2 What "historical data" means

*Asked:* "When you say budgets should consider historical data, what should they do with the past?" (several picks allowed)

- Look back at past periods — how September, August… went against their budget.
- Limits change over time — Food was 400 € until June, 500 € since; past months are judged by the limit that applied then.
- Past spending as a yardstick — what you usually spend there, when setting a limit and next to the gauge.

**Picks:** all three. **Pavel:** "All of these – what the current limit is, and will be by the end of period (we have transactions that will happen or are accounted in the future); as well as what limits and actual spendings were in the previous period. And to set the new limit based off the median or average spending (or limit too) during the previous 1-3-6-12 months."

### 1.3 Periods

*Asked:* "Besides the calendar month, which periods do your budgets need?" (several picks allowed)

- Month from payday — a month that starts on a chosen day, e.g. the 25th.
- Week or year.
- Date range or journey — a one-off range, or a journey's own dates.

**Picks:** all three. **Pavel:** "I have a payday on 25th, but sometimes it changes to 23rd if 25th is on Sunday. So, regular ones must be monthly, 2-3-4-5-*-monthly, 1-2-3-4-5*-weekly, and yearly. And daily? And also monthly-but-starting-on-25th, weekly-but-starting-on-1st-of-month, etc. And singular ones must be linkable to a custom date range, or to a journey. Maybe to something else, idk."

### 1.4 What one rule can cover

*Asked:* "What can one budget rule cover?"

- One category — with its subcategories.
- One tag of any kind — overlaps allowed.
- Combinations of tags — tags joined with and / or / not ("Food but not #work").

**Pick:** Combinations of tags. **Pavel:** "Combinations of tags – and maybe even get affected by other budgets! Some may want to count the same transaction twice – like "food" and "journey". But "Max's personal money" should take precedence, and transactions there not leak to anywhere else. That'll be hell of a UI to figure out. More questions, please. :D"

(Who Max is was not said.)

---

## Round 2

### 2.1 Precedence

*Asked:* "\"Max's personal money\" must not leak into other budgets, while Food and a journey may share a transaction. Which model fits?"

- Exclusive budgets claim — an exclusive budget takes what it matches away from every other budget.
- Each budget names exclusions — "Food, but not what Max's money counts".
- Priority list, first match — a transaction counts in the first budget that matches, unless a budget is set to "also count elsewhere".
- I'll type my own.

**Pick:** I'll type my own. **Pavel's note:** "A rule may reference other rules. There is a priority list. And all budgets are by default permissive and sharing."

### 2.2 Carry-over

*Asked:* "When a period ends under or over its limit, what happens to the difference?"

- Each period starts fresh.
- Leftover and overspend carry.
- Each budget chooses.

**Pick:** Each budget chooses.

### 2.3 What a budget counts

*Asked:* "What should budgets be able to count?" (several picks allowed)

- Spending, refunds subtract — expenses net of refunds.
- Income targets — "earn at least X".
- Savings via transfers — "move at least 500 € to savings each month".
- Filter by account too — only the joint card, only cash, not Max's account.

**Picks:** all four. **Pavel:** "Also configurable in the budget rule UI".

### 2.4 Payday

*Asked:* "Your payday month starts on the 25th, or the 23rd when the 25th is a Sunday. What's the rule behind it?"

- Previous working day — a weekend 25th moves to Friday; holidays ignored.
- Working day and holidays — also skips public holidays.
- When the salary arrives — the period starts on the date of the actual salary transaction.

**Pick:** When the salary arrives.

### Pavel's remarks after round 2

- "I suppose we'll have to make a similar page to accounts – every budget has a complex "new/edit" form, but we also have a "grouping" mode that defines the priorities between budgets in a group, and how these groups intersect under which rules."
- "Also, the payday should have a configurable mode, whether on every 25th – or linking to a transaction."

---

## Round 3

### 3.1 Groups

*Asked:* "Here's a groups model from your notes (preview). Does it fit, or should 'keep out' be set per budget instead of per group?"

**Claude's proposal (picked: "Two switches per group"):**

- The order on the Budgets page is the priority: groups first, then the budgets inside them. It is changed in a reorder mode, as on Accounts.
- Each group has two switches:
  - **inside:** *shared* — a transaction counts in every budget of the group it matches (the default); *once* — only in the first one that matches.
  - **below:** *shared* — groups below count it too (the default); *keep out* — no group below counts it.
- A rule can reuse another budget's rule: "Food, but not the rule of Eating out".
- Example: Personal (inside: once, below: keep out) holds Max's money (#max or the account "Max's card"); Household holds Food and Eating out; Trips holds Lisbon 2026. Max's lunch in Lisbon counts only in Max's money. A family dinner in Lisbon counts in Food, Eating out and Lisbon 2026.

The alternative offered was "Keep-out per budget" (groups only arrange the page; any budget can keep its transactions out of every budget below it).

### 3.2 Named periods, and the playback so far

*Asked:* "Should periods be defined once and named (Payday month, Calendar month) for many budgets to use, or set inside each budget?"

**Pick:** Named, shared (recommended) — define "Payday month" once (the 25th, or the salary transaction); every budget picks it; change the rule once and every budget follows. A second named period can serve his wife's payday.

The question carried this playback of everything so far. Pavel saw it and did not correct it:

- A budget = a rule + a limit + a period.
- Rule: tags with and / or / not, accounts, and what counts: spending (refunds subtract), income ("at least"), or transfers into chosen accounts (savings). It may reuse another budget's rule.
- Limit: changes over time; past periods keep the limit they had. Leftover / overspend: each budget picks fresh, carry both, or one side.
- Gauge: spent so far; where the period will end (later-dated transactions included); the last period's limit and spending. A new limit can be taken from the median or average spending (or limits) of the last 1 / 3 / 6 / 12 periods.
- Periods: every N days / weeks / months / years, from a chosen start (a month from the 25th); or one-off: a date range or a journey's dates. **Claude's idea:** also "no period" for a project tag (#renovation: 10 000 € in total).
- Payday start, per period: a fixed day (**Claude's guess:** optionally moved to Friday on a weekend), or the date the salary transaction arrives.
- Daily: "every 1 day" covers it; a monthly gauge also shows what's left per day.

### 3.3 "Weekly, starting on the 1st of the month"

*Asked:* "What did you mean by 'weekly, but starting on the 1st of the month'?"

- Weeks restart each month — 1–7, 8–14, 15–21, 22–28, then a short 29–31.
- Calendar weeks cut at month end — Mon–Sun weeks, split where a week crosses the month end.
- Every 7 days from a date — a chain of 7-day periods from a chosen start date.

**Pavel:** "Oh, all three, please! I meant the (3), but other make sense too. ...and probably if the period cuts short, its limit should be reduced proportionally. Configurable."

### 3.4 A limit taken from history

*Asked:* "When a limit is taken from past spending (median of the last 6 months, say), should it stay fixed or keep following the history?"

- One-time suggestion.
- Can follow automatically — recomputed at each new period, shown faint as a derived value.
- Both, per budget.

**Pick:** Both, per budget.

---

## Round 4

### 4.1 A group's own limit

*Asked:* "Should a group have a limit of its own, like Household: 2000 € a month with Food and Eating out inside it?"

- Only its budgets — no gauge of its own.
- Shows a total — a group gauge adds up its budgets (each transaction once) when they share a period.
- Its own limit too.

**Pick:** Shows a total.

### 4.2 Where budgets show up

*Asked:* "Where should budgets show up besides a Budgets page?" (several picks allowed)

- In the transaction dialog — which budgets this transaction hits and what's left.
- On the Transactions page — a gauge opens the list filtered to it; a strip of pinned budgets.
- Phone notifications — at 80 % and 100 % of a limit.
- Budgets page only.

**Picks:** In the transaction dialog, On the Transactions page, Phone notifications. **Pavel:** "Show in the "create/edit" transaction dialog – but make it configurable: maybe only if there's only one budget, show it. Otherwise, if many will be affected, show those that go overboard, or get over 80%, or close to 100%. Actually, sort the budgets by their fullness."

### 4.3 More terms in a rule

*Asked:* "Besides tags (with and / or / not), accounts and the kind of transaction, what else should a rule be able to filter on?" Offered: purchase currency, cash or not, amount range, text in the note.

**Pavel:** "Tags only for now. Though add it as TODO to decide, sounds interesting."

Claude's reading: tags, accounts and the kind stay in the rule (they were already in); none of the four extra terms for now; the four go to TODO.

### 4.4 Piling up carry-over

*Asked:* "With carry-over on, should leftovers and overspends pile up period after period?"

- Pile up, like an envelope.
- Only the last period's.
- Pile up to a cap.

**Pavel:** "Make it configurable. One may want to discard (like Food), and another may want to carry over (Max's personal money). And "travel budget" may slowly accumulate up to a cap. And maybe some may want to make it contribute it to a different budget's envelope."

---

## Round 5

### 5.1 How a gauge looks

*Asked:* "What should a budget gauge look like?"

- Bar with markers — spent, booked-for-later, a tick for today's pace, the limit; red past it.
- Round dial — a semicircle per budget with the percentage inside.
- Bars in lists, dial on its page.
- I'll type my own.

**Pick:** Bars in lists, dial on its page — bars on the Budgets page, in the dialog and on the Transactions strip; a big dial with the past periods (a bar each, the limit as a line) on a budget's own page.

### 5.2 Order on the Budgets page

*Asked:* "Outside the reorder mode, how should the Budgets page order its gauges?"

- Groups, priority order — as on Accounts.
- By fullness.
- A switch between both.

**Pavel:** "Groups, priority order – let's not make it reordered every time a user enters the page. Though add a toggle like "group by cash" – "sort by fullness" until the user exits the page."

(The Accounts page's toggle is called "Show by currency".)

### 5.3 A late salary

*Asked:* "With a period that starts when the salary arrives, what happens while a late salary hasn't come yet?"

- The month runs on — the current period continues past the 25th until the salary arrives.
- Start on time, then move — the new period starts on the expected day and moves when the salary arrives.

**Pavel:** "The month runs on – but add a button on any budget "start new period now/on a specific date"".

### Pavel's remarks after round 5

- The Venn idea: "another idea is to have budget groups like Venn's diagrams. Like there's a household bubble that contains household-related categories. Personal savings bubble is separate, and has solid internal borders. And Lisbon journeys has its own bubble – but it also intersects with the household one, both containing the food. Is it worth looking into this UI, or the one that you've devised actually offers more flexibility?"
- "Also, please note that I want everything to be configurable. If you have questions on what to make customizable or not (including what we've covered before), please ask me them."

---

## Round 6

### 6.1 Venn bubbles or the priority list

*Asked:* "Venn bubbles vs the priority list: which should define how groups overlap?"

**Claude's proposal (picked: "List edits, Venn shows"):**

- The list stays the editor. A Venn diagram shows who overlaps whom, but not who wins: Max's lunch matches #max and Food, and something must decide that it belongs to Personal only. That is the priority order.
- Overlaps come from the rules, not from where a bubble sits: Household and Lisbon overlap because a dinner has both Food and the journey.
- More than 3 bubbles can't be drawn as honest circles, and a phone fits about 3.
- From the Venn idea: "keep out" gets a target — every group below, or chosen groups. That gives the pairwise freedom of a Venn (Personal could keep out of Household but share with Lisbon).
- Later: a read-only overlap map. Pick 2–3 groups, see bubbles with this period's money in each region (Household ∩ Lisbon: 210 €), tap a region for its transactions.

The alternatives offered were "Venn as the editor" and "No Venn at all" (overlaps listed as text on a budget's page).

### 6.2 Cascading settings

*Asked:* "With everything configurable, should settings cascade: app-wide defaults in Settings, a group may override them, a budget may override its group?"

**Pavel (a correction, no pick):** "Err. I meant that if there can be different meanings to "every week starting 1st", there should be some selector on UI. It's fine to have simply first a default one – we don't configure budgets dozen a day. But things like "bar or gauge" can be put into settings, I suppose."

So: no cascade. Where a choice has several meanings, the budget or period form offers a selector, preset to a default. Display preferences go to Settings.

### 6.3 Counting options

*Asked:* "Counting: which should a budget be able to change? Ticked = configurable; unticked = fixed to the default in brackets."

- Which date counts — [the accounted-for date when set, else the day it happened] or always the day it happened.
- Refunds — [subtract from the spending] or ignore them.
- Later-dated rows — [included in "by the end of the period"] or left out.
- Which amount side — [the side already in the budget's currency, else what left the account, converted] or always the price / always the account side.

**Picks:** all four. **Pavel:** "Also optionally to forcefully exclude a specific transaction from a budget – or to forcefully add it."

### 6.4 Display and warnings

*Asked:* "Display and warnings: which should be configurable? Ticked = configurable; unticked = fixed to the default in brackets."

- Warning thresholds — [80 % and 100 %] or your own steps.
- Pace marker — [a straight line through the period] or following your usual spending curve, or off.
- Dialog's budget list — [one budget: always shown; several: those past the threshold, fullest first] or all, or none.
- Colour and icon — [taken from the rule's first tag] or picked per budget and group.

**Picks:** all four. **Pavel:** "Pace marker – please make two options: either straight, or "follow median/average for past 1-2-3-4-5-7-8-9-10-11-12 months". Or maybe even allow to exclude a month that had journeys in there."

(The list skips 6 as written.)

---

## Round 7

### 7.1 Limits and periods

*Asked:* "Limits and periods: which should be configurable? Ticked = configurable; unticked = fixed to the default in brackets."

- Budget currency — [the base currency] or any currency per budget.
- Suggestion maths — [median of spending over the last 6 periods, rounded to 10] or median / average, spending / limits, 1–12 periods, rounding, skipping periods with journeys.
- Weekend shift — [a fixed day on a weekend moves to the previous working day; weekend = Sat + Sun] or none / next working day, and which days are the weekend.
- Week start — [Monday] or any weekday.

**Picks:** all four.

### 7.2 More carry-over options

*Asked:* "Carry-over (already: discard / pile up / pile up to a cap / feed another budget): which of these should be configurable too?"

- Leftover vs overspend — [one rule for both] or separate rules.
- Starting pile — [0] or an opening amount (Max already has 120 € saved).
- Pile expiry — [never] or after N periods, or at the end of each year.

**Picks:** Leftover vs overspend, Pile expiry. Starting pile was not ticked: it stays [0]. **Pavel:** "Also, where to carry the overspend. Maybe like "Max's overspend past the cap goes into the family budget". Also, it feels like we need to add "transfers between budgets"? Do we treat budgets as accounts?! Or how it will work? Damn, it's evening, and I'm getting tired."

### 7.3 Notifications

*Asked:* "Notifications: which should be configurable? Ticked = configurable; unticked = fixed to the default in brackets."

- Per budget on/off — [on for every budget].
- Per device on/off — [on, asking the permission once].
- Synced spending notifies — [yes: a purchase from the other phone warns here once synced] or only the device that saved it.
- Daily digest — [right away] or once a day.

**Picks:** Per budget on/off, Per device on/off, Synced spending notifies. **Pavel:** "Let's put daily digest into TODO for now."

### 7.4 What to build first

*Asked:* "The design will cover everything we discussed. Which part should be built first?"

**Pick:** Core first (recommended). **Claude's proposal**, as phases:

- **Phase 1 — core (usable on its own):** sums per rule and period, converted at each day's rate (the first slice of reports); budgets with tag rules, accounts, kind, counting options, force-include / exclude, currency, limits that change over time, carry-over; named periods (every N days / weeks / months / years, the week variants, payday as a fixed day or the salary, one-off, the start-new-period button); groups (inside once / shared, keep out of every group below or chosen ones); the Budgets page (bars, sort by fullness) and a budget's page (dial, history, suggestions).
- **Phase 2 — around the app:** the transaction dialog's list; Transactions: filter by budget, pinned strip; notifications.
- **Phase 3 — smart:** limits that follow history, the curve pace, skipping journey months, the overlap map.
- **TODO:** more rule terms (currency, cash, amount, text).

---

## Design review (after the builder check)

The draft design went to a reviewer who had to plan from it alone. Its points were settled in the design (rates convert at the day a transaction happened, as the exchange-rates decisions say; the refund, savings and "at least" calls in §17), and three questions came back to Pavel.

### 8.1 Moves between budgets

*Asked:* "Your own question: transfers between budgets, do we treat budgets as accounts?"

- Envelopes + moves (recommended) — budgets stay budgets; their piles act as envelopes, and a move shifts money between piles (a date, from a budget or "outside", to a budget, an amount, a note). No bank balance changes.
- Budgets as accounts — each budget a virtual account with a balance; moving money is a transfer.
- No moves — only the automatic carry-over.
- I'll type my own.

**Pick:** Envelopes + moves.

### 8.2 Rules and groups over time

*Asked:* "Should rules and groups apply to all time, or only from the day they were set? This decides whether Max's past lunches leave Food's history."

- All time (recommended) — rules, groups and periods apply to every date; only limits keep their history.
- From when set — each change applies from the day it is made; past verdicts never change.
- I'll type my own.

**Pick:** I'll type my own. **Pavel:** "Ask with a pop-up. Changing a budget rule that was active for five years will retroactively bastardize the history. Maybe make a selection "apply to this period only" and "apply to all history"? And for the second one, ask a second pop-up that will require user to explicitly write "rewrite history", or something?"

Follow-up, *asked:* "When a rule, a group or a period is changed, which choices should the pop-up offer? \"All history\" is in either way, behind a second pop-up where you type \"rewrite history\"." (several picks allowed)

- From this period on — the current period and later ones use the new rule; past periods keep the old one.
- From the next period on — the current period finishes under the old rule.
- This period only — a one-period exception; the next period goes back to the old rule.

**Pavel:** "I meant only (1), this and next ones – but other variants have the right to exist, too... All of them, then?"

So: all four choices, "from this period on" first as the default, "all history" behind the typed "rewrite history".

### 8.3 Starting a new period by hand

*Asked:* "\"Start a new period now / on a date\": who does it affect?"

- Ask each time (recommended) — the whole named period ("Payday month: 8 budgets") or only this budget.
- The named period.
- Only this budget.

**Pick:** Ask each time.

### 8.4 Future periods (Pavel's question while reading)

**Pavel:** "While I'm reading it, please tell me how you plan on persisting the budgets. The old ones are fine – what about the ones that will happen in the future? For example, if the user want to edit the budget on his birthday next year – do we need to show what other budgets will be next year? Or if the user added something to the next month and wants to see the next month's and weeks budgets, do we have a way to do so? I think we should. I think we should only show the future budgets, and persist them only when there's a transaction added to that moment."

Claude's answer, now design §7.1: no period is stored, past or future; each is computed from the settings in effect then and its transactions. Only the user's decisions are stored, each from a date (versions, limits, manual starts, moves, forced transactions), so a future period gets rows only when something is decided for it. The Budgets page gets a date to show (a week or a month back or forward, or a picked date), a budget's page steps into future periods, and the pop-up counts from the period on screen. A future gauge's estimates (the pile, salary days, rates) look derived.

### 8.5 Archive and delete

**Pavel:** "Wow, that's even better, I think. Please also add a button to archive and delete (but actually soft-delete) budgets."

Now design §10.5: Archive / Unarchive and Delete in the budget form's footer and a budget's page. Archiving goes through the history pop-up and lists the budget in a collapsed "Archived budgets (N)" section; Delete is a soft delete that offers "Archive instead", asks for "rewrite history" when it changes other budgets' past, and has a 10-second Undo.

### 8.6 No delete after all

**Pavel:** "Let's not delete budgets, only archive them. And hide from archive. Let's not overwrite the history."

Now design §10.5: budgets are never deleted. Archive (from this period on or from the next, never the past), Unarchive, and Hide / Unhide for archived ones ("Show hidden (N)"). Groups are ended and unused periods archived the same way, never deleted. The soft delete, its "rewrite history" question and its Undo are gone.

Follow-up, *asked:* should the "all history" choice in the edit pop-up (behind typing "rewrite history") stay? **Pick:** Keep it, behind the typing.

### 8.7 Second review (11 Nov), Pavel's points as written

Pavel read the HTML page ("I should be answering to the .md, but .html is easier to read, so...") and wrote:

1. "> An empty rule matches nothing [my call]. Sounds good. But for the UX sake, let's prefill the default rule to be "any transaction"? After I wrote the points below, I realized this really blends with one-off budgets and envelopes. A good representation of savings when they live on a physical account."
2. "On refunds and incomes. Let's settle that income and refund are different things. I expect the refund from REWE to roll back the budget by default – but a salary should not. I suppose we should add a "do not count income on this category in budgets by default" to a tag. Like the cash flag, but for budgets. The goal is to simplify rules. I could manually enter this as a rule on every budget – but it seems too repetitive. Any other ideas on how we could improve the UX here?"
3. "I still don't understand how we will handle transfers between envelopes/piles. Is it going to be similar to transactions? If so, I doubt we will need a similar UI with merchant, categories and locations. But comments/description seem plausible."
4. "We also should be able to split big purchases between budget periods. Like when I have 200 EUR per month for furniture, and I spend 500, I may want to split it into 200 EUR for the current month, and 150 for each next and the 3rd. I suppose we can use the transfer between envelopes/budgets feature for that. I.e. I must be able not only transfer between budgets and piles, but also between the different budget periods."
5. "On groups: I am not sure if groups+priorities is the final variant. Maybe I will redesign it later. Please plan for the logic to be easily decoupleable and switchable, so that we won't have rewrite transfers, piles, periods and historical data when changing the rules logic."
6. "It looks like phase 3 actually sounds more like analytics. Let's postpone any graphs and "smart history" until we're doing analytics."
7. "Also, are we sure it is wise not to store past periods? Though if we write enough tests, it may be ok."
8. "> Archiving asks "from this period on" or "from the next", never the past." Let's make it three options: "drop the current period", "keep the current period, but stop counting anymore" and "continue counting in this period, and drop the next one"."
9. "Let's discuss the data representation in tables a bit later. But now please explain how would merging tags would affect budget history."
10. "Also, why do we not cache the current budget value in-database? Is the fetching all transactions and recalculation that fast, even if we will do it on every new transaction for multiple budgets, and on every budget page opening? Maybe calculate all budgets for the current date in one pass, and cache until something changes in app?"

And: "If you have some more questions after I've written the stuff above, please append to §17, I'll answer them too."

Where each went in the design: 1 → §4.1; 2 → §4.2 (income categories); 3 and 4 → §9 (moves between periods, Spread over periods); 5 → §5 (a replaceable counting policy); 6 → §14 (later, with analytics; history as a list); 7 → §7.1; 8 → §10.5; 9 → §7.2 (the tables wait, §12); 10 → §13 (one pass, in memory, a device-local cache of closed periods). Five new questions were added at the end of design §17.

### 8.8 Answers on the page (14 Nov), as written

Pavel answered on the HTML page's answer boxes (read back from its database).

New questions:
- 1, income categories: "A 'refund' flag sounds interesting – but please make it an 'income' flag for now. ...Or maybe both. Let's add a refund flag visible on incomes to the account – but schedule it for later (phase 2, iirc), once we'll edit the transactions view."
- 2, moves once made: picked "Editable and removable, with Undo"; "Editable and removable – but please create an internal audit log just in case."
- 3, spreading a purchase: picked "(a) Moves borrow from later periods"; "The purchase happened at one moment in time in bulk sum. That what the bank sees. No, please make it visible only in budgeting."
- 4, tag edits that change the past: "Answered somewhere above – please add an option to enter 'rewrite history', or to archive the old one, and create a copy of the tag. Maybe add a note to the archived tag what happened to it, as well. May do in the phase 1, I think."
- 5, suggestions for a limit: picked "Phase 1"; "Phase 1, that'll be a placeholder for now."

Calls to check:
- empty rule: "+"
- "tags only for now": "This statement lacks context – please make a note to write a bit fuller sentences rather than referring to 'the four extra terms' from the beginning of the document. Still, this is true."
- amount side: "Make a selector in the budget, yeah"
- "at least" budgets: "Makes sense."
- refunds and income: "Not entirely sure on the representation, but please go ahead."
- savings accounts: "Err. Interest budgets? Like 4% p.a.? I suppose a 'savings budget' is a 'budget with no rules, but with incoming transfers from other budgets'."
- kept per period: "Again, not enough context. Is it about persisting the periods? Store the period names too? Not sure what you meant."
- ungrouped budgets and group totals: "I think so, yeah."
- calendar month and salary search: "Good."
- journey as the period: "Good idea, thanks!"
- new budget start: "What is 'this period'? But yeah, when a budget is created, and a non-calendar-bound period is created alongside it, start the period from the day of creation. If a budget joins an existing period, do not relaunch it. Budgets can be archived."
  - *Note, 18 Nov (UX review, 8.11):* a new budget now starts, by default, at the start of its picked period's range that holds today, after Pavel's comment on `first-period-prorated`; a period not tied to the calendar that is made with the budget still starts on the day it is created (design §7).
- piles and moves: "Looks good. Make sure to dedicate an agent to write tests on that."
- deleted tags and tag edits: "Hmm. I'd prefer that tag renames and merges wouldn't affect the historical budgets, somehow. Maybe offer two variants when renaming such a tag? One to change history, and another one to archive an old tag an create a new one?"
- one pass and the cache: "Yup."
- no stored periods, the date shown: "> The date to show steps by a week or a month and is not remembered. Again, not sure what you meant. If that's a UI-only thing, don't make the device remember it."
- archiving: "Yup, looks good."
- notes on the calls: "Btw, please make an audit log that will show what counted and what not – it should be only visible to the github repo as a table, not on a UI."

Then, in the terminal: "I'm running out of time, I need to go – and I still haven't discussed the database with you. :/ Please tell `budgets-implementer-manager` session what needs to be done, after you are done processing my answers. Don't let it work on the database layer, though. API, though it can – but not the tables yet. I hope this won't make this part of the project too different from the other ones..."

Where each went: design §4.2 (income flag now, refund switch in phase 2; envelopes), §7 (a budget's start; suggestions as a placeholder; "kept per period" in plain words), §7.2 (rewrite or keep history), §9 (moves editable with Undo; spread only in budgeting), §10.1 (the date shown is a view choice), §12 (audit log), §14 (phase 1 in two steps, tables after the data discussion), §17 (questions for the next session).

*Note, 14 Nov (later the same day):* Pavel then told the `budgets-implementer-manager` session directly: "Small things, such as income category flag, refund flag on a transaction, or edits to the tags table are ok." So the income-category flag is built in step 1, with its own migration (`007_income_categories`, a nullable `tags.is_income`); budget data still gets no tables until the data discussion. The refund switch stays in phase 2, as his answer above has it ("schedule it for later"). Where it went: design §12 and §14, the [step 1 plan](2026-11-14-budgets-step1-plan.md).

*Note, 14 Nov (the data discussion, later the same day):* the audit log and the cache took another shape in [the data design](2026-11-14-budgets-data-design.md). What counted where is the synced `budget_counts` table, and the moves' change history is the GitHub history of `budget_moves` (§5); closed periods' totals stay in memory, with no cache table until a measurement asks for one (§1). Where it went: design §12, §13, §14.

### 8.9 Calls confirmed before leaving (14 Nov)

- Renaming a tag never changes budget numbers: "Yeah, that's just a rename. Maybe for a typo, maybe for a clarification – but I doubt it'll be a drastic change of category."
- With "keep history", rules that named the old tag also count the copy from the current period: "yup".
- The "savings budget with no rules" became an envelope (a budget that counts nothing, fed by moves and carry-over); "transfers into accounts" stays its own kind: "Looks good."

### 8.10 Approval

*Asked:* "Approve the design so I write the phase 1 plan?"

**Pick:** I'll read it first.

### 8.11 UX review (18 Nov), Pavel's comments as written

Pavel triaged the black-box UX review of the `budgets` branch on its review page ([../artifacts/2026-11-18-budgets-ux-review/index.html](../artifacts/2026-11-18-budgets-ux-review/index.html), published copy: https://claude.ai/artifact/QWAtbDb4aba3ont74YiKpF; his verdicts and comments are saved in its `db/answers.json`): a verdict for each of the 37 findings (35 fix, one won't fix, one to discuss) and, for most, a comment. They were read back from the page's database (collection `answers`) and are copied here as he typed them, typos included (one `<` escaped so that Markdown shows it), in the page's order (most severe first). No comment on `archived-count-zero`, `suggestion-unexplained`, `back-to-rule-no-undo`, `reorder-primary` and `phone-header-labels` (all fix).

- `empty-block-counts-nothing` (fix):
  > Also, make a new component for the selector "any of / not any of". It should have a way to provide a custom word "for the disabled state" and "for the enabled state". I.e. I propose to use  here "when"/"not" \<condition>. This way it'll be less misleading than always displaying "not".
- `errors-out-of-view-phone` (fix):
  > Also, highlight the field, not just make the red text.
- `journey-period-dead-end` (fix):
  > Hmm. Also, maybe drop the "prev"/"next" on trips and one-off periods?
- `new-period-runs-44-days` (fix):
  > Makes sense. It's hard for me to imagine the 44-day period, but accidentally overriding a weekly period with a fortnight sounds plausible.
- `first-period-prorated` (fix):
  > Yes, please default the start to the start of the current period.
  >
  > Only the period variants that explicitly require a starting date should by default start today.
- `available-reads-as-left` (fix):
  > Maybe reword "available" into "allotted"?
  > And yeah, adding "available"/"overspent" N moneys sounds like a good idea for this page. I think it could fit into the middle of the gauge, together with the "spent" and "limit"?
- `income-uses-spending-words` (fix):
  > Do we have a marking that this budget is for income? If not, we need to add it.
  > And yeah, alternative wording depending on this flag, even if it is derived.
- `scheduled-changes-invisible` (fix):
  > Yup, a note "A change on Dec 1 still sets 200.00€." sounds nice.
  >
  > Also, please use the same format of rows for the transactions show in here that we use on the "transactions" page
- `transaction-row-actions` (fix):
  > Huh, yeah. On phone, put it behind the breadcrumbs, and on PC – there's enough space in the row itself.
  > Also, shouldn't the "left out options" have a way to force these into this budget?
- `spread-no-remainder` (fix):
  > Exactly, please.
- `escape-discards-edits` (fix):
  > Also, there should be an "undo" action later, as with categories, iirc.
- `group-rules-invisible` (fix):
  > Yeah, please.
- `live-count-vs-page` (fix):
  > Or rather "82.51€ of it kept out by other rules". I suspect there may be more budgets in that list.
- `closed-period-labels` (fix):
  > Hmm. Not sure it is a really necessary complication.
  >
  > Actually, we have a lot of past periods. Let's add a second set of labels – and also show somewhere in visible font that this budget period has ended. Current "showing Xth to Yth of month" seems a bit generic, we need to somehow signify that this is a closed period.
- `rule-summary-unlabelled` (fix):
  > Maybe "no transactions counted during this period"?
- `spread-name-differs` (fix):
  > Absolutely!
  >
  > In my eyes, that's a major flaw here. We need to show transactions as uniformly across the app as we can. Please save it somewhere as a memory.
- `move-from-overspent` (fix):
  > Yeah, please do so. It's a nice timesaving thing, and if the user really meant to expend even more money, there's a "swap" button there anyways.
- `count-in-list-context` (fix):
  > I suppose we need to extract the filter from the transacctions page and put it here too.
  > And yeah, we need to make the transactions rows look uniform across the app.
- `picker-cycle-late` (fix):
  > Good point. Show the category to the user so they will know that nothing has bugged out – but forbid to select it, because it'll form a loop.
- `pre-start-layout-jumps` (to discuss):
  > The historical view should represent what the order was back then at a given date. And it should show that somewhere on the page that "the current positioning and grouping and amounts represent what was back then on that date, or will be in the future on that date" or something along the words.
  >
  > No idea what should happen to the budgets that stopped to be or will stop to be. Don't show?
- `envelope-leftovers` (fix):
  > Yup
- `history-rows` (fix):
  > Yeah, makes sense. Also that "over/within" is too far away on the right on the PC.
  >
  > Also please make all clickable elements shown as clickable, make it a memory.
- `dial-without-number` (fix):
  > That'd be great.
- `scope-popup-no-consequences` (fix):
  > Yeahm I think we could add an explanation after the list, but before the buttons
- `add-budget-no-feedback` (fix):
  > Scroll down, please. But not in a dramatic way, in an instant one.
- `together-less-than-sum` (fix):
  > Create a new "(i)" widget to be reused app-wide
- `date-field-iso` (fix):
  > Yeah, respect the settings.
  > But I like the way it shows ISO in the selector, and "12 Nov" in the label.
  > Add a second setting for all entries that don't need the year to be shown.
- `group-vs-budget-look` (fix):
  > Try to use the same widgets across the app, add it as a memory.
- `two-archive-buttons` (won't fix):
  > Add an icon, but wording is good. It's obvious it is about the currently open pop-up.
- `weekend-days-irrelevant` (fix):
  > Yeah, forms should show only relevant settings. I doubt the computation takes into the account that the period is monthly-but-not-on-weekends. If it is, though, they should stay.
- `no-back-link` (fix):
  > I'd say it's a "Moderate" issue. :D
- `rate-note-wraps` (fix):
  > Yeah, it'll be good to have it look like "≥ 138,419.86€ / 3,000.00€" and " no DEMO → EUR rate " below.

On `pre-start-layout-jumps`, his answer the same day, as [the task file](2026-11-18-budgets-ux-fixes.md) quotes it (§4): "looks good. Maybe even separate that 6 are further in the past, and 2 are from the future".

*Asked* (through budgets-brainstorm, 18 Nov): may an income or transfers-into-accounts budget be "at most"? **Pick:** "Caps allowed, own words". The task file (§2) gives the cases: a mini-job's monthly earnings limit, the tax-free allowance for interest, a yearly cap on payments into an account.

Where they went: the task file, which the design owner wrote from them, and [its plan](2026-11-18-budgets-ux-fixes-plan.md); in the design, §6.4 (how long a restarted period runs), §7 (a new budget's start), §10.1 (the date view), §10.2 (period arrows, closed periods, counting in a kept-out transaction) and §11 ("Allotted", the verdict, income and transfers-into-accounts words, closed periods).

*Note, 18 Nov (later the same day):* each call the plan left for Pavel was explained to him by budgets-implementer-manager-3: the shared form pieces in the tag, account and account-group dialogs and "Discard your changes?" in the transaction dialog (track F); the line under the dial set by the end against Allotted (call 26); a "this period only" limit covering the whole of one full period restarted by hand, with its two Undo edges (call 38a); a new budget's start, where only a period made in the form starts today (call 70); budgets not running on another date, hidden ones included, counted in the date view's two lines; the words of a spending "at least" budget (call 30); manual starts saved before the change running until the period would have ended (call 40); and the plan's calls 11, 15, 18, 23–24 and 50–51. **Pavel:** "All's good, thanks! And yeah, we aren't in production yet, so everything may change." All are accepted; none was vetoed.

*Note, 24 Nov 2026:* after reading all 54 decisions the build manager made on his behalf while building the UX fixes, **Pavel:** "Still, I think I agree with all of them." That accepts every call made during the UX-fixes build, including the five the plan's "Left for Pavel's call" still held open: the first container query (a budget's row actions behind the ⋯ menu below 64 rem of list width), the compact row's title at 768 px, a budget whose own start is after today not being archivable, the choice dialogs (Start a new period, Archive, Unarchive, Count in) closing without "Discard your changes?", and a one-off period not being restarted. The early-salary restart rule stays parked for the design owner.

*Note, 2026-12-12:* the early-salary restart rule is settled and built: Pavel picked option A (stories-build decisions, PERIOD-13.5, 10 Dec 2026) and, for a late-entered salary, option C (11 Dec 2026); part 2 of the stories build, Task A2. The design's §6.4 now says so.

*Note, 2026-12-14:* a refund into a "transfers into accounts" budget's account (step 1 plan call 74, MTKR-123). Asked on the batch calls page whether it should count nothing, as built (A), or give back what the spending took (B); **Pavel** picked B: "Yup, looks like making the expenses in the budget smaller is the right thing to do. Maybe we should also be able to split them? If that's hard to do, then not." Built as GAUGE-03.7 and 03.8 (design §4.2); what "split them" means is open in MTKR-305.

*Note, 2026-12-14 (later the same day):* asked whether an income into such an account in a category not marked income should count back as a refund, switch or not (the savings income call), **Pavel** picked A, as built: "Err. All interest is to be explicitly marked as income – there's no distinction between interest, salary or money found on the street – the user may want to use a different category, but app-wise it's all income. Refunds are on categories that aren't marked as income categories." GAUGE-03.8 says so.

---

## Open questions (to settle in the design review)

1. **Transfers between budgets — do budgets behave like accounts?** Pavel's own question: "it feels like we need to add "transfers between budgets"? Do we treat budgets as accounts?! Or how it will work?" Answered in 8.1: envelopes with moves.
2. **"Start new period now / on a specific date":** does the button act on the named period (and so on every budget that uses it), or on the one budget it was pressed on? Answered in 8.3: it asks each time.
3. **Where overspend past a cap goes:** its own destination, separate from the leftover's. Pavel's example: "Max's overspend past the cap goes into the family budget". (The design gives each its own cap and destination, §8.)
4. **TODO, not now:**
   - More rule terms: purchase currency, cash or not, amount range, text in the note (4.3).
   - A daily digest of notifications (7.3).
   - The read-only overlap map is phase 3 (6.1).
