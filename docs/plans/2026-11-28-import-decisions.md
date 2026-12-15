# Money Tracker: Import — Q&A record

> **Synthetic data.** Every amount, name, card tail and other value in this file is synthetic (invented or generalised), never copied from a real statement. Use only synthetic data in this file (MTKR-281).

**Status:** Q&A with Pavel Maminov, 2026-11-28. The design built from it is [2026-11-28-import-design.md](2026-11-28-import-design.md).
**Scope:** an Import page that brings transactions in, one or many: bank statements first (Revolut CSV and PDF), then other banks' PDFs, another app's history, receipt photos and pasted screenshots; deduplication against what is already in the app.
**Users:** Pavel (imports mostly on the PC); the household's devices share the data through sync.

This is a record of the questions and the answers, in the order they came. Pavel's words are quoted as he wrote them (obvious typos fixed). Anything Claude proposed and Pavel accepted is marked **Claude's proposal**. The sample statements Pavel provided were analysed by an agent; its findings appear below as "What the samples showed", without any personal data from the files.

---

## Where we started

Pavel's opening request:

> I want to add a new page into the app, that will allow importing new transactions – one or many.
> I want at least three modes:
> - to add a photo of a cheque from the shop, and for the location, and payment method inferred from the data there. And since a shopping in Rewe, dm or YerevanCity usually has some edible products and some household or chemical stuff – to infer which products were bought and went into which category.
> - import a csv (revolut) or a pdf (revolut, bcc.kz and idbank), where there are a lot of transactions. Mostly related to one account – but revolut seem to have everything in a report.
> - import a history from a different app. It may have different categories and accounts, sadly. User will have to decide how to map accounts and tags.
>
> And all import modes must be able to deduplicate transactions – I will scan cheques from supermarkets, and a month later I will import the new statement from revolut.
> And I keep tracking finances both in this app, and in another one, until I'm ready to import all stuff into here.
>
> My current priority is taking in data from revolut. Then, from other banks; then from other apps or from screenshots, not sure on that.

What the check of TASKS, REQUIREMENTS and the code found:

