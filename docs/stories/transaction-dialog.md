# Transaction dialog: stories

Prefix: TXN
Mined: 2026-12-09 at commit a5e2a9e from the docs; compared with the tests and the code on 2026-12-10 (docs/stories/coverage/transaction-dialog.md). Rules sourced to the app say so in Source.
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
- **TXN-01.5** (data) A place or merchant the user cleared stays empty when a late position fix arrives: clearing stores a typed null and the typed value is shown first.
  Example: The user opens a new expense, erases the faint matched place, and a second, better fix arrives: the place stays empty.
  Source: category-vs-tag-decisions §2.3 (clearing counts as typing); design §6.7 (the position fills in only what is derived or empty). app (2026-12-10): `src/transactions/draft.ts:449-453,574`.
- **TXN-01.6** (data) Saving never waits for the network and nothing typed is lost to a scroll, a rate arriving or a sync; the dialog works offline, matching places, reading tags and saving included.
  Example: on a phone with no connection, the user records 12.50 € at a known place: the row is saved at once, and a second amount that needs a rate stays empty to be typed.
  Source: design §2 (anti-goals), §10 (constraints: nothing awaits the network inside a database transaction).
- **TXN-01.7** (calc) A saved expense changes the account's balance at once, in the same database write as the row.
  Example: Revolut EUR holds 500.00 €; the user saves an expense of 84.30 €: the Accounts page shows 415.70 €.
  Source: design §4 ("After Save"); CLAUDE.md "Cached (derived) columns" (rebuilt on every transaction write).
- **TXN-01.8** (screen) After Save the dialog closes and the Transactions list shows the row without moving the reader's place; at today's opening position a row dated today is in view.
  Example: the list is at its opening position and the user saves an expense dated today: it shows under Today's header. With the list scrolled to September, the rows in view stay where they were.
  Source: design §4 ("After Save"), §12 "The list after a write"; transactions-list rules are TXLIST's. See also TXLIST-12.3.

## TXN-02 Open and close the dialog
The user opens the dialog to add or edit a transaction, by touch or keyboard, and leaves it without losing typed work by accident.
Where: the Transactions page (phone and PC)

- **TXN-02.1** (screen) The dialog opens from the phone's floating round button (a new expense), from the PC's "Add" button (a new expense, key N shown on it), from a tap or click on a row (an edit), and from the address.
  Example: on a PC, pressing N on the Transactions list opens a new expense and the Add button shows the key; on a phone the round button sits in the bottom corner above the bottom navigation.
  Source: design §4, UX17; plan Task 12; TASKS Done "Transaction dialog" (Opening it).
- **TXN-02.2** (screen) [retired 2026-12-16: replaced by TXN-02.14; MTKR-313 added `?new=correction`] The dialog has an address: `?new=expense`, `?new=income`, `?new=transfer` or `?edit=<id>` on the Transactions page. The phone's Back closes it, and a reload reopens it.
  Example: with a new expense open on a phone, Back closes the dialog and stays on the list; reloading the page while the dialog is open shows it again.
  Source: design §4; TASKS Done "Transaction dialog" (Opening it: Back closes, a reload reopens).
- **TXN-02.3** (screen) The web app has an Android shortcut "New expense" that opens a new expense straight away.
  Example: tapping the "New expense" shortcut on the home screen opens the app on Transactions with a new expense dialog.
  Source: design §4 (Pavel, 2026-11-01: "The app opens on Transactions"); plan Task 12 (manifest shortcut); TASKS Done "Transaction dialog". See also APP-01.7 for the page the app opens on.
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
- **TXN-02.10** (screen) [retired 2026-12-12: replaced by TXN-14.10; MTKR-204 changed the hang from 5vh / 90vh to 2vh / 96vh so the till case and a refused Save fit at 1280 × 800] On a PC the transaction dialog hangs from a fixed top (5vh down, at most 90vh tall, the fields scrolling inside), as design §12 and TASKS Done record; this follows those newer records over the centred dialog of design §4.
  Example: At 1280 × 800 the dialog's top edge is 40 px below the top of the page.
  Source: design §4 (Pavel: centred); design §12 "What differs from the design" (fixed top); TASKS Done "Transaction dialog" (Layouts: "hung from a fixed top"); plan Task 12 ("a centred modal", the older record). app (2026-12-10): `src/components/transactions/dialog/TransactionDialog.vue:131-139`.
- **TXN-02.11** (screen) Escape in the calendar popover closes only the calendar; Escape in the delete question keeps the transaction.
  Example: the date's calendar is open and the user presses Escape: the calendar closes and the dialog stays; with the delete question showing, Escape returns to the footer and nothing is deleted.
  Source: design §12 "Rulings made during the build" (When; Delete and Undo (UX19)).
- **TXN-02.12** (screen) Closing the dialog twice before the first close has landed (a double tap on the close button) closes it once: the second request does nothing, and the dialog can be closed again after it is reopened.
  Example: with a new expense open from the list, tapping the close button twice quickly leaves the user on the list with the dialog gone, not one entry further back or on a replaced address.
  Source: MTKR-231.
- **TXN-02.13** (screen) While the dialog opens, the page's scroller takes the focus, and once the dialog has closed the focus goes back to what opened it (the Add button, or the row edited), without scrolling the list; with that gone (the row deleted) the scroller keeps it, never the page body.
  Example: the user presses Add, closes the dialog with Escape and the Add button has the focus again; they edit a row, delete it, and the focus stays on the list's scroller so the arrow keys still scroll.
  Source: MTKR-242 (`src/views/useDialogOpeners.ts`, `openDialog`).
- **TXN-02.14** (screen) The dialog has an address: `?new=expense`, `?new=income`, `?new=transfer`, `?new=correction` (a new balance correction, ACCT-07.17) or `?edit=<id>` on the Transactions page. The phone's Back closes it, and a reload reopens it.
  Example: with a new expense open on a phone, Back closes the dialog and stays on the list; reloading the page with `?new=correction` open shows the dialog again, on Correction.
  Source: design §4; TASKS Done "Transaction dialog" (Opening it: Back closes, a reload reopens); MTKR-313 (Correction, the fourth kind).

## TXN-03 Choose the kind: expense, income, transfer or a balance correction
The user records money going out to the world, coming in from it, or moving between his own accounts.
Where: the transaction dialog's kind switch (phone and PC)

