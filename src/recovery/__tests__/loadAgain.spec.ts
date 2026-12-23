import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database } from '@/db/Database'
import type { RawBlock } from '@/db/rawFiles'
import {
  getDeviceName,
  loadLastFetchedRemoteSnapshot,
  loadLastKnownRemoteState,
  loadLastSyncOutcome,
  loadLoadAgainStep,
  loadProviderConfig,
  setDeviceName,
  saveLastFetchedRemoteSnapshot,
  saveLastKnownRemoteState,
  saveLastSyncOutcome,
  saveLoadAgainStep,
  saveProviderConfig,
} from '@/sync/localState'
import { FakeSyncBackend } from '@/sync/__tests__/fakes'
import { newMigratedDb, seedTag } from '@/sync/__tests__/helpers'
import { runOneSync } from '@/sync/syncRunner'
import { readSchemaVersion } from '@/sync/schemaVersion'
import type { SyncBackend } from '@/sync/SyncBackend'
import type { LoadAgainDeps } from '../loadAgain'

// Load again from the remote (MTKR-388, APP-13.5 to APP-13.7) and Start with an empty database
// (APP-13.8). No fake IndexedDB for key ranges is installed: the raw files' reads and writes are
// stood in for here, the assembly is real (rawFiles.spec.ts), and the real IndexedDB is checked in
// a browser (MTKR-388 report). The sync is the real one, against a fake remote.

const raw = vi.hoisted(() => ({
  blocks: [] as RawBlock[],
  log: [] as string[],
  kept: [] as { bytes: Uint8Array; keptAtUtc: string }[],
  failKeep: false,
}))

vi.mock('@/db/rawFiles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/db/rawFiles')>()),
  readBlocks: vi.fn(async () => {
    raw.log.push('read')
    return raw.blocks
  }),
  saveKeptCopy: vi.fn(async (copy: { bytes: Uint8Array; keptAtUtc: string }) => {
    if (raw.failKeep) throw new Error('The quota has been exceeded.')
    raw.log.push('keep')
    raw.kept.push(copy)
  }),
  deleteFiles: vi.fn(async (files: { path: string }[]) => {
    raw.log.push(`delete ${files.map((f) => f.path).join(' ')}`)
  }),
}))

vi.mock('@/db/init', () => ({
  closeDatabase: vi.fn(async () => {}),
  initDatabase: vi.fn(async () => {}),
  getDatabase: vi.fn(() => {
    throw new Error('Database not initialized.')
  }),
  getSyncBackend: () => null,
}))

vi.mock('@/syncRefresh', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/syncRefresh')>()),
  announceMerge: vi.fn(),
}))

const { continueLoadAgain, endLoadAgain } = await import('../loadAgain')
const { requestLoadAgain, requestStartEmpty } = await import('../requestLoadAgain')

const AT = '2026-12-02T09:00:00.000Z'
const REMOTE_STATE = { device: 'Phone 1a2b', uploadedAtUtc: AT, hash: 'h-remote' }
const DELETE = 'delete /moneytracker.db /moneytracker.db-journal'

function seedPerDeviceState(): void {
  const config = loadProviderConfig()
  config.active = 'github'
  config.github.repo = 'someone/money-data'
  config.github.token = 'github_pat_invented'
  saveProviderConfig(config)
  setDeviceName('Phone 1a2b')
  saveLastKnownRemoteState(REMOTE_STATE)
  saveLastFetchedRemoteSnapshot({ ...REMOTE_STATE, migrationVersion: 12 })
  saveLastSyncOutcome({
    atUtc: AT,
    decision: 'merge',
    conflicts: 0,
    uploaded: true,
    nameClash: false,
  })
}

/** A tab's stand-ins: its database is `db` once `initDatabase` ran; the sync is mocked unless given. */
function deps(overrides: Partial<LoadAgainDeps> & { db?: Database } = {}): LoadAgainDeps & {
  initDatabase: ReturnType<typeof vi.fn>
} {
  let opened = false
  const { db, ...rest } = overrides
  return {
    now: () => new Date(AT),
    locks: undefined,
    initDatabase: vi.fn(async () => {
      raw.log.push('init')
      opened = true
    }),
    closeDatabase: vi.fn(async () => {
      raw.log.push('close')
    }),
    openDatabase: () => (opened && db ? db : null),
    runSync: vi.fn(async () => ({ kind: 'synced', outcome: SYNCED }) as const),
    ...rest,
  } as LoadAgainDeps & { initDatabase: ReturnType<typeof vi.fn> }
}

