import type { ShortId } from '../../db/shortId'
import type { ImportLine } from '../../db/types'
import { compareText } from '../bridges'
import { decimalOf, keyText } from '../decimals'
import { importLineId } from '../keys'
import { textMatch } from '../textMatch'
import type { KeyedLine, ParsedLine } from '../types'
import { MONEYLOVER_SOURCE } from './types'

// A MoneyLover row's key and occurrence (moneylover design §3.2). The key is its date, signed
// amount and currency under the app account its MoneyLover account maps to; the note, category,
// event and MoneyLover account stay out of it. Rows of one key are paired with the live lines
// recorded for that key by their content first, then in order, so a row keeps its line's
// occurrence, and its id, when its twin is deleted or its note is edited in MoneyLover. The text of
// a key and the order new rows are numbered in are frozen once a line is recorded.

const DAY = /^\d{4}-\d{2}-\d{2}$/

function dateOf(line: ParsedLine): string {
  if (line.date === null || !DAY.test(line.date)) {
    throw new Error(
      `A ${line.source} line at position ${line.position} has no date 'YYYY-MM-DD': ${String(line.date)}`,
    )
  }
  return line.date
}

/** `ml|<date>|<signed amount>|<currency>` (design §3.2); amounts as `keyText` writes them. */
export function mlLineKey(line: ParsedLine): string {
  return `ml|${dateOf(line)}|${keyText(decimalOf(line.amount))}|${line.currency}`
}

/**
 * The line's moment: its date at 12:00 UTC, whatever the device's or the home zone, so the id of
 * a row Add creates (`importTransactionId`) is the same on every device (design §3.2).
 */
export function mlLineAt(line: ParsedLine): Date {
  return new Date(`${dateOf(line)}T12:00:00.000Z`)
}

/** A field of `raw` by its column name, as the reader writes it (`MONEYLOVER_COLUMNS`). */
function field(raw: Record<string, unknown>, name: string): string {
  const value = raw[name]
  return typeof value === 'string' ? value : ''
}

/**
 * What step 1 of the pairing compares: account, note, category, event, Exclude Report (`raw`).
 * The values as written, Exclude Report trimmed and in lower case; `ID` never (it renumbers on
 * every export). `withExclude` false leaves Exclude Report out: the order of step 2 (§3.2).
 */
export function mlContent(raw: Record<string, unknown>, withExclude = true): string {
  return JSON.stringify(contentFields(raw, withExclude))
}

function contentFields(raw: Record<string, unknown>, withExclude: boolean): string[] {
  const fields = [
    field(raw, 'Account'),
    field(raw, 'Note'),
    field(raw, 'Category'),
    field(raw, 'Event'),
  ]
  if (withExclude) fields.push(field(raw, 'Exclude Report').trim().toLowerCase())
  return fields
}

/**
 * The pairing of two lists by content, then by order (§3.2); Task 14 reuses it between two
 * exports. Step 1 pairs items of equal content, each side in its order; step 2 pairs the rest in
 * order. `leftA` and `leftB` keep their order. `shut(x, y)`: `x` may not pair with `y` (each `x`
 * then takes the first `y` left that it may); absent, any pair may.
 */
export function pairByContent<A, B>(
  a: readonly A[],
  b: readonly B[],
  contentA: (x: A) => string,
  contentB: (x: B) => string,
  orderA: (x: A) => number,
  orderB: (x: B) => number,
  shut: (x: A, y: B) => boolean = () => false,
): { pairs: [A, B, 'content' | 'order'][]; leftA: A[]; leftB: B[] } {
  const byA = [...a].sort((x, y) => orderA(x) - orderA(y))
  const byB = [...b].sort((x, y) => orderB(x) - orderB(y))
  const waiting = new Map<string, number[]>() // content → indexes into byB, in order
  byB.forEach((y, i) => {
    const content = contentB(y)
    const queue = waiting.get(content)
    if (queue) queue.push(i)
    else waiting.set(content, [i])
  })
  const pairs: [A, B, 'content' | 'order'][] = []
  const taken = new Set<number>()
  const restA: A[] = []
  for (const x of byA) {
    const queue = waiting.get(contentA(x)) ?? []
    const at = queue.findIndex((i) => !shut(x, byB[i]!))
    if (at < 0) {
      restA.push(x)
      continue
    }
    const [i] = queue.splice(at, 1)
    taken.add(i!)
    pairs.push([x, byB[i!]!, 'content'])
  }
  const restB = byB.filter((_, i) => !taken.has(i))
  const leftA: A[] = []
  for (const x of restA) {
    const at = restB.findIndex((y) => !shut(x, y))
    if (at < 0) {
      leftA.push(x)
      continue
    }
    pairs.push([x, restB.splice(at, 1)[0]!, 'order'])
  }
  return { pairs, leftA, leftB: restB }
}

