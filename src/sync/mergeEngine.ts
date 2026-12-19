import type { Database, SqlExecutor } from '../db/Database'
import type { MergeSide, SyncConflict, SyncRow } from './types'
import type { SyncTable } from './syncTables'
import type { ChangeDetector } from './changeDetection'
import { isDeleted, readRows, rowsEqual, upsertRow } from './rows'
import { resolveConflict } from './resolveConflict'
import { SYNC_TABLES } from './syncTables'
import {
  DERIVED_COLUMNS,
  EQUALITY_IGNORED_COLUMNS,
  RECOMPUTED_TABLES,
  ROW_RANK,
  TOMBSTONES_SETTLED_TABLES,
} from './syncColumns'
import { snapshotDatabase, writeSyncBase, type BaseSource } from './syncBase'
import { recalculateBalances } from '../db/balances'
import { repairTags } from './repairTags'
import { repairMoves } from './repairMoves'
import { deletedAccountsInUse, repairAccounts } from './repairAccounts'
import { repairImages } from './repairImages'
import { deletedTagsInUse } from '../db/tagReferences'

/** Index a list of rows by the value of their primary key column. */
function indexByPk(rows: SyncRow[], pk: string): Map<string, SyncRow> {
  // Every PK column in SYNC_TABLES is declared TEXT (UUIDs or short ids),
  // so the value is already a string — no coercion needed.
  const map = new Map<string, SyncRow>()
  for (const row of rows) {
    map.set(row[pk] as string, row)
  }
  return map
}

/** What one side had before the merge, for the repairs (see `MergeSide`). */
async function sideBefore(db: SqlExecutor): Promise<MergeSide> {
  return {
    tags: indexByPk(await readRows(db, 'tags'), 'id'),
    accounts: indexByPk(await readRows(db, 'accounts'), 'id'),
    tagUses: await deletedTagsInUse(db),
    accountUses: await deletedAccountsInUse(db),
  }
}

/**
 * A conflict's snapshots hold what a user changed: the cached columns of
 * `DERIVED_COLUMNS` (an account's balance) may differ between the two sides
 * for no data reason, so they are left out (SYNC-06.10).
 */
function withoutDerivedColumns(conflict: SyncConflict): SyncConflict {
  const derived = DERIVED_COLUMNS[conflict.table]
  if (!derived?.length) return conflict
  const strip = (row: SyncRow): SyncRow =>
    Object.fromEntries(Object.entries(row).filter(([column]) => !derived.includes(column)))
  return { ...conflict, local: strip(conflict.local), remote: strip(conflict.remote) }
}

/**
 * Reconcile one table from `remote` into `local`. Applies remote-winning rows
 * to `local` via upsert and returns the conflicts encountered. The caller is
 * responsible for wrapping the writes in a transaction (see `mergeDatabases`).
 *
 * `changes` tells which side changed a row since this device last agreed with
 * the remote (by base hashes, or by the last sync's cutoff). It is asked only
 * about rows whose two copies differ.
 */
export async function mergeTable(
  local: SqlExecutor,
  remote: SqlExecutor,
  table: SyncTable,
  changes: ChangeDetector,
): Promise<SyncConflict[]> {
  const localRows = indexByPk(await readRows(local, table.name), table.pk)
  const remoteRows = indexByPk(await readRows(remote, table.name), table.pk)
  const conflicts: SyncConflict[] = []
  const ignored = EQUALITY_IGNORED_COLUMNS[table.name] ?? []

  for (const [key, remoteRow] of remoteRows) {
    const localRow = localRows.get(key)

    // Remote-only row → this device has not seen it yet, insert it.
    if (!localRow) {
      await upsertRow(local, table.name, table.pk, remoteRow)
      continue
    }

    // Same row on both sides → nothing to do.
    if (rowsEqual(localRow, remoteRow, ignored)) continue

    const localChanged = await changes.changed(table, localRow)
    const remoteChanged = await changes.changed(table, remoteRow)

    // Only the remote moved → take the remote version.
    if (remoteChanged && !localChanged) {
      await upsertRow(local, table.name, table.pk, remoteRow)
      continue
    }

    // Only the local moved → keep the local version.
    if (localChanged && !remoteChanged) continue

    // Both moved since the two sides last agreed (the base, or the cutoff
    // when there is none) → conflict. Neither moved but the rows differ →
    // settled the same way; reported only when the detector is not exact.
    const { winner, resolution } = resolveConflict(
      localRow,
      remoteRow,
      ROW_RANK[table.name],
      ignored,
    )
    if (winner === 'remote') {
      await upsertRow(local, table.name, table.pk, remoteRow)
    }
    // Neither moved, for certain (base hashes): two tombstones that differ only
    // in what their hash leaves out, such as references a tag merge rewrote
    // without a stamp. No change is lost: settle them the same way on every
    // device, without a report.
    if (!localChanged && !remoteChanged && changes.exact) continue
    // Both sides deleted the row of a table that opts in (only the delete stamps differ, as when a spread's old
    // moves are deleted by a redo here and by the purchase's delete there): the outcome is the
    // same whichever copy wins, so nothing is lost and nothing is reported (SYNC-06.9).
    if (TOMBSTONES_SETTLED_TABLES.has(table.name) && isDeleted(localRow) && isDeleted(remoteRow)) {
      continue
    }
    // A row this device recomputes (a transaction's budget counts): the next
    // computation rewrites it from the merged data whichever copy won, so the
    // difference loses nobody's change and is not reported.
    if (RECOMPUTED_TABLES.has(table.name)) continue
    conflicts.push({
      table: table.name,
      primaryKey: key,
      local: localRow,
      remote: remoteRow,
      winner,
      resolution,
    })
  }

  // Local-only rows need no action — they stay in `local` and are uploaded as-is.
  return conflicts
}

