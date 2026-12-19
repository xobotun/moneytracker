// MoneyLover's groups, found by their sums (moneylover design §5 step 3, M6a, M7–M11): several
// MoneyLover lines that add up to one free leg of the app (a split, "These rows are one charge"),
// or one line that adds up several free legs (covers, "Covers 3 of your rows"). Only among the
// lines no match took and the legs no line took; every group waits for the user (§5).

import type { MoneyAmount } from '../../db/MoneyAmount'
import type { ShortId } from '../../db/shortId'
import type { UUID } from '../../db/uuid'
import { usualDecimals } from '../../format/currency'
import { ML_TOLERANCES } from '../tolerances'

export interface GroupLine {
  ref: string
  account: ShortId
  day: string
  amount: MoneyAmount
  note: string | null
  file_order: number
}

export interface FreeLeg {
  transaction_id: UUID
  account: ShortId
  day: string
  amount: MoneyAmount
  merchant_id: ShortId | null
  bank_text: string | null
}

export type MlGroup =
  // M7; `off`: the lines add up to the leg within one minor unit, not exactly (M8)
  | { kind: 'split'; refs: string[]; transaction_id: UUID; leg: ShortId; off: boolean }
  // M10; `transaction_ids` ascending, so the head (the smallest id, design §3.3) comes first
  | { kind: 'covers'; ref: string; transaction_ids: UUID[]; preselected: boolean }

/** `groups` share no line and no leg with any other group; each `contested` set is groups that do (M11). */
export interface MlGroups {
  groups: MlGroup[]
  contested: MlGroup[][]
}

// ---- Buckets: one account, one currency, one sign, by day ----------------------------------------

const DAY_MS = 86_400_000

/** The day 'YYYY-MM-DD' as a whole number of days, NaN when it is not one. */
function dayNumber(day: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  return m === null ? NaN : Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!) / DAY_MS
}

/** Where an amount may group: its account, currency and sign. Null for 0.00, which adds nothing to a group. */
function bucketOf(account: ShortId, amount: MoneyAmount): string | null {
  if (amount.value === 0) return null
  return `${account}|${amount.currency}|${amount.value < 0 ? '-' : '+'}`
}

interface Item<T> {
  of: T
  day: number
  value: number // the magnitude, at the bucket's scale
}

/** `usualDecimals` builds an `Intl.NumberFormat`: once per currency here, never per amount. */
const usualOf = new Map<string, number>()
function usualScale(currency: string): number {
  let scale = usualOf.get(currency)
  if (scale === undefined) usualOf.set(currency, (scale = usualDecimals(currency)))
  return scale
}

/**
 * The scale of one minor unit (M8) of amounts compared: the finest of the currency's usual decimals
 * and the amounts' own scales. A cent in euros, even for "-18" (scale 0); a yen in yen; 0.001 in
 * dinars; never coarser than what either side wrote. The rule of M5's `minorUnit` (match.ts).
 */
function unitScale(currency: string, scales: readonly number[]): number {
  return Math.max(usualScale(currency), ...scales)
}

interface Bucket {
  usual: number // the currency's usual decimals
  scale: number // the largest of `usual` and its amounts' scales: every magnitude is a whole number at it
  lines: Map<number, Item<GroupLine>[]>
  legs: Map<number, Item<FreeLeg>[]>
  lineItems: Item<GroupLine>[]
  legItems: Item<FreeLeg>[]
}

function bucketsOf(lines: readonly GroupLine[], legs: readonly FreeLeg[]): Map<string, Bucket> {
  const buckets = new Map<string, Bucket>()
  const bucket = (key: string, currency: string): Bucket => {
    let b = buckets.get(key)
    if (b === undefined) {
      const usual = unitScale(currency, [])
      b = {
        usual,
        scale: usual,
        lines: new Map(),
        legs: new Map(),
        lineItems: [],
        legItems: [],
      }
      buckets.set(key, b)
    }
    return b
  }
  const keyed = <T extends { account: ShortId; day: string; amount: MoneyAmount }>(
    xs: readonly T[],
  ) =>
    xs.flatMap((x) => {
      const key = bucketOf(x.account, x.amount)
      const day = dayNumber(x.day)
      return key === null || Number.isNaN(day) ? [] : [{ x, key, day }]
    })
  const keyedLines = keyed(lines)
  const keyedLegs = keyed(legs)
  for (const { x, key } of [...keyedLines, ...keyedLegs]) {
    const b = bucket(key, x.amount.currency)
    b.scale = Math.max(b.scale, x.amount.scale)
  }
  const add = <T>(byDay: Map<number, Item<T>[]>, all: Item<T>[], item: Item<T>) => {
    all.push(item)
    const held = byDay.get(item.day)
    if (held === undefined) byDay.set(item.day, [item])
    else held.push(item)
  }
  for (const { x, key, day } of keyedLines) {
    const b = buckets.get(key)!
    add(b.lines, b.lineItems, { of: x, day, value: magnitude(x.amount, b.scale) })
  }
  for (const { x, key, day } of keyedLegs) {
    const b = buckets.get(key)!
    add(b.legs, b.legItems, { of: x, day, value: magnitude(x.amount, b.scale) })
  }
  return buckets
}

