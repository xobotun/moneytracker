import { describe, expect, it } from 'vitest'
import { asShortId, type ShortId } from '@/db/shortId'
import type { RuleNode } from '@/aggregation/types'
import {
  NOT_PLACED,
  assembleArrangements,
  decodeBudgetHistory,
  decodeGroupHistory,
  decodePeriodHistory,
  disassembleArrangements,
  encodeBudgetHistory,
  encodeGroupHistory,
  encodePeriodHistory,
  sameApartFromRestarts,
  type Anchored,
  type BudgetTimelines,
  type GroupState,
  type HistoryEntry,
  type Place,
} from '../history'
import type { Arrangement, BudgetSettings, PeriodDefinition } from '../types'
import { historyFromColumn, historyToColumn } from '@/db/columnMappers'
import { CALENDAR_MONTH, CALENDAR_WEEK, EUR, group, settings, tagRule } from './fixtures'

const id = asShortId
const S = settings({ period_id: id('pay'), limit: EUR(650) })
const S700 = { ...S, limit: EUR(700) }
const S750 = { ...S, limit: EUR(750) }
const R: RuleNode = {
  type: 'all',
  negated: false,
  children: [tagRule('food'), tagRule('work', true)],
}
const MONTH_25: PeriodDefinition = {
  ...(CALENDAR_MONTH as Extract<PeriodDefinition, { kind: 'months' }>),
  day: 25,
}

const place = (groupId: string | null, at: number): Place => ({
  group_id: groupId === null ? null : id(groupId),
  place: at,
})
const placed = <T>(from: string, value: T, periodId: string | null = null): Anchored<T> => ({
  from,
  value,
  period_id: periodId === null ? null : id(periodId),
})

