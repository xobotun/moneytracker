import { toValue, watch, type MaybeRefOrGetter } from 'vue'
import type { Database } from '../db/Database'
import { ALL_MIGRATIONS, runMigrations } from '../db/migrations'
import {
  DatabaseDamagedError,
  RemoteDatabaseError,
  asRemoteDamage,
  assertIntactThisSession,
  sessionCheckFailed,
  sessionDamage,
} from '../db/damage'
import type { SyncBackend } from './SyncBackend'
import {
  clearSyncError,
  getDeviceName,
  githubBranch,
  loadLastKnownRemoteState,
  loadProviderConfig,
  saveLastFetchedRemoteSnapshot,
  saveLastKnownRemoteState,
  saveLastSyncOutcome,
  saveSyncError,
  type LastSyncOutcome,
  type SyncError,
  type SyncErrorKind,
} from './localState'
import { seedHomeZone } from './seedSettings'
import { GitHubEmptyRepositoryError } from './GitHubTransport'
import { runSync } from './syncOrchestrator'
import { forgetHash } from './hashDatabase'
import { announceMerge } from '../syncRefresh'
import {
  databaseDamaged,
  lastSyncedAt,
  syncing,
  tellSyncFinished,
  type SyncRunResult,
} from './syncStatus'
import type { SyncMetadata } from './types'

// One sync of this device's database with its provider, as Sync now and the
// automatic sync both run it: one at a time (the in-tab flag `syncing` and the
// Web Lock `SYNC_LOCK_NAME`), with its outcome or error stored for Settings,
// the stores read again after a merge and the other tabs told.

/** The Web Lock a sync holds, so only one tab of the browser syncs at a time (SYNC-03.2). */
export const SYNC_LOCK_NAME = 'moneytracker-sync'

/** Shown when Sync now is pressed while another tab holds the sync lock (SYNC-03.2). */
export const ANOTHER_TAB_SYNCING = 'Another tab is syncing. Try again when it finishes.'

/** Shown beside a setting the browser refused to store (SYNC-01.11). */
export const STORAGE_REFUSED = 'Could not save: this browser does not let the app store settings.'

export interface SyncRunDeps {
  /** The app's database; null when there is none (a test fixture): nothing runs. */
  db: Database | null
  /** The backend, read when the sync starts; null while no provider is set: nothing runs. */
  backend: MaybeRefOrGetter<SyncBackend | null>
  /**
   * Called after a sync that did not abort, and after one that stopped once its merge was in the
   * database (the upload failed, or an upload by a newer app came in between), e.g. to read again
   * what the merge changed. Its own failure is logged, not recorded as a sync error.
   */
  afterSync?: () => Promise<void>
  /**
   * Call `afterSync` only after a sync that merged rows in. The automatic sync's choice: an upload
   * or a sync with nothing to do changes nothing on this device, and reading every store again
   * would make an open edit read its row again (TXN-12.8) a minute after each save (SYNC-13.13).
   */
  afterMergeOnly?: boolean
}

/** The browser's Web Locks, or undefined where there are none (jsdom, old browsers, insecure origins). */
function webLocks(): LockManager | undefined {
  return typeof navigator === 'undefined' ? undefined : navigator.locks
}

const NOT_RUN: SyncRunResult = { kind: 'not-run' }

/** Resolves once no sync of this tab is running. */
function whenIdle(): Promise<void> {
  if (!syncing.value) return Promise.resolve()
  return new Promise((resolve) => {
    const stop = watch(syncing, (now) => {
      if (now) return
      stop()
      resolve()
    })
  })
}