- REQUIREMENTS had two lines under Import: "Import bank statements (format TBD)" and "Import push notifications (format TBD)". Its transaction model already names "what an import read (OCR, bank API, bank statement, …), kept as JSON".
- TASKS (Import) planned: bank statement import, push notification import, mapping rules from raw entries to transactions, accounts and tags, honouring `merchant_details.auto_match`, and "a statement line that matches a hand-entered transaction fills that transaction's `description__auto` instead of adding a second one". Receipt scanning with items sorted into categories and open banking were listed as later.
- The `transactions.description__auto` column exists since migration 002 (a JSON object, NULL for rows typed by hand). The dialog shows it read-only through `src/transactions/autoNote.ts`, which says its format is provisional until the importers exist. (Note 2026-11-29: Task 16 fixed it: `autoSummary` writes the keys, `autoNoteText` words them.)
- The ideas doc (2026-10-28, item 11) proposed account identifiers (IBAN, a card's last four digits) for import. Not built.
- TASKS (Performance) notes that a bulk insert into the persisted database got about 6× slower with the wider indexes (60k rows: 2.5 s → about 16 s), which "matters only for a future big import".
- The app has no server: a static PWA, offline-first. PapaParse is a dependency already; no PDF library is installed.

---

## Round 1

### 1.1 The shape of it

*Asked:* a playback of the request (an Import page; Revolut first, then the bcc.kz and idbank PDFs, then the other app's history or screenshots, receipts with items sorted into categories; every mode deduplicates) and of the findings above, plus: one payment can arrive from up to four sources in any order; re-importing an overlapping statement must add nothing; receipts need a vision AI model called from the browser with the user's own key.

**Pick:** "That's it, go on". **Pavel, afterwards:** "Too long message got truncated, but the general idea is right. What I wasn't sure is the order, whether other apps or cheques (not screenshots) is more important. Both are needed."

### 1.2 How much of a statement is already in the app

*Asked:* "When a month's Revolut statement arrives, how much of it will already be in the app (typed by hand or from a receipt)? This decides whether the page is mostly guessing categories for new lines or mostly pairing lines with your rows."

- Little: import is my entry — guessing merchant and category matters most.
- Most: the statement checks — pairing lines with typed rows matters most.
- Varies by month — the page handles both equally; one table, each line marked new, matches a row, already imported or pending; matched and already-imported lines folded.

**Pick:** Varies by month. Both the guessing and the pairing are in the first version.

### 1.3 Real samples

*Asked:* "Can I read real export files to build the Revolut parser on?"

**Pavel:** "I have some, yeah. Will provide later."

---

## Round 2

### 2.1 Where imported lines wait

*Asked:* "Where should imported lines wait until you have checked them?"

- Import page, saved on Import (recommended) — nothing becomes a transaction until Import; an unfinished review stays on this device.
- Straight in, marked unchecked — reviewed later from the Transactions list.
- Synced inbox — review on any device; a new synced table.

**Pavel:** "Hmm. The cheque must offer a UI dialog to adjust what was recognized by OCR, and the product lines that were matched to categories, and their prices. After all is more or less correct, user approves – and a new transaction gets created.

When there's any kind of bulk import – it'll be nice to have the data temporarily stored on the device, just to review that the transactions were matched successfully and the data is correct. Still, as I plan to import years' data someday, I'd like to have a button "import it all as is, I cannot spend days on checking stuff". :)"

### 2.2 A match that differs

*Asked:* "A statement line matches a row you typed, but they differ (you typed 23.00 €, the bank took 23.40 €; you typed 18:10, the bank says 14:02). What should Import do?"

- Bank wins money and time (recommended).
- Ask on every difference.
- Your row wins.

**Pavel:** "How can they match if they have different amount and timestamp? These must be different transactions.

If it is possible to augment the data without erasing, augment it. But if there's something fishy, ask. Maybe in a review dataset?"

### 2.3 The other app's export

*Asked:* "What does the other app you track in export?"

**Pavel:** "Weird CSVs, iirc. Though a json can be too?"

---

## Round 3

Claude played back what was settled and proposed the rest:

- A receipt gets a dialog to adjust what was read; bulk imports wait on this device until Import, with an "Import all as is" button.
- **Claude's proposal**, the same payment: the same account, exactly the same amount, times no more than about 15 minutes apart; the import then fills only what is empty and attaches the bank's raw line.
- **Claude's proposal**, what waits for Pavel: a line with the same account and amount on the same day but hours apart; one line that fits two rows; a line imported before that has changed since.
- **Claude's proposal**: an already imported line is skipped, recognised by its own fields.
- **Claude's proposal**: four projects on one shared core (the review table, the matching, the memory of bank text); design the core with Revolut now.

Two questions followed: (1) a card payment in another currency, where the app's EUR estimate differs from what the bank took — a) ask each time, b) treat it as the same payment when the euro amounts are within about 3 % and the times are close (recommended); (2) "Import all as is" and the waiting lines — a) they stay in the review (recommended), b) they go in as new transactions.

Pavel's answers, as he wrote them:

- On bulk import: "also, I want to select items using checkboxes (and use shift to select a range), and be able to submit them."
- On the same payment: "yes on account; on amount – prioritise the exact match, but I suppose ±0.01 EUR or whatever the currency minimal amount is is good for matching. On time – should be exact within minute, seconds may be any. Still, prefer exact matches. Also, if there's geodata somewhere, use it. If I did the transaction on local device in UTC+1, but the Kazakhstan bank is in UTC+5, expect difference of 4 hours in the report – but still the same minute.

  We'll need to work on a transaction-matching algorithm in the pipeline."
- On splitting it up: "looks good, thanks!" (**Claude's proposal** accepted.)
- On the foreign card payment: "I'll likely see the push notification and make the correction to 23.40 EUR myself. So, "1a", ask each time."
- On "Import all as is": "not sure I understood what are the implications there. Are "lines waiting for me" the lines with some discrepancies? If that is so, I suppose "2a" sounds good. Let the okay-ish transactions go in, keep the suspicious. Suspicious ones may go in only if explicitly selected."

Pavel put real statements into `report-samples/` in the repository; Claude added the folder to the local `.git/info/exclude` so it cannot be committed. At Pavel's request ("Ask an agent to analyse what's in the reports.") an agent analysed them.

### What the samples showed (first round)

The files: two Revolut CSVs (a personal account and a joint account, not two exports of one account), the Revolut PDF of the joint account, an idbank (Armenia) AMD card statement and a Bank CenterCredit (bcc.kz, Kazakhstan) KZT card statement from 2022.

- Only the Revolut CSV has a time of day; the three PDFs give dates only, and the Revolut PDF gives the booking date, usually a day after the purchase.
- Revolut's times read as Berlin wall-clock time; direct debits carry a synthetic 01:00 or 02:00 time, so they are date-only in effect.
- The Revolut CSV has no original currency for a foreign payment. idbank and bcc show the purchase amount, but the account-side amount differs from it: idbank rounds the AMD side to 0.10 AMD, and bcc charges 1–2 % more KZT at foreign online shops.
- Revolut's Fee is charged on top: the account loses the payment plus the fee. It appeared only on weekend payments (read as Revolut's weekend markup).
- Transfers between the personal and the joint Revolut accounts appear in both files, at the same second, with opposite amounts.
- Fully identical twin lines occur in all three banks; Revolut also lists reverted authorisations next to the real lines.
- The raw lines carry personal data: national ID numbers, IBANs, counterparty names.
- The Revolut CSV does not say which account it belongs to.
- Revolut's Deposit product keeps one running balance for several savings pockets, each named only in the line's text.
- The idbank PDF's Russian text comes out garbled (a cp1251 font without a Unicode map) and can be repaired; bcc wraps numbers in the middle of a digit and splits rows across pages.

---

## Round 4

### 4.1 The matching rule, written down

*Asked:* "Matching, as I'd write it down: same account; amount exact first, else ±1 minor unit; the bank's payment moment (Revolut's Started Date, not Completed) in the same minute, seconds ignored; an exact match beats a near one; each line pairs with at most one row and the other way round. For time zones I'd allow only the shift between the row's stored zone and the bank's zone, not any whole hour, so two 3.80 € bus tickets at 08:15 and 17:15 can never pair. Right?"

- Right.
- Any whole hour is fine.

**Pavel:** "Right. Still, I wonder if it will make sense to try making some kind of a scoring engine. Possibly with dynamic rules, that will adapt to the user's input – and sync that. Does it even make sense in this context?" (Answered in Round 5.)

### 4.2 Where bank texts are remembered

*Asked:* "When you tell the review that Revolut's 'REWE.de' or 'Flixbus*Munchen' is the merchant Rewe or Flixbus, where should the app remember it for the next import?"

- Merchant's other names (recommended).
- A separate import memory — a new synced table of bank texts → merchant, category, account.

**Pavel:** "Not sure about storing them as tags and other names – I suppose we should store and sync import-related mappings (from text+context to our own entities) separately."

### 4.3 Daily interest

*Asked:* "Revolut pays deposit interest daily: about 200 'Net interest paid' lines in five months in one file. How should they come in?"

- One per day, as listed.
- One per month, summed.

**Pavel:** "One entry in a report must match to one transaction exactly. Still, later, it would make sense to add a checkbox as "aggregate similar transactions on a weekly/monthly basis", once we'll start doing analytics. Please add a new TODO entry."

The entry was added to TASKS under "Aggregation & reporting".

### 4.4 Revolut's Fee

*Asked:* "Revolut charges a separate Fee on some foreign card payments (a Yerevan City payment with a fee of about 1 %; the real amounts are left out of this record). How should the fee be recorded?"

- A split part "Bank fees" (recommended).
- Added into the payment.
- A transaction of its own.

**Pavel:** "If that is one transaction, it must be recorded into two categories. If that is two separate transactions in revolut export, it should be two separate transactions."

---

## Round 5

Claude's answer to the scoring-engine question (**Claude's proposal**, accepted):

- "Is this line the same payment as that row?" gets no learning: the rule is made of facts, and a fixed scoring only breaks ties (an exact amount beats ±0.01, exact seconds beat the same minute, the same merchant or place adds weight). The review says why a pair was made. Learning here could teach the app to pair more loosely, and a wrong pair quietly loses a real transaction.
- "What is this line?" (merchant, categories, account, the other side of a transfer) is adaptive and synced: mappings from text plus context to the app's own entities, ranked by specificity, then how often and how recently they were confirmed.

*Asked:* "Do you agree with the split above? When should the memory learn: a) only from lines you import (recommended); b) also when you later edit an imported transaction in the Transactions list?"

**Pavel:** "I suppose the split is correct, and just-at-the-moment edits are easier to do.."

Recorded as a). Round 9 replaced it.

---

## Round 6

### 6.1 Lines left out on purpose

*Asked:* "In the review you untick a line on purpose (a small test transfer between pockets, a line you know you entered some other way). Next month's statement overlaps and brings that line again. What should happen?"

