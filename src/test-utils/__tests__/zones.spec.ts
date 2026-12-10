import { afterEach, describe, expect, it } from 'vitest'
import { OTHER_ZONES, aheadZone, atRunZone, dayIn, otherZone } from '../zones'
import { addDays } from '@/money/dates'

const at = new Date('2026-03-15T10:00:00Z')
const here = Intl.DateTimeFormat().resolvedOptions().timeZone
const offsetAt = (zone: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
    .formatToParts(at)
    .find((p) => p.type === 'timeZoneName')?.value

describe('otherZone', () => {
  it('otherZone gives Tbilisi unless the run is at UTC+4, then Tokyo', () => {
    const got = otherZone(at)
    expect(got.zone).toBe(offsetAt(here) === 'GMT+04:00' ? 'Asia/Tokyo' : 'Asia/Tbilisi')
    expect(offsetAt(got.zone)).not.toBe(offsetAt(here))
  })

  it('its words are literal', () => {
    expect(OTHER_ZONES).toEqual([
      { zone: 'Asia/Tbilisi', words: 'Tbilisi time (UTC+4)' },
      { zone: 'Asia/Tokyo', words: 'Tokyo time (UTC+9)' },
      { zone: 'America/Sao_Paulo', words: 'Sao Paulo time (UTC−3)' },
    ])
  })
})

describe('otherZone across moments and run zones', () => {
  const originalTz = process.env.TZ
  afterEach(() => {
    if (originalTz === undefined) delete process.env.TZ
    else process.env.TZ = originalTz
  })

  /** Runs `body` with the process in `zone`, checking that the switch took effect. */
  function inZone<T>(zone: string, body: () => T): T {
    process.env.TZ = zone
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone)
    return body()
  }

  const SWITCHES = [
    ['just before the spring switch', '2026-03-29T00:59:59Z'],
    ['just after the spring switch', '2026-03-29T01:00:00Z'],
    ['just before the autumn switch', '2026-10-25T00:59:59Z'],
    ['just after the autumn switch', '2026-10-25T01:00:00Z'],
    ['when Berlin\'s date is ahead of UTC\'s', '2026-03-14T23:30:00Z'],
    ['in summer, when Berlin\'s date is ahead of UTC\'s', '2026-07-14T22:30:00Z'],
  ] as const

  for (const [label, iso] of SWITCHES) {
    it(`otherZone gives Tbilisi from Berlin ${label}`, () => {
      expect(inZone('Europe/Berlin', () => otherZone(new Date(iso)).zone)).toBe('Asia/Tbilisi')
    })
  }

  it.each([
    ['Asia/Tbilisi', 'Asia/Tokyo'],
    ['Asia/Dubai', 'Asia/Tokyo'],
    ['Asia/Tokyo', 'Asia/Tbilisi'],
    ['UTC', 'Asia/Tbilisi'],
    ['America/New_York', 'Asia/Tbilisi'],
    ['America/Sao_Paulo', 'Asia/Tbilisi'],
    ['Asia/Calcutta', 'Asia/Tbilisi'],
    ['Pacific/Kiritimati', 'Asia/Tbilisi'],
  ])('otherZone from %s gives %s', (run, expected) => {
    expect(inZone(run, () => otherZone(new Date('2026-06-01T12:00:00Z')).zone)).toBe(expected)
  })

  it('otherZone compares offsets at the given moment, not today', () => {
    // Europe/Moscow was UTC+3 until 2011-03-27 then UTC+4 until 2014-10-26 (permanent winter time since).
    expect(inZone('Europe/Moscow', () => otherZone(new Date('2012-06-01T12:00:00Z')).zone)).toBe('Asia/Tokyo')
    expect(inZone('Europe/Moscow', () => otherZone(new Date('2020-06-01T12:00:00Z')).zone)).toBe('Asia/Tbilisi')
  })
})

describe('aheadZone', () => {
  const originalTz = process.env.TZ
  afterEach(() => {
    if (originalTz === undefined) delete process.env.TZ
    else process.env.TZ = originalTz
  })
  const inZone = <T>(zone: string, body: () => T): T => {
    process.env.TZ = zone
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone)
    return body()
  }
  // An hour before the run zone's midnight, in January (no clock change near it in these zones).
  const lateEvening = () => atRunZone('2026-01-14', '23:00')

  it('aheadZone gives a zone exactly the next day ahead of the run zone\'s, or null at UTC+14', () => {
    const at = lateEvening()
    const got = aheadZone(at)
    // Only a run at UTC+13 or more has no zone a day ahead an hour before its midnight.
    expect(got === null).toBe(dayIn('Pacific/Kiritimati', at) <= dayIn(undefined, at))
    expect(got === null || dayIn(got, at) === addDays(dayIn(undefined, at), 1)).toBe(true)
  })

  it.each([
    ['Europe/Berlin', 'Pacific/Kiritimati'],
    ['Asia/Tbilisi', 'Pacific/Kiritimati'],
    ['Pacific/Tongatapu', 'Pacific/Kiritimati'],
    ['Pacific/Kiritimati', null],
  ])('aheadZone from %s gives %s', (run, expected) => {
    expect(inZone(run, () => aheadZone(lateEvening()))).toBe(expected)
  })

  it('atRunZone reads the run zone\'s clock', () => {
    expect(inZone('Europe/Berlin', () => atRunZone('2026-01-14', '23:00').toISOString())).toBe(
      '2026-01-14T22:00:00.000Z',
    )
    expect(inZone('Asia/Tbilisi', () => atRunZone('2026-01-14', '23:00').toISOString())).toBe(
      '2026-01-14T19:00:00.000Z',
    )
  })
})

