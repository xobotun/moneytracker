import { getDatabase } from '@/db/init'
import { createSqliteBudgetRepositories } from '@/db/repositories/budgets'
import type { BudgetRepositories } from './repository'

// Where the app gets the budget repositories: the SQLite ones
// (src/db/repositories/budgets/) over the app's database, built on first use,
// so the database is opened (initDatabase) by then.

let current: BudgetRepositories | null = null

/** The budget repositories over the app's database, built on first use. */
export function getBudgetRepositories(): BudgetRepositories {
  current ??= createSqliteBudgetRepositories(getDatabase())
  return current
}

/** Installs `repos` (tests); null builds them again over the app's database on the next use. */
export function setBudgetRepositories(repos: BudgetRepositories | null): void {
  current = repos
}
