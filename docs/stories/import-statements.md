# Import: statements in: stories

> **Synthetic data.** Every amount, name, card tail and other value in this file is synthetic (invented or generalised), never copied from a real statement. Use only synthetic data in this file (MTKR-281).

Prefix: STMT
Mined: 2026-12-09 at commit a5e2a9e from the docs; compared with the tests and the code on 2026-12-10 (docs/stories/coverage/import-statements.md). Rules sourced to the app say so in Source.
Sources: docs/plans/2026-11-28-import-decisions.md (Rounds 1 to 10, "Review page, round 1" R1.x, "Context page, round 2" R2.x, the chat notes of 2026-11-29, "2026-12-09: answers on the build's calls"); docs/plans/2026-11-28-import-design.md §3, §5, §6.1, §6.3, §6.5, §7, §9.1, §9.4, §9.5, §11.2, §11.3, §12, §12.1, §15, §16; docs/import-map.md (the readers, the share target, pdf.js offline); docs/plans/2026-11-28-import-engine-plan.md "Calls made while building" (numbers cited per rule); docs/plans/2026-11-28-import-page-plan.md Tasks P1, P2, P3, P14 and "Calls made while building"; build records `.superpowers/sdd/2026-11-28-import/` (calls-wave6-night.md, calls-wave7.md, rulings-wave8.md, handover-3.md, engine-constraints.md); TASKS.md "Import"; REQUIREMENTS.md "Import"; CLAUDE.md "Tech Stack" (pdf.js, tz lookup), "Per-device state" (the staging database), "CI/CD & Hosting" (Web Share Target). Only Revolut's CSV, account PDF and savings statement are built; the other banks' PDFs are not (see "Decided, not built yet"). All example values are invented.

## STMT-01 Bring statement files into the app
The user has a month's statements, one file or several, on the PC or on the phone, and puts them on the Import page, or sends them from another app.
Where: the Import page (phone and PC); Android's "Send to" (installed app)

- **STMT-01.1** (screen) The Import page takes one file or many dropped onto its zone; nothing forces the user to drop them one at a time.
  Example: the user drops `personal.csv`, `personal.pdf` and `joint.csv` together: all three are listed, each with its detected format and line count, in one review.
  Source: decisions Round 10 (Pavel: "allow for only one file to be uploaded – but also allow to upload many"); design §5 step 1, §12 "Drop zone".
- **STMT-01.2** (screen) Clicking the drop zone opens the system file dialog with several files selectable; the dialog offers CSV and PDF files.
  Example: the user clicks the zone, selects `march.csv` and `march.pdf` together in the dialog, and both are staged as a drop would stage them.
  Source: decisions Round 10 (Pavel: "when you click on it, it opens a dialog in which it will let to open more than one file"); page plan P2.
- **STMT-01.3** (screen) More files can be added to a review already under way, from a smaller drop zone on the account question and from the review's "Add files"; their lines join the same review.
  Example: the review holds `march.csv` (40 lines); the user drops `march.pdf` (38 lines) on the review: it joins the review, and the review now lists two files.
  Source: design §6.3 ("Dropping more files adds their lines to the same review"), §12 "Files"; page plan P2 (compact drop zone), "Calls made" 9.
- **STMT-01.6** (screen) A file whose bytes are already in the review is not added a second time, whatever its name; the page names it as already there.
  Example: `march.csv` is in the review; the user drops a copy renamed `march (1).csv`: the review still holds one file and the page says the file is already in this review.
  Source: engine plan "Calls made" 8 (a file in review dropped again is refused by its content hash); page plan P2 ("<name> is already in this review"), "Calls made" 8.
- **STMT-01.7** (screen) A file that an earlier Import kept on the device, dropped again, is read again into the review as a file that had left staging: its lines show as seen before and add nothing; the file keeps its original name, drop time and imported mark.
  Example: `may.csv` was imported on 5 Jun; on 9 Jun the user drops it again: its lines appear under "Seen before", none is offered as new, and "Files on this device" still shows it as imported on 5 Jun.
  Source: design §12.1 ("one not in review is read again into the review"); engine plan "Calls made" 7.
- **STMT-01.8** (screen) On an Android phone with the app installed, "Send to → Money Tracker" from another app (a bank's app, a file manager, a mail attachment) opens the Import page with the shared CSV and PDF files staged as a drop would stage them; the page names them as "Received from another app: <names>".
  Example: the user shares `statement.pdf` from the bank's app: the Import page opens and says "Received from another app: statement.pdf", and the file is listed and kept like a dropped one.
  Source: design §12.1 (Pavel: "Yup, correct, thanks."); page plan P1, P14.
- **STMT-01.9** (data) The share handler refuses a share that is not from the app's own origin and a share that is too big, and keeps nothing then: a POST marked cross-site or same-site, or from another origin, is refused; so is a share of more than 20 files or more than 50 MB in total, whole, before anything is kept. The Import page then says the shared files could not be received. A request with no origin information, which an OS share sheet may send, is accepted.
  Example: a share of 21 small CSVs is refused as a whole: the inbox stays empty and the page says they could not be received; a share of 20 files totalling 49 MB is accepted.
  Source: page plan P14, "Calls made" 22, 23; calls-wave6-night.md 16; calls-wave7.md "Sharing from Android" 1.
- **STMT-01.10** (screen) Files received from another app wait in a small inbox until the page has staged them; if staging fails the page says so and the files stay in the inbox for the next visit, and the inbox is emptied only after they are staged. The page looks at the inbox on every visit to the Import page, not only when it was opened from the share sheet.
  Example: a shared CSV cannot be staged (the device storage refuses): the page says so, the file stays in the inbox; the user opens the Import page tomorrow and it is staged then, and the inbox is emptied.
  Source: page plan P1 (the shared-files seam), "Calls made" 10; calls-wave7.md "The first screen" 9.
- **STMT-01.11** (data) A shared file with no type is kept as an unknown binary type and handed to the page as it came; received files are listed in the order they arrived.
  Example: three files shared at once, `b.csv`, `a.csv`, `c.pdf` in that order, are listed `b.csv`, `a.csv`, `c.pdf`.
  Source: page plan P14, "Calls made" 20, 21; calls-wave7.md "Sharing from Android" 2.
- **STMT-01.12** (screen) The manifest lists `text/csv`, `text/comma-separated-values`, `application/csv`, `.csv`, `application/pdf` and `.pdf` as share types; nothing tells the user when a CSV is not offered, and "Send to" on a real phone was not run.
  Example: A file manager labels a CSV with a type the manifest does not list: "Money Tracker" may not show in the share sheet and nothing explains why.
  Source: page plan P14 ("not checked"); TASKS "Import" ("Phone test, Android's 'Send to'", real Android not run); handover-3.md §2. app (2026-12-10): `vite.config.ts:73-92`.
- **STMT-01.13** (screen) A drop or a picked file has no limit on count or size; only a share has limits (STMT-01.9).
  Example: The user drops 60 PDFs of 5 MB each at once: all are taken, with no limit.
  Source: design §14 (history years of lines, measured for 1,600 and 5,000 lines only); page plan P14 (limits apply to shares). app (2026-12-10): `src/components/import/ImportDropZone.vue:53`.

## STMT-02 See what each file is and what it brought
After dropping, the user checks that the app understood each file before going on.
Where: the Import page, the file list (phone and PC)

- **STMT-02.1** (screen) The app recognises a file's format from its content, not from its name or its extension: a Revolut CSV by its header row, a Revolut account PDF and a Revolut savings statement by their titles and section headings.
  Example: a Revolut CSV saved as `export (3).csv` is listed as "Revolut CSV"; the same bytes saved as `notes.csv` are also "Revolut CSV".
  Source: design §5 step 2.
- **STMT-02.2** (screen) A file no reader knows is listed as "Not recognised" with the reason "No reader knows this kind of file yet." and is not read: it brings no lines. A PDF that pdf.js cannot open is listed the same way.
  Example: the user drops a PDF statement of a bank the app has no reader for, and a broken PDF: both show "Not recognised", the review holds no line from them, and they do not stop the other files.
  Source: design §5 step 2, §12 "Files"; page plan "Calls made" 30; engine plan "Calls made" 212.
- **STMT-02.3** (screen) A file whose format is known but whose data cannot be read is listed as "Not readable" with the reason, and brings no lines. The reason may quote statement text, so it is shown on screen only: never logged, never put in the sync error state, never sent anywhere.
  Example: a Revolut account PDF with a row that has an amount both in Money out and in Money in is listed "Not readable" with the reason; nothing from that file is staged.
  Source: design §7.4, §12 "Files"; engine plan "Calls made" 55, 76; page plan P2.
- **STMT-02.4** (screen) When pdf.js cannot be loaded, a PDF is listed as "Not readable" with the reason; the failure is not remembered for the session, so the same PDF dropped again after the load works is read.
  Example: a PDF dropped while pdf.js fails to load shows "Not readable"; dropped again once the chunk loads, it is read.
  Source: engine plan "Calls made" 39, 212.
- **STMT-02.5** (screen) One file that is not recognised or not readable never stops the others: each file is read on its own and the rest are staged.
  Example: the user drops a good CSV, an unreadable PDF and a file nothing reads: the CSV's lines are in the review, and the other two are listed with "Not readable" and "Not recognised".
  Source: engine plan "Calls made" 52 (`readStatement` catches per file; the part about refusing a whole CSV is replaced by STMT-04.6).
- **STMT-02.6** (screen) The lists show a file's lasting note ("Not readable", "Not recognised", or a reader's note about it) and never the one-time reading error. "Files on this device" calls an unknown-format file that is not noted "Not recognised" "Not readable", by the same rule as the file list.
  Example: after a reload, a Revolut PDF that failed to read still says "Not readable" in "Files on this device", without the one-time error text that quoted a line.
  Source: page plan "Calls made" 30, 59; calls-wave7.md "The first screen" 7.
