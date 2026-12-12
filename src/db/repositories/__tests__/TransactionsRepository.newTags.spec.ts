import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { primeIcon } from '@/icons/sets'
import type { Database } from '../../Database'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import {
  TransactionsRepository,
  NEW_TAG_KIND_ORDER,
  type NewTagInput,
  type TransactionCreateInput,
} from '../TransactionsRepository'
import { TagsRepository } from '../TagsRepository'
import { TagDetailsRepository, noDetails } from '../TagDetailsRepository'
import { AccountsRepository } from '../AccountsRepository'
import { moneyAmount } from '../../MoneyAmount'
import { localMoment } from '../../LocalMoment'
import { newShortId, type ShortId } from '../../shortId'
import { DuplicateTagNameError, PartsSumError } from '../../errors'
import type { UUID } from '../../uuid'
import type { TagKind } from '../../types'

const ALL_TAG_KINDS = ['category', 'merchant', 'location', 'journey', 'tag'] as const satisfies readonly TagKind[]

const usd = (value: number) => moneyAmount(value, 2, 'USD')

describe('TransactionsRepository: new tags in the write, restore', () => {
  let db: Database
  let repo: TransactionsRepository
  let tags: TagsRepository
  let wallet: ShortId
  let misc: ShortId

  beforeEach(async () => {
    db = await newMigratedDb()
    repo = new TransactionsRepository(db)
    tags = new TagsRepository(db)
    wallet = (
      await new AccountsRepository(db).create({
        name: 'Wallet',
        balance: usd(0),
        tags: [],
        colour: '#000000',
        icon: primeIcon('wallet'),
        grouping_id: null,
      })
    ).id
    misc = (await tags.create({ kind: 'category', name: 'Misc' })).id
  })

  afterEach(async () => {
    vi.useRealTimers()
    await db.close()
  })

  const input = (
    over: Partial<TransactionCreateInput> & { category?: ShortId } = {},
  ): TransactionCreateInput => {
    const { category = misc, ...rest } = over
    return {
      account_id__from: wallet,
      account_id__to: null,
      amount__from: usd(1250),
      amount__to: usd(1250),
      transaction_at: localMoment('2026-05-01T09:00:00.000+00:00', 'UTC'),
      date_override: null,
      tags: [],
      categories: [{ category_id: category, amount__from: usd(1250), amount__to: usd(1250) }],
      location_lat: null,
      location_lon: null,
      location_id: null,
      ...rest,
    }
  }

  const tagCount = async () =>
    (await db.exec<{ n: number }>('SELECT COUNT(*) AS n FROM tags'))[0]!.n
  const txCount = async () =>
    (await db.exec<{ n: number }>('SELECT COUNT(*) AS n FROM transactions'))[0]!.n
  const balance = async () =>
    (
      await db.exec<{ v: number }>('SELECT balance_value AS v FROM accounts WHERE id = ?', [wallet])
    )[0]!.v

  it('creates new tags and the transaction in one write', async () => {
    const khachapuri = newShortId()
    const lolita = newShortId()
    const place = newShortId()
    const plain = newShortId()
    const newTags: NewTagInput[] = [
      // Given out of order: the repository inserts category, tag, journey, merchant, location.
      {
        id: place,
        input: {
          kind: 'location',
          name: 'Lolita, Tbilisi',
          details: {
            ...noDetails(),
            position: { latitude: 41.7, longitude: 44.8 },
            merchant_id: lolita,
          },
        },
      },
      {
        id: lolita,
        input: {
          kind: 'merchant',
          name: 'Lolita',
          details: { ...noDetails(), default_category_id: khachapuri },
        },
      },
      { id: plain, input: { kind: 'tag', name: 'lunch' } },
      { id: khachapuri, input: { kind: 'category', name: 'Khachapuri' } },
    ]

    const created = await repo.create(
      input({
        category: khachapuri,
        merchant_id: lolita,
        location_id: place,
        tags: [plain],
      }),
      newTags,
    )

    expect(created.categories.map((p) => p.category_id)).toEqual([khachapuri])
    expect(created.merchant_id).toBe(lolita)
    expect(created.location_id).toBe(place)
    expect(created.tags).toEqual([plain])
    const live = await tags.list()
    expect(live.map((t) => t.name).sort()).toEqual(
      ['Khachapuri', 'Lolita', 'Lolita, Tbilisi', 'Misc', 'lunch'].sort(),
    )
    const details = new TagDetailsRepository(db)
    expect((await details.values(lolita, 'merchant')).default_category_id).toBe(khachapuri)
    const placeValues = await details.values(place, 'location')
    expect(placeValues.merchant_id).toBe(lolita)
    expect(placeValues.position).toEqual({ latitude: 41.7, longitude: 44.8 })
    for (const t of live) expect(t.created_at_utc).toBeInstanceOf(Date)
    // Every new tag carries the write's `now`, the transaction's own stamp.
    const stamps = await db.exec<{ id: string; c: string }>(
      'SELECT id, created_at_utc AS c FROM tags WHERE id IN (?, ?, ?, ?)',
      [khachapuri, lolita, place, plain],
    )
    expect(stamps).toHaveLength(4)
    for (const { c } of stamps) expect(c).toBe(created.created_at_utc.toISOString())
    expect(await balance()).toBe(-1250)
  })

  it('TXN-11.10 inserts a new parent before its new child, whatever the order given', async () => {
    const cafe = newShortId()
    const espresso = newShortId()
    const created = await repo.create(input({ category: espresso }), [
      { id: espresso, input: { kind: 'category', name: 'Espresso', parent_id: cafe } },
      { id: cafe, input: { kind: 'category', name: 'Cafe' } },
    ])
    expect(created.categories.map((p) => p.category_id)).toEqual([espresso])
    const live = await tags.list()
    expect(live.find((t) => t.id === espresso)!.parent_id).toBe(cafe)
    expect(live.some((t) => t.id === cafe)).toBe(true)
  })

  it('TXN-11.10 inserts a three-level chain of new tags given deepest first', async () => {
    const [a, b, c] = [newShortId(), newShortId(), newShortId()]
    await repo.create(input(), [
      { id: c, input: { kind: 'tag', name: 'c', parent_id: b } },
      { id: b, input: { kind: 'tag', name: 'b', parent_id: a } },
      { id: a, input: { kind: 'tag', name: 'a' } },
    ])
    const live = await tags.list()
    expect(live.find((t) => t.id === c)!.parent_id).toBe(b)
    expect(live.find((t) => t.id === b)!.parent_id).toBe(a)
  })

  it('NEW_TAG_KIND_ORDER lists every tag kind exactly once', async () => {
    expect([...NEW_TAG_KIND_ORDER].sort()).toEqual([...ALL_TAG_KINDS].sort())
    expect(new Set(NEW_TAG_KIND_ORDER).size).toBe(ALL_TAG_KINDS.length)
  })

  it('creates nothing when the transaction is refused', async () => {
    const before = await tagCount()
    const lolita = newShortId()
    await expect(
      repo.create(
        input({
          merchant_id: lolita,
          amount__to: usd(1251), // the parts add up to 12.50
        }),
        [{ id: lolita, input: { kind: 'merchant', name: 'Lolita' } }],
      ),
    ).rejects.toBeInstanceOf(PartsSumError)
    expect(await tagCount()).toBe(before)
    expect(await txCount()).toBe(0)
  })

  it('creates nothing when a new name is taken', async () => {
    const before = await tagCount()
    await expect(
      repo.create(input(), [{ id: newShortId(), input: { kind: 'category', name: 'misc' } }]),
    ).rejects.toBeInstanceOf(DuplicateTagNameError)
    expect(await tagCount()).toBe(before)
    expect(await txCount()).toBe(0)
  })

  it('update adds a new merchant with the patch', async () => {
    const created = await repo.create(input())
    const lolita = newShortId()

    await repo.update(created.id, { merchant_id: lolita }, [
      { id: lolita, input: { kind: 'merchant', name: 'Lolita' } },
    ])

    expect((await repo.findById(created.id))!.merchant_id).toBe(lolita)
    expect((await tags.list()).some((t) => t.id === lolita && t.name === 'Lolita')).toBe(true)
  })

  it('update with an empty patch inserts no new tags', async () => {
    const created = await repo.create(input())
    const before = await tagCount()
    await repo.update(created.id, {}, [{ id: newShortId(), input: { kind: 'tag', name: 'x' } }])
    expect(await tagCount()).toBe(before)
  })

  describe('restore', () => {
    it('brings a deleted row back into its balance', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-05-01T10:00:00.000Z'))
      const created = await repo.create(input())
      await repo.softDelete(created.id)
      expect(await balance()).toBe(0)
      const deletedAt = (
        await db.exec<{ u: string }>('SELECT updated_at_utc AS u FROM transactions WHERE id = ?', [
          created.id,
        ])
      )[0]!.u

      vi.setSystemTime(new Date('2026-05-01T10:00:01.000Z'))
      await repo.restore(created.id)

      const back = await repo.findById(created.id)
      expect(back).not.toBeNull()
      expect(back!.deleted_at_utc).toBeNull()
      expect(back!.updated_at_utc.toISOString() > deletedAt).toBe(true)
      expect(await balance()).toBe(-1250)
    })

    it('of a live row stamps nothing', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-05-01T10:00:00.000Z'))
      const created = await repo.create(input())
      vi.setSystemTime(new Date('2026-05-01T10:00:05.000Z'))
      await repo.restore(created.id)
      expect((await repo.findById(created.id))!.updated_at_utc).toEqual(created.updated_at_utc)
    })

    it('of a missing row throws', async () => {
      const missing = '00000000-0000-7000-8000-000000000000' as UUID
      await expect(repo.restore(missing)).rejects.toThrow(`Transaction ${missing} not found`)
    })
  })
})