/**
 * Runs one sync of `deps.db` through `deps.backend`, and resolves with how it ended; it never
 * rejects.
 *
 * - Sync now (`wait` false): one sync at a time, so a sync already running in this tab makes this
 *   start nothing (`not-run`; checked and set before anything is awaited), and one another tab
 *   runs makes it start nothing either (`another-tab`, SYNC-03.2).
 * - The automatic sync (`wait` true) waits instead: for this tab's sync, and in the queue of the
 *   Web Lock for another tab's, then runs (SYNC-13.7, SYNC-13.8).
 *
 * The browser releases the lock of a tab that closes or reloads mid-sync. Without Web Locks the
 * in-tab flag alone applies. The lock is held until the whole sync is done, the re-read after it
 * included. Listeners of `onSyncFinished` hear every sync that ran.
 *
 * `lockHeld`: the caller already holds the Web Lock for longer than this sync (a Load again,
 * APP-13.7), so this sync does not ask for it again, which would wait for ever.
 */
export async function runOneSync(
  deps: SyncRunDeps,
  options: { wait?: boolean; lockHeld?: boolean } = {},
): Promise<SyncRunResult> {
  const db = deps.db
  if (!db || !toValue(deps.backend)) return NOT_RUN
  const locks = options.lockHeld ? undefined : webLocks()
  if (!options.wait) {
    if (syncing.value) return NOT_RUN
    syncing.value = true
    try {
      if (!locks) return await syncWith(db, deps)
      return await locks.request(SYNC_LOCK_NAME, { ifAvailable: true }, (lock) =>
        lock === null ? { kind: 'another-tab' } : syncWith(db, deps),
      )
    } catch (e) {
      // The lock could not be requested at all; syncWith records its own errors.
      return failed(recordSyncError(e instanceof Error ? e.message : String(e)))
    } finally {
      syncing.value = false
    }
  }
  const held = async (): Promise<SyncRunResult> => {
    await whenIdle()
    syncing.value = true
    try {
      return await syncWith(db, deps)
    } finally {
      syncing.value = false
    }
  }
  try {
    return locks ? await locks.request(SYNC_LOCK_NAME, held) : await held()
  } catch (e) {
    return failed(recordSyncError(e instanceof Error ? e.message : String(e)))
  }
}

function failed(error: SyncError): SyncRunResult {
  const result: SyncRunResult = { kind: 'failed', error }
  tellSyncFinished(result)
  return result
}

/** Stores the error for the sync error line (SYNC-04.4), and returns it. */
function recordSyncError(
  message: string,
  kind?: SyncErrorKind,
  target?: { repo: string; branch: string },
): SyncError {
  const err: SyncError = { atUtc: new Date().toISOString(), message }
  if (kind === 'database-damaged') {
    err.kind = kind
  } else if (kind && target) {
    err.kind = kind
    err.repo = target.repo
    err.branch = target.branch
  }
  try {
    saveSyncError(err)
  } catch {
    // The browser refuses to store it: shown now, only not kept for the next visit.
  }
  return err
}

/**
 * Where a sync stands, for what its failure means (APP-13.2, APP-13.3): reading this device's
 * database (`local`: its version and hash), asking the remote (`remote`), importing the remote's
 * copy (`import`), merging it into this device's database (`merge`), and uploading (`upload`).
 */
type SyncStage = 'local' | 'remote' | 'import' | 'merge' | 'upload'

/** A failure at these stages may come from a damaged database here: the session's check runs then. */
const STAGES_THAT_CHECK: readonly SyncStage[] = ['local', 'import', 'merge']

/** Ends a sync stopped by a damaged database: its error points to Database repair (APP-13.2). */
function damaged(error: DatabaseDamagedError): SyncRunResult {
  databaseDamaged.value = true
  const result: SyncRunResult = {
    kind: 'failed',
    error: recordSyncError(error.message, 'database-damaged'),
  }
  tellSyncFinished(result)
  return result
}