- Remember it as skipped (recommended).
- Offer it again.

**Pavel:** "I can't imagine a reason why I moved money between accounts, but decide to ignore it in app. Wouldn't it leave the app un-truthy? But maybe let's remember it as skipped, yeah."

### 6.2 Transfers between banks

*Asked:* "A transfer from Revolut to your own idbank card shows up twice: as a Revolut line (−200 €) and, weeks later, as an idbank line (+84,000 AMD a day later). Your same-minute rule can't pair them. How should the two sides become one transfer?"

- Suggest, always ask (recommended).
- Link by hand only.

**Pavel:** "Suggest. These may be unrelated entries. I could have asked my brother to send money from his account, for example."

### 6.3 Pending lines

*Asked:* "Revolut lists pending payments (no Completed Date yet; a foreign payment's amount can still change). What should the import do with them?"

- Skip until completed (recommended).
- Import now, update later.

**Pavel:** "Import now, update later. Bcc.kz has similar behaviour."

---

## Round 7

Claude reported the first round of sample findings (above) and three questions.

- On times existing only in the Revolut CSV, **Pavel:** "...but they exist in an app on a phone and on PC. :/ Let's have "accept screenshots in a simple copy-paste" way too, later down the line." The entry was added to TASKS under Import.
- *Asked:* for statements with dates only, what counts as a match that can go in without asking: a) the same account, the exact purchase amount and currency, the date within ±1 day, and only one candidate (recommended); b) every date-only match waits. **Pavel:** "use the exact date, please. If there's no candidate, only then expand to ±1 day."
- *Asked:* the raw lines contain personal data and sync to the GitHub repository: a) keep what matching and learning need and mask IDs and IBANs to their last four digits (recommended); b) keep the whole raw line; c) keep raw lines only on the importing device. **Pavel:** "do not mask data – I'll keep my repo private. Please add a note in the settings that the github repo better be private for that exact reason."
- *Asked:* Revolut savings pockets share one balance and are named only in the line's text: a) one app account per pocket; b) one app account for all of them. **Pavel:** "Can you please tell me what's wrong with the report?"

Claude explained that nothing is broken: the Deposit product holds two pockets, each line names its pocket only in its text, and the Balance column is one running total for both, so two app accounts can be assigned by text but only their sum can be checked against Revolut. Claude also stated a call: a new transaction from Revolut takes the time zone of Pavel's own rows around that moment, else Berlin, shown as derived.

**Pavel:** "Money and Finanzkissen are shown as two different accounts – but I have only one IBAN, I believe. Looks like they are virtual accounts, after all.
But I got a report for Finanzkissen, for example.

I will treat them as two different accounts in this app."

He added more Revolut exports and asked: "Use the same agent to take a look at the new reports."

---

## Round 8: approaches

Claude laid out three ways to build the shared core:

1. Code parsers per format plus a synced table of every statement line ever seen (its key, its raw text, and what became of it: imported, joined to a typed row, skipped, pending). New transactions get an id computed from the line's key, so two devices importing the same file merge into one row. AI only later, for photos and screenshots. (Recommended.)
2. The same parsers with no table of lines: the line keys live inside each transaction's raw-import field.
3. AI reads every file: one path for everything, but network, a key and money per import, possible misreadings, and keys that shift between runs.

**Pavel:** "What exactly is "table of lines" in this context?"

Claude explained it as bookkeeping: one row per bank line, saying which line it was and what became of it, read by the Import page on every later import (seen before → folded; pending and now completed → updated; its transaction deleted → not offered again; not found → on to matching), and the way one transaction connects to several sources.

**Pavel:** "Not multimodal-AI-imported, not yet. So, either 1 or 2. Let me read it again more attentively and think on it."

**Pavel**, on two devices importing the same file: "Will almost never happen, by the way. But it's better to have failsafes."

**Pick:** 1. **Pavel:** "Yeah, please go with the option 1. This looks it'll result in a cleaner approach to storing data.
How does it affect other facets, such as a learning scoring-like mechanism, btw?"

---

## Round 9: the memory, from the table of lines

Claude's answer (**Claude's proposal**, accepted): the memory needs no counters of its own. Every imported or joined line row records what the bank said and which transaction it became; that transaction says what Pavel decided. So "what is this line?" becomes a lookup of earlier lines with the same normalized text in the same context, reading what their transactions say now. Rules set by hand (which account a product or pocket goes to; "Transfer to <someone> → a category") live in a small table of their own and rank above the examples. The other app's category names and receipt item lines can be learned the same way later.

*Asked:* because guesses read what the transactions say now, a category changed later in the Transactions list also teaches the memory. Is that fine?

**Pavel:** "Yeah, that may be even better, I suppose."

This replaces the Round 5 answer: later edits teach the memory.

Claude then listed seven calls for Pavel to veto (a ±1-day match waits for Pavel; the import never creates a merchant by itself; interest with withheld tax becomes one income split into Interest and a negative Taxes part; a fallback category "To sort"; ATM withdrawals become transfers into a cash account chosen once per currency; refunds take the refunded purchase's category; moves between Pavel's own Revolut accounts are paired automatically). Pavel did not veto any; they are listed in the design as Claude's calls.

### What the samples showed (second round)

Three more Revolut exports: a year of the personal account as CSV and PDF, and the savings statement of one pocket.

- The Revolut PDF carries what the CSV lacks: for 71 card payments in the year, the original amount and currency and Revolut's rate. The PDF has no times; the CSV has no purchase side. A CSV line and its PDF line link by product, completion date, the debited amount and the balance.
- Two exports of the same account agree on every shared line in start time, completion time, amount, fee, state and balance. The line type and the interest wording change with the app's language ("Topup" in one, "Deposit" in the other), so the line key leaves both out.
- One time zone for the whole file, Berlin time, even for payments made in Yerevan and Istanbul.
- The savings statement checks one pocket's balance on its own; it matched on all its lines. A pocket's first deposit names a default product name in the CSV (the pocket was renamed later), and a Revolut Pay purchase paid from a pocket names no pocket.
- Still unknown: whether a line changes from pending to completed (no export had a pending line), and what a currency exchange line looks like (none in a year).

---

## Round 10: several files at once

*Asked:* "Should a Revolut import take the CSV and the PDF together? a) Yes, with the PDF optional (recommended); b) the CSV only."

**Pavel:** "1. Hmm. So it looks like we'll need a capability to add to import not just one file, but several files at once. Let's design for simple drag-and-drop area, but when you click on it, it opens a dialog in which it will let to open more than one file. Oh, like multiple cheques, or many photos of one cheque!

