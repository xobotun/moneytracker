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
import { endOfDayBalances, runningBalances } from '../runningBalance'

const leg = (
  id: string,
  value: number,
  scale: number,
  currency = 'EUR',
  day = '2026-10-01',
): AccountLeg => ({
  id: id as UUID,
  day,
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

  it('follows the list’s day-first order when moments cross midnight across zones', async () => {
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
      const spend = (at: string, zone: string, cents: number) => {
        const amount = moneyAmount(cents, 2, 'EUR')
        return repo.create({
          account_id__from: account.id,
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
        })
      }
      // Tbilisi 01:00 on the 27th is 21:00Z, Berlin 23:00 on the 26th 22:00Z:
      // the later moment sits on the earlier day, below the 27th in the list.
      const tbilisi = await spend('2026-10-27T01:00:00.000+04:00', 'Asia/Tbilisi', 1000)
      const berlin = await spend('2026-10-26T23:00:00.000+01:00', 'Europe/Berlin', 300)
      await recalculateBalances(db)
      const stored = (await accounts.findById(account.id))!.balance

      const shown = await repo.listPage({
        filter: { accountIds: [account.id] },
        order: 'transaction_at',
        limit: 50,
      })
      const legs = await repo.accountLegs(account.id)
      expect(shown.map((r) => r.transaction.id)).toEqual([tbilisi.id, berlin.id])

      // Each balance minus the one below it is that row's leg; the top one is the account's.
      const balances = runningBalances(legs, 'EUR')
      const after = shown.map((r) => balances.get(r.transaction.id)!.value)
      expect(after[0]! - after[1]!).toBe(-1000)
      expect(after[1]).toBe(-300)
      expect(balances.get(tbilisi.id)).toEqual(stored)
      // The legs run exactly the other way round from the list.
      expect(legs.map((l) => l.id)).toEqual(shown.map((r) => r.transaction.id).reverse())
    } finally {
      await db.close()
    }
  })

  it('empty legs give an empty map', () => {
    expect(runningBalances([], 'EUR').size).toBe(0)
  })
})

describe('endOfDayBalances', () => {
  it('ends each day at the balance after its last leg', () => {
    const legs = [
      leg('a', 500000, 2, 'EUR', '2026-10-01'),
      leg('b', -30000, 2, 'EUR', '2026-10-02'),
      leg('c', -120000, 2, 'EUR', '2026-10-02'),
      leg('d', 1000, 2, 'EUR', '2026-10-04'),
    ]
    const ends = endOfDayBalances(legs, runningBalances(legs, 'EUR'))
    expect([...ends.entries()].map(([day, m]) => [day, m.value])).toEqual([
      ['2026-10-01', 500000],
      ['2026-10-02', 350000],
      ['2026-10-04', 351000],
    ])
    expect(endOfDayBalances([], new Map()).size).toBe(0)
  })
})
