import { describe, expect, it } from 'vitest'
import { asShortId, type ShortId } from '@/db/shortId'
import { primeIcon } from '@/icons/sets'
import { addDays } from '@/money/dates'
import type { Total } from '@/aggregation/types'
import type { BudgetPeriodView, BudgetView } from '@/budgets/engine'
import { daysBetween } from '@/budgets/periods'
import type { Budget, BudgetGroup } from '@/budgets/types'
import { budget, eurTotal, periodView } from '@/budgets/__tests__/fixtures'
import { budgetRoute, type PageRow, type PageSection } from '../budgetsPage'
import {
  calendarLayout,
  calendarPeriod,
  isPile,
  legendItems,
  monthName,
  monthTitle,
  toneColours,
  toneText,
  weekPieces,
  type CalendarContext,
  type CalendarPeriod,
} from '../calendarModel'
import { GAUGE_COLOURS, gaugeLabel, gaugeModel } from '../gaugeModel'
import { periodLabel } from '../periodLabel'

const TODAY = '2026-11-14'
const THRESHOLDS = [0.8, 1]
const CTX: CalendarContext = { today: TODAY, thresholds: THRESHOLDS, amountsShown: true }
const GROCERIES = budget('groceries', { name: 'Groceries' })

/** A period from `start` to `end` (null: open-ended) against 100 EUR available. */
function periodFrom(
  start: string,
  end: string | null,
  o: NonNullable<Parameters<typeof periodView>[0]> = {},
): BudgetPeriodView {
  return periodView({
    available: 100,
    ...o,
    period: { start, end, full_days: end === null ? null : daysBetween(start, end), ...o.period },
  })
}

const cal = (v: BudgetPeriodView, ctx: CalendarContext = CTX) => calendarPeriod(GROCERIES, v, ctx)

/** The seven days of the week starting on `monday`. */
const week = (monday: string) => Array.from({ length: 7 }, (_, k) => addDays(monday, k))

/** The pieces of `periods` in the week of `monday`, without the period they draw. */
const pieces = (periods: CalendarPeriod[], monday: string) =>
  weekPieces(periods, week(monday), TODAY).map(
    ({ part, column, span, roundStart, roundEnd, label, labelOnPhone }) => ({
      part,
      column,
      span,
      roundStart,
      roundEnd,
      label,
      labelOnPhone,
    }),
  )

/** A bound by the end: 61 EUR at least, KZT missing a rate. */
const atLeast61: Total = { exact: null, value: 61, relation: '≥', missing_rates: ['KZT'] }