4. Yeah, there was a rename one day.

Yeah, please allow for only one file to be uploaded – but also allow to upload many. For Revolut, it'll be pdf and csv. ...and screenshots, later."

("4." answers the pocket's default name on its first deposit: the pocket was renamed.)

---

## Review page, round 1 (2026-11-29)

Pavel answered on a review page: one card per call of the design and the two plans, each with the picks OK or Change and a comment box, and five questions. Of the 86 call cards, 44 got OK with no comment; the 42 he changed or commented on are below, in the page's order. Each gives what the card said (short), his pick and his words. Where his answer changed the design, *Folded in* names the design section.

### Reading files and the start page

**R1.1 `call-pdf-date-layout`.** *Card:* a Revolut PDF whose dates are not written like "Nov 3, 2026" is listed as not recognised instead of being read with a guessed format. **Pick:** none. **Pavel:** "Try to make pdf parsers to be able to consume multiple types of dates. Seek Wikipedia for what types of date formats are there in the world.

Make these date and decimal parsers a package that all pdf parsers will be able to use, do not build it for revolut-only" *Folded in:* design §7.4.

**R1.2 `call-pdf-needs-csv`.** *Card:* in the first version a Revolut PDF is read only together with its CSV. **Pick:** Change. **Pavel:** "Let's implement the version that could survive only one source of data from the very start, not someday later." *Folded in:* design §7.2.

**R1.3 `call-savings-statement-listed`.** *Card:* a pocket's savings statement is recognised and listed as "not read yet"; reading it comes later. **Pick:** none. **Pavel:** "Sorry, didn't understand the question. Add a new button to the html "Your call: [OK] [Change] [Provide more context]"

Regardless, I plan for Revolut import to attach all pdfs I have, so the importer will have all data." *Folded in:* design §7.3, as Claude's provisional call, explained again on the context page.

**R1.4 `call-skip-file-part`.** *Card:* the account question also offers to leave out a whole part of a file (a test pocket opened and closed within a minute), kept as a rule. **Pick:** OK. **Pavel:** "Doubt this will happen, but OK."

**R1.5 `call-savings-product-pockets`.** *Card:* lines of Revolut's Savings product are taken to name their pocket in the text, as Deposit lines do (inferred from three lines). **Pick:** OK. **Pavel:** "Try to add heuristics to the pdf parsing engine – and use those to rank which accounts are more likely to be in question. Maybe bcc.kz and idbank need those too?

Not sure if worth the complication." *Folded in:* design §11.2 (a shared, ranked account suggestion).

**R1.6 `call-account-question-shows-why`.** *Card:* the account question shows each part of the file with its line count and why an account is suggested; "New account" opens the usual account dialog pre-filled. **Pick:** OK. **Pavel:** "Not sure what exactly is meant here, but it is sensible"

**R1.7 `call-account-question-refuses`.** *Card:* the account question's "Review" button stays pressable while a part has no account and then says which part needs one. **Pick:** OK. **Pavel:** "This "account question" set of questions is written as if I already know what it has. I do not. Please add as a memory for the next time to make a subgroup to these questions, maybe? And to add screenshots or a description at the start of the group so I'll know what I need to decide on.

Still, I trust you on these, if they are marked "sensible""

**R1.8 `call-pocket-from-text`.** *Card:* a Revolut Deposit line goes to a pocket's account by the pocket name in its text; a line naming no known pocket waits. **Pick:** OK. **Pavel:** "Sounds reasonable"

### Matching

**R1.9 `call-date-only-plus-minus-day`.** *Card:* on top of Pavel's exact-date-then-±1-day rule, a match found only at ±1 day waits even when it is the only candidate. **Pick:** OK. **Pavel:** "Sounds good, yeah.

Can we store a history of these decisions to make a better UX with heuristics? At least, collect some data for now, so we could decide whether we need heuristics, later." *Folded in:* design §6.1 (the decision log).

**R1.10 `call-same-minute-60s`.** *Card:* "the same minute, seconds may be any" is applied as both moments in UTC at most 60 seconds apart. **Pick:** OK. **Pavel:** "Just add a comment somewhere why we decided to do so." *Folded in:* design §8.1.

**R1.11 `call-match-scores`.** *Card:* the candidate scores (100 for the exact amount, 50 within one minor unit, up to 10 for time, 20 for the same merchant, 10 for a city that agrees and −20 for one that contradicts) and the 20-point lead. **Pick:** OK. **Pavel:** "Sounds good. I want to adjust these scores at a later time, please make sure that we have a way to look back in time and see which decisions were correct, and which were not." *Folded in:* design §6.1, §8.6.

**R1.12 `call-few-percent-five-days`.** *Card:* "a few percent" is 3 %, "about five days" is 5 days. **Pick:** OK. **Pavel:** "Same here, we may want to make it 3.5% later, for example. Or 3.5% for KZT, and 0.25% for EUR, idk.
Not sure if it makes sense, please correct me." *Folded in:* design §8.6; the per-currency question goes to the context page.

**R1.13 `call-foreign-row-csv-only`.** *Card:* with only the CSV, a two-currency row at the same moment within a few percent waits as a likely match. **Pick:** OK. **Pavel:** "Btw, please add a memory to add in the future some examples to the questions, some that match, and some that don't."

**R1.14 `call-same-day-far-time`.** *Card:* a row with the same account and amount on the same day but more than 60 s away waits, proposing a new transaction. **Pick:** OK. **Pavel:** "Hmm. Maybe we should also track internally if the time was entered by user/by scanning the cheque, or using the `now()` call? Just a flag to the transactions?" *Folded in:* design §6.6, §8.1.

**R1.15 `call-place-weight`.** *Card:* a city in the bank's line that agrees with the row's location adds weight; one that contradicts it removes weight. **Pick:** OK. **Pavel:** "This may be the acceptor city of the company registration. For example for Rewe it may be "REWE-ZENTRALFINANZ eG
Domstraße 20
 D – 50668 Köln", or something. Even if "Rewe 'Stefan Melik'" is in Leipzig, Amazon may be just a EU company, giving it a malus in weight, for example.

...hmm. Please add a flag to merchants to be an "online location", without a physical coordinates/location." *Folded in:* design §6.6, §8.4.

**R1.16 `call-twins-in-order`.** *Card:* equal bank lines and equal rows are paired one to one in time order. **Pick:** OK. **Pavel:** "Not sure how it looks like. Sounds ok?" (An example goes to the context page.)

**R1.17 `call-one-statement-family`.** *Card:* a row already claimed by a statement line of an account cannot be claimed by another statement line of that account; a receipt line can still add to it. **Pick:** OK. **Pavel:** "Need an example. But sounds ok." (An example goes to the context page.)

**R1.18 `call-same-line-two-files`.** *Card:* two overlapping files of one account in one review: the shared line is shown and imported once. **Pick:** OK. **Pavel:** "Yeah, the two overlapping exports are there to double-check data or to augment it, not to be added twice."

### Changing a row

**R1.19 `call-join-fills-only-gaps`.** *Card:* a bank line added to a typed row fills only what the row lacks and never changes its amounts, time, categories, account, place or note. **Pick:** OK. **Pavel:** "It may adjust the time, though, I suppose? If the time was precise up to the minute, or it was automatically derived using `now()`, we probably should improve the precision." *Folded in:* design §9.3.

**R1.20 `call-bank-amount-split-row`.** *Card:* taking the bank's amount for a split row puts the difference into the largest part. **Pick:** Change. **Pavel:** "Maybe proportionally?" *Folded in:* design §9.3.

**R1.21 `call-edited-since`.** *Card:* a transaction counts as edited since its import when any field the import wrote no longer holds what it wrote. **Pick:** OK. **Pavel:** "What in case when a transaction was imported from the bank statement, and then it was updated from the cheque? How will that work?

Please make sure it won't conflict. Otherwise, good." *Folded in:* design §9.7; an example goes to the context page.

**R1.22 `call-changed-line-ticked`.** *Card:* ticking a changed line records the bank's new version and updates the fee part while the transaction still holds what the import wrote. **Pick:** OK. **Pavel:** "Didn't quite understand the question, sorry. But fees should be recorded and updated, yeah." (Explained again on the context page.)

### Transfers

**R1.23 `call-typed-transfer-suggested`.** *Card:* a transfer Pavel typed between banks is suggested for a bank's transfer line, always waiting, unless a rule points elsewhere. **Pick:** OK. **Pavel:** "Unless there is a direct evidence in the export (like "Transfer to ****7316" and we know that 7316 is my AMD card) that the transfer was made to that specific AMD card, please wait for the user to confirm." [digits changed] *Folded in:* design §8.5.

**R1.24 `call-first-leg-alone`.** *Card:* when one side of an own move was imported alone, the other side arriving later is not turned into a transfer with it. **Pick:** Change. **Pavel:** "I suppose we should automatically turn it into a transfer – but mark it for the user to confirm anyways." *Folded in:* design §8.5.

**R1.25 `call-atm-cash-account`.** *Card:* an ATM withdrawal is a transfer into a cash account, asked once per currency. **Pick:** OK. **Pavel:** "Makes sense."

### Time zones

**R1.26 `call-file-zone`.** *Card:* each Revolut CSV gets one zone: the one, among Europe/Berlin, the device's zone and the zones of the account's rows in the file's period, under which most of its lines (at least three) are already recorded, else Europe/Berlin; with no overlap on a device outside Berlin's zone, the review shows the assumed zone. **Pick:** OK. **Pavel:** "I think I agree with you on that – but let's discuss timezones a bit later in chat, not via artifacts."

*Note, 2026-12-12:* the threshold of three is now one while none of the file's lines is recorded under the home zone (stories-build part 2, final review I1; TZ-11.1).

**R1.27 `call-zone-change-no-reread`.** *Card:* each line keeps the bank's wall-clock time; changing a file's zone in the review takes effect without dropping the file again. **Pick:** OK. **Pavel:** "Logical, yeah."

**R1.28 `call-new-transaction-zone`.** *Card:* a new transaction takes the zone of the nearest row Pavel typed within 12 hours, else the statement's zone. **Pick:** Change. **Pavel:** "Maybe 36h? If I buy something at 10:00 one day, go on a guided tour, and then sleep until 12:00, and buy something at 13:00, there'll be more than 24 hours between purchases.

Or maybe just infer the timezone based on the current journey status." *Folded in:* design §11.4, provisional until the time-zone chat.

### Guessing

**R1.29 `call-no-merchant-offer-if-exists`.** *Card:* the review never offers to create a merchant when one of that name exists. **Pick:** none. **Pavel:** "Give me an example of that. I suppose, there can be different Rewe in different locations. It is the same merchant, but different locations, maybe?" (An example goes to the context page.)

**R1.30 `call-to-sort`.** *Card:* a line nothing covers gets the fallback category "To sort", so "Import all as is" never stops for a missing category. **Pick:** Change. **Pavel:** "Maybe don't allow these to be entered automatically, after all. I want only valid transactions to be created via "Import all as is", and the ones that need review or are missing something should not be automatically created, only after `--force` flag, basically. :D" *Folded in:* design §9.5, §10.

**R1.31 `call-refund-category`.** *Card:* a refund takes the category of the newest earlier payment with the same merchant or bank text for at least the refunded amount. **Pick:** Change. **Pavel:** "Not sure – but since refunds may arrive 7 days or 30 days later – it should not take the most recent payment on the account and merchant. Or I need an example to understand you better." *Folded in:* design §11.1; a new proposal goes to the context page.

**R1.32 `call-newest-decides`.** *Card:* among equally specific earlier lines with the same bank text, the newest decides the guess; the count only breaks ties and shows in the hint. **Pick:** none. **Pavel:** "I need an example, cannot infer the rule from the abstract wording, sorry." (An example goes to the context page.)

**R1.33 `call-specificity`.** *Card:* earlier lines weigh by how closely their context fits: the same account, then the same source, line type, sign, and an amount within 20 %. **Pick:** none. **Pavel:** "Same here" (An example goes to the context page.)

**R1.34 `call-rule-once`.** *Card:* a rule stated twice is one rule whose outcome the newer statement replaces; only a file part's account can have several rules. **Pick:** none. **Pavel:** "Sorry, don't get the meaning. Maybe your language is too judicial and formal?

Still, I will try my best not to have two similarly-named "Current" accounts. :)" (Explained again on the context page.)

