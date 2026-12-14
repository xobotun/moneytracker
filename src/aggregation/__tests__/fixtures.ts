import { localMoment } from '@/db/LocalMoment'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { asShortId } from '@/db/shortId'
import type { AppliedRate, CategoryPart, Transaction } from '@/db/types'
import { asUuid } from '@/db/uuid'
import { RateTable } from '@/money/rates'
import type { AmountContext } from '../amounts'
import type { CountedAmount, CountingOptions, RuleNode } from '../types'

// Builders for aggregation tests (and the budgets engine's). Ids are plain
// strings here, cast to their branded types.

export const id = asShortId

const AT = new Date('2025-11-01T00:00:00.000Z')

/** The day the default transaction happened. */
export const D = '2025-11-10'

/** `n` whole units at scale 2. */
export const eur = (n: number): MoneyAmount => moneyAmount(Math.round(n * 100), 2, 'EUR')
export const gel = (n: number): MoneyAmount => moneyAmount(Math.round(n * 100), 2, 'GEL')

/** A category part of `cents` (at scale 2) on the paying side and `toCents` on the receiving one. */
export function part(
  category: string,
  cents: number,
  cur = 'EUR',
  toCents = cents,
  toCur = cur,
): CategoryPart {
  return {
    category_id: id(category),
    amount__from: moneyAmount(cents, 2, cur),
    amount__to: moneyAmount(toCents, 2, toCur),
  }
}

let serial = 0

/** An expense of 10.00 EUR from 'card' on 10 Nov 2025 in Berlin, one part Groceries; each with its own id. */
export function tx(over: Partial<Transaction> = {}): Transaction {
  serial += 1
  return {
    id: asUuid(`tx-${serial}`),
    account_id__from: id('card'),
    account_id__to: null,
    amount__from: eur(10),
    amount__to: eur(10),
    transaction_at: localMoment('2025-11-10T12:00:00.000+01:00', 'Europe/Berlin'),
    transaction_at_source: null,
    date_override: null,
    tags: [],
    categories: [part('Groceries', 1000)],
    merchant_id: null,
    location_lat: null,
    location_lon: null,
    location_id: null,
    journey_id: null,
    description__user: null,
    description__auto: null,
    created_at_utc: AT,
    updated_at_utc: AT,
    deleted_at_utc: null,
    ...over,
  }
}

/** An income of `cents` EUR into `account`, in `category`. */
export function income(account: string, category: string, cents: number): Transaction {
  return tx({
    account_id__from: null,
    account_id__to: id(account),
    amount__from: moneyAmount(cents, 2, 'EUR'),
    amount__to: moneyAmount(cents, 2, 'EUR'),
    categories: [part(category, cents)],
  })
}

/** A transfer of `cents` EUR from one account to another. */
export function transfer(from: string, to: string, cents: number): Transaction {
  return tx({
    account_id__from: id(from),
    account_id__to: id(to),
    amount__from: moneyAmount(cents, 2, 'EUR'),
    amount__to: moneyAmount(cents, 2, 'EUR'),
    categories: [part('Transfers', cents)],
  })
}

/** ₸12,500 from 'kaspi' for ₾65.00, in Groceries. */
export function kaspiForGel(): Transaction {
  return tx({
    account_id__from: id('kaspi'),
    amount__from: moneyAmount(1250000, 2, 'KZT'),
    amount__to: gel(65),
    categories: [part('Groceries', 1250000, 'KZT', 6500, 'GEL')],
  })
}

export function applied(date: string, a: string, b: string, rate: number): AppliedRate {
  return {
    id: asUuid(`${date}-${a}-${b}`),
    date,
    currency_a: a,
    currency_b: b,
    rate,
    provider: 'test',
    via: null,
    reference_date: date,
    created_at_utc: AT,
    updated_at_utc: AT,
    deleted_at_utc: null,
  }
}

/** Each day's rate table from that day's rows only; a day not listed has no rates. */
export function tables(byDay: Record<string, AppliedRate[]>): (day: string) => RateTable {
  return (day) => RateTable.fromApplied(byDay[day] ?? [])
}

export function tagRule(tagId: string, negated = false): RuleNode {
  return { type: 'tag', id: id(tagId), negated }
}

export function accountRule(accountId: string): RuleNode {
  return { type: 'account', id: id(accountId), negated: false }
}

export function all(children: RuleNode[]): RuleNode {
  return { type: 'all', negated: false, children }
}

export function any(children: RuleNode[]): RuleNode {
  return { type: 'any', negated: false, children }
}

/** A counted amount of `value` whole units; `converted` defaults to value × sign. */
export function amt(
  value: number,
  currency: string,
  sign: 1 | -1 | 0,
  converted: number | null = value * sign,
): CountedAmount {
  return {
    transaction_id: asUuid('amt'),
    part: 0,
    counting_date: D,
    happened_on: D,
    role: sign === 1 ? 'expense' : sign === -1 ? 'refund' : 'refund_ignored',
    sign,
    amount: moneyAmount(Math.round(value * 100), 2, currency),
    converted,
  }
}

/** The counting options' defaults. */
export const OPTIONS: CountingOptions = {
  date: 'accounted',
  refunds: 'subtract',
  later_dated: true,
  amount_side: 'auto',
  interest: false,
}

/** The categories counted as income categories. */
export const INCOME: ReadonlySet<string> = new Set(['Salary', 'Interest'])

// 1 EUR = 3 GEL = 520 KZT, every day.
const FIXED = RateTable.fromApplied([applied(D, 'EUR', 'GEL', 3), applied(D, 'EUR', 'KZT', 520)])

function amountContext(currency: string): AmountContext {
  return { currency, isIncomeCategory: (c) => INCOME.has(c), rateFor: () => FIXED }
}

export const EUR_CTX = amountContext('EUR')
export const GEL_CTX = amountContext('GEL')
