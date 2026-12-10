import { describe, it, expect } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import { localMoment } from '@/db/LocalMoment'
import { asShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import type { TimeSource, Transaction } from '@/db/types'
import { DEFAULT_TOLERANCES } from '../tolerances'
import { loadZoneLookup, zoneFor, type ZoneContext } from '../zones'

const D = new Date('2026-01-01T00:00:00.000Z')
const TRIP = asShortId('jrn-armenia_')
const eur = moneyAmount(1000, 2, 'EUR')
let n = 0

/** A row at `iso` (an offset-bearing moment) in `zone`. */
function row(iso: string, zone: string, over: Partial<Transaction> = {}): Transaction {
  n += 1
  return {
    id: asUuid(`0194a000-0000-7000-8000-${String(n).padStart(12, '0')}`),
    account_id__from: asShortId('acc-main____'),
    account_id__to: null,
    amount__from: eur,
    amount__to: eur,
    transaction_at: localMoment(iso, zone),
    transaction_at_source: 'typed' as TimeSource,
    date_override: null,
    tags: [],
    categories: [],
    merchant_id: null,
    location_lat: null,
    location_lon: null,
    location_id: null,
    journey_id: null,
    description__user: null,
    description__auto: null,
    created_at_utc: D,
    updated_at_utc: D,
    deleted_at_utc: null,
    ...over,
  }
}
const ctx = (over: Partial<ZoneContext> = {}): ZoneContext => ({
  rows: [],
  journeys: new Map(),
  statementZone: 'Europe/Berlin',
  zoneAt: null,
  tolerances: DEFAULT_TOLERANCES,
  ...over,
})
// 2026-11-05 12:00 UTC, the moment of the line.
const AT = new Date('2026-11-05T12:00:00.000Z')
const hoursAway = (h: number) =>
  new Date(AT.getTime() + h * 3_600_000).toISOString().replace('Z', '+00:00')

describe('zoneFor', () => {
  const journeys = new Map([[TRIP, { start: '2026-11-01', end: '2026-11-10' }]])

  it('TZ-12.1 a journey covering the moment gives its rows zone', () => {
    const yerevan = row('2026-11-05T09:00:00.000+04:00', 'Asia/Yerevan', { journey_id: TRIP })
    const berlin = row(hoursAway(2), 'Europe/Berlin')
    const z = zoneFor(AT, ctx({ rows: [berlin, yerevan], journeys }))
    expect(z).toEqual({ value: 'Asia/Yerevan', source: { kind: 'journey', journey_id: TRIP } })
  })
  it('a journey that ended before the moment does not count', () => {
    const j = new Map([[TRIP, { start: '2026-10-01', end: '2026-10-10' }]])
    const old = row('2026-11-05T09:00:00.000+04:00', 'Asia/Yerevan', { journey_id: TRIP })
    expect(zoneFor(AT, ctx({ rows: [old], journeys: j })).source.kind).toBe('typed_row')
  })
  it('TZ-12.4 an imported row of the journey does not give its zone', () => {
    const bank = row('2026-11-05T09:00:00.000+01:00', 'Europe/Berlin', {
      journey_id: TRIP,
      transaction_at_source: 'bank',
    })
    const mine = row('2026-11-03T09:00:00.000+04:00', 'Asia/Yerevan', { journey_id: TRIP })
    expect(zoneFor(AT, ctx({ rows: [bank, mine], journeys })).value).toBe('Asia/Yerevan')
  })
  it('TZ-12.4 a row of the journey with a date only does not give its zone: its time is made up', () => {
    const dated = row('2026-11-05T12:00:00.000+01:00', 'Europe/Berlin', {
      journey_id: TRIP,
      transaction_at_source: 'date',
    })
    const mine = row('2026-11-03T09:00:00.000+04:00', 'Asia/Yerevan', { journey_id: TRIP })
    expect(zoneFor(AT, ctx({ rows: [dated, mine], journeys })).value).toBe('Asia/Yerevan')
  })
  it('TZ-12.2 TZ-12.4 a journey with no start is skipped', () => {
    const j = new Map([[TRIP, { start: null, end: '2026-11-10' }]])
    // A typed row of the journey, more than 36 hours away: only the journey rule could give its zone.
    const r = row(hoursAway(-60), 'Asia/Yerevan', { journey_id: TRIP })
    expect(zoneFor(AT, ctx({ rows: [r], journeys: j })).source).toEqual({ kind: 'statement' })
  })
  it('TZ-12.1 TZ-12.2 else the nearest typed row within 36 hours', () => {
    const r = row(hoursAway(-35), 'Asia/Almaty')
    expect(zoneFor(AT, ctx({ rows: [r] }))).toEqual({
      value: 'Asia/Almaty',
      source: { kind: 'typed_row', transaction_id: r.id },
    })
    const far = row(hoursAway(-37), 'Asia/Almaty')
    expect(zoneFor(AT, ctx({ rows: [far] }))).toEqual({
      value: 'Europe/Berlin',
      source: { kind: 'statement' },
    })
  })
  it('TZ-12.1 takes the nearest of the typed rows', () => {
    const a = row(hoursAway(-20), 'Asia/Almaty')
    const b = row(hoursAway(5), 'Asia/Tbilisi')
    expect(zoneFor(AT, ctx({ rows: [a, b] })).value).toBe('Asia/Tbilisi')
  })
  it('TZ-12.3 coordinates beat the stored zone', () => {
    const r = row(hoursAway(-2), 'Europe/Berlin', { location_lat: 40.18, location_lon: 44.51 })
    const seen: number[][] = []
    const zoneAt = (lat: number, lon: number) => (seen.push([lat, lon]), 'Asia/Yerevan')
    expect(zoneFor(AT, ctx({ rows: [r], zoneAt }))).toEqual({
      value: 'Asia/Yerevan',
      source: { kind: 'coordinates', transaction_id: r.id },
    })
    expect(seen).toEqual([[40.18, 44.51]])
    expect(r.transaction_at.zone).toBe('Europe/Berlin')
  })
  it('TZ-12.3 keeps the stored zone when the lookup fails or is not loaded', () => {
    const r = row(hoursAway(-2), 'Asia/Almaty', { location_lat: 40.18, location_lon: 44.51 })
    const boom = () => {
      throw new Error('bad')
    }
    expect(zoneFor(AT, ctx({ rows: [r], zoneAt: boom })).value).toBe('Asia/Almaty')
    expect(zoneFor(AT, ctx({ rows: [r] })).source.kind).toBe('typed_row')
  })
  it('TZ-12.4 an imported row is no typed row; a row typed as now is', () => {
    const bank = row(hoursAway(-1), 'Asia/Almaty', { transaction_at_source: 'bank' })
    const legacy = row(hoursAway(-1), 'Asia/Almaty', { transaction_at_source: null })
    expect(zoneFor(AT, ctx({ rows: [bank, legacy] })).source).toEqual({ kind: 'statement' })
    const now = row(hoursAway(-3), 'Asia/Tbilisi', { transaction_at_source: 'now' })
    expect(zoneFor(AT, ctx({ rows: [bank, now] })).value).toBe('Asia/Tbilisi')
  })
  it('ignores deleted rows', () => {
    const r = row(hoursAway(-1), 'Asia/Almaty', { deleted_at_utc: D })
    expect(zoneFor(AT, ctx({ rows: [r] })).source).toEqual({ kind: 'statement' })
  })
})

describe('loadZoneLookup', () => {
  it('TZ-12.3 places Yerevan offline, and loads once', async () => {
    const zoneAt = await loadZoneLookup()
    expect(zoneAt(40.18, 44.51)).toBe('Asia/Yerevan')
    expect(await loadZoneLookup()).toBe(zoneAt)
  })
})
