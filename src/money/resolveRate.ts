import type { AppliedRate, ExchangeRate } from '@/db/types'
import { addDays } from './dates'
import { MANUAL_PROVIDER, rankOf } from './levels'
import { levelOf, topLevel, type RateProvider } from './providers'

// How the rate for a currency pair on a day is chosen from the reference rates
// (see docs/plans/2026-10-25-exchange-rates-decisions.md):
//
//   - Provider levels are tried in priority order; the first level that can
//     answer wins, even when a lower level has a direct rate.
//   - Within a level, a direct rate (a row whose base is one currency of the
//     pair and that lists the other, either way round) beats a cross through
//     one intermediate currency. The two legs of a cross may come from
//     different providers of the level.
//   - The newest rate on or before the day counts, up to LOOKBACK_DAYS back.
//   - A central bank the rates repo stopped updating gives nothing for the
//     days after its last update (countsOn).

export const LOOKBACK_DAYS = 7

/**
 * How many days the current UTC date may be past a source's last update (a
 * central bank's `last_date` in the rates repo's `meta.json`: the UTC day of
 * the repo's last run for it, which moves on days the bank does not publish
 * too) while the source still counts for the days after it. The repo runs at
 * least once every UTC day; 2 allows for a whole lost UTC day (RATES-04.13).
 */
export const ALIVE_DAYS = 2

/**
 * Whether a source counts for `date`: always for the days up to its last
 * update `lastDate`; for the days after it only while the UTC date `utcDay` is
 * at most ALIVE_DAYS past it. A source that does not say (null) always counts.
 * The UTC date, never the device's: a device up to 14 h ahead of UTC would
 * drop every bank each morning (RATES-04.13).
 */
export function countsOn(date: string, lastDate: string | null, utcDay: string): boolean {
  return lastDate === null || date <= lastDate || utcDay <= addDays(lastDate, ALIVE_DAYS)
}

/** A resolved rate: `rate` units of the second currency per one of the first. */
export interface Resolution {
  rate: number
  /** The provider, or 'p1+p2' for a cross whose legs come from two. */
  provider: string
  /** The intermediate currency of a cross; null for a direct rate. */
  via: string | null
  /** The day the data comes from; for a cross, its older leg's. */
  referenceDate: string
}

interface Edge {
  rate: number
  provider: string
  date: string
}

/** Direct rates from → to, the newest per pair, from one level's rows. */
function edgesOf(
  rows: readonly ExchangeRate[],
  order: readonly string[],
): Map<string, Map<string, Edge>> {
  const sorted = [...rows].sort((x, y) =>
    x.date === y.date
      ? order.indexOf(x.provider) - order.indexOf(y.provider)
      : x.date < y.date
        ? 1
        : -1,
  )
  const edges = new Map<string, Map<string, Edge>>()
  const add = (from: string, to: string, edge: Edge) => {
    let out = edges.get(from)
    if (!out) edges.set(from, (out = new Map()))
    if (!out.has(to)) out.set(to, edge)
  }
  for (const row of sorted) {
    for (const [code, value] of Object.entries(row.rates)) {
      if (code === row.base_currency || !Number.isFinite(value) || value <= 0) continue
      add(row.base_currency, code, { rate: value, provider: row.provider, date: row.date })
      add(code, row.base_currency, { rate: 1 / value, provider: row.provider, date: row.date })
    }
  }
  return edges
}

/** `from` → `to` on `date` from the rows of the providers at `level` alone. */
export function resolveAtLevel(
  date: string,
  from: string,
  to: string,
  rows: readonly ExchangeRate[],
  providers: readonly RateProvider[],
  level: number,
): Resolution | null {
  const ids = providers.filter((p) => p.priority === level).map((p) => p.id)
  const earliest = addDays(date, -LOOKBACK_DAYS)
  const inWindow = rows.filter(
    (r) => ids.includes(r.provider) && r.date >= earliest && r.date <= date,
  )
  const edges = edgesOf(inWindow, ids)

  const direct = edges.get(from)?.get(to)
  if (direct) {
    return { rate: direct.rate, provider: direct.provider, via: null, referenceDate: direct.date }
  }

  let best: Resolution | null = null
  for (const [via, first] of edges.get(from) ?? []) {
    const second = via === to ? undefined : edges.get(via)?.get(to)
    if (!second) continue
    const referenceDate = first.date < second.date ? first.date : second.date
    // The freshest cross wins; on a tie, the alphabetically first intermediate.
    if (
      best &&
      (referenceDate < best.referenceDate ||
        (referenceDate === best.referenceDate && via > best.via!))
    ) {
      continue
    }
    best = {
      rate: first.rate * second.rate,
      provider:
        first.provider === second.provider
          ? first.provider
          : `${first.provider}+${second.provider}`,
      via,
      referenceDate,
    }
  }
  return best
}

/**
 * Whether a stored row can no longer improve, whatever the library holds: a
 * manual row, or a direct rate from the top level published on its own day.
 * Any other row, a rate taken from an earlier day included, is resolved again
 * when asked: from the library first, downloading only the day's files the
 * library does not hold in full (RateService; RATES-04.12). The SQL of
 * `AppliedRatesRepository.listOlderWithNewData` mirrors this.
 */
export function isFinal(row: AppliedRate, providers: readonly RateProvider[]): boolean {
  if (row.provider === MANUAL_PROVIDER) return true
  return (
    row.rate !== null &&
    row.via === null &&
    row.reference_date === row.date &&
    levelOf(row.provider, providers) === topLevel(providers)
  )
}

/**
 * Whether `candidate` should replace the stored row: by `rankOf` (never a
 * manual row; always an empty one; a better level, then direct over cross),
 * then a newer reference date — so a row never downgrades. The rank is the
 * one sync conflicts use, so the two never disagree.
 */
export function isBetter(
  candidate: Resolution,
  current: AppliedRate | null,
  providers: readonly RateProvider[],
): boolean {
  if (current === null) return true
  const level = (provider: string) => levelOf(provider, providers)
  const rankNew = rankOf(candidate, level)
  const rankOld = rankOf(current, level)
  if (rankNew !== rankOld) return rankNew > rankOld
  return candidate.referenceDate > (current.reference_date ?? '')
}
