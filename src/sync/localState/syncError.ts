import { nullableJsonStore } from './storage'

// The last sync error, surfaced in the Settings UI. Cleared on the next
// successful sync. Following the per-concern split convention from the
// rest of this directory.

/**
 * The kinds of failure a screen acts on without reading the message text. `database-damaged`: the
 * database on this device failed its integrity check (APP-13.2), so Settings and the navigation
 * point to Database repair; it carries no repository or branch.
 */
export type SyncErrorKind = 'github-empty-repository' | 'database-damaged'

const KINDS: readonly string[] = [
  'github-empty-repository',
  'database-damaged',
] satisfies SyncErrorKind[]

export interface SyncError {
  /** ISO 8601 UTC instant at which the error was captured. */
  atUtc: string
  /** Human-readable description (usually the Error.message). */
  message: string
  /**
   * The error's kind, when the sync could tell it (MTKR-320). Never worked out from `message`.
   * Absent on an error of another kind and on one stored by an earlier version.
   */
  kind?: SyncErrorKind
  /** With `github-empty-repository`: the stored GitHub repository (`owner/repo`) and branch the failed sync ran against. */
  repo?: string
  branch?: string
}

/** The slot's key in localStorage, which another tab's `storage` event names. */
export const SYNC_ERROR_STORAGE_KEY = 'moneytracker.sync.lastSyncError'

const slot = nullableJsonStore<unknown>('lastSyncError')

/**
 * The stored error, or null when none is stored or the value is not one. A stored `kind` that is
 * not a known kind, or a `github-empty-repository` without its `repo` and `branch` as text, is
 * dropped; the error stays.
 */
export function loadSyncError(): SyncError | null {
  const raw = slot.load()
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (typeof r.atUtc !== 'string' || typeof r.message !== 'string') return null
  const err: SyncError = { atUtc: r.atUtc, message: r.message }
  if (r.kind === 'database-damaged') {
    err.kind = 'database-damaged'
  } else if (
    typeof r.kind === 'string' &&
    KINDS.includes(r.kind) &&
    typeof r.repo === 'string' &&
    typeof r.branch === 'string'
  ) {
    err.kind = r.kind as SyncErrorKind
    err.repo = r.repo
    err.branch = r.branch
  }
  return err
}

export function saveSyncError(err: SyncError): void {
  slot.save(err)
}

export function clearSyncError(): void {
  slot.save(null)
}
