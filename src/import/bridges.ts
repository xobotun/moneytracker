import type { MoneyAmount } from '../db/MoneyAmount'
import type { ImportLine } from '../db/types'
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

// ---------- exact decimals ----------

/** An exact decimal: an integer and its scale (-1234 at 2 → -12.34). */
export interface Decimal {
  readonly value: bigint
  readonly scale: number
}

export function decimalOf(amount: MoneyAmount): Decimal {
  return { value: BigInt(amount.value), scale: amount.scale }
}

/** '-12.34' → -1234 at 2; null for anything that is not a plain decimal. */
export function parseDecimal(text: string): Decimal | null {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text)
  if (!m) return null
  const fraction = m[3] ?? ''
  const value = BigInt(`${m[2]}${fraction}`)
  return { value: m[1] ? -value : value, scale: fraction.length }
}

/** The decimal at its own scale: -1234 at 2 → '-12.34', 0 at 2 → '0.00', -5 at 2 → '-0.05'. */
export function decimalText(d: Decimal): string {
  const negative = d.value < 0n
  const digits = (negative ? -d.value : d.value).toString().padStart(d.scale + 1, '0')
  const whole = digits.slice(0, digits.length - d.scale)
  const fraction = digits.slice(digits.length - d.scale)
  return `${negative ? '-' : ''}${whole}${d.scale > 0 ? `.${fraction}` : ''}`
}

/**
 * The decimal as a key writes it, whatever scale it was written at: at least two decimals,
 * more only where a digit needs them ('1500' and '1500.000' → '1500.00'; 0.125 → '0.125'). So
 * a source that writes an amount with other decimals than another still gives the same key.
 */
export function keyText(d: Decimal): string {
  let { value, scale } = d
  while (scale > 2 && value % 10n === 0n) {
    value /= 10n
    scale -= 1
  }
  if (scale < 2) {
    value *= 10n ** BigInt(2 - scale)
    scale = 2
  }
  return decimalText({ value, scale })
}

function atScale(d: Decimal, scale: number): bigint {
  return d.value * 10n ** BigInt(scale - d.scale)
}

/** The two decimals at their larger scale. */
export function aligned(a: Decimal, b: Decimal): [bigint, bigint, number] {
  const scale = Math.max(a.scale, b.scale)
  return [atScale(a, scale), atScale(b, scale), scale]
}

export function minus(a: Decimal, b: Decimal): Decimal {
  const [x, y, scale] = aligned(a, b)
  return { value: x - y, scale }
}

/** Below zero, zero or above zero, as -1, 0 or 1; the scale does not matter (1.5 = 1.50). */
export function compareDecimals(a: Decimal, b: Decimal): number {
  const [x, y] = aligned(a, b)
  return x < y ? -1 : x > y ? 1 : 0
}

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
function dayOf(wall: string): string {
  return wall.slice(0, 10)
}

/** The bridge keys of a line's parsed fields, from the source that gave them. */
function bridgesFrom(source: string, f: LineFields): string[] {
  if (f.state === 'reverted') return [] // a reverted line never matches anything (§7.1)
  const amount = parseDecimal(f.amount)
  const fee = parseDecimal(f.fee)
  const balance = f.balance === null ? null : parseDecimal(f.balance)
  if (amount === null || fee === null) return []
  const out: string[] = []
  switch (source as ImportSource) {
    case 'revolut-csv': {
      // The account moves by Amount − Fee; the PDFs print that net amount (§11.1).
      const net = keyText(minus(amount, fee))
      if (f.state === 'pending') {
        if (f.started !== null)
          out.push(`stmt-pending|${dayOf(f.started)}|${net}|${textMatch(f.text)}`)
        break
      }
      if (f.completed !== null && balance !== null) {
        out.push(`stmt|${f.product}|${dayOf(f.completed)}|${net}|${keyText(balance)}`)
      }
      // The savings statement dates interest by the CSV's Started day (§7.3).
      if (f.product === 'Deposit' && f.pocket !== null && f.started !== null) {
        out.push(`pocket|${dayOf(f.started)}|${net}`)
      }
      break
    }
    case 'revolut-pdf': {
      // Its amount is already the account's side; a `Fee:` sub-line is part of it.
      const net = keyText(amount)
      if (f.date === null) break
      if (f.state === 'pending') {
        out.push(`stmt-pending|${f.date}|${net}|${textMatch(f.text)}`)
        break
      }
      if (balance !== null) out.push(`stmt|${f.product}|${f.date}|${net}|${keyText(balance)}`)
      if (f.product === 'Deposit' && f.pocket !== null) out.push(`pocket|${f.date}|${net}`)
      break
    }
    case 'revolut-savings-pdf':
      // No balance: the CSV and the account PDF hold only the pockets' combined one (§7.3).
      if (f.date !== null) out.push(`pocket|${f.date}|${keyText(amount)}`)
      break
  }
  return out
}

/**
 * The line's bridge keys (design §7.2, §7.3): `stmt|<product>|<completion day>|<debited
 * amount>|<balance>` for a completed CSV or account-PDF line, `stmt-pending|<start day>|<amount>|
 * <text match>` for a pending one, and `pocket|<day>|<credited amount>` for a Deposit line naming
 * a pocket (the CSV's Started day, the PDF's date) and for a savings line. Days are the days the
 * file wrote, so the zone does not change them; it is taken so every key function reads alike.
 */
export function bridgesOf(line: ParsedLine, _zone: string): string[] {
  return bridgesFrom(line.source, fieldsOf(line))
}

/** The same keys, worked out from a recorded line's `raw.parsed`; none when it has no such fields. */
export function bridgesOfRecorded(row: ImportLine): string[] {
  const fields = recordedFieldsOf(row)
  return fields === null ? [] : bridgesFrom(row.source, fields)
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
 * lines taken in the time they carry and then in the order given (the files' own order).
 */
export function bridgeInReview(lines: readonly KeyedLine[]): Map<string, string> {
  const ordered = lines
    .map((k, index) => ({ k, index }))
    .filter(({ k }) => rankOf(k.source) >= 0)
    .sort(
      (a, b) =>
        compareText(a.k.account_id, b.k.account_id) ||
        a.k.line_at.getTime() - b.k.line_at.getTime() ||
        a.index - b.index,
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
