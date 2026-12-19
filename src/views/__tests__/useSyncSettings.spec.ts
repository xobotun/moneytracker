import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { effectScope, nextTick, shallowRef } from 'vue'
import { useSyncSettings } from '../useSyncSettings'
import { announceMerge, listenForMerges } from '../../syncRefresh'
import { Database } from '../../db/Database'
import type { SyncBackend } from '../../sync/SyncBackend'
import { ALL_MIGRATIONS, runMigrations } from '../../db/migrations'
import { FakeSyncBackend } from '../../sync/__tests__/fakes'
import { seedTag } from '../../sync/__tests__/helpers'
import { SyncedSettingsRepository } from '../../db/repositories/SyncedSettingsRepository'
import { HOME_ZONE } from '../../db/SyncedSettingKey'
import { held } from '../../components/budgets/__tests__/dbInitMock'
import { useTimeSettingsStore } from '../../stores/timeSettings'
import { createPinia, setActivePinia } from 'pinia'
import { readSchemaVersion } from '../../sync/schemaVersion'
import {
  saveLastKnownRemoteState,
  saveLastFetchedRemoteSnapshot,
  EMPTY_PROVIDER_CONFIG,
  loadProviderConfig,
  saveProviderConfig,
  getDeviceName,
  setDeviceName,
  saveSyncError,
  loadSyncError,
  loadLastKnownRemoteState as loadLastKnownRemoteStateForTest,
  loadLastFetchedRemoteSnapshot as loadLastFetchedRemoteSnapshotForTest,
  loadLastSyncOutcome,
  saveLastSyncOutcome,
} from '../../sync/localState'
import { runOneSync } from '../../sync/syncRunner'
import { lastSyncedAt, readLastSyncedAgain } from '../../sync/syncStatus'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

vi.mock('../../syncRefresh', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../syncRefresh')>()),
  announceMerge: vi.fn(),
  listenForMerges: vi.fn(() => () => {}),
}))

async function migratedDb(): Promise<Database> {
  const db = new Database()
  await db.init()
  await runMigrations(db, ALL_MIGRATIONS)
  return db
}

// A minimal backend stub — only the method the composable uses.
function fakeBackend(hash: string): SyncBackend {
  return {
    remoteId: 'stub',
    getMetadata: async () => null,
    downloadDatabase: async () => {
      throw new Error('not used here')
    },
    hashDatabase: async () => hash,
    tryUpload: async () => true,
  }
}

// `null as unknown as Database` only goes through the composable when the
// backend is also null — exercised below in the "DB unavailable" test.
const NO_DB = null as unknown as Database | null

