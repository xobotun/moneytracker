import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { Database } from '@/db/Database'
import { ALL_MIGRATIONS, runMigrations } from '@/db/migrations'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import { ExchangeRatesRepository } from '@/db/repositories/ExchangeRatesRepository'
import { addDays, todayLocal } from '@/money/dates'
import type { ExchangeRateInput, RateProvider } from '@/money/providers'
import { RateService } from '@/money/rateService'
import { useRatesStore } from '../rates'

// Real repositories and service over an in-memory database; only the rate
// source is fake.
let applied: AppliedRatesRepository
let service: RateService
vi.mock('@/db/init', () => ({
  getAppliedRatesRepository: () => applied,
  getRateService: () => service,
}))

describe('rates store', () => {
  let db: Database
  let answers: ExchangeRateInput[]
  let library: ExchangeRatesRepository
  const today = todayLocal()

  beforeEach(async () => {
    setActivePinia(createPinia())
    db = new Database()
    await db.init()
    await runMigrations(db, ALL_MIGRATIONS)
    applied = new AppliedRatesRepository(db)
    library = new ExchangeRatesRepository(db)
    answers = []
    const source: RateProvider = { id: 'src', priority: 20, fetchDay: async () => answers }
    service = new RateService({
      exchangeRates: library,
      appliedRates: applied,
      providers: [source],
      today: () => today,
    })
  })

  afterEach(async () => {
    await db.close()
  })

  it("loads today's applied rates into the table", async () => {
    await applied.setManual(today, 'EUR', 'USD', 2)
    const store = useRatesStore()
    await store.load()
    expect(store.table.convert(10, 'EUR', 'USD')).toBe(20)
  })

  it('resolves the pairs it is asked for, then shows them', async () => {
    answers = [{ date: today, base_currency: 'EUR', provider: 'src', rates: { USD: 2 } }]
    const store = useRatesStore()
    await store.ensure([['USD', 'EUR']])
    expect(store.table.convert(10, 'USD', 'EUR')).toBe(5)
  })

  it('refreshes and reports the newest date', async () => {
    answers = [{ date: today, base_currency: 'EUR', provider: 'src', rates: { USD: 2 } }]
    expect(await useRatesStore().refresh()).toBe(today)
  })

  it('keeps showing the pairs it was asked for when a refresh crosses midnight', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(2026, 9, 25, 23, 50))
      const source: RateProvider = {
        id: 'src',
        priority: 20,
        fetchDay: async (date) => [
          { date, base_currency: 'EUR', provider: 'src', rates: { USD: 2 } },
        ],
      }
      service = new RateService({
        exchangeRates: library,
        appliedRates: applied,
        providers: [source],
        today: () => todayLocal(),
      })
      const store = useRatesStore()
      await store.ensure([['USD', 'EUR']])
      expect(store.table.convert(10, 'USD', 'EUR')).toBe(5)

      vi.setSystemTime(new Date(2026, 9, 26, 0, 10))
      await store.refresh()

      expect(store.table.convert(10, 'USD', 'EUR')).toBe(5)
      expect(await applied.find('2026-10-26', 'EUR', 'USD')).not.toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('refreshes at startup only when the rates are stale', async () => {
    const store = useRatesStore()
    const refresh = vi.spyOn(service, 'refresh')
    await store.refreshIfStale()
    expect(refresh).toHaveBeenCalledTimes(1)

    await library.save({ date: today, base_currency: 'EUR', provider: 'src', rates: { USD: 2 } })
    await store.refreshIfStale()
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  describe('without waiting on the network', () => {
    const eur = (provider: string, rates: Record<string, number>): ExchangeRateInput => ({
      date: today,
      base_currency: 'EUR',
      provider,
      rates,
    })
    let online: boolean
    let release: () => void
    let calls: number
    /** A source that answers only once released. */
    let slow: RateProvider
    /** A source that answers at once, or fails while `down`. */
    let fast: RateProvider & { down: boolean }

    beforeEach(() => {
      online = true
      calls = 0
      const gate = new Promise<void>((r) => (release = r))
      slow = {
        id: 'slow',
        priority: 20,
        fetchDay: async () => {
          calls++
          await gate
          return [eur('slow', { USD: 4, GBP: 0.5 })]
        },
      }
      fast = {
        id: 'fast',
        priority: 10,
        down: false,
        fetchDay: async () => {
          calls++
          if (fast.down) throw new TypeError('Failed to fetch')
          return [eur('fast', { USD: 2 })]
        },
      }
      useProviders([slow])
      vi.spyOn(console, 'warn').mockImplementation(() => {})
    })

    function useProviders(providers: RateProvider[]) {
      service = new RateService({
        exchangeRates: library,
        appliedRates: applied,
        providers,
        today: () => today,
        online: () => online,
      })
    }

    afterEach(() => {
      release()
      vi.restoreAllMocks()
    })

    /** Yesterday's applied rate: 1 USD = 0.5 EUR. */
    const storeYesterday = () =>
      applied.saveAuto({
        date: addDays(today, -1),
        x: 'USD',
        y: 'EUR',
        resolution: { rate: 0.5, provider: 'slow', via: null, referenceDate: addDays(today, -1) },
      })

    it('shows the stored rates at once, then today’s as they arrive', async () => {
      await storeYesterday()
      const store = useRatesStore()
      const ensuring = store.ensure([['USD', 'EUR']])
      await vi.waitFor(() => expect(store.table.convert(10, 'USD', 'EUR')).toBe(5))
      expect(calls).toBe(1)

      release()
      await ensuring
      expect(store.table.convert(10, 'USD', 'EUR')).toBe(2.5)
      expect((await applied.find(today, 'USD', 'EUR'))!.provider).toBe('slow')
    })

    it('shows each pair as soon as it resolves, not when all have', async () => {
      useProviders([fast, slow])
      const store = useRatesStore()
      const ensuring = store.ensure([
        ['USD', 'EUR'],
        ['GBP', 'EUR'],
      ])
      await vi.waitFor(() => expect(store.table.convert(10, 'USD', 'EUR')).toBe(5))
      expect(store.table.convert(10, 'GBP', 'EUR')).toBeNull()

      release()
      await ensuring
      expect(store.table.convert(10, 'GBP', 'EUR')).toBe(20)
    })

    it('shows the newest earlier rate while today has none, without storing it', async () => {
      useProviders([])
      const tenDaysAgo = addDays(today, -10)
      await applied.saveAuto({
        date: tenDaysAgo,
        x: 'EUR',
        y: 'USD',
        resolution: { rate: 2, provider: 'src', via: null, referenceDate: tenDaysAgo },
      })
      const store = useRatesStore()
      await store.ensure([
        ['USD', 'EUR'],
        ['MILES', 'EUR'],
      ])
      expect(store.table.convert(10, 'USD', 'EUR')).toBe(5)
      expect(store.table.convert(10, 'MILES', 'EUR')).toBeNull()
      expect((await applied.find(today, 'EUR', 'USD'))!.rate).toBeNull()
    })

    it('still shows the other pairs when one fails', async () => {
      useProviders([fast])
      const ensureOne = service.ensure.bind(service)
      vi.spyOn(service, 'ensure').mockImplementation((date, pairs) =>
        pairs[0]![0] === 'GBP' ? Promise.reject(new Error('disk full')) : ensureOne(date, pairs),
      )
      const store = useRatesStore()
      await expect(
        store.ensure([
          ['GBP', 'EUR'],
          ['USD', 'EUR'],
        ]),
      ).rejects.toThrow('disk full')
      expect(store.table.convert(10, 'USD', 'EUR')).toBe(5)
    })

    it('fetches nothing while offline: shows what is stored', async () => {
      online = false
      useProviders([fast])
      await storeYesterday()
      const refresh = vi.spyOn(service, 'refresh')
      const store = useRatesStore()
      expect(await store.refreshIfStale()).toBe(false)
      await store.ensure([['USD', 'EUR']])
      expect(refresh).not.toHaveBeenCalled()
      expect(calls).toBe(0)
      expect(store.table.convert(10, 'USD', 'EUR')).toBe(5)
    })

    it('tries the failed pairs again when the browser comes back online', async () => {
      // Not stale: the library has today's rates, only without USD.
      await library.save(eur('fast', { GBP: 0.5 }))
      fast.down = true
      useProviders([fast])
      const store = useRatesStore()
      await store.ensure([['USD', 'EUR']])
      await store.ensure([['USD', 'EUR']])
      expect(calls).toBe(1)
      expect(store.table.convert(10, 'USD', 'EUR')).toBeNull()

      fast.down = false
      const refresh = vi.spyOn(service, 'refresh')
      window.dispatchEvent(new Event('online'))
      await store.catchUp()
      expect(refresh).not.toHaveBeenCalled()
      expect(calls).toBe(2)
      expect(store.table.convert(10, 'USD', 'EUR')).toBe(5)
    })

    it('refreshes stale rates on coming back online, once, for the current store', async () => {
      fast.down = true
      useProviders([fast])
      await useRatesStore().ensure([['USD', 'EUR']])

      fast.down = false
      const refresh = vi.spyOn(service, 'refresh')
      const forget = vi.spyOn(service, 'forgetFailures')
      // Earlier pinias' stores must not answer too: one listener per page load.
      setActivePinia(createPinia())
      const current = useRatesStore()
      window.dispatchEvent(new Event('online'))
      window.dispatchEvent(new Event('online'))
      await current.catchUp()
      expect(forget).toHaveBeenCalledTimes(1)
      expect(refresh).toHaveBeenCalledTimes(1)
      expect(current.table.convert(10, 'USD', 'EUR')).toBe(5)
    })
  })
})
