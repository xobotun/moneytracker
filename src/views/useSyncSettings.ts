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
import type { SyncBackend } from '@/sync/SyncBackend'
import {
  getDeviceName,
  isDeviceNameUnsaved,
  setDeviceName,
  loadLastKnownRemoteState,
  loadLastFetchedRemoteSnapshot,
  loadLastSyncOutcome,
  resetLastSyncOutcome,
  LAST_SYNC_OUTCOME_STORAGE_KEY,
  loadProviderConfig,
  saveProviderConfig,
  loadSyncError,
  SYNC_ERROR_STORAGE_KEY,
  githubBranch,
  type LastSyncOutcome,
  type ProviderConfig,
  type SyncError,
} from '@/sync/localState'
import { githubBranchProblem } from '@/sync/githubBranchName'
import { lastSyncedAt, onSyncFinished, syncing, type SyncRunResult } from '@/sync/syncStatus'
import {
  ANOTHER_TAB_SYNCING,
  STORAGE_REFUSED,
  SYNC_LOCK_NAME,
  runOneSync,
} from '@/sync/syncRunner'
import { listenForMerges } from '@/syncRefresh'
import { isProviderComplete, remoteFingerprint, requestSyncAfterConnect } from '@/sync/syncAfterConnect'
import type { RemoteState, SyncMetadata } from '@/sync/types'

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

export type { LastSyncOutcome }
export { ANOTHER_TAB_SYNCING, STORAGE_REFUSED, SYNC_LOCK_NAME }

/** Shown after a sync that merged a remote written under this device's name by another device (SYNC-02.4). */
export const NAME_CLASH_NOTE =
  "The remote was last written under this device's name by another device. Give each device its own name."