describe('useSyncSettings', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  describe('device name', () => {
    it('exposes the persisted device name and updates the underlying store on save', () => {
      const s = useSyncSettings({ db: NO_DB, backend: null })
      // Default minted on first read.
      expect(s.deviceName.value).toMatch(/^.+ on .+ · [0-9a-f]{8}$/)

      s.deviceName.value = 'My laptop'
      s.saveDeviceName()
      expect(getDeviceName()).toBe('My laptop')
    })

    it('SYNC-02.2 an emptied name puts the stored name back and saves nothing', () => {
      setDeviceName('Office laptop')
      const s = useSyncSettings({ db: NO_DB, backend: null })
      const setItem = vi.spyOn(Storage.prototype, 'setItem')
      try {
        for (const emptied of ['', '   ']) {
          s.deviceName.value = emptied
          s.saveDeviceName()
          expect(s.deviceName.value).toBe('Office laptop')
        }
        expect(setItem).not.toHaveBeenCalled()
      } finally {
        setItem.mockRestore()
      }
      expect(getDeviceName()).toBe('Office laptop')
      expect(s.deviceNameError.value).toBeNull()
    })

    it('SYNC-02.2 a typed name is saved trimmed', () => {
      const s = useSyncSettings({ db: NO_DB, backend: null })
      s.deviceName.value = '  Office laptop  '
      s.saveDeviceName()
      expect(getDeviceName()).toBe('Office laptop')
      expect(s.deviceName.value).toBe('Office laptop')
    })
  })

  describe('last sync row', () => {
    it('reports "never" when no sync has happened', () => {
      const s = useSyncSettings({ db: NO_DB, backend: null })
      expect(s.lastKnownRemoteState.value).toBeNull()
    })

    it('returns the persisted lastKnownRemoteState', () => {
      saveLastKnownRemoteState({
        device: 'My laptop · a3f4b7e1',
        uploadedAtUtc: '2026-05-22T10:00:00.000Z',
        hash: 'abc',
      })
      const s = useSyncSettings({ db: NO_DB, backend: null })
      expect(s.lastKnownRemoteState.value).toEqual({
        device: 'My laptop · a3f4b7e1',
        uploadedAtUtc: '2026-05-22T10:00:00.000Z',
        hash: 'abc',
      })
    })
  })

  describe('current local DB row', () => {
    it('is null when no backend is available', async () => {
      const s = useSyncSettings({ db: NO_DB, backend: null })
      await s.recomputeLocalHash()
      expect(s.localHash.value).toBeNull()
      expect(s.localHashComputedAt.value).toBeNull()
    })

    it('computes the hash on demand and stores the computation time', async () => {
      const backend = fakeBackend('cafef00d')
      const fakeDb = {} as Database // backend.hashDatabase never touches the db in the fake
      const s = useSyncSettings({ db: fakeDb, backend })
      const before = Date.now()
      await s.recomputeLocalHash()
      expect(s.localHash.value).toBe('cafef00d')
      const at = s.localHashComputedAt.value
      expect(at).not.toBeNull()
      expect(at!.getTime()).toBeGreaterThanOrEqual(before)
    })
  })

  describe('last seen remote row', () => {
    it('reports null when no snapshot has been cached', () => {
      const s = useSyncSettings({ db: NO_DB, backend: null })
      expect(s.lastFetchedRemoteSnapshot.value).toBeNull()
    })

    it('returns the cached snapshot', () => {
      saveLastFetchedRemoteSnapshot({
        device: 'Office iMac · 7b22ee01',
        uploadedAtUtc: '2026-05-22T16:10:00.000Z',
        hash: 'd12af4',
        migrationVersion: 2,
      })
      const s = useSyncSettings({ db: NO_DB, backend: null })
      expect(s.lastFetchedRemoteSnapshot.value?.device).toBe('Office iMac · 7b22ee01')
    })
  })

  describe('storage that refuses writes', () => {
    const REFUSED = 'Could not save: this browser does not let the app store settings.'

    it('SYNC-01.11 a refused save shows the message and puts the old value back', async () => {
      saveProviderConfig({
        ...EMPTY_PROVIDER_CONFIG,
        active: 'github',
        github: { repo: 'me/money', branch: 'main', token: 'ghp_old' },
      })
      setDeviceName('Office laptop')
      const saved = vi.fn()
      const s = useSyncSettings({ db: NO_DB, backend: null, onProviderConfigSaved: saved })
      expect(s.providerConfigError.value).toBeNull()
      expect(s.deviceNameError.value).toBeNull()

      // The browser stops storing anything (site data blocked meanwhile).
      const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('The operation is insecure.', 'SecurityError')
      })
      try {
        s.providerConfig.value.active = 's3'
        s.providerConfig.value.github.token = 'ghp_new'
        expect(() => s.saveProviderConfig()).not.toThrow()
        expect(s.providerConfigError.value).toBe(REFUSED)
        // Put back once the refused pick has been drawn (see the SettingsView radio test).
        await nextTick()
        expect(s.providerConfig.value.active).toBe('github')
        expect(s.providerConfig.value.github.token).toBe('ghp_old')
        expect(saved).not.toHaveBeenCalled() // the old provider stays active

        s.deviceName.value = 'Phone'
        expect(() => s.saveDeviceName()).not.toThrow()
        expect(s.deviceNameError.value).toBe(REFUSED)
        expect(s.deviceName.value).toBe('Office laptop')
      } finally {
        refuse.mockRestore()
      }
      expect(loadProviderConfig().github.token).toBe('ghp_old')
      expect(getDeviceName()).toBe('Office laptop')

      // Once storage takes writes again, a save clears the message.
      s.deviceName.value = 'Phone'
      s.saveDeviceName()
      expect(s.deviceNameError.value).toBeNull()
      expect(getDeviceName()).toBe('Phone')
      s.providerConfig.value.active = 's3'
      s.saveProviderConfig()
      expect(s.providerConfigError.value).toBeNull()
      expect(saved).toHaveBeenCalledTimes(1)
    })
  })

  describe('syncing under the stored name', () => {
    it('SYNC-02.2 a sync runs under the stored name, not under text still in the field', async () => {
      setDeviceName('Office laptop')
      const db = await migratedDb()
      const backend = new FakeSyncBackend()
      try {
        const s = useSyncSettings({ db, backend })
        s.deviceName.value = 'Phone (half-typ' // typed, not saved yet

        await s.syncNow()

        expect(backend.peekMeta()?.device).toBe('Office laptop')
      } finally {
        await db.close()
        await backend.close()
      }
    })
  })

  describe('a sync while storage refuses writes', () => {
    it('SYNC-01.11 a sync whose record the browser refuses to store says it could not save', async () => {
      const db = await migratedDb()
      const backend = new FakeSyncBackend()
      const s = useSyncSettings({ db, backend })
      // The browser stops storing anything (a full quota) after Settings opened.
      const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
      })
      try {
        await expect(s.syncNow()).resolves.toBeUndefined()

        expect(backend.peekMeta()).not.toBeNull() // the upload itself landed
        expect(s.lastSyncError.value?.message).toBe(
          'Could not save: this browser does not let the app store settings.',
        )
        expect(s.syncing.value).toBe(false)
      } finally {
        refuse.mockRestore()
        await db.close()
        await backend.close()
      }
    })
  })

  describe('provider config', () => {
    it('exposes EMPTY_PROVIDER_CONFIG when nothing is stored', () => {
      const s = useSyncSettings({ db: NO_DB, backend: null })
      expect(s.providerConfig.value).toEqual(EMPTY_PROVIDER_CONFIG)
    })

    it('saves edits to the underlying provider-config store', () => {
      const s = useSyncSettings({ db: NO_DB, backend: null })
      s.providerConfig.value.active = 's3'
      s.providerConfig.value.s3.bucket = 'my-bucket'
      s.saveProviderConfig()
      const reloaded = loadProviderConfig()
      expect(reloaded.active).toBe('s3')
      expect(reloaded.s3.bucket).toBe('my-bucket')
    })

    it("SYNC-01.17 GitHub's Branch is saved and shown without its spaces, and as main when left empty", () => {
      const saved = vi.fn()
      const s = useSyncSettings({ db: NO_DB, backend: null, onProviderConfigSaved: saved })
      for (const [typed, kept] of [
        ['   ', 'main'],
        [' money ', 'money'],
        ['', 'main'],
      ] as const) {
        s.providerConfig.value.github.branch = typed
        s.saveProviderConfig()
        expect(s.providerConfig.value.github.branch, JSON.stringify(typed)).toBe(kept)
        expect(loadProviderConfig().github.branch, JSON.stringify(typed)).toBe(kept)
        expect(saved).toHaveBeenLastCalledWith(
          expect.objectContaining({ github: expect.objectContaining({ branch: kept }) }),
        )
      }
    })

    it('SYNC-01.18 a Branch git would refuse is not saved, says why, and leaves the other settings and the stored branch alone', () => {
      const saved = vi.fn()
      const s = useSyncSettings({ db: NO_DB, backend: null, onProviderConfigSaved: saved })
      s.providerConfig.value.github.branch = 'money'
      s.saveProviderConfig()
      expect(s.githubBranchError.value).toBeNull()

      s.providerConfig.value.github.branch = 'my data'
      s.providerConfig.value.github.repo = 'acme-co/budget-data'
      s.saveProviderConfig()

      expect(s.githubBranchError.value).toBe(
        '"my data" is not a valid branch name: it cannot hold a space.',
      )
      // The field keeps what was typed, so it can be corrected; the store keeps the last good branch.
      expect(s.providerConfig.value.github.branch).toBe('my data')
      expect(loadProviderConfig().github.branch).toBe('money')
      expect(loadProviderConfig().github.repo).toBe('acme-co/budget-data')
      expect(saved).toHaveBeenLastCalledWith(
        expect.objectContaining({ github: expect.objectContaining({ branch: 'money' }) }),
      )

      s.providerConfig.value.github.branch = ' feature/data '
      s.saveProviderConfig()
      expect(s.githubBranchError.value).toBeNull()
      expect(loadProviderConfig().github.branch).toBe('feature/data')
    })

    it('SYNC-01.18 a branch an earlier version stored invalid shows its message from the start, and stays stored until corrected', () => {
      saveProviderConfig({
        ...EMPTY_PROVIDER_CONFIG,
        github: { repo: 'me/money', branch: 'my data', token: 't' },
      })
      const s = useSyncSettings({ db: NO_DB, backend: null })
      expect(s.githubBranchError.value).toBe(
        '"my data" is not a valid branch name: it cannot hold a space.',
      )
      expect(s.providerConfig.value.github.branch).toBe('my data')

      s.providerConfig.value.github.branch = 'money'
      s.saveProviderConfig()
      expect(s.githubBranchError.value).toBeNull()
      expect(loadProviderConfig().github.branch).toBe('money')
    })

    it('SYNC-01.18 a Branch git accepts but looks odd, "@" alone, is saved', () => {
      const s = useSyncSettings({ db: NO_DB, backend: null })
      s.providerConfig.value.github.branch = '@'
      s.saveProviderConfig()
      expect(s.githubBranchError.value).toBeNull()
      expect(loadProviderConfig().github.branch).toBe('@')
    })

    it('SYNC-01.18 the branch message goes when storage refuses the save, and the refusal is the one shown', async () => {
      const s = useSyncSettings({ db: NO_DB, backend: null })
      s.providerConfig.value.github.branch = 'my data'
      const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('The operation is insecure.', 'SecurityError')
      })
      try {
        s.saveProviderConfig()
        await nextTick()
      } finally {
        refuse.mockRestore()
      }
      expect(s.providerConfigError.value).toBe(
        'Could not save: this browser does not let the app store settings.',
      )
      // The form is back to what is stored ("main"), so no message about the refused text.
      expect(s.providerConfig.value.github.branch).toBe('main')
      expect(s.githubBranchError.value).toBeNull()
    })
  })
})

