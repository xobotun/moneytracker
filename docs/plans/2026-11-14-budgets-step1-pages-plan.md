# Budgets phase 1, step 1, wave 3: the pages — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Draw what the budgets store gives: the Budgets page, a budget's page, the budget form with the rule editor, the period dialog, the Move and Spread dialogs, and Settings → Budgets, so Pavel can use budgets end to end over the in-memory data.

**Architecture:** P1 lays the ground alone: the routes and nav item, the device-local gauge settings, the shared pieces (gauges, the total display, the §7 scope pop-up, the archive choices, a budget picker), the few store getters the pages need, a component-test harness, and **shells** of every dialog another task owns (final props and emits, an empty body), so P2–P6 compile against them in parallel and each owner fills its own. P7 drives the merged app in a browser. Pages call store actions only; they never edit versions themselves.

**Status:** built on the `budgets` branch on 14 Nov 2026, with a browser pass (P7), a follow-up task after it, a final whole-branch review and its fix wave; the calls made while building are at the end, marked.

**Tech stack:** Vue 3 `<script setup>` + TypeScript, PrimeVue 4 (Aura), Tailwind v4, Pinia, Vitest + Vue Test Utils, the Playwright MCP browser (P7).

**Spec:** [2026-11-10-budgets-design.md](2026-11-10-budgets-design.md) §2 (anti-goals), §4.2, §5, §6.4, §7, §8, §9, §10, §11 (binding); Pavel's words on the UI in [the Q&A record](2026-11-10-budgets-decisions.md) §5.1, §5.2, §6.2–§6.4, §8.7–§8.9; the [step 1 plan](2026-11-14-budgets-step1-plan.md) (Global constraints, Calls made). The store's API: `src/stores/budgets.ts` (the source of truth); its report's sections "The store's public API", "What `shown` means per action" and "Refusals" live in the manager's untracked `.superpowers/sdd/2026-11-14-budgets-step1-plan/task-10-report.md` (in the `budgets` worktree), and the manager pastes them into each brief. The engine's: `src/budgets/engine.ts`, `gauge.ts`. Read the spec sections your task names, and the store's API, before starting.

## How this plan runs

- **Start:** after `budgets-store` (engine, store, demo seed) is reviewed and merged into `budgets`. Every worktree branches from `budgets` as it is then.
  ```bash
  cd /Users/pavel.maminov/work/playground/moneytracker
  git worktree add .claude/worktrees/budgets-<slug> -b budgets-<slug> budgets
  ln -s ../../../node_modules .claude/worktrees/budgets-<slug>/node_modules   # not for P7
  ```
  Slugs: P1 `pages-base`, P2 `pages-list`, P3 `pages-budget`, P4 `pages-form`, P5 `pages-period`, P6 `pages-moves`, P7 `pages-browser`.
- **Order:** P1 alone, merged. Then P2–P6 in parallel. Then P7 on `budgets` with all of them merged.
- **Ownership:** P2–P6 never edit `src/stores/budgets.ts`, `src/budgets/engine.ts`, `src/router/index.ts`, `src/stores/layout*.ts`, `src/views/SettingsView.vue`, the harness, `src/budgets/__tests__/fixtures.ts`, CLAUDE.md or docs, or a P1 component other than the shells they own (they run in parallel: a shared file conflicts at merge). A task that needs more from these writes it in its report; it may compute from the store's public lists in its own module meanwhile, and a builder it needs goes in its own spec.
- **The gate** before the manager merges a task: `npm run lint`, `npm run type-check -- --force`, `npm run test:unit -- --run`, `npm run build`, all green in the task's worktree (`--force`: the symlinked `node_modules` shares `vue-tsc`'s build info between worktrees). The manager runs it again on `budgets` after each merge.
- **Reports** list the checks run and their results ("not run" when one could not run), the TASKS.md lines the work completes (the manager edits TASKS.md), and any call made that is not in this plan.
- **Commits** end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Global Constraints

