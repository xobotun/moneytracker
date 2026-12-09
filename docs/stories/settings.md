# Settings: stories

Prefix: CONF
Mined: 2026-12-09 at commit a5e2a9e, from the docs only; not yet checked against the app.
Sources: docs/plans/2026-05-27-sync-settings-design.md ("Settings UI — new sections"); TASKS.md Done "Navigation & layout", "Persistence layer", "Base currency setting" (where it sits), "Currency formats (Pavel, 2026-10-30)" (where it sits), "Hide amounts and Show by currency", "Pavel's answers on the refresh (2026-10-30)", "Transactions list (read-only)", "Transaction dialog" (per-device settings), and To Do "Settings refactor (next)", "Known defects / open decisions"; docs/plans/2026-10-28-transactions-list-design.md §9, §14 ("Other rulings taken during the run", "Pavel's additions"); docs/plans/2026-11-01-transaction-dialog-design.md and its plan Task 2; docs/plans/2026-11-18-budgets-ux-fixes.md §1.7 and its plan Task S5; docs/plans/2026-11-10-budgets-design.md §10.6; docs/plans/2026-10-28-transactions-list-plan.md Task 10; REQUIREMENTS.md "Sync" (the last bullet); CLAUDE.md "Data & State" and "Per-device state".

Sync's own sections (This device, Sync status, Sync provider), the base currency and the formats of money, and the import's settings are SYNC's, RATES' and STAGE's. Every setting here is per device: none is synced.

## CONF-01 Choose which balance I see: up to today, or with later rows
The user decides whether the balance of an account counts rows dated after today.
Where: Settings, "Money" section; the effect is on the Accounts page and in the Transactions list's "balance now" (phone and PC)

- **CONF-01.1** (screen) Settings → Money has a "Balances" choice with two options, "Up to today" (the default) and "Including later rows" (a peek at where the balance is heading).
  Example: a fresh device shows "Up to today" picked; the user picks "Including later rows" and goes to the Accounts page, where every balance now counts rows dated after today (ACCT-02.2).
  Source: transactions-list-design §14 "Other rulings taken during the run" (The Balances setting; Pavel, 2026-10-30: "whether to count the future dates, or not. I don't think it's correct to show it on the current balance – but maybe someone will want a sneak peek"); TASKS Done "Pavel's answers on the refresh (2026-10-30)".
- **CONF-01.2** (data) The choice is kept on this device only, and is saved at once: the new value shows immediately, is stored, and goes back with an error message if storing fails.
  Example: the user picks "Including later rows" and reloads the page: it is still picked; on the other device of the same user it is still "Up to today".
  Source: transactions-list-design §14 (The Balances setting: "a per-device display preference … an optimistic save like Hide amounts"); CLAUDE.md "Data & State" (the layout store saves optimistically).
- **CONF-01.3** (calc) The choice changes only the balances shown as an account's balance (the Accounts page's accounts, groups, page total, archived section and "Show by currency" totals, and "balance now" in the Transactions list); stored balances, running balances, day ends, the "Future transactions" bar and sync do not change.
  Example: Wallet has 500.00 € in rows up to today and a −40.00 € row dated next week. "Up to today" shows 500.00 € on the Accounts page, "Including later rows" shows 460.00 €; Wallet's statement still lists both rows with the same running balances under either choice.
  Source: transactions-list-design §14 (The Balances setting: "The cache keeps counting every live row, and day ends, running balances, the Later bar and sync do not change"); ACCT-02.1, ACCT-02.2.
- **CONF-01.4** (screen) The account dialog's messages (archive's "It still holds …", Recalculate) do not follow the choice: they use the stored balance with every row counted, and add "(rows still to come included)" while the page leaves such rows out.
  Example: with "Up to today" and Wallet at 0.00 € plus a +12.50 € refund dated next week, Archive asks about 12.50 € with "(rows still to come included)" (ACCT-06.4).
  Source: transactions-list-design §14 (The Balances setting: "The account dialog keeps the cache", controller ruling); ACCT-06.4, ACCT-13.2.

