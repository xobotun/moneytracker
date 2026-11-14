import type { Database, SqlExecutor } from '../../Database'
import { instantToColumn } from '../../columnMappers'
import type { BudgetRepositories, VersionChanges } from '@/budgets/repository'
import {
  SqliteBudgetsRepository,
  assertDistinctDays,
  replaceBudgetVersionsIn,
  type Clock,
} from './budgets'
import { SqliteBudgetPeriodsRepository, replacePeriodVersionsIn } from './periods'
import { SqliteBudgetGroupsRepository } from './groups'
import { SqliteBudgetMovesRepository } from './moves'
import { SqliteBudgetOverridesRepository } from './overrides'
import { SqliteBudgetCountsRepository } from './counts'

// The budget repositories over SQLite (migration 008), behind the interfaces
// of src/budgets/repository.ts. Every write stamps from `now` and writes
// nothing when nothing changes (an unchanged row keeps its updated_at_utc,
// which is part of the sync hash).

/** The budget repositories over `db`; `now` is the clock that stamps their writes. */
export function createSqliteBudgetRepositories(
  db: Database,
  now: Clock = () => new Date(),
): BudgetRepositories {
  return {
    budgets: new SqliteBudgetsRepository(db, now),
    periods: new SqliteBudgetPeriodsRepository(db, now),
    groups: new SqliteBudgetGroupsRepository(db, now),
    moves: new SqliteBudgetMovesRepository(db, now),
    overrides: new SqliteBudgetOverridesRepository(db, now),
    counts: new SqliteBudgetCountsRepository(db, now),
    async writeVersionsIn(tx: SqlExecutor, changes: VersionChanges): Promise<void> {
      // Every list is checked before anything is written.
      for (const versions of changes.budgets?.values() ?? []) assertDistinctDays(versions)
      for (const versions of changes.periods?.values() ?? []) assertDistinctDays(versions)
      const stamp = instantToColumn(now())
      for (const [id, versions] of changes.budgets ?? []) {
        await replaceBudgetVersionsIn(tx, id, versions, stamp)
      }
      for (const [id, versions] of changes.periods ?? []) {
        await replacePeriodVersionsIn(tx, id, versions, stamp)
      }
    },
  }
}
