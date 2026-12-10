import { describe, expect, it } from 'vitest'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { asShortId } from '@/db/shortId'
import type { Account, Tag, Transaction } from '@/db/types'
import type { RuleNode } from '@/aggregation/types'
import { addDays } from '@/money/dates'
import { tag } from '@/tags/__tests__/fixtures'
import { part } from '@/aggregation/__tests__/fixtures'
import { distinctCases, seededRandom } from '@/test-utils/seededRandom'
import { createBudgetEngine, type BudgetPeriodView, type EngineSnapshot } from '../engine'
import { followedStart, nearestPeriodStart, type PeriodContext } from '../periods'
import type {
  BudgetSettings,
  BudgetVersion,
  PeriodDefinition,
  PeriodStart,
  StartRuns,
} from '../types'
import {
  budget,
  DROP,
  earn,
  EUR,
  namedPeriod,
  OWN,
  payday,
  periodStart,
  periodVersion,
  settings,
  snapshot,
  spend,
  tagRule,
  version,
} from './fixtures'

// PERIOD-13.5, option A (Pavel, 2026-12-10; stories-build design §8.4): what was saved "from
// the next period" for an expected payday that an early salary replaced applies from the
// salary's day, whatever restart comes after it. The table's rows are in engine.spec.ts and
// periods.spec.ts; these are the variations around them (the part 2 plan's Task A2).

const id = asShortId
const TAGS: Tag[] = [tag('Food'), tag('Salary', { is_income: true })]
const TODAY = '2026-11-28'

const FOOD = settings({
  rule: tagRule('Food'),
  period_id: id('payday'),
  limit: EUR(300),
  prorate_cut_short: false,
})
const WAS = version('food', '2026-10-01', FOOD)
/** A limit of `units` saved "from the next period" for the payday `day`. */
const limitFrom = (day: string, units: number, from: BudgetSettings = FOOD) =>
  version('food', day, { ...from, limit: EUR(units) }, true)

const whole = (date: string, runs: StartRuns = 'to_period_end') =>
  periodStart('payday', null, date, runs)

interface World {
  versions: BudgetVersion[]
  starts?: PeriodStart[]
  /** Days of EUR salaries. */
  salaries: string[]
  extra?: Transaction[]
  definition?: PeriodDefinition
  salaryRule?: RuleNode
  accounts?: Account[]
  today?: string
}

function worldSnapshot(w: World): EngineSnapshot {
  return snapshot({
    tags: TAGS,
    periods: [namedPeriod('payday')],
    periodVersions: [
      periodVersion(
        'payday',
        '2020-01-01',
        w.definition ?? payday(w.salaryRule ?? tagRule('Salary')),
      ),
    ],
    budgets: [budget('food')],
    budgetVersions: w.versions,
    periodStarts: w.starts ?? [],
    accounts: w.accounts ?? [],
    transactions: [...w.salaries.map((d) => earn(d, 3000, 'Salary')), ...(w.extra ?? [])],
    today: w.today ?? TODAY,
    shownDate: w.today ?? TODAY,
    historyLength: Infinity,
  })
}

function periodViews(s: EngineSnapshot): BudgetPeriodView[] {
  const v = createBudgetEngine().compute(s).budgets.get(id('food'))!
  const byStart = new Map<string, BudgetPeriodView>()
  for (const p of [...v.history, v.previous, v.shown]) if (p) byStart.set(p.period.start, p)
  return [...byStart.values()].sort((a, b) => (a.period.start < b.period.start ? -1 : 1))
}

/** Start, end, limit, available and spent of each period from `from` on. */
type Row = [string, string | null, MoneyAmount | null, number, number | null]
function limits(s: EngineSnapshot, from = '2026-10-23'): Row[] {
  return periodViews(s)
    .filter((p) => p.period.start >= from)
    .map(
      (p): Row => [
        p.period.start,
        p.period.end,
        p.settings.limit,
        p.ledger.available,
        p.spent.value,
      ],
    )
}

