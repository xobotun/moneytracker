# YouTrack migration: the shared brief

Pavel's moneytracker backlog moves from `TASKS.md` and `REQUIREMENTS.md` into the YouTrack project **MTKR** (xobotun.youtrack.cloud). The coordinating issue is MTKR-1. Once the move is done, TASKS.md will be deleted. So every fact in the TASKS.md lines you are given must end up in an issue.

- **Repository:** `/Users/pavel.maminov/work/playground/moneytracker`. Read the files; never change anything in it.
- **Frozen copy:** the line numbers below refer to the copy `MIG/TASKS.md`. `MIG` is the folder this brief is in, and the copy is identical to `main` at commit b6c994b.
- **Your assignment:** the agent prompt names your TASKS.md line ranges, your plan files and your ledger name.

## Tools

Load the YouTrack tools with ToolSearch:

`select:mcp__youtrack__create_issue,mcp__youtrack__manage_issue_tags,mcp__youtrack__search_issues,mcp__youtrack__get_issue,mcp__youtrack__update_issue`

Rules for using them:
- Never change MTKR-1 or any epic.
- Never create an epic.
- Never look for, read or print the YouTrack token.
- Only create issues and update the issues you created yourself.

## Hierarchy: two levels

Every issue you create is a child of one of the epics below. Call `create_issue` with `project: "MTKR"` and `parentIssue: "<epic ID>"`. There is no third level, so never make a subtask of a task.

When an item in your lines clearly belongs to another epic, file it there. Any epic is allowed.

