import type { ShortId } from '@/db/shortId'
import type { ArrangementVersionInput, VersionInput } from './repository'
import type {
  ArrangedGroup,
  BudgetSettings,
  GroupBelow,
  GroupInside,
  PeriodDefinition,
} from './types'
import { sameValue, versionAt } from './versions'

// Cumulative histories (data design §2, §3): the expanded version lists the
// engine and the store use, turned into the JSON `history` column of a budget,
// a period or a group, and back. Each entry is in effect from its `from` day
// ('YYYY-MM-DD'); entries strictly increase by day. The first entry holds
// every field; a later one only the fields that change from its day on, each
// stored whole (a changed rule is the whole new tree, a field turned off is
// `null`). "All history" saves therefore rewrite only the changed field: it
// sets the first entry and leaves the later entries' other fields alone, and
// an entry left with nothing to set is dropped. Pure functions; what they
// return shares no object with what they were given.
//
// 1. A budget's fields are the BudgetSettings keys, then `counting`,
//    `group_id` and `place`. `counting` false = archived from that day: the
//    settings are null, and the other fields keep the last settings, so an
//    unarchive sets `counting` true and only what differs from those.
//    `group_id` and `place` are its place on the page (§3; place null = not
//    placed). Decoding refuses a first entry that lacks a field, naming the
//    first missing one in that order; encoding refuses timelines whose first
//    settings are null or missing. Keys the app does not know are kept
//    through decode and encode, after the known ones, by name.
// 2. Encoding a budget walks both timelines' days from the first settings day
//    on; a place from before that day folds into the first entry. The state on
//    a day is the settings in effect plus the place in effect (NOT_PLACED
//    before any). An entry sets each field that differs (`sameValue`) from the
//    day before; one that would set nothing is dropped. An entry carries
//    `period_id` when a places version with a non-null `period_id` starts on
//    its day and changes the place, and `follows: true` when the settings
//    version starting on its day is marked and changes the settings.
// 3. Decoding replays the entries into both timelines, each without equal
//    neighbours (by value: `period_id` and `follows` do not count). A places
//    version takes the `period_id` of the entry that changed it; a settings
//    version starting on an entry with `follows: true` gets `follows: true`,
//    every other has no `follows` key. An empty history gives empty timelines.
// 4. Periods: the first entry is the whole definition. A later definition of
//    another kind is stored whole, one of the same kind as its changed keys;
//    an unchanged one is dropped. Decoding replaces the definition at an entry
//    whose `kind` differs, and merges any other entry into it. `follows` as in
//    rules 2 and 3.
// 5. Groups: the first entry is complete (place, inside, below, ended);
//    `period_id` as in rules 2 and 3; equal neighbours are dropped. A group
//    never placed has [].
// 6. The page order on each day any places or group version starts: the
//    groups whose state exists and has not ended, by place then id; in each,
//    the budgets placed in it, by place then id; `ungrouped` likewise with
//    group_id null. A budget whose group is not listed that day is left
//    unlisted. Its `period_id` is the smallest non-null one among the
//    versions starting that day. An order equal to the one before is dropped,
//    and so is a leading empty one.
// 7. Splitting page orders back (sorted by `from`; two on one day, an unknown
//    id or a budget listed twice in one order are refused): a budget gets, per
//    order, {group_id, index} where it is listed and NOT_PLACED where it is
//    not; a group gets {place: index, inside, below, ended: false} where it is
//    listed, and its last values with `ended: true` where it is absent after
//    having been listed; each with the order's `period_id`, equal neighbours
//    dropped.
//
// Encoding refuses two versions of one timeline on one day.

/** One entry of a `history` column (data design §2). */
export interface HistoryEntry {
  from: string // 'YYYY-MM-DD'
  set: Record<string, unknown> // the fields that change from `from` on; the first entry has them all
  period_id?: ShortId // page-order fields only: the named period whose start `from` was saved as (step 1 L2); never inherited
  follows?: true // the settings (a budget) or the definition (a period) starting on `from` were saved as their period's start; never inherited
}

/**
 * A version and whether its day was saved as its period's start. Stands in
 * for the `FollowingVersion` that the follows marker (plan Task 0b) adds to
 * ./repository.ts, with the same shape; this module imports that one then.
 */
interface FollowingVersion<T> extends VersionInput<T> {
  follows?: boolean
}

/** A version and the named period whose start its day was saved as (null: the day itself). */
export interface Anchored<T> extends VersionInput<T> {
  period_id: ShortId | null
}

/** A budget's place on the page; place null = not placed (the groups policy lists it after the placed ungrouped budgets). */
export interface Place {
  group_id: ShortId | null
  place: number | null
}

export const NOT_PLACED: Place = Object.freeze({ group_id: null, place: null })