export interface MlKeyInput {
  ref: string
  account_id: ShortId
  line: ParsedLine
  file_order: number // ParsedLine.position, never MoneyLover's ID column
  /**
   * The recorded lines its export left staging as at an earlier Import (`StagedFile.left_lines`):
   * rows of the same export already, so never paired with this row (an export lists each row once).
   * A row of another export may still pair with them.
   */
  left?: ReadonlySet<string>
}

export interface MlKeyed extends KeyedLine {
  paired: 'content' | 'order' | null // how it found its recorded line; null: new
  recorded: ImportLine | null
}

export interface MlKeys {
  keyed: Map<string, MlKeyed>
  unpaired: ImportLine[] // recorded lines of the keys met that no row took: missing candidates
  uncertain: Set<string> // refs of a key group where a row paired by order and a line is unpaired (R12)
}

interface Row {
  input: MlKeyInput
  fields: string[] // account, note, category, event, Exclude Report: the order's
  content: string // mlContent: step 1's
  rank: number // its place in the group (`compareRows`)
}

/** Account, note, category, event, then Exclude Report, field by field as text (code units). */
function compareFields(a: readonly string[], b: readonly string[]): number {
  for (let i = 0; i < a.length; i++) {
    const by = compareText(a[i]!, b[i]!)
    if (by !== 0) return by
  }
  return 0
}

/**
 * Step 2's order and the order new rows are numbered in (§3.2): account, note, category and
 * event, field by field as text (code units: "Coffee" before "Coffee shop" before "coffee"), then
 * Exclude Report, then the place in the file. Frozen once a line is recorded.
 */
function compareRows(a: Row, b: Row): number {
  return (
    compareFields(a.fields, b.fields) ||
    a.input.file_order - b.input.file_order ||
    compareText(a.input.ref, b.input.ref)
  )
}

/**
 * The order `keyMoneyLover` gives the rows of one key group (`compareRows`), for two lines of one
 * export: their content fields, then their place in the file (`position`, the file order). So a
 * newer export's choices land on the lines with the ids the keying gives them (`supersede`).
 */
export function compareMlLines(a: ParsedLine, b: ParsedLine): number {
  return (
    compareFields(contentFields(a.raw, true), contentFields(b.raw, true)) || a.position - b.position
  )
}

function countByContent(lines: readonly ImportLine[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const line of lines) {
    const content = mlContent(line.raw)
    counts.set(content, (counts.get(content) ?? 0) + 1)
  }
  return counts
}

/**
 * The rows of `rows` (in rank order) that came back to the key of a `replaced` line: a row of a
 * replaced line's content that no live line of that content takes in step 1. Such a row was
 * edited in MoneyLover and edited back (R8); it comes in new, for R8 to pair it with the line
 * that replaced its own, and never takes a twin's line by order in step 2.
 */
function backFromEdit(
  rows: readonly Row[],
  pairable: readonly ImportLine[],
  replaced: readonly ImportLine[],
): Set<Row> {
  const free = countByContent(pairable)
  const left = countByContent(replaced)
  const back = new Set<Row>()
  for (const row of rows) {
    const n = free.get(row.content) ?? 0
    if (n > 0) {
      free.set(row.content, n - 1)
      continue
    }
    const m = left.get(row.content) ?? 0
    if (m > 0) {
      left.set(row.content, m - 1)
      back.add(row)
    }
  }
  return back
}

/**
 * Keys the rows and gives each its occurrence among the rows of its app account and key (§3.2):
 * a row paired with a live recorded line (by content, then by order) takes that line's
 * occurrence; the rows left take the smallest occurrences no live line of the key holds, in the
 * order of their content (Exclude Report last), then of their place in the file. A `replaced`
 * line holds its occurrence but pairs with no row: it already names the line that replaced it.
 * A row that came back to its content (`backFromEdit`) skips step 2 and comes in new. A line a
 * row's own export left staging as (`MlKeyInput.left`) is a row of that export already: it never
 * pairs with that row (a row left staged after an Import took its twin, or another row of its key,
 * is that row, never the taken one), though a row of another export may take it; and while that
 * export still holds a row of the line's MoneyLover account, it is present, never unpaired.
 */