## CONF-02 Choose where the ≥ goes in a partly-known total
The user decides how a total is written when some of its amounts have no rate and only a bound is known.
Where: Settings, "Money" section; the effect is on day headers and the Accounts page's totals (phone and PC)

- **CONF-02.1** (screen) Settings → Money has "Partly-known totals" with three options: "at least this much, before the minus" ("≥ −10.00 €", the default), "mathematically exact, before the minus" ("≤ −10.00 €") and "after the minus" ("−≥10.00 €").
  Example: a day with 10.00 € spent whose total has a left-out amount reads "≥ −10.00 €" by default; picking the second option makes it read "≤ −10.00 €"; the third, "−≥10.00 €".
  Source: transactions-list-design §14 "Pavel's additions" (7C: the three options); TASKS Done "Base currency setting" (Partly-known totals, `layout.boundStyle`).
- **CONF-02.2** (screen) The choice applies everywhere a partly-known total is shown: the Transactions day headers and the Accounts page's group and page totals alike.
  Example: the Accounts page total with a credit card at −500.00 € and an AED card at −20.00 AED with no rate reads "≥ −500.00 €" by default and "≤ −500.00 €" under the second option (ACCT-01.5).
  Source: transactions-list-design §14 "Pavel's additions" (7C); TASKS Done "Base currency setting".
- **CONF-02.3** (calc) [gap] Whether "≈" moves under "after the minus" is not clear: the record says "≈ never flips" and, in the same sentence, writes the approximate amount as "−≈23.40€" after the minus.
  Example: an approximate −23.40 € reads "≈ −23.40 €" under the first two options; under "after the minus" the record gives "−≈23.40 €", which moves the sign after the minus although it says "≈ never flips".
  Source: transactions-list-design §14 "Pavel's additions" (7C: "≈ never flips (`≈ −23.40€`, or `−≈23.40€` after the minus)").
- **CONF-02.4** (data) The choice is kept on this device only and saved at once.
  Example: picked on the phone, the laptop keeps its own.
  Source: TASKS Done "Base currency setting" ("per device, `layout.boundStyle`"); CLAUDE.md "Data & State".

## CONF-03 Show times and dates the way I read them
The user picks how times and dates are written across the app.
Where: Settings, "Visual" section (phone and PC)

