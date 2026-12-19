# Accounts and balance corrections: stories

Prefix: ACCT
Mined: 2026-12-09 at commit 00d1446 from the docs; compared with the tests and the code on 2026-12-10 (docs/stories/coverage/accounts.md). Rules sourced to the app say so in Source.
Sources: docs/plans/2026-11-29-balance-corrections-design.md (with its "Calls made"); TASKS.md Done "Accounts UI (list, edit, groups, reorder)", "Account balances (cache)", "Archive (ideas, must-haves 1 and 2)", "Hide amounts and Show by currency", "Pavel's answers on the refresh (2026-10-30)", "Balance corrections (Pavel, 2026-11-29; …)", "Domain schema & repositories", and To Do "CRUD UI", "Budgets (next)", "Currency formats", "Polish & operational gaps", "Known defects / open decisions"; docs/ideas/2026-10-28-tags-accounts-ideas.md (Pavel's decision paragraphs and the note of 2026-11-29; the item bodies are proposals); REQUIREMENTS.md "Accounts", "Transactions"; CLAUDE.md "Cached (derived) columns", "Tags" (accounts named by budgets), Requirements "Balance corrections", "UI rules"; docs/plans/2026-10-28-transactions-list-design.md §6 and §14; docs/plans/2026-10-27-tags-page-design.md §2, §3, §6a; docs/plans/2026-11-10-budgets-design.md §12; docs/plans/2026-11-14-budgets-step2-plan.md Task 6 and "Calls made" 20; docs/plans/2026-11-14-budgets-step1-pages-plan.md "Calls made" 8; docs/plans/2026-11-18-budgets-ux-fixes.md §1; docs/plans/2026-11-18-budgets-ux-fixes-plan.md Tasks F1, F2 and "Left for Pavel's call"; docs/plans/2026-11-28-import-decisions.md Q1, C4, R2.18; docs/plans/2026-11-28-import-design.md §11.2.

## ACCT-01 See how much money I have, account by account
The user opens the Accounts page to see each account's balance, what each group holds and the total, in the base currency where currencies differ.
Where: the Accounts page (phone and PC)

- **ACCT-01.1** (screen) The page shows the groups as blocks, each holding its accounts in the user's order; accounts in no group come below the groups, and archived accounts sit in their own section at the bottom (ACCT-06.2).
  Example: groups "Daily" (Revolut EUR, Wallet) and "Savings" (Rainy day), and N26 in no group: the page shows the "Daily" block, then "Savings", then N26 below them.
  Source: TASKS Done "Accounts UI" (the `/accounts` page); TASKS Done "Archive" (an account).
- **ACCT-01.2** (screen) Each account row shows its colour-and-icon badge, its name, its currency, its tags and its balance in its own currency, and, smaller, the balance as ≈ the base currency when the account's currency is another.
  Example: base currency EUR, today's rate 1 EUR = 520 KZT. "Kaspi KZT" holding 250,000.00 KZT shows 250,000.00 KZT and, smaller, "≈ 480.77 €"; "Revolut EUR" holding 1,200.00 € shows no ≈ line.
  Source: TASKS Done "Accounts UI" (colour + icon badge, currency and tags); TASKS Done "Account balances (cache)" (Accounts page).
- **ACCT-01.3** (calc) A group's header shows its accounts' sum: in their currency when they all share one (plus ≈ the base currency when that is another), and only ≈ the base currency when the currencies are mixed.
  Example: "Daily" holds Revolut EUR 1,200.00 € and Wallet 80.00 €: its header reads 1,280.00 €; with base USD at 1 EUR = 1.10 USD it adds ≈ 1,408.00 USD. "Travel" holds Card EUR 1,000.00 € and idbank AMD 100,000 AMD; base EUR at 1 EUR = 400 AMD: its header reads only ≈ 1,250.00 €.
  Source: TASKS Done "Account balances (cache)".
- **ACCT-01.4** (calc) The page total follows the same rule over every account that is not archived; archived accounts are left out of the group and page totals.
  Example: with the two groups of ACCT-01.3 (base EUR) the page total is ≈ 2,530.00 € (1,280.00 + 1,000.00 + 250.00); an archived "Old card" holding 40.00 € does not change it.
  Source: TASKS Done "Account balances (cache)"; TASKS Done "Archive" (an account: out of the page and group totals).
- **ACCT-01.5** (calc) When a currency has no rate to the base currency, the page names the missing pairs beside or below the amount, and a mixed total adds up the rest as a bound: a lower bound when every left-out balance is ≥ 0, an upper bound when every one is ≤ 0, and no amount when they have both signs. Where the comparison sign is written follows the "Partly-known totals" setting (CONF).
  Example: base EUR, Revolut EUR 3,000.00 €, a GEL card ≈ 491.00 € (1,473.00 GEL at 1 EUR = 3.00 GEL) and an AED card at +100.00 AED with no AED → EUR rate: the total reads "≥ 3,491.00 €" with "no AED → EUR rate". With a second AED card at −30.00 AED as well, no amount is shown. A credit card at −500.00 € beside an AED card at −20.00 AED reads "≥ −500.00 €" under the default setting (the "mathematically exact" setting writes "≤ −500.00 €").
  Source: TASKS Done "Account balances (cache)" (the bound); transactions-list-design §14 "Refresh (round 2)", "Pavel's additions" (7C: the default now writes "≥ −500.00€" where "≤ −500.00€" stood).
- **ACCT-01.6** (screen) An account's tags show as tag chips: each tag's icon in its colour, a nested tag by its path, an archived tag faint.
  Example: "Wallet" tagged #mia (under #family) and the archived #old-flat shows a chip with the path family › mia in #mia's colour, and a faint #old-flat chip.
  Source: TASKS Done "Accounts UI" (account tags as tag chips).
- **ACCT-01.7** (screen) A group block's background is derived from the group's colour, one shade for the light theme and one for the dark; it is not picked on its own.
  Example: a group coloured green gets a pale green block in the light theme and a dark green block in the dark theme; the group dialog offers no separate background colour.
  Source: TASKS Done "Accounts UI" (group block background, `groupTint`).
- **ACCT-01.8** (screen) With no account at all, the page shows an empty state instead of an empty list.
  Example: on a fresh install the Accounts page shows its empty state, not blank group blocks or a 0.00 total.
  Source: TASKS Done "Accounts UI" ("empty state").
- **ACCT-01.9** (screen) When the accounts cannot be loaded, the page shows an error message box.
  Example: the database read fails on opening the page: an error message shows where the list would be.
  Source: tags-page-design §2 ("Errors loading the page show as a Message, like the Accounts page"); transactions-list-design §2 (the same).
- **ACCT-01.10** (screen) An account row's Edit button shows its label "Edit" beside its icon from `md` (768 px) up, and the icon alone below.
  Example: at 700 px wide the button is the icon alone; at 768 px and at 1280 px it is the icon and "Edit"; at 390 px the icon alone.
  Source: transactions-list-design §14 "Refresh (round 2)", "Other rulings" (One phone width, Pavel: every `sm:` in the app became `md:`); CLAUDE.md "UI rules"; TASKS Done "Navigation & layout" (no `sm:` classes). Overrides TASKS Done "Accounts UI" (label "from `sm` up"), written before Pavel's ruling.
- **ACCT-01.11** (screen) [retired 2026-12-16: replaced by ACCT-01.12; MTKR-313 took "Correct" off the account rows] Below `md` (768 px), an account row's Correct and Edit buttons are at least 44 px high (`min-h-11`, like the Transactions list's phone rows), so a finger hits them; from `md` up they keep the button's normal height.
  Example: at 390 px Wallet's Correct and Edit buttons are each 44 px high or more; at 1280 px they are the normal height.
  Source: MTKR-111 (the phone buttons were 34 px high).
- **ACCT-01.12** (screen) Below `md` (768 px), an account row's Edit button is at least 44 px high (`min-h-11`, like the Transactions list's phone rows), so a finger hits it; from `md` up it keeps the button's normal height. The row has no "Correct" button (ACCT-07.16).
  Example: at 390 px Wallet's Edit button is 44 px high or more, at the row's right edge; at 1280 px it is the normal height; no row offers "Correct".
  Source: MTKR-111 (the phone buttons were 34 px high); MTKR-313 (Pavel, 2026-12-16: "the button we've put on the acount row in the accounts page, between the balance and "edit" button – I want it gone.").

