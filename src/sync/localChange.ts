import type { Database } from '../db/Database'
import { SYNC_TABLES } from './syncTables'
import { DERIVED_COLUMNS } from './syncColumns'

// What counts as a local change, the one that starts an automatic sync a minute
// later (SYNC-13.1, SYNC-13.9): a write to a synced table that the user made.
// Told apart by the statement alone, at the one place every write passes
// (`Database.onWrite`), rather than in each store:
//  - tables that are not synced (the settings, the rates library, the sync base,
//    the migrations) never sync, so writing them changes nothing remote;
//  - rows each device works out on its own (`NOT_A_CHANGE`) follow from other rows;
//  - an UPDATE that sets only derived columns (the balance caches) is a cache refresh;
//  - the sync's own merge and seed run in silent transactions and are never told.

const SYNCED = new Set(SYNC_TABLES.map((t) => t.name))

/**
 * Synced tables whose rows the app writes on its own, never as the user's edit:
 * the budgets' counts (recomputed after every change) and the exchange rates it
 * resolves. A manual rate (`provider = 'manual'`, not built yet) would need to count.
 * Pictures (`images`), though also in `RECOMPUTED_TABLES`, are added by the user.
 */
const NOT_A_CHANGE: ReadonlySet<string> = new Set(['budget_counts', 'applied_rates'])

/** The table an INSERT, REPLACE, UPDATE or DELETE writes, lower-case, or null for any other statement. */
const WRITE =
  /^\s*(?:(INSERT|REPLACE)(?:\s+OR\s+\w+)?\s+INTO|(UPDATE)(?:\s+OR\s+\w+)?|DELETE\s+FROM)\s+["`[]?(\w+)/i

/** The column names an UPDATE's SET clause assigns (`SET a = ?, b = ? WHERE …`). */
function assignedColumns(sql: string): string[] {
  const set = /\bSET\b([\s\S]*?)(?:\bWHERE\b|\bRETURNING\b|$)/i.exec(sql)
  if (!set) return []
  const columns: string[] = []
  let depth = 0
  let part = ''
  for (const ch of set[1]!) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      columns.push(part)
      part = ''
    } else part += ch
  }
  columns.push(part)
  return columns.map((c) => (/^\s*["`[]?(\w+)/.exec(c)?.[1] ?? '').toLowerCase())
}

/** True when `sql` writes a synced table the way a user's edit does (SYNC-13.9). */
export function isLocalChange(sql: string): boolean {
  const match = WRITE.exec(sql)
  if (!match) return false
  const table = match[3]!.toLowerCase()
  if (!SYNCED.has(table) || NOT_A_CHANGE.has(table)) return false
  const derived = DERIVED_COLUMNS[table]
  if (match[2] && derived) {
    const columns = assignedColumns(sql)
    if (columns.length > 0 && columns.every((c) => derived.includes(c))) return false
  }
  return true
}

/**
 * Calls `onChange` after each write to `db` that is a local change (`isLocalChange`). Install it on
 * the app's database only: the import's staging database and a downloaded remote are not this
 * device's synced data. Returns what stops it.
 */
export function watchLocalChanges(db: Database, onChange: () => void): () => void {
  return db.onWrite((sql) => {
    if (isLocalChange(sql)) onChange()
  })
}
