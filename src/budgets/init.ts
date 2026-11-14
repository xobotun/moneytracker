import { createMemoryBudgetRepositories } from './memoryRepositories'
import type { BudgetRepositories } from './repository'

// Where the app gets the budget repositories. Step 2 swaps the SQLite
// implementation in here; src/db/init.ts stays untouched until then.

let current: BudgetRepositories | null = null

/** The budget repositories: the in-memory ones, created on first use. */
export function getBudgetRepositories(): BudgetRepositories {
  current ??= createMemoryBudgetRepositories()
  return current
}

/** Installs `repos`; null goes back to fresh in-memory ones on the next use (tests). */
export function setBudgetRepositories(repos: BudgetRepositories | null): void {
  current = repos
}
