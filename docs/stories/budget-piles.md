# Budget piles: carry-over and moves: stories

Prefix: PILE
Mined: 2026-12-09 at commit a5e2a9e from the docs; compared with the tests and the code on 2026-12-10 (docs/stories/coverage/budget-piles.md). Rules sourced to the app say so in Source.
Sources: docs/plans/2026-11-10-budgets-decisions.md (2.2, 4.4, 7.2, 8.1, 8.4, 8.7, 8.8, 8.9, 8.11, the notes of 18 and 24 Nov); docs/plans/2026-11-10-budgets-design.md (§6.4, §6.5, §7, §8, §9, §12, §13, §17); docs/plans/2026-11-14-budgets-data-design.md (§5 and the `budget_moves` row); docs/plans/2026-11-18-budgets-ux-fixes.md (§5); "Calls made" of docs/plans/2026-11-14-budgets-step1-plan.md (with its Task 4 test outcomes for piles and moves), 2026-11-14-budgets-step1-pages-plan.md, 2026-11-14-budgets-step2-plan.md, 2026-11-18-budgets-ux-fixes-plan.md; TASKS.md "Budgets (next)" Done entries; REQUIREMENTS.md "Budgets"; CLAUDE.md "Budgets". The 2026-11-24 calendar-dials plan holds nothing on piles or moves beyond how an envelope or a budget with no period is drawn as a dial (GAUGE's).

## PILE-01 Let what I do not spend carry into the next period
The user wants a budget's leftover, or its overspend, to follow into the next period instead of starting every period fresh: Max's personal money keeps what is left; Food forgets it.
Where: the budget form's carry-over fields; a budget's page (phone and PC)

- **PILE-01.1** (data) Carry-over is dropped by default: each period starts fresh, and each budget chooses for itself.
  Example: Food has a limit of 500.00 € and the default carry-over; October counts 420.00 €. The 80.00 € left over is dropped, and November's allotted is 500.00 €.
  Source: decisions 2.2 (picked "Each budget chooses"), 4.4 (Pavel: "One may want to discard (like Food), and another may want to carry over (Max's personal money)"); design §8.
- **PILE-01.2** (calc) With a leftover kept in the budget's own pile, the leftover is added to the next period's allotted; a period that ends over the limit uses the overspend rule, not the leftover one.
  Example: Max's money has a limit of 100.00 € and keeps leftovers in its own pile. October counts 60.00 €: 40.00 € is kept, and November's allotted is 100.00 + 40.00 = 140.00 €. November counts 150.00 €: the result is 140.00 − 150.00 = −10.00 €. The overspend rule is the default (drop), so the 10.00 € is dropped and December's allotted is 100.00 €.
  Source: design §8; decisions 4.4; step1-plan Task 4 (pile outcomes).
- **PILE-01.3** (calc) With an overspend kept in the budget's own pile, the overspend is taken from the next period's allotted.
  Example: Max's money (limit 100.00 €) keeps overspends in its own pile. October counts 130.00 €: −30.00 € is kept, and November's allotted is 100.00 − 30.00 = 70.00 €.
  Source: design §8 ("an overspend takes from it"); step1-plan Task 4.
- **PILE-01.4** (screen) A budget's leftover and its overspend are set the same way by default, or each separately.
  Example: the user keeps the one shared choice "own pile" for Max's money; both leftovers and overspends are kept. Then they split it: leftover in the own pile, overspend dropped. October counts 130.00 € on a limit of 100.00 €: the 30.00 € overspend is dropped and November's allotted is 100.00 €.
  Source: design §8 ("the same way for both by default, or separately"); decisions 7.2 (Pavel picked "Leftover vs overspend").
- **PILE-01.5** (calc) Pile amounts add up across periods, not only across two: each period's allotted is its limit plus the pile it starts with.
  Example: Travel has a limit of 200.00 € and keeps leftovers in its own pile. January counts 120.00 €: result 80.00 €, kept. February's allotted is 200.00 + 80.00 = 280.00 €; it counts 150.00 €: result 130.00 €, kept. March's allotted is 200.00 + 130.00 = 330.00 €; it counts 200.00 €: result 130.00 €, kept. April's allotted is 330.00 €.
  Source: design §8; step1-plan call 16.
- **PILE-01.6** (calc) Nothing vanishes: a closed period's result is always exactly what was kept, plus what was sent to other budgets, plus what was dropped.
  Example: Travel (limit 200.00 €) counts 120.00 € in January: the result is 80.00 €. With a cap of 50.00 € whose excess is dropped, 50.00 € is kept and 30.00 € is dropped: 50.00 + 30.00 = 80.00 €.
  Source: step1-plan Task 4 ("every test also checks result = kept + sent + dropped"); design §8.
- **PILE-01.7** (calc) For an "at least" budget (a target), doing better than the target lowers the next period's target, and a shortfall raises it.
  Example: a savings target of at least 500.00 € keeps its surplus. October counts 600.00 €: the surplus is 100.00 € and November's target is 500.00 − 100.00 = 400.00 €. November counts 350.00 €: it is short by 50.00 €.
  Source: design §17 ("carries 'better' and 'shortfall'"); step1-plan Task 4.
- **PILE-01.8** (calc) When a budget's currency changes between periods, its pile is converted at the rate of the next period's first day. Without that rate the pile is not converted: it counts as kept in the period that ended, the next period starts without it, and the missing currency is named.
  Example: Travel keeps 40.00 € at the end of October and its currency becomes GEL on 1 November. With 1 EUR = 3.00 GEL on 1 Nov, November starts with a pile of 120.00 GEL. With no EUR to GEL rate for that day, November starts at 0.00 GEL and the gauge names the missing EUR to GEL rate.
  Source: step1-plan call 48 (ruled during the build).
- **PILE-01.9** (calc) An amount within a billionth of zero counts as zero before the app decides whether it is a leftover or an overspend, so rounding dust is never kept, sent, dropped or judged over the limit.
  Example: a limit of 0.30 € and spending of 0.10 € plus 0.20 € give a result of exactly 0.00 €: nothing is kept, sent or dropped, and the period is not over the limit.
  Source: step1-plan call 55 (ruled during the build).

## PILE-02 Cap a pile and decide where the excess goes
The user lets a travel budget slowly accumulate, but only up to a ceiling, and decides what happens to what would pass it.
Where: the budget form's carry-over fields (phone and PC)

- **PILE-02.1** (calc) A pile may have a cap, either an amount or a multiple of the limit; there is none by default. The leftover and the overspend each have their own cap and their own destination for what passes it: dropped (the default) or sent to another budget.
  Example: Travel has a limit of 300.00 € and keeps leftovers up to 250.00 €. January counts 100.00 €: result 200.00 €, kept. February counts 150.00 €: allotted 300.00 + 200.00 = 500.00 €, result 350.00 €. The pile may hold 250.00 €, so 250.00 € is kept and the 100.00 € that passes the cap is dropped.
  Source: design §8; decisions 4.4 ("a travel budget may slowly accumulate up to a cap"), 7.2.
- **PILE-02.2** (calc) When a pile passes its cap, the newest money is what is trimmed off.
  Example: Travel's pile holds January's 200.00 € and February adds 150.00 €, 350.00 € in all, against a cap of 250.00 €. The 100.00 € is trimmed from February's part, leaving January's 200.00 € and February's 50.00 €.
  Source: step1-plan call 17 (the pile is kept in layers by period, call 16).
- **PILE-02.3** (calc) A cap of "N times the limit" uses the limit of the period that is ending, prorated if that period was cut short.
  Example: a cap of 0.5 times the limit, limit 300.00 €, nothing counted: the cap is 150.00 € and 150.00 € passes it. For a November period cut short to 17 of 30 days, the limit is 170.00 € and the cap 85.00 €; with nothing counted, 85.00 € is kept and 85.00 € passes the cap.
  Source: step1-plan call 19; design §6.5 (prorating by days).
- **PILE-02.4** (calc) What passes a cap can be sent to another budget's pile, a leftover and an overspend each to its own destination; an overspend sent on takes that much from the receiver.
  Example: Max's money (limit 200.00 €) keeps overspends up to 100.00 €, and what passes goes to Family. January counts 380.00 €: the overspend is 180.00 €, 100.00 € is kept and 80.00 € is sent to Family. Family's limit is 1,000.00 € and its allotted in February is 1,000.00 − 80.00 = 920.00 €.
  Source: decisions 7.2 (Pavel: "Max's overspend past the cap goes into the family budget"); design §8; step1-plan Task 4 (a leftover past a cap sent to another budget). That an overspend sent on lowers the receiver is read from design §8's "an overspend takes from it".

## PILE-03 Let old leftovers expire
The user wants a pile not to grow stale: it expires after some periods, or when the year ends.
Where: the budget form's carry-over fields (phone and PC)

- **PILE-03.1** (calc) Expiry is "never" by default, or after N periods, or at the end of each year; with N periods, the oldest part goes first, and a part expires at the end of the Nth period after the one that added it.
  Example: Travel (limit 200.00 €, leftovers in its own pile, expiry after 2 periods). January counts 120.00 €: 80.00 € kept. February counts 150.00 €: result 130.00 €, so 50.00 € is added to the pile (80.00 from January, 50.00 from February). March counts 200.00 €: allotted 200.00 + 130.00 = 330.00 €, result 130.00 €. January's part is two periods old at the end of March, so its 80.00 € expires: 50.00 € is kept and 80.00 € is dropped, and April's allotted is 250.00 €.
  Source: decisions 7.2 (Pavel picked "Pile expiry"); design §8; step1-plan call 16.
- **PILE-03.2** (calc) Spending beyond a period's own allotted eats the pile's oldest part first, and what is eaten no longer expires.
  Example: the same Travel as in PILE-03.1, but March counts 270.00 €: allotted 330.00 €, result 60.00 €. The 70.00 € counted beyond March's limit is taken from the pile, oldest first: January's 80.00 € shrinks to 10.00 €, and at the end of March that 10.00 € expires. 50.00 € (February's part) is kept and 10.00 € is dropped (60.00 € in all), and April's allotted is 250.00 €.
  Source: step1-plan call 16 and Task 4 ("an overspend eats the oldest layer first").
- **PILE-03.3** (calc) "End of each year" empties the pile at the end of the last period that starts in a calendar year, so the first period of the new year starts with nothing.
  Example: Travel (monthly, limit 300.00 €, leftovers in its own pile, expiry at year end). November counts 200.00 €: 100.00 € kept. December counts 300.00 €: allotted 400.00 €, result 100.00 €, and it is dropped at the end of December. January's allotted is 300.00 €.
  Source: step1-plan call 18; decisions 7.2.
- **PILE-03.4** (calc) For periods that straddle New Year, the pile is cleared at the end of the last period that starts in the old year, not on 31 December.
  Example: weekly periods; the one starting Monday 28 Dec 2026 runs to Sunday 3 Jan 2027. A pile of 50.00 € is still there on 1 Jan and is cleared at the end of 3 Jan; the week starting 4 Jan starts with 0.00 €.
  Source: step1-plan call 18.
- **PILE-03.5** (calc) An overspend kept in the pile expires the way a leftover does, so an expiry also forgives an overspend. This was a call made while building, left for Pavel; no record shows his answer.
  Example: Max's money (limit 100.00 €) keeps overspends with expiry after 1 period. January counts 130.00 €: −30.00 € is kept. February counts 120.00 €: allotted 100.00 − 30.00 = 70.00 €, result −50.00 €, so −20.00 € is added. January's −30.00 € is one period old at the end of February and expires: −20.00 € is kept and −30.00 € is dropped. March's allotted is 100.00 − 20.00 = 80.00 €.
  Source: step1-plan call 54 ("Left for Pavel's call", ruled during the build); TASKS "Phase 1, open calls from building step 1".

## PILE-04 Feed another budget's pile with my leftover or overspend
The user sends Food's leftover to the Travel budget, or one budget's overspend to the family budget, instead of keeping it.
Where: the budget form's carry-over fields; the receiving budget's page (phone and PC)

- **PILE-04.1** (calc) Carry-over sent to another budget lands in that budget's pile on the day after the sending period ends, in the receiver's period that holds that day, whatever the receiver's period is.
  Example: Food is weekly, Monday 7 Dec to Sunday 13 Dec 2026, limit 100.00 €, counts 65.00 €, and sends its leftover to Travel, which is monthly. The 35.00 € lands on 14 Dec, in Travel's December period: Travel's December allotted rises by 35.00 €. A monthly Food sending its November leftover lands on 1 Dec, in Travel's December, not in its November.
  Source: design §8; step1-plan call 39 (ruled during the build).
- **PILE-04.2** (calc) The sent amount is converted into the receiving budget's currency at the rate of the landing day.
  Example: Food (EUR) sends 40.00 € to Travel (GEL), landing on 1 Dec. With 1 EUR = 3.00 GEL on 1 Dec and 2.90 GEL on other days, Travel receives 120.00 GEL.
  Source: step1-plan call 39; Task 4 ("converts a carry at the landing day").
- **PILE-04.3** (calc) Budgets may feed each other in a circle: every amount moves forward in time.
  Example: A and B are monthly with limits of 100.00 €, and each sends its leftover to the other. In October A counts 60.00 € and B counts 70.00 €. A's 40.00 € lands in B's November and B's 30.00 € in A's November: A's November allotted is 130.00 €, B's is 140.00 €.
  Source: design §8; step1-plan Task 4 ("lets budgets feed each other in a circle").
- **PILE-04.4** (calc) Carry-over that cannot land stays with the sender as dropped money: the receiver is archived by the landing day (that day included), no period of the receiver holds the landing day, or there is no exchange rate.
  Example: A's October leftover of 40.00 € is sent to B, which is archived from 1 Nov. It would land on 1 Nov, so A's October shows it as dropped and B's November carried-in is 0.00 €.
  Source: step1-plan calls 20 and 53; design §12 ("carry-over and moves toward it stop from its archive date on").
- **PILE-04.5** (calc) A budget that sends its carry-over to itself gets it in its next period as "carried in", like carry-over from another budget.
  Example: Food sends its October leftover of 40.00 € to Food: November's carried-in is 40.00 € and its allotted is 500.00 + 40.00 = 540.00 €.
  Source: step1-plan call 53 (ruled during the build).
- **PILE-04.6** (screen) Carry-over is worked out, never entered as a move: it does not appear among the moves of either budget's page.
  Example: Food's 35.00 € to Travel shows in Travel's allotted as carried in, and Travel's Moves section has no row for it.
  Source: design §9 ("Carry-over sending is computed, not written as moves").
- **PILE-04.7** (screen) The budget pickers in the carry-over fields and in the Move dialog list budgets in the Budgets page's order in effect today, whatever date a page shows. An archived, hidden or excluded budget is listed only while it is the picked value, an archived one labelled "(archived)", so a side is never blank.
  Example: Food's leftover goes to Old trip, which was archived last month: Food's form still shows "Old trip (archived)" as the destination. For another budget the picker offers only live budgets.
  Source: step1-pages-plan call 31 (ruled during the build).

## PILE-05 Keep savings in an envelope
The user keeps money in a budget that counts nothing, such as a rainy-day pot, fed by moves and by carry-over from other budgets.
Where: a budget's page and the Budgets page (phone and PC)

- **PILE-05.1** (calc) An envelope holds the pile it started with, plus moves in and carry-over in, minus moves out.
  Example: "Rainy day" starts November with 0.00 €. Food's October leftover of 40.00 € lands on 1 Nov, the user moves 120.00 € in from Outside on 3 Nov, and moves 30.00 € out to Travel on 20 Nov: it holds 40.00 + 120.00 − 30.00 = 130.00 €.
  Source: design §8; decisions 8.9 ("a budget that counts nothing, fed by moves and carry-over").
- **PILE-05.2** (data) A pile starts at 0.00: there is no starting-amount setting. Money a budget already has comes in as a move from Outside.
  Example: Max already has 120.00 € saved. The user makes a move of 120.00 € from Outside to Max's envelope; its pile shows 120.00 €.
  Source: decisions 7.2 (starting pile "was not ticked: it stays [0]"); design §8.
- **PILE-05.3** (calc) A budget with an open-ended period (no period, or a journey not ended) holds only what has landed by the date shown: a move by its day on that side, a carry by its landing day. At a date after today the amount is a projection and looks derived.
  Example: an envelope with no period gets a move of 50.00 € made on 3 Dec. Shown on 2 Dec it holds 0.00 €; shown on 3 Dec or later it holds 50.00 €. A move of 20.00 € dated 5 Dec is listed faint, with the day it lands, when 4 Dec is shown.
  Source: design §8; step1-pages-plan call 41 (ruled during the build). See also GAUGE-13.6 for what the Budgets page shows at a past date.
- **PILE-05.4** (calc) An open-ended period never closes, so its carry-over rule neither sends nor drops anything: its whole result stays kept.
  Example: a budget with no period, limit 100.00 € and a "drop" leftover rule, has counted 60.00 €: its result of 40.00 € stays, nothing is dropped or sent.
  Source: step1-plan Task 5 (the pile algorithm, point 6) and Task 4 ("never carries out of an open-ended period").
- **PILE-05.5** (screen) An envelope's page shows what it "Holds" with a breakdown: the pile at the start, moves in and out, carried in, and where its carry-over went ("Carried out to Food"). It has no gauge, no spending numbers, no limit line and no transactions section; its Moves section shows even when empty ("No moves yet."). Its History rows read "Held 50 €" with the non-zero parts of the breakdown, and no limit, amount by the end or verdict.
  Example: Rainy day's page in November reads Holds 130.00 € with the parts 40.00, 120.00 and 30.00 from PILE-05.1; with no moves yet, the Moves section says so.
  Source: step1-pages-plan call 42 (ruled during the build).
- **PILE-05.6** (screen) On the Budgets page an envelope shows "Holds 120 €" instead of a bar.
  Example: Rainy day with 120.00 € in it shows that figure in its row where other budgets show a bar.
  Source: step1-pages-plan call 5.

## PILE-06 Move money from one budget to another
The user shifts money between two envelopes, between two periods of one budget, or tops one up from outside, because a budget ran short or a pot needs money.
Where: a budget's page, the Move dialog and its Moves section (phone and PC)

- **PILE-06.1** (data) A move is not a transaction. It has no account, merchant, category, place or journey, only an amount, a note and its sides; no bank balance or Accounts total changes and it never counts as spending. It raises what the receiving period has allotted and lowers the giving one's.
  Example: Food (limit 500.00 €) and Travel (limit 300.00 €), both monthly. The user moves 50.00 € from Food's December to Travel's December: Food's December allotted is 450.00 €, Travel's 350.00 €, and the Accounts page and the Transactions list show nothing new.
  Source: decisions 8.1 (picked "Envelopes + moves"), 8.7 point 3 (Pavel: "comments/description seem plausible" only); design §9.
- **PILE-06.2** (screen) The Move dialog asks for an amount, a From side and a To side (each a budget with one of its periods, or Outside) and a note; "Swap" turns the direction. A move made from a budget's page starts from that budget's period on screen, and the user picks where it goes.
  Example: on Food's December page the user presses Move money: From is Food, December; the user picks Travel, December as To, types 50.00 € and a note, and saves.
  Source: design §9; step1-pages-plan call 22.
- **PILE-06.3** (screen) A new move's To side starts unpicked, never Outside, and the move cannot be saved until both sides are chosen.
  Example: the dialog opens with From set and To empty; Save is refused until the user picks Travel or Outside.
  Source: step1-pages-plan call 31 and its MoveDialog task (ruled during the build).
- **PILE-06.4** (screen) Opened from an overspent budget's page, the dialog puts that budget on the To side and leaves From empty; each side shows its state, and Swap stays for the rare opposite. This overrides step1-pages-plan call 22 for an overspent budget.
  Example: Food is over by 241.96 €. On its page the user presses Move money: To is Food, From is empty and Food's side says it is over. Opened from the page of a budget that is not overspent, From is that budget.
  Source: decisions 8.11 `move-from-overspent` (Pavel: "Yeah, please do so"); ux-fixes §5; ux-fixes-plan calls 52 and 64.
- **PILE-06.5** (calc) A move can go between two periods of one budget as well as between budgets, or from or to Outside; a period is named by a day inside it.
  Example: Furniture has 200.00 € a month. The user moves 100.00 € from December to November of the same budget: November's allotted rises by 100.00 € and December's falls by 100.00 €. A move of 30.00 € from Food to Outside takes 30.00 € out of Food's pile.
  Source: design §9; decisions 8.7 point 4 (Pavel: "not only transfer between budgets and piles, but also between the different budget periods").
- **PILE-06.6** (data) A move belongs to whichever period holds its day, so it survives a change of that period's definition.
  Example: Travel's periods are 1 Oct to 31 Oct, 1 Nov to 24 Nov and 25 Nov to 24 Dec after a restart on 25 Nov. A move to the day 10 Nov lands in 1 Nov to 24 Nov; a move to the day 28 Nov lands in 25 Nov to 24 Dec.
  Source: design §9; step1-plan Task 4 and call 71.
- **PILE-06.7** (data) The app picks the day a side names: for a period with an end, its middle day (the start plus half its length, rounded down), so the move stays put when an early or late salary moves a payday month's estimated edges; for an open-ended period, the day the move is made (or its first day, when it starts later). An edited move keeps the day it has for a period with an end until another period is picked for that side.
  Example: a move into December (1 to 31 Dec, 31 days) names 16 Dec. A move into an envelope with no period, made on 3 Dec, names 3 Dec and never counts before it.
  Source: design §9; step1-plan call 71.
- **PILE-06.8** (calc) The amount is in the giving side's currency and is converted to the receiving side's at the rate of the day the move was made; from Outside it is already in the receiver's currency.
  Example: 50.00 € from Food (EUR) to Travel (GEL), made on 10 Nov, with 1 EUR = 3.00 GEL on that day: Travel receives 150.00 GEL.
  Source: design §9; step1-plan Task 4 ("converts at the day it was made").
- **PILE-06.9** (calc) A move that cannot land is dropped as a whole, so neither budget changes, and the budget's page lists it. A move cannot land when a side names a budget and no period of it holds the day, when the receiver is archived by the landing day (that day included), or when there is no rate (the missing currency is named).
  Example: Travel is archived from 15 Nov. A move to Travel dated 20 Nov is dropped and Food's side stays unchanged too; one dated 10 Nov lands. A move dated after Food's last period is dropped.
  Source: step1-plan calls 20 and 53; Task 4.
- **PILE-06.10** (calc) A move into an "at least" budget lowers its target for that period, and a move out raises it, as money moved into an "at most" budget raises what it may spend.
  Example: a savings target of at least 500.00 € for December: a move of 100.00 € in makes its target 400.00 €; a move of 100.00 € out makes it 600.00 €.
  Source: step1-plan call 52 (ruled during the build).
- **PILE-06.11** (screen) A budget's page lists its moves as rows in a Moves section below its transactions, each naming the amount, the other side and the period ("50 € to Travel, 1 Dec – 31 Dec" is the design's example). On an open-ended budget a move dated after the date shown is listed faint with the day it lands ("lands 5 Dec").
  Example: Food's December page shows a row for the 50.00 € move to Travel for December.
  Source: design §9; step1-pages-plan call 41.
- **PILE-06.12** (screen) A budget that is archived appears in the pickers labelled "(archived)"; a move toward it may be saved, and the page shows it as not landing.
  Example: the user moves 20.00 € toward Old trip, archived from 1 Nov, with a day after that: the move is saved and its row on the page shows it does not land.
  Source: step1-pages-plan (the MoveDialog task, ruled during the build); step1-plan call 53.

## PILE-07 Fix a move or take it back
The user mistyped a move, or made it by mistake, and wants to change or remove it without losing track of what happened.
Where: a budget's Moves section; the Move dialog (phone and PC)

- **PILE-07.1** (screen) A move can be edited and removed like a transaction; removing it offers Undo, and Undo brings it back.
  Example: the user removes the 50.00 € move to Travel: Food's December allotted returns to 500.00 € and Travel's to 300.00 €, and a toast offers Undo. Pressing Undo restores the move and both allotted amounts.
  Source: decisions 8.8 (Pavel: "Editable and removable – but please create an internal audit log just in case"); design §9; step1-pages-plan (the budget page's tests).
- **PILE-07.2** (data) Editing a move keeps its link to the purchase it was spread for, if any.
  Example: the user changes the note of the 150.00 € move that a spread of an IKEA purchase wrote: the move is still that purchase's.
  Source: step1-pages-plan (the MoveDialog task: "existing → updateMove(id, patch) (its spread_of kept)").
- **PILE-07.3** (sync) Moves are a synced table of their own, and their change history is the repository's history of that table, which shows every move as it was at each sync; there is no separate change log, and nothing of it is shown in the app.
  Example: the user changes a move's amount from 50.00 € to 60.00 € on the phone; after the sync, the history of the moves table in the GitHub repository holds the move with 50.00 € at the earlier sync and with 60.00 € at the later one.
  Source: decisions 8.8 and its note of 14 Nov; design §12; data-design §5.
- **PILE-07.4** (data) A move needs an amount above 0 and two different sides: Save refuses an amount of 0 or below, a side not chosen, Outside on both sides, and the same budget and period on both. A move of more than the giving period has available is allowed: a note under the amount says "More than this period has available: <amount>. You can still save." The amount is what the giving period's gauge shows as available (the From line's own figure: a spending or income cap's available (the limit, plus the pile and moves in, less moves out) less what is counted, an envelope's "holds"), never the allotment; with the edited move's own saved amount added back when it gives from the same budget and period, and only then floored at 0. Outside as the giving side, an at-least budget (its gauge shows "still to reach" or "still to spend") and a period with no number give no note.
  Example: Food's November has 700.00 € a month and 430.00 € spent, so its gauge and the From line say 270.00 € left: the user types 500.00 € and the note names 270.00 € and Save works; 200.00 € gives no note. Editing a saved 50.00 € move out of a period that now shows 30.00 € available: 70.00 € gives no note, 90.00 € names 80.00 €. A 100.00 € limit with 70.00 € spent and a saved 50.00 € move out is over by 20.00 €: the edited move may take 30.00 € without a note.
  Source: step1-pages-plan (the MoveDialog task names only the unpicked To side as refused); decisions 8.8 (editable and removable); stories-build-design §2.5 (2026-12-10). Claude's call 2026-12-10: warn, still allowed. app (2026-12-10): `src/components/budgets/moveForm.ts:69-91`; `src/components/budgets/moveForm.ts:110` (`givingHolds`, over `availableToGive`, `src/components/budgets/verdictText.ts:48`); `src/components/budgets/moveForm.ts:136`; `src/components/budgets/MoveDialog.vue`. Corrected by the final review (I1, 2026-12-10): the first version compared with the allotment.

## PILE-08 Spread a big purchase over several periods
The user spent 500.00 € on furniture against a limit of 200.00 € a month and wants budgeting to show it as 200.00 € now and 150.00 € in each of the next two months, while the bank still shows one purchase.
Where: a budget's page, a transaction row's "Spread over periods…" and its dialog (phone and PC)

- **PILE-08.1** (screen) A transaction row on a budget's page offers "Spread over periods…". The dialog shows the purchase and one amount per period; the first row is this period's own share, and the user can add a period or remove the last one, all editable.
  Example: on Furniture's November page the user opens Spread on the 500.00 € row and sees three periods with 200.00, 150.00 and 150.00.
  Source: design §9; step1-pages-plan (the SpreadDialog task); decisions 8.7 point 4.
- **PILE-08.2** (calc) The amounts are prefilled: the first period gets what it has left (never more than the purchase, never below zero), and the rest is spread evenly over as many next periods as the limit needs.
  Example: purchase 500.00 €, limit 200.00 €, November has 200.00 € left: the rest is 300.00 €, over 2 next periods: 200.00, 150.00, 150.00. A purchase of 150.00 € with 200.00 € left: one amount of 150.00 €. A purchase of 100.00 € with 0.00 € left and a limit of 45.00 €: 0.00, then 33.33, 33.33 and 33.34.
  Source: design §9; step1-plan Task 4 (`spreadPlan` outcomes) and call 21.
- **PILE-08.3** (calc) Each later share is rounded down to the currency's smallest unit and the remainder goes to the last one; a period already overspent offers no room for the purchase itself.
  Example: purchase 500.00 €, limit 200.00 €, November already over by 30.00 € before this purchase: room 0.00, then 166.66, 166.66 and 166.68, which add up to 500.00 €.
  Source: step1-plan call 21 and Task 4.
- **PILE-08.4** (screen) The last share is the total minus the others and follows them as a derived value, faint until typed over; the message that the shares do not add up shows only once every share is typed. It is live from then on, and a mistyped share's message waits for a refused Save.
  Example: the user changes the second share to 100.00 €: the last share now shows 200.00 € in faint text. Typing all three shares as 200.00, 150.00 and 100.00 shows a message that they do not add up to 500.00 €.
  Source: decisions 8.11 `spread-no-remainder` (Pavel: "Exactly, please."); ux-fixes §5; ux-fixes-plan calls 53 and 86.
- **PILE-08.5** (data) Saving writes moves that borrow from the later periods into this one, each noted "Spread: " and the purchase's title; a share of zero writes no move. This period then holds the whole purchase and the later ones have less available.
  Example: shares 200.00, 150.00 and 150.00 on the 500.00 € IKEA purchase write two moves of 150.00 €, December into November and January into November, each noted "Spread: IKEA". November's allotted is 200.00 + 300.00 = 500.00 €, so it is not over; December's available is 200.00 − 150.00 = 50.00 €.
  Source: design §9; decisions 8.8 (Pavel picked "(a) Moves borrow from later periods"); step1-plan Task 4 (`spreadMoves`); ux-fixes-plan call 55.
- **PILE-08.6** (data) The purchase stays one transaction at one moment, as the bank sees it: the spread exists only in budgeting and changes nothing in the Transactions list or the account balances.
  Example: after the spread of the 500.00 € purchase the Transactions list still shows one row of 500.00 € on its day, and the account balance is unchanged.
  Source: decisions 8.8 (Pavel: "The purchase happened at one moment in time in bulk sum. That what the bank sees. No, please make it visible only in budgeting."); design §9.
- **PILE-08.7** (screen) A purchase with no exchange rate yet cannot be spread, and the dialog says which pair is missing; a budget with no limit cannot fill the periods, and the dialog says it needs one.
  Example: a 12,000.00 KZT purchase in a EUR budget with no KZT to EUR rate: the dialog says the purchase cannot be spread until the rate arrives.
  Source: step1-pages-plan call 25 and its SpreadDialog task.
- **PILE-08.8** (screen) Under Hide amounts, the Spread dialog's sum messages and its footer refusal read "•••" and the share inputs keep showing their numbers, typed and derived alike.
  Example: with amounts hidden, the message that the shares do not add up shows "•••" in place of 500.00 €, while the three share fields still show 200.00, 150.00 and 100.00.
  Source: ux-fixes-plan calls 96 and 97 (ruled during the build).
- **PILE-08.9** (data) A deleted purchase takes its spread with it, Undo brings the spread back, and a changed amount offers to redo the spread. Deleting a purchase (from its dialog or the list, the import's Undo, an Import whose reverted line deletes the pending purchase, or turning an income into a correction) soft-deletes the live moves written for it in the same database transaction, with the purchase's own stamp, so the Budget page shows neither. Undo of that delete (the dialog's or the list's, or the Undo of that Import) brings back exactly the moves that went with it; a move deleted by hand earlier stays deleted, and a move made by hand is never touched. The import reviving a deleted purchase is not an Undo: its moves stay deleted. When the amount of a spread purchase is changed in the transaction dialog, the moves are left as they are and a note above the dialog's buttons says the spread no longer fits and points to "Redo the spread" (Save stays enabled; the note is given per budget, by what the budget counts of the purchase before and after the edit, as PILE-08.11 says: a change of note alone gives none, a change of category, split, kind or day gives one only where it changes that budget's count or period; while the budgets are not read, only an amount change gives it). On the Budget page the row of a counted purchase with a live spread offers "Redo the spread…" in place of "Spread over periods…": the dialog opens prefilled for the current amount, Save replaces the old moves with the new ones in one database transaction, Cancel changes nothing. After a sync, a move redone offline for a purchase deleted on another device is removed at the next sync. Undo on the deleting device brings back the spread that device held when it deleted, and a redo made offline on another device replaces it at the next sync. Limit: when the deleting device synced between the delete and its Undo while another device redid the spread offline, the Undo may end with both spreads, with the old spread alone (the redo lost), or with neither, depending on the order of the syncs. Limit: two devices that each redo the spread offline, or each spread the purchase for the first time, keep both spreads after they sync, since each writes new moves and a redo replaces only the moves its own device held; a later "Redo the spread…" on either device replaces both.
  Example: the 500.00 € IKEA purchase is spread as 200.00, 150.00 and 150.00 €, two moves of 150.00 €. Deleting the purchase removes both moves; Undo brings both back. The same holds when it was a pending line and a later export's reverted line deleted it: undoing that Import brings the purchase back with both moves. Changing the purchase to 450.00 € shows the note; "Redo the spread…" opens with the shares for 450.00 €, and Save replaces the two moves. Had the phone and the laptop each redone it offline as three shares of 150.00 €, both would hold four moves of 150.00 € after a sync, until one redoes it again.
  Source: data-design (the `spread_of` column on `budget_moves`); design §9; stories-build-design §8.4 (Pavel's yes of 2026-12-10, answers n-spread-edit); Pavel, 2026-12-10 (decisions record: "Ah, yes."); stories-build-part2-plan task A6. app (2026-12-11): `src/db/repositories/TransactionsRepository.ts` (`softDeleteRow`, `restore`), `src/sync/repairMoves.ts`. Stories-build part 2, final review (2026-12-12): I2, the Undo of an Import's delete brings the spread back; M1, two offline redos keep both spreads (the manager's rulings). app (2026-12-12): `src/db/repositories/TransactionsRepository.ts:352` (`softDeleteRow`), `:370` (`restoreSpreadIn`), `:1088` (`restore`); `src/import/undo.ts:245`; `src/db/repositories/budgets/moves.ts:110` (`replaceSpread`); `src/sync/repairMoves.ts:13`.
- **PILE-08.11** (data) A spread purchase edited in the transaction dialog gets the PILE-08.9 note, per budget it is spread in, when the budget that counted it before the edit counts something else after it. The budget is compared on what it counts of the purchase: the signed amount, summed over the parts it counts (a re-split of the same total, or an expense turned into income in the same category, differs), and the period holding the counting day by the budget's own date option (a day moved inside the same period gives none). A budget that did not count the purchase before the edit gives no note, whatever the edit: a left-out purchase edited in its note stays quiet. A change of the note alone is never looked at. The note's wording follows the reason. Where the budget still counts the purchase but differently or in another period, it points to "Redo the spread…" on the purchase's row on the budget's page, which replaces the old moves for the new amount or day. Where the budget no longer counts it, the purchase has no row on the budget's page, so the note says the spread's moves there still borrow the amount (written out) and can be removed on the budget's page, in its list of moves; nothing is removed by itself. The moves are left as they are whether the user redoes the spread, removes them or ignores the note. While the budgets are not read the note covers an amount change only. After a day change, "Redo the spread…" offers shares counting only the old moves that touch the shown period: one into it adds room, one out of it took room away.
  Example: the 500.00 € IKEA purchase, spread over November to January, is moved to 3 December: the note names Furniture and "Redo the spread"; the two 150.00 € moves still borrow into November until it is redone; moved to 25 November: no note. Its category changed so that Furniture stops counting it: the note says Furniture's two moves still borrow 300.00 € and can be removed on Furniture's page. A 700.00 € purchase split 500/200 and spread in Furniture, re-split 400/300: the note, since Furniture now counts 400. A purchase spread 200 + 150 + 150 from 10 October and moved to 3 November: "Redo the spread…" offers 200.00, 150.00 and 150.00.
  Source: MTKR-244, Pavel's answer A of 2026-12-15 ("Yes, "A", please. Let's keep the behaviour identical."), the coordinator's review rulings of 2026-12-15 (note per reason, amounts compared per budget); app (2026-12-15): `src/views/useTransactionDialog.ts` (`staleSpreadBudgets`, `spreadNote`), `src/stores/budgets.ts` (`staleSpreads`), `src/budgets/engine.ts` (`countedFor`), `src/components/budgets/SpreadDialog.vue` (`alreadyBorrowed`).
- **PILE-08.10** (screen) A counted row offers "Spread over periods…" only when its budget has a period after the one holding the row's counting date. A budget whose period is one-off (a journey) or the budget's last period has no later period to borrow from, so the row shows no Spread.
  Example: a journey budget with one period of 3 to 10 Aug: its rows offer Leave out but no Spread. A monthly budget's November row still offers Spread.
  Source: design §9 (a spread borrows "from those periods"); step1-plan call 21; stories-build-design §2.5 (2026-12-10). Claude's call 2026-12-10: no Spread when the budget has no later period. app (2026-12-10): `src/components/budgets/spreadForm.ts:84`; `src/components/budgets/CountedRowItem.vue:64`.

## PILE-09 Trust a pile after the past changes
The user corrects an old transaction, syncs two devices or looks at next month, and expects the piles to agree with the rows.
Where: a budget's page and the Budgets page; sync (phone and PC)

- **PILE-09.1** (calc) Piles are worked out from the periods' totals each time, never stored, so correcting a transaction from last month corrects this month's pile.
  Example: Max's money (limit 100.00 €, leftovers kept). October counts 60.00 €, so November's pile is 40.00 € and its allotted 140.00 €. The user edits an October expense so October counts 90.00 €: November's pile is 10.00 € and its allotted 110.00 €.
  Source: design §8 ("Piles are computed from the history, never stored"); design §13.
- **PILE-09.2** (calc) A future period's pile is a projection from the by-the-end amounts of the periods before it, and looks derived.
  Example: today is 14 Nov, limit 100.00 €, leftovers kept. October counted 100.00 €: result 0.00 €. November is expected to end at 60.00 €: result 40.00 €. December's pile is shown as 40.00 € in faint text, with its source on hover.
  Source: decisions 8.4 (a future gauge's estimates, "the pile ... look derived"); step1-plan Task 4 ("projects future periods"); step1-pages-plan (a budget's page: "next one's pile faint").
- **PILE-09.3** (calc) When a period's total lacks a rate, the pile is still carried from the part that could be converted, and that period and every later one fed by its pile name the missing currencies, so the gauge shows the pile as approximate and not silently smaller. The same holds for a receiving budget that is fed by it.
  Example: Travel's October has 60.00 € counted and a 5,000 KZT row with no KZT to EUR rate: November's allotted shows the pile as approximate and names KZT; the budget Travel feeds shows the same for its carried-in.
  Source: step1-plan calls 38 and 69; step1-pages-plan call 48.
- **PILE-09.4** (sync) After a sync merges moves, periods or transactions from another device, each device works its piles out again from the merged rows, so both show the same pile.
  Example: on the phone the user removes the 50.00 € move to Travel. After the sync, the laptop's Travel pile is 50.00 € lower too, with no pile value of its own to conflict.
  Source: design §8, §13 (the results kept in memory until something changes, a sync merge included); data-design §1, §5.
- **PILE-09.5** (calc) A period started by hand cuts the period short; the pieces are prorated like any period the calendar cuts short, and the pile carries from one piece to the next.
  Example: Travel (monthly, limit 300.00 €, leftovers kept) restarted on 18 Nov. Nov 1 to 17 has 17/30 of the limit, 170.00 €, and Nov 18 to 30 has 13/30, 130.00 €. The first piece counts 100.00 €: 70.00 € is kept, and the second piece's allotted is 130.00 + 70.00 = 200.00 €.
  Source: design §6.4, §6.5; ux-fixes-plan "Left for Pavel's call" (accepted by Pavel, 18 Nov: "pieces next to it become cut short and prorated, which changes past verdicts, piles and carry-over").
- **PILE-09.6** (calc) Changing a budget's carry-over rule is kept per period like other settings, so what it does to past periods depends on the scope chosen: "from this period on" leaves closed periods as they were, and "all history" (typed "rewrite history") works them out again with the new rule.
  Example: Max's money (limit 100.00 €) dropped leftovers until now. October counted 60.00 € and its 40.00 € was dropped. Changing the rule to "own pile" from this period on leaves November's pile at 0.00 €; changing it for all history gives November a pile of 40.00 € and an allotted of 140.00 €.
  Source: design §7 (carry-over is among what is kept per period; the scope choices), §8 (piles are computed from the history); decisions 8.2. The effect on the pile is read from those two sections, not stated as such.
- **PILE-09.7** (calc) Spending that falls before a budget's start is outside every period and feeds no pile; the first period's pile starts at 0.00 €. A budget that switches to another named period keeps one ledger over its periods, so its pile continues.
  Example: Food starts on 15 Nov with a limit of 500.00 € and leftovers kept; October's 300.00 € of spending leaves no leftover and the pile begins at 0.00 € on the start. Moved from a monthly to a weekly period with a pile in hand, Food keeps the pile.
  Source: design §7 (periods before the start "show spending only, without a verdict"; the budget's page replaced that with "Starts <day>", GAUGE-13.7), §8 ("A pile starts at 0"); step1-plan call 48 (only a currency change is ruled). App today (2026-12-10): spending before a budget's start is outside every period, so no pile; the first period starts at 0; a switch of period keeps one ledger over the budget's periods, so the pile continues, `src/budgets/engine.ts:990`. Claude's call 2026-12-10: keep as the app does it. app (2026-12-10): `src/budgets/engine.ts:990`.

## PILE-10 What archiving does to carry-over and moves
The user archives a budget that others feed, or that feeds others.
Where: a budget's page, Archive (phone and PC)

- **PILE-10.1** (data) A budget is never deleted, so no carry-over destination, move side or keep-out ever points at a missing budget; one that names an archived budget keeps working as written until the archive day, after which nothing lands in it.
  Example: Food sends its leftover to Old trip. Old trip is archived from 1 Nov: Food's October leftover would land on 1 Nov and is dropped (PILE-04.4); its September leftover landed on 1 Oct and stays in Old trip's pile.
  Source: design §12 ("Budgets are never deleted ... carry-over and moves toward it stop from its archive date on"); decisions 8.6; step1-plan call 53. See also GAUGE-13.6 for an open-ended budget viewed at a past date.
- **PILE-10.2** (calc) The money an archived budget holds in its own pile is computed as before, and moves out of an archived budget, also for days after its archive day, are allowed and land.
  Example: Old trip holds 80.00 € when it is archived: its pile still holds 80.00 €, and the user can still move that money out to another budget.
  Source: design §12 and §10.5; step1-plan call 53. App today (2026-12-10): moves out of an archived budget are allowed and land; its own pile is computed as before, `src/budgets/piles.ts:173`. Claude's call 2026-12-10: keep as the app does it. app (2026-12-10): `src/budgets/piles.ts:173`.

## Decided, not built yet

- A limit that follows history, recomputed each period by the suggestion maths, and the pace curve and charts of a budget's history, with piles included: later, with analytics, no longer a budgets phase. Source: design §14 ("Later, with analytics"); decisions 8.7 point 6.

## Declined or undecided

- Budgets as virtual accounts with a balance, where moving money would be a transfer: offered and not picked; Pavel picked "Envelopes + moves". Source: decisions 8.1.
- A budget with only the automatic carry-over and no moves: offered and not picked. Source: decisions 8.1.
- A starting-amount setting for a pile: offered and not ticked; a pile starts at 0.00 and money already saved comes in as a move from Outside. Source: decisions 7.2.
- Spreading by splitting the purchase itself over the periods (November counts 200 €, December 150 €): Pavel picked moves that borrow from later periods, and the purchase is not split anywhere outside budgeting. Source: decisions 8.8 (answer 3).
- A move shown outside budgeting, as a transaction or in the account balances: Pavel said no, "make it visible only in budgeting". Source: decisions 8.8 (answer 3); 8.7 point 3.
- Whether an overspend kept in a pile should expire like a leftover: built as ruled by the build (PILE-03.5), left for Pavel's call, with no recorded answer. Source: step1-plan call 54; TASKS "Phase 1, open calls from building step 1".
- Whether an open-ended spending budget at a past date should count later moves in what is available (GAUGE-13.6): built as found, left for Pavel's call, with no recorded answer. Source: step1-pages-plan call 46.

## Gaps and conflicts


## Boundary notes

