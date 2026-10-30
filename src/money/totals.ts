import { moneyToNumber, sumMoney, type MoneyAmount } from '@/db/MoneyAmount'
import type { RateTable } from './rates'

/** An approximate amount, converted at an exchange rate: for display only. */
export interface Converted {
  value: number
  currency: string
}

/**
 * How a base-currency amount relates to the true total: equal but for the
 * rates (≈), or a bound when some balances could not be converted and were
 * left out — all of them ≥ 0 make the rest a lower bound (≥), all ≤ 0 an
 * upper one (≤).
 */
export type Relation = '≈' | '≥' | '≤'

/** What to show for a balance: the native amount and/or the base-currency one. */
export interface BalanceView {
  /** The exact amount in its own currency; null for a total over mixed currencies. */
  native: MoneyAmount | null
  /** In the base currency; null when `native` already is in it, or nothing can be said. */
  base: Converted | null
  relation: Relation
  /** Currencies that could not be converted to the base one. */
  missingRates: string[]
}

function inBase(amount: MoneyAmount, baseCurrency: string, rates: RateTable): BalanceView {
  const view = { native: amount, base: null, relation: '≈' as const, missingRates: [] }
  if (amount.currency === baseCurrency) return view
  const value = rates.convert(moneyToNumber(amount), amount.currency, baseCurrency)
  return value === null
    ? { ...view, missingRates: [amount.currency] }
    : { ...view, base: { value, currency: baseCurrency } }
}

/**
 * An account's balance (as the accounts store's `shownBalance` gives it):
 * the amount, plus ≈ the base currency when it is in another.
 */
export function balanceView(
  balance: MoneyAmount,
  baseCurrency: string,
  rates: RateTable,
): BalanceView {
  return inBase(balance, baseCurrency, rates)
}

/**
 * Balances together (a group's accounts, or the whole page's). All in one
 * currency: their exact sum, plus ≈ the base currency when it is another.
 * Mixed currencies: only the base currency — ≈ the total, or, when some
 * currencies have no rate, the rest as a bound (≥ / ≤, see Relation) naming
 * those currencies; no amount at all when the left-out balances have both
 * signs. No balances: null.
 */
export function totalView(
  balances: readonly MoneyAmount[],
  baseCurrency: string,
  rates: RateTable,
): BalanceView | null {
  if (balances.length === 0) return null
  return sumConverted(
    balances.map((amount) => ({
      amount,
      inBase: rates.convert(moneyToNumber(amount), amount.currency, baseCurrency),
    })),
    baseCurrency,
  )
}

/**
 * Amounts together, each with its value in the base currency (null when it has
 * no rate). One currency throughout and all of it converted (or already in the
 * base currency): the exact sum, plus ≈ the base amount when it is another.
 * Otherwise only the base currency — ≈ the total, or, when some amounts have
 * no rate, the rest as a bound (≥ / ≤, see Relation) naming those currencies;
 * no amount at all when the left-out ones have both signs.
 */
export function sumConverted(
  entries: readonly { amount: MoneyAmount; inBase: number | null }[],
  baseCurrency: string,
): BalanceView {
  const currencies = [...new Set(entries.map((e) => e.amount.currency))]
  const missing = [
    ...new Set(entries.filter((e) => e.inBase === null).map((e) => e.amount.currency)),
  ]
  if (currencies.length === 1) {
    const currency = currencies[0]!
    const native = sumMoney(
      entries.map((e) => e.amount),
      currency,
    )
    if (currency === baseCurrency) return { native, base: null, relation: '≈', missingRates: [] }
    if (missing.length === 0) {
      const value = entries.reduce((sum, e) => sum + e.inBase!, 0)
      return { native, base: { value, currency: baseCurrency }, relation: '≈', missingRates: [] }
    }
    if (missing.length === 1 && entries.every((e) => e.inBase === null)) {
      return { native, base: null, relation: '≈', missingRates: missing }
    }
  }
  let total = 0
  let leftOutPositive = false
  let leftOutNegative = false
  for (const e of entries) {
    if (e.inBase !== null) {
      total += e.inBase
      continue
    }
    if (e.amount.value > 0) leftOutPositive = true
    if (e.amount.value < 0) leftOutNegative = true
  }
  if (leftOutPositive && leftOutNegative) {
    return { native: null, base: null, relation: '≈', missingRates: missing }
  }
  const relation: Relation = leftOutPositive ? '≥' : leftOutNegative ? '≤' : '≈'
  return {
    native: null,
    base: { value: total, currency: baseCurrency },
    relation,
    missingRates: missing,
  }
}