function magnitude(amount: MoneyAmount, scale: number): number {
  return Math.abs(amount.value) * 10 ** (scale - amount.scale)
}

/** The items of the days within a day of `day` (the day before, the day, the day after). */
function within<T>(byDay: Map<number, Item<T>[]>, day: number): Item<T>[] {
  return [...(byDay.get(day - 1) ?? []), ...(byDay.get(day) ?? []), ...(byDay.get(day + 1) ?? [])]
}

// ---- The search: sets of values adding up to a target ---------------------------------------------

/** The first index from `start` whose value is at least `least` (`values` ascending). */
function firstAtLeast(values: readonly number[], least: number, start: number): number {
  let lo = start
  let hi = values.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (values[mid]! < least) lo = mid + 1
    else hi = mid
  }
  return lo
}

/**
 * Every set of `min` to `max` of `values` (positive, ascending) whose sum is within `slack` of
 * `target`, as index lists in ascending order. Equal values at two indices are two sets. Depth
 * first: a branch stops once its smallest completion passes the target, or its largest falls short
 * of it, and the last value of a set is found by a binary search, not a loop over the rest.
 */
function setsAddingUpTo(
  values: readonly number[],
  target: number,
  slack: number,
  min: number,
  max: number,
): number[][] {
  const n = values.length
  const out: number[][] = []
  const chosen: number[] = []
  // largest[r]: the sum of the r largest values.
  const largest = [0]
  for (let r = 1; r <= Math.min(max, n); r++) largest.push(largest[r - 1]! + values[n - r]!)
  const walk = (start: number, partial: number): void => {
    const count = chosen.length
    if (count + 1 >= min) {
      const hi = target + slack - partial
      for (let j = firstAtLeast(values, target - slack - partial, start); j < n; j++) {
        if (values[j]! > hi) break
        out.push([...chosen, j])
      }
    }
    if (count + 2 > max) return
    for (let i = start; i < n - 1; i++) {
      const v = values[i]!
      // The smallest completion: v and the next value, no smaller than v.
      if (partial + v + values[i + 1]! > target + slack) break
      // The largest: v and the largest values after it, as many as the set may still take.
      const room = Math.min(max - count - 1, n - 1 - i)
      if (partial + v + largest[room]! < target - slack) continue
      chosen.push(i)
      walk(i + 1, partial + v)
      chosen.pop()
    }
  }
  walk(0, 0)
  return out
}

// ---- Splits and covers ------------------------------------------------------------------------------

/** Plain string order (ids are lowercase hex, so this is the order of the ids). */
const compareIds = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const byValueThen =
  <T>(tie: (a: T, b: T) => number) =>
  (a: Item<T>, b: Item<T>) =>
    a.value - b.value || tie(a.of, b.of)
const byFileOrder = (a: GroupLine, b: GroupLine) =>
  a.file_order - b.file_order || compareIds(a.ref, b.ref)
const byId = (a: FreeLeg, b: FreeLeg) => compareIds(a.transaction_id, b.transaction_id)

/** A found group, with what orders it and what it holds. */
interface Found {
  group: MlGroup
  lines: GroupLine[] // in file order
  legKeys: string[]
  ids: string[] // its legs' transaction ids, ascending
}

const legKey = (transaction_id: UUID, account: ShortId) => `${transaction_id}|${account}`

function splitOf(lines: GroupLine[], leg: FreeLeg, off: boolean): Found {
  lines.sort(byFileOrder)
  return {
    group: {
      kind: 'split',
      refs: lines.map((l) => l.ref),
      transaction_id: leg.transaction_id,
      leg: leg.account,
      off,
    },
    lines,
    legKeys: [legKey(leg.transaction_id, leg.account)],
    ids: [leg.transaction_id],
  }
}

/**
 * M7, M8, M9: for each leg, its exact splits, or with none, its splits one minor unit off. The unit
 * is that of the leg and the set's own lines (`unitScale`): a line written finer makes it finer.
 */
