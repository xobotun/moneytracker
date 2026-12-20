// Words for a line decided in place (`WaitPanel`) and for "Pick one of my rows…" (`RowPicker`),
// import design §9.2–§9.4: the gap between Pavel's row and the bank's line, where a row's time
// came from, the bank's statement line, the amounts inside the review's own sentences, so that
// Hide amounts holds there too (`amountPieces`, drawn by `TextWithAmounts`), and the warning a
// pair's kept edit gets from "Two separate transactions" (`splitLeavesEdit`).

import { wallOf } from '@/db/LocalMoment'
import { moneyAmount, moneyToNumber, sumMoney, type MoneyAmount } from '@/db/MoneyAmount'
import { sameNumber } from '@/db/repositories/transactionRules'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import { currencySymbol } from '@/format/currency'
import { zoneName } from '@/format/zoneName'
import { madeFor } from '@/import/keptEdit'
import { accountSide } from '@/import/revolutPlan'
import type {
  Candidate,
  Decision,
  LineChoice,
  ParsedLine,
  Review,
  ReviewLine,
  StagedLine,
} from '@/import/types'
import { dayOfLine } from '@/stores/importReview'
import { MONEYLOVER_COLUMNS } from '@/import/moneylover/reader'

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

/** Where a statement file's zone came from (`StagedFile.zone_source`), said on hover. */
export const ZONE_SOURCE_WORDS: Record<'default' | 'overlap' | 'typed', string> = {
  default: 'Your home time zone, from Settings: the file names none',
  overlap: 'The time zone your earlier imports of this account fit',
  typed: 'The time zone you chose for this file',
}

/** The city of an IANA zone, as people name a time: "Europe/Berlin" → "Berlin"; `Etc/GMT-3` → "UTC+3" (`zoneName`). */
export function zoneCity(zone: string): string {
  return zoneName(zone)
}

