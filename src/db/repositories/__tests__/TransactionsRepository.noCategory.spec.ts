import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { primeIcon } from '@/icons/sets'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import type { Database } from '../../Database'
import { localMoment } from '../../LocalMoment'
import { moneyAmount, zeroMoney, type MoneyAmount } from '../../MoneyAmount'
import type { ShortId } from '../../shortId'
import { newId } from '../../uuid'
import type { CategoryPart } from '../../types'
import { DeletedTagError, DuplicateReferenceError, NoCategoryError } from '../../errors'
import { AccountsRepository } from '../AccountsRepository'
import { TagsRepository } from '../TagsRepository'
import { TransactionsRepository, type TransactionCreateInput } from '../TransactionsRepository'

// "No category" (category-optional design §2, MTKR-291): one part with a null category, only on a
// transfer, at most one; no parts at all are stored as that one part, on every write path.

const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
const STAMP = '2026-12-15T10:00:00.000Z'

/** The whole of both totals with no category: what `[]` is stored as. */
const nonePart = (from: MoneyAmount, to: MoneyAmount = from): CategoryPart => ({
  category_id: null,
  amount__from: from,
  amount__to: to,
})

/** The stored `categories` text of `id`, exactly as it is in the table. */
async function storedText(db: Database, id: string): Promise<string> {
  const rows = await db.exec<{ categories: string }>(
    'SELECT categories FROM transactions WHERE id = ?',
    [id],
  )
  return rows[0]!.categories
}

/** The text one part with no category of 200.00 € is stored as: the key always written, in its fixed place. */
const NONE_200 =
  '[{"category_id":null,"amount_value__from":20000,"amount_scale__from":2,"amount_value__to":20000,"amount_scale__to":2}]'