- **TXN-03.1** (screen) [retired 2026-12-16: replaced by TXN-03.20; MTKR-313 gave a new transaction's switch a fourth kind, Correction] A three-way switch chooses Expense (the default), Income or Transfer; the kind follows from which sides are accounts, so the switch only chooses which account fields show. Amounts are typed without a sign and the kind gives the direction, shown as a faint − or + before the amount (none for a transfer).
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
- **TXN-03.6** (data) In a new transaction the account is pre-filled: the one account when the list shows exactly one (a statement), else the account last used on this device for that side; per device, not synced, shown faint with its source named. The only active account is the last fallback (TXN-03.15).
  Example: the Transactions list is filtered to Revolut EUR alone: a new expense opens on Revolut EUR "from the statement". With no single account, an expense opens on the account the last expense was saved from.
  Source: design §6.3 ("my call"), §10; plan Task 7 (`layout.rememberAccounts` on Save); TASKS Done "Transaction dialog" (Per-device settings). app (2026-12-10): the last-used account is also set by a saved edit, see TXN-11.8 (`src/views/useTransactionDialog.ts:529-552`).
- **TXN-03.7** (data) An amount of 0 is allowed; a negative total is not.
  Example: typing 0 and Save writes a transaction of 0.00 €; typing −5 is refused with "Type the amount without a sign".
  Source: design §6.1 (Pavel: "An amount of 0 is allowed"); plan Task 3 (amount errors).
- **TXN-03.8** (screen) [retired 2026-12-16: replaced by TXN-03.22; MTKR-314 put a transfer's merchant under "More fields"] The merchant field shows for expenses; on incomes and transfers it hides behind a small "+ Merchant" button unless it already has a value (a refund needs it).
  Example: a new income shows "+ Merchant"; pressing it shows the merchant field; an income with Amazon saved opens with the field showing.
  Source: design §6.4; category-vs-tag-decisions §2.6; design §12 (Layout: "+ Merchant" placement).
- **TXN-03.9** (data) A transfer has no journey: the journey field and the join offer are not shown on a transfer. Its category is optional (TXN-03.18).
  Example: an ATM withdrawal from Revolut EUR into Wallet shows no journey chip, even with On a journey on.
  Source: design §3, §6.8, §12 (Journey); category-vs-tag-decisions §2.8. The category it stated before ("a category like every transaction") was reversed by MTKR-291 (Pavel, 2026-12-14: "Expenses and incomes always must have a category. Transfers and corrections normally don't have it. Though they may."): see TXN-03.18.
- **TXN-03.10** (data) [retired 2026-12-12: replaced by TXN-03.13; its "typed only when the amount's currency differs" dropped a typed price currency on a round trip (MTKR-263)] A kind switch in a new dialog keeps derived values derived and never hides a typed amount: switching a transfer to an expense or income leaves the price's currency following the account (it is typed only when the amount's currency differs from what it would follow), and switching a lone price to a transfer puts it on the account that stays only when its currency is that account's, else it stays on its own side where it shows.
  Example: a EUR to EUR transfer of 50 € switched to Expense, then the account changed to a GEL card: the price follows to GEL. An expense of 50 USD from a EUR account, switched to Transfer, shows 50 USD on To (not hidden under From's €).
  Source: MTKR-208; design §12 "Limits found" (Amounts).
- **TXN-03.11** (screen) [retired 2026-12-16: replaced by TXN-03.24; MTKR-314 shows the switch only once a merchant is in the form] An income shows a "Refund" switch (a checkbox) under the fields, on phone and PC; an expense and a transfer show none. Until the user ticks or unticks it, it shows what the category says in the fainter look of a derived value, with the reason beside it: unticked when every category of the row is an income category, ticked otherwise (no category yet is ticked). A split whose parts disagree is mixed: neither pick is derived, a faint line names the mix ("Mixed: Salary is earnings, Groceries a refund"), the parts count one by one (GAUGE-01.6) until a pick, and either pick (refund or earnings) is stored as typed and counts the whole row. A category made in the dialog on an income starts as an income category (TAGS), so it counts. Picking what the category already says (not on a mixed split) puts the switch back to derived.
  Example: a new income in Salary (an income category) shows "Refund" unticked and faint with "Salary is an income category"; picking Groceries ticks it with "Groceries is not an income category"; ticking it on Salary makes it typed (no longer faint), and unticking it again gives the faint, derived state back.
  Source: MTKR-172; budgets-design §4.2 ("a refund switch (shown on incomes into an account)"); CLAUDE.md UI rules (derived values look derived).
- **TXN-03.12** (data) Save writes the switch only when it was ticked or unticked against what the category says (true: a refund, false: earnings); left alone it saves none (the row follows its category, also when the category's flag changes later). An expense or a transfer saves none (the repository stores none on a row that is no income, and clears it when an update turns an income into a transfer, so such a row opens with no change), and a kind switch keeps the typed switch for coming back. A saved income opens with its switch as saved and writes it again only when it changed; the value syncs with the row. What it does to budgets is GAUGE-02.8.
  Example: a Salary income saved with the switch ticked reopens ticked and unchanged; unticking it and saving makes the row follow its category (earnings) again.
  Source: MTKR-172; budgets-design §4.2; CLAUDE.md (Sync tables, `transactions.is_refund`, migration 012).
- **TXN-03.13** (data) A kind switch in a new dialog keeps derived values derived and never hides a typed amount: switching a transfer to an expense or income leaves the price's currency following the account (typed only when the amount's currency differs from what it would follow, or when it was typed before the switch), and switching a lone price to a transfer puts it on the account that stays only when its currency is that account's, else it stays on its own side where it shows. A price currency typed before a round trip (expense to transfer and back) stays typed.
  Example: a EUR to EUR transfer of 50 € switched to Expense, then the account changed to a GEL card: the price follows to GEL. An expense of 50 typed on a EUR account, switched to Transfer and back, then a GEL card picked: it saves 50 EUR, not 50 GEL.
  Source: MTKR-208, MTKR-263; design §12 "Limits found" (Amounts); TXN-05.5.
- **TXN-03.14** (screen) When an account picker's list is empty (no active account), the list offers a Button "Add an account". It opens the account dialog on top of the transaction dialog; on Save the dialog returns with the new account picked on that side, and the amount and everything else typed are kept.
  Example: on a fresh app the user presses Add, types 12.50 and opens the account list: it holds only "Add an account"; they make Wallet EUR and land back with Wallet picked and 12.50 still typed.
  Source: MTKR-278; UX review 2026-12-13 (first-run-account-dead-end).
- **TXN-03.15** (data) In a new transaction with no account from the list (TXN-03.6) and none last used on this device for that side, exactly one active account is filled in as derived: faint, its source named "your only account". With no account, or two or more, nothing is filled in. A transfer never gets the same account on both sides.
  Example: Wallet is the only account and nothing was saved yet: a new expense opens on "Wallet · your only account"; once an expense is saved from Wallet the source reads "last used".
  Source: MTKR-278; UX review 2026-12-13 (only-account-not-prefilled).
- **TXN-03.16** (data) [retired 2026-12-16: replaced by TXN-03.25; MTKR-314 put a transfer's merchant under "More fields", not behind "+ Merchant"] In a new expense the merchant is pre-filled, derived, "the list's merchant", when the Transactions list is filtered to exactly one merchant, and it brings that merchant's default category as derived (TXN-01.3). Only a live, not archived merchant is filled; it wins over the merchant a matched place would bring, and the place still fills from the position. A new income or transfer is not given it (its merchant field is hidden behind "+ Merchant"). It follows its source like any derived value: switching the kind re-applies the rule, and typing over it makes it typed.
  Example: the list is filtered to Rewe alone (default category Groceries): a new expense opens with Rewe "the list's merchant" and Groceries "Rewe's default". With Rewe and dm both picked, nothing is filled. At a matched place of dm, the merchant is still Rewe and the place is dm's.
  Source: MTKR-278; UX review 2026-12-13 (filtered-list-no-merchant-category-prefill), Pavel: "Good idea, thanks."
- **TXN-03.17** (data) In a new expense or income the category is pre-filled, derived, "the list's category", when the list is filtered to exactly one category, and only when it fits the kind the dialog opens with: a non-income category for an expense, an income category for an income (a transfer gets none). Only a live, not archived category is filled. When a merchant is filtered too, the list's category wins over the merchant's default. It follows its source like any derived value: switching the kind re-applies the rule, and typing over it makes it typed.
  Example: the list is filtered to Groceries alone: a new expense opens in Groceries "the list's category"; switched to Income it shows no category (Groceries is not an income category). Filtered to Salary (an income category), a new expense is not given it and a new income is.
  Source: MTKR-278; UX review 2026-12-13 (filtered-list-no-merchant-category-prefill), Pavel: "Good idea, thanks."
- **TXN-03.18** (data) A transfer's category is optional: a new transfer starts with none, and Save writes it with none, or with the category the user picks. On a transfer the empty category field is never marked missing.
  Example: a new transfer of 200.00 € from Card to Savings with the category left empty saves with no category; the same transfer with Savings picked saves in Savings.
  Source: MTKR-291 (Pavel, 2026-12-14: "Expenses and incomes always must have a category. Transfers and corrections normally don't have it. Though they may."); category-optional-design §2, §3.
- **TXN-03.19** (data) Switching a transfer with no category to an expense or an income leaves the category empty, and Save asks for one ("Pick a category to save"); no category is invented. A category the transfer had stays, unless it was deleted: a deleted category a transfer held counts as none on the expense or income it becomes. An expense or an income that already held a deleted category keeps it, as every row keeps its deleted tags (an Undo of the row's delete can bring it back after its category was deleted).
  Example: a transfer of 50.00 € from Wallet to Savings with no category, switched to Expense, shows no category, and Save says "Pick a category to save"; the same transfer in Savings switched to Expense keeps Savings. A transfer in "Old savings (deleted)" switched to Income shows no category and asks for one. An expense in Hobby, deleted, then Hobby deleted in another tab, then the expense brought back by Undo: it shows Hobby, and a note added to it saves.
  Source: MTKR-291 (calls made: "switching kinds invents no category"); category-optional-design §2, §7; the T1 review (2026-12-15: Undo revives a row without the rules).
- **TXN-03.20** (screen) A new transaction's switch chooses Expense (the default), Income, Transfer or Correction (a balance correction, ACCT-07.17); an edit's, and an imported line's, chooses among the first three. For a transaction the kind follows from which sides are accounts, so the switch only chooses which account fields show. Amounts are typed without a sign and the kind gives the direction, shown as a faint − or + before the amount (none for a transfer).
  Example: Expense with 12.50 typed shows −12.50 faint; switching to Income shows +12.50; a transfer shows no sign. Opening a saved expense shows no Correction in the switch.
  Source: design §6.1; UX3; category-vs-tag-decisions §2.8; MTKR-313 (Pavel, 2026-12-16: "I expect a fourth switch to be added").
- **TXN-03.21** (data) Switching a new dialog between Correction and a transaction kind keeps what fits both: the account (an expense's, an income's or a transfer's From), the day and time typed, the zone picked and the note. A transaction's amount never becomes the correction's "I have"; what was typed for one side only (the transaction's amount and category, the correction's "I have" and category) waits there for a switch back.
  Example: a new expense of 12.50 from Wallet with 13:30 typed and the note "wallet count", switched to Correction, shows Wallet, 13:30 and the note, with "I have" empty; 80 typed there and the switch back to Expense shows 12.50, Wallet, 13:30 and the note; Correction once more shows 80.
  Source: MTKR-313 (the coordinator's call, 2026-12-16: "keeps what still fits (account, moment, note), like the other switches (TXN-03.2)"); TXN-03.2.
- **TXN-03.22** (screen) The merchant field shows for expenses; on an income it hides behind a small "+ Merchant" button unless it already has a value (a refund needs it); on a transfer it waits under "More fields" (TXN-03.23).
  Example: a new income shows "+ Merchant"; pressing it shows the merchant field; an income with Amazon saved opens with the field showing. A new transfer shows no merchant field and no "+ Merchant", only "More fields".
  Source: design §6.4; category-vs-tag-decisions §2.6; design §12 (Layout: "+ Merchant" placement); MTKR-314 (Pavel, 2026-12-16: "Okay, for "Income", let's show "refund" checkbox only after the "+ Merchant" was added to the form. For "Transfer", let's hide "Category" and "Place" in addition to "Merchant".).
- **TXN-03.23** (screen) On a transfer, Merchant, Category and Place wait under "More fields", a Button right after To: pressed, it gives way to the three fields there, together, for the rest of this opening. They show by themselves when one of them holds something (a category, a split, a merchant, a place, an imported line's hint, text not yet a value) or when a refused Save points at one of them, and once shown they never hide again in this opening, a value cleared included. Amount, From, To, When, Tags and Note stay in view; on the phone the chip row has no Place chip on a transfer. An expense and an income show their fields as before.
  Example: a new transfer from Card to Savings shows Amount, From, To, "More fields", When, Tags and Note; pressing "More fields" shows Merchant, Category and Place under To. An expense in Groceries switched to Transfer shows Category with Groceries at once; clearing it leaves the three fields in view.
  Source: MTKR-314 (Pavel, 2026-12-16: "Okay, for "Income", let's show "refund" checkbox only after the "+ Merchant" was added to the form. For "Transfer", let's hide "Category" and "Place" in addition to "Merchant".); the coordinator's calls, 2026-12-16 (closed by default; opening by itself on a value or a validation reason; the phone's chips keep working). Claude's calls: one-way like "+ Merchant" (no Button to close it again), and the three fields stand together under To on both layouts.
- **TXN-03.24** (screen) An income's "Refund" switch (a checkbox under the fields, on phone and PC) shows only once a merchant is in the form: "+ Merchant" pressed, or a merchant held (an edit, an imported line); it also shows when the row holds the switch already (stored, or ticked before a kind switch). An expense and a transfer show none. Shown, it behaves as before: until the user ticks or unticks it, it shows what the category says in the fainter look of a derived value, with the reason beside it: unticked when every category of the row is an income category, ticked otherwise (no category yet is ticked). A split whose parts disagree is mixed: neither pick is derived, a faint line names the mix ("Mixed: Salary is earnings, Groceries a refund"), the parts count one by one (GAUGE-01.6) until a pick, and either pick (refund or earnings) is stored as typed and counts the whole row. A category made in the dialog on an income starts as an income category (TAGS), so it counts. Picking what the category already says (not on a mixed split) puts the switch back to derived.
  Example: a new income in Salary shows no "Refund"; after "+ Merchant" it shows "Refund" unticked and faint with "Salary is an income category"; picking Groceries ticks it with "Groceries is not an income category". A saved income with no merchant and the switch ticked opens with "Refund" ticked.
  Source: MTKR-314 (Pavel, 2026-12-16: "Okay, for "Income", let's show "refund" checkbox only after the "+ Merchant" was added to the form. For "Transfer", let's hide "Category" and "Place" in addition to "Merchant".); MTKR-172; budgets-design §4.2 ("a refund switch (shown on incomes into an account)"); CLAUDE.md UI rules (derived values look derived).
- **TXN-03.25** (data) In a new expense the merchant is pre-filled, derived, "the list's merchant", when the Transactions list is filtered to exactly one merchant, and it brings that merchant's default category as derived (TXN-01.3). Only a live, not archived merchant is filled; it wins over the merchant a matched place would bring, and the place still fills from the position. A new income or transfer is not given it (an income's merchant field is hidden behind "+ Merchant", a transfer's under "More fields": TXN-03.22, TXN-03.23). It follows its source like any derived value: switching the kind re-applies the rule, and typing over it makes it typed.
  Example: the list is filtered to Rewe alone (default category Groceries): a new expense opens with Rewe "the list's merchant" and Groceries "Rewe's default". With Rewe and dm both picked, nothing is filled. At a matched place of dm, the merchant is still Rewe and the place is dm's.
  Source: MTKR-278; UX review 2026-12-13 (filtered-list-no-merchant-category-prefill), Pavel: "Good idea, thanks."; MTKR-314 (Pavel, 2026-12-16: "For "Transfer", let's hide "Category" and "Place" in addition to "Merchant".").

- **TXN-03.26** (screen) Each option of an account picker shows the account's own icon, drawn as the Accounts page draws it (small, in the account's colour), and at its right the account's balance in its own currency, as the Accounts page shows it (`shownBalance`: it follows the device's Balances setting, "Up to today" or with the later rows, and "Hide amounts"). The balance is secondary text, fainter than the name. The picker is one widget: the Import page's account questions show the same.
  Example: with Revolut holding 123.45 EUR, its option reads the wallet icon, "Revolut" and "123.45€" at the right; with the Balances setting "Up to today", a purchase dated next week is not in that number.
  Source: MTKR-374 (Pavel: "show current balance on each of the account", "UPD: Also, show the icon, like in merchants and categories"); coordinator decisions 2026-12-23.

- **TXN-03.27** (screen) The field of an account picker (the PC's labelled row) shows the picked account's icon before its name. The phone's one-line form ("from Revolut EUR") shows no icon: the line is short.
  Example: Revolut picked on the PC: the field reads the wallet icon and "Revolut"; on the phone the line reads "from Revolut".
  Source: MTKR-374.

- **TXN-03.28** (screen) The balance and the icon are not part of an account option's name: a screen reader names the option by the account's name (and, for a suggestion, its reasons), and picking, type-ahead and order are unchanged (TXN-03.4, TXN-07.13).
  Example: the option of Revolut is named "Revolut", not "Revolut 123.45 euros".
  Source: MTKR-374.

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
- **TXN-05.2** (calc) In a new transaction the second amount is filled in at the applied rate of the transaction's date, else at the newest earlier applied rate, shown faint with its source named ("from the rate of 26 Oct"); it follows the date and the other amount until typed. See also TZ-08.2.
  Example: rate 1 EUR = 400 AMD on 26 Oct and none for 1 Nov: a new expense of 800 AMD on a EUR account dated 1 Nov shows 2.00 € "from the rate of 26 Oct"; typing 480 AMD changes it to 1.20 €.
  Source: design §6.2; exchange-rates-decisions "Transactions" (the form pre-fills the second amount from the applied rate of the transaction's date); plan Task 4.
- **TXN-05.3** (calc) A date after today derives the second amount from the newest rate up to today, never from a later one.
  Example: today is 9 Dec, the newest rate is 1 EUR = 400 AMD of 9 Dec, and a planned expense of 800 AMD is dated 20 Dec: its derived account amount is 2.00 €.
  Source: plan Task 4 (`rateDay` is never after today, as the list). See also TZ-08.3.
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
- **TXN-05.13** (data) In an edit, changing the account to one in another currency drops the typed amount on that side, the other amounts stay, and Save is refused with "Type the amount in <currency> to save" until it is typed again; this is the one exception to TXN-12.2.
  Example: a saved 20.00 € expense on Revolut EUR is moved to a GEL card in an edit: the account amount is emptied, the price and the other amounts stay, and Save asks for the amount in GEL.
  Source: design §5 (changing one field never changes another); TASKS To Do "Transaction dialog" follow-ups (Amounts: a row whose account side is in another currency than its account refuses Save). App today (2026-12-10): in an edit, an account moved to another currency drops the typed amount on that side and Save is refused with "Type the amount in <currency> to save"; the other amounts stay, `src/transactions/draft.ts:501-513,749-756`. Claude's call 2026-12-10: keep as the app does it. app (2026-12-10): `src/transactions/draft.ts:501-513,749-756`, pinned by `src/transactions/__tests__/draft.spec.ts:829`.

## TXN-06 Split a purchase over categories
The user buys several kinds of things on one receipt and gives each kind its share of the amount.
Where: the transaction dialog's category field and split editor (phone and PC)

- **TXN-06.1** (data) An expense or an income has at least one category, and a single category holds the whole amount, both sides. (A transfer may have none: TXN-03.18.)
  Example: Rewe, 84.30 € with the category Groceries is saved as one part: Groceries 84.30 €. Saving an expense with no category is refused.
  Source: category-vs-tag-decisions §2.2, narrowed by MTKR-291 (Pavel, 2026-12-14: "Expenses and incomes always must have a category. Transfers and corrections normally don't have it. Though they may."); design §8; REQUIREMENTS "Categories".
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
- **TXN-06.11** (data) Removing parts down to one goes back to a single category (typed); a split with one untyped part saves as a single category; removing the last part leaves an empty split that asks for a category on an expense or an income (on a transfer: TXN-06.16).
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
- **TXN-06.15** (screen) In an edit, a part amount typed in this dialog keeps its exact digits when the layout swaps (a phone turning across `md`); a part not typed here stays shown rounded.
  Example: a saved 33.333334 € part, typed over as 33.333, still shows 33.333 after the swap; its saved sibling shows 66.67 €.
  Source: MTKR-207; design §12 (Limits found).
- **TXN-06.16** (data) A transfer's split may hold one part with no category, shown as "No category": splitting a transfer that has none makes it the first part, clearing a part's category makes it that part (a second part cleared is added to it), and a split left with no part, or with that part alone, saves with no category. On an expense or an income a part with no category refuses Save with "Pick a category to save".
  Example: an imported ATM withdrawal stored as no category 100.00 € → 100.00 € and Bank fees 2.00 € → 0.00 € opens as a split of "No category" 100.00 € and Bank fees 2.00 €, and saves unchanged; switched to Expense, Save says "Pick a category to save".
  Source: MTKR-291 call 2 A (Pavel, 2026-12-15: the moved amount is "a part with no category" beside the fee part); category-optional-design §3, §9.
- **TXN-06.17** (screen) [retired 2026-12-19: replaced by TXN-06.21; MTKR-329 gave every part a picker, so "A part with a category keeps its name" no longer holds] A split part with no category of its own (a transfer's "No category" part, the part an expense or an income still lacks a category for, or an imported line's part waiting on its fee question, STAGE-04.16) shows a category picker where its name is, the name as its placeholder. A category picked or created there becomes that part's, its amounts and its place in the split kept; Remove stays beside it. The picker offers no category another part of the split has. A part with a category keeps its name.
  Example: an imported interest line of 0.31 € gross with 0.01 € tax withheld opens as "No category" 0.31 € and Taxes −0.01 €; Interest picked in the first part's picker makes it Interest 0.31 € and Taxes −0.01 €, and the line no longer lacks a category. On a transfer of "No category" 200.00 € and Bank fees 2.00 €, Savings picked gives Savings 200.00 € and Bank fees 2.00 €.
  Source: MTKR-323 (Pavel, 2026-12-15: "I cannot change the one of the split categories. It says "no category" – and I cannot change it, only delete?").

- **TXN-06.18** (screen) Every split part has a category picker, a part that already has a category too: it shows the category, and a category picked or created there replaces the part's, its amounts and its place in the split kept. The picker offers no category another part of the split has.
  Example: Groceries 60.00 € and Office 80.00 €; Clothing picked in the Groceries part's picker makes Clothing 60.00 € and Office 80.00 €, in the same order.
  Source: MTKR-329 (follows MTKR-323).

- **TXN-06.19** (screen) A part's picker opens its list when the user types or uses its dropdown Button, not when it only gets the focus, so tabbing through the parts opens no list. Its accessible name says which part it is: "Pick a category for part 2".
  Example: Tab from the first part's amount to the second part's picker leaves no list open; typing "gro" lists Groceries.
  Source: MTKR-329 (MTKR-323 review).

- **TXN-06.20** (screen) A Save refused because a split part has no category (on an expense or an income) puts the focus on the picker of the first such part, and marks it, not on "Add a category".
  Example: Interest 0.31 € and a "No category" part on an expense: Save focuses the "No category" part's picker.
  Source: MTKR-329 (MTKR-323 review).

- **TXN-06.21** (screen) A split part with no category of its own (a transfer's "No category" part, the part an expense or an income still lacks a category for, or an imported line's part waiting on its fee question, STAGE-04.16) shows its name as the placeholder of its category picker. A category picked or created there becomes that part's, its amounts and its place in the split kept; Remove stays beside it. The picker offers no category another part of the split has.
  Example: an imported interest line of 0.31 € gross with 0.01 € tax withheld opens as "No category" 0.31 € and Taxes −0.01 €; Interest picked in the first part's picker makes it Interest 0.31 € and Taxes −0.01 €, and the line no longer lacks a category.
  Source: MTKR-323; MTKR-329 (replaces TXN-06.17, which also said a part with a category shows only its name).

## TXN-07 Pick or create a merchant, category, place, journey or #tag
The user names who was paid, what kind of spending it was and what else it belongs to, by picking or typing, and a name that does not exist yet can be made on the spot.
Where: the transaction dialog's pickers (phone and PC)

- **TXN-07.1** (screen) [retired 2026-12-13: replaced by TXN-07.15; an expense lists non-income categories first (MTKR-278)] A picker finds a tag by its name, any of its other names (synonyms, merged names) or its path, and shows the main name; focused with nothing typed it lists the kind's options in tree order, indented, with archived ones left out; the first match is highlighted for Enter.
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
- **TXN-07.9** (data) [retired 2026-12-23: replaced by TXN-11.16 for the description, which may now have several lines (MTKR-378); the #tags part stays as it was] Plain #tags: any number, as chips with autocomplete; the description is optional, one line, and empty is stored as no value.
  Example: #weekly-shop and #mia added as two chips; a description left empty saves as none.
  Source: design §6.9; CLAUDE.md "SQLite Conventions" (optional text stored as NULL).
- **TXN-07.10** (screen) An edited row whose auto note (what an import read) has something to show shows it read-only as "Auto note", faint, selectable and never saved back; a new transaction never shows it.
  Example: a row made by an import shows an Auto note under its Note on the PC; editing the Note and saving leaves the auto note as it was.
  Source: design §6.9, §12 ("The auto note", Pavel, 2026-11-03).
- **TXN-07.11** (screen) Clearing a derived merchant, place or category leaves it empty; erasing is typing "none".
  Example: the merchant Rewe is filled in faint from the place; the user clears it: no merchant is saved, and picking another place later does not bring one back unless the place gives one (see the gap TXN-01.5 for a late fix).
  Source: category-vs-tag-decisions §2.3 ("Clearing a field counts as typing: the user chose none").
- **TXN-07.12** (screen) A picker that leaves a tag out (one already chosen, or the tag being edited) lists its children one level up, as it does under an archived parent: the left-out tag is not shown and the children's indent counts only the tags listed above them.
  Example: with Food left out, Food › Groceries is listed at the top level and Food › Groceries › Bread one level in.
  Source: MTKR-239.
- **TXN-07.13** (screen) Tab in a picker with its list open (account, merchant, category, place, journey, #tags; the currency field excepted, TXN-11.14) picks the highlighted existing option and moves the focus to the next field in one press. Tab never creates a tag: with a "Create …" option highlighted it only moves on, and the typed text is left to the field's blur (TXN-07.8). Shift+Tab moves back and picks nothing. Enter keeps its meaning (TXN-11.6): it picks and stays.
  Example: in Merchant, "taxi" with Demo Taxi Co highlighted, Tab: the merchant is Demo Taxi Co and the cursor is in Category, so the next typing goes there; with "Zebra" typed and Create “Zebra” highlighted, Tab creates nothing.
  Source: MTKR-278; UX review 2026-12-13 (tab-in-open-picker-does-not-move-on).
- **TXN-07.14** (screen) A tap or a click on a one-value picker that holds a value (merchant, category, place, journey) selects its whole text and opens its list of options (the Place field keeps its list shut where nearby places show), so typing replaces the value and the alternatives are one tap away. Reaching it by Tab only selects the text, as before.
  Example: the merchant "Demo Corner Cafe" came from the place; tapping it selects the name and lists the merchants, and typing "taxi" gives "taxi", not "Demo Corner Caftaxie".
  Source: MTKR-278; UX review 2026-12-13 (tapping-prefilled-merchant-appends).
- **TXN-07.15** (screen) A picker finds a tag by its name, any of its other names (synonyms, merged names) or its path, and shows the main name; focused with nothing typed it lists the kind's options in tree order, indented, with archived ones left out; the first match is highlighted for Enter. In the dialog's category picker (and the split's Add a category) the order follows the transaction's kind: an expense lists the non-income categories first and the income ones after, an income the reverse, each group in tree order; a transfer keeps plain tree order. Typed results keep their ranking inside each group, the kind's group first. A branch is never split: a category goes by its top-level ancestor's income flag, so a sub-category with a different flag stays under its parent.
  Example: a new expense's empty Category list starts "Demo Food, Demo Groceries, Demo Restaurants…" and ends with "Demo Earnings, Demo Salary"; for a new income it starts "Demo Earnings, Demo Salary", then "Demo Food…".
  Source: MTKR-278; UX review 2026-12-13 (income-categories-first-in-expense), Pavel: "Oh, good finding! Thanks!"
- **TXN-07.16** (screen) When no category exists (none live and not archived), a category picker still opens its list on focus, and the list says "Create new categories on the Tags page"; "Tags page" is a link to the Tags page with the Tags navigation icon. When the typed text also offers "Create …", the line sits below that option. Once a category exists the line is gone; other kinds of picker never show it.
  Example: in a fresh app, focusing the transaction dialog's Category shows the one line; typing "Food" shows Create “Food” and the line under it.
  Source: MTKR-289 (Pavel, 2026-12-13, from MTKR-288).

- **TXN-07.17** (screen) In a merchant picker's list, each merchant that has a live, unarchived place (a place whose merchant it is) shows, at the right of its name, how far it is from the device's position: the distance to the centre of its nearest such place, in the app's distance words (whole metres below a kilometre, "250 m"; kilometres with at most one decimal from there, "1.3 km"). It uses the dialog's own position (no new permission request). No other kind of picker shows a distance.
  Example: Rewe has places 1.1 km and 100 m away: its option shows "100 m". Lolita Bar's only place is 5 km away: "5 km".
  Source: MTKR-374 ("UPD2: and for merchants, add a distance, where applicable"); coordinator decisions 2026-12-23.

- **TXN-07.18** (screen) With no position known (not asked for yet, refused, or no fix), or for a merchant with no live, unarchived place, a merchant option shows no distance, and the list is otherwise as before (order included).
  Example: location refused: no option shows a distance. Web Shop has no place: its option shows none while Rewe's does.
  Source: MTKR-374.

- **TXN-07.19** (screen) The distance is a derived value: drawn in the fainter look of derived values, with its source as its hover text ("Distance from your position to the nearest place of this merchant").
  Example: hovering "100 m" on Rewe's option names where the number comes from.
  Source: MTKR-374; CLAUDE.md, "Derived values look derived".

## TXN-08 Match the place from my position
The user is standing in a shop, and the app offers the place the phone is in, plus nearby ones for when the position drifts.
Where: the transaction dialog's Place field (phone and PC)

- **TXN-08.1** (data) A new expense asks for the phone's position when it opens, and fills the place in only when the position is inside a place's circle (its own radius); places with automatic matching off are never filled in.
  Example: the place "Rewe Alexanderplatz" has a circle of 40 m and the fix is 25 m from its centre: it is filled in. At 60 m from the centre (20 m outside) it is only offered. A market with matching off is only offered.
  Source: design §6.7 (Pavel: the place's own `radius_metres`, "not the about 150 m"); category-vs-tag-decisions §2.6 (circle, kept out of matching).
- **TXN-08.2** (calc) When the position is inside several circles, the smallest circle wins; with equal radii the nearer centre; then name; then id.
  Example: the position is inside a mall's circle (120 m) and a shop's circle (15 m) within it: the shop is filled in.
  Source: design §6.7 ("my call"); TASKS Done "Places, journeys, renames and link dropdowns" (the most specific place wins).
- **TXN-08.3** (screen) The nearby places offered next to the position are up to five, the nearest first, measured from each circle's edge, within 500 m, places with automatic matching off included.
  Example: a place whose circle's edge is 300 m away is offered; one whose edge is 600 m away is not; a sixth place within 500 m is not shown.
  Source: transaction-dialog-design §6.7 ("my call on the numbers"); plan Task 14 (`NEARBY_METRES = 500`, `NEARBY_COUNT = 5`); category-vs-tag-decisions §2.6 gives "the next few nearby ones" no distance of its own, since its "about 150 m" is the threshold for filling the place in, which Pavel replaced by each place's own radius (design §6.7, TASKS Done "Transaction dialog"). The numbers stand as the design's call, unanswered; see "Declined or undecided".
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
- **TXN-08.8** (data) [retired 2026-12-13: replaced by TXN-08.11 and TXN-08.12; a new transfer now asks when it opens (MTKR-223)] A new income or transfer asks for the position only when its Place field gets the focus and only offers the nearby places: nothing is filled in; a place typed there by name still gets the position for the new place.
  Example: for an ATM withdrawal the user opens Place and sees the nearby chips; picking the ATM's place stores the place and no coordinates in the row.
  Source: design §6.7, §12 (Place); plan Task 14.
- **TXN-08.9** (screen) Which place a position falls in, and the zone a place gives, are TZ's; the place picker lists every place on focus only while the position is not being found and no chips show.
  Example: with the nearby chips showing, focusing Place lists nothing until the user types or presses the dropdown; with no position, focusing lists all places.
  Source: design §12 (Place: "The Place picker lists every place on focus only while…").
- **TXN-08.10** (data) Once the dialog is closed, a late request for the position (a focus on Place after the close) does not ask the browser for it.
  Example: the user closes the dialog and a pending Place focus handler runs afterwards: the browser's position prompt does not appear.
  Source: MTKR-227.
- **TXN-08.11** (data) A new income asks for the position only when its Place field gets the focus and only offers the nearby places: nothing is filled in; a place typed there by name still gets the position for the new place.
  Example: for a refund the user opens Place and sees the nearby chips; picking the place stores the place and no coordinates in the row.
  Source: MTKR-223 (Pavel 2026-12-13: an income rarely has a place, any behaviour is fine).
- **TXN-08.12** (data) [retired 2026-12-16: replaced by TXN-08.13 and TXN-08.14; a transfer asks for the position only when More fields opens (MTKR-314, coordinator's call)] A new transfer asks for the position when it opens, as an expense does, but only offers the nearby places as chips: nothing is filled in on its own, so no field changes by itself while the user edits; switching a new draft between kinds asks at most once.
  Example: opening a new ATM withdrawal as a transfer asks at once; inside the ATM's circle the chip "ATM here" shows and Place stays empty until it is tapped.
  Source: MTKR-223 (Pavel 2026-12-13: ask when the new-transaction dialog opens, except for incomes; MTKR-279: no derived values changing mid-edit).
- **TXN-08.13** (data) A new transfer asks for the position only when its "More fields" open, by the Button or by themselves (a category, a merchant or a place held), and then only offers the nearby places as chips under Place: nothing is filled in on its own. A new expense still asks when it opens (TXN-08.1) and an income when Place gets the focus (TXN-08.11); switching a new draft between kinds asks at most once.
  Example: a new ATM withdrawal opened as a transfer does not ask; pressing "More fields" asks, and inside the ATM's circle the chip "ATM here" shows and Place stays empty until it is tapped.
  Source: MTKR-314 (Pavel 2026-12-16: a transfer normally has no place; the coordinator's call that the prompt waits until the user opens the fields, replacing TXN-08.12).
- **TXN-08.14** (data) A place derived from the position never opens "More fields" by itself on a transfer and is not saved on one: only an expense is given a place from the position, so an expense switched to a transfer shows "More fields" closed, and a transfer saves no place unless one was typed or picked (kept as typed).
  Example: a new expense at Rewe shows "Rewe" faint; switched to Transfer, "More fields" is closed and Save writes no place.
  Source: MTKR-314 (coordinator's call, with TXN-08.13).

## TXN-09 Tag a transaction with a journey
The user is on a trip and wants new transactions to join it, or gives one transaction a journey by hand.
Where: the transaction dialog's Journey field and join offer; the switch on the Tags page's Journeys tab (TAGS)

- **TXN-09.1** (data) "On a journey" is a per-device switch, on or off and nothing more: while on, a new expense or income gets the journey under way today (the most specific, then the latest) as a derived value and the amount's currency from the journey's currency; with no journey under way nothing is filled in and the switch stays on.
  Example: Lisbon is under way and the switch is on: a new expense shows "Lisbon" faint and the price in EUR (the journey's currency). The other phone continues to Porto: this device follows to Porto by itself.
  Source: design §6.8 (Pavel, 2026-11-01: "on or off, nothing more"); category-vs-tag-decisions §2.7; TASKS Done "Places, journeys, renames and link dropdowns" (Current journey). See also TAGS-12.10 and TAGS-12.11 (the switch on the Journeys tab).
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
- **TXN-09.7** (screen) An edited row keeps its saved journey as typed and the picker holds it with its marker ("(archived)" or "(deleted)"); long journey names are not handled specially in the join offer.
  Example: A saved row's journey "Lisbon 2026" is deleted on the Tags page: the edit dialog still holds it with the deleted marker.
  Source: TASKS Done "Archive" (a picker that already holds one shows "<name> (archived)" and "(deleted)"); TASKS To Do "Transaction dialog" follow-ups (Fit: long journey names wrap the join offer). app (2026-12-10): `src/transactions/tagPicking.ts`; `src/transactions/draft.ts:231-283`.
- **TXN-09.8** (screen) Join and Not now each take the line away and, on the PC, give the focus back to the amount; on the phone the focus is left alone, since a field focused there raises the keyboard uninvited.
  Example: on a PC, Join pressed with the focus in Category leaves the cursor in the amount; on a phone, Not now leaves no field focused.
  Source: MTKR-242 (`afterOffer` in `TransactionDialog.vue`).

## TXN-10 Set the date, time and zone
The user records a purchase made earlier, a planned one, or a statement row with only a day, and wants the date and time to be what he typed. "No exact time" is a checkbox beside the time (what it stores: TZ-13.1) and "Accounted for another day" sits behind a button of that name (what it stores: TZ-06.1); the zone of a new or edited transaction is TZ-01.1 and TZ-03.1, and the When field's zone picker TXN-10.12 to TXN-10.14.
Where: the transaction dialog's When field (phone and PC); which day and zone a moment counts in is TZ's

- **TXN-10.1** (screen) [retired 2026-12-23: replaced by TXN-10.16; MTKR-375 made a new transaction open on the day of the last one saved with a picked day, within the hour, so the date no longer always starts as today] In a new transaction the date and time start as the moment the dialog opened, shown faint as "now", and typing either makes the moment typed; the moment saved while it is untyped is the moment the dialog opened.
  Example: the dialog opened at 14:32:10 and was saved at 14:40: the row's time is 14:32 (the opening moment). After the user typed 13:30, it is 13:30.
  Source: design §6.6; plan Task 4 (When: `ctx.openedAt`), Task 7; CLAUDE.md `transaction_at_source` (typed, now). See also TZ-01.2 and TZ-01.4.
- **TXN-10.3** (screen) Future dates are allowed; a planned row (a taxi tomorrow, next month's rent) is simply a row with a future date. See also TZ-01.6.
  Example: on 9 Dec a row dated 10 Dec is saved and shows in the list's future part.
  Source: design §3 (planned row), §6.6. See also TZ-04.6 and TXLIST-05.1.
- **TXN-10.4** (screen) The date is typed as an ISO date whatever the date setting, with a calendar in a popover behind "Pick a date"; the time follows the clock preference; a bad date says "Not a date: type it as 2026-10-24" and a bad time "Not a time: type it as 14:32", the text stays, and Save refuses it.
  Example: "24/10/2026" in the date shows the first message at once; Save is refused until fixed.
  Source: design §6.6, §12 (When); plan Task 16 (wording is the plan's call).
- **TXN-10.6** (screen) In an edit the title reads "Edit expense", "Edit income" or "Edit transfer" with the saved date and time under it; the kind switch sits beside it (below it on a 390 px phone). A new dialog's title is for screen readers only; the kind switch stands in for it.
  Example: an expense saved on Fri 30 Oct at 09:12 opens as "Edit expense" with "Fri, 30 Oct, 09:12" under it.
  Source: UX2, UX18; design §12 (Titles); overrides design §4's "Expense" title in editing.
- **TXN-10.8** (screen) A date-only row names the day alone in the edit title and the phone's When chip.
  Example: the edit title of a 3 Dec date-only row shows the day and no time; the chip reads "3 Dec".
  Source: design §6.6.
- **TXN-10.10** (screen) The phone's When chip reads "Now, 14:32" while derived, otherwise "Today, 14:32" or "24 Oct, 19:05".
  Example: a typed 19:05 on 24 Oct shows "24 Oct, 19:05" when the day is not today.
  Source: plan Task 16 (chip texts, the plan's call).
- **TXN-10.11** (data) The zone starts as the device's when the dialog opens (`openedAt`) and is saved as it was then, unless another is picked in the When field (TXN-10.12); a later change of the device's zone is not followed.
  Example: Opened in Berlin, saved after landing in Tbilisi with "now" untouched: the zone saved is Berlin's. Had Tbilisi been picked, it would be Tbilisi's, at the same instant.
  Source: design §6.6 (the zone is the phone's), plan Task 7 (the opening moment); TZ owns zone rules; stories-build-design §8.2. app (2026-12-11): `src/transactions/draft.ts:229` (`newDraft`), `:680-693` (the opening moment in the draft's zone); `src/views/useTransactionDialog.ts:329`.
- **TXN-10.12** (screen) The When field has a zone picker, beside "No exact time", the one picker the correction form, the import's file list and Settings use too. Its list, in order: "This device's zone (<city>, UTC±h)"; the frequent zones (the 5 zones of the most transactions, the home zone and the device's zone always, and an import file's own zone first); every zone the browser knows, by its city and its offset now; then "UTC−12" to "UTC+14". Its search finds a city, a region or an offset ("+3", "UTC+3", "-3"). Closed, it names the zone with the offset of the time shown: "Tbilisi time (UTC+4)". Escape on it, closed, closes the dialog; with its list open, the list closes first (APP-08.5).
  Example: typing "tbil" finds "Tbilisi (UTC+4)"; "Asia" finds Tokyo; "+3" finds "UTC+3" and "Moscow (UTC+3)" but not "UTC+13".
  Source: Pavel, 2026-12-10 (decisions record, TZ-01.5: "With a location (like Europe/Moscow), and with the most frequently used locations on top of the select. Or with a manual override like "UTC+3", with no location specified."); stories-build-design §8.2 ("Options, in order"); app (2026-12-11): `src/components/ZonePicker.vue:134`; `src/db/repositories/TransactionsRepository.ts:769` (`zoneCounts`).
- **TXN-10.13** (screen) A new transaction's zone is the device's, drawn faint with "This device's zone" on hover; picking another makes it typed, and picking "This device's zone" again makes it derived. There is no reset Button. A zone picked counts as something typed: closing then asks "Discard your changes?".
  Example: a new expense opened in Berlin shows "Berlin time (UTC+1)" faint; Tbilisi picked, it reads "Tbilisi time (UTC+4)" in normal text, and Close asks before it goes.
  Source: stories-build-design §8.2 ("Defaults"); Pavel, 2026-11-03 (no reset Buttons in the dialog, CLAUDE.md "Derived values look derived"); app (2026-12-11): `src/transactions/draft.ts:690` (the resolved zone); `src/components/transactions/dialog/WhenField.vue:196`.
- **TXN-10.14** (data) A whole-hour offset is picked as "UTC−12" to "UTC+14" and stored as the IANA zone `Etc/GMT∓h`, whose sign IANA inverts ("UTC+3" is `Etc/GMT-3`; UTC itself is stored as `UTC`). Everywhere the app names it, it reads "UTC+3": the picker's list and its closed field ("UTC+3 time"), a list row's hover, the import's file list and its time hint, never "GMT-3".
  Example: a purchase on a train in "UTC+3" is stored with the zone `Etc/GMT-3` at +03:00 and opens again with "UTC+3 time" in its zone picker.
  Source: stories-build-design §8.2 ("Checked for `Etc/GMT-3`"); part 2 plan Review Focus 5; app (2026-12-11): `src/format/zoneName.ts:72` (`zoneName`), `:96` (`etcZoneOf`), `:82` (`zoneTitle`, the rows' hover).
- **TXN-10.15** (screen) The calendar Button behind "Pick a date" says it is expanded (`aria-expanded`) only while the calendar is shown: it follows the popover's own opening and closing, not the click.
  Example: a click that does not open the calendar (the popover refuses it, or its opening is still under way) leaves the Button reading "not expanded"; once the calendar shows it reads "expanded", and a pick or Escape sets it back.
  Source: MTKR-240.
- **TXN-10.16** (screen) A new transaction opens on the day of the last new transaction saved with a day picked, as if that day had just been picked in the date picker; the time of day is the moment the dialog opened, and the day and time are drawn faint with "the day of your last new transaction" on hover, like the derived "now" (a phone's When chip reads "17 Mar, 14:32", not "Now"). Saved untouched, the row's day is that day and its time source is `typed`, as a day picked would give; picking another zone keeps that day's wall clock, as for a typed time (the clock of the device at opening, not moved with the zone); typing either makes the moment typed. With no remembered day the date and time start as the moment the dialog opened, as before (the row's time source `now`, untouched). Today's saved day is not remembered: a save on the day of opening forgets the remembered day.
  Example: after saving a row dated 17 Mar while it was 23 Mar, the next new expense opens on 17 Mar at the current time, faint; after a row is saved on 23 Mar, the next one opens on 23 Mar again as "now".
  Source: MTKR-375; coordinator's decision 2026-12-23.
- **TXN-10.17** (data) The remembered day lives only in this tab's memory: a reload forgets it, and so does an hour passing after the last new transaction saved. A new transaction saved on the remembered day, untouched, keeps it and starts the hour again.
  Example: a day remembered at 15:00 is gone at 16:00; a page reload at 15:30 also drops it.
  Source: MTKR-375; coordinator's decision 2026-12-23.
- **TXN-10.18** (data) Editing a saved transaction never sets or uses the remembered day: an edit shows the saved day, and the day typed in an edit is not remembered.
  Example: editing a row to 2 May leaves the remembered 17 Mar as it was; a new transaction opened after still shows 17 Mar.
  Source: MTKR-375.
- **TXN-10.19** (screen) In a date field with the caret in it, Up and Down step the part the caret is in (the year, the month or the day), wrapping within that part's range as a native date input does, with no carry into the next part; the part stays selected, so the next press steps it again, and the change is committed at once. A month step that leaves the day past the month's end takes the month's last day. The same field is in the transaction dialog, the Transactions filter bar, the correction form and the budgets' dialogs. Text that is no date leaves the keys to the browser.
  Example: on "2026-10-31" with the caret in the day, Up gives "2026-10-01" (October stays); in the month, Up on "2026-01-31" gives "2026-02-28".
  Source: MTKR-376; coordinator's decision 2026-12-23.
- **TXN-10.20** (screen) In a time field, Up and Down step the part under the caret: the hours, the minutes or, on a 12-hour clock, AM/PM, each wrapping within its own range with no carry (hours 0 to 23, or 1 to 12 keeping AM or PM; minutes 0 to 59; AM and PM swap). The part stays selected. Text that is no time leaves the keys to the browser.
  Example: "23:59" with the caret in the minutes, Up: "23:00"; "11:30 AM" in the hours, Up: "12:30 AM"; "02:32 PM" in AM/PM, Up: "02:32 AM".
  Source: MTKR-376; coordinator's decision 2026-12-23.
- **TXN-10.21** (screen) Up and Down in a date or time field are heard by that field alone: no other control's focus or value moves, the key is not passed to the dialog or page, and no calendar or list opens or closes by it.
  Example: in the dialog's date field Up changes the day; the amount, the account picker and the calendar Button stay as they were.
  Source: MTKR-376.

## TXN-11 Save, and be told what is missing
The user presses Save and either the row is written or he is told, at the field, what is missing.
Where: the transaction dialog's footer (phone and PC)

- **TXN-11.1** (data) Save is never disabled: pressing it, Enter or Ctrl/⌘ + Enter with something missing writes nothing, moves the focus to the field, selects its text, marks it with the reason under it and repeats the reason in a line above Save; before the first press nothing is marked, and after it the line follows what is still missing and goes when nothing is.
  Example: a new expense with the amount typed and no category: Save focuses the category and says "Pick a category to save" under it and above Save. Before any press the line is absent.
  Source: design "Rulings on UX round 1" (Saving blocked: overrides UX13 and §8's disabled button); §12 (Saving and refusing).
- **TXN-11.2** (data) Save refuses: no account on a side the kind needs; the same account on both sides of a transfer; a missing amount (both are needed when the currencies differ); no category on an expense or an income (a transfer may have none, TXN-03.18); parts that do not add up to both totals; text that does not parse.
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
- **TXN-11.6** (screen) [retired 2026-12-23: replaced by TXN-11.15; the note is a text area where Enter makes a newline and confirms nothing (MTKR-378); every other field keeps the rule] Enter confirms the focused field first and saves only when there is nothing to confirm: typed text (an amount, the currency, a date, a time, the note) is committed, or an open list picks its highlighted option or shuts, and that Enter saves nothing; the next Enter saves. Enter in an open picker with nothing highlighted shuts the list and saves nothing. Ctrl/⌘ + Enter commits everything and saves from any field.
  Example: the user types 84.30 in the amount and presses Enter: the amount is committed, the dialog stays; a second Enter saves. Ctrl+Enter after typing saves at once.
  Source: design §12 (Keys (UX17, changed by Pavel on 2026-11-02)); overrides UX17.
- **TXN-11.7** (screen) From `md` up the footer reads "Enter confirms, again saves · Esc closes".
  Example: on a 1280 px PC the footer shows that line; on a phone it does not.
  Source: design §12 (Keys).
- **TXN-11.8** (data) A saved transaction, a new one or an edit that wrote something, remembers the account used for each side as the device's last-used account; there is no "save and add another", since one receipt is one transaction.
  Example: after saving an expense from Wallet, the next new expense opens on Wallet "last used"; the dialog closes after Save and does not stay open for a second row. Editing an old row on Revolut EUR and saving it makes Revolut EUR the next new expense's account.
  Source: design §8; plan Task 7. app (2026-12-10): `src/views/useTransactionDialog.ts:529-552`; the memory is not limited to a saved new transaction.
- **TXN-11.9** (screen) A refused Save on the phone's second amount first turns the dashed button into its field and focuses it; a refusal that points at the dashed button makes it red.
  Example: a GEL expense with no rate on a phone: Save turns the dashed button into the field with the cursor in it, with the refusal "Type the amount in EUR to save".
  Source: plan Task 11; design §12 (Amounts and currencies).
- **TXN-11.10** (data) When the new tags a write carries include one whose parent is also new (same kind), the parent is inserted first, whatever the order the tags were given in; across kinds the order stays category, tag, journey, merchant, location.
  Example: a new category "Cafe" and a new sub-category "Espresso" under it given child first: both are saved, with Espresso under Cafe. The dialog itself makes only top-level tags, so this guards the repository's API.
  Source: MTKR-233.
- **TXN-11.11** (screen) [retired 2026-12-12: replaced by TXN-11.14; MTKR-264 found that a first match by name only (ETH, whose first match was ANG) was picked too] Enter in the currency field, with its list open, picks the list's first match (as the tag pickers do), so the next Enter saves; with no list open, Enter still commits the typed code.
  Example: the user types "ge" and presses Enter: the field reads GEL and nothing is saved; a second Enter saves, or is refused for the missing account amount.
  Source: MTKR-203; design §12 "Limits found".
- **TXN-11.12** (screen) In the account picker a space typed while a type-ahead is running (a key less than half a second before) continues it instead of picking; with no type-ahead running, Space keeps its meaning of opening the list or picking the highlighted account.
  Example: with accounts "Demo EUR" and "Demo USD", typing "Demo USD" quickly highlights Demo USD, and Enter picks it; Space after "Demo" does not pick Demo EUR.
  Source: MTKR-203; design §12 "Limits found".
- **TXN-11.13** (screen) A kind switch takes the reason of a refused write away, in a saved transaction as in a new one: the reason was about the other kind. What was typed stays.
  Example: an edit of a saved expense fails to save with "Could not save. disk full"; switching to Income removes the message, and the typed amount is still there.
  Source: MTKR-242 (`pickKind` in `TransactionDialog.vue`).
- **TXN-11.14** (screen) Enter in the currency field, with its list open, picks the list's first option only when that is a code starting with the typed text (the typed code itself, or a longer one); an option that matches by name only is never picked, so Enter keeps the typed text as a custom code. Tab never picks an option: the typed text stays and is committed on leaving the field.
  Example: "eu" and Enter picks EUR; "ETH" and Enter keeps ETH (not ANG, whose name holds "eth"); "SOL" and Tab keeps SOL (not PEN).
  Source: MTKR-264; MTKR-203.
- **TXN-11.15** (screen) Enter confirms the focused field first and saves only when there is nothing to confirm, as TXN-11.6 said, and Ctrl/⌘ + Enter commits everything and saves from any field, except in a note. A note (the transaction's, and both notes of the correction form) is a text area that grows with its text up to about five lines and then scrolls; in it Enter, Shift+Enter, Ctrl+Enter and ⌘+Enter all insert a newline and never save or confirm anything. The user leaves it by Tab or a click and saves with Save, or with Enter or Ctrl/⌘ + Enter from another field.
  Example: in the Note, "Lunch", Enter, "with Anna" makes two lines and the dialog stays open; Tab to the amount and Enter saves.
  Source: MTKR-378; supersedes TXN-11.6.
- **TXN-11.16** (data) A note is saved exactly as typed, newlines included (LF as the browser types them, a CR or CRLF from an older or imported text), without trimming or changing them; only an empty note is stored as no value, so a note of only newlines is stored as it is. It reads back identical from the local database, the GitHub CSV files (the field is quoted), the SQLite-blob upload and a sync merge, with the same row hash on both sides, and the dialog opens it again with its lines.
  Example: "Lunch⏎with Anna⏎" is saved with its trailing newline and opens with it; a second device syncing it holds the same text and sees no conflict.
  Source: MTKR-378 (the coordinator's decision of 2026-12-23); CLAUDE.md "SQLite Conventions" (optional text stored as NULL). A correction's note is trimmed when saved, as before (`useCorrectionEntry`).
- **TXN-11.17** (screen) Wherever a note is listed (the Transactions rows, full and compact, the import's review and result rows, the phone's Note chip, a balance correction's row) it is one line: each newline, with the blanks around it, shows as one space, and the row's own truncation applies. Where it is shown whole (the dialog and the correction form) its lines stay.
  Example: "weekly shop⏎with Anna" shows as "weekly shop with Anna" in a row and with two lines in the dialog.
  Source: MTKR-378.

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
- **TXN-12.4** (data) Editing keeps the saved position coordinates, the saved zone and the saved auto note; the coordinates and the auto note have no field in the dialog, and the zone changes only when another is picked in its field (TZ-03.1, TZ-03.2, TXN-10.12).
  Example: an expense saved with coordinates keeps them when only its category is changed; its zone stays the saved one unless another is picked.
  Source: design §6.7; plan Task 7 (`toPatch` keeps the zone); stories-build-design §8.2.
- **TXN-12.5** (screen) An archived account the row already has shows as "<name> (archived)"; a deleted or archived tag the row refers to stays held in its picker with its marker, so reopening shows what was saved.
  Example: a row on the archived "Old card" opens with "Old card (archived)"; changing another field keeps the account.
  Source: design §6.3; plan Task 18; TASKS Done "Archive" (heldOption).
- **TXN-12.6** (data) An edit is a normal edit: it stamps the row as changed so it syncs, and balances are rebuilt in the same write.
  Example: changing an expense from 12.50 € to 10.00 € on an account at 87.50 € makes the account 90.00 € (100.00 − 10.00) at once.
  Source: design §4, §9 (restore "as a normal edit that syncs"); CLAUDE.md "Cached (derived) columns".
- **TXN-12.7** (sync) [retired 2026-12-13: replaced by TXN-12.8, TXN-12.9 and TXN-12.10; MTKR-171, Pavel chose a banner and "overwrite on save"] An open edit is not watched: the draft keeps its stored baseline and Save writes its patch against the row read at opening. This is the "Later" decision (Pavel, 2026-11-01).
  Example: The laptop deletes a row while the phone has it open for editing: the phone's dialog is not told, and its Save writes against the row as read at opening.
  Source: design §2 (non-goals); TASKS To Do "Transaction dialog" (Later; Pavel, 2026-11-01). app (2026-12-10): `src/views/useTransactionDialog.ts:315-370,503-520`.
- **TXN-12.8** (sync) After every sync that merged rows, in this tab or announced by another (TXLIST-17.4), an open edit reads its row again. When another device changed the row since the dialog opened, the dialog says above Save "This transaction was changed on another device after you opened it. Saving your changes replaces that version with what you see here." and keeps showing the row as it opened, with what was typed. The device is not named: a row does not record which device changed it. A sync that left the row as it opened, and the dialog's own Save, show nothing.
  Example: the phone has lunch, 12.50 €, open; the laptop changes it to 15.00 € and syncs, and the phone syncs. The phone's dialog still shows 12.50 €, with the banner above Save.
  Source: MTKR-171 (Pavel, 2026-12-13: "Implement the "banner (can we show the device id that did the change? ok if not) + overwrite on save"").
- **TXN-12.9** (sync) After a change on another device, Save writes the row as the dialog shows it, the last edit winning: the row as it opened with the changes made in the dialog, over every field the dialog shows that the other device changed, those not touched in the dialog too. The coordinates and the auto note, which have no field (TXN-12.4), and a transfer's journey, which the dialog does not show for it, keep what the other device left. A field not touched in the dialog that names a tag deleted or merged into another since the dialog opened keeps what the row holds now (the tag it went into), and so do the amounts when the categories are kept so; a field touched in the dialog is refused for a deleted tag as any Save is. Save with nothing changed in the dialog writes nothing, and the other device's change stays. Save reads the row again first, so a change merged but not yet announced is written over too.
  Example: the laptop changed lunch to 15.00 € and its note to "from the laptop"; the phone, which opened it at 12.50 € in Groceries with the note "lunch", changes the note to "lunch with Anna" and saves: the row is 12.50 € with "lunch with Anna". Had the phone changed nothing, Save would leave 15.00 € and "from the laptop". Had the laptop merged Groceries into Food instead, the phone's Save of the note would keep Food.
  Source: MTKR-171 (Pavel, 2026-12-13: "For now, let's just overwrite on save. "Last edit wins", even if it was not exactly on top of the previous."); a better solution is planned for v1.1.
- **TXN-12.10** (sync) When another device deleted the row, the open edit says above Save "This transaction was deleted on another device after you opened it. It can no longer be saved; close to leave it deleted.", Delete goes from the footer, and a Save with something typed refuses with "Could not save. This transaction was deleted on another device after you opened it." The row stays deleted as merged, and what was typed stays in the dialog, so closing asks "Discard your changes?". A Save with nothing typed writes nothing and closes, as any Save with nothing changed does.
  Example: the laptop deletes lunch while the phone has it open; after the sync the phone's dialog names the delete, and a Save there writes nothing and brings nothing back.
  Source: MTKR-171 (the ticket's recommendation for a deleted row, "a "deleted elsewhere" notice with Save disabled"; Save is never disabled in this dialog, TXN-11.1, so it refuses with the reason).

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
- **TXN-13.5** (screen) From `md` up the toast shows the key, and Ctrl/⌘ + Z undoes while it shows, except in a text field or with a dialog open. With several toasts showing, only the newest shows the key and takes it (TXN-13.8).
  Example: on a PC, after Delete, Ctrl+Z on the list restores the row; with the cursor in the search box it does not.
  Source: design §12 (Delete and Undo).
- **TXN-13.6** (screen) A failed Undo keeps the toast with "Could not undo. <reason>" and the Undo button to retry.
  Example: the restore fails: the toast stays, with the reason and Undo.
  Source: design §12 (Delete and Undo).
- **TXN-13.7** (data) After the 10 seconds the toast is gone and the dialog offers no way back; the row stays deleted (a soft delete that syncs).
  Example: ten seconds after deleting, the row is not in the list and no Undo shows.
  Source: design §9 (Undo for 10 seconds, "my call on the form and the time").
- **TXN-13.8** (screen) Each delete gets a toast of its own, with its own Undo and its own 10 seconds: a second delete within the first one's time leaves the first toast, the toasts stack with the newest at the bottom, and only the newest shows Ctrl/⌘ + Z and takes it (TXN-13.5). An Undo, a failed Undo (TXN-13.6) or the time running out touches only its own toast, and each Undo restores its own kind, a transaction or a balance correction. Leaving the page takes every toast away, and the rows stay deleted. A row another tab brought back (a sync merged its restore in) loses its toast when the list reads again, as its Undo would do nothing; the other toasts stay. A row deleted again while its toast shows gets a new toast at the end with the whole 10 seconds, the old one gone.
  Example: the user deletes a coffee of 3.20 €, then 6 seconds later a bus ticket of 2.90 €: two toasts show, the coffee's with 4 s left and the ticket's with 10 s. Ctrl+Z brings the ticket back and the coffee's toast stays, its Undo still there for 4 s.
  Source: design §9, §12 (Delete and Undo): one toast is described. Claude's call 2026-12-10: a second delete keeps the first row's Undo. stories-build-design §2.3, §4.3 (2026-12-10). app (2026-12-10): `src/views/TransactionsView.vue:930-998,1162-1182`; `src/components/transactions/UndoToast.vue:21-25,52`.
- **TXN-13.9** (data) A delete that fails says "Could not delete. <reason>", keeps the row and the open draft, and changes nothing; the next press deletes it.
  Example: the write fails with "disk full": the dialog shows the reason, the row is still in the list, and Delete pressed again deletes it and clears the reason.
  Source: MTKR-242 (`deleteRow` in `useTransactionDialog.ts`).

## TXN-14 Use it on the phone and on the PC
The user records at the till on a phone with the number pad open, and works through a statement by keyboard on a PC.
Where: the transaction dialog's two layouts (phone below the md width, PC from it)

- **TXN-14.1** (screen) On the phone the amount is the largest thing on screen with a faint − or +, the account sits on one line under it ("From which account?" when empty), Save is at the bottom, full width, above the keyboard, and the close button is at the top left.
  Example: at 390 × 844 the Save button's bottom edge is at or above the number pad's top when the visual viewport is 520 px high.
  Source: UX1, UX3, UX4; design §12 (Layout: an empty account line); plan Task 11.
- **TXN-14.2** (screen) [retired 2026-12-16: replaced by TXN-14.15; MTKR-314 took the Place chip off a transfer] On the phone, When, Place, Journey, Tags, Note and Accounted for are chips showing their current values (faint if pre-filled); an empty one is an outlined "+ Tags"-like chip, and tapping a chip opens that field. The till case (amount, Save) fits above the number pad without scrolling.
  Example: a filled When chip reads "Now, 14:32" faint; the empty Tags chip reads "+ Tags"; tapping it opens the tags field.
  Source: UX5, UX6; design §12 (the 390 × 520 check applies to 2a).
- **TXN-14.3** (screen) [retired 2026-12-16: replaced by TXN-14.16; MTKR-314 keeps a transfer's Merchant, Category and Place under "More fields"] On the PC every field stays open, in this tab order: Amount, currency, Account, account amount, Merchant, Category, Date, Time, "No exact time", Place, Journey, Tags, Note; the pickers' dropdown buttons leave the tab order where the focus already lists the options (the currency field lists its codes on focus too, MTKR-278).
  Example: from the amount, Tab reaches the currency, then Account, with no chip step in between.
  Source: UX16; design §12 (Pickers: Tab stops). app (2026-12-10): `src/components/transactions/dialog/WhenField.vue:200`, pinned by `TransactionDialog.spec.ts` › "tab order follows the form"; the "No exact time" checkbox is a stop the record does not list.
- **TXN-14.4** (screen) On the phone a derived merchant or category names its source in a faint line under it ("from the place Rewe Alexanderplatz", "Rewe's default"); the PC names it on hover or focus. The price's currency names its source in its title only.
  Example: the phone shows "from the place Rewe Alexanderplatz" under the faint Rewe.
  Source: design §12 (Layout); CLAUDE.md "UI rules" (derived values look derived).
- **TXN-14.5** (screen) Derived values in this dialog look faint, name their source, follow it until typed, and typing over one makes it typed; the dialog has no reset buttons except "Use the rate" (TXN-05.8).
  Example: the faint 2.00 € becomes normal text once typed over, and no ↺ button appears beside the typed value.
  Source: CLAUDE.md "UI rules" (Derived values look derived, with Pavel's 2026-11-03 exception for the dialog); category-vs-tag-decisions §2.3.
- **TXN-14.6** (screen) A refused Save reason, an unbalanced split note and a status line show without hiding the field: the amount, account, merchant and category never move under the user while the Place field opens by itself on the phone.
  Example: the phone's Place field opens below Category at an unknown place; the amount, account, merchant and category stay where they were.
  Source: design §12 (Place; Layout).
- **TXN-14.7** (screen) A picker holding a derived value draws it faint once, on the whole field (its wrapper, which also carries the source as its title), whether it holds one value or several; a typed value is not faint.
  Example: the faint Rewe in Merchant shows 20% lighter, once, not twice as light; a derived journey's chips are faint too.
  Source: MTKR-237; CLAUDE.md "UI rules" (Derived values look derived).
- **TXN-14.8** (screen) Each chip of a many-value picker (the #tags) carries a title that shows on hover: the source while the picker's value is derived, else its tag's own label.
  Example: hovering the chip "trip" in Tags shows "trip"; hovering a derived journey's chip shows "under way".
  Source: MTKR-238.
- **TXN-14.9** (screen) A derived place or merchant names its real source, the tag it comes from, not a generic one: a place from the phone's position says "from your position at <place>", a merchant from the place says "from the place <place>" (the category's "<merchant>'s default" already named its tag).
  Example: standing in Rewe Alexanderplatz, the faint place says "from your position at Rewe Alexanderplatz" and the faint merchant Rewe says "from the place Rewe Alexanderplatz".
  Source: MTKR-209; design §12 "Limits found".

- **TXN-14.10** (screen) On the PC the dialog hangs 2vh from the top and is at most 96vh tall, its rows 0.5 rem apart, so at 1280 x 800 the till case and a refused Save show every field without the form scrolling; Save stays pinned.
  Example: at 1280 x 800 a new expense with no place, after a refused Save, shows Amount to Note and the reason line with no scrollbar.
  Source: MTKR-204; design §12 "Limits found".

- **TXN-14.11** (screen) The offer to join a journey stays one line at any name length: the name is cut with an ellipsis (whole in the line's title), "is under way." and both buttons keep their width, and below `md` the question "Join it on this device?" gives way, the Join button naming what it joins.
  Example: on a phone, "A very long journey name tha… is under way.", Not now, Join, on one line.
  Source: MTKR-205; design §12 "Limits found".

- **TXN-14.12** (screen) A derived account's source ("· last used") never drops for a long name: the name is cut with an ellipsis first, on the PC and on the phone.
  Example: an account named "Joint household account with a very long name" shows "Joint household acc… · last used".
  Source: MTKR-205; design §12 "Limits found".
- **TXN-14.13** (screen) Below `md` a one-value picker (merchant, category, place, journey) shows the leaf of a nested tag alone, as the Transactions list does (TXLIST-02.5); the open list keeps the path. At any width a value too long for its field ends with an ellipsis, not a cut in the middle of a word.
  Example: at 390 px the category field reads "Restaurants" (it read "Food › Restaur" cut); at 1440 px it reads "Food › Restaurants".
  Source: MTKR-278; UX review 2026-12-13 (phone-category-path-cuts-leaf).
- **TXN-14.14** (screen) While a many-value picker's value is derived, its input is described by a line naming the source ("From the journey"), as well as by the reason under it, so a keyboard or screen-reader user reaches the source that a chip's title shows on hover only (TXN-14.8). A typed value has no such line.
  Example: with the journey's tags derived, Tab into the Tags input and a screen reader reads "From the journey" after its name.
  Source: MTKR-251 (left over from MTKR-238).
- **TXN-14.15** (screen) On the phone, When, Place, Journey, Tags, Note and Accounted for are chips showing their current values (faint if pre-filled); an empty one is an outlined "+ Tags"-like chip, and tapping a chip opens that field. A transfer has no Journey chip (TXN-09.5) and no Place chip: its Place waits under "More fields" (TXN-03.23). The till case (amount, Save) fits above the number pad without scrolling.
  Example: a filled When chip reads "Now, 14:32" faint; the empty Tags chip reads "+ Tags"; tapping it opens the tags field. A new transfer's chips are When, Tags, Note and Accounted for.
  Source: UX5, UX6; design §12 (the 390 × 520 check applies to 2a); MTKR-314 (Pavel, 2026-12-16: "For "Transfer", let's hide "Category" and "Place" in addition to "Merchant".").
- **TXN-14.16** (screen) On the PC every field stays open, but an income's Merchant behind "+ Merchant" (TXN-03.22) and a transfer's Merchant, Category and Place under "More fields" (TXN-03.23), in this tab order: Amount, currency, Account, account amount, Merchant, Category, Date, Time, "No exact time", Place, Journey, Tags, Note; a transfer's, with "More fields" open: Amount, From, To, Merchant, Category, Place, Date, Time, "No exact time", Tags, Note. The pickers' dropdown buttons leave the tab order where the focus already lists the options (the currency field lists its codes on focus too, MTKR-278).
  Example: from the amount, Tab reaches the currency, then Account, with no chip step in between. On a new transfer Tab goes from To to "More fields", then to the date.
  Source: UX16; design §12 (Pickers: Tab stops); MTKR-314 (Pavel, 2026-12-16: "For "Transfer", let's hide "Category" and "Place" in addition to "Merchant"."). app (2026-12-10): `src/components/transactions/dialog/WhenField.vue:200`, pinned by `TransactionDialog.spec.ts` › "tab order follows the form"; the "No exact time" checkbox is a stop the record does not list.

## Decided, not built yet

- The budgets a transaction touches and what is left, shown in the dialog (per device: one budget touched, always shown; several, those past the threshold, fullest first; or all; or none). Source: TASKS To Do "Phase 2, around the app".
- A better answer than "the last edit wins" for an open dialog whose transaction a sync changed (TXN-12.9 overwrites for now). Source: MTKR-171 (Pavel, 2026-12-13: "After release we'll plan a better solution to it", v1.1).
- Receipts and OCR, bank push notifications, recurring transactions, fractional splits and "for whom": named as not in this build. Source: design §2 (non-goals); category-vs-tag-decisions §4.
- Manual rate overrides in the dialog, a map in the dialog, and searching addresses. Source: design §2 (non-goals); TASKS To Do (search for a place or an address on the location map).
- From a tag or an account row, its transactions through the Transactions page's filter. Source: TASKS To Do "Transaction dialog" items (nice-to-have 2).
- First-pass limits to be tried on a real phone (iOS keyboard and viewport behaviour); not decisions. Source: design §12 "Limits found".

## Declined or undecided

- Receipts as several amounts per category, fractional splits and a "for whom" field: not built, no decision either way. Source: design §2 (non-goals); category-vs-tag-decisions §4.
- Fit limits: at 390 × 520 some states scroll (an edit with two amounts, the open Place field); the PC's fit at 1280 × 800 is TXN-14.10. Named as left open. Source: design §12 "Limits found"; TASKS To Do follow-ups (Fit).
- A fresh income's "+ Place" listing places before the nearby chips arrive: named as left open. Source: TASKS To Do follow-ups (Fit; Place and journey).
- The nearby places' numbers, up to five within 500 m of a circle's edge (TXN-08.3): the design's own call, which Pavel never answered; it stands as made. Source: design §6.7 ("my call on the numbers").
- Re-matching the place, merchant and category when a fresh position arrives after a cached one (UX review 2026-12-13, `position-up-to-a-minute-old-reused`): kept as is. Pavel, 2026-12-13: "Keep it as is for now. I'd prefer either filling the location before the dialog opens – or when the user asks for it. But not in the middle of editing, when it may change a couple of milliseconds before the user presses the "save" button." Follow-up: MTKR-279.

## Gaps and conflicts

- None open.

## Boundary notes

