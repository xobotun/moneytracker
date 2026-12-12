# Budgets: data design

**Status:** Agreed with Pavel, 2026-11-14, in the data discussion the budgets design left open ([budgets design](2026-11-10-budgets-design.md) §12, §17). It replaces the table list in that §12; everything else there still holds. Points marked *(my call)* were decided by Claude while writing this and can be vetoed.
**For:** phase 1, step 2: the tables behind the repository interfaces that step 1 built (`src/budgets/repository.ts`, in memory in step 1).

---

## 1. Fewer tables: each thing keeps its history in its own row

The first proposal had nine synced tables: budgets, periods and groups each split into "the thing" and "its versions", plus the page arrangement, manual starts, moves and overrides. Pavel found that too many. Agreed: **variant A**, where a budget, a period and a group each keep their dated history inside their own row, as a JSON column.

| Table | One row per | Holds |
|---|---|---|
| `budgets` | budget | name, colour, icon, archived, hidden; its **history** of settings; its own manual period starts |
| `budget_periods` | named period ("Payday month") | name, archived; its **history** of definitions; its manual starts |
| `budget_groups` | group | name, icon, colour; its **history**: place among groups, the two switches, when it ended |
| `budget_moves` | move between budgets, periods or Outside (spreads included) | as today's `BudgetMove` |
| `budget_overrides` | transaction counted in or left out of a budget | as today's `BudgetOverride` |
| `budget_counts` | transaction | which budgets it counted in, and which matched but did not count (§5) |

All six are synced domain tables. There is no cache table for closed periods until a measurement asks for one (budgets design §13); totals stay in memory. One migration, `008` (`007` is the income flag).

**The cost, accepted:** a row syncs as a whole, latest wins, as accounts and tags do. If both phones edit the same budget before either syncs, the later save wins for that whole budget. The losing edit can still be seen in the GitHub history (§5). A merge of the two histories entry by entry is a possible later refinement, not built now.

## 2. Histories are cumulative

Pavel: "When storing histories in a json, please make them cumulative. If only a `limit` changed, do not reiterate the entire state."

- The **first entry is complete**. Each later entry holds **only the fields that changed** from its date on.
- A changed field is stored **whole**: a new rule is the whole new rule tree, never a patch inside one (Pavel: "that'll be much simpler than doing patches").
- A field turned off is stored as an explicit `null` (a cap removed).
- Entries are ordered by `from` ('YYYY-MM-DD'); no two share a date.
- An entry may also carry a restart marker (PERIOD-13.5, option C, A2 round 4): `from_restart` for a budget's settings or a period's definition, `place_from_restart` for a budget's place or a group's state, beside `follows` and `period_id`. It holds the date of the manual start that the choice saving that entry was counted from (a choice made from a period a restart began). Only the save that creates or changes the entry on a day its choice names sets it; every writer carries it unchanged; it is never inherited, equality ignores it, and a marker alone never makes a write.

```json
"history": [
  { "from": "2026-08-25",
    "set": { "flow": "spending", "rule": { "tag": "<Food>" },
             "limit": { "value": 65000, "scale": 2, "currency": "EUR" }, "currency": "EUR",
             "period_id": "<Payday month>", "group_id": "<Household>", "place": 1,
             "carry_over": { … }, "options": { … }, … } },
  { "from": "2026-10-23", "set": { "limit": { "value": 70000, "scale": 2, "currency": "EUR" } } },
  { "from": "2026-11-25", "set": { "rule": { "all": [ { "tag": "<Food>" }, { "not": { "tag": "<#work>" } } ] } } }
]
```

What the save pop-up's choices write (budgets design §7):

| Choice | Written |
|---|---|
| From this period on | the changed fields into the entry at the current period's start (created if missing) |
| From the next period on | the same, at the next period's start |
| This period only | the new values at the current period's start, and the old values again at the next period's start |
| All history (after typing "rewrite history") | the changed fields into the **first** entry, and removed from every later entry; an entry left empty is dropped. The other fields keep their history |

