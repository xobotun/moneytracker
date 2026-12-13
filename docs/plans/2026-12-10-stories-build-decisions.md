# Money Tracker: the stories build — Q&A record

**Status:** Pavel's answers of 2026-12-10, morning, to the calls raised by the user-story catalogue (phase 1) and its comparison with the app (phase 2) of [2026-12-09-testing-design.md](2026-12-09-testing-design.md). The design built from them is [2026-12-10-stories-build-design.md](2026-12-10-stories-build-design.md).
**Where the answers come from:** two call pages with an answer box per card, read back from their databases (collection `answers`) into `.superpowers/sdd/2026-12-10-stories-build/answers.md` in the main checkout:
- page 1, "Catalogue calls, 9 Dec": [../artifacts/2026-12-09-catalogue-calls/index.html](../artifacts/2026-12-09-catalogue-calls/index.html) (published copy: https://claude.ai/artifact/J4odXa3eVMxmFX4M63kE1U; 8 cards);
- page 2, "Testing night report": [../artifacts/2026-12-09-testing-night-report/index.html](../artifacts/2026-12-09-testing-night-report/index.html) (published copy: https://claude.ai/artifact/JvWu6Bch1ue6seTWcAAMyh; 6 cards and 2 go/no-go questions).

This is a record of the questions and the answers. Pavel's notes are quoted exactly as he wrote them, typos included. Each card is given by its title, what the app did then (the card's "now"), its options and the one Claude recommended. A card's rule IDs are those of `docs/stories/`.

---

## Page 1: catalogue calls (9 Dec)

### TZ-12.2 Imported trip purchases with no journey land in Berlin time

*Asked:* an imported line takes its zone from a journey covering that day; otherwise from a row Pavel typed within 36 hours; otherwise from the statement itself, which for Revolut is Berlin. The moment is always right; the wall clock and the day follow that zone. Example: the Tbilisi sandwich is 22:00 on 14 Jan in a Berlin-time statement; with no journey and nothing typed within 36 hours it is listed and counted on the 14th; with a journey "Tbilisi, 10–15 Jan" it lands at 01:00 on the 15th.
- A. Keep it: a journey is how you tell the app where you were (recommended).
- B. Ask on the review once: "Where were you between these days?"
- C. Something else.

**Pick:** A. **Pavel:** "Situations like this can/will be corrected by the user themselves."

### TZ-01.5 A purchase typed later, back home, is saved in the home zone

*Asked:* the transaction dialog saves the typed day and time in the device's zone; there is no zone field (Pavel declined a zone per place on 28 Oct). The row shows what he typed, but its moment is off by the zone difference: it sorts wrongly among that day's rows of the other zone, and the import does not match it to its bank line by itself. A balance correction works the same way (TZ-10.1).
- A. When a journey covers the typed day, take its zone, shown faint as derived; otherwise the device's zone (recommended).
- B. Keep it: the device's zone.
- C. Add a zone picker to the dialog, defaulting to the device's zone.

**Pick:** C, not the recommended A. **Pavel:** "Yeah, we need a TZ picker. With a location (like Europe/Moscow), and with the most frequently used locations on top of the select. Or with a manual override like "UTC+3", with no location specified."

### TZ-04.6, TZ-04.7 "Today" is the device's date, so a row from a zone ahead looks like the future for a few hours

*Asked:* every "today" (the list's Future transactions block, "Up to today" balances, budgets' spent so far, the journey under way) is the device's calendar date. A row from a zone ahead of the device's is "later" until the device's midnight, then everything catches up.
- A. Keep it: it corrects itself within hours (recommended).
- B. Treat a row as past once its moment has passed, whatever the device's date.

**Pick:** A. **Pavel:** "The transfer from Tbilisi to Berlin doesn't happen momentarily, so by the time the device appears in Berlin, more than difference in TZ have passed.

...I don't travel on military supersonic jets normally."

### TZ-11.9 Which zones the import tries when the same CSV is dropped again

*Asked:* to recognise lines already imported, the import tries Berlin, the device's zone, and the zone of any account's rows in the file's period. The card Pavel agreed to in R1.26 said "the account's rows", but the account is not known yet when the file is dropped.
- A. Keep it: any account's rows (recommended).
- B. Only the account's rows, as the card said.

**Pick:** A. **Pavel:** "Btw, add a new selector in the settings page like "home timezone", do not hardcode Berlin."

### BUDGET-05.9 Moving a budget's start can change another budget's closed period without asking

*Asked:* when a budget in a group gets an earlier start inside its own current period, or is created, nothing is asked. If its group keeps money out of a group below, a closed period of a shorter budget below can change, although Pavel asked for "rewrite history" before any change to the past. Example: Groceries (monthly, top group) moved from 10 Nov to 1 Nov silently drops Food's closed week 2–8 Nov from 10.00 € to 0.00 €.
- A. Ask "rewrite history" whenever the change would alter a closed period of any budget (recommended).
- B. Never reach back further than the latest start among the budgets the group keeps money out of; no question.
- C. Keep it as built.

**Pick:** A. **Pavel:** "Better to notify the user – but sometimes it is unavoidable."

### MATCH-15.2 A refund tied to a payment by its PDF reference has no amount or day limit

*Asked:* a PDF refund with the same reference as an earlier payment takes that payment's category whatever the amounts and however far apart (in practice within the review's 90-day look-back). Pavel had OK'd "the exact amount within 90 days" for tying a refund to its payment.
- A. Keep the reference tie for partial refunds, but only within 90 days before the refund (recommended).
- B. Exact amount and 90 days even with a reference.
- C. Keep it as built.

