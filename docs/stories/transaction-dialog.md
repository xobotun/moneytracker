# Transaction dialog: stories

Prefix: TXN
Mined: 2026-12-09 at commit a5e2a9e, from the docs only; not yet checked against the app.
Sources: docs/plans/2026-11-01-transaction-dialog-design.md (§1 to §11, "Rulings on UX round 1", §12 "As built" with its "Rulings made during the build"); docs/plans/2026-11-01-transaction-dialog-ux-changes.md (UX1 to UX19); docs/plans/2026-11-01-transaction-dialog-plan.md (the plan's calls per task); docs/plans/2026-10-26-category-vs-tag-decisions.md (§2.2, §2.3, §2.4, §2.6, §2.7, §2.8); docs/plans/2026-10-25-exchange-rates-decisions.md ("Transactions": the form pre-fills); docs/plans/2026-11-28-import-decisions.md (engine call 188); docs/import-map.md ("Rows with a date only"); TASKS.md Done "Transaction dialog", "Places, journeys, renames and link dropdowns", "Archive", and To Do "Transaction dialog" items; CLAUDE.md "UI rules", "Tags" (a transaction's categories), "SQLite Conventions" (`transaction_at_source`); REQUIREMENTS.md "Transactions", "Currency & Exchange Rates".

## TXN-01 Record a purchase at the till
The user has just paid in a shop, on the phone or the PC, and wants it recorded in a few seconds: open, type the amount, Save, with the place, merchant and category filled in from the phone's position.
Where: the Transactions page, the new-expense dialog (phone and PC)

- **TXN-01.1** (screen) A new expense opens with the cursor in the amount field; for a shop the app already knows, typing the amount and pressing Save is enough, and nothing else has to be touched.
  Example: the user opens a new expense inside the circle of the place "Rewe Alexanderplatz" (merchant Rewe, whose default category is Groceries), types 84.30 and presses Save: one expense of 84.30 € with the place Rewe Alexanderplatz, the merchant Rewe and the category Groceries is saved.
  Source: design §1, §2 (goals, anti-goals: "recording a purchase at a known place takes more than the amount and Save"), §6 ("The amount gets the focus when the dialog opens"); TASKS Done "Transaction dialog".
- **TXN-01.2** (data) In a new expense the place comes from the phone's position, the merchant from the place's merchant, and the category from the merchant's default category; each is filled in only while the tag it comes from is live and not archived.
  Example: the place Rewe Alexanderplatz is linked to the merchant Rewe, and Rewe's default category is Groceries: all three show. If Rewe is archived, the merchant and the category stay empty.
  Source: design §6.4, §6.7; plan Task 4 ("filling in is offering": live and not archived only); category-vs-tag-decisions §2.6.
- **TXN-01.3** (data) A pre-filled value follows its source until the user types that field: picking another place changes a merchant that is still derived, and a typed merchant brings its own default category while the category is still derived; a typed value is never changed by a pre-filled one.
  Example: the position matched "dm Alexa", so the merchant dm and the category Drugstore show faint. The user picks the place "Rewe Alexanderplatz": the merchant becomes Rewe and the category Groceries. Had the user typed the merchant dm first, picking the place would leave dm as typed.
  Source: design §6.4 ("Each follows its source until typed"); category-vs-tag-decisions §2.3, §2.6 (example); design §2 (anti-goal: a pre-filled value overwrites something typed).
- **TXN-01.4** (data) A late fix or a late rate fills in only what is still derived or empty: it never replaces a typed value.
  Example: the position fix arrives two seconds after the dialog opened, when the user has already typed the merchant "Lolita": the place is filled in, the merchant stays Lolita. A rate arriving while the second amount is typed leaves that amount as typed.
  Source: design §6.2, §6.7 ("The position arrives in its own time: it fills in only what is still derived or empty"); design §2 (anti-goals).
- **TXN-01.5** (data) [gap] Whether a late position may fill in a place or merchant the user cleared on purpose is not recorded. The rules say both "clearing a field counts as typing: the user chose none" and "a late fix fills in what is still derived or empty".
  Example: the user opens a new expense, the matched place shows faint, the user erases it, and then a second, better fix arrives: whether the place comes back is not in the records.
  Source: category-vs-tag-decisions §2.3 (clearing counts as typing); design §6.7 (the position fills in only what is derived or empty).
- **TXN-01.6** (data) Saving never waits for the network and nothing typed is lost to a scroll, a rate arriving or a sync; the dialog works offline, matching places, reading tags and saving included.
  Example: on a phone with no connection, the user records 12.50 € at a known place: the row is saved at once, and a second amount that needs a rate stays empty to be typed.
  Source: design §2 (anti-goals), §10 (constraints: nothing awaits the network inside a database transaction).
- **TXN-01.7** (calc) A saved expense changes the account's balance at once, in the same database write as the row.
  Example: Revolut EUR holds 500.00 €; the user saves an expense of 84.30 €: the Accounts page shows 415.70 €.
  Source: design §4 ("After Save"); CLAUDE.md "Cached (derived) columns" (rebuilt on every transaction write).
- **TXN-01.8** (screen) After Save the dialog closes and the Transactions list shows the row without moving the reader's place; at today's opening position a row dated today is in view.
  Example: the list is at its opening position and the user saves an expense dated today: it shows under Today's header. With the list scrolled to September, the rows in view stay where they were.
  Source: design §4 ("After Save"), §12 "The list after a write"; transactions-list rules are TXLIST's.

## TXN-02 Open and close the dialog
The user opens the dialog to add or edit a transaction, by touch or keyboard, and leaves it without losing typed work by accident.
Where: the Transactions page (phone and PC)

- **TXN-02.1** (screen) The dialog opens from the phone's floating round button (a new expense), from the PC's "Add" button (a new expense, key N shown on it), from a tap or click on a row (an edit), and from the address.
  Example: on a PC, pressing N on the Transactions list opens a new expense and the Add button shows the key; on a phone the round button sits in the bottom corner above the bottom navigation.
  Source: design §4, UX17; plan Task 12; TASKS Done "Transaction dialog" (Opening it).
- **TXN-02.2** (screen) The dialog has an address: `?new=expense`, `?new=income`, `?new=transfer` or `?edit=<id>` on the Transactions page. The phone's Back closes it, and a reload reopens it.
  Example: with a new expense open on a phone, Back closes the dialog and stays on the list; reloading the page while the dialog is open shows it again.
  Source: design §4; TASKS Done "Transaction dialog" (Opening it: Back closes, a reload reopens).
- **TXN-02.3** (screen) The app's start leads to the Transactions page, and the web app has an Android shortcut "New expense" that opens a new expense straight away.
  Example: tapping the "New expense" shortcut on the home screen opens the app on Transactions with a new expense dialog.
  Source: design §4 (Pavel, 2026-11-01: "The app opens on Transactions"); plan Task 12 (manifest shortcut); TASKS Done "Transaction dialog".
- **TXN-02.4** (screen) Closing with changes, by the close button, Escape, Cancel, the phone's Back or a click outside the dialog on the PC, asks "Discard your changes?" first. In a new transaction only what the user typed counts as a change; pre-filled values do not. Closing a dialog with no change closes it at once.
  Example: a new expense with only the pre-filled account, now and place closes on Escape without a question; after the user types 5 in the amount, Escape asks "Discard your changes?"; confirming creates nothing.
  Source: design §4 ("Closing with changes"); budgets-ux-fixes §1.6 (shared question, as ACCT-03.9).
- **TXN-02.5** (data) In an edit, the dialog counts as changed only when saving would write something: retyping a value as it was is not a change.
  Example: the user opens a saved expense, changes the note and changes it back: Escape closes without the question.
  Source: plan Task 7 (`hasChanges`: edit → the patch is not empty).
- **TXN-02.6** (screen) A browser navigation to another page while something is typed asks "Discard your changes?" first; Discard closes the dialog and stays on Transactions, and does not go on to the page asked for.
  Example: the user has typed an amount and presses the browser's address change to the Tags page: the question shows; Discard leaves the user on Transactions, not on Tags.
  Source: design §12 "Rulings made during the build" (Saving and refusing: browser navigation); plan Task 12.