export interface BudgetTimelines {
  settings: FollowingVersion<BudgetSettings | null>[]
  places: Anchored<Place>[]
}

export interface GroupState {
  place: number
  inside: GroupInside
  below: GroupBelow
  ended: boolean
}

type Fields = Record<string, unknown>

// Records rather than lists, so a field added to the type must be added here.
const SETTINGS_KEYS: Record<keyof BudgetSettings, true> = {
  flow: true,
  rule: true,
  into_accounts: true,
  limit_kind: true,
  limit: true,
  currency: true,
  period_id: true,
  options: true,
  prorate_cut_short: true,
  pace: true,
  carry_over: true,
}
const GROUP_KEYS: Record<keyof GroupState, true> = {
  place: true,
  inside: true,
  below: true,
  ended: true,
}
const BUDGET_FIELDS = [...Object.keys(SETTINGS_KEYS), 'counting', 'group_id', 'place']
const GROUP_FIELDS = Object.keys(GROUP_KEYS)
const NOT_SETTINGS = new Set(['counting', 'group_id', 'place'])
const PLACE_FIELDS = new Set(['group_id', 'place'])

const DAY = /^\d{4}-\d{2}-\d{2}$/

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** A sorted copy; refuses two versions on one day. */
function byFrom<T extends { from: string }>(versions: readonly T[]): T[] {
  const sorted = [...versions].sort((a, b) => compareText(a.from, b.from))
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]!.from === sorted[i - 1]!.from) {
      throw new RangeError(`Two versions start on ${sorted[i]!.from}`)
    }
  }
  return sorted
}

function last<T>(list: readonly T[]): T | undefined {
  return list[list.length - 1]
}

function isEmpty(fields: Fields): boolean {
  return Object.keys(fields).length === 0
}

/** `order`'s keys that `fields` has, then its other keys by name: one key order on every device. */
function orderedKeys(fields: Fields, order: readonly string[]): string[] {
  const listed = new Set(order)
  const other = Object.keys(fields)
    .filter((k) => !listed.has(k))
    .sort(compareText)
  return [...order.filter((k) => k in fields), ...other]
}

/** What `next` sets over `prev`: every field when there is no `prev`, else the ones that differ. */
function changes(prev: Fields | null, next: Fields, order: readonly string[]): Fields {
  const set: Fields = {}
  for (const k of orderedKeys(next, order)) {
    if (prev === null || !(k in prev) || !sameValue(prev[k], next[k])) set[k] = next[k]
  }
  return set
}

function merge(state: Fields | null, set: Fields): Fields {
  return { ...state, ...set }
}

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Each entry with the state it leaves, checking the format on the way: days
 * strictly increasing, a `set` object each, the first entry holding
 * `required`. `apply` folds an entry's `set` into the state before it.
 */
function replay(
  entries: readonly HistoryEntry[],
  what: string,
  required: readonly string[],
  apply: (state: Fields | null, set: Fields) => Fields,
): { entry: HistoryEntry; state: Fields }[] {
  if (!Array.isArray(entries)) throw new Error(`${what}: its history is not a list`)
  const out: { entry: HistoryEntry; state: Fields }[] = []
  let state: Fields | null = null
  for (const entry of entries) {
    // Parsed JSON: checked as unknown before it is trusted as an entry.
    const raw: unknown = entry
    if (!isFields(raw) || typeof raw.from !== 'string' || !DAY.test(raw.from)) {
      throw new Error(`${what}: a history entry has no day`)
    }
    const before = last(out)
    if (before !== undefined && entry.from <= before.entry.from) {
      throw new Error(`${what}: history days out of order`)
    }
    const set: unknown = raw.set
    if (!isFields(set)) {
      throw new Error(`${what}: the history entry on ${entry.from} sets no fields`)
    }
    if (state === null) {
      const missing = required.find((k) => !(k in set))
      if (missing !== undefined) {
        throw new Error(`${what}: its first history entry lacks ${missing}`)
      }
    }
    state = apply(state, set)
    out.push({ entry, state })
  }
  return out
}

/** Appends `version` unless its value equals the last one's. */
function pushChanged<V extends VersionInput<unknown>>(list: V[], version: V): void {
  const before = last(list)
  if (before === undefined || !sameValue(before.value, version.value)) list.push(version)
}

/** The place in effect before `day`: the last version starting earlier, or NOT_PLACED. */
function placeBefore(places: readonly Anchored<Place>[], day: string): Place {
  let found: Place = NOT_PLACED
  for (const v of places) if (v.from < day) found = v.value
  return found
}

