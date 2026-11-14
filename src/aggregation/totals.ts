import { moneyAmount, moneyToNumber, sumMoney } from '@/db/MoneyAmount'
import { sumConverted } from '@/money/totals'
import type { CountedAmount, Total } from './types'

/**
 * The counted amounts together in `currency` (a budget's), as `sumConverted`
 * adds them; amounts listed but not counted (sign 0) are left out. All in
 * `currency`: their exact sum. Otherwise the converted sum, ≈, or a bound
 * (≥ / ≤) leaving out the currencies without a rate; no number at all when
 * the left-out amounts have both signs, or none of one currency converts.
 * Nothing counted: an exact zero.
 */
export function totalOf(amounts: readonly CountedAmount[], currency: string): Total {
  const counted = amounts.filter((a) => a.sign !== 0)
  if (counted.length === 0) {
    return { value: 0, exact: sumMoney([], currency), relation: '≈', missing_rates: [] }
  }
  const view = sumConverted(
    counted.map((a) => ({
      amount: moneyAmount(a.amount.value * a.sign, a.amount.scale, a.amount.currency),
      inBase: a.converted,
    })),
    currency,
  )
  if (view.native !== null && view.native.currency === currency) {
    return {
      value: moneyToNumber(view.native),
      exact: view.native,
      relation: '≈',
      missing_rates: [],
    }
  }
  return {
    value: view.base?.value ?? null,
    exact: null,
    relation: view.relation,
    missing_rates: view.missingRates,
  }
}
