# Transactions list: stories

Prefix: TXLIST
Mined: 2026-12-09 at commit a5e2a9e, from the docs only; not yet checked against the app.
Sources: docs/plans/2026-10-28-transactions-list-design.md (all, with §14 "As built", "Refresh (round 2)", its calls, rulings and "Pavel's additions"); docs/plans/2026-10-28-transactions-list-plan.md (Tasks 1, 3, 9); TASKS.md Done "Transactions list (read-only)", "Pavel's answers on the refresh (2026-10-30)", "Follow-ups from the TASKS review (2026-10-28)", "Hide amounts and Show by currency", "Transaction dialog", "Balance corrections", To Do "CRUD UI" and "Known defects / open decisions"; docs/plans/2026-11-29-balance-corrections-design.md §3-§7 and "Calls made"; docs/plans/2026-11-28-import-page-plan.md Task P7; docs/import-map.md "Rows with a date only"; docs/plans/2026-11-28-import-design.md §6.6; CLAUDE.md "Workflow" (`src/transactions/`), "UI rules", "Derived values look derived"; REQUIREMENTS.md "Transactions".

## TXLIST-01 Open the page and see what I recorded lately
The user opens the app to check recent entries, newest first ("did I record that"), and scrolls back through older days.
Where: the Transactions page (phone and PC)

- **TXLIST-01.1** (screen) The app opens on the Transactions page, which is first in the navigation.
  Example: the user starts the app and lands on Transactions; the navigation lists "Transactions" first and has no Home item.
  Source: transactions-list-design §2 (route and nav); TASKS Done "Transaction dialog" (Opening it: "the app opens on Transactions (`/` leads there; Home left the navigation)"); overrides design §2 "Home stays a placeholder".
- **TXLIST-01.2** (screen) The list is grouped by day, newest day first; within a day, newest first by the moment, ties by id. The day comes first in the order, not the moment.
  Example: a transaction at 23:00 on Mon 26 Oct in Berlin and one at 01:00 on Tue 27 Oct in Tbilisi (an hour earlier as an instant, 21:00 UTC against 22:00 UTC): the Tbilisi row sits under 27 Oct, above the 26 Oct group, and no day group is broken.
  Source: transactions-list-design §3 (Order; "my call, from the review").
- **TXLIST-01.3** (screen) The list opens at today: today's header right under the pinned area, at once and without a visible scroll. Days after today are not above it in view but folded into the Future bar (TXLIST-05). With no days above, the list opens at the top of the page.
  Example: today is Wed 9 Dec, rows exist on 12 Dec; with the Future bar folded the page opens showing the bar and, under it, the header "Today"; no scrolling animation is seen.
  Source: transactions-list-design §3 (Opening position), §14 (Opening position; CP 3, call 5); the CP 3 line overrides design §3 "Days after today are above it and are reached by scrolling up".
- **TXLIST-01.4** (screen) Older days load as the user scrolls down, in pages of 50 rows; each page is read on to the end of its last day, so a day header always adds up the whole day.
  Example: the first page ends in the middle of Tue 3 Nov, which has 6 rows with the 48th to the 53rd row of the list: 53 rows are loaded, and the 3 Nov header adds all six.
  Source: transactions-list-design §3 (Endless scroll), §14 (Pages).
- **TXLIST-01.5** (screen) With no transaction at all the page shows an empty state ("No transactions yet"); when filters leave nothing it shows "Nothing matches" with a "Clear filters" button. A dev build's empty state also points to the demo data button.
  Example: on a fresh install the page reads "No transactions yet"; after picking an account that has no rows it reads "Nothing matches" and "Clear filters" brings the full list back.
  Source: transactions-list-design §2 (Empty states, "my call").
- **TXLIST-01.6** (screen) While a new list loads after Clear filters, after removing the last chip or after clearing the search text, a loading line is shown, not "No transactions yet". A failed load shows an error message box, and no empty state follows it.
  Example: the user presses Clear filters: the loading line shows until the rows arrive; the empty text never flashes. A read that fails shows an error message where the list would be.
  Source: transactions-list-design §2 (Errors), §14 (Fixed after the final review).
- **TXLIST-01.7** (screen) Only the page's content scrolls; the navigation stays in place, and the toolbar (search, Filter, chips) is pinned. The content area takes the focus when the page opens, so Page Down and Space scroll the list.
  Example: the user scrolls 3 months down: the nav stays on screen and the toolbar stays under it; pressing Space scrolls the list without a click first.
  Source: transactions-list-design §14 (Only the content scrolls; Pavel, during the build).
- **TXLIST-01.8** (screen) "Today" is the device's date, read again at local midnight and when the page is shown again; a new date reloads the list and opens it at today, or at the day of an active jump.
  Example: the page stays open on a PC overnight; at midnight the header that read "Today" reads "Yesterday", and the list shows the new today. Which day a moment falls on is TZ's.
  Source: transactions-list-design §14 (Refresh round 2, calls: `today` / `now` re-read at local midnight and on `visibilitychange`; 7N).

## TXLIST-02 Read one transaction at a glance
The user reads a row to see what it was, where the money came from and what it was for, without opening it.
Where: the Transactions page, full rows (phone and PC)

- **TXLIST-02.1** (screen) The badge on the left is the merchant's; without a merchant, the place's; without either, the largest category part's; a transfer shows ⇄. "Largest" is by the account-side amount.
  Example: a row with merchant Rewe shows Rewe's badge; a row with only the categories Food 30.00 € and Home 10.00 € shows Food's badge; a transfer shows ⇄.
  Source: transactions-list-design §4 (Icon, "fallback order: my call").
- **TXLIST-02.2** (screen) Line 1 is the merchant's name; else the place's; with both, "Merchant · Place". A transfer reads "From account → To account". With none of these, the description moves up to line 1, else the category.
  Example: merchant Rewe and place Mitte read "Rewe · Mitte"; a transfer from Revolut EUR to Cash EUR reads "Revolut EUR → Cash EUR"; a row with only the description "milk for Ann" reads that on line 1.
  Source: transactions-list-design §4 (Line 1).
- **TXLIST-02.3** (screen) Line 2 holds the description and the account, separated by " · "; the account is left out when the list shows only that account. A transfer names both accounts on line 1, so its line 2 has only the description.
  Example: "weekly shop · Kaspi KZT" in the all-accounts list; "weekly shop" alone when only Kaspi KZT is picked.
  Source: transactions-list-design §4 (Line 2).
- **TXLIST-02.4** (screen) The time shown is the time of day at the place, in the device's time format. On the phone it starts line 2; on the PC it has its own column left of the badge. When the place's zone differs from the device's, hover or focus names the zone.
  Example: a coffee at 17:10 Tbilisi time viewed on a Berlin device shows 17:10 and, on hover, the zone Asia/Tbilisi; on the phone the line reads "17:10 · flat white · Kaspi KZT". Which zone and day a moment has is TZ's.
  Source: transactions-list-design §4 (Time, "my call"), §14 (CP 4); the CP 4 placement overrides design §4 "Time under the icon".
