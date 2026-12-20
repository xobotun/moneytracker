# Money Tracker: MoneyLover import — design

> **Synthetic data.** Every amount, name, note, category, account name and other value in this file is synthetic (invented or generalised), never copied from a real export. Use only synthetic data in this file (MTKR-281). Counts of Pavel's real export are given as counts only.

**Status:** approved, 2026-12-19 (MTKR-366). Revised the same day after import-fixer-1's review of the merge rules (its findings B1–B6 and S1–S9 are applied; the coordinator checked B6, S1 and S4 in the code). Pavel answered the calls the same day: all as recommended except events, which are ignored (§15; his words in [2026-12-19-moneylover-decisions.md](2026-12-19-moneylover-decisions.md)). The rules are in [docs/stories/import-moneylover.md](../stories/import-moneylover.md) (prefix MLOVER).
**Built:** 2026-12-19 and 20 as MTKR-366's tasks 1–28 (map of the files: [docs/import-map.md](../import-map.md), "The MoneyLover import"). §16 records what was built as designed, the rulings made during the build, and the departures from this text; where a section below was changed by one, it says so.
**Scope:** reading MoneyLover's CSV export and merging it into the app's rows: augment, add, ignore, per MoneyLover account. It reuses the Import page, the staging database, the commit, Undo and the synced import tables of the bank import ([2026-11-28-import-design.md](2026-11-28-import-design.md), map in [docs/import-map.md](../import-map.md)).
**Sources:**
- MTKR-366, written by an earlier session, so its technical claims were checked here, each with a `path:line`.
- import-fixer-1's counts from Pavel's export matched against his app data (the seven Revolut accounts are the augment accounts, with 1,183 MoneyLover rows), and its review.
- The format, checked on the real export by this session (counts only).

---

## 1. What Pavel asked

- He and his wife keep using MoneyLover beside this app for a while, so imports are frequent full exports that also carry rows imported before.
- Per MoneyLover account, three outcomes: **augment** rows already in the app (mostly the note, maybe the category), **add** rows as they are (to copy the cash history), **ignore** for now.
- A re-import adds no duplicate and never overwrites a description he typed; a conflict goes to him.
- One bank charge that MoneyLover holds as several rows by category becomes one app row with category parts. Pavel: "doing splits manually is one of the reasons why we started to create this new app." Splits are the main value.
- He does not want the non-Revolut card account in the app yet (relayed by import-fixer-1).

## 2. The export

Checked on the real export:

- UTF-8 with a BOM, CRLF line ends, nine columns `ID, Note, Amount, Category, Account, Currency, Date, Event, Exclude Report`; no note spans two lines.
- `Date` is `DD/MM/YYYY`, no time. `Amount` is signed, dot decimal, at most two decimals.
- One file holds every account; each account has one currency. `ID` is the export's order and renumbers on every export: never a key.
- **A transfer row is told by its note** (the manager's ruling R-transfer-names, 2026-12-19, from counts of the real export). Its note, trimmed and in any letter case, starts with MoneyLover's own wording "Send to " (231 rows, all negative, all in one category) or "Received from " (231 rows, all positive, all in one other category). The two categories differ, and none of them is a built-in name one could guess, so no category name is written into the code: **the transfer categories are learned per file**, as the one category all "Send to" rows share and the one all "Received from" rows share. A row in a learned transfer category without that note (31 rows) is a transfer too, one-sided, its side by its sign, unless its note is MoneyLover's "Adjust Balance": a balance adjustment is never a transfer side, in any category (the manager's ruling m3, seam review of wave 2, narrowing point 2 of R-transfer-names). `Exclude Report` is no classifier: the ticket's "Exclude Report is True on transfers" holds for nearly all transfer rows, but many excluded rows are not transfers (balance adjustments and others). Fewer than half of the transfer notes name an account of the file exactly.
- **Balance adjustments** are told by the note, trimmed and in any letter case, MoneyLover's "Adjust Balance" (105 rows exactly; they sit in several categories), not by a category; fewer than half are excluded from reports.
- `Event` (a trip name) is kept in the line's `raw` and nowhere else: Pavel asked for events to be ignored (§15, `ml-events-to-journeys`).
- The transfer notes and the adjustment note are the export's language. The reader knows the English wording; in another language no transfer category is learned, and the rows read as plain rows, asked (§4). The category names need no language: they are learned.

---

## 3. Schema decisions (hardest to undo first)

### 3.1 Where the account mapping, its mode and Ignore live

The ticket's claim holds: `import_lines.account_id` is NOT NULL (`src/db/migrations/010_import.ts:31`), and the line's id includes it (`010_import.ts:29`, `importLineId` at `src/import/keys.ts:150-157`). So nothing of an ignored MoneyLover account can be recorded, and a recorded line is always under the app account its MoneyLover account maps to.

| Option | For | Against |
|---|---|---|
| **A. A part rule, the account name in plain (recommended; import-fixer-1 agrees).** The reader gives each row `product` = the MoneyLover account, so `partKeyOf` (`src/import/parts.ts:9-11`) makes one part per account, `moneylover-csv|<account>|<currency>|`. The account question asks it as it asks a Revolut part. `PartAnswer` already has `{ ignore: true }` (`src/import/types.ts:114`); the answer `{ account_id }` gains `mode: 'augment' \| 'add'`, kept in the rule's `outcome` (`ImportRuleOutcome`, `src/db/types.ts:421-427`, JSON). | Reuses the question, the rules list and the rule writers. No migration. | None found. |
| B. The same rule with the account name hashed by `nameBasedId`, as the ticket proposed. | Hides the account name. | Hashing exists for holders' names and IBANs (`src/import/identity.ts:13-31`), while part keys already keep pocket names in plain (`parts.ts:10`) and `import_lines.raw` keeps every field unmasked (`010_import.ts:40`; Pavel: "do not mask data"). A hash cannot be shown in the rules list, so Pavel could not tell which rule is which. |
| C. A new synced table of MoneyLover accounts. | Explicit. | A migration, `SYNC_TABLES` and `SYNC_COLUMNS` entries, for what a rule already holds. |

What goes with A:
- **Source.** The rule's `source` is `moneylover-csv` (the store writes `null` today for a source outside `STATEMENT_SOURCES`, `src/stores/importReview.ts:2481`).
- **No Revolut answering.** None of Revolut's answering applies to these parts: no identity, no opening balance, no `via`, no CSV alone. The ranking uses the currency, the name and the lines recorded.
- **Bound once recorded.** A MoneyLover account whose lines are recorded under an app account is that account's. Another answer is refused in plain words, as one statement on two accounts is (`recordedRefusal`, `src/import/oneStatement.ts`, STMT-03.33), because the recorded lines' ids hold the app account.
- **Rule ids.** A part rule's id holds its answer's account, or `ignore` (`ruleId`, `src/db/repositories/ImportRulesRepository.ts:53-65`).
  - Changing Ignore to an account, or one account to another before lines are recorded, makes a new rule. The old one is retired in the same write, as a statement part's `replaces` does.
  - The mode is not in the id, so changing it updates the rule in place.
  - Two devices that answer one account differently before a sync leave two live rules with no identity; the account question then asks, naming both accounts, as for MTKR-364's disagreeing answers (STMT-03.32). A mode-only change on one device against an account change on another is not asked: the rule ids differ (the mode is not in the id), so the sync merge settles it latest-wins and reports the conflict (T11 review).
- **Changing it later.** The mode and Ignore are changed in the Import page's rules list, where part rules are edited today. The change takes effect at the next build of the review. The mode decides only rows that match nothing and are not recorded.
- **Ignore** records nothing. The account's rows show folded under "Account ignored" and come in once the account is answered.
- **Pre-pick.** The question pre-picks, drawn derived, the app account the MoneyLover account's name and its lines recorded suggest. The mode:
  - Augment when that account has statement lines recorded;
  - Add when it is a cash account (`accounts.is_cash`, `src/db/migrations/002_domain_schema.ts:106`);
  - otherwise Ignore, and Ignore too when nothing suggests an account.

  So the non-Revolut card account, with no statement lines and not cash, starts as Ignore, as Pavel wants. The export holds about 35 accounts, of which 9 are mapped today; the others start as Ignore and cost no answer.
- **The count shown.** Before Import, each Add answer shows how many rows it creates ("42 new rows on Wallet"), so a wrong mapping is seen before anything is written (S9 (a); a call made, §14).

### 3.2 Line identity

**Key:** `ml|<date>|<signed amount>|<currency>` under the mapped app account, which the id holds (`importLineId(source, account, key, occurrence)`, `keys.ts:150-157`), plus the occurrence. The note, the category, the event and the MoneyLover account name stay out of the key.

The ticket put the MoneyLover account in the key. This design leaves it out, for two reasons. The app account is in the id already. And a MoneyLover account renamed, or a row moved in MoneyLover between two accounts that map to the same app account, keeps its key, so its rows stay seen before instead of all coming in again. The renamed account's part is asked again, pre-picked from its lines recorded (§3.1). A row moved between accounts that map to different app accounts is R8a (§8).

**Occurrence: pair by content, then by order.** This is not the bank import's "count, don't test" (`assignOccurrences`, `keys.ts:238`), because MoneyLover rows carry content that tells twins apart. Per key, the file's rows are paired with the live recorded lines of that key:
1. first a row with a recorded line whose `raw` holds the same MoneyLover account, note, category, event and Exclude Report;
2. then the rest in order: recorded lines by occurrence, the file's rows by their content (account, note, category, event, compared field by field as text in code units, so "Coffee" comes before "Coffee shop"), then by Exclude Report, then by their place in the file.

A paired row takes its recorded line's occurrence, and so its id. The rows left over are new and take the smallest occurrences no recorded line of the key holds, in step 2's order, so two exports, or two devices with the same lines recorded, number new twins alike. Exclude Report comes before the place so that two new rows differing only in it are numbered alike whatever their place. A recorded line left over is missing from this export (§8). The order is frozen once lines are recorded.

