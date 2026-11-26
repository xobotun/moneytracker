import type { AppliedRate } from '@/db/types'
import { RateTable } from './rates'

// Rate tables for many days at once: a budget gauge converts years of
// transactions, each at the rate of the day it happened. Each day's table is
// what `RateTable` over the rows up to that day would be, built from one
// loaded list of applied rates instead of one query per day.

export class RateHistory {
  private readonly memo = new Map<string, RateTable>()

  private constructor(
    /** Per pair (`a>b`), its rows that have a rate, oldest first. */
    private readonly byPair: ReadonlyMap<string, readonly AppliedRate[]>,
    /** `date|a|b` of every row that has a rate. */
    private readonly own: ReadonlySet<string>,
  ) {}

  static fromApplied(rows: readonly AppliedRate[]): RateHistory {
    const byPair = new Map<string, AppliedRate[]>()
    const own = new Set<string>()
    for (const r of rows) {
      if (r.rate === null) continue
      const key = `${r.currency_a}>${r.currency_b}`
      const list = byPair.get(key)
      if (list) list.push(r)
      else byPair.set(key, [r])
      own.add(`${r.date}|${key}`)
    }
    for (const list of byPair.values())
      list.sort((p, q) => (p.date < q.date ? -1 : p.date > q.date ? 1 : 0))
    return new RateHistory(byPair, own)
  }

  /** Each pair's newest row with a rate dated on or before `day`. */
  tableFor(day: string): RateTable {
    let table = this.memo.get(day)
    if (!table) {
      const newest: AppliedRate[] = []
      for (const list of this.byPair.values()) {
        // Binary search for the last row dated <= day.
        let lo = 0
        let hi = list.length
        while (lo < hi) {
          const mid = (lo + hi) >> 1
          if (list[mid]!.date <= day) lo = mid + 1
          else hi = mid
        }
        if (lo > 0) newest.push(list[lo - 1]!)
      }
      table = RateTable.fromApplied(newest)
      this.memo.set(day, table)
    }
    return table
  }

  /** Whether the pair (either order) has a row with a rate dated exactly `day`. */
  hasOwn(day: string, x: string, y: string): boolean {
    return this.own.has(x < y ? `${day}|${x}>${y}` : `${day}|${y}>${x}`)
  }
}
