# Currencies, rates and money: stories

Prefix: RATES
Mined: 2026-12-09 at commit a5e2a9e from the docs; compared with the tests and the code on 2026-12-10 (docs/stories/coverage/rates.md). Rules sourced to the app say so in Source.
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
- **RATES-01.4** (screen) The base currency field refuses an empty or whitespace-only code ("Enter a currency code, e.g. EUR or BTC.") and a code with any space ("A currency code has no spaces."); anything else is trimmed and upper-cased and taken as a custom code.
  Example: The user types "euro": it is taken as EURO; "E1" is taken as E1; "EU R" is refused.
  Source: TASKS Done "Base currency setting" (`currencyCodeError`, `normaliseCurrencyCode` named, rules not given). app (2026-12-10): `src/format/currency.ts:242-254`.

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
- **RATES-02.4** (calc) An exact amount never shows fewer significant decimals than it is stored with, and never fewer than its currency's minimum: trailing zeros beyond the currency's minimum are dropped.
  Example: 12.345 EUR stored with three decimals is `12.345€`; 12.5 EUR is `12.50€`; 12.500 EUR stored with three decimals is `12.50€`; 10.00 JPY is `¥10`; an amount of HUF, whose minimum is 0 decimals, shows no decimal digits.
  Source: CLAUDE.md "Money" ("never fewer decimals than stored"); transactions-list-design §14 (7D seed: HUF, COP, IDR, PKR have 0 decimals; 7E exact amounts from a decimal string). app (2026-12-10): `src/format/currency.ts:190`, pinned by `src/format/__tests__/currency.spec.ts` › "keeps every stored decimal, but drops none the currency has none of"; "never fewer decimals than stored" holds for significant digits only.
- **RATES-02.5** (calc) BTC is written in the unit its size suits: whole BTC, mBTC or sat.
  Example: 1.50 BTC is `1.50 BTC`; 0.001 BTC is `1 mBTC`; 0.000001 BTC is `100 sat`.
  Source: TASKS Done "Currency formats (Pavel, 2026-10-30)" (units picked by size); transactions-list-design §14 (7D).
- **RATES-02.6** (calc) A currency with no format of its own is written before the digits, with its code as the symbol and a space; every ISO code the build knew on 2026-10-30 and BTC have their own. A code that a later browser adds falls back to the default until a new seed is shipped.
  Example: a custom currency DEMO is `DEMO 12.00`; USDT is `USDT 0.50`.
  Source: TASKS Done "Currency formats (Pavel, 2026-10-30)" (`'*'` default, `DEMO 12.00`); transactions-list-design §14 (7D: USDT reads `USDT 0.50`; "The seed covers the ISO codes the build's Intl knew").
- **RATES-02.7** (calc) A converted (≈) amount in a base unit shows exactly the format's decimals; one in a sub-unit shows at least three significant digits; a sub-unit amount that rounds up to one of the next larger unit is written in that unit.
  Example: ≈ 23.40€ stays two decimals; 0.99999 BTC approximated is `≈ 1.00 BTC`, not 1,000 mBTC; 1.23 mBTC is `≈ 1.23 mBTC`.
  Source: transactions-list-design §14 "Other rulings taken during the run" (Approximations in the base unit).
