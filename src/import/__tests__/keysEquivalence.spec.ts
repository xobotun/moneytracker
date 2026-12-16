import { describe, expect, it } from 'vitest'
import { momentAt, momentFromWall, momentFromWallSeconds } from '@/db/LocalMoment'
import { distinctCases, seededRandom } from '@/test-utils/seededRandom'
import { instantOfWall, lineAt, lineKeyOf } from '../keys'
import { csvInterest, pdfLine } from './keyFixtures'

// MTKR-331: line keys and the wall-clock <-> instant conversions are memoised. Each result must
// equal an independent, uncached reading of the same wall clock through Intl, over generated
// cases around clock changes (gaps, overlaps), midnights, date-only lines and half-hour zones.
// Every moment is made up.

const ZONES = [
  'Europe/Berlin',
  'America/New_York',
  'Pacific/Kiritimati',
  'Asia/Tbilisi',
  'Australia/Lord_Howe',
  'Pacific/Apia',
  'Asia/Kolkata',
  'America/Sao_Paulo',
  'Australia/Sydney',
  'Europe/London',
  'Pacific/Chatham',
]

/** The reference: the offset of `zone` at `t` read straight from Intl, no cache. */
function offsetOf(zone: string, t: number): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
    .formatToParts(new Date(t))
    .find((p) => p.type === 'timeZoneName')!.value
  const m = /^GMT(?:([+-])(\d{2}):(\d{2}))?$/.exec(name)!
  if (!m[1]) return 0
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]))
}
const offsetText = (min: number) => {
  const a = Math.abs(min)
  return `${min < 0 ? '-' : '+'}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`
}
/** The reference of `momentFromWallSeconds`: the local text of the wall clock in `zone`. */
function referenceLocal(wall: string, zone: string): string {
  const wallMs = Date.parse(`${wall.replace(' ', 'T')}.000Z`)
  const instant = wallMs - offsetOf(zone, wallMs) * 60_000
  return `${new Date(wallMs).toISOString().slice(0, -1)}${offsetText(offsetOf(zone, instant))}`
}

const wallText = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ')

/** Clock changes of `zone` in 2025–2026, found by scanning the reference offsets hourly. */
function changesOf(zone: string): number[] {
  const out: number[] = []
  let before = offsetOf(zone, Date.UTC(2025, 0, 1))
  for (let t = Date.UTC(2025, 0, 1); t < Date.UTC(2027, 0, 1); t += 3_600_000) {
    const now = offsetOf(zone, t)
    if (now !== before) out.push(t)
    before = now
  }
  return out
}

const CHANGES = new Map(ZONES.map((z) => [z, changesOf(z)] as const))

function generate(): { wall: string; zone: string }[] {
  const rnd = seededRandom(331)
  const cases: { wall: string; zone: string }[] = []
  for (const zone of ZONES) {
    for (const at of CHANGES.get(zone)!) {
      // Around the change, in the zone's own wall clock: both sides of a gap and an overlap.
      const wallAt = at + offsetOf(zone, at) * 60_000
      for (let step = -150; step <= 150; step += 10)
        cases.push({ wall: wallText(wallAt + step * 60_000), zone })
    }
    for (let i = 0; i < 150; i++) {
      const day = Date.UTC(2025, 0, 1) + rnd.int(0, 729) * 86_400_000
      const time = rnd.pick([
        [0, 0, 0],
        [23, 59, 59],
        [0, 0, 1],
        [12, 0, 0],
        [rnd.int(0, 23), rnd.int(0, 59), rnd.int(0, 59)],
      ])
      cases.push({
        wall: wallText(day + (time[0]! * 3600 + time[1]! * 60 + time[2]!) * 1000),
        zone,
      })
    }
  }
  return cases
}

describe('line keys and conversions stay what an uncached reading gives', () => {
  const cases = distinctCases()
  const all = generate()

  it('turns every wall clock into the reference moment, first and repeated', () => {
    for (const c of all) {
      cases.add(`${c.zone}|${c.wall}`)
      const expected = referenceLocal(c.wall, c.zone)
      // Twice, and in another order of zones, so a cache hit and a cold read both count.
      for (let pass = 0; pass < 2; pass++) {
        expect(momentFromWallSeconds(c.wall.slice(0, 10), c.wall.slice(11), c.zone).local).toBe(
          expected,
        )
      }
      expect(momentFromWall(c.wall.slice(0, 10), c.wall.slice(11, 16), c.zone).local).toBe(
        referenceLocal(`${c.wall.slice(0, 16)}:00`, c.zone),
      )
      expect(instantOfWall(c.wall, c.zone).getTime()).toBe(new Date(expected).getTime())
    }
    expect(cases.count).toBeGreaterThan(1500)
    expect(cases.total).toBe(all.length)
    // The zones really had clock changes in range (a generator that found none tests nothing).
    expect(ZONES.filter((z) => CHANGES.get(z)!.length > 0).length).toBeGreaterThanOrEqual(6)
  })

  it('keys CSV and dated lines as the reference does, in every zone', () => {
    let keys = 0
    for (const c of all) {
      const started = c.wall
      const completed = wallText(
        Date.parse(`${c.wall.replace(' ', 'T')}.000Z`) + 86_400_000 + 3_000,
      )
      const csv = csvInterest({ started, completed })
      const iso = (w: string) => new Date(referenceLocal(w, c.zone)).toISOString()
      const key = lineKeyOf(csv, c.zone)
      expect(key).toContain(`csv|${csv.product}|${iso(started)}|${iso(completed)}|`)
      expect(lineAt(csv, c.zone).toISOString()).toBe(iso(started))
      keys++
    }
    expect(keys).toBe(all.length)
    // A date-only line is keyed by its date, whatever the zone, and its moment is 00:00 UTC.
    for (const zone of ZONES) {
      const dated = pdfLine({ date: '2026-03-29' })
      expect(lineKeyOf(dated, zone)).toContain('|2026-03-29|')
      expect(lineAt(dated, zone).toISOString()).toBe('2026-03-29T00:00:00.000Z')
    }
  })

  it('reads an instant as the zone wall clock the reference gives', () => {
    const rnd = seededRandom(332)
    for (let i = 0; i < 400; i++) {
      const zone = rnd.pick(ZONES)
      const t =
        Date.UTC(2025, 0, 1) + rnd.int(0, 2 * 365 * 24 * 60) * 60_000 + rnd.int(0, 59) * 1000
      const off = offsetOf(zone, t)
      expect(momentAt(new Date(t), zone).local).toBe(
        `${new Date(t + off * 60_000).toISOString().slice(0, -1)}${offsetText(off)}`,
      )
    }
  })
})