describe('useSyncSettings — syncNow + lastSyncError', () => {
  beforeEach(() => localStorage.clear())

  it('exposes syncing = false initially', () => {
    const s = useSyncSettings({ db: null, backend: null })
    expect(s.syncing.value).toBe(false)
  })

  it('exposes lastSyncError loaded from localState', () => {
    saveSyncError({ atUtc: '2026-05-28T10:00:00.000Z', message: 'Auth failed' })
    const s = useSyncSettings({ db: null, backend: null })
    expect(s.lastSyncError.value?.message).toBe('Auth failed')
  })

  it('syncNow toggles syncing during the call', async () => {
    const db = await migratedDb()
    const backend = new FakeSyncBackend()
    const s = useSyncSettings({ db, backend })
    const p = s.syncNow()
    expect(s.syncing.value).toBe(true)
    await p
    expect(s.syncing.value).toBe(false)
    await db.close()
    await backend.close()
  })

  it('SYNC-04.9 a successful sync now fills the last seen remote row', async () => {
    const db = await migratedDb()
    const backend = new FakeSyncBackend()
    const s = useSyncSettings({ db, backend })
    expect(s.lastFetchedRemoteSnapshot.value).toBeNull()
    await s.syncNow()
    const meta = await backend.getMetadata()
    expect(meta).not.toBeNull()
    expect(s.lastFetchedRemoteSnapshot.value).toEqual(meta)
    expect(loadLastFetchedRemoteSnapshotForTest()).toEqual(meta)
    await db.close()
  })

  it('SYNC-04.9 a failed sync leaves the last seen remote row as it was', async () => {
    const previous = {
      device: 'Office iMac · 7b22ee01',
      uploadedAtUtc: '2026-05-22T16:10:00.000Z',
      hash: 'd12af4',
      migrationVersion: 2,
    }
    saveLastFetchedRemoteSnapshot(previous)
    const db = await migratedDb()
    // A remote that differs from the cached snapshot, read before the upload fails.
    const remote = await migratedDb()
    const backend = new FakeSyncBackend()
    const seen = {
      device: 'Laptop · 99aa00ff',
      uploadedAtUtc: '2026-05-23T09:00:00.000Z',
      hash: 'sha256:another-remote',
      migrationVersion: ALL_MIGRATIONS.length,
    }
    await backend.setRemote(remote, seen)
    const read = vi.spyOn(backend, 'getMetadata')
    backend.tryUpload = async () => {
      throw new Error('offline')
    }
    const s = useSyncSettings({ db, backend })
    expect(s.lastFetchedRemoteSnapshot.value).toEqual(previous)
    await s.syncNow()
    expect(read).toHaveBeenCalled()
    expect(s.lastSyncError.value?.message).toMatch(/offline/)
    expect(s.lastFetchedRemoteSnapshot.value).toEqual(previous)
    expect(loadLastFetchedRemoteSnapshotForTest()).toEqual(previous)
    await db.close()
    await backend.close()
  })

  it('syncNow clears lastSyncError on success', async () => {
    saveSyncError({ atUtc: '2026-05-28T10:00:00.000Z', message: 'old' })
    const db = await migratedDb()
    const backend = new FakeSyncBackend()
    const s = useSyncSettings({ db, backend })
    await s.syncNow()
    expect(s.lastSyncError.value).toBeNull()
    expect(loadSyncError()).toBeNull()
    await db.close()
    await backend.close()
  })

  it('syncNow records an error when the backend throws', async () => {
    const db = await migratedDb()
    const failingBackend = {
      remoteId: 'failing',
      getMetadata: async () => {
        throw new Error('boom')
      },
      downloadDatabase: async () => {
        throw new Error('boom')
      },
      hashDatabase: async () => 'sha256:0',
      tryUpload: async () => false,
    }
    const s = useSyncSettings({ db, backend: failingBackend })
    await s.syncNow()
    expect(s.lastSyncError.value?.message).toMatch(/boom/)
    await db.close()
  })

  it('syncNow is a no-op when no backend is registered', async () => {
    const db = await migratedDb()
    const s = useSyncSettings({ db, backend: null })
    await s.syncNow()
    expect(s.syncing.value).toBe(false)
    expect(s.lastSyncError.value).toBeNull()
    await db.close()
  })
})