export function encodeBudgetHistory(t: BudgetTimelines): HistoryEntry[] {
  const settings = byFrom(t.settings)
  const places = byFrom(t.places)
  const start = settings[0]
  if (start === undefined || start.value === null) {
    throw new RangeError("A budget's history starts with its settings")
  }
  const settingsOn = new Map(settings.map((v) => [v.from, v]))
  const placesOn = new Map(places.map((v) => [v.from, v]))
  const days = [...new Set([...settingsOn.keys(), ...placesOn.keys()])]
    .filter((day) => day >= start.from)
    .sort(compareText)
  const entries: HistoryEntry[] = []
  let state: Fields | null = null
  for (const day of days) {
    const s = versionAt(settings, day)!.value
    const p = versionAt(places, day)?.value ?? NOT_PLACED
    const next: Fields = {
      ...state,
      ...s,
      counting: s !== null,
      group_id: p.group_id,
      place: p.place,
    }
    const set = changes(state, next, BUDGET_FIELDS)
    const first = state === null
    state = next
    if (!first && isEmpty(set)) continue
    const entry: HistoryEntry = { from: day, set }
    const moved = placesOn.get(day)
    if (
      moved !== undefined &&
      moved.period_id !== null &&
      !sameValue(moved.value, placeBefore(places, day))
    ) {
      entry.period_id = moved.period_id
    }
    if (
      settingsOn.get(day)?.follows === true &&
      Object.keys(set).some((k) => !PLACE_FIELDS.has(k))
    ) {
      entry.follows = true
    }
    entries.push(entry)
  }
  return structuredClone(entries)
}

function settingsOf(state: Fields): BudgetSettings {
  const settings: Fields = {}
  for (const [k, v] of Object.entries(state)) if (!NOT_SETTINGS.has(k)) settings[k] = v
  return settings as unknown as BudgetSettings
}

export function decodeBudgetHistory(
  entries: readonly HistoryEntry[],
  what: string,
): BudgetTimelines {
  const settings: FollowingVersion<BudgetSettings | null>[] = []
  const places: Anchored<Place>[] = []
  for (const { entry, state } of replay(entries, what, BUDGET_FIELDS, merge)) {
    const value = state.counting === false ? null : settingsOf(state)
    pushChanged(
      settings,
      entry.follows === true
        ? { from: entry.from, value, follows: true }
        : { from: entry.from, value },
    )
    const place = { group_id: state.group_id, place: state.place } as Place
    pushChanged(places, { from: entry.from, value: place, period_id: entry.period_id ?? null })
  }
  return structuredClone({ settings, places })
}

export function encodePeriodHistory(
  versions: readonly FollowingVersion<PeriodDefinition>[],
): HistoryEntry[] {
  const entries: HistoryEntry[] = []
  let prev: PeriodDefinition | null = null
  for (const v of byFrom(versions)) {
    const next: PeriodDefinition = v.value
    const whole = prev === null || prev.kind !== next.kind
    const set = whole ? { ...next } : changes(prev, next, Object.keys(next))
    prev = next
    if (!whole && isEmpty(set)) continue
    entries.push(v.follows === true ? { from: v.from, set, follows: true } : { from: v.from, set })
  }
  return structuredClone(entries)
}

/** A definition of another kind replaces the one before; any other entry merges into it. */
function applyDefinition(state: Fields | null, set: Fields): Fields {
  return state !== null && 'kind' in set && set.kind !== state.kind ? { ...set } : merge(state, set)
}

export function decodePeriodHistory(
  entries: readonly HistoryEntry[],
  what: string,
): FollowingVersion<PeriodDefinition>[] {
  const out: FollowingVersion<PeriodDefinition>[] = []
  for (const { entry, state } of replay(entries, what, ['kind'], applyDefinition)) {
    const value = state as unknown as PeriodDefinition
    pushChanged(
      out,
      entry.follows === true
        ? { from: entry.from, value, follows: true }
        : { from: entry.from, value },
    )
  }
  return structuredClone(out)
}

export function encodeGroupHistory(versions: readonly Anchored<GroupState>[]): HistoryEntry[] {
  const entries: HistoryEntry[] = []
  let state: Fields | null = null
  for (const v of byFrom(versions)) {
    const next = merge(state, v.value as unknown as Fields)
    const set = changes(state, next, GROUP_FIELDS)
    const first = state === null
    state = next
    if (!first && isEmpty(set)) continue
    const entry: HistoryEntry = { from: v.from, set }
    if (v.period_id !== null) entry.period_id = v.period_id
    entries.push(entry)
  }
  return structuredClone(entries)
}

export function decodeGroupHistory(
  entries: readonly HistoryEntry[],
  what: string,
): Anchored<GroupState>[] {
  const out: Anchored<GroupState>[] = []
  for (const { entry, state } of replay(entries, what, GROUP_FIELDS, merge)) {
    const value = state as unknown as GroupState
    pushChanged(out, { from: entry.from, value, period_id: entry.period_id ?? null })
  }
  return structuredClone(out)
}

