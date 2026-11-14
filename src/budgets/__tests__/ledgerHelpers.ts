import { expect } from 'vitest'
import { asShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import type { CarryOver, CarryRule } from '../types'
import {
  computeLedger,
  type LedgerBudgetInput,
  type LedgerMove,
  type LedgerPeriod,
  type LedgerPeriodInput,
  type LedgerResult,
} from '../piles'

// Builders and checks shared by piles.spec.ts and moves.spec.ts: the ledger's
// inputs (periods, budgets, moves, carry-over rules, rate lookups) and `run`,
// which computes the ledger and checks the interface's identities on every
// period before a test looks at its own numbers.

export type Convert = (value: number, from: string, to: string, day: string) => number | null

export const DROP: CarryOver = {
  leftover: { to: 'drop' },
  overspend: { to: 'drop' },
  expiry: { kind: 'never' },
}
export const OWN: CarryRule = { to: 'own', cap: null, past_cap: { to: 'drop' } }

export function carry(over: Partial<CarryOver>): CarryOver {
  return { ...DROP, ...over }
}

export function sendTo(budgetId: string): CarryRule {
  return { to: 'budget', budget_id: asShortId(budgetId) }
}

function daysIn(start: string, end: string): number {
  const ms = Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)
  return Math.round(ms / 86_400_000) + 1
}

/** A period from `start` to `end` (both included; null = open-ended), not cut short. */
export function p(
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
export function month(yearMonth: string, over: Partial<LedgerPeriodInput> = {}): LedgerPeriodInput {
  const year = Number(yearMonth.slice(0, 4))
  const monthNumber = Number(yearMonth.slice(5, 7))
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
  return p(`${yearMonth}-01`, `${yearMonth}-${String(lastDay).padStart(2, '0')}`, over)
}

export function budget(
  id: string,
  periods: LedgerPeriodInput[],
  archivedFrom: string | null = null,
): LedgerBudgetInput {
  return { budget_id: asShortId(id), periods, archived_from: archivedFrom }
}

/** A move; a side left out is Outside. */
export function move(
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
export const same: Convert = (value, from, to) => (from === to ? value : null)

const near = (actual: number, expected: number, label: string) =>
  expect(actual, label).toBeCloseTo(expected, 9)

/**
 * Computes the ledger as of `asOf` (the day shown; today unless given) and
 * checks, for every period of every budget, the identities of the interface:
 * credit, available and result by their formulas, result = kept + Σ sent +
 * dropped, and closed = end < today.
 */
export function run(
  budgets: LedgerBudgetInput[],
  moves: LedgerMove[] = [],
  today = '2027-06-30',
  convert: Convert = same,
  asOf = today,
): LedgerResult {
  const ledger: LedgerResult = computeLedger({ budgets, moves, convert, today, as_of: asOf })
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

/** A budget's period, found by its first day: for checks that must be exact, not close. */
export function periodOf(ledger: LedgerResult, budgetId: string, start: string): LedgerPeriod {
  const periods: LedgerPeriod[] = ledger.budgets.get(asShortId(budgetId)) ?? []
  const found = periods.find((x: LedgerPeriod) => x.period.start === start)
  if (!found) throw new Error(`${budgetId} has no period starting ${start}`)
  return found
}

export interface Expected {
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

/** Checks the named fields of a budget's period, found by its first day. */
export function expectPeriod(
  ledger: LedgerResult,
  budgetId: string,
  start: string,
  expected: Expected,
): void {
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