export function keyMoneyLover(
  inputs: readonly MlKeyInput[],
  recorded: readonly ImportLine[],
): MlKeys {
  const groupOf = (account: ShortId, key: string) => JSON.stringify([account, key])

  const lines = new Map<string, ImportLine[]>()
  for (const line of recorded) {
    if (line.source !== MONEYLOVER_SOURCE || line.deleted_at_utc !== null) continue
    const group = groupOf(line.account_id, line.line_key)
    const held = lines.get(group)
    if (held) held.push(line)
    else lines.set(group, [line])
  }

  const groups = new Map<string, { key: string; rows: Row[] }>()
  for (const input of inputs) {
    if (input.line.source !== MONEYLOVER_SOURCE) {
      throw new Error(`Not a MoneyLover line: ${input.ref} (${input.line.source})`)
    }
    const key = mlLineKey(input.line)
    const row: Row = {
      input,
      fields: contentFields(input.line.raw, true),
      content: mlContent(input.line.raw),
      rank: 0,
    }
    const group = groupOf(input.account_id, key)
    const entry = groups.get(group)
    if (entry) entry.rows.push(row)
    else groups.set(group, { key, rows: [row] })
  }

  const found = new Map<string, MlKeyed>()
  const unpaired: ImportLine[] = []
  const uncertain = new Set<string>()
  const keyedOf = (
    { input }: Row,
    line_key: string,
    occurrence: number,
    paired: MlKeyed['paired'],
    line: ImportLine | null,
  ): MlKeyed => ({
    ref: input.ref,
    account_id: input.account_id,
    source: MONEYLOVER_SOURCE,
    line_key,
    occurrence,
    id: importLineId(MONEYLOVER_SOURCE, input.account_id, line_key, occurrence),
    line_at: mlLineAt(input.line),
    text_match: textMatch(input.line.text),
    bridges: [],
    paired,
    recorded: line,
  })

  for (const [group, { key, rows }] of groups) {
    rows.sort(compareRows)
    rows.forEach((row, i) => (row.rank = i))
    const live = lines.get(group) ?? []
    const pairable = live.filter((line) => line.state !== 'replaced')
    // A line only the rows' own exports left: no row of the group may take it (`backFromEdit`).
    const shutForAll = (line: ImportLine) => rows.every((row) => row.input.left?.has(line.id))
    const back = backFromEdit(
      rows,
      pairable.filter((line) => !shutForAll(line)),
      live.filter((line) => line.state === 'replaced'),
    )
    const { pairs, leftA, leftB: unmatched } = pairByContent(
      rows.filter((row) => !back.has(row)),
      pairable,
      (row) => row.content,
      (line) => mlContent(line.raw),
      (row) => row.rank,
      (line) => line.occurrence,
      (row, line) => row.input.left?.has(line.id) === true,
    )
    // Present in an export still holding a row of its MoneyLover account: that export's row.
    const leftB = unmatched.filter(
      (line) =>
        !rows.some(
          (row) =>
            row.input.left?.has(line.id) === true &&
            field(row.input.line.raw, 'Account') === field(line.raw, 'Account'),
        ),
    )
    for (const [row, line, how] of pairs) {
      found.set(row.input.ref, keyedOf(row, key, line.occurrence, how, line))
    }
    const held = new Set(live.map((line) => line.occurrence))
    let next = 1
    for (const row of [...leftA, ...back].sort((a, b) => a.rank - b.rank)) {
      while (held.has(next)) next++
      held.add(next)
      found.set(row.input.ref, keyedOf(row, key, next, null, null))
    }
    unpaired.push(...leftB)
    if (leftB.length > 0 && pairs.some(([, , how]) => how === 'order')) {
      for (const row of rows) uncertain.add(row.input.ref)
    }
  }

  const keyed = new Map<string, MlKeyed>()
  for (const input of inputs) keyed.set(input.ref, found.get(input.ref)!)
  return { keyed, unpaired, uncertain }
}
