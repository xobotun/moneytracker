// What each Revolut line becomes as a proposed transaction, and what it still lacks (design
// §11.1, §9.2). Pure: the review hands in the line's account, its moment, the guesses and the
// answers asked so far.

import { moneyAmount, sumMoney, zeroMoney, type MoneyAmount } from '../db/MoneyAmount'
import { momentAt, momentFromWallSeconds, wallOf } from '../db/LocalMoment'
import type { ShortId } from '../db/shortId'
import type { CategoryPart } from '../db/types'
import type { TransactionCreateInput } from '../db/repositories/TransactionsRepository'
import { autoSummary } from './autoSummary'
import type { FeePart, Guess, Missing, ParsedLine } from './types'

export type PlanUnit =
  | { kind: 'single'; line: ParsedLine; account_id: ShortId; at: Date; timed: boolean }
  | {
      kind: 'pair'
      out: ParsedLine
      in: ParsedLine
      from: ShortId
      to: ShortId
      at: Date
      timed: boolean
    }

export interface PlanContext {
  fee: ShortId | null
  tax: ShortId | null
  cash: Readonly<Record<string, ShortId>>
  zone: string
  /** Units of `to` for one `from` on that day; null when no rate is known. */
  rateOn(day: string, from: string, to: string): number | null
  /** The currency of an account of the app; null only when unknown, taken as the line's own (a transfer to an account in another currency is converted). */
  currencyOf(account: ShortId): string | null
}

/** A part that waits for a category: `slot` says which answer it needs, and the amounts are its own. */
export interface WaitingPart {
  slot: 'category' | 'fee' | 'tax'
  from: MoneyAmount
  to: MoneyAmount
}

/**
 * A line's own transaction as planned. `fees`: its fee and interest-fee parts with their amounts,
 * answered or not, which a kept edit is checked against (MTKR-312).
 */
export type Planned =
  | { input: TransactionCreateInput; missing: []; waiting: []; fees: FeePart[] }
  | {
      input: TransactionCreateInput | null
      missing: Missing[]
      waiting: WaitingPart[]
      fees: FeePart[]
    }

type Slot = WaitingPart['slot']
type PartSpec = WaitingPart

const negate = (m: MoneyAmount): MoneyAmount => moneyAmount(-m.value, m.scale, m.currency)
const abs = (m: MoneyAmount): MoneyAmount => (m.value < 0 ? negate(m) : m)
const plus = (a: MoneyAmount, b: MoneyAmount): MoneyAmount => sumMoney([a, b], a.currency)
const minus = (a: MoneyAmount, b: MoneyAmount): MoneyAmount => plus(a, negate(b))

/** CSV: Amount − Fee (the fee is charged on top); a PDF or savings line: its amount, which already is the account side. */
export function accountSide(line: ParsedLine): MoneyAmount {
  // A CSV line linked to its PDF's extras still carries the CSV's own columns.
  return line.source === 'revolut-csv' ? minus(line.amount, line.fee) : line.amount
}

/**
 * The fee of a line, as a positive amount in the account's currency: a CSV line's Fee, else a PDF
 * line's `pdf.fee` (its `fee` is 0, the amount being the account side already). Matching and the
 * review read the fee here, never `ParsedLine.fee` alone.
 */
export function feeOf(line: ParsedLine): MoneyAmount {
  if (line.fee.value !== 0) return abs(line.fee)
  const f = line.pdf?.fee
  return f && f.currency === line.currency ? abs(f) : zeroMoney(line.currency, line.fee.scale)
}

/** Each category once: parts of the same category add up. */
function eachOnce(parts: readonly CategoryPart[]): CategoryPart[] {
  const merged: CategoryPart[] = []
  for (const part of parts) {
    const i = merged.findIndex((m) => m.category_id === part.category_id)
    const same = merged[i]
    if (same) {
      merged[i] = {
        category_id: same.category_id,
        amount__from: plus(same.amount__from, part.amount__from),
        amount__to: plus(same.amount__to, part.amount__to),
      }
    } else merged.push(part)
  }
  return merged
}

/**
 * A timed unit's bank moment in the zone. One with no time of day (`hasTimeOfDay`), stamped `date`
 * by `planTransaction`: a CSV line booked at 00:00 UTC keeps that booking moment, so it stays where
 * the bank's balances put it, before the day's other lines; a line with a date only, noon of it.
 */
function momentOf(unit: PlanUnit, ctx: PlanContext) {
  const first = unit.kind === 'single' ? unit.line : unit.out
  if (unit.timed || first.started !== null) return momentAt(unit.at, ctx.zone)
  const day =
    first.date ?? first.completed?.slice(0, 10) ?? wallOf(momentAt(unit.at, ctx.zone)).day
  return momentFromWallSeconds(day, '12:00:00', ctx.zone)
}

