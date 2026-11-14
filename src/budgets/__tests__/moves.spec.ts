/* eslint vitest/expect-expect: ["error", { "assertFunctionNames": ["expect", "expectPeriod"] }] -- expectPeriod asserts */
import { describe, expect, it } from 'vitest'
import { moneyAmount, moneyToNumber } from '@/db/MoneyAmount'
import { asShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import type { BudgetMoveInput } from '../repository'
import type { CarryOver, CarryRule } from '../types'
import {
  computeLedger,
  type LedgerBudgetInput,
  type LedgerMove,
  type LedgerPeriod,
  type LedgerPeriodInput,
  type LedgerResult,
} from '../piles'
import { spreadMoves, spreadPlan } from '../spread'

// Moves between budgets and periods, and Spread over periods: design §9, §8
// ("what a period has available") and §10.5 (toward an archived budget), against
// the interface of the step 1 plan's Task 5 (docs/plans/2026-11-14-budgets-step1-plan.md).
// Written before the implementation: every expected value is worked out by hand
// from the spec. Months are 2026 unless a year is written.

type Convert = (value: number, from: string, to: string, day: string) => number | null

const DROP: CarryOver = {
  leftover: { to: 'drop' },
  overspend: { to: 'drop' },
  expiry: { kind: 'never' },
}
const OWN: CarryRule = { to: 'own', cap: null, past_cap: { to: 'drop' } }

function daysIn(start: string, end: string): number {
  const ms = Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)
  return Math.round(ms / 86_400_000) + 1
}

/** A period from `start` to `end` (both included), not cut short. */
function p(start: string, end: string, over: Partial<LedgerPeriodInput> = {}): LedgerPeriodInput {
  return {
    period: { start, end, cut_short: false, full_days: daysIn(start, end), estimated: false },
    limit_kind: 'at_most',
    currency: 'EUR',
    limit: 100,
    counted: 0,
    carry_over: DROP,
    ...over,
  }
}

/** A calendar month: '2026-10' is October 2026. */
function month(yearMonth: string, over: Partial<LedgerPeriodInput> = {}): LedgerPeriodInput {
  const year = Number(yearMonth.slice(0, 4))
  const monthNumber = Number(yearMonth.slice(5, 7))
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
  return p(`${yearMonth}-01`, `${yearMonth}-${String(lastDay).padStart(2, '0')}`, over)
}

function budget(
  id: string,
  periods: LedgerPeriodInput[],
  archivedFrom: string | null = null,
): LedgerBudgetInput {
  return { budget_id: asShortId(id), periods, archived_from: archivedFrom }
}

/** A move; a side left out is Outside. */
function move(
  id: string,
  m: {
    amount: number
    currency?: string
    made_on?: string
    from?: [string, string] // [budget, a day inside its period]
    to?: [string, string]
  },
): LedgerMove {
  return {
    id: asUuid(id),
    made_on: m.made_on ?? '2026-11-10',
    from_budget_id: m.from ? asShortId(m.from[0]) : null,
    from_date: m.from ? m.from[1] : null,
    to_budget_id: m.to ? asShortId(m.to[0]) : null,
    to_date: m.to ? m.to[1] : null,
    amount: m.amount,
    currency: m.currency ?? 'EUR',
  }
}

/** No rates at all: an amount converts only into its own currency. */
const same: Convert = (value, from, to) => (from === to ? value : null)

const near = (actual: number, expected: number, label: string) =>
  expect(actual, label).toBeCloseTo(expected, 9)

/**
 * Computes the ledger and checks, for every period of every budget, the
 * identities of the interface: credit, available and result by their formulas,
 * result = kept + Σ sent + dropped, and closed = end < today.
 */
