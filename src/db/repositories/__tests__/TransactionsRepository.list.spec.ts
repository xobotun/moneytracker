import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import type { Database } from '../../Database'
import {
  TransactionsRepository,
  type TransactionCreateInput,
  type TransactionListCursor,
  type TransactionListFilter,
  type TransactionListOrder,
  type TransactionListRow,
} from '../TransactionsRepository'
import { AccountsRepository } from '../AccountsRepository'
import { BalanceCorrectionsRepository } from '../BalanceCorrectionsRepository'
import { TagsRepository } from '../TagsRepository'
import { primeIcon } from '@/icons/sets'
import { moneyAmount } from '../../MoneyAmount'
import { localMoment } from '../../LocalMoment'
import type { ShortId } from '../../shortId'
import type { TagKind } from '../../types'
import type { UUID } from '../../uuid'

describe('TransactionsRepository.listPage', () => {
  let db: Database
  let repo: TransactionsRepository
  let tags: TagsRepository
  let usd: ShortId
  let eur: ShortId
  let category: ShortId

  beforeEach(async () => {
    db = await newMigratedDb()
    repo = new TransactionsRepository(db)
    tags = new TagsRepository(db)
    const accounts = new AccountsRepository(db)
    const account = (name: string, currency: string) =>
      accounts
        .create({
          name,
          balance: moneyAmount(0, 2, currency),
          tags: [],
          colour: '#336699',
          icon: primeIcon('wallet'),
          grouping_id: null,
        })
        .then((a) => a.id)
    usd = await account('USD account', 'USD')
    eur = await account('EUR account', 'EUR')
    category = (await tags.create({ kind: 'category', name: 'Misc' })).id
  })

  afterEach(async () => {
    await db.close()
  })

  const tag = async (kind: TagKind, name: string, parent_id?: ShortId) =>
    (await tags.create({ kind, name, parent_id })).id

  /** An expense of `cents` USD from the USD account at `at` (an ISO moment with an offset). */
  const add = (
    at: string,
    zone = 'UTC',
    extra: Partial<TransactionCreateInput> & { cents?: number } = {},
  ) => {
    const { cents = 1000, ...rest } = extra
    const amount = moneyAmount(cents, 2, 'USD')
    return repo.create({
      account_id__from: usd,
      account_id__to: null,
      amount__from: amount,
      amount__to: amount,
      transaction_at: localMoment(at, zone),
      date_override: null,
      tags: [],
      categories: [{ category_id: category, amount__from: amount, amount__to: amount }],
      location_lat: null,
      location_lon: null,
      location_id: null,
      ...rest,
    })
  }

  const page = (
    filter: TransactionListFilter = {},
    order: TransactionListOrder = 'effective',
    limit = 50,
    before: TransactionListCursor | null = null,
  ): Promise<TransactionListRow[]> => repo.listPage({ filter, order, before, limit })

  /** A page up: the rows nearest above `after` (newer), from the oldest when null. */
  const up = (
    filter: TransactionListFilter,
    order: TransactionListOrder,
    limit: number,
    after: TransactionListCursor | null,
  ): Promise<TransactionListRow[]> => repo.listPage({ filter, order, after, limit })

  const ids = (rows: TransactionListRow[]) => rows.map((r) => r.transaction.id)

  it('pages up from a cursor: the nearest newer rows, still newest first', async () => {
    const created = [
      await add('2026-10-26T09:00:00.000+00:00'),
      await add('2026-10-27T09:00:00.000+00:00'),
      await add('2026-10-27T18:00:00.000+00:00'),
      await add('2026-10-28T08:00:00.000+00:00'),
      await add('2026-10-28T20:00:00.000+00:00'),
    ]
    const [a, b, c, d, e] = created.map((t) => t.id)
    const all = await page()
    const oldest = all[all.length - 1]!

    const first = await up({}, 'effective', 2, oldest.cursor)
    expect(ids(first)).toEqual([c, b])
    expect(first.map((r) => r.day)).toEqual(['2026-10-27', '2026-10-27'])
    const second = await up({}, 'effective', 2, first[0]!.cursor)
    expect(ids(second)).toEqual([e, d])
    expect(await up({}, 'effective', 2, second[0]!.cursor)).toEqual([])
    // No cursor: from the oldest row up.
    expect(ids(await up({}, 'effective', 2, null))).toEqual([b, a])
    // One direction per page.
    await expect(
      repo.listPage({
        filter: {},
        order: 'effective',
        before: all[0]!.cursor,
        after: oldest.cursor,
        limit: 2,
      }),
    ).rejects.toThrow()
  })

  it('seeks above the cursor through the list index, reading it upwards', async () => {
    await add('2026-10-27T08:00:00.000+00:00')
    await add('2026-10-28T08:00:00.000+00:00')
    for (const [order, index] of [
      ['effective', 'idx_transactions_list_effective'],
      ['transaction_at', 'idx_transactions_list_at'],
    ] as const) {
      const rows = await page({}, order)
      const planOf = async (after: TransactionListCursor | null) => {
        const exec = vi.spyOn(db, 'exec')
        await up({}, order, 50, after)
        const [sql, params] = exec.mock.calls[0]!
        exec.mockRestore()
        const plan = await db.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, params)
        return plan.map((p) => p.detail)
      }
      // No temporary sort: the index already holds the order, read the other way.
      expect(await planOf(rows[rows.length - 1]!.cursor)).toEqual([
        `SEARCH transactions USING INDEX ${index} (<expr>>?)`,
      ])
      expect(await planOf(null)).toEqual([`SCAN transactions USING INDEX ${index}`])
    }
  })

  it('pages up in either order: under the override, or under the day it happened', async () => {
    const a = await add('2026-10-26T10:00:00.000+00:00')
    const b = await add('2026-10-27T10:00:00.000+00:00', 'UTC', {
      date_override: localMoment('2026-10-29T00:00:00.000+00:00', 'UTC'),
    })
    const c = await add('2026-10-28T10:00:00.000+00:00')
    const effective = await page({}, 'effective')
    const happened = await page({}, 'transaction_at')
    expect(ids(effective)).toEqual([b.id, c.id, a.id])
    expect(ids(happened)).toEqual([c.id, b.id, a.id])

    expect(ids(await up({}, 'effective', 1, effective[2]!.cursor))).toEqual([c.id])
    expect(ids(await up({}, 'transaction_at', 1, happened[2]!.cursor))).toEqual([b.id])
    expect((await up({}, 'effective', 5, effective[2]!.cursor)).map((r) => r.day)).toEqual([
      '2026-10-29',
      '2026-10-28',
    ])
    expect((await up({}, 'transaction_at', 5, happened[2]!.cursor)).map((r) => r.day)).toEqual([
      '2026-10-28',
      '2026-10-27',
    ])
  })

  it('applies the filters to a page up', async () => {
    const shop = await tag('merchant', 'Shop')
    await add('2026-10-20T10:00:00.000+00:00', 'UTC', { merchant_id: shop })
    const hit = await add('2026-10-22T10:00:00.000+00:00', 'UTC', { merchant_id: shop })
    const other = await add('2026-10-23T10:00:00.000+00:00')
    const late = await add('2026-10-29T10:00:00.000+00:00', 'UTC', { merchant_id: shop })
    const start = (await page({}, 'effective')).slice(-1)[0]!.cursor

    const shops: TransactionListFilter = { tags: { merchant: [shop] } }
    // The merchant, up to the 28th: the shop row on the 29th is above that day.
    expect(ids(await up({ ...shops, fromDay: '2026-10-28' }, 'effective', 50, start))).toEqual([
      hit.id,
    ])
    expect(
      ids(await up({ search: { ids: [other.id], tags: [] } }, 'effective', 50, start)),
    ).toEqual([other.id])
    expect(await up({ accountIds: [eur] }, 'effective', 50, start)).toEqual([])
    expect(
      ids(await up({ accountIds: [usd], afterDay: '2026-10-22' }, 'effective', 2, start)),
    ).toEqual([late.id, other.id])
  })

  it('pages newest first and continues from the cursor', async () => {
    const created = [
      await add('2026-10-26T09:00:00.000+00:00'),
      await add('2026-10-27T09:00:00.000+00:00'),
      await add('2026-10-27T18:00:00.000+00:00'),
      await add('2026-10-28T08:00:00.000+00:00'),
      await add('2026-10-28T20:00:00.000+00:00'),
    ]
    const expected = created.map((t) => t.id).reverse()

    const first = await page({}, 'effective', 2)
    const second = await page({}, 'effective', 2, first[first.length - 1]!.cursor)
    const third = await page({}, 'effective', 2, second[second.length - 1]!.cursor)

    expect(first).toHaveLength(2)
    expect(second).toHaveLength(2)
    expect(third).toHaveLength(1)
    expect([...ids(first), ...ids(second), ...ids(third)]).toEqual(expected)
    expect(first.map((r) => r.day)).toEqual(['2026-10-28', '2026-10-28'])
  })

  it('seeks to the cursor through the list index instead of scanning from the newest row', async () => {
    await add('2026-10-28T08:00:00.000+00:00')
    const [first] = await page({}, 'effective', 1)
    for (const [order, index] of [
      ['effective', 'idx_transactions_list_effective'],
      ['transaction_at', 'idx_transactions_list_at'],
    ] as const) {
      const exec = vi.spyOn(db, 'exec')
      await page({}, order, 50, first!.cursor)
      const [sql, params] = exec.mock.calls[0]!
      exec.mockRestore()
      const plan = await db.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, params)
      expect(plan.map((p) => p.detail)).toEqual([
        `SEARCH transactions USING INDEX ${index} (<expr><?)`,
      ])
    }
  })

  it('TZ-04.2 sits an overridden row under its override in effective order and under its own date in transaction_at order', async () => {
    const t = await add('2026-10-28T10:00:00.000+00:00', 'UTC', {
      date_override: localMoment('2026-11-01T00:00:00.000+00:00', 'UTC'),
    })
    expect((await page({}, 'effective'))[0]!.day).toBe('2026-11-01')
    expect((await page({}, 'transaction_at'))[0]!.day).toBe('2026-10-28')
    expect((await page({}, 'effective'))[0]!.transaction.id).toBe(t.id)
  })

  it("TZ-02.1 TZ-05.1 TZ-15.1 groups by the place's date even when moments cross", async () => {
    // Tbilisi 01:00+04:00 on the 27th is 21:00Z; Berlin 23:00+01:00 on the 26th is
    // 22:00Z, the later moment, yet it groups under the 26th, below the 27th.
    const tbilisi = await add('2026-10-27T01:00:00.000+04:00', 'Asia/Tbilisi')
    const berlin = await add('2026-10-26T23:00:00.000+01:00', 'Europe/Berlin')
    const rows = await page()
    expect(rows.map((r) => r.day)).toEqual(['2026-10-27', '2026-10-26'])
    expect(ids(rows)).toEqual([tbilisi.id, berlin.id])
  })

  it('filters by account on either side', async () => {
    const out = await add('2026-10-28T10:00:00.000+00:00')
    const into = await repo.create({
      account_id__from: null,
      account_id__to: eur,
      amount__from: moneyAmount(500, 2, 'EUR'),
      amount__to: moneyAmount(500, 2, 'EUR'),
      transaction_at: localMoment('2026-10-28T11:00:00.000+00:00', 'UTC'),
      date_override: null,
      tags: [],
      categories: [
        {
          category_id: category,
          amount__from: moneyAmount(500, 2, 'EUR'),
          amount__to: moneyAmount(500, 2, 'EUR'),
        },
      ],
      location_lat: null,
      location_lon: null,
      location_id: null,
    })
    expect(ids(await page({ accountIds: [usd] }))).toEqual([out.id])
    expect(ids(await page({ accountIds: [eur] }))).toEqual([into.id])
  })

  it('filters by several accounts: a leg on any of them, a transfer between two of them once', async () => {
    const gbp = await new AccountsRepository(db)
      .create({
        name: 'GBP account',
        balance: moneyAmount(0, 2, 'GBP'),
        tags: [],
        colour: '#336699',
        icon: primeIcon('wallet'),
        grouping_id: null,
      })
      .then((a) => a.id)
    const transfer = (from: ShortId | null, to: ShortId, at: string) => {
      const amount = moneyAmount(1000, 2, 'EUR')
      return repo.create({
        account_id__from: from,
        account_id__to: to,
        amount__from: amount,
        amount__to: amount,
        transaction_at: localMoment(at, 'UTC'),
        date_override: null,
        tags: [],
        categories: [{ category_id: category, amount__from: amount, amount__to: amount }],
        location_lat: null,
        location_lon: null,
        location_id: null,
      })
    }
    const spent = await add('2026-10-28T09:00:00.000+00:00')
    const between = await transfer(usd, eur, '2026-10-28T10:00:00.000+00:00')
    const out = await transfer(eur, gbp, '2026-10-28T11:00:00.000+00:00')
    const elsewhere = await transfer(null, gbp, '2026-10-28T12:00:00.000+00:00')

    expect(ids(await page({ accountIds: [usd, eur] }))).toEqual([out.id, between.id, spent.id])
    expect(ids(await page({ accountIds: [gbp] }))).toEqual([elsewhere.id, out.id])
    // Present but empty: nothing is selected, so nothing matches (like an empty search).
    expect(await page({ accountIds: [] })).toEqual([])
  })

  it('ORs the tags of one kind and ANDs the kinds, each tag with its sub-tags', async () => {
    const food = await tag('category', 'Food')
    const cafe = await tag('category', 'Cafe', food)
    const travel = await tag('category', 'Travel')
    const trip = await tag('journey', 'Trip')
    const shop = await tag('merchant', 'Shop')
    const home = await tag('location', 'Home')
    const gift = await tag('tag', 'gift')
    const usdOf = (cents: number) => moneyAmount(cents, 2, 'USD')
    const part = (category_id: ShortId, cents: number) => ({
      category_id,
      amount__from: usdOf(cents),
      amount__to: usdOf(cents),
    })
    // A split: one part under Food › Cafe is enough to "have" Food.
    const splitOnTrip = await add('2026-10-28T09:00:00.000+00:00', 'UTC', {
      categories: [part(cafe, 400), part(category, 600)],
      journey_id: trip,
    })
    const travelOnTrip = await add('2026-10-28T10:00:00.000+00:00', 'UTC', {
      categories: [part(travel, 1000)],
      journey_id: trip,
    })
    const foodAtHome = await add('2026-10-28T11:00:00.000+00:00', 'UTC', {
      categories: [part(food, 1000)],
      location_id: home,
      merchant_id: shop,
      tags: [gift],
    })
    await add('2026-10-28T12:00:00.000+00:00') // Misc only, no trip

    const categories = [food, cafe, travel]
    const onTrip = [trip]
    // (Food or Travel): every row in one of them.
    expect(ids(await page({ tags: { category: categories } }))).toEqual([
      foodAtHome.id,
      travelOnTrip.id,
      splitOnTrip.id,
    ])
    // (Food or Travel) and the trip.
    expect(ids(await page({ tags: { category: categories, journey: onTrip } }))).toEqual([
      travelOnTrip.id,
      splitOnTrip.id,
    ])
    // Food alone (with Cafe) and the trip: the split, through its one Cafe part.
    expect(ids(await page({ tags: { category: [food, cafe], journey: onTrip } }))).toEqual([
      splitOnTrip.id,
    ])
    // Merchant, location and plain tag, all three at once.
    expect(
      ids(
        await page({
          tags: { merchant: [shop], location: [home], tag: [gift] },
        }),
      ),
    ).toEqual([foodAtHome.id])
    expect(await page({ tags: { merchant: [shop], journey: onTrip } })).toEqual([])
  })

  it('ANDs the tag kinds with the accounts and the search', async () => {
    const food = await tag('category', 'Food')
    const amount = moneyAmount(1000, 2, 'USD')
    const foodPart = [{ category_id: food, amount__from: amount, amount__to: amount }]
    const milk = await add('2026-10-28T09:00:00.000+00:00', 'UTC', {
      categories: foodPart,
      description__user: 'milk',
    })
    await add('2026-10-28T10:00:00.000+00:00', 'UTC', {
      categories: foodPart,
      description__user: 'bread',
    })
    await add('2026-10-28T11:00:00.000+00:00', 'UTC', { description__user: 'milk' })
    const filter: TransactionListFilter = {
      accountIds: [usd],
      tags: { category: [food] },
      search: { ids: [milk.id], tags: [] },
    }
    expect(ids(await page(filter))).toEqual([milk.id])
    expect(await page({ ...filter, accountIds: [eur] })).toEqual([])
  })

  it('keeps paging through the list index with accounts, categories and plain tags filtering', async () => {
    const food = await tag('category', 'Food')
    const gift = await tag('tag', 'gift')
    const trip = await tag('journey', 'Trip')
    await add('2026-10-28T08:00:00.000+00:00')
    const [first] = await page({}, 'effective', 1)
    const filter: TransactionListFilter = {
      accountIds: [usd, eur],
      tags: { category: [food], tag: [gift] },
    }
    /** The SQL a page down from the first row runs, and its plan. */
    const run = async (f: TransactionListFilter, order: TransactionListOrder) => {
      const exec = vi.spyOn(db, 'exec')
      await page(f, order, 50, first!.cursor)
      const [sql, params] = exec.mock.calls[0]!
      exec.mockRestore()
      const plan = await db.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, params)
      return { sql, plan: plan.map((p) => p.detail) }
    }
    for (const [order, index] of [
      ['effective', 'idx_transactions_list_effective'],
      ['transaction_at', 'idx_transactions_list_at'],
    ] as const) {
      const { sql, plan } = await run(filter, order)
      // Bound parameters only: no id is written into the SQL.
      for (const id of [usd, eur, food, gift]) expect(sql).not.toContain(id)
      // The filters are extra predicates (their json_each lists add plan rows of their own).
      expect(plan[0]).toBe(`SEARCH transactions USING INDEX ${index} (<expr><?)`)
      expect(plan.some((p) => p.includes('TEMP B-TREE'))).toBe(false)
      // A merchant, location or journey may seek its own column's index instead, as it did
      // before several could be picked: the rows of a few tags, sorted.
      const { sql: withTrip } = await run({ ...filter, tags: { journey: [trip] } }, order)
      expect(withTrip).not.toContain(trip)
    }
  })

  it('filters by a category part', async () => {
    const food = await tag('category', 'Food')
    const sub = await tag('category', 'Cafe', food)
    const amount = moneyAmount(1000, 2, 'USD')
    const half = moneyAmount(400, 2, 'USD')
    const rest = moneyAmount(600, 2, 'USD')
    const split = await add('2026-10-28T10:00:00.000+00:00', 'UTC', {
      categories: [
        { category_id: sub, amount__from: half, amount__to: half },
        { category_id: category, amount__from: rest, amount__to: rest },
      ],
    })
    await add('2026-10-28T11:00:00.000+00:00', 'UTC', {
      categories: [{ category_id: category, amount__from: amount, amount__to: amount }],
    })
    expect(ids(await page({ tags: { category: [food, sub] } }))).toEqual([split.id])
    expect(ids(await page({ tags: { category: [food] } }))).toEqual([])
  })

  it('filters by a merchant', async () => {
    const shop = await tag('merchant', 'Shop')
    const hit = await add('2026-10-28T10:00:00.000+00:00', 'UTC', { merchant_id: shop })
    await add('2026-10-28T11:00:00.000+00:00')
    expect(ids(await page({ tags: { merchant: [shop] } }))).toEqual([hit.id])
  })

  it('filters by a location', async () => {
    const home = await tag('location', 'Home')
    const hit = await add('2026-10-28T10:00:00.000+00:00', 'UTC', { location_id: home })
    await add('2026-10-28T11:00:00.000+00:00')
    expect(ids(await page({ tags: { location: [home] } }))).toEqual([hit.id])
  })

  it('filters by a journey', async () => {
    const trip = await tag('journey', 'Trip')
    const hit = await add('2026-10-28T10:00:00.000+00:00', 'UTC', { journey_id: trip })
    await add('2026-10-28T11:00:00.000+00:00')
    expect(ids(await page({ tags: { journey: [trip] } }))).toEqual([hit.id])
  })

  it('filters by a plain tag', async () => {
    const gift = await tag('tag', 'gift')
    const hit = await add('2026-10-28T10:00:00.000+00:00', 'UTC', { tags: [gift] })
    await add('2026-10-28T11:00:00.000+00:00')
    expect(ids(await page({ tags: { tag: [gift] } }))).toEqual([hit.id])
  })

  it('ORs the search ids and tag matches', async () => {
    const shop = await tag('merchant', 'Shop')
    const gift = await tag('tag', 'gift')
    const byId = await add('2026-10-28T09:00:00.000+00:00')
    const byMerchant = await add('2026-10-28T10:00:00.000+00:00', 'UTC', { merchant_id: shop })
    const byTag = await add('2026-10-28T11:00:00.000+00:00', 'UTC', { tags: [gift] })
    await add('2026-10-28T12:00:00.000+00:00')
    const found = await page({
      search: {
        ids: [byId.id],
        tags: [
          { kind: 'merchant', ids: [shop] },
          { kind: 'tag', ids: [gift] },
        ],
      },
    })
    expect(ids(found)).toEqual([byTag.id, byMerchant.id, byId.id])
    expect(await page({ search: { ids: [], tags: [] } })).toEqual([])
  })

  it('honours fromDay and afterDay', async () => {
    const a = await add('2026-10-26T10:00:00.000+00:00')
    const b = await add('2026-10-27T10:00:00.000+00:00')
    const c = await add('2026-10-28T10:00:00.000+00:00')
    expect(ids(await page({ fromDay: '2026-10-27' }))).toEqual([b.id, a.id])
    expect(ids(await page({ afterDay: '2026-10-26' }))).toEqual([c.id, b.id])
    expect(ids(await page({ fromDay: '2026-10-27', afterDay: '2026-10-26' }))).toEqual([b.id])
  })

  it('leaves out deleted rows', async () => {
    const keep = await add('2026-10-28T10:00:00.000+00:00')
    const gone = await add('2026-10-28T11:00:00.000+00:00')
    await repo.softDelete(gone.id)
    expect(ids(await page())).toEqual([keep.id])
  })

  it('accountLegs signs legs and orders them by transaction_at', async () => {
    const later = await add('2026-10-28T10:00:00.000+00:00', 'UTC', { cents: 700 })
    const income = await repo.create({
      account_id__from: null,
      account_id__to: usd,
      amount__from: moneyAmount(2500, 2, 'USD'),
      amount__to: moneyAmount(2500, 2, 'USD'),
      transaction_at: localMoment('2026-10-20T10:00:00.000+00:00', 'UTC'),
      date_override: null,
      tags: [],
      categories: [
        {
          category_id: category,
          amount__from: moneyAmount(2500, 2, 'USD'),
          amount__to: moneyAmount(2500, 2, 'USD'),
        },
      ],
      location_lat: null,
      location_lon: null,
      location_id: null,
    })
    const gone = await add('2026-10-22T10:00:00.000+00:00')
    await repo.softDelete(gone.id)

    expect(await repo.accountLegs(usd)).toEqual([
      {
        id: income.id,
        day: '2026-10-20',
        at: '2026-10-20T10:00:00.000+00:00',
        value: 2500,
        scale: 2,
        currency: 'USD',
        correction: false,
      },
      {
        id: later.id,
        day: '2026-10-28',
        at: '2026-10-28T10:00:00.000+00:00',
        value: -700,
        scale: 2,
        currency: 'USD',
        correction: false,
      },
    ])
    expect(await repo.accountLegs(eur)).toEqual([])
  })

  it('accountLegs place live corrections after the legs at the same moment', async () => {
    const corrections = new BalanceCorrectionsRepository(db)
    const correct = (local: string, cents: number) =>
      corrections.create({
        account_id: usd,
        balance: moneyAmount(cents, 2, 'USD'),
        corrected_at: localMoment(local, 'UTC'),
      })
    const counted = await correct('2026-10-28T10:00:00.000+00:00', 12379)
    const paid = await add('2026-10-28T10:00:00.000+00:00', 'UTC', { cents: 700 })
    const earlier = await correct('2026-10-27T10:00:00.000+00:00', 100)
    const gone = await correct('2026-10-29T10:00:00.000+00:00', 1)
    await corrections.softDelete(gone.id)

    const legs = await repo.accountLegs(usd)
    expect(legs.map((l) => [l.id, l.correction, l.value])).toEqual([
      [earlier.id, true, 100],
      [paid.id, false, -700],
      [counted.id, true, 12379],
    ])
  })

  it('lists only the rows of one import', async () => {
    const created = await add('2026-10-26T09:00:00.000+00:00')
    const added = await add('2026-10-27T09:00:00.000+00:00')
    const other = await add('2026-10-28T09:00:00.000+00:00')
    const typed = await add('2026-10-29T09:00:00.000+00:00')
    const first = '2026-11-28T11:00:00.000Z'
    const second = '2026-11-29T11:00:00.000Z'
    const line = (n: number, tx: UUID | null, stamp: string, deleted: string | null = null) =>
      db.run(
        `INSERT INTO import_lines (id, source, account_id, line_key, occurrence, line_at_utc, state,
           transaction_id, text_match, kind, raw, created_at_utc, updated_at_utc, deleted_at_utc)
         VALUES (?, 'revolut-csv', ?, ?, 1, ?, ?, ?, 'x', 'card_payment', '{}', ?, ?, ?)`,
        [
          `00000000-0000-7000-8000-00000000000${n}`,
          usd,
          `k${n}`,
          stamp,
          tx === null ? 'skipped' : 'imported',
          tx,
          stamp,
          stamp,
          deleted,
        ],
      )
    await line(1, created.id, first)
    await line(2, added.id, first)
    await line(3, other.id, second)
    await line(4, null, first) // ignored: no row
    await line(5, typed.id, first, first) // forgotten (an Undo): no longer the import's
    expect(ids(await page({ importedAt: first })).sort()).toEqual([created.id, added.id].sort())
    expect(ids(await page({ importedAt: second }))).toEqual([other.id])
    expect(await page({ importedAt: '2026-01-01T00:00:00.000Z' })).toEqual([])
    // Another filter narrows it further.
    expect(ids(await page({ importedAt: first, fromDay: '2026-10-26' }))).toEqual([created.id])
  })

  it('TZ-05.3 TZ-05.5 TZ-06.3 accountLegs carry the day at the place, overrides ignored', async () => {
    const tbilisi = await add('2026-10-27T01:00:00.000+04:00', 'Asia/Tbilisi')
    const overridden = await add('2026-10-28T10:00:00.000+00:00', 'UTC', {
      date_override: localMoment('2026-11-05T00:00:00.000+00:00', 'UTC'),
    })
    const legs = await repo.accountLegs(usd)
    expect(legs.map((l) => [l.id, l.day])).toEqual([
      [tbilisi.id, '2026-10-27'],
      [overridden.id, '2026-10-28'],
    ])
  })

  it('descriptions lists live rows with a description', async () => {
    const noted = await add('2026-10-28T10:00:00.000+00:00', 'UTC', { description__user: 'Lunch' })
    await add('2026-10-28T11:00:00.000+00:00')
    const gone = await add('2026-10-28T12:00:00.000+00:00', 'UTC', { description__user: 'Old' })
    await repo.softDelete(gone.id)
    expect(await repo.descriptions()).toEqual([{ id: noted.id as UUID, description: 'Lunch' }])
  })

  it('the migration creates both indexes', async () => {
    const rows = await db.exec<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_transactions_list_%' ORDER BY name",
    )
    expect(rows.map((r) => r.name)).toEqual([
      'idx_transactions_list_at',
      'idx_transactions_list_effective',
    ])
  })

  it('TXN-10.12 zoneCounts: the live rows by zone, most first, up to the limit', async () => {
    await add('2026-10-26T09:00:00.000+04:00', 'Asia/Tbilisi')
    await add('2026-10-27T09:00:00.000+04:00', 'Asia/Tbilisi')
    await add('2026-10-28T09:00:00.000+04:00', 'Asia/Tbilisi')
    await add('2026-10-26T09:00:00.000+01:00', 'Europe/Berlin')
    await add('2026-10-27T09:00:00.000+01:00', 'Europe/Berlin')
    await add('2026-10-26T09:00:00.000+03:00', 'Etc/GMT-3')
    const gone = await add('2026-10-29T09:00:00.000+03:00', 'Etc/GMT-3')
    const gone2 = await add('2026-10-30T09:00:00.000+03:00', 'Etc/GMT-3')
    await repo.softDelete(gone.id)
    await repo.softDelete(gone2.id)
    // A correction has a zone too; only transactions count.
    await new BalanceCorrectionsRepository(db).create({
      account_id: usd,
      balance: moneyAmount(0, 2, 'USD'),
      corrected_at: localMoment('2026-10-26T09:00:00.000+09:00', 'Asia/Tokyo'),
      note: null,
    })

    expect(await repo.zoneCounts(5)).toEqual([
      { zone: 'Asia/Tbilisi', count: 3 },
      { zone: 'Europe/Berlin', count: 2 },
      { zone: 'Etc/GMT-3', count: 1 },
    ])
    expect(await repo.zoneCounts(2)).toEqual([
      { zone: 'Asia/Tbilisi', count: 3 },
      { zone: 'Europe/Berlin', count: 2 },
    ])
  })
})