const SYNCED = { atUtc: AT, decision: 'merge', conflicts: 0, uploaded: true, nameClash: false } as const

/** The real sync against `backend`, which the Load again runs while holding the lock. */
const realSync =
  (backend: SyncBackend): LoadAgainDeps['runSync'] =>
  (d, o) =>
    runOneSync({ ...d, backend }, o)

/** This device synced a tag up to `backend` under its own name: the remote is its own last upload. */
async function uploadOwnTag(backend: FakeSyncBackend): Promise<void> {
  setDeviceName('Phone 1a2b')
  const before = await newMigratedDb()
  await seedTag(before, { id: 'tag000000001', name: 'Corner bakery', created: AT, updated: AT })
  const first = await runOneSync({ db: before, backend })
  expect(first.kind === 'synced' && first.outcome.decision).toBe('first-sync-upload')
  expect(loadLastKnownRemoteState()?.device).toBe('Phone 1a2b')
  await before.close()
}

async function remoteTags(backend: FakeSyncBackend): Promise<number> {
  const remote = await backend.downloadDatabase()
  const rows = await remote.exec('SELECT id FROM tags WHERE id = ?', ['tag000000001'])
  await remote.close()
  return rows.length
}

/** navigator.locks as one browser keeps them for all its tabs: exclusive, queued in request order. */
function queuedLocks(): LockManager {
  let held = false
  const queue: (() => void)[] = []
  return {
    async request(_name: string, ...rest: unknown[]) {
      const callback = rest[rest.length - 1] as (lock: Lock | null) => Promise<unknown>
      if (held) await new Promise<void>((resolve) => queue.push(resolve))
      held = true
      try {
        return await callback({ name: _name, mode: 'exclusive' } as Lock)
      } finally {
        held = false
        queue.shift()?.()
      }
    },
  } as unknown as LockManager
}

beforeEach(() => {
  localStorage.clear()
  raw.blocks = []
  raw.log = []
  raw.kept = []
  raw.failKeep = false
})

afterEach(() => {
  vi.restoreAllMocks()
  delete (navigator as { locks?: unknown }).locks
})

describe('asking for a Load again (APP-13.5, APP-13.6)', () => {
  it('APP-13.6 forgets the last-known remote state and the last sync, keeps the provider settings, the device name and the last seen remote, and marks the swap', () => {
    seedPerDeviceState()
    const config = loadProviderConfig()

    requestLoadAgain()

    expect(loadLastKnownRemoteState()).toBeNull()
    expect(loadLastSyncOutcome()).toBeNull()
    expect(loadLoadAgainStep()).toBe('swap')
    expect(loadProviderConfig()).toEqual(config)
    expect(getDeviceName()).toBe('Phone 1a2b')
    expect(loadLastFetchedRemoteSnapshot()).toEqual({ ...REMOTE_STATE, migrationVersion: 12 })
  })

  it('APP-13.5 a browser that refuses to store it changes nothing: no swap is marked', () => {
    seedPerDeviceState()
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
    })

    expect(() => requestLoadAgain()).toThrow()
    expect(loadLoadAgainStep()).toBeNull()
  })
})

