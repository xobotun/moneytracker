import { describe, expect, it } from 'vitest'
import { asShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import { merged, tag } from '@/tags/__tests__/fixtures'
import {
  EMPTY_FILTER,
  activeFilterCount,
  filterFromQuery,
  filterToQuery,
  focusCategories,
  jumpFromQuery,
  jumpTarget,
  toListFilter,
} from '../filter'

const D1 = asUuid('00000000-0000-7000-8000-000000000001')
const D2 = asUuid('00000000-0000-7000-8000-000000000002')

describe('filter state', () => {
  it('round-trips the URL query', () => {
    const state = {
      accountId: asShortId('acc'),
      tagId: asShortId('food'),
      q: 'café',
    }
    expect(filterFromQuery(filterToQuery(state))).toEqual(state)
    expect(filterToQuery(EMPTY_FILTER)).toEqual({})
    expect(filterFromQuery({})).toEqual(EMPTY_FILTER)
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

  it('counts active filters', () => {
    expect(activeFilterCount(EMPTY_FILTER)).toBe(0)
    expect(activeFilterCount({ ...EMPTY_FILTER, q: 'x' })).toBe(0)
    expect(activeFilterCount({ accountId: asShortId('a'), tagId: asShortId('t'), q: '' })).toBe(2)
  })
})

describe('toListFilter', () => {
  const food = tag('food')
  const lunch = tag('lunch', { parent_id: food.id })
  const gone = tag('gone', { parent_id: food.id, deleted_at_utc: new Date() })
  const tags = [food, lunch, gone]

  it('includes sub-tags for the tag filter', () => {
    const f = toListFilter({ ...EMPTY_FILTER, tagId: food.id, accountId: asShortId('a') }, tags, [])
    expect(f.accountIds).toEqual(['a'])
    expect(f.tags).toHaveLength(1)
    expect(f.tags?.[0]?.kind).toBe('category')
    expect([...(f.tags?.[0]?.ids ?? [])].sort()).toEqual(['food', 'lunch'])
    expect(f.search).toBeUndefined()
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
  it('is set only for a category filter', () => {
    const food = tag('food')
    const lunch = tag('lunch', { parent_id: food.id })
    const shop = tag('shop', { kind: 'merchant' })
    const tags = [food, lunch, shop]
    expect(focusCategories({ ...EMPTY_FILTER, tagId: food.id }, tags)).toEqual(
      new Set(['food', 'lunch']),
    )
    expect(focusCategories({ ...EMPTY_FILTER, tagId: shop.id }, tags)).toBeNull()
    expect(focusCategories(EMPTY_FILTER, tags)).toBeNull()
  })
})
