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
import {
  compareText,
  dayOf,
  isCurrentMove,
  pocketMoveNamed,
  recordedFieldsOf,
} from './bridges'
import { MONEYLOVER_SOURCE } from './moneylover/types'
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
  /** The import line's id (`KeyedLine.id`): the same on every device, unlike `ref`, which holds the staged file's id. */
  id: string
  pocket: string | null // the pocket the line names; a savings statement line: its pocket
}

export interface Pair {
  out: string // the ref of the line that leaves its account
  in: string // the ref of the line that arrives
  /** `pocket_name`: a savings statement's move and the Current line of its day that names the pocket (MATCH-08.6). */
  evidence: 'same_second' | 'identifier' | 'pocket_name'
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

/**
 * A pocket's moves that the account statement lists only as Current transfers (MATCH-08.6,
 * MTKR-344): a move of a savings statement, which gives a date only, with the Current line of
 * another account on the same written day (the day rule of the `pocket` bridge), of exactly the
 * opposite amount, whose text names that pocket the right way round ("To <pocket>" for money
 * going in, "From <pocket>" for money coming out). Never by day and amount alone.
 *
 * Two moves of one day and amount pair in an order every device works out alike (MATCH-08.7):
 * the savings lines by their line ids, each with the earliest Current line left, then by line id;
 * never by `ref` or by the order of the input. A move that Current lines of two accounts fit, and
 * a Current line that the statements of two pockets' accounts fit, pair with none.
 */
function pairPocketMoves(lines: readonly PairLine[], used: Set<string>, pairs: Pair[]): void {
  const open = lines.filter((l) => !used.has(l.ref))
  const moves = open.filter(
    (l) => l.source === 'revolut-savings-pdf' && l.kind === 'transfer' && l.pocket !== null,
  )
  if (moves.length === 0) return
  const currents = open.filter(isCurrentMove)
  const fits = (move: PairLine, current: PairLine): boolean =>
    current.account_id !== move.account_id &&
    bankOf(current.source) === bankOf(move.source) &&
    current.day === move.day &&
    sameAmountOpposite(move.amount, current.amount) &&
    pocketMoveNamed(current.text, move.pocket!, current.amount.currency) ===
      (current.amount.value < 0 ? 'to' : 'from')
  const oneAccount = (list: readonly PairLine[]) => new Set(list.map((l) => l.account_id)).size === 1
  const currentsOf = new Map(moves.map((m) => [m.ref, currents.filter((c) => fits(m, c))]))
  const movesOf = new Map(currents.map((c) => [c.ref, moves.filter((m) => fits(m, c))]))
  for (const move of [...moves].sort((a, b) => compareText(a.id, b.id))) {
    const fitting = currentsOf.get(move.ref)!
    if (!oneAccount(fitting)) continue
    const current = fitting
      .filter((c) => !used.has(c.ref) && oneAccount(movesOf.get(c.ref)!))
      .sort((a, b) => a.at.getTime() - b.at.getTime() || compareText(a.id, b.id))[0]
    if (!current) continue
    used.add(move.ref)
    used.add(current.ref)
    pairs.push({ ...pairKey(move, current), evidence: 'pocket_name' })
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
 * one pair and leaves the payment (it is not a transfer line); then a savings statement's move
 * with the Current line of its day that names its pocket (`pairPocketMoves`). Between banks, only on evidence: a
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
  pairPocketMoves(lines, used, pairs)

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
 * Whether a recorded line and a staged one are the two sides of a pocket's move that two Imports
 * brought separately (MATCH-08.10, MTKR-347): the same evidence as a pair of one review
 * (MATCH-08.6), a savings statement's move and the Current line of the same written day, of
 * exactly the opposite amount, whose text names that pocket the right way round, whichever of the
 * two was imported first. `recorded` is the line the one-leg row was made by, `recordedSigned` its
 * amount as its account saw it.
 */
function pocketMoveEvidence(
  recorded: ImportLine,
  recordedSigned: MoneyAmount,
  staged: PairLine,
): boolean {
  const savingsFirst = recorded.source === 'revolut-savings-pdf'
  if (savingsFirst === (staged.source === 'revolut-savings-pdf')) return false // exactly one is the pocket's
  const fields = recordedFieldsOf(recorded)
  if (fields === null || fields.state === 'reverted') return false
  if (savingsFirst) {
    // The recorded line is the pocket's, the staged one the Current line.
    if (fields.pocket === null || fields.date === null || recorded.kind !== 'transfer') return false
    return (
      isCurrentMove(staged) &&
      staged.day === fields.date &&
      sameAmountOpposite(recordedSigned, staged.amount) &&
      pocketMoveNamed(staged.text, fields.pocket, staged.amount.currency) ===
        (staged.amount.value < 0 ? 'to' : 'from')
    )
  }
  // The recorded line is the Current line, the staged one the pocket's.
  if (staged.source !== 'revolut-savings-pdf' || staged.kind !== 'transfer' || staged.pocket === null)
    return false
  const written = recorded.source === 'revolut-csv' ? fields.started : fields.date
  return (
    isCurrentMove({ source: recorded.source, product: fields.product, kind: recorded.kind }) &&
    written !== null &&
    dayOf(written) === staged.day &&
    sameAmountOpposite(recordedSigned, staged.amount) &&
    pocketMoveNamed(fields.text, staged.pocket, recordedSigned.currency) ===
      (recordedSigned.value < 0 ? 'to' : 'from')
  )
}

/**
 * The one leg of a tie that a line takes when the tied legs are MoneyLover twins (T10 M1): rows a
 * MoneyLover Add made on one account, each the same expense or income of exactly the same amount,
 * their lines at the same moment (every MoneyLover line sits at 12:00 UTC of its date). Such legs
 * cannot be told apart, so the smallest transaction id is taken (`importTransactionId`: the same on
 * every device); the next line, the leg taken out (`takenLegs`), gets the next one, so each leg
 * pairs with one bank line instead of none and the cash rule doubling them. Any other tie: null.
 */
function twinOfTie(tied: readonly LoneLeg[]): LoneLeg | null {
  const [first, ...rest] = tied
  if (!first) return null
  const sideOf = (t: Transaction) =>
    t.account_id__to === null
      ? { account: t.account_id__from, amount: t.amount__from, side: 'from' }
      : { account: t.account_id__to, amount: t.amount__to, side: 'to' }
  const a = sideOf(first.transaction)
  const twins = tied.every((leg) => {
    const b = sideOf(leg.transaction)
    return (
      leg.line.source === MONEYLOVER_SOURCE &&
      b.side === a.side &&
      b.account === a.account &&
      b.amount.currency === a.amount.currency &&
      b.amount.value === a.amount.value &&
      b.amount.scale === a.amount.scale &&
      leg.line.line_at_utc.getTime() === first.line.line_at_utc.getTime()
    )
  })
  if (!twins || rest.length === 0) return null
  return [...tied].sort((x, y) => compareText(x.transaction.id, y.transaction.id))[0]!
}

/**
 * The one-leg row of another of Pavel's accounts that a line is the other side of: a live expense
 * from, or income into, that account, made by a statement line, with the opposite amount. Within one
 * bank only the same second counts; between banks, within `transferDays` of civil days and, for two
 * currencies, `nearPercent` at the day's rate (`null` rates: two currencies never match). The
 * nearest in time wins; two equally near mean none, unless they are MoneyLover twins (`twinOfTie`).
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
      if (pocketMoveEvidence(leg.line, legSigned, line)) {
        found.push({ leg, gap: 0 })
        continue
      }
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
  if (!first) return null
  if (found[1] && found[1].gap === first.gap) {
    return twinOfTie(found.filter((f) => f.gap === first.gap).map((f) => f.leg))
  }
  return first.leg
}
