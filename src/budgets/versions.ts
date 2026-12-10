import type { FollowingVersion, VersionInput } from './repository'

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

/**
 * `latestSaved` for versions that may carry `follows`: one moved to the day
 * it applies from keeps its marker (and one left on its day, its object), so
 * a list written back keeps its markers.
 */
export function latestSavedKeepingFollows<T>(
  placed: readonly { from: string; version: FollowingVersion<T> }[],
): FollowingVersion<T>[] {
  return latestSaved(
    placed.map((p) => ({ from: p.from, version: { from: p.version.from, value: p.version } })),
  ).map(({ from, value: version }) => (from === version.from ? version : { ...version, from }))
}

/**
 * PERIOD-13.5 (option A, Pavel, 10 Dec; the manager's ruling on review I1:
 * the result never depends on when the salary was entered). `placed` is in
 * the order saved, each version on the day it lands on; `moved` marks one an
 * early salary moved from the payday it was saved for back to the salary's
 * day. Such a version ranks as if saved for the salary's day, so the
 * versions saved for a day from then up to its payday (made after a restart
 * while the salary was not known) follow it and win from their own days, as
 * they would had the salary been entered first. Each of them, and the moved
 * one, changes what it changed against the version saved just before it: a
 * field a later edit copied into the payday's version (`applyFieldChange`)
 * starts on the edit's own day, and the payday's own change on the salary's
 * day. A field the edit set to the very value the payday's version has
 * cannot be told from a copied one, and counts as the edit's. Left in the
 * order saved when an archived (null) version or a stretch's edge (`fixed`)
 * lies between. A value that does not change keeps its object, and one made
 * anew is made once for the same objects, so the engine's stages see the
 * same objects on every run.
 */
export function rankedByLanding<T extends object>(
  placed: readonly {
    from: string
    version: FollowingVersion<T | null>
    moved: boolean
    fixed: boolean
  }[],
): { from: string; version: FollowingVersion<T | null> }[] {
  let list = placed.map((p) => ({ ...p, rank: p.version.from }))
  for (let c = 0; c < list.length; c++) {
    const moved = list[c]!
    if (!moved.moved || moved.from >= moved.rank) continue
    // The versions saved for a day from the one it lands on: they rank after it now.
    let k = c
    while (k > 0 && list[k - 1]!.rank >= moved.from) k--
    if (k === c || k === 0) continue
    const chain = list.slice(k - 1, c + 1)
    if (chain.some((p) => p.version.value === null) || chain.slice(1, -1).some((p) => p.fixed)) {
      continue
    }
    const value = (i: number) => list[i]!.version.value as T
    let state = changedFields(value(k - 1), value(c - 1), value(c))
    const ranked = [{ ...moved, rank: moved.from, version: withValue(moved.version, state) }]
    for (let j = k; j < c; j++) {
      state = changedFields(state, value(j - 1), value(j))
      ranked.push({ ...list[j]!, version: withValue(list[j]!.version, state) })
    }
    list = [...list.slice(0, k), ...ranked, ...list.slice(c + 1)]
  }
  return list.map(({ from, version }) => ({ from, version }))
}

function withValue<T>(version: FollowingVersion<T>, value: T): FollowingVersion<T> {
  return version.value === value ? version : { ...version, value }
}

/** Each `changedFields` result, by its three objects (base, before, after). */
const changedMade = new WeakMap<object, WeakMap<object, WeakMap<object, object>>>()

