import { describe, expect, it } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import { asUuid } from '@/db/uuid'
import type { BudgetView, CountedRow } from '@/budgets/engine'
import { EUR, periodView } from '@/budgets/__tests__/fixtures'
import { spreadError, spreadRemainder, spreadPrefill, spreadPurchase } from '../spreadForm'

const row = (converted: number | null): CountedRow =>
  ({
    transaction_id: asUuid('t'),
    part: 0,
    counting_date: '2026-11-10',
    happened_on: '2026-11-10',
    role: 'spending',
    sign: -1,
    amount: moneyAmount(50000, 2, 'EUR'),
    converted,
    placement: { counted: true },
  }) as unknown as CountedRow

const viewOf = (o: Parameters<typeof periodView>[0]): BudgetView =>
  ({ shown: periodView({ settings: { limit: EUR(200) }, ...o }) }) as unknown as BudgetView

describe('spreadForm', () => {
  it('500 € in a 200 € month with nothing else spent → [200, 150, 150]', () => {
    expect(spreadPrefill(viewOf({ available: 200, spent: 500 }), row(-500))).toEqual([
      200, 150, 150,
    ])
  })

  it('an overspent month offers no room → [0, 166.66, 166.66, 166.68]', () => {
    // 250 € are used besides the sofa: nothing is left of the 200 €.
    expect(spreadPrefill(viewOf({ available: 200, spent: 750 }), row(-500))).toEqual([
      0, 166.66, 166.66, 166.68,
    ])
  })

  it('offers nothing without a limit', () => {
    const view = viewOf({ available: 200, spent: 500, settings: { limit: null } })
    expect(spreadPrefill(view, row(-500))).toEqual([])
  })

  it('spreadError names both sums', () => {
    expect(spreadError([200, 150, 130], 500, 2, 'EUR')).toBe(
      'The shares add up to 480.00€, not 500.00€.',
    )
    expect(spreadError([200, 150, 150], 500, 2, 'EUR')).toBeNull()
    // 0.1 + 0.2 style float drift is no difference in minor units.
    expect(spreadError([0.1, 0.2], 0.3, 2, 'EUR')).toBeNull()
  })

  it('spreadRemainder is the purchase less the others, in minor units', () => {
    expect(spreadRemainder([30], 54.69, 2)).toBe(24.69)
    expect(spreadRemainder([0.1, 0.2], 0.3, 2)).toBe(0)
    expect(spreadRemainder([], 500, 2)).toBe(500)
  })

  it('no rate → null purchase', () => {
    expect(spreadPurchase(row(null))).toBeNull()
    expect(spreadPurchase(row(-500))).toBe(500)
    expect(spreadPrefill(viewOf({ available: 200 }), row(null))).toEqual([])
  })
})
