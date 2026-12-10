import { describe, expect, it } from 'vitest'
import { asShortId } from '@/db/shortId'
import type { Tag, Transaction } from '@/db/types'
import { applied, part } from '@/aggregation/__tests__/fixtures'
import { moneyAmount } from '@/db/MoneyAmount'
import { RateHistory } from '@/money/rateHistory'
import { byId, tag } from '@/tags/__tests__/fixtures'
import { createBudgetEngine, type EngineSnapshot } from '../engine'
import {
  historyNote,
  pastDifferences,
  simulateTagEdit,
  widenRule,
  withNote,
  type TagEdit,
} from '../tagHistory'
import {
  budget,
  earn,
  EUR,
  namedPeriod,
  OWN,
  payday,
  periodVersion,
  settings,
  snapshot,
  spend,
  tagRule,
  version,
} from './fixtures'

const id = asShortId
const NOW = new Date('2026-11-14T10:00:00.000Z')

// Food › Coffee, Food › Groceries, Leisure; budgets Food and Leisure on calendar months.
const TAGS: Tag[] = [
  tag('food', { name: 'Food' }),
  tag('coffee', { name: 'Coffee', parent_id: id('food') }),
  tag('groceries', { name: 'Groceries', parent_id: id('food') }),
  tag('leisure', { name: 'Leisure' }),
]

function world(over: Partial<EngineSnapshot> = {}): EngineSnapshot {
  return snapshot({
    historyLength: Infinity,
    tags: TAGS,
    transactions: [spend('2026-10-10', 5, 'coffee'), spend('2026-10-10', 50, 'groceries')],
    budgets: [budget('food'), budget('leisure')],
    budgetVersions: [
      version('food', '2026-10-01', settings({ rule: tagRule('food') })),
      version('leisure', '2026-10-01', settings({ rule: tagRule('leisure') })),
    ],
    ...over,
  })
}

/** The engine's results before and after `edit`, as the store works them out. */
function impact(s: EngineSnapshot, edit: TagEdit) {
  const engine = createBudgetEngine()
  const before = engine.compute(s)
  const after = simulateTagEdit(s.tags, s.transactions, edit, NOW)
  return pastDifferences(before, engine.compute({ ...s, ...after }))
}

