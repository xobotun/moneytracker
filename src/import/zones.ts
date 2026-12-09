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

/** The nearest row to `at` among `rows`, or null. */
function nearest(rows: readonly Transaction[], at: number): Transaction | null {
  let best: Transaction | null = null
  let bestGap = Infinity
  for (const row of rows) {
    const gap = Math.abs(instantOf(row) - at)
    if (gap < bestGap) {
      best = row
      bestGap = gap
    }
  }
  return best
}

/**
 * The zone of a new transaction at `at` (design §11.4): the zone of Pavel's rows in a journey
 * whose dates cover that moment (the nearest such row; neither an imported row, `bank`, nor one
 * with a date only, `date`, whose noon is made up); else the nearest row he typed within
 * `typedZoneHours` (`transaction_at_source` `typed` or `now`: an imported row's is `bank`, and a
 * row with none is neither typed nor imported); else the statement's zone. When the chosen row
 * has coordinates and `zoneAt` is given, the zone comes from them instead of the one the row was
 * saved with, which is never rewritten.
 */
export function zoneFor(at: Date, ctx: ZoneContext): Guessed<string> {
  const when = at.getTime()
  const live = ctx.rows.filter((row) => row.deleted_at_utc === null)

  const day = wallOf(momentAt(at, ctx.statementZone)).day
  const covering = new Set<ShortId>()
  for (const [id, dates] of ctx.journeys) {
    if (dates.start === null || dates.start > day) continue
    if (dates.end !== null && dates.end < day) continue
    covering.add(id)
  }
  const inJourney = live.filter(
    (row) =>
      row.journey_id !== null &&
      covering.has(row.journey_id) &&
      row.transaction_at_source !== 'bank' &&
      row.transaction_at_source !== 'date',
  )
  const journeyRow = nearest(inJourney, when)
  if (journeyRow) {
    return fromRow(journeyRow, ctx, { kind: 'journey', journey_id: journeyRow.journey_id! })
  }

  const limit = ctx.tolerances.typedZoneHours * HOUR_MS
  const typed = nearest(
    live.filter(
      (row) =>
        (row.transaction_at_source === 'typed' || row.transaction_at_source === 'now') &&
        Math.abs(instantOf(row) - when) <= limit,
    ),
    when,
  )
  if (typed) return fromRow(typed, ctx, { kind: 'typed_row', transaction_id: typed.id })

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
