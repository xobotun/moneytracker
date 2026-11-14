import type { Database } from '../../Database'
import type { BudgetOverride } from '../../types'
import type { ShortId } from '../../shortId'
import { nameBasedId, type UUID } from '../../uuid'
import {
  instantFromColumn,
  instantFromNullableColumn,
  instantToColumn,
  shortIdFromColumn,
  uuidFromColumn,
} from '../../columnMappers'
import type { BudgetOverridesRepository } from '@/budgets/repository'
import type { Clock } from './budgets'

// The `budget_overrides` table (migration 008): a transaction counted in a
// budget whatever its rule, or left out of it. One row per pair, with a
// name-based id, so the same pair set on two devices merges into one row;
// back to the rule is a soft delete, and setting it again revives the row.

type OverrideRow = {
  id: string
  budget_id: string
  transaction_id: string
  force: 'in' | 'out'
  created_at_utc: string
  updated_at_utc: string
  deleted_at_utc: string | null
}

function rowToOverride(row: OverrideRow): BudgetOverride {
  return {
    id: uuidFromColumn(row.id),
    budget_id: shortIdFromColumn(row.budget_id),
    transaction_id: uuidFromColumn(row.transaction_id),
    force: row.force,
    created_at_utc: instantFromColumn(row.created_at_utc),
    updated_at_utc: instantFromColumn(row.updated_at_utc),
    deleted_at_utc: instantFromNullableColumn(row.deleted_at_utc),
  }
}

export class SqliteBudgetOverridesRepository implements BudgetOverridesRepository {
  constructor(
    private db: Database,
    private now: Clock,
  ) {}

  private stamp(): string {
    return instantToColumn(this.now())
  }

  async list(): Promise<BudgetOverride[]> {
    const rows = await this.db.exec<OverrideRow>(
      `SELECT * FROM budget_overrides WHERE deleted_at_utc IS NULL
       ORDER BY budget_id, transaction_id`,
    )
    return rows.map(rowToOverride)
  }

  async set(budgetId: ShortId, transactionId: UUID, force: 'in' | 'out'): Promise<void> {
    const id = nameBasedId('budget_overrides', budgetId, transactionId)
    await this.db.transaction(async (tx) => {
      const rows = await tx.exec<OverrideRow>('SELECT * FROM budget_overrides WHERE id = ?', [id])
      const row = rows[0]
      const stamp = this.stamp()
      if (row === undefined) {
        await tx.run(
          `INSERT INTO budget_overrides (id, budget_id, transaction_id, force, created_at_utc, updated_at_utc)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [id, budgetId, transactionId, force, stamp, stamp],
        )
        return
      }
      if (row.deleted_at_utc === null && row.force === force) return
      await tx.run(
        `UPDATE budget_overrides SET force = ?, deleted_at_utc = NULL, updated_at_utc = ?
         WHERE id = ?`,
        [force, stamp, id],
      )
    })
  }

  async clear(budgetId: ShortId, transactionId: UUID): Promise<void> {
    const id = nameBasedId('budget_overrides', budgetId, transactionId)
    await this.db.transaction(async (tx) => {
      const rows = await tx.exec<{ id: string }>(
        'SELECT id FROM budget_overrides WHERE id = ? AND deleted_at_utc IS NULL',
        [id],
      )
      if (rows.length === 0) return
      const stamp = this.stamp()
      await tx.run(
        'UPDATE budget_overrides SET deleted_at_utc = ?, updated_at_utc = ? WHERE id = ?',
        [stamp, stamp, id],
      )
    })
  }
}
