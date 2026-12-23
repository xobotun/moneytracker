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

// Load again from the remote (MTKR-388, APP-13.5). No fake IndexedDB is installed: the raw files'
// reads and writes are stood in for here, the assembly is real (rawFiles.spec.ts), and the real
// IndexedDB is checked in a browser (MTKR-388 report).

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

const { endLoadAgain, swapDamagedDatabase, syncIntoFreshDatabase } = await import('../loadAgain')
const { requestLoadAgain, requestStartEmpty } = await import('../requestLoadAgain')

const AT = '2026-12-02T09:00:00.000Z'
const REMOTE_STATE = { device: 'Phone 1a2b', uploadedAtUtc: AT, hash: 'h-remote' }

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

function deps(overrides: Partial<Parameters<typeof swapDamagedDatabase>[0] & object> = {}) {
  return {
    idb: {} as IDBFactory,
    now: () => new Date(AT),
    locks: undefined,
    initDatabase: vi.fn(async () => {
      raw.log.push('init')
    }),
    closeDatabase: vi.fn(async () => {
      raw.log.push('close')
    }),
    openDatabase: () => null,
    runSync: vi.fn(async () => ({ kind: 'not-run' }) as const),
    ...overrides,
  }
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
})

describe('asking for a Load again (APP-13.5)', () => {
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
  it('APP-13.6 keeps the damaged file as the one copy, then deletes it and its journal, and moves on to the sync', async () => {
    raw.blocks = [
      { path: '/moneytracker.db', offset: 0, version: -1, data: Uint8Array.from([1, 2]), fileSize: 4 },
      { path: '/moneytracker.db', offset: -2, version: -1, data: Uint8Array.from([3, 4]) },
    ]
    saveLoadAgainStep('swap')

    await swapDamagedDatabase(deps())

    expect(raw.log).toEqual([
      'close',
      'read',
      'keep',
      'delete /moneytracker.db /moneytracker.db-journal',
    ])
    expect(raw.kept).toHaveLength(1)
    expect(Array.from(raw.kept[0]!.bytes)).toEqual([1, 2, 3, 4])
    expect(raw.kept[0]!.keptAtUtc).toBe(AT)
    expect(loadLoadAgainStep()).toBe('sync')
  })

  it('APP-13.6 a copy that cannot be kept deletes nothing, and the swap stays to be tried again', async () => {
    raw.blocks = [{ path: '/moneytracker.db', offset: 0, version: 0, data: Uint8Array.from([1]), fileSize: 1 }]
    raw.failKeep = true
    saveLoadAgainStep('swap')

    await expect(swapDamagedDatabase(deps())).rejects.toThrow('quota')

    expect(raw.log).toEqual(['close', 'read'])
    expect(loadLoadAgainStep()).toBe('swap')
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

  it('APP-13.8 its swap keeps the damaged file as the one copy, deletes it, and ends: the app opens on a fresh database', async () => {
    raw.blocks = [{ path: '/moneytracker.db', offset: 0, version: 0, data: Uint8Array.from([7]), fileSize: 1 }]
    saveLoadAgainStep('empty')

    await swapDamagedDatabase(deps(), 'end')

    expect(raw.log).toEqual(['close', 'read', 'keep', 'delete /moneytracker.db /moneytracker.db-journal'])
    expect(raw.kept).toHaveLength(1)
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

  it('APP-13.7 merges the remote into the fresh database, though the remote is this device\'s own last upload, and never uploads the empty database over it', async () => {
    // This device uploaded a tag, and its database was damaged afterwards.
    setDeviceName('Phone 1a2b')
    const before = await newMigratedDb()
    await seedTag(before, { id: 'tag000000001', name: 'Corner bakery', created: AT, updated: AT })
    const first = await runOneSync({ db: before, backend })
    expect(first.kind === 'synced' && first.outcome.decision).toBe('first-sync-upload')
    expect(loadLastKnownRemoteState()?.device).toBe('Phone 1a2b')
    await before.close()

    requestLoadAgain()
    saveLoadAgainStep('sync')
    const result = await syncIntoFreshDatabase(
      deps({
        openDatabase: () => fresh,
        runSync: (d, o) => runOneSync({ ...d, backend }, o),
      }),
    )

    expect(result.kind === 'synced' && result.outcome.decision).toBe('merge')
    const tags = await fresh.exec<{ name: string }>('SELECT name FROM tags WHERE id = ?', [
      'tag000000001',
    ])
    expect(tags).toEqual([{ name: 'Corner bakery' }])
    // The remote still holds the tag: what was uploaded is the merged database.
    const remote = await backend.downloadDatabase()
    expect(await remote.exec('SELECT id FROM tags WHERE id = ?', ['tag000000001'])).toHaveLength(1)
    await remote.close()
    expect(loadLoadAgainStep()).toBeNull()
    // Its own upload, forgotten by the Load again, is no name clash.
    expect(result.kind === 'synced' && result.outcome.nameClash).toBe(false)
    expect(loadLastSyncOutcome()?.nameClash).toBe(false)
  })

  it('APP-13.7 a start at the sync step after a try that had uploaded forgets that upload, so the sync merges and never uploads the empty database', async () => {
    // A try uploaded its merge as this device's own, and was cut off before the Load again ended.
    setDeviceName('Phone 1a2b')
    const before = await newMigratedDb()
    await seedTag(before, { id: 'tag000000001', name: 'Corner bakery', created: AT, updated: AT })
    await runOneSync({ db: before, backend })
    await before.close()
    expect(loadLastKnownRemoteState()?.device).toBe('Phone 1a2b')
    saveLoadAgainStep('sync')

    let opened = false
    const result = await syncIntoFreshDatabase(
      deps({
        initDatabase: vi.fn(async () => {
          opened = true
        }),
        openDatabase: () => (opened ? fresh : null),
        runSync: (d, o) => runOneSync({ ...d, backend }, o),
      }),
    )

    expect(result.kind === 'synced' && result.outcome.decision).toBe('merge')
    const remote = await backend.downloadDatabase()
    expect(await remote.exec('SELECT id FROM tags WHERE id = ?', ['tag000000001'])).toHaveLength(1)
    await remote.close()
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

    const result = await session.syncIntoFreshDatabase(
      deps({ openDatabase: () => fresh, runSync: (d, o) => run({ ...d, backend }, o) }),
    )

    expect(result.kind === 'synced' && result.outcome.decision).toBe('merge')
    expect(result.kind === 'synced' && result.outcome.uploaded).toBe(true)
    expect(checks).toBe(0)
  })

  it('APP-13.7 opens the fresh database first, and a sync that failed keeps the Load again for the next start', async () => {
    const d = deps({
      runSync: vi.fn(async () => ({
        kind: 'failed' as const,
        error: { atUtc: AT, message: 'Failed to fetch' },
      })),
    })
    saveLoadAgainStep('sync')

    const result = await syncIntoFreshDatabase(d)

    // A start at this step begins from an empty file: a try cut off may have left a torn one.
    expect(raw.log).toEqual(['delete /moneytracker.db /moneytracker.db-journal', 'init'])
    expect(result.kind).toBe('failed')
    expect(loadLoadAgainStep()).toBe('sync')
    endLoadAgain()
    expect(loadLoadAgainStep()).toBeNull()
  })
})