### The review page

**R1.35 `call-decide-in-place`.** *Card:* a waiting line shows its reason and what ticking it would do ("If ticked: joins the nearer one, 18:30"); "Decide" opens it in place with one button per choice. **Pick:** none. **Pavel:** "Also, I find the word "joins" in this context somehow unclear. Maybe "will add data to your row at 18:30" will sound better? Maybe I'm just too used to SQL joins, and they produce more columns than the transaction table has. :D

Please update "join" terminology on the UI, please.

Also remake "import as new" into "these are two separate transactions" or something." *Folded in:* design §9.1, §9.2.

**R1.36 `call-skip-and-discard`.** *Card:* "Skip selected" records lines as left out; "Discard" drops the staged lines without recording anything. **Pick:** OK. **Pavel:** "Please make sure "Skip selected" looks like a clickable button. "Import all as is" has a border, I like it more. Please apply it to other similar buttons too. Also maybe rename it into "Ignore", not "Skip"?" *Folded in:* design §9.5, §12.

**R1.37 `call-dialog-for-line`.** *Card:* clicking a review line opens the transaction dialog itself, titled "Edit imported line", with "Keep for import" in place of Save. **Pick:** OK. **Pavel:** "Maybe add two green buttons, one "Keep for import", and another "Save now"? If that is easy to implement, that is." *Folded in:* design §12.

