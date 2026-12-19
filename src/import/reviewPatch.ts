// What a line changes on a row of Pavel's (design §9.3, §9.4, §9.7), worked out for the review's
// proposals and previews: the parts in proportion, the fee in its own part, an add that only fills
// what the row lacks, a completed pending row, a seen line whose fee changed, a lone leg made a
// transfer. Pure; the commit writes the patches the review proposes.

import { momentAt, wallOf } from '../db/LocalMoment'
import {
  moneyAmount,
  moneyToNumber,
  sumMoney,
  zeroMoney,
  type MoneyAmount,
} from '../db/MoneyAmount'
import type { ShortId } from '../db/shortId'
import type { UUID } from '../db/uuid'
import type { CategoryPart, ImportLine, Transaction } from '../db/types'
import type {
  TransactionCreateInput,
  TransactionUpdateInput,
} from '../db/repositories/TransactionsRepository'
import { sameNumber } from '../db/repositories/transactionRules'
import { autoSummary } from './autoSummary'
import { netOf, recordedFieldsOf } from './bridges'
import { parseDecimal } from './decimals'
import { isSyntheticTime } from './keys'
import { accountSide, feeOf } from './revolutPlan'
import { DEFAULT_TOLERANCES, tolerancesFor, typedMinuteReach } from './tolerances'
import type { Decision, FeeSlot, ParsedLine, WrittenFields } from './types'

export type Side = 'from' | 'to'
const KEY = { from: 'amount__from', to: 'amount__to' } as const
const other = (side: Side): Side => (side === 'from' ? 'to' : 'from')

const abs = (m: MoneyAmount): MoneyAmount =>
  m.value < 0 ? moneyAmount(-m.value, m.scale, m.currency) : m
const negated = (m: MoneyAmount): MoneyAmount => moneyAmount(-m.value, m.scale, m.currency)
const plus = (a: MoneyAmount, b: MoneyAmount) => sumMoney([a, b], a.currency)
const minus = (a: MoneyAmount, b: MoneyAmount) => sumMoney([a, negated(b)], a.currency)

/** n / d rounded to the nearest integer, a half away from zero. */
function roundDiv(n: bigint, d: bigint): bigint {
  if (d < 0n) {
    n = -n
    d = -d
  }
  const q = n / d
  const r = n % d
  if (2n * (r < 0n ? -r : r) >= d) return n < 0n ? q - 1n : q + 1n
  return q
}

/**
 * `parts` changed in proportion so they add up to `total` exactly: each rounded to the nearest
 * unit, the rounding remainder on the largest (Pavel: "Maybe proportionally?", design §9.3). With
 * nothing to go by (they add up to zero), the largest takes it all.
 */
export function inProportion(parts: readonly MoneyAmount[], total: MoneyAmount): MoneyAmount[] {
  if (parts.length === 0) return []
  const scale = Math.max(total.scale, ...parts.map((p) => p.scale))
  const units = (m: MoneyAmount) => BigInt(m.value) * 10n ** BigInt(scale - m.scale)
  const t = units(total)
  const olds = parts.map(units)
  const sum = olds.reduce((a, b) => a + b, 0n)
  let largest = 0
  const size = (v: bigint) => (v < 0n ? -v : v)
  olds.forEach((v, i) => {
    if (size(v) > size(olds[largest]!)) largest = i
  })
  const out =
    sum === 0n
      ? olds.map((_, i) => (i === largest ? t : 0n))
      : olds.map((v) => roundDiv(v * t, sum))
  out[largest]! += t - out.reduce((a, b) => a + b, 0n)
  return out.map((v) => moneyAmount(Number(v), scale, total.currency))
}

export const isTransfer = (t: Pick<Transaction, 'account_id__from' | 'account_id__to'>) =>
  t.account_id__from !== null && t.account_id__to !== null

/** One currency on both sides and every part the same on both: an expense or income typed in one currency. */
function mirrored(t: Pick<Transaction, 'amount__from' | 'amount__to' | 'categories'>): boolean {
  return (
    t.amount__from.currency === t.amount__to.currency &&
    sameNumber(t.amount__from, t.amount__to) &&
    t.categories.every((c) => sameNumber(c.amount__from, c.amount__to))
  )
}

type Amounts = Pick<Transaction, 'amount__from' | 'amount__to' | 'categories'>
/** A row's amounts, with its accounts when known: a transfer's two sides are two accounts'. */
type RowAmounts = Amounts & Partial<Pick<Transaction, 'account_id__from' | 'account_id__to'>>

/** Both accounts set: each side is one of Pavel's accounts, moved only by its own line or by him. */
const twoAccounts = (row: RowAmounts) =>
  (row.account_id__from ?? null) !== null && (row.account_id__to ?? null) !== null

/**
 * The row with its amount on `side` set to `total`: the fee, when given with its category, in the
 * fee category's part (added when the row has none), every other part in proportion. An expense or
 * income typed in one currency keeps both sides alike; otherwise the other side stays, a new fee
 * part with 0 there. A transfer's other side stays, in one currency too: it is another
 * account's, which only that account's own line or Pavel changes (2026-12-01, R1); the difference
 * between the sides is then the transfer's cost, the fee in its own part on the side money leaves.
 * `follow`, the other side's new amount when the line itself wrote it (`followingSide`): that side
 * is set to it, its parts in proportion.
 */
export function withSideAmount(
  row: RowAmounts,
  side: Side,
  total: MoneyAmount,
  fee: MoneyAmount | null,
  feeCategory: ShortId | null,
  follow: MoneyAmount | null = null,
): Amounts {
  const both = !twoAccounts(row) && mirrored(row) && row.amount__from.currency === total.currency
  const key = KEY[side]
  const otherKey = KEY[other(side)]
  // A fee that fell to 0 folds the fee category's part back into the price: the part goes, unless
  // it holds something on the other side, which stays (a transfer's other account): it stays then,
  // at 0 on this side, so each side's parts still add up to that side's amount.
  const held =
    feeCategory === null ? undefined : row.categories.find((c) => c.category_id === feeCategory)
  if (fee !== null && fee.value === 0 && held !== undefined) {
    const rest = row.categories.filter((c) => c !== held)
    if (rest.length > 0 && (both || held[otherKey].value === 0)) {
      return withSideAmount({ ...row, categories: rest }, side, total, null, null, follow)
    }
  }
  const splitFee = fee !== null && feeCategory !== null && (fee.value !== 0 || held !== undefined)
  const feeIndex = splitFee ? row.categories.findIndex((c) => c.category_id === feeCategory) : -1
  const rest = row.categories.filter((_, i) => i !== feeIndex)
  let categories: CategoryPart[]
  if (splitFee && rest.length > 0) {
    const amounts = inProportion(
      rest.map((c) => c[key]),
      minus(total, fee),
    )
    const scaled = rest.map((c, i) => ({ ...c, [key]: amounts[i]! }))
    const zero = zeroMoney(row[otherKey].currency, row[otherKey].scale)
    const feePart: CategoryPart =
      feeIndex >= 0
        ? { ...row.categories[feeIndex]!, [key]: fee }
        : side === 'from'
          ? { category_id: feeCategory, amount__from: fee, amount__to: zero }
          : { category_id: feeCategory, amount__from: zero, amount__to: fee }
    categories = [...scaled, feePart]
  } else {
    const amounts = inProportion(
      row.categories.map((c) => c[key]),
      total,
    )
    categories = row.categories.map((c, i) => ({ ...c, [key]: amounts[i]! }))
  }
  if (both) categories = categories.map((c) => ({ ...c, [otherKey]: c[key] }))
  else if (follow !== null) {
    const others = inProportion(
      categories.map((c) => c[otherKey]),
      follow,
    )
    categories = categories.map((c, i) => ({ ...c, [otherKey]: others[i]! }))
  }
  const amount_other = both ? total : (follow ?? row[otherKey])
  return side === 'from'
    ? { amount__from: total, amount__to: amount_other, categories }
    : { amount__from: amount_other, amount__to: total, categories }
}

