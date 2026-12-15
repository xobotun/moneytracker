import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { primeIcon } from '@/icons/sets'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import type { Database } from '../../Database'
import { CategoryInUseError } from '../../errors'
import { localMoment } from '../../LocalMoment'
import { moneyAmount, zeroMoney } from '../../MoneyAmount'
import type { ShortId } from '../../shortId'
import type { CategoryPart } from '../../types'
import type { UUID } from '../../uuid'
import { deletedCategoriesInUse, deletedTagsInUse } from '../../tagReferences'
import { AccountsRepository } from '../AccountsRepository'
import { BalanceCorrectionsRepository } from '../BalanceCorrectionsRepository'
import { TagsRepository } from '../TagsRepository'
import { TransactionsRepository } from '../TransactionsRepository'

// MTKR-291 (category-optional design §6, §7): a category that only transfers
// or corrections use may be deleted like any tag; one a live expense or income
// uses can still only be merged. A correction's category is a tag reference
// like any other: counted among the uses, moved by a merge, put back by Undo.

const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
const AT = localMoment('2026-12-14T12:00:00.000+01:00', 'Europe/Berlin')
const MERGED_AT = '2026-12-15T10:00:00.000Z'

describe('a category on transfers and corrections (MTKR-291)', () => {
  let db: Database
  let tags: TagsRepository
  let transactions: TransactionsRepository
  let corrections: BalanceCorrectionsRepository
  let wallet: ShortId
  let bank: ShortId

  beforeEach(async () => {
    db = await newMigratedDb()
    tags = new TagsRepository(db)
    transactions = new TransactionsRepository(db)
    corrections = new BalanceCorrectionsRepository(db)
    wallet = await account('Wallet')
    bank = await account('Bank')
  })
  afterEach(async () => {
    vi.useRealTimers()
    await db.close()
  })

  async function account(name: string): Promise<ShortId> {
    const made = await new AccountsRepository(db).create({
      name,
      balance: zeroMoney('EUR'),
      tags: [],
      grouping_id: null,
      colour: '#000000',
      icon: primeIcon('wallet'),
    })
    return made.id
  }

  const category = async (name: string) => (await tags.create({ kind: 'category', name })).id

  /** A 10 € row between `from` and `to` (null: the world), wholly in `parts`' categories. */
  async function row(
    from: ShortId | null,
    to: ShortId | null,
    parts: (ShortId | null)[],
  ): Promise<UUID> {
    const share = 1000 / parts.length
    const categories: CategoryPart[] = parts.map((id) => ({
      category_id: id,
      amount__from: eur(share),
      amount__to: eur(share),
    }))
    const made = await transactions.create({
      account_id__from: from,
      account_id__to: to,
      amount__from: eur(1000),
      amount__to: eur(1000),
      transaction_at: AT,
      date_override: null,
      tags: [],
      categories,
      merchant_id: null,
      location_lat: null,
      location_lon: null,
      location_id: null,
    })
    return made.id
  }

  const correct = async (categoryId: ShortId | null) =>
    (
      await corrections.create({
        account_id: wallet,
        balance: eur(12379),
        corrected_at: AT,
        category_id: categoryId,
      })
    ).id

  const partsOf = async (id: UUID) =>
    (await transactions.findById(id))!.categories.map((p) => p.category_id)

  describe('deleting a category', () => {
    it('TAGS-07.4 TAGS-07.2 deletes one that only transfers use: they keep it, hidden, and get it back on restore', async () => {
      const savings = await category('Savings')
      const moves = [await row(wallet, bank, [savings]), await row(bank, wallet, [savings])]

      await tags.softDelete(savings)

      expect(await tags.findById(savings)).toBeNull()
      for (const t of moves) expect(await partsOf(t)).toEqual([savings])
      await tags.restore(savings)
      expect(await tags.findById(savings)).toMatchObject({ deleted_at_utc: null })
    })

    it('TAGS-07.4 deletes one that only a correction uses, and one a transfer’s fee part uses; the rows keep it', async () => {
      const diffs = await category('Cash differences')
      const fees = await category('Bank fees')
      const c = await correct(diffs)
      const withdrawal = await row(bank, wallet, [null, fees])

      await tags.softDelete(diffs)
      await tags.softDelete(fees)

      expect(await tags.findById(diffs)).toBeNull()
      expect(await tags.findById(fees)).toBeNull()
      expect((await corrections.findById(c))!.category_id).toBe(diffs)
      expect(await partsOf(withdrawal)).toEqual([null, fees])
    })

    it('TAGS-07.4 refuses one a live expense or income uses, beside transfers too, naming those uses; nothing changes', async () => {
      const food = await category('Food')
      const snacks = (await tags.create({ kind: 'category', name: 'Snacks', parent_id: food })).id
      const salary = await category('Salary')
      await row(wallet, bank, [food])
      await correct(food)
      await row(wallet, null, [food])
      await row(null, bank, [salary])

      const refusal = tags.softDelete(food)
      await expect(refusal).rejects.toThrow(CategoryInUseError)
      await expect(refusal).rejects.toThrow(
        '"Food" is used by 1 expense or income; merge it into another category instead',
      )
      await expect(tags.softDelete(salary)).rejects.toThrow(CategoryInUseError)
      expect(await tags.findById(food)).not.toBeNull()
      expect((await tags.findById(snacks))!.parent_id).toBe(food)
    })

    it('TAGS-07.4 deletes one once no live expense or income uses it: a deleted expense does not count', async () => {
      const food = await category('Food')
      const lunch = await row(wallet, null, [food])
      const move = await row(wallet, bank, [food])
      await transactions.softDelete(lunch)

      await tags.softDelete(food)

      expect(await tags.findById(food)).toBeNull()
      expect(await partsOf(move)).toEqual([food])
    })

    it('TAGS-07.4 counts the live expenses and incomes that need the category, each once; transfers and corrections do not', async () => {
      const food = await category('Food')
      const drinks = await category('Drinks')
      const savings = await category('Savings')
      await row(wallet, null, [food, drinks])
      await row(null, bank, [food])
      await transactions.softDelete(await row(wallet, null, [food]))
      await row(wallet, bank, [food, savings])
      await correct(food)

      expect(await tags.expenseIncomeUseCount(food)).toBe(2)
      expect(await tags.expenseIncomeUseCount(drinks)).toBe(1)
      expect(await tags.expenseIncomeUseCount(savings)).toBe(0)
    })
  })

  describe('the use count (TAGS-07.1, TAGS-06.4)', () => {
    it('TAGS-07.1 TAGS-06.14 counts live corrections among a category’s uses, each once, a deleted one not', async () => {
      const diffs = await category('Cash differences')
      await row(wallet, bank, [diffs])
      await correct(diffs)
      await correct(diffs)
      await corrections.softDelete(await correct(diffs))
      await correct(null)

      expect(await tags.usageCount(diffs)).toBe(3)
    })
  })

  describe('merging a category a correction uses', () => {
    it('TAGS-06.14 moves the correction’s category to the target, stamped as an edit; a deleted correction moves unstamped', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-12-14T11:00:00.000Z'))
      const old = await category('Cash diff.')
      const target = await category('Cash differences')
      const live = await correct(old)
      const gone = await correct(old)
      await corrections.softDelete(gone)
      const goneBefore = (await db.exec('SELECT * FROM balance_corrections WHERE id = ?', [gone]))[0]!

      vi.setSystemTime(new Date(MERGED_AT))
      await tags.merge(old, target)

      expect(await corrections.findById(live)).toMatchObject({
        category_id: target,
        updated_at_utc: new Date(MERGED_AT),
      })
      expect((await db.exec('SELECT * FROM balance_corrections WHERE id = ?', [gone]))[0]).toEqual({
        ...goneBefore,
        category_id: target,
      })
      expect(await tags.usageCount(target)).toBe(1)
    })

    it('TAGS-06.14 TAGS-15.1 Undo of the merge puts the correction’s category back, exactly as it was', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-12-14T11:00:00.000Z'))
      const old = await category('Cash diff.')
      const target = await category('Cash differences')
      const c = await correct(old)
      const before = await db.exec('SELECT * FROM balance_corrections ORDER BY id')

      vi.setSystemTime(new Date(MERGED_AT))
      const undo = await tags.merge(old, target)
      expect((await corrections.findById(c))!.category_id).toBe(target)
      await tags.undoMerge(undo)

      expect(await db.exec('SELECT * FROM balance_corrections ORDER BY id')).toEqual(before)
      expect(await tags.findById(old)).toMatchObject({ deleted_at_utc: null })
    })
  })

  describe('what a sync reads of deleted categories (SYNC-07.3, SYNC-07.10)', () => {
    /** Deletes `id` by hand, as a sync would bring the delete: no repository rule. */
    const tombstone = (id: ShortId) =>
      db.run(`UPDATE tags SET deleted_at_utc = updated_at_utc WHERE id = ?`, [id])

    it('SYNC-07.3 lists a deleted category that a live expense or income uses, not one only a transfer or a correction uses', async () => {
      const food = await category('Food')
      const salary = await category('Salary')
      const savings = await category('Savings')
      const diffs = await category('Cash differences')
      await row(wallet, null, [food])
      await row(null, bank, [salary])
      await row(wallet, bank, [savings])
      await correct(diffs)
      for (const id of [food, salary, savings, diffs]) await tombstone(id)

      expect(await deletedCategoriesInUse(db)).toEqual([food, salary].sort())
    })

    it('SYNC-07.10 lists a deleted category with its users on transfers and corrections, beside merchants', async () => {
      const savings = await category('Savings')
      const diffs = await category('Cash differences')
      const food = await category('Food')
      const move = await row(wallet, bank, [savings])
      const withFee = await row(bank, wallet, [null, diffs])
      const c = await correct(diffs)
      await row(wallet, null, [food])
      await transactions.softDelete(await row(wallet, bank, [savings]))
      await corrections.softDelete(await correct(savings))
      for (const id of [savings, diffs, food]) await tombstone(id)

      const uses = await deletedTagsInUse(db)

      expect(uses.get(savings)).toEqual(new Set([`transactions:${move}`]))
      expect(uses.get(diffs)).toEqual(
        new Set([`transactions:${withFee}`, `balance_corrections:${c}`]),
      )
      // An expense's use restores by the other rule: it is not one of these.
      expect(uses.has(food)).toBe(false)
    })
  })
})