describe('budget histories', () => {
  it('stores the first entry complete and later ones with only what changed (data design §2)', () => {
    const t: BudgetTimelines = {
      settings: [
        { from: '2026-08-25', value: S },
        { from: '2026-10-23', value: S700 },
        { from: '2026-11-25', value: { ...S700, rule: R } },
      ],
      places: [placed('2026-08-25', place('household', 1))],
    }
    const entries = encodeBudgetHistory(t)
    expect(entries).toStrictEqual([
      { from: '2026-08-25', set: { ...S, counting: true, group_id: 'household', place: 1 } },
      { from: '2026-10-23', set: { limit: { value: 70000, scale: 2, currency: 'EUR' } } },
      { from: '2026-11-25', set: { rule: R } },
    ])
    expect(decodeBudgetHistory(entries, 'Food')).toEqual(t)
  })

  it('all history leaves the field in the first entry only, and an emptied entry goes', () => {
    const entries = encodeBudgetHistory({
      settings: [
        { from: '2026-08-25', value: S750 },
        { from: '2026-10-23', value: S750 },
        { from: '2026-11-25', value: { ...S750, rule: R } },
      ],
      places: [],
    })
    expect(entries).toStrictEqual([
      { from: '2026-08-25', set: { ...S750, counting: true, group_id: null, place: null } },
      { from: '2026-11-25', set: { rule: R } },
    ])
  })

  it('compares deep fields by value, not identity or key order', () => {
    // As a form builds them: fresh objects, the rule's keys in another order.
    const rebuilt: BudgetSettings = JSON.parse(
      JSON.stringify({
        ...S,
        rule: { children: R.children, negated: false, type: 'all' },
        limit: EUR(700),
      }),
    )
    const entries = encodeBudgetHistory({
      settings: [
        { from: '2026-08-25', value: { ...S, rule: R } },
        { from: '2026-10-23', value: rebuilt },
      ],
      places: [],
    })
    expect(entries[1]).toStrictEqual({
      from: '2026-10-23',
      set: { limit: { value: 70000, scale: 2, currency: 'EUR' } },
    })
  })

  it('stores a field turned off as null', () => {
    const entries = encodeBudgetHistory({
      settings: [
        { from: '2026-08-25', value: S },
        { from: '2026-10-23', value: { ...S, limit: null } },
      ],
      places: [],
    })
    expect(entries[1]).toStrictEqual({ from: '2026-10-23', set: { limit: null } })
  })

  it('stores an archived stretch as counting false, and the next entry differs from the last settings', () => {
    const t: BudgetTimelines = {
      settings: [
        { from: '2026-08-25', value: S },
        { from: '2026-10-01', value: null },
        { from: '2026-11-01', value: S700 },
      ],
      places: [],
    }
    const entries = encodeBudgetHistory(t)
    expect(entries).toStrictEqual([
      { from: '2026-08-25', set: { ...S, counting: true, group_id: null, place: null } },
      { from: '2026-10-01', set: { counting: false } },
      {
        from: '2026-11-01',
        set: { counting: true, limit: { value: 70000, scale: 2, currency: 'EUR' } },
      },
    ])
    expect(decodeBudgetHistory(entries, 'Food').settings).toEqual(t.settings)
  })

  it('refuses a history that starts archived', () => {
    expect(() =>
      encodeBudgetHistory({ settings: [{ from: '2026-08-25', value: null }], places: [] }),
    ).toThrow(RangeError)
  })

  it('keeps keys it does not know', () => {
    const x: HistoryEntry[] = [
      {
        from: '2026-08-25',
        set: { ...S, counting: true, group_id: null, place: null, future: 1 },
      },
    ]
    const decoded = decodeBudgetHistory(x, 'Food')
    expect(decoded.settings[0]!.value).toHaveProperty('future', 1)
    expect(encodeBudgetHistory(decoded)).toEqual(x)
  })

  it('refuses a first entry that lacks a field', () => {
    expect(() =>
      decodeBudgetHistory([{ from: '2026-08-25', set: { flow: 'spending' } }], 'Food'),
    ).toThrow('Food: its first history entry lacks rule')
  })

  it('refuses days out of order', () => {
    const first = encodeBudgetHistory({ settings: [{ from: '2026-10-23', value: S }], places: [] })
    const limit = { limit: EUR(700) }
    expect(() =>
      decodeBudgetHistory([...first, { from: '2026-08-25', set: limit }], 'Food'),
    ).toThrow('Food: history days out of order')
    expect(() =>
      decodeBudgetHistory([...first, { from: '2026-10-23', set: limit }], 'Food'),
    ).toThrow('Food: history days out of order')
  })

  it('refuses an entry whose set is not an object', () => {
    const first = encodeBudgetHistory({ settings: [{ from: '2026-08-25', value: S }], places: [] })
    const broken = { from: '2026-10-23', set: null } as unknown as HistoryEntry
    expect(() => decodeBudgetHistory([...first, broken], 'Food')).toThrow(/^Food: /)
  })

  it('a place change carries the period its day was saved as', () => {
    const t: BudgetTimelines = {
      settings: [{ from: '2026-08-25', value: S }],
      places: [
        placed('2026-08-25', NOT_PLACED),
        placed('2026-12-01', place('household', 0), 'pay'),
      ],
    }
    const entries = encodeBudgetHistory(t)
    expect(entries[1]).toStrictEqual({
      from: '2026-12-01',
      set: { group_id: 'household', place: 0 },
      period_id: 'pay',
    })
    expect(decodeBudgetHistory(entries, 'Food')).toEqual(t)
  })

  it('a period on a day that keeps the place, or a marker on settings that do not change, is not stored', () => {
    const entries = encodeBudgetHistory({
      settings: [
        { from: '2026-08-25', value: S },
        { from: '2026-12-01', value: S700 },
        { from: '2027-01-01', value: S700, follows: true },
      ],
      places: [
        placed('2026-08-25', place('household', 0)),
        placed('2026-12-01', place('household', 0), 'pay'),
        placed('2027-01-01', place('household', 1)),
      ],
    })
    expect(entries.slice(1)).toStrictEqual([
      { from: '2026-12-01', set: { limit: { value: 70000, scale: 2, currency: 'EUR' } } },
      { from: '2027-01-01', set: { place: 1 } },
    ])
  })

  it('a place from before the start folds into the first entry', () => {
    const entries = encodeBudgetHistory({
      settings: [{ from: '2026-08-25', value: S }],
      places: [placed('2026-01-01', place(null, 2))],
    })
    expect(entries).toStrictEqual([
      { from: '2026-08-25', set: { ...S, counting: true, group_id: null, place: 2 } },
    ])
  })

  it("a version saved as its period's start keeps its marker", () => {
    const entries = encodeBudgetHistory({
      settings: [
        { from: '2026-08-25', value: S },
        { from: '2026-11-25', value: S700, follows: true },
      ],
      places: [],
    })
    expect(entries[0]).not.toHaveProperty('follows')
    expect(entries[1]).toStrictEqual({
      from: '2026-11-25',
      set: { limit: { value: 70000, scale: 2, currency: 'EUR' } },
      follows: true,
    })
    const decoded = decodeBudgetHistory(entries, 'Food').settings
    expect(decoded[1]).toStrictEqual({ from: '2026-11-25', value: S700, follows: true })
    expect(decoded[0]).not.toHaveProperty('follows')

    const definitions = encodePeriodHistory([
      { from: '2026-01-01', value: CALENDAR_MONTH },
      { from: '2026-03-01', value: MONTH_25, follows: true },
    ])
    expect(definitions[0]).not.toHaveProperty('follows')
    expect(definitions[1]).toStrictEqual({ from: '2026-03-01', set: { day: 25 }, follows: true })
    const back = decodePeriodHistory(definitions, 'Payday month')
    expect(back[1]).toStrictEqual({
      from: '2026-03-01',
      value: MONTH_25,
      follows: true,
    })
    expect(back[0]).not.toHaveProperty('follows')
  })
})

