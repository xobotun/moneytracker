import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { Database } from '@/db/Database'
import { ALL_MIGRATIONS, runMigrations } from '@/db/migrations'
import { ExchangeRatesRepository } from '@/db/repositories/ExchangeRatesRepository'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import { dayIn } from '@/test-utils/zones'
import { addDays } from '../dates'
import type { RateProvider } from '../providers'
import { LATEST_FILE } from '../providers/rateFile'
import { RateService } from '../rateService'

// Whole sequences over a real database, as the app runs them: each app start is a new
// RateService over the same database, with the start-up refresh and the list's asks, while
// the device's day moves on. Each source is a rates-repo provider: a file for every day,
// repeating the newest publication on or before it, and `lag` days before a day's
// publication reaches the repo (1: the ECB's rates of a day are there the next morning).

interface Source extends RateProvider {
  /** The files downloaded, in order: a day, or `latest@<device day>`. */
  files: string[]
  down: boolean
  /**
   * The `last_date` of its meta.json, the repo's last run for it: no day file after it
   * exists (404), and `latest` holds the newest publication up to it. null: no limit.
   */
  lastDate: string | null
  /** Whether its meta.json cannot be read (the request fails). */
  metaDown: boolean
  /** How many times its meta.json was read. */
  metaReads: number
}

type Publish = (day: string) => Record<string, number> | null

function source(
  id: string,
  priority: number,
  base: string,
  published: Publish,
  { lag = 0, latestFrom = 0 } = {},
): Source {
  const fileFor = (date: string, today: string) =>
    date >= addDays(today, -latestFrom) ? LATEST_FILE : date
  const s: Source = {
    id,
    priority,
    files: [],
    down: false,
    lastDate: null,
    metaDown: false,
    metaReads: 0,
    fileFor,
    async fetchDay(date, today) {
      const file = fileFor(date, today)
      s.files.push(file === LATEST_FILE ? `latest@${today}` : file)
      if (s.down) throw new TypeError('Failed to fetch')
      if (s.lastDate !== null && file !== LATEST_FILE && date > s.lastDate) return []
      let newest = addDays(today, -lag)
      if (s.lastDate !== null && s.lastDate < newest) newest = s.lastDate
      let day = file === LATEST_FILE || date > newest ? newest : date
      for (let i = 0; i < 10; i++, day = addDays(day, -1)) {
        const rates = published(day)
        if (rates) return [{ date: day, base_currency: base, provider: id, rates }]
      }
      return []
    },
    async fetchLastDate() {
      s.metaReads++
      if (s.metaDown) throw new TypeError('Failed to fetch')
      return s.lastDate
    },
  }
  return s
}

const weekday = (day: string) => ![0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay())
/** A different rate every day: 2026-10-21 → 2.021. */
const rate = (day: string) => 1 + Number(day.slice(5, 7)) / 10 + Number(day.slice(8)) / 1000
const PAIR = [['EUR', 'USD']] as const
const datedFiles = (s: Source) => s.files.filter((f) => !f.startsWith('latest')).sort()

