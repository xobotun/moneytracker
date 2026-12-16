# Balance corrections — design

**Status:** design, 2026-11-29, built on branch `corrections` the same day. Pavel handed the feature over ("spawn a new agent right away. I think that's a quick thing"); the calls at the end are Claude's, for him to veto.

**Pavel, 2026-11-29:** "I want to have a new type of transaction, not 'income' or 'withdrawal', but 'correction'. It will set money to a specific amount at a given time. This way, we'll be able to not count starting money twice, and to simplify cash counting. For example, if my account states I have 150 EUR, and I was able to find only 123.79 EUR in my pockets, I don't want to calculate how much I need to deduct from the current account value. I want to type in how much I have."

**Why now:** the import design ([2026-11-28-import-design.md](2026-11-28-import-design.md) §11.2, "Opening money, and a 'correction' transaction"). A new account starts at zero, and money already on it is entered as an income. Importing a year of history from before that income counts the starting money twice. A correction that *sets* the balance at a moment fixes this: rows dated before it no longer change the balance after it.

Earlier idea: [docs/ideas/2026-10-28-tags-accounts-ideas.md](../ideas/2026-10-28-tags-accounts-ideas.md), must-have 4 ("Check a balance against the bank, and correct it"). That idea recorded the *difference* as a transaction in a category that reports leave out. This design records the *amount Pavel typed* instead. Two corrections made offline on two phones then never add up twice, and nothing has to teach reports a new category kind.

## 1. Meaning

