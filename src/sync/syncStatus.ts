import { ref } from 'vue'
import {
  hasLastSyncRecord,
  loadLastKnownRemoteState,
  loadLastSyncOutcome,
  loadSyncError,
  type LastSyncOutcome,
  type SyncError,
} from './localState'

// The sync's state in this tab, shared by Sync now (Settings), the automatic
// sync (`src/autoSync.ts`) and the navigation's warning chip. Small on purpose:
// the chip reads it on every page, while the sync itself (`syncRunner.ts`) is
// loaded only when a sync runs.

/**
 * True while this tab runs a sync, Sync now's or an automatic one: one at a time in a tab, and,
 * through the Web Lock `SYNC_LOCK_NAME`, in the browser (SYNC-03.2, SYNC-13.7). Module scope, not
 * per Settings page instance: leaving Settings and coming back must not start a second sync.
 */
export const syncing = ref(false)

/**
 * True while an automatic sync is about to run or running: from the app's start until its first
 * automatic sync has ended (or found it may not run), and while a later one waits for another
 * tab's or runs. The warning chip stays hidden meanwhile, so it does not flash at every start.
 */
export const autoSyncBusy = ref(false)

/**
 * The stored summary's time. A device that synced before the summary was stored (MTKR-354) has
 * only the remote state it last agreed on: it synced at that upload's time or later, so that time
 * stands in until its next sync, rather than "never"; not once the provider changed
 * (`resetLastSyncOutcome`), as that state is the old remote's.
 */
function storedAt(): string | null {
  try {
    const outcome = loadLastSyncOutcome()
    if (outcome) return outcome.atUtc
    if (hasLastSyncRecord()) return null
    return loadLastKnownRemoteState()?.uploadedAtUtc ?? null
  } catch {
    return null
  }
}

/**
 * When this device last completed a sync (SYNC-13.11), any tab's: read from storage, set by this
 * tab's syncs as they end (also when the browser refuses to store it), and by another tab's
 * through its `storage` event (`readLastSyncedAgain`).
 */
export const lastSyncedAt = ref<string | null>(storedAt())

/** Reads `lastSyncedAt` from storage again (another tab synced). */
export function readLastSyncedAgain(): void {
  lastSyncedAt.value = storedAt()
}

function storedDamaged(): boolean {
  try {
    return loadSyncError()?.kind === 'database-damaged'
  } catch {
    return false
  }
}

/**
 * True while the last sync stopped because the database on this device failed its integrity check
 * (APP-13.2): the navigation's warning points to Database repair. Read from storage at the start,
 * then set by each sync of this tab as it ends.
 */
export const databaseDamaged = ref<boolean>(storedDamaged())

/** How a sync of this tab ended, for the open Settings page. `not-run`: nothing was started. */
export type SyncRunResult =
  | { kind: 'not-run' }
  | { kind: 'another-tab' }
  | { kind: 'synced'; outcome: LastSyncOutcome }
  | { kind: 'failed'; error: SyncError }

const finished = new Set<(result: SyncRunResult) => void>()

/**
 * Calls `listener` when a sync of this tab has ended, after its re-read: a Settings page open
 * while an automatic sync runs shows its outcome or its error (SYNC-13.10). Another tab's sync
 * reaches it through the BroadcastChannel or the `storage` event instead. Returns what stops it.
 */
export function onSyncFinished(listener: (result: SyncRunResult) => void): () => void {
  finished.add(listener)
  return () => {
    finished.delete(listener)
  }
}

/** Tells the `onSyncFinished` listeners. A listener that throws is logged. */
export function tellSyncFinished(result: SyncRunResult): void {
  for (const listener of finished) {
    try {
      listener(result)
    } catch (e) {
      console.warn('Could not show the end of a sync.', e)
    }
  }
}

/** A last sync older than this, or none, shows the warning chip while a provider is set (SYNC-13.12). */
export const SYNC_STALE_AFTER_MS = 3 * 24 * 60 * 60 * 1000

/** True when `lastAtUtc` (null: never synced) is more than `SYNC_STALE_AFTER_MS` before `now`. */
export function isSyncStale(lastAtUtc: string | null, now: Date): boolean {
  if (lastAtUtc === null) return true
  const at = Date.parse(lastAtUtc)
  return Number.isNaN(at) || now.getTime() - at > SYNC_STALE_AFTER_MS
}
