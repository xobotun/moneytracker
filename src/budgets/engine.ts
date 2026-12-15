import { moneyToNumber } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import { EMPTY_COUNTS } from '@/db/repositories/budgets/counts'
import type { Account, BudgetCountValues, Tag, Transaction } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { countingDate, countPart, type AmountContext } from '@/aggregation/amounts'
import { makeRuleContext, ruleMatches, type RuleContext } from '@/aggregation/rule'
import { totalOf } from '@/aggregation/totals'
import type { CountedAmount, RuleNode, Total } from '@/aggregation/types'
import { addDays } from '@/money/dates'
import type { RateHistory } from '@/money/rateHistory'
import { RateTable } from '@/money/rates'
import { isIncomeCategory } from '@/tags/income'
import { happenedOn } from '@/transactions/rowModel'
import { budgetPeriodsBetween, budgetSpans, type BudgetSpan } from './budgetPeriods'
import { countValuesOf } from './counts'
import { groupsPolicy, placeInGroup } from './groupsPolicy'
import {
  daysBetween,
  earlySalaryStart,
  effectiveDefinitions,
  keptOffEarlySalary,
  followedStart,
  nearestPeriodStart,
  nextPeriodDay,
  periodsBetween,
  withoutManualStarts,
  type PeriodContext,
} from './periods'
import {
  computeLedger,
  type LedgerBudgetInput,
  type LedgerMove,
  type LedgerPeriod,
  type LedgerResult,
} from './piles'
import type { Placement, PolicyCandidate } from './policy'
import type { ArrangementVersionInput, FollowingVersion, VersionInput } from './repository'
import { suggestLimit } from './suggestions'
import type {
  Arrangement,
  ArrangementVersion,
  Budget,
  BudgetMove,
  BudgetOverride,
  BudgetPeriod,
  BudgetPeriodVersion,
  BudgetSettings,
  BudgetVersion,
  PeriodDefinition,
  PeriodRange,
  PeriodStart,
} from './types'
import {
  lastSettingsAt,
  latestSaved,
  latestSavedKeepingFollows,
  versionAt,
} from './versions'

// The budgets engine (design §13): every budget computed in one pass for the
// date shown, kept until an input changes. One pass: each budget's periods
// from its start up to the shown period's end (`horizonOf`: further for a
// later move or the range shown); each split part checked once
// against every budget's rule and placed by the counting policy (§5); the
// placements summed per period (spent, booked for later, by the end); the
// ledger (piles, carry-over, moves) over every budget's periods at once; and,
// from the placements alone, what each transaction counted in (`counts`, the
// rows of `budget_counts`, data design §5). Given a range of days
// (`rangeShown`, a calendar's month), it also hands out every budget's
// periods over it (`in_range`), leaving every view of the date shown as it was.
// Nothing is stored and nothing is fetched: the rates a total lacks are
// reported (`rates_needed`) for the caller to fetch outside any database
// transaction, and the totals show a bound naming the currency meanwhile.
//
// Settings kept per period (§7): a settings change (a version on the same
// named period as the one before it) applies from the start of that named
// period nearest to its `from` day, the later one on a tie (plan call 47):
// the period's own starts, salary arrivals and manual starts included, never
// the budget's own start, archive, unarchive or switch days, and never a
// manual start before a day that is a period start of its own, a regular
// or expected start or a salary's (periods.ts rule 4: the first start after
// it is taken then, so a restart never swallows a change saved for the
// next period). A change saved for the
// next period at an estimated payday so follows the salary, early or late,
// "this period only" restores the old settings at the right start, and
// archiving or switching periods never moves a change onto a period that
// ran.
// Only a budget's start, archive, unarchive or a switch to another named
// period cut a period short (`budgetSpans`), at their own days, except that
// one saved as the start of a period (`follows`: a period-relative choice,
// never stop today or unarchive today) and dated on a regular expected start
// of its period follows that period's actual start (`spanDayOf`, final
// review L2). The engine works on these "effective" versions: each settings
// change moved to where it applies, the one saved for the later day winning
// where they meet, so the settings in effect on any day are those of the
// period holding it; except in a stretch with no period, whose one period
// counts each row by its own counting day's settings and shows those of the
// date shown (`viewsOf`).
//
// Memoized: each stage keeps its last inputs and result, and recomputes only
// when one of its inputs is a different object (or string). A stage whose
// fresh result equals its last one keeps the last, so the stages after it
// keep theirs too: an unchanged snapshot gives the same result object.

export interface EngineSnapshot {
  today: string // 'YYYY-MM-DD'
  shownDate: string // 'YYYY-MM-DD': every budget shows its period holding it (§10.1)
  historyLength: number // closed periods listed per budget: 12 on the pages; Infinity for tag history
  transactions: readonly Transaction[] // live ones
  tags: readonly Tag[] // deleted ones included: a rule naming a deleted tag still matches (§7.2)
  accounts: readonly Account[] // not read yet: account conditions and into_accounts name ids
  budgets: readonly Budget[]
  budgetVersions: readonly BudgetVersion[]
  periods: readonly BudgetPeriod[]
  periodVersions: readonly BudgetPeriodVersion[]
  periodStarts: readonly PeriodStart[]
  arrangements: readonly ArrangementVersion[]
  overrides: readonly BudgetOverride[]
  moves: readonly BudgetMove[]
  rates: RateHistory
  journeyDates: ReadonlyMap<ShortId, { start: string | null; end: string | null }>
  /** Days whose periods `in_range` lists (the month a calendar shows); none: null or left out. */
  rangeShown?: { from: string; to: string } | null
}

/** An amount listed on a budget, and whether and why it counts there. */
export interface CountedRow extends CountedAmount {
  placement: Placement
}

export interface BudgetPeriodView {
  /** The budget's own range: cut at its start, archive or period switch (the `periodStart` a change scope takes). */
  period: PeriodRange
  /**
   * The settings the period goes by. For the shown view of a budget with no
   * period (a stretch with no named period, archived or not), the settings in
   * effect on the shown date: what is counted goes by that day, and each row
   * was counted by its own counting day's. Its limit, limit kind, currency,
   * prorating, pace and carry-over are the stretch's latest version's, as
   * `oneLimitWithoutPeriod` gives them. Every other period keeps the settings
   * in effect on its start.
   */
  settings: BudgetSettings
  ledger: LedgerPeriod
  spent: Total // counted rows dated up to today
  booked: Total // counted rows dated after today; zero when the budget does not count them (later_dated off)
  by_end: Total // both
  /**
   * Currencies what is available lacks a rate for: those of every earlier
   * period feeding its pile (its own leftover or overspend kept, or
   * carry-over sent to it), whose totals or the conversion of what they send
   * could not be converted (plan call 38). Not this period's own totals:
   * `spent`, `booked` and `by_end` name theirs, so each amount shows ≈ and
   * the currency exactly when it lacks a rate itself. Sorted.
   */
  available_missing_rates: string[]
}

export interface BudgetView {
  budget: Budget
  shown: BudgetPeriodView | null // the period holding shownDate; null when the budget does not count then
  previous: BudgetPeriodView | null // "Last period" (§11): the one before the shown period (or before shownDate)
  /** The shown period's rows, counted or not (kept out, once, forced out, no category), by counting date; with later_dated off, none after today. */
  rows: CountedRow[]
  also_counted_in: { budget_id: ShortId; total: Total }[] // this budget's counted amounts another budget counted too, in policy order
  kept_out_by: { group_id: ShortId; total: Total }[]
  history: BudgetPeriodView[] // closed periods before the shown one, newest first, at most historyLength
}

export interface RateNeed {
  day: string
  from: string
  to: string
}

export interface EngineResult {
  budgets: ReadonlyMap<ShortId, BudgetView> // every live budget, archived and hidden ones too
  /**
   * §5: per group of the arrangement in effect on shownDate, what its active
   * budgets counted in their shown periods, each part once; null unless they
   * are like with like: two or more, sharing the named period, its end, the
   * currency, the flow and the limit kind. Envelopes (flow 'nothing') take no
   * part.
   */
  group_totals: ReadonlyMap<ShortId, Total | null>
  rates_needed: RateNeed[] // converted amounts dated today or earlier whose day has no rate of its own (plan call 25)
  dropped_moves: UUID[] // moves that could not land (plan call 20)
  missing_rates: string[] // currencies a move, a carry or a pile could not be converted from (the ledger's)
  arrangements: readonly VersionInput<Arrangement>[] // the page orders as they apply (`arrangementsOf`), by `from`
  /**
   * Per live transaction some budget placed, what it counted in (data design
   * §5): `budget_counts` as it should be, where a transaction missing here
   * counts nowhere. Its own stage over the placements, so it keeps its
   * identity while only the date shown, rates or moves change.
   */
  counts: ReadonlyMap<UUID, BudgetCountValues>
  /** Per live budget, its periods overlapping `rangeShown`, oldest first: the same objects as `shown` and `history`. Empty without a range. */
  in_range: ReadonlyMap<ShortId, BudgetPeriodView[]>
}

export interface BudgetEngine {
  compute(s: EngineSnapshot): EngineResult
  /**
   * What `settings` would count over `range` (`previewOf`), from the stages
   * `compute` keeps: on an unchanged snapshot it reads no list again, so the
   * budget form can ask on every keystroke.
   */
  preview(
    s: EngineSnapshot,
    settings: BudgetSettings,
    range: PeriodRange,
    owner: ShortId | null,
    groupId?: ShortId | null,
  ): RulePreview
  /** The limit `settings` would be suggested (`suggestionOf`), from the stages `compute` keeps. */
  suggest(
    s: EngineSnapshot,
    settings: BudgetSettings,
    owner: ShortId | null,
    definition?: PeriodDefinition,
  ): LimitSuggestion | null
  /**
   * What `t` alone counts in, placed as `compute` would place it, from the
   * stages `compute` keeps (the snapshot need not hold `t`: the transaction
   * write asks before the store reads it). EMPTY_COUNTS when no budget
   * places it. Synchronous and reads nothing: it runs inside the database
   * transaction that writes `t`.
   */
  countsFor(s: EngineSnapshot, t: Transaction): BudgetCountValues
  /**
   * What `t` counts for each budget that counts it (PILE-08.11): the signed sum of the parts
   * the budget counts, each on the side its settings count, unconverted (the one snapshot's
   * rates are the same for two versions of a row, so two versions compare), per currency of the side counted. A budget that
   * counts nothing of `t` is absent. Synchronous, reads nothing.
   */
  countedFor(s: EngineSnapshot, t: Transaction): Map<ShortId, Map<string, number>>
}