describe('PERIOD-13.5 two early salaries in a row', () => {
  // October's salary Fri 23 Oct (the 25th is a Sunday), November's early on Fri 20 Nov (payday
  // Wed 25 Nov), December's early on Fri 18 Dec (payday Fri 25 Dec).
  const versions = [WAS, limitFrom('2026-11-25', 400), limitFrom('2026-12-25', 500)]
  const salaries = ['2026-10-23', '2026-11-20', '2026-12-18']
  const spent = [spend('2026-11-22', 50, 'Food'), spend('2026-12-20', 70, 'Food')]

  it.each([
    ['no restart', []],
    ['a restart after the second salary, 26 Dec', [whole('2026-12-26')]],
    ['a restart after the first salary only, 26 Nov', [whole('2026-11-26')]],
    ['a restart after each, 26 Nov and 26 Dec', [whole('2026-11-26'), whole('2026-12-26')]],
  ])('PERIOD-13.5 each change applies from its own salary: %s', (_, starts) => {
    const r = limits(
      worldSnapshot({ versions, salaries, starts, extra: spent, today: '2026-12-28' }),
    )
    const limitOn = (day: string) => r.filter((p) => p[0] <= day).pop()![2]
    expect(limitOn('2026-11-19')).toEqual(EUR(300))
    expect(limitOn('2026-11-20')).toEqual(EUR(400))
    expect(limitOn('2026-12-17')).toEqual(EUR(400))
    expect(limitOn('2026-12-18')).toEqual(EUR(500))
    expect(limitOn('2026-12-27')).toEqual(EUR(500))
    // 20-25 Nov and 18-25 Dec each hold their own new limit, whichever restart came.
    expect(r.find((p) => p[0] === '2026-11-20')![2]).toEqual(EUR(400))
    expect(r.find((p) => p[0] === '2026-12-18')![2]).toEqual(EUR(500))
  })

  it('PERIOD-13.5 a restart after the second salary does not move the first change', () => {
    const r = limits(
      worldSnapshot({
        versions,
        salaries,
        starts: [whole('2026-12-26')],
        extra: spent,
        today: '2026-12-28',
      }),
    )
    expect(r).toEqual([
      ['2026-10-23', '2026-11-19', EUR(300), 300, 0],
      ['2026-11-20', '2026-12-17', EUR(400), 400, 50],
      ['2026-12-18', '2026-12-25', EUR(500), 500, 70],
      ['2026-12-26', '2027-01-24', EUR(500), 500, 0],
    ])
  })
})

describe('PERIOD-13.5 variations of the early salary', () => {
  const next400 = [WAS, limitFrom('2026-11-25', 400)]
  const restart = [whole('2026-11-26')]
  const EXPECTED = [
    ['2026-10-23', '2026-11-19', EUR(300), 300, 0],
    ['2026-11-20', '2026-11-25', EUR(400), 400, 0],
    ['2026-11-26', '2026-12-24', EUR(400), 400, 0],
  ]

  it('PERIOD-13.5 a salary paid in another currency is an early salary as well', () => {
    const usd = moneyAmount(300000, 2, 'USD')
    const salaryUsd = earn('2026-11-20', 0, 'Salary')
    salaryUsd.amount__to = usd
    salaryUsd.amount__from = usd
    salaryUsd.categories = [part('Salary', 300000, 'USD')]
    const w: World = {
      versions: next400,
      starts: restart,
      salaries: ['2026-10-23'],
      extra: [salaryUsd],
    }
    expect(limits(worldSnapshot(w))).toEqual(EXPECTED)
  })

  it.each([
    // [payday day, the early salary, the restart after it, the first period's end]
    [
      '30 Nov, the last day of the month, for a payday on 5 Dec',
      5,
      '2026-11-30',
      '2026-12-05',
      '2026-12-06',
    ],
    [
      '28 Feb, the last day of a short month, for a payday on 3 Mar',
      3,
      '2027-02-28',
      '2027-03-03',
      '2027-03-04',
    ],
  ])('PERIOD-13.5 an early salary on %s', (_, day, salary, payDay, restartDay) => {
    const definition: PeriodDefinition = {
      ...(payday(tagRule('Salary')) as Extract<PeriodDefinition, { kind: 'months' }>),
      day,
      weekend_shift: 'none',
    }
    const previous = addDays(payDay, -34)
    const today = addDays(restartDay, 2)
    const early = salary
    const w: World = {
      versions: [WAS, limitFrom(payDay, 400)],
      starts: [whole(restartDay)],
      salaries: [previous, early],
      definition,
      today,
    }
    const r = limits(worldSnapshot(w), early)
    expect(r.slice(0, 2)).toEqual([
      [early, addDays(restartDay, -1), EUR(400), 400, 0],
      [restartDay, expect.anything(), EUR(400), 400, 0],
    ])
    expect(limits(worldSnapshot({ ...w, starts: [] }), early)[0]![2]).toEqual(EUR(400))
  })

  it('PERIOD-13.5 a salary rule naming an account that is archived later changes nothing', () => {
    const rule: RuleNode = { type: 'account', id: id('card'), negated: false }
    const card = (archived: Date | null): Account => ({
      id: id('card'),
      name: 'card',
      balance: moneyAmount(0, 2, 'EUR'),
      is_cash: false,
      tags: [],
      colour: '#000000',
      icon: { kind: 'set', set: 'prime', name: 'wallet' },
      grouping_id: null,
      sort_order: 0,
      archived_at_utc: archived,
      created_at_utc: new Date('2026-10-01T00:00:00.000Z'),
      updated_at_utc: new Date('2026-10-01T00:00:00.000Z'),
      deleted_at_utc: null,
    })
    const base: World = {
      versions: next400,
      starts: restart,
      salaries: ['2026-10-23', '2026-11-20'],
      salaryRule: rule,
    }
    const active = limits(worldSnapshot({ ...base, accounts: [card(null)] }))
    const archived = limits(
      worldSnapshot({ ...base, accounts: [card(new Date('2026-12-01T00:00:00.000Z'))] }),
    )
    expect(active).toEqual(EXPECTED)
    expect(archived).toEqual(active)
  })
})

