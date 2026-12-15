# Import, what each line becomes: stories

> **Synthetic data.** Every amount, name, card tail and other value in this file is synthetic (invented or generalised), never copied from a real statement. Use only synthetic data in this file (MTKR-281).

Prefix: MATCH
Mined: 2026-12-09 at commit a5e2a9e from the docs; compared with the tests and the code on 2026-12-10 (docs/stories/coverage/import-matching.md). Rules sourced to the app say so in Source.
Sources: docs/plans/2026-11-28-import-decisions.md ("decisions": rounds 1–10, the review page R1.x, the context page R2.x with Claude's readings C1–C8, the chat answers, and "2026-12-09: answers on the build's calls (retro page)"); docs/plans/2026-11-28-import-design.md ("import-design") §1, §2, §6.1, §6.2, §6.4–§6.6, §7, §7.1, §7.2, §8, §9.1–§9.5, §9.7, §10, §11.1, §16, §17; docs/import-map.md; docs/plans/2026-11-28-import-engine-plan.md Task 6 (the tolerance defaults), "Calls made while planning" ("engine planning call N") and "Calls made while building" ("engine call N"); docs/plans/2026-11-28-import-page-plan.md Tasks P3, P5, P8, "Calls made while planning" ("page planning call N") and "Calls made while building" ("page call N"); the build records in the main checkout's .superpowers/sdd/2026-11-28-import/: progress.md (Pavel's confirmations of 2026-11-29 and 2026-12-01; the merge into main on 2026-12-09), calls-wave6-night.md, calls-wave7.md, rulings-wave8.md, handover-3.md, engine-constraints.md, final-review-4.md; TASKS.md "Import"; REQUIREMENTS.md "Accounts", "Import"; CLAUDE.md "Tags", "JSON columns", "Primary keys", "UI rules".

## MATCH-01 Don't get a payment I already typed added twice
The user typed some payments at the till; when the bank statement comes, each such line has to be recognised as that payment and add to it, not become a second transaction.
Where: the Import page, the review (phone and PC)

- **MATCH-01.1** (calc) A statement line with a time of day is the same payment as one of the user's rows when the row has a leg on the line's account, the row's amount on that account equals the line's account-side amount (for Revolut, Amount − Fee) or is within one minor unit of it, and the two moments are no more than 60 seconds apart. See also TZ-11.6.
  Example: the user typed −8.60 € at Edeka on Revolut EUR at 11:42:20 on 4 Mar. The CSV line says −8.60 €, fee 0.00, started 11:42:55: 35 s apart, so the line adds to his row. A line of −8.61 € at the same time is also a candidate (one cent off); a line at 11:43:40 (80 s away) is not.
  Source: decisions Round 3 (Pavel: "on amount – prioritise the exact match, but I suppose ±0.01 EUR or whatever the currency minimal amount is is good for matching. On time – should be exact within minute, seconds may be any."), Round 4.1, review page R1.10 (OK); import-design §8.1.
- **MATCH-01.2** (calc) Both moments are compared as instants, the row's from its stored wall time and zone and the line's from the zone its file is read in, so a row typed in another zone pairs with the bank's line at the same instant, and two payments whole hours apart never pair.
  Example: in Yerevan (UTC+4) the user typed −15.00 € on Revolut EUR at 17:20:10 on 5 Mar (13:20:10 UTC); the CSV line, read in Berlin time (UTC+1), says 14:20:30 (13:20:30 UTC): 20 s apart, a pair. With two rows of −2.50 € at 09:05:00 and 13:05:00 Berlin time, a line at 13:05:20 is matched only with the 13:05 row.
  Source: decisions Round 3 (Pavel: "If I did the transaction on local device in UTC+1, but the Kazakhstan bank is in UTC+5, expect difference of 4 hours in the report – but still the same minute."), Round 4.1 (Pavel: "Right."); import-design §8.1. Which zone a file is read in is TZ's.
- **MATCH-01.3** (calc) A row whose time was typed without seconds (":00", typed by the user or of unknown source) stands for its whole minute: a line pairs with it from 60 seconds before that minute to 120 seconds after the minute's start. Every other row keeps ±60 s around its instant.
  Example: the user typed "19:05" for a −4.20 € kiosk payment (stored as 19:05:00, typed). A bank line at 19:06:45, 105 s after 19:05:00, pairs with it; one at 19:07:30 (150 s) does not. A row saved at 19:05:00 with its time from "now" has no such window: the 19:06:45 line is too far to add to it by this rule (MATCH-04.2 covers it).
  Source: import-design §8.1 (the note of 2026-12-01, confirmed by Pavel: "Calls seem good, thanks."); engine call 152; progress.md "Pavel's answers (via brainstormer, 2026-12-01)".
- **MATCH-01.4** (calc) When several rows fit, scores break the tie: 100 for the exact amount and 50 for one minor unit off, at most 10 for a nearer time, 20 for the same merchant (the line's guess and the row's merchant) and 10 for a city that agrees (MATCH-17.1). The best row is taken only when it leads the next by at least 20 points; otherwise the line waits listing them. A nearer time alone never gives that lead.
  Example: a line of −6.00 € at 08:30:30, row A −6.00 € at 08:30:10, row B −6.00 € at 08:30:50, neither with a merchant: no 20-point lead, so the line waits listing both. If row A carries the merchant Bolt and the line is guessed as Bolt, A leads by 20 and the line adds to A. With row A at −6.00 € and row B at −6.01 € at the same time, A leads by 50 and is taken.
  Source: review page R1.11 (the scores and the 20-point lead; Pavel: "Sounds good."); import-design §8.1, §8.4 (no negative weight for a city); engine plan Task 6 (the defaults); engine call 139. The last sentence is derived from two numbers (the time score at most 10, the lead 20), not stated as one.
- **MATCH-01.5** (calc) Each line pairs with at most one row and each row with at most one line. Equal lines and equal rows of one account (twins) pair one to one in time order, so no line is dropped and no row is taken twice; two equal lines and one row give one add and one new transaction.
  Example: the user typed two −1.90 € coffees on Revolut EUR at 07:50:05 and 07:50:40; the statement has two −1.90 € lines at 07:50:12 and 07:50:44. The first line adds to the 07:50:05 row and the second to the 07:50:40 row. Had he typed only the first coffee, one line would add to it and the other become a new transaction.
  Source: decisions Round 4.1; review page R1.16, context page R2.4 (OK); import-design §8.1, §17 (Matching: "so neither line is dropped and no row is paired twice"); engine calls 153, 154, 155.
- **MATCH-01.6** (calc) Lines with a time of day get their rows before lines with a date only, so a row within a minute of a timed card line is never given to a dated line of the same day.
  Example: the user's row −29.99 € at 10:00:20 on 6 Mar; the CSV holds a card payment of −29.99 € at 10:00:40 and a direct debit of −29.99 € dated 6 Mar with no time. The card payment adds to the row and the direct debit becomes a new transaction.
  Source: engine call 140.
- **MATCH-01.7** (data) All bank statements of one account (its CSV, its PDF, its savings statements) are one family: a row a statement line of that account already took cannot be taken by another statement line of it, while a receipt line, a later kind of source, can still add to the same row; the exception is lines the user combines by hand (STAGE-05).
  Example: the CSV line of 2 Feb added to the user's −12.00 € row at 13:10:30. Later the account PDF arrives: its line for that payment joins the same transaction through the bridge of STMT-07.1, and a second PDF line of −12.00 € booked the same day, another payment, is never given that row.
  Source: import-design §7 ("One statement family per account"), §8 (Candidates); review page R1.17, context page R2.5 (OK).
- **MATCH-01.8** (calc) Nothing combines lines by itself: one line never matches the sum of several rows, and several lines never match one row on their own (the user can combine them on the review, STAGE).
  Example: the user typed one taxi ride of −9.00 € on Revolut EUR; the bank split it into −5.00 € and −4.00 €, seconds apart. Neither line matches his row; both are proposed as new transactions.
  Source: context page R2.4 and Claude's reading C8 (Pavel: "All's good, thanks."); import-design §8.1, §9.8.
- **MATCH-01.9** (screen) A line that adds to a row says why in words, such as the same minute and the exact amount. Matching does not learn from the user's earlier choices: the same lines and rows always get the same proposal.
  Example: the line of MATCH-01.1 shows under "Adds to your row" with a reason naming the same minute and the exact amount. Last month the user paired a line by hand with a row three hours away; this month a line three hours from a row is still not paired with it by itself.
  Source: decisions Round 5 (Claude's proposal; Pavel: "I suppose the split is correct"); import-design §8 (intro), §2 (anti-goals: "A wrong pair silently loses a real transaction").

## MATCH-02 Match a statement that gives only dates
The account PDF, the savings statement and the CSV's direct debits carry a day but no real time; their lines still have to find the payments the user typed.
Where: the Import page, the review

- **MATCH-02.1** (calc) A line with a date only matches a row on its account with the exact purchase amount and currency where the statement shows the purchase side, else with the account-side amount within one minor unit. It looks on its own date first, and on the day before and the day after only when its own date has no candidate.
  Example: a CSV direct debit of −45.00 € to a gym dated 1 Mar finds the user's −45.00 € row of 1 Mar. Had he typed it on 2 Mar, with nothing on 1 Mar, the line would look at 28 Feb and 2 Mar and find it there.
  Source: decisions Round 7 (Pavel: "use the exact date, please. If there's no candidate, only then expand to ±1 day."); import-design §8.2.
- **MATCH-02.2** (calc) A match on the line's own date with one candidate adds to it like a timed match; a match found only a day away waits for the user, even as the only candidate, with that row as its default.
  Example: the gym line of 1 Mar adds to the −45.00 € row of 1 Mar. Against a row of 2 Mar it waits, and its default adds the bank's data to that row.
  Source: review page R1.9 (Pavel: "Sounds good, yeah."); import-design §8.2, §9.2, §17 (Matching); engine call 135.
- **MATCH-02.3** (calc) A card line of a Revolut account PDF, dated by its booking day, looks for its row from the booking day back 5 days. A row found there always waits for the user, even one on the booking day itself, and never goes in by itself unless the CSV of the same period gives the exact minute.
  Example: the PDF books a −32.50 € card payment on 10 Mar; the user typed −32.50 € on 7 Mar: the line waits proposing that row. A row of 4 Mar (6 days back) is not looked at. With March's CSV in the same review, the payment goes by the CSV line's minute instead.
  Source: context page R2.3 (Pavel: "Looks reasonable, yeah. Let's go with it, and adjust if needed."); import-design §7.2, §8.2; engine call 132.
- **MATCH-02.4** (calc) A row of the user's with a date only ("No exact time") is measured by its day, never by seconds: on the line's date it is a confident candidate, shown with "same date" and "no time on your row"; a timed line takes it only when no row with a time is within the line's minute window; a line a day away waits with it proposed.
  Example: the user saved −18.00 € on 8 Mar with No exact time. A CSV line of −18.00 € at 16:40:12 on 8 Mar adds to it. Had he also typed −18.00 € at "16:40" that day, that timed row would take the line and the date-only row would stay as it is. A line of 9 Mar waits, proposing the date-only row.
  Source: import-design §8.2 (2026-12-09, engine call 188, made on Pavel's retro answer to call 188); engine call 456 (may be controversial: such a row becomes the default target of every same-day line of its amount).
- **MATCH-02.5** (calc) A CSV line started at exactly 00:00 UTC (a direct debit or some refunds: 01:00 or 02:00 in Berlin) is matched as a line with a date only. Only the started time decides, so a real payment at 00:00:00 UTC to the second is read the same way.
  Example: a CSV direct debit started 01:00:00 Berlin time on 1 Mar (00:00 UTC) is matched by its date, not within 60 s of 01:00. A card payment started at 01:00:01 is matched by its time.
  Source: import-design §8.1 (Synthetic times, the note of 2026-12-09); engine call 455; TASKS "Import" ("Known limit (call 188, optional hardening)"). See also TZ-11.8.

## MATCH-03 Recognise a payment I typed in another currency
Abroad, the user typed the payment in the shop's currency; the app's estimate of what left the account differs from what the bank took.
Where: the Import page, the review

- **MATCH-03.1** (calc) With the Revolut account PDF (alone or with its CSV), the line carries the purchase amount and currency and matches a row on that purchase side, the amount and currency the user typed at the till, plus the time where there is one. A row whose paid side is in that currency but with another amount is a different payment.
  Example: in Yerevan the user typed 6,500 AMD on Revolut EUR at 13:15:00 (the app's estimate −15.12 €). The PDF line of the payment says paid 6,500 AMD, debited −15.30 €: it matches on the 6,500 AMD. A row of 6,600 AMD at the same moment does not match.
  Source: import-design §8.3; engine call 133.
- **MATCH-03.2** (calc) When the matched row's account-side amount equals the bank's, the line adds to it without waiting. When it differs (the row holds the app's estimate), the line waits with the bank's amount offered as a correction: its default adds the bank's data and keeps the user's amounts, and "Use the bank's amount" is offered, never pre-selected.
  Example: the 6,500 AMD row of MATCH-03.1 holds −15.12 €, and the bank took −15.30 €: the line waits, and its default keeps −15.12 €. Choosing "Use the bank's amount" makes the row −15.30 €. A row already holding −15.30 € is added to without waiting.
  Source: decisions Round 3 (Pavel: "I'll likely see the push notification and make the correction … myself. So, "1a", ask each time."); import-design §8.3, §9.2; engine call 134.
- **MATCH-03.3** (calc) With only the CSV the line has only its account-side amount: a two-currency row within 60 s whose account-side amount is within 3 % of the line's waits as a likely match, so the payment typed at the till is not duplicated.
  Example: the CSV line says −15.30 € at 13:15:30; the user's 6,500 AMD row typed at 13:15 holds −15.12 €. 0.18 € is 1.2 % of 15.30 €, so the line waits proposing his row. A row holding −14.50 € (5.2 % off) is not proposed.
  Source: review page R1.13 (OK); import-design §8.3, §17 (Matching); engine plan Task 6 (`nearPercent` 3).
- **MATCH-03.4** (calc) The percentage applies only between two currencies: a payment in one currency needs the exact amount or one minor unit, and one minor unit is the last digit the bank writes for the amount.
  Example: a EUR row of −15.12 € is never the same payment as a EUR line of −15.30 €, whatever the time. A line written without decimals, 4000, matches a row of 4,001 but not one of 4,002.
  Source: context page R2.8 (OK); import-design §8.6; engine call 141.

## MATCH-04 Catch a payment I typed later, or with a wrong clock
No row fits within the minute, but a row of the same day may still be the same payment; the line waits so the user decides, instead of being paired or duplicated silently.
Where: the review, a waiting line

- **MATCH-04.1** (calc) A row with the same account and amount on the same day but more than 60 seconds away makes the line wait, with "Two separate transactions" as its default, since by the user's own rule different times mean different payments.
  Example: the user typed −7.40 € on Revolut EUR at 20:15 on 6 Mar; the bank line is −7.40 € at 18:02:31 that day. The line waits proposing his row, and its default makes a new transaction beside it.
  Source: decisions Round 2.2 (Pavel: "How can they match if they have different amount and timestamp? These must be different transactions."); review page R1.14 (OK); import-design §8.1, §9.2, §17 (Matching); engine call 135.
- **MATCH-04.2** (calc) A row whose time came from "now" with the same amount on the same day is a likely match even when far in time (the payment was typed later): the line waits, its default adding the bank's data to that row.
  Example: the user saved −7.40 € at 21:30 with the time left at "now"; the bank line says −7.40 € at 18:02:31 that day. The line waits, and its default adds to his row, whose time then becomes 18:02:31 (TZ-12.7).
  Source: review page R1.14 (Pavel: "Maybe we should also track internally if the time was entered by user/by scanning the cheque, or using the `now()` call?"); context page R2.7 (OK); import-design §6.6, §8.1; engine call 135.
- **MATCH-04.3** (calc) A row with the same account and amount exactly one hour away (±60 s) is proposed as "probably the same payment, the till's clock is an hour off", with that choice pre-selected; the line still waits. See also TZ-11.7.
  Example: the user typed −22.80 € at "15:44" from a receipt; the bank line is −22.80 € at 14:44:20. The line waits, with "probably the same payment, the till's clock is an hour off" pre-selected.
  Source: decisions chat C1 (Pavel: "looks good"); import-design §8.1, §9.2.
- **MATCH-04.4** (calc) When one of these rules finds several rows, the line lists them all and proposes none; the same-day rule of MATCH-04.1 keeps "Two separate transactions" as its default.
  Example: two rows of −7.40 € saved from "now" at 21:30 and 22:10 that day: the line waits listing both, with no default.
  Source: engine calls 148, 156.

## MATCH-05 Let the bank's line complete my row without overwriting it
When a line adds to a row the user typed, it fills in what the row lacks and sharpens its time, and changes nothing else he entered unless he asks for the bank's amount.
Where: the review; the transaction after Import

- **MATCH-05.1** (data) A line that adds to a row fills only what the row lacks: the merchant when it has none, the purchase side when the row has one currency and the PDF gives a foreign original amount, and the auto note when it is empty. It never overwrites the row's amounts, categories, account, place or note (the fee rules of MATCH-06 are the one exception).
  Example: the user typed −8.60 € in Groceries on Revolut EUR with no merchant and the note "milk". The line "EDEKA*Leipzig" adds to it: the row gains the merchant Edeka and an auto note with the bank's text, while −8.60 €, Groceries, the account and "milk" stay.
  Source: decisions Round 2.2 (Pavel: "If it is possible to augment the data without erasing, augment it. But if there's something fishy, ask."); review page R1.19; import-design §9.3, §6.4; engine-constraints (Global Constraints).
- **MATCH-05.4** (calc) "Use the bank's amount" on a row split into several categories changes each part in proportion to its amount, and the rounding remainder goes to the largest part.
  Example: a row of −10.00 € with parts −3.34 €, −3.33 € and −3.33 €; the bank took −10.01 €. Each part grows by 0.1 %, which rounds to −3.34 €, −3.33 € and −3.33 € again, 0.01 € short; the cent goes to the largest part: −3.35 €, −3.33 €, −3.33 €.
  Source: review page R1.20 (Pavel: "Maybe proportionally?"); import-design §9.3, §17 (Categories and merchants).
- **MATCH-05.5** (data) A transaction the import creates gets an auto note with a short readable summary of its line: the bank's text, the source, the purchase amount and rate, the fee, the acceptor and its city. A line that adds to a row fills the row's auto note only while it is empty; an existing one is never overwritten. A pair's summary comes from its outgoing line.
  Example: the Edeka row of MATCH-05.1 had no auto note and now shows the bank's text and "Revolut CSV". A row whose auto note an earlier import filled keeps it when another line adds to it.
  Source: import-design §6.4; CLAUDE.md "JSON columns" (the import's summary in `description__auto`); TASKS "Import" (a matching line "fills that transaction's `description__auto` instead of adding a second one"); engine calls 184, 186.

## MATCH-06 Keep the bank's fee in a part of its own
Revolut charges some fees on top of a payment; the user wants them under a fee category, inside the same transaction, never lost and never a transaction of their own.
Where: the review; the first-time question about fees; the transaction after Import

- **MATCH-06.1** (calc) A fee on a line is never a transaction of its own: the account loses the payment plus the fee, and the transaction holds the purchase part (guessed) and a fee part in the fee category.
  Example: a card payment of Amount −40.00 €, Fee 0.60 €: what left the account is −40.60 €, and the expense holds Groceries −40.00 € and Bank fees −0.60 €.
  Source: decisions Round 4.4 (Pavel: "If that is one transaction, it must be recorded into two categories. If that is two separate transactions in revolut export, it should be two separate transactions."); import-design §11.1 (Revolut's account side is Amount − Fee; "Fee on any line"). See also STAGE-08.5 and STAGE-07.1 for the fee question.
- **MATCH-06.3** (data) A row that already holds the bank's amount plus the fee (the user typed what left the account) still gets the fee in a part of its own; that is not a conflict, and the total stays.
  Example: the user typed −40.60 € in Groceries; the line is Amount −40.00 €, Fee 0.60 €. After the add the row is still −40.60 €, now Groceries −40.00 € and Bank fees −0.60 €.
  Source: context page R2.17 (Pavel: "If I changed the amount to reflect the fee, still please sort the fee into a secondary category."), Claude's reading C1 (Pavel: "All's good, thanks."); import-design §9.3.
- **MATCH-06.4** (data) A row that holds the price without the fee (what the till showed) is the same payment when everything else matches: the add puts the fee into a part of its own and raises the row's total to what left the account.
  Example: the user typed −40.00 € in Groceries at the till; the line is Amount −40.00 €, Fee 0.60 €. The line adds to his row, which becomes −40.60 €: Groceries −40.00 € and Bank fees −0.60 €.
  Source: engine planning call 5 (may be controversial, confirmed by Pavel, 2026-11-29); engine-constraints (Global Constraints: "a row holding the price without the fee gets the fee part, call 5").
- **MATCH-06.5** (data) When the same line comes back with another fee, the user can update or keep: while the transaction still holds what the import wrote, updating changes its fee part and total. When his amount is neither the bank's price nor the price with the fee, the line is highlighted with an amber edge, shows both amounts, and waits for his decision.
  Example: imported in February as Amount −40.00 €, Fee 0.60 € (−40.60 €); the March export shows the line with Fee 0.80 €. Updating makes the transaction −40.80 € with Bank fees −0.80 €. Had the user changed the total to −40.65 € meanwhile, neither −40.00 € nor −40.80 €, the line waits highlighted, naming both amounts.
  Source: review page R1.22 (Pavel: "fees should be recorded and updated, yeah."), context page R2.17 (Pavel: "If I changed the amount to something that has 0.07 difference, highlight it, and wait for the user's decision."); import-design §9.2, §9.3, §9.4; engine call 213; page planning call 8.
- **MATCH-06.7** (data) A fee that falls to 0 in a later version of the line removes the fee part the line wrote, and the price takes its amount; a fee part the user made himself is never removed by a 0 fee. A fee part the line wrote keeps its category when the fee later changes, until the user moves it.
  Example: the transaction −40.60 € holds Groceries −40.00 € and the line's Bank fees −0.60 €; the next export shows the fee as 0.00: the Bank fees part goes and the transaction is −40.00 €.
  Source: engine calls 222, 225; "To sort" dropped from it by MTKR-291.

## MATCH-07 Have each kind of Revolut line become the right transaction
A statement holds card payments, top-ups, interest, charges and transfers; each has to come in as the kind of transaction the user would have typed, one transaction per line.
Where: the review; the transactions after Import

- **MATCH-07.1** (data) A card payment or a Revolut Pay payment becomes an expense from the account. With the PDF it is a two-currency expense whose purchase side is the PDF's original amount and currency, its fee part 0 on the purchase side; a PDF purchase in the account's own currency is ignored.
  Example: the PDF line says paid 6,500 AMD, debited −15.30 € including a fee of 0.15 €: an expense of −15.30 € / 6,500 AMD, with Groceries −15.15 € / 6,500 AMD and Bank fees −0.15 € / 0 AMD.
  Source: import-design §11.1 (table); engine call 187.
- **MATCH-07.2** (data) A Topup, Deposit or "Payment from …" line becomes an income whose category comes from the memory (MATCH-14), and a transfer to or from a person, a SEPA payee or a direct debit becomes an expense or an income guessed the same way; either becomes a transfer when a rule says the payer or payee is one of the user's own accounts (MATCH-09).
  Example: "Payment from M. Weber" +250.00 € is an income in the category earlier "Payment from M. Weber" lines got, and "To M. Weber" −30.00 € an expense guessed from earlier "To M. Weber" lines. A "Payment from" line naming an IBAN that a rule maps to the user's "Sparkasse EUR" becomes a transfer from Sparkasse EUR.
  Source: import-design §11.1 (table), §6.2, §8.5.
- **MATCH-07.3** (data) [known defect] A top-up by an external card becomes a transfer from the account a rule maps that card to, else an income. With a fee its two sides differ in one currency: the paying side is Amount and the Revolut side Amount − Fee, split into the top-up's part (Amount − Fee on both sides) and a fee part (the fee on the paying side, 0 on the Revolut side).
  Example: "Top-up by *4410", Amount 100.00 €, Fee 1.20 €, and a rule maps *4410 to "Sparkasse EUR": a transfer of 100.00 € out of Sparkasse EUR and 98.80 € into Revolut EUR, with no category 98.80 € / 98.80 € (unless the memory gives one, MATCH-08.5) and Bank fees 1.20 € / 0.00 €. Without the rule it is an income, which waits for a category (MATCH-07.7).
  Source: import-design §11.1 (table; Claude's call, confirmed on the review page), §17 (Transfers and accounts); MTKR-291 (a transfer's moved amount has no category, call 2 A).
  Defect: MTKR-291, designed in docs/plans/2026-12-15-category-optional-design.md, not built yet (task T4).
- **MATCH-07.4** (data) A deposit interest line becomes one income into the pocket's account, split into Interest (+Amount) and the tax category (−Fee), a negative part, so the account receives Amount − Fee.
  Example: "Net interest paid to 'Trip fund'", Amount 0.31 €, Fee 0.08 €: an income of 0.23 € into Trip fund, with Interest +0.31 € and Taxes −0.08 €.
  Source: import-design §11.1 (table; Claude's call, confirmed on the review page), §17 (Categories and merchants: a negative part "that triggers the dialog's existing warning for negative parts").
- **MATCH-07.5** (data) A charge (Amount 0.00, the whole charge in Fee) becomes an expense of the fee in the fee category and asks for no other category.
  Example: a plan fee line of Amount 0.00 €, Fee 3.99 €: an expense of −3.99 € in Bank fees.
  Source: import-design §11.1 (table); engine call 182.
- **MATCH-07.6** (data) Every statement line becomes exactly one transaction: daily interest lines are not summed, and no line is split into two transactions.
  Example: thirty "Net interest paid" lines in March become thirty incomes, not one.
  Source: decisions Round 4.3 (Pavel: "One entry in a report must match to one transaction exactly."); import-design §2 (Non-goals).
- **MATCH-07.7** (data) [known defect] A proposal for an expense or an income needs a category on every part, so such a line the guesses give no category is incomplete and waits (MATCH-14.8). A transfer needs none: a move between the user's own accounts, an ATM withdrawal or a line naming one of his accounts is complete with no category.
  Example: a bank transfer "To M. Weber" −30.00 € (an expense, MATCH-07.2) with no rule and no earlier line of that text gets no category and waits as incomplete; an ATM withdrawal of 100.00 € into Cash EUR with nothing remembered is complete, with no category.
  Source: engine call 181; import-design §9.2 ("the line is incomplete"); narrowed by MTKR-291 (Pavel, 2026-12-14: "Expenses and incomes always must have a category. Transfers and corrections normally don't have it. Though they may."); category-optional-design §8.
  Defect: MTKR-291, designed in docs/plans/2026-12-15-category-optional-design.md, not built yet (task T4).
- **MATCH-07.9** (data) A currency exchange line between the user's Revolut currency accounts is imported as an expense plus an income, as any other line of kind "other" (incomplete until a category is guessed); a better handling is decided when a real exchange line appears.
  Example: the user exchanges 100.00 € into AMD inside Revolut; the EUR line is imported as an expense of −100.00 € with no category guessed, so it waits as incomplete, and the AMD line as an income.
  Source: import-design §16 ("Currency exchanges … none in a year of samples"); decisions Round 9, "What the samples showed (second round)" ("Still unknown"); engine call 53. Pavel's answer of 2026-12-10, call n-exchange: decide it when the first real exchange line shows up ("I don't have AMD accounts in Revolut. We'll decide it later, once it appears – if it ever appears. Still, don't go overly heuristic in determining exchanges. Sometimes it's better for the user to figure out what has happened with their money."). App today: an exchange line has kind "other" and is planned as an ordinary expense or income, incomplete until a category is guessed, `src/import/revolutCsv.ts:60`; `src/import/revolutPlan.ts:212-256`.
- **MATCH-07.10** (data) [known defect] A fee inside a transfer is a part of its own in the fee category whose receiving side is 0 and whose paying side is the fee, beside the moved amount, which has no category unless the memory gives it one. Between two currencies the fee's paying side is the fee at the rate the paying total uses. So the fee part is told from the moved amount by its shape alone, whatever their categories, and a later version can count or link it (MTKR-318).
  Example: an ATM withdrawal of 102.00 € from Revolut EUR into Cash EUR with a 2.00 € fee is a transfer of 102.00 € → 100.00 €, with no category 100.00 € → 100.00 € and Bank fees 2.00 € → 0.00 €. A top-up of 98.80 € into Revolut EUR with a 1.20 € fee, from a USD account a rule maps, at 1 EUR = 1.10 USD: 110.00 USD → 98.80 €, with no category 108.68 USD → 98.80 € and Bank fees 1.32 USD → 0.00 €.
  Source: MTKR-291 call 2 A (Pavel, 2026-12-15: "let's somehow make it now easily linkable in the future update"); MATCH-07.3, MATCH-11.1; category-optional-design §4.
  Defect: MTKR-291, designed in docs/plans/2026-12-15-category-optional-design.md, not built yet (task T4).

## MATCH-08 Have my moves between my own Revolut accounts become one transfer
Moving money to a pocket, or between the personal and the joint account, shows as two lines; together they are one transfer, not an expense and an income.
Where: the review, "Transfer pair"

- **MATCH-08.1** (calc) Two transfer lines at the same second with exactly opposite amounts in one currency become one transfer: a pocket move (both lines in one file) or a move between the personal and the joint account (one line in each file). The pair is listed as a Transfer pair, ticked.
  Example: Revolut EUR −120.00 € "To EUR Trip fund" and Trip fund +120.00 €, both at 09:12:44 on 3 Mar: one transfer of 120.00 € from Revolut EUR to Trip fund.
  Source: import-design §8.5 (Claude's call, confirmed on the review page), §9.1, §17 (Transfers and accounts); engine call 123.
- **MATCH-08.2** (calc) Pocket legs within one file pair first, then legs across files among the lines left; two lines of one bank pair only at the same second, never across a window of days.
  Example: Revolut EUR −50.00 € at 18:00:05 and Joint EUR +50.00 € at 18:00:06: one second apart, they are not paired.
  Source: import-design §8.5; engine call 126.
- **MATCH-08.3** (calc) A payment made from a pocket (three lines at the same second: the pocket −x, Current +x and the payment −x) becomes one transfer from the pocket to Current and one payment; the payment line is never paired.
  Example: at 13:40:09, Trip fund −35.00 €, Revolut EUR +35.00 € and a card payment of −35.00 € at a hotel: a transfer of 35.00 € from Trip fund to Revolut EUR, and an expense of −35.00 €.
  Source: import-design §8.5; engine call 122.
- **MATCH-08.4** (data) [retired 2026-12-15: replaced by MATCH-08.5; MTKR-291: a move between own accounts needs no category, so the one-time question and its kept answer go] The category of a move between the user's own accounts comes from the memory, else from a first-time question, "Which category do moves between your own accounts go to?", answered once and kept as a rule; the app makes no category for it by itself. Until it is answered, a pair the memory names no category for waits; ticked on purpose it goes in with "To sort". A category the memory learnt beats the one-time answer.
  Example: the first pocket move of the file waits until the user answers Savings; later moves become Savings transfers. If earlier "To EUR Trip fund" moves were changed to Travel savings, the next such move takes Travel savings.
  Source: import-design §11.1 (Task 17's review ruling, confirmed by Pavel: "Calls seem good, thanks."); engine calls 232 (confirmed by Pavel, 2026-12-01), 217, 218; page plan Task P3. See also STAGE-07.1.
- **MATCH-08.5** (data) [known defect] A move between the user's own accounts is complete with no category: it takes the category the memory gives it (a rule, or the category earlier lines of its text got, MATCH-14), else none, and the app asks no question about it. An answer kept from the former question "Which category do moves between your own accounts go to?" is no longer applied, and an earlier line of its text whose transaction has no category counts as a vote for none.
  Example: the first pocket move of a file, "To EUR Trip fund" −120.00 €, with nothing remembered, becomes a transfer with no category and goes in with Import all as is. Had the user filed the earlier "To EUR Trip fund" moves under Travel savings, it takes Travel savings.
  Source: MTKR-291 (Pavel, 2026-12-14: "Expenses and incomes always must have a category. Transfers and corrections normally don't have it. Though they may."; calls made: the own-moves question is removed and its remembered answer no longer applied); category-optional-design §8, §12 (whether the memory still applies is an open call, built as recommended). Replaces MATCH-08.4.
  Defect: MTKR-291, designed in docs/plans/2026-12-15-category-optional-design.md, not built yet (task T4).

## MATCH-09 Pair a transfer between banks, or a leg that arrives later
A transfer to the user's account at another bank, or one whose other side is imported months later, is still one transfer; the app pairs it on evidence and only suggests it otherwise.
Where: the review, "Transfer pair" and waiting lines

- **MATCH-09.1** (calc) A line whose text names an identifier, a masked card or an IBAN, that a rule maps to one of the user's accounts pairs with that account's leg without asking, still listed under the transfer pairs. A masked card matches on its digits (****5520 and *5520 alike) and an IBAN ignoring spaces and case; an identifier the rules of two accounts match gives none.
  Example: a rule maps ****5520 to "Card AMD". The Revolut line "Transfer to ****5520" −150.00 € of 3 Mar meets the user's typed transfer Revolut EUR → Card AMD of 150.00 € / 60,000 AMD of 4 Mar (1 EUR = 400 AMD): the line adds to it without waiting.
  Source: review page R1.23 (Pavel: "Unless there is a direct evidence in the export (like "Transfer to ****…" and we know that … is my AMD card) that the transfer was made to that specific AMD card, please wait for the user to confirm."); import-design §8.5; engine calls 128, 136.
- **MATCH-09.2** (data) An identifier line whose named account has no leg in the app becomes a transfer to that account, its other side at the day's rate when the currencies differ. With no rate for that day the far side is 0 and the line waits, not locked, until the user types the amount that arrived; a tick alone never imports the 0.
  Example: the line of MATCH-09.1 with no Card AMD side in the app and 1 EUR = 400 AMD that day: a transfer of 150.00 € → 60,000.00 AMD. With no AMD rate for 3 Mar, the line waits with "No rate for 3 Mar: type the amount that arrived in AMD."
  Source: engine planning call 6 (may be controversial); import-design §9.2 (Task 16's review ruling); engine calls 179 (confirmed by Pavel, 2026-12-01: "a transfer with no rate waits for the far amount"), 199.
- **MATCH-09.3** (calc) Without such evidence a transfer line is only suggested: a transfer of the user's between its account and another, within 3 % at the day's rate and within 5 days, is proposed, and the line always waits. Only transfer, top-up, card top-up and ATM lines are suggested transfers this way.
  Example: the user typed a transfer Revolut EUR → Card AMD of 150.00 € / 59,700 AMD on 1 Mar; the Revolut line "SWIFT transfer" −150.00 € of 3 Mar names no identifier: it waits, proposing his transfer. A card payment line of −150.00 € that day is not offered it.
  Source: decisions Round 6.2 (Pavel: "Suggest. These may be unrelated entries. I could have asked my brother to send money from his account, for example."); review page R1.23; import-design §8.5, §9.2; engine calls 145, 194.
- **MATCH-09.4** (calc) A lone first leg becomes a transfer when the other side arrives: when one side of a move between the user's accounts was imported alone as an expense or an income, the other account's line arriving later (the opposite amount at the same second within one bank, or within 5 days and 3 % between banks) is proposed as its other side, turning it into a transfer, and waits. The nearest in time wins; two equally near give none.
  Example: in March only Joint EUR's CSV was imported, and its line "To Revolut EUR" −80.00 € at 12:30:15 on 2 Mar became an expense. In April the personal CSV brings +80.00 € at 12:30:15 on 2 Mar: it waits, proposing to make that expense a transfer Joint EUR → Revolut EUR.
  Source: review page R1.24 (Pavel: "I suppose we should automatically turn it into a transfer – but mark it for the user to confirm anyways."); import-design §8.5, §17 (Transfers and accounts); engine plan Task 13 (`loneLegFor`); engine call 130.

## MATCH-10 Have bank lines meet a transfer I typed myself
The user often types his own transfers; the bank's legs must add to them, not make a second transfer beside them, and a leg changes only its own side.
Where: the review, "Adds to your row" and waiting lines

- **MATCH-10.1** (calc) A pair the import finds (MATCH-08) is first matched against the user's own transfers from the out leg's account to the in leg's. When exactly one fits both legs within the window a single line adds to its row in (±60 s, a typed minute as its whole minute, a dated line's own date), the pair adds to it as one and is listed under "Adds to your row".
  Example: the user typed a transfer Revolut EUR → Trip fund of 120.00 € at "09:12"; the pair at 09:12:44 adds to it: his transfer gains the bank's seconds, and no second transfer is made.
  Source: import-design §8.5 (2026-12-01, R1, the manager's ruling, sensible); engine calls 339, 341.
- **MATCH-10.2** (calc) When several of his transfers fit within that window, the pair waits with them as choices, plus "A new transfer, not my row", "Two separate transactions" and Ignore, and is never imported by default. When none fits within that window, a transfer within 5 days is proposed and the pair waits, unless the pair was made because a line names the other account (MATCH-10.8). A transfer that two pairs may be is neither's default.
  Example: the user typed two Revolut EUR → Trip fund transfers of 120.00 € at "09:12" and "09:13"; the pair at 09:12:44 fits both, so it waits with no default. A typed transfer of 120.00 € on 1 Mar, against a pair of 3 Mar, is proposed and the pair waits.
  Source: import-design §8.5; engine calls 340, 342, 350; stories-build-design §8.4 (2026-12-10, the exception).
- **MATCH-10.3** (data) On a pair one of his transfers fits, "Two separate transactions" makes an expense and an income and leaves his transfer untouched, and "A new transfer, not my row" makes a transfer of its own beside his. "A new transfer, not my row" is offered only where one of his transfers is among the candidates; a pair no transfer fits gets only "Two separate transactions".
  Example: for the waiting pair of MATCH-10.2, "A new transfer, not my row" adds a third transfer of 120.00 € from Revolut EUR to Trip fund, and "Two separate transactions" adds instead an expense of −120.00 € on Revolut EUR and an income of +120.00 € on Trip fund; either way his two transfers stay as they were.
  Source: decisions retro answers (engine call 343; Pavel: "343: both, (c)"); import-design §8.5, §9.2; engine calls 449, 451.
- **MATCH-10.4** (data) A single line that names the other account, and that one of his transfers between the same two accounts fits, gets both choices too; there "Two separate transactions" makes an expense or an income and drops the named account. A line that names no other account gets only "Two separate transactions".
  Example: the line "Transfer to ****5520" −150.00 € waits between two of his transfers to Card AMD: "Two separate transactions" makes it an expense of −150.00 € on Revolut EUR, with no Card AMD side.
  Source: engine call 450 (may be controversial); import-design §9.2.
- **MATCH-10.5** (data) On a transfer, a line changes only its own account's side: its amount, its fee part and that side's parts in proportion; the other side changes only through that account's own line or what the user types. When the two sides then differ in one currency, the fee sits in the fee category's part on the side the money leaves (0 on the other side) and any rest in the main part.
  Example: the user typed Revolut EUR → Cash EUR 60.00 € / 60.00 €; the ATM line is Amount −60.00 €, Fee 1.50 €. The Revolut side becomes 61.50 € (Cash withdrawal 60.00 €, Bank fees 1.50 €) and the Cash side stays 60.00 € (Cash withdrawal 60.00 €, Bank fees 0.00 €).
  Source: import-design §9.3 (2026-12-01, R1, the manager's ruling, sensible); engine calls 335, 359; calls-wave6-night item 2.
- **MATCH-10.6** (data) A far side the line itself wrote follows it: in a one-currency transfer the import made from that line alone, the far side takes what was sent (the price without the fee) when the line completes or its fee changes, while no line of the far account is on that transfer. A far side the user typed, or another line wrote, stays.
  Example: a pending ATM line made Revolut EUR → Cash EUR 60.00 € / 60.00 €; it completes as Amount −57.00 €, Fee 0.80 €: the transfer becomes 57.80 € / 57.00 €. Had the user typed the Cash side as 55.00 €, it would stay 55.00 €.
  Source: import-design §9.3 (the manager's ruling in R1's fix round 0, sensible); engine calls 351, 352.
- **MATCH-10.7** (data) When a one-currency transfer of his is corrected to the bank's amount (through "Pick one of my rows…": "Use the bank's amount" is not offered on a transfer candidate), the far side is set to the line's price, the amount without the fee, unless a line of the far account bounds that side; this is how a far account with no statement of its own, such as cash, gets corrected.
  Example: the user typed Revolut EUR → Cash EUR 60.00 € / 60.00 €, and the bank took −58.00 € with no fee: the corrected transfer is 58.00 € / 58.00 €. With a fee of 1.00 € on a price of 58.00 €, it is 59.00 € / 58.00 €.
  Source: import-design §9.3 (the manager's ruling in R1's fix round 1, "sensible, for Pavel"); engine calls 344, 355; page call 83; calls-wave6-night item 1 (sent to Pavel, not answered).
- **MATCH-10.8** (calc) A pair made because a line names the other account (an identifier rule) that fits exactly one of his transfers only beyond the add window, within 5 days, adds to it without waiting, as a single line naming that account does. A pair made on the same second still waits with that transfer proposed (MATCH-10.2), several transfers within 5 days still wait with none proposed, and a transfer that a pair within the add window adds to is never another pair's. Only reachable once a second bank's statements are read.
  Example: a rule maps ****5520 to Card AMD; the Revolut line "Transfer to ****5520" −150.00 € of 3 Mar pairs with a Card AMD statement line of +60,000.00 AMD of 4 Mar; the user typed that transfer on 2 Mar: the pair adds to his transfer under "Adds to your row", with no tick asked.
  Source: Pavel, 2026-12-10 (decisions record, MATCH-10.8: pick A, follow R1.23); review page R1.23; overrides engine call 339; import-design §8.5; stories-build-design §8.4; app (2026-12-10): `src/import/match.ts:403`, `src/import/review.ts:1890`.

## MATCH-11 Have cash withdrawals land in my cash account
An ATM withdrawal moves money from the card into the user's wallet; it is a transfer into a cash account, never spending.
Where: the review; the first-time cash question

- **MATCH-11.1** (data) An ATM withdrawal becomes a transfer from the account into the cash account for its currency. The first one in a currency asks "Which cash account do ATM withdrawals in <currency> go to?", offering only cash accounts in that currency, and the answer is kept as a rule.
  Example: the first ATM line in EUR asks; the user picks Cash EUR; this and later EUR withdrawals become transfers Revolut EUR → Cash EUR. A Cash USD account is not offered for EUR.
  Source: REQUIREMENTS "Accounts" ("An ATM withdrawal is a transfer into a cash account."); review page R1.25 (Pavel: "Makes sense."); import-design §11.1 (table), §6.2; page plan Task P3; page call 38. See also STAGE-07.1.
- **MATCH-11.2** (data) Until the cash account is answered the ATM line is locked: it lacks an account, and neither a tick nor "Import all as is" takes it.
  Example: with the cash question still open, an ATM line of −100.00 € waits locked; once Cash EUR is picked it becomes a transfer of 100.00 €.
  Source: engine planning call 4; engine calls 180, 221. See also STAGE-07.10.
- **MATCH-11.3** (data) An ATM line the user kept as an expense with a category no longer asks for the cash account, since that is his explicit edit.
  Example: the user opens an ATM line, keeps it as an expense in Pocket money, and the line stops waiting for the cash question.
  Source: page call 43 (may be controversial; the manager kept it).

## MATCH-12 Import a pending payment now and update it when it completes
A card payment still pending at the bank comes in at once; when a later statement shows it completed, perhaps for another amount, the same transaction is updated instead of a second one appearing.
Where: the review, "Completes a pending one" and waiting lines

- **MATCH-12.1** (data) A pending line is imported at once: it creates its transaction, recorded as pending together with the fields it wrote.
  Example: a pending fuel payment of −38.00 € on 3 Mar becomes an expense of −38.00 € that day.
  Source: decisions Round 6.3 (Pavel: "Import now, update later. Bcc.kz has similar behaviour."); import-design §7.1, §9.4. See also STAGE-06.9 for an edit kept on a pending line.
- **MATCH-12.2** (calc) A completed line completes a pending row of the same account with the same started moment to the second, the same sign and an account-side amount within 10 % of the row's, whatever changed in between (the amount, the completion time, the text).
  Example: the pending −38.00 € started at 07:55:12; the next export's completed line, started 07:55:12, says −40.10 € (2.10 € is 5.5 % of 38.00 €): it completes the pending row. A completed line of −43.00 € (13 %) is not its completion.
  Source: import-design §7.1 (Pending lines), §9.4, §17 (Storage and review); engine plan Task 6 (`pendingPercent` 10).
- **MATCH-12.3** (calc) Across sources, where one side has no started time, it goes by the day: a CSV line's started day equal to a PDF pending row's date, a PDF line booked from the row's start day to 7 days after it, a reverted PDF line on the start day. By the day, a line completes a row by itself only when the texts agree and no other line wants that row; otherwise it waits with the completion proposed, never as a new transaction.
  Example: a CSV pending row of −38.00 € "TANKSTELLE NORD" started 3 Mar is completed by an account PDF line of −38.00 € with the same text booked 10 Mar, but not by one booked 11 Mar. A PDF line of −38.00 € booked 6 Mar with the text "KIOSK 24" waits with the completion proposed.
  Source: import-design §7.1 (the review's ruling on Task 11); engine calls 98, 99.
- **MATCH-12.4** (data) The completed line is recorded as a line of its own and the pending one as replaced by it. When the fields the pending line wrote still hold what it wrote, the transaction is updated (its amount, its fee part, the auto note, a split's parts in proportion) and the line is listed under "Completes a pending one", ticked.
  Example: the −38.00 € expense becomes −40.10 € when its completed line is imported.
  Source: import-design §9.1, §9.4 (Claude's call, confirmed on the review page).
- **MATCH-12.5** (data) If the user edited any of those fields since, the completed line waits with the update proposed ("Update it" or "Keep mine"), and nothing is recorded until he decides; an amount he changed to exactly the bank's amount plus the fee is not such an edit. "Edited since" looks only at the fields that line wrote.
  Example: the user changed the pending expense from −38.00 € to −39.00 €; the completed line, Amount −40.00 €, Fee 0.10 €, waits, offering to update to −40.10 € or keep −39.00 €. Had he changed it to −40.10 €, the line would go in without waiting.
  Source: import-design §9.4, §9.7; review page R1.21 (Pavel: "Please make sure it won't conflict."); page plan Task P5.
- **MATCH-12.6** (data) A fee part the pending line wrote that the row no longer holds as written (moved, resized or removed by the user) counts as his edit: the completion waits, defaulting to keep his row with only the bank's own details added, and offers no update that would split the fee again. After "Keep", the row stays at its pending amount and the explanation names the bank's amount ("Completed now at …").
  Example: the pending line wrote Bank fees −0.20 €, and the user moved those 0.20 € into Fuel. The completed line waits; "Keep" leaves his row as it is, its note naming the completed amount.
  Source: import-design §9.4 (Task 17's review ruling); engine calls 228, 231 (confirmed by Pavel, 2026-12-01).
- **MATCH-12.7** (data) A pending line that a later export shows as reverted proposes deleting the transaction it made, and waits with "Delete it" and "Keep it"; "Keep it" is remembered, so a later statement with that line does not offer it again.
  Example: the pending −38.00 € later shows as reverted: "Delete it" removes the −38.00 € expense, and "Keep it" leaves it.
  Source: import-design §9.4 (the shape is [inferred]: no sample showed it); page plan Task P5; page call 89.
- **MATCH-12.8** (data) A pending line and its completed line staged together (two exports dropped at once, the pending one never imported) are one payment: the completed line carries the proposal, and the pending line is shown as part of it, recorded as replaced by it, and gets no transaction of its own. A pending line is never imported alone beside its completed line.
  Example: the user drops the export of 3 Mar (the fuel pending at −38.00 €) and the export of 10 Mar (the same fuel completed at −40.10 €) together: the review proposes one new transaction of −40.10 €.
  Source: import-design §9.4 (the manager's ruling before Task 18's review, sensible); engine call 287. See also STMT-08.4 for when a hold ends.
- **MATCH-12.9** (calc) A pending line and a completed line of one file are never one payment, since a statement lists each payment once, in the state it was in. Within 60 s of a start (MATCH-12.14) this also holds for a pending row imported earlier that the file still lists as pending, and for a pending line staged from another file that this file lists again: no line of the file is proposed for it. At the same second and by the day, lines pair as before: which of two equal holds of one day a PDF still lists is told only by order, so both stay offered.
  Example: one PDF lists a completed coffee of −2.80 € booked 9 Mar and a pending coffee of −2.80 € started 9 Mar: both become transactions. A later export still lists the fuel of −38.00 € pending at 07:55:12, and another −38.00 € completed at 07:55:40: that second line is a new transaction, never the fuel's completion.
  Source: import-design §9.4 (the manager's rulings in Task 18's review round 1); engine call 288; stories-build part 2, A3 review rounds 1 (I1) and 2 (R2-I1, the manager's ruling: the 60 s window only) (2026-12-10); app (2026-12-10): `src/import/keys.ts:700`.
- **MATCH-12.10** (data) When more than one completed line may complete a pending line, or the only one has another text or started at another second within 60 s of it (MATCH-12.14), the completed lines go in by default and the pending line waits until the user says which it is ("This is it") or ignores it; it is never imported by itself. Where only a near start speaks for them, it also offers "Two separate transactions", which imports it as a transaction of its own.
  Example: the user drops an export with a pending coffee of −2.80 € started 9 Mar together with a later export holding two completed −2.80 € coffees of 9 Mar: both completed coffees go in, and the pending line waits with "Pending at the bank; 2 completed lines of this import may be it."
  Source: import-design §9.2, §9.4; engine calls 264 (confirmed by Pavel, 2026-12-01: "Other calls are ok."), 266, 289; page call 87; stories-build-design §8.4 (2026-12-10, the 60 s).
- **MATCH-12.11** (data) A pending line that arrives after its completed line (an older export dropped later): when exactly one recorded or staged completed line fits, it goes in with the next Import without a tick and is recorded as replaced by that line, so it never comes back; when several fit, or the one that fits started at another second within 60 s of it (MATCH-12.14), it waits; with none it is new. Such a line also offers "Two separate transactions" and Ignore, so a wrong pairing can be stopped.
  Example: the 10 Mar export with the completed −40.10 € fuel was imported; the user then drops the older export of 3 Mar with the pending −38.00 €: it is recorded as replaced, and no −38.00 € expense appears.
  Source: import-design §9.4 (the manager's rulings in Task 18's review rounds 2 and 3); engine calls 291, 292 (confirmed by Pavel, 2026-12-01); stories-build-design §8.4 (2026-12-10, the 60 s).
- **MATCH-12.12** (data) A completed line whose pending row's transaction the user deleted is listed under "Seen before" with "its transaction was deleted" and "Import again", which makes a transaction of its own; a reverted line in that case is dropped, never imported.
  Example: the user deleted the pending −38.00 € expense; its completed line of −40.10 € offers "Import again".
  Source: import-design §9.4; engine calls 195, 196 (may be controversial; the review confirmed it in round 1).
- **MATCH-12.13** (data) A known limit, accepted: two equal card holds of one account on one day, one of them reverted, both known only from the PDF, can leave a duplicate.
  Example: the PDF alone lists two pending −5.00 € holds of 9 Mar, and a later PDF one of them as reverted: a −5.00 € expense that is not real may stay.
  Source: decisions retro answers (engine calls 106–110, "OK as built"; Pavel: "Rare thing, will likely go away after openbanking api is connected."); TASKS "Import" ("Known limit of the import").
- **MATCH-12.14** (calc) A completed or reverted CSV line whose started moment is within 60 s of a pending row's, but not the same second, on the same account and product, with the same sign and an account-side amount within 10 % of the row's, never completes or undoes that row by itself: it waits with the row proposed, saying how far apart the two started, and the user's tick completes it (a reverted line's deletes it); "Two separate transactions" makes a new transaction beside it. When two pending rows fit, or another line wants the same row, it waits with none proposed. A row at the line's own second still completes at once, and a row found near it stays for the other lines; so does a line that a pending line staged in the same review completes at its own second. Both moments need a time of day: a line or row started at the synthetic 00:00 UTC (MATCH-02.5) is never measured by its time. A hold the line's own statement still lists as pending is never its candidate (MATCH-12.9).
  Example: the pending −38.00 € started at 07:55:12; the completed line says started 07:55:40, −38.00 €: it waits with "Your pending row may be it: it started 28 s earlier.", and ticked, it completes the pending row. Started at 07:56:13 (61 s), it would be a new transaction. A direct debit started at 01:00:00 in Berlin on 3 Mar (00:00 UTC) is not measured against a pending row of 01:00:30.
  Source: Pavel, 2026-12-10 (decisions record, MATCH-12.14: "Haven't thought about that. Let's look in ±60s for now, yeah."); import-design §7.1 ("Whether they do change is untested"), §16 ("Pending → completed"); decisions Round 9, "What the samples showed (second round)"; stories-build-design §8.4; stories-build part 2, A3 review round 1, I1 and I2 (2026-12-10); app (2026-12-10): `src/import/keys.ts:717`, `src/import/review.ts:1607`.

## MATCH-13 Pair a bank line with one of my rows by hand
The app did not pair a line with the row the user knows it is (the rate was far off, the time hours away); he picks the row himself, and his row is corrected to the bank's.
Where: the review, "Pick one of my rows…" (phone and PC)

- **MATCH-13.1** (screen) Every line that is not seen before or dropped offers "Pick one of my rows…": the user's rows of the line's account from 14 days before its day to 14 days after, newest first, each with its gap from the bank's line, wider than any automatic window.
  Example: for a bank line of −21.50 € on 15 Mar, the user's row of −20.80 € on 12 Mar at 11:00 is listed with its gap, three days and 3.3 % in euros from the bank's line; a row of 25 Mar is listed; a row of 31 Mar (16 days after) is not.
  Source: context page R2.9 (Pavel: "am I able to manually pick a record that I entered, but that was not suggested as a pair? E.g. if there was a 15% difference in conversion rate, and the time differed by 3 hours? I'd like to – and then to have my entry corrected."), Claude's reading C3; import-design §9.3; engine planning call 13; page calls 98, 111.
- **MATCH-13.2** (data) Picking a row adds the bank's data to it and corrects it with the bank's amount and time. The change is shown before "Use this row": the row's amount on the account, the far side of a transfer when it moves, and the time for a line with a time of day; seconds alone do not count as a change.
  Example: the 12 Mar row of −20.80 € at 11:00, picked for a CSV line of −21.50 € started 15 Mar at 18:31:20, shows −20.80 € → −21.50 € and its time moving to 18:31 on 15 Mar; after Import the row is −21.50 € at 18:31:20 on 15 Mar.
  Source: import-design §9.3 (Pairing by hand); context page C3; page call 97.
- **MATCH-13.4** (data) A line under "Seen before" adds to no row, so a pick for it is refused: a line seen before is told "A line seen before adds to no row: import it again as a transaction of its own.", and a pick for a line ignored earlier is refused too.
  Example: the −8.60 € Edeka line comes again in an overlapping export and shows under "Seen before": picking one of the user's rows for it is refused with those words, and his row stays untouched.
  Source: engine calls 418, 437; import-design §9.5 (the note of 2026-12-03, R3); rulings-wave8 (the ruling on R3's I1).
- **MATCH-13.5** (data) A pick that leaves another waiting line with a single candidate row turns that line into an add to the row left, silently.
  Example: lines A and B both wait between rows X and Y; the user picks X for A; B now adds to Y, with no mark.
  Source: decisions retro answers (engine call 436, "OK as built"; Pavel: "I'd keep it as built – if there's such a situation, I'd say it means a mistake that will be visible on an audit later."); engine call 436.

## MATCH-14 Have the app guess the merchant and category
For each new line the app proposes the merchant and the category from the user's rules and from how he handled the same bank text before, and gets better as he imports and edits.
Where: the review; the transaction dialog of a line

- **MATCH-14.1** (calc) Guesses come in this order: rules the user set (the most specific first), then examples (earlier imported or added lines with the same normalised bank text in a similar context, read as their transactions are now), then merchant names. Each field is decided on its own, so one rule may give the merchant and another source the category.
  Example: a rule says "SPOTIFY" → Subscriptions and there is no merchant rule; earlier SPOTIFY lines' transactions carry the merchant Spotify: the line gets Spotify from the examples and Subscriptions from the rule.
  Source: import-design §10 (Order of guesses); decisions Round 9 (Claude's proposal, accepted); engine calls 159, 164.
- **MATCH-14.2** (calc) Earlier lines weigh by how alike they are: exactly the same amount 32, the same account 16, the same source 8, the same line type 4, the same direction 2, an amount within 20 % 1; the most alike lines form the sample. So the exact amount outweighs the account.
  Example: of the earlier "PAYPAL" lines, the last −9.99 € one went to Music and the last −15.49 € one to Cloud storage. A new "PAYPAL" line of −15.49 € is guessed as Cloud storage, whatever the other PAYPAL lines say.
  Source: context page R2.12 and Claude's reading C2 (Pavel: "All's good, thanks."); import-design §10, §17 (Categories and merchants); engine planning call 15; engine call 174.
- **MATCH-14.3** (calc) From the last 10 lines of the most alike group, the 3 newest decide when they agree; otherwise each outcome scores its lines' weights, 10 for the newest down to 1, and the highest wins, a tie going to the outcome whose newest line is newer. The hint says, for example, "Food: 7 of the last 10" or "Household: the last 3 in a row".
  Example: the 3 newest "KIOSK MITTE" lines are Household (10 + 9 + 8 = 27) and the 7 before them Food (7 + 6 + … + 1 = 28): Household wins by the streak although Food weighs more. When only the newest is Household and the next 9 are Food (10 against 45), Food wins.
  Source: context page R2.11 (Pavel: "I'd say that majority should decide – but if I used to go there daily in the last year to buy coffee every day and marked it as Food, and this year I started to visit it rarely once a week, I'll have to make the same correction more than 365 times to win over the last year. … I think that three main categories in a row should trigger the new autodecision."), Claude's reading C4 (Pavel: "All's good, thanks."); import-design §10; engine planning call 16.
- **MATCH-14.4** (calc) Guesses read what the earlier lines' transactions say now, so a category the user changes later on the Transactions page teaches the memory; a line whose transaction is deleted does not count.
  Example: four "KIOSK MITTE" lines were imported as Food; the user changes the newest three to Household on the Transactions page; the next "KIOSK MITTE" line is guessed as Household, "the last 3 in a row".
  Source: decisions Round 9 (Pavel: "Yeah, that may be even better, I suppose."; it replaces the Round 5 answer); import-design §10.
- **MATCH-14.5** (calc) An example's category is its transaction's largest part on the account side, so a fee part never outvotes the purchase; the two lines of one transaction (its CSV and its PDF line) count once; a deleted or archived tag in an example counts as no outcome. A rule's outcome is not an example: a rule naming an archived tag still gives it.
  Example: an earlier line's transaction holds Groceries −40.00 € and Bank fees −0.60 €: it counts as a vote for Groceries.
  Source: engine calls 167, 168, 170; stories-build-design §2.6 (2026-12-10). App (2026-12-10): the examples' votes skip archived tags, `src/import/memory.ts:48-51,443`; rule outcomes keep accepting them.
- **MATCH-14.6** (calc) Merchant names: the bank's text, folded (case, accents, punctuation, trailing digits and a "*city" suffix), is compared with the merchants' names and other names; a merchant whose automatic matching is off is not found this way; the merchant's default category gives the category. A merchant found under its own name beats one found by another name, which beats one found by a retired or merged name.
  Example: "EDEKA*Leipzig" folds to "edeka" and finds the merchant Edeka, whose default category Groceries the line takes. A merchant "Kiosk Mitte" with automatic matching off is not found from "KIOSK MITTE".
  Source: import-design §10 (item 3); CLAUDE.md "Tags" (`auto_match`); TASKS "Import" ("honours `merchant_details.auto_match`"); engine calls 165, 166.
- **MATCH-14.7** (data) Bank texts are never added to a tag's other names: what the import learns lives in its own synced records, the recorded lines and the rules.
  Example: after the user confirms "EDEKA*Leipzig" as Edeka, Edeka's other names on the Tags page are unchanged.
  Source: decisions Round 4.2 (Pavel: "Not sure about storing them as tags and other names – I suppose we should store and sync import-related mappings (from text+context to our own entities) separately."); import-design §10 (item 3).
- **MATCH-14.8** (data) [known defect] When nothing gives a category the line gets none and no fallback: an expense or an income is incomplete and waits until the user gives one, ticked or not (STAGE-08.19); a transfer goes in with none (MATCH-07.7).
  Example: on a first import with no rules and no earlier lines, "BAECKEREI HOFF" matches no merchant: it has no merchant and no category, and it waits as incomplete. An ATM withdrawal with nothing remembered goes in with no category.
  Source: review page R1.30 (Pavel: "I want only valid transactions to be created via "Import all as is", and the ones that need review or are missing something should not be automatically created"); context page R2.15; import-design §9.2, §10 (item 4); MTKR-291 (Pavel, 2026-12-14: "user will have to enter a correct category at the time of import, rather than later").
  Defect: MTKR-291, designed in docs/plans/2026-12-15-category-optional-design.md, not built yet (task T4).
- **MATCH-14.9** (screen) Guesses look derived: fainter text, and hover or focus names where the guess came from (a rule, the last lines of that text, a merchant's name); what the user picks is drawn as typed. A field counts as guessed only where the line put it: on an add to the user's row, only a merchant the line fills in is drawn as a guess.
  Example: a new line shows Edeka and Groceries faint, and hovering Groceries names the merchant name it came from. On a line adding to his Groceries row, Groceries is drawn in normal text and only the filled-in Edeka is faint.
  Source: import-design §10 (Guesses look derived), §2 (anti-goals: "A guess is shown as if it were a fact"); CLAUDE.md "UI rules" ("Derived values look derived"); page call 64.
- **MATCH-14.10** (sync) What one device learns reaches the others: the recorded lines and the rules sync, so another device's next import guesses from them, and nothing is counted that two devices importing at once could lose.
  Example: the user imports March on the laptop and confirms the newest three "KIOSK MITTE" lines as Household; after a sync, the phone's import of April guesses Household for "KIOSK MITTE".
  Source: import-design §1 ("what one device imports and learns reaches the others"), §6.1, §6.2, §10.
- **MATCH-14.11** (calc) A merchant whose automatic matching is off is not guessed from examples either: earlier lines whose transactions carry it give no merchant guess, as a name lookup finds none (MATCH-14.6). An archived merchant is also not guessed from examples (MATCH-14.5), though a name can still find it.
  Example: three earlier "Shop" lines' transactions carry the merchant Kiosk Mitte, whose automatic matching is off; the next "Shop" line gets no merchant guess from them.
  Source: import-design §10 (item 3); TASKS "Import" ("a merchant with it off is not matched by itself"); CLAUDE.md "Tags" ("keeps one out of automatic matching when off"); stories-build-design §2.6 (2026-12-10). App (2026-12-10): the examples' merchant vote skips a merchant with `auto_match` off, `src/import/memory.ts:411`.
- **MATCH-14.12** (calc) A category the user keeps on one line of the review (Keep for import) is guessed at once, before any Import, for the transaction of its own of every other staged line with the same normalised bank text that the memory gives no category, lines still waiting on a first-time question included. A line whose category comes from a rule, from earlier lines, from the payment it refunds or from its merchant's default category keeps it, and so does a line with a kept edit of its own. An edit with no category of its own gives none to follow, and neither does the fee or tax category of an edit whose main part has none: only a line that is all fee leads with its fee category (MTKR-312). Only a line's own transaction follows: which row of the user's a line matches, what an add writes onto his row and the category of a move between his own accounts (MATCH-08.5) read the memory alone. A line imported from the review with its choice (Save now, or an Import that leaves other lines of its text behind) goes on leading the lines of its text left in the review, whatever their dates, read as its transaction is now, until no line is left in the review or Discard; then the memory alone guesses them (MATCH-14.1).
  Example: a first import holds 300 "Net interest paid to 'Trip fund' for …" lines, one per day, none of them known. The user keeps Interest on the line of 2 Mar: the 299 others propose Interest at once, and once the tax question is answered they move to New. A "KIOSK" payment that a rule gives Groceries stays in Groceries. Had he pressed Save now with Interest on the newest line instead, the 299 earlier ones would follow it all the same.
  Source: MTKR-288 (Pavel, 2026-12-13: "When I'm importing for the first time, there is a thousand of entries that need a new category to be assigned. I expect when I assign a category for one of the entries, other similar ones will get automatically assigned based on the new rule. Apparently, this isn't the case, and I need to go assign it on each row."). Build calls (2026-12-13): "similar" is the same `text_match` the examples and the "Always" rule use (MATCH-14.1, STAGE-04.9); it fills only what the memory found nothing for; it reaches a line's own transaction only, so a choice on one line never moves another line onto a row of the user's (MATCH-01.9) and the first-time question of MATCH-08.4 stands; a line imported from the review keeps leading its text's lines left there whatever their dates, since the memory's examples read only earlier lines (the review of 2026-12-13: Save now on the newest line otherwise gave the others nothing, against Pavel's words). It replaces STAGE-04.8, whose copy skipped every line that also waited on the fee or tax question, as most daily interest lines of a first import do.
- **MATCH-14.13** (calc) The merchant of that kept edit is guessed the same way for the other staged lines of the text that the memory gives no merchant, and such a line offers no new merchant then. A rule that gives no merchant stands, and a line with "Create merchant" ticked keeps the merchant it makes.
  Example: the user keeps the merchant Zara on one "ZARA ONLINE" line; the other "ZARA ONLINE" lines propose Zara, drawn faint, and no longer offer "Create merchant "ZARA ONLINE"". A line where the user had ticked "Create merchant" keeps the new merchant.
  Source: MTKR-288; build call (2026-12-13): the memory learns a line's merchant from the earlier lines of its text (import-design §10, item 2), so the merchant follows as the category does.
- **MATCH-14.14** (calc) A line that follows a choice changes with it: another category kept on that line changes it, and an edit kept with no category takes it away, so the line lacks its category again. A line the user gives a category of its own stops following, and becomes a choice the others may follow (an edit that keeps the category it followed goes on following, MATCH-14.17). With several choices for one text, a line follows the most alike by MATCH-14.2's weights, then the nearest in time.
  Example: choices Household on a "PAYPAL" line of −9.99 € on 2 Mar, and Groceries on one of −15.49 € on 20 Mar. A −15.49 € line of 3 Mar follows Groceries (the same amount), a −11.00 € line of 5 Mar follows Household (within 20 %), and a −30.00 € line of 18 Mar follows Groceries (the nearer day).
  Source: MTKR-288 build brief (2026-12-13: "changing the first line's choice updates the lines still following it; clearing it clears them; a line the user then changes becomes its own choice"); build call (2026-12-13) for several choices of one text.
- **MATCH-14.15** (screen) Such a guess is drawn as a guess, faint, and its hover names the line it follows: "from your choice on the <text> line of <day>". The transaction dialog names it under the field the same way, and a merchant or category the choice makes is the dialog's to name and to keep with this line's edit.
  Example: the second "Kiosk" line shows Household faint; its hover reads "from your choice on the Kiosk line of 3 Nov".
  Source: MTKR-288 build brief (2026-12-13: "drawn as a guess (`RowGuessed`, faint), with its source on hover ("from your choice on <line>")"); CLAUDE.md "UI rules" (derived values look derived); MATCH-14.9.
- **MATCH-14.16** (data) A choice is no rule. Keeping it writes that one line's choice only, however many lines follow, and the review works the followers out. Import saves no rule for it (only "Always" stages one, STAGE-04.9), and the lines that followed go in as the app's guesses, their decision record naming the choice as the source. What the memory learns is the imported lines themselves (MATCH-14.4), so a review discarded halfway leaves nothing behind.
  Example: keeping Household on one of 1,000 lines writes one staged line. After Import the Rules list holds no "Kiosk" rule, and the next statement's "Kiosk" lines are guessed from the imported ones (MATCH-14.3).
  Source: MTKR-288 build brief (2026-12-13: "The rule itself is saved when the import commits, as the memory and rules work today. So an import abandoned mid-review leaves no new rule behind"; "Prefer derived-on-read over writing guesses"); build call (2026-12-13): Pavel's "new rule" is the memory's examples, and no rule is made by itself.
- **MATCH-14.17** (data) An edit kept on a line that follows a choice, whose main category (or merchant) is still the one it followed, keeps following that choice: a note kept alone is no choice of a category. Its other fields are the user's, and it is a choice the others follow only for a category (or merchant) the user picked on it.
  Example: Household is kept on the "Kiosk" line of 2 Mar; the line of 3 Mar is kept with only the note "for the flat"; the user then changes the line of 2 Mar to Groceries: every other "Kiosk" line, the one of 3 Mar included, proposes Groceries, and the line of 3 Mar keeps its note.
  Source: MTKR-288 review (2026-12-13): a note-only keep made the line a choice of its own, so after the first line changed, the lines nearer to it kept the old category.
- **MATCH-14.18** (screen) The transaction dialog of a line says, under the fields and faint, how many other lines of its text will follow the edit it would keep: "<n> other lines of this text will follow" ("1 other line …"), counted against the choices they follow now, and nothing when none will.
  Example: four "Kiosk" lines, none known: the dialog of the first, given Household, says "3 other lines of this text will follow"; with Groceries kept on the last one, it says 2, the two lines between lying nearer the first.
  Source: MTKR-288 review (2026-12-13: the dialog lost the count of the lines reached when "Apply to others" went).
- **MATCH-14.19** (calc) A choice kept on a line that later shows as another (STAGE-06.9: its completed line arrives in a later file, its CSV line comes after its PDF line) goes on leading the other lines of its text while the line now shown waits on it, and their hover names that line. "Keep mine" keeps it on that line, so it leads as that line's own choice; "Update it" leaves the edit unused, and it leads no line.
  Example: Household is kept on a pending "Kiosk" line of 4 Mar, and the "Kiosk" lines of 2 and 3 Mar follow it. The next export has the 4 Mar payment completed: that line waits, asking about the kept edit, and the lines of 2 and 3 Mar still propose Household, "from your choice on the “Kiosk” line of 4 Mar". After "Update it" they lack a category again.
  Source: MTKR-306 (2026-12-14: with the edits kept while only the PDF and savings statements were staged, adding the CSV left every other line of the text without the category; the build call: the edit is still Pavel's choice until he answers "Update it").

## MATCH-15 Give a refund the category of what was refunded
Money coming back for a purchase should land in that purchase's category, so it lowers that spending instead of looking like income (how a refund counts in budgets is GAUGE's).
Where: the review

- **MATCH-15.1** (calc) A card refund becomes an income into the account and takes the category of an earlier payment on the same account, to the same merchant or with the same bank text, for exactly the refunded amount within 90 days (the newest such); otherwise the usual guesses decide.
  Example: the user paid −59.90 € to Zalando on 2 Feb, in Clothes; a refund of +59.90 € on 20 Feb takes Clothes. A refund of +20.00 € finds no such payment and is guessed as usual. A payment of −59.90 € on 10 Nov, 102 days before, does not count.
  Source: review page R1.31 (Pavel: "since refunds may arrive 7 days or 30 days later – it should not take the most recent payment on the account and merchant."); context page R2.13 (OK); import-design §11.1 (table), §17 (Categories and merchants).
- **MATCH-15.2** (calc) With the PDF, a payment with the same acceptor reference is tried first, with no amount and no day limit (engine call 172); without a reference match, MATCH-15.1's rule applies (exactly the refunded amount within 90 days). Pavel kept this as built on 2026-12-10.
  Example: a partial refund of +20.00 € whose PDF reference names a −59.90 € Zalando payment in Clothes: it takes Clothes, though the amounts differ; with no reference match, MATCH-15.1 applies and no payment qualifies.
  Source: engine call 172; context page R2.13; Pavel's answer of 2026-12-10, call dep-refund-reference, kept as built ("Refunds are rare, and the user normally knows what they were for."); import-design §11.1 ("with the PDF, the acceptor reference can tie them [checked once]" says only that a reference can tie a refund, with no word on amount or days, so it does not settle the no-limit path). App today (2026-12-10): a payment with the same acceptor reference is taken first, with no amount or day limit, `src/import/memory.ts:357-359`. On the calls page of 2026-12-09.

## MATCH-16 Get a new merchant only when I ask for one
A bank text no merchant knows should not fill the Tags page with half-named merchants; the user decides which ones to make.
Where: the transaction dialog of a line; the review

- **MATCH-16.2** (calc) It is offered only when no merchant has that name, other name, retired or merged name, whatever its automatic matching; a text that only starts like a merchant's name is not a match. It is offered only for card payments, Revolut Pay payments and card refunds, and never when a rule gave the merchant.
  Example: "KIOSK MITTE" is not offered as new while the merchant Kiosk Mitte exists, even with its automatic matching off. "EDEKA CENTER" is offered as new beside the merchant Edeka. A transfer line "To M. Weber" is never offered a new merchant.
  Source: context page R2.10 (OK); import-design §10 (New merchants); engine call 173.
- **MATCH-16.3** (data) Ticking "Create merchant" for the same text in two dialogs makes one merchant; a merchant made from a line with no category gets no default category.
  Example: two "BAECKEREI HOFF" lines, each with Create merchant ticked, give one merchant on Import.
  Source: page call 48.

## MATCH-17 Keep online shops' lines away from places
The city a statement names may be where a company is registered, not where the user bought; for online shops it means nothing at all.
Where: the review; the Tags page's merchant dialog holds the flag (TAGS)

- **MATCH-17.1** (calc) A city in the bank's line that agrees with a row's place (by the place's names and other names, or a place it lies within) adds 10 points to that candidate; a city that disagrees takes none away.
  Example: a line from "KAFFEERAUM, Dresden" and two rows of −12.00 € equally near: the row at the place "Dresden Neustadt", which lies within Dresden, gets 10 more points (not enough alone for the 20-point lead, so the line still waits); a row at a place in Leipzig loses nothing.
  Source: review page R1.15 (Pavel: "This may be the acceptor city of the company registration."); context page R2.6 (OK); import-design §8.4, §17 (Matching: decided by Pavel, round 1); engine call 143.
- **MATCH-17.2** (calc) When the line's guessed merchant or the row's merchant is an online shop, the city is ignored.
  Example: a line from "STREAMCO, Luxembourg" is guessed as the online merchant StreamCo; the user's row at his flat in Berlin gets no weight from the city either way.
  Source: review page R1.15 (Pavel: "Please add a flag to merchants to be an "online location", without a physical coordinates/location."); context page R2.6; import-design §6.6, §8.4; engine call 144.
- **MATCH-17.3** (data) An online shop's lines never get a place filled in.
  Example: a new transaction from a StreamCo line has no place, whatever city the statement names.
  Source: context page R2.6 ("never get a place filled in"); import-design §6.6, §8.4; page call 3 (the checkbox's hint).
- **MATCH-17.4** (data) A new transaction from an import gets no place, whether its merchant is online or not, and an add never changes a row's place.
  Example: a new transaction from "KAFFEERAUM, Dresden", merchant Kaffeeraum (not online): it is created with no place.
  Source: import-design §8.4, §9.3 (an add never overwrites the place); context page R2.6. App today (2026-12-10): no line gets a place; the plan writes `location_id: null` and an add never changes the row's place, `src/import/revolutPlan.ts:323`; `src/stores/importReview.ts:321`. Claude's call 2026-12-10: keep as the app does it. app (2026-12-10): `src/import/revolutPlan.ts:323`; `src/stores/importReview.ts:321`.

## MATCH-18 Teach the import a rule once
Some things the user says once: which account a file part is, where fees and ATM cash go, that a text always means one merchant; the import remembers them as rules, above anything it learns.
Where: the review and its first-time questions; the transaction dialog's "Always"; the Import page's "Rules" list (phone and PC)

- **MATCH-18.1** (data) Rules the user states rank above the examples. They say which account a file part is, a text with its context → a merchant, a category or the other account, an identifier → one of his accounts, the cash account per currency, the fee and tax categories, the category of moves between his accounts, and a file part to leave out. Rules sync. There is one rule per question: a newer answer replaces the older one; only a file part's account keeps one answer per account, so the personal and the joint account can both have a "Current".
  Example: a rule "KIOSK MITTE" → Household beats earlier KIOSK MITTE lines that went to Food.
  Source: import-design §6.2, §10 (item 1); decisions Round 9 (Claude's proposal, accepted).
- **MATCH-18.3** (calc) Among text rules the most specific wins, field by field: an exact text over a prefix, then a rule naming the account, the source, the line type or the direction, then a longer text, then the newer rule. A rule whose merchant, category or account is deleted is skipped as a whole.
  Example: the rules "KIOSK" (a prefix) → Snacks and "KIOSK MITTE" (exact) → Household: the line "KIOSK MITTE" gets Household, and "KIOSK OST" gets Snacks.
  Source: engine calls 160, 161, 162.
- **MATCH-18.5** (data) Rules staged on the review count at once, before Import saves them; a rule stated in the rules list is saved at once; a rule changed later in the list is never hidden by an answer staged before.
  Example: answering the fee question with Bank fees makes every waiting line with a fee use Bank fees at once, though nothing is imported yet.
  Source: engine calls 293, 294, 314.
- **MATCH-18.8** (sync) A tag merge rewrites the merchant and category an import rule gives, so the rule keeps working after the merge, also on the other devices; a rule naming neither tag is not rewritten.
  Example: the user merges the category Bakery into Bread: the rule "BAECKEREI HOFF" → Bakery now gives Bread on every device after a sync.
  Source: CLAUDE.md "Tags" (`TagsRepository.merge` rewrites "an import rule's merchant and category (`import_rules.outcome`)"; "a history or a rule that names none of the merged tags is not written"); engine call 250.

## MATCH-19 Know which numbers the matching uses
The user may want to tune the matching one day, so its numbers are fixed in one place; the log of what the app proposed and chose is STAGE-19.
Where: not on a page yet (the records sync with the lines)

- **MATCH-19.4** (calc) The matching numbers are fixed defaults, the same for every currency pair today: 60 s, one minor unit, 3 % between two currencies, 5 days between banks, 5 days back from a booking day, 10 % and 7 days for a pending line, 90 days for a refund, the scores of MATCH-01.4 and the 20-point lead.
  Example: a payment from Revolut EUR made in AMD and one made in GEL are both held to 3 %; no currency pair has its own percentage yet.
  Source: review page R1.12 (Pavel: "we may want to make it 3.5% later, for example. Or 3.5% for KZT, and 0.25% for EUR, idk."); context page R2.8 (OK); import-design §8.6; engine plan Task 6.

## Decided, not built yet

- A receipt as a second family of evidence: it adds to a row a bank line already took, its item parts do not count as an edit of what the bank line wrote, and a later bank update rescales them in proportion; a receipt sets the time source `receipt`. Source: import-design §7, §9.7, §15; context page R2.5, R2.16; decisions Round 2.1.
- The idbank and bcc.kz statements: transfers between banks paired on two statement lines, idbank matched by its operation amount (its AMD side is rounded), bcc.kz's pending lines. Source: import-design §7.5, §15; decisions Round 6.3.
- The other app's history: its accounts and categories mapped by rules and the memory, its rows matched against rows typed in this app; receipt item lines teaching the memory. Source: import-design §10 ("Later sources reuse it"), §15.
- A way to look back at the decision log and adjust the scores. Source: import-design §2 (Non-goals: "No screen for analysing the decision log; the data is collected now"); review page R1.11.
- A transfer's fee part linked to spending, or counted as spending (v1.1). Source: MTKR-318 (Pavel, 2026-12-15, call 2 A on MTKR-291: "Maybe we can make it link somehow? Let's create a ticket for it for `v1.1`.").

## Declined or undecided

- A matcher that learns, with scores adapting to the user's choices: declined; only "what is this line?" learns (MATCH-01.9). Source: decisions Round 5 (Claude's proposal, accepted).
- Bank texts stored as merchants' other names: declined (MATCH-14.7). Source: decisions Round 4.2.
- A fallback category for every line nothing covers: declined (MATCH-14.8). Source: review page R1.30; import-design §17 (Categories and merchants).
- Combining lines, or matching a sum, by itself: declined; only the user combines (MATCH-01.8). Source: context page C8; import-design §9.8.
- Whether a Revolut line keeps its started time, amount and text from pending to completed: no sample has shown it yet; until one does, a completed line looks for its pending line within 60 s (MATCH-12.14). Source: import-design §16; Pavel, 2026-12-10 (decisions record, MATCH-12.14).
- What a currency exchange line looks like and becomes: open, no sample; imported as an expense plus an income until a real one appears (MATCH-07.9). Source: import-design §16; Pavel 2026-12-10.
- Percentages per currency pair (3.5 % for KZT, 0.25 % for EUR): possible, none set; Pavel was unsure. Source: review page R1.12; context page R2.8.
- Whether the memory (a rule, earlier lines of a text) still gives a move between the user's own accounts a category, or every move imports with none (MATCH-08.5): an open call on MTKR-291, built as recommended (the memory applies) until Pavel answers. Source: category-optional-design §12.

## Gaps and conflicts

- MATCH-07.3 [known defect] A top-up's moved amount with no category: MTKR-291, not built yet (T4).
- MATCH-07.7 [known defect] Only an expense or an income needs a category: MTKR-291, not built yet (T4).
- MATCH-07.10 [known defect] A transfer's fee part by its shape, the converted fee between two currencies: MTKR-291, not built yet (T4).
- MATCH-08.5 [known defect] A move between own accounts with no category and no question: MTKR-291, not built yet (T4).
- MATCH-14.8 [known defect] No category: an expense or income waits, ticked or not; a transfer goes in: MTKR-291, not built yet (T4).

## Boundary notes

