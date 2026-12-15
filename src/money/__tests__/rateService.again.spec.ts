import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Database } from '@/db/Database'
import { ALL_MIGRATIONS, runMigrations } from '@/db/migrations'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import { ExchangeRatesRepository } from '@/db/repositories/ExchangeRatesRepository'
import type { ExchangeRateInput, RateProvider } from '../providers'
import { RateService, RETRY_FAILED_FETCH_MS } from '../rateService'

// A new visit to a day (RATES-08.12) through the real RateService and database: a day's file
// that was not published at the first ask is downloaded again, with invented rates.

const PAIR = [['EUR', 'USD']] as const
const DAY = '2026-10-22'
const BEFORE = '2026-10-21'
const eur = (date: string, usd: number): ExchangeRateInput => ({
  date,
  base_currency: 'EUR',
  provider: 'bank',
  rates: { USD: usd },
})

let db: Database
let applied: AppliedRatesRepository
let published: boolean
let clock: number
let utcToday: string
let calls: string[]
let service: RateService

beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  db = new Database()
  await db.init()
  await runMigrations(db, ALL_MIGRATIONS)
  applied = new AppliedRatesRepository(db)
  published = false
  clock = 1_000_000
  utcToday = '2026-10-23'
  calls = []
  const bank: RateProvider = {
    id: 'bank',
    priority: 10,
    async fetchDay(date) {
      calls.push(date)
      if (date === BEFORE) return [eur(BEFORE, 1.1)]
      if (date === DAY && published) return [eur(DAY, 1.2)]
      return []
    },
  }
  service = new RateService({
    exchangeRates: new ExchangeRatesRepository(db),
    appliedRates: applied,
    providers: [bank],
    today: () => '2026-10-25',
    utcToday: () => utcToday,
    online: () => true,
    now: () => clock,
  })
  await service.ensure(BEFORE, PAIR)
  // 22 Oct is not published yet at the first ask: it takes the 21 Oct rate.
  await service.ensure(DAY, PAIR)
})

afterEach(async () => {
  vi.restoreAllMocks()
  await db.close()
})

const referenceOfDay = async () => (await applied.find(DAY, 'EUR', 'USD'))?.reference_date

// Not tested, as both are guards for states the shipped callers do not produce: `known.done` in
// `fetchOnce` (a running fetch is shared whatever the clock says) and `state.seen.has` in
// `useDayRates.resetPairs` (a pair never asked has nothing to forget).
describe('RATES-08.12 ensure again', () => {
  it('RATES-08.12 downloads a day’s file again once published, after the retry window', async () => {
    expect(await referenceOfDay()).toBe(BEFORE)
    const asked = calls.length
    published = true
    clock += RETRY_FAILED_FETCH_MS
    expect(await service.ensure(DAY, PAIR, { again: true })).toBe(1)
    expect(calls.length).toBe(asked + 1)
    expect(await referenceOfDay()).toBe(DAY)
  })

  it('RATES-08.12 a plain ask still takes the session’s answer', async () => {
    published = true
    clock += RETRY_FAILED_FETCH_MS * 10
    expect(await service.ensure(DAY, PAIR)).toBe(0)
    expect(await referenceOfDay()).toBe(BEFORE)
  })

  it('RATES-08.12 asks a file again at most once per retry window', async () => {
    const asked = calls.length
    clock += RETRY_FAILED_FETCH_MS
    await service.ensure(DAY, PAIR, { again: true })
    await service.ensure(DAY, PAIR, { again: true })
    clock += RETRY_FAILED_FETCH_MS - 1
    await service.ensure(DAY, PAIR, { again: true })
    expect(calls.length).toBe(asked + 1)
    clock += 1
    await service.ensure(DAY, PAIR, { again: true })
    expect(calls.length).toBe(asked + 2)
  })

  it('RATES-08.12 a re-ask never joins a plain ask of the same pair that is still running', async () => {
    published = true
    clock += RETRY_FAILED_FETCH_MS
    // The plain ask waits at its first read of the stored rate.
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const find = applied.find.bind(applied)
    vi.spyOn(applied, 'find').mockImplementationOnce(async (...args) => {
      await gate
      return find(...args)
    })
    const plain = service.ensure(DAY, PAIR)
    const again = service.ensure(DAY, PAIR, { again: true })
    release()
    const [, written] = await Promise.all([plain, again])
    expect(written).toBe(1)
    expect(await referenceOfDay()).toBe(DAY)
  })

  it('RATES-08.12 keeps the session’s answer for a day that has settled', async () => {
    // Two full UTC days past 22 Oct: its file is final, whatever was not published at the first ask.
    utcToday = '2026-10-24'
    published = true
    clock += RETRY_FAILED_FETCH_MS * 10
    const asked = calls.length
    expect(await service.ensure(DAY, PAIR, { again: true })).toBe(0)
    expect(calls.length).toBe(asked)
    expect(await referenceOfDay()).toBe(BEFORE)
  })
})
