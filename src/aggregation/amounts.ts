import { moneyToNumber, type MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { CategoryPart, Transaction } from '@/db/types'
import type { RateTable } from '@/money/rates'
import { happenedOn, transactionKind } from '@/transactions/rowModel'
import type { AmountRole, CountedAmount, CountedFlow, CountingOptions } from './types'

// How one split part a rule matched counts (budgets design §4.2, §4.4, §4.5):
// its role and sign, the side of it that counts, and that side converted.

/**
 * What counting needs beyond the transaction: the target currency, the income categories, the
 * rates. A part with no category (a transfer's, MTKR-291) is in no income category: the callers
 * here never ask `isIncomeCategory` about it.
 */
export interface AmountContext {
  currency: string
  isIncomeCategory(id: ShortId): boolean
  /** The rates to convert an amount that happened on `day`. */
  rateFor(day: string): RateTable
}

/**
 * The day that puts the transaction in a period (§4.5), 'YYYY-MM-DD': the
 * date it is accounted for (its date override) when it has one, or always
 * the day it happened. Civil dates at its place, never from a `_utc` instant.
 */
export function countingDate(t: Transaction, option: CountingOptions['date']): string {
  if (option === 'accounted' && t.date_override !== null) return t.date_override.local.slice(0, 10)
  return happenedOn(t)
}

type Role = { role: AmountRole; sign: 1 | -1 | 0 }

/** The part's role in a budget counting `flow`; null when it is not listed at all. */
function roleOf(
  t: Transaction,
  p: CategoryPart,
  flow: CountedFlow,
  intoAccounts: ReadonlySet<ShortId>,
  options: CountingOptions,
  ctx: AmountContext,
): Role | null {
  const kind = transactionKind(t)
  const inIncomeCategory = p.category_id !== null && ctx.isIncomeCategory(p.category_id)
  // An income's own refund switch wins over its category (§4.2); it means nothing elsewhere.
  const earnings = kind === 'income' && t.is_refund != null ? !t.is_refund : inIncomeCategory
  switch (flow) {
    case 'spending':
      if (kind === 'expense') return { role: 'expense', sign: 1 }
      if (kind === 'transfer') return null
      if (earnings) return { role: 'earnings_ignored', sign: 0 }
      return options.refunds === 'ignore'
        ? { role: 'refund_ignored', sign: 0 }
        : { role: 'refund', sign: -1 }
    case 'income':
      if (!earnings || kind === 'transfer') return null
      return kind === 'income' ? { role: 'earnings', sign: 1 } : { role: 'paid_back', sign: -1 }
    case 'transfers_in': {
      const fromInto = t.account_id__from !== null && intoAccounts.has(t.account_id__from)
      const toInto = t.account_id__to !== null && intoAccounts.has(t.account_id__to)
      if (kind === 'transfer') {
        if (toInto && !fromInto) return { role: 'transfer_in', sign: 1 }
        if (fromInto && !toInto) return { role: 'transfer_out', sign: -1 }
        return null
      }
      if (kind === 'expense') return fromInto ? { role: 'spent_from', sign: -1 } : null
      if (!toInto) return null
      // A refund gives back what spending from the accounts took (MTKR-123); only
      // earnings there are interest. `options.refunds` is a spending budget's.
      if (!earnings && !withheldFromEarnings(t, p, ctx)) return { role: 'refund_into', sign: 1 }
      return options.interest
        ? { role: 'interest', sign: 1 }
        : { role: 'interest_ignored', sign: 0 }
    }
    case 'nothing':
      return null
  }
}

/**
 * Whether part `p` of income `t` takes from what arrives (a negative part: the
 * tax withheld from interest, MATCH-07.4) while a part that adds is earnings:
 * it then goes with those earnings, never a refund of its own. Without the
 * income's switch only; with it every part follows the switch.
 */
function withheldFromEarnings(t: Transaction, p: CategoryPart, ctx: AmountContext): boolean {
  if (t.is_refund != null || p.amount__to.value >= 0) return false
  return t.categories.some(
    (q) =>
      q.amount__to.value >= 0 && q.category_id !== null && ctx.isIncomeCategory(q.category_id),
  )
}

/** Roles whose account side is the paying leg (`amount__from`); the rest are on the receiving one. */
const PAID_FROM_ACCOUNT: ReadonlySet<AmountRole> = new Set<AmountRole>([
  'expense',
  'spent_from',
  'transfer_out',
  'paid_back',
])

/** The side of the part that counts (§4.4). */
function countedSide(
  p: CategoryPart,
  role: AmountRole,
  side: CountingOptions['amount_side'],
  currency: string,
): MoneyAmount {
  const [account, price] = PAID_FROM_ACCOUNT.has(role)
    ? [p.amount__from, p.amount__to]
    : [p.amount__to, p.amount__from]
  if (side === 'account') return account
  if (side === 'price') return price
  return account.currency !== currency && price.currency === currency ? price : account
}

/**
 * How part `part` of `t` counts in a budget counting `flow` (§4.2): its role
 * and sign, the side that counts (§4.4) and that side × sign converted to
 * `ctx.currency` at the rate of the day it happened, never the override day
 * (0 when the sign is 0, null without a rate). `intoAccounts` are the
 * accounts of a `transfers_in` budget. Null when the part is not listed at
 * all (a transfer in a spending budget, anything in an envelope).
 */
export function countPart(
  t: Transaction,
  part: number,
  flow: CountedFlow,
  intoAccounts: ReadonlySet<ShortId>,
  options: CountingOptions,
  ctx: AmountContext,
): CountedAmount | null {
  const p = t.categories[part]
  if (p === undefined) throw new Error(`countPart: transaction ${t.id} has no part ${part}`)
  const found = roleOf(t, p, flow, intoAccounts, options, ctx)
  if (found === null) return null
  const { role, sign } = found
  const day = happenedOn(t)
  const amount = countedSide(p, role, options.amount_side, ctx.currency)
  return {
    transaction_id: t.id,
    part,
    counting_date: countingDate(t, options.date),
    happened_on: day,
    role,
    sign,
    amount,
    converted: sign === 0 ? 0 : converted(amount, sign, ctx.rateFor(day), ctx.currency),
  }
}

/** `amount` × `sign` in `currency` at `rates`; null without a rate. */
function converted(
  amount: MoneyAmount,
  sign: 1 | -1,
  rates: RateTable,
  currency: string,
): number | null {
  const value = rates.convert(moneyToNumber(amount), amount.currency, currency)
  return value === null ? null : value * sign
}
