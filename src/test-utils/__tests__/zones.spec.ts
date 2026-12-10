import { describe, expect, it } from 'vitest'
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
