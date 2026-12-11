import type { ShortId } from '@/db/shortId'
import { addDays } from '@/money/dates'
import type { FollowingVersion } from './repository'
import type { PeriodDefinition, PeriodRange, PeriodStart, StartRuns, Weekday } from './types'
import { latestSaved, latestSavedKeepingFollows } from './versions'

// How a named period cuts time into ranges (design §6, §7.1). Days are
// 'YYYY-MM-DD' civil dates, compared as text; nothing is stored, every range
// is computed from the period's definitions, its manual starts, the salary
// days and today.
//
// 1. Calendar kinds give regular starts. `months`: on `day` (past a month's
//    end, its last day) every `every` months counted from `anchor`, moved by
//    `weekend_shift` when it falls on a `weekend` day (to the previous working
//    day, the next one, or not at all; a week of weekend days moves nothing).
//    `years`: on `month`/`day` (Feb 29 → Feb 28 in other years) every `every`
//    years from `anchor`. `calendar_weeks`: on `week_start` every `every` weeks
//    from the week holding `anchor`, cut at each month's end when
//    `cut_at_month_end` (every piece of a cut week is cut short, full_days
//    7·every). `month_weeks`: on the 1st, 8th, 15th, 22nd and 29th (the 29–end
//    piece cut short, full_days 7; none in a 28-day February). Chains: `days`
//    every `every` days and `week_chain` every 7·`every` days from `anchor`.
//    One-offs: `range` and `journey` give one range and a day outside it has
//    none; a journey with no end gives `end: null, full_days: null`, one with
//    no start (or an end before its start, like a range) gives none. Every
//    recurring kind also runs back before its anchor. An `every` below 1
//    counts as 1.
// 2. Salary months (`salary` set): for each month the expected day E is the
//    fixed day after the weekend shift; the window is [E − days_before,
//    E + days_after]. The period starts on the first salary day inside the
//    window (one dated after today counts too: a salary booked ahead has
//    arrived); with none and the window over (today > E + days_after), on E.
//    For the first month whose window is not over and has no salary yet, the
//    running period ends today when today ≥ E, else on E − 1, and the next
//    one starts the day after; every later boundary sits on its expected day.
//    A boundary from that month or a later one is estimated, and so is every
//    range it starts or ends (design §7.1). The starts are the set of days the
//    months give: windows so wide that two months find the same salary make
//    one period of the two.
// 3. Versions: each version after the first starts a period on its `from`
//    (D); the first also governs every day before its `from`. A version
//    saved as the start of its period (`follows`: "from the next period"
//    and the other period-relative choices) and dated on a regular expected
//    start of the definition before it (its expected payday, the weekend
//    shift applied, salary and manual starts left out) names that period,
//    not the day (final review L2): it applies from the actual start
//    nearest to D (`nearestPeriodStart` over the versions before it: the
//    salary's day, early or late, or tomorrow while a late one is awaited),
//    never before the first version. A D that manual starts decide lands
//    by rule 4. Any other D stays where it is, and so does an unmarked
//    version's, whatever its day (L3's copy). Where two
//    versions then start on one day, the one saved for the later `from`
//    wins (as budgets' settings changes do).
//    `days` and
//    `week_chain` count from D. For calendar kinds, when D is not a regular
//    start of the new definition, the range from D to the next regular start
//    is cut short with full_days = that of the new definition's regular range
//    holding D; the range D cuts off at its end is cut short with its own
//    full_days. One-offs are clipped to their version's stretch the same way.
//    A boundary a version sets is never estimated.
// 4. Manual starts (those for the whole period, plus this budget's own; on a
//    day with both, the budget's own says how long it runs). A start D in a
//    recurring stretch ends the range running on D − 1 there, cut short and
//    keeping its full_days; R is the regular range holding D (salary starts
//    included; a month-end cut of calendar weeks and the 1st of month weeks
//    are regular starts like any other) and L its full_days, its length
//    unless the calendar cuts it. How long the range from D runs is the
//    start's `runs`:
//    - 'to_period_end' (a start stored without `runs` too): to R's end, cut
//      short with full_days L, so the running range, R's first piece, is cut
//      short with L as well. A start on R's first day changes nothing.
//    - 'one_period': one full period, not cut short. On R's first day, when
//      the calendar leaves R whole, that is R itself and changes nothing (a
//      payday the weekend moved, the 31st's clamped day). From any other
//      day: months and years kinds to the day before the same day `every`
//      months or years later, or to the last day of that month when it has
//      no such day (from 31 Oct to 30 Nov; a start on a month's last day
//      that the definition's day passes counts from that day), week kinds
//      7 × `every` days, `days` `every` days. The day after it, unless it is
//      a regular start, starts a range to the end of the regular range
//      holding it, cut short with that range's full_days; then the regular
//      rule.
//    Where a day lands once manual starts exist (`nearestPeriodStart`; a
//    range that is a regular range changed nothing and counts as no manual
//    one), one rule (rulings of 18 Nov; PERIOD-13.5 of 10 Dec). What was
//    saved as a period's start (`followedIn`) lands the same way in the
//    first three cases, a salary's own day included, and keeps any other
//    day (rule 3):
//    - a regular expected start (the payday "the next period" is saved as)
//      that an early salary replaced, so that with no manual starts it lands
//      on an earlier start, the salary's day: that day, while it still
//      starts a range, whatever restart comes after it, on the payday or
//      later (PERIOD-13.5, option A, Pavel, 10 Dec: what already applied
//      stays applied). With the payday on the 25th and the salary on
//      20 Nov, a restart on 22, 25 or 26 Nov leaves what was saved for
//      25 Nov on 20 Nov. One full period from before the salary that holds
//      its day leaves that day no start, and the next case decides. What
//      `keptOffEarlySalary` keeps off (option C: a choice made from a
//      restart's period, which carries that restart's date, or something
//      saved between) lands as with no such move (the `early` switch);
//    - a period start of its own (a start with no manual starts: a regular
//      start, a salary's, a version's; or a regular expected start, the
//      payday "the next period" is saved as while the salary is awaited,
//      however the salary then comes): held by a manual start's range, the
//      first start after it, never the manual start before it; else like
//      any other day, the restarts' starts counted;
//    - a day that only an earlier restart made a start (the day after a
//      full period), and that is no longer a start: the first start after
//      the restart that made it, the start that follows the stretch it
//      closed, whatever regular start lies between (after one full period
//      from 18 Nov, 18 Dec goes to a second restart on 3 Dec or on 25 Nov,
//      whichever choice it makes). The restart that made it is the latest
//      manual start, by date, after which the day still starts a range when
//      only the manual starts up to it count: the one whose stretch it
//      closed (full periods from 29 and 30 Jan both end on 28 Feb; 1 Mar
//      closes the one from 30 Jan). Any number of restarts follow this rule;
//    - any other day: the nearest start, by call 47's rule with the
//      restarts' starts counted (inside a full period from 18 Nov, 2 Dec
//      goes to 18 Nov, 10 Dec to 18 Dec).
//    So what was saved for a period's start (a definition, rule 3; through
//    the engine, a budget's settings change, page order, archive, unarchive
//    or switch) is never pulled back onto a restart, and never pushed past
//    a later one: under 'one_period', what was saved for a regular start
//    inside the full period applies from the start after it. Written back
//    (`effectiveDefinitions`, and the engine's versions for writing), a day
//    whose landing a manual start decides stays as saved, as one whose
//    start is an estimate does, so it lands anew when the starts change; a
//    payday an early salary replaced lands as it would with no manual
//    start, so it is written on the salary's day, as with none.
//    A chain's R is a range of its own grid (from its anchor, or from its
//    version's `from`, rule 3): 'one_period' counts its one range from D,
//    and after it the chain is back on its own grid, in both choices. In a
//    one-off, a manual start inside the range splits it, whatever its
//    `runs` (a one-off has no length to repeat): each piece is cut short
//    with full_days = the whole range's length, except in a journey with no
//    end yet (rule 5); one outside it is ignored. The app makes no such
//    start (the store refuses a start in a one-off, which has its own
//    dates); one stored before that rule is read this way. A manual start
//    on a version's `from` changes nothing.
// 5. A range that is not cut short has full_days = its own length. An
//    open-ended range cut at an edge is not cut short either, having no full
//    length to prorate against: its full_days is its own length, or null
//    while it is still open.