interface Shape {
  from: ShortId | null
  to: ShortId | null
  total_from: MoneyAmount
  total_to: MoneyAmount
  parts: PartSpec[]
}

/**
 * The amount of a transfer's far side: `m` in the other account's currency at the day's rate.
 * With no rate it is 0 there and `rate` is asked for: Pavel types the amount (design §9.2).
 */
function farSide(
  m: MoneyAmount,
  other: ShortId,
  day: string,
  ctx: PlanContext,
  missing: Missing[],
): MoneyAmount {
  const cur = ctx.currencyOf(other)
  if (cur === null || cur === m.currency) return m
  const rate = ctx.rateOn(day, m.currency, cur)
  if (rate === null) {
    if (!missing.includes('rate')) missing.push('rate')
    return moneyAmount(0, m.scale, cur)
  }
  return moneyAmount(Math.round(m.value * rate), m.scale, cur)
}

function zeroLike(m: MoneyAmount): MoneyAmount {
  return zeroMoney(m.currency, m.scale)
}

/** Fee part of a line that pays out: the purchase part and the fee part, on both sides. */
function expenseParts(
  accountOut: MoneyAmount,
  fee: MoneyAmount,
  farTotal: MoneyAmount,
  main: Slot,
): PartSpec[] {
  const mainFrom = minus(accountOut, fee)
  if (fee.value === 0) return [{ slot: main, from: accountOut, to: farTotal }]
  const sameCurrency = farTotal.currency === accountOut.currency
  return [
    { slot: main, from: mainFrom, to: sameCurrency ? mainFrom : farTotal },
    { slot: 'fee', from: fee, to: sameCurrency ? fee : zeroLike(farTotal) },
  ]
}

function shapeSingle(
  line: ParsedLine,
  account: ShortId,
  guess: Omit<Guess, 'zone'>,
  ctx: PlanContext,
  day: string,
  missing: Missing[],
): Shape | null {
  const side = accountSide(line)
  const fee = feeOf(line)
  // A purchase in the account's own currency adds nothing (and would break the sides' sums).
  const foreign = line.pdf?.purchase
  const purchase = foreign && foreign.currency !== line.currency ? abs(foreign) : null
  const other = guess.other_account.value
  const outgoing = side.value < 0 || (side.value === 0 && line.kind === 'charge')
  const mag = abs(side)

  if (line.kind === 'charge') {
    return {
      from: account,
      to: null,
      total_from: mag,
      total_to: mag,
      parts: [{ slot: 'fee', from: mag, to: mag }],
    }
  }

  if (line.kind === 'atm') {
    const cashCurrency = purchase?.currency ?? line.currency
    const cash = ctx.cash[cashCurrency]
    if (cash === undefined) {
      missing.push('cash_account')
      return null
    }
    const arrives = purchase ?? minus(mag, fee)
    return {
      from: account,
      to: cash,
      total_from: mag,
      total_to: arrives,
      parts: [
        { slot: 'category', from: minus(mag, fee), to: arrives },
        ...(fee.value === 0 ? [] : [{ slot: 'fee' as Slot, from: fee, to: zeroLike(arrives) }]),
      ],
    }
  }

  if (line.kind === 'interest' && !outgoing) {
    const gross = plus(side, fee)
    return {
      from: null,
      to: account,
      total_from: side,
      total_to: side,
      parts: [
        { slot: 'category', from: gross, to: gross },
        ...(fee.value === 0 ? [] : [{ slot: 'tax' as Slot, from: negate(fee), to: negate(fee) }]),
      ],
    }
  }

  if (outgoing) {
    if (other !== null) {
      const sent = minus(mag, fee)
      const far = farSide(sent, other, day, ctx, missing)
      return {
        from: account,
        to: other,
        total_from: mag,
        total_to: far,
        parts: [
          { slot: 'category', from: sent, to: far },
          ...(fee.value === 0 ? [] : [{ slot: 'fee' as Slot, from: fee, to: zeroLike(far) }]),
        ],
      }
    }
    const far = purchase ?? mag
    return {
      from: account,
      to: null,
      total_from: mag,
      total_to: far,
      parts: expenseParts(mag, fee, far, 'category'),
    }
  }

  // Money in: the paying side is Amount (the account side plus a fee taken on the way).
  const paid = purchase ?? plus(side, fee)
  let payingTotal = paid
  if (other !== null) {
    payingTotal = farSide(paid, other, day, ctx, missing)
  }
  const feeOnPaying = payingTotal.currency === paid.currency ? fee : zeroLike(payingTotal)
  const mainFrom = fee.value === 0 ? payingTotal : minus(payingTotal, feeOnPaying)
  return {
    from: other,
    to: account,
    total_from: payingTotal,
    total_to: side,
    parts: [
      { slot: 'category', from: mainFrom, to: side },
      ...(fee.value === 0 ? [] : [{ slot: 'fee' as Slot, from: feeOnPaying, to: zeroLike(side) }]),
    ],
  }
}

