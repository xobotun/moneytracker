import { afterEach, describe, expect, it } from 'vitest'
import { getBudgetRepositories, setBudgetRepositories } from '../init'
import { createSqliteBudgetRepositories } from '@/db/repositories/budgets'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { TransactionsRepository } from '@/db/repositories/TransactionsRepository'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount, zeroMoney } from '@/db/MoneyAmount'
import { newShortId } from '@/db/shortId'
import { primeIcon } from '@/icons/sets'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { describeBudgetRepositories } from './repositoryContract'

describeBudgetRepositories('SQLite', async (now) => {
  const db = await newMigratedDb()
  const accounts = new AccountsRepository(db)
  const transactions = new TransactionsRepository(db)
  return {
    repos: createSqliteBudgetRepositories(db, now),
    close: () => db.close(),
    reopen: async () => createSqliteBudgetRepositories(db, now),
    // An account and a transaction in a new category: the foreign keys are on.
    newTransactionId: async () => {
      const wallet = await accounts.create({
        name: 'Wallet',
        balance: zeroMoney('EUR'),
        tags: [],
        colour: '#000000',
        icon: primeIcon('wallet'),
        grouping_id: null,
      })
      const category = newShortId()
      const amount = moneyAmount(1250, 2, 'EUR')
      const t = await transactions.create(
        {
          account_id__from: wallet.id,
          account_id__to: null,
          amount__from: amount,
          amount__to: amount,
          transaction_at: localMoment('2026-11-10T09:00:00.000+01:00', 'Europe/Berlin'),
          date_override: null,
          tags: [],
          categories: [{ category_id: category, amount__from: amount, amount__to: amount }],
          location_lat: null,
          location_lon: null,
          location_id: null,
        },
        [{ id: category, input: { kind: 'category', name: `Category ${category}` } }],
      )
      return t.id
    },
  }
})

describe('getBudgetRepositories', () => {
  afterEach(() => setBudgetRepositories(null))

  it('hands out one set until it is reset, then a new empty one', async () => {
    const first = getBudgetRepositories()
    expect(getBudgetRepositories()).toBe(first)
    await first.periods.create('Month', '2026-11-14', { kind: 'month_weeks' })
    setBudgetRepositories(null)
    const second = getBudgetRepositories()
    expect(second).not.toBe(first)
    expect(await second.periods.list()).toEqual([])
  })
})
