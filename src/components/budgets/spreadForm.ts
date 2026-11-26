import { moneyAmount } from '@/db/MoneyAmount'
import type { CountedRow } from '@/budgets/engine'
import { spreadPlan } from '@/budgets/spread'
import type { BudgetView } from '@/budgets/engine'
import { formatMoney, usualDecimals } from '@/format/currency'

/** What the purchase costs in the budget's currency, unsigned; null without a rate for its day. */
export function spreadPurchase(row: CountedRow): number | null {
  return row.converted === null ? null : Math.abs(row.converted)
}

/**
 * The shares offered for `row`: this period's room first, the rest over as
 * few later periods as the limit allows (`spreadPlan`). The room is what is
 * available less what the other rows already use: `available − (by_end −
 * purchase)`; with no number for by the end, nothing else is taken as used.
 * Empty without a rate, a shown period or a limit.
 */
export function spreadPrefill(view: BudgetView, row: CountedRow): number[] {
  const purchase = spreadPurchase(row)
  const shown = view.shown
  const limit = shown?.settings.limit
  if (purchase === null || !shown || !limit) return []
  const decimals = usualDecimals(shown.settings.currency)
  const others = (shown.by_end.value ?? purchase) - purchase
  return spreadPlan(
    purchase,
    shown.ledger.available - others,
    limit.value / 10 ** limit.scale,
    decimals,
  )
}

/** Null when the shares add up to the purchase in minor units; else a message naming both sums. */
export function spreadError(
  amounts: readonly number[],
  purchase: number,
  decimals: number,
  currency: string,
  hideAmounts = false,
): string | null {
  const unit = 10 ** decimals
  const sum = amounts.reduce((total, a) => total + Math.round(a * unit), 0)
  const wanted = Math.round(purchase * unit)
  if (sum === wanted) return null
  const text = (minor: number) =>
    hideAmounts ? '•••' : formatMoney(moneyAmount(minor, decimals, currency))
  return `The shares add up to ${text(sum)}, not ${text(wanted)}.`
}

/** What the last share is while it follows the others: the purchase less them, exact in minor units. */
export function spreadRemainder(
  others: readonly number[],
  purchase: number,
  decimals: number,
): number {
  const unit = 10 ** decimals
  const used = others.reduce((total, a) => total + Math.round(a * unit), 0)
  return (Math.round(purchase * unit) - used) / unit
}