/**
 * The amounts a line's patch sets on `row` from `amounts` (`withSideAmount`'s): both sides and the
 * parts; on a transfer only its own side's amount and the parts, so what the line wrote
 * (`import_lines.written`) never claims the other account's side, unless that side follows the
 * line (`follows`).
 */
function amountsPatch(
  row: RowAmounts,
  side: Side,
  amounts: Amounts,
  follows = false,
): TransactionUpdateInput {
  if (!twoAccounts(row) || follows) {
    return {
      amount__from: amounts.amount__from,
      amount__to: amounts.amount__to,
      categories: amounts.categories,
    }
  }
  return side === 'from'
    ? { amount__from: amounts.amount__from, categories: amounts.categories }
    : { amount__to: amounts.amount__to, categories: amounts.categories }
}

/** The side of a row a line's account is on, by the line's sign: out from it, in to it. */
export function sideOf(line: ParsedLine): Side {
  const side = accountSide(line)
  return side.value < 0 || (side.value === 0 && line.kind === 'charge') ? 'from' : 'to'
}

/**
 * The first-time question a line's fee waits on, as `planTransaction` slots it: an interest line's
 * fee on money coming in is the tax withheld (`tax`, "the fee on interest (tax withheld)"); any
 * other fee is `fee`.
 */
export function lineFeeSlot(line: ParsedLine): FeeSlot {
  return line.kind === 'interest' && sideOf(line) === 'to' ? 'tax' : 'fee'
}

/**
 * A part of Pavel's that already holds the line's fee, whatever its category (MTKR-326): exactly
 * the fee on the side money leaves, or, for money in, exactly minus it where the money arrives (an
 * interest line's tax withheld, or a fee he typed so). It is the fee's part: no other is put beside
 * it, and nothing is taken from the main part for it. A part with no category (a transfer's) never
 * is.
 */
function ownFeePart(parts: readonly CategoryPart[], line: ParsedLine): CategoryPart | undefined {
  const fee = feeOf(line)
  if (fee.value === 0) return undefined
  const side = sideOf(line)
  const key = KEY[side]
  const held = side === 'from' ? fee : moneyAmount(-fee.value, fee.scale, fee.currency)
  return parts.find(
    (c) => c.category_id !== null && c[key].currency === held.currency && sameNumber(c[key], held),
  )
}

/** Whether the row's amount on the line's side holds the fee (what moved) in a part of Pavel's own (`ownFeePart`). */
function holdsOwnFee(amounts: Amounts, line: ParsedLine): boolean {
  const leg = amounts[KEY[sideOf(line)]]
  return (
    leg.currency === line.currency &&
    sameNumber(leg, movedOf(line)) &&
    ownFeePart(amounts.categories, line) !== undefined
  )
}

/** The index of the main part, the largest on `key` (the first of equals). */
function mainOf(parts: readonly CategoryPart[], key: 'amount__from' | 'amount__to'): number {
  let main = 0
  const size = (m: MoneyAmount) => Math.abs(moneyToNumber(m))
  parts.forEach((c, i) => {
    if (size(c[key]) > size(parts[main]![key])) main = i
  })
  return main
}

/** What a recorded line moved and its fee, when it was recorded (`recordedFeeOf`). */
export interface RecordedFee {
  fee: MoneyAmount
  moved: MoneyAmount
}

/**
 * The part of Pavel's that is the line's fee on a completion or a changed fee (MTKR-326), whatever
 * its category: one that holds exactly the line's fee on a row not at the till's price (as
 * MATCH-06.10 counts it, a completion and a changed fee setting the bank's amount); or, when the
 * fee changed, one beside the main part that holds exactly the fee the line had when it was
 * recorded (`was`) on a row that still holds what moved then: the part an add took for the fee at
 * its size then, which follows the bank's fee (the coordinator's call of 2026-12-19, MATCH-06.14).
 */
function hisFeePart(
  row: Amounts,
  line: ParsedLine,
  was: RecordedFee | null = null,
): CategoryPart | undefined {
  const key = KEY[sideOf(line)]
  const leg = row[key]
  if (leg.currency !== line.currency) return undefined
  const exact = ownFeePart(row.categories, line)
  if (exact !== undefined && !sameNumber(leg, priceOf(line))) return exact
  if (was === null || was.fee.value === 0 || was.moved.currency !== leg.currency) return undefined
  if (!sameNumber(leg, was.moved)) return undefined
  // The old fee as such a part held it: paid where money leaves, minus it where money arrives.
  const held = sideOf(line) === 'from' ? abs(was.fee) : negated(abs(was.fee))
  const main = mainOf(row.categories, key)
  return row.categories.find(
    (c, i) =>
      i !== main &&
      c.category_id !== null &&
      c[key].currency === held.currency &&
      sameNumber(c[key], held),
  )
}

/**
 * The fee a recorded line had and what it moved (`raw.parsed`), in the line's currency; null when
 * its record has none. A PDF line keeps its fee in `pdf.fee`, which its record does not hold: its
 * fee reads 0 here.
 */
export function recordedFeeOf(row: ImportLine, line: ParsedLine): RecordedFee | null {
  const fields = recordedFieldsOf(row)
  if (fields === null) return null
  const fee = parseDecimal(fields.fee)
  const net = netOf(row.source, fields)
  if (fee === null || net === null) return null
  const money = (d: { value: bigint; scale: number }) =>
    moneyAmount(Number(d.value), d.scale, line.currency)
  return { fee: abs(money(fee)), moved: abs(money(net)) }
}

/**
 * Whether `part`, in the fee's category, already holds the line's fee as its own transaction holds
 * it: the fee where money leaves (money going out); minus the tax on both sides (an interest line's
 * tax withheld); the fee paid on the way and 0 where the money arrives (any other fee of money in).
 */
function shapedAsFee(part: CategoryPart, line: ParsedLine): boolean {
  const fee = feeOf(line)
  const same = (a: MoneyAmount, b: MoneyAmount) => a.currency === b.currency && sameNumber(a, b)
  if (sideOf(line) === 'from') return same(part.amount__from, fee)
  if (lineFeeSlot(line) === 'tax') return same(part.amount__to, negated(fee))
  return part.amount__to.value === 0 && same(part.amount__from, fee)
}

/**
 * `amounts` without the fee part `part` of a line of money in, as the row held it before the fee
 * (MTKR-325): an interest line's tax withheld goes, the totals the gross; a fee taken on the way
 * goes back into the main part, the largest where the money arrives, on the paying side, and on an
 * income in one currency where the money arrives too, so the row holds what was paid.
 */
function withoutFeePart(row: RowAmounts, part: CategoryPart, line: ParsedLine): Amounts {
  const rest = row.categories.filter((c) => c !== part)
  const less = {
    amount__from: minus(row.amount__from, part.amount__from),
    amount__to: minus(row.amount__to, part.amount__to),
  }
  if (lineFeeSlot(line) === 'tax' || rest.length === 0) return { ...less, categories: rest }
  const back = !twoAccounts(row) && part.amount__from.currency === row.amount__to.currency
  const main = mainOf(rest, 'amount__to')
  return {
    amount__from: row.amount__from,
    amount__to: back ? plus(less.amount__to, part.amount__from) : less.amount__to,
    categories: rest.map((c, i) =>
      i !== main
        ? c
        : {
            ...c,
            amount__from: plus(c.amount__from, part.amount__from),
            amount__to: back ? plus(c.amount__to, part.amount__from) : c.amount__to,
          },
    ),
  }
}

/**
 * A transfer's `side` set to `moved` by its main part alone, every other part kept: a fee part
 * already there (the other account's line's, or his) is never resized or taken over, and two fees
 * are never folded into one part (MATCH-06.12, MATCH-06.16). `follow`: the other side's new amount
 * when the line itself wrote it (`followingSide`).
 */