function splitsOf(b: Bucket): Found[] {
  /** One minor unit at `scale`, as a magnitude at the bucket's scale. */
  const unitAt = (scale: number) => ML_TOLERANCES.minorUnits * 10 ** (b.scale - scale)
  const found: Found[] = []
  for (const leg of b.legItems) {
    const target = leg.value
    const { currency, scale: legScale } = leg.of.amount
    // The widest a set's unit can be: its lines only ever make it finer.
    const slack = unitAt(unitScale(currency, [legScale]))
    const window = within(b.lines, leg.day)
      .filter((l) => l.value <= target + slack)
      .sort(byValueThen(byFileOrder))
    const values = window.map((l) => l.value)
    const sets = setsAddingUpTo(values, target, slack, 2, ML_TOLERANCES.splitMax)
    const sumOf = (set: number[]) => set.reduce((s, i) => s + values[i]!, 0)
    const exact = sets.filter((set) => sumOf(set) === target)
    const scalesOf = (set: number[]) => set.map((i) => window[i]!.of.amount.scale)
    const near = sets.filter(
      (set) =>
        Math.abs(sumOf(set) - target) <= unitAt(unitScale(currency, [legScale, ...scalesOf(set)])),
    )
    const kept = exact.length > 0 ? exact : near
    for (const set of kept) {
      found.push(
        splitOf(
          set.map((i) => window[i]!.of),
          leg.of,
          exact.length === 0,
        ),
      )
    }
  }
  return found
}

/** Whether every leg names one merchant, or every leg one bank text (case and outer spaces aside). */
function shareCounterparty(legs: readonly FreeLeg[]): boolean {
  const one = (xs: (string | null)[]) => xs[0] != null && xs.every((x) => x === xs[0])
  return (
    one(legs.map((l) => l.merchant_id)) ||
    one(legs.map((l) => l.bank_text?.trim().toLowerCase() || null))
  )
}

/** M10: each line equal to the sum of 2 to `coverMax` legs within a day of it; exact only. */
function coversOf(b: Bucket): Found[] {
  const found: Found[] = []
  for (const line of b.lineItems) {
    const target = line.value
    const window = within(b.legs, line.day)
      .filter((l) => l.value < target)
      .sort(byValueThen(byId))
    const values = window.map((l) => l.value)
    for (const set of setsAddingUpTo(values, target, 0, 2, ML_TOLERANCES.coverMax)) {
      const legs = set.map((i) => window[i]!.of).sort(byId)
      found.push({
        group: {
          kind: 'covers',
          ref: line.of.ref,
          transaction_ids: legs.map((l) => l.transaction_id),
          preselected: shareCounterparty(legs),
        },
        lines: [line.of],
        legKeys: legs.map((l) => legKey(l.transaction_id, l.account)),
        ids: legs.map((l) => l.transaction_id),
      })
    }
  }
  return found
}

// ---- M11: groups that share a line or a leg --------------------------------------------------------

function compareLists<T>(a: readonly T[], b: readonly T[], by: (x: T, y: T) => number): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const c = by(a[i]!, b[i]!)
    if (c !== 0) return c
  }
  return a.length - b.length
}

/** The order of groups: by their first line in the file, splits before covers, then by what they hold. */
function compareFound(a: Found, b: Found): number {
  return (
    a.lines[0]!.file_order - b.lines[0]!.file_order ||
    (a.group.kind === b.group.kind ? 0 : a.group.kind === 'split' ? -1 : 1) ||
    compareLists(a.lines, b.lines, byFileOrder) ||
    compareLists(a.ids, b.ids, compareIds)
  )
}

/** Sets of groups linked by a shared line or leg (union-find), each in group order. */
function linked(found: readonly Found[]): Found[][] {
  const parent = found.map((_, i) => i)
  const root = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!
      i = parent[i]!
    }
    return i
  }
  const first = new Map<string, number>()
  found.forEach((f, i) => {
    const keys = [...f.lines.map((l) => `line ${l.ref}`), ...f.legKeys.map((k) => `leg ${k}`)]
    for (const key of keys) {
      const j = first.get(key)
      if (j === undefined) first.set(key, i)
      else parent[root(i)] = root(j)
    }
  })
  const sets = new Map<number, Found[]>()
  found.forEach((f, i) => {
    const r = root(i)
    const set = sets.get(r)
    if (set === undefined) sets.set(r, [f])
    else set.push(f)
  })
  return [...sets.values()]
}

/** Among the lines no match took and the legs no line took. */
export function findGroups(lines: readonly GroupLine[], legs: readonly FreeLeg[]): MlGroups {
  const found: Found[] = []
  for (const b of bucketsOf(lines, legs).values()) {
    // One by one, not push(...): a dense account finds more groups than a call takes arguments.
    for (const f of splitsOf(b)) found.push(f)
    for (const f of coversOf(b)) found.push(f)
  }
  found.sort(compareFound)
  const groups: MlGroup[] = []
  const contested: MlGroup[][] = []
  for (const set of linked(found)) {
    if (set.length === 1) groups.push(set[0]!.group)
    else {
      // Contested: listed, none chosen (M11).
      contested.push(
        set.map((f) => (f.group.kind === 'covers' ? { ...f.group, preselected: false } : f.group)),
      )
    }
  }
  return { groups, contested }
}