export interface PeriodContext {
  /** One named period's definitions, by `from`; the first also governs every day before its `from`. */
  versions: readonly FollowingVersion<PeriodDefinition>[]
  /**
   * Manual starts; those whose budget_id is neither null nor `budgetId` are
   * ignored. Left out, `runs` is 'to_period_end'.
   */
  starts: readonly (Pick<PeriodStart, 'budget_id' | 'date'> & Partial<Pick<PeriodStart, 'runs'>>)[]
  /** null = the named period itself. */
  budgetId: ShortId | null
  /** Sorted days of transactions matching the salary rule (the engine supplies them). */
  salaryDays: readonly string[]
  /** null = no start yet. */
  journeyDates(id: ShortId): { start: string; end: string | null } | null
  today: string
}

/** The range holding `day`, or null when no period runs on it. */
export function periodAt(ctx: PeriodContext, day: string): PeriodRange | null {
  return periodsBetween(ctx, day, day)[0] ?? null
}

/** The ranges overlapping [from, to], whole, in order. */
export function periodsBetween(ctx: PeriodContext, from: string, to: string): PeriodRange[] {
  return piecesBetween(ctx, stretchesOf(ctx), from, to).map((piece) => ({
    start: piece.start,
    end: piece.end,
    cut_short: piece.cut_short,
    full_days: piece.full_days,
    estimated: piece.startEstimated || piece.endEstimated,
  }))
}

/** The pieces of `stretches` overlapping [from, to], whole, in order. */
function piecesBetween(
  ctx: PeriodContext,
  stretches: readonly Stretch[],
  from: string,
  to: string,
): Piece[] {
  const pieces: Piece[] = []
  if (to < from) return pieces
  for (const stretch of stretches) {
    if (stretch.first !== null && stretch.first > to) break
    if (stretch.last !== null && stretch.last < from) continue
    const a = stretch.first !== null && stretch.first > from ? stretch.first : from
    const b = stretch.last !== null && stretch.last < to ? stretch.last : to
    pieces.push(...piecesOf(ctx, stretch, a, b))
  }
  return pieces
}

/** A period start, and whether it hangs on a salary not arrived yet. */
export interface PeriodStartDay {
  day: string
  estimated: boolean
}