function toMovedByMain(
  row: RowAmounts,
  side: Side,
  moved: MoneyAmount,
  follow: MoneyAmount | null,
): Amounts {
  const base = follow === null ? row : withOtherSide(row, side, follow)
  const totals =
    side === 'from'
      ? { amount__from: moved, amount__to: base.amount__to }
      : { amount__from: base.amount__from, amount__to: moved }
  return withFeeFromMain(base, totals, null, side) ?? base
}

/**
 * Whether `part` of a transfer stays as it is on a write of this line (MATCH-06.16): it is the fee
 * part the far account's line wrote (`farFee`), or whose it is is not known (`farFee` left out).
 * Never on a row that is not a transfer.
 */
function keptOn(row: RowAmounts, part: CategoryPart, farFee: ShortId | null | undefined): boolean {
  return twoAccounts(row) && (farFee === undefined || part.category_id === farFee)
}

/** `f` over `row` without `part`, which is put back as it was: `f` never resizes it. */
function aside(
  row: RowAmounts,
  part: CategoryPart | undefined,
  f: (without: RowAmounts) => Amounts,
): Amounts {
  if (part === undefined) return f(row)
  const got = f({
    ...row,
    amount__from: minus(row.amount__from, part.amount__from),
    amount__to: minus(row.amount__to, part.amount__to),
    categories: row.categories.filter((c) => c !== part),
  })
  return {
    amount__from: plus(got.amount__from, part.amount__from),
    amount__to: plus(got.amount__to, part.amount__to),
    categories: [...got.categories, part],
  }
}

/** `amounts` with the side other than `side` set to `total`, its parts there in proportion. */
function withOtherSide(amounts: Amounts, side: Side, total: MoneyAmount): Amounts {
  const otherKey = KEY[other(side)]
  const others = inProportion(
    amounts.categories.map((c) => c[otherKey]),
    total,
  )
  const categories = amounts.categories.map((c, i) => ({ ...c, [otherKey]: others[i]! }))
  return side === 'from'
    ? { amount__from: amounts.amount__from, amount__to: total, categories }
    : { amount__from: total, amount__to: amounts.amount__to, categories }
}

/**
 * `amounts` with `fee` (a part in the fee's category) beside its parts and the totals `totals`:
 * only the main part, the largest on `side`, changes, by what keeps each side adding up; a part
 * Pavel put in another category keeps its amount (MTKR-317, as MTKR-312 never takes an amount from
 * a part he categorised). With no `fee`, the main part alone takes the totals' change. Null when
 * the row has no part to take it from.
 */
function withFeeFromMain(
  amounts: Amounts,
  totals: Pick<Amounts, 'amount__from' | 'amount__to'>,
  fee: CategoryPart | null,
  side: Side,
): Amounts | null {
  if (amounts.categories.length === 0) return null
  const main = mainOf(amounts.categories, KEY[side])
  const shifted = (c: CategoryPart, k: 'amount__from' | 'amount__to') => {
    const moved = plus(c[k], minus(totals[k], amounts[k]))
    return fee === null ? moved : minus(moved, fee[k])
  }
  const categories = amounts.categories.map((c, i) =>
    i === main
      ? { ...c, amount__from: shifted(c, 'amount__from'), amount__to: shifted(c, 'amount__to') }
      : c,
  )
  return { ...totals, categories: fee === null ? categories : [...categories, fee] }
}

/**
 * The fee of a line of money going out split off `amounts`, a row of Pavel's that holds what left
 * the account or the till's price (MATCH-06.3, MATCH-06.4): what left the account becomes its
 * amount on the line's side, the fee a part of its own taken from the main part alone
 * (`withFeeFromMain`). An expense typed in one currency keeps both sides alike; otherwise (a
 * transfer, whose other side is another account's, or a foreign side) the other side stays and the
 * fee part has 0 there. Null when the row has no part to take it from.
 */
function withOutgoingFee(
  row: RowAmounts,
  amounts: Amounts,
  line: ParsedLine,
  feeCategory: ShortId,
): Amounts | null {
  const fee = feeOf(line)
  const moved = movedOf(line)
  const both =
    !twoAccounts(row) && mirrored(amounts) && amounts.amount__from.currency === line.currency
  const far = amounts.amount__to
  return withFeeFromMain(
    amounts,
    { amount__from: moved, amount__to: both ? moved : far },
    {
      category_id: feeCategory,
      amount__from: fee,
      amount__to: both ? fee : zeroMoney(far.currency, far.scale),
    },
    'from',
  )
}

/**
 * The fee of a line of money in split off `amounts`, a row of Pavel's (design §9.3, MTKR-317), as
 * the line's own transaction holds it (`planTransaction`): interest keeps its gross in the main
 * part and the tax withheld in a negative part, the total what arrived; any other fee was taken on
 * the way, its part the fee on the paying side and 0 where the money arrives, the paying total
 * what was paid. Only the main part changes (`withFeeFromMain`). Null, nothing split, unless the
 * row holds what arrived or what was paid before the fee in the line's currency (as MATCH-06.3,
 * MATCH-06.4 for money out) and has no part in `feeCategory` yet; and unless it is an expense or
 * income typed in that currency with no part of Pavel's that holds the fee (`holdsOwnFee`,
 * MTKR-326), or a transfer of his (`withFeeOnTransfer`, MTKR-327).
 */
function withIncomingFee(
  row: RowAmounts,
  amounts: Amounts,
  line: ParsedLine,
  feeCategory: ShortId,
): Amounts | null {
  const fee = feeOf(line)
  const leg = amounts.amount__to
  if (fee.value === 0 || leg.currency !== line.currency) return null
  if (amounts.categories.some((c) => c.category_id === feeCategory)) return null
  const moved = movedOf(line)
  const paid = priceOf(line)
  if (!sameNumber(leg, moved) && !sameNumber(leg, paid)) return null
  if (twoAccounts(row)) return withFeeOnTransfer(amounts, line, feeCategory)
  if (!mirrored(amounts) || holdsOwnFee(amounts, line)) return null
  const tax = lineFeeSlot(line) === 'tax'
  const negated = moneyAmount(-fee.value, fee.scale, fee.currency)
  const feePart: CategoryPart = tax
    ? { category_id: feeCategory, amount__from: negated, amount__to: negated }
    : {
        category_id: feeCategory,
        amount__from: fee,
        amount__to: zeroMoney(leg.currency, leg.scale),
      }
  return withFeeFromMain(
    amounts,
    { amount__from: tax ? moved : paid, amount__to: moved },
    feePart,
    'to',
  )
}

/** A paying side, in the fee's currency, smaller than the fee: the fee cannot come out of it. */
const belowFee = (far: MoneyAmount, fee: MoneyAmount) =>
  far.currency === fee.currency && minus(far, fee).value < 0

/**
 * The fee of a line of money in split off `amounts`, a transfer of Pavel's that holds what arrived
 * or what was paid on the line's side (MTKR-327), shaped as the line's own transfer holds it
 * (MATCH-07.10): the fee's part has the fee on the paying side and 0 where the money arrives, and
 * the main part (`withFeeFromMain`) gives up the fee on the paying side, so the far side's total,
 * another account's (design §9.3 R1), stays and only its split changes; the line's side becomes
 * what arrived. On a far side in another currency the fee is taken at the rate its total pays for
 * what was paid. Null, nothing split, for an interest line's tax withheld (its own transaction is an
 * income, never a transfer); on a far side smaller than the fee in its currency, which the fee
 * cannot come out of (`farBelowFee`: the review makes the line wait); or where a part with a
 * category already holds exactly that fee on the paying side and 0 where the money arrives: that
 * is the fee's part, whatever its category (as MTKR-326's own fee part on an income).
 */