describe('calendarPeriod', () => {
  it('an ended period shows how full it ended, in its tone', () => {
    const over = cal(periodFrom('2026-11-02', '2026-11-08', { spent: 102.4 }))
    expect(over.state).toBe('ended')
    expect(over.tone).toBe('over')
    expect(over.colours.strong).toBe(GAUGE_COLOURS.overSpent)
    expect(over.doneText).toBe('102 %')
    expect(over.byEndText).toBeNull()
    expect(cal(periodFrom('2026-11-02', '2026-11-08', { spent: 87 })).tone).toBe('warning')
    const within = cal(periodFrom('2026-11-02', '2026-11-08', { spent: 71 }))
    expect(within.tone).toBe('neutral')
    expect(within.colours.strong).toBe(GAUGE_COLOURS.spent.neutral)
  })

  it("the over tone takes the gauge's red, every other tone its own spent and booked shades", () => {
    expect(toneColours('over')).toEqual({
      strong: GAUGE_COLOURS.overSpent,
      light: GAUGE_COLOURS.overBooked,
    })
    for (const tone of ['neutral', 'warning', 'reached', 'short'] as const) {
      expect(toneColours(tone)).toEqual({
        strong: GAUGE_COLOURS.spent[tone],
        light: GAUGE_COLOURS.booked[tone],
      })
    }
  })

  it("a period's words take a darker shade of its tone than its bar, red when over or short", () => {
    expect(toneText('neutral')).toBe('text-sky-700 dark:text-sky-400')
    expect(toneText('warning')).toBe('text-amber-700 dark:text-amber-400')
    expect(toneText('over')).toBe('text-red-700 dark:text-red-400')
    expect(toneText('short')).toBe('text-red-700 dark:text-red-400')
    expect(toneText('reached')).toBe('text-green-800 dark:text-green-400')
    for (const tone of ['neutral', 'warning', 'over', 'reached', 'short'] as const)
      expect(toneText(tone)).not.toBe(toneColours(tone).strong)
  })

  it('an envelope period inside a lane shows no percentage, ended or running, and reads as an envelope', () => {
    const envelope = { settings: { flow: 'nothing' as const, limit: null, period_id: null } }
    const ended = cal(periodFrom('2026-11-02', '2026-11-08', envelope))
    const running = cal(periodFrom('2026-11-09', '2026-11-15', envelope))
    const ordinary = cal(periodFrom('2026-11-16', '2026-11-22', { spent: 25 }))
    for (const p of [ended, running]) {
      expect(p.doneText).toBeNull()
      expect(p.byEndText).toBeNull()
      expect(p.title).not.toContain('%')
      expect(p.title).toContain('An envelope holding')
    }
    const shown = ['2026-11-02', '2026-11-09'].flatMap((monday) =>
      weekPieces([ended, running, ordinary], week(monday), TODAY),
    )
    const labels = (of: CalendarPeriod) => shown.filter((x) => x.period === of).map((x) => x.label)
    expect(labels(ended)).toEqual([null])
    expect(labels(running)).toEqual([null, null])
    expect(
      cal(periodFrom('2026-11-02', '2026-11-08', envelope), { ...CTX, amountsShown: false }).title,
    ).toMatch(/: An envelope$/)
    expect(cal(periodFrom('2026-11-02', '2026-11-08', { spent: 25 })).doneText).toBe('25 %')
  })

  it('a running period shows its share so far and, with something booked, by its end', () => {
    const running = cal(periodFrom('2026-11-09', '2026-11-15', { spent: 25, booked: 45 }))
    expect(running.state).toBe('running')
    expect(running.doneText).toBe('25 %')
    expect(running.byEndText).toBe('≈ 70 %')
    expect(
      cal(periodFrom('2026-11-09', '2026-11-15', { spent: 25, booked: 0 })).byEndText,
    ).toBeNull()
  })

  it('a period still to come shows nothing done, and by its end only with something booked', () => {
    const upcoming = cal(periodFrom('2026-11-16', '2026-11-22'))
    expect(upcoming.state).toBe('upcoming')
    expect([upcoming.doneText, upcoming.byEndText]).toEqual([null, null])
    expect(cal(periodFrom('2026-11-16', '2026-11-22', { booked: 30 })).byEndText).toBe('≈ 30 %')
  })

  it('a bound by the end keeps its own sign, never "≈" before it', () => {
    const bound = (relation: '≥' | '≤') =>
      cal(
        periodFrom('2026-11-09', '2026-11-15', {
          totals: {
            spent: eurTotal(25),
            booked: { exact: null, value: 45, relation, missing_rates: ['KZT'] },
            by_end: { exact: null, value: 70, relation, missing_rates: ['KZT'] },
          },
        }),
      ).byEndText
    expect(bound('≥')).toBe('≥ 70 %')
    expect(bound('≤')).toBe('≤ 70 %')
  })

  it('a bound and a missing rate show in the text and the title', () => {
    const p = cal(periodFrom('2026-11-02', '2026-11-08', { totals: { by_end: atLeast61 } }))
    expect(p.doneText).toBe('≥ 61 %')
    expect(p.title).toContain('at least 61 %')
    expect(p.title).toContain('no KZT → EUR rate')
  })

  it('titles name the budget, the period and the amounts, and no amount while hidden', () => {
    const ended = periodFrom('2026-11-02', '2026-11-08', { spent: 71 })
    const running = periodFrom('2026-11-09', '2026-11-15', { spent: 25, booked: 45 })
    const upcoming = periodFrom('2026-11-16', '2026-11-22')
    const booked = periodFrom('2026-11-16', '2026-11-22', { booked: 30 })
    const label = (v: BudgetPeriodView, shown: boolean) =>
      gaugeLabel(v, gaugeModel(v, TODAY, THRESHOLDS), shown)
    const dates = (v: BudgetPeriodView) => periodLabel(v.period, TODAY)
    expect(cal(ended).title).toBe(`Groceries · ${dates(ended)}: ${label(ended, true)}`)
    expect(cal(running).title).toBe(
      `Groceries · ${dates(running)}: 25 % so far; ${label(running, true)}`,
    )
    expect(cal(upcoming).title).toBe(`Groceries · ${dates(upcoming)}: not started`)
    expect(cal(booked).title).toBe(
      `Groceries · ${dates(booked)}: not started; ${label(booked, true)}`,
    )
    const all = [ended, running, upcoming, booked]
    expect(all.map((v) => cal(v).title).filter((t) => t.includes('€'))).toHaveLength(3)
    const hidden = { ...CTX, amountsShown: false }
    expect(all.map((v) => cal(v, hidden).title).filter((t) => t.includes('€'))).toEqual([])
  })

  it('a payday period says its dates are expected', () => {
    const v = periodFrom('2026-10-23', '2026-11-24', { period: { estimated: true }, spent: 25 })
    expect(cal(v).title).toContain(
      `${periodLabel(v.period, TODAY)} (expected payday; moves when the salary arrives): `,
    )
    expect(cal(periodFrom('2026-10-23', '2026-11-24', { spent: 25 })).title).not.toContain('payday')
  })

  it("a period opens on its first day, or on today's page while it runs", () => {
    const to = (start: string, end: string) => cal(periodFrom(start, end)).to
    const query = (start: string, end: string) => (to(start, end) as { query?: unknown }).query
    expect(to('2026-11-02', '2026-11-08')).toEqual(budgetRoute(GROCERIES.id, '2026-11-02'))
    expect(query('2026-11-02', '2026-11-08')).toEqual({ date: '2026-11-02' })
    expect(to('2026-11-09', '2026-11-15')).toEqual(budgetRoute(GROCERIES.id, null))
    expect(query('2026-11-09', '2026-11-15')).toEqual({})
    expect(query('2026-11-16', '2026-11-22')).toEqual({ date: '2026-11-16' })
  })
})