// ---- Memoizing --------------------------------------------------------------

/**
 * `fn` keeping its last arguments and result; with `same`, a fresh result
 * equal to the last one is replaced by the last one.
 */
function memo<A extends readonly unknown[], R>(
  fn: (...args: A) => R,
  same?: (a: R, b: R) => boolean,
): (...args: A) => R {
  let last: { args: A; result: R } | null = null
  return (...args: A) => {
    if (last !== null && args.every((a, i) => a === last!.args[i])) return last.result
    const fresh = fn(...args)
    const result =
      last !== null && same !== undefined && same(last.result, fresh) ? last.result : fresh
    last = { args, result }
    return result
  }
}

// ---- Inputs, live rows only -------------------------------------------------

type Versions = readonly FollowingVersion<BudgetSettings | null>[]

const byFrom = <T extends { from: string }>(a: T, b: T) =>
  a.from < b.from ? -1 : a.from > b.from ? 1 : 0

function budgetVersionsOf(rows: readonly BudgetVersion[]): Map<ShortId, Versions> {
  const out = new Map<ShortId, FollowingVersion<BudgetSettings | null>[]>()
  for (const v of rows) {
    if (v.deleted_at_utc !== null) continue
    const list = out.get(v.budget_id) ?? []
    list.push(withRestart({ from: v.from, value: v.settings, follows: v.follows }, v.from_restart))
    out.set(v.budget_id, list)
  }
  for (const list of out.values()) list.sort(byFrom)
  return out
}

function definitionsOf(
  rows: readonly BudgetPeriodVersion[],
): Map<ShortId, FollowingVersion<PeriodDefinition>[]> {
  const out = new Map<ShortId, FollowingVersion<PeriodDefinition>[]>()
  for (const v of rows) {
    if (v.deleted_at_utc !== null) continue
    const list = out.get(v.period_id) ?? []
    list.push(
      withRestart({ from: v.from, value: v.definition, follows: v.follows }, v.from_restart),
    )
    out.set(v.period_id, list)
  }
  for (const list of out.values()) list.sort(byFrom)
  return out
}

/** `version` with its restart marker (PERIOD-13.5), when the row has one. */
function withRestart<T>(
  version: FollowingVersion<T>,
  restart: string | null | undefined,
): FollowingVersion<T> {
  return restart === null || restart === undefined ? version : { ...version, from_restart: restart }
}

const live = <T extends { deleted_at_utc: Date | null }>(rows: readonly T[]): T[] =>
  rows.filter((r) => r.deleted_at_utc === null)

/**
 * The page orders as they apply (§5): each from its day, or one saved for its
 * reference period's expected payday from that period's actual start
 * (`followedStart`, final review L2; never before the first order); where two
 * then start on one day, the one saved for the later day wins.
 */
function arrangementsOf(
  rows: readonly ArrangementVersion[],
  inputs: PeriodInputs,
): VersionInput<Arrangement>[] {
  return latestSaved(
    placedArrangements(rows, inputs, false).map((p) => ({
      from: p.from,
      version: { from: p.row.from, value: p.row.arrangement },
    })),
  )
}

/**
 * The live page orders, oldest first, each on the day it applies from
 * (`arrangementsOf`). One that an early salary moved from its payday back to
 * the salary's day stays off it, landing as with no such move, when its
 * restart marker holds it or another page order is saved for a day between
 * them (`keptOffEarlySalary`, PERIOD-13.5, option C). `forWriting` keeps a day on its own
 * while the start it follows is an estimate or a manual start decides it, as
 * `effectiveDefinitions` does, so a list written back keeps following.
 */
function placedArrangements(
  rows: readonly ArrangementVersion[],
  inputs: PeriodInputs,
  forWriting: boolean,
): { from: string; row: ArrangementVersion }[] {
  const sorted = live(rows).sort(byFrom)
  const first = sorted[0]?.from ?? ''
  const ctxFor = contextsFor(inputs, null)
  return sorted.map((row) => {
    const stays = { from: row.from, row }
    if (row.period_id === null || !inputs.definitions.has(row.period_id)) return stays
    const ctx = ctxFor(row.period_id)
    const followed = followedOffEarlySalary(
      ctx,
      row.from,
      row.from_restart,
      sorted.map((o) => o.from),
    )
    if (followed === null || followed.day <= first) return stays
    if (
      forWriting &&
      (followed.estimated ||
        followedStart(withoutManualStarts(ctx), row.from)?.day !== followed.day)
    ) {
      return stays
    }
    return { from: followed.day, row }
  })
}

/**
 * The page orders as an edit starts from them (`arrange`): each on the day it
 * applies from, with the period it was saved for, as `arrangementsOf` places
 * them for writing: one saved for an expected payday is on the salary's day
 * once it came, so an edit "from this period on" after a restart changes
 * what applies from its own day only (PERIOD-13.5), as an edit of a budget's
 * settings (`effectiveVersions`) or of a definition (`definitionsAsApplied`)
 * does.
 */
export function arrangementsAsApplied(s: EngineSnapshot): ArrangementVersionInput[] {
  const inputs = snapshotInputs(s, budgetVersionsOf(s.budgetVersions))
  const placed = placedArrangements(s.arrangements, inputs, true)
  return latestSaved(
    placed.map((p, i) => ({ from: p.from, version: { from: p.row.from, value: i } })),
  ).map(({ from, value }) => {
    const row = placed[value]!.row
    const restart = row.from_restart ?? null
    return restart === null
      ? { from, value: row.arrangement, period_id: row.period_id }
      : { from, value: row.arrangement, period_id: row.period_id, from_restart: restart }
  })
}

/**
 * `followedStart`, except that what an early salary would move back from the
 * payday `day` stays off its day when `keptOffEarlySalary` says so (its
 * marker `restart` holds it, or another version of the timeline, `savedDays`,
 * is saved between): then it lands as with no such move (PERIOD-13.5).
 */
function followedOffEarlySalary(
  ctx: PeriodContext,
  day: string,
  restart: string | null | undefined,
  savedDays: readonly string[],
) {
  const followed = followedStart(ctx, day)
  if (followed === null || followed.day >= day) return followed
  const early = earlySalaryStart(ctx, day)
  return early === followed.day && keptOffEarlySalary(ctx, early, day, restart, savedDays)
    ? followedStart(ctx, day, false)
    : followed
}

const pairKey = (budgetId: ShortId, transactionId: UUID) => `${budgetId}|${transactionId}`

function overridesOf(rows: readonly BudgetOverride[]): Map<string, 'in' | 'out'> {
  return new Map(live(rows).map((o) => [pairKey(o.budget_id, o.transaction_id), o.force]))
}

function movesOf(rows: readonly BudgetMove[]): LedgerMove[] {
  return live(rows).map((m) => ({
    id: m.id,
    made_on: m.made_on,
    from_budget_id: m.from_budget_id,
    from_date: m.from_date,
    to_budget_id: m.to_budget_id,
    to_date: m.to_date,
    amount: moneyToNumber(m.amount),
    currency: m.amount.currency,
  }))
}

interface TagIndex {
  tags: readonly Tag[]
  isIncome(id: ShortId): boolean
}

function tagIndexOf(tags: readonly Tag[]): TagIndex {
  const byId = new Map(tags.map((t) => [t.id, t]))
  const income = new Map<ShortId, boolean>()
  return {
    tags,
    isIncome(id) {
      let found = income.get(id)
      if (found === undefined) {
        found = isIncomeCategory(id, byId)
        income.set(id, found)
      }
      return found
    },
  }
}

// ---- Periods ----------------------------------------------------------------

/** What every named period's ranges are computed from. */
interface PeriodInputs {
  definitions: ReadonlyMap<ShortId, readonly FollowingVersion<PeriodDefinition>[]>
  starts: readonly PeriodStart[]
  salaryDays: ReadonlyMap<ShortId, readonly string[]>
  journeyDates: EngineSnapshot['journeyDates']
  today: string
}

function periodInputsOf(
  definitions: PeriodInputs['definitions'],
  starts: readonly PeriodStart[],
  salaryDays: PeriodInputs['salaryDays'],
  journeyDates: PeriodInputs['journeyDates'],
  today: string,
): PeriodInputs {
  return { definitions, starts: live(starts), salaryDays, journeyDates, today }
}

/** Each named period's context for one budget (its own manual starts count too). */
function contextsFor(
  inputs: PeriodInputs,
  budgetId: ShortId | null,
): (periodId: ShortId) => PeriodContext {
  const made = new Map<ShortId, PeriodContext>()
  const journeyDates = (id: ShortId) => {
    const dates = inputs.journeyDates.get(id)
    // A journey with no start makes no period (plan call 4).
    return dates === undefined || dates.start === null
      ? null
      : { start: dates.start, end: dates.end }
  }
  return (periodId) => {
    let ctx = made.get(periodId)
    if (ctx === undefined) {
      ctx = {
        versions: inputs.definitions.get(periodId) ?? [],
        starts: inputs.starts.filter((s) => s.period_id === periodId),
        budgetId,
        salaryDays: inputs.salaryDays.get(periodId) ?? [],
        journeyDates,
        today: inputs.today,
      }
      made.set(periodId, ctx)
    }
    return ctx
  }
}