describe('pastDifferences', () => {
  it('lists the closed periods a move changes, per budget', () => {
    const changes = impact(world(), { kind: 'move', id: id('coffee'), parent_id: id('leisure') })
    expect(changes).toHaveLength(2)
    expect(changes.map((c) => c.budget_id)).toEqual(['food', 'leisure'])
    const [food, leisure] = changes
    expect(food!.periods).toHaveLength(1)
    expect(food!.periods[0]).toMatchObject({
      period: { start: '2026-10-01', end: '2026-10-31' },
      currency: 'EUR',
      before: { value: 55 },
      after: { value: 50 },
    })
    expect(leisure!.periods).toHaveLength(1)
    expect(leisure!.periods[0]).toMatchObject({
      period: { start: '2026-10-01', end: '2026-10-31' },
      before: { value: 0 },
      after: { value: 5 },
    })
  })

  it('lists the changed periods newest first, leaving out those that keep their totals', () => {
    const changes = impact(
      world({
        transactions: [
          spend('2026-08-03', 7, 'coffee'),
          spend('2026-09-03', 50, 'groceries'),
          spend('2026-10-10', 5, 'coffee'),
        ],
        budgetVersions: [
          version('food', '2026-08-01', settings({ rule: tagRule('food') })),
          version('leisure', '2026-08-01', settings({ rule: tagRule('leisure') })),
        ],
      }),
      { kind: 'move', id: id('coffee'), parent_id: id('leisure') },
    )
    expect(changes[0]!.periods.map((p) => [p.period.start, p.before.value, p.after.value])).toEqual(
      [
        ['2026-10-01', 5, 0],
        ['2026-08-01', 7, 0],
      ],
    )
  })

  it('leaves out the period holding today: it is not past', () => {
    const changes = impact(world({ transactions: [spend('2026-11-10', 5, 'coffee')] }), {
      kind: 'move',
      id: id('coffee'),
      parent_id: id('leisure'),
    })
    expect(changes).toEqual([])
  })

  it('compares each period with the one holding its start when a salary moves', () => {
    // A payday month on the 25th, started by Salary; merging Bonus (21 Sep)
    // into Salary starts September's period on the 21st instead of the 25th,
    // so the Food row of 22 Sep moves into it.
    const changes = impact(
      world({
        tags: [...TAGS, tag('salary', { name: 'Salary' }), tag('bonus', { name: 'Bonus' })],
        transactions: [
          earn('2026-08-25', 3000, 'salary'),
          earn('2026-09-21', 100, 'bonus'),
          spend('2026-09-22', 40, 'food'),
          earn('2026-09-25', 3000, 'salary'),
          earn('2026-10-23', 3000, 'salary'),
        ],
        budgets: [budget('food')],
        periods: [namedPeriod('pay')],
        periodVersions: [periodVersion('pay', '2020-01-01', payday(tagRule('salary')))],
        budgetVersions: [
          version('food', '2026-08-25', settings({ rule: tagRule('food'), period_id: id('pay') })),
        ],
      }),
      { kind: 'merge', source_id: id('bonus'), target_id: id('salary') },
    )
    expect(
      changes[0]!.periods.map((p) => [p.period.start, p.period.end, p.before.value, p.after.value]),
    ).toEqual([
      ['2026-09-25', '2026-10-22', 0, 40],
      ['2026-08-25', '2026-09-24', 40, 0],
    ])
  })

  it('counts a closed period that becomes part of the running one as a change', () => {
    // Salary under Income starts the payday months; deleting Income leaves the
    // rule finding no salary, so the period started by the salary of 19 Nov
    // falls back to its expected day, 25 Nov: 23 Oct – 18 Nov is no longer a
    // closed period, and its Food row now counts in the running one.
    const changes = impact(
      world({
        today: '2026-11-24',
        shownDate: '2026-11-24',
        tags: [
          ...TAGS,
          tag('income', { name: 'Income' }),
          tag('salary', { name: 'Salary', parent_id: id('income') }),
        ],
        transactions: [
          earn('2026-10-23', 3000, 'salary'),
          spend('2026-11-05', 40, 'food'),
          earn('2026-11-19', 3000, 'salary'),
        ],
        budgets: [budget('food')],
        periods: [namedPeriod('pay')],
        periodVersions: [periodVersion('pay', '2020-01-01', payday(tagRule('income')))],
        budgetVersions: [
          version('food', '2026-10-23', settings({ rule: tagRule('food'), period_id: id('pay') })),
        ],
      }),
      { kind: 'delete', id: id('income') },
    )
    expect(
      changes[0]!.periods.map((p) => [p.period.start, p.period.end, p.before.value, p.after.value]),
    ).toEqual([['2026-10-23', '2026-11-18', 40, 40]])
  })

  // A1 review M3: such a period was listed as counting nothing ("40.00 € → 0.00 €"), though its
  // rows now count in the running period.
  it('BUDGET-05.9 a closed period that becomes part of the running one is listed with that period and what it counts', () => {
    const changes = impact(
      world({
        today: '2026-11-22',
        shownDate: '2026-11-22',
        tags: [
          ...TAGS,
          tag('income', { name: 'Income' }),
          tag('salary', { name: 'Salary', parent_id: id('income') }),
        ],
        transactions: [
          earn('2026-10-23', 3000, 'salary'),
          spend('2026-11-05', 40, 'food'),
          spend('2026-11-21', 15, 'food'),
          // Dated after today, in the running period: booked, not spent so far (review N1).
          spend('2026-11-23', 7, 'food'),
          earn('2026-11-19', 3000, 'salary'),
        ],
        budgets: [budget('food')],
        periods: [namedPeriod('pay')],
        periodVersions: [periodVersion('pay', '2020-01-01', payday(tagRule('income')))],
        budgetVersions: [
          version('food', '2026-10-23', settings({ rule: tagRule('food'), period_id: id('pay') })),
        ],
      }),
      { kind: 'delete', id: id('income') },
    )
    const [change] = changes[0]!.periods
    expect(change!.open?.start).toBe('2026-10-23')
    expect(change!.open?.end).not.toBe('2026-11-18')
    // What the running period has spent so far, as its gauge shows: 40.00 € and 21 Nov's 15.00 €,
    // not 23 Nov's 7.00 €.
    expect([change!.before.value, change!.after.value]).toEqual([40, 55])
  })

  it('takes no float noise for a change: two parts a merge made one', () => {
    // 0.10 $ + 0.20 $ converted one by one add up to 0.30000000000000004 €;
    // the merged part converts to 0.3 €.
    const usd = (cents: number) => moneyAmount(cents, 2, 'USD')
    const row = spend('2026-10-10', 0, 'coffee', {
      amount__from: usd(30),
      amount__to: usd(30),
      categories: [part('coffee', 10, 'USD'), part('groceries', 20, 'USD')],
    })
    const s = world({
      transactions: [row],
      rates: RateHistory.fromApplied([applied('2026-10-10', 'EUR', 'USD', 1)]),
    })
    const before = createBudgetEngine().compute(s).budgets.get(id('food'))!.history[0]!.by_end
    expect(before).toMatchObject({ exact: null, value: 0.1 + 0.2 })
    expect(
      impact(s, { kind: 'merge', source_id: id('coffee'), target_id: id('groceries') }),
    ).toEqual([])
  })

  it('tells an exact total from a converted one', () => {
    // Leisure counted nothing (an exact 0 €); after the merge it counts 10 $.
    const usd = moneyAmount(1000, 2, 'USD')
    const s = world({
      transactions: [
        spend('2026-10-10', 0, 'coffee', {
          amount__from: usd,
          amount__to: usd,
          categories: [part('coffee', 1000, 'USD')],
        }),
      ],
      rates: RateHistory.fromApplied([applied('2026-10-10', 'EUR', 'USD', 2)]),
    })
    const changes = impact(s, { kind: 'merge', source_id: id('coffee'), target_id: id('leisure') })
    const leisure = changes.find((c) => c.budget_id === 'leisure')!
    expect(leisure.periods[0]!.before).toMatchObject({ value: 0, exact: EUR(0) })
    expect(leisure.periods[0]!.after).toMatchObject({ exact: null })
  })

  it('finds nothing for an edit no rule reaches', () => {
    const changes = impact(
      world({
        tags: [...TAGS, tag('transport', { name: 'Transport' }), tag('travel', { name: 'Travel' })],
        transactions: [spend('2026-10-10', 5, 'coffee'), spend('2026-10-10', 20, 'transport')],
      }),
      { kind: 'move', id: id('transport'), parent_id: id('travel') },
    )
    expect(changes).toEqual([])
  })

  it('finds no change for a deleted leaf: its rows still count under its parent', () => {
    // A 5 € October row at the merchant Rewe, under Shops; a budget on Shops.
    const s = world({
      tags: [
        ...TAGS,
        tag('shops', { kind: 'merchant', name: 'Shops' }),
        tag('rewe', { kind: 'merchant', name: 'Rewe', parent_id: id('shops') }),
      ],
      transactions: [spend('2026-10-10', 5, 'groceries', { merchant_id: id('rewe') })],
      budgets: [budget('shops')],
      budgetVersions: [version('shops', '2026-10-01', settings({ rule: tagRule('shops') }))],
    })
    const engine = createBudgetEngine()
    const after = simulateTagEdit(s.tags, s.transactions, { kind: 'delete', id: id('rewe') }, NOW)
    const result = engine.compute({ ...s, ...after })
    expect(result.budgets.get(id('shops'))!.history[0]!.by_end.value).toBe(5)
    expect(impact(s, { kind: 'delete', id: id('rewe') })).toEqual([])
  })

  it('finds a deleted parent: its sub-tags move up, out of its subtree', () => {
    const changes = impact(world(), { kind: 'delete', id: id('food') })
    expect(changes.map((c) => c.budget_id)).toEqual(['food'])
    expect(changes[0]!.periods[0]).toMatchObject({ before: { value: 55 }, after: { value: 0 } })
  })

  it('finds a merge: the target now counts the source past rows', () => {
    const changes = impact(world(), {
      kind: 'merge',
      source_id: id('coffee'),
      target_id: id('leisure'),
    })
    expect(changes.map((c) => [c.budget_id, c.periods[0]!.after.value])).toEqual([
      ['food', 50],
      ['leisure', 5],
    ])
  })

  // Row 12 of A1's table: a period counting the same can still end differently, through what an
  // earlier period carries into it. The carry-over then changes what is left.
  it('BUDGET-05.9 GAUGE-02.7 lists a closed period whose total stays but whose result changes, with its result', () => {
    const own = settings({
      rule: tagRule('food'),
      carry_over: { leftover: OWN, overspend: OWN, expiry: { kind: 'never' } },
    })
    const changes = impact(
      world({
        transactions: [
          spend('2026-08-03', 7, 'coffee'),
          spend('2026-09-03', 50, 'groceries'),
          spend('2026-10-10', 5, 'coffee'),
        ],
        budgetVersions: [
          version('food', '2026-08-01', own),
          version('leisure', '2026-08-01', settings({ rule: tagRule('leisure') })),
        ],
      }),
      { kind: 'move', id: id('coffee'), parent_id: id('leisure') },
    )
    const food = changes.find((c) => c.budget_id === id('food'))!
    expect(
      food.periods.map((p) => [p.period.start, p.before.value, p.after.value, p.result ?? null]),
    ).toEqual([
      // October counts 5 less, and its leftover takes September's 7 more.
      ['2026-10-01', 5, 0, null],
      // September still counts 50; August's 7 less leaves 7 more to carry into it.
      ['2026-09-01', 50, 50, { before: 700 + 693 - 50, after: 700 + 700 - 50 }],
      ['2026-08-01', 7, 0, null],
    ])
  })

  it('BUDGET-05.9 lists no result for a period whose total and result both stay', () => {
    // Nothing carried: September keeps its total and its result.
    const changes = impact(
      world({
        transactions: [
          spend('2026-08-03', 7, 'coffee'),
          spend('2026-09-03', 50, 'groceries'),
        ],
        budgetVersions: [
          version('food', '2026-08-01', settings({ rule: tagRule('food') })),
          version('leisure', '2026-08-01', settings({ rule: tagRule('leisure') })),
        ],
      }),
      { kind: 'move', id: id('coffee'), parent_id: id('leisure') },
    )
    const food = changes.find((c) => c.budget_id === id('food'))!
    expect(food.periods.map((p) => [p.period.start, 'result' in p])).toEqual([
      ['2026-08-01', false],
    ])
  })
})