function withFeeOnTransfer(
  amounts: Amounts,
  line: ParsedLine,
  feeCategory: ShortId,
): Amounts | null {
  const fee = feeOf(line)
  const far = amounts.amount__from
  if (lineFeeSlot(line) !== 'fee' || belowFee(far, fee)) return null
  const moved = movedOf(line)
  const leg = amounts.amount__to
  const paying = far.currency === fee.currency ? fee : inProportion([moved, fee], far)[1]!
  if (paying.value === 0) return null
  const held = (c: CategoryPart) =>
    c.category_id !== null &&
    c.amount__to.value === 0 &&
    c.amount__from.currency === paying.currency &&
    sameNumber(c.amount__from, paying)
  if (amounts.categories.some(held)) return null
  return withFeeFromMain(
    amounts,
    { amount__from: far, amount__to: moved },
    {
      category_id: feeCategory,
      amount__from: paying,
      amount__to: zeroMoney(leg.currency, leg.scale),
    },
    'to',
  )
}

/**
 * Whether a line of money in whose fee was taken on the way would split it off a transfer of
 * Pavel's whose paying side, in the fee's currency, is smaller than the fee (MTKR-327): the fee
 * cannot come out of that side's main part, so nothing is split and the review makes the line wait
 * for him to correct that side or decide. `row`: the transfer as the add leaves it.
 */
export function farBelowFee(line: ParsedLine, row: RowAmounts): boolean {
  if (!twoAccounts(row) || sideOf(line) !== 'to' || lineFeeSlot(line) !== 'fee') return false
  const fee = feeOf(line)
  return (
    fee.value !== 0 && row.amount__to.currency === line.currency && belowFee(row.amount__from, fee)
  )
}

/** Whether the row has the line's account on the line's side: a line can add to it. */
export function onLineSide(row: Transaction, line: ParsedLine, account: ShortId): boolean {
  return onSide(row, sideOf(line), account)
}

/** Whether the row has `account` on `side`; `onLineSide` for a caller that worked the side out once. */
export function onSide(row: Transaction, side: Side, account: ShortId): boolean {
  return side === 'from' ? row.account_id__from === account : row.account_id__to === account
}

/** The price, without the fee: what the till showed (out) or what was sent (in), positive. */
export function priceOf(line: ParsedLine): MoneyAmount {
  // The fee is positive either way: out −14.93 + 0.15 = −14.78; in 9.85 + 0.15 = 10.00.
  return abs(plus(accountSide(line), feeOf(line)))
}

/** What the account moved by, positive: what left it, fee included, or what arrived. */
export function movedOf(line: ParsedLine): MoneyAmount {
  return abs(accountSide(line))
}

/** Whether `amount` on the line's account is the bank's: what moved, or the price without the fee (design §9.3). */
export function heldByBank(amount: MoneyAmount, line: ParsedLine): boolean {
  return (
    amount.currency === line.currency &&
    (sameNumber(amount, movedOf(line)) || sameNumber(amount, priceOf(line)))
  )
}

/** A row's time typed to the minute: ":00", typed or of unknown source. */
function typedToMinute(row: Transaction): boolean {
  const source = row.transaction_at_source
  if (source !== 'typed' && source !== null) return false
  return /T\d{2}:\d{2}:00(?:\.0*)?(?:[+-]|Z)/.test(row.transaction_at.local)
}

export interface AddOptions {
  /** The merchant the memory guessed, given to a row that has none. */
  merchant: ShortId | null
  feeCategory: ShortId | null
  /** The line's bank instant when it has a time of day; null for a dated line. */
  at: Date | null
  /**
   * "Use the bank's amount", or a pick: the row takes the bank's amount, its parts other than the
   * fee's in proportion to the price; a row that holds one of the bank's amounts already is not
   * scaled (MTKR-317).
   */
  bankAmount: boolean
  /** A pick: the row takes the bank's time too. */
  bankTime: boolean
  /**
   * Whether the fee may be split into a part of its own here (false: a line seen through a
   * bridge brings only what its source has; `feeCategory` then only names the fee part, which
   * takes 0 of a foreign purchase side).
   */
  splitFee?: boolean
  /** How far the bank's moment may be from a row typed to the minute to give it its seconds (`typedMinuteReach`). */
  typedMinuteReach?: number
  /**
   * Pavel's note from an edit he kept of the line, when he chose to add it to his row instead:
   * not written over the row's own, it goes into the import's summary (`note`).
   */
  note?: string | null
  /**
   * A line of the far account bounds the transfer's other side: recorded on the row, or adding to
   * it in the same Import. "Use the bank's amount" then changes only the line's own side.
   */
  farBound?: boolean
  /**
   * On a transfer, the category of the fee part the far account's recorded line wrote, while the
   * row holds it as written (`farFeeOn` in the review); null when there is none, so a fee part
   * there is Pavel's own, which follows the bank's fee (MATCH-06.16). Left out when it is not
   * known (a far line in the same Import): every fee part there stays.
   */
  farFee?: ShortId | null
}

/**
 * How a line keyed at `at` adds to a row (`addPatch`'s options), in the review and in the commit
 * alike: its bank moment only when it has a time of day, and how far a typed minute may be from it.
 */
export function addOptionsFor(
  line: ParsedLine,
  at: Date,
  o: {
    merchant: ShortId | null
    feeCategory: ShortId | null
    bankAmount: boolean
    bankTime: boolean
    note: string | null
    farBound?: boolean
    farFee?: ShortId | null
  },
): AddOptions {
  const timed = line.started !== null && !isSyntheticTime(at)
  return {
    merchant: o.merchant,
    feeCategory: o.feeCategory,
    at: timed ? at : null,
    bankAmount: o.bankAmount,
    bankTime: o.bankTime && timed,
    typedMinuteReach: typedMinuteReach(tolerancesFor(line.currency, line.currency)),
    note: o.note,
    farBound: o.farBound === true,
    ...(o.farFee !== undefined ? { farFee: o.farFee } : {}),
  }
}

/**
 * What Pavel's decision makes an add take from the bank (design §9.3): a pick, the amount and the
 * time; "Use the bank's amount", the amount; anything else, neither.
 */
export function bankOptionsOf(d: Decision | null | undefined): {
  bankAmount: boolean
  bankTime: boolean
} {
  const pick = d?.kind === 'pick'
  return { bankAmount: pick || (d?.kind === 'add' && d.use_bank_amount), bankTime: pick }
}

/**
 * What a line adds to a row it is the same payment as (design §9.3): only what the row lacks (the
 * merchant, a foreign purchase side, the import summary), its time made more precise (a time from
 * "now" takes the bank's moment, a typed minute the bank's seconds), and the fee in a part of its
 * own when the row holds what left the account or the price without the fee (call 5), taken from
 * the main part alone, unless a part of Pavel's holds it already (`ownFeePart`, MTKR-326). With
 * `bankAmount` the amount becomes the bank's, the parts other than the fee's in proportion to the
 * price, unless the row holds one of the bank's amounts already: then nothing is scaled and the
 * fee splits off as without it (MTKR-317); either way the line's side ends at what moved. With
 * `bankTime` the time too.
 * A row whose time is "now" takes the bank's time; a row with a date only (`date`) takes it when
 * the bank's moment falls on the row's own day there, and keeps its day otherwise.
 * On a transfer every change of a total is on the line's own side (`withSideAmount`), except that
 * "Use the bank's amount" on a transfer in one currency also sets the far side to the line's
 * price (the amount without the fee), unless a line of the far account bounds it (`farBound`):
 * Pavel's explicit override, for a far account that has no line of its own to correct it (a cash
 * withdrawal he typed; 2026-12-01, R1 fix round 1). A line of money in puts its fee part's paying
 * side on the far side, taken from the main part there, that side's total kept (`withFeeOnTransfer`,
 * MTKR-327). A transfer's side that holds one of the bank's amounts always ends at what moved, the
 * main part taking the difference where the fee gets no part of its own (a fee part the other
 * account's line brought: the two fees are not folded into one, MTKR-327).
 */