// ---- M6a: a match whose note names the total of a split it would complete --------------------------

/**
 * A word that is a number, with what may stand before it (a sign, a currency sign, a bracket) and
 * after it: "30", "30.5", "30.00" or "30,00". The rule of T7's `NUMBER_WORD` (notes.ts), which takes
 * the bank's total out of a split's notes (S7): the two must agree. So "12:30", "2026-11-30",
 * "Shop30", "#30", "30/40" and "1,980.00" name no number.
 */
const NUMBER_WORD = /^[([{]*[+\-−]?\p{Sc}?(\d+)(?:[.,](\d{1,2}))?\p{Sc}?[)\]}.,;:!?]*$/u

/** `word` without the currency's code written against it ("30.00EUR", "EUR30"), as T7's `withoutCode`. */
function withoutCode(word: string, code: string): string {
  const lower = word.toLowerCase()
  if (
    lower.length > code.length &&
    lower.endsWith(code) &&
    /\d/.test(word[word.length - code.length - 1]!)
  ) {
    return word.slice(0, -code.length)
  }
  if (lower.length > code.length && lower.startsWith(code) && /\d/.test(word[code.length]!)) {
    return word.slice(code.length)
  }
  return word
}

/** The numbers a note names, word by word, as decimals ("Shop 30,00 €", "EUR30" and "30" name 30). */
function numbersNamed(note: string | null, currency: string): { value: number; scale: number }[] {
  if (note === null) return []
  const code = currency.toLowerCase()
  const out: { value: number; scale: number }[] = []
  for (const word of note.trim().split(/\s+/)) {
    const m = NUMBER_WORD.exec(withoutCode(word, code))
    if (m === null) continue
    const fraction = m[2] ?? ''
    const value = Number(m[1]! + fraction)
    if (Number.isSafeInteger(value)) out.push({ value, scale: fraction.length })
  }
  return out
}

function sameMagnitude(named: { value: number; scale: number }, amount: MoneyAmount): boolean {
  const scale = Math.max(named.scale, amount.scale)
  return magnitude({ ...named, currency: '' }, scale) === magnitude(amount, scale)
}

/**
 * M6a: an M1 match whose note names, as a number, the total of another free leg a split with this
 * line would complete exactly. With several such splits, the leg nearest the line's day, then the
 * fewest lines, then the lines first in the file, then the smallest transaction id.
 */
export function splitHint(
  match: { ref: string; transaction_id: UUID },
  line: GroupLine,
  lines: readonly GroupLine[],
  legs: readonly FreeLeg[],
): MlGroup | null {
  const key = bucketOf(line.account, line.amount)
  const day = dayNumber(line.day)
  const named = numbersNamed(line.note, line.amount.currency)
  if (key === null || Number.isNaN(day) || named.length === 0) return null
  const targets = legs.filter(
    (leg) =>
      leg.transaction_id !== match.transaction_id &&
      bucketOf(leg.account, leg.amount) === key &&
      Math.abs(dayNumber(leg.day) - day) <= 1 &&
      named.some((n) => sameMagnitude(n, leg.amount)),
  )
  const others = lines.filter(
    (l) => l.ref !== line.ref && l.ref !== match.ref && bucketOf(l.account, l.amount) === key,
  )
  let best: { found: Found; distance: number } | null = null
  for (const leg of targets) {
    const legDay = dayNumber(leg.day)
    const near = others.filter((l) => Math.abs(dayNumber(l.day) - legDay) <= 1)
    const scale = Math.max(leg.amount.scale, line.amount.scale, ...near.map((l) => l.amount.scale))
    const rest = magnitude(leg.amount, scale) - magnitude(line.amount, scale)
    if (rest <= 0) continue
    const window = near
      .map((l) => ({ of: l, day: 0, value: magnitude(l.amount, scale) }))
      .sort(byValueThen(byFileOrder))
    const values = window.map((l) => l.value)
    for (const set of setsAddingUpTo(values, rest, 0, 1, ML_TOLERANCES.splitMax - 1)) {
      const found = splitOf([line, ...set.map((i) => window[i]!.of)], leg, false)
      const distance = Math.abs(legDay - day)
      if (best === null || ranksBefore(found, distance, best)) best = { found, distance }
    }
  }
  return best?.found.group ?? null
}

/** Whether a hint's split comes before the best so far (`splitHint`'s order). */
function ranksBefore(
  found: Found,
  distance: number,
  best: { found: Found; distance: number },
): boolean {
  const order =
    distance - best.distance ||
    found.lines.length - best.found.lines.length ||
    compareLists(found.lines, best.found.lines, byFileOrder) ||
    compareIds(found.ids[0]!, best.found.ids[0]!)
  return order < 0
}
