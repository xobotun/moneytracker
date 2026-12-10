import { describe, it, expect } from 'vitest'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { TransactionsRepository, type AccountLeg } from '@/db/repositories/TransactionsRepository'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import { BalanceCorrectionsRepository } from '@/db/repositories/BalanceCorrectionsRepository'
import { recalculateBalances } from '@/db/balances'
import { moneyAmount } from '@/db/MoneyAmount'
import { localMoment } from '@/db/LocalMoment'
import { primeIcon } from '@/icons/sets'
import type { UUID } from '@/db/uuid'
import { balanceBefore, endOfDayBalances, runningBalances, walkBalances } from '../runningBalance'

const leg = (
  id: string,
  value: number,
  scale: number,
  currency = 'EUR',
  day = '2026-10-01',
  time = '12:00',
): AccountLeg => ({
  id: id as UUID,
  day,
  at: `${day}T${time}:00.000+01:00`,
  value,
  scale,
  currency,
  correction: false,
})

/** A balance correction entry: the account holds `value` at `scale` from here on. */
const set = (
  id: string,
  value: number,
  scale: number,
  day = '2026-10-01',
  time = '12:00',
  currency = 'EUR',
): AccountLeg => ({ ...leg(id, value, scale, currency, day, time), correction: true })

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

  it('TZ-05.3 TZ-05.5 follows the list’s day-first order when moments cross midnight across zones', async () => {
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

describe('walkBalances with corrections', () => {
  it('ACCT-10.5 sets the balance at a correction and adds the legs after it', () => {
    const { after, before } = walkBalances(
      [leg('a', 15000, 2), set('c', 12379, 2), leg('b', -379, 2)],
      'EUR',
    )
    expect([...after.values()].map(decimal)).toEqual(['150.00', '123.79', '120.00'])
    // What the correction's difference is worked out from: 123.79 − 150.00.
    expect(before).toEqual(new Map([['c', { value: 15000, scale: 2, currency: 'EUR' }]]))
  })

  it('starts again at the correction’s own scale, as the cache does', () => {
    const { after } = walkBalances([leg('a', 1, 8), set('c', 15, 1), leg('b', 1, 3)], 'EUR')
    expect(after.get('c' as UUID)).toEqual({ value: 15, scale: 1, currency: 'EUR' })
    expect(after.get('b' as UUID)).toEqual({ value: 1501, scale: 3, currency: 'EUR' })
  })

  it('skips a correction in another currency', () => {
    const { after } = walkBalances([leg('a', 500, 2), set('c', 1, 2, '2026-10-02', '12:00', 'USD')], 'EUR')
    expect(after.get('c' as UUID)).toEqual({ value: 500, scale: 2, currency: 'EUR' })
  })
})

describe('balanceBefore', () => {
  const legs = [
    leg('a', 15000, 2, 'EUR', '2026-10-01', '09:00'),
    leg('b', -1000, 2, 'EUR', '2026-10-02', '12:00'),
    set('0193c', 12000, 2, '2026-10-02', '12:00'),
    leg('d', -500, 2, 'EUR', '2026-10-03', '09:00'),
  ]
  const at = (day: string, time: string) => `${day}T${time}:00.000+01:00`

  it('ACCT-07.8 TZ-05.4 counts every row before the moment, and the legs at the same moment', () => {
    expect(balanceBefore(legs, 'EUR', { at: at('2026-10-01', '08:00'), id: null }).value).toBe(0)
    expect(balanceBefore(legs, 'EUR', { at: at('2026-10-01', '10:00'), id: null }).value).toBe(
      15000,
    )
    // A new correction at 12:00 on the 2nd comes after the leg and the correction there.
    expect(balanceBefore(legs, 'EUR', { at: at('2026-10-02', '12:00'), id: null }).value).toBe(
      12000,
    )
    expect(balanceBefore(legs, 'EUR', { at: at('2026-10-05', '12:00'), id: null }).value).toBe(
      11500,
    )
  })

  it('ACCT-10.4 leaves out a saved correction itself and what comes after it', () => {
    expect(balanceBefore(legs, 'EUR', { at: at('2026-10-02', '12:00'), id: '0193c' as UUID })).toEqual(
      { value: 14000, scale: 2, currency: 'EUR' },
    )
    // A saved correction with a smaller id at the same moment comes before the other one.
    expect(
      balanceBefore(legs, 'EUR', { at: at('2026-10-02', '12:00'), id: '0193a' as UUID }).value,
    ).toBe(14000)
    expect(
      balanceBefore(legs, 'EUR', { at: at('2026-10-02', '12:00'), id: '0193f' as UUID }).value,
    ).toBe(12000)
  })

  it('leaves a saved correction out when the dialog moves it to a later moment', () => {
    // Moved from 12:00 on the 2nd to the 4th: the leg on the 3rd counts, the correction itself not.
    expect(
      balanceBefore(legs, 'EUR', { at: at('2026-10-04', '12:00'), id: '0193c' as UUID }).value,
    ).toBe(13500)
  })

  it('compares instants, never offset-bearing text', () => {
    // 12:00+01:00 is 15:00+04:00: the same moment, so the leg there counts.
    expect(
      balanceBefore(legs, 'EUR', { at: '2026-10-02T15:00:00.000+04:00', id: null }).value,
    ).toBe(12000)
    // 11:30+01:00 is earlier: neither the leg nor the correction at 12:00 count.
    expect(
      balanceBefore(legs, 'EUR', { at: '2026-10-02T14:30:00.000+04:00', id: null }).value,
    ).toBe(15000)
  })
})

describe('the cache and the walk agree', () => {
  it('ACCT-10.2 ACCT-10.8 ACCT-13.4 TZ-10.2 after the newest entry, and before each correction, through edits and deletes', async () => {
    const db = await newMigratedDb()
    try {
      const accounts = new AccountsRepository(db)
      const repo = new TransactionsRepository(db)
      const corrections = new BalanceCorrectionsRepository(db)
      const account = await accounts.create({
        name: 'Cash',
        balance: moneyAmount(0, 2, 'EUR'),
        tags: [],
        colour: '#336699',
        icon: primeIcon('wallet'),
        grouping_id: null,
      })
      const category = (await new TagsRepository(db).create({ kind: 'category', name: 'Misc' })).id
      const move = (at: string, zone: string, cents: number) => {
        const amount = moneyAmount(Math.abs(cents), 2, 'EUR')
        return repo.create({
          account_id__from: cents < 0 ? account.id : null,
          account_id__to: cents < 0 ? null : account.id,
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
      const correct = (at: string, zone: string, cents: number) =>
        corrections.create({
          account_id: account.id,
          balance: moneyAmount(cents, 2, 'EUR'),
          corrected_at: localMoment(at, zone),
        })

      async function agree() {
        const stored = (await accounts.findById(account.id))!.balance
        const legs = await repo.accountLegs(account.id)
        const { after, before } = walkBalances(legs, 'EUR')
        expect(after.get(legs[legs.length - 1]!.id)).toEqual(stored)
        for (const l of legs.filter((x) => x.correction)) {
          expect(balanceBefore(legs, 'EUR', { at: l.at, id: l.id })).toEqual(before.get(l.id))
        }
      }

      await move('2026-11-01T09:00:00.000+01:00', 'Europe/Berlin', 15000)
      const mid = await correct('2026-11-10T20:00:00.000+01:00', 'Europe/Berlin', 12379)
      await move('2026-11-11T09:00:00.000+01:00', 'Europe/Berlin', -379)
      await agree()
      // A leg at the very moment of a later correction counts before it.
      await move('2026-11-20T12:00:00.000+01:00', 'Europe/Berlin', -1000)
      await correct('2026-11-20T15:00:00.000+04:00', 'Asia/Tbilisi', 5000)
      await agree()
      // Tbilisi 01:00 on the 27th is Berlin 22:00 on the 26th: a later day, after a correction
      // at 23:00 on the 26th in Berlin.
      await correct('2026-11-26T23:00:00.000+01:00', 'Europe/Berlin', 7000)
      await move('2026-11-27T01:00:00.000+04:00', 'Asia/Tbilisi', -100)
      await agree()
      expect((await accounts.findById(account.id))!.balance.value).toBe(6900)
      // History inserted before the first correction changes nothing after it.
      await move('2025-01-01T09:00:00.000+01:00', 'Europe/Berlin', 99900)
      await agree()
      expect((await accounts.findById(account.id))!.balance.value).toBe(6900)
      await corrections.softDelete(mid.id)
      await agree()
    } finally {
      await db.close()
    }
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
