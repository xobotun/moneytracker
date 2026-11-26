import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import { countPart, type AmountContext } from '@/aggregation/amounts'
import { RateTable } from '@/money/rates'
import type { BudgetSettings } from './types'

/**
 * Whether a budget with `settings` lists any part of `t` by its kind of
 * counting (§4.2), whatever its rule: what forcing `t` in can count (§4.7;
 * the engine drops a forced-in part its flow does not list). A transfer in a
 * spending budget, anything in an envelope: no. Rates do not matter here.
 */
export function countsAnyPart(
  t: Transaction,
  settings: BudgetSettings,
  isIncomeCategory: (id: ShortId) => boolean,
): boolean {
  const ctx: AmountContext = {
    currency: settings.currency,
    isIncomeCategory,
    rateFor: () => RateTable.empty,
  }
  const into = new Set(settings.into_accounts)
  return t.categories.some(
    (_, part) => countPart(t, part, settings.flow, into, settings.options, ctx) !== null,
  )
}

/** Why a budget counting `flow` can never count a transaction it lists no part of. */
export const UNCOUNTABLE: Record<BudgetSettings['flow'], string> = {
  spending: 'it counts spending and refunds, and this is neither.',
  income: 'it counts income in income categories, and this is not.',
  transfers_in: 'it counts money moved into its accounts, and this does not touch them.',
  nothing: 'it is an envelope, which counts no transactions.',
}
