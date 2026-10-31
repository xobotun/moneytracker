import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import type { Database, SqlExecutor } from '../Database'
import { recalculateBalances, sumsAfter } from '../balances'
import { TransactionsRepository } from '../repositories/TransactionsRepository'
import { asShortId } from '../shortId'

// The balance rebuild and one account's legs read every leg of an account. They
// must be served by covering indexes (no row lookup per leg): on the async
// wa-sqlite build every table row fetched through an index is a page access,
// which made a rebuild cost ~110 ms per 8,600 legs of one account. The plan is
// read from the SQL the code really runs, so a changed query that stops using
// the index fails here.
describe('covering indexes for balances and legs', () => {
  let db: Database

  beforeEach(async () => {
    db = await newMigratedDb()
  })
  afterEach(async () => {
    await db.close()
  })

  /** The queries `run` sends, each with its parameters. */
  async function sqlOf(run: (spy: Database) => Promise<unknown>) {
    const seen: { sql: string; params: unknown[] }[] = []
    const spy = new Proxy(db, {
      get(target, prop) {
        if (prop === 'exec') {
          return (sql: string, params: unknown[] = []) => {
            seen.push({ sql, params })
            return target.exec(sql, params)
          }
        }
        if (prop === 'transaction') {
          return (fn: (tx: SqlExecutor) => Promise<unknown>) =>
            target.transaction((tx) =>
              fn({
                exec: (sql, params = []) => {
                  seen.push({ sql, params })
                  return tx.exec(sql, params)
                },
                run: (sql, params) => tx.run(sql, params),
              }),
            )
        }
        const value = Reflect.get(target, prop, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
    }) as Database
    await run(spy)
    return seen
  }

  async function plan(q: { sql: string; params: unknown[] }): Promise<string> {
    const rows = await db.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${q.sql}`, q.params)
    return rows.map((r) => r.detail).join('\n')
  }

  /** Every plan line that reads `transactions`. */
  const reads = (p: string) => p.split('\n').filter((l) => /transactions/.test(l))

  /** The plan lines that read `transactions` but not through a covering leg index; none expected. */
  function notCovered(p: string): string[] {
    const lines = reads(p)
    expect(lines.length).toBeGreaterThan(0)
    return lines.filter((l) => !/USING COVERING INDEX idx_transactions_(from|to)_legs/.test(l))
  }

  const a = asShortId('aaaaaaaaaaaa')
  const b = asShortId('bbbbbbbbbbbb')

  it('recalculateBalances of one account reads its legs from covering indexes', async () => {
    const seen = await sqlOf((spy) => recalculateBalances(spy, [a]))
    const sums = seen.find((q) => /SUM\(/.test(q.sql))!
    expect(notCovered(await plan(sums))).toEqual([])
  })

  it('recalculateBalances of two accounts (a transfer) reads covering indexes', async () => {
    const seen = await sqlOf((spy) => recalculateBalances(spy, [a, b]))
    const sums = seen.find((q) => /SUM\(/.test(q.sql))!
    expect(notCovered(await plan(sums))).toEqual([])
  })

  it('recalculateBalances of every account reads covering indexes', async () => {
    const seen = await sqlOf((spy) => recalculateBalances(spy))
    const sums = seen.find((q) => /SUM\(/.test(q.sql))!
    expect(notCovered(await plan(sums))).toEqual([])
  })

  it('sumsAfter stays an index range seek', async () => {
    const seen = await sqlOf((spy) => sumsAfter(spy, '2026-10-31'))
    const p = await plan(seen[0]!)
    expect(reads(p).length).toBeGreaterThan(0)
    for (const line of reads(p)) expect(line).toMatch(/USING (COVERING )?INDEX idx_/)
  })

  it('accountLegs reads one account from covering indexes', async () => {
    const seen = await sqlOf((spy) => new TransactionsRepository(spy).accountLegs(a))
    expect(notCovered(await plan(seen[0]!))).toEqual([])
  })
})
