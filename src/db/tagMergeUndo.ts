import type { SqlExecutor } from './Database'
import { MergeUndoStaleError } from './errors'

// The Undo record of a tag merge (TAGS-15). A merge rewrites rows in these
// tables (`tagReferences.ts` lists the columns); the record keeps each changed
// row whole, as it was and as the merge left it, so an Undo can put the old
// rows back exactly, timestamps included, and refuse when any of them is no
// longer as the merge left it. It lives in memory only, is never synced, and
// is dropped by a sync (the remote may hold the merge by then).

/** The tables a merge writes and the column that is each one's key. */
const TABLES = [
  ['tags', 'id'],
  ['location_details', 'tag_id'],
  ['merchant_details', 'tag_id'],
  ['journey_details', 'tag_id'],
  ['transactions', 'id'],
  ['accounts', 'id'],
  ['balance_corrections', 'id'],
  ['budgets', 'id'],
  ['budget_periods', 'id'],
  ['import_rules', 'id'],
] as const

type Row = Record<string, unknown>

/** One row a merge changed: whole as it was, and whole as the merge left it. */
type ChangedRow = { table: string; key: string; before: Row; after: Row }

/** One row a merge inserted (a details row the target had none of): as the merge left it. */
type InsertedRow = { table: string; key: string; after: Row }

/** What an Undo needs; opaque to callers. */
export type MergeUndo = {
  readonly rows: readonly ChangedRow[]
  readonly inserted: readonly InsertedRow[]
}

async function readTables(tx: SqlExecutor): Promise<Map<string, Row>> {
  const rows = new Map<string, Row>()
  for (const [table, key] of TABLES) {
    for (const row of await tx.exec<Row>(`SELECT * FROM ${table}`)) {
      rows.set(`${table}\u0000${String(row[key])}`, row)
    }
  }
  return rows
}

/** Runs `merge` and records the rows it changed. Both reads and the merge are inside `tx`. */
export async function recordMerge(tx: SqlExecutor, merge: () => Promise<void>): Promise<MergeUndo> {
  const before = await readTables(tx)
  await merge()
  const after = await readTables(tx)
  const rows: ChangedRow[] = []
  for (const [id, was] of before) {
    const now = after.get(id)
    if (now === undefined || JSON.stringify(now) === JSON.stringify(was)) continue
    const [table, key] = id.split('\u0000') as [string, string]
    rows.push({ table, key, before: was, after: now })
  }
  const inserted: InsertedRow[] = []
  for (const [id, now] of after) {
    if (before.has(id)) continue
    const [table, key] = id.split('\u0000') as [string, string]
    inserted.push({ table, key, after: now })
  }
  return { rows, inserted }
}

/** Puts the recorded rows back. Throws `MergeUndoStaleError` and writes nothing when any is not as the merge left it. */
export async function applyUndo(tx: SqlExecutor, undo: MergeUndo): Promise<void> {
  const keyOf = new Map<string, string>(TABLES)
  for (const { table, key, after } of [...undo.rows, ...undo.inserted]) {
    const keyColumn = keyOf.get(table)!
    const [row] = await tx.exec<Row>(`SELECT * FROM ${table} WHERE ${keyColumn} = ?`, [key])
    if (row === undefined || JSON.stringify(row) !== JSON.stringify(after)) {
      throw new MergeUndoStaleError()
    }
  }
  for (const { table, key, before } of undo.rows) {
    const keyColumn = keyOf.get(table)!
    const columns = Object.keys(before).filter((c) => c !== keyColumn)
    await tx.run(
      `UPDATE ${table} SET ${columns.map((c) => `${c} = ?`).join(', ')} WHERE ${keyColumn} = ?`,
      [...columns.map((c) => before[c]), key],
    )
  }
  // A row the merge inserted never left this device (Undo is offered before a
  // sync), so it is deleted outright: no tombstone to sync, no sync-base entry
  // to go stale. Nothing references a details row (its `tag_id` is its own key,
  // a reference to `tags`), so no foreign key blocks the DELETE.
  for (const { table, key } of undo.inserted) {
    await tx.run(`DELETE FROM ${table} WHERE ${keyOf.get(table)!} = ?`, [key])
  }
}
