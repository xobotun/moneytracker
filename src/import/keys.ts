import { momentFromWallSeconds } from '../db/LocalMoment'
import { moneyAmount, type MoneyAmount } from '../db/MoneyAmount'
import type { ShortId } from '../db/shortId'
import type { ImportLine } from '../db/types'
import { nameBasedId, timedNameBasedId, type UUID } from '../db/uuid'
import {
  BRIDGE_KINDS,
  bridgeInReview,
  bridgeKind,
  bridgesOf,
  bridgesOfRecorded,
  compareBankOrder,
  compareText,
  dayOf,
  fieldsOf,
  netOf,
  recordedFieldsOf,
  type LineFields,
} from './bridges'
import {
  aligned,
  compareDecimals,
  decimalOf,
  keyText,
  parseDecimal,
  type Decimal,
} from './decimals'
import { textMatch } from './textMatch'
import type { Tolerances } from './tolerances'
import {
  STATEMENT_SOURCES,
  type ImportSource,
  type LineKind,
  type KeyedLine,
  type ParsedLine,
  type PartAnswer,
  type PartKey,
} from './types'

// Line keys, occurrences and lookups in the table of lines (design §7). Count, don't test for
// existence: a key the file holds n times and the table m times adds the lines beyond m, and
// identical twins are told apart by their occurrence. A line's key and occurrence make its row's
// id, and its id the id of the transaction it creates, on every device alike; so the text of a
// key is frozen once written.

const WALL = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/

/** Whether a text is a wall-clock time `instantOfWall` reads: `YYYY-MM-DD HH:MM:SS`. */
export const isWallClock = (text: string): boolean => WALL.test(text)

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

/**
 * Whether a line keyed at `at` has a time of day: a Started time that is not the synthetic 00:00
 * UTC (design §8.1). One without is matched by its day and becomes a transaction with a date only
 * (`transaction_at_source` `date`).
 */
