import { describe, expect, it } from 'vitest'
import { moneyAmount, moneyToNumber } from '@/db/MoneyAmount'
import { asShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import type { BudgetMoveInput } from '../repository'
import { moveDayIn, type LedgerMove } from '../piles'
import { spreadMoves, spreadPlan } from '../spread'
import {
  budget,
  carry,
  type Convert,
  expectPeriod,
  month,
  move,
  OWN,
  p,
  periodOf,
  run,
  same,
  sendTo,
} from './ledgerHelpers'

// Moves between budgets and periods, and Spread over periods: design §9, §8
// ("what a period has available") and §10.5 (toward an archived budget), against
// the interface of the step 1 plan's Task 5 (docs/plans/2026-11-14-budgets-step1-plan.md).
// Written before the implementation: every expected value is worked out by hand
// from the spec. Months are 2026 unless a year is written. `run` checks the
// interface's identities on every period (./ledgerHelpers.ts).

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

  it('converts a move made before the budget’s currency changed', () => {
    // Fix round 1 ruling (design §9): each side takes the amount from the currency
    // the move was made in, at the day it was made. B counts in EUR in October and
    // in GEL from November; both moves were made in October, in EUR.
    const onMadeOn: Convert = (value, from, to, day) =>
      from === to
        ? value
        : from === 'EUR' && to === 'GEL'
          ? value * (day === '2026-10-20' ? 3 : 2.9)
          : null
    const ledger = run(
      [budget('B', [month('2026-10'), month('2026-11', { currency: 'GEL' })])],
      [
        move('m1', { amount: 50, made_on: '2026-10-20', to: ['B', '2026-11-10'] }),
        move('m2', { amount: 10, made_on: '2026-10-20', from: ['B', '2026-11-12'] }),
      ],
      undefined,
      onMadeOn,
    )
    expectPeriod(ledger, 'B', '2026-11-01', { moves_in: 150, moves_out: 30, available: 220 })
    expect(ledger.dropped_moves).toEqual([])
    expect(ledger.missing_rates).toEqual([])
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
    const c = carry({ leftover: OWN })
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

  it('names a period by its middle day, an open-ended one by the day the move is made', () => {
    // The middle, far from both edges: a payday month's estimated start can move (final review L1).
    expect(moveDayIn(month('2026-11').period, '2026-11-14')).toBe('2026-11-16')
    expect(moveDayIn(month('2026-12').period, '2026-11-14')).toBe('2026-12-16')
    expect(moveDayIn(p('2026-11-10', '2026-11-10').period, '2026-11-14')).toBe('2026-11-10')
    expect(moveDayIn(p('2026-11-10', '2026-11-11').period, '2026-11-14')).toBe('2026-11-11')
    const open = p('2026-10-01', null).period
    expect(moveDayIn(open, '2026-11-14')).toBe('2026-11-14')
    // Made before an open-ended period starts: its first day, the earliest it can hold money.
    expect(moveDayIn(p('2026-12-01', null).period, '2026-11-14')).toBe('2026-12-01')
  })

  it('holds only the moves landed by the day shown, each side by its own day', () => {
    const moves = [
      move('in-now', { amount: 50, to: ['Fund', '2026-11-10'] }),
      move('in-later', { amount: 70, to: ['Fund', '2026-12-05'] }),
      move('out-now', { amount: 20, from: ['Fund', '2026-11-12'] }),
      move('out-later', { amount: 30, from: ['Fund', '2026-12-20'], to: ['A', '2026-12-20'] }),
    ]
    const budgets = () => [
      budget('Fund', [p('2026-01-01', null, { limit: null })]),
      budget('A', [month('2026-11'), month('2026-12')]),
    ]
    const today = run(budgets(), moves, '2026-11-14', same, '2026-11-14')
    expectPeriod(today, 'Fund', '2026-01-01', { moves_in: 50, moves_out: 20, available: 30 })
    // A closed-ended period takes a move on any day inside it: December's is a projection.
    expectPeriod(today, 'A', '2026-12-01', { moves_in: 30, available: 130 })
    expect(today.dropped_moves).toEqual([])

    const later = run(budgets(), moves, '2026-11-14', same, '2026-12-31')
    expectPeriod(later, 'Fund', '2026-01-01', { moves_in: 120, moves_out: 50, available: 70 })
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

  it('drops a move made before the budget’s currency changed when there is no rate', () => {
    // Fix round 1 ruling (design §9): a top-up made in EUR into B's GEL period.
    const ledger = run(
      [budget('B', [month('2026-10'), month('2026-11', { currency: 'GEL' })])],
      [move('m1', { amount: 50, made_on: '2026-10-20', to: ['B', '2026-11-10'] })],
    )
    expect(ledger.dropped_moves).toEqual([asUuid('m1')])
    expect(ledger.missing_rates).toEqual(['EUR'])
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
    // A room in cents: 19.99 is 1999 minor units, not the 1998 a truncation gives.
    expect(plan(100, 19.99, 40, 2)).toEqual([19.99, 26.67, 26.67, 26.67])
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
    // In floating point 19.99 × 100 is 1998.9999999999998 and 0.29 × 100 is
    // 28.999999999999996: truncating them would write 19.98 and 0.28.
    const moves: BudgetMoveInput[] = spreadMoves({
      ...base,
      period_days: ['2026-11-14', '2026-12-01', '2027-01-01', '2027-02-01'],
      amounts: [0, 19.99, 0.29, 33.34],
    })
    expect(moves.map((m: BudgetMoveInput) => [m.from_date, m.amount])).toEqual([
      ['2026-12-01', moneyAmount(1999, 2, 'EUR')],
      ['2027-01-01', moneyAmount(29, 2, 'EUR')],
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

  /** A purchase spread over Food's November and December, the moves as the ledger takes them. */
  function spreadInCents(purchase: number, limit: number): LedgerMove[] {
    const amounts = spreadPlan(purchase, limit, limit, 2)
    const written = spreadMoves({
      budget_id: asShortId('food'),
      transaction_id: asUuid('tx'),
      period_days: ['2026-11-14', '2026-12-01'],
      amounts,
      currency: 'EUR',
      scale: 2,
      made_on: '2026-11-14',
      description: 'Lamp',
    })
    return written.map((m: BudgetMoveInput, i: number) => ({
      id: asUuid(`s${i + 1}`),
      made_on: m.made_on,
      from_budget_id: m.from_budget_id,
      from_date: m.from_date,
      to_budget_id: m.to_budget_id,
      to_date: m.to_date,
      amount: moneyToNumber(m.amount),
      currency: m.amount.currency,
    }))
  }

  it('leaves no leftover to send after a spread in cents', () => {
    // Fix round 1: 5 € + 1.06 € is 6.0600000000000005 in floating point, so the
    // period's result came out 8.9e-16 and that "leftover" was sent to Travel.
    const toTravel = carry({ leftover: sendTo('Travel') })
    const ledger = run(
      [
        budget('food', [
          month('2026-11', { limit: 5, counted: 6.06, carry_over: toTravel }),
          month('2026-12', { limit: 5, carry_over: toTravel }),
        ]),
        budget('Travel', [month('2026-11'), month('2026-12')]),
      ],
      spreadInCents(6.06, 5),
      '2026-11-14',
    )
    expectPeriod(ledger, 'food', '2026-11-01', { moves_in: 1.06, available: 6.06, sent: [] })
    expect(periodOf(ledger, 'food', '2026-11-01').result).toBe(0)
    expect(periodOf(ledger, 'food', '2026-11-01').dropped).toBe(0)
    expect(periodOf(ledger, 'Travel', '2026-12-01').carried_in).toBe(0)
  })

  it('ends a spread in cents at exactly what it holds, not over it', () => {
    // Fix round 1: 10 € + 2.13 € is 12.129999999999999 in floating point, below
    // the 12.13 € counted, so the period came out 1.8e-15 overspent.
    const toFamily = carry({ overspend: sendTo('Family') })
    const ledger = run(
      [
        budget('food', [
          month('2026-11', { limit: 10, counted: 12.13, carry_over: toFamily }),
          month('2026-12', { limit: 10, carry_over: toFamily }),
        ]),
        budget('Family', [month('2026-11'), month('2026-12')]),
      ],
      spreadInCents(12.13, 10),
      '2026-11-14',
    )
    expectPeriod(ledger, 'food', '2026-11-01', { moves_in: 2.13, available: 12.13, sent: [] })
    expect(periodOf(ledger, 'food', '2026-11-01').result).toBe(0)
    expect(periodOf(ledger, 'food', '2026-11-01').dropped).toBe(0)
    expect(periodOf(ledger, 'Family', '2026-12-01').carried_in).toBe(0)
  })
})