describe('useSyncSettings — sync outcome, live backend, shared guard', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  /** A remote written by a newer app version: runSync aborts without merging. */
  function newerSchemaBackend(): SyncBackend {
    return {
      remoteId: 'newer',
      getMetadata: async () => ({
        device: 'other-device',
        uploadedAtUtc: '2026-05-20T10:00:00.000Z',
        hash: 'sha256:remote',
        migrationVersion: 999,
      }),
      downloadDatabase: async () => {
        throw new Error('must not download a newer-schema remote')
      },
      hashDatabase: async () => 'sha256:local',
      tryUpload: async () => true,
    }
  }

  it('reports an aborted sync (remote from a newer app version) as an error, not success', async () => {
    saveSyncError({ atUtc: '2026-05-28T10:00:00.000Z', message: 'old' })
    const db = await migratedDb()
    const s = useSyncSettings({ db, backend: newerSchemaBackend() })
    await s.syncNow()
    expect(s.lastSyncError.value?.message).toMatch(/newer version/i)
    expect(loadSyncError()?.message).toMatch(/newer version/i)
    await db.close()
  })

  it('migrates a remote written by an older app version, then merges it', async () => {
    const db = await migratedDb()
    const backend = new FakeSyncBackend()
    // A database written by an older app: the migrations up to version 2.
    const old = new Database()
    await old.init()
    await runMigrations(old, ALL_MIGRATIONS.slice(0, 2))
    const at = '2026-05-21T00:00:00.000Z'
    await seedTag(old, { id: 'tag000000001', name: 'Home', created: at, updated: at })
    await backend.setRemote(old, {
      device: 'older app',
      uploadedAtUtc: at,
      // Hashed by the older app over its own tables; this build hashes tables
      // the old schema lacks, so the value stands in for that hash.
      hash: 'sha256:hashed-by-the-older-app',
      migrationVersion: 2,
    })
    // The schema version of the downloaded copy as downloaded, and when the
    // sync is done with it.
    let downloadedVersion: number | null = null
    let mergedVersion: number | null = null
    const download = backend.downloadDatabase.bind(backend)
    backend.downloadDatabase = async () => {
      const remote = await download()
      downloadedVersion = await readSchemaVersion(remote)
      const close = remote.close.bind(remote)
      remote.close = async () => {
        mergedVersion = await readSchemaVersion(remote)
        await close()
      }
      return remote
    }
    const s = useSyncSettings({ db, backend })

    await s.syncNow()

    expect(s.lastSyncError.value).toBeNull()
    expect(s.lastSyncOutcome.value).toMatchObject({ decision: 'merge', uploaded: true })
    expect(downloadedVersion).toBe(2)
    expect(mergedVersion).toBe(await readSchemaVersion(db))
    expect(backend.peekMeta()?.migrationVersion).toBe(await readSchemaVersion(db))
    expect(await db.exec('SELECT id FROM tags')).toEqual([{ id: 'tag000000001' }])
    await db.close()
    await backend.close()
  })

  it('exposes a summary of the last successful sync', async () => {
    const db = await migratedDb()
    const backend = new FakeSyncBackend()
    const s = useSyncSettings({ db, backend })
    await s.syncNow()
    expect(s.lastSyncOutcome.value).toMatchObject({ decision: 'first-sync-upload', conflicts: 0 })
    await db.close()
    await backend.close()
  })

  // Carry 4 of the budgets step 2: what the merge brought (transactions,
  // budgets, settled budget_counts rows) is in the database, so the stores
  // read it again, though the sync failed.
  it('runs afterSync after a merge whose upload failed, and records the error', async () => {
    const db = await migratedDb()
    const backend = new FakeSyncBackend()
    const remote = await migratedDb()
    const at = '2026-05-21T00:00:00.000Z'
    await seedTag(remote, { id: 'tag000000001', name: 'Home', created: at, updated: at })
    await backend.setRemote(remote, {
      device: 'other device',
      uploadedAtUtc: at,
      hash: await backend.hashDatabase(remote),
      migrationVersion: await readSchemaVersion(remote),
    })
    backend.tryUpload = async () => {
      throw new Error('offline')
    }
    const afterSync = vi.fn(async () => {})
    const s = useSyncSettings({ db, backend, afterSync })

    await s.syncNow()

    expect(s.lastSyncError.value?.message).toBe('offline')
    expect(await db.exec('SELECT id FROM tags')).toEqual([{ id: 'tag000000001' }])
    expect(afterSync).toHaveBeenCalledTimes(1)
    await db.close()
    await backend.close()
  })

  it('runs afterSync after a merge whose upload lost to an upload by a newer app', async () => {
    const db = await migratedDb()
    const backend = new FakeSyncBackend()
    const remote = await migratedDb()
    const at = '2026-05-21T00:00:00.000Z'
    await seedTag(remote, { id: 'tag000000001', name: 'Home', created: at, updated: at })
    const version = await readSchemaVersion(remote)
    await backend.setRemote(remote, {
      device: 'other device',
      uploadedAtUtc: at,
      hash: await backend.hashDatabase(remote),
      migrationVersion: version,
    })
    // While this device merges, a device running a newer app uploads.
    backend.tryUpload = async () => {
      await backend.setRemote(await migratedDb(), {
        device: 'newer app',
        uploadedAtUtc: '2026-05-21T01:00:00.000Z',
        hash: 'sha256:newer',
        migrationVersion: version + 1,
      })
      return false
    }
    const afterSync = vi.fn(async () => {})
    const s = useSyncSettings({ db, backend, afterSync })

    vi.useFakeTimers({ toFake: ['setTimeout'] }) // the backoff before the second attempt
    try {
      const syncing = s.syncNow()
      await vi.waitFor(async () => {
        await vi.runOnlyPendingTimersAsync()
        expect(s.syncing.value).toBe(false)
      })
      await syncing
    } finally {
      vi.useRealTimers()
    }

    expect(s.lastSyncError.value?.message).toMatch(/newer version of the app/)
    expect(await db.exec('SELECT id FROM tags')).toEqual([{ id: 'tag000000001' }])
    expect(afterSync).toHaveBeenCalledTimes(1)
    await db.close()
    await backend.close()
  })

  it('runs afterSync after a successful sync, not after one that merged nothing', async () => {
    const db = await migratedDb()
    const backend = new FakeSyncBackend()
    const failingBackend: SyncBackend = {
      ...fakeBackend('sha256:0'),
      getMetadata: async () => {
        throw new Error('boom')
      },
    }
    const afterSync = vi.fn(async () => {})

    await useSyncSettings({ db, backend, afterSync }).syncNow()
    expect(afterSync).toHaveBeenCalledTimes(1)

    // A successful merge: once.
    const remote = await migratedDb()
    const at = '2026-05-21T00:00:00.000Z'
    await seedTag(remote, { id: 'tag000000001', name: 'Home', created: at, updated: at })
    await backend.setRemote(remote, {
      device: 'other device',
      uploadedAtUtc: at,
      hash: await backend.hashDatabase(remote),
      migrationVersion: await readSchemaVersion(remote),
    })
    const merging = useSyncSettings({ db, backend, afterSync })
    await merging.syncNow()
    expect(merging.lastSyncOutcome.value?.decision).toBe('merge')
    expect(afterSync).toHaveBeenCalledTimes(2)

    await useSyncSettings({ db, backend: newerSchemaBackend(), afterSync }).syncNow()
    await useSyncSettings({ db, backend: failingBackend, afterSync }).syncNow()
    expect(afterSync).toHaveBeenCalledTimes(2)

    // A failing afterSync is logged; the sync itself succeeded.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const rejecting = vi.fn(async () => {
      throw new Error('reload failed')
    })
    const s = useSyncSettings({ db, backend, afterSync: rejecting })
    await s.syncNow()
    expect(rejecting).toHaveBeenCalledTimes(1)
    expect(s.lastSyncError.value).toBeNull()
    expect(loadSyncError()).toBeNull()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
    await db.close()
    await backend.close()
  })

  it('follows the backend currently registered, not the one present at setup', async () => {
    const db = await migratedDb()
    const backend = shallowRef<SyncBackend | null>(fakeBackend('sha256:a'))
    const s = useSyncSettings({ db, backend })
    expect(s.backendAvailable.value).toBe(true)

    backend.value = null // e.g. the user switched the provider to "None"
    expect(s.backendAvailable.value).toBe(false)
    await s.recomputeLocalHash()
    expect(s.localHash.value).toBeNull()
    await db.close()
  })

  it('reports provider-config saves so the backend can be rebuilt', () => {
    const saved: string[] = []
    const s = useSyncSettings({
      db: null,
      backend: null,
      onProviderConfigSaved: (cfg) => saved.push(cfg.active),
    })
    s.providerConfig.value.active = 'github'
    s.saveProviderConfig()
    expect(saved).toEqual(['github'])
  })

  it('hands the rebuilt backend a snapshot, so later unsaved edits cannot reach it', () => {
    let received: import('../../sync/localState').ProviderConfig | null = null
    const s = useSyncSettings({
      db: null,
      backend: null,
      onProviderConfigSaved: (cfg) => {
        received = cfg
      },
    })
    s.providerConfig.value.github.token = 'saved-token'
    s.saveProviderConfig()
    s.providerConfig.value.github.token = 'half-typ' // the user keeps typing, not saved yet
    expect(received!.github.token).toBe('saved-token')
  })

  it('shares the in-progress flag across instances, so a second page instance cannot start a parallel sync', async () => {
    const db = await migratedDb()
    let releaseMetadata!: () => void
    let syncsStarted = 0
    const slowBackend: SyncBackend = {
      remoteId: 'slow',
      getMetadata: () =>
        new Promise((resolve) => {
          syncsStarted++
          releaseMetadata = () => resolve(null)
        }),
      downloadDatabase: async () => {
        throw new Error('not used')
      },
      hashDatabase: async () => 'sha256:x',
      tryUpload: async () => true,
    }
    const first = useSyncSettings({ db, backend: slowBackend })
    const running = first.syncNow()
    // The user navigates away and back: a fresh composable instance.
    const second = useSyncSettings({ db, backend: slowBackend })
    expect(second.syncing.value).toBe(true)
    await second.syncNow() // must return without starting a sync

    await vi.waitFor(() => expect(releaseMetadata).toBeDefined())
    expect(syncsStarted).toBe(1)
    releaseMetadata()
    await running
    expect(second.syncing.value).toBe(false)
    await db.close()
  })
})

/** navigator.locks as the browser keeps them for all of its tabs (only `ifAvailable` requests). */
function fakeLocks() {
  const requests: [string, LockOptions][] = []
  const events: string[] = []
  let heldElsewhere = false
  let held = false
  const manager = {
    async request(
      name: string,
      options: LockOptions,
      callback: (lock: Lock | null) => Promise<unknown>,
    ): Promise<unknown> {
      requests.push([name, options])
      if (held || heldElsewhere) return callback(null)
      held = true
      events.push('acquired')
      try {
        return await callback({ name, mode: 'exclusive' } as Lock)
      } finally {
        held = false
        events.push('released')
      }
    },
  }
  return {
    manager,
    requests,
    events,
    /** Tab A starts a sync and holds the lock. */
    holdInAnotherTab: () => {
      heldElsewhere = true
    },
    /** Tab A closed or reloaded: the browser released its lock. */
    releaseInAnotherTab: () => {
      heldElsewhere = false
    },
  }
}

function installLocks(manager: unknown): () => void {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: manager })
  return () => {
    delete (navigator as { locks?: unknown }).locks
  }
}