/**
 * Per named period with a salary search, the sorted days transactions its
 * salary rule matches happened on (plan call 5), each matched against the
 * definition in effect on that day. A budget condition inside a salary rule
 * takes the other budget's version in effect on the day itself: the periods
 * that move versions to their period's start are what is being worked out.
 */
function salaryDaysOf(
  transactions: readonly Transaction[],
  definitions: PeriodInputs['definitions'],
  tags: readonly Tag[],
  versions: ReadonlyMap<ShortId, Versions>,
): Map<ShortId, readonly string[]> {
  const out = new Map<ShortId, readonly string[]>()
  let ctx: RuleContext | null = null
  for (const [periodId, defs] of definitions) {
    if (!defs.some((d) => d.value.kind === 'months' && d.value.salary !== null)) continue
    ctx ??= makeRuleContext(
      tags,
      (id, day) => lastSettingsAt(versions.get(id) ?? [], day)?.rule ?? null,
    )
    const days = new Set<string>()
    for (const t of transactions) {
      const day = happenedOn(t)
      const definition = (versionAt(defs, day) ?? defs[0]!).value
      if (definition.kind !== 'months' || definition.salary === null) continue
      const rule = definition.salary.rule
      if (t.categories.some((_, part) => ruleMatches(rule, t, part, day, ctx!))) days.add(day)
    }
    out.set(periodId, [...days].sort())
  }
  return out
}

function sameSalaryDays(
  a: ReadonlyMap<ShortId, readonly string[]>,
  b: ReadonlyMap<ShortId, readonly string[]>,
): boolean {
  if (a.size !== b.size) return false
  for (const [id, days] of a) {
    const other = b.get(id)
    if (other === undefined || other.length !== days.length) return false
    if (days.some((d, i) => d !== other[i])) return false
  }
  return true
}

function spansOf(versions: ReadonlyMap<ShortId, Versions>): Map<ShortId, BudgetSpan[]> {
  return new Map([...versions].map(([id, list]) => [id, budgetSpans(list)]))
}

/**
 * The last day every budget's periods must reach: the latest of shownDate,
 * the shown periods' ends, the moves' days (a move from a later period must
 * find it), and the last day of the range shown (`rangeTo`: a calendar's
 * month) with the ends of the periods holding it, plus one so a shown
 * period's carry finds where it lands. A period is complete only once every
 * period ending before it is listed: a period running past the range's last
 * day takes the carries of other budgets' shorter periods that end inside it.
 */
function horizonOf(
  spans: ReadonlyMap<ShortId, BudgetSpan[]>,
  inputs: PeriodInputs,
  shownDate: string,
  moves: readonly LedgerMove[],
  rangeTo: string | null,
): string {
  let last = shownDate
  const later = (day: string | null) => {
    if (day !== null && day > last) last = day
  }
  later(rangeTo)
  for (const [id, list] of spans) {
    const holding = (day: string) =>
      budgetPeriodsBetween(list, contextsFor(inputs, id), day, day)[0]
    later(holding(shownDate)?.end ?? null)
    if (rangeTo !== null) later(holding(rangeTo)?.end ?? null)
  }
  for (const m of moves) {
    later(m.from_date)
    later(m.to_date)
  }
  return addDays(last, 1)
}

/** Each budget's periods from its start to the horizon. */
function periodListsOf(
  spans: ReadonlyMap<ShortId, BudgetSpan[]>,
  inputs: PeriodInputs,
  horizon: string,
): Map<ShortId, PeriodRange[]> {
  const out = new Map<ShortId, PeriodRange[]>()
  for (const [id, list] of spans) {
    const first = list[0]
    out.set(
      id,
      first ? budgetPeriodsBetween(list, contextsFor(inputs, id), first.from, horizon) : [],
    )
  }
  return out
}

/**
 * Where a settings change made from `day`, inside the budget's stretch
 * `span`, applies (plan call 47): from its named period's start nearest to
 * `day` (`nearestPeriodStart`; periods.ts rule 4 for a day a restart
 * holds, and for an expected payday an early salary replaced, which stays
 * on the salary's day after a later restart, PERIOD-13.5), or from the
 * stretch's first day when that start comes before it.
 * A start at or past the stretch's end leaves it nowhere (null): past an
 * archive nothing counts, and wherever it would land later (in a later
 * stretch, or at the next stretch's first day after an archive), that
 * stretch begins with a version saved for a later day, which wins
 * (`latestSaved`). A budget with
 * no period applies it from its own day, never before the stretch's start.
 * `keepWhileEstimated` (writing a marked version back): while that start
 * hangs on a salary not arrived yet, the change stays on `day`, the
 * expected payday it was saved for, so an edit while the salary is late
 * does not move it onto tomorrow (coordinator ruling on Task 0b).
 * `forWriting`: where a manual start decides the landing (it differs with
 * none), the change stays on `day` too, so it lands anew when the starts
 * change: a second restart or an Undo (periods.ts rule 4).
 */
function landingOf(
  day: string,
  span: BudgetSpan,
  ctxFor: (periodId: ShortId) => PeriodContext,
  keepWhileEstimated: boolean,
  forWriting: boolean,
  early = true,
): string | null {
  // No period: one period for the whole stretch, so a change of what it counts applies from its
  // own day (final review L4); its limit and the like are the latest's (`oneLimitWithoutPeriod`).
  if (span.period_id === null) return day < span.from ? span.from : day
  const ctx = ctxFor(span.period_id)
  const start = nearestPeriodStart(ctx, day, early)
  if (keepWhileEstimated && start.estimated) return day
  if (forWriting && start.day !== nearestPeriodStart(withoutManualStarts(ctx), day).day) return day
  if (start.day < span.from) return span.from
  return span.to === null || start.day < span.to ? start.day : null
}

/**
 * Where a version that starts or ends a stretch applies from (final review
 * L2): an archive, an unarchive or a switch saved as the start of a period
 * (`follows`: "count this period and stop at the next" saved while the
 * payday was estimated, and the other period-relative choices) and dated on
 * a regular expected start of the period it leaves (else the one it enters)
 * names that period, not the day: it follows the period's actual start
 * (`followedStart`, the nearest start, as settings changes do). Any other
 * day stays, and so does an unmarked version's whatever its day (stop
 * today, unarchive today); a start never moves before the budget's own.
 * `forWriting` keeps the day while the start it follows is an estimate, so a
 * list written back keeps following the salary, and where a manual start
 * decides the start it follows, so it follows the starts as they change.
 */
function spanDayOf(
  day: string,
  follows: boolean,
  periods: readonly (ShortId | null | undefined)[],
  budgetStart: string,
  ctxFor: (periodId: ShortId) => PeriodContext,
  forWriting: boolean,
  restart: string | null | undefined = undefined,
  savedDays: readonly string[] = [],
): string {
  if (!follows) return day
  for (const periodId of periods) {
    if (periodId === null || periodId === undefined) continue
    const ctx = ctxFor(periodId)
    const followed = followedOffEarlySalary(ctx, day, restart, savedDays)
    if (followed === null) continue
    const kept =
      forWriting &&
      (followed.estimated || followedStart(withoutManualStarts(ctx), day)?.day !== followed.day)
    return followed.day > budgetStart && !kept ? followed.day : day
  }
  return day
}

/**
 * Each budget's versions as they apply. The versions that start or end a
 * stretch (the start on its own day; archives, unarchives and switches by
 * `spanDayOf`) make the stretches; every settings change is placed in its
 * stretch by `landingOf` (or left out when it applies nowhere). One that
 * an early salary would move back from its payday to the salary's day stays
 * off it, landing as with no such move, when its restart marker holds it or
 * another version of the budget's settings is saved for a day between them
 * (`keptOffEarlySalary`, PERIOD-13.5, option C). Then `latestSaved`, each
 * version keeping its `follows` and restart marker, and, for computing, a
 * stretch with no period gets one limit (`oneLimitWithoutPeriod`).
 * `forWriting`: a marked version stays on its saved day while the start it
 * follows is an estimate, and any version where a manual start decides
 * where it lands (`spanDayOf`, `landingOf`); it also leaves each version's
 * own settings, as stored. `ownSettings` leaves them without moving any day
 * (what a page lists, `versionsAsListed`).
 */
