import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { primeIcon } from '@/icons/sets'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import type { Database } from '../../Database'
import { localMoment } from '../../LocalMoment'
import { moneyAmount, zeroMoney } from '../../MoneyAmount'
import type { ShortId } from '../../shortId'
import { AccountsRepository } from '../AccountsRepository'
import { BalanceCorrectionsRepository } from '../BalanceCorrectionsRepository'
import { TagsRepository } from '../TagsRepository'
import { TransactionsRepository } from '../TransactionsRepository'

const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
const at = (local: string) => localMoment(local, 'Europe/Berlin')

describe('BalanceCorrectionsRepository', () => {
  let db: Database
  let accounts: AccountsRepository
  let repo: BalanceCorrectionsRepository
  let transactions: TransactionsRepository
  let cash: ShortId
  let category: ShortId

  beforeEach(async () => {
    db = await newMigratedDb()
    accounts = new AccountsRepository(db)
    repo = new BalanceCorrectionsRepository(db)
    transactions = new TransactionsRepository(db)
    cash = (await account('Cash')).id
    category = (await new TagsRepository(db).create({ kind: 'category', name: 'Misc' })).id
  })
  afterEach(async () => {
    await db.close()
  })

  function account(name: string, currency = 'EUR') {
    return accounts.create({
      name,
      balance: zeroMoney(currency),
      tags: [],
      grouping_id: null,
      colour: '#000000',
      icon: primeIcon('wallet'),
    })
  }

  /** An income of `cents` into `to` at `local`. */
  function income(to: ShortId, cents: number, local: string) {
    const amount = eur(cents)
    return transactions.create({
      account_id__from: null,
      account_id__to: to,
      amount__from: amount,
      amount__to: amount,
      transaction_at: at(local),
      date_override: null,
      tags: [],
      categories: [{ category_id: category, amount__from: amount, amount__to: amount }],
      location_lat: null,
      location_lon: null,
      location_id: null,
    })
  }

  const balanceOf = async (id: ShortId) => (await accounts.findById(id))!.balance

  it('ACCT-07.2 ACCT-09.1 ACCT-13.8 stores a correction and sets the cached balance to it', async () => {
    await income(cash, 15000, '2026-11-01T09:00:00.000+01:00')
    const c = await repo.create({
      account_id: cash,
      balance: eur(12379),
      corrected_at: at('2026-11-29T11:00:00.000+01:00'),
      note: 'Counted my pockets',
    })
    expect(c).toMatchObject({
      account_id: cash,
      balance: eur(12379),
      corrected_at: at('2026-11-29T11:00:00.000+01:00'),
      note: 'Counted my pockets',
      deleted_at_utc: null,
    })
    expect(await repo.findById(c.id)).toEqual(c)
    expect(await balanceOf(cash)).toEqual(eur(12379))
  })

  it('takes a balance below zero (an overdraft) and zero', async () => {
    await income(cash, 15000, '2026-11-01T09:00:00.000+01:00')
    const c = await repo.create({
      account_id: cash,
      balance: eur(-25000),
      corrected_at: at('2026-11-29T11:00:00.000+01:00'),
    })
    expect(c.balance).toEqual(eur(-25000))
    expect(await balanceOf(cash)).toEqual(eur(-25000))
    await repo.update(c.id, { balance: eur(0) })
    expect(await balanceOf(cash)).toEqual(eur(0))
  })

  it('ACCT-07.2 stores an empty note as none', async () => {
    const c = await repo.create({
      account_id: cash,
      balance: eur(100),
      corrected_at: at('2026-11-29T11:00:00.000+01:00'),
      note: '',
    })
    expect(c.note).toBeNull()
  })

  it("refuses an amount in another currency than the account's", async () => {
    await expect(
      repo.create({
        account_id: cash,
        balance: moneyAmount(100, 2, 'USD'),
        corrected_at: at('2026-11-29T11:00:00.000+01:00'),
      }),
    ).rejects.toThrow(/in EUR, the account's currency/)
    expect(await repo.list()).toEqual([])
  })

  it('ACCT-07.10 refuses a deleted or unknown account', async () => {
    const gone = await account('Gone')
    await accounts.softDelete(gone.id)
    const input = { balance: eur(100), corrected_at: at('2026-11-29T11:00:00.000+01:00') }
    await expect(repo.create({ ...input, account_id: gone.id })).rejects.toThrow(/deleted/)
    await expect(repo.create({ ...input, account_id: 'nobody000000' as ShortId })).rejects.toThrow(
      /not found/,
    )
  })

  it('updates the amount, the moment and the note, and rebuilds the balance', async () => {
    await income(cash, 15000, '2026-11-01T09:00:00.000+01:00')
    const c = await repo.create({
      account_id: cash,
      balance: eur(12379),
      corrected_at: at('2026-11-29T11:00:00.000+01:00'),
    })
    await repo.update(c.id, {
      balance: eur(12000),
      corrected_at: at('2026-10-01T11:00:00.000+01:00'), // before the income now
      note: 'Recounted',
    })
    const updated = (await repo.findById(c.id))!
    expect(updated).toMatchObject({
      balance: eur(12000),
      corrected_at: at('2026-10-01T11:00:00.000+01:00'),
      note: 'Recounted',
    })
    expect(updated.updated_at_utc.getTime()).toBeGreaterThanOrEqual(c.updated_at_utc.getTime())
    expect(await balanceOf(cash)).toEqual(eur(12000 + 15000))
    await expect(repo.update(c.id, { balance: moneyAmount(1, 2, 'USD') })).rejects.toThrow(
      /in EUR/,
    )
  })

  it('ACCT-08.5 a delete takes it out of the balance, and a restore brings it back', async () => {
    await income(cash, 15000, '2026-11-01T09:00:00.000+01:00')
    const c = await repo.create({
      account_id: cash,
      balance: eur(12379),
      corrected_at: at('2026-11-29T11:00:00.000+01:00'),
    })
    await repo.softDelete(c.id)
    expect(await repo.findById(c.id)).toBeNull()
    expect(await balanceOf(cash)).toEqual(eur(15000))
    await repo.restore(c.id)
    expect(await repo.findById(c.id)).not.toBeNull()
    expect(await balanceOf(cash)).toEqual(eur(12379))
  })

  it("lists the live corrections, of the accounts asked for, newest first", async () => {
    const bank = (await account('Bank')).id
    const first = await repo.create({
      account_id: cash,
      balance: eur(1),
      corrected_at: at('2026-11-01T11:00:00.000+01:00'),
    })
    const second = await repo.create({
      account_id: cash,
      balance: eur(2),
      corrected_at: at('2026-11-02T11:00:00.000+01:00'),
    })
    const other = await repo.create({
      account_id: bank,
      balance: eur(3),
      corrected_at: at('2026-11-03T11:00:00.000+01:00'),
    })
    const gone = await repo.create({
      account_id: cash,
      balance: eur(4),
      corrected_at: at('2026-11-04T11:00:00.000+01:00'),
    })
    await repo.softDelete(gone.id)
    expect((await repo.list()).map((c) => c.id)).toEqual([other.id, second.id, first.id])
    expect((await repo.list([cash])).map((c) => c.id)).toEqual([second.id, first.id])
    expect(await repo.list([])).toEqual([])
    expect(await repo.countByAccountId(cash)).toBe(2)
    expect(await repo.countByAccountId(bank)).toBe(1)
  })

  it('lists the notes of live corrections, for the search', async () => {
    const noted = await repo.create({
      account_id: cash,
      balance: eur(1),
      corrected_at: at('2026-11-01T11:00:00.000+01:00'),
      note: 'Counted my pockets',
    })
    await repo.create({
      account_id: cash,
      balance: eur(2),
      corrected_at: at('2026-11-02T11:00:00.000+01:00'),
    })
    const gone = await repo.create({
      account_id: cash,
      balance: eur(3),
      corrected_at: at('2026-11-03T11:00:00.000+01:00'),
      note: 'Old',
    })
    await repo.softDelete(gone.id)
    expect(await repo.notes()).toEqual([{ id: noted.id, description: 'Counted my pockets' }])
  })

  describe("a correction's category, a label only (MTKR-291)", () => {
    const AT_NOON = '2026-12-14T12:00:00.000+01:00'

    it('ACCT-07.14 stores a category with the correction, and none when left out', async () => {
      const diffs = (await new TagsRepository(db).create({ kind: 'category', name: 'Diffs' })).id
      const labelled = await repo.create({
        account_id: cash,
        balance: eur(12379),
        corrected_at: at(AT_NOON),
        category_id: diffs,
      })
      expect(labelled.category_id).toBe(diffs)
      expect((await repo.findById(labelled.id))!.category_id).toBe(diffs)
      const plain = await repo.create({
        account_id: cash,
        balance: eur(1),
        corrected_at: at(AT_NOON),
      })
      expect(plain.category_id).toBeNull()
      // An edit sets it, clears it, and leaves it when it does not name it.
      await repo.update(plain.id, { category_id: diffs })
      await repo.update(plain.id, { note: 'Recounted' })
      expect((await repo.findById(plain.id))!.category_id).toBe(diffs)
      await repo.update(plain.id, { category_id: null })
      expect((await repo.findById(plain.id))!.category_id).toBeNull()
    })

    it('ACCT-07.14 refuses a tag that is no category, an unknown one and a deleted one; a held deleted one stays', async () => {
      const tags = new TagsRepository(db)
      const input = { account_id: cash, balance: eur(100), corrected_at: at(AT_NOON) }
      const shop = (await tags.create({ kind: 'merchant', name: 'Shop' })).id
      await expect(repo.create({ ...input, category_id: shop })).rejects.toThrow(
        /expected a category/,
      )
      await expect(
        repo.create({ ...input, category_id: 'nothing00000' as ShortId }),
      ).rejects.toThrow(/not found/)
      const old = (await tags.create({ kind: 'category', name: 'Old' })).id
      const held = await repo.create({ ...input, category_id: old })
      await tags.softDelete(old)
      await expect(repo.create({ ...input, category_id: old })).rejects.toThrow(/"Old" is deleted/)
      const other = await repo.create(input)
      await expect(repo.update(other.id, { category_id: old })).rejects.toThrow(/deleted/)
      // The correction that holds it keeps it through an edit of anything else, and of it.
      await repo.update(held.id, { balance: eur(200), category_id: old })
      expect(await repo.findById(held.id)).toMatchObject({ balance: eur(200), category_id: old })
    })

    it('ACCT-07.14 turning an income into a correction carries no category (STAGE-15.3)', async () => {
      const opening = await income(cash, 15000, '2026-12-14T09:00:00.000+01:00')
      const c = await transactions.convertIncomeToCorrection(opening.id)
      expect(c.category_id).toBeNull()
    })
  })
})
