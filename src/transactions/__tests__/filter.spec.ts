import { describe, expect, it } from 'vitest'
import { asShortId, type ShortId } from '@/db/shortId'
import type { TagKind } from '@/db/types'
import { asUuid } from '@/db/uuid'
import { byId, merged, tag } from '@/tags/__tests__/fixtures'
import {
  EMPTY_FILTER,
  FILTER_PARAMS,
  activeFilterCount,
  filterFromQuery,
  filterToQuery,
  focusCategories,
  jumpFromQuery,
  jumpTarget,
  repairFilter,
  statementAccountId,
  toListFilter,
  type ListFilterState,
} from '../filter'

const D1 = asUuid('00000000-0000-7000-8000-000000000001')
const D2 = asUuid('00000000-0000-7000-8000-000000000002')

const ids = (...names: string[]) => names.map(asShortId)
/** A state with the given accounts and, per kind, tags. */
function state(
  accounts: string[] = [],
  tags: Partial<Record<TagKind, string[]>> = {},
  q = '',
): ListFilterState {
  const tagIds: Record<TagKind, readonly ShortId[]> = { ...EMPTY_FILTER.tagIds }
  for (const [kind, names] of Object.entries(tags)) tagIds[kind as TagKind] = ids(...names)
  return { accountIds: ids(...accounts), tagIds, q }
}

describe('filter state', () => {
  it('round-trips the URL query, several ids per parameter', () => {
    const s = state(
      ['acc', 'card'],
      { category: ['food', 'fun'], journey: ['trip'], tag: ['gift'] },
      'café',
    )
    expect(filterToQuery(s)).toEqual({
      account: 'acc,card',
      category: 'food,fun',
      journey: 'trip',
      tag: 'gift',
      q: 'café',
    })
    expect(filterFromQuery(filterToQuery(s))).toEqual(s)
    expect(filterToQuery(EMPTY_FILTER)).toEqual({})
    expect(filterFromQuery({})).toEqual(EMPTY_FILTER)
    expect(FILTER_PARAMS).toEqual([
      'account',
      'category',
      'merchant',
      'location',
      'journey',
      'tag',
      'q',
    ])
  })

  it('reads an old single-id link, a repeated parameter and duplicates', () => {
    expect(filterFromQuery({ account: 'acc', tag: 'food' })).toEqual(
      state(['acc'], { tag: ['food'] }),
    )
    expect(filterFromQuery({ category: ['a,b', 'c'], merchant: 'm,,m', location: '' })).toEqual(
      state([], { category: ['a', 'b', 'c'], merchant: ['m'] }),
    )
  })

  it('leaves the day jumped to out: it is no filter', () => {
    expect(filterFromQuery({ at: '2026-10-27', date: '2026-10-27' })).toEqual(EMPTY_FILTER)
    expect(filterToQuery({ ...EMPTY_FILTER, q: 'x' })).toEqual({ q: 'x' })
  })

  it('reads the day jumped to from `at`, dropping a malformed one', () => {
    expect(jumpFromQuery({ at: '2026-10-27' })).toBe('2026-10-27')
    expect(jumpFromQuery({ at: ['2026-10-26', '2026-10-27'] })).toBe('2026-10-26')
    expect(jumpFromQuery({ at: '2026-02-30' })).toBeNull()
    expect(jumpFromQuery({ at: 'yesterday' })).toBeNull()
    expect(jumpFromQuery({ date: '2026-10-27' })).toBeNull()
    expect(jumpFromQuery({})).toBeNull()
  })

  it("moves a jump only to a day before today; from today on it is today's list", () => {
    expect(jumpTarget('2026-10-29', '2026-10-30')).toBe('2026-10-29')
    expect(jumpTarget('2026-10-30', '2026-10-30')).toBeNull()
    expect(jumpTarget('2026-11-02', '2026-10-30')).toBeNull()
    expect(jumpTarget(null, '2026-10-30')).toBeNull()
  })

  it('counts every selected account and tag; the search is not counted', () => {
    expect(activeFilterCount(EMPTY_FILTER)).toBe(0)
    expect(activeFilterCount({ ...EMPTY_FILTER, q: 'x' })).toBe(0)
    expect(activeFilterCount(state(['a'], { category: ['f', 'g'], journey: ['j'] }, 'x'))).toBe(4)
  })

  it('makes the list a statement only with exactly one account', () => {
    expect(statementAccountId(EMPTY_FILTER)).toBeNull()
    expect(statementAccountId(state(['a']))).toBe('a')
    expect(statementAccountId(state(['a', 'b']))).toBeNull()
  })
})