describe('the swap at the next start (APP-13.6)', () => {
  it('APP-13.6 keeps the damaged file as the one copy, deletes it and its journal, then syncs a fresh database from an empty file', async () => {
    raw.blocks = [
      { path: '/moneytracker.db', offset: 0, version: -1, data: Uint8Array.from([1, 2]), fileSize: 4 },
      { path: '/moneytracker.db', offset: -2, version: -1, data: Uint8Array.from([3, 4]) },
    ]
    saveLoadAgainStep('swap')

    const outcome = await continueLoadAgain(deps())

    expect(raw.log).toEqual(['close', 'read', 'keep', DELETE, 'close', DELETE, 'init'])
    expect(raw.kept).toHaveLength(1)
    expect(Array.from(raw.kept[0]!.bytes)).toEqual([1, 2, 3, 4])
    expect(raw.kept[0]!.keptAtUtc).toBe(AT)
    expect(outcome.kind).toBe('synced')
    expect(loadLoadAgainStep()).toBeNull()
  })

  it('APP-13.6 a copy that cannot be kept deletes nothing, syncs nothing, and the swap stays to be tried again', async () => {
    raw.blocks = [{ path: '/moneytracker.db', offset: 0, version: 0, data: Uint8Array.from([1]), fileSize: 1 }]
    raw.failKeep = true
    saveLoadAgainStep('swap')
    const d = deps()

    const outcome = await continueLoadAgain(d)

    expect(outcome).toEqual({ kind: 'swap-failed', message: 'The quota has been exceeded.' })
    expect(raw.log).toEqual(['close', 'read'])
    expect(d.runSync).not.toHaveBeenCalled()
    expect(loadLoadAgainStep()).toBe('swap')
  })

  it('APP-13.6 no file, or an empty one, replaces no kept copy', async () => {
    saveLoadAgainStep('swap')
    await continueLoadAgain(deps())
    expect(raw.kept).toHaveLength(0)

    raw.log = []
    raw.blocks = [{ path: '/moneytracker.db', offset: 0, version: 0, data: new Uint8Array(0), fileSize: 0 }]
    saveLoadAgainStep('swap')
    await continueLoadAgain(deps())
    expect(raw.kept).toHaveLength(0)
    expect(raw.log.slice(0, 3)).toEqual(['close', 'read', DELETE])
  })
})

describe('Start with an empty database (APP-13.8)', () => {
  it('APP-13.8 forgets the remote state and the last sync like Load again, and marks a swap that ends without a sync', () => {
    seedPerDeviceState()
    const config = loadProviderConfig()

    requestStartEmpty()

    expect(loadLastKnownRemoteState()).toBeNull()
    expect(loadLastSyncOutcome()).toBeNull()
    expect(loadLoadAgainStep()).toBe('empty')
    expect(loadProviderConfig()).toEqual(config)
    expect(getDeviceName()).toBe('Phone 1a2b')
  })

  it('APP-13.8 keeps the damaged file as the one copy, deletes it, and ends: no sync, and the app opens on a fresh database', async () => {
    raw.blocks = [{ path: '/moneytracker.db', offset: 0, version: 0, data: Uint8Array.from([7]), fileSize: 1 }]
    saveLoadAgainStep('empty')
    const d = deps()

    const outcome = await continueLoadAgain(d)

    expect(outcome).toEqual({ kind: 'emptied' })
    expect(raw.log).toEqual(['close', 'read', 'keep', DELETE])
    expect(raw.kept).toHaveLength(1)
    expect(d.runSync).not.toHaveBeenCalled()
    expect(loadLoadAgainStep()).toBeNull()
  })
})