function run(
  budgets: LedgerBudgetInput[],
  moves: LedgerMove[] = [],
  today = '2027-06-30',
  convert: Convert = same,
): LedgerResult {
  const ledger: LedgerResult = computeLedger({ budgets, moves, convert, today })
  for (const input of budgets) {
    const periods: LedgerPeriod[] | undefined = ledger.budgets.get(input.budget_id)
    expect(periods, `the periods of ${input.budget_id}`).toBeDefined()
    expect(periods!.length, `the period count of ${input.budget_id}`).toBe(input.periods.length)
    for (const given of input.periods) {
      const label = `${input.budget_id} ${given.period.start}`
      const out = periods!.find((x: LedgerPeriod) => x.period.start === given.period.start)
      expect(out, label).toBeDefined()
      const o = out!
      expect(o.period, `${label} period`).toEqual(given.period)
      near(o.credit, o.pile_at_start + o.moves_in - o.moves_out + o.carried_in, `${label} credit`)
      const limit = given.limit ?? 0
      if (given.limit_kind === 'at_most') {
        near(o.available, limit + o.credit, `${label} available`)
        near(o.result, o.available - given.counted, `${label} result`)
      } else {
        near(o.available, limit - o.credit, `${label} available`)
        near(o.result, given.counted - o.available, `${label} result`)
      }
      const sent = o.sent.reduce((sum: number, s: { amount: number }) => sum + s.amount, 0)
      near(o.result, o.kept + sent + o.dropped, `${label} result = kept + Σ sent + dropped`)
      const end = given.period.end
      expect(o.closed, `${label} closed`).toBe(end !== null && end < today)
    }
  }
  return ledger
}

function periodOf(ledger: LedgerResult, budgetId: string, start: string): LedgerPeriod {
  const periods: LedgerPeriod[] = ledger.budgets.get(asShortId(budgetId)) ?? []
  const found = periods.find((x: LedgerPeriod) => x.period.start === start)
  if (!found) throw new Error(`${budgetId} has no period starting ${start}`)
  return found
}

interface Expected {
  pile_at_start?: number
  moves_in?: number
  moves_out?: number
  carried_in?: number
  credit?: number
  available?: number
  result?: number
  kept?: number
  dropped?: number
}

function expectPeriod(ledger: LedgerResult, budgetId: string, start: string, expected: Expected) {
  const o = periodOf(ledger, budgetId, start)
  for (const [key, value] of Object.entries(expected)) {
    near((o as unknown as Record<string, number>)[key]!, value, `${budgetId} ${start} ${key}`)
  }
}

const sorted = (ids: readonly string[]) => [...ids].sort()