describe('period histories', () => {
  it('stores a definition change of the same kind as its keys, another kind whole', () => {
    const versions = [
      { from: '2026-01-01', value: CALENDAR_MONTH },
      { from: '2026-03-01', value: MONTH_25 },
      { from: '2026-05-01', value: CALENDAR_WEEK },
    ]
    const entries = encodePeriodHistory(versions)
    expect(entries).toStrictEqual([
      { from: '2026-01-01', set: CALENDAR_MONTH },
      { from: '2026-03-01', set: { day: 25 } },
      { from: '2026-05-01', set: CALENDAR_WEEK },
    ])
    expect(decodePeriodHistory(entries, 'Payday month')).toStrictEqual(versions)
  })
})

describe('group histories', () => {
  it("a group's history: complete first entry, ended later", () => {
    const state: GroupState = {
      place: 0,
      inside: 'once',
      below: { kind: 'keep_out_all' },
      ended: false,
    }
    const versions = [placed('2026-11-01', state), placed('2026-12-01', { ...state, ended: true })]
    const entries = encodeGroupHistory(versions)
    expect(entries).toStrictEqual([
      { from: '2026-11-01', set: state },
      { from: '2026-12-01', set: { ended: true } },
    ])
    expect(decodeGroupHistory(entries, 'Household')).toEqual(versions)
  })

  it('a group keeps the period its change was saved as', () => {
    const state: GroupState = { place: 0, inside: 'once', below: { kind: 'shared' }, ended: false }
    const versions = [
      placed('2026-11-01', state),
      placed('2026-11-25', { ...state, inside: 'shared' as const }, 'pay'),
    ]
    const entries = encodeGroupHistory(versions)
    expect(entries[1]).toStrictEqual({
      from: '2026-11-25',
      set: { inside: 'shared' },
      period_id: 'pay',
    })
    expect(decodeGroupHistory(entries, 'Household')).toEqual(versions)
  })
})