export function hasTimeOfDay(line: Pick<ParsedLine, 'started'>, at: Date): boolean {
  return line.started !== null && !isSyntheticTime(at)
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
 * The keyed line `k` as a line of `account`: its key and occurrence, that account's id
 * (`importLineId`). A line naming no pocket is looked up under the pocket accounts its file
 * answered too (`lookUp`); one that completes or reverts a pending row recorded on such an account
 * is that account's line, held and recorded there (MATCH-12.17, MTKR-362).
 */
export function keyedOn(k: KeyedLine, account: ShortId): KeyedLine {
  if (account === k.account_id) return k
  return {
    ...k,
    account_id: account,
    id: importLineId(k.source, account, k.line_key, k.occurrence),
  }
}

/**
 * The live recorded lines that a line naming no pocket left by completing or reverting a pending
 * row that named one (`keyedOn`: recorded on that pocket's account, MATCH-12.17), by id: rows whose
 * own line names no pocket that some live row naming a pocket is `replaced_by`. A later file finds
 * them on any account (`lookUp`, MATCH-12.18), and they are no evidence of the account of the part
 * of lines naming no pocket (`fileParts`, MATCH-12.20).
 */
export function pocketEnders(recorded: readonly ImportLine[]): Map<string, ImportLine> {
  const live = recorded.filter((r) => r.deleted_at_utc === null)
  const ended = new Set<string>()
  for (const row of live) {
    if (row.replaced_by !== null && (recordedFieldsOf(row)?.pocket ?? null) !== null)
      ended.add(row.replaced_by)
  }
  const out = new Map<string, ImportLine>()
  for (const row of live) {
    const fields = recordedFieldsOf(row)
    if (ended.has(row.id) && fields !== null && fields.pocket === null) out.set(row.id, row)
  }
  return out
}

/**
 * The id of the transaction lines create (design §6.5): `timedNameBasedId` of the line with the
 * smallest id, at that line's moment, so the two legs of an own transfer or the lines Pavel
 * combined give the same id on every device, whichever line heads them, and the id sorts by time.
 * Twins of one key at one moment differ by their occurrence, which their line ids hold.
 */
export function importTransactionId(lines: readonly Pick<KeyedLine, 'id' | 'line_at'>[]): UUID {
  if (lines.length === 0) throw new Error('A transaction from an import needs at least one line')
  const first = lines.reduce((a, b) => (compareText(b.id, a.id) < 0 ? b : a))
  return timedNameBasedId(first.line_at, 'import_transaction', first.id)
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

// ---------- holds: a pending payment as its rows record it ----------

/**
 * A hold: the account, its start (the second when the line has a Started time, else the day) and
 * the amount the account moves by. A line or row without one is no hold.
 */
interface Hold {
  account: string
  instant: number | null
  day: string
  net: Decimal
}

function holdOf(row: ImportLine, fields: LineFields): Hold | null {
  const day = fields.started !== null ? dayOf(fields.started) : fields.date
  const net = netOf(row.source, fields)
  if (day === null || !DAY.test(day) || net === null) return null
  const instant = fields.started !== null ? row.line_at_utc.getTime() : null
  return { account: row.account_id, instant, day, net }
}

function sameHold(a: Hold, b: Hold): boolean {
  return (
    a.account === b.account &&
    compareDecimals(a.net, b.net) === 0 &&
    (a.instant !== null && b.instant !== null ? a.instant === b.instant : a.day === b.day)
  )
}

/**
 * The live pending rows of `pending`'s hold on its transaction (`pending` among them, first): the
 * rows one completion or one accepted revert ends (design §9.4). A CSV and a PDF pending row of
 * one hold share a transaction; another hold on it (a pending line Pavel combined with it or
 * picked onto it) is left open, as `lookUp` leaves it.
 */
export function holdRowsOf(pending: ImportLine, recorded: readonly ImportLine[]): ImportLine[] {
  const fields = recordedFieldsOf(pending)
  const hold = fields === null ? null : holdOf(pending, fields)
  const others = recorded.filter((row) => {
    if (row.id === pending.id || row.deleted_at_utc !== null || row.state === 'replaced')
      return false
    if (row.transaction_id === null || row.transaction_id !== pending.transaction_id) return false
    if (!isPendingKey(row.line_key) || hold === null) return false
    const rowFields = recordedFieldsOf(row)
    const rowHold = rowFields === null ? null : holdOf(row, rowFields)
    return rowHold !== null && sameHold(rowHold, hold)
  })
  return [pending, ...others.sort((a, b) => compareText(a.id, b.id))]
}

/**
 * A pending line seen through a bridge as the recorded line `seen` (of another source) whose hold
 * the line ending it in the same Import ends (a completion or an accepted revert of `pending`, the
 * recorded pending row that line takes): `planCommit` records it `replaced` by that line, with no
 * write of its own (design §9.4), and the review says so in its default.
 */
export function endsWithHold(
  line: ParsedLine,
  seen: ImportLine | null,
  pending: ImportLine | null,
  recorded: readonly ImportLine[],
): boolean {
  return (
    line.state === 'pending' &&
    seen !== null &&
    pending !== null &&
    holdRowsOf(pending, recorded).some((r) => r.id === seen.id)
  )
}

// ---------- lookups in the table of lines ----------

/** What the table of lines already holds for a keyed line (`lookUp`). */
export type Recorded =
  | { kind: 'new' }
  | { kind: 'seen'; row: ImportLine }
  | { kind: 'bridged'; row: ImportLine }
  | { kind: 'changed'; row: ImportLine; fields: ('fee' | 'balance')[] }
  | { kind: 'completes'; pending: ImportLine }
  | { kind: 'pending_reverted'; pending: ImportLine }
  /**
   * The line may be the completed version of a recorded pending row (or, `reverted`, its reverted
   * version), but not surely, so it waits for Pavel with that proposed; it is never `new`.
   * `several`: it has more than one candidate, or its one candidate is wanted by another line too
   * (`pending` holds one row per transaction and account). `text`: its one candidate was found by
   * its day, and the texts differ. `moment`: its one candidate has a Started time near the line's,
   * within `sameMomentSeconds` but not the same second (MATCH-12.14); whatever the texts, it never
   * completes by itself.
   */
  | {
      kind: 'pending_ambiguous'
      pending: ImportLine[]
      reverted: boolean
      reason: 'several' | 'text' | 'moment'
    }

/**
 * The accounts a line naming no pocket is also looked up under (`lookUp`'s `pocketAccounts`, by
 * ref): those its file answered for a pocket of the line's source, product and currency
 * (`StagedFile.answers`, keyed by `PartKey` `<source>|<product>|<currency>|<pocket>`), sorted by
 * id. None for a line that names a pocket.
 */
export function pocketAccountsOf(
  answers: Readonly<Record<PartKey, PartAnswer>>,
  line: ParsedLine,
): ShortId[] {
  if (line.pocket !== null) return []
  const head = `${line.source}|${line.product}|${line.currency}|`
  const accounts = new Set<ShortId>()
  for (const [key, answer] of Object.entries(answers)) {
    if (key.startsWith(head) && key.length > head.length && 'account_id' in answer) {
      accounts.add(answer.account_id)
    }
  }
  return [...accounts].sort(compareText)
}

const NO_FILES: ReadonlySet<string> = new Set()

function isPendingKey(key: string): boolean {
  return key.startsWith('csv|') ? key.endsWith('|pending') : key.startsWith('pdf|pending|')
}

function sameValue(a: Decimal | null, b: Decimal | null): boolean {
  if (a === null || b === null) return a === b
  return compareDecimals(a, b) === 0
}

function absDiff(a: Decimal, b: Decimal): Decimal {
  const [x, y, scale] = aligned(a, b)
  return { value: x > y ? x - y : y - x, scale }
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

function addDays(day: string, days: number): string {
  return new Date(dayStart(day).getTime() + days * 86_400_000).toISOString().slice(0, 10)
}

/**
 * What the table of lines already holds for each keyed line (design §7, §9.4):
 * 1. `seen`: a live row of the same account, source, key and occurrence, or `changed` when its
 *    `raw.parsed` holds another Fee or Balance (other text is no change). While the live rows
 *    of a key are occurrences 1…m, as they are unless an import was undone, this is "the first
 *    m lines are seen, the rest are new with occurrences m + 1, …"; a line is never matched to
 *    a row of another occurrence, so a new line's id is never a live row's. A line naming no
 *    pocket is also seen (or `changed`) through a live row of its source, key and occurrence on
 *    any account that a line naming no pocket left by completing or reverting a pending row
 *    naming a pocket (`pocketEnders`, recorded on that pocket's account by `keyedOn`,
 *    MATCH-12.18); never through any other row of another account (MATCH-12.21).
 * 2. `bridged`: a line whose bridge matches a live row of another statement source of the same
 *    account. Bridges are counted like keys: the n-th line of the account and source with a
 *    bridge (seen ones included) is the n-th row of each other source with it, sources
 *    counted one by one, lines and rows taken in `compareBankOrder`. A `pocket` bridge is
 *    looked up only under the account the line is keyed under, never under other pockets'.
 * 3. A completed line that is neither (`completes`) or a reverted one (`pending_reverted`), and
 *    a live pending-key row (any state but `replaced`) of an account it is looked up under whose
 *    hold has not ended. A hold is the account, the start (the Started second when the row has
 *    one, else the start day) and the account side's amount; two holds are the same when all
 *    three agree, the start compared by the second when both have one, else by the day. A hold
 *    has ended when a live statement row records the same hold reverted with a Started time
 *    (in any state, on any transaction), or, on the row's own transaction, records the same
 *    hold as a pending row in state `replaced` (the hold seen by another source, completed) or
 *    as a completed line with a Started time. Another line on the transaction (a payment Pavel
 *    combined with it or picked it onto) does not end it. A recorded reverted line known only
 *    by its day (the PDF's) may be this hold's or a twin's: such a row pairs only with a
 *    completed line at its own Started second. Then: the same product (the PDF's Pending and
 *    Reverted lines are Current's), the same sign and the account side within `pendingPercent`
 *    of the row's, and
 *    - both with a Started time: the same second; these pair first, the closest amounts first.
 *      Both with a time of day (`hasTimeOfDay`, MATCH-02.5) started within `sameMomentSeconds`
 *      of each other but not the same second (`near`, MATCH-12.14), a row is a candidate as one
 *      found by its day is, except that it never
 *      completes by itself: a line whose one candidate it is, wanted by no other line, waits
 *      (`pending_ambiguous`, `moment`) and takes no row; a row of one transaction found so counts
 *      for the whole transaction on its account. A `dayBlocked` row pairs only at its own second;
 *    - else by day: a line with a Started time against a PDF pending row, its Started day is
 *      the row's date; a booking-dated line (a completed PDF line) is booked from the row's start
 *      day to `pendingDays` after it; a reverted PDF line, dated by its start, on the start day.
 *      Reverted lines claim their rows first. A line with one candidate that no other line
 *      wants completes it when the texts agree, and only then takes it; else it waits
 *      (`pending_ambiguous`, `text`) and leaves the row to a line whose text agrees. Any other
 *      line with candidates waits (`several`). Rows of one transaction on one account are one
 *      candidate: a transfer's two legs are two (MATCH-12.15).
 *    The lesser line of a bridge within the review (`bridgeInReview`) does not search: it is
 *    the same bank line as the one it bridges to. A statement lists each payment once
 *    (MATCH-12.9): a row is never found near a line of a file that still lists its hold as
 *    pending (a pending line of the file seen, changed or bridged as one of the hold's rows,
 *    `filesOf` naming the files a line and its copies are in), nor near a line of `notNear`
 *    (`lookUpReview`: it is another hold's at its own second), nor where `nearBlocked` says so
 *    (`holdsInReview`: a copy's file; `lookUpReview`: a row the line's own file left staging as). The same second and the day pair as they always did.
 * 4. The rest are `new`.
 * A line naming no pocket is looked up under its own account and under `pocketAccounts`' accounts
 * for its ref (`pocketAccountsOf`: those its file answered for pockets of its product and currency).
 * `canComplete` leaves out a pending row a line can never complete (`holdsInReview`: one of its own
 * file); every row is a candidate otherwise.
 */
export function lookUp(
  keyed: readonly KeyedLine[],
  lines: ReadonlyMap<string, ParsedLine>,
  recorded: readonly ImportLine[],
  tolerances: Tolerances,
  pocketAccounts: ReadonlyMap<string, readonly ShortId[]>,
  canComplete: (ref: string, row: ImportLine) => boolean = () => true,
  more: {
    filesOf?: (ref: string) => ReadonlySet<string>
    notNear?: ReadonlySet<string>
    nearBlocked?: (ref: string, row: ImportLine) => boolean
  } = {},
): Map<string, Recorded> {
  const filesOf = more.filesOf ?? (() => NO_FILES)
  const notNear = more.notNear ?? NO_FILES
  const nearBlocked = more.nearBlocked ?? (() => false)
  const lineOf = (k: KeyedLine): ParsedLine => {
    const l = lines.get(k.ref)
    if (!l) throw new Error(`lookUp: no parsed line for ${k.ref}`)
    return l
  }
  const live = recorded.filter((r) => r.deleted_at_utc === null)
  const found = new Map<string, Recorded>()

  // The accounts each line is looked up under.
  const accountsOf = new Map<string, ShortId[]>()
  for (const k of keyed) {
    const others =
      lineOf(k).pocket === null
        ? (pocketAccounts.get(k.ref) ?? []).filter((a) => a !== k.account_id)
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
  // A line naming no pocket that completed or reverted a pending row naming a pocket is recorded
  // on that pocket's account (MATCH-12.17): a line naming no pocket finds it by its source, key
  // and occurrence on any account, also where its file keys it elsewhere (MATCH-12.18). Only such
  // rows: any other completion stays its own account's (an identical line of another account is
  // its own, MATCH-12.21).
  const byEnder = new Map<string, ImportLine>()
  for (const row of pocketEnders(live).values()) {
    byEnder.set(identity('', row.source, row.line_key, row.occurrence), row)
  }
  for (const k of keyed) {
    const l = lineOf(k)
    const row =
      accountsOf
        .get(k.ref)!
        .map((account) => byIdentity.get(identity(account, k.source, k.line_key, k.occurrence)))
        .find((r) => r !== undefined) ??
      (l.pocket === null
        ? byEnder.get(identity('', k.source, k.line_key, k.occurrence))
        : undefined)
    if (!row) continue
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
  }

  // 2. Seen through a bridge.
  const fieldsOfRow = new Map<string, LineFields>()
  const rowsByBridge = new Map<string, ImportLine[]>() // [account, source, bridge] → rows
  const bridgeGroup = (account: string, source: string, bridge: string) =>
    JSON.stringify([account, source, bridge])
  for (const row of live) {
    const fields = recordedFieldsOf(row)
    if (fields === null) continue
    fieldsOfRow.set(row.id, fields)
    if (!STATEMENT_SOURCES.includes(row.source as ImportSource)) continue
    for (const b of bridgesOfRecorded(row)) {
      const group = bridgeGroup(row.account_id, row.source, b)
      const rows = rowsByBridge.get(group)
      if (rows) rows.push(row)
      else rowsByBridge.set(group, [row])
    }
  }
  for (const rows of rowsByBridge.values()) {
    rows.sort(
      (a, b) =>
        compareBankOrder(fieldsOfRow.get(a.id)!, fieldsOfRow.get(b.id)!) ||
        a.occurrence - b.occurrence ||
        compareText(a.line_key, b.line_key) ||
        compareText(a.id, b.id),
    )
  }
  const ordered = keyed
    .map((k) => {
      const l = lineOf(k)
      const fields = fieldsOf(l)
      return { k, l, fields, net: netOf(l.source, fields)! }
    })
    .sort(
      (a, b) =>
        compareText(a.k.account_id, b.k.account_id) ||
        compareText(a.k.source, b.k.source) ||
        compareBankOrder(a.fields, b.fields) ||
        a.l.position - b.l.position ||
        compareText(a.k.ref, b.k.ref),
    )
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
        // A pocket bridge names no pocket: only the account the line is keyed under is its pocket.
        const accounts = kind === 'pocket' ? [k.account_id] : accountsOf.get(k.ref)!
        search: for (const account of accounts) {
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

  // 3. The completed or reverted version of a recorded pending row.
  interface Pending {
    row: ImportLine
    fields: LineFields
    startDay: string
    net: Decimal
    /**
     * Its transaction and account: rows of one transaction on one account are one candidate. A
     * transfer's two legs are two: each account's completed line completes its own side
     * (MATCH-12.15, MTKR-359).
     */
    group: string
    /**
     * A reverted line known only by its day (the PDF's) is recorded for a hold like this one:
     * it may be this hold's or a twin's, so only a completed line at the row's own Started
     * second still completes it.
     */
    dayBlocked: boolean
  }
  // A pending row is done, and never completed or undone by another line, when its own hold
  // has ended: a recorded reverted line of the same hold with a Started time (any state, any
  // transaction), or, on the same transaction, the same hold's pending row seen by another
  // source in state `replaced`, or the same hold's completed line with a Started time. Another
  // line on the transaction (a payment Pavel combined with it or picked it onto) does not end
  // it. A recorded reverted line known only by its day marks the pending rows of its hold
  // `dayBlocked` instead. Rows from a sync count alike.
  const statementRows = live.filter((r) => STATEMENT_SOURCES.includes(r.source as ImportSource))
  const ended: { hold: Hold; transaction: UUID | null }[] = []
  const dayReverted: Hold[] = []
  for (const r of statementRows) {
    const fields = fieldsOfRow.get(r.id)
    if (!fields) continue
    if (fields.state === 'reverted' && fields.started === null) {
      const hold = holdOf(r, fields)
      if (hold) dayReverted.push(hold)
      continue
    }
    const pending = isPendingKey(r.line_key)
    const counts =
      fields.state === 'reverted' ||
      (pending && r.state === 'replaced' && r.transaction_id !== null) ||
      (!pending &&
        fields.state === 'completed' &&
        fields.started !== null &&
        r.transaction_id !== null)
    const hold = counts ? holdOf(r, fields) : null
    if (hold)
      ended.push({ hold, transaction: fields.state === 'reverted' ? null : r.transaction_id })
  }
  const pendingRows: Pending[] = []
  for (const row of live) {
    const fields = fieldsOfRow.get(row.id)
    if (row.state === 'replaced' || !isPendingKey(row.line_key) || !fields) continue
    const hold = holdOf(row, fields)
    if (hold === null) continue
    const isEnded = ended.some(
      (e) =>
        (e.transaction === null || e.transaction === row.transaction_id) && sameHold(e.hold, hold),
    )
    if (isEnded) continue
    pendingRows.push({
      row,
      fields,
      startDay: hold.day,
      net: hold.net,
      group: row.transaction_id === null ? row.id : `${row.transaction_id}|${row.account_id}`,
      dayBlocked: dayReverted.some((h) => sameHold(h, hold)),
    })
  }
  pendingRows.sort(
    (a, b) =>
      compareText(a.startDay, b.startDay) ||
      a.row.line_at_utc.getTime() - b.row.line_at_utc.getTime() ||
      compareText(a.row.line_key, b.row.line_key) ||
      a.row.occurrence - b.row.occurrence ||
      compareText(a.row.id, b.row.id),
  )
  // The files that still list each pending row's hold as pending (MATCH-12.9).
  const listedPending = new Map<string, Set<string>>() // pending row id → files
  for (const k of keyed) {
    const r = found.get(k.ref)
    if (lineOf(k).state !== 'pending') continue
    if (r?.kind !== 'seen' && r?.kind !== 'changed' && r?.kind !== 'bridged') continue
    for (const row of holdRowsOf(r.row, recorded)) {
      const files = listedPending.get(row.id) ?? new Set<string>()
      for (const f of filesOf(k.ref)) files.add(f)
      listedPending.set(row.id, files)
    }
  }
  const stillListed = (ref: string, row: ImportLine) => {
    const files = listedPending.get(row.id)
    return files !== undefined && [...filesOf(ref)].some((f) => files.has(f))
  }

  type Searching = (typeof ordered)[number]
  /** How a line pairs with a pending row: at its Started second, near it (MATCH-12.14), or by the day. */
  type Pairing = 'second' | 'near' | 'day'
  const how = (s: Searching, p: Pending): Pairing | null => {
    if (!canComplete(s.k.ref, p.row)) return null
    const match = pairing(s, p)
    if (
      match === 'near' &&
      (notNear.has(s.k.ref) || stillListed(s.k.ref, p.row) || nearBlocked(s.k.ref, p.row))
    ) {
      return null
    }
    if (!p.dayBlocked) return match
    return match === 'second' && s.l.state === 'completed' ? 'second' : null
  }
  const nearMs = tolerances.sameMomentSeconds * 1000
  const pairing = ({ k, l, net }: Searching, p: Pending): Pairing | null => {
    if (!accountsOf.get(k.ref)!.includes(p.row.account_id)) return null
    if (p.fields.product !== l.product) return null
    if (!nearPending(net, p.net, tolerances.pendingPercent)) return null
    if (l.started !== null) {
      if (p.fields.started !== null) {
        const apart = Math.abs(p.row.line_at_utc.getTime() - k.line_at.getTime())
        if (apart === 0) return 'second'
        // A time that is no time of day (a date only, MATCH-02.5) is never measured by its time.
        const timed = hasTimeOfDay(l, k.line_at) && !isSyntheticTime(p.row.line_at_utc)
        return timed && apart <= nearMs ? 'near' : null
      }
      return dayOf(l.started) === p.startDay ? 'day' : null
    }
    if (l.date === null) return null
    if (l.state === 'reverted') return l.date === p.startDay ? 'day' : null
    return p.startDay <= l.date && l.date <= addDays(p.startDay, tolerances.pendingDays)
      ? 'day'
      : null
  }
  const sure = (l: ParsedLine, row: ImportLine): Recorded =>
    l.state === 'completed'
      ? { kind: 'completes', pending: row }
      : { kind: 'pending_reverted', pending: row }
  const lesser = new Set(bridgeInReview(keyed, lines).keys())
  const searching = ordered.filter(
    ({ k, l }) =>
      !found.has(k.ref) &&
      !lesser.has(k.ref) &&
      (l.state === 'completed' || l.state === 'reverted') &&
      l.source !== 'revolut-savings-pdf', // a pocket's statement lists no pending lines
  )
  const claimed = new Set<string>() // groups a line has taken

  // By the second: the closest amounts pair first, a reverted line before a completed one.
  const pairs: { place: number; s: Searching; p: Pending; diff: Decimal }[] = []
  searching.forEach((s, place) => {
    for (const p of pendingRows) {
      if (how(s, p) === 'second') pairs.push({ place, s, p, diff: absDiff(s.net, p.net) })
    }
  })
  pairs.sort(
    (a, b) =>
      Number(a.s.l.state !== 'reverted') - Number(b.s.l.state !== 'reverted') ||
      compareDecimals(a.diff, b.diff) ||
      a.place - b.place ||
      a.p.row.occurrence - b.p.row.occurrence ||
      compareText(a.p.row.id, b.p.row.id),
  )
  for (const { s, p } of pairs) {
    if (found.has(s.k.ref) || claimed.has(p.group)) continue
    claimed.add(p.group)
    found.set(s.k.ref, sure(s.l, p.row))
  }

  // By the day, and near the Started second (never completing by itself): reverted lines first,
  // then completed ones.
  const rank = (source: string) => STATEMENT_SOURCES.indexOf(source as ImportSource)
  const representative = (rows: readonly Pending[], source: string): Pending =>
    [...rows].sort(
      (a, b) =>
        Number(a.row.source !== source) - Number(b.row.source !== source) ||
        rank(a.row.source) - rank(b.row.source) ||
        a.row.occurrence - b.row.occurrence ||
        compareText(a.row.id, b.row.id),
    )[0]!
  for (const phase of ['reverted', 'completed'] as const) {
    const candidates = new Map<string, Map<string, Pending[]>>() // ref → group → rows
    const nearOnes = new Map<string, Map<string, Pending[]>>() // ref → group → its rows found near
    const wanted = new Map<string, number>() // group → lines of this phase wanting it
    for (const s of searching) {
      if (s.l.state !== phase || found.has(s.k.ref)) continue
      const groups = new Map<string, Pending[]>()
      const near = new Map<string, Pending[]>()
      for (const p of pendingRows) {
        if (claimed.has(p.group)) continue
        const match = how(s, p)
        if (match !== 'day' && match !== 'near') continue
        if (match === 'near') near.set(p.group, [...(near.get(p.group) ?? []), p])
        const rows = groups.get(p.group)
        if (rows) rows.push(p)
        else groups.set(p.group, [p])
      }
      if (groups.size === 0) continue
      candidates.set(s.k.ref, groups)
      nearOnes.set(s.k.ref, near)
      for (const g of groups.keys()) wanted.set(g, (wanted.get(g) ?? 0) + 1)
    }
    for (const { k, l } of searching) {
      const groups = candidates.get(k.ref)
      if (!groups) continue
      const reps = [...groups.values()].map((rows) => representative(rows, l.source).row)
      const [only] = groups.keys()
      if (groups.size > 1 || wanted.get(only!)! > 1) {
        found.set(k.ref, {
          kind: 'pending_ambiguous',
          pending: reps,
          reverted: phase === 'reverted',
          reason: 'several',
        })
        continue
      }
      // A row near the line's Started second is only proposed, itself: the line waits without it.
      const near = nearOnes.get(k.ref)!.get(only!)
      if (near) {
        found.set(k.ref, {
          kind: 'pending_ambiguous',
          pending: [representative(near, l.source).row],
          reverted: phase === 'reverted',
          reason: 'moment',
        })
        continue
      }
      // Only a line whose text agrees takes the row; one of another text waits without it.
      const agrees = groups.get(only!)!.some((p) => textMatch(p.fields.text) === textMatch(l.text))
      if (agrees) claimed.add(only!)
      found.set(
        k.ref,
        agrees
          ? sure(l, reps[0]!)
          : {
              kind: 'pending_ambiguous',
              pending: reps,
              reverted: phase === 'reverted',
              reason: 'text',
            },
      )
    }
  }

  // 4. The rest are new, under their own occurrences.
  const result = new Map<string, Recorded>()
  for (const k of keyed) result.set(k.ref, found.get(k.ref) ?? { kind: 'new' })
  return result
}

// ---------- one hold, staged twice ----------

/** A completed line a staged pending line may be: one staged in the review, or one recorded. */
export type HoldCandidate = { ref: string } | { line: ImportLine }

/** What each staged pending line of the review is, by the completed lines of its hold (`holdsInReview`). */
export interface StagedHolds {
  /**
   * A staged pending line → the staged completed line of its hold, surely: one payment, shown as
   * that line, which carries the proposal and is not recorded yet; or a pending line the table
   * holds already, while the table agrees.
   */
  held: Map<string, string>
  /** A staged pending line, not recorded → the recorded completed line of its hold, surely: it is recorded replaced by it. */
  replacedBy: Map<string, ImportLine>
  /**
   * A staged pending line, not recorded → the completed lines, staged or recorded, that may be
   * its hold's, none surely (several want it, or the one that does has another text or started
   * near it, not at its second: MATCH-12.14): it waits.
   */
  maybe: Map<string, HoldCandidate[]>
}

/** A recorded line's parsed fields as a line `lookUp` can search with: the amounts' digits are all it reads of them. */
function searchingLineOf(row: ImportLine, f: LineFields): ParsedLine {
  const money = (text: string) => {
    const d = parseDecimal(text)!
    return moneyAmount(Number(d.value), d.scale, 'XXX')
  }
  return {
    source: row.source as ImportSource,
    position: -1,
    product: f.product,
    currency: 'XXX',
    pocket: f.pocket,
    started: f.started,
    completed: f.completed,
    date: f.date,
    amount: money(f.amount),
    fee: money(f.fee),
    balance: f.balance === null ? null : money(f.balance),
    kind: row.kind as LineKind,
    type: '',
    state: f.state,
    text: f.text,
    pdf: null,
    raw: {},
  }
}

/**
 * What each staged pending line of the review is, by the completed lines of its hold (design §9.4,
 * 2026-12-01): the staged completed lines, and the recorded ones no staged line stands for, are
 * paired with the staged pending lines as `lookUp` pairs a completed line with a recorded pending
 * row (its step 3), each staged pending line that is not the lesser of an in-review bridge
 * (`lessers`) standing in for a recorded row; the lesser follows its pending line. A pending line
 * and a completed line of one file are never one hold: a statement lists each payment once, in
 * the state it was in when it was made (`fileOf`; within 60 s, MATCH-12.14, a file holding a
 * copy of either line, `copiesIn`, counts too: MATCH-12.9); that holds after part of the file was
 * committed too: a recorded line the file's lines left staging as (`leftOf`, by the pending
 * line's ref) is never its candidate. `found` is `lookUp` of the staged lines over
 * `recorded`, the table of lines; a staged completed line the table holds (seen, changed, or seen
 * through a bridge) is the recorded line it holds. A staged completed line that `found` says
 * completes a recorded row at its own second is that hold's: no staged pending line is near it
 * (MATCH-12.14). A pending line with no completed line, staged or recorded, is none of these.
 */
export function holdsInReview(
  keyed: readonly KeyedLine[],
  lines: ReadonlyMap<string, ParsedLine>,
  lessers: ReadonlySet<string>,
  tolerances: Tolerances,
  fileOf: (ref: string) => string,
  found: ReadonlyMap<string, Recorded>,
  recorded: readonly ImportLine[],
  leftOf: (pendingRef: string) => ReadonlySet<string>,
  copiesIn: (ref: string) => ReadonlySet<string> = () => NO_FILES,
): StagedHolds {
  const out: StagedHolds = { held: new Map(), replacedBy: new Map(), maybe: new Map() }
  const state = (k: KeyedLine) => lines.get(k.ref)?.state
  const pending = keyed.filter((k) => state(k) === 'pending' && !lessers.has(k.ref))
  if (pending.length === 0) return out
  const tableRow = (r: Recorded | undefined): ImportLine | null =>
    r?.kind === 'seen' || r?.kind === 'changed' || r?.kind === 'bridged' ? r.row : null

  // The searching lines: the staged completed lines, and the recorded completed lines no staged
  // line stands for, under refs of their own.
  const searching = keyed.filter((k) => state(k) === 'completed')
  const searchLines = new Map(lines)
  const fromTable = new Map<string, ImportLine>()
  const represented = new Set(keyed.flatMap((k) => tableRow(found.get(k.ref))?.id ?? []))
  for (const row of recorded) {
    const f = recordedFieldsOf(row)
    if (
      row.deleted_at_utc !== null ||
      represented.has(row.id) ||
      f === null ||
      f.state !== 'completed' ||
      row.source === 'revolut-savings-pdf' || // a pocket's statement lists no pending lines
      !STATEMENT_SOURCES.includes(row.source as ImportSource)
    ) {
      continue
    }
    const ref = `recorded:${row.id}`
    searching.push({
      ref,
      account_id: row.account_id,
      source: row.source as ImportSource,
      line_key: row.line_key,
      occurrence: row.occurrence,
      id: row.id,
      line_at: row.line_at_utc,
      text_match: row.text_match,
      bridges: [],
    })
    searchLines.set(ref, searchingLineOf(row, f))
    fromTable.set(ref, row)
  }
  if (searching.length === 0) return out

  // The staged pending lines stand in for recorded pending rows.
  const epoch = new Date(0)
  const rows: ImportLine[] = pending.map((k) => ({
    id: k.id,
    source: k.source,
    account_id: k.account_id,
    line_key: k.line_key,
    occurrence: k.occurrence,
    line_at_utc: k.line_at,
    state: 'pending',
    replaced_by: null,
    transaction_id: null,
    text_match: k.text_match,
    kind: lines.get(k.ref)!.kind,
    raw: rawOf(lines.get(k.ref)!),
    written: null,
    decision: null,
    created_at_utc: epoch,
    updated_at_utc: epoch,
    deleted_at_utc: null,
  }))
  const refOfRow = new Map(pending.map((k) => [k.id as string, k.ref]))
  // Never a line of the pending line's own file: one staged from it, or one recorded (or seen as
  // recorded) when it left the file's staging at an earlier Import.
  const canComplete = (ref: string, row: ImportLine) => {
    const pendingRef = refOfRow.get(row.id)!
    if (!fromTable.has(ref) && fileOf(ref) === fileOf(pendingRef)) return false
    const id = fromTable.get(ref)?.id ?? tableRow(found.get(ref))?.id
    return id === undefined || !leftOf(pendingRef).has(id)
  }
  // A staged completed line that completes a recorded row at its own second is no other hold's.
  const notNear = new Set(
    searching
      .filter((k) => {
        const r = found.get(k.ref)
        return (
          r?.kind === 'completes' &&
          r.pending.line_at_utc.getTime() === k.line_at.getTime() &&
          hasTimeOfDay(searchLines.get(k.ref)!, k.line_at)
        )
      })
      .map((k) => k.ref),
  )
  const sure = new Map<string, string>()
  const several = new Map<string, string[]>()
  // Within 60 s, a copy of either line in the other's file says they are two payments too.
  const filesOf = (ref: string) => new Set([fileOf(ref), ...copiesIn(ref)])
  const nearBlocked = (ref: string, row: ImportLine) => {
    if (fromTable.has(ref)) return false
    const theirs = filesOf(refOfRow.get(row.id)!)
    return [...filesOf(ref)].some((f) => theirs.has(f))
  }
  const among = lookUp(searching, searchLines, rows, tolerances, new Map(), canComplete, {
    notNear,
    nearBlocked,
  })
  for (const [ref, r] of among) {
    if (r.kind === 'completes') sure.set(refOfRow.get(r.pending.id)!, ref)
    else if (r.kind === 'pending_ambiguous') {
      for (const row of r.pending) {
        const p = refOfRow.get(row.id)!
        several.set(p, [...(several.get(p) ?? []), ref])
      }
    }
  }

  /** A searching line as a candidate: the recorded line it is, or the staged line not recorded yet. */
  const candidateOf = (ref: string): HoldCandidate => {
    const row = fromTable.get(ref) ?? tableRow(found.get(ref))
    return row ? { line: row } : { ref }
  }
  for (const k of pending) {
    const own = found.get(k.ref)
    const done = sure.get(k.ref)
    if (own?.kind === 'new') {
      if (done !== undefined) {
        const c = candidateOf(done)
        if ('ref' in c) out.held.set(k.ref, c.ref)
        else out.replacedBy.set(k.ref, c.line)
      } else if (several.has(k.ref)) {
        const seen = new Set<string>()
        const candidates = several
          .get(k.ref)!
          .map(candidateOf)
          .filter((c) => {
            const id = 'ref' in c ? c.ref : c.line.id
            if (seen.has(id)) return false
            seen.add(id)
            return true
          })
        out.maybe.set(k.ref, candidates)
      }
      continue
    }
    // A pending line the table holds shows as a staged completed line of its hold while the table
    // agrees: its row is in the hold that line completes, or on the transaction that line holds.
    const row = tableRow(own)
    if (row === null || done === undefined || fromTable.has(done)) continue
    const theirs = found.get(done)
    const agrees =
      theirs?.kind === 'completes'
        ? holdRowsOf(theirs.pending, recorded).some((r) => r.id === row.id)
        : row.transaction_id !== null && row.transaction_id === tableRow(theirs)?.transaction_id
    if (agrees) out.held.set(k.ref, done)
  }
  return out
}

/**
 * What the table of lines holds for each staged line of a review (`lookUp`), and what each staged
 * pending line is by the completed lines of its hold (`holdsInReview`), agreeing (MATCH-12.14): a
 * completed line that holds a staged pending line at its own second is that payment, so it takes
 * no recorded row found near it, as a row at its own second leaves a near one (row 7). `fileOf`
 * and `copiesIn`: the file a line is in and those holding a copy of it, which still list a hold
 * as pending (MATCH-12.9, within 60 s).
 */
export function lookUpReview(
  keyed: readonly KeyedLine[],
  lines: ReadonlyMap<string, ParsedLine>,
  recorded: readonly ImportLine[],
  tolerances: Tolerances,
  pocketAccounts: ReadonlyMap<string, readonly ShortId[]>,
  lessers: ReadonlySet<string>,
  fileOf: (ref: string) => string,
  copiesIn: (ref: string) => ReadonlySet<string>,
  leftOf: (pendingRef: string) => ReadonlySet<string>,
  leftOfFile: (fileId: string) => ReadonlySet<string>,
): { found: Map<string, Recorded>; holds: StagedHolds } {
  const filesOf = (ref: string) => new Set([fileOf(ref), ...copiesIn(ref)])
  const look = (notNear: ReadonlySet<string>) =>
    lookUp(keyed, lines, recorded, tolerances, pocketAccounts, undefined, {
      filesOf,
      notNear,
      // A pending row the line's own file left staging as (a commit took its pending line out) is
      // still a hold the file lists as pending (MATCH-12.9).
      // The line's own file and the files holding a copy of it, as `stillListed` reads them.
      nearBlocked: (ref, row) =>
        leftOf(ref).has(row.id) || [...copiesIn(ref)].some((f) => leftOfFile(f).has(row.id)),
    })
  const holdsOf = (found: ReadonlyMap<string, Recorded>) =>
    holdsInReview(keyed, lines, lessers, tolerances, fileOf, found, recorded, leftOf, copiesIn)
  const found = look(NO_FILES)
  const holds = holdsOf(found)
  const byRef = new Map(keyed.map((k) => [k.ref, k]))
  const notNear = new Set<string>()
  for (const [pendingRef, doneRef] of holds.held) {
    const p = byRef.get(pendingRef)
    const done = byRef.get(doneRef)
    if (p === undefined || done === undefined) continue
    const atSecond =
      p.line_at.getTime() === done.line_at.getTime() &&
      hasTimeOfDay(lines.get(pendingRef)!, p.line_at) &&
      hasTimeOfDay(lines.get(doneRef)!, done.line_at)
    if (atSecond && found.get(doneRef)?.kind === 'pending_ambiguous') notNear.add(doneRef)
  }
  if (notNear.size === 0) return { found, holds }
  const again = look(notNear)
  return { found: again, holds: holdsOf(again) }
}

// ---------- the file's zone ----------

/**
 * The zone a file's wall clocks are read in (design §7.1): the candidate under which most of
 * its completed lines' keys are already recorded, when that is more than under `fallback` (the
 * home zone) and at least 3, or at least 1 while none is recorded under `fallback`; else
 * `fallback`. The second case is a home-zone change: lines imported under the zone before it
 * are recorded under that zone only, and reading them in the new one would import them again
 * (TZ-16.3; stories-build part 2, final review I1). Ties go to the earlier candidate. The source
 * is `overlap` when recorded keys chose the zone (at least 3 under the fallback itself), else
 * `default`.
 */
export function chooseZone(
  lines: readonly ParsedLine[],
  candidates: readonly string[],
  recordedKeys: ReadonlySet<string>,
  fallback: string,
): { zone: string; source: 'default' | 'overlap' } {
  const completed = lines.filter((l) => l.state === 'completed')
  const countUnder = (zone: string) =>
    completed.filter((l) => recordedKeys.has(lineKeyOf(l, zone))).length
  const underFallback = countUnder(fallback)
  let zone = fallback
  let count = underFallback
  for (const candidate of candidates) {
    if (candidate === fallback) continue
    const n = countUnder(candidate)
    if (n > count) {
      zone = candidate
      count = n
    }
  }
  if (count >= 3 || (underFallback === 0 && count >= 1)) return { zone, source: 'overlap' }
  return { zone: fallback, source: 'default' }
}
