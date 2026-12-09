import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { primeIcon } from '@/icons/sets'
import type { Database } from '@/db/Database'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { AccountGroupingsRepository } from '@/db/repositories/AccountGroupingsRepository'
import { TagDetailsRepository } from '@/db/repositories/TagDetailsRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import {
  TransactionsRepository,
  type TransactionCreateInput,
} from '@/db/repositories/TransactionsRepository'
import { BalanceCorrectionsRepository } from '@/db/repositories/BalanceCorrectionsRepository'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount, zeroMoney } from '@/db/MoneyAmount'
import { newShortId, type ShortId } from '@/db/shortId'
import { newId } from '@/db/uuid'
import { newTagLook } from '@/tags/look'
import { useAccountsStore } from '../accounts'
import { useTagsStore } from '../tags'
import { useTransactionsStore } from '../transactions'

// Real repositories over an in-memory database: the store is tested against
// the real write-through behaviour.
let accountsRepo: AccountsRepository
let groupingsRepo: AccountGroupingsRepository
let transactionsRepo: TransactionsRepository
let tagsRepo: TagsRepository
let detailsRepo: TagDetailsRepository
let correctionsRepo: BalanceCorrectionsRepository
vi.mock('@/db/init', () => ({
  getBalanceCorrectionsRepository: () => correctionsRepo,
  getAccountsRepository: () => accountsRepo,
  getAccountGroupingsRepository: () => groupingsRepo,
  getTransactionsRepository: () => transactionsRepo,
  getTagsRepository: () => tagsRepo,
  getTagDetailsRepository: () => detailsRepo,
}))

const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')

