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

interface Held {
  rate: number
  date: string
  provider: string
}

/** The held row for a pair of different currencies, either direction, and whether it is inverted. */
type Lookup = (from: string, to: string) => { held: Held; inverted: boolean } | null

export class RateTable {
  private constructor(private readonly find: Lookup) {}

  static readonly empty = new RateTable(() => null)

  /**
   * A table over applied rates of any days (pairs stored alphabetically): per
   * pair, the newest row that has a rate.
   */
  static fromApplied(rows: readonly AppliedRate[]): RateTable {
    const rates = new Map<string, Held>()
    for (const r of rows) {
      if (r.rate === null) continue
      const key = `${r.currency_a}>${r.currency_b}`
      const held = rates.get(key)
      if (!held || r.date > held.date)
        rates.set(key, { rate: r.rate, date: r.date, provider: r.provider ?? 'unknown' })
    }
    return new RateTable((from, to) => {
      const inverted = from > to
      const held = rates.get(inverted ? `${to}>${from}` : `${from}>${to}`)
      return held === undefined ? null : { held, inverted }
    })
  }

  /** `value` of `from` in `to`, or null when there is no rate for the pair. */
  convert(value: number, from: string, to: string): number | null {
    if (from === to) return value
    const found = this.find(from, to)
    if (found === null) return null
    return value * (found.inverted ? 1 / found.held.rate : found.held.rate)
  }

  /**
   * The applied row a conversion between the two currencies uses (the same
   * lookup as `convert`, either direction): its date and provider. A table
   * holds direct rows only — a cross of two rows is already one row, with
   * 'p1+p2' as its provider — so there is nothing to combine here. Null when
   * `convert` has no rate; for one currency, null as well (no rate is used).
   */
  source(from: string, to: string): { date: string; provider: string } | null {
    if (from === to) return null
    const found = this.find(from, to)
    return found === null ? null : { date: found.held.date, provider: found.held.provider }
  }
}
