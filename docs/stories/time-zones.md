# Time zones and days: stories

Prefix: TZ
Mined: 2026-12-09 at commit a5e2a9e from the docs; compared with the tests and the code on 2026-12-10 (docs/stories/coverage/time-zones.md). Rules sourced to the app say so in Source.
Sources: docs/plans/2026-12-09-testing-design.md §1 (Pavel's words asking for this area); CLAUDE.md "Two kinds of timestamps", "Primary keys", "Sync tables" (`transaction_at_source`), "Cached (derived) columns", Workflow (`dateOnly.ts`); REQUIREMENTS.md "Transactions", "Time Periods"; docs/plans/2026-10-28-transactions-list-design.md §3, §4, §6, §7, §8, §14 (with "Refresh (round 2)"); docs/plans/2026-11-01-transaction-dialog-design.md §6.6–§6.8, §12; docs/plans/2026-11-01-transaction-dialog-plan.md Review Focus, Tasks 3, 4, 16; docs/plans/2026-11-01-transaction-dialog-ux-changes.md; docs/plans/2026-10-26-category-vs-tag-decisions.md §2.7; docs/plans/2026-10-26-tags-and-categories-plan.md Task A3; docs/plans/2026-10-27-tags-page-design.md §3; docs/ideas/2026-10-28-tags-accounts-ideas.md (Pavel's decisions, item 7); docs/plans/2026-11-29-balance-corrections-design.md §1, §3, §8, "Calls made"; docs/plans/2026-11-10-budgets-decisions.md 6.3; docs/plans/2026-11-10-budgets-design.md §4.4–§4.7, §6.2–§6.4, §7.1, §10.2, §11; docs/plans/2026-11-14-budgets-data-design.md §6; docs/plans/2026-11-14-budgets-step1-plan.md (Global constraints, Review focus, Tasks 2, 9); docs/plans/2026-11-14-budgets-step1-pages-plan.md Task P3; docs/plans/2026-11-18-budgets-ux-fixes-plan.md Task B7; docs/plans/2026-10-25-exchange-rates-decisions.md (rules 5–7, "Transactions"); docs/plans/2026-11-28-import-decisions.md (samples, 4.1, R1.26–R1.28, C1–C3, the 2026-12-09 retro answers); docs/plans/2026-11-28-import-design.md §6.6, §7.1, §7.2, §8.1, §8.2, §9.3, §11.4, §16, §17; docs/plans/2026-11-28-import-engine-plan.md Tasks 11, 14, 15, 17 and calls 26, 87, 111, 125, 142, 175, 176, 185, 306, 455–459; docs/plans/2026-11-28-import-page-plan.md calls 25, 49, 100, 114; docs/import-map.md "Rows with a date only"; build records `.superpowers/sdd/2026-11-28-import/calls-wave6-night.md` (call 12), `calls-wave7.md` (P5 call 9) and `progress.md` (T13, P2, P11a); docs/scenarios/2026-05-22-database-sync-scenarios.md "Conflict resolution", §2.1; docs/plans/2026-05-20-database-schema-plan.md (timestamps); TASKS.md Done "Transactions list", "Pavel's answers on the refresh (2026-10-30)", "Transaction dialog", "Balance corrections", "Places, journeys, renames and link dropdowns", and To Do "CRUD UI", "Budgets (next)", "Import".

## TZ-01 Record a purchase at the time it happened, where I am
The user pays at a till, at home or abroad, and records it on the spot; later, the day and time must still be the ones on the receipt.
Where: the transaction dialog (phone and PC)

- **TZ-01.1** (data) A new transaction stores its moment as the wall-clock date and time at the device's clock together with the device's own zone: the IANA name and the offset in force then, unless another zone is picked in the When field (TZ-01.3, TZ-01.5).
  Example: the phone is set to Asia/Tbilisi (UTC+4). At the airport the user opens the dialog at 01:00:12 on 15 Jan 2026 and saves a sandwich of 18.00 GEL: it is stored as 01:00:12 on 15 Jan, +04:00, Asia/Tbilisi (21:00:12 UTC on 14 Jan), and shows 01:00 under 15 Jan.
  Source: transaction-dialog-design §6.6 ("Date and time, the local time at the place; the zone is the phone's"); TASKS To Do "CRUD UI", built with the dialog ("date, time (the phone's zone) and accounted-for"); CLAUDE.md "Two kinds of timestamps"; agrees with Pavel, testing-design §1 ("it should be still accounted for 1:00 local time … I was in Tbilisi at that moment"). See also TXN-10.1 for the dialog.