function effectiveVersionsOf(
  versions: ReadonlyMap<ShortId, Versions>,
  inputs: PeriodInputs,
  forWriting = false,
  ownSettings = forWriting,
): Map<ShortId, Versions> {
  const out = new Map<ShortId, Versions>()
  for (const [id, list] of versions) {
    const ctxFor = contextsFor(inputs, id)
    const start = list[0]?.from ?? ''
    // The days of this budget's settings timeline (archives and unarchives included).
    const savedDays = list.map((v) => v.from)
    const placed: {
      from: string
      version: FollowingVersion<BudgetSettings | null>
      span: boolean
    }[] = []
    // The named period counted on (null: no period), undefined while not counting.
    let open: ShortId | null | undefined = undefined
    list.forEach((v, i) => {
      const entered = v.value === null ? undefined : v.value.period_id
      if (open !== undefined && entered === open) {
        placed.push({ from: v.from, version: v, span: false })
        return
      }
      const from =
        i === 0
          ? v.from
          : spanDayOf(
              v.from,
              v.follows === true,
              [open, entered],
              start,
              ctxFor,
              forWriting,
              v.from_restart,
              savedDays,
            )
      placed.push({ from, version: v, span: true })
      open = entered
    })
    const own = budgetSpans(latestSaved(placed.filter((p) => p.span)))
    // The days a save wrote a version saved as a period's start on (a payday's change written back
    // on the salary's day is one); a budget's first day or a change dated on a day is not.
    const landed = placed.flatMap((p) => {
      if (p.span) return [p]
      const v = p.version
      const span = own.find((s) => s.from <= v.from && (s.to === null || v.from < s.to))
      if (span === undefined) return [{ from: v.from, version: v }]
      const land = (early: boolean) =>
        landingOf(v.from, span, ctxFor, forWriting && v.follows === true, forWriting, early)
      let from = land(true)
      // PERIOD-13.5, option C: back on an early salary's day only when nothing keeps it off.
      if (from !== null && from < v.from && span.period_id !== null) {
        const ctx = ctxFor(span.period_id)
        if (
          earlySalaryStart(ctx, v.from) === from &&
          keptOffEarlySalary(ctx, from, v.from, v.from_restart, savedDays)
        ) {
          from = land(false)
        }
        // MTKR-191: a restart dated the salary's day leaves the salary's day a start of its own, so
        // an edit from this period on, saved on that day (it carries the restart's date), is the
        // later choice: while that restart lives and nothing else decides, the payday's change
        // waits for the period after it (as a written-back list keeps its day) instead of
        // overwriting the edit.
        const salaryDay = from
        if (
          salaryDay !== null &&
          salaryDay === earlySalaryStart(ctx, v.from) &&
          ctx.starts.some(
            (t) => t.date === salaryDay && (t.budget_id === null || t.budget_id === ctx.budgetId),
          ) &&
          list.some((o) => o !== v && o.from === salaryDay && o.from_restart === salaryDay)
        ) {
          const next = periodsBetween(ctx, v.from, addDays(v.from, 3659)).find(
            (p) => p.start >= v.from,
          )
          from =
            forWriting
              ? v.from
              : next === undefined || (span.to !== null && next.start >= span.to)
                ? null
                : next.start
        }
      }
      return from === null ? [] : [{ from, version: v }]
    })
    // One limit per stretch with no period is for computing only: a list written back, and
    // the one a page lists, keep each version's own settings, so the budget's page still lists
    // its changes (§7).
    const applied = latestSavedKeepingFollows(landed)
    out.set(id, ownSettings ? applied : oneLimitWithoutPeriod(applied, own))
  }
  return out
}

/** Merged settings, kept so the same two settings give the same object (the stages compare identity). */
const merged = new WeakMap<BudgetSettings, WeakMap<BudgetSettings, BudgetSettings>>()

/**
 * `counting` with what makes up one period's verdict taken from `latest`: its
 * limit, the limit's kind and currency, prorating, pace and carry-over.
 */
function withPeriodSettings(counting: BudgetSettings, latest: BudgetSettings): BudgetSettings {
  if (counting === latest) return counting
  let byCounting = merged.get(latest)
  if (byCounting === undefined) merged.set(latest, (byCounting = new WeakMap()))
  let found = byCounting.get(counting)
  if (found === undefined) {
    const { limit_kind, limit, currency, prorate_cut_short, pace, carry_over } = latest
    found = { ...counting, limit_kind, limit, currency, prorate_cut_short, pace, carry_over }
    byCounting.set(counting, found)
  }
  return found
}

/**
 * Each stretch with no period is one period, so it has one limit (final
 * review L4): every version in it keeps what it counts (the rule, the flow,
 * the accounts and the counting options, by each row's counting date) and
 * takes the limit, its kind and currency, prorating, pace and carry-over of
 * the stretch's latest version.
 */
function oneLimitWithoutPeriod(versions: Versions, spans: readonly BudgetSpan[]): Versions {
  let out: VersionInput<BudgetSettings | null>[] | null = null
  for (const span of spans) {
    if (span.period_id !== null) continue
    const inside = (v: VersionInput<BudgetSettings | null>) =>
      v.value !== null && v.from >= span.from && (span.to === null || v.from < span.to)
    let latest: BudgetSettings | null = null
    for (const v of versions) if (inside(v)) latest = v.value
    if (latest === null) continue
    versions.forEach((v, i) => {
      if (!inside(v) || v.value === latest) return
      out ??= [...versions]
      out[i] = { from: v.from, value: withPeriodSettings(v.value!, latest) }
    })
  }
  return out ?? versions
}

function sameVersions(a: ReadonlyMap<ShortId, Versions>, b: ReadonlyMap<ShortId, Versions>) {
  if (a.size !== b.size) return false
  for (const [id, list] of a) {
    const other = b.get(id)
    if (other === undefined || other.length !== list.length) return false
    if (list.some((v, i) => v.from !== other[i]!.from || v.value !== other[i]!.value)) return false
  }
  return true
}

// ---- Placing parts ----------------------------------------------------------

/** One budget's listing of one part, before it is converted. */
interface Seed {
  t: Transaction
  part: number
  settings: BudgetSettings
  day: string // its counting date for this budget (`countingSettings`)
  placement: Placement
  placements: readonly Placement[] // every budget's placement of the part (a part left out for having no category holds only its own, outside the policy)
  signs: ReadonlyMap<ShortId, number> // the sign each of those budgets counts the part with (0: none of it)
}

const intoAccounts = new WeakMap<BudgetSettings, ReadonlySet<ShortId>>()

function intoOf(s: BudgetSettings): ReadonlySet<ShortId> {
  let set = intoAccounts.get(s)
  if (set === undefined) {
    set = new Set(s.into_accounts)
    intoAccounts.set(s, set)
  }
  return set
}

/** Amount contexts per currency over `rateFor`. */
function amountContexts(
  tags: TagIndex,
  rateFor: (day: string) => RateTable,
): (currency: string) => AmountContext {
  const made = new Map<string, AmountContext>()
  return (currency) => {
    let ctx = made.get(currency)
    if (ctx === undefined) {
      ctx = { currency, isIncomeCategory: (id) => tags.isIncome(id), rateFor }
      made.set(currency, ctx)
    }
    return ctx
  }
}

/**
 * The settings a budget counts a row with, and its counting date (§4.5),
 * from the budget's effective versions: the settings in effect on its
 * accounted date when they count by it, else those on the day it happened
 * when they count by that. When the two days' settings disagree (each sends
 * the row to the other day: the date option changed between them), the
 * accounted day's settings decide, on the accounted day, the default counting
 * date, as the policy places the row. Null when the day the settings send it
 * to has no settings (before the budget's start, or archived).
 */
export function countingSettings(
  versions: readonly VersionInput<BudgetSettings | null>[],
  accounted: string,
  happened: string,
): { settings: BudgetSettings; day: string } | null {
  const a = versionAt(versions, accounted)?.value ?? null
  if (a !== null && a.options.date === 'accounted') return { settings: a, day: accounted }
  const h = versionAt(versions, happened)?.value ?? null
  if (h !== null && h.options.date === 'happened') return { settings: h, day: happened }
  if (a !== null && h !== null) return { settings: a, day: accounted }
  return null
}

/**
 * Whether `rule` has a category among its conditions that must hold: a plain (not negated)
 * category condition, reached through plain groups only. A negated category holds for a part
 * with no category, so it is never the reason such a part was left out.
 */
function namesCategory(rule: RuleNode, ctx: RuleContext): boolean {
  switch (rule.type) {
    case 'tag':
      return !rule.negated && ctx.tagKind(rule.id) === 'category'
    case 'all':
    case 'any':
      return !rule.negated && rule.children.some((c) => namesCategory(c, ctx))
    default:
      return false
  }
}

/**
 * Whether a part with no category (a transfer's) is listed, not counted, on a
 * budget whose rule does not hold for it (MTKR-291 call 1): the budget counts
 * transfers into accounts, its flow lists the part, and the rule names a
 * category, which is what the part lacks.
 */
function leftOutForNoCategory(
  t: Transaction,
  part: number,
  s: BudgetSettings,
  ctx: RuleContext,
  amount: AmountContext,
): boolean {
  if (s.flow !== 'transfers_in' || t.categories[part]?.category_id !== null) return false
  if (!namesCategory(s.rule, ctx)) return false
  return countPart(t, part, s.flow, intoOf(s), s.options, amount) !== null
}

/**
 * Every part of every transaction, placed (§5): the candidates are the
 * budgets with settings on their own counting date whose kind of counting
 * lists the part and whose rule holds there, or that have it forced in or
 * out; the policy places them on the part's accounted date (plan call 10).
 * Besides those, a budget that has a part with no category (a transfer's) left out by a
 * category rule lists it, not counted, outside the policy (`leftOutForNoCategory`).
 */
function placementsOf(
  transactions: readonly Transaction[],
  budgets: readonly Budget[],
  effective: ReadonlyMap<ShortId, Versions>,
  ctx: RuleContext,
  overrides: ReadonlyMap<string, 'in' | 'out'>,
  arrangements: readonly VersionInput<Arrangement>[],
  tags: TagIndex,
): Map<ShortId, Seed[]> {
  const policy = groupsPolicy(arrangements)
  const amounts = amountContexts(tags, () => RateTable.empty)
  const out = new Map<ShortId, Seed[]>()
  for (const t of transactions) {
    const accounted = countingDate(t, 'accounted')
    const happened = happenedOn(t)
    const counting = budgets.flatMap((b) => {
      const found = countingSettings(effective.get(b.id) ?? [], accounted, happened)
      return found === null ? [] : [{ id: b.id, ...found }]
    })
    if (counting.length === 0) continue
    t.categories.forEach((_, part) => {
      const candidates: PolicyCandidate[] = []
      const settingsOf = new Map<ShortId, { settings: BudgetSettings; day: string }>()
      const signs = new Map<ShortId, number>()
      const noCategory: { id: ShortId; settings: BudgetSettings; day: string }[] = []
      for (const { id, settings: s, day } of counting) {
        const forced = overrides.get(pairKey(id, t.id)) ?? null
        const matches = ruleMatches(s.rule, t, part, day, ctx, id)
        if (!matches && forced === null) {
          if (leftOutForNoCategory(t, part, s, ctx, amounts(s.currency))) {
            noCategory.push({ id, settings: s, day })
          }
          continue
        }
        // A forced-in transaction counts each part its flow can count (plan call 12).
        const counted = countPart(t, part, s.flow, intoOf(s), s.options, amounts(s.currency))
        if (counted === null) continue
        candidates.push({ budget_id: id, matches, forced })
        settingsOf.set(id, { settings: s, day })
        signs.set(id, counted.sign)
      }
      // Listed only (MTKR-291 call 1): outside the policy, so no other budget's placement changes,
      // and outside `countsOf`, which skips the reason.
      for (const { id, settings, day } of noCategory) {
        const placement: Placement = { budget_id: id, counted: false, reason: { kind: 'no_category' } }
        const list = out.get(id) ?? []
        list.push({ t, part, settings, day, placement, placements: [placement], signs: new Map([[id, 0]]) })
        out.set(id, list)
      }
      if (candidates.length === 0) return
      const placements = policy.place(accounted, candidates)
      for (const placement of placements) {
        const list = out.get(placement.budget_id) ?? []
        list.push({ t, part, ...settingsOf.get(placement.budget_id)!, placement, placements, signs })
        out.set(placement.budget_id, list)
      }
    })
  }
  return out
}

