// Words for a waiting line decided in place (`WaitPanel`) and for "Pick one of my rows…"
// (`RowPicker`), import design §9.2–§9.4: the gap between Pavel's row and the bank's line, where
// a row's time came from, the bank's statement line, and the amounts inside the review's own
// sentences, so that Hide amounts holds there too (`amountPieces`, drawn by `TextWithAmounts`).

import { momentAt, wallOf } from '@/db/LocalMoment'
import { moneyAmount, moneyToNumber, sumMoney, type MoneyAmount } from '@/db/MoneyAmount'
import { sameNumber } from '@/db/repositories/transactionRules'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import { currencySymbol } from '@/format/currency'
import { accountSide } from '@/import/revolutPlan'
import type {
  Candidate,
  Decision,
  ParsedLine,
  Review,
  ReviewLine,
  StagedLine,
} from '@/import/types'
import { dayOfLine } from '@/stores/importReview'

/** Two decisions are the same choice: the same kind and the same fields, whatever their order. */
export function sameDecision(a: Decision | null | undefined, b: Decision | null | undefined) {
  if (!a || !b) return false
  const keys = (d: Decision) => Object.keys(d).sort()
  const ka = keys(a)
  const kb = keys(b)
  const ra = a as unknown as Record<string, unknown>
  const rb = b as unknown as Record<string, unknown>
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && ra[k] === rb[k])
}

/** The city of an IANA zone, as people name a time: "Europe/Berlin" → "Berlin". */
export function zoneCity(zone: string): string {
  return (zone.split('/').pop() ?? zone).replace(/_/g, ' ')
}

/** A stretch of time in the largest unit that keeps it short: "20 s", "12 min", "3 h", "9 days". */
export function durationWords(seconds: number): string {
  const s = Math.round(Math.abs(seconds))
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.round(s / 60)} min`
  if (s < 2 * 86_400) return `${Math.round(s / 3600)} h`
  return `${Math.round(s / 86_400)} days`
}

/** A day gap as the review says it: "on the bank's day", "one day before the bank's day". */
function dayGapWords(offset: number): string {
  if (offset === 0) return "on the bank's day"
  const n = Math.abs(offset)
  return `${n === 1 ? 'one day' : `${n} days`} ${offset < 0 ? 'before' : 'after'} the bank's day`
}

/** The reasons of a candidate that say how it was found, free of amounts: shown as they are. */
const SAID_AS_IS = [
  'exactly one hour off',
  'pending at an earlier import',
  'the other side of a move between your accounts',
]

/** How far a candidate row is from the bank's line: "20 s from the bank's time", "exactly one hour off". */
export function candidateGap(c: Candidate): string {
  const said = c.reasons.find((r) => SAID_AS_IS.includes(r))
  if (said !== undefined) return said
  if (c.gap_seconds !== null) {
    return c.gap_seconds < 0.5
      ? "at the bank's time"
      : `${durationWords(c.gap_seconds)} from the bank's time`
  }
  return dayGapWords(c.day_offset)
}

/** Where a row's time came from, when it says something: "typed by you", "time typed as now". */
export function sourceWords(t: Transaction): string | null {
  switch (t.transaction_at_source) {
    case 'typed':
      return 'typed by you'
    case 'now':
      return 'time typed as now'
    case 'bank':
      return 'time from a bank statement'
    case 'receipt':
      return 'time from a receipt'
    default:
      return null
  }
}

/** The row's amount on `account` as the account saw it: negative when money left it. */
export function legOf(t: Transaction, account: ShortId | null): MoneyAmount {
  if (account !== null && t.account_id__from === account && t.account_id__to !== account) {
    return { ...t.amount__from, value: -t.amount__from.value }
  }
  if (account !== null && t.account_id__to === account) return t.amount__to
  return t.account_id__from !== null
    ? { ...t.amount__from, value: -t.amount__from.value }
    : t.amount__to
}

/** A currency in words for "in euros": the common ones by name, the rest by code. */
const CURRENCY_WORDS: Record<string, string> = { EUR: 'euros', USD: 'dollars', GBP: 'pounds' }
export const currencyWords = (code: string) => CURRENCY_WORDS[code] ?? code

/** What the account moved by on the bank's lines, summed: what the row's amount becomes. */
export function bankAmountOf(lines: readonly ParsedLine[]): MoneyAmount | null {
  const first = lines[0]
  if (first === undefined) return null
  return sumMoney(
    lines.map((l) => accountSide(l)),
    first.currency,
  )
}

/**
 * How far one of Pavel's rows is from the bank's line, for the picker: its time ("3 h from the
 * bank's time"; a dated line, its day) and its amount ("1.7 % in euros", "same amount"; nothing in
 * another currency).
 */
