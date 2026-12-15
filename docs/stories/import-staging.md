# Import: review, import, undo: stories

> **Synthetic data.** Every amount, name, card tail and other value in this file is synthetic (invented or generalised), never copied from a real statement. Use only synthetic data in this file (MTKR-281).

Prefix: STAGE
Mined: 2026-12-09 at commit a5e2a9e from the docs; compared with the tests and the code on 2026-12-10 (docs/stories/coverage/import-staging.md). Rules sourced to the app say so in Source.
Sources: docs/plans/2026-11-28-import-decisions.md (all rounds, the context page, Pavel's chat answers and "2026-12-09: answers on the build's calls (retro page)"); docs/plans/2026-11-28-import-design.md §5, §6.1–§6.3, §9.1–§9.8, §10, §11.1, §11.2, §12, §12.1, §13, §14, §17; docs/import-map.md; docs/plans/2026-11-28-import-page-plan.md (Tasks P1–P9, P12, P13, "Calls made while planning", "Calls made while building"); docs/plans/2026-11-28-import-engine-plan.md ("Calls made while planning", "Calls made while building"); docs/plans/2026-11-29-balance-corrections-design.md §8 and "Calls made" (For the import); the build records in the main checkout's .superpowers/sdd/2026-11-28-import/: calls-wave6-night.md, calls-wave7.md, rulings-wave8.md, handover-3.md, page-constraints.md, final-review-1.md to final-review-4.md, progress.md (grepped); TASKS.md "Balance corrections" (Done) and "Import" (To Do); REQUIREMENTS.md "Import"; CLAUDE.md "Per-device state", "Workflow" (`importedAt`), Requirements "Balance corrections". Naming of calls in this file: "page call N" and "engine call N" are the numbered items of each plan's "Calls made while building"; "page planning call N" and "engine planning call N" those of its "Calls made while planning".

## STAGE-01 See what each line of the statement will do
After the files are read and their accounts known, the user reads the review: every statement line, grouped by what Import would do with it.
Where: the Import page, the review (phone and PC)

- **STAGE-01.1** (screen) The review groups the lines in this order: Waits for you, New, Transfer pairs, Completes a pending one, Adds to your row, Seen before, Dropped. The first four are open; Adds to your row, Seen before and Dropped are folded behind "Unfold".
  Example: a month gives 143 review rows: 6 wait, 90 new, 4 transfer pairs, 1 completion, 38 adds, 3 seen before, 1 dropped (6 + 90 + 4 + 1 + 38 + 3 + 1 = 143). The page shows Waits for you first and open; the 38 adds, the 3 seen and the 1 dropped row are folded.
  Source: design §9.1, §12 ("Waits for you" first and open; "Seen before" and "Dropped" folded); page plan Task P4 (Adds to your row folded too).
- **STAGE-01.2** (data) Before the user chooses anything, New, Adds to your row, Transfer pair and Completes a pending one rows are ticked, Waits for you rows are unticked, and Seen before and Dropped rows are not offered.
  Example: in the month of STAGE-01.1, 133 rows start ticked (90 + 4 + 1 + 38), the 6 waiting rows start unticked, and the 3 seen and 1 dropped row offer nothing to tick.
  Source: design §9.1 (the Default column).
- **STAGE-01.3** (screen) The words on screen are Pavel's: "Adds to your row", "Two separate transactions", "Ignore", "Ignore selected", "Ignored earlier" and "Default: …". The words "Join", "Skip", "Import as new" and "If ticked:" never appear on the page.
  Example: a line matched to the user's row of 18:30 sits under "Adds to your row"; no row, panel, bar or Button anywhere on the page says "Join", "Skip", "Import as new" or "If ticked:".
  Source: decisions R1.35 (Pavel: "Please update "join" terminology on the UI"), R1.36 ("maybe rename it into "Ignore", not "Skip"?"), "Pavel's chat messages, 2026-11-29" C6 ("can you please rename 'If ticked:' into 'Default:'?"); design §9.1; page-constraints.md ("The screen's words are Pavel's").
- **STAGE-01.4** (screen) Each line is drawn as the Transactions page's row, with the bank's text, the account and the reason for its state in its note, which starts with the line's day. A value the import guessed is drawn faint, with its source on hover; what the bank states and what the user picked are drawn in normal text. A row that nothing names is called by the bank's text, drawn as fact.
  Example: a "REWE.de" line guessed as merchant Rewe and category Groceries shows both faint; hovering Groceries names "Groceries: 7 of the last 10 REWE.de lines". Its note starts with "12 Nov" and holds "REWE.de" and "Revolut EUR". A line with no merchant, category or note is titled "SUMUP *KIOSK" in normal text.
  Source: design §10 ("Guesses look derived"), §12 (each line looks like a Transactions row); page calls 62, 63, 64; CLAUDE.md "UI rules" (derived values look derived).
- **STAGE-01.5** (screen) A row has no clickable parts besides itself and its box. Clicking the row opens the line in the transaction dialog (STAGE-04); a Seen before or Dropped row opens nothing. "Decide" is the only Button a waiting row carries, and "Split up" the only one a combined row carries.
  Example: clicking the "Groceries" chip of a New row opens the dialog for the whole line, not a category picker; clicking a dropped reverted line does nothing.
  Source: decisions R1.38 (Pavel: "let's keep the clickability of subelements in a row to a minimum for now"); design §12; page-constraints.md; page plan Task P4.
- **STAGE-01.6** (screen) Only a row that has "Decide" shows "Default: …", one short line saying what importing it without deciding would do. New and Adds rows say what they do in their own explanation instead.
  Example: a waiting line shows "Default: adds the bank's data to your row at 18:30" beside Decide; a New line shows its reason and no "Default:".
  Source: design §9.2 (Pavel, 2026-11-29: "can you please rename 'If ticked:' into 'Default:'?"); page call 74.
- **STAGE-01.7** (screen) A group of lines that add to the user's rows says in words what those adds change: on how many rows the total changes, on how many only the parts change, and on how many the time changes. It says "and nothing of yours changes" only when nothing does.
  Example: three adds: one raises a 24.00 € row to 25.00 € with the bank's 1.00 € fee, one splits a 0.50 € fee into its own part and keeps the total, one only fills in the missing merchant. The group's note says each is a row the user typed, that on 1 of them the total changes to match the bank and that on 1 only the parts change; it does not say "nothing of yours changes".
  Source: design §9.3 ("What an add changes is said in words", engine call 343, 2026-12-09); engine calls 454, 460; page call 115 (settled 2026-12-13, see STAGE-01.13). See also MATCH-05.1 (what an add fills in) and TZ-12.7 (the time an add sharpens).
- **STAGE-01.8** (calc) An add counts as changing the row's time when it moves the row to another day, or to another hour and minute, or gives a row with a date only a real time. A typed minute that only gains the bank's seconds, and fields the row lacked, count as nothing of the user's.
  Example: a row typed at 18:30 that gains the bank's 18:30:41 does not change. A row stamped "now" at 18:34 that takes the bank's 18:31:05 changes its time. A date-only row of 12 Nov that takes 12 Nov 09:14 changes its time. A row without a merchant that gets "Rewe" changes nothing of the user's.
  Source: design §9.3; engine call 454.
- **STAGE-01.9** (screen) A line whose amount on the user's row differs from the bank's by more than the fee explains is highlighted: an amber left edge, and its two amounts side by side in its note.
  Example: the user's row says −23.07 €, the bank's line −23.00 € with no fee: the line waits with an amber edge, its note showing −23.07 € and −23.00 €.
  Source: decisions R2.17 (Pavel: "If I changed the amount to something that has 0.07 difference, highlight it, and wait for the user's decision."); design §9.2, §9.3; page planning call 8; page plan Task P4.
- **STAGE-01.10** (screen) A Seen before row names why it is there: "Ignored earlier" for a line the user ignored, "its transaction was deleted" for one whose transaction was deleted since. A Seen before row with nothing left to do has no box, and a Dropped row never has one. The Dropped group explains "Reverted by the bank, or of zero amount: shown for reference, never imported."
  Example: an October line seen again in the November export sits folded under Seen before with no box; a line ignored last week shows "Ignored earlier" and has a box.
  Source: design §9.1, §9.5; page plan Task P4; page calls 76, 82.
- **STAGE-01.11** (screen) A group shows its first 50 rows and then "Show all <n>". The group filter lists only the groups that have lines, each with its count, and a group picked there shows unfolded.
  Example: New holds 90 rows: 50 show, then "Show all 90". With no dropped line, the filter offers no Dropped.
  Source: page plan Task P4; page call 75.
- **STAGE-01.12** (screen) While Hide amounts is on, every amount of the review is hidden, including the amounts inside the app's own sentences (the reason, the default, a bare fee). A bank's own text is shown as the bank wrote it.
  Example: with Hide amounts on, the reason "the fee explains 0.15" shows its 0.15 hidden, while a bank text "Refund 12.00 EUR" stays as written.
  Source: page calls 65, 103; calls-wave7.md "The review list" 11; page-constraints.md (Review Focus 5).
- **STAGE-01.13** (screen) A line under "Adds to your row" shows the user's row as it will be after Import, so its amount is the one that ends up on the row; the line's reason names the row's amount as it is now ("Your row …"). Where the import raises the row to the bank's total, the amount shown is that total, fee included.
  Example: the user typed 14.56 € at the till; the bank took 14.71 € with a 0.15 € fee (14.56 + 0.15 = 14.71). The line shows −14.71 beside "Your row −14.56", and after Import the row holds −14.71 split into 14.56 and a 0.15 fee part.
  Source: page call 115 (it asked whether the line should show what ends up on the row; settled on 2026-12-13, MTKR-38: it already does, see the page plan's "Triage of the unanswered calls"); engine call 454; engine planning call 5 (confirmed by Pavel, 2026-11-29). app (2026-12-13): `src/components/import/ReviewLineRow.vue:88–99` (`drawn` is the line's preview); `src/import/review.ts:2145,2172` (an add's preview is the row with the patch, also for a combined group), `:2421,2447` (a pair), `:2798` (`joinedPreviews`: two lines onto one transfer, both patches).

## STAGE-02 Pick the lines that go in
The user ticks the lines Import should take, one by one or in ranges, on a PC or a phone.
Where: the Import page, the review and its action bar (phone and PC)

- **STAGE-02.1** (screen) A click on a box ticks or unticks that line. Shift + click ticks or unticks the range between the two boxes, over the rows shown only: rows in folded groups, hidden by the filter or beyond "Show all" are left as they were.
  Example: New shows 50 of its 90 rows. The user ticks the first waiting row, then Shift-clicks the Completes a pending one row: the waiting rows, New rows 1–50 and the transfer pairs between them change; New rows 51–90 and the folded adds do not.
  Source: decisions Round 3 (Pavel: "I want to select items using checkboxes (and use shift to select a range), and be able to submit them."); design §12; page plan Task P4; page-constraints.md (Review Focus 2).
- **STAGE-02.2** (screen) A group's box ticks every offered line of the group, incomplete ones included, and never a locked one. A locked box is disabled with the title "Pick one of the choices first", and no range ticks it either.
  Example: Waits for you holds a line missing only a category, a line naming no known pocket (locked) and a line with two candidate rows and no default (locked): the group box ticks only the first.
  Source: page planning call 5; engine planning call 4 (a line missing an account is locked); page plan Task P4; page-constraints.md (Review Focus 3).
- **STAGE-02.3** (screen) On a phone, a long-press on a row ticks it and starts a range; a long-press on another row ticks the rows shown between; a second long-press on the same row cancels the range.
  Example: at 390 px the user long-presses New row 2, then New row 7: rows 2 to 7 are ticked.
  Source: design §12 (the builder picks the phone's range gesture); page call 77.
- **STAGE-02.4** (screen) The action bar counts the selected lines and breaks them down by what Import would do with them, and says how many lines "Import all as is" would take and how many waiting lines would stay.
  Example: with 92 ticked the bar reads "92 selected" with "3 new, 1 pending completion, 88 adding to your rows" (3 + 1 + 88 = 92), and says that "Import all as is" takes the 133 lines that are complete and don't wait, while the 6 that wait stay unless ticked.
  Source: page plan Task P4 (the action bar).
- **STAGE-02.5** (data) Unticking a line is not ignoring it: an unticked line stays staged on the device, nothing is recorded for it, and a later statement offers it again.
  Example: the user unticks a 2.00 € pocket move and imports the rest: the move is not imported, stays in its group unticked, and next month's overlapping export offers it again.
  Source: design §9.5 ("Unticking a line is not ignoring it"), §17 "Storage and review" (confirmed in round 1).
- **STAGE-02.6** (screen) On a phone, the bottom bar shows the count, a ⋯ menu and "Import <n>". The menu holds Import all as is, Ignore selected and Discard, and Combine into one and Pick one of my rows… when they apply.
  Example: at 390 px, with 12 lines of one account ticked, the bar reads "12 selected" and "Import 12", and its ⋯ menu lists Import all as is, Ignore selected, Discard, Combine into one and Pick one of my rows….
  Source: page plan Task P4 (board 6); page call 80.

## STAGE-03 Decide a line that waits
A line under "Waits for you" needs the user: they open it in place, see why it waits, and pick what it should do. Why a line waits, and what each choice makes of it, is MATCH's.
Where: the Import page, the waiting line's panel and "Pick one of my rows…" (phone and PC)

- **STAGE-03.1** (screen) "Decide" opens the line in place under its row: why it waits, the statement's line, the candidate rows (each with its gap from the bank's line and where its time came from), then one Button per remaining choice, in the review's order. The pre-selected choice is the primary Button and comes first; every other choice, Ignore included, is an outlined Button.
  Example: a line exactly one hour off a typed row (a till on winter time) opens with its candidate's choice, proposed as the same payment with the till's clock an hour off, pre-selected as the primary Button and first; "Two separate transactions", "Pick one of my rows…" and "Ignore" follow, outlined.
  Source: decisions "Pavel's answers in chat, 2026-11-29" C1 (Pavel: "looks good", option b); design §9.2; page plan Task P5; page calls 84, 86, 98, 99.
- **STAGE-03.2** (data) A choice is stored as the user's decision on that line: the panel closes, the line moves to the group its choice puts it in, ticked, and Import then does what was chosen.
  Example: on a waiting Lidl line the user chooses "Two separate transactions": the panel closes, the line moves to New, ticked, and Import creates a new transaction beside the user's row, which stays as it was.
  Source: page plan Task P5; engine call 301 ("Decide ticks the line it decides"); page call 94.
- **STAGE-03.3** (screen) A waiting line that cannot propose anything has its box locked and no default. It says "No default: it stays here until you choose." and is never imported until one of its choices is picked.
  Example: a savings line naming no known pocket waits locked; the group box and Import all as is pass it by until the user picks "Rainy day".
  Source: design §9.2 ("has its box locked until one of the offered choices is picked"); page call 91.
- **STAGE-03.4** (screen) For a line that names no account, the pockets sit under "Which pocket?" and the other accounts under "Or another account:". Once one is given, the panel says "In <account>, as you chose." with one Button, "Choose another account", which takes the answer back and asks again.
  Example: the user picks Holiday for a Deposit line that names no pocket; reopened, the panel says "In Holiday, as you chose."; "Choose another account" clears it and the panel asks again.
  Source: page calls 92, 93 (may be controversial).
- **STAGE-03.5** (data) A row choice that would not stand is refused when it is made: "Add to this row", a pick or a transfer link on a row another line holds (by its match, its kept edit or its decision), or a row on the wrong side of the line. Nothing is staged, the line's tick stays as it was, and the panel stays open and names the line that holds the row. The refusal reads "Your row is taken by the line "<text>" of <day>: decide that line otherwise first." for a row another line holds, "The row you chose is no longer there." for a deleted row and "This line cannot add to the row you chose." for a row on the wrong side.
  Example: the user picks the 18:30 Rewe row for a second REWE.de line while the first line's match holds it: the panel says the row is taken by the line "REWE.de" of 12 Nov and to decide that line otherwise first; the second line stays waiting and unticked.
  Source: engine calls 413 (the manager's ruling, for Pavel, may be controversial; calls-wave6-night.md 18), 418; page call 95 (may be controversial; it overrides calls-wave7.md "Deciding a waiting line" 4, where the tick was written back). See also MATCH-13.1 (the picker) and MATCH-13.5 (what a pick does to other waiting lines).
- **STAGE-03.7** (screen) Choosing a row in the picker shows what the bank's line will change on it before "Use this row" confirms: its amount on the account, the far side of a transfer when that moves, and its time when that moves (seconds alone do not count). Only a row the review would give the line can be confirmed; any other row says why not.
  Example: the user's row −18.30 € at 15:30, three hours and 1.7 % from the bank's −18.62 € at 18:31 (0.32 / 18.62 ≈ 1.7 %): the picker shows "−18.30 € → −18.62 €, 15:30 → 18:31" and "Use this row". A row another Lidl line takes is named as taken by that line and cannot be confirmed.
  Source: design §9.3 ("the change shown before Import"); page plan Task P5; page calls 96 (may be controversial), 97.
- **STAGE-03.9** (data) "Ignore" in the panel is remembered: the panel says "Ignore is remembered: a later statement with this line will not offer it again."; the line moves to Seen before, ticked, and Import records it as ignored. Unticked before Import, it stays staged and nothing is recorded.
  Example: the user decides Ignore on a 0.01 € test transfer: it shows under Seen before, ticked; after Import, next month's export lists it as "Ignored earlier".
  Source: decisions 6.1 (Pavel: "But maybe let's remember it as skipped, yeah."); page plan Task P5; engine call 248; design §9.5.
- **STAGE-03.10** (screen) A waiting pair, or a line naming the other account, that one of the user's transfers fits offers "A new transfer, not my row" just before "Two separate transactions"; what each makes is MATCH's.
  Example: −200.00 € out of Revolut EUR and +200.00 € into Joint EUR fit the user's typed transfer but wait: the panel offers "A new transfer, not my row" (a transfer of its own beside the user's) and "Two separate transactions" (an expense and an income, the user's transfer untouched).
  Source: decisions retro (engine call 343; Pavel: "343: both, (c)"); design §9.2; engine call 449 (overrides engine calls 343 and 344 and calls-wave6-night.md 9).

## STAGE-04 Edit a line before it goes in
The user opens a line to fix its merchant, category or amount, and either keeps the edit for the Import or imports that line at once.
Where: the Import page, the transaction dialog titled "Edit imported line" (phone and PC)

- **STAGE-04.1** (screen) Clicking a line opens the transaction dialog itself, titled "Edit imported line", with the account and the moment under the title and no Delete. In place of Save it has two primary Buttons, "Keep for import" and "Save now"; the bank's line shows read-only at the bottom, and the footer says "“Keep for import” waits for Import on the page; “Save now” imports this line at once".
  Example: clicking the "nahkauf" line opens "Edit imported line" with "Revolut EUR" and the line's day under the title, the raw line under "The bank's line", and Keep for import and Save now side by side.
  Source: decisions R1.37 (Pavel: "Maybe add two green buttons, one "Keep for import", and another "Save now"?"); design §12; page plan Task P6.
- **STAGE-04.2** (data) "Keep for import" writes nothing to the app's data: it keeps the edit in the review on this device, ticks the line, and the line then proposes the edited transaction, drawn as typed. An edit that makes a waiting line complete moves it to New.
  Example: the user gives the nahkauf line the category Groceries and presses Keep for import: no transaction exists yet; the line moves from Waits for you to New, ticked, showing Groceries in normal text.
  Source: design §12 ("nothing is written until Import"); engine calls 203, 300; page call 64 ("nothing in a kept edit is" a guess); page-constraints.md ("Keep for import" writes no transaction).
- **STAGE-04.3** (data) "Save now" imports this one line at once through the same commit as Import, building the review again first (STAGE-12). The other lines stay staged, the Seen before and Dropped groups included; the dialog closes, and a toast names the line by its bank text and offers Undo while that is still the last Import.
  Example: Save now on the nahkauf line creates its transaction; the other 142 lines and the 3 seen before rows stay; the toast names "nahkauf"; its Undo removes the transaction and puts the line back in the review.
  Source: decisions R1.37; design §12; page planning call 2; page call 50; engine calls 295, 392, 438.
- **STAGE-04.4** (screen) Save now refuses a line Import cannot write yet, keeps the edit and says what the line lacks; a line with no account refuses with "Pick an account to save". A transfer between two currencies whose far side is still 0 refuses both Keep for import and Save now until the amount that arrived is typed.
  Example: a transfer of 100.00 € to the AMD card on a day with no rate opens with the AMD side at 0; Keep for import is refused until the user types 40,800 AMD.
  Source: design §9.2 (a transfer with no rate: "a tick alone never imports the 0"); engine call 305; page calls 40 (may be controversial), 47.
- **STAGE-04.5** (screen) A refused Keep for import or Save now keeps the dialog open with what was typed and shows the reason inside it until the next try, closing, or opening another line. A refused Save now has already kept the edit, so closing then asks nothing; a refused Keep for import still asks "Discard your changes?".
  Example: Save now is refused for a missing account: the reason shows in the dialog; Escape closes it without a question, and the line shows the kept edit.
  Source: page calls 12, 44.
- **STAGE-04.6** (screen) Escape, Close or Cancel after an edit asks "Discard your changes?", and confirming leaves the staged line as it was. An untouched Keep for import just closes; Enter, Ctrl/Cmd+Enter and the form's submit do Keep for import, the action that writes nothing.
  Example: the user changes the category, presses Escape and confirms: the line still shows its guessed category, faint.
  Source: page-constraints.md (Review Focus 4); page plan Task P6; page call 45.
- **STAGE-04.7** (data) [retired 2026-12-13: replaced by STAGE-04.13; MTKR-288 took "Apply to others" out of the dialog, the other lines of the text following a kept edit by themselves (MATCH-14.12)] An untouched Save now imports the line's own proposal and keeps no edit; a ticked "Apply to others" is then ignored, since nothing was edited to copy.
  Example: Save now pressed without a change on an Adds to your row line adds the bank's data to the user's row, as proposed, and changes no other line.
  Source: page call 41 (may be controversial); calls-wave7.md "The transaction dialog opened from the review" 7.
- **STAGE-04.8** (data) [retired 2026-12-13: replaced by MATCH-14.12, MATCH-14.13 and MATCH-14.16; MTKR-288: the copy skipped every line that also waited on the fee or tax question, and wrote a kept edit on each line it reached; the other lines of the text now follow the edit as guesses, worked out by the review] "Apply to the <n> other "<text>" lines in this import", ticked when it shows, copies the edit's merchant and main category to the other lines with the same bank text that have no edit of their own, are single lines proposed as a new expense or income, are not seen before or dropped, and lack nothing but a category. Their fee and tax parts stay, and "To sort" is never copied.
  Example: the user gives one "PAYPAL *SPOTIFY" line the merchant Spotify and the category Subscriptions, with "Apply to the 3 other "PAYPAL *SPOTIFY" lines in this import" ticked: those 3 waiting lines get Spotify and Subscriptions and move to New; a fourth with a kept edit of its own is not counted and stays as it was.
  Source: page plan Task P6; engine calls 298 (may be controversial), 322, 332, 365; page call 46; calls-wave6-night.md 5, 11.
- **STAGE-04.9** (data) The "Always use this for …" box, unticked by default, stages a rule for that exact bank text on any source, account, line kind and sign, giving the edit's main category (its largest part outside the fee and tax categories; the fee or tax category only for a line that is all fee) and, when it has one, its merchant. The rule counts in the review at once and is saved with the next Import; an edit with neither a merchant nor a category stages none. How the rule then ranks is MATCH-18.1 and MATCH-18.3.
  Example: Always ticked on a Revolut EUR line's Spotify edit stages ""PAYPAL *SPOTIFY" → Spotify · Subscriptions"; after the next Import it is listed under Rules (STAGE-17), and a "PAYPAL *SPOTIFY" line on Joint EUR is guessed by it too.
  Source: engine calls 294, 299, 323, 332. Engine call 299 (a build call) overrides, for what is stored, page plan Task P6's label "Always use this for "<text>" on <account> (a rule, ahead of the guesses)", which names one account; no record says whether the label was reworded.
- **STAGE-04.10** (data) The import never creates a merchant by itself. When the bank's text names no known merchant, the dialog offers "Create merchant "<name>"" as an unticked box under the merchant field. The merchant is created only on Import and only if ticked, and ticking it in two dialogs makes one merchant.
  Example: two "nahkauf" lines, each opened with "Create merchant "nahkauf"" ticked: after Import one merchant nahkauf exists, on both transactions.
  Source: design §10 ("New merchants are never created by the import itself", confirmed on the review page); page planning call 1; page call 48. See also MATCH-16.2 and MATCH-16.3; the import never creates a merchant by itself.
- **STAGE-04.11** (screen) For a line that adds to one of the user's rows, the dialog opens on the transaction the line would be on its own; the row it adds to stays in the line's preview in the review.
  Example: the REWE.de line that adds to the user's 18:30 row opens as a new expense of −23.00 € at the bank's moment, not as the user's row.
  Source: engine call 409; calls-wave7.md "The transaction dialog opened from the review" 12.
- **STAGE-04.12** (screen) While the line's PDF is on the device, the dialog shows the line's area of the PDF page under "The bank's line". With Hide amounts on, the crop and the raw line are replaced by a note that it is hidden while Hide amounts is on; when the PDF's bytes are missing or cannot be drawn, there is no crop and the raw line stays.
  Example: a Revolut PDF line opens with a strip of the page showing that row; with Hide amounts on, a note says the line is hidden while Hide amounts is on, and neither the strip nor the raw line shows.
  Source: decisions R1.39 (Pavel: "Maybe even a screenshot from pdf in addition?"); design §12 (Task P12 note, for Pavel, none confirmed); page calls 118, 119, 120. app (2026-12-10): `src/components/transactions/dialog/TransactionDialog.vue:448,833`; the raw line no longer stays while Hide amounts is on.
- **STAGE-04.13** (data) An untouched Save now imports the line's own proposal and keeps no edit.
  Example: Save now pressed without a change on an Adds to your row line adds the bank's data to the user's row, as proposed, and changes no other line.
  Source: page call 41 (may be controversial); calls-wave7.md "The transaction dialog opened from the review" 7; MTKR-288 (STAGE-04.7 without its "Apply to others" clause).
- **STAGE-04.14** (screen) The import's category pickers (the review's transaction dialog, the first-time questions, the rule dialog) show the same line as TXN-07.16 when no category exists: "Create new categories on the Tags page", linking to the Tags page, instead of an empty list that does not open. The first-time questions and rules offer no "Create …", so the line stands alone there.
  Example: a first import with no categories, the fee question's Category list opens with that one line.
  Source: MTKR-289.
- **STAGE-04.15** (screen) [retired 2026-12-15: replaced by STAGE-04.17; MTKR-321 groups the bank line's sources by side and gives each PDF source its own crop; the Always box and the divider moved into STAGE-04.17 unchanged] In the dialog of an import line, the part that belongs to the import comes after a thin rule line with a small muted heading "From the import", and holds the followers' count, the "Always" box and the bank's line. The box's label follows the draft and names what STAGE-04.9's rule would save: "Always give lines reading “<text>” the merchant <M> and the category <C> (a rule for every account, ahead of the guesses)"; with only one of the two, only that one is named; with neither, the box is disabled and "Pick a merchant or a category to make a rule" shows beside it. When more than one file is staged, "The bank's line" gives each source of the line under its file, named as the Import page names files ("<name> (CSV)"), with its own raw text; with one staged file it shows the raw line alone.
  Example: a line "PAYPAL *SPOTIFY" in Subscriptions with the merchant Spotify reads "Always give lines reading “PAYPAL *SPOTIFY” the merchant Spotify and the category Subscriptions (a rule for every account, ahead of the guesses)"; clearing both fields disables the box. With june.csv and june.pdf staged, a CSV row matched with a PDF line shows "june.csv (CSV)" and "june.pdf (PDF)", each over its own text.
  Source: MTKR-310 (Pavel, 2026-12-14: "What does "this" stand for? … add a separator between the transaction fields … and the import-only data"; "tell which files did they come from, if there's more than one file").
- **STAGE-04.16** (screen) In the dialog of an import line, a fee part or a fee on interest that waits on its one-time category question shows as a part of its own, never merged into the main part: "Fee, no category yet" (or "Fee on interest (tax withheld), no category yet"), drawn faint as no answer, its title naming the question it waits for. A line that is all fee (a Charge) opens with no category and the question named under the field. Keep for import keeps such a part waiting (STAGE-08.17); a part the user gives a category of his own (picking one in the part's own picker, TXN-06.17; adding a category part and removing the waiting one; or picking a category for a Charge) is his. Removing parts never ends the split on the waiting part: the part left stays a part of the split, no "Add … to" fix puts the rest into it, and Keep for import is refused until the parts add up. It is never a new merchant's default category. The main part beside it, when the line has no category yet, is the split's "No category" part (TXN-06.16). Once the question is answered, the part shows in the answer's category, as Import writes it.
  Example: an interest line of 0.30 € net with 0.01 € tax withheld, the tax question open, opens split into Interest 0.31 € and "Fee on interest (tax withheld), no category yet" −0.01 €; the question answered with Taxes, it opens as Interest 0.31 € and Taxes −0.01 €.
  Source: MTKR-312 ("The dialog must also show the waiting fee part as a part, not hide it."); the review of its first fix (2026-12-14); MTKR-291 (the faint "To sort" part gone).

- **STAGE-04.17** (screen) In the dialog of an import line, the part that belongs to the import comes after a thin rule line with a small muted heading "From the import", and holds the followers' count, the "Always" box and the bank's line. The box's label follows the draft and names what STAGE-04.9's rule would save: "Always give lines reading “<text>” the merchant <M> and the category <C> (a rule for every account, ahead of the guesses)"; with only one of the two, only that one is named; with neither, the box is disabled and "Pick a merchant or a category to make a rule" shows beside it. When more than one file is staged, "The bank's line" gives each staged line behind it under its file, named as the Import page names files ("<name> (CSV)", the full name on hover), with its own raw text and, when the line came from a PDF with a known area, its own crop of that page beside the text (never the first PDF's crop for all; none while Hide amounts is on). On a transfer the sources are grouped by side, money out first: "Money out · <part>" and "Money in · <part>" (the part as the Import page names it, `Deposit "Rainy day"`, `Current`), each listing the CSV line, the PDF line and the savings statement line that show that side. A line that is not a transfer keeps one list. With one staged file it shows the raw line alone, with the crop of its first PDF line.
  Example: a line "PAYPAL *SPOTIFY" in Subscriptions with the merchant Spotify reads "Always give lines reading “PAYPAL *SPOTIFY” the merchant Spotify and the category Subscriptions (a rule for every account, ahead of the guesses)"; clearing both fields disables the box. A move from the pocket "Rainy day" into Current, shown by two CSV lines, two PDF lines and one savings statement line over three files (a CSV, a PDF and the pocket's savings statement): "Money out · Deposit "Rainy day"" lists the CSV, the PDF and the savings statement lines, "Money in · Current" the CSV and the PDF line, so five texts; each PDF source has its own crop (three crops once the savings statement records its rows' areas, MTKR-324).
  Source: MTKR-310 (Pavel, 2026-12-14: "What does "this" stand for? … add a separator between the transaction fields … and the import-only data"; "tell which files did they come from, if there's more than one file"); MTKR-321 (Pavel, 2026-12-15: "three pdfs and two csvs, so I expect three screenshots, and five texts. Also, group screenshots to their respective pdfs.").

## STAGE-05 Make several bank lines one transaction
The bank split one taxi ride into several card payments; the user wants one transaction of their sum, or wants them all to add to one row they typed.
Where: the Import page, the action bar and the combined row (phone and PC)

- **STAGE-05.1** (screen) With two or more lines selected, all of one account, the bar offers "Combine into one" (outlined); with lines of several accounts selected it is disabled with the title "Select lines of one account".
  Example: three idbank AMD lines selected: Combine into one is enabled; once a Revolut EUR line is added to the selection, it is disabled.
  Source: decisions R2.4 and "Claude's readings, confirmed in chat" C8 (Pavel: "Or maybe add a mode to group several bank payments into one row, after all? Hmm."); design §9.8; page planning call 7; page call 78.
- **STAGE-05.2** (data) Combined lines become one review line that proposes one new transaction of their sum; each line is still recorded on its own in the table of lines, all pointing to that transaction.
  Example: Taxi lines of −1,200 AMD, −900 AMD and −500 AMD combined show one row of −2,600 AMD (1,200 + 900 + 500); after Import one transaction of −2,600 AMD exists, and three recorded lines point to it.
  Source: design §9.8 (Claude's call, confirmed in chat); engine call 247.
- **STAGE-05.3** (data) A combined transaction takes the first line's guesses, carries every line's bank text in its summary, and takes its id from the line with the smallest id, so every device makes the same one.
  Example: the three taxi lines combined, the first guessed as Taxi: the transaction is in Taxi, and its auto note lists all three bank texts.
  Source: engine planning call 14; engine call 233.
- **STAGE-05.4** (data) Nothing combines lines by itself: no sums are matched automatically, and only the user's Combine makes one transaction take more than one statement line of an account.
  Example: a typed −2,600 AMD row beside bank lines of −1,400 AMD and −1,200 AMD is not paired with them by their sum; they add to it only through the user's Combine or "Pick one of my rows…".
  Source: design §9.8 ("Nothing combines lines by itself"), §17 "Matching" (confirmed in chat).
- **STAGE-05.5** (screen) A combined row shows "<n> lines combined" and its lines' texts, with an outlined "Split up" in place of Decide. Split up gives the lines back as the review proposes them, and takes off a row decision made for the group (a pick, an add or a transfer link) while keeping its other decisions.
  Example: the three taxi lines combined and the user's −2,600 AMD row picked for the group; Split up shows three lines again, each proposed on its own, with no pick.
  Source: page planning call 7 ("a combined row can be split up again before Import"); page plan Task P4; engine call 303.
- **STAGE-05.6** (data) Combine takes in the whole groups of the lines it is given, and the new group is named by the first line given.
  Example: lines A and B are already combined; the user selects B and C and combines: one group of A, B and C, named by B.
  Source: engine call 304.
- **STAGE-05.7** (data) Combine and Split up drop the kept edits of the lines they regroup, and the tick that keeping gave; the regrouped lines then propose what the review gives them.
  Example: Keep for import puts a −12.40 € Lidl line in Household; the user then combines it with a −6.10 € Lidl line: the group proposes one −18.50 € transaction (12.40 + 6.10) with the review's guesses, without Household. The other way: Combine, keep an edit on the −18.50 € group, then Split up: the lines propose −12.40 € and −6.10 €, without the edit.
  Source: engine call 441 (Task R4); final-review-2.md (P-1); final-review-3.md (P-1 probes).
- **STAGE-05.8** (data) "Pick one of my rows…" on a selection of one account adds all the lines to the picked row: the change shown is their sum, and confirming combines the lines and decides the pick for the group. When the pick is refused, the Combine is taken back and the lines are separate again; edits they had kept are lost.
  Example: three taxi lines (−2,600 AMD together) and the user's row of −2,500 AMD: the picker shows −2,500 AMD → −2,600 AMD; Use this row combines them onto that row. If another line holds the row, the bar shows the refusal and the three lines stand apart again.
  Source: design §9.8; page plan Task P4; page call 79; final-review-3.md (c) (accepted).

## STAGE-06 Keep my edits on the lines they were made for
Edits the user keeps must land on the lines they were made for, whatever happens to those lines afterwards: Combine, Split up, Ignore, a removed file, Undo, a new pair.
Where: the Import page, the review and the dialog (phone and PC)

- **STAGE-06.1** (data) A kept edit is a whole transaction made for exactly the lines its dialog showed (one line, a combined group or a pair), and it applies only to a review line made of exactly those lines.
  Example: an edit kept on the combined −18.50 € Lidl group applies to that group; it never applies to the −12.40 € line alone.
  Source: design §9.5 (2026-12-09 note, R4 and R5, the manager's rulings, for Pavel, none confirmed); engine call 443; docs/import-map.md "The staging database and Undo".
- **STAGE-06.2** (data) A group that lost a line takes none of the group's edit: when Ignore selected shows its lines apart, Remove file takes one away, or an Import took some of its lines, each line, or the smaller group, proposes what the review gives it, never the group's amount.
  Example: a −18.50 € group of −12.40 € and −6.10 € kept in Household is ignored: under Seen before the lines show apart, and the first, ticked and imported, writes −12.40 €, not −18.50 €. A three-line group of −12.40 €, −6.10 € and −1.50 € kept at −20.00 € (12.40 + 6.10 + 1.50) loses the −1.50 € line's file: the two left propose −18.50 € without the edit.
  Source: engine call 443; final-review-3.md (A1, A2); final-review-4.md (A1, A2, a three-line group shrinking to two).
- **STAGE-06.3** (data) An edit that no longer applies stays stored, so a group that comes back whole (Undo of an Ignore or of an Import) has it again, also after a reload. An edit made with a line of a file no longer on the device is dropped, since it can never apply again. An edit kept on a line shown alone goes, when that line's file is removed, to its lines in other files (a copy, its pending line, its PDF line), and the one that becomes the shown line asks about it (STAGE-06.9); an edit of the line's own stays its own.
  Example: the Household group is ignored and the Ignore undone: the group is back, proposing −18.50 € in Household. Had the second line's file been removed instead, the edit would be gone for good.
  Source: engine call 445; final-review-4.md (one tab, R1 step 3: "After a reload it still has it"); stories-build-design §2.6 (2026-12-10) for the line shown alone. app (2026-12-10): `src/stores/importReview.ts:1890` (`carriedOnRemoval`).
- **STAGE-06.4** (data) A line whose stored edit no longer applies keeps its stored tick, unless its file left the device, so a tick the user gave by hand is never taken away.
  Example: the user ticked the first Lidl line under Seen before by hand; after the group's edit stops applying, the line stays ticked and imports as the review proposes it.
  Source: engine call 446 (may be controversial).
- **STAGE-06.5** (data) An edit kept on a line alone stops applying once that line pairs with a line staged later: the pair is planned afresh, and the lone line's edit, its note included, is no longer used or shown.
  Example: a −100.00 € line from Revolut EUR to Rainy day is kept as an expense in Savings with the note "monthly"; the pocket's statement dropped later brings the +100.00 € line: the pair goes in as a transfer from Revolut EUR to Rainy day, and "monthly" is not applied.
  Source: engine call 444 (may be controversial); final-review-4.md (d) ("What is lost is Pavel's note, silently").
- **STAGE-06.6** (data) A kept edit on a single line that matched one of the user's rows is never laid over the row silently: the line waits, locked with no default, and holds the rows its match found. "Add to this row" adds the bank's data to the row without the edit, putting the edit's note into the import's summary; "Two separate transactions" creates the edit as a transaction of its own.
  Example: the user keeps an edit (category Household, note "gift") on a REWE.de line that matches the 18:30 row: the line waits locked. "Add to this row" leaves the row's category and adds "gift" to the summary; "Two separate transactions" creates a new transaction in Household with the note "gift".
  Source: design §9.2 (2026-12-01, Task 17's review ruling, sensible); engine calls 202 (may be controversial), 219.
- **STAGE-06.7** (data) A kept edit on a waiting pair that one of the user's transfers fits offers both choices: "A new transfer, not my row" keeps the edit as a transfer of its own, while "Two separate transactions" splits the pair into an expense and an income and does not apply the edit; the Decide panel warns that the kept edit is not used, and the split pair's first line carries the same warning.
  Example: an edit kept on a waiting pair, −200.00 € out of Revolut EUR and +200.00 € into Joint EUR: "A new transfer, not my row" makes the edited transfer beside the user's; "Two separate transactions" makes an expense of −200.00 € and an income of +200.00 €, the edit is not used, and the panel says so.
  Source: engine call 452 (may be controversial); design §9.2 (engine call 343, 2026-12-09). app (2026-12-10): `src/components/import/waitWords.ts:243-270`; `src/components/import/WaitPanel.vue:283,571`; `src/components/import/ReviewLineRow.vue:218`; since the call-343 follow-up (engine call 463) the page no longer says nothing about the unused edit.
- **STAGE-06.8** (data) The same bank line arriving in another file (a later export, or the PDF beside its CSV) does not stop an edit kept on the line: the copy merges into the line, which keeps proposing the edit.
  Example: an edit kept on a Lidl line of the October–November export; the November–December export with the same line is dropped: the review still shows one Lidl line, with the edit, and Import writes it.
  Source: final-review-4.md ("`edit_refs` after merges and bridges", M1, probed).
- **STAGE-06.9** (data) An edit kept on a staged line is never dropped without a word when another line becomes the shown line: when a staged pending line's completed line arrives in a later file, when the shown line's file is removed and its copy in another file becomes the line, when the line holding the edit (a copy, a PDF line, the pending line) comes to show as another, or when the file of that line is removed. The line now shown waits, locked with no default, and asks: "Keep mine" keeps the edit (kept on that line, made for it alone), "Update it" takes the bank's line as the review proposes it; "Pick one of my rows…" and Ignore stay offered. A staged pending line with a kept edit whose completed line is already recorded (imported earlier, or by another device) waits the same way before it is recorded replaced by it, naming the completed line's row: "Update it" records it so, the edit unused, and "Two separate transactions" keeps the edit as a second transaction beside that row; it offers no "Keep mine". A line seen before whose transaction was deleted asks "Keep mine" or "Update it" before Import again brings it back. An edit Remove file carried to a line counts as the line's edit in each of these cases. An edit made for other lines (a group, a pair) is not asked about (STAGE-06.2), and a line that pairs or is combined is planned afresh (STAGE-06.5).
  Example: a pending Lidl line of −12.40 € in the 20 Nov export has a kept edit (Household, note "mine"); the 25 Nov export with its completed line at −12.34 € is dropped. The line waits: "Completed at the bank; you kept an edit of it while it was pending (it holds −12.40 €): keep your edit, or update it with the bank's completed line?" Keep mine imports −12.40 € in Household with "mine"; Update it imports −12.34 € in Groceries. Had the completed line been imported already, as the row −12.34 € at 18:41, the pending line would ask "… update it with that row (your edit is not used), or keep your edit as a second transaction beside that row (two separate transactions)?".
  Source: design §9.3, §9.4 (a recorded pending row the user edited makes its completed line wait; an import never silently overrides what he edited); decisions Round 2.2 (Pavel: "But if there's something fishy, ask."); final-review-4.md (item 3, M2 and M1b; Minor m2); stories-build-design §2.6, §4.5 (2026-12-10; call: wait, not carry). app (2026-12-10): `src/import/review.ts:358` (`inheritedEdit`), `:940` (`importAgain`), `:1224` (`replacedLine`), `:2534` (`pushInherited`); `src/stores/importReview.ts:1890` (`carriedOnRemoval`), `:2034` (`keptInherited`). The replaced pending line's wait is a call for Pavel (manager ruling, F8 fix round 1): built as stated, "Keep mine" not offered there. See also MATCH-12.5 and MATCH-12.10 for the completion of a pending row.

## STAGE-07 Answer the import's one-time questions
The first time a line needs a fee category, a category for the fee on interest (tax withheld) or a cash account for ATM withdrawals, the review asks once and keeps the answer.
Where: the Import page, above the review (phone and PC)

- **STAGE-07.1** (screen) A question is asked the first time a line of the review needs its answer: the fee category, the category for the fee on interest (tax withheld) or the cash account for ATM withdrawals in a currency. (The question about moves between the user's own accounts went with MTKR-291: MATCH-08.5.) Once answered, it is not asked again. The fee questions offer existing categories only, with no Create.
  Example: the first file with a 0.50 € fee asks for the fee category; after the user answers Bank fees and imports, a later file with fees does not ask.
  Source: design §11.1 (Claude's calls, confirmed on the review page; the own-moves category confirmed by Pavel, 2026-12-01: "Calls seem good, thanks."), §12 ("Questions"); engine call 232. See also MATCH-08.4 and MATCH-11.1 (what each answer is used for).
- **STAGE-07.2** (data) An answer counts in the review at once, before any Import: it is held on the device with the review and saved as a rule by the next commit that writes something. A rule changed later in the rules list is never hidden by an older answer still staged.
  Example: the user answers Bank fees: the 5 waiting lines with fees now propose a fee part in Bank fees; nothing is synced yet; after Import, "Fees → Bank fees" is in the rules list.
  Source: engine calls 293, 294, 324.
- **STAGE-07.3** (screen) [retired 2026-12-14: replaced by STAGE-07.10; MTKR-306 words the interest fee as the bank labels it (STAGE-07.9), so the tax question's words changed] An open question disables an Import button only when a line that button would take needs its answer. The bar and the button's title then say "Answer the fee question first", "Answer the tax question first", "Answer the cash account question for <currency> first" or "Answer the question about moves between your own accounts first".
  Example: the fee question is open; with only fee-less lines ticked, Import selected works; ticking a line with a 0.50 € fee disables it with "Answer the fee question first".
  Source: page plan Task P4; page calls 67 (may be controversial), 68.
- **STAGE-07.4** (screen) The category pickers of these questions offer no "Create": a new category is made on the Tags page first.
  Example: the user wants a new category "Bank charges" for fees: the picker lists only the categories that exist.
  Source: page call 109 (it overrides page call 34's refusal sentence).
- **STAGE-07.5** (screen) The cash question offers only cash accounts in the line's currency.
  Example: an ATM withdrawal of 100.00 € offers Cash EUR, but neither Cash AMD nor the non-cash Revolut EUR.
  Source: page call 38.
- **STAGE-07.6** (screen) A message or list of the Import page that speaks of a statement names it by a short name, never "the file": an account statement by its bank, currency and format ("Revolut EUR (CSV)", "Revolut EUR (PDF)"), a savings statement by its pocket (`Deposit "Rainy day"`), a file no reader knows by its file name. Two files that would get one name are told apart by their period ("Revolut EUR (CSV), 1 Nov – 28 Nov 2026"), then by the statement's holder, then by a number ("Revolut EUR (CSV) (2)"). The full file name stays on hover wherever the short name shows, and Download saves the file under it. The file list, its zone picker, Download and Remove messages, the review's balance lines ("Revolut EUR: Revolut EUR (CSV) continues your balance of 31 Oct") and the account question's "Why" and hover sentences ("Taken because Revolut EUR (CSV) names this account.") all use the same name.
  Example: a CSV and its PDF of one account read "Revolut EUR (CSV)" and "Revolut EUR (PDF)" (hover: "account-statement_2026-11-01_2026-11-28_en-us_1a2b3c.csv"); a savings statement of the pocket Rainy day reads `Deposit "Rainy day"`; two CSVs of Nov and Dec read "Revolut EUR (CSV), 1 Nov – 28 Nov 2026" and "Revolut EUR (CSV), 1 Dec – 13 Dec 2026".
  Source: MTKR-290 (Pavel, 2026-12-13: "Please print not \"the file\", but which file was that exactly."); replaces STAGE-14.1's wording. MTKR-322 (Pavel, 2026-12-15: "try to give meaningful names to the files ... The autogenerated names are a bit too long, and they come from Revolut.") replaces the file name plus kind by the short name; the balance lines' folding into one line per day follows in the same ticket.
- **STAGE-07.7** (screen) Above the review's balance lines one sentence says what they are for: each line compares what the statements say an account held with the balance in the app, nothing is to be done when a file continues your balance, and a difference is only information and never stops the Import.
  Example: "Before Import, each line compares what the statements say an account held with the balance in the app. Nothing to do when a file continues your balance; a difference is only information and never stops the Import."
  Source: MTKR-290 (Pavel, 2026-12-13: "explain to the user what these messages are for, they found it confusing"); see STAGE-14.4.
- **STAGE-07.8** (screen) A line that waits for one of these questions names it, in its row and under the amount in its transaction dialog, in the words the question is asked above the review, and says that one answer there frees every line that waits for it; a line that also has no category of its own says "No category yet." first. While the question is open, the row offers "Go to the question", which brings the question's picker into view and focuses it. So a line whose category is set, or followed from another line, is not taken for one still lacking a category.
  Example: 300 daily interest lines follow Interest from the one line the user kept, and each still waits: its row says "Waits for the question above the review: “Which category does the fee on interest (tax withheld) go to?” One answer there frees every line that waits for it." The user presses "Go to the question" on one, picks Taxes there once, and all 300 move to New.
  Source: MTKR-306 (Pavel, 2026-12-14: "It did connect to the correct category, after all! It was just staying there asking me whick category should the withheld tax go to."; before, a line that waited only for the tax question said the question alone, which read like a line of its own to answer, and a line that also lacked its category said only "No category yet.").
- **STAGE-07.9** (screen) The import names an interest line's fee part as the bank labels it, a fee, adding that it is the tax withheld: "the fee on interest (tax withheld)". So the question asks "Which category does the fee on interest (tax withheld) go to?", a line that lacks it is "missing the category for the fee on interest (tax withheld)", and its rule reads "Fee on interest (tax withheld) → <category>".
  Example: a CSV interest line of +0.31 € with a Fee of 0.01 € waits: the question above the review reads "Which category does the fee on interest (tax withheld) go to?"; answered with Taxes, the Rules list shows "Fee on interest (tax withheld) → Taxes".
  Source: MTKR-306 (Pavel, 2026-12-14: "I see, the PDF doesn't have it, but it is there in CSV. It is indeed labeled as fee – but it looks like a tax"; the coordinator's wording from Pavel, the same day: drop "likely", "the fee on interest (tax withheld)").
- **STAGE-07.10** (screen) An open question disables an Import button only when a line that button would take needs its answer. The bar and the button's title then say "Answer the fee question first", "Answer the question about the fee on interest (tax withheld) first" or "Answer the cash account question for <currency> first".
  Example: the question about the fee on interest is open; with only card payments ticked, Import selected works; ticking an interest line with a 0.01 € fee disables it with "Answer the question about the fee on interest (tax withheld) first".
  Source: page plan Task P4; page calls 67 (may be controversial), 68; MTKR-306 for the words of the interest fee (STAGE-07.9); MTKR-291 removed the question about moves between own accounts (MATCH-08.5).
- **STAGE-07.11** (screen) A waiting line opened from the result page, which draws no question, says that its question is asked in the review and sends the user back there ("Go back to the review to answer it"), never "the question above the review"; in the review the words of STAGE-07.8 stay as they are.
  Example: the user imports the complete lines of a statement, and an interest line still waits for the fee on interest's category. Opened from "Lines still waiting" on the result page, its dialog says "Waits for a question asked in the review, not on this page: “Which category does the fee on interest (tax withheld) go to?” Go back to the review to answer it; one answer there frees every line that waits for it."
  Source: MTKR-315 (from the independent review of MTKR-306).
- **STAGE-07.12** (screen) The sentence above the account question's per-file sections speaks of one file in the singular ("This file does not say which of your accounts it belongs to") and of several in the plural ("These files do not say which of your accounts they belong to").
  Example: two Revolut CSVs of one account are dropped together: the page says "These files do not say which of your accounts they belong to. For each part of a file, pick the account in the app; …".
  Source: MTKR-302 (browser check of MTKR-290, 2026-12-14).

## STAGE-08 Import the chosen lines
The user imports the ticked lines, or every line that needs no decision; only complete transactions are created unless the user asked for more.
Where: the Import page, the action bar (phone and PC)

- **STAGE-08.1** (data) "Import selected" imports the ticked lines; the lines left unticked that are still offered stay in the review.
  Example: with 92 of 98 offered lines ticked, Import selected writes the 92; the 6 waiting lines left unticked stay.
  Source: design §9.5.
- **STAGE-08.2** (data) "Import all as is" imports every line that neither waits nor is incomplete, with the guesses as they are, plus the waiting lines that are ticked and lack nothing. An incomplete line (no category on an expense or an income, no rate, no account) never goes in, ticked or not (STAGE-08.19).
  Example: 133 lines are complete and do not wait; 6 wait, 1 of them ticked by the user and complete: Import all as is writes 134 lines (133 + 1), and 5 stay. A ticked line that lacks a category stays too.
  Source: decisions 2.1 (Pavel: "I'd like to have a button "import it all as is, I cannot spend days on checking stuff""), Round 3 ("Let the okay-ish transactions go in, keep the suspicious. Suspicious ones may go in only if explicitly selected."), R1.30; design §9.5; MTKR-291 (Pavel, 2026-12-14: "user will have to enter a correct category at the time of import, rather than later").
- **STAGE-08.3** (screen) "Import all as is" first asks, with the counts of review lines (a pair or a combined group counts once): "Import <n> lines as they are? <m> lines that wait stay here unless ticked; <k> of them lack a category or an account and stay until it is given."
  Example: "Import 133 lines as they are? 6 lines that wait stay here unless ticked; 2 of them lack a category or an account and stay until it is given."
  Source: design §9.5 ("It asks for confirmation with the counts first"); page call 66; engine call 317; MTKR-291 (a line that lacks a category no longer goes in when ticked, category-optional-design §8).
- **STAGE-08.4** (data) [retired 2026-12-15: replaced by STAGE-08.19; MTKR-291 drops "To sort": a ticked line that lacks its category no longer goes in] An incomplete line ticked on purpose goes in with the category "To sort" for its missing main category, the category being created the first time it is needed; a fee or interest-fee part waiting on its question never goes there (STAGE-08.17). A line missing a rate, an account or a cash account never goes in, ticked or not.
  Example: the user selects the 40 lines of a first big import that lack a category and presses Import selected: they land in To sort, created now; an ATM line whose cash account is unanswered stays.
  Source: decisions R2.15 (Pavel: "Yup, thanks!"); design §9.5 (Claude's call, confirmed in round 2); engine call 221; engine planning call 4.
- **STAGE-08.5** (data) [retired 2026-12-14: replaced by STAGE-08.17; a new transaction's fee no longer goes into a "To sort" part either] On a row the user already has, "To sort" never stands in for the fee: while the fee category is unanswered, a line that adds to, completes or records such a row with a fee that needs a part of its own waits locked, and neither a tick nor Import all as is takes it (unless the row is all in To sort and already holds what left the account). A new transaction ticked on purpose still puts its fee into a To sort part of its own.
  Example: a REWE.de line of −23.50 € with a 0.50 € fee adds to the user's −23.00 € Groceries row (23.00 + 0.50 = 23.50): until the fee question is answered it stays. A new nahkauf line of −8.20 € with a 0.20 € fee, ticked on purpose, goes in as −8.00 € and a −0.20 € fee part, both in To sort.
  Source: design §9.3 (2026-12-01, Task 17's review rulings); engine calls 227, 230 (confirmed by Pavel, 2026-12-01: the fee category is required on rows that exist, unless the row is all To sort). See also MATCH-06.1 for the fee part.
- **STAGE-08.6** (data) [retired 2026-12-15: replaced by STAGE-08.19; with "To sort" gone (MTKR-291) an edit kept with no category leaves an expense or an income waiting, ticked or not] A line whose kept edit leaves its category on "To sort" keeps waiting as missing a category, but keeping the edit ticks it, so Import all as is, which takes ticked lines, creates it in "To sort". Pavel's "only valid transactions via Import all as is" is read as covering lines nobody ticked: a ticked line is his explicit choice. Page call 42 is "may be controversial" and has no answer from Pavel, so it stands (listed under "Declined or undecided").
  Example: the user opens a "SUMUP *KIOSK" line, sets the merchant Kiosk Ali, leaves the category To sort and presses Keep for import: the line stays under Waits for you, ticked; Import all as is then creates it in To sort.
  Source: page call 42 (may be controversial, unanswered); engine call 300 (Keep for import ticks the line); design §9.5 ("Waiting and incomplete lines go in only if ticked"; "An incomplete line ticked on purpose ... gets the category To sort"); decisions R2.15 (Pavel: "Yup, thanks!" to "lines ticked anyway come in with the category To sort"), R1.30 and Round 3 ("Suspicious ones may go in only if explicitly selected"): they speak of lines that nobody ticked and of an explicit selection, which the records do not say a Keep for import tick fails to be, so there is no conflict.
- **STAGE-08.7** (data) Import selected and Import all as is also take out of the review the lines they do not import that are not offered: those seen before and unticked, and those dropped, which stay recorded as they were. A line seen through its link to a source imported earlier goes in with every Import without a tick, adding only what the earlier source lacked.
  Example: after Import selected, the 3 seen before rows and the 1 dropped row are gone from the review, while the unticked waiting lines remain. A Revolut PDF line whose CSV line was imported last week shows under Seen before, and the next Import adds its paid amount in AMD to that transaction untouched by any tick.
  Source: engine call 295; engine planning call 2 (confirmed by Pavel, 2026-11-29); design §9.5.
- **STAGE-08.8** (calc) A long import is written in batches of even size: N lines go in n = ⌈N / 300⌉ batches of up to ⌈N / n⌉ lines, never splitting a transfer pair, a pending completion or a combined group, so a batch may hold a line more or less than its neighbours.
  Example: 302 lines go in 2 batches of 151; 601 lines in 3 batches of 201, 201 and 199 (⌈601 / 3⌉ = 201; 201 + 201 + 199 = 601); 300 lines in 1 batch.
  Source: decisions R1.42 (Pavel: "If there are 302 lines to be imported, I'd rather have two similarly-sized batches, than one of 300 items, and one of 2."); design §14; engine planning call 10.
- **STAGE-08.9** (data) An Import writes the app's data first and then takes the imported lines out of the review. If taking them out fails, the lines are already recorded, and importing again finds them as seen before and adds nothing.
  Example: storage fails just after the transactions are written: the lines still show in the review; the next Import shows them under Seen before and creates no second transaction.
  Source: design §6.3; CLAUDE.md "Per-device state"; engine call 325.
- **STAGE-08.10** (screen) A failed Import shows no result. Its error, said once in the action bar, names the lines written out of those planned, the written lines still in the review (shown as seen before until the next Import takes them out) and the lines not imported.
  Example: 900 lines in 3 batches of 300; the third batch fails: the bar says 600 of 900 lines were written, that those still listed show as seen before, and that 300 were not imported.
  Source: engine calls 310, 325; page calls 52 (may be controversial), 117.
- **STAGE-08.11** (data) Before it writes, every Import builds the review again from what is stored now. A line whose proposal (the action and the row it writes or makes) or whose staged choices changed since the page showed it is not imported: it stays staged, unticked, and reads "Changed since you looked: it was not imported." (adding "Tick it again to import it as it is now." while unticked); the other lines go in. Other fields of an unchanged proposal, such as a new transaction's category, are not compared.
  Example: in a second tab, the user deletes the −23.00 € row that a REWE.de line adds to; back in the first tab, which still shows the line under Adds to your row, Import selected rebuilds the review, which would make the line New, so it stays unticked with the mark, and the other 91 lines go in.
  Source: engine calls 328, 329, 333, 363, 439; page call 69; final-review-1.md triage (T19 probe J: a create's fields are not compared, fine to defer).
- **STAGE-08.12** (data) "Import all as is" still takes a line held back as changed since the user looked, once the review shows it as a complete New, Transfer pair, Completes or Adds line, ticked or not; the untick holds only for Import selected.
  Example: the held-back REWE.de line now shows as a complete New line: Import all as is creates it, while Import selected would leave it.
  Source: engine call 406 (may be controversial).
- **STAGE-08.13** (data) A line whose row was deleted while the Import was writing (by a sync, say) is not written: it comes back unticked and reads "Not imported: your row was deleted while it was imported." (adding "Tick it again to import it as it is now." while unticked).
  Example: a sync lands mid-import and deletes the user's 18:30 row: the line that added to it is not written and shows the mark; the rest of the Import stands.
  Source: engine calls 311, 326, 403; page call 70.
- **STAGE-08.14** (screen) An Import is refused as a whole only when the user's own choices give one row to two lines: nothing is written, both lines read "Given the same row of yours as another line: take one of the two choices back.", and the bar names both lines' texts. A conflict the app made itself never refuses an Import.
  Example: should the user's choices give the 15:30 row to two Lidl lines, Import says "Two lines are given the same row of yours: …" naming both Lidl lines, and writes nothing. (A row choice on a held row is already refused when it is made, STAGE-03.5; no record names a route that still reaches this refusal, so it stands as a last check.)
  Source: design §9.4 ("A commit is never refused for a conflict the app made itself"); engine calls 246, 286, 290, 413 ("Import keeps its own check"); page call 71.
- **STAGE-08.16** (data) Any Import, Save now or Ignore selected that writes something also saves every rule staged in the review (the one-time answers, the account question's answers, any "Always"), including those set for other lines; one that writes nothing saves none.
  Example: the user ticked Always on a Spotify line, then presses Save now on an unrelated nahkauf line: the Spotify rule is saved too, and stays after Undo of that Save now.
  Source: engine calls 296, 373; final-review-1.md "Declined to judge" (whether this is right is Pavel's call).
- **STAGE-08.17** (data) A new transaction's fee part, or an interest line's fee on interest ("the fee on interest (tax withheld)"), that waits on its one-time category question is never dropped, and the app gives it no category but the question's answer: while a line holds such a part, Save now, a tick, Import selected and Import all as is leave it in the review, and Save now says "Answer which category the fee on interest (tax withheld) goes to first" (for fees: "Answer which category fees go to first"). A kept edit keeps such a part waiting with its own amounts, and once the question is answered only that part takes the answer: nothing is taken from another part. A part the user gave a category of his own in the dialog, or took into another part, waits no longer: the line goes in as he kept it, the question open or answered. An edit kept with no category of its own keeps the line's planned fee parts waiting beside its main part, which has no category; a line that is all fee (a Charge) has its fee part take the amounts the edit was kept with; when the fee parts of a line with a main part do not fit those amounts (a price typed in another currency), the line waits and Save now says "Open this line again and make its parts add up: its fee part does not fit the amounts you typed.". A main part with no category holds an expense or an income back as well (STAGE-08.19); on a transfer it goes in with none. On a row the user already has, an outgoing line whose fee needs a part of its own waits locked the same way while the fee category is unanswered.
  Example: an interest line that pays 0.30 € net after 0.01 € tax withheld, the tax question open: the user picks Interest for its main part, keeps the tax part waiting and presses Save now: refused, "Not saved: answer which category the fee on interest (tax withheld) goes to first.", the line stays; the question answered with Taxes, it imports as a 0.31 € Interest part and a −0.01 € Taxes part. Had he moved the −0.01 € into Household, it would go in as Interest 0.31 € and Household −0.01 € at once.
  Source: MTKR-312 (Pavel's first real import, 2026-12-14); Pavel, 2026-12-14: "I find this "To Sort" category difficult to use. Let's drop it." (MTKR-291); the review of the first fix (2026-12-14): only parts that wait take the answer, a part with a category the user chose is his; MTKR-291 ("To sort" gone, and with it the exception for a row all in "To sort", category-optional-design §8).
- **STAGE-08.18** (data) An edit kept before the dialog showed fee parts as parts of their own (MTKR-312) that leaves out a fee or interest-fee part the line's plan has cannot be told from the user's choice: unless it holds that part, with its amounts, in a category, the line waits whatever the question's answer, Import leaves it, and Save now says "Open this line again: its fee part was not shown when it was edited.". Opened again, the dialog shows the line's planned parts, its main part in the edit's main category and the fee part beside it, under the edit's other fields ("Kept before its fee part was shown: check its parts, then keep it again."), and keeping it ends the wait; the other lines of its text go on following that main category. An edit kept with no category of its own is not affected (STAGE-08.17).
  Example: an interest line of 0.30 € net with 0.01 € tax withheld was kept as one Interest part of 0.30 € before the change, and the pocket's other lines follow its Interest: it waits; opened again it shows Interest 0.31 € and the −0.01 € tax part; kept again, it waits only for the tax question, and the pocket's lines still follow Interest.
  Source: the review of MTKR-312's first fix (2026-12-14): Pavel's staged import may hold edits kept while a question was open, which never showed the fee part; MTKR-291 ("To sort" gone).
- **STAGE-08.19** (data) An expense or an income line with no category waits in the review until one is given, ticked or not: Save now, Import selected and Import all as is leave it, and Save now says it lacks a category; the other lines still import, as with a missing rate or account. A transfer line needs none (MATCH-07.7). The app never makes a category by itself: there is no "To sort".
  Example: the user ticks the 40 lines of a first big import that lack a category, and 60 others, and presses Import selected: the 60 go in and the 40 stay. Picking Groceries for one "BAECKEREI HOFF" line and keeping it gives the other lines of that text Groceries too (MATCH-14.12), and they go in with the next Import.
  Source: MTKR-291 (Pavel, 2026-12-14: "We need to drop the "To Sort" category in imports. I was wrong to follow your lead without verifying it – user will have to enter a correct category at the time of import, rather than later."; call 4 C, 2026-12-15); category-optional-design §8. Replaces STAGE-08.4 and STAGE-08.6.
- **STAGE-08.20** (screen) While every ticked line lacks something (a category, an account, the amount that arrived), Import selected would write nothing, so it waits: the button (on the phone, "Import <n>") is disabled, and its title and a line under the bar say what they lack: "The ticked line still lacks a category" ("The ticked lines still lack a category or an account"). Ticking a line that lacks nothing frees it; the lines that lack something stay (STAGE-08.19).
  Example: only "BAECKEREI HOFF", with no category, is ticked: Import selected is disabled and reads "The ticked line still lacks a category". Ticking a Lidl line in Groceries too enables it, and Import selected writes the Lidl line alone.
  Source: MTKR-291 (the T4 review, 2026-12-15: an Import selected of only such lines wrote nothing and still made an Import of 0 lines).


## STAGE-09 Leave lines out on purpose
The user ignores lines they will never want imported, so later statements do not offer them again.
Where: the Import page, the action bar and Seen before (phone and PC)

- **STAGE-09.1** (data) "Ignore selected" records the selected lines as ignored at once, so an overlapping statement never offers them again. They stay in the review, unticked, folded under Seen before as "Ignored earlier", until an Import takes them out or Discard.
  Example: the user ignores two 0.01 € test transfers: they move to Seen before as "Ignored earlier", unticked; next month's export shows them there too.
  Source: decisions 6.1 (Pavel: "But maybe let's remember it as skipped, yeah."), R1.36; design §6.3 and §9.5 (2026-12-03 notes, Task R3, the manager's rulings, for Pavel, none confirmed); engine call 428 (overrides calls-wave7.md "The review list" 3, where ignored lines left the review at once).
- **STAGE-09.2** (screen) An Ignore shows a toast "Ignored <n> line(s)" with Undo while that Ignore is still the last thing Undo would take back. Undo gives the lines back unticked, a hand tick on a waiting line included.
  Example: "Ignored 2 lines" with Undo; pressed, the two transfers are back in their group, unticked.
  Source: page call 72; engine calls 378 (may be controversial), 428 (may be controversial).
- **STAGE-09.3** (data) An ignored line keeps its other choices (decision, kept edit, combine, new merchant). Ticked again under Seen before, it imports as a transaction of its own: it adds to no row, and an ignored transfer pair comes back as an expense and an income.
  Example: an ignored pocket move, −50.00 € out of Revolut EUR and +50.00 € into Rainy day, is ticked again and imported: an expense of −50.00 € and an income of +50.00 € are created, not a transfer.
  Source: design §9.5 (2026-12-03 note); engine calls 429, 434; decisions retro (engine call 434, OK as built; Pavel: "Cannot imagine why I may choose to ignore a transfer like that, so it would make the data go out of balance.").
- **STAGE-09.4** (data) A pick of one of the user's rows for an ignored line is refused with a message that an ignored line adds to no row; the faithful way back to a pairing is Undo of the Ignore.
  Example: the user selects an ignored Lidl line and tries "Pick one of my rows…" with the 15:30 row: the pick is refused and nothing is staged.
  Source: rulings-wave8.md (the I1 ruling: words for an ignored line); engine call 418 (the words for a seen line that is not ignored); design §9.5 (2026-12-03 note quotes the seen-line words for this case; the build ruling outranks it).
- **STAGE-09.5** (data) An Ignore over lines already ignored records only the new ones. With no new ones it records nothing, shows no toast, and the earlier Ignore's Undo stays.
  Example: the user selects the two ignored test transfers and presses Ignore selected again: nothing is recorded, and "Ignored 2 lines" can still be undone.
  Source: engine call 435; page call 72.
- **STAGE-09.6** (data) Ignored lines do not count as waiting: with only they left there is no unfinished-import banner; a file whose lines are all imported or ignored reads "Imported <date>", one never imported with only ignored lines reads "Ignored", and a commit that wrote only ignores is headed "Ignored n line(s)".
  Example: after importing 140 lines and ignoring 3, the user leaves and comes back: no banner shows, and the file reads "Imported 28 Nov 2026".
  Source: page call 106; rulings-wave8.md (Ruling E, sensible).
- **STAGE-09.7** (data) The next Import selected takes ignored lines that are still unticked out of the review, and they stay recorded as ignored. The same bank line dropped again while its ignored line is still staged merges into it.
  Example: after the Ignore, the user imports the rest: the two ignored lines leave the review; dropping the same export again shows them under Seen before as "Ignored earlier".
  Source: engine calls 432, 433.

## STAGE-10 Throw the review away
The user drops the whole review without recording anything, for instance after dropping the wrong file.
Where: the Import page, the review's header (on a phone, the bar's ⋯ menu)

- **STAGE-10.1** (data) "Discard" drops every staged line from the device without recording anything, so a later import offers those lines again. The files no Import has read leave the device with them; files already imported stay.
  Example: the user drops a wrong CSV beside an October CSV imported last week, then discards: the wrong file and its lines are gone, the October file stays under "Files on this device", and dropping the wrong file again offers all its lines again.
  Source: decisions R1.36 (OK on `call-skip-and-discard`); design §9.5, §12.1; engine planning call 18.
- **STAGE-10.2** (screen) Discard asks first: "Discard this review? Nothing is recorded, and a later import offers these lines again. The files not imported leave this device too; download any you have no other copy of first." The last sentence shows only while such a file is in the review; with ignored lines staged, it says "Your ignores stay recorded; a later import offers the other lines again."
  Example: with two ignored lines and one never-imported file in the review, the question says that file leaves the device and that the ignores stay recorded.
  Source: design §9.5 (the confirmation says these files leave the device); page plan Task P4; page call 110.
- **STAGE-10.3** (data) Discard keeps the record of the last Import, so that Import can still be undone after the rest of the review is discarded.
  Example: the user presses Save now on the nahkauf line, then discards the rest of the review while the toast still shows: the toast's Undo still takes the nahkauf transaction back.
  Source: engine call 15 (confirmed by Pavel, 2026-12-01; progress.md: "Discard keeps Undo"); docs/import-map.md ("Discard keeps the record"); page call 50 (the toast's Undo lasts while that Import is the last one).
- **STAGE-10.4** (data) Discard clears every "changed since you looked" and "not imported" mark.
  Example: a held-back line marked "Changed since you looked" is discarded; dropping its file again shows the line without the mark.
  Source: engine call 404; calls-wave7.md "After a partly imported file" 5.

## STAGE-11 Come back to an unfinished import
The user leaves the Import page, reloads or closes the tab in the middle of a review, and comes back later to finish it.
Where: the Import page's start screen and the review (phone and PC)

- **STAGE-11.1** (data) The review in progress (its files, answers, ticks, decisions and kept edits) is kept on this device and survives a reload or a closed tab; nothing of it reaches the app's synced data before Import.
  Example: the user ticks 5 waiting lines, keeps an edit on one and decides another, then closes the tab; reopened, the review shows the same 5 ticks, the edit and the decision.
  Source: decisions 2.1 (Pavel: "it'll be nice to have the data temporarily stored on the device"); design §6.3 (Pavel: "Yup, please 2a. Maybe a second in-memory sqlite database?"), §5 step 4, §17 "Storage and review" (confirmed in round 1); page-constraints.md (Review Focus 1).
- **STAGE-11.2** (sync) The review in progress and its files are never synced, uploaded or merged: another device sees none of it, and no sync upload carries a staged file.
  Example: the user stages a November statement on the PC; after a sync, the phone's Import page shows no review and no banner.
  Source: design §6.3 (Pavel, 2026-11-29: staged files never leave the device), §12.1; CLAUDE.md "Per-device state".
- **STAGE-11.3** (screen) While a staged line waits, the Import page opens on a banner, "An import is not finished" / "<n> lines from <period> still wait for you.", with "Continue the review". It counts every staged line not recorded as ignored, not only those under Waits for you, and its period runs from their first day to their last, with the year of its end.
  Example: 51 lines of 1–28 Nov remain after a partial Import, 3 of them ignored: the banner says "48 lines from 1 Nov – 28 Nov 2026 still wait for you." (51 − 3 = 48).
  Source: page plan Task P2 (the resume banner); page calls 7, 32, 106 (106 overrides 7 for ignored lines).
- **STAGE-11.4** (screen) With no staged line waiting, as with an unrecognised file alone, no banner shows; "Files on this device", open on the start screen, names the file and offers Remove.
  Example: the user dropped only notes.txt and left; coming back, there is no banner, and Files on this device lists notes.txt with Remove.
  Source: page call 116; final-review-1.md (M3); final-review-2.md (M3, addressed).
- **STAGE-11.7** (data) A line held back as changed since the user looked stays unticked after a reload, but its mark is gone. Otherwise a mark stays while the line is staged: a tick does not clear it, a later commit drops only the marks of the lines it takes out, and a line held back twice carries one mark.
  Example: a line held back and then a reload: it is unticked, without "Changed since you looked". Without a reload, ticking it keeps the mark until an Import takes the line out.
  Source: engine calls 402, 404 (overrides engine calls 311 and 329, where dismissing the result cleared the marks), 405. See also STMT-03.11 and STMT-03.13 for the kept answers.
- **STAGE-11.8** (data) The review's storage on the device opens only when the Import page opens, never at the app's start or on another page.
  Example: opening the app on Transactions, then Settings, creates no import storage; opening the Import page creates it, before any drop.
  Source: page call 113; rulings-wave8.md (the staging database opening with the Import page); CLAUDE.md "Per-device state".

## STAGE-12 Work on one import in two tabs at once
The Import page is open in two tabs, or in the installed app beside a browser tab, over the same review on one device; what one does must never be erased or duplicated by the other.
Where: the Import page in two tabs or windows of one device

- **STAGE-12.1** (data) [retired 2026-12-13: replaced by STAGE-12.11; MTKR-288 took "Apply to others" out of the dialog] A choice made in one tab (a tick, a kept edit, a decision, an account, a new merchant, a Combine, Apply to others) is written onto the choice as stored now, so it never erases what the other tab stored for that line.
  Example: tab A picks the user's 15:30 row for a Lidl line; tab B, not reloaded, unticks and ticks the same line: the pick stays stored.
  Source: engine call 440; docs/import-map.md (`updateChoices`); final-review-1.md (I1, probe P3e); final-review-2.md (I1 part 2, addressed).
- **STAGE-12.2** (data) Every commit (Import selected, Import all as is, Ignore selected, Save now) builds the review again from what is stored now. A line whose proposal or choices the other tab changed since this tab showed it is held back once as changed since you looked, even when its proposal is the same, and the user ticks it again.
  Example: tab A stages a pick; tab B presses Import selected with the line ticked: the line is held back with the mark; ticked again, it goes in as the pick, and no second row appears.
  Source: engine call 439; final-review-2.md (probe P3d; the second departure accepted).
- **STAGE-12.3** (screen) A Save now never overrides what the other tab did. A line no longer in the review is refused with "This line is no longer in the review."; a line that changed since the dialog opened is refused with "Not saved: this line changed since you opened it.", or, when the dialog carries an edit, "Kept for import, but not saved: this line changed since you opened it.", and the edit stays kept.
  Example: tab A imports a Lidl line; tab B's dialog still open on it presses Save now: "This line is no longer in the review.", and one transaction exists.
  Source: design §9.5 (2026-12-09 note, R4 and R5, the manager's rulings, for Pavel, none confirmed); engine calls 420, 438; final-review-2.md (probes P2, P3, P3b, P3c; the first departure accepted).
- **STAGE-12.4** (data) After "Not saved: this line changed since you opened it.", a second Save now from the same dialog imports the line as the review now proposes it: a pick the other tab made stands, and no duplicate is made.
  Example: tab A picked the 15:30 row for a Lidl line; tab B's first Save now is refused, its second adds the bank's data to the 15:30 row.
  Source: final-review-4.md (Round 1, "Note, not in this diff": optional; a page could pass the opening's proposal instead).
- **STAGE-12.5** (screen) A Keep for import or Save now whose line the other tab combined or split since the dialog opened is refused with "Not kept: this line was combined or split since you opened it." and keeps nothing. The grouping is the one the dialog opened on, so every further press from that dialog is refused too, until the line is opened again.
  Example: tab A combines the −12.40 € and −6.10 € Lidl lines; tab B's dialog, opened on the −12.40 € line, presses Keep for import twice and then Save now: all three are refused, and A's Import writes one transaction of −18.50 €.
  Source: design §9.5 (2026-12-09 note); engine calls 442, 447; final-review-4.md (m1 and Round 1, addressed).
- **STAGE-12.6** (data) Ignore selected in a stale tab never records again a line the other tab imported: it builds the review again and records nothing for that line.
  Example: tab A imports a Lidl line; tab B, with the line still ticked, presses Ignore selected: nothing is recorded, no toast shows, and the Lidl transaction stays linked to its line.
  Source: engine call 439; final-review-1.md (probe P1); final-review-2.md (P1: "B's Ignore resolves null and the record stays `joined`").
- **STAGE-12.7** (data) Undo never takes back another Import than its own: it is refused once another Import went in after it, and its step on the review restores lines only while the record is still the one it undid.
  Example: tab A imports; tab B then Save nows a line; tab A's "Undo this import" is refused with "This import can no longer be undone: only the last import can, and another went in after it."
  Source: engine calls 380, 386.
- **STAGE-12.8** (data) When two tabs answer two parts of one file's account question, one answer is lost and that part is asked again; staged rules are kept.
  Example: Tab A answers the file's Current part with Revolut EUR; tab B, not reloaded, answers its Deposit part with Rainy day: one answer is gone and its part is asked again, with no explanation.
  Source: engine call 440 ("a part answer still reads the file as the tab holds it"); final-review-2.md (the implementer's concerns: "fine to defer"). app (2026-12-10): `src/stores/importReview.ts` (answerPart reads the file as the tab holds it).
- **STAGE-12.9** (screen) Keep for import from a stale tab on a line the other tab already imported closes the dialog as if the edit was kept: nothing is kept and nothing is said.
  Example: Tab A imports the nahkauf line; tab B's dialog on it sets Groceries and presses Keep for import: the dialog closes, no edit exists anywhere and no message shows.
  Source: final-review-2.md (the implementer's concerns: "Fix if wanted … Fine to defer"); design §9.5 (2026-12-09 note), closest. app (2026-12-10): `src/stores/importReview.ts:1706-1735`.
- **STAGE-12.10** (data) A row decision on a line that is now under Seen before, and whose proposal there is not an add to that row, is refused, so a stale tab can never make Import create a duplicate beside the picked row. For a line seen before that the user did not ignore, the refusal reads "A line seen before adds to no row: import it again as a transaction of its own."
  Example: tab B still shows a Lidl line as waiting after tab A imported it; in tab B the user picks the 15:30 row for it: the pick is checked against the stored review, refused with that sentence, and no second transaction appears beside the 15:30 row.
  Source: engine calls 416, 418, 437; progress.md (R3's review, I1: a Seen before pick made Import create a duplicate, "reachable via P4's bar and a stale tab").
- **STAGE-12.11** (data) A choice made in one tab (a tick, a kept edit, a decision, an account, a new merchant, a Combine) is written onto the choice as stored now, so it never erases what the other tab stored for that line.
  Example: tab A picks the user's 15:30 row for a Lidl line; tab B, not reloaded, unticks and ticks the same line: the pick stays stored.
  Source: engine call 440; docs/import-map.md (`updateChoices`); final-review-1.md (I1, probe P3e); final-review-2.md (I1 part 2, addressed); MTKR-288 (STAGE-12.1 without "Apply to others").

## STAGE-13 See what the import did
Right after Import the user reads what happened, jumps to the new rows, or goes back to the lines that still wait.
Where: the Import page, the result (phone and PC)

- **STAGE-13.1** (screen) The result says "Imported <lines> lines from <files> files", then one line per outcome: new transactions, transfers between the user's own accounts, rows the user typed that got the bank's data, pending rows updated, ignored, not imported again, still waiting. A count of one is worded in the singular, and an outcome of zero is left out.
  Example: "Imported 92 lines from 1 file", then "3 new transactions", the line about 88 rows that got the bank's data and "1 pending row updated" (3 + 88 + 1 = 92); no "ignored" line, since none was.
  Source: design §12 ("After Import"); page plan Task P7; page call 51.
- **STAGE-13.2** (screen) The line about rows the user typed says, in the past tense, what changed on them (on how many the total, only the parts, or the time changed, counted as STAGE-01.8 counts), and says "nothing of yours changed" only when nothing did.
  Example: of 88 rows that got the bank's data, 2 had their total raised by the fee and 1 its time moved to another hour: the result says so and does not say "nothing of yours changed".
  Source: design §9.3 (engine call 343, 2026-12-09); engine calls 454, 460 (they override page plan Task P7's fixed "nothing of yours changed").
- **STAGE-13.3** (calc) In the result, a pair that adds to one of the user's two-sided transfers counts as an add; a lone first leg given its other side counts among the transfers between the user's own accounts.
  Example: the two legs that add to the user's typed transfer from Revolut EUR to Joint EUR count once among the rows that got the bank's data; a Joint EUR line that turns last month's lone expense into a transfer counts among the transfers.
  Source: design §9.3; engine call 460.
- **STAGE-13.4** (screen) "Show these <n> in Transactions" opens the Transactions list filtered to this Import (the chip it shows is TXLIST's); n counts the transactions created, paired, added to and completed, not lines, and the Button is hidden at 0.
  Example: 3 created, 0 pairs, 88 added to, 1 completed: "Show these 92 in Transactions" (3 + 0 + 88 + 1 = 92).
  Source: page plan Task P7; page call 51; CLAUDE.md "Workflow" (`importedAt`). See also TXLIST-14.1.
- **STAGE-13.5** (screen) The result offers "Review the <n> that wait" (back to the review) and "Import more files"; the lines still waiting, listed under the balance table, open in the imported line's dialog.
  Example: "Review the 5 that wait" shows the review with its 5 waiting lines; clicking one of them under the balance table opens "Edit imported line".
  Source: page plan Task P7; engine planning call 17 (confirmed by Pavel, 2026-11-29).

## STAGE-14 Check the statement's balances against mine
Before and after Import, the user compares what the statement says each account holds with what the app holds, and sees which rows and lines explain a difference.
Where: the Import page, the review's header and the result's "Balances against the statement" (phone and PC)

- **STAGE-14.1** (screen) [retired 2026-12-13: replaced by STAGE-07.6; MTKR-290: the balance line names the files instead of "the file"] Before Import, the review's header compares each balance group's running balance in the file with the app's balance at the same moment: "<accounts>: the file continues your balance of <the day before the first line>" when they agree, "differs by <d> (the statement starts from <s>, your balance is <a>)" when not.
  Example: the statement starts from 1,240.00 € and the app holds 1,227.60 € on 31 Oct: "differs by 12.40 € (the statement starts from 1,240.00 €, your balance is 1,227.60 €)" (1,240.00 − 1,227.60 = 12.40). With 1,240.00 € in the app: "Revolut EUR: the file continues your balance of 31 Oct".
  Source: design §11.2 ("Balances are compared twice", confirmed on the review page), §17; page call 81 (may be controversial).
- **STAGE-14.2** (screen) After Import, "Balances against the statement" shows one row per balance group, the app's balance beside the statement's last printed balance: "✓ matches", or "differs by <d>: <n> lines still wait for you" (a count, not a sum). A balance held in two currencies says "in different currencies, not compared" and claims no difference.
  Example: the app holds 1,302.60 €, the statement ends at 1,320.00 €, and 2 lines wait: "differs by 17.40 €: 2 lines still wait for you" (1,320.00 − 1,302.60 = 17.40).
  Source: design §11.2; page plan Task P7; page call 54.
- **STAGE-14.3** (screen) Under each row, for that account and the statement's period, the result lists "Your rows no bank line matched" (each opening in the transaction dialog), "Lines still waiting" (each opening the imported line's dialog, its amount shown with the fee as in the review) and "Lines you ignored" (each with its text, day and amount).
  Example: a cash withdrawal of 50.00 € the user typed on 14 Nov with no bank line shows under "Your rows no bank line matched"; an ignored test transfer shows its text, 3 Nov and 0.01 €.
  Source: decisions R2.18 and "Claude's readings, confirmed in chat" C7 (Pavel: "I'd like to see if there were any transactions that didn't match the bank statement, and which ones were they, yeah."); design §11.2; engine planning call 17 (confirmed by Pavel, 2026-11-29); page call 108.
- **STAGE-14.4** (data) A difference is information only: it never blocks the Import or takes any of it back.
  Example: Revolut EUR differs by 17.40 €; the 92 lines are imported all the same, and the waiting lines can still be imported afterwards.
  Source: design §11.2 ("A difference is information, never a reason to block the import"), §17 "Transfers and accounts".
- **STAGE-14.5** (data) How balances are checked is declared by each statement format: one running balance per line, one shared by a product's pockets, a per-pocket statement, or none. Comparing pockets as one sum belongs to the Revolut format alone, and no other format inherits it.
  Example: Revolut's Rainy day and Holiday pockets are compared as one sum, "Rainy day + Holiday: differs by 12.40 €"; a format that declares no running balance gets no balance row.
  Source: decisions R1.40 (Pavel: "That's a revolut-specific logic, but yeah. Make sure other import parsers don't accidentally inherit it."); design §11.2.
- **STAGE-14.6** (screen) Ignored lines still staged from an earlier file count in a later Import's balance check: they repeat the "differs by" note and the result's balance row. Whether they should was put to Pavel and has no answer in the records, so the built behaviour stands (listed under "Declined or undecided").
  Example: two October lines were ignored and are still staged; after the November Import, the Revolut EUR row repeats its "differs by" note because of them, although nothing about them changed.
  Source: handover-3.md §2 (question 2 for Pavel, unanswered); progress.md (P11c, "minor (deferred)").

## STAGE-15 Turn starting money counted twice into a correction
History imported from before the income that entered an account's starting money counts that money twice; the result names that income and offers to turn it into a balance correction.
Where: the Import page, the result's balance table (phone and PC)

- **STAGE-15.1** (screen) When an account's balance differs from the statement's after Import, the result may name a possible cause: an income in the statement's period that no import line made or added to and that equals the difference, worded "This income may be your starting money counted twice, or a row recorded differently:" with a link that opens it. It never says the row is wrong.
  Example: Revolut EUR: the app holds 1,820.00 €, the statement 1,320.00 €, a difference of 500.00 €; the income "Opening" of 500.00 € on 3 Mar, typed by the user, is named with a link.
  Source: decisions Q1, R1.41 (Pavel: "it also may be just me recording stuff incorrectly"), R2.18; design §11.2; page plan Task P7; page planning call 6.
- **STAGE-15.2** (screen) Beside it, "Turn into a correction" (outlined) asks first: "Turn the income of <amount> on <day> into a balance correction? The income goes, and <account> is set to <amount> at that moment."
  Example: "Turn the income of 500.00 € on 3 Mar into a balance correction? The income goes, and Revolut EUR is set to 500.00 € at that moment."
  Source: decisions R2.18 (OK on the proposal: offer to turn that income into a correction); design §11.2; page plan Task P13; page call 56.
- **STAGE-15.3** (data) Confirmed, the income is deleted and a correction holding the income's own amount is put at its moment, with its note; its category, merchant, tags and date override are dropped. The amount is the income's, not the running balance after it, so history imported below it is not counted into the opening amount.
  Example: Jan–Feb history adds +500.00 € before the 3 Mar income of 500.00 €, and March onward adds +820.00 € (500 + 500 + 820 = 1,820.00 before). After the conversion the correction holds 500.00 € on 3 Mar, not 1,000.00 €, and Revolut EUR ends at 1,320.00 € (500 + 820), as the statement says.
  Source: decisions Q1 (Pavel: "It will set money to a specific amount at a given time. This way, we'll be able to not count starting money twice"); balance-corrections-design §8, "Calls made" (For the import); page call 56; TASKS Done "Balance corrections" (For the import).
- **STAGE-15.4** (screen) After the conversion the balance check is worked out again and the row shows its new difference; if the conversion landed but the check could not be repeated, the page says so.
  Example: after converting the 500.00 € income, the Revolut EUR row reads "✓ matches".
  Source: page plan Task P13; page call 58; CLAUDE.md Requirements "Balance corrections" (`recheckBalances`).
- **STAGE-15.5** (data) The Button shows only when the income row could be read. A row that is no longer a live income is refused with "This row is no longer an income, so it was not turned into a correction.", and nothing changes.
  Example: the user deleted the "Opening" income in another tab; Turn into a correction then shows the refusal beside the Button, and no correction is made.
  Source: page call 58; balance-corrections-design §8 ("It refuses anything but a live income"); CLAUDE.md Requirements "Balance corrections".
- **STAGE-15.6** (data) Undo of the Import stays offered after a conversion and takes back exactly what the Import did, leaving the correction in place, since the Import's record never names that income.
  Example: after the conversion the user presses "Undo this import": the imported Jan–Mar transactions go, and the 500.00 € correction on 3 Mar stays.
  Source: page call 57; CLAUDE.md Requirements "Balance corrections" ("the Import's Undo record never names that income, so Undo stays offered and leaves the correction").

## STAGE-16 Take back an import
The user changes their mind right after an Import, a Save now or an Ignore, and takes it back exactly.
Where: the Import page: the result's "Undo this import" and the Save now and Ignore toasts (phone and PC)

- **STAGE-16.1** (data) Undo takes back exactly what that Import did: it removes the transactions it created, takes off what it added to rows (the fields its lines wrote), brings back a transaction it deleted (an accepted revert) with every field, restores the pending rows it replaced, deletes again a row it revived, forgets its lines in the table of lines and puts them back into the review, which the page then shows.
  Example: an Import created 3 transactions, added the bank's seconds and merchants to 88 rows and completed a pending row from −9.80 € to −9.95 €: after Undo the 3 are gone, the 88 rows read as typed, the pending row is −9.80 € and pending again, and the 92 lines are back in the review.
  Source: decisions Q2 (Pick: Build it); design §9.6; engine calls 369, 370, 371, 372.
- **STAGE-16.2** (data) Undo is offered only while nothing has changed those rows since: every row the Import created or changed is live and unchanged, every row it deleted is still deleted, and every line it recorded is unchanged. Once one is edited, or a tag merge made on this device rewrites one, the Button is gone and a sentence says why.
  Example: the user edits one of the 3 new transactions on the Transactions page; back on the result, "Undo this import" is gone and a sentence says why.
  Source: design §9.6; engine calls 374, 376, 381, 382; page plan Task P7.
- **STAGE-16.3** (sync) A sync that changes those rows blocks Undo the same way, while a tag merge made on another device and brought by sync does not, and what Undo writes back follows that merge.
  Example: the phone edits one imported transaction and syncs: on the PC, Undo is gone. The phone instead merges the tag Supermarket into Groceries and syncs: the PC can still undo, and the rows it restores name Groceries.
  Source: design §9.6 ("once one is edited, or a sync brings changes, the button is gone"); engine calls 374, 375, 381 (they refine the design: judged row by row).
- **STAGE-16.4** (data) Only the last Import can be undone: Undo is addressed to its own Import and refused once another went in after it, with "This import can no longer be undone: only the last import can, and another went in after it." An Import refused at its very first batch leaves the earlier Import undoable.
  Example: an Import of 92 lines, then Save now on one more line: the result's Undo now refuses with that sentence, while the Save now toast's Undo works.
  Source: engine calls 368, 386 (the words may be controversial), 391; calls-wave6-night.md 15.
- **STAGE-16.5** (screen) Next to Undo the result says "Undo takes back what this import did to your transactions. Rules and tags it made stay." When the record is gone it says "This import can no longer be undone: its record is gone."; when part of the Import could not be kept for Undo it says "This import cannot be undone: part of what it did could not be kept for Undo.", and such an Import is never undone.
  Example: an Import whose second batch could not be kept for Undo shows "This import cannot be undone: part of what it did could not be kept for Undo." and no Undo Button.
  Source: page call 53; engine calls 387 (the words may be controversial), 388.
- **STAGE-16.6** (data) The rules and tags an Import made stay after Undo (the one-time answers, the account question's answers, a merchant the user asked for), and an undone Import stays in the decision log as a pairing the user took back.
  Example: Undo of an Import that created the merchant Kiosk Ali and the rule "Fees → Bank fees" leaves both; the lines' decision records are marked undone, and importing them again adds new records after them.
  Source: design §6.1, §9.6; engine calls 370, 371, 373 (for Pavel, the manager's ruling); engine planning call 8; calls-wave6-night.md 14; "To sort" dropped from the list by MTKR-291.
- **STAGE-16.7** (data) Undo gives the review back what the Import changed in it: a file it marked imported with no line left goes back into the review, the answers kept from that Import go back to what they were, and the marks of lines it does not put back stay. A line of a file removed since the Import does not come back; dropping the file again stages it again.
  Example: the user imports a CSV whole, removes it from Files on this device, then undoes: the transactions go, but its lines are not in the review until the CSV is dropped again.
  Source: engine calls 12, 385, 398, 404.
- **STAGE-16.8** (screen) A refused or failed Undo says "Nothing was undone: <reason>" once and changes nothing. If only putting the lines back into the review fails, the Import stays undone, and the page says the lines could not be put back and that dropping the files again brings them back.
  Example: Undo pressed after another tab edited one of the new rows: "Nothing was undone: …" shows once, and the 3 transactions stay.
  Source: engine calls 383, 384; page calls 61, 117; final-review-2.md (M1, addressed).
- **STAGE-16.9** (data) A record naming a row the app's database no longer holds (the database was replaced since) is not offered for Undo; pressed anyway, Undo refuses and undoes nothing.
  Example: after the database is replaced from the remote, the result's Undo is not offered; a stale toast's Undo refuses with "Transaction <id> not found".
  Source: engine call 377; calls-wave7.md "Import, its result and Undo" 8.
- **STAGE-16.10** (data) An Import (Import selected, Import all as is) that fails after some of its batches went in (a later batch refused in the app's database) offers its Undo beside its error, saying "Imported N of M lines" (the action bar's error beside it then says only why and that the rest stay in the review, so the counts are said once; an error that also tells of lines stuck in the review keeps its full words, and after a reload the bar says nothing, as the error is not kept), for as long as it is the Import Undo takes: a retry that writes nothing (every line it picked was held back as changed since, lines seen before staged or not) leaves it so (STAGE-16.4) and the Undo stays, and the counts and the Undo outlast a reload. A later commit that writes, its Undo, or Discard ends it. Undo takes back the batches written and puts their lines back into the review. One that wrote nothing says "Nothing was imported: <reason>" and offers no Undo. One whose record could not be kept whole says why it cannot be undone instead (STAGE-16.5).
  Example: 302 lines in 2 batches; the second is refused in the app's database: above the action bar's error "151 lines of 302 were imported; …", the page says "Imported 151 of 302 lines" with "Undo this import"; Import selected pressed again with the disk still full says "Nothing was imported: …" and the "Imported 151 of 302 lines" Undo stays; pressed, the 151 transactions are gone and the 302 lines are in the review again.
  Source: engine call 389; page call 52 (may be controversial); page plan Task P7 route (2026-12-03: "Offer Undo beside a failed Import's error when the batches that were written have the stamp"); stories-build-design §2.6 (2026-12-10; call). app (2026-12-10): `src/stores/importReview.ts:654` (`lastFailure`, kept in staging as `failed_import`), `:1491` (set or cleared by a commit that writes); `src/views/ImportView.vue:359` (`failedImport`), `:480` (`data-failed-import`).

## STAGE-17 See and change what the import remembers
The user looks over the rules the import keeps (which account a file part is, fixed texts, cards, cash accounts, fee and tax categories), and changes or removes one.
Where: the Import page's start screen, the folded "Rules" section under "Imported so far" (phone and PC)

- **STAGE-17.1** (screen) The Rules section lists each live rule in words: a file part's account, a part left out, a text's merchant and category, a card or IBAN as one of the user's accounts, the cash account per currency, the fee and tax categories, an external card's account. Each has Edit and Delete.
  Example: "Revolut CSV · Current · EUR → Revolut EUR", ""REWE.de" on Revolut EUR → Rewe · Food › Groceries", "Card ****5678 → idbank AMD", "ATM withdrawals in EUR → Cash EUR", "Fees → Bank fees".
  Source: decisions 4.2 (Pavel: "I suppose we should store and sync import-related mappings (from text+context to our own entities) separately."); design §6.2 ("editing and deleting them needs a small list on the Import page"); page plan Task P8. See also MATCH-18.1 and MATCH-18.3 for how a rule ranks.
- **STAGE-17.2** (data) Editing a rule changes only its outcome, never what it matches; a part rule's changed answer saves the new rule and removes the old one; a text rule's other account cannot be cleared in the dialog once set.
  Example: editing ""REWE.de" on Revolut EUR → Rewe · Food › Groceries" can change Groceries to Household, but not the text "REWE.de".
  Source: page calls 13, 14, 17 (may be controversial).
- **STAGE-17.3** (sync) A rule saved, edited or removed in the list takes effect at once, outside any Import, and syncs like the app's other data. Delete offers Undo for 10 seconds, which saves the rule again.
  Example: the user deletes "Fees → Bank fees" and presses Undo within 10 s: the rule is back; without Undo, the phone stops using it after its next sync.
  Source: design §6.2 (`import_rules`, synced); engine call 314; page call 19.
- **STAGE-17.4** (data) "Add a card or IBAN" makes a masked card or an IBAN one of the user's accounts. It is stored without spaces, an IBAN in capitals and shown in groups of four; a card must be asterisks followed by 2 to 8 digits.
  Example: "de12 3456 7890 1234 5678 90" is stored as "DE12345678901234567890" and shown as "DE12 3456 7890 1234 5678 90"; "****5678 → idbank AMD" is accepted; "5678" alone is refused.
  Source: page planning call 3 (confirmed by Pavel, 2026-11-29); page call 16.
- **STAGE-17.5** (screen) A text rule shows its sign as "(income)" or "(expense)" and leaves out its line kind; a rule naming a deleted or unknown tag or account reads "an unknown tag" or "an unknown account".
  Example: a rule for expenses with the text "PAYPAL *SPOTIFY" reads ""PAYPAL *SPOTIFY" (expense) → Spotify · Subscriptions"; once Subscriptions is deleted, "… → Spotify · an unknown tag".
  Source: page calls 15 (may be controversial), 18.

## STAGE-19 See later why the app paired what it paired
The user wants to tune the matching one day; for that every decision is kept, with what the app proposed and what was chosen.
Where: not on a page yet (the records sync with the lines)

- **STAGE-19.1** (data) Every recorded line keeps a decision record, synced with it: what the app proposed (the outcome, each candidate row with its score and reasons, the rule or examples behind each guess), what was chosen, by the app or by the user, and when. There is no screen for it yet.
  Example: after Import, the line that added to the user's Edeka row has a record naming that row, its score and its reasons, chosen by the app.
  Source: review page R1.9 (Pavel: "Can we store a history of these decisions to make a better UX with heuristics?"), R1.11 (Pavel: "please make sure that we have a way to look back in time and see which decisions were correct, and which were not."); context page R2.9 (Pavel: "Great, thanks!"); import-design §6.1. See also MATCH-01.4 and MATCH-19.4 for the numbers the matching works with.
- **STAGE-19.2** (data) For a line the user decided, the record's proposal is what the review proposes without his decisions, so a pick never logs the picked row as the app's proposal. The chooser is the user for Ignore, for a line he decided and for a waiting or seen-before line that goes in because he ticked it; it is the app for a line that went in by its default.
  Example: the user picked a row three days away for a line the app proposed as new: the record says proposed "new", chosen "add to that row", by the user.
  Source: engine calls 243 (confirmed by Pavel, 2026-12-01: "Other calls are ok."), 244; import-design §6.1 ("A pair Pavel makes by hand … is recorded as chosen by him").
- **STAGE-19.3** (data) A line's decision records are all kept, newest last, so an import that is undone and imported again shows both, the undone one marked as taken back.
  Example: the user imports March, undoes it and imports it again: each line's log holds the first decision marked undone, then the second.
  Source: engine planning call 8; import-design §6.1, §9.6; engine calls 370, 371.

## STAGE-20 Keep the page responsive on a big import
The user imports a statement of thousands of lines; while the import reads and decides them the page must stay alive, not freeze for most of a second.
Where: the Import page

- **STAGE-20.1** (data) The import's work over every line, reading what each line needs and building the review, gives the main thread back between chunks of lines, so no stretch of it holds the thread for long however many lines the files hold; the review it builds is the same.
  Example: a statement of 600 lines is dropped: the store hands the thread back several times while it reads and builds, and the review holds all 600 lines as it would without the yields.
  Source: MTKR-190 (measured: gaps of up to about 830 ms during a 5,000-line import).

## STAGE-21 Fold a long list of waiting lines
Where: the Import result's "Balances against the statement", under "Lines still waiting"

- **STAGE-21.1** (screen) Each "Lines still waiting" list folds at once, with no animation, from a Button at its start (in its header) or one at its end (after its last row); folding from the end scrolls the list's header into view. A folded list keeps its header and its count and renders none of its rows. The fold is a per-device view preference, kept across reloads (the layout store, key `import.collapsedWaitingLists`, by the list's accounts).
  Example: 3,721 lines wait on Revolut EUR; the user presses Collapse at the end of the list: the rows go, the header "Lines still waiting (3721)" is at the top of the view, and its button now reads Expand.
  Source: MTKR-307 (Pavel, 2026-12-14: "Please make 'Lines still waiting' instantly collapsible from the both start and end of each list.").

## Decided, not built yet

- A screen to look back at the decision log and see which pairings were right (the data is collected from the first version). Source: decisions R1.9, R1.11 (Pavel: "make sure that we have a way to look back in time and see which decisions were correct"); design §2 (Non-goals: "No screen for analysing the decision log; the data is collected now").
- Receipts (several photos of one receipt, the items sorted into categories, adjusted in a dialog before a transaction is created) and pasted screenshots; per README "Naming an area", receipts reviewed on this page would add to STAGE, a receipt flow of its own would be a new area. Source: decisions 1.1, 2.1 (Pavel: "The cheque must offer a UI dialog to adjust what was recognized by OCR"); design §15; TASKS To Do "Import" (Later).

## Declined or undecided

- Whether Import all as is should take a line that Keep for import ticked while its category is still To sort (STAGE-08.6; page call 42, stands unanswered). Source: page call 42; decisions R1.30. Settled by MTKR-291 (2026-12-15): "To sort" is gone, and such a line waits (STAGE-08.19).
- Whether ignored lines staged from an earlier file should count in a later balance check (STAGE-14.6). Source: handover-3.md §2, question 2.
- Whether one Save now or Ignore selected should make permanent the rules staged for other lines (STAGE-08.16 describes what happens). Source: final-review-1.md "Declined to judge".
- Whether the decision log should credit Pavel for a group whose kept edit no longer applies while its Combine stands. Source: final-review-4.md "Declined to judge".
- A hint on a line whose kept edit was made for the line alone and stopped applying once it paired (STAGE-06.5): optional, for Pavel. Source: final-review-4.md (d).
- A way to create a category from the one-time questions' pickers (STAGE-07.4): it needs a store change "if Pavel wants it". Source: page calls 34, 109.
- Grouping several bank lines into one row automatically: Pavel wondered ("Or maybe add a mode to group several bank payments into one row, after all? Hmm."); the call kept it manual only (STAGE-05.4). Source: decisions R2.4 and "Claude's readings, confirmed in chat" C8; design §9.8.

## Gaps and conflicts


## Boundary notes