- **TZ-01.2** (data) A new transaction's moment starts as the moment the dialog opened, seconds included, and stays so until a date or time is typed; a typed date and time are read in the device's zone.
  Example: opened at 01:00:12 and saved at 01:02 without touching the time, the sandwich keeps 01:00:12. On the same phone, typing 14 Jan and 23:50 stores 23:50:00 on 14 Jan, +04:00, Asia/Tbilisi.
  Source: transaction-dialog-design §6.6 ("both start as the moment the dialog opened"); transaction-dialog-ux-changes (round 1: "'now' as the moment the dialog opened"); transaction-dialog-plan Task 4 (`toCreate`: the opening moment with its seconds while untyped, else the typed day and time in the draft's zone).
- **TZ-01.3** (data) The zone of a new transaction starts as the device's, and the When field's zone picker (TXN-10.12) can change it; the place, matched from the position or picked by hand, never sets the zone. With the time left as "now", a zone picked keeps the moment the dialog opened and shows its clock there.
  Example: a laptop left on Europe/Berlin is used in Tbilisi; a purchase at 19:00 by its clock, at the place "Dry Bridge Market" matched from the position, is stored at 19:00 with Europe/Berlin. With Tbilisi picked and the time left as "now", it is stored at 22:00 with Asia/Tbilisi, the same instant, source `now`.
  Source: transaction-dialog-design §6.6, §6.7 (the position fills the place); tags-accounts-ideas, Pavel's decisions on the must-haves (2026-10-28: "7 — reworked: no currency or zone per location (the zone comes from the phone)"); Pavel, 2026-12-10 (decisions record, TZ-01.5: pick C, "we need a TZ picker"); stories-build-design §8.2; app (2026-12-11): `src/components/transactions/dialog/WhenField.vue:196`; `src/transactions/draft.ts:459` (`setZone`), `:680` (now in the zone picked).
- **TZ-01.4** (data) A new transaction records where its time came from: `now` while its moment was left as the dialog opened, `typed` once a date or time was typed. The import uses it (TZ-12.7), and the review names it beside a candidate row ("typed by you" or "time typed as now").
  Example: the sandwich saved without touching the time is stored with the source `now`; a coffee whose time was typed as 08:15 is stored with `typed`.
  Source: import-design §6.6 (Pavel, 2026-11-29: "Just a flag to the transactions?"; the values confirmed in round 2); CLAUDE.md "Sync tables" (`transaction_at_source`); import-page-plan Task P5 (the candidate rows' words).
- **TZ-01.5** (data) A purchase typed later from another zone takes the zone the user picks in the When field: the date and time typed keep their digits in the zone picked, and its instant follows them. With no zone picked it is saved in the device's zone at the time of typing.
  Example: back in Berlin on 16 Jan, the user types the sandwich as 15 Jan, 01:00 and picks Tbilisi. It is stored as 01:00 Asia/Tbilisi (21:00 UTC on 14 Jan), shows 01:00 under 15 Jan, sorts below a 02:30 purchase made later at the gate, and the bank's line at 22:00 on 14 Jan (Berlin time, 21:00 UTC) matches it. Left in Berlin's zone it would be 3 hours later as an instant.
  Source: transaction-dialog-design §6.6; tags-accounts-ideas, Pavel's decisions on the must-haves (7) and item 7 ("When"); testing-design §1 (Pavel, 2026-12-09: the sandwich "should be still accounted for 1:00 local time … I was in Tbilisi at that moment"); Pavel, 2026-12-10 (decisions record, TZ-01.5: pick C, "Yeah, we need a TZ picker."); stories-build-design §8.2; app (2026-12-11): `src/transactions/draft.ts:459` (`setZone`); `src/components/transactions/dialog/WhenField.vue:196`.
- **TZ-01.6** (screen) A date after today can be typed; the transaction is then a future one (TZ-04.3). See also TXN-10.3.
  Example: on 9 Dec the user records a concert ticket dated 20 Dec at 19:30: Save takes it, and the row sits in the future block above Today.
  Source: transaction-dialog-design §6.6 ("Future dates are allowed").

## TZ-02 See an entry at the time and on the day it happened there
The user reads the list anywhere, later, and sees each entry on the day and at the time of the receipt, not converted into the zone the device is in now.
Where: the Transactions page, a budget's list of rows (phone and PC)

- **TZ-02.1** (calc) A transaction's day is the calendar date of its wall clock at the place where it was saved (the date of its date override when it has one, TZ-06), never the date in the device's zone or in UTC.
  Example: the sandwich at 01:00 on 15 Jan in Tbilisi (21:00 UTC on 14 Jan) sits under 15 Jan on a phone in Berlin, where it was then 22:00 on 14 Jan.
  Source: transactions-list-design §3 ("both as the local calendar date at the place (what the receipt says)"); budgets-design §4.5; agrees with Pavel, testing-design §1 ("not at 22:00 at Berlin time on 14th").
- **TZ-02.2** (screen) A row shows the time of day at its place as saved, never converted into the device's zone; hover or focus names the zone when it differs from the device's: a place's by its IANA name, a fixed offset by its offset ("UTC+3", never `Etc/GMT-3`).
  Example: on a laptop in Berlin the sandwich reads 01:00, not 22:00, and hovering its time names Tbilisi's zone. A Berlin coffee at 08:15 on the same laptop names no zone.
  Source: transactions-list-design §4 (Time: "the time of day at the place"; the zone on hover is "my call"); transaction-dialog-plan Task 3 (`wallOf`: "read from `local`, never converted"); agrees with Pavel, testing-design §1; stories-build-design §8.2 (a zone picked as "UTC+3"); app (2026-12-11): `src/format/zoneName.ts:82` (`zoneTitle`), used by `TransactionRow.vue`, `TransactionRowCompact.vue` and `CorrectionRow.vue`.

## TZ-03 Fix the time of an entry saved in another zone
The user edits an entry made on a trip, on a device now set to another zone, and the entry must stay where it happened.
Where: the transaction dialog in edit mode (phone and PC)

- **TZ-03.1** (screen) An edited transaction opens with its stored date, time and zone; the When field's zone picker shows the saved zone as typed, named with the offset of the time shown: "<city> time (UTC±h)", or "UTC+3 time" for a fixed offset.
  Example: the sandwich opened on a laptop in Berlin shows 15 Jan, 01:00 and "Tbilisi time (UTC+4)" in its zone picker. The Berlin coffee opened there shows "Berlin time (UTC+1)".
  Source: transaction-dialog-design §6.6 (edit mode), §12 "When" ("An edit saved in another zone names it: 'Tbilisi time (UTC+4), kept as saved'"); transaction-dialog-plan Task 16; stories-build-design §8.2 (the picker names the zone, and the note "kept as saved" went); app (2026-12-11): `src/components/transactions/dialog/WhenField.vue:196`.
- **TZ-03.2** (data) Editing keeps the stored zone unless another is picked: a changed date or time is read in the transaction's own zone, not the device's. Another zone picked keeps a typed (or unknown) wall clock, to the second, and moves the instant; a wall clock the new zone skips takes the offset TZ-14.2 gives. What it does to the source: TZ-03.3.
  Example: on the Berlin laptop the sandwich's time is changed from 01:00 to 01:20: it is stored as 01:20 on 15 Jan, +04:00, Asia/Tbilisi (21:20 UTC on 14 Jan), and stays under 15 Jan. A coffee typed as 14:30:00 on 26 Oct in Tbilisi and moved to Europe/Berlin is stored as 14:30:00 +01:00, three hours later as an instant.
  Source: transaction-dialog-design §6.6 ("In edit mode the stored local time and zone are shown and kept"); transaction-dialog-plan Task 4 (`toPatch`); stories-build-design §8.2 ("On an edit, picking another zone keeps the typed wall clock and moves the instant"); ruling C4 (2026-12-10, part 2 plan Task Z2); app (2026-12-11): `src/transactions/draft.ts:930` (`editedTime`).
- **TZ-03.3** (data) Saving an edit that changes nothing writes nothing, on a device in any zone. An edit that changes the wall clock by typing marks the time `typed`. A zone picked keeps a `now`, `bank` or `receipt` time's instant and source (its day and time shown follow the new zone), keeps a typed (or unknown) wall clock and marks it `typed`, and keeps a date only's day, at noon in the new zone, as `date`. An edit that changes only the zone is saved; one that leaves the time and zone alone keeps its source.
  Example: the sandwich (source `now`) opened on the Berlin laptop and saved untouched keeps its row and timestamps as they were. Changing its category keeps `now`; changing 01:00 to 01:20 makes it `typed`. A bank line of 22:30:05 on 26 Oct (Berlin time) moved to Tbilisi becomes 01:30:05 on 27 Oct there and stays `bank`; a direct debit with a date only on 26 Oct moved to New York is stored at noon on 26 Oct in New York, `date`.
  Source: transaction-dialog-plan Review Focus 2 ("a row from another zone" round-trips to an empty patch); import-engine-plan call 26 (its note of 2026-12-11); CLAUDE.md "Sync tables" (`transaction_at_source`); ruling C4 (2026-12-10, part 2 plan Task Z2, "The save path"; Pavel told, answers.md "picker-edit-keeps"); stories-build-design §8.2 (note of 2026-12-10); app (2026-12-11): `src/transactions/draft.ts:930` (`editedTime`).
- **TZ-03.4** (screen) The edit's title shows the saved date and time at the place, not the device's.
  Example: on the Berlin laptop the sandwich's dialog is titled "Edit expense" with "Thu, 15 Jan, 01:00" under it.
  Source: transaction-dialog-design §12 "Titles (UX2, UX18)" ("the saved date and time under it").

## TZ-04 Know what is today's and what is still to come
The user wants today's entries named as today's, later ones set apart, and balances "up to today" to mean today where the device is.
Where: the Transactions page, the Accounts page (phone and PC)

- **TZ-04.1** (calc) On the Transactions and Accounts pages, "today" is the device's date: it moves at the device's midnight and when the page is shown again, and the list then reloads and opens at today (or at the day of a jump). Day headers name today and the day before "Today" and "Yesterday".
  Example: a PC tab in Berlin stays open over midnight: at 00:00 on 10 Dec the header of 10 Dec reads "Today", 9 Dec reads "Yesterday", and the list reopens at 10 Dec.
  Source: transactions-list-design §14 "Refresh (round 2)", calls table ("`today` / `now` are re-read at local midnight and on `visibilitychange`; a new date reloads the list and reopens it at today"), CP 2 ("Today" and "Yesterday"); TASKS Done "Pavel's answers on the refresh (2026-10-30)" ("'today' moves at midnight and when the page is shown again").
- **TZ-04.2** (calc) Days after today, whether a row happens then or is accounted for then, fold into the "Future transactions · N" bar above Today. See also TXLIST-05.2.
  Example: today is 9 Dec. A ticket dated 20 Dec and rent paid on 9 Dec but accounted for 1 Jan both sit behind "Future transactions · 2"; a coffee at 08:15 on 9 Dec sits under Today.
  Source: TASKS Done "Transactions list" ("days after today (future dates, date overrides) folded into the Later bar"); transactions-list-design §3 (Opening position), §14 CP 3 and 7I.
- **TZ-04.3** (screen) A transaction whose real moment is after now is drawn at 85 % opacity; one that has happened but is accounted for a later day is drawn in full. See also TXLIST-05.1.
  Example: at 10:00 on 9 Dec, a train ticket for 18:00 today is faint; the rent paid at 09:12 today and accounted for 1 Jan is in full, in the future block.
  Source: transactions-list-design §3 ("Not yet happened").
- **TZ-04.4** (screen) A row with a date only and dated today counts as happened all day, though its stored time is noon.
  Example: at 08:00 on 9 Dec a date-only row of 9 Dec is drawn in full, not faint.
  Source: import-engine-plan call 459; import-map "Rows with a date only" (`notYetHappened` compares such a row by its day).
- **TZ-04.5** (calc) Under "Up to today", a balance leaves out the legs dated after today by the day each happened at its place; a date override does not move a leg in or out.
  Example: on 29 Nov, rent of −800.00 € paid on 28 Nov and accounted for 1 Dec counts in Revolut EUR's "Up to today" balance; an expense of −40.00 € dated 2 Dec does not.
  Source: transactions-list-design §14 "The Balances setting" (Pavel, 2026-10-30; `sumsAfter`, "by the day each happened where it happened"); CLAUDE.md "Cached (derived) columns".
- **TZ-04.6** (calc) A row from a place ahead of the device's zone can be dated after the device's today although it has happened: it then sits in the future block, drawn in full, and "Up to today" balances leave it out until the device's own date reaches its day.
  Example: Pavel's phone in Tbilisi records the sandwich (−6.00 € from Joint EUR) at 01:00 on 15 Jan (21:00 UTC on 14 Jan). His wife's laptop in Berlin syncs at 22:30 on 14 Jan (21:30 UTC): there the row sits under 15 Jan behind "Future transactions", in full, and her "Up to today" balance of Joint EUR leaves the 6.00 € out until Berlin's midnight. The phone, already on 15 Jan, counts it at once.
  Source: derived from statements, not stated as one: transactions-list-design §3 (the day at the place; "Not yet happened" by the real moment), §14 calls table (today re-read at local midnight), CP 3 / 7I (days after today fold), "The Balances setting" ("by the day each happened where it happened"). Pavel's wish that the data not depend on "what timezone I … currently am" (testing-design §1) is not met here. App today (2026-12-10): an ahead-zone row that has already happened sits in the Future bar in full, is left out of "Up to today" and is booked for later in budgets until the device's own midnight, `src/db/balances.ts:182`; `src/budgets/engine.ts:910-911`. On the calls page of 2026-12-09. Pavel's answer A of 2026-12-10 (stories-build-decisions, "TZ-04.6, TZ-04.7"): "today" is the device's date, kept as built; stories-build-design §1d.
- **TZ-04.7** (calc) Everywhere in the app "today" is the device's date, and an open page's "today" moves at the device's midnight (and when the page is shown again): the budgets' "spent so far" against "booked for later", the Budgets page's date shown, the current journey (the Journeys tab's bar included), "End journey" and "Continue journey", and "Start a new period now".
  Example: a phone in Tbilisi at 01:30 on 15 Jan (22:30 on 14 Jan in Berlin) shows a monthly budget: a row dated 15 Jan is spent so far, because the phone's date is 15 Jan. With the Journeys tab open at 23:59 on the last day of "Lisbon" and a journey "Porto" starting the next day, at 00:01 the bar shows "Porto" without a reload.
  Source: Pavel's answer A of 2026-12-10 (stories-build-decisions, "TZ-04.6, TZ-04.7"); stories-build-design §2.1 (2026-12-10); app (2026-12-10): `src/views/TagsView.vue` (`useToday`). Earlier records: budgets-design §4.6, §10.1, §11 ("dated up to today"); budgets-step1-plan Task 9 ("spent = counting date ≤ today"); budgets-step1-pages-plan Task P3 (`shownDate` defaults to today); TASKS Done "Places, journeys, renames and link dropdowns" ("under way today"); none names a zone or midnight. Closest: transaction-dialog-plan Task 7 consumes `useToday` (the device's date, re-read at midnight, transactions-list-design §14) beside `currentJourney`. The default day of End and Continue journey is read at the click (`src/db/repositories/TagsRepository.ts:428,471`).