describe('useTransactionsStore', () => {
  let db: Database
  let wallet: ShortId
  let misc: ShortId

  beforeEach(async () => {
    setActivePinia(createPinia())
    db = await newMigratedDb()
    accountsRepo = new AccountsRepository(db)
    groupingsRepo = new AccountGroupingsRepository(db)
    transactionsRepo = new TransactionsRepository(db)
    tagsRepo = new TagsRepository(db)
    detailsRepo = new TagDetailsRepository(db)
    correctionsRepo = new BalanceCorrectionsRepository(db)
    wallet = (
      await accountsRepo.create({
        name: 'Wallet',
        balance: zeroMoney('EUR'),
        tags: [],
        colour: '#000000',
        icon: primeIcon('wallet'),
        grouping_id: null,
      })
    ).id
    misc = (await tagsRepo.create({ kind: 'category', name: 'Misc' })).id
  })

  afterEach(async () => {
    await db.close()
  })

  const input = (cents: number, category: ShortId = misc): TransactionCreateInput => ({
    account_id__from: wallet,
    account_id__to: null,
    amount__from: eur(cents),
    amount__to: eur(cents),
    transaction_at: localMoment('2026-10-30T09:00:00.000+01:00', 'Europe/Berlin'),
    date_override: null,
    tags: [],
    categories: [{ category_id: category, amount__from: eur(cents), amount__to: eur(cents) }],
    location_lat: null,
    location_lon: null,
    location_id: null,
  })

  it('wroteMany re-reads the accounts and bumps the revision', async () => {
    const store = useTransactionsStore()
    const accounts = useAccountsStore()
    await accounts.load()
    await transactionsRepo.writeBatch(
      [{ op: 'create', id: newId(), input: input(1000) }],
      [],
      '2026-11-20T08:00:00.000Z',
    )
    expect(accounts.accounts.find((a) => a.id === wallet)?.balance).toEqual(eur(0))
    await store.wroteMany(false)
    expect(accounts.accounts.find((a) => a.id === wallet)?.balance).toEqual(eur(-1000))
    expect(store.revision).toBe(1)
  })

  it('convertIncomeToCorrection re-reads the accounts and bumps the revision', async () => {
    const store = useTransactionsStore()
    const accounts = useAccountsStore()
    await accounts.load()
    const income = await store.create({
      ...input(0),
      account_id__from: null,
      account_id__to: wallet,
      amount__from: eur(50000),
      amount__to: eur(50000),
      categories: [{ category_id: misc, amount__from: eur(50000), amount__to: eur(50000) }],
    })
    expect(accounts.accounts.find((a) => a.id === wallet)?.balance).toEqual(eur(50000))
    const before = store.revision

    const correction = await store.convertIncomeToCorrection(income.id, eur(30000))
    expect(correction.balance).toEqual(eur(30000))
    expect(correction.account_id).toBe(wallet)
    expect(await store.find(income.id)).toBeNull()
    expect(accounts.accounts.find((a) => a.id === wallet)?.balance).toEqual(eur(30000))
    expect(store.revision).toBe(before + 1)

    // A refusal rethrows and tells nobody.
    await expect(store.convertIncomeToCorrection(income.id)).rejects.toThrow(/not found/)
    expect(store.revision).toBe(before + 1)
  })

  it('bumps the revision after each write, not after a failure', async () => {
    const store = useTransactionsStore()
    expect(store.revision).toBe(0)

    const row = await store.create(input(1250))
    expect(store.revision).toBe(1)
    expect((await store.find(row.id))?.amount__from).toEqual(eur(1250))

    await store.update(row.id, {
      amount__from: eur(900),
      amount__to: eur(900),
      categories: [{ category_id: misc, amount__from: eur(900), amount__to: eur(900) }],
    })
    expect(store.revision).toBe(2)

    await store.remove(row.id)
    expect(store.revision).toBe(3)
    expect(await store.find(row.id)).toBeNull()

    await store.restore(row.id)
    expect(store.revision).toBe(4)
    expect((await store.find(row.id))?.amount__from).toEqual(eur(900))

    // Parts that do not add up are refused: nothing written, nothing told.
    await expect(
      store.create({
        ...input(1250),
        categories: [{ category_id: misc, amount__from: eur(1), amount__to: eur(1) }],
      }),
    ).rejects.toThrow()
    await expect(store.update(newId(), { description__user: 'gone' })).rejects.toThrow()
    expect(store.revision).toBe(4)
    expect(await transactionsRepo.list()).toHaveLength(1)
  })

  it('reloads the balances', async () => {
    const accounts = useAccountsStore()
    await accounts.load()
    const store = useTransactionsStore()
    const balance = () => accounts.byId.get(wallet)!.balance

    const row = await store.create(input(1250))
    expect(balance()).toEqual(eur(-1250))

    await store.update(row.id, {
      amount__from: eur(900),
      amount__to: eur(900),
      categories: [{ category_id: misc, amount__from: eur(900), amount__to: eur(900) }],
    })
    expect(balance()).toEqual(eur(-900))

    await store.remove(row.id)
    expect(balance()).toEqual(eur(0))

    await store.restore(row.id)
    expect(balance()).toEqual(eur(-900))
  })

  it('a re-read that fails after the write still resolves and tells the list', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(accountsRepo, 'list').mockRejectedValueOnce(new Error('disk busy'))
    const store = useTransactionsStore()

    const row = await store.create(input(1250))
    expect(await transactionsRepo.findById(row.id)).not.toBeNull()
    expect(store.revision).toBe(1)
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })

  it('reloads the tags when the write made new ones', async () => {
    const tags = useTagsStore()
    await tags.load()
    const store = useTransactionsStore()
    const coffee = newShortId()
    const row = await store.create(input(1250, coffee), [
      { id: coffee, input: { kind: 'category', name: 'Coffee', ...newTagLook('category') } },
    ])
    expect(tags.byId.get(coffee)?.name).toBe('Coffee')

    const lolita = newShortId()
    await store.update(row.id, { merchant_id: lolita }, [
      { id: lolita, input: { kind: 'merchant', name: 'Lolita', ...newTagLook('merchant') } },
    ])
    expect(tags.byId.get(lolita)?.name).toBe('Lolita')
  })

  it('writes a balance correction through, re-reads the balances and tells the list', async () => {
    const accounts = useAccountsStore()
    await accounts.load()
    const store = useTransactionsStore()
    await store.create(input(15000))
    const before = store.revision
    const at = localMoment('2026-11-29T11:00:00.000+01:00', 'Europe/Berlin')

    const c = await store.createCorrection({
      account_id: wallet,
      balance: eur(12379),
      corrected_at: at,
    })
    expect(accounts.byId.get(wallet)?.balance).toEqual(eur(12379))
    expect(store.revision).toBe(before + 1)
    expect(await store.findCorrection(c.id)).toEqual(c)

    await store.updateCorrection(c.id, { balance: eur(12000) })
    expect(accounts.byId.get(wallet)?.balance).toEqual(eur(12000))
    await store.removeCorrection(c.id)
    expect(accounts.byId.get(wallet)?.balance).toEqual(eur(-15000))
    expect(await store.findCorrection(c.id)).toBeNull()
    await store.restoreCorrection(c.id)
    expect(accounts.byId.get(wallet)?.balance).toEqual(eur(12000))
    expect(store.revision).toBe(before + 4)
  })
})
