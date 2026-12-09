# Money Tracker: Import — design

**Status:** design, 2026-11-28; revised 2026-11-29 with Pavel's two review rounds (the Q&A record [2026-11-28-import-decisions.md](2026-11-28-import-decisions.md): "Review page, round 1" and "Context page, round 2"). Pavel's words there are the source for everything marked "Pavel".
**Scope of this design:** the shared import core and its first source, Revolut (CSV, PDF and the savings statements). The other sources are sketched in §15 and get a design of their own when their turn comes.
**UI mockup:** [2026-11-28-import-mockup.html](2026-11-28-import-mockup.html). Where the mockup settled a behaviour the first draft left open, this document follows it. **Pavel's answers of 2026-11-29 override the mockup on:** the words (Adds to your row, Two separate transactions, Ignore, and "Default:" in place of "If ticked:"), outlined secondary buttons, no clickable chips in a row, the dialog's Save now, no fallback category in Import all as is, pocket balance checks per format. The mockup file is not edited.
**Labels.** "Pavel, 2026-11-29" marks what he decided; "round 1" is the review page, "round 2" the context page, both 2026-11-29. Claude's calls say whether Pavel confirmed them and in which round (§17). The only call still waiting for an answer is the zone from a row's coordinates (§11.4), asked in chat.

Claims about the bank files come from an analysis of Pavel's real statements (personal and joint Revolut accounts, a Revolut savings statement, an idbank AMD card, a 2022 Bank CenterCredit KZT card). They are marked **[checked]** (seen in the data) or **[inferred]** (a reading of the evidence). The files themselves are git-ignored and never quoted here; every example line in this document is made up.

---

## 1. Intent and why

Pavel wants a page that brings transactions in, one or many, instead of typing them. In his words: "I want to add a new page into the app, that will allow importing new transactions – one or many."

Two facts drive the design:

- **The same payment arrives more than once.** Pavel types some payments at the till, will scan supermarket receipts, imports the bank statement a month later, and keeps tracking in another app "until I'm ready to import all stuff into here". So one real payment can reach the app from a typed row, a receipt, a statement line and the other app's history, in any order. Every import mode must therefore recognise what is already there.
- **How much is already there varies.** Some months Pavel types almost everything, some months almost nothing (Round 1.2: "Varies by month"). So the first version must both guess what new lines are and pair lines with rows already in the app.

**Who uses it.** Pavel, mostly on the PC (statement files live there). The household's devices share the data through sync, so what one device imports and learns reaches the others.

**Priority order** (Pavel):
1. Revolut: the CSV, the PDF and the savings statements, each alone or together. Pavel: "For Revolut, it'll be pdf and csv."; "Let's implement the version that could survive only one source of data from the very start, not someday later."; "I plan for Revolut import to attach all pdfs I have, so the importer will have all data."
2. The bcc.kz and idbank PDFs.
3. The other app's history and receipt photos: both needed, order open ("What I wasn't sure is the order, whether other apps or cheques (not screenshots) is more important. Both are needed.").
4. Pasted screenshots of a bank app's transaction list ("Let's have "accept screenshots in a simple copy-paste" way too, later down the line.").
5. Revolut's open banking API, later (Pavel, 2026-11-29: "We need to be able to connect to Revolut's openbanking api.").

Push notifications stay a separate TASKS item.

---

## 2. Goals, non-goals, anti-goals

**Goals**
- Drop one file or several files at once (Pavel: "please allow for only one file to be uploaded – but also allow to upload many"), and get every line reviewed in one table before anything is saved.
- Every source imports on its own, and sources of one account that overlap recognise each other (Pavel: "the two overlapping exports are there to double-check data or to augment it, not to be added twice").
- Re-importing an overlapping statement adds nothing.
- A statement line that is the same payment as a row already in the app adds its data to that row instead of creating a second one, and only adds what the row lacks (and a more precise time, §9.3).
- The app guesses what each new line is (merchant, categories, account, the other side of a transfer) from what Pavel decided before, and the guesses improve as he imports and edits.
- Years of history can go in without days of checking: "import it all as is, I cannot spend days on checking stuff".
- Every decision the import makes or Pavel takes is kept, so the matching can be tuned later (Pavel: "please make sure that we have a way to look back in time and see which decisions were correct, and which were not").

**Non-goals (now)**
- No AI reading of any file. Pavel: "Not multimodal-AI-imported, not yet." Receipts and screenshots come later and will need it.
- No open banking yet; it is a later mode (§15).
- No masking of personal data in the stored raw lines. Pavel: "do not mask data – I'll keep my repo private."
- No summing of small lines. One statement line is one transaction (Pavel: "One entry in a report must match to one transaction exactly."). Showing many small like rows as one per week or month is a display option for later, in TASKS under "Aggregation & reporting".
- No screen for analysing the decision log; the data is collected now.

**Anti-goals: the import has failed if…**
- A wrong pair silently loses a real transaction (two different payments merged into one).
- A re-import, or the second of two files, adds duplicates.
- A guess is shown as if it were a fact.
- An incomplete transaction is created without Pavel asking for it (Pavel: "I want only valid transactions to be created via "Import all as is"").
- Years of history can only go in line by line.

---

## 3. Constraints

