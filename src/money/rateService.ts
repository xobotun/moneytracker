import type { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import type { ExchangeRatesRepository } from '@/db/repositories/ExchangeRatesRepository'
import type { ExchangeRate } from '@/db/types'
import { addDays } from './dates'
import { fileOf, topLevel, type RateProvider } from './providers'
import { LATEST_FILE } from './providers/rateFile'
import { isBetter, isFinal, isSettledFallback, LOOKBACK_DAYS, resolveAtLevel, type Resolution } from './resolveRate'

export interface RateServiceDeps {
  exchangeRates: ExchangeRatesRepository
  appliedRates: AppliedRatesRepository
  providers: readonly RateProvider[]
  /** The device's date, 'YYYY-MM-DD'. */
  today: () => string
  /** Whether the browser thinks it is online; by default `navigator.onLine`. */
  online?: () => boolean
  /** Milliseconds since the epoch; by default `Date.now`. */
  now?: () => number
}

/**
 * How long a failed download is remembered before it is tried again: retrying
 * at once would stall every caller for up to a timeout behind a captive portal
 * (where the browser still reports being online), never retrying would keep
 * the rates of a flaky connection stale for the session. The browser's
 * `online` event forgets failures sooner (`forgetFailures`).
 */
export const RETRY_FAILED_FETCH_MS = 5 * 60_000

const browserOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false

/**
 * Keeps `applied_rates` filled: resolves a day's pairs from the local reference
 * library, fetching from the providers what it lacks, level by level (see
 * resolveRate.ts for the rules).
 *
 * Network work never runs inside a database transaction: each fetch completes
 * before its rows are saved, one statement at a time. Each provider file is
 * downloaded at most once per session (until `refresh`), whichever dates it
 * serves; concurrent callers share the request. A dated file never changes,
 * so one whose day the library already holds is not downloaded again. While
 * the browser is offline nothing is fetched: rates resolve from the library
 * alone. A failed fetch is logged, counts as "nothing there", and is tried
 * again after RETRY_FAILED_FETCH_MS.
 */
export class RateService {
  /**
   * Provider files asked for this session: `provider|file` → whether it
   * answered, and when it failed (null while running or when it answered).
   */
  private fetches = new Map<
    string,
    { job: Promise<boolean>; done: boolean; failedAt: number | null }
  >()
  /**
   * The newest publication day of each loaded year file, by fetch key
   * (`provider|years/YYYY`, see `yearKey`); null when it holds none.
   */
  private yearNewest = new Map<string, string | null>()
  /**
   * The newest publication each provider's newest file held when it was
   * fetched, and the device day it was fetched on (RATES-04.9).
   */
  private latestNewest = new Map<string, { day: string; newest: string }>()
  /**
   * Pairs being resolved: `date|a|b|download` or `…|library` → whether a row
   * was written. A run that may download never joins a library-only one in
   * flight (RATES-08.7): that one would not fetch what it wanted.
   */
  private ensuring = new Map<string, Promise<boolean>>()

  constructor(private readonly deps: RateServiceDeps) {}

  /** Whether the browser thinks it is online (it may still be behind a captive portal). */
  isOnline(): boolean {
    return (this.deps.online ?? browserOnline)()
  }

  /** Forgets the failed downloads, so they are tried again at once (on reconnecting). */
  forgetFailures(): void {
    for (const [key, entry] of this.fetches) if (entry.failedAt !== null) this.fetches.delete(key)
  }

  /**
   * Makes sure each pair (either order) has an applied rate on `date`: resolves
   * those with no row or one that may still improve. Returns how many rows
   * were written.
   */
  async ensure(date: string, pairs: readonly (readonly [string, string])[]): Promise<number> {
    const written = await Promise.all(pairs.map(([x, y]) => this.ensureOne(date, x, y, true)))
    return written.filter(Boolean).length
  }

  /**
   * Like `ensure` for many days: first downloads the year files of the
   * providers that have them (once per session; a failed one falls back to
   * the day files), so the days resolve from the library without a day file
   * each. Returns how many rows were written.
   */
  async ensureMany(
    days: readonly string[],
    pairs: readonly (readonly [string, string])[],
  ): Promise<number> {
    const years = new Set<number>()
    for (const day of days) {
      years.add(Number(day.slice(0, 4)))
      // The newest rate of a day near 1 January may be last year's.
      const back = addDays(day, -LOOKBACK_DAYS)
      years.add(Number(back.slice(0, 4)))
    }
    const withYears = this.deps.providers.filter((p) => p.fetchYear)
    await Promise.all(withYears.flatMap((p) => [...years].map((year) => this.fetchYear(p, year))))
    const jobs: Promise<boolean>[] = []
    for (const day of days) for (const [x, y] of pairs) jobs.push(this.ensureOne(day, x, y, true))
    return (await Promise.all(jobs)).filter(Boolean).length
  }

  /**
   * Fetches every provider's newest rates, then resolves again the recent rows
   * that may improve: from yesterday on, fetching what may have changed; the
   * settled days before from the library alone, as their files no longer
   * change; the rows older than that window too, from the library alone
   * (a newly added source or backfilled older data may improve them). Rejects when offline or no provider answered. Returns the newest
   * date the library now holds.
   */
  async refresh(): Promise<{ newest: string | null }> {
    const { providers, appliedRates, exchangeRates, today } = this.deps
    if (!this.isOnline()) throw new Error('The device is offline.')
    // Forget the finished fetches; one still running is as fresh as a new one.
    for (const [key, entry] of this.fetches) if (entry.done) this.fetches.delete(key)
    const answered = await Promise.all(providers.map((p) => this.fetchDay(p, today())))
    if (!answered.some(Boolean)) throw new Error('None of the rate sources answered.')
    const windowStart = addDays(today(), -(LOOKBACK_DAYS + 1))
    const all = await appliedRates.listAuto('0000-01-01')
    const recent = all.filter((r) => r.date >= windowStart)
    const older = all.filter((r) => r.date < windowStart)
    const unsettled = addDays(today(), -1)
    // A settled day's gap is also asked for when the library holds nothing of
    // some provider around the day: its download failed or never ran (offline,
    // in an earlier session). A provider that published nothing that day still
    // has rows of the days before, so that is not a gap to retry.
    const rows = recent.length
      ? await exchangeRates.listBetween(
          addDays(recent.reduce((m, r) => (r.date < m ? r.date : m), today()), -LOOKBACK_DAYS),
          today(),
        )
      : []
    const lacksProvider = (date: string) => {
      const from = addDays(date, -LOOKBACK_DAYS)
      return providers.some(
        (p) => !rows.some((row) => row.provider === p.id && row.date >= from && row.date <= date),
      )
    }
    await Promise.all(
      recent.map((r) =>
        this.ensureOne(
          r.date,
          r.currency_a,
          r.currency_b,
          r.date >= unsettled || (r.rate === null && lacksProvider(r.date)),
        ),
      ),
    )
    // Older rows: library only (their files are long settled); a final row
    // returns at once, so only a non-final one is resolved again.
    await Promise.all(older.map((r) => this.ensureOne(r.date, r.currency_a, r.currency_b, false)))
    return { newest: await exchangeRates.newestDate() }
  }

  /** Whether the library has nothing from yesterday or later. */
  async isStale(): Promise<boolean> {
    const newest = await this.deps.exchangeRates.newestDate()
    return newest === null || newest < addDays(this.deps.today(), -1)
  }

  private ensureOne(date: string, x: string, y: string, fetch: boolean): Promise<boolean> {
    if (x === y) return Promise.resolve(false)
    const [a, b] = x < y ? [x, y] : [y, x]
    const key = `${date}|${a}|${b}|${fetch ? 'download' : 'library'}`
    let job = this.ensuring.get(key)
    if (!job) {
      job = this.resolveAndSave(date, a, b, fetch).finally(() => this.ensuring.delete(key))
      this.ensuring.set(key, job)
    }
    return job
  }

  private async resolveAndSave(
    date: string,
    a: string,
    b: string,
    fetch: boolean,
  ): Promise<boolean> {
    const { appliedRates, exchangeRates, providers, today } = this.deps
    const current = await appliedRates.find(date, a, b)
    if (current) {
      // Only a settled fallback needs the library: has it a later top-level row?
      const newestTop = isSettledFallback(current, today(), providers)
        ? await exchangeRates.newestDateOf(
            providers.filter((p) => p.priority === topLevel(providers)).map((p) => p.id),
          )
        : null
      if (isFinal(current, today(), providers, newestTop)) return false
    }
    const found = await this.resolve(date, a, b, fetch)
    if (found === null) {
      // Nothing now: keep what is there; record the gap only when there is nothing.
      return current ? false : appliedRates.saveAuto({ date, x: a, y: b, resolution: null })
    }
    if (!isBetter(found, current, providers)) return false
    return appliedRates.saveAuto({ date, x: a, y: b, resolution: found })
  }

  /**
   * Level by level: the local library first; when it has nothing, only a
   * cross, or only an older day, fetch the level's providers for the date
   * (unless `fetch` is off) and look again. The first level with an answer
   * wins.
   */
  private async resolve(
    date: string,
    a: string,
    b: string,
    fetch: boolean,
  ): Promise<Resolution | null> {
    const { exchangeRates, providers } = this.deps
    const read = () => exchangeRates.listBetween(addDays(date, -LOOKBACK_DAYS), date)
    const levels = [...new Set(providers.map((p) => p.priority))].sort((x, y) => x - y)
    let rows = await read()
    for (const level of levels) {
      let found = resolveAtLevel(date, a, b, rows, providers, level)
      if (fetch && (found === null || found.via !== null || found.referenceDate < date)) {
        const asked = providers.filter((p) => p.priority === level && this.mayAdd(p, date, rows))
        const answered = await Promise.all(asked.map((p) => this.fetchDay(p, date)))
        if (answered.some(Boolean)) {
          rows = await read()
          found = resolveAtLevel(date, a, b, rows, providers, level)
        }
      }
      if (found) return found
    }
    return null
  }

  /**
   * Whether `provider`'s file for `date` may hold rates that `rows` (the
   * library around the date) lack. A dated file never changes and holds the
   * newest publication on or before its day, so once the library has the
   * provider's publication of that very day, the file has nothing more.
   */
  private mayAdd(provider: RateProvider, date: string, rows: readonly ExchangeRate[]): boolean {
    // A loaded year file with a publication on or after the day holds every
    // publication up to it, so the day file has nothing more.
    const newest = this.yearNewest.get(this.yearKey(provider, Number(date.slice(0, 4))))
    if (newest != null && newest >= date) return false
    // The newest file, fetched today, shows the provider's last publication up
    // to today: a day on or after it (a day the bank skipped) has that very
    // publication in its file, which the library now holds.
    const latest = this.latestNewest.get(provider.id)
    if (latest && latest.day === this.deps.today() && latest.newest <= date) return false
    if (fileOf(provider, date, this.deps.today()) === LATEST_FILE) return true
    return !rows.some((r) => r.provider === provider.id && r.date === date)
  }

  private yearKey(provider: RateProvider, year: number): string {
    const today = this.deps.today()
    const file = `years/${year}`
    return `${provider.id}|${String(year) === today.slice(0, 4) ? `${file}@${today}` : file}`
  }

  /**
   * Fetches and stores the provider's file for `date`, once per session for
   * every date it serves; true when it answered. The newest file is kept per
   * device day, so it is asked for again after midnight. Offline: false,
   * without asking or remembering anything.
   */
  private fetchDay(provider: RateProvider, date: string): Promise<boolean> {
    const today = this.deps.today()
    const file = fileOf(provider, date, today)
    const key = `${provider.id}|${file === LATEST_FILE ? `${file}@${today}` : file}`
    return this.fetchOnce(key, `the ${provider.id} rates for ${date}`, async () => {
      const rows = await provider.fetchDay(date, today)
      for (const row of rows) await this.deps.exchangeRates.save(row)
      if (file === LATEST_FILE) {
        const newest = rows.reduce<string | null>((m, r) => (m === null || r.date > m ? r.date : m), null)
        if (newest === null) this.latestNewest.delete(provider.id)
        else this.latestNewest.set(provider.id, { day: today, newest })
      }
    })
  }

  /** Like `fetchDay` for a provider's year file; remembers its newest publication day. */
  private fetchYear(provider: RateProvider, year: number): Promise<boolean> {
    const key = this.yearKey(provider, year)
    return this.fetchOnce(key, `the ${provider.id} rates of ${year}`, async () => {
      const rows = await provider.fetchYear!(year, this.deps.today())
      let newest: string | null = null
      for (const row of rows) {
        await this.deps.exchangeRates.save(row)
        if (newest === null || row.date > newest) newest = row.date
      }
      this.yearNewest.set(key, newest)
    })
  }

  private fetchOnce(key: string, what: string, run: () => Promise<void>): Promise<boolean> {
    if (!this.isOnline()) return Promise.resolve(false)
    const now = this.deps.now ?? Date.now
    const known = this.fetches.get(key)
    if (known && (known.failedAt === null || now() - known.failedAt < RETRY_FAILED_FETCH_MS)) {
      return known.job
    }
    const entry = { job: Promise.resolve(false), done: false, failedAt: null as number | null }
    entry.job = (async () => {
      try {
        await run()
        return true
      } catch (e) {
        console.warn(`Could not fetch ${what}.`, e)
        entry.failedAt = now()
        return false
      } finally {
        entry.done = true
      }
    })()
    this.fetches.set(key, entry)
    return entry.job
  }
}
