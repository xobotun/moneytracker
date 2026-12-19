# User stories

This is the catalogue of what the app does for its user, area by area. Each story is something the user sets out to do. Under it are the rules the app must keep for that story to come out right, each with a stable ID, a concrete example and the record it comes from.

The catalogue is the yardstick for two things:
- **Tests:** a test that checks a rule names its ID.
- **UX sweeps:** agents drive the app and compare what happens with the rules.

Why it exists and what comes next: [docs/plans/2026-12-09-testing-design.md](../plans/2026-12-09-testing-design.md).

**Keep it current.** A design that is approved, or a change that alters behaviour, adds or updates its stories here in the same commit (CLAUDE.md, Workflow). A test that checks a rule names its ID at the start of its title (`it('ACCT-04.2 refuses …')`; CLAUDE.md, Working rules), and `npm run stories:coverage` reports which rules no test names. A change to what a tagged test expects carries a `Behaviour-change:` line (the gate's `behaviour` step).

## Areas

One file per area. The table is the contract between the files: a story goes in the area where the user starts it, and it refers to another area's rules by ID instead of restating them.

| Prefix | File | Area | Holds | Not here |
|---|---|---|---|---|
| TXLIST | [transactions-list.md](transactions-list.md) | Transactions list | The Transactions page: rows, day headers and their totals, the running balance, filters and their URL, search, the "From the import of …" chip, balance corrections as rows of the list. | The dialog (TXN); which day a row falls on (TZ); Show by currency, which is on the Accounts page (ACCT). |
| TXN | [transaction-dialog.md](transaction-dialog.md) | Transaction dialog | Adding, editing and deleting a transaction: expense, income, transfer; category parts and splits; purchase currency, rate and bank charge; merchant, place, journey and #tag pickers and their offers; the time and zone fields as the user sees and edits them; derived values in the dialog; delete and Undo; the dialog's URL. | The Tags page (TAGS), the rates library (RATES), which zone and day a moment counts in (TZ). |
| ACCT | [accounts.md](accounts.md) | Accounts and balance corrections | The Accounts page: list, groups, order, archive, cash, the balance shown, Show by currency, Recalculate. Balance corrections: the form, the difference, how a correction sets the balance. | The Balances setting itself (CONF), turning an imported income into a correction (STAGE), which day a correction's moment falls on (TZ). |
| TAGS | [tags.md](tags.md) | Tags | The Tags page and the five kinds (categories, merchants, places, journeys, #tags): hierarchy, names and other names, merge, archive, icons and colours, the income flag, a place's radius, a merchant's online and auto-match flags, a journey's dates; the icon picker (also used by accounts and groups) and the current-journey bar. | Picking tags in the dialog (TXN), budgets' rules over tags (BUDGET), the zone a place gives a moment (TZ). |
| PERIOD | [budget-periods.md](budget-periods.md) | Periods | The named periods budgets are counted in: calendar months, payday months and their salary rule, journey periods, manual starts of a whole period or of one budget's period, stepping to the next or the previous period, editing periods. | Which day, and so which period, a transaction falls in (TZ); the budgets themselves (BUDGET). |
| BUDGET | [budgets.md](budgets.md) | Budgets | Making and editing budgets and groups: rules over tags and accounts, limits per period, groups with their priorities, switches and end, page order, the "from when" scope of an edit, versions and history, archiving and deleting, demo budgets; the editing on the Budgets and Budget pages. | Periods (PERIOD); what counts and the numbers shown (GAUGE); carry-over and moves (PILE). |
| GAUGE | [budget-gauges.md](budget-gauges.md) | Budget gauges: what counts and what is shown | Which transactions count in which budget (the counting policy, priorities between budgets, income and refunds, per-transaction overrides), the numbers and dials shown (spent, left, available), the calendar dials, a budget's list of counted rows, suggestions, what tag changes do to past counts, the budget settings in Settings (gauge looks, warning thresholds), the per-transaction record of where it counted (`budget_counts`). | Carry-over and moves (PILE); which day a transaction falls in (TZ). |
| PILE | [budget-piles.md](budget-piles.md) | Budget piles: carry-over and moves | Carry-over piles from one period to the next, moves of money between budgets, spreads, what happens at a period's end. | The numbers on the gauges (GAUGE). |
| STMT | [import-statements.md](import-statements.md) | Import: statements in | Getting a bank statement into the app (drop, pick, share target, several files at once), detecting the bank, the format and the account it belongs to, reading CSV and PDF, rows that cannot be read, holds, line keys, the same line arriving twice (in two files or two imports). | What each line becomes (MATCH); the review and after (STAGE); the time and zone a line gets (TZ); a whole database imported in Settings (CONF). |
| MATCH | [import-matching.md](import-matching.md) | Import: what each line becomes | Matching a statement's lines to existing transactions (with tolerances), transfers and pairs between accounts, a new transfer, pending lines and their completion, the guessed merchant and category, import rules learned from choices, online merchants. | Reading the file (STMT); the user's choices on the review (STAGE). |
| STAGE | [import-staging.md](import-staging.md) | Import: review, import, undo | The staged lines waiting on the Import page and what the user does with them: line states and choices, combine and split, kept edits, the unfinished-import banner, two tabs or app instances at once, the import itself, the result (balance checks, possible opening money turned into a correction), Undo of an import, the import's own settings. | What the engine proposes (MATCH). |
| MLOVER | [import-moneylover.md](import-moneylover.md) | Import: MoneyLover's export | Importing MoneyLover's CSV export again and again: each MoneyLover account's app account and mode (Augment, Add, Ignore), finding the app's row for each MoneyLover row, splits and a row covering several charges, what a MoneyLover row writes into a row and its conflicts with what the user typed, rows MoneyLover has and the app does not, bookkeeping rows, the category map, rows changed or gone in a later export, Undo of such an import. | Bank statements (STMT, MATCH); the review page, Import and Undo in general (STAGE); the zone and day a row with a date only gets (TZ). |
| SYNC | [sync.md](sync.md) | Sync | Setting up a provider (GitHub, Supabase, S3), the device name, when sync runs, what the user sees, conflicts and their outcome, two devices changing the same things, tag repairs, offline, errors. | Devices in different zones showing the same moments (TZ). |
| CONF | [settings.md](settings.md) | Settings | The Settings page apart from sync, currencies and the import's own settings: the Balances setting, the partly-known totals setting, developer tools and demo data, exporting or importing the whole database, other preferences. | Sync (SYNC), base currency and formats (RATES), the import's settings (STAGE), the budget settings (GAUGE). |
| RATES | [rates.md](rates.md) | Currencies, rates and money | The base currency, currency formats and how money is written (symbol, decimals, BTC units), where rates come from, which rate a given day uses, manual rates, converted amounts shown as approximate, totals by currency. | The dialog's rate fields (TXN); which day a transaction's rate is taken for (TZ). |
| APP | [app.md](app.md) | The app as a whole | Navigation on phone and PC, startup, offline and installing, updates, Hide amounts, light and dark, what every page shares. | |
| TZ | [time-zones.md](time-zones.md) | Time zones and days | Which zone a moment is kept in, and how its day and time are decided, shown and counted everywhere: the wall clock at the place versus the device's zone, day headers and day totals, the order of rows, which budget period a transaction falls in, the day whose rate it uses, "today" and rows after today, the time and zone an import gives a line (from the statement, from a place, lines with a date only), daylight-saving changes, devices or a user in different zones, and overrides of a transaction's day or period. | The time and zone fields as widgets (TXN); what each area does once the day is known. |

A story that fits no row, or two rows equally, is a boundary question: note it under "Boundary notes" at the end of the file and keep going.

**Referring to another area.** While the areas are mined in parallel, the other files may not exist yet: refer to another area by its prefix ("which day it falls on is TZ's"). A later pass replaces those mentions with rule IDs.

**Naming an area.** A prefix names one concept of this app. It has to be specific enough that no future feature will want the same word for something else.
- **A feature that reuses a concept** (the same page, the same rules) adds its stories to that concept's area. Receipts reviewed on the same page as statement lines would add to STAGE.
- **A different concept gets a new prefix and a new row here**, even when the words are close: receipt photos would be RECEIPT, push notifications PUSH, reports REPORT.
- **Never widen a prefix** to mean something else, and never reuse a retired one.
- **Words several features would want are not prefixes:** FILE, IMPORT, REVIEW, COUNT, LIST.
- **Renaming costs nothing until tests name the IDs.** After that, a rename touches tests, docs and commit trailers, and old commits keep the old names.

File names group the areas for people reading the folder (`budget-…`, `import-…`), while the IDs stay short.

## A file

```markdown
# Accounts and balance corrections: stories

Prefix: ACCT
Mined: 2026-12-09 at commit 00d1446, from the docs only; not yet checked against the app.
Sources: docs/plans/2026-11-29-balance-corrections-design.md; MTKR-<n>; …

## ACCT-07 Correct a balance to what the wallet holds
The user counts the cash in their wallet and types what is there, instead of working out the difference.
Where: the Transactions page, the correction form (phone and PC)

- **ACCT-07.1** (calc) The difference is the typed amount minus the balance just before the correction; rows added, changed or deleted before it change only its difference, and the balance after it stays the typed amount.
  Example: the account holds 150.00 € just before; the user types 123.79 €; the difference is −26.21 € and the balance after is 123.79 €. An expense of 10.00 € added an hour before makes the difference −16.21 €, and the balance after stays 123.79 €.
  Source: balance-corrections-design §1.
- **ACCT-07.2** (screen) …
```

The ACCT story above shows the shape only. Its number and wording in `accounts.md` may differ.

At the end of each file come four sections, in this order, any of which may be empty:
- `## Decided, not built yet`: one line each, with its source.
- `## Declined or undecided`: what Pavel declined, and what a record names as open without a decision. One line each, with its source. A decline that leaves a case undecided ("what happens to that money then?") is also a `[gap]` rule.
- `## Gaps and conflicts`: one line per rule marked `[gap]`, `[conflict]` or `[known defect]`.
- `## Boundary notes`.

## Rules for writing

**IDs**
- A prefix is 2 to 6 capital letters that name the area (`TZ`, `SYNC`, `PERIOD`). A story is `<PREFIX>-<NN>`, two digits. A rule is `<PREFIX>-<NN>.<n>`.
- IDs are never renumbered and never reused. A new story or rule takes the next free number, even when that leaves the order out of sequence. The IDs are stable from the catalogue's first merge into `main` (2026-12-09). Before that merge, one consolidation pass removed rules that two areas stated twice, leaving gaps in the numbering.
- A rule that no longer holds stays in the file, marked `[retired <date>: <why, and what replaced it>]`. That way a test still naming it is found.

**A rule's shape.** Every rule starts on a line of its own, in exactly this shape: `- **<ID>** (<level>) <marker, if any> <the rule>`. The next two lines are indented two spaces:
- `Example:` a concrete case with values, what the user does and what comes out.
- `Source:` the record and section it comes from.

A validator reads these lines, so keep the shape exact.

**Levels.** Each tag names the lowest place where the rule can be seen:
- `calc`: a computation over values, checkable without the database or a page.
- `data`: what the app stores, refuses or keeps.
- `screen`: what the user sees or can do on a page or in a dialog, including phone versus PC.
- `sync`: what happens across devices or after a sync.

**Markers**
- `[gap]`: the records don't say what happens in a case the story clearly meets. Describe the case in the rule and under Example, and don't invent the answer. Under Source, name where the records come closest.
- `[conflict]`: two records disagree and the precedence below cannot order them: the same level, with no telling which is newer. A call that departs from Pavel's words, with no record that he accepted it, is also a conflict. Give both records briefly, each with its source, and don't pick one. When the precedence does order them, write the winner as the rule and name the record it overrides in Source ("overrides transactions-list-design §3"). A record that contradicts itself is a `[conflict]` too, quoting both of its places.
- `[known defect]`: the records decide the behaviour, and a record also says the app does not do it yet (the MTKR issue of the defect, cited by its ID, a postponed review finding, a defect that is still open). Write the decided behaviour as the rule, and add `Defect:` to Source, naming the record of the defect. A test of such a rule is expected to fail until the defect is fixed.

Every rule marked `[gap]`, `[conflict]` or `[known defect]` is listed under "Gaps and conflicts".

**Calls Pavel never answered.** A call left "for Pavel's call" that he never answered stands as made. Write it as a plain rule whose Source names the call, and add a line under "Declined or undecided" saying that it stands unanswered. Use `[gap]` only when the case itself has no answer in any record.

**What a rule says.** One outcome the user can see, or one thing the app stores, refuses or syncs. Outcomes that always come together as one behaviour may share a rule: a refused Save that keeps the dialog open, shows the message and stores nothing is one rule. Outcomes a test could check apart, and that could break apart, are separate rules. A rule never says how the code does it. Name a function or table only when nothing visible shows the outcome. Error paths, refusals, empty states, Undo and phone-versus-PC differences are rules too.

**What a story is.** Something the user sets out to do or needs to know, named in their words ("Correct a balance to what the wallet holds"), not a component ("The correction form"). Usually 3 to 12 rules; more is fine when the story needs them.

**Examples**
- Invent the values.
- Never use values from Pavel's real statements (`report-samples/`, git-ignored) or from his own database.
- Keep the numbers consistent within an example and check the arithmetic.
- Write amounts plainly (150.00 €, 2,500.00 KZT). An example does not assert how money is formatted; that is RATES' job.
- Quote a text on screen word for word only when a record gives it as the exact text the user sees. Otherwise describe it ("a message says the account is used by a budget").

**Look and feel across pages is not a story.** One transaction row everywhere, how money is written, dialog anatomy, derived values drawn faint: these live in CLAUDE.md's UI rules and in the pattern inventory of the `ux-consistency-review` skill (`.claude/skills/ux-consistency-review/references/patterns.md`). A rule may refer to them ("drawn like the Transactions row") without restating them.

**Scope.** The catalogue covers what is built. Decided behaviour that is not built yet (an open MTKR issue, cited by its ID, designs marked as later) goes in one line under "Decided, not built yet".

**Sources and which one wins.** A `Source:` that names TASKS.md or REQUIREMENTS.md means the file at commit b6c994b, since both moved to YouTrack MTKR on 2026-12-12; new sources cite the MTKR issue by its ID. When records disagree, the newer one wins, in this order of authority:
1. **Pavel's own words:** quoted answers in the `-decisions` records, notes signed "Pavel, <date>" in any doc, an MTKR issue or CLAUDE.md, and his answers to calls as the build records quote them. His newest word wins.
2. **Calls and rulings made during builds:** the "Calls made" sections of plans, and the build records in `.superpowers/sdd/`. Those records are git-ignored and exist only in the main checkout: `/Users/pavel.maminov/work/playground/moneytracker/.superpowers/sdd/`, also from a worktree. They stand as made unless Pavel later answered otherwise. A call made after one of Pavel's answers that departs from it is a `[conflict]`, unless the record says he accepted it.
3. **Records of what was built, newer than the design:** UX-fix records, dated amendments to a design, Done MTKR issues (cited by ID), and CLAUDE.md's rules that Pavel did not sign. Within this level the newer one wins; when you cannot tell which is newer, it is a `[conflict]`.
4. **The design docs.**
5. **Earlier decision rounds** that a later round, a design or a call replaced.

Behaviour found in the app with no record behind it gets `Source: app (<date>)`. That source is added only when the catalogue is compared with the code, never while it is mined from the docs.
