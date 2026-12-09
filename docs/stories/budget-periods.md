# Periods: stories

Prefix: PERIOD
Mined: 2026-12-09 at commit a5e2a9e, from the docs only; not yet checked against the app.
Sources: docs/plans/2026-11-10-budgets-decisions.md (all rounds, 8.2 to 8.11); 2026-11-10-budgets-design.md §4.5, §6, §7, §7.1, §10.1, §10.2, §10.5, §14, §17; 2026-11-14-budgets-data-design.md §1, §2, §6; 2026-11-18-budgets-ux-fixes.md §2, §3, §4, §6; "Calls made" of 2026-11-14-budgets-step1-plan.md, 2026-11-14-budgets-step1-pages-plan.md (with Tasks P2 and P5), 2026-11-14-budgets-step2-plan.md and 2026-11-18-budgets-ux-fixes-plan.md (with "Left for Pavel's call"); 2026-11-24-budgets-calendar-dials-plan.md (skimmed; the Calendar view is GAUGE's); TASKS.md "Budgets (next)"; REQUIREMENTS.md "Budgets" and "Time Periods"; CLAUDE.md "Tags" and "Budgets".

## PERIOD-01 Define a period once and let many budgets use it
The user defines "Payday month" once, picks it in every budget that follows his payday, and has a period dialog that refuses what makes no sense.
Where: the period dialog, opened from a budget's form (phone and PC)

- **PERIOD-01.1** (data) A period is defined once, named, and picked by any number of budgets; changing it changes every budget that uses it. A second named period can serve another person's payday.
  Example: "Payday month" (the 25th) is used by Food, Eating out and Work money; the user moves it to the 24th from this period on; all three budgets follow. "Wife's payday month" (the 10th) is a separate period that other budgets pick.
  Source: budgets-design §6.1; budgets-decisions 3.2 (Pavel: named, shared).
- **PERIOD-01.2** (screen) The dialog of an existing period says how many budgets use it and names them.
  Example: the dialog of "Payday month" reads "Used by 3 budgets: Food, Eating out, Work money".
  Source: budgets-design §6.1 ("its dialog says how many do"); step1-pages-plan Task P5.
- **PERIOD-01.3** (data) With no named period yet, a new budget's form offers "Calendar month" and creates it when the budget is saved. This overrides budgets-design §6.1 ("the app starts with Calendar month").
  Example: on a database with no period, the user opens Add budget, sees Calendar month in the period field, saves Food: the period now exists and Food uses it.
  Source: step1-pages-plan call 12; overrides budgets-design §6.1 and §17.
- **PERIOD-01.4** (screen) The period dialog's kind picker offers eight kinds: every N months, calendar weeks, weeks restarting on the 1st, chains of 7 × N days, every N days, every N years, a date range, and a journey's dates. A budget can also have no period (PERIOD-06.6). Where a choice has several meanings (the three week kinds) the user picks it in a selector preset to a default; there is no cascade of defaults from Settings.
  Example: the user wants "weekly, starting on the 1st of the month" and picks "Weeks restarting on the 1st"; "Calendar weeks" gives Monday-to-Sunday weeks instead.
  Source: step1-pages-plan Task P5 (the kind labels); budgets-decisions 3.3 (all three week kinds), 6.2 (Pavel: a selector preset to a default, no cascade), 1.3.
- **PERIOD-01.5** (screen) A new period of each kind opens with a default: months every 1, on the 1st, no weekend shift; days every 10 from today; calendar weeks every 1 from Monday, not cut at month end; chain every 1 from today; years every 1 from 1 January; a date range of 30 days from today; a journey must be picked.
  Example: today is Sat 14 Nov 2026. A new date range shows 14 Nov – 13 Dec; a new "every N days" period gives 14–23 Nov, then 24 Nov – 3 Dec.
  Source: step1-pages-plan calls 19, 20 and Task P5 (`defaultDefinition`).
- **PERIOD-01.6** (screen) The dialog refuses: an "every" below 1, a day of the month outside 1 to 31, a month outside 1 to 12, a range that ends before it starts, a journey kind with no journey picked, a name left empty, and a salary search with no condition (PERIOD-04.3).
  Example: the user types day 32 for a monthly period and presses Save: the dialog refuses and nothing is saved.
  Source: step1-pages-plan Task P5 (`validatePeriod`); step1-plan call 45 (the engine itself reads an "every" below 1 as 1, which the dialog never saves).
- **PERIOD-01.7** (screen) A refused Save in the period dialog follows the app's one pattern: the first refused field is scrolled into view, focused and marked, and a one-line summary repeats beside the footer buttons.
  Example: the user clears the journey and presses Save: the journey field is marked and focused, and the reason is repeated beside Save.
  Source: ux-fixes §1.5 (the pattern); ux-fixes-plan Interface table (S1 wires the forms; C1 and B11 add the period dialog's own fields).

## PERIOD-02 Count by calendar months, or every N months from a day
The user counts a month from the 1st, or two months, or a quarter, and expects a day that a short month lacks to mean its last day.
Where: the period dialog (phone and PC)

- **PERIOD-02.1** (calc) "Every N months" starts a period on the chosen day of the month, N ≥ 1; the Calendar month is every 1 month on the 1st.
  Example: Calendar month: November 2026 is 1–30 Nov, December is 1–31 Dec. Every 3 months on the 1st from 1 Oct: 1 Oct – 31 Dec, then 1 Jan – 31 Mar.
  Source: budgets-design §6.2; budgets-decisions 1.3 (Pavel: "2-3-4-5-*-monthly").
- **PERIOD-02.2** (calc) A chosen day past the end of a month means that month's last day.
  Example: every month on the 31st, in 2027: 31 Jan – 27 Feb (28 days), 28 Feb – 30 Mar (31 days), then 31 Mar.
  Source: budgets-design §6.2; step1-pages-plan Task P5 (the dialog's hint).
- **PERIOD-02.3** (calc) A month that is 28 or 33 days long because of a weekend shift (PERIOD-03) is not cut short; it is just that month (PERIOD-07.2).
  Example: see PERIOD-03.2.
  Source: budgets-design §6.5.

## PERIOD-03 Pay month from a fixed day, moved off the weekend
The user is paid on the 25th, or on the Friday before when the 25th is a weekend, and wants his month to start then.
Where: the period dialog (phone and PC)

- **PERIOD-03.1** (calc) A fixed start day that falls on a weekend moves to the previous working day (the default), the next working day, or not at all. Public holidays are not known to the app.
  Example: the 25th on Sun 25 Oct 2026: "previous" gives Fri 23 Oct, "next" gives Mon 26 Oct, "none" keeps 25 Oct. The 25th on Sat 25 Jul 2026: previous Fri 24 Jul, next Mon 27 Jul.
  Source: budgets-design §6.2; budgets-decisions 1.3 and "Pavel's remarks after round 2" (the 23rd when the 25th is a Sunday), 7.1 (weekend shift configurable).
- **PERIOD-03.2** (calc) A payday month whose start was moved is as long as it comes out, 28 or 33 days, and is not cut short.
  Example: the 25th with "previous": the month from Fri 25 Sep 2026 runs 25 Sep – 22 Oct (28 days), and the one from Fri 23 Oct runs 23 Oct – 24 Nov (33 days).
  Source: budgets-design §6.5, §6.4 (the payday the weekend moved to Friday 23 Oct runs to 24 Nov).
- **PERIOD-03.3** (calc) Which days are the weekend is configurable (Saturday and Sunday by default).
  Example: weekend set to Friday and Saturday, "previous": the 25th on Fri 25 Sep 2026 moves to Thu 24 Sep.
  Source: budgets-design §6.2; budgets-decisions 7.1.
- **PERIOD-03.4** (calc) A weekend that covers all seven days moves nothing.
  Example: all seven days ticked: the 25th on Sun 25 Oct 2026 stays 25 Oct whatever the shift.
  Source: step1-plan call 45.
- **PERIOD-03.5** (screen) The weekend-day boxes show only while the start moves off a weekend (shift "previous" or "next"); with shift "none" they are hidden.
  Example: the user sets the shift to "none": the weekend-day boxes disappear; "next": they show.
  Source: ux-fixes §6 (`weekend-days-irrelevant`; Pavel: "forms should show only relevant settings"); ux-fixes-plan call 46.
- **PERIOD-03.6** (screen) The weekend shift starts as a derived value: none for a period on the 1st, "previous working day" for any other day, drawn faint until the user picks one. A picked shift has a small reset button that brings the derived one back.
  Example: day 1 shows "none" faint; the user types 25 and the field shows "previous" faint; he picks "next" and a reset button appears; pressing it shows "previous" faint again.
  Source: step1-pages-plan call 19 (overrides budgets-design §6.2's "previous" default for the 1st).

## PERIOD-04 Start the pay month when the salary arrives
The user's payday moves; he wants the month to start on the day the salary actually lands, and to run on while it is late.
Where: the period dialog; a budget's page (phone and PC)

- **PERIOD-04.1** (screen) A monthly period starts either on a fixed day or when the salary arrives; the user picks which in the period dialog.
  Example: "Payday month" set to "the salary": its months begin on the days salaries landed, not on a fixed 25th.
  Source: budgets-decisions 2.4 (Pavel: "When the salary arrives"), "Pavel's remarks after round 2" ("a configurable mode, whether on every 25th – or linking to a transaction").
- **PERIOD-04.2** (calc) The salary is the first transaction that matches the period's salary search within a window around the expected day: 7 days before to 7 days after by default, both counts editable. The period starts on that transaction's day.
  Example: expected day Wed 25 Nov 2026, window 18 Nov – 2 Dec. A salary on Fri 20 Nov and a bonus on Mon 30 Nov both match: the month starts on 20 Nov.
  Source: budgets-design §6.2 (my call; Pavel on 14 Nov: "calendar month and salary search: Good."); step1-pages-plan Task P5 (days before and after); budgets-decisions 8.8.
- **PERIOD-04.3** (screen) The salary search is headed "The salary is the first transaction that matches", and Save is refused while it names no condition, because "any transaction" would start the month at the first purchase near payday.
  Example: the user leaves the salary search on "any transaction" and presses Save: refused with a hint to pick a category, a merchant or an account.
  Source: step1-pages-plan calls 21, 45.
- **PERIOD-04.4** (calc) A salary is found by the day it happened, not by its date override.
  Example: the salary happened Tue 24 Nov 2026 and carries a date override of 1 Dec: the month starts on 24 Nov.
  Source: step1-plan call 5; budgets-design §4.5 (which civil day a moment falls on is TZ's).
- **PERIOD-04.5** (calc) A salary dated ahead of today but inside its window counts as arrived.
  Example: today is Sat 14 Nov 2026, the salary is entered dated Fri 20 Nov (window 18 Nov – 2 Dec): the new month is shown starting 20 Nov, and the running month shows as ending 19 Nov.
  Source: step1-plan call 40.
- **PERIOD-04.6** (calc) While the salary has not come and the window is open, the running period runs on: it ends today once the expected day has passed (or the day before the expected day, when it has not), the next period starts the day after, and later boundaries sit on their expected days, all drawn as estimates.
  Example: expected day Wed 25 Nov 2026, no salary yet, today Sat 28 Nov: the period that began 23 Oct shows ending 28 Nov, and the next one is an estimate starting Sun 29 Nov.
  Source: budgets-design §6.2; budgets-decisions 5.3 (Pavel: "The month runs on"); step1-plan call 6.
- **PERIOD-04.7** (calc) When the salary comes late, the new period starts on its day; when none comes by the end of the window, it starts on the expected day.
  Example: expected 25 Nov, window to 2 Dec. A salary on Tue 1 Dec: the period from 23 Oct is 23 Oct – 30 Nov (39 days) and the next starts 1 Dec. No salary by 3 Dec: the period from 23 Oct is 23 Oct – 24 Nov (33 days) and the next starts 25 Nov.
  Source: budgets-design §6.2, §17 (accepted by Pavel, 14 Nov: "calendar month and salary search: Good."); step1-plan call 6.
- **PERIOD-04.8** (calc) Every past month starts on the salary of its own window; two months whose windows find the same salary make one period, with no gap and no overlap.
  Example: October's salary on Fri 23 Oct, November's on Fri 20 Nov: the periods are 23 Oct – 19 Nov (28 days) and 20 Nov onward.
  Source: budgets-design §6.2 ("Past periods follow the salaries in the history"); step1-plan call 41.
- **PERIOD-04.9** (calc) A salary is matched with the salary search of the period definition saved for that transaction's own day.
  Example: from 1 Dec the search names the category "Wages" instead of "Salary"; a "Salary" transaction on 27 Nov still starts November's month.
  Source: step1-plan call 65.
- **PERIOD-04.10** (data) A tag merge, and the sync repair after one, rewrites the tag in every salary search of every period, and one that "keeps history" gives the search a new version that names the copy too, so salaries tagged with the copy still start the month.
  Example: the user merges the category Pay into Salary; the Payday month's salary search names Salary afterwards and keeps starting months on those transactions.
  Source: CLAUDE.md "Tags" (history tables: a payday month's salary rule); budgets-design §7.2; step1-plan call 60.
- **PERIOD-04.11** (data) An account named in a salary search cannot be deleted; the refusal names the period, and archiving the account stays possible.
  Example: the account "Joint EUR" is named in Payday month's salary rule: Delete is refused.
  Source: step2-plan call 20; the refusal itself is ACCT-11.4.
- **PERIOD-04.12** (calc) [gap] The records do not say whether a weekend shift also moves the expected day around which the salary window sits, or only a fixed-day start.
  Example: the 25th falls on Sun 25 Oct 2026, shift "previous", mode "the salary": whether the window is centred on 25 Oct or on Fri 23 Oct is not in the records.
  Source: budgets-design §6.2 (the shift is listed under the fixed day; the salary bullet says "near the expected day"); ux-fixes-plan call 46 (the weekend boxes show only while the start moves off a weekend).

## PERIOD-05 Count by days, weeks or years
The user wants a ten-day period, a Monday-to-Sunday week, a week that restarts on the 1st, or a year from February.
Where: the period dialog (phone and PC)

- **PERIOD-05.1** (calc) "Every N days" is a chain of N-day periods from a start date; "daily" is every 1 day.
  Example: every 10 days from Sat 14 Nov 2026: 14–23 Nov, 24 Nov – 3 Dec, 4–13 Dec.
  Source: budgets-design §6.2; budgets-decisions 3.2 ("Daily"), 1.3.
- **PERIOD-05.2** (calc) Calendar weeks start on a chosen weekday (Monday by default) and, if the period says so, are cut at the end of each month.
  Example: weeks from Monday, cut at month end: 26–31 Oct 2026 (6 days) and 1 Nov (1 day, a Sunday) instead of 26 Oct – 1 Nov; the week from Mon 30 Nov is cut into 30 Nov (1 day) and 1–6 Dec. A week from Sunday starts 1 Nov, 8 Nov, 15 Nov.
  Source: budgets-design §6.2; budgets-decisions 3.3, 7.1 (any weekday).
- **PERIOD-05.3** (calc) "Weeks restarting on the 1st" are 1–7, 8–14, 15–21, 22–28, and a short 29 to the month's end.
  Example: November 2026: 1–7, 8–14, 15–21, 22–28, and 29–30 Nov (2 days, cut short). February 2027 has four weeks and no short one.
  Source: budgets-decisions 3.3; budgets-design §6.2.
- **PERIOD-05.4** (calc) A chain of 7 × N days counts N-week periods from a start date.
  Example: every 1 week from Wed 4 Nov 2026: 4–10 Nov, 11–17 Nov. Every 2 weeks: 4–17 Nov, 18 Nov – 1 Dec.
  Source: budgets-decisions 3.3; budgets-design §6.2.
- **PERIOD-05.5** (calc) "Every N years" starts on a chosen day and month, 1 January by default.
  Example: every 1 year from 1 Feb: 1 Feb 2026 – 31 Jan 2027, then 1 Feb 2027.
  Source: budgets-design §6.2; budgets-decisions 1.3.
- **PERIOD-05.6** (calc) [gap] A yearly period chosen on 29 February has no rule for years without one.
  Example: every year from 29 Feb: the period of 2027 may start 28 Feb or 1 Mar; the records name a last-day rule only for months.
  Source: budgets-design §6.2 (the last-day rule is stated for months only).

## PERIOD-06 Give a trip or a project its own period, or none
The user budgets a journey by its dates, a one-off range, or a project with no end.
Where: the period dialog; the budget form (phone and PC)

- **PERIOD-06.1** (calc) A date range is one period from its start to its end; a range that ends before it starts gives no period.
  Example: range 1–14 Dec 2026 is one period of 14 days; 14 Dec – 1 Dec gives none.
  Source: budgets-design §6.3; step1-plan call 45.
- **PERIOD-06.2** (calc) A journey period follows the journey's dates as the Tags page has them (typed, or derived from its transactions), and the budgets are worked out again when those dates change.
  Example: the journey "Lisbon" is 5–12 Dec 2026; the budget on it counts 5–12 Dec. The user edits the journey to end on 14 Dec: the period becomes 5–14 Dec.
  Source: step1-plan call 77; budgets-design §6.3; budgets-decisions 8.8 (Pavel: "journey as the period: Good idea").
- **PERIOD-06.3** (calc) A journey with a start but no end makes one open-ended period from its start; a journey with no start makes no period.
  Example: "Lisbon" starts 5 Dec 2026 with no end yet: the period runs from 5 Dec with no end date, and is not cut short.
  Source: step1-plan calls 4, 44.
- **PERIOD-06.4** (data) A tag merge, and the sync repair after one, moves a journey period to the journey it was merged into.
  Example: the journey "Lisbon trip" is merged into "Lisbon": the period that named "Lisbon trip" now names "Lisbon" and keeps its dates.
  Source: step2-plan call 35; CLAUDE.md "Tags".
- **PERIOD-06.5** (screen) [gap] Picking a journey as the period "offers to add it to the rule" in the design; no record shows it built or says what the offer looks like.
  Example: the user picks "Lisbon" as the period for Food: whether the form asks "also count only the Lisbon journey?" is not in the records. Picking it does not add it by itself.
  Source: budgets-design §6.3 (my call), §17; budgets-decisions 8.8 (journey as the period: "Good idea").
- **PERIOD-06.6** (data) A budget can have no period: all time as one period, for a project; an envelope gets "No period" as a derived value the user can change, and picking another kind brings the usual default back unless a period was picked.
  Example: "#renovation: 10,000 € in total" has no period; the user picks "Nothing: an envelope": the period field switches to "No period" faint.
  Source: budgets-design §6.3; ux-fixes §3 (`envelope-leftovers`); ux-fixes-plan call 45.

## PERIOD-07 Know when a period is cut short and what that does to its limit
A weekly budget is cut at the month's end, or a budget starts mid-period, and the user wants to know what the limit becomes.
Where: the Budgets page and a budget's page (phone and PC)

- **PERIOD-07.1** (calc) A period is cut short when the calendar cuts it: the short last week of "weeks restarting on the 1st", a calendar week cut at the month's end, a budget's first period when it starts inside one, and the pieces a period started by hand cuts (PERIOD-08). A budget has no end date; it is archived instead.
  Example: Mon–Sun weeks cut at month end: 26–31 Oct 2026 is a cut-short piece of a 7-day week.
  Source: budgets-design §6.5.
- **PERIOD-07.2** (calc) A payday month of 28 or 33 days, and a period with no end (a journey not ended), are not cut short.
  Example: the 33-day month 23 Oct – 24 Nov keeps its whole limit; a journey with no end keeps its limit whole.
  Source: budgets-design §6.5; step1-plan call 44.
- **PERIOD-07.3** (calc) Per budget, the limit of a cut-short period is prorated by days (the default) or kept whole.
  Example: weekly limit 70.00 €, Mon–Sun weeks cut at month end: 26–31 Oct (6 days) gets 60.00 €, and 1 Nov (1 day) gets 10.00 €; with prorating off both keep 70.00 €.
  Source: budgets-design §6.5; budgets-decisions 3.3 (Pavel: "its limit should be reduced proportionally. Configurable").
- **PERIOD-07.4** (screen) What a cut-short period has available is drawn as a derived value, and its title names the days it is prorated by.
  Example: a calendar-month budget restarted on 18 Nov shows its first piece's limit faint, with the title "Prorated: 17 of 30 days".
  Source: step1-pages-plan call 43; budgets-design §10.1.
- **PERIOD-07.5** (calc) A budget whose own start lies inside a period has a cut-short first period; one that joins a running period as it runs has the whole period (PERIOD-12.1).
  Example: Calendar month, limit 300.00 €, the user types the start Tue 10 Nov 2026: the first period is 10–30 Nov (21 days) and its limit is 210.00 €.
  Source: budgets-design §6.5, §7 ("When a new budget starts").

## PERIOD-08 Start a new period by hand
The user's salary is late, or the month begins differently this time, and he restarts the period for one budget or for every budget that shares it.
Where: a budget's page, "Start a new period now / on a date" (phone and PC)

- **PERIOD-08.1** (screen) A budget's page offers "Start a new period now / on a date", and it asks each time: restart the whole named period (for every budget using it) or only this budget.
  Example: Food's page on Payday month: the dialog offers "Payday month: 8 budgets" or "Only Food". The first writes the start on the period; the second gives Food a start of its own, and the other seven keep the period's own rule.
  Source: budgets-decisions 5.3 (Pavel: "add a button on any budget"), 8.3 (ask each time); budgets-design §6.4; step1-pages-plan Task P3 test.
- **PERIOD-08.2** (calc) The restart acts on the period the budget is on today, whatever period the page shows. "On a date" takes any day from the start of that period on; an earlier day would re-cut closed periods and is allowed only after typing "rewrite history".
  Example: today is Sat 14 Nov 2026 on a calendar-month budget; the page shows October. Start on 20 Nov is accepted; start on 20 Oct is refused until the user types "rewrite history".
  Source: budgets-design §6.4; step1-pages-plan call 47.
- **PERIOD-08.3** (screen) A start needs a period of the budget that holds its day. When none does (a journey outside its dates, a day before the budget's start), the dialog says no period of this budget holds that day as soon as the day is chosen, Start stays refused, and the store refuses it too.
  Example: a budget started on 1 Nov 2026 and a restart picked for 20 Oct: the dialog says no period of this budget holds that day; Start is disabled.
  Source: budgets-design §6.4 (UX fixes Z1, the manager's ruling, 18 Nov); ux-fixes-plan Z1 note in the TASKS UX-fixes entry.
- **PERIOD-08.4** (calc) By default the new period runs to where the period it cuts would have ended, and both pieces are cut short and prorated; the period after goes back to the named period's own rule.
  Example: Calendar month, limit 300.00 €, restarted on Wed 18 Nov 2026: 1–17 Nov (17 of 30 days) has 170.00 € and 18–30 Nov (13 of 30 days) has 130.00 €; December starts as usual.
  Source: budgets-design §6.4; ux-fixes §6 (`new-period-runs-44-days`).
- **PERIOD-08.5** (calc) The other choice, "one full period", runs a whole period from the start, not cut short, and the piece from the day after it to the next regular start is cut short and prorated.
  Example: Calendar month, limit 310.00 €, restarted Wed 18 Nov 2026 with one full period: 18 Nov – 17 Dec (30 days) with 310.00 €, then 18–31 Dec (14 of 31 days) with 140.00 €, then January as usual. A weekly Mon–Sun budget with limit 70.00 € restarted Wed 4 Nov: 4–10 Nov, then 11–15 Nov (5 of 7 days) with 50.00 €, then Mon 16 Nov as usual.
  Source: budgets-design §6.4; ux-fixes-plan calls 36, 37.
- **PERIOD-08.6** (calc) One full period of a month runs to the day before the same day a month later, or to the last day of a month that has no such day; so no one-day period is left.
  Example: Calendar month restarted on Sat 31 Oct 2026 with one full period runs 31 Oct – 30 Nov, and December starts on the 1st.
  Source: budgets-design §6.4.
- **PERIOD-08.7** (calc) A restart on a period's own start runs that period itself: a payday the weekend moved to Friday runs to the day before the next start, and a period on the 31st restarted on its own start runs to the day before the next one.
  Example: payday month from Fri 23 Oct 2026 restarted that day with one full period runs 23 Oct – 24 Nov. A period on the 31st restarted on Sat 31 Oct runs 31 Oct – 29 Nov, and restarted on Mon 30 Nov runs 30 Nov – 30 Dec.
  Source: budgets-design §6.4.
- **PERIOD-08.8** (calc) A restarted week runs 7 days, so a weekly period never turns into a fortnight, and an every-N-days or week chain goes back to its own anchor after the restarted range.
  Example: a 7-day chain anchored on Wed 4 Nov 2026, restarted on Mon 9 Nov with one full period: 9–15 Nov, then 16–17 Nov (cut short), then 18–24 Nov from the chain's own anchor, not a 7-day run counted on from the restart.
  Source: budgets-design §6.4; ux-fixes §6 (Pavel: the real risk is a weekly period turning into a fortnight); ux-fixes-plan calls 36, 62.
- **PERIOD-08.9** (calc) A restart on a regular start changes nothing, and a restart on a day where a settings version starts changes nothing.
  Example: a calendar-month budget restarted on Sun 1 Nov 2026: its periods are the same as before.
  Source: step1-plan calls 42 (as amended), 45.
- **PERIOD-08.10** (screen) Before Start, the dialog shows each resulting period with its dates and its limit, and offers "until this period would have ended" preselected and "one full period".
  Example: for a restart on 18 Nov: "1–17 Nov: 170.00 €; 18–30 Nov: 130.00 €" under the default, "18 Nov – 17 Dec" under one full period.
  Source: ux-fixes §6; ux-fixes-plan call 36.
- **PERIOD-08.11** (calc) A restarted period takes the settings in effect on its first day for its whole length: with one full period, a "this period only" limit for November covers all of 18 Nov – 17 Dec, and a change scheduled for 1 Dec applies from the period after.
  Example: November's limit is 250.00 € "this period only"; restart on 18 Nov with one full period: 18 Nov – 17 Dec is 250.00 €, and a limit change dated 1 Dec starts on 18 Dec.
  Source: budgets-design §6.4; ux-fixes-plan call 38a (accepted by Pavel, 18 Nov).
- **PERIOD-08.12** (screen) A new start offers an Undo toast.
  Example: after "New period started" the user presses Undo; the old periods come back.
  Source: budgets-design §6.4 ("A new start offers Undo"); ux-fixes-plan call 95 (the toast's wording).
- **PERIOD-08.13** (screen) A one-off period (a date range or a journey) is not restarted: the page offers no Start button there, and the store refuses a start in one, telling the user to change its dates in the period instead.
  Example: Lisbon's page (journey 5–12 Dec 2026) shows no "Start a new period"; the dates are changed in the period dialog.
  Source: budgets-design §6.4; ux-fixes-plan calls 36, 100 (accepted by Pavel, 24 Nov).
- **PERIOD-08.14** (screen) A budget's page does not offer "Start a new period" on an archived budget.
  Example: Archived "Old Food": its page lists Unarchive but not Start a new period.
  Source: step1-pages-plan call 40 (left for Pavel's call, unanswered; stands as made).
- **PERIOD-08.15** (data) A restart is stored as a start day on the period (a whole-period restart) or on the budget (its own), and a start made twice on one day keeps one row, the later choice of how long it runs replacing the earlier one; Undo of that second start removes the start.
  Example: the user restarts Payday month on 18 Nov with the default, then again on 18 Nov with one full period: one start is stored, and it runs one full period.
  Source: data-design §6 (`starts`, 15 and 18 Nov notes); step2-plan call 9; ux-fixes-plan call 60.
- **PERIOD-08.16** (data) A start saved before the "how long it runs" choice existed is read as running until the period would have ended; every stored start changes meaning that way, and pieces next to it become cut short and prorated.
  Example: a manual start from 4 Nov stored on 10 Nov with no "runs": it now cuts the period at 4 Nov and the pieces are prorated, which can change past verdicts and carry-over.
  Source: ux-fixes-plan call 40, "Left for Pavel's call" (accepted by Pavel, 18 Nov).
- **PERIOD-08.17** (sync) A whole period's starts live on the period's row and a budget's own on the budget's row; two devices adding a start to the same row before syncing keep only the later save, accepted like any other row edit.
  Example: the phone restarts Payday month on 18 Nov, the laptop on 19 Nov, both offline; after both sync, only one of the two starts remains.
  Source: data-design §1 (the cost, accepted), §6 (my call; whole-row, latest wins).

## PERIOD-09 Look at an earlier or later period
The user steps back to last month to see how it went, or forward to next year's birthday month to set a limit.
Where: the Budgets page and a budget's page (phone and PC)

- **PERIOD-09.1** (screen) The Budgets page shows today by default, with a date to show: step a week or a month back or forward, or pick a date; every budget shows its period that holds that date, and a banner names the date with Back to today.
  Example: today is Sat 14 Nov 2026; a step forward by a month shows 14 Dec: monthly budgets show December, weekly ones the week of 14 Dec.
  Source: budgets-design §10.1, §7.1; budgets-decisions 8.4 (Pavel's question and "Wow, that's even better").
- **PERIOD-09.2** (calc) A month step keeps the day of the month where it can and otherwise clamps to the month's last day.
  Example: from 31 Jan 2027 a step of one month gives 28 Feb 2027.
  Source: step1-pages-plan Task P2 (the `stepDate` test).
- **PERIOD-09.3** (screen) The date shown lives in the page address, so Back returns to the date being looked at; opening Budgets from the navigation shows today, and nothing is kept on the device.
  Example: the user steps to 14 Dec, opens a budget and presses Back: the Budgets page shows 14 Dec again; reopening Budgets from the menu shows today.
  Source: step1-pages-plan call 1; budgets-decisions 8.8 (Pavel: "If that's a UI-only thing, don't make the device remember it."); budgets-design §10.1.
- **PERIOD-09.4** (screen) Opening a budget from its row keeps the date shown, so a row showing December opens that budget's December.
  Example: the Budgets page shows 14 Dec 2026; opening Food shows Food's December period.
  Source: step1-pages-plan call 2.
- **PERIOD-09.5** (screen) A budget's page has Previous and Next to step through its periods, past and future, the same way as the current one; a page off today's period says "Showing" the date with Back to today.
  Example: today is Sat 14 Nov 2026. Food's page on its November period: Previous shows 1–31 Oct. The same page opened on 20 Nov (a day other than today) reads "Showing Nov 20" with Back to today.
  Source: budgets-design §10.2; ux-fixes-plan call 89.
- **PERIOD-09.6** (screen) A recurring budget opened on a date it does not count (before its start, or while archived) keeps its arrows: Previous goes to the latest period before that date, Next to the first one after, and each button is named by its target.
  Example: Food (monthly) was archived from 1 Oct 2026 and unarchived from 1 Dec; opened on 20 Nov, Previous reads "1 Sep – 30 Sep" and Next "1 Dec – 31 Dec".
  Source: budgets-design §10.2 (UX fixes, 18 Nov); ux-fixes §2 (`journey-period-dead-end`, Pavel: maybe drop the arrows on trips); ux-fixes-plan call 3.
- **PERIOD-09.7** (screen) A budget with a one-off period (a date range or a journey) or with no period has one period, so its page shows no arrows; opened on a date outside that period it shows the period with a note of its dates. A one-off with an end never shows the "Showing" banner; a budget with no period keeps it on another date than today.
  Example: Lisbon (journey 5–12 Dec 2026) opened on 20 Dec shows the trip with "Counts only 5 Dec – 12 Dec" and no Previous or Next.
  Source: budgets-design §10.2; ux-fixes §2 and §4; ux-fixes-plan calls 2, 89.
- **PERIOD-09.8** (screen) A period that has ended says so in plain text under its dates.
  Example: Food's October 2026 page reads "This period ended on 31 Oct" (the closed-period labels and numbers are GAUGE's).
  Source: budgets-design §10.2; ux-fixes §2 (`closed-period-labels`, Pavel: "show somewhere in visible font that this budget period has ended").
- **PERIOD-09.9** (calc) No period is stored, past or future: each is computed from the settings in effect then and the transactions that fall in it; only the user's decisions are stored, each from a date.
  Example: next March, never opened, shows a gauge from the settings in effect then; a transaction dated in it needs no stored period.
  Source: budgets-design §7.1; budgets-decisions 8.4 (Pavel: "persist them only when there's a transaction added").
- **PERIOD-09.10** (screen) A future period of a salary-linked month has estimated boundaries at the expected days until the salary arrives, drawn as derived (fainter, its source on hover).
  Example: looking at Jan 2027 on 14 Nov 2026 with Payday month on the salary: its start is shown on the expected 25 Dec (Fri 25 Dec 2026) as an estimate, not a fact.
  Source: budgets-design §7.1; step1-plan call 6.

## PERIOD-10 Change a named period
The user moves his payday from the 25th to the 24th, renames the period, or turns it into something else, without rewriting last year.
Where: the period dialog (phone and PC)

- **PERIOD-10.1** (screen) Renaming a period asks nothing and shows everywhere, past periods included.
  Example: "Payday month" renamed "Pay month": every budget shows the new name at once; no pop-up.
  Source: step1-pages-plan Task P5 (`renamePeriod`); budgets-design §7 (names are not kept per period).
- **PERIOD-10.2** (screen) Saving a changed definition asks from which period it applies: from this period on (the default), from the next, this period only, or all history, the last only after typing "rewrite history" in a second pop-up. The pop-up counts from the period on screen, which can be a future one, and names the named period's own range, never a budget's.
  Example: Food started on 14 Nov 2026 on Calendar month, whose own range is 1–30 Nov: editing Calendar month names "from 1 Nov" in the pop-up, not 14 Nov.
  Source: budgets-decisions 8.2 (Pavel: "this and next ones"; "rewrite history" typed); budgets-design §7, §7.1; step1-pages-plan Task P5.
- **PERIOD-10.3** (calc) A changed definition counts from the period the pop-up names; every earlier day keeps the old definition, the days before the period was made included.
  Example: Payday month day 25, changed to day 24 from the period starting 25 Dec 2026: the months before that stay on the 25th, as does any budget history before the period existed.
  Source: budgets-design §6.1 (final review, 14 Nov); step1-plan call 3.
- **PERIOD-10.4** (calc) When a definition changes from day D, D always starts a period; chains count on from D, and the old period that D cuts and the stretch to the new definition's next start are both cut short and prorated.
  Example: Calendar month changed from 1 Dec 2026 to "every month on the 15th": a period starts 1 Dec and runs to 14 Dec (cut short), then 15 Dec – 14 Jan.
  Source: step1-plan call 2.
- **PERIOD-10.5** (data) A change to a named period's definition writes the changed fields into every later version too, and each later version keeps its other fields; unlike a budget's settings, a later change to the same field does not win.
  Example: Payday month has a version from Jan 2027 with day 24. The user sets the weekend shift to "next" from Dec 2026: the Jan version still has day 24, and also has shift "next".
  Source: step2-plan call 14; step1-pages-plan Task P5 (`definitionChange`).
- **PERIOD-10.6** (data) Changing a period to another kind replaces the whole definition from that period on.
  Example: Payday month changed to "Every N days" from Dec: the Dec version holds only the new kind's fields.
  Source: step1-pages-plan Task P5 (`definitionChange`: another kind takes the new definition).
- **PERIOD-10.7** (sync) A named period syncs as a whole row; two devices editing the same period before syncing keep the later save.
  Example: the phone edits Payday month's day to 24 and the laptop edits its weekend shift; after both sync, only the later save's changes remain.
  Source: data-design §1 (the cost, accepted; a merge entry by entry is a later refinement, not built).
- **PERIOD-10.8** (screen) [gap] Whether the period dialog asks "Discard your changes?" on Escape, the close button or Cancel is not recorded. The five budgets forms got the question on 18 Nov; the records do not name the period dialog among them.
  Example: the user changes the day to 24 and presses Escape: whether the dialog asks or closes and drops the change is not in the records.
  Source: ux-fixes §1.6; ux-fixes-plan call 99 ("the five budgets forms").

## PERIOD-11 Put away a period nobody uses
The user stops using an old named period, such as a second payday month, and wants it out of the list without losing history.
Where: the period dialog's footer (phone and PC)

- **PERIOD-11.1** (data) Periods are never deleted: an unused period is archived, and an archived one is unarchived. The footer has Archive for an unarchived period and Unarchive for an archived one.
  Example: "Wife's payday month" is used by no budget; Archive puts it away; Unarchive brings it back.
  Source: budgets-decisions 8.6 (Pavel: no delete, archive); budgets-design §10.5; step1-pages-plan Task P5.
- **PERIOD-11.2** (data) Archiving a period that budgets still use is refused, naming them, and the dialog stays open.
  Example: archiving Payday month, used by Food, Eating out, Work money, is refused with a message that it is used by those three.
  Source: step1-pages-plan Task P5 (the "used" test); budgets-design §10.5 ("a named period no budget uses any more").
- **PERIOD-11.3** (data) [gap] Whether an archived budget still counts as using a period, so that its period cannot be archived, is not recorded.
  Example: the only budget on "Old trip" is archived; whether Old trip can then be archived is not in the records.
  Source: budgets-design §10.5; step1-pages-plan Task P5 ("a period in use").
- **PERIOD-11.4** (screen) The period's Archive button has the same icon as a budget's Archive button; the wording stays.
  Example: the period dialog's Archive button shows the archive icon like Food's dialog.
  Source: ux-fixes §6 (`two-archive-buttons`, won't fix the wording; Pavel: "Add an icon").

## PERIOD-12 Add a budget to a period that is already running
The user adds a budget to Payday month in the middle of the month and expects it not to restart anyone's month.
Where: the budget form (phone and PC); the form itself is BUDGET's

- **PERIOD-12.1** (calc) A budget that picks an existing named period joins it as it runs: the period is not restarted, and the budget's first period is the whole period, not cut short, so its gauge shows the limit as typed.
  Example: today is Sat 14 Nov 2026; Salad (limit 300.00 €) picks Calendar month: its first period is 1–30 Nov with 300.00 €, and no other budget's period changes.
  Source: budgets-decisions 8.8 (Pavel: "If a budget joins an existing period, do not relaunch it"); budgets-design §7.
- **PERIOD-12.2** (screen) A new budget's start defaults to the start of the picked period's range that holds today, for every kind of period; it is a derived value that follows the picked period until typed over, with a reset "Use the period's start".
  Example: an existing every-14-days period whose current range began on Sat 7 Nov 2026: a new budget's start shows 7 Nov faint.
  Source: budgets-decisions 8.11 (Pavel: "default the start to the start of the current period"), "first-period-prorated"; budgets-design §7; ux-fixes-plan calls 41, 70.
- **PERIOD-12.3** (calc) The start is today only with no period, when no range of the period holds today (a journey not under way), or when the period is made in the same form: a period tied to no calendar (every N days, a chain of 7-day weeks, a date range) takes its own anchor or range start as today.
  Example: the user makes a new "every 14 days" period in the form on Sat 14 Nov 2026: its first range and the budget's start are both 14 Nov.
  Source: budgets-decisions 8.11 (Pavel: "Only the period variants that explicitly require a starting date should by default start today"); ux-fixes §3; ux-fixes-plan call 70 (accepted by Pavel, 18 Nov).

## PERIOD-13 Know which period a dated change belongs to
The user saves a change "from the next period" or for a day, and the app places it on a period start, also when the pay month moves or a period was restarted.
Where: the save pop-up, a budget's page, the period dialog (phone and PC); the pop-up's own choices are BUDGET's

- **PERIOD-13.1** (calc) A settings change applies from the start of its named period nearest to the day it was saved for, the later start on a tie, counting the period's regular starts, salary arrivals and manual starts.
  Example: Calendar month: a change saved for Sat 14 Nov 2026 lands on 1 Nov (13 days from it, against 17 to 1 Dec); one saved for Mon 16 Nov lands on 1 Dec (15 days each way, the later start wins).
  Source: step1-plan call 47.
- **PERIOD-13.2** (calc) A choice that names the next period while its start is only an estimate (a salary awaited) is saved on the expected payday; once the salary comes, early or late, it applies from the period's actual start. Anything dated on another day stays on its day.
  Example: expected payday Wed 25 Nov 2026; the user saves a limit "from the next period" on 14 Nov, the salary lands Fri 20 Nov: the limit applies from 20 Nov. "Stop counting today" saved on 25 Nov stays 25 Nov.
  Source: budgets-design §7.1; step1-plan call 47; step2-plan calls 31, 32, 37–39.
- **PERIOD-13.3** (calc) A manual start never pulls a change back onto itself: a period start of its own that a range started by hand holds goes to the first start after the restart.
  Example: Calendar month restarted on Wed 18 Nov 2026 with one full period; a limit change saved for 1 Dec starts on 18 Dec. Inside that full period, a change dated 2 Dec lands on 18 Nov, one dated 10 Dec on 18 Dec.
  Source: budgets-design §6.4; step1-plan call 47 (note of 18 Nov); ux-fixes-plan call 61.
- **PERIOD-13.4** (screen) On a budget created on or after an expected payday whose salary has not come, "from the next period", "this period only" and "stop at the next" are refused with a message that names both days and the choice to make instead.
  Example: a budget created Thu 26 Nov 2026 with the salary still awaited, expected Wed 25 Nov: "from the next period" is refused, naming both days.
  Source: step2-plan call 34.
- **PERIOD-13.5** (calc) [gap] When a restart is made soon after an early salary, what was saved for the payday is placed off the salary's day, which changes the past; the design owner has not settled which day it should land on.
  Example: payday 25 Nov 2026, salary Fri 20 Nov, a limit "from the next period" saved for 25 Nov, then a whole-period restart on Thu 26 Nov: 20–25 Nov goes back to the old limit, and a budget stopped "at the next period" counts those days again.
  Source: TASKS.md "Budgets (next)" ("For the design owner", parked in the E5 review); budgets-design §6.4 (the last rulings).

## Decided, not built yet

- Journeys and the named periods usable as intervals in reports ("Usable as aggregation intervals"). Source: REQUIREMENTS.md "Time Periods"; TASKS.md "Budgets (next)" (reports, "Later, with analytics").
- A merge of two devices' edits of one named period entry by entry, instead of the later whole row winning. Source: budgets-data-design §1 ("a possible later refinement, not built now").
- An Undo after discarding a form's changes, like the app's other undoable actions (the period dialog included, once PERIOD-10.8 is settled). Source: ux-fixes §1.6; TASKS.md "Budgets (next)" ("Later").

## Declined or undecided

- A weekend shift that also skips public holidays: Pavel picked "When the salary arrives" instead of "Working day and holidays"; the design says the app knows no public holidays. Source: budgets-decisions 2.4; budgets-design §6.2.
- Where a salary that came early leaves what was saved for the payday after a restart: the design owner has not decided (see PERIOD-13.5, which is also a gap). Source: TASKS.md "Budgets (next)" ("For the design owner").
- Whether picking a journey as the period offers to add it to the budget's rule (see PERIOD-06.5, also a gap). Source: budgets-design §6.3.

## Gaps and conflicts

- PERIOD-04.12 [gap] Whether a weekend shift moves the expected day around which the salary window sits.
- PERIOD-05.6 [gap] A yearly period on 29 February in a year without one.
- PERIOD-06.5 [gap] Picking a journey as the period "offers to add it to the rule": not shown built.
- PERIOD-10.8 [gap] Whether the period dialog asks "Discard your changes?".
- PERIOD-11.3 [gap] Whether an archived budget keeps its period "in use".
- PERIOD-13.5 [gap] Where a payday-dated change lands after an early salary and a later restart.

## Boundary notes

- Which day, and so which period, a transaction falls in (the civil date, the counting date, the date override) is TZ's; PERIOD-04.4 only says a salary is found by the day it happened.
- The save pop-up's four choices and the budget's own history are BUDGET's; PERIOD-10 and PERIOD-13 say only how a period's starts decide where a change lands. BUDGET may also state the nearest-start rule (PERIOD-13.1) and the new budget's start (PERIOD-12), which are about periods.
- Prorating switches, the gauge's words for a closed or running period, and the Calendar and Dials views (which draw each period as a bar) are GAUGE's; PERIOD-07.3 and PERIOD-09.8 state only the period side.
- A period's start in a pile's carry-over, a move's "period date" and a spread over periods are PILE's.
- The budget form's own start field, "from when" for a new budget's group place and the Archive choices are BUDGET's; PERIOD-12 holds only the period side.
- A payday month's salary rule is edited with the rule editor, which is BUDGET's; PERIOD-04.10 and PERIOD-04.11 cover only what tag merges and account deletes do to it (the refusal wording is ACCT-11.4, tag merges TAGS).
- The date field's short label ("12 Nov") and the setting for dates without a year are CONF's.