/** Per transaction some budget placed, its placements over all its parts, in part order (`countValuesOf`); a part listed only for having no category is no placement. */
function countsOf(seeds: ReadonlyMap<ShortId, Seed[]>): Map<UUID, BudgetCountValues> {
  // Every policy-placed budget's seed of a part holds the same list of the part's placements.
  const parts = new Map<UUID, Map<number, readonly Placement[]>>()
  for (const list of seeds.values()) {
    for (const { t, part, placements, placement } of list) {
      if (placement.reason.kind === 'no_category') continue // listed only, never stored
      let byPart = parts.get(t.id)
      if (byPart === undefined) {
        byPart = new Map()
        parts.set(t.id, byPart)
      }
      byPart.set(part, placements)
    }
  }
  const out = new Map<UUID, BudgetCountValues>()
  for (const [id, byPart] of parts) {
    const inOrder = [...byPart].sort(([a], [b]) => a - b)
    out.set(id, countValuesOf(inOrder.flatMap(([, placements]) => placements)))
  }
  return out
}

/** A listed amount with every budget's placement of its part. */
interface Row {
  row: CountedRow
  placements: readonly Placement[]
  signs: ReadonlyMap<ShortId, number>
}

/** The seeds converted at the rate of the day each happened, by counting date. */
function rowsOf(
  seeds: ReadonlyMap<ShortId, Seed[]>,
  rates: RateHistory,
  tags: TagIndex,
): Map<ShortId, Row[]> {
  const amounts = amountContexts(tags, (day) => rates.tableFor(day))
  const out = new Map<ShortId, Row[]>()
  for (const [id, list] of seeds) {
    const rows: Row[] = []
    for (const { t, part, settings: s, day, placement, placements, signs } of list) {
      const amount = countPart(t, part, s.flow, intoOf(s), s.options, amounts(s.currency))
      // The counting date `countingSettings` chose: its own option's, unless the two days disagree.
      if (amount !== null) {
        // A part left out for having no category is listed and counts nothing.
        const noCategory = placement.reason.kind === 'no_category'
        const counts = noCategory ? { sign: 0 as const, converted: 0 } : {}
        rows.push({ row: { ...amount, ...counts, counting_date: day, placement }, placements, signs })
      }
    }
    rows.sort((a, b) => compareDays(a.row.counting_date, b.row.counting_date))
    out.set(id, rows)
  }
  return out
}

// ---- Totals per period --------------------------------------------------------

interface PeriodTotals {
  period: PeriodRange
  settings: BudgetSettings
  rows: Row[] // listed in the period; with later_dated off, none after today
  spent: Total
  booked: Total
  by_end: Total
  counted: number // by the end for the ledger: its value, or the converted part of it (plan call 38)
}

function totalsOf(
  rows: ReadonlyMap<ShortId, Row[]>,
  periods: ReadonlyMap<ShortId, PeriodRange[]>,
  effective: ReadonlyMap<ShortId, Versions>,
  today: string,
): Map<ShortId, PeriodTotals[]> {
  const out = new Map<ShortId, PeriodTotals[]>()
  for (const [id, ranges] of periods) {
    const versions = effective.get(id) ?? []
    const listed = rows.get(id) ?? []
    let next = 0
    const list: PeriodTotals[] = []
    for (const period of ranges) {
      // The effective settings only change at period starts, so the start's hold for the period.
      // A stretch with no period is the exception: what it counts changes on a change's own day
      // (each row by its own counting day's settings), and only its limit and the like hold for
      // the whole period (`oneLimitWithoutPeriod`).
      const settings = versionAt(versions, period.start)?.value ?? null
      while (next < listed.length && listed[next]!.row.counting_date < period.start) next++
      const inPeriod: Row[] = []
      while (next < listed.length && holds(period, listed[next]!.row.counting_date)) {
        inPeriod.push(listed[next]!)
        next++
      }
      if (settings === null) continue // cannot happen: a period lies inside a span with settings
      // A row dated after today is listed only while later-dated rows count: in a stretch with no
      // period, by the settings of the row's own counting day, as all else it counts by.
      const shown =
        settings.period_id === null
          ? inPeriod.filter(
              (r) =>
                r.row.counting_date <= today ||
                (versionAt(versions, r.row.counting_date)?.value ?? settings).options.later_dated,
            )
          : settings.options.later_dated
            ? inPeriod
            : inPeriod.filter((r) => r.row.counting_date <= today)
      const counted = shown.filter((r) => r.row.placement.counted).map((r) => r.row)
      const spent = counted.filter((a) => a.counting_date <= today)
      const booked = counted.filter((a) => a.counting_date > today)
      const byEnd = totalOf(counted, settings.currency)
      list.push({
        period,
        settings,
        rows: shown,
        spent: totalOf(spent, settings.currency),
        booked: totalOf(booked, settings.currency),
        by_end: byEnd,
        counted:
          byEnd.value ??
          counted.reduce((sum, a) => sum + (a.sign === 0 ? 0 : (a.converted ?? 0)), 0),
      })
    }
    out.set(id, list)
  }
  return out
}

// ---- The ledger and the rates it needs ----------------------------------------

/**
 * A period's limit (§6.5) and whether it is prorated: limit × days / full
 * days when the period is cut short and the budget prorates, else the limit.
 * Null without a limit (an envelope). The ledger counts with it, and the
 * store's preview of a start shows it (`previewStart`).
 */
export function periodLimitOf(
  s: BudgetSettings,
  period: PeriodRange,
): { value: number; prorated: boolean } | null {
  if (s.limit === null) return null
  const limit = moneyToNumber(s.limit)
  if (!period.cut_short || !s.prorate_cut_short || period.end === null || !period.full_days) {
    return { value: limit, prorated: false }
  }
  return {
    value: (limit * daysBetween(period.start, period.end)) / period.full_days,
    prorated: true,
  }
}

/** The prorated limit (`periodLimitOf`), as the ledger takes it. */
function limitOf(s: BudgetSettings, period: PeriodRange): number | null {
  return periodLimitOf(s, period)?.value ?? null
}

/** The first day nothing more lands in the budget: an archive with nothing after it. */
function archivedFrom(versions: Versions): string | null {
  const last = versions[versions.length - 1]
  return last !== undefined && last.value === null ? last.from : null
}

interface LedgerStage {
  ledger: LedgerResult
  needs: RateNeed[] // conversions the ledger made on days up to today with no rate of their own
}

function ledgerOf(
  totals: ReadonlyMap<ShortId, PeriodTotals[]>,
  moves: readonly LedgerMove[],
  versions: ReadonlyMap<ShortId, Versions>,
  rates: RateHistory,
  today: string,
  shownDate: string,
): LedgerStage {
  const budgets: LedgerBudgetInput[] = [...totals].map(([id, list]) => ({
    budget_id: id,
    periods: list.map((pt) => ({
      period: pt.period,
      limit_kind: pt.settings.limit_kind,
      currency: pt.settings.currency,
      limit: limitOf(pt.settings, pt.period),
      counted: pt.counted,
      carry_over: pt.settings.carry_over,
    })),
    archived_from: archivedFrom(versions.get(id) ?? []),
  }))
  const needs = new Map<string, RateNeed>()
  const ledger = computeLedger({
    budgets,
    moves,
    today,
    as_of: shownDate,
    convert(value, from, to, day) {
      if (day <= today && !rates.hasOwn(day, from, to))
        needs.set(`${day}|${from}|${to}`, { day, from, to })
      return rates.tableFor(day).convert(value, from, to)
    },
  })
  return { ledger, needs: [...needs.values()] }
}

/** Every converted amount up to today in the periods computed, and the ledger's, without a rate of its own. */
function ratesNeededOf(
  totals: ReadonlyMap<ShortId, PeriodTotals[]>,
  stage: LedgerStage,
  rates: RateHistory,
  today: string,
): RateNeed[] {
  const needs = new Map<string, RateNeed>()
  for (const list of totals.values()) {
    for (const { settings, rows } of list) {
      for (const { row } of rows) {
        const { happened_on: day, amount } = row
        if (row.sign === 0 || amount.currency === settings.currency || day > today) continue
        if (rates.hasOwn(day, amount.currency, settings.currency)) continue
        needs.set(`${day}|${amount.currency}|${settings.currency}`, {
          day,
          from: amount.currency,
          to: settings.currency,
        })
      }
    }
  }
  for (const need of stage.needs) needs.set(`${need.day}|${need.from}|${need.to}`, need)
  return [...needs.values()].sort(
    (a, b) => compareDays(a.day, b.day) || compareDays(a.from, b.from) || compareDays(a.to, b.to),
  )
}

/**
 * Per budget and period, the currencies what is available lacks a rate for:
 * those of every earlier period feeding its pile, its own previous one when
 * that keeps a leftover or an overspend, and any period whose carry-over
 * lands in it (plan call 38); in an open-ended period, only a carry landed by
 * `shownDate`, as the ledger holds it. A feeding period passes on what its
 * own result lacks (its totals' gaps and its own available's), and a pile or
 * carry that itself cannot be converted names the sender's currency.
 */
