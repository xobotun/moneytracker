import { describe, expect, it } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import { asShortId, type ShortId } from '@/db/shortId'
import { budgetPeriodsBetween, budgetSpans } from '../budgetPeriods'
import { daysBetween, type PeriodContext } from '../periods'
import type { BudgetSettings, PeriodDefinition, PeriodRange } from '../types'

const EUR = (units: number) => moneyAmount(units * 100, 2, 'EUR')

/** A budget's settings on the named period `periodId`; null = no period. */
function S(periodId: string | null): BudgetSettings {
  return {
    flow: 'spending',
    rule: { type: 'everything' },
    into_accounts: [],
    limit_kind: 'at_most',
    limit: EUR(700),
    currency: 'EUR',
    period_id: periodId === null ? null : asShortId(periodId),
    options: {
      date: 'accounted',
      refunds: 'subtract',
      later_dated: true,
      amount_side: 'auto',
      interest: false,
    },
    prorate_cut_short: true,
    pace: 'straight',
    carry_over: { leftover: { to: 'drop' }, overspend: { to: 'drop' }, expiry: { kind: 'never' } },
  }
}

// 'month' = calendar months; 'week' = calendar weeks from Monday.
const DEFINITIONS: Record<string, PeriodDefinition> = {
  month: {
    kind: 'months',
    every: 1,
    day: 1,
    anchor: '2020-01',
    weekend_shift: 'none',
    weekend: [6, 7],
    salary: null,
  },
  week: {
    kind: 'calendar_weeks',
    every: 1,
    week_start: 1,
    cut_at_month_end: false,
    anchor: '2026-11-02',
  },
}

function ctxFor(periodId: ShortId): PeriodContext {
  const definition = DEFINITIONS[periodId]
  if (!definition) throw new Error(`no period ${periodId}`)
  return {
    versions: [{ from: '2020-01-01', value: definition }],
    starts: [],
    budgetId: null,
    salaryDays: [],
    journeyDates: () => null,
    today: '2026-11-14',
  }
}

function r(start: string, end: string, over: Partial<PeriodRange> = {}): PeriodRange {
  return {
    start,
    end,
    cut_short: false,
    full_days: daysBetween(start, end),
    estimated: false,
    ...over,
  }
}

describe("a budget's periods", () => {
  it('starts a budget created inside a calendar month cut short', () => {
    const spans = budgetSpans([{ from: '2026-11-14', value: S('month') }])
    expect(spans).toEqual([{ from: '2026-11-14', to: null, period_id: 'month' }])
    expect(budgetPeriodsBetween(spans, ctxFor, '2026-11-01', '2026-12-31')).toEqual([
      r('2026-11-14', '2026-11-30', { cut_short: true, full_days: 30 }),
      r('2026-12-01', '2026-12-31'),
    ])
  })

  it('ends the period on the day before an archive', () =>
    expect(
      budgetPeriodsBetween(
        budgetSpans([
          { from: '2026-10-01', value: S('month') },
          { from: '2026-11-15', value: null },
        ]),
        ctxFor,
        '2026-10-01',
        '2026-12-31',
      ),
    ).toEqual([
      r('2026-10-01', '2026-10-31'),
      r('2026-11-01', '2026-11-14', { cut_short: true, full_days: 30 }),
    ]))

  it('cuts both sides of a period switch', () =>
    expect(
      budgetPeriodsBetween(
        budgetSpans([
          { from: '2026-10-01', value: S('month') },
          { from: '2026-11-10', value: S('week') },
        ]),
        ctxFor,
        '2026-11-01',
        '2026-11-22',
      ),
    ).toEqual([
      r('2026-11-01', '2026-11-09', { cut_short: true, full_days: 30 }),
      r('2026-11-10', '2026-11-15', { cut_short: true, full_days: 7 }),
      r('2026-11-16', '2026-11-22'),
    ]))

  it('gives no period one open-ended range', () =>
    expect(
      budgetPeriodsBetween(
        budgetSpans([{ from: '2026-03-01', value: S(null) }]),
        ctxFor,
        '2026-11-01',
        '2026-11-30',
      ),
    ).toEqual([
      { start: '2026-03-01', end: null, cut_short: false, full_days: null, estimated: false },
    ]))

  it('gives an archived budget with no period its whole stretch, not cut short', () =>
    expect(
      budgetPeriodsBetween(
        budgetSpans([
          { from: '2026-03-01', value: S(null) },
          { from: '2026-11-15', value: null },
        ]),
        ctxFor,
        '2026-11-01',
        '2026-11-30',
      ),
    ).toEqual([r('2026-03-01', '2026-11-14')]))

  it('joins versions on one period into one span and splits at a gap', () => {
    expect(
      budgetSpans([
        { from: '2026-10-01', value: S('month') },
        { from: '2026-11-01', value: { ...S('month'), limit: EUR(800) } },
      ]),
    ).toHaveLength(1)
    expect(
      budgetSpans([
        { from: '2026-10-01', value: S('month') },
        { from: '2026-11-01', value: null },
        { from: '2026-12-01', value: S('month') },
      ]),
    ).toEqual([
      { from: '2026-10-01', to: '2026-11-01', period_id: 'month' },
      { from: '2026-12-01', to: null, period_id: 'month' },
    ])
  })
})