describe('PERIOD-13.5 a salary that turns out not to be early', () => {
  const next400 = [WAS, limitFrom('2026-11-25', 400)]
  const restart = [whole('2026-11-26')]

  it('PERIOD-13.5 a salary moved from 20 Nov to after the payday takes the change on its new day', () => {
    const early = limits(
      worldSnapshot({ versions: next400, starts: restart, salaries: ['2026-10-23', '2026-11-20'] }),
    )
    expect(early[1]).toEqual(['2026-11-20', '2026-11-25', EUR(400), 400, 0])
    const moved = limits(
      worldSnapshot({ versions: next400, starts: restart, salaries: ['2026-10-23', '2026-11-27'] }),
    )
    const limitOn = (day: string) => moved.filter((p) => p[0] <= day).pop()![2]
    // 20-25 Nov keep 300 €: the salary did not come, and the 400 € starts with the restart's
    // period on 26 Nov, the first one after the payday, as it did before this rule.
    expect(limitOn('2026-11-20')).toEqual(EUR(300))
    expect(limitOn('2026-11-25')).toEqual(EUR(300))
    expect(limitOn('2026-11-26')).toEqual(EUR(400))
    // With no restart the change waits for the salary's own period.
    const bare = limits(
      worldSnapshot({ versions: next400, salaries: ['2026-10-23', '2026-11-27'] }),
    )
    expect(bare.filter((p) => p[0] < '2026-11-27').map((p) => p[2])).toEqual([EUR(300)])
    expect(bare.find((p) => p[0] === '2026-11-27')![2]).toEqual(EUR(400))
    expect(moved.find((p) => p[0] === '2026-11-27')![2]).toEqual(EUR(400))
  })

  it('PERIOD-13.5 a salary deleted again sends the change back to the payday', () => {
    const run = (salaries: string[], starts: PeriodStart[]) =>
      limits(worldSnapshot({ versions: next400, starts, salaries, today: '2026-11-28' }))
    expect(run(['2026-10-23', '2026-11-20'], restart)[1]).toEqual([
      '2026-11-20',
      '2026-11-25',
      EUR(400),
      400,
      0,
    ])
    // The salary is gone: 300 € until the payday, and the restart's period is the first after it.
    expect(run(['2026-10-23'], restart)).toEqual([
      ['2026-10-23', '2026-11-25', EUR(300), 300, 0],
      ['2026-11-26', '2026-11-28', EUR(400), 400, 0],
    ])
    // With no restart the payday is still awaited, and nothing has changed.
    expect(run(['2026-10-23'], [])).toEqual([['2026-10-23', '2026-11-28', EUR(300), 300, 0]])
  })
})