## TZ-05 Read the list in order when entries come from different zones
The user reads the list day by day; entries made in different zones must stay grouped under their days, and a statement must still match the bank's order.
Where: the Transactions page, all accounts and one account's statement (phone and PC)

- **TZ-05.1** (calc) The all-accounts list sorts by the day (the override's, else the day at the place), newest first, then by the moment as an instant, newest first, then by id. The day comes first, so an earlier instant can sit higher on a later day.
  Example: a Berlin dinner at 23:00 on 26 Jan (22:00 UTC) and a Tbilisi taxi at 01:00 on 27 Jan (21:00 UTC on 26 Jan): the taxi sits under 27 Jan, above the dinner under 26 Jan, though it was an hour earlier.
  Source: transactions-list-design §3 ("Order", my call from the review: "ordering by the moment alone could put a Berlin 23:00 on the 26th above a Tbilisi 01:00 on the 27th … and break the day groups").
- **TZ-05.2** (calc) Within a day, rows go by instant, not by the clock they show, so rows from different zones can read out of order.
  Example: under 15 Jan, his wife's coffee at 00:30 in Berlin (23:30 UTC on 14 Jan) shows above Pavel's sandwich at 01:00 in Tbilisi (21:00 UTC on 14 Jan): 00:30 reads above 01:00.
  Source: transactions-list-design §3 ("within a day, newest first by the moment"); CLAUDE.md "Two kinds of timestamps" ("Never sort or compare `_local` values as text").
- **TZ-05.3** (calc) One account's statement sorts by the day each row happened at its place (date overrides ignored), then the instant, then the id, and its running balance walks that order, so the newest row's balance equals the Accounts page's.
  Example: Joint EUR holds 100.00 € before a Berlin expense of −10.00 € at 23:00 on 26 Jan and a Tbilisi expense of −5.00 € at 01:00 on 27 Jan. The statement shows the 27 Jan row with a balance of 85.00 € above the 26 Jan row with 90.00 €. Walking by instant instead would have given the Berlin row 85.00 €.
  Source: transactions-list-design §3 (With one account selected), §6, §14 "Fixed after the final review" (`accountLegs` sorts by day, moment, id).
- **TZ-05.4** (calc) Rows at the same moment go by id, so they keep one order, the same on every device.
  Example: two rows with a date only on 9 Dec, both stored at noon, show in the same order on the phone and on the laptop, before and after a sync.
  Source: import-decisions, 2026-12-09 retro (engine call 188; Pavel: "Maybe using primary key, to keep it stable?"; the answer: "rows sort by moment, then id"); import-map "Rows with a date only"; CLAUDE.md "Primary keys".
- **TZ-05.5** (calc) A transfer is one transaction with one moment and zone: both accounts' statements show it on the same day at the same time.
  Example: an ATM withdrawal at 01:00 on 15 Jan in Tbilisi, from Revolut EUR into Cash GEL: Revolut EUR's statement and Cash GEL's statement both list it under 15 Jan at 01:00.
  Source: REQUIREMENTS "Transactions" (a transfer is one transaction between accounts); CLAUDE.md "Two kinds of timestamps" (one `transaction_at_local` / `_zone` per transaction); transactions-list-design §3.

## TZ-06 Account a transaction to another day
The user pays rent on the 28th for the next month, or buys tickets in December for a January trip, and wants it counted on the day it belongs to.
Where: the transaction dialog ("Accounted for another day"); the Transactions page (phone and PC)

- **TZ-06.1** (data) "Accounted for another day" stores a day, at the transaction's own wall time and in its own zone, as they are when the day is set; an empty one means none. Only its day is read. A later edit of the time or of the zone (TZ-03.2) leaves it as it was while its day stays: the day it is accounted for does not change.
  Example: rent paid at 09:12 on 28 Oct in Europe/Berlin, accounted for 1 Nov, stores its override as 09:12 on 1 Nov, Europe/Berlin. Removing the day leaves no override. Moved to Asia/Tbilisi later, the rent keeps its override at 09:12 on 1 Nov, Europe/Berlin, and is still accounted for 1 Nov.
  Source: transaction-dialog-design §6.6, §11, §12 "When" ("An 'accounted for' day is stored at the transaction's wall time, in its zone (§11). An empty one means none."); REQUIREMENTS "Transactions" (date override). See also TXLIST-04.1 and TXLIST-04.3 for how a list draws it; stories-build part 2 review of Z2 (2026-12-11, M3: a zone-only edit leaves the override; every reader takes its day from its text). app (2026-12-11): `src/transactions/draft.ts:1181` (`editPatch` writes the override only when its day changes).
- **TZ-06.2** (screen) In the all-accounts list a row sits under its override's day, marked before its description with the day it happened ("📅 paid 28 Oct"), and that day's header adds it to its totals. See also TXLIST-04.3.
  Example: the rent of −800.00 € sits under 1 Nov with "📅 paid 28 Oct · rent", and 1 Nov's header counts it as spent; 28 Oct's header does not.
  Source: transactions-list-design §3 ("Which day", "Override marker"), §7 ("Day headers follow the filters"), §8.
- **TZ-06.3** (screen) In one account's statement the override is ignored: the row sits under the day it happened, marked with the day it counts for ("📅 accounted for 1 Nov"). See also TXLIST-04.3.
  Example: with only Revolut EUR picked, the rent sits under 28 Oct with "📅 accounted for 1 Nov · rent", in the bank's order.
  Source: transactions-list-design §3 ("With one account selected", "Override marker"; Pavel: not "booked").

## TZ-07 See a purchase in the budget period of the day it happened there
The user wants budgets to count each purchase on the day of the receipt, in the place's own calendar, and to respect a day he moved it to.
Where: the Budgets page and a budget's page (phone and PC)

- **TZ-07.1** (calc) A budget counts a transaction by its counting date, the calendar date in the transaction's own zone, never a date taken from a UTC instant or the device's zone.
  Example: a budget on weeks that restart on the 1st (8–14 Jan, 15–21 Jan): the sandwich at 01:00 on 15 Jan in Tbilisi (22:00 on 14 Jan in Berlin) counts in 15–21 Jan, under the day header 15 Jan of the budget's list, on every device.
  Source: budgets-design §4.5 ("The date is the civil date in the transaction's own zone … never taken from a `_utc` instant"), §6.2; budgets-step1-plan "Global constraints"; agrees with Pavel, testing-design §1 ("budgets should show my expenditure on the 15th day of the month, not on 14th").
- **TZ-07.2** (calc) A period's edges are calendar days in each transaction's own zone, so of two purchases near midnight the earlier instant can fall in the later period.
  Example: a calendar-month budget: a purchase at 23:30 on 31 Jan in Berlin (22:30 UTC) counts in January; one at 00:30 on 1 Feb in Tbilisi (20:30 UTC on 31 Jan) counts in February.
  Source: budgets-design §4.5, §15 ("Civil dates for periods, never `_utc`").
- **TZ-07.3** (calc) By default the counting date is the date override's day when there is one, else the day it happened; a budget can be switched to "always the day it happened".
  Example: rent of 800.00 € paid on 28 Oct and accounted for 1 Nov counts in November in a calendar-month budget by default, and in October in one switched to "always the day it happened".
  Source: budgets-design §4.5; budgets-decisions 6.3 (Pavel picked "Which date counts" as configurable, default the accounted-for date); budgets-step1-plan Task 2 (`countingDate`); agrees with Pavel, testing-design §1 ("if there's an override, it should respect the override, not the natural order of things").
- **TZ-07.4** (calc) What a period counts with a counting date up to today is spent so far; with a counting date after today it is booked for later (unless the budget turns later-dated rows off). See also GAUGE-07.1.
  Example: on 28 Nov, the rent paid that day and accounted for 1 Dec is booked for later in December's period and absent from November's; on 1 Dec it becomes spent so far.
  Source: budgets-design §4.6, §11 (Spent so far, Booked for later); budgets-step1-plan Task 9 ("spent = counting date ≤ today, booked = later").
- **TZ-07.5** (calc) A converted amount uses the rate of the day the transaction happened, even when its date override puts it in another period.
  Example: a EUR budget counts an 80.00 GEL hotel paid on 28 Oct and accounted for 1 Nov in November, converted at 28 Oct's rate of 1 EUR = 3.20 GEL: ≈ 25.00 €.
  Source: budgets-design §4.4; budgets-step1-plan "Review focus" 1 ("counts an overridden row in its override's period at the rate of the day it happened"); exchange-rates-decisions rule 6.
- **TZ-07.6** (calc) A payday month that starts with the salary starts on the day the salary happened, not on its override's day.
  Example: a period expecting the salary on the 25th: the salary of +3,000.00 € arrives on Fri 23 Oct and is accounted for 1 Nov; the new period starts on 23 Oct.
  Source: budgets-step1-plan Task 9 ("salary days: the days transactions matching the period's salary rule happened, by `happenedOn`"); budgets-design §6.2.
- **TZ-07.7** (calc) A period started by hand on a day begins at the start of that calendar day: every transaction whose counting date is that day or later, in its own zone, is in the new period.
  Example: a calendar month restarted on 18 Nov: a purchase at 23:30 on 17 Nov in Berlin (22:30 UTC) stays in 1–17 Nov; one at 00:20 on 18 Nov in Tbilisi (20:20 UTC on 17 Nov) is in the new period.
  Source: budgets-design §6.4, §4.5; budgets-data-design §6 (`starts` as days, 'YYYY-MM-DD').
- **TZ-07.8** (calc) Counting a transaction in, or leaving it out, changes neither its day nor its period: "Count a transaction in…" offers the transactions whose counting date lies in the period shown, and one counted in or left out stays in that period.
  Example: on Food's November page, "Count a transaction in…" offers a −40.00 € hardware-store purchase of 12 Nov, not one of 3 Dec. Counted in, it counts in November; a row left out stays in November's list, marked "left out".
  Source: budgets-design §4.7, §10.2; budgets-data-design §6 (`budget_overrides`: budget, transaction, `in` or `out`); budgets-step1-pages-plan Task P3 (`countInCandidates`: "counting date in the shown period").
- **TZ-07.9** (screen) A budget's page lists the counted rows under day headers by counting date: by the accounted day for a budget that counts by it, else by the day each happened.
  Example: a grocery shop of 30.00 € paid on 31 Oct and accounted for 1 Nov shows under 1 Nov in November's list of a budget counting by the accounted day, and under 31 Oct in October's list of one switched to "always the day it happened".
  Source: budgets-design §10.2 ("under plain day headers by counting date"); budgets-ux-fixes-plan Task B7 (`order` is `'effective'` when the budget counts by the accounted day, else `'transaction_at'`).

## TZ-08 Convert at the rate of the day it happened there
The user sees amounts in the base currency, and each one must use the rate of the day the money changed hands at that place.
Where: the Transactions page, the transaction dialog, budgets (phone and PC)

- **TZ-08.1** (calc) A transaction converts at the applied rate of the day it happened at its place: never its override's day, never today's (for a day up to today).
  Example: base EUR; the sandwich paid as 18.00 GEL at 01:00 on 15 Jan in Tbilisi shows ≈ 6.00 € at 15 Jan's rate of 1 EUR = 3.00 GEL, not ≈ 5.71 € at 14 Jan's 3.15 GEL, though it was 14 Jan in Berlin.
  Source: transactions-list-design §8 ("each transaction converts at the applied rate of the date it happened — not its date override, not today"), §3 (the date at the place); exchange-rates-decisions rule 6; budgets-design §4.4.
- **TZ-08.2** (calc) In the dialog, a derived second amount comes from the applied rate of the date in the dialog, and follows that date while it stays derived. See also TXN-05.2.
  Example: paying 65.00 GEL from a EUR account on 15 Jan (1 EUR = 3.10 GEL) derives 20.97 €; changing the date to 14 Jan (1 EUR = 3.12 GEL) re-derives 20.83 €. Had the user typed 21.40 €, it would stay.
  Source: exchange-rates-decisions "Transactions" ("pre-fills the second amount from the applied rate of the transaction's date"); TASKS Done "Transaction dialog" ("the second amount from the day's applied rate"; derived values "follow it until typed"); CLAUDE.md "UI rules" (derived values follow their source).
- **TZ-08.3** (data) A row dated after today converts at today's rates, and no applied rate is resolved or stored for a day after today, since applied rates sync and a future one would be a guess carried to the other device.
  Example: on 9 Dec a subscription of 30.00 USD dated 20 Dec shows ≈ at 9 Dec's rate, and no rate for 20 Dec is fetched or written until 20 Dec comes.
  Source: transactions-list-design §14 "As built" ("Rates for later days"); budgets-design §7.1 ("no rate exists for a day after today").
- **TZ-08.4** (screen) Hovering a converted amount names the rate's day. See also TXLIST-03.7.
  Example: the sandwich's ≈ 6.00 € says "at the rate of 15 Jan"; a fallback while 15 Jan has no rate yet names the newest earlier day ("newest before …").
  Source: transactions-list-design §8 ("Look"), §14 "As built" ("≈ titles").

## TZ-09 Follow a trip across zones
The user tags a trip as a journey; its dates, its budget and the journey offered in the dialog must follow the days at the places visited.
Where: the Tags page (Journeys), the transaction dialog, budgets (phone and PC)

- **TZ-09.1** (calc) A journey's derived start and end are the earliest and latest day among its live transactions and those of the journeys under it, each taken as its override's day, else its day at its place.
  Example: "Georgia 2026" holds a breakfast at 09:00 on 10 Jan in Tbilisi and the sandwich at 01:00 on 15 Jan in Tbilisi: its dates are 10–15 Jan, not 10–14 Jan. A flight booked on 20 Dec and accounted for 10 Jan leaves the start on 10 Jan; booked with no override, it would pull the start to 20 Dec.
  Source: tags-and-categories-plan Task A3 (`journeyDates`: "min / max of `COALESCE(date_override_local, transaction_at_local)` dates (local calendar date, first 10 chars)"); tags-page-design §3 (Journey dates, derived until typed); agrees with Pavel, testing-design §1. See also TAGS-12.2.
- **TZ-09.2** (calc) A typed start or end replaces the derived one.
  Example: the plane lands in Tbilisi at 00:40 on 10 Jan and the first purchase is on 11 Jan: the derived start is 11 Jan; the user types 10 Jan, and the journey runs from 10 Jan.
  Source: category-vs-tag-decisions §2.7 ("the user can override them (a plane landing after midnight with no purchase that day)"); tags-and-categories-plan ("stored = typed override, NULL = derived"); tags-page-design §3.
- **TZ-09.3** (calc) A budget on a journey's period counts the transactions whose counting date falls within the journey's dates, typed or derived.
  Example: the budget "Georgia 2026" on the journey's period 10–15 Jan counts the sandwich (15 Jan in Tbilisi), but not a breakfast at 09:00 on 16 Jan in Berlin.
  Source: budgets-design §6.3 ("A journey's dates: its typed start and end, or the dates the Tags page derives"), §4.5.
- **TZ-09.4** (screen) While "On a journey" is on, a new transaction's derived journey is the journey under way today; the records do not tie it to the date typed in the dialog.
  Example: today is 12 Jan, "Georgia 2026" (10–15 Jan) is under way and the switch is on; the user records a purchase and types 8 Jan: the faint journey is still Georgia 2026.
  Source: transaction-dialog-design §6.8 ("while it is on, the journey is whichever one is under way today"); TASKS Done "Places, journeys, renames and link dropdowns" (Current journey).

## TZ-10 Correct a balance at a moment, wherever I am
The user counts the cash or reads the bank's figure on a trip, and the correction must land in the right place among the account's rows.
Where: the correction dialog; the Import page's result (phone and PC)

- **TZ-10.1** (data) A new correction takes the device's zone at the dialog's opening moment, drawn faint, until another zone is picked: with the time left as now, a zone picked keeps now's instant, and a typed day and time are read in the zone picked, like a transaction (TZ-01.1, TZ-01.5). An edit keeps the stored zone unless another is picked, which keeps its wall clock to the second; an edit that changes only the zone is saved. "Convert income" takes the income's moment and zone.
  Example: On a phone set to Asia/Tbilisi the user adds a correction "now", at 01:00 on 13 Jan: it is stored as 01:00 on 13 Jan, Asia/Tbilisi, and sits on 13 Jan. A correction of 18:00 on 10 Dec (Berlin time) edited on a Berlin laptop and moved to Tbilisi is stored as 18:00 on 10 Dec, Asia/Tbilisi.
  Source: balance-corrections-design §1 ("a civil moment with its zone, like a transaction's"), §5 (the moment defaults to now); TASKS Done "Balance corrections" (only "an edit keeps its zone"); stories-build-design §8.2 (the balance correction form uses the picker); ruling C4 ("a correction keeps its wall clock"). app (2026-12-11): `src/transactions/correctionForm.ts:58` (`formMoment`); `src/components/transactions/CorrectionDialog.vue:329`.
- **TZ-10.2** (calc) A correction takes its place among the account's rows by its day at its place first, then its instant: a correction on a later day comes after the rows of the earlier day, even when its instant is earlier.
  Example: Joint EUR holds 100.00 €. His wife spends −10.00 € at 23:00 on 26 Jan in Berlin (22:00 UTC); Pavel corrects the account to 85.00 € at 01:00 on 27 Jan in Tbilisi (21:00 UTC on 26 Jan). The expense counts first (90.00 €), the correction's difference is −5.00 €, and the balance is 85.00 €. By instant alone the correction would come first (difference −15.00 €) and the balance would end at 75.00 €.
  Source: balance-corrections-design §3 ("by the day at the place, then the instant, then the id"); CLAUDE.md "Cached (derived) columns" (the statement's order). See also ACCT-10.2.
- **TZ-10.3** (data) Turning an imported starting income into a correction keeps the income's moment, its wall clock and zone, and drops its date override, so the correction sits on the day the income happened.
  Example: an income of +1,500.00 € at 09:00 on 1 Sep, Europe/Berlin, accounted for 31 Aug, sat under 31 Aug in the all-accounts list; the correction made from it is at 09:00 on 1 Sep, Europe/Berlin, and sits under 1 Sep.
  Source: balance-corrections-design §8 ("inserts a correction at the income's moment"), "Calls made", For the import ("keeps the income's moment and note and drops its category, merchant, tags and date override").

## TZ-11 Have a statement's times read in the right zone
The user drops a bank statement whose times carry no zone, and wants each line placed at the right instant, with a way to say which zone the file was written in.
Where: the Import page, the file list and the review (phone and PC)

- **TZ-11.1** (data) A Revolut CSV's wall-clock times are read in one zone for the whole file: among the home zone (TZ-16: with none set, the device's zone), the device's zone and the zones of his rows in the file's period (which rows: TZ-11.9), the one under which most of its lines (at least 3, and more than under the home zone) are already recorded; else the home zone. Ties go to the home zone. The home zone is read at each file dropped, so one set or synced since the app opened is used.
  Example: with the home zone set to Europe/Berlin, a first CSV dropped on a phone set to Asia/Tbilisi, with no line recorded yet, is read as Europe/Berlin; with the home zone Asia/Tbilisi, as Asia/Tbilisi. A later CSV whose lines are already recorded 5 times when read as Asia/Tbilisi (his rows of that period being in Asia/Tbilisi) and twice when read as Europe/Berlin is read as Asia/Tbilisi.
  Source: import-design §7.1 ("The file's zone"; Pavel on R1.26: "I think I agree with you on that"), §17 "Time zones"; import-decisions R1.26, "What the samples showed (second round)" ("One time zone for the whole file, Berlin time, even for payments made in Yerevan and Istanbul"); import-engine-plan call 111 (ties, the threshold). Stories-build part 2, Z1 (2026-12-11): the fixed Europe/Berlin of those records became the home zone (stories-build-design §8.1), `src/stores/importReview.ts` `zoneOf`, `src/import/keys.ts` `chooseZone`.
- **TZ-11.2** (data) Revolut PDFs and savings statements are read in the home zone (TZ-16: with none set, the device's zone).
  Example: with the home zone Europe/Berlin, a PDF line booked on 16 Jan is a 16 Jan line in Berlin, wherever the device is; with the home zone Asia/Tbilisi, a 16 Jan line in Tbilisi.
  Source: import-engine-plan call 306 ("PDFs and savings statements are read in Europe/Berlin", may be controversial), which Pavel settled on 2026-12-10 by asking for the home zone instead (stories-build-design §8.1); the call was sent to Pavel as wave-6 call 12 (`.superpowers/sdd/2026-11-28-import/calls-wave6-night.md`).
- **TZ-11.3** (screen) Every CSV in the file list shows "Times are read as" followed by the zone picker (or, while the zone is an assumption the device's zone contradicts, that note first); the picker is drawn derived, its source on hover, while the app chose the zone. A zone picked takes effect without dropping the file again, and the file's own zone leads the picker's frequent zones.
  Example: a CSV read as Europe/Berlin shows "Times are read as" and the picker "Berlin time (UTC+1)", faint; with Tbilisi picked, the line written "14 Jan 22:00:00" now stands for 18:00 UTC instead of 21:00 UTC, and its key and matches are worked out again from the kept file.
  Source: import-page-plan call 25 (may be controversial; it widens import-design §7.1, which shows the zone only when it is an assumption on a device outside Berlin's zone); import-decisions R1.27 (Pavel: "Logical, yeah."); import-design §7.1; stories-build-design §8.2 (the picker replaces Change and its filtered Select); app (2026-12-11): `src/components/import/ImportFileList.vue:188`.
- **TZ-11.4** (screen) In the review, a statement line shows its times with seconds as the statement wrote them and names the zone by its city; hovering the city names where the zone came from, and a zone the user chose is drawn as typed, not derived.
  Example: "started 14 Jan 22:00:05 (Berlin time)", the city faint with the title "Your home time zone, from Settings: the file names none"; after Tbilisi is picked for the file (TZ-11.3), "(Tbilisi time)" in normal text titled "The time zone you chose for this file". A PDF line reads "booked 16 Jan".
  Source: import-page-plan calls 100, 114 (P11a: the titles "The app's default time zone: the file names none", "The time zone your earlier imports of this account fit", "The time zone you chose for this file"); progress.md P11a; stories-build part 2 review of Z2 (2026-12-11, M4: the zone a file does not name is the home time zone). app (2026-12-11): `src/components/import/waitWords.ts:39` (`ZONE_SOURCE_WORDS`, which `WaitPanel.vue` and the file list's zone picker share).
- **TZ-11.5** (calc) A line's day is the bank's calendar day at its place, from the file's zone; matching and pairing compare it with a row's own wall date, and the rate of a pair's other side is taken for it.
  Example: a CSV line started at 00:30:00 on 15 Jan (Berlin time, 23:30 UTC on 14 Jan) is a 15 Jan line: a row of 15 Jan in Berlin is "same date", and a transfer leg's rate is 15 Jan's. Across zones, a row typed at 01:03 on 15 Jan in Tbilisi (21:03 UTC on 14 Jan) is a day away from a line started at 22:00:00 on 14 Jan in Berlin time (21:00 UTC), though they are 3 minutes apart.
  Source: import-engine-plan calls 125, 142 (the review's rulings: "so matching and pairing agree at midnight"), call 87 (bridge days are the days the file wrote); progress.md T13 (a UTC day "wrong/missed pairs near midnight"). The cross-zone sentence of the example is derived from call 142, not stated in the records.
- **TZ-11.6** (calc) A line and a row are matched by instant, both converted to UTC, within 60 seconds (a row typed to the minute stands for its whole minute, so from 60 s before it to 120 s after); rows whole hours apart never match by themselves, so a row saved in another zone matches by its real instant. See also MATCH-01.1.
  Example: a row saved "now" in Tbilisi at 19:30:20 on 7 Nov (15:30:20 UTC) matches the Berlin line 16:30:20 on 7 Nov (15:30:20 UTC) with a gap of 0 s. Two 3.80 € bus tickets at 08:15 and 17:15 never pair.
  Source: import-design §8.1 (Pavel: "expect difference of 4 hours in the report – but still the same minute"; the typed-minute window confirmed by Pavel on 2026-12-01: "Calls seem good, thanks."); import-decisions 4.1 (Pavel: "Right."); import-engine-plan Task 14 ("matches across zones by the instant"). MATCH holds the windows in full.
- **TZ-11.7** (calc) A row exactly one hour (±60 s) from a line, same account and amount, is proposed as the same payment with "probably the same payment, the till's clock is an hour off" pre-selected, and waits for the user. See also MATCH-04.3.
  Example: a bank line at 15:42:10 on 3 Apr (Berlin summer time, 13:42:10 UTC) and a receipt typed as 14:42 from a till still on winter time (12:42 UTC): the pair waits with that choice pre-selected.
  Source: import-design §8.1 ("A clock an hour off"), §17; import-decisions C1 (Pavel: "looks good").
- **TZ-11.8** (data) A CSV line whose time is exactly 00:00:00 UTC (a direct debit) is a date only: it keeps that booking moment, 01:00 in Berlin's winter and 02:00 in its summer, and its time is never shown.
  Example: a direct debit at 00:00:00 UTC on 15 Jan is stored at 01:00 on 15 Jan, Europe/Berlin, with the source `date`, and shows only its day; one on 15 Jul is stored at 02:00.
  Source: import-design §6.6, §8.1 (2026-12-09 note); import-engine-plan call 455; TASKS To Do "Import" (Known limit, call 188). See also MATCH-02.5.
- **TZ-11.9** (data) Which rows give a CSV its candidate zones (TZ-11.1). The card Pavel agreed to on 2026-11-29 (R1.26, "I think I agree with you on that") and the design name "the account's rows in the file's period". The build widened it to the rows of the file's period on any account, because the file's account is not known when it is dropped (engine call 306, may be controversial; sent to Pavel as wave-6 call 12; kept as built by his answer of 2026-12-10).
  Example: Pavel's personal account holds only rows typed on a laptop set to Europe/Berlin, and an earlier export of it was read as Asia/Tbilisi (picked with Change); his joint account has rows in Asia/Tbilisi that month. A second export of the personal account, sharing 40 lines with the first, is dropped on the laptop: with rows of any account, Asia/Tbilisi is tried and, those 40 lines being recorded under it, chosen, so they show as seen before; with the account's rows only, Asia/Tbilisi would not be tried and the file would be read as Europe/Berlin. (Derived from import-design §7.1 and call 306, not stated in the records.)
  Source: import-decisions R1.26; import-design §7.1, §17 "Time zones"; import-engine-plan call 306; `.superpowers/sdd/2026-11-28-import/calls-wave6-night.md` call 12. App today (2026-12-10): the candidates are Berlin, the device's zone and every distinct zone of live rows of any account in the file's period plus or minus one day; the winner needs at least 3 recorded keys, `src/stores/importReview.ts:1201-1237`; `src/import/keys.ts:980-998`. On the calls page of 2026-12-09. Pavel's answer of 2026-12-10 (stories-build-decisions, "TZ-11.9"): kept as built; stories-build-design §1d.

## TZ-12 Get an imported purchase at the time it was where I was
The user imports a statement written in Berlin time after a trip, and wants each new transaction at the local time of the place he was in.
Where: the Import page's review and the dialog of an imported line (phone and PC)

- **TZ-12.1** (data) A new transaction from a statement line keeps the bank's instant and takes a zone: that of his rows in a journey covering the moment; else that of the nearest row he typed within 36 hours of it; else the statement's zone.
  Example: the CSV line "14 Jan 22:00:00" (Berlin time, 21:00 UTC) for −6.00 €, during the journey "Georgia 2026" whose rows are in Asia/Tbilisi, becomes a transaction at 01:00 on 15 Jan, Asia/Tbilisi: it sits under 15 Jan and counts on 15 Jan. With no journey but a row typed in Tbilisi at 13:00 on 14 Jan (12 hours earlier), it is the same.
  Source: import-design §11.4; import-decisions R1.28 (Pavel: "Maybe 36h? … Or maybe just infer the timezone based on the current journey status."), C2 (Pavel: "journey-first, I suppose."); import-engine-plan Task 15 (`zoneFor`); agrees with Pavel, testing-design §1.
- **TZ-12.2** (data) With no journey covering the moment and no row typed within 36 hours, a new transaction takes the statement's zone (the file's zone, TZ-11.1: the home zone unless recorded lines say otherwise): import-design §11.4 ("else the statement's zone"), in the order Pavel set on 2026-11-29 (R1.28, C2: "journey-first, I suppose."). Pavel, 2026-12-09: the Tbilisi sandwich "should be still accounted for 1:00 local time, not at 22:00 at Berlin time on 14th".
  Example: no journey covers 14 Jan and no row was typed within 36 hours before or after the line: the line "14 Jan 22:00:00" of a file read in Europe/Berlin (the home zone) becomes a transaction at 22:00 on 14 Jan, Europe/Berlin, under 14 Jan and counted on 14 Jan, though it was 01:00 on 15 Jan in Tbilisi.
  Source: import-design §11.4; import-decisions R1.28 (the card's fallback "else the statement's zone", which his change left in place), C2; testing-design §1 (Pavel, 2026-12-09). App today (2026-12-10): with no covering journey and no typed row within 36 h the zone is the statement's (Berlin for a CSV, always for PDFs; since stories-build part 2, Z1, the home zone); the instant is unchanged but the wall clock, day and budget day are the statement zone's, `src/import/zones.ts:99`; `src/import/review.ts:454`. On the calls page of 2026-12-09. Pavel's answer of 2026-12-10 (stories-build-decisions, "TZ-12.2"): kept as built; stories-build-design §1d.
- **TZ-12.3** (data) When the row the zone comes from has coordinates, the zone is looked up from them, offline, and wins over the zone that row was saved with; a row's stored zone is never rewritten, and a failed lookup keeps the row's zone.
  Example: a row saved on a laptop still set to Europe/Berlin but with a position in Tbilisi gives Asia/Tbilisi to the new transaction; the laptop's row stays in Europe/Berlin.
  Source: import-design §11.4 ("From the rows' positions", Claude's call, asked in chat and not answered), §16; import-engine-plan call 176; CLAUDE.md "Tech Stack" (time-zone lookup, offline).
- **TZ-12.4** (data) Only some rows give a zone: a typed row is one with the source `typed` or `now`; a journey's rows leave out imported ones (`bank`) but keep rows with no source; a journey with no end counts as still going; a row with a date only gives none.
  Example: "Georgia 2026" has a typed start of 10 Jan and no end, so it still covers a line of 20 Jan. Its only rows are an imported one (`bank`) and a date-only one typed in Asia/Tbilisi, and no other row lies within 36 hours: neither gives a zone, and the line keeps the statement's zone. A row of the journey saved in Asia/Tbilisi before time sources existed (no source) would give Asia/Tbilisi.
  Source: import-engine-plan Task 15 (`zoneFor`), calls 175 (may be controversial), 458.
- **TZ-12.5** (calc) Whether a journey covers a line's moment is read by the moment's day in the statement's zone.
  Example: "Georgia 2026" ends on 14 Jan (typed). The line "14 Jan 22:00:00" (Berlin time) falls on 14 Jan in Berlin, so the journey covers it, and the transaction lands at 01:00 on 15 Jan in Tbilisi, the day after the journey's end.
  Source: import-engine-plan call 176 ("The day a moment falls on in a journey is read in the statement's zone").
- **TZ-12.6** (screen) In the review a row names the new transaction's zone only as a plain hover title, not as a derived value with its source; in the dialog of an imported line, a hint "Time in <zone>: <source>" names the zone and its source only when the zone differs from the device's.
  Example: the sandwich's review row has Asia/Tbilisi in its hover title; opened in the dialog on a phone set to Asia/Tbilisi it shows no zone hint, on a Berlin laptop it does.
  Source: import-design §11.4 ("In the review this zone shows as derived with its source"); import-page-plan call 49. app (2026-12-10): `src/components/import/dialogLine.ts:123-129`; `src/components/transactions/rowShared.ts:92-95` (`RowGuessed` carries only title and category); the review no longer follows import-design §11.4 ("shows as derived with its source").
- **TZ-12.7** (data) A line added to one of his rows makes its time more precise: a time from "now" takes the bank's moment once the user confirms the pair, and a time typed to the minute gains the bank's seconds; nothing else about the time changes.
  Example: a row saved "now" at 18:33:40 on 7 Nov in Europe/Berlin, confirmed against the line "7 Nov 18:30:05" of the same amount, becomes 18:30:05 with the source `bank`. A row typed as 18:30 becomes 18:30:05 and stays `typed`.
  Source: import-design §9.3 ("The time gets more precise", Pavel, 2026-11-29), §8.1 (a row from "now"); import-engine-plan "Calls made" 3 ("a time that came from 'now' and takes the bank's moment becomes 'bank'"; a typed minute "keeps its source 'typed'"); TZ-01.4. See also MATCH-05.1.
- **TZ-12.8** (data) "Pick one of my rows…" sets the row's time to the line's moment in the row's own zone, for a line with a time of day.
  Example: a row at 01:00 on 15 Jan, Asia/Tbilisi, picked for the line "14 Jan 22:30:00" (Berlin time, 21:30 UTC) becomes 01:30 on 15 Jan, Asia/Tbilisi; the change shown before "Use this row" reads 01:00 → 01:30.
  Source: import-design §9.3 ("Pairing by hand"; Pavel: "and then to have my entry corrected"); calls-wave7 (P5) call 9 ("its time becomes the line's moment in the row's own zone"); import-page-plan call 97.
- **TZ-12.9** (data) An edit kept for an imported line keeps the bank's time and the source `bank` while its wall clock and zone are unchanged. One that only picks another zone keeps the bank's instant, told in that zone, and `bank` (ruling C4); a time typed is `typed`, and a date only stays `date` at noon of its day.
  Example: the user changes only the category of the sandwich's line (TZ-12.1): it imports at 01:00:00 on 15 Jan, Asia/Tbilisi, with `bank`. Changing its time to 01:10 imports it at 01:10 with `typed`. Picking Europe/Berlin for it instead imports it at 22:00:00 on 14 Jan, Europe/Berlin, the same instant, with `bank`.
  Source: import-engine-plan Task 17 ("a `transaction_at` whose wall clock and zone are unchanged … also keeps the plan's `transaction_at_source` (`bank`), and a changed time becomes `typed`"); ruling C4 (2026-12-10, part 2 plan Task Z2: `toKeptEdit` follows the same rule), stories-build part 2 review of Z2 (2026-12-11, I1). app (2026-12-11): `src/import/review.ts:3049` (`applyEdit`, `keepsInstant`); `src/transactions/draft.ts:930` (`editedTime`).

## TZ-13 Keep a date without a time
The user knows the day of a payment but not the time (an old receipt, a statement with dates only), and does not want a made-up time shown or used.
Where: the transaction dialog ("No exact time"); the Transactions page; the Import page (phone and PC)

- **TZ-13.1** (data) Ticking "No exact time" removes the time field and saves noon of the day, in the transaction's zone, with the source `date`; unticking brings the time back and the row becomes `typed`.
  Example: on a phone set to Europe/Berlin, the user records a pharmacy purchase of 12.40 € for 3 Dec with "No exact time" ticked: it is stored at 12:00 on 3 Dec, Europe/Berlin, source `date`. Unticked and given 16:20, it becomes 16:20, `typed`.
  Source: transaction-dialog-design §6.6 ("No exact time", Pavel on engine call 188: "Add this as a checkbox to "create/edit" transaction too."); import-design §6.6; import-map "Rows with a date only". See also TXN-10.8 for how the dialog names a date-only row.
- **TZ-13.2** (screen) A row with a date only shows no time anywhere: in list rows, in the dialog's subtitles, on the phone's When chip, and in the review's boxes and pickers.
  Example: the pharmacy row shows no time under 3 Dec; its edit dialog's subtitle reads "Thu, 3 Dec" alone. In the review's row picker, giving it a bank time reads "no time → 16:00".
  Source: import-design §6.6 ("it is never shown"); import-map "Rows with a date only" (`shownTime`, `WhenField`, `EntryChips`, `WaitPanel`, `RowPicker`).
- **TZ-13.3** (data) The import stamps `date` on every line with no time of day: a PDF or savings line is placed at noon of its own date in the file's zone, and a CSV line booked at 00:00:00 UTC keeps its booking moment (TZ-11.8).
  Example: a PDF transfer line dated 16 Jan becomes a transaction at 12:00 on 16 Jan, Europe/Berlin, source `date`.
  Source: import-design §6.6; import-engine-plan calls 185, 455.
- **TZ-13.4** (calc) A row with a date only sorts by its stored moment and then its id, among the timed rows of its day.
  Example: on 3 Dec, a coffee at 11:00, the pharmacy row (stored at noon) and a lunch at 13:00 read, newest first: lunch, pharmacy, coffee, on every device.
  Source: import-decisions, 2026-12-09 retro (engine call 188: Pavel's question "how do we sort this data that has not time?" and the answer "rows sort by moment, then id"); import-design §6.6.
- **TZ-13.5** (data) Editing a row with a date only keeps its stored moment while its day is unchanged.
  Example: a direct debit stored at 01:00 on 15 Jan (date only) opens with "No exact time" ticked; changing its category and saving leaves its moment at 01:00 and writes no time change.
  Source: import-map "Rows with a date only" (`sameSaved`: "keeps a saved date only's stored moment while its day is unchanged (so a 00:00 UTC booking opens with no changes)"); transaction-dialog-design §6.6.
- **TZ-13.6** (data) The import measures a row with a date only by its day, never by its made-up time: a line of the row's own day takes it, and gives it the bank's moment and the source `bank` when the line has a time; a line of another day leaves the row on its day.
  Example: the pharmacy row of 3 Dec and a bank line at 16:00:12 on 3 Dec (Berlin time): the row becomes 16:00:12, `bank`. A transfer of 200.00 € to savings typed for 3 Dec with "No exact time", whose savings leg arrives on 6 Dec, stays on 3 Dec.
  Source: import-design §8.2 ("A row of Pavel's with a date only"), §9.3; import-engine-plan calls 456, 457. See also MATCH-02.4.
- **TZ-13.7** (data) A row the import made from a PDF line (a date only) takes the time of the same payment's CSV line once that CSV is imported.
  Example: a transfer imported from a PDF at noon on 16 Jan (date only) is joined by the CSV line started at 08:05:12 on 16 Jan (Berlin time): the row becomes 08:05:12 on 16 Jan, source `bank`.
  Source: import-design §7.2 ("a CSV after its PDF brings the times"); import-engine-plan "Calls made" 1 ("a later CSV line of the same payment replaces that time with the bank's moment").

## TZ-14 Keep times right across daylight-saving changes
The user records and imports entries around the nights the clocks move, and the times and their order must stay as they were.
Where: the transaction dialog, the Transactions page, the Import page (phone and PC)

- **TZ-14.1** (data) A moment is stored with the offset in force at that moment in its zone, so a row keeps showing the time it was saved with after the clocks change.
  Example: a purchase at 14:32 on 1 Jul 2026 in Europe/Berlin is stored with +02:00 (12:32 UTC) and still reads 14:32 in December; one at 14:32 on 1 Nov 2026 is stored with +01:00 (13:32 UTC).
  Source: transaction-dialog-plan Task 3 (`momentFromWall('2026-07-01', '14:32', 'Europe/Berlin')` → `+02:00`; `momentAt` on 1 Nov → `+01:00`); CLAUDE.md "Two kinds of timestamps"; database-schema-plan ("preserves the exact wall-clock the user saw").
- **TZ-14.2** (data) A time typed inside the spring gap keeps its digits, stored with the offset from before the jump.
  Example: in Europe/Berlin the clocks jump from 02:00 to 03:00 on 29 Mar 2026; a row typed at 02:30 that night is stored as 02:30 +01:00 (01:30 UTC) and reads 02:30. A row at 03:15 the same night (+02:00, 01:15 UTC) sorts below it.
  Source: transaction-dialog-plan Review Focus 3 ("a wall time in the spring DST gap keeps its typed digits"), Task 3 ("keeps a wall time in the spring gap with the offset before the jump", `'2026-03-29T02:30:00.000+01:00'`).
- **TZ-14.3** (data) A time typed in the repeated autumn hour takes the second copy (Berlin 02:30 on 25 Oct becomes +01:00, 01:30 UTC); a saved row keeps its stored offset.
  Example: In Europe/Berlin 02:00-02:59 happens twice on 25 Oct 2026: a row typed at 02:30 that night is stored as +01:00 (01:30 UTC) and sorts after one stored at +02:00.
  Source: transaction-dialog-plan Review Focus 3 and Task 3 (only the spring gap); import-engine-plan Task 11 (only the import's keys in the repeated hour). app (2026-12-10): `src/db/LocalMoment.ts:49-51,72`.
- **TZ-14.4** (data) A statement line written in the repeated autumn hour gets the same key every time it is read, so two exports of the account import it once.
  Example: the CSV line "25 Oct 2026 02:30:00", in a file read as Europe/Berlin, dropped in two exports a week apart, is recorded once; the second export reports it as already seen.
  Source: import-engine-plan Task 11 ("keys a line in the repeated hour the same way twice"); import-design §7.1 ("Both moments are UTC instants computed from the file's zone").

## TZ-15 Use the app on devices in different zones
The user and his wife use phones and a laptop that are in different zones, and every device must show the same data and settle edits the same way.
Where: every page after a sync; Settings (sync status)

- **TZ-15.1** (sync) After a sync, a transaction reads the same on every device whatever its zone: the same wall clock, zone, day and budget period.
  Example: the sandwich saved in Tbilisi reads 01:00 under 15 Jan, counts in the week of 15–21 Jan, and converts at 15 Jan's rate on the phone in Tbilisi and on the laptop in Berlin.
  Source: CLAUDE.md "Two kinds of timestamps" (the `_local` text and the zone are stored and synced as written); database-schema-plan ("preserves the exact wall-clock the user saw, even if they later move zones"); transactions-list-design §3, §4; budgets-design §4.5; agrees with Pavel, testing-design §1 ("regardless of what timezone I added it or I currently am").
- **TZ-15.2** (sync) When two devices edit the same row, the later edit by its UTC instant wins, whatever the devices' zones or clocks show.
  Example: on 9 Dec the phone in Tbilisi edits a row at 10:00 local (06:00 UTC) and the laptop in Berlin edits it at 08:00 local (07:00 UTC): after both sync, the laptop's edit stands, though its clock read earlier.
  Source: database-sync-scenarios "Conflict resolution" ("the row with the latest `updated_at_utc` / `deleted_at_utc` wins"), §2.1 ("Timestamps are stored in UTC, so travelling across time zones is not a problem").
- **TZ-15.3** (screen) Sync times in Settings are shown in the device's zone and locale.
  Example: a sync at 13:05:33 UTC on 9 Dec shows as 14:05:33 on a laptop in Berlin and as 17:05:33 on a phone in Tbilisi.
  Source: transactions-list-design §14 "Time and date formats (7B)" (`formatMoment`: "exactly `toLocaleString()`"); REQUIREMENTS "Sync" (last sync timestamp in Settings).
- **TZ-15.4** (sync) The same statement line imported on two devices in different zones, with the file read in the same zone, is one line and one transaction after the sync.
  Example: the phone in Tbilisi and the laptop in Berlin each import the same CSV, both read as Europe/Berlin (no lines recorded yet): after both sync, the line "14 Jan 22:00:00" is one transaction, not two.
  Source: import-design §7.1 (keys from UTC instants computed from the file's zone); CLAUDE.md "Primary keys" (`importTransactionId` from the moment and the line's id, "so two devices importing a line make one row"); import-engine-plan call 306. See also STMT-06.12.

## TZ-16 Set the home time zone
The user tells the app which zone his own time is told in, once, and every device uses it.
Where: Settings' Home time zone (TZ-16.4); every device after a sync

- **TZ-16.1** (sync) The home time zone is one setting for all the user's devices. Set on one, it shows on the others after a sync, and of two picks the later wins. Once set, it cannot be cleared, only changed to another zone.
  Example: Pavel picks Asia/Tbilisi on the phone at 10:00 and, offline, America/New_York on the laptop at 10:30: after both sync, both hold America/New_York. Neither offers an empty choice.
  Source: Pavel, 2026-12-10 (decisions record: "Let's make this setting synced, then."; "Make it unclearable?"; "Fall back to UTC+0 by default, I think. Or to the timezone of the first device that initialized the github repo, actually.").
- **TZ-16.2** (data) While no home zone exists, or it is set to a zone this device cannot use, each device uses its own zone, and a device that cannot tell its zone uses UTC. Nothing is written for it.
  Example: before any pick, the laptop in Berlin tells its time in Europe/Berlin and the phone in Tokyo in Asia/Tokyo; a stored "Mars/Base" is ignored with a warning, and the device uses its own zone; a device that reports no zone uses Etc/UTC.
  Source: Pavel, 2026-12-10 (decisions record: "Let's make this setting synced, then."; "Make it unclearable?"; "Fall back to UTC+0 by default, I think. Or to the timezone of the first device that initialized the github repo, actually.").
- **TZ-16.3** (data) Changing the home zone never rewrites a stored row. A file already staged in the review keeps the zone stored with it, and only files dropped afterwards are read in the new home zone.
  Example: a CSV is dropped while the home zone is Asia/Tbilisi, then the home zone is changed to Asia/Tokyo: the staged file is still read as Tbilisi time, and the CSV dropped next as Tokyo time. Transactions already imported keep their zone.
  Source: stories-build-design §8.1 ("Changing the home zone"); Pavel, 2026-12-10 (decisions record: "Let's make this setting synced, then.").
- **TZ-16.4** (screen) Settings shows "Home time zone" beside the base currency, with the zone picker and the help "Statements are read in this zone when nothing else tells. The same on all your devices." Every pick is stored, "This device's zone" by its zone's name like any other, and no choice clears it. Before any home zone exists, the control shows this device's zone, faint, titled "This device's zone: no home zone is set yet"; one the first device to sync filled in (TZ-16.5) is faint too, titled "Taken from the first device that synced", also after a sync whose upload failed; a picked one is typed.
  Example: on a laptop in Berlin with no home zone yet, Settings shows "Berlin time (UTC+1)", faint. After its first sync it is titled "Taken from the first device that synced". Picking "UTC+3" stores Etc/GMT-3 for every device and shows "UTC+3 time".
  Source: Pavel, 2026-12-10 (decisions record: "add a new selector in the settings page like "home timezone", do not hardcode Berlin"; "Make it unclearable?"); stories-build-design §8.1 ("Settings"), §8.2; part 2 plan Task Z2 (the label and the help are the planner's call); app (2026-12-11): `src/components/HomeZoneSetting.vue:37`; `src/views/SettingsView.vue:86` (read again after every sync).
- **TZ-16.5** (sync) Before anyone picks a home zone, a device's sync to a remote that holds none sets it to that device's zone, and every device takes it from there. A pick on any device wins over it. A home zone filled in automatically that loses to another copy (another device's, or a pick) is settled without a conflict note, while two picks that differ still report one.
  Example: the laptop in Berlin syncs first to a new repository: the home zone becomes Europe/Berlin and the phone in Tokyo shows it after its next sync. Had the phone picked Asia/Tbilisi offline at 10:00, before its first sync, the laptop's seed written at 10:05 would not beat it: both end on Asia/Tbilisi.
  Source: Pavel, 2026-12-10 (decisions record: "Let's make this setting synced, then."; "Make it unclearable?"; "Fall back to UTC+0 by default, I think. Or to the timezone of the first device that initialized the github repo, actually.").

## Decided, not built yet

- A receipt as a source of a transaction's time (`receipt`): a scanned receipt would refine a row's time as a bank line does; the value exists, nothing sets it yet. Source: import-design §6.6 ("imports set `bank` (later `receipt`)"), §9.7; TASKS To Do "Import" ("Later: scanning receipts").
- Times taken from a pasted screenshot of a bank app's transaction list, for statements that give dates only. Source: TASKS To Do "Import" (Pavel, 2026-11-28: "accept screenshots in a simple copy-paste way").

## Declined or undecided

- A zone (and a currency) per place, derived for an entry typed later elsewhere: Pavel declined it on 2026-10-28 ("no currency or zone per location (the zone comes from the phone)"); his words of 2026-12-09 pull the other way (see TZ-01.5). On 2026-12-10 he chose a zone picked by hand in the dialog instead (TZ-01.5, pick C: "Yeah, we need a TZ picker."); a zone derived from the place stays declined. Source: tags-accounts-ideas, Pavel's decisions on the must-haves (7) and item 7; stories-build decisions record (2026-12-10).
- Which zone Revolut's CSV writes, the account's or the phone's at export: open, waiting for a sample. Source: import-design §16 ("Which zone Revolut writes").
- Time zones were to be "talked through in chat" (Pavel: "I need you to explain to me what are the quirks with the timezones we may expect"); no record holds the outcome. Source: import-design §7.1, §16; import-decisions R1.26, "Pavel's chat message, 2026-11-29".
- The zone from a row's coordinates: Claude's call, asked in chat, not answered; built as the call says (see TZ-12.3). Source: import-design §11.4, §16; import-engine-plan "Claude's calls".
- Requiring Completed at 00:00:00 UTC as well before a CSV line counts as a date only: optional hardening, undecided. Source: TASKS To Do "Import" ("Known limit (call 188, optional hardening)").
- Every CSV always showing its zone line with Change: built as a call, "Pavel to confirm". Source: import-page-plan call 25; progress.md P2 (deferred minors).
- Build calls sent to Pavel and not answered: a CSV's candidate zones from rows of any account (TZ-11.9) and PDFs and savings statements read in a fixed Europe/Berlin (TZ-11.2, settled: Pavel asked for the home zone, 2026-12-10), wave-6 call 12; the zone line on every CSV (TZ-11.3), the line's times with seconds and the zone's city (TZ-11.4), the picker's time in the row's own zone (TZ-12.8) and the zone hint in an imported line's dialog (TZ-12.6), wave 7. TZ-11.9 departs from R1.26, and Pavel kept it as built on 2026-12-10; the others stand as made. Source: `.superpowers/sdd/2026-11-28-import/calls-wave6-night.md` call 12; `calls-wave7.md` ("The first screen and the files on it" 1, "Deciding a waiting line" 9 and 11, "The transaction dialog opened from the review" 11).

## Gaps and conflicts


## Boundary notes

- The override marker, the future block and "Today"/"Yesterday" are drawn by TXLIST; TZ-04 and TZ-06 hold which day decides.
- Matching rules that turn on time (TZ-11.6, TZ-11.7, TZ-13.6) overlap MATCH, which owns matching as a whole; they are kept here for their zone and day side.