/**
 * The period start nearest to `day`, the later one on a tie: its starts as
 * `periodsBetween` gives them (regular starts, salary arrivals, manual
 * starts for the whole period or the context's budget), except where the
 * manual starts decide (rule 4): a regular expected start that an early
 * salary replaced keeps the salary's day while it is still a start,
 * whatever restart follows it (PERIOD-13.5); on a day that is no start and
 * that a range started later holds, a period start of its own (one with no
 * manual starts, or a regular expected start) held by a manual start's
 * range never takes that manual start, but the first start after it,
 * however far (`day` itself when none follows); a day that only an earlier
 * restart made a start takes the first start after the restart that made
 * it.
 */
export function nearestPeriodStart(
  ctx: PeriodContext,
  day: string,
  early = true,
): PeriodStartDay {
  return nearestStartIn(ctx, stretchesOf(ctx), day, early)
}

function nearestStartIn(
  ctx: PeriodContext,
  stretches: readonly Stretch[],
  day: string,
  early = true,
): PeriodStartDay {
  const holding = piecesBetween(ctx, stretches, day, day)[0]
  const decided = restartsLanding(ctx, stretches, day, holding, early)
  if (decided !== null) return decided
  // Any other day goes by the nearest start.
  // The start on or before the day: of the range holding it, or of the last
  // one before it (a one-off's gap; ten years back at most).
  let before = startOf(holding)
  if (before === null) {
    const earlier = piecesBetween(ctx, stretches, addDays(day, -3660), day)
    before = startOf(earlier[earlier.length - 1])
  }
  // The first start after it; only one as near as `before` can win.
  const reach = before === null ? 3660 : daysBetween(before.day, day) - 1
  const after =
    reach > 0
      ? startOf(
          piecesBetween(ctx, stretches, addDays(day, 1), addDays(day, reach)).find(
            (p) => p.start > day,
          ),
        )
      : null
  if (before === null || after === null) return before ?? after ?? { day, estimated: false }
  return daysBetween(day, after.day) <= daysBetween(before.day, day) ? after : before
}

const startOf = (p: Piece | undefined): PeriodStartDay | null =>
  p === undefined ? null : { day: p.start, estimated: p.startEstimated }

/**
 * Where `day` lands because of the manual starts (rule 4), or null where the
 * nearest-start rule decides: a regular expected start that an early salary
 * replaced, to the salary's day while it is still a start, whatever restart
 * follows it (`earlierStartKept`, PERIOD-13.5); else, held past the first
 * day of `holding`, a period start of its own (a start with no manual
 * starts, or an expected start: what "the next period" is saved as while a
 * salary is awaited) that a manual start's range holds goes to the first
 * start after it, the period after the restart; a start only an earlier
 * restart made, and no start any more, to the first start after the restart
 * that made it.
 */
function restartsLanding(
  ctx: PeriodContext,
  stretches: readonly Stretch[],
  day: string,
  holding: Piece | undefined,
  early = true,
): PeriodStartDay | null {
  if (holding === undefined || !restarted(stretches)) return null
  const replaced = early ? earlierStartKept(ctx, stretches, day) : null
  if (replaced !== null) return replaced
  if (holding.start >= day) return null
  if (!ownStart(ctx, stretches, day)) return afterRestartThatMade(ctx, stretches, day)
  if (!holding.manual) return null
  const last = holding.end ?? addDays(day, 3659)
  const next = piecesBetween(ctx, stretches, addDays(day, 1), addDays(last, 1)).find(
    (p) => p.start > day,
  )
  return startOf(next) ?? { day, estimated: false }
}

/**
 * For a regular expected start `day` (the payday "the next period" is saved
 * as) that lands on an earlier start with no manual starts counted, an early
 * salary's day, that start while it still starts a range; else null
 * (PERIOD-13.5, option A: Pavel, 10 Dec). What already applied stays
 * applied: a restart after the salary's day, on the payday or after it,
 * never takes it off the salary's day. A restart whose range holds the
 * salary's day (one full period from before it) leaves it no start, and the
 * rest of rule 4 decides.
 */
function earlierStartKept(
  ctx: PeriodContext,
  stretches: readonly Stretch[],
  day: string,
): PeriodStartDay | null {
  if (!isExpectedStartIn(ctx, stretches, day)) return null
  const bare = nearestStartIn(ctx, withoutRestarts(stretches), day)
  if (bare.day >= day || bare.estimated) return null
  return piecesBetween(ctx, stretches, bare.day, bare.day)[0]?.start === bare.day ? bare : null
}

/**
 * The early salary's day that what was saved for `day` applies from, with
 * restarts or none (PERIOD-13.5): `day` a regular expected start that an
 * early salary replaced, while the salary's day still starts a range; else
 * null. The engine moves a version there only when `keptOffEarlySalary`
 * does not keep it off.
 */
export function earlySalaryStart(ctx: PeriodContext, day: string): string | null {
  return earlierStartKept(ctx, stretchesOf(ctx), day)?.day ?? null
}

/**
 * Whether what is saved for `day`, an expected payday that an early salary
 * on `early` replaced, stays off that salary's day and lands as with
 * `early` false (PERIOD-13.5, option C; A2 round 4):
 * - its marker holds it: the manual start on `restart` it was chosen from
 *   still lives (the whole period's, or the context's budget's own) and
 *   `early` is before it; or
 * - another version of the same timeline is saved for a day after `early`
 *   and before `day` (`savedDays`), something the user chose there. One on
 *   the salary's day itself (a budget's own start there) is overridden by
 *   the payday's change, as without a restart.
 */