function shapePair(unit: Extract<PlanUnit, { kind: 'pair' }>): Shape {
  const out = abs(accountSide(unit.out))
  const into = abs(accountSide(unit.in))
  const fee = feeOf(unit.out)
  return {
    from: unit.from,
    to: unit.to,
    total_from: out,
    total_to: into,
    parts: [
      { slot: 'category', from: minus(out, fee), to: into },
      ...(fee.value === 0 ? [] : [{ slot: 'fee' as Slot, from: fee, to: zeroLike(into) }]),
    ],
  }
}

export function planTransaction(
  unit: PlanUnit,
  guess: Omit<Guess, 'zone'>,
  ctx: PlanContext,
): Planned {
  const missing: Missing[] = []
  const at = momentOf(unit, ctx)
  const day = wallOf(at).day
  const line = unit.kind === 'single' ? unit.line : unit.out
  const shape =
    unit.kind === 'single'
      ? shapeSingle(unit.line, unit.account_id, guess, ctx, day, missing)
      : shapePair(unit)
  if (shape === null) return { input: null, missing, waiting: [], fees: [] }
  const fees = shape.parts.flatMap((p): FeePart[] =>
    p.slot === 'category' ? [] : [{ slot: p.slot, from: p.from, to: p.to }],
  )

  const ids: Record<Slot, ShortId | null> = {
    category: guess.category?.value ?? null,
    fee: ctx.fee,
    tax: ctx.tax,
  }
  const askedFor: Record<Slot, Missing> = {
    category: 'category',
    fee: 'fee_category',
    tax: 'tax_category',
  }
  const categories: CategoryPart[] = []
  const waiting: PartSpec[] = []
  for (const part of shape.parts) {
    const id = ids[part.slot]
    if (id === null) {
      waiting.push(part)
      if (!missing.includes(askedFor[part.slot])) missing.push(askedFor[part.slot])
    } else {
      categories.push({ category_id: id, amount__from: part.from, amount__to: part.to })
    }
  }

  const input: TransactionCreateInput = {
    account_id__from: shape.from,
    account_id__to: shape.to,
    amount__from: shape.total_from,
    amount__to: shape.total_to,
    transaction_at: at,
    transaction_at_source: unit.timed ? 'bank' : 'date',
    date_override: null,
    tags: [],
    categories: eachOnce(categories),
    merchant_id: guess.merchant.value,
    location_lat: null,
    location_lon: null,
    location_id: null,
    journey_id: null,
    description__user: null,
    description__auto: autoSummary(line),
  }
  if (waiting.length === 0 && missing.length === 0)
    return { input, missing: [], waiting: [], fees }
  return { input, missing, waiting, fees }
}

/**
 * The input with the main category the guess lacked given to "To sort" (design §9.5), each part
 * with its own amounts (`waiting`, from `planTransaction`); null while an account or the far
 * side's rate is missing. "To sort" never takes a fee or interest-fee part waiting on its
 * question (MTKR-312, STAGE-08.17): such a part is left out, so the input does not add up while
 * it waits, and the line is not imported until it is answered. Given no main part waiting for an
 * input that still lacks a category (it was edited), it gets one part with what its parts and the
 * waiting fee parts leave over.
 */
export function withToSort(
  input: TransactionCreateInput | null,
  missing: readonly Missing[],
  toSort: ShortId,
  waiting: readonly WaitingPart[] = [],
): TransactionCreateInput | null {
  if (
    input === null ||
    missing.includes('account') ||
    missing.includes('cash_account') ||
    missing.includes('rate')
  ) {
    return null
  }
  if (!missing.includes('category')) return input
  const mains = waiting.filter((p) => p.slot === 'category')
  const fees = waiting.filter((p) => p.slot !== 'category')
  let added: CategoryPart[]
  if (mains.length > 0) {
    added = mains.map((p) => ({ category_id: toSort, amount__from: p.from, amount__to: p.to }))
  } else {
    const left = (side: 'amount__from' | 'amount__to'): MoneyAmount => {
      const taken = [
        ...input.categories.map((c) => c[side]),
        ...fees.map((f) => (side === 'amount__from' ? f.from : f.to)),
      ]
      return minus(
        input[side],
        taken.length === 0 ? zeroLike(input[side]) : sumMoney(taken, input[side].currency),
      )
    }
    added = [
      { category_id: toSort, amount__from: left('amount__from'), amount__to: left('amount__to') },
    ]
  }
  // Each category once: parts for the same category merge.
  return { ...input, categories: eachOnce([...input.categories, ...added]) }
}