**Pick:** C, not the recommended A. **Pavel:** "Refunds are rare, and the user normally knows what they were for."

### TAGS-11.9 Typing a merchant's name in the Places filter does not find its stores

*Asked:* the Places filter on the Tags page matches only a place's own names; a separate Merchant dropdown lists a merchant's stores, built "instead of matching a merchant's names as text", although Pavel had said "a merchant's name finds its stores".
- A. Make typing find them too, and keep the dropdown (recommended).
- B. Keep the dropdown only.

**Pick:** none. **Pavel:** "Hmm. But if there's a place named "Rewe online", it should be ranked higher than those that have "Rewe" in the linked merchant."

Claude's reading: A, with a ranking. A place whose own name matches comes before one found through its linked merchant.

### MATCH-10.8 A transfer pair with evidence waits instead of adding to the transfer he typed

*Asked:* when two statement lines pair as his own transfer because a rule names the card, and he typed that transfer a few hours away, the import proposes his row and waits for a tick; a single line with the same evidence is added to his row without asking. He had said typed transfers wait "unless there is direct evidence in the export … that the transfer was made to that specific card" (R1.23).
- A. Follow R1.23: add to his row without waiting (recommended).
- B. Keep waiting for a tick.

**Pick:** A. No note.

---

## Page 2: the night report (10 Dec)

### SYNC-03.7 The first sync of a device that already holds its own data

*Asked:* the device merges with the remote: rows of both sides are kept, and rows with the same id but different content are reported as conflicts. Nothing asks first. Example: a laptop with 300 transactions of its own, pointed at the phone's repository with 500, ends with 800.
- A. Keep merging, but ask once before the first merge when both sides hold data (recommended).
- B. Keep it as is: merge without asking.
- C. The remote replaces the device's data.

**Pick:** B, not the recommended A. **Pavel:** "That's impossible on two reasons:
- independently created entries are highly unlikely to have uuids collided.
- normal operation of the app is that all devices start empty – or with a couple of transaction – and connect to the existing repo. If it is a new repo, there's just one device that is initializing it."

### ACCT-11.6, TAGS-07.7 Something deleted on one device but used offline on another

*Asked:* if one device deletes an account, merchant, place or journey while another, offline, records transactions with it, after the sync the transactions point at something deleted: an account's money is in no total, and a merchant or place silently disappears from the rows. Only categories are brought back today. On 28 Oct Pavel answered "no" to a repair for accounts, about its cost.
- A. Bring back anything deleted that a live transaction still uses, as categories are today (recommended).
- B. Keep it as is (his earlier "no").
- C. Leave them deleted, but show such rows under a "deleted account" group.

**Pick:** A. **Pavel:** "Hmm. If that will be easy to recover, then maybe yes.

Do we have a way to notify user about syncs? I'd say we need to create a sync history page that will have local conflicts (or lack of them) listed. Such scenarios as "something was deleted and then recovered" will go on this page – and we'll add a small red dot as in "you've got unread messages""

### MATCH-12.14 A pending payment whose start time changes before it completes

