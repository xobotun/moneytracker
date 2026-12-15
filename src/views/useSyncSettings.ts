import {
  computed,
  getCurrentScope,
  nextTick,
  onScopeDispose,
  ref,
  toValue,
  type ComputedRef,
  type MaybeRefOrGetter,
  type Ref,
} from 'vue'
import type { Database } from '@/db/Database'
import { ALL_MIGRATIONS, runMigrations } from '@/db/migrations'
import type { SyncBackend } from '@/sync/SyncBackend'
import {
  getDeviceName,
  isDeviceNameUnsaved,
  setDeviceName,
  loadLastKnownRemoteState,
  saveLastKnownRemoteState,
  loadLastFetchedRemoteSnapshot,
  saveLastFetchedRemoteSnapshot,
  loadProviderConfig,
  saveProviderConfig,
  loadSyncError,
  SYNC_ERROR_STORAGE_KEY,
  type SyncErrorKind,
  saveSyncError,
  clearSyncError,
  githubBranch,
  type ProviderConfig,
  type SyncError,
} from '@/sync/localState'
import { seedHomeZone } from '@/sync/seedSettings'
import { githubBranchProblem } from '@/sync/githubBranchName'
import { GitHubEmptyRepositoryError } from '@/sync/GitHubTransport'
import { runSync } from '@/sync/syncOrchestrator'
import { announceMerge, listenForMerges } from '@/syncRefresh'
import type { RemoteState, SyncMetadata, SyncOutcome } from '@/sync/types'

// Composable for the Sync sections of the Settings page. Owns the reactive
// state and the localStorage writes; the .vue file is presentation-only.
//
// Dependencies (database + backend) are passed in explicitly rather than read
// from a module-level singleton inside this function. Two reasons:
//   1. Tests stay trivial — just call useSyncSettings({db, backend}) with fakes.
//   2. The backend is legitimately absent today (the External-sync plan is what
//      registers a real one). Making absence visible in the call signature
//      forces callers to think about it.

export interface SyncSettingsDeps {
  /** Local database used to compute the current-local-DB hash. May be null
   *  when called from a non-db test fixture. */
  db: Database | null
  /** Backend used to hash and sync the db; null when no provider is
   *  configured. Pass a ref (or getter) to follow the live registry: the
   *  value is read on every use, so switching providers takes effect
   *  without a reload. A plain value is fine for tests. */
  backend: MaybeRefOrGetter<SyncBackend | null>
  /** Called after the provider config is saved. Production wires this to
   *  rebuild and re-register the backend from the new config. */
  onProviderConfigSaved?: (cfg: ProviderConfig) => void
  /** Called after a sync that did not abort, and after one that stopped
   *  once its merge was in the database (the upload failed, or an upload by
   *  a newer app came in between), e.g. to read again what the merge
   *  changed. Its own failure is logged, not recorded as a sync error. */
  afterSync?: () => Promise<void>
}

/** What the last successful "Sync now" did, for display. */
export interface LastSyncOutcome {
  atUtc: string
  decision: SyncOutcome['decision']
  conflicts: number
  uploaded: boolean
  /** The remote was last written under this device's name by another device (SYNC-02.4). */
  nameClash: boolean
}

/** The Web Lock a sync holds, so only one tab of the browser syncs at a time (SYNC-03.2). */
export const SYNC_LOCK_NAME = 'moneytracker-sync'

/** Shown when Sync now is pressed while another tab holds the sync lock (SYNC-03.2). */
export const ANOTHER_TAB_SYNCING = 'Another tab is syncing. Try again when it finishes.'

/** Shown beside a setting the browser refused to store (SYNC-01.11). */
export const STORAGE_REFUSED = 'Could not save: this browser does not let the app store settings.'

/** Shown after a sync that merged a remote written under this device's name by another device (SYNC-02.4). */
export const NAME_CLASH_NOTE =
  "The remote was last written under this device's name by another device. Give each device its own name."

