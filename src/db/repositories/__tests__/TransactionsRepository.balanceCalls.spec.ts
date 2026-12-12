import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { primeIcon } from '@/icons/sets'
import type { Database } from '../../Database'
import { localMoment } from '../../LocalMoment'
import { moneyAmount, zeroMoney } from '../../MoneyAmount'
import type { ShortId } from '../../shortId'
import { recalculateBalances } from '../../balances'
import { AccountsRepository } from '../AccountsRepository'
import { TagsRepository } from '../TagsRepository'
import { TransactionsRepository, type TransactionCreateInput } from '../TransactionsRepository'

vi.mock('../../balances', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../balances')>()
  return { ...actual, recalculateBalances: vi.fn(actual.recalculateBalances) }
})

describe('TransactionsRepository: balance rebuilds', () => {
  let db: Database
  let repo: TransactionsRepository
  let ids: ShortId[]
  let cat: ShortId

  beforeEach(async () => {
    db = await newMigratedDb()
    repo = new TransactionsRepository(db)
    const accounts = new AccountsRepository(db)
    cat = (await new TagsRepository(db).create({ kind: 'category', name: 'Move' })).id
    ids = []
    for (const name of ['Wallet', 'Card', 'Savings']) {
      ids.push(
        (
          await accounts.create({
            name,
            balance: zeroMoney('EUR'),
            tags: [],
            colour: '#000000',
            icon: primeIcon('wallet'),
            grouping_id: null,
          })
        ).id,
      )
    }
  })

  afterEach(async () => {
    vi.mocked(recalculateBalances).mockClear()
    await db.close()
  })

  function transfer(from: ShortId, to: ShortId, units: number): TransactionCreateInput {
    const amount = moneyAmount(units * 100, 2, 'EUR')
    return {
      account_id__from: from,
      account_id__to: to,
      amount__from: amount,
      amount__to: amount,
      transaction_at: localMoment('2026-11-10T09:00:00.000+01:00', 'Europe/Berlin'),
      date_override: null,
      tags: [],
      categories: [{ category_id: cat, amount__from: amount, amount__to: amount }],
      location_lat: null,
      location_lon: null,
      location_id: null,
    } as unknown as TransactionCreateInput
  }

  async function stored(): Promise<number[]> {
    const rows = await db.exec<{ balance_value: number }>(
      'SELECT balance_value FROM accounts ORDER BY name',
    )
    return rows.map((r) => r.balance_value)
  }

  it('ACCT-13.6 rebuilds each account of a transfer on its own, to the balances a full rebuild gives', async () => {
    const [wallet, card, savings] = ids as [ShortId, ShortId, ShortId]
    vi.mocked(recalculateBalances).mockClear()
    const t = await repo.create(transfer(wallet, card, 40))
    const calls = vi.mocked(recalculateBalances).mock.calls
    expect(calls.map((c) => c[1])).toEqual([[wallet], [card]])
    // Card, Savings, Wallet (by name)
    expect(await stored()).toEqual([4000, 0, -4000])

    vi.mocked(recalculateBalances).mockClear()
    await repo.update(t.id, { account_id__to: savings })
    const after = vi.mocked(recalculateBalances).mock.calls
    expect(after.every((c) => c[1]?.length === 1)).toBe(true)
    expect(new Set(after.map((c) => c[1]![0]))).toEqual(new Set([wallet, card, savings]))
    expect(await stored()).toEqual([0, 4000, -4000])
    // The stored caches are what a rebuild of every account gives.
    expect(await recalculateBalances(db)).toBe(0)
  })
})