// The sync itself is `runOneSync` (`src/sync/syncRunner.ts`), shared with the
// automatic sync and loaded only when a sync runs. Its in-progress flag,
// `syncing`, is module scope (`src/sync/syncStatus.ts`), not per composable
// instance: navigating away from Settings and back creates a new instance
// while the old sync may still be running. Another tab is a separate script
// with a flag of its own: the Web Lock `SYNC_LOCK_NAME` covers that, where
// the browser has Web Locks.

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
  /**
   * Saves the provider settings. A save that leaves the active provider complete and changes the
   * remote it reaches or its credentials starts one sync (SYNC-14.4): 2 seconds after the last such
   * save, or at once with `atOnce` (a confirmed QR scan, SYNC-14.5).
   */
  saveProviderConfig: (options?: { atOnce?: boolean }) => void
  /** `STORAGE_REFUSED` after a provider-config save the browser refused, else null. */
  providerConfigError: Ref<string | null>
  /** Why the GitHub Branch field is not saved (SYNC-01.18: git's branch-name rules), else null. */
  githubBranchError: Ref<string | null>
  /** The GitHub branch as stored: what the sync and "Create a README" use while the field holds a refused name. */
  githubBranchInUse: Ref<string>
  /** The provider settings as stored, read again after every save: what the app syncs with. */
  storedProviderConfig: Ref<ProviderConfig>

  // Sync-now flow.
  /** True while a backend is registered (follows provider switches). */
  backendAvailable: ComputedRef<boolean>
  syncing: Ref<boolean>
  lastSyncError: Ref<SyncError | null>
  /** What this device's last successful sync did, Sync now's or an automatic one's (SYNC-13.10). */
  lastSyncOutcome: Ref<LastSyncOutcome | null>
  /** When this device last completed a sync, any tab's, or null: the "Last synced" line (SYNC-13.11). */
  lastSyncedAt: Ref<string | null>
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
  const storedProviderConfig = ref<ProviderConfig>(loadProviderConfig())
  const githubBranchInUse = ref(githubBranch(providerConfig.value.github.branch))
  // A branch an earlier version stored invalid shows its message from the start (SYNC-01.18).
  const githubBranchError = ref<string | null>(
    githubBranchProblem(githubBranch(providerConfig.value.github.branch)),
  )

  const localHash = ref<string | null>(null)
  const localHashComputedAt = ref<Date | null>(null)

  const lastSyncError = ref<SyncError | null>(loadSyncError())
  // The last successful sync's summary is kept on the device, so one an automatic sync made
  // before this page opened, or before a reload, shows too (SYNC-13.10).
  const lastSyncOutcome = ref<LastSyncOutcome | null>(loadLastSyncOutcome())
  const syncNotice = ref<string | null>(null)
  const backendAvailable = computed(() => toValue(deps.backend) !== null)

  /** True while this page's Sync now runs: it shows the result and recomputes the hash itself. */
  let pressing = false

  /** Shows how a sync of this tab ended: its outcome or its error, and what it stored. */
  function showResult(result: SyncRunResult): void {
    if (result.kind !== 'synced' && result.kind !== 'failed') return
    lastKnownRemoteState.value = loadLastKnownRemoteState()
    lastFetchedRemoteSnapshot.value = loadLastFetchedRemoteSnapshot()
    if (result.kind === 'failed') {
      lastSyncError.value = result.error
      return
    }
    lastSyncError.value = null
    lastSyncOutcome.value = result.outcome
  }

  // Another tab's sync (announced once it has merged and read again) leaves
  // this tab's displays stale: read the last-known remote state, the last
  // sync error and the last sync's summary again from storage. Its sync is
  // newer than the one this tab ran, so its summary replaces this tab's own
  // (TXLIST-17.4). Not while this tab syncs itself; the Web Lock keeps the two
  // apart anyway. A sync of this tab that this page did not start (an
  // automatic one, SYNC-13.10) is shown as it ends, its hash recomputed.
  if (getCurrentScope()) {
    const stop = listenForMerges(async () => {
      lastKnownRemoteState.value = loadLastKnownRemoteState()
      lastFetchedRemoteSnapshot.value = loadLastFetchedRemoteSnapshot()
      lastSyncError.value = loadSyncError()
      if (!syncing.value) lastSyncOutcome.value = loadLastSyncOutcome()
    })
    // A sync that merged nothing (an empty repository, a failure, a no-op) announces nothing, but
    // writes or clears the stored error and writes its summary: the browser tells every other tab
    // of that write.
    const onStorage = (e: StorageEvent) => {
      if (e.key === SYNC_ERROR_STORAGE_KEY || e.key === null) lastSyncError.value = loadSyncError()
      if ((e.key === LAST_SYNC_OUTCOME_STORAGE_KEY || e.key === null) && !syncing.value) {
        lastSyncOutcome.value = loadLastSyncOutcome()
      }
    }
    window.addEventListener('storage', onStorage)
    const stopFinished = onSyncFinished((result) => {
      showResult(result)
      // Sync now recomputes it itself, once.
      if (result.kind === 'synced' && !pressing) void recomputeAfterSync()
    })
    onScopeDispose(() => {
      stop()
      stopFinished()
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

  /** The sync after a connection (SYNC-14.4): as Sync now runs it, but waiting for the lock; not offline. */
  async function syncAfterConnect(): Promise<void> {
    const db = deps.db
    if (!db) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    await runOneSync({ db, backend: deps.backend, afterSync: deps.afterSync }, { wait: true })
  }

  function saveProviderConfigNow(options: { atOnce?: boolean } = {}): void {
    const fingerprintBefore = remoteFingerprint(loadProviderConfig())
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
    storedProviderConfig.value = loadProviderConfig()
    const remoteBefore = toValue(deps.backend)?.remoteId ?? null
    // Pass a fresh copy of what was stored, never the form's reactive object:
    // transports keep the config they are built with, so sharing it would let
    // unsaved keystrokes (a half-typed token) reach a running sync.
    deps.onProviderConfigSaved?.(loadProviderConfig())
    // Another provider, repository, branch or bucket has not synced yet: "Last synced" and the
    // summary told of the old one (SYNC-13.11). A new token for the same remote keeps them.
    if ((toValue(deps.backend)?.remoteId ?? null) !== remoteBefore) forgetLastSync()
    // Connected to another remote, or with other credentials, and complete (the automatic sync's
    // own test, a backend is registered, and every field the provider needs is filled in): sync now rather than at the next trigger (SYNC-14.4).
    if (
      toValue(deps.backend) !== null &&
      isProviderComplete(loadProviderConfig()) &&
      remoteFingerprint(loadProviderConfig()) !== fingerprintBefore
    ) {
      requestSyncAfterConnect(syncAfterConnect, options.atOnce === true)
    }
  }

  function forgetLastSync(): void {
    try {
      resetLastSyncOutcome()
    } catch {
      // The browser refuses storage: this page forgets it all the same.
    }
    lastSyncOutcome.value = null
    lastSyncedAt.value = null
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

  /** Recomputes the local hash after a sync; a failure leaves the row as it was. */
  async function recomputeAfterSync(): Promise<void> {
    try {
      await recomputeLocalHash()
    } catch (e) {
      console.warn('Could not hash the database after the sync.', e)
    }
  }

  /**
   * Sync now: `runOneSync` (`src/sync/syncRunner.ts`), which runs one sync at a
   * time in this tab and, through the Web Lock `SYNC_LOCK_NAME`, in the
   * browser. When another tab holds the lock this tab does not wait for it: it
   * says so in `syncNotice` (SYNC-03.2).
   */
  async function syncNow(): Promise<void> {
    const db = deps.db
    if (!db || !toValue(deps.backend) || syncing.value) return
    syncNotice.value = null
    pressing = true
    let result: SyncRunResult
    try {
      result = await runOneSync({ db, backend: deps.backend, afterSync: deps.afterSync })
    } finally {
      pressing = false
    }
    if (result.kind === 'another-tab') syncNotice.value = ANOTHER_TAB_SYNCING
    showResult(result)
    if (result.kind === 'synced') await recomputeAfterSync()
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
    storedProviderConfig,
    backendAvailable,
    syncing,
    lastSyncError,
    lastSyncOutcome,
    lastSyncedAt,
    syncNotice,
    syncNow,
  }
}