/** Ids by place, then by id: two devices that gave one place to two things order them alike. */
function byPlace(items: { id: ShortId; place: number }[]): ShortId[] {
  return items.sort((a, b) => a.place - b.place || compareText(a.id, b.id)).map((item) => item.id)
}

export function assembleArrangements(
  places: ReadonlyMap<ShortId, readonly Anchored<Place>[]>,
  groups: ReadonlyMap<ShortId, readonly Anchored<GroupState>[]>,
): (ArrangementVersionInput & { period_id: ShortId | null })[] {
  const timelines: readonly (readonly Anchored<unknown>[])[] = [
    ...places.values(),
    ...groups.values(),
  ]
  const days = [...new Set(timelines.flatMap((list) => list.map((v) => v.from)))].sort(compareText)
  const out: (ArrangementVersionInput & { period_id: ShortId | null })[] = []
  for (const day of days) {
    const listed: { id: ShortId; place: number; state: GroupState }[] = []
    for (const [id, versions] of groups) {
      const state = versionAt(versions, day)?.value
      if (state !== undefined && !state.ended) listed.push({ id, place: state.place, state })
    }
    const placedIn = new Map<ShortId | null, { id: ShortId; place: number }[]>()
    for (const [id, versions] of places) {
      const p = versionAt(versions, day)?.value
      if (p === undefined || p.place === null) continue
      const list = placedIn.get(p.group_id) ?? []
      list.push({ id, place: p.place })
      placedIn.set(p.group_id, list)
    }
    const arranged: ArrangedGroup[] = listed
      .sort((a, b) => a.place - b.place || compareText(a.id, b.id))
      .map(({ id, state }) => ({
        group_id: id,
        inside: state.inside,
        below: state.below,
        budget_ids: byPlace(placedIn.get(id) ?? []),
      }))
    const value = { groups: arranged, ungrouped: byPlace(placedIn.get(null) ?? []) }
    const before = last(out)
    if (before === undefined) {
      if (value.groups.length === 0 && value.ungrouped.length === 0) continue
    } else if (sameValue(before.value, value)) continue
    let periodId: ShortId | null = null
    for (const list of timelines) {
      for (const v of list) {
        if (v.from !== day || v.period_id === null) continue
        if (periodId === null || compareText(v.period_id, periodId) < 0) periodId = v.period_id
      }
    }
    out.push({ from: day, value, period_id: periodId })
  }
  return structuredClone(out)
}

export function disassembleArrangements(
  versions: readonly ArrangementVersionInput[],
  budgetIds: readonly ShortId[],
  groupIds: readonly ShortId[],
): { places: Map<ShortId, Anchored<Place>[]>; groups: Map<ShortId, Anchored<GroupState>[]> } {
  const sorted = [...versions].sort((a, b) => compareText(a.from, b.from))
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]!.from === sorted[i - 1]!.from) {
      throw new Error(`Two page orders start on ${sorted[i]!.from}`)
    }
  }
  const knownBudgets = new Set(budgetIds)
  const knownGroups = new Set(groupIds)
  const places = new Map(budgetIds.map((id) => [id, [] as Anchored<Place>[]]))
  const groups = new Map(groupIds.map((id) => [id, [] as Anchored<GroupState>[]]))
  for (const { from, value, period_id } of sorted) {
    const periodId = period_id ?? null
    const where = new Map<ShortId, Place>()
    const put = (budgetId: ShortId, place: Place) => {
      if (!knownBudgets.has(budgetId)) throw new Error(`Budget ${budgetId} not found`)
      if (where.has(budgetId)) throw new Error(`Budget ${budgetId} is listed twice on ${from}`)
      where.set(budgetId, place)
    }
    const listed = new Map<ShortId, GroupState>()
    value.groups.forEach((g, index) => {
      if (!knownGroups.has(g.group_id)) throw new Error(`Group ${g.group_id} not found`)
      if (listed.has(g.group_id)) throw new Error(`Group ${g.group_id} is listed twice on ${from}`)
      listed.set(g.group_id, { place: index, inside: g.inside, below: g.below, ended: false })
      g.budget_ids.forEach((id, at) => put(id, { group_id: g.group_id, place: at }))
    })
    value.ungrouped.forEach((id, at) => put(id, { group_id: null, place: at }))
    for (const [id, list] of places) {
      pushChanged(list, { from, value: where.get(id) ?? NOT_PLACED, period_id: periodId })
    }
    for (const [id, list] of groups) {
      const state = listed.get(id)
      const before = last(list)
      if (state !== undefined) pushChanged(list, { from, value: state, period_id: periodId })
      else if (before !== undefined) {
        pushChanged(list, { from, value: { ...before.value, ended: true }, period_id: periodId })
      }
    }
  }
  return structuredClone({ places, groups })
}
