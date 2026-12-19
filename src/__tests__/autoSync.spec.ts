import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { installAutoSync, syncAtAppOpen } from '../autoSync'
import { saveLastSyncOutcome } from '../sync/localState'
import { autoSyncBusy, lastSyncedAt, readLastSyncedAgain } from '../sync/syncStatus'
import { announceLocalChange, listenForLocalChanges, readAgainAfterSync } from '../syncRefresh'
import type { Database } from '../db/Database'
import { SyncedSettingsRepository } from '../db/repositories/SyncedSettingsRepository'
import { FakeSyncBackend } from '../sync/__tests__/fakes'
import { newMigratedDb, seedTag } from '../sync/__tests__/helpers'
import { readSchemaVersion } from '../sync/schemaVersion'
import { SYNC_AFTER_CHANGE_MS } from '../sync/autoSyncScheduler'
import { useTagsStore } from '../stores/tags'
import type { MergeUndo } from '../db/tagMergeUndo'

// The app's automatic sync as `startAppWide` installs it (SYNC-13): over the app's database, the
// registered provider and the real sync. The scheduler's rules are tested on their own in
// autoSyncScheduler.spec.ts; this pins what the app hands it.

const app = vi.hoisted(() => ({
  db: null as unknown,
  backend: null as unknown,
  /** The other tabs' announcements of a local change, as this tab hears them. */
  otherTabs: [] as (() => void)[],
}))
vi.mock('../db/init', () => ({
  getDatabase: () => app.db,
  getSyncBackend: () => app.backend,
  getSyncedSettingsRepository: () => new SyncedSettingsRepository(app.db as Database),
}))
vi.mock('../syncRefresh', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../syncRefresh')>()),
  readAgainAfterSync: vi.fn(async () => {}),
  announceMerge: vi.fn(),
  announceLocalChange: vi.fn(),
  listenForLocalChanges: vi.fn((onChange: () => void) => {
    app.otherTabs.push(onChange)
    return () => {}
  }),
}))

const AT = '2026-12-01T09:00:00.000Z'

