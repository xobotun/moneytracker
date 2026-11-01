# Transaction dialog: design

**Status:** Agreed with Pavel, 2026-11-01, after a builder check. Points marked *(my call)* were decided by Claude while writing this and can be vetoed.
**UX round 1 (2026-11-01):** [the UX changes](2026-11-01-transaction-dialog-ux-changes.md) and [the mockup](2026-11-01-transaction-dialog-mockup.dc.html) (frames 2a–2e) change the layout, the keys and some wording. Layout, wording and keys follow them; where one differs significantly from this doc's behaviour, neither wins by default: it is thought through and the call recorded (Pavel): see [Rulings on UX round 1](#rulings-on-ux-round-1). Use the app's theme and icons, not the mockup's.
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
- A sync that changes the transaction while its dialog is open (TASKS.md, "Later").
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
| Salary; the opening balance of a new account | An income (REQUIREMENTS: an account starts at zero; money already on it is an income). |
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
- **Closing with changes** (✕, Escape, the phone's Back, a click outside on the PC) asks "Discard changes?" first. In a new transaction, only what the user typed counts as a change; pre-filled values do not *(my call)*.
- **After Save** the dialog closes and the list shows the row without moving the reader's place (the list's "keep the day on screen" rule). The account's balance cache is rebuilt in the same database write, as `TransactionsRepository` already does.

## 5. New and edit mode

This is the central rule (Pavel): **only a new transaction fills anything in by itself.** A saved transaction opens exactly as it was saved, whether a second or a year later, and nothing in it changes unless the user changes that field:
- every value shows as typed (normal text); there are no reset buttons;
- no position is asked for, no rate fills in, no journey or default category is applied;
- changing one field never changes another: changing an amount leaves the other side and the split parts as they are (a split then shows the difference until the parts are fixed; §6.5). One exception: a transaction with a single category has no parts to keep, so that category always holds the whole amount (decisions doc §2.2).

In a new transaction, the derived-values rule applies (CLAUDE.md UI rules, decisions doc §2.3): pre-filled values are fainter, hover or focus names the source, typing over one makes it typed, a reset button brings it back, and a pre-filled value follows its source until it is typed.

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
- Description: optional free text, one line; empty is stored as NULL. `description__auto` is not shown or touched.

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