export function keptOffEarlySalary(
  ctx: PeriodContext,
  early: string,
  day: string,
  restart: string | null | undefined,
  savedDays: readonly string[],
): boolean {
  if (
    restart !== null &&
    restart !== undefined &&
    early < restart &&
    ctx.starts.some(
      (s) => s.date === restart && (s.budget_id === null || s.budget_id === ctx.budgetId),
    )
  ) {
    return true
  }
  return savedDays.some((d) => d > early && d < day)
}

/** The context with no manual starts: where things land had nothing been started by hand. */
export function withoutManualStarts(ctx: PeriodContext): PeriodContext {
  if (ctx.starts.length === 0) return ctx
  let bare = bareContexts.get(ctx)
  if (bare === undefined) bareContexts.set(ctx, (bare = { ...ctx, starts: [] }))
  return bare
}

/** Each context's `withoutManualStarts`, made once: a context is never changed. */
const bareContexts = new WeakMap<PeriodContext, PeriodContext>()

/** The stretches with no manual starts: the ranges as they would be had nothing been started by hand. */
function withoutRestarts(stretches: readonly Stretch[]): readonly Stretch[] {
  return stretches.every((s) => s.starts.length === 0)
    ? stretches
    : stretches.map((s) => ({ ...s, starts: [] }))
}

/** Whether any stretch has a manual start. */
function restarted(stretches: readonly Stretch[]): boolean {
  return stretches.some((s) => s.starts.length > 0)
}

/**
 * Whether `day` is a period start of its own, whatever is started by hand: a
 * start with no manual starts (a regular start, a salary's, a version's) or
 * a regular expected start (the payday "the next period" is saved as while
 * the salary is awaited).
 */
function ownStart(ctx: PeriodContext, stretches: readonly Stretch[], day: string): boolean {
  return startsWithoutRestarts(ctx, stretches, day) || isExpectedStartIn(ctx, stretches, day)
}

/**
 * For `day`, no start of its own and no start now: when an earlier restart
 * made it a start (the day after a full period), the first start after that
 * restart, the start that follows the stretch it closed; else null. The
 * restart that made it is the latest manual start, by date, that `day`
 * still starts a range after when only the manual starts up to it count:
 * the one whose stretch it closed (two full periods from 29 and 30 Jan both
 * end on 28 Feb; 1 Mar closes the one from 30 Jan).
 */
function afterRestartThatMade(
  ctx: PeriodContext,
  stretches: readonly Stretch[],
  day: string,
): PeriodStartDay | null {
  const before = stretches
    .flatMap((s) => s.starts.map((m) => m.date))
    .filter((date) => date < day)
    .sort(compare)
  // With none of them the day is no start (no start of its own), and with all of them neither
  // (no start now, and those after it change nothing on it): only the ones in between can,
  // tried from the latest.
  for (const made of before.slice(0, -1).reverse()) {
    const upTo = stretches.map((s) =>
      s.starts.some((m) => m.date > made)
        ? { ...s, starts: s.starts.filter((m) => m.date <= made) }
        : s,
    )
    if (piecesBetween(ctx, upTo, day, day)[0]?.start !== day) continue
    const next = piecesBetween(ctx, stretches, addDays(made, 1), day).find((p) => p.start > made)
    return next === undefined ? null : { day: next.start, estimated: next.startEstimated }
  }
  return null
}

/** Whether `day` starts a range with no manual starts: a regular start, a salary's, a version's. */
function startsWithoutRestarts(
  ctx: PeriodContext,
  stretches: readonly Stretch[],
  day: string,
): boolean {
  return piecesBetween(ctx, withoutRestarts(stretches), day, day)[0]?.start === day
}

/**
 * Whether `day` is a regular expected start of the definition in effect on
 * it: its grid's start (a payday month's expected day after the weekend
 * shift; no salary, no manual start). Never for a one-off.
 */
function isExpectedStartIn(ctx: PeriodContext, stretches: readonly Stretch[], day: string) {
  const stretch = stretches.find(
    (s) => (s.first === null || s.first <= day) && (s.last === null || day <= s.last),
  )
  if (stretch === undefined) return false
  const definition = stretch.definition
  if (definition.kind === 'range' || definition.kind === 'journey') return false
  const regular = definition.kind === 'months' ? { ...definition, salary: null } : definition
  return gridOf(ctx, regular, stretch.first)(day).start === day
}

/**
 * The day that names the period starting the day after `end`: that day; or,
 * while that start hangs on a salary not arrived yet (a payday month awaiting
 * a late salary starts tomorrow, every day anew), its regular expected start,
 * which a version or a span change saved as a period's start (`follows`) and
 * dated on it follows to the actual start (rule 3, final review L2). What
 * "from the next period" is saved as.
 */
export function nextPeriodDay(ctx: PeriodContext, end: string): string {
  const day = addDays(end, 1)
  const stretches = stretchesOf(ctx)
  if (piecesBetween(ctx, stretches, day, day)[0]?.startEstimated !== true) return day
  const stretch = stretches.find(
    (s) => (s.first === null || s.first <= day) && (s.last === null || day <= s.last),
  )
  const definition = stretch?.definition
  if (definition === undefined || definition.kind !== 'months') return day
  return gridOf(ctx, { ...definition, salary: null }, stretch!.first)(day).start
}

