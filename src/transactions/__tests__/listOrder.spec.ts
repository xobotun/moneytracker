import { describe, expect, it } from 'vitest'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import { TransactionsRepository } from '@/db/repositories/TransactionsRepository'
import type { LocalMoment } from '@/db/LocalMoment'
import { primeIcon } from '@/icons/sets'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { compareInListOrder } from '../listOrder'

describe('compareInListOrder', () => {
  // A list held in memory (a budget's rows) lists a day's transactions as the Transactions page does.
  it('TZ-05.1 TZ-05.2 TZ-05.4 TZ-13.4 sorts rows exactly as listPage returns them, in both orders', async () => {
    const db = await newMigratedDb()
    try {
      const repo = new TransactionsRepository(db)
      const card = (
        await new AccountsRepository(db).create({
          name: 'Card',
          balance: moneyAmount(0, 2, 'EUR'),
          tags: [],
          colour: '#336699',
          icon: primeIcon('wallet'),
          grouping_id: null,
        })
      ).id
      const food = (await new TagsRepository(db).create({ kind: 'category', name: 'Food' })).id
      const eur = moneyAmount(500, 2, 'EUR')
      const at = (local: string, zone = 'Europe/Berlin') => localMoment(local, zone)
      const add = (transaction_at: LocalMoment, date_override: LocalMoment | null = null) =>
        repo.create({
          account_id__from: card,
          account_id__to: null,
          amount__from: eur,
          amount__to: eur,
          transaction_at,
          date_override,
          tags: [],
          categories: [{ category_id: food, amount__from: eur, amount__to: eur }],
          location_lat: null,
          location_lon: null,
          location_id: null,
        })

      // One wall day, written out of order: the morning row after the evening one.
      await add(at('2026-11-12T20:15:00.000+01:00'))
      await add(at('2026-11-12T08:15:00.000+01:00'))
      await add(at('2026-11-12T12:30:00.000+01:00'))
      // Tbilisi's 10:00 is Berlin's 07:00: the wall clock says later, the instant earlier.
      await add(at('2026-11-12T10:00:00.000+04:00', 'Asia/Tbilisi'))
      // Two at one instant: the id breaks the tie.
      await add(at('2026-11-12T15:00:00.000+01:00'))
      await add(at('2026-11-12T15:00:00.000+01:00'))
      // Tbilisi's 01:00 on the 12th is 21:00Z on the 11th: the wall day is later, the instant earlier
      // than the Berlin 23:30 of the 11th below. Only the day key puts it on top.
      await add(at('2026-11-12T01:00:00.000+04:00', 'Asia/Tbilisi'))
      // Another day, and rows a date override moves to another day or time.
      await add(at('2026-11-11T23:30:00.000+01:00'))
      await add(at('2026-11-10T09:00:00.000+01:00'), at('2026-11-12T13:00:00.000+01:00'))
      await add(at('2026-11-12T09:00:00.000+01:00'), at('2026-11-11T09:00:00.000+01:00'))

      const all = await repo.list()
      expect(all).toHaveLength(10)
      for (const order of ['transaction_at', 'effective'] as const) {
        const page = await repo.listPage({ filter: {}, order, limit: 100 })
        const listed = page.map((row) => row.transaction.id)
        // From the reverse of the repository's order, so the sort has the work to do.
        const sorted = [...all]
          .reverse()
          .sort((a, b) => compareInListOrder(a, b, order))
          .map((t) => t.id)
        expect(sorted, order).toEqual(listed)
      }
    } finally {
      await db.close()
    }
  })
})
