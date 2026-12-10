// Zones for tests that need a zone other than the run's. The unit suite runs in Europe/Berlin
// (vitest.config.ts; `MT_TEST_TZ` picks another, scripts/test-zones.mjs), so a test about "a row
// recorded elsewhere" asks `otherZone(at)` instead of naming Tbilisi and hoping.

import { addDays } from '@/money/dates'

/** Zones without daylight saving; `words` is what `zoneNote` (src/transactions/entryInput.ts) writes, typed out literally. */
export const OTHER_ZONES: readonly { zone: string; words: string }[] = [
  { zone: 'Asia/Tbilisi', words: 'Tbilisi time (UTC+4)' },
  { zone: 'Asia/Tokyo', words: 'Tokyo time (UTC+9)' },
  { zone: 'America/Sao_Paulo', words: 'Sao Paulo time (UTC−3)' },
]

/** The offset of `zone` at `at`, in minutes east of UTC. */
function offsetMinutes(zone: string | undefined, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' }).formatToParts(at)
  const name = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'GMT'
  const m = /GMT(?:([+−-])(\d{2}):(\d{2}))?$/.exec(name)
  if (!m || !m[1]) return 0
  const minutes = Number(m[2]) * 60 + Number(m[3])
  return m[1] === '+' ? minutes : -minutes
}

/** The first of OTHER_ZONES whose offset at `at` differs from the run's zone. */
export function otherZone(at: Date): { zone: string; words: string } {
  const here = offsetMinutes(undefined, at)
  const found = OTHER_ZONES.find((z) => offsetMinutes(z.zone, at) !== here)
  if (!found) throw new Error('every other zone has the run\'s offset')
  return found
}

/** Zones far ahead of most run zones, farthest first: `aheadZone` takes the first one exactly a day ahead. */
const AHEAD_ZONES = ['Pacific/Kiritimati', 'Pacific/Tongatapu', 'Asia/Tokyo', 'Asia/Tbilisi'] as const

/** The calendar day (YYYY-MM-DD) of `at` in `zone` (the run's zone when undefined). */
export function dayIn(zone: string | undefined, at: Date): string {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at)
  const part = (type: string) => p.find((x) => x.type === type)!.value
  return `${part('year')}-${part('month')}-${part('day')}`
}

/**
 * The first of a literal list (Pacific/Kiritimati, Pacific/Tongatapu, Asia/Tokyo, Asia/Tbilisi)
 * whose date at `at` is exactly the day after the run zone's date, or null: no zone is ahead of a
 * run at UTC+14 (Pacific/Kiritimati), so a journey about a row from a zone ahead skips there. At
 * UTC-11 and UTC-12 Kiritimati is two days ahead, so the list's next zone is taken.
 */
export function aheadZone(at: Date): string | null {
  const next = addDays(dayIn(undefined, at), 1)
  return AHEAD_ZONES.find((zone) => dayIn(zone, at) === next) ?? null
}

/** The instant at which the run zone's clock reads `time` ('HH:MM') on `day` ('YYYY-MM-DD'). Away from a clock change. */
export function atRunZone(day: string, time: string): Date {
  const asUtc = Date.parse(`${day}T${time}:00.000Z`)
  return new Date(asUtc - offsetMinutes(undefined, new Date(asUtc)) * 60_000)
}