/** One sync of `db`, with its outcome or error stored for display. */
async function syncWith(db: Database, deps: SyncRunDeps): Promise<SyncRunResult> {
  // Read again: a provider switched off while this sync waited for the lock leaves nothing to run.
  const backend = toValue(deps.backend)
  if (!backend) return NOT_RUN
  // A session whose database failed its check syncs no more: nothing is downloaded or merged into
  // the damaged file, which the user may still want to save (APP-13.2).
  if (sessionCheckFailed()) return damaged(sessionDamage())
  let stage: SyncStage = 'local'
  // The repository and branch this sync runs against: the stored ones, taken now, since the
  // fields stay editable while it runs.
  const github = loadProviderConfig().github
  const target = { repo: github.repo.trim(), branch: githubBranch(github.branch) }
  // Set when a merge is in the database, cleared once afterSync has run.
  let merged = false
  const readAgain = async () => {
    const hadMerged = merged
    merged = false
    if (!hadMerged && deps.afterMergeOnly) return
    // A tab hidden for good while the re-read runs (closed, reloaded) never reaches the
    // announcement below: tell the others then, since the merge is in the shared database.
    const tellOnLeaving = () => {
      if (hadMerged) announceMerge()
    }
    window.addEventListener('pagehide', tellOnLeaving)
    try {
      await deps.afterSync?.()
    } catch (e) {
      console.warn('Could not reload after the sync.', e)
    } finally {
      window.removeEventListener('pagehide', tellOnLeaving)
    }
    // Every other open tab reads the merged rows again (TXLIST-17.4), told
    // only now: this tab's re-read, the budget counts it rewrites included,
    // is done, so they read rows already settled. An upload alone changed nothing here.
    if (hadMerged) announceMerge()
  }
  // What the sync saw of the remote: the metadata it read, or the upload it
  // made (SYNC-04.9). Recorded as the sync goes, so no extra request is made.
  let seenRemote: SyncMetadata | null = null
  const watched: SyncBackend = {
    remoteId: backend.remoteId,
    getMetadata: async () => {
      stage = 'remote'
      return (seenRemote = await backend.getMetadata())
    },
    downloadDatabase: async () => {
      stage = 'import'
      let remote: Database
      try {
        remote = await backend.downloadDatabase()
      } catch (e) {
        throw asRemoteDamage(e)
      }
      stage = 'merge'
      return attributeToRemote(remote)
    },
    hashDatabase: (d) => {
      stage = 'local'
      return backend.hashDatabase(d)
    },
    tryUpload: async (local, metadata, expected) => {
      stage = 'upload'
      const ok = await backend.tryUpload(local, metadata, expected)
      if (ok) seenRemote = metadata
      return ok
    },
  }
  let result: SyncRunResult
  // Hash the rows as they are: another tab's writes, through its own connection, never reached
  // this connection's cached hash, and a stale one would find nothing to upload (SYNC-13.14).
  forgetHash(db)
  try {
    const outcome = await runSync(db, {
      backend: watched,
      // The stored name, never a half-typed one still in the Settings field.
      deviceName: getDeviceName(),
      now: () => new Date(),
      migrate: (remote) => runMigrations(remote, ALL_MIGRATIONS),
      loadLastKnown: loadLastKnownRemoteState,
      saveLastKnown: (state) => {
        try {
          saveLastKnownRemoteState(state)
        } catch {
          // The upload landed, but this device cannot record it (SYNC-01.11);
          // its next sync merges the remote it does not know as its own.
          throw new Error(STORAGE_REFUSED)
        }
      },
      onMerged: () => {
        merged = true
      },
      // A remote with no home zone gets this device's zone (design §8.1).
      seedSettings: seedHomeZone,
      // Nothing is uploaded from a database that failed its integrity check, run once per app
      // session before the first upload (APP-13.2).
      beforeUpload: (local) => {
        stage = 'upload'
        return assertIntactThisSession(local)
      },
    })
    if (outcome.decision === 'aborted-app-outdated') {
      // runSync returns normally here, but nothing was uploaded.
      result = {
        kind: 'failed',
        error: recordSyncError(
          'Sync stopped: the remote database was written by a newer version of the app. Update this app (reload the page) and sync again.',
        ),
      }
    } else {
      try {
        clearSyncError()
      } catch {
        // The browser refuses storage: nothing it holds can be cleared either.
      }
      const last: LastSyncOutcome = {
        atUtc: new Date().toISOString(),
        decision: outcome.decision,
        conflicts: outcome.conflicts.length,
        uploaded: outcome.uploaded,
        nameClash: outcome.nameClash === true,
      }
      try {
        saveLastSyncOutcome(last)
      } catch {
        // The browser refuses to store it: this tab shows it, the next visit does not.
      }
      lastSyncedAt.value = last.atUtc
      databaseDamaged.value = false
      cacheRemoteSnapshot(seenRemote)
      await readAgain()
      result = { kind: 'synced', outcome: last }
    }
  } catch (e) {
    // The remote's copy damaged says nothing of this device's database: no check runs for it.
    const damage =
      e instanceof DatabaseDamagedError
        ? e
        : e instanceof RemoteDatabaseError
          ? null
          : await damageBehind(db, stage)
    if (damage) {
      databaseDamaged.value = true
      result = { kind: 'failed', error: recordSyncError(damage.message, 'database-damaged') }
    } else {
      result = {
        kind: 'failed',
        error: recordSyncError(
          e instanceof Error ? e.message : String(e),
          e instanceof GitHubEmptyRepositoryError ? 'github-empty-repository' : undefined,
          target,
        ),
      }
    }
  } finally {
    // A sync that stopped after its merge (the upload failed, or an upload
    // by a newer app came in between) has still changed the database.
    if (merged) await readAgain()
  }
  tellSyncFinished(result)
  return result
}