**R1.38 `call-category-chip-opens-dialog`.** *Card:* a review line's category chip is a button that opens the dialog with the category picker focused. **Pick:** Change. **Pavel:** "Oh, I could click on those? Didn't know. But sounds like a great idea, yeah.

Actually not, let's keep the clickability of subelements in a row to a minimum for now?" *Folded in:* design §12.

**R1.39 `call-raw-line-in-dialog`.** *Card:* the dialog for an imported line shows the bank's raw line, read-only. **Pick:** OK. **Pavel:** "Maybe even a screenshot from pdf in addition?" *Folded in:* design §12 (optional, built last).

### After Import

**R1.40 `call-balance-after-detail`.** *Card:* after Import, the app's balance is put next to the statement's last balance, and pockets sharing one Revolut product are compared as one sum. **Pick:** OK. **Pavel:** "That's a revolut-specific logic, but yeah.
Make sure other import parsers don't accidentally inherit it." *Folded in:* design §11.2.

**R1.41 `call-probable-opening`.** *Card:* the likely cause named for a balance difference is an income no import line made, within the file's period and equal to the difference. **Pick:** Change. **Pavel:** "Not sure what is meant here, but it also may be just me recording stuff incorrectly." *Folded in:* design §11.2.

**R1.42 `call-batches`.** *Card:* a long import is written 300 lines at a time. **Pick:** Change. **Pavel:** "Hmm. Make it ~150-300, maybe? If there are 302 lines to be imported, I'd rather have two similarly-sized batches, than one of 300 items, and one of 2." *Folded in:* design §14.

### The questions

**Q1 Opening money counted twice** (`q-opening-money`). *Asked:* imported history from before the income row that entered an account's starting money counts that money twice; how should the app deal with it? Picks: the provisional handling (show the difference and its probable cause, fix by hand) or the automatic fix now. **Pick:** none. **Pavel:** "I want to have a new type of transaction, not "income" or "withdrawal", but "correction".
It will set money to a specific amount at a given time.

This way, we'll be able to not count starting money twice, and to simplify cash counting. For example, if my account states I have 150 EUR, and I was able to find only 123.79 EUR in my pockets, I don't want to calculate how much I need to deduct from the current account value. I want to type in how much I have." *Folded in:* design §11.2, §16; TASKS ("Check a balance against the bank, and correct it"). Whether corrections are built before or after the import is asked in chat.

**Q2 "Undo this import"** (`q-undo-import`). *Asked:* build the mockup's Undo (task P11), or leave it out. **Pick:** Build it. *Folded in:* design §9.6.

**Q3 Validate warns when the GitHub repository is public** (`q-validate-public`). *Asked:* build the warning (task P12), or leave it out. **Pick:** Build it. *Folded in:* design §13.

**Q4 How the two plans run** (`q-run-plans`). *Asked:* subagent-driven (recommended) or native. **Pick:** Subagent-driven. **Pavel:** "Subagent driven – and multilayered. `budget-import-brainstormer` will start `budget-import-manager-{1..N}` one by one when these will run out of context (>80% used). And `budget-import-manager-*` will spawn as much subagents in parallel as possible to implement those tasks." *Folded in:* the plans.

**Q5 Anything else** (`q-anything-else`). **Pavel:** "I recalled another route to import data. We need to be able to connect to Revolut's openbanking api." *Folded in:* design §15; TASKS (Import).

### Pavel's chat message, 2026-11-29

"I want to also plan on adding openbanking api someday later; I want 'pdfjs-dist, loaded only when a PDF is read' be available offline as well, not on-demand; and I need you to explain to me what are the quirks with the timezones we may expect."

*Folded in:* design §15 (open banking) and §12 (pdf.js precached for offline use). Time zones are talked through in chat (Pavel on R1.26: "let's discuss timezones a bit later in chat, not via artifacts").

### Pavel's answers in chat, 2026-11-29

**C1 Receipts exactly one hour off.** *Asked:* a till that never switches to summer time prints receipts exactly one hour off: a) they wait like any other mismatch; b) they still wait, but are proposed as "probably the same payment, the till's clock is an hour off", with that choice pre-selected. **Pavel:** "looks good" — b). *Folded in:* design §8.1, §9.2.

**C2 The zone of a new transaction.** *Asked:* is the order "a row typed within 36 hours, then the journey, then Berlin" right, or should the journey come first? **Pavel:** "journey-first, I suppose." *Folded in:* design §11.4.

**C3 Geolocation.** **Pavel:** "Can we use geolocation in PWA? This way we'll likely know where we paid, if I entered this transaction after I paid." Claude answered that the transaction dialog already asks for the device's position and saves its coordinates on the row, and that a PWA cannot record positions in the background, only while the app is open; and proposed (**Claude's call**, provisional) that rows with coordinates give the zone through an offline time-zone lookup when a new transaction's zone is derived. *Folded in:* design §11.4.

**C4 Corrections before or after the import.** **Pavel:** "spawn a new agent right away. I think that's a quick thing, and we can keep designing the imports while it works." A separate agent designs and builds the "correction" transaction on branch `corrections`. *Folded in:* design §11.2, §16; TASKS.

*Note, 2026-11-29, after round 2:* the `corrections` branch was merged into main the same day (merge 28824ca; migration `009_balance_corrections.ts`), after Pavel: "looked at the new branch, it looks great! Please commit it." (round 2, R2.18).

*Note, 2026-11-29, after round 2:* when round 1 was folded into the design, Claude added a rule of its own: the import adds only new migrations (`ALTER TABLE … ADD COLUMN`) and never edits an applied one, because Pavel was taken to keep real data in the app already. That inference was wrong. Pavel corrected it in chat: "A correction on DB migrations: since there is nothing live yet, we can change the existing migrations, that's not a problem yet." (round 2, C10).

---

