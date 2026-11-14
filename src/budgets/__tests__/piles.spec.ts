/* eslint vitest/expect-expect: ["error", { "assertFunctionNames": ["expect", "expectPeriod"] }] -- expectPeriod asserts */
import { describe, expect, it } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import { asShortId } from '@/db/shortId'
import type { CarryOver, CarryRule } from '../types'
import {
  computeLedger,
  type LedgerBudgetInput,
  type LedgerMove,
  type LedgerPeriod,
  type LedgerPeriodInput,
  type LedgerResult,
} from '../piles'

// The ledger's piles and carry-over: design §8 (carry-over), §4.2 ("at least"
// budgets), §11 (available) and §10.5 (toward an archived budget), against the
// interface of the step 1 plan's Task 5 (docs/plans/2026-11-14-budgets-step1-plan.md).
// Written before the implementation: every expected value is worked out by hand
// from the spec. Months are 2026 unless a year is written.

type Convert = (value: number, from: string, to: string, day: string) => number | null

const DROP: CarryOver = {
  leftover: { to: 'drop' },
  overspend: { to: 'drop' },
  expiry: { kind: 'never' },
}
const OWN: CarryRule = { to: 'own', cap: null, past_cap: { to: 'drop' } }

function carry(over: Partial<CarryOver>): CarryOver {
  return { ...DROP, ...over }
}

function sendTo(budgetId: string): CarryRule {
  return { to: 'budget', budget_id: asShortId(budgetId) }
}

function daysIn(start: string, end: string): number {
  const ms = Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)
  return Math.round(ms / 86_400_000) + 1
}