describe('TransactionsRepository: a transfer with no category', () => {
  let db: Database
  let repo: TransactionsRepository
  let tags: TagsRepository
  let card: ShortId
  let savings: ShortId
  let savingsCategory: ShortId
  let fees: ShortId

  beforeEach(async () => {
    db = await newMigratedDb()
    repo = new TransactionsRepository(db)
    tags = new TagsRepository(db)
    const accounts = new AccountsRepository(db)
    const account = async (name: string) =>
      (
        await accounts.create({
          name,
          balance: zeroMoney('EUR'),
          tags: [],
          grouping_id: null,
          colour: '#000000',
          icon: primeIcon('wallet'),
        })
      ).id
    card = await account('Card')
    savings = await account('Savings')
    savingsCategory = (await tags.create({ kind: 'category', name: 'Savings' })).id
    fees = (await tags.create({ kind: 'category', name: 'Bank fees' })).id
  })
  afterEach(async () => {
    await db.close()
  })

  /** 200.00 € from `from` to `to` (a transfer when both are set) with `categories`. */
  const move = (
    categories: CategoryPart[],
    from: ShortId | null = card,
    to: ShortId | null = savings,
  ): TransactionCreateInput => ({
    account_id__from: from,
    account_id__to: to,
    amount__from: eur(20000),
    amount__to: eur(20000),
    transaction_at: localMoment('2026-12-14T10:00:00.000+01:00', 'Europe/Berlin'),
    date_override: null,
    tags: [],
    categories,
    location_lat: null,
    location_lon: null,
    location_id: null,
  })

  it('TXN-03.18 a transfer saved with no parts is stored as one part with no category over both totals', async () => {
    const t = await repo.create(move([]))
    expect(t.categories).toEqual([nonePart(eur(20000))])
    expect(await storedText(db, t.id)).toBe(NONE_200)
  })

  it('TXN-03.18 a transfer saved with its part with no category is stored as the same text', async () => {
    const t = await repo.create(move([nonePart(eur(20000))]))
    expect(await storedText(db, t.id)).toBe(NONE_200)
  })

  it('TXN-03.18 an update with no parts stores the one part with no category over the totals after the patch', async () => {
    const t = await repo.create(move([{ ...nonePart(eur(20000)), category_id: savingsCategory }]))
    await repo.update(t.id, { amount__from: eur(15000), amount__to: eur(15000), categories: [] })
    expect((await repo.findById(t.id))!.categories).toEqual([nonePart(eur(15000))])
  })

  it('TXN-03.18 an import batch stores no parts as the one part with no category, on a create, a revive and an update', async () => {
    const created = newId()
    const revived = (await repo.create(move([nonePart(eur(20000))]))).id
    await repo.softDelete(revived)
    const updated = (await repo.create(move([{ ...nonePart(eur(20000)), category_id: fees }]))).id
    await repo.writeBatch(
      [
        { op: 'create', id: created, input: move([]) },
        { op: 'create', id: revived, input: move([]) },
        { op: 'update', id: updated, patch: { categories: [] } },
      ],
      [],
      STAMP,
    )
    for (const id of [created, revived, updated]) expect(await storedText(db, id)).toBe(NONE_200)
  })

  it('TXN-06.16 a transfer keeps its part with no category beside a fee part', async () => {
    // An ATM withdrawal: 100.00 € moved with no category, 2.00 € of Bank fees on the paying side.
    const input: TransactionCreateInput = {
      ...move([]),
      amount__from: eur(10200),
      amount__to: eur(10000),
      categories: [
        nonePart(eur(10000)),
        { category_id: fees, amount__from: eur(200), amount__to: eur(0) },
      ],
    }
    const t = await repo.create(input)
    expect(t.categories).toEqual(input.categories)
  })

  it('TXN-06.16 a tag merge moves the fee part and leaves the part with no category as it was', async () => {
    const atm: TransactionCreateInput = {
      ...move([]),
      amount__from: eur(10200),
      amount__to: eur(10000),
      categories: [
        nonePart(eur(10000)),
        { category_id: fees, amount__from: eur(200), amount__to: eur(0) },
      ],
    }
    const t = await repo.create(atm)
    const charges = (await tags.create({ kind: 'category', name: 'Charges' })).id
    await tags.merge(fees, charges)
    expect((await repo.findById(t.id))!.categories).toEqual([
      nonePart(eur(10000)),
      { category_id: charges, amount__from: eur(200), amount__to: eur(0) },
    ])
    expect(await storedText(db, t.id)).toMatch(/^\[\{"category_id":null,"amount_value__from":10000,/)
  })

  it('TXN-06.16 a transfer holds one part with no category at most', async () => {
    const twice = [nonePart(eur(15000)), nonePart(eur(5000))]
    await expect(repo.create(move(twice))).rejects.toThrow(DuplicateReferenceError)
    await expect(repo.create(move(twice))).rejects.toThrow(/no category is there twice/)
    expect(await repo.list()).toEqual([])
  })

  it.each(['an expense', 'an income'] as const)(
    'TXN-03.19 TXN-06.16 %s with no category is refused, whether its parts are none or one with no category',
    async (kind) => {
      const [from, to] = kind === 'an expense' ? [card, null] : [null, savings]
      for (const categories of [[], [nonePart(eur(20000))]]) {
        await expect(repo.create(move(categories, from, to))).rejects.toThrow(NoCategoryError)
        await expect(repo.create(move(categories, from, to))).rejects.toThrow(
          'An expense or an income needs a category',
        )
      }
      // A split's part with no category too.
      const split = [
        nonePart(eur(15000)),
        { category_id: fees, amount__from: eur(5000), amount__to: eur(5000) },
      ]
      await expect(repo.create(move(split, from, to))).rejects.toThrow(NoCategoryError)
      expect(await repo.list()).toEqual([])
    },
  )

  it('TXN-03.19 a transfer with no category switched to an expense is refused until it has one', async () => {
    const t = await repo.create(move([]))
    await expect(repo.update(t.id, { account_id__to: null })).rejects.toThrow(NoCategoryError)
    const part = { ...nonePart(eur(20000)), category_id: savingsCategory }
    await repo.update(t.id, { account_id__to: null, categories: [part] })
    const after = (await repo.findById(t.id))!
    expect([after.account_id__to, after.categories]).toEqual([null, [part]])
  })

  it('TXN-03.19 an expense brought back by Undo in a category deleted meanwhile keeps it: a note-only edit and an import batch update go through', async () => {
    // Undo of a delete revives without the rules; while the expense was deleted nothing live used
    // Hobby, so Hobby could be deleted (another tab).
    const hobby = (await tags.create({ kind: 'category', name: 'Hobby' })).id
    const part = { category_id: hobby, amount__from: eur(20000), amount__to: eur(20000) }
    const e = await repo.create(move([part], card, null))
    await repo.softDelete(e.id)
    await tags.softDelete(hobby)
    await repo.restore(e.id)

    await repo.update(e.id, { description__user: 'a note' })
    await repo.writeBatch(
      [{ op: 'update', id: e.id, patch: { description__user: 'from the statement' } }],
      [],
      STAMP,
    )
    expect(await repo.findById(e.id)).toMatchObject({
      description__user: 'from the statement',
      categories: [part],
    })
    // An income it becomes keeps it too; no other row may take it.
    await repo.update(e.id, { account_id__from: null, account_id__to: savings })
    await expect(repo.create(move([part], card, null))).rejects.toThrow(DeletedTagError)
  })

  it('TXN-03.19 a transfer keeps a category deleted since, but switched to an expense it is refused', async () => {
    const part = { ...nonePart(eur(20000)), category_id: savingsCategory }
    const t = await repo.create(move([part]))
    // Deleted since (only transfers use it: T3 of MTKR-291 lets such a delete through).
    await db.run('UPDATE tags SET deleted_at_utc = ? WHERE id = ?', [STAMP, savingsCategory])
    // A transfer may keep it on an edit of something else, as every deleted tag stays on its rows.
    await repo.update(t.id, { description__user: 'to the rainy-day fund' })
    expect((await repo.findById(t.id))!.categories).toEqual([part])
    // On an expense it counts as none: refused, even though the row holds it.
    await expect(repo.update(t.id, { account_id__to: null })).rejects.toThrow(DeletedTagError)
    expect((await repo.findById(t.id))!.account_id__to).toBe(savings)
  })
})
