# Import: MoneyLover's export: stories

> **Synthetic data.** Every amount, name, note, category, account name and other value in this file is synthetic (invented or generalised), never copied from a real export. Use only synthetic data in this file (MTKR-281).

Prefix: MLOVER
Mined: 2026-12-19 at commit 247e7d0 from the approved design and Pavel's answers, before the build (MTKR-366). Updated 2026-12-20 at the build's end (MLOVER-02.6, 03.9, 04.2, 04.5, 07.5, 08.1 changed or added; design §16), after the acceptance re-run (MLOVER-05.1, 05.4 changed, 05.7 added; design §16), and in the final fix round (MLOVER-02.2, 02.6, 03.2, 03.5, 05.4, 05.7 changed, 06.8 added; design §16); every rule is named by a test (docs/stories/coverage/2026-12-20-mlover.md).
Sources: docs/plans/2026-12-19-moneylover-import-design.md ("design" below: §2–§10, §12, §14, §15, and its decision tables M, W, S, T, R and O); docs/plans/2026-12-19-moneylover-decisions.md ("decisions" below: the calls page, Pavel's answers of 2026-12-19, by call slug); MTKR-366. The design's tables cite import-fixer-1's review findings (B1–B6, S1–S9), named here where a rule comes from one.

## MLOVER-01 Bring a MoneyLover export in
The user exports everything from MoneyLover and puts the file on the Import page, from the PC or from the phone.
Where: the Import page, the file list (phone and PC)

- **MLOVER-01.1** (screen) A CSV whose header holds MoneyLover's nine columns (ID, Note, Amount, Category, Account, Currency, Date, Event, Exclude Report), in any order and letter case, with or without a BOM and with CRLF line ends, is read as a MoneyLover export; a Revolut CSV is never taken for one, nor a MoneyLover export for Revolut's.
  Example: an export saved with a BOM and CRLF line ends is listed as "MoneyLover CSV · 1,240 rows · 6 accounts"; the same columns in another order and in lower case read the same rows; a Revolut CSV dropped beside it stays a Revolut CSV.
  Source: design §2, §4 ("The reader"), §10 ("Arrival").
- **MLOVER-01.2** (screen) A row whose date or amount cannot be read is left out and named in the file's note; the file's other rows are staged.
  Example: row 7's Amount reads "12,40": the note names row 7, and the other rows are in the review.
  Source: design §4 ("The reader", as STMT-04.13 does for Revolut).
- **MLOVER-01.3** (data) A newer MoneyLover export takes out of the review the lines that older exports still staged hold for the MoneyLover accounts it holds; a choice made on such a line moves to the same line of the newer export; an older export left with no line in the review that no Import read leaves the device, and the lines of accounts the newer export does not hold stay.
  Example: Monday's export (Wallet and Card) is staged, not imported; Friday's export holds Wallet only. Monday's Wallet lines leave the review, a pick made on one of them moves to the same line of Friday's export, and Monday's Card lines stay.
  Source: design §4 ("The newest export wins, per MoneyLover account").
- **MLOVER-01.4** (data) A row's event (MoneyLover's trip name) is kept with its line as the file gave it and written nowhere: no journey is set from it and no question about events is asked.
  Example: a row with the event "Lisbon trip" fills in the user's row of −12.40 €, which has no journey; after Import it still has none.
  Source: decisions `ml-events-to-journeys` (Pavel, 2026-12-19, Change: "Never used that feature in MoneyLover to its fullest, please ignore."); design §3.4.

## MLOVER-02 Say what each MoneyLover account is
The first time an export comes in, the user says, per MoneyLover account, which app account it is and what to do with its rows that the app does not have.
Where: the Import page, the account question and the rules list (phone and PC)