describe('RateService over whole sequences', () => {
  let db: Database
  let applied: AppliedRatesRepository
  let library: ExchangeRatesRepository
  let today: string
  /** The current UTC date when it is not the device's `today` (a device far ahead of UTC). */
  let utcDay: string | null
  let online: boolean

  async function openDatabase(): Promise<void> {
    db = new Database()
    await db.init()
    await runMigrations(db, ALL_MIGRATIONS)
    applied = new AppliedRatesRepository(db)
    library = new ExchangeRatesRepository(db)
  }

  /** An app start: a new service over the same database. */
  const start = (providers: readonly RateProvider[]) =>
    new RateService({
      exchangeRates: library,
      appliedRates: applied,
      providers,
      today: () => today,
      utcToday: () => utcDay ?? today,
      online: () => online,
    })

  /** What `main.ts` runs at start: a refresh when online and the rates are stale. */
  async function startUp(app: RateService): Promise<void> {
    if (app.isOnline() && (await app.isStale())) await app.refresh()
  }

  const rowOf = async (day: string) => {
    const row = await applied.find(day, 'EUR', 'USD')
    return row && { rate: row.rate, provider: row.provider, reference_date: row.reference_date }
  }

  beforeEach(async () => {
    online = true
    utcDay = null
    await openDatabase()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await db.close()
  })

  it('RATES-04.12 RATES-08.9 an offline span: the start-up refresh gives each day its own rate, and each day file is downloaded once', async () => {
    const ecb = source('ecb', 10, 'EUR', (d) => (weekday(d) ? { USD: rate(d) } : null), { lag: 1 })
    const agg = source('agg', 20, 'EUR', () => ({ USD: 9 }), { latestFrom: 1 })
    const providers = [ecb, agg]
    // Saturday 10 Oct, online: a transaction of the day takes Friday's rate.
    today = '2026-10-10'
    await start(providers).ensure(today, PAIR)
    // Offline from Sunday 11 to Thursday 15 Oct, a transaction a day: Friday's rate again.
    online = false
    const span = ['2026-10-11', '2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15']
    for (const day of span) {
      today = day
      await start(providers).ensure(day, PAIR)
      expect(await rowOf(day)).toMatchObject({ reference_date: '2026-10-09' })
    }
    // Friday 16 Oct, online: the start-up refresh, then the list shows the days.
    online = true
    today = '2026-10-16'
    const friday = start(providers)
    await startUp(friday)
    for (const day of span) await friday.ensure(day, PAIR)
    // Monday 19 Oct: another start and the list again.
    today = '2026-10-19'
    const monday = start(providers)
    await startUp(monday)
    for (const day of span) await monday.ensure(day, PAIR)

    const fridayRate = { rate: rate('2026-10-09'), provider: 'ecb', reference_date: '2026-10-09' }
    expect(await rowOf('2026-10-10')).toEqual(fridayRate)
    // Sunday: the bank published nothing, its file repeats Friday's publication.
    expect(await rowOf('2026-10-11')).toEqual(fridayRate)
    for (const day of span.slice(1)) {
      expect(await rowOf(day)).toEqual({ rate: rate(day), provider: 'ecb', reference_date: day })
    }
    // Each day's file once, the weekend's too; the bank's level answered, so no aggregator day.
    expect(datedFiles(ecb)).toEqual([
      '2026-10-10',
      '2026-10-11',
      '2026-10-12',
      '2026-10-13',
      '2026-10-14',
    ])
    expect(datedFiles(agg)).toEqual([])
  })

  it('RATES-04.12 a weekday rate taken from the day before takes the day’s own rate once the library holds it', async () => {
    const ecb = source('ecb', 10, 'EUR', (d) => (weekday(d) ? { USD: rate(d) } : null), { lag: 1 })
    const nbk = source('nbk', 10, 'KZT', () => ({ EUR: 1 / 520, USD: 1 / 480 }))
    const agg = source('agg', 20, 'EUR', () => ({ USD: 9 }), { latestFrom: 1 })
    const providers = [ecb, nbk, agg]
    // Wednesday 21 Oct, morning: a USD transaction; the ECB's Wednesday rates come in the evening.
    today = '2026-10-21'
    const wednesday = start(providers)
    await startUp(wednesday)
    await wednesday.ensure(today, PAIR)
    expect(await rowOf(today)).toMatchObject({ reference_date: '2026-10-20' })
    // Thursday: the NBK's Wednesday row keeps the rates fresh, so no refresh at start; the
    // Accounts page asks today's rate, which brings the ECB's Wednesday publication.
    today = '2026-10-22'
    const thursday = start(providers)
    expect(await thursday.isStale()).toBe(false)
    await startUp(thursday)
    await thursday.ensure(today, PAIR)
    // Saturday: "Refresh rates", then the list shows Wednesday and Thursday.
    today = '2026-10-24'
    const saturday = start(providers)
    await saturday.refresh()
    for (const day of ['2026-10-21', '2026-10-22']) await saturday.ensure(day, PAIR)

    for (const day of ['2026-10-21', '2026-10-22']) {
      expect(await rowOf(day)).toEqual({ rate: rate(day), provider: 'ecb', reference_date: day })
    }
    expect(new Set(ecb.files).size).toBe(ecb.files.length)
    expect(new Set(nbk.files).size).toBe(nbk.files.length)
  })

  it('RATES-04.12 a device far ahead of UTC does not record a day file as final before the UTC margin: a later read takes the bank’s real rate', async () => {
    // Thursday 22 Oct: the bank's rate for it reaches the repo about 38 h after its 00:00 UTC.
    let published = false
    const ecb = source('ecb', 10, 'EUR', (d) =>
      weekday(d) && (d !== '2026-10-22' || published) ? { USD: rate(d) } : null,
    )
    const providers = [ecb]
    // 11:00 UTC on Fri 23 Oct is already Sat 24 Oct at 01:00 in Kiritimati (UTC+14): the
    // device's "before yesterday" is the 22nd, UTC's is the 21st.
    const at = new Date('2026-10-23T11:00:00Z')
    today = dayIn('Pacific/Kiritimati', at)
    utcDay = dayIn('UTC', at)
    expect([today, utcDay]).toEqual(['2026-10-24', '2026-10-23'])
    await start(providers).ensure('2026-10-22', PAIR)
    expect(await rowOf('2026-10-22')).toMatchObject({ reference_date: '2026-10-21' })
    // The bank's rate arrives; the device reads the day again (a new start, as later).
    published = true
    await start(providers).ensure('2026-10-22', PAIR)
    expect(await rowOf('2026-10-22')).toEqual({
      rate: rate('2026-10-22'),
      provider: 'ecb',
      reference_date: '2026-10-22',
    })
    // Two full UTC days on, a day file that answers is final: not downloaded again.
    utcDay = '2026-10-24'
    today = '2026-10-25'
    await start(providers).ensure('2026-10-22', PAIR)
    const before = ecb.files.length
    await start(providers).ensure('2026-10-22', PAIR)
    expect(ecb.files.length).toBe(before)
  })

  it('RATES-04.11 a refresh does not swap a same-day aggregator rate for an older bank rate while the bank’s file of the day was never read', async () => {
    const bank = source('bank', 10, 'EUR', (d) => ({ USD: rate(d) }))
    const agg = source('agg', 20, 'EUR', () => ({ USD: 9 }), { latestFrom: 1 })
    const providers = [bank, agg]
    today = '2026-10-25'
    const day = '2026-09-02'
    const aggregator = { rate: 9, provider: 'agg', reference_date: day }
    // The rates repo is unreachable while the aggregator answers.
    bank.down = true
    await start(providers).ensure(day, PAIR)
    expect(await rowOf(day)).toEqual(aggregator)
    // Later the list shows 31 Aug, which downloads the bank's file of that day.
    bank.down = false
    await start(providers).ensure('2026-08-31', PAIR)
    // The next start refreshes: the 31 Aug publication is new to the library.
    const app = start(providers)
    await app.refresh()
    expect(await rowOf(day)).toEqual(aggregator)
    // The list shows 2 Sep while the bank's file still fails: the aggregator's rate stays.
    bank.down = true
    await app.ensure(day, PAIR)
    expect(await rowOf(day)).toEqual(aggregator)
    // The bank answers again: 2 Sep takes the bank's own rate of the day.
    bank.down = false
    await start(providers).ensure(day, PAIR)
    expect(await rowOf(day)).toEqual({ rate: rate(day), provider: 'bank', reference_date: day })
  })

  it(
    'RATES-08.10 a refresh reads as many statements over three years of history as over one',
    { timeout: 120_000 },
    async () => {
      today = '2026-10-25'
      const lastWeekday = (day: string) => {
        while (!weekday(day)) day = addDays(day, -1)
        return day
      }

      /** Statements of each of two refreshes over `years` of history: the bank's EUR/USD (weekends from Friday), the aggregator's BTC/EUR, and a custom code no source has. */
      async function refreshes(
        years: number,
      ): Promise<{ first: number; second: number; downloads: string[] }> {
        await db.close()
        await openDatabase()
        const bank = source('bank', 10, 'EUR', (d) => (weekday(d) ? { USD: rate(d) } : null))
        const agg = source('agg', 20, 'EUR', () => ({ BTC: 0.00001, USD: 9 }), { latestFrom: 1 })
        for (let day = addDays(today, -365 * years); day < today; day = addDays(day, 1)) {
          if (weekday(day))
            await library.save({
              date: day,
              base_currency: 'EUR',
              provider: 'bank',
              rates: { USD: rate(day) },
            })
          await library.save({
            date: day,
            base_currency: 'EUR',
            provider: 'agg',
            rates: { BTC: 0.00001, USD: 9 },
          })
          const ref = lastWeekday(day)
          await applied.saveAuto({
            date: day,
            x: 'EUR',
            y: 'USD',
            resolution: { rate: rate(ref), provider: 'bank', via: null, referenceDate: ref },
          })
          await applied.saveAuto({
            date: day,
            x: 'BTC',
            y: 'EUR',
            resolution: { rate: 100_000, provider: 'agg', via: null, referenceDate: day },
          })
          await applied.saveAuto({ date: day, x: 'EUR', y: 'MILES', resolution: null })
        }
        const app = start([bank, agg])
        const exec = vi.spyOn(db, 'exec')
        const run = vi.spyOn(db, 'run')
        const count = () => exec.mock.calls.length + run.mock.calls.length
        await app.refresh()
        const first = count()
        exec.mockClear()
        run.mockClear()
        const before = [bank.files.length, agg.files.length]
        await app.refresh()
        const downloads = [...bank.files.slice(before[0]), ...agg.files.slice(before[1])]
        return { first, second: count(), downloads }
      }

      const one = await refreshes(1)
      const three = await refreshes(3)
      expect(three.second).toBe(one.second)
      expect(three.downloads).toEqual([`latest@${today}`, `latest@${today}`])
    },
  )

  describe('a bank the rates repo stopped updating', () => {
    const weekdayRates = (d: string) => (weekday(d) ? { USD: rate(d) } : null)
    const bankRate = (day: string, ref = day) => ({
      rate: rate(ref),
      provider: 'ecb',
      reference_date: ref,
    })
    const aggRate = (day: string) => ({ rate: 9, provider: 'agg', reference_date: day })

    it('RATES-04.13 gives nothing for the days after its last update once the UTC date is 3 days past it: they take the aggregator’s rate, the days up to it keep the bank’s', async () => {
      const ecb = source('ecb', 10, 'EUR', weekdayRates)
      const agg = source('agg', 20, 'EUR', () => ({ USD: 9 }), { latestFrom: 1 })
      // The repo's last run for the ECB was on Monday 26 Oct; it is Friday 30 Oct (UTC).
      ecb.lastDate = '2026-10-26'
      today = '2026-10-30'
      const app = start([ecb, agg])
      await startUp(app)
      const days = ['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-30']
      for (const day of days) await app.ensure(day, PAIR)
      await app.refresh()
      for (const day of days) await app.ensure(day, PAIR)

      expect(await rowOf('2026-10-26')).toEqual(bankRate('2026-10-26'))
      for (const day of days.slice(1)) expect(await rowOf(day)).toEqual(aggRate(day))
      // No file of the bank after its last update is asked for; its meta.json is read once per refresh (2).
      expect(datedFiles(ecb).filter((f) => f > '2026-10-26')).toEqual([])
      expect(ecb.metaReads).toBe(2)
    })

    it('RATES-04.13 a bank counts while the UTC date is at most 2 days past its last update', async () => {
      const ecb = source('ecb', 10, 'EUR', weekdayRates)
      const agg = source('agg', 20, 'EUR', () => ({ USD: 9 }), { latestFrom: 1 })
      // The repo's last run for the ECB was on Tuesday 27 Oct.
      ecb.lastDate = '2026-10-27'
      // Thursday 29 Oct (UTC), 2 days on: Wednesday takes the bank's Tuesday rate.
      today = '2026-10-29'
      const thursday = start([ecb, agg])
      await startUp(thursday)
      await thursday.ensure('2026-10-28', PAIR)
      expect(await rowOf('2026-10-28')).toEqual(bankRate('2026-10-28', '2026-10-27'))
      // Friday 30 Oct (UTC), 3 days on: Thursday takes the aggregator's rate of the day.
      today = '2026-10-30'
      const friday = start([ecb, agg])
      await startUp(friday)
      await friday.ensure('2026-10-29', PAIR)
      expect(await rowOf('2026-10-29')).toEqual(aggRate('2026-10-29'))
    })

    it('RATES-04.13 a bank that has not published for days still counts while the repo updates it (a holiday)', async () => {
      // The bank published nothing from Tuesday 27 Oct; the repo still ran on Friday 30 Oct.
      const ecb = source('ecb', 10, 'EUR', (d) =>
        weekday(d) && d < '2026-10-27' ? { USD: rate(d) } : null,
      )
      const agg = source('agg', 20, 'EUR', () => ({ USD: 9 }), { latestFrom: 1 })
      ecb.lastDate = '2026-10-30'
      today = '2026-10-30'
      const app = start([ecb, agg])
      await startUp(app)
      for (const day of ['2026-10-28', '2026-10-30']) await app.ensure(day, PAIR)

      expect(await rowOf('2026-10-28')).toEqual(bankRate('2026-10-28', '2026-10-26'))
      expect(await rowOf('2026-10-30')).toEqual(bankRate('2026-10-30', '2026-10-26'))
    })

    it('RATES-04.13 a device far ahead of UTC measures the bank’s last update against the UTC date, not its own', async () => {
      const ecb = source('ecb', 10, 'EUR', weekdayRates)
      const agg = source('agg', 20, 'EUR', () => ({ USD: 9 }), { latestFrom: 1 })
      // 11:00 UTC on Fri 23 Oct is Sat 24 Oct in Kiritimati (UTC+14). The repo's last run for
      // the ECB was on Wed 21 Oct: 2 UTC days back (a lost day of runs), 3 by the device's date.
      const at = new Date('2026-10-23T11:00:00Z')
      today = dayIn('Pacific/Kiritimati', at)
      utcDay = dayIn('UTC', at)
      expect([today, utcDay]).toEqual(['2026-10-24', '2026-10-23'])
      ecb.lastDate = '2026-10-21'
      const app = start([ecb, agg])
      await startUp(app)
      for (const day of ['2026-10-22', '2026-10-24']) await app.ensure(day, PAIR)

      expect(await rowOf('2026-10-22')).toEqual(bankRate('2026-10-22', '2026-10-21'))
      expect(await rowOf('2026-10-24')).toEqual(bankRate('2026-10-24', '2026-10-21'))
    })

    it('RATES-04.13 a bank whose meta.json cannot be read counts as before', async () => {
      const ecb = source('ecb', 10, 'EUR', weekdayRates)
      const agg = source('agg', 20, 'EUR', () => ({ USD: 9 }), { latestFrom: 1 })
      ecb.lastDate = '2026-10-26'
      ecb.metaDown = true
      today = '2026-10-30'
      const app = start([ecb, agg])
      await startUp(app)
      for (const day of ['2026-10-28', '2026-10-30']) await app.ensure(day, PAIR)

      expect(await rowOf('2026-10-28')).toEqual(bankRate('2026-10-28', '2026-10-26'))
      expect(await rowOf('2026-10-30')).toEqual(bankRate('2026-10-30', '2026-10-26'))
      expect(ecb.metaReads).toBeGreaterThan(0)
    })

    it('RATES-04.13 a bank the repo updates again answers the days after its old last update again', async () => {
      const ecb = source('ecb', 10, 'EUR', weekdayRates)
      const agg = source('agg', 20, 'EUR', () => ({ USD: 9 }), { latestFrom: 1 })
      const days = ['2026-10-27', '2026-10-28', '2026-10-30']
      // Friday 30 Oct (UTC): the repo's last run for the ECB was on Monday 26 Oct.
      ecb.lastDate = '2026-10-26'
      today = '2026-10-30'
      const friday = start([ecb, agg])
      await startUp(friday)
      for (const day of days) await friday.ensure(day, PAIR)
      for (const day of days) expect(await rowOf(day)).toEqual(aggRate(day))
      // Saturday 31 Oct: the repo runs for the ECB again and writes the days it missed.
      ecb.lastDate = '2026-10-31'
      today = '2026-10-31'
      const saturday = start([ecb, agg])
      await saturday.refresh()
      for (const day of days) await saturday.ensure(day, PAIR)

      for (const day of days) expect(await rowOf(day)).toEqual(bankRate(day))
    })

    it('RATES-04.13 a session that crosses midnight UTC judges the bank again: it dies while the app stays open', async () => {
      const ecb = source('ecb', 10, 'EUR', weekdayRates)
      const agg = source('agg', 20, 'EUR', () => ({ USD: 9 }), { latestFrom: 1 })
      // The repo's last run for the ECB was Tuesday 27 Oct; Thursday 29 Oct (UTC) it still counts.
      ecb.lastDate = '2026-10-27'
      today = '2026-10-29'
      const app = start([ecb, agg])
      await startUp(app)
      await app.ensure('2026-10-28', PAIR)
      expect(await rowOf('2026-10-28')).toEqual(bankRate('2026-10-28', '2026-10-27'))
      // The app stays open past midnight UTC: Friday 30 Oct is 3 days on, no reload.
      today = '2026-10-30'
      await app.ensure('2026-10-29', PAIR)

      expect(await rowOf('2026-10-29')).toEqual(aggRate('2026-10-29'))
      // The day's rate stored with the bank's frozen rate stays (RATES-04.4).
      expect(await rowOf('2026-10-28')).toEqual(bankRate('2026-10-28', '2026-10-27'))
    })

    it('RATES-04.13 "Refresh rates" reads the bank’s meta.json again, once: a bank that revives counts again in the same session', async () => {
      const ecb = source('ecb', 10, 'EUR', weekdayRates)
      const agg = source('agg', 20, 'EUR', () => ({ USD: 9 }), { latestFrom: 1 })
      const days = ['2026-10-27', '2026-10-28', '2026-10-30']
      ecb.lastDate = '2026-10-26'
      today = '2026-10-30'
      const app = start([ecb, agg])
      await startUp(app)
      for (const day of days) await app.ensure(day, PAIR)
      for (const day of days) expect(await rowOf(day)).toEqual(aggRate(day))
      const reads = ecb.metaReads
      // The repo runs for the ECB again and writes the days it missed; the app stays open.
      ecb.lastDate = '2026-10-31'
      today = '2026-10-31'
      await app.refresh()
      for (const day of days) await app.ensure(day, PAIR)

      expect(ecb.metaReads).toBe(reads + 1)
      for (const day of days) expect(await rowOf(day)).toEqual(bankRate(day))
    })

    it('RATES-04.13 "Refresh rates" does not download the newest file of a bank it judged dead', async () => {
      const ecb = source('ecb', 10, 'EUR', weekdayRates)
      const agg = source('agg', 20, 'EUR', () => ({ USD: 9 }), { latestFrom: 1 })
      ecb.lastDate = '2026-10-26'
      today = '2026-10-30'
      const app = start([ecb, agg])
      await app.refresh()

      expect(ecb.files).toEqual([])
      expect(agg.files).toContain('latest@2026-10-30')
    })

    it('RATES-04.13 RATES-03.2 another bank’s cross answers the dead bank’s later days before the aggregator does', async () => {
      const ecb = source('ecb', 10, 'EUR', weekdayRates)
      // Another central bank (base GBP) that the repo still updates: EUR/USD = 1 / 0.8 = 1.25.
      const other = source('other', 10, 'GBP', () => ({ EUR: 0.8, USD: 1 }), { latestFrom: 1 })
      const agg = source('agg', 20, 'EUR', () => ({ USD: 9 }), { latestFrom: 1 })
      ecb.lastDate = '2026-10-26'
      today = '2026-10-30'
      const app = start([ecb, other, agg])
      await startUp(app)
      for (const day of ['2026-10-26', '2026-10-28']) await app.ensure(day, PAIR)

      expect(await rowOf('2026-10-26')).toEqual(bankRate('2026-10-26'))
      expect(await rowOf('2026-10-28')).toEqual({
        rate: 1.25,
        provider: 'other',
        reference_date: '2026-10-28',
      })
    })
  })
})