- **CONF-03.1** (screen) The time format has three options: System (the locale's clock), 24-hour ("17:45") and 12-hour ("05:45 PM").
  Example: with 12-hour picked, a row at 17:45 reads "05:45 PM" on the Transactions page and in Settings' sync times.
  Source: transactions-list-design §14 "Pavel's additions" (7B); TASKS Done "Navigation & layout".
- **CONF-03.2** (screen) The date format has four options: System, ISO 8601, Day first and Month first; it changes the order and shape of a date, while month and weekday names stay the browser's.
  Example: 30 October 2026 reads "2026-10-30" under ISO, "30 Oct 2026" under Day first and "Oct 30, 2026" under Month first; a day header reads "Fri 2026-10-30" under ISO.
  Source: transactions-list-design §14 "Pavel's additions" (7B, the table).
- **CONF-03.3** (screen) A second setting, "Dates without a year", covers dates shown without a year: "like dates with a year" (the default, so nothing changes until picked), "System", "12 Nov" and "Nov 12"; each option is shown with today's date as its example. A date in another year keeps the full date setting.
  Example: with Date format "ISO 8601" and "Dates without a year" at "12 Nov", this year's day header reads "Thu, 12 Nov" and a date from 2025 reads "2025-11-12". Left at "like dates with a year", this year's header reads "Thu 2026-11-12".
  Source: budgets-ux-fixes §1.7 (`date-field-iso`); budgets-ux-fixes-plan Task S5 (Interfaces and the "calls made": "like dates with a year" as the default, a date of another year keeps the full date).
- **CONF-03.4** (screen) The formats apply app-wide: day headers, override markers, ≈ titles, the "Future transactions" bar's range, row times, journey dates, the Accounts page's "Rates refreshed" note, the sync times in Settings and the date pickers; the Budgets page's date field shows the short date until it is focused, and the other date fields keep ISO text for typing.
  Example: with Month first picked, the Budgets page's date field shows "Nov 12" until clicked; a transaction dialog's date field is typed as 2026-11-12 either way.
  Source: transactions-list-design §14 "Pavel's additions" (7B: where it applies); budgets-ux-fixes-plan Task S5 ("Other date fields keep ISO (a call)").
- **CONF-03.5** (data) The choices are kept on this device only and saved at once; a stored value that is not a known option falls back to the default.
  Example: a damaged stored date format is read as "System" and the Settings page still opens.
  Source: TASKS Done "Persistence layer" ("invalid stored values fall back to defaults"); budgets-ux-fixes-plan Task S5 ("a malformed stored value hydrates as 'like-full'").

## CONF-04 Group neighbouring transactions the way I like
The user decides which rows fold into a group when they share their tags.
Where: Settings, "Visual" section; the effect is on the Transactions list (phone and PC)

- **CONF-04.1** (screen) Settings → Visual has "Group neighbouring transactions" with four options: "Always", "Compact rows only" (the default), "Full rows only" and "Never", with a short description under the choice.
  Example: a fresh device has "Compact rows only"; picking "Never" shows compact rows as plain rows with no rail or dimming.
  Source: TASKS Done "Pavel's answers on the refresh (2026-10-30)" (7H; Pavel: "can we also implement the neighbour rule for 'Full mode' too? Actually, make it a setting"); transactions-list-design §14.
- **CONF-04.2** (screen) What a grouped row looks like is TXLIST's; this setting only decides which of the two row kinds apply the rule.
  Example: under "Always", both a full row and a compact row that continue the row above fold into its group.
  Source: TASKS Done "Pavel's answers on the refresh (2026-10-30)" (7H); transactions-list-design §14 (7H, 7L).
- **CONF-04.3** (data) The choice is kept on this device only and saved at once.
  Example: "Never" on the laptop leaves the phone at "Compact rows only".
  Source: TASKS Done "Pavel's answers on the refresh (2026-10-30)" (7H, "per device"); transactions-list-design §14 (an optimistic save).

## CONF-05 Pick the keyboard for amounts
The user whose phone's number pad is awkward picks the full keyboard for typing amounts.
Where: Settings, "Money" section; the effect is in the transaction dialog (phone)

- **CONF-05.1** (screen) Settings → Money has "Amount keyboard" with "Number pad" (the default) and "Full keyboard"; the transaction dialog's amount fields follow it (how the fields look is TXN's).
  Example: with "Number pad" the phone shows a decimal pad when the user taps the amount; after picking "Full keyboard" it shows the full keyboard.
  Source: transaction-dialog-design (Keyboard: Pavel, "some phone keyboards' number pads are awkward"); TASKS Done "Transaction dialog" (per-device settings).
- **CONF-05.2** (data) The choice is kept on this device only.
  Example: "Full keyboard" on the phone leaves the laptop on "Number pad".
  Source: transaction-dialog-plan Task 2 (the layout store, keys `transactions.*`); transaction-dialog-design.
- **CONF-05.3** (screen) [gap] The place of this setting in Settings is "my call" in the design (Money) and the plan says the Settings refactor "may move" it; nothing records that Pavel agreed to either.
  Example: after the Settings refactor the "Amount keyboard" choice may sit in another section; only its existence and its per-device nature are decided.
  Source: transaction-dialog-design ("my call on the place"); transaction-dialog-plan Task 2 ("the Settings refactor may move them").

## CONF-06 Hide the amounts when someone looks over my shoulder
The user blurs every amount on screen.
Where: Settings, "Money" section, and the toggle on the Transactions page (phone and PC)