## ACCT-02 See today's balance, or peek at where it is heading
The user wants the balances to show what an account holds today, not count rows dated later, and sometimes to peek at the balance with those rows counted.
Where: the Accounts page; the Balances setting itself is CONF

- **ACCT-02.1** (calc) Under "Up to today" (the default), every balance on the Accounts page leaves out the rows dated after today: each account, each group total, the page total, the archived section's total and the "Show by currency" totals.
  Example: today is 9 Dec. Wallet's rows up to today make 500.00 €, and an expense of −40.00 € is dated 12 Dec. Wallet's row, its group's total and the page total count 500.00 €.
  Source: transactions-list-design §14 "Refresh (round 2)", "Other rulings taken during the run" (The Balances setting; Pavel, 2026-10-30: "I don't think it's correct to show it on the current balance – but maybe someone will want a sneak peek"); TASKS Done "Pavel's answers on the refresh (2026-10-30)" (Balances setting). See also CONF-01.1 for the setting itself.
- **ACCT-02.2** (calc) Under "Including later rows", every row counts, those dated after today included.
  Example: the same Wallet as in ACCT-02.1 shows 460.00 €.
  Source: transactions-list-design §14 "Other rulings taken during the run" (The Balances setting).
- **ACCT-02.3** (calc) A correction may be dated after today. It counts under "Including later rows" and is left out under "Up to today" until its day comes, together with the rows after it.
  Example: Wallet holds 300.00 € today (9 Dec); a correction dated 11 Dec sets 250.00 €, and an expense of −20.00 € is dated 12 Dec. "Up to today" shows 300.00 €; "Including later rows" shows 230.00 €.
  Source: balance-corrections-design §3 ("Up to today"), §6 (a correction in the future), "Calls made" (Balances); TASKS Done "Balance corrections" (Balances).
- **ACCT-02.4** (screen) "Today" is the device's date: it moves at midnight and when the page is shown again, and the balances follow (how "today" is decided is TZ's).
  Example: at 23:59 on 9 Dec, Wallet shows 500.00 € under "Up to today" with a −40.00 € row dated 10 Dec; after midnight, or when the page is shown again on 10 Dec, it shows 460.00 €.
  Source: transactions-list-design §14 "Other rulings taken during the run" (The Balances setting); TASKS Done "Pavel's answers on the refresh (2026-10-30)". See also TZ-04.1.
- **ACCT-02.5** (screen) If the sums for a new day cannot be read, the page keeps the old figures, says so, and tries again at the next midnight or the next showing of the page.
  Example: after midnight the re-read fails: Wallet still shows 500.00 € with a note that the balances could not be updated; when the page is shown again and the read works, it shows 460.00 €.
  Source: transactions-list-design §14 "Other rulings taken during the run" (The Balances setting: "a failed re-read for a new date keeps the old sums, says so on the Accounts page").
