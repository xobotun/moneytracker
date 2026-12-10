import { afterEach, describe, expect, it } from 'vitest'
import { OTHER_ZONES, otherZone } from '../zones'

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
