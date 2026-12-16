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

// MTKR-333: the Tags page lists a deleted tag only while something live still
// uses it; a deleted tag nothing uses stays in the data (a tombstone, for
// sync) but is not offered back.

const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
const AT = localMoment('2026-12-14T12:00:00.000+01:00', 'Europe/Berlin')

describe('the deleted tags something still uses (MTKR-333)', () => {
  let db: Database
  let tags: TagsRepository
  let wallet: ShortId
  let counter = 0

  beforeEach(async () => {
    db = await newMigratedDb()
    tags = new TagsRepository(db)
    wallet = await account('Wallet', [])
  })
  afterEach(async () => {
    await db.close()
  })

  async function account(name: string, tagIds: ShortId[]): Promise<ShortId> {
    const made = await new AccountsRepository(db).create({
      name,
      balance: zeroMoney('EUR'),
      tags: tagIds,
      grouping_id: null,
      colour: '#000000',
      icon: primeIcon('wallet'),
    })
    return made.id
  }

  const make = async (kind: 'category' | 'merchant' | 'tag', name: string, parent_id?: ShortId) =>
    (await tags.create({ kind, name, parent_id: parent_id ?? null })).id

  async function spend(over: { merchant_id?: ShortId | null; categoryId?: ShortId | null }) {
    const categoryId = over.categoryId ?? (await make('category', `Other ${++counter}`))
    await new TransactionsRepository(db).create({
      account_id__from: wallet,
      account_id__to: null,
      amount__from: eur(1000),
      amount__to: eur(1000),
      transaction_at: AT,
      date_override: null,
      tags: [],
      categories: [{ category_id: categoryId, amount__from: eur(1000), amount__to: eur(1000) }],
      merchant_id: over.merchant_id ?? null,
      location_lat: null,
      location_lon: null,
      location_id: null,
    })
  }

  it('TAGS-07.8 leaves out a deleted category nothing uses, and one only a deleted row uses', async () => {
    const empty = await make('category', 'Empty')
    await tags.softDelete(empty)
    const shop = await make('merchant', 'Gone')
    await spend({ merchant_id: shop })
    const rows = await new TransactionsRepository(db).list()
    await new TransactionsRepository(db).softDelete(rows[0]!.id)
    await tags.softDelete(shop)
    expect([...(await tags.usedDeletedIds())]).toEqual([])
  })

  it('TAGS-07.8 keeps a deleted merchant a live transaction uses', async () => {
    const shop = await make('merchant', 'Corner Café')
    await spend({ merchant_id: shop })
    await tags.softDelete(shop)
    expect([...(await tags.usedDeletedIds())]).toEqual([shop])
  })

  it('TAGS-07.8 keeps a deleted tag an account has, and a deleted category a correction has', async () => {
    const plain = await make('tag', 'Cash')
    const diffs = await make('category', 'Cash differences')
    await account('Pocket', [plain])
    await new BalanceCorrectionsRepository(db).create({
      account_id: wallet,
      balance: eur(12379),
      corrected_at: AT,
      category_id: diffs,
    })
    await tags.softDelete(plain)
    await tags.softDelete(diffs)
    expect(new Set(await tags.usedDeletedIds())).toEqual(new Set([plain, diffs]))
  })

  it('TAGS-07.8 keeps a deleted parent of a used deleted tag, and not a merged tag', async () => {
    const parent = await make('merchant', 'Chain')
    const child = await make('merchant', 'Chain Mitte', parent)
    const merged = await make('merchant', 'Old name')
    await spend({ merchant_id: child })
    await spend({ merchant_id: merged })
    await tags.softDelete(child)
    await tags.softDelete(parent)
    await tags.merge(merged, await make('merchant', 'Live one'))
    expect(new Set(await tags.usedDeletedIds())).toEqual(new Set([child, parent]))
  })
})
