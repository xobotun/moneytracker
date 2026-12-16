import type { ShortId } from '../db/shortId'
import type { JourneyDates } from '../db/repositories/TagDetailsRepository'
import type { Transaction } from '../db/types'
import { momentAt, wallOf } from '../db/LocalMoment'
import type { Guessed } from './types'
import type { Tolerances } from './tolerances'

/** What the zone of a new transaction is worked out from (design §11.4). */
export interface ZoneContext {
  rows: readonly Transaction[]
  /** The tags store's `journeyDatesById`; a journey with no start is skipped. */
  journeys: ReadonlyMap<ShortId, Pick<JourneyDates, 'start' | 'end'>>
  statementZone: string
  /** The offline time-zone boundary lookup, or null when it is not loaded (`loadZoneLookup`). */
  zoneAt: ((lat: number, lon: number) => string) | null
  tolerances: Tolerances
}

const HOUR_MS = 3_600_000

/** The zone's lookup from coordinates, loaded on first use (a named chunk, `tz`) and then kept. */
let lookup: Promise<(lat: number, lon: number) => string> | null = null
export function loadZoneLookup(): Promise<(lat: number, lon: number) => string> {
  lookup ??= import('@photostructure/tz-lookup').then((m) => {
    const loaded = m as unknown as { default?: unknown }
    return (typeof loaded.default === 'function' ? loaded.default : m) as (
      lat: number,
      lon: number,
    ) => string
  })
  // A failed load is tried again next time.
  lookup.catch(() => {
    lookup = null
  })
  return lookup
}

function instantOf(row: Transaction): number {
  return new Date(row.transaction_at.local).getTime()
}

/** A live row with its instant and its place in the rows list (the tie-break of the nearest). */
interface Stamped {
  row: Transaction
  at: number
  i: number
}

/** The live rows a zone may come from, sorted by instant (then by place in the list), once per rows list. */
interface ZoneIndex {
  /** Rows of a journey that were not imported (`bank`) and carry a time (not `date`), by journey. */
  byJourney: Map<ShortId, Stamped[]>
  /** Rows typed or stamped `now`. */
  typed: Stamped[]
}
// Built once per rows list (one review pass), not per line: a list is never changed after it is made.
const zoneIndexes = new WeakMap<readonly Transaction[], ZoneIndex>()
function zoneIndexOf(rows: readonly Transaction[]): ZoneIndex {
  const known = zoneIndexes.get(rows)
  if (known) return known
  const byJourney = new Map<ShortId, Stamped[]>()
  const typed: Stamped[] = []
  rows.forEach((row, i) => {
    if (row.deleted_at_utc !== null) return
    const at = instantOf(row)
    if (Number.isNaN(at)) return // never the nearest: its gap is NaN
    const stamped = { row, at, i }
    if (
      row.journey_id !== null &&
      row.transaction_at_source !== 'bank' &&
      row.transaction_at_source !== 'date'
    ) {
      const list = byJourney.get(row.journey_id)
      if (list) list.push(stamped)
      else byJourney.set(row.journey_id, [stamped])
    }
    if (row.transaction_at_source === 'typed' || row.transaction_at_source === 'now')
      typed.push(stamped)
  })
  const order = (a: Stamped, b: Stamped) => a.at - b.at || a.i - b.i
  for (const list of byJourney.values()) list.sort(order)
  typed.sort(order)
  const index = { byJourney, typed }
  zoneIndexes.set(rows, index)
  return index
}

/** The first position in `list` (sorted by instant) whose instant is `>= at`. */
function firstFrom(list: readonly Stamped[], at: number): number {
  let lo = 0
  let hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (list[mid]!.at < at) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** True when `a` is nearer to `at` than `b`, or as near and earlier in the rows list. */
function nearer(a: Stamped, b: Stamped | null, at: number): boolean {
  if (!b) return true
  const gapA = Math.abs(a.at - at)
  const gapB = Math.abs(b.at - at)
  return gapA < gapB || (gapA === gapB && a.i < b.i)
}

/** The nearest row to `at` in a sorted list, the earliest in the rows list among equals, or null. */
function nearest(list: readonly Stamped[] | undefined, at: number): Stamped | null {
  if (!list || list.length === 0 || Number.isNaN(at)) return null
  const lo = firstFrom(list, at)
  let best: Stamped | null = null
  // At or after `at`: the first of the rows at that instant has the lowest place in the list.
  if (lo < list.length) best = list[lo]!
  // Before `at`: the first of the rows at the latest earlier instant.
  if (lo > 0) {
    const before = list[firstFrom(list, list[lo - 1]!.at)]!
    if (nearer(before, best, at)) best = before
  }
  return best
}

/**
 * The zone of a new transaction at `at` (design §11.4): the zone of Pavel's rows in a journey
 * whose dates cover that moment (the nearest such row; neither an imported row, `bank`, nor one
 * with a date only, `date`, whose time is made up); else the nearest row he typed within
 * `typedZoneHours` (`transaction_at_source` `typed` or `now`: an imported row's is `bank`, and a
 * row with none is neither typed nor imported); else the statement's zone. When the chosen row
 * has coordinates and `zoneAt` is given, the zone comes from them instead of the one the row was
 * saved with, which is never rewritten. A tie in distance goes to the row earlier in `ctx.rows`.
 * The rows are sorted once per `ctx.rows` list, which must not change afterwards.
 */
export function zoneFor(at: Date, ctx: ZoneContext): Guessed<string> {
  const when = at.getTime()
  const index = zoneIndexOf(ctx.rows)

  const day = wallOf(momentAt(at, ctx.statementZone)).day
  let journeyRow: Stamped | null = null
  for (const [id, dates] of ctx.journeys) {
    if (dates.start === null || dates.start > day) continue
    if (dates.end !== null && dates.end < day) continue
    const found = nearest(index.byJourney.get(id), when)
    if (found && nearer(found, journeyRow, when)) journeyRow = found
  }
  if (journeyRow) {
    return fromRow(journeyRow.row, ctx, {
      kind: 'journey',
      journey_id: journeyRow.row.journey_id!,
    })
  }

  const limit = ctx.tolerances.typedZoneHours * HOUR_MS
  const typed = nearest(index.typed, when)
  if (typed && Math.abs(typed.at - when) <= limit)
    return fromRow(typed.row, ctx, { kind: 'typed_row', transaction_id: typed.row.id })

  return { value: ctx.statementZone, source: { kind: 'statement' } }
}

function fromRow(
  row: Transaction,
  ctx: ZoneContext,
  source: Guessed<string>['source'],
): Guessed<string> {
  if (ctx.zoneAt && row.location_lat !== null && row.location_lon !== null) {
    try {
      const zone = ctx.zoneAt(row.location_lat, row.location_lon)
      if (zone) return { value: zone, source: { kind: 'coordinates', transaction_id: row.id } }
    } catch {
      // Coordinates the lookup cannot place: the zone the row was saved with stands.
    }
  }
  return { value: row.transaction_at.zone, source }
}