*Asked:* a completed bank line finds its earlier pending line only when the start time matches to the second. If the bank changes the start time, the import makes a second transaction beside the pending one. No statement so far has shown this. Example: pending −38.00 € started at 07:55:12; the completed line says 07:55:40.
- A. Also propose the pending line when account and amount match within about two minutes, as a proposal he ticks (recommended).
- B. Keep exact-second matching only.

**Pick:** A. **Pavel:** "Haven't thought about that. Let's look in ±60s for now, yeah."

### MATCH-07.9 Currency exchanges within Revolut

*Asked:* an exchange is imported as an ordinary expense on the EUR side and an ordinary income on the other currency's side, each waiting for a category. No statement so far had one.
- A. Treat the two sides as a transfer between his EUR and AMD accounts (recommended).
- B. Keep expense plus income.
- C. Decide when the first real exchange line shows up.

**Pick:** C, not the recommended A. **Pavel:** "I don't have AMD accounts in Revolut. We'll decide it later, once it appears – if it ever appears.
Still, don't go overly heuristic in determining exchanges. Sometimes it's better for the user to figure out what has happened with their money."

### PILE-08.9 A spread purchase that is later edited or deleted

*Asked:* when he spreads a purchase over later periods, its moves are written once; editing or deleting the purchase afterwards leaves the moves as they were. Example: a 500.00 € IKEA purchase spread as two 150.00 € moves, then returned and deleted: the two moves keep shifting 300.00 € between months.
- A. Deleting the purchase deletes its spread moves; changing its amount warns that the spread no longer fits and offers to redo it (recommended).
- B. Keep it as is.
- C. The moves always follow the purchase, rescaled without asking.

**Pick:** A. **Pavel:** "Hmm, that's unlikely to happen. But if it does, it'd be good to revert the budgets to the previous rules.

Still, a rare case. Worth a warning on the user side. But before doing it, tell me what's the database implementation will look like. Maybe it isn't worth the hassle, and we can just keep the budgets in a slightly damaged state."

**Claude, in chat, 2026-12-10:** the database side. Deleting the purchase soft-deletes the moves whose `spread_of` is that purchase, in the same database transaction; Undo of the delete restores them; changing the purchase's amount shows a warning with "Redo the spread"; no migration. **Waiting for his yes or no.**

### PERIOD-13.5 A restart soon after an early salary moves what was saved for the payday

*Asked:* when the salary comes early, the new month starts on the salary's day. If he then restarts the whole period, a change saved for the payday (for example a new limit "from the next period") is applied from the restart instead, so days that already passed go back to the old value. Example: payday 25 Nov; the salary arrives on Fri 20 Nov, so the month starts on the 20th; a new limit "from the next period" was saved for 25 Nov; a whole-period restart on Thu 26 Nov puts 20 to 25 Nov back on the old limit.
- A. Keep what was saved for the payday on the payday, so no past day changes (recommended).
- B. Keep it as is.

**Pick:** "I need more context". **Pavel:** "I get the general idea – I need an example to be sure. Can be in chat, not in artifact.

But that is related to manual restarts only, right? I'd say that new limits must apply on the 5-day period from 20th to 25th, and from 25th onwards too. That's going to be a weird 5-day period, but that's what user has selected."

**Claude, in chat, 2026-12-10:** the example. Payday 25 Nov; the salary comes on Fri 20 Nov; a 400 € limit is saved "from the next period" for 25 Nov; a whole-period restart on Thu 26 Nov moves that change to the 26th, so 20–25 Nov revert to the old limit. His note matches option A: what already applied stays applied, the 400 € from the salary's day on. **Building A unless he objects.**

### Start on the fixes found tonight?

*Asked:* the fixes found by phase 2 are recorded in TASKS.md "Testing"; each would be built test first (a test naming the rule fails, then the fix makes it pass); the import ones would wait until the import session is idle.
- A. Yes, all of them, in parallel worktrees, merged through the gate (recommended).
- B. Only the data and numbers ones first.
- C. Not yet.

**Pick:** A. No note.

### How tests get written from now on

*Asked:* tests do not name the rules they check. Proposal: tests name their rule ("ACCT-04.2 refuses a currency change while corrections exist"); a script lists untested rules; new journey tests drive a page over a real database; a gate step asks for a Behaviour-change line in the merge commit when a named test's expectation changes; a few real-browser runs at phone and PC width with screenshots; the suite pinned to Berlin plus a run under other zones.
- A. Go as proposed, starting with accounts and time zones (recommended).
- B. Go, but only rule names in tests and the list of untested rules first.
- C. Discuss it first.