- **TXN-02.7** (screen) Switching the kind in a new dialog keeps what was typed and rewrites the address's `new=` without adding a history entry.
  Example: with `?new=expense` open and 12.50 typed, choosing Income shows `?new=income` with 12.50 still there, and Back leaves the dialog in one step.
  Source: plan Task 7 (a target that differs only in `kind` switches the draft), Task 12 (a kind switch `replace`s `new=`).
- **TXN-02.8** (screen) An address `?edit=<id>` for a transaction that does not exist (any more) shows "This transaction is not there any more." instead of a form.
  Example: a bookmarked `?edit=` link whose row was deleted on the laptop opens the dialog with that message.
  Source: plan Task 7 (store: missing → `loadError`).
- **TXN-02.9** (screen) On the phone the dialog is full screen; on the PC it is a dialog with the list dimmed behind it.
  Example: at 390 px the dialog fills the screen; at 1280 px the Transactions list is visible, dimmed, around it.
  Source: design §4 (Pavel: "Phone: full screen. PC: a centred dialog, the list dimmed behind").
- **TXN-02.10** (screen) [conflict] Where the PC dialog sits: design §4 records "a centred dialog" with "(Pavel)"; §12 "What differs from the design" records that it was built hung from a fixed top (5vh down, at most 90vh tall, the fields scrolling inside), because a centred dialog moved every field when its height changed. No record shows that Pavel accepted the change.
  Example: at 1280 × 800 the dialog's top edge is 40 px below the top (5vh) with the design, and about the middle of the page's height with a centred one.
  Source: design §4 (Pavel: centred); design §12 "What differs from the design" (fixed top).
- **TXN-02.11** (screen) Escape in the calendar popover closes only the calendar; Escape in the delete question keeps the transaction.
  Example: the date's calendar is open and the user presses Escape: the calendar closes and the dialog stays; with the delete question showing, Escape returns to the footer and nothing is deleted.
  Source: design §12 "Rulings made during the build" (When; Delete and Undo (UX19)).

## TXN-03 Choose the kind: expense, income or transfer
The user records money going out to the world, coming in from it, or moving between his own accounts.
Where: the transaction dialog's kind switch (phone and PC)

- **TXN-03.1** (screen) A three-way switch chooses Expense (the default), Income or Transfer; the kind follows from which sides are accounts, so the switch only chooses which account fields show. Amounts are typed without a sign and the kind gives the direction, shown as a faint − or + before the amount (none for a transfer).
  Example: Expense with 12.50 typed shows −12.50 faint; switching to Income shows +12.50; a transfer shows no sign.
  Source: design §6.1; UX3; category-vs-tag-decisions §2.8.
- **TXN-03.2** (data) Switching the kind keeps every value that still fits: expense and income swap their sides (accounts, amounts, parts); moving to or from a transfer keeps the sides, so transfer → expense keeps From and drops To, and transfer → income keeps To and drops From.
  Example: an expense of 12.50 € from Wallet in Groceries, switched to Income, is an income of 12.50 € into Wallet in Groceries; the same transfer from Wallet to Savings, switched to Expense, keeps Wallet as the account and drops Savings.
  Source: design §6.1; plan Task 6 (kind switch call).
- **TXN-03.3** (screen) The account fields are "Account" for an expense (the from side) and for an income (the to side), and "From" and "To" for a transfer.
  Example: a new transfer shows From and To; a new income shows only Account.
  Source: design §6.3.
- **TXN-03.4** (screen) The account pickers list the active accounts in their groups, in the order the Accounts page shows them; an edited transaction keeps an archived account it already has, marked "(archived)".
  Example: "Old card" is archived; a new expense does not offer it; an old expense on it opens with "Old card (archived)" held.
  Source: design §6.3; TASKS Done "Archive" (a picker that already holds one shows "<name> (archived)"); TASKS To Do "Transaction dialog" (account pickers without archived accounts).
- **TXN-03.5** (data) A transfer cannot use the same account on both sides; Save is refused.
  Example: From Wallet and To Wallet: Save is refused with a reason next to To.
  Source: design §6.3, §8.
- **TXN-03.6** (data) In a new transaction the account is pre-filled: the one account when the list shows exactly one (a statement), else the account last used on this device for that side; per device, not synced, shown faint with its source named.
  Example: the Transactions list is filtered to Revolut EUR alone: a new expense opens on Revolut EUR "from the statement". With no single account, an expense opens on the account the last expense was saved from.
  Source: design §6.3 ("my call"), §10; plan Task 7 (`layout.rememberAccounts` on Save); TASKS Done "Transaction dialog" (Per-device settings).
- **TXN-03.7** (data) An amount of 0 is allowed; a negative total is not.
  Example: typing 0 and Save writes a transaction of 0.00 €; typing −5 is refused with "Type the amount without a sign".
  Source: design §6.1 (Pavel: "An amount of 0 is allowed"); plan Task 3 (amount errors).
- **TXN-03.8** (screen) The merchant field shows for expenses; on incomes and transfers it hides behind a small "+ Merchant" button unless it already has a value (a refund needs it).
  Example: a new income shows "+ Merchant"; pressing it shows the merchant field; an income with Amazon saved opens with the field showing.
  Source: design §6.4; category-vs-tag-decisions §2.6; design §12 (Layout: "+ Merchant" placement).
- **TXN-03.9** (data) A transfer has a category like every transaction (Savings, Cash withdrawal), but no journey; the journey field and the join offer are not shown on a transfer.
  Example: an ATM withdrawal from Revolut EUR into Wallet has the category Cash withdrawal and shows no journey chip, even with On a journey on.
  Source: design §3, §6.8, §12 (Journey); category-vs-tag-decisions §2.8.

## TXN-04 Type an amount
The user types amounts the way they come, on a phone's number pad or a full keyboard, and is told when a text is not an amount.
Where: every amount field of the dialog (phone and PC)

- **TXN-04.1** (calc) An amount takes "." or "," as its decimal point, drops spaces (also no-break), takes no thousands separators, and is kept with the scale as typed.
  Example: "12,50" is 12.50 (scale 2); "12" is 12 (scale 0); "1 200" is 1200.
  Source: design §6.2 ("Typing"); plan Task 3 (amounts call).
- **TXN-04.2** (screen) A text that is not an amount is refused with a reason under the field as soon as the text is committed (on leaving the field or Enter), without waiting for Save: a sign, two separators, more than 8 decimals, a value beyond a safe integer, or anything else.
  Example: "-5" says "Type the amount without a sign"; "1,234.50" says "Use one decimal point, no thousands separators"; "0.123456789" says "At most 8 decimals"; "12a" says "Not an amount"; a huge number says "Too large".
  Source: plan Task 3 (amount errors); design §12 "Rulings made during the build" (Saving and refusing).
- **TXN-04.3** (calc) Any currency takes up to 8 decimals; a derived part of a BTC-like amount rounds to its finest decimals (8), so it never shows as 0.00 BTC.
  Example: 0.00000300 BTC split into two equal derived parts gives 0.00000150 BTC each.
  Source: design §3 ("up to 8 decimals"), §6.2; design §12 (Amounts and currencies); plan Task 5 (BTC call).
- **TXN-04.4** (screen) Each money field shows a faint format guide from its currency's format (for example `000.00€`, `$000.00`, `¥000`), completed as digits are typed, and each amount's name says its currency ("Amount in EUR").
  Example: in an EUR amount, typing "50" leaves the guide showing the remaining `.00€` after the digits; the field's name is "Amount in EUR".
  Source: TASKS Done "Transaction dialog" (Format guide, Pavel, 2026-11-02); design §12 (Amounts and currencies).
