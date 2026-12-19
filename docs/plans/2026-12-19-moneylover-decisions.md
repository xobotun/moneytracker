# Money Tracker: MoneyLover import — Q&A record

> **Synthetic data.** Every amount, name, note, category, account name and other value in this file is synthetic (invented or generalised), never copied from a real export. Use only synthetic data in this file (MTKR-281).

**Status:** Q&A with Pavel Maminov, 2026-12-19. The design built from it is [2026-12-19-moneylover-import-design.md](2026-12-19-moneylover-import-design.md); the rules are in [docs/stories/import-moneylover.md](../stories/import-moneylover.md).
**Scope:** importing MoneyLover's CSV export into the app's rows (MTKR-366): augment, add or ignore per MoneyLover account, splits, re-imports.
**Users:** Pavel and his wife, who keep using MoneyLover beside the app for a while; the household's devices share the data through sync.

This is a record of the questions and the answers, in the order they came. Pavel's words are quoted as he wrote them. Each call was asked on a calls page with OK, Change and Need more context, and a note. The page is archived in [docs/artifacts/2026-12-19-moneylover-calls](../artifacts/2026-12-19-moneylover-calls/index.html) (claude.ai: https://claude.ai/artifact/Ba3ajAUnB8E6dW9MtKZ1rP); its saved answers are in that folder's `db/answers.json`. The calls the design made without asking are in the design's §14.

---

## Where we started

MTKR-366 holds Pavel's request as the import-fixer session wrote it down on 2026-12-19:
- He and his wife keep using MoneyLover next to this app for a while, so imports will be frequent full exports that also carry other transactions.
- Per MoneyLover account, three outcomes: augment existing rows with data (mostly the description, maybe the category); add rows as they are (to copy the cash history); ignore for now (accounts not yet in the app).
- Re-imports must not create duplicates and must not overwrite descriptions he typed; a conflict goes to him to decide.
- One bank charge that MoneyLover holds as several rows by category must become one app row with category parts. **Pavel:** "doing splits manually is one of the reasons why we started to create this new app."

