import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { asShortId } from '@/db/shortId'
import type { PeriodRange } from '@/budgets/types'
import { setDateTimeDisplay } from '@/format/date'
import { EUR, periodView } from '@/budgets/__tests__/fixtures'
import type { BudgetMove } from '@/budgets/types'
import type { BudgetView } from '@/budgets/engine'
import {
  givingHolds,
  moveWarning,
  moveCurrency,
  moveInput,
  newMoveDraft,
  periodOptions,
  validateMove,
  type MoveDraft,
} from '../moveForm'

const food = asShortId('food')
const trip = asShortId('trip')
const currencyOf = (id: string) => (id === 'trip' ? 'KZT' : 'EUR')

const draft = (over: Partial<MoveDraft> = {}): MoveDraft => ({
  amount: '50',
  from: { budget_id: food, day: '2026-11-14' },
  to: { budget_id: trip, day: '2026-12-01' },
  note: '',
  ...over,
})

describe('moveForm', () => {
  beforeEach(() => setDateTimeDisplay({ time: '24h', date: 'day-first' }))
  afterEach(() => setDateTimeDisplay({ time: 'system', date: 'system' }))

  const holds30 = { amount: 30, currency: 'EUR' }

  it('PILE-07.4 an amount above what the giving period has available gives the warning, and Save is not refused', () => {
    const d = draft({ amount: '80' })
    expect(moveWarning(d, holds30)).toEqual(holds30)
    expect(validateMove(d, currencyOf)).toEqual({})
  })

  it('PILE-07.4 an amount equal to what the period has available gives no warning', () => {
    expect(moveWarning(draft({ amount: '30' }), holds30)).toBeNull()
    expect(moveWarning(draft({ amount: '30.00' }), holds30)).toBeNull()
    expect(moveWarning(draft({ amount: '30.01' }), holds30)).toEqual(holds30)
    expect(moveWarning(draft({ amount: '29' }), holds30)).toBeNull()
  })

  it('PILE-07.4 Outside as the giving side, or no period found, gives no warning', () => {
    const view = { shown: periodView({ available: 30 }), history: [] } as unknown as BudgetView
    const outside = { budget_id: null, day: null }
    expect(givingHolds(outside, view, null)).toBeNull()
    expect(moveWarning(draft({ amount: '80', from: outside }), givingHolds(outside, view, null))).toBeNull()
    // A day no period of the budget's view holds.
    expect(givingHolds({ budget_id: food, day: '2031-01-01' }, view, null)).toBeNull()
    expect(givingHolds({ budget_id: food, day: '2026-11-14' }, undefined, null)).toBeNull()
    expect(moveWarning(draft({ amount: '80' }), null)).toBeNull()
  })

  it('PILE-07.4 an edited move has its own saved amount added back to what the period holds', () => {
    // The period shows 30.00 € available after the move's own 50.00 €.
    const view = { shown: periodView({ available: 30 }), history: [] } as unknown as BudgetView
    const own = {
      from_budget_id: food,
      from_date: '2026-11-10',
      amount: { value: 5000, scale: 2, currency: 'EUR' },
    } as unknown as BudgetMove
    const holds = givingHolds({ budget_id: food, day: '2026-11-14' }, view, own)
    expect(holds).toEqual({ amount: 80, currency: 'EUR' })
    expect(moveWarning(draft({ amount: '70' }), holds)).toBeNull()
    expect(moveWarning(draft({ amount: '90' }), holds)).toEqual({ amount: 80, currency: 'EUR' })
    // Another budget's period, or another period, gets no add-back.
    expect(givingHolds({ budget_id: trip, day: '2026-11-14' }, view, own)?.amount).toBe(30)
    expect(givingHolds({ budget_id: food, day: '2026-11-14' }, view, { ...own, from_date: '2026-10-10' } as BudgetMove)?.amount).toBe(30)
    void EUR
  })

  it('PILE-07.4 the holds are what the gauge shows as available: the limit less what is spent, not the allotment', () => {
    // Food at 700.00 with 430.00 spent: the gauge says 270.00 left.
    const view = { shown: periodView({ available: 700, spent: 430 }), history: [] } as unknown as BudgetView
    const holds = givingHolds({ budget_id: food, day: '2026-11-14' }, view, null)
    expect(holds).toEqual({ amount: 270, currency: 'EUR' })
    expect(moveWarning(draft({ amount: '500' }), holds)).toEqual(holds)
    expect(moveWarning(draft({ amount: '200' }), holds)).toBeNull()
  })

  it('PILE-07.4 an edited move adds its own amount to the signed result, and floors at 0 only after', () => {
    // Limit 100.00, 70.00 spent, a saved 50.00 move out: available is 50.00, the result -20.00, and the period holds 30.00 for the move.
    const view = { shown: periodView({ available: 50, spent: 70 }), history: [] } as unknown as BudgetView
    const own = {
      from_budget_id: food,
      from_date: '2026-11-10',
      amount: { value: 5000, scale: 2, currency: 'EUR' },
    } as unknown as BudgetMove
    expect(givingHolds({ budget_id: food, day: '2026-11-14' }, view, own)?.amount).toBeCloseTo(30)
    // Not edited: overspent by 20.00 holds nothing, never a negative figure.
    expect(givingHolds({ budget_id: food, day: '2026-11-14' }, view, null)?.amount).toBe(0)
    expect(moveWarning(draft({ amount: '1' }), givingHolds({ budget_id: food, day: '2026-11-14' }, view, null))).toEqual({ amount: 0, currency: 'EUR' })
  })

  it('PILE-07.4 an income cap reads its signed result; an envelope holds its available; an at-least budget or a period with no number gives no note', () => {
    const at = { budget_id: food, day: '2026-11-14' }
    const wrap = (v: unknown) => ({ shown: v, history: [] }) as unknown as BudgetView
    expect(givingHolds(at, wrap(periodView({ settings: { flow: 'income' }, available: 1000, spent: 600 })), null)?.amount).toBe(400)
    expect(givingHolds(at, wrap(periodView({ settings: { flow: 'nothing' }, available: 250 })), null)?.amount).toBe(250)
    expect(givingHolds(at, wrap(periodView({ settings: { limit_kind: 'at_least' }, available: 700, spent: 430 })), null)).toBeNull()
    expect(givingHolds(at, wrap(periodView({ settings: { flow: 'income', limit_kind: 'at_least' }, available: 700 })), null)).toBeNull()
    const noNumber = periodView({ available: 700, spent: 430 })
    noNumber.by_end = { ...noNumber.by_end, value: null }
    expect(givingHolds(at, wrap(noNumber), null)).toBeNull()
  })

  it("starts from this budget's period", () => {
    expect(newMoveDraft(food, '2026-11-14')).toEqual({
      amount: '',
      from: { budget_id: food, day: '2026-11-14' },
      to: { budget_id: undefined, day: null },
      note: '',
    })
    expect(newMoveDraft(null, '2026-11-14').from).toEqual({ budget_id: null, day: null })
  })

  it('starts into an overspent budget, From not chosen', () => {
    expect(newMoveDraft(food, '2026-11-14', true)).toEqual({
      amount: '',
      from: { budget_id: undefined, day: null },
      to: { budget_id: food, day: '2026-11-14' },
      note: '',
    })
  })

  it('refuses Outside on both sides, the same period, an amount of 0, a side not chosen', () => {
    expect(validateMove(draft(), currencyOf)).toEqual({})
    const outside = { budget_id: null, day: null }
    expect(validateMove(draft({ from: outside, to: outside }), currencyOf).to).toMatch(/Outside/)
    expect(
      validateMove(draft({ to: { budget_id: food, day: '2026-11-14' } }), currencyOf).to,
    ).toMatch(/same period/)
    // The same budget in another period is fine.
    expect(validateMove(draft({ to: { budget_id: food, day: '2026-12-01' } }), currencyOf)).toEqual(
      {},
    )
    expect(validateMove(draft({ amount: '0' }), currencyOf).amount).toMatch(/above 0/)
    expect(validateMove(draft({ amount: '' }), currencyOf).amount).toBeDefined()
    expect(validateMove(draft({ amount: 'x' }), currencyOf).amount).toBeDefined()
    expect(validateMove(newMoveDraft(food, '2026-11-14'), currencyOf).to).toMatch(/Choose/)
    expect(
      validateMove(draft({ from: { budget_id: undefined, day: null } }), currencyOf).from,
    ).toMatch(/Choose/)
  })

  it('takes the giving currency, or the receiving one from Outside', () => {
    expect(moveCurrency(draft(), currencyOf)).toBe('EUR')
    const topUp = draft({ from: { budget_id: null, day: null } })
    expect(moveCurrency(topUp, currencyOf)).toBe('KZT')
    expect(moveCurrency(newMoveDraft(null, '2026-11-14'), currencyOf)).toBeNull()
  })

  it('writes the input: made today, the usual decimals, Outside as null', () => {
    const input = moveInput(draft({ note: ' hi ' }), 'EUR', '2026-11-14', null)
    expect(input).toMatchObject({
      made_on: '2026-11-14',
      from_budget_id: food,
      from_date: '2026-11-14',
      to_budget_id: trip,
      to_date: '2026-12-01',
      amount: { value: 5000, scale: 2, currency: 'EUR' },
      note: 'hi',
      spread_of: null,
    })
    const out = moveInput(draft({ from: { budget_id: null, day: '2026-11-14' } }), 'KZT', 'd', null)
    expect(out).toMatchObject({ from_budget_id: null, from_date: null })
  })

  it('periodOptions names an open-ended period by the day the move is made', () => {
    const open: PeriodRange = {
      start: '2026-10-01',
      end: null,
      cut_short: false,
      full_days: null,
      estimated: false,
    }
    const options = periodOptions(
      (from) => (from >= '2026-10-01' ? [open] : []),
      '2026-11-14',
      '2026-11-14',
    )
    expect(options).toEqual([{ label: 'from 1 Oct', day: '2026-11-14' }])
  })

  it('periodOptions lists 25 periods around the day, labelled', () => {
    const month = (from: string): PeriodRange[] => {
      const d = new Date(`${from}T00:00:00Z`)
      const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))
      const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0))
      const iso = (x: Date) => x.toISOString().slice(0, 10)
      return [
        { start: iso(start), end: iso(end), cut_short: false, full_days: 30, estimated: false },
      ]
    }
    const options = periodOptions(
      (from, to) => (from === to ? month(from) : []),
      '2026-11-14',
      '2026-11-14',
    )
    expect(options).toHaveLength(25)
    // Each named by its middle day (final review L1).
    expect(options[12]).toEqual({ label: '1 Nov – 30 Nov', day: '2026-11-16' })
    expect(options[13]!.day).toBe('2026-12-16')
    expect(options[0]!.day).toBe('2025-11-16')
    expect(options[24]!.day).toBe('2027-11-16')
  })
})
