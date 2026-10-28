import type { AppliedRate } from '@/db/types'

// The rates for converting amounts on screen: for each currency pair, the
// newest of the given `applied_rates` rows that has a rate — the rates
// resolved by the rules in docs/plans/2026-10-25-exchange-rates-decisions.md
// (see resolveRate.ts and rateService.ts), or the user's overrides. The rates
// store gives it each pair's newest rate up to today, so a pair today has no
// rate for yet (or none at all) shows the last one before, whatever its age.
//
// Converted amounts are approximations for display — never stored, never
// added to the money in an account.

type Lookup = (from: string, to: string) => number | null

export class RateTable {
  private constructor(
    /** Units of `to` per one `from`, or null; never asked for one currency. */
    private readonly rateOf: Lookup,
  ) {}

  static readonly empty = new RateTable(() => null)

  /**
   * A table over applied rates of any days (pairs stored alphabetically): per
   * pair, the newest row that has a rate.
   */
  static fromApplied(rows: readonly AppliedRate[]): RateTable {
    const rates = new Map<string, { rate: number; date: string }>()
    for (const r of rows) {
      if (r.rate === null) continue
      const key = `${r.currency_a}>${r.currency_b}`
      const held = rates.get(key)
      if (!held || r.date > held.date) rates.set(key, { rate: r.rate, date: r.date })
    }
    return new RateTable((from, to) => {
      const rate = from < to ? rates.get(`${from}>${to}`) : rates.get(`${to}>${from}`)
      if (rate === undefined) return null
      return from < to ? rate.rate : 1 / rate.rate
    })
  }

  /** `value` of `from` in `to`, or null when there is no rate for the pair. */
  convert(value: number, from: string, to: string): number | null {
    if (from === to) return value
    const rate = this.rateOf(from, to)
    return rate === null ? null : value * rate
  }
}
