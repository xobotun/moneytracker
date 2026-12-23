import { closeDatabase, getDatabase, getSyncBackend, initDatabase } from '../db/init'
import { markDatabaseChecked } from '../db/damage'
import {
  APP_DATABASE_FILE,
  APP_JOURNAL_FILE,
  assembleFile,
  deleteFiles,
  readBlocks,
  saveKeptCopy,
} from '../db/rawFiles'
import {
  clearLoadAgainStep,
  forgetLastKnownRemoteState,
  saveLastSyncOutcome,
  saveLoadAgainStep,
} from '../sync/localState'
import { SYNC_LOCK_NAME, runOneSync } from '../sync/syncRunner'
import type { SyncRunResult } from '../sync/syncStatus'

// Load again from the remote (MTKR-388, APP-13.5 to APP-13.7): a fresh database on this device, filled by a
// sync from the remote, while the damaged one is kept as the one kept copy. In three steps, each
// surviving a reload or a closed app:
//
// 1. `requestLoadAgain` (requestLoadAgain.ts): what this device knew of its remote is forgotten,
//    so the next sync merges the remote into the fresh database and never uploads that database
//    over the remote as this device's own (`decideSync`); then the swap is marked, and the app
//    reloads.
// 2. `swapDamagedDatabase`, at the next start, before the database opens (no connection of this
//    page holds the file): the file is kept as the copy, then it and its journal are deleted.
// 3. `syncIntoFreshDatabase`: a fresh database is made and synced, like Sync now; the Load again
//    ends once that sync worked. A start at this step begins from an empty file again: a try that
//    was cut off may have left a torn one, and all it held came from the remote.
//
// The provider settings and the device name stay; the sync base goes with the old file.

/** What each step uses, so tests can stand in for the browser. */
export interface LoadAgainDeps {
  /** The browser's IndexedDB when left out. */
  idb?: IDBFactory
  now: () => Date
  locks: LockManager | undefined
  initDatabase: () => Promise<void>
  closeDatabase: () => Promise<void>
  /** The fresh database once open, or null while none is. */
  openDatabase: () => ReturnType<typeof getDatabase> | null
  runSync: typeof runOneSync
}

function defaultDeps(): LoadAgainDeps {
  return {
    now: () => new Date(),
    locks: typeof navigator === 'undefined' ? undefined : navigator.locks,
    initDatabase,
    closeDatabase,
    openDatabase: () => {
      try {
        return getDatabase()
      } catch {
        return null
      }
    },
    runSync: runOneSync,
  }
}

/**
 * Step 2: keeps the damaged file as the one kept copy (replacing an older one), then deletes it and
 * its journal, under the sync's Web Lock so no sync of another tab runs meanwhile; then marks the
 * sync, or, for Start with an empty database (`then: 'end'`, APP-13.8), ends: the app's next start
 * makes a fresh migrated database. The remote state is forgotten once more first: a refusal stops
 * before the file is touched. A copy that cannot be kept stops it too, the file still in place.
 */
export async function swapDamagedDatabase(
  deps: LoadAgainDeps = defaultDeps(),
  then: 'sync' | 'end' = 'sync',
): Promise<void> {
  forgetLastKnownRemoteState()
  const swap = async () => {
    // A connection this page may hold (a start that failed after the database opened).
    await deps.closeDatabase().catch(() => {})
    const bytes = assembleFile(await readBlocks(APP_DATABASE_FILE, deps.idb))
    if (bytes !== null && bytes.byteLength > 0) {
      await saveKeptCopy({ bytes, keptAtUtc: deps.now().toISOString() }, deps.idb)
    }
    await deleteFiles([APP_DATABASE_FILE, APP_JOURNAL_FILE], deps.idb)
  }
  await underSyncLock(deps, swap)
  if (then === 'sync') saveLoadAgainStep('sync')
  else clearLoadAgainStep()
}

/** Runs `fn` holding the sync's Web Lock, so no sync of another tab runs meanwhile. */
async function underSyncLock(deps: LoadAgainDeps, fn: () => Promise<void>): Promise<void> {
  if (deps.locks) await deps.locks.request(SYNC_LOCK_NAME, fn)
  else await fn()
}

/**
 * Step 3: opens a fresh database and runs one sync into it, as Sync now does, whatever the
 * connection: the user asked for it. When this page has no database open yet (a start at this
 * step), the remote state is forgotten and the file and its journal are deleted first: a try that
 * was cut off may have left a torn file, or one it had uploaded as this device's own. A Try again
 * in the same page syncs the database it opened. The Load again ends when that sync worked;
 * otherwise it stays at this step, so the next start tries again.
 */
export async function syncIntoFreshDatabase(
  deps: LoadAgainDeps = defaultDeps(),
): Promise<SyncRunResult> {
  let db = deps.openDatabase()
  if (db === null) {
    forgetLastKnownRemoteState()
    await underSyncLock(deps, () => deleteFiles([APP_DATABASE_FILE, APP_JOURNAL_FILE], deps.idb))
    await deps.initDatabase()
    db = deps.openDatabase()
  }
  // The fresh database counts as checked: this session's upload skips the integrity check (APP-13.2).
  markDatabaseChecked()
  const result = await deps.runSync({ db, backend: getSyncBackend }, { wait: true })
  if (result.kind !== 'synced') return result
  try {
    // A remote this device uploaded itself reads as a name clash once its upload is forgotten
    // (`decideSync`); here the Load again forgot it, so the warning would be wrong.
    if (result.outcome.nameClash) saveLastSyncOutcome({ ...result.outcome, nameClash: false })
    clearLoadAgainStep()
  } catch {
    // The browser refuses storage: the next start syncs once more, which finds nothing to do.
  }
  return result.outcome.nameClash
    ? { kind: 'synced', outcome: { ...result.outcome, nameClash: false } }
    : result
}

/** Ends a Load again without its sync: the app opens with what the database holds. */
export function endLoadAgain(): void {
  clearLoadAgainStep()
}