// Module scope, not per composable instance: navigating away from Settings
// and back creates a new instance while the old sync may still be running.
// A per-instance flag would let the new instance start a second, parallel
// sync against the same database. Another tab is a separate script with a
// flag of its own: the Web Lock `SYNC_LOCK_NAME` covers that, where the
// browser has Web Locks.
const syncing = ref(false)

/** The browser's Web Locks, or undefined where there are none (jsdom, old browsers, insecure origins). */
function webLocks(): LockManager | undefined {
  return typeof navigator === 'undefined' ? undefined : navigator.locks
}

export interface SyncSettings {
  // Device name — editable. A name empty after trimming is not saved: the
  // stored name comes back (SYNC-02.2).
  deviceName: Ref<string>
  saveDeviceName: () => void
  /** `STORAGE_REFUSED` while the name in use could not be stored, else null. */
  deviceNameError: Ref<string | null>

  // Read-only displays.
  lastKnownRemoteState: Ref<RemoteState | null>
  lastFetchedRemoteSnapshot: Ref<SyncMetadata | null>

  // Computed on demand. `localHash` is null when the codec is unavailable
  // OR when recomputeLocalHash has not been called yet.
  localHash: Ref<string | null>
  localHashComputedAt: Ref<Date | null>
  recomputeLocalHash: () => Promise<void>

  // Provider config — editable through the reactive ref, persisted on save.
  providerConfig: Ref<ProviderConfig>
  saveProviderConfig: () => void
  /** `STORAGE_REFUSED` after a provider-config save the browser refused, else null. */
  providerConfigError: Ref<string | null>
  /** Why the GitHub Branch field is not saved (SYNC-01.18: git's branch-name rules), else null. */
  githubBranchError: Ref<string | null>
  /** The GitHub branch as stored: what the sync and "Create a README" use while the field holds a refused name. */
  githubBranchInUse: Ref<string>

  // Sync-now flow.
  /** True while a backend is registered (follows provider switches). */
  backendAvailable: ComputedRef<boolean>
  syncing: Ref<boolean>
  lastSyncError: Ref<SyncError | null>
  lastSyncOutcome: Ref<LastSyncOutcome | null>
  /** Why the last press of Sync now did not sync, though nothing failed (`ANOTHER_TAB_SYNCING`), else null. Never stored. */
  syncNotice: Ref<string | null>
  syncNow: () => Promise<void>
}