- **CONF-06.1** (screen) Settings has the Hide amounts setting; it is the same per-device setting as the toggle on the Transactions page (turning one changes the other). What it hides, and how a hidden amount is revealed, is APP's.
  Example: the user turns Hide amounts on in Settings and opens the Transactions page: its toggle is filled (on).
  Source: TASKS Done "Hide amounts and Show by currency" ("a device setting in Settings"); TASKS Done "Transactions list (read-only)" (the toggle "the same per-device setting as Settings").
- **CONF-06.2** (data) The setting is kept on this device only.
  Example: on for the phone, off for the laptop.
  Source: TASKS Done "Hide amounts and Show by currency"; REQUIREMENTS "Sync" (the last bullet).

## CONF-07 Have my settings stay as I left them
The user changes how the app looks or behaves and expects the choices to stay after a reload, on this device only.
Where: Settings (phone and PC)

- **CONF-07.1** (data) Settings are stored in the device's own database and read when the app starts; a stored value that is not valid falls back to its default.
  Example: the user picks the dark theme and reloads: it is still dark. A stored time format "banana" is read as "System".
  Source: TASKS Done "Persistence layer" ("Layout store hydrates from SQLite on bootstrap (invalid stored values fall back to defaults) and persists across reloads"); TASKS Done "Review fixes (2026-10-18…)" ("hydrated layout settings are validated").
- **CONF-07.2** (screen) A visual preference shows its new value at once, is saved, and goes back to the old value with an error message if saving fails; money data is never saved this way.
  Example: the user picks "Day first"; if storing fails, the choice jumps back to the previous format and a message says it could not be saved.
  Source: TASKS Done "Persistence layer" ("visual settings save optimistically and revert on failure"); CLAUDE.md "Data & State" (the layout store exception); TASKS To Do "Settings refactor (next)" ("Visual and Money settings already report save errors").
- **CONF-07.3** (data) None of these settings reaches another device; a new device starts with the defaults.
  Example: after the user sets up the phone with 24-hour time and then installs the app on a laptop, the laptop shows the system clock until picked.
  Source: REQUIREMENTS "Sync" (the last bullet: "All settings are per-device and never synced"); CLAUDE.md "Per-device state".
- **CONF-07.4** (screen) [gap] Whether the "pin the sidebar" toggle, which resets on reload, is meant to stay temporary is left open ("intentional, document if it stays that way").
  Example: the user pins the sidebar open and reloads the app: it is unpinned; whether that is what is wanted is not decided.
  Source: TASKS "Known defects / open decisions" (the last item); TASKS Done "Navigation & layout" ("Pin/unpin toggle button (resets on reload)").
- **CONF-07.5** (screen) The Settings page holds the sections Visual, Money, This device, Sync status and Sync provider in this order, and, in a development build only, a last section "Developer".
  Example: in the production app the page ends with "Sync provider"; in a development build "Developer" follows it.
  Source: sync-settings-design "Settings UI" (three Divider sections appended after Visual); TASKS To Do "Settings refactor (next)" (the five sections); transactions-list-plan Task 10 (a last section "Developer").

## CONF-08 Try the app with made-up data (development builds)
A developer adds demo transactions to see every case of the Transactions list.
Where: Settings, "Developer" section (development builds only; phone and PC)

- **CONF-08.1** (screen) A development build shows an "Add demo transactions" button under "Developer"; a production build has neither the section nor the demo-data code.
  Example: the app served by the dev server shows the button; the deployed app does not.
  Source: transactions-list-design §9 ("exists only in dev builds … the generator is a dynamic import so production bundles do not carry it"); TASKS Done "Transactions list (read-only)" (Dev builds).
- **CONF-08.2** (data) Pressing it adds about 300 transactions over the last three months, through the same write path as the app's own (rules apply, balances are recalculated), creating first whatever is missing, named "Demo …": accounts in EUR, KZT and GEL (one cash), categories with sub-categories, merchants, places, a journey and plain tags.
  Example: on a fresh database the button creates the Demo accounts and tags and 300 rows; on a database that already has accounts and tags it uses the live ones.
  Source: transactions-list-design §9; TASKS Done "Transactions list (read-only)" (about 300 over three months, `src/transactions/demoData.ts`).