describe('the sync into the fresh database (APP-13.7)', () => {
  let fresh: Database
  let backend: FakeSyncBackend

  beforeEach(async () => {
    fresh = await newMigratedDb()
    backend = new FakeSyncBackend()
  })

  afterEach(async () => {
    await fresh.close()
    await backend.close()
  })

  it("APP-13.7 merges the remote into the fresh database, though the remote is this device's own last upload, and never uploads the empty database over it", async () => {
    await uploadOwnTag(backend)
    requestLoadAgain()

    const result = await continueLoadAgain(deps({ db: fresh, runSync: realSync(backend) }))

    expect(result.kind === 'synced' && result.outcome.decision).toBe('merge')
    const tags = await fresh.exec<{ name: string }>('SELECT name FROM tags WHERE id = ?', [
      'tag000000001',
    ])
    expect(tags).toEqual([{ name: 'Corner bakery' }])
    expect(await remoteTags(backend)).toBe(1)
    expect(loadLoadAgainStep()).toBeNull()
    // Its own upload, forgotten by the Load again, is no name clash.
    expect(result.kind === 'synced' && result.outcome.nameClash).toBe(false)
    expect(loadLastSyncOutcome()?.nameClash).toBe(false)
  })

  it('APP-13.7 a last-known state stored after the request (another tab synced in between) is forgotten once the lock is held, at the swap step too', async () => {
    await uploadOwnTag(backend)
    saveLoadAgainStep('swap') // the request's forget is behind: the own upload is known again

    const result = await continueLoadAgain(deps({ db: fresh, runSync: realSync(backend) }))

    expect(result.kind === 'synced' && result.outcome.decision).toBe('merge')
    expect(await remoteTags(backend)).toBe(1)
  })

  it('APP-13.7 a start at the sync step after a try that had uploaded forgets that upload, so the sync merges and never uploads the empty database', async () => {
    await uploadOwnTag(backend)
    saveLoadAgainStep('sync')

    const result = await continueLoadAgain(deps({ db: fresh, runSync: realSync(backend) }))

    expect(result.kind === 'synced' && result.outcome.decision).toBe('merge')
    expect(await remoteTags(backend)).toBe(1)
  })

  it('APP-13.7 C1: a second tab that starts while the Load again syncs waits for it, then finds it done: it deletes, opens and uploads nothing', async () => {
    await uploadOwnTag(backend)
    requestLoadAgain()
    // One lock manager for the browser: the tabs' Load agains and every sync inside them use it.
    const locks = queuedLocks()
    Object.defineProperty(navigator, 'locks', { configurable: true, value: locks })
    // Tab A's sync stops at the remote until released: A holds the lock meanwhile.
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    let reachedRemote = false
    const slow: SyncBackend = {
      remoteId: backend.remoteId,
      getMetadata: async () => {
        reachedRemote = true
        await gate
        return backend.getMetadata()
      },
      downloadDatabase: () => backend.downloadDatabase(),
      hashDatabase: (d) => backend.hashDatabase(d),
      tryUpload: (local, meta, expected) => backend.tryUpload(local, meta, expected),
    }
    const second = await newMigratedDb()
    let uploadsByB = 0
    const tabB = deps({
      db: second,
      locks,
      runSync: (d, o) =>
        runOneSync(
          {
            ...d,
            backend: {
              ...backend,
              remoteId: backend.remoteId,
              getMetadata: () => backend.getMetadata(),
              downloadDatabase: () => backend.downloadDatabase(),
              hashDatabase: (x) => backend.hashDatabase(x),
              tryUpload: async (local, meta, expected) => {
                uploadsByB++
                return backend.tryUpload(local, meta, expected)
              },
            },
          },
          o,
        ),
    })

    const a = continueLoadAgain(deps({ db: fresh, locks, runSync: realSync(slow) }))
    await vi.waitFor(() => expect(reachedRemote).toBe(true))
    const deletesBeforeB = raw.log.filter((l) => l === DELETE).length
    const b = continueLoadAgain(tabB)
    await new Promise((r) => setTimeout(r, 20))
    expect(tabB.initDatabase).not.toHaveBeenCalled() // B waits for the lock
    release()
    const [ra, rb] = await Promise.all([a, b])

    expect(ra.kind === 'synced' && ra.outcome.decision).toBe('merge')
    expect(rb).toEqual({ kind: 'finished-elsewhere' })
    expect(tabB.initDatabase).not.toHaveBeenCalled()
    expect(raw.log.filter((l) => l === DELETE).length).toBe(deletesBeforeB)
    expect(uploadsByB).toBe(0)
    expect(await remoteTags(backend)).toBe(1)
    // B did not forget what A's upload recorded.
    expect(loadLastKnownRemoteState()?.device).toBe('Phone 1a2b')
    await second.close()
  })

  it('APP-13.7 a tab waiting while another uploads and goes away before the Load again ends forgets that upload only once it holds the lock, so it merges and never uploads its empty database', async () => {
    await uploadOwnTag(backend)
    requestLoadAgain()
    const locks = queuedLocks()
    Object.defineProperty(navigator, 'locks', { configurable: true, value: locks })
    // Tab A's sync waits at the remote until released, then uploads; A's page then goes away
    // before the step clears (here its sync throws once done), and the lock is released.
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    let reachedRemote = false
    const slow: SyncBackend = {
      remoteId: backend.remoteId,
      getMetadata: async () => {
        reachedRemote = true
        await gate
        return backend.getMetadata()
      },
      downloadDatabase: () => backend.downloadDatabase(),
      hashDatabase: (d) => backend.hashDatabase(d),
      tryUpload: (local, meta, expected) => backend.tryUpload(local, meta, expected),
    }
    const tabA = deps({
      db: fresh,
      locks,
      runSync: async (d, o) => {
        const done = await runOneSync({ ...d, backend: slow }, o)
        expect(done.kind === 'synced' && done.outcome.uploaded).toBe(true)
        throw new Error('the page went away')
      },
    })
    const second = await newMigratedDb()
    const tabB = deps({ db: second, locks, runSync: realSync(backend) })

    const a = continueLoadAgain(tabA)
    await vi.waitFor(() => expect(reachedRemote).toBe(true))
    const b = continueLoadAgain(tabB) // B waits for the lock while A's sync runs
    await new Promise((r) => setTimeout(r, 20))
    release()
    const [ra, rb] = await Promise.all([a, b])

    expect(ra.kind).toBe('failed')
    expect(loadLastKnownRemoteState()).not.toBeNull() // what A's upload recorded, then B's
    expect(rb.kind === 'synced' && rb.outcome.decision).toBe('merge')
    expect(await remoteTags(backend)).toBe(1)
    await second.close()
  })

  it('APP-13.2 APP-13.7 the fresh database counts as checked: its sync uploads without running the integrity check', async () => {
    const remote = await newMigratedDb()
    await seedTag(remote, { id: 'tag000000002', name: 'Night market', created: AT, updated: AT })
    await backend.setRemote(remote, {
      device: 'Laptop',
      uploadedAtUtc: AT,
      hash: await backend.hashDatabase(remote),
      migrationVersion: await readSchemaVersion(remote),
    })
    // A new app session, in which nothing has been checked yet.
    vi.resetModules()
    const session = await import('../loadAgain')
    const { runOneSync: run } = await import('@/sync/syncRunner')
    let checks = 0
    const realExec = fresh.exec.bind(fresh)
    vi.spyOn(fresh, 'exec').mockImplementation((async (sql: string, params?: unknown[]) => {
      if (sql.startsWith('PRAGMA integrity_check')) checks++
      return realExec(sql, params)
    }) as Database['exec'])
    saveLoadAgainStep('sync')

    const result = await session.continueLoadAgain(
      deps({ db: fresh, runSync: (d, o) => run({ ...d, backend }, o) }),
    )

    expect(result.kind === 'synced' && result.outcome.decision).toBe('merge')
    expect(result.kind === 'synced' && result.outcome.uploaded).toBe(true)
    expect(checks).toBe(0)
  })

  it('APP-13.7 a sync that failed keeps the Load again for the next start, which begins from an empty file again', async () => {
    const d = deps({
      runSync: vi.fn(async () => ({
        kind: 'failed' as const,
        error: { atUtc: AT, message: 'Failed to fetch' },
      })),
    })
    saveLoadAgainStep('sync')

    const result = await continueLoadAgain(d)

    expect(raw.log).toEqual(['close', DELETE, 'init'])
    expect(result.kind === 'failed' && result.error.message).toBe('Failed to fetch')
    expect(loadLoadAgainStep()).toBe('sync')
    endLoadAgain()
    expect(loadLoadAgainStep()).toBeNull()
  })

  it('APP-13.7 a fresh database that cannot be opened says why, not that there is no provider', async () => {
    const d = deps({
      initDatabase: vi.fn(async () => {
        throw new Error('The quota has been exceeded.')
      }),
    })
    saveLoadAgainStep('sync')

    const result = await continueLoadAgain(d)

    expect(result.kind === 'failed' && result.error.message).toBe('The quota has been exceeded.')
    expect(d.runSync).not.toHaveBeenCalled()
    expect(loadLoadAgainStep()).toBe('sync')
  })
})