function missingRatesOf(
  totals: ReadonlyMap<ShortId, PeriodTotals[]>,
  rates: RateHistory,
  shownDate: string,
): Map<ShortId, string[][]> {
  const sets = new Map<ShortId, Set<string>[]>()
  for (const [id, list] of totals)
    sets.set(
      id,
      list.map(() => new Set<string>()),
    )
  const order = [...totals].flatMap(([id, list]) => list.map((pt, k) => ({ id, k, pt })))
  order.sort((a, b) => compareEnds(a.pt.period.end, b.pt.period.end))
  for (const { id, k, pt } of order) {
    if (pt.period.end === null) continue // an open-ended period never ends: nothing leaves it
    // Its result, and so what it sends, lacks what its totals and its available lack.
    const missing = new Set([...pt.by_end.missing_rates, ...sets.get(id)![k]!])
    const currency = pt.settings.currency
    const feed = (to: ShortId, j: number, day: string) => {
      const into = sets.get(to)![j]!
      for (const c of missing) into.add(c)
      const target = totals.get(to)![j]!.settings.currency
      if (currency !== target && rates.tableFor(day).convert(1, currency, target) === null) {
        into.add(currency)
      }
    }
    const rules = [pt.settings.carry_over.leftover, pt.settings.carry_over.overspend]
    const next = totals.get(id)![k + 1]
    if (next !== undefined && rules.some((r) => r.to === 'own')) feed(id, k + 1, next.period.start)
    const landing = addDays(pt.period.end, 1)
    const receivers = new Set<ShortId>()
    for (const r of rules) {
      if (r.to === 'budget') receivers.add(r.budget_id)
      if (r.to === 'own' && r.past_cap.to === 'budget') receivers.add(r.past_cap.budget_id)
    }
    for (const to of receivers) {
      const list = totals.get(to) ?? []
      const j = list.findIndex((x) => holds(x.period, landing))
      if (j >= 0 && (list[j]!.period.end !== null || landing <= shownDate)) feed(to, j, landing)
    }
  }
  return new Map([...sets].map(([id, list]) => [id, list.map((set) => [...set].sort())]))
}

// ---- Views ------------------------------------------------------------------

/**
 * Every budget's view of the date shown, and, given a range of days
 * (`rangeFrom` to `rangeTo`), its periods overlapping it: the same objects
 * the views take `shown` and `history` from. No range: no entry.
 */
function viewsOf(
  budgets: readonly Budget[],
  totals: ReadonlyMap<ShortId, PeriodTotals[]>,
  effective: ReadonlyMap<ShortId, Versions>,
  stage: LedgerStage,
  rates: RateHistory,
  shownDate: string,
  historyLength: number,
  rangeFrom: string | null,
  rangeTo: string | null,
): { views: Map<ShortId, BudgetView>; inRange: Map<ShortId, BudgetPeriodView[]> } {
  const missing = missingRatesOf(totals, rates, shownDate)
  const out = new Map<ShortId, BudgetView>()
  const inRange = new Map<ShortId, BudgetPeriodView[]>()
  for (const budget of budgets) {
    const list = totals.get(budget.id) ?? []
    const ledger = stage.ledger.budgets.get(budget.id) ?? []
    const gaps = missing.get(budget.id) ?? []
    const at = list.findIndex((pt) => holds(pt.period, shownDate))
    const periods: BudgetPeriodView[] = list.map((pt, k) => ({
      period: pt.period,
      // A stretch with no period, archived or not, shows the settings of the date shown: what it
      // counts changes on a change's own day (`landingOf`), its one limit is the latest's.
      settings:
        k === at && pt.settings.period_id === null
          ? (versionAt(effective.get(budget.id) ?? [], shownDate)?.value ?? pt.settings)
          : pt.settings,
      ledger: ledger[k]!,
      spent: pt.spent,
      booked: pt.booked,
      by_end: pt.by_end,
      available_missing_rates: gaps[k] ?? [],
    }))
    const before =
      at >= 0
        ? periods.slice(0, at)
        : periods.filter((p) => p.period.end !== null && p.period.end < shownDate)
    const closed = before.filter((p) => p.ledger.closed)
    const rows = at >= 0 ? list[at]!.rows : []
    const currency = list[at]?.settings.currency ?? ''
    out.set(budget.id, {
      budget,
      shown: periods[at] ?? null,
      previous: before[before.length - 1] ?? null,
      rows: rows.map((r) => r.row),
      also_counted_in: alsoCountedIn(budget.id, rows, currency),
      kept_out_by: keptOutBy(rows, currency),
      history: closed.slice(Math.max(0, closed.length - historyLength)).reverse(),
    })
    if (rangeFrom !== null && rangeTo !== null) {
      inRange.set(
        budget.id,
        periods.filter(
          (p) => p.period.start <= rangeTo && (p.period.end === null || p.period.end >= rangeFrom),
        ),
      )
    }
  }
  return { views: out, inRange }
}

/**
 * The budget's counted amounts that other budgets counted too, per budget in policy order. A
 * part either budget counts nothing of (sign 0, from `placementsOf`) is no amount they share.
 */
function alsoCountedIn(
  self: ShortId,
  rows: readonly Row[],
  currency: string,
) {
  const by = new Map<ShortId, CountedAmount[]>()
  for (const { row, placements, signs } of rows) {
    if (!row.placement.counted || row.sign === 0) continue
    for (const p of placements) {
      if (p.budget_id === self || !p.counted || signs.get(p.budget_id) === 0) {
        continue
      }
      by.set(p.budget_id, [...(by.get(p.budget_id) ?? []), row])
    }
  }
  return [...by].map(([budget_id, amounts]) => ({ budget_id, total: totalOf(amounts, currency) }))
}

/** What groups above kept out of the budget, per group. */
function keptOutBy(rows: readonly Row[], currency: string) {
  const by = new Map<ShortId, CountedAmount[]>()
  for (const { row } of rows) {
    const reason = row.placement.reason
    if (reason.kind !== 'kept_out') continue
    by.set(reason.group_id, [...(by.get(reason.group_id) ?? []), row])
  }
  return [...by].map(([group_id, amounts]) => ({ group_id, total: totalOf(amounts, currency) }))
}

/**
 * §5's group totals over the arrangement in effect on shownDate. A group's
 * budgets here are those not archived that count something (no envelope) on
 * shownDate. A total adds only like with like: they use the same named period
 * (budgets with none share none) with the same end, in one currency (a total
 * needs one), and count the same flow against the same kind of limit
 * (spending at most with spending at most). A group with one such budget gets
 * none: it would only repeat the row.
 */
function groupTotalsOf(
  views: ReadonlyMap<ShortId, BudgetView>,
  arrangements: readonly VersionInput<Arrangement>[],
  shownDate: string,
): Map<ShortId, Total | null> {
  const out = new Map<ShortId, Total | null>()
  for (const group of versionAt(arrangements, shownDate)?.value.groups ?? []) {
    const members = group.budget_ids.flatMap((id) => {
      const v = views.get(id)
      return v !== undefined &&
        v.budget.archived_at_utc === null &&
        v.shown !== null &&
        v.shown.settings.flow !== 'nothing'
        ? [{ v, shown: v.shown }]
        : []
    })
    const first = members[0]?.shown
    const shared =
      first !== undefined &&
      first.settings.period_id !== null &&
      members.length > 1 &&
      members.every(
        ({ shown }) =>
          shown.settings.period_id === first.settings.period_id &&
          shown.settings.currency === first.settings.currency &&
          shown.settings.flow === first.settings.flow &&
          shown.settings.limit_kind === first.settings.limit_kind &&
          shown.period.end === first.period.end,
      )
    if (!shared) {
      out.set(group.group_id, null)
      continue
    }
    const parts = new Map<string, CountedAmount>()
    for (const { v } of members) {
      for (const row of v.rows) {
        const key = `${row.transaction_id}|${row.part}`
        if (row.placement.counted && !parts.has(key)) parts.set(key, row)
      }
    }
    out.set(group.group_id, totalOf([...parts.values()], first.settings.currency))
  }
  return out
}

// ---- Days -------------------------------------------------------------------

function holds(period: PeriodRange, day: string): boolean {
  return period.start <= day && (period.end === null || day <= period.end)
}