- **CONF-08.3** (data) Pressing it twice adds a second batch; it never deletes anything.
  Example: two presses give about 600 demo rows.
  Source: transactions-list-design §9.
- **CONF-08.4** (sync) Demo rows are real rows and sync like any others, so the button must not be pressed on a device that syncs with real data.
  Example: demo rows added on the laptop appear on the phone after both sync.
  Source: transactions-list-design §9 ("Demo rows sync like any others: do not press it on a device that syncs with real data").
- **CONF-08.5** (data) A batch of 60 or more also gets fixed showcase rows on recent days (a very large KZT income, a purchase abroad, a date override inside the visible days, a row later today, the custom currency DEMO without a rate, BTC in each unit).
  Example: the 300-row batch includes a row dated later today and a DEMO amount with no rate.
  Source: TASKS Done "Transactions list (read-only)" (Demo data: fixed showcase rows in every batch of 60 or more); transactions-list-design §14.
- **CONF-08.6** (screen) On the Transactions page, with no transactions in a development build, the empty state points to the demo button.
  Example: an empty development database shows "No transactions yet" with a pointer to Settings → Developer.
  Source: transactions-list-design §2 ("Empty states": "in a dev build, a pointer to the demo data button").

## Decided, not built yet

- Exporting the whole database as a ".sqlite" file from Settings, and later importing one: the capability exists in code, the Settings control does not. Source: TASKS To Do "Settings refactor (next)", After the refactor, item 2.
- A Settings UI for currency formats (the API exists, "Pavel: overrides later"). Source: TASKS To Do "Currency formats" (RATES' to describe).
- The "Settings refactor": splitting the Settings page into section components, with accessibility of the sync sections; "what the refactor covers beyond the split is to be discussed with Pavel". Source: TASKS To Do "Settings refactor (next)".
- Budget notifications on or off in Settings → Budgets, the transaction dialog's budget list; Pavel put the daily digest into TODO. Source: budgets-design §10.6 ("Phase 2"); budgets-decisions (Pavel: "Let's put daily digest into TODO for now.").

## Declined or undecided

- Where Settings keeps items that live only in the layout store's defaults (for example the pinned sidebar): intentional or not is left open (see CONF-07.4). Source: TASKS "Known defects / open decisions".
- Whether the sync-related sections stay in the same page after the refactor, and what else the refactor covers, is undecided. Source: TASKS To Do "Settings refactor (next)".

## Gaps and conflicts

- CONF-02.3 [gap] Whether "≈" moves under "after the minus": the record says both.
- CONF-05.3 [gap] The Amount keyboard setting's place in Settings is the design's "my call" and may move.
- CONF-07.4 [gap] Whether the sidebar pin resetting on reload is intended is left open.

## Boundary notes

- Settings → Budgets (gauge looks as bars or dials, warning thresholds of 80 % and 100 %, and the Budgets page's view kept on the device) is described in budgets-design §10.6 and built with the budgets pages; it belongs to GAUGE (the dials) or BUDGET (the page). Not written here; a later pass should decide.
- Theme preset, dark mode, navigation position and sidebar mode are Settings controls (TASKS "Navigation & layout") whose behaviour is APP's; only their persistence is CONF-07.
- Base currency (Settings → Money) and currency formats are RATES'; the import's own settings and the private-repository note are STAGE's and SYNC's (SYNC-01.6, SYNC-01.7).
- Hide amounts (CONF-06) is APP's for what it hides; the Settings control is stated here only as the same setting.
- Demo budgets (`addDemoBudgets`, run from the browser console, not from a button) are BUDGET's.
- CONF-02.3: a later check against the app should look at how "≈" is written under "after the minus".
- "Settings opens with no network call" is SYNC-01.8.
- CONF-01.3 and ACCT-02 state the same effect from two sides; ACCT holds the numbers on the Accounts page, CONF the setting itself.
