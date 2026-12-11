import { describe, expect, it } from 'vitest'
import { asShortId } from '@/db/shortId'
import { addDays } from '@/money/dates'
import {
  daysBetween,
  followedStart,
  nearestPeriodStart,
  periodAt,
  periodsBetween,
  type PeriodContext,
} from '../periods'
import type { PeriodDefinition, PeriodRange, SalarySearch, StartRuns } from '../types'
import { CALENDAR_MONTH, CALENDAR_WEEK } from './fixtures'

type MonthsDefinition = Extract<PeriodDefinition, { kind: 'months' }>
type JourneyDates = ReturnType<PeriodContext['journeyDates']>

const SALARY: SalarySearch = { rule: { type: 'everything' }, days_before: 7, days_after: 7 }

function month25(
  shift: MonthsDefinition['weekend_shift'] = 'previous',
  salary: SalarySearch | null = null,
): MonthsDefinition {
  return {
    kind: 'months',
    every: 1,
    day: 25,
    anchor: '2020-01',
    weekend_shift: shift,
    weekend: [6, 7],
    salary,
  }
}

function ctx(def: PeriodDefinition, over: Partial<PeriodContext> = {}): PeriodContext {
  return {
    versions: [{ from: '2020-01-01', value: def }],
    starts: [],
    budgetId: null,
    salaryDays: [],
    journeyDates: () => null,
    today: '2026-11-14',
    ...over,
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

describe('calendar periods', () => {
  it('counts days inclusively', () => {
    // r() builds its full_days with daysBetween, so it is pinned here first
    expect(daysBetween('2026-11-01', '2026-11-30')).toBe(30)
    expect(daysBetween('2025-10-24', '2025-11-24')).toBe(32)
  })

  it('moves a payday on Saturday 25 Oct 2025 to Friday 24 Oct', () =>
    expect(periodAt(ctx(month25()), '2025-10-30')).toEqual(r('2025-10-24', '2025-11-24'))) // full_days 32

  it('shifts to the next working day or not at all', () => {
    expect(periodAt(ctx(month25('next')), '2025-10-30')!.start).toBe('2025-10-27')
    expect(periodAt(ctx(month25('none')), '2025-10-30')!.start).toBe('2025-10-25')
  })

  it('takes a month day past the end as the last day', () => {
    const def = { ...month25('none'), day: 31 }
    expect(periodAt(ctx(def), '2026-02-15')).toEqual(r('2026-01-31', '2026-02-27'))
    expect(periodAt(ctx(def), '2026-02-28')).toEqual(r('2026-02-28', '2026-03-30'))
  })

  it('counts every 3 months from the anchor, before it too', () => {
    const q = { ...month25('none'), day: 1, every: 3, anchor: '2026-01' }
    expect(periodAt(ctx(q), '2026-11-14')).toEqual(r('2026-10-01', '2026-12-31'))
    expect(periodAt(ctx(q), '2025-12-01')).toEqual(r('2025-10-01', '2025-12-31'))
  })

  it('puts Feb 29 on Feb 28 in other years', () => {
    const y: PeriodDefinition = { kind: 'years', every: 1, month: 2, day: 29, anchor: 2024 }
    expect(periodAt(ctx(y), '2025-06-01')).toEqual(r('2025-02-28', '2026-02-27'))
    expect(periodAt(ctx(y), '2024-03-01')).toEqual(r('2024-02-29', '2025-02-27'))
  })

  it('chains days, before the anchor too', () => {
    const d: PeriodDefinition = { kind: 'days', every: 10, anchor: '2026-11-01' }
    expect(periodAt(ctx(d), '2026-11-14')).toEqual(r('2026-11-11', '2026-11-20'))
    expect(periodAt(ctx(d), '2026-10-25')).toEqual(r('2026-10-22', '2026-10-31'))
  })

  it('chains weeks', () =>
    expect(
      periodAt(ctx({ kind: 'week_chain', every: 2, anchor: '2026-11-02' }), '2026-11-20'),
    ).toEqual(r('2026-11-16', '2026-11-29')))

  it('cuts calendar weeks at the month end', () => {
    const w: PeriodDefinition = {
      kind: 'calendar_weeks',
      every: 1,
      week_start: 1,
      cut_at_month_end: true,
      anchor: '2026-11-02',
    }
    expect(periodAt(ctx(w), '2026-11-14')).toEqual(r('2026-11-09', '2026-11-15'))
    expect(periodAt(ctx(w), '2026-11-30')).toEqual(
      r('2026-11-30', '2026-11-30', { cut_short: true, full_days: 7 }),
    )
    expect(periodAt(ctx(w), '2026-12-01')).toEqual(
      r('2026-12-01', '2026-12-06', { cut_short: true, full_days: 7 }),
    )
  })

  it('leaves a calendar week that fits its month whole', () => {
    const w: PeriodDefinition = {
      kind: 'calendar_weeks',
      every: 1,
      week_start: 1,
      cut_at_month_end: true,
      anchor: '2026-11-02',
    }
    expect(periodAt(ctx(w), '2026-06-03')).toEqual(r('2026-06-01', '2026-06-07')) // starts on the 1st
    expect(periodAt(ctx(w), '2026-05-30')).toEqual(r('2026-05-25', '2026-05-31')) // ends on the 31st
  })

  it('restarts month weeks on the 1st', () => {
    const m = ctx({ kind: 'month_weeks' })
    expect(periodAt(m, '2026-11-22')).toEqual(r('2026-11-22', '2026-11-28'))
    expect(periodAt(m, '2026-11-29')).toEqual(
      r('2026-11-29', '2026-11-30', { cut_short: true, full_days: 7 }),
    )
    expect(periodsBetween(m, '2026-02-01', '2026-02-28').slice(-1)[0]).toEqual(
      r('2026-02-22', '2026-02-28'),
    )
  })
})

describe('one-off periods', () => {
  it('gives a date range one period', () => {
    const c = ctx({ kind: 'range', start: '2026-12-20', end: '2027-01-05' })
    expect(periodAt(c, '2026-12-25')).toEqual(r('2026-12-20', '2027-01-05')) // full_days 17
    expect(periodAt(c, '2027-01-06')).toBeNull()
  })

  it("TZ-09.3 takes a journey's dates", () => {
    const j = (dates: JourneyDates) =>
      ctx({ kind: 'journey', journey_id: asShortId('lisbon') }, { journeyDates: () => dates })
    expect(periodAt(j({ start: '2026-06-01', end: '2026-06-10' }), '2026-06-05')).toEqual(
      r('2026-06-01', '2026-06-10'),
    )
    expect(periodAt(j({ start: '2026-06-01', end: null }), '2026-07-01')).toEqual({
      start: '2026-06-01',
      end: null,
      cut_short: false,
      full_days: null,
      estimated: false,
    })
    expect(periodAt(j(null), '2026-06-05')).toBeNull()
  })

  it('splits a one-off at a manual start inside it, both pieces cut short, and ignores one outside it', () => {
    const split = (runs: StartRuns) =>
      periodsBetween(
        ctx(
          { kind: 'range', start: '2026-12-20', end: '2027-01-05' },
          {
            starts: [
              { budget_id: null, date: '2026-12-28', runs },
              { budget_id: null, date: '2027-02-01', runs },
            ],
          },
        ),
        '2026-12-01',
        '2027-02-28',
      )
    const pieces = [
      r('2026-12-20', '2026-12-27', { cut_short: true, full_days: 17 }),
      r('2026-12-28', '2027-01-05', { cut_short: true, full_days: 17 }),
    ]
    expect(split('to_period_end')).toEqual(pieces)
    // A one-off has no length to repeat: one full period (made on another device) splits it the same.
    expect(split('one_period')).toEqual(pieces)
    // A journey with no end yet has no length to prorate against.
    const open = ctx(
      { kind: 'journey', journey_id: asShortId('lisbon') },
      {
        journeyDates: () => ({ start: '2026-06-01', end: null }),
        starts: [{ budget_id: null, date: '2026-06-10' }],
      },
    )
    expect(periodsBetween(open, '2026-06-01', '2026-07-01')).toEqual([
      r('2026-06-01', '2026-06-09'),
      { start: '2026-06-10', end: null, cut_short: false, full_days: null, estimated: false },
    ])
  })
})

describe('salary months', () => {
  it('starts on the salary day inside the window', () => {
    const c = ctx(month25('previous', SALARY), {
      salaryDays: ['2025-09-25', '2025-10-23', '2025-11-25'],
      today: '2025-12-01',
    })
    expect(periodAt(c, '2025-10-23')).toEqual(r('2025-10-23', '2025-11-24'))
    expect(periodAt(c, '2025-10-22')!.start).toBe('2025-09-25')
  })

  it('a salary that never arrives starts the period on the expected day', () => {
    // Review focus 3
    const c = ctx(month25('previous', SALARY), {
      salaryDays: ['2025-09-25', '2025-11-25'],
      today: '2025-12-01',
    })
    expect(periodAt(c, '2025-10-30')).toEqual(r('2025-10-24', '2025-11-24'))
  })

  it('lets the running period run on while a late salary is awaited', () => {
    const c = ctx(month25('previous', SALARY), { salaryDays: ['2025-09-25'], today: '2025-10-28' })
    expect(periodAt(c, '2025-10-28')).toEqual(r('2025-09-25', '2025-10-28', { estimated: true }))
    expect(periodAt(c, '2025-10-29')).toEqual(r('2025-10-29', '2025-11-24', { estimated: true }))
  })

  it('estimates the boundary before the expected day while the window is open', () => {
    const c = ctx(month25('previous', SALARY), { salaryDays: ['2025-09-25'], today: '2025-10-20' })
    expect(periodAt(c, '2025-10-20')).toEqual(r('2025-09-25', '2025-10-23', { estimated: true }))
    expect(periodAt(c, '2025-11-01')).toEqual(r('2025-10-24', '2025-11-24', { estimated: true }))
  })

  it('starts on a salary that came after the expected day', () => {
    const c = ctx(month25('previous', SALARY), {
      salaryDays: ['2025-09-25', '2025-10-29'],
      today: '2025-11-05',
    })
    expect(periodAt(c, '2025-10-28')).toEqual(r('2025-09-25', '2025-10-28'))
    expect(periodAt(c, '2025-10-29')!.start).toBe('2025-10-29')
  })

  it('takes a salary booked ahead of today as arrived', () => {
    const c = ctx(month25('previous', SALARY), {
      salaryDays: ['2025-09-25', '2025-10-22'],
      today: '2025-10-20',
    })
    expect(periodAt(c, '2025-10-20')).toEqual(r('2025-09-25', '2025-10-21'))
    expect(periodAt(c, '2025-11-01')).toEqual(r('2025-10-22', '2025-11-24', { estimated: true }))
  })

  it('does not estimate a boundary a definition change sets', () => {
    const c = ctx(month25('previous', SALARY), {
      versions: [
        { from: '2020-01-01', value: month25('previous', SALARY) },
        { from: '2025-10-20', value: month25('none') },
      ],
      salaryDays: ['2025-09-25'],
      today: '2025-10-28',
    })
    // Uncut, the running period would be Sep 25 – Oct 28, its end an estimate.
    expect(periodAt(c, '2025-10-10')).toEqual(
      r('2025-09-25', '2025-10-19', { cut_short: true, full_days: 34 }),
    )
  })
})

describe('manual starts', () => {
  const start = (date: string, runs?: StartRuns) => ({ budget_id: null, date, runs })
  const cut = (startDay: string, end: string, full_days: number) =>
    r(startDay, end, { cut_short: true, full_days })

  it("a manual start runs to the period's end, both pieces cut short", () =>
    expect(
      periodsBetween(
        ctx(CALENDAR_MONTH, { starts: [start('2026-11-18')] }),
        '2026-11-01',
        '2026-12-31',
      ),
    ).toEqual([
      cut('2026-11-01', '2026-11-17', 30),
      cut('2026-11-18', '2026-11-30', 30),
      r('2026-12-01', '2026-12-31'),
    ]))

  it('one full period, then back to the rule', () => {
    expect(
      periodsBetween(
        ctx(CALENDAR_MONTH, { starts: [start('2026-11-18', 'one_period')] }),
        '2026-11-01',
        '2027-01-31',
      ),
    ).toEqual([
      cut('2026-11-01', '2026-11-17', 30),
      r('2026-11-18', '2026-12-17'),
      cut('2026-12-18', '2026-12-31', 31),
      r('2027-01-01', '2027-01-31'),
    ])
    // A weekly period started on a Wednesday never makes a fortnight.
    const weekly = periodsBetween(
      ctx(CALENDAR_WEEK, { starts: [start('2026-11-18', 'one_period')] }),
      '2026-11-16',
      '2026-12-06',
    )
    expect(weekly).toEqual([
      cut('2026-11-16', '2026-11-17', 7),
      r('2026-11-18', '2026-11-24'),
      cut('2026-11-25', '2026-11-29', 7),
      r('2026-11-30', '2026-12-06'),
    ])
    expect(Math.max(...weekly.map((x) => daysBetween(x.start, x.end!)))).toBe(7)
  })

  it('one full period ends the day before the same day a period later, or on the last day of a month without it', () => {
    const one = (def: PeriodDefinition, day: string) =>
      periodAt(ctx(def, { starts: [start(day, 'one_period')] }), day)
    // E5 review M1: from the 29th to the 31st, a month without that day ends the period, so
    // no one-day period is left at its end.
    expect(one(CALENDAR_MONTH, '2027-01-31')).toEqual(r('2027-01-31', '2027-02-28'))
    expect(one(CALENDAR_MONTH, '2027-01-29')).toEqual(r('2027-01-29', '2027-02-28'))
    expect(one(CALENDAR_MONTH, '2027-01-28')).toEqual(r('2027-01-28', '2027-02-27'))
    expect(
      periodsBetween(
        ctx(CALENDAR_MONTH, { starts: [start('2026-10-31', 'one_period')] }),
        '2026-10-31',
        '2026-12-31',
      ),
    ).toEqual([r('2026-10-31', '2026-11-30'), r('2026-12-01', '2026-12-31')])
    expect(one({ ...month25('none'), day: 1, every: 3 }, '2026-11-18')).toEqual(
      r('2026-11-18', '2027-02-17'),
    )
    expect(one({ kind: 'years', every: 1, month: 1, day: 1, anchor: 2020 }, '2028-02-29')).toEqual(
      r('2028-02-29', '2029-02-28'),
    )
    expect(one({ kind: 'month_weeks' }, '2026-11-03')).toEqual(r('2026-11-03', '2026-11-09'))
    expect(one({ ...CALENDAR_WEEK, every: 2 }, '2026-11-18')).toEqual(r('2026-11-18', '2026-12-01'))
  })

  // E5 re-review, minor: a period on the 31st starts on 30 Nov, its clamped day. One full
  // period from there is that regular range, with no one-day period after it.
  it('one full period from a clamped regular start runs to the next regular start', () => {
    const on31st: MonthsDefinition = { ...month25('none'), day: 31 }
    const fromNov30 = ctx(on31st, { starts: [start('2026-11-30', 'one_period')] })
    expect(periodsBetween(fromNov30, '2026-11-30', '2027-01-30')).toEqual([
      r('2026-11-30', '2026-12-30'),
      r('2026-12-31', '2027-01-30'),
    ])
    const leapDay = { kind: 'years', every: 1, month: 2, day: 29, anchor: 2020 } as const
    const fromFeb28 = ctx(leapDay, { starts: [start('2027-02-28', 'one_period')] })
    expect(periodsBetween(fromFeb28, '2027-02-28', '2028-02-29')).toEqual([
      r('2027-02-28', '2028-02-28'),
      r('2028-02-29', '2029-02-27'),
    ])
  })

  // E5 re-review 2, minors: one full period from a regular start is that regular range, so a
  // start the weekend moved, or a month day past a month's end, leaves no short period after it.
  it('one full period from a start the weekend moved is its regular range', () => {
    // The 25th, moved off Sunday 25 Oct to Friday 23 Oct: Oct 23 – Nov 24, then Nov 25.
    const fromShifted = ctx(month25('previous'), { starts: [start('2026-10-23', 'one_period')] })
    expect(periodsBetween(fromShifted, '2026-10-23', '2026-12-24')).toEqual([
      r('2026-10-23', '2026-11-24'),
      r('2026-11-25', '2026-12-24'),
    ])
  })

  it("one full period from a period's own start on the 31st keeps the next month's start", () => {
    // From 31 Oct to 29 Nov: 30 Nov, the clamped 31st, starts the next period.
    const on31st: MonthsDefinition = { ...month25('none'), day: 31 }
    const fromOct31 = ctx(on31st, { starts: [start('2026-10-31', 'one_period')] })
    expect(periodsBetween(fromOct31, '2026-10-31', '2026-12-30')).toEqual([
      r('2026-10-31', '2026-11-29'),
      r('2026-11-30', '2026-12-30'),
    ])
  })

  it('one full period from a start whose regular range the calendar cuts is a whole period', () => {
    const cutWeeks = ctx(
      { ...CALENDAR_WEEK, cut_at_month_end: true },
      { starts: [start('2026-11-30', 'one_period')] },
    )
    expect(periodAt(cutWeeks, '2026-11-30')).toEqual(r('2026-11-30', '2026-12-06'))
  })

  // 25 Oct 2026 is a Sunday, so these use weekend_shift 'none'.
  it('no longer skips the regular start after a late manual start: both pieces cut short', () =>
    expect(
      periodsBetween(
        ctx(month25('none'), { starts: [start('2026-11-20')] }),
        '2026-10-25',
        '2026-12-31',
      ),
    ).toEqual([
      cut('2026-10-25', '2026-11-19', 31),
      cut('2026-11-20', '2026-11-24', 31),
      r('2026-11-25', '2026-12-24'),
      r('2026-12-25', '2027-01-24'),
    ]))

  it('an early manual start keeps the next regular start, both pieces cut short', () =>
    expect(
      periodsBetween(
        ctx(month25('none'), { starts: [start('2026-11-02')] }),
        '2026-10-25',
        '2026-12-24',
      ),
    ).toEqual([
      cut('2026-10-25', '2026-11-01', 31),
      cut('2026-11-02', '2026-11-24', 31),
      r('2026-11-25', '2026-12-24'),
    ]))

  it('TZ-07.7 a later manual start cuts a full period short, which keeps its own length', () =>
    expect(
      periodsBetween(
        ctx(CALENDAR_MONTH, {
          starts: [start('2026-11-18', 'one_period'), start('2026-12-05')],
        }),
        '2026-11-01',
        '2027-01-31',
      ),
    ).toEqual([
      cut('2026-11-01', '2026-11-17', 30),
      cut('2026-11-18', '2026-12-04', 30),
      cut('2026-12-05', '2026-12-31', 31),
      r('2027-01-01', '2027-01-31'),
    ]))

  it('changes nothing with a manual start on a regular start', () =>
    expect(
      periodsBetween(
        ctx(month25('none'), { starts: [{ budget_id: null, date: '2026-11-25' }] }),
        '2026-10-25',
        '2026-12-24',
      ),
    ).toEqual([r('2026-10-25', '2026-11-24'), r('2026-11-25', '2026-12-24')]))

  // Plan call 62: a chain's own anchor stays; a manual start no longer moves it for good.
  const tenDays = (runs: StartRuns) =>
    periodsBetween(
      ctx(
        { kind: 'days', every: 10, anchor: '2026-11-01' },
        { starts: [start('2026-11-14', runs)] },
      ),
      '2026-11-11',
      '2026-12-10',
    )

  it("runs a chain's restarted range to the end of its own range, then back on its anchor", () =>
    expect(tenDays('to_period_end')).toEqual([
      cut('2026-11-11', '2026-11-13', 10),
      cut('2026-11-14', '2026-11-20', 10),
      r('2026-11-21', '2026-11-30'),
      r('2026-12-01', '2026-12-10'),
    ]))

  it('runs a chain one full period from the restart, then back on its anchor', () =>
    expect(tenDays('one_period')).toEqual([
      cut('2026-11-11', '2026-11-13', 10),
      r('2026-11-14', '2026-11-23'),
      cut('2026-11-24', '2026-11-30', 10),
      r('2026-12-01', '2026-12-10'),
    ]))

  it("on a day with a start for the whole period and the budget's own, the budget's says how long", () => {
    const both = ctx(CALENDAR_MONTH, {
      budgetId: asShortId('food'),
      starts: [
        { budget_id: asShortId('food'), date: '2026-11-18', runs: 'one_period' },
        { budget_id: null, date: '2026-11-18', runs: 'to_period_end' },
      ],
    })
    expect(periodAt(both, '2026-11-18')).toEqual(r('2026-11-18', '2026-12-17'))
  })

  it("ignores another budget's manual start", () =>
    expect(
      periodAt(
        ctx(month25('none'), {
          budgetId: asShortId('food'),
          starts: [{ budget_id: asShortId('gifts'), date: '2026-11-20' }],
        }),
        '2026-11-21',
      ),
    ).toEqual(r('2026-10-25', '2026-11-24')))
})

// Rule 4 and plan call 61: an earlier manual start never wins the nearest-start lookup that
// settings changes, period definitions, page orders, archives and switches saved for a period's
// start follow, so none of them is pulled back onto a restart.
describe('the nearest period start', () => {
  const restarted = (runs: StartRuns) =>
    ctx(CALENDAR_MONTH, { starts: [{ budget_id: null, date: '2026-11-18', runs }] })

  it('takes the first start after the restart for a day that starts a period without it', () => {
    expect(nearestPeriodStart(restarted('one_period'), '2026-12-01').day).toBe('2026-12-18')
    expect(nearestPeriodStart(restarted('to_period_end'), '2026-12-01').day).toBe('2026-12-01')
    // A second restart on 5 Dec cuts the full period: 1 Dec goes to the 5th.
    const twice = ctx(CALENDAR_MONTH, {
      starts: [
        { budget_id: null, date: '2026-11-18', runs: 'one_period' },
        { budget_id: null, date: '2026-12-05' },
      ],
    })
    expect(nearestPeriodStart(twice, '2026-12-01').day).toBe('2026-12-05')
    // Weeks cut at the month's end: a full week from Monday 30 Nov runs over the 1 Dec start.
    const cutWeeks = ctx(
      { ...CALENDAR_WEEK, cut_at_month_end: true },
      { starts: [{ budget_id: null, date: '2026-11-30', runs: 'one_period' }] },
    )
    expect(periodAt(cutWeeks, '2026-12-01')).toEqual(r('2026-11-30', '2026-12-06'))
    expect(nearestPeriodStart(cutWeeks, '2026-12-01').day).toBe('2026-12-07')
    // A salary's day is a start of its own: a full period over it sends it to the period after.
    const paid = ctx(month25('none', SALARY), {
      starts: [{ budget_id: null, date: '2026-11-10', runs: 'one_period' }],
      salaryDays: ['2026-10-23', '2026-11-23'],
      today: '2026-11-24',
    })
    expect(periodAt(paid, '2026-11-23')).toMatchObject({ start: '2026-11-10', end: '2026-12-09' })
    expect(nearestPeriodStart(paid, '2026-11-23')).toEqual({ day: '2026-12-10', estimated: false })
    // E5 re-review 4 (ruling): an archive, a switch, a definition or a page order saved on it
    // follows it there too.
    expect(followedStart(paid, '2026-11-23')).toEqual({ day: '2026-12-10', estimated: false })
  })

  // E5 re-review N1: a change saved "from the next period" while the salary was awaited is
  // on the expected payday (rule 3). A restart before it never takes it, however the salary comes.
  const restartedOn18 = (salaryDays: string[], today: string) =>
    ctx(month25('none', SALARY), {
      starts: [{ budget_id: null, date: '2026-11-18' }],
      salaryDays,
      today,
    })

  it('takes the late salary after a restart for the expected payday', () => {
    const arrived = restartedOn18(['2026-10-25', '2026-11-27'], '2026-11-28')
    expect(nearestPeriodStart(arrived, '2026-11-25')).toEqual({
      day: '2026-11-27',
      estimated: false,
    })
    expect(followedStart(arrived, '2026-11-25')).toEqual({ day: '2026-11-27', estimated: false })
  })

  it('takes tomorrow after a restart for the expected payday while the salary is awaited', () => {
    const awaited = restartedOn18(['2026-10-25'], '2026-11-26')
    expect(nearestPeriodStart(awaited, '2026-11-25')).toEqual({
      day: '2026-11-27',
      estimated: true,
    })
    expect(followedStart(awaited, '2026-11-25')).toEqual({ day: '2026-11-27', estimated: true })
  })

  it('takes the period after one full period over an early salary for the expected payday', () => {
    const early = ctx(month25('none', SALARY), {
      starts: [{ budget_id: null, date: '2026-11-10', runs: 'one_period' }],
      salaryDays: ['2026-10-25', '2026-11-23'],
      today: '2026-11-24',
    })
    expect(periodAt(early, '2026-11-25')).toMatchObject({ start: '2026-11-10', end: '2026-12-09' })
    expect(nearestPeriodStart(early, '2026-11-25').day).toBe('2026-12-10')
    expect(followedStart(early, '2026-11-25')?.day).toBe('2026-12-10')
  })

  // Coordinator's ruling, 18 Nov: only a day that is a start of its own is kept off a restart;
  // any other day a restart holds goes by the nearest-start rule (call 47).
  it('takes the nearest start for any other day a restart holds', () => {
    expect(nearestPeriodStart(restarted('to_period_end'), '2026-11-20').day).toBe('2026-11-18')
    // Inside one full period from 18 Nov: 2 Dec is nearer the restart, 10 Dec the 18 Dec start.
    expect(nearestPeriodStart(restarted('one_period'), '2026-12-02').day).toBe('2026-11-18')
    expect(nearestPeriodStart(restarted('one_period'), '2026-12-10').day).toBe('2026-12-18')
  })

  // E5 re-review 2, N2 (the ruling amended): a day only an earlier restart made a start (18 Dec,
  // after a full period from 18 Nov) goes to the first start after the restart that made it, a
  // later restart here, however near the next regular start is, and so does what follows a
  // period's start.
  it('takes the later restart covering a start only an earlier restart made', () => {
    const later = (day: string, runs: StartRuns = 'to_period_end') =>
      ctx(CALENDAR_MONTH, {
        starts: [
          { budget_id: null, date: '2026-11-18', runs: 'one_period' },
          { budget_id: null, date: day, runs },
        ],
      })
    expect(nearestPeriodStart(later('2026-12-05'), '2026-12-18').day).toBe('2026-12-05')
    expect(nearestPeriodStart(later('2026-12-03'), '2026-12-18').day).toBe('2026-12-03')
    expect(nearestPeriodStart(later('2026-12-02', 'one_period'), '2026-12-18').day).toBe(
      '2026-12-02',
    )
    // On 1 Dec the later restart is a regular start: its range, all of December, is no manual one.
    expect(nearestPeriodStart(later('2026-12-01'), '2026-12-18').day).toBe('2026-12-01')
    // An archive, a switch, a definition or a page order saved for 18 Dec follows the same way.
    expect(followedStart(later('2026-12-03'), '2026-12-18')?.day).toBe('2026-12-03')
    expect(followedStart(later('2026-12-01'), '2026-12-18')?.day).toBe('2026-12-01')
  })

  // E5 re-review 3, N2b (the manager's final ruling): a day only an earlier restart made a start,
  // and no start any more, lands on the first start after the restart that made it, the start
  // that follows the stretch it closed, even when a regular start sits between that start and
  // the day: a second restart on 25 Nov, to the period's end, leaves 18 Dec in all of December.
  it('takes the first start after the restart that made it, inside the full period too', () => {
    const second = (day: string, runs: StartRuns) =>
      ctx(CALENDAR_MONTH, {
        starts: [
          { budget_id: null, date: '2026-11-18', runs: 'one_period' },
          { budget_id: null, date: day, runs },
        ],
      })
    for (const day of ['2026-11-19', '2026-11-25', '2026-11-30']) {
      for (const runs of ['to_period_end', 'one_period'] as const) {
        expect(nearestPeriodStart(second(day, runs), '2026-12-18').day, `${day} ${runs}`).toBe(day)
        expect(followedStart(second(day, runs), '2026-12-18')?.day, `${day} ${runs}`).toBe(day)
      }
    }
    // Weeks: a full week from Wednesday 18 Nov makes Wednesday 25 Nov a start; a restart on
    // Friday 20 Nov ends at Sunday 22 Nov, and 25 Nov, in the regular week from 23 Nov, goes to it.
    const weeks = ctx(CALENDAR_WEEK, {
      starts: [
        { budget_id: null, date: '2026-11-18', runs: 'one_period' },
        { budget_id: null, date: '2026-11-20' },
      ],
    })
    expect(periodAt(weeks, '2026-11-25')).toEqual(r('2026-11-23', '2026-11-29'))
    expect(nearestPeriodStart(weeks, '2026-11-25').day).toBe('2026-11-20')
    expect(followedStart(weeks, '2026-11-25')?.day).toBe('2026-11-20')
  })

  it('takes the first start after the restart that made it, for three restarts in a row', () => {
    const three = (second: StartRuns, third: string) =>
      ctx(CALENDAR_MONTH, {
        starts: [
          { budget_id: null, date: '2026-11-18', runs: 'one_period' },
          { budget_id: null, date: '2026-11-25', runs: second },
          { budget_id: null, date: third },
        ],
      })
    for (const third of ['2026-12-03', '2026-12-10']) {
      expect(nearestPeriodStart(three('to_period_end', third), '2026-12-18').day).toBe('2026-11-25')
      expect(followedStart(three('to_period_end', third), '2026-12-18')?.day).toBe('2026-11-25')
    }
    // Two full periods, then a restart on 3 Dec: 18 Dec, made by the first, goes to 25 Nov; 25 Dec,
    // made by the second, goes to 3 Dec.
    const twoFull = three('one_period', '2026-12-03')
    expect(nearestPeriodStart(twoFull, '2026-12-18').day).toBe('2026-11-25')
    expect(nearestPeriodStart(twoFull, '2026-12-25').day).toBe('2026-12-03')
    expect(followedStart(twoFull, '2026-12-25')?.day).toBe('2026-12-03')
  })

  // E5 re-review 4: two full periods that end on the same day (from 29, 30 or 31 Jan, all to
  // 28 Feb) both make 1 Mar a start; the restart that made it is the later one, whose stretch it
  // closed, so a third restart on 10 Feb takes it, not the earlier full period's next start.
  it('takes the later of two full periods that end on the same day as the one that made it', () => {
    const fifteenth: MonthsDefinition = { ...month25('none'), day: 15 }
    const pairs = [
      ['2027-01-29', '2027-01-30'],
      ['2027-01-29', '2027-01-31'],
      ['2027-01-30', '2027-01-31'],
    ]
    for (const [first, second] of pairs) {
      for (const runs of ['to_period_end', 'one_period'] as const) {
        const c = ctx(fifteenth, {
          starts: [
            { budget_id: null, date: first!, runs: 'one_period' },
            { budget_id: null, date: second!, runs: 'one_period' },
            { budget_id: null, date: '2027-02-10', runs },
          ],
        })
        const label = `${first} ${second} ${runs}`
        expect(nearestPeriodStart(c, '2027-03-01').day, label).toBe('2027-02-10')
        expect(followedStart(c, '2027-03-01')?.day, label).toBe('2027-02-10')
      }
    }
  })

  it('counts one full period that is the regular range itself as no restart', () => {
    const december = ctx(CALENDAR_MONTH, {
      starts: [{ budget_id: null, date: '2026-12-01', runs: 'one_period' }],
    })
    expect(periodAt(december, '2026-12-10')).toEqual(r('2026-12-01', '2026-12-31'))
    expect(nearestPeriodStart(december, '2026-12-10').day).toBe('2026-12-01')
    expect(nearestPeriodStart(december, '2026-12-25').day).toBe('2027-01-01')
  })

  it('takes a manual start on the day itself, or after it', () => {
    expect(nearestPeriodStart(restarted('one_period'), '2026-11-18').day).toBe('2026-11-18')
    expect(nearestPeriodStart(restarted('to_period_end'), '2026-11-16').day).toBe('2026-11-18')
  })
})

// PERIOD-13.5, option A (Pavel, 2026-12-10; stories-build design §8.4): the payday is Wed
// 25 Nov 2026 and what was saved "from the next period" sits on it. An early salary replaced
// it, so it applies from the salary's day; a restart after that day never takes it off.
// Pavel: "new limits must apply on the 5-day period from 20th to 25th, and from 25th onwards
// too." The rows of the part 2 plan's Task A2 (the amounts are engine.spec.ts's).
describe('PERIOD-13.5 what was saved for the payday after an early salary and a restart', () => {
  type Start = PeriodContext['starts'][number]
  const whole = (date: string, runs: StartRuns = 'to_period_end'): Start => ({
    budget_id: null,
    date,
    runs,
  })
  /** October's salary on Fri 23 Oct (the 25th is a Sunday), November's on `salary`. */
  const paid = (salary: string, starts: Start[], today: string, budgetId: string | null = null) =>
    ctx(month25('previous', SALARY), {
      starts,
      salaryDays: ['2026-10-23', salary],
      today,
      budgetId: budgetId === null ? null : asShortId(budgetId),
    })
  const SALARY_DAY = { day: '2026-11-20', estimated: false }

  it('PERIOD-13.5 row 1: a restart on Thu 26 Nov leaves the payday on the early salary, 20 Nov', () => {
    const c = paid('2026-11-20', [whole('2026-11-26')], '2026-11-26')
    expect(periodAt(c, '2026-11-25')).toMatchObject({ start: '2026-11-20', end: '2026-11-25' })
    expect(nearestPeriodStart(c, '2026-11-25')).toEqual(SALARY_DAY)
    // An archive, a switch, a definition or a page order saved for it lands the same (row 7, 9).
    expect(followedStart(c, '2026-11-25')).toEqual(SALARY_DAY)
  })

  it('PERIOD-13.5 row 2: with no restart the payday lands on the early salary, as before', () => {
    const c = paid('2026-11-20', [], '2026-11-26')
    expect(nearestPeriodStart(c, '2026-11-25')).toEqual(SALARY_DAY)
    expect(followedStart(c, '2026-11-25')).toEqual(SALARY_DAY)
  })

  it('PERIOD-13.5 row 3: a restart between the salary and the payday leaves it on 20 Nov', () => {
    const c = paid('2026-11-20', [whole('2026-11-22')], '2026-11-26')
    expect(periodAt(c, '2026-11-20')).toMatchObject({ start: '2026-11-20', end: '2026-11-21' })
    expect(periodAt(c, '2026-11-25')).toMatchObject({ start: '2026-11-22', end: '2026-12-24' })
    expect(nearestPeriodStart(c, '2026-11-25')).toEqual(SALARY_DAY)
    expect(followedStart(c, '2026-11-25')).toEqual(SALARY_DAY)
  })

  it('PERIOD-13.5 row 4: a restart before the salary came keeps the landing it has', () => {
    // To the period's end from Wed 18 Nov: the salary's day still starts a period.
    const toEnd = paid('2026-11-20', [whole('2026-11-18')], '2026-11-26')
    expect(periodAt(toEnd, '2026-11-18')).toMatchObject({ start: '2026-11-18', end: '2026-11-19' })
    expect(nearestPeriodStart(toEnd, '2026-11-25')).toEqual(SALARY_DAY)
    // One full period from 18 Nov holds the salary's day, which starts nothing: the period after.
    const full = paid('2026-11-20', [whole('2026-11-18', 'one_period')], '2026-11-26')
    expect(periodAt(full, '2026-11-20')).toMatchObject({ start: '2026-11-18', end: '2026-12-17' })
    expect(nearestPeriodStart(full, '2026-11-25')).toEqual({ day: '2026-12-18', estimated: false })
    expect(followedStart(full, '2026-11-25')).toEqual({ day: '2026-12-18', estimated: false })
  })

  it('PERIOD-13.5 row 5: a salary on the payday keeps it on its day after a restart', () => {
    const c = paid('2026-11-25', [whole('2026-11-26')], '2026-11-26')
    expect(nearestPeriodStart(c, '2026-11-25')).toEqual({ day: '2026-11-25', estimated: false })
    expect(followedStart(c, '2026-11-25')).toBeNull()
  })

  it('PERIOD-13.5 row 6: a late salary takes the payday, a restart after it changing nothing', () => {
    const c = paid('2026-11-27', [whole('2026-11-28')], '2026-11-28')
    expect(nearestPeriodStart(c, '2026-11-25')).toEqual({ day: '2026-11-27', estimated: false })
    expect(followedStart(c, '2026-11-25')).toEqual({ day: '2026-11-27', estimated: false })
  })

  it("PERIOD-13.5 row 8: a restart of one budget's period leaves its payday on 20 Nov", () => {
    const own: Start = { budget_id: asShortId('food'), date: '2026-11-26' }
    const c = paid('2026-11-20', [own], '2026-11-26', 'food')
    expect(periodAt(c, '2026-11-26')).toMatchObject({ start: '2026-11-26' })
    expect(nearestPeriodStart(c, '2026-11-25')).toEqual(SALARY_DAY)
    expect(followedStart(c, '2026-11-25')).toEqual(SALARY_DAY)
  })

  it('PERIOD-13.5 a restart on the payday itself, or one full period after the salary, leaves it on 20 Nov', () => {
    const onPayday = paid('2026-11-20', [whole('2026-11-25')], '2026-11-26')
    expect(periodAt(onPayday, '2026-11-25')).toMatchObject({ start: '2026-11-25' })
    expect(nearestPeriodStart(onPayday, '2026-11-25')).toEqual(SALARY_DAY)
    expect(followedStart(onPayday, '2026-11-25')).toEqual(SALARY_DAY)
    const full = paid('2026-11-20', [whole('2026-11-26', 'one_period')], '2026-11-26')
    expect(periodAt(full, '2026-11-26')).toMatchObject({ start: '2026-11-26', end: '2026-12-25' })
    expect(nearestPeriodStart(full, '2026-11-25')).toEqual(SALARY_DAY)
  })

  it('PERIOD-13.5 a definition saved "from the next period" applies from the early salary after a restart', () => {
    // A plain month from the 15th, no salary and no weekend shift.
    const fifteenth: MonthsDefinition = { ...month25('none'), day: 15 }
    const c = ctx(month25('previous', SALARY), {
      versions: [
        { from: '2020-01-01', value: month25('previous', SALARY) },
        { from: '2026-11-25', value: fifteenth, follows: true },
      ],
      starts: [whole('2026-11-26')],
      salaryDays: ['2026-10-23', '2026-11-20'],
      today: '2026-11-26',
    })
    // From the salary on, the 15th's months: 15 Nov – 14 Dec, cut at the salary and the restart.
    // On 26 Nov the definition would leave 20–25 Nov in the payday's 35-day range.
    expect(periodsBetween(c, '2026-11-01', '2026-12-31')).toEqual([
      r('2026-10-23', '2026-11-19'),
      r('2026-11-20', '2026-11-25', { cut_short: true, full_days: 30 }),
      r('2026-11-26', '2026-12-14', { cut_short: true, full_days: 30 }),
      r('2026-12-15', '2027-01-14'),
    ])
  })
})

describe('definition changes', () => {
  it('starts a period on a definition change, cut short', () => {
    const c = ctx(month25('none'), {
      versions: [
        { from: '2020-01-01', value: { ...month25('none'), day: 1 } },
        { from: '2026-11-01', value: month25('none') },
      ],
    })
    expect(periodAt(c, '2026-10-15')).toEqual(r('2026-10-01', '2026-10-31'))
    expect(periodAt(c, '2026-11-10')).toEqual(
      r('2026-11-01', '2026-11-24', { cut_short: true, full_days: 31 }),
    )
    expect(periodAt(c, '2026-11-30')).toEqual(r('2026-11-25', '2026-12-24'))
  })

  it('re-anchors a chain at a definition change and cuts the period before', () => {
    const c = ctx(
      { kind: 'days', every: 10, anchor: '2026-01-01' },
      {
        versions: [
          { from: '2020-01-01', value: { kind: 'days', every: 10, anchor: '2026-01-01' } },
          { from: '2026-11-14', value: { kind: 'days', every: 7, anchor: '2026-01-01' } },
        ],
      },
    )
    expect(periodAt(c, '2026-11-13')).toEqual(
      r('2026-11-07', '2026-11-13', { cut_short: true, full_days: 10 }),
    )
    expect(periodAt(c, '2026-11-14')).toEqual(r('2026-11-14', '2026-11-20'))
  })

  it('clips a one-off to its version', () => {
    const range = ctx(month25('none'), {
      versions: [
        { from: '2020-01-01', value: { kind: 'range', start: '2026-12-20', end: '2027-01-05' } },
        { from: '2026-12-25', value: { ...month25('none'), day: 1 } },
      ],
    })
    expect(periodAt(range, '2026-12-22')).toEqual(
      r('2026-12-20', '2026-12-24', { cut_short: true, full_days: 17 }),
    )
    expect(periodAt(range, '2026-12-26')).toEqual(
      r('2026-12-25', '2026-12-31', { cut_short: true, full_days: 31 }),
    )
    // A journey with no end yet has no full length to prorate against.
    const journey = ctx(month25('none'), {
      versions: [
        { from: '2020-01-01', value: { kind: 'journey', journey_id: asShortId('lisbon') } },
        { from: '2026-07-01', value: { ...month25('none'), day: 1 } },
      ],
      journeyDates: () => ({ start: '2026-06-01', end: null }),
    })
    expect(periodAt(journey, '2026-06-15')).toEqual(r('2026-06-01', '2026-06-30'))
  })
})

// Final review L2: a definition saved "from the next period" on an expected payday names that
// period, not the day: it applies from the period's actual start, the salary's day; a version
// dated on any other day stays where it is, and so does one not saved as a period's start
// (Task 0b: only a version marked `follows` follows).
describe('a definition change dated on an expected payday', () => {
  const paid = month25('previous', SALARY)
  const longer: MonthsDefinition = { ...paid, salary: { ...SALARY, days_after: 6 } }
  const fifteenth: MonthsDefinition = { ...paid, day: 15 }
  /** Wed 25 Nov 2026 expected; saved on 20 Nov while Oct 23 – Nov 24 ran, "from the next period". */
  const at = (
    value: MonthsDefinition,
    from: string,
    salaryDays: string[],
    today: string,
    follows = true,
  ) =>
    ctx(paid, {
      versions: [
        { from: '2020-01-01', value: paid },
        { from, value, follows },
      ],
      salaryDays,
      today,
    })

  it('starts on an early salary, cutting nothing', () => {
    // Probe A of the final review: a 2-day stub, 23–24 Nov, cut short, came before.
    const c = at(longer, '2026-11-25', ['2026-10-23', '2026-11-23'], '2026-11-24')
    expect(periodsBetween(c, '2026-11-01', '2026-11-30')).toEqual([
      r('2026-10-23', '2026-11-22'),
      r('2026-11-23', '2026-12-24', { estimated: true }),
    ])
  })

  it('waits for a late salary, the running period running on', () => {
    const c = at(longer, '2026-11-25', ['2026-10-23', '2026-11-27'], '2026-11-28')
    expect(periodsBetween(c, '2026-11-01', '2026-11-30')).toEqual([
      r('2026-10-23', '2026-11-26'),
      r('2026-11-27', '2026-12-24', { estimated: true }),
    ])
    // Not arrived yet: the running period runs on to today, the new one from tomorrow.
    const waiting = at(longer, '2026-11-25', ['2026-10-23'], '2026-11-26')
    expect(periodAt(waiting, '2026-11-26')).toMatchObject({
      start: '2026-10-23',
      end: '2026-11-26',
    })
    expect(periodAt(waiting, '2026-11-27')!.start).toBe('2026-11-27')
  })

  it('a new definition that moves the day starts on the salary too', () => {
    const c = at(fifteenth, '2026-11-25', ['2026-10-23', '2026-11-23'], '2026-11-24')
    expect(periodAt(c, '2026-11-22')).toEqual(r('2026-10-23', '2026-11-22'))
    // From the salary to the new definition's first regular start, 15 Dec: cut short.
    expect(periodAt(c, '2026-11-23')).toMatchObject({
      start: '2026-11-23',
      end: '2026-12-14',
      cut_short: true,
    })
  })

  it('an unmarked definition version stays on its day', () => {
    // The early-salary case, the version not saved as a period's start: it cuts on 25 Nov.
    const c = at(longer, '2026-11-25', ['2026-10-23', '2026-11-23'], '2026-11-24', false)
    expect(periodAt(c, '2026-11-24')?.end).toBe('2026-11-24')
    expect(periodAt(c, '2026-11-25')?.start).toBe('2026-11-25')
  })

  it('a change dated on another day stays on it', () => {
    const c = at(longer, '2026-11-20', ['2026-10-23', '2026-11-23'], '2026-11-24')
    expect(periodAt(c, '2026-11-19')).toMatchObject({ start: '2026-10-23', end: '2026-11-19' })
    expect(periodAt(c, '2026-11-20')).toMatchObject({ start: '2026-11-20', end: '2026-11-22' })
  })
})

describe('every recurring kind', () => {
  const definitions: PeriodDefinition[] = [
    month25('previous', SALARY),
    { ...month25('next'), day: 31, every: 2 },
    { kind: 'years', every: 2, month: 2, day: 29, anchor: 2023 },
    { kind: 'days', every: 9, anchor: '2025-05-05' },
    { kind: 'week_chain', every: 3, anchor: '2025-05-05' },
    {
      kind: 'calendar_weeks',
      every: 2,
      week_start: 3,
      cut_at_month_end: true,
      anchor: '2025-01-01',
    },
    { kind: 'month_weeks' },
  ]

  it('tiles the days with the ranges periodAt gives, through definition changes and manual starts', () => {
    for (const before of definitions) {
      for (const after of definitions) {
        const c = ctx(before, {
          versions: [
            { from: '2020-01-01', value: before },
            { from: '2025-08-13', value: after },
          ],
          starts: [
            { budget_id: null, date: '2025-03-10' },
            { budget_id: null, date: '2025-05-20', runs: 'one_period' },
            { budget_id: null, date: '2025-09-02' },
            { budget_id: null, date: '2025-09-04' },
            { budget_id: null, date: '2025-11-15', runs: 'one_period' },
          ],
          salaryDays: ['2025-01-24', '2025-03-27', '2025-06-25', '2025-10-30'],
          today: '2025-10-20',
        })
        const ranges = periodsBetween(c, '2024-12-01', '2026-03-01')
        expect(ranges[0]!.start <= '2024-12-01').toBe(true)
        expect(ranges.slice(-1)[0]!.end! >= '2026-03-01').toBe(true)
        // Each range starts the day after the one before ends.
        expect(ranges.slice(1).map((range) => range.start)).toEqual(
          ranges.slice(0, -1).map((range) => addDays(range.end!, 1)),
        )
        ranges.forEach((range) => {
          const days = daysBetween(range.start, range.end!)
          expect(days).toBeGreaterThan(0)
          expect(range.cut_short ? range.full_days! > days : range.full_days === days).toBe(true)
          expect(periodAt(c, range.start)).toEqual(range)
          expect(periodAt(c, range.end!)).toEqual(range)
        })
      }
    }
  })
})