// Two tabs of one browser: design §4.4 of the stories build, one test per row
// (row 4, a tab closed while syncing, is a Playwright journey).
describe('useSyncSettings — SYNC-03.2 one sync across tabs', () => {
  const ANOTHER_TAB = 'Another tab is syncing. Try again when it finishes.'
  let db: Database | null = null
  let backend: FakeSyncBackend | null = null
  let uninstall: (() => void) | null = null

  beforeEach(async () => {
    localStorage.clear()
    db = await migratedDb()
    backend = new FakeSyncBackend()
  })

  afterEach(async () => {
    uninstall?.()
    uninstall = null
    await db?.close()
    await backend?.close()
  })

  it('SYNC-03.2 row 1: with no other tab syncing, Sync now syncs and holds the lock until the upload is done', async () => {
    const locks = fakeLocks()
    uninstall = installLocks(locks.manager)
    const upload = backend!.tryUpload.bind(backend!)
    backend!.tryUpload = async (...args) => {
      locks.events.push('upload')
      return upload(...args)
    }
    const s = useSyncSettings({ db, backend })

    await s.syncNow()

    expect(locks.requests).toEqual([['moneytracker-sync', { ifAvailable: true }]])
    expect(locks.events).toEqual(['acquired', 'upload', 'released'])
    expect(s.lastSyncOutcome.value?.decision).toBe('first-sync-upload')
    expect(s.syncNotice.value).toBeNull()
  })

  it('SYNC-03.2 row 2: while another tab syncs, Sync now does not sync and says another tab is syncing', async () => {
    const locks = fakeLocks()
    uninstall = installLocks(locks.manager)
    locks.holdInAnotherTab()
    const getMetadata = vi.spyOn(backend!, 'getMetadata')
    const hashDatabase = vi.spyOn(backend!, 'hashDatabase')
    const s = useSyncSettings({ db, backend })

    await s.syncNow()

    expect(locks.requests).toEqual([['moneytracker-sync', { ifAvailable: true }]])
    expect(getMetadata).not.toHaveBeenCalled()
    expect(hashDatabase).not.toHaveBeenCalled()
    expect(backend!.peekMeta()).toBeNull()
    expect(s.syncNotice.value).toBe(ANOTHER_TAB)
    // Not a failed sync: nothing is recorded as one.
    expect(s.lastSyncError.value).toBeNull()
    expect(loadSyncError()).toBeNull()
    expect(s.lastSyncOutcome.value).toBeNull()
    expect(s.syncing.value).toBe(false)
  })

  it('SYNC-03.2 row 3: pressing Sync now again while this tab syncs starts nothing', async () => {
    const locks = fakeLocks()
    uninstall = installLocks(locks.manager)
    let release!: () => void
    const reached = new Promise<void>((resolve) => {
      const getMetadata = backend!.getMetadata.bind(backend!)
      backend!.getMetadata = async () => {
        resolve()
        await new Promise<void>((r) => (release = r))
        return getMetadata()
      }
    })
    const s = useSyncSettings({ db, backend })

    const running = s.syncNow()
    await reached
    await s.syncNow() // the second press

    expect(locks.requests).toHaveLength(1)
    expect(s.syncNotice.value).toBeNull()
    expect(s.syncing.value).toBe(true)
    release()
    await running
    expect(locks.events).toEqual(['acquired', 'released'])
    expect(s.lastSyncOutcome.value?.decision).toBe('first-sync-upload')
    expect(s.syncing.value).toBe(false)
  })

  it('SYNC-03.2 row 4: once the other tab releases the lock, the second tab presses Sync now again and syncs', async () => {
    const locks = fakeLocks()
    uninstall = installLocks(locks.manager)
    locks.holdInAnotherTab()
    const s = useSyncSettings({ db, backend })

    await s.syncNow()
    expect(s.syncNotice.value).toBe(ANOTHER_TAB)
    expect(backend!.peekMeta()).toBeNull()

    // Tab A closed or reloaded mid-sync: the browser released its lock.
    locks.releaseInAnotherTab()
    await s.syncNow()

    expect(s.syncNotice.value).toBeNull()
    expect(s.lastSyncOutcome.value?.decision).toBe('first-sync-upload')
    expect(backend!.peekMeta()).not.toBeNull()
    expect(locks.events).toEqual(['acquired', 'released'])
  })

  it('SYNC-03.2 row 5: with no navigator.locks, the in-tab flag alone applies and Sync now syncs', async () => {
    expect('locks' in navigator).toBe(false)
    const s = useSyncSettings({ db, backend })

    await s.syncNow()

    expect(backend!.peekMeta()).not.toBeNull()
    expect(s.lastSyncOutcome.value?.decision).toBe('first-sync-upload')
    expect(s.syncNotice.value).toBeNull()
  })
})

describe('useSyncSettings — TXLIST-17.4 other tabs read a merge', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(announceMerge).mockClear()
  })

  async function remoteWithATag(backend: FakeSyncBackend) {
    const remote = await migratedDb()
    const at = '2026-05-21T00:00:00.000Z'
    await seedTag(remote, { id: 'tag000000001', name: 'Home', created: at, updated: at })
    await backend.setRemote(remote, {
      device: 'other device',
      uploadedAtUtc: at,
      hash: await backend.hashDatabase(remote),
      migrationVersion: await readSchemaVersion(remote),
    })
  }

  it('TXLIST-17.4 a merge is announced to other tabs', async () => {
    const db = await migratedDb()
    const backend = new FakeSyncBackend()
    await remoteWithATag(backend)

    await useSyncSettings({ db, backend }).syncNow()

    expect(announceMerge).toHaveBeenCalledTimes(1)
    await db.close()
    await backend.close()
  })

  it('TXLIST-17.4 a merge whose upload failed is announced too', async () => {
    const db = await migratedDb()
    const backend = new FakeSyncBackend()
    await remoteWithATag(backend)
    backend.tryUpload = async () => {
      throw new Error('offline')
    }

    await useSyncSettings({ db, backend }).syncNow()

    expect(announceMerge).toHaveBeenCalledTimes(1)
    await db.close()
    await backend.close()
  })

  it('TXLIST-17.4 an upload alone is not announced', async () => {
    const db = await migratedDb()
    const backend = new FakeSyncBackend()

    await useSyncSettings({ db, backend }).syncNow() // the first upload: nothing merged

    expect(backend.peekMeta()).not.toBeNull()
    expect(announceMerge).not.toHaveBeenCalled()
    await db.close()
    await backend.close()
  })
})

describe('useSyncSettings — TXLIST-17.4 the merge is announced after this tab has read again', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(announceMerge).mockReset()
  })

  it('TXLIST-17.4 the merge is announced only once afterSync has settled', async () => {
    const db = await migratedDb()
    const backend = new FakeSyncBackend()
    const remote = await migratedDb()
    const at = '2026-05-21T00:00:00.000Z'
    await seedTag(remote, { id: 'tag000000001', name: 'Home', created: at, updated: at })
    await backend.setRemote(remote, {
      device: 'other device',
      uploadedAtUtc: at,
      hash: await backend.hashDatabase(remote),
      migrationVersion: await readSchemaVersion(remote),
    })
    let finish!: () => void
    const slow = new Promise<void>((resolve) => (finish = resolve))
    const afterSync = vi.fn(() => slow)

    const syncing = useSyncSettings({ db, backend, afterSync }).syncNow()
    await vi.waitFor(() => expect(afterSync).toHaveBeenCalled())
    expect(announceMerge).not.toHaveBeenCalled()
    finish()
    await syncing

    expect(announceMerge).toHaveBeenCalledTimes(1)
    await db.close()
    await backend.close()
  })

  it('TXLIST-17.4 a merge whose upload failed is announced after afterSync settled, even when it rejects', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const db = await migratedDb()
    const backend = new FakeSyncBackend()
    const remote = await migratedDb()
    const at = '2026-05-21T00:00:00.000Z'
    await seedTag(remote, { id: 'tag000000001', name: 'Home', created: at, updated: at })
    await backend.setRemote(remote, {
      device: 'other device',
      uploadedAtUtc: at,
      hash: await backend.hashDatabase(remote),
      migrationVersion: await readSchemaVersion(remote),
    })
    backend.tryUpload = async () => {
      throw new Error('offline')
    }
    const order: string[] = []
    vi.mocked(announceMerge).mockImplementation(() => void order.push('announce'))
    const afterSync = async () => {
      order.push('read')
      throw new Error('read failed')
    }

    await useSyncSettings({ db, backend, afterSync }).syncNow()

    expect(order).toEqual(['read', 'announce'])
    await db.close()
    await backend.close()
  })
})

