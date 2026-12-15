import type { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import type { ExchangeRatesRepository } from '@/db/repositories/ExchangeRatesRepository'
import type { ExchangeRate } from '@/db/types'
import { addDays } from './dates'
import { fileOf, topLevel, type RateProvider } from './providers'
import { LATEST_FILE } from './providers/rateFile'
import {
  countsOn,
  isBetter,
  isFinal,
  LOOKBACK_DAYS,
  resolveAtLevel,
  type Resolution,
} from './resolveRate'

export interface RateServiceDeps {
  exchangeRates: ExchangeRatesRepository
  appliedRates: AppliedRatesRepository
  providers: readonly RateProvider[]
  /** The device's date, 'YYYY-MM-DD'. */
  today: () => string
  /**
   * The current UTC date, 'YYYY-MM-DD': what "has the bank's file of day D
   * settled" is measured against (the rates repo publishes by UTC); by default
   * from `now`.
   */
  utcToday?: () => string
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

/**
 * A day's file is settled, so final, when the day is at least this many full
 * UTC days before the current UTC date. The rates repo publishes by UTC on a
 * cron at 06:00 and 18:00 UTC, often hours late, so a bank's rate for a day can
 * reach it about 38 h after that day's 00:00 UTC (the ECB's 5 Nov rate came at
 * 13:50 UTC on 6 Nov); 2 days (48 h) covers that with 10 h to spare, which a
 * device's own date (up to 14 h ahead of UTC) did not (RATES-04.12).
 */
export const SETTLE_DAYS = 2

/** How `ensure` runs. */
export interface EnsureOptions {
  /**
   * A new visit to a day (RATES-08.12): a file of a day that has not settled yet, which this
   * session already read (and may have found missing, as not published yet), is downloaded
   * again, at most once per RETRY_FAILED_FETCH_MS for each file. A settled day's file keeps the
   * session's answer.
   */
  again?: boolean
}

const browserOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false

/**
 * Keeps `applied_rates` filled: resolves a day's pairs from the local reference
 * library, fetching from the providers what it lacks, level by level (see
 * resolveRate.ts for the rules).
 *
 * Network work never runs inside a database transaction: each fetch completes
 * before its rows are saved, one statement at a time. Each provider file is
 * downloaded at most once per session (until `refresh`), whichever dates it
 * serves; concurrent callers share the request. A dated file never changes
 * once its day has settled: one read then, or a day whose publication the
 * library holds, is not downloaded again, in any later session either
 * (`exchange_rate_files`). While the browser is offline nothing is fetched:
 * rates resolve from the library alone. A failed fetch is logged, counts as
 * "nothing there", and is tried again after RETRY_FAILED_FETCH_MS. A central
 * bank the rates repo stopped updating (its `meta.json`, read once per
 * session) gives nothing for the days after its last update (RATES-04.13).
 */
export class RateService {
  /**
   * Provider files asked for this session: `provider|file` → whether it
   * answered, and when it failed (null while running or when it answered).
   */
  private fetches = new Map<
    string,
    { job: Promise<boolean>; done: boolean; failedAt: number | null; startedAt: number }
  >()
  /**
   * Pairs whose last run that may download could not read a file it wanted
   * (it failed, or the device was offline): `date|a|b` (RATES-08.11).
   */
  private unread = new Set<string>()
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
  /**
   * Each provider's last update as `fetchLastDate` last answered
   * (`countedOn`); read again once per UTC day and by every `refresh`, and
   * kept when a read fails.
   */
  private lastUpdates = new Map<string, { lastDate: string | null }>()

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
   * Whether the last `ensure` of the pair on `date` could not read a file it
   * needed (a failed download, or offline): asking again once online may bring
   * the day's own rate, whatever was stored meanwhile (RATES-08.11).
   */
  lastAskFailed(date: string, x: string, y: string): boolean {
    return this.unread.has(x < y ? `${date}|${x}|${y}` : `${date}|${y}|${x}`)
  }

  /**
   * Makes sure each pair (either order) has an applied rate on `date`: resolves
   * those with no row or one that may still improve. Returns how many rows
   * were written.
   */
  async ensure(
    date: string,
    pairs: readonly (readonly [string, string])[],
    options: EnsureOptions = {},
  ): Promise<number> {
    const again = options.again === true
    const written = await Promise.all(pairs.map(([x, y]) => this.ensureOne(date, x, y, true, again)))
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
   * Fetches every provider's newest rates, then resolves again the rows that
   * may improve. The recent ones (the look-back window up to today) download
   * the day files the library does not hold in full: a download that failed
   * or never ran (offline, an earlier session) is tried, a file read once its
   * day settled is not (RATES-08.9). The older ones, from the library alone,
   * only where a publication new since the last refresh falls in their
   * look-back window (a backfilled year, a newly added source): the work does
   * not grow with the history (RATES-08.10). Rejects when offline or no
   * provider answered. Returns the newest date the library now holds.
   */
  async refresh(): Promise<{ newest: string | null }> {
    const { providers, appliedRates, exchangeRates, today } = this.deps
    if (!this.isOnline()) throw new Error('The device is offline.')
    // Forget the finished fetches; one still running is as fresh as a new one.
    for (const [key, entry] of this.fetches) if (entry.done) this.fetches.delete(key)
    // A bank judged dead is not asked for its newest file (RATES-04.13).
    const counted = await this.countedOn(today())
    const answered = await Promise.all(counted.map((p) => this.fetchDay(p, today())))
    if (!answered.some(Boolean)) throw new Error('None of the rate sources answered.')
    const windowStart = addDays(today(), -(LOOKBACK_DAYS + 1))
    const recent = await appliedRates.listAuto(windowStart)
    await Promise.all(recent.map((r) => this.ensureOne(r.date, r.currency_a, r.currency_b, true)))
    // What the library stored from here on stays new for the next refresh.
    const started = new Date()
    const top = providers.filter((p) => p.priority === topLevel(providers)).map((p) => p.id)
    const older = await appliedRates.listOlderWithNewData(windowStart, top, LOOKBACK_DAYS)
    await Promise.all(older.map((r) => this.ensureOne(r.date, r.currency_a, r.currency_b, false)))
    await exchangeRates.markLookedAt(started)
    return { newest: await exchangeRates.newestDate() }
  }

  /** Whether the library has nothing from yesterday or later. */
  async isStale(): Promise<boolean> {
    const newest = await this.deps.exchangeRates.newestDate()
    return newest === null || newest < addDays(this.deps.today(), -1)
  }

  private ensureOne(
    date: string,
    x: string,
    y: string,
    fetch: boolean,
    again = false,
  ): Promise<boolean> {
    if (x === y) return Promise.resolve(false)
    const [a, b] = x < y ? [x, y] : [y, x]
    const key = `${date}|${a}|${b}|${fetch ? (again ? 'again' : 'download') : 'library'}`
    let job = this.ensuring.get(key)
    if (!job) {
      job = this.resolveAndSave(date, a, b, fetch, again).finally(() => this.ensuring.delete(key))
      this.ensuring.set(key, job)
    }
    return job
  }

  private async resolveAndSave(
    date: string,
    a: string,
    b: string,
    fetch: boolean,
    again: boolean,
  ): Promise<boolean> {
    const { appliedRates, providers } = this.deps
    const key = `${date}|${a}|${b}`
    const current = await appliedRates.find(date, a, b)
    if (current && isFinal(current, providers)) {
      if (fetch) this.unread.delete(key)
      return false
    }
    const { found, unread } = await this.resolve(date, a, b, fetch, again)
    if (fetch) {
      if (unread) this.unread.add(key)
      else this.unread.delete(key)
    }
    if (found === null) {
      // Nothing now: keep what is there; record the gap only when there is nothing.
      return current ? false : appliedRates.saveAuto({ date, x: a, y: b, resolution: null })
    }
    if (!isBetter(found, current, providers)) return false
    // An earlier day's rate found while a file of the day is still unread may be
    // beaten by the day's own publication: it never replaces a rate of a later
    // day, even a lower level's (RATES-04.11).
    if (unread && current?.reference_date != null && current.reference_date > found.referenceDate) {
      return false
    }
    return appliedRates.saveAuto({ date, x: a, y: b, resolution: found })
  }

  /**
   * Level by level, over the providers that count for the date (`countedOn`):
   * the local library first; when it has nothing, only a cross, or only an
   * older day, fetch the level's providers whose file of the date the library
   * lacks (unless `fetch` is off) and look again. The first level with an
   * answer wins. `unread`: a file of a level up to the answering one that the
   * library lacks was not read (library only, failed, offline), so the answer
   * may still be beaten.
   */
  private async resolve(
    date: string,
    a: string,
    b: string,
    fetch: boolean,
    again: boolean,
  ): Promise<{ found: Resolution | null; unread: boolean }> {
    const { exchangeRates } = this.deps
    const providers = await this.countedOn(date)
    const read = () => exchangeRates.listBetween(addDays(date, -LOOKBACK_DAYS), date)
    const levels = [...new Set(providers.map((p) => p.priority))].sort((x, y) => x - y)
    let rows = await read()
    let held: ReadonlySet<string> | null = null
    let unread = false
    for (const level of levels) {
      let found = resolveAtLevel(date, a, b, rows, providers, level)
      if (found === null || found.via !== null || found.referenceDate < date) {
        held ??= new Set(await exchangeRates.heldInFull(date))
        const lacking = providers.filter(
          (p) => p.priority === level && this.mayAdd(p, date, rows, held!),
        )
        const answered = fetch ? await Promise.all(lacking.map((p) => this.fetchDay(p, date, again))) : []
        if (answered.length < lacking.length || answered.includes(false)) unread = true
        if (answered.some(Boolean)) {
          rows = await read()
          found = resolveAtLevel(date, a, b, rows, providers, level)
        }
      }
      if (found) return { found, unread }
    }
    return { found: null, unread }
  }

  /**
   * The providers that count for `date` (`countsOn`, RATES-04.13): a central
   * bank the rates repo stopped updating gives nothing for the days after its
   * last update, so its rows are not used and its files not asked for. Its
   * `meta.json` is read once per UTC day and again by every `refresh`, and
   * judged against the current UTC date at every call, so a session left open
   * past midnight, or a bank that dies or revives meanwhile, is judged anew.
   * While it has never been read (offline, a failed read, tried again like any
   * download), the bank counts; a failed re-read keeps the last answer.
   */
  private async countedOn(date: string): Promise<readonly RateProvider[]> {
    const { providers } = this.deps
    const updates = await Promise.all(providers.map((p) => this.lastUpdateOf(p)))
    const utcDay = this.utcToday()
    return providers.filter((_, i) => {
      const update = updates[i]
      return !update || countsOn(date, update.lastDate, utcDay)
    })
  }

  private async lastUpdateOf(
    provider: RateProvider,
  ): Promise<{ lastDate: string | null } | undefined> {
    if (!provider.fetchLastDate) return undefined
    // Keyed by the UTC day, and forgotten by `refresh` like any finished fetch.
    const key = `${provider.id}|meta@${this.utcToday()}`
    await this.fetchOnce(key, `the ${provider.id} last update`, async () => {
      const lastDate = await provider.fetchLastDate!()
      this.lastUpdates.set(provider.id, { lastDate })
    })
    return this.lastUpdates.get(provider.id)
  }

  /**
   * Whether `provider`'s file for `date` may hold rates that `rows` (the
   * library around the date) lack. A dated file never changes and holds the
   * newest publication on or before its day, so once the library has the
   * provider's publication of that very day, the file has nothing more.
   */
  private mayAdd(
    provider: RateProvider,
    date: string,
    rows: readonly ExchangeRate[],
    held: ReadonlySet<string>,
  ): boolean {
    // A day file read once its day had settled, or a year file with a later
    // publication: the library holds all the day's file has (`recordHeld`).
    if (held.has(provider.id)) return false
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
   * device day, so it is asked for again after midnight. A day file that
   * answered once its day had settled (SETTLE_DAYS full UTC days back) is recorded as held
   * in full; one that answered nothing (not found) is not, and is asked again
   * in a later session. Offline: false, without asking or remembering anything.
   */
  private utcToday(): string {
    const { utcToday, now } = this.deps
    return utcToday ? utcToday() : new Date((now ?? Date.now)()).toISOString().slice(0, 10)
  }

  private fetchDay(provider: RateProvider, date: string, again = false): Promise<boolean> {
    const today = this.deps.today()
    const file = fileOf(provider, date, today)
    const key = `${provider.id}|${file === LATEST_FILE ? `${file}@${today}` : file}`
    // A settled day's file never changes: only an unsettled one is worth asking for again.
    const renew = again && date > addDays(this.utcToday(), -SETTLE_DAYS)
    return this.fetchOnce(key, `the ${provider.id} rates for ${date}`, async () => {
      const rows = await provider.fetchDay(date, today)
      for (const row of rows) await this.deps.exchangeRates.save(row)
      if (file === LATEST_FILE) {
        const newest = rows.reduce<string | null>((m, r) => (m === null || r.date > m ? r.date : m), null)
        if (newest === null) this.latestNewest.delete(provider.id)
        else this.latestNewest.set(provider.id, { day: today, newest })
      } else if (rows.length > 0 && date <= addDays(this.utcToday(), -SETTLE_DAYS)) {
        await this.deps.exchangeRates.recordHeld(provider.id, date, date)
      }
    }, renew)
  }

  /**
   * Like `fetchDay` for a provider's year file: it holds every publication of
   * the year up to its newest, so the days from its first publication to its
   * newest are recorded as held in full.
   */
  private fetchYear(provider: RateProvider, year: number): Promise<boolean> {
    const key = this.yearKey(provider, year)
    return this.fetchOnce(key, `the ${provider.id} rates of ${year}`, async () => {
      const rows = await provider.fetchYear!(year, this.deps.today())
      for (const row of rows) await this.deps.exchangeRates.save(row)
      const days = rows.map((r) => r.date).sort()
      if (days.length > 0) {
        await this.deps.exchangeRates.recordHeld(provider.id, days[0]!, days[days.length - 1]!)
      }
    })
  }

  /**
   * `renew`: a finished ask that answered (or answered nothing) is asked again once
   * RETRY_FAILED_FETCH_MS have passed since it started; one still running is shared.
   */
  private fetchOnce(
    key: string,
    what: string,
    run: () => Promise<void>,
    renew = false,
  ): Promise<boolean> {
    if (!this.isOnline()) return Promise.resolve(false)
    const now = this.deps.now ?? Date.now
    const known = this.fetches.get(key)
    if (
      known &&
      (known.failedAt === null || now() - known.failedAt < RETRY_FAILED_FETCH_MS) &&
      !(renew && known.done && known.failedAt === null && now() - known.startedAt >= RETRY_FAILED_FETCH_MS)
    ) {
      return known.job
    }
    const entry = {
      job: Promise.resolve(false),
      done: false,
      failedAt: null as number | null,
      startedAt: now(),
    }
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