| Epic | ID | Holds |
|---|---|---|
| App shell & navigation | MTKR-2 | Layout and navigation on phone and PC, startup, offline and PWA install, updates, Hide amounts, themes, what every page shares (stories area APP) |
| Settings | MTKR-4 | The Settings page apart from sync, currencies, import and budget settings: the Balances setting, partly-known totals, developer tools and demo data, database export and import, visual preferences, the Settings refactor (CONF) |
| Accounts & balance corrections | MTKR-5 | The Accounts page, account groups, archive, cash, the cached balances and Recalculate, Show by currency, balance corrections (ACCT) |
| Transactions | MTKR-6 | The Transactions list and its filters and search; the transaction dialog; time zones and which day a moment counts on (TXLIST, TXN, TZ) |
| Tags & categories | MTKR-7 | The Tags page and the five kinds (categories, merchants, places, journeys, #tags), hierarchy, other names, merge, archive, icons, income flag (TAGS) |
| Currencies & exchange rates | MTKR-8 | The base currency, currency formats, rate providers, applied rates, manual rates, converted amounts (RATES) |
| Budgets | MTKR-9 | Periods, budgets and groups, gauges and what counts, piles, moves and spreads (PERIOD, BUDGET, GAUGE, PILE) |
| Import | MTKR-10 | Statement import: reading files, matching, review, import, Undo; push notifications and other sources later (STMT, MATCH, STAGE) |
| Reports & aggregation | MTKR-11 | Aggregation over dimensions (`src/aggregation/`) and reports |
| Sync | MTKR-12 | Providers, the merge engine, change detection, repairs, the device name, sync UI and status, conflicts (SYNC) |
| Data layer | MTKR-13 | wa-sqlite and the VFS, migrations, schema, repositories, value types and mappers, the staging database, Pinia stores over repositories |
| Testing & tooling | MTKR-14 | Scaffold, lint, the merge gate and merge script, CI and deploy, the stories catalogue and coverage matrix, unit, journey and Playwright tests, zone runs, hooks, developer tooling |

A rule ID's prefix tells you its area: ACCT, TXLIST, TXN, TZ, TAGS, RATES, PERIOD, BUDGET, GAUGE, PILE, STMT, MATCH, STAGE, SYNC, CONF and APP. A fix for such a rule goes to that area's epic, not to Testing & tooling.

## Fields

- **State:** `"Done"` or `"To do"`, set through `customFields: {"State": …}`.
- **Priority:** leave it at the default, Normal. Use `"Major"` only in two cases: the source calls the item "next" or urgent, or the item is a known defect that loses or corrupts data.
- **Other fields:** there are none. In particular there is no Type field.

## Tag

Right after you create an issue, add the tag `pre-youtrack` to it with `manage_issue_tags` (`operation: "add"`, `tag: "10-2"`). Every issue you create gets this tag.

## How to split the backlog into issues

- **Done work.** Make one issue per `###` section of TASKS.md's Done part, with State Done.
  - Inside a To Do section, make one Done issue per coherent finished feature or group of fixes. For example, a run of "Done, stories build, Task F8" lines about one feature is a single issue.
  - The bullets go into the description almost verbatim.
- **Open work.** Make one issue per independently doable item, with State "To do".
  - Sub-bullets that are details of the item go into its description.
  - Sub-bullets that are separate pieces of work become separate issues, for example a list of follow-ups or limits found. Each such issue starts with one line of context from its parent bullet.
- **Partly done items.** Use State "To do". The description says what is done and what is left.
- **Section intros.** An intro or note that sets the context of a section goes into the descriptions of that section's issues. An example is "What the refactor covers beyond the split is to be discussed with Pavel."

## Summary

A plain English title of at most 90 characters, saying what the work is.
- An open item's title says the work, for example "Split SettingsView.vue into section components".
- A Done issue may keep its section's name, for example "Tags page".

## Description (Markdown)

- **Keep every fact of the source:** file paths, function names, commit hashes, rule IDs (ACCT-04.2), dates, Pavel's quoted words and "call" notes.
  - Edit lightly only. Turning a fragment into a sentence is fine.
  - Never summarise details away: this description becomes their only home.
- **Links:** turn relative links into absolute GitHub links. `docs/plans/X.md` becomes `https://github.com/xobotun/moneytracker/blob/main/docs/plans/X.md`, and the same goes for `docs/stories/…`, `docs/ideas/…` and `src/…`.
  - A link to TASKS.md or REQUIREMENTS.md: drop the link and keep the words. Name the epic instead when it fits.
- **End every description with these two lines:**
  - `---`
  - For a TASKS.md issue: `Source: TASKS.md, <Done|To Do> › "<### section title>" (lines A–B at commit b6c994b), migrated 2026-12-12.`
  - For a plan-derived issue: `Source: <doc path> § <section heading>, migrated 2026-12-12 (not listed in TASKS.md).`
- **Privacy:** no email addresses, no amounts or other values from real bank statements (`report-samples/`), and no secrets.

## Plans: open work that TASKS.md does not list

After your TASKS.md lines are done, go through the plan files in your prompt.

**How to read them**
- Don't read big files end to end, and skip `.html` files.
- Grep for open-item markers, case-insensitive: `not built|later|postpone|defer|left open|limits|follow-up|TODO|TBD|open question|not yet|out of scope|next step|Calls made|future|phase 2|known`.
- Then read the section around each match.

**What counts as a new item.** It must pass all of these:
1. **It is open work.** It is not built yet. When unsure, check the code with a quick grep in `src/` (or `scripts/`). Built means skip.
2. **TASKS.md does not mention it anywhere.** Grep the whole `MIG/TASKS.md` for its distinctive words, not only your own lines, because other agents own the other lines and file their items.
   - Found in someone else's lines: skip it.
   - Found in your own lines: add the plan link to that issue's description.
3. **YouTrack does not have it yet.** Before you create one, call `search_issues` with `project: MTKR tag: pre-youtrack` plus 2–3 distinctive words.
4. **It was not dropped.** An idea that was rejected or replaced is not a task.

**What not to create**
- Don't create Done issues from plans: TASKS.md's Done part already records what was built.
- Prefer fewer, solid issues over many weak ones. A plan's internal step list of work that was built is not a task.

## Ledger

Append one line per issue to `MIG/ledger/<your ledger name>.tsv`:

`<source>\t<issue ID>\t<State>\t<summary>`

- **For a TASKS.md issue:** the source is `TASKS.md:A-B`, the exact line range of the copy that the issue covers. Your ranges together must cover every non-blank line of your assigned ranges. A range may be split across several issues, and the same lines may feed two issues.
- **For lines that intentionally become no issue,** such as a pure heading: write `TASKS.md:A-B\t-\t-\t<why>`.
- **For a plan-derived issue:** the source is `<doc path>#<section heading>`.

## Report back

Keep it under 300 words:
- the counts: Done issues, "To do" issues, and plan-derived issues;
- the range of issue IDs you created;
- each item whose state or epic you had to guess;
- anything that looked wrong, stale or contradictory in the sources.
