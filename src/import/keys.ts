import { momentFromWallSeconds } from '../db/LocalMoment'
import type { MoneyAmount } from '../db/MoneyAmount'
import type { ShortId } from '../db/shortId'
import type { ImportLine } from '../db/types'
import { nameBasedId, type UUID } from '../db/uuid'
import {
  BRIDGE_KINDS,
  aligned,
  bridgeKind,
  bridgesOf,
  bridgesOfRecorded,
  compareDecimals,
  compareText,
  decimalOf,
  fieldsOf,
  keyText,
  parseDecimal,
  recordedFieldsOf,
  type Decimal,
  type LineFields,
} from './bridges'
import { textMatch } from './textMatch'
import type { Tolerances } from './tolerances'
import { STATEMENT_SOURCES, type ImportSource, type KeyedLine, type ParsedLine } from './types'

// Line keys, occurrences and lookups in the table of lines (design §7). Count, don't test for
// existence: a key the file holds n times and the table m times adds the lines beyond m, and
// identical twins are told apart by their occurrence. A line's key and occurrence make its row's
// id, and its id the id of the transaction it creates, on every device alike; so the text of a
// key is frozen once written.

/** The zone a file's wall clocks are read in unless its lines say otherwise (§7.1). */
export const DEFAULT_ZONE = 'Europe/Berlin'

const WALL = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/
const DAY = /^\d{4}-\d{2}-\d{2}$/

/**
 * The instant of a wall clock 'YYYY-MM-DD HH:MM:SS' written in `zone`. A time in the hour a
 * fall-back repeats is always read as the same one of its two copies (the later one in
 * Europe/Berlin), so a line keys alike every time.
 */
export function instantOfWall(wall: string, zone: string): Date {
  const m = WALL.exec(wall)
  if (!m) throw new Error(`Not a wall-clock time 'YYYY-MM-DD HH:MM:SS': "${wall}"`)
  return new Date(momentFromWallSeconds(m[1]!, m[2]!, zone).local)
}

/** A time at exactly 00:00:00.000 UTC: a date-only booking or a dated line, not a time of day. */
export function isSyntheticTime(at: Date): boolean {
  return (
    at.getUTCHours() === 0 &&
    at.getUTCMinutes() === 0 &&
    at.getUTCSeconds() === 0 &&
    at.getUTCMilliseconds() === 0
  )
}

function dayStart(day: string): Date {
  if (!DAY.test(day)) throw new Error(`Not a date 'YYYY-MM-DD': "${day}"`)
  return new Date(`${day}T00:00:00.000Z`)
}

/** The line's bank moment: its Started time in `zone`; a dated line: its date at 00:00Z. */
export function lineAt(line: ParsedLine, zone: string): Date {
  if (line.started !== null) return instantOfWall(line.started, zone)
  if (line.date !== null) return dayStart(line.date)
  throw new Error(
    `A ${line.source} line at position ${line.position} has neither a time nor a date`,
  )
}

function need<T>(value: T | null, what: string, line: ParsedLine): T {
  if (value === null) {
    throw new Error(
      `A ${line.state} ${line.source} line at position ${line.position} has no ${what}`,
    )
  }
  return value
}

function amountText(amount: MoneyAmount): string {
  return keyText(decimalOf(amount))
}

/**
 * The line's key (design §7.1–§7.3), as canonical text:
 * - CSV completed `csv|<product>|<started>|<completed>|<amount>|<currency>`, both moments as UTC
 *   instants worked out in `zone`; pending `csv|<product>|<started>|<amount>|<currency>|pending`;
 *   reverted the same with `|reverted`, so it never reads as its pending line;
 * - account PDF completed `pdf|<product>|<date>|<amount>|<balance>`; pending
 *   `pdf|pending|<date>|<amount>|<text match>`; reverted the same with `reverted`;
 * - savings statement `sav|<date>|<amount>|<balance>`.
 * Amounts are written by `keyText`. Type, Description and Fee stay out (they differ between the
 * en-gb and en-us exports, §7.1).
 */
