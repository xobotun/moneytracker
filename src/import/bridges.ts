import type { ImportLine } from '../db/types'
import { decimalOf, decimalText, keyText, minus, parseDecimal, type Decimal } from './decimals'
import { textMatch } from './textMatch'
import {
  STATEMENT_SOURCES,
  type BankState,
  type ImportSource,
  type KeyedLine,
  type ParsedLine,
} from './types'

// Bridges between the statement sources of one account (design §7.2, §7.3): the CSV, the
// account PDF and a pocket's savings statement show the same bank line differently, and a
// bridge key is what two of them have in common. Bridges are worked out from a line's parsed
// fields (`LineFields`), which a recorded line keeps in `raw.parsed` (`rawOf`, keys.ts), so a
// staged line and a recorded one give the same keys. Keys and bridges are persisted (in ids
// and in the table of lines), so their text is frozen once written.

/** Text compared by code units, the same on every device (never by locale). */
export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

// ---------- the parsed fields a recorded line keeps ----------

/**
 * A line's parsed fields, as a recorded line keeps them in `raw.parsed` (`rawOf`): amounts as
 * decimal strings at their own scale, the times and dates as the file wrote them.
 */
export interface LineFields {
  product: string
  pocket: string | null
  started: string | null
  completed: string | null
  date: string | null
  amount: string
  fee: string
  balance: string | null
  state: BankState
  text: string
}

export function fieldsOf(line: ParsedLine): LineFields {
  return {
    product: line.product,
    pocket: line.pocket,
    started: line.started,
    completed: line.completed,
    date: line.date,
    amount: decimalText(decimalOf(line.amount)),
    fee: decimalText(decimalOf(line.fee)),
    balance: line.balance === null ? null : decimalText(decimalOf(line.balance)),
    state: line.state,
    text: line.text,
  }
}

const STATES: readonly string[] = ['completed', 'pending', 'reverted'] satisfies BankState[]

function isTextOrNull(v: unknown): v is string | null {
  return v === null || typeof v === 'string'
}

/**
 * The parsed fields a recorded line keeps (`raw.parsed`); null when the row has none or they
 * are not in that shape (such a row has no bridges and is never `changed`).
 */
export function recordedFieldsOf(row: ImportLine): LineFields | null {
  const p = row.raw['parsed']
  if (typeof p !== 'object' || p === null) return null
  const f = p as Record<string, unknown>
  if (
    typeof f.product !== 'string' ||
    !isTextOrNull(f.pocket) ||
    !isTextOrNull(f.started) ||
    !isTextOrNull(f.completed) ||
    !isTextOrNull(f.date) ||
    typeof f.amount !== 'string' ||
    parseDecimal(f.amount) === null ||
    typeof f.fee !== 'string' ||
    parseDecimal(f.fee) === null ||
    !isTextOrNull(f.balance) ||
    (f.balance !== null && parseDecimal(f.balance) === null) ||
    typeof f.state !== 'string' ||
    !STATES.includes(f.state) ||
    typeof f.text !== 'string'
  ) {
    return null
  }
  return {
    product: f.product,
    pocket: f.pocket,
    started: f.started,
    completed: f.completed,
    date: f.date,
    amount: f.amount,
    fee: f.fee,
    balance: f.balance,
    state: f.state as BankState,
    text: f.text,
  }
}

// ---------- bridge keys ----------

/**
 * The bridge kinds, the most specific first: `stmt` (a completed line: product, day, debited
 * amount and balance), `stmt-pending` (a pending line: start day, amount and text) and `pocket`
 * (a pocket's line: day and credited amount, no balance). A line that has several is paired by
 * the first that finds its counterpart.
 */
export const BRIDGE_KINDS = ['stmt', 'stmt-pending', 'pocket'] as const

export function bridgeKind(bridge: string): string {
  return bridge.slice(0, bridge.indexOf('|'))
}

/** The day a wall-clock time was written on ('2026-01-05 00:30:00' → '2026-01-05'). */
export function dayOf(wall: string): string {
  return wall.slice(0, 10)
}

/**
 * The amount the account moved by: the CSV's Amount − Fee (the fee is charged on top, §11.1);
 * a PDF's or a savings statement's amount, which is already that net side.
 */
export function netOf(source: string, f: LineFields): Decimal | null {
  const amount = parseDecimal(f.amount)
  if (amount === null) return null
  if (source !== 'revolut-csv') return amount
  const fee = parseDecimal(f.fee)
  return fee === null ? null : minus(amount, fee)
}

