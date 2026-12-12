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

/**
 * SQL: the ids of the rows whose transaction is deleted: every row's id (its
 * primary key's index) except the live transactions' (a covering index of
 * the live rows, migration 006). Transactions are only ever soft-deleted, so
 * a row whose transaction is not live is one whose transaction is deleted.
 * Neither read touches the transactions table (final review R4); an ORDER
 * BY would make SQLite walk that table in id order, so the caller sorts.
 */
export const DELETED_WITH_COUNTS = `
  SELECT id FROM budget_counts
  EXCEPT
  SELECT id FROM transactions WHERE deleted_at_utc IS NULL`

export class SqliteBudgetCountsRepository implements BudgetCountsRepository {
  constructor(
    private db: Database,
    private now: Clock,
  ) {}

  async list(): Promise<BudgetCounts[]> {
    const rows = await this.db.exec<CountsRow>('SELECT * FROM budget_counts ORDER BY id')
    return rows.map(rowToCounts)
  }

  async deletedTransactionIds(): Promise<UUID[]> {
    const rows = await this.db.exec<{ id: string }>(DELETED_WITH_COUNTS)
    return rows.map((row) => uuidFromColumn(row.id)).sort()
  }

  async withRows(ids: readonly UUID[]): Promise<UUID[]> {
    if (ids.length === 0) return []
    const rows = await this.db.exec<{ id: string }>(
      'SELECT id FROM budget_counts WHERE id IN (SELECT value FROM json_each(?))',
      [JSON.stringify(ids)],
    )
    return rows.map((row) => uuidFromColumn(row.id))
  }

  /**
   * The rows as `writeCountsIn` writes each, in one database transaction of
   * two statements whatever their number: the ones that differ from the
   * stored rows are found first (a read), and only when there are any are
   * they upserted, the upsert itself again leaving equal rows alone. So a
   * caller whose copy of the stored rows is stale writes nothing that is
   * already right. The caller sizes the batches: the lock is held throughout
   * (the store writes 500 rows at a time, final review I4). The text is
   * compared as `countValuesToColumns` writes it, on every device.
   */
  async write(rows: readonly { id: UUID; values: BudgetCountValues }[]): Promise<number> {
    if (rows.length === 0) return 0
    const now = instantToColumn(this.now())
    const json = JSON.stringify(
      rows.map(({ id, values }) => ({ id, ...countValuesToColumns(values) })),
    )
    return this.db.transaction(async (tx) => {
      const [{ n }] = (await tx.exec<{ n: number }>(`SELECT count(*) AS n FROM (${CHANGED_ROWS})`, [
        json,
      ])) as [{ n: number }]
      if (n === 0) return 0
      const { changes } = await tx.run(
        `INSERT INTO budget_counts (id, counted, not_counted, created_at_utc, updated_at_utc)
         SELECT id, counted, not_counted, ?, ? FROM (${CHANGED_ROWS}) WHERE true
         ON CONFLICT (id) DO UPDATE
           SET counted = excluded.counted,
               not_counted = excluded.not_counted,
               updated_at_utc = excluded.updated_at_utc
           WHERE counted IS NOT excluded.counted OR not_counted IS NOT excluded.not_counted`,
        [now, now, json],
      )
      return changes
    })
  }
}

/**
 * SQL: the rows of the JSON array bound to it (`{id, counted, not_counted}`,
 * as the columns' text) that would change `budget_counts`: a missing row with
 * values (a missing one with none stays missing), or a stored row whose
 * values differ.
 */
const CHANGED_ROWS = `
  SELECT json_extract(r.value, '$.id') AS id,
         json_extract(r.value, '$.counted') AS counted,
         json_extract(r.value, '$.not_counted') AS not_counted
  FROM json_each(?) AS r
  LEFT JOIN budget_counts AS c ON c.id = json_extract(r.value, '$.id')
  WHERE CASE
          WHEN c.id IS NULL THEN json_extract(r.value, '$.counted') <> '[]'
                              OR json_extract(r.value, '$.not_counted') <> '[]'
          ELSE c.counted IS NOT json_extract(r.value, '$.counted')
            OR c.not_counted IS NOT json_extract(r.value, '$.not_counted')
        END`