export function lineKeyOf(line: ParsedLine, zone: string): string {
  const amount = amountText(line.amount)
  switch (line.source) {
    case 'revolut-csv': {
      const started = instantOfWall(need(line.started, 'Started time', line), zone).toISOString()
      const head = `csv|${line.product}|${started}`
      if (line.state === 'completed') {
        const completed = instantOfWall(need(line.completed, 'Completed time', line), zone)
        return `${head}|${completed.toISOString()}|${amount}|${line.currency}`
      }
      return `${head}|${amount}|${line.currency}|${line.state}`
    }
    case 'revolut-pdf': {
      const date = need(line.date, 'date', line)
      if (line.state === 'completed') {
        const balance = line.balance === null ? '' : amountText(line.balance)
        return `pdf|${line.product}|${date}|${amount}|${balance}`
      }
      return `pdf|${line.state}|${date}|${amount}|${textMatch(line.text)}`
    }
    case 'revolut-savings-pdf': {
      const balance = line.balance === null ? '' : amountText(line.balance)
      return `sav|${need(line.date, 'date', line)}|${amount}|${balance}`
    }
  }
  throw new Error(`No line key for the source ${String(line.source)}`)
}

/** `nameBasedId('import_line', source, account, key, occurrence)` (design §6.1). */
export function importLineId(
  source: string,
  accountId: ShortId,
  lineKey: string,
  occurrence: number,
): UUID {
  return nameBasedId('import_line', source, accountId, lineKey, String(occurrence))
}

/**
 * The id of the transaction lines create (design §6.5): from the smallest of their line ids, so
 * the two legs of an own transfer give the same id on every device.
 */
export function importTransactionId(lineIds: readonly UUID[]): UUID {
  if (lineIds.length === 0) throw new Error('A transaction from an import needs at least one line')
  const smallest = lineIds.reduce((a, b) => (compareText(b, a) < 0 ? b : a))
  return nameBasedId('import_transaction', smallest)
}

/**
 * What a recorded line keeps in `raw` (design §6.1): the file's own fields as given, and
 * `parsed`, the parsed fields (`LineFields`: amounts as decimal strings at their own scale).
 * Bridges and the `changed` check read `parsed`, never the file's own fields.
 */
export function rawOf(line: ParsedLine): Record<string, unknown> {
  return { ...line.raw, parsed: fieldsOf(line) }
}

// ---------- occurrences ----------

export interface KeyInput {
  ref: string
  file_id: UUID
  account_id: ShortId
  line: ParsedLine
  zone: string
}

function compareBalances(a: Decimal | null, b: Decimal | null): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1
  return compareDecimals(a, b)
}

/**
 * Keys the lines and numbers the lines with equal keys (per account and source): 1, 2, … in the
 * order of their Balance, as a number, then of file and position. Several files of one account
 * and source in one review hold a key as often as the file that holds it most: the copies of a
 * line in the other files go to `copies`, and `keyed` keeps the rest in the order given.
 */
export function assignOccurrences(lines: readonly KeyInput[]): {
  keyed: KeyedLine[]
  copies: string[]
} {
  interface Item {
    input: KeyInput
    index: number
    key: string
    balance: Decimal | null
  }
  const groups = new Map<string, Item[]>()
  lines.forEach((input, index) => {
    const key = lineKeyOf(input.line, input.zone)
    const item: Item = {
      input,
      index,
      key,
      balance: input.line.balance === null ? null : decimalOf(input.line.balance),
    }
    const group = JSON.stringify([input.account_id, input.line.source, key])
    const items = groups.get(group)
    if (items) items.push(item)
    else groups.set(group, [item])
  })

  const occurrences = new Map<number, number>() // input index → occurrence; none for a copy
  for (const items of groups.values()) {
    items.sort(
      (a, b) =>
        compareBalances(a.balance, b.balance) ||
        compareText(a.input.file_id, b.input.file_id) ||
        a.input.line.position - b.input.line.position,
    )
    const perFile = new Map<string, number>()
    const kept = new Set<number>()
    for (const item of items) {
      const n = (perFile.get(item.input.file_id) ?? 0) + 1
      perFile.set(item.input.file_id, n)
      if (kept.has(n)) continue // the same line in another file
      kept.add(n)
      occurrences.set(item.index, n)
    }
  }

  const keyed: KeyedLine[] = []
  const copies: string[] = []
  lines.forEach(({ ref, account_id, line, zone }, index) => {
    const occurrence = occurrences.get(index)
    if (occurrence === undefined) {
      copies.push(ref)
      return
    }
    const line_key = lineKeyOf(line, zone)
    keyed.push({
      ref,
      account_id,
      source: line.source,
      line_key,
      occurrence,
      id: importLineId(line.source, account_id, line_key, occurrence),
      line_at: lineAt(line, zone),
      text_match: textMatch(line.text),
      bridges: bridgesOf(line, zone),
    })
  })
  return { keyed, copies }
}

