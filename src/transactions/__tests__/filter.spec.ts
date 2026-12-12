import { describe, expect, it } from 'vitest'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import {
  TransactionsRepository,
  type TransactionCreateInput,
  type TransactionListFilter,
} from '@/db/repositories/TransactionsRepository'
import { asShortId, type ShortId } from '@/db/shortId'
import type { TagKind } from '@/db/types'
import { asUuid, type UUID } from '@/db/uuid'
import { primeIcon } from '@/icons/sets'
import { newMigratedDb } from '@/sync/__tests__/helpers'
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
  matchesListFilter,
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
  return { accountIds: ids(...accounts), tagIds, q, importedAt: null }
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
      'imported',
    ])
  })

  it('reads and writes the imported parameter', () => {
    const stamp = '2026-11-28T11:00:00.029Z'
    const s = { ...EMPTY_FILTER, importedAt: stamp }
    expect(filterToQuery(s)).toEqual({ imported: stamp })
    expect(filterFromQuery({ imported: stamp })).toEqual(s)
    expect(toListFilter(s, [], [])).toEqual({ importedAt: stamp })
    expect(toListFilter(EMPTY_FILTER, [], [])).toEqual({})
    // Not a stamp an import wrote: no filter, rather than one that matches nothing.
    expect(filterFromQuery({ imported: 'yesterday' }).importedAt).toBeNull()
    expect(filterFromQuery({ imported: '' }).importedAt).toBeNull()
    expect(repairFilter(s, new Map(), new Map()).importedAt).toBe(stamp)
    // The import's chip is no account or tag: the Filter button does not count it.
    expect(activeFilterCount(s)).toBe(0)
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

  it('TXLIST-10.6 folds accents on both sides: "cafe" finds "Café", "café" finds "Cafe"', () => {
    const descriptions = [
      { id: D1, description: 'Café Bonanza' },
      { id: D2, description: 'Cafe Luna' },
    ]
    const bar = tag('bar', { kind: 'merchant', name: 'Café Noir' })
    const all = [bar]
    for (const q of ['cafe', 'CAFÉ', 'café']) {
      expect(toListFilter({ ...EMPTY_FILTER, q }, all, descriptions).search).toEqual({
        ids: [D1, D2],
        tags: [{ kind: 'merchant', ids: ['bar'] }],
      })
    }
    expect(toListFilter({ ...EMPTY_FILTER, q: 'cafes' }, all, descriptions).search).toEqual({
      ids: [],
      tags: [],
    })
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

describe('matchesListFilter', () => {
  // Review focus 4: a list held in memory ("Count a transaction in…") filters
  // with the Transactions page's filter, and must keep the rows the page shows.
  it('matchesListFilter keeps exactly the rows listPage returns', async () => {
    const db = await newMigratedDb()
    try {
      const accounts = new AccountsRepository(db)
      const tagsRepo = new TagsRepository(db)
      const repo = new TransactionsRepository(db)
      const account = async (name: string) =>
        (
          await accounts.create({
            name,
            balance: moneyAmount(0, 2, 'EUR'),
            tags: [],
            colour: '#336699',
            icon: primeIcon('wallet'),
            grouping_id: null,
          })
        ).id
      const tagOf = async (kind: TagKind, name: string, parent_id: ShortId | null = null) =>
        (await tagsRepo.create({ kind, name, parent_id })).id

      const card = await account('Card')
      const cash = await account('Cash')
      const savings = await account('Savings')
      const food = await tagOf('category', 'Food')
      const groceries = await tagOf('category', 'Groceries', food)
      const fun = await tagOf('category', 'Fun')
      const rewe = await tagOf('merchant', 'Rewe')
      const lidl = await tagOf('merchant', 'Lidl')
      const home = await tagOf('location', 'Home')
      const trip = await tagOf('journey', 'Trip')
      const gift = await tagOf('tag', 'Gift')

      let day = 0
      /** A row from `from` to `to` in EUR, one category part per [category, cents]. */
      async function add(
        from: ShortId | null,
        to: ShortId | null,
        parts: [ShortId, number][],
        over: Partial<TransactionCreateInput> = {},
      ) {
        const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
        const total = eur(parts.reduce((sum, [, cents]) => sum + cents, 0))
        day += 1
        await repo.create({
          account_id__from: from,
          account_id__to: to,
          amount__from: total,
          amount__to: total,
          transaction_at: localMoment(
            `2026-10-${String(day).padStart(2, '0')}T12:00:00.000+00:00`,
            'UTC',
          ),
          date_override: null,
          tags: [],
          categories: parts.map(([category_id, cents]) => ({
            category_id,
            amount__from: eur(cents),
            amount__to: eur(cents),
          })),
          location_lat: null,
          location_lon: null,
          location_id: null,
          ...over,
        })
      }
      await add(card, null, [[food, 1200]], { description__user: 'Weekly shop' })
      await add(card, null, [[groceries, 850]], { merchant_id: rewe, location_id: home })
      await add(card, null, [[fun, 1500]], { journey_id: trip, description__user: 'Cinema' })
      await add(cash, null, [[groceries, 400]], { journey_id: trip, tags: [gift] })
      await add(cash, null, [[fun, 700]], { merchant_id: rewe })
      // A split, with a tag and a description.
      await add(
        card,
        null,
        [
          [food, 300],
          [fun, 500],
        ],
        { tags: [gift], description__user: 'Picnic snacks' },
      )
      // A transfer: on Cash by its "to" leg.
      await add(card, cash, [[fun, 5000]])
      // An income, found by "gift" through its description, not a tag.
      await add(null, cash, [[fun, 10000]], { description__user: 'Birthday gift money' })
      await add(cash, null, [[food, 900]], { location_id: home, journey_id: trip })
      await add(card, null, [[groceries, 600]], { description__user: 'Rewe bakery' })
      await add(
        cash,
        null,
        [
          [groceries, 450],
          [fun, 250],
        ],
        { merchant_id: lidl, tags: [gift] },
      )
      await add(savings, null, [[groceries, 999]], { location_id: home })

      const tags = await tagsRepo.listAll()
      const descriptions = await repo.descriptions()
      const all = await repo.list()
      expect(all).toHaveLength(12)

      const states: Record<string, ListFilterState> = {
        'one account': state([card]),
        'one account, a transfer into it included': state([cash]),
        'two accounts': state([card, savings]),
        'a parent category, its sub-category included': state([], { category: [food] }),
        'a category and a journey': state([], { category: [groceries], journey: [trip] }),
        'two categories': state([], { category: [groceries, fun] }),
        'a merchant': state([], { merchant: [rewe] }),
        'two merchants': state([], { merchant: [rewe, lidl] }),
        'a location': state([], { location: [home] }),
        'a journey': state([], { journey: [trip] }),
        'a plain tag': state([], { tag: [gift] }),
        'a search matching a description': state([], {}, 'picnic'),
        'a search matching a category, not its sub-category': state([], {}, 'food'),
        'a search matching a merchant and a description': state([], {}, 'REWE'),
        'a search matching a location': state([], {}, 'home'),
        'a search matching a journey': state([], {}, 'trip'),
        'a search matching a plain tag and a description': state([], {}, 'gift'),
        'an account and a search': state([card], {}, 'rewe'),
        'an account, two kinds and a search': state(
          [cash],
          { category: [food], journey: [trip] },
          'trip',
        ),
      }
      const filters: Record<string, TransactionListFilter> = Object.fromEntries(
        Object.entries(states).map(([name, s]) => [name, toListFilter(s, tags, descriptions)]),
      )
      // Filters the page never builds, each matching nothing.
      const empty: Record<string, TransactionListFilter> = {
        'no account': { accountIds: [] },
        'a kind with no tag': { tags: { merchant: [] } },
        'a search matching nothing': { search: { ids: [], tags: [] } },
      }

      const selected: Record<string, UUID[]> = {}
      const kept: Record<string, UUID[]> = {}
      for (const [name, filter] of Object.entries({ ...filters, ...empty })) {
        const page = await repo.listPage({ filter, order: 'effective', limit: 100 })
        selected[name] = page.map((row) => row.transaction.id).sort()
        kept[name] = all
          .filter((t) => matchesListFilter(t, filter))
          .map((t) => t.id)
          .sort()
      }
      // Each filter the page builds narrows the list: neither nothing nor everything.
      for (const name of Object.keys(filters)) {
        expect(selected[name]!.length, name).toBeGreaterThan(0)
        expect(selected[name]!.length, name).toBeLessThan(all.length)
      }
      for (const name of Object.keys(empty)) expect(selected[name], name).toEqual([])
      expect(kept).toEqual(selected)

      // listPage reads live rows only; the day bounds are the page's, not the filter's.
      expect(matchesListFilter({ ...all[0]!, deleted_at_utc: new Date() }, {})).toBe(false)
      const bounds = { fromDay: '2000-01-01', afterDay: '2100-01-01' }
      expect(all.every((t) => matchesListFilter(t, bounds))).toBe(true)
      // Nor does a list held in memory know an import's lines: `importedAt` is not its to apply.
      expect(
        all.every((t) => matchesListFilter(t, { importedAt: '2026-11-28T11:00:00.000Z' })),
      ).toBe(true)
    } finally {
      await db.close()
    }
  })
})