On the non-Revolut card account, relayed by import-fixer-1 in its review of the design (the account's name left out there): **Pavel:** "I don't want to add <that card> yet". The design pre-picks Ignore for it (design §3.1).

---

## The calls page, 2026-12-19

The page's opening, as asked: "You and your wife keep using MoneyLover beside this app for a while, so you will import its full CSV export again and again. For each MoneyLover account you pick one of three things: fill in the rows the app already has from bank statements (augment), add the rows as they are (a cash history), or ignore the account for now. Splits (several MoneyLover rows for one bank charge) become one app row with category parts." A call left unanswered stood as recommended; Pavel answered all five between 11:35 and 11:39 UTC.

### Finding your row for a MoneyLover row

#### `ml-date-window-proposal`: A MoneyLover row a few days away from its bank row

*Asked:* "This goes beyond one of your earlier answers, which is why it is asked. For bank statements with dates only you said: "use the exact date, please. If there's no candidate, only then expand to ±1 day."" What the app does: "A MoneyLover row is typed by hand, so its date is sometimes a few days off the bank's. When a MoneyLover row finds no bank row with the same amount on its own day or the day next to it, the app looks 2 or 3 days further. If it finds exactly one row with the same amount there, it proposes it, and the row waits for your confirmation; it never goes in by itself." The alternative: "Stop at ±1 day, as for bank lines. Such rows then get nothing proposed and wait for you to pick a row by hand. On an account you add as it is, they still wait, unticked, so nothing is added twice either way." In both cases: "a MoneyLover row with such a row nearby is never added ticked." Example: "you typed a 25.00 dinner in MoneyLover on Friday, and the bank booked it on Monday; the app proposes Monday's 25.00 row. Example that doesn't: a 25.00 row four days away, or two 25.00 rows within three days (then you pick)." Recommendation: "Propose them, waiting. Count: 19 rows of today's export are in this position: 17 would get a proposal, and 2 have several such rows to pick from." A wrong guess: "costs a few proposals you turn down (if it proposes), or about 17 rows to pick by hand at the first import, and later the same for every purchase typed a few days apart in the two apps (if it stops at ±1 day)."

**Pick:** OK. **Pavel:**

> Yes, the app should propose, but not autoconfirm.
>
> Stuff in MoneyLover is logged by hand, so there will eventually be an error, unlike in official Revolut statements.

*What the design does:* a single row of the same amount 2 or 3 days away is proposed and waits (M3a); nothing goes in by itself unless it is on the exact date (M1); on an account added as it is, a row with an exact candidate within 3 days is never added ticked (M16). Rules MLOVER-04.2, MLOVER-04.6. The design's departure from his ±1-day answer is recorded as confirmed (design §12).

#### `ml-one-row-several-charges`: One MoneyLover row for several bank charges

*Asked:* What the app does: "Sometimes one MoneyLover row stands for several bank charges, for example "Taxi to the airport" for 30.00 against two charges of 18.00 and 12.00. The app proposes such a group and you confirm it. Once confirmed, the app copies the note to each charge (and offers the category, as for any row)." The alternatives: "only the first charge gets the note and the others are just marked as covered; or such groups are never proposed and the row waits for you to pick one charge by hand." Recommendation: "Copy the note to each charge, so every row says what it was." A wrong guess: "costs the same note repeated on rows it didn't belong to (copy), rows left without a note (first only), or about 60 rows of today's export to handle by hand (never proposed)." Also: "Your rule for bank statements, "one entry must match one transaction exactly", stays as it is for statements; this is MoneyLover's own grouping, which is why each group waits for your confirmation."

**Pick:** OK. **Pavel:**

> Yeah, MoneyLover stuff is logged manually, so the user sometimes groups data together, and sometimes not. And sometimes spreads by categories.

*What the design does:* such a group is proposed and waits for confirmation (M10); once confirmed, the MoneyLover line is recorded once, covering the rows, and its note is written on each covered row with its own baseline (S7, design §3.3 option A). Rule MLOVER-05.4.

### What a matched row takes from MoneyLover

#### `ml-category-on-augment`: Categories on rows you already have

*Asked:* What the app does: "When a MoneyLover row fills in an existing row (not a split), the app keeps the row's category and shows MoneyLover's beside it as "Use MoneyLover's category", one click away; the row does not wait for an answer." The alternative: "Replace the row's category with MoneyLover's (through your category map) whenever they differ." Example: "The bank row is in Groceries and MoneyLover says Household for the same 12.40. With the recommendation it stays Groceries, with Household offered." Recommendation: "Keep yours and offer. The two apps' categories agree only about three times in four, so replacing would put about one matched row in four into the wrong category." A wrong guess: "costs fixing those rows by hand (if it replaces), or one click per row you would rather take from MoneyLover (if it offers)." Also: "Splits are not affected: a split you confirm always takes MoneyLover's categories as its parts."

**Pick:** OK. **Pavel:**

> Yup. And most of all, show the category name and the note from both apps, for the user to not make the decision blindly.

*What the design does:* the row keeps its category and MoneyLover's is offered, never written by default; the line does not wait (W5, R7). His addition became a rule of the review: wherever a MoneyLover line sits beside a row of the app (a 1-to-1 match, a covered row, a conflict, a proposal), both apps' category name and note are shown side by side, the app row's and MoneyLover's, also when they agree (design §6.1). Rules MLOVER-06.6, MLOVER-06.7.

#### `ml-your-note-vs-moneylover`: Your own note against MoneyLover's

*Asked:* What the app does: "If you type the same purchase in both apps, the two notes will often differ in wording. When a MoneyLover row matches a row whose note you typed in this app, the app would keep your note, tick the row, and show MoneyLover's note beside it as "Use MoneyLover's" or "Keep both"; the row does not wait." The alternative: "Such a row waits until you choose Keep mine, Use MoneyLover's or Keep both." Example: "You typed "Bread and milk" here and "Bakery" in MoneyLover for the same 3.80. With the recommendation the row keeps "Bread and milk", ticked, with "Bakery" one click away." Recommendation: "Keep yours ticked and offer MoneyLover's. Your note is never overwritten either way, and waiting would stop every import on such rows." A wrong guess: "costs a click per such row at every import (wait), or MoneyLover notes you wanted staying unused unless you look (offer)." Also: "The same applies when you edit a note here after MoneyLover gave it, and MoneyLover's note then changes too."

**Pick:** OK, with no note.

*What the design does:* his note stays, the line is ticked, and "Use MoneyLover's" and "Keep both" are offered; "Keep both" keeps his part, so no later update replaces it (W3, R3, design §3.5). Rule MLOVER-06.1.

#### `ml-events-to-journeys`: Trips (MoneyLover events) to journeys

*Asked:* What the app does: "A MoneyLover row can carry an event, a trip name. The app would ask once per event which journey it is (one you have, a new one, or none), remember the answer, and set that journey on matched and added rows that have no journey yet; a row with a journey keeps it." The alternative: "Events are ignored, and journeys stay only what you set in this app." Example: "Rows with the event "Lisbon trip" get your journey "Lisbon"." Recommendation: "Map them; the export holds only five events, so it is five answers, once." A wrong guess: "either puts rows into a trip they don't belong to, which changes what that trip's period counts in budgets, or leaves trip rows without their journey until you set it by hand."

**Pick:** Change. **Pavel:**

> Never used that feature in MoneyLover to its fullest, please ignore.

*What the design does:* events are ignored. There is no event question and no event rule, nothing writes a journey, and the import rules' tag fields stay as they are; a row's Event column is kept in its line's raw record only (design §3.4). Rule MLOVER-01.4.