describe('computeLedger: moves (design §9)', () => {
  it('moves money between two budgets', () => {
    const ledger = run(
      [budget('A', [month('2026-11')]), budget('B', [month('2026-11')])],
      [move('m1', { amount: 50, from: ['A', '2026-11-10'], to: ['B', '2026-11-20'] })],
    )
    expectPeriod(ledger, 'A', '2026-11-01', {
      moves_in: 0,
      moves_out: 50,
      credit: -50,
      available: 50,
    })
    expectPeriod(ledger, 'B', '2026-11-01', {
      moves_in: 50,
      moves_out: 0,
      credit: 50,
      available: 150,
    })
    expect(ledger.dropped_moves).toEqual([])
  })

  it('tops up from Outside and takes out to Outside', () => {
    const ledger = run(
      [budget('A', [month('2026-11')]), budget('B', [month('2026-11')])],
      [
        move('m1', { amount: 120, to: ['B', '2026-11-20'] }),
        move('m2', { amount: 30, from: ['A', '2026-11-10'] }),
      ],
    )
    expectPeriod(ledger, 'B', '2026-11-01', { moves_in: 120, moves_out: 0, available: 220 })
    expectPeriod(ledger, 'A', '2026-11-01', { moves_in: 0, moves_out: 30, available: 70 })
    expect(ledger.dropped_moves).toEqual([])
  })

  it('moves between two periods of one budget', () => {
    const ledger = run(
      [budget('A', [month('2026-11'), month('2026-12')])],
      [move('m1', { amount: 100, from: ['A', '2026-12-05'], to: ['A', '2026-11-14'] })],
    )
    expectPeriod(ledger, 'A', '2026-11-01', { moves_in: 100, moves_out: 0, available: 200 })
    expectPeriod(ledger, 'A', '2026-12-01', { moves_in: 0, moves_out: 100, available: 0 })
  })

  it('converts at the day it was made', () => {
    // The period days are later than made_on, so a rate looked up on them would give ×2.9.
    const onMadeOn: Convert = (value, from, to, day) =>
      from === to
        ? value
        : from === 'EUR' && to === 'GEL'
          ? value * (day === '2026-11-10' ? 3 : 2.9)
          : null
    const ledger = run(
      [budget('A', [month('2026-11')]), budget('B', [month('2026-11', { currency: 'GEL' })])],
      [
        move('m1', {
          amount: 50,
          made_on: '2026-11-10',
          from: ['A', '2026-11-20'],
          to: ['B', '2026-11-25'],
        }),
      ],
      undefined,
      onMadeOn,
    )
    expectPeriod(ledger, 'A', '2026-11-01', { moves_out: 50, available: 50 })
    expectPeriod(ledger, 'B', '2026-11-01', { moves_in: 150, available: 250 })
  })

  it('needs no rate for a move from or to Outside', () => {
    // From Outside the amount is already in the receiver's currency (types.ts, BudgetMove.amount).
    const ledger = run(
      [budget('B', [month('2026-11', { currency: 'GEL' })])],
      [
        move('m1', { amount: 120, currency: 'GEL', to: ['B', '2026-11-20'] }),
        move('m2', { amount: 30, currency: 'GEL', from: ['B', '2026-11-10'] }),
      ],
    )
    expectPeriod(ledger, 'B', '2026-11-01', { moves_in: 120, moves_out: 30, available: 190 })
    expect(ledger.dropped_moves).toEqual([])
    expect(ledger.missing_rates).toEqual([])
  })

  it('a move lands in the period holding its day after the definition changed', () => {
    // Calendar months until a payday month from the 25th took over on 25 Nov.
    const ledger = run(
      [
        budget('A', [
          month('2026-10'),
          {
            ...p('2026-11-01', '2026-11-24'),
            period: {
              start: '2026-11-01',
              end: '2026-11-24',
              cut_short: true,
              full_days: 31,
              estimated: false,
            },
          },
          p('2026-11-25', '2026-12-24'),
        ]),
      ],
      [
        move('m1', { amount: 10, to: ['A', '2026-11-10'] }),
        move('m2', { amount: 20, to: ['A', '2026-11-28'] }),
      ],
    )
    expectPeriod(ledger, 'A', '2026-10-01', { moves_in: 0 })
    expectPeriod(ledger, 'A', '2026-11-01', { moves_in: 10, available: 110 })
    expectPeriod(ledger, 'A', '2026-11-25', { moves_in: 20, available: 120 })
    expect(ledger.dropped_moves).toEqual([])
  })

  it('a move named by a period’s first or last day lands in that period', () => {
    const ledger = run(
      [budget('A', [month('2026-10'), month('2026-11')])],
      [
        move('m1', { amount: 10, to: ['A', '2026-10-31'] }),
        move('m2', { amount: 20, to: ['A', '2026-11-01'] }),
        move('m3', { amount: 5, from: ['A', '2026-11-30'] }),
      ],
    )
    expectPeriod(ledger, 'A', '2026-10-01', { moves_in: 10, moves_out: 0 })
    expectPeriod(ledger, 'A', '2026-11-01', { moves_in: 20, moves_out: 5 })
  })

  it('keeps a top-up in the pile while the budget keeps its leftover', () => {
    // §8: "Money a budget already has (Max's 120 € saved) comes in as a move from outside".
    const c: CarryOver = { ...DROP, leftover: OWN }
    const ledger = run(
      [budget('Max', [month('2026-10', { carry_over: c }), month('2026-11', { carry_over: c })])],
      [move('m1', { amount: 120, made_on: '2026-10-01', to: ['Max', '2026-10-01'] })],
    )
    expectPeriod(ledger, 'Max', '2026-10-01', {
      moves_in: 120,
      available: 220,
      result: 220,
      kept: 220,
    })
    expectPeriod(ledger, 'Max', '2026-11-01', { pile_at_start: 220, moves_in: 0, available: 320 })
  })

  it('a move into an at-least budget lowers its target', () => {
    // The interface's available for "at least" is limit − credit, and a move in raises credit.
    const ledger = run(
      [budget('Savings', [month('2026-11', { limit_kind: 'at_least', limit: 500, counted: 470 })])],
      [move('m1', { amount: 50, to: ['Savings', '2026-11-20'] })],
    )
    expectPeriod(ledger, 'Savings', '2026-11-01', {
      moves_in: 50,
      credit: 50,
      available: 450,
      result: 20,
    })
  })
})

