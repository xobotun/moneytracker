# Transactions List: Design

**Status:** Decided 2026-10-28 in a question-and-answer session with Pavel, who then handed over the build (review on the branch). Built 2026-10-28, see §14 "As built"; refreshed 2026-10-30 after Pavel's second round, see §14 "Refresh (round 2)". His answers are stated plainly; the calls marked *(my call)* — including those settled after a builder review — are open to veto.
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
- **Filter bar**: a search box, always visible, and a Filter button with the number of active filters ("Filter •2"). The Filter button opens a panel with the accounts, one picker per tag kind, and Jump to a date, which moves the list and is no filter (§7). Every account and tag picked shows as a removable chip under the bar, named by its kind from `md` up ("Account: Kaspi KZT ×", "Journey: Georgia 2026 ×"; 7K), by its own name alone on a phone ("Kaspi KZT ×"). Same pattern on PC *(my call)*.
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
- **Endless scroll**: older days load as the user scrolls down. Jump to a date (§7) moves the list to that day; from there the newer days load as the user scrolls up.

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
- **Kinds**: an expense is `−` in normal text; an income `+` in green; a transfer in normal text too, marked by its ⇄ icon and without a sign (grey and faded text is kept for what is not yet committed or only approximate: rows still to come, ≈ conversions; Pavel, 2026-10-30). With one account selected, a transfer is seen from that account *(my call)*: its side first, `−` when money leaves it, `+` when it arrives (still in normal text), since that is what moves the balance. Hide amounts blurs the numbers but keeps the colours.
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

All kept in the URL query *(my call)*, so a reload keeps them and the Tags and Accounts pages can link here later: `account`, one parameter per tag kind (`category`, `merchant`, `location`, `journey`, `tag` for the plain tags), each a comma-separated list of ids (`?category=a1,b2&journey=c3`), and `q`. The day jumped to rides along as `at`, but it is no filter (below). Picked values combine as (category A or B) and (journey J) and …: any of them within the accounts or one kind, every kind with a pick, the accounts and the search at once (7K, see §14).

- **Account**: any number of accounts, or all (7K). The picker lists them in their groups, as the Accounts page orders them; archived accounts are offered too, last and marked "(archived)" *(my call: their history still matters)*. A row matches when either of its legs is on a picked account (a transfer between two of them shows once). **Exactly one** picked turns on the statement mode (§3, §6: the order it happened in, the running balance, the day's flow and `end`, the statement header) and hides the account on line 2; two or more show the usual all-accounts list.
- **Category, Merchant, Location, Journey, Tag**: one multi-select per kind (7K), listing only that kind's tags in their tree, indented by level, named by path for screen readers, with type-to-search (a search shows each found tag's whole path) and archived tags offered in place, marked *(my call)*. Each picked tag includes its sub-tags (a parent category matches its sub-categories' parts; a journey matches its sub-journeys); a transaction "has" a category when any of its parts is that category or below it.
- **Jump to a date** (not a filter, see §14 "Jump to a date is a move"): a date picker that moves the same list to that day (or, when it has none, the nearest earlier day with transactions, my call), with a "Back to today" Button while the list is moved.
- **Text search**: case-insensitive, over the description and the names and other names of the transaction's merchant, location, journey, categories and plain tags (the same name matching as the Tags page filter). A tag's name finds only transactions that carry that tag itself, not its sub-tags (the tag filters are for subtrees); deleted tags' names find nothing (a merged tag's names live on the tag it went into) *(my calls)*.
- **Day headers follow the filters**; the running balance does not (§6). A header adds up what the filters select *(my call, from the review)*:
  - accounts, search, merchants, locations, journeys or plain tags: the whole transactions shown;
  - categories: only the matching category parts (every category picked, with its sub-categories: 7K), so "Clothing" shows what was spent on clothing each day. A split Amazon order (Clothing €60 + Office €80 = €140) counts €60 in the header while its row still shows the whole −€140 (§4: the amounts are what moved). On such a row, line 3 leads with the matching category and its part, "Clothing €60 +1", so the difference is visible.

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
- **Opening position**: every new list opens like the page — on the first render and after each reload for the search, an account or tag picked or removed, or a new start day (a jump, Back to today): today's header right under the pinned toolbar, at once, or the top of the page when no days lie above; after a jump, the header of the day it lands on, with the newer days above it, or the top of the page when nothing lies above that day (7J). Loading older days and rates filling in never move it, and newer days loaded above a jump keep the row in view where it is; the scroll never moves the focus (the search box keeps it while typing). While the Filter panel is open the list holds still — no opening scroll, no scroll anchoring when the row of chips appears — as PrimeVue closes the panel on any scroll of the page; filter picks (accounts, tags) keep it open, and the list opens once it closes. A day picked in Jump to a date closes the panel instead and moves the list at once (7L). The focus then stays with the Filter button (Escape, which also closes the panel from a field in it) or wherever the closing click put it, never on `<body>`: when a new list too short for the old offset still scrolls and closes the panel, the Filter button takes the focus. Task 9 had first kept the offset on filter reloads, so as not to scroll the then unpinned filter bar away; with the toolbar pinned that only hid the newest matches above the view (searching "CAFÉ" from the opening position showed the fourth match first), and the controller reversed it after the browser check.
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