- **No server.** The app is a static PWA on GitHub Pages, offline-first. Files are read in the browser. PapaParse is already a dependency; pdf.js (`pdfjs-dist`) is new, and must work offline like the rest of the app (§12).
- **Migrations are edited in place while nothing is live** (CLAUDE.md's development clause; Pavel, 2026-11-29: "A correction on DB migrations: since there is nothing live yet, we can change the existing migrations, that's not a problem yet."). The two new columns on existing tables go into the migration that creates those tables, `002_domain_schema.ts` (§6.6); the import's new synced tables go into one new migration after corrections' `009_balance_corrections.ts`, that is 010 (the review's staging tables are in a second database of their own, §6.3). After a migration is edited in place, the local IndexedDB (and the Playwright browser's `moneytracker` database) and any test remote are reset.
- **SQLite conventions (CLAUDE.md).** Columns use the five affinity types; instants are `_utc` text; civil moments are `_local` + `_zone` pairs; money is a `_value` / `_scale` / `_currency` triplet; JSON columns are `TEXT … CHECK (json_valid(col))`; flags are `INTEGER NOT NULL DEFAULT 0 CHECK (col IN (0, 1))`; every synced table has `created_at_utc`, `updated_at_utc`, `deleted_at_utc` and is listed in `SYNC_TABLES` (`src/sync/syncTables.ts`, parents before children) and described in `SYNC_COLUMNS` (`src/sync/syncColumns.ts`). Rows two devices may create for the same natural key take `nameBasedId(...)` (`src/db/uuid.ts`, UUIDv5); the transactions an import creates take a deterministic id that is time-ordered as well (§6.5). Migrations go into `ALL_MIGRATIONS` (`src/db/migrations/index.ts`). A database transaction (`db.transaction`) holds the lock for its whole body, so bodies stay short and never await network work.
- **`transactions.description__auto`** exists (migration 002): a JSON object, NULL for rows typed by hand. The dialog shows it read-only through `autoNoteText` (`src/transactions/autoNote.ts`), whose wording of the import's summary keys (`autoSummary`, `src/import/autoSummary.ts`; §6.4) it holds.
- **Caches on every transaction write.** `TransactionsRepository.create` and `update` rebuild the touched accounts' balances (`recalculateBalances(db, accountIds)`, `src/db/balances.ts`) inside the write's database transaction, and the budgets store's counter (`setBudgetCounter`) writes the row's `budget_counts` there too. `create` takes its id from `newId()` (UUIDv7); it has no bulk path. (2026-11-29: the import's Task 7 added one, `TransactionsRepository.writeBatch`: a batch in one database transaction, writes with the ids given (a `create` on a deleted id revives that row), each touched account's balance rebuilt once, and each written id's `budget_counts` row through the counter.)
- **Bulk inserts are slow on the persisted database:** TASKS (Performance) measured about 6× slower inserts with the wider indexes (60k rows: 2.5 s → about 16 s).
- **Transaction rules** (`src/db/repositories/transactionRules.ts`): at least one category part; each side's parts add up exactly to that side's amount.

---

## 4. Approaches

Three ways to build the core were laid out (decisions, Round 8).

1. **Code parsers per format, plus a synced table of every statement line ever seen.** Each format has a parser in the app; the table records each line's key, its raw data and what became of it. *Trade-offs:* offline, free and deterministic (the same file always gives the same lines and keys); each new bank costs a parser, and a bank that changes its layout breaks its parser until fixed. **Picked.** Pavel: "This looks it'll result in a cleaner approach to storing data."
2. **The same parsers, with the line keys kept inside each transaction's raw-import field.** *Trade-offs:* no new table, but ignored lines and lines whose transaction was deleted have nowhere to live, and a transaction with several sources gets messy; half of the table in option 1 gets built anyway.
3. **AI reads every file.** *Trade-offs:* one path for any bank, screenshots and receipts; but it needs a network, a key and money per import, sends whole statements to a provider, can misread an amount among hundreds, and can read the same line differently on two runs, so line keys stop matching and re-imports add duplicates. Out for now (Pavel: "Not multimodal-AI-imported, not yet.").

---

## 5. The flow

1. **Drop.** Pavel drops one or several files onto the Import page, or clicks the drop zone and picks several in the file dialog, or, on an Android phone, sends them to the app from another app ("Send to", §12.1).
2. **Detect.** Each file's format is recognised from its content (the Revolut CSV header row; the Revolut PDF's and the savings statement's titles and section headings). An unrecognised file is listed as such and not read.
3. **Parse.** Each parser turns its file into lines of one common shape: source, account hints, the moment (with or without a time of day, and in which zone), the account-side amount, the purchase-side amount and currency when known, fee, balance, line type, state, the bank's text, and the raw fields as the file gave them. PDF parsers read dates and numbers through one shared module (§7.4), and every parser reports what it knows about its account to one shared ranking (§11.2).
4. **Hold on this device.** The parsed lines and Pavel's review choices are kept in device-local storage (a second SQLite database on the device, §6.3), never synced or uploaded, so a reload or a closed tab keeps the review. Nothing is written to synced tables yet.
5. **Classify.** Each line is looked up in the table of lines (seen before, through its own key or through a bridge to another source of the same account? pending and now completed?), then own transfers are paired, then the rest is matched against transactions already in the app (§8). Each line ends in a state (§9).
6. **Guess.** Lines that will create or change a transaction get their merchant, categories, account and other side from the rules and the memory (§10), shown as derived. A line that still lacks something a transaction needs is incomplete (§9.2).
7. **Review.** Pavel checks, edits, ticks and imports (§12).
8. **Import.** The chosen lines create transactions or add to existing ones, and every line decided on is recorded in the table of lines, with what the app proposed and what was chosen (§6.1). Lines not imported stay staged on the device. The files themselves stay on the device, marked imported, until Pavel removes them (§12.1).

---

## 6. Data model

Names are proposals; the builder may rename them.

### 6.1 The table of lines: `import_lines` (synced)

One row per statement line ever seen and decided on. It is bookkeeping: the Import page reads it, and the memory (§10) reads it; it is not shown as a page.

| Column | Meaning |
|---|---|
| `id TEXT PRIMARY KEY` | `nameBasedId('import_line', source, account_id, line_key, occurrence)`: every device computes the same id for the same line, so two devices recording it merge into one row. |
| `source TEXT NOT NULL` | The format: `revolut-csv`, `revolut-pdf`, `revolut-savings-pdf`; later `idbank-pdf`, `bcc-pdf`, an open-banking source, … |
| `account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT` | The app account the line belongs to (for a Revolut pocket line, that pocket's account). |
| `line_key TEXT NOT NULL` | The format's key (§7), as canonical text. |
| `occurrence INTEGER NOT NULL CHECK (occurrence >= 1)` | 1, 2, … among lines with the same key (identical twins). |
| `line_at_utc TEXT NOT NULL` | The line's bank moment, an ISO 8601 UTC instant. |
| `state TEXT NOT NULL CHECK (state IN ('imported','joined','skipped','pending','replaced'))` | Internal names; the screen uses other words (§9.1). `imported`: created a transaction. `joined`: added to a transaction that was already there. `skipped`: Pavel ignored it. `pending`: created a transaction from a pending line, to be updated by its completed line. `replaced`: a pending line whose completed line has arrived and is recorded as a row of its own (§9.4). Two table checks hold the states to their columns: a line is `skipped` exactly when it has no `transaction_id`, and `replaced` exactly when it has a `replaced_by`. |
| `replaced_by TEXT REFERENCES import_lines(id) ON DELETE RESTRICT` | For a `replaced` row, the row of the completed line that replaced it; NULL otherwise. The table references itself, like `tags`; the builder checks that the sync merge's deferred foreign-key checks (added for `tags`) cover it. |
| `transaction_id TEXT REFERENCES transactions(id) ON DELETE RESTRICT` | The transaction it created or added to; NULL when ignored. Several lines may point to one transaction (a typed row, its receipt and its statement line; a CSV line and its PDF line; the two legs of an own transfer). |
| `text_match TEXT NOT NULL` | The bank's text, normalized for the memory (§10). |
| `kind TEXT NOT NULL` | The line type, normalized across languages (`card_payment`, `card_refund`, `transfer`, `top_up`, `interest`, `atm`, `charge`, …), for the memory's context. |
| `raw TEXT NOT NULL CHECK (json_valid(raw))` | The line as the file gave it, every field, unmasked (Pavel: "do not mask data"). |
| `written TEXT CHECK (json_valid(written))` | The fields of its transaction this line wrote, and their values. "Edited since" compares only these fields (§9.4, §9.7). |
| `decision TEXT CHECK (json_valid(decision))` | The decision log (Pavel, 2026-11-29): what the app proposed (the outcome, each candidate row with its score and reasons, the rule or memory examples behind each guess), what was chosen, by the app or by Pavel, and when. |
| sync columns | `created_at_utc`, `updated_at_utc`, `deleted_at_utc`. |

Indexes: `(source, account_id, line_key)` for the lookup; `(text_match)` for the memory; `(transaction_id)`; `(account_id, line_at_utc)` for an account's lines in a statement's period.

It goes into `SYNC_TABLES` after `transactions`, which it references, and into `SYNC_COLUMNS`. `syncColumns.spec.ts` checks the descriptors against the schema.

**The decision log.** Pavel asked for it twice, and confirmed it in round 2: "Can we store a history of these decisions to make a better UX with heuristics? At least, collect some data for now, so we could decide whether we need heuristics, later." and "I want to adjust these scores at a later time, please make sure that we have a way to look back in time and see which decisions were correct, and which were not." Every recorded line keeps its `decision`, synced with it. A pairing Pavel later undoes (an import's Undo, or a transaction he deletes or splits off) can then be told apart from one he kept, by comparing the log with what the transaction says now. There is no screen for it now; the data is there. A pair Pavel makes by hand ("Pick one of my rows…", §9.3) is recorded as chosen by him, not proposed, which shows where the automatic windows were too narrow.

### 6.2 Rules set by hand: `import_rules` (synced)

Rules Pavel states once, as opposed to examples the memory learns from. They rank above the examples (§10).

- Which app account a source's account, product or pocket is: Revolut `Current` → "Revolut EUR"; a pocket named in Deposit lines → its account.
- Text plus context → merchant, categories, or the other account of a transfer ("Transfer to <someone>" → a category; a payee → one of Pavel's accounts at another bank).
- An identifier → one of Pavel's accounts: a masked card number or an IBAN that a line's text may name ("Transfer to ****1234"), so a transfer between banks can pair on evidence (§8.5). Keeping these in the rules table is Claude's call (sensible).
- Which cash account an ATM withdrawal goes to, per currency.
- Which category fee parts and withheld-tax parts go to.
- A file part to leave out ("Ignore these lines" on the account question).

Shape (migration 010): `id` (name-based: one rule per question), `source` (NULL = any), `account_id REFERENCES accounts(id) ON DELETE RESTRICT` (NULL = any), `pattern TEXT NOT NULL CHECK (json_valid(pattern))` (a file part: source, product, currency and pocket; a normalized text or text prefix, with the line's kind and sign; an identifier; cash in a currency; fees; withheld tax; moves between Pavel's own accounts; an external card), `outcome TEXT NOT NULL CHECK (json_valid(outcome))` (an account, ignore, a merchant, a category, the other account), sync columns. Rules are created by the account question on a first import, the cash-account and fee-category questions, and "Always use this for …" in the dialog; editing and deleting them needs a small list on the Import page. A rule stated twice is one rule: one rule per question, the newer answer replacing the older; only the account of a part of a Revolut file keeps one answer per account, so the personal and the joint account can both have a `Current` (confirmed in round 2).

### 6.3 Staging (device-local)

The review in progress: the files' parsed lines, their classification, Pavel's ticks and edits. It lives on this device only, in a second SQLite database of its own, persisted in IndexedDB next to the app's database (`moneytracker-import`, opened through its own `Database` and so its own wa-sqlite module), so it survives a reload or a closed tab (Pavel: "Yup, please 2a. Maybe a second in-memory sqlite database?" and "it'll be nice to have the data temporarily stored on the device"). It has its own short schema list, not the app's migrations, with four tables: `import_staged_files` (each dropped or received file: its name, format, content hash, the first and last day of its lines, when an Import last read it (empty while it is only in review), the zone its times are read in and where that zone came from, the account question's answers, and the account hints), `import_staged_contents` (each file's bytes, for Download, §12.1, and the dialog's PDF crop, written once when the file is staged), `import_staged_lines` (each parsed line, keyed `<file id>:<position>`, with Pavel's choice for it) and `import_staged_values` (the review's other answers, the rules and tags to make on Import, and the last Import). Since it is not the app's database, nothing in it is ever synced, hashed, merged or written into a SQLite-blob upload (Supabase, S3). The two databases are never ATTACHed: IndexedDB-backed wa-sqlite makes each file atomic on its own, so one transaction cannot span both. An Import writes the app's database first and then takes the committed lines out of staging; if that second step fails, the lines are already recorded, and a repeated Import finds them through their keys as seen before and adds nothing. Dropping more files adds their lines to the same review. A line leaves staging when it is imported (an ignored line stays staged, §9.5); its file stays, marked imported, until Pavel removes it (§12.1). (Note, 2026-12-03, R3: a line ignored by Ignore selected stays staged, unticked, shown under "Seen before" as "Ignored earlier" (§9.5), until an Import or Discard takes it out.) "Discard" clears the rest of the review, with the files no Import has read (§9.5). (2026-11-29: Pavel chose a second on-device database so staged files never leave the device. Later the same day he asked for every kept file to stay downloadable, §12.1; until then only a PDF's bytes were kept, for the crop, and a file left staging with its last line.) (2026-11-29: the bytes moved to their own table so a file's answers do not rewrite its bytes.) (2026-12-01, Task 18's review round 3: each file also keeps the import lines its lines left staging as at an Import, so a pending line still staged from it never pairs with a completed line of its own file, §9.4.) (2026-12-03, Task R2: `import_staged_files` also holds `kept_answers`, a JSON object from a part's key to the answer the part had when an Import took some of the file's lines (other than Pavel's, which stay in `answers`) and where it came from (`KeptPartAnswer`: a rule, the ranking or the line-by-line reading). It is written in the same staging step that takes those lines out, so a failed or refused Import keeps none, and Undo gives the file back the kept answers it had before. A part uses a kept answer only when its own answering (Pavel's answer, a rule, the ranking) gives none, and the page words it as the answer the part had when some of its lines were imported, so the file's remaining lines go to the same accounts and the account question is not asked again.)

### 6.4 `transactions.description__auto`

From now on it holds a short readable summary of what an import read, for the dialog's Auto note and for search: the bank's text and the few fields worth reading (source, original amount and rate, fee, the acceptor and city). It is written when an import creates a transaction, and filled when a line adds to a row whose `description__auto` is still NULL; an existing summary is not overwritten. The full raw lines are in `import_lines.raw`. `autoNote.ts` gets the field wording it is waiting for.

### 6.5 Ids of transactions created by an import

A transaction created from a line takes an id every device computes the same from that line, instead of `newId()`. If two devices import the same file before syncing, both create the same transaction id, and sync merges the two copies into one row instead of leaving duplicates. Pavel: "Will almost never happen, by the way. But it's better to have failsafes." An own transfer made of two lines takes its id from the line with the smaller id, so every device picks the same one.

The id is time-ordered too: it has the shape of a UUIDv7, its 48-bit millisecond time is the line's moment, and its remaining bits come from a name hash of the line, as `nameBasedId('import_transaction', <that line's id>)` gave the whole id before; a helper beside `nameBasedId` in `src/db/uuid.ts` makes it. (2026-11-29: ids are time-ordered as well as deterministic, so the GitHub CSV files, sliced by id order, do not churn after an import.) (2026-12-01, Task 18: that holds for lines newer than every row the app holds, which land in the last file. History imported later lands where its moments fall, before newer rows, and every transactions file after that point shifts once at the next upload; `ROWS_PER_CSV_FILE`'s comment in `src/sync/csvCodec.ts` says the same.)

Consequence: an imported transaction's id carries the moment of its line, not the moment it was created, so it sorts among other ids by that moment. Transactions sort by their moment, and `TRANSACTION_ORDER_BY` uses the id only to break ties among rows at exactly the same moment. The builder checks that nothing else reads a creation time out of a transaction id. (2026-11-29: Task 7's check found one more reader of id order besides the tie-breaks: the GitHub CSV layout, `src/sync/csvCodec.ts` and `GitHubCsvBackend.ts`, puts a table's rows into its files in primary-key order, and random UUIDv5 ids would have rewritten most transaction files after every import; hence the time order above.)

### 6.6 New columns on existing tables (in migration 002)

Both go into `002_domain_schema.ts`, which creates their tables (§3: migrations are edited in place while nothing is live), and both are synced (added to `SYNC_COLUMNS`).

- **Where a transaction's time came from** (Pavel, 2026-11-29: "Maybe we should also track internally if the time was entered by user/by scanning the cheque, or using the `now()` call? Just a flag to the transactions?"). Proposal: `transactions.transaction_at_source TEXT`, NULL = unknown (every row saved before it), else `typed`, `now`, `bank` or `receipt`. The transaction dialog sets it (the time left derived from "now" → `now`; typed → `typed`), and imports set `bank` (later `receipt`). Matching uses it (§8.1) and adding a bank line refines a time by it (§9.3). The column's name and values were Claude's call; Pavel confirmed them in round 2 ("Cool, thanks!"). (2026-12-09, engine call 188; Pavel: "Yes, please. Add this as a checkbox to "create/edit" transaction too.") A fifth value, `date`: a date only, no real time. The time stored is made up: noon local for a new one, or a Revolut CSV line's 00:00 UTC booking moment; it is never shown (rows, dialog subtitles and the review draw the day alone), and matching never measures by it (§8.2). The dialog's "No exact time" box sets it (ticked: noon of the day, `date`; unticked: the time back, `typed`), and an import stamps it on every line with no time of day (`hasTimeOfDay`, `src/import/keys.ts`: a PDF or savings line, or a CSV line booked at 00:00 UTC). Rows sort by moment, then id (`TRANSACTION_ORDER_BY`), so rows with a date only keep one order on every device. Migration 002's CHECK holds all five.
- **Online merchants** (Pavel, 2026-11-29: "Please add a flag to merchants to be an "online location", without a physical coordinates/location.") Confirmed in round 2. Proposal: `merchant_details.is_online INTEGER NOT NULL DEFAULT 0 CHECK (is_online IN (0, 1))`, a checkbox in the Tags page's merchant dialog. An online merchant's lines ignore city signals and never get a place derived (§8.4). A tag merge keeps either side's value, asked like the other `merchant_details` fields.

---

## 7. Line keys and deduplication

**Count, don't test for existence.** For each key, a file brings *n* lines; the table of lines already holds *m* rows with that key for that account; the newest *n − m* lines are new. Identical twins exist in all three banks [checked], so a line is never dropped just because its key is known.

**One statement family per account.** All bank-statement sources of one account (its CSV, its PDF, its savings statements) are one family: a row already claimed by a statement line of that account cannot be claimed by another statement line of it, while a receipt line (a later source) can still add to the same row. Confirmed in round 2, after an example. The one exception is lines Pavel combines by hand (§9.8).

### 7.1 Revolut CSV

- **Columns** [checked]: `Type, Product, Started Date, Completed Date, Description, Amount, Fee, Currency, State, Balance`. No line id, no card, no account identifier.
- **The file's zone** (Claude's call; Pavel agreed on the review page, and time zones are being talked through in chat). The CSV writes wall-clock times without an offset. Each line keeps the bank's wall-clock time as written, and its exact moment is worked out from the file's zone whenever the review is built, so changing the zone takes effect without dropping the file again. A file's zone is the one, among Europe/Berlin, this device's zone and the zones of the account's rows in the file's period, under which most of its lines (at least three) are already recorded; else Europe/Berlin, which held over a year of exports made in Germany [checked]. A file with no lines in common, imported on a device whose zone is not Berlin's, shows the zone it assumed in the review, and Pavel can change it before Import. Which zone Revolut actually writes (the account's, or the phone's at export) is still open (§16).
- **Key of a completed line:** account + Product + the Started moment + the Completed moment + Amount + Currency, plus the occurrence among equal keys ordered by Balance. Both moments are UTC instants computed from the file's zone, so the key does not depend on the zone the file was written in.
- **Key of a pending line:** account + Product + the Started moment + Amount + Currency + the marker `pending`, plus the occurrence. A completed line therefore never shares a key with its pending line and is always recorded as a row of its own (§9.4).
  - Type and Description stay out of the key: the en-gb and en-us exports of the same account call the same incoming payments `Topup` and `Deposit`, and word every interest line differently [checked].
  - Across two exports of the same account, Started, Completed, Amount, Fee, State and Balance were identical on all 737 shared lines, and the key's counts were identical in both, so importing one after the other adds nothing [checked].
  - Over a year, `(Product, Started, Amount)` collides on 10 pairs (synthetic-time direct debits); adding Completed leaves 1; adding Balance leaves 0 [checked]. The running balance is what separates every twin of a completed line.
- **Reverted lines** (State `REVERTED`, no Completed Date, no Balance) are dropped: they are never imported and never match anything [checked that they sit next to the real lines, once 21 seconds before a completed twin]. (2026-11-29: a reverted line still gets a key of its own, marked `reverted`, so it is never read as its pending line; it is looked up only for the pending row it would undo (§9.4), and once recorded as ignored, a later export sees it.)
- **Rows the reader cannot read** (2026-12-09, engine call 52; Pavel: "Import stable rows, keep only the unknown as un-parseable.") A CSV is no longer refused as a whole for one bad row. A row with an unknown State, an Amount, Fee or Balance that is not a number, or the wrong number of fields is left out of the lines, and the file's note names it (`1 row not read: row 3 (unknown state "X")`; the spreadsheet row, header = row 1; five named at most, then `and K more`). It is not a review line, is never imported and does not block Import all as is; the file list shows the note in amber. The rest of the file is staged as usual. Only a wrong header or another CSV parse error (a broken quote, the delimiter) still makes the file "Not readable", since the text itself is in doubt. A balance check may flag a gap next to an unread row.
- **Zero lines** (`Closing transaction` 0.00 when a pocket is closed) are dropped [checked].
- **Pending lines** (State `PENDING`) are imported and updated later (Pavel: "Import now, update later."). A completed line whose key is unknown looks for a `pending` row of the same account and Product with the same Started moment (to the second) and an amount within a tolerance; if it finds one, it is that row's completed version (§9.4). This works whether the amount, the completion time or the description changed in between. Whether they do change is untested: no sample had a line in both states (§16). (2026-11-29, the review's ruling on Task 11: a line of another source completes the pending row too. Where one side has no Started time, it goes by the day: a CSV line's Started day equal to a PDF pending row's date, a PDF line's booking day from the row's start day to 7 days after it (`pendingDays`), a reverted PDF line on the start day. Every case needs the same sign and the account-side amount within the pending tolerance, and pairs at the same second are settled first. By the day, a line completes a row by itself only when the texts agree and no other line wants that row; otherwise it waits with the completion proposed. A pending row is retired once its own hold, the same account, start and net amount, is completed or reverted; a revert known only by its day keeps the hold from pairing by the day, so a twin hold's own completion at its second still finds it.)

### 7.2 Revolut PDF, alone or with its CSV

Pavel, 2026-11-29: "Let's implement the version that could survive only one source of data from the very start, not someday later."

- **What it has** [checked]: dates only (the completion, that is booking, date for completed lines; the start date in its Pending and Reverted sections), no times, no Type, and the amounts without sign in Money out / Money in columns. For foreign card payments, the original amount and currency and Revolut's rate (71 card payments in a year of the personal account); the acceptor's name and city (often with a three-letter code that is usually a country, sometimes a city abbreviation); the card; transfer references and the payee's IBAN; the account's IBAN and name in the header.
- **Alone,** a PDF imports its lines with those facts: card lines dated by booking date, pending and reverted lines by start date, the purchase amount and currency from the sub-lines, the payee's IBAN on transfers, the acceptor city. Reverted lines are dropped, as in the CSV.
- **Its own key:** account + section + date + amount + balance, plus the occurrence; a pending line (no balance): account + start date + amount + title, plus the occurrence.
- **CSV and PDF of one account recognise each other**, whichever came first, through the bridge: Product (from the PDF's section), completion date, the debited amount (`Amount − Fee` in CSV terms) and Balance. In a year this bridge had no duplicates, and every PDF line mapped to its CSV line in order [checked]. Pending lines (no balance) bridge by start date, amount and title. The PDF omits the CSV's 0.00 lines [checked].
  - When both files are in one review, a bridged pair is one line: the CSV's key and time, with the PDF's purchase side and details in `raw`.
  - When one was imported earlier, the later line finds the recorded one through the bridge. It adds nothing new: it is recorded as a row of its own pointing to the same transaction (state `joined`), and it adds what the earlier source lacked (a CSV after its PDF brings the times; a PDF after its CSV brings the purchase amounts, the acceptor and the IBANs).
- **Matching a card line that has only its booking date** (Claude's call, confirmed in round 2: "Looks reasonable, yeah. Let's go with it, and adjust if needed."). A booking date is 1–5 days after the payment [checked], so with Pavel's date-only rule (exact date, then ±1 day, waiting) most card lines of a PDF imported alone would wait or miss. A booking-dated card line therefore looks for its row from the booking date back 5 days; a row found there waits for Pavel, and never goes in by itself unless the CSV of the same period gives the exact minute.

### 7.3 Revolut savings statement

The per-pocket savings statement is read in the first version (Claude's call, confirmed in round 2: "Yup, looks good, thanks!"; in round 1, Pavel: "Regardless, I plan for Revolut import to attach all pdfs I have, so the importer will have all data."). When a Revolut statement's lines name pockets whose statements are not among the dropped files, the files step asks for them (§12).

- **What it has** [checked]: one pocket's deposits, withdrawals and daily net interest, dates only, with that pocket's own running balance on every line; the pocket is named only in the line texts (`Deposit to "<pocket>"`, `Withdrawal from "<pocket>"`, `Net interest paid to "<pocket>" for …`); the header has no IBAN or pocket number; its "Gross interest" column holds the rate, not an amount.
- **With the CSV or the account PDF:** its lines name the pocket exactly. They assign the Deposit lines of the CSV or PDF to pockets (also the lines whose own text names no known pocket, §11.3) and check each pocket's balance line by line. On Pavel's sample, the pocket's balance run from the CSV matched the statement on all 98 lines [checked].
- **Alone,** it imports that pocket's lines (dates only).
- **Key:** the pocket's account + date + amount + balance, plus the occurrence. It bridges to the Deposit lines of the CSV and of the account PDF by date (the CSV's Started date for interest [checked]) and the credited amount (`Amount − Fee`) only, with no balance. (2026-11-29: Pavel confirmed call 7; the CSV and the account PDF hold only the pockets' combined balance.) (2026-11-29, as built in Task 11: the CSV's Started day for every completed Deposit line, whether or not its text names the pocket, and the PDF's date; such a bridge is looked for only under the pocket account the line is keyed under, and lines naming their pocket pair before lines naming none.)

### 7.4 One date and number module for every PDF parser

Pavel, 2026-11-29: "Try to make pdf parsers to be able to consume multiple types of dates. Seek Wikipedia for what types of date formats are there in the world. Make these date and decimal parsers a package that all pdf parsers will be able to use, do not build it for revolut-only".

- **Dates:** the day/month/year orders DMY, MDY and YMD; separators `.`, `/`, `-` and space; month names and abbreviations in at least English, German, Russian (nominative and genitive), Armenian and Kazakh; 2- and 4-digit years. The order is inferred per file (any day above 12 decides; otherwise the format's declared default), never per line.
- **Numbers:** `1,234.56`, `1.234,56`, `1 234,56` (with a space, a no-break space U+00A0 or a narrow no-break space U+202F), `1'234.56`; a leading or trailing currency symbol or code; the signs `-`, `−` (U+2212), a trailing minus and parentheses. Inferred per file.
- The planner reads the Wikipedia article "List of date formats by country" and lists the formats covered.
- A PDF whose dates or numbers the module cannot read is listed as "Not readable", with the reason: its format is recognised, its data is not readable (`readStatement`, `src/import/detect.ts`).

### 7.5 Later formats

The keys for the idbank and bcc PDFs are in the sample analysis and go into their own design (§15). Both need occurrence counting; neither has a running balance on every line. Both use the shared date and number module and the shared account ranking.

---

## 8. Matching lines to transactions already in the app

Matching decides whether a line is the same payment as a row already in the app (typed by hand, from a receipt, from another import). **It does not learn.** The rule is made of facts and uses a fixed scoring only to break ties (decisions, Round 5). The review says why each pair was made ("same minute, exact amount"), and the decision log keeps it (§6.1).

**Candidates.** Live transactions with a leg on the line's account that no other line of the same statement family already claims (§7).

### 8.1 Lines with a time of day (Revolut CSV)

Pavel's rule: "yes on account; on amount – prioritise the exact match, but I suppose ±0.01 EUR or whatever the currency minimal amount is is good for matching. On time – should be exact within minute, seconds may be any. Still, prefer exact matches."

- **Same account.**
- **Amount:** the account-side amount (for Revolut, `Amount − Fee`) equal to the row's amount on that account; failing that, within one minor unit of the currency (±0.01 EUR).
- **Time:** both moments converted to UTC — the row's from its stored `transaction_at_local` and zone, the line's from the file's zone (§7.1), the same instants the line keys use — and no more than 60 seconds apart. Converting both sides covers Pavel's case of a device in UTC+1 against a bank writing UTC+5 ("expect difference of 4 hours in the report – but still the same minute"), and never pairs two payments that are whole hours apart. A comment in the code says why it is ±60 s rather than the same clock minute: a receipt printed at 12:30:58 and a bank entry at 12:31:03 are the same payment in different minutes (Pavel: "Just add a comment somewhere why we decided to do so."). (2026-11-29, provisional, for Pavel: a row whose time was typed without seconds (":00", typed or of unknown source) stands for its whole minute, so the line is measured against [m, m + 60 s) and the window reaches from m − 60 s to m + 120 s; the receipt above, typed "12:30", then pairs with the bank's 12:31:03 (`typedMinuteSeconds`, Task 14's review ruling). Until Pavel confirms it, his ±60 s rule stands as written.) (2026-12-01, confirmed by Pavel ("Calls seem good, thanks."): the typed-minute window stands, and is no longer provisional. A row typed to the minute is paired with a line from m − 60 s to m + 120 s around its minute m; every other row keeps ±60 s on its instant. The bracketed note above is superseded by this one; its text is kept as it was.)
- **A row whose time came from "now"** (§6.6) with the same amount on the same day is a likely match even when the times are far apart (the payment was typed later); it still waits for Pavel.
- **A clock an hour off** (Pavel, 2026-11-29, in chat: "looks good"). A till that never switches to summer time prints a time exactly one hour off. A candidate with the same account and amount whose moment is exactly one hour away (±60 s) is proposed as the same payment, with the reason "probably the same payment, the till's clock is an hour off" and that choice pre-selected; it still waits for Pavel.
- **Synthetic times:** direct debits and some refunds carry a time that is exactly 00:00 UTC (01:00 or 02:00 in Berlin) [checked]. Such a line is matched as a date-only line (§8.2). (2026-12-09: the plan also stamps it `date` (§6.6) and keeps its booking moment, 01:00 or 02:00 in Berlin, rather than noon, so the balance check read just past the statement's last line still counts it. Only Started decides: a card payment at exactly 00:00:00 UTC to the second would be read the same way, about one line in 86,400.)
- **Scoring:** an exact amount beats ±1 minor unit; a smaller time gap beats a larger one; the same merchant (by the memory's guess or the row's tag) and a city that agrees (§8.4) add weight. A line takes its best candidate only when that candidate is clearly best; otherwise it waits for Pavel. The weights are defaults in the tolerance module (§8.6).
- **One to one.** Each line pairs with at most one row, and each row with at most one line of a statement family. Twins (two equal small payments seconds apart that Pavel typed both of [checked that such twins occur]) are paired in time order, never "any match → skip". Confirmed in round 2. When one payment comes as several bank lines (a taxi ride the bank split into several charges), Pavel can combine them by hand (§9.8); nothing combines lines by itself.

### 8.2 Lines with a date only

Pavel: "use the exact date, please. If there's no candidate, only then expand to ±1 day."

- The same account and the exact purchase amount and currency (where the statement shows the purchase side), else the account-side amount within one minor unit.
- First the line's own date (compared with the row's local date). Only when that date has no candidate, the day before and the day after.
- A match on the exact date with one candidate goes in like a timed match. A ±1-day match waits for Pavel (Claude's call, confirmed on the review page).
- Booking-dated card lines of a Revolut PDF imported alone look further back (§7.2).
- **A row of Pavel's with a date only** (2026-12-09, engine call 188; source `date`, §6.6) has no time to measure, so it counts by its day against any line, timed or dated, never by seconds, an hour off or "typed as now". On the line's date it is a confident candidate (reasons "same date" and "no time on your row", no seconds gap); a timed line takes it only when no row with a time is within the line's minute window, so a row at the bank's minute wins over a date-only row of the same day. A day away the line waits (`near_day`) with the row proposed. A near two-currency row counts on the same date (`foreign_likely`). On a transfer row the seconds gap is none. Sensible, may be controversial: it makes a date-only row the default target of every same-day line of its amount.

### 8.3 Foreign payments

- **With the PDF** (or the PDF alone): the line has its purchase amount and currency. It matches a row on the purchase side (the amount and currency Pavel typed at the till) plus the time where there is one. If the row's account-side amount already equals the bank's, the line adds to the row quietly. If it differs (the row still holds the app's estimate from the day's rate), the pair waits for Pavel with the bank's amount offered as a correction. Pavel: "I'll likely see the push notification and make the correction to 23.40 EUR myself. So, "1a", ask each time."
- **CSV only:** the line has only its EUR amount. A two-currency row at the same moment whose account-side amount is within the currency pair's tolerance (3 % by default, §8.6) of the line's waits for Pavel as a likely match. Without this, the line would be imported as a separate transaction and duplicate the typed row.

### 8.4 Geodata

None of the files carries coordinates [checked]. The Revolut PDF gives the acceptor's city, idbank sometimes a street or a city tag.

- A city that agrees with the row's location tag (by name, through the tags' names and other names) adds weight.
- A city that disagrees removes none (Pavel, 2026-11-29). The acceptor's city can be where the company is registered rather than where the shop is: "This may be the acceptor city of the company registration. For example for Rewe it may be "REWE-ZENTRALFINANZ eG … Köln", or something. Even if "Rewe 'Stefan Melik'" is in Leipzig, Amazon may be just a EU company".
- An online merchant (`merchant_details.is_online`, §6.6) ignores city signals, and its lines never get a place derived.

### 8.5 Own transfers

- **Within one bank, paired automatically** (Claude's call, confirmed on the review page). A Revolut pocket move is two lines in one file at the same second with opposite amounts (`To EUR <pocket>` / `From EUR <pocket>` on Deposit and Current) [checked]; a transfer between Pavel's personal and joint Revolut accounts is one line in each account's file, the same second, opposite amounts [checked, 15 of 15]. Each such pair becomes one transfer. Pocket legs within a file pair first, then legs across files among the lines left [checked that one second can hold several candidates]. If the other leg was imported earlier (the other account's file came first), the line adds to that transfer.
- **A payment made from a pocket** shows as three lines at the same second: pocket −x, Current +x, the payment −x [checked]. It becomes one transfer (pocket → Current) and one payment.
- **Between banks: on evidence, or it waits** (Pavel, 2026-11-29: "Unless there is a direct evidence in the export (like "Transfer to ****7316" and we know that 7316 is my AMD card) that the transfer was made to that specific AMD card, please wait for the user to confirm." [digits changed]). A line whose text names an identifier that a rule maps to one of Pavel's accounts (§6.2) pairs with that account's leg automatically; it is still listed under the transfer pairs. Without such evidence, the review proposes the other side when the counterpart account is known, the amounts agree within the currency pair's tolerance at the day's rate, and the dates are within 5 days (§8.6), and it always waits. Pavel: "Suggest. These may be unrelated entries. I could have asked my brother to send money from his account, for example."
- **A lone first leg becomes a transfer when the other side arrives** (Pavel, 2026-11-29: "I suppose we should automatically turn it into a transfer – but mark it for the user to confirm anyways."). When one side of a move between Pavel's own accounts was imported alone as an expense or an income (the other account's file was not imported yet), the other account's line arriving later is proposed as its other side, turning the expense or income into a transfer. It waits for Pavel.
- (2026-12-01, R1, the manager's ruling after Task 18's review, sensible.) **A pair the import finds is matched to Pavel's transfers before it is proposed as new.** Two legs it pairs (the same second, or on evidence) look for a transfer row of his from the out leg's account to the in leg's that both legs fit, each leg's account and amount as a single line's are matched (§8.1–§8.3, the tolerances of §8.6), each in a single leg's windows. When one such row fits within the window a single line is added to its row in (±60 s, a typed minute as its whole minute; a dated line's own date), the pair adds to it as one: both sides' fields, each leg on its own side (§9.3), the bank's precision of time, "Adds to your row". When several fit there, the pair waits with them as choices, plus "A new transfer, not my row" (a transfer of its own), "Two separate transactions" (an expense and an income; his transfer stays untouched) and Ignore, and is never imported by default. (2026-12-09, engine call 343, Pavel: "343: both, (c)": until then "Two separate transactions" meant a transfer of its own here. "A new transfer, not my row" is offered only where one of his transfers is among the candidates; a pair no row fits has the single "Two separate transactions", as before.) Failing that window, a row within `transferDays` is proposed and the pair waits, as a single leg's suggested transfer does; several wait with no default. Pairs that fit a row in the add window are settled first; only then do the others look within `transferDays`, at the rows those did not take. A row two pairs may be, or one an earlier pair is still choosing among, is no pair's default: those pairs wait, listing it, as single lines do (§8.1). A pair that no row fits on both legs (only one leg's account or amount fits, say) is a new transfer, as before, and his row stays as it is.

### 8.6 Tolerances and weights in one place

Pavel, 2026-11-29: "we may want to make it 3.5% later, for example. Or 3.5% for KZT, and 0.25% for EUR, idk." Every number the matching uses lives in one module as a named default with overrides per currency pair, each with a comment saying why: the 3 % for amounts in different currencies (§8.3, §8.5), the 5 days between the two sides of a transfer between banks, the 60 seconds (§8.1), the one minor unit, and the scoring weights and the lead a best candidate needs. Payments in one currency keep exact amounts: the percentage applies only between two currencies (a EUR card paying in EUR needs none; a KZT card abroad may need more), and it can be overridden per currency pair (confirmed in round 2).

---

## 9. Line states, what waits for Pavel, and how a line changes a transaction

### 9.1 States in the review

The words on screen are Pavel's (2026-11-29: "Please update "join" terminology on the UI"; "remake "import as new" into "these are two separate transactions""; "maybe rename it into "Ignore", not "Skip"?"). The internal state names of §6.1 stay.

| On screen | Meaning | Default |
|---|---|---|
| **New** | No row in the app is this payment; Import creates a transaction. | ticked |
| **Adds to your row** | Matched one row confidently (§8); Import adds the bank's data to it (§9.3). | ticked |
| **Transfer pair** | Two or three lines that make one own transfer, or a line that pairs on evidence (§8.5). | ticked |
| **Completes a pending one** | The completed version of a line imported while pending (§9.4). | ticked |
| **Waits for you** | Something does not add up, or something a transaction needs is missing (§9.2). It shows the action ticking would take, and why. | unticked |
| **Seen before** | Its key, or its bridge, is in the table of lines as imported, added or ignored ("Ignored earlier"); folded. | not offered |
| **Dropped** | Reverted, or a 0.00 line; folded, for reference. | not offered |

### 9.2 What waits for Pavel

Pavel: "Let the okay-ish transactions go in, keep the suspicious. Suspicious ones may go in only if explicitly selected."

A line waits when:
- two or more rows are good candidates and none leads clearly;
- a date-only line matches only at ±1 day, or a booking-dated card line only in the days before its booking date (§7.2);
- a foreign payment matches but the row's account-side amount differs from the bank's (§8.3);
- Pavel's amount differs from the bank's by more than the fee explains (0.07 €, say): the line is highlighted (§9.3);
- a row with the same account and amount on the same day exists but is more than 60 seconds away (perhaps the same payment typed later; Pavel's rule says it is a different transaction, so ticking it keeps "Two separate transactions"), or a row whose time came from "now" may be it (§8.1);
- a candidate is exactly one hour off (a till clock that stays on winter time, §8.1): proposed as the same payment, that choice pre-selected;
- an own transfer across banks is proposed without evidence, or a lone first leg is proposed as a transfer (§8.5);
- a line seen before has changed in a way other than pending → completed;
- the completed version of a pending line arrives, but Pavel edited the fields that line wrote (§9.4);
- a Revolut Deposit line names no known pocket and no savings statement names it (§11.3);
- the line's account cannot be decided;
- a transfer between two currencies has no rate for its day: it is planned with the far side at 0 and waits, incomplete but not locked, until Pavel types the amount that arrived; a tick alone never imports the 0 (2026-11-29, Task 16's review ruling, may be controversial);
- Pavel kept an edit of a line that one of his rows is: it waits, offering "Add to this row" (his edit is not written over his row; its note goes into the import's summary) and "A new transfer, not my row" (the edit becomes a transfer of its own) and "Two separate transactions" (the pair splits into an expense and an income and the edit is not applied, though it stays staged; engine call 343, 2026-12-09; the page says so, below; Pavel, 2026-12-09: "Yeah, just a warning for now."), so his input and his row are compared before Import, never silently (2026-12-01, Task 17's review ruling, sensible);
- a pending line that more than one completed line of the same import may complete waits until Pavel says which it is, or ignores it; it is never imported by itself (2026-12-01, the manager's ruling in Task 18's review round 1, §9.4; since review round 2 the completed lines recorded earlier count too);
- **the line is incomplete:** it lacks something a transaction needs, such as a category (Pavel, 2026-11-29: "the ones that need review or are missing something should not be automatically created"). A line that meets a row of Pavel's with a fee lacks the fee category the same way while it is not answered (§9.3).

Each waiting line shows its reason and, in one short line, its default: what importing it without deciding does ("Default: adds the bank's data to your row at 18:30"; Pavel, 2026-11-29: "can you please rename 'If ticked:' into 'Default:'?"). Ticking it accepts the default. "Decide", an outlined button, opens the line in place with one button per choice: "Add to this row", "Use the bank's amount", "Two separate transactions", "A new transfer, not my row" (beside "Two separate transactions", only where one of his transfers fits a pair, or a line that names the other account; "Two separate transactions" then makes an expense or an income and drops the named account; engine call 343, 2026-12-09), "Pick one of my rows…" (§9.3), "Ignore". A waiting line that cannot propose anything, such as a savings line that names no pocket, has its box locked until one of the offered choices is picked.

A line that adds to one of his transfers by default, a pair (under "Adds to your row") or a line that names the other account (under "Transfer pairs"), shows its default and "Decide" too, with the same panel and choices, "A new transfer, not my row" and "Two separate transactions" among them; picking one replaces the add, as a choice on a waiting line does (Pavel, 2026-12-09: "Fine, let's have both choices by default there."; engine calls 461 and 462). On a pair with a kept edit made for the pair, the panel says under its choices "With two separate transactions, your kept edit is not used: it was made for the transfer.", and once the pair is split its first line says "Your kept edit is not used: it was made for the transfer." (Pavel, 2026-12-09: "Yeah, just a warning for now."; engine call 463).

### 9.3 Adding to a row

Pavel: "If it is possible to augment the data without erasing, augment it. But if there's something fishy, ask."

- The line fills only what the row lacks: the merchant when it has none; the purchase side when the row has one currency and the PDF gives a foreign original amount; `description__auto` when NULL.
- **The time gets more precise** (Pavel, 2026-11-29: "If the time was precise up to the minute, or it was automatically derived using `now()`, we probably should improve the precision."). A time that came from "now" (§6.6) is replaced by the bank's moment once Pavel confirms the pair; a typed time to the minute gains the bank's seconds. (2026-12-09, engine call 188, sensible.) A row with a date only (source `date`) takes the bank's moment and source `bank` when the line is on the row's own day; a line of another day leaves the row on the day Pavel gave it, since a transfer leg that arrives days later must not move it. A pick takes the bank's time either way.
- It never overwrites anything else that is there: amounts, categories, account, place, note. A difference that matters waits for Pavel instead (§9.2).
- **What an add changes is said in words** (2026-12-09, engine call 343, sensible). `rowChange` (`src/import/reviewPatch.ts`) reports whether an add changes the row's total, only its parts (the fee split off, the total kept) or its time (a new day, or a new hour and minute; a typed minute that only gains seconds, and fields the row lacked, count as nothing of his; a row with a date only taking any real time counts). A group of adds says "Each is a row you typed: the line adds the bank's data to it; on 1 of them the total changes to match the bank, …" and keeps "and nothing of yours changes" only when nothing does; the result page counts the same (`CommitResult.added_total`, `added_parts`, `added_time`) and says it in the past tense. A pair that adds to one of Pavel's two-sided transfers counts as an add there (`added`, `added_*`); a lone first leg given its other side counts in `pairs`.
- **The bank's amount on a split row** ("Use the bank's amount"): each category part changes in proportion to its amount, and the rounding remainder goes to the largest part (Pavel, 2026-11-29: "Maybe proportionally?").
- **Fees** are recorded and kept up to date: a fee that changes in a later version of a line updates the transaction's fee part and total, under the rule of §9.4 (Pavel: "fees should be recorded and updated, yeah"). When Pavel's amount already holds the bank's amount plus the fee (he typed what left the account), the fee still goes into a fee part of its own, and that is not a conflict. When his amount differs from the bank's by anything the fee does not explain (0.07 €, say), the line is highlighted and waits for his decision. Pavel, round 2: "If I changed the amount to reflect the fee, still please sort the fee into a secondary category. If I changed the amount to something that has 0.07 difference, highlight it, and wait for the user's decision." (Claude's reading, confirmed in chat.) (2026-12-01, Task 17's review rulings: while the fee category is not answered, a line that adds to, completes or records a row of Pavel's with a fee that needs a part of its own lacks it and waits, and neither a tick nor "Import all as is" takes it until it is answered: on a row that exists "To sort" never stands in for the fee. Pavel's typing what left the account into a category still asks, as his words above say; only a row all in "To sort" that already holds what left the account keeps the fee inside it until he sorts the row. A new transaction ticked on purpose still puts its fee into a "To sort" part of its own. The fee is never dropped.)
- **Pairing by hand** (Pavel, round 2: "am I able to manually pick a record that I entered, but that was not suggested as a pair? E.g. if there was a 15% difference in conversion rate, and the time differed by 3 hours? I'd like to – and then to have my entry corrected."). Every line in the review offers "Pick one of my rows…": a picker of Pavel's rows of that account around that day, wider than any automatic window. Picking one adds the bank's data to that row and corrects it with the bank's amount and time, the change shown before Import. The decision log records the pair as chosen by Pavel.
- The line is recorded as `joined` with the transaction's id.
- (2026-12-01, R1, the manager's ruling after Task 18's review, sensible.) **On a transfer, a line changes only its own side.** Whether it adds to the row, completes it or brings a changed fee, a leg of one of Pavel's transfers changes only its own side: its amount, the fee part, and that side of the parts in proportion. The other side is another account's and changes only through that account's own line or what Pavel types, in one currency too (where an expense or income typed in one currency keeps both sides alike). When the two sides then differ in one currency, the difference is the transfer's cost, held as a transfer the import pairs holds it: the fee in the fee category's part on the side money leaves (0 on the other side), and any rest inside the main part, whose two sides then differ; each side's parts still add up to that side's amount. When two lines of one Import add to the two sides of one transfer (the two legs of his typed transfer, which did not pair), each shows the row as the two together leave it, the side money leaves worked out first. (2026-12-01, the manager's ruling in R1's fix round 0, sensible.) A far side the line itself wrote follows it: a transfer the import made from that line alone, in one currency, whose other side the line's record still holds as written, takes what was sent (the price without the fee) when the line completes or its fee changes, as a derived value follows its source. A far side Pavel typed, or another line wrote (the other leg of a pair the import made records only its own side), stays. (2026-12-01, the manager's rulings in R1's fix round 1.) It follows only while no line of the far account is on that transfer: one recorded on it, or one in the same review that writes it, holds its own side from its own bank line. "Use the bank's amount" on a transfer in one currency also sets the far side to the line's price (the amount without the fee), Pavel's explicit override for a far account with no line of its own to correct it (a cash withdrawal he typed: 98/98, with a 2.00 fee 102/100), unless such a line bounds that side (sensible, for Pavel). A completed or reverted line holds its pending row's transaction only on its own account, so the far account's own line in the same Import still adds to its side, and the two go in as one write. (2026-12-01, the manager's ruling in R1's fix round 2.) A line of the same review bounds the far side only when it adds to that transfer without waiting (Transfer pair, Adds to your row), ticked or not; one that only waits as a suggested transfer may be unrelated (§8.5) and bounds nothing.

### 9.4 Pending lines

- A pending line creates its transaction at once and is recorded as `pending`, with the fields it wrote (`written`).
- When its completed line arrives (found as §7.1 says), the completed line is recorded as a row of its own under its own key, pointing to the same transaction, and the pending row's state becomes `replaced`, with `replaced_by` naming the completed line's row (Claude's call, confirmed on the review page). This holds whether the amount, the completion time or the description changed.
- The transaction: if the fields the pending line wrote still hold what it wrote, the import updates them (amount, fee part, the import summary; a split's parts in proportion, §9.3), and the completed line's row is `imported`. If Pavel edited any of those fields since, the completed line waits for him with the update proposed, and nothing is recorded until he decides; an amount he changed to exactly the bank's amount plus the fee is not such an edit (§9.3). A fee part the pending line wrote that the row no longer holds as written (Pavel moved, resized or removed it) is such an edit: the completed line waits, keeping his row with only the bank's own details added, and is offered no update that would split the fee again, since which of his parts holds the fee the app cannot tell (2026-12-01, Task 17's review ruling). (2026-12-01, Task 17's review ruling: a completed line that is only perhaps the completion, one that may complete one of several pending rows or whose text differs, waits and is never a new transaction by itself, also when those pending rows were deleted or went to other lines; a pending row several waiting lines may complete is none's default, so the order the files list them in changes nothing; one whose pending rows were all deleted offers "import again". A completed line surely of one pending row, by its second or by an agreeing text on its day, whose transaction was deleted still shows under "Seen before" with "import again", §9.5.)
- A pending line that later shows as reverted (State `REVERTED` in a later export) proposes deleting the transaction it created; it waits for Pavel. (No sample showed this; the shape is [inferred].)
- (2026-12-01, the manager's ruling before Task 18's review, sensible.) **A completion replaces pending lines staged in the same Import.** A pending line of the hold the completed line completes, from any source (the account PDF still listing it as pending beside the CSV export that has it completed, say), is recorded `replaced` by the completed line, with no patch of its own, whether or not it was recorded before. An accepted revert does the same for the pending lines of its hold. A commit is never refused for a conflict the app made itself.
- (2026-12-01, the manager's ruling before Task 18's review, sensible.) **Staged lines of one hold are one payment.** When the review holds a hold's pending line and its completed line (two exports dropped together, one made while the payment was pending, never imported), the completed line carries the proposal, whatever the review gives it (new, complete, add to a row). Every pending line of that hold staged beside it shows as the completed line's (`ReviewLine.merged`), leaves staging with it, and is recorded `replaced` by it, with no transaction of its own. This holds in a pair or a combined group too. Unticked, the completed line keeps its pending lines in the review; ignored, they are ignored with it. A pending line is never imported alone beside its completed line.
- (2026-12-01, the manager's rulings in Task 18's review round 1.) A pending line and a completed line of one file are never one hold: a statement lists each payment once, in the state it was in when the statement was made (one account PDF may list yesterday's coffee completed and today's coffee pending, of the same amount and day). A pending line that more than one completed line of the review may complete (or one whose text differs) is never imported by itself: the completed lines go in by default, and the pending line waits until Pavel says which completed line it is (it is then recorded `replaced` by that line) or ignores it.
- (2026-12-01, the manager's ruling in Task 18's review round 2.) **A pending line that arrives after its completed line.** Completed lines recorded earlier stay candidates for a staged pending line, under the same hold rules as staged ones, never across two lines of one file. When exactly one completed line fits, recorded or staged again, the pending line goes in with Import without a tick and is recorded `replaced` by that line's row, on its transaction, with its decision record, so it never comes back; when several fit, recorded or staged, it waits for Pavel to say which, or to ignore it, and is never imported by default. A pending line with no completed line, recorded or staged, is new, as before. This covers an older export dropped after a newer one was imported, and a pending line still waiting after the Import that took its candidates.
- (2026-12-01, the manager's ruling in Task 18's review round 3.) "Never within one file" holds after part of a file is committed: the staging database keeps, per file, the import lines its lines left staging as (recorded, or seen as recorded), and a recorded line of the pending line's own file is never its candidate. A pending line the app records as replaced by a recorded completed line also offers "Two separate transactions" (a transaction of its own) and Ignore, so Pavel can stop a wrong pairing without Discard; its default stays.

### 9.5 Import selected, Import all as is, Ignore selected, Discard

- **Import selected** imports the ticked lines.
- **Import all as is** imports every line that neither waits nor is incomplete, without opening any of them, with the guesses as they are. Waiting and incomplete lines go in only if ticked. It asks for confirmation with the counts first. Pavel: "I want only valid transactions to be created via "Import all as is", and the ones that need review or are missing something should not be automatically created, only after `--force` flag, basically."
- **An incomplete line ticked on purpose** (the `--force` path) gets the category "To sort", created the first time it is needed (Claude's call, confirmed in round 2). The consequence, which Pavel saw on the context page: with an empty memory, most lines of a first, years-long import lack a category, so "Import all as is" alone would import little of it; the way through is to select all incomplete lines and import them, and they land in "To sort".
- **Ignore selected** marks the selected lines as ignored in the table of lines (internally `skipped`), so an overlapping statement never offers them again (Pavel: "But maybe let's remember it as skipped, yeah."). They show folded under "Seen before" as "Ignored earlier" and can be ticked and imported from there.
  - (2026-12-03, Task R3 and the manager's rulings, for Pavel, none confirmed by him.) An ignored line stays staged, stored unticked, until an Import takes it out or Discard; its choices and kept edit stay, so ticked again it imports as the review proposes. Undo of an Ignore gives back unticked lines, a hand tick on a waiting line included. A second Ignore over lines already ignored records nothing and leaves the first Ignore's Undo in place. **A line imported from "Ignored earlier" becomes a transaction of its own**, as a line whose transaction was deleted does when "imported again by hand": the two legs of an ignored own-transfer pair come back as two transactions (an expense and an income), and Undo of the Ignore is the faithful way back. A line there adds to no row, so a pick of one of Pavel's rows is refused for it: "A line seen before adds to no row: import it again as a transaction of its own."
  - (2026-12-09, the final review's fixes, R4 and R5, the manager's rulings, for Pavel, none confirmed by him.) Every commit (Import selected, Import all as is, Ignore selected, Save now) builds the review again first. A line no longer as the tab showed it (another proposal, or choices another tab staged since) is held back as changed since you looked; a Save now is refused instead, "This line is no longer in the review." when the line is gone and "Not saved: this line changed since you opened it." when it changed, and it never overrides a pick made in another tab (Pavel opens the line again). A kept edit holds a whole transaction made for the lines its dialog showed (one line, a "Combine into one" group, a pair) and applies only to a review line of exactly those lines: a group shown apart by Ignore selected, a group that lost a line (Remove file, an Import of some of its lines) and a line paired since take none of it, while it stays stored, so a group that comes back whole (Undo) has it again. Combine and Split up take out the kept edits of the lines they regroup, with the tick keeping gave, and an edit kept from a dialog whose line another tab combined or split since is refused, "Not kept: this line was combined or split since you opened it." The dialog's grouping is fixed when it opens, so a second press after a refusal is refused again. An edit kept on a lone line stops applying once that line pairs with a line staged later (may be controversial).
- **Discard** drops the staged lines from this device without recording anything, so a later import offers them again. The files no Import has read go with them, as before; files already imported stay (§12.1). Since a file received through "Send to" may have no other copy, the confirmation says that these files leave the device.
- Lines not imported stay staged on the device, ignored ones too (unticked, under Seen before). Unticking a line is not ignoring it.
- A line recorded as imported whose transaction Pavel has deleted since is not offered again; it shows under "Seen before" with "its transaction was deleted" and can be imported again by hand.
- All of these are outlined PrimeVue Buttons (§12).

### 9.6 Undo of an import

Pavel, 2026-11-29: build it. "Undo this import" sits in the summary shown after Import. It takes back exactly what that import did: it removes the transactions the import created, takes off what it added to rows (the fields its lines wrote), restores the pending rows it replaced, forgets its lines in the table of lines and puts them back into the review. It is offered only while nothing has changed those rows since; once one is edited, or a sync brings changes, the button is gone and a line says why. An undone import stays in the decision log as a pairing Pavel took back (§6.1).

### 9.7 Statement first, receipt later, and the reverse

Pavel, 2026-11-29: "What in case when a transaction was imported from the bank statement, and then it was updated from the cheque? How will that work? Please make sure it won't conflict."

- Each recorded line keeps which fields of its transaction it wrote and their values (`written`, §6.1). "Edited since" compares only the fields that line wrote.
- A receipt (another family, §7) that rewrites a transaction's categories into item parts does not count as an edit of the fields a bank line wrote (amount, fee part, time); so a later bank update of the amount (a pending line completing with a new amount) still goes in, and it rescales the item parts in proportion (§9.3).
- The other way round, a bank line arriving after a receipt adds to the receipt's row like to any typed row (§9.3).
- Confirmed in round 2, after an example.

### 9.8 Several bank lines as one transaction

Pavel, round 2: "...though yandex.taxi usually may split one 3700 AMD ride into 2000 and 1500 and 2000 AMD transactions sometimes, and I'd like to keep them to stay as one 3700 AMD record in my app... Maybe I'll just skip/ignore these statements and write a comment why I did so. Or maybe add a mode to group several bank payments into one row, after all? Hmm."

Claude's call (may be controversial; confirmed in chat): the review lets Pavel select several lines of one account and "Combine into one", one new transaction of their sum, or add them all to one of his rows through "Pick one of my rows…" (§9.3). Each line is still recorded as a row of its own in the table of lines, all pointing to that transaction, which the table already allows; this is the one exception to "a row takes at most one bank-statement line of an account" (§7), and only Pavel makes it. Nothing combines lines by itself: there is no automatic matching of sums.

---

## 10. Guessing what a line is (the memory)

Pavel asked whether "some kind of a scoring engine. Possibly with dynamic rules, that will adapt to the user's input – and sync that" makes sense. For "what is this line?", yes (Round 5), and the table of lines provides it without counters of its own (Round 9).

**Order of guesses** for each line that will create or change a transaction:

1. **Rules set by hand** (`import_rules`), the most specific first.
2. **Examples:** earlier imported or added lines with the same `text_match` in a similar context. The import reads what their transactions say *now* (merchant, categories, the other account of a transfer). So a category Pavel changes later in the Transactions list teaches the memory too (Pavel: "Yeah, that may be even better, I suppose."). Lines whose transaction is deleted do not count.
   - **How alike** (confirmed in round 2, with Pavel's addition): exactly the same amount weighs most, above the same account; then the same account, the same source, the same `kind`, the same sign, and an amount within 20 %. So "PayPal −24.91" is guessed like the last "PayPal −24.91", whatever other PayPal lines say. Pavel: "In case there are many transactions in a bank statement that just say "PayPal", without any explanation, it really may make sense to infer which subscription it was, judging by the amount. Like, if the sum was "24.91 EUR" and last time I marked it as a "Mobile phone", suggest the same row now." (Claude's reading, confirmed in chat.)
   - **Which earlier lines decide** (Pavel, round 2: "I'd say that majority should decide – but if I used to go there daily in the last year to buy coffee every day and marked it as Food, and this year I started to visit it rarely once a week, I'll have to make the same correction more than 365 times to win over the last year. … I think that three main categories in a row should trigger the new autodecision."). Take the last 10 earlier lines of the most alike group (the same bank text, or the same merchant). If the 3 newest agree, they decide. Otherwise each outcome scores the sum of its lines' weights, 10 for the newest down to 1 for the tenth, and the highest score wins; a tie goes to the newer outcome. The hint says "Food: 7 of the last 10" or "Household: the last 3 in a row". This replaces the first draft's "the newest decides" (Claude's reading, confirmed in chat).
   - Nothing to store or sync besides the lines and the transactions, and nothing can lose an increment when two devices import at once.
3. **Merchant names, read only:** the line's text folded (case, accents, punctuation, trailing digits and a `*city` suffix) compared with merchant tags' names and other names. A merchant whose `merchant_details.auto_match` is off is not matched by itself. The merchant's default category (`merchant_details`) gives the category. Bank texts are never added to a tag's other names (Pavel: "Not sure about storing them as tags and other names – I suppose we should store and sync import-related mappings (from text+context to our own entities) separately.").
4. **Nothing found:** no merchant and no category. The line is incomplete and waits (§9.2); it is not given a fallback category by itself (Pavel, 2026-11-29). Ticked on purpose, it gets "To sort" (§9.5).

**Guesses look derived** (CLAUDE.md UI rule): fainter text, and hover or focus names the source ("Groceries: 7 of the last 10 REWE.de lines", "rule: ATM → Cash EUR", "merchant name REWE"). What Pavel picks in the review is typed.

**New merchants** are never created by the import itself. A text with no known merchant shows "new merchant 'nahkauf'", created on Import only if Pavel ticks it (Claude's call, confirmed on the review page). When a merchant with that name, or with it as another name, already exists, the review never offers a new one; a text that only starts the same is not a match (confirmed in round 2). Rewe's shops are locations under the merchant Rewe, not merchants of their own.

**Later sources reuse it:** the other app's category names become line text ("its Groceries → our Food › Groceries"), and receipt item lines ("Milch 1,5% 1L" → Dairy) can be learned the same way.

---

## 11. Revolut: what each line becomes

### 11.1 Line types

Revolut's account-side amount is always `Amount − Fee`: the fee is charged on top of Amount [checked over every line of both accounts].

| Revolut line | Becomes |
|---|---|
| Card Payment (−), Rev Payment (−) | An expense from the account. Categories: the purchase part (guessed) and, when Fee is not 0, a fee part in the fee category. With the PDF, a two-currency expense with the purchase side from the PDF (the fee part then has 0 on the purchase side). |
| Card Refund (+) | An income into the account. Not the newest earlier payment's category (Pavel, 2026-11-29: "since refunds may arrive 7 days or 30 days later – it should not take the most recent payment on the account and merchant"). Claude's call, confirmed in round 2: an earlier payment on the same account, to the same merchant or with the same bank text, for exactly the refunded amount within 90 days gives its category (the newest such); with the PDF, the acceptor reference can tie them [checked once]; otherwise the usual guesses (§10). Income outside an income category is a refund (budgets design §4.2). |
| Topup / Deposit (+), "Payment from …" | An income, its category from the memory (salary and so on), or a transfer when a rule says the payer is one of Pavel's accounts. |
| Top-up by an external card (+) | A transfer from the account a rule maps that card to, else an income. It may carry a fee on any weekday [checked]. With a fee, the two sides differ in one currency: the paying side is Amount (what the external card paid) and the Revolut side `Amount − Fee`; the categories are the top-up's part (`Amount − Fee` on both sides) and a fee part (Fee on the paying side, 0 on the Revolut side) (Claude's call, confirmed on the review page). The code allows it: `assertParts` (`src/db/repositories/transactionRules.ts:58`) checks only that each side's parts add up to that side's amount, and `savedSides` (`src/transactions/draftAmounts.ts:47`) keeps two different amounts in one currency when a saved row is opened. |
| Transfer: pocket ↔ Current | One transfer between the pocket's account and Current, paired (§8.5). |
| Transfer: to or from a person, a SEPA payee, a direct debit | An expense or income guessed by the memory and rules; a rule can make the payee one of Pavel's own accounts elsewhere, which makes it a transfer (§8.5). Direct debits are date-only (§8.1). |
| ATM | A transfer from the account into the cash account for that currency; the first one asks which cash account and keeps the answer as a rule (Claude's call, confirmed on the review page). REQUIREMENTS: "An ATM withdrawal is a transfer into a cash account." |
| Interest (+, Deposit) | One income per line into the pocket's account. Amount is the gross interest and Fee the withheld tax [inferred]; the account receives `Amount − Fee`. Pavel's rule ("If that is one transaction, it must be recorded into two categories.") makes it one income split into Interest (+Amount) and the tax category (−Fee), a negative part (Claude's call, confirmed on the review page). |
| Charge (Amount 0.00, the whole charge in Fee) | An expense of the fee, in the fee category. |
| Fee on any line | A split part of that line's transaction, never a transaction of its own. Pavel: "If that is two separate transactions in revolut export, it should be two separate transactions." |
| Closing transaction 0.00 | Dropped. |
| REVERTED | Dropped. |
| PENDING | Imported, updated later (§9.4). |

The fee category and the tax category are each asked for the first time one is needed and kept as rules (Claude's call, confirmed on the review page). (2026-12-01, Task 17's review ruling, sensible, for Pavel to veto: the category of moves between Pavel's own accounts, a pocket move or the personal and joint account paired, is asked the same way, "Category for moves between your own accounts", and kept as a rule; until it is answered, a pair whose lines the memory names no category for waits. The review creates no category for it by itself, §10.) (2026-12-01, confirmed by Pavel: "Calls seem good, thanks.")

### 11.2 Which account, and balance checks

- **The account question.** The Revolut CSV says nothing about its account [checked]. The first import of a file asks which app account each part of it is: `Current`, each savings pocket found in the Deposit lines' texts (or named by a savings statement), and `Savings` (Revolut's "Personal and Group Pockets"); a part can also be left out ("Ignore these lines"). Each part shows its number of lines and why an account is suggested; "New account" opens the usual account dialog pre-filled. The answers become rules. The context page described this screen before its questions (Pavel, round 1: "This "account question" set of questions is written as if I already know what it has. I do not.").
- **Account suggestions are one shared, ranked step for every parser** (Pavel, 2026-11-29: "Try to add heuristics to the pdf parsing engine – and use those to rank which accounts are more likely to be in question. Maybe bcc.kz and idbank need those too? Not sure if worth the complication."). Each parser reports what it knows: a header IBAN or masked card, the currency, the file name, pocket names, a first balance. One shared module ranks the app's accounts in the part's currency from that, plus the rules, lines already recorded, a running balance that continues an account's balance in the app, and the same name. A scored list, no learning (confirmed in round 2: "Yup, looks good. Thanks!").
- **Balance checks are declared per format** (Pavel, 2026-11-29: "That's a revolut-specific logic, but yeah. Make sure other import parsers don't accidentally inherit it."). A parser declares how its balance works: one running balance per line, one shared by a product's pockets, a per-pocket statement, or none. The Revolut rule that pockets sharing the Deposit product are compared as one sum lives in the Revolut adapter only.
- **Balances are compared twice** (Claude's call, confirmed on the review page). Before Import, after classification, each account's running balance in the file is compared with the app's balance at the same moment, in the review's header. After Import, each account's balance in the app is put next to the last balance the statement printed, and the check lists, for each account and the statement's period, Pavel's rows that no bank line was matched to or added to, and the bank lines that were ignored or still wait; each opens in the dialog (Pavel, round 2: "I'd like to see if there were any transactions that didn't match the bank statement, and which ones were they, yeah."). A difference is information, never a reason to block the import.
- **Opening money, and a "correction" transaction.** REQUIREMENTS: a new account starts at zero, and money already on it is entered as an income; importing history from before that income row counts the starting money twice. Pavel's answer (2026-11-29) is a new kind of transaction: "I want to have a new type of transaction, not "income" or "withdrawal", but "correction". It will set money to a specific amount at a given time. … I want to type in how much I have." That is a feature with a design of its own (TASKS: "Check a balance against the bank, and correct it"). Asked when, Pavel answered in chat: "spawn a new agent right away. I think that's a quick thing, and we can keep designing the imports while it works." Corrections were designed and built the same day and merged into main (merge 28824ca; migration `009_balance_corrections.ts`; design [2026-11-29-balance-corrections-design.md](2026-11-29-balance-corrections-design.md)). After Import, when an account's balance differs from the bank's, the check names a possible cause, an income row in the imported period that no import line made and that equals the difference, with a link that opens it; it does not claim that row is wrong, since the difference "also may be just me recording stuff incorrectly" (Pavel). It offers to turn such a starting income into a correction (confirmed in round 2).

### 11.3 Savings pockets

Pavel keeps his two Revolut savings pockets as two accounts ("I will treat them as two different accounts in this app."); they share one IBAN and look virtual to him.

- Revolut's Deposit product keeps **one running balance for all pockets**, and each line names its pocket **only in its text** (`To EUR <pocket>`, `From EUR <pocket>`, `Net Interest Paid to '<pocket>' for …`) [checked].
- Lines are assigned to a pocket's account by that text (Claude's call, confirmed on the review page).
- Two shapes name no known pocket [checked]: a pocket's first deposit, which names a default product name because the pocket was renamed later (Pavel: "Yeah, there was a rename one day."), and a Revolut Pay purchase funded from a pocket (`RevPayment supporting withdrawal`). A savings statement in the review assigns them (§7.3); without one, such a line waits for Pavel, and his choice can become a rule.
- With the CSV alone, only the pockets' combined balance can be checked; a pocket's savings statement checks that pocket's balance line by line (§7.3).

### 11.4 Time zone of a new transaction

A Revolut CSV time is Berlin wall-clock time, also for payments abroad [checked over a year]. A new transaction keeps that moment. Its zone (Pavel, 2026-11-29, on the review page: "Maybe 36h? … Or maybe just infer the timezone based on the current journey status."; in chat, on the order: "journey-first, I suppose."): the zone of Pavel's rows in a journey that covers that moment; else the zone of the nearest row he typed within 36 hours of it; else the statement's zone. In the review this zone shows as derived with its source.

**From the rows' positions** (Claude's call, sensible; asked in chat, not answered yet). Pavel asked: "Can we use geolocation in PWA? This way we'll likely know where we paid, if I entered this transaction after I paid." The transaction dialog already asks for the device's position (`src/composables/useGeolocation.ts`) and saves it on the row (`transactions.location_lat` / `location_lon`); a PWA cannot record positions in the background, only while the app is open. When the rows used for the zone have coordinates, the zone comes from those coordinates through an offline time-zone boundary lookup (a small library the planner picks and pins; it must work offline), which beats the zone the row was saved with, for this derivation only. A row's stored zone is never rewritten.

---

## 12. The Import page

- **Route and nav.** A page at `/import` with a nav item "Import" (the nav list is `src/stores/layout.ts`; its place in the list is the builder's call).
- **Drop zone.** One area that takes one file or many by drag and drop. Clicking it opens the system file dialog with several files selectable (Pavel: "Let's design for simple drag-and-drop area, but when you click on it, it opens a dialog in which it will let to open more than one file."). Later it also takes pasted screenshots and several photos of one receipt. On an Android phone with the app installed, files also arrive through "Send to" (§12.1).
- **Files.** The dropped files are listed with their detected format and what each brought ("Revolut CSV · 1,576 lines · Current, two pockets"), or "Not recognised" (no reader knows the format), or "Not readable" with the reason (a known format whose data cannot be read). Each can be downloaded again or removed (§12.1). When a Revolut statement's lines name pockets and no statement of those pockets is among the files, the list says so and offers to add them ("Add your pockets' statements too (Holiday, Rainy day): each pocket's lines and balance are then checked"; made-up pocket names). It does not block Review. Pavel, round 2: "if we detect that the user dropped a revolut-shaped statement, ask him to also supply pdfs and csv's from pockets."
- **Questions.** The first time, the account question (§11.2), and the cash-account, fee-category, tax-category and own-moves-category questions when first needed (§11.1).
- **The review table.**
  - Lines grouped by state (§9.1), "Waits for you" first and open; "Seen before" and "Dropped" folded.
  - Each line looks like a Transactions page row (the same label, category, ≈ amount), with the bank's text and the reason for its state.
  - **No clickable parts inside a row** (Pavel, 2026-11-29: "let's keep the clickability of subelements in a row to a minimum for now"): the row and its checkbox are the targets; category chips and other parts are not buttons.
  - A checkbox per line; Shift-click ticks or unticks a range (Pavel: "I want to select items using checkboxes (and use shift to select a range), and be able to submit them."); a group's checkbox ticks the group.
  - Clicking a line opens the transaction dialog itself (`src/components/transactions/dialog/TransactionDialog.vue`), pre-filled and titled "Edit imported line", as the mockup shows: the dialog already handles splits, two currencies, transfers, time zones and every picker. In place of Save it has two primary buttons: "Keep for import", which keeps the edit in the review because nothing is written until Import, and "Save now", which imports this one line at once through the same commit path (Pavel, 2026-11-29: "Maybe add two green buttons, one "Keep for import", and another "Save now"?"). The bank's raw line shows at the bottom, read-only.
  - **A crop of the PDF** next to the raw line (Pavel, 2026-11-29: "Maybe even a screenshot from pdf in addition?"): while the PDF is staged, the dialog shows the line's area of the page, rendered by pdf.js. Optional, built last.
    - (2026-12-09, Task P12, for Pavel, none confirmed by him.) Built: `renderArea` draws the row's area and `PdfCrop.vue` shows it under "The bank's line"; none while Hide amounts is on, since the image shows the amounts, and a group of merged or linked lines shows the crop of its first line that has a PDF area. When the PDF's bytes are missing or pdf.js fails there is no crop and the raw line stays.
  - Actions: Import selected, Import all as is, Ignore selected, Discard (§9.5); with several lines of one account selected, "Combine into one" (§9.8). **Secondary actions are outlined PrimeVue Buttons** (Pavel, 2026-11-29: ""Import all as is" has a border, I like it more. Please apply it to other similar buttons too."): "Ignore selected", "Discard", "Decide" and the file list's actions.
- **Partial imports.** Importing some lines leaves the rest staged; coming back to the page shows them.
- **After Import.** A summary of what happened, the balance check of §11.2 with the rows and lines that did not match, and "Undo this import" (§9.6).
- **Phone and PC.** The page works on both (CLAUDE.md "One phone width": phone below `md`). Shift-click ranges are a keyboard-and-mouse gesture; the builder picks the phone's range gesture.
- **pdf.js works offline** (Pavel, 2026-11-29: "I want 'pdfjs-dist, loaded only when a PDF is read' be available offline as well, not on-demand"). The pdf.js chunk and its worker are in the service worker's precache, downloaded at install like the rest of the app, so a PDF reads offline from the first visit; loading the chunk only when a PDF is read is about startup speed, not the network. Workbox skips files above `maximumFileSizeToCacheInBytes` (2 MiB by default) with only a warning (vite-plugin-pwa 1.2 makes that a build error, but only for the files its `globPatterns` take; a file no pattern takes is left out silently), so the plan's build check compares the built sizes of the chunk and the worker with the configured limit and asserts both are in the built precache manifest.

### 12.1 Files on this device, and Android's "Send to"

(2026-11-29: Pavel asked for this; "please make it sure to allow downloading reports that are kept on the device. In case the user accidentally deleted their copy, or it was delivered via 'Send to ...' option in Android.")

- **Download** (decided by Pavel, 2026-11-29). Every statement file the app keeps on the device can be downloaded again from the Import page, byte for byte, under its original name.
- **Files stay after Import** (Claude's call, confirmed by Pavel, 2026-11-29: "Good too."). Each dropped or received file keeps its bytes in the staging database (§6.3): a CSV's and an unrecognised file's as well as a PDF's. Import takes the committed lines out of staging and marks the file imported; it never deletes the file, which stays until Pavel removes it. The Import page lists every kept file under "Files on this device": its name, its source format, the period its lines cover (their first and last day, recorded when it is staged), its size, and whether it was imported (with the day) or is still in review. Each file has Download and Remove, outlined secondary Buttons (§12). Remove takes off the device the file and any of its lines still in review, never the lines recorded or the transactions it imported. A kept file dropped again while it is in review is not added twice; one not in review is read again into the review, as a file that had left staging was before, so its lines show as seen before. Discard keeps its meaning for the review (§9.5): the files no Import has read go with it; imported files stay. The files are never synced, uploaded or hashed: the staging database is not the app's database (§6.3). Storage grows with each kept file; the list shows each size.
- **Receiving files from Android's "Send to"** (Claude's reading, confirmed by Pavel, 2026-11-29: "Yup, correct, thanks."). The installed app registers as a Web Share Target for CSV and PDF files: the web manifest's `share_target` takes a POST of multipart form data with the files, and the service worker receives it, since the static site has no server. "Send to → Money Tracker" in another app (the bank's app, a file manager, a mail attachment) then opens the Import page with the files dropped, as a drop would. The service worker cannot write the staging database, so it keeps the received files in a small inbox in Cache Storage and redirects to the Import page; the page stages them through the store, as a drop does, and empties the inbox once they are staged. The app shows up in the share sheet only once it is installed on the phone (added to the home screen); a phone that installed it before the share target existed may need Chrome to update the installed app, or a reinstall, first (not checked). Received files are kept, listed and downloadable like dropped ones, which covers a file whose only copy came through "Send to".

---

## 13. Settings: the repository must be private

Under the GitHub provider's fields in Settings, a note says that the repository should be private, because it holds all the data, including the bank lines imports keep as they came: names, IBANs, ID numbers. Pavel: "Please add a note in the settings that the github repo better be private for that exact reason." It is built with the import, and it always shows, since Settings opens with no network call.

Validate, which already asks GitHub about the repository, also warns when GitHub says the repository is public (Pavel, 2026-11-29: build it).

---

## 14. Importing years of history

A year of one Revolut account is about 1,600 lines [checked]; Pavel plans to import years.

- **Batches of even size** (Pavel, 2026-11-29: "Make it ~150-300, maybe? If there are 302 lines to be imported, I'd rather have two similarly-sized batches, than one of 300 items, and one of 2."). N lines go in n = ⌈N / 300⌉ batches of ⌈N / n⌉ lines (302 lines: two batches of 151), each in one database transaction, so the lock is never held for seconds and the app stays usable.
- **One balance rebuild per account and batch.** A bulk path creates transactions and adds to existing ones without rebuilding balances per row, then calls `recalculateBalances(db, accountIds)` for the touched accounts.
- **Budget counts.** The bulk path either lets the budgets store's counter write each row's counts or leaves them to the store's background check after the import; the builder picks, with the budgets data design's rules for `budget_counts` in mind. (2026-11-29: Task 7 picked the counter: `TransactionsRepository.writeBatch` writes each written id's counts in the batch's database transaction, and rebuilds the balances of every account it touched once.)
- **Measure.** Import a year (about 1,600 lines) and three years (about 5,000) into the persisted database on a desktop browser, and report the times. The TASKS performance note (bulk inserts about 6× slower with the wider indexes) says where the time may go.

---

## 15. Later modes (each gets its own design)

- **idbank PDF (Armenia).** Russian text drawn in a cp1251 font without a Unicode map comes out garbled; re-encoding each string as cp1252 and decoding it as cp1251 repairs it [checked on extracted text]. Dates only; the operation amount and currency plus the account-side AMD amount, rounded to 0.10 AMD [checked], so matching uses the operation amount. Identical twins need occurrence counting. It uses the shared date and number module (§7.4) and the shared account ranking (§11.2).
- **bcc.kz PDF (Kazakhstan).** Dates only; operation amount and currency plus the KZT amount (1–2 % more than the operation amount at foreign online shops [checked]). Cells wrap in the middle of words and numbers, and rows split across pages [checked]. No running balance; identical twins exist. Pending lines exist too (Pavel: "Bcc.kz has similar behaviour."). Shared modules as above.
- **The other app's history.** Pavel: "Weird CSVs, iirc. Though a json can be too?" Its accounts and categories are mapped to the app's by rules and the memory; its rows are matched against rows Pavel typed in this app during the time he tracked in both.
- **Receipts.** Pavel: "The cheque must offer a UI dialog to adjust what was recognized by OCR, and the product lines that were matched to categories, and their prices. After all is more or less correct, user approves – and a new transaction gets created." Several photos of one long receipt, and several receipts at once. Reading them needs a vision AI model called from the browser with Pavel's own key (stored like the sync tokens). A receipt becomes one transaction split by category, and its items teach the memory. A receipt sets the time source `receipt` (§6.6).
- **Pasted screenshots** of a bank app's transaction list: the apps show times that the idbank, bcc and Revolut PDFs leave out. Also AI-read.
- **Open banking** (Pavel, 2026-11-29: "We need to be able to connect to Revolut's openbanking api."; in chat: "I want to also plan on adding openbanking api someday later"). The core's line shape takes an API source, with the bank's own transaction ids as line keys. What Revolut's API allows (who may connect, from a static PWA with no server) is not researched yet; this design makes no claim about it.

---

## 16. Open points, and the samples that would settle them

- **Pending → completed.** Whether a Revolut line keeps its Started Date, Amount and Description from pending to completed. *Sample:* the joint account's CSV exported again a few days after a payment was pending.
- **Currency exchanges.** What a Revolut exchange line looks like in the CSV and the PDF; none in a year of samples. *Sample:* an export covering an exchange between currency accounts.
- **Other app languages.** Whether Revolut's dates, numbers and line types change with other app languages; the shared module (§7.4) reads many date and number formats either way. *Sample:* an export in another language.
- **Which zone Revolut writes.** Whether the CSV's single zone follows the account or the phone's zone at export time. Until it is settled, a file's zone is chosen as §7.1 says, defaulting to Europe/Berlin. Time zones are being talked through in chat (Pavel: "I need you to explain to me what are the quirks with the timezones we may expect"). *Sample:* one month exported with the phone set to another zone.
- **The zone from a row's coordinates** (§11.4): Claude's call, asked in chat, not answered yet.
- **The savings statement's file-name number** (9 digits, not printed in the PDF) may identify the pocket; unknown.
- **Revolut's open banking API:** what it allows, to be researched before its design (§15).
- **idbank and bcc** (for their own design): an idbank statement of the EUR or USD account of the same month (to pair currency-sale legs), the English or Armenian template, and a recent bcc statement (the sample is from 2022).

Settled since the first draft: the one-currency transfer with a fee (§11.1); corrections, merged into main (§11.2); and the 18 points of the context page, all answered in round 2 (the decisions record, "Context page, round 2").

---

## 17. Calls made by Claude

Decisions Pavel did not state, for him to check. Each is labelled **sensible** or **may be controversial** and says what Pavel did with it: "confirmed in round 1" (OK on the review page), "confirmed in round 2" (OK on the context page), "confirmed in chat", or "decided by Pavel" with the round, when his answer changed it (the earlier call in brackets). Only the zone from a row's coordinates still waits for an answer.

### Matching
- **Sensible · confirmed in round 1.** "The same minute, seconds may be any" is implemented as the two moments, both converted to UTC, being no more than 60 seconds apart, so a receipt printed at 12:30:58 still pairs with a bank entry at 12:31:03; a comment in the code says why.
- **May be controversial · confirmed in round 1.** On a statement with dates only, a match found only at ±1 day waits for Pavel even when it is the only candidate; only an exact-date match goes in by itself. Each such decision is kept in the decision log.
- **Sensible · confirmed in round 1.** A two-currency row at the same moment whose account-side amount is within the currency pair's tolerance of a Revolut CSV line waits for Pavel as a likely match, so a foreign payment typed at the till is not duplicated when only the CSV is imported.
- **Sensible · confirmed in round 1.** A row with the same account and amount on the same day but more than 60 seconds away waits for Pavel, with "Two separate transactions" as its default, because it may be the same payment typed later; a row whose time came from "now" is named as the likely one.
- **Decided by Pavel, round 1** (was: a contradicting city removes weight). A city in the bank's line that agrees with the row's location adds weight; one that disagrees removes none, since it may be where the company is registered; an online merchant's lines ignore city signals (the proposal confirmed in round 2).
- **Sensible · confirmed in round 1.** Reverted lines and 0.00 lines are dropped and shown folded, never imported.
- **Decided by Pavel, in chat** (asked: wait like any other mismatch, or wait proposed as the same payment). A candidate exactly one hour off (±60 s, the same account and amount), as from a till clock that stays on winter time, waits, proposed as "probably the same payment, the till's clock is an hour off", with that choice pre-selected.
- **May be controversial · confirmed in round 2.** A card line of a Revolut PDF imported alone, dated by its booking date, looks for its row from the booking date back 5 days; a row found there waits for Pavel and never goes in by itself unless the CSV of the same period gives the exact minute.
- **Sensible · confirmed in round 2.** Equal bank lines and equal rows of one account are paired one to one in time order, so neither line is dropped and no row is paired twice.
- **Sensible · confirmed in round 2.** A row takes at most one bank-statement line of an account (the CSV, the PDF and the savings statements of one account are one family); a receipt can still add to the same row; lines Pavel combines by hand are the only exception.
- **Sensible · confirmed in round 2.** Every matching number lives in one module with a note why; the percentage applies only between two currencies and can be overridden per currency pair; payments in one currency keep exact amounts.
- **Decided by Pavel, round 2** (new). "Pick one of my rows…" lets Pavel pair a bank line with any of his rows of that account around that day, beyond the automatic windows; the row is corrected with the bank's amount and time, the change shown before Import, and the decision log records the pair as his choice.
- **May be controversial · confirmed in chat (after round 2).** Pavel can select several bank lines of one account and "Combine into one" transaction of their sum, or add them all to one of his rows; nothing combines lines by itself.

### Transfers and accounts
- **Sensible · confirmed in round 1.** Moves between Pavel's own Revolut accounts are paired into one transfer automatically when both lines are at the same second with opposite amounts (pocket ↔ Current, personal ↔ joint); a payment made from a pocket (three lines) becomes one transfer and one payment.
- **Decided by Pavel, round 1** (was: a typed transfer between banks is suggested, always waiting, unless a rule points elsewhere). A transfer between banks pairs automatically, still listed, only when the line's text names an identifier of one of Pavel's accounts; without such evidence it always waits.
- **Sensible.** Identifiers of Pavel's accounts (masked card numbers, IBANs) are kept as rules in the import rules table (Claude's call; not asked).
- **Decided by Pavel, round 1** (was: a lone first leg is not turned into a transfer). When the other side of a move between Pavel's own accounts arrives after the first side was imported alone as an expense or income, it is proposed as the other leg, turning the first into a transfer, and it waits for Pavel.
- **Sensible · confirmed in rounds 1 and 2.** The first import of a Revolut file asks which app account each product and pocket is and keeps the answers as rules; one shared module ranks the accounts in each part's currency for every bank format (lines already imported, a balance that continues, earlier answers, the same name), with no learning.
- **Sensible · confirmed in round 1.** A Revolut Deposit line is assigned to a pocket's account by the pocket name in its text; a line naming no known pocket waits for Pavel unless a savings statement in the review names it.
- **Sensible · confirmed in round 2.** Revolut's per-pocket savings statements are read in the first version: they assign Deposit lines to pockets and check each pocket's balance line by line, and alone they import that pocket's lines. When a statement's pockets have no statement among the dropped files, the files step asks for them, without blocking Review (decided by Pavel, round 2).
- **Sensible · confirmed in round 1, extended in round 2.** Balances are compared before Import (the file's running balance against the app's, in the review's header) and after Import (the app's balance next to the statement's last printed balance); each format's parser declares how its balance works (decided by Pavel, round 1); after Import the check lists Pavel's rows that no bank line matched and the bank lines ignored or still waiting (decided by Pavel, round 2). A difference never blocks the import.
- **May be controversial · confirmed in round 2.** When balances differ after Import, the check names as a possible cause an income in the file's period that no bank line made and that equals the difference, with a link to it, without calling it wrong, and offers to turn it into a correction (corrections are merged).
- **Sensible · confirmed in round 1.** A top-up from an external card with a fee is one transaction with unequal sides in one currency (the card paid Amount, Revolut received `Amount − Fee`), split into the top-up's part and a fee part with 0 on the receiving side.
- **Sensible · confirmed in round 1.** An ATM withdrawal becomes a transfer into a cash account; the first one in a currency asks which cash account, and the answer is kept as a rule.
- **Decided by Pavel, round 1 and in chat** (was: the nearest typed row within 12 hours). A new transaction from a Revolut line takes the zone of Pavel's rows in a journey covering that moment, else the zone of the nearest row he typed within 36 hours, else the statement's zone, shown as derived in the review.
- **Sensible · asked in chat, not answered yet.** When the rows used for that zone have coordinates, the zone comes from the coordinates through an offline time-zone boundary lookup, for this derivation only; a row's stored zone is never rewritten.
- **Sensible · confirmed in round 2.** One rule per question, a newer answer replacing the older; only the account of a part of a Revolut file keeps one answer per account.

### Categories and merchants
- **May be controversial · confirmed in rounds 1 and 2.** The import never creates a merchant by itself: a bank text with no known merchant comes in without one, and the review offers "new merchant '<text>'" only when no merchant has that name or other name, created only if Pavel ticks it.
- **May be controversial · confirmed in round 1.** A Revolut interest line becomes one income split into Interest (+Amount) and a tax part (−Fee), a negative part that triggers the dialog's existing warning for negative parts.
- **Decided by Pavel, round 1** (was: a fallback category "To sort" for every line nothing covers, so "Import all as is" never stops). "Import all as is" creates only complete transactions; a line missing a category or an account is incomplete and waits.
- **Sensible · confirmed in round 2.** An incomplete line that Pavel ticks on purpose gets the category "To sort", created the first time it is needed; with an empty memory this is how a first, years-long import gets in.
- **Sensible · confirmed in round 1.** Fee parts and withheld-tax parts go to categories Pavel picks the first time each is needed; the picks are kept as rules.
- **Sensible · confirmed in round 2** (round 1 rejected "the newest earlier payment for at least the refunded amount"). A refund takes the category of an earlier payment on the same account, to the same merchant or with the same bank text, for exactly the refunded amount within 90 days (the newest such); otherwise the usual guesses decide.
- **Decided by Pavel, round 2** (was: among equally alike earlier lines the newest decides). The last 10 lines of the most alike group decide: the 3 newest when they agree, otherwise the outcome with the highest sum of weights 10 (newest) down to 1, a tie going to the newer.
- **Decided by Pavel, round 2** (was: an amount within 20 % weighs least). Exactly the same amount is the strongest context, above the same account, so "PayPal −24.91" is guessed like the last "PayPal −24.91".
- **Sensible · confirmed in round 1, extended by Pavel.** A line that adds to a typed row fills only what the row lacks (the merchant, a foreign purchase side from the PDF, the import summary) and never changes its amounts, categories, account, place or note; its time gets more precise (a time from "now" takes the bank's moment once Pavel confirms; a typed time to the minute gains the bank's seconds).
- **Sensible · confirmed in round 2.** Where a transaction's time came from is a new column, `transactions.transaction_at_source`, with the values `typed`, `now`, `bank` and `receipt`, NULL for rows saved before it. (2026-12-09: a fifth value, `date`, a date only; see §6.6.)
- **Decided by Pavel, round 1** (was: the difference between Pavel's amount and the bank's goes into the largest part). Taking the bank's amount for a split row changes each part in proportion; the rounding remainder goes to the largest part.
- **Decided by Pavel, round 2** (was: a changed fee updates the transaction only while it holds what the import wrote). When Pavel's amount already holds the bank's amount plus the fee, the fee still goes into a fee part of its own, without a conflict; when his amount differs by anything the fee does not explain, the line is highlighted and waits.

### Time zones
- **Sensible · confirmed in round 1; to be discussed in chat.** Each Revolut CSV gets one zone: the one, among Europe/Berlin, this device's zone and the zones of the account's rows in the file's period, under which most of its lines (at least three) are already recorded, else Europe/Berlin; a file with no overlap, imported on a device outside Berlin's zone, shows the zone it assumed and lets Pavel change it before Import. Line keys and the 60-second match use the instants worked out from it.

### Storage and review
- **Sensible · confirmed in round 1.** A transaction created by an import takes an id derived from its line (`nameBasedId`), so two devices importing the same file end up with one row after sync; imported rows then sort at an arbitrary place among rows at exactly the same moment. (2026-11-29: the id is time-ordered as well, its time the line's moment, so the GitHub CSV files do not churn after an import, §6.5.) (2026-12-01, Task 18: except for history imported later, which shifts the files after it once, §6.5.)
- **Sensible · confirmed in round 1.** The review in progress is kept on the importing device only (a device-local table; since 2026-11-29 a second on-device database, §6.3), survives a reload, and is never synced.
- **Decided by Pavel, 2026-11-29** (new). Every statement file the app keeps on the device can be downloaded again from the Import page, byte for byte, under its original name (§12.1).
- **Sensible · confirmed in chat, 2026-11-29** ("Good too."). An imported file stays on the device after Import, listed under "Files on this device" with its format, period, size and state, with Download and Remove, until Pavel removes it; Import clears its staged lines, not the file (§12.1).
- **Sensible · confirmed in chat, 2026-11-29** ("Yup, correct, thanks."). "Send to" on Android reaches the app as a Web Share Target for CSV and PDF files: the service worker receives the POST, keeps the files in an inbox and opens the Import page, which stages them as a drop does (§12.1).
- **Sensible · confirmed in round 1.** `description__auto` keeps a short readable summary for the Auto note and search; the full raw lines live in the table of lines.
- **Decided by Pavel, round 1** (was: a Revolut PDF is read only together with its CSV). Every source imports on its own; the CSV and the PDF of one account recognise each other's recorded lines through the bridge, whichever came first.
- **Sensible · confirmed in round 1.** Unticking a line does not ignore it: unticked lines stay staged on the device, and ignoring is an explicit action that the table of lines remembers.
- **Sensible · confirmed in round 1.** A line whose transaction Pavel deleted is not offered again; it shows under "Seen before" and can be imported again by hand.
- **Sensible · confirmed in rounds 1 and 2.** A completed line is always recorded under its own key. It finds its pending row by account, Product and Started moment, with the amount within a tolerance (2026-11-29: also across sources, by the day where one side has no Started time, §7.1), and the pending row becomes `replaced`, pointing to the completed line's row, whatever changed in between. The transaction is updated only while the fields the pending line wrote still hold what it wrote, so a receipt's item parts do not block a bank update, which rescales them in proportion; if Pavel edited those fields, the update waits for him.
- **Sensible · confirmed in round 2.** Every recorded line keeps the decision log: what the app proposed, with each candidate's score and reasons, and what was chosen, by whom and when; synced, no screen yet.

### The review page
- **May be controversial · confirmed in round 1, extended by Pavel.** Clicking a line opens the transaction dialog itself, pre-filled and titled "Edit imported line", with two primary buttons, "Keep for import" and "Save now", in place of Save.
- **Sensible · words changed by Pavel in rounds 1 and 2.** A waiting line shows its default ("Default: adds the bank's data to your row at 18:30"), and "Decide" opens it in place with one button per choice: "Add to this row", "Use the bank's amount", "Two separate transactions", "Pick one of my rows…", "Ignore".
- **Decided by Pavel, round 1** (was: a category chip in a row opens the dialog). No part of a review row is clickable on its own; the row and its checkbox are the targets.
- **Decided by Pavel, round 1** (was: offered as optional new scope). "Undo this import" is built: it takes back exactly what one import did, while nothing has changed those rows since.
- **Decided by Pavel, round 1** (was: offered as optional new scope). Validate in Settings warns when GitHub says the repository is public.
- **Sensible · Pavel's suggestion in round 1; optional, built last.** The dialog for an imported line shows the line's area of the staged PDF page next to the raw line.

### Migrations
- **Decided by Pavel, after round 2** (was: Claude's own rule in round 1, new migrations only, from the wrong inference that Pavel kept real data). Migrations are edited in place while nothing is live: the two new columns go into `002_domain_schema.ts`, the import's tables into a new migration 010, and local databases and test remotes are reset after an in-place edit. (2026-11-29: the synced ones; the staging tables moved to a second on-device database, §6.3.)

---

## 18. Left to the builder

- Table and column names, indexes, the migration numbers, and the exact canonical text of each key.
- The common line shape and the parser interface, and how formats are detected.
- The shared date and number module's interface, and the list of formats it covers (from the Wikipedia article, §7.4).
- The shared account ranking's scores (§11.2).
- The normalization of bank text for `text_match` and for merchant-name matching.
- The default values in the tolerance module, within the order given in §8 and §10 (§8.6).
- The one-to-one assignment algorithm.
- The shape of a `decision` record (§6.1).
- The device-local staging table's shape.
- How the bulk path writes budget counts (§14).
- The fields and wording of the `description__auto` summary and of `autoNote.ts`.
- How rules are listed and edited on the Import page.
- The page layout within CLAUDE.md's UI rules, the nav position, and the phone's range-selection gesture.
- Adding `pdfjs-dist` (an exact version), loaded only when a PDF is read and precached for offline use (§12).
- The offline time-zone boundary library, pinned to an exact version (§11.4).
- How far around a line's day the "Pick one of my rows…" picker looks (§9.3).