describe('weekPieces', () => {
  it('a period crossing weeks is cut per week and labelled where its part ends', () => {
    const october = [cal(periodFrom('2026-10-01', '2026-10-31', { spent: 70 }))]
    expect(pieces(october, '2026-09-28')).toEqual([
      {
        part: 'ended',
        column: 3,
        span: 4,
        roundStart: true,
        roundEnd: false,
        label: null,
        labelOnPhone: true,
      },
    ])
    expect(pieces(october, '2026-10-19')).toEqual([
      {
        part: 'ended',
        column: 0,
        span: 7,
        roundStart: false,
        roundEnd: false,
        label: null,
        labelOnPhone: true,
      },
    ])
    expect(pieces(october, '2026-10-26')).toEqual([
      {
        part: 'ended',
        column: 0,
        span: 6,
        roundStart: false,
        roundEnd: true,
        label: { wide: '70 %', narrow: '70 %' },
        labelOnPhone: true,
      },
    ])
    expect(pieces(october, '2026-11-02')).toEqual([])

    const november = [cal(periodFrom('2026-11-01', '2026-11-30', { spent: 25, booked: 45 }))]
    expect(pieces(november, '2026-10-26')).toEqual([
      {
        part: 'so-far',
        column: 6,
        span: 1,
        roundStart: true,
        roundEnd: false,
        label: null,
        labelOnPhone: false,
      },
    ])
    expect(pieces(november, '2026-11-09')).toEqual([
      {
        part: 'so-far',
        column: 0,
        span: 6,
        roundStart: false,
        roundEnd: false,
        label: { wide: '25 % so far', narrow: '25 %…' },
        labelOnPhone: true,
      },
      {
        part: 'to-come',
        column: 6,
        span: 1,
        roundStart: false,
        roundEnd: false,
        label: null,
        labelOnPhone: false,
      },
    ])
    expect(pieces(november, '2026-11-16')).toEqual([
      {
        part: 'to-come',
        column: 0,
        span: 7,
        roundStart: false,
        roundEnd: false,
        label: null,
        labelOnPhone: true,
      },
    ])
    expect(pieces(november, '2026-11-30')).toEqual([
      {
        part: 'to-come',
        column: 0,
        span: 1,
        roundStart: false,
        roundEnd: true,
        label: { wide: '≈ 70 %', narrow: '≈ 70 %' },
        labelOnPhone: false,
      },
    ])
    const nothingBooked = [cal(periodFrom('2026-11-01', '2026-11-30', { spent: 25 }))]
    expect(pieces(nothingBooked, '2026-11-30')).toMatchObject([
      { part: 'to-come', roundEnd: true, label: null },
    ])
  })

  it('a period ending today has nothing still to come', () => {
    const p = [cal(periodFrom('2026-11-08', '2026-11-14', { spent: 30 }))]
    expect(pieces(p, '2026-11-09')).toEqual([
      {
        part: 'so-far',
        column: 0,
        span: 6,
        roundStart: false,
        roundEnd: true,
        label: { wide: '30 % so far', narrow: '30 %…' },
        labelOnPhone: true,
      },
    ])
    expect(pieces(p, '2026-11-02')).toEqual([
      {
        part: 'so-far',
        column: 6,
        span: 1,
        roundStart: true,
        roundEnd: false,
        label: null,
        labelOnPhone: false,
      },
    ])
  })

  it("a daily budget's one-day pieces keep their label off a phone", () => {
    const day = [cal(periodFrom('2026-11-03', '2026-11-03', { spent: 5 }))]
    expect(pieces(day, '2026-11-02')).toEqual([
      {
        part: 'ended',
        column: 1,
        span: 1,
        roundStart: true,
        roundEnd: true,
        label: { wide: '5 %', narrow: '5 %' },
        labelOnPhone: false,
      },
    ])
  })

  it('a part with no end runs to the end of each week, unrounded and unlabelled', () => {
    const upcoming = [cal(periodFrom('2026-11-18', null))]
    expect(pieces(upcoming, '2026-11-16')).toEqual([
      {
        part: 'to-come',
        column: 2,
        span: 5,
        roundStart: true,
        roundEnd: false,
        label: null,
        labelOnPhone: true,
      },
    ])
    const running = [cal(periodFrom('2026-11-01', null, { spent: 25, booked: 45 }))]
    expect(pieces(running, '2026-11-09').map((p) => [p.part, p.column, p.span, p.label])).toEqual([
      ['so-far', 0, 6, { wide: '25 % so far', narrow: '25 %…' }],
      ['to-come', 6, 1, null],
    ])
    expect(pieces(running, '2026-11-23')).toMatchObject([
      { part: 'to-come', column: 0, span: 7, roundEnd: false, label: null },
    ])
  })

  it('a running period with no share so far carries no label', () => {
    const nothingAllotted = [
      cal(periodFrom('2026-11-09', '2026-11-15', { available: 0, spent: 25 })),
    ]
    expect(nothingAllotted[0]!.doneText).toBeNull()
    expect(nothingAllotted[0]!.title).not.toContain('so far')
    expect(pieces(nothingAllotted, '2026-11-09')).toMatchObject([
      { part: 'so-far', label: null },
      { part: 'to-come', label: null },
    ])
  })
})