describe('dayIn, aheadZone and atRunZone around clock changes and the date line', () => {
  const originalTz = process.env.TZ
  afterEach(() => {
    if (originalTz === undefined) delete process.env.TZ
    else process.env.TZ = originalTz
  })
  const inZone = <T>(zone: string, body: () => T): T => {
    process.env.TZ = zone
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone)
    return body()
  }

  it.each([
    ['Pacific/Kiritimati', '2026-01-14T09:59:59Z', '2026-01-14'],
    ['Pacific/Kiritimati', '2026-01-14T10:00:00Z', '2026-01-15'],
    ['Pacific/Pago_Pago', '2026-01-14T10:59:59Z', '2026-01-13'],
    ['Pacific/Pago_Pago', '2026-01-14T11:00:00Z', '2026-01-14'],
    ['Europe/Berlin', '2026-03-28T22:59:59Z', '2026-03-28'],
    ['Europe/Berlin', '2026-03-28T23:00:00Z', '2026-03-29'],
    ['Europe/Berlin', '2026-03-29T21:59:59Z', '2026-03-29'],
    ['Europe/Berlin', '2026-03-29T22:00:00Z', '2026-03-30'],
  ])('dayIn %s at %s is %s', (zone, iso, expected) => {
    expect(dayIn(zone, new Date(iso))).toBe(expected)
  })

  it('dayIn without a zone follows the run zone', () => {
    const at = new Date('2026-01-14T10:00:00Z')
    expect(inZone('Pacific/Kiritimati', () => dayIn(undefined, at))).toBe('2026-01-15')
    expect(inZone('Pacific/Pago_Pago', () => dayIn(undefined, at))).toBe('2026-01-13')
  })

  it.each([
    ['Europe/Berlin', '2026-03-29T09:59:59Z', null], // Kiritimati is still on 29 Mar, like Berlin (CEST)
    ['Europe/Berlin', '2026-03-29T10:00:00Z', 'Pacific/Kiritimati'],
    ['Europe/Berlin', '2026-10-25T09:59:59Z', null],
    ['Europe/Berlin', '2026-10-25T10:00:00Z', 'Pacific/Kiritimati'],
    ['Europe/Berlin', '2026-03-29T22:30:00Z', null], // Berlin has just reached 30 Mar as well
    ['Pacific/Auckland', '2026-06-01T09:59:59Z', null],
    ['Pacific/Auckland', '2026-06-01T10:00:00Z', 'Pacific/Kiritimati'],
    ['Pacific/Pago_Pago', '2026-01-14T10:00:00Z', 'Pacific/Tongatapu'], // across the date line: Kiritimati is two days ahead, Tongatapu one
    ['Etc/GMT+12', '2026-01-14T10:00:00Z', 'Pacific/Tongatapu'],
    ['Pacific/Kiritimati', '2026-01-14T10:00:00Z', null],
  ])('aheadZone from %s at %s gives %s', (run, iso, expected) => {
    expect(inZone(run, () => aheadZone(new Date(iso)))).toBe(expected)
  })

  it.each([
    ['Europe/Berlin', '2026-03-28', '23:00', '2026-03-28T22:00:00.000Z'],
    ['Europe/Berlin', '2026-03-29', '12:00', '2026-03-29T10:00:00.000Z'], // after the spring change: UTC+2
    ['Europe/Berlin', '2026-10-24', '12:00', '2026-10-24T10:00:00.000Z'],
    ['Europe/Berlin', '2026-10-25', '12:00', '2026-10-25T11:00:00.000Z'], // after the autumn change: UTC+1
    ['Pacific/Pago_Pago', '2026-01-14', '00:00', '2026-01-14T11:00:00.000Z'],
    ['Pacific/Kiritimati', '2026-01-15', '00:00', '2026-01-14T10:00:00.000Z'],
  ])('atRunZone in %s on %s at %s is %s', (run, day, time, expected) => {
    expect(inZone(run, () => atRunZone(day, time).toISOString())).toBe(expected)
  })

  it.each(['Europe/Berlin', 'America/New_York', 'Pacific/Auckland', 'Pacific/Pago_Pago', 'Pacific/Kiritimati'])(
    'atRunZone and dayIn agree in %s across a year of days away from a clock change',
    (run) => {
      inZone(run, () => {
        for (const day of ['2026-01-14', '2026-03-05', '2026-06-30', '2026-12-31']) {
          expect(dayIn(undefined, atRunZone(day, '23:00'))).toBe(day)
          expect(dayIn(undefined, atRunZone(day, '12:00'))).toBe(day)
        }
      })
    },
  )
})