**A `replaced` line** (R8) keeps its occurrence, so no new row takes its id, but no row pairs with it and it is never missing: it already names the line that replaced it. A row of a replaced line's content that no live line of that content takes in step 1 was edited in MoneyLover and edited back: it skips step 2 and comes in new, for R8 to pair it with the line that replaced its own, instead of taking a twin's line by order. (Task 6 of the build, upheld in its review: paired with the replaced line, such a row would read as unchanged against a line no longer in use, and R14 would offer to delete the row the replacing line holds.)

The NOT NULL columns of a recorded line:
- `line_at_utc`: the date at 12:00 UTC. It feeds the time bits of the id of a row Add creates (`importTransactionId`, `keys.ts:202-206`), so it must not depend on the device's or the home zone, or two devices would make two ids.
- `text_match`: the note, normalised as bank text is.
- `kind`: `transfer` for a transfer row, else `other`.
- `raw`: the nine fields as the file gave them.
- `state`: `joined` (augment), `imported` (Add), `skipped` (ignored), or `replaced` (§8).

Counts behind this: 19 key groups hold twins, 16 of them on mapped accounts. In 11 groups (23 rows) the twins are identical in every column; in 8 groups (16 rows) they differ in note or category.

### 3.3 Link cardinality

**Several lines, one transaction.** This shape exists already: several `import_lines` rows name one `transaction_id` (`010_import.ts:11-13`), as a pair's two legs and a "Combine into one" group do (`src/import/commitPlan.ts:656-673`). A row created from several lines takes `importTransactionId` of them all (`keys.ts:202-206`). It is reused for:
- a split group joined to one bank row, each MoneyLover line `joined`;
- both MoneyLover sides of a transfer that land on one app transfer;
- a new transfer Add makes from a send row and a receive row.

**One line, several transactions** (one MoneyLover row covering several charges). 58 lines have such a candidate, against 54 splits, so refusing them needs a reason. Each option is checked against four needs: (1) a re-import finds the line, (2) each transaction keeps its own baseline, (3) all of the rows count as claimed, (4) Undo restores them all.

| Option | (1) | (2) | (3) | (4) | Notes |
|---|---|---|---|---|---|
| **A. One line row covering the others (recommended; import-fixer-1 agrees).** `transaction_id` is the covered row with the smallest id, the head. `written.covers` lists the others, each with its leg and what the line wrote on it (§3.5). | yes | yes | yes, once the MoneyLover claim reader reads `covers` | yes: the commit's record keeps every row it updates (`src/import/commit.ts:113-158`) | The foreign key is on the head only. A covered row deleted later is skipped by the readers, and a covered row other than the head is not found through `idx_import_lines_transaction`. Only the MoneyLover module reads `covers`. |
| B. One line row per covered row, the key suffixed per row. | needs a new pairing of N rows to one file row | yes | yes | yes | The rows' keys are not line keys, and their order changes when a covered row is deleted. |
| C. Refuse it: the line waits, and Pavel picks one of the rows. | yes | yes | no: the other rows stay unclaimed | yes | Loses the note on the other rows, for about 5 % of the rows. |
| D. A new synced link table (line, transaction, written). | yes | yes | yes | yes | Clean, but a migration and a new sync table for what option A gives. |

**A claim is a leg, not a transaction** (B1). A MoneyLover line holds the leg it took: the transaction and the account. Each line records that account in `written.leg`, and each `covers` entry its own. So once a transfer's send side has joined, its receive side still finds its own leg (T3). An M6 line needs it too, since its own `account_id` is not a leg of its row.

### 3.4 Where the category map lives