/** `base` with each field that `after` changed against `before` set to `after`'s value. */
function changedFields<T extends object>(base: T, before: T, after: T): T {
  if (base === before) return after
  let byBefore = changedMade.get(base)
  if (byBefore === undefined) changedMade.set(base, (byBefore = new WeakMap()))
  let byAfter = byBefore.get(before)
  if (byAfter === undefined) byBefore.set(before, (byAfter = new WeakMap()))
  const made = byAfter.get(after)
  if (made !== undefined) return made as T
  const out = { ...base } as Record<string, unknown>
  const was = before as unknown as Record<string, unknown>
  const now = after as unknown as Record<string, unknown>
  for (const key of Object.keys(now)) if (!sameValue(was[key], now[key])) out[key] = now[key]
  const result = sameValue(out, after) ? after : sameValue(out, base) ? base : (out as T)
  byAfter.set(after, result)
  return result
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

/**
 * The versions a change by `scope` edits: a sorted copy with a version on
 * each day the scope names, and the edited days, lo ≤ from < hi (null: no
 * bound). Throws a RangeError for a day before the first version, and for a
 * scope that needs a next period without one.
 */
function scoped<T>(
  versions: readonly VersionInput<T>[],
  scope: ChangeScope,
  periodStart: string,
  nextStart: string | null,
): { list: VersionInput<T>[]; lo: string | null; hi: string | null } {
  const list = sortedCopy(versions)
  if (scope !== 'all_history') {
    if (list.length === 0 || periodStart < list[0]!.from) {
      throw new RangeError(`${periodStart} is before the first version`)
    }
    if ((scope === 'from_next' || scope === 'this_only') && nextStart === null) {
      throw new RangeError(`The scope ${scope} needs a next period`)
    }
  }
  if (scope === 'from_this') {
    ensureAt(list, periodStart)
    return { list, lo: periodStart, hi: null }
  }
  if (scope === 'from_next') {
    ensureAt(list, nextStart!)
    return { list, lo: nextStart, hi: null }
  }
  if (scope === 'this_only') {
    ensureAt(list, periodStart)
    ensureAt(list, nextStart!)
    return { list, lo: periodStart, hi: nextStart }
  }
  return { list, lo: null, hi: null }
}

const within = (day: string, lo: string | null, hi: string | null) =>
  (lo === null || day >= lo) && (hi === null || day < hi)

/** The change pop-up's four scopes (§7), applied to a version list. */
export function applyChange<T>(
  versions: readonly VersionInput<T>[],
  change: (old: T) => T,
  scope: ChangeScope,
  periodStart: string,
  nextStart: string | null,
  equal: (a: T, b: T) => boolean,
): VersionInput<T>[] {
  const { list, lo, hi } = scoped(versions, scope, periodStart, nextStart)
  const changed = list.map((v) =>
    within(v.from, lo, hi) ? { from: v.from, value: change(v.value) } : v,
  )
  return dropEqualNeighbours(changed, equal)
}

/** A later version that still sets a field after a field-level change (`laterFieldChanges`). */
export interface LaterChange<T> {
  from: string // 'YYYY-MM-DD'
  field: keyof T & string
  value: unknown // the field's value from `from` on
}

/**
 * Where each field of `patch` stops taking its new value: the index of the
 * first version after `lo`, before `hi`, that changed the field itself,
 * compared with the last non-null version before it (an archived stretch is
 * skipped); `list.length` when none does, and for all history (lo null).
 * Worked out on the versions as they were, before the change.
 */
function fieldStops<T extends object>(
  list: readonly VersionInput<T | null>[],
  fields: readonly (keyof T & string)[],
  lo: string | null,
  hi: string | null,
): Map<keyof T & string, number> {
  const stops = new Map(fields.map((f) => [f, list.length]))
  if (lo === null) return stops
  let before: T | null = null
  list.forEach((v, i) => {
    if (v.value === null) return
    if (before !== null && v.from > lo && within(v.from, lo, hi)) {
      for (const f of fields) {
        if (stops.get(f) === list.length && !sameValue(v.value[f], before[f])) stops.set(f, i)
      }
    }
    before = v.value
  })
  return stops
}

/**
 * Sets `patch`'s fields by `scope`. From the scope's first day on, a field takes the new value
 * until a later version that changed that field itself (compared with the version before it;
 * archived (null) versions are skipped and stay null): that change still wins from its day.
 * "This period only" puts each field's old value back at `nextStart`; "all history" sets the
 * field in every version. Equal neighbours are dropped. Same RangeErrors as applyChange.
 */
export function applyFieldChange<T extends object>(
  versions: readonly VersionInput<T | null>[],
  patch: Partial<T>,
  scope: ChangeScope,
  periodStart: string,
  nextStart: string | null,
): VersionInput<T | null>[] {
  const { list, lo, hi } = scoped(versions, scope, periodStart, nextStart)
  const fields = Object.keys(patch) as (keyof T & string)[]
  const stops = fieldStops(list, fields, lo, hi)
  const changed = list.map((v, i) => {
    if (v.value === null || !within(v.from, lo, hi)) return v
    const value: T = { ...v.value }
    for (const f of fields) if (i < stops.get(f)!) value[f] = patch[f] as T[typeof f]
    return { from: v.from, value }
  })
  return dropEqualNeighbours(changed, sameValue)
}

/**
 * The later versions that still set a field of `patch` after that change (none for all history):
 * from where `applyFieldChange` stops setting the field, the field keeps its own history, so the
 * first version there (before `nextStart` for this period only) that sets another value. A later
 * change to the new value overrides nothing and is not named; one after it can still be.
 */
export function laterFieldChanges<T extends object>(
  versions: readonly VersionInput<T | null>[],
  patch: Partial<T>,
  scope: ChangeScope,
  periodStart: string,
  nextStart: string | null,
): LaterChange<T>[] {
  const { list, lo, hi } = scoped(versions, scope, periodStart, nextStart)
  const fields = Object.keys(patch) as (keyof T & string)[]
  const out: LaterChange<T>[] = []
  for (const [field, stop] of fieldStops(list, fields, lo, hi)) {
    for (const v of list.slice(stop)) {
      if (v.value === null || !within(v.from, lo, hi)) continue
      if (sameValue(v.value[field], patch[field])) continue
      out.push({ from: v.from, field, value: v.value[field] })
      break
    }
  }
  return out.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))
}

export type ArchiveChoice = 'drop_current' | 'stop_today' | 'stop_next'

/**
 * The day "stop counting today" is stored on and counts nothing from: tomorrow, so today still
 * counts and a budget created today keeps its start (§10.5). The one source for the archive,
 * the store's landing of it and the Archive dialog's line, so they and History agree.
 */
export function stopTodayFrom(today: string): string {
  return nextDay(today)
}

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
  else if (choice === 'stop_today') day = stopTodayFrom(today)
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