// A category's income flag decides whether an income in it is earnings or a
// refund (budgets design §4.2), and it lives on the tag as it is now.
describe('GAUGE-02.7 the income flag', () => {
  /** Gifts › Birthday, Groceries; "Joint card" counts all spending on calendar months from September. */
  function gifts(
    over: { gifts?: Partial<Tag>; tags?: Tag[]; transactions?: Transaction[] } = {},
  ): EngineSnapshot {
    return snapshot({
      historyLength: Infinity,
      tags: [
        tag('gifts', { name: 'Gifts', ...over.gifts }),
        tag('birthday', { name: 'Birthday', parent_id: id('gifts') }),
        tag('groceries', { name: 'Groceries' }),
        ...(over.tags ?? []),
      ],
      transactions: over.transactions ?? [
        spend('2026-10-05', 80, 'groceries'),
        earn('2026-10-12', 50, 'gifts'),
      ],
      budgets: [budget('joint')],
      budgetVersions: [version('joint', '2026-09-01', settings())],
    })
  }
  const flag = (is_income: boolean | null, of = 'gifts'): TagEdit => ({
    kind: 'income',
    id: id(of),
    is_income,
  })
  /** `s` with `edits` applied in order, as one save would leave it. */
  const edited = (s: EngineSnapshot, edits: readonly TagEdit[]): EngineSnapshot => ({
    ...s,
    ...edits.reduce((w, e) => simulateTagEdit(w.tags, w.transactions, e, NOW), {
      tags: s.tags,
      transactions: s.transactions,
    } as {
      tags: readonly Tag[]
      transactions: readonly Transaction[]
    }),
  })
  /** Each changed period as [budget, start, before, after]. */
  const changed = (s: EngineSnapshot, ...edits: TagEdit[]) => {
    const engine = createBudgetEngine()
    return pastDifferences(engine.compute(s), engine.compute(edited(s, edits))).flatMap((b) =>
      b.periods.map((p) => [b.budget_id, p.period.start, p.before.value, p.after.value]),
    )
  }

  it('GAUGE-02.7 marking a category income turns its past refunds into earnings in the simulation', () => {
    const s = gifts()
    const result = simulateTagEdit(s.tags, s.transactions, flag(true), NOW)
    expect(result.tags.find((t) => t.id === 'gifts')).toMatchObject({
      is_income: true,
      updated_at_utc: NOW,
    })
    expect(result.tags.find((t) => t.id === 'groceries')).toBe(s.tags[2]) // others stay the same objects
    expect(result.transactions).toBe(s.transactions) // no row changes
    expect(s.tags[0]!.is_income).toBeNull() // the input is not changed
    // October: 80 € of groceries less a 50 € refund; once Gifts is income, the 50 € is earnings.
    const engine = createBudgetEngine()
    const october = (r: EngineSnapshot) => engine.compute(r).budgets.get(id('joint'))!.history[0]!
    expect(october(s).by_end.value).toBe(30)
    expect(october({ ...s, ...result }).by_end.value).toBe(80)
  })

  it.each([
    ['off → on', {}, true, 30, 80],
    ['on → off', { is_income: true }, false, 80, 30],
    ['own → inherited', { is_income: true, parent_id: id('other') }, null, 80, 30],
  ] as const)('GAUGE-02.7 a flag changed %s changes the past it counted', (_, own, next, a, b) => {
    const s = gifts({ gifts: own, tags: [tag('other', { name: 'Other' })] })
    expect(changed(s, flag(next))).toEqual([['joint', '2026-10-01', a, b]])
  })

  it('GAUGE-02.7 an inheriting sub-category follows', () => {
    const s = gifts({
      transactions: [spend('2026-10-05', 80, 'groceries'), earn('2026-10-12', 50, 'birthday')],
    })
    expect(changed(s, flag(true))).toEqual([['joint', '2026-10-01', 30, 80]])
  })

  it('GAUGE-02.7 a sub-category with its own flag, or merged into another, keeps its counts', () => {
    // Birthday says "not income" itself. Old, a sub-category of Gifts that
    // inherits, was merged into Presents (top level), which pointed its 20 €
    // refund at Presents: it counts by Presents' flag now, not Gifts'.
    const own = (s: EngineSnapshot) => ({
      ...s,
      tags: s.tags.map((t) => (t.id === 'birthday' ? { ...t, is_income: false } : t)),
    })
    const unmerged = gifts({
      tags: [
        tag('presents', { name: 'Presents' }),
        tag('old', { name: 'Old', parent_id: id('gifts') }),
      ],
      transactions: [
        spend('2026-10-05', 80, 'groceries'),
        earn('2026-10-12', 50, 'birthday'),
        earn('2026-10-14', 20, 'old'),
      ],
    })
    const merge: TagEdit = { kind: 'merge', source_id: id('old'), target_id: id('presents') }
    const s = edited(unmerged, [merge])
    expect(s.tags.find((t) => t.id === 'old')).toMatchObject({ merged_into_id: 'presents' })
    // October: 80 € less the two refunds, 50 € and 20 €.
    expect(changed(own(s), flag(true))).toEqual([])
    // The test can tell: under an inheriting Birthday the 50 € turns into earnings,
    expect(changed(s, flag(true))).toEqual([['joint', '2026-10-01', 10, 60]])
    // and before the merge Old's 20 € followed Gifts too.
    expect(changed(own(unmerged), flag(true))).toEqual([['joint', '2026-10-01', 10, 30]])
  })

  it('GAUGE-02.7 a sub-category set back to inherited follows a parent that is income', () => {
    // Birthday says "not income" under Gifts (income): its 50 € is a refund.
    // Set back to inherited it is earnings with Gifts, which changes October.
    const s = gifts({
      gifts: { is_income: true },
      transactions: [spend('2026-10-05', 80, 'groceries'), earn('2026-10-12', 50, 'birthday')],
    })
    const own = s.tags.map((t) => (t.id === 'birthday' ? { ...t, is_income: false } : t))
    expect(changed({ ...s, tags: own }, flag(null, 'birthday'))).toEqual([
      ['joint', '2026-10-01', 30, 80],
    ])
  })

  it('GAUGE-02.7 pastDifferences lists the closed period that changes', () => {
    // November holds today: not past, so not listed though its refund changes too.
    const s = gifts({
      transactions: [
        spend('2026-10-05', 80, 'groceries'),
        earn('2026-10-12', 50, 'gifts'),
        earn('2026-11-03', 10, 'gifts'),
      ],
    })
    const engine = createBudgetEngine()
    const impacts = pastDifferences(engine.compute(s), engine.compute(edited(s, [flag(true)])))
    expect(impacts).toHaveLength(1)
    expect(impacts[0]!.budget_id).toBe('joint')
    expect(impacts[0]!.periods).toHaveLength(1)
    expect(impacts[0]!.periods[0]).toMatchObject({
      period: { start: '2026-10-01', end: '2026-10-31' },
      currency: 'EUR',
      before: { value: 30 },
      after: { value: 80 },
    })
  })

  it('GAUGE-02.7 a move and a flag change in one save are worked out together', () => {
    // Gifts says "not income" under Earnings (income). Moved to the top level
    // and set to inherit, it inherits "not income" there: no change. The flag
    // alone, inheriting from Earnings where Gifts is, would be one.
    const s = gifts({
      gifts: { is_income: false, parent_id: id('earnings') },
      tags: [tag('earnings', { name: 'Earnings', is_income: true })],
    })
    const move: TagEdit = { kind: 'move', id: id('gifts'), parent_id: null }
    expect(changed(s, move, flag(null))).toEqual([])
    expect(changed(s, flag(null))).toEqual([['joint', '2026-10-01', 30, 80]])
  })
})