Example of the last row: setting Food's limit to 750 € for all history sets it in the 25 Aug entry and removes the 23 Oct limit change. That entry is then empty, so it goes; the 25 Nov rule change stays.

A change scheduled later for **another** field keeps applying on top: setting the rule from November does not undo a limit change already set for December. A later entry for the **same** field still wins from its own date, and the pop-up says so ("A change on 25 Dec still sets 900 €") *(my call)*.

The same format holds for periods (the definition's fields) and groups (place, inside, below, ended).

## 3. Where the page order lives

As on the Accounts page (`accounts.grouping_id` + `sort_order`): a budget's group and its place in the group are fields of the **budget's** history (`group_id`, `place`; `group_id` null = ungrouped). A group's place among groups, its two switches and its end are fields of the **group's** history. The arrangement on a date is assembled from both. Two budgets that end up with the same place on two phones are ordered by id, the same way on every phone *(my call)*.

## 4. The in-memory layer between the database and the app

Pavel: "please make another caching layer between the database layer and the rest of the app. It should read the budgets table on the startup and load the rules into the memory in an expanded state." Budgets are well below 100 and mostly read.

- **At startup** it reads `budgets`, `budget_periods` and `budget_groups` once (a few dozen rows) and **replays each history** into complete settings per date. Food becomes: from 25 Aug, everything with 650 €; from 23 Oct, the same with 700 €; from 25 Nov, the same with the new rule.
- **Rules are compiled** against the tag tree: each tag condition becomes the set of that tag and its sub-tags, so matching a transaction is a set lookup.
- **The rest of the app reads only this layer:** the budget engine, the pages, the Tags page's history check. "Food's settings on 3 Sep" is one lookup in memory.
- **Writes go through it**, write-through like the app's stores: it works out the cumulative entry from the expanded state, writes the row, then updates memory.
- **It refreshes** after a sync merge (re-reads the three small tables) and after a tag edit (recompiles the rules).
- Transactions, moves, overrides and counts are read from the database as needed.

**Expanded tag sets for the whole app** (Pavel: "make tag sets expanding/caching also usable for the transaction filter and other parts of the application"). Today `subtreeIds` (`src/tags/tree.ts`) rebuilds the children map on every call. The expansion moves next to the tags: a cache of each tag's subtree, rebuilt when tags change, used by the budget layer, the Transactions filter and later reports *(my call: owned by the tags store)*.

*Note, 15 Nov (step 2 as built):* the budgets store is this layer (step 2 plan call 2). It reads the three tables, the transactions, moves, overrides and stored counts at startup when any budget exists, and again on entering a budgets page, after a sync and after a tag merge. The subtree cache is `subtreesOf` (`src/tags/subtrees.ts`), which the tags store exposes (call 15).

## 5. `budget_counts`: what counted, and why

Pavel: "I meant to track what transaction counted into which budget – and why. Since it'll be git-backed, we'll be able to understand 'why' based on the database state during that period of time. So, maybe 'transaction_id -> [budget_id, budget_id]'?"

- One row per transaction that counted in, or matched but was kept out of, at least one budget. Its id is the transaction's id.
- `counted`: the budgets it counted in (JSON array of budget ids).
- `not_counted`: the budgets whose rule matched but that did not count it, each with a short reason: left out, kept out by a group above, an earlier budget in a "once" group (JSON array of `{ budget_id, why }`) *(my call: Pavel said "what counted and what not"; it costs little)*.
- **Never shown in the app.** It exists so that the GitHub repo holds, at every sync, which transaction counted where. Git history gives the "when"; the other tables at the same commit give the "why". The GitHub sync is the one that keeps this history; Supabase and S3 are backup options and keep only the latest state.
- **Kept up to date:** written for a transaction in the same database transaction that writes it (as the balance cache is); rewritten for the affected dates when a budget's rule, flow, options or start, the arrangement, an override or the tag tree changes; checked after every sync merge. A limit or carry-over change counts nothing differently, so it rewrites no row. A transaction that leaves every budget keeps its row with empty lists, so nothing is ever deleted. *Note, 15 Nov (step 2 as built):* instead of working out the affected dates, every computation compares the engine's placements with the stored rows and writes only the rows that differ (step 2 plan call 17); a deleted transaction's row is emptied (call 19).
- **Derived, like `applied_rates`:** every phone computes the same rows, so its timestamps are left out of the merge comparison and the database hash (`EQUALITY_IGNORED_COLUMNS`), and a difference in content is fixed by the next computation, not counted as a conflict.

**The moves' change history** ("an internal audit log just in case") comes from the same place: the GitHub history of `budget_moves` shows every move as it was at each sync. No separate change-log table *(my call)*.

## 6. Columns

Conventions from CLAUDE.md: affinity types only, short ids for budgets, periods and groups (referenced often from JSON), UUIDv7 for moves, name-based ids where two phones create the same thing, money as value/scale/currency, JSON columns `CHECK (json_valid(…))`, the three sync columns on every table, `__from` / `__to` for parallel columns. Names are proposals for the builder.

- `budgets`: `id` (short id), `name`, `colour` (NULL = derived from the rule's first tag), `icon` (JSON, NULL = derived), `history` (JSON array, §2), `starts` (JSON array of this budget's own manual starts, `{period_id, date}`, with `runs: "one_period"` added for a start that runs one full period), `archived_at_utc`, `hidden_at_utc`.
- `budget_periods`: `id` (short id), `name`, `history` (JSON array of definition entries), `starts` (JSON array of the whole period's manual starts: each a day, 'YYYY-MM-DD', or `{date, runs: "one_period"}` for a start that runs one full period), `archived_at_utc`.
- `budget_groups`: `id` (short id), `name`, `icon` (JSON), `colour`, `history` (JSON array: place, inside, below, ended).
- `budget_moves`: `id` (UUIDv7), `made_on`, `budget_id__from` / `budget_id__to` (FK to `budgets`, NULL = Outside), `period_date__from` / `period_date__to` (a day inside the period, NULL with Outside), `amount_value` / `amount_scale` / `amount_currency`, `note`, `spread_of` (FK to `transactions`, NULL = made by hand).
- `budget_overrides`: `id` (`nameBasedId(budget, transaction)`), `budget_id` (FK), `transaction_id` (FK), `force` (`CHECK (force IN ('in', 'out'))`).
- `budget_counts`: `id` (the transaction's id, FK to `transactions`), `counted` (JSON array), `not_counted` (JSON array).

Manual starts move from their own rows into JSON arrays on the period or budget row: two phones adding a start to the same period before syncing keep only one, accepted like any other row edit *(my call)*.

*Note, 15 Nov (step 2 as built):* a budget's own `starts` hold `{period_id, date}`, not plain dates, since a budget's start names the period it starts; a period's `starts` are plain dates (step 2 plan call 9). *18 Nov (UX fixes, E5):* a start that runs one full period instead of until the period would have ended carries `runs`: a period's item is then `{date, runs}` instead of its day, a budget's `{period_id, date, runs}`. Reading takes either form, and a start without `runs` (every start made before 18 Nov) runs until the period would have ended; each array is sorted by date (UX fixes plan calls 40, 60).

**Sync and references** (budgets design §12 still applies): `SYNC_TABLES` lists periods and groups, then budgets, then moves, and overrides and counts after `transactions`; `SYNC_COLUMNS` and `syncColumns.spec.ts` cover all six. Tag ids inside every history entry's rule trees join `tagReferences.ts`, so a merge and `repairTags` rewrite them; account ids inside rules block an account's delete; budget ids appear only in budgets' own JSON, moves, overrides and counts, and budgets are never deleted.

*Note, 15 Nov (step 2 as built):* `SYNC_TABLES` lists all six after `transactions`, moves too, since a spread's move refers to its transaction: periods and groups, then budgets, then moves, overrides and counts (step 2 plan call 10). An account named in `into_accounts` or a named period's salary rule blocks its delete too, as one named by a rule does, in any history entry of any budget, archived ones included (call 20).