/** A stretch of time in the largest unit that keeps it short: "20 s", "12 min", "3 h", "9 days". */
export function durationWords(seconds: number): string {
  const s = Math.round(Math.abs(seconds))
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.round(s / 60)} min`
  if (s < 2 * 86_400) return `${Math.round(s / 3600)} h`
  return `${Math.round(s / 86_400)} days`
}

/** Whose line a gap is measured from: the bank's statement line, or a MoneyLover row (m1). */
export type LineOwner = 'bank' | 'moneylover'
const possessive = (who: LineOwner) => (who === 'bank' ? "the bank's" : "MoneyLover's")

/** A day gap as the review says it: "on the bank's day", "one day before MoneyLover's day". */
function dayGapWords(offset: number, who: LineOwner = 'bank'): string {
  if (offset === 0) return `on ${possessive(who)} day`
  const n = Math.abs(offset)
  return `${n === 1 ? 'one day' : `${n} days`} ${offset < 0 ? 'before' : 'after'} ${possessive(who)} day`
}

/** The reasons of a candidate that say how it was found, free of amounts: shown as they are. */
const SAID_AS_IS = [
  'exactly one hour off',
  'pending at an earlier import',
  'the other side of a move between your accounts',
]

/** How far a candidate row is from the bank's line: "20 s from the bank's time", "exactly one hour off". */
export function candidateGap(c: Candidate, who: LineOwner = 'bank'): string {
  const said = c.reasons.find((r) => SAID_AS_IS.includes(r))
  if (said !== undefined) return said
  if (c.gap_seconds !== null) {
    return c.gap_seconds < 0.5
      ? `at ${possessive(who)} time`
      : `${durationWords(c.gap_seconds)} from ${possessive(who)} time`
  }
  return dayGapWords(c.day_offset, who)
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
    case 'date':
      return 'a date only, no time'
    default:
      return null
  }
}

/** The row's amount on `account`'s side, unsigned: the side the store's pick preview takes (`from` when money leaves it). */
const sideAmount = (t: Transaction, account: ShortId | null): MoneyAmount =>
  account !== null && t.account_id__from === account ? t.amount__from : t.amount__to
const magnitude = (m: MoneyAmount): MoneyAmount => ({ ...m, value: Math.abs(m.value) })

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
 * bank's time"; a dated line, or a row with a date only, its day) and its amount ("1.7 % in euros", "same amount"; nothing in
 * another currency).
 */
export function pickGap(
  row: Transaction,
  account: ShortId | null,
  bank: { at: Date | null; day: string | null; amount: MoneyAmount | null },
  who: LineOwner = 'bank',
): string {
  const parts: string[] = []
  if (bank.at !== null && row.transaction_at_source !== 'date') {
    const seconds = Math.abs(Date.parse(row.transaction_at.local) - bank.at.getTime()) / 1000
    parts.push(
      seconds < 0.5
        ? `at ${possessive(who)} time`
        : `${durationWords(seconds)} from ${possessive(who)} time`,
    )
  } else if (bank.day !== null) {
    const days = Math.round(
      (Date.parse(`${wallOf(row.transaction_at).day}T00:00:00Z`) -
        Date.parse(`${bank.day}T00:00:00Z`)) /
        86_400_000,
    )
    parts.push(dayGapWords(days, who))
  }
  const leg = magnitude(sideAmount(row, account))
  const amount = bank.amount === null ? null : magnitude(bank.amount)
  if (amount !== null && leg.currency === amount.currency && amount.value !== 0) {
    if (sameNumber(leg, amount)) parts.push('same amount')
    else {
      const off =
        Math.abs(moneyToNumber(leg) - moneyToNumber(amount)) / Math.abs(moneyToNumber(amount))
      // Rows that far apart (over 100 %) get no percentage; the rest no ".0".
      if (off <= 1) {
        parts.push(`${Number((off * 100).toFixed(1))} % in ${currencyWords(amount.currency)}`)
      }
    }
  }
  return parts.join(', ')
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

/**
 * The warning a pair's kept edit gets from "Two separate transactions" (engine call 452; Pavel,
 * 2026-12-09: "Yeah, just a warning for now."): the split leaves the edit, made for the transfer,
 * to neither leg. `offered`: in the Decide panel, beside the choice; `taken`: on the pair's first
 * line once split, among the row's marks.
 */
export const SPLIT_LEAVES_EDIT = {
  offered:
    'With two separate transactions, your kept edit is not used: it was made for the transfer.',
  taken: 'Your kept edit is not used: it was made for the transfer.',
} as const

/**
 * Whether "Two separate transactions" leaves unused the edit Pavel kept on the review line `line`,
 * whose first staged line's choice is `choice` (a pair's edit is kept on its first line):
 * - `taken`: the line's own decision is "Two separate transactions", and its edit was made for
 *   more lines than the line holds now, its own among them (the pair it split);
 * - `offered`: the line is a pair whose kept edit it uses now (`madeFor`), and it offers the choice;
 * - null otherwise: no edit, an edit made for the line alone, or one unused for another reason
 *   (made with other lines, R5), which stays as silent as before.
 */
export function splitLeavesEdit(
  choice: LineChoice | null,
  line: Pick<ReviewLine, 'ref' | 'refs' | 'choices'>,
): keyof typeof SPLIT_LEAVES_EDIT | null {
  if (choice === null || choice.edit === undefined || choice.combine !== undefined) return null
  const made = choice.edit_refs ?? [line.ref]
  if (choice.decision?.kind === 'separate') {
    const split = made.length > line.refs.length && line.refs.every((r) => made.includes(r))
    return split ? 'taken' : null
  }
  const offers =
    line.refs.length === 2 &&
    madeFor(choice, line.ref, line.refs) &&
    line.choices.some((d) => d.kind === 'separate')
  return offers ? 'offered' : null
}

/** What a MoneyLover row is called where the bank's line would be (MLOVER-07.3). */
export const MONEYLOVER_ROW = "MoneyLover's row"

/** The words of the choices that differ for a MoneyLover line (MLOVER-07.2): its rows are not a bank's lines. */
export const ML_CHOICE_WORDS = {
  separate: 'Add as a new row',
  new_transfer: 'A new transfer',
} as const

/** All nine fields of a MoneyLover row as it was written, one "Column: value" per line (MLOVER-07.3). */
export function moneyLoverRowFields(raw: Readonly<Record<string, string>>): string {
  return MONEYLOVER_COLUMNS.map((name) => `${name}: ${(raw[name] ?? '').trim()}`).join('\n')
}

/** A MoneyLover row in one line for the panel: its note, category, account and date (the event, when it has one); its amount is drawn apart, through `MoneyText`, so Hide amounts holds (I3). */
export function moneyLoverRowSummary(raw: Readonly<Record<string, string>>): string {
  const f = (name: string) => (raw[name] ?? '').trim()
  const parts = [`"${f('Note')}"`, f('Category'), f('Account'), f('Date')]
  if (f('Event') !== '') parts.push(`event ${f('Event')}`)
  return parts.filter((p) => p !== '').join(' · ')
}
