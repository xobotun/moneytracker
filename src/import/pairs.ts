// Own transfers between Pavel's accounts (design §8.5): pairing statement lines with statement
// lines (pocket moves, the personal and the joint account, an identifier named in a line's text),
// and finding the lone first leg a line is the other side of. Pairing with a transfer row already
// in the app is the matching's job (match.ts), not this module's: a single leg's (`matchLines`),
// and a pair's found here (`matchPair`), before the review proposes it as a new transfer.

import type { MoneyAmount } from '../db/MoneyAmount'
import type { ShortId } from '../db/shortId'
import type { UUID } from '../db/uuid'
import type { ImportLine, ImportRule, Transaction } from '../db/types'
import { wallOf } from '../db/LocalMoment'
import type { LineKind } from './types'
import type { Tolerances } from './tolerances'

export interface PairLine {
  ref: string
  file_id: UUID
  source: string // the statement family ('revolut-csv', …): its first word is the bank
  day: string // the civil day at the bank's place ('YYYY-MM-DD'), from the file's zone: the caller works it out
  account_id: ShortId
  product: string
  at: Date
  timed: boolean // false: the statement gives a date only, `at` is that day
  amount: MoneyAmount
  kind: LineKind
  text: string
  iban: string | null
}

export interface Pair {
  out: string // the ref of the line that leaves its account
  in: string // the ref of the line that arrives
  evidence: 'same_second' | 'identifier'
}

/** A one-leg row of another of Pavel's accounts, made by a statement line. */
export interface LoneLeg {
  transaction: Transaction
  line: ImportLine
}

export type RateOn = (day: string, from: string, to: string) => number | null

const DAY_MS = 86_400_000

function number(amount: MoneyAmount): number {
  return amount.value / 10 ** amount.scale
}

/** Whole civil days between two 'YYYY-MM-DD' days. */
function dayGap(a: string, b: string): number {
  return Math.abs(Date.parse(a) - Date.parse(b)) / DAY_MS
}

function bankOf(source: string): string {
  return source.split('-')[0]!
}

function sameAmountOpposite(a: MoneyAmount, b: MoneyAmount): boolean {
  if (a.currency !== b.currency) return false
  const scale = Math.max(a.scale, b.scale)
  const x = BigInt(a.value) * 10n ** BigInt(scale - a.scale)
  const y = BigInt(b.value) * 10n ** BigInt(scale - b.scale)
  return x !== 0n && x === -y
}

function second(at: Date): number {
  return Math.floor(at.getTime() / 1000)
}

/** A line's text without its direction word and digits: "To EUR Holiday" and "From EUR Holiday" share a shape. */
function shape(text: string): string {
  return text
    .toLowerCase()
    .replace(/^\s*(to|from)\s+/, '')
    .replace(/\d+/g, '#')
    .trim()
}

/**
 * Whether two amounts in different or equal currencies agree: exactly (within the minor units a
 * bank rounds) in one currency, within `nearPercent` of the day's rate between two. `null` when
 * the currencies differ and no rate is known.
 */
function agree(
  a: MoneyAmount,
  b: MoneyAmount,
  day: string,
  rateOn: RateOn | null,
  tol: Tolerances,
): boolean {
  const x = Math.abs(number(a))
  const y = Math.abs(number(b))
  if (a.currency === b.currency) {
    const unit = 10 ** -Math.min(a.scale, b.scale)
    return Math.abs(x - y) <= tol.minorUnits * unit + 1e-9
  }
  const rate = rateOn?.(day, a.currency, b.currency) ?? null
  if (rate === null || rate <= 0) return false
  const converted = x * rate
  return y > 0 && (Math.abs(converted - y) / y) * 100 <= tol.nearPercent
}

function pairKey(a: PairLine, b: PairLine): { out: string; in: string } {
  return a.amount.value < 0 ? { out: a.ref, in: b.ref } : { out: b.ref, in: a.ref }
}