- **STMT-02.7** (screen) For each file the list shows its name, its format ("Revolut CSV", "Revolut PDF", "Revolut savings statement"), and one line of what it brought: the number of lines, the period, and the products or pockets. A period always carries the year of its end and spans the started, dated and completed days of the file's lines.
  Example: a CSV of 143 lines from 1 Nov to 28 Nov 2026 with the Current product and two pockets reads like "143 lines · 1 Nov – 28 Nov 2026 · Current and Deposit (two pockets)".
  Source: design §12 "Files"; page plan P2, "Calls made" 32.
- **STMT-02.8** (screen) A PDF in the same review as a Revolut CSV is described as matching that CSV line by line and as adding the paid amount and currency for its foreign payments; a PDF alone is described as having dates only. A PDF counts as beside its CSV whenever any Revolut CSV is in the review, and a PDF line counts as a foreign payment when its paid currency differs from its account's.
  Example: a CSV and a PDF dropped together: the PDF's line reads "Matches the CSV line by line · adds the paid amount and currency for 4 foreign payments (USD, AMD)"; the same PDF dropped alone reads "38 lines · dates only".
  Source: page plan P2, "Calls made" 27, 28.
- **STMT-02.9** (screen) Under the list one line counts the reverted lines that were left out and the pending lines that come in now.
  Example: a CSV with 2 reverted and 3 pending lines is followed by a line saying 2 reverted lines were left out and 3 pending lines come in now.
  Source: page plan P2.
- **STMT-02.10** (screen) Each file in the list has outlined Download and Remove buttons; on a phone only the icons show, and each has an accessible name that names the file.
  Example: on a phone, the row of `march.csv` shows two icon buttons named "Download march.csv" and "Remove march.csv"; on a PC the same buttons also show their words.
  Source: page plan P2; CLAUDE.md "UI rules" (icon buttons carry a text label where there is room).
- **STMT-02.12** (screen) When a Revolut statement's lines name savings pockets and no statement of those pockets is among the files, the list names the missing pockets and offers to add their statements, saying each pocket's lines and balance are then checked; it never blocks the review.
  Example: a CSV whose Deposit lines name pockets "Holiday" and "Rainy day", with only "Holiday"'s savings statement dropped: the list asks for "Rainy day"'s statement only, with an "Add files" button, and the user can still go to the review.
  Source: decisions R2.1 (Pavel: "if we detect that the user dropped a revolut-shaped statement, ask him to also supply pdfs and csv's from pockets"; C5); design §12 "Files"; page plan P2.
- **STMT-02.13** (screen) A savings statement is recognised only when its PDF names Revolut as well as "Savings Statement", so another bank's savings statement is not read as Revolut's.
  Example: a PDF titled "Savings Statement" from another bank is "Not recognised"; one that also names Revolut is "Revolut savings statement".
  Source: engine plan "Calls made" 81.

## STMT-03 Tell the app which account each part of a file belongs to
A Revolut CSV does not say which of the user's accounts it belongs to, and one file holds several products and pockets. The first time, the app asks per part; after that it remembers.
Where: the Import page, the account question (phone and PC)

