import type { SyncOutcome } from '../types'
import { nullableJsonStore } from './storage'

// What this device's last successful sync did, and when it ended: Sync now's
// or an automatic one's (SYNC-13.10). Written at the end of every successful
// sync, "nothing to do" included, so its time is when this device last synced
// (SYNC-13.11). Not `lastKnownRemoteState.uploadedAtUtc`: that is when the
// remote was last uploaded, by any device, and stays old while syncs find
// nothing to do. A failure leaves it as it was; the error has its own slot.

/** What the last successful sync did, for display. */
export interface LastSyncOutcome {
  /** ISO 8601 UTC instant at which the sync ended. */
  atUtc: string
  decision: SyncOutcome['decision']
  conflicts: number
  uploaded: boolean
  /** The remote was last written under this device's name by another device (SYNC-02.4). */
  nameClash: boolean
}

/** The slot's key in localStorage, which another tab's `storage` event names. */
export const LAST_SYNC_OUTCOME_STORAGE_KEY = 'moneytracker.sync.lastSyncOutcome'

const slot = nullableJsonStore<unknown>('lastSyncOutcome')

/** The stored outcome, or null when none is stored or the value is not one. */
export function loadLastSyncOutcome(): LastSyncOutcome | null {
  const raw = slot.load()
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (
    typeof r.atUtc !== 'string' ||
    Number.isNaN(Date.parse(r.atUtc)) ||
    typeof r.decision !== 'string' ||
    typeof r.conflicts !== 'number' ||
    typeof r.uploaded !== 'boolean'
  ) {
    return null
  }
  return {
    atUtc: r.atUtc,
    decision: r.decision as SyncOutcome['decision'],
    conflicts: r.conflicts,
    uploaded: r.uploaded,
    nameClash: r.nameClash === true,
  }
}

/** Stores the outcome. Throws when the browser refuses to store it. */
export function saveLastSyncOutcome(outcome: LastSyncOutcome): void {
  slot.save(outcome)
}

/**
 * Forgets the summary when the provider or its remote changes: it told of another remote, and the
 * new one has not synced yet (SYNC-13.11). A mark stays in its place, so the last-known remote
 * state's time no longer stands in for it either (`hasLastSyncRecord`). Throws when the browser
 * refuses to store it.
 */
export function resetLastSyncOutcome(): void {
  slot.save({ reset: true })
}

/** True when a summary, or the mark of a reset, is stored. */
export function hasLastSyncRecord(): boolean {
  return slot.load() !== null
}
