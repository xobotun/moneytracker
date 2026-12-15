import { isCalendarDate } from '../dates'
import { PROVIDER_LEVELS } from '../levels'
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
 * The repo's history starts here (`first_date` in every bank's `meta.json`, checked 2026-12-15;
 * the repo's README says 2019-12-24, which its data does not hold); a date it does not hold
 * answers 404.
 */
export const RATES_REPO_FIRST_DATE = '2022-01-01'

/** The first calendar year the repo has a year file for. */
const RATES_REPO_FIRST_YEAR = 2022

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
  return {
    id,
    priority: PROVIDER_LEVELS[id]!,
    fileFor,
    async fetchDay(date, today) {
      if (date < RATES_REPO_FIRST_DATE) return []
      const tag = fileFor(date, today)
      const url = `${RATES_REPO_URL}/${id}/${tag}/currencies/${home.toLowerCase()}.json`
      const body = await downloadRateFile(fetchFn, [url], tag === LATEST_FILE)
      return body === null ? [] : [parseRateFile(body, home, id)]
    },
    async fetchYear(year, today) {
      if (year < RATES_REPO_FIRST_YEAR) return []
      const url = `${RATES_REPO_URL}/${id}/years/${year}/currencies/${home.toLowerCase()}.json`
      // Only the current year's file still grows; earlier ones may be cached.
      const body = await downloadRateFile(fetchFn, [url], String(year) === today.slice(0, 4))
      return body === null ? [] : parseYearFile(body, home, id)
    },
    // `last_date` is the UTC day of the repo's last run for the bank, not of
    // the bank's last publication, so it moves on weekends and holidays too.
    async fetchLastDate() {
      const body = await downloadRateFile(fetchFn, [`${RATES_REPO_URL}/${id}/meta.json`], true)
      const { last_date: last } = (body ?? {}) as Record<string, unknown>
      return typeof last === 'string' && isCalendarDate(last) ? last : null
    },
  }
}
