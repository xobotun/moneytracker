import { ruleNamesAccount } from '@/aggregation/ruleReferences'
import type { RuleNode } from '@/aggregation/types'
import type { SqlExecutor } from './Database'
import type { ShortId } from './shortId'

// Accounts named inside the budget tables' histories (migration 008, data
// design §6): a budget's rule and its `into_accounts`, a payday month's salary
// rule, in any entry. Such an account cannot be deleted
// (`AccountsRepository.softDelete`). Tag ids in the same histories are
// rewritten by a tag merge (./tagReferences.ts).

type Fields = Record<string, unknown>

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The `set` of each entry of a `history` column (data design §2). A value
 * that is not a list gives none, and an element that is no entry is skipped:
 * the JSON is valid (a CHECK), but nothing guarantees its shape.
 */
function entrySets(history: string): Fields[] {
  const entries: unknown = JSON.parse(history)
  if (!Array.isArray(entries)) return []
  return entries.flatMap((entry: unknown) =>
    isFields(entry) && isFields(entry.set) ? [entry.set] : [],
  )
}

/** Whether `rule`, read from stored JSON, names the account. */
function names(rule: unknown, accountId: ShortId): boolean {
  return isFields(rule) && ruleNamesAccount(rule as RuleNode, accountId)
}

/**
 * Names of the live budgets (a rule or into_accounts in any history entry)
 * and named periods (a salary rule in any entry) naming the account, sorted.
 * Archived ones count: their past periods still go by those rules.
 */
export async function namesNamingAccount(ex: SqlExecutor, accountId: ShortId): Promise<string[]> {
  const budgets = await ex.exec<{ name: string; history: string }>(
    'SELECT name, history FROM budgets WHERE deleted_at_utc IS NULL',
  )
  const periods = await ex.exec<{ name: string; history: string }>(
    'SELECT name, history FROM budget_periods WHERE deleted_at_utc IS NULL',
  )
  const naming = [
    ...budgets.filter((row) =>
      entrySets(row.history).some(
        (set) =>
          names(set.rule, accountId) ||
          (Array.isArray(set.into_accounts) && set.into_accounts.includes(accountId)),
      ),
    ),
    ...periods.filter((row) =>
      entrySets(row.history).some(
        (set) => isFields(set.salary) && names(set.salary.rule, accountId),
      ),
    ),
  ]
  return naming.map((row) => row.name).sort((a, b) => a.localeCompare(b))
}
