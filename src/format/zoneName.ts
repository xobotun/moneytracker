// How the app names a time zone (stories-build design §8.2): a place's zone by its city, a fixed
// offset as "UTC±h". IANA writes a whole-hour offset zone with the sign inverted: `Etc/GMT-3` is
// three hours ahead of UTC, so it reads "UTC+3", never "GMT-3".
import { momentAt } from '@/db/LocalMoment'

/** The zones that are UTC itself, however a browser or a stored row spells it. */
const UTC_ZONES = new Set([
  'UTC',
  'UCT',
  'GMT',
  'GMT0',
  'GMT+0',
  'GMT-0',
  'Greenwich',
  'Universal',
  'Zulu',
  'Etc/UTC',
  'Etc/UCT',
  'Etc/GMT',
  'Etc/GMT0',
  'Etc/GMT+0',
  'Etc/GMT-0',
  'Etc/Greenwich',
  'Etc/Universal',
  'Etc/Zulu',
])
const ETC_GMT = /^Etc\/GMT([+-])(\d{1,2})$/
/** An offset zone, which newer browsers accept as a time zone: "+05:30", "-0300". */
const OFFSET_ZONE = /^([+-])(\d{2}):?(\d{2})$/

/** Where a zone that is the device's own comes from, said on hover where it is derived. */
export const DEVICE_ZONE_WORDS = "This device's zone"

/** The whole-hour offsets the picker offers, in hours east of UTC (design §8.2). */
export const WHOLE_HOUR_OFFSETS: readonly number[] = Array.from({ length: 27 }, (_, i) => i - 12)

/**
 * A zone's offset from UTC in minutes when it is a fixed one (UTC, `Etc/GMT∓h`, "+05:30"); null for
 * a place's zone, whose offset changes with the date.
 */
export function fixedOffset(zone: string): number | null {
  if (UTC_ZONES.has(zone)) return 0
  const etc = ETC_GMT.exec(zone)
  if (etc) return (etc[1] === '-' ? 60 : -60) * Number(etc[2])
  const offset = OFFSET_ZONE.exec(zone)
  if (offset) return (offset[1] === '-' ? -1 : 1) * (Number(offset[2]) * 60 + Number(offset[3]))
  return null
}

/** An offset in minutes as people write it: "UTC", "UTC+4", "UTC−3" (a true minus), "UTC+5:30". */
export function offsetWords(minutes: number): string {
  if (minutes === 0) return 'UTC'
  const abs = Math.abs(minutes)
  const rest = abs % 60
  return `UTC${minutes < 0 ? '−' : '+'}${Math.floor(abs / 60)}${rest ? `:${String(rest).padStart(2, '0')}` : ''}`
}

/** A zone's offset from UTC in minutes at instant `at`. */
export function offsetAt(zone: string, at: Date): number {
  const fixed = fixedOffset(zone)
  if (fixed !== null) return fixed
  const m = /([+-])(\d{2}):(\d{2})$/.exec(momentAt(at, zone).local)
  if (!m) return 0
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]))
}

/**
 * The zone's name as people say it: "UTC+3" for `Etc/GMT-3`, "UTC" for UTC, "UTC+5:30" for an
 * offset zone, and a place's city otherwise ("Tbilisi" for `Asia/Tbilisi`, "Buenos Aires" for
 * `America/Argentina/Buenos_Aires`).
 */
export function zoneName(zone: string): string {
  const fixed = fixedOffset(zone)
  if (fixed !== null) return offsetWords(fixed)
  return (zone.split('/').pop() ?? zone).replace(/_/g, ' ')
}

/**
 * A zone as a row's hover names it: a place by its IANA name ("Asia/Tbilisi"), a fixed offset by
 * its offset ("UTC+3" for `Etc/GMT-3`, whose IANA name reads as the opposite sign).
 */
export function zoneTitle(zone: string): string {
  return fixedOffset(zone) === null ? zone : zoneName(zone)
}

/** A place's region, the part of its name before the city ("Asia", "America/Argentina"); '' for a fixed offset. */
export function zoneRegion(zone: string): string {
  if (fixedOffset(zone) !== null) return ''
  return zone.split('/').slice(0, -1).join('/').replace(/_/g, ' ')
}

/**
 * A zone by the name the app stores it under: the name `Intl` gives back ("asia/tokyo" →
 * "Asia/Tokyo", "Etc/UTC" → "UTC" where `Intl` says so), and an offset zone ("+05:00") as the
 * whole-hour zone the picker stores (`Etc/GMT-5`). Throws for a zone `Intl` cannot use, and for an
 * offset off the whole hour or beyond UTC−12 … UTC+14, which no `Etc/GMT` zone stands for.
 */
export function canonicalZone(zone: string): string {
  const named = new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone
  if (!OFFSET_ZONE.test(named)) return named
  const minutes = fixedOffset(named)!
  if (minutes % 60 !== 0) throw new Error(`"${zone}" is no whole-hour offset: pick a place's zone.`)
  return etcZoneOf(minutes / 60)
}

/**
 * The zone a whole-hour offset is stored as: +3 → `Etc/GMT-3` (IANA inverts the sign), −5 →
 * `Etc/GMT+5`, and 0 → `UTC`, the spelling every browser gives UTC back as.
 */
export function etcZoneOf(hours: number): string {
  if (!Number.isInteger(hours) || hours < -12 || hours > 14) {
    throw new Error(`No whole-hour zone for UTC${hours < 0 ? '' : '+'}${hours}`)
  }
  if (hours === 0) return 'UTC'
  return `Etc/GMT${hours > 0 ? '-' : '+'}${Math.abs(hours)}`
}