A correction says: "at this moment, this account holds exactly this amount." It belongs to one account, holds one moment (a civil moment with its zone, like a transaction's), the amount in the account's own currency, and an optional note.

The **difference** it makes is derived and never stored. It is the typed amount minus the account's balance just before the correction. Pavel types 123.79 €, the app had 150.00 €, so the difference is −26.21 €. It is shown faint, like every derived value, and its title names its source ("123.79 € counted, 150.00 € in the app before"). Rows added, changed or deleted before the correction change only its difference. The balance after it stays what Pavel typed.

## 2. Storage: a table of its own

`balance_corrections` (migration 009), synced:

| Column | |
|---|---|
| `id TEXT PRIMARY KEY` | UUIDv7 |
| `account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT` | short id |
| `balance_value INTEGER`, `balance_scale INTEGER`, `balance_currency TEXT` | the amount typed, in the account's currency (repository-checked) |
| `corrected_at_local TEXT`, `corrected_at_zone TEXT` | the civil moment |
| `note TEXT` | the note; NULL = none (named like `budget_moves.note`) |
| `created_at_utc`, `updated_at_utc`, `deleted_at_utc` | the sync columns |

It also gets an index on `(account_id, day, julianday, id)` for the live rows.

**Why not a `transactions` row of a new kind.** That was weighed and rejected:

- **A missed reader would miscount it.** A transactions row with one account side reads as an income to everything that reads transactions today. That includes `transactionKind`, the day header's spent and earned, the budgets engine, `budget_counts`, the aggregation rules, and the import's matching of bank lines to rows. Each one would need an explicit exclusion, and a forgotten one would silently count 123.79 € as income or savings. In a table of its own, a reader that does not know about corrections simply does not show them.
- **The transaction rules would need an exception.** A transaction has at least one category, with parts adding up to both sides. A correction has no category, no merchant, no place and no second side. Exempting it would weaken those rules for every row.
- **Tag merges and sync repairs stay untouched.** A correction carries no tags, so tag merges, `repairTags` and the tag-reference rewrites never need to know about it.
  - *Note, 2026-12-15 (MTKR-291 T3):* a correction may now carry a category, a label only. A tag merge moves it and its Undo puts it back, it counts among the category's uses, and a sync restores a category another device put on a correction unseen by the deleting one ([2026-12-15-category-optional-design.md](2026-12-15-category-optional-design.md) §6, §7; TAGS-06.14, SYNC-07.10).
- **What it costs:** the Transactions list and the balance code must read a second table. Both have to learn the "set" meaning anyway, whichever storage is chosen.

## 3. Order and balances

**One order everywhere.** An account's history runs in the statement's order: by the day at the place, then the instant, then the id. At the same day and instant, the correction comes after the transactions: the amount counted includes everything that happened at that moment. Two corrections at the same moment go by id. Ids are UUIDv7, so the one created later comes later.

**The cached balance** (`accounts.balance_*`, `recalculateBalances`) is the amount of the account's last live correction plus the legs after it in the account's currency. With no correction it is the plain sum, as before. A correction in another currency than the account's is ignored, like a leg in another currency. The cache is rebuilt on every correction write, in the same database transaction, on every transaction write and after every sync merge, as before. It is still never financial truth.

**"Up to today"** (`shownBalance`) stays the cache minus `sumsAfter(today)`. `sumsAfter(day)` now returns what the rows after the day change. If no correction lies after the day, that is the plain sum of the later legs, read by the same cheap index seek. If a correction lies after the day, it is the account's whole balance minus its balance up to the day. A correction dated in the future therefore stays out of "Up to today" until its day, and "Including later rows" shows it.

**The statement's running balance** (`accountLegs`, `walkBalances` in `src/transactions/runningBalance.ts`): a correction is an entry of the account's legs that sets the running balance to its amount instead of adding to it, and the walk keeps the balance just before each correction, which its row's difference comes from. The day's `end` follows. A parity test holds the cache equal to the running balance after the newest entry.

**The balance just before a moment** (`balanceBefore`, from the same legs) is what the correction dialog shows for a moment typed before Save; a parity test holds it equal to the walk's for every saved correction.

## 4. In the Transactions list

- A correction is a row of the list, in the list's order, among the transactions. It never shows under a category or tag filter, since it carries none. Under a search it shows when its note matches, as a transaction does by its description. An account filter shows the corrections of the accounts picked.
  - *Note, 2026-12-15 (MTKR-291 T3, TXLIST-13.10):* one with a category shows it as a chip, shows under a filter that picks only categories when its category is among them (with their sub-categories), and under a search that matches its category's name too.
- **The row.** (Note, 2026-12-11: the correction icon is now `check-circle`, N6 of the stories build part 2, `correctionLook.ts`; the bullseye below is the first design.) Its badge is a bullseye, the icon of every Button that opens the correction dialog too (`correctionLook.ts`; not "=", which looked like the reorder handle), and its title is "Balance correction", followed by the account and the note. The amount column shows the difference, faint and signed, with its source as the title. In a statement the Balance column shows the amount typed, in plain text, because Pavel typed it. In the all-accounts list, line 2 says "set to 123.79 €".
- **The day header.** Spent and earned never count a correction, since it is neither. The statement's "out" and "in" count only transactions, and its `end` is the true balance, the correction included.
- **Clicking the row** opens the correction dialog to edit it.

## 5. Entering one

- **Accounts page:** each account row has a "Correct" button next to Edit, which opens the correction dialog for that account. Archived accounts have it too; the temporary "Show by currency" view does not.
- **Transactions page, one account's statement:** a "Correct balance" button next to "balance now". On the PC it sits in the statement header; on a phone an outlined "Correct" sits beside the account chip's balance.
- **Not in the transaction dialog.** The transaction dialog's kinds stay expense, income and transfer. A correction has no categories, sides or currencies to pick, so it gets a small dialog of its own.
  - *Note, 2026-12-16 (MTKR-313):* reversed. A new correction is the new-transaction dialog's fourth kind, Correction (`?new=correction`): its fields are this dialog's (`CorrectionFields.vue`), the account picked first and pre-filled like a transaction's (the statement's own, archived too), and Save writes a correction, never a transaction. Switching to Correction and back keeps the account, the moment and the note. The Accounts page's "Correct" buttons are gone (Pavel, 2026-12-16: "I expect a fourth switch to be added, and the button on the accounts row to be removed."); the statement's "Correct balance" and the phone's "Correct" open the new dialog on Correction. Editing a correction keeps this small dialog, still not in the address (ACCT-07.16 to ACCT-07.19, TXN-03.20, TXN-03.21).
