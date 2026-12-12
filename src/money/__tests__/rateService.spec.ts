import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { Database } from '@/db/Database'
import { ALL_MIGRATIONS, runMigrations } from '@/db/migrations'
import { ExchangeRatesRepository } from '@/db/repositories/ExchangeRatesRepository'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import type { ExchangeRateInput, RateProvider } from '../providers'
import { RateService, RETRY_FAILED_FETCH_MS } from '../rateService'
import { createFawazahmed0 } from '../providers/fawazahmed0'

const TODAY = '2026-10-25'

interface FakeProvider extends RateProvider {
  calls: string[]
  /** What it publishes, by requested date; a function may throw. */
  answers: Record<string, ExchangeRateInput[]> | ((date: string) => ExchangeRateInput[])
}

function fake(id: string, priority: number): FakeProvider {
  const p: FakeProvider = {
    id,
    priority,
    calls: [],
    answers: {},
    async fetchDay(date) {
      p.calls.push(date)
      return typeof p.answers === 'function' ? p.answers(date) : (p.answers[date] ?? [])
    },
  }
  return p
}

const eur = (provider: string, date: string, rates: Record<string, number>): ExchangeRateInput => ({
  date,
  base_currency: 'EUR',
  provider,
  rates,
})

describe('RateService', () => {
  let db: Database
  let applied: AppliedRatesRepository
  let library: ExchangeRatesRepository
  let bank: FakeProvider
  let agg: FakeProvider
  let service: RateService

  beforeEach(async () => {
    db = new Database()
    await db.init()
    await runMigrations(db, ALL_MIGRATIONS)
    applied = new AppliedRatesRepository(db)
    library = new ExchangeRatesRepository(db)
    bank = fake('bank', 10)
    agg = fake('agg', 20)
    service = new RateService({
      exchangeRates: library,
      appliedRates: applied,
      providers: [bank, agg],
      today: () => TODAY,
      utcToday: () => TODAY,
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await db.close()
  })

  it('fetches, stores the reference rows, and applies the rate', async () => {
    agg.answers = { '2026-10-20': [eur('agg', '2026-10-20', { USD: 2 })] }
    expect(await service.ensure('2026-10-20', [['USD', 'EUR']])).toBe(1)
    expect(await applied.find('2026-10-20', 'EUR', 'USD')).toMatchObject({
      rate: 2,
      provider: 'agg',
      via: null,
      reference_date: '2026-10-20',
    })
    expect(await library.findRates('2026-10-20', 'EUR')).toHaveLength(1)
  })

  it('asks the higher level first and stops at the first that answers', async () => {
    bank.answers = { '2026-10-20': [eur('bank', '2026-10-20', { USD: 2.1 })] }
    agg.answers = { '2026-10-20': [eur('agg', '2026-10-20', { USD: 2 })] }
    await service.ensure('2026-10-20', [['EUR', 'USD']])
    expect((await applied.find('2026-10-20', 'EUR', 'USD'))!.provider).toBe('bank')
    expect(agg.calls).toEqual([])
  })

  it('fetches a provider day once per session, even for concurrent callers', async () => {
    agg.answers = { '2026-10-20': [eur('agg', '2026-10-20', { USD: 2, GBP: 0.9 })] }
    await Promise.all([
      service.ensure('2026-10-20', [['EUR', 'USD']]),
      service.ensure('2026-10-20', [
        ['EUR', 'GBP'],
        ['EUR', 'USD'],
      ]),
    ])
    expect(agg.calls).toEqual(['2026-10-20'])
    expect(bank.calls).toEqual(['2026-10-20'])
    await service.ensure('2026-10-20', [['EUR', 'CHF']])
    expect(agg.calls).toEqual(['2026-10-20'])
  })

  it('writes a NULL row when nothing resolves, and does not fetch again', async () => {
    expect(await service.ensure('2026-10-20', [['MILES', 'EUR']])).toBe(1)
    expect(await applied.find('2026-10-20', 'EUR', 'MILES')).toMatchObject({ rate: null })
    expect(await service.ensure('2026-10-20', [['MILES', 'EUR']])).toBe(0)
    expect(agg.calls).toHaveLength(1)
  })

  it('ensure survives a provider that throws', async () => {
    bank.answers = () => {
      throw new TypeError('Failed to fetch')
    }
    agg.answers = { '2026-10-20': [eur('agg', '2026-10-20', { USD: 2 })] }
    await expect(service.ensure('2026-10-20', [['EUR', 'USD']])).resolves.toBe(1)
    expect((await applied.find('2026-10-20', 'EUR', 'USD'))!.provider).toBe('agg')
  })

  it('ensure keeps a manual row', async () => {
    await applied.setManual('2026-10-20', 'EUR', 'USD', 1.5)
    agg.answers = { '2026-10-20': [eur('agg', '2026-10-20', { USD: 2 })] }
    expect(await service.ensure('2026-10-20', [['EUR', 'USD']])).toBe(0)
    expect((await applied.find('2026-10-20', 'EUR', 'USD'))!.rate).toBe(1.5)
    expect(agg.calls).toEqual([])
  })

  it('keeps a found rate when a later attempt finds nothing', async () => {
    agg.answers = { [TODAY]: [eur('agg', TODAY, { USD: 2 })] }
    await service.ensure(TODAY, [['EUR', 'USD']])
    await library.save({ ...eur('agg', TODAY, {}) })
    agg.answers = {}
    await service.refresh().catch(() => {})
    expect((await applied.find(TODAY, 'EUR', 'USD'))!.rate).toBe(2)
  })

  it('refresh replaces a lower level’s rate once a better level has one', async () => {
    agg.answers = { [TODAY]: [eur('agg', TODAY, { USD: 2 })] }
    await service.ensure(TODAY, [['EUR', 'USD']])
    expect((await applied.find(TODAY, 'EUR', 'USD'))!.provider).toBe('agg')

    bank.answers = { [TODAY]: [eur('bank', TODAY, { USD: 2.1 })] }
    expect(await service.refresh()).toEqual({ newest: TODAY })
    expect(await applied.find(TODAY, 'EUR', 'USD')).toMatchObject({ rate: 2.1, provider: 'bank' })
  })

  it('refresh rejects when no provider answers', async () => {
    const down = () => {
      throw new TypeError('Failed to fetch')
    }
    bank.answers = down
    agg.answers = down
    await expect(service.refresh()).rejects.toThrow()
  })

  it('refresh shares a fetch already in flight instead of asking again', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const slow = fake('slow', 10)
    slow.fetchDay = async (date) => {
      slow.calls.push(date)
      await gate
      return [eur('slow', TODAY, { USD: 2 })]
    }
    const svc = new RateService({
      exchangeRates: library,
      appliedRates: applied,
      providers: [slow],
      today: () => TODAY,
      utcToday: () => TODAY,
    })

    const ensuring = svc.ensure(TODAY, [['EUR', 'USD']])
    await vi.waitFor(() => expect(slow.calls).toHaveLength(1))
    const refreshing = svc.refresh()
    release()
    await Promise.all([ensuring, refreshing])

    expect(slow.calls).toEqual([TODAY])
  })

  it('downloads one file once for every date it serves (fawazahmed0’s latest: today and yesterday)', async () => {
    const urls: string[] = []
    const fetchFn = (async (url: RequestInfo | URL) => {
      urls.push(String(url))
      return new Response(JSON.stringify({ date: '2026-10-24', eur: { usd: 2 } }))
    }) as typeof fetch
    const svc = new RateService({
      exchangeRates: library,
      appliedRates: applied,
      providers: [createFawazahmed0(fetchFn)],
      today: () => TODAY,
      utcToday: () => TODAY,
    })
    await Promise.all([
      svc.ensure(TODAY, [['EUR', 'USD']]),
      svc.ensure('2026-10-24', [['EUR', 'USD']]),
    ])
    expect(urls).toHaveLength(1)
    expect(urls[0]).toContain('@latest/')
    expect((await applied.find(TODAY, 'EUR', 'USD'))!.rate).toBe(2)
  })

  it('does not download a past day again when the library holds that day’s publication', async () => {
    await library.save(eur('bank', '2026-10-20', { USD: 2.1 }))
    await library.save(eur('agg', '2026-10-20', { USD: 2 }))
    await service.ensure('2026-10-20', [['EUR', 'MILES']])
    expect(bank.calls).toEqual([])
    expect(agg.calls).toEqual([])
  })

  it('refresh downloads no settled day’s file the library holds in full, and still fetches the newest files', async () => {
    // Eight days of a pair no source has, the library full around them; the
    // bank published on a few days only, like a bank skipping weekends, and
    // its files of the settled days were read in an earlier session.
    for (let day = 17; day <= 25; day++) {
      const date = `2026-10-${day}`
      await library.save(eur('agg', date, { USD: 2 }))
      if ([17, 20, 23].includes(day)) await library.save(eur('bank', date, { USD: 2.1 }))
      await applied.saveAuto({ date, x: 'EUR', y: 'MILES', resolution: null })
    }
    await library.recordHeld('bank', '2026-10-17', '2026-10-23')
    await service.refresh()
    // Today's newest files, once; yesterday's bank file, which may still change
    // (the bank has nothing dated yesterday); no settled day's file.
    expect(bank.calls.sort()).toEqual(['2026-10-24', TODAY])
    expect(agg.calls).toEqual([TODAY])
  })

  it('RATES-08.10 refresh resolves again a non-final row older than 8 days from the library once it has a new publication of its window, without fetching its day', async () => {
    const old = '2026-09-01'
    agg.answers = { [old]: [eur('agg', old, { USD: 2 })] }
    await service.ensure(old, [['EUR', 'USD']])
    expect(await applied.find(old, 'EUR', 'USD')).toMatchObject({ rate: 2, provider: 'agg' })
    // A bank's older data arrives (a backfilled year, a newly added source).
    await library.save(eur('bank', old, { USD: 2.2 }))
    bank.calls.length = 0
    agg.calls.length = 0

    await service.refresh()
    expect(await applied.find(old, 'EUR', 'USD')).toMatchObject({ rate: 2.2, provider: 'bank' })
    expect(bank.calls).toEqual([TODAY])
    expect(agg.calls).toEqual([TODAY])
  })

  it('RATES-08.10 refresh leaves a final row and a manual row older than 8 days alone', async () => {
    const old = '2026-09-01'
    await library.save(eur('bank', old, { USD: 2.2 }))
    await service.ensure(old, [['EUR', 'USD']])
    await applied.setManual('2026-09-02', 'EUR', 'USD', 3)
    await library.save(eur('bank', '2026-09-02', { USD: 2.3 }))
    const before = await applied.find(old, 'EUR', 'USD')
    await service.refresh()
    expect(await applied.find(old, 'EUR', 'USD')).toEqual(before)
    expect(await applied.find('2026-09-02', 'EUR', 'USD')).toMatchObject({ rate: 3, provider: 'manual' })
  })

  it('RATES-04.12 asks again for a settled fallback day whose own file the library does not hold', async () => {
    await library.save(eur('bank', '2026-10-18', { USD: 2 }))
    await service.ensure('2026-10-20', [['EUR', 'USD']])
    expect((await applied.find('2026-10-20', 'EUR', 'USD'))!.reference_date).toBe('2026-10-18')

    bank.answers = { '2026-10-20': [eur('bank', '2026-10-20', { USD: 2.5 })] }
    // A later session: the first one remembers it already asked for that file.
    const later = new RateService({
      exchangeRates: library,
      appliedRates: applied,
      providers: [bank, agg],
      today: () => TODAY,
      utcToday: () => TODAY,
    })
    await later.ensure('2026-10-20', [['EUR', 'USD']])
    expect(await applied.find('2026-10-20', 'EUR', 'USD')).toMatchObject({
      rate: 2.5,
      reference_date: '2026-10-20',
    })
  })

  it('RATES-04.12 keeps a settled fallback day whose own file was read, and never downloads that file again', async () => {
    await library.save(eur('bank', '2026-10-18', { USD: 2 }))
    // The bank published nothing on the 20th: its file repeats the 18th's publication.
    bank.answers = { '2026-10-20': [eur('bank', '2026-10-18', { USD: 2 })] }
    await service.ensure('2026-10-20', [['EUR', 'USD']])
    expect((await applied.find('2026-10-20', 'EUR', 'USD'))!.reference_date).toBe('2026-10-18')

    bank.answers = { '2026-10-20': [eur('bank', '2026-10-20', { USD: 2.5 })] }
    // A later session, which has not asked for any file yet.
    const later = new RateService({
      exchangeRates: library,
      appliedRates: applied,
      providers: [bank, agg],
      today: () => TODAY,
      utcToday: () => TODAY,
    })
    await later.ensure('2026-10-20', [['EUR', 'USD']])
    expect(await applied.find('2026-10-20', 'EUR', 'USD')).toMatchObject({
      rate: 2,
      reference_date: '2026-10-18',
    })
    expect(bank.calls.filter((d) => d === '2026-10-20')).toHaveLength(1)
  })

  it('RATES-04.9 refresh does not fetch yesterday’s file when the newest file shows the bank skipped yesterday', async () => {
    // The bank's last publication is Friday 23 Oct; today is Sunday 25 Oct.
    const friday = [eur('bank', '2026-10-23', { USD: 2 })]
    bank.answers = { '2026-10-24': friday }
    await service.ensure('2026-10-24', [['EUR', 'USD']])
    expect((await applied.find('2026-10-24', 'EUR', 'USD'))!.reference_date).toBe('2026-10-23')

    bank.answers = { [TODAY]: friday }
    bank.calls.length = 0
    await service.refresh()
    expect(bank.calls).toEqual([TODAY])
  })

  it('RATES-04.9 refresh still fetches yesterday’s file when the newest file’s publication is dated after yesterday', async () => {
    await library.save(eur('bank', '2026-10-23', { USD: 2 }))
    await service.ensure('2026-10-24', [['EUR', 'USD']])
    bank.answers = {
      [TODAY]: [eur('bank', TODAY, { USD: 2.3 })],
      '2026-10-24': [eur('bank', '2026-10-24', { USD: 2.2 })],
    }
    bank.calls.length = 0
    await service.refresh()
    expect(bank.calls.sort()).toEqual(['2026-10-24', TODAY])
    expect(await applied.find('2026-10-24', 'EUR', 'USD')).toMatchObject({ rate: 2.2 })
  })

  it('refresh fetches yesterday’s file to replace an older rate', async () => {
    await library.save(eur('bank', '2026-10-23', { USD: 2 }))
    await service.ensure('2026-10-24', [['EUR', 'USD']])
    expect((await applied.find('2026-10-24', 'EUR', 'USD'))!.reference_date).toBe('2026-10-23')

    bank.answers = { '2026-10-24': [eur('bank', '2026-10-24', { USD: 2.2 })] }
    await service.refresh().catch(() => {})
    expect(await applied.find('2026-10-24', 'EUR', 'USD')).toMatchObject({
      rate: 2.2,
      reference_date: '2026-10-24',
    })
  })

  describe('offline and on a flaky connection', () => {
    let online: boolean
    let clock: number
    let svc: RateService
    const down = () => {
      throw new TypeError('Failed to fetch')
    }

    beforeEach(() => {
      online = true
      clock = 0
      svc = new RateService({
        exchangeRates: library,
        appliedRates: applied,
        providers: [bank, agg],
        today: () => TODAY,
        utcToday: () => TODAY,
        online: () => online,
        now: () => clock,
      })
    })

    it('RATES-08.9 refresh asks again for a settled day whose download failed', async () => {
      bank.answers = down
      agg.answers = down
      await svc.ensure('2026-10-20', [['EUR', 'USD']])
      expect((await applied.find('2026-10-20', 'EUR', 'USD'))!.rate).toBeNull()

      bank.answers = { '2026-10-20': [eur('bank', '2026-10-20', { USD: 2 })] }
      agg.answers = {}
      clock += RETRY_FAILED_FETCH_MS
      await svc.refresh()
      expect(await applied.find('2026-10-20', 'EUR', 'USD')).toMatchObject({ rate: 2 })
    })

    it('RATES-08.9 a restarted app still asks again for a gap written while offline', async () => {
      online = false
      await svc.ensure('2026-10-20', [['EUR', 'USD']])
      expect((await applied.find('2026-10-20', 'EUR', 'USD'))!.rate).toBeNull()

      bank.answers = { '2026-10-20': [eur('bank', '2026-10-20', { USD: 2 })] }
      const restarted = new RateService({
        exchangeRates: library,
        appliedRates: applied,
        providers: [bank, agg],
        today: () => TODAY,
        utcToday: () => TODAY,
      })
      await restarted.refresh()
      expect(await applied.find('2026-10-20', 'EUR', 'USD')).toMatchObject({ rate: 2 })
    })

    it('RATES-08.9 refresh does not download again a settled day’s files read once, though they had nothing for the pair', async () => {
      // Neither source published on the 20th: each file repeats the 19th's publication.
      bank.answers = { '2026-10-20': [eur('bank', '2026-10-19', { GBP: 1 })] }
      agg.answers = { '2026-10-20': [eur('agg', '2026-10-19', { GBP: 1 })] }
      await svc.ensure('2026-10-20', [['EUR', 'USD']])
      expect((await applied.find('2026-10-20', 'EUR', 'USD'))!.rate).toBeNull()
      bank.calls.length = 0
      agg.calls.length = 0
      await svc.refresh()
      expect(bank.calls).toEqual([TODAY])
      expect(agg.calls).toEqual([TODAY])
    })

    it('RATES-08.7 a run that may download does not join the library-only run in flight for the same pair', async () => {
      // An older day's gap, with a new publication of its window: refresh resolves it from the library alone.
      const old = '2026-10-01'
      await library.save(eur('bank', '2026-09-30', { GBP: 1 }))
      await library.save(eur('agg', '2026-09-30', { GBP: 1 }))
      await applied.saveAuto({ date: old, x: 'EUR', y: 'USD', resolution: null })
      bank.answers = { [old]: [eur('bank', old, { USD: 2 })] }

      // Hold refresh's library-only run of the older day inside its first read.
      let release!: () => void
      const gate = new Promise<void>((resolve) => (release = resolve))
      const find = applied.find.bind(applied)
      let held = false
      vi.spyOn(applied, 'find').mockImplementation(async (...args) => {
        if (args[0] === old && !held) {
          held = true
          await gate
        }
        return find(...args)
      })
      bank.calls.length = 0
      const refreshing = svc.refresh()
      await vi.waitFor(() => expect(held).toBe(true))
      const ensuring = svc.ensure(old, [['EUR', 'USD']])
      release()
      await Promise.all([refreshing, ensuring])

      expect(bank.calls).toContain(old)
      expect(await applied.find(old, 'EUR', 'USD')).toMatchObject({ rate: 2 })
    })

    it('fetches nothing while offline: resolves from the library alone', async () => {
      online = false
      await library.save(eur('agg', '2026-10-23', { USD: 2 }))
      expect(await svc.ensure(TODAY, [['EUR', 'USD']])).toBe(1)
      expect(await applied.find(TODAY, 'EUR', 'USD')).toMatchObject({
        rate: 2,
        reference_date: '2026-10-23',
      })
      await expect(svc.refresh()).rejects.toThrow(/offline/)
      expect([...bank.calls, ...agg.calls]).toEqual([])

      // Nothing was remembered as missing: back online, it asks.
      online = true
      await svc.ensure(TODAY, [['EUR', 'USD']])
      expect(agg.calls).toEqual([TODAY])
    })

    it('remembers a failed download for a few minutes, not for the session', async () => {
      agg.answers = down
      await svc.ensure(TODAY, [['EUR', 'USD']])
      await svc.ensure(TODAY, [['EUR', 'USD']])
      expect(agg.calls).toHaveLength(1)

      clock += RETRY_FAILED_FETCH_MS
      agg.answers = { [TODAY]: [eur('agg', TODAY, { USD: 2 })] }
      await svc.ensure(TODAY, [['EUR', 'USD']])
      expect(agg.calls).toHaveLength(2)
      expect((await applied.find(TODAY, 'EUR', 'USD'))!.rate).toBe(2)
    })

    it('forgets the failed downloads when asked to (the browser came online)', async () => {
      agg.answers = down
      await svc.ensure(TODAY, [['EUR', 'USD']])
      svc.forgetFailures()
      await svc.ensure(TODAY, [['EUR', 'USD']])
      expect(agg.calls).toHaveLength(2)
    })

    it('remembers a clean "nothing there" for the session', async () => {
      await svc.ensure(TODAY, [['EUR', 'MILES']])
      clock += 60 * 60_000
      svc.forgetFailures()
      await svc.ensure(TODAY, [['EUR', 'MILES']])
      expect(agg.calls).toHaveLength(1)
    })
  })

  describe('ensureMany', () => {
    interface YearProvider extends FakeProvider {
      yearCalls: number[]
      failYear: boolean
      /** Publication days of 2025 and 2024. */
      published: string[]
    }
    let yb: YearProvider
    let svc: RateService
    const pub = (date: string) => eur('bank', date, { USD: 1 + Number(date.slice(-2)) / 100 })

    function build(online: () => boolean = () => true) {
      yb = Object.assign(fake('bank', 10), {
        yearCalls: [] as number[],
        failYear: false,
        published: ['2025-03-03', '2025-03-07', '2025-03-10', '2025-01-01', '2024-12-30'],
        async fetchYear(year: number) {
          yb.yearCalls.push(year)
          if (yb.failYear) throw new Error('down')
          return yb.published
            .filter((d) => d.startsWith(String(year)))
            .sort()
            .map(pub)
        },
      }) as YearProvider
      svc = new RateService({
        exchangeRates: library,
        appliedRates: applied,
        providers: [yb],
        today: () => TODAY,
        utcToday: () => TODAY,
        online,
      })
    }

    it('fills many days from one year file', async () => {
      build()
      expect(
        await svc.ensureMany(['2025-03-03', '2025-03-08', '2025-03-09'], [['EUR', 'USD']]),
      ).toBe(3)
      expect(yb.yearCalls).toEqual([2025])
      expect(yb.calls).toEqual([])
      expect(await applied.find('2025-03-08', 'EUR', 'USD')).toMatchObject({
        reference_date: '2025-03-07',
      })
    })

    it('loads the year before for a day in the first week of January', async () => {
      build()
      await svc.ensureMany(['2025-01-02'], [['EUR', 'USD']])
      expect([...yb.yearCalls].sort()).toEqual([2024, 2025])
      expect(await applied.find('2025-01-02', 'EUR', 'USD')).toMatchObject({
        reference_date: '2025-01-01',
      })
    })

    it('downloads a year file once per session', async () => {
      build()
      await svc.ensureMany(['2025-03-03'], [['EUR', 'USD']])
      await svc.ensureMany(['2025-03-07'], [['EUR', 'USD']])
      expect(yb.yearCalls).toEqual([2025])
    })

    it('still asks for a day file after the year file ends', async () => {
      build()
      // 2025-03-12 is past the year file's newest publication (03-10).
      await svc.ensureMany(['2025-03-12'], [['EUR', 'USD']])
      expect(yb.calls).toEqual(['2025-03-12'])
    })

    it('falls back to day files when a year file fails', async () => {
      build()
      yb.failYear = true
      yb.answers = { '2025-03-03': [pub('2025-03-03')] }
      await svc.ensureMany(['2025-03-03'], [['EUR', 'USD']])
      expect(yb.calls).toEqual(['2025-03-03'])
      expect((await applied.find('2025-03-03', 'EUR', 'USD'))!.rate).toBeCloseTo(1.03)
    })

    it('fetches nothing offline', async () => {
      build(() => false)
      await svc.ensureMany(['2025-03-03'], [['EUR', 'USD']])
      expect(yb.yearCalls).toEqual([])
      expect(yb.calls).toEqual([])
    })
  })

  it('is stale without rates newer than yesterday', async () => {
    expect(await service.isStale()).toBe(true)
    await library.save(eur('agg', '2026-10-23', { USD: 2 }))
    expect(await service.isStale()).toBe(true)
    await library.save(eur('agg', '2026-10-24', { USD: 2 }))
    expect(await service.isStale()).toBe(false)
  })
})