function compareDays(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** Last days in order, an open end after every day (as the ledger orders periods). */
function compareEnds(a: string | null, b: string | null): number {
  if (a === b) return 0
  if (a === null) return 1
  if (b === null) return -1
  return compareDays(a, b)
}

// ---- The engine ---------------------------------------------------------------

/** A suggested limit and how many complete periods its median came from (at most six). */
export interface LimitSuggestion {
  value: number
  periods: number
}

/** How many complete periods a limit suggestion looks back over (design §7). */
const SUGGESTION_PERIODS = 6

export function createBudgetEngine(): BudgetEngine {
  const versions = memo(budgetVersionsOf)
  const definitions = memo(definitionsOf)
  const budgets = memo(live<Budget>)
  const transactions = memo(live<Transaction>)
  const tags = memo(tagIndexOf)
  const arrangements = memo(arrangementsOf)
  const overrides = memo(overridesOf)
  const moves = memo(movesOf)
  const salaryDays = memo(salaryDaysOf, sameSalaryDays)
  const periodInputs = memo(periodInputsOf)
  const spans = memo(spansOf)
  const horizon = memo(horizonOf)
  const periodLists = memo(periodListsOf)
  const effective = memo(
    (v: ReadonlyMap<ShortId, Versions>, inputs: PeriodInputs) => effectiveVersionsOf(v, inputs),
    sameVersions,
  )
  const ruleContext = memo(
    (tagList: readonly Tag[], effectiveVersions: ReadonlyMap<ShortId, Versions>) =>
      makeRuleContext(
        tagList,
        (id, day) => lastSettingsAt(effectiveVersions.get(id) ?? [], day)?.rule ?? null,
      ),
  )
  const placements = memo(placementsOf)
  const counts = memo(countsOf)
  const rows = memo(rowsOf)
  const totals = memo(totalsOf)
  const ledger = memo(ledgerOf)
  const ratesNeeded = memo(ratesNeededOf)
  const views = memo(viewsOf)
  const groupTotals = memo(groupTotalsOf)
  const result = memo(
    (
      budgetViews: ReadonlyMap<ShortId, BudgetView>,
      groups: ReadonlyMap<ShortId, Total | null>,
      needed: RateNeed[],
      stage: LedgerStage,
      orders: readonly VersionInput<Arrangement>[],
      counted: ReadonlyMap<UUID, BudgetCountValues>,
      inRange: ReadonlyMap<ShortId, BudgetPeriodView[]>,
    ): EngineResult => ({
      budgets: budgetViews,
      group_totals: groups,
      rates_needed: needed,
      dropped_moves: stage.ledger.dropped_moves,
      missing_rates: stage.ledger.missing_rates,
      arrangements: orders,
      counts: counted,
      in_range: inRange,
    }),
  )

  /** The stages `compute` and `preview` share: each budget's versions as they apply, and the rule context over them. */
  function applied(s: EngineSnapshot) {
    const v = versions(s.budgetVersions)
    const liveTransactions = transactions(s.transactions)
    const defs = definitions(s.periodVersions)
    const inputs = periodInputs(
      defs,
      s.periodStarts,
      salaryDays(liveTransactions, defs, s.tags, v),
      s.journeyDates,
      s.today,
    )
    const eff = effective(v, inputs)
    const sp = spans(eff)
    return {
      v,
      liveTransactions,
      index: tags(s.tags),
      inputs,
      sp,
      eff,
      ctx: ruleContext(s.tags, eff),
    }
  }

  return {
    compute(s) {
      const { liveTransactions, index, inputs, sp, eff, ctx } = applied(s)
      // Two strings, not the object: a fresh but equal range keeps the memoized stages.
      const rangeFrom = s.rangeShown?.from ?? null
      const rangeTo = s.rangeShown?.to ?? null
      const ledgerMoves = moves(s.moves)
      const lists = periodLists(sp, inputs, horizon(sp, inputs, s.shownDate, ledgerMoves, rangeTo))
      const orders = arrangements(s.arrangements, inputs)
      const placed = placements(
        liveTransactions,
        budgets(s.budgets),
        eff,
        ctx,
        overrides(s.overrides),
        orders,
        index,
      )
      const t = totals(rows(placed, s.rates, index), lists, eff, s.today)
      const stage = ledger(t, ledgerMoves, eff, s.rates, s.today, s.shownDate)
      const { views: budgetViews, inRange } = views(
        budgets(s.budgets),
        t,
        eff,
        stage,
        s.rates,
        s.shownDate,
        s.historyLength,
        rangeFrom,
        rangeTo,
      )
      return result(
        budgetViews,
        groupTotals(budgetViews, orders, s.shownDate),
        ratesNeeded(t, stage, s.rates, s.today),
        stage,
        orders,
        counts(placed),
        inRange,
      )
    },
    preview(s, settings, range, owner, groupId) {
      const { liveTransactions, index, ctx, inputs, eff } = applied(s)
      const others: OtherBudgets = {
        budgets: budgets(s.budgets),
        effective: eff,
        overrides: overrides(s.overrides),
        arrangements: arrangements(s.arrangements, inputs),
      }
      return previewCount(liveTransactions, index, ctx, s, settings, range, owner, groupId, others)
    },
    suggest(s, settings, owner, definition) {
      const { liveTransactions, index, ctx, inputs } = applied(s)
      let periods: PeriodContext | null = null
      if (definition !== undefined) {
        periods = {
          versions: [{ from: s.today, value: definition }],
          starts: [],
          budgetId: null,
          salaryDays: [],
          journeyDates: () => null,
          today: s.today,
        }
      } else if (settings.period_id !== null && inputs.definitions.has(settings.period_id)) {
        periods = contextsFor(inputs, null)(settings.period_id)
      }
      return suggestionCount(liveTransactions, index, ctx, s, settings, periods, owner)
    },
    countsFor(s, t) {
      const { index, inputs, eff, ctx } = applied(s)
      // `t` alone, through the placing `compute` does; the memoized stages
      // are asked with the snapshot's own inputs, so what they keep stays.
      const placed = placementsOf(
        [t],
        budgets(s.budgets),
        eff,
        ctx,
        overrides(s.overrides),
        arrangements(s.arrangements, inputs),
        index,
      )
      return countsOf(placed).get(t.id) ?? EMPTY_COUNTS
    },
    countedFor(s, t) {
      const { index, inputs, eff, ctx } = applied(s)
      const placed = placementsOf(
        [t],
        budgets(s.budgets),
        eff,
        ctx,
        overrides(s.overrides),
        arrangements(s.arrangements, inputs),
        index,
      )
      const amounts = amountContexts(index, () => RateTable.empty)
      const out = new Map<ShortId, Map<string, number>>()
      for (const [id, seeds] of placed) {
        for (const seed of seeds) {
          if (!seed.placement.counted) continue
          const sign = seed.signs.get(id) ?? 0
          const part = countPart(
            t,
            seed.part,
            seed.settings.flow,
            intoOf(seed.settings),
            seed.settings.options,
            amounts(seed.settings.currency),
          )
          if (part === null) continue
          const value = (part.amount.value / 10 ** part.amount.scale) * sign
          const sums = out.get(id) ?? new Map<string, number>()
          const currency = part.amount.currency
          sums.set(currency, Math.round(((sums.get(currency) ?? 0) + value) * 1e6) / 1e6)
          out.set(id, sums)
        }
      }
      return out
    },
  }
}

/** The period inputs of a snapshot, salary days included, for the lookups below (not memoized). */
function snapshotInputs(s: EngineSnapshot, versions: ReadonlyMap<ShortId, Versions>): PeriodInputs {
  const definitions = definitionsOf(s.periodVersions)
  return periodInputsOf(
    definitions,
    s.periodStarts,
    salaryDaysOf(live(s.transactions), definitions, s.tags, versions),
    s.journeyDates,
    s.today,
  )
}

/** The budget's periods overlapping [from, to], as the engine works them out (for Spread and the pages). */
export function periodsOf(
  s: EngineSnapshot,
  budgetId: ShortId,
  from: string,
  to: string,
): PeriodRange[] {
  const versions = budgetVersionsOf(s.budgetVersions)
  const own = versions.get(budgetId)
  if (own === undefined) return []
  const inputs = snapshotInputs(s, versions)
  const applied = effectiveVersionsOf(new Map([[budgetId, own]]), inputs).get(budgetId) ?? []
  return budgetPeriodsBetween(budgetSpans(applied), contextsFor(inputs, budgetId), from, to)
}

/**
 * The budget's settings versions as the engine applies them, oldest first:
 * each change on the day it applies from (plan call 47), and any version
 * saved as a period's start on the period start it follows once that start
 * is known (final review L2: while it is an estimate, on its own day, so it
 * keeps following; on its own day too where a manual start decides it,
 * periods.ts rule 4), the versions that apply nowhere left out, each keeping
 * its `follows`. The store edits these, not the saved days, so
 * an edit works on the periods the user sees, and writes the markers back.
 * What is in effect on a day is `versionsInEffect`'s.
 */
export function effectiveVersions(
  s: EngineSnapshot,
  budgetId: ShortId,
): FollowingVersion<BudgetSettings | null>[] {
  const versions = budgetVersionsOf(s.budgetVersions)
  const own = versions.get(budgetId)
  if (own === undefined) return []
  const one = new Map([[budgetId, own]])
  return [...(effectiveVersionsOf(one, snapshotInputs(s, versions), true).get(budgetId) ?? [])]
}

/**
 * The budget's settings versions exactly as the engine computes with them,
 * oldest first: each on the day it applies from, a start that awaits a
 * salary included (`effectiveVersionsOf`, not for writing), so the settings
 * in effect on a day are those its periods and rows go by. Read these for
 * what is in effect; edits write `effectiveVersions` back instead, which
 * keep a version saved as a period's start on its saved day while that
 * start is an estimate.
 */
export function versionsInEffect(
  s: EngineSnapshot,
  budgetId: ShortId,
): VersionInput<BudgetSettings | null>[] {
  const versions = budgetVersionsOf(s.budgetVersions)
  const own = versions.get(budgetId)
  if (own === undefined) return []
  const one = new Map([[budgetId, own]])
  return [...(effectiveVersionsOf(one, snapshotInputs(s, versions)).get(budgetId) ?? [])]
}

/**
 * The budget's settings versions on the days the engine applies them, oldest
 * first, as `versionsInEffect` places them (a change a restart moved is on
 * the day it lands), each with its own settings: a stretch with no period
 * keeps each version's limit, which only the computing merges. What a
 * budget's page lists as its changes (History).
 */
export function versionsAsListed(
  s: EngineSnapshot,
  budgetId: ShortId,
): VersionInput<BudgetSettings | null>[] {
  const versions = budgetVersionsOf(s.budgetVersions)
  const own = versions.get(budgetId)
  if (own === undefined) return []
  const one = new Map([[budgetId, own]])
  return [
    ...(effectiveVersionsOf(one, snapshotInputs(s, versions), false, true).get(budgetId) ?? []),
  ]
}

/** What a draft rule would count over a range (the budget form's live count, §10.4). */
export interface RulePreview {
  transactions: number // distinct transactions with a part counted
  total: Total // in the settings' currency
  /**
   * The part of `total` the counting policy would not count in this budget:
   * what a group above keeps out of its group, and what an earlier budget of
   * a group that counts once took, by the arrangement in effect on each
   * part's accounted date (where the page places it). Forced rows are not counted either way.
   */
  kept_out: Total
}

/**
 * The parts `settings` would count over `range`, before groups and overrides
 * (the budget form's live count, §10.4): every live transaction part whose
 * counting date (by `settings.options.date`) lies in `range`, only up to
 * today with later_dated off, that the rule matches and the flow counts
 * (sign ≠ 0). `owner` is the budget the rule is for (null for a new one), so
 * a rule reaching it again matches nothing there, as in the engine.
 * `kept_out` is what of that the groups would not count in the budget: it sits
 * at its own place when `groupId` is its group on the day, otherwise last in
 * `groupId` (below the groups for null); `groupId` left out means the owner's
 * group on each day (a new budget: below the groups). Another
 * budget's rule is the one the engine applies on the day (its versions moved
 * to the period starts they apply from), so the count agrees with the gauges;
 * amounts convert at the rate of the day they happened.
 *
 * On an engine of its own, so it works every stage out afresh: the store asks
 * its engine's `preview`, which keeps them.
 */
export function previewOf(
  s: EngineSnapshot,
  settings: BudgetSettings,
  range: PeriodRange,
  owner: ShortId | null,
  groupId?: ShortId | null,
): RulePreview {
  return createBudgetEngine().preview(s, settings, range, owner, groupId)
}

/** What the counting policy needs of the other budgets to place a draft's parts. */
interface OtherBudgets {
  budgets: readonly Budget[]
  effective: ReadonlyMap<ShortId, Versions>
  overrides: ReadonlyMap<string, 'in' | 'out'>
  arrangements: readonly VersionInput<Arrangement>[]
}

const DRAFT_ID = 'draft' as ShortId

function previewCount(
  transactions: readonly Transaction[], // live ones
  tags: TagIndex,
  ctx: RuleContext,
  s: EngineSnapshot,
  settings: BudgetSettings,
  range: PeriodRange,
  owner: ShortId | null,
  groupId: ShortId | null | undefined,
  others: OtherBudgets,
): RulePreview {
  const amount: AmountContext = {
    currency: settings.currency,
    isIncomeCategory: (id) => tags.isIncome(id),
    rateFor: (day) => s.rates.tableFor(day),
  }
  const into = intoOf(settings)
  // The draft stands where the form puts it; the rest of the policy is the engine's own.
  const draftId = owner ?? DRAFT_ID
  const policy = groupsPolicy(
    groupId === undefined
      ? others.arrangements
      : others.arrangements.map((a) => ({ ...a, value: placeInGroup(a.value, draftId, groupId) })),
  )
  const otherAmounts = amountContexts(tags, () => RateTable.empty)
  const counted: CountedAmount[] = []
  const keptOut: CountedAmount[] = []
  const ids = new Set<UUID>()
  for (const t of transactions) {
    const day = countingDate(t, settings.options.date)
    if (!holds(range, day) || (!settings.options.later_dated && day > s.today)) continue
    const accounted = countingDate(t, 'accounted')
    let counting: { id: ShortId; settings: BudgetSettings; day: string }[] | null = null
    t.categories.forEach((_, part) => {
      if (!ruleMatches(settings.rule, t, part, day, ctx, owner)) return
      const found = countPart(t, part, settings.flow, into, settings.options, amount)
      if (found === null || found.sign === 0) return
      counted.push(found)
      ids.add(t.id)
      // The other budgets that list the part, as `placementsOf` finds them (forced rows included).
      counting ??= others.budgets.flatMap((b) => {
        if (b.id === owner) return []
        const at = countingSettings(others.effective.get(b.id) ?? [], accounted, happenedOn(t))
        return at === null ? [] : [{ id: b.id, settings: at.settings, day: at.day }]
      })
      const candidates: PolicyCandidate[] = [{ budget_id: draftId, matches: true, forced: null }]
      for (const other of counting) {
        const forced = others.overrides.get(pairKey(other.id, t.id)) ?? null
        const matches = ruleMatches(other.settings.rule, t, part, other.day, ctx, other.id)
        if (!matches && forced === null) continue
        const o = other.settings
        if (countPart(t, part, o.flow, intoOf(o), o.options, otherAmounts(o.currency)) === null) {
          continue
        }
        candidates.push({ budget_id: other.id, matches, forced })
      }
      const mine = policy.place(accounted, candidates).find((p) => p.budget_id === draftId)
      if (mine !== undefined && !mine.counted) keptOut.push(found)
    })
  }
  return {
    transactions: ids.size,
    total: totalOf(counted, settings.currency),
    kept_out: totalOf(keptOut, settings.currency),
  }
}

/**
 * The limit suggested for `settings` (design §7, phase 1's placeholder): the
 * median, rounded to 10, of what the rule as drafted counts (before groups
 * and overrides, as `previewOf`) in the last six complete, full-length
 * periods of its named period before the one holding today, from the first
 * transaction on, before the budget's start too: a new budget gets one from
 * the spending before it. Periods the calendar or a version cuts short are
 * left out, and so is one whose total lacks a rate. `definition` stands for
 * a named period the save will make. Null with no named period, or none of
 * its periods complete.
 */
export function suggestionOf(
  s: EngineSnapshot,
  settings: BudgetSettings,
  owner: ShortId | null,
  definition?: PeriodDefinition,
): LimitSuggestion | null {
  return createBudgetEngine().suggest(s, settings, owner, definition)
}

function suggestionCount(
  transactions: readonly Transaction[], // live ones
  tags: TagIndex,
  ctx: RuleContext,
  s: EngineSnapshot,
  settings: BudgetSettings,
  periods: PeriodContext | null,
  owner: ShortId | null,
): LimitSuggestion | null {
  if (periods === null) return null
  let earliest: string | null = null
  for (const t of transactions) {
    const day = countingDate(t, settings.options.date)
    if (earliest === null || day < earliest) earliest = day
  }
  if (earliest === null) return null
  const holding = periodsBetween(periods, s.today, s.today)[0]
  const last = addDays(holding?.start ?? s.today, -1)
  if (last < earliest) return null
  // Every complete, full-length period: one lacking a rate is left out below,
  // and an older one takes its place (GAUGE-17.3).
  const ranges = periodsBetween(periods, earliest, last).filter(
    (r) => r.end !== null && r.end <= last && !r.cut_short,
  )
  if (ranges.length === 0) return null
  const amount: AmountContext = {
    currency: settings.currency,
    isIncomeCategory: (id) => tags.isIncome(id),
    rateFor: (day) => s.rates.tableFor(day),
  }
  const into = intoOf(settings)
  const held = ranges.map((): Transaction[] => [])
  for (const t of transactions) {
    const k = rangeHolding(ranges, countingDate(t, settings.options.date))
    if (k >= 0) held[k]!.push(t)
  }
  // Newest first, until six periods have a total with no rate missing.
  const spending: number[] = []
  for (let k = ranges.length - 1; k >= 0 && spending.length < SUGGESTION_PERIODS; k--) {
    const counted: CountedAmount[] = []
    for (const t of held[k]!) {
      const day = countingDate(t, settings.options.date)
      t.categories.forEach((_, part) => {
        if (!ruleMatches(settings.rule, t, part, day, ctx, owner)) return
        const found = countPart(t, part, settings.flow, into, settings.options, amount)
        if (found !== null && found.sign !== 0) counted.push(found)
      })
    }
    const total = totalOf(counted, settings.currency)
    if (total.value !== null && total.missing_rates.length === 0) spending.push(total.value)
  }
  const value = suggestLimit(spending.reverse())
  return value === null ? null : { value, periods: spending.length }
}

/** The index of the range in `ranges` (in order, none overlapping) that holds `day`, or -1. */
function rangeHolding(ranges: readonly PeriodRange[], day: string): number {
  let low = 0
  let high = ranges.length - 1
  while (low <= high) {
    const mid = (low + high) >> 1
    const r = ranges[mid]!
    if (day < r.start) high = mid - 1
    else if (r.end !== null && day > r.end) low = mid + 1
    else return mid
  }
  return -1
}

/**
 * The day "the next period" after `end` is saved as, on the named period
 * (for one budget's own starts, or none): the day after `end`, or while that
 * start awaits a salary its expected start, which the engine follows to the
 * actual one (`nextPeriodDay`, final review L2).
 */
export function nextPeriodDayOf(
  s: EngineSnapshot,
  periodId: ShortId,
  budgetId: ShortId | null,
  end: string,
): string {
  const inputs = snapshotInputs(s, budgetVersionsOf(s.budgetVersions))
  if (!inputs.definitions.has(periodId)) return addDays(end, 1)
  return nextPeriodDay(contextsFor(inputs, budgetId)(periodId), end)
}

/**
 * The named period's definitions as they apply, oldest first, for the store
 * to edit (`effectiveDefinitions`): a version saved as a period's start and
 * dated on an expected payday is on the salary's day once it came, on its
 * own day while it is awaited or while a manual start decides where it
 * lands; each keeps its `follows`.
 */
export function definitionsAsApplied(
  s: EngineSnapshot,
  periodId: ShortId,
): FollowingVersion<PeriodDefinition>[] {
  const inputs = snapshotInputs(s, budgetVersionsOf(s.budgetVersions))
  if (!inputs.definitions.has(periodId)) return []
  return effectiveDefinitions(contextsFor(inputs, null)(periodId))
}

/**
 * The named period's own range holding `day`: its definitions, salary
 * arrivals and the manual starts for the whole period, never a budget's cut
 * or its own manual starts. Null when the period does not run on `day`.
 */
export function namedPeriodAt(
  s: EngineSnapshot,
  periodId: ShortId,
  day: string,
): PeriodRange | null {
  const inputs = snapshotInputs(s, budgetVersionsOf(s.budgetVersions))
  if (!inputs.definitions.has(periodId)) return null
  return periodsBetween(contextsFor(inputs, null)(periodId), day, day)[0] ?? null
}