describe('computeLedger: moves that cannot land (design §9, §10.5)', () => {
  it('drops a move outside every period', () => {
    const ledger = run(
      [budget('A', [month('2026-10'), month('2026-11')]), budget('B', [month('2026-11')])],
      [move('m1', { amount: 50, from: ['B', '2026-11-10'], to: ['A', '2027-05-01'] })],
    )
    expect(ledger.dropped_moves).toEqual([asUuid('m1')])
    // The giving side is unchanged too.
    expectPeriod(ledger, 'B', '2026-11-01', { moves_out: 0, available: 100 })
    expectPeriod(ledger, 'A', '2026-10-01', { moves_in: 0 })
    expectPeriod(ledger, 'A', '2026-11-01', { moves_in: 0 })
  })

  it('drops a move whose giving side has no period', () => {
    const ledger = run(
      [budget('A', [month('2026-11')]), budget('B', [month('2026-11')])],
      [
        move('m1', { amount: 50, from: ['A', '2026-01-15'], to: ['B', '2026-11-20'] }),
        // A budget the ledger was not given has no period on any day.
        move('m2', { amount: 40, from: ['A', '2026-11-10'], to: ['Z', '2026-11-20'] }),
      ],
    )
    expect(sorted(ledger.dropped_moves)).toEqual(['m1', 'm2'])
    expectPeriod(ledger, 'A', '2026-11-01', { moves_out: 0, available: 100 })
    expectPeriod(ledger, 'B', '2026-11-01', { moves_in: 0, available: 100 })
  })

  it('drops a move toward an archived budget from its archive day on', () => {
    const ledger = run(
      [budget('A', [month('2026-11')]), budget('B', [p('2026-11-01', '2026-11-30')], '2026-11-15')],
      [
        move('m1', {
          amount: 40,
          made_on: '2026-11-14',
          from: ['A', '2026-11-05'],
          to: ['B', '2026-11-20'],
        }),
        move('m2', {
          amount: 30,
          made_on: '2026-11-14',
          from: ['A', '2026-11-06'],
          to: ['B', '2026-11-10'],
        }),
        move('m3', {
          amount: 20,
          made_on: '2026-11-14',
          from: ['A', '2026-11-07'],
          to: ['B', '2026-11-15'],
        }),
      ],
    )
    expect(sorted(ledger.dropped_moves)).toEqual(['m1', 'm3'])
    expectPeriod(ledger, 'B', '2026-11-01', { moves_in: 30 })
    expectPeriod(ledger, 'A', '2026-11-01', { moves_out: 30 })
  })

  it('takes money out of an archived budget', () => {
    // §10.5 stops carry-over and moves toward an archived budget, not out of it.
    const ledger = run(
      [budget('B', [p('2026-11-01', '2026-11-30')], '2026-11-15')],
      [move('m1', { amount: 25, made_on: '2026-11-20', from: ['B', '2026-11-20'] })],
    )
    expect(ledger.dropped_moves).toEqual([])
    expectPeriod(ledger, 'B', '2026-11-01', { moves_out: 25, available: 75 })
  })

  it('drops a move without a rate and names the currency', () => {
    const ledger = run(
      [budget('A', [month('2026-11')]), budget('B', [month('2026-11', { currency: 'GEL' })])],
      [move('m1', { amount: 50, from: ['A', '2026-11-10'], to: ['B', '2026-11-20'] })],
    )
    expect(ledger.dropped_moves).toEqual([asUuid('m1')])
    expect(ledger.missing_rates).toEqual(['EUR'])
    expectPeriod(ledger, 'A', '2026-11-01', { moves_out: 0, available: 100 })
    expectPeriod(ledger, 'B', '2026-11-01', { moves_in: 0, available: 100 })
  })
})

/** spreadPlan, also checking that the shares add up to the purchase exactly. */
function plan(purchase: number, room: number, limit: number, decimals: number): number[] {
  const amounts = spreadPlan(purchase, room, limit, decimals)
  const unit = 10 ** decimals
  const minor = amounts.reduce((sum: number, a: number) => sum + Math.round(a * unit), 0)
  expect(minor, 'the shares add up to the purchase').toBe(Math.round(purchase * unit))
  return amounts
}