// ---------- lookups in the table of lines ----------

export type Recorded =
  | { kind: 'new' }
  | { kind: 'seen'; row: ImportLine }
  | { kind: 'bridged'; row: ImportLine }
  | { kind: 'changed'; row: ImportLine; fields: ('fee' | 'balance')[] }
  | { kind: 'completes'; pending: ImportLine }
  | { kind: 'pending_reverted'; pending: ImportLine }

/** The staged file a ref names (`<file id>:<position>`, design §6.3). */
function fileOfRef(ref: string): string {
  const colon = ref.lastIndexOf(':')
  return colon < 0 ? ref : ref.slice(0, colon)
}

function isPendingKey(key: string): boolean {
  return key.startsWith('csv|') ? key.endsWith('|pending') : key.startsWith('pdf|pending|')
}

/** The order lines and rows of one bridge are paired in: their time as written, then their place. */
function bankOrder(f: LineFields): [string, string] {
  return [f.completed ?? f.started ?? f.date ?? '', f.started ?? '']
}

function sameValue(a: Decimal | null, b: Decimal | null): boolean {
  if (a === null || b === null) return a === b
  return compareDecimals(a, b) === 0
}

/** The same sign, and within `percent` of the pending amount. */
function nearPending(amount: Decimal, pending: Decimal, percent: number): boolean {
  const [a, p] = aligned(amount, pending)
  const sign = (v: bigint) => (v < 0n ? -1 : v > 0n ? 1 : 0)
  if (sign(a) !== sign(p)) return false
  const diff = a > p ? a - p : p - a
  const base = p < 0n ? -p : p
  return Number(diff) * 100 <= Number(base) * percent
}

/**
 * What the table of lines already holds for each keyed line (design §7, §9.4):
 * 1. `seen`: a live row of the same account, source, key and occurrence, or `changed` when its
 *    `raw.parsed` holds another Fee or Balance (other text is no change). While the live rows
 *    of a key are occurrences 1…m, as they are unless an import was undone, this is "the first
 *    m lines are seen, the rest are new with occurrences m + 1, …"; a line is never matched to
 *    a row of another occurrence, so a new line's id is never a live row's.
 * 2. `bridged`: a line whose bridge matches a live row of another statement source of the same
 *    account. Bridges are counted like keys: the n-th line of the account and source with a
 *    bridge (seen ones included) is the n-th row of each other source with it, sources
 *    counted one by one; lines and rows taken in their time as written, then their place.
 * 3. `completes`: a completed line with a Started time and a pending-key row (any state but
 *    `replaced`) of the same account and product, the same Started second and the same sign
 *    within `pendingPercent`; a reverted line with such a row is `pending_reverted`.
 * 4. The rest are `new`.
 * A line naming no pocket is looked up under its own account and under each account its file's
 * lines naming a pocket of the same product and currency are keyed under: the accounts its file
 * answered for those pockets (the file is the ref's `<file id>`).
 */