describe('repairFilter', () => {
  const food = tag('food')
  const lunch = tag('lunch', { parent_id: food.id })
  const snacks = merged('snacks', 'food')
  const gone = tag('gone', { deleted_at_utc: new Date() })
  const shop = tag('shop', { kind: 'merchant' })
  const gift = tag('gift', { kind: 'tag' })
  const tags = byId(food, lunch, snacks, gone, shop, gift)
  const accounts = new Map<ShortId, unknown>([
    [asShortId('acc'), {}],
    [asShortId('card'), {}],
  ])

  it('leads a merged tag to its live tag and collapses the duplicate that makes', () => {
    expect(
      repairFilter(state([], { category: ['snacks', 'lunch', 'food'] }), tags, accounts),
    ).toEqual(state([], { category: ['food', 'lunch'] }))
  })

  it('drops deleted and unknown tags and accounts', () => {
    const s = state(['acc', 'nosuchacct12', 'card'], { category: ['gone', 'nosuchtag'] }, 'x')
    expect(repairFilter(s, tags, accounts)).toEqual(state(['acc', 'card'], {}, 'x'))
  })

  it('reads an id under its own kind: an old `tag` link held a tag of any kind', () => {
    expect(
      repairFilter(
        state([], { tag: ['food', 'gift', 'shop'], category: ['lunch'] }),
        tags,
        accounts,
      ),
    ).toEqual(state([], { category: ['lunch', 'food'], merchant: ['shop'], tag: ['gift'] }))
  })

  it('collapses a repeated account', () => {
    expect(repairFilter(state(['acc', 'acc']), tags, accounts)).toEqual(state(['acc']))
  })
})

describe('toListFilter', () => {
  const food = tag('food')
  const lunch = tag('lunch', { parent_id: food.id })
  const gone = tag('gone', { parent_id: food.id, deleted_at_utc: new Date() })
  const fun = tag('fun')
  const trip = tag('trip', { kind: 'journey' })
  const tags = [food, lunch, gone, fun, trip]

  it('gives each kind with a pick its ids, every selected tag with its sub-tags, and takes the accounts', () => {
    const f = toListFilter(
      state(['a', 'b'], { category: ['food', 'fun'], journey: ['trip'] }),
      tags,
      [],
    )
    expect(f.accountIds).toEqual(['a', 'b'])
    expect(Object.keys(f.tags ?? {})).toEqual(['category', 'journey'])
    expect([...(f.tags?.category ?? [])].sort()).toEqual(['food', 'fun', 'lunch'])
    expect(f.tags?.journey).toEqual(['trip'])
    expect(f.search).toBeUndefined()
  })

  it('sets no account or tag part without a selection, nor for unknown ids', () => {
    const f = toListFilter(state([], { merchant: ['nosuchtag'] }), tags, [])
    expect(f).toEqual({})
  })

  it('sets no search for a blank query', () => {
    expect(toListFilter({ ...EMPTY_FILTER, q: '   ' }, tags, []).search).toBeUndefined()
  })

  it('finds descriptions and names ignoring case beyond ASCII', () => {
    const descriptions = [
      { id: D1, description: 'Кофе в Café' },
      { id: D2, description: 'Taxi' },
    ]
    const market = tag('market', { kind: 'merchant', name: 'Рынок' })
    const viaMerge = tag('live', { kind: 'location', name: 'Home' })
    const old = merged('old', 'live', { kind: 'location', name: 'Старый Дом' })
    const all = [market, viaMerge, old]

    expect(toListFilter({ ...EMPTY_FILTER, q: 'CAFÉ' }, all, descriptions).search).toEqual({
      ids: [D1],
      tags: [],
    })
    expect(toListFilter({ ...EMPTY_FILTER, q: 'рынок' }, all, descriptions).search).toEqual({
      ids: [],
      tags: [{ kind: 'merchant', ids: ['market'] }],
    })
    expect(toListFilter({ ...EMPTY_FILTER, q: 'старый дом' }, all, descriptions).search).toEqual({
      ids: [],
      tags: [{ kind: 'location', ids: ['live'] }],
    })
    expect(toListFilter({ ...EMPTY_FILTER, q: 'zzz' }, all, descriptions).search).toEqual({
      ids: [],
      tags: [],
    })
  })

  it('search matches a tag itself, not its children', () => {
    const s = toListFilter({ ...EMPTY_FILTER, q: 'food' }, tags, []).search
    expect(s?.tags).toEqual([{ kind: 'category', ids: ['food'] }])
  })

  it('never matches a deleted tag but matches an archived one', () => {
    const archived = tag('arch', { archived_at_utc: new Date() })
    expect(toListFilter({ ...EMPTY_FILTER, q: 'gone' }, tags, []).search?.tags).toEqual([])
    expect(toListFilter({ ...EMPTY_FILTER, q: 'arch' }, [archived], []).search?.tags).toEqual([
      { kind: 'category', ids: ['arch'] },
    ])
  })
})

describe('focusCategories', () => {
  it('is every selected category with its sub-categories, and set only for categories', () => {
    const food = tag('food')
    const lunch = tag('lunch', { parent_id: food.id })
    const fun = tag('fun')
    const shop = tag('shop', { kind: 'merchant' })
    const tags = [food, lunch, fun, shop]
    expect(focusCategories(state([], { category: ['food'] }), tags)).toEqual(
      new Set(['food', 'lunch']),
    )
    expect(focusCategories(state([], { category: ['food', 'fun'] }), tags)).toEqual(
      new Set(['food', 'lunch', 'fun']),
    )
    expect(focusCategories(state([], { merchant: ['shop'] }), tags)).toBeNull()
    expect(focusCategories(EMPTY_FILTER, tags)).toBeNull()
  })
})