- **ACCT-02.6** (calc) An account's figure on the Accounts page and "balance now" in that account's statement on the Transactions page always agree, under either setting.
  Example: with Wallet's −40.00 € row dated 12 Dec, both show 500.00 € under "Up to today" and both show 460.00 € under "Including later rows".
  Source: derived from two statements, not stated as one: transactions-list-design §14 "Other rulings taken during the run" (The Balances setting: the Accounts page reads the cache minus the rows after today; "balance now" is the balance after today's last row under "Up to today" and the cache under "Including later rows"); TASKS Done "Pavel's answers on the refresh (2026-10-30)".

## ACCT-03 Add an account
The user adds a new account (a card, a bank account, a wallet) so its money can be tracked.
Where: the Accounts page, the account dialog (phone and PC)

- **ACCT-03.1** (screen) The account dialog for a new account asks for a name, a currency, an icon, a colour and tags; the look is picked with the app's one colour-and-icon picker, Icon above Colour, as in the tag and account-group dialogs.
  Example: the user enters "N26", currency EUR, the wallet icon from the quick picks, a blue preset colour and the tag #joint, and saves: N26 appears with its blue badge.
  Source: TASKS Done "Accounts UI" (create / edit dialog); budgets-ux-fixes-plan Task F2 and "Left for Pavel's call" (accepted by Pavel, 18 Nov); TASKS To Do "Budgets (next)", "UX review fixes (18 Nov)" (built).
- **ACCT-03.2** (data) A new account starts at a zero balance; there is no starting-balance field. Money already on it is entered as a balance correction (ACCT-09).
  Example: a new account "Kaspi KZT" shows 0.00 KZT until a transaction or a correction is added.
  Source: REQUIREMENTS "Accounts"; TASKS Done "Accounts UI" (no starting-balance field).
- **ACCT-03.3** (screen) The currency picker lists the codes already in use first, then the ISO 4217 codes, each with its symbol and name; it is searchable by code or by name, and a custom code such as BTC is allowed.
  Example: with EUR and GEL in use, the list opens with EUR and GEL, then the ISO codes; typing "Armenian" finds AMD with ֏ and "Armenian Dram"; typing "USDT" keeps the custom code USDT.
  Source: TASKS Done "Accounts UI" (currency); TASKS Done "Base currency setting" (the shared currency input, used by the account dialog too).
- **ACCT-03.4** (data) A new account goes last in its group; grouping itself is done in reorder mode (ACCT-05.1).
  Example: Daily holds Revolut EUR and Wallet. Created with no group, "N26" appears last among the accounts below the groups; once moved into Daily in reorder mode it sits there. A new account created in Daily would appear after Wallet.
  Source: TASKS Done "Accounts UI" ("New accounts append to their group"; "Reorder mode (all grouping is behind it)").
- **ACCT-03.5** (screen) The tags field is a chips field with suggestions: live, active plain tags found by name or other name. A picked suggestion is saved as that very tag and its chip shows the tag's icon; a name no tag has stays a plain chip and becomes a new top-level tag on save.
  Example: typing "jo" suggests #joint (active) but not the archived #job; picking it adds a chip with #joint's icon. Typing "flatmates" and pressing Enter adds a plain chip; Save creates the top-level tag #flatmates.
  Source: TASKS Done "Accounts UI" (account tags, `ChipsInput`); tags-page-design §6a.
- **ACCT-03.6** (data) A typed tag name that an existing plain tag already has, at any level, archived or not, reuses that tag instead of creating a new one: a main name beats another name, an active tag beats an archived one, then the oldest tag wins.
  Example: #mia lives under #family; typing "mia" on an account and saving links #mia, and no second top-level #mia appears. Typing the name of the archived #old-flat links that archived tag.
  Source: tags-page-design §6a ("my call"); TASKS Done "Archive" (a tag is "found by name (typing it on an account reuses it)"). app (2026-12-10): Save follows this rule (`src/db/repositories/TagsRepository.ts:154`), but the dialog's chip takes the oldest live namesake without preferring an active one (`src/components/accounts/accountTags.ts:57-68`), so its icon can differ from the tag saved.
- **ACCT-03.7** (screen) The account dialog refuses to save a new account with an empty name or no valid currency code: it says "Give the account a name." or shows a currency-code message, and stores nothing.
  Example: The user leaves the name empty and presses Save: the dialog stays open and says "Give the account a name."; no account is stored.
  Source: tags-page-design §3 (validation "like the account dialog", but its list names the tag dialog's own fields); TASKS Done "Base currency setting" (the currency-code helpers, used by the account dialog). app (2026-12-10): `src/components/accounts/accountForm.ts:97-103`.
- **ACCT-03.8** (screen) Refusals show only after the first Save attempt. A refused Save scrolls to the first refused field, focuses and marks it, and repeats a one-line summary next to the footer buttons.
  Example: the user types a currency code the dialog refuses and presses Save: the focus moves to Currency, the field is marked, and the reason is repeated beside Save. Before that first press, nothing is marked.
  Source: tags-page-design §3 (validation after the first save attempt, "like the account dialog"); budgets-ux-fixes §1.5; budgets-ux-fixes-plan Task F1 and "Left for Pavel's call" (accepted by Pavel, 18 Nov).
- **ACCT-03.9** (screen) Escape, the close button or Cancel on a dialog with changes asks "Discard your changes?"; the account-group dialog does the same.
  Example: the user types "N2" as a name and presses Escape: "Discard your changes?" appears; confirming closes the dialog and creates nothing. With nothing typed, Escape closes it at once.
  Source: budgets-ux-fixes §1.6; budgets-ux-fixes-plan Task F1 and "Left for Pavel's call" (accepted by Pavel, 18 Nov); TASKS To Do "Budgets (next)", "UX review fixes (18 Nov)" (built).
- **ACCT-03.10** (data) The account dialog has a "Cash" checkbox, off by default; an account is cash only when the user ticks it.
  Example: The user adds "Wallet", ticks Cash and saves: Wallet is a cash account. An account added without the tick is not cash.
  Source: REQUIREMENTS "Accounts" (cash or not); TASKS Done "Domain schema & repositories" (`accounts.is_cash`); TASKS Done "Accounts UI" (the dialog's fields, none of them cash). Closest: import-page-plan Task P3 gives the dialog a `preset` with an optional `is_cash`, which implies the dialog carries the value but names no control. app (2026-12-10): `src/components/accounts/AccountEditDialog.vue:392-402`; `src/components/accounts/accountForm.ts:51`.
- **ACCT-03.11** (screen) In the account dialog, Enter in an open list (the currency's, the tags') only picks the highlighted option or shuts the list; the next Enter saves, as TXN-11.6 does in the transaction dialog.
  Example: the user types "EUR" in Currency and presses Enter: the list closes with EUR kept and the dialog stays open, so the icon and colour can still be picked; Enter again saves.
  Source: MTKR-278; UX review 2026-12-13 (account-dialog-enter-saves-from-list).
- **ACCT-03.12** (screen) A new account's currency is filled in, never empty: the currency most of the existing accounts use, or, with no account yet, the base currency from Settings. The filled-in code looks derived (fainter, its source named on hover) until the user types over it.
  Example: on a fresh app with the base currency GEL, "Add your first account" opens with GEL in Currency, faint; the user types AMD and it turns normal. With accounts in EUR, EUR is offered instead, as before.
  Source: MTKR-280; CLAUDE.md UI rules "Derived values look derived".

## ACCT-04 Change an account's details
The user renames an account, changes its look or tags, or tries to change its currency.
Where: the Accounts page, the account dialog (phone and PC)

- **ACCT-04.1** (screen) Edit on an account's row opens the account dialog with what is saved; the same discard question and refusals apply as for a new account (ACCT-03.8, ACCT-03.9).
  Example: Edit on "Wallet" opens the dialog with Wallet, EUR, its badge and its tags; changing the name and pressing Cancel asks "Discard your changes?".
  Source: TASKS Done "Accounts UI" (create / edit dialog); budgets-ux-fixes-plan Task F1.
- **ACCT-04.2** (data) An account's currency cannot change once a live transaction or a live correction uses it; a change is refused.
  Example: Wallet (EUR) has one live transaction: a change to USD is refused and Wallet stays EUR. An account with no transaction and no correction can still change its currency.
  Source: TASKS Done "Account balances (cache)" ("the store refuses it too"); balance-corrections-design §6, "Calls made" (What a correction is); TASKS Done "Balance corrections" (Accounts); stories-build-design §2.2 (2026-12-10). app (2026-12-10): `src/stores/accounts.ts:191`.
- **ACCT-04.3** (screen) For an account whose transactions lock its currency, the dialog shows the currency as read-only text, its code, symbol, name and number of transactions, instead of the picker.
  Example: Wallet (EUR) with 12 transactions shows EUR, €, Euro and its count of 12 transactions, and no picker.
  Source: TASKS Done "Account balances (cache)".
- **ACCT-04.4** (screen) For an account whose currency is locked only by corrections, the read-only currency shows "(1 correction)" beside it (a count of corrections).
  Example: "Cash AMD" has no transactions and one live correction: the dialog shows AMD read-only with "(1 correction)" beside it.
  Source: TASKS Done "Account balances (cache)" (read-only with the transaction count); balance-corrections-design §6 (its currency is locked, as with transactions). app (2026-12-10): `src/components/accounts/AccountEditDialog.vue:145-152`.
- **ACCT-04.5** (data) Saving an account keeps the tags it already has, a nested plain tag included: a chip whose name is the current name or another name of one of the account's tags keeps that tag.
  Example: Wallet carries #mia, which lives under #family; the user renames Wallet to "Purse" and saves: Purse still carries the same #mia, and no new top-level #mia appears.
  Source: tags-page-design §6a ("my call").
- **ACCT-04.6** (screen) The account dialog picks its look with the same icon and colour pickers as a tag (TAGS-04.4, TAGS-04.13, TAGS-04.14): an account's icon can be an uploaded picture, and its pickers offer the colours and pictures that tags, other accounts, groups and budgets use.
  Example: the merchant Revolut has a logo and the colour #7b2ff7; the new account "Revolut" picks both in its dialog without uploading the logo again, and is saved with them.
  Source: MTKR-286 (Pavel, 2026-12-13: "I want to be able to use custom icons not only on categories, but everywhere else that accepts icons. Like accounts – I want to upload a Revolut logo to there").

## ACCT-05 Arrange accounts into groups and order
The user groups accounts (daily, savings, travel) and puts them in the order he wants to see them, on a PC with a mouse or on a phone with a finger.
Where: the Accounts page, reorder mode (phone and PC)

- **ACCT-05.1** (screen) All grouping is behind reorder mode: adding, editing (name, icon, colour) and deleting groups, reordering groups, reordering accounts and moving accounts between groups happen only there.
  Example: outside reorder mode the page offers no "Add group" and no drag handles; in reorder mode the user adds the group "Travel" and drags Card EUR into it.
  Source: TASKS Done "Accounts UI" (Reorder mode).
- **ACCT-05.2** (screen) Rows are dragged with a mouse by the whole row, and with a finger or pen from the grip after a 100 ms hold; the grip never scrolls, the rest of the list still scrolls under a finger, and the list scrolls by itself near its edges. Where no fine pointer exists, mouse-style dragging is off. An account drops onto an account, a group header or an empty group; a group drops anywhere on another group's block.
  Example: on a phone, a quick swipe over the grip does nothing and swiping over a row scrolls the list; holding the grip for a moment and dragging Wallet onto the "Savings" header moves it into Savings.
  Source: TASKS Done "Accounts UI" (Reorder mode: drag and drop).
- **ACCT-05.3** (screen) Up and down buttons move rows for touch and keyboard; an account's arrows run through the whole page and cross into the neighbouring group. The focus follows the moved row, and each move is announced.
  Example: Wallet is last in "Daily"; pressing its down arrow puts it first in "Savings", the focus goes with Wallet's row, and a screen reader hears the move.
  Source: TASKS Done "Accounts UI" (Up/down buttons; focus follows the moved row, moves are announced).
- **ACCT-05.4** (data) Deleting a group keeps its accounts: they move below the groups.
  Example: "Travel" holds Card EUR and idbank AMD; deleting Travel leaves both accounts, now in no group, below the remaining groups.
  Source: TASKS Done "Accounts UI" (deleting keeps its accounts).
- **ACCT-05.5** (screen) A changed name, icon or colour of an existing group is saved at once.
  Example: in reorder mode the user renames "Daily" to "Everyday": the new name is saved as the dialog closes, with nothing else to confirm.
  Source: budgets-step1-pages-plan "Calls made" 8 ("as on the Accounts page").
- **ACCT-05.6** (screen) Archived accounts are not in reorder mode.
  Example: with "Old card" archived, reorder mode lists neither it nor the archived section.
  Source: TASKS Done "Archive" (an account: out of reorder mode).
- **ACCT-05.7** (sync) The groups, their order and the accounts' groups and places sync to every device; a move changes only the rows whose place changed.
  Example: on the phone the user moves Wallet above Revolut EUR in "Daily"; after both devices sync, the laptop shows the same order.
  Source: TASKS Done "Accounts UI" (Schema, synced; writing only rows whose place changed).
- **ACCT-05.8** (sync) An account whose group was deleted on another device shows with the accounts in no group.
  Example: the laptop deletes the group "Travel" while the phone, offline, moves N26 into Travel; after both sync, N26 shows below the groups.
  Source: TASKS Done "Accounts UI" ("An account pointing at a deleted group (sync race) shows with the ungrouped ones").
- **ACCT-05.9** (screen) Each group's header has a chevron button, "Collapse Cards" / "Expand Cards", that folds the group's accounts away and back; a folded group keeps its header with its total. The fold is remembered on this device, across reloads, and is not synced. Reorder mode shows every group open.
  Example: the user folds "Cards": only its header and total stay; after a reload it is still folded; "Reorder & group" shows its accounts again, and "Done" folds it back.
  Source: MTKR-285 (Pavel, 2026-12-13: "Still, add collapsibility."); Claude's call: remembered per device, the total stays.
- **ACCT-05.10** (screen) The button that turns reorder mode on is named "Reorder & group", as grouping is done there (ACCT-05.1).
  Example: the page's action reads "Reorder & group"; while on, it reads "Done".
  Source: MTKR-285 (Pavel, 2026-12-13: "rename \"Reorder\" into \"Reorder & group\", maybe?").

## ACCT-06 Put away an account I no longer use
The user archives a closed card or a finished deposit so it stops cluttering the page and the totals, without losing its history.
Where: the account dialog; the Accounts page's archived section (phone and PC)

- **ACCT-06.1** (screen) The account dialog has Archive next to Delete; an archived account's dialog has Unarchive instead.
  Example: Edit on "Old card" shows Archive beside Delete; once archived, its dialog shows Unarchive there.
  Source: TASKS Done "Archive" (Account dialog: Archive / Unarchive next to Delete); ideas decisions on the must-haves (Pavel, 2026-10-28: "1 and 2 — build, both named 'Archive'").
- **ACCT-06.2** (screen) An archived account leaves its group's block and the group and page totals, and is listed in a collapsed "Archived accounts (N)" section at the bottom, with each balance and the section's own total.
  Example: "Old card" (40.00 €) and "AMD cash" (2,000 AMD, ≈ 5.00 € at 1 EUR = 400 AMD) are archived: the page total drops by ≈ 45.00 €, and the folded section "Archived accounts (2)" opens to both, with the total ≈ 45.00 €.
  Source: TASKS Done "Archive" (an account).
- **ACCT-06.3** (data) An archived account keeps its group and its place, so Unarchive puts it back where it was.
  Example: "Old card" was third in "Daily"; after Archive and then Unarchive it is third in "Daily" again.
  Source: TASKS Done "Archive" (an account: "It keeps its group and place").
- **ACCT-06.4** (screen) Archiving an account that still holds money asks first, inside the dialog: "It still holds <amount>. Archive it anyway?". The amount is the cached balance, rows dated after today included, whatever the Balances setting shows; while the page leaves those rows out, the question adds "(rows still to come included)". An account holding exactly zero archives at once.
  Example: Wallet shows 0.00 € under "Up to today", with a refund of +12.50 € dated next week: Archive asks "It still holds 12.50 €. Archive it anyway?" with "(rows still to come included)". After a correction to 0.00 € dated after the refund, Archive asks nothing.
  Source: TASKS Done "Archive" (an account); transactions-list-design §14 "Other rulings taken during the run" (The Balances setting: "The account dialog keeps the cache", controller ruling, review of 7G); balance-corrections-design §6 (setting an account to zero before archiving it).
- **ACCT-06.5** (data) Archiving an archived account, or unarchiving an active one, changes nothing, and a deleted account cannot be archived.
  Example: an archive repeated on a second tab leaves "Old card"'s archive date as it was.
  Source: TASKS Done "Archive" (`archive` / `unarchive`: live rows only, a repeat changes nothing).
- **ACCT-06.6** (sync) The archive syncs; a transaction recorded offline on another device with an account that was archived meanwhile keeps that account after the sync.
  Example: the laptop archives "Old card"; the phone, offline, records a late refund of +3.00 € on it; after both sync, the refund is on "Old card", which stays archived, and the archived section shows its balance up by 3.00 €.
  Source: TASKS Done "Archive" (synced `accounts.archived_at_utc`; the sync test of a transaction recorded offline with an archived account).

## ACCT-07 Correct a balance to what the wallet holds
The user counts the cash in his wallet, or reads the bank's figure, and types what is there instead of working out the difference ("I want to type in how much I have", Pavel, 2026-11-29).
Where: the new-transaction dialog with Correction chosen, opened from Add or from one account's statement on the Transactions page; the correction's own dialog for an edit (ACCT-08) (phone and PC)

- **ACCT-07.1** (calc) The difference a correction makes is the typed amount minus the account's balance just before it. Rows added, changed or deleted before it change only its difference; the balance after it stays the typed amount.
  Example: the account holds 150.00 € just before; the user types 123.79 €; the difference is −26.21 € and the balance after is 123.79 €. An expense of 10.00 € added an hour before makes the difference −16.21 €, and the balance after stays 123.79 €.
  Source: balance-corrections-design §1, §6 (history inserted before a correction); REQUIREMENTS "Transactions" (balance correction).
- **ACCT-07.2** (data) A correction stores the amount typed, never the difference. It belongs to one account and holds a moment with its zone, the amount in the account's currency, and an optional note; it has no merchant, place, journey or tags, and it is not a transaction. (Its optional category: ACCT-07.14.)
  Example: the user saves 123.79 € with the note "counted the wallet": the stored correction holds 123.79 €, the moment, the zone and the note; the −26.21 € difference is never stored.
  Source: balance-corrections-design §1, §2, "Calls made" (What a correction is; "may be controversial", Pavel having spoken of "a new type of transaction"); Pavel accepted the built branch: "looked at the new branch, it looks great! Please commit it." (import-decisions R2.18). "No category" left this list with MTKR-291 call 3 B (ACCT-07.14).
- **ACCT-07.3** (screen) [retired 2026-12-16: replaced by ACCT-07.16; MTKR-313 moved a new correction into the new-transaction dialog and took "Correct" off the account rows] The correction dialog opens from "Correct", next to Edit on each account row of the Accounts page (archived accounts included, the "Show by currency" view excepted), and from one account's statement on the Transactions page: "Correct balance" beside "balance now" in the PC statement header, an outlined "Correct" beside the account chip's balance on a phone. Every button that opens it carries the check-circle icon (a check in a circle, the correction's icon everywhere). On a phone the row's Correct and Edit buttons sit close together at the right edge, so the balance stays beside the name.
  Example: on the PC, with only Wallet picked in the Transactions filter, the statement header shows "Correct balance" with the check-circle icon beside "balance now"; at 390 px the outlined "Correct" sits beside Wallet's chip balance. On the Accounts page, the archived "Old card" has "Correct" too.
  Source: balance-corrections-design §4, §5, "Calls made" (Entering and editing); TASKS Done "Balance corrections" (Entering); Pavel, 2026-12-10 (answers.md, look-e2e-baselines): the icon and the phone row.
- **ACCT-07.4** (screen) [retired 2026-12-16: replaced by ACCT-07.17; MTKR-313 made Correction the dialog's fourth kind] A correction is not entered in the transaction dialog: its kinds stay expense, income and transfer.
  Example: the transaction dialog offers Expense, Income and Transfer, and no "Correction".
  Source: balance-corrections-design §5, "Calls made" (Entering and editing; "may be controversial"); Pavel accepted the built branch (import-decisions R2.18).
- **ACCT-07.5** (screen) The dialog names the account. "I have", in the account's currency, must be typed: Save is refused while it is empty, and the dialog never saves the app's own balance as a correction by itself.
  Example: opened from Wallet, the dialog names Wallet and shows "I have" in €; pressing Save with "I have" empty is refused and nothing is saved.
  Source: balance-corrections-design §5, "Calls made" (Entering and editing: "The amount must be typed").
- **ACCT-07.6** (screen) "I have" may be zero or below zero: typed with a minus, or turned round by the "±" button beside the field, since a phone's number pad has no minus.
  Example: the user types 45.20 and presses ±: the field reads −45.20 €, and once saved the balance is −45.20 €. Typing 0 saves a correction to 0.00 €.
  Source: balance-corrections-design §5 (Pavel, 2026-11-29: "there are cases when I may have an overdraft"), "Calls made" (Entering and editing).
- **ACCT-07.7** (screen) The date and time start as now, shown faint as derived; typing either one makes the moment typed.
  Example: opened at 14:05 on 9 Dec, the fields show 9 Dec and 14:05 faint; the user types 13:30, and the moment no longer follows the clock and is drawn as typed.
  Source: balance-corrections-design §5; TASKS Done "Balance corrections" (Entering: "now, faint, until typed").
- **ACCT-07.8** (screen) Before Save, under the amount, the dialog shows the app's balance at that moment, faint ("The app has <amount> then"), followed by the difference once an amount is typed; both follow the date and time.
  Example: at now the dialog reads "The app has 150.00 € then"; typing 123.79 adds the difference −26.21 €. Changing the date to yesterday, when the app had 162.00 €, shows "The app has 162.00 € then" and −38.21 €.
  Source: balance-corrections-design §3 (the balance just before a moment), §5, "Calls made" (Entering and editing).
- **ACCT-07.9** (screen) [retired 2026-12-16: replaced by ACCT-07.19; MTKR-313 made a new correction a kind of the transaction dialog, which has an address] The correction dialog is not kept in the page's address: the phone's Back does not close it, and a reload does not reopen it.
  Example: with the correction dialog open on a phone, Back does not close the dialog; after a reload the page shows no dialog.
  Source: balance-corrections-design "Calls made" (Entering and editing; "may be controversial").
- **ACCT-07.10** (data) An archived account can be corrected; a deleted one cannot.
  Example: before archiving "Old card", which still holds 40.00 €, the user corrects it to 0.00 € (difference −40.00 €), then archives it with no question (ACCT-06.4).
  Source: balance-corrections-design §6 (an archived account), "Calls made" (Entering and editing); TASKS Done "Balance corrections" (Entering: archived ones too).
- **ACCT-07.11** (calc) A correction is not spending, income or savings: budgets, their gauges and counts, the aggregation rules and the day header's spent and earned never count it (the day header is TXLIST-13.5).
  Example: on 9 Dec the user spends 20.00 € and saves a correction whose difference is −26.21 €: the day's "spent" is 20.00 €, and a budget over all spending counts 20.00 €.
  Source: balance-corrections-design §7; REQUIREMENTS "Transactions" (balance correction); TASKS Done "Balance corrections" (Not spending, income or savings). See also TXLIST-13.5.
- **ACCT-07.13** (screen) The correction dialog asks "Discard your changes?" when closed (Escape, the close button or Cancel) after something was typed, like the other dialogs.
  Example: The user types 123.79 in "I have" and presses Escape: the dialog asks "Discard your changes?" before closing.
  Source: budgets-ux-fixes §1.6 and budgets-ux-fixes-plan Task F1 (the tag, account, account-group and transaction dialogs); balance-corrections-design §5 (silent). app (2026-12-10): `src/components/transactions/CorrectionDialog.vue:92-96,336-343`; since MTKR-313 (2026-12-16) the edit's own dialog asks in `CorrectionDialog.vue:59,157`, and a new correction in the transaction dialog asks as that dialog does (TXN-02.4).
- **ACCT-07.14** (data) A correction may carry one category, as a label only: it syncs with the correction, and nothing counts it (budgets, their counts, the aggregation and the day header's spent and earned never see a correction, ACCT-07.11). The category must be live when it is set; one deleted since stays on the correction, hidden (TAGS-07.2).
  Example: Wallet is corrected to 123.79 € with the category Cash differences: the stored correction holds that category, and the day's spent and every budget stay as they were.
  Source: MTKR-291 call 3 B (Pavel, 2026-12-15: "Right now with no meaningful category. Make a ticket for `v1.1` to add categories logic for them. Change the migration in-place."); category-optional-design §6.
- **ACCT-07.15** (screen) The correction dialog has an optional Category field: one category, never split, picked from the live, unarchived categories (income ones included), or an archived one when its exact name is typed (TAGS-08.2); a category it already holds shows "(deleted)" or "(archived)" when it is. Picking one counts as typing for "Discard your changes?" (ACCT-07.13).
  Example: the user opens Correct on Wallet, types 123.79 and picks Cash differences: Save stores both. Pressing Escape instead asks "Discard your changes?".
  Source: MTKR-291 call 3 B (the calls page: "a field in the correction form"); category-optional-design §6.
- **ACCT-07.16** (screen) A new correction is entered in the new-transaction dialog with Correction chosen (ACCT-07.23): picked in the kind switch after Add, N or the phone's round button, or opened on Correction by one account's statement on the Transactions page, "Correct balance" beside "balance now" in the PC statement header and an outlined "Correct" beside the account chip's balance on a phone, each with the check-circle icon and with the statement's account set (ACCT-07.22). The Accounts page's rows have no "Correct" button, archived ones included.
  Example: on the PC, with only Wallet picked in the Transactions filter, "Correct balance" opens the dialog on Correction with Wallet as the account; on the Accounts page Wallet's row offers only Edit.
  Source: MTKR-313 (Pavel, 2026-12-16: "I expect a fourth switch to be added, and the button on the accounts row to be removed."; and: "the button we've put on the acount row in the accounts page, between the balance and "edit" button – I want it gone."); the coordinator's call, 2026-12-16 (the statement's two buttons stay, opening the dialog on Correction).
- **ACCT-07.17** (screen) [retired 2026-12-19: replaced by ACCT-07.23; the order changed with MTKR-336] A new transaction's kind switch has a fourth choice, Correction, after Expense, Income and Transfer. Chosen, the dialog shows a correction's fields (the account, "I have" with "±", the app's balance then and the difference, When with its zone, the optional Category and the Note), and Save writes a balance correction, never a transaction. An edit of a transaction, and an imported line, offer only the three transaction kinds; a saved correction is edited in its own dialog (ACCT-08).
  Example: the user presses Add, picks Correction, types 123.79 with Wallet as the account and presses Save: a correction of Wallet to 123.79 € is stored, and no transaction is. Opening a saved expense shows Expense, Income and Transfer only.
  Source: MTKR-313 (Pavel, 2026-12-16: "I expect a fourth switch to be added"); the coordinator's call, 2026-12-16 (editing a correction keeps its own dialog). Overrides balance-corrections-design §5 ("Not in the transaction dialog").
- **ACCT-07.18** (screen) [retired 2026-12-19: replaced by ACCT-07.22; MTKR-336 laid Correction out like the other kinds, so the account no longer comes first] With Correction chosen, the account comes first, a picker. It starts as the statement's account when the list shows exactly one, an archived one too (ACCT-07.10), else as a new transaction's does (the last used on this device, else the only active account: TXN-03.6, TXN-03.15), faint with its source; an account typed in another kind before the switch stays typed. Save is refused while no account is picked ("Pick the account to correct."). Another account picked reads that account's balance then, and an amount typed takes its currency.
  Example: the list is filtered to the archived "Old card": "Correct balance" opens Correction on Old card, faint, "from the statement". With no statement, nothing used yet on this device and two accounts, the account is empty, and Save says "Pick the account to correct.".
  Source: MTKR-313; the coordinator's call, 2026-12-16 ("the account set"); balance-corrections-design §6 (an archived account can be corrected).
- **ACCT-07.20** (screen) On a PC, Correction's fields are laid out as Expense's are: the labelled grid, a 6rem label column to the left of the fields, in the order "I have" (the amount with "±", the app's balance then and the difference under it), Account, Category, When (the date, the time and the zone) and Note. The dialog that edits a saved correction has the same grid.
  Example: on a PC with Correction chosen, "I have" is the first row and Account the second, each label to the left of its field, as Amount and Account are on an expense; Category comes before When, as on an expense.
  Source: MTKR-336 (the review of MTKR-313/314, 2026-12-16: "On a PC the labels sit above the fields and Account comes first"); the layout call is the builder's, written on the ticket.
- **ACCT-07.21** (screen) On a phone (below `md`), Correction's fields use the line-and-chips pattern of the other kinds: "I have" large at the top with "±" beside it and the app's balance then under it, the account and the category as icon-labelled lines, and When and Note behind chips ("When: Now, 14:32", faint while derived; "Add a note") that open their field above the row, focused, where it stays. A date or time text that is no value opens When. The dialog that edits a saved correction has the same layout.
  Example: on a phone with Correction chosen, no date, time or note field shows until its chip is tapped; tapping "When: Now, 14:32" shows the date, the time and the zone with the date focused, and the chip leaves the row.
  Source: MTKR-336 ("On a phone it is a labelled form, not the line-and-chips layout the other kinds use"); DialogFieldsPhone and EntryChips are the pattern (TXN-01).
- **ACCT-07.22** (screen) With Correction chosen, the account is a picker. It starts as the statement's account when the list shows exactly one, an archived one too (ACCT-07.10), else as a new transaction's does (the last used on this device, else the only active account: TXN-03.6, TXN-03.15), faint with its source; an account typed in another kind before the switch stays typed. Save is refused while no account is picked ("Pick the account to correct."). Another account picked reads that account's balance then, and an amount typed takes its currency. Where it stands follows the layout of ACCT-07.20 and ACCT-07.21.
  Example: the list is filtered to the archived "Old card": "Correct balance" opens Correction on Old card, faint, "from the statement". With no statement, nothing used yet on this device and two accounts, the account is empty, and Save says "Pick the account to correct.".
  Source: MTKR-313 (ACCT-07.18, whose "the account comes first" MTKR-336 dropped); the coordinator's call, 2026-12-16 ("the account set"); balance-corrections-design §6 (an archived account can be corrected).
- **ACCT-07.19** (screen) A new correction is in the page's address, like a new transaction (`?new=correction`, TXN-02.14): the phone's Back closes it, and a reload opens it again on Correction. The dialog that edits a saved correction is not in the address: Back does not close it, and a reload does not reopen it.
  Example: with a new correction open, the address ends with `?new=correction`, and Back closes the dialog and stays on the list. With a saved correction open for editing, the address has no `new=` or `edit=`.
  Source: MTKR-313 (a correction became a kind of the transaction dialog, whose address is TXN-02.14); balance-corrections-design "Calls made" (Entering and editing: the correction dialog not in the address, "may be controversial").
- **ACCT-07.23** (screen) A new transaction's kind switch has a fourth choice, Correction, after Expense, Income and Transfer. Chosen, the dialog shows a correction's fields ("I have" with "±", the app's balance then and the difference, the account, the optional Category, When with its zone and the Note, in the order of ACCT-07.20; on a phone ACCT-07.21), and Save writes a balance correction, never a transaction. An edit of a transaction, and an imported line, offer only the three transaction kinds; a saved correction is edited in its own dialog (ACCT-08).
  Example: the user presses Add, picks Correction, types 123.79 with Wallet as the account and presses Save: a correction of Wallet to 123.79 € is stored, and no transaction is. Opening a saved expense shows Expense, Income and Transfer only.
  Source: MTKR-313 (Pavel, 2026-12-16: "I expect a fourth switch to be added"); MTKR-336 (the fields' order now follows the other kinds'); the coordinator's call, 2026-12-16 (editing a correction keeps its own dialog). Overrides balance-corrections-design §5 ("Not in the transaction dialog").

## ACCT-08 Fix or remove a correction
The user changes a correction he typed wrong, or removes one, and can take the removal back.
Where: the correction dialog, opened from the correction's row in the Transactions list (phone and PC)

- **ACCT-08.2** (data) A saved correction's account cannot be changed; to move it, the user deletes it and adds another.
  Example: a correction saved on Wallet by mistake cannot be moved to Revolut EUR in its dialog; the user deletes it and adds a new one on Revolut EUR.
  Source: balance-corrections-design §5, "Calls made" (Entering and editing).
- **ACCT-08.3** (data) Editing a correction keeps its zone (TZ holds the zone rules).
  Example: a correction saved in Europe/Berlin is changed to 120.00 € on a phone set to Asia/Tbilisi, and it stays in Europe/Berlin.
  Source: TASKS Done "Balance corrections" (Entering: "an edit keeps its zone"). See also TZ-03.2.
- **ACCT-08.4** (screen) Editing a correction adds Delete, which asks for confirmation inside the dialog; after the delete, the page's toast offers Undo, as for a transaction (TXN), and Undo brings the correction back.
  Example: the user presses Delete, confirms in the dialog; the dialog closes and a toast offers Undo; pressing Undo brings back 123.79 € at its moment.
  Source: balance-corrections-design §5 (Editing); TASKS Done "Balance corrections" (Entering; `BalanceCorrectionsRepository` restore).
- **ACCT-08.5** (calc) Deleting a correction makes the balances after it fall back to the plain sums.
  Example: Wallet held 150.00 € before a correction to 123.79 €, then an expense of −10.00 € after it: 113.79 €. Deleting the correction makes it 140.00 €; Undo makes it 113.79 € again.
  Source: balance-corrections-design §6 (Deleting a correction).
- **ACCT-08.6** (sync) A correction edited on one device and deleted on another is deleted on both after the sync.
  Example: offline, the phone changes the correction to 120.00 € and the laptop deletes it; after both sync, it is gone on both, and the balances after it are the plain sums.
  Source: balance-corrections-design §6 (Deleting a correction: delete wins).
- **ACCT-08.7** (sync) A correction edited on two devices is merged as a whole row: the latest edit wins, its amount, moment and note together.
  Example: offline, the phone sets 120.00 € at 10:00 and the laptop sets 118.50 € with the note "recount" at 10:05; after both sync, both show 118.50 € with "recount".
  Source: balance-corrections-design §6 (Sync: "Rows are merged as a whole, so the latest edit wins").

## ACCT-09 Start tracking an account that already holds money
The user starts using the app with money already on an account, and later brings in older history, without the starting money counting twice.
Where: the correction dialog (ACCT-07); the Accounts page

- **ACCT-09.1** (calc) The money already on an account is entered as a balance correction, not as an income, so it never counts as income.
  Example: on 9 Dec the user adds Revolut EUR (0.00 €) and a correction dated 1 Sep setting 1,500.00 €: the account shows 1,500.00 € plus its rows since 1 Sep, and no income of 1,500.00 € exists for budgets or reports.
  Source: REQUIREMENTS "Accounts" (money already on it is entered as a balance correction); balance-corrections-design (Pavel, 2026-11-29: "we'll be able to not count starting money twice"; "Why now").
- **ACCT-09.2** (calc) Older history added later, dated before the opening correction, does not change the balance after it; only the correction's difference changes.
  Example: Revolut EUR has the 1 Sep correction to 1,500.00 € and no other rows. An import then adds August: a salary of +2,000.00 € and rent of −800.00 €. The balance just before 1 Sep is 1,200.00 €, the correction's difference becomes +300.00 €, and the balance after 1 Sep stays 1,500.00 €.
  Source: balance-corrections-design "Why now", §6 (history inserted before a correction); import-design §11.2 (opening money).

## ACCT-10 Know which entry sets the balance when corrections and rows meet
The user needs the balance to come out the same however corrections and transactions are ordered, made on one device or two.
Where: the Accounts page and the statement's balances; the dialog of ACCT-07

- **ACCT-10.1** (calc) An account's balance is its last live correction's amount plus the legs after it, in the account's currency; with no correction it is the plain sum of its legs.
  Example: Wallet has an income of +200.00 € on 1 Dec, a correction on 3 Dec to 180.00 €, then an expense of −30.00 € on 4 Dec: its balance is 150.00 €. Without the correction it would be 170.00 €.
  Source: balance-corrections-design §3 (The cached balance); CLAUDE.md "Cached (derived) columns".
- **ACCT-10.2** (calc) Corrections and transactions share one order on an account, the statement's: by the day each falls on, then the instant, then the id. Which day a moment falls on is TZ's.
  Example: Wallet holds 100.00 €. An expense of −10.00 € on 26 Nov comes before a correction to 85.00 € on 27 Nov, so the correction's difference is −5.00 € and the balance after it is 85.00 €. TZ covers the case where the correction's instant is the earlier of the two.
  Source: balance-corrections-design §3 (One order everywhere); CLAUDE.md "Cached (derived) columns" (the statement's order). See also TZ-10.2.
- **ACCT-10.3** (calc) At the same day and instant, the correction comes after the transactions: the amount counted includes everything that happened at that moment.
  Example: Wallet holds 60.00 €; an expense of −5.00 € and a correction to 50.00 € both at 12:00 on 9 Dec: the expense counts first (55.00 €), the correction's difference is −5.00 €, and the balance is 50.00 €.
  Source: balance-corrections-design §3, §6 (The same moment), "Calls made" (Balances).
- **ACCT-10.4** (calc) Two corrections at the same moment go in the order they were created: the one created later comes later.
  Example: correction A to 50.00 € is created first and correction B to 48.00 € later, both at 18:00 on 9 Dec: the balance is 48.00 €, and B's difference is −2.00 €.
  Source: balance-corrections-design §3, "Calls made" (Balances).
- **ACCT-10.5** (calc) With several corrections, the later one decides from its moment on, and its difference is counted from the earlier one plus the rows between them.
  Example: +200.00 € on 1 Dec; correction A on 3 Dec to 180.00 € (difference −20.00 €); −30.00 € on 4 Dec; correction B on 5 Dec to 145.00 €: the balance before B is 150.00 €, B's difference is −5.00 €, and the balance after B is 145.00 €.
  Source: balance-corrections-design §6 (Two corrections on one account).
- **ACCT-10.6** (sync) Two corrections of one account made offline on two devices both stay after the sync. Each sets the balance at its own moment, the later one decides from then on, nothing adds up twice, and no warning is shown.
  Example: the phone corrects Wallet on 3 Dec 10:00 to 180.00 €, the laptop on 3 Dec 18:00 to 175.00 €, with no rows between; after both sync, both corrections are listed, Wallet's balance from 18:00 is 175.00 €, and the later one's difference is −5.00 €.
  Source: balance-corrections-design §6 (Two corrections on one account), "Calls made" (Balances; "may be controversial": no warning).
- **ACCT-10.7** (calc) A leg or a correction in another currency than the account's is not its money: the balance ignores it.
  Example: the EUR account Wallet holds 100.00 €; a leg of −20.00 USD on it (only a sync race writes one) leaves Wallet at 100.00 €.
  Source: TASKS Done "Account balances (cache)" ("legs in another currency are not its money"); balance-corrections-design §3 ("A correction in another currency than the account's is ignored").
- **ACCT-10.8** (sync) Rows that a sync brings in, dated before a correction, change only that correction's difference; the balance after it stays the typed amount.
  Example: Wallet held 150.00 € before a correction to 123.79 € (difference −26.21 €); the phone syncs an expense of −15.00 € dated before it: the difference becomes −11.21 €, and the balance after the correction stays 123.79 €.
  Source: balance-corrections-design §6 (History inserted before a correction; Sync: the balances are rebuilt after the merge).

## ACCT-11 Delete an account made by mistake
The user deletes an account he created by mistake or never used.
Where: the account dialog (phone and PC)

- **ACCT-11.1** (screen) Delete in the account dialog asks for confirmation inside the dialog; confirmed, the account leaves the page.
  Example: in the dialog of the empty account "Test", Delete shows an inline confirmation; confirming removes "Test" from the page and its totals.
  Source: TASKS Done "Accounts UI" (Delete with an inline confirmation).
- **ACCT-11.2** (data) Deleting an account is refused while live transactions use it.
  Example: Wallet has three live transactions: its Delete is refused, and Wallet stays.
  Source: TASKS Done "Accounts UI" ("refused while live transactions use the account").
- **ACCT-11.3** (data) Deleting an account is refused while it has live corrections.
  Example: "Cash AMD" has no transactions but one live correction: its Delete is refused. Once the correction is deleted, the account can be deleted.
  Source: balance-corrections-design §6 (An archived account), "Calls made" (Entering and editing); TASKS Done "Balance corrections" (Accounts).
- **ACCT-11.4** (data) Deleting an account is refused while a budget's rule or the accounts its money goes into, or a named period's salary rule, names it in any history entry, archived budgets included; the refusal names them, and archiving stays possible.
  Example: "Joint EUR" is named in the budget Food's rule and in the salary rule of the period "Payday month": Delete is refused, and the refusal names Food and Payday month (the step 2 plan gives the error the words "It is named in the rules of Food, Payday month."); Archive still works.
  Source: budgets-design §12 (References from JSON: "my call, as with transactions"); budgets-step2-plan Task 6 (`AccountInBudgetsError` and its message), "Calls made" 20; CLAUDE.md "Tags" (an account a budget names cannot be deleted; it can be archived).
- **ACCT-11.5** (screen) A deleted account cannot be brought back from the page: it has no list of deleted accounts and no Restore. Only a sync brings one back, when another device used it unseen (ACCT-11.6).
  Example: after deleting "Test", nothing on the Accounts page shows it or offers to restore it.
  Source: ideas decisions on the must-haves (Pavel, 2026-10-28: "3 — no: a rare case people settle among themselves"), declining must-have 3 (b), "a 'Show deleted accounts' list with Restore".
- **ACCT-11.6** (sync) An account deleted on one device comes back after a sync when another device, offline, used it in a way the deleting device never saw: it recorded transactions or a balance correction on it, or moved onto it a transaction the deleting device had on another account. It comes back as that device had it, its plain tags following any merge of them, and its balance counts those rows. Only the device whose sync brings the delete and those uses together counts the restore among its conflicts; the other device takes the account back with no note, so the deleting device sees none when it synced its delete before the other device synced its rows. It stays deleted when, at the sync, both devices hold it deleted (each deleted it, or one had already received the other's delete), and when the deleting device had every row using it in view (a transaction's delete undone there after the account's delete).
  Example: the laptop deletes the unused "Cash AMD" and syncs; the phone, offline, records two cash expenses of 1,500.00 AMD and 2,500.00 AMD on it, then syncs: "Cash AMD" is back on both devices, holding −4,000.00 AMD; the phone's sync counts one conflict, and the laptop's next sync shows none.
  Source: ideas decisions on the must-haves (Pavel, 2026-10-28: "3 — no"); ideas must-have 3 (the case, as a proposal); Pavel, 2026-12-10 (decisions record): pick A; stories-build-design §8.3; part 2 pre-flight ruling B2 (only a use the deleting device had not seen restores); part 2 plan, Task A4 (the restore is reported once, by the merge that restores it: a departure from the task's rows 1 and 18, which asked for a note on each device; manager, 2026-12-10); app (2026-12-10): `src/sync/repairAccounts.ts:71`, `src/sync/mergeEngine.ts:159`.

## ACCT-12 See my money by currency
The user wants a quick look at how much he holds in each currency, cash and bank side by side, without changing his groups.
Where: the Accounts page, "Show by currency" (phone and PC)

- **ACCT-12.1** (screen) "Show by currency", a toggle with an eye icon, groups the accounts by currency. It is temporary: leaving the page and coming back shows the usual groups.
  Example: the user turns on "Show by currency": the page shows EUR, GEL and AMD groups; he opens Transactions and returns: the page shows "Daily" and "Savings" again.
  Source: TASKS Done "Hide amounts and Show by currency"; ideas decisions on the nice-to-haves (Pavel, 2026-10-28: "9 — build a temporary 'Show by currency' toggle on the Accounts page (not kept when leaving it)").
- **ACCT-12.2** (calc) Within a currency, cash accounts and bank accounts are counted separately, shown side by side.
  Example: under EUR, Revolut EUR 1,200.00 € and N26 300.00 € count together as 1,500.00 €, and the cash account Wallet 80.00 € counts on its own beside them.
  Source: TASKS Done "Hide amounts and Show by currency"; ideas decisions on the nice-to-haves (Pavel, 2026-10-28, 9).
- **ACCT-12.3** (screen) Each row keeps its group's name, shown as an outlined chip.
  Example: in the EUR group, Revolut EUR shows an outlined "Daily" chip and Rainy day an outlined "Savings" chip.
  Source: TASKS Done "Hide amounts and Show by currency" ("each row keeping its group's name"); TASKS Done "Accounts UI" ("the by-currency group chip is outlined").
- **ACCT-12.4** (calc) The view's totals follow the Balances setting, like every balance on the page (ACCT-02.1).
  Example: Wallet shows 500.00 € today with a −40.00 € row dated next week: the EUR cash total is 500.00 € under "Up to today" and 460.00 € under "Including later rows".
  Source: transactions-list-design §14 "Other rulings taken during the run" (The Balances setting: the "Show by currency" totals).
- **ACCT-12.5** (screen) [retired 2026-12-16: no account row has "Correct" any more (ACCT-07.16, MTKR-313)] The view has no "Correct" button.
  Example: with "Show by currency" on, no account row offers "Correct"; turned off, each row has it again.
  Source: balance-corrections-design §5 (Accounts page: "the temporary 'Show by currency' view does not").
- **ACCT-12.6** (screen) Archived accounts are left out of "Show by currency" and of its totals.
  Example: with "Old card" (40.00 €, EUR) archived, the EUR group neither lists it nor counts its 40.00 €.
  Source: TASKS Done "Hide amounts and Show by currency" (silent); transactions-list-design §14 (The Balances setting names the archived and "Show by currency" totals apart). App today (2026-12-10): archived accounts are left out of "Show by currency" and of its totals, `src/stores/accounts.ts:56`; `src/components/accounts/byCurrency.ts:42`. Claude's call 2026-12-10: keep as the app does it. app (2026-12-10): `src/stores/accounts.ts:56`; `src/components/accounts/byCurrency.ts:42`.
- **ACCT-12.7** (screen) In "Show by currency", each currency block has the same chevron button ("Collapse EUR" / "Expand EUR"): a folded block keeps its header and total and hides its cash and bank lists; the fold is remembered on this device like a group's (ACCT-05.9).
  Example: the user folds the EUR block: "Cash" and "Bank" in EUR disappear and the EUR total stays; USD is unchanged.
  Source: MTKR-285 (Pavel, 2026-12-13: collapsible "when with the by-currency grouping").

## ACCT-13 Check that the balances are right
The user wants to trust the balances shown, and to have them rebuilt when something looks off.
Where: the Accounts page, the account dialog (phone and PC)

- **ACCT-13.1** (screen) "Recalculate balances" below the list rebuilds every account's balance, and "Recalculate" next to Delete in the account dialog rebuilds that account's; both then say whether anything was off.
  Example: after an interrupted session, Wallet shows a stale figure; "Recalculate balances" rebuilds every account and says something was off. Pressed again at once, it says nothing was off.
  Source: TASKS Done "Account balances (cache)" (the yellow "Recalculate balances" button and "Recalculate").
- **ACCT-13.2** (screen) The dialog's Recalculate message reports the balance it rebuilt, rows dated after today included, under either Balances setting; while the page leaves those rows out, it adds "(rows still to come included)".
  Example: Wallet holds 0.00 € up to today and a refund of +12.50 € is dated next week; under "Up to today", Recalculate in Wallet's dialog reports 12.50 € with "(rows still to come included)".
  Source: transactions-list-design §14 "Other rulings taken during the run" (The Balances setting: "The account dialog keeps the cache"); TASKS Done "Pavel's answers on the refresh (2026-10-30)".
- **ACCT-13.3** (data) [retired 2026-12-12: replaced by ACCT-13.7 and ACCT-13.8; MTKR-144 updates the balance from a transaction write's legs instead of rebuilding it] The balance is rebuilt on every transaction or correction write, after every sync merge, and on demand, so a write shows on the Accounts page without Recalculate.
  Example: Wallet holds 100.00 €; the user adds an expense of −4.50 €: the Accounts page shows 95.50 € at once.
  Source: CLAUDE.md "Cached (derived) columns"; TASKS Done "Account balances (cache)"; balance-corrections-design §3 (rebuilt on every correction write).
- **ACCT-13.4** (calc) An account's balance with every row counted equals its statement's running balance after its newest entry.
  Example: Wallet's statement shows 95.50 € after its newest row; under "Including later rows" the Accounts page shows 95.50 €.
  Source: transactions-list-design §6 ("It must agree with the account's balance on the Accounts page for the newest row"); balance-corrections-design §3 (the parity of the cache and the walk). See also TXLIST-08.2.
- **ACCT-13.5** (sync) A rebuilt balance is never an edit: devices whose stored balances differ for the same rows report no conflict over it, and after the merge both show the same balance.
  Example: the laptop and the phone hold the same rows, but the phone's stored balance for Wallet is stale at 90.00 € instead of 95.50 €: a sync reports no conflict on Wallet, and afterwards both show 95.50 €.
  Source: CLAUDE.md "Cached (derived) columns" (cache writes never bump `updated_at_utc`; `DERIVED_COLUMNS`); TASKS Done "Account balances (cache)" (Sync).
- **ACCT-13.6** (data) [retired 2026-12-12: replaced by ACCT-13.7; MTKR-144 updates the cache from the row's legs instead of rebuilding] A transaction write rebuilds each account it touches on its own, one account per rebuild, also for a transfer; the balances come out as a rebuild of all accounts gives.
  Example: a transfer of 40.00 € from Wallet to Card, then moved to Savings: Wallet, Card and Savings show the same balances a full Recalculate gives, and each was rebuilt separately.
  Source: MTKR-145.
- **ACCT-13.7** (data) A transaction write (create, change, delete, restore) updates the cached balance of each account it touches from the row's own legs, taking the old legs off and adding the new ones, and only legs after the account's last correction count; the balances and their scales come out exactly as a rebuild of all accounts gives, and where they could not (a leg of another scale than the cache's, the last part at the cache's scale removed) that account is rebuilt instead.
  Example: Wallet holds a correction of 100.00 € dated 1 Nov. A 10.00 € expense dated 20 Oct changes nothing; moved to 5 Nov it brings Wallet to 90.00 €; deleted again, back to 100.00 €; each time Recalculate finds nothing off.
  Source: MTKR-144.
- **ACCT-13.8** (data) The balance is kept up to date on every transaction or correction write (a transaction's by ACCT-13.7, a correction's by a rebuild of its account), and rebuilt in full after every sync merge, in the import's bulk writes and on demand, so a write shows on the Accounts page without Recalculate.
  Example: Wallet holds 100.00 €; the user adds an expense of −4.50 €: the Accounts page shows 95.50 € at once.
  Source: MTKR-144; CLAUDE.md "Cached (derived) columns"; balance-corrections-design §3.

## Decided, not built yet

- From an account's row, "show its transactions": the Transactions list filtered to that account. Source: ideas decisions on the nice-to-haves (Pavel, 2026-10-28, 2: "with the transactions UI, which gets a separate filtering UI"); TASKS To Do "CRUD UI".
- The account dialog's currency picker shows an edited currency format's symbol, not Intl's. Source: TASKS To Do "Currency formats".
- An Undo after discarding a dialog's changes, like the app's other undoable actions; app-wide, the account and account-group dialogs included. Source: TASKS To Do "Budgets (next)", "UX review fixes (18 Nov)" ("Later"); budgets-ux-fixes §1.6.
- What a correction's category means beyond a label (what may count it). Source: MTKR-319 (Pavel, 2026-12-15, call 3 B on MTKR-291).

## Declined or undecided

- A "checked on 12 Oct" marker on the Accounts page: named as not built, no decision either way. Source: balance-corrections-design §7, "Calls made" (Not built); TASKS Done "Balance corrections" (Not built).
- A report line for a period's corrections outside spending and income: named as not built, no decision either way. Source: balance-corrections-design §7, "Calls made" (Not built); TASKS Done "Balance corrections" (Not built).

## Gaps and conflicts

## Boundary notes