/**
 * Same second, opposite amounts, different accounts, both transfers. Every possible pair is scored
 * (a Current leg on either side, the same description shape) and the best are taken first, ties
 * broken by ref, so the result does not depend on the order of the input.
 */
function pairSameSecond(
  lines: readonly PairLine[],
  used: Set<string>,
  pairs: Pair[],
  accept: (a: PairLine, b: PairLine) => boolean,
): void {
  const edges: { a: PairLine; b: PairLine; score: number; key: string }[] = []
  for (const a of lines) {
    if (used.has(a.ref) || a.kind !== 'transfer' || !a.timed) continue
    for (const b of lines) {
      if (b.ref <= a.ref || used.has(b.ref) || b.kind !== 'transfer' || !b.timed) continue
      if (b.account_id === a.account_id || !accept(a, b)) continue
      if (second(a.at) !== second(b.at) || !sameAmountOpposite(a.amount, b.amount)) continue
      const score =
        (a.product === 'Current' ? 2 : 0) +
        (b.product === 'Current' ? 2 : 0) +
        (shape(a.text) === shape(b.text) ? 1 : 0)
      edges.push({ a, b, score, key: `${a.ref}\u0000${b.ref}` })
    }
  }
  edges.sort((x, y) => y.score - x.score || (x.key < y.key ? -1 : x.key > y.key ? 1 : 0))
  for (const { a, b } of edges) {
    if (used.has(a.ref) || used.has(b.ref)) continue
    used.add(a.ref)
    used.add(b.ref)
    pairs.push({ ...pairKey(a, b), evidence: 'same_second' })
  }
}

function digitsOfMasked(value: string): string | null {
  const m = /\*+\s*(\d{2,})\s*$/.exec(value.trim())
  return m ? m[1]! : null
}

function normalizeIban(value: string): string {
  return value.replace(/\s+/g, '').toUpperCase()
}

/** An IBAN's shape: two country letters, two check digits, 11 to 30 more letters or digits. */
const IBAN_SHAPE = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/

/** The IBAN as the text may write it (spaces between any characters), not inside a longer run of letters or digits. */
function ibanInText(iban: string, text: string): boolean {
  const spaced = [...iban].join('\\s?')
  return new RegExp(`(?<![A-Za-z0-9])${spaced}(?![A-Za-z0-9])`, 'i').test(text)
}

/**
 * The account of Pavel's that a rule maps an identifier in the line's text or IBAN to: `****1234`,
 * `*1234`, an IBAN (only one of an IBAN's shape). Rules of two different accounts matching is
 * ambiguous: no account.
 */
export function identifierIn(
  text: string,
  iban: string | null,
  rules: readonly ImportRule[],
): { account_id: ShortId; rule_id: UUID } | null {
  const masked = [...text.matchAll(/\*+\s*(\d{2,})/g)].map((m) => m[1]!)
  const ownIban = iban ? normalizeIban(iban) : null
  const hits: { account_id: ShortId; rule_id: UUID }[] = []
  for (const rule of rules) {
    if (rule.deleted_at_utc || rule.pattern.type !== 'identifier') continue
    const accountId = rule.outcome.account_id
    if (!accountId) continue
    const identifier = rule.pattern.identifier
    const digits = digitsOfMasked(identifier)
    let hit: boolean
    if (digits !== null) hit = masked.includes(digits)
    else {
      const wanted = normalizeIban(identifier)
      hit = IBAN_SHAPE.test(wanted) && (ownIban === wanted || ibanInText(wanted, text))
    }
    if (hit) hits.push({ account_id: accountId, rule_id: rule.id })
  }
  const first = hits[0]
  if (!first || hits.some((h) => h.account_id !== first.account_id)) return null
  return first
}

/**
 * Own transfers made of statement lines. Within one bank, automatic: legs within one file first,
 * then across files among the lines left (both of kind transfer, the same second, opposite
 * amounts), preferring Current legs and the same description shape; a payment from a pocket gives
 * one pair and leaves the payment (it is not a transfer line). Between banks, only on evidence: a
 * line naming an identifier a rule maps to one of Pavel's accounts pairs with that account's leg of
 * the opposite sign within `transferDays` and `nearPercent` at the day's rate; several equally good
 * legs mean no pair.
 */
