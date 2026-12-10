import { afterEach, describe, expect, it } from 'vitest'
import { OTHER_ZONES, aheadZone, atRunZone, dayIn, otherZone } from '../zones'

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

  it('aheadZone gives a zone whose date is later than the run zone\'s, or null at UTC+14', () => {
    const at = lateEvening()
    const got = aheadZone(at)
    // Only a run at UTC+13 or more has no zone a day ahead an hour before its midnight.
    expect(got === null).toBe(dayIn('Pacific/Kiritimati', at) <= dayIn(undefined, at))
    expect(got === null || dayIn(got, at) > dayIn(undefined, at)).toBe(true)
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
