import type { ExchangeRate } from '@/db/types'
import { CENTRAL_BANKS, createCentralBank } from './providers/centralBanks'
import { createFawazahmed0 } from './providers/fawazahmed0'
import { LATEST_FILE } from './providers/rateFile'
import { MANUAL_PROVIDER } from './levels'

/** A reference-rate row as a provider publishes it, before it is stored. */
export type ExchangeRateInput = Omit<
  ExchangeRate,
  'id' | 'created_at_utc' | 'updated_at_utc' | 'deleted_at_utc'
>

/**
 * A source of reference rates. Providers are asked in `priority` order, lower
 * first; providers with the same priority form one level, and a level answers
 * as a whole (see resolveRate). The numbers come from PROVIDER_LEVELS
 * (levels.ts): manual 0, central banks 10, fawazahmed0 20, openexchangerates 30.
 */
export interface RateProvider {
  readonly id: string
  readonly priority: number
  /**
   * The rows it publishes for `date` (for a recent date, its newest ones, dated
   * as published); [] when it has none. Rejects on network or server errors.
   * `today` is the device's date.
   */
  fetchDay(date: string, today: string): Promise<ExchangeRateInput[]>
  /**
   * The file `fetchDay` downloads for `date`: LATEST_FILE for the newest one,
   * which changes, or the date itself, whose file never does. Dates served by
   * one file share one download. Without it: LATEST_FILE for today and later.
   */
  fileFor?(date: string, today: string): string
  /**
   * Every publication of calendar `year`, one row per publication day (the
   * rates repo's year file); [] when the file does not exist. Rejects on
   * network or server errors. Providers without year files omit it.
   */
  fetchYear?(year: number, today: string): Promise<ExchangeRateInput[]>
  /**
   * The UTC day the source last updated its files (the rates repo's
   * `last_date` in the bank's `meta.json`); null when it does not say. Rejects
   * on network or server errors. Without it, or with null, the provider counts
   * for every day; with it, it gives nothing for the days after it once the
   * UTC date is ALIVE_DAYS past it (`countsOn`, RATES-04.13).
   */
  fetchLastDate?(): Promise<string | null>
}

/** The file `provider` serves `date` from (see RateProvider.fileFor). */
export function fileOf(provider: RateProvider, date: string, today: string): string {
  return provider.fileFor?.(date, today) ?? (date >= today ? LATEST_FILE : date)
}

/**
 * The level of the provider named in a rate: 0 for manual, the first of
 * 'p1+p2' for a cross over two, Infinity for none or an unknown one.
 */
export function levelOf(provider: string | null, providers: readonly RateProvider[]): number {
  if (provider === null) return Infinity
  if (provider === MANUAL_PROVIDER) return 0
  const first = provider.split('+')[0]
  return providers.find((p) => p.id === first)?.priority ?? Infinity
}

/**
 * The providers the app asks (their priorities order them; within a level,
 * this order breaks a tie between two equally fresh direct rates).
 */
export const PROVIDERS: readonly RateProvider[] = [
  ...CENTRAL_BANKS.map((bank) => createCentralBank(bank)),
  createFawazahmed0(),
]

/** The best level the providers offer (manual aside). */
export function topLevel(providers: readonly RateProvider[]): number {
  return Math.min(...providers.map((p) => p.priority))
}