/**
 * Makes every error that the downloaded copy's reads and writes throw for a damaged database (a
 * damaged or foreign blob on S3 or Supabase can open, then fail at its first read) the remote's
 * fault (`RemoteDatabaseError`, APP-13.3), however deep in the merge it surfaces.
 */
function attributeToRemote(remote: Database): Database {
  const exec = remote.exec.bind(remote)
  const run = remote.run.bind(remote)
  const transaction = remote.transaction.bind(remote)
  remote.exec = (async (sql: string, params?: unknown[]) => {
    try {
      return await exec(sql, params)
    } catch (e) {
      throw asRemoteDamage(e)
    }
  }) as Database['exec']
  remote.run = async (sql, params) => {
    try {
      return await run(sql, params)
    } catch (e) {
      throw asRemoteDamage(e)
    }
  }
  remote.transaction = (async (fn: Parameters<Database['transaction']>[0], options) => {
    try {
      return await transaction(fn, options)
    } catch (e) {
      throw asRemoteDamage(e)
    }
  }) as Database['transaction']
  return remote
}

/**
 * After a sync failed while reading this device's database, importing the remote's copy or merging
 * it (a torn file can fail there, with "FOREIGN KEY constraint failed", before any upload): runs
 * the session's integrity check, unless it passed already, and returns the damage it finds, else
 * null (APP-13.2). A failure at another stage (the network, the upload) runs nothing.
 */
async function damageBehind(db: Database, stage: SyncStage): Promise<DatabaseDamagedError | null> {
  if (!STAGES_THAT_CHECK.includes(stage)) return null
  try {
    await assertIntactThisSession(db)
    return null
  } catch (e) {
    return e instanceof DatabaseDamagedError ? e : null
  }
}

/**
 * Caches what a successful sync saw of the remote for the "Last seen remote"
 * row (SYNC-04.9). A refused store leaves the row as it was and never fails
 * the sync that has already succeeded.
 */
function cacheRemoteSnapshot(snapshot: SyncMetadata | null): void {
  if (!snapshot) return
  try {
    saveLastFetchedRemoteSnapshot(snapshot)
  } catch {
    // The browser refuses to store it: keep the row as it was.
  }
}