- **TXN-04.5** (screen) The number pad is the default keyboard for amounts on a phone; Settings has a per-device choice between the number pad and a full keyboard.
  Example: with "Full keyboard" chosen on a phone, the amount field opens the full keyboard; the other device keeps its own choice.
  Source: design §6.2 ("Keyboard": Pavel: some phone keyboards' number pads are awkward), §10; the setting itself is CONF's.
- **TXN-04.6** (screen) Text that does not parse stays in its field with its reason, refuses Save like a missing value, and comes back with its reason if the field leaves and returns (the phone turning across the phone width, a kind switch that moves the second amount).
  Example: the user types "12a" in the price on a phone, turns it to landscape past the phone width, and the PC layout shows "12a" with "Not an amount"; Save still refuses.
  Source: design §12 "Rulings made during the build" (Saving and refusing: text outlives its field).
- **TXN-04.7** (screen) Backspace over a filled-in derived amount turns it into text: its digits as the field shows them (no symbol, no grouping), less the last, the caret at the end; any other key replaces the derived value; Escape before the commit takes the text back.
  Example: the second amount shows a derived 2.00 €; Backspace makes the field's text "2.0" typed; the user types 4 to make "2.04".
  Source: design §12 "Rulings made during the build" (Amounts and currencies: Backspace, Pavel, 2026-11-02).

## TXN-05 Pay or earn in another currency
The user pays 800 AMD with a EUR card, or a KZT card pays in GEL, and wants the dialog to work out the card's side and to match the bank's real charge.
Where: the transaction dialog's amount, currency and account amount (phone and PC)

- **TXN-05.1** (data) In an expense the Amount is the price in the purchase currency (the receipt's), kept on the to side; its currency starts as the account's currency, or as the active journey's currency, and can be changed to any code. An income is mirrored: the amount in the payer's currency is the from side and the amount on the account is the to side. A transfer has an amount for each account in its own currency.
  Example: a EUR account pays 800 AMD: the price is 800 AMD and the account amount is in €. A salary in USD paid into a EUR account has the USD amount on the from side and the € amount on the to side.
  Source: design §6.2; REQUIREMENTS "Transactions" (account currency amount and purchase currency amount).
- **TXN-05.2** (calc) In a new transaction the second amount is filled in at the applied rate of the transaction's date, else at the newest earlier applied rate, shown faint with its source named ("from the rate of 26 Oct"); it follows the date and the other amount until typed.
  Example: rate 1 EUR = 400 AMD on 26 Oct and none for 1 Nov: a new expense of 800 AMD on a EUR account dated 1 Nov shows 2.00 € "from the rate of 26 Oct"; typing 480 AMD changes it to 1.20 €.
  Source: design §6.2; exchange-rates-decisions "Transactions" (the form pre-fills the second amount from the applied rate of the transaction's date); plan Task 4.
- **TXN-05.3** (calc) A date after today derives the second amount from the newest rate up to today, never from a later one.
  Example: today is 9 Dec, the newest rate is 1 EUR = 400 AMD of 9 Dec, and a planned expense of 800 AMD is dated 20 Dec: its derived account amount is 2.00 €.
  Source: plan Task 4 (`rateDay` is never after today, as the list).
- **TXN-05.4** (screen) With no rate at all (offline, a custom currency) the second amount stays empty and must be typed; Save is refused with a reason that names the currency.
  Example: a custom currency DEMO has no rates: the account amount is empty with a "no rate · type it" hint; Save without it says "Type the amount in EUR to save".
  Source: design §6.2, §3; plan Task 11 (second amount, no rate; refused text); the exact wording is the plan's example.
- **TXN-05.5** (data) Typing the price pins its currency: the currency shown becomes typed in the same edit, so another account or Join leaves "123 EUR" as typed and makes the transaction two-currency; a price still empty follows the account or the journey, and clearing the price keeps the currency.
  Example: the user types 123 with the currency EUR following a EUR account, then switches the account to a GEL card: the price stays 123 EUR and the GEL amount comes from the rate.
  Source: design §12 "Rulings made during the build" (Amounts and currencies, Pavel, 2026-11-02, replacing pre-flight F3).
- **TXN-05.6** (screen) The price's currency has no reset button: the currency it would follow (the account's or the journey's) comes first in its list, and picking it makes it follow again; any other code is typed.
  Example: the price currency was set to USD by hand; picking EUR (first in the list, the account's) makes it derived again.
  Source: design §12 (Amounts and currencies, Pavel, 2026-11-02); category-vs-tag-decisions §2.3 (exceptions).
- **TXN-05.7** (calc) With both amounts typed, the transaction's own rate (the to amount divided by the from amount) shows with its gap to the day's rate, one decimal; "at the rate" is shown for a gap under 0.05 %. In a new transaction with a day rate only.
  Example: 800 AMD charged as 2.04 € while the day's rate gives 2.00 €: the line reads 392.16 AMD per € and +2.0 % over the rate of that day (800 / 2.04 = 392.16; 2.04 / 2.00 − 1 = +2.0 %). Typed as 1.96 € it reads −2.0 %.
  Source: design §6.2 ("Typed both"), §12 (The second amount); plan Task 4, Task 11.
- **TXN-05.8** (screen) Under a typed bank charge the one reset is "Use the rate: <amount>", which puts the derived value back; it shows for a typed 0 too and keeps its visible label on the phone. No other amount has a reset button.
  Example: after typing 2.04 €, "Use the rate: 2.00 €" shows; pressing it returns the faint 2.00 €. A split part's amount has no such button.
  Source: UX8; design §12 (Amounts and currencies); category-vs-tag-decisions §2.3 (Pavel, 2026-11-03: overrides the "reset button" lines of §2.3 and TASKS Done "Transaction dialog" ("a reset brings one back")).
- **TXN-05.9** (data) Erasing an amount in a new transaction makes it derived again; in an edit nothing derives, so an erased amount is empty and, for a split part, 0.
  Example: in a new transaction the user erases the typed 2.04 €: it shows the faint 2.00 € again. In an edit of a saved row the same erasing leaves the field empty and Save asks for it.
  Source: design §12 (Amounts and currencies: "text erased to nothing commits as back to derived"); category-vs-tag-decisions §2.3 (Pavel, 2026-11-03).
- **TXN-05.10** (data) With one currency there is one amount: typing it writes both sides equal, with the typed digits and scale, never through a rate.
  Example: a EUR account paying 84.30 € stores 84.30 € on both sides.
  Source: plan Task 4 (one currency call); design §3 ("One currency").
- **TXN-05.11** (screen) The second amount sits next to the account: on the PC a faint field titled with its rate, on the phone a dashed button "≈ <amount> · rate of <day> · tap to type" that turns into the field when tapped; in a transfer the To amount sits beside To.
  Example: on a phone with a KZT account paying 18.50 GEL, the button reads "≈ 3,412.50 ₸ · rate of 1 Nov · tap to type" (the numbers shown are the app's, from the day's rate); tapping it puts the cursor in the field.
  Source: UX7, design §12 (The second amount); plan Task 11. The words quoted are the UX doc's example form.
- **TXN-05.12** (data) In an edit the dialog looks up no rate: both amounts show as saved with their own rate only, and changing one amount leaves the other as it is.
  Example: a saved expense of 62.00 GEL for 20.00 € shows "3.10 GEL per €"; changing the price to 70.00 GEL leaves 20.00 € and the line reads 3.50 GEL per €.
  Source: design §5; plan Task 11 (edit: the own rate only); design §6.2.
- **TXN-05.13** (data) [gap] What happens when, in an edit, the account is changed to one in another currency is not recorded: "changing one field never changes another" says the amounts stay, yet a row whose account side is in another currency than its account is named a sync-race case that refuses Save.
  Example: a saved 20.00 € expense on Revolut EUR is moved to a GEL card in an edit: whether the 20.00 € stays, and what the card's side shows, is not in the records.
  Source: design §5 (changing one field never changes another); TASKS To Do "Transaction dialog" follow-ups (Amounts: a row whose account side is in another currency than its account refuses Save).

## TXN-06 Split a purchase over categories
The user buys several kinds of things on one receipt and gives each kind its share of the amount.
Where: the transaction dialog's category field and split editor (phone and PC)

- **TXN-06.1** (data) Every transaction has at least one category, and a single category holds the whole amount, both sides.
  Example: Rewe, 84.30 € with the category Groceries is saved as one part: Groceries 84.30 €. Saving with no category is refused.
  Source: category-vs-tag-decisions §2.2; design §8; REQUIREMENTS "Categories".
- **TXN-06.2** (screen) A "Split" button turns the category into a list of parts, each with a category and its amount (both sides with two currencies); the category shown, a derived one included, becomes the first part, typed.
  Example: the category Clothing shows; Split makes part 1 Clothing with the whole amount, and "Add a category" offers the next part.
  Source: design §6.5; plan Task 5, Task 13.
- **TXN-06.3** (calc) Parts the user has not typed share what is left equally, and each side's parts add up to that side's total.
  Example: total 2.00 € = 800 AMD (rate 400 AMD per €), Groceries and Gifts picked: each part is 1.00 € = 400 AMD.
  Source: category-vs-tag-decisions §2.4 (derived parts, step 2 of the example); design §6.5.
- **TXN-06.4** (calc) Typing a part makes it typed; the untyped parts share the rest and follow the transaction's own rate.
  Example: from TXN-06.3, the user types 600 AMD for Gifts: Gifts is 1.50 € = 600 AMD and Groceries takes the rest, 0.50 € = 200 AMD (0.50 + 1.50 = 2.00 €; 200 + 600 = 800 AMD).
  Source: category-vs-tag-decisions §2.4 (step 3 of the example).
- **TXN-06.5** (calc) Changing a total recalculates the derived parts in proportion and keeps each side adding up.
  Example: after TXN-06.4, the user types 2.20 € as the total with 800 AMD: the own rate is 363.64 AMD per €, Groceries 200 AMD becomes 0.55 € and Gifts 600 AMD becomes 1.65 € (0.55 + 1.65 = 2.20 €).
  Source: category-vs-tag-decisions §2.4 ("Changing a total recalculates the derived parts in proportion"; step 4).
- **TXN-06.6** (data) When typed amounts cannot follow one rate, the sums win: the typed amounts stay, the derived parts still make each side add up, a non-blocking warning shows with "Undo last edit", and the transaction can be saved as it is.
  Example: total 2.20 € and 800 AMD, Gifts typed 600 AMD: the user types 0.60 € for Groceries, whose 200 AMD cannot change; Gifts takes 1.60 € (0.60 + 1.60 = 2.20 €). Groceries runs at 333.33 AMD per € and Gifts at 375 AMD per €, so the warning shows and Save is allowed.
  Source: category-vs-tag-decisions §2.4 ("Typed amounts that do not fit one rate"; step 5); design §6.5.
- **TXN-06.7** (screen) "Undo last edit" shows only with the rates warning and undoes the last amount edit; a kind switch clears it; a gap gets its one-tap fixes instead.
  Example: after the edit of TXN-06.6, "Undo last edit" returns Groceries to its previous amount; after a switch from Expense to Income it is gone.
  Source: design §6.5, §12 (Split: "Undo last edit"); plan Task 5.
- **TXN-06.8** (screen) A negative part is allowed with a non-blocking warning; when it and the rates warning both apply, both show, one line each in one box under the parts.
  Example: a shirt of 100.00 € as Clothing 120.00 € and Trade-in −20.00 € saves, with a warning line about the negative part.
  Source: category-vs-tag-decisions §2.4 (negative parts, decided 2026-10-27); design §6.5, UX15.
- **TXN-06.9** (data) A difference between the parts and a total, possible only when every part is typed or in an edit, is shown and refuses Save until it is fixed, because the stored parts must add up exactly to both totals.
  Example: total 140.00 €, Clothing 60.00 € and Office 78.00 € typed: the gap is 2.00 € and Save is refused with "Parts must add up to 140.00 €" (the words are the plan's example).
  Source: design §6.5 ("my call"); CLAUDE.md "Tags" (a transaction's categories must add up exactly); UX13, plan Task 5.
- **TXN-06.10** (screen) A gap comes with one-tap fixes: the part edited last first, then each other part, in new and edit mode.
  Example: the gap of TXN-06.9 offers "Add 2.00 € to Office" (edited last) and "Add to Clothing"; pressing the first makes Office 80.00 € (60.00 + 80.00 = 140.00 €).
  Source: UX14; design §12 (Split); plan Task 5.
- **TXN-06.11** (data) Removing parts down to one goes back to a single category (typed); a split with one untyped part saves as a single category; removing the last part leaves an empty split that asks for a category.
  Example: Clothing and Office; removing Office leaves the single category Clothing with the whole amount. Removing the only part leaves "Pick a category to save" (the plan's wording).
  Source: design §6.5, §12 (Split); plan Task 5.
- **TXN-06.12** (calc) Rounding is display-only: a part shows rounded to its currency's decimals, while the totals row shows the transaction's own amounts.
  Example: two parts of 1.005 € show as 1.00 € each, and the total shows 2.01 €.
  Source: category-vs-tag-decisions §2.4 ("Rounding is display-only"); design §6.5.
- **TXN-06.13** (data) In an edit nothing derives: splitting a saved single-category row keeps its amount typed in part 1; a part added in an edit starts empty and is saved as 0 if left so; a saved split's amounts are not rebalanced when a total changes, the gap is shown instead.
  Example: a saved split of Clothing 60.00 € and Office 80.00 € for 140.00 €; the total typed as 150.00 € leaves both parts and shows a gap of 10.00 € with its fixes.
  Source: design §5, §12 (Split: "In an edit nothing derives").
- **TXN-06.14** (screen) A part's amount has no reset button; an erased part is derived again in a new transaction, and is 0 in an edit.
  Example: Gifts typed 600 AMD, then erased in a new transaction: it takes its share of what is left again.
  Source: category-vs-tag-decisions §2.3 (Pavel, 2026-11-02); design §12.

## TXN-07 Pick or create a merchant, category, place, journey or #tag
The user names who was paid, what kind of spending it was and what else it belongs to, by picking or typing, and a name that does not exist yet can be made on the spot.
Where: the transaction dialog's pickers (phone and PC)

- **TXN-07.1** (screen) A picker finds a tag by its name, any of its other names (synonyms, merged names) or its path, and shows the main name; focused with nothing typed it lists the kind's options in tree order, indented, with archived ones left out; the first match is highlighted for Enter.
  Example: typing "WB" finds the merchant Wildberries and shows "Wildberries"; typing "food gro" finds Food › Groceries by its path.
  Source: design §6.4, §6.9, §12 (Pickers); category-vs-tag-decisions §2.5 (synonyms).
- **TXN-07.2** (screen) A picker offers "Create “<name>”" when no live tag of that kind has that name or another name (compared ignoring case), and the option says what happens: a new tag of that kind, saved with this transaction.
  Example: typing "Lolita" in Merchant offers to create a new merchant Lolita saved with the transaction; typing "rewe", when Rewe exists, offers Rewe instead.
  Source: design §7; UX11 (wording: "Create “Lolita”, new merchant, saved with this transaction").
- **TXN-07.3** (data) A name that matches an archived tag of that kind offers that tag, marked "(archived)", instead of a new one.
  Example: the place "Old kiosk" is archived; typing "Old kiosk" offers "Old kiosk (archived)" and no Create.
  Source: design §7 ("my call").
- **TXN-07.4** (data) A tag made in the dialog is created on Save, in the same write as the transaction, at the top level, with its kind's default look; Cancel creates nothing, and until Save it shows in the first preset colour.
  Example: the user types a new merchant "Lolita" and presses Cancel (and Discard): no tag exists afterwards. After Save, the merchant Lolita is a top-level merchant with the merchant icon.
  Source: design §7 ("my call"), §12 (Pickers); TASKS Done "Transaction dialog" (Saving).
- **TXN-07.5** (data) A new place made here takes the phone's position (10 m radius by default) and the dialog's merchant; a new merchant takes the dialog's category as its default when there is a single one.
  Example: a new place "Lolita" and merchant Lolita created with the category Restaurants: the place is saved with the fix, a 10 m circle and the merchant Lolita; Lolita's default category is Restaurants.
  Source: design §7; plan Task 4 (new tags); TASKS Done "Transaction dialog" (A new place takes the position, 10 m and the merchant).
- **TXN-07.6** (data) A name another live place already has offers that place, not Create, so a duplicate name is not made; typing on after the offer (a chain's other store) is possible.
  Example: "Rewe" exists as a place; typing "Rewe" offers the place Rewe; typing on to "Rewe Rustaveli" offers Create.
  Source: design "Rulings on UX round 1" (New places), §7; plan Task 14.
- **TXN-07.7** (data) If Save fails because a tag name was taken meanwhile (another device), the dialog says "Could not save." with the reason, writes nothing, and offers the now-existing tag.
  Example: the phone creates "Lolita" while the laptop's sync brings the merchant Lolita: Save shows the refusal, and the picker then offers the existing Lolita.
  Source: plan Task 7 (a refused write sets `saveError` and reloads the tags).
- **TXN-07.8** (screen) Text typed into a one-value picker and not picked is dropped on leaving the field.
  Example: "Rew" typed in Merchant and the field left: the merchant stays empty.
  Source: design §12 (Pickers).
- **TXN-07.9** (data) Plain #tags: any number, as chips with autocomplete; the description is optional, one line, and empty is stored as no value.
  Example: #weekly-shop and #mia added as two chips; a description left empty saves as none.
  Source: design §6.9; CLAUDE.md "SQLite Conventions" (optional text stored as NULL).
- **TXN-07.10** (screen) An edited row whose auto note (what an import read) has something to show shows it read-only as "Auto note", faint, selectable and never saved back; a new transaction never shows it.
  Example: a row made by an import shows an Auto note under its Note on the PC; editing the Note and saving leaves the auto note as it was.
  Source: design §6.9, §12 ("The auto note", Pavel, 2026-11-03).
- **TXN-07.11** (screen) Clearing a derived merchant, place or category leaves it empty; erasing is typing "none".
  Example: the merchant Rewe is filled in faint from the place; the user clears it: no merchant is saved, and picking another place later does not bring one back unless the place gives one (see the gap TXN-01.5 for a late fix).
  Source: category-vs-tag-decisions §2.3 ("Clearing a field counts as typing: the user chose none").

## TXN-08 Match the place from my position
The user is standing in a shop, and the app offers the place the phone is in, plus nearby ones for when the position drifts.
Where: the transaction dialog's Place field (phone and PC)

- **TXN-08.1** (data) A new expense asks for the phone's position when it opens, and fills the place in only when the position is inside a place's circle (its own radius); places with automatic matching off are never filled in.
  Example: the place "Rewe Alexanderplatz" has a circle of 40 m and the fix is 25 m from its centre: it is filled in. At 60 m from the centre (20 m outside) it is only offered. A market with matching off is only offered.
  Source: design §6.7 (Pavel: the place's own `radius_metres`, "not the about 150 m"); category-vs-tag-decisions §2.6 (circle, kept out of matching).
- **TXN-08.2** (calc) When the position is inside several circles, the smallest circle wins; with equal radii the nearer centre; then name; then id.
  Example: the position is inside a mall's circle (120 m) and a shop's circle (15 m) within it: the shop is filled in.
  Source: design §6.7 ("my call"); TASKS Done "Places, journeys, renames and link dropdowns" (the most specific place wins).
- **TXN-08.3** (screen) [conflict] How far nearby places are offered: category-vs-tag-decisions §2.6 records "the next few nearby ones" within "about 150 m", measured from the circle's edge (Pavel, 2026-10-28); design §6.7 offers up to five nearest places within 500 m ("my call on the numbers"). No record shows that Pavel accepted 500 m.
  Example: a place whose circle's edge is 300 m away is offered with the design and not with the 150 m.
  Source: category-vs-tag-decisions §2.6 (150 m from the edge); design §6.7 (500 m, five places).
- **TXN-08.4** (screen) With nearby places the dialog shows them as one-tap chips with the distance from the circle's edge ("here" for 0 m); when no place matched and places are nearby, the phone's Place field opens by itself with "No saved place here · position ±12 m" and "New place here".
  Example: no place matched at an unknown shop abroad: the phone shows the chips "Stamba Café 40 m" and "dm 120 m" (names and numbers invented), the status line and "New place here".
  Source: UX9, UX10; design §12 (Place); plan Task 14.
- **TXN-08.5** (screen) While locating, the phone's Place chip reads "Locating…"; with no fix or a refused permission nothing is filled in and a faint "Position not available" shows once on the phone; on the PC with no position the Place stays empty with no message.
  Example: a user who refused the location permission sees "Position not available" once, and can still pick a place by hand.
  Source: UX10; design §6.7, §12 (Place).
- **TXN-08.6** (data) The position is stored with a new expense when a fix arrives, whether or not a place matched; picking or creating a place by hand never touches it, without a fix it is empty, and an edit keeps it as saved and has no field for it.
  Example: a fix of 52.5219, 13.4132 arrives and no place matches: the expense keeps those coordinates, so a place made later can claim the row. An income saved with a place typed by name stores no coordinates.
  Source: design §6.7 (Pavel, 2026-11-01); category-vs-tag-decisions §2.6; plan Task 7 (`location_lat/lon` only for an expense).
- **TXN-08.7** (screen) "New place here", shown only on a new expense that has a fix, clears the shown place, keeps the merchant it gave as typed and puts the merchant's name into the Place picker, so Enter makes the place; without a merchant the picker opens empty.
  Example: the merchant Lolita is shown; "New place here" focuses the picker with "Lolita" typed and the option Create “Lolita”; Enter then Save creates the place with the position and 10 m.
  Source: design "Rulings on UX round 1" (New places); plan Task 14; UX9.
- **TXN-08.8** (data) A new income or transfer asks for the position only when its Place field gets the focus and only offers the nearby places: nothing is filled in; a place typed there by name still gets the position for the new place.
  Example: for an ATM withdrawal the user opens Place and sees the nearby chips; picking the ATM's place stores the place and no coordinates in the row.
  Source: design §6.7, §12 (Place); plan Task 14.
- **TXN-08.9** (screen) Which place a position falls in, and the zone a place gives, are TZ's; the place picker lists every place on focus only while the position is not being found and no chips show.
  Example: with the nearby chips showing, focusing Place lists nothing until the user types or presses the dropdown; with no position, focusing lists all places.
  Source: design §12 (Place: "The Place picker lists every place on focus only while…").

## TXN-09 Tag a transaction with a journey
The user is on a trip and wants new transactions to join it, or gives one transaction a journey by hand.
Where: the transaction dialog's Journey field and join offer; the switch on the Tags page's Journeys tab (TAGS)

- **TXN-09.1** (data) "On a journey" is a per-device switch, on or off and nothing more: while on, a new expense or income gets the journey under way today (the most specific, then the latest) as a derived value and the amount's currency from the journey's currency; with no journey under way nothing is filled in and the switch stays on.
  Example: Lisbon is under way and the switch is on: a new expense shows "Lisbon" faint and the price in EUR (the journey's currency). The other phone continues to Porto: this device follows to Porto by itself.
  Source: design §6.8 (Pavel, 2026-11-01: "on or off, nothing more"); category-vs-tag-decisions §2.7; TASKS Done "Places, journeys, renames and link dropdowns" (Current journey).
- **TXN-09.2** (data) A transfer takes no journey: it is not shown, saved as none, and kept for switching back to another kind.
  Example: with Lisbon under way, a new transfer shows no journey; switching it to Expense shows Lisbon again.
  Source: design §6.8; plan Task 4 (Journey: never on a transfer, kept for switching back).
- **TXN-09.3** (screen) While the switch is off and a journey is under way, a new expense or income shows one line just above Save: "<journey> is under way. Join it on this device?" with Join and Not now; each journey is offered once per device, and the device marks it offered as soon as it shows.
  Example: Lisbon under way, switch off: the line "Lisbon is under way. Join it on this device?" shows once on this phone; the next new transaction does not offer Lisbon again.
  Source: design §6.8 ("Offer to join once"), UX12, §12 (Journey); plan Task 17.
- **TXN-09.4** (data) Join turns the switch on, so the journey and its currency fill in, derived; a typed amount keeps its digits in that currency. Not now hides only that journey for this opening, and a journey that gets under way meanwhile is offered.
  Example: the user typed 40 with the account currency EUR, then presses Join (Lisbon in GEL): the amount stays 40 EUR as typed (TXN-05.5). After Not now, Porto starting in a sync would be offered.
  Source: plan Task 17; design §12 "Rulings made during the build" (Journey; Amounts and currencies).
- **TXN-09.5** (screen) The phone's chip row has a Journey chip on every expense and income, new or edited: the journey's name when set (faint while derived) or an outlined "Journey" while empty; none on transfers.
  Example: a phone with On a journey off can still give one row the journey Lisbon through the chip, or add it later to a flight booked before the trip.
  Source: design "Rulings on UX round 1" (Journey on the phone); §12 (Journey).
- **TXN-09.6** (data) A journey made on this device counts as offered here, since tags record no device.
  Example: the user made "Lisbon" on this phone: the dialog offers it once like any other journey under way.
  Source: design §6.8 ("my call").
- **TXN-09.7** (screen) [gap] What the phone's long journey names do in the join offer is a layout limit left open, and which journey an edited row gets when its saved journey is later deleted is not recorded in the dialog records.
  Example: a saved row's journey "Lisbon 2026" is deleted on the Tags page: whether the edit dialog shows it "(deleted)" is only said for tags in general, not in a rule for journeys.
  Source: TASKS Done "Archive" (a picker that already holds one shows "<name> (archived)" and "(deleted)"); TASKS To Do "Transaction dialog" follow-ups (Fit: long journey names wrap the join offer).

## TXN-10 Set the date, time and zone
The user records a purchase made earlier, a planned one, or a statement row with only a day, and wants the date and time to be what he typed.
Where: the transaction dialog's When field (phone and PC); which day and zone a moment counts in is TZ's

- **TXN-10.1** (screen) In a new transaction the date and time start as the moment the dialog opened, shown faint as "now", and typing either makes the moment typed; the moment saved while it is untyped is the moment the dialog opened.
  Example: the dialog opened at 14:32:10 and was saved at 14:40: the row's time is 14:32 (the opening moment). After the user typed 13:30, it is 13:30.
  Source: design §6.6; plan Task 4 (When: `ctx.openedAt`), Task 7; CLAUDE.md `transaction_at_source` (typed, now).
- **TXN-10.2** (data) The dialog sets the time's source: `now` while the moment is the opened one, `typed` once the user typed it; an edit that changes the wall clock stamps `typed`.
  Example: a new expense saved untouched is `now`; the same expense with 13:30 typed is `typed`; an old row from a bank (`bank`) whose time is edited becomes `typed`.
  Source: CLAUDE.md "SQLite Conventions" / Sync tables (`transaction_at_source`: the dialog sets typed or now; an edit that changes the wall clock stamps typed).
- **TXN-10.3** (screen) Future dates are allowed; a planned row (a taxi tomorrow, next month's rent) is simply a row with a future date.
  Example: on 9 Dec a row dated 10 Dec is saved and shows in the list's future part.
  Source: design §3 (planned row), §6.6.
- **TXN-10.4** (screen) The date is typed as an ISO date whatever the date setting, with a calendar in a popover behind "Pick a date"; the time follows the clock preference; a bad date says "Not a date: type it as 2026-10-24" and a bad time "Not a time: type it as 14:32", the text stays, and Save refuses it.
  Example: "24/10/2026" in the date shows the first message at once; Save is refused until fixed.
  Source: design §6.6, §12 (When); plan Task 16 (wording is the plan's call).
- **TXN-10.5** (data) A new transaction uses the device's zone; an edit shows the stored local time and zone and keeps the zone, and when it differs from the device's the field names it.
  Example: a row saved in Tbilisi opened on a Berlin phone shows "Tbilisi time (UTC+4), kept as saved" and stays in that zone after an edit of the amount.
  Source: design §6.6, §12 (When); plan Task 16 (zone note); the zone rules are TZ's.
- **TXN-10.6** (screen) In an edit the title reads "Edit expense", "Edit income" or "Edit transfer" with the saved date and time under it; the kind switch sits beside it (below it on a 390 px phone). A new dialog's title is for screen readers only; the kind switch stands in for it.
  Example: an expense saved on Fri 30 Oct at 09:12 opens as "Edit expense" with "Fri, 30 Oct, 09:12" under it.
  Source: UX2, UX18; design §12 (Titles); overrides design §4's "Expense" title in editing.
- **TXN-10.7** (data) "No exact time" is a checkbox beside the time: ticked, the time goes and Save writes noon of the day with the time source `date`; unticked, the time comes back and the row is `typed`. A saved date-only row opens ticked and keeps its stored moment while its day is unchanged.
  Example: ticking it on 3 Dec saves 3 Dec 12:00 as a date only; a bank row saved with a date only opens ticked, and saving with the day unchanged changes nothing in the time.
  Source: design §6.6 (Pavel, 2026-12-09, engine call 188: "Add this as a checkbox to create/edit transaction too."); import-decisions "2026-12-09: answers", call 188; docs/import-map.md "Rows with a date only".
- **TXN-10.8** (screen) A date-only row names the day alone in the edit title and the phone's When chip.
  Example: the edit title of a 3 Dec date-only row shows the day and no time; the chip reads "3 Dec".
  Source: design §6.6.
- **TXN-10.9** (data) "Accounted for another day" sits behind a button of that name and adds a second date; it is stored at the transaction's own wall time in its zone, an empty one means none, and Remove clears it.
  Example: rent paid on 28 Oct and counted for 1 Nov: the override 1 Nov is stored at the payment's own clock time and zone; Remove makes the row count on 28 Oct again.
  Source: design §6.6, §11, §12 (When); plan Task 4, Task 16; REQUIREMENTS "Transactions" (date override).
- **TXN-10.10** (screen) The phone's When chip reads "Now, 14:32" while derived, otherwise "Today, 14:32" or "24 Oct, 19:05".
  Example: a typed 19:05 on 24 Oct shows "24 Oct, 19:05" when the day is not today.
  Source: plan Task 16 (chip texts, the plan's call).
- **TXN-10.11** (data) [gap] What the dialog does when the device's zone changes between opening a new transaction and saving it (flying, a travelling phone) is not recorded.
  Example: opened in Berlin, saved after landing in Tbilisi with "now" untouched: whether the zone saved is Berlin's or Tbilisi's is not in the records.
  Source: design §6.6 (the zone is the phone's), plan Task 7 (the opening moment); TZ owns zone rules.

## TXN-11 Save, and be told what is missing
The user presses Save and either the row is written or he is told, at the field, what is missing.
Where: the transaction dialog's footer (phone and PC)

- **TXN-11.1** (data) Save is never disabled: pressing it, Enter or Ctrl/⌘ + Enter with something missing writes nothing, moves the focus to the field, selects its text, marks it with the reason under it and repeats the reason in a line above Save; before the first press nothing is marked, and after it the line follows what is still missing and goes when nothing is.
  Example: a new expense with the amount typed and no category: Save focuses the category and says "Pick a category to save" under it and above Save. Before any press the line is absent.
  Source: design "Rulings on UX round 1" (Saving blocked: overrides UX13 and §8's disabled button); §12 (Saving and refusing).
- **TXN-11.2** (data) Save refuses: no account on a side the kind needs; the same account on both sides of a transfer; a missing amount (both are needed when the currencies differ); no category; parts that do not add up to both totals; text that does not parse.
  Example: a transfer from Wallet to Wallet, an expense with no amount, or an expense in GEL on a EUR card with no account amount are each refused with the reason at the field.
  Source: design §8; TXN-04, TXN-06.
- **TXN-11.3** (screen) The reasons for text that does not parse show as soon as the text is committed; the reasons for missing fields wait for the first press of Save.
  Example: "12a" in the amount shows "Not an amount" on leaving the field; an empty category shows nothing until Save is pressed.
  Source: design §12 "Rulings made during the build" (Saving and refusing).
- **TXN-11.4** (data) Saving writes the row through the repository with its new tags in one database transaction; a failed write says "Could not save." with the reason, changes nothing and keeps what was typed.
  Example: the write fails: the dialog stays open with the typed values and a message; nothing appears in the list.
  Source: design §8, §11; plan Task 7 (`saveError`).
- **TXN-11.5** (screen) While saving, a spinner shows and a second press is ignored; Save is not disabled.
  Example: a double tap on Save writes one row.
  Source: design §12 (Saving and refusing).
- **TXN-11.6** (screen) Enter confirms the focused field first and saves only when there is nothing to confirm: typed text (an amount, the currency, a date, a time, the note) is committed, or an open list picks its highlighted option or shuts, and that Enter saves nothing; the next Enter saves. Enter in an open picker with nothing highlighted shuts the list and saves nothing. Ctrl/⌘ + Enter commits everything and saves from any field.
  Example: the user types 84.30 in the amount and presses Enter: the amount is committed, the dialog stays; a second Enter saves. Ctrl+Enter after typing saves at once.
  Source: design §12 (Keys (UX17, changed by Pavel on 2026-11-02)); overrides UX17.
- **TXN-11.7** (screen) From `md` up the footer reads "Enter confirms, again saves · Esc closes".
  Example: on a 1280 px PC the footer shows that line; on a phone it does not.
  Source: design §12 (Keys).
- **TXN-11.8** (data) A saved new transaction remembers the account used for each side as the device's last-used account; there is no "save and add another", since one receipt is one transaction.
  Example: after saving an expense from Wallet, the next new expense opens on Wallet "last used"; the dialog closes after Save and does not stay open for a second row.
  Source: design §8; plan Task 7.
- **TXN-11.9** (screen) A refused Save on the phone's second amount first turns the dashed button into its field and focuses it; a refusal that points at the dashed button makes it red.
  Example: a GEL expense with no rate on a phone: Save turns the dashed button into the field with the cursor in it, with the refusal "Type the amount in EUR to save".
  Source: plan Task 11; design §12 (Amounts and currencies).

## TXN-12 Correct a saved transaction
The user opens a saved row to fix an amount, a category or a date, and expects it to open exactly as saved.
Where: the transaction dialog in edit mode (phone and PC)

- **TXN-12.1** (data) A saved transaction opens exactly as it was saved, a second or a year later: every value shows as typed, no position is asked, no rate fills in, no journey or default category is applied, and there are no reset buttons.
  Example: an expense saved with 800 AMD for 1.89 € opens with 800 AMD and 1.89 € even if the day's rate would now give 2.00 €.
  Source: design §5 (Pavel: "only a new transaction fills anything in by itself"), §2 (anti-goals); category-vs-tag-decisions §2.3.
- **TXN-12.2** (data) Changing one field never changes another; the one exception is a transaction with a single category, which always holds the whole amount.
  Example: changing the price from 800 AMD to 900 AMD leaves the 1.89 € account amount and a split's parts as they are (a split shows a gap); a single category Groceries goes from 84.30 € to 90.00 € with the amount.
  Source: design §5; category-vs-tag-decisions §2.2.
- **TXN-12.3** (data) Saving an edit writes only the fields that differ from what was saved (amounts compared by value, scale and currency; a date equal to the saved one is left out); with nothing different nothing is written.
  Example: opening a saved row and pressing Save without a change writes no fields; changing only the note writes only the note.
  Source: plan Task 7 (`toPatch`); design §5.
- **TXN-12.4** (data) Editing keeps the saved position coordinates, the saved zone and the saved auto note; none of them has a field in the dialog (the zone is named, TXN-10.5).
  Example: an expense saved with coordinates keeps them when only its category is changed.
  Source: design §6.7; plan Task 7 (`toPatch` keeps the zone).
- **TXN-12.5** (screen) An archived account the row already has shows as "<name> (archived)"; a deleted or archived tag the row refers to stays held in its picker with its marker, so reopening shows what was saved.
  Example: a row on the archived "Old card" opens with "Old card (archived)"; changing another field keeps the account.
  Source: design §6.3; plan Task 18; TASKS Done "Archive" (heldOption).
- **TXN-12.6** (data) An edit is a normal edit: it stamps the row as changed so it syncs, and balances are rebuilt in the same write.
  Example: changing an expense from 12.50 € to 10.00 € on an account at 87.50 € makes the account 90.00 € (100.00 − 10.00) at once.
  Source: design §4, §9 (restore "as a normal edit that syncs"); CLAUDE.md "Cached (derived) columns".
- **TXN-12.7** (sync) [gap] What the open dialog does when a sync changes or deletes its transaction meanwhile is decided as "Later" and not handled: how the dialog learns of it and what Save then does is not recorded.
  Example: the laptop deletes a row while the phone has it open for editing; the phone's Save: whether it brings the row back, fails or merges is not in the records.
  Source: design §2 (non-goals); TASKS To Do "Transaction dialog" (Later; Pavel, 2026-11-01).

## TXN-13 Delete a transaction, and take it back
The user deletes a row by mistake or on purpose and can undo it for a moment.
Where: the transaction dialog's footer in edit mode; the toast at the page's bottom (phone and PC)

- **TXN-13.1** (screen) Delete shows only in edit mode, at the left of the footer; pressing it replaces the footer in place with "Delete this transaction?", Keep (focused) and Delete, so an Enter straight after does not delete; Escape keeps. On the phone Delete is an icon beside Save.
  Example: Delete, then Enter: the question closes and nothing is deleted; Delete, then Tab to Delete and Enter: the row is deleted.
  Source: design §9 (Pavel: "confirm, and offer Undo"), UX19, §12 (Delete and Undo).
- **TXN-13.2** (screen) After the confirmation the dialog closes without "Discard your changes?" and a toast says "Transaction deleted" with an Undo button and the seconds left, for 10 seconds; it sits bottom left, and on the phone above the bottom navigation and clear of the floating button.
  Example: the toast reads "Transaction deleted", Undo and "10 s", counting down.
  Source: design §9, UX19, §12 (Delete and Undo); plan Task 18.
- **TXN-13.3** (data) Undo restores the row, clears its deleted mark and stamps it as changed, rebuilds the balances, refreshes the list in place, and syncs as a normal edit.
  Example: an expense of 4.50 € is deleted and the toast shows; pressing Undo brings back the same row (same id, same amounts), the list shows it again, and a second device gets it on its next sync as an edit.
  Source: design §9.
- **TXN-13.4** (calc) Deleting a transaction rebuilds the balance without it, and Undo puts it back.
  Example: Wallet holds 95.50 € after an expense of 4.50 €; deleting it makes 100.00 €; Undo makes 95.50 € again.
  Source: design §9, §4; CLAUDE.md "Cached (derived) columns".
- **TXN-13.5** (screen) From `md` up the toast shows the key, and Ctrl/⌘ + Z undoes while it shows, except in a text field or with a dialog open.
  Example: on a PC, after Delete, Ctrl+Z on the list restores the row; with the cursor in the search box it does not.
  Source: design §12 (Delete and Undo).
- **TXN-13.6** (screen) A failed Undo keeps the toast with "Could not undo. <reason>" and the Undo button to retry.
  Example: the restore fails: the toast stays, with the reason and Undo.
  Source: design §12 (Delete and Undo).
- **TXN-13.7** (data) After the 10 seconds the toast is gone and the dialog offers no way back; the row stays deleted (a soft delete that syncs).
  Example: ten seconds after deleting, the row is not in the list and no Undo shows.
  Source: design §9 (Undo for 10 seconds, "my call on the form and the time").
- **TXN-13.8** (screen) [gap] Whether a second delete within the 10 seconds of the first replaces the first toast (and its Undo) or both stay is not recorded; nor is what a page change does to the toast.
  Example: the user deletes two rows in 6 seconds: whether Undo can still bring back the first is not in the records.
  Source: design §9, §12 (Delete and Undo): one toast is described.

## TXN-14 Use it on the phone and on the PC
The user records at the till on a phone with the number pad open, and works through a statement by keyboard on a PC.
Where: the transaction dialog's two layouts (phone below the md width, PC from it)

- **TXN-14.1** (screen) On the phone the amount is the largest thing on screen with a faint − or +, the account sits on one line under it ("From which account?" when empty), Save is at the bottom, full width, above the keyboard, and the close button is at the top left.
  Example: at 390 × 844 the Save button's bottom edge is at or above the number pad's top when the visual viewport is 520 px high.
  Source: UX1, UX3, UX4; design §12 (Layout: an empty account line); plan Task 11.
- **TXN-14.2** (screen) On the phone, When, Place, Journey, Tags, Note and Accounted for are chips showing their current values (faint if pre-filled); an empty one is an outlined "+ Tags"-like chip, and tapping a chip opens that field. The till case (amount, Save) fits above the number pad without scrolling.
  Example: a filled When chip reads "Now, 14:32" faint; the empty Tags chip reads "+ Tags"; tapping it opens the tags field.
  Source: UX5, UX6; design §12 (the 390 × 520 check applies to 2a).
- **TXN-14.3** (screen) On the PC every field stays open, in this tab order: Amount, currency, Account, account amount, Merchant, Category, Date, Time, Place, Journey, Tags, Note; the pickers' dropdown buttons leave the tab order where the focus already lists the options.
  Example: from the amount, Tab reaches the currency, then Account, with no chip step in between.
  Source: UX16; design §12 (Pickers: Tab stops).
- **TXN-14.4** (screen) On the phone a derived merchant or category names its source in a faint line under it ("from the place", "Rewe's default"); the PC names it on hover or focus. The price's currency names its source in its title only.
  Example: the phone shows "from the place" under the faint Rewe.
  Source: design §12 (Layout); CLAUDE.md "UI rules" (derived values look derived).
- **TXN-14.5** (screen) Derived values in this dialog look faint, name their source, follow it until typed, and typing over one makes it typed; the dialog has no reset buttons except "Use the rate" (TXN-05.8).
  Example: the faint 2.00 € becomes normal text once typed over, and no ↺ button appears beside the typed value.
  Source: CLAUDE.md "UI rules" (Derived values look derived, with Pavel's 2026-11-03 exception for the dialog); category-vs-tag-decisions §2.3.
- **TXN-14.6** (screen) A refused Save reason, an unbalanced split note and a status line show without hiding the field: the amount, account, merchant and category never move under the user while the Place field opens by itself on the phone.
  Example: the phone's Place field opens below Category at an unknown place; the amount, account, merchant and category stay where they were.
  Source: design §12 (Place; Layout).

## Decided, not built yet

- The budgets a transaction touches and what is left, shown in the dialog (per device: one budget touched, always shown; several, those past the threshold, fullest first; or all; or none). Source: TASKS To Do "Phase 2, around the app".
- A refund switch on income transactions, with the transactions view's editing. Source: TASKS To Do "Phase 2, around the app" (budgets design §4.2).
- How an open dialog learns that a sync changed or deleted its transaction (see TXN-12.7). Source: TASKS To Do "Transaction dialog" (Later; Pavel, 2026-11-01).
- Receipts and OCR, bank push notifications, recurring transactions, fractional splits and "for whom": named as not in this build. Source: design §2 (non-goals); category-vs-tag-decisions §4.
- Manual rate overrides in the dialog, a map in the dialog, and searching addresses. Source: design §2 (non-goals); TASKS To Do (search for a place or an address on the location map).
- From a tag or an account row, its transactions through the Transactions page's filter. Source: TASKS To Do "Transaction dialog" items (nice-to-have 2).
- First-pass limits to be tried on a real phone (iOS keyboard and viewport behaviour); not decisions. Source: design §12 "Limits found".

## Declined or undecided

- Receipts as several amounts per category, fractional splits and a "for whom" field: not built, no decision either way. Source: design §2 (non-goals); category-vs-tag-decisions §4.
- Whether Enter in the currency field should highlight the first match as the tag pickers do: named as left open ("it commits the typed code, and the next Enter saves"). Source: design §12 "Limits found"; TASKS To Do follow-ups (Keys).
- Fit limits: at 1280 × 800 the PC form overflows by 11 px in the till case with a position and by 126 px at an unknown place after a refused Save; at 390 × 520 some states scroll. Named as left open. Source: design §12 "Limits found"; TASKS To Do follow-ups (Fit).
- The account picker picks on Space, so its type-ahead stops at the first space: named as left open. Source: design §12 "Limits found".
- Journey long names wrapping the join offer on the phone, and a fresh income's "+ Place" listing places before the nearby chips arrive: named as left open. Source: TASKS To Do follow-ups (Fit; Place and journey).
- Whether derived values name the tag itself instead of the generic source ("from the place", "from your position"): named as left open. Source: TASKS To Do follow-ups (Amounts).

## Gaps and conflicts

- TXN-01.5 [gap] Whether a late position may fill in a place or merchant the user cleared on purpose.
- TXN-02.10 [conflict] A centred PC dialog (design §4, Pavel) or one hung from a fixed top (design §12).
- TXN-05.13 [gap] What an edit does to the amounts when its account is changed to one in another currency.
- TXN-08.3 [conflict] Nearby places offered within about 150 m of the circle's edge (decisions §2.6, Pavel) or up to five within 500 m (design §6.7).
- TXN-09.7 [gap] The journey of an edited row whose journey was deleted; the join offer with long journey names.
- TXN-10.11 [gap] The zone saved when the device's zone changes between opening a new transaction and saving it.
- TXN-12.7 [gap] What the open dialog does when a sync changes or deletes its transaction meanwhile.
- TXN-13.8 [gap] Two deletes within 10 seconds: one toast or two, and what a page change does to it.

## Boundary notes

- Which zone and day a moment counts in, the zone a place gives and daylight-saving cases are TZ's; TXN-10 holds only the fields and what the dialog stores. TXN-10.11 is a gap noted here too.
- The row's look in the list, the "keep the day on screen" rule and the filter are TXLIST's; TXN-01.8 states only what the dialog's write leaves visible.
- The Tags page's Journeys tab, the "On this journey on this device" switch and "Continue journey" are TAGS'; TXN-09 holds the dialog's use of them. Merging a tag, its synonyms and retired names are TAGS'; TXN-07.1 only says the picker finds a tag by them.
- The Amount keyboard setting (Settings → Money) is CONF's; TXN-04.5 only says what it changes in the dialog.
- The rates library, which provider a rate comes from and how a rate is applied to a day are RATES' and TZ's; TXN-05 holds what the dialog shows and derives from the applied rate.
- Budgets' counting of a saved row and a budget's per-transaction override are GAUGE's; the dialog does not show budgets yet (see Decided, not built yet).
- The transaction dialog also edits a line of the import's review (Keep for import, Save now): that is STAGE's, and TXN covers the dialog for a saved row only. Rows an import created and their Undo are STAGE's and MATCH's; TXN-07.10 covers only the auto note's look.
- Balance corrections are not entered in this dialog (ACCT-07.4); its three kinds stay expense, income and transfer.
- The look of derived values and one transaction row everywhere are CLAUDE.md UI rules and the ux-consistency-review pattern inventory, not stories; TXN-14.5 refers to them.
- The PC dialog's fixed top versus centred (TXN-02.10) is layout, and may be dropped from the catalogue once Pavel rules on it.