**Pick:** A. **Pavel:** "No idea, I just needs tests there. :D

Go as you see fit."

---

## 2026-12-10: the scope of the build

Note added 2026-12-10. **Pavel:** "As for the new stuff: you are right, let's put it on hold for now. Let's do the test framework and other things – and then add new features and improvements. Save them in a file somewhere for now?"

So this build covers the test structure and the fixes. The home time zone, the zone picker, the sync history page and the improvements his answers asked for (BUDGET-05.9, TAGS-11.9, MATCH-10.8, MATCH-12.14, the restores of ACCT-11.6 and TAGS-07.7, PERIOD-13.5 option A, PILE-08.9) are designed and parked in the design's last section, to be built afterwards.

## 2026-12-10, afternoon: part 2 of the build

Note added 2026-12-10. Pavel's words in chat, quoted as he wrote them. The first is also in `answers.md` ("Chat, 2026-12-10 afternoon"); the second and third were relayed by the manager session the same afternoon:

- On PILE-08.9, after Claude's database sketch (above), and on what comes next, in one message: **Pavel:** "Ah, yes. All other improvements and fixes – and the spread problem – after the merge to main is done, please start a new wave to implement them." His "Ah, yes." is his yes to the sketch: PILE-08.9 is built as sketched.
- On the parked features: **Pavel:** ""the home time zone setting" and "the zone picker in the dialog" can be done in this wave, and everything else can be left parked, yeah."
- On where the home time zone is kept, after Claude proposed keeping it device-local like the base currency: **Pavel:** "Hmm. Let's make this setting synced, then."

What this means for the build. Claude's reading, planned in [2026-12-10-stories-build-part2-plan.md](2026-12-10-stories-build-part2-plan.md):
- **In:**
  - the improvements BUDGET-05.9, TAGS-11.9, MATCH-10.8, MATCH-12.14, the restores of ACCT-11.6 and TAGS-07.7 (without the sync history page), PERIOD-13.5 option A and PILE-08.9;
  - the home time zone and the zone picker (design §8.1, §8.2);
  - the first part's deferred minors and small open tasks in TASKS.md;
  - the phone nitpick on the Playwright baselines.
- **Still parked:** the sync history page with its unread dot, and SYNC-10.3, SYNC-10.4 and SYNC-06.8 with it. SYNC-12.6 stays postponed.
- **The home time zone is synced:** one setting for all devices, in a new synced table, and the later change wins. Claude's earlier call, device-local like the base currency, is superseded by his line above. This also answers the first open question of design §8.5.

Note added 2026-12-10, at the pre-flight of part 2. Two more lines of Pavel's on the home time zone, in chat, quoted as he wrote them and relayed by the brainstormer session:

- On clearing the home zone, after Claude proposed that a cleared setting be a live row with no value: **Pavel:** "Make it unclearable?"
- On what the home zone is before anyone sets it: **Pavel:** "Fall back to UTC+0 by default, I think. Or to the timezone of the first device that initialized the github repo, actually."

What this means for the build. Claude's reading, planned in [2026-12-10-stories-build-part2-plan.md](2026-12-10-stories-build-part2-plan.md), Task S1, with its wiring in Task Z1:
- **The home zone cannot be cleared.** Once set, it can only be changed to another zone. Settings offers no empty choice, and the app never writes a delete for it.
- **Before anyone sets it,** each device uses its own zone: a device that never syncs is, in effect, the first device, and UTC would read a standalone user's Berlin statements an hour off.
- **The first device to upload writes it:** when a device's sync uploads to a remote that holds no home zone yet (a new repository, or one from before this setting, like Pavel's), it writes its own zone as the home zone in that same sync, and every device takes it from there.
- **Two devices racing to be first** write the same row and converge on one zone. The relayed reading said the later one wins. The plan edit departs from that (its call, Ruling "B1 seed" in the part 2 ledger): the seed is stamped at the epoch, so any zone a user picks wins over it, even one picked offline before that device's first sync, and two racing seeds settle on one of the two by the merge's tie rule.
- **UTC+0 (`Etc/UTC`)** is used only by a device that cannot tell its own zone, and such a device seeds nothing.
