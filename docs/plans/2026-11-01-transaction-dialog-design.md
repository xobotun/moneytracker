# Transaction dialog: design

**Status:** Agreed with Pavel, 2026-11-01, after a builder check. Points marked *(my call)* were decided by Claude while writing this and can be vetoed.
**UX round 1 (2026-11-01):** [the UX changes](2026-11-01-transaction-dialog-ux-changes.md) and [the mockup](2026-11-01-transaction-dialog-mockup.dc.html) (frames 2a–2e) change the layout, the keys and some wording. Layout, wording and keys follow them; where one differs significantly from this doc's behaviour, neither wins by default: it is thought through and the call recorded (Pavel): see [Rulings on UX round 1](#rulings-on-ux-round-1). Use the app's theme and icons, not the mockup's.
**Built:** 2026-11-02; what differs, the calls made on the way and the limits found are in [§12 As built](#12-as-built-2026-11-02).
**Builds on:** [category-vs-tag decisions](2026-10-26-category-vs-tag-decisions.md) (§2.3 typed and derived values, §2.4 amounts and splits, §2.6 places and merchants, §2.7 journeys, §2.8 kinds), [exchange-rates decisions](2026-10-25-exchange-rates-decisions.md) ("The transaction form pre-fills"), [transactions list design](2026-10-28-transactions-list-design.md) (where the new row shows up), TASKS.md "CRUD UI → Transactions".

## 1. Why

The app can show transactions but not record them; the only rows so far are demo data. This dialog adds and edits one transaction. Its main job is recording a purchase at the till, right after paying, on the phone or the PC (both are used equally). That has to be quick: for a shop the app already knows, open → type the amount → Save, with the place, merchant and category filled in from the phone's position.

## 2. Goals, non-goals, anti-goals

**Goals**
- Add expenses, incomes and transfers, in one or two currencies, with every field the data model has (REQUIREMENTS.md "Transactions"), category splits included.
- At the till: amount, then Save, when the place is known. Everything else is pre-filled and looks pre-filled.
- Edit and delete a saved transaction.
- Work offline, on a phone (390 px) and a PC, light and dark, by touch and by keyboard.

**Non-goals (this build)**
- Receipts and OCR (Pavel has separate plans): one receipt is one transaction, with one amount per category.
- Reading bank push notifications (not possible from a PWA now) and statement import.
- Editing a tag's details from the dialog: new tags are created by name only; details are edited on the Tags page.
- Recurring transactions, fractional splits, "for whom" (decisions doc §4).
- A sync that changes the transaction while its dialog is open (TASKS.md, "Later"). Built later (2026-12-13, MTKR-171): the dialog says the row changed or was deleted on another device, and Save writes what it shows over a change (TXN-12.8 to TXN-12.10).
- Manual rate overrides, a map in the dialog, searching addresses.

**Anti-goals: it fails, even if it works, when**
- reopening a saved transaction shows anything other than exactly what was saved;
- a pre-filled value overwrites something the user typed;
- recording a purchase at a known place takes more than the amount and Save;
- saving waits for the network, or typed input is lost (a scroll, a rate arriving, a sync).

## 3. Scenarios it must handle

| Scenario | What it means for the dialog |
|---|---|
| At the till (the main one) | Phone, maybe offline. Time = now, place from the position, merchant from the place, category from the merchant. |
| A purchase recorded later | Just a new row: the app cannot tell it from one made at home, so nothing special happens. The user fixes the date and drops or changes the place. |
| Working through a bank statement on the PC | Past dates typed by keyboard, the bank's exact charge typed over the converted amount, missing rows added and amounts corrected one after another. |
| A planned row (a taxi tomorrow, next month's rent) | A future date. The list already shows such rows faded under "Future transactions". |
| One currency: Rewe €84.30 | One amount. |
| Another currency: a EUR card paying 800 AMD; a KZT card paying GEL | The price is typed; the account amount comes from the day's rate (faint) until the bank's real charge is typed over it. |
| Split: Amazon €140 = Clothing €60 + Office €80 | Several categories, each with its own amount; in two currencies each part has both. A negative part (trade-in) warns. |
| Refund: Amazon returns €60 | An income from a merchant into its category (Clothing). |
| Salary; the opening balance of a new account | An income (REQUIREMENTS: an account starts at zero; money already on it is an income). Note, 2026-11-29: the opening balance is now a balance correction, entered in a dialog of its own, not in this one ([balance corrections design](2026-11-29-balance-corrections-design.md)). |
| Transfer: checking → savings; EUR → GEL travel card; ATM → cash | Two accounts; two currencies means two amounts, both usually typed. A transfer has a category too (Savings, Cash withdrawal). |
| BTC; a custom currency with no rates (DEMO) | Up to 8 decimals; with no rate the second amount stays empty and is typed. |
| Rent paid on 28 Oct, counted for 1 Nov | Date override ("accounted for"). |
| Abroad | The time is the local time where the phone is, with the phone's time zone. |

## 4. Opening and closing

- **The app opens on Transactions** (Pavel, 2026-11-01), so the till is launch → Add → amount → Save. `/` leads to Transactions; the placeholder Home page leaves the navigation *(my call)*.
- **The dialog has a URL:** `?new=expense` (or `income`, `transfer`) and `?edit=<id>` on the Transactions page. The phone's Back closes it (asking first, below), a reload reopens it, and the web app manifest gets an Android home-screen shortcut "New expense" that opens it straight away (iOS has no such shortcuts).
- **Add:** on the phone, a floating round button in the bottom corner of the Transactions page (above the bottom navigation when the navigation is at the bottom). On the PC, an "Add" Button in the list's pinned toolbar *(my call)*.
- **Edit:** a tap or click on a row (rows become Buttons in the list's sense: hover, focus, Enter; CLAUDE.md UI rules).
- **Phone:** full screen. **PC:** a centred dialog, the list dimmed behind (Pavel), like the account and tag dialogs.
- **Title:** "New expense" / "New income" / "New transfer"; "Expense" etc. when editing *(my call)*.
- **Closing with changes** (✕, Escape, the phone's Back, a click outside on the PC) asks "Discard your changes?" first. In a new transaction, only what the user typed counts as a change; pre-filled values do not *(my call)*.
- **After Save** the dialog closes and the list shows the row without moving the reader's place (the list's "keep the day on screen" rule). The account's balance cache is rebuilt in the same database write, as `TransactionsRepository` already does.

## 5. New and edit mode

This is the central rule (Pavel): **only a new transaction fills anything in by itself.** A saved transaction opens exactly as it was saved, whether a second or a year later, and nothing in it changes unless the user changes that field:
- every value shows as typed (normal text); there are no reset buttons;
- no position is asked for, no rate fills in, no journey or default category is applied;
- changing one field never changes another: changing an amount leaves the other side and the split parts as they are (a split then shows the difference until the parts are fixed; §6.5). One exception: a transaction with a single category has no parts to keep, so that category always holds the whole amount (decisions doc §2.2).

In a new transaction, the derived-values rule applies (CLAUDE.md UI rules, decisions doc §2.3): pre-filled values are fainter, hover or focus names the source, typing over one makes it typed, and a pre-filled value follows its source until it is typed. There are no reset buttons but "Use the rate" (Pavel, 2026-11-03; §12).

## 6. The fields, top to bottom

Rough order (Pavel: amount → merchant/category → date → the rest; the order may change after trying it):

```
[ Expense | Income | Transfer ]
Amount      [ 12.50        ] [GEL ▾]
Account     [ Revolut EUR ▾ ]  4.21€ ≈ from the rate of 1 Nov
Merchant    [ Rewe         ]  (from Rewe Alexanderplatz)
Category    [ Groceries    ]  [Split]
When        [ 2026-11-01 ] [ 14:32 ]
Place       [ Rewe Alexanderplatz ]  nearby: dm · Lidl · Spar
Journey     [ Summer 2026 > Lisbon ]
Tags        [ #weekly-shop ]
Description [               ]
[Accounted for another day]
                         [Delete]    [Cancel] [Save]
```

The amount gets the focus when the dialog opens.

### 6.1 Kind
A three-way switch at the top *(my call)*: Expense (default), Income, Transfer. The kind follows from which sides are accounts (decisions doc §2.8); the switch only chooses which account fields show. Switching keeps every value that still fits (amount, account, category, date, tags, description). Amounts are typed without a sign; the kind gives the direction *(my call)*. An amount of 0 is allowed (Pavel); a negative total is not.

### 6.2 Amounts and currencies
- **Expense:** "Amount" is the price, in the purchase currency (the receipt's), stored on the *to* side. Its currency starts as the account's currency, or the active journey's currency (§6.8), and the user can change it to any code (the same currency picker as the account dialog: codes in use first, then ISO 4217, custom codes allowed). When the purchase currency differs from the account's, the account amount (the *from* side) shows next to the account: "4.21€ ≈ from the rate of 1 Nov".
- **Income:** the same, mirrored: the amount in the payer's currency is the *from* side, and the amount on the account the *to* side.
- **Transfer:** each account has its own amount in its own currency. With one currency there is one amount.
- **Filling in the second amount** (new transaction only): at the applied rate of the transaction's date (`RateService.ensure(date, pair)`), else the newest earlier applied rate (the `RateTable` rule), faint, the source named ("from the rate of 26 Oct"). It follows the date and the other amount until typed. A rate that arrives while the dialog is open fills in only a value that is still derived. With no rate at all (offline, a custom currency), the field stays empty and must be typed. Rates are fetched outside any database transaction.
- **Typed both** (the bank's real charge): the transaction's own rate shows, with its gap to the day's rate ("+1.8% over the day's rate") *(my call, the optional extra of the rates decisions)*.
- **Typing:** the decimal separator may be "." or "," *(my call)*. Amounts are kept as typed (scale as typed); at most 8 decimals for BTC-like currencies.
- **Keyboard:** a per-device setting "Amount keyboard: Number pad (default) / Full keyboard" (Pavel: some phone keyboards' number pads are awkward). Number pad = `inputmode="decimal"`. It lives with the other per-device settings (Settings → Money) *(my call on the place)*.

### 6.3 Accounts
- Expense: "Account" (the *from* side). Income: "Account" (the *to* side). Transfer: "From" and "To".
- Pickers list the active accounts in their groups, as the Accounts page orders them. An edited transaction keeps an archived account it already has, marked "(archived)". A transfer cannot use the same account twice.
- **Pre-filled** in a new transaction *(my call)*: when the list shows exactly one account (statement mode), that account; otherwise the account used last on this device for that side (per device, not synced). Faint, with the source named.

### 6.4 Merchant and category
- Merchant: one tag of kind merchant, picked or typed. Shown for expenses; on incomes and transfers it hides behind a small "Merchant" Button unless it has a value (decisions doc §2.6; a refund needs it).
- Category: at least one. Picking or typing finds a tag by its name, any of its other names (synonyms, merged names) or its path; the main name is shown.
- **Pre-filled** in a new transaction: the merchant from the place (§6.7), the category from the merchant's default category. Each follows its source until typed: picking another place changes a merchant that is still derived, and a typed merchant brings its own default category if the category is still derived (decisions doc §2.6 example).

### 6.5 Category split
- A "Split" Button turns the category into a list of parts: each part is a category and its amount, both sides when there are two currencies, using `src/money/split.ts` (typed vs. derived parts, the worked example of decisions doc §2.4).
- Parts the user has not typed share what is left; the totals row always shows the transaction's own amounts; rounding is display-only.
- Warnings, non-blocking: a negative part; parts that no longer share one rate (with "Undo last edit"). Both show when both apply, one line each *(my call; the decisions doc left this to this design)*.
- A difference between the parts and a total (only possible when every part is typed, or in edit mode) is shown and **blocks Save** until fixed, because a saved transaction's parts must add up exactly (`transactionRules.ts`) *(my call)*.
- Removing parts down to one goes back to a single category.

### 6.6 When
- Date and time, the local time at the place; the zone is the phone's (TASKS: no zone per place). In a new transaction both start as the moment the dialog opened, faint ("now") *(my call)*. Future dates are allowed.
- In edit mode the stored local time and zone are shown and kept; when the zone differs from the device's, the field names it *(my call)*.
- The date field must accept a typed ISO date (statement work on the PC). The PrimeVue DatePicker currently garbles typed ISO dates (TASKS, Known defects): fix it or use another input here.
- **No exact time** (2026-12-09, Pavel on engine call 188: "Add this as a checkbox to "create/edit" transaction too."): a checkbox beside the time (`transaction-date-only`). Ticked, the time input goes and Save writes noon of the day with the time source `date`; unticked, the time comes back and the row is `typed`. A saved date only opens ticked and keeps its stored moment while its day is unchanged; the subtitles and the phone's When chip name the day alone. See docs/import-map.md, "Rows with a date only".
- **Accounted for another day** (the date override): behind a Button of that name; it shows a date field. The list's wording is "accounted for <date>" / "paid <date>".

### 6.7 Place
- One tag of kind location. In a new **expense**, the dialog asks for the phone's position when it opens *(my call: not for incomes and transfers, where it is rarely where the money moved; the nearby choices still show for an ATM withdrawal if the user opens the Place field)*.
- **Filled in only when the position is inside a place's circle** (its own `radius_metres`, Pavel; not the "about 150 m" of decisions doc §2.6). Inside several circles, the smallest wins *(my call)*: a shop inside a mall's circle. Places with automatic matching off are never filled in.
- **Nearby choices:** up to five nearest places, measured from their circle's edge, within 500 m, automatic matching off included, as one-tap chips under the field *(my call on the numbers)*. Matching uses `TagDetailsRepository.nearestLocations`.
- The position arrives in its own time: it fills in only what is still derived or empty. Permission refused or no fix: nothing is filled in, a faint "Position not available" shows once, nothing nags.
- **The position is stored** (Pavel, 2026-11-01; decisions doc §2.6): when a fix arrives while a new expense is open, its coordinates go into `transactions.location_lat` / `location_lon` (synced like every column), whether or not a place matched, so old rows can be matched to a place made later or shown on a map. Picking or creating a place by hand never touches them; without a fix they are NULL; edit mode keeps them as saved and has no field for them.

### 6.8 Journey
- One tag of kind journey.
- **"On a journey" switch** (decided 2026-10-26: per device, not synced). It is **on or off, nothing more** (Pavel, 2026-11-01): while it is on, the journey is whichever one is under way today (`currentJourney()` in `src/tags/journeys.ts`: the most specific, then the latest). So when the other phone presses "Continue journey" (Lisbon → Porto), this device follows to Porto by itself. When no journey is under way, nothing is filled in; the switch stays on until turned off by hand.
- The switch is built in this work. It lives on the Journeys tab next to the current journey ("On this journey on this device"); pressing "Continue journey" on a device turns it on there *(my call on the place)*.
- In a new expense or income with the switch on, the journey is pre-filled, and the amount's currency from the journey's currency (`journey_details.currency`, inherited down the tree). Not on transfers (TASKS).
- **Offer to join once:** while the switch is off and a journey is under way, a new transaction shows one line: "Lisbon is under way. Join it on this device? [Join] [Not now]". Each journey is offered once per device (the device remembers which it offered); after that, joining is done on the Journeys tab (TASKS). A journey made on this device counts too: tags record no device *(my call: the dialog is where it matters)*.

### 6.9 Tags and description
- Tags: any number of plain #tags, chips with autocomplete; a synonym finds the tag, the main name shows.
- Description: optional free text, one line; empty is stored as NULL. `description__auto` is never edited or written; in edit mode it shows read-only as the "Auto note" (§12).

## 7. New tags typed in the dialog

Pavel: allow typing a name that does not exist yet, for merchants, places, categories, journeys and #tags; no detail editing in the dialog.
- A picker offers "Create “<name>”" when no live tag of that kind has that name or other name (case-insensitive). A name that matches an archived tag offers that tag, marked "(archived)", instead *(my call)*.
- The tag is created **on Save**, in the same database transaction as the transaction; Cancel creates nothing *(my call)*. It is top-level, with its kind's default look (a random preset colour, the kind's icon), as a new top-level tag on the Tags page gets.
- So the next visit to the same shop fills itself in *(my call)*:
  - a place created here takes the phone's position (if there is one, with the default 10 m radius) and the dialog's merchant;
  - a merchant created here takes the dialog's category as its default category, when there is a single one.

## 8. Saving

Save refuses, saying what is missing next to the field:
- no account on a side the kind needs; the same account on both sides of a transfer;
- a missing amount (both are needed when the currencies differ);
- no category; parts that do not add up to both totals.

Then the row is written through the repository (`TransactionsRepository.create` / `update`; new tags with it, in one transaction). The last-used account is remembered. On the PC, Enter in a one-line field saves *(my call)*. There is no "save and add another" (one receipt is one transaction).

## 9. Delete

Edit mode only, a Delete Button in the footer (like the account and tag dialogs). Pavel: **confirm, and offer Undo.** The confirmation is inline ("Delete this transaction? [Delete] [Keep]"); after it the dialog closes and a toast says "Transaction deleted" with an Undo Button for 10 seconds *(my call on the form and the time)*. Undo restores the row (clears `deleted_at_utc`, bumps `updated_at_utc`, rebuilds the balances), as a normal edit that syncs. Both steps need building: `softDelete` exists, a restore does not, and the app has no toast set up yet.

## 10. Constraints

- CLAUDE.md UI rules: every action a PrimeVue `Button`; icon buttons with labels from `md` up and an `aria-label` naming the target; one phone width (`md`); derived values look derived.
- Financial data is write-through (SQLite first, then state); per-device preferences (amount keyboard, last-used accounts, the journey switch) save optimistically like the layout store.
- Nothing awaits the network inside `db.transaction`. Matching places, reading tags and saving all work offline.
- Domain types at the repository boundary (`MoneyAmount`, `LocalMoment`, `ShortId`, `UUID`).
- Tests first where they fit (Vitest); a browser check at 390 × 844 and 1280 × 800, light and dark, with throwaway `*.pw.ts` specs.

## Rulings on UX round 1

Three UX changes differ from this doc in behaviour. Claude decided them for Pavel on 2026-11-01, after weighing both sides; each can be vetoed. Where a ruling and a section above differ, the ruling wins.

- **Saving blocked (UX13 vs §8).** Ruling: Save is never disabled. Pressing it, Enter or Ctrl/⌘ + Enter while something is missing writes nothing, moves the focus to that field, marks it with the reason under it, and shows the reason in UX13's line above Save. Nothing shows before the first press; after it, the line names what is still missing and goes when nothing is — a disabled button cannot be focused, and the two keyboard saves need this refusal anyway; at the till a tap on a dead button explains nothing, while a refused one takes the thumb to the field; a new expense would otherwise open under "Type the amount to save". The account, grouping and tag dialogs work this way already (`submitted` → `shownErrors`); only the merge dialog disables its button, for a choice it computes, not a form typed from scratch — if wrong: at a new place the reason shows only after one press (2b's line is not there before it); switching to UX13 is a template change, since the reason is computed live either way.
- **New places (UX9 vs §7).** Ruling: "New place here" stays, as a shortcut into naming one: it focuses the Place picker with the merchant's name typed in (caret at the end; empty without a merchant), so Enter on "Create “Lolita”" makes it, and on Save it takes the position, the 10 m radius and the merchant as §7 says — a place needs a name the user will know again among the nearby chips and on the Tags page; offline there is nothing to name it after (coordinates mean nothing to a reader, and a second "New place" would be refused as a duplicate name); UX9's own reason is that this is the moment to name it. The next visit fills in the place, merchant and category when its position lands inside the circle, and offers the place as the first nearby chip when it lands just outside — if wrong: one Enter more, once per new place, never per visit.
- **Journey on the phone (UX6 vs §6.8).** Ruling: the phone's chip row has a Journey chip on every expense and income, new or edited: the journey's name when set (faint while derived), an outlined "Journey" while empty, after Place as on the PC; none on transfers — without it a phone with "On a journey" off could not give a journey to one row, or to a saved row later (a flight booked before the trip), and the phone is used as much as the PC; the switch and the once-only offer are for "from now on", not for one row; an outlined chip keeps the field out of the way until wanted, like the Merchant button on incomes — if wrong: 2a goes from five chips to six at 390 px; if the row then wraps Save under the number pad (the plan's 390 × 520 check), the till case breaks.

## 11. Left to the builder

- Writing new tags and the transaction in one database transaction (both repositories' writes need to share one `tx`).
- Where the per-device state lives (amount keyboard, last-used accounts, the journey switch, journeys already offered): the layout store / `settings` table pattern.
- The time of day stored for an "accounted for" date.

- Component structure, the store or composable that holds the dialog's state, and how the typed/derived state is modelled (`split.ts` already models it for amounts and parts).
- The exact look of each field, the floating button and the toast, within the UI rules and the existing dialogs' style.
- How the list reloads after a save or an undo, within its keep-the-place rule.
- Whether the PrimeVue DatePicker is fixed or replaced for typed ISO dates.

## 12. As built (2026-11-02)

Built per the [plan](2026-11-01-transaction-dialog-plan.md) on branch `transaction-dialog`, in 19 tasks. A review agent checked each task's changes; Important findings were fixed and checked again within the task, minor ones fixed or listed in TASKS.md. Two final reviewers then read the whole branch, and one fix wave closed what they found. It was then checked in Chrome (Playwright) with demo data at 390 × 844 and 1280 × 800, light and dark, and at 390 × 520 for a phone with its number pad open. The checks covered the till case, each UX frame's state, keyboard only from N to Save, Back with typed input and the shortcut URL.

The code:
- The draft model: `src/transactions/draft.ts`, with `draftAmounts.ts` and `draftSplit.ts`.
- Typed input (`entryInput.ts`), place matching (`placeMatch.ts`), the pickers' options (`tagPicking.ts`) and the URL (`dialogUrl.ts`).
- `src/views/useTransactionDialog.ts`, and the openers in `useDialogOpeners.ts`.
- The write-through store `src/stores/transactions.ts`. It holds no rows; it bumps a revision for the list.
- The components in `src/components/transactions/dialog/`: `TransactionDialog.vue` over the two layouts, `DialogFieldsPc.vue` and `DialogFieldsPhone.vue`. Also `UndoToast.vue`, `DateInput.vue` and `TimeInput.vue`, which share `src/components/useCommittedText.ts` (text committed on blur and Enter, as the amounts' is), and `src/components/unparsedTexts.ts` (the dialog's store of text that does not parse, by input id).

The per-device state uses the settings keys `transactions.amountKeyboard`, `transactions.lastAccounts`, `transactions.onJourney` and `transactions.offeredJourneys`. The layout store holds it.

The three rulings on UX round 1 stand as built:
- Save is never disabled. Its reason shows from the first press.
- "New place here" puts the merchant's name into the Place picker.
- The phone's chip row has a Journey chip. 2a still fits above the number pad with six chips.

### What differs from the design

- **The PC dialog hangs from a fixed top:** 5vh down, at most 90vh tall, the fields scrolling inside beyond that. It is not centred, because a centred dialog moved every field whenever its height changed (the join offer going, a split part added, the Place field opening), against UX12's reason.
- **Titles (UX2, UX18).**
  - New: the title is for screen readers only; the kind switch stands in for it.
  - Edit: "Edit expense", "Edit income" or "Edit transfer", with the saved date and time under it ("Fri, 30 Oct, 09:12"). The kind switch sits beside it, or below it on a 390 px phone.
- **Field order.**
  - The PC follows UX16. "Accounted for another day" sits on its own line under When, not at the end.
  - The phone follows UX4–6: the amount, the account line, Merchant, Category, then the chips (When, Place, Journey, Tags, Note, Accounted for…).
- **The second amount (UX7–8).**
  - On the PC it is a faint field beside the account, with its rate as the title.
  - On the phone it is a dashed Button: "≈ 3,412.44₸ · rate of 2 Nov · tap to type".
  - With both typed, the rate line shows under them ("423.28 AMD per € · +1.6% over the rate of 24 Oct") with "Use the rate: 1.86€".
- **Split (UX14–15).** A gap comes with one-tap fixes ("Add 2.00€ to Office", "Add to Clothing"). The warnings share one box under the parts.
- **When (§6.6).**
  - The date is typed into a plain field (`DateInput`): ISO 8601 whatever the date setting, with a calendar in a popover behind "Pick a date". This closes the DatePicker defect for the dialog.
  - The time follows the clock preference (`TimeInput`).
  - An edit saved in another zone names it: "Tbilisi time (UTC+4), kept as saved". Note, 2026-12-11 (stories build part 2, Z2): the When field's zone picker names the zone, "Tbilisi time (UTC+4)", and the note "kept as saved" went.
  - An "accounted for" day is stored at the transaction's wall time, in its zone (§11). An empty one means none.
- **Place (UX9–10).**
  - On the phone, when no place matched and places are nearby, the Place field opens by itself below Category. It shows "No saved place here · position ±12 m", the nearby chips (name and distance from the circle's edge, "here" for 0 m) and "New place here".
  - "New place here" shows only on a new expense with a fix.
  - The phone's chip reads "Locating…" and "Position not available".
  - The PC with no position shows nothing.
  - A PC income or transfer asks for the position when Place gets the focus.
- **Journey.** The join offer is one line right above Save (UX12), and is never shown on transfers: Join would fill nothing there.
- **Delete and Undo (UX19).**
  - The question replaces the footer, with Keep focused; Escape also keeps the transaction.
  - The toast sits bottom left; on the phone it sits above the bottom navigation, clear of the floating button. It counts the seconds down.
  - From `md` up the toast shows the key. Ctrl/⌘ + Z undoes while it shows, except in a text field or with a dialog open.
  - A failed Undo keeps the toast with "Could not undo. <reason>" and Undo to retry.
- **Keys (UX17, changed by Pavel on 2026-11-02).** Enter confirms the focused field first and saves only when there is nothing to confirm: text typed since the field's last confirmation (an amount, the currency, a date or time, the note) is committed, and an open list picks its highlighted option or shuts; that Enter saves nothing. The next Enter, or one in a field with nothing typed since it got the focus, saves. A parse error stays in its field with its reason; the next Enter is refused like Save. Each field decides from its own state; only the note, which has no commit of its own, is weighed by the dialog (its text against what it held when focused or last confirmed). A search typed in a picker and not picked keeps Enter as well, listing its matches again; a click pick leaves nothing to confirm. After a calendar pick the focus is back in the date on the PC (on the Button on a phone), so the next Enter saves. Ctrl/⌘ + Enter commits everything and saves from any field. The footer reads "Enter confirms, again saves · Esc closes" from `md` up. N on the list opens a new expense, and Add shows the key.
- **The list after a write.**
  - At today's opening position, a write keeps the list there, so a row added for today shows. That position is the list's top, or Today's header right under the pinned area when Future transactions lie above.
  - Anywhere else, the row in view is held.
  - After the dialog's own write, what the filter depends on (search matches, sub-tags) is refreshed in place, never by reopening at today.
- **The auto note (§6.9, Pavel, 2026-11-03).** An edited row whose `description__auto` has something to show shows it as "Auto note", read-only: on the PC right after Note, on the phone after the chips. It looks derived (faint), can be selected and copied, and is never saved back. A string `text` comes first, then each other key as "key: value" (`autoNoteText`, provisional until the import format is decided). A new transaction never shows it.

### Rulings made during the build

Grouped by topic. Each was decided by the build's controller or a rulings agent while Pavel was away, and each can be vetoed.

**No reset Buttons (Pavel, 2026-11-03)**
- Neither a new nor an edited transaction has a reset Button, except "Use the rate" under a typed bank charge: in an edit, closing without saving is the easier way back. Derived values still look derived and name their source, and typing over one makes it typed. The ways back are to erase an amount (a new transaction derives it again), to pick the offered currency (first in its list), or to pick another value; anything else stays as typed.

**Saving and refusing**
- Save is never disabled, not even while saving: a spinner shows, and a second press is ignored.
- A refusal focuses the field and selects its text, so what is typed next replaces it.
- Text that does not parse ("12a", "1,234.50", a bad date or time) refuses Save like a missing value. Its reason ("Not a time: type it as 14:32") shows under the field as soon as the text is committed, before any press of Save. Only the reasons for missing fields wait for the first press.
- Such text outlives its field (final review). The dialog keeps it by input id (`unparsedTexts.ts`), so when a field goes and comes back, it shows the text and its reason again, and Save still refuses it. Two things remount a field: the phone turning across `md` (the layouts swap; the phone opens the chip whose field holds the text, and the account amount comes back as its field, not the dashed Button), and a kind switch that moves the account amount to another account's row. Both commit typed text first. A field gone for good takes its text along: a transfer's currency, a removed split part, Remove on the day it is accounted for.
- Enter in an open picker with nothing highlighted shuts the list and saves nothing; the next Enter saves (Pavel, 2026-11-02, replacing "closes the list and saves"). Save still checks what is missing.
- A browser navigation to another page while something is typed asks "Discard your changes?" first. Discard closes the dialog and stays on Transactions; it does not go on to the refused page. The dialog is modal, so only browser navigation reaches that guard.

**Amounts and currencies**
- Typing the price pins its currency (Pavel, 2026-11-02, replacing pre-flight F3, where the digits moved with a derived currency): the currency it shows becomes typed in the same edit, so another account or Join leaves "123 EUR" as typed and makes the transaction two-currency, the account amount from the rate. A price still empty follows the account or the journey; clearing the price keeps the currency; picking the currency it would follow (first in the list) follows it again.
- No amount has a reset Button but the account amount's "Use the rate" (Pavel, 2026-11-03), shown for a typed 0 too; it keeps its visible label on the phone (UX8).
- Derived split amounts round to the currency's finest decimals (BTC to 8), so a derived BTC part never shows as 0.00 BTC.
- On the phone, the account line drops "· last used" before it truncates the account's name.
- The dashed Button turns red while a refusal points at it.
- Every money field shows a faint format guide from its currency's row (`000.00€`, `$000.00`, `¥000`), completed as digits are typed (`50` → `.00€`), at 40% over the input and `aria-hidden`, and each amount's name says its currency ("Amount in EUR") (Pavel, 2026-11-02).
- A derived amount reads like a placeholder in every amount field (split parts, the PC's second amount, the phone's once opened): the input is empty and the value shows faint in the guide's layer (`1.86€`); the first keystroke replaces it, and text erased to nothing commits as "back to derived" (in an edit nothing derives, so an empty part is 0) (Pavel, 2026-11-02).
- Backspace turns a filled-in amount into text (Pavel, 2026-11-02): over a derived value, Backspace makes its digits the text as the field shows them (no symbol, no grouping; a split part at its currency's decimals), less the last, the caret at the end, so the arrows and a digit correct it; it commits on blur or Enter, typed. Phone keyboards trigger it through `beforeinput` too. Any other key still replaces the derived value; Escape, before the commit, takes the text back (the dialog's Escape waits for it), as erasing it all does. A derived value below zero is left alone.
- The split's parts (Pavel, 2026-11-02): each shows its category's icon, in the phone's icon column under the category's and at the end of the PC's label column; a part amount is as wide as it shows (7 to 11 `ch`, the guide included, scrolling past that), so the name gets the rest; a part amount has no reset, as a stray tap would undo a typed amount: erased, it is derived again (an edit's is 0).
- The price's currency has no reset (Pavel, 2026-11-02): the currency it would follow (the account's, the journey's) comes first in its list, and picking it follows it again; any other code is typed. The field is as wide as a three-letter code and its dropdown. The phone's big amount shrinks its font to fit what it shows, the guide included, down to 1.5rem, past which it scrolls; its row keeps its height. The − or + sign leads the guide on the digits' line, so it is centred on them and shrinks with them.
- Hide amounts does not blur the amount in the phone's dashed Button.

**Split**
- The split is its own state.
  - Untyped, one part saves as a single category.
  - Typed short of the total, one part refuses Save.
  - Removing the last part leaves an empty split that asks for a category.
- In an edit nothing derives.
  - Splitting a saved single-category row keeps its amount typed in part 1.
  - A part added during an edit starts empty, and saves as 0 if left so. 0 is a valid amount, and the empty field shows before Save.
- A kind switch clears "Undo last edit": it is not an amount edit.
- "Undo last edit" shows only with the rates warning. A gap gets its one-tap fixes instead.
- A gap marks the focused part and ties it to the gap line (`aria-describedby`). There is no separate reason under the part.
- A part typed in this opening shows its typed digits. Stored and derived parts show rounded to the currency's decimals, so a stored 33.333334 shows 33.33 until retyped.
- On the PC:
  - Next to two amounts, a part's Remove drops its visible label.
  - A derived part names its source ("what is left") in its title only, on the phone too.
- On the phone, after a one-tap fix removes its own Button, the focus goes to the page, not the changed amount: focusing an input would raise the keyboard uninvited.

**Place**
- The phone's Place field opens by itself below Category, so the amount, account, merchant and category never move under the user.
- "New place here":
  - clears the shown place (its "here" chip picks the matched place again);
  - keeps the merchant the cleared place gave, now as typed;
  - puts the merchant's name into the Place picker, so Enter creates the place. On Save the new place takes the position, the 10 m radius and the merchant (§7).
- The Place picker lists every place on focus only while the position is not locating and no chips show. Beside the chips, typing or its dropdown Button opens the list.
- A place typed by name on an income or transfer also gets the position, as for an ATM place during a withdrawal. The row itself stores no position.
- On the PC with no position, Place stays empty with no message.
- Split parts show a tag's own name, as its picker does, not the end of its merge chain.

**Journey**
- The phone's Journey chip shows on every expense and income, outlined while empty; there is none on transfers.
- There is no join offer on transfers.
- The device marks a journey as offered as soon as the offer shows. Not now remembers the dismissed journey's id for this opening and hides only that one: a journey that gets under way meanwhile (a sync) is offered.
- The Journeys tab keeps the switch reachable with "No journey under way." when no journey is under way. With no journeys at all, the bar does not show.
- The dialog's per-device writes (last-used accounts, journeys offered) go through one queue, so two writes to one key cannot undo each other.

**Pickers**
- Focused with nothing typed, a picker lists its kind's options in tree order, indented, with archived ones left out. (2026-12-13, MTKR-278: the category picker puts the transaction kind's categories first, an expense's non-income ones, an income's income ones: TXN-07.15.)
- Typed text matches names, other names and paths, and the first match is highlighted for Enter.
- A tag created in the dialog shows in the first preset colour until Save.
- Text typed into a one-value picker and not picked is dropped on blur.
- The dropdown Buttons stay clickable but leave the Tab order where the focus already lists the options. The Place picker's (beside its chips) and the currency's stay Tab stops, because their focus lists nothing. Added after the browser check: the Tab stops from the amount to Save went from 21 to 16.

**When**
- Escape in the calendar closes only the calendar.

**Layout**
- On the phone, a derived merchant or category names its source in a faint line under it ("from the place", "Rewe's default"). The PC uses the hover title.
- A derived price currency names its source in its title only, on the phone too (final review): the account it follows is on the line right below, and a source line would cost the till screen (2a) its last spare pixels.
- "+ Merchant" (an income's or transfer's empty Merchant) sits in the Merchant row on the phone, where the field would be, and after Note on the PC, which keeps optional fields at the end of the tab order (final review).
- An empty account line reads "From which account?" or "To which account?".
- The phone's height follows the visual viewport through CSS variables.
- In edit mode the phone's Delete is an icon beside Save.
- The 390 × 520 check applies to 2a, the till case, which fits without scrolling. Other states may scroll their fields, with Save pinned above the pad:
  - both amounts typed;
  - the Place field open at an unknown place;
  - the join offer showing;
  - an edit with two amounts.
- On the PC the fields scroll slightly while the join offer shows.

**The list**
- A drag that selects text inside a row does not open the dialog.
- Add keeps its own slot: icon, label, and the key in a `<kbd>`.
- The list reloads only on the reader's own choices: the filters in the URL and the day. A change in the tags store refreshes it in place, or waits for the next load.

**Process**
- `HomeView.vue` and its spec are out of the routes and the navigation but still in the tree. They are deleted at hand-off, with Pavel's OK.

### Limits found

Not checked, because they need a real phone (Playwright drives desktop Chrome):
- iOS:
  - the dialog following the visual viewport as the keyboard opens and the page scrolls;
  - whether focusing the account amount on the next tick, after a tap on the dashed Button, raises the keyboard;
  - the selection callout when a refused Save selects a field's text;
  - a tap on the dimmed strip while the keyboard animates (it should ask "Discard your changes?").
- Typing into a split part just as it re-derives. Playwright's `fill()` raced it once ("80.0078").
- Keyboard use in Safari and Firefox.

Found in the check, left open:
- At 1280 × 800 the PC form overflows:
  - by 11 px in the till case with a position (the padding under Note; every field shows);
  - by 126 px at an unknown place after a refused Save.
  Save stays pinned in both.
- At 390 × 520:
  - an edit with two amounts scrolls 36 px;
  - the open Place field scrolls 59 px;
  - 2a fits with 14 px to spare (4 px with a derived account amount).
- Enter in the currency field highlights nothing in its list. It commits the typed code, and the next Enter saves. The tag pickers highlight the first match instead. *(Fixed 2026-12-12, MTKR-203: the list highlights its first match, so Enter picks it; TXN-11.11.)*
- The account picker (a PrimeVue Select) picks on Space. Typing "Demo EUR" picks at the space; type the first word or use the arrows. *(Fixed 2026-12-12, MTKR-203: a space during a type-ahead continues it; TXN-11.12.)*
- In an edit, split part digits typed in this opening show rounded to the currency's decimals after the phone turns across `md` (the split's own note of what was typed here goes with the layout); the draft keeps them as typed.