describe('useSyncSettings — TXLIST-17.5 a tab closing during the re-read', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(announceMerge).mockReset()
  })

  it('TXLIST-17.5 a tab hidden for good while its re-read runs still tells the other tabs', async () => {
    const db = await migratedDb()
    const backend = new FakeSyncBackend()
    const remote = await migratedDb()
    const at = '2026-05-21T00:00:00.000Z'
    await seedTag(remote, { id: 'tag000000001', name: 'Home', created: at, updated: at })
    await backend.setRemote(remote, {
      device: 'other device',
      uploadedAtUtc: at,
      hash: await backend.hashDatabase(remote),
      migrationVersion: await readSchemaVersion(remote),
    })
    let release!: () => void
    let started!: () => void
    const reading = new Promise<void>((resolve) => (started = resolve))
    const afterSync = () =>
      new Promise<void>((resolve) => {
        release = resolve
        started()
      })

    const syncing = useSyncSettings({ db, backend, afterSync }).syncNow()
    await reading
    expect(announceMerge).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('pagehide'))
    expect(announceMerge).toHaveBeenCalledTimes(1)
    release()
    await syncing

    // Settled rows are announced as before; the listener is gone afterwards.
    expect(announceMerge).toHaveBeenCalledTimes(2)
    window.dispatchEvent(new Event('pagehide'))
    expect(announceMerge).toHaveBeenCalledTimes(2)
    await db.close()
    await backend.close()
  })
})

describe('useSyncSettings — TXLIST-17.4 two instances, a merging tab and a receiving tab', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(announceMerge).mockReset()
    vi.mocked(listenForMerges).mockReset()
  })

  it('TXLIST-17.4 a merge whose upload failed reaches the receiving instance with its sync error, once afterSync has settled', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const callbacks: (() => Promise<void>)[] = []
    vi.mocked(listenForMerges).mockImplementation((cb) => {
      callbacks.push(cb as () => Promise<void>)
      return () => {}
    })
    const scope = effectScope()
    const receiving = scope.run(() => useSyncSettings({ db: NO_DB, backend: null }))!

    const db = await migratedDb()
    const backend = new FakeSyncBackend()
    const remote = await migratedDb()
    const at = '2026-05-21T00:00:00.000Z'
    await seedTag(remote, { id: 'tag000000001', name: 'Home', created: at, updated: at })
    await backend.setRemote(remote, {
      device: 'other device',
      uploadedAtUtc: at,
      hash: await backend.hashDatabase(remote),
      migrationVersion: await readSchemaVersion(remote),
    })
    backend.tryUpload = async () => {
      throw new Error('offline')
    }
    const seenByReceiver: (string | undefined)[] = []
    let afterSyncDone = false
    const afterSync = async () => {
      await Promise.resolve()
      afterSyncDone = true
    }
    vi.mocked(announceMerge).mockImplementation(() => {
      expect(afterSyncDone).toBe(true)
      void callbacks[0]!().then(() => seenByReceiver.push(receiving.lastSyncError.value?.message))
    })

    await useSyncSettings({ db, backend, afterSync }).syncNow()
    await vi.waitFor(() => expect(seenByReceiver).toHaveLength(1))

    expect(seenByReceiver[0]).toBeTruthy()
    scope.stop()
    await db.close()
    await backend.close()
  })

  it('TXLIST-17.4 an upload with no merge announces nothing, with afterSync given', async () => {
    const db = await migratedDb()
    const backend = new FakeSyncBackend()
    const afterSync = vi.fn(async () => {})

    await useSyncSettings({ db, backend, afterSync }).syncNow()

    expect(backend.peekMeta()).not.toBeNull()
    expect(announceMerge).not.toHaveBeenCalled()
    await db.close()
    await backend.close()
  })

  it('TXLIST-17.4 a receiving instance that is syncing itself keeps its own last sync line', async () => {
    const callbacks: (() => Promise<void>)[] = []
    vi.mocked(listenForMerges).mockImplementation((cb) => {
      callbacks.push(cb as () => Promise<void>)
      return () => {}
    })
    const scope = effectScope()
    const receiving = scope.run(() => useSyncSettings({ db: NO_DB, backend: null }))!
    receiving.lastSyncOutcome.value = {
      atUtc: '2026-05-01T00:00:00.000Z',
      decision: 'merge',
      conflicts: 0,
      uploaded: true,
      nameClash: false,
    }
    receiving.syncing.value = true

    await callbacks[0]!()

    expect(receiving.lastSyncOutcome.value).not.toBeNull()
    receiving.syncing.value = false // module-level state, shared by every instance
    scope.stop()
  })
})

describe("useSyncSettings — TXLIST-17.4 a receiving tab follows another tab's sync", () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(listenForMerges).mockClear()
  })

  it("TXLIST-17.4 another tab's merge makes the last-known state, the sync error and the last sync line current", async () => {
    const callbacks: (() => Promise<void>)[] = []
    vi.mocked(listenForMerges).mockImplementation((cb) => {
      callbacks.push(cb as () => Promise<void>)
      return () => {}
    })
    const scope = effectScope()
    const receiving = scope.run(() => useSyncSettings({ db: NO_DB, backend: null }))!
    expect(callbacks).toHaveLength(1)
    receiving.lastSyncOutcome.value = {
      atUtc: '2026-05-01T00:00:00.000Z',
      decision: 'merge',
      conflicts: 0,
      uploaded: true,
      nameClash: false,
    }
    expect(receiving.lastKnownRemoteState.value).toBeNull()

    // The other tab ran a sync that wrote these.
    const state = {
      device: 'phone',
      uploadedAtUtc: '2026-06-01T00:00:00.000Z',
      hash: 'abc',
      migrationVersion: 1,
    }
    saveLastKnownRemoteState(state)
    saveSyncError({ atUtc: '2026-06-01T00:00:01.000Z', message: 'upload failed' })
    await callbacks[0]!()

    expect(receiving.lastKnownRemoteState.value).toEqual(loadLastKnownRemoteStateForTest())
    expect(receiving.lastKnownRemoteState.value).not.toBeNull()
    expect(receiving.lastSyncError.value?.message).toBe('upload failed')
    expect(receiving.lastSyncOutcome.value).toBeNull()
    scope.stop()
  })

  it('TXLIST-17.4 the listener stops with the scope of the Settings page', () => {
    const stop = vi.fn()
    vi.mocked(listenForMerges).mockReturnValue(stop)
    const scope = effectScope()
    scope.run(() => useSyncSettings({ db: NO_DB, backend: null }))
    expect(stop).not.toHaveBeenCalled()
    scope.stop()
    expect(stop).toHaveBeenCalledOnce()
  })
})