export function pickGap(
  row: Transaction,
  account: ShortId | null,
  bank: { at: Date | null; day: string | null; amount: MoneyAmount | null },
): string {
  const parts: string[] = []
  if (bank.at !== null) {
    const seconds = Math.abs(Date.parse(row.transaction_at.local) - bank.at.getTime()) / 1000
    parts.push(
      seconds < 0.5 ? "at the bank's time" : `${durationWords(seconds)} from the bank's time`,
    )
  } else if (bank.day !== null) {
    const days = Math.round(
      (Date.parse(`${wallOf(row.transaction_at).day}T00:00:00Z`) -
        Date.parse(`${bank.day}T00:00:00Z`)) /
        86_400_000,
    )
    parts.push(dayGapWords(days))
  }
  const leg = legOf(row, account)
  const amount = bank.amount
  if (amount !== null && leg.currency === amount.currency && amount.value !== 0) {
    if (sameNumber(leg, amount)) parts.push('same amount')
    else {
      const off =
        Math.abs(moneyToNumber(leg) - moneyToNumber(amount)) / Math.abs(moneyToNumber(amount))
      parts.push(`${(off * 100).toFixed(1)} % in ${currencyWords(amount.currency)}`)
    }
  }
  return parts.join(', ')
}

/** What picking a row changes on it (design §9.3): its amount and its time take the bank's. */
export interface PickChange {
  amount: { from: MoneyAmount; to: MoneyAmount } | null
  time: { from: string; to: string; day: { from: string; to: string } | null } | null
}

/**
 * What the bank's line or lines change on Pavel's row when he picks it, as the import writes it
 * (`addPatch` with the bank's amount and time): the row's amount on the account becomes what the
 * account moved by (summed for several lines), when the row is in the lines' currency; its time
 * becomes the first line's moment in the row's own zone, when that line has a time of day.
 */
export function pickChange(
  row: Transaction,
  account: ShortId | null,
  bank: { at: Date | null; amount: MoneyAmount | null },
): PickChange {
  const leg = legOf(row, account)
  const amount =
    bank.amount !== null && leg.currency === bank.amount.currency && !sameNumber(leg, bank.amount)
      ? { from: leg, to: bank.amount }
      : null
  let time: PickChange['time'] = null
  if (bank.at !== null) {
    const before = wallOf(row.transaction_at)
    const after = wallOf(momentAt(bank.at, row.transaction_at.zone))
    if (before.day !== after.day || before.time !== after.time) {
      time = {
        from: row.transaction_at.local,
        to: momentAt(bank.at, row.transaction_at.zone).local,
        day: before.day === after.day ? null : { from: before.day, to: after.day },
      }
    }
  }
  return { amount, time }
}

/** A piece of a sentence: plain words, or an amount to draw through `MoneyText`. */
export type Piece = string | MoneyAmount

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The review's own sentences (`ReviewLine.why`, `default_text`) with their amounts picked out, so
 * they go through `MoneyText` and Hide amounts holds there too. The review writes an amount as its
 * sign ("−"), its digits as stored and its currency's symbol or code ("−7.90 €"); `currencies`
 * names the codes it may use. A decimal number without a currency ("the fee explains 0.15") is an
 * amount in `fallback`, the line's own currency; a percentage ("1.7 % apart") and a whole number
 * without a currency (a count, "10 h") are words.
 */
export function amountPieces(
  text: string,
  currencies: readonly string[],
  fallback: string | null,
): Piece[] {
  const byToken = new Map<string, string>()
  for (const code of currencies) {
    byToken.set(code, code)
    const symbol = currencySymbol(code)
    if (symbol !== null && !byToken.has(symbol)) byToken.set(symbol, code)
  }
  const tokens = [...byToken.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp)
  const currency = tokens.length > 0 ? `(?: (${tokens.join('|')})(?![\\p{L}\\p{N}]))?` : '()?'
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}.,:])([−-]?)(\\d+(?:\\.\\d+)?)${currency}(?! ?%)`,
    'gu',
  )
  const pieces: Piece[] = []
  let at = 0
  for (const match of text.matchAll(pattern)) {
    const [whole, sign, digits, token] = match
    const code = token ? byToken.get(token)! : digits!.includes('.') ? fallback : null
    if (code === null) continue
    const [int, frac = ''] = digits!.split('.')
    const value = Number(`${int}${frac}`) * (sign ? -1 : 1)
    if (match.index > at) pieces.push(text.slice(at, match.index))
    pieces.push(moneyAmount(value, frac.length, code))
    at = match.index + whole.length
  }
  if (at < text.length) pieces.push(text.slice(at))
  return pieces
}

/** The transaction a review line takes: the one its proposal adds to, completes or deletes. */
export function rowOf(l: ReviewLine): string | null {
  const p = l.proposal
  return p !== null && (p.action === 'add' || p.action === 'complete' || p.action === 'delete')
    ? p.transaction_id
    : null
}

/**
 * The review line, outside `except` (the refs of the lines asking), whose proposal takes the
 * transaction `id` on `account`; null when none does.
 */
export function holderOfRow(
  review: Review | null,
  id: string,
  account: ShortId | null,
  except: ReadonlySet<string>,
): ReviewLine | null {
  return (
    review?.lines.find((l) => !except.has(l.ref) && l.account_id === account && rowOf(l) === id) ??
    null
  )
}

/**
 * A staged line as a refusal names it: its bank's text and its day (`dayWords` writes the day),
 * for instance `"Kino" of 12 Nov`.
 */
export function lineWords(
  staged: readonly StagedLine[],
  ref: string,
  dayWords: (day: string) => string,
): string {
  const l = staged.find((s) => s.ref === ref)?.line
  const day = l ? dayOfLine(l) : null
  return `"${l?.text ?? ''}"${day ? ` of ${dayWords(day)}` : ''}`
}
