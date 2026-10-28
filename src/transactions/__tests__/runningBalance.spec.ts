import { describe, it, expect } from 'vitest'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { TransactionsRepository, type AccountLeg } from '@/db/repositories/TransactionsRepository'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import { recalculateBalances } from '@/db/balances'
import { moneyAmount } from '@/db/MoneyAmount'
import { localMoment } from '@/db/LocalMoment'
import { primeIcon } from '@/icons/sets'
import type { UUID } from '@/db/uuid'
import { runningBalances } from '../runningBalance'

const leg = (id: string, value: number, scale: number, currency = 'EUR'): AccountLeg => ({
  id: id as UUID,
  value,
  scale,
  currency,
})

/** The amount as a decimal string, so balances at different scales compare as values. */
const decimal = (m: { value: number; scale: number }) => (m.value / 10 ** m.scale).toFixed(2)

describe('runningBalances', () => {
  it('sums signed legs exactly across scales', () => {
    const balances = runningBalances(
      [leg('a', -2370, 2), leg('b', 100000, 2), leg('c', -5, 1)],
      'EUR',
    )
    expect([...balances.values()].map(decimal)).toEqual(['-23.70', '976.30', '975.80'])
    expect([...balances.keys()]).toEqual(['a', 'b', 'c'])
    expect(balances.get('c' as UUID)).toEqual({ value: 97580, scale: 2, currency: 'EUR' })
  })

  it('skips legs in another currency, like recalculateBalances', async () => {
    const db = await newMigratedDb()
    try {
      const accounts = new AccountsRepository(db)
      const repo = new TransactionsRepository(db)
      const account = await accounts.create({
        name: 'Euro',
        balance: moneyAmount(0, 2, 'EUR'),
        tags: [],
        colour: '#336699',
        icon: primeIcon('wallet'),
        grouping_id: null,
      })
      const category = (await new TagsRepository(db).create({ kind: 'category', name: 'Misc' })).id
      const add = (day: number, to: boolean, value: number, scale: number, currency: string) => {
        const amount = moneyAmount(value, scale, currency)
        return repo.create({
          account_id__from: to ? null : account.id,
          account_id__to: to ? account.id : null,
          amount__from: amount,
          amount__to: amount,
          transaction_at: localMoment(`2026-10-0${day}T10:00:00.000+00:00`, 'UTC'),
          date_override: null,
          tags: [],
          categories: [{ category_id: category, amount__from: amount, amount__to: amount }],
          location_lat: null,
          location_lon: null,
          location_id: null,
        })
      }
      await add(1, true, 100000, 2, 'EUR')
      await add(2, false, 5000, 2, 'USD')
      await add(3, false, 2370, 2, 'EUR')
      await add(4, false, 5, 1, 'EUR')
      await recalculateBalances(db)
      const stored = (await accounts.findById(account.id))!.balance

      const legs = await repo.accountLegs(account.id)
      expect(legs).toHaveLength(4)
      const balances = runningBalances(legs, 'EUR')
      expect(balances.size).toBe(4)
      const values = [...balances.values()].map(decimal)
      expect(values).toEqual(['1000.00', '1000.00', '976.30', '975.80'])
      expect(decimal(stored)).toBe(values[3])
    } finally {
      await db.close()
    }
  })

  it('empty legs give an empty map', () => {
    expect(runningBalances([], 'EUR').size).toBe(0)
  })
})
