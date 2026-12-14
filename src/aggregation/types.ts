import type { MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { UUID } from '@/db/uuid'
import type { Relation } from '@/money/totals'

// What the aggregation module (reports' first slice, budgets design §13) works
// with: rules, counting options and the amounts and totals they give. Budgets
// build on it (src/budgets/); reports will too.

/**
 * Which transactions a rule counts (design §4.1): a tree of any depth.
 * `everything` is "Any transaction". An `all` or `any` block with no children
 * matches nothing, so an empty rule counts nothing. `negated` makes a
 * condition "not …". Conditions name ids, never names.
 */
export type RuleNode =
  | { type: 'everything' }
  // A tag of any kind with its sub-tags. A category looks at each split part;
  // every other kind looks at the whole transaction (§4.3).
  | { type: 'tag'; id: ShortId; negated: boolean }
  // A leg on the account, either side.
  | { type: 'account'; id: ShortId; negated: boolean }
  // Another budget's rule as written, the version in effect on the same date
  // (§4.1); never what is left of that budget after keep-outs.
  | { type: 'budget'; id: ShortId; negated: boolean }
  | { type: 'all' | 'any'; negated: boolean; children: RuleNode[] }

/** What a budget counts (design §4.2). */
export type CountedFlow =
  | 'spending' // expenses; income outside income categories is a refund and subtracts
  | 'income' // income in income categories; spending in them subtracts
  | 'transfers_in' // transfers into chosen accounts, minus transfers out of them
  | 'nothing' // an envelope: no transactions, only moves and carry-over

/** How a rule's matches are counted (design §4.4–§4.6); the defaults are the first values. */
export interface CountingOptions {
  date: 'accounted' | 'happened' // the counting date: the date override when there is one, or always the day it happened
  refunds: 'subtract' | 'ignore' // spending: whether refunds take from the total or are left out
  later_dated: boolean // rows dated after today count as booked for later (true), or only up to today shows
  amount_side: 'auto' | 'account' | 'price' // auto: the side already in the target currency, else the account side
  interest: boolean // transfers_in: income paid straight into the accounts counts too (false)
}

/**
 * Why one amount is listed on a budget, and how it counts. `sign` is +1 when
 * it counts toward the limit (spending in a spending budget, a refund into a
 * savings budget's account), −1 when it takes from it (a refund in a spending
 * budget), 0 when it is listed but not counted (earnings in a spending budget,
 * a refund with refunds ignored).
 */
export type AmountRole =
  | 'expense' // spending: money from an account to the world
  | 'refund' // spending: income outside income categories (§4.2)
  | 'earnings_ignored' // spending: income in an income category, listed as "earnings, not counted"
  | 'refund_ignored' // spending, refunds ignored
  | 'earnings' // income: income in an income category
  | 'paid_back' // income: spending in an income category (a salary paid back)
  | 'transfer_in' // transfers_in: from another account into one of the accounts
  | 'transfer_out' // transfers_in: from one of the accounts to another account
  | 'spent_from' // transfers_in: spending straight from one of the accounts
  | 'refund_into' // transfers_in: a refund (income that is not earnings) into one of the accounts; adds back
  | 'interest' // transfers_in: earnings straight into one of the accounts, with `interest` on
  | 'interest_ignored' // transfers_in: the same with `interest` off

/** One amount a rule counts: a split part (a transaction forced in counts every part, §4.7). */
export interface CountedAmount {
  transaction_id: UUID
  part: number // index into the transaction's `categories`
  counting_date: string // 'YYYY-MM-DD': the period it falls in (§4.5)
  happened_on: string // 'YYYY-MM-DD': the rate date, never the override (§4.4)
  role: AmountRole
  sign: 1 | -1 | 0
  amount: MoneyAmount // the side that counts (§4.4), unsigned as stored
  converted: number | null // amount × sign in the target currency at happened_on's rate; null = no rate
}

/**
 * A sum in one target currency (a budget's). `exact` is the exact sum when
 * every amount already was in that currency; otherwise `value` is converted,
 * an approximation, or a bound (≥ / ≤) leaving out `missing_rates`. `value`
 * is null when no bound can be given (amounts of both signs, or all of them in
 * one currency, could not be converted): the gauge names `missing_rates`
 * instead of a number.
 */
export interface Total {
  value: number | null
  exact: MoneyAmount | null
  relation: Relation
  missing_rates: string[]
}