describe('useSyncSettings — the home zone seed (TZ-16.5)', () => {
  /** Runs `body` with the device set to `zone`, then restores it. */
  async function inDeviceZone(zone: string, body: () => Promise<void>): Promise<void> {
    const before = process.env.TZ
    process.env.TZ = zone
    try {
      await body()
    } finally {
      if (before === undefined) delete process.env.TZ
      else process.env.TZ = before
    }
  }

  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })
  afterEach(() => {
    held.syncedSettings = null
  })

  /** One sync as the device `name`, then the time settings store read again, as Settings does. */
  async function syncAs(name: string, db: Database, backend: FakeSyncBackend) {
    localStorage.clear()
    setDeviceName(name)
    held.syncedSettings = new SyncedSettingsRepository(db)
    const time = useTimeSettingsStore()
    const s = useSyncSettings({ db, backend, afterSync: () => time.hydrate() })
    await s.syncNow()
    expect(s.lastSyncError.value).toBeNull()
    return { s, time }
  }

  it('TZ-16.5 TZ-11.1 a sync to a remote with no home zone seeds this device zone, and the store holds it as a seed afterwards', async () => {
    await inDeviceZone('Asia/Tokyo', async () => {
      const db = await migratedDb()
      const backend = new FakeSyncBackend()
      held.syncedSettings = new SyncedSettingsRepository(db)
      const time0 = useTimeSettingsStore()
      await time0.hydrate()
      expect(time0.homeZone).toBeNull()

      const { s, time } = await syncAs('Phone', db, backend)

      expect(s.lastSyncOutcome.value).toMatchObject({
        decision: 'first-sync-upload',
        uploaded: true,
      })
      expect(time.homeZone).toBe('Asia/Tokyo')
      expect(time.seeded).toBe(true)
      expect(time.effectiveHomeZone).toBe('Asia/Tokyo')
      expect(await new SyncedSettingsRepository(db).get(HOME_ZONE)).toMatchObject({
        value: 'Asia/Tokyo',
        seeded: true,
      })
      await db.close()
      await backend.close()
    })
  })

  it('TZ-16.5 TZ-11.1 a device in another zone takes the zone the first sync of another device seeded, not its own', async () => {
    const backend = new FakeSyncBackend()
    const a = await migratedDb()
    await inDeviceZone('Europe/Berlin', async () => {
      await syncAs('Laptop', a, backend)
    })
    expect(await new SyncedSettingsRepository(a).get(HOME_ZONE)).toMatchObject({
      value: 'Europe/Berlin',
      seeded: true,
    })

    const b = await migratedDb()
    await inDeviceZone('Asia/Tbilisi', async () => {
      setActivePinia(createPinia())
      const { s, time } = await syncAs('Phone', b, backend)

      expect(s.lastSyncOutcome.value).toMatchObject({ decision: 'merge' })
      expect(time.homeZone).toBe('Europe/Berlin')
      expect(time.effectiveHomeZone).toBe('Europe/Berlin')
    })
    await a.close()
    await b.close()
    await backend.close()
  })
  const homeRow = (db: Database) => new SyncedSettingsRepository(db).get(HOME_ZONE)

  it('TZ-16.5 TZ-11.1 a sync that finds the databases identical, with no home zone on either side, seeds one and uploads it', async () => {
    await inDeviceZone('Asia/Tokyo', async () => {
      const db = await migratedDb()
      const backend = new FakeSyncBackend()
      const remote = await migratedDb()
      await backend.setRemote(remote, {
        device: 'other device',
        uploadedAtUtc: '2026-05-21T00:00:00.000Z',
        hash: await backend.hashDatabase(db),
        migrationVersion: await readSchemaVersion(db),
      })

      const { s, time } = await syncAs('Phone', db, backend)

      expect(s.lastSyncOutcome.value).toMatchObject({ decision: 'none', uploaded: true })
      expect(time.homeZone).toBe('Asia/Tokyo')
      expect(time.seeded).toBe(true)
      expect(await homeRow(db)).toMatchObject({ value: 'Asia/Tokyo', seeded: true })
      await db.close()
      await backend.close()
    })
  })

  it('TZ-16.5 a second sync that changes nothing writes no second seed and uploads nothing', async () => {
    await inDeviceZone('Asia/Tokyo', async () => {
      const db = await migratedDb()
      const backend = new FakeSyncBackend()
      await syncAs('Phone', db, backend)
      const before = await homeRow(db)

      const { s } = await syncAs('Phone', db, backend)

      expect(s.lastSyncOutcome.value).toMatchObject({ decision: 'none', uploaded: false })
      expect(await homeRow(db)).toEqual(before)
      await db.close()
      await backend.close()
    })
  })

  it('TZ-16.5 an upload of this device’s own changes seeds a zone when the database holds none', async () => {
    await inDeviceZone('Asia/Tokyo', async () => {
      const db = await migratedDb()
      const backend = new FakeSyncBackend()
      await syncAs('Phone', db, backend)
      // The row is gone (a database made before the setting existed), and a local change follows.
      await db.run('DELETE FROM synced_settings')
      await seedTag(db, {
        id: 'tag000000002',
        name: 'Fuel',
        created: '2026-05-22T00:00:00.000Z',
        updated: '2026-05-22T00:00:00.000Z',
      })

      // Not `syncAs`: it clears the device's last-known remote state, and this sync must find
      // the remote to be this device's own last upload.
      const s = useSyncSettings({ db, backend })
      await s.syncNow()

      expect(s.lastSyncOutcome.value).toMatchObject({ decision: 'upload-local', uploaded: true })
      expect(await homeRow(db)).toMatchObject({ value: 'Asia/Tokyo', seeded: true })
      await db.close()
      await backend.close()
    })
  })

  it('TZ-16.5 a pick on the remote wins over this device’s own seed in a merge', async () => {
    const backend = new FakeSyncBackend()
    const a = await migratedDb()
    await inDeviceZone('Europe/Berlin', async () => {
      await syncAs('Laptop', a, backend)
      await new SyncedSettingsRepository(a).set(HOME_ZONE, 'Asia/Tbilisi')
      await syncAs('Laptop', a, backend)
    })
    const b = await migratedDb()
    await inDeviceZone('Asia/Tokyo', async () => {
      setActivePinia(createPinia())
      // B holds its own seed already (an earlier offline attempt seeded it).
      await new SyncedSettingsRepository(b).seed(HOME_ZONE, 'Asia/Tokyo')
      const { s, time } = await syncAs('Phone', b, backend)

      expect(s.lastSyncOutcome.value).toMatchObject({ decision: 'merge' })
      expect(time.homeZone).toBe('Asia/Tbilisi')
      expect(time.seeded).toBe(false)
    })
    await a.close()
    await b.close()
    await backend.close()
  })

  it('TZ-16.5 a sync aborted because the remote is from a newer app seeds nothing', async () => {
    await inDeviceZone('Asia/Tokyo', async () => {
      const db = await migratedDb()
      const upload = vi.fn(async () => true)
      const backend: SyncBackend = {
        remoteId: 'newer',
        getMetadata: async () => ({
          device: 'other-device',
          uploadedAtUtc: '2026-05-20T10:00:00.000Z',
          hash: 'sha256:remote',
          migrationVersion: 999,
        }),
        downloadDatabase: async () => {
          throw new Error('must not download a newer-schema remote')
        },
        hashDatabase: async () => 'sha256:local',
        tryUpload: upload,
      }
      localStorage.clear()
      setDeviceName('Phone')
      held.syncedSettings = new SyncedSettingsRepository(db)
      const s = useSyncSettings({ db, backend })
      await s.syncNow()

      expect(s.lastSyncError.value?.message).toMatch(/newer version/i)
      expect(upload).not.toHaveBeenCalled()
      expect(await db.exec('SELECT * FROM synced_settings')).toEqual([])
      await db.close()
    })
  })

  it('TZ-16.2 TZ-16.5 a device that cannot tell its zone seeds nothing, and the first sync still uploads', async () => {
    const spy = vi
      .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockReturnValue({ timeZone: undefined } as unknown as Intl.ResolvedDateTimeFormatOptions)
    try {
      const db = await migratedDb()
      const backend = new FakeSyncBackend()
      const { s, time } = await syncAs('Phone', db, backend)

      expect(s.lastSyncOutcome.value).toMatchObject({
        decision: 'first-sync-upload',
        uploaded: true,
      })
      expect(time.homeZone).toBeNull()
      expect(time.effectiveHomeZone).toBe('Etc/UTC')
      expect(await db.exec('SELECT * FROM synced_settings')).toEqual([])
      await db.close()
      await backend.close()
    } finally {
      spy.mockRestore()
    }
  })
})