export function useSyncSettings(deps: SyncSettingsDeps): SyncSettings {
  // The name in use: what the form goes back to when a typed name is not kept.
  let nameInUse = getDeviceName()
  const deviceName = ref(nameInUse)
  const deviceNameError = ref<string | null>(isDeviceNameUnsaved() ? STORAGE_REFUSED : null)
  const lastKnownRemoteState = ref(loadLastKnownRemoteState())
  const lastFetchedRemoteSnapshot = ref(loadLastFetchedRemoteSnapshot())
  const providerConfig = ref<ProviderConfig>(loadProviderConfig())
  const providerConfigError = ref<string | null>(null)
  const githubBranchInUse = ref(githubBranch(providerConfig.value.github.branch))
  // A branch an earlier version stored invalid shows its message from the start (SYNC-01.18).
  const githubBranchError = ref<string | null>(
    githubBranchProblem(githubBranch(providerConfig.value.github.branch)),
  )

  const localHash = ref<string | null>(null)
  const localHashComputedAt = ref<Date | null>(null)

  const lastSyncError = ref<SyncError | null>(loadSyncError())
  const lastSyncOutcome = ref<LastSyncOutcome | null>(null)
  const syncNotice = ref<string | null>(null)
  const backendAvailable = computed(() => toValue(deps.backend) !== null)

  // Another tab's sync (announced once it has merged and read again) leaves
  // this tab's displays stale: read the last-known remote state and the last
  // sync error again from storage. Its sync is newer than the one this tab ran,
  // so this tab's own "last sync" line goes (TXLIST-17.4). Not while this tab
  // syncs itself; the Web Lock keeps the two apart anyway.
  if (getCurrentScope()) {
    const stop = listenForMerges(async () => {
      lastKnownRemoteState.value = loadLastKnownRemoteState()
      lastFetchedRemoteSnapshot.value = loadLastFetchedRemoteSnapshot()
      lastSyncError.value = loadSyncError()
      if (!syncing.value) lastSyncOutcome.value = null
    })
    // A sync that merged nothing (an empty repository, a failure, a no-op) announces nothing, but
    // writes or clears the stored error: the browser tells every other tab of that write.
    const onStorage = (e: StorageEvent) => {
      if (e.key === SYNC_ERROR_STORAGE_KEY || e.key === null) lastSyncError.value = loadSyncError()
    }
    window.addEventListener('storage', onStorage)
    onScopeDispose(() => {
      stop()
      window.removeEventListener('storage', onStorage)
    })
  }

  function saveDeviceNameNow(): void {
    const name = deviceName.value.trim()
    if (name === '') {
      // An emptied name is not a name: a reload would mint a random one.
      deviceName.value = nameInUse
      return
    }
    try {
      setDeviceName(name)
    } catch {
      // The browser refused to store it (SYNC-01.11): keep the name in use.
      deviceName.value = nameInUse
      deviceNameError.value = STORAGE_REFUSED
      return
    }
    nameInUse = name
    deviceName.value = name
    deviceNameError.value = null
  }

  function saveProviderConfigNow(): void {
    // The Branch field shows the branch it is saved as: trimmed, and main when
    // left empty, as the README link and the sync read it (SYNC-01.17).
    const github = providerConfig.value.github
    const branch = githubBranch(github.branch)
    // A name git would refuse is not saved (SYNC-01.18): the field keeps what was typed, so
    // it can be corrected, the other fields are saved, and the sync keeps the branch stored.
    const problem = githubBranchProblem(branch)
    githubBranchError.value = problem
    if (!problem && github.branch !== branch) github.branch = branch
    try {
      saveProviderConfig(
        problem
          ? {
              ...providerConfig.value,
              github: { ...github, branch: loadProviderConfig().github.branch },
            }
          : providerConfig.value,
      )
    } catch {
      // The browser refused to store it (SYNC-01.11): the form shows what is
      // stored again, and the provider in use stays as it is. Put back after
      // the refused value has been drawn: a radio that drew the refused pick
      // unchecks only when its model changes after that render.
      providerConfigError.value = STORAGE_REFUSED
      void nextTick(() => {
        providerConfig.value = loadProviderConfig()
        // The form shows the stored branch again, so the message is about that one.
        githubBranchError.value = githubBranchProblem(
          githubBranch(providerConfig.value.github.branch),
        )
      })
      return
    }
    providerConfigError.value = null
    githubBranchInUse.value = loadProviderConfig().github.branch
    // Pass a fresh copy of what was stored, never the form's reactive object:
    // transports keep the config they are built with, so sharing it would let
    // unsaved keystrokes (a half-typed token) reach a running sync.
    deps.onProviderConfigSaved?.(loadProviderConfig())
  }

  function recordSyncError(
    message: string,
    kind?: SyncErrorKind,
    target?: { repo: string; branch: string },
  ): void {
    const err: SyncError = { atUtc: new Date().toISOString(), message }
    if (kind && target) {
      err.kind = kind
      err.repo = target.repo
      err.branch = target.branch
    }
    lastSyncError.value = err
    try {
      saveSyncError(err)
    } catch {
      // The browser refuses to store it: shown now, only not kept for the next visit.
    }
  }

  async function recomputeLocalHash(): Promise<void> {
    const backend = toValue(deps.backend)
    if (!deps.db || !backend) {
      // Backend absent → External-sync plan has not landed yet. Leave the
      // row null so the UI can render "not available".
      localHash.value = null
      localHashComputedAt.value = null
      return
    }
    // Each call hashes the database fresh. Cheap-ish for small DBs but
    // explicitly not run reactively on every keystroke — the composable
    // only computes when the caller asks for it (mount + Recompute button).
    localHash.value = await backend.hashDatabase(deps.db)
    localHashComputedAt.value = new Date()
  }

  /**
   * Sync now. One sync at a time: the module-scope flag covers this tab
   * (checked and set before anything is awaited, so a second press here
   * starts nothing), and the Web Lock `SYNC_LOCK_NAME` the other tabs. When
   * another tab holds the lock this tab does not wait for it: it says so in
   * `syncNotice`. The browser releases the lock of a tab that closes or
   * reloads mid-sync. Without Web Locks the flag alone applies.
   */
  async function syncNow(): Promise<void> {
    const backend = toValue(deps.backend)
    const db = deps.db
    if (!db || !backend) return
    if (syncing.value) return
    syncing.value = true
    syncNotice.value = null
    try {
      const locks = webLocks()
      if (!locks) {
        await syncWith(db, backend)
        return
      }
      await locks.request(SYNC_LOCK_NAME, { ifAvailable: true }, async (lock) => {
        if (lock === null) {
          syncNotice.value = ANOTHER_TAB_SYNCING
          return
        }
        // Held until the whole sync is done, the reload after it included.
        await syncWith(db, backend)
      })
    } catch (e) {
      // The lock could not be requested at all; syncWith records its own errors.
      recordSyncError(e instanceof Error ? e.message : String(e))
    } finally {
      syncing.value = false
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
      lastFetchedRemoteSnapshot.value = snapshot
    } catch {
      // The browser refuses to store it: keep the row as it was.
    }
  }

  /** One sync of `db` through `backend`, with its outcome or error recorded for display. */
  async function syncWith(db: Database, backend: SyncBackend): Promise<void> {
    // The repository and branch this sync runs against: the stored ones, taken now, since the
    // fields stay editable while it runs.
    const github = loadProviderConfig().github
    const target = { repo: github.repo.trim(), branch: githubBranch(github.branch) }
    // Set when a merge is in the database, cleared once afterSync has run.
    let merged = false
    const readAgain = async () => {
      const hadMerged = merged
      merged = false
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
      getMetadata: async () => (seenRemote = await backend.getMetadata()),
      downloadDatabase: () => backend.downloadDatabase(),
      hashDatabase: (d) => backend.hashDatabase(d),
      tryUpload: async (local, metadata, expected) => {
        const ok = await backend.tryUpload(local, metadata, expected)
        if (ok) seenRemote = metadata
        return ok
      },
    }
    try {
      const outcome = await runSync(db, {
        backend: watched,
        // The stored name, never a half-typed one still in the field.
        deviceName: nameInUse,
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
      })
      if (outcome.decision === 'aborted-app-outdated') {
        // runSync returns normally here, but nothing was uploaded.
        recordSyncError(
          'Sync stopped: the remote database was written by a newer version of the app. Update this app (reload the page) and sync again.',
        )
        return
      }
      try {
        clearSyncError()
      } catch {
        // The browser refuses storage: nothing it holds can be cleared either.
      }
      lastSyncError.value = null
      lastSyncOutcome.value = {
        atUtc: new Date().toISOString(),
        decision: outcome.decision,
        conflicts: outcome.conflicts.length,
        uploaded: outcome.uploaded,
        nameClash: outcome.nameClash === true,
      }
      // Refresh displayed snapshots on success.
      lastKnownRemoteState.value = loadLastKnownRemoteState()
      cacheRemoteSnapshot(seenRemote)
      await readAgain()
      await recomputeLocalHash()
    } catch (e) {
      recordSyncError(
        e instanceof Error ? e.message : String(e),
        e instanceof GitHubEmptyRepositoryError ? 'github-empty-repository' : undefined,
        target,
      )
    } finally {
      // A sync that stopped after its merge (the upload failed, or an upload
      // by a newer app came in between) has still changed the database.
      if (merged) await readAgain()
    }
  }

  return {
    deviceName,
    saveDeviceName: saveDeviceNameNow,
    deviceNameError,
    lastKnownRemoteState,
    lastFetchedRemoteSnapshot,
    localHash,
    localHashComputedAt,
    recomputeLocalHash,
    providerConfig,
    saveProviderConfig: saveProviderConfigNow,
    providerConfigError,
    githubBranchError,
    githubBranchInUse,
    backendAvailable,
    syncing,
    lastSyncError,
    lastSyncOutcome,
    syncNotice,
    syncNow,
  }
}