- **STMT-03.1** (screen) For a file that does not name its account, the first import asks, for each part of the file (the Current product, each savings pocket found in the Deposit lines' texts or named by a savings statement, and the Savings product), which app account it is; a part can also be left out with "Ignore these lines". A line at the top says the file does not say which account it belongs to and that answers are remembered.
  Example: a Revolut CSV with Current lines, Deposit lines naming "Holiday" and "Rainy day", and Savings lines shows four parts, each with the number of its lines.
  Source: design §11.2 "The account question"; decisions Round 3 samples ("The Revolut CSV does not say which account it belongs to"), R1.4, R1.6; page plan P3.
- **STMT-03.2** (screen) Each part shows its line count and why an account is suggested; the accounts of the part's currency are listed best first, the best one is pre-picked and drawn as a suggestion; an account the ranking scores 0 is never offered as the likely one and never pre-picked.
  Example: a EUR part, with accounts "Revolut EUR" (its balance continues the file) and "Wallet EUR" (nothing in common): "Revolut EUR" is pre-picked with its reason; "Wallet EUR" is listed after it without a reason and is not pre-picked.
  Source: page plan P3, "Calls made" 4, 35; decisions R1.6 (Pavel: "Not sure what exactly is meant here, but it is sensible").
- **STMT-03.3** (calc) One shared ranking serves every format and learns nothing: it lists the live accounts in the part's currency (the currency only filters, it adds no score) and scores them from what the file says (a header IBAN, the file name, pocket names, the first balance), the rules (a masked card counts only through an identifier rule), lines already recorded for the account, a running balance that continues the account's balance in the app, and the same name. Deleted and archived accounts are not ranked, and an account name shorter than 3 characters never matches a file name.
  Example: two EUR accounts, "Revolut EUR" (balance 100.00 € on 31 Oct) and "Wallet EUR" (balance 0.00 €); the file's first line has Amount −14.78 and Fee 0.15 and Balance 85.07: the balance before it is 85.07 − (−14.93) = 100.00, which continues "Revolut EUR" and not "Wallet EUR"; an archived "Old Revolut EUR" of 100.00 € is not offered.
  Source: design §11.2 "Account suggestions" (Pavel: "Try to add heuristics to the pdf parsing engine – and use those to rank which accounts are more likely"); decisions R2.2 (Pavel: "Yup, looks good. Thanks!"); engine plan "Calls made" 115, 118, 119. app (2026-12-10): `src/import/accounts.ts:8-15`; the currency is a filter and the card goes only through an identifier rule, where the design lists both as ranking evidence.
- **STMT-03.4** (calc) A file's balance before its first line is its first balance minus that line's account-side amount, where the account side is Amount minus Fee, so a fee charged on top is included.
  Example: first line Amount −14.78, Fee 0.15, Balance 85.07: the account side is −14.78 − 0.15 = −14.93, so the balance before the line is 85.07 − (−14.93) = 100.00.
  Source: engine plan "Calls made" 119; design §11.1 ("Revolut's account-side amount is always Amount − Fee").
- **STMT-03.5** (data) [retired 2026-12-15: replaced by STMT-03.20 with STMT-03.15 to STMT-03.17; MTKR-324 keeps an answer for both Revolut formats and per statement, so the same part of another holder's statement, or of a CSV alone once two statements have rules, is asked again] An answer to the account question is kept as a rule, so the next import of the same part is not asked again; a second answer to the same question replaces the first, except that the answer for a part of a Revolut file is kept per account, so the personal and the joint account can both have a Current.
  Example: the user answers "Current → Revolut EUR" for the personal file; next month's personal file has its Current part answered at once. The joint account's file, answered "Current → Joint EUR", does not replace the first answer.
  Source: design §6.2, §11.2; decisions R2.14 (Pavel: "Got it, make sense!"). See also STAGE-07.2 and STAGE-17.2 for the rule as the Rules list shows it.
- **STMT-03.6** (screen) "Ignore these lines" leaves a part out of the file; the choice is remembered as a rule, and the lines are not offered again.
  Example: the user ignores a test pocket's two lines opened and closed within a minute; next month's file with the same part is answered at once and those lines stay out.
  Source: decisions R1.4 (Pavel: "Doubt this will happen, but OK."); design §6.2, §11.2; page plan P3.
- **STMT-03.7** (screen) "New account" opens the usual account dialog pre-filled, with the pocket's name, or "Revolut <product>" for a Revolut file, and the account the user saves answers the part.
  Example: for the part "Deposit · Rainy day" the dialog opens with the name "Rainy day" and the part's currency; after saving, "Rainy day" is the part's answer.
  Source: design §11.2; page plan P3, "Calls made" 37.
- **STMT-03.8** (screen) The question's "Review <n> lines" button counts the lines of every part not ignored; pressed while a part has no account it refuses and says which part still needs an account.
  Example: a file with parts Current (120 lines), "Holiday" (8 lines) and "Rainy day" (5 lines) answered except "Rainy day": the button reads "Review 133 lines" and, pressed, says the "Rainy day" part still needs an account; with "Rainy day" ignored it reads "Review 128 lines".
  Source: decisions R1.7 (Pavel: "I trust you on these, if they are marked 'sensible'"); page plan P3, "Calls made" 36.
- **STMT-03.9** (screen) Cancelling the account question asks "Remove the files?" first; it then removes every file that still has a part with no answer and keeps the files whose parts are all answered.
  Example: two files are staged, `a.csv` fully answered and `b.csv` with one open part; Cancel, confirmed, removes `b.csv` and keeps `a.csv`.
  Source: page plan "Calls made" 33 (may be controversial, not answered by Pavel). app (2026-12-10): `src/components/import/PartQuestions.vue:324` ("Remove the files?" is the dialog header).
- **STMT-03.10** (screen) A Revolut Deposit line is assigned to a pocket's account by the pocket name in its text. A line naming no known pocket (a pocket's first deposit, which carries a default product name because the pocket was renamed later, and a Revolut Pay purchase funded from a pocket) is "decided line by line in the review": it waits for the user, whose choice can become a rule, unless a savings statement among the files assigns it.
  Example: a Deposit line `To EUR Holiday` goes to "Holiday"; a line with the default product name waits; with the pocket's savings statement dropped too it is assigned to that pocket when exactly one pocket's savings line pairs with it, and waits when two do.
  Source: design §11.3, §7.3; decisions R1.8, Round 10 (Pavel: "Yeah, there was a rename one day."); engine plan "Calls made" 193.
- **STMT-03.11** (screen) After a partial Import takes some of a file's lines, the lines that stay go to the accounts their parts were given (the user's answers, a rule's, the ranking's), so the account question is not asked again for that file (such an answer is worded "the answer this part had when some of its lines were imported"); a failed or refused Import keeps no such answers, and Undo gives back the answers the files had before.
  Example: 80 of a file's 120 lines are imported with its Current part answered "Revolut EUR"; the remaining 40 lines are in the review under "Revolut EUR" with no question.
  Source: design §6.3 (`kept_answers`, 2026-12-03, Task R2); import-map "The import store"; calls-wave7.md "After a partly imported file" 3.
- **STMT-03.12** (screen) The account question opens with one short sentence for someone who does not know the file yet, saying that the file does not say which of the user's accounts it belongs to, that they pick the app account for each part, and that the answers are remembered; there is no screenshot or longer introduction.
  Example: the user opens the account question for the first time: the line above the parts says the file does not say which account it belongs to and that the answers are remembered for the next import.
  Source: page plan P3 ("A short line opens the question, for someone who does not know the file yet"); design §11.2 ("The context page described this screen before its questions"). Pavel's R1.7 remark ("add screenshots or a description at the start of the group") was about how the build's review cards presented the account question to him, not about the app's screen, so it is no conflict; the short line is the description. An earlier reading of this rule as a `[conflict]` is withdrawn.
- **STMT-03.13** (data) An answer kept from an earlier partial Import counts only when the part's own answering (the user's answer, a rule, the ranking) gives none. When the user removes a part's rule after a partial Import, the part falls back on the answer kept from that rule instead of asking again.
  Example: the rule "Revolut · Current · EUR → Revolut EUR" is deleted after half the file was imported: the file's remaining Current lines still go to Revolut EUR, labelled as kept.
  Source: design §6.3 (2026-12-03 note); engine call 401 (may be controversial).
- **STMT-03.14** (screen) "Review <n> lines" saves the answers of every part still open, in every file, in one step: the answers and their rules are written together and the review is built once, not once per part.
  Example: two files with three open parts between them; pressing "Review 3 lines" builds the review once and every part has its account.
  Source: MTKR-324 (Pavel: "when I select the account click "Review XXXX lines", it takes quite some time for the accounts to be assigned to the page").
- **STMT-03.15** (data) The answer for a part of a Revolut CSV or account PDF is kept as one rule for both formats (product, currency and pocket), so the next import of that part in either format is answered; the rules list shows it as "Revolut · <product> · <currency or pocket>". A rule kept before for one format counts for the other too. A savings statement's part keeps a rule of its own. Rules of one question that still disagree, one ignoring the lines and one naming an account (kept for the CSV and for the PDF apart before, or for two statements), answer nothing: the part is asked. A part answered differently from its own statement's rule replaces that rule instead (STMT-03.20), so "Ignore these lines" stays (STMT-03.6).
  Example: the user answers "Current → Revolut EUR" for a CSV and its PDF; next month only the PDF is dropped, and its Current part is answered at once; the rules list reads "Revolut · Current · EUR → Revolut EUR".
  Source: MTKR-324 (Pavel, 2026-12-15, on whether the rule should also cover the other format: "I'd say it should.").
- **STMT-03.16** (data) A part's answer is kept with whose statement it was answered for, its own file's even when the question asked for several files at once: the account PDF's IBAN and holders, a savings statement's holder, a CSV's those of its PDF in the review, each stored only as a hash, so no name or IBAN reaches the synced rules; a savings statement's holder never goes on a CSV's or PDF's rule, nor a joint account's IBAN and holders on a pocket statement's. A rule answers a file only when the file says whose it is and it agrees: the same IBAN, or, where one of them has no IBAN, holders of whom one set holds the other. A statement of another IBAN or another holder is asked, and the rule does not even suggest its account there; a rule kept with no statement (before this, or for a CSV alone) suggests its account but answers no file that says whose it is.
  Example: Anna answered "Current → Revolut EUR" for her PDF; Bea's PDF (another IBAN, her name on it), which also has "Current · EUR", is asked, with no account suggested by Anna's rule; Anna's next PDF is answered at once.
  Source: MTKR-324 (Pavel, 2026-12-15: "My wife also has an account, and its statements will also bear "Account (Current Account)", but the PDF will state a different name on it. Different IBAN for sure. Use it too to discriminate between different accounts, please.").