- **The dialog** names the account and has these fields:
  - **I have:** the amount, in the account's currency. It must be typed; Save is refused while it is empty. It may be zero or below zero (Pavel, 2026-11-29: "there are cases when I may have an overdraft"): typed with a minus, or turned round by a "±" button beside the field, since a phone's number pad has no minus.
  - **Date and time:** "now" by default, shown faint as derived. Typing either one makes the moment typed.
  - **Note.**
  - **Before the save:** under the amount, the app's balance at that moment is shown faint ("The app has 150.00 € then"), followed by the difference once an amount is typed. Both follow the date and time.
  - **Editing** an existing correction adds Delete, with a confirmation inside the dialog; the page then offers Undo in its toast, as for a transaction. The account of a saved correction cannot be changed.

## 6. Conflicts and edge cases

- **Two corrections on one account, one per device, made offline.** Both stay. Each sets the balance at its own moment, and the later one decides from then on. Nothing adds up twice. The list shows both, and the later one's difference is counted from the earlier one.
- **The same moment.** The correction comes after the transactions at that moment, and two corrections at that moment go by id (§3).
- **A correction in the future** is allowed. It counts in the cache, "Including later rows" shows it, and "Up to today" leaves it out until its day.
- **An archived account** can be corrected. Setting one to zero before archiving it is a natural use. A deleted account cannot be corrected. An account with live corrections cannot be deleted, as with transactions, and its currency is locked, as with transactions.
- **History inserted before a correction** changes nothing after it. Only the correction's difference changes. This is what the import needs.
- **Deleting a correction** is a soft delete. The balances after it fall back to the plain sums. An edit on one device and a delete on another settle as any row does: delete wins.
- **Sync.** The table is in `SYNC_TABLES`, after `accounts`, and in `SYNC_COLUMNS`. Rows are merged as a whole, so the latest edit wins. `mergeDatabases` already rebuilds the balances afterwards. A remote written before the table existed imports without it.

## 7. Reports and budgets

A correction is not a transaction. Budgets, their gauges, `budget_counts`, the aggregation rules and the day header's spent and earned never see one. It is not spending, income or savings. A later report may show the corrections of a period as a line of their own, outside spending and income. That is not built now.

## 8. For the import

- **Create:** `BalanceCorrectionsRepository.create({ account_id, balance, corrected_at, note })`.
- **Convert:** `TransactionsRepository.convertIncomeToCorrection(id, balance?)` turns a starting income into a correction, in one database transaction. It refuses anything but a live income into one account, in that account's currency. It soft-deletes the income, which empties the income's `budget_counts` row as any delete does. It then inserts a correction at the income's moment with the income's note, whose amount is the income's own account-side amount unless `balance` is given, and rebuilds the account's balance. It returns the correction.
  - The default is the income's own amount, not the running balance after it. The import may already have inserted older history below it, and that history would then be counted into the opening amount.