### Refresh (round 2), 2026-10-30

Pavel's second feedback round: a change plan in seven groups (CP 1–7) that combines three mockup directions (1a Ledger, 1b Statement desk, 1c Glance, each on a phone and a PC) into one list, keeping the app's PrimeVue Aura theme, light and dark mode, PrimeIcons and colour meanings. During the run he added three things: time and date formats (7B), where the comparison sign of a partly-known total goes (7C), and money written from a synced table of currency formats (7D–7F). Built on branch `transactions-list` (`3df2a8c`…), one commit per group, then checked in Chrome with the demo data at 390 × 844 and 1280 × 800, light and dark, en-US, en-GB and de-DE, with the nav at the top and at the bottom, and offline.

**What changed, per change-plan group**

- **CP 1, page header and toolbar.** The title "Transactions" sits at the left of the pinned toolbar row on the PC. On a phone with the nav at the top, the app's top bar shows ☰ · the page's title (every page, from the route; the page keeps its own heading for screen readers only) · the page's actions · ⚙; Transactions puts search, Filter and Hide amounts there. On the phone search is an icon button whatever the nav position: the field replaces the title while open, stays open while a search is active, and Close clears it and gives the focus back to the search button. The density switch moves into the Filter panel ("Rows") on the phone. Active filters are one chip row that scrolls sideways on the phone; with exactly one account selected its balance ("balance now") sits beside its chip, outside the chip's button. Back to today is the first item of that pinned row. Everything that stays at the top lives in one pinned area (`div[data-pinned]`). CP 1.5 (a bottom search bar) is not built.
- **CP 2, day header.** "Today" and "Yesterday" before the date; the header is sticky under the pinned area while its rows scroll; the totals are labelled "spent" and "earned" (labels from `md` up; on the phone sign and colour carry them). With one account selected the header shows that account's flow in its own currency, "out" and "in", transfers included, and "end": the account's true end-of-day balance.
- **CP 3, the Later bar.** Days after today fold into one "Future transactions · 3" bar (first built as "Later · 3 entries"; renamed in 7I) above Today with their date range, closed by default and remembered per device (`layout.transactionsLaterOpen`, a visual preference: optimistic save). Unfolding shows those days as before (not-yet-happened rows faded) with "Fold" on the bar; folding or unfolding keeps the bar where it is. While the bar is closed the list opens at its top (the bar, then Today); while it is open it opens at Today with the later days above.
- **CP 4, full row.** The time leaves the icon: on the phone it starts line 2 ("17:10 · flat white · Kaspi KZT"), on the PC it has its own column left of the icon, sized by the clock (4.5rem for 12-hour, 3.25rem for 24-hour), on one line. Phone amounts stack in one right-hand column: the account amount, its ≈, the paid amount with a small "paid", its ≈, and in one-account mode "= balance". PC amounts sit in labelled columns, "From account", "Paid" and in one-account mode "Balance", with the labels in the pinned area; the PC grid comes from `columns.ts` only (literal class constants plus inline `grid-column`; every amount track is `minmax(min, max-content)`). The list widens from `max-w-3xl` to `max-w-5xl`. Category chips lead with the leaf: the parent path lighter on the PC, the leaf alone on the phone, the full path for screen readers and on hover. The override marker keeps its place on line 2.
- **CP 5, statement mode.** The running balance shows in both densities on every device (the phone's last amount line, after a light "= "). The PC gets a pinned statement header: the account's name, "Statement · rows on the day they happened · balance after each row", and "balance now". Negative amounts print a real minus sign (U+2212) everywhere, balances and the Accounts page included, from `formatMoney`/`formatApprox` themselves. CP 5.3 (a PC filter panel always open) is not built.
- **CP 6, compact row.** A row that shows its description alone (the neighbour rule) is indented under a thin line joining it to the row above; on the PC its repeated category is dimmed. Compact rows get a fixed time column, are at least 44 px tall on the phone, and on the PC use the width for columns: text, category and tags, account, amount, ≈ base (and balance with one account). Switching density keeps the same transaction at the same place: the row held is the first whose top is at or below the bottom of the pinned area and of any stuck day header; with the Filter panel open the list holds still and the switch is applied when the panel closes, unless a filter picked meanwhile reopened the list.
- **CP 7, Hide amounts.** A toggle in the page header (an icon button in the phone's top bar, a labelled button on the PC), filled while on, `aria-pressed`; it flips the same per-device setting as Settings. The rules are unchanged; the new amounts (the chip's balance, the statement header, the flow and `end`) go through `MoneyText` like the rest, never inside another button.
- **Demo data** gained fixed showcase rows on recent days in every batch of 60 or more (`showcaseRows`, counted in the batch): a ₸15,000,000.00 income so the KZT card's balance has eight digits, then the card paying in GEL; the EUR card paying in GEL; a row paid three days ago and accounted for yesterday; a row later today; a "Demo token wallet" in the custom currency `DEMO` (no provider rate, the `'*'` format: "DEMO 12.00") with an expense beside a EUR one and another alone on its day (the mix and the runs keep off that day); a "Demo BTC wallet" with 1.25 BTC, 0.0042 BTC and 0.00005 BTC.

**Calls made by this round** (open to veto)

| Call | Cost if wrong |
|---|---|
| One wide breakpoint `md` (768 px) for every phone/PC switch; at 768–900 px in one-account full mode the title column is about 120 px | A narrow tablet window gets a cramped PC row; moving to `lg` is a find-and-replace in the new classes |
| The PC grid is literal class constants per layout plus inline `grid-column`, not CSS subgrid; amount tracks are `minmax(min, max-content)` | A very large amount widens its own row's column and misaligns only that row |
| The list column widens from `max-w-3xl` to `max-w-5xl` | One class |
| Title and actions go in the top bar only below `md`; a PC with the nav set to Top keeps them in the page | One condition in `pageInBar` |
| In bar mode the menu button comes first (☰ · title · actions · ⚙), via `pt` | One `pt` class |
| Phone search sits behind an icon button whatever the nav position (also with the nav at the bottom, where call 2 says "as on the PC") | The bottom-nav phone row would show a full search field instead; CSS only |
| The phone search stays open while a search is active; Close clears it; focus returns to the search button | Small; one rule in the bar |
| Hide amounts toggle: filled when on, outlined when off (the Filter button's idiom), `aria-pressed` | Styling only |
| `today` / `now` are re-read at local midnight and on `visibilitychange`; a new date reloads the list and reopens it at today | A reader at midnight sees the list jump once; dropping the timer leaves a stale "Today" on an always-visible PC tab |
| One-account header labels "out" / "in" (mockup 1b has none; "spent"/"earned" would be wrong for transfers) | Two strings |
| `end` is the account's true end-of-day balance, after the day's last leg among all its live legs, whatever other filters hide (decisions.md call 10, see the Ruling below; decision 4's "last row" read as last in time) | None for statement matching; under a tag or search filter `end` can differ from the balance of the newest row shown, by design |
| Unfolding or folding the Later bar keeps the bar where it is (rows appear under it); it does not jump to today | One call to `openAtToday` instead of the restore |
| Future rows under the open Later bar keep their day headers ("as now"); mockup 1a PC's date-in-the-time-column is not taken | A different row variant for future rows |
| PC compact text = the full row's title + description; continuation rows the description alone | One function |
| The statement header (PC) is pinned | About 56 px of PC height |
| Rows' scroll margin allows a fixed 3.5rem for the sticky day header (not measured) | A focused `•••` on a day whose header wraps to three lines can sit partly under it |
| 7B: the date and time preferences live in `date.ts` as a reactive module value that the layout store sets, so every caller follows without passing anything | `date.ts` depends on Vue's reactivity; passing the preference from each caller instead touches about ten call sites |
| 7B: month and weekday names stay the browser locale's under every date option; only order and shape change | A German browser with "Month first" reads "Okt. 30, 2026" |
| 7B: DatePickers: 'system' keeps today's `yy-mm-dd`; ISO `yy-mm-dd`; Day first `dd M yy`; Month first `M dd, yy` (typed input then uses month names) | Typing a date in those two orders needs the month's short name; numeric `dd/mm/yy` would be one string each |
| 7B: Settings sync times use `formatMoment`, keeping seconds; system/system is exactly today's `toLocaleString()` | Seconds may be noise; one option |
| 7B: the time examples in Settings use a fixed 17:45 (the date examples use today) | Cosmetic |
| 7C: the bound style is applied in `MoneyText`, so it changes the Accounts page's partly-known totals and its ≈ under negative balances too (default: "≤ −€500.00" there becomes "≥ −€500.00") | The Accounts page reads differently from today under the default |
| 7C: under Hide amounts the day header keeps its sign (`keepSign`, as now); the Accounts page still hides the minus with the value (as now) | One prop per caller |
| 7C: an amount with a prefix, `plus` or `keepSign` prints its sign as "−"/"+" before the digits in every locale (MoneyText formats the magnitude); others render exactly as before | A locale that puts the minus after the currency symbol shows it first for those amounts (7E then puts the minus first for every amount anyway) |
| 7D–7F split into three tasks (the coordinator suggested two): 7D the table, sync, repository, store and cache, with nothing visible; 7E the formatter switch and the spec ripple; 7F units | 7D's commit is useful as the override API alone; merging 7D and 7E makes one very large task |
| 7D: the seed is frozen literal rows inside migration 005 (every ISO code `Intl.supportedValuesOf('currency')` listed on 2026-10-30, BTC, `'*'`), generated once by a throwaway spec; the cache's initial content imports it from 005, so tests and anything formatted before the store loads need no Pinia; the store replaces it on load, on each write and after a sync | 164 seed rows (162 ISO codes on ICU 78.3, BTC and `'*'`; one CSV file); a code added to ICU later falls to `'*'` until a new migration seeds it; a user's edits show only once the store has loaded (before mount at startup) |
| 7D: `space` is stored per row; the seed sets it by "a symbol containing a letter gets a space", checked by a test of the data only (BRL `R$` thus gets a space it lacks today) | A different seed value per currency is a one-row change |
| 7D: CHF is seeded before the number (`CHF 10.50`, today's); the earlier brief's "10.50 CHF" is read as an example of the spacing | One seed row |
| 7D: the default row `'*'` stores `'*'` as its symbol, standing for the currency's code; `formatFromDefault` writes that substitution once, used by `currencyFormatOf` and by the repository's new-row path | With every ISO code seeded, only custom tags reach it: USDT reads `USDT 0.50` (before, space) where today it reads `0.50 USDT` |
| 7D: the seed's decimals and symbols are frozen literals: the tests pin a dozen common ones and check the data's own rules, and compare nothing with the running Intl (its codes, symbols and decimals differ between ICU builds) | A wrong symbol for a rare currency is caught only by eye |
| 7F: a sub-unit approximation that rounds to 1 of the next larger unit is written in that unit (`≈ 1.00 BTC`, not `1,000 mBTC`), repeating up to the base unit | One rule |
| 7D: `resetFormat` writes a seeded currency's seed values back (an edit that syncs) and soft-deletes any other currency (back to `'*'`); deleting a seeded row would show EUR as "EUR 10.50" | One store function |
| 7D: the store reloads after "Sync now" through an `afterSync` dep that `SettingsView` passes; it is the only sync entry point today | A future background sync must call it too |
| 7D: `usualDecimals`, `currencySymbol` and `currencyName` keep using Intl (amount arithmetic in `split.ts`/`demoData.ts`, the currency picker, the account dialog, 7D's seed test); only the formatting path drops `style: 'currency'` | An edited row's symbol or decimals do not reach the currency picker or the split arithmetic |
| 7E: exact amounts are formatted from an exact decimal string (`decimalString`, passed to Intl as a string), not `value / 10 ** scale` | None expected; large scale-8 amounts no longer risk float digits |
| 7E: the minus is taken from Intl's `minusSign` part (not `value < 0`) and put first | None expected; keeps Intl's handling of values that round to zero |
| 7E: 7C's after-sign style joins sign and relation to the digits with no space (`−≥10.50€`); with no sign the space stays (`≈ 23.40€`) | One join rule in MoneyText |
| 7F: only sub-unit approximations get at least three significant digits (`max(0, 3 − integer digits)`), capped so they are never finer than the row's smallest unit (whole sats); base units keep exactly the row's decimals (ruling) | A sub-unit approximation shows at most two decimals (`≈ 1.23 mBTC`) |
| With the Filter button in the phone's top bar, the Filter panel no longer closes when the list scrolls (PrimeVue listens to the button's scroll parents); on the PC and with the nav at the bottom it still does | Behaviour differs by mode; the hold-still logic is simply never triggered by a scroll in the bar |
| The minus sign is fixed in `formatMoney`/`formatApprox`, so the Accounts page changes too | None expected; one spec string changes |


**Ruling (2026-10-30): `end` is the true end of day** (Pavel's call 10). `end` in a one-account day header is always the account's balance after that day's last leg among **all** its live legs, regardless of tag or search filters, so it matches the bank statement. With Kaspi + Groceries the day's `end` still counts the non-grocery rows the filter hides, exactly as each row's running balance already does (§6). Built in `AccountLeg.day`, `endOfDayBalances`, `useTransactionList().dayEnds` and the `end` prop of `TransactionDay`, with a view test where a tag filter hides the day's newest row. The flow beside it follows the filters, so under one the two need not add up: intended, and listed under the limits below.

**Other rulings taken during the run**

- **One phone width** (Pavel): "phone" is below `md` (768 px, the layout store's `MOBILE_BREAKPOINT`, where the nav already switches) on every page; every `sm:` in the app became `md:`, and `src/__tests__/breakpoints.spec.ts` keeps it so.
- **No duplicate page titles**: while the title is in the phone's top bar, every page keeps its own heading for screen readers only.
- **The density anchor** (6B): the first row whose *top* is at or below where the list comes into view (the pinned area's bottom, or a stuck day header's), not the first row whose bottom is: the first fully visible row is what the reader is on.
- **The after-sign bound style has no space** (Pavel): `−≥10.50€`, `+≥10.50€`, and `−≈23.40€` for ≈ in that style; the two before-the-minus styles keep their space (`≥ −10.50€`, `≈ −23.40€`), and a relation with no sign keeps it in every style (`≈ 23.40€`).
- **The currency-format seed** (7D): every row fully specifies its format (symbol, position, space, decimals, units: all NOT NULL data); the formatter has no per-currency rule. The rows are frozen literals inside migration 005, taken once from ICU 78.3 (so HUF, COP, IDR and PKR have 0 decimals and RSD 2, where older browsers showed 2, 2, 2, 2 and 0). Their tests compare with pinned literals, never with the running ICU, so a Node or browser update cannot break them; coverage is checked as "at least 160 codes, plus a pinned list of common ones".
- **Reviving a deleted format** (7D): `save` on a soft-deleted row starts from what was on screen for that currency (its seed row, or the `'*'` default made the currency's own) plus the patch, keeping the id and `created_at_utc`; it never brings back values the user had reset.
- **Approximations in the base unit** show exactly the row's decimals (≈ 23.40€, ≈ 1.50 BTC); only sub-units get at least three significant digits (≈ 1.23 mBTC); a sub-unit that rounds to 1 of the next larger unit is written in that unit (≈ 1.00 BTC, not 1,000 mBTC).
- **A downloaded snapshot replaces seeded rows**: since a freshly migrated database already holds the seed, `importAllTables` clears each table before importing the bundle's rows.
- **The Later bar hands the focus on** (Task 3): when it vanishes while it has the focus (at midnight the page's "today" moves and its rows leave the bar), the focus moves to the page's scroller instead of dropping to `<body>`.
- **A scroll made while the Filter panel is open lets go of the density-held row** (6B): the user's own scroll wins, so the held row is not restored when the panel closes.
- **"balance now" is the balance as of today** (final review): in the Transactions list (the statement header and the phone chip's balance) it is the account's balance after its last leg on or before today (zero if none), from `dayEnds`, not the cached `account.balance`, which also counts rows still to come. The Accounts page keeps `account.balance`; whether the app should show a balance as of today everywhere is left to Pavel (answered by the Balances setting below).
- **"balance now" waits for its own account's balances** (final fix 2): `useTransactionList` exposes `endsFor`, the account its `dayEnds` belong to (null before the first load, after a failed one, and with no account); the statement header (its name and statement line) and the phone chip show as soon as the account is selected, and only their balance waits until it is the selected account's (7G: the header no longer pops in after a load or an account switch), so never a `0.00` before the load nor the previous account's figure (possibly in another currency). Not gated on `loading`, which would blink on every `loadMore`. Still the balance after today's last row, zero when none.
- **Transfers in normal text** (Pavel, 2026-10-30): greyness and fading belong only to rows not yet committed (still to come) and to approximate data (≈ conversions); a transfer's amount is in the normal text colour, marked by its ⇄ icon and with no sign (in one-account mode its −/+ from that account's side).
- **The Balances setting** (Pavel, 2026-10-30: "whether to count the future dates, or not. I don't think it's correct to show it on the current balance – but maybe someone will want a sneak peek"): a per-device display preference in Settings → Money (`layout.balanceRows`, an optimistic save like Hide amounts), "Up to today" (the default: rows dated after today are not counted) or "Including later rows" (every row counts). It applies to every balance shown as the account's balance: the Accounts page (each account, group, page, archived and "Show by currency" totals) reads the accounts store's `shownBalance` — the cached balance minus the account's live legs dated after today (`sumsAfter`, the cache's own legs, by the day each happened where it happened), exact; "balance now" in the Transactions list keeps the balance after today's last row under "Up to today" and is the cached balance under "Including later rows". "Today" is the device's date, re-read at midnight and when the page is shown again (`useToday`, `src/composables/`, held by the store); a failed re-read for a new date keeps the old sums, says so on the Accounts page and is tried again at the next midnight or showing of the page. The cache keeps counting every live row, and day ends, running balances, the Later bar and sync do not change. **The account dialog keeps the cache** (controller ruling, review of 7G): its archive guard ("It still holds …") and its Recalculate message use the cached balance, every live row counted, under either setting — rows still to come are money the account still holds, so an account at zero today with a planned row still asks before archiving, and Recalculate reports the cache it rebuilt; while the page leaves those rows out, both messages add "(rows still to come included)".
- **Group neighbouring transactions** (7H, Pavel, 2026-10-30: "can we also implement the neighbour rule for 'Full mode' too? Actually, make it a setting"): a per-device display preference in Settings → Visual (`layout.groupNeighbours`, an optimistic save), "Always", "Compact rows only" (the default, as before), "Full rows only" or "Never", with a short description under the select. `groupsNeighbours(setting, density)` (`rowModel.ts`) is the one place that decides, and both row kinds read it; under "Never" (and "Full rows only") compact rows show their normal text, with no rail or dimming. A full row that continues the one above (same day, same categories and tags, has a description; `isContinuation`) keeps its time and amounts; its title is the description, line 2 no longer repeats it (it keeps the phone's time, the override marker and the account); a thin rail takes the icon's place, joining it to the row above; its chips are `sr-only` (visually hidden, still read out). The group's first row is unchanged. Rows draw their own top border (none above a continuation), so the day's list no longer uses `divide-y` in full mode either.
- **Future transactions** (7I, Pavel, 2026-10-30: "rename 'Later' collapsible group into 'Future transactions' – and put them all onto a slightly grayer background that will go from this 'Later' down to the 'today'", then "the same color that on-hover has"): the bar reads "Future transactions · N" closed and open (its date range at the right when closed, "Fold" when open). The bar and, unfolded, every future day sit in one rounded block (`data-future-block`) on the hover background of the secondary outlined button (`--p-button-outlined-secondary-hover-background`, which the bar itself shows on hover, so light and dark follow the theme), down to but not including Today; folded, only the bar sits on it. The sticky day headers of future days (`day > today`) lay that colour over the card's (a gradient layer, so they stay opaque and match even in dark mode, where the token is a see-through white); Today's and older headers keep the card background. The bar's own hover stays visible on it through a darker border (`hover:border-gray-400`, dark `gray-500`). The error "Could not keep the future transactions open/folded on this device" follows the new name.
- **Jump to a date is a move, not a filter** (7J, Pavel, 2026-10-30: "when I filter a date (jump to the date), I can scroll down into the past, but not into the day earlier … Can 'jump to the date' be a 'jump to the date', and not a filter?"). Picking a day moves the same list (same search, accounts and tags) so that day — or the nearest earlier day with rows, or, with none, the list's oldest day — sits right under the pinned area, at once: the pick closes the Filter panel (7L, below). It opens with the page above that day already loaded, scrolled into place like today's header with the future rows above it, so nothing shifts once the pinned area sticks. Scrolling up loads the newer days a page at a time (`listPage` pages up with an `after` cursor through the same list indexes, read upwards; `useTransactionList.loadNewer`, each page run on to the start of its newest day), with the row the reader sees first held where it is on screen (`scrollAnchor`), up to today; only then does the future block appear above it. The jump has no chip and is not counted on the Filter button; every change of the filters — the search, an account, a tag, a removed chip, Clear filters (the controller's ruling: one rule, so removing the last chip and Clear filters behave the same) — ends it, and the list reopens at today. "Back to today" (pinned, before the chips, outside the "Active filters" list) shows while the list is moved, from the jump until it is pressed, also after scrolling up to today (the controller's ruling: a button coming and going in the pinned area while the reader scrolls would change the pinned area's height under them; and a jump less than a page back opens with today already loaded above it, where "while the top is not today" would offer no way back at all). The day stays in the URL as `at` (not a filter key), so a reload opens there again; an old `date` parameter is dropped from the URL on opening; the picker shows it; picking the same day again moves back there; a day from today on is today's list (no jump), and picking one while the list is at today reopens it at today (also from far down). With the Filter panel open no page is asked for, and one already on its way is held like a density switch until the panel closes. One-account balances and `end` come from all the account's legs, so the days loaded above show them as any others.
- **One filter per tag kind, several values each, and several accounts** (7K, Pavel, 2026-10-30: "can we please have not just 'tag' filter, but instead move 'categories', 'locations', 'merchants', etc outside into their own respective filters? And allow for selecting more than one … (category-A OR category-B) AND (journey)", then for the accounts: "Let's allow for multiple – just disable the statement mode, and show in the usual one"). The Filter panel holds, in order, Account, Category, Merchant, Location, Journey, Tag (the plain #tags) — each a PrimeVue MultiSelect whose pick keeps its own list and the panel open — then Jump to a date. Within the accounts and within one kind any pick will do (OR); the accounts, every kind with a pick and the search must all match (AND). Each picked tag brings its sub-tags; a category matches through any one part of a split. Data: `TransactionListFilter.accountIds` (a leg on any of them, one bound JSON list; a transfer between two picked accounts is one row) and `tags`, per kind the ids of every picked tag with its subtree — one entry per kind, so each kind is one OR-group by the type's shape — the kinds AND'ed (`toListFilter`); the list indexes still drive the keyset paging and the page up (a merchant, location or journey may seek its own column's index, as one did before). **Statement mode is "exactly one account"**: `statementAccountId` (`src/transactions/filter.ts`) is the one place that decides, and the order, the running balances and day ends, the statement header, the column layouts with Balance, the day's flow, the phone's balance beside the chips and line 2's account all follow it; two or more accounts show the usual list (effective order, no balances, the ordinary day totals). Chips: one per picked account and tag, named from `md` up by its kind and its path ("Account: Revolut EUR", "Category: Food › Groceries"; the path as the old chip and the picker's screen-reader name have it, *my call*), on a phone by its own name alone ("Revolut EUR", "Groceries": the row stays short beside an account's balance, leaf first like the row chips; controller, review of 7K); the button is always named whole ("Remove filter Category: Food › Groceries"); removing one removes that value only (removing one of two accounts turns the statement on for the other). The Filter button counts every account and tag picked, the search still not. URL: `account` and one parameter per kind, comma-separated ids, read also when repeated; on opening each id is put right (`repairFilter`): a merged tag becomes its live tag, a tag goes under its own kind (an old `?tag=<id>` link named a tag of any kind: a category there is rewritten to `category=`), a deleted tag, unknown id or missing account is dropped, and a repeated one kept once; the URL is rewritten whenever it does not read exactly so. `focusCategories` (the category chip leads, split amounts and day totals count the part) is every picked category with its sub-categories. Accounts list in their groups (a group's name, then "Other accounts" — "Accounts" when there are no groups — then "Archived") *(my call)*. In the tag pickers a tag is shown by its name, indented by its depth (1.25 rem a level, as the Tags page), and named by its path for screen readers and the search; while a search narrows a list its rows show the whole path, unindented, since a found tag's parents may be filtered out. Archived tags stay in their place in the tree, marked, rather than last (moving them would break the tree).
- **Picking a date closes the Filter panel** (7L, Pavel, 2026-10-31: "When I choose a date in the picker, the list flashes and then returns back to where it was (back to the start?). Then after I close the filter submenu, it jumps exactly to where it needs."). The cause, measured frame by frame in Chrome: the pick wrote `?at=` at once, so Back to today grew the pinned area over the old rows, then the list reloaded while the panel was open and, held still, showed the top of the new list (the page above the day) at the old offset; only the panel's closing scrolled it to the day. A jump is one move, not a filter (the controller's call): a day picked in the calendar closes the panel, and the page hears it closed before the jump, so the moved list renders and opens at the day in one render, with no stop anywhere else. Back to today shows by the day of the list on screen (`useTransactionList.startDay`), not the URL's, so the pinned area changes in that same render (also when going back). The focus goes to the Filter button, as when the panel closes with it inside. A typed day waits for Enter or the panel's closing (*my call*): typing passes through days that read as dates ("2026-10-1" on the way to "2026-10-15"), and a panel closing at the first of them would cut the typing short. The accounts and tags keep the panel open, as before.

**Rulings of this document that the round overrides**

- §5 "one line per transaction, no time": compact rows have a time column (CP 6.2).
- §6 and §14 "Balance column: from `sm` (640 px) up in full mode" (the phone saw the balance only in compact mode): the balance shows in full mode on the phone too, as the last amount line (CP 5.1).
- §14 "Opening position", while the Later bar is closed: the list opens at its top, the bar and then Today right under the pinned area, with no scroll offset (call 5). With the bar open it opens at Today as before.
- Back to today scrolled away with the list; it is now in the pinned area (CP 1.4).
- §14 "Day header: the sign goes before the prefix (−≈ €23.40, −≥ €41.20)": that is now the third bound style, "after the minus", not the default (7C).
- §7 "Account: one account or all" and "Any tag: one tag of any kind": any number of accounts and one multi-select per tag kind, statement mode with exactly one account (7K); §7 now reads so.

**Pavel's additions**

- **Time and date formats (7B)**, per device in Settings → Visual, applied app-wide (day headers, override markers, ≈ titles, the Later bar's range, row times, Tags journey dates, the Accounts "Rates refreshed" note, Settings sync times, and the four DatePickers). Time: System (the locale's clock), 24-hour ("17:45"), 12-hour ("05:45 PM"). Dates: month and weekday names stay the browser locale's; only order and shape change. The preference is a reactive module value in `src/format/date.ts` that the layout store sets, so every caller follows without passing anything:

  | Function | System | ISO 8601 | Day first | Month first |
  |---|---|---|---|---|
  | `formatDay('2026-10-30')` | the locale's ("30 Oct 2026" / "Oct 30, 2026") | `2026-10-30` | `30 Oct 2026` | `Oct 30, 2026` |
  | `formatShortDate`, this year / another | "1 Nov" / "1 Nov 2025" | `2026-11-01` / `2025-11-01` | `1 Nov` / `1 Nov 2025` | `Nov 1` / `Nov 1, 2025` |
  | `formatDayHeader`, this year / another | "Fri, 30 Oct" / "…, 2025" | `Fri 2026-10-30` | `Fri, 30 Oct` / `Thu, 30 Oct 2025` | `Fri, Oct 30` / `Thu, Oct 30, 2025` |
  | `formatMoment` (sync times) | exactly `toLocaleString()` | `2026-10-30 14:05:33` | `30 Oct 2026, 14:05:33` | `Oct 30, 2026, 14:05:33` |
  | `pickerDateFormat` (DatePickers) | `yy-mm-dd` | `yy-mm-dd` | `dd M yy` | `M dd, yy` |

  "Today" and "Yesterday" still come first ("Today Fri 2026-10-30"). The Settings examples use today's date and a fixed 17:45.
- **Where the comparison sign of a partly-known total goes (7C)**, Settings → Money → "Partly-known totals", per device. For €10 spent whose total is only a lower bound: "at least this much, before the minus" `≥ −10.00€` (the default), "mathematically exact, before the minus" `≤ −10.00€`, "after the minus" `−≥10.00€`; ≈ never flips (`≈ −23.40€`, or `−≈23.40€` after the minus). It is applied in `MoneyText` (`boundedParts`, `src/format/bound.ts`), so it also changes the Accounts page's partly-known totals: a left-out negative balance that read "≤ −500.00€" reads "≥ −500.00€" under the default. Under Hide amounts the day header keeps its sign and relation (`keepSign`); the Accounts page hides the minus with the value, as before.
- **Money written from a synced table (7D–7F).** `currency_formats` (migration 005, synced like any domain table, id = `nameBasedId('currency_formats', currency)`) has one row per currency: `currency`, `symbol`, `position` (before/after), `space` (a no-break space between symbol and digits), `decimals` (the base unit's minimum), `units` (JSON sub-units, largest first: BTC has mBTC at 10⁻³ and sat at 10⁻⁸), plus the sync columns. The seed is every ISO code the build's Intl listed on 2026-10-30 (162), BTC and the default row `'*'`, all with `created_at_utc = updated_at_utc = 2026-10-30T00:00:00.000Z`, so every device's seed is byte-identical and never conflicts. The after-list (EUR, RUB, GEL, KZT, UAH, PLN, CZK, HUF, SEK, NOK, DKK, TRY, BYN, AMD, AZN, UZS, KGS, TJS, MDL, RON, BGN, RSD) writes `10.50€`, `1,234.50₸`; every other code is written before (`$10.50`, `CHF 10.50`); a symbol containing a letter gets the space. A currency without a row (a custom tag such as `DEMO` or `USDT`) is written by `'*'`, whose symbol `'*'` stands for the code: `DEMO 12.00`. The store (`useCurrencyFormatsStore`, loaded before the app mounts and after "Sync now") has the override API `setFormat(code, patch)` and `resetFormat(code)` (a seeded currency gets its seed values back as an edit that syncs; any other is soft-deleted, back to `'*'`); there is no UI for it yet. The formatter is one row → string function: the minus first (U+2212), then symbol and digits on the row's sides, the digits and separators in the locale's style (`1.234,50€` and `$1.234,50` in German). Units are picked by size: an exact 1.50 BTC is `1.50 BTC`, 0.001 BTC `1 mBTC`, 0.000001 BTC `100 sat`; base units keep the row's decimals (and every stored digit of an exact amount), exact and approximate; only sub-unit approximations get three significant digits. It applies to every amount in the app.

**The browser check**

Fixed: on a phone with the nav at the top the pinned area kept its title row's padding after the row's content moved to the top bar, so with no filter on it stood 16 px high, a blank band under the top bar over the scrolling rows; it is 0 px high now, and the chip row, then its first row, pads its own top so scrolled chips keep off the top bar.

Checked and holding: the eight-digit KZT amounts and balances (+15,000,000.00₸, 13,797,599.44₸, −1,162,740.69₸) stay inside their columns on both widths, in en-US and de-DE; Tab reaches the search button, Filter, Hide amounts, the Later bar and every `•••`, none of them under the pinned area or a sticky day header (at 390 px a one-account header under Hide amounts wraps to two lines, 53 px, within the fixed 3.5rem margin), and the focus never drops to `<body>` after closing the search, folding the bar, removing a chip or Back to today; density switches hold the first visible row on both widths, also from the phone's Filter panel on a three-row list with the nav at the bottom; the opening position and every filter change land as described; the time and date formats reach the headers, markers, the Later range, the compact time column (3.25rem at 24-hour), Tags journey dates, the Accounts "Rates refreshed" note and the DatePickers, which accept a typed date in the chosen order; all three bound styles read as specified, with Hide amounts on and off; amounts read `−8.40€`, `−8,606.90₸`, `48.00₾`, `DEMO 12.00`, `1.25 BTC`, `4.2 mBTC`, `5,000 sat`, and in German `+2.437,00€`, `−8.606,90₸` and, with the base set to USD, `≈ $14,01` and `≈ +$2.713,11`; offline, the headers name "no KZT → EUR rate" and "no BTC → EUR rate".

**Limits, left open**

Of the 2026-10-28 limits above, this round fixed three: 12-hour times on two lines (CP 4.3), the quarter-screen phone toolbar (CP 1.2, 1.3) and the hyphen in negative balances (CP 5.4); "compact rows ignore the filtered category" now holds for the phone's compact text only.

Found in the browser check:

- "balance now" (beside the phone's account chip and in the PC statement header) is the account's cached balance, which counts rows not yet happened, as the Accounts page does: with two later rows on the EUR card it reads 58,393.63€ while today's `end` is 58,494.68€. Whether a balance should count future rows is a question for the whole app.
- A transfer between currencies writes what arrived under "Paid" (PC) or with a small "paid" (phone), the label of a purchase.
- On the phone, Chrome draws its own clear button inside the open search field, next to the Close button.

Known before it:

- In one-account mode under a tag or search filter, the day's flow covers only the rows shown while `end` is the account's true end of day, so the two need not add up (intended, call 10).
- Compact rows on the phone still ignore the filtered category in their text; the PC tags column follows it (Task 6A).
- The currency picker and the account dialog show Intl's symbol, not an edited `currency_formats` row's; the split arithmetic and the demo data still take decimals from Intl (`usualDecimals`).
- A sub-unit approximation shows at most two decimals (`≈ 1.23 mBTC`); a tiny negative approximation that rounds to zero keeps its minus (`−0 sat`, `−0.00€`).
- The seed covers the ISO codes the build's Intl knew on 2026-10-30; a code added to ICU later falls to the `'*'` default until a migration seeds it.
- A GitHub remote written before migration 005 is not handled: no remote exists yet, and the dev rule resets data after schema changes.
- On Safari and iOS a tap does not focus a button, so Close on an empty search field could drop the focus to `<body>`; fixed in `172b964` (`@mousedown.prevent` on Close), checked in Chrome only. iOS Safari has no native scroll anchoring, so the Later bar's and the density switch's hold are unverified there.
- Hide amounts: the phone's "= " before a hidden balance shows that a balance exists; a hidden Accounts total without its sign still shows its (flipped) relation.
- The DatePickers' month names in the Day first and Month first orders come from PrimeVue's locale (English), not the browser's.
- The rows' scroll margin under a sticky day header is a fixed 3.5rem: a header that wraps to three lines under Hide amounts (a narrower phone, a long currency) could still cover part of a focused `•••`.
- A phone chip clipped at the end of the scrolling chip row sits right next to "balance now".
