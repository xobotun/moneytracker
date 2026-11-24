import { describe, expect, it } from 'vitest'
import { asShortId, type ShortId } from '@/db/shortId'
import { formatShortDate } from '@/format/date'
import { primeIcon } from '@/icons/sets'
import type { Total } from '@/aggregation/types'
import type { BudgetPeriodView, BudgetView } from '@/budgets/engine'
import type { Arrangement, Budget, BudgetGroup, PeriodRange } from '@/budgets/types'
import {
  budget,
  eurTotal,
  group,
  periodView,
  settings,
  tagRule,
  version,
} from '@/budgets/__tests__/fixtures'
import {
  budgetRoute,
  byFullness,
  inPageOrder,
  lookRule,
  noPeriodText,
  outsideOnDate,
  pageSections,
  scopePeriod,
  scopeReference,
  stepDate,
  stepEdit,
  withUnlisted,
  type DateState,
  type PageRow,
} from '../budgetsPage'

const id = asShortId

function budgetGroup(name: string): BudgetGroup {
  const at = new Date('2026-10-01T00:00:00.000Z')
  return {
    id: id(name),
    name,
    icon: primeIcon('folder'),
    colour: '#22c55e',
    created_at_utc: at,
    updated_at_utc: at,
    deleted_at_utc: null,
  }
}

function viewOf(b: Budget, shown: BudgetPeriodView | null): BudgetView {
  return {
    budget: b,
    shown,
    previous: null,
    rows: [],
    also_counted_in: [],
    kept_out_by: [],
    history: [],
  }
}

const archived = (name: string) => budget(name, { archived_at_utc: new Date('2026-11-01') })

/** Each section as "group: budgets" ('-' for the ungrouped one). */
const names = (sections: ReturnType<typeof pageSections>) =>
  sections.map((s) => `${s.group?.name ?? '-'}: ${s.rows.map((r) => r.budget.name).join(' ')}`)

const arrangement: Arrangement = {
  groups: [
    group('personal', 'once', { kind: 'keep_out_all' }, ['w']),
    group('household', 'shared', { kind: 'shared' }, ['f', 'gone', 'e']),
  ],
  ungrouped: [id('x')],
}
const groups = [budgetGroup('personal'), budgetGroup('household')]

describe('inPageOrder', () => {
  it('lists the active budgets as the page does, then the archived ones', () => {
    const budgets = [archived('a'), budget('y'), budget('e'), budget('x'), budget('w'), budget('f')]
    const order = inPageOrder(arrangement, budgets, groups).map((b) => b.name)
    // Groups top to bottom, then those in no group, then those listed nowhere; archived last.
    expect(order).toEqual(['w', 'f', 'e', 'x', 'y', 'a'])
  })
})

describe('pageSections', () => {
  it('follows the arrangement and puts unlisted budgets last', () => {
    const budgets = ['y', 'e', 'x', 'w', 'f', 'z'].map((n) => budget(n))
    const total: Total = eurTotal(430)
    const totals = new Map<ShortId, Total | null>([
      [id('household'), total],
      [id('personal'), null],
    ])
    const sections = pageSections(arrangement, budgets, groups, () => undefined, totals)
    // 'gone' names no budget and is skipped; y and z are listed nowhere: last, in the given order.
    expect(names(sections)).toEqual(['personal: w', 'household: f e', '-: x y z'])
    expect(sections.map((s) => s.arranged?.group_id ?? null)).toEqual([
      'personal',
      'household',
      null,
    ])
    expect(sections.map((s) => s.total)).toEqual([null, total, null])
  })

  it('gives each row its view', () => {
    const f = budget('f')
    const shown = periodView({ spent: 430 })
    const view = (budgetId: ShortId) => (budgetId === f.id ? viewOf(f, shown) : undefined)
    const sections = pageSections(arrangement, [f, budget('e')], groups, view, new Map())
    expect(sections[1]!.rows.map((r) => r.view?.shown ?? null)).toEqual([shown, null])
  })

  it('leaves archived budgets out', () => {
    const budgets = [budget('w'), archived('f'), budget('e'), archived('x'), archived('y')]
    const sections = pageSections(arrangement, budgets, groups, () => undefined, new Map())
    expect(names(sections)).toEqual(['personal: w', 'household: e', '-: '])
  })

  it('a date in the past shows the budgets running then in their groups and counts the rest', () => {
    // On the date: w runs; f was archived after it (still running then); e ended before it; x starts after it.
    const state: Record<string, DateState> = { w: 'running', f: 'running', e: 'ended', x: 'upcoming', y: 'running' }
    const onDate = (b: Budget) => state[b.id]!
    const budgets = [budget('w'), archived('f'), archived('e'), budget('x'), budget('y')]
    const sections = pageSections(arrangement, budgets, groups, () => undefined, new Map(), onDate)
    expect(names(sections)).toEqual(['personal: w', 'household: f', '-: y'])
    const outside = outsideOnDate(budgets, onDate)
    expect(outside.ended.map((b) => b.name)).toEqual(['e'])
    expect(outside.upcoming.map((b) => b.name)).toEqual(['x'])
  })

  it('shows the budgets of a group it has no row for last in the ungrouped ones', () => {
    const sections = pageSections(
      arrangement,
      ['w', 'f', 'e', 'x'].map((n) => budget(n)),
      [budgetGroup('household')],
      () => undefined,
      new Map(),
    )
    expect(names(sections)).toEqual(['household: f e', '-: x w'])
  })
})

