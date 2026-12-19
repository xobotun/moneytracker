import { getDatabase, getSyncBackend } from './db/init'
import { announceLocalChange, listenForLocalChanges, readAgainAfterSync } from './syncRefresh'
import { startAutoSyncScheduler, type AutoSyncScheduler } from './sync/autoSyncScheduler'
import { forgetHash } from './sync/hashDatabase'
import { watchLocalChanges } from './sync/localChange'
import { LAST_SYNC_OUTCOME_STORAGE_KEY } from './sync/localState'
import { autoSyncBusy, readLastSyncedAgain } from './sync/syncStatus'

// The automatic sync of the whole app (SYNC-13, MTKR-354): the scheduler
// (`src/sync/autoSyncScheduler.ts`) over the app's database, the registered
// provider and the same sync as Sync now (`runOneSync`). `startAppWide`
// installs it; `main.ts` calls `syncAtAppOpen` once the first page is shown.

let scheduler: AutoSyncScheduler | null = null

/** Another tab is told of this tab's local changes at most this often: a burst of writes is one message. */
const ANNOUNCE_EVERY_MS = 1000

/**
 * One automatic sync: waits for any other sync, this tab's or another's, then runs (SYNC-13.7).
 * The stores are read again only after a merge (SYNC-13.13); the Tags page's Undo of a merge
 * ends after any sync that worked, as the remote may hold the merge (TAGS-15.3). False when it
 * failed, so the scheduler runs it again once the network comes back.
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
    if (result.kind === 'synced') {
      const { useTagsStore } = await import('./stores/tags')
      useTagsStore().dropMergeUndo()
    }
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
 * Starts the automatic sync over the app's database: it hears the database's local changes and
 * those other tabs announce, the tab returning and the network, and another tab's sync through
 * its `storage` write of the last sync's time (the warning chip, SYNC-13.12). Returns what stops
 * it all.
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
    watchChanges: (onChange) => {
      // This tab's own change arms its wait and tells the other tabs; another tab's arms this
      // tab's too, so the change goes even if that tab is closed first (SYNC-13.14).
      let announcedAt = -Infinity
      const stopOwn = watchLocalChanges(db, () => {
        onChange()
        if (getSyncBackend() === null || Date.now() - announcedAt < ANNOUNCE_EVERY_MS) return
        announcedAt = Date.now()
        announceLocalChange()
      })
      const stopOthers = listenForLocalChanges(() => {
        forgetHash(db)
        onChange()
      })
      return () => {
        stopOwn()
        stopOthers()
      }
    },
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