- **STMT-03.17** (data) [retired 2026-12-16: replaced by STMT-03.22; MTKR-330 lets a rule answer a CSV alone only when the CSV's opening balance continues the account a Current rule names] A CSV with no PDF of it in the review does not say whose it is: the rules answer its part only while they were all answered for one statement; once rules of two statements exist for the part, the CSV's part is asked, its accounts suggested by the rules, and answered at once only by stronger evidence (its lines recorded before, or its balance continuing an account's).
  Example: rules for "Current" exist for Anna's and for Bea's statements; a CSV dropped alone is asked which account its Current part is, unless its first balance continues one of the two accounts.
  Source: MTKR-324 (findings, "A lone CSV has no identity", following Pavel's two answers of 2026-12-15).
- **STMT-03.18** (screen) The account question asks once for a part that several files of the review show, when the review ties the files together by their lines (a CSV and its account PDF sharing a completed line with its balance; a savings statement and an account statement naming its pocket and sharing a pocket's line, when both say whose they are and agree, or neither does: a CSV alone never with a savings statement naming its holder), never by the part's name alone, and only when whose statements they are does not differ and the part has no different answers in them. Tied files show under one heading; the row lists the files it covers, by their short names, and its answer goes to the part in each of them.
  Example: a CSV, its PDF and the savings statement of "Rainy day" show one row "Deposit · "Rainy day"" (in all three) and one row "Current · EUR" (in the CSV and the PDF) instead of five pickers; Bea's PDF beside them keeps its own heading and rows.
  Source: MTKR-324 (Pavel: "Perhaps we should automatically link them together"; "As it is right now, it is confusing and error-prone. And repetitive.").
- **STMT-03.19** (screen) A row that covers several files has a "Different accounts" button, which asks for the part in each file on its own; while two rows read alike, their buttons name their files.
  Example: the user presses "Different accounts" on "Current · EUR" of a CSV and its PDF: two pickers show, and the user picks Revolut EUR for the CSV and Joint EUR for the PDF.
  Source: MTKR-324 (Pavel: "offer a button "File X actually has a different account with the same name" that will allow to select them individually").
- **STMT-03.20** (data) An answer to the account question is kept as a rule for its part's question (STMT-03.15) and the statement it was answered for (STMT-03.16), so the next import of that part of that statement is not asked again. An answer that differs from the saved rule of the same question and statement (the one that answered or suggested the part) replaces it: the Import that saves the new rule removes the old one in the same step, as editing a rule in the rules list does, so "Change" to another account or to "Ignore these lines" holds the month after. For a CSV alone's Current, which keeps no statement, only a change between an account and ignoring replaces; another account answered there is kept beside the first, so the personal and the joint account can both have a Current, and their CSVs alone are then asked. A CSV alone's other parts are kept with its Current account as their statement (STMT-03.22): an answer replaces the saved rule of that Current account, never one kept with another, so Bea leaving out her "Rainy day" never removes Anna's. Within a review, answering a file's part again replaces the rule staged for that part (also when a PDF joined since and the part is asked again with it); two different answers for one statement's parts (after "Different accounts") are both kept, and the next import of that statement asks. A part its balance answered (a Current, STMT-03.22) keeps a rule too, as if it had been answered with that account: staged when the account question is answered for its file and, where none is staged (the question was never asked), saved with an Import that takes lines of its file, unless a rule of its question already names that account for that statement or Pavel deleted that rule in the rules list (an answer he gives in the question brings it back).
  Example: Anna's "Rainy day" pocket was answered with the account Rainy day; next month she presses Change and "Ignore these lines" and imports: the rule naming Rainy day is gone, and the month after the pocket's lines are left out again with no question. In one review she answers her Current, then Bea's: both rules are staged and saved with the Import.
  Source: design §6.2, §11.2; decisions R2.14 (Pavel: "Got it, make sense!"); MTKR-324 (Pavel, 2026-12-15; the coordinator's ruling of 2026-12-16 on the re-check, "a second answer replaces the first"). Replaces STMT-03.5. The rule of a part its balance answered, and a CSV alone's Current account as its other parts' statement: MTKR-330 (the coordinator, 2026-12-16, on Pavel's option C).
- **STMT-03.21** (screen) The account picker of the account question lists the suggested accounts first, each with its reasons under its name and no heading above them; the other accounts follow under their groups' headings ("Other accounts" when there are no groups). The list looks the same whichever account is picked, and a screen reader hears each suggestion's reasons with its name.
  Example: a EUR part where "Revolut EUR" and "Revolut Rainy day" both continue the file's balance and "Wallet EUR" has nothing in common: the list reads "Revolut EUR" (The file's opening balance continues its balance), "Revolut Rainy day" (the same), then "Other accounts" and "Wallet EUR"; with "Wallet EUR" picked, no heading appears above the two suggestions.
  Source: MTKR-328 (Pavel, 2026-12-15: "Please join it together with the most likely entry – or drop altogether."); the coordinator's decision, 2026-12-15.
- **STMT-03.22** (data) A Revolut CSV with no PDF of it in the review does not say whose it is; its opening balance does. The opening is the balance before its first Current line that carries one (STMT-03.4); the pockets and Savings share one balance and have none of their own, so the Current's opening speaks for the whole file, and its Current account is its statement. When it continues exactly one account in the app, and a rule for the Current part names that account, the file is that account's statement: its Current is answered, and each other part is answered only by a rule of that statement: one kept from a CSV alone with that Current account, or one kept for the statement (STMT-03.16) of the Current rules naming that account. A rule kept with neither (before statements were kept) cannot tell whose it is and never answers a CSV alone: its part is asked, its account pre-picked. Otherwise no rule answers any of its parts: each is asked, its rule's account suggested and pre-picked; a balance that continues exactly one account still answers the Current with that account. When the balance cannot tell, because the opening is exactly 0.00 (a first statement, or an emptied account), it continues two accounts or more, or it continues none while an account a Current rule names has no transaction or correction before it yet, no part of the file is pre-picked and the question says why once, above its parts. A rule kept from a CSV alone keeps the Current account the CSV was answered with as its statement (STMT-03.20), and a Current its balance answered keeps a rule as an answered part does, unless Pavel deleted that rule in the rules list, so the next month's CSV alone of that account is vouched for even when its Current was never asked. A CSV some of whose lines an Import already took keeps the answering it had then (STMT-03.11). A CSV staged with its PDF, a PDF and a savings statement say whose they are (STMT-03.16) and are not affected; an account PDF whose header gives no IBAN and no holder is still answered by the rules while they were all answered for one statement.
  Example: Anna's rules say Current → Revolut EUR and "Rainy day" → Rainy day, and Revolut EUR holds 1,000.00 € on 31 Oct. Her November CSV alone opens at 1,000.00 € and goes in with no question, Rainy day too. Bea's CSV alone, opening at 250.00 €, is asked, with Revolut EUR and Rainy day pre-picked. If Revolut EUR held nothing yet, or Joint EUR also held 1,000.00 €, or Bea's first CSV opened at 0.00 € while Revolut EUR was emptied to 0.00 €, the CSV would be asked with nothing pre-picked, pockets included. Bea's CSV alone continuing Joint EUR, which her Current rule names, has its Current answered, but its "Rainy day" is asked when the only rule for "Rainy day" was kept before statements were kept, or for Anna's PDF while Bea's Current rule keeps no statement. With Pavel's rules as they are (kept before statements were kept), his November CSV alone asks once for "Rainy day", pre-picked; its answer is kept with Revolut EUR as its statement, and December's CSV alone goes in with no question. With only his pocket's rule, November's Current is answered by its balance and keeps its rule; if he deletes that rule in the rules list, it is not kept again.
  Source: MTKR-330 (Pavel, 2026-12-16, option C: "Yeah, balance is a great differentiator too. In the odd case it is the same, ask the user to manually provide the account we're importing."). Replaces STMT-03.17. The coordinator, 2026-12-16, on Pavel's option C: a Current its balance answered keeps its rule; after the review of that build, an opening of exactly 0.00 never vouches, no part of a CSV that cannot tell is pre-picked, a rule kept from a CSV alone keeps its Current account as its statement and a rule kept with none never answers a CSV alone's other parts, and a balance never brings back a rule Pavel deleted. Calls made while building, not answered by Pavel: the Current's opening speaks for the pockets and Savings; a CSV partly imported keeps its answering.

## STMT-04 Read a Revolut CSV correctly
The user exports a month or a year from Revolut as CSV and expects every real line to come in once, with the right amounts.
Where: the Import page (reading happens when files are dropped)

- **STMT-04.1** (data) A Revolut CSV is read with the columns Type, Product, Started Date, Completed Date, Description, Amount, Fee, Currency, State, Balance; the delimiter is a comma. A file with another header makes the file "Not readable", as does another CSV parse error such as a broken quote.
  Example: a file whose header lacks the Balance column is "Not readable"; a file with an unclosed quote in a Description is "Not readable"; in both the text itself is in doubt.
  Source: design §7.1 "Columns", "Rows the reader cannot read"; import-map `revolutCsv.ts`; engine plan "Calls made" 54.
- **STMT-04.2** (calc) A line's account-side amount is Amount minus Fee: the fee is charged on top of Amount; an empty Fee reads as 0.00; and −0.00 reads as zero.
  Example: Amount −14.78 and Fee 0.15: the account loses 14.78 + 0.15 = 14.93 (the account side is −14.93); with an empty Fee the account side is −14.78.
  Source: design §11.1 (the opening paragraph); engine plan "Calls made" 51, 54, 131.
- **STMT-04.3** (data) Lines whose State is REVERTED are dropped: never imported, never matched, shown folded under "Dropped" for reference; so are zero lines (a "Closing transaction" of 0.00 when a pocket is closed).
  Example: a file of 50 lines with 2 REVERTED and 1 closing line of 0.00 brings 47 lines to the review; the 3 others are listed under "Dropped".
  Source: design §7.1 "Reverted lines", "Zero lines", §9.1; page plan "Calls made" 82 ("Reverted by the bank, or of zero amount: shown for reference, never imported").
- **STMT-04.4** (data) Pending lines (State PENDING) come in now and are updated later when their completed line arrives (the update itself is MATCH's).
  Example: a CSV exported while a 12.40 € card payment is pending brings that payment in as a pending line; the review counts it among the pending lines that come in now.
  Source: decisions 6.3 (Pavel: "Import now, update later."); design §7.1, §9.4; page plan P2.
- **STMT-04.5** (calc) A file's period is the earliest to the latest day among all its Started and Completed dates.
  Example: lines started 3 Nov and 28 Nov, one completed 30 Nov: the file's period is 3 Nov – 30 Nov.
  Source: engine plan "Calls made" 51.
- **STMT-04.6** (screen) A row the reader cannot read (an unknown State, an Amount, Fee or Balance that is not a number, or the wrong number of fields) is left out of the lines and named in the file's note, and the rest of the file is staged; it is not a review line, is never imported and does not block "Import all as is". The note reads like "1 row not read: row 3 (unknown state "X")", counts the spreadsheet row with the header as row 1, names five rows at most and then says "and K more", and is drawn in amber with the words that nothing from them can be imported.
  Example: a CSV of 20 data rows where rows 3, 5, 6, 9, 12, 15 and 19 have a State the reader does not know: the other 13 lines are staged; the note names rows 3, 5, 6, 9 and 12 and then "and 2 more".
  Source: decisions "2026-12-09: answers on the build's calls", engine call 52 (Pavel: "Import stable rows, keep only the unknown as un-parseable."); design §7.1 "Rows the reader cannot read"; import-map `revolutCsv.ts`; overrides engine plan "Calls made" 52 as first built (a CSV refused whole).
- **STMT-04.7** (screen) A balance check may flag a gap next to an unread row, since the row's amount is missing from the file's running balance.
  Example: the file's balances run 100.00, 85.07, (unread row), 70.00 with no explanation for 15.07 between the second and fourth: the check shows a gap there; the note names the unread row.
  Source: design §7.1 "Rows the reader cannot read" ("A balance check may flag a gap next to an unread row").
- **STMT-04.8** (data) The CSV has no purchase side: a foreign card payment in the CSV carries only the account-side amount; the original currency and amount come only from the PDF.
  Example: a payment in USD debited 11.06 € shows in the CSV as −11.06 EUR only; with the same month's PDF in the review the line also gets "12.00 USD".
  Source: decisions "What the samples showed" (first round: "The Revolut CSV has no original currency for a foreign payment"); design §7.2.
- **STMT-04.9** (screen) The Revolut CSV header must match the English header character for character; a file with another header, a translated one included, is listed "Not recognised".
  Example: The user exports from a Revolut app set to German: its header differs and the file is "Not recognised".
  Source: design §16 "Other app languages" (open, with a sample that would settle it); decisions "What the samples showed" (second round: the Type wording changes with the app's language). app (2026-12-10): `src/import/revolutCsv.ts:140-142`.
- **STMT-04.10** (screen) A CSV whose header is not Revolut's, such as another bank's, is listed as "Not recognised", with the reason "No reader knows this kind of file yet.": a file is recognised as Revolut's by its header row, and the file that no reader recognises is listed as unknown and not read. "Not readable" is the lot of a file a reader has recognised (STMT-04.1).
  Example: a CSV of another bank, with columns Date, Details, Debit, Credit, is dropped: the list says "Not recognised", and the review holds no line from it.
  Source: design §5 step 2 and §12 ("Not recognised: no reader knows the format"); engine plan Task 8 interfaces (`readStatement`: "the first reader that recognises it; else 'unknown', note 'Not recognised'"; the Revolut reader recognises by the header). Import-map's "only a wrong header ... still makes it 'Not readable'" speaks of a file the reader has already taken as Revolut's; the records do not say how much of the header recognition checks, so a Revolut-looking header with a missing column is "Not readable" by STMT-04.1.

## STMT-05 Read a Revolut PDF or a savings statement
The user also has the PDF of an account, and the PDF of a savings pocket; the PDF can stand on its own.
Where: the Import page (reading happens when files are dropped)

- **STMT-05.1** (data) A Revolut account PDF alone imports its lines with the facts it has: dates only (no time of day), no line type; a completed line is dated by its booking (completion) date, a pending or reverted line by its start date; amounts come as unsigned figures in the Money out and Money in columns, so a figure in Money out is an outflow. Reverted lines are dropped, as in the CSV.
  Example: a PDF line with 12.40 in Money out is an outflow of 12.40; the same figure in Money in is an inflow of 12.40; a Reverted-section line is dropped.
  Source: design §7.2 "What it has", "Alone"; decisions R1.2 (Pavel: "Let's implement the version that could survive only one source of data from the very start").
- **STMT-05.2** (data) For a foreign card payment the PDF carries the original amount and currency and Revolut's rate; it also carries the acceptor's name and city and, on a transfer, the payee's IBAN; IBANs are stored without spaces, while the raw line keeps them as written. A purchase in the account's own currency is not kept as a second amount.
  Example: a PDF line debits 11.06 EUR for a purchase of 12.00 USD: the line holds both amounts; a line paid in EUR from the EUR account holds no purchase amount of its own.
  Source: design §7.2; engine plan "Calls made" 70, 187.
- **STMT-05.3** (calc) Every PDF parser reads dates through one shared module that knows the day, month and year orders DMY, MDY and YMD, the separators `.`, `/`, `-` and space, month names and abbreviations in at least English, German, Russian (nominative and genitive), Armenian and Kazakh, and 2- and 4-digit years; the order is inferred per file (any day above 12 decides, otherwise the format's declared default), never per line; a date that does not exist (31.02) is no date.
  Example: a file whose dates include 28.11.2026 is read day-month-year throughout, so 03.11.2026 is 3 Nov; a file of "13 Nov 2026" and "3 ноября 2026" lines is read by month names; "31.02.2026" is not read as a date.
  Source: design §7.4 (Pavel, R1.1: "Try to make pdf parsers to be able to consume multiple types of dates ... do not build it for revolut-only"); engine plan "Calls made" 28, 29.
- **STMT-05.4** (calc) Numbers are read in the forms `1,234.56`, `1.234,56`, `1 234,56` (a space, a no-break space or a narrow no-break space) and `1'234.56`, with a leading or trailing currency symbol or code, and the signs `-`, `−`, a trailing minus and parentheses; the style is inferred per file.
  Example: `1.234,56` and `1 234,56` both read as 1,234.56; `(12.50)` and `12.50-` both read as −12.50.
  Source: design §7.4; decisions R1.1.
- **STMT-05.5** (screen) A PDF whose dates or numbers the shared module cannot read is listed "Not readable" with the reason; the reason may quote the offending text and is shown on screen only (STMT-02.3).
  Example: a file whose dates fit more than one order and have no day above 12 and no declared default for the format is "Not readable" with the reason, rather than guessed.
  Source: design §7.4; engine plan "Calls made" 30, 35.
- **STMT-05.6** (data) A PDF's period is the one its section headings state, from the earliest "from" to the latest "to", not its lines' first and last dates; a savings statement's period is its first and last lines' dates.
  Example: a PDF titled for 1 Nov to 30 Nov whose last line is dated 27 Nov has the period 1 Nov – 30 Nov; a savings statement whose first and last lines are 4 Nov and 29 Nov has 4 Nov – 29 Nov.
  Source: engine plan "Calls made" 74, 82.
- **STMT-05.7** (screen) A PDF row that cannot be read (both Money out and Money in, or two amounts under one column), a heading naming a section the reader does not know when a row starts under it, or an amount in another currency than the statement's title makes the whole file "Not readable", where a CSV row that cannot be read is only named in a note.
  Example: a PDF with one row holding amounts both in Money out and in Money in is "Not readable" as a whole, and none of its 40 other lines is staged.
  Source: engine plan "Calls made" 75, 76, 78, 83 (built); contrast with STMT-04.6.
- **STMT-05.8** (screen) A PDF row whose fee, original-currency amount or balance is not a number, and a savings row with no Balance or an unreadable one, is left out of the lines and named in the file's note, like a CSV row (STMT-04.6), while the rest of the file is read. A row whose date, amount or currency cannot be read, a row with both or neither of Money in and Money out, and a PDF row with two amounts under one column still make the whole file "Not readable" (STMT-05.7, STMT-05.9).
  Example: a 40-line PDF whose 12th row has the fee "€oops" stages 39 lines and the note reads "1 row not read: row 12 (page 1: the row "Grocer" of Jan 3, 2026: cannot read the fee "€oops")"; a PDF with one row holding two amounts under one column is still "Not readable" and none of its 40 lines is staged.
  Source: decisions "2026-12-09: answers on the build's calls" (engine call 52, CSV only); engine plan "Calls made" 76, 83, 85; stories-build-design §2.6 (2026-12-10); app (2026-12-10): `src/import/revolutPdf.ts:451`, `src/import/revolutSavings.ts:261`, `src/import/unreadRows.ts`.
- **STMT-05.9** (data) A savings statement holds one pocket's deposits, withdrawals and daily net interest with dates only and that pocket's own running balance on every line; it must name exactly one pocket on every line, a row with both or neither of Money in and Money out, or a negative Money in or Balance, makes the file "Not readable" (a row with no Balance, or an unreadable one, is only named, STMT-05.8), and so do amounts in two currencies.
  Example: a savings statement whose lines name "Holiday" and "Rainy day" is "Not readable"; one naming only "Holiday" imports that pocket's lines, dated only.
  Source: design §7.3 "What it has", "Alone"; engine plan "Calls made" 83, 84, 85.
- **STMT-05.10** (screen) A PDF is read offline from the first visit: its reader and worker are downloaded and kept at install like the rest of the app, so, with the network off after the first visit, dropping a PDF still reads it.
  Example: after the first visit and a reload, the user turns the network off and drops a statement PDF: it is read and listed with its format.
  Source: decisions "Pavel's chat message, 2026-11-29" (Pavel: "I want 'pdfjs-dist, loaded only when a PDF is read' be available offline as well, not on-demand"); design §12 "pdf.js works offline"; import-map "Build: pdf.js and the time-zone lookup"; handover-3.md §2 (the offline built app checked in a browser).
- **STMT-05.11** (screen) The app makes no browser check for PDF support: when pdf.js fails to load the file is listed "Not readable", and when pdf.js cannot open it "Not recognised".
  Example: The user drops a statement PDF in a browser below the pdf.js floor: pdf.js fails to load and the file is listed "Not readable".
  Source: engine plan "Calls made" 41; import-map "Build: pdf.js". app (2026-12-10): `src/import/pdfText.ts:9`; `src/import/detect.ts:85-98`.
- **STMT-05.12** (data) The account PDF and the savings statement say whose statement they are: the account PDF its holders, from its "Account name" when the header labels one (a joint account's names every holder, joined by "&"), else from the name line that opens the address block above the IBAN, each name on it one holder; the savings statement its holder, the first line on the left of page 1 under the title and dates. A line there that is no name (a number in it, or a word of the page's furniture), or a PDF header with no IBAN label, gives no holder rather than a wrong one. A CSV names none. The names stay on the device; only their hashes leave it (STMT-03.16).
  Example: an account PDF whose address block opens "Anna Example" is Anna Example's; a joint account's, "Account name Anna Example & Bea Sample", is both of theirs; a savings statement under "Anna Example" is hers.
  Source: MTKR-324 (findings, "What each format carries": the holder on page 1 of every account PDF and savings statement, labelled "Account name" on the joint one).
- **STMT-05.13** (data) A savings statement's line records where its row sits on its page (the page and the row's top and bottom, a wrapped row whole, a row split by a page break on the page it starts on), for the transaction dialog's crop, and nothing else of a PDF line; a line of the CSV or the account PDF that it bridges to never takes anything from it, so the account PDF's purchase side, fee and card stay on that line, whichever of the two is read first.
  Example: a withdrawal from "Rainy day" in the CSV, the account PDF and the pocket's savings statement is one review line with the PDF's card and fee; the savings statement's row has its own area on its page.
  Source: MTKR-321 (Pavel, 2026-12-15: "three pdfs and two csvs, so I expect three screenshots"; findings: "A savings line given extras only for its area must not take the place of the account PDF's extras"); built in MTKR-324.

## STMT-06 Not bring the same line twice
The user's statements overlap: this month's export repeats last month's end, the same month arrives as CSV and as PDF, two accounts' exports share a day. Each line should become one transaction, once.
Where: the Import page (the review's "Seen before" group), every import

- **STMT-06.1** (data) A line is counted, not just looked up: when a file brings n lines with the same key and the app already holds m recorded lines with that key for the account, the newest n − m are new; so a line is never dropped just because its key is known, and identical twins all come in.
  Example: a file lists three equal 3.80 € bus tickets with one key; the app already holds two lines of that key: one line, the newest of the three, is new, and two are seen before. A first import of the same file adds all three.
  Source: design §7 "Count, don't test for existence"; decisions "What the samples showed" ("Fully identical twin lines occur in all three banks").
- **STMT-06.2** (data) Importing the same file again, or an overlapping export of the same account, adds only lines the app has not recorded; lines already recorded show under "Seen before".
  Example: a Feb–Apr export of 60 lines is imported after a Jan–Mar export; 40 of its lines lie in the overlap and are seen before, so 60 − 40 = 20 are new.
  Source: decisions Round 1.1 (the playback "re-importing an overlapping statement must add nothing", accepted: "That's it, go on"); design §7, §9.1; engine plan "Calls made" 285 (Task 22a: two exports of one account agree over the days both cover).
- **STMT-06.3** (data) A completed Revolut CSV line's key is its account, Product, Started moment, Completed moment, Amount and Currency, plus its occurrence among equal keys; Type and Description are not in it, because the English variants of an export word the same line differently ("Topup" and "Deposit"); the two moments are UTC instants worked out from the file's zone, and amounts are compared by value whatever number of decimals the file wrote.
  Example: a line `Topup`, Current, started 2026-11-03 08:15:10 Berlin time (07:15:10Z), completed 2026-11-04 09:00:00 Berlin time, Amount 200.00, EUR in an export, and the same line worded `Deposit` and written `200` in the other export, are one key; importing the second after the first adds nothing.
  Source: design §7.1 "Key of a completed line"; engine plan "Calls made" 88.
- **STMT-06.4** (data) Twins of one key are numbered by their running balance as numbers (9.50 sorts before 10.25, not by text), then by file and position; lines with no balance are numbered by file and position alone; the number goes into the line's stored identity for good.
  Example: two 3.80 € lines in one second with balances 9.50 and 10.25 are occurrence 1 and 2 in the order of those numbers; swapping the lines' order in a second export does not swap their identities, because the balances decide.
  Source: design §7.1 (the running balance separates every twin of a completed line); engine plan "Calls made" 90.
- **STMT-06.5** (data) A pending line has its own key (account, Product, Started moment, Amount, Currency and the marker pending, plus occurrence); a completed line therefore never shares a key with its pending line and is recorded as a row of its own.
  Example: a payment of 12.40 € pending in the 3 Nov export and completed in the 6 Nov export has two keys, so the later export records a new line and does not read the first line as seen again.
  Source: design §7.1 "Key of a pending line", §9.4.
- **STMT-06.6** (data) A reverted line has a key of its own, marked reverted, so it is never read as its pending line; once recorded as ignored, a later export sees it.
  Example: a 12.40 € hold reverted after 20 seconds appears in two exports: the second finds it recorded and offers nothing.
  Source: design §7.1 "Reverted lines" (2026-11-29); engine plan "Calls made" 86.
- **STMT-06.7** (data) A PDF line's key is its account, section, date, amount and balance, plus occurrence; a pending PDF line's is its account, start date, amount and title, plus occurrence; a savings line's is the pocket's account, date, amount and balance, plus occurrence. A completed PDF or savings line without a balance gets an empty balance part instead of failing.
  Example: two PDF lines dated 5 Nov in the Current section, both 3.20 out, with balances 80.00 and 76.80, have two keys that differ by balance.
  Source: design §7.2 "Its own key", §7.3 "Key"; engine plan "Calls made" 113.
- **STMT-06.8** (screen) When two overlapping files of one account are in one review, the shared line is shown once and imported once; the second file's copy is merged into it. The occurrence of a line that appears n times is taken from the first file, by its id, that holds it n times.
  Example: `jan.csv` (1–31 Jan) and `jan-feb.csv` (15 Jan–15 Feb) in one review: the lines of 15–31 Jan appear once, not twice.
  Source: decisions R1.18 (Pavel: "Yeah, the two overlapping exports are there to double-check data or to augment it, not to be added twice."); engine plan "Calls made" 91.
- **STMT-06.9** (screen) A line seen in a file with the same key as a recorded line but a different fee (a state or fee that is not in the key) is "changed", not seen: it waits for the user, who can record the bank's new version or keep the old one (what the update does to the transaction is MATCH's).
  Example: a line recorded with Fee 0.15 comes back in a later export with Fee 0.20: it waits as a changed line, with an update and a keep choice.
  Source: engine plan "Calls made" 213; decisions R1.22 (Pavel: "fees should be recorded and updated, yeah"), R2.17 (Pavel changed the proposal: a fee in an amount he already adjusted still goes into a fee part of its own, and an amount that differs by more than the fee explains is highlighted and waits for him); design §9.2.
- **STMT-06.10** (data) A line counts as seen only when a live recorded row of the same account, source, key and occurrence exists, so a line whose earlier import was undone is offered as new again.
  Example: the user imports `march.csv`, then undoes that import: dropping `march.csv` again offers all its lines as new.
  Source: engine plan "Calls made" 89 (may be controversial; the review kept it); design §9.6 (Undo forgets the import's lines).
- **STMT-06.11** (screen) A line the user ignored is remembered and not offered again as new: it shows under "Seen before" as ignored earlier in a later overlapping statement, and can still be ticked and imported from there (STAGE owns what ticking it then does). A line recorded as imported whose transaction the user later deleted is not offered again either: it shows under "Seen before" with the note that its transaction was deleted, and can be imported again by hand.
  Example: the user ignores a 0.50 € test line on 5 Nov; the next export, overlapping, shows that line under "Seen before" as ignored earlier; a Rewe line imported on 6 Nov and deleted on 7 Nov shows there as deleted.
  Source: decisions 6.1 (Pavel: "But maybe let's remember it as skipped, yeah."); design §9.1, §9.5; page plan "Calls made" 106.
- **STMT-06.12** (sync) Two devices importing the same file before they sync make one transaction, not two, when they read the file in the same zone (TZ-15.4; the home zone, TZ-11.1): a transaction an import creates takes an id computed from its line, the same on every device, and the sync merge joins the two copies into one row; the id is time-ordered by the line's moment. A transfer made of two lines takes its id from the line with the smaller id.
  Example: the phone and the PC each import the same 5-line CSV offline, then sync: the account holds 5 transactions, not 10. Two devices whose last sync ran on an app without the home-zone seed, and so hold no home zone, each read the CSV in their own zone and make two transactions per line, until a home zone exists.
  Source: design §6.5 (Pavel: "Will almost never happen, by the way. But it's better to have failsafes."), §6.1. See also SYNC-05 and TZ-15.4 for the sync side. Stories-build part 2, Z1 (2026-12-11): the file's zone is the home zone, with none the device's own (stories-build-design §8.1).
- **STMT-06.13** (data) [gap] The zone a file is read in is chosen by the lines already recorded for the account (3 or more completed lines, or 1 while none is recorded under the home zone, as after a home-zone change: TZ-16.3); with none, the home zone (TZ-11.1; a device with none set uses its own zone); a zone the user types keys the lines again. A second import of the same file whose zone comes out differently, with no earlier lines to go by, is not tried again under the first zone; nor is one whose zone the user typed, or one of the cases of TZ-16.6.
  Example: the same export is imported once under Europe/Berlin, then again after the user changed the file's zone: the keys of its lines differ by hours, and the second import does not look for them under the first zone.
  Source: design §7.1 "The file's zone", "Key of a completed line" ("the key does not depend on the zone the file was written in"); decisions R1.26, R1.27. App today (2026-12-10): the zone is chosen by the lines already recorded (3 or more completed), the home zone otherwise (since stories-build part 2, Z1; Berlin before); a typed zone keys the lines again; a second import with a differing zone and no earlier lines is not tried, `chooseZone` in `src/import/keys.ts`; `zoneOf` in `src/stores/importReview.ts`. App (2026-12-12): one recorded completed line is enough while none is recorded under the home zone (stories-build part 2, final review I1, the manager's ruling), `src/import/keys.ts:1132`. Open: a second import under a different zone with no earlier lines recorded is not retried, so its lines may arrive as duplicates (call candidate, 2026-12-10).

## STMT-07 One payment in the CSV and in the PDF is one line
The user attaches both exports of one account; the PDF adds what the CSV lacks and the CSV adds the times.
Where: the Import page (the review), a CSV and its PDF in one review or in two imports

- **STMT-07.1** (data) The CSV and the PDF of one account recognise each other whichever came first, through a bridge: the Product (from the PDF's section), the completion date, the debited amount (Amount minus Fee in CSV terms) and the Balance; pending lines (no balance) bridge by start date, amount and title.
  Example: a CSV line with Amount −14.78, Fee 0.15, Balance 85.07, completed 4 Nov, and a PDF line completed 4 Nov with 14.93 in Money out and Balance 85.07 are one payment: −14.78 − 0.15 = −14.93.
  Source: design §7.2 "CSV and PDF of one account recognise each other"; engine plan "Calls made" 95.
- **STMT-07.2** (screen) When both files are in one review, a bridged pair is one review line: the CSV's key and time, with the PDF's purchase side and details; the PDF line is not a line of its own.
  Example: a CSV of 40 lines and its PDF of 38 lines (the PDF omits the CSV's 0.00 lines) are one review of 40 lines, not 78.
  Source: design §7.2; decisions Round 9 samples ("A CSV line and its PDF line link by product, completion date, the debited amount and the balance").
- **STMT-07.3** (data) When one source was imported earlier, the later one adds nothing new: its line is recorded as a row of its own pointing to the same transaction, and brings what the earlier source lacked; a CSV after its PDF brings the times, a PDF after its CSV brings the purchase amounts, the acceptor and the IBANs.
  Example: the PDF is imported first, 38 transactions with dates only; the CSV of the same month later adds no transaction and gives them their times; the first transaction stays at 38.
  Source: design §7.2; decisions Round 10 (Pavel: "For Revolut, it'll be pdf and csv").
- **STMT-07.4** (data) A savings statement's lines bridge to the Deposit lines of the CSV and the account PDF by date and credited amount only (Amount minus Fee), with no balance, since those two files hold only the pockets' combined balance; lines naming their pocket pair before lines naming none, and a line pairs only under the pocket account it is keyed under.
  Example: a CSV Deposit interest line Amount 0.14, Fee 0.04 credits 0.10; the pocket's savings statement line of the same day credits 0.10: they bridge by the date and 0.10.
  Source: design §7.3 "Key"; engine plan "Calls made" 96, 97, 102.

## STMT-08 Payments still pending, and holds that are reversed
Banks list authorisations first; they are completed later or reverted. The user should end with one transaction per payment.
Where: the Import page, review and import (what each pending line becomes is MATCH's)

- **STMT-08.4** (data) A pending row is retired only when its own hold ends: the hold is the account, the start (the Started second, or the start day) and the net amount; it ends when a recorded completed line with a Started time, a replaced record, or a reverted line with a Started time on any transaction covers it; a completed line known only by its booking day does not end a hold by itself.
  Example: a 3.20 € hold started at 12:00:05 is ended by a completed line started at 12:00:05; a PDF-only completed line dated by its booking day pairs with it by the day rules, and only when the texts agree and no other line wants that row.
  Source: design §7.1 "Pending lines"; engine plan "Calls made" 99, 104, 105. See also MATCH-12.2 and MATCH-12.3 for how a completed line completes a pending row.

## STMT-09 Keep my statement files and the record of what was imported
The user may not have another copy of a file, and wants to see where the next export should start.
Where: the Import page ("Files on this device", "Imported so far"), phone and PC

- **STMT-09.1** (data) Every statement file the app has staged (a CSV, a PDF and a file that is not recognised) keeps its bytes on the device after Import, until the user removes it; Import clears staged lines and marks the file imported, and never deletes the file. The files are never synced, uploaded or hashed.
  Example: `march.csv` is imported; the next day it is still listed under "Files on this device" marked imported, and a sync does not upload it.
  Source: design §12.1 (Pavel: "Good too."), §6.3; engine-constraints.md.
- **STMT-09.2** (screen) Each kept file can be downloaded again from the Import page, byte for byte and under its original name, also after its Import and also for a file that arrived through "Send to".
  Example: after importing `march.pdf` the user presses Download on it and gets a file named `march.pdf` whose bytes equal the original's.
  Source: design §12.1 (Pavel: "please make it sure to allow downloading reports that are kept on the device. In case the user accidentally deleted their copy, or it was delivered via 'Send to ...' option in Android."); page plan P2.
- **STMT-09.3** (screen) "Files on this device" lists every kept file, newest first, with its name, format, period (none for a file with no line), size and state: imported with its day, still in review, or imported with some lines still in review. It sits at the foot of the Import page in every phase, folded with its count, and open on the start screen.
  Example: `march.csv`, imported on 28 Nov 2026 with 3 lines still waiting, reads "Imported 28 Nov 2026 · 3 lines still in review"; `april.csv`, not imported, reads "In review".
  Source: page plan P1, P2; design §12.1; page plan "Calls made" 14.
- **STMT-09.4** (screen) Remove takes a file off the device and any of its lines still in review, never the lines already recorded or the transactions it imported; it always asks first, in both file lists, and says the transactions it imported stay and that the user may want to download the file first. A file in the review's own list also offers Download.
  Example: the user presses Remove on `march.csv` and, after confirming, the file is gone and its 3 waiting lines with it; the 140 transactions it imported are still in Transactions.
  Source: design §12.1; page plan P2, "Calls made" 13, 31.
- **STMT-09.5** (screen) The list says the files stay on this device only and are never synced or uploaded; with no file it says there are none yet.
  Example: with no kept file, the list says there are no files on this device yet.
  Source: page plan P2.
- **STMT-09.6** (screen) "Imported so far" lists every live account that is not archived and not cash with "up to <day, time>" of its newest recorded statement line (the time only for a source that has times, so a CSV makes it show a time) and its sources ("Revolut CSV + PDF"), else "never imported"; the newest line counts ignored lines too.
  Example: "Revolut EUR", whose newest statement line is the 28 Nov 14:02 CSV line, reads "up to 28 Nov, 14:02" and "Revolut CSV + PDF"; a new "Wallet EUR" (cash) is not listed; "Joint EUR" with no recorded line reads "never imported".
  Source: page plan P2 (board 1), "Calls made" 26, 29, 107 (may be controversial).

## STMT-10 Keep the bank's line as it came
The user keeps their repository private, and wants every line's raw text kept so nothing the bank said is lost.
Where: what is stored (no page)

- **STMT-10.1** (data) Every statement line the app has decided on keeps the line as the file gave it, every field, unmasked, with the line's key, the bank's text, its moment, its account, the source format, and what became of it (imported, added to a transaction, ignored, pending or replaced); this is stored and synced with the other data.
  Example: a recorded Revolut line keeps its Type, Product, Started and Completed dates, Description, Amount, Fee, Currency, State and Balance as the file gave them, including a counterparty's name or IBAN in the text.
  Source: decisions Round 7 (Pavel: "do not mask data – I'll keep my repo private."); design §6.1.
- **STMT-10.2** (data) A line is recorded as a row of the table of lines only when it was decided on (imported, added, ignored, or replaced), never while it only waits in the review; the row for a line that went into an own transfer is keyed by the line, and several lines may point to one transaction.
  Example: a month's file of 100 lines with 90 imported and 10 still waiting records 90 rows; the 10 waiting lines are staged only.
  Source: design §6.1 ("One row per statement line ever seen and decided on"), §5 step 8.

## Decided, not built yet

- The other banks' PDFs, idbank (Armenia, AMD; garbled cp1251 text to repair; the operation amount used for matching) and bcc.kz (Kazakhstan, KZT; cells wrapping in numbers; no running balance): shown as "Not recognised" today (STMT-02.2); they use the shared date and number module (STMT-05.3) and the shared ranking (STMT-03.3). Source: design §7.5, §15; decisions Round 1 (Pavel's three modes).
- Pasted screenshots of a bank app's transaction list, "accept screenshots in a simple copy-paste" later (the apps show times the PDFs leave out). Source: decisions Round 7 (Pavel: "Let's have 'accept screenshots in a simple copy-paste' way too, later down the line."); TASKS "Import"; design §15.
- Receipt photos (several photos of one receipt, several receipts at once, read by a vision model with the user's own key) and the other app's history (CSVs or JSON, with the user mapping accounts and categories). Source: decisions Round 1, Round 2.3, "Not multimodal-AI-imported, not yet."; design §15.
- Revolut's open banking API as a source, with the bank's own transaction ids as line keys; what the API allows from a static PWA is not researched. Source: decisions Q5, "Pavel's chat message, 2026-11-29"; design §15; TASKS "Import".
- Push notification import. Source: REQUIREMENTS "Import"; TASKS "Import".
- A checkbox that aggregates similar transactions, such as Revolut's daily interest, weekly or monthly for display and reports; the import keeps one transaction per line. Source: decisions 4.3 (Pavel: "One entry in a report must match to one transaction exactly. Still, later, it would make sense to add a checkbox"); TASKS "Aggregation & reporting".
- Reading Revolut's currency-exchange lines: no sample exists, the shape is unknown. Source: design §16.

## Declined or undecided

- Summing a day's interest lines into one per month or one per day, as Revolut lists them: declined; every statement line is one transaction. Source: decisions 4.3.
- Masking IDs and IBANs in the raw lines: declined by Pavel. Source: decisions Round 7 (Pavel: "do not mask data").
- Reading files by an AI model in this first version: declined for now. Source: decisions Round 8 (Pavel: "Not multimodal-AI-imported, not yet.").
- Whether a Revolut line keeps its Started Date, Amount and Description from pending to completed: untested, no sample had a line in both states; the completion rules work either way. Source: design §7.1, §16.
- Which zone Revolut's CSV actually writes (the account's, or the phone's at export): open; the zone is chosen by the rule in design §7.1 (TZ's). Source: design §16.
- Whether the savings statement's file-name number identifies the pocket: unknown. Source: design §16.
- Two equal holds known only from the PDF, one reverted, can still leave a duplicate: accepted by Pavel, not fixed (MATCH-12.13). Source: decisions "2026-12-09: answers on the build's calls".

## Gaps and conflicts

- STMT-06.13 [gap] A second import under a different zone with no earlier lines recorded is not retried, so its lines may arrive as duplicates.

## Boundary notes

- The real Android phone behaviour of "Send to" has not been run (TASKS "Import"); STMT-01.8 to STMT-01.10 hold what the records decided, not what was seen on a phone.
- Whether the import was merged into `main` is not stated in the records read: the handover-3 asks Pavel for that decision, while the docs commits on main describe it as built; the rules here follow TASKS "Import" and the engine and page plans' "built" statements.
- The README's levels do not name "the app stores nothing yet" cases such as the review kept on the device and not synced (STAGE-11.1); they were tagged `data`.