describe('spreadPlan (design §9)', () => {
  it('fills this period’s room and spreads the rest evenly', () => {
    // §9: 500 € against 200 € a month → "200 now, 150 in December, 150 in January".
    expect(plan(500, 200, 200, 2)).toEqual([200, 150, 150])
  })

  it('needs no later period when the room holds the purchase', () => {
    expect(plan(150, 200, 200, 2)).toEqual([150])
    expect(plan(200, 200, 200, 2)).toEqual([200])
  })

  it('rounds each share down to the smallest unit and puts the remainder on the last', () => {
    expect(plan(100, 0, 45, 2)).toEqual([0, 33.33, 33.33, 33.34])
    expect(plan(100, 0, 40, 0)).toEqual([0, 33, 33, 34])
    expect(plan(500, 123.45, 200, 2)).toEqual([123.45, 188.27, 188.28])
  })

  it('offers no room in a period that is already overspent', () => {
    expect(plan(500, -30, 200, 2)).toEqual([0, 166.66, 166.66, 166.68])
  })

  it('uses as few later periods as the limit allows', () => {
    expect(plan(600, 200, 200, 2)).toEqual([200, 200, 200])
    expect(plan(250, 200, 200, 2)).toEqual([200, 50])
  })

  it('refuses a limit of zero or less', () => {
    expect(() => spreadPlan(500, 200, 0, 2)).toThrow(RangeError)
    expect(() => spreadPlan(500, 200, -10, 2)).toThrow(RangeError)
  })
})

describe('spreadMoves (design §9)', () => {
  const base = {
    budget_id: asShortId('food'),
    transaction_id: asUuid('tx'),
    period_days: ['2026-11-14', '2026-12-01', '2027-01-01'],
    currency: 'EUR',
    scale: 2,
    made_on: '2026-11-14',
    description: 'IKEA',
  }

  it('writes a move from each later period into the purchase’s period', () => {
    const moves: BudgetMoveInput[] = spreadMoves({ ...base, amounts: [200, 150, 150] })
    const from = (day: string): BudgetMoveInput => ({
      made_on: '2026-11-14',
      from_budget_id: asShortId('food'),
      from_date: day,
      to_budget_id: asShortId('food'),
      to_date: '2026-11-14',
      amount: moneyAmount(15000, 2, 'EUR'),
      note: 'Spread: IKEA',
      spread_of: asUuid('tx'),
    })
    expect(moves).toEqual([from('2026-12-01'), from('2027-01-01')])
  })

  it('writes no move for an amount of 0', () => {
    const moves: BudgetMoveInput[] = spreadMoves({ ...base, amounts: [200, 0, 150] })
    expect(moves.map((m: BudgetMoveInput) => [m.from_date, m.amount])).toEqual([
      ['2027-01-01', moneyAmount(15000, 2, 'EUR')],
    ])
  })

  it('writes the amounts in exact minor units', () => {
    // 33.33 × 100 is 3332.9999999999995 in floating point.
    const moves: BudgetMoveInput[] = spreadMoves({
      ...base,
      period_days: ['2026-11-14', '2026-12-01', '2027-01-01', '2027-02-01'],
      amounts: [0, 33.33, 33.33, 33.34],
    })
    expect(moves.map((m: BudgetMoveInput) => [m.from_date, m.amount])).toEqual([
      ['2026-12-01', moneyAmount(3333, 2, 'EUR')],
      ['2027-01-01', moneyAmount(3333, 2, 'EUR')],
      ['2027-02-01', moneyAmount(3334, 2, 'EUR')],
    ])
  })
})

describe('Spread over periods, end to end (design §9)', () => {
  it('spreads 500 € of furniture over three months (design §9)', () => {
    const written: BudgetMoveInput[] = spreadMoves({
      budget_id: asShortId('food'),
      transaction_id: asUuid('tx'),
      period_days: ['2026-11-14', '2026-12-01', '2027-01-01'],
      amounts: [200, 150, 150],
      currency: 'EUR',
      scale: 2,
      made_on: '2026-11-14',
      description: 'IKEA',
    })
    const moves: LedgerMove[] = written.map((m: BudgetMoveInput, i: number) => ({
      id: asUuid(`s${i + 1}`),
      made_on: m.made_on,
      from_budget_id: m.from_budget_id,
      from_date: m.from_date,
      to_budget_id: m.to_budget_id,
      to_date: m.to_date,
      amount: moneyToNumber(m.amount),
      currency: m.amount.currency,
    }))
    const months = [
      month('2026-11', { limit: 200, counted: 500 }),
      month('2026-12', { limit: 200 }),
      month('2027-01', { limit: 200 }),
    ]
    const ledger = run([budget('food', months)], moves, '2026-11-14')
    expectPeriod(ledger, 'food', '2026-11-01', { moves_in: 300, available: 500, result: 0 })
    expectPeriod(ledger, 'food', '2026-12-01', { moves_out: 150, available: 50 })
    expectPeriod(ledger, 'food', '2027-01-01', { moves_out: 150, available: 50 })
  })
})
