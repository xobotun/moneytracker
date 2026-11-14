import type { Database, SqlExecutor } from '../../Database'
import type { BudgetCounts, BudgetCountValues } from '../../types'
import type { ShortId } from '../../shortId'
import type { UUID } from '../../uuid'
import {
  countValuesFromRow,
  countValuesToColumns,
  instantFromColumn,
  instantFromNullableColumn,
  instantToColumn,
  uuidFromColumn,
} from '../../columnMappers'
import type { BudgetCountsRepository } from '@/budgets/repository'
import type { Clock } from './budgets'

// The `budget_counts` table (migration 008, data design §5): per transaction,
// the budgets it counted in and those that matched but did not count it.
// Derived and never shown; every device computes the same rows. A row is
// written only when its values change, and never deleted: a transaction that
// counts nowhere any more keeps its row with empty lists, and one that never
// counted anywhere gets none.

type CountsRow = {
  id: string
  counted: string
  not_counted: string
  created_at_utc: string
  updated_at_utc: string
  deleted_at_utc: string | null
}

/** A transaction that no budget counts or matched. */
export const EMPTY_COUNTS: BudgetCountValues = Object.freeze({
  counted: Object.freeze([]) as unknown as ShortId[],
  not_counted: Object.freeze([]) as unknown as BudgetCountValues['not_counted'],
})

/** The same budgets, in the same order, with the same reasons. */
export function sameCounts(a: BudgetCountValues, b: BudgetCountValues): boolean {
  const x = countValuesToColumns(a)
  const y = countValuesToColumns(b)
  return x.counted === y.counted && x.not_counted === y.not_counted
}

/**
 * Inserts, updates or leaves the transaction's row, on a database transaction
 * the caller holds, stamping `now` (an ISO instant); never deletes. A missing
 * row with empty values stays missing. Returns whether it wrote.
 */
export async function writeCountsIn(
  tx: SqlExecutor,
  id: UUID,
  values: BudgetCountValues,
  now: string,
): Promise<boolean> {
  const rows = await tx.exec<CountsRow>('SELECT * FROM budget_counts WHERE id = ?', [id])
  const row = rows[0]
  const columns = countValuesToColumns(values)
  if (row === undefined) {
    if (sameCounts(values, EMPTY_COUNTS)) return false
    await tx.run(
      `INSERT INTO budget_counts (id, counted, not_counted, created_at_utc, updated_at_utc)
       VALUES (?, ?, ?, ?, ?)`,
      [id, columns.counted, columns.not_counted, now, now],
    )
    return true
  }
  if (sameCounts(values, countValuesFromRow(row))) return false
  await tx.run(
    'UPDATE budget_counts SET counted = ?, not_counted = ?, updated_at_utc = ? WHERE id = ?',
    [columns.counted, columns.not_counted, now, id],
  )
  return true
}

function rowToCounts(row: CountsRow): BudgetCounts {
  return {
    id: uuidFromColumn(row.id),
    ...countValuesFromRow(row),
    created_at_utc: instantFromColumn(row.created_at_utc),
    updated_at_utc: instantFromColumn(row.updated_at_utc),
    deleted_at_utc: instantFromNullableColumn(row.deleted_at_utc),
  }
}

export class SqliteBudgetCountsRepository implements BudgetCountsRepository {
  constructor(
    private db: Database,
    private now: Clock,
  ) {}

  async list(): Promise<BudgetCounts[]> {
    const rows = await this.db.exec<CountsRow>('SELECT * FROM budget_counts ORDER BY id')
    return rows.map(rowToCounts)
  }

  async write(rows: readonly { id: UUID; values: BudgetCountValues }[]): Promise<number> {
    if (rows.length === 0) return 0
    const now = instantToColumn(this.now())
    return this.db.transaction(async (tx) => {
      let written = 0
      for (const { id, values } of rows) {
        if (await writeCountsIn(tx, id, values, now)) written++
      }
      return written
    })
  }
}