/** A row of an at-most budget with `spent` of 100 available, or as given. */
function row(name: string, shown: BudgetPeriodView | null): PageRow {
  const b = budget(name)
  return { budget: b, view: viewOf(b, shown) }
}
const atMost = (spent: number) => periodView({ available: 100, spent })
const atLeast = (spent: number) =>
  periodView({ available: 100, spent, settings: { limit_kind: 'at_least' } })

describe('byFullness', () => {
  it('byFullness: at most fullest first, at least least reached first, envelopes last', () => {
    const rows = [
      row('none', null),
      row('half', atMost(50)),
      row('envelope', periodView({ available: 120, settings: { flow: 'nothing', limit: null } })),
      row('least', atLeast(80)),
      row('full', atMost(90)),
      row('no number', periodView({ totals: { by_end: { ...eurTotal(0), value: null } } })),
      row('also half', atMost(50)),
      row('short', atLeast(30)),
      { budget: budget('no view'), view: undefined },
    ]
    expect(byFullness(rows, '2026-11-14', [0.8, 1]).map((r) => r.budget.name)).toEqual([
      'full',
      'half',
      'also half',
      'short',
      'least',
      'none',
      'envelope',
      'no number',
      'no view',
    ])
    // A copy: the page order stays as it was.
    expect(rows[0]!.budget.name).toBe('none')
  })
})

describe('stepDate', () => {
  it('stepDate clamps 31 Jan + 1 month to 28 Feb', () => {
    expect(stepDate('2027-01-31', 'month', 1)).toBe('2027-02-28')
    expect(stepDate('2028-01-31', 'month', 1)).toBe('2028-02-29')
    expect(stepDate('2026-03-31', 'month', -1)).toBe('2026-02-28')
  })

  it('keeps the day across a year and steps a week by seven days', () => {
    expect(stepDate('2026-12-14', 'month', 1)).toBe('2027-01-14')
    expect(stepDate('2026-01-14', 'month', -1)).toBe('2025-12-14')
    expect(stepDate('2026-11-28', 'week', 1)).toBe('2026-12-05')
    expect(stepDate('2026-11-04', 'week', -1)).toBe('2026-10-28')
  })
})

describe('scopePeriod', () => {
  const range = (start: string, end: string): PeriodRange => ({
    start,
    end,
    cut_short: false,
    full_days: 7,
    estimated: false,
  })
  const named: Record<string, PeriodRange> = {
    month: range('2026-11-01', '2026-11-30'),
    week: range('2026-11-09', '2026-11-15'),
  }
  const namedPeriodAt = (periodId: ShortId, day: string) =>
    day === '2026-11-14' ? (named[periodId] ?? null) : null
  const on = (periodId: string | null) =>
    periodView({ settings: { period_id: periodId === null ? null : id(periodId) } })

  it('scopePeriod takes the most used named period, else the calendar month', () => {
    const mostlyWeeks = [row('a', on('month')), row('b', on('week')), row('c', on('week'))]
    expect(scopePeriod(mostlyWeeks, '2026-11-14', namedPeriodAt)).toEqual(named.week)
    // A tie goes to the period first in page order; no period and no view count for none.
    const tied = [
      row('a', on(null)),
      row('b', null),
      row('c', on('month')),
      row('d', on('week')),
      row('e', on('week')),
      row('f', on('month')),
    ]
    expect(scopePeriod(tied, '2026-11-14', namedPeriodAt)).toEqual(named.month)
    expect(scopePeriod([row('a', on(null)), row('b', null)], '2026-02-10', namedPeriodAt)).toEqual({
      start: '2026-02-01',
      end: '2026-02-28',
      cut_short: false,
      full_days: 28,
      estimated: false,
    })
  })

  it('names the period it counts from, none for the calendar month (final review L2)', () => {
    const mostlyWeeks = [row('a', on('month')), row('b', on('week')), row('c', on('week'))]
    expect(scopeReference(mostlyWeeks, '2026-11-14', namedPeriodAt)).toEqual({
      period: named.week,
      period_id: 'week',
    })
    expect(scopeReference([row('a', on('week'))], '2026-12-31', namedPeriodAt).period_id).toBeNull()
  })

  it('falls back to the calendar month when the named period has no range on the date', () => {
    expect(scopePeriod([row('a', on('week'))], '2026-12-31', namedPeriodAt)).toEqual({
      start: '2026-12-01',
      end: '2026-12-31',
      cut_short: false,
      full_days: 31,
      estimated: false,
    })
  })
})