/**
 * Where something saved as the start of a period of this named period, and
 * dated `day`, applies from (final review L2): a regular expected start
 * follows the period it names to its actual start (`nearestPeriodStart`:
 * an early salary's day stays it after any restart that follows that day,
 * PERIOD-13.5); a day the manual starts decide (rule 4: a start of its own, such as a
 * salary's day, that a restart holds, or a start only an earlier restart
 * made) goes where a settings change dated on it goes; any other day stays.
 * Null when it stays. The caller asks only for what was saved as a
 * period's start (`follows`, a page order's `period_id`).
 */
export function followedStart(
  ctx: PeriodContext,
  day: string,
  early = true,
): PeriodStartDay | null {
  return followedIn(ctx, stretchesOf(ctx), day, early)
}

function followedIn(
  ctx: PeriodContext,
  stretches: readonly Stretch[],
  day: string,
  early = true,
): PeriodStartDay | null {
  // An expected start follows the period it names (rule 3); a day the manual starts decide
  // (rule 4) follows as a settings change dated on it does; any other day stays.
  const near = isExpectedStartIn(ctx, stretches, day)
    ? nearestStartIn(ctx, stretches, day, early)
    : restartsLanding(ctx, stretches, day, piecesBetween(ctx, stretches, day, day)[0], early)
  return near === null || near.day === day ? null : near
}

/** The number of days from `from` to `to`, both included: ('2026-11-01', '2026-11-30') → 30. */
export function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from) + 1
}

// ---- Stretches: the days each version governs --------------------------------

interface Stretch {
  definition: PeriodDefinition
  first: string | null // the version's `from`; null for the first version, which also governs every earlier day
  last: string | null // the day before the next version's `from`; null for the last version
  starts: ManualStart[] // the manual starts after `first`, up to `last`, by day
}

/** A manual start as the stretches read it: one per day (rule 4). */
interface ManualStart {
  date: string
  runs: StartRuns
}

/** Each context's stretches, worked out once: a context is never changed. */
const stretchCache = new WeakMap<PeriodContext, Stretch[]>()

function stretchesOf(ctx: PeriodContext): Stretch[] {
  let found = stretchCache.get(ctx)
  if (found === undefined) {
    found = stretchesFrom(ctx, placedVersions(ctx, false))
    stretchCache.set(ctx, found)
  }
  return found
}

/**
 * The definitions as they apply, oldest first (rule 3): each placed on the
 * day it applies from, those overridden left out, each keeping its
 * `follows`. `forWriting` keeps a version on its own day while the start it
 * follows is still an estimate, or a manual start decides it (rule 4), so a
 * list written back keeps following the salary and the starts.
 */
export function effectiveDefinitions(ctx: PeriodContext): FollowingVersion<PeriodDefinition>[] {
  return placedVersions(ctx, true)
}

function placedVersions(
  ctx: PeriodContext,
  forWriting: boolean,
): FollowingVersion<PeriodDefinition>[] {
  const versions = [...ctx.versions].sort((x, y) => compare(x.from, y.from))
  const first = versions[0]
  if (first === undefined) return []
  const placed: { from: string; version: FollowingVersion<PeriodDefinition> }[] = []
  versions.forEach((version, i) => {
    let from = version.from
    // Only a version saved as its period's start follows it (Task 0b).
    if (i > 0 && version.follows === true) {
      const before = stretchesFrom(ctx, latestSaved(placed))
      let followed = followedIn(ctx, before, version.from)
      // PERIOD-13.5, option C: what a marker or a definition saved between keeps off the salary.
      const early = earlierStartKept(ctx, before, version.from)?.day
      if (
        early !== undefined &&
        followed?.day === early &&
        keptOffEarlySalary(
          ctx,
          early,
          version.from,
          version.from_restart,
          versions.map((v) => v.from),
        )
      ) {
        followed = followedIn(ctx, before, version.from, false)
      }
      // Written back, a day stays as saved while its start is an estimate or a manual start
      // decides it (rule 4), so it lands anew when the salary comes or the starts change.
      const kept =
        forWriting &&
        followed !== null &&
        (followed.estimated ||
          followedIn(ctx, withoutRestarts(before), version.from)?.day !== followed.day)
      if (followed !== null && followed.day > first.from && !kept) from = followed.day
    }
    placed.push({ from, version })
  })
  return latestSavedKeepingFollows(placed)
}

function stretchesFrom(
  ctx: PeriodContext,
  versions: readonly FollowingVersion<PeriodDefinition>[],
): Stretch[] {
  // One start per day: on a day with both, the budget's own, made for it, says how long it runs.
  const byDay = new Map<string, ManualStart>()
  const own = (s: PeriodContext['starts'][number]) => (s.budget_id === null ? 0 : 1)
  ;[...ctx.starts]
    .filter((s) => s.budget_id === null || s.budget_id === ctx.budgetId)
    .sort((a, b) => own(a) - own(b))
    .forEach((s) => byDay.set(s.date, { date: s.date, runs: s.runs ?? 'to_period_end' }))
  const starts = [...byDay.values()].sort((a, b) => compare(a.date, b.date))
  return versions.map((version, i) => {
    const first = i === 0 ? null : version.from
    const next = versions[i + 1]
    const last = next ? addDays(next.from, -1) : null
    return {
      definition: version.value,
      first,
      last,
      starts: starts.filter(
        (s) => (first === null || s.date > first) && (last === null || s.date <= last),
      ),
    }
  })
}