export function addPatch(
  line: ParsedLine,
  row: Transaction,
  o: AddOptions,
): TransactionUpdateInput {
  const patch: TransactionUpdateInput = {}
  const side = sideOf(line)
  const out = side === 'from'
  const added = addedAmounts(line, row, o)
  let amounts = added.amounts

  // A one-currency row gets the paid foreign side the PDF gives.
  const purchase = line.pdf?.purchase
  if (
    purchase &&
    purchase.currency !== line.currency &&
    !isTransfer(row) &&
    amounts.amount__from.currency === amounts.amount__to.currency
  ) {
    const world = other(side)
    const paid = abs(purchase)
    const feeId = out ? o.feeCategory : null
    const priced = amounts.categories.filter((c) => c.category_id !== feeId)
    const spread = inProportion(
      priced.map((c) => c[KEY[side]]),
      paid,
    )
    let i = 0
    const categories = amounts.categories.map((c) =>
      c.category_id === feeId
        ? { ...c, [KEY[world]]: zeroMoney(paid.currency, paid.scale) }
        : { ...c, [KEY[world]]: spread[i++]! },
    )
    amounts = { ...amounts, [KEY[world]]: paid, categories }
  }
  if (amounts !== row) Object.assign(patch, amountsPatch(row, side, amounts, added.follows))

  if (row.merchant_id === null && o.merchant !== null) patch.merchant_id = o.merchant
  if (row.description__auto === null) patch.description__auto = autoSummary(line)
  if (o.note) {
    patch.description__auto = withNote(patch.description__auto ?? row.description__auto, o.note)
  }

  if (o.at !== null) {
    const bank = momentAt(o.at, row.transaction_at.zone)
    const dateOnlySameDay =
      row.transaction_at_source === 'date' && wallOf(bank).day === wallOf(row.transaction_at).day
    if (o.bankTime || row.transaction_at_source === 'now' || dateOnlySameDay) {
      patch.transaction_at = bank
      patch.transaction_at_source = 'bank'
    } else if (
      typedToMinute(row) &&
      Math.abs(o.at.getTime() - Date.parse(row.transaction_at.local)) <=
        (o.typedMinuteReach ?? typedMinuteReach(DEFAULT_TOLERANCES)) * 1000 &&
      bank.local !== row.transaction_at.local
    ) {
      patch.transaction_at = bank // the typed minute gains the bank's seconds, and stays typed
    }
  }
  return patch
}

/**
 * What an add sets of a row's amounts (`addPatch`, the PDF's foreign purchase side aside); a
 * completion or a changed fee of money in sets them the same way, as with the bank's amount
 * (`rewritten`). `follows`: the far side follows the line ("Use the bank's amount" on a transfer in
 * one currency that no line of the far account bounds), so the patch writes it.
 * With the bank's amount, a line of money in whose row (not a transfer) has a part in the fee's
 * category that does not hold the bank's fee takes that part out as the row held it before the
 * fee (`withoutFeePart`), then splits the fee off into it as on a plain add: the fee part takes the
 * bank's fee, as for money going out (MTKR-325, MATCH-06.13). On a transfer, a part in the fee's
 * category already there is never resized or taken over: the main part alone takes the difference
 * (MATCH-06.12, MATCH-06.16).
 */
function addedAmounts(
  line: ParsedLine,
  original: RowAmounts,
  o: AddOptions,
): { amounts: Amounts; follows: boolean } {
  const side = sideOf(line)
  const fee = feeOf(line)
  const out = side === 'from'
  const sameCurrency = original[KEY[side]].currency === line.currency
  const stale =
    !out &&
    o.bankAmount &&
    sameCurrency &&
    fee.value !== 0 &&
    o.feeCategory !== null
      ? original.categories.find(
          (c) =>
            c.category_id === o.feeCategory &&
            !keptOn(original, c, o.farFee) &&
            !(shapedAsFee(c, line) && sameNumber(original[KEY[side]], movedOf(line))),
        )
      : undefined
  const row: RowAmounts =
    stale === undefined ? original : { ...original, ...withoutFeePart(original, stale, line) }
  const leg = row[KEY[side]]
  let amounts: Amounts = row
  let follows = false
  const follow =
    sameCurrency &&
    o.bankAmount &&
    twoAccounts(row) &&
    o.farBound !== true &&
    row[KEY[other(side)]].currency === line.currency
      ? priceOf(line)
      : null
  if (sameCurrency && o.bankAmount) {
    follows = follow !== null
    if (heldByBank(leg, line)) {
      // The row already holds one of the bank's amounts: nothing is scaled, and the fee splits off
      // as on a plain add (below); only a far side that follows the line takes its price.
      if (follow !== null) amounts = withOtherSide(row, side, follow)
    } else {
      const own = ownFeePart(row.categories, line)
      const answered =
        fee.value !== 0 &&
        o.feeCategory !== null &&
        !row.categories.some((c) => c.category_id === o.feeCategory)
      // On a transfer the fee part the other account's line wrote stays as it is (MATCH-06.16).
      const there = row.categories.some(
        (c) => c.category_id === o.feeCategory && keptOn(row, c, o.farFee),
      )
      amounts = there
        ? toMovedByMain(row, side, movedOf(line), follow)
        : own !== undefined
          ? // His own part holds the fee (MTKR-326): it stays the fee's, the others go to the price.
            withSideAmount(
              row,
              side,
              movedOf(line),
              out ? fee : moneyAmount(-fee.value, fee.scale, fee.currency),
              own.category_id,
              follow,
            )
          : out
            ? // The parts other than the fee's go to the price in proportion (MATCH-05.4), the fee
              // into its part. A fee of 0 never folds a part of Pavel's away.
              withSideAmount(
                row,
                side,
                movedOf(line),
                fee.value !== 0 ? fee : null,
                o.feeCategory,
                follow,
              )
            : // Money in: to what the parts other than the fee's hold once it splits off below (an
              // interest line's gross, else what arrived).
              withSideAmount(
                row,
                side,
                answered && lineFeeSlot(line) === 'tax' ? priceOf(line) : movedOf(line),
                null,
                o.feeCategory,
                follow,
              )
    }
  }
  const held = amounts[KEY[side]]
  if (
    o.splitFee !== false &&
    sameCurrency &&
    out &&
    fee.value !== 0 &&
    o.feeCategory !== null &&
    !amounts.categories.some((c) => c.category_id === o.feeCategory) &&
    !holdsOwnFee(amounts, line) &&
    (sameNumber(held, movedOf(line)) || sameNumber(held, priceOf(line)))
  ) {
    // Pavel typed what left the account (the fee splits off the main part) or the till's price
    // (the fee is added); a part of his that holds the fee already is its part (MTKR-326).
    amounts =
      withOutgoingFee(row, amounts, line, o.feeCategory) ??
      withSideAmount({ ...row, ...amounts }, side, movedOf(line), fee, o.feeCategory)
  }
  // Money in: the fee (an interest line's tax withheld) goes into a part of its own the same way,
  // shaped as the line's own transaction would hold it (MTKR-317); on a transfer of Pavel's, paid
  // on the far side (MTKR-327).
  const splitIn =
    !out && o.splitFee !== false && sameCurrency && o.feeCategory !== null
      ? withIncomingFee(row, amounts, line, o.feeCategory)
      : null
  if (splitIn !== null) amounts = splitIn
  // On a transfer each line's side ends at what moved on its account, its own fee included, whatever
  // fee part the other account's line or Pavel put there (MTKR-327): where no split above got it
  // there (a fee part there already, an interest line's tax, a far side below the fee, no answer
  // yet), the main part alone takes the difference on this side. A side that holds neither of the
  // bank's amounts is his, and stays.
  const moved = movedOf(line)
  if (
    o.splitFee !== false &&
    sameCurrency &&
    twoAccounts(row) &&
    fee.value !== 0 &&
    heldByBank(amounts[KEY[side]], line) &&
    !sameNumber(amounts[KEY[side]], moved)
  ) {
    amounts =
      withFeeFromMain(
        amounts,
        out
          ? { amount__from: moved, amount__to: amounts.amount__to }
          : { amount__from: amounts.amount__from, amount__to: moved },
        null,
        side,
      ) ?? amounts
  }
  // With the bank's amount the line's side always ends at what moved, its fee part at the fee: where
  // no split above got it there (no answer yet, an interest line's tax on a transfer, a side in
  // another currency, a fee part of the wrong size), the parts other than the fee's follow in
  // proportion, as before. On a transfer the other account's line's fee part stays (MATCH-06.16).
  const fixed =
    o.feeCategory === null ||
    !out ||
    fee.value === 0 ||
    amounts.categories.every(
      (c) =>
        c.category_id !== o.feeCategory ||
        sameNumber(c[KEY[side]], fee) ||
        keptOn(row, c, o.farFee),
    )
  if (sameCurrency && o.bankAmount && (!sameNumber(amounts[KEY[side]], movedOf(line)) || !fixed)) {
    amounts = withSideAmount(
      row,
      side,
      movedOf(line),
      out && fee.value !== 0 ? fee : null,
      o.feeCategory,
      follow,
    )
  }
  return { amounts, follows }
}

