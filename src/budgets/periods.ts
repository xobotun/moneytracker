import type { ShortId } from '@/db/shortId'
import { addDays } from '@/money/dates'
import type { FollowingVersion } from './repository'
import type { PeriodDefinition, PeriodRange, PeriodStart, Weekday } from './types'
import { latestSaved } from './versions'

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
//    never before the first version. Any other D stays where it is, and so
//    does an unmarked version's, whatever its day (L3's copy). Where two
//    versions then start on one day, the one saved for the later `from`
//    wins (as budgets' settings changes do).
//    `days` and
//    `week_chain` count from D. For calendar kinds, when D is not a regular
//    start of the new definition, the range from D to the next regular start
//    is cut short with full_days = that of the new definition's regular range
//    holding D; the range D cuts off at its end is cut short with its own
//    full_days. One-offs are clipped to their version's stretch the same way.
//    A boundary a version sets is never estimated.
// 4. Manual starts (those for the whole period, plus this budget's own): a
//    start D ends the running range on D − 1 and starts one on D. The first
//    regular start S after D is skipped when daysBetween(D, S) − 1 <
//    floor(L / 2), L = the length of the regular range holding D; a month-end
//    cut of calendar weeks and the 1st of month weeks are regular starts like
//    any other, so a manual start on a regular start changes nothing. Chains
//    re-anchor at D. Ranges next to a manual start are not cut short
//    (full_days = their own length). In a one-off, a manual start inside the
//    range splits it; one outside it is ignored: there is no length to give
//    the new period. A manual start on a version's `from` changes nothing.
// 5. A range that is not cut short has full_days = its own length. An
//    open-ended range cut at an edge is not cut short either, having no full
//    length to prorate against: its full_days is its own length, or null
//    while it is still open.

export interface PeriodContext {
  /** One named period's definitions, by `from`; the first also governs every day before its `from`. */
  versions: readonly FollowingVersion<PeriodDefinition>[]
  /** Manual starts; those whose budget_id is neither null nor `budgetId` are ignored. */
  starts: readonly Pick<PeriodStart, 'budget_id' | 'date'>[]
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
 * starts for the whole period or the context's budget). `day` itself when
 * the period has no start at all.
 */
export function nearestPeriodStart(ctx: PeriodContext, day: string): PeriodStartDay {
  return nearestStartIn(ctx, stretchesOf(ctx), day)
}

function nearestStartIn(
  ctx: PeriodContext,
  stretches: readonly Stretch[],
  day: string,
): PeriodStartDay {
  const startOf = (p: Piece | undefined): PeriodStartDay | null =>
    p === undefined ? null : { day: p.start, estimated: p.startEstimated }
  // The start on or before the day: of the range holding it, or of the last
  // one before it (a one-off's gap; ten years back at most).
  let before = startOf(piecesBetween(ctx, stretches, day, day)[0])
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
 * follows the period it names to its actual start (`nearestPeriodStart`);
 * any other day stays. Null when it stays. The caller asks only for what
 * was saved as a period's start (`follows`, a page order's `period_id`).
 */
export function followedStart(ctx: PeriodContext, day: string): PeriodStartDay | null {
  return followedIn(ctx, stretchesOf(ctx), day)
}

function followedIn(
  ctx: PeriodContext,
  stretches: readonly Stretch[],
  day: string,
): PeriodStartDay | null {
  if (!isExpectedStartIn(ctx, stretches, day)) return null
  const near = nearestStartIn(ctx, stretches, day)
  return near.day === day ? null : near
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
  starts: string[] // the manual starts after `first`, up to `last`, sorted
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
 * follows is still an estimate, so a list written back keeps following the
 * salary.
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
      const followed = followedIn(ctx, before, version.from)
      if (followed !== null && followed.day > first.from && !(forWriting && followed.estimated)) {
        from = followed.day
      }
    }
    placed.push({ from, version })
  })
  return latestSavedKeepingFollows(placed)
}