/**
 * Whether a Current line's text names `pocket` as the other side of a move, and which way
 * (MATCH-08.6): "To <pocket>" for money going into the pocket, "From <pocket>" for money coming
 * out of it; the pocket's name alone, as an export that lists no Deposit lines writes it, or after
 * the line's currency code ("To EUR Holiday"), as the older exports do. The name is compared
 * whole, as the savings statement writes it: a pocket's own name may start with three letters.
 */
export function pocketMoveNamed(
  text: string,
  pocket: string,
  currency: string,
): 'to' | 'from' | null {
  const m = /^(To|From) (.+)$/.exec(text.trim())
  if (!m) return null
  const rest = m[2]!.trim()
  const coded =
    rest.slice(0, currency.length + 1).toLowerCase() === `${currency.toLowerCase()} ` &&
    rest.slice(currency.length + 1).trim() === pocket
  if (rest !== pocket && !coded) return null
  return m[1] === 'To' ? 'to' : 'from'
}

/**
 * Whether a line may be the Current side of a pocket's move (MATCH-08.6): a Current transfer
 * line of an account statement. The account PDF has no Type column and reads money coming in
 * with no card as a top-up (STMT-05.16), so its top-ups count too.
 */
export function isCurrentMove(line: { source: string; product: string; kind: string }): boolean {
  return (
    line.source !== 'revolut-savings-pdf' &&
    line.product === 'Current' &&
    (line.kind === 'transfer' || (line.kind === 'top_up' && line.source === 'revolut-pdf'))
  )
}

/**
 * The pockets an account statement's Current transfers name and that no pocket of `known` is, in
 * the order its lines first name them (STMT-02.15): an export that lists a pocket's moves only as
 * Current transfers names the pocket in no Deposit line (MATCH-08.6). A name counts once a line
 * brings money in "From <name>" ("From EUR <name>" in the older exports): those exports also pay
 * people "To <name>", while a person's money comes in as "Transfer from" or "Payment from".
 */
export function pocketsNamedByMoves(
  lines: readonly ParsedLine[],
  known: readonly string[],
): string[] {
  const named: string[] = []
  for (const line of lines) {
    if (!isCurrentMove(line) || line.state === 'reverted') continue
    const net = netOf(line.source, fieldsOf(line))
    const m = /^From (.+)$/.exec(line.text.trim())
    if (net === null || net.value <= 0n || !m) continue
    if (known.some((p) => pocketMoveNamed(line.text, p, line.currency) !== null)) continue
    const rest = m[1]!.trim()
    const code = `${line.currency.toLowerCase()} `
    const name =
      rest.toLowerCase().startsWith(code) && rest.length > code.length
        ? rest.slice(code.length).trim()
        : rest
    if (!named.includes(name)) named.push(name)
  }
  return named
}

/** The bridge keys of a line's parsed fields, from the source that gave them. */
function bridgesFrom(source: string, f: LineFields): string[] {
  if (f.state === 'reverted') return [] // a reverted line never matches anything (§7.1)
  const amount = netOf(source, f)
  const balance = f.balance === null ? null : parseDecimal(f.balance)
  if (amount === null) return []
  const net = keyText(amount)
  const out: string[] = []
  switch (source as ImportSource) {
    case 'revolut-csv':
      if (f.state === 'pending') {
        if (f.started !== null)
          out.push(`stmt-pending|${dayOf(f.started)}|${net}|${textMatch(f.text)}`)
        break
      }
      if (f.completed !== null && balance !== null) {
        out.push(`stmt|${f.product}|${dayOf(f.completed)}|${net}|${keyText(balance)}`)
      }
      // Every completed Deposit line, whether or not its text names its pocket: a line keyed
      // under a pocket's account meets that pocket's savings statement. The savings statement
      // dates interest by the CSV's Started day (§7.3).
      if (f.product === 'Deposit' && f.started !== null)
        out.push(`pocket|${dayOf(f.started)}|${net}`)
      break
    case 'revolut-pdf':
      if (f.date === null) break
      if (f.state === 'pending') {
        out.push(`stmt-pending|${f.date}|${net}|${textMatch(f.text)}`)
        break
      }
      if (balance !== null) out.push(`stmt|${f.product}|${f.date}|${net}|${keyText(balance)}`)
      if (f.product === 'Deposit') out.push(`pocket|${f.date}|${net}`)
      break
    case 'revolut-savings-pdf':
      // No balance: the CSV and the account PDF hold only the pockets' combined one (§7.3).
      if (f.date !== null) out.push(`pocket|${f.date}|${net}`)
      break
  }
  return out
}