/**
 * The two legs of an own transfer the import paired, added to Pavel's transfer row as one
 * (design §8.5, 2026-12-01, R1): the out leg first, then the in leg over the row as the out leg
 * leaves it (`inTurn`), each changing only its own side (`addPatch`; each leg's far side is the
 * other leg's own, `farBound`). Both take the pair's
 * merchant guess and the bank options; only the out leg carries the note. `each[i]`: what
 * `legs[i]` wrote, and the row it was worked out over; `patch`: the one write. The review and the
 * commit both work it out here.
 */
export function pairOnto(
  row: Transaction,
  legs: readonly [{ line: ParsedLine; at: Date }, { line: ParsedLine; at: Date }],
  o: {
    merchant: ShortId | null
    feeCategory: ShortId | null
    bankAmount: boolean
    bankTime: boolean
    note: string | null
  },
): ReturnType<typeof inTurn> {
  return inTurn(
    row,
    {},
    legs.map(
      (leg, i) => (r: Transaction) =>
        addPatch(
          leg.line,
          r,
          addOptionsFor(leg.line, leg.at, { ...o, note: i === 0 ? o.note : null, farBound: true }),
        ),
    ),
  )
}

/**
 * What a line seen through a bridge brings to its row (design §7.2): what `addPatch` fills (a
 * foreign purchase side, the summary when there is none) without splitting the fee or taking a
 * merchant; a CSV line after its PDF brings its Started moment (`at`), while the time the PDF line
 * wrote (`recorded`, the row of the other source) still holds; and the summary gains what this
 * statement has that the earlier one lacked. The commit works it out again over the row as
 * another line of the same Import leaves it (`planCommit`).
 */
export function bridgePatch(
  line: ParsedLine,
  at: Date,
  recorded: ImportLine,
  t: Transaction,
  feeCategory: ShortId | null,
): TransactionUpdateInput {
  const patch = addPatch(line, t, {
    merchant: null,
    feeCategory,
    at: null,
    bankAmount: false,
    bankTime: false,
    splitFee: false,
  })
  const written = writtenOf(recorded)
  if (
    line.started !== null &&
    recorded.raw['parsed'] !== undefined &&
    (recorded.raw['parsed'] as { started?: unknown }).started === null &&
    written.transaction_at !== undefined &&
    written.transaction_at.local === t.transaction_at.local &&
    written.transaction_at.zone === t.transaction_at.zone &&
    !isSyntheticTime(at)
  ) {
    patch.transaction_at = momentAt(at, t.transaction_at.zone)
    patch.transaction_at_source = 'bank'
  }
  const summary = t.description__auto
  if (summary !== null) {
    const more = autoSummary(line)
    const added = Object.fromEntries(Object.entries(more).filter(([key]) => !(key in summary)))
    if (Object.keys(added).length > 0) patch.description__auto = { ...summary, ...added }
  }
  return patch
}

/**
 * A lone first leg made a transfer by the other account's line (design §8.5): the side it lacks
 * becomes the line's account and what moved there, its parts on that side in proportion.
 */
export function loneLegPatch(
  line: ParsedLine,
  account: ShortId,
  leg: Transaction,
): TransactionUpdateInput {
  const side: Side = leg.account_id__from === null ? 'from' : 'to'
  const own = other(side)
  const moved = movedOf(line)
  const amounts = inProportion(
    leg.categories.map((c) => c[KEY[own]]),
    moved,
  )
  return {
    [side === 'from' ? 'account_id__from' : 'account_id__to']: account,
    [KEY[side]]: moved,
    categories: leg.categories.map((c, i) => ({ ...c, [KEY[side]]: amounts[i]! })),
  }
}

/** The row as it would be with the patch: what the review previews. */
export function patched(row: Transaction, patch: TransactionUpdateInput | null): Transaction {
  return patch === null ? row : { ...row, ...patch }
}

/** What a write changes of Pavel's own row (`rowChange`); all false: nothing of his. */
export interface RowChange {
  /** A side's amount: the fee added as a part of its own, the bank's amount used. */
  total: boolean
  /** Only his parts, the total kept: the fee split off what he typed. */
  parts: boolean
  /**
   * Its day or its hour and minute, as the picker shows a change (a time from "now" taking the
   * bank's moment); and any new moment of a row that had only a date (time source `date`, stored
   * at noon), which gains a real time.
   */
  time: boolean
}

/**
 * What a write onto a row of Pavel's changes of his own row (call 5, confirmed by Pavel on
 * 2026-11-29), so the page says nothing of his changes only when nothing does. A side that takes
 * another currency is a foreign side the row lacked, filled in, not his amount changed; a typed
 * minute that only gains the bank's seconds, and the fields the row lacked, are not his either.
 */
export function rowChange(row: Transaction, patch: TransactionUpdateInput | null): RowChange {
  const after = patched(row, patch)
  const kept = (['amount__from', 'amount__to'] as const).filter(
    (k) => after[k].currency === row[k].currency,
  )
  const total = kept.some((k) => !sameNumber(after[k], row[k]))
  const same = (a: CategoryPart, b: CategoryPart) =>
    kept.every((k) => a[k].currency === b[k].currency && sameNumber(a[k], b[k]))
  const moved =
    after.categories.length !== row.categories.length ||
    after.categories.some((c) => {
      const before = row.categories.find((b) => b.category_id === c.category_id)
      return before === undefined || !same(c, before)
    })
  const [was, now] = [wallOf(row.transaction_at), wallOf(after.transaction_at)]
  // A row with a date only (source `date`) that takes any real time has its time changed, though
  // the minute may stay noon's.
  const dateOnly = row.transaction_at_source === 'date'
  const time =
    was.day !== now.day ||
    was.time !== now.time ||
    (dateOnly &&
      (after.transaction_at.local !== row.transaction_at.local ||
        after.transaction_at_source !== row.transaction_at_source))
  return { total, parts: !total && moved, time }
}

/**
 * Adds to one row worked out one after the other (design §8.5, 2026-12-01): each over the row as
 * `base` and the adds before it leave it, so none undoes what another set (each patch carries the
 * whole parts list). `each`: each add's own patch and the row it was worked out over, in the order
 * given; `patch`: `base` and every add together, what one write puts on the row. The caller
 * orders them: the side money leaves first, as a pair takes its out line's summary and moment.
 */
export function inTurn(
  row: Transaction,
  base: TransactionUpdateInput,
  adds: readonly ((row: Transaction) => TransactionUpdateInput)[],
): {
  patch: TransactionUpdateInput
  each: { patch: TransactionUpdateInput; before: Transaction }[]
} {
  let patch = base
  const each = adds.map((add) => {
    const before = patched(row, patch)
    const own = add(before)
    patch = { ...patch, ...own }
    return { patch: own, before }
  })
  return { patch, each }
}

