import type { VersionInput } from './repository'

// Settings kept per period (design §7): a list of versions, each in effect
// from its `from` day (inclusive) until the next one. Pure functions: every
// edit returns the new whole list, which the repository then writes.
// Days are 'YYYY-MM-DD' strings, which sort chronologically as text.

/** The version in effect on `day`: the last with from ≤ day; null before the first. */
export function versionAt<T>(
  versions: readonly VersionInput<T>[],
  day: string,
): VersionInput<T> | null {
  let found: VersionInput<T> | null = null
  for (const v of versions) {
    if (v.from <= day && (found === null || v.from >= found.from)) found = v
  }
  return found
}

/** The last non-null settings on or before `day` (an archived budget keeps its last ones). */
export function lastSettingsAt<T>(
  versions: readonly VersionInput<T | null>[],
  day: string,
): T | null {
  let found: VersionInput<T | null> | null = null
  for (const v of versions) {
    if (v.from <= day && v.value !== null && (found === null || v.from >= found.from)) found = v
  }
  return found === null ? null : found.value
}

/** Structural equality; object key order is ignored, array order is not. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return Number.isNaN(a) && Number.isNaN(b)
  }
  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && a.getTime() === b.getTime()
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((x, i) => sameValue(x, b[i]))
    )
  }
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  const ob = b as Record<string, unknown>
  return ka.every((k) => k in ob && sameValue((a as Record<string, unknown>)[k], ob[k]))
}

/**
 * The versions in effect from each day, from versions placed on the days
 * they apply from (in the order saved: `placed[i]` was saved for an earlier
 * `from` than `placed[i + 1]`): where several apply on one day, or one saved
 * for a later day lands before another, the one saved for the latest `from`
 * wins from its day on. A version keeps its object when it stays on its own
 * day.
 */
export function latestSaved<T>(
  placed: readonly { from: string; version: VersionInput<T> }[],
): VersionInput<T>[] {
  const order = placed
    .map((p, saved) => ({ from: p.from, saved }))
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.saved - b.saved))
  const out: VersionInput<T>[] = []
  let winner = -1
  for (let n = 0; n < order.length; ) {
    const day = order[n]!.from
    const was = winner
    for (; n < order.length && order[n]!.from === day; n++) {
      winner = Math.max(winner, order[n]!.saved)
    }
    if (winner === was) continue
    const { version } = placed[winner]!
    out.push(version.from === day ? version : { from: day, value: version.value })
  }
  return out
}

function sortedCopy<T>(versions: readonly VersionInput<T>[]): VersionInput<T>[] {
  return versions
    .map((v) => ({ ...v }))
    .sort((x, y) => (x.from < y.from ? -1 : x.from > y.from ? 1 : 0))
}

/** Ensures a version starts on `day`: a copy of the one in effect there. */
function ensureAt<T>(list: VersionInput<T>[], day: string): void {
  if (list.some((v) => v.from === day)) return
  const inEffect = versionAt(list, day)
  if (inEffect === null) throw new RangeError(`No version in effect on ${day}`)
  list.push({ from: day, value: inEffect.value })
  list.sort((x, y) => (x.from < y.from ? -1 : x.from > y.from ? 1 : 0))
}

/** Drops each version equal to the one before it; the first stays. */
function dropEqualNeighbours<T>(
  list: readonly VersionInput<T>[],
  equal: (a: T, b: T) => boolean,
): VersionInput<T>[] {
  const out: VersionInput<T>[] = []
  for (const v of list) {
    const prev = out[out.length - 1]
    if (prev === undefined || !equal(prev.value, v.value)) out.push(v)
  }
  return out
}

export type ChangeScope = 'from_this' | 'from_next' | 'this_only' | 'all_history'

/** The change pop-up's four scopes (§7), applied to a version list. */
export function applyChange<T>(
  versions: readonly VersionInput<T>[],
  change: (old: T) => T,
  scope: ChangeScope,
  periodStart: string,
  nextStart: string | null,
  equal: (a: T, b: T) => boolean,
): VersionInput<T>[] {
  const list = sortedCopy(versions)
  if (scope !== 'all_history') {
    if (list.length === 0 || periodStart < list[0]!.from) {
      throw new RangeError(`${periodStart} is before the first version`)
    }
    if ((scope === 'from_next' || scope === 'this_only') && nextStart === null) {
      throw new RangeError(`The scope ${scope} needs a next period`)
    }
  }
  let lo: string | null = null // changed: lo ≤ from < hi
  let hi: string | null = null
  if (scope === 'from_this') {
    ensureAt(list, periodStart)
    lo = periodStart
  } else if (scope === 'from_next') {
    ensureAt(list, nextStart!)
    lo = nextStart
  } else if (scope === 'this_only') {
    ensureAt(list, periodStart)
    ensureAt(list, nextStart!)
    lo = periodStart
    hi = nextStart
  }
  const changed = list.map((v) =>
    (lo === null || v.from >= lo) && (hi === null || v.from < hi)
      ? { from: v.from, value: change(v.value) }
      : v,
  )
  return dropEqualNeighbours(changed, equal)
}

export type ArchiveChoice = 'drop_current' | 'stop_today' | 'stop_next'

/** Archiving writes `null` settings from the chosen day and removes every version from then on (§10.5). */
export function archiveVersions<T>(
  versions: readonly VersionInput<T | null>[],
  choice: ArchiveChoice,
  periodStart: string,
  today: string,
  nextStart: string | null,
): VersionInput<T | null>[] {
  const list = sortedCopy(versions)
  let day: string
  if (choice === 'drop_current') day = periodStart
  else if (choice === 'stop_today') day = nextDay(today)
  else {
    if (nextStart === null) throw new RangeError('stop_next needs a next period')
    day = nextStart
  }
  if (list.length > 0 && day <= list[0]!.from) {
    throw new RangeError("Archiving that day would remove the budget's whole history")
  }
  return [...list.filter((v) => v.from < day), { from: day, value: null }]
}

export type UnarchiveChoice = 'current_start' | 'today' | 'next_start'

/** Unarchiving brings the last non-null settings back from the chosen day on. */
export function unarchiveVersions<T>(
  versions: readonly VersionInput<T | null>[],
  choice: UnarchiveChoice,
  periodStart: string,
  today: string,
  nextStart: string | null,
  equal: (a: T | null, b: T | null) => boolean,
): VersionInput<T | null>[] {
  const list = sortedCopy(versions)
  let day: string
  if (choice === 'current_start') day = periodStart
  else if (choice === 'today') day = today
  else {
    if (nextStart === null) throw new RangeError('next_start needs a next period')
    day = nextStart
  }
  const last = lastSettingsAt(list, '9999-12-31')
  if (last === null) throw new RangeError('The budget never had settings to bring back')
  const kept = list.filter((v) => v.from < day)
  return dropEqualNeighbours([...kept, { from: day, value: last }], equal)
}

function nextDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}