// ---- Pieces: ranges while they are cut ---------------------------------------

/**
 * A range being cut, with which of its boundaries hangs on a salary not
 * arrived yet, and whether it exists only because of a manual start: it
 * starts on one and is no regular range (rule 4; never the piece after a
 * full period, which ends where a regular range does).
 */
interface Piece {
  start: string
  end: string | null
  cut_short: boolean
  full_days: number | null
  startEstimated: boolean
  endEstimated: boolean
  manual: boolean
}

/** A regular range of a recurring definition: always closed. */
type RegularPiece = Piece & { end: string; full_days: number }

/** A definition's regular range holding a day. */
type Grid = (day: string) => RegularPiece

type OneOff = Extract<PeriodDefinition, { kind: 'range' | 'journey' }>
type Recurring = Exclude<PeriodDefinition, OneOff>
type Months = Extract<PeriodDefinition, { kind: 'months' }>

/** The pieces of one stretch overlapping [a, b], a stretch's subrange. */
function piecesOf(ctx: PeriodContext, stretch: Stretch, a: string, b: string): Piece[] {
  const definition = stretch.definition
  if (definition.kind === 'range' || definition.kind === 'journey') {
    return oneOffPieces(ctx, definition, stretch).filter(
      (p) => p.start <= b && (p.end === null || p.end >= a),
    )
  }
  const at = recurringAt(ctx, definition, stretch)
  const pieces: Piece[] = []
  for (let day = a; ; ) {
    const piece = at(day)
    pieces.push(piece)
    if (piece.end === null || piece.end >= b) return pieces
    day = addDays(piece.end, 1)
  }
}

/** The piece holding a day of a recurring stretch: rules 3 and 4. */
function recurringAt(
  ctx: PeriodContext,
  definition: Recurring,
  stretch: Stretch,
): (day: string) => Piece {
  const regular = gridOf(ctx, definition, stretch.first)
  return (day) => {
    const above = firstAbove(stretch.starts, day)
    const manual = stretch.starts[above - 1] ?? null
    const next = stretch.starts[above]?.date ?? null
    let piece = manual === null ? regular(day) : startedAt(definition, regular, manual, day)
    // The next manual start ends the piece on the day before, cut short (its full length kept).
    if (next !== null && piece.end !== null && piece.end >= next) {
      piece = { ...piece, end: addDays(next, -1), cut_short: true, endEstimated: false }
    }
    return cutTo(piece, stretch.first, stretch.last)
  }
}

/** The piece holding `day`, on or after the manual start `manual` (rule 4). */
function startedAt(definition: Recurring, grid: Grid, manual: ManualStart, day: string): Piece {
  const start = manual.date
  const holding = grid(start)
  if (manual.runs === 'one_period') {
    // From a regular start whose range the calendar leaves whole (a weekend-moved payday, the
    // 31st on 31 Oct), one full period is that range: it changes nothing. From any other day,
    // one full length, manual even on a regular start that it outlasts (a cut week's).
    const own = holding.start === start && !holding.cut_short
    const end = own ? holding.end : onePeriodEnd(definition, start)
    if (day <= end) {
      if (holding.start === start && holding.end === end) return holding
      return { ...whole(start, end, false, false), manual: true }
    }
    // Up to the end of the regular range holding the day after, cut short, unless that day starts one.
    const after = addDays(end, 1)
    const following = grid(after)
    if (following.start === after || day > following.end) return grid(day)
    return { ...following, start: after, cut_short: true, startEstimated: false }
  }
  if (day > holding.end) return grid(day)
  if (holding.start === start) return holding
  return { ...holding, start, cut_short: true, startEstimated: false, manual: true }
}

/**
 * The last day of one full period from `day`: the day before the same day
 * `every` months or years later, or the last day of that month when it has
 * no such day (from 31 Oct, 30 Nov; never a one-day period after it); the
 * day before `every` steps of days or weeks later. A start on a month's last
 * day that the definition's own day passes (30 Nov for the 31st, 28 Feb for
 * 29 Feb) counts from the definition's day, so one full period from such a
 * clamped regular start is that regular range.
 */
function onePeriodEnd(definition: Recurring, day: string): string {
  switch (definition.kind) {
    case 'days':
      return addDays(day, steps(definition.every) - 1)
    case 'week_chain':
    case 'calendar_weeks':
      return addDays(day, 7 * steps(definition.every) - 1)
    case 'month_weeks':
      return addDays(day, 6)
    case 'months':
      return monthsEnd(day, steps(definition.every), definition.day)
    case 'years': {
      const ownMonth = partsOf(day).m === definition.month
      return monthsEnd(day, 12 * steps(definition.every), ownMonth ? definition.day : 0)
    }
  }
}