/**
 * The line's bridge keys (design §7.2, §7.3): `stmt|<product>|<completion day>|<debited
 * amount>|<balance>` for a completed CSV or account-PDF line, `stmt-pending|<start day>|<amount>|
 * <text match>` for a pending one, and `pocket|<day>|<credited amount>` for every completed
 * Deposit line (the CSV's Started day, the PDF's date) and for a savings line. Days are the days
 * the file wrote, so the zone does not change them; it is taken so every key function reads alike.
 */
export function bridgesOf(line: ParsedLine, _zone: string): string[] {
  return bridgesFrom(line.source, fieldsOf(line))
}

/** The same keys, worked out from a recorded line's `raw.parsed`; none when it has no such fields. */
export function bridgesOfRecorded(row: ImportLine): string[] {
  const fields = recordedFieldsOf(row)
  return fields === null ? [] : bridgesFrom(row.source, fields)
}

/**
 * The order the lines, or the recorded rows, of one bridge are paired in: those naming a pocket
 * before those naming none (a pocket's own lines claim its savings lines first), then the time
 * they wrote (Completed, else Started, else the date: the order the bank's statements list them
 * in), then Started. Ties are broken by the caller (a line's position, a row's occurrence).
 */
export function compareBankOrder(a: LineFields, b: LineFields): number {
  return (
    Number(a.pocket === null) - Number(b.pocket === null) ||
    compareText(
      a.completed ?? a.started ?? a.date ?? '',
      b.completed ?? b.started ?? b.date ?? '',
    ) ||
    compareText(a.started ?? '', b.started ?? '')
  )
}

// ---------- within one review ----------

function rankOf(source: string): number {
  return STATEMENT_SOURCES.indexOf(source as ImportSource)
}

/**
 * The lines of one review that are the same bank line in another source of the same account:
 * ref → the ref of the line it is the same as. The map points from the lesser source to the
 * greater, in `STATEMENT_SOURCES` order: a PDF line to its CSV line, a savings line to its CSV
 * line, or to its PDF line when the review holds no CSV line for it. Bridge keys are counted:
 * the n-th line of a source with a key is the n-th line of the other source with that key, the
 * lines taken in `compareBankOrder` and then by position. `lines` gives each keyed line's parsed
 * line by ref, as for `lookUp`.
 */
export function bridgeInReview(
  keyed: readonly KeyedLine[],
  lines: ReadonlyMap<string, ParsedLine>,
): Map<string, string> {
  const ordered = keyed
    .filter((k) => rankOf(k.source) >= 0)
    .map((k) => {
      const line = lines.get(k.ref)
      if (!line) throw new Error(`bridgeInReview: no parsed line for ${k.ref}`)
      return { k, line, fields: fieldsOf(line) }
    })
    .sort(
      (a, b) =>
        compareText(a.k.account_id, b.k.account_id) ||
        compareBankOrder(a.fields, b.fields) ||
        a.line.position - b.line.position ||
        compareText(a.k.ref, b.k.ref),
    )
    .map(({ k }) => k)
  const groupKey = (account: string, source: string, bridge: string) =>
    JSON.stringify([account, source, bridge])
  const groups = new Map<string, KeyedLine[]>()
  for (const k of ordered) {
    for (const b of k.bridges) {
      const key = groupKey(k.account_id, k.source, b)
      const group = groups.get(key)
      if (group) group.push(k)
      else groups.set(key, [k])
    }
  }

  const same = new Map<string, string>()
  const taken = new Map<string, Set<string>>() // source → the refs its lines are the same as
  for (const kind of BRIDGE_KINDS) {
    for (const k of ordered) {
      const rank = rankOf(k.source)
      if (rank === 0 || same.has(k.ref)) continue
      const takenBySource = taken.get(k.source) ?? new Set<string>()
      taken.set(k.source, takenBySource)
      for (const b of k.bridges) {
        if (bridgeKind(b) !== kind || same.has(k.ref)) continue
        const j = groups.get(groupKey(k.account_id, k.source, b))!.indexOf(k)
        for (const primary of STATEMENT_SOURCES.slice(0, rank)) {
          const other = groups.get(groupKey(k.account_id, primary, b))?.[j]
          if (other && !takenBySource.has(other.ref)) {
            same.set(k.ref, other.ref)
            takenBySource.add(other.ref)
            break
          }
        }
      }
    }
  }
  // A savings line paired with a PDF line that is itself the same as a CSV line is that CSV line.
  for (const [ref, to] of same) {
    let target = to
    const seen = new Set([ref])
    while (same.has(target) && !seen.has(target)) {
      seen.add(target)
      target = same.get(target)!
    }
    same.set(ref, target)
  }
  return same
}
