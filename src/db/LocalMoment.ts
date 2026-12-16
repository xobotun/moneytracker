/**
 * A civil moment anchored to an IANA zone.
 *
 * `local` is an offset-bearing ISO 8601 string (e.g. '2013-10-07T04:23:19.120+04:00')
 * that preserves the exact wall-clock the user saw plus the offset they were at.
 * `zone` is the IANA zone name (e.g. 'Europe/Berlin') — needed because the offset
 * alone doesn't identify the zone (DST, multi-zone offsets).
 */
export interface LocalMoment {
  readonly local: string
  readonly zone: string
}

export function localMoment(local: string, zone: string): LocalMoment {
  if (!local) throw new Error('LocalMoment local string must be non-empty')
  if (!zone) throw new Error('LocalMoment zone must be non-empty')
  return Object.freeze({ local, zone })
}

// ---------- zones ----------

const offsetFormats = new Map<string, Intl.DateTimeFormat>()

/** The zone's UTC offset in minutes at instant `t` (ms). */
function offsetMinutes(zone: string, t: number): number {
  let format = offsetFormats.get(zone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
    offsetFormats.set(zone, format)
  }
  const name = format.formatToParts(new Date(t)).find((p) => p.type === 'timeZoneName')?.value
  const match = /^GMT(?:([+-])(\d{2}):(\d{2}))?$/.exec(name ?? '')
  if (!match) throw new Error(`Cannot read the offset of ${zone}: ${name}`)
  if (!match[1]) return 0
  return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]))
}

function offsetText(minutes: number): string {
  const abs = Math.abs(minutes)
  const hh = String(Math.floor(abs / 60)).padStart(2, '0')
  const mm = String(abs % 60).padStart(2, '0')
  return `${minutes < 0 ? '-' : '+'}${hh}:${mm}`
}

/** The wall clock `wallMs` (as if UTC) at `offset` minutes from UTC, in `zone`. */
function written(wallMs: number, offset: number, zone: string): LocalMoment {
  return localMoment(`${new Date(wallMs).toISOString().slice(0, -1)}${offsetText(offset)}`, zone)
}

/**
 * The moments `fromWallMs` worked out, by zone and wall clock. A conversion is two
 * `Intl.DateTimeFormat#formatToParts` calls, and an import's review turns each line's wall clock
 * into an instant several times per rebuild (MTKR-331). The result of a wall clock in a zone
 * never changes while the app runs, and a `LocalMoment` is frozen, so sharing it is safe. The
 * cache is bounded: past `WALL_CACHE_LIMIT` entries it starts empty again.
 */
const wallCache = new Map<string, Map<number, LocalMoment>>()
let wallCached = 0
export const WALL_CACHE_LIMIT = 50_000

/** The wall clock `wallMs` (as if UTC) in `zone`, as an offset-bearing moment. */
function fromWallMs(wallMs: number, zone: string): LocalMoment {
  let ofZone = wallCache.get(zone)
  const known = ofZone?.get(wallMs)
  if (known !== undefined) return known
  const instant = wallMs - offsetMinutes(zone, wallMs) * 60_000
  const moment = written(wallMs, offsetMinutes(zone, instant), zone)
  if (wallCached >= WALL_CACHE_LIMIT) {
    wallCache.clear()
    wallCached = 0
    ofZone = undefined
  }
  if (ofZone === undefined) {
    ofZone = new Map()
    wallCache.set(zone, ofZone)
  }
  ofZone.set(wallMs, moment)
  wallCached += 1
  return moment
}

/**
 * The instant as the wall clock of `zone`, at the zone's offset at that instant; seconds and
 * milliseconds are kept. Each copy of an hour a fall-back repeats keeps its own offset.
 */
export function momentAt(instant: Date, zone: string): LocalMoment {
  const t = instant.getTime()
  const offset = offsetMinutes(zone, t)
  return written(t + offset * 60_000, offset, zone)
}

/**
 * The wall clock `day` ('YYYY-MM-DD') and `time` ('HH:MM') in `zone`, at :00.000 and the
 * zone's offset then. A time the zone skips (a spring-forward gap) gets one of the offsets around
 * the jump: east of UTC the one before it (Berlin: 02:30+01:00), west of UTC the one after it
 * (New York: 02:30-04:00).
 */
export function momentFromWall(day: string, time: string, zone: string): LocalMoment {
  return fromWallMs(Date.parse(`${day}T${time}:00.000Z`), zone)
}

/**
 * As `momentFromWall`, keeping the seconds: `time` is 'HH:MM:SS' (a bank statement's or a
 * receipt's clock), milliseconds are .000.
 */
export function momentFromWallSeconds(day: string, time: string, zone: string): LocalMoment {
  return fromWallMs(Date.parse(`${day}T${time}.000Z`), zone)
}

/** The wall day and time of a moment, read from `local` and never converted. */
export function wallOf(m: LocalMoment): { day: string; time: string } {
  return { day: m.local.slice(0, 10), time: m.local.slice(11, 16) }
}
