import { describe, it, expect, afterEach, vi } from 'vitest'
import { startJourney, type Journey } from '@/test-utils/journey'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { addDemoTransactions } from '@/transactions/demoData'
import { addDemoBudgets } from '@/budgets/demoBudgets'
import { createSqliteBudgetRepositories } from '@/db/repositories/budgets'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { useBudgetsStore } from '@/stores/budgets'
import { readAgainAfterSync } from '@/syncRefresh'
import { isLocalChange } from '@/sync/localChange'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// After a sync merged rows in, the tab reads every store again (`readAgainAfterSync`): the
// accounts, tags, formats, home zone, the list and the budgets, which rewrite their counts. None of
// that may count as a local change, or every merge would set off a sync a minute later, and that
// one another (SYNC-13.9). The whole app over an in-memory database with demo data and budgets.

describe('the re-read after a sync', { timeout: 30_000 }, () => {
  let j: Journey | null = null
  afterEach(async () => {
    await j?.unmount()
    j = null
  })

  it('SYNC-13.9 reading every store again after a merge, the budget counts it rewrites included, writes no local change', async () => {
    j = await startJourney()
    const db = held.db!
    await addDemoTransactions(db, { now: new Date('2026-11-14T11:00:00Z'), count: 60 })
    const repos = createSqliteBudgetRepositories(db)
    await addDemoBudgets(
      repos,
      await new TagsRepository(db).listAll(),
      await new AccountsRepository(db).list(),
      '2026-11-14',
    )
    await j.goTo('/transactions')
    await j.waitForText('Demo')
    // A merge leaves the budget counts stale: drop them, so the re-read writes them all again.
    await db.run('DELETE FROM budget_counts')
    const written: string[] = []
    const stop = db.onWrite((sql) => {
      if (isLocalChange(sql)) written.push(sql)
    })
    let counts = 0
    const stopCounts = db.onWrite((sql) => {
      if (/budget_counts/i.test(sql)) counts++
    })
    try {
      await readAgainAfterSync()
      await useBudgetsStore().loadIfAny()
      await vi.waitFor(() => expect(counts).toBeGreaterThan(0), { timeout: 10_000 })
      await new Promise((resolve) => setTimeout(resolve, 200)) // background count writes settle

      expect(written).toEqual([])
    } finally {
      stop()
      stopCounts()
    }
  })
})