/** A transaction made from a create proposal, as the review previews it. */
export function created(id: UUID, input: TransactionCreateInput): Transaction {
  const epoch = new Date(0)
  return {
    merchant_id: null,
    journey_id: null,
    description__user: null,
    description__auto: null,
    transaction_at_source: null,
    ...input,
    id,
    created_at_utc: epoch,
    updated_at_utc: epoch,
    deleted_at_utc: null,
  }
}

// ---------- what a recorded line wrote ----------

function isCategoryPart(v: unknown): v is CategoryPart {
  const p = v as Record<string, unknown> | null
  return (
    p !== null &&
    typeof p === 'object' &&
    (p.category_id === null || typeof p.category_id === 'string') &&
    isMoney(p.amount__from) &&
    isMoney(p.amount__to)
  )
}

function isMoney(v: unknown): v is MoneyAmount {
  if (typeof v !== 'object' || v === null) return false
  const m = v as Record<string, unknown>
  return (
    typeof m.value === 'number' &&
    Number.isSafeInteger(m.value) &&
    typeof m.scale === 'number' &&
    Number.isInteger(m.scale) &&
    m.scale >= 0 &&
    typeof m.currency === 'string' &&
    m.currency !== ''
  )
}

/**
 * What a recorded line wrote (`import_lines.written`), each field taken only when it has its
 * shape; a row with none wrote nothing to compare.
 */
export function writtenOf(row: ImportLine): WrittenFields {
  const w = row.written
  if (w === null || typeof w !== 'object') return {}
  const out: WrittenFields = {}
  if (isMoney(w.amount__from)) out.amount__from = w.amount__from
  if (isMoney(w.amount__to)) out.amount__to = w.amount__to
  const at = w.transaction_at as Record<string, unknown> | undefined
  if (at && typeof at.local === 'string' && typeof at.zone === 'string') {
    out.transaction_at = { local: at.local, zone: at.zone }
  }
  if (typeof w.merchant_id === 'string' || w.merchant_id === null) {
    out.merchant_id = w.merchant_id as ShortId | null
  }
  const part = w.fee_part as Record<string, unknown> | undefined
  if (
    part &&
    typeof part.category_id === 'string' &&
    isMoney(part.amount__from) &&
    isMoney(part.amount__to)
  ) {
    out.fee_part = {
      category_id: part.category_id as ShortId,
      amount__from: part.amount__from,
      amount__to: part.amount__to,
    }
  }
  if (typeof w.leg === 'string') out.leg = w.leg as ShortId
  if (typeof w.description__user === 'string') out.description__user = w.description__user
  if (typeof w.description_kept === 'string') out.description_kept = w.description_kept
  if (Array.isArray(w.categories) && w.categories.every(isCategoryPart)) {
    out.categories = w.categories as CategoryPart[]
  }
  if (Array.isArray(w.covers)) {
    const covers = w.covers.flatMap((c: unknown) => {
      const e = c as Record<string, unknown> | null
      if (e === null || typeof e !== 'object') return []
      if (typeof e.transaction_id !== 'string' || typeof e.leg !== 'string') return []
      return [
        {
          transaction_id: e.transaction_id as UUID,
          leg: e.leg as ShortId,
          written: writtenOf({ written: e.written } as ImportLine),
        },
      ]
    })
    if (covers.length > 0) out.covers = covers
  }
  return out
}

const sameMoney = (a: MoneyAmount, b: MoneyAmount) => a.currency === b.currency && sameNumber(a, b)

/**
 * Which of the fields a line wrote Pavel has edited since (design §9.4, §9.7): the amounts, the
 * fee part and the time; nothing else it wrote counts (a note, a receipt's item parts). An amount
 * that is the bank's for `line` (what moved, or the price without the fee) is no edit (design
 * §9.3). `amount`: an amount differs by more than the fee explains. Tag ids go through `resolve`
 * (the merge chain) before they are compared.
 */
export function editedSince(
  written: WrittenFields,
  t: Transaction,
  line: ParsedLine,
  resolve: (id: ShortId) => ShortId | null,
): { edited: boolean; amount: boolean } {
  let edited = false
  let amount = false
  for (const key of ['amount__from', 'amount__to'] as const) {
    const was = written[key]
    if (was === undefined || sameMoney(t[key], was) || heldByBank(t[key], line)) continue
    edited = true
    amount = true
  }
  if (written.fee_part) {
    const id = resolve(written.fee_part.category_id)
    // Defensive: a fee category deleted since resolves to none, which must never find the moved
    // part with no category (MTKR-291); no route is known where it changes the outcome.
    const now = id === null ? undefined : t.categories.find((c) => c.category_id === id)
    if (
      !now ||
      !sameMoney(now.amount__from, written.fee_part.amount__from) ||
      !sameMoney(now.amount__to, written.fee_part.amount__to)
    ) {
      edited = true // Pavel moved, resized or removed the fee part: the fee is his now
    }
  }
  if (
    written.transaction_at &&
    (written.transaction_at.local !== t.transaction_at.local ||
      written.transaction_at.zone !== t.transaction_at.zone)
  ) {
    edited = true
  }
  return { edited, amount }
}

/**
 * A pending row completed by its completed line (design §9.4): what moved and the fee part, the
 * other parts in proportion (a receipt's item parts too, §9.7), and the import's summary. With
 * `keepAmount` (Pavel's edited amount stays) only the summary. On a transfer the far side follows
 * only when the pending line wrote it and no line of the far account bounds it (`written`,
 * `farBound`, `followingSide`). The amounts: `rewritten`; `was`, the pending line's own fee and
 * what it moved (`recordedFeeOf`); `farFee`, as `AddOptions.farFee`.
 */
export function completePatch(
  line: ParsedLine,
  row: Transaction,
  feeCategory: ShortId | null,
  keepAmount: boolean,
  writtenFee: ShortId | null = null,
  written: WrittenFields = {},
  farBound = false,
  was: RecordedFee | null = null,
  farFee?: ShortId | null,
): TransactionUpdateInput {
  const patch: TransactionUpdateInput = { description__auto: autoSummary(line) }
  if (keepAmount) return patch
  const side = sideOf(line)
  if (row[KEY[side]].currency !== line.currency) return patch
  const follow = followingSide(row, side, line, written, farBound)
  const amounts = rewritten(line, row, feeCategory, writtenFee, follow, was, farFee)
  return { ...patch, ...amountsPatch(row, side, amounts, follow !== null) }
}

/**
 * A completion (`completePatch`) worked out again over `row`, the transfer as the far account's
 * line of the same Import leaves it (`inTurn`, MATCH-12.15, MATCH-12.16): that side bounded
 * (`farBound`), and a fee part there stays, whoever's it is (`farFee` left out), so the line's own
 * side alone ends at what moved. The fee part the pending line wrote is told on `read`, the row as
 * the review read it, so the far line's write never reads as Pavel's edit: that write may resize
 * the part in proportion (a part no longer in the fee answer's category, the far line completing at
 * another amount), and the part still follows the bank's fee. For a completion that changes the
 * amounts; one that keeps Pavel's (`keepAmount`) writes its summary alone wherever.
 */
export function completionOver(
  line: ParsedLine,
  row: Transaction,
  read: Transaction,
  pending: ImportLine,
  feeCategory: ShortId | null,
  resolve: (id: ShortId) => ShortId | null,
): TransactionUpdateInput {
  const written = writtenOf(pending)
  return completePatch(
    line,
    row,
    feeCategory,
    false,
    heldFeePart(written, read, line, resolve),
    written,
    true,
    recordedFeeOf(pending, line),
  )
}