export function pairTransfers(
  lines: readonly PairLine[],
  rules: readonly ImportRule[],
  rateOn: RateOn,
  tolerances: (a: string, b: string) => Tolerances,
): Pair[] {
  const used = new Set<string>()
  const pairs: Pair[] = []
  pairSameSecond(lines, used, pairs, (a, b) => a.file_id === b.file_id)
  pairSameSecond(lines, used, pairs, () => true)

  for (const line of lines) {
    if (used.has(line.ref)) continue
    const evidence = identifierIn(line.text, line.iban, rules)
    if (!evidence || evidence.account_id === line.account_id) continue
    const matches: { other: PairLine; gap: number }[] = []
    for (const other of lines) {
      if (other === line || used.has(other.ref) || other.account_id !== evidence.account_id)
        continue
      if (Math.sign(other.amount.value) !== -Math.sign(line.amount.value)) continue
      const tol = tolerances(line.amount.currency, other.amount.currency)
      const gap = dayGap(line.day, other.day)
      if (gap > tol.transferDays) continue
      const out = line.amount.value < 0 ? line : other
      const into = out === line ? other : line
      const days = [out.day, into.day]
      if (!days.some((day) => agree(out.amount, into.amount, day, rateOn, tol))) continue
      matches.push({ other, gap })
    }
    matches.sort((x, y) => x.gap - y.gap)
    const first = matches[0]
    if (!first || (matches[1] && matches[1].gap === first.gap)) continue
    used.add(line.ref)
    used.add(first.other.ref)
    pairs.push({ ...pairKey(line, first.other), evidence: 'identifier' })
  }
  return pairs
}

/**
 * The one-leg row of another of Pavel's accounts that a line is the other side of: a live expense
 * from, or income into, that account, made by a statement line, with the opposite amount. Within one
 * bank only the same second counts; between banks, within `transferDays` of civil days and, for two
 * currencies, `nearPercent` at the day's rate (`null` rates: two currencies never match). The
 * nearest in time wins; two equally near mean none.
 */
export function loneLegFor(
  line: PairLine,
  legs: readonly LoneLeg[],
  tol: Tolerances,
  rateOn: RateOn | null,
): LoneLeg | null {
  const found: { leg: LoneLeg; gap: number }[] = []
  for (const leg of legs) {
    const t = leg.transaction
    if (t.deleted_at_utc || leg.line.deleted_at_utc) continue
    if (leg.line.transaction_id !== null && leg.line.transaction_id !== t.id) continue
    const expense = t.account_id__from !== null && t.account_id__to === null
    const income = t.account_id__to !== null && t.account_id__from === null
    if (!expense && !income) continue
    const accountId = expense ? t.account_id__from : t.account_id__to
    if (accountId === line.account_id) continue
    // The row's own side is positive; the line must be the opposite sign.
    if (expense ? line.amount.value <= 0 : line.amount.value >= 0) continue
    const legAmount = expense ? t.amount__from : t.amount__to
    const legSigned = { ...legAmount, value: expense ? -legAmount.value : legAmount.value } // as the account saw it
    const at = leg.line.line_at_utc
    if (bankOf(leg.line.source) === bankOf(line.source)) {
      if (
        line.timed &&
        second(at) === second(line.at) &&
        sameAmountOpposite(legSigned, line.amount)
      ) {
        found.push({ leg, gap: 0 })
      }
      continue
    }
    const legDay = wallOf(t.transaction_at).day
    if (dayGap(legDay, line.day) > tol.transferDays) continue
    if (!agree(legAmount, line.amount, line.day, rateOn, tol)) continue
    found.push({ leg, gap: Math.max(Math.abs(at.getTime() - line.at.getTime()) / 1000, 1) })
  }
  found.sort((a, b) => a.gap - b.gap)
  const first = found[0]
  if (!first || (found[1] && found[1].gap === first.gap)) return null
  return first.leg
}