- **MLOVER-02.1** (data) Each MoneyLover account is asked once: an app account with Augment (fill in the app's rows) or Add (also add the rows the app lacks), or Ignore; an answer the user gives or confirms is kept as a rule, and a later export asks nothing more about that account; a pre-pick he did not confirm (an Augment or Ignore taken as it was) saves no rule and is worked out again at each import.
  Example: the user answers Wallet → Cash EUR with Add, Card → Revolut EUR with Augment, Old savings → Ignore; next month's export goes straight to the review.
  Source: MTKR-366 (Pavel's three outcomes per MoneyLover account); design §3.1 (option A).
- **MLOVER-02.2** (screen) The question pre-picks, drawn derived, the app account the MoneyLover account's name and its rows recorded suggest, with Augment when that account has bank statement lines recorded, Add when it is a cash account, and Ignore otherwise or when nothing suggests an account; an Ignore only pre-picked reads as a suggestion until it is answered.
  Example: Card suggests Revolut EUR, which has statement lines: Augment. Wallet suggests Cash EUR, a cash account: Add. Travel card suggests an account with no statement lines that is not cash: Ignore, which reads "Ignore is suggested: its rows would record nothing." until the user or a rule answers it, then "Ignored: its rows record nothing.".
  Source: design §3.1 ("Pre-pick"; import-fixer-1's review B5, relaying Pavel: "I don't want to add <that card> yet"), §16 (the final fix round: a pre-pick reads as a suggestion).
- **MLOVER-02.3** (data) An ignored MoneyLover account records nothing; its rows show folded under "Account ignored", and they come in as new once the account is answered.
  Example: Old savings' 30 rows are ignored; a month later the user answers Savings EUR with Add, and the 30 rows are in the review as new rows.
  Source: design §3.1 ("Ignore"), M17.
- **MLOVER-02.4** (data) A MoneyLover account whose rows are recorded under an app account cannot be given another one: the answer is refused in plain words and nothing changes.
  Example: Card's rows were imported under Revolut EUR; answering Card → Joint EUR is refused.
  Source: design §3.1 ("Bound once recorded", as STMT-03.33 for a statement).
- **MLOVER-02.5** (data) A MoneyLover account renamed in MoneyLover is asked again, pre-picked from its rows recorded, and its rows imported before are seen before.
  Example: the user renames Card to Main card in MoneyLover; the next export asks for Main card with Revolut EUR pre-picked, and its rows of last month show under Seen before.
  Source: design §3.2.
- **MLOVER-02.6** (screen) Before Import, each Add answer shows how many new rows it creates once the categories are answered, counting those that only wait for a category and saying how many; a row proposed onto one of the app's rows is none of them, though it waits for its category too.
  Example: answering Wallet → Cash EUR with Add shows "42 new rows on Wallet"; when 5 of them wait for a MoneyLover category it reads "42 new rows on Wallet (5 need a category)". Wallet's "Market" −15.00 €, whose row the app has on Card that day, is proposed there and not counted.
  Source: design §3.1 ("The count shown"), §14 (import-fixer-1's review S9 (a)); the manager's rulings on the T22 review, I1, and on the final review, m4 (design §16).
- **MLOVER-02.7** (sync) Changing a MoneyLover account's answer between Ignore and an account replaces its rule in one write; changing only its mode updates the same rule; two devices that answer one account differently before a sync make the question ask again, naming both accounts.
  Example: Old savings was ignored and is now answered Savings EUR: the ignore rule is retired as the new one is saved. Wallet switched from Add to Augment keeps its one rule. The phone answers Card → Revolut EUR and the PC Card → Joint EUR before a sync: after it, Card is asked, naming both.
  Source: design §3.1 ("Rule ids"; import-fixer-1's review S4).

## MLOVER-03 Import the export again and again
MoneyLover's export holds everything every time, so each import brings the rows imported before as well as the new ones.
Where: the Import page, the review (phone and PC)

- **MLOVER-03.1** (data) A MoneyLover row is known again by its app account, date, signed amount, currency and its place among equal rows; a changed note, category or event, or another MoneyLover account mapped to the same app account, does not make it a new row.
  Example: Card's "Coffee" −3.20 € on 4 Mar comes again with the note "Flat white": it is the row imported before, with a changed note.
  Source: design §3.2.
- **MLOVER-03.2** (data) Rows equal in account, date and amount are paired with the rows recorded before by their content first (account, note, category, event), then in order; a row still staged never pairs with a row its own export gave at an earlier Import: it is a row of its own.
  Example: Card holds "Bus" and "Tram", both −2.50 € on 4 Mar; the user deletes "Bus" in MoneyLover: the next export's "Tram" stays the row recorded as "Tram", and the row recorded as "Bus" is missing. An export's "Seeds" −12.00 € went in with "Paint" as a split; its "Tools" −12.00 € of the same day, left staged, is a new row, never "Seeds" seen again.
  Source: design §3.2, R11, R12, §16 (the final fix round: a recorded line's grouping is settled).
- **MLOVER-03.3** (data) A row seen before and unchanged writes nothing, and an edit the user made in the app since stands.
  Example: last month's "Lunch" row comes again unchanged; the user has since changed his row's note to "Dinner with Ann": the import writes nothing, and his note stays.
  Source: design R1.
- **MLOVER-03.4** (screen) A row no longer in an export (of a MoneyLover account the export holds, dated within the export's first and last date, the export not older than the newest row recorded): a row Add made waits with "No longer in MoneyLover: delete the row it made" or "Keep it", nothing chosen, and Keep it is not asked again; a row that only filled in a row of the app stays, and nothing is asked.
  Example: Wallet's "Market" −8.00 € was added last month and is deleted in MoneyLover: the next full export asks about it. A Card row that only gave a bank row its note is deleted in MoneyLover: nothing is asked and the note stays.
  Source: design R13, R14, R16, R17.
- **MLOVER-03.5** (data) A row whose date or amount was changed in MoneyLover is taken for the row recorded before with the same account, note and category and the same date or amount: a row Add made is proposed for an update and waits, never created a second time; a row that filled in one of the app's rows may take that row again; on Import the old line is recorded as replaced. An update ignored replaces the old line too: the row stays as it was, and is never offered for deletion while MoneyLover has the edited row.
  Example: Wallet's "Lunch" −12.40 € on 4 Mar, added last month, now reads −14.20 €: the review proposes "Changed in MoneyLover: 12.40 → 14.20" on the row it made and waits; no second row appears. Ignored, the row keeps −12.40 €, and next month's export asks nothing about it.
  Source: design R8, §16 (the final fix round: the final review's I1).
- **MLOVER-03.6** (data) A row a bank statement line holds is never offered for deletion or for an amount update from MoneyLover: the bank's amount wins.
  Example: a cash row Add made was later met by a bank line; MoneyLover changes it from −12.40 € to −14.20 €: no update is offered and the row keeps −12.40 €; deleted in MoneyLover later, it stays and nothing is asked.
  Source: design R8, R14, O5 (import-fixer-1's review B3).
- **MLOVER-03.7** (data) A row moved in MoneyLover to an account mapped to another app account finds the row its earlier line held, and that line is recorded as replaced.
  Example: a −20.00 € row kept on Wallet in MoneyLover was taken onto the user's row on Revolut EUR; he moves it in MoneyLover to Card, mapped to Revolut EUR: the next export's row fills in the same row of Revolut EUR, and no row is added.
  Source: design R8a (import-fixer-1's review S2).
- **MLOVER-03.8** (data) A row ignored before and then edited in MoneyLover stays ignored.
  Example: a "Snack" row the user ignored is changed in MoneyLover from −9.00 € to −9.50 €: the next export shows it under "Ignored earlier", not as a new row.
  Source: design R8b (import-fixer-1's review B6).
- **MLOVER-03.9** (data) A row an Add made that no live MoneyLover line holds any more (two devices importing different exports before a sync, one then editing a row) is offered for deletion, unticked, as a stray row; a leg that two live lines hold is listed as a conflict and written through neither.
  Example: the phone and the PC each import an export before a sync, one export holding Wallet's "Lunch" −12.40 € as typed, the other as edited to −14.20 €; after the sync, the next import lists the row no line names under "Stray rows", unticked, and imports nothing on it by itself.
  Source: design §3.5, R18, §16 (the manager's ruling E1, from the T13 review: "no duplicates").

## MLOVER-04 Find my row for each MoneyLover row
Most MoneyLover rows are payments the bank statement brought already; each must find its row in the app.
Where: the Import page, the review (phone and PC)

- **MLOVER-04.1** (data) A MoneyLover row fills in the one row of its app account with the same amount on its date, ticked; equal rows on one day pair one to one in order.
  Example: Card's −12.40 € on 4 Mar and the one −12.40 € bank row of Revolut EUR that day: the MoneyLover row fills it in. Two −2.50 € rows in MoneyLover and two −2.50 € bank rows that day pair first with first, second with second.
  Source: design M1, M2.
- **MLOVER-04.2** (data) With no row of the same amount on its date, a row a day away is proposed, then a single row 2 or 3 days away; a row one minor unit off (a cent in euros, a yen in yen, 0.001 in dinars, a satoshi in bitcoin), or a row on another mapped account, is proposed too; each waits for the user and never goes in by itself, and several candidates wait with none chosen.
  Example: a −25.00 € dinner typed in MoneyLover on Friday, the bank's −25.00 € row booked on Monday and nothing closer: Monday's row is proposed and the line waits. Two −25.00 € rows 2 or 3 days away: both are listed, none chosen.
  Source: design M3–M6, §5 ("One minor unit"); decisions `ml-date-window-proposal` (Pavel, 2026-12-19, OK: "Yes, the app should propose, but not autoconfirm.").
- **MLOVER-04.3** (data) Each side of a MoneyLover transfer finds its row on its own account; nothing makes the two sides one transaction.
  Example: MoneyLover has Savings → Joint 100.00 € where the bank went Savings → Current → Joint: the send row fills in the Savings → Current transfer's Savings side, the receive row the Current → Joint transfer's Joint side.
  Source: design §7, M12.
- **MLOVER-04.4** (data) A transaction's side on one account that another MoneyLover row holds is no candidate, unless only rows missing from this export hold it; the other side of the same transaction is still a candidate, and a bank line's hold is no obstacle.
  Example: an ATM withdrawal's send row fills in the transfer's Revolut side; the receive row on Wallet still finds the same transfer's cash side. A bank row that another MoneyLover row filled in is not offered to a second MoneyLover row of the same amount and day.
  Source: design §3.3 ("A claim is a leg"), §5 (import-fixer-1's review B1, S2).
- **MLOVER-04.5** (screen) A row of the app near a MoneyLover row (same account and sign, within a day, more than one minor unit off) is never matched: in either mode the MoneyLover row waits with it offered under "Pick one of my rows…" and "Add as a new row", nothing chosen.
  Example: a MoneyLover row of −15.00 € and a bank row of −14.30 € the same day: no match; the line waits with the bank row offered.
  Source: design M5a.
- **MLOVER-04.6** (data) On an Add account, a MoneyLover row with a row of the same amount within 3 days, or a near row, is never added ticked.
  Example: on Wallet (Add), a −6.00 € row with the user's −6.00 € cash row two days later waits with that row proposed; it is not added.
  Source: design M16; decisions `ml-date-window-proposal` (the call's "In both cases", Pavel, 2026-12-19, OK).
- **MLOVER-04.7** (screen) A one-to-one match waits when its note names the total of another free row of its account that a split with it would complete exactly, and the split is proposed beside it.
  Example: Card's "Shop 18.00" −12.00 € and −6.00 €, with bank rows of −18.00 € and −12.00 € that day: the −12.00 € row would match −12.00 € one to one, but its note names 18.00, which it completes with the −6.00 € row: the match waits, with the split proposed.
  Source: design M6a (import-fixer-1's review S8).

## MLOVER-05 Several MoneyLover rows for one charge, or one for several
In MoneyLover the user spread one purchase over categories, or noted several charges as one row; the app joins them up once he confirms.
Where: the Import page, the review (phone and PC)

- **MLOVER-05.1** (data) 2 to 5 MoneyLover rows of one account and sign, within a day of one row of the app, that add up exactly to it are proposed as its split and wait; confirmed, they become its category parts. Rows with a MoneyLover transfer row among them split only a transfer of the app (both accounts set); rows with none split no transfer.
  Example: a bank row of −45.30 € and MoneyLover rows of −30.10 € Groceries and −15.20 € Household on its day: "These rows are one charge" waits; confirmed, the row has two parts, 30.10 € Groceries and 15.20 € Household. "Send to Joint" −10.00 € and "Transfer fee" −0.50 € on a bank transfer of −10.50 € to Joint are its split too; "Send to Kids" −12.00 € and "Pots" −18.00 € on a card payment of −30.00 € are none.
  Source: design M7, S1, T7, §16 (the acceptance re-run); MTKR-366 (Pavel: "doing splits manually is one of the reasons why we started to create this new app.").
- **MLOVER-05.2** (calc) A confirmed split folds rows of one category into one part, keeps the row's totals on both sides (each part's other-currency amount in proportion, the rounding remainder on the largest part), keeps the bank's fee part and takes the fee out of the largest part, and gives a one-cent difference to the largest part.
  Example: MoneyLover rows of −10.00 € Food, −5.00 € Food and −5.00 € Drinks on a bank row of −20.00 € that paid 22.00 USD: two parts, Food 15.00 € / 16.50 USD and Drinks 5.00 € / 5.50 USD. Rows of −10.01 € Food, −5.00 € Food and −5.00 € Drinks on a −20.00 € row in euros only, one cent over: Food takes 15.00 €, Drinks 5.00 €, and the row keeps 20.00 €.
  Source: design S1–S4.
- **MLOVER-05.3** (screen) A split proposed onto a row the user split himself waits, with "Keep mine" chosen and "Use MoneyLover's split" offered.
  Example: the user split his −45.30 € row into 40.00 € Groceries and 5.30 € Household; MoneyLover's rows propose 30.10 € and 15.20 €: the line waits with Keep mine chosen.
  Source: design S5.
- **MLOVER-05.4** (data) One MoneyLover row equal to the sum of 2 to 4 rows of its account within a day is proposed as covering them and waits; confirmed, it is recorded once, and its note is written on each covered row. A MoneyLover transfer row covers only transfers of the app; another row covers no transfer. A cover of the app's transfers keeps their category: no category is offered, and the two sides of one move covering them never write over each other. A cover is shown at MoneyLover's whole amount.
  Example: MoneyLover's "Taxi to the airport" −30.00 € and two bank rows of −18.00 € and −12.00 € that day: proposed as covering them; confirmed, both rows read "Taxi to the airport". "Send to Savings" −300.00 € and two bank transfers of −200.00 € and −100.00 € to Savings that day: proposed as covering them, shown at 300.00 €, with no category offered.
  Source: design M10, S7, §16 (the acceptance re-run; the final fix round); decisions `ml-one-row-several-charges` (Pavel, 2026-12-19, OK: "Yeah, MoneyLover stuff is logged manually, so the user sometimes groups data together, and sometimes not. And sometimes spreads by categories.").
- **MLOVER-05.5** (data) A group whose MoneyLover rows all map to one app category is no split: the row keeps one part, and its category is handled as for one MoneyLover row.
  Example: −8.00 € Snacks and −4.00 € Sweets, both mapped to Food, on a bank row of −12.00 € in Groceries: the row keeps Groceries, with Food offered.
  Source: design S1a (import-fixer-1's review S6).
- **MLOVER-05.6** (calc) A split's notes become one description: a number equal to the row's total is taken out of each note, notes equal but for letter case are kept once, a note contained in another is dropped, and the rest are joined by "; " in file order.
  Example: "Rewe 45.30", "rewe" and "Rewe groceries" on a 45.30 € charge give "Rewe groceries"; "Bread" and "Soap" give "Bread; Soap".
  Source: design §6.1 (import-fixer-1's review S7).
- **MLOVER-05.7** (screen) Groupings (splits, covers, a one-to-one match's split by its note) that share a MoneyLover row or a row of the app wait listed together, none chosen, each offer naming the line's partners (or, for two covers, their rows), so no two read the same. A grouping that only a member's own one-to-one row competes with waits as that row alone or the group, in those words, none chosen, each with a button. A member's row that is one of the grouping's own rows, or another MoneyLover row's proposal on one of its rows, competes with nothing: the grouping is shown whole. A group taken from its offer can be taken back ("These rows are not one charge"); an offer another tab made stale is refused.
  Example: MoneyLover's "Pots" −18.00 € and "Seeds" −12.00 € add up to a bank row of −30.00 €, and the bank has a −12.00 € row the day after "Seeds": "Seeds" waits with "These rows are one charge: your 30.00 of 7 Nov, with “Pots”" and "Your 12.00 of 7 Nov alone", "Pots" with the group, none chosen. A second −30.00 € row that day would make the two splits compete: "Several groupings fit these rows". "Bread" −28.50 € and "Bag" −1.50 € on a −30.00 € row: "Bread" is near the −30.00 € row it is a part of, and the split waits whole.
  Source: design M11, §16 (the acceptance re-run: the manager's rulings; a member's row that is the grouping's own, and another row's proposal, competing with nothing are the fixer's calls, recorded there; the final fix round: the final review's m2, m3 and the browser pass).

## MLOVER-06 Fill in my rows without losing what I typed
A MoneyLover row brings its note, and maybe its category, to a row the app already has; nothing the user typed in the app is lost.
Where: the Import page, the review (phone and PC)

- **MLOVER-06.1** (screen) A MoneyLover note fills an empty description, ticked. Against a description the user typed, his stays and the line is ticked, with "Use MoneyLover's" and "Keep both" offered; Keep both writes his, "; ", then MoneyLover's, and a later change in MoneyLover never replaces his part.
  Example: the bank row has no note: "Pizza night" is written. The user typed "Bread and milk" and MoneyLover says "Bakery": his note stays, ticked; Keep both gives "Bread and milk; Bakery".
  Source: design W1–W3, §3.5; decisions `ml-your-note-vs-moneylover` (Pavel, 2026-12-19, OK).
- **MLOVER-06.2** (data) A MoneyLover row never changes the amount, time, account, merchant, place, journey or tags of a row of the app it fills in.
  Example: "Lunch" −12.40 € on 4 Mar fills in a bank row of −12.40 € at 13:05 with the merchant Café Blau: the time, the amount, the account and the merchant stay.
  Source: design §4 ("Never the amount or the time"), §6.1.
- **MLOVER-06.3** (data) On a re-import, what a MoneyLover row wrote is updated while the row still holds it; once the user changed it, his stays and MoneyLover's new value is offered or waits as on a first import; a bank line that later rescaled the parts or split off its fee is not taken for his change.
  Example: a note written as "Lunch" changes in MoneyLover to "Lunch with Ann": while the row says "Lunch", it is updated, ticked. Had the user typed "Team lunch", his note stays, with "Lunch with Ann" offered. Parts 30.10 € and 15.20 € that a bank line rescaled to 30.00 € and 15.15 € still count as the split's own.
  Source: design R2–R7, §3.5.
- **MLOVER-06.4** (data) An update made through one MoneyLover row of a group (a split, a row covering several) rewrites what every row of the group is recorded as having written.
  Example: a split wrote "Bread; Soap"; the first row's note changes to "Rye bread": the row becomes "Rye bread; Soap", and the second row's next change is not taken for the user's edit.
  Source: design §3.5 ("A group is rewritten whole"; import-fixer-1's review B2).
- **MLOVER-06.5** (data) A category merged since a MoneyLover row wrote it is not taken for the user's change.
  Example: a split wrote parts in Snacks and Drinks; the user merges Snacks into Food; MoneyLover's Drinks row then changes its category: the update goes in.
  Source: design §3.5 (import-fixer-1's review S1).
- **MLOVER-06.6** (screen) On a row of the app that a MoneyLover row fills in one to one, or covers, the row keeps its category; MoneyLover's is offered as "Use MoneyLover's category", never written by default, and the line does not wait.
  Example: the bank row is in Groceries and MoneyLover says Household for the same −12.40 €: the row stays Groceries, with Household one click away.
  Source: design W5, R7; decisions `ml-category-on-augment` (Pavel, 2026-12-19, OK).
- **MLOVER-06.7** (screen) Wherever a MoneyLover row sits beside a row of the app (a match, a covered row, a conflict, any proposal), the review shows both apps' category name and note side by side, the app row's and MoneyLover's, also when they agree.
  Example: MoneyLover's Household / "Bakery" matched to the user's Groceries / "Bread and milk": both pairs are shown side by side; a match where both say Groceries / "Lunch" shows both too.
  Source: decisions `ml-category-on-augment` (Pavel, 2026-12-19: "Yup. And most of all, show the category name and the note from both apps, for the user to not make the decision blindly."); design §6.1.
- **MLOVER-06.8** (screen) "Adds to your row" and the result say what MoneyLover's rows bring as MoneyLover's: its note or category, on how many rows the categories change, and the rows that matched with nothing to write; never the bank's data or a fee part.
  Example: a confirmed split of a −30.00 € row and a cover whose note is MoneyLover's own "Send to Savings" are imported: the result reads "1 row you have got MoneyLover's note or category; its categories changed" and "1 MoneyLover row matched a row you have, with nothing to write".
  Source: design §6.1, §16 (the final fix round: the manager's rulings on the browser pass).

## MLOVER-07 Copy what MoneyLover has and the app does not
Cash spent and rows newer than the last statement are in MoneyLover only; the user adds them, or waits for the bank.
Where: the Import page, the review (phone and PC)

- **MLOVER-07.1** (data) An unmatched row of an Augment account dated on or after the day of its newest bank statement line, or of an account with no statement lines, waits quietly, folded under "Waits for the bank's statement", and nothing synced is written; once the statement is imported, it finds its row.
  Example: the last Revolut statement imported ends on 10 Mar; Card's rows of 10 Mar and 12 Mar with no bank row wait folded; after the next statement's Import, they fill in its rows.
  Source: design M14, O2 (import-fixer-1's review S3, B5).
- **MLOVER-07.2** (screen) An unmatched row of an Augment account dated before that day waits with "Add as a new row", "Pick one of my rows…" and "Ignore", nothing chosen.
  Example: Card's −7.00 € on 2 Mar finds no bank row while the statements cover March up to the 10th: it waits with the three choices.
  Source: design M15.
- **MLOVER-07.3** (data) An unmatched row of an Add account becomes a row with a date only, its category from the category map and its note as its description, ticked once it has a category; with no mapped category, it waits for one.
  Example: Wallet's "Market" −9.60 € on 5 Mar in MoneyLover's Groceries, mapped to Food: Cash EUR gets an expense of 9.60 € in Food on 5 Mar, no time shown, note "Market".
  Source: design §7 ("What Add creates"), M16.
- **MLOVER-07.4** (data) On Add accounts, a send row and a receive row of the same day and amount make one transfer; a side whose partner waits waits with it; a side whose partner filled in an expense or an income is proposed as that row's other side; a side whose partner is ignored or missing becomes an expense or an income.
  Example: Wallet's "Send to Piggy bank" −50.00 € and Piggy bank's "Received from Wallet" +50.00 € the same day: one transfer of 50.00 € from Cash EUR to Piggy EUR. A Wallet row whose partner on Card still waits for the statement waits too.
  Source: design T1–T6.
- **MLOVER-07.5** (data) A bank line imported later meets a row MoneyLover added by its day, and an ATM line proposes a cash row MoneyLover added as its other side and waits, never making a second cash row.
  Example: Wallet's "Received from Card" +100.00 € came in as an income on Cash EUR, Card being ignored; the Revolut ATM line of −100.00 € imported later proposes that income as its other side. Two equal cash rows MoneyLover added on one day meet two ATM lines of that amount one each, never both on the first.
  Source: design O4, O5.
- **MLOVER-07.6** (screen) A transfer between two Augment accounts that the app does not have waits, with the bank's transfers on the same route within 3 days offered under "Pick one of my rows…", nothing chosen; "Add as a new row" on either side makes one transfer.
  Example: MoneyLover's Current → Savings 200.00 € on 6 Mar, with bank transfers Current → Savings of 150.00 € on 5 Mar and 60.00 € on 8 Mar: both are offered; Add as a new row would make one transfer of 200.00 €.
  Source: design T1a (import-fixer-1's review S5).

## MLOVER-08 Leave MoneyLover's bookkeeping out
MoneyLover's balance adjustments are bookkeeping, not money spent or received.
Where: the Import page, the review and the result (phone and PC)

- **MLOVER-08.1** (data) A row whose note is MoneyLover's "Adjust Balance" is ignored by default, in any mode, and the skip is remembered; on an Add account whose balance then differs from MoneyLover's, one balance correction is suggested after Import: the account holds MoneyLover's balance (the sum of the export's rows of every MoneyLover account answered Add onto it) at a moment 1 ms after the account's last row dated on or before the export's last day, in that row's zone. None is suggested for two exports or for an export that starts after the earliest recorded line of those accounts.
  Example: Wallet's "Adjust Balance" +3.20 € on 5 Mar is ignored on Import; Wallet's balance in the app is 3.20 € below MoneyLover's, and the result suggests one correction, placed just after Wallet's last row up to the export's last day.
  Source: design M13, §14 (a call made; it was call 2 on the design's list, not put to Pavel).

## MLOVER-09 Map MoneyLover's categories to mine
MoneyLover's categories are not the app's; the user maps each once.
Where: the Import page, the MoneyLover categories question (phone and PC)

- **MLOVER-09.1** (screen) Each MoneyLover category that a split or an added row would write is asked once, pre-filled, drawn derived, with the app category most of its strict one-to-one matches hold when at least three agree, else empty; the answer is kept as a rule.
  Example: MoneyLover's Groceries, whose one-to-one matched rows are in Food six times and in Household once, is pre-filled with Food; Snacks, matched on two rows only, is asked empty. Neither is asked again.
  Source: design §3.4.

## MLOVER-10 Undo a MoneyLover import
The user takes back a MoneyLover import that went wrong.
Where: the Import page, the result (phone and PC)

- **MLOVER-10.1** (data) Undo of a MoneyLover Import puts back the notes, the parts and what each row was recorded as having written, deletes the rows it added, and brings back the rows it deleted; it is offered only while none of those rows changed since.
  Example: an Import wrote notes on 40 rows, split 5 and added 12 cash rows; Undo puts back the notes and parts and deletes the 12 rows. Once the user edits one of those rows, Undo is no longer offered.
  Source: design §10 ("Undo"; the import's Undo, design §9.6 of the import design).

## Decided, not built yet

- "Forget this MoneyLover account's lines": removes the record of an account's MoneyLover rows and offers to delete the rows its Add answers made, for a wrong mapping noticed after Import. Source: design §14 (import-fixer-1's review S9 (b)), a follow-up outside MTKR-366.

## Declined or undecided

- Deleting the newest rows in MoneyLover makes later exports "older" than the newest row recorded, so nothing is judged missing until a newer row appears; deleting the earliest rows has the mirror effect (R17: nothing is asked about rows before the export's first day). Accepted as the design's criterion, documented, not changed (build ruling on the T13 review, design §16).
- Trips (MoneyLover events) as journeys: Pavel declined (MLOVER-01.4). Source: decisions `ml-events-to-journeys` (Pavel, 2026-12-19: "Never used that feature in MoneyLover to its fullest, please ignore.").
- An export in another language: its transfers and balance adjustments read as plain rows; a call made, stands unanswered. Source: design §2, §14.
- Two devices importing the same export before a sync get a conflict report on equal rows; a call made, stands unanswered. Source: design §3.5, §14.

## Gaps and conflicts


## Boundary notes

- The review page in general (Import selected, Import all as is, Ignore selected, Save now, two tabs, the Undo button) is STAGE's; this area holds what differs for MoneyLover rows. The account question is STMT-03's; its MoneyLover parts follow MLOVER-02. A bank line meeting a row MoneyLover added is MATCH's date-only matching; MLOVER-07.5 names the case.
