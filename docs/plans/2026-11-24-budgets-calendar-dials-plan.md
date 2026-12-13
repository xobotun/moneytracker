# Budgets page: Calendar and Dials views — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two more views of the Budgets page beside today's list, picked from a List / Calendar / Dials switch that the device remembers: a month calendar with one lane per budget and one bar per period, and a page of dials grouped by budget group.

**Architecture:** The engine, given a range of days, hands out every budget's period views over it: the same objects `shown` and `history` are taken from. The store asks for the month grid holding the date shown, and only while Calendar is open. A pure calendar model turns those views into coloured, labelled pieces per week through the gauge's own functions (`gaugeModel`, `gaugeLabel`, `fullnessText`). Two new components draw the calendar and the dials, sharing one dial tile and one group cell. `BudgetsView` adds the switch and swaps its content; the list markup stays as it is.

**Tech Stack:** Vue 3 + TypeScript, Pinia, PrimeVue 4 (`SelectButton`, `Button`), Tailwind v4, Vitest + Vue Test Utils over the in-memory wa-sqlite database.

**Spec:** what Pavel asked on 24 Nov (below) and the mock-ups he approved: [Budgets calendar (dense)](../artifacts/2026-11-24-budgets-calendar-dense/index.html) (published copy: https://claude.ai/artifact/K2mToETeSu73fJ3K6GmaTd; "Seems about right"; desktop, plus its Phone preview button) and the phone artboard of [Budgets calendar mock-up](../artifacts/2026-11-24-budgets-calendar-mockup/) (published copy: https://claude.ai/artifact/N9NAWCj6bcw4B5FExvbtT9; `project/Phone.dc.html`, which renders `project/Main.dc.html` compact; the repo copy holds these project files, and the published copy can be read with the Artifact tool's `read` action and `path`). Then the manager's rulings (Calls R1–R8) and the [budgets design](2026-11-10-budgets-design.md): §10.1 (the Budgets page, the date view), §10.6 (per-device settings), §11 (a gauge's numbers). The mock-ups' hex colours, short names, dates and amounts are illustrations: where they differ from a Call, the Call wins.

What Pavel asked (24 Nov):
- The page header gets a view switch: List / Calendar / Dials. List is today's Budgets page, unchanged.
- The dense calendar: a Group column on the far left spanning its budgets' rows, then the Budget column; rows touch with no gaps; each period bar fills its row; three line weights (week, group, budget); a legend; month navigation with Today; a weekday header that stays on top. A period's colour and % say how full it was when it ended; a running period is striped up to today with its % so far; what is still to come is dashed with "≈ N %" by its end. Hover text names the period and the amounts; clicking a period opens it on its budget's page.
- "For the calendar, please show the envelopes/piles below the calendar in form [of] dials": budgets with no period (envelopes, flow `nothing`, and other no-period budgets holding a pile) get no lane; they show below the calendar as dials, each with its name and what it holds.

## How this plan runs

- **Where.** Worktree `/Users/pavel.maminov/work/playground/moneytracker/.claude/worktrees/budgets-views`, branch `budgets-views` (from `budgets` at 3f4097b). Tasks run in order on this branch, each committed and reviewed before the next. Never push, never touch `main` or `budgets`; the manager merges.
- **The gate**, at the end of every task: `npm run lint && npm run type-check -- --force && npm run test:unit -- --run && npm run build`. `--force` because the symlinked `node_modules` shares one `tsbuildinfo` with other worktrees.
- **Looking** (the last step of every task that changes a page), headless only. Never call `mcp__playwright__*` or `mcp__plugin_playwright_playwright__*`: they drive a visible window on Pavel's screen. Vite cannot serve the wa-sqlite wasm through the symlink, so:
  1. In the worktree: `mv node_modules node_modules.link && npm ci`. Never run `npm ci` through the symlink.
  2. `npm run dev -- --port 5191 --strictPort` in the background (another free port if taken).
  3. A Node script in your scratchpad (not in the repo): `import { chromium } from 'playwright'`, `chromium.launch({ channel: 'msedge', headless: true })`, one fresh context per look (an empty IndexedDB each time). Open `/settings`, click "Add demo transactions", then "Add demo budgets" (Settings → Developer: 300 transactions and six budgets with groups, an envelope, a trip and an income budget). Then open `/budgets` and pick the view. Look at 390 × 844 and 1440 × 900, light and dark (dark: `document.documentElement.classList.add('dark')`). The page scrolls inside `<main>`, not the window: scroll with `document.querySelector('main').scrollTop = …`. Screenshots go to `.playwright-mcp/<task>-<what>-<width>-<theme>.png` (git-ignored). Open each screenshot with the Read tool and check it against the step's list.
  4. Stop the server, then `rm -rf node_modules && mv node_modules.link node_modules`.
  A look that could not run is reported "not run", never "passed".
- **Reports.** Each task reports the checks it ran and their results, any interface it changed from this plan, any copy it chose where the plan left wording open, and its calls, which also go under "Calls made while building" at the end of this file in the task's commit.
- **Commits** end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Fixtures.** Component tests use the harness in `src/components/budgets/__tests__/harness.ts`. In it, today is 14 Nov 2026 and dates read day first ("1 Nov", "20 Dec 2025"). It has three EUR budgets from 1 Oct on the named period "Calendar month": Food 700, Eating out 200 and Work money 150. They sit in two groups, Personal (Work money) then Household (Food, Eating out). Each spec starts with `vi.mock('@/db/init', …dbInitMock)`. An envelope, a weekly budget, a trip, a payday budget or a budget that starts later is created **inline in the spec**; `harness.ts` is not edited, since other specs count its rows. For logic tests, use `src/budgets/__tests__/fixtures.ts`: `snapshot(over)`, `settings(over)`, `EUR(n)`, `eurTotal(n)`, `periodView(o)` (a period view in November 2026 against `available`, today 14 Nov), `CALENDAR_MONTH`, `CALENDAR_WEEK` (weeks from Monday), `payday(rule)` and `group(...)`.

## Global Constraints

- **List and the Transactions page do not change** (R8). Every existing spec of `BudgetsView`, `BudgetRow`'s users and the Transactions page passes untouched. The list markup is not restyled, and a helper moved out of `BudgetRow` (Task 2) gives the same output.
- **No second computation** (R2). Periods come from the engine (`store.monthPeriods`). Tone, fullness and verdict come from `gaugeModel`, words from `gaugeLabel` / `verdictParts`, and percent text from `fullnessText`. No `.vue` file divides an amount or compares one with a threshold.
- **Colours are the gauge's** (R2): `GAUGE_COLOURS` classes with their `dark:` variants, and Tailwind greys with `dark:` variants for rules and bands. No hex from the mock-ups.
- **Hide amounts holds** (R7). While `layout.hideAmounts` is on, no amount appears in any text, `title` or `aria-label` of Calendar or Dials. Amounts in text go through `MoneyText` / `NoteParts`; titles through `gaugeLabel(…, amountsShown)`.
- **One phone width.** Below `md` (768 px) is a phone; every responsive class that tells phone from PC uses `md:`; never `sm:`/`lg:`/`xl:`. No sideways page scroll at 390 px.
- **Clickable things look clickable.** A period piece and a dial tile are links: pointer cursor, a visible hover state (outline or background), and the primary-colour focus ring `BudgetRow` uses. Actions are PrimeVue `Button`s; an icon button carries `label` with `:pt="{ label: { class: 'hidden md:inline' } }"` and an `aria-label` naming its target.
- **One widget per job.** The switch is the Tags page's `SelectButton` pattern (`TagsView.vue:546-563`, with its failure message). Icons use `IconBadge`, the gauge `BudgetGauge`, and the short verdict `verdictParts(…, 'side')` with `NoteParts`, as `MoveDialog.vue:352` does. Calendar and Dials share `BudgetDialTile` and `GroupCell`.
- **Copy is exact** where this plan quotes it; amounts and dates render through `MoneyText` / `formatApprox` and the date settings.
- **Visual preferences save optimistically** (CLAUDE.md "Data & State"): the new view shows at once, is persisted, and goes back with a message if the save fails.

## Review Focus

1. **A period crossing week rows or the month's edges** is cut into one piece per week and labelled once, on the piece where its part ends; a running period's striped part ends today and its dashed part runs to its end. Tests: Task 3 "a period crossing weeks is cut per week and labelled where its part ends"; Task 4 "Food's lane: October ended, November running, December to come".
2. **A budget with no period on the date shown** (a trip that has ended, one that starts later) still gets a lane holding whatever periods it has in the month while today shows, or on another date when it counts on that date; it is never turned into a dial, and no listed budget is missing or drawn twice. On another date, a budget not counting then is in the collapsed lines below, not drawn, even with a period in the month (R3; preflight F2, a known limit under Task 4's calls). Test: Task 3 "every listed budget is a lane or a dial, exactly once".
3. **An amount without a rate or with only a bound** shows its bound ("≥ 61 %"), and the title names the missing rate; never a plain smaller percentage (design §2). Test: Task 3 "a bound and a missing rate show in the text and the title".
4. **Hide amounts**: no amount in any text, title or aria-label of Calendar, the dials below it, or Dials. Tests: Task 2 "Hide amounts leaves no amount in the dials"; Task 4 "Hide amounts leaves no amount in the calendar".
5. **The range leaves List's numbers alone**: asking the engine for the month changes no shown view, history, group total, dropped move or count. Test: Task 1 "a range leaves every view, group total, dropped move and count as it was".

## Calls

Rulings (the manager's, 24 Nov; binding):
- **R1.** The List / Calendar / Dials switch sits in the Budgets page header, labelled from `md` up and icon-only below with aria-labels, and the device remembers the choice like its other visual preferences (layout store, saved optimistically); the bar/dial gauge look setting keeps applying to List.
- **R2.** The calendar takes its data from the engine and the store as the page already gets it (periods, verdict, fullness, by the end, tones from `GAUGE_COLOURS`, verdict words by flow and limit kind), with no second computation of periods, verdicts or percentages in the view, and its colours follow the app's gauge tones, light and dark, not the mock-up's hexes.
- **R3.** The calendar follows the date view (design §10.1, `?date=`): it shows the month holding the date shown, its month navigation and Today move that date, and hidden and not-running budgets follow the page's existing rules (the two collapsed lines).
- **R4.** Dials shows every counting budget as a dial (the existing `BudgetDial`, row size or a little larger), grouped by budget group in the page's order with the group's name on the left edge as in the dense calendar, envelopes and piles included; a click opens the budget's page, and a phone shows two columns.
- **R5.** Below the calendar, the envelopes and piles show as dials in one row that wraps, with the same dial component and click as Dials.
- **R6.** On a phone (below 768 px) the calendar follows the phone artboard (short names, compact lanes, the Group column narrowed with full names on hover and focus) without sideways page scroll; a calendar box that scrolls on its own would be acceptable if needed.
- **R7.** While amounts are hidden, no amount appears in any title, aria-label or text.
- **R8.** The Transactions page and List do not change.

Decided while planning (each can be vetoed):
- **P1.** The engine gives the calendar its periods through an optional `EngineSnapshot.rangeShown` and a new `EngineResult.in_range` map rather than a new `BudgetView` field, so the hand-written `BudgetView` literals in the specs stay valid.
- **P2.** The store sets `rangeShown` to the month grid only while Calendar shows (`showsMonth`), so List and Dials compute exactly what they computed before.
- **P3.** The "% so far" of a running period is what is spent so far divided by what is allotted, added to the gauge numbers in `src/budgets/gauge.ts` as `fullnessSoFar` beside `fullness`.
- **P4.** A period's colour is its gauge tone, which the engine's verdict by the end decides, so a running period that will end over its limit already shows the over colour.
- **P5.** In the calendar the over tone takes the red the gauge gives the part past the limit (`GAUGE_COLOURS.overSpent` / `overBooked`), because a one-colour bar must tell "over" from "near the limit"; short is red, reached green, near the limit amber and the rest sky, as in the gauge.
- **P6.** A running period's stripes are its tone's strong colour over its light colour (the gauge's spent and booked shades), and a part still to come is a dashed grey outline on the card's background.
- **P7.** Percentages are written as the budget's page writes Fullness ("96 %", with "≥ " or "≤ " before a bound), through `fullnessText`, which moves from `BudgetView.vue` into `gaugeModel.ts`.
- **P8.** The dashed part still to come shows "≈ N %" only when its gauge draws something booked for later; a period that has not started and has nothing booked carries no label.
- **P9.** A piece carries its label only in the week where its part ends, and a one-day piece shows its label from `md` up only (its title still names it), so a daily budget does not crowd a phone.
- **P10.** A listed budget is a dial below the calendar when its shown period is an envelope's (flow `nothing`) or has no end; when it has no shown period, it is a dial only if it has at least one period in the month and every one of them is such a period (preflight F1). Every other listed budget is a lane, even with no period in the month.
- **P11.** The calendar's month buttons step the date shown by one month the way List's "+1 month" does (`stepDate`, keeping the day of the month) and go through the page's `show()`, so `?date=`, the "Showing …" banner and Back to today behave as in List.
- **P12.** Today, beside the month buttons, shows today and is disabled while today shows.
- **P13.** In Calendar the month bar (previous month, the month's name, next month, Today) replaces List's week and month step buttons and date field; Dials keeps List's date row. *(Note 24 Nov, Task 4 fix round: the legend is not in the month bar; `BudgetsCalendar` draws it above the weekday header.)*
- **P14.** Sort by fullness and Reorder are List tools and are hidden in Calendar and Dials, and the switch is hidden while reordering.
- **P15.** The Archived budgets section, and on another date the two collapsed lines, stay below the content in every view, drawn with List's rows.
- **P16.** The calendar's weeks start on Monday, as in the mock-up; a month's first day reads with its month ("1 Nov", through the date settings), and today reads "14 · today" on a PC and as a bold number on a phone.
- **P17.** No short names are stored, so on a phone the Group and Budget columns cut the full name with an ellipsis.
- **P18.** A group cell and a budget-name cell carry the full name as their `title` for hover, and show it in full over their neighbours while focused (`tabindex="-1"`: a tap or a click focuses them, Tab skips them), so the tab order holds only the period links, whose labels name the budget and the period. *(Note 24 Nov, Task 4 fix round, manager's ruling: only the group cell is so. The budget-name cell is a link to the budget's page (a Tab stop, aria-label naming the budget), so a lane with no period in the month still opens its budget; its full name still shows on hover and focus.)*
- **P19.** The calendar has no box of its own that scrolls sideways: its day columns shrink (`minmax(0, 1fr)`) to fit 390 px. A box that scrolled would also unpin the weekday header, because the page scrolls inside `<main>`.
- **P20.** The weekday header is pinned through `usePinnedHeader`, so a link reached with Tab is not left under it.
- **P21.** The group cell is tinted with its group's colour the way List's group blocks are (`groupTints`), in one `GroupCell` component that Calendar and Dials share; the budgets in no group get an empty cell named "No group" for screen readers.
- **P22.** A dial tile shows the row-size dial (no new gauge size, so List's dial look is untouched), the budget's name, and its verdict in the move dialog's short words (`verdictParts(…, 'side')`: "120.00€ left", "holds 640.00€") in its tone.
- **P23.** An envelope's tile draws its gauge as it comes (the bare track, since an envelope's gauge has no fill), and a budget with no period on the date shows an empty dial-sized space and List's own words ("Starts 1 Dec", "Not counting on 14 Nov").
- **P24.** The dials below the calendar sit under a small heading, "Budgets with no period", in page order; in Dials, envelopes and piles sit in their own groups like every other budget.
- **P25.** The legend reads "under 80 %", "80 % or more", "over or short", "target reached", "so far" and "still to come", where 80 is the device's first warning threshold.
- **P26.** A period's hover text and aria-label are "<budget> · <period>: <gauge label>", with "N % so far; " before the gauge label while it runs, "not started" (followed by "; <gauge label>" only when something is booked) before it starts, and "(expected payday; moves when the salary arrives)" after the period's dates when they hang on a salary.
- **P27.** Clicking a period opens its budget's page on the period's first day, or with no date when the period holds today.
- **P28.** The device keeps the view under the settings key `budgets.pageView`.
- **P29.** `BudgetRow`'s link and its no-period words move into `budgetsPage.ts` (`budgetRoute`, `noPeriodText`), so the tile, the calendar and the row share them.

## File map

| File | Task | What |
|---|---|---|
| `src/budgets/monthGrid.ts` (new) | 1 | The Monday-first weeks covering a month |
| `src/budgets/engine.ts` | 1 | `rangeShown` in, `in_range` out; the horizon reaches the range |
| `src/stores/budgets.ts` | 1 | `showsMonth`, `monthPeriods` |
| `src/stores/layout-types.ts`, `src/stores/layout.ts` | 2, 4 | `budgetsPageView`, `setBudgetsPageView` |
| `src/components/budgets/budgetsPage.ts`, `BudgetRow.vue` | 2 | `budgetRoute`, `noPeriodText` moved out of the row |
| `src/components/budgets/GroupCell.vue` (new) | 2 | A group's name on the left edge, tinted |
| `src/components/budgets/BudgetDialTile.vue` (new) | 2 | One budget as a dial with its name and verdict |
| `src/components/budgets/BudgetsDials.vue` (new) | 2 | Dials: groups of tiles |
| `src/views/BudgetsView.vue` | 2, 4 | The switch; Dials; Calendar and the month bar |
| `src/budgets/gauge.ts`, `src/components/budgets/gaugeModel.ts`, `src/views/BudgetView.vue` | 3 | `fullnessSoFar`; `fullnessText` moved from the budget's page |
| `src/components/budgets/calendarModel.ts` (new) | 3 | Periods → coloured, labelled pieces per week; lanes and dials; legend; month names |
| `src/components/budgets/BudgetsCalendar.vue` (new) | 4 | The calendar, its legend and the dials below it |
| `docs/plans/2026-11-10-budgets-design.md`, `TASKS.md` | 4 | The views in §10.1 and §10.6; the backlog line |

---

### Task 1: The engine works out every period of the month shown

**Files:**
- Create: `src/budgets/monthGrid.ts`, `src/budgets/__tests__/monthGrid.spec.ts`
- Modify: `src/budgets/engine.ts` (`EngineSnapshot`, `EngineResult`, `horizonOf` at 448, `viewsOf` at 1072, `createBudgetEngine().compute` at 1314), `src/stores/budgets.ts` (`snapshotNow` at 520, the recompute watch at 793, the returned object)
- Test: `src/budgets/__tests__/engine.spec.ts`, `src/stores/__tests__/budgets.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  // src/budgets/monthGrid.ts
  export interface MonthGrid {
    month: string // 'YYYY-MM'
    from: string // the Monday on or before the 1st
    to: string // the Sunday on or after the last day
    weeks: string[][] // Monday to Sunday, 7 days each, every week holding a day of the month
  }
  export function monthGrid(day: string): MonthGrid

  // src/budgets/engine.ts
  interface EngineSnapshot { /* … */ rangeShown?: { from: string; to: string } | null }
  interface EngineResult {
    /* … */
    /** Per live budget, its periods overlapping `rangeShown`, oldest first: the same objects as `shown` and `history`. Empty without a range. */
    in_range: ReadonlyMap<ShortId, BudgetPeriodView[]>
  }

  // useBudgetsStore()
  showsMonth: Ref<boolean> // the Budgets page's calendar is open: the snapshot's rangeShown is monthGrid(shownDate)'s from–to
  monthPeriods(id: ShortId): BudgetPeriodView[] // result.in_range.get(id) ?? []
  ```

- [ ] **Step 1: Write the failing tests**
  - `monthGrid.spec.ts`:
    - "covers November 2026 in six Monday-first weeks": `monthGrid('2026-11-14')` → `month: '2026-11'`, `from: '2026-10-26'`, `to: '2026-12-06'`, 6 weeks, `weeks[0]` is `['2026-10-26', …, '2026-11-01']`.
    - "February 2027 starts on a Monday and fills four weeks": `monthGrid('2027-02-10')` → `from: '2027-02-01'`, `to: '2027-02-28'`, 4 weeks.
    - "a month ending on a Tuesday runs into April": `monthGrid('2026-03-31')` → `from: '2026-02-23'`, `to: '2026-04-05'`, 6 weeks.
  - `engine.spec.ts`, new `describe('in_range: the periods of the calendar shown')`:
    - "works out a weekly budget's periods over the range, past the shown period": the snapshot holds **only** a weekly budget (named period `week`, from `2026-10-01`), `shownDate: '2026-11-03'`, `rangeShown: { from: '2026-10-26', to: '2026-12-06' }`. Expect `in_range.get(weekly)!.map((p) => p.period.start)` to equal `['2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30']`, and the last one's `ledger.available` to be 700. Without a range, the horizon stops on 9 Nov, so this fails until `horizonOf` reaches the range.
    - "hands out the same objects as shown and history": with the `grouped()` fixture and NOVEMBER's transactions, `rangeShown` = November's grid. Food's in-range list contains `view(result, 'food').shown` by identity (`toBe`), and its October entry is `toBe(view(…).history[0])`.
    - "a period running past the range's last day has what List shows for it" (review I1): a weekly Groceries budget (50 EUR) sends its leftover to Max (monthly), Groceries spends on 3 and 17 Nov, today 24 Nov. Max's November in `in_range` on October's grid (`shownDate` 10 Oct) `toEqual`s List's shown period on 24 Nov, and Max's December on November's grid `toEqual`s List's on 10 Dec. With `rangeTo` only one more day, November's `available` is 780 instead of 900.
    - "a range leaves every view, group total, dropped move and count as it was" (review I2, M1). Only the ledger can feel a longer horizon, so the snapshot gives it work on every route:
      - the `grouped()` budgets and NOVEMBER's transactions;
      - Food keeps its leftover (`carry_over.leftover: OWN`);
      - Eating out carries its leftover to Max's money (`{ to: 'budget', budget_id: 'max' }`);
      - a weekly Groceries budget whose leftover goes to an envelope (`fund`: flow `nothing`, no limit, no period) and whose overspend goes to Max's month, with Groceries spends on 20 Oct, 3 Nov, 25 Nov and 9 Dec (the last two overspend their weeks);
      - `move('m1', 50, ['food', '2026-10-05'], ['eating_out', '2026-10-05'], '2026-10-05')`, two moves from Food into the envelope dated 20 Oct and 20 Nov (after each date shown, before its grid's last day), and one from before Food's start, which is dropped;
      - two Food spends tagged `max`, kept out of Food by Max's group.
      One engine computes it without and then with November's grid, and the same at `shownDate: '2026-10-10'` with October's grid. The range must add periods the run without it lacks: Max's December (November's grid) carries in 180, and Max's November (October's grid) 230, each with the 20 EUR a week past the run without the range overspent. Then `budgets` and `group_totals` are `toEqual`, `dropped_moves` is equal (`['m4']`), and `counts` is the same object (`toBe`). It fails when the range leaks into the ledger's `as_of`.
    - "no range, nothing in range": `compute({}).in_range.size` is 0.
  - `budgets.spec.ts`: "works out the month grid's periods while showsMonth is on". On the spec's own setup (today 14 Nov, Food monthly from 1 Oct), `monthPeriods(foodBudget)` is `[]` at first. After `store.showsMonth = true; await nextTick()`, the starts are `['2026-10-01', '2026-11-01', '2026-12-01']`. After `store.shownDate = '2026-12-10'`, they are `['2026-11-01', '2026-12-01', '2027-01-01']`. After `showsMonth = false`, the list is `[]` again.

- [ ] **Step 2: Run them and see them fail**
  Run: `npx vitest run src/budgets/__tests__/monthGrid.spec.ts src/budgets/__tests__/engine.spec.ts src/stores/__tests__/budgets.spec.ts`
  Expected: FAIL. The new module does not exist, and `in_range`, `showsMonth` and `monthPeriods` are undefined.

- [ ] **Step 3: Implement `monthGrid`, the engine's range and the store's switch**
  - `monthGrid`: plain date arithmetic on `YYYY-MM-DD` strings with `addDays` (`src/money/dates.ts`); the weekday from `Date.UTC`.
  - `horizonOf(spans, inputs, shownDate, moves, rangeTo: string | null)`: `rangeTo`, and the end of each budget's period holding it, count as more days the periods must reach (as the shown period's end does), so a period running past the range's last day gets every carry from other budgets' shorter periods (review I1). In `compute`, pass `s.rangeShown?.to ?? null`.
  - `viewsOf(…, rangeFrom: string | null, rangeTo: string | null)` returns `{ views, inRange }`. `inRange` holds, per budget, the `periods` it already builds that overlap the range: `start <= to && (end === null || end >= from)`. With no range it is an empty map. The memoized stages take the two strings, so an unchanged range hits. `groupTotals` and `result` take `.views`; `result` also takes `inRange` as `in_range`.
  - Store: `showsMonth = ref(false)`. `snapshotNow()` adds `rangeShown: showsMonth.value ? { from, to } of monthGrid(shownDate.value) : null`. Add `showsMonth` to the watch list that recomputes, beside `shownDate`. Return `showsMonth` and `monthPeriods`.

- [ ] **Step 4: Run them and see them pass**
  Same command. Expected: PASS.

- [ ] **Step 5: The gate, then commit** (no Look: this task changes no page; `showsMonth` stays off until Task 4 turns it on)
  ```bash
  git add src/budgets/monthGrid.ts src/budgets/__tests__/monthGrid.spec.ts src/budgets/engine.ts src/budgets/__tests__/engine.spec.ts src/stores/budgets.ts src/stores/__tests__/budgets.spec.ts
  git commit -m "feat(budgets): the engine works out every period of a range of days"
  ```

---

### Task 2: The view switch and Dials

**Files:**
- Create: `src/components/budgets/GroupCell.vue`, `src/components/budgets/BudgetDialTile.vue`, `src/components/budgets/BudgetsDials.vue`, `src/components/budgets/__tests__/BudgetsDials.spec.ts`
- Modify: `src/stores/layout-types.ts`, `src/stores/layout.ts`, `src/components/budgets/budgetsPage.ts`, `src/components/budgets/BudgetRow.vue` (`noPeriod` and `to`), `src/views/BudgetsView.vue` (the header at 657-719, the list's `v-if`)
- Test: `src/stores/__tests__/layout.spec.ts`, `src/components/budgets/__tests__/budgetsPage.spec.ts`, `src/views/__tests__/BudgetsView.spec.ts`

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces:
  ```ts
  // layout-types.ts
  export const BUDGETS_PAGE_VIEWS = ['list', 'dials'] as const // Task 4 inserts 'calendar' after 'list'
  export type BudgetsPageView = (typeof BUDGETS_PAGE_VIEWS)[number]
  export function isBudgetsPageView(value: unknown): value is BudgetsPageView
  LayoutKeys.budgetsPageView = settingsKey<BudgetsPageView>('budgets.pageView')
  // useLayoutStore()
  budgetsPageView: Ref<BudgetsPageView> // 'list' by default; hydrated
  setBudgetsPageView(value: BudgetsPageView): Promise<void> // persistOptimistic

  // budgetsPage.ts (moved out of BudgetRow, same output)
  export function budgetRoute(id: ShortId, date: string | null): RouteLocationRaw // { name: 'budget', params: { id }, query: date === null ? {} : { date } }
  export function noPeriodText(versions: readonly BudgetVersion[], date: string, today: string): string // 'Starts 1 Dec' | 'Not counting on 14 Nov'

  // GroupCell.vue: props { group: BudgetGroup | null }
  // BudgetDialTile.vue: props { row: PageRow; today: string; dateQuery: string | null }
  // BudgetsDials.vue: props { sections: PageSection[]; today: string; dateQuery: string | null }
  ```
- `GroupCell`: the group's name, `text-xs font-semibold`, cut with an ellipsis, tinted with `groupTints(group.colour)` as List's blocks are (`--tint-light` / `--tint-dark`), `title` = full name. It has `tabindex="-1"`, and while focused it widens over its neighbours to show the full name (`focus:` classes: `w-max`, `z-20`, the tint as background). With `group === null` it is empty, holding `<span class="sr-only">No group</span>`. It fills whatever grid area its parent gives it.
- `BudgetDialTile`: a `RouterLink` to `budgetRoute(budget.id, dateQuery)` with `data-budget-tile` and `data-budget-id`, styled like `BudgetRow`'s link (border, hover background, focus ring). Top to bottom:
  - `BudgetGauge look="dial" size="row"` when `row.view?.shown`, envelopes included (P23); otherwise an empty `size-12` span with `aria-hidden`.
  - The name: `data-budget-name`, one line cut with an ellipsis, `title` = full name.
  - `data-verdict`: `NoteParts` of `verdictParts(shown, today, layout.budgetThresholds, 'side')` in its `toneClass`. With no shown period, `noPeriodText(store.versionsOf(id), dateQuery ?? today, today)`.
- `BudgetsDials` (`data-dials`): one `<section data-dials-group :aria-label="group name or 'Budgets in no group'">` per section that has rows. Each section is a grid `grid-cols-[2.5rem_minmax(0,1fr)] md:grid-cols-[6rem_minmax(0,1fr)]`: on the left a `GroupCell` spanning the section's height, on the right the tiles in `grid grid-cols-2 gap-2 md:grid-cols-[repeat(auto-fill,minmax(9rem,1fr))]`.
- `BudgetsView`, the header: a `SelectButton` built like `TagsView.vue:546-563`, shown while `offering && !reordering`:
  - Options: `{ value: 'list', label: 'List', icon: 'pi pi-list' }` and `{ value: 'dials', label: 'Dials', icon: 'pi pi-gauge' }`.
  - Each option draws its icon and `<span class="sr-only md:not-sr-only">{{ label }}</span>`.
  - `:allow-empty="false"` and `aria-label="Show budgets as a list or dials (kept on this device)"` (Task 4 makes it "…as a list, a calendar or dials…").
  - On failure, an error `Message`: "Could not keep the view on this device. <reason>".
  - Sort by fullness and Reorder show only in List (P14).
  - In Dials, `<BudgetsDials :sections="drawn" :today="store.today" :date-query="dateQuery" />` stands in for List's lists. The date row, the banner, the Archived section and the two collapsed lines stay as they are.

- [ ] **Step 1: Write the failing tests**
  - `layout.spec.ts`: "keeps the Budgets page's view on this device". It defaults to `'list'`; `setBudgetsPageView('dials')` stores `'dials'` under `budgets.pageView`; `hydrate` reads it back; a stored `'table'` is ignored (default kept); a failing save reverts and rethrows. Follow the existing "keeps the budget gauge looks and thresholds on this device" test.
  - `budgetsPage.spec.ts`: "budgetRoute carries the date only off today" (`budgetRoute(x, null).query` is `{}`; `budgetRoute(x, '2026-10-15').query` is `{ date: '2026-10-15' }`). "noPeriodText says when a budget starts, else that it is not counting": a version from `2026-12-01` on today 14 Nov reads `Starts ${formatShortDate('2026-12-01', '2026-11-14')}`; versions from October on `2026-09-15` read `Not counting on ${formatShortDate('2026-09-15', '2026-11-14')}`.
  - `BudgetsDials.spec.ts` (harness; it mounts `BudgetsView` after `useLayoutStore().budgetsPageView = 'dials'`):
    - "every listed budget is a dial in its group, in the order List shows them": each `[data-dials-group]`, read as "aria-label: names of its `[data-budget-tile] [data-budget-name]`", equals what `BudgetsView.spec`'s `sections()` helper reads on the List of the same data (`['Personal: Work money', 'Household: Food, Eating out']`).
    - "a dial opens its budget's page on the date shown": on `/budgets?date=2026-10-15`, clicking Food's tile leads to `/budgets/<foodBudget>` with `query.date === '2026-10-15'`.
    - "an envelope sits in its group as a dial that says what it holds": an envelope created inline (`flow: 'nothing'`, `limit: null`, `period_id: null`, in Household). Its tile is in Household, its `[role="img"]` has `data-kind="envelope"`, and its `[data-verdict]` text starts with "holds".
    - "a budget that starts later says so": a budget created inline from `2026-12-01`. Its tile's `[data-verdict]` reads `Starts ${formatShortDate('2026-12-01', '2026-11-14')}`, and it has no `[role="img"]`.
    - "Hide amounts leaves no amount in the dials": with `hideAmounts = true`, `[data-dials]` text contains no "€", and no element inside has a `title` or `aria-label` containing "€".
    - "a phone shows two columns": the tiles' container has the class `grid-cols-2`.
  - `BudgetsView.spec.ts`:
    - "the view switch shows Dials, and this device keeps it": clicking the Dials option shows `[data-dials]` and no `[data-budget-list]`. `useLayoutStore().budgetsPageView` is `'dials'`, and `getSettingsRepository().get(LayoutKeys.budgetsPageView)` resolves to `'dials'`. Clicking List brings back `[data-budget-list]` with the same `rowNames()`.
    - "a view the device could not keep goes back and says so": with the settings repository's `set` rejecting once, List shows again, along with "Could not keep the view on this device."
    - "Sort by fullness and Reorder are List tools; Dials keeps the date row": in Dials, `button('Sort by fullness')` and `button('Reorder')` are null, and the "Date shown" group is present.
    - "the switch hides while reordering": after Reorder, the switch is gone.

- [ ] **Step 2: Run them and see them fail**
  Run: `npx vitest run src/stores/__tests__/layout.spec.ts src/components/budgets/__tests__/budgetsPage.spec.ts src/components/budgets/__tests__/BudgetsDials.spec.ts src/views/__tests__/BudgetsView.spec.ts`
  Expected: FAIL on the new tests only. The existing tests keep passing.

- [ ] **Step 3: Implement as the Interfaces block says**
  `BudgetRow` calls `budgetRoute` and `noPeriodText` in place of its own `to` and `noPeriod`.

- [ ] **Step 4: Run them and see them pass**
  Same command. Expected: PASS, including every BudgetsView test that was there before.

- [ ] **Step 5: Look** at Dials with the demo data at 390 and 1440 px, light and dark. Check:
  - every group's name runs down its left edge, tinted; a phone shows two tiles per row with no sideways scroll;
  - the envelope's tile shows the bare track and "holds …";
  - Tab reaches each tile, which shows its focus ring;
  - List looks exactly as before.

- [ ] **Step 6: The gate, then commit**
  ```bash
  git commit -m "feat(budgets): a List / Dials switch on the Budgets page, kept on the device"
  ```

---

### Task 3: The calendar model

**Files:**
- Create: `src/components/budgets/calendarModel.ts`, `src/components/budgets/__tests__/calendarModel.spec.ts`
- Modify: `src/budgets/gauge.ts`, `src/components/budgets/gaugeModel.ts`, `src/views/BudgetView.vue:354-359` (`fullnessText` moves out)
- Test: `src/budgets/__tests__/gauge.spec.ts`, `src/components/budgets/__tests__/gaugeModel.spec.ts`

**Interfaces:**
- Consumes: `BudgetPeriodView` (engine), `PageRow` / `PageSection` (`budgetsPage.ts`), `budgetRoute` (Task 2).
- Produces:
  ```ts
  // src/budgets/gauge.ts
  /** What is spent (received) so far over what is allotted; null when nothing is allotted or spent so far has no number. */
  export function fullnessSoFar(g: GaugeInput, spentSoFar: number | null): number | null
  // gaugeModel.ts
  interface GaugeModel { /* … */ fullnessSoFar: number | null } // fullnessSoFar(input, v.spent.value)
  /** '70 %'; with a bound ('≥ 61 %') when `total` is not exact and its relation is not ≈; null without a fraction. */
  export function fullnessText(fraction: number | null, total: Total): string | null

  // calendarModel.ts
  export type CalendarState = 'ended' | 'running' | 'upcoming' // end < today; start <= today <= end (or no end); start > today
  export interface CalendarContext { today: string; thresholds: readonly number[]; amountsShown: boolean }
  export interface CalendarPeriod {
    view: BudgetPeriodView
    state: CalendarState
    tone: GaugeTone // gaugeModel(view, today, thresholds).tone
    colours: { strong: string; light: string } // toneColours(tone)
    doneText: string | null // ended: fullnessText(fullness, by_end); running: fullnessText(fullnessSoFar, spent); upcoming: null
    byEndText: string | null // running or upcoming, when the gauge draws something booked (booked + overBooked > 0): '≈ 70 %', or the bound's own sign
    title: string // P26
    to: RouteLocationRaw // P27
  }
  export function toneColours(tone: GaugeTone): { strong: string; light: string } // P5
  export function calendarPeriod(budget: Budget, view: BudgetPeriodView, ctx: CalendarContext): CalendarPeriod
  export type PiecePart = 'ended' | 'so-far' | 'to-come'
  export interface CalendarPiece {
    period: CalendarPeriod
    part: PiecePart
    column: number // 0 = Monday
    span: number // days
    roundStart: boolean // the part starts the period, in this week
    roundEnd: boolean // the part ends the period, in this week
    label: { wide: string; narrow: string } | null // only where the part ends in this week (P9)
    labelOnPhone: boolean // span > 1
  }
  export function weekPieces(periods: readonly CalendarPeriod[], week: readonly string[], today: string): CalendarPiece[]
  export function isPile(row: PageRow, monthPeriods: readonly BudgetPeriodView[]): boolean // P10
  export interface CalendarLane { row: PageRow; periods: CalendarPeriod[] }
  export interface CalendarLaneGroup { group: BudgetGroup | null; lanes: CalendarLane[] }
  export function calendarLayout(
    sections: readonly PageSection[],
    monthPeriods: (id: ShortId) => readonly BudgetPeriodView[],
    ctx: CalendarContext,
  ): { groups: CalendarLaneGroup[]; piles: PageRow[] } // groups without a lane left out; piles in page order
  export function legendItems(thresholds: readonly number[]): { key: 'within' | 'warning' | 'over' | 'reached' | 'so-far' | 'to-come'; text: string }[]
  export function monthTitle(day: string, locale?: string): string // 'November 2026'
  export function monthName(day: string, locale?: string): string // 'November'
  ```
- How a period splits into parts. An ended period is one `ended` part over [start, end]. A running one is a `so-far` part over [start, today], plus a `to-come` part over [today + 1, end] when it ends after today. An upcoming one is a `to-come` part over [start, end]. A part with no end runs to the week's end, gets no `roundEnd` and no label.
- The labels:
  - `ended`: `{ wide: doneText, narrow: doneText }`.
  - `so-far`: `{ wide: \`${doneText} so far\`, narrow: \`${doneText}…\` }`.
  - `to-come`: `{ wide: byEndText, narrow: byEndText }`.
  - null whenever its text is null.
- `toneColours`: `over` → `{ strong: GAUGE_COLOURS.overSpent, light: GAUGE_COLOURS.overBooked }`; any other tone → `{ strong: GAUGE_COLOURS.spent[tone], light: GAUGE_COLOURS.booked[tone] }`.
- `monthTitle` / `monthName`: `Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' | undefined, timeZone: 'UTC' })` over `Date.UTC` of the day.

- [ ] **Step 1: Write the failing tests** (`periodView` from the logic fixtures; today `'2026-11-14'`, thresholds `[0.8, 1]`)
  - `gauge.spec.ts`: "fullness so far is what is spent so far of what is allotted": `fullnessSoFar(g(70, { available: 100 }), 25)` is 0.25. With `available: 0`, or with spent `null`, it is null.
  - `gaugeModel.spec.ts`: "fullnessText writes the share, with a bound only for ≥ and ≤":
    - 0.7 with `eurTotal(70)` gives `'70 %'`;
    - 0.61 with a total `{ exact: null, value: 61, relation: '≥', missing_rates: ['KZT'] }` gives `'≥ 61 %'`;
    - the same with relation `'≈'` gives `'61 %'`;
    - a null fraction gives null.
    `BudgetView.spec`'s Fullness tests keep passing on the moved function.
  - `calendarModel.spec.ts`:
    - "an ended period shows how full it ended, in its tone": take periods 2–8 Nov against `available: 100`.
      - `spent: 102.4` gives state `'ended'`, tone `'over'`, `colours.strong === GAUGE_COLOURS.overSpent` and `doneText === '102 %'`;
      - `spent: 87` gives tone `'warning'`;
      - `spent: 71` gives tone `'neutral'` and `colours.strong === GAUGE_COLOURS.spent.neutral`.
    - "a running period shows its share so far and, with something booked, by its end": 9–15 Nov, `spent: 25, booked: 45, available: 100` → `doneText '25 %'`, `byEndText '≈ 70 %'`; with `booked: 0`, `byEndText` is null.
    - "a bound by the end keeps its own sign, never "≈" before it": the same running period with `by_end` a bound of 70 gives `byEndText '≥ 70 %'` (and `'≤ 70 %'` for ≤): "≈ " goes before the text only when `fullnessText` wrote no bound (preflight F7).
    - "a bound and a missing rate show in the text and the title": `by_end` `{ exact: null, value: 61, relation: '≥', missing_rates: ['KZT'] }` on an ended period gives `doneText '≥ 61 %'`, and its title contains "at least 61 %" and "no KZT → EUR rate".
    - "titles name the budget, the period and the amounts, and no amount while hidden":
      - an ended period's title equals `` `Groceries · ${periodLabel(view.period, today)}: ${gaugeLabel(view, model, true)}` ``;
      - a running one's equals `` `Groceries · ${…}: 25 % so far; ${gaugeLabel(…)}` ``;
      - an upcoming one with nothing booked ends in `': not started'`;
      - with `amountsShown: false`, no title contains "€".
    - "a payday period says its dates are expected": `period.estimated: true` → the title contains "(expected payday; moves when the salary arrives)".
    - "a period opens on its first day, or on today's page while it runs": `to.query` is `{ date: '2026-11-02' }` for 2–8 Nov, and `{}` for 9–15 Nov.
    - "a period crossing weeks is cut per week and labelled where its part ends":
      - 1–31 Oct (ended), week 19–25 Oct: one piece, column 0, span 7, no rounding, no label.
      - The same period, week 26 Oct–1 Nov: column 0, span 6, `roundEnd` true, label `'… %'`.
      - 1–30 Nov (running), week 9–15 Nov: a `so-far` piece (column 0, span 6, `roundEnd` false, with its label), then a `to-come` piece (column 6, span 1, no label).
      - The same period, week 30 Nov–6 Dec: a `to-come` piece (column 0, span 1, `roundEnd` true, labelled when something is booked).
    - "a period ending today has nothing still to come": 8–14 Nov → in the week of 9–15 Nov, one `so-far` piece (column 0, span 6, `roundEnd` true, labelled); in the week of 2–8 Nov, one `so-far` piece (column 6, span 1, `roundStart` true, `roundEnd` false, no label) (preflight F8).
    - "a daily budget's one-day pieces keep their label off a phone": a 3 Nov period (start = end) gives `span 1`, `labelOnPhone: false`.
    - "every listed budget is a lane or a dial, exactly once". The sections hold:
      - a weekly budget (lane);
      - an envelope (`flow: 'nothing'`, dial);
      - a spending budget with no period (`period.end: null`, dial);
      - a trip that ended on 5 Nov (`shown: null`, one ended period in the month: lane);
      - a budget starting in March (`shown: null`, no period in the month: lane);
      - a group holding only the envelope.
      In `calendarLayout`, the lane names and pile names together equal the listed names, each once; piles keep page order; the envelope's group has no lane group.
    - "the legend follows the device's first threshold": `legendItems([0.75, 1]).map((i) => i.text)` equals `['under 75 %', '75 % or more', 'over or short', 'target reached', 'so far', 'still to come']`; `legendItems([0.825, 1])` starts `'under 82.5 %'`, `'82.5 % or more'`, written as `thresholdsText` writes it (preflight F6).
    - "months are named in full": `monthTitle('2026-11-14', 'en-GB') === 'November 2026'` and `monthName('2026-10-14', 'en-GB') === 'October'`.

- [ ] **Step 2: Run them and see them fail**
  Run: `npx vitest run src/budgets/__tests__/gauge.spec.ts src/components/budgets/__tests__/gaugeModel.spec.ts src/components/budgets/__tests__/calendarModel.spec.ts src/views/__tests__/BudgetView.spec.ts`
  Expected: FAIL. `fullnessSoFar`, `fullnessText` and the calendar module do not exist.

- [ ] **Step 3: Implement as the Interfaces block says**
  `BudgetView.vue`'s `fullnessText` computed becomes `fullnessText(numbers.value?.fullness ?? null, shown.value.by_end)`.

- [ ] **Step 4: Run them and see them pass**
  Same command. Expected: PASS.

- [ ] **Step 5: Look** at Demo Food's page at 1440 px, one screenshot: Fullness reads as before ("N %"). The calendar model itself draws nothing yet.

- [ ] **Step 6: The gate, then commit**
  ```bash
  git commit -m "feat(budgets): a calendar model over the engine's periods: pieces, tones, labels, titles"
  ```

---

### Task 4: Calendar

**Files:**
- Create: `src/components/budgets/BudgetsCalendar.vue`, `src/components/budgets/__tests__/BudgetsCalendar.spec.ts`
- Modify: `src/stores/layout-types.ts` (`BUDGETS_PAGE_VIEWS = ['list', 'calendar', 'dials']`), `src/views/BudgetsView.vue`, `docs/plans/2026-11-10-budgets-design.md` (§10.1, §10.6), `TASKS.md` (the budgets section, near "UX review fixes (18 Nov)"), this plan ("Calls made while building")
- Test: `src/views/__tests__/BudgetsView.spec.ts`, `src/stores/__tests__/layout.spec.ts` (`'calendar'` is now valid)

**Interfaces:**
- Consumes: `monthGrid`, `store.showsMonth`, `store.monthPeriods` (Task 1); `GroupCell`, `BudgetDialTile`, the switch (Task 2); `calendarLayout`, `weekPieces`, `legendItems`, `monthTitle`, `monthName` (Task 3).
- Produces: `BudgetsCalendar.vue`, props `{ sections: PageSection[]; today: string; shownDate: string }`.
- `BudgetsView`:
  - The switch gets `{ value: 'calendar', label: 'Calendar', icon: 'pi pi-calendar' }` between List and Dials, and its `aria-label` becomes "Show budgets as a list, a calendar or dials (kept on this device)".
  - `watch(() => layout.budgetsPageView === 'calendar', (on) => (store.showsMonth = on), { immediate: true })`, and `store.showsMonth = false` in `onBeforeUnmount`.
  - In Calendar, the "Date shown" row gives way to a month bar (`role="group"`, `aria-label="Month shown"`):
    - previous: a `Button` with `label` = `monthName(prev)` (hidden below `md`), `icon="pi pi-angle-left"` and `aria-label` = `` `Show ${monthTitle(prev)}` ``, where `prev = stepDate(store.shownDate, 'month', -1)`; it calls `show(prev)`;
    - an `<h2 data-month>` with `monthTitle(store.shownDate)`;
    - next: the same with `+1` and `pi pi-angle-right`;
    - `Button label="Today"`, outlined, secondary, small, `:disabled="showingToday"`, calling `show(store.today)`.
- `BudgetsCalendar` (`data-calendar`, `aria-label` = `` `Budgets in ${monthTitle(shownDate)}` ``):
  - **Legend** (`data-legend`) above the grid. One swatch per `legendItems(layout.budgetThresholds)`: `within` uses `toneColours('neutral').strong`, `warning` `'warning'`, `over` `'over'`, `reached` `'reached'`; `so-far` gets neutral stripes and `to-come` the dashed outline.
  - **Weekday header**: `sticky top-0 z-10 bg-(--p-card-background)`, pinned with `usePinnedHeader`. It shows "Group" and "Budget" from `md` up (empty below), then `WEEKDAY_NAMES` (`periodForm.ts`) from `md` up and their first letter below.
  - **One grid per week**: `role="group"`, `aria-label` = `` `Week of ${formatShortDate(monday, today)}` ``, `data-week="<monday>"`.
    - Columns `grid-cols-[2.5rem_3.25rem_repeat(7,minmax(0,1fr))] md:grid-cols-[6rem_9.5rem_repeat(7,minmax(0,1fr))]`. Rows: one day row, then one row per lane. The day row and the lanes are 1.125 rem high on a phone and 1.375 rem from `md`.
    - Day row: a day outside the month is faint on a grey band (`bg-gray-100 dark:bg-gray-800/60`). Today's column has a primary tint (`bg-(--p-primary-color)/10`) and `aria-current="date"` (P16).
    - A `GroupCell` spans each group's lanes.
    - Each lane's name cell (`data-lane-name`) holds `IconBadge inline` and the name, cut with an ellipsis, with `title` and focus as P18. The badge's icon and colour come from `budgetLook(budget, lookRule(row, store.versionsOf(budget.id)), tags.byId)`, as `BudgetRow` gets them.
    - Each piece is a `RouterLink` (`data-piece`, `data-part`, `data-tone`, `data-budget-id`) placed by `column` / `span`, filling the lane's height. Its `title` and `aria-label` are the period's title.
    - Bars: an `ended` bar is `bg-current` in `colours.strong`. A `so-far` bar is `colours.light` under stripes of `colours.strong` (`repeating-linear-gradient(135deg, currentColor 0 4px, transparent 4px 7px)`). A `to-come` bar is `border border-dashed border-gray-400 dark:border-gray-500` on the card's background. Corners are rounded only at `roundStart` / `roundEnd`.
    - Label (`data-piece-label`): after the bar, `whitespace-nowrap`, `text-[10px] md:text-xs`, in `toneText(tone)`, a readable shade of its tone (italic grey for `to-come`; it was `colours.strong` until the manager's ruling of 24 Nov, see Task 4's calls). It shows `narrow` below `md` and `wide` from `md` up, and is hidden below `md` when `!labelOnPhone`.
    - Lines: weeks are separated by `border-gray-400 dark:border-gray-500`, groups by `border-gray-300 dark:border-gray-600`, lanes by `border-gray-200 dark:border-gray-800`.
  - **Below the grid**, when `piles` is not empty: `<section data-piles aria-labelledby>` with `<h2>Budgets with no period</h2>` (small) and the piles as `BudgetDialTile`s in `flex flex-wrap gap-2`.

- [ ] **Step 1: Write the failing tests** (`BudgetsCalendar.spec.ts`, harness, `BudgetsView` mounted after `budgetsPageView = 'calendar'`; inline fixtures as named)
  - "shows the month of the date shown, week by week": `[data-week]` values equal `['2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30']`; `[data-month]` reads `monthTitle('2026-11-14')`; `h.store.showsMonth` is true.
  - "each budget is a lane in its group, in page order": in the first week, the lane names in order are `['Work money', 'Food', 'Eating out']`; the group cells read Personal and Household, and Household's spans two lanes (its `grid-row` style says `span 2`).
  - "Food's lane: October ended, November running, December to come": Food's `data-part`s per week are:

    | week | parts |
    |---|---|
    | 26 Oct | `['ended', 'so-far']` |
    | 9 Nov | `['so-far', 'to-come']` |
    | 30 Nov | `['to-come', 'to-come']` |

    The 9 Nov week's so-far label is the one with text, and no other week's so-far piece has a label.
  - "a period opens on its budget's page": clicking Food's October piece leads to `/budgets/<foodBudget>` with `query.date === '2026-10-01'`; clicking its piece in the 9 Nov week leads there with no `date`.
  - "month navigation and Today move the date shown": clicking the Button named "Show October 2026" sets `?date=2026-10-14`, shows the date banner, and makes the first `[data-week]` `'2026-09-28'`. "Today" brings back November with no `date`, and is disabled there.
  - "envelopes and budgets with no period are dials below, not lanes": with an envelope created inline, there is no `[data-lane-name]` with its name, and `[data-piles] [data-budget-tile]` holds it under "Budgets with no period".
  - "budgets not counting on the date shown are counted in the lines below, not drawn": on `?date=2026-09-15` (before every harness budget's start), no lane is drawn, and "3 budgets start after 15 Sep" shows below.
  - "Hide amounts leaves no amount in the calendar": with `hideAmounts = true` and the envelope inline, no text, `title` or `aria-label` inside `[data-calendar]` contains "€".
  - "leaving Calendar stops the month's work": after switching to List, `h.store.showsMonth` is false and `[data-budget-list]` shows; after unmounting from Calendar, it is false too.
  - `BudgetsView.spec.ts`: "the switch offers List, Calendar and Dials, each named": the three options' accessible names are List, Calendar and Dials.

- [ ] **Step 2: Run them and see them fail**
  Run: `npx vitest run src/components/budgets/__tests__/BudgetsCalendar.spec.ts src/views/__tests__/BudgetsView.spec.ts src/stores/__tests__/layout.spec.ts`
  Expected: FAIL on the new tests.

- [ ] **Step 3: Implement as the Interfaces block says**

- [ ] **Step 4: Run them and see them pass**
  Same command. Expected: PASS.

- [ ] **Step 5: Look** at Calendar with the demo data at 1440 and 390 px, light and dark, then with Hide amounts on. Check:
  - rows touch; each bar fills its lane; three line weights read as week > group > budget;
  - the weekday header stays on top while `<main>` scrolls;
  - at 390 px nothing scrolls sideways and the names are cut; a tap on a group cell shows its full name;
  - a period's hover text names it, with no amounts while they are hidden;
  - the trip's lane and the payday period look right;
  - the envelope sits below as a dial;
  - Today and the month buttons move the banner and the address.
  Compare against the dense mock-up's desktop and phone previews.

- [ ] **Step 6: Docs**
  - Design §10.1: a new bullet after "Sort by fullness", **Views** (24 Nov). It covers the switch and that the device keeps it; Calendar (lanes per budget, bars per period, what colour, stripes and dashes mean, the month that follows the date view, the dials below); and Dials. It links to this plan for the details.
  - Design §10.6: "The Budgets page's view (List, Calendar or Dials) is kept on the device from the page's own switch."
  - `TASKS.md`: one bullet under the budgets entries: "**Calendar and Dials views (24 Nov)**: on the `budgets-views` branch ([plan](docs/plans/2026-11-24-budgets-calendar-dials-plan.md)) …", naming what was built.
  - Fill "Calls made while building" below.
  - Grep `docs/`, `TASKS.md` and `src/` comments for "Sort by fullness" and "date to show" and correct any copy these views contradict.

- [ ] **Step 7: The gate, then commit**
  ```bash
  git commit -m "feat(budgets): a month calendar of every budget's periods, with its piles as dials"
  ```

---

## Calls made while building

(Each task adds its own here, one standalone sentence each, in the task's commit.)

Task 1:
- While a range is given, `in_range` holds an entry for every live budget, an empty list when none of its periods overlaps the range; without a range it holds no entry at all.
- The horizon test's text said the periods stop on 10 Nov without a range; it now says 9 Nov, since the shown week ends on 8 Nov and `horizonOf` adds one day (preflight F14).
- `tagEditImpact` computes with `rangeShown: null`, so an open calendar adds no periods to the two engine runs that compare histories (preflight F15); no test can tell the difference, since only the work done changes.
- The engine spec adds "keeps its result for a fresh but equal range", which fails when the range object, rather than its two days, reaches a memoized stage.
- The "no range, nothing in range" test also asks a snapshot holding a budget, so an engine that listed every budget with an empty list without a range would fail it.
- Fix round 1 (review I1): `horizonOf` also reaches the end of each budget's period holding the range's last day, since with `rangeTo` as only one more day a period running past the grid missed the carries of other budgets' shorter periods (Max's November on October's grid had 780 available where List has 900).
- Fix round 1 (review I2, M1): the guard test gets a fixture that reaches the ledger on every route (an envelope fed by a weekly leftover, moves into it between the date shown and the grid's last day, a weekly overspend landing in a monthly period both runs hold, a kept-out row, an own pile, a dropped move), and also compares `dropped_moves` and the identity of `counts`; it is renamed "a range leaves every view, group total, dropped move and count as it was".

Task 2:
- After "Add budget", the scroll to the new budget and its ring also find its tile in Dials: the scroll selector is `[data-budget-list] [data-budget-id], [data-dials] [data-budget-id]` and `BudgetsDials` takes an optional `justAdded` prop that rings that tile as List rings a row (preflight F11).
- The Dials Hide-amounts test creates an envelope inline, since an envelope's tile is the one whose verdict is an amount ("holds ≈ …"), and checks that no amount reaches text, `title` or `aria-label` (preflight F9).
- `BudgetsDials.spec` reads each `[data-dials-group]` with its own small reader, since `BudgetsView.spec`'s `sections()` is module-local (preflight F10).
- "a phone shows two columns" is named "uses two columns by default": it checks the class only, and the breakpoint is shown in the Look at 390 px (preflight F12).
- The `noPeriodText` test's "Not counting" case uses versions from 1 Aug (settings) and 1 Sep (ended) on 15 Sep, since versions starting in October on 15 Sep read "Starts 1 Oct", as the helper is the old `BudgetRow` rule moved unchanged.
- The Sort by fullness and Reorder test asserts `button(...)` throws, since the shared `button` helper throws on a missing button rather than returning null.
- The view switch sits first in the header's button group; the Sort by fullness and Reorder buttons leave it while Dials show, and the sort setting is kept for List.
- A group's name in `GroupCell` runs up the cell on a phone and across it from `md`, and a click or a tap on it widens it over its neighbours (it is not a Tab stop).

Task 3:
- `gaugeModel.ts` also exports `isBound(total)`, the one rule for "this total is a bound" (not exact, relation ≥ or ≤): `fullnessText` writes the sign by it and `calendarPeriod` puts "≈ " before `byEndText` exactly when it is false, since a `Total`'s relation is ≈, ≥ or ≤ and never "=" (preflight F7).
- `fullnessText`'s test also checks that an exact total writes no bound whatever its relation, so the "not exact" half of the rule has a test of its own.
- Every `GaugeModel` carries `fullnessSoFar`, an envelope's and one with no number by the end too, since the number does not depend on the fill.
- `BudgetView.vue`'s Fullness computed is renamed `shownFullness`, since the imported `fullnessText` takes its old name, and it stays null while no period is shown.
- In the 2–8 Nov week, the 8–14 Nov period's one-day piece has `roundStart` true, as the interface defines it (the part starts the period in this week), with `roundEnd` false and no label; the preflight's "roundStart false" read as a slip (preflight F8).
- A running period whose share so far has no number (nothing allotted, or spent so far without a rate) has no "N % so far; " in its title and no label on its so-far piece.
- A running period with no end gets a to-come part from tomorrow that runs to the end of each week, unrounded and unlabelled, while its so-far part is labelled in today's week.
- An upcoming period has "something booked" when its gauge draws something booked (booked + over-booked above 0), the same test `byEndText` uses, so its title adds the gauge's label exactly when its dashed part carries "≈ N %".
- Every listed budget whose shown period has no end becomes a dial below the calendar, not only envelopes and piles (preflight F16, accepted).
- `monthTitle` and `monthName` use the runtime's locale when none is given, as `formatShortDate` does; the date format setting orders days and months, which a month's name does not have.
- An envelope's period inside a lane (a budget that held an envelope for part of the month but is not a pile) reads "0 %" when ended and "0 % so far; An envelope holding …" while it runs, as the brief's `doneText` rule gives it, though the budget's page shows no Fullness for an envelope; left for Task 4 or the manager to decide.
- Fix round 1 (review, manager's ruling): an envelope's period inside a lane shows no percentage, ended or running, so its pieces carry no label and its `doneText` is null; its hover title reads as the budget's page reads an envelope ("An envelope holding …", the amount masked while Hide amounts is on), as the gauge's label already words it.
- The calendar spec's first red run failed on its missing module, so each rule of `calendarModel.ts`, `fullnessSoFar` and `fullnessText` was checked by a mutation that broke it: 35 mutations, every one failing a test on its assertion once the exact-total case was added, and every test of the calendar spec failing on at least one of them (the month names' UTC rule under `TZ=America/New_York`).

Task 4:
- Known limit (preflight F2, R3 kept): the lanes come from the page's sections for the date shown, so on another date a budget not counting then is counted in the collapsed lines below and gets no lane, even when one of its periods lies in the month; Review Focus 2 and the design's Views bullet say so. *(Lifted by MTKR-182, 12 Dec: a budget with a period in the month shown now gets a lane on another date too; GAUGE-14.14.)*
- A piece of a period whose dates hang on an expected payday looks derived (preflight F3): `DERIVED_CLASS` and `data-estimated` on its link, checked by "a period on an expected payday looks derived" with the title's payday note.
- A piece is a link with a pointer cursor, its bar outlined on hover (gray-900, gray-100 in dark) and the primary focus ring `BudgetRow` uses (preflight F4).
- The weekday header is a template ref with `data-pinned`, pinned by `usePinnedHeader` in `BudgetsCalendar`'s setup as on the Tags and Transactions pages (preflight F5); it is `aria-hidden`, since each week is a group named "Week of …" and each piece's title names its dates.
- Only the view is kept on the device (preflight F13): the design's Views bullet and TASKS.md's Budgets page line say the date never is, Pavel's quote in the date bullet stays as it was, and the HTML design twin (`2026-11-10-budgets-design.html`) is left unedited as a historic page whose markdown is the source of truth.
- `store.showsMonth` follows `layout.budgetsPageView === 'calendar'` through an immediate watch and is turned off before the page unmounts, so List, Dials and a budget's page compute without the month (Task 1's review); "leaving Calendar stops the month's work" fails with either line removed.
- `GroupCell` takes an optional `dense` prop that the calendar passes: little padding (`py-0.5`) and small corners, since `py-2` left a one-lane group's name about 2 px on a phone's 1.125 rem lane, and (the manager's ruling before review) the name written across on one line at every width, `text-[10px]` below `md`, cut with an ellipsis and whole on hover and on a tap, as the dense mock-up's phone preview writes "Pers.", where vertical names showed one or two letters; Dials keeps the tall cell and its vertical names on a phone.
- A lane's name cell has `px-0.5` and `gap-0.5` below `md`, so the 3.25 rem column shows a few letters beside the badge.
- A month's first day in the day row reads with its month ("1 Nov") through `formatShortDate(day, day)`, which never adds the year; today is bold in the primary colour, with " · today" from `md` up, and `aria-current="date"` sits on today's day cell while the tint is on its column.
- Each lane has a hairline at its top across the Budget and day columns, a group's first lane has the group's line across the Group column too, and each day column's band has a lane-weight line on its left (the group weight before Monday), as in the dense mock-up.
- The day row and the lanes share one height through `auto-rows-[1.125rem] md:auto-rows-[1.375rem]`, and each day's band spans `1 / span <lanes + 1>`, since `1 / -1` reaches only the explicit rows.
- The legend is a list named "Legend" above the weeks, and its so-far swatch is neutral stripes on the neutral light shade, drawn as a so-far bar is.
- The dials below are `w-36` tiles in a wrapping row under "Budgets with no period", passing `?date=` while another date shows, as Dials does.
- After "Add budget" in Calendar nothing scrolls or rings, since F11 covered Dials only and a budget's lane is drawn once per week.
- The test "the switch offers List, Calendar and Dials, each named" reads each option's `aria-label`, else its text, since `SelectButton` gives the options none and their text (an `sr-only` span below `md`) names them.
- The calendar spec also checks that the month bar replaces the date row and that Sort by fullness, Reorder and the List leave in Calendar, and adds "marks today in its week" and "has no dials below when every budget is a lane"; each of its tests failed first, and 16 mutations of `BudgetsCalendar.vue`, `BudgetsView.vue` and `GroupCell.vue` each failed a test on its assertion.
- A period's label is written in `toneText(tone)` (`calendarModel.ts`): sky-700, amber-700, red-700 (over and short) and green-800, with the 400 shades in dark, since the manager's ruling asks 4.5:1 and the verdict words' classes (`verdictParts`' `toneClass`) are the bar's own `GAUGE_COLOURS.spent` / `overSpent`, amber-500 measuring 2.13:1 on white; List's, Dials' and the budget's page's verdict words keep their colours (R8).
- The italic to-come label is `text-gray-600` (light) and `dark:text-gray-400`, since gray-500 fell under 4.5:1 on the out-of-month band.
- The label shades were measured in the browser (composited on a canvas over the card, the out-of-month band and today's tint): at least 4.57:1 in light (amber-700 on the grey band; green-700 measured 4.49 there, hence green-800) and 5.12:1 in dark.