The import side (offering the conversion, comparing a statement's closing balance) is not built here.

## Calls made

### What a correction is
- A correction stores the amount Pavel typed, never the difference. The difference (the typed amount minus the app's balance just before it) is worked out whenever it is shown. **Sensible.**
- Corrections live in a table of their own (`balance_corrections`), not as a new kind of row in `transactions`. Budgets, reports and the import's matching can then never count one as income or spending by mistake. **May be controversial** (Pavel spoke of "a new type of transaction").
- A correction has no category, merchant, place, journey or tags: only its account, moment, amount and note. **Sensible.**
  - *Note, 2026-12-15 (MTKR-291, call 3 B):* a correction may now carry one category, as a label only; nothing counts it. Pavel: "Right now with no meaningful category. Make a ticket for `v1.1` to add categories logic for them. Change the migration in-place." (MTKR-319 for the logic; [2026-12-15-category-optional-design.md](2026-12-15-category-optional-design.md) §6).
- A correction's amount is always in its account's currency, and an account's currency is locked once it has a correction, as it is once it has a transaction. **Sensible.**

### Balances
- At the same day and instant, a correction comes after the transactions, so the amount counted includes everything at that moment. **Sensible.**
- Two corrections at the same moment go in the order they were created (by id). **Sensible.**
- A correction dated after today is allowed. "Up to today" balances leave it out until its day, and "Including later rows" shows it. **Sensible.**
- When two corrections of one account were made offline on two devices, both are kept. Each sets the balance at its own moment, and the later one decides from then on. No warning is shown. **May be controversial** (the earlier idea suggested warning when two corrections land within a day).

### The Transactions list
- A correction never shows in the Transactions list under a category or tag filter, and shows under a search only when its note matches. An account filter shows the corrections of the accounts picked. **Sensible.**
  - *Note, 2026-12-15 (MTKR-291 T3):* one with a category shows under a category filter that holds it and under a search for its category's name (TXLIST-13.10).
- A correction's difference shows faint in the amount column, signed like other rows, and in a statement the Balance column shows the amount typed. **Sensible.**
- A day header's "spent" and "earned" never count a correction. A statement's "out" and "in" count only transactions, while its "end" balance includes the correction. **May be controversial** (out and in no longer explain the change of "end" on a day with a correction).

### Entering and editing
- A correction is entered in a small dialog of its own, not as a fourth kind in the transaction dialog. **May be controversial.**
  - *Note, 2026-12-16 (MTKR-313):* Pavel chose the fourth kind: "I expect a fourth switch to be added, and the button on the accounts row to be removed." Only an edit keeps the small dialog.
- The correction dialog opens from a "Correct" button on each account row of the Accounts page, and from a "Correct balance" button beside "balance now" in one account's statement on the Transactions page. **Sensible.**
  - *Note, 2026-12-16 (MTKR-313):* the account rows' button is gone; the statement's buttons open the new-transaction dialog on Correction.
- The amount must be typed; the dialog does not save the app's own balance as a correction by itself. **Sensible.**
- The amount may be zero or below zero, and a "±" button beside it changes its sign, for a phone's number pad that has no minus key. **Sensible.**
- The moment defaults to now, and the dialog shows the app's balance at that moment and the difference before Save. **Sensible.**
- A saved correction's account cannot be changed; delete it and add another. **Sensible.**
- An archived account can be corrected; a deleted one cannot. An account with live corrections cannot be deleted. **Sensible.**
- The correction dialog is not kept in the page's address, unlike the transaction dialog: the phone's Back does not close it, and a reload does not reopen it. **May be controversial.**
  - *Note, 2026-12-16 (MTKR-313):* still so for an edit; a new correction, in the transaction dialog, is in the address (`?new=correction`, ACCT-07.19).

### For the import
- Turning an income into a correction sets the balance to the income's own amount, unless the caller gives another amount, rather than to the running balance after the income. **May be controversial.**
- Turning an income into a correction deletes the income, rather than keeping it next to the correction. **Sensible.**
- Turning an income into a correction keeps the income's moment and note and drops its category, merchant, tags and date override: a correction has none of them. **Sensible.**

### Not built
- A "checked on 12 Oct" marker on the Accounts page, and a warning when two corrections of one account land close together, are not built.
- A report line for corrections is not built. (2026-12-03: the import's side of the conversion is built, import page task P13: the result's "Turn into a correction" calls `convertIncomeToCorrection` with the income's own amount, then the balance checks are read again.)
