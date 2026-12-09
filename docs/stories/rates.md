# Currencies, rates and money: stories

Prefix: RATES
Mined: 2026-12-09 at commit a5e2a9e, from the docs only; not yet checked against the app.
Sources: docs/plans/2026-10-25-exchange-rates-decisions.md; TASKS.md Done "Base currency setting", "Currency formats (Pavel, 2026-10-30)", "Account balances (cache)", "Exchange rates — phase 1", "Exchange rates — phase 2 (app side)", "Transactions list (read-only)", "Pavel's answers on the refresh (2026-10-30)", "Follow-ups from the TASKS review (2026-10-28)", and To Do "Currency formats", "Exchange rates", "CRUD UI" (follow-ups from the list's build); docs/plans/2026-10-28-transactions-list-design.md §14 "Refresh (round 2)" (7C–7F, the rulings and the limits); CLAUDE.md "Money" paragraph, "Sync tables", "Cached (derived) columns"; REQUIREMENTS.md "Currency & Exchange Rates", "Aggregation & Reporting".

The dialog's rate fields are TXN's; which day a transaction's rate is taken for is TZ's. Examples below assume the English locale and write amounts the way the app writes them; a rate "1 EUR = 520 KZT" is stored as the row EUR/KZT = 520 (the alphabetically first currency is A, and the rate is how much B one A buys).

## RATES-01 Choose the currency everything is added up in
The user picks a base currency so balances, totals and day headers in other currencies can be shown as one comparable number.
Where: Settings → Money → Base currency; every page that shows a ≈ amount

- **RATES-01.1** (screen) The base currency is EUR until the user changes it. It can be any code: ISO codes are suggested with their symbol and name, and a custom code such as BTC is accepted.
  Example: on a fresh install the field reads EUR; typing "Armenian" suggests AMD with its symbol and "Armenian Dram"; typing BTC is accepted as it is.
  Source: TASKS Done "Base currency setting".
- **RATES-01.2** (data) The base currency belongs to the device: it is not synced, and a value that is not valid when read falls back to EUR.
  Example: the phone is set to USD and the laptop stays on EUR; after a sync the phone still shows USD and the laptop EUR. A stored value that no longer reads as a valid currency makes the device use EUR.
  Source: TASKS Done "Base currency setting" (device-local, falls back to EUR); REQUIREMENTS "Sync" (all settings per-device).
- **RATES-01.3** (screen) Changing the base currency changes every ≈ amount and every mixed-currency total at once, with no stored amount touched.
  Example: 250,000.00 KZT is shown as ≈ 480.77€ with base EUR (1 EUR = 520 KZT). With base USD and 1 EUR = 1.10 USD, the same balance reads ≈ $528.85 (250,000 × 1.10 ÷ 520 = 528.846…); the balance in KZT is unchanged.
  Source: TASKS Done "Base currency setting" ("Used by the Accounts page"); exchange-rates-decisions "What rates are for" (converted amounts are never stored).
- **RATES-01.4** (screen) [gap] What makes a currency code refused in the base currency field (length, letters, case) is not recorded; the records only name the helpers that check it.
  Example: the user types "euro" or "E1" in the field: whether it is refused, upper-cased to a code, or taken as a custom code is not in the records.
  Source: TASKS Done "Base currency setting" (`currencyCodeError`, `normaliseCurrencyCode` named, rules not given).

## RATES-02 Read money written the way it should be
The user reads every amount in the app in the form its currency is written in: where the symbol goes, how many decimals, which units.
Where: every page and dialog that shows money (phone and PC)

- **RATES-02.1** (calc) An amount is written from its currency's format: the symbol before or after the digits, a space or none between, and a minimum number of decimals. These currencies go after the digits: EUR, RUB, GEL, KZT, UAH, PLN, CZK, HUF, SEK, NOK, DKK, TRY, BYN, AMD, AZN, UZS, KGS, TJS, MDL, RON, BGN, RSD. Every other currency goes before them. A symbol that contains a letter gets a no-break space after it.
  Example: 10.50 EUR is written `10.50€`; 1,234.50 KZT `1,234.50₸`; 10.50 USD `$10.50`; 10.50 CHF `CHF 10.50`.
  Source: TASKS Done "Currency formats (Pavel, 2026-10-30)"; transactions-list-design §14 (7D, "Money written from a synced table").
- **RATES-02.2** (calc) The digits and separators follow the locale, while symbol, placement and decimals stay the currency's.
  Example: in German 1,234.50 EUR is written `1.234,50€` and 1,234.50 USD `$1.234,50`; in English `1,234.50€` and `$1,234.50`.
  Source: TASKS Done "Currency formats (Pavel, 2026-10-30)"; transactions-list-design §14 (7D).
- **RATES-02.3** (calc) A negative amount or balance starts with the real minus sign (U+2212), before the symbol and digits, everywhere, the Accounts page included.
  Example: an expense of 8.40 EUR is `−8.40€`; a balance of −8,606.90 KZT is `−8,606.90₸`; neither starts with a hyphen.
  Source: TASKS Done "Transactions list (read-only)" (Minus sign); transactions-list-design §14 (CP 5, 7E); overrides the "hyphen" line in transactions-list-design §14 "Limits found".
- **RATES-02.4** (calc) An exact amount never shows fewer decimals than it is stored with and never fewer than its currency's minimum.
  Example: 12.345 EUR stored with three decimals is `12.345€`; 12.5 EUR is `12.50€`; an amount of HUF, whose minimum is 0 decimals, shows no decimal digits.
  Source: CLAUDE.md "Money" ("never fewer decimals than stored"); transactions-list-design §14 (7D seed: HUF, COP, IDR, PKR have 0 decimals; 7E exact amounts from a decimal string).
- **RATES-02.5** (calc) BTC is written in the unit its size suits: whole BTC, mBTC or sat.
  Example: 1.50 BTC is `1.50 BTC`; 0.001 BTC is `1 mBTC`; 0.000001 BTC is `100 sat`.
  Source: TASKS Done "Currency formats (Pavel, 2026-10-30)" (units picked by size); transactions-list-design §14 (7D).
- **RATES-02.6** (calc) A currency with no format of its own is written before the digits, with its code as the symbol and a space; every ISO code the build knew on 2026-10-30 and BTC have their own. A code that a later browser adds falls back to the default until a new seed is shipped.
  Example: a custom currency DEMO is `DEMO 12.00`; USDT is `USDT 0.50`.
  Source: TASKS Done "Currency formats (Pavel, 2026-10-30)" (`'*'` default, `DEMO 12.00`); transactions-list-design §14 (7D: USDT reads `USDT 0.50`; "The seed covers the ISO codes the build's Intl knew").
- **RATES-02.7** (calc) A converted (≈) amount in a base unit shows exactly the format's decimals; one in a sub-unit shows at least three significant digits; a sub-unit amount that rounds up to one of the next larger unit is written in that unit.
  Example: ≈ 23.40€ stays two decimals; 0.99999 BTC approximated is `≈ 1.00 BTC`, not 1,000 mBTC; 1.23 mBTC is `≈ 1.23 mBTC`.
  Source: transactions-list-design §14 "Other rulings taken during the run" (Approximations in the base unit).
- **RATES-02.8** (calc) [known defect] A sub-unit approximation shows at least three significant digits (decimals = max(0, 3 − integer digits), never finer than the row's smallest unit), so a value below 1 of the sub-unit shows more than two decimals. The build caps it at two decimals.
  Example: ≈ 0.1234 mBTC reads ≈ 0.123 mBTC by the ruling; the build shows ≈ 0.12 mBTC. ≈ 123.456 mBTC reads ≈ 123 mBTC by both; ≈ 1.2345 mBTC reads ≈ 1.23 mBTC by both.
  Source: transactions-list-design §14 "Other rulings taken during the run" (7F: `max(0, 3 − integer digits)`).
  Defect: transactions-list-design §14 "Limits found" ("A sub-unit approximation shows at most two decimals"); TASKS To Do "CRUD UI" (Follow-ups from the list's build).
- **RATES-02.9** (calc) [gap] A tiny negative approximation that rounds to zero keeps its minus. The records list it as a known limit and, in 7E, as "keeps Intl's handling"; they do not say whether it is wanted.
  Example: an approximation of −0.002 EUR is shown as `−0.00€`; whether it should read `0.00€` is not recorded.
  Source: transactions-list-design §14 "Limits found" and 7E; TASKS To Do "CRUD UI".
- **RATES-02.10** (sync) The currency formats sync like any other table: every device starts with the same seed, which never conflicts, and a deleted format row falls back to the default one. Devices reload their formats after "Sync now".
  Example: a format changed on the laptop (no screen offers this yet) shows on the phone after the phone's "Sync now"; two fresh devices syncing for the first time report no conflict on any format.
  Source: TASKS Done "Currency formats (Pavel, 2026-10-30)"; CLAUDE.md "Sync tables" (`currency_formats`).

## RATES-03 Know which rate a day uses
The user sees a converted amount and expects it to come from the right source and the right day.
Where: every ≈ amount, total and day header

- **RATES-03.1** (calc) A rate is kept once per day and pair, with the currencies in alphabetical order; the other direction is its inverse.
  Example: EUR/KZT = 520 on 2026-10-20 gives 1 EUR = 520 KZT and 1 KZT = 1/520 EUR; 130,000.00 KZT is 250.00 EUR.
  Source: exchange-rates-decisions "Tables" (`applied_rates`).
- **RATES-03.2** (calc) Sources are tried in order: the user's manual rate, then the central banks, then fawazahmed0 (openexchangerates would come after; it is not built). The first level that answers wins, even when a lower level has a direct rate of its own.
  Example: CZK → PLN on one day: the central-bank level answers through EUR (1 EUR = 25.00 CZK, 1 EUR = 4.25 PLN, so 1 CZK = 4.25 ÷ 25 = 0.17 PLN); fawazahmed0's own CZK/PLN of 0.172 is not used. 1,000.00 CZK shows as ≈ 170.00 PLN.
  Source: exchange-rates-decisions "Providers and priority", "Resolving a rate" 3; TASKS Done "Exchange rates — phase 1", "phase 2 (app side)".
- **RATES-03.3** (calc) Within a level, a direct rate beats a cross rate, and a direct rate counts in either direction: a bank that quotes one currency per its own counts for both ways.
  Example: the Kazakh bank's published 520 KZT per EUR serves EUR → KZT (1 EUR = 520.00 KZT) and KZT → EUR (520.00 KZT = 1 EUR). A rouble amount is converted at the Russian bank's own RUB rate, not at a cross through the Kazakh bank's rates.
  Source: exchange-rates-decisions "Resolving a rate" 2.1; TASKS Done "Exchange rates — phase 2" ("RUB from `cbr` directly, not NBK's cross").
- **RATES-03.4** (calc) A cross rate goes through exactly one intermediate currency, whose two legs may come from different banks of the same level. With no such rate at that level, the next level is tried.
  Example: KZT → CZK: the Kazakh bank gives 1 EUR = 520 KZT and the European bank 1 EUR = 25.00 CZK; 100,000.00 KZT = 192.3077 EUR = ≈ 4,807.69 CZK. A pair that would need two intermediate currencies is not crossed at that level.
  Source: exchange-rates-decisions "Resolving a rate" 2.2.
- **RATES-03.5** (calc) A day without a publication uses the newest rate on or before it, up to 7 days back; older than that is not used at that level.
  Example: ECB EUR/CZK last published on Friday 2026-10-16 at 25.00; a transaction on Sunday 2026-10-18 uses 25.00. If the newest publication were 2026-10-10, 8 days back, that source gives nothing for 2026-10-18 and the next level is tried.
  Source: exchange-rates-decisions "Resolving a rate" 5; TASKS Done "Exchange rates — phase 1".
- **RATES-03.6** (calc) While a pair has no rate for today (not fetched yet, or none found), the display uses the pair's newest earlier rate, whatever its age. This is for display only and is never kept as today's rate; "no rate" is shown only for a pair that never had one.
  Example: today has no EUR/GEL rate yet and 8 Dec had 2.95: 1,180.00 GEL shows ≈ 400.00€ today. A pair AED → EUR that never had a rate shows "no AED → EUR rate".
  Source: exchange-rates-decisions "Resolving a rate" 7 (agreed 2026-10-28; refines the 7-day limit of 5 for display); TASKS Done "Follow-ups from the TASKS review (2026-10-28)", Rates.
- **RATES-03.7** (calc) A transaction is added up in the base currency from its stored amounts: a side already in the base currency is the base amount with no rate; otherwise the account side is converted at that day's rate. The purchase currency does not matter when the account side is not in base.
  Example: base EUR. A card in EUR paying 4,000 AMD is charged 9.60 €: the base amount is 9.60 €. A KZT card charged 52,000.00 KZT for a purchase priced 100.00 USD, at 1 EUR = 520 KZT, is 100.00 € (the KZT side converted).
  Source: exchange-rates-decisions "Transactions" ("The stored amounts are the truth"); TASKS To Do "Exchange rates" (a leg already in the base currency needs no rate).
- **RATES-03.8** (screen) Hovering a converted amount on a row names the date of the rate it used; no provider is named.
  Example: hovering ≈ 480.77€ on a KZT row shows the date of the rate behind it, and not whether ECB or a bank gave it.
  Source: TASKS Done "Transactions list (read-only)" ("derived ≈ amounts with the rate's date on hover"); TASKS To Do "CRUD UI" (the ≈ title names no provider).

## RATES-04 Get rates from where they come from
The user wants rates to appear by themselves, from authoritative sources, and to improve when a better source has them.
Where: the Accounts page ("Refresh rates"), and in the background everywhere

- **RATES-04.1** (data) The central banks come from one public rates repo, one source per bank: the European (EUR), Georgian (GEL), Kazakh (KZT), Armenian (AMD) and Russian (RUB) banks, on one level above fawazahmed0. fawazahmed0 answers for codes no bank has, crypto among them, and only from its EUR file as direct; its other bases are crosses.
  Example: EUR → KZT today comes from the Kazakh bank; BTC → EUR, which no bank quotes, comes from fawazahmed0.
  Source: exchange-rates-decisions "Providers and priority", "Rates repo contract (v1)"; TASKS Done "Exchange rates — phase 2 (app side)".
- **RATES-04.2** (calc) [gap] Two banks of the same level quoting the same pair directly: which one is stored is not recorded. The records say only "a direct rate from any provider of the level".
  Example: on 2026-10-20 the Armenian bank gives AMD/KZT = 1.256 (1 AMD buys 1.256 KZT) and the Kazakh bank, quoting KZT per AMD, works out to 1.254. Whether the row stores 1.256 or 1.254 is not in the records.
  Source: exchange-rates-decisions "Resolving a rate" 2.1 (comes closest).
- **RATES-04.3** (calc) Banks have no rates before 2019-12-24 and fawazahmed0 none before 2024-03-02; a day the repo has no file for (not found) is nothing found.
  Example: a transaction dated 2019-12-20 gets no bank rate; with fawazahmed0 starting later, its pair shows "no rate" and a total over that day is a bound (RATES-07.4).
  Source: TASKS Done "Exchange rates — phase 1" (nothing before 2024-03-02), "phase 2" (nothing before 2019-12-24; a 404 is nothing found).
- **RATES-04.4** (data) A better resolution replaces a worse one (higher level, direct over cross) and never the other way round, and never a manual rate. A better rate changes only converted totals; stored amounts and account balances do not depend on rates.
  Example: yesterday's EUR/GEL came from fawazahmed0 at 2.94; a refresh brings the Georgian bank's 2.95 and the ≈ totals follow it; "Wallet 1,180.00 GEL" and every balance are unchanged.
  Source: exchange-rates-decisions "Keeping applied rates current"; TASKS Done "Exchange rates — phase 2" (a refresh upgraded the previous day's fawazahmed0 rows).
- **RATES-04.5** (sync) The rate of a day and pair syncs. When two devices resolved the same rate alike, there is no conflict, whenever they did it. When they differ, the higher rank wins whatever the timestamps: manual, then the source's level, then direct over cross, then "none found". A found rate never loses to an empty one.
  Example: the phone, offline, wrote "none found" for EUR/GEL on 12 Oct; the laptop wrote 2.95 from the Georgian bank; after a sync both show 2.95. A central-bank cross for CZK/PLN of 0.17 on the laptop is not replaced by fawazahmed0's 0.172 from the phone.
  Source: TASKS Done "Exchange rates — phase 1" (ROW_RANK), "phase 2" (the rank follows the levels; `levels.ts`); overrides exchange-rates-decisions "Tables" (rank manual > direct > cross > none, which did not yet follow the levels).
- **RATES-04.6** (data) The downloaded reference library of what each source published stays on the device and is never synced; it can always be fetched again. Rates already agreed (the applied ones) sync.
  Example: a new phone syncs the applied rates and shows ≈ amounts for old days with an empty library; its library fills as it needs more.
  Source: exchange-rates-decisions "Tables" (`exchange_rates`).
- **RATES-04.7** (screen) The Accounts page has a "Refresh rates" button with a status line; the app also refreshes by itself at start when the newest rate is older than yesterday and the device is online.
  Example: the app is opened on Monday with the newest rate from the previous Thursday: rates are fetched in the background. Pressing "Refresh rates" also resolves the pairs the page needs for today.
  Source: exchange-rates-decisions "Refresh"; TASKS Done "Exchange rates — phase 1" (`useRatesStore`).

## RATES-05 Set a rate by hand
The user wants to enter the rate a day really had (for instance what the card was charged), and have it kept over whatever the banks say.
Where: no screen yet; the rules below hold for a manual rate however it is entered

- **RATES-05.1** (data) A manual rate for a day and pair is never replaced by an automatic one.
  Example: the user sets EUR/AMD = 410 for 2026-10-20 while the bank rate is 415; 10,000.00 AMD shows ≈ 24.39€ (10,000 ÷ 410), not ≈ 24.10€ (10,000 ÷ 415), also after a refresh.
  Source: exchange-rates-decisions "Tables" (an override); TASKS Done "Exchange rates — phase 1" (`saveAuto` never over a manual row).
- **RATES-05.2** (sync) A manual rate wins a sync conflict over an automatic one whatever the timestamps; two manual rates for the same day and pair: the newest wins.
  Example: the laptop sets 410 at 10:00; the phone, not synced, auto-fills the same day at 11:00 with 415; after syncing both show 410. If the phone had set 412 manually at 12:00, both would show 412.
  Source: exchange-rates-decisions "Tables" (manual wins a sync conflict).
- **RATES-05.3** (data) Removing a manual rate turns the row back into an automatic one, which is resolved again; until it is, the row has no rate.
  Example: the 410 above is removed: the day shows the bank's 415 once the app resolves it again.
  Source: exchange-rates-decisions "Tables" (removing an override).
- **RATES-05.4** (sync) A manual rate edited on one device while removed on another, both before syncing, keeps the edit.
  Example: the laptop changes 410 to 411; the phone removes it; after syncing both show 411.
  Source: exchange-rates-decisions "Tables".

## RATES-06 See that a converted amount is approximate
The user must never mistake a converted amount for the real one.
Where: Accounts, Transactions, budgets, wherever ≈ appears

- **RATES-06.1** (screen) A converted amount is written with ≈ in fainter, smaller text; the exact amount in the account's or the purchase's own currency is in normal text. An amount already in the base currency has no ≈ line.
  Example: base EUR, an account holding 250,000.00 KZT shows 250,000.00₸ and under it, fainter, ≈ 480.77€; a Revolut EUR account shows no ≈ line.
  Source: TASKS Done "Account balances (cache)"; "Pavel's answers on the refresh (2026-10-30)" (grey and faded for approximate amounts); exchange-rates-decisions "What rates are for".
- **RATES-06.2** (data) Converted amounts are never stored and never added to an account's money; only rates are stored.
  Example: after a rate for KZT improves, the account's balance stays 250,000.00 KZT; only the ≈ figure changes.
  Source: exchange-rates-decisions "What rates are for".
- **RATES-06.3** (calc) [gap] How an exact half-cent is rounded in a converted amount is not recorded.
  Example: 0.25 GEL at 1 EUR = 2.00 GEL is exactly 0.125 EUR; whether the ≈ line reads 0.13€ or 0.12€ is not in the records.
  Source: CLAUDE.md "Money" (converted amounts are approximations; no rounding rule given).

## RATES-07 Add up money in different currencies
The user wants one total across accounts or transactions in different currencies.
Where: the Accounts page, day headers, budgets (their counting is GAUGE's)

- **RATES-07.1** (calc) Amounts in one currency add up exactly, with no rate and no floating-point drift.
  Example: a day with expenses of 0.10 € and 0.20 € totals 0.30 €.
  Source: CLAUDE.md "Money" (exact sums, `sumMoney`).
- **RATES-07.2** (calc) A total over several currencies is in the base currency: each part is converted on its own, then added.
  Example: base EUR, 1,200.00 € and 250,000.00 KZT at 1 EUR = 520 KZT: ≈ 1,200.00 + 480.77 = ≈ 1,680.77€.
  Source: TASKS Done "Account balances (cache)"; ACCT-01.3 (the Accounts page's own version).
- **RATES-07.3** (calc) A total over history converts each transaction at the rate of its own day, not today's.
  Example: base EUR. 5,000.00 KZT on 15 Oct (1 EUR = 500 KZT) is 10.00€; 5,200.00 KZT on 20 Oct (1 EUR = 520 KZT) is 10.00€; the total is 20.00€. At today's 520 it would be 9.62€ + 10.00€ = 19.62€.
  Source: exchange-rates-decisions "What rates are for" 2; TASKS To Do "Exchange rates" (Reports), "Budgets (next)" (aggregation).
- **RATES-07.4** (calc) When a pair has no rate, the total adds up what has one, names each missing pair ("no AED → EUR rate"), and shows a bound: a lower bound when every left-out amount is of one kind (all spending, or all non-negative balances), the other bound for the opposite, and no amount when they differ in sign. Where the ≥ or ≤ is written follows the "Partly-known totals" setting (CONF); the accounts page's version is ACCT-01.5, the day headers' is TXLIST's.
  Example: a day with 10.00 € spent in EUR and one row in AED with no rate: the header says spent is at least 10.00 €, written `≥ −10.00€` by default, `≤ −10.00€` in the mathematically exact style and `−≥10.00€` after the minus, with "no AED → EUR rate" beside it.
  Source: TASKS Done "Account balances (cache)", "Base currency setting" (Partly-known totals); transactions-list-design §14 (7C).
- **RATES-07.5** (calc) [gap] The rate a row dated after today is converted at is not recorded: rates are never looked up for a day after today.
  Example: a planned expense of 20,000.00 KZT dated next week: whether its ≈ amount uses today's rate, the newest earlier one, or is a bound is not in the records.
  Source: TASKS Done "Transactions list (read-only)" (day rates "never for a day after today"); exchange-rates-decisions "Resolving a rate" 7.

## RATES-08 Use the app without a network
The user opens the app offline and still sees what they saw before.
Where: every page that shows ≈ amounts; the Accounts page's "Refresh rates"

- **RATES-08.1** (screen) A page never waits for the network to show amounts: stored rates show at once, and each pair updates as its rate arrives.
  Example: the Accounts page opens with the stored rates at once; when the fresh EUR/GEL arrives, only the GEL account's ≈ line changes.
  Source: exchange-rates-decisions "Resolving a rate" 7; TASKS Done "Follow-ups from the TASKS review (2026-10-28)", Rates.
- **RATES-08.2** (screen) Offline, nothing is downloaded and nothing is remembered as missing; "Refresh rates" says the device is offline. When it is online again, a failed download is tried again after 5 minutes or at once on the browser's online event, which also refreshes stale rates and resolves the pairs on screen.
  Example: in airplane mode "Refresh rates" says the device is offline; on landing, the page refreshes by itself without a reload.
  Source: TASKS Done "Follow-ups from the TASKS review (2026-10-28)", Rates.
- **RATES-08.3** (screen) A pair that has never had a rate is named as missing, also when offline, and the total shown becomes a bound (RATES-07.4).
  Example: a fresh install offline with a KZT account: its group total names "no KZT → EUR rate".
  Source: TASKS Done "Account balances (cache)"; transactions-list-design §14 (browser check: "offline, the headers name 'no KZT → EUR rate'").
- **RATES-08.4** (screen) [conflict] Whether a pair that failed to download is tried again by itself: TASKS Done "Follow-ups from the TASKS review (2026-10-28)" says a failed download is retried after 5 minutes or on the browser's online event; TASKS To Do "CRUD UI" (follow-ups from the Transactions list's build, later) says on that page a pair that failed or wrote nothing is not retried until the page is opened again. Neither says which one applies to a day header's rates.
  Example: online again after a failed fetch, a day header on the Transactions page still says "no KZT → EUR rate": by the first record it fixes itself within 5 minutes; by the second only after the page is reopened.
  Source: TASKS Done "Follow-ups from the TASKS review (2026-10-28)", Rates; TASKS To Do "CRUD UI" (Follow-ups from the list's build).

## Decided, not built yet

- A Settings page to edit currency formats (symbol, placement, decimals, units); until then the formats are only changed through the store. Source: TASKS Done "Currency formats (Pavel, 2026-10-30)" ("no UI"); TASKS To Do "Currency formats".
- The currency picker and the account dialog showing an edited format's symbol instead of the browser's. Source: TASKS To Do "Currency formats".
- A screen for manual rates and a review list of the pairs that have no direct rate (a cross rate, or no rate). Source: exchange-rates-decisions "Phases" 4; TASKS To Do "Exchange rates" 4.
- Re-resolving older automatic rows (over 8 days) when a new source or older data arrives. Source: TASKS To Do "Exchange rates" 2.
- openexchangerates as a source (App ID per device, last level). Source: exchange-rates-decisions "Providers and priority", "Phases" 3; TASKS To Do "Exchange rates" 3 ("not a priority yet").
- A transfer between two currencies that are both not the base converts both sides to the base at that day's rate and calculates in the base. Source: TASKS To Do "Exchange rates" (decided 2026-10-28; with the reports).

## Declined or undecided

- Whether reports show the gap between the two converted sides of a transfer (what the exchange cost): left to the reports design. Source: TASKS To Do "Exchange rates".
- Google Sheets `GOOGLEFINANCE` as a source, and the Czech and Polish central banks for a direct CZK/PLN: named as optional, not chosen. Source: exchange-rates-decisions "Sources", "Phases" 5; TASKS To Do "Exchange rates" 5.
- Big crypto amounts: amounts are numbers for now (fiat only); what happens to large crypto amounts is a later decision. Source: CLAUDE.md "Money" paragraph.
- Whether the effective rate of a transaction and its gap to the market ("+1.8% over market") is shown: an optional extra, left to the transactions UI. Source: exchange-rates-decisions "Transactions".

## Gaps and conflicts

- RATES-01.4 [gap] What makes a base-currency code refused.
- RATES-02.8 [known defect] Sub-unit approximations: three significant digits decided, the build caps them at two decimals.
- RATES-02.9 [gap] A tiny negative approximation that rounds to zero keeps its minus.
- RATES-04.2 [gap] Two banks of one level quoting the same pair directly: which is stored.
- RATES-06.3 [gap] The rounding of an exact half-cent in a converted amount.
- RATES-07.5 [gap] The rate for a row dated after today.
- RATES-08.4 [conflict] Whether a failed rate download is retried by itself (5 minutes, online event) or only when the page is reopened.

## Boundary notes

- Which day a transaction's rate is taken for (the day it happened, not its date override: exchange-rates-decisions "Resolving a rate" 6) is TZ's; RATES-03 says only what a day's rate is, and RATES-07.3 says only that each transaction uses its own day's.
- The dialog's pre-filled second amount, the typed rate and "Use the rate" are TXN's; RATES-03 holds the rate they read.
- The "Refresh rates" button sits on the Accounts page beside "Recalculate balances"; Recalculate and the page's own totals are ACCT's, the refresh is written here (RATES-04.7, RATES-08.2).
- The Partly-known totals setting itself is CONF's; RATES-07.4 says what a bound means. The day header's bound and the Accounts page's are TXLIST's and ACCT-01.5.
- How budgets count a transaction after it is converted is GAUGE's; RATES-07.3 is the conversion only.
- Hide amounts blurring converted and exact amounts alike is APP's.
- "Show by currency" totals (ACCT's) read the same rates; not restated here.
- A rates sync conflict as the user sees it in the sync result (a TASKS follow-up says machine-written rate rows should not count as conflicts) is SYNC's; RATES-04.5 says only which side wins.