describe('simulateTagEdit', () => {
  it('points the source rows at the target and marks the source merged', () => {
    const rows = [
      spend('2026-10-10', 5, 'coffee', { merchant_id: id('coffee'), tags: [id('coffee')] }),
      // Two parts that end up in one category are added together, as the database merge does.
      spend('2026-10-11', 9, 'coffee', {
        categories: [part('coffee', 400), part('groceries', 500)],
      }),
      spend('2026-10-12', 50, 'groceries'),
    ]
    const tags = [...TAGS, tag('espresso', { name: 'Espresso', parent_id: id('coffee') })]
    const { tags: after, transactions } = simulateTagEdit(
      tags,
      rows,
      { kind: 'merge', source_id: id('coffee'), target_id: id('groceries') },
      NOW,
    )
    expect(transactions[0]).toMatchObject({
      merchant_id: 'groceries',
      tags: ['groceries'],
      categories: [{ category_id: 'groceries' }],
    })
    expect(transactions[1]!.categories).toEqual([part('groceries', 900)])
    expect(transactions[2]).toBe(rows[2]) // untouched rows stay the same objects
    const coffee = after.find((t) => t.id === 'coffee')!
    expect(coffee).toMatchObject({ merged_into_id: 'groceries', deleted_at_utc: NOW })
    expect(after.find((t) => t.id === 'espresso')!.parent_id).toBe('groceries')
    // The inputs are not changed.
    expect(tags.find((t) => t.id === 'coffee')!.merged_into_id).toBeNull()
    expect(rows[0]!.merchant_id).toBe('coffee')
  })

  it('moves a tag and leaves the rows alone', () => {
    const rows = [spend('2026-10-10', 5, 'coffee')]
    const result = simulateTagEdit(
      TAGS,
      rows,
      { kind: 'move', id: id('coffee'), parent_id: id('leisure') },
      NOW,
    )
    expect(result.transactions).toBe(rows)
    expect(result.tags.find((t) => t.id === 'coffee')!.parent_id).toBe('leisure')
  })

  it('deletes a tag and lifts its live sub-tags to its parent', () => {
    const tags = [
      tag('home', { name: 'Home' }),
      tag('food', { name: 'Food', parent_id: id('home') }),
      tag('coffee', { name: 'Coffee', parent_id: id('food') }),
      tag('old', { name: 'Old', parent_id: id('food'), deleted_at_utc: NOW }),
    ]
    const result = simulateTagEdit(tags, [], { kind: 'delete', id: id('food') }, NOW)
    const after = byId(...result.tags)
    expect(after.get(id('food'))!.deleted_at_utc).toEqual(NOW)
    expect(after.get(id('coffee'))!.parent_id).toBe('home')
    expect(after.get(id('old'))!.parent_id).toBe('food') // a deleted one stays where it was
  })
})