## Context page, round 2 (2026-11-29)

Round 1 left 18 points where Pavel asked for an example or more context. A second page ([2026-11-29-import-context.html](2026-11-29-import-context.html)) explained each with examples that match and that don't, a proposal, and the picks OK, Change or Need more context. Pavel answered all 18: 16 OK, 2 Change. They are below in the page's order: the proposal (short), his pick and his words; "no comment" where he left the box empty.

**R2.1 `ctx-savings-statement` — a pocket's savings statement.** *Proposal:* read the savings statement in the first version; its lines place the Deposit lines in the right pocket, each pocket's balance is checked line by line, and a statement dropped alone imports that pocket's lines with dates only. **Pick:** OK. **Pavel:** "Yup, looks good, thanks!

I think we need to add this on UI – if we detect that the user dropped a revolut-shaped statement, ask him to also supply pdfs and csv's from pockets." (C5)

**R2.2 `ctx-account-suggestions` — how the app suggests an account.** *Proposal:* for each part of a file, rank the accounts in its currency by lines already imported, a balance that continues, earlier answers and the same name; one shared ranking for every bank format, no learning. **Pick:** OK. **Pavel:** "Yup, looks good. Thanks!"

**R2.3 `ctx-pdf-booking-dates` — a Revolut PDF on its own.** *Proposal:* for lines dated by their booking day, look for rows from the booking date back 5 days; a row found there waits, and never goes in by itself unless the CSV of the same period gives the exact minute. **Pick:** OK. **Pavel:** "Looks reasonable, yeah. Let's go with it, and adjust if needed."

**R2.4 `ctx-twins-in-order` — two equal payments seconds apart.** *Proposal:* pair equal bank lines and equal rows of one account one to one, in time order. **Pick:** OK. **Pavel:** "Huh, I hope I won't write it down that way.

...though yandex.taxi usually may split one 3700 AMD ride into 2000 and 1500 and 2000 AMD transactions sometimes, and I'd like to keep them to stay as one 3700 AMD record in my app...

Maybe I'll just skip/ignore these statements and write a comment why I did so. Or maybe add a mode to group several bank payments into one row, after all? Hmm." (C8)

**R2.5 `ctx-one-statement-family` — a bank line and a receipt can both add to one row; two bank lines can't.** *Proposal:* a row takes at most one bank-statement line; receipts are a separate kind of evidence and can add to the same row. **Pick:** OK, no comment.

**R2.6 `ctx-online-merchants` — the shop's city, and online merchants.** *Proposal:* a city that agrees with the row's place adds weight, one that disagrees adds nothing; a new "Online" flag on merchants, off by default: their lines ignore cities and never get a place filled in. **Pick:** OK, no comment.

**R2.7 `ctx-time-source` — where a transaction's time came from.** *Proposal:* add it to transactions (typed, now, bank, receipt; unknown for older rows), set by the dialog and by imports. **Pick:** OK. **Pavel:** "Cool, thanks!"

*(2026-12-09 note: the values grew by a fifth, `date`, a date only, on engine call 188; see "2026-12-09: answers on the build's calls (retro page)" at the end of this record.)*

**R2.8 `ctx-tolerances-per-currency` — which numbers can differ per currency.** *Proposal:* one place in the code for every matching number, each with a note why; the percentage can be overridden per currency pair; payments in one currency keep exact amounts. **Pick:** OK, no comment.

**R2.9 `ctx-decision-log` — a record of each decision, for tuning later.** *Proposal:* keep the record with every line from the first version on, synced; no screen for it yet. **Pick:** OK. **Pavel:** "Great, thanks!

Also, am I able to manually pick a record that I entered, but that was not suggested as a pair? E.g. if there was a 15% difference in conversion rate, and the time differed by 3 hours? I'd like to – and then to have my entry corrected." (C3)

**R2.10 `ctx-merchant-exists` — a merchant that already exists.** *Proposal:* offer "new merchant" only when no merchant of that name exists; recognise merchants by an equal name or other name, not by a text that starts the same. **Pick:** OK, no comment.

**R2.11 `ctx-newest-decides` — when earlier lines disagree, the newest wins.** *Proposal:* among equally alike earlier lines the newest decides; how many agree breaks ties and shows in the hint. **Pick:** Change. **Pavel:** "I'd say that majority should decide – but if I used to go there daily in the last year to buy coffee every day and marked it as Food, and this year I started to visit it rarely once a week, I'll have to make the same correction more than 365 times to win over the last year.

Can we make a sample of the past ~10 visits to the merchant – and rank them with decreasing weights? Like the last visit was a Household, and we assign "10" to it, but the other 9 visits were Food, so we assign "9 + 8 + 7 + 6 + 5 + 4 + 3 + 1" to the Food category. Food wins. – or something similar? I think that three main categories in a row should trigger the new autodecision." (C4)

**R2.12 `ctx-context-weighs` — which earlier lines count most.** *Proposal:* weigh earlier lines by how alike they are (the same account most, then the kind of file, the line type, the direction, an amount within 20 %) and take the guess from the most alike. **Pick:** OK. **Pavel:** "Ah, I see. In case there are many transactions in a bank statement that just say "PayPal", without any explanation, it really may make sense to infer which subscription it was, judging by the amount. Like, if the sum was "24.91 EUR" and last time I marked it as a "Mobile phone", suggest the same row now. If I had "21.39 EUR" for "Claude Code", suggest it again.

Is that what you mean here? If so, a good idea, thanks!" (C2)

**R2.13 `ctx-refunds` — which category a refund gets.** *Proposal:* an earlier payment on the same account, to the same merchant or with the same bank text, for exactly the refunded amount within 90 days gives its category (the newest such); otherwise the usual guesses. **Pick:** OK, no comment.

**R2.14 `ctx-rule-said-twice` — answering the same question twice.** *Proposal:* one rule per question, a newer answer replacing the older; only "which account is this part of a Revolut file" keeps one answer per account. **Pick:** OK. **Pavel:** "Got it, make sense!"

**R2.15 `ctx-incomplete-lines` — lines with no category, and the first big import.** *Proposal:* lines missing a category wait and "Import all as is" leaves them; lines ticked anyway come in with the category "To sort". **Pick:** OK. **Pavel:** "Yup, thanks!"

**R2.16 `ctx-statement-then-receipt` — a bank line first and a receipt later, or the reverse.** *Proposal:* a later bank update checks only the fields that bank line wrote; a receipt's item split does not block it, and the update rescales the item parts in proportion. **Pick:** OK, no comment.