export function lookUp(
  keyed: readonly KeyedLine[],
  lines: ReadonlyMap<string, ParsedLine>,
  recorded: readonly ImportLine[],
  tolerances: Tolerances,
): Map<string, Recorded> {
  const lineOf = (k: KeyedLine): ParsedLine => {
    const l = lines.get(k.ref)
    if (!l) throw new Error(`lookUp: no parsed line for ${k.ref}`)
    return l
  }
  const live = recorded.filter((r) => r.deleted_at_utc === null)
  const found = new Map<string, Recorded>()

  // The accounts each line is looked up under.
  const pocketGroup = (k: KeyedLine, l: ParsedLine) =>
    JSON.stringify([fileOfRef(k.ref), l.source, l.product, l.currency])
  const pocketAccounts = new Map<string, Set<ShortId>>()
  for (const k of keyed) {
    const l = lineOf(k)
    if (l.pocket === null) continue
    const group = pocketGroup(k, l)
    const accounts = pocketAccounts.get(group) ?? new Set<ShortId>()
    accounts.add(k.account_id)
    pocketAccounts.set(group, accounts)
  }
  const accountsOf = new Map<string, ShortId[]>()
  for (const k of keyed) {
    const l = lineOf(k)
    const others =
      l.pocket === null
        ? [...(pocketAccounts.get(pocketGroup(k, l)) ?? [])]
            .filter((a) => a !== k.account_id)
            .sort(compareText)
        : []
    accountsOf.set(k.ref, [k.account_id, ...others])
  }

  // 1. Seen through the key.
  const identity = (account: string, source: string, key: string, occurrence: number) =>
    JSON.stringify([account, source, key, occurrence])
  const byIdentity = new Map<string, ImportLine>()
  for (const row of live) {
    byIdentity.set(identity(row.account_id, row.source, row.line_key, row.occurrence), row)
  }
  for (const k of keyed) {
    for (const account of accountsOf.get(k.ref)!) {
      const row = byIdentity.get(identity(account, k.source, k.line_key, k.occurrence))
      if (!row) continue
      const l = lineOf(k)
      const parsed = recordedFieldsOf(row)
      const fields: ('fee' | 'balance')[] = []
      if (parsed !== null) {
        if (!sameValue(decimalOf(l.fee), parseDecimal(parsed.fee))) fields.push('fee')
        const balance = parsed.balance === null ? null : parseDecimal(parsed.balance)
        if (!sameValue(l.balance === null ? null : decimalOf(l.balance), balance)) {
          fields.push('balance')
        }
      }
      found.set(k.ref, fields.length > 0 ? { kind: 'changed', row, fields } : { kind: 'seen', row })
      break
    }
  }

  // 2. Seen through a bridge.
  const fieldsOfRow = new Map<string, LineFields>()
  const rowsByBridge = new Map<string, ImportLine[]>() // [account, source, bridge] → rows
  const bridgeGroup = (account: string, source: string, bridge: string) =>
    JSON.stringify([account, source, bridge])
  for (const row of live) {
    if (!STATEMENT_SOURCES.includes(row.source as ImportSource)) continue
    const fields = recordedFieldsOf(row)
    if (fields === null) continue
    fieldsOfRow.set(row.id, fields)
    for (const b of bridgesOfRecorded(row)) {
      const group = bridgeGroup(row.account_id, row.source, b)
      const rows = rowsByBridge.get(group)
      if (rows) rows.push(row)
      else rowsByBridge.set(group, [row])
    }
  }
  for (const rows of rowsByBridge.values()) {
    rows.sort((a, b) => {
      const [fa, fb] = [bankOrder(fieldsOfRow.get(a.id)!), bankOrder(fieldsOfRow.get(b.id)!)]
      return (
        compareText(fa[0], fb[0]) ||
        compareText(fa[1], fb[1]) ||
        a.occurrence - b.occurrence ||
        compareText(a.line_key, b.line_key) ||
        compareText(a.id, b.id)
      )
    })
  }
  const ordered = keyed
    .map((k) => ({ k, l: lineOf(k) }))
    .sort((a, b) => {
      const [fa, fb] = [bankOrder(fieldsOf(a.l)), bankOrder(fieldsOf(b.l))]
      return (
        compareText(a.k.account_id, b.k.account_id) ||
        compareText(a.k.source, b.k.source) ||
        compareText(fa[0], fb[0]) ||
        compareText(fa[1], fb[1]) ||
        a.l.position - b.l.position ||
        compareText(a.k.ref, b.k.ref)
      )
    })
  const linesByBridge = new Map<string, KeyedLine[]>()
  for (const { k } of ordered) {
    for (const b of k.bridges) {
      const group = bridgeGroup(k.account_id, k.source, b)
      const groupLines = linesByBridge.get(group)
      if (groupLines) groupLines.push(k)
      else linesByBridge.set(group, [k])
    }
  }
  const usedRows = new Map<string, Set<string>>() // a line's source → the rows its lines took
  for (const kind of BRIDGE_KINDS) {
    for (const { k } of ordered) {
      if (found.has(k.ref)) continue
      const used = usedRows.get(k.source) ?? new Set<string>()
      usedRows.set(k.source, used)
      for (const b of k.bridges) {
        if (bridgeKind(b) !== kind || found.has(k.ref)) continue
        const j = linesByBridge.get(bridgeGroup(k.account_id, k.source, b))!.indexOf(k)
        search: for (const account of accountsOf.get(k.ref)!) {
          for (const other of STATEMENT_SOURCES) {
            if (other === k.source) continue
            const row = rowsByBridge.get(bridgeGroup(account, other, b))?.[j]
            if (row && !used.has(row.id)) {
              found.set(k.ref, { kind: 'bridged', row })
              used.add(row.id)
              break search
            }
          }
        }
      }
    }
  }

  // 3. The completed or reverted version of a pending row.
  const pendingRows = live.filter((row) => {
    if (row.state === 'replaced' || !isPendingKey(row.line_key)) return false
    const fields = recordedFieldsOf(row)
    return fields !== null && fields.started !== null
  })
  // Every line and pending row that may be one payment, the closest amounts paired first, so a
  // pending row goes to one line only, and to the line nearest its amount.
  const pairs: { place: number; k: KeyedLine; l: ParsedLine; row: ImportLine; diff: Decimal }[] = []
  ordered.forEach(({ k, l }, place) => {
    if (found.has(k.ref) || l.state === 'pending' || l.started === null) return
    const amount = decimalOf(l.amount)
    const accounts = accountsOf.get(k.ref)!
    for (const row of pendingRows) {
      if (!accounts.includes(row.account_id)) continue
      const fields = recordedFieldsOf(row)!
      const pendingAmount = parseDecimal(fields.amount)!
      if (
        fields.product !== l.product ||
        row.line_at_utc.getTime() !== k.line_at.getTime() ||
        !nearPending(amount, pendingAmount, tolerances.pendingPercent)
      ) {
        continue
      }
      const [x, y, scale] = aligned(amount, pendingAmount)
      pairs.push({ place, k, l, row, diff: { value: x > y ? x - y : y - x, scale } })
    }
  })
  pairs.sort(
    (a, b) =>
      compareDecimals(a.diff, b.diff) ||
      a.place - b.place ||
      a.row.occurrence - b.row.occurrence ||
      compareText(a.row.id, b.row.id),
  )
  const usedPending = new Set<string>()
  for (const { k, l, row } of pairs) {
    if (found.has(k.ref) || usedPending.has(row.id)) continue
    usedPending.add(row.id)
    found.set(
      k.ref,
      l.state === 'completed'
        ? { kind: 'completes', pending: row }
        : { kind: 'pending_reverted', pending: row },
    )
  }

  // 4. The rest are new, under their own occurrences.
  const result = new Map<string, Recorded>()
  for (const k of keyed) result.set(k.ref, found.get(k.ref) ?? { kind: 'new' })
  return result
}

// ---------- the file's zone ----------

/**
 * The zone a file's wall clocks are read in (design §7.1): the candidate under which most of
 * its completed lines' keys are already recorded, when that is at least 3 and more than under
 * `DEFAULT_ZONE`; else `DEFAULT_ZONE`. Ties go to the earlier candidate. The source is `overlap`
 * when the zone is chosen by at least 3 recorded keys (the default's own included), else `default`.
 */
export function chooseZone(
  lines: readonly ParsedLine[],
  candidates: readonly string[],
  recordedKeys: ReadonlySet<string>,
): { zone: string; source: 'default' | 'overlap' } {
  const completed = lines.filter((l) => l.state === 'completed')
  const countUnder = (zone: string) =>
    completed.filter((l) => recordedKeys.has(lineKeyOf(l, zone))).length
  let zone = DEFAULT_ZONE
  let count = countUnder(DEFAULT_ZONE)
  for (const candidate of candidates) {
    if (candidate === DEFAULT_ZONE) continue
    const n = countUnder(candidate)
    if (n > count) {
      zone = candidate
      count = n
    }
  }
  return count >= 3 ? { zone, source: 'overlap' } : { zone: DEFAULT_ZONE, source: 'default' }
}