// An automatic sync (SYNC-13) runs the same sync as Sync now, outside the Settings page: an open
// page shows how it ended, and its summary is kept on the device.
describe('useSyncSettings — SYNC-13.10 an automatic sync is recorded as Sync now is', () => {
  const AT = '2026-12-01T09:00:00.000Z'

  beforeEach(() => {
    localStorage.clear()
    readLastSyncedAgain()
    vi.mocked(listenForMerges).mockReset()
    vi.mocked(listenForMerges).mockReturnValue(() => {})
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  /** A remote another device uploaded, whose tag `tag000000001` is named `name`, edited at `updated`. */
  async function remoteWithTag(name: string, updated: string): Promise<FakeSyncBackend> {
    const backend = new FakeSyncBackend()
    const remote = await migratedDb()
    await seedTag(remote, { id: 'tag000000001', name, created: AT, updated })
    await backend.setRemote(remote, {
      device: 'Phone',
      uploadedAtUtc: updated,
      hash: await backend.hashDatabase(remote),
      migrationVersion: await readSchemaVersion(remote),
    })
    return backend
  }

  it('SYNC-13.10 an automatic sync that meets a conflict shows its summary, with the count, on the open Settings page', async () => {
    const db = await migratedDb()
    await seedTag(db, { id: 'tag000000001', name: 'Bakery', created: AT, updated: '2026-12-02T09:00:00.000Z' })
    const backend = await remoteWithTag('Corner bakery', '2026-12-03T09:00:00.000Z')
    const scope = effectScope()
    const page = scope.run(() => useSyncSettings({ db, backend }))!
    expect(page.lastSyncOutcome.value).toBeNull()

    const result = await runOneSync({ db, backend }, { wait: true }) // not pressed on the page

    expect(result.kind).toBe('synced')
    expect(page.lastSyncOutcome.value).toMatchObject({ decision: 'merge', conflicts: 1, uploaded: true })
    expect(page.lastSyncError.value).toBeNull()
    expect(page.lastKnownRemoteState.value?.device).toBe(getDeviceName())
    await vi.waitFor(() => expect(page.localHash.value).toBe(page.lastKnownRemoteState.value?.hash))
    scope.stop()
    await db.close()
    await backend.close()
  })

  it('SYNC-13.10 an automatic sync that fails shows its error in the sync error line', async () => {
    const db = await migratedDb()
    const backend = new FakeSyncBackend()
    backend.getMetadata = async () => {
      throw new Error('Failed to fetch')
    }
    const scope = effectScope()
    const page = scope.run(() => useSyncSettings({ db, backend }))!

    await runOneSync({ db, backend }, { wait: true })

    expect(page.lastSyncError.value?.message).toBe('Failed to fetch')
    expect(loadSyncError()?.message).toBe('Failed to fetch')
    expect(page.lastSyncOutcome.value).toBeNull()
    scope.stop()
    await db.close()
    await backend.close()
  })

  it('SYNC-13.10 the last sync’s summary is kept on the device: a page opened after it, or after a reload, shows it', async () => {
    const db = await migratedDb()
    await seedTag(db, { id: 'tag000000001', name: 'Bakery', created: AT, updated: '2026-12-02T09:00:00.000Z' })
    const backend = await remoteWithTag('Corner bakery', '2026-12-03T09:00:00.000Z')
    await runOneSync({ db, backend }, { wait: true }) // no page open

    const opened = useSyncSettings({ db, backend })

    expect(opened.lastSyncOutcome.value).toMatchObject({ decision: 'merge', conflicts: 1 })
    await db.close()
    await backend.close()
  })

  it("SYNC-13.11 the last sync's time is when this device last synced, also when it found nothing to do, not the remote's upload time", async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-10T08:00:00.000Z'))
    const db = await migratedDb()
    const backend = new FakeSyncBackend()
    const page = useSyncSettings({ db, backend })
    await page.syncNow() // uploads
    expect(page.lastSyncedAt.value).toBe('2026-12-10T08:00:00.000Z')

    vi.setSystemTime(new Date('2026-12-13T08:00:00.000Z'))
    await runOneSync({ db, backend }, { wait: true }) // nothing to do

    expect(lastSyncedAt.value).toBe('2026-12-13T08:00:00.000Z')
    expect(page.lastSyncedAt.value).toBe('2026-12-13T08:00:00.000Z')
    expect(loadLastSyncOutcome()?.atUtc).toBe('2026-12-13T08:00:00.000Z')
    expect(loadLastKnownRemoteStateForTest()?.uploadedAtUtc).toBe('2026-12-10T08:00:00.000Z')
    await db.close()
    await backend.close()
  })

  it('SYNC-13.11 a device that synced before the summary was kept counts from the remote state it last agreed on, not from never', () => {
    saveLastKnownRemoteState({
      device: 'Office laptop',
      uploadedAtUtc: '2026-12-15T18:00:00.000Z',
      hash: 'sha256:abc',
    })
    readLastSyncedAgain()

    expect(lastSyncedAt.value).toBe('2026-12-15T18:00:00.000Z')
    expect(useSyncSettings({ db: NO_DB, backend: null }).lastSyncOutcome.value).toBeNull()
  })

  it('SYNC-13.11 a change of the provider or its remote forgets "Last synced" and the summary; a new token for the same remote keeps them', () => {
    const stored = {
      atUtc: '2026-12-18T08:00:00.000Z',
      decision: 'upload-local' as const,
      conflicts: 0,
      uploaded: true,
      nameClash: false,
    }
    saveLastSyncOutcome(stored)
    saveLastKnownRemoteState({ device: 'Office laptop', uploadedAtUtc: AT, hash: 'sha256:abc' })
    readLastSyncedAgain()
    const remote = (remoteId: string) => ({ ...fakeBackend('sha256:x'), remoteId })
    let current: SyncBackend = remote('github:acme-co/budget-data@main')
    let next = current
    const page = useSyncSettings({
      db: NO_DB,
      backend: () => current,
      onProviderConfigSaved: () => {
        current = next
      },
    })

    next = remote('github:acme-co/budget-data@main') // a new token, the same remote
    page.saveProviderConfig()
    expect(page.lastSyncedAt.value).toBe(stored.atUtc)
    expect(page.lastSyncOutcome.value).toEqual(stored)

    next = remote('github:acme-co/money@main') // another repository
    page.saveProviderConfig()
    expect(page.lastSyncedAt.value).toBeNull()
    expect(page.lastSyncOutcome.value).toBeNull()
    expect(loadLastSyncOutcome()).toBeNull()
    readLastSyncedAgain() // the last-known state is the old remote's: it does not stand in
    expect(lastSyncedAt.value).toBeNull()
  })

  it('SYNC-04.1 Sync now on an open Settings page hashes the database once after the sync', async () => {
    const db = await migratedDb()
    const backend = new FakeSyncBackend()
    const hashes = vi.spyOn(backend, 'hashDatabase')
    const scope = effectScope()
    const page = scope.run(() => useSyncSettings({ db, backend }))!

    await page.syncNow()
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(hashes).toHaveBeenCalledTimes(2) // the sync's own, and the row's after it
    expect(page.localHash.value).toBe(page.lastKnownRemoteState.value?.hash)
    scope.stop()
    await db.close()
    await backend.close()
  })

  it('SYNC-13.10 another tab’s sync that merged nothing replaces the summary through the storage event', async () => {
    const scope = effectScope()
    const page = scope.run(() => useSyncSettings({ db: NO_DB, backend: null }))!
    const stored = {
      atUtc: '2026-12-13T08:00:00.000Z',
      decision: 'none' as const,
      conflicts: 0,
      uploaded: false,
      nameClash: false,
    }
    saveLastSyncOutcome(stored)

    window.dispatchEvent(new StorageEvent('storage', { key: 'moneytracker.sync.lastSyncOutcome' }))

    expect(page.lastSyncOutcome.value).toEqual(stored)
    scope.stop()
  })
})
