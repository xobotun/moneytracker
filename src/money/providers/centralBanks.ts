import { isCalendarDate } from '../dates'
import { PROVIDER_LEVELS } from '../levels'
import { RETRY_FAILED_FETCH_MS } from '../retryWindow'
import type { RateProvider } from '../providers'
import { downloadRateFile, LATEST_FILE, parseRateFile, parseYearFile } from './rateFile'

// Central banks' official rates, read from the rates repo
// (https://github.com/xobotun/exchange-rates — its README is the contract).
// It republishes each bank in its home currency, in fawazahmed0's file format,
// with a file for every calendar day: on a day the bank did not publish, the
// file repeats the newest earlier publication under that publication's date.
// raw.githubusercontent.com allows any origin, which the banks' own sites do
// not (NBK, CBA, CBR).

export const RATES_REPO_URL = 'https://raw.githubusercontent.com/xobotun/exchange-rates/main/v1'

/**
 * Where the repo's history starts when a bank's `meta.json` does not say (its `first_date`, which
 * was 2022-01-01 for every bank on 2026-12-15; the repo's README says 2019-12-24, which its data
 * does not hold). A date before it is not asked for unless the bank's own `first_date` is earlier;
 * a date the repo does not hold answers 404.
 */
export const RATES_REPO_FIRST_DATE = '2022-01-01'

export interface CentralBank {
  /** The repo's provider id. */
  id: string
  /** The bank's home currency, the base of its files. */
  home: string
}

export const CENTRAL_BANKS: readonly CentralBank[] = [
  { id: 'ecb', home: 'EUR' },
  { id: 'nbg', home: 'GEL' },
  { id: 'nbk', home: 'KZT' },
  { id: 'cba', home: 'AMD' },
  { id: 'cbr', home: 'RUB' },
]

// The repo's `latest` is the newest day file, already today's (unlike
// fawazahmed0's, which lags a day). Today's own file may not exist yet, so ask
// for `latest` then; every earlier day has its own file.
const fileFor = (date: string, today: string) => (date >= today ? LATEST_FILE : date)

export function createCentralBank(
  { id, home }: CentralBank,
  fetchFn: typeof fetch = (input, init) => fetch(input, init),
): RateProvider {
  // The bank's `first_date` from its meta.json, once a read has given one: a backfill of earlier
  // years in the repo is used without a change here. One shared lookup per bank: the service's
  // own read of the meta.json (`fetchLastDate`) feeds it, concurrent callers join the one in
  // flight, and a read that failed or named no `first_date` settles to the default start and is
  // tried again no sooner than RETRY_FAILED_FETCH_MS after it, however many days and years ask.
  let firstDate: string | null = null
  let lookup: { done: Promise<void>; at: number; settled: boolean } | null = null
  const learn = (body: unknown): void => {
    const { first_date: first } = (body ?? {}) as Record<string, unknown>
    if (typeof first === 'string' && isCalendarDate(first)) firstDate = first
  }
  const metaUrl = `${RATES_REPO_URL}/${id}/meta.json`
  const startsOn = () => firstDate ?? RATES_REPO_FIRST_DATE
  /** Before the start the app knows: looks the meta.json up (shared), in case the bank starts earlier. */
  async function startsBefore(date: string): Promise<boolean> {
    if (date >= startsOn()) return false
    if (firstDate === null) {
      if (!lookup || (lookup.settled && Date.now() - lookup.at >= RETRY_FAILED_FETCH_MS)) {
        const mine = {
          at: Date.now(),
          settled: false,
          done: Promise.resolve(),
        }
        mine.done = downloadRateFile(fetchFn, [metaUrl], true)
          .then(learn, () => {
            // Unreadable: the default start stands.
          })
          .finally(() => {
            mine.settled = true
            mine.at = Date.now()
          })
        lookup = mine
      }
      await lookup.done
    }
    return date < startsOn()
  }
  return {
    id,
    priority: PROVIDER_LEVELS[id]!,
    fileFor,
    async fetchDay(date, today) {
      if (await startsBefore(date)) return []
      const tag = fileFor(date, today)
      const url = `${RATES_REPO_URL}/${id}/${tag}/currencies/${home.toLowerCase()}.json`
      const body = await downloadRateFile(fetchFn, [url], tag === LATEST_FILE)
      return body === null ? [] : [parseRateFile(body, home, id)]
    },
    async fetchYear(year, today) {
      if (await startsBefore(`${String(year).padStart(4, '0')}-12-31`)) return []
      const url = `${RATES_REPO_URL}/${id}/years/${year}/currencies/${home.toLowerCase()}.json`
      // Only the current year's file still grows; earlier ones may be cached.
      const body = await downloadRateFile(fetchFn, [url], String(year) === today.slice(0, 4))
      return body === null ? [] : parseYearFile(body, home, id)
    },
    // `last_date` is the UTC day of the repo's last run for the bank, not of
    // the bank's last publication, so it moves on weekends and holidays too.
    async fetchLastDate() {
      let body: unknown
      try {
        body = await downloadRateFile(fetchFn, [metaUrl], true)
      } catch (e) {
        lookup = { done: Promise.resolve(), at: Date.now(), settled: true }
        throw e
      }
      learn(body)
      lookup = { done: Promise.resolve(), at: Date.now(), settled: true }
      const { last_date: last } = (body ?? {}) as Record<string, unknown>
      return typeof last === 'string' && isCalendarDate(last) ? last : null
    },
  }
}