/**
 * Reconcile every domain table from `remote` into `local` (algorithm steps
 * 6–7), then repair the tags (`repairTags`) and restore the accounts another
 * device used unseen by the deleting one (`repairAccounts`) and the deleted
 * pictures a live owner names (`repairImages`), then delete the spread moves
 * of a deleted purchase (`repairMoves`); the tag and account repairs'
 * `loop-undone` and `delete-undone` conflicts are returned with the merge's.
 * Tables are merged parents-before-children, and all writes run inside one
 * transaction so a crash or failure cannot leave a half-merged database.
 * Foreign keys are checked when it commits.
 *
 * With a `source`, the remote's rows become the new sync base in the same
 * transaction: the downloaded database is what the merged one and anything
 * uploaded after it have in common, and a failed merge leaves the old base.
 */
export async function mergeDatabases(
  local: Database,
  remote: Database,
  changes: ChangeDetector,
  source?: BaseSource,
): Promise<SyncConflict[]> {
  // Hashing the remote needs no local lock: do it before the transaction,
  // which holds back every app query while it runs. Without a source there is
  // no await here, so the merge still queues ahead of an app write issued
  // after this call.
  const base = source ? await snapshotDatabase(remote) : null
  // `transaction` holds the local connection's lock for the whole merge, so an
  // app write made meanwhile waits instead of landing inside (and being rolled
  // back with) a failed merge, and cannot change rows between read and upsert.
  // Silent: what the merge writes is not a local change, so it starts no sync
  // of its own (SYNC-13.9).
  const merge = async (tx: SqlExecutor): Promise<SyncConflict[]> => {
    // A child tag can come before its parent, and a replaced pending import
    // line before the line that replaced it (no table order settles a table's
    // references to itself): check foreign keys at COMMIT only.
    await tx.run('PRAGMA defer_foreign_keys = ON')
    // What each side had, so the repairs can undo a change to the other
    // side's version, and tell a use the deleting side never saw from one it
    // had in view.
    const before = { local: await sideBefore(tx), remote: await sideBefore(remote) }
    const conflicts: SyncConflict[] = []
    for (const table of SYNC_TABLES) {
      conflicts.push(...(await mergeTable(tx, remote, table, changes)))
    }
    // Merging row by row can combine changes into states no device produced:
    // references to merged tags, orphaned children, parent loops, merge cycles.
    conflicts.push(...(await repairTags(tx, before)))
    // An account deleted on one side and used on the other, unseen (ACCT-11.6).
    conflicts.push(...(await repairAccounts(tx, before)))
    // A deleted picture a live owner names comes back, unreported (TAGS-04.17).
    await repairImages(tx)
    // A deleted purchase takes its spread's moves with it, whichever device made them (PILE-08.9).
    await repairMoves(tx)
    // The derived columns were not merged: rebuild them from the merged rows,
    // so every device ends up with the same values (and the same hash).
    await recalculateBalances(tx)
    if (source && base) await writeSyncBase(tx, base, source)
    return conflicts.map(withoutDerivedColumns)
  }
  return local.transaction(merge, { silent: true })
}