- **Clickable things look clickable.** Every action is a PrimeVue `Button` (`text` + `severity="secondary"` for low emphasis), never a bare icon or text with a click handler. Custom pickers need a visible hover state.
- **Icon buttons carry a text label where there is room:** `label="Edit"` plus `:pt="{ label: { class: 'hidden md:inline' } }"`, and an `aria-label` naming the target (`Edit Food`).
- **One phone width:** phone is below `md` (768 px); every class that tells phone from PC uses `md:`; never `sm:`/`lg:`/`xl:` for layout.
- **Derived values look derived:** `DERIVED_CLASS` (`src/components/derived.ts`) plus a `title` naming the source; typing over one makes it typed; a small reset button (on hover or focus) brings the derived value back.
- **Light and dark, touch and keyboard:** every colour class has its `dark:` pair (group tints via `groupTints`); everything a drag does, up/down Buttons do too; dialogs close with Escape and give the focus back.
- **Every amount goes through `MoneyText`** (or P1's `TotalText`, which uses it), so Hide amounts and the bound style hold. A missing rate shows as a bound naming the currency, never as a smaller number (design §2).
- **The date shown and Sort by fullness are view choices:** never in the settings table or localStorage (Pavel: "If that's a UI-only thing, don't make the device remember it"). The date shown lives in the URL (`?date=`) and in `store.shownDate`.
- **§7:** a save that changes anything kept per period opens `ChangeScopeDialog`; "all history" only after `rewrite history` is typed exactly. Names, colours and icons save without asking.
- **Refusals:** a store action rejects with a plain `Error` whose message is written for the user; show it as it is in a `Message` next to the action and keep the dialog open with what was typed.
- **Budget data lives in memory in step 1:** a reload loses it; Settings → "Add demo budgets" refills it (after "Add demo transactions").
- **Tests catch the bug:** behaviour through Vue Test Utils over the real store and engine (the harness below), not pixels. For a test written after its code: undo the code, see the assertion fail, restore. Never loosen an assertion.
- **Exact copy** where this plan quotes it; any other wording is the builder's (design §18).

## Review Focus

1. **A missing rate.** A KZT row with no rate makes the gauge show "≥ …" and "no KZT → EUR rate", never a smaller plain number. P1 `TotalText.spec.ts` "shows a bound and names the currency"; P3 "a row without a rate makes the total a bound naming KZT".
2. **No period at the date shown** (a budget that starts later, an archived one, a journey not begun). The row and the page say why, with no bar and no crash. P2 "a budget that starts after the date shown says when it starts"; P3 "a date before the budget's start says when it starts".
3. **An open-ended period** (no period, a journey with no end). "From the next period on", "This period only", "stop at the next" and "from the next period" are disabled with the reason. P1 `ChangeScopeDialog.spec.ts` and `ArchiveChoiceDialog.spec.ts` "…open-ended…".
4. **A refusal keeps the dialog open with what was typed.** P4 "refuses a rule that reaches itself and keeps the form"; P5 "shows the refusal for a period in use".
5. **Hide amounts on:** no amount leaks through a gauge's `aria-label` or a `title`. P1 `BudgetGauge.spec.ts` "names no amount while amounts are hidden".

## Component-test recipe (P1 builds it; every task uses it)

`src/components/budgets/__tests__/dbInitMock.ts` imports nothing at runtime: it exports `held` (the current repositories and a stub rate service) and `dbInit` (getters over `held` for every `@/db/init` function the stores call). The harness fills `held`. Each spec starts with:

```ts
vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)
let h: Harness
beforeEach(async () => { h = await setupHarness() })
afterEach(() => teardownHarness(h))
```

`setupHarness()` fakes `Date` at 14 Nov 2026 12:00 (local), shows dates day first ("1 Nov", "20 Dec 2025") and times on a 24-hour clock whatever the machine's locale (`setDateTimeDisplay`), makes a fresh Pinia, a migrated in-memory database (`newMigratedDb`), the real repositories, `setBudgetRepositories(createMemoryBudgetRepositories(() => new Date()))` and `ensureMany: vi.fn(async () => 0)`. It seeds accounts Wallet (EUR) and KZT card; categories Food › Restaurants, Salary (income); plain tag `work`; the period "Calendar month" from 2020-01-01; budgets **Food** (category Food, 700 EUR), **Eating out** (Restaurants, 200 EUR) and **Work money** (plain tag `work`, 150 EUR), all from 2026-10-01 on Calendar month; groups **Personal** (once, keep out of every group below: Work money) and **Household** (shared, shared: Food, Eating out), in one arrangement from 2026-10-01; November expenses 100, 200 and 130 EUR in Food (430); then `store.load()`. The faked clock is frozen, so the harness advances it 1 ms before each seeded write: the store's lists then follow the seed order (ties on `created_at_utc` would fall to random ids, and "It is used by Food, Eating out, Work money." would be flaky). `h.ids` holds `wallet`, `kztCard`, `food`, `restaurants`, `salary`, `work` (tags), `month`, `foodBudget`, `eatingOut`, `workMoney`, `personal`, `household`. A test that needs more (a work lunch, a KZT row, Travel, Furniture) adds it itself. `h.mount(component, { props, path })` mounts with PrimeVue (Aura), the Pinia and a memory router over the app's `routes`, attached to `document.body` (dialogs teleport). `h.expense(amount, category, day, over?)` adds a transaction through the transactions store. Builders for settings come from `src/budgets/__tests__/fixtures.ts`.

## File map

| Files | Task | Responsibility |
|---|---|---|
| `src/stores/budgets.ts`, `src/budgets/engine.ts` (+ specs) | P1 | The getters the pages need (below) |
| `src/router/index.ts`, `src/stores/layout*.ts`, `src/views/SettingsView.vue`, `src/components/budgets/BudgetSettingsSection.vue` | P1 | Routes, nav item, Settings → Budgets |
| `src/components/budgets/{gaugeModel,budgetLook,periodLabel,ruleText,thresholdsText}.ts` | P1 | Pure shared helpers |
| `src/components/budgets/{BudgetGauge,BudgetBar,BudgetDial,TotalText,ChangeScopeDialog,ArchiveChoiceDialog,BudgetSelect}.vue` | P1 | Shared components |
| shells: `src/views/BudgetsView.vue`, `BudgetView.vue`; `src/components/budgets/{BudgetEditDialog,RuleEditor,PeriodEditDialog,MoveDialog,SpreadDialog}.vue` | P1 → owners | Final props/emits, empty bodies |
| `src/views/BudgetsView.vue`, `src/budgets/arrangementEdits.ts`, `src/components/budgets/{budgetsPage.ts,BudgetRow.vue,GroupEditDialog.vue}` | P2 | The Budgets page |
| `src/views/BudgetView.vue`, `src/components/budgets/{budgetPage.ts,CountedRowItem.vue,MoveRowItem.vue,PeriodStartDialog.vue,CountInDialog.vue}`, `src/views/TagsView.vue` (`?open=`) | P3 | A budget's page |
| `src/components/budgets/{BudgetEditDialog.vue,RuleEditor.vue,ConditionPicker.vue,CarryOverFields.vue,budgetForm.ts,ruleTree.ts}` | P4 | The budget form and the rule editor |
| `src/components/budgets/{PeriodEditDialog.vue,periodForm.ts}` | P5 | The period dialog |
| `src/components/budgets/{MoveDialog.vue,SpreadDialog.vue,moveForm.ts,spreadForm.ts}` | P6 | Moves and spreading |
| fixes in the pages' files; `src/components/tags/TagEditDialog.vue` | P7 | The browser pass |

---

### Task P1: Routes, settings, shared pieces, store getters, shells

**Files:** as in the file map, plus tests `src/router/__tests__/index.spec.ts`, `src/stores/__tests__/layout.spec.ts`, `src/components/__tests__/navLinks.spec.ts` (its hard-coded route list gains `/budgets`), `src/stores/__tests__/budgets.spec.ts`, `src/budgets/__tests__/engine.spec.ts`, `src/components/budgets/__tests__/{dbInitMock.ts,harness.ts,gaugeModel,budgetLook,periodLabel,ruleText,thresholdsText,BudgetGauge,TotalText,ChangeScopeDialog,ArchiveChoiceDialog,BudgetSelect,BudgetSettingsSection}.spec.ts`.

**Interfaces**
- Consumes: the store (task-10 report); `gaugeNumbers`, `verdict`, `GaugeInput`, `Verdict` (`gauge.ts`); `effectiveLook`, `TagLook` (`src/tags/look.ts`); `ruleTagIds`, `ruleMatches`, `makeRuleContext` (`src/aggregation/rule.ts`); `countPart`, `countingDate`; `totalOf`; `isIncomeCategory` (`src/tags/income.ts`); `formatShortDate`; `MoneyText`, `IconBadge`, `persistOptimistic`/`hydrateRef` (layout store).
- Produces (later tasks use exactly these names):
  ```ts
  // engine.ts (addition)
  export interface RulePreview { transactions: number; total: Total }
  export function previewOf(s: EngineSnapshot, settings: BudgetSettings, range: PeriodRange, owner: ShortId | null): RulePreview
  // store additions (useBudgetsStore); each only if the reviewed store has no equivalent (then the manager renames it in later briefs)
  transactions: ComputedRef<Transaction[]>        // the live transactions as last read
  historyLength: Ref<number>                        // 12; a change recomputes
  preview(settings: BudgetSettings, range: PeriodRange, owner: ShortId | null): RulePreview
  // already in the reviewed store (Task 10 fix round), used as they are:
  //   setStart(id: ShortId, from: string): Promise<void>  — moves a budget's start earlier only; a later day is refused
  //   namedPeriodAt(periodId: ShortId, day: string): PeriodRange | null — the named period's own range, never a budget's cut one
  //   archive / unarchive refuse a period that does not hold today; periodIfUnarchived(id) defaults to today
  // layout-types.ts / layout.ts
  export const BUDGET_GAUGE_LOOKS = ['bar', 'dial'] as const; export type BudgetGaugeLook = (typeof BUDGET_GAUGE_LOOKS)[number]
  LayoutKeys.budgetListGauge = settingsKey<BudgetGaugeLook>('budgets.listGauge')   // default 'bar'
  LayoutKeys.budgetPageGauge = settingsKey<BudgetGaugeLook>('budgets.pageGauge')   // default 'dial'
  LayoutKeys.budgetThresholds = settingsKey<number[]>('budgets.thresholds')        // default [0.8, 1]
  export function isBudgetGaugeLook(v: unknown): v is BudgetGaugeLook
  export function isBudgetThresholds(v: unknown): v is number[] // 1–5 finite numbers, strictly ascending, each in [0.01, 10]
  layout: budgetListGauge, budgetPageGauge, budgetThresholds (refs); setBudgetListGauge, setBudgetPageGauge, setBudgetThresholds (optimistic)
  // gaugeModel.ts
  export function gaugeInputOf(v: BudgetPeriodView): GaugeInput // available: ledger.available, by_end: by_end.value, result: ledger.result, limit_kind / pace: settings
  export type GaugeTone = 'neutral' | 'warning' | 'over' | 'reached' | 'short'
  export interface GaugeModel {
    kind: 'limit' | 'envelope' | 'unknown' // envelope: flow 'nothing'; unknown: by_end.value null
    verdict: Verdict; tone: GaugeTone; numbers: GaugeNumbers; fullness: number | null
    spent: number; booked: number; overSpent: number; overBooked: number // fractions of the bar, sum ≤ 1
    limitAt: number | null; paceAt: number | null // fractions; null = not drawn
  }
  export function gaugeModel(v: BudgetPeriodView, today: string, thresholds: readonly number[]): GaugeModel
  // budgetLook.ts
  export const BUDGET_ICON: SetIcon // primeIcon('chart-pie')
  export interface BudgetLook extends TagLook { colourFrom: Tag | null; iconFrom: Tag | null } // the tag each comes from while derived
  export function budgetLook(budget: Pick<Budget, 'id' | 'colour' | 'icon'>, rule: RuleNode | null, byId: ReadonlyMap<ShortId, Tag>): BudgetLook
  // periodLabel.ts
  export function periodLabel(range: PeriodRange, today: string, locale?: string): string
  // ruleText.ts
  export interface RuleNames { tag(id: ShortId): { name: string; kind: TagKind; deleted: boolean } | null; account(id: ShortId): string | null; budget(id: ShortId): string | null }
  export function useRuleNames(): RuleNames // over the tags, accounts and budgets stores
  export function ruleSummary(rule: RuleNode, names: RuleNames): string
  // thresholdsText.ts
  export function thresholdsText(t: readonly number[]): string // [0.8, 1] → '80, 100'
  export function parseThresholds(text: string): number[] | { error: string }
  ```
  Components:
  - `TotalText` props `{ total: Total; currency: string; derived?: string | null }`: `exact` → `MoneyText` of it; else `value` → `MoneyText({ value, currency })` with `prefix = relation`; `value: null` → "no number"; `missing_rates` → a muted "no KZT → EUR rate" (as `BalanceDisplay`); `derived` → `DERIVED_CLASS` and `title = derived`.
  - `BudgetGauge` props `{ view: BudgetPeriodView; look: BudgetGaugeLook; today: string; size?: 'row' | 'page' }` draws `BudgetBar` or `BudgetDial` from `gaugeModel(view, today, layout.budgetThresholds)`. Root `role="img"`, `data-tone`, an `aria-label` with the fullness percentage and the verdict ("69 % of the limit, within"), amounts in it only while amounts are shown; when `by_end` is a bound (`relation` set or `missing_rates` not empty) it says so and names the currency ("at least 69 % of the limit, within; no KZT → EUR rate"), never a plain smaller percentage (design §2). Parts carry `data-part="spent|booked|over-spent|over-booked|limit|pace"`; booked is the lighter shade of spent; over parts red; `warning` amber; at least: `neutral` while the period runs (pace tick uncoloured), `reached` green, `short` red. Envelope and unknown draw no fill.
  - `ChangeScopeDialog` v-model `visible`, props `{ period: PeriodRange; what: string }`, emits `confirm: [scope: ChangeScope]`. Four radio choices naming their dates ("From this period on (from 1 Nov)", "From the next period on (from 1 Dec)", "This period only (1 Nov – 30 Nov)", "All history"), the first preselected; the two next-period ones disabled with "This period has no end, so there is no next period." when `period.end === null`. "All history" opens a second dialog whose confirm Button stays disabled until its field holds exactly `rewrite history`.
  - `ArchiveChoiceDialog` v-model `visible`, props `{ budget: Budget; mode: 'archive' | 'unarchive' }`, emits `done: []`. It always works on the period holding today, whatever date the page shows (the store refuses any other); a budget with no period holding today (it starts later) gets every choice disabled with "The budget does not count today.". Archive: `shown = store.periodsOf(id, today, today)[0]`; choices "Drop the current period" (only when `shown.start > store.versionsOf(id)[0].from`, otherwise disabled with the store's reason), "Keep the current period but stop counting" (today), "Count this period and stop at the next" (disabled when `shown.end === null`), the last preselected; calls `store.archive(id, choice, shown)`. Unarchive: `shown = store.periodIfUnarchived(id)`; "From the start of the current period" (preselected), "From today", "From the next period" (disabled when `shown.end === null`); calls `store.unarchive`. A refusal shows in the dialog.
    *Note, 18 Nov (UX fixes Z1 and its fixes):* it now emits `done: [undo: ArchiveUndo]`, what it changed, for the budget's page to offer Undo ("Budget archived", "Budget unarchived"). A budget with no period holding today gets no choices but one line instead: archiving says "It counts nothing from <tomorrow> on; what it counted stays." and stores the stop on tomorrow, one whose own start is after today says "It starts on <day>: there is nothing to stop yet." with Archive disabled, and unarchiving says "It counts again from <today>; the days it was archived stay uncounted."
  - `BudgetSelect` v-model `ShortId | null | undefined` (as built: `undefined` = nothing picked yet, showing the placeholder; `null` = Outside), props `{ inputId: string; exclude?: ShortId[]; outside?: boolean /* adds Outside as null */; placeholder?: string }`: a PrimeVue `Select` of the budgets with their look, in the Budgets page's order in effect today, archived ones last (ruled after the browser pass); archived ones (hidden ones too) only when selected, labelled "(archived)", so an edited move or carry toward one never shows a blank side; an excluded budget stays while it is the picked value.
  - `BudgetSettingsSection` (in SettingsView under a "Budgets" `Divider` after Money): Select "Gauges in lists" (Bars / Dials), Select "Gauge on a budget's page" (Dial / Bar), InputText "Warning thresholds" (percentages, saved on change through `parseThresholds`; an error keeps the stored value), each with the optimistic-save error `Message` as the other settings have.
  - Shells (props and emits final; body: the `Dialog` or `Card` with nothing in it):
    ```ts
    // BudgetsView.vue (P2), BudgetView.vue (P3): a Card with <PageTitle>Budgets</PageTitle>
    // BudgetEditDialog.vue (P4)
    defineProps<{ budget: Budget | null }>(); const visible = defineModel<boolean>('visible', { required: true }); defineEmits<{ saved: [id: ShortId] }>()
    // RuleEditor.vue (P4)
    const rule = defineModel<RuleNode>({ required: true }); defineProps<{ owner: ShortId | null; labelledby: string }>()
    // PeriodEditDialog.vue (P5)
    defineProps<{ period: BudgetPeriod | null }>(); visible; defineEmits<{ saved: [period: BudgetPeriod] }>()
    // MoveDialog.vue (P6): budgetId + day name the side a new move starts from
    defineProps<{ move: BudgetMove | null; budgetId: ShortId | null; day: string }>(); visible; defineEmits<{ saved: []; removed: [id: UUID] }>()
    // SpreadDialog.vue (P6)
    defineProps<{ budgetId: ShortId; row: CountedRow }>(); visible; defineEmits<{ saved: [] }>()
    ```
- Routes: `{ path: '/budgets', name: 'budgets', meta: { title: 'Budgets' } }` and `{ path: '/budgets/:id', name: 'budget', meta: { title: 'Budget' } }`, lazy like the others. Nav: `{ label: 'Budgets', icon: 'pi pi-chart-pie', route: '/budgets' }`, second, after Transactions.
- `previewOf`: every live transaction part whose counting date (by `settings.options.date`) lies in `range` (only up to today when `later_dated` is off), where `ruleMatches(settings.rule, t, part, day, ctx, owner)` holds and `countPart(...)` lists it with a sign ≠ 0. No groups, no overrides. `transactions` = distinct ids, `total` = `totalOf` in `settings.currency`.
- Gauge geometry: a = max(available, 0), s = max(spent, 0), e = max(by_end, 0); scale = max(a, e, s) (ruled during the build); at most: `spent` = min(s, a)/scale, `booked` = (min(e, a) − min(s, a))/scale, `overSpent` = (max(s, a) − a)/scale, `overBooked` = (max(e, a) − max(s, a))/scale; `limitAt` = a/scale when a > 0; `paceAt` = numbers.pace/scale, capped at 1. Scale 0 → every fraction 0. At least (ruled during the build): `spent` = s/scale and `booked` = max(e − s, 0)/scale, the fill going on past the target tick; no over parts and no red (beyond the target is good). Tone: at most `within` → neutral, `warning` → warning, `over` → over; at least `none` → neutral, `reached`, `short`.

- [ ] **Step 1: Write the failing store and engine tests** (`budgets.spec.ts`; in `engine.spec.ts` 'previewOf counts the parts the rule and flow list, before groups and overrides': a Food row forced out of Food still counts in Food's preview):
  - 'exposes the transactions as read': `store.transactions.length` equals the seeded count and grows after a create.
  - 'shows more history when asked': Food from 2025-09-01 with a row each month; `history.length` 12, then `store.historyLength = 24` → 14.
  - 'previews a draft rule over a period': Food's settings over Nov 1–30 → `{ transactions: 3, total.value: 430 }`; with the rule `ANY_TRANSACTION` and a Salary income of 3000 → the salary is not counted (earnings, sign 0).
- [ ] **Step 2: Run** `npx vitest run src/stores/__tests__/budgets.spec.ts src/budgets/__tests__/engine.spec.ts`: FAIL on the missing members.
- [ ] **Step 3: Implement** `previewOf` and the store members per the Interfaces block. Run: PASS. **Commit** `feat(budgets): store getters for the pages`.
- [ ] **Step 4: Write the failing settings, route and nav tests:**
  - router: 'has the Budgets page and a budget's page' (`/budgets` → name 'budgets'; `/budgets/abc` → 'budget', `params.id` 'abc').
  - layout.spec: 'keeps the budget gauge looks and thresholds on this device' (defaults 'bar' / 'dial' / [0.8, 1]; hydrating `[1, 0.8]` keeps the default; a set persists; a failed save reverts and rethrows).
  - navLinks.spec: the route list gains `/budgets`; 'lists Budgets right after Transactions'.
  - thresholdsText.spec: `parseThresholds('80, 100')` → `[0.8, 1]`; `'80 %,100%'` → same; `'100, 80'`, `''`, `'abc'`, `'0'` → `{ error }`; `thresholdsText([0.5, 0.8, 1])` → `'50, 80, 100'`.
  - BudgetSettingsSection.spec: 'saves the gauge looks and thresholds on this device' (Select → `layout.budgetListGauge` 'dial'; typing "50, 90" + change → `[0.5, 0.9]`); 'refuses thresholds out of order and keeps the stored ones' (error text shown, `[0.8, 1]` kept).
- [ ] **Step 5: Run** those files: FAIL. **Implement** the keys, validators, refs, setters, routes (shell views), nav item and section. Run: PASS. **Commit** `feat(budgets): routes, nav item and Settings → Budgets`.
- [ ] **Step 6: Write the failing shared-piece tests** (the harness first; it is test code, not under test):
  - gaugeModel.spec (views built with the fixtures; Nov 1–30, today '2026-11-14', thresholds [0.8, 1]): available 700, spent 430, booked 50 → `spent` 430/700, `booked` 50/700, `limitAt` 1, `paceAt` ≈ 326.67/700, tone 'neutral'; spent 600 + booked 50 → 'warning'; spent 650 + booked 100 → scale 750, `spent` 650/750, `booked` 50/750, `overBooked` 50/750, `limitAt` 700/750, tone 'over'; thresholds [0.5, 1] with 430 + 50 → 'warning'; at least, open, 95 % → 'neutral' with no over parts; at least closed at 650 of 700 → 'short'; `by_end.value` null → kind 'unknown', all fractions 0; flow 'nothing' → kind 'envelope'; open-ended period → `paceAt` null.
  - budgetLook.spec: 'takes the first tag's look while the budget sets none' (`colourFrom.id === food`, `iconFrom.id === food`); 'keeps the budget's own colour and icon' (both `From` null); 'a rule naming no tag gets BUDGET_ICON and a preset colour picked by the budget id' (the same id gives the same colour twice).
  - periodLabel.spec (locale 'en-GB', today '2026-11-14'): Nov 1–30 → '1 Nov – 30 Nov'; 2025-12-20 – 2026-01-05 → '20 Dec 2025 – 5 Jan'; one day → '30 Nov'; open-ended from 2026-03-01 → 'from 1 Mar'.
  - ruleText.spec: `ANY_TRANSACTION` → 'Any transaction'; all[Food] → 'Food'; all[Food, not #work] → 'Food, but not #work'; all[Food, any[account Wallet, budget Eating out]] → 'Food and (on Wallet or Eating out's rule)'; an empty `any` → 'Nothing'; a deleted tag → 'Old (deleted)'; an unknown id → 'an unknown tag'.
  - TotalText.spec: 'shows an exact total in full' (`formatMoney` text); 'shows a bound and names the currency' (contains '≥' and 'no KZT → EUR rate'; Review focus 1); 'shows no number but the currencies when nothing can be said'; 'looks derived with its source when told' (class `DERIVED_CLASS`, `title`); 'hides the value under Hide amounts'.
  - BudgetGauge.spec: 'draws spent, booked and the pace tick' (`[data-part=spent]` width '61.43%' etc.); 'turns amber past the first threshold and red past the limit' (`data-tone`); 'an at least budget shows no warning colour mid-period'; 'names no amount while amounts are hidden' (Review focus 5: the `aria-label` holds '%' and no digits of 430 or 700); 'says at least and names the currency without a rate' (a KZT row with no rate: the `aria-label` holds 'at least' and 'KZT'; Review focus 1); 'the dial draws the same parts' (`look: 'dial'` has every `data-part` the bar has).
  - BudgetSelect.spec (harness): 'lists the live budgets with their look'; 'shows an archived or hidden budget only while it is selected, labelled (archived)'; 'offers Outside as null when asked'; 'leaves out the excluded ones'.
  - ChangeScopeDialog.spec: 'preselects from this period on and emits it'; 'names the dates of each choice'; 'disables the next-period choices for an open-ended period' (Review focus 3); '"All history" asks for rewrite history, typed exactly' (confirm disabled for 'Rewrite history' and 'rewrite history ', enabled for 'rewrite history', emits 'all_history'); 'Cancel emits nothing'.
  - ArchiveChoiceDialog.spec (harness): 'archives with the chosen ending' (stop_next → `versionsOf(food)` ends with `{ from: '2026-12-01', settings: null }`); 'works on today's period while the page shows another' (`store.shownDate` '2026-12-14', stop_next still writes null from '2026-12-01'); 'does not offer dropping the first period' (a budget from 2026-11-05: that choice disabled); 'disables stopping at the next for a budget with no period' (Review focus 3); 'unarchives from the start of the current period'; 'shows the store's refusal and stays open'.
- [ ] **Step 7: Run** `npx vitest run src/components/budgets`: FAIL. **Implement** the helpers and components; create the shells. Run: PASS; then the gate.
- [ ] **Step 8: Commit** `feat(budgets): shared gauges, scope and archive dialogs, page shells`.

### Task P2: The Budgets page (§10.1)

**Files:** fill `src/views/BudgetsView.vue`; create `src/budgets/arrangementEdits.ts`, `src/components/budgets/budgetsPage.ts`, `BudgetRow.vue`, `GroupEditDialog.vue`; tests `src/budgets/__tests__/arrangementEdits.spec.ts`, `src/components/budgets/__tests__/budgetsPage.spec.ts`, `src/views/__tests__/BudgetsView.spec.ts`.

**Interfaces**
- Consumes: P1's `BudgetGauge`, `TotalText`, `ChangeScopeDialog`, `BudgetEditDialog` (shell), `budgetLook`, `periodLabel`, `gaugeModel`, harness; store: `load`, `loaded`, `error`, `today`, `shownDate`, `budgets`, `groups`, `arrangement`, `result.group_totals`, `view`, `versionsOf`, `namedPeriodAt`, `createGroup`, `updateGroup`, `arrange`, `unhide`; layout: `budgetListGauge`, `budgetThresholds`; `groupTints`, `usePointerDrag`, `IconBadge`, `IconPicker`, `ColourPicker`, `DateInput`, `PageTitle`.
- Produces:
  ```ts
  // src/budgets/arrangementEdits.ts
  export type ArrangementEdit =
    | { kind: 'add_group'; group_id: ShortId; index: number; inside: GroupInside; below: GroupBelow }
    | { kind: 'move_group'; group_id: ShortId; index: number }
    | { kind: 'set_switches'; group_id: ShortId; inside: GroupInside; below: GroupBelow }
    | { kind: 'end_group'; group_id: ShortId } // its budgets go to the top of `ungrouped`, in order; it leaves every keep_out list
    | { kind: 'move_budget'; budget_id: ShortId; group_id: ShortId | null; index: number } // null = ungrouped
  export function applyArrangementEdits(a: Arrangement, edits: readonly ArrangementEdit[]): Arrangement // an edit naming a group the version lacks is skipped; indexes clamp
  // src/components/budgets/budgetsPage.ts
  export interface PageRow { budget: Budget; view: BudgetView | undefined }
  export interface PageSection { group: BudgetGroup | null; arranged: ArrangedGroup | null; rows: PageRow[]; total: Total | null }
  export function pageSections(a: Arrangement, budgets: readonly Budget[], groups: readonly BudgetGroup[], view: (id: ShortId) => BudgetView | undefined, totals: ReadonlyMap<ShortId, Total | null>): PageSection[] // archived left out; budgets in no list last in ungrouped
  export function byFullness(rows: readonly PageRow[], today: string, thresholds: readonly number[]): PageRow[] // at most fullest first, then at least least reached first, then envelopes and rows with no number
  export function stepDate(day: string, unit: 'week' | 'month', step: 1 | -1): string // a month keeps the day, clamped to the month's end
  export function scopePeriod(rows: readonly PageRow[], shownDate: string, namedPeriodAt: (id: ShortId, day: string) => PeriodRange | null): PeriodRange // the named period most shown budgets use (ties: first in page order); none → the calendar month of shownDate
  // BudgetRow.vue: props { row: PageRow; look: BudgetGaugeLook; today: string; dateQuery: string | null; faint?: boolean }
  // GroupEditDialog.vue: props { group: BudgetGroup | null; inside: GroupInside; below: GroupBelow; groupsBelow: { id: ShortId; name: string }[] }, v-model visible,
  //   emits { save: [look: BudgetGroupInput, inside: GroupInside, below: GroupBelow]; end: [] }
  ```
- Page behaviour: on every entry `store.load()` (the store is fresh across navigation only that way; a rejection shows `store.error`), `historyLength = 12` and `shownDate = ?date` (a valid day) else `today`; changing it `router.replace`s `?date` (none when today). Title bar: date controls (−1 month, −1 week, a `DateInput`, +1 week, +1 month), "Sort by fullness" (`aria-pressed`, like Accounts' "Show by currency"), "Reorder", "Add budget". A banner while `shownDate !== today`: "Showing <day>" and "Back to today". Sections tinted as on Accounts; a group's `TotalText` under its header when `total !== null`, "of <sum of the members' available>" only in a `once` group. A row links to `/budgets/<id>` (plus `?date`); it shows the look (`budgetLook`, rule from `view.shown.settings`), name, `periodLabel` (an estimated period's label in `DERIVED_CLASS`, title "Expected payday; moves when the salary arrives"), the gauge, "spent / available" (`TotalText` / `MoneyText`) with "+<booked> later" when booked > 0; an envelope "Holds <available>"; no shown period: "Starts <day>" when its first version is later, else "Not counting on <day>". Empty state (no live budgets): one sentence ("A budget sets a limit for what a category, a tag or an account spends in a period.") and "Add your first budget". "Archived budgets (N)" collapsed at the bottom (faint rows, opening their pages; hidden ones left out), and at its end "Show hidden (N)" revealing them faint, each with "Unhide".
- Reorder mode: a local draft (`store.arrangement` copy + an `ArrangementEdit[]` + new groups' inputs under temporary ids). Drag by grip (`usePointerDrag`, native drag on fine pointers) and up/down Buttons; a budget's arrows run through the whole page, into the next group. "Add group" and a group's "Edit" open `GroupEditDialog`; a look change of an existing group saves at once (`updateGroup`); switches, moves and "End group" go to the draft. "Done" with edits: opens `ChangeScopeDialog` with `scopePeriod(...)` first (its Cancel leaves nothing behind); on confirm creates the new groups (`createGroup`), swaps their ids into the edits and keeps them on the draft (a retry after a refusal creates none twice), then `arrange(a => applyArrangementEdits(a, edits), scope, period)`; a refusal shows and the mode stays open. "Cancel" drops the draft. No edits: "Done" just leaves.

- [ ] **Step 1: Write the failing tests.**
  - arrangementEdits.spec: 'moves a budget between groups in every version it is applied to'; 'skips an edit naming a group the version lacks'; 'ending a group puts its budgets on top of ungrouped and drops it from keep-out lists'; 'adds a group at an index with its switches'; 'clamps an index past the end'.
  - budgetsPage.spec: 'follows the arrangement and puts unlisted budgets last'; 'leaves archived budgets out'; 'byFullness: at most fullest first, at least least reached first, envelopes last'; 'stepDate clamps 31 Jan + 1 month to 28 Feb'; 'scopePeriod takes the most used named period, else the calendar month'.
  - BudgetsView.spec (harness: Personal [Work money], Household [Food, Eating out]):
    - 'lists groups in priority order with their budgets' (section labels and row names in order; Food's row shows '430' and '700' amounts).
    - 'reads the store again on every entry' (a budget created through the repositories behind the store's back shows after a remount).
    - 'shows a group total only when its budgets share a period' (Household has one; with Eating out moved to a calendar-week period, none).
    - 'steps the date by a month and offers Back to today' (+1 month → `store.shownDate` '2026-12-14', URL `?date=2026-12-14`, banner shown; Back to today → today, no query).
    - 'a budget that starts after the date shown says when it starts' (a budget from 2026-12-01 at today: "Starts 1 Dec", no gauge; Review focus 2).
    - 'sorts by fullness until the page is left' (order changes; remount → group order again).
    - 'reorder: a budget moved to another group asks the scope and arranges this period only' (Done → choose This period only → `store.arrangements` gains the two versions; Dec back to the old arrangement).
    - 'reorder: Cancel leaves the arrangement as it was' (no new version; no group created).
    - 'reorder: a new group is created only on Done, where it was put'.
    - 'the up and down Buttons move a budget into the next group'.
    - 'shows the empty state and offers the first budget' (opens `BudgetEditDialog` with `budget: null`).
    - 'lists archived budgets collapsed with their count, and hidden ones behind Show hidden (N)'; 'Unhide brings a hidden budget back to the archived list'.
- [ ] **Step 2: Run** the three files: FAIL.
- [ ] **Step 3: Implement** the modules, `BudgetRow`, `GroupEditDialog` and the page.
- [ ] **Step 4: Run**: PASS; the gate.
- [ ] **Step 5: Commit** `feat(budgets): the Budgets page`.

### Task P3: A budget's page (§10.2, §11)

**Files:** fill `src/views/BudgetView.vue`; create `src/components/budgets/budgetPage.ts`, `CountedRowItem.vue`, `MoveRowItem.vue`, `PeriodStartDialog.vue`, `CountInDialog.vue`; modify `src/views/TagsView.vue` (`?open=<tag id>` opens that tag's dialog once loaded, then drops `open` from the query with `router.replace`, so a reload or a kind switch does not reopen it); tests `src/components/budgets/__tests__/budgetPage.spec.ts`, `src/views/__tests__/BudgetView.spec.ts`, `src/views/__tests__/TagsView.spec.ts` (+1).

**Interfaces**
- Consumes: P1's `BudgetGauge`, `TotalText`, `ArchiveChoiceDialog`, `BudgetEditDialog` / `MoveDialog` / `SpreadDialog` (shells), `budgetLook`, `periodLabel`, `gaugeModel`, `ruleSummary`, `useRuleNames`, harness; store: `load`, `loaded`, `error`, `today`, `shownDate`, `historyLength`, `view`, `versionsOf`, `periodsOf`, `budgets`, `groups`, `periods`, `moves`, `transactions`, `result.dropped_moves`, `budgetsUsing`, `force`, `removeMoves`, `restoreMoves`, `hide`, `unhide`, `startPeriod`; layout `budgetPageGauge`; `useDialogOpeners` + `TransactionDialog` (rows carry `li[data-id]` and `[data-row-button]`, as Transactions' rows do); `UndoToast` (10 seconds, as Transactions); `rowText` (`src/transactions/rowModel.ts`).
- Produces:
  ```ts
  // budgetPage.ts
  export type Why = { text: string; tagId?: ShortId } | null
  export function whyOf(row: CountedRow, t: Transaction, names: { group(id: ShortId): string; budget(id: ShortId): string }): Why
  //   reason forced_in → 'forced in'; forced_out → 'left out'; kept_out → 'kept out by <group>'; once → 'counted in <budget>';
  //   else by role: refund → 'refund'; refund_ignored → 'refund, not counted'; earnings_ignored → 'earnings, not counted' + tagId of the part's category;
  //   paid_back → 'paid back'; transfer_out → 'moved out'; spent_from → 'spent from it'; interest → 'interest'; interest_ignored → 'interest, not counted'; expense, earnings, transfer_in → null
  export interface MoveRow { move: BudgetMove; direction: 'in' | 'out' | 'within'; other: string; dropped: boolean } // other: '<budget>, <period label>' or 'Outside'
  export function movesOfPeriod(moves: readonly BudgetMove[], budgetId: ShortId, period: PeriodRange, label: (budgetId: ShortId, day: string) => string, dropped: ReadonlySet<UUID>): MoveRow[]
  export function countInCandidates(transactions: readonly Transaction[], view: BudgetView, date: CountingOptions['date']): Transaction[] // counting date in the shown period, no counted row here; newest first
  export interface SettingsChange { from: string; lines: string[] } // 'Limit 700 € → 800 €', 'Rule: Food, but not #work', 'Period: Calendar month → Payday month', 'Started', 'Archived', 'Unarchived'
  export function settingsChanges(versions: readonly BudgetVersion[], names: RuleNames, periodName: (id: ShortId) => string): SettingsChange[]
  // PeriodStartDialog.vue: props { budget: Budget; periodId: ShortId }, v-model visible, emits { done: [start: PeriodStart] } (as built: the page offers Undo)
  //   now / on a date (DateInput), then "<period name>: N budgets" (N = budgetsUsing(periodId).length) or "Only <budget>";
  //   a day before periodStartFloor needs "rewrite history" typed (final review); → startPeriod(periodId, null | budget.id, day, rewriteHistory)
  // CountInDialog.vue: props { budgetId: ShortId }, v-model visible: a searchable list of countInCandidates; picking one → force(budgetId, id, 'in')
  ```
- Page: on every entry (and when `:id` changes) `store.load()`, `historyLength = 12`, `shownDate = ?date` else today. **Today's period** is `store.periodIfUnarchived(id)` (for an unarchived budget the period holding today; an archived one has no shown period at today, so `view.shown` cannot say). While `shownDate` lies outside today's period (with none: while `shownDate !== today`), a banner names the shown period with "Back to today" (as on the Budgets page). Header: look, name, period label, rule summary. "Previous period" sets `shownDate` to `shown.period.start − 1 day`, "Next period" to `shown.period.end + 1` (hidden for an open-ended one); with no shown period: "Starts <day>" or "Not counting on <day>" and both Buttons stepping by `periodsOf`. The gauge (`budgetPageGauge`) with the §11 numbers beside it: spent so far, booked for later, by the end, available (limit + pile at start + moves in − out + carried in, each named), pace, left per day, last period (`previous`: available and by the end), fullness. A future period (start > today) shows the pile at start in `DERIVED_CLASS`, title "Projected: the periods before it end at their by-the-end amounts"; an estimated range "Expected payday; moves when the salary arrives". "Also counted in: Lisbon 2026 210 €, Eating out 160 €" and "Kept out by Personal: 45 €". Rows: the counted amount (the part's, for a split) with the sign, converted beside it when another currency, and `whyOf` (an `earnings, not counted` link Button to `/tags?kind=category&open=<id>`). Row actions: "Leave out of this budget" (`force(id, t, 'out')`); on a left-out row "Count it again" and on a forced-in one "Back to the rule" (`force(..., null)`); "Spread over periods…" on a counted row with sign 1 and a number. "Count a transaction in…" opens `CountInDialog`. The period's moves as `MoveRowItem`s ("50 € to Travel, 1 Dec – 31 Dec"; "could not land" for a dropped one) with "Edit" (MoveDialog) and "Remove" (`removeMoves`, then an `UndoToast` "Move removed" → `restoreMoves`); MoveDialog's `removed` shows the same toast. History: `view.history` rows (dates, limit, by the end, verdict: within / over / reached / short), the settings changes next to the period they started, a "Show 12 more" Button at the end raising `historyLength` by 12 while `history.length === historyLength`. Actions: Edit, Move money, Start a new period (when `period_id` is set), Archive / Unarchive (`ArchiveChoiceDialog`) **only while `shownDate` lies in today's period** (so Unarchive shows after "Drop the current period" too; hidden on a past or future one, where the banner's "Back to today" leads to them; the store refuses any other period), and on an archived one Hide / Unhide.

- [ ] **Step 1: Write the failing tests.**
  - budgetPage.spec: `whyOf` for each reason and role above; `movesOfPeriod` ('in from Outside', 'out to Travel', 'within for a spread', 'dropped'); `countInCandidates` leaves out counted rows and other periods; `settingsChanges` → `[{ from: '2026-10-01', lines: ['Started'] }, { from: '2026-11-01', lines: ['Limit 700 € → 800 €'] }]`.
  - BudgetView.spec (harness; route `/budgets/<food>`):
    - 'shows the shown period's numbers' (spent 430, available 700, left per day 15.88, pace 326.67).
    - 'steps to the next period, whose pile looks projected' (Next → `shownDate` '2026-12-01', label '1 Dec – 31 Dec', pile at start has `DERIVED_CLASS` and its title).
    - 'a date before the budget's start says when it starts' (`?date=2026-09-15` → "Starts 1 Oct"; Review focus 2).
    - 'lists counted rows with why' (Work lunch in Eating out: 'kept out by Personal'; a forced-in row 'forced in'; a REWE refund 'refund'; a Salary income tagged #work, on Work money's page (Food's rule never matches Salary), 'earnings, not counted' linking to `/tags?kind=category&open=<salary>`).
    - 'a split shows the part that counts' (a 140 EUR row split Food 60 / Office 80 → 60).
    - 'Leave out moves a row to left out, and Count it again restores it' (placement reason 'forced_out', then 'rule').
    - 'Count a transaction in… lists what this budget does not count and forces the picked one in'.
    - 'a row without a rate makes the total a bound naming KZT' (Review focus 1).
    - 'lists the period's moves; Remove offers Undo, and Undo brings the move back' (`store.moves` loses it, then has it).
    - 'tapping a row opens the transaction dialog' (URL `?edit=<id>`; Back closes it).
    - 'history lists 12 closed periods newest first, and Show 12 more shows the rest'.
    - 'shows each settings change next to the period it started'.
    - 'Start a new period asks the whole named period or only this budget' ('Calendar month: 3 budgets' → `startPeriod(month, null, today)`; 'Only Food' → `startPeriod(month, food, day)`).
    - 'an archived budget offers Unarchive and Hide; Hide then Unhide' (archived with "Drop the current period", so it has no shown period at today).
    - 'offers Archive only on today's period' (Next → no Archive Button, the banner shows; Back to today → Archive again).
    - 'reads the store again on every entry'.
  - TagsView.spec: 'opens the tag named by ?open=' (the dialog shows Salary; the URL keeps `kind` and no longer has `open`).
- [ ] **Step 2: Run** the files: FAIL.
- [ ] **Step 3: Implement** the module, the components, the page and the TagsView query.
- [ ] **Step 4: Run**: PASS; the gate.
- [ ] **Step 5: Commit** `feat(budgets): a budget's page`.

### Task P4: The budget form and the rule editor (§10.3, §10.4, §7)

**Files:** fill `src/components/budgets/BudgetEditDialog.vue`, `RuleEditor.vue`; create `ConditionPicker.vue`, `CarryOverFields.vue`, `budgetForm.ts`, `ruleTree.ts`; tests `src/components/budgets/__tests__/{budgetForm,ruleTree,RuleEditor,BudgetEditDialog}.spec.ts`.

**Interfaces**
- Consumes: P1's `ChangeScopeDialog`, `ArchiveChoiceDialog`, `BudgetSelect`, `PeriodEditDialog` (shell), `budgetLook`, `ruleSummary`, `useRuleNames`, harness; store: `budgets`, `budgetVersions`, `versionsOf`, `view`, `periodsOf`, `periods`, `groups`, `arrangement`, `shownDate`, `today`, `createBudget`, `updateBudget`, `changeSettings`, `arrange`, `createPeriod`, `setStart`, `namedPeriodAt`, `preview`; tags store (`tags`, `byId`), accounts store; `ANY_TRANSACTION`, `ruleCycle`, `ruleTagIds`; `parseAmountInput`, `amountInputText`; `sameValue`; `ColourPicker`, `IconPicker`, `CurrencyInput`, `DateInput`, `IconBadge`.
- Produces:
  ```ts
  // budgetForm.ts
  export const CALENDAR_MONTH: PeriodDefinition // { kind: 'months', every: 1, day: 1, anchor: '2020-01', weekend_shift: 'none', weekend: [6, 7], salary: null }
  export type PeriodChoice = { kind: 'named'; id: ShortId } | { kind: 'none' } | { kind: 'new_calendar_month' }
  export interface BudgetDraft {
    name: string; colour: string | null; icon: Icon | null // null = derived
    flow: CountedFlow; rule: RuleNode; into_accounts: ShortId[]
    limit_kind: 'at_most' | 'at_least' | null // null = derived from the flow
    limit: string; currency: string; period: PeriodChoice; group_id: ShortId | null; start: string
    options: CountingOptions; prorate_cut_short: boolean; pace: 'straight' | 'off'; carry_over: CarryOver
  }
  export function defaultLimitKind(flow: CountedFlow): 'at_most' | 'at_least' // at_most for spending and nothing
  export function newBudgetDraft(baseCurrency: string, calendarMonthId: ShortId | null, today: string): BudgetDraft
  export function draftFromBudget(budget: Budget, s: BudgetSettings, groupId: ShortId | null, start: string): BudgetDraft
  export interface BudgetDraftErrors { name?: string; limit?: string; into_accounts?: string; currency?: string; carry_over?: string }
  export function validateBudgetDraft(d: BudgetDraft): BudgetDraftErrors // name; a limit above 0 except for an envelope; Into accounts for transfers in; a target budget wherever 'another budget' is picked; a cap above 0; expiry periods ≥ 1
  export function settingsFromDraft(d: BudgetDraft, periodId: ShortId | null): BudgetSettings // limit null for an envelope
  export function settingsPatch(before: BudgetSettings, after: BudgetSettings): Partial<BudgetSettings> // top-level keys that differ (sameValue)
  export function placeInGroup(a: Arrangement, budgetId: ShortId, groupId: ShortId | null): Arrangement // out of every list, appended to the group's `budget_ids` (or `ungrouped`); a group the version lacks → `ungrouped`
  // ruleTree.ts: a path is child indexes from the root, an `all` block
  export type RulePath = readonly number[]
  export const MAX_DEPTH = 4 // the root is depth 1; deeper stored trees still render and edit
  export function nodeAt(root: RuleNode, path: RulePath): RuleNode | null
  export function addCondition(root: RuleNode, block: RulePath, node: RuleNode): RuleNode // replaces a lone 'everything'
  export function addBlock(root: RuleNode, block: RulePath): RuleNode // 'any' inside 'all', 'all' inside 'any'
  export function removeAt(root: RuleNode, path: RulePath): RuleNode // an emptied root becomes ANY_TRANSACTION
  export function toggleNot(root: RuleNode, path: RulePath): RuleNode
  // ConditionPicker.vue: v-model visible, props { owner: ShortId | null }, emits { pick: [node: RuleNode] }:
  //   one search over tags of every kind, accounts and budgets (archived as "(archived)"); a budget whose pick would make
  //   ruleCycle(owner, …) non-null is refused with the cycle named: "A budget's rule cannot count the budget itself: Food → Eating out → Food."
  ```
- RuleEditor: "Count transactions that match **all** of:" over the root's children; each condition a chip (`TagChip` look for tags, struck through when deleted) with a "when" / "not" `TwoStateToggle` (none on "Any transaction") and "Remove"; a block's toggle reads "any of" / "not any of" (or "all of" / "not all of"), over its own list, indented (`pl-3 md:pl-6` per level), with "Add condition", "Add block" (up to `MAX_DEPTH`) and "Remove". Under it the `ruleSummary` in `DERIVED_CLASS` (title "Worked out from the rule").
- The form, top to bottom: name; colour and icon (`budgetLook` while null: `DERIVED_CLASS`, title "From <tag>", a reset Button "Use <tag>'s look" once picked); what it counts (Spending / Income / Transfers into accounts / Nothing: an envelope); "Into accounts" (a `MultiSelect`, required) for transfers in; the `RuleEditor` (hidden for an envelope: "An envelope counts no transactions; money comes in by moves and carry-over."); under it the live count `store.preview(settingsFromDraft(d, null), range, budget?.id ?? null)` (the preview reads no `period_id`; `range` says where) in `DERIVED_CLASS`: "<n> transactions in this period, <TotalText>", where `range` is the named period at today (`namedPeriodAt`), the calendar month of today for "Calendar month (made on save)", or, for no period, from the start; the limit (`AmountInput`-like text field) with its suggestion Button "Use 630 €" (as built: from `store.suggest(settings, owner, definition?)` over the draft's rule, flow, currency and period, for a new budget too; the engine's `view.suggestion` is gone) (picking it types the value); the currency; the period (`Select` of live periods, "No period", and "Calendar month (made on save)" when none is named so; "New period…" and "Edit <name>…" open `PeriodEditDialog`, whose `saved` selects it); the group (`Select` of the groups in `store.arrangement` and "No group"). "More": carry-over (`CarryOverFields`: "the same for both" switch on by default; leftover and overspend each drop / own pile (cap: none / an amount / N × the limit; past the cap: drop / another budget) / another budget; expiry never / after N periods / at the end of each year; an at least budget says "Doing better" and "Falling short"); start date; at most / at least (`DERIVED_CLASS` while `limit_kind` is null, title "From what it counts", reset Button); counting options (date, refunds for spending, later-dated, amount side, interest for transfers in, prorating); pace (straight / off). Footer: Archive (existing, unarchived: `ArchiveChoiceDialog`), Cancel, Save.
- Saving a new budget: `createPeriod('Calendar month', CALENDAR_MONTH, today)` first when chosen; `createBudget({ name, colour, icon }, settings, start)`; a group → `arrange(a => placeInGroup(a, id, groupId), 'all_history', { start, end: null, cut_short: false, full_days: null, estimated: false })` (the budget did not exist before, so no past changes and no pop-up). Saving an existing one: a changed start first → `setStart(id, start)` (the store refuses a later day; the message shows and nothing else is written); then `updateBudget` for name, colour and icon; when `settingsPatch` is not empty or the group changed, one `ChangeScopeDialog` (period = `view(id).shown.period`, or the budget's first period when it has none at the date shown) and, with its scope, `changeSettings(id, s => ({ ...s, ...patch }), scope, period)` and, for a changed group, `arrange(a => placeInGroup(a, id, groupId), scope, period)`. An archived budget's settings fields are disabled ("Unarchive the budget to change its settings."). A refusal shows in the footer; the form stays open.

- [ ] **Step 1: Write the failing tests.**
  - budgetForm.spec: 'a simple budget needs only a name, a category and an amount' (`newBudgetDraft('EUR', month, '2026-11-14')` + name 'Food', rule all[Food], limit '700' → no errors; `settingsFromDraft` → spending, at_most, 700.00 EUR, Calendar month, defaults, carry drop/drop/never); 'the limit kind follows what it counts until set' (income → at_least; set at_most stays on a flow change); 'transfers into accounts needs Into accounts'; 'an envelope needs no limit and stores none'; 'draftFromBudget and settingsFromDraft round-trip'; 'settingsPatch lists only the changed keys'; 'placeInGroup moves a budget out of its old group into the new one'.
  - ruleTree.spec: 'the first condition replaces Any transaction'; 'removing the last condition brings Any transaction back'; 'toggles not on a nested condition'; 'adds any-of inside all-of and all-of inside any-of'; 'removes by path inside a block'.
  - RuleEditor.spec: 'picking a category replaces Any transaction'; 'a block nests with its own not'; 'refuses a budget whose rule names this one' (Eating out's rule names Food; picking Eating out for Food's rule → the cycle message, rule unchanged); 'a deleted tag shows struck through'.
  - BudgetEditDialog.spec (harness):
    - 'creates Food, 700 € a month, from a name, a category and an amount' (the new budget's first version from today, Calendar month).
    - 'makes Calendar month on save when no period has that name'.
    - 'colour and icon come from the rule's first tag until picked, and the reset brings them back'.
    - 'picking the suggestion types the limit' (field value '630', not derived).
    - 'shows the rule's summary and live count' ('3 transactions in this period' with 430).
    - 'saving only the name asks nothing' (no scope dialog; versions unchanged).
    - 'a changed limit asks the scope; this period only writes two versions' (versions [Oct 700, Nov 800, Dec 700]).
    - 'all history after typing rewrite history changes every version'.
    - 'refuses a rule that reaches itself and keeps the form' (the ConditionPicker refuses the direct pick, so: Food's form picks Eating out while that is allowed, then Eating out's rule is changed through the store to name Food, then Save → the store's refusal text shown, dialog still open with the rule; Review focus 4).
    - 'moves the start earlier, and shows the refusal for a later one' (`versionsOf(food)[0].from` '2026-09-01'; a later day leaves it and shows the store's message, and a limit changed in the same save is not written).
    - 'a group picked for a new budget places it there' (`store.arrangement` lists it in Household).
- [ ] **Step 2: Run** the four files: FAIL.
- [ ] **Step 3: Implement** the modules and components.
- [ ] **Step 4: Run**: PASS; the gate.
- [ ] **Step 5: Commit** `feat(budgets): the budget form and the rule editor`.

### Task P5: The period dialog (§6, §10.3)

**Files:** fill `src/components/budgets/PeriodEditDialog.vue`; create `src/components/budgets/periodForm.ts`; tests `src/components/budgets/__tests__/{periodForm,PeriodEditDialog}.spec.ts`.

**Interfaces**
- Consumes: P1's `ChangeScopeDialog`, `RuleEditor` (shell; the salary search's rule), harness; store: `periods`, `periodVersions`, `budgetsUsing`, `budgets`, `namedPeriodAt`, `shownDate`, `today`, `createPeriod`, `renamePeriod`, `changePeriod`, `archivePeriod`; tags store (journeys); `DateInput`; `ANY_TRANSACTION`.
- Produces:
  ```ts
  export type PeriodKind = PeriodDefinition['kind']
  export const PERIOD_KIND_LABELS: Record<PeriodKind, string> // 'Every N months', 'Calendar weeks', 'Weeks restarting on the 1st', 'Chains of 7 × N days', 'Every N days', 'Every N years', 'A date range', 'A journey's dates'
  export function defaultDefinition(kind: PeriodKind, today: string): PeriodDefinition
  //   months: every 1, day 1, anchor today's month, weekend_shift 'none', weekend [6, 7], salary null
  //   calendar_weeks: every 1, week_start 1, cut_at_month_end false, anchor today; week_chain: every 1, anchor today; days: every 10, anchor today
  //   years: every 1, month 1, day 1, anchor today's year; range: today … today + 29; journey: journey_id '' (must be picked)
  export function weekendShiftFor(day: number): 'none' | 'previous' // the derived default: none on the 1st, else the previous working day
  export const DEFAULT_SALARY: SalarySearch // { rule: ANY_TRANSACTION, days_before: 7, days_after: 7 }
  export function validatePeriod(name: string, d: PeriodDefinition): { name?: string; definition?: string }
  //   every ≥ 1; day 1–31; month 1–12; range end ≥ start; a journey picked; a salary rule with at least one condition
  //   ("Pick what the salary looks like: a category, a merchant or an account.")
  export function definitionChange(before: PeriodDefinition, after: PeriodDefinition): (d: PeriodDefinition) => PeriodDefinition // same kind: changed fields only; another kind: `after`
  ```
- Dialog: name; kind `Select`; the kind's fields (every N; day of the month with "a day past a month's end means its last day"; the weekend shift `Select` shown derived from `weekendShiftFor` until picked, with a small reset Button once picked that brings the derived one back; weekend days; "Start on: a fixed day / the salary" with the `RuleEditor` (owner null), days before and after; week start; cut at the month's end; anchor day; month and day; range dates; journey `Select` of journeys); for an existing period "Used by N budgets: Food, Eating out". Save: new → `createPeriod(name, d, today)`, emit `saved`; existing → `renamePeriod` when renamed (no pop-up); when the definition changed, `ChangeScopeDialog` with the named period's own range `namedPeriodAt(id, shownDate)`, never a budget's range from `periodsOf` (which a budget's start or own manual start cuts); with none, `{ start: shownDate, end: null }` → `changePeriod(id, definitionChange(before, d), scope, range)`, emit `saved`. Footer: Archive for an unarchived period (`archivePeriod(id, true)`), Unarchive for an archived one.

- [ ] **Step 1: Write the failing tests.**
  - periodForm.spec: 'defaults for each kind' (the values above, today '2026-11-14'); 'the weekend shift follows the day until picked'; 'refuses every 0, day 32, a range ending before it starts, no journey, an empty salary rule'; 'definitionChange keeps a later version's other fields' (a later version with day 25 keeps 25 when only `weekend` changed).
  - PeriodEditDialog.spec (harness): 'creates a payday period and emits it' (`kind: 'months'`, day 25, salary rule on Salary, set through RuleEditor's v-model, `findComponent(RuleEditor).vm.$emit('update:modelValue', …)`: in P5's worktree RuleEditor is P1's empty shell); 'the picked weekend shift resets to the derived one'; 'says how many budgets use the period' ('Used by 3 budgets: Food, Eating out, Work money'); 'renaming asks nothing'; 'a changed definition asks the scope and changes from the next period' (`periodVersions` gain '2026-12-01'); 'counts from the named period's start, not a budget's' (a budget started on 2026-11-14 on Calendar month: the pop-up names "from 1 Nov"); 'shows the refusal for a period in use and stays open' ("It is used by Food, Eating out, Work money."; Review focus 4); 'archives an unused period'.
- [ ] **Step 2: Run** the two files: FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run**: PASS; the gate.
- [ ] **Step 5: Commit** `feat(budgets): the period dialog`.

### Task P6: The Move and Spread dialogs (§9)

**Files:** fill `src/components/budgets/MoveDialog.vue`, `SpreadDialog.vue`; create `moveForm.ts`, `spreadForm.ts`; tests `src/components/budgets/__tests__/{moveForm,spreadForm,MoveDialog,SpreadDialog}.spec.ts`.

**Interfaces**
- Consumes: P1's `BudgetSelect`, `periodLabel`, `TotalText`, harness; store: `budgets`, `view`, `versionsOf`, `periodsOf`, `transactions`, `today`, `createMoves`, `updateMove`, `removeMoves`, `spread`; `spreadPlan`; `usualDecimals`; `parseAmountInput`, `amountInputText`; `addDays`.
- Produces:
  ```ts
  // moveForm.ts
  export interface MoveSide { budget_id: ShortId | null; day: string | null } // null budget = Outside; day: a day in the chosen period
  export interface MoveDraft { amount: string; from: MoveSide; to: MoveSide; note: string }
  export function newMoveDraft(budgetId: ShortId | null, day: string): MoveDraft // from: that budget's period holding `day` (Outside when null); to: unset
  export function draftFromMove(m: BudgetMove): MoveDraft
  export function moveCurrency(d: MoveDraft, currencyOf: (id: ShortId) => string | null): string | null // the giving budget's; the receiving one's when from Outside
  export function validateMove(d: MoveDraft, currencyOf: (id: ShortId) => string | null): { amount?: string; from?: string; to?: string }
  //   an amount above 0; a to side; not Outside on both sides; not the same budget and the same period
  export function moveInput(d: MoveDraft, currency: string, today: string, spreadOf: UUID | null): BudgetMoveInput // made_on today; Outside → null date
  export function periodOptions(periodsOf: (from: string, to: string) => PeriodRange[], day: string, today: string): { label: string; day: string }[] // 12 periods before and after `day`; as built, each named by `moveDayIn` (its middle day, or today for an open-ended one)
  // spreadForm.ts
  export function spreadPurchase(row: CountedRow): number | null // |converted|, null without a rate
  export function spreadPrefill(view: BudgetView, row: CountedRow): number[] // spreadPlan(purchase, room = shown.ledger.available − (by_end − purchase), settings.limit, usualDecimals(currency))
  export function spreadError(amounts: readonly number[], purchase: number, decimals: number): string | null // the shares must add up to the purchase in minor units: "The shares add up to 480.00 €, not 500.00 €."
  ```
- MoveDialog: amount (with the move's currency); From and To, each a `BudgetSelect` (`outside`) and, for a budget, a `Select` of `periodOptions`; a "Swap" Button; note. As built (ruled during the build): a new move's To side is not chosen until picked (never Outside by default), and saving needs both sides; each side is saved as the day `moveDayIn` names its period by (a period with an end by its middle day, an open-ended one by the day the move is made), whatever day the dialog opened on; an edited move keeps a closed period's saved day until another period is picked for that side. Save: new → `createMoves([moveInput(...)])`; existing → `updateMove(id, patch)` (its `spread_of` kept). "Remove" on an existing move: `removeMoves([id])`, emit `removed(id)` (the page shows Undo). An archived budget shows "(archived)"; a move toward it may be saved, and the page shows it as not landing.
- SpreadDialog: the purchase (description and amount), one row per period (`periodLabel` + amount field), prefilled with `spreadPrefill`; the first row is this period's own share. "Add a period" / "Remove the last period" change the count. Save: `spread(budgetId, transaction, amounts)` (the transaction from `store.transactions`). No rate → only the message "No KZT → EUR rate yet: the purchase cannot be spread."; no limit → "Spread needs a limit to fill the periods."

- [ ] **Step 1: Write the failing tests.**
  - moveForm.spec: 'starts from this budget's period'; 'refuses Outside on both sides, the same period, an amount of 0'; 'takes the giving currency, or the receiving one from Outside'; 'periodOptions lists 25 periods around the day, labelled'.
  - spreadForm.spec: '500 € in a 200 € month with nothing else spent → [200, 150, 150]'; 'an overspent month offers no room → [0, 166.66, 166.66, 166.68]' (as `spreadPlan` is built: the rest evenly over as few periods as the limit allows; `moves.spec` pins it); 'spreadError names both sums'; 'no rate → null purchase'.
  - MoveDialog.spec (harness, plus Travel 300 EUR): 'moves 50 € from Food's November to Travel's December' (one move, `from_date` in Nov, `to_date` in Dec, 50.00 EUR); 'a top-up from Outside is in the receiving currency'; 'edits a move'; 'Remove emits removed and the move is gone'.
  - SpreadDialog.spec (harness, Furniture 200 EUR a month, a 500 EUR sofa on 2026-11-10): 'prefills 200, 150, 150 with the periods' labels'; 'writes moves noted Spread: sofa' (two moves of 150.00 EUR, `spread_of` the sofa; Nov `ledger.available` 500); 'refuses shares that do not add up' (message shown, nothing written).
- [ ] **Step 2: Run** the four files: FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run**: PASS; the gate.
- [ ] **Step 5: Commit** `feat(budgets): the Move and Spread dialogs`.

### Task P7: The browser pass

**Files:** fixes in the files P1–P6 made or filled; `src/components/tags/TagEditDialog.vue` (+ its spec).

- [ ] **Step 1: The tag dialog's income switch.** Today `DERIVED_CLASS` and the `title` sit on the wrapper at `TagEditDialog.vue:670`, so the label "Income category" looks derived too. Write the failing test in `TagEditDialog.spec.ts`: 'only the income value looks derived, not its label' (with `is_income` null: the label `label[for=tag-is-income]` has no ancestor with `DERIVED_CLASS` inside the field; the switch and "Inherited: …" have it). Run: FAIL. Move the class and title to the switch and the "Inherited" text. Run: PASS. Commit `fix(tags): only the inherited income value looks derived`.
- [ ] **Step 2: Real install and server.** In the worktree (no symlink: wa-sqlite's wasm does not load through one): `npm ci`, then `npm run dev -- --port <free port> --strictPort --force`.
- [ ] **Step 3: Drive it** with the Playwright MCP browser: delete the `moneytracker` IndexedDB first; Settings → Add demo transactions, then Add demo budgets. Screenshots go to `.playwright-mcp/<name>.png`. At 390 × 844 and 1280 × 800, light and dark, check:
  - the Budgets page: groups Personal, Household, Trips with tints; rows with bars; Household's total; the date controls and banner; Sort by fullness; reorder (drag and arrows, a new group, Done → the scope pop-up); Add budget; archived and hidden sections;
  - Demo Food's page: the dial and numbers; previous and next periods (next one's pile faint); rows with why (Demo Eating out shows "kept out by Personal"); Leave out / Count it again; a row opens the transaction dialog; Move money and the move row's Undo; Spread over periods on a counted row; history; Start a new period; Archive's three choices; Hide / Unhide;
  - the budget form: a simple budget made from a name, a category and an amount; the rule editor with a nested block on a phone; More; a limit change through the pop-up and "rewrite history";
  - the period dialog for each kind; Settings → Budgets (dials in lists, a bar on the page, thresholds "50, 90" turning a row amber);
  - every icon Button's label hidden below `md` and shown above; no horizontal scroll at 390 px; Escape closes each dialog; Tab reaches every action.
- [ ] **Step 4: Fix** what it finds, each with a test where behaviour was wrong (layout-only fixes need none), inside the pages' files; anything outside them goes in the report.
- [ ] **Step 5: Run** the gate; stop the dev server. **Commit** `fix(budgets): browser pass on the pages`. Report the screenshots taken and the findings with their fixes.

---

## Calls made (for Pavel to veto)

Calls 1–28 were in the plan as written. Those marked *(ruled during the build)* were made after it, while the pages were built on 14 Nov: at the pre-flight check, by the coordinator after a task's report or review, in the follow-up task after the browser pass, or in the final whole-branch review; a marked sentence added to an older call is the part ruled then. *(Changed during the build)* says what a call replaced. *(Found during the build)* marks behaviour as built that a review noticed and nobody ruled on; "Left for Pavel's call" marks what waits for his decision. The engine's and the store's calls are in [the step 1 plan](2026-11-14-budgets-step1-plan.md).

1. The date shown on the Budgets page and on a budget's page lives in the page address (`?date=`), so Back returns to the date you were looking at, while opening Budgets from the navigation always shows today and nothing is stored on the device.
2. Opening a budget from its row keeps the date shown, so a row showing December opens that budget's December.
3. Tapping a transaction on a budget's page opens the transaction dialog right there, the same way the Transactions page does it, so the phone's Back button closes it and the N key opens a new expense on that page too.
4. A row on the Budgets page shows what is spent so far against what is available, with what is booked for later added as "+50 € later", while the bar and the warning colours go by the amount at the end of the period.
5. An envelope (a budget that counts nothing) shows "Holds 120 €" instead of a bar.
6. A group's total adds only like with like: it is shown when two or more of the group's active budgets that count something (no envelope) share the named period, its end, the currency, what they count and the kind of limit, and it counts each transaction part once. In a group that counts each transaction once it is set against the sum of what those budgets have available (their limits plus piles and moves), not their bare limits, so it matches the bars beside it; in a shared group it shows without that sum. *(Changed during the build: the plan showed a total whenever a group's budgets shared a period; the browser pass found totals that added an envelope's holdings or an income budget to spending budgets.)*
7. The reorder mode gathers every change and asks once, on Done, from which period they apply; "this period" there is the period most of the budgets on the page use, or the calendar month when none has a period, and the pop-up names its dates.
8. In the reorder mode a new group is created only when you press Done, so Cancel leaves nothing behind; a changed name, icon or colour of an existing group is saved at once, as on the Accounts page. *(ruled during the build)* Done asks from which period the changes apply before it creates any new group, so Cancel in that pop-up leaves nothing behind either, and a retry after a refusal creates no group twice.
9. Ending a group puts its budgets at the top of the budgets below the groups and removes it from any other group's "keep out of" list.
10. A new budget is placed in its group from the period holding today; when its start is set earlier than that period, saving first asks from which period its place in the group applies (from this period on by default; all history only after typing "rewrite history"), and the budget is created only once a choice is picked, so Cancel creates nothing. *(Changed during the build, final review: the plan placed a new budget in its group for all of its history without asking, on the view that nothing in the past changes; with an earlier start, its group can keep transactions out of other budgets' closed periods.)*
11. Saving a budget asks once from which period the changes apply, for every changed setting and a changed group together; a setting changed "from this period on" leaves the other settings of later versions as they were.
12. When no named period exists yet, a new budget offers "Calendar month" and creates it when the budget is saved.
13. An archived budget's settings cannot be edited in the form until it is unarchived; its name, colour and icon still can.
14. Archiving preselects "count this period and stop at the next", and unarchiving preselects "from the start of the current period".
15. Removing the last condition from a rule brings back "Any transaction" rather than leaving an empty rule that counts nothing.
16. The rule editor nests blocks up to four levels and alternates them, an "any of" block inside an "all of" one and the other way round; a deeper rule saved elsewhere still shows and can be edited.
17. The live count under the rule editor counts what the rule and the kind of counting list in the period holding today, before groups, keep-outs and forced transactions. *(ruled during the build)* Another budget's rule named in the draft is read as the engine applies it on each day, so the count agrees with the gauges. A new budget's live count covers the whole period holding today. *(Answered 18 Nov, UX fixes C2: a new budget now starts at the start of its period holding today, so its first gauge period is that whole period, and the count runs from the draft's start on, the same start as the gauge.)*
18. Warning thresholds are typed as percentages ("80, 100"), kept on the device as fractions in rising order, one to five of them; the first one turns a gauge amber.
19. A new "every N months" period starts on the 1st with no weekend shift, and choosing another day makes "the previous working day" the shift, shown as a derived value until you pick one. *(ruled during the build)* A picked weekend shift has a small reset Button that brings the derived one back.
20. A new "every N days" period is every 10 days from today, and a new date range runs 30 days from today.
21. A payday period's salary search must name at least one condition, since "any transaction" would start the month at the first purchase near payday.
22. A new move made from a budget's page starts from that budget's period on screen, and you pick where it goes; "Swap" turns it the other way.
23. The "earnings, not counted" link opens the Tags page with that category's dialog, so a wrong income flag can be fixed in one step.
24. A budget's page shows twelve past periods and a "Show 12 more" button below them rather than loading more while scrolling.
25. A transaction with no exchange rate yet cannot be spread over periods until its rate arrives.
26. The pages need three things the store does not have yet: the transactions it read, a history length that can grow, and a preview of a draft rule; the first pages task adds them.
27. Archive and Unarchive always act on the period that holds today: on a budget's page they are hidden while a past or future period is shown, and a "Back to today" button leads back to them; from the budget form they act on today's period whatever date was shown. *(ruled during the build)* For an archived budget the period holding today is the one it would have were it never archived, so Unarchive is offered after "Drop the current period" too. A budget with no period shows the same banner at any date other than today, while Archive stays offered there, because its one period holds today.
28. Both budget pages read the store again every time they are opened, so what changed elsewhere (a sync, a tag edit) shows at once.
29. The budget form moves a budget's start earlier before it saves anything else, so a start the store refuses saves nothing and the form stays open with what was typed. *(ruled during the build)*
30. A gauge's spoken label says "at least 69 %" and names the missing currency ("no KZT → EUR rate") when the amount by the end is a bound, never a plain smaller percentage, and it names no amount while amounts are hidden. *(ruled during the build)*
31. The budget picker (in the Move dialog and the carry-over fields) lists budgets in the Budgets page's order in effect today, whatever date a page shows, archived ones last. An archived or hidden budget, and an excluded one, appear only while one is the picked value, an archived one labelled "(archived)", so a move or a carry toward one never shows a blank side. "Nothing picked yet" and Outside are told apart: a new move's To side starts unpicked, never Outside, and the move cannot be saved until both sides are chosen. *(ruled during the build)*
32. Opening a category from a budget's page (the Tags page with `?open=`) opens its dialog once: the address drops `open` as the dialog opens, so a reload or a switch of kind does not open it again. *(ruled during the build)*
33. An "at least" gauge keeps filling past the target tick and never turns red, since going past the target is good; a bar's scale is the largest of what is available, the amount by the end and what is spent so far. *(ruled during the build)*
34. Dragging on the Budgets page does nothing outside the reorder mode. *(ruled during the build)*
35. The Budgets page offers its actions and date controls only once every list has been read, so a failed or unfinished read can never let a reorder write an arrangement over the stored ones. *(ruled during the build)*
36. A row on the Budgets page turns amber once its gauge passes the first warning threshold, as the design says, and stays amber past the limit, where its bar shows the part over in red; an "at least" budget's row never turns amber while its period runs. *(ruled during the build)*
37. The navigation marks Budgets as the current page on a budget's own page too, in the sidebar and in the top bar. *(ruled during the build)*
38. The settings history on a budget's page writes a limit change as amounts ("Limit 700 € → 800 €"), so Hide amounts hides them as well. *(ruled during the build)*
39. "Count a transaction in…" offers only transactions the budget can count, and the store refuses to force in one it never could (a transfer into a spending budget, anything into an envelope), since the override would count nothing. *(ruled during the build)*
40. A budget's page does not offer "Start a new period" on an archived budget, and its Allotted breakdown lists moves in, moves out and carried in only when they are not zero. *(found during the build)* Both are left for Pavel's call.
41. An open-ended period (a budget with no period, a journey not ended) holds only what has landed by the date shown: a move by its day on that side, a carry by its landing day. Shown at a date after today, what it holds looks derived, its source on hover, and a move dated after the date shown is listed faint with the day it lands ("lands 5 Dec"). *(ruled during the build)*
42. An envelope's page shows "Holds" with the pile at the start, moves in and out, carried in, and where its carry-over went ("Carried out to Food"); it has no gauge, no spending numbers, no limit line and no transactions section, and its Moves section shows even when empty ("No moves yet."). Its history rows read "Held 50 €" with the parts of that breakdown that are not zero, and no limit, amount by the end or verdict. *(ruled during the build)*
43. On the Budgets page, what a period cut short has available looks derived, its title naming the days it is prorated by ("Prorated: 17 of 30 days"). *(ruled during the build)*
44. An archived budget's page says so at the top: "Archived on 14 Nov", followed by "· Hidden" while it is hidden. *(ruled during the build)*
45. The period dialog's salary search is headed "The salary is the first transaction that matches", not with the budget form's "Count transactions that match". *(ruled during the build)*
46. An open-ended spending budget viewed at a past date leaves the moves that came later out of what is available, but its amount by the end still counts every row up to today, as every period's does. *(found during the build)* Left for Pavel's call.
    *Note, 13 Dec 2026:* decided, Pavel 2026-12-13: "I suppose we'll keep it as built for now. If I will feel we'll need to change the behaviour, I'll file a new ticket then. :)" The call stands as built (MTKR-132).
47. "Start a new period on a date" takes any day from the start of the period holding today on (the named period's own range, or the budget's own for "only this budget"); an earlier day would re-cut periods that have closed, so it is taken only after typing "rewrite history". A new start shows an Undo, and the action restarts the period the budget is on today, whatever period the page shows. *(ruled during the build)*
48. An amount names a missing rate ("no KZT → EUR rate", beside "≈" or a bound) exactly when it lacks one itself, on both pages and in group totals: what is available lacks one only through earlier periods feeding its pile and their conversions, never through the shown period's own spending, which the spent-so-far and by-the-end amounts name. *(ruled during the build)*