describe('the page order', () => {
  const groupState = (
    at: number,
    inside: GroupState['inside'],
    below: GroupState['below'],
    ended = false,
  ): GroupState => ({ place: at, inside, below, ended })

  it('assembles the page order on each day', () => {
    const places = new Map<ShortId, Anchored<Place>[]>([
      [id('work'), [placed('2026-11-01', place('personal', 0))]],
      [id('eat'), [placed('2026-11-01', place('household', 0))]],
      [id('food'), [placed('2026-11-01', place('household', 1))]],
      [id('misc'), [placed('2026-11-01', NOT_PLACED)]],
    ])
    const personal = groupState(0, 'once', { kind: 'keep_out_all' })
    const household = groupState(1, 'shared', { kind: 'shared' })
    const groups = new Map<ShortId, Anchored<GroupState>[]>([
      [id('personal'), [placed('2026-11-01', personal)]],
      [
        id('household'),
        [placed('2026-11-01', household), placed('2026-12-01', { ...household, ended: true })],
      ],
    ])
    expect(assembleArrangements(places, groups)).toEqual([
      {
        from: '2026-11-01',
        value: {
          groups: [
            group('personal', 'once', { kind: 'keep_out_all' }, ['work']),
            group('household', 'shared', { kind: 'shared' }, ['eat', 'food']),
          ],
          ungrouped: [],
        },
        period_id: null,
      },
      {
        from: '2026-12-01',
        value: {
          groups: [group('personal', 'once', { kind: 'keep_out_all' }, ['work'])],
          ungrouped: [],
        },
        period_id: null,
      },
    ])
  })

  it('orders equal places by id', () => {
    const places = new Map<ShortId, Anchored<Place>[]>([
      [id('b2'), [placed('2026-11-01', place(null, 0))]],
      [id('a1'), [placed('2026-11-01', place(null, 0))]],
    ])
    const out = assembleArrangements(places, new Map())
    expect(out.map((v) => v.value.ungrouped)).toEqual([['a1', 'b2']])
  })

  it('drops an order equal to the one before', () => {
    const places = new Map<ShortId, Anchored<Place>[]>([
      [id('a'), [placed('2026-11-01', place(null, 0))]],
      [id('b'), [placed('2026-11-14', NOT_PLACED)]],
    ])
    expect(assembleArrangements(places, new Map()).map((v) => v.from)).toEqual(['2026-11-01'])
  })

  it('drops a leading empty order', () => {
    const places = new Map([[id('misc'), [placed('2026-11-01', NOT_PLACED)]]])
    expect(assembleArrangements(places, new Map())).toEqual([])
  })

  it('disassembles what it assembles', () => {
    const V = [
      {
        from: '2026-11-14',
        value: {
          groups: [group('g', 'shared', { kind: 'shared' }, [])],
          ungrouped: [id('food')],
        },
        period_id: null,
      },
      { from: '2026-12-01', value: { groups: [], ungrouped: [] }, period_id: id('month') },
    ]
    const { places, groups } = disassembleArrangements(V, [id('food')], [id('g')])
    expect(assembleArrangements(places, groups)).toEqual(V)
  })

  it('refuses two orders on one day, an unknown id and a budget listed twice', () => {
    const order = (ungrouped: string[], groupIds: string[] = []): Arrangement => ({
      groups: groupIds.map((g) => group(g, 'shared', { kind: 'shared' }, [])),
      ungrouped: ungrouped.map(id),
    })
    const budgets = [id('food'), id('rent')]
    const groups = [id('g')]
    expect(() =>
      disassembleArrangements(
        [
          { from: '2026-11-14', value: order(['food']) },
          { from: '2026-11-14', value: order(['rent']) },
        ],
        budgets,
        groups,
      ),
    ).toThrow('Two page orders start on 2026-11-14')
    expect(() =>
      disassembleArrangements([{ from: '2026-11-14', value: order(['cats']) }], budgets, groups),
    ).toThrow('Budget cats not found')
    expect(() =>
      disassembleArrangements([{ from: '2026-11-14', value: order([], ['h']) }], budgets, groups),
    ).toThrow('Group h not found')
    const twice: Arrangement = {
      groups: [group('g', 'shared', { kind: 'shared' }, ['food'])],
      ungrouped: [id('food')],
    }
    expect(() =>
      disassembleArrangements([{ from: '2026-11-14', value: twice }], budgets, groups),
    ).toThrow('Budget food is listed twice on 2026-11-14')
  })
})

