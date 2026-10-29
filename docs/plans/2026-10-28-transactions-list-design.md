# Transactions List: Design

**Status:** Decided 2026-10-28 in a question-and-answer session with Pavel, who then handed over the build (review on the branch). Built 2026-10-28, see §14 "As built". His answers are stated plainly; the calls marked *(my call)* — including those settled after a builder review — are open to veto.
**Builds on:** [exchange-rates decisions](2026-10-25-exchange-rates-decisions.md) (which rate converts a transaction; display fallback §7), [category-vs-tag decisions](2026-10-26-category-vs-tag-decisions.md) (§2.3 typed and derived values, §2.4 category parts), [tags page design](2026-10-27-tags-page-design.md) (chips, link dropdowns, per-device row settings), the CLAUDE.md UI rules, the Hide amounts setting (`MoneyText`).

---

## 1. Intent

The app can store transactions (`TransactionsRepository`, `transactionRules.ts`) but cannot show them. This is the first slice of the transactions UI: a read-only list. The add/edit form is the next design.

**What the list is for, in order:**
1. Mostly: checking recent entries, newest first — "did I record that".
2. Rarely, but it matters: going line by line against a bank statement.
3. Every couple of months: finding one particular transaction.
4. At a glance: how much was spent and earned on a day.

Reviewing a period (where the money went this month, this trip) belongs to reports, not here.

**Success:** on a phone or a PC, the list answers "what happened today and lately, from which account, in which currencies, and what did it really cost" without opening anything; with one account selected, it can be matched against that bank's statement row by row.

**Non-goals:** the add/edit form, editing or deleting from the list, selecting rows, reports and period totals, import, "show its transactions" links from the Tags and Accounts pages (the URL filters make them possible later), who entered a row.