// --- Lanes and dials ------------------------------------------------------------------------

function budgetGroup(name: string): BudgetGroup {
  const at = new Date('2026-10-01T00:00:00.000Z')
  return {
    id: asShortId(name),
    name,
    icon: primeIcon('folder'),
    colour: '#22c55e',
    created_at_utc: at,
    updated_at_utc: at,
    deleted_at_utc: null,
  }
}

function row(b: Budget, shown: BudgetPeriodView | null): PageRow {
  const view: BudgetView = {
    budget: b,
    shown,
    previous: null,
    rows: [],
    also_counted_in: [],
    kept_out_by: [],
    history: [],
  }
  return { budget: b, view }
}

const section = (group: BudgetGroup | null, rows: PageRow[]): PageSection => ({
  group,
  arranged: null,
  rows,
  total: null,
})

const envelopeView = (start = '2026-10-01') =>
  periodFrom(start, null, { settings: { flow: 'nothing', limit: null, period_id: null } })
const openView = (start = '2026-10-01') =>
  periodFrom(start, null, { settings: { period_id: null } })
const weekView = (start: string) => periodFrom(start, addDays(start, 6))

describe('isPile', () => {
  const b = budget('b')
  it('a budget is a dial when its shown period is an envelope or has no end', () => {
    expect(isPile(row(b, envelopeView()), [envelopeView()])).toBe(true)
    expect(isPile(row(b, openView()), [openView()])).toBe(true)
    const monthEnvelope = periodFrom('2026-11-01', '2026-11-30', { settings: { flow: 'nothing' } })
    expect(isPile(row(b, monthEnvelope), [monthEnvelope])).toBe(true)
    expect(isPile(row(b, weekView('2026-11-09')), [weekView('2026-11-09')])).toBe(false)
  })

  it('with no shown period, it is a dial only when it has periods in the month and every one is such', () => {
    expect(isPile(row(b, null), [])).toBe(false)
    expect(isPile({ budget: b, view: undefined }, [])).toBe(false)
    expect(isPile(row(b, null), [openView('2026-11-20')])).toBe(true)
    expect(isPile(row(b, null), [envelopeView('2026-11-20')])).toBe(true)
    expect(isPile(row(b, null), [weekView('2026-11-02'), openView('2026-11-20')])).toBe(false)
  })
})