**Category map (recommended): a rule per MoneyLover category.** The rule is `pattern { type: 'ml_category', name }` → `outcome { category_id }` in `import_rules`, source `moneylover-csv`. It is synced, one rule per question (a non-part rule's id is its source and pattern, `ImportRulesRepository.ts:67`), so the newer answer replaces the older. A tag merge already redirects an outcome's `category_id` (`src/db/tagReferences.ts:75`).

It is asked once in a "MoneyLover categories" question, which lists only the categories of the rows that would write one (splits and Add rows, §6, §7). Each answer is pre-filled, drawn derived, with the app category that most of that MoneyLover category's **strict 1-to-1 matches with a single-part row** hold, when at least three rows agree. Pavel confirms or changes it. "No category" is allowed only for the transfer categories the file learned (§2). Counts: 522 such matches today, of which the majority category is right 77 % of the time, so the pre-fill is a proposal, never applied silently. With "at least three agree", 41 of the 52 uncontested splits have a member whose category gets no pre-fill. The question will therefore carry most split categories unanswered; that is expected, and the splits wait on it (S6 in §6.2).

Not the memory. The import design said another app's categories are "mapped by rules and the memory" (§10 and §15 there). But the memory counts a transaction's biggest part only (`mainCategory`, `src/import/memory.ts:458-466`), so it cannot learn the category of a split's smaller rows. This is a departure (§12).

**No event map.** Pavel picked "events are ignored" (`ml-events-to-journeys`, §15). There is no event question and no event rule, nothing writes a journey, and `OUTCOME_TAG_FIELDS` (`tagReferences.ts:75`) stays as it is. The Event column stays in `raw` only, where pairing twins by content still reads it (§3.2).

### 3.5 The baseline: "still holds what the line wrote"

The baseline is `import_lines.written` (`010_import.ts:41`). It is synced with the line (`import_lines` is in `SYNC_TABLES`, `src/sync/syncTables.ts:57`). `WrittenFields` (`src/import/types.ts:572-579`) gains:
- `leg`: the account of the leg the line holds (§3.3);
- `description__user`: the whole note field as written;
- `description_kept`: the part of that field that was Pavel's before ("Keep both", W3). An update never replaces it: it writes his kept part, "; ", then the new note;
- `amount__from`, `amount__to`, `transaction_at` (already there): only on a row Add created, which the line is the source of;
- `categories`: the whole parts list as written, only when the line wrote parts;
- `covers`: `{ transaction_id, leg, written }[]` (§3.3).

`writtenOf` (`src/import/reviewPatch.ts:1160-1185`) drops keys it does not know, so it must learn the new ones.

**"Still holds"** compares field by field:
- The note must be equal.
- The parts must hold the same categories, each at its written amount scaled by the row's total now over the total then, within one minor unit. The bank's own fee part (the one a statement line's `written.fee_part` names) is left out of the comparison. So a bank line that later rescales the parts in proportion (import design §9.3) or splits off its fee does not read as Pavel's edit.
- Tag ids on both sides go through `merged_into_id` first, as `editedSince` resolves the fee part's category (`reviewPatch.ts:1202-1216`), because a tag merge never rewrites `import_lines` (S1). So a category merged since is not Pavel's edit.

**A group is rewritten whole** (B2). Every line of a split, and a covers line's `covers` entries, records the whole note and parts list it wrote. An update made through any one of them (R2, R5) rewrites `written` on every line of the group, and in each `covers` entry, in the same Import. Otherwise the other lines' next change would read as Pavel's edit. Undo puts the rewritten lines back, as it does for any line an Import wrote over.

**Two devices importing the same export** write the same ids (`importLineId`, `importTransactionId`) and the same content: the occurrences and `written` come from the same file and the same synced rows. The brief's claim that the import "freezes stamps" does not hold. Every row is stamped with the Import's own moment (`commit.ts:244`). So the merge sees the row changed on both sides and settles it by the newest stamp, reporting a conflict (`src/sync/mergeEngine.ts:86-137`). The content is equal, so nothing is lost, except an Add row's zone where the two devices' typed rows or journeys differ before a sync (`zoneFor`, §7); the conflict note is the one already accepted here. This design accepts that, as the import design did (§6.5 there: "Will almost never happen"), and import-fixer-1 agrees. A sync rule that settles two rows differing only in their stamps without a report would be a change to sync for every table, outside this design.

### 3.6 Migrations

None is needed:
- `import_lines.source` has no CHECK (`010_import.ts:30`), and its states already cover joined, imported, skipped and replaced (`010_import.ts:35`). A `skipped` line cannot become `replaced` (`010_import.ts:46`), which R8b works with.
- `written`, `decision`, `pattern` and `outcome` are JSON (`010_import.ts:41-42, 60-61`).
- Staging stores the format as text and each line as JSON (`src/db/migrations/staging/001_import_staging.ts:23, 51-52`).

The types widen in TypeScript only: `ImportSource`, `ImportRulePattern`, `ImportRuleOutcome`, `WrittenFields`. Should the build find a need, it is a new migration (015, or staging 002), never an edit in place (the coordinator's instruction for this design).

---

## 4. How the engine is built

- **The reader.** `moneyloverCsv` joins `READERS` (`src/import/detect.ts:30`).
  - It recognises the nine column names in any order and letter case. `readStatement` already decodes a non-PDF as UTF-8, and `TextDecoder` drops the BOM (`detect.ts:89`). Revolut's reader needs Revolut's own columns (STMT-04.12), so neither reader takes the other's file.
  - Each row becomes a `ParsedLine`: `product` = account, `currency`, `date` as `YYYY-MM-DD`, the signed `amount`, `fee` 0, no balance, state `completed`, `text` = note, and `raw` = the nine fields. It gains an `ml` extra with the category, the transfer side (none for a balance adjustment), whether its category is a learned transfer category, and the adjustment flag; the event stays in `raw` only.
  - The transfer rows are found in two passes (R-transfer-names, §2): each row's note gives its side ("Send to " or "Received from "); the file's transfer categories are learned from those rows (a side whose rows do not share one category learns none); then a row in a learned category without the note is a one-sided transfer row, its side by its sign.
  - A row whose date or amount cannot be read is left out and named in the file's note, as Revolut's unread rows are (STMT-04.13). The file's balance model is `none`.
- **Its own classification.** A module of its own does it, not `lookUp`, `matchLines` or `pairTransfers`: those carry a statement's rules (holds, bridges, pending lines, one family per account). It produces review lines with the same groups, choices, kept edits and commit units, so the page, staging, `planCommit`, `writeCommit`, Undo and the decision log are reused.
- **Not a statement source.** `moneylover-csv` stays out of `STATEMENT_SOURCES` (`src/import/types.ts:20-24`). So a MoneyLover line never claims a row against a bank line (`claimedTransactionIds`, `src/db/repositories/ImportLinesRepository.ts:133-147`), and a bank line can still add to a row that a MoneyLover line wrote or augmented, as a receipt would (import design §7).
- **Never the amount or the time** of a row it matched. A MoneyLover line never writes the amount, the time, the account, the merchant, the place or the tags of such a row. The combined-group add path sets `bankAmount` and `bankTime` (`src/import/review.ts:2832-2845`), so it is not reused as it is. A row Add made is the line's own (§3.5), until a statement line holds it: then the bank's amount wins (R8, R14).
- **Not in the memory.** The memory's examples leave `moneylover-csv` lines out (`ImportLinesRepository.ts:160-176` reads every source today), so a MoneyLover note never votes on a bank line's guess.
- **One review with statements.** MoneyLover lines are matched against the app's database only. A MoneyLover line whose account has statement lines staged in its days waits quietly until those are imported or ignored. The review is built again after each Import, so the line then meets the rows the statement made.
- **The newest export wins, per MoneyLover account.** Staging a MoneyLover export takes out of the review the lines that older MoneyLover exports hold for the accounts the newer one holds, in the same staging transaction. Each choice moves to the line of the newer export with the same id. An older export left with no line in the review that no Import read leaves the device, as Discard treats such files (import design §9.5); an imported one stays kept. Two exports of different accounts (his and his wife's, or an export of a few accounts) both stay.
- **Readers of `import_lines` that mean statement lines.** This is the first source that is not a statement. Two readers take every source: `inPeriod` (`ImportLinesRepository.ts:119-130`) and `forTransactions` (`ImportLinesRepository.ts:202-211`). The build leaves `moneylover-csv` lines out of each use that means a bank line:
  - the after-Import lists of rows no bank line matched;
  - the balance checks;
  - the account ranking's recorded-lines evidence for a statement part;
  - the review's reads of a row's recorded lines (`linked`, fee parts, pending rows);
  - "the account's newest statement line" that M14 reads.

  One reader keeps MoneyLover lines on purpose: the "From the import of …" chip (`TransactionsRepository.ts:926-931`). `newestPerAccount` ("Imported so far", `ImportLinesRepository.ts:214-220`) kept them too until the final fix round, and reads statement lines only since (§16, the final review's m5).

---

## 5. Matching

**Candidates** for a MoneyLover row are the live legs on its mapped account in its currency: a two-currency row counts by its account side. A leg another MoneyLover line holds (§3.3: its `written.leg`, or a `covers` entry) is no candidate, with one exception. A leg held only by lines missing from this export (of the MoneyLover accounts the export holds, within its dates, §8) is a candidate for any new line (S2). Taking it records the old line `replaced` (R8, R8a).

The order of the matching:
1. Rows edited in MoneyLover are paired with their old lines (R8).
2. Exact 1-to-1 matches settle (M1, M2), except M6a.
3. Groups are looked for only among the rows and lines left (M7–M11).

The day is the row's local day in its own zone. Counts below are of the augment accounts, adjustments left out, under these windows (import-fixer-1's recount).

| # | Case | Outcome |
|---|---|---|
| M1 | One candidate on the row's date, the exact amount | Adds to that row, ticked. Count: 850 rows. |
| M2 | k MoneyLover twins and k candidates of one amount on one day | Paired one to one, the lines in file order to the rows in time order, ticked. Count: 10 rows. |
| M3 | No candidate on the date; one exactly a day away | Waits, that row proposed (import design §8.2). Count: 17 rows. |
| M3a | No candidate within a day; one 2 or 3 days away | Waits, that row proposed (B4). Count: 17 rows. |
| M4 | Several candidates on the date beyond the twins, or several at the nearest distance | Waits, no default. Count: 19 rows on the same day, plus 2 at 2–3 days. |
| M5 | Off by one minor unit (12.40 against 12.41) | Waits, that row proposed. |
| M5a | A near row: an unclaimed leg of its account and sign within a day, off by more than one minor unit and no more than the tolerance module's `nearAmount` (proposed: 5 % of the line, at least 2.00) | Never a match (import-fixer-1: more than a cent is "ask"). In either mode the line waits with that row offered under "Pick one of my rows…" and "Add as a new row"; no default. Count: 9 near misses within 0.50, 28 within 2.00. |
| M6 | A candidate only on another mapped account, same date and amount (the row was kept on the wrong MoneyLover account) | Waits, proposed as weaker: "Your row on Card". Taken, the line is recorded under its own mapped account, so its id stays stable; `written.leg` names the other account. |
| M6a | An M1 match whose note names, as a number, the total of another free leg of its account within a day, which a split with this line would complete exactly (S8) | The 1-to-1 match waits instead of ticking, with that split proposed beside it. Count: 0 today (3 rows would complete such a split, but no note names its total). |
| M7 | 2 to 5 unmatched lines of one account, one sign, within a day of one free leg, adding up exactly to it | A split, "These rows are one charge", waits proposed; never applied by itself. Counts: 54 legs (52 uncontested, 2 contested, M11); 40 groups of 2 rows, 12 of 3, 2 of 4; 52 on the bank's own day. |
| M8 | As M7, off by exactly one minor unit | Waits, highlighted (§6.2). Count: 2 such near misses. |
| M9 | As M7, off by more | No group; the lines go on as unmatched. |
| M10 | One unmatched line equal to the sum of 2 to 4 free legs of its account within a day | "Covers 3 of your rows", waits. Pre-selected when the rows share a merchant or a bank text; otherwise listed with no default, since the sum may be a coincidence. Counts: 58 lines, 7 of them with several groups (M11); 41 groups with one counterparty. No line is in both a split and a covers candidate. |
| M11 | Several M7 or M10 groups compete for the same lines or legs | Waits, listing them, no default. Only another group contests a group; a member's own one-to-one row (M3–M6, M5a, M6a's match) makes it "this row or this group" instead, also no default (§16, the acceptance re-run). |
| M12 | A transfer row (send or receive) | Matched on its own account like any row. An app transfer is a candidate through the leg on that account; nothing forces both sides onto one app transfer (§7). |
| M13 | The note, trimmed and in any letter case, is MoneyLover's balance adjustment | Ignore by default, recorded `skipped` on Import, in any mode. On an Add account, §14. |
| M14 | Unmatched; Augment; dated on or after the day of the account's newest statement line (statement sources only, §4), or the account has no statement lines at all | Waits quietly, folded under "Waits for the bank's statement"; nothing is recorded (§9). The newest statement day counts as not yet covered, since a statement can be exported mid-day (S3). Count: 1 row. |
| M15 | Unmatched; Augment; before that day (before the oldest statement line too; none today) | Waits: "Add as a new row", "Pick one of my rows…", "Ignore"; no default. Interest that MoneyLover lumps by week or month lands here; Pavel ignores it, and the skip is remembered. |
| M16 | Unmatched; Add | A new row (§7). It is ticked only when it has a category, no exact candidate within 3 days (M3, M3a, M4 make it wait) and no near row (M5a); else it waits (B4). One with no category waits for one (STAGE-08.19). |
| M17 | The account is ignored | Folded under "Account ignored"; nothing recorded. |

**One minor unit** is one step at the finer of the currency's finest decimals in the currency formats (`finestDecimals`: EUR 0.01, JPY 1, KWD 0.001, BTC 1 sat) and the scales the compared amounts were written at; M5, M8 and S3 share it (`unitScale`, `src/import/moneylover/numbers.ts`).

---

## 6. What a matched line writes, and conflicts

The tables give the outcomes Pavel's answers set (§15); a call's slug marks the rows it decided.

### 6.1 Augment, one line on one row

- **Note.** The note goes to `description__user`. MoneyLover's own transfer wording ("Send to <account>", "Received from <account>") is left out, and when nothing else is left, nothing is written.
- **A split's notes become one text** (S7):
  1. a number equal to the bank row's total is removed from each note ("Shop 18.00" on an 18.00 charge becomes "Shop");
  2. notes equal but for letter case are kept once;
  3. a note contained in another is dropped;
  4. the rest are joined by "; " in file order.

  Each line of the group records that whole text as its baseline (§3.5). Counts: 19 of 52 splits have notes that repeat each other, and 26 name the bank total.
- **Category** (`ml-category-on-augment`): MoneyLover's category is offered, never written by default.
- **No journey** (`ml-events-to-journeys`: events are ignored).
- **Nothing else.** Never the amount, the time, the account, the merchant, the place, the journey or the tags (§4).
- **Both apps side by side** (Pavel's remark on `ml-category-on-augment`: "show the category name and the note from both apps, for the user to not make the decision blindly"). Wherever a MoneyLover line sits beside an existing row, the review shows both apps' category name and note side by side, the app row's and MoneyLover's, also when they agree. That holds on a 1-to-1 match, on each covered row, on a conflict, and on every proposal: a row a day or a few days away, a near row, a row on another account, a split and a covers group. Where a split proposes parts, each MoneyLover row's category and note stand beside the row's own.

| # | The row now | Outcome |
|---|---|---|
| W1 | No description | The note is written; ticked. |
| W2 | The same description, or one that already holds MoneyLover's note as whole words (equal as S7 compares: case-insensitive; T7 call 1) | Nothing written. The line is recorded `joined`, with no `description__user` in `written`. |
| W3 | Another description, typed by Pavel (`ml-your-note-vs-moneylover`) | His stays and the line is ticked; it does not wait. "Use MoneyLover's" and "Keep both" are offered beside it. "Keep both" writes his, then "; ", then MoneyLover's, and records his part as `description_kept`, so no later update replaces it. Count: 2 such rows today; every purchase typed in both apps once both are used. |
| W4 | Its category is MoneyLover's, mapped | Nothing. |
| W5 | Another category (`ml-category-on-augment`) | Offered as "Use MoneyLover's category"; the line does not wait. |

### 6.2 Splits: category parts that add up to both totals

The rules (`assertParts`, `src/db/repositories/transactionRules.ts:78-107`, and "a category takes one part", `transactionRules.ts:231-236`):

| # | Case | Outcome |
|---|---|---|
| S1 | A confirmed split onto a row with one part | One part per mapped category, each at its lines' amounts on the account's side. Two lines of one category fold into one part. Count: 54 legs. |
| S1a | Every line of the group maps to one app category | No split: a plain augment of several lines (their notes joined as §6.1 says), its category as W4 and W5 say (S6). Count: 1 of the 11 splits whose categories are all pre-filled. |
| S2 | The row has a second total (a purchase in another currency, or a transfer's other side) | Each part's far amount is in proportion to its account-side amount, with the rounding remainder on the largest part (Pavel: "Maybe proportionally?", import design §9.3). The far total stays. Count: no split sits on a two-currency charge today. |
| S3 | The group is off by one minor unit (M8) | The row's totals stay; the difference goes to the largest part. |
| S4 | The row holds the bank's fee part | That part stays as the bank wrote it (`editedSince`, `reviewPatch.ts:1212-1223`, would otherwise read a change as Pavel's). The group equals the whole leg, fee included, so the fee comes out of its largest part (as MATCH-06.13 takes a fee from the main part alone). When that part is smaller than the fee, the group waits highlighted. A MoneyLover line in the fee category for exactly the fee is that fee part, not a second one (as MTKR-326). Count: 1 split today. |
| S5 | The row already has several parts that no line wrote (Pavel split it) | Waits: "Keep mine" (default), "Use MoneyLover's split". |
| S6 | A line of the group has no mapped category | The group waits on the category question (§3.4). Most splits will wait here on a first import. |
| S7 | One row for several charges (M10), confirmed (`ml-one-row-several-charges`) | The line is recorded once (§3.3, option A). The note is written on each covered row, as W1–W3 say for each. The category is offered on each, as W5 says. Count: 3 such groups include a two-currency charge; none has a fee part. |

---

## 7. Add, and transfers

**What Add creates.** An unmatched row on an Add account becomes a new row:
- its moment is noon of its date in the zone `zoneFor` gives (`src/import/zones.ts`), with `transaction_at_source` = `date` (import design §6.6);
- its category comes from the map; the note goes to `description__user`; no merchant and no journey are set;
- `description__auto` gets a short summary: "MoneyLover" and the category, so the dialog's Auto note says where the row came from.

**Transfers: each side on its own account.** This is import-fixer-1's advice, and it replaces item 6 of the ticket's model ("send, receive and fee join one app transaction"). Each send or receive row is matched on its own account. The counts behind it: of the send and receive pairs with both sides on mapped accounts, 125 land on one app transfer and 35 on two separate app rows. Most of those 35 are chains: MoneyLover wrote A→C where the bank went A→B→C through the current account (about 25 to the joint account, 2 from a pocket to cash), and 2 name the wrong one of two pockets. Matched side by side, each leg of a chain augments its own row.

| # | Case | Outcome |
|---|---|---|
| T1 | Send and receive both unmatched, both on Add accounts, same day, opposite amounts in one currency | One new transfer, its id from both lines; ticked when M16 allows. |
| T1a | As T1, with one or both sides on Augment accounts (both wait, M15) | Waits. The bank's transfers on the same route within 3 days are listed under "Pick one of my rows…", with no default (S5). "Add as a new row" on either side offers both as one new transfer, never two rows. Count: 10 such pairs, all moves between a current account and its savings pocket; for 9 of them the bank shows 1 to 5 same-route transfers within 3 days with other amounts, so they are MoneyLover's approximations rather than missing transfers. |
| T2 | As T1, in two currencies | One transfer with both amounts, only when each note names the other's MoneyLover account; else each is handled as T5 or T6. |
| T3 | One side on an Add account, its partner on an Augment account, the partner matched to a transfer whose other leg is on this side's account | This side matches that leg (M1); the claim is per leg (§3.3). Example: the ATM withdrawal's cash leg. Count: 2 of the 67 cash rows match today, both ATM transfers. |
| T4 | As T3, the partner not matched yet (it waits, quietly or asked) | This side waits with its partner and is never added alone. |
| T5 | As T3, the partner matched to a one-leg row (an expense or an income) | Waits, proposed as that row's other side (a lone first leg made a transfer, import design §8.5); never a second row. |
| T6 | The partner is on an ignored account, or has none | An expense or an income on the Add account, its category from the map (a transfer category must be mapped to one, else it waits). Count: 7 pairs have one side on an ignored account. |
| T3a | A transfer's partner matched to a transfer whose other leg is on this side's account, which matching did not give it (another line holds it, or its amount is out of reach in another currency): kind `partner_leg` | Waits, never added by itself: that row's leg is offered under "Pick one of my rows…" when free, nothing chosen. |
| T4a | Several candidate partners and nothing tells which: kind `partner_unclear` | Waits, the candidates offered, nothing chosen; Pavel's pick is kept in `MoneyLoverChoice.partner`. Ties are settled in this order: sides matched to one row, then twins by occurrence, then the account a note names. |
| T4b | The partner's MoneyLover account is answered with the same app account: kind `same_account` | Skipped by default (recorded `skipped`, as M13); the app has no transfer from an account to itself. |
| T5a | The partner went on to another transfer, through a third account (a chain), and this side is on an Add account: kind `chain_offers` | The account's free transfer legs from (or to) that third account within 3 days are offered under "Pick one of my rows…", nothing chosen; "Add as a new row" makes the lone row (T6). With none, the lone row as T6. |
| T7 | A fee row beside the send row | A plain row. On Augment it joins the send row in a split when the two add up to the bank's leg (M7) and that leg is a transfer: a group with a transfer row in it takes only the app's transfers (the acceptance re-run, §16). On Add it is a row of its own. Count: the file holds 1. |

---

## 8. Re-import

Every case compares four things: the file's row now, the row as last seen (`import_lines.raw`), what the line wrote (`written`), and the transaction now. A line is judged missing only when the export holds its MoneyLover account (`raw.Account`), its date lies between the export's first and last date, and the export is not older than the newest recorded MoneyLover line (R16, R17).

| # | File now against last seen | `written` against the transaction now | Outcome |
|---|---|---|---|
| R1 | Unchanged | any | Seen before; nothing written. An edit Pavel made since stands. |
| R2 | Note changed | The row still holds the written note | The note is updated, ticked: "Updates the note MoneyLover gave". In a group, every line's `written` is rewritten (§3.5). |
| R3 | Note changed | Pavel edited the note since (`ml-your-note-vs-moneylover`) | As W3: his stays, ticked, with MoneyLover's new note offered. |
| R4 | Note changed | The line wrote no note (W2, W3 kept his) | As on a first import (§6.1). |
| R5 | Category changed | The line wrote parts that the row still holds (§3.5) | The parts are rewritten, ticked; in a group, every line's `written` with them. |
| R6 | Category changed | The parts were edited since | Waits, both splits shown, "Keep mine" by default. |
| R7 | Category changed | The line wrote no category (W5) | The new category is offered as before. |
| R8 | Date or amount changed in MoneyLover, the same app account | — | The key changes, so the old line is missing and the row comes as new. Before any matching (§5), a new line and a missing line of the same app account, with the same MoneyLover account, note, category and event and the same date or the same amount, are taken for one row edited in MoneyLover. Then:<br>• If the old line made its row (Add) and no statement line holds that row, the line waits, proposing to update it: "Changed in MoneyLover: 12.40 → 14.20", the parts in proportion. It is never a ticked new row.<br>• If a statement line holds that row (O5), the bank's amount wins and no update is offered (B3); the new line takes the row as an augment would.<br>• If the old line augmented, the new line is matched afresh and may take its old leg (§5).<br>Several such pairs wait with no default. On Import the old line is recorded `replaced`, `replaced_by` the new one (`010_import.ts:35-36, 47`). |
| R8a | The row moved in MoneyLover to an account mapped to another app account | — | The new line is keyed under the other app account, and its old line is missing. The leg the old line held is a candidate for it (§5, S2), so it finds its row (typically an M6 row put right in MoneyLover); taking it records the old line `replaced`. |
| R8b | The old line of R8 or R8a was `skipped` | — | `replaced` cannot hold a skip (`010_import.ts:46`: a skipped line has no transaction). So the old line is deleted (tombstoned) and the new one recorded `skipped`, its decision carrying the skip (B6). |
| R9 | Unchanged | The transaction was deleted by Pavel | Seen before, "its transaction was deleted"; not offered again (import design §9.5). |
| R10 | Recorded `skipped` | — | Seen before, "Ignored earlier". |
| R11 | Two twins; one deleted in MoneyLover, the survivor unchanged | — | Pairing by content keeps the survivor on its own line. The other line is missing. |
| R12 | Two twins; one deleted, the survivor's note edited | — | Nothing pairs by content, so by order the survivor takes the other's occurrence. A key group where some row paired only by order and some line is missing waits as a whole: no update and no delete by default, both rows shown. |
| R13 | Missing, a line that augmented | — | The line and what it wrote stay; nothing asked. |
| R14 | Missing, a line that added a row, not taken by R8 or R8a | — | When a statement line holds that row (O5), as R13: the bank's row stays, nothing asked (B3). Otherwise it waits: "No longer in MoneyLover: delete the row it made" or "Keep it", no default. "Keep it" is remembered in the line's decision log (synced) and not asked again. |
| R15 | Identical twins (every column equal), one gone | — | The highest occurrence is the missing one; R13 or R14 as its line is. |
| R16 | The export is older: its last date is before the newest recorded MoneyLover line | — | Nothing is judged missing. Its rows are seen before or new (an older export changes nothing on a row seen before, and waits on a row it would tick, R8 aside). Limit C4: deleting the newest rows in MoneyLover makes every later export "older" until a newer row appears, so until then nothing is judged missing; accepted, as the criterion says. |
| R17 | The export covers a date range only, or some accounts only | — | Missing is judged only within its dates and its accounts. Limit C5, the mirror: deleting the earliest rows in MoneyLover is never asked about, since those days lie before the export's first day; accepted. |
| R18 | Two devices imported different exports before a sync, and one row got two lines | — | At the next import the row an Add made that no live line holds is a stray row, offered for deletion unticked; a leg two live lines hold is listed as a conflict and written through neither (§16, MLOVER-03.9). |

---

## 9. Both import orders

| # | Order | Outcome |
|---|---|---|
| O1 | Bank statement first, MoneyLover later | The normal case (§5–§7). |
| O2 | MoneyLover first, an Augment row on or after the account's newest statement day | It waits quietly in staging (device-local), unticked, and nothing synced is written. The bank's Import creates the row; the review is built again over the staged MoneyLover line, which then matches it (M1). If staging is discarded, the next export brings the row again. |
| O3 | MoneyLover first; an ATM withdrawal: Revolut send row (Augment) and Cash receive row (Add) | The send row waits (O2), so the cash row waits with it (T4). After the bank's ATM line makes the transfer into Cash, each matches its own leg (T3). |
| O4 | MoneyLover first; a cash income added because its partner is on an ignored account (T6); later the Revolut ATM line | Today the bank's lone-leg search reads statement lines only (`src/stores/importReview.ts:1058-1062`), so the ATM line would make a second cash leg. **The build widens that filter to MoneyLover lines** (import-fixer-1 agrees). Every line that matches no row of its own account reaches `loneLegFor` (`src/import/review.ts:2575-2583`). Then the ATM line proposes the added cash row as its other side and waits (import design §8.5), never a duplicate. Still to check in the plan, with a test: that this proposal wins over the new transfer the cash rule would make. |
| O5 | MoneyLover first; a row added on an account whose bank statements come later | The row has a date only, so the bank line meets it by its day as a confident candidate (`src/import/match.ts`, import design §8.2) and adds its own data: the time (source `bank`), the merchant, `description__auto`. From then on the bank's amount wins: MoneyLover never updates or deletes that row (R8, R14). A later "Use the bank's amount" rescales the parts in proportion, which §3.5 does not read as an edit. |

---

## 10. Undo, two tabs, arrival

- **Undo.** A MoneyLover Import goes through `writeCommit`, whose record keeps every field each update changes, whatever the field (`commit.ts:113-158`). So Undo:
  - puts back notes and parts;
  - deletes the rows Add created, and brings back a row deleted under R14;
  - forgets the lines it recorded, brings back an R8b line it deleted, and puts back the lines it wrote over (a group's rewritten baselines, R14's "Keep it").

  Undo is blocked once Pavel edits one of those rows or a sync brings changes (`undoBlockedIn`, `src/import/undo.ts`), as today. A wrong account mapping noticed later is the follow-up of §14.
- **Tombstones and sync.** A tombstone of an import line (a forgotten line, an R8b line deleted) that wins over a later edit of the line made on another device leaves Undo offered, as for deleted transactions. Two devices' tombstones of one import line are reported as a sync conflict: `import_lines` is not in `TOMBSTONES_SETTLED_TABLES` (`budget_moves` is), and this build does not add it (T3 review, deferred).
- **Two tabs.** The machinery is the bank import's: choices through `updateChoices`, and every commit builds the review again first and holds back a line that changed. A newer export staged in one tab takes the older export's lines out in one staging transaction; the other tab sees that at its next build, and its commit then says "This line is no longer in the review."
- **Arrival.** The drop zone and the file picker take the CSV as any file. The share target already accepts CSV (`vite.config.ts:106-113`), and `public/share-target-sw.js` never reads the content, so it needs no change. `fileTypeOf` (`src/import/fileType.ts:8-18`) learns the format, though its extension fallback already gives `text/csv`. The file list reads "MoneyLover CSV · 1,240 rows · 6 accounts".

---

## 11. The design checklist

1. **Where each piece of data lives.**
   - The file and its staged lines and choices: the staging database, device-local.
   - Recorded lines, their baselines and legs, the decision log, the account rules with their modes and the category rules: `import_lines` and `import_rules`, synced.
   - Notes and parts: `transactions`, synced.
2. **Sync, and leaks.** No new table. The two import tables are in `SYNC_TABLES` already (`src/sync/syncTables.ts:57-58`) and described in `SYNC_COLUMNS`. Staging is another database, never uploaded or hashed. Two devices write equal rows with different stamps (§3.5).
3. **A reload.** Staged lines and choices survive, as today. A crash mid-Import is the bank import's case: batches written stay, their lines are found again by their ids, and an incomplete record is never undone. An app update with a review in progress: the staged lines are JSON in staging; a reader change that changes a key would read them as new lines, so keys are frozen once written, as the bank keys are (`keys.ts:44`).
4. **Two tabs, two devices.** Two tabs: §10. Two devices: §3.5, R18, and two different answers for one account (§3.1, rule ids).
5. **Arrival.** Drop, picker and "Send to", as a statement arrives (§10). The file stays on the device for Download until Pavel removes it; an older export leaves the review (§4).
6. **Offline.** Everything. The reader uses PapaParse, which the Revolut reader already loads; there is no new lazy chunk to precache.
7. **Existing features touched.**
   - Balances: Augment changes no amounts and splits keep the totals; Add creates rows, and `writeBatch` rebuilds the touched accounts.
   - Budgets: a split changes the categories, so the budgets it counts in. `writeBatch` writes `budget_counts` through the counter. No journey is written, so no journey period changes.
   - Corrections: none. Adjustments are skipped, and after Import one correction is suggested (§14).
   - Tags: the category rules, which a merge redirects already (§3.4); merged ids resolved when baselines are compared (§3.5). No tag is created.
   - The bank import: claims are unchanged, and the memory leaves MoneyLover lines out (§4). The lone-leg search widens (O4). Two readers of `import_lines` that take every source must leave MoneyLover lines out where they mean statement lines (§4).
   - Undo: §10.
8. **Departures from CLAUDE.md:** none. Departures from the import design: §12. On migrations: none is needed; the coordinator asked for a new migration rather than an in-place edit, should one be needed. This design does not assume whether the app holds real data.

---

## 12. Departures from the import design

- **"One entry in a report must match to one transaction exactly"** (§2 there, a non-goal, "no summing of small lines"). Here several MoneyLover rows can make one row (a split), and one MoneyLover row can cover several rows. Pavel's rule was about bank statement lines; MoneyLover rows are another app's own grouping, and Pavel asked for the splits. Covering several rows was the call `ml-one-row-several-charges`, which Pavel confirmed on 2026-12-19 (§15).
- **"Nothing combines lines by itself: there is no automatic matching of sums"** (§9.8 there). Groups are found by their sums, but they are only proposed and always wait for confirmation (M7, M10).
- **"It never overwrites … categories, … note"** (§9.3 there). A confirmed split replaces the row's single part (S1). A note a MoneyLover line wrote is updated when MoneyLover changes it while the row still holds it (R2), as a completed line updates what its pending line wrote (§9.4 there).
- **"Mapped by rules and the memory"** (§10 and §15 there). By rules only (§3.4).
- **Pavel's date window** ("use the exact date, please. If there's no candidate, only then expand to ±1 day", §8.2 there, about a bank line with a date only). A MoneyLover row, typed by hand, is also offered a row 2 or 3 days away (M3a). Only when nothing is within a day, and only as a proposal that waits; what goes in by itself is still the exact date (M1). Pavel confirmed it on 2026-12-19 (`ml-date-window-proposal`, §15).

---

## 13. Stories

A new area: prefix **MLOVER** (six capitals, the gate's limit, `scripts/check-behaviour-change.mjs:77`), file `docs/stories/import-moneylover.md`, registered in `docs/stories/README.md`'s areas table. The README says a different concept gets its own prefix even on the same page, as receipt photos would get RECEIPT. MoneyLover's export is another app's history merged into rows, not a bank statement, and its rules (augment, modes, splits, missing rows) are its own. What it shares stays in its area and is cited by ID: the review and Undo (STAGE), the account question (STMT-03), the date-only matching of a bank line (MATCH). The rules were written into [docs/stories/import-moneylover.md](../stories/import-moneylover.md) on 2026-12-19, after Pavel's answers; that file is the one to keep current, and this table is the design's copy of it. A rule marked with a call's slug holds Pavel's answer to it.

| ID | Rule |
|---|---|
| MLOVER-01.1 | A CSV with MoneyLover's nine columns, in any order and case, BOM and CRLF included, is read as a MoneyLover export; another app's file is not taken for it, nor it for Revolut's. |
| MLOVER-01.2 | A row whose date or amount cannot be read is left out and named in the file's note; the rest is staged. |
| MLOVER-01.3 | A newer MoneyLover export takes out of the review the older ones' lines of the accounts it holds; each choice moves to the same line; an older export left with no line that no Import read leaves the device. |
| MLOVER-01.4 | A row's event is kept with its line as read and written nowhere (`ml-events-to-journeys`). |
| MLOVER-02.1 | Each MoneyLover account is asked once: an app account with Augment or Add, or Ignore; the answer is kept as a rule. |
| MLOVER-02.2 | The question pre-picks Augment for an account with bank statement lines recorded, Add for a cash account, and Ignore otherwise. |
| MLOVER-02.3 | An ignored account records nothing; its rows come in once it is answered. |
| MLOVER-02.4 | An account whose rows are recorded under an app account cannot be given another. |
| MLOVER-02.5 | A renamed MoneyLover account is asked again, pre-picked, and its rows are seen before. |
| MLOVER-02.6 | Before Import, each Add answer shows how many rows it creates. |
| MLOVER-02.7 | Changing an account's answer between Ignore and an account replaces its rule in one write; changing the mode updates it; two devices' different answers make the account asked. |
| MLOVER-03.1 | A row's identity is its app account, date, signed amount, currency and occurrence; the note, category, event and MoneyLover account are not part of it. |
| MLOVER-03.2 | Twins are paired with recorded lines by content first, then by order (R11, R12). |
| MLOVER-03.3 | A row seen before and unchanged writes nothing, and an edit made in the app since stands. |
| MLOVER-03.4 | A row no longer in an export (of an account the export holds, in its dates, the export not older): a row Add made asks to be deleted or kept, and a kept one is not asked again; an augmented row stays. |
| MLOVER-03.5 | A row whose date or amount changed in MoneyLover is taken for its old line: a row Add made is proposed for an update, never created again, and an augmenting line may take its old row again; the old line is recorded replaced. |
| MLOVER-03.6 | A row a bank line holds is never offered for deletion or an amount update from MoneyLover: the bank's amount wins. |
| MLOVER-03.7 | A row moved in MoneyLover to an account mapped to another app account finds the row its old line held. |
| MLOVER-03.8 | A row ignored before and edited in MoneyLover stays ignored. |
| MLOVER-04.1 | A row adds to the one row of its account, date and exact amount (M1, M2). |
| MLOVER-04.2 | With no row on its date, one a day away, then one 2 or 3 days away, one minor unit off, or one on another account is proposed and the row waits (M3–M6; `ml-date-window-proposal`). |
| MLOVER-04.3 | Each side of a transfer matches on its own account; nothing forces two sides onto one transaction. |
| MLOVER-04.4 | A leg (a transaction on one account) another MoneyLover row holds is no candidate, unless only rows missing from the export hold it; a bank line's hold is no obstacle. |
| MLOVER-04.5 | A row near a MoneyLover row (same account and sign, within a day, more than a minor unit off) is never matched, and in either mode the MoneyLover row waits with it offered. |
| MLOVER-04.6 | On an Add account, a row with an exact candidate within 3 days or a near row is never added ticked. |
| MLOVER-04.7 | A 1-to-1 match waits when its note names the total of another free row that a split with it would complete. |
| MLOVER-05.1 | 2 to 5 rows that add up to one row's leg are proposed as its split and wait; confirmed, they become its parts. Rows with a transfer row among them split only a transfer, other rows no transfer. |
| MLOVER-05.2 | A split folds equal categories into one part, keeps both totals (the far side in proportion), keeps the bank's fee part, and gives a one-unit difference to the largest part. |
| MLOVER-05.3 | A split onto a row Pavel split himself waits, keeping his by default. |
| MLOVER-05.4 | One row equal to 2 to 4 rows' sum is proposed as covering them and waits; confirmed, it is recorded once and its note goes on each row (`ml-one-row-several-charges`). A transfer row covers only transfers, another row no transfer. |
| MLOVER-05.5 | A group whose rows all map to one category is no split, but a plain augment. |
| MLOVER-05.6 | A split's notes become one description: the bank total taken out, repeats and contained notes dropped, the rest joined by "; ". |
| MLOVER-05.7 | Groupings that share a row wait listed, none chosen; one that only a member's own row competes with waits as "this row or this group", none chosen; a member's row that is the grouping's own, or another row's proposal, competes with nothing. |
| MLOVER-06.1 | The note fills an empty description; against a description Pavel typed, his stays, ticked, with MoneyLover's and "Keep both" offered (`ml-your-note-vs-moneylover`). |
| MLOVER-06.2 | A MoneyLover line never changes the amount, time, account, merchant, place or tags of a row it matched. |
| MLOVER-06.3 | A re-import updates what the line wrote while the row still holds it, else offers or waits as on a first import; a bank line's rescale or fee split is not counted as an edit. |
| MLOVER-06.4 | An update made through one line of a group rewrites the baseline of every line of the group. |
| MLOVER-06.5 | A category merged since is not counted as an edit. |
| MLOVER-06.6 | On a row matched one to one, MoneyLover's category is offered, never written by default (`ml-category-on-augment`). |
| MLOVER-06.7 | Wherever a MoneyLover row sits beside a row of the app (a match, a covered row, a conflict, a proposal), the review shows both apps' category name and note side by side, also when they agree (`ml-category-on-augment`). |
| MLOVER-07.1 | An unmatched Augment row on or after the day of the account's newest statement line, or on an account with none, waits quietly, and nothing synced is written. |
| MLOVER-07.2 | An unmatched Augment row before that day waits with Add, Pick and Ignore. |
| MLOVER-07.3 | An unmatched Add row becomes a row with a date only, its category from the map, its note as its description. |
| MLOVER-07.4 | Add makes one transfer of a send and a receive row; a side whose partner waits waits with it; a side whose partner matched a one-leg row is proposed as its other side (T1–T6). |
| MLOVER-07.5 | A bank line later meets an added row by its day, and an ATM line offers an added cash row as its other side, never a second leg (O4, O5). |
| MLOVER-07.6 | A transfer missing from the app waits with the bank's same-route transfers of 3 days around offered, no default. |
| MLOVER-08.1 | A balance adjustment is ignored by default and the skip is remembered; on an Add account, one correction is suggested after Import. |
| MLOVER-09.1 | Each MoneyLover category a line would write is asked once, pre-filled from strict one-to-one matches when three agree, and kept as a rule. |
| MLOVER-10.1 | Undo of a MoneyLover Import puts back notes, parts and the lines' baselines, deletes the rows it added and brings back the rows it deleted. |

---

## 14. Calls made (not for Pavel)

- **Sensible.** The rows a MoneyLover account holds are matched before its mode is read; the mode decides only rows that match nothing (the ticket's model, item 1).
- **Sensible.** A match is exact, or waits within one minor unit; groups go up to 5 lines (splits) and 4 rows (covers), the limits of import-fixer-1's search; the numbers live in the tolerance module.
- **Sensible.** A transfer's two sides match on their own accounts (import-fixer-1's advice, §7), and a fee row is not joined by itself (1 in the file).
- **Sensible.** The note joins the description; MoneyLover's own transfer wording is not written; a split's notes are cleaned and joined as §6.1 says.
- **Sensible.** No merchant is guessed for an added row; it gets an Auto note naming MoneyLover.
- **Sensible.** MoneyLover lines are no examples for the bank import's memory.
- **Sensible.** The newest export staged is the review's, per MoneyLover account; the choices made on the older one carry over.
- **Sensible** (B5, Pavel's word decides it). The pre-pick is Augment with statement lines, Add for a cash account, else Ignore; the non-Revolut card account starts as Ignore.
- **Sensible** (S9 (a)). The account question shows, before Import, how many rows each Add answer creates.
- **Sensible** (was call 2). "Adjust Balance" rows on an Add account are skipped, and the skip is remembered. After Import, when the account's balance differs from MoneyLover's, one balance correction is suggested, placed 1 ms after the account's last row dated on or before the export's last day, in that row's zone, holding MoneyLover's balance at the end of that day (T20 review M4: a correction at "today" would double-count a row from a zone twelve hours west). A correction per row would pin the balance at each date, and an expense or income would count in budgets. Today this is 3 rows on cash. It is cheap to change later.
- **May be controversial.** Two devices importing the same export before a sync give a conflict report for equal rows (§3.5); changing sync for it is out of scope.
- **May be controversial.** Only English notes are understood: the transfer wording, from which the transfer categories are learned (§2), and the adjustment note; in another language's export those rows read as plain rows, asked.
- **Follow-up outside this build** (S9 (b), the coordinator files the ticket): "Forget this MoneyLover account's lines", which tombstones an account's lines and offers to delete the rows its Add lines made.

---

## 15. Calls for Pavel, and his answers

The calls page: [docs/artifacts/2026-12-19-moneylover-calls](../artifacts/2026-12-19-moneylover-calls/index.html) (claude.ai: https://claude.ai/artifact/Ba3ajAUnB8E6dW9MtKZ1rP).

The call texts are as the page asked them (import-fixer-1's texts; call 6 the coordinator's). Each heading carries the call's slug, which the calls page used as the answer id. Call 2 ("Adjust Balance") became a call made (§14). Under each call, Pavel's pick and his words, verbatim, answered on the page on 2026-12-19; the record is [2026-12-19-moneylover-decisions.md](2026-12-19-moneylover-decisions.md), and the saved answers are in the page's `db/answers.json`.

### Call 1. Categories on rows you already have. `ml-category-on-augment`
When a MoneyLover row fills in an existing row (not a split), the app keeps the row's category and shows MoneyLover's beside it as "Use MoneyLover's category", one click away; the row does not wait for an answer. The alternative: replace the row's category with MoneyLover's (through your category map) whenever they differ. Example: the bank row is in Groceries and MoneyLover says Household for the same 12.40. With the recommendation it stays Groceries, with Household offered. Recommendation: keep yours and offer. The two apps' categories agree only about three times in four, so replacing would put about one matched row in four into the wrong category. A wrong guess costs fixing those rows by hand (if it replaces), or one click per row you would rather take from MoneyLover (if it offers). Splits are not affected: a split you confirm always takes MoneyLover's categories as its parts.

**Pavel, 2026-12-19: OK.** "Yup. And most of all, show the category name and the note from both apps, for the user to not make the decision blindly." Built as recommended, with both apps' category name and note shown side by side (§6.1, MLOVER-06.7).

### Call 3. Trips (MoneyLover events) to journeys. `ml-events-to-journeys`
A MoneyLover row can carry an event, a trip name. The app would ask once per event which journey it is (one you have, a new one, or none), remember the answer, and set that journey on matched and added rows that have no journey yet; a row with a journey keeps it. The alternative: events are ignored, and journeys stay only what you set in this app. Example: rows with the event "Lisbon trip" get your journey "Lisbon". Recommendation: map them; the export holds only five events, so it is five answers, once. A wrong guess either puts rows into a trip they don't belong to, which changes what that trip's period counts in budgets, or leaves trip rows without their journey until you set it by hand.

**Pavel, 2026-12-19: Change.** "Never used that feature in MoneyLover to its fullest, please ignore." Events are ignored: no event question, no event rule, no journey written; the Event column stays in `raw` only (§3.4, MLOVER-01.4).

### Call 4. One MoneyLover row for several bank charges. `ml-one-row-several-charges`
Sometimes one MoneyLover row stands for several bank charges, for example "Taxi to the airport" for 30.00 against two charges of 18.00 and 12.00. The app proposes such a group and you confirm it. Once confirmed, the app copies the note to each charge (and offers the category, as for any row). The alternatives: only the first charge gets the note and the others are just marked as covered; or such groups are never proposed and the row waits for you to pick one charge by hand. Recommendation: copy the note to each charge, so every row says what it was. A wrong guess costs the same note repeated on rows it didn't belong to (copy), rows left without a note (first only), or about 60 rows of today's export to handle by hand (never proposed). Your rule for bank statements, "one entry must match one transaction exactly", stays as it is for statements; this is MoneyLover's own grouping, which is why each group waits for your confirmation.

**Pavel, 2026-12-19: OK.** "Yeah, MoneyLover stuff is logged manually, so the user sometimes groups data together, and sometimes not. And sometimes spreads by categories." Built as recommended (S7, MLOVER-05.4).

### Call 5. Your own note against MoneyLover's. `ml-your-note-vs-moneylover`
If you type the same purchase in both apps, the two notes will often differ in wording. When a MoneyLover row matches a row whose note you typed in this app, the app would keep your note, tick the row, and show MoneyLover's note beside it as "Use MoneyLover's" or "Keep both"; the row does not wait. The alternative: such a row waits until you choose Keep mine, Use MoneyLover's or Keep both. Example: you typed "Bread and milk" here and "Bakery" in MoneyLover for the same 3.80. With the recommendation the row keeps "Bread and milk", ticked, with "Bakery" one click away. Recommendation: keep yours ticked and offer MoneyLover's. Your note is never overwritten either way, and waiting would stop every import on such rows. A wrong guess costs a click per such row at every import (wait), or MoneyLover notes you wanted staying unused unless you look (offer). The same applies when you edit a note here after MoneyLover gave it, and MoneyLover's note then changes too.

**Pavel, 2026-12-19: OK**, no comment. Built as recommended (W3, R3, MLOVER-06.1).

### Call 6. A MoneyLover row a few days away from its bank row. `ml-date-window-proposal`

This goes beyond one of your earlier answers, which is why it is asked. For bank statements with dates only you said: "use the exact date, please. If there's no candidate, only then expand to ±1 day."

A MoneyLover row is typed by hand, so its date is sometimes a few days off the bank's. When a MoneyLover row finds no bank row with the same amount on its own day or the day next to it, the app looks 2 or 3 days further. If it finds exactly one row with the same amount there, it proposes it, and the row waits for your confirmation; it never goes in by itself.

The alternative: stop at ±1 day, as for bank lines. Such rows then get nothing proposed and wait for you to pick a row by hand. On an account you add as it is, they still wait, unticked, so nothing is added twice either way.

In both cases, a MoneyLover row with such a row nearby is never added ticked.

Example that matches: you typed a 25.00 dinner in MoneyLover on Friday, and the bank booked it on Monday; the app proposes Monday's 25.00 row. Example that doesn't: a 25.00 row four days away, or two 25.00 rows within three days (then you pick).

Recommendation: propose them, waiting. Count: 19 rows of today's export are in this position: 17 would get a proposal, and 2 have several such rows to pick from. A wrong guess costs a few proposals you turn down (if it proposes), or about 17 rows to pick by hand at the first import, and later the same for every purchase typed a few days apart in the two apps (if it stops at ±1 day).

**Pavel, 2026-12-19: OK.** "Yes, the app should propose, but not autoconfirm. Stuff in MoneyLover is logged by hand, so there will eventually be an error, unlike in official Revolut statements." Built as recommended (M3a, M16, MLOVER-04.2, MLOVER-04.6).

### What the plan builds

Every call is built as Pavel answered it.

| Call | Pavel's pick | Built as |
|---|---|---|
| `ml-category-on-augment` | OK, with both apps shown | W5, R7, S7, MLOVER-06.6: MoneyLover's category offered on a 1-to-1 or covered row, never written by default; the line does not wait. Splits write their parts (S1). Both apps' category name and note side by side wherever a MoneyLover row sits beside a row of the app (§6.1, MLOVER-06.7). |
| `ml-events-to-journeys` | Change: ignore events | No event question, no `ml_event` rule, no `journey_id` in `written`, `OUTCOME_TAG_FIELDS` untouched; the Event column in `raw` only (§3.4, MLOVER-01.4). |
| `ml-one-row-several-charges` | OK | S7, MLOVER-05.4: the group proposed and confirmed by Pavel; the note written on every covered row, each with its own baseline in `covers`. |
| `ml-your-note-vs-moneylover` | OK | W3, R3, MLOVER-06.1: his note stays, the line ticked, "Use MoneyLover's" and "Keep both" offered. |
| `ml-date-window-proposal` | OK | M3a, M16, MLOVER-04.2, MLOVER-04.6: one exact row 2–3 days away is proposed, waiting; on an Add account a row with an exact candidate within 3 days is never ticked. |

---

## 16. The build: what was built, the rulings made during it, and the departures

Built as MTKR-366's tasks 1–28 (2026-12-19 and 20), on the design above and Pavel's answers (§15). The files are in [docs/import-map.md](../import-map.md), "The MoneyLover import". Everything in §2–§10 was built as written except what this section names. The rulings were the build manager's, made on counts of the real export (counts only) and on the reviews; none changes a call Pavel answered.

**Rulings that changed the text above** (each is applied in the section it touches):
- **R-transfer-names and its narrowing.** Transfer rows are told by their notes, and the transfer categories are learned per file (`ml.transfer_category`, `MoneyLoverReview.transferCategories`; §2, §4). A balance adjustment is never a transfer side (the seam review's m3; §2, §4).
- **One minor unit** is `unitScale`, one copy in `numbers.ts`, reading `finestDecimals` from the currency formats (so BTC is a satoshi, 8 decimals), and one note-number reader, `noteNumber`, used by matching, groups and splits (the seam review's m1, m2; §5).
- **Transfers** (T12 review): sides matched to one row first, then twins by occurrence, a note naming one candidate picks it, else the side waits with no default (`partner_unclear`); a self-transfer is skipped (`same_account`); a chain offers the account's free legs (`chain_offers`); a partner's transfer whose leg on this side's account matching did not give is offered (`partner_leg`) (§7).
- **Only a MoneyLover transfer row may be a lone leg** for a bank ATM line (T10 review I1); the pair of twins on one account is settled in `pairs.ts` (`twinOfTie`).
- **Notes.** W2 is case-insensitive and also holds when his note holds MoneyLover's as whole words; an erased note is his edit, kept empty, MoneyLover's offered (T7 review). The note of a transfer row's two legs is one note group, joined as S7 does (T15 review I3).
- **Amounts and times.** R8 changes a row's amount or time only while the row still holds what the line wrote; a typed amount or a typed time is his edit, so MoneyLover's change is offered as a conflict with both values, never an overwrite (T15 review I2). A fee-only row keeps its own category; MoneyLover's category goes on each covered row that can take it (T15 review I1).
- **Re-import** (T13 review): the newest export holding the line's MoneyLover account judges what is missing, or else the newest holding its app account; folded accounts judge nothing; an older export's window runs to the newest recorded day and nothing in it is asked, and it never ticks an R8 result or a row it has not seen (it waits) (§8, R16). A row an Add made that no live line holds (two devices, a sync, an R8 edit) is offered for deletion unticked, a stray row (MLOVER-03.9); a leg two live lines hold is listed as a conflict and written through neither. T17 fills `left_lines` of a MoneyLover file as it does for the bank.
- **A forgotten line already gone** is left out of the record and the tombstone, and the unit is not refused (T3 review I1); a `rewritten` line deleted at the Import's own stamp counts as left by it, so `undoBlockedIn` does not block Undo for it (F3).
- **Folded lines wait nowhere** (F10): the Import all counts, the unfinished-import banner and the result leave them out; the banner shows whenever a file is in review, and says what holds the folded lines (T24 review). A fold is within `proposeDays` of a staged statement day of the line's account (F11).
- **Newest export wins** is made in the store when an export is staged and when an Undo puts MoneyLover lines back (`supersedeAllIn`); choices of lines with no staged line live in staging's `ml_missing` and move to the export that shows the line now (T19, T20 reviews).
- **Add pre-picks.** An Add that is only pre-picked creates rows, so the account question holds until Pavel confirms it; Augment and Ignore pre-picks go straight to the review (T19 ruling). The count shown for an Add includes the rows waiting for a category, with how many (T22 review I1; MLOVER-02.6).
- **Two MoneyLover lines on one row** (T17 review I1): a MoneyLover unit on a row a bank unit writes is held back to the next review. One unit per row stays the planner's invariant.
- **The balance correction** (F14, T20 review M1, M4): every MoneyLover account answered Add onto one app account is summed, against the app's balance at the end of the export's last day, set 1 ms after the account's last row up to that day (§14); none when the export does not reach back to the earliest recorded line of those accounts (R17), or for two exports.
- **Stale ticks** (T20 review I1): a tick or decision on a MoneyLover line is written only under the ref the rebuilt review shows it by; a tick only while its choice is unchanged; else it is refused, "This line is no longer in the review."
- **Property and sample tests.** The property test runs a measured list of seeds (F6); the sample test reads Pavel's export only through `npm run test:samples` and asserts counts and booleans (F6, T14).

**Departures from §3–§14 that are not rulings.** None.

**Limits kept, as the design's criterion says:** R16/R17's C4 and C5 (§8); two cash transfer legs of the same amount on one day on two different cash accounts still tie (the seam fixer's concern); no cap on contested groups (counts of the real export: at most 12 rows on one day per account and sign, 48 in any 7-day window).

**The groups fix and the acceptance run** (after the browser pass):
- This fix kept transfer rows (`ml.transfer !== null`) out of every split and cover. The acceptance re-run's ruling below replaces that and brings T7 back.
- A contested line offers each competing grouping, through `MoneyLoverChoice.join`; one offer writes one grouping and the other returns to the pool. The choice survives a rebuild and a newer export.
- Acceptance run (import-fixer-1, the real export against a copy of Pavel's data, counts only): pass, 0 violations. 1,710 lines; 567 ticked one-to-one augments and 146 two-ref transfer lines (about 857 rows against M1's 850 plus M2's 10); 32 adjustments skipped; 34 proposals 1–3 days away (as expected); 8 M6; 19 M5a and 2 M5; 656 lines folded on ignored accounts; the Cash account's second run made 62 creates, 3 skips and the ATM pair (67). Plan: 747 units, 491 updates writing `description__user` only; no typed value overwritten, no category change on one-to-one rows, no amount, time or account patch; no created row beside a same-amount row within 3 days. A second run gave 0 units both ways. The run showed 67 contested group lines against 21 in the model, which the groups fix then addressed.

**The acceptance re-run and the second groups fix** (2026-12-20; the manager's rulings, and the fixer's calls marked as such):
- The re-run (import-fixer-1, counts only) showed 46 contested lines where the same rules give 8. The candidate groups were the model's (54 splits, 38 covers of plain rows), but 25 groupings that share no line and no row with another grouping were shown contested. It also found that 17 real covers are one MoneyLover move over two or three bank transfers on one route, and that T7 is real.
- **What competed.** A counts-only probe over the export (the bank's CSV statements standing in for the app's rows, so the counts are near the run's, not equal) found the competitor of every such grouping: a member's own one-to-one row, M5a's near row in all but one case, and a row a day away (M3) in the other. In about half of them that row was the grouping's own (a member near the charge it is a part of). No M6a hint was made, and no other line's proposal took a grouping's row.
- **Transfer rows (the manager's ruling; supersedes the first groups fix).** A MoneyLover transfer row joins a split or a cover only when every bank row in it is a transfer (both accounts set); a plain row only when none is; T7 comes back.
  - *The fixer's call (may be controversial): the rule is read per group, not per row.* A split or a cover with a MoneyLover transfer row in it takes only the app's transfers; a group with no transfer row takes no transfer. Read per row, T7 could not come back, since its fee row is a plain row on a transfer. So a send row with its plain fee row splits the transfer that paid both (T7, §7), a transfer row covers several bank transfers of one move, and a transfer row never joins a card payment's split.
  - *The fixer's call (sensible):* M6a's hint keeps to the same rule.
- **Contested means a real overlap (the manager's rulings).** Only another grouping that shares a line or a leg contests a grouping. An M6a hint whose note names no total contests nothing: `splitHint` makes a hint only when the note names its total, so none such is ever made. A grouping that competes only with a member's own one-to-one row (M3–M6, M4, M5a, or M6a's match) offers "this row" against "this group". Each line is then shown alone as a contested line is, with every option and none chosen. The line with its own row reads "Your row of 6 Nov alone, or this group: with 1 more MoneyLover row it is one charge on your row of 7 Nov. None is chosen." The group's other lines read "This group, or MoneyLover's “Seeds” of 6 Nov alone on a row of yours: …". The words are the fixer's.
  - *The fixer's call (may be controversial): a member's row that is one of the grouping's own competes with nothing,* and the grouping is shown whole. This was about half of the lone groupings in the probe. The cost: a split member near its own charge can no longer pick that row alone from the split's line, and a cover whose line is near one of its own rows is pre-picked when the rows share a counterparty.
  - *The fixer's call (sensible): another line's proposal on one of a grouping's rows is no grouping, so it contests nothing.* The grouping is shown whole, the cover is not pre-selected on that row, and the proposal is not pre-selected either.
  - On the probe's stand-in data, the lone groupings shown apart fell from 19 to 9 (all "this row or this group"), and the contested lines from 58 to 28. The rest are real overlaps there. The real count needs the acceptance run again.
- **Limit kept (the fixer's call).** When both sides of one MoneyLover move are confirmed as covers of the same bank transfers, the plan refuses neither, and one Import writes one of them (one unit per row, as for any second unit on a row). The other stays staged, and the next Import writes it (`review.spec.ts`, the transfer cover test). Merging the two into one outcome, as one-to-one transfer sides are (I3), would change the outcome contract.

**The final fix round** (2026-12-20; the manager's rulings on the final review of main 36dec36c and on the final browser pass, and the fixer's calls marked as such):
- **A recorded line's grouping is settled.** A row still staged never pairs with a line its own export gave at an earlier Import (`StagedFile.left_lines`, read by `keyMoneyLover` as `MlKeyInput.left`): that line holds its occurrence and is no missing candidate, and the row is new. So the leftover of a contested grouping (the third of three rows that fit one charge two ways) no longer took the recorded "seeds" line by order and rewrote the split's note and parts (R2/R5), and the twin left staged after its twin went in is added, not seen (MLOVER-03.2). A new line meets a recorded grouping's row only through R1–R18. The exclusion is per row: a row of another export of the same key group (another MoneyLover account on the same app account, a newer export) still takes the line (the final review's I2), and a MoneyLover export staged again from its kept record starts with no `left_lines` (`ImportStagingRepository.addFileIn`), so an export dropped again after its Import is all seen before (the final review's C1).
- **"Changed in MoneyLover" ignored (I1).** Ignoring R8's update of a row an Add made records the old line `replaced` by the new, skipped line in the same Import (the skip outcome's `replaces`). A line replaced by a skipped line still holds its row (`ignoredChanges`, `match.ts`): it is never missing, never a stray row, and no candidate for another line. A later edit of that row in MoneyLover stays ignored (R8b), and the old line's `replaced_by` moves onto the newest skipped line. The row is never offered for deletion while MoneyLover has the edited row (MLOVER-03.5).
  - *The fixer's call (may be controversial):* once the change is ignored, nothing more is asked about that row: a later edit stays ignored (R8b, as for any ignored row), and if MoneyLover later deletes the row, nothing is asked (the row stays, as R13). Asking again would need R8 to pair a new line with a `replaced` line.
  - *The fixer's call (sensible):* Ignore selected never takes a MoneyLover line (store contract G4), so only the line's own Ignore records the replacement.
- **The Add count** (MLOVER-02.6, the final review's m4) is what Import creates once the categories are answered: a line counts as waiting for its category only when it is a new row that waits for nothing else (`MoneyLoverLineView.waits_to_create`). A proposal onto a row of the app (M3–M6, M5a) waits for its category too but is no new row: export-1 counts 6 rows on Wallet, not 7 (Market is proposed onto Main card's Fresh Market, M6).
- **"Imported so far"** (STMT-09.6, the final review's m5) reads statement lines only: a MoneyLover line never moves an account's "up to", and an account with only MoneyLover lines reads "never imported" (§4). The panel lists no cash account, so keeping MoneyLover's lines served few Add accounts, and on a bank account it said a day no statement reached.
- **Transfers keep their category** (the final review's m1 and the browser pass). A cover of the app's transfers offers no category and writes none, whatever a stored choice says (`coverWrite`), so the two covers of one move never write over each other; a cover's line is drawn at MoneyLover's whole amount. m1's conflict has no case left after this ruling: nothing is written over, so nothing conflicts.
  - *The fixer's call (may be controversial):* §6.1 stands for covers: a transfer row's note that is only MoneyLover's own wording ("Send to Savings") writes nothing on the transfers it covers; a note of its own (a one-sided transfer row's "Rent pot") is written on each. The browser pass expected "Send to Savings" written; that would be the transfer wording §6.1 leaves out, on covers and one-to-one sides alike.
  - *The fixer's call (sensible):* only covers were changed; a one-to-one MoneyLover transfer side still offers "Use MoneyLover's category" on an app transfer (W5).
- **The result and "Adds to your row" word MoneyLover's lines as MoneyLover's** (MLOVER-06.8): `CommitResult.ml_added` (rows given its note or category, by row), `ml_added_parts` (of them, rows whose categories changed) and `ml_matched` (lines recorded on a row of the app that wrote nothing); the bank's `added` counts bank lines only. Never "the bank's data" or "the fee became a part of its own" for a MoneyLover line.
- **Offers** (MLOVER-05.7, the final review's m2, m3 and the browser pass): a split's offer on a line names the line's partners ("…, with “Seeds”"), and two covers offered on one line name their rows, so no two read the same; on a "this row or this group" line its own row alone is a button ("Your 26.00 of 10 Nov alone", `MoneyLoverChoice.alone`, read as a pick of that row, so a near row of another amount is taken as the line's own); a split taken from a group's offer offers "These rows are not one charge", which takes the members' `join` back; an offer the review built again no longer makes on the same lines is refused (`ML_OFFER_GONE`), as a stale tick is.
- **The account question**: an Ignore only pre-picked reads "Ignore is suggested: its rows would record nothing." until it is answered (MLOVER-02.2).