**Anti-goals:** amounts that change after the fact (a saved transaction's amounts are final; only the ≈ conversions follow better rates); a list that opens somewhere other than today; a phone layout that is a squashed PC table.

---

## 2. The page

- **Route and nav** *(my call)*: `/transactions`, nav item "Transactions" (`pi pi-list`), first in the nav (the page used most). Home stays a placeholder.
- **Read-only**: rows are not clickable in this slice and do not look clickable (CLAUDE.md UI rules). The form slice adds Add and tap-to-edit.
- **Filter bar**: a search box, always visible, and a Filter button with the number of active filters ("Filter •2"). The Filter button opens a panel with account, tag and date (§7). Active filters show as removable chips under the bar ("Kaspi KZT ×", "Georgia 2026 ×"). Same pattern on PC *(my call)*.
- **Row density**, a per-device layout setting like the Tags page's slim/detailed rows *(my call: key `layout.transactionRows`, values `full` (default) and `compact`)*: a selector beside the filter bar. Never switches by itself.
- **Layout**: the same rows on the phone and the PC; on a PC they sit in a centred column like the Accounts page, with more room for text and the balance.
- **Empty states** *(my call)*: no transactions at all ("No transactions yet"; in a dev build, a pointer to the demo data button, §9); nothing matches the filters ("Nothing matches", with a "Clear filters" Button).
- **Errors** loading show as a Message, like the Accounts page.

---

## 3. Days and order

- **Which day**: a transaction sits under its date override when it has one, else under the date it happened, both as the local calendar date at the place (what the receipt says). Rent paid on 28 Oct with an override of 1 Nov sits under 1 Nov.
- **Order**: newest day first; within a day, newest first by the moment (ties by id). The day comes first in the sort key, not the moment *(my call, from the review)*: with transactions in several time zones, ordering by the moment alone could put a Berlin 23:00 on the 26th above a Tbilisi 01:00 on the 27th (which is earlier as a moment) and break the day groups. So the order is (local date at the place, or the override's, desc; moment desc; id desc), with a matching index.
- **With one account selected** (statement matching), date overrides are ignored: rows sit under the date they happened and follow the `transaction_at` order, so the order and the running balance match the bank's statement. Rent paid 28 Oct with an override of 1 Nov sits under 28 Oct there.
- **Override marker**: a row shown on another day than its date override says is marked before its description with a small calendar icon and the date it counts for: "📅 accounted for 1 Nov · rent" (Pavel; not "booked", which a bank uses for its own posting date and would confuse statement matching). The mirror case *(my call)*: in the normal list, a row that sits under its override shows the day it happened instead: "📅 paid 28 Oct · rent". The marker is fainter text, a derived value; hover or focus says "Date override: accounted for 1 Nov, paid on 28 Oct". In compact mode it starts the line's text.
- **Opening position**: the list opens at today. Days after today (future dates or overrides) are above it and are reached by scrolling up; the page must not open at the top and scroll down to today, and must not animate there.
- **Not yet happened**: a transaction whose real moment (`transaction_at`) is after now is drawn at 85% opacity. One that has happened but is counted later (an override into the future) is drawn at full opacity.
- **Endless scroll**: older days load as the user scrolls down. Jump to a date (§7) scrolls the list to that day.

---

## 4. A row, full mode (default)

```
[icon] Rewe Mitte                 −₸12,500     ₾65.00
14:30  weekly shop · Kaspi KZT    ≈ €23.40    ≈ €23.10
       Groceries +2 · #home
```

- **Icon** (left): the merchant's badge (its effective look, `IconBadge`); without a merchant, the location's; without either, the largest category part's *(fallback order: my call)*. A transfer shows ⇄.
- **Time** under the icon, full mode only: the time of day at the place (`transaction_at_local`), in the device's time format. When the place's zone differs from the device's, hover or focus names the zone *(my call)*.
- **Line 1**: the merchant's name; else the location's; when both are set, "Merchant · Location" *(my call)*. A transfer: "Revolut EUR → Cash EUR". With none of these, the description moves up to line 1, else the category.
- **Line 2**: the description and the account, separated by " · ". `description__auto` (a JSON object an importer will fill; its format is not decided) is neither shown nor searched in this slice *(my call, from the review)*. The account is left out when the list shows only that account. A transfer names both accounts on line 1, so line 2 has only the description.
- **Line 3**: the categories as chips (a split: the largest part's category plus "+2" for the others — *largest by the account-side amount, my call*), the journey, then the plain tags, as tag chips like the Accounts page's (icon in colour, a nested one by its path).
- **Amounts** (right), Pavel's rule:
  - Top line, large: the amount from the account, then the amount paid (in the purchase currency) when the two currencies differ. One number when they are the same.
  - Under each, smaller: ≈ the base currency, unless that amount is already in the base currency. Comparing the two ≈ shows what the exchange cost.
  - Examples (base EUR): a KZT account paying GEL shows `−₸12,500  ₾65.00` over `≈ €23.40  ≈ €23.10`; a EUR account paying GEL shows `−€23.40  ₾65.00` over `≈ €23.10` under the GEL amount only; a KZT account paying KZT shows `−₸12,500` over `≈ €23.40`.
  - An income: the amount into the account first (`+`), then what the payer sent if in another currency.
  - A transfer: the amount out of the first account, then the amount into the second when the currencies differ, each with its ≈ base.
- **Kinds**: an expense is `−` in normal text; an income `+` in green; a transfer ⇄ in grey, without a sign. With one account selected, a transfer is seen from that account *(my call)*: its side first, `−` when money leaves it, `+` when it arrives (still grey), since that is what moves the balance. Hide amounts blurs the numbers but keeps the colours.
- **Running balance**: see §6.

## 5. A row, compact mode

One line per transaction, no time, no icon *(my call)*:

```
Mon, 26 Oct
 weekly shop · Groceries        −€23.70   €1,180.80
 milk for Ann                    −€2.10   €1,204.50
 Bonanza · Café                  −€4.50   €1,206.60
```

- **Text**, Pavel's "neighbour rule": a transaction with a description shows the description; its categories and tags follow (" · Groceries #home") unless the row directly above has the same categories and tags, in which case the description stands alone. A transaction without a description shows merchant · category · tags. The rule looks only at the row above within the same day *(my call)*: a day header breaks the run, so a row never depends on another day.
- **Amount**: only the amount from the account *(my call: the paid amount and the ≈ base stay in full mode)*.
- **Balance**: after the amount, whenever one account is shown (§6).

## 6. Running balance

- Shown only when the list is filtered to one account: across accounts it would mix currencies.
- The balance of that account after the transaction, in the account's currency, in the order the transactions happened (§3: overrides are ignored while one account is selected).
- PC: always, as its own right-hand column. Phone: in compact mode always; in full mode only where the screen is wide enough to fit it beside the amounts, otherwise left out (compact mode is the way to see it on a narrow phone).
- It must agree with the account's balance on the Accounts page for the newest row.
- It is always the account's real balance, whatever other filters are on *(my call, from the review)*: with Kaspi and Groceries selected, each shown row carries Kaspi's balance after it, so the balance jumps over the hidden rows, exactly as the bank's statement would. It is computed over all of the account's live transactions and filtered afterwards; it moves by the account's whole side of each transaction, never by a category part.

---

## 7. Filters

All kept in the URL query *(my call)*, so a reload keeps them and the Tags and Accounts pages can link here later: `account`, `tag`, `date`, `q`.

- **Account**: one account or all. Archived accounts are offered too, after the active ones and marked "(archived)" *(my call: their history still matters)*. Selecting one turns on the running balance and hides the account on line 2.
- **Any tag**: one tag of any kind, sub-tags included (a parent category matches its sub-categories' parts; a journey matches its sub-journeys). The picker groups tags by kind and labels them by path; archived tags are offered, marked *(my call)*.
- **Jump to a date**: a date picker; the list starts at that day (or, when it has none, the nearest earlier day with transactions, my call), with a "Back to today" Button while a date is set.
- **Text search**: case-insensitive, over the description and the names and other names of the transaction's merchant, location, journey, categories and plain tags (the same name matching as the Tags page filter). A tag's name finds only transactions that carry that tag itself, not its sub-tags (the tag filter is for subtrees); deleted tags' names find nothing (a merged tag's names live on the tag it went into) *(my calls)*.
- **Day headers follow the filters**; the running balance does not (§6). A header adds up what the filters select *(my call, from the review)*:
  - account, search, merchant, location, journey or plain tag: the whole transactions shown;
  - a category: only the matching category parts (the category with its sub-categories), so "Clothing" shows what was spent on clothing each day. A split Amazon order (Clothing €60 + Office €80 = €140) counts €60 in the header while its row still shows the whole −€140 (§4: the amounts are what moved). On such a row, line 3 leads with the matching category and its part, "Clothing €60 +1", so the difference is visible.

---

## 8. Day header and conversions

- **Header**: the day ("Mon, 26 Oct"; with the year when not the current one), then what was spent and what was earned that day, in the base currency: `−€41.20 · +€2,000.00`. The earned part only when there was income. Transfers between own accounts count as neither.
- **Which rate**: each transaction converts at the applied rate of the date it happened — not its date override, not today (exchange-rates decisions). A side already in the base currency is exact and needs no rate.
- **Missing rates**: while a date has no applied rate for a pair, use the newest earlier one, for display only (the same fallback as the Accounts page; never stored). For days the list shows, rates are fetched in the background (`RateService.ensure` for that date and the pairs on it) and the ≈ amounts fill in as they arrive; offline, only what is stored. Scrolling far back downloads one dated file per provider per day once; if that proves heavy, the planned backfill from the rates repo's year files is the remedy (TASKS, Exchange rates).
- **Bounds**: when some amounts of a day cannot be converted at all, the header shows the bound and names the currencies, like the Accounts page totals ("≥ €41.20", "no AED → EUR rate").
- **Look**: every ≈ amount is a derived value: fainter text, hover or focus names its source ("at the ECB rate of 26 Oct", or "at the rate of 24 Oct" for a fallback) *(my call)*.
- **Hide amounts**: every amount on the page — rows, ≈ lines, balances, day headers — goes through `MoneyText`.

---

## 9. Demo data (dev builds only)

There is no add form yet, so Settings gets an "Add demo transactions" Button that exists only in dev builds (`import.meta.env.DEV`; the generator is a dynamic import so production bundles do not carry it).

- About 300 transactions over the last three months, through the repositories (so rules apply and balances are recalculated), using the live accounts and tags that exist.
- Whatever kinds are missing are created first, recognisably named ("Demo …"): accounts in EUR, KZT and GEL (one cash), categories with sub-categories, a few merchants, locations linked to them, a journey, plain tags.
- The mix must exercise this design: expenses, incomes, transfers (same and different currencies), foreign-currency purchases (two and three currencies in a row), splits, descriptions and none, runs of the same category (the neighbour rule), a date override into next month, a transaction that has not happened yet, different time zones.
- Pressing it twice adds another batch; it never deletes. Demo rows sync like any others: do not press it on a device that syncs with real data.

---

## 10. Data and state *(my call, details left to the builder)*

- Transactions are too many to cache whole (TASKS, Pinia stores): the page loads pages of rows through a repository query that takes the filters and a keyset cursor on the `effective` order, newest first, and returns rows with their running balance when one account is selected.
- Accounts, tags and images come from their stores, as on the other pages.
- The list reloads when it is shown again (after a sync elsewhere, or demo data); live updates while it is open are not needed in this slice.

## 11. Accessibility *(my call)*

Each day is a section with its date as a heading; rows are list items; amounts read with their sign and currency; a row's ≈ amounts and balance have accessible names ("≈ €23.10 at the 26 Oct rate", "balance €1,180.80"). Filter chips are Buttons ("Remove filter Kaspi KZT"). The density selector and the Filter panel follow the Tags page's patterns.

## 12. Testing

- Unit: day grouping and order (overrides, zones, future rows), the amount layout per case (§4 examples), the neighbour rule, the running balance against `recalculateBalances`, the rate choice and fallback, each filter (sub-tags, search over other names), the demo generator's mix.
- Component: the row in both modes, day headers with bounds, Hide amounts.
- Browser, with demo data: phone and PC widths, opening at today with future rows above, endless scroll, one-account balance in both modes, offline conversions.

## 13. Left to the builder

Page sizes and how far ahead to load; whether to virtualise long lists (target: three years of a household's transactions scroll smoothly on a mid-range phone); the width at which the phone's full mode fits the balance; component boundaries; the exact query shapes.

## 14. As built (2026-10-28)

Built per the [plan](2026-10-28-transactions-list-plan.md) on branch `transactions-list`, then checked in the browser with demo data at 390 × 844 and 1280 × 800, light and dark. Differences from the design, and the calls made on the way:

- **Only the content scrolls** (Pavel, during the build): the app shell is exactly the screen's height (`h-dvh`) and the layout's `<main>` is the page's scroller, on every page, so the navigation never scrolls away. The Transactions toolbar (search, Filter, density, chips) and the Tags page's tabs and filter row are pinned; the Accounts header still scrolls. `<main>` takes the focus when the app opens and on each new page, so Page Down and Space scroll the content. (The list was first built on a scrolling document; this replaced it.)
- **Opening position**: every new list opens like the page — on the first render and after each reload for the search, the account, the tag or a new start day (a jump, Back to today): today's header right under the pinned toolbar, at once, or the top of the page when no days lie above (a jump has none). Loading older days and rates filling in never move it, and the scroll never moves the focus (the search box keeps it while typing). While the Filter panel is open the list holds still — no opening scroll, no scroll anchoring when the row of chips appears — as PrimeVue closes the panel on any scroll of the page; picks keep it open, and the list opens once it closes. The focus then stays with the Filter button (Escape, which also closes the panel from a field in it) or wherever the closing click put it, never on `<body>`: when a new list too short for the old offset still scrolls and closes the panel, the Filter button takes the focus. Task 9 had first kept the offset on filter reloads, so as not to scroll the then unpinned filter bar away; with the toolbar pinned that only hid the newest matches above the view (searching "CAFÉ" from the opening position showed the fourth match first), and the controller reversed it after the browser check.
- **Pages**: 50 rows, each page read on to the end of its last day, so a day header always adds up the whole day. No virtualisation; 300 rows scroll smoothly on a PC, a mid-range phone is not measured yet.
- **Rates for later days**: a row dated after today converts at today's rates, and no applied rate is resolved for a day after today — applied rates sync, and a future one would be a guess carried to the other device.
- **≈ titles** say "at the rate of 26 Oct" (and "newest before …" for a fallback) without the provider: providers have no display names yet.
- **Day header**: the sign goes before the prefix ("−≈ €23.40", "−≥ €41.20"): the bound is on what was spent. Spent shows only on days with expenses (no "−€0.00"); a day of transfers only has no totals. Each row counts by a side already in the base currency when it has one (exact), else its account side converted. A day whose only amounts cannot be converted shows them in their own currency with the missing rate named, never a bare ≈.
- **Hide amounts** keeps the − and + signs (the colour shows the kind anyway); showing one amount of a row shows all of its amounts.
- **Balance column**: from `sm` (640 px) up in full mode, always in compact mode; at least 7 rem wide, wider for a longer balance.
- **Stale filters in the URL**: a merged tag becomes the tag it went into; a deleted or unknown tag or account is dropped from the URL, so no chip claims a filter that does nothing.
- **Tags page**: the tabs and filter row are pinned together, so the Journeys "Current journey" bar sits below them; the Locations map is `calc(100dvh - 20rem)` high (480 px instead of 560 at 800 px).
- **Demo data** also has a "Demo Transfers" category for its transfers, and at least four same-day runs of rows with the same category and tags that differ only by description (the compact neighbour rule), with contrast rows.

Fixed after the browser check:

- After a change of the search, the account or the tag the list kept its scroll offset, hiding newer matches above the view: it now opens again after every reload (see Opening position).
- A jump to a date made from further down the list kept the old scroll offset, so the day jumped to sat above the view. Opening without days above now scrolls to the top.
- Removing a filter chip, Back to today and Clear filters took the focus away with the button: keyboard scrolling stopped and Tab started over at the navigation. `<main>` takes the focus instead (`focusScrollerOf`).
- Shift+Tab left focused rows under a pinned header. A pinned header (`data-pinned`, `usePinnedHeader`) puts its height in `<main>`'s `--pinned-height`, which `main.css` gives everything below the header as its scroll margin. Not `<main>`'s scroll padding: that also counts the header's own controls as covered, so focusing the search box scrolled the list and closed the Filter panel.
- An eight-digit balance (−₸12,602,426.60) spilled out of its fixed-width column.

Fixed after the final review:

- The running balance followed the moment alone, while the one-account list sorts by the day first: where a later moment sits on an earlier day (Berlin 23:00 on the 26th, below Tbilisi 01:00 on the 27th) the top row's balance left out the row below it and disagreed with the Accounts page. `accountLegs` now sorts by (day, moment, id), the list's order turned round.
- Rates filling in redrew every row and day header: one counter stood for every day's table. `useDayRates` keeps the tables in a `shallowReactive` map, which Vue tracks per day, so only that day's rows and header redraw. It stops with the page: the waiting days are dropped and late results ignored, so a deep scroll no longer keeps downloading and writing rates, holding the database lock, after leaving.
- The rows share one account map (`useAccountsStore().byId`), the list reads the device's zone once, and each date and time formatter is built once per locale.
- After Clear filters, or removing the last chip or the search text, "No transactions yet" flashed until the new list arrived. The loading line stays instead (a `role="status"` line, like the paging one), and a load error is not followed by an empty state.
- Each page after the first seeks to the cursor in the list index (a day bound beside the keyset's row value) instead of scanning from the newest row.

Limits found, left open:

- A split with two parts in the filtered category: the chip shows the first part's amount (€12.00), while the day header adds both (€20.00).
- Compact rows ignore the filtered category ("Mixed basket · Demo Utilities +2" under a Food filter).
- At phone width a chip's "+2" or part amount can wrap onto a line of its own.
- In 12-hour locales the time under the badge takes two lines ("03:04 / PM").
- With chips on a phone the pinned toolbar takes about a quarter of the screen.
- Search folds case, not accents: "cafe" does not find "Café".
- A negative balance prints a hyphen ("-₸1,260,242.66", from `formatMoney`), the row amounts a minus sign.
- The demo data leaves the KZT, GEL and cash accounts far below zero.
- Keyboard focus and scrolling were checked in Chromium only.