describe('historyNote', () => {
  const tags = byId(...TAGS)
  it('names the copy and where it went', () => {
    expect(
      historyNote({ kind: 'move', id: id('coffee'), parent_id: id('leisure') }, tags, '2026-11-14'),
    ).toBe('Replaced by Coffee under Leisure on 14 Nov 2026')
    expect(
      historyNote({ kind: 'move', id: id('coffee'), parent_id: null }, tags, '2026-09-03'),
    ).toBe('Replaced by Coffee at the top level on 3 Sep 2026')
  })

  it('names the merge target', () => {
    expect(
      historyNote(
        { kind: 'merge', source_id: id('coffee'), target_id: id('groceries') },
        tags,
        '2026-11-14',
      ),
    ).toBe('Replaced by Groceries on 14 Nov 2026')
  })

  it('says a deleted parent was archived instead', () => {
    expect(historyNote({ kind: 'delete', id: id('food') }, tags, '2026-11-14')).toBe(
      'Archived instead of deleted on 14 Nov 2026',
    )
  })

  it('GAUGE-02.7 names an income-flag change', () => {
    const income = (is_income: boolean | null): TagEdit => ({
      kind: 'income',
      id: id('food'),
      is_income,
    })
    expect(historyNote(income(true), tags, '2026-11-14')).toBe(
      'Marked as an income category on 14 Nov 2026',
    )
    expect(historyNote(income(false), tags, '2026-11-14')).toBe(
      'Marked as not an income category on 14 Nov 2026',
    )
    expect(historyNote(income(null), tags, '2026-11-14')).toBe(
      'Set to inherit the income flag on 14 Nov 2026',
    )
  })
})