/** A period from `start` to `end` (both included; null = open-ended), not cut short. */
function p(
  start: string,
  end: string | null,
  over: Partial<LedgerPeriodInput> = {},
): LedgerPeriodInput {
  return {
    period: {
      start,
      end,
      cut_short: false,
      full_days: end === null ? null : daysIn(start, end),
      estimated: false,
    },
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

/** No rates at all: an amount converts only into its own currency. */
const same: Convert = (value, from, to) => (from === to ? value : null)

/** EUR → GEL at ×3 on every day. */
const eurGelTimes3: Convert = (value, from, to) =>
  from === to ? value : from === 'EUR' && to === 'GEL' ? value * 3 : null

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
  sent?: [string, number][] // [budget id, amount]
  closed?: boolean
}

function expectPeriod(ledger: LedgerResult, budgetId: string, start: string, expected: Expected) {
  const o = periodOf(ledger, budgetId, start)
  const label = `${budgetId} ${start}`
  const { sent, closed, ...numbers } = expected
  for (const [key, value] of Object.entries(numbers)) {
    near((o as unknown as Record<string, number>)[key]!, value, `${label} ${key}`)
  }
  if (closed !== undefined) expect(o.closed, `${label} closed`).toBe(closed)
  if (sent !== undefined) {
    const actual: { budget_id: string; amount: number }[] = o.sent
    expect(
      actual.map((s) => s.budget_id),
      `${label} sent to`,
    ).toEqual(sent.map(([id]) => id))
    sent.forEach(([, amount], i) => near(actual[i]!.amount, amount, `${label} sent[${i}]`))
  }
}

describe('computeLedger: a budget’s own pile (design §8)', () => {
  it('drops a leftover by default', () => {
    const ledger = run([budget('A', [month('2026-10', { counted: 60 }), month('2026-11')])])
    expectPeriod(ledger, 'A', '2026-10-01', { result: 40, kept: 0, dropped: 40, sent: [] })
    expectPeriod(ledger, 'A', '2026-11-01', { pile_at_start: 0, available: 100 })
  })

  it('keeps a leftover in its own pile', () => {
    const c = carry({ leftover: OWN })
    const ledger = run([
      budget('A', [
        month('2026-10', { counted: 60, carry_over: c }),
        month('2026-11', { counted: 150, carry_over: c }),
        month('2026-12', { carry_over: c }),
      ]),
    ])
    expectPeriod(ledger, 'A', '2026-10-01', { result: 40, kept: 40, dropped: 0, sent: [] })
    expectPeriod(ledger, 'A', '2026-11-01', {
      pile_at_start: 40,
      credit: 40,
      available: 140,
      result: -10,
      dropped: -10,
      kept: 0,
    })
    // The dropped overspend used the pile up: December starts fresh.
    expectPeriod(ledger, 'A', '2026-12-01', { pile_at_start: 0, available: 100 })
  })

  it('keeps an overspend in its own pile', () => {
    const c = carry({ overspend: OWN })
    const ledger = run([
      budget('A', [
        month('2026-10', { counted: 130, carry_over: c }),
        month('2026-11', { carry_over: c }),
      ]),
    ])
    expectPeriod(ledger, 'A', '2026-10-01', { result: -30, kept: -30, dropped: 0 })
    expectPeriod(ledger, 'A', '2026-11-01', { pile_at_start: -30, available: 70 })
  })

  it('follows separate rules for the leftover and the overspend', () => {
    // §8: "the same way for both by default, or separately".
    const c = carry({ leftover: sendTo('B'), overspend: OWN })
    const ledger = run([
      budget('A', [
        month('2026-10', { counted: 130, carry_over: c }),
        month('2026-11', { counted: 20, carry_over: c }),
        month('2026-12', { carry_over: c }),
      ]),
      budget('B', [month('2026-11'), month('2026-12')]),
    ])
    expectPeriod(ledger, 'A', '2026-10-01', { result: -30, kept: -30, sent: [] })
    expectPeriod(ledger, 'A', '2026-11-01', {
      pile_at_start: -30,
      available: 70,
      result: 50,
      kept: 0,
      dropped: 0,
      sent: [['B', 50]],
    })
    expectPeriod(ledger, 'A', '2026-12-01', { pile_at_start: 0 })
    expectPeriod(ledger, 'B', '2026-11-01', { carried_in: 0 })
    expectPeriod(ledger, 'B', '2026-12-01', { carried_in: 50, available: 150 })
  })

  it('converts the pile when the currency changes', () => {
    const c = carry({ leftover: OWN })
    const ledger = run(
      [
        budget('A', [
          month('2026-10', { counted: 60, carry_over: c }),
          month('2026-11', { currency: 'GEL', carry_over: c }),
        ]),
      ],
      [],
      undefined,
      eurGelTimes3,
    )
    expectPeriod(ledger, 'A', '2026-10-01', { kept: 40 })
    expectPeriod(ledger, 'A', '2026-11-01', { pile_at_start: 120, available: 220 })
  })

  it('projects future periods from their by-the-end amounts', () => {
    const c = carry({ leftover: OWN })
    const ledger = run(
      [
        budget('A', [
          month('2026-10', { counted: 100, carry_over: c }),
          month('2026-11', { counted: 60, carry_over: c }),
          month('2026-12', { carry_over: c }),
        ]),
      ],
      [],
      '2026-11-14',
    )
    expectPeriod(ledger, 'A', '2026-10-01', { result: 0, kept: 0, closed: true })
    expectPeriod(ledger, 'A', '2026-11-01', { result: 40, kept: 40, closed: false })
    expectPeriod(ledger, 'A', '2026-12-01', { pile_at_start: 40, available: 140, closed: false })
  })

  it('closes a period only after its last day', () => {
    const periods = [month('2026-10'), month('2026-11')]
    const onLastDay = run([budget('A', periods)], [], '2026-10-31')
    expectPeriod(onLastDay, 'A', '2026-10-01', { closed: false })
    const dayAfter = run([budget('A', periods)], [], '2026-11-01')
    expectPeriod(dayAfter, 'A', '2026-10-01', { closed: true })
    expectPeriod(dayAfter, 'A', '2026-11-01', { closed: false })
  })
})

describe('computeLedger: "at least" budgets (design §4.2)', () => {
  it('lowers the next target of an at-least budget that did better', () => {
    const over = {
      limit_kind: 'at_least' as const,
      limit: 500,
      carry_over: carry({ leftover: OWN }),
    }
    const ledger = run([
      budget('A', [
        month('2026-10', { ...over, counted: 600 }),
        month('2026-11', { ...over, counted: 350 }),
      ]),
    ])
    expectPeriod(ledger, 'A', '2026-10-01', { available: 500, result: 100, kept: 100 })
    expectPeriod(ledger, 'A', '2026-11-01', {
      pile_at_start: 100,
      available: 400,
      result: -50,
      dropped: -50,
      kept: 0,
    })
  })

  it('raises the next target of an at-least budget that fell short', () => {
    // §4.2: "carrying the shortfall makes it harder".
    const over = {
      limit_kind: 'at_least' as const,
      limit: 500,
      carry_over: carry({ overspend: OWN }),
    }
    const ledger = run([
      budget('A', [month('2026-10', { ...over, counted: 400 }), month('2026-11', over)]),
    ])
    expectPeriod(ledger, 'A', '2026-10-01', { available: 500, result: -100, kept: -100 })
    expectPeriod(ledger, 'A', '2026-11-01', { pile_at_start: -100, available: 600 })
  })
})

describe('computeLedger: caps (design §8)', () => {
  it('caps a leftover and drops what passes it', () => {
    const c = carry({
      leftover: {
        to: 'own',
        cap: { kind: 'amount', amount: moneyAmount(2500, 2, 'EUR') },
        past_cap: { to: 'drop' },
      },
    })
    const ledger = run([
      budget('A', [
        month('2026-10', { counted: 60, carry_over: c }),
        month('2026-11', { carry_over: c }),
      ]),
    ])
    expectPeriod(ledger, 'A', '2026-10-01', { result: 40, kept: 25, dropped: 15, sent: [] })
    expectPeriod(ledger, 'A', '2026-11-01', { pile_at_start: 25 })
  })

  it('caps the whole pile, not each period’s leftover', () => {
    const c = carry({
      leftover: {
        to: 'own',
        cap: { kind: 'amount', amount: moneyAmount(5000, 2, 'EUR') },
        past_cap: { to: 'drop' },
      },
    })
    const ledger = run([
      budget('A', [
        month('2026-09', { counted: 60, carry_over: c }),
        month('2026-10', { counted: 70, carry_over: c }),
        month('2026-11', { carry_over: c }),
      ]),
    ])
    expectPeriod(ledger, 'A', '2026-09-01', { result: 40, kept: 40, dropped: 0 })
    expectPeriod(ledger, 'A', '2026-10-01', {
      pile_at_start: 40,
      available: 140,
      result: 70,
      kept: 50,
      dropped: 20,
    })
    expectPeriod(ledger, 'A', '2026-11-01', { pile_at_start: 50 })
  })

  it('sends what passes a times-limit cap to another budget', () => {
    const c = carry({
      leftover: {
        to: 'own',
        cap: { kind: 'times_limit', times: 0.5 },
        past_cap: { to: 'budget', budget_id: asShortId('B') },
      },
    })
    const ledger = run([
      budget('A', [month('2026-10', { carry_over: c }), month('2026-11', { carry_over: c })]),
      budget('B', [month('2026-10'), month('2026-11')]),
    ])
    expectPeriod(ledger, 'A', '2026-10-01', {
      result: 100,
      kept: 50,
      sent: [['B', 50]],
      dropped: 0,
    })
    expectPeriod(ledger, 'A', '2026-11-01', { pile_at_start: 50 })
    expectPeriod(ledger, 'B', '2026-10-01', { carried_in: 0 })
    expectPeriod(ledger, 'B', '2026-11-01', { carried_in: 50, available: 150 })
  })

  it('a times-limit cap uses the limit of the period that ends', () => {
    // October's limit of 50 stands for a prorated one (the ledger takes limits prorated already).
    const c = carry({
      leftover: { to: 'own', cap: { kind: 'times_limit', times: 1 }, past_cap: { to: 'drop' } },
    })
    const ledger = run([
      budget('A', [
        month('2026-09', { carry_over: c }),
        month('2026-10', { limit: 50, carry_over: c }),
        month('2026-11', { carry_over: c }),
      ]),
    ])
    expectPeriod(ledger, 'A', '2026-09-01', { result: 100, kept: 100, dropped: 0 })
    expectPeriod(ledger, 'A', '2026-10-01', {
      pile_at_start: 100,
      available: 150,
      result: 150,
      kept: 50,
      dropped: 100,
    })
    expectPeriod(ledger, 'A', '2026-11-01', { pile_at_start: 50 })
  })

  it('sends an overspend past its cap to another budget', () => {
    // §8: "Max's overspend past the cap goes into the family budget".
    const c = carry({
      overspend: {
        to: 'own',
        cap: { kind: 'amount', amount: moneyAmount(2000, 2, 'EUR') },
        past_cap: { to: 'budget', budget_id: asShortId('Family') },
      },
    })
    const ledger = run([
      budget('Max', [
        month('2026-10', { counted: 150, carry_over: c }),
        month('2026-11', { carry_over: c }),
      ]),
      budget('Family', [month('2026-10'), month('2026-11')]),
    ])
    expectPeriod(ledger, 'Max', '2026-10-01', {
      result: -50,
      kept: -20,
      sent: [['Family', -30]],
      dropped: 0,
    })
    expectPeriod(ledger, 'Max', '2026-11-01', { pile_at_start: -20, available: 80 })
    expectPeriod(ledger, 'Family', '2026-11-01', { carried_in: -30, available: 70 })
  })

  it('trims the newest money past the cap', () => {
    // Cap 50 and an expiry of 2 periods. October's 70 passes the cap by 20: the
    // trim takes it from October's own layer, so September's 40 stays whole and
    // expires at the end of November, leaving October's 10.
    const c = carry({
      leftover: {
        to: 'own',
        cap: { kind: 'amount', amount: moneyAmount(5000, 2, 'EUR') },
        past_cap: { to: 'drop' },
      },
      expiry: { kind: 'after_periods', periods: 2 },
    })
    const ledger = run([
      budget('A', [
        month('2026-09', { counted: 60, carry_over: c }),
        month('2026-10', { counted: 70, carry_over: c }),
        month('2026-11', { counted: 100, carry_over: c }),
        month('2026-12', { carry_over: c }),
      ]),
    ])
    expectPeriod(ledger, 'A', '2026-09-01', { kept: 40, dropped: 0 })
    expectPeriod(ledger, 'A', '2026-10-01', { result: 70, kept: 50, dropped: 20 })
    expectPeriod(ledger, 'A', '2026-11-01', {
      pile_at_start: 50,
      result: 50,
      kept: 10,
      dropped: 40,
    })
    expectPeriod(ledger, 'A', '2026-12-01', { pile_at_start: 10 })
  })
})

describe('computeLedger: expiry (design §8)', () => {
  const afterTwo = carry({ leftover: OWN, expiry: { kind: 'after_periods', periods: 2 } })

  it('expires a layer after N periods, the oldest first', () => {
    const ledger = run([
      budget('A', [
        month('2026-09', { counted: 60, carry_over: afterTwo }),
        month('2026-10', { counted: 80, carry_over: afterTwo }),
        month('2026-11', { counted: 100, carry_over: afterTwo }),
        month('2026-12', { carry_over: afterTwo }),
      ]),
    ])
    expectPeriod(ledger, 'A', '2026-09-01', { result: 40, kept: 40, dropped: 0 })
    expectPeriod(ledger, 'A', '2026-10-01', { result: 60, kept: 60, dropped: 0 })
    // September's 40 expires at the end of the second period after it.
    expectPeriod(ledger, 'A', '2026-11-01', { result: 60, dropped: 40, kept: 20 })
    // December: 20 left from October, then October's 20 expires at December's end.
    expectPeriod(ledger, 'A', '2026-12-01', {
      pile_at_start: 20,
      result: 120,
      kept: 100,
      dropped: 20,
    })
  })

  it('an overspend eats the oldest layer first', () => {
    const ledger = run([
      budget('A', [
        month('2026-09', { counted: 60, carry_over: afterTwo }),
        month('2026-10', { counted: 80, carry_over: afterTwo }),
        month('2026-11', { counted: 130, carry_over: afterTwo }),
        month('2026-12', { carry_over: afterTwo }),
      ]),
    ])
    // November overspends its own 100 by 30: September's 40 pays it (10 left),
    // and those 10 expire at November's end; October's 20 stays.
    expectPeriod(ledger, 'A', '2026-11-01', {
      pile_at_start: 60,
      result: 30,
      dropped: 10,
      kept: 20,
    })
    expectPeriod(ledger, 'A', '2026-12-01', { pile_at_start: 20 })
  })

  it('an overspend bigger than the pile starts a layer of its own', () => {
    const c = carry({
      leftover: OWN,
      overspend: OWN,
      expiry: { kind: 'after_periods', periods: 1 },
    })
    const ledger = run([
      budget('A', [
        month('2026-09', { counted: 60, carry_over: c }),
        month('2026-10', { counted: 200, carry_over: c }),
        month('2026-11', { carry_over: c }),
        month('2026-12', { carry_over: c }),
      ]),
    ])
    expectPeriod(ledger, 'A', '2026-09-01', { result: 40, kept: 40 })
    // October's overspend of 100 uses up September's 40; its own 60 is October's
    // money and does not expire at October's end.
    expectPeriod(ledger, 'A', '2026-10-01', {
      pile_at_start: 40,
      result: -60,
      kept: -60,
      dropped: 0,
    })
    expectPeriod(ledger, 'A', '2026-11-01', {
      pile_at_start: -60,
      result: 40,
      kept: 40,
      dropped: 0,
    })
    expectPeriod(ledger, 'A', '2026-12-01', { pile_at_start: 40 })
  })

  it('expires an overspend kept in the pile as well', () => {
    const c = carry({ overspend: OWN, expiry: { kind: 'after_periods', periods: 1 } })
    const ledger = run([
      budget('A', [
        month('2026-10', { counted: 130, carry_over: c }),
        month('2026-11', { counted: 100, carry_over: c }),
        month('2026-12', { carry_over: c }),
      ]),
    ])
    expectPeriod(ledger, 'A', '2026-10-01', { result: -30, kept: -30, dropped: 0 })
    expectPeriod(ledger, 'A', '2026-11-01', {
      pile_at_start: -30,
      result: -30,
      kept: 0,
      dropped: -30,
    })
    expectPeriod(ledger, 'A', '2026-12-01', { pile_at_start: 0 })
  })

  it('clears the pile at the first period of a new year', () => {
    const c = carry({ leftover: OWN, expiry: { kind: 'year_end' } })
    const ledger = run([
      budget('A', [
        month('2026-11', { counted: 60, carry_over: c }),
        month('2026-12', { counted: 100, carry_over: c }),
        month('2027-01', { carry_over: c }),
      ]),
    ])
    expectPeriod(ledger, 'A', '2026-11-01', { result: 40, kept: 40, dropped: 0 })
    expectPeriod(ledger, 'A', '2026-12-01', { result: 40, dropped: 40, kept: 0 })
    expectPeriod(ledger, 'A', '2027-01-01', { pile_at_start: 0 })
  })

  it('clears the pile at the end of the last period that starts in the year', () => {
    // Payday months: 25 Dec – 24 Jan starts in 2026, the next one in 2027.
    const c = carry({ leftover: OWN, expiry: { kind: 'year_end' } })
    const ledger = run([
      budget('A', [
        p('2026-11-25', '2026-12-24', { counted: 60, carry_over: c }),
        p('2026-12-25', '2027-01-24', { counted: 60, carry_over: c }),
        p('2027-01-25', '2027-02-24', { carry_over: c }),
      ]),
    ])
    expectPeriod(ledger, 'A', '2026-11-25', { result: 40, kept: 40, dropped: 0 })
    expectPeriod(ledger, 'A', '2026-12-25', {
      pile_at_start: 40,
      result: 80,
      kept: 0,
      dropped: 80,
    })
    expectPeriod(ledger, 'A', '2027-01-25', { pile_at_start: 0 })
  })
})

describe('computeLedger: carrying to other budgets (design §8)', () => {
  it('carries to another budget on the day after the period ends', () => {
    const ledger = run([
      budget('A', [
        p('2026-11-02', '2026-11-08', {
          counted: 60,
          carry_over: carry({ leftover: sendTo('B') }),
        }),
      ]),
      budget('B', [month('2026-10'), month('2026-11')]),
    ])
    expectPeriod(ledger, 'A', '2026-11-02', { result: 40, kept: 0, dropped: 0, sent: [['B', 40]] })
    expectPeriod(ledger, 'B', '2026-10-01', { carried_in: 0 })
    expectPeriod(ledger, 'B', '2026-11-01', { carried_in: 40, available: 140 })
  })

  it('converts a carry at the landing day', () => {
    const atLanding: Convert = (value, from, to, day) =>
      from === to
        ? value
        : from === 'EUR' && to === 'GEL'
          ? value * (day === '2026-11-09' ? 3 : 2.9)
          : null
    const ledger = run(
      [
        budget('A', [
          p('2026-11-02', '2026-11-08', {
            counted: 60,
            carry_over: carry({ leftover: sendTo('B') }),
          }),
        ]),
        budget('B', [month('2026-10', { currency: 'GEL' }), month('2026-11', { currency: 'GEL' })]),
      ],
      [],
      undefined,
      atLanding,
    )
    // Sent in the sender's currency, received in the receiver's.
    expectPeriod(ledger, 'A', '2026-11-02', { sent: [['B', 40]] })
    expectPeriod(ledger, 'B', '2026-11-01', { carried_in: 120, available: 220 })
  })

  it('holds what reaches an envelope without a limit', () => {
    const ledger = run([
      budget('A', [
        month('2026-10', { counted: 60, carry_over: carry({ leftover: sendTo('B') }) }),
        month('2026-11'),
      ]),
      budget('B', [month('2026-10', { limit: null }), month('2026-11', { limit: null })]),
    ])
    expectPeriod(ledger, 'B', '2026-10-01', { available: 0, result: 0 })
    expectPeriod(ledger, 'B', '2026-11-01', { carried_in: 40, available: 40, result: 40 })
  })

  it('gathers carries in an envelope without a period', () => {
    // §4.2: an envelope "usually has no period"; an "at least" budget's leftover
    // is doing better than its target.
    const income = {
      limit_kind: 'at_least' as const,
      limit: 2000,
      carry_over: carry({ leftover: sendTo('Vacation') }),
    }
    const ledger = run([
      budget('Income', [
        month('2026-10', { ...income, counted: 2300 }),
        month('2026-11', { ...income, counted: 2100 }),
      ]),
      budget('Vacation', [p('2026-01-01', null, { limit: null })]),
    ])
    expectPeriod(ledger, 'Income', '2026-10-01', { result: 300, sent: [['Vacation', 300]] })
    expectPeriod(ledger, 'Income', '2026-11-01', { result: 100, sent: [['Vacation', 100]] })
    expectPeriod(ledger, 'Vacation', '2026-01-01', {
      carried_in: 400,
      available: 400,
      result: 400,
      kept: 400,
      sent: [],
      dropped: 0,
      closed: false,
    })
  })

  it('lets budgets feed each other in a circle', () => {
    const ledger = run([
      budget('A', [
        month('2026-10', { counted: 60, carry_over: carry({ leftover: sendTo('B') }) }),
        month('2026-11', { carry_over: carry({ leftover: sendTo('B') }) }),
      ]),
      budget('B', [
        month('2026-10', { counted: 70, carry_over: carry({ leftover: sendTo('A') }) }),
        month('2026-11', { carry_over: carry({ leftover: sendTo('A') }) }),
      ]),
    ])
    expectPeriod(ledger, 'A', '2026-10-01', { result: 40, sent: [['B', 40]] })
    expectPeriod(ledger, 'B', '2026-10-01', { result: 30, sent: [['A', 30]] })
    expectPeriod(ledger, 'A', '2026-11-01', { carried_in: 30, available: 130 })
    expectPeriod(ledger, 'B', '2026-11-01', { carried_in: 40, available: 140 })
  })

  it('lets weekly and monthly budgets feed each other in a circle', () => {
    // A's first week ends on 1 Nov, after B's October: B's carry lands in it on
    // 1 Nov, and A's carries land in B's November on 2 and 9 Nov.
    const toB = carry({ leftover: sendTo('B') })
    const ledger = run([
      budget('A', [
        p('2026-10-26', '2026-11-01', { counted: 60, carry_over: toB }),
        p('2026-11-02', '2026-11-08', { counted: 90, carry_over: toB }),
      ]),
      budget('B', [
        month('2026-10', { counted: 70, carry_over: carry({ leftover: sendTo('A') }) }),
        month('2026-11', { carry_over: carry({ leftover: sendTo('A') }) }),
      ]),
    ])
    expectPeriod(ledger, 'B', '2026-10-01', { result: 30, sent: [['A', 30]] })
    expectPeriod(ledger, 'A', '2026-10-26', {
      carried_in: 30,
      available: 130,
      result: 70,
      sent: [['B', 70]],
    })
    expectPeriod(ledger, 'A', '2026-11-02', { carried_in: 0, result: 10, sent: [['B', 10]] })
    // B's November leftover would land on 1 Dec, where A has no period: it stays dropped.
    expectPeriod(ledger, 'B', '2026-11-01', {
      carried_in: 80,
      available: 180,
      result: 180,
      sent: [],
      dropped: 180,
    })
  })

  it('sends to its own next period like to any other budget', () => {
    const c = carry({ leftover: sendTo('A') })
    const ledger = run([
      budget('A', [
        month('2026-10', { counted: 60, carry_over: c }),
        month('2026-11', { carry_over: c }),
      ]),
    ])
    expectPeriod(ledger, 'A', '2026-10-01', { result: 40, kept: 0, sent: [['A', 40]] })
    expectPeriod(ledger, 'A', '2026-11-01', { pile_at_start: 0, carried_in: 40, available: 140 })
  })

  it('drops a carry toward an archived budget', () => {
    const ledger = run([
      budget('A', [
        month('2026-10', { counted: 60, carry_over: carry({ leftover: sendTo('B') }) }),
      ]),
      budget('B', [month('2026-10'), month('2026-11')], '2026-11-01'),
    ])
    expectPeriod(ledger, 'A', '2026-10-01', { result: 40, sent: [], kept: 0, dropped: 40 })
    expectPeriod(ledger, 'B', '2026-11-01', { carried_in: 0, available: 100 })
  })

  it('carries toward a budget archived after the landing day', () => {
    const ledger = run([
      budget('A', [
        month('2026-10', { counted: 60, carry_over: carry({ leftover: sendTo('B') }) }),
      ]),
      budget('B', [month('2026-10'), month('2026-11')], '2026-11-02'),
    ])
    expectPeriod(ledger, 'A', '2026-10-01', { sent: [['B', 40]], dropped: 0 })
    expectPeriod(ledger, 'B', '2026-11-01', { carried_in: 40 })
  })

  it('drops a carry toward a budget with no period on the landing day', () => {
    const ledger = run([
      budget('A', [
        month('2026-10', { counted: 60, carry_over: carry({ leftover: sendTo('B') }) }),
      ]),
      budget('B', [month('2026-10')]),
    ])
    expectPeriod(ledger, 'A', '2026-10-01', { result: 40, sent: [], kept: 0, dropped: 40 })
    expectPeriod(ledger, 'B', '2026-10-01', { carried_in: 0 })
  })

  it('drops a carry without a rate and names the currency', () => {
    const ledger = run([
      budget('A', [
        month('2026-10', { counted: 60, carry_over: carry({ leftover: sendTo('B') }) }),
      ]),
      budget('B', [month('2026-10', { currency: 'GEL' }), month('2026-11', { currency: 'GEL' })]),
    ])
    expectPeriod(ledger, 'A', '2026-10-01', { result: 40, sent: [], kept: 0, dropped: 40 })
    expectPeriod(ledger, 'B', '2026-11-01', { carried_in: 0 })
    expect(ledger.missing_rates).toEqual(['EUR'])
  })
})

describe('computeLedger: open-ended periods (design §6.3, §8)', () => {
  it('never carries out of an open-ended period', () => {
    const ledger = run([budget('A', [p('2026-03-01', null, { counted: 60 })])])
    expectPeriod(ledger, 'A', '2026-03-01', {
      result: 40,
      kept: 40,
      sent: [],
      dropped: 0,
      closed: false,
    })
  })

  it('keeps an open-ended period’s result whatever its carry rule', () => {
    const ledger = run([
      budget('A', [
        p('2026-03-01', null, { counted: 130, carry_over: carry({ overspend: sendTo('B') }) }),
      ]),
      budget('B', [month('2026-10'), month('2026-11')]),
    ])
    expectPeriod(ledger, 'A', '2026-03-01', { result: -30, kept: -30, sent: [], dropped: 0 })
    expectPeriod(ledger, 'B', '2026-10-01', { carried_in: 0 })
    expectPeriod(ledger, 'B', '2026-11-01', { carried_in: 0 })
  })
})
