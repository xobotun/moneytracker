import { getDatabase, getSyncBackend } from './db/init'
import { readAgainAfterSync } from './syncRefresh'
import { startAutoSyncScheduler, type AutoSyncScheduler } from './sync/autoSyncScheduler'
import { watchLocalChanges } from './sync/localChange'
import { LAST_SYNC_OUTCOME_STORAGE_KEY } from './sync/localState'
import { autoSyncBusy, readLastSyncedAgain } from './sync/syncStatus'

// The automatic sync of the whole app (SYNC-13, MTKR-354): the scheduler
// (`src/sync/autoSyncScheduler.ts`) over the app's database, the registered
// provider and the same sync as Sync now (`runOneSync`). `startAppWide`
// installs it; `main.ts` calls `syncAtAppOpen` once the first page is shown.

let scheduler: AutoSyncScheduler | null = null

/**
 * One automatic sync: waits for any other sync, this tab's or another's, then runs (SYNC-13.7).
 * The stores are read again only after a merge (SYNC-13.13). False when it failed, so the
 * scheduler runs it again once the network comes back.
 */
async function syncOnce(): Promise<boolean> {
  // Loaded when a sync runs: the merge engine stays out of the first bundle.
  const { runOneSync } = await import('./sync/syncRunner')
  try {
    const result = await runOneSync(
      {
        db: getDatabase(),
        backend: getSyncBackend,
        afterSync: readAgainAfterSync,
        afterMergeOnly: true,
      },
      { wait: true },
    )
    return result.kind !== 'failed'
  } finally {
    // Every sync that ends, also one whose upload failed after it seeded a home zone (TZ-16.5),
    // reads the home zone again, as Settings does after Sync now.
    const { useTimeSettingsStore } = await import('./stores/timeSettings')
    await useTimeSettingsStore()
      .hydrate()
      .catch((e: unknown) => console.warn('Could not read the home time zone again.', e))
  }
}

/**
 * Starts the automatic sync over the app's database: it hears the database's local changes, the
 * tab returning and the network, and another tab's sync through its `storage` write of the last
 * sync's time (the warning chip, SYNC-13.12). Returns what stops it all.
 */
export function installAutoSync(): () => void {
  const db = getDatabase()
  const onStorage = (e: StorageEvent) => {
    if (e.key === LAST_SYNC_OUTCOME_STORAGE_KEY || e.key === null) readLastSyncedAgain()
  }
  window.addEventListener('storage', onStorage)
  const started = startAutoSyncScheduler({
    sync: syncOnce,
    hasProvider: () => getSyncBackend() !== null,
    watchChanges: (onChange) => watchLocalChanges(db, onChange),
    onBusy: (busy) => {
      autoSyncBusy.value = busy
    },
  })
  scheduler = started
  return () => {
    started.stop()
    window.removeEventListener('storage', onStorage)
    if (scheduler === started) scheduler = null
  }
}

/** The app has opened and shown its first page: the automatic sync runs once (SYNC-13.2). */
export function syncAtAppOpen(): void {
  scheduler?.opened()
}