- **TXLIST-02.5** (screen) Line 3 shows the categories as chips (a split shows the largest part's category plus "+N" for the others), then the journey, then the plain tags, as tag chips; a nested tag leads with its leaf: the parent path lighter on the PC, the leaf alone on the phone, the full path on hover and for screen readers.
  Example: a split Groceries 18.00 €, Household 4.00 €, Pharmacy 2.00 € shows "Groceries +2"; the nested category Food › Groceries reads "Groceries" on the phone and "Food › Groceries" with the parent lighter on the PC.
  Source: transactions-list-design §4 (Line 3), §14 (CP 4: "Category chips lead with the leaf").
- **TXLIST-02.6** (screen) The automatic note an import wrote (`description__auto`) is not shown in a row and not searched.
  Example: a row an import created with an automatic summary shows only its own description on line 2, and searching a word of the summary finds nothing.
  Source: transactions-list-design §4 (Line 2: "neither shown nor searched in this slice", "my call, from the review"); not rechecked against later import work.
- **TXLIST-02.7** (screen) A row with a date only (its time source is `date`) shows no time: its time cell is empty, an otherwise empty second line is hidden on the phone, the row's button reads "Edit <title>", and it is not drawn as not yet happened on its own day.
  Example: a direct debit "Rewe" imported with a date of today (a date only) shows no time, no 85 % fade, and its button reads "Edit Rewe".
  Source: import-map "Rows with a date only"; import-design §6.6.
- **TXLIST-02.8** (screen) Each day is a section with its date as a heading, rows are list items, amounts read with their sign and currency, and a row's ≈ amounts and balance have accessible names.
  Example: a screen reader reads a ≈ amount as "≈ 23.10 € at the 26 Oct rate" and a balance as "balance 1,180.80 €".
  Source: transactions-list-design §11 ("my call").

## TXLIST-03 See what a purchase really cost
The user reads the amounts of a row to see what left the account, what was paid, and what the exchange cost.
Where: the Transactions page, full rows (phone and PC)

- **TXLIST-03.1** (calc) The top line shows the amount from the account, then the amount paid in the purchase currency when the two currencies differ; under each, smaller, comes ≈ the base currency, unless that amount is already in the base currency. Comparing the two ≈ shows what the exchange cost.
  Example: base EUR, that day's rates 1 EUR = 500.00 KZT and 1 EUR = 2.70 GEL. A KZT account paying a café in GEL shows −12,500.00 KZT and 65.00 GEL, over ≈ 25.00 € and ≈ 24.07 €: the 0.93 € difference is the cost.
  Source: transactions-list-design §4 (Amounts, Pavel's rule and examples).
- **TXLIST-03.2** (calc) When the account amount is already in the base currency, only the paid amount gets a ≈ line.
  Example: base EUR, 1 EUR = 2.70 GEL: a EUR account paying 65.00 GEL shows −24.50 € and 65.00 GEL, with ≈ 24.07 € under the GEL amount only.
  Source: transactions-list-design §4 (Amounts, example).
- **TXLIST-03.3** (calc) One number, with its ≈, shows when the account and purchase currencies are the same.
  Example: base EUR, 1 EUR = 500.00 KZT: a KZT account paying in KZT shows −12,500.00 KZT over ≈ 25.00 €.
  Source: transactions-list-design §4 (Amounts, example).
- **TXLIST-03.4** (calc) An income shows the amount into the account first, with "+", then what the payer sent when that is in another currency.
  Example: base EUR, 1 EUR = 1.08 USD: a EUR account receiving 1,850.00 € from a payer who sent 2,000.00 USD shows +1,850.00 € and 2,000.00 USD with ≈ 1,851.85 € under the USD amount.
  Source: transactions-list-design §4 (Amounts: an income).
- **TXLIST-03.5** (calc) A transfer shows the amount out of the first account and, when the currencies differ, the amount into the second, each with its ≈. The second amount keeps the label "Paid" (PC) or "paid" (phone).
  Example: base EUR, 1 EUR = 2.70 GEL: a transfer of 100.00 € from Revolut EUR to Cash GEL, 270.00 GEL arriving, shows 100.00 € and 270.00 GEL, with ≈ 100.00 € under the GEL amount.
  Source: transactions-list-design §4 (Amounts: a transfer); TASKS Done "Pavel's answers on the refresh (2026-10-30)" (a transfer's second amount keeps the "Paid" label; overrides design §14 "Limits, left open").
- **TXLIST-03.6** (screen) An expense is "−" in normal text, an income "+" in green, and a transfer in normal text with its ⇄ badge and no sign; grey and faded text is kept for rows not yet happened and for ≈ amounts.
  Example: −23.70 € for a grocery run in normal text; +2,000.00 € salary in green; a 100.00 € transfer in normal text, not grey.
  Source: transactions-list-design §4 (Kinds), §14 (Transfers in normal text; Pavel, 2026-10-30).
- **TXLIST-03.7** (screen) Every ≈ amount is drawn as a derived value (fainter), and hover or focus names its source: "at the rate of 26 Oct", or "newest before …" for a fallback rate; no provider is named.
  Example: hovering ≈ 24.07 € on a 26 Oct row reads "at the rate of 26 Oct"; a row whose day had no rate says its rate is the newest before that day.
  Source: transactions-list-design §8 (Look), §14 (≈ titles); overrides design §8 "at the ECB rate of 26 Oct".
- **TXLIST-03.8** (screen) On the phone the amounts stack in one right-hand column: the account amount, its ≈, the paid amount with a small "paid", its ≈, and, in a statement, "= balance". On the PC they sit in labelled columns, "From account" and "Paid", and "Balance" in a statement, with the labels in the pinned area.
  Example: at 390 px a KZT-to-GEL row stacks −12,500.00 KZT, ≈ 25.00 €, 65.00 GEL "paid", ≈ 24.07 €; at 1280 px the same row has two amount columns under "From account" and "Paid".
  Source: transactions-list-design §14 (CP 4).
- **TXLIST-03.9** (calc) A row dated after today converts at today's rates, and no applied rate is resolved for a day after today.
  Example: a row dated 12 Dec shown on 9 Dec converts at 9 Dec's rate; no rate row is written for 12 Dec.
  Source: transactions-list-design §14 (Rates for later days).
- **TXLIST-03.10** (screen) [gap] What a row's own ≈ line shows when no rate exists for its currency pair, even as a fallback, is not recorded; only the day header's way of naming the missing rate is.
  Example: a GEL row with no GEL → EUR rate anywhere: the header says "no GEL → EUR rate", but whether the row's ≈ line is empty, shows a dash or names the pair is not in the records.
  Source: transactions-list-design §8 (Missing rates, Bounds), §14 (Day header); the nearest record names only the header.

## TXLIST-04 Know which day a row is counted on
The user pays on one day but counts the money on another (a December ticket for a January trip) and wants the list to show both days.
Where: the Transactions page (phone and PC)

- **TXLIST-04.1** (screen) A row sits under its date override when it has one, else under the date it happened, both as the local calendar date at the place.
  Example: rent paid Wed 28 Oct with an override of 1 Nov sits under "Sun, 1 Nov".
  Source: transactions-list-design §3 (Which day). Which calendar date a moment has is TZ's.
- **TXLIST-04.2** (screen) With exactly one account picked, overrides are ignored: rows sit under the day they happened, in the order they happened, so the order and the running balance match the bank's statement.
  Example: the same rent with Wallet alone picked sits under "Wed, 28 Oct".
  Source: transactions-list-design §3 (With one account selected).
- **TXLIST-04.3** (screen) A row shown on a day other than its override carries a faint marker before its description: in the statement, "accounted for 1 Nov"; in the normal list, where it sits under its override, "paid 28 Oct". Hover or focus says "Date override: accounted for 1 Nov, paid on 28 Oct". The words are not "booked".
  Example: normal list, under 1 Nov, the rent's line 2 starts "paid 28 Oct"; in Wallet's statement, under 28 Oct, it starts "accounted for 1 Nov".
  Source: transactions-list-design §4 and §3 (Override marker; Pavel: not "booked", "which a bank uses for its own posting date"), §14 (CP 4: the marker keeps its place on line 2).
- **TXLIST-04.4** (calc) A row with a date override still converts at the rate of the day it happened, never its override day and not today; it counts in the header of the day it sits under.
  Example: base EUR, 1 EUR = 500.00 KZT on 28 Oct: a rent of 125,000.00 KZT paid 28 Oct with an override of 1 Nov counts ≈ 250.00 € in the 1 Nov header.
  Source: transactions-list-design §8 (Which rate: "not its date override, not today").

## TXLIST-05 See what is still to come
The user has rows dated in the future (a booked trip, rent next month) and wants them out of the way but findable.
Where: the Transactions page (phone and PC)

- **TXLIST-05.1** (screen) A row whose real moment is after now is drawn at 85 % opacity; a row that has happened but is counted later (an override into the future) is drawn at full opacity.
  Example: a flight bought today for 20 Dec is faded; the rent paid today with an override of 1 Jan is not.
  Source: transactions-list-design §3 (Not yet happened).
- **TXLIST-05.2** (screen) Days after today fold into one bar "Future transactions · N" above Today. Closed, the bar shows its date range at the right; open, it shows "Fold". It is closed by default.
  Example: three rows dated 12 Dec to 20 Dec: the closed bar reads "Future transactions · 3" with "12 Dec – 20 Dec" at the right.
  Source: transactions-list-design §14 (CP 3; 7I: "Future transactions", renamed from "Later · 3 entries"); overrides TASKS Done "Transactions list" ("Later · N entries"). What N counts is not stated beyond "entries".
- **TXLIST-05.3** (screen) The bar and, unfolded, every future day sit in one rounded block on a slightly grayer background, the same colour the bar has on hover, down to but not including Today. Folded, only the bar sits on it.
  Example: unfolding the bar shows 12 Dec and 20 Dec on the grey block, then Today on the normal background.
  Source: transactions-list-design §14 (7I; Pavel, 2026-10-30: "put them all onto a slightly grayer background … the same color that on-hover has").
- **TXLIST-05.4** (data) Whether the bar is open is remembered per device. It is saved at once and put back, with a message, when saving fails.
  Example: the user unfolds the bar and reloads: it is still open; if saving fails, the bar folds back and the message says the future transactions could not be kept open on this device.
  Source: transactions-list-design §14 (CP 3: `layout.transactionsLaterOpen`, optimistic save; 7I: the error text).
- **TXLIST-05.5** (screen) With the bar closed the list opens at its top (the bar, then Today); with it open it opens at Today with the later days above. Folding or unfolding keeps the bar where it is, and does not jump to Today.
  Example: with the bar open the page opens at Today with 12 Dec and 20 Dec above it; pressing Fold leaves the bar where it was and the rows below it unchanged.
  Source: transactions-list-design §14 (CP 3; call "Unfolding or folding the Later bar keeps the bar where it is").
- **TXLIST-05.6** (screen) When the bar disappears while it has the focus (at midnight its rows move into Today), the focus moves to the page's scroller, not to the body.
  Example: the bar is focused at 23:59 with one row dated 10 Dec; after midnight it is gone and Page Down still scrolls the list.
  Source: transactions-list-design §14 (The Later bar hands the focus on).

## TXLIST-06 Scan the list in one line per transaction
The user switches to compact rows to scan many transactions quickly, and decides how neighbours of the same kind are grouped.
Where: the Transactions page (phone and PC)

- **TXLIST-06.1** (data) The row density, full (default) or compact, is a per-device preference and never switches by itself. On the PC the switch sits beside the filter bar; on the phone it is "Rows" inside the Filter panel.
  Example: the user picks compact on the phone and reloads: rows are compact; on the laptop, which has its own setting, they are still full.
  Source: transactions-list-design §2 (Row density, `layout.transactionRows`), §14 (CP 1: "The density switch moves into the Filter panel ('Rows') on the phone").
- **TXLIST-06.2** (screen) In compact mode a row with a description shows the description, then its categories and tags, unless the row directly above, in the same day, has the same categories and tags; then the description stands alone. A row without a description shows merchant · category · tags. A day header breaks the run.
  Example: on Mon 26 Oct, "weekly shop · Groceries" then "milk for Ann" (same Groceries) reads "milk for Ann" alone; the first row of Tue 27 Oct with the same tags still shows its tags.
  Source: transactions-list-design §5 (Text, Pavel's "neighbour rule"; "my call": the same day only).
- **TXLIST-06.3** (screen) Two rows are neighbours only when their categories, plain tags, merchant, location and journey all match; a merged tag counts as the tag it went into.
  Example: two Groceries rows at different merchants (Rewe, then Lidl) are not neighbours, so the second shows its merchant and tags again.
  Source: transactions-list-design §14 (7L review, "Neighbours share every kind of tag", the controller's ruling; Pavel: "merchants … are tags too"); transactions-list-design §5 (7L).
- **TXLIST-06.4** (screen) Compact rows show the amount from the account, with ≈ the base currency as its own column on the PC, and the balance in a statement; the paid amount stays a full-row thing. A row that shows its description alone is indented under a thin line joining it to the row above, and on the PC its repeated category is dimmed.
  Example: a compact row "milk for Ann" under "weekly shop · Groceries" is indented under a line, with −2.10 € in the amount column and, on the PC, ≈ −2.10 € beside it.
  Source: transactions-list-design §5 (Amount), §14 (CP 6, which overrides design §5's "no time"); the CP 6 note that compact PC rows have a ≈ base column.
- **TXLIST-06.5** (screen) Compact rows have a fixed time column on every device and are at least 44 px tall on the phone.
  Example: at 390 px every compact row is at least 44 px high and its time sits in the same column on every row.
  Source: transactions-list-design §14 (CP 6: a fixed time column, at least 44 px on the phone); overrides design §5 "no time".
- **TXLIST-06.6** (screen) Switching density keeps the same transaction at the same place: the held row is the first whose top is at or below the bottom of the pinned area and of any stuck day header. With the Filter panel open, the list holds still and the switch applies when the panel closes; a scroll made meanwhile lets the held row go.
  Example: the user scrolled to the 4 Nov rows, switches from full to compact: the first row at the top of the view is still there afterwards.
  Source: transactions-list-design §14 (CP 6 and "Other rulings": the density anchor; a scroll made while the panel is open).
- **TXLIST-06.7** (data) A per-device "Group neighbouring transactions" setting, "Always", "Compact rows only" (the default), "Full rows only" or "Never", decides which row kinds apply the neighbour rule; the setting itself is CONF's.
  Example: with "Never", compact rows show their normal text, with no line and no dimming; with "Always", full rows group too.
  Source: transactions-list-design §14 (7H; Pavel, 2026-10-30: "can we also implement the neighbour rule for 'Full mode' too? Actually, make it a setting"); TASKS Done "Pavel's answers on the refresh (2026-10-30)".
- **TXLIST-06.8** (screen) With grouping on in full rows, a continuation keeps its own time and amounts. Its description goes where the group's first row has its own: in line 2, muted and smaller, when the first row's title is a merchant, place, transfer or category; as its title when the first row's title is a description. Its account is left out when the whole group is on one account, and its chips are hidden visually but still read out.
  Example: a first row "Rewe · Mitte" (description "weekly shop") then a continuation "milk for Ann": the continuation shows "milk for Ann" as small muted text with no title and no account when both are on Kaspi KZT.
  Source: transactions-list-design §14 (7H; 7L, Pavel, 2026-10-31, which overrides 7H's continuation look).
- **TXLIST-06.9** (screen) In a full-row group a thin line runs down the right edge of the badge column from the first row's badge to the last continuation, and a continuation sits 75 % as far below the row above as a normal row, with no rule between them.
  Example: three grouped rows show one line joining the first row's badge column to the last row, with 12 px between rows where ungrouped rows are 16 px apart.
  Source: transactions-list-design §14 (7L; Pavel, 2026-10-31: "make the neighbours … have less padding … 75% of a regular padding").
- **TXLIST-06.10** (screen) [gap] Compact rows on the phone ignore the picked category in their text (the PC's tags column follows it); no record says whether they should lead with it.
  Example: filter Food on a phone in compact mode: the row "Mixed basket · Demo Utilities +2" shows its first categories, not Food; on the PC the tags column starts with Food.
  Source: transactions-list-design §14 ("Limits found", "Limits, left open"); TASKS To Do "CRUD UI".

## TXLIST-07 See what I spent and earned on a day
The user glances at a day's header to see how much was spent and earned that day, in one currency.
Where: the Transactions page, day headers (phone and PC)

- **TXLIST-07.1** (screen) A day header names the day ("Today" or "Yesterday" before the date where they apply, the year only when it is not the current one) and stays pinned under the toolbar while its rows scroll. The shape of the date and time follows the per-device date and time formats (CONF).
  Example: today's header reads "Today" with the date; one for 26 Oct 2025 viewed in 2026 includes the year.
  Source: transactions-list-design §8 (Header), §14 (CP 2; Pavel's additions: time and date formats, 7B).
- **TXLIST-07.2** (calc) The header adds up what was spent and earned that day in the base currency; the earned part only when there was income, the spent part only when there were expenses; transfers between own accounts count as neither, and a day of transfers only has no totals. From `md` up the parts are labelled "spent" and "earned"; on the phone sign and colour carry them.
  Example: Mon 26 Oct has expenses −23.70 € and −17.50 € and a salary of +2,000.00 €: the header shows −41.20 € spent and +2,000.00 € earned. A day with only a salary shows no spent part.
  Source: transactions-list-design §8 (Header), §14 (Day header; CP 2).
- **TXLIST-07.3** (calc) Each row counts by a side already in the base currency when it has one (exact), else its account side converted at the day's rate.
  Example: base EUR, 1 EUR = 500.00 KZT: a KZT account paying 40.00 € abroad counts exactly 40.00 €; a KZT account paying 12,500.00 KZT counts ≈ 25.00 €.
  Source: transactions-list-design §14 (Day header), §8 (Which rate).
- **TXLIST-07.4** (calc) Where a date has no applied rate for a pair, the newest earlier rate is used for display only; rates for the days on screen are fetched in the background and the ≈ amounts fill in as they arrive, and offline only stored rates are used. Only that day's rows and header redraw.
  Example: 28 Oct has no stored 1 EUR = 500.00 KZT; the newest earlier rate, from 27 Oct, is used for display until the day's own arrives. Where rates come from is RATES'.
  Source: transactions-list-design §8 (Missing rates), §14 (Fixed after the final review: `useDayRates`).
- **TXLIST-07.5** (calc) When some of a day's amounts cannot be converted at all, the header shows a bound and names the missing pair. Where the comparison sign goes follows the "Partly-known totals" setting (CONF): default "at least this much, before the minus", or "mathematically exact", or "after the minus".
  Example: a day with an expense of 25.00 € and one of 30.00 AED with no AED → EUR rate reads "≥ −25.00 €" and "no AED → EUR rate" under the default; "≤ −25.00 €" in the exact style; "−≥25.00 €" after the minus.
  Source: transactions-list-design §8 (Bounds), §14 (Day header; Pavel's additions 7C).
- **TXLIST-07.6** (screen) A day whose only amounts cannot be converted shows them in their own currency with the missing rate named, never a bare ≈.
  Example: a day with only 30.00 AED and no rate shows 30.00 AED and "no AED → EUR rate".
  Source: transactions-list-design §14 (Day header).
- **TXLIST-07.7** (calc) Day headers follow the filters: with accounts, search, merchants, places, journeys or plain tags picked they add up the whole transactions shown; with categories picked, only the matching category parts (each picked category and its sub-categories).
  Example: a split Amazon order Clothing 60.00 € + Office 80.00 € = 140.00 € under a Clothing filter counts 60.00 € in the header, while its row still shows −140.00 € and its line 3 leads "Clothing 60.00 € +1".
  Source: transactions-list-design §7 (Day headers follow the filters; "my call, from the review"), §14 (7K).
- **TXLIST-07.8** (screen) [gap] When a split has two parts in the picked category, the chip shows the first part's amount while the day header adds both; no record says which the chip should show.
  Example: the filter Food, with a row Groceries 12.00 € + Café 8.00 € (both under Food): the header counts 20.00 €, the chip shows 12.00 €.
  Source: transactions-list-design §14 ("Limits found"); TASKS To Do "CRUD UI" (a follow-up of the build).
- **TXLIST-07.9** (screen) A day header's controls and a row's actions that are reached by keyboard are not hidden under the pinned area or a stuck day header.
  Example: Shift+Tab from a row to the previous row's action menu scrolls it clear of the stuck header.
  Source: transactions-list-design §14 (Fixed after the browser check: `usePinnedHeader`).

## TXLIST-08 Go line by line against a bank statement
The user picks one account to match the list with that bank's statement, row by row, and to see the balance after each row.
Where: the Transactions page, one account picked (phone and PC)

- **TXLIST-08.1** (screen) Exactly one account picked turns on the statement mode: rows on the day they happened (overrides ignored), in the order they happened, each with the running balance, the day's flow and end, a statement header, and line 2 without the account. Two or more accounts show the usual all-accounts list, with no balances.
  Example: with Kaspi KZT alone the rows carry balances and "out", "in" and "end"; adding Revolut EUR turns all of that off, and removing Kaspi KZT turns it on for Revolut.
  Source: transactions-list-design §7 (Account), §14 (7K: `statementAccountId`).
- **TXLIST-08.2** (calc) The running balance is the account's balance after the row, in its own currency, in the order the rows happened (the day at the place, the moment, the id).
  Example: Wallet held 1,000.00 € before 26 Oct. Rows: Mon 26 Oct 08:00 Groceries −23.70 € gives 976.30 €; 26 Oct 12:30 Café −2.10 € gives 974.20 €; Tue 27 Oct 09:15 Groceries −9.40 € gives 964.80 €. Newest first the list shows 27 Oct −9.40 / 964.80; 26 Oct −2.10 / 974.20 and −23.70 / 976.30.
  Source: transactions-list-design §6, §3.
- **TXLIST-08.3** (calc) The balance is the account's real balance whatever other filters are on: it is counted over all the account's live rows and the picked rows are shown afterwards, so the balance jumps over the hidden rows like the bank's statement does.
  Example: Wallet with the rows of TXLIST-08.2 and the category Groceries picked shows 27 Oct −9.40 / 964.80 and 26 Oct −23.70 / 976.30: the hidden −2.10 € explains the step from 976.30 € to 964.80 €.
  Source: transactions-list-design §6 ("my call, from the review").
- **TXLIST-08.4** (calc) The balance moves by the account's whole side of each transaction, never by a category part.
  Example: a split order of 140.00 € (Clothing 60.00 € + Office 80.00 €) from a balance of 500.00 € gives 360.00 € under a Clothing filter, not 440.00 €.
  Source: transactions-list-design §6.
- **TXLIST-08.5** (calc) The newest row's balance equals the account's balance on the Accounts page with every row counted, also where a later moment sits on an earlier day.
  Example: a Berlin 23:00 row on the 26th sits below a Tbilisi 01:00 row on the 27th (an earlier instant); the top row's balance includes both, and the Accounts page shows the same.
  Source: transactions-list-design §6, §14 (Fixed after the final review); see ACCT-13.4.
- **TXLIST-08.6** (calc) A transfer is seen from the picked account: its side first, "−" when money leaves it, "+" when it arrives, in normal text; the balance moves by that side.
  Example: a transfer of 100.00 € from Wallet to Revolut EUR shows −100.00 € in Wallet's statement and +100.00 € in Revolut's.
  Source: transactions-list-design §4 (Kinds, "my call"), §14 (Transfers in normal text).
- **TXLIST-08.7** (calc) The day header in a statement shows the account's flow, "out" and "in" in its currency (transfers included), and "end", the account's true end-of-day balance after the day's last row among all its live rows, whatever the other filters hide. The flow follows the filters; "end" does not, so under a filter they need not add up.
  Example: Wallet's 26 Oct (TXLIST-08.2): out 25.80 €, end 974.20 €. With Groceries picked: out 23.70 €, end still 974.20 €.
  Source: transactions-list-design §14 (CP 2; Ruling (2026-10-30): `end` is the true end of day, Pavel's call 10).
- **TXLIST-08.8** (screen) On the PC a pinned statement header shows the account's name, "Statement · rows on the day they happened · balance after each row" and "balance now"; on the phone, the account's chip in the chip row carries its balance beside it.
  Example: Wallet picked on the PC: the header names Wallet and shows "balance now" and the line "Statement · rows on the day they happened · balance after each row".
  Source: transactions-list-design §14 (CP 1, CP 5).
- **TXLIST-08.9** (calc) "Balance now" is the balance after the account's last row on or before today (zero when none); under the Balances setting "Including later rows" it is the cached balance (every row counted). It shows with the account at once but waits for its own account's figure, never showing zero or the previous account's.
  Example: today is 9 Dec, Wallet ends 8 Dec at 500.00 €, a −40.00 € row is dated 12 Dec: "balance now" reads 500.00 € by default and 460.00 € with "Including later rows".
  Source: transactions-list-design §14 (final review: "balance now is the balance as of today"; "waits for its own account's balances"; The Balances setting, Pavel, 2026-10-30); TASKS Done "Pavel's answers on the refresh (2026-10-30)"; see ACCT-02.6.
- **TXLIST-08.10** (screen) The balance shows in both densities on every device: on the PC as a "Balance" column, on the phone as the last amount line after a light "= ". Its column stays at least 7 rem wide and grows with a longer balance, and a negative balance prints a real minus sign.
  Example: at 390 px a row ends "= 964.80 €"; at 1280 px the same row has 964.80 € in the Balance column.
  Source: transactions-list-design §14 (CP 5, which overrides §6 and §14 "Balance column from `sm`"; Balance column).
- **TXLIST-08.11** (screen) "Correct balance" beside "balance now" (PC) and "Correct" beside the account chip's balance (phone) open the correction dialog.
  Example: Wallet picked on the PC: the statement header has "Correct balance" next to "balance now".
  Source: balance-corrections-design §5; ACCT-07.3 holds the dialog.

## TXLIST-09 Narrow the list by account and tag
The user finds rows from certain accounts or with certain categories, merchants, places, journeys or tags.
Where: the Transactions page, the Filter panel and the chips (phone and PC)

- **TXLIST-09.1** (screen) The toolbar always has a search box (an icon on the phone, TXLIST-10.4) and a Filter button with the number of active filters ("Filter •2"); every account and tag picked counts, the search and a jump do not.
  Example: two accounts and one category picked read "Filter •3", whatever the search says.
  Source: transactions-list-design §2 (Filter bar), §14 (7K, 7J).
- **TXLIST-09.2** (screen) The Filter panel holds, in order, Account, Category, Merchant, Location, Journey and Tag (the plain tags), each a multi-select, then Jump to a date; on the phone it also holds "Rows". Picking in an account or tag list keeps the panel open.
  Example: the user picks two categories one after the other without the panel closing.
  Source: transactions-list-design §14 (7K; CP 1), §2.
- **TXLIST-09.3** (screen) The account list shows the accounts in their groups as the Accounts page orders them (a group's name, then "Other accounts", or "Accounts" when there are no groups), then "Archived", whose accounts are offered but marked as archived.
  Example: groups Daily and Savings, N26 in none, "Old card" archived: the list reads Daily, Savings, Other accounts (N26), Archived (Old card).
  Source: transactions-list-design §7 (Account), §14 (7K, "my call"); the design's "(archived)" mark.
- **TXLIST-09.4** (screen) A row matches the accounts picked when either of its sides is on one of them; a transfer between two picked accounts shows once.
  Example: Wallet and Revolut EUR picked: a transfer Wallet → Revolut EUR is one row; an expense from N26 is not shown.
  Source: transactions-list-design §7 (Account), §14 (7K: `accountIds`).
- **TXLIST-09.5** (screen) Each tag kind's list holds only that kind's tags in their tree, indented by level, named by their path for screen readers, with type-to-search that shows each found tag's whole path; archived tags stay in place, marked.
  Example: the Category list shows Food, indented Groceries, indented Café; typing "gro" shows "Food › Groceries" unindented.
  Source: transactions-list-design §7 (Category, Merchant, …), §14 (7K).
- **TXLIST-09.6** (calc) Each picked tag includes its sub-tags: a category matches when any of the transaction's parts is that category or below it; a journey matches its sub-journeys.
  Example: Food is picked; a transaction with parts Groceries (under Food) and Household matches through Groceries.
  Source: transactions-list-design §7 (Category, …), §14 (7K).
- **TXLIST-09.7** (calc) Values within the accounts or within one kind are alternatives (any will do); the accounts, every kind with a pick and the search must all match.
  Example: categories Groceries or Café, journey Georgia 2026, and the search "tbilisi": a row must carry Groceries or Café, be in Georgia 2026 and match "tbilisi".
  Source: transactions-list-design §7 (intro; Pavel, 2026-10-30: "(category-A OR category-B) AND (journey)"), §14 (7K).
- **TXLIST-09.8** (screen) Each picked account and tag is a chip under the bar, named by its kind from `md` up ("Account: Kaspi KZT ×", "Category: Food › Groceries ×") and by its own name alone on the phone; its button is always named in full ("Remove filter Category: Food › Groceries"). Removing one removes only that value; the row of chips scrolls sideways on the phone. Clear filters empties them all.
  Example: with accounts Kaspi KZT and Revolut EUR picked, removing Kaspi KZT leaves Revolut EUR and turns the statement on for it.
  Source: transactions-list-design §2 (Filter bar), §14 (7K, CP 1).
- **TXLIST-09.9** (screen) The filters are kept in the address: `account`, one parameter per kind (`category`, `merchant`, `location`, `journey`, `tag`), each a comma-separated list of ids, and `q` for the search; a reload keeps them and an address can be shared as a link.
  Example: `?category=a1,b2&journey=c3&q=rewe` reopens with categories a1 and b2, journey c3 and the search "rewe".
  Source: transactions-list-design §7 (intro, "my call"), §14 (7K: URL).
- **TXLIST-09.10** (data) On opening, each id in the address is put right and the address is rewritten when it does not read so: a merged tag becomes the tag it went into, a tag is put under its own kind (an old `?tag=<id>` naming a category becomes `category=`), a deleted or unknown tag or account is dropped, and a repeated id is kept once.
  Example: `?tag=<id of the category Food>` opens as `?category=<that id>`; a link naming a deleted tag opens with no chip for it.
  Source: transactions-list-design §14 ("Stale filters in the URL"; 7K: `repairFilter`).
- **TXLIST-09.11** (screen) While the Filter panel is open the list holds still and changes when the panel closes (on a phone with the Filter button in the top bar the panel survives a scroll); Escape closes the panel from a field in it, and the focus then stays on the Filter button.
  Example: the user picks a category, the rows underneath do not move; closing the panel loads the filtered list.
  Source: transactions-list-design §14 (Opening position; Refresh round 2 call on the phone's top bar).
- **TXLIST-09.12** (screen) [gap] There is no date-range filter: the records name it as not built and decide nothing about it (Jump to a date moves the list and filters nothing).
  Example: the user wants only rows of 1 to 15 Nov: the only way is to jump to 15 Nov and scroll; whether a range filter is wanted is not decided.
  Source: TASKS To Do "CRUD UI" (Transactions: "Not built: a date range filter").

## TXLIST-10 Find one transaction by what I remember of it
The user types a word to find a transaction every couple of months.
Where: the Transactions page, the search (phone and PC)

- **TXLIST-10.1** (calc) The search is case-insensitive and looks in the description and in the names and other names of the transaction's merchant, place, journey, categories and plain tags; it folds case beyond ASCII.
  Example: "café" and "CAFÉ" both find a row whose description is "Café Bonanza".
  Source: transactions-list-design §7 (Text search); TASKS Done "Transactions list (read-only)" ("folding case beyond ASCII").
- **TXLIST-10.2** (calc) A tag's name finds only the transactions that carry that tag itself, not those of its sub-tags; the names of deleted tags find nothing (a merged tag's names live on the tag it went into).
  Example: "food" finds a row tagged Food but not one tagged Groceries under Food; the old name of a merged tag finds the rows of the tag it went into.
  Source: transactions-list-design §7 (Text search; "my calls").
- **TXLIST-10.3** (screen) The search combines with the other filters (every one must match), is written to the address as `q` after a pause (250 ms), and opens the new list like any filter change (TXLIST-12).
  Example: the user types "rewe" with Kaspi KZT picked: only Kaspi rows mentioning Rewe remain, and the address carries `q=rewe`.
  Source: transactions-list-design §7; transactions-list-plan Task 9 (debounced 250 ms into `q`).
- **TXLIST-10.4** (screen) On the phone the search is an icon button; the field replaces the title while open, stays open while a search is active, and Close clears it and gives the focus back to the search button. On the PC the field is always visible. Typing keeps the focus in the field.
  Example: at 390 px the user taps the search icon, types "rewe", and taps Close: the text is gone and the focus is on the search icon.
  Source: transactions-list-design §14 (CP 1, Refresh round 2 calls; Opening position: the search box keeps the focus while typing).
- **TXLIST-10.5** (calc) [gap] The search folds case but not accents, so "cafe" does not find "Café"; the records list this as a known limit and decide nothing.
  Example: "cafe" finds nothing in a list with the row "Café Bonanza"; whether it should is not decided.
  Source: transactions-list-design §14 ("Limits found"); TASKS To Do "CRUD UI" (a follow-up of the build).

## TXLIST-11 Jump to an old date
The user wants the list at 14 September without scrolling there, and to come back to today.
Where: the Transactions page, the Filter panel's "Jump to a date" (phone and PC)

- **TXLIST-11.1** (screen) Jump to a date is a move, not a filter: it has no chip and is not counted on the Filter button. It moves the same list (same search, accounts and tags) so that the day, or the nearest earlier day with rows (else the list's oldest day), sits right under the pinned area, at once, with the page above it already loaded.
  Example: 14 Sep has no rows, 11 Sep has: the list opens with 11 Sep's header under the toolbar and the newer days above it.
  Source: transactions-list-design §7 (Jump to a date), §14 (7J; Pavel, 2026-10-30: "Can 'jump to the date' be a 'jump to the date', and not a filter?").
- **TXLIST-11.2** (screen) Scrolling up from a jump loads the newer days a page at a time, up to today, with the row in view held in place; only then does the Future block appear above.
  Example: from 11 Sep the reader scrolls up; the rows of 12 Sep to today appear above without the view shifting.
  Source: transactions-list-design §14 (7J: `loadNewer`).
- **TXLIST-11.3** (screen) "Back to today" is the first item of the pinned row, before the chips; it shows while the list is moved, from the jump until pressed, also after scrolling up to today, so the pinned area does not change height under the reader. It shows by the day of the list on screen, not by the address.
  Example: after the jump to 11 Sep, Back to today shows; the reader scrolls up to today and it is still there until pressed.
  Source: transactions-list-design §14 (CP 1.4; 7J; 7L: "Back to today shows by the day of the list on screen").
- **TXLIST-11.4** (screen) The day stays in the address as `at`; a reload opens there again, picking the same day again moves back there, a day from today on is today's list, and an old `date` parameter is dropped.
  Example: `?at=2026-09-11` reloads at 11 Sep; picking today's date opens the list at today with no `at`.
  Source: transactions-list-design §14 (7J).
- **TXLIST-11.5** (screen) A day picked in the calendar closes the Filter panel and moves the list in one render, with the focus on the Filter button; a typed day waits for Enter or a tap outside the panel; Escape closes the panel and drops it. A jump wins over an account or tag picked, or a density switch held, in the same visit.
  Example: the user picks Rewe and then 11 Sep in one visit: the list moves once, to 11 Sep with the Rewe filter, not to today first.
  Source: transactions-list-design §14 (7L; Pavel, 2026-10-31: "When I choose a date in the picker, the list flashes and then returns back to where it was").
- **TXLIST-11.6** (data) In a statement the balances and "end" of days above a jump come from all the account's rows, like any other day.
  Example: Wallet's statement jumped to 11 Sep shows the right balance on rows of the loaded days above it.
  Source: transactions-list-design §14 (7J).
- **TXLIST-11.7** (screen) [gap] A date typed into the Jump to a date field in ISO form is rewritten by the picker as it is typed ("2026-10-15" becomes "2026-10-051"), so Enter goes to 1 Oct instead of 15 Oct; the expected behaviour is a typed day moving to that day, as in the transaction dialog's date field. Picking in the calendar works.
  Example: the user types 2026-10-15 and presses Enter: the list moves to 1 Oct; expected: 15 Oct.
  Source: TASKS Known defects / open decisions (the DatePicker rewrite; "Still open in the Transactions filter's 'Jump to a date'"); transactions-list-design §14 (7L: the typed day).

## TXLIST-12 Change a filter without losing my place
The user scrolled months down, then narrows the list by a merchant or category and wants to stay at that time.
Where: the Transactions page (phone and PC)

- **TXLIST-12.1** (screen) A change of the filters (each change of the search text, an account or tag picked, a chip removed, Clear filters) opens the new list at the day on screen, taken as the day of the first row that starts below the pinned area and any stuck day header, or the nearest earlier day the new filters have, as a jump (`at`, Back to today).
  Example: the reader is at the rows of 12 Aug and picks the merchant Rewe: the list opens with 12 Aug's header under the toolbar, or, if Rewe has no rows then, the nearest earlier day with Rewe rows.
  Source: transactions-list-design §14 (7N; Pavel, 2026-10-31: "remember the current date on the screen before updating the list … all the time I spent scrolling down, was lost"); overrides 7J's "every change of the filters reopens at today" (the controller's call, open to Pavel's veto).
- **TXLIST-12.2** (screen) From today's position (today or a day after it on screen, or the top of a list that reaches today) nothing changes: the list opens at today with the Future block and no `at`.
  Example: the reader is at the top of the list and picks a category: the list opens at today.
  Source: transactions-list-design §14 (7N).
- **TXLIST-12.3** (screen) The place does not drift: while the list still shows the day the page last put it at, the place stays that day (the address's), not the nearest earlier day the list landed on; once the reader scrolls to another day, that day wins.
  Example: the user jumps to 14 Sep, the list lands on 11 Sep; typing a search keeps opening at 14 Sep until the reader scrolls elsewhere.
  Source: transactions-list-design §14 (7N: `readerPlace`; "the controller's ruling (review)", with its cost: right after a jump a change can open between the two days).
- **TXLIST-12.4** (screen) While a move is still loading, a change made then opens where the move goes, not at the old list's day; a list with nothing matching keeps its day, so Clear filters goes back to it.
  Example: a jump to 11 Sep is still loading and the user picks a tag: the new list opens near 11 Sep, not at the old day.
  Source: transactions-list-design §14 (7N, review).
- **TXLIST-12.5** (screen) The Filter panel takes the day as it opens (and again as the reader scrolls before the first pick on a phone with Filter in the top bar); every pick in it writes that day, and the list opens there when the panel closes.
  Example: the reader opens the panel at 12 Aug and picks two merchants; closing the panel opens the list at 12 Aug.
  Source: transactions-list-design §14 (7N).
- **TXLIST-12.6** (screen) After removing a chip, Back to today or Clear filters, the focus goes to the page's scroller, never to the body, so keyboard scrolling continues; the search box keeps the focus while typing.
  Example: the user presses Clear filters with the keyboard and then Page Down: the list scrolls.
  Source: transactions-list-design §14 (Fixed after the browser check: `focusScrollerOf`; Opening position).

## TXLIST-13 See balance corrections among my transactions
The user entered a balance correction and wants to see it in the list in its place, with its difference.
Where: the Transactions page (phone and PC)

- **TXLIST-13.1** (screen) A correction is a row of the list, in the list's order among the transactions (the day, then the instant; at the same instant after the transactions). Its badge is a bullseye and its title "Balance correction", followed by the account and the note.
  Example: Wallet's correction on Mon 26 Oct 18:00 sits under the 26 Oct header after the 09:00 expense, titled "Balance correction · Wallet · counted the wallet".
  Source: balance-corrections-design §3, §4 (The row); TASKS Done "Balance corrections" (Transactions list).
- **TXLIST-13.2** (screen) The amount column shows the difference, faint and signed, with its source as the title; the difference is the typed amount minus the balance just before.
  Example: Wallet held 140.00 € before; the user typed 123.79 €: the row shows −16.21 € faint, titled "123.79 € counted, 140.00 € in the app before".
  Source: balance-corrections-design §1, §4; see ACCT-07.1.
- **TXLIST-13.3** (screen) In a statement the Balance column shows the amount typed, in plain text; in the all-accounts list line 2 says "set to <amount>".
  Example: Wallet's statement row shows 123.79 € in the Balance column; the all-accounts list shows "set to 123.79 €" on line 2.
  Source: balance-corrections-design §4 (The row).
- **TXLIST-13.4** (screen) A correction never shows under a category or tag filter, since it carries none; under a search it shows only when its note matches; an account filter shows the corrections of the accounts picked.
  Example: with the category Groceries picked the correction is hidden; searching "counted" shows it when its note reads "counted the wallet"; picking Wallet shows Wallet's corrections only.
  Source: balance-corrections-design §4, "Calls made" (The Transactions list); TASKS Done "Balance corrections" (Transactions list).
- **TXLIST-13.5** (calc) A day header's "spent" and "earned" never count a correction; a statement's "out" and "in" count only transactions, while "end" includes it.
  Example: Wallet holds 150.00 € before Mon 26 Oct: an expense −10.00 € at 09:00 makes 140.00 €; a correction at 18:00 to 123.79 € makes the day's out 10.00 €, in 0.00 € and end 123.79 €; the header's spent is 10.00 €.
  Source: balance-corrections-design §4 (The day header), §7, "Calls made" (The Transactions list, "May be controversial": out and in no longer explain end).
- **TXLIST-13.6** (calc) After a correction the running balance continues from the amount typed.
  Example: after the correction of TXLIST-13.5, Tue 27 Oct has an expense −3.79 €: its balance is 120.00 €.
  Source: balance-corrections-design §3 (The statement's running balance).
- **TXLIST-13.7** (screen) Clicking a correction's row opens the correction dialog to edit it, not the transaction dialog.
  Example: the user clicks the "Balance correction" row: the correction dialog opens with 123.79 €. The dialog is ACCT-08's.
  Source: balance-corrections-design §4 (Clicking the row); ACCT-08.1.
- **TXLIST-13.8** (screen) [gap] How a correction looks in compact rows, and whether it takes part in the neighbour rule, is not recorded; only the full row is described.
  Example: the user switches Wallet's statement to compact: whether the correction shows as one line with its difference and the typed balance is not in the records.
  Source: balance-corrections-design §4 (describes the row without naming a density).
- **TXLIST-13.9** (screen) [gap] A correction dated after today and the Future bar are not covered: whether it sits among the future days, counts in N, and is faded is not recorded.
  Example: a correction dated 12 Dec seen on 9 Dec: whether it sits in the Future block is not in the records, though it counts in "Including later rows" (ACCT-02.3).
  Source: balance-corrections-design §6 (A correction in the future: only the balances); transactions-list-design §3, §14 (CP 3).

## TXLIST-14 See what an import brought in
After importing a bank statement the user looks at exactly the rows that import wrote or added to.
Where: the Transactions page, the "From the import of …" chip (phone and PC)

- **TXLIST-14.1** (screen) "Show these <n> in Transactions" on an import's result opens the list at `?imported=<stamp>`, showing the rows that import wrote or added to, with a chip "From the import of <day, time>". Removing the chip removes `imported` from the address.
  Example: an import of 9 Dec 2026 14:05 wrote 3 new rows and added the bank's data to 2 rows the user had typed: the list shows those 5 rows under the chip, and the chip's button clears the filter.
  Source: import-page-plan Task P7 (the Transactions page); CLAUDE.md "Workflow" (`importedAt`, URL `imported=`); STAGE holds the result page and its button.
- **TXLIST-14.2** (screen) An imported transaction is drawn as any other row of the list; only the Import review draws guesses faint (`guessed`), with their source on hover.
  Example: a row the import created shows its merchant and category in normal text on the Transactions page, and the same fields faint on the review page.
  Source: CLAUDE.md "UI rules" ("A Transactions row … takes `guessed` … the import's review uses it"); import-map ("the Transactions row of a line").
- **TXLIST-14.3** (screen) [gap] Whether the import chip counts on the Filter button, combines with other filters and the search (and so can leave "Nothing matches"), and goes with Clear filters is not recorded.
  Example: with the import chip on, the user picks the category Groceries: whether the list shows only the import's Groceries rows and the button reads "Filter •1" is not in the records.
  Source: CLAUDE.md "Workflow" (`matchesListFilter` ignores `importedAt`); import-page-plan Task P7; transactions-list-design §14 (7K counts accounts and tags).
- **TXLIST-14.4** (screen) [gap] What the list shows once the import is undone (its rows gone or reverted) while `imported=<stamp>` is open or reloaded is not recorded.
  Example: the user opens the chip's list, undoes the import on the Import page, and returns: whether the list is empty, shows "Nothing matches" or drops the chip is not in the records.
  Source: import-page-plan Task P7 ("the rows whose live import lines carry that stamp"); import-map ("Undo of the last Import").

## TXLIST-15 Hide amounts while someone looks
The user turns on Hide amounts in a public place and wants no figure on the page readable.
Where: the Transactions page (phone and PC); the setting itself is APP's

- **TXLIST-15.1** (screen) Every amount on the page goes through the Hide amounts setting: rows, ≈ lines, balances, the chip's balance, the statement header, the day headers and a statement's flow and end. Showing one amount of a row shows all of that row's amounts.
  Example: with Hide on, a −23.70 € row, its ≈ line and its balance are blurred; tapping the amount shows all three until the user leaves the page.
  Source: transactions-list-design §8 (Hide amounts), §14 (Hide amounts; CP 7).
- **TXLIST-15.2** (screen) Hiding keeps the "−" and "+" signs, the colours, and a day header's sign and relation; on the phone the "= " before a hidden balance still shows that a balance exists.
  Example: with Hide on, the day header still reads "−" with a blurred number, and the income stays green.
  Source: transactions-list-design §14 (Hide amounts; Refresh round 2 calls: `keepSign`; "Limits, left open").
- **TXLIST-15.3** (screen) The page has its own toggle: an icon button in the phone's top bar and a labelled button on the PC, filled while on, with `aria-pressed`, flipping the same per-device setting as Settings. It never sits inside another button.
  Example: pressing it on the phone blurs the figures; Settings shows the setting on.
  Source: transactions-list-design §14 (CP 7; calls: the Hide amounts toggle).

## TXLIST-16 Use the page on a phone and on a PC
The user uses the same page on both, with one rule for which is which.
Where: the Transactions page (phone and PC)

- **TXLIST-16.1** (screen) Phone means below `md` (768 px), for every phone-versus-PC switch of this page; the same rows are used on both, and on a PC they sit in a centred column up to `max-w-5xl`.
  Example: at 700 px wide the page is in phone layout; at 800 px in PC layout.
  Source: transactions-list-design §2 (Layout), §14 (Calls made; Other rulings: One phone width, Pavel); overrides the `sm` (640 px) breakpoints of §14 "Balance column".
- **TXLIST-16.2** (screen) On the PC the title "Transactions" is at the left of the one pinned toolbar row. On a phone with the nav at the top, the app's top bar shows ☰ · the title · search, Filter and Hide amounts · ⚙, and the page keeps its own heading for screen readers only.
  Example: at 390 px with the nav at the top, the top bar holds the title and the three actions and there is no second title on the page.
  Source: transactions-list-design §14 (CP 1; Other rulings: No duplicate page titles).
- **TXLIST-16.3** (screen) Everything that stays at the top lives in one pinned area: the toolbar, the chips, Back to today and the statement header. With no filter it takes no space on the phone.
  Example: at 390 px with no filters the first day header starts right under the top bar, with no blank band.
  Source: transactions-list-design §14 (CP 1; "The browser check").
- **TXLIST-16.4** (screen) [gap] Where the phone's title and actions go with the navigation at the bottom is partly recorded: the search is an icon button there too, but the rest of the row is not described.
  Example: a phone with the bottom navigation: the search is an icon; where Filter and Hide amounts sit is not in the records.
  Source: transactions-list-design §14 (CP 1; Refresh round 2 calls: "Phone search sits behind an icon button whatever the nav position"; "Title and actions go in the top bar only below `md`").

## TXLIST-17 Open, add and edit from the list
The user taps a row to fix it, adds a new one, and expects the list to follow.
Where: the Transactions page (phone and PC); the dialog is TXN's

- **TXLIST-17.1** (screen) A row is clickable: a tap or click on it opens the dialog to edit it (`?edit=<id>`); a row looks clickable. A row's button is named for its target ("Edit Rewe"). New entries come from the phone's floating button and the PC's Add (key N). This replaces the first slice's read-only rows.
  Example: the user taps the Rewe row: the dialog opens with its fields; at the PC, pressing N opens a new one.
  Source: TASKS Done "Transaction dialog" (Opening it); CLAUDE.md "UI rules"; overrides TASKS Done "Transactions list" ("read-only, no row is clickable") and design §2 (Read-only).
- **TXLIST-17.2** (screen) After a save the list keeps the reader's place; at today's opening position it shows the new row.
  Example: the reader is at today and saves an expense dated now: the new row appears at the top of today; one scrolled to 12 Aug stays there.
  Source: TASKS Done "Transaction dialog" (Saving: "The list keeps the reader's place; at today's opening position it shows the new row").
- **TXLIST-17.3** (screen) The list reloads when the page is shown again, so what another device synced appears; the first slice needed no live update while the page is open.
  Example: the user syncs in Settings, returns to Transactions: the new rows are there.
  Source: transactions-list-design §10 (Data and state).
- **TXLIST-17.4** (sync) [gap] Whether rows a sync brings in while the page is open appear without leaving it, and whether the page's day totals and balances then update, is not recorded after the dialog was added.
  Example: a sync finishes in the background while the list is open and one row of 5 Dec is new: whether it appears at once is not in the records.
  Source: transactions-list-design §10 ("live updates while it is open are not needed in this slice"); SYNC holds when sync runs.
- **TXLIST-17.5** (screen) After a delete, the page's toast offers Undo for 10 seconds, and Undo brings the row back into its place in the list.
  Example: the user deletes the Rewe row, the toast offers Undo, and Undo puts the row back under its day.
  Source: TASKS Done "Transaction dialog" (Delete and Undo); the dialog's side is TXN's.

## Decided, not built yet

- A bottom search bar on the phone (CP 1.5) and a PC Filter panel that is always open (CP 5.3): not built, stay in TASKS (Pavel, 2026-10-30). Source: TASKS To Do "CRUD UI" (Follow-ups from the refresh).
- "Show its transactions" links from the Tags and Accounts pages into the filtered list; the filter addresses make them possible. Source: transactions-list-design §1 (Non-goals); TASKS To Do "CRUD UI"; ACCT's "Decided, not built yet".

## Declined or undecided

- Selecting rows, reports and period totals, "who entered a row": non-goals of the list's first slice, not decided later. Source: transactions-list-design §1 (Non-goals).
- Whether three years of rows scroll smoothly on a mid-range phone (virtualisation): not measured, undecided. Source: transactions-list-design §13, §14 (Pages); TASKS To Do "CRUD UI".
- Accent-insensitive search: a known limit, undecided (see TXLIST-10.5). Source: transactions-list-design §14 ("Limits found"); TASKS To Do "CRUD UI".
- A date-range filter: not built, undecided (see TXLIST-09.12). Source: TASKS To Do "CRUD UI".
- A tiny negative approximation that rounds to zero keeps its minus ("−0 sat", "−0.00€"), and a sub-unit approximation shows at most two decimals: left open. Source: transactions-list-design §14 ("Limits, left open").
- A list of the iOS Safari behaviours (no native scroll anchoring: the Future bar's and density switch's hold; the page-up hold above a jump): unverified, checked in Chrome only. Source: transactions-list-design §14 ("Limits, left open"); TASKS To Do "CRUD UI".
- The phone's "= " before a hidden balance shows that a balance exists, and a hidden Accounts total without its sign shows its flipped relation: noted, no decision. Source: transactions-list-design §14 ("Limits, left open").
- The DatePickers' month names in the Day first and Month first orders come from PrimeVue's locale (English), not the browser's. Source: transactions-list-design §14 ("Limits, left open").
- On the PC and with the nav at the bottom, a Filter-panel pick that makes the list shorter than the scroll offset closes the panel (the list then opens at the reader's day): a known limit. Source: TASKS Known defects / open decisions.
- A group's header that wraps to three lines under Hide amounts could still cover part of a focused row action: the scroll margin is a fixed 3.5rem, not measured. Source: transactions-list-design §14 ("Limits, left open").
- A warning for two corrections close together, a "checked on" marker and a report line for corrections: not built, no decision either way (see ACCT's lists). Source: balance-corrections-design "Calls made" (Not built).

## Gaps and conflicts

- TXLIST-03.10 [gap] What a row's own ≈ line shows when no rate exists for its pair.
- TXLIST-06.10 [gap] Compact rows on the phone ignore the picked category in their text.
- TXLIST-07.8 [gap] A split with two parts in the picked category: the chip shows one part, the header adds both.
- TXLIST-09.12 [gap] There is no date-range filter.
- TXLIST-10.5 [gap] The search folds case, not accents.
- TXLIST-11.7 [gap] A typed ISO date in Jump to a date is rewritten by the picker.
- TXLIST-13.8 [gap] How a correction looks in compact rows and in the neighbour rule.
- TXLIST-13.9 [gap] A correction dated after today and the Future bar.
- TXLIST-14.3 [gap] How the import chip combines with other filters, the Filter count and Clear filters.
- TXLIST-14.4 [gap] The list under `imported=<stamp>` after the import is undone.
- TXLIST-16.4 [gap] The phone's title and actions with the navigation at the bottom.
- TXLIST-17.4 [gap] Rows a sync brings in while the list is open.

## Boundary notes

- Which calendar day and zone a moment has, the order across zones, daylight-saving changes, "today" and rows after today are TZ's; TXLIST-01.2, 01.8, 02.4 and 04.1 say only what the list shows and refer to it. The grouping of rows under overrides (TXLIST-04) is written here because the README lists day headers under TXLIST and the order of rows under TZ: TZ may restate the zone side.
- "Show by currency" is on the Accounts page (ACCT-12); the Balances setting itself, the date and time formats, "Partly-known totals" and "Group neighbouring transactions" are CONF's settings; TXLIST only states what the list does under them. Hide amounts as a setting is APP's.
- The correction dialog, the difference's definition and how a correction sets the balance are ACCT-07 to ACCT-10; TXLIST-13 holds only the row in the list. The "Correct" buttons on the Accounts page are ACCT-07.3.
- The transaction dialog, its Undo toast and the add button's behaviour are TXN's; TXLIST-17 holds what the list does around them. The row's action menu (`•••`) is mentioned in the records only in passing, with no list of items, so no rule is written; TXN or a later pass should own it.
- The import result's page, its "Show these … in Transactions" button, Undo and the review's faint guesses are STAGE's and MATCH's; TXLIST-14 holds the chip and the filtered list only.
- Rates for ≈ amounts, which provider and fallback, and how money is written (symbols, minus sign, BTC units) are RATES'; TXLIST-03 and TXLIST-07 state the layout and the choices the list makes (which rate's day, a bound, the base currency).
- The dev-only "Add demo transactions" button is a Settings/Developer feature (CONF); the list's demo mix is test data, not a rule.
- The 85 % fade of a not-yet-happened row and the grey block of the Future bar are visual; they are kept as rules because Pavel asked for them in words (TXLIST-05.1, 05.3).
- README: its areas table lists TXLIST as holding "balance corrections as rows of the list" while ACCT-08.1 already points to it; no change needed. The README gives no way to mark a rule a known defect that contradicts its own intended behaviour (TXLIST-11.7 is written as a [gap] for that reason).