**R2.17 `ctx-changed-line-fee` — a line that comes back with a different fee.** *Proposal:* ticking a changed line records the bank's new version; while the transaction still holds what the import wrote, its fee part and total are updated; otherwise it stays as Pavel left it. **Pick:** Change. **Pavel:** "If I changed the amount to reflect the fee, still please sort the fee into a secondary category.
If I changed the amount to something that has 0.07 difference, highlight it, and wait for the user's decision." (C1)

**R2.18 `ctx-starting-money` — starting money counted twice, and the correction.** *Proposal:* after Import, when balances differ, name as the probable cause an income in the file's period that no bank line made and that equals the difference, with a link to it; once corrections exist, offer to turn that income into a correction. **Pick:** OK. **Pavel:** "On the balance check after the import in general: thanks for that idea. I'd like to see if there were any transactions that didn't match the bank statement, and which ones were they, yeah.

On this question: looked at the new branch, it looks great! Please commit it." (C7; the `corrections` branch was merged the same day, merge 28824ca.)

### Pavel's chat messages, 2026-11-29

- "can you please rename 'If ticked:' into 'Default:'?" (C6)
- "There were some unclearness in there, but I think you'll figure out what I meant. If not, please ask me."
- "A correction on DB migrations: since there is nothing live yet, we can change the existing migrations, that's not a problem yet." (C10)

### Claude's readings, confirmed in chat

Four answers were open to more than one reading (C1, C2, C4, C8); Claude wrote down how it read them, together with how the other requests would be built, and listed all eight to Pavel.

- **C1 (R2.17), Claude's reading.** If Pavel's row already holds the bank's amount plus the fee (he typed what left the account), the import still puts the fee into a fee part of its own; that is not a conflict. If his amount differs from the bank's by anything the fee does not explain (0.07 €, say), the line is highlighted and waits for his decision.
- **C2 (R2.12), Claude's reading.** Partly what the proposal meant: it gave an amount within 20 % only a little weight. Pavel's idea makes the exact amount the strongest context: among earlier lines with the same bank text, those with exactly the same amount are the most alike, above the same account; then an amount within 20 %. So "PayPal −24.91" is guessed like the last "PayPal −24.91", whatever other PayPal lines say.
- **C3 (R2.9).** A line in the review offers "Pick one of my rows…": a picker of Pavel's rows of that account around that day, wider than any automatic window. Picking one adds the bank's data to that row and corrects it with the bank's amount and time, the change shown before Import. The decision log records it as chosen by Pavel.
- **C4 (R2.11), Claude's reading.** Take the last 10 equally alike earlier lines (the same bank text, or the same merchant). If the 3 newest agree, they decide. Otherwise each outcome scores the sum of its lines' weights, 10 for the newest down to 1, and the highest wins; a tie goes to the newer. The hint says "Food: 7 of the last 10" or "Household: the last 3 in a row". This replaces "the newest decides".
- **C5 (R2.1).** When the dropped files include a Revolut statement whose lines name pockets with no pocket statement among the files, the files step says so and offers to add files; it does not block Review.
- **C6 (chat).** A waiting line shows "Default: …" (what happens if it is imported without deciding) in place of "If ticked: …".
- **C7 (R2.18).** After Import, the balance check lists, per account and the statement's period, Pavel's rows that no bank line was matched to or added to, and bank lines that were ignored or still wait; each opens in the dialog. The difference against the bank's balance shows next to them.
- **C8 (R2.4), Claude's reading and call.** The review lets Pavel select several lines of one account and "Combine into one" (one new transaction of their sum), or add them all to one of his rows through "Pick one of my rows…". Nothing combines lines by itself.

**Pavel:** "All's good, thanks."

## 2026-12-09: answers on the build's calls (retro page)

Pavel's picks and notes on the calls the engine and page builds made on his behalf, from the retro page. His words are quoted as he wrote them. What was built from each answer is in the engine plan's "Calls made while building", from call 448 on, and in the design (§6.6, §7.1, §8.2, §8.5, §9.2, §9.3).

- **Engine call 436** (picking a row for one waiting line silently turns another waiting line into an add to its other candidate). **Pick:** OK as built. **Pavel:** "I'd keep it as built – if there's such a situation, I'd say it means a mistake that will be visible on an audit later."
- **Engine call 188** (a line with a date only is stored at 12:00 as `bank`). **Pick:** change. **Pavel:** "Yes, please. Add this as a checkbox to "create/edit" transaction too.
  But how do we sort this data that has not time? Maybe using primary key, to keep it stable?" **Answer given:** rows sort by moment, then id (`TRANSACTION_ORDER_BY`), so the order is stable and the same on every device. Built as the time source `date` and the "No exact time" box (design §6.6).
- **Engine call 343** ("Two separate transactions" on a pair that fits one of his typed transfers). **Pavel** asked "Is this a call to rename button, or I misunderstand something?", then picked option (c): "343: both, (c)". Built as two choices: "A new transfer, not my row" (a transfer of its own) beside "Two separate transactions" (an expense and an income, his transfer untouched) (design §8.5).
- **Engine call 434** (re-importing an ignored transfer makes an expense plus an income). **Pick:** OK as built. **Pavel:** "Cannot imagine why I may choose to ignore a transfer like that, so it would make the data go out of balance."
- **Engine call 52** (a CSV with one unknown State row is refused as a whole file). **Pick:** change. **Pavel:** "Import stable rows, keep only the unknown as un-parseable." Built as a note on the file that names the unread rows (design §7.1).
- **Engine calls 106–110** (two equal same-day card holds, one reverted, known only from the PDF, may leave a duplicate). **Pick:** OK as built. **Pavel:** "Rare thing, will likely go away after openbanking api is connected."
- **Engine call 343, the choices out of reach** (the review offered "A new transfer, not my row" and "Two separate transactions" only through Decide, which the page drew only on waiting lines, so a pair, or a line naming the other account, that adds to one of his typed transfers by default could take neither). **Pick:** change. **Pavel:** "Fine, let's have both choices by default there." Built as Decide on such a line, with the same panel and choices (design §9.2; engine calls 461 and 462).
- **Engine call 452** (on a pair with a kept edit, "Two separate transactions" splits the pair and the edit is not applied, with no word on the page). **Pick:** change. **Pavel:** "Yeah, just a warning for now." Built as a warning under the panel's choices and on the split pair's first line (design §9.2; engine call 463).
- **Engine call 456** (a row with a date only is the default target of a line on its day, unless a row with a time is within a timed line's minute window). **Pick:** OK as built. **Pavel:** "Sadly, it is what it is." Kept as built.