describe('PERIOD-13.5 the gauge and the pile of the salary period', () => {
  const OWN_CARRY = { ...FOOD, carry_over: { ...DROP, leftover: OWN, overspend: OWN } }
  const spent = [
    spend('2026-10-28', 120, 'Food'),
    spend('2026-11-22', 50, 'Food'),
    spend('2026-11-27', 30, 'Food'),
  ]
  const salaries = ['2026-10-23', '2026-11-20']
  const viewsOf = (versions: BudgetVersion[], starts: PeriodStart[]) =>
    periodViews(worldSnapshot({ versions, starts, salaries, extra: spent, today: '2026-11-28' }))
      .filter((p) => p.period.start >= '2026-11-20')
      .map((p) => ({
        start: p.period.start,
        end: p.period.end,
        limit: p.settings.limit,
        available: p.ledger.available,
        pile: p.ledger.pile_at_start,
        carried_in: p.ledger.carried_in,
        result: p.ledger.result,
        kept: p.ledger.kept,
        sent: p.ledger.sent,
        dropped: p.ledger.dropped,
        spent: p.spent.value,
      }))

  it.each([
    ['whole period, 26 Nov', [whole('2026-11-26')]],
    ['only this budget, 26 Nov', [periodStart('payday', 'food', '2026-11-26')]],
    ['whole period, 22 Nov', [whole('2026-11-22')]],
    ['none', []],
  ])('PERIOD-13.5 equals a change saved on the salary day by hand: %s', (_, starts) => {
    const saved = [
      version('food', '2026-10-01', OWN_CARRY),
      limitFrom('2026-11-25', 400, OWN_CARRY),
    ]
    const byHand = [
      version('food', '2026-10-01', OWN_CARRY),
      version('food', '2026-11-20', { ...OWN_CARRY, limit: EUR(400) }),
    ]
    const got = viewsOf(saved, starts)
    expect(got.length).toBeGreaterThan(0)
    expect(got[0]).toMatchObject({ start: '2026-11-20', limit: EUR(400) })
    expect(got).toEqual(viewsOf(byHand, starts))
  })
})

describe('PERIOD-13.5 generated salary days, paydays and restarts', () => {
  type Start = PeriodContext['starts'][number]
  const month = (payDay: number): PeriodDefinition => ({
    kind: 'months',
    every: 1,
    day: payDay,
    anchor: '2020-01',
    weekend_shift: 'none',
    weekend: [6, 7],
    salary: { rule: { type: 'everything' }, days_before: 7, days_after: 7 },
  })

  it('PERIOD-13.5 the payday lands never before the salary and never after the payday', () => {
    const rnd = seededRandom(1305)
    const cases = distinctCases()
    const broken: string[] = []
    for (let i = 0; i < 600; i++) {
      const payDay = rnd.int(10, 28)
      const payDate = `2026-11-${String(payDay).padStart(2, '0')}`
      const salary = addDays(payDate, -rnd.int(1, 7))
      const restart = addDays(payDate, rnd.int(-15, 20))
      const runs: StartRuns = rnd.pick(['to_period_end', 'one_period'] as const)
      const own = rnd.int(0, 1) === 1
      const start: Start = {
        budget_id: own ? asShortId('food') : null,
        date: restart,
        runs,
      }
      const c: PeriodContext = {
        versions: [{ from: '2020-01-01', value: month(payDay) }],
        starts: [start],
        budgetId: own ? asShortId('food') : null,
        salaryDays: [addDays(salary, -30), salary],
        journeyDates: () => null,
        today: addDays(restart, 1) > salary ? addDays(restart, 1) : salary,
      }
      cases.add(`${payDay}|${salary}|${restart}|${runs}|${own}`)
      const landing = nearestPeriodStart(c, payDate).day
      const followed = followedStart(c, payDate)?.day ?? landing
      const message = JSON.stringify({ payDate, salary, restart, runs, own, landing, followed })
      // Never before the salary's day; a restart after it never takes it off that day; never
      // later than the payday, unless a restart's one full period holds the salary's day.
      const early = landing >= salary && followed >= salary
      const kept = restart <= salary || (landing === salary && followed === salary)
      const notLate =
        (runs === 'one_period' && restart <= salary) || (landing <= payDate && followed <= payDate)
      if (!early || !kept || !notLate) broken.push(message)
    }
    expect(broken).toEqual([])
    expect(cases.count).toBeGreaterThan(500)
  })
})