/** The one-off's range, split at manual starts inside it, clipped to the stretch. */
function oneOffPieces(ctx: PeriodContext, definition: OneOff, stretch: Stretch): Piece[] {
  const dates = definition.kind === 'range' ? definition : ctx.journeyDates(definition.journey_id)
  if (dates === null || (dates.end !== null && dates.end < dates.start)) return []
  const { start, end } = dates
  // One full period splits it like any start: a one-off has no length to repeat.
  const starts = [
    start,
    ...stretch.starts.map((s) => s.date).filter((d) => d > start && (end === null || d <= end)),
  ]
  // Split, each piece is cut short against the whole range; an open one has no length to cut.
  const wholeDays = starts.length > 1 && end !== null ? daysBetween(start, end) : null
  return starts.flatMap((first, i) => {
    const following = starts[i + 1]
    const last = following === undefined ? end : addDays(following, -1)
    const piece: Piece = {
      start: first,
      end: last,
      cut_short: wholeDays !== null,
      full_days: wholeDays ?? (last === null ? null : daysBetween(first, last)),
      startEstimated: false,
      endEstimated: false,
      manual: i > 0,
    }
    if (stretch.first !== null && last !== null && last < stretch.first) return []
    if (stretch.last !== null && first > stretch.last) return []
    return [cutTo(piece, stretch.first, stretch.last)]
  })
}

/** A range that is not cut short. */
function whole(
  start: string,
  end: string,
  startEstimated: boolean,
  endEstimated: boolean,
): RegularPiece {
  return {
    start,
    end,
    cut_short: false,
    full_days: daysBetween(start, end),
    startEstimated,
    endEstimated,
    manual: false,
  }
}

/** The piece cut to [first, last] (null = no edge), as a version's edges cut it (rules 3 and 5). */
function cutTo(piece: Piece, first: string | null, last: string | null): Piece {
  const start = first !== null && piece.start < first ? first : piece.start
  const end = last !== null && (piece.end === null || piece.end > last) ? last : piece.end
  if (start === piece.start && end === piece.end) return piece
  const cut = {
    ...piece,
    start,
    end,
    startEstimated: start === piece.start && piece.startEstimated,
    endEstimated: end === piece.end && piece.endEstimated,
    manual: start === piece.start && piece.manual,
  }
  return piece.full_days === null
    ? { ...cut, cut_short: false, full_days: end === null ? null : daysBetween(start, end) }
    : { ...cut, cut_short: true }
}

// ---- Grids: each recurring kind's regular ranges -----------------------------

/** The definition's regular ranges; a chain counts from `chainFrom` when given, else from its anchor. */
function gridOf(ctx: PeriodContext, definition: Recurring, chainFrom: string | null): Grid {
  switch (definition.kind) {
    case 'days':
      return chainGrid(chainFrom ?? definition.anchor, steps(definition.every))
    case 'week_chain':
      return chainGrid(chainFrom ?? definition.anchor, 7 * steps(definition.every))
    case 'calendar_weeks':
      return calendarWeeksGrid(definition)
    case 'month_weeks':
      return monthWeeksGrid
    case 'months':
      return monthsGrid(ctx, definition)
    case 'years':
      return yearsGrid(definition)
  }
}

function chainGrid(anchor: string, length: number): Grid {
  return (day) => {
    const start = addDays(
      anchor,
      Math.floor((dayNumber(day) - dayNumber(anchor)) / length) * length,
    )
    return whole(start, addDays(start, length - 1), false, false)
  }
}

function calendarWeeksGrid(definition: Extract<Recurring, { kind: 'calendar_weeks' }>): Grid {
  const length = 7 * steps(definition.every)
  const weeks = chainGrid(weekStartOf(definition.anchor, definition.week_start), length)
  if (!definition.cut_at_month_end) return weeks
  return (day) => {
    const week = weeks(day)
    const { y, m } = partsOf(day)
    const monthFirst = dayOf(y, m, 1)
    const monthLast = dayOf(y, m, daysInMonth(y, m))
    const start = week.start < monthFirst ? monthFirst : week.start
    const end = week.end > monthLast ? monthLast : week.end
    return { ...week, start, end, cut_short: start !== week.start || end !== week.end }
  }
}

function monthWeeksGrid(day: string): RegularPiece {
  const { y, m, d } = partsOf(day)
  const i = Math.min(Math.floor((d - 1) / 7), 4)
  const start = dayOf(y, m, 1 + 7 * i)
  const end = i < 4 ? addDays(start, 6) : dayOf(y, m, daysInMonth(y, m))
  const length = daysBetween(start, end)
  return {
    start,
    end,
    cut_short: length < 7,
    full_days: 7,
    startEstimated: false,
    endEstimated: false,
    manual: false,
  }
}

function yearsGrid(definition: Extract<Recurring, { kind: 'years' }>): Grid {
  const every = steps(definition.every)
  const startOf = (year: number) =>
    dayOf(year, definition.month, Math.min(definition.day, daysInMonth(year, definition.month)))
  return (day) => {
    let year = definition.anchor + Math.floor((partsOf(day).y - definition.anchor) / every) * every
    if (startOf(year) > day) year -= every
    return whole(startOf(year), addDays(startOf(year + every), -1), false, false)
  }
}

/** A month's start, and whether it hangs on a salary not arrived yet. */
interface MonthStart {
  day: string
  estimated: boolean
}