describe('lookRule', () => {
  it("takes the shown period's rule, else the latest settings'", () => {
    const shownRule = tagRule('food')
    const latest = tagRule('gifts')
    const versions = [
      version('g', '2026-10-01', settings({ rule: tagRule('old') })),
      version('g', '2026-11-01', settings({ rule: latest })),
      version('g', '2026-12-01', null),
    ]
    expect(lookRule(row('g', periodView({ settings: { rule: shownRule } })), versions)).toBe(
      shownRule,
    )
    expect(lookRule(row('g', null), versions)).toBe(latest)
    expect(lookRule(row('g', null), [])).toBeNull()
  })
})

describe('reordering helpers', () => {
  const budgets = ['w', 'f', 'e', 'x', 'y'].map((n) => budget(n))
  const listed = withUnlisted(arrangement, budgets)
  const sectionsOf = (a: Arrangement) =>
    pageSections(a, budgets, groups, () => undefined, new Map())

  it('withUnlisted lists the budgets listed nowhere last in the ungrouped ones', () => {
    expect(listed.ungrouped).toEqual(['x', 'y'])
    expect(listed.groups).toEqual(arrangement.groups)
    // The page shows the same either way.
    expect(names(sectionsOf(listed))).toEqual(names(sectionsOf(arrangement)))
    expect(arrangement.ungrouped).toEqual(['x'])
    // Archived ones are not listed.
    expect(withUnlisted(arrangement, [...budgets, archived('old')]).ungrouped).toEqual(['x', 'y'])
  })

  it('stepEdit steps a budget past its neighbour, over hidden ids, and into the next section', () => {
    const sections = sectionsOf(listed)
    // e's neighbour above is f; 'gone' (no budget) sits between them in the list.
    expect(stepEdit(listed, sections, id('e'), -1)).toEqual({
      kind: 'move_budget',
      budget_id: 'e',
      group_id: 'household',
      index: 0,
    })
    expect(stepEdit(listed, sections, id('f'), 1)).toEqual({
      kind: 'move_budget',
      budget_id: 'f',
      group_id: 'household',
      index: 2,
    })
    // Off the end of a section: the top of the next one, the end of the one before.
    expect(stepEdit(listed, sections, id('w'), 1)).toEqual({
      kind: 'move_budget',
      budget_id: 'w',
      group_id: 'household',
      index: 0,
    })
    expect(stepEdit(listed, sections, id('x'), -1)).toEqual({
      kind: 'move_budget',
      budget_id: 'x',
      group_id: 'household',
      index: 3,
    })
    expect(stepEdit(listed, sections, id('x'), 1)).toEqual({
      kind: 'move_budget',
      budget_id: 'x',
      group_id: null,
      index: 1,
    })
    // The page's ends.
    expect(stepEdit(listed, sections, id('w'), -1)).toBeNull()
    expect(stepEdit(listed, sections, id('y'), 1)).toBeNull()
  })

  it('budgetRoute carries the date only off today', () => {
    const x = asShortId('x')
    expect(budgetRoute(x, null)).toEqual({ name: 'budget', params: { id: x }, query: {} })
    expect(budgetRoute(x, '2026-10-15')).toEqual({
      name: 'budget',
      params: { id: x },
      query: { date: '2026-10-15' },
    })
  })

  it('noPeriodText says when a budget starts, else that it is not counting', () => {
    const later = [version('b', '2026-12-01', settings())]
    expect(noPeriodText(later, '2026-11-14', '2026-11-14')).toBe(
      `Starts ${formatShortDate('2026-12-01', '2026-11-14')}`,
    )
    // Ended: its last version, from 1 Sep, switches it off.
    const earlier = [version('b', '2026-08-01', settings()), version('b', '2026-09-01', null)]
    expect(noPeriodText(earlier, '2026-09-15', '2026-11-14')).toBe(
      `Not counting on ${formatShortDate('2026-09-15', '2026-11-14')}`,
    )
  })
})