// PERIOD-13.5, A2 round 4 (option C): the restart markers. A budget entry's settings part and
// place part each carry their own (`from_restart` beside `follows`, `place_from_restart` beside
// `period_id`); a period's entry carries `from_restart`, a group's `place_from_restart`. Each
// comes back as written, never inherited, never on the other part, and never stored alone.
describe('PERIOD-13.5 restart markers', () => {
  const R22 = '2026-11-22'

  it("PERIOD-13.5 a budget entry keeps each part's marker apart, through the column too", () => {
    const t: BudgetTimelines = {
      settings: [
        { from: '2026-10-01', value: S },
        { from: '2026-11-25', value: S700, follows: true, from_restart: R22 },
        { from: '2026-12-25', value: S750, follows: true },
      ],
      places: [
        { from: '2026-10-01', value: NOT_PLACED, period_id: null },
        { from: '2026-11-25', value: place('g', 0), period_id: id('pay') },
        { from: '2026-12-25', value: place('g', 1), period_id: id('pay'), from_restart: R22 },
      ],
    }
    const entries = encodeBudgetHistory(t)
    expect(entries.map((e) => [e.from, e.from_restart, e.place_from_restart])).toEqual([
      ['2026-10-01', undefined, undefined],
      ['2026-11-25', R22, undefined],
      ['2026-12-25', undefined, R22],
    ])
    const column = historyFromColumn(historyToColumn(entries), 'Food')
    expect(decodeBudgetHistory(column, 'Food')).toEqual(t)
  })

  it('PERIOD-13.5 a marker on settings or a place that do not change is not stored', () => {
    const entries = encodeBudgetHistory({
      settings: [
        { from: '2026-10-01', value: S },
        { from: '2026-11-25', value: S, follows: true, from_restart: R22 },
      ],
      places: [
        { from: '2026-10-01', value: NOT_PLACED, period_id: null },
        { from: '2026-11-25', value: place('g', 0), period_id: id('pay') },
        { from: '2026-12-25', value: place('g', 0), period_id: id('pay'), from_restart: R22 },
      ],
    })
    expect(entries.map((e) => [e.from, e.from_restart, e.place_from_restart])).toEqual([
      ['2026-10-01', undefined, undefined],
      ['2026-11-25', undefined, undefined],
    ])
    expect(
      sameApartFromRestarts(
        [{ from: '2026-11-25', value: S, from_restart: R22 }],
        [{ from: '2026-11-25', value: S }],
      ),
    ).toBe(true)
  })

  it('PERIOD-13.5 a period and a group keep their markers', () => {
    const periods = [
      { from: '2020-01-01', value: CALENDAR_MONTH },
      { from: '2026-11-25', value: MONTH_25, follows: true, from_restart: R22 },
    ]
    const periodEntries = encodePeriodHistory(periods)
    expect(periodEntries[1]).toMatchObject({ follows: true, from_restart: R22 })
    expect(decodePeriodHistory(periodEntries, 'Pay')).toEqual(periods)
    const states: Anchored<GroupState>[] = [
      { from: '2026-10-01', value: { place: 0, inside: 'shared', below: { kind: 'shared' }, ended: false }, period_id: null },
      { from: '2026-11-25', value: { place: 0, inside: 'once', below: { kind: 'shared' }, ended: false }, period_id: id('pay'), from_restart: R22 },
    ]
    const groupEntries = encodeGroupHistory(states)
    expect(groupEntries[1]).toMatchObject({ period_id: 'pay', place_from_restart: R22 })
    expect(decodeGroupHistory(groupEntries, 'G')).toEqual(states)
  })

  it('PERIOD-13.5 a page order keeps its marker through disassembling and assembling', () => {
    const food = id('food')
    const g = id('g')
    const versions = [
      { from: '2026-10-01', value: { groups: [group('g', 'shared', { kind: 'shared' }, [])], ungrouped: ['food'].map(id) }, period_id: null },
      { from: '2026-11-25', value: { groups: [group('g', 'shared', { kind: 'shared' }, ['food'])], ungrouped: [] }, period_id: id('pay'), from_restart: R22 },
    ]
    const split = disassembleArrangements(versions, [food], [g])
    expect(split.places.get(food)!.map((v) => v.from_restart)).toEqual([undefined, R22])
    const assembled = assembleArrangements(split.places, split.groups)
    expect(assembled.map((v) => [v.from, v.period_id, v.from_restart])).toEqual([
      ['2026-10-01', null, undefined],
      ['2026-11-25', id('pay'), R22],
    ])
  })
})
