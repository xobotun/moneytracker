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
  loadLoadAgainStep,
  saveLastSyncOutcome,
  saveLoadAgainStep,
} from '../sync/localState'
import { SYNC_LOCK_NAME, runOneSync } from '../sync/syncRunner'
import type { SyncRunResult } from '../sync/syncStatus'

// Load again from the remote (MTKR-388, APP-13.5 to APP-13.7) and Start with an empty database
// (APP-13.8): a fresh database on this device, filled by a sync from the remote or left empty,
// while the damaged one is kept as the one kept copy.
//
// 1. `requestLoadAgain` / `requestStartEmpty` (requestLoadAgain.ts) forget what this device knew
//    of its remote and mark the step (`swap` or `empty`); the app restarts.
// 2. `continueLoadAgain` runs at the next start, before the app's database opens, and on Try
//    again. It holds the sync's Web Lock for the whole of what is left: no other tab of the app
//    can sync, upload or run a Load again meanwhile, and one that waited for the lock reads the
//    step again and finds the work done (APP-13.7). Inside that one hold it forgets the remote
//    state, keeps the damaged file and deletes it (`swap`, `empty`), then makes a fresh database
//    and syncs it (`sync`). A start at `sync` begins from an empty file again: a try that was cut
//    off may have left a torn one, and all it held came from the remote.
//
// The provider settings and the device name stay; the sync base goes with the old file.

/** What the steps use, so tests can stand in for the browser. */
export interface LoadAgainDeps {
  /** The browser's IndexedDB when left out. */
  idb?: IDBFactory
  now: () => Date
  locks: LockManager | undefined
  initDatabase: () => Promise<void>
  closeDatabase: () => Promise<void>
  /** The database once open, or null while none is. */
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

/** How a `continueLoadAgain` ended, besides how its sync did. */
export type LoadAgainOutcome =
  /** No step was left when the lock came: another tab finished it, so the app can open. */
  | { kind: 'finished-elsewhere' }
  /** Start with an empty database is done: the app opens on a fresh database. */
  | { kind: 'emptied' }
  /** Keeping or deleting the damaged file failed; nothing was deleted when keeping it failed. */
  | { kind: 'swap-failed'; message: string }
  | SyncRunResult

/** What `continueLoadAgain` is doing, for the screen. */
export type LoadAgainPhase = 'swapping' | 'syncing'

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/**
 * Keeps the damaged file as the one kept copy (replacing an older one) unless there is no file or
 * it is empty, then deletes it and its journal. A copy that cannot be kept throws, the file still
 * in place.
 */
async function swapFile(deps: LoadAgainDeps): Promise<void> {
  const bytes = assembleFile(await readBlocks(APP_DATABASE_FILE, deps.idb))
  if (bytes !== null && bytes.byteLength > 0) {
    await saveKeptCopy({ bytes, keptAtUtc: deps.now().toISOString() }, deps.idb)
  }
  await deleteFiles([APP_DATABASE_FILE, APP_JOURNAL_FILE], deps.idb)
}

/**
 * Makes a fresh database, from an empty file, and runs one sync into it, as Sync now does, whatever
 * the connection: the user asked for it. The fresh database counts as checked (APP-13.2). The Load
 * again ends when that sync worked; otherwise it stays at `sync`, so Try again or the next start
 * tries again.
 */
async function syncFresh(deps: LoadAgainDeps): Promise<SyncRunResult> {
  await deps.closeDatabase()
  await deleteFiles([APP_DATABASE_FILE, APP_JOURNAL_FILE], deps.idb)
  await deps.initDatabase()
  markDatabaseChecked()
  // The lock is held already, by this Load again: the sync does not ask for it again.
  const result = await deps.runSync(
    { db: deps.openDatabase(), backend: getSyncBackend },
    { wait: true, lockHeld: true },
  )
  if (result.kind !== 'synced') return result
  try {
    // A remote this device uploaded itself reads as a name clash once its upload is forgotten
    // (`decideSync`); here the Load again forgot it, so the warning would be wrong.
    if (result.outcome.nameClash) saveLastSyncOutcome({ ...result.outcome, nameClash: false })
    clearLoadAgainStep()
  } catch {
    // The browser refuses storage: the next start syncs once more, from an empty file again.
  }
  return result.outcome.nameClash
    ? { kind: 'synced', outcome: { ...result.outcome, nameClash: false } }
    : result
}

/**
 * Runs what is left of a Load again or a Start with an empty database, holding the sync's Web Lock
 * throughout (see the top of this file). The step is read only once the lock is held. A failure
 * before or at the swap resolves `swap-failed`; one of `initDatabase` or of the sync resolves as a
 * failed sync. Never rejects.
 */
export async function continueLoadAgain(
  deps: LoadAgainDeps = defaultDeps(),
  onPhase: (phase: LoadAgainPhase) => void = () => {},
): Promise<LoadAgainOutcome> {
  const run = async (): Promise<LoadAgainOutcome> => {
    const step = loadLoadAgainStep()
    if (step === null) return { kind: 'finished-elsewhere' }
    try {
      // Inside the hold, so no sync of another tab can record its upload again before ours runs.
      forgetLastKnownRemoteState()
      if (step !== 'sync') {
        onPhase('swapping')
        // A connection this page may hold (a start that failed after the database opened).
        await deps.closeDatabase().catch(() => {})
        await swapFile(deps)
        if (step === 'empty') {
          clearLoadAgainStep()
          return { kind: 'emptied' }
        }
        saveLoadAgainStep('sync')
      }
    } catch (e) {
      return { kind: 'swap-failed', message: messageOf(e) }
    }
    onPhase('syncing')
    try {
      return await syncFresh(deps)
    } catch (e) {
      return { kind: 'failed', error: { atUtc: deps.now().toISOString(), message: messageOf(e) } }
    }
  }
  try {
    return deps.locks ? await deps.locks.request(SYNC_LOCK_NAME, run) : await run()
  } catch (e) {
    return { kind: 'swap-failed', message: messageOf(e) }
  }
}

/** Ends a Load again without its sync: the app opens with what the database holds. */
export function endLoadAgain(): void {
  clearLoadAgainStep()
}