/**
 * `latestSaved` for versions that may carry `follows`: one moved to the day
 * it applies from keeps its marker (and one left on its day, its object), so
 * a list written back keeps its markers.
 */
export function latestSavedKeepingFollows<T>(
  placed: readonly { from: string; version: FollowingVersion<T> }[],
): FollowingVersion<T>[] {
  return latestSaved(
    placed.map((p) => ({ from: p.from, version: { from: p.version.from, value: p.version } })),
  ).map(({ from, value: version }) => (from === version.from ? version : { ...version, from }))
}

function stretchesFrom(
  ctx: PeriodContext,
  versions: readonly FollowingVersion<PeriodDefinition>[],
): Stretch[] {
  const starts = [
    ...new Set(
      ctx.starts
        .filter((s) => s.budget_id === null || s.budget_id === ctx.budgetId)
        .map((s) => s.date),
    ),
  ].sort(compare)
  return versions.map((version, i) => {
    const first = i === 0 ? null : version.from
    const next = versions[i + 1]
    const last = next ? addDays(next.from, -1) : null
    return {
      definition: version.value,
      first,
      last,
      starts: starts.filter((d) => (first === null || d > first) && (last === null || d <= last)),
    }
  })
}

// ---- Pieces: ranges while they are cut ---------------------------------------

/** A range being cut, with which of its boundaries hangs on a salary not arrived yet. */
interface Piece {
  start: string
  end: string | null
  cut_short: boolean
  full_days: number | null
  startEstimated: boolean
  endEstimated: boolean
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
  const chain = definition.kind === 'days' || definition.kind === 'week_chain'
  const regular = gridOf(ctx, definition, stretch.first)
  return (day) => {
    const above = firstAbove(stretch.starts, day)
    const manual = stretch.starts[above - 1] ?? null
    const next = stretch.starts[above] ?? null
    let piece: Piece
    if (manual === null) {
      piece = regular(day)
    } else {
      const grid = chain ? gridOf(ctx, definition, manual) : regular
      const holding = grid(manual)
      const following = grid(addDays(holding.end, 1))
      const skip =
        daysBetween(manual, following.start) - 1 <
        Math.floor(daysBetween(holding.start, holding.end) / 2)
      const reach = skip ? following : holding
      piece = day <= reach.end ? whole(manual, reach.end, false, reach.endEstimated) : grid(day)
    }
    if (next !== null && piece.end !== null && piece.end >= next) {
      piece = whole(piece.start, addDays(next, -1), piece.startEstimated, false)
    }
    return cutTo(piece, stretch.first, stretch.last)
  }
}

/** The one-off's range, split at manual starts inside it, clipped to the stretch. */
function oneOffPieces(ctx: PeriodContext, definition: OneOff, stretch: Stretch): Piece[] {
  const dates = definition.kind === 'range' ? definition : ctx.journeyDates(definition.journey_id)
  if (dates === null || (dates.end !== null && dates.end < dates.start)) return []
  const { start, end } = dates
  const starts = [start, ...stretch.starts.filter((d) => d > start && (end === null || d <= end))]
  return starts.flatMap((first, i) => {
    const following = starts[i + 1]
    const last = following === undefined ? end : addDays(following, -1)
    const piece: Piece = {
      start: first,
      end: last,
      cut_short: false,
      full_days: last === null ? null : daysBetween(first, last),
      startEstimated: false,
      endEstimated: false,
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

/** The index of the first sorted day after `day`. */
function firstAbove(sorted: readonly string[], day: string): number {
  let low = 0
  let high = sorted.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (sorted[mid]! <= day) low = mid + 1
    else high = mid
  }
  return low
}

/** The first sorted day in [from, to], or null. */
function firstWithin(sorted: readonly string[], from: string, to: string): string | null {
  const found = sorted[firstAbove(sorted, addDays(from, -1))]
  return found !== undefined && found <= to ? found : null
}