/**
 * The amounts a completed line (`completePatch`) or a seen line whose fee changed
 * (`feeChangePatch`) sets on its row: the line's side at what moved and its fee in a part of its
 * own (design §9.3, §9.4).
 * - The fee part the line wrote, while the row holds it as written (`writtenFee`), keeps its own
 *   category (the one it was written in); with none written, the fee category's part.
 * - With none written, a part of Pavel's that is the fee's (`hisFeePart`, MTKR-326) stays the
 *   fee's: it takes the bank's fee, the others go to the price, and nothing is split beside it.
 * - On a transfer, with none written, the fee part the far account's line wrote (`farFee`) stays
 *   as it is: the main part alone takes the difference, and two fees are never folded into one
 *   part (MATCH-06.12, MATCH-06.16). A fee part of Pavel's own there, in the fee category or one
 *   that is the fee's (`hisFeePart`), follows the bank's fee of a line going out, as on any row of
 *   his. While whose a fee part is is not known (`farFee` left out), every one there stays.
 * - Money going out: the fee in the fee part, the other parts in proportion to the price; a fee of
 *   0 folds back only the part the line wrote, never one of Pavel's own.
 * - Money in (MTKR-325): the fee part the line wrote is taken out as the row held it before the
 *   fee (`withoutFeePart`), then the fee splits off as an add with the bank's amount does it
 *   (`addedAmounts`): shaped as the line's own transaction holds it, taken from the main part.
 */
function rewritten(
  line: ParsedLine,
  row: Transaction,
  feeCategory: ShortId | null,
  writtenFee: ShortId | null,
  follow: MoneyAmount | null,
  was: RecordedFee | null,
  farFee: ShortId | null | undefined,
): Amounts {
  const side = sideOf(line)
  const out = side === 'from'
  const fee = feeOf(line)
  const moved = movedOf(line)
  if (writtenFee === null) {
    const theirs =
      farFee === undefined || farFee === null || !twoAccounts(row)
        ? undefined
        : row.categories.find((c) => c.category_id === farFee)
    const found = fee.value === 0 ? undefined : hisFeePart(row, line, was)
    const his = found === theirs ? undefined : found
    const fees =
      feeCategory === null ? undefined : row.categories.find((c) => c.category_id === feeCategory)
    if (twoAccounts(row)) {
      if (farFee === undefined) {
        if (his !== undefined || fees !== undefined) return toMovedByMain(row, side, moved, follow)
      } else if (out) {
        // His own fee part follows the bank's fee, the other account's line's stays (MATCH-06.16).
        const mine = his ?? (fees !== theirs ? fees : undefined)
        if (mine !== undefined && fee.value !== 0) {
          const key = KEY[side]
          return aside(row, theirs, (without) =>
            withSideAmount(
              without,
              side,
              theirs === undefined ? moved : minus(moved, theirs[key]),
              fee,
              mine.category_id,
              follow,
            ),
          )
        }
        if (theirs !== undefined) return toMovedByMain(row, side, moved, follow)
      }
    } else if (his !== undefined) {
      return withSideAmount(row, side, moved, out ? fee : negated(fee), his.category_id, follow)
    }
  }
  if (out) {
    const feeId = fee.value === 0 ? writtenFee : (writtenFee ?? feeCategory)
    return withSideAmount(row, side, moved, fee, feeId, follow)
  }
  const part =
    writtenFee === null ? undefined : row.categories.find((c) => c.category_id === writtenFee)
  let base: RowAmounts = part === undefined ? row : { ...row, ...withoutFeePart(row, part, line) }
  if (follow !== null) base = { ...base, ...withOtherSide(base, side, follow) }
  return addedAmounts(line, base, {
    merchant: null,
    feeCategory: fee.value === 0 ? null : (writtenFee ?? feeCategory),
    at: null,
    bankAmount: true,
    bankTime: false,
    farBound: true,
    ...(farFee !== undefined ? { farFee } : {}),
  }).amounts
}

/**
 * The far side's new amount on a transfer when the line itself wrote that side (2026-12-01, R1
 * fix round 0): its record's `written` holds it, the row still holds it as written, in the line's
 * currency. It was derived from the line (what was sent, the price without the fee), and a derived
 * value follows its source. Null when it does not: a far side Pavel typed, or another line wrote,
 * stays as it is; so does one a line of the far account bounds (`farBound`: recorded on the row,
 * or adding to it in the same Import; 2026-12-01, R1 fix round 1), as it holds its own bank line.
 */
function followingSide(
  row: Transaction,
  side: Side,
  line: ParsedLine,
  written: WrittenFields,
  farBound: boolean,
): MoneyAmount | null {
  const otherKey = KEY[other(side)]
  const was = written[otherKey]
  const now = row[otherKey]
  if (farBound || !twoAccounts(row) || was === undefined) return null
  if (now.currency !== line.currency || !sameMoney(was, now)) return null
  return priceOf(line)
}

/**
 * A seen line whose fee changed (design §9.3): the new fee in the fee part, and the amount what
 * moved now (`rewritten`), while the fee part still holds what the line wrote; otherwise nothing.
 * With none written: a part of Pavel's that is the fee's (`hisFeePart`, MTKR-326) takes it; on a
 * transfer the far account's line's fee part stays and the main part takes the difference, while
 * his own follows the bank's fee (MATCH-06.16); else a new part in `feeCategory`, while the row has
 * none of it and the category is answered. Money going out or coming in alike (MTKR-325). `was`:
 * the fee the line had when it was recorded, and what it moved (`recordedFeeOf`); `farFee`, as
 * `AddOptions.farFee`.
 */
export function feeChangePatch(
  line: ParsedLine,
  row: Transaction,
  written: WrittenFields,
  feeCategory: ShortId | null,
  resolve: (id: ShortId) => ShortId | null,
  farBound = false,
  was: RecordedFee | null = null,
  farFee?: ShortId | null,
): TransactionUpdateInput | null {
  const side = sideOf(line)
  if (row[KEY[side]].currency !== line.currency) return null
  let writtenFee: ShortId | null = null
  if (written.fee_part) {
    writtenFee = heldFeePart(written, row, line, resolve)
    if (writtenFee === null) return null
  } else if (feeOf(line).value === 0 || hisFeePart(row, line, was) === undefined) {
    const there = feeCategory !== null && row.categories.some((c) => c.category_id === feeCategory)
    if (feeCategory === null || (there && !twoAccounts(row))) return null
  }
  const follow = followingSide(row, side, line, written, farBound)
  return amountsPatch(
    row,
    side,
    rewritten(line, row, feeCategory, writtenFee, follow, was, farFee),
    follow !== null,
  )
}

/**
 * The category of the fee part a recorded line wrote, while the row still holds it as written:
 * a part of that category (followed through merges) with the amounts written where the fee is (on
 * the line's side for money going out; on both sides for money in, whose fee taken on the way sits
 * on the paying side). Null when it wrote none, or when Pavel moved or changed it: the part is his
 * then.
 */
export function heldFeePart(
  written: WrittenFields,
  row: Transaction,
  line: ParsedLine,
  resolve: (id: ShortId) => ShortId | null,
): ShortId | null {
  const part = written.fee_part
  if (!part) return null
  const id = resolve(part.category_id)
  if (id === null) return null
  const keys =
    sideOf(line) === 'from'
      ? (['amount__from'] as const)
      : (['amount__from', 'amount__to'] as const)
  const now = row.categories.find((c) => c.category_id === id)
  return now !== undefined && keys.every((k) => sameMoney(now[k], part[k])) ? id : null
}

/**
 * The import's summary with Pavel's note from an edit he kept of the line he then added to his
 * row: a note the summary has already stays, the new one after it (design §6.4: an existing
 * summary is not overwritten).
 */
export function withNote(
  summary: Record<string, unknown> | null,
  note: string,
): Record<string, unknown> {
  const had = typeof summary?.note === 'string' && summary.note.trim() !== '' ? summary.note : null
  if (had === note || (had !== null && had.split('\n').includes(note))) return { ...summary }
  return { ...summary, note: had === null ? note : `${had}\n${note}` }
}