- **RATES-02.8** (calc) A sub-unit approximation shows at least three significant digits (decimals = max(0, 3 − integer digits), never finer than the row's smallest unit); a sub-unit is used only when the shifted value is 1 or more, so a value below 1 of the smallest unit is written in the next unit down.
  Example: ≈ 123.456 mBTC reads ≈ 123 mBTC; ≈ 1.2345 mBTC reads ≈ 1.23 mBTC; 0.0001234 BTC is written as 12,340 sat.
  Source: transactions-list-design §14 "Other rulings taken during the run" (7F: `max(0, 3 − integer digits)`). app (2026-12-10): fixed, `src/format/currency.ts:212-240`.
- **RATES-02.9** (calc) [retired 2026-12-13: replaced by RATES-02.12; a minus in front of a zero reads as a loss of nothing (MTKR-164)] A tiny negative approximation that rounds to zero keeps its minus (Intl writes -0.00 and the formatter turns the sign into U+2212).
  Example: An approximation of −0.002 EUR is shown as `−0.00€`.
  Source: transactions-list-design §14 "Limits found" and 7E; TASKS To Do "CRUD UI". app (2026-12-10): `src/format/currency.ts:166-171,217`.
- **RATES-02.12** (calc) A converted (≈) amount that rounds to zero is written without a minus, in the base unit and in a sub-unit alike; one that still shows a nonzero digit keeps its minus.
  Example: An approximation of −0.002 EUR reads `0.00€`, and −0.0000000001 BTC reads `0 sat`; −0.006 EUR reads `−0.01€`.
  Source: MTKR-164 (Pavel, 2026-12-13: "Let's go with (a) for now": sub-unit decimals stay at RATES-02.8's cap). app: `src/format/currency.ts` `formatApprox`.
- **RATES-02.13** (screen) An amount drawn red when negative is red only while its shown digits are not all zero: a converted (≈) amount that rounds to zero is written without a minus (RATES-02.12) and is drawn in the neutral colour; a bound (≥ or ≤) that rounds to zero reads `≤ 0.00€`, with no minus and no flipped relation.
  Example: An approximation of −0.002 EUR reads `0.00€` in the normal colour, and with a missing rate `≤ 0.00€`; −0.006 EUR reads `−0.01€` in red.
  Source: MTKR-292. app: `src/components/MoneyText.vue`, `boundedParts` in `src/format/bound.ts`, `roundsToZero` in `src/format/currency.ts`.
- **RATES-02.10** (sync) The currency formats sync like any other table: every device starts with the same seed, which never conflicts, and a deleted format row falls back to the default one. Devices reload their formats after "Sync now".
  Example: a format changed on the laptop (no screen offers this yet) shows on the phone after the phone's "Sync now"; two fresh devices syncing for the first time report no conflict on any format.
  Source: TASKS Done "Currency formats (Pavel, 2026-10-30)"; CLAUDE.md "Sync tables" (`currency_formats`).
- **RATES-02.11** (screen) The currency picker's suggestions and the account dialog's locked currency show the symbol of the currency's row in the currency formats, edited ones included, not the browser's; a currency whose symbol is its code shows none.
  Example: with the EUR row's symbol changed to `E!`, the picker lists EUR with `E!` and the account dialog of a EUR account shows `E!`; CHF, whose row symbol is its code, shows no symbol.
  Source: MTKR-121 (from TASKS To Do "Currency formats").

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

## RATES-04 Get rates from where they come from
The user wants rates to appear by themselves, from authoritative sources, and to improve when a better source has them.
Where: the Accounts page ("Refresh rates"), and in the background everywhere

- **RATES-04.1** (data) The central banks come from one public rates repo, one source per bank: the European (EUR), Georgian (GEL), Kazakh (KZT), Armenian (AMD) and Russian (RUB) banks, on one level above fawazahmed0. fawazahmed0 answers for codes no bank has, crypto among them, and only from its EUR file as direct; its other bases are crosses.
  Example: EUR → KZT today comes from the Kazakh bank; BTC → EUR, which no bank quotes, comes from fawazahmed0.
  Source: exchange-rates-decisions "Providers and priority", "Rates repo contract (v1)"; TASKS Done "Exchange rates — phase 2 (app side)".
- **RATES-04.2** (calc) When two banks of the same level quote the same pair directly, the direct rate with the newest date is stored; on the same date, the provider that comes first in the app's provider list wins.
  Example: on 2026-10-20 the Armenian bank gives AMD/KZT = 1.256 and the Kazakh bank, quoting KZT per AMD, works out to 1.254; the row stores the one of the provider listed first in `src/money/providers.ts`; if one of them dated 2026-10-21, that newer one would be stored.
  Source: exchange-rates-decisions "Resolving a rate" 2.1 (comes closest). App today (2026-12-10): the direct rate with the newest date wins; on the same date the provider that comes first in the app's provider list wins (`edgesOf` keeps the first edge per direction), `src/money/resolveRate.ts:37-62`; `src/money/providers.ts:62`. Claude's call 2026-12-10: keep as the app does it. app (2026-12-10): `src/money/resolveRate.ts:37-62`; `src/money/providers.ts:62`.
- **RATES-04.3** (calc) [retired 2026-12-15: replaced by RATES-04.14; the rates repo's history starts on 2022-01-01, not 2019-12-24 (MTKR-275)] Banks have no rates before 2019-12-24 and fawazahmed0 none before 2024-03-02; a day the repo has no file for (not found) is nothing found.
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
- **RATES-04.8** (data) [retired 2026-12-12: replaced by RATES-04.10; a later bank publication does not show that the day's own file was read, and every start-up refresh downloads each bank's newest file, so the days missed offline kept an older day's rate (MTKR-269)] A rate taken from an earlier day because its own day had no publication (a fallback) stays open to improvement until the library holds a top-level (central bank) publication dated on or after its day: a day whose own file was never fetched is fetched and replaced, while a weekend day that a later bank publication shows the bank skipped is final once the day has settled (before yesterday).
  Example: the 20 Oct rate came from the bank's 18 Oct row and the library holds no bank row from 20 Oct on: a later look for 20 Oct fetches the file and takes the 20 Oct rate. When the library holds the bank's 23 Oct row, the 20 Oct rate stays.
  Source: MTKR-146.
- **RATES-04.9** (data) "Refresh rates" does not download a source's file for yesterday (or another recent day) when the source's newest file, fetched that device day, holds a publication dated on or before that day: the day's file would only repeat that publication, which the library now has (a day the bank skipped). It still downloads the file when the newest file's publication is dated after the day.
  Example: today is Sunday 25 Oct and the bank last published on Friday 23 Oct: "Refresh rates" fetches the bank's newest file and not its file for Saturday 24 Oct; had the bank published on the 25th, Saturday's file is fetched, as it may hold a publication of the 24th.
  Source: MTKR-152.
- **RATES-04.10** (data) [retired 2026-12-12: replaced by RATES-04.12; it called a day settled "before yesterday" by the device's date, which a device at UTC+11 to +14 reaches a day before UTC, while the rates repo publishes by UTC and a bank's rate can arrive about 38 h after the day's 00:00 UTC (MTKR-269)] A rate taken from an earlier day's publication (a fallback) stays open to improvement while a central bank's file of its day is not held: a publication of its own day already in the library replaces it, and a day file never read (offline, a failed download, never asked) is downloaded. A day file read once its day has settled (before yesterday), or a year file holding a later publication, is held: it is never downloaded again, in any later session either, and the fallback it confirms stays.
  Example: offline from Sunday 11 to Thursday 15 Oct, each day's EUR/USD takes Friday 9 Oct's rate. On Friday 16 Oct the app starts online: the start-up refresh downloads the bank's files of 10 to 14 Oct once each; 12 to 15 Oct take their own rates, while Saturday 10 and Sunday 11 Oct keep Friday's, which their files repeat; on Monday none of those files is downloaded again. A Wednesday rate taken in the morning from Tuesday's publication takes Wednesday's own rate at the next refresh once the library holds it.
  Source: MTKR-269; exchange-rates-decisions "Keeping applied rates current" (final only when a direct rate from the top level for its date).
- **RATES-04.12** (data) A rate taken from an earlier day's publication (a fallback) stays open to improvement while a central bank's file of its day is not held (RATES-04.10's rule, with "settled" measured in UTC): a day file read once its day has settled, that is, once the day is at least 2 full UTC days before the current UTC date (never by the device's date), or a year file holding a later publication, is held: it is never downloaded again, in any later session either, and the fallback it confirms stays. A day file read earlier is not held and is downloaded again by a later read, which replaces the fallback with the bank's own rate. A transaction's own day stays the place's local day; only this question uses UTC, because the rates repo publishes by UTC (cron at 06:00 and 18:00 UTC, often hours late) and a bank's rate for a day can arrive about 38 h after that day's 00:00 UTC.
  Example: a device at UTC+14 is on Saturday 24 Oct, 01:00 local, while it is still Friday 23 Oct, 11:00 UTC. It reads the bank's file of Thursday 22 Oct, which does not hold the bank's Thursday rate yet (it repeats Wednesday's): the day is not recorded as final, because 22 Oct is not 2 UTC days before 23 Oct. When the bank's Thursday rate has arrived, the next read of that day's file replaces Wednesday's rate with it; from 24 Oct UTC on, a file read for 22 Oct is final.
  Source: MTKR-269 (the review of 2026-12-12: the repo's publication lag against a device ahead of UTC).
- **RATES-04.11** (data) A rate found from an earlier day's publication while a file of its day, at its level or a level above, is still unread (not downloaded yet, or the download failed) never replaces a stored rate of a later day, even a lower level's; once the day's files are read, the first level that answers wins (RATES-03.2).
  Example: on 2 Sep the rates repo was unreachable and fawazahmed0 gave EUR/USD = 1.25 of 2 Sep; later the bank's 31 Aug file arrives with 1.10. A refresh, or a look while the repo still fails, keeps 1.25; once the bank's 2 Sep file downloads, 2 Sep takes the bank's own 1.24.
  Source: MTKR-269 (the review of 2026-12-12 found the refresh writing the bank's older rate and keeping it).
- **RATES-04.13** (data) A central bank counts only while the rates repo still updates it: while the current UTC date is at most 2 days after the bank's last update there (`last_date` in the bank's `meta.json`, the UTC day of the repo's last run for it, which moves on weekends and holidays too). From 3 days on, the bank gives nothing for the days after its last update: those days are answered by the other banks, then by fawazahmed0 (RATES-03.2), while the days up to its last update keep the bank's rates, and a day that already holds the bank's rate keeps it (RATES-04.4). A bank that counts keeps its newest publication up to 7 days back (RATES-03.5). Only the UTC date is compared, never the device's. The app reads each bank's `meta.json` once per UTC day and again at every "Refresh rates", and judges it against the current UTC date each time, so a session left open past midnight sees a bank die or revive; a bank judged dead is not asked for its newest file; while it cannot be read, the bank counts as before. A bank the repo updates again gives the days after its old last update the bank's own rates.
  Example: on Friday 30 Oct (UTC) the European bank's last update was Monday 26 Oct: a EUR/USD of 27 Oct takes the cross of the other central banks' rates of 27 Oct (RATES-03.2), and fawazahmed0's only when they give none, instead of the bank's of 26 Oct, and 26 Oct keeps the bank's own rate; had its last update been 28 Oct, 29 Oct would take the bank's 28 Oct rate. Over a holiday the bank's newest rate is 4 days old while its last update is today: that rate is used. A device at UTC+14 on Saturday 24 Oct, still Friday 23 Oct in UTC, keeps a bank last updated on Wednesday 21 Oct. When the repo updates the bank again on 31 Oct, 27 Oct takes the bank's own rate.
  Source: MTKR-273 (Pavel, 2026-12-12: "if https://github.com/xobotun/exchange-rates still updates and has the direct rate data, use it"; the rates research of 2026-12-12 on what `last_date` means).

- **RATES-04.14** (calc) A central bank has no rates before the `first_date` of its own `meta.json` in the rates repo (2022-01-01 for every bank on 2026-12-15; the same 2022-01-01 stands when the meta.json cannot be read or names none) and fawazahmed0 none before 2024-03-02. The app asks for no file of a day or year before the bank's start, so a backfill of earlier years in the repo is used without a change of the app, and a day the repo has no file for (not found) is nothing found. A day file of a day after the start can still hold an earlier publication (the file repeats the newest earlier one), so the days just before the start may resolve once the start's own file has been read.
  Example: a transaction dated 2021-06-01 gets no bank rate and nothing is downloaded for it; with fawazahmed0 starting later, its pair shows "no rate" and a total over that day is a bound (RATES-07.4). A transaction of 2022-01-03 asks the banks. Had the repo backfilled from 2020-03-01, a transaction of 2020-03-02 would ask them.
  Source: MTKR-275 (the rates research of 2026-12-12; every bank's `meta.json` says `first_date` 2022-01-01 and the 2019 to 2021 year files answer 404; review of 2026-12-15).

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
- **RATES-06.3** (calc) A converted amount is rounded by Intl's default mode, half away from zero, so an exact half-cent rounds up in size.
  Example: 0.25 GEL at 1 EUR = 2.00 GEL is exactly 0.125 EUR; the ≈ line reads 0.13€.
  Source: CLAUDE.md "Money" (converted amounts are approximations; no rounding rule given). app (2026-12-10): `src/format/currency.ts:160-177`.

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
  Source: exchange-rates-decisions "What rates are for" 2; TASKS To Do "Exchange rates" (Reports), "Budgets (next)" (aggregation). See also TZ-08.3 for a day after today.
- **RATES-07.4** (calc) When a pair has no rate, the total adds up what has one, names each missing pair ("no AED → EUR rate"), and shows a bound: a lower bound when every left-out amount is of one kind (all spending, or all non-negative balances), the other bound for the opposite, and no amount when they differ in sign. Where the ≥ or ≤ is written follows the "Partly-known totals" setting (CONF); the accounts page's version is ACCT-01.5, the day headers' is TXLIST's.
  Example: a day with 10.00 € spent in EUR and one row in AED with no rate: the header says spent is at least 10.00 €, written `≥ −10.00€` by default, `≤ −10.00€` in the mathematically exact style and `−≥10.00€` after the minus, with "no AED → EUR rate" beside it.
  Source: TASKS Done "Account balances (cache)", "Base currency setting" (Partly-known totals); transactions-list-design §14 (7C).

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
- **RATES-08.4** (screen) A pair that failed to download, or that still has no rate of its day, is tried again when the browser comes back online, on the Transactions list's day headers as on the Accounts page (the rates store forgets failures on the online event, `useDayRates` forgets its unresolved pairs and asks them again; the service also retries after 5 minutes). A pair that holds its day's rate, stored on an earlier visit or just now, is not asked again, and a closed page stops listening.
  Example: Online again after a failed fetch: a Transactions day header saying "no KZT → EUR rate" asks again and fixes itself, without reopening the page.
  Source: TASKS Done "Follow-ups from the TASKS review (2026-10-28)", Rates; TASKS To Do "CRUD UI" (Follow-ups from the list's build); stories-build-design §2.3 (2026-12-10). app (2026-12-10): `src/views/useDayRates.ts:107-116`; `src/stores/rates.ts:76-89`; `src/components/transactions/rowShared.ts:128-142`.
- **RATES-08.5** (data) [retired 2026-12-12: replaced by RATES-08.9; a source's rows of the days before do not show that its file of the day was read, so a single failed weekday file was never asked again (MTKR-250, MTKR-269)] A day's pair that found nothing is asked for again by "Refresh rates", even when its day is settled, when the device's library holds nothing of some source around that day (within the look-back window): its download failed or never ran, also in an earlier session (the failed download itself waits the 5 minutes of RATES-08.2). A source that published nothing that day still has rows of the days before, so that gap is not asked again.
  Example: a phone offline on 20 Oct wrote "no rate" for a transaction of that day; started online the next day, "Refresh rates" fetches the file and the pair gets its rate.
  Source: MTKR-153.
- **RATES-08.6** (screen) On the Transactions list a pair that has only an earlier day's rate is asked again once per visit when the browser comes back online (RATES-08.4); an ask that threw does not spend that one ask, so a pair that failed and then answered with only an earlier day's rate is asked once more on the next online event.
  Example: a day header's EUR to USD ask fails, fails again on the first online event, and is answered with the previous day's rate on the second; the third online event asks once more, the fourth does not.
  Source: MTKR-216.
- **RATES-08.7** (data) The work in flight for a day's pair is shared only between runs of the same kind: a run that may download never joins a library-only run already in flight (which would not fetch what it wanted), while runs of the same kind still share one.
  Example: "Refresh rates" is checking a settled day's gap from the library alone while the Transactions list asks for that day's rate; the list's request still downloads the file instead of waiting for the library-only answer.
  Source: MTKR-154.

- **RATES-08.8** (data) [retired 2026-12-12: replaced by RATES-08.10; resolving every older row again at each refresh grew with the history, about 5,800 database statements per refresh over three years of three pairs (MTKR-269)] "Refresh rates" also resolves again the automatic rows older than 8 days that are not final (RATES-04.8), from the device's library alone and without downloading their days: a bank added later, or older data backfilled, may now have a better rate for them. A final row and a manual row are left alone, and only converted totals change, never stored amounts or balances.
  Example: a rate of 1 September came from the aggregator; the year file of the bank is downloaded later and holds that day, so after "Refresh rates" the day uses the bank's rate.
  Source: MTKR-127.
- **RATES-08.9** (data) "Refresh rates", the one at start included, resolves again every rate of the last 8 days that is not final, downloading the files of those days the library does not hold (RATES-04.10): a download that failed or never ran (offline, an earlier session) is tried again, also when the source has rows of the days before; a file already held is not.
  Example: a phone offline on 20 Oct wrote "no rate" for a transaction of that day; started online the next day, "Refresh rates" fetches the 20 Oct files and the pair gets its rate. A bank's 22 Oct file that failed while its 21 Oct row is in the library is fetched at the next refresh; the 19 Oct file, read on the 22nd, is not fetched again.
  Source: MTKR-269; MTKR-250.
- **RATES-08.10** (data) "Refresh rates" resolves again, from the device's library alone and without downloading their days, only the rates older than 8 days that are not final and whose look-back window holds a publication the library stored or changed since the last refresh; it reads no other older rate, so a refresh does the same work over three years of history as over one. A final rate and a manual rate are left alone, and only converted totals change, never stored amounts or balances.
  Example: a rate of 1 September came from the aggregator; the bank's year file is downloaded later and holds that day, so after the next "Refresh rates" the day uses the bank's rate. A refresh after which the library holds nothing new reads none of the older rates.
  Source: MTKR-269.
- **RATES-08.11** (screen) On the Transactions list an ask whose download failed, or that ran offline, counts as failed like one that threw (RATES-08.6): the pair is asked again on the next online event, also when a rate taken from an earlier day's publication was stored for the day meanwhile, and that ask does not spend the visit's one ask.
  Example: the list shows 20 Oct while the rates repo is unreachable; the first online event comes before the connection works and the download fails again; on the next online event the list asks once more and 20 Oct takes its own rate.
  Source: MTKR-269 (MTKR-216 covered only an ask that threw).

- **RATES-08.12** (screen) On the Transactions list a new visit to a day (the day left the list and is shown again, after a filter or a page change took its rows away; or the device's day changed, for every day shown) asks again for each pair that holds only an earlier day's rate, once more (RATES-08.6): the day's stored rates are read again (another writer may have stored its own rate meanwhile), and a day not yet settled (RATES-04.12) has its files downloaded again although this session read them, at most once per file every 5 minutes. A settled day keeps what was read. A pair that holds its own day's rate is not asked, and the same days shown again by a redraw ask nothing.
  Example: 20 Oct shows the 19 Oct rate because its own file was not published yet; the file appears; the user filters 20 Oct out and removes the filter (6 minutes later): the list downloads the file again and 20 Oct takes its own rate; doing it again at once downloads nothing. Redrawing the list asks nothing. At midnight the day that was "today" and was asked as the repo's newest file is asked again as a dated file.
  Source: MTKR-249 (left over from MTKR-216; review of 2026-12-15).

## Decided, not built yet

- A Settings page to edit currency formats (symbol, placement, decimals, units); until then the formats are only changed through the store. Source: TASKS Done "Currency formats (Pavel, 2026-10-30)" ("no UI"); TASKS To Do "Currency formats".
- A screen for manual rates and a review list of the pairs that have no direct rate (a cross rate, or no rate). Source: exchange-rates-decisions "Phases" 4; TASKS To Do "Exchange rates" 4.
- openexchangerates as a source (App ID per device, last level). Source: exchange-rates-decisions "Providers and priority", "Phases" 3; TASKS To Do "Exchange rates" 3 ("not a priority yet").
- A transfer between two currencies that are both not the base converts both sides to the base at that day's rate and calculates in the base. Source: TASKS To Do "Exchange rates" (decided 2026-10-28; with the reports).

## Declined or undecided

- Whether reports show the gap between the two converted sides of a transfer (what the exchange cost): left to the reports design. Source: TASKS To Do "Exchange rates".
- Google Sheets `GOOGLEFINANCE` as a source, and the Czech and Polish central banks for a direct CZK/PLN: named as optional, not chosen. Source: exchange-rates-decisions "Sources", "Phases" 5; TASKS To Do "Exchange rates" 5.
- Big crypto amounts: amounts are numbers for now (fiat only); what happens to large crypto amounts is a later decision. Source: CLAUDE.md "Money" paragraph.
- Whether the effective rate of a transaction and its gap to the market ("+1.8% over market") is shown: an optional extra, left to the transactions UI. Source: exchange-rates-decisions "Transactions".

## Gaps and conflicts


## Boundary notes

