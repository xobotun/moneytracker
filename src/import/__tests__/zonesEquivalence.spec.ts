import { describe, it, expect } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import { localMoment, momentAt, wallOf } from '@/db/LocalMoment'
import { asShortId, type ShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import type { TimeSource, Transaction } from '@/db/types'
import { distinctCases, seededRandom, type SeededRandom } from '@/test-utils/seededRandom'
import { DEFAULT_TOLERANCES } from '../tolerances'
import type { Guessed } from '../types'
import { zoneFor, type ZoneContext } from '../zones'

// MTKR-331 (2b): the sorted, binary-searched `zoneFor` must answer as the scanning one did.
// The reference below is a copy of `zoneFor` from before the change.

const HOUR_MS = 3_600_000
function refInstantOf(row: Transaction): number {
  return new Date(row.transaction_at.local).getTime()
}
function refNearest(rows: readonly Transaction[], at: number): Transaction | null {
  let best: Transaction | null = null
  let bestGap = Infinity
  for (const row of rows) {
    const gap = Math.abs(refInstantOf(row) - at)
    if (gap < bestGap) {
      best = row
      bestGap = gap
    }
  }
  return best
}
function refFromRow(
  row: Transaction,
  ctx: ZoneContext,
  source: Guessed<string>['source'],
): Guessed<string> {
  if (ctx.zoneAt && row.location_lat !== null && row.location_lon !== null) {
    try {
      const zone = ctx.zoneAt(row.location_lat, row.location_lon)
      if (zone) return { value: zone, source: { kind: 'coordinates', transaction_id: row.id } }
    } catch {
      // the zone the row was saved with stands
    }
  }
  return { value: row.transaction_at.zone, source }
}
function refZoneFor(at: Date, ctx: ZoneContext): Guessed<string> {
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
  const journeyRow = refNearest(inJourney, when)
  if (journeyRow) {
    return refFromRow(journeyRow, ctx, { kind: 'journey', journey_id: journeyRow.journey_id! })
  }
  const limit = ctx.tolerances.typedZoneHours * HOUR_MS
  const typed = refNearest(
    live.filter(
      (row) =>
        (row.transaction_at_source === 'typed' || row.transaction_at_source === 'now') &&
        Math.abs(refInstantOf(row) - when) <= limit,
    ),
    when,
  )
  if (typed) return refFromRow(typed, ctx, { kind: 'typed_row', transaction_id: typed.id })
  return { value: ctx.statementZone, source: { kind: 'statement' } }
}

const D = new Date('2026-01-01T00:00:00.000Z')
const JOURNEYS = [asShortId('jrn-one_____'), asShortId('jrn-two_____'), asShortId('jrn-three___')]
const ZONES = ['Europe/Berlin', 'Asia/Yerevan', 'Asia/Tokyo', 'America/New_York']
const SOURCES: (TimeSource | null)[] = ['typed', 'now', 'bank', 'date', 'receipt', null]
const BASE = new Date('2026-11-05T12:00:00.000Z').getTime()
let n = 0

function row(r: SeededRandom, offsetMs: number): Transaction {
  n += 1
  const zone = r.pick(ZONES)
  const instant = new Date(BASE + offsetMs).toISOString().replace('Z', '+00:00')
  return {
    id: asUuid(`0194a000-0000-7000-8000-${String(n).padStart(12, '0')}`),
    account_id__from: asShortId('acc-main____'),
    account_id__to: null,
    amount__from: moneyAmount(1000, 2, 'EUR'),
    amount__to: moneyAmount(1000, 2, 'EUR'),
    transaction_at: localMoment(instant, zone),
    transaction_at_source: r.pick(SOURCES),
    date_override: null,
    tags: [],
    categories: [],
    merchant_id: null,
    location_lat: r.next() < 0.15 ? 52.5 : null,
    location_lon: r.next() < 0.15 ? 13.4 : null,
    location_id: null,
    journey_id: r.next() < 0.4 ? r.pick(JOURNEYS) : null,
    description__user: null,
    description__auto: null,
    created_at_utc: D,
    updated_at_utc: D,
    deleted_at_utc: r.next() < 0.1 ? D : null,
  } as Transaction
}

describe('the sorted zoneFor answers as the scanning one did (MTKR-331)', () => {
  it('gives the same zone and source over generated rows around the line', () => {
    const cases = distinctCases()
    const answers = new Set<string>()
    for (let seed = 1; seed <= 400; seed++) {
      const r = seededRandom(seed)
      // Offsets in a few steps, so rows meet on equal instants and on equal gaps either side.
      const step = r.pick([HOUR_MS, 6 * HOUR_MS, 24 * HOUR_MS])
      const count = r.pick([0, 1, 2, 5, 30, 80])
      const rows = Array.from({ length: count }, () => row(r, r.int(-6, 6) * step))
      const journeys = new Map(
        JOURNEYS.map((id) => [
          id,
          r.pick([
            { start: '2026-11-01', end: '2026-11-10' },
            { start: '2026-11-05', end: null },
            { start: null, end: '2026-11-10' },
            { start: '2026-10-01', end: '2026-10-10' },
          ]),
        ]),
      )
      const ctx: ZoneContext = {
        rows,
        journeys,
        statementZone: 'Europe/Berlin',
        zoneAt: r.next() < 0.5 ? () => 'Europe/Paris' : null,
        tolerances: { ...DEFAULT_TOLERANCES, typedZoneHours: r.pick([0, 1, 12, 48, 400]) },
      }
      for (let i = 0; i < 12; i++) {
        // Moments before, on and after the rows (on a row's instant too).
        const at = new Date(
          BASE + (r.next() < 0.5 ? r.int(-7, 7) * step : (r.int(-200, 200) * HOUR_MS) / 4),
        )
        const expected = refZoneFor(at, ctx)
        expect(zoneFor(at, ctx), `seed ${seed} at ${i}`).toEqual(expected)
        answers.add(JSON.stringify(expected))
        cases.add(`${seed}/${i}`)
      }
    }
    expect(cases.count).toBe(400 * 12)
    // Journey, typed-row, coordinates and statement answers all occurred, in many shapes.
    expect(answers.size).toBeGreaterThan(40)
    for (const kind of ['journey', 'typed_row', 'coordinates', 'statement'])
      expect(
        [...answers].some((a) => a.includes(`"kind":"${kind}"`)),
        kind,
      ).toBe(true)
  })
})