describe('installAutoSync', () => {
  let stop: (() => void) | null = null
  let db: Database
  let backend: FakeSyncBackend

  beforeEach(async () => {
    localStorage.clear()
    readLastSyncedAgain()
    setActivePinia(createPinia())
    db = await newMigratedDb()
    backend = new FakeSyncBackend()
    app.db = db
    app.backend = backend
    app.otherTabs = []
    vi.mocked(readAgainAfterSync).mockClear()
    vi.mocked(announceLocalChange).mockClear()
    vi.mocked(listenForLocalChanges).mockClear()
  })

  afterEach(async () => {
    stop?.()
    stop = null
    vi.useRealTimers()
    delete (navigator as { locks?: unknown }).locks
    await db.close()
    await backend.close()
  })

  /** Installs the automatic sync and runs its sync at the app open to its end. */
  async function openApp(): Promise<void> {
    stop = installAutoSync()
    syncAtAppOpen()
    await vi.waitFor(() => expect(autoSyncBusy.value).toBe(false))
  }

  /** Another device uploads a tag: the next sync of this one merges it. */
  async function phoneUploads(): Promise<void> {
    const remote = await newMigratedDb()
    await seedTag(remote, { id: 'tag000000009', name: 'Corner bakery', created: AT, updated: AT })
    await backend.setRemote(remote, {
      device: 'Phone',
      uploadedAtUtc: AT,
      hash: await backend.hashDatabase(remote),
      migrationVersion: await readSchemaVersion(remote),
    })
  }

  it("SYNC-13.9 hears the app database's writes, and its stop stops hearing them", () => {
    app.backend = null
    const onWrite = db.onWrite.bind(db)
    const stopped = vi.fn()
    db.onWrite = (listener) => {
      const stopListening = onWrite(listener)
      return () => {
        stopped()
        stopListening()
      }
    }
    stop = installAutoSync()
    expect(stopped).not.toHaveBeenCalled()
    stop()
    stop = null
    expect(stopped).toHaveBeenCalledOnce()
  })

  it("SYNC-13.12 another tab's sync, told by its storage write, brings the last sync time up to date", () => {
    app.backend = null
    stop = installAutoSync()
    expect(lastSyncedAt.value).toBeNull()
    saveLastSyncOutcome({
      atUtc: '2026-12-19T09:00:00.000Z',
      decision: 'upload-local',
      conflicts: 0,
      uploaded: true,
      nameClash: false,
    })

    window.dispatchEvent(new StorageEvent('storage', { key: 'moneytracker.sync.lastSyncOutcome' }))

    expect(lastSyncedAt.value).toBe('2026-12-19T09:00:00.000Z')
  })

  it('SYNC-13.6 with no provider, the sync at the app open runs nothing and leaves the chip free to show', async () => {
    app.backend = null
    stop = installAutoSync()
    expect(autoSyncBusy.value).toBe(true) // until the sync at the start has had its turn
    syncAtAppOpen()
    await vi.waitFor(() => expect(autoSyncBusy.value).toBe(false))
    expect(backend.peekMeta()).toBeNull()
  })

  it('SYNC-13.13 an automatic sync that only uploaded reads no store again; one that merged does', async () => {
    await openApp()
    expect(backend.peekMeta()?.device).toBeTruthy() // the first upload
    expect(readAgainAfterSync).not.toHaveBeenCalled()

    await phoneUploads()
    stop!()
    await openApp() // the app opened again
    expect(await db.exec('SELECT id FROM tags')).toHaveLength(1) // merged
    expect(readAgainAfterSync).toHaveBeenCalledOnce()
  })

  it('TAGS-15.3 an automatic sync that only uploaded ends the Undo of a tag merge', async () => {
    const tags = useTagsStore()
    tags.mergeUndo = { undo: {} as MergeUndo, text: 'Merged Lunch into Food.', key: 1 }

    await openApp()

    expect(backend.peekMeta()).not.toBeNull()
    expect(readAgainAfterSync).not.toHaveBeenCalled() // only uploaded
    expect(tags.mergeUndo).toBeNull()
  })

  it('SYNC-13.7 the automatic sync waits for another tab that holds the sync, then runs, with no message', async () => {
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    let heldElsewhere = true
    const waiting: (() => void)[] = []
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        async request(name: string, ...rest: unknown[]) {
          const callback = rest[rest.length - 1] as (lock: unknown) => Promise<unknown>
          const options = (rest.length === 2 ? rest[0] : {}) as LockOptions
          if (heldElsewhere) {
            if (options.ifAvailable) return callback(null)
            await new Promise<void>((resolve) => waiting.push(resolve))
          }
          return callback({ name, mode: 'exclusive' })
        },
      },
    })
    void held.then(() => {
      heldElsewhere = false
      waiting.forEach((go) => go())
    })

    stop = installAutoSync()
    syncAtAppOpen()
    await vi.waitFor(() => expect(waiting).toHaveLength(1))
    expect(backend.peekMeta()).toBeNull()

    release() // the other tab's sync ends
    await vi.waitFor(() => expect(autoSyncBusy.value).toBe(false))
    expect(backend.peekMeta()).not.toBeNull()
  })

  it('SYNC-13.8 an automatic sync that failed is due again: once the browser is back online, it uploads', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const getMetadata = backend.getMetadata.bind(backend)
    let failures = 1
    backend.getMetadata = async () => {
      if (failures-- > 0) throw new TypeError('Failed to fetch')
      return getMetadata()
    }
    await openApp() // fails
    expect(backend.peekMeta()).toBeNull()

    window.dispatchEvent(new Event('online')) // right after: postponed to 30 s after it began
    expect(backend.peekMeta()).toBeNull()
    await vi.advanceTimersByTimeAsync(30_000)
    await vi.waitFor(() => expect(backend.peekMeta()).not.toBeNull())
  })

  it("SYNC-13.14 another tab's change arms this tab's wait: closed before its own sync, its change still goes", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await openApp()
    const uploaded = backend.peekMeta()!.hash

    // Tab B writes through its own connection (here: a write this connection does not count),
    // announces it, and is closed at once.
    await db.exec(
      `INSERT INTO tags (id, kind, name, moved_at_utc, created_at_utc, updated_at_utc)
       VALUES ('tag000000002', 'category', 'Groceries', ?, ?, ?)`,
      [AT, AT, AT],
    )
    expect(app.otherTabs).toHaveLength(1)
    app.otherTabs[0]!()

    await vi.advanceTimersByTimeAsync(SYNC_AFTER_CHANGE_MS)
    await vi.waitFor(() => expect(backend.peekMeta()!.hash).not.toBe(uploaded))
    expect(backend.peekMeta()!.hash).toBe(await backend.hashDatabase(db))
  })

  it('SYNC-13.14 a local change of this tab is announced to the other tabs, once per burst', async () => {
    await openApp()
    await seedTag(db, { id: 'tag000000003', name: 'Night market', created: AT, updated: AT })
    await seedTag(db, { id: 'tag000000004', name: 'Corner shop', created: AT, updated: AT })
    expect(announceLocalChange).toHaveBeenCalledOnce()
  })
})