describe('calendarLayout', () => {
  it('every listed budget is a lane or a dial, exactly once', () => {
    const household = budgetGroup('Household')
    const savings = budgetGroup('Savings')
    const weekly = budget('weekly', { name: 'Weekly' })
    const trip = budget('trip', { name: 'Trip' })
    const envelope = budget('envelope', { name: 'Envelope' })
    const open = budget('open', { name: 'Open' })
    const march = budget('march', { name: 'March' })
    const sections = [
      section(household, [row(weekly, weekView('2026-11-09')), row(trip, null)]),
      section(savings, [row(envelope, envelopeView())]),
      section(null, [row(open, openView()), row(march, null)]),
    ]
    const weeks = ['2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23']
    const periods = new Map<ShortId, BudgetPeriodView[]>([
      [weekly.id, [...weeks.map(weekView), weekView('2026-11-30')]],
      [trip.id, [periodFrom('2026-11-01', '2026-11-05', { spent: 40 })]],
      [envelope.id, [envelopeView()]],
      [open.id, [openView()]],
      [march.id, []],
    ])
    const layout = calendarLayout(sections, (id) => periods.get(id) ?? [], CTX)

    const lanes = layout.groups.flatMap((g) => g.lanes.map((l) => l.row.budget.name))
    const piles = layout.piles.map((r) => r.budget.name)
    expect(lanes).toEqual(['Weekly', 'Trip', 'March'])
    expect(piles).toEqual(['Envelope', 'Open'])
    const listed = sections.flatMap((s) => s.rows.map((r) => r.budget.name))
    expect([...lanes, ...piles].sort()).toEqual([...listed].sort())
    expect(layout.groups.map((g) => g.group?.name ?? null)).toEqual(['Household', null])

    const tripLane = layout.groups[0]!.lanes[1]!
    expect(tripLane.periods.map((p) => [p.view, p.state])).toEqual([
      [periods.get(trip.id)![0], 'ended'],
    ])
    expect(layout.groups[0]!.lanes[0]!.periods).toHaveLength(6)
    expect(layout.groups[1]!.lanes[0]!.periods).toEqual([])
  })
})

describe('legendItems', () => {
  it("the legend follows the device's first threshold", () => {
    const items = legendItems([0.75, 1])
    expect(items.map((i) => i.text)).toEqual([
      'under 75 %',
      '75 % or more',
      'over or short',
      'target reached',
      'so far',
      'still to come',
    ])
    expect(items.map((i) => i.key)).toEqual([
      'within',
      'warning',
      'over',
      'reached',
      'so-far',
      'to-come',
    ])
  })

  it('writes a fractional threshold as Settings does', () => {
    expect(
      legendItems([0.825, 1])
        .slice(0, 2)
        .map((i) => i.text),
    ).toEqual(['under 82.5 %', '82.5 % or more'])
  })
})

describe('month names', () => {
  it('months are named in full', () => {
    expect(monthTitle('2026-11-14', 'en-GB')).toBe('November 2026')
    expect(monthName('2026-10-14', 'en-GB')).toBe('October')
    expect(monthTitle('2026-01-01', 'en-GB')).toBe('January 2026')
    expect(monthTitle('2026-12-31', 'en-GB')).toBe('December 2026')
  })
})
