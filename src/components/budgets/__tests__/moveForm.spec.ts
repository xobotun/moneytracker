import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { asShortId } from '@/db/shortId'
import type { PeriodRange } from '@/budgets/types'
import { setDateTimeDisplay } from '@/format/date'
import {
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