function monthsGrid(ctx: PeriodContext, definition: Months): Grid {
  const every = steps(definition.every)
  const anchor = monthIndexOf(definition.anchor)
  const align = (month: number) => anchor + Math.floor((month - anchor) / every) * every
  const expected = (month: number) => {
    const y = Math.floor(month / 12)
    const m = month - 12 * y + 1
    const fixed = dayOf(y, m, Math.min(definition.day, daysInMonth(y, m)))
    return offWeekend(fixed, definition.weekend_shift, definition.weekend)
  }
  const startOf = salaryStarts(ctx, definition, expected, align, every) ?? fixedStarts(expected)
  // A month more than `scan` months from a day's cannot give the nearest starts around it: a start
  // lies within a few days of its month (a weekend shift), or of its salary window.
  const window = (definition.salary?.days_before ?? 0) + (definition.salary?.days_after ?? 0)
  const scan = every * (4 + 2 * Math.ceil((window + 12) / 28))
  return (day) => {
    const month = align(monthIndexOf(day))
    let low = month - scan
    let high = month + scan
    while (startOf(low).day > day) low -= scan
    while (startOf(high).day <= day) high += scan
    // The starts are a set of days: the nearest one on or before the day, and the next after it.
    let before = startOf(low)
    let after = startOf(high)
    for (let m = low + every; m < high; m += every) {
      const s = startOf(m)
      if (s.day <= day) before = nearer(before, s, s.day > before.day)
      else after = nearer(after, s, s.day < after.day)
    }
    return whole(before.day, addDays(after.day, -1), before.estimated, after.estimated)
  }
}

/** The closer of two starts; the same day from two months is estimated when either is. */
function nearer(kept: MonthStart, other: MonthStart, closer: boolean): MonthStart {
  if (closer) return other
  if (other.day !== kept.day) return kept
  return { day: kept.day, estimated: kept.estimated || other.estimated }
}

function fixedStarts(expected: (month: number) => string): (month: number) => MonthStart {
  return (month) => ({ day: expected(month), estimated: false })
}

/** Rule 2; null when the definition has no salary search. */
function salaryStarts(
  ctx: PeriodContext,
  definition: Months,
  expected: (month: number) => string,
  align: (month: number) => number,
  every: number,
): ((month: number) => MonthStart) | null {
  const search = definition.salary
  if (search === null) return null
  const windowOf = (month: number) => {
    const day = expected(month)
    return {
      expected: day,
      salary: firstWithin(
        ctx.salaryDays,
        addDays(day, -search.days_before),
        addDays(day, search.days_after),
      ),
      over: ctx.today > addDays(day, search.days_after),
    }
  }
  // The first month whose window is not over and has no salary yet.
  let awaited = align(monthIndexOf(ctx.today))
  while (!windowOf(awaited).over) awaited -= every
  for (let w = windowOf(awaited); w.over || w.salary !== null; w = windowOf(awaited)) {
    awaited += every
  }
  return (month) => {
    const w = windowOf(month)
    if (month < awaited) return { day: w.salary ?? w.expected, estimated: false }
    if (month > awaited || ctx.today < w.expected) return { day: w.expected, estimated: true }
    return { day: addDays(ctx.today, 1), estimated: true }
  }
}

// ---- Calendar helpers --------------------------------------------------------

const DAY_MS = 86_400_000

function dayNumber(day: string): number {
  return Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS)
}

function compare(x: string, y: string): number {
  return x < y ? -1 : x > y ? 1 : 0
}

function steps(every: number): number {
  return Math.max(1, Math.floor(every))
}

function partsOf(day: string): { y: number; m: number; d: number } {
  return { y: Number(day.slice(0, 4)), m: Number(day.slice(5, 7)), d: Number(day.slice(8, 10)) }
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0')

function dayOf(y: number, m: number, d: number): string {
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

/** 'YYYY-MM' or 'YYYY-MM-DD' → months since year 0. */
function monthIndexOf(text: string): number {
  return Number(text.slice(0, 4)) * 12 + Number(text.slice(5, 7)) - 1
}

function weekdayOf(day: string): Weekday {
  const d = new Date(`${day}T00:00:00Z`).getUTCDay()
  return (d === 0 ? 7 : d) as Weekday
}

function weekStartOf(day: string, weekStart: Weekday): string {
  return addDays(day, -((weekdayOf(day) - weekStart + 7) % 7))
}

function offWeekend(day: string, shift: Months['weekend_shift'], weekend: readonly Weekday[]) {
  if (shift === 'none') return day
  const step = shift === 'previous' ? -1 : 1
  let moved = day
  for (let i = 0; i < 7 && weekend.includes(weekdayOf(moved)); i++) moved = addDays(moved, step)
  return weekend.includes(weekdayOf(moved)) ? day : moved
}

/** The index of the first sorted day (or dated item) after `day`. */
function firstAbove(sorted: readonly (string | { date: string })[], day: string): number {
  let low = 0
  let high = sorted.length
  while (low < high) {
    const mid = (low + high) >> 1
    const item = sorted[mid]!
    if ((typeof item === 'string' ? item : item.date) <= day) low = mid + 1
    else high = mid
  }
  return low
}

/** The first sorted day in [from, to], or null. */
function firstWithin(sorted: readonly string[], from: string, to: string): string | null {
  const found = sorted[firstAbove(sorted, addDays(from, -1))]
  return found !== undefined && found <= to ? found : null
}

/**
 * The day before the same day `months` months later, or the last day of
 * that month when it has no such day. On its month's last day, `day` counts
 * as `ruleDay` when that is later (a month day past the end, rule 1).
 */
function monthsEnd(day: string, months: number, ruleDay: number): string {
  const { y, m, d } = partsOf(day)
  const same = d === daysInMonth(y, m) && ruleDay > d ? ruleDay : d
  const index = y * 12 + (m - 1) + months
  const year = Math.floor(index / 12)
  const month = index - 12 * year + 1
  const last = daysInMonth(year, month)
  return same > last ? dayOf(year, month, last) : addDays(dayOf(year, month, same), -1)
}