describe('withNote', () => {
  const note = 'Replaced by Coffee under Leisure on 14 Nov 2026'
  it('goes after the text already there, never replacing it', () => {
    expect(withNote('Beans and cups', note)).toBe('Beans and cups\n\n' + note)
    expect(withNote('Beans and cups\n', note)).toBe('Beans and cups\n\n' + note)
  })

  it('is the whole description when there is none', () => {
    expect(withNote(null, note)).toBe(note)
    expect(withNote('  ', note)).toBe(note)
  })
})

describe('widenRule', () => {
  it('makes each condition on the old tag one on either tag, keeping its "not"', () => {
    expect(widenRule(tagRule('coffee', true), id('coffee'), id('coffee2'))).toEqual({
      type: 'any',
      negated: true,
      children: [tagRule('coffee'), tagRule('coffee2')],
    })
  })

  it('reaches into blocks and leaves the other conditions as they are', () => {
    const rule = {
      type: 'all' as const,
      negated: false,
      children: [
        tagRule('food'),
        { type: 'any' as const, negated: false, children: [tagRule('coffee')] },
      ],
    }
    expect(widenRule(rule, id('coffee'), id('coffee2'))).toEqual({
      type: 'all',
      negated: false,
      children: [
        tagRule('food'),
        {
          type: 'any',
          negated: false,
          children: [
            { type: 'any', negated: false, children: [tagRule('coffee'), tagRule('coffee2')] },
          ],
        },
      ],
    })
    expect(widenRule(rule, id('tea'), id('tea2'))).toEqual(rule)
  })
})
