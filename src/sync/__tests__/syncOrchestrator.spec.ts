import { describe, it, expect, afterEach, vi } from 'vitest'
import { Database } from '../../db/Database'
import { runMigrations } from '../../db/migrations'
import { SyncedSettingsRepository } from '../../db/repositories/SyncedSettingsRepository'
import { HOME_ZONE } from '../../db/SyncedSettingKey'
import { seedHomeZone } from '../seedSettings'
import { EPOCH_UTC } from '../types'
import type { RemoteState, SyncMetadata } from '../types'
import { changeDetectorFor, decideSync, runSync } from '../syncOrchestrator'
import { FakeBlobTransport, FakeGitHubRemote, FakeSyncBackend } from './fakes'
import { GitHubCsvBackend } from '../GitHubCsvBackend'
import { SqliteBlobBackend } from '../SqliteBlobBackend'
import { exportTableToCsvFiles } from '../csvCodec'
import { SYNC_TABLES } from '../syncTables'
import { readRows } from '../rows'
import { newMigratedDb, nonEmpty, seedAccount, seedTag, seedTransaction } from './helpers'
import type { SyncBackend } from '../SyncBackend'
import { hashDatabase } from '../hashDatabase'
import { readSchemaVersion } from '../schemaVersion'
import { ALL_MIGRATIONS } from '../../db/migrations'
import {
  readSyncBase,
  readSyncBaseInfo,
  snapshotDatabase,
  writeSyncBase,
  type BaseSource,
  type RowHashes,
  type Snapshot,
  type SyncBaseInfo,
} from '../syncBase'

// The schema version this build migrates to: what a base agreed now records.
const CURRENT_SCHEMA = Math.max(...ALL_MIGRATIONS.map((m) => m.version))

const META = (over: Partial<SyncMetadata> = {}): SyncMetadata => ({
  device: 'other-device',
  uploadedAtUtc: '2026-05-20T10:00:00.000Z',
  hash: 'remote-hash',
  migrationVersion: 2,
  ...over,
})

// The last-known state this device saved after its own upload of META.
const KNOWN = (over: Partial<RemoteState> = {}): RemoteState => ({
  device: 'dev-A',
  uploadedAtUtc: META().uploadedAtUtc,
  hash: META().hash,
  ...over,
})

// Which way a sync goes: design §4.2 of the stories build, one test per row.
describe('decideSync', () => {
  it('SYNC-02.4 SYNC-03.3 row 1: equal hashes sync nothing, whoever uploaded and whatever is known', () => {
    for (const device of ['dev-A', 'dev-B']) {
      for (const known of [null, KNOWN(), KNOWN({ hash: 'older' })]) {
        expect(decideSync('same', META({ device, hash: 'same' }), 'dev-A', known)).toEqual({
          decision: 'none',
          nameClash: false,
        })
      }
    }
  })

  it('SYNC-02.4 SYNC-03.5 row 2: a remote under another name merges, with no note', () => {
    // Even when what this device knows matches the remote's hash and time.
    for (const known of [null, KNOWN({ device: 'dev-B' }), KNOWN({ hash: 'older' })]) {
      expect(decideSync('local-hash', META({ device: 'dev-B' }), 'dev-A', known)).toEqual({
        decision: 'merge',
        nameClash: false,
      })
    }
  })

  it('SYNC-02.4 SYNC-03.4 row 3: our own last upload, as this device saved it, is uploaded over', () => {
    expect(decideSync('local-hash', META({ device: 'dev-A' }), 'dev-A', KNOWN())).toEqual({
      decision: 'upload-local',
      nameClash: false,
    })
  })

  it('SYNC-02.4 row 4: our name with nothing known (site data cleared, or a second device given the name) merges with the note', () => {
    expect(decideSync('local-hash', META({ device: 'dev-A' }), 'dev-A', null)).toEqual({
      decision: 'merge',
      nameClash: true,
    })
  })

  it('SYNC-02.4 row 5: our name on an upload this device did not save merges with the note', () => {
    const differing: RemoteState[] = [
      KNOWN({ hash: 'older-hash' }), // another hash at the same time
      KNOWN({ uploadedAtUtc: '2026-05-19T09:00:00.000Z' }), // the same hash at another time
      KNOWN({ hash: 'older-hash', uploadedAtUtc: '2026-05-19T09:00:00.000Z' }),
    ]
    for (const known of differing) {
      expect(decideSync('local-hash', META({ device: 'dev-A' }), 'dev-A', known)).toEqual({
        decision: 'merge',
        nameClash: true,
      })
    }
  })

  it('SYNC-02.4 SYNC-02.3 row 6: a renamed device meeting its own upload under the old name merges, with no note', () => {
    // dev-A was renamed "Work PC"; the remote still carries its last upload as dev-A.
    expect(decideSync('local-hash', META({ device: 'dev-A' }), 'Work PC', KNOWN())).toEqual({
      decision: 'merge',
      nameClash: false,
    })
  })
})

describe('runSync', () => {
  let local: Database
  let backend: FakeSyncBackend

  afterEach(async () => {
    if (local) await local.close()
    if (backend) await backend.close()
  })

  function deps(backend: FakeSyncBackend) {
    const state: { lastKnown: import('../types').RemoteState | null } = { lastKnown: null }
    return {
      backend,
      deviceName: 'dev-A',
      now: () => new Date('2026-05-22T12:00:00.000Z'),
      migrate: async () => {},
      loadLastKnown: () => state.lastKnown,
      saveLastKnown: (s: import('../types').RemoteState) => {
        state.lastKnown = s
      },
      sleep: async () => {},
    }
  }

  it('uploads the local database on first sync when the remote is empty', async () => {
    local = await newMigratedDb()
    backend = new FakeSyncBackend()

    const outcome = await runSync(local, deps(backend))

    expect(outcome.decision).toBe('first-sync-upload')
    expect(outcome.uploaded).toBe(true)
    expect(await backend.getMetadata()).not.toBeNull()
  })

  it('does nothing when local and remote already match', async () => {
    local = await newMigratedDb()
    backend = new FakeSyncBackend()
    const d = deps(backend)
    const hash = await d.backend.hashDatabase(local)
    const seedDb = await newMigratedDb()
    await backend.setRemote(seedDb, META({ device: 'dev-B', hash }))

    const outcome = await runSync(local, d)

    expect(outcome.decision).toBe('none')
    expect(outcome.uploaded).toBe(false)
  })

  it('merges a foreign upload and writes the result back', async () => {
    local = await newMigratedDb()
    backend = new FakeSyncBackend()
    const d = deps(backend)
    // Remote, produced by another device, carries a location the local DB lacks.
    const remoteDb = await newMigratedDb()
    await seedTag(remoteDb, {
      id: 'loc-remote',
      name: 'From device B',
      created: '2026-05-21T00:00:00.000Z',
      updated: '2026-05-21T00:00:00.000Z',
    })
    const remoteHash = await d.backend.hashDatabase(remoteDb)
    await backend.setRemote(remoteDb, META({ device: 'dev-B', hash: remoteHash }))

    const outcome = await runSync(local, d)

    expect(outcome.decision).toBe('merge')
    expect(outcome.uploaded).toBe(true)
    expect(await readRows(local, 'tags')).toHaveLength(1)
  })

  it('uploads a merged database whose cached balances match its transactions', async () => {
    local = await newMigratedDb()
    backend = new FakeSyncBackend()
    const d = deps(backend)
    const at = '2026-05-21T00:00:00.000Z'
    await seedAccount(local, { id: 'acc', name: 'Cash', created: at, updated: at })
    // Device B spent 1.00 USD from it; neither side's cache shows that yet.
    const remoteDb = await newMigratedDb()
    await seedAccount(remoteDb, { id: 'acc', name: 'Cash', created: at, updated: at })
    await seedTransaction(remoteDb, { id: 'txn', accountFrom: 'acc', created: at, updated: at })
    const remoteHash = await d.backend.hashDatabase(remoteDb)
    await backend.setRemote(remoteDb, META({ device: 'dev-B', hash: remoteHash }))

    const outcome = await runSync(local, d)

    expect(outcome.decision).toBe('merge')
    // Rebuilt during the merge, so before the hash and the upload.
    const uploaded = await backend.downloadDatabase()
    try {
      expect((await readRows(uploaded, 'accounts'))[0]).toMatchObject({ balance_value: -100 })
    } finally {
      await uploaded.close()
    }
  })

  it('re-merges when a concurrent upload makes the first CAS upload fail', async () => {
    local = await newMigratedDb()
    backend = new FakeSyncBackend()
    const d = deps(backend)
    const remoteDb = await newMigratedDb()
    await seedTag(remoteDb, {
      id: 'loc-1',
      name: 'Initial remote',
      created: '2026-05-21T00:00:00.000Z',
      updated: '2026-05-21T00:00:00.000Z',
    })
    const remoteHash = await d.backend.hashDatabase(remoteDb)
    await backend.setRemote(remoteDb, META({ device: 'dev-B', hash: remoteHash }))

    // Simulate device C uploading once, during our first upload attempt.
    const originalTryUpload = backend.tryUpload.bind(backend)
    let firstCall = true
    backend.tryUpload = async (localDb, metadata, expected) => {
      if (firstCall) {
        firstCall = false
        const otherDb = await newMigratedDb()
        await seedTag(otherDb, {
          id: 'loc-2',
          name: 'Sneaked in',
          created: '2026-05-21T12:00:00.000Z',
          updated: '2026-05-21T12:00:00.000Z',
        })
        const otherHash = await d.backend.hashDatabase(otherDb)
        await backend.setRemote(otherDb, META({ device: 'dev-C', hash: otherHash }))
      }
      return originalTryUpload(localDb, metadata, expected)
    }

    let merges = 0
    const outcome = await runSync(local, { ...d, onMerged: () => merges++ })

    expect(outcome.decision).toBe('merge')
    expect(outcome.uploaded).toBe(true)
    // Both the original remote row and the sneaked-in row survived the re-merge.
    expect((await readRows(local, 'tags')).map((r) => r.id).sort()).toEqual(['loc-1', 'loc-2'])
    expect(merges).toBe(2)
  })

  it('tells the caller once its merge is in the local database, though the upload then fails', async () => {
    local = await newMigratedDb()
    backend = new FakeSyncBackend()
    const d = deps(backend)
    const remoteDb = await newMigratedDb()
    const at = '2026-05-21T00:00:00.000Z'
    await seedTag(remoteDb, { id: 'loc-remote', name: 'From B', created: at, updated: at })
    await backend.setRemote(
      remoteDb,
      META({ device: 'dev-B', hash: await d.backend.hashDatabase(remoteDb) }),
    )
    const events: string[] = []
    backend.tryUpload = async () => {
      events.push('upload')
      throw new Error('offline')
    }

    await expect(runSync(local, { ...d, onMerged: () => events.push('merged') })).rejects.toThrow(
      'offline',
    )

    expect(events).toEqual(['merged', 'upload'])
    expect((await readRows(local, 'tags')).map((r) => r.id)).toEqual(['loc-remote'])
  })

  it('SYNC-02.4 a merge of a remote under this device name that this device did not upload carries the name clash', async () => {
    local = await newMigratedDb()
    backend = new FakeSyncBackend()
    const d = deps(backend) // nothing known: a second device given the name dev-A
    const at = '2026-05-21T00:00:00.000Z'
    await seedTag(local, { id: 'loc-local', name: 'Here', created: at, updated: at })
    const remoteDb = await newMigratedDb()
    await seedTag(remoteDb, { id: 'loc-remote', name: 'There', created: at, updated: at })
    const remoteHash = await d.backend.hashDatabase(remoteDb)
    await backend.setRemote(remoteDb, META({ device: 'dev-A', hash: remoteHash }))

    const outcome = await runSync(local, d)

    expect(outcome).toMatchObject({ decision: 'merge', uploaded: true, nameClash: true })
    // The remote's rows were merged in, not uploaded over.
    expect((await readRows(local, 'tags')).map((r) => r.id).sort()).toEqual([
      'loc-local',
      'loc-remote',
    ])
  })

  it('SYNC-02.4 a merge of another device upload carries no name clash', async () => {
    local = await newMigratedDb()
    backend = new FakeSyncBackend()
    const d = deps(backend)
    const remoteDb = await newMigratedDb()
    const at = '2026-05-21T00:00:00.000Z'
    await seedTag(remoteDb, { id: 'loc-remote', name: 'There', created: at, updated: at })
    const remoteHash = await d.backend.hashDatabase(remoteDb)
    await backend.setRemote(remoteDb, META({ device: 'dev-B', hash: remoteHash }))

    const outcome = await runSync(local, d)

    expect(outcome.decision).toBe('merge')
    expect(outcome.nameClash).toBeUndefined()
  })

  it('tells the caller of no merge when none happened', async () => {
    local = await newMigratedDb()
    backend = new FakeSyncBackend()
    let merges = 0
    const d = { ...deps(backend), onMerged: () => merges++ }

    expect((await runSync(local, d)).decision).toBe('first-sync-upload')
    expect((await runSync(local, d)).decision).toBe('none')
    const at = '2026-05-21T00:00:00.000Z'
    await seedTag(local, { id: 'loc-local', name: 'Here', created: at, updated: at })
    expect((await runSync(local, d)).decision).toBe('upload-local')
    expect(merges).toBe(0)
  })

  it('aborts when the remote schema is newer than this app', async () => {
    local = await newMigratedDb()
    backend = new FakeSyncBackend()
    const d = deps(backend)
    const remoteDb = await newMigratedDb()
    // Seed a row so the remote hash differs from the local hash. Two empty
    // DBs would hash equal and decideSync would short-circuit to 'none',
    // never reaching the schema gate.
    await seedTag(remoteDb, {
      id: 'loc-future',
      name: 'From newer schema',
      created: '2026-05-21T00:00:00.000Z',
      updated: '2026-05-21T00:00:00.000Z',
    })
    const remoteHash = await d.backend.hashDatabase(remoteDb)
    await backend.setRemote(
      remoteDb,
      META({ device: 'dev-B', hash: remoteHash, migrationVersion: 99 }),
    )

    const outcome = await runSync(local, d)

    expect(outcome.decision).toBe('aborted-app-outdated')
    expect(outcome.uploaded).toBe(false)
  })
})

describe('runSync keeps the sync base', () => {
  let local: Database
  let backend: FakeSyncBackend

  afterEach(async () => {
    if (local) await local.close()
    if (backend) await backend.close()
  })

  /** `lastKnown`: what this device saved after its last sync, if anything. */
  function deps(known: RemoteState | null = null) {
    let lastKnown = known
    return {
      backend,
      deviceName: 'dev-A',
      now: () => new Date('2026-05-22T12:00:00.000Z'),
      migrate: async () => {},
      loadLastKnown: () => lastKnown,
      saveLastKnown: (state: RemoteState) => {
        lastKnown = state
      },
      sleep: async () => {},
    }
  }

  const at = '2026-05-21T00:00:00.000Z'
  const seedHome = (db: Database) =>
    seedTag(db, { id: 'home', name: 'Home', created: at, updated: at })
  const seedWork = (db: Database) =>
    seedTag(db, { id: 'work', name: 'Work', created: at, updated: at })

  /** A remote holding `seed`'s rows, uploaded by `device`. */
  async function remoteOf(seed: (db: Database) => Promise<void>, device: string): Promise<string> {
    const db = await newMigratedDb()
    await seed(db)
    const hash = await hashDatabase(db)
    await backend.setRemote(db, META({ device, hash, migrationVersion: 3 }))
    return hash
  }

  /** The base holds the local rows, agreed with this remote at `databaseHash`. */
  async function expectBase(databaseHash: string): Promise<void> {
    expect(await readSyncBaseInfo(local)).toEqual({
      remoteId: 'memory',
      schemaVersion: await readSchemaVersion(local),
      databaseHash,
    })
    expect(await readSyncBase(local)).toEqual(nonEmpty((await snapshotDatabase(local)).rows))
  }

  it('writes the uploaded rows after a first upload', async () => {
    local = await newMigratedDb()
    backend = new FakeSyncBackend()
    await seedHome(local)

    expect((await runSync(local, deps())).decision).toBe('first-sync-upload')

    await expectBase(backend.peekMeta()!.hash)
  })

  it('writes the uploaded rows after an upload of the local database', async () => {
    local = await newMigratedDb()
    backend = new FakeSyncBackend()
    await seedHome(local)
    // This device's own last upload, as it saved it.
    const hash = await remoteOf(async () => {}, 'dev-A')
    const known = { device: 'dev-A', uploadedAtUtc: META().uploadedAtUtc, hash }

    expect((await runSync(local, deps(known))).decision).toBe('upload-local')

    await expectBase(backend.peekMeta()!.hash)
  })

  it('writes the uploaded rows after a merge, stamped with their hash', async () => {
    local = await newMigratedDb()
    backend = new FakeSyncBackend()
    await seedHome(local)
    await remoteOf(seedWork, 'dev-B')

    expect((await runSync(local, deps())).decision).toBe('merge')

    expect(backend.peekMeta()!.hash).toBe(await hashDatabase(local))
    await expectBase(backend.peekMeta()!.hash)
  })

  it('writes the rows read before the upload, stamped with their hash, though the app writes during it', async () => {
    local = await newMigratedDb()
    backend = new FakeSyncBackend()
    await seedHome(local)
    const before = await snapshotDatabase(local)
    const tryUpload = backend.tryUpload.bind(backend)
    backend.tryUpload = async (db, meta, expected) => {
      await seedWork(local)
      return tryUpload(db, meta, expected)
    }

    expect((await runSync(local, deps())).decision).toBe('first-sync-upload')

    expect(backend.peekMeta()!.hash).toBe(before.databaseHash)
    expect(await readSyncBaseInfo(local)).toMatchObject({ databaseHash: before.databaseHash })
    expect(await readSyncBase(local)).toEqual(nonEmpty(before.rows))
  })

  /** Writes a base described by `info` that holds a marker row no snapshot of real rows would. */
  async function writeMarkedBase(info: SyncBaseInfo): Promise<RowHashes> {
    const marked: Snapshot = {
      databaseHash: info.databaseHash,
      rows: new Map([['tags', new Map([['marker', 'not-a-row']])]]),
    }
    await local.transaction((tx) => writeSyncBase(tx, marked, info))
    return marked.rows
  }

  /** No base, or one that differs from this remote's current state in one field. */
  const notThisRemotesState: [string, Partial<SyncBaseInfo> | null][] = [
    ['without a base', null],
    ['with a base from another remote', { remoteId: 'github:me/mt@main' }],
    ['with a base from another schema version', { schemaVersion: 2 }],
    ['with an older base of this remote', { databaseHash: 'sha256:older' }],
  ]

  it.each(notThisRemotesState)(
    'adopts the remote as the base when nothing needs syncing, %s',
    async (_, differs) => {
      local = await newMigratedDb()
      backend = new FakeSyncBackend()
      await seedHome(local)
      const remoteHash = await remoteOf(seedHome, 'dev-B')
      if (differs) {
        await writeMarkedBase({
          remoteId: 'memory',
          schemaVersion: CURRENT_SCHEMA,
          databaseHash: remoteHash,
          ...differs,
        })
      }

      expect((await runSync(local, deps())).decision).toBe('none')

      await expectBase(remoteHash)
    },
  )

  it('leaves a base already agreed with this remote alone when nothing needs syncing', async () => {
    local = await newMigratedDb()
    backend = new FakeSyncBackend()
    await seedHome(local)
    const remoteHash = await remoteOf(seedHome, 'dev-B')
    const marked = await writeMarkedBase({
      remoteId: 'memory',
      schemaVersion: CURRENT_SCHEMA,
      databaseHash: remoteHash,
    })

    expect((await runSync(local, deps())).decision).toBe('none')

    expect(await readSyncBase(local)).toEqual(marked)
  })

  it('writes no base when nothing needs syncing but the rows changed after they were hashed', async () => {
    local = await newMigratedDb()
    backend = new FakeSyncBackend()
    await seedHome(local)
    await remoteOf(seedHome, 'dev-B')
    // The app writes while the remote's metadata is on its way.
    const getMetadata = backend.getMetadata.bind(backend)
    backend.getMetadata = async () => {
      await seedWork(local)
      return getMetadata()
    }

    expect((await runSync(local, deps())).decision).toBe('none')

    expect(await readSyncBaseInfo(local)).toBeNull()
  })
})

describe('runSync retry bound', () => {
  let local: Database
  const opened: Database[] = []

  afterEach(async () => {
    if (local) await local.close()
    for (const db of opened.splice(0)) await db.close()
  })

  /** A remote that rejects every upload, as if another device always wins the race. */
  function alwaysLosingBackend(remoteDevice: string) {
    let uploads = 0
    const backend: SyncBackend = {
      remoteId: 'losing',
      getMetadata: async () => META({ device: remoteDevice, hash: `remote-${uploads}` }),
      downloadDatabase: async () => {
        const db = await newMigratedDb()
        opened.push(db)
        return db
      },
      hashDatabase,
      tryUpload: async () => {
        uploads++
        // Guard so a missing bound fails the test instead of spinning forever.
        if (uploads > 20) throw new Error('runaway retry loop')
        return false
      },
    }
    return { backend, uploads: () => uploads }
  }

  function boundedDeps(backend: SyncBackend, sleeps: number[]) {
    return {
      backend,
      deviceName: 'dev-A',
      now: () => new Date('2026-05-22T12:00:00.000Z'),
      migrate: async () => {},
      loadLastKnown: () => null,
      saveLastKnown: () => {},
      maxAttempts: 3,
      sleep: async (ms: number) => {
        sleeps.push(ms)
      },
    }
  }

  it('gives up after maxAttempts when a foreign upload keeps winning (merge path)', async () => {
    local = await newMigratedDb()
    const { backend, uploads } = alwaysLosingBackend('dev-B')
    const sleeps: number[] = []

    await expect(runSync(local, boundedDeps(backend, sleeps))).rejects.toThrow(
      /gave up after 3 attempts/,
    )
    expect(uploads()).toBe(3)
  })

  it('gives up after maxAttempts on the upload-local path too', async () => {
    local = await newMigratedDb()
    const { backend, uploads } = alwaysLosingBackend('dev-A')
    const sleeps: number[] = []
    // Each attempt finds this device's own last upload, as it saved it.
    const loadLastKnown = (): RemoteState => ({
      device: 'dev-A',
      uploadedAtUtc: META().uploadedAtUtc,
      hash: `remote-${uploads()}`,
    })

    await expect(
      runSync(local, { ...boundedDeps(backend, sleeps), loadLastKnown }),
    ).rejects.toThrow(/gave up after 3 attempts/)
    expect(uploads()).toBe(3)
    expect(opened).toEqual([]) // nothing downloaded: no attempt merged
  })

  it('does not report a lost first upload as success', async () => {
    local = await newMigratedDb()
    let uploads = 0
    const emptyRemoteLosingRace: SyncBackend = {
      remoteId: 'losing',
      getMetadata: async () => null, // remote looks empty every time
      downloadDatabase: async () => {
        throw new Error('not used')
      },
      hashDatabase,
      tryUpload: async () => {
        uploads++
        return false // another device's first upload got there first
      },
    }
    const saved: unknown[] = []
    const deps = {
      ...boundedDeps(emptyRemoteLosingRace, []),
      saveLastKnown: (s: unknown) => saved.push(s),
    }

    await expect(runSync(local, deps)).rejects.toThrow(/gave up after 3 attempts/)
    expect(uploads).toBe(3)
    expect(saved).toEqual([]) // no baseline recorded for an upload that never happened
  })

  it('backs off with growing delays between attempts', async () => {
    local = await newMigratedDb()
    const { backend } = alwaysLosingBackend('dev-B')
    const sleeps: number[] = []

    await expect(runSync(local, boundedDeps(backend, sleeps))).rejects.toThrow()
    expect(sleeps).toHaveLength(2) // between 3 attempts
    expect(sleeps[1]!).toBeGreaterThan(sleeps[0]!)
  })
})

describe('changeDetectorFor', () => {
  let db: Database

  afterEach(async () => {
    if (db) await db.close()
  })

  const TAGS = { name: 'tags', pk: 'id' }
  const SOURCE: BaseSource = { remoteId: 'memory', schemaVersion: CURRENT_SCHEMA }
  const LAST_KNOWN: RemoteState = {
    device: 'dev-B',
    uploadedAtUtc: '2026-05-20T10:00:00.000Z',
    hash: 'remote-hash',
  }

  /** One tag stamped before the last sync, and a base of it agreed with `source`. */
  async function tagWithBase(source: BaseSource | null) {
    db = await newMigratedDb()
    const at = '2026-05-01T00:00:00.000Z'
    await seedTag(db, { id: 'home', name: 'Home', created: at, updated: at })
    if (source) {
      const snapshot = await snapshotDatabase(db)
      await db.transaction((tx) => writeSyncBase(tx, snapshot, source))
    }
    return (await readRows(db, 'tags'))[0]!
  }

  it('compares with the base agreed with this remote at this schema version', async () => {
    const row = await tagWithBase(SOURCE)

    const changes = await changeDetectorFor(db, SOURCE, LAST_KNOWN)

    expect(changes.exact).toBe(true)
    expect(await changes.changed(TAGS, row)).toBe(false)
    expect(await changes.changed(TAGS, { ...row, name: 'House' })).toBe(true)
  })

  const noUsableBase: [string, BaseSource | null][] = [
    ['without a base', null],
    ['with a base from another remote', { ...SOURCE, remoteId: 'github:me/mt@main' }],
    ['with a base from another schema version', { ...SOURCE, schemaVersion: 2 }],
  ]

  it.each(noUsableBase)('falls back to the cutoff of the last sync %s', async (_, source) => {
    const row = await tagWithBase(source)

    const changes = await changeDetectorFor(db, SOURCE, LAST_KNOWN)

    expect(changes.exact).toBe(false)
    // Stamped before the last sync: unchanged, whatever it holds.
    expect(await changes.changed(TAGS, { ...row, name: 'House' })).toBe(false)
    const later = '2026-05-21T00:00:00.000Z'
    expect(await changes.changed(TAGS, { ...row, updated_at_utc: later })).toBe(true)
  })

  it('takes every row for changed before the first sync', async () => {
    const row = await tagWithBase(null)

    const changes = await changeDetectorFor(db, SOURCE, null)

    expect(changes.exact).toBe(false)
    expect(await changes.changed(TAGS, row)).toBe(true)
  })
})

// The home zone's seed (design §8.1 rows 11-20): a sync that is about to upload to a
// remote holding no home zone writes this device's zone first, stamped with the epoch.
describe('runSync seeds the home zone', () => {
  const opened: Database[] = []
  const backends: FakeSyncBackend[] = []

  afterEach(async () => {
    for (const db of opened.splice(0)) await db.close()
    for (const b of backends.splice(0)) await b.close()
  })

  async function newDb(version = CURRENT_SCHEMA): Promise<Database> {
    const db = new Database()
    await db.init()
    await runMigrations(db, ALL_MIGRATIONS.slice(0, version))
    opened.push(db)
    return db
  }

  const newBackend = (): FakeSyncBackend => {
    const b = new FakeSyncBackend()
    backends.push(b)
    return b
  }

  /** `seedHomeZone` as the device in `zone` runs it. */
  const seedIn =
    (zone: string) =>
    async (db: Database): Promise<boolean> => {
      const before = process.env.TZ
      process.env.TZ = zone
      try {
        return await seedHomeZone(db)
      } finally {
        if (before === undefined) delete process.env.TZ
        else process.env.TZ = before
      }
    }

  /** One device's deps over a shared backend, keeping its last-known state across syncs. */
  function device(
    backend: SyncBackend,
    over: Partial<Parameters<typeof runSync>[1]> = {},
    name = 'dev-A',
  ) {
    const state: { lastKnown: RemoteState | null } = { lastKnown: null }
    return {
      backend,
      deviceName: name,
      now: () => new Date('2026-05-22T12:00:00.000Z'),
      migrate: async (db: Database) => runMigrations(db, ALL_MIGRATIONS),
      loadLastKnown: () => state.lastKnown,
      saveLastKnown: (s: RemoteState) => {
        state.lastKnown = s
      },
      sleep: async () => {},
      ...over,
    }
  }

  const homeZoneRows = (db: Database) =>
    db.exec<Record<string, unknown>>('SELECT * FROM synced_settings')
  const zoneOf = async (db: Database) => await new SyncedSettingsRepository(db).get(HOME_ZONE)

  /** A remote database holding one tag, so its hash differs from an empty local one. */
  async function remoteWithTag(version = CURRENT_SCHEMA): Promise<Database> {
    const db = await newDb(version)
    await seedTag(db, {
      id: 'remote-tag',
      name: 'Remote',
      created: '2026-05-21T00:00:00.000Z',
      updated: '2026-05-21T00:00:00.000Z',
    })
    return db
  }

  /** Hands `db` to the backend as the remote's database; the backend closes it. */
  async function setRemote(
    backend: FakeSyncBackend,
    db: Database,
    over: Partial<SyncMetadata> = {},
  ): Promise<void> {
    opened.splice(opened.indexOf(db), 1)
    const version = await readSchemaVersion(db)
    await backend.setRemote(
      db,
      META({
        device: 'dev-B',
        // An older database lacks tables this build hashes: its hash was the old app's.
        hash: version === CURRENT_SCHEMA ? await hashDatabase(db) : 'old-remote-hash',
        migrationVersion: version,
        ...over,
      }),
    )
  }

  it('TZ-16.5 row 11: a first sync to an empty remote uploads the home zone of this device, stamped with the epoch', async () => {
    const local = await newDb()
    const backend = newBackend()

    const outcome = await runSync(local, device(backend, { seedSettings: seedIn('Europe/Berlin') }))

    expect(outcome.decision).toBe('first-sync-upload')
    const remote = await backend.downloadDatabase()
    opened.push(remote)
    expect(await homeZoneRows(remote)).toMatchObject([
      {
        key: 'time.homeZone',
        value: '"Europe/Berlin"',
        created_at_utc: EPOCH_UTC,
        updated_at_utc: EPOCH_UTC,
      },
    ])
  })

  it.each([
    ['a remote at the current schema', CURRENT_SCHEMA],
    ['a remote written at version 10, before the table existed', 10],
  ])(
    "TZ-16.5 row 12: a merge with %s that holds no home zone seeds this device's before the upload",
    async (_name, version) => {
      const local = await newDb()
      await seedTag(local, {
        id: 'local-tag',
        name: 'Local',
        created: '2026-05-22T00:00:00.000Z',
        updated: '2026-05-22T00:00:00.000Z',
      })
      const backend = newBackend()
      await setRemote(backend, await remoteWithTag(version))

      const outcome = await runSync(
        local,
        device(backend, { seedSettings: seedIn('Asia/Tbilisi') }),
      )

      expect(outcome.decision).toBe('merge')
      expect(outcome.uploaded).toBe(true)
      expect(await zoneOf(local)).toEqual({ value: 'Asia/Tbilisi', seeded: true })
      const remote = await backend.downloadDatabase()
      opened.push(remote)
      expect(await zoneOf(remote)).toEqual({ value: 'Asia/Tbilisi', seeded: true })
    },
  )

  it('TZ-16.5 row 13: an upload-local with no home-zone row seeds it before the upload', async () => {
    const local = await newDb()
    const backend = newBackend()
    const d = device(backend)
    await runSync(local, d) // the remote is now this device's own upload, with no home zone
    await seedTag(local, {
      id: 'later',
      name: 'Later',
      created: '2026-05-23T00:00:00.000Z',
      updated: '2026-05-23T00:00:00.000Z',
    })

    const outcome = await runSync(local, { ...d, seedSettings: seedIn('Europe/Berlin') })

    expect(outcome.decision).toBe('upload-local')
    const remote = await backend.downloadDatabase()
    opened.push(remote)
    expect(await zoneOf(remote)).toEqual({ value: 'Europe/Berlin', seeded: true })
  })

  it('TZ-16.5 row 14: on none, with no row on either side, the seed is written and uploaded', async () => {
    const local = await newDb()
    const backend = newBackend()
    const d = device(backend)
    await runSync(local, d)

    const outcome = await runSync(local, { ...d, seedSettings: seedIn('Europe/Berlin') })

    expect(outcome).toMatchObject({ decision: 'none', uploaded: true })
    const remote = await backend.downloadDatabase()
    opened.push(remote)
    expect(await zoneOf(remote)).toEqual({ value: 'Europe/Berlin', seeded: true })
    // The upload is the base: the next sync finds nothing to do and uploads nothing.
    expect(await runSync(local, { ...d, seedSettings: seedIn('Europe/Berlin') })).toMatchObject({
      decision: 'none',
      uploaded: false,
    })
  })

  it.each([
    [
      'a seed',
      async (db: Database) => new SyncedSettingsRepository(db).seed(HOME_ZONE, 'Asia/Tbilisi'),
      true,
    ],
    [
      'a pick',
      async (db: Database) => new SyncedSettingsRepository(db).set(HOME_ZONE, 'Asia/Tbilisi'),
      false,
    ],
  ])(
    'TZ-16.5 row 15: a remote holding %s of the home zone is taken, and nothing is seeded',
    async (_name, write, seeded) => {
      const local = await newDb()
      const backend = newBackend()
      const remoteDb = await remoteWithTag()
      await write(remoteDb)
      await setRemote(backend, remoteDb)
      const seed = vi.fn(seedIn('Europe/Berlin'))

      const outcome = await runSync(local, device(backend, { seedSettings: seed }))

      expect(outcome.decision).toBe('merge')
      expect(seed).toHaveBeenCalled()
      expect(await seed.mock.results[0]!.value).toBe(false)
      expect(await zoneOf(local)).toEqual({ value: 'Asia/Tbilisi', seeded })
    },
  )

  it('TZ-16.5 row 16: a remote written by a newer app is neither seeded nor written to', async () => {
    const local = await newDb()
    const backend = newBackend()
    await setRemote(backend, await remoteWithTag(), { migrationVersion: 99 })
    const seed = vi.fn(seedIn('Europe/Berlin'))

    const outcome = await runSync(local, device(backend, { seedSettings: seed }))

    expect(outcome.decision).toBe('aborted-app-outdated')
    expect(seed).not.toHaveBeenCalled()
    expect(await homeZoneRows(local)).toEqual([])
  })

  it('TZ-16.5 row 17: two devices that first sync in one race, the second losing the compare-and-swap, end on the same zone', async () => {
    const a = await newDb()
    const b = await newDb()
    const backend = newBackend()
    const depsA = device(backend, { seedSettings: seedIn('Europe/Berlin') }, 'dev-A')
    // B's first upload is attempted after A's has landed: it loses and retries.
    let raced = false
    const racing: SyncBackend = {
      remoteId: backend.remoteId,
      getMetadata: () => backend.getMetadata(),
      downloadDatabase: () => backend.downloadDatabase(),
      hashDatabase: (db) => backend.hashDatabase(db),
      tryUpload: async (db, meta, expected) => {
        if (!raced) {
          raced = true
          await runSync(a, depsA)
        }
        return backend.tryUpload(db, meta, expected)
      },
    }

    const onB = await runSync(b, device(racing, { seedSettings: seedIn('Asia/Tbilisi') }, 'dev-B'))
    expect(raced).toBe(true)
    expect(onB.uploaded).toBe(true)
    // A seed that loses is not a conflict to report.
    expect(onB.conflicts).toEqual([])
    expect((await runSync(a, depsA)).conflicts).toEqual([])

    const zoneA = await zoneOf(a)
    const zoneB = await zoneOf(b)
    expect(zoneA).toEqual(zoneB)
    expect(['Europe/Berlin', 'Asia/Tbilisi']).toContain(zoneA!.value)
    expect(await hashDatabase(a)).toBe(await hashDatabase(b))
  })

  it('TZ-16.5 row 20: without seedSettings nothing is seeded in any branch', async () => {
    const local = await newDb()
    const backend = newBackend()
    const d = device(backend)
    expect((await runSync(local, d)).decision).toBe('first-sync-upload')
    expect((await runSync(local, d)).decision).toBe('none')
    await seedTag(local, {
      id: 'later',
      name: 'Later',
      created: '2026-05-23T00:00:00.000Z',
      updated: '2026-05-23T00:00:00.000Z',
    })
    expect((await runSync(local, d)).decision).toBe('upload-local')
    await setRemote(backend, await remoteWithTag())
    expect((await runSync(local, d)).decision).toBe('merge')
    expect(await homeZoneRows(local)).toEqual([])
    const remote = await backend.downloadDatabase()
    opened.push(remote)
    expect(await homeZoneRows(remote)).toEqual([])
  })

  it('TZ-16.5 row 17 (1d): a seed whose upload failed, then another device seed, is settled without a report', async () => {
    const a = await newDb()
    const b = await newDb()
    const backend = newBackend()
    let failNext = true
    const flaky: SyncBackend = {
      remoteId: backend.remoteId,
      getMetadata: () => backend.getMetadata(),
      downloadDatabase: () => backend.downloadDatabase(),
      hashDatabase: (db) => backend.hashDatabase(db),
      tryUpload: async (db, meta, expected) => {
        if (failNext) {
          failNext = false
          throw new Error('network drop')
        }
        return backend.tryUpload(db, meta, expected)
      },
    }
    const depsB = device(flaky, { seedSettings: seedIn('Asia/Tbilisi') }, 'dev-B')
    await expect(runSync(b, depsB)).rejects.toThrow('network drop')
    expect(await zoneOf(b)).toEqual({ value: 'Asia/Tbilisi', seeded: true })
    await runSync(a, device(backend, { seedSettings: seedIn('Europe/Berlin') }, 'dev-A'))

    const onB = await runSync(b, depsB)

    expect(onB.decision).toBe('merge')
    expect(onB.conflicts).toEqual([])
    expect(await zoneOf(b)).toEqual(await zoneOf(a))
  })

  it('TZ-16.5 a pick that beats a seed with a base reports no conflict', async () => {
    const a = await newDb()
    const b = await newDb()
    await seedTag(a, {
      id: 'shared',
      name: 'Shared',
      created: '2026-05-21T00:00:00.000Z',
      updated: '2026-05-21T00:00:00.000Z',
    })
    const backend = newBackend()
    const depsA = device(backend, {}, 'dev-A')
    const depsB = device(backend, {}, 'dev-B')
    await runSync(a, depsA)
    await runSync(b, depsB)
    await runSync(a, depsA)
    await new SyncedSettingsRepository(b).set(HOME_ZONE, 'Asia/Tbilisi')
    await runSync(a, { ...depsA, seedSettings: seedIn('Europe/Berlin') })

    const onB = await runSync(b, depsB)

    expect(onB.decision).toBe('merge')
    expect(onB.conflicts).toEqual([])
    expect(await zoneOf(b)).toEqual({ value: 'Asia/Tbilisi', seeded: false })
  })

  it.each([
    ['reports no zone', undefined],
    ['reports a zone Intl cannot use', 'Mars/Base'],
  ])(
    'TZ-16.2 TZ-16.5 row 5: a device that %s seeds nothing, and a first sync uploads no row',
    async (_name, reported) => {
      const local = await newDb()
      const backend = newBackend()
      const spy = vi
        .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
        .mockReturnValue({ timeZone: reported } as Intl.ResolvedDateTimeFormatOptions)
      try {
        expect(await seedHomeZone(local)).toBe(false)
        expect(await homeZoneRows(local)).toEqual([])
        const outcome = await runSync(local, device(backend, { seedSettings: seedHomeZone }))
        expect(outcome.decision).toBe('first-sync-upload')
      } finally {
        spy.mockRestore()
      }
      expect(await homeZoneRows(local)).toEqual([])
      const remote = await backend.downloadDatabase()
      opened.push(remote)
      expect(await homeZoneRows(remote)).toEqual([])
    },
  )

  it('TZ-16.5 row 16: on none, a remote written by a newer app is not seeded over', async () => {
    const local = await newDb()
    const backend = newBackend()
    await setRemote(backend, await newDb(), { migrationVersion: CURRENT_SCHEMA + 1 })
    const seed = vi.fn(seedIn('Europe/Berlin'))

    const outcome = await runSync(local, device(backend, { seedSettings: seed }))

    expect(outcome).toMatchObject({ decision: 'none', uploaded: false })
    expect(seed).not.toHaveBeenCalled()
    expect(await homeZoneRows(local)).toEqual([])
    expect(backend.peekMeta()!.migrationVersion).toBe(CURRENT_SCHEMA + 1)
  })

  it('TZ-16.1 TZ-16.5 row 12: a full sync over a version-10 GitHub CSV remote migrates, merges, seeds and uploads version 11', async () => {
    const remote = new FakeGitHubRemote()
    const transport = () =>
      remote.transport({ repo: 'me/mt', branch: 'main', token: 't', path: '' })
    const src = await newDb()
    await seedTag(src, {
      id: 'shared',
      name: 'Shared',
      created: '2026-05-21T00:00:00.000Z',
      updated: '2026-05-21T00:00:00.000Z',
    })
    remote.injectForeignCommit([
      {
        path: 'metadata.json',
        content:
          JSON.stringify(META({ device: 'old', hash: 'sha256:old', migrationVersion: 10 })) + '\n',
      },
      ...(await Promise.all(
        SYNC_TABLES.filter((t) => t.name !== 'synced_settings').map(async (t) => ({
          path: `data/${t.name}-0001.csv`,
          content: (await exportTableToCsvFiles(src, t))[0]!,
        })),
      )),
    ])
    const local = await newDb()

    const outcome = await runSync(
      local,
      device(new GitHubCsvBackend(transport()), { seedSettings: seedIn('Asia/Tbilisi') }),
    )

    expect(outcome).toMatchObject({ decision: 'merge', uploaded: true })
    expect(await zoneOf(local)).toEqual({ value: 'Asia/Tbilisi', seeded: true })
    const next = new GitHubCsvBackend(transport())
    expect((await next.getMetadata())!.migrationVersion).toBe(CURRENT_SCHEMA)
    const got = await next.downloadDatabase()
    opened.push(got)
    expect(await zoneOf(got)).toEqual({ value: 'Asia/Tbilisi', seeded: true })
    expect(remote.blobAt('data/synced_settings-0001.csv')).toContain('time.homeZone')
  })

  it('TZ-16.1 row 6: a full sync over a version-10 SQLite blob keeps a local pick and uploads version 11', async () => {
    const transport = new FakeBlobTransport()
    const v10 = await newDb(10)
    await seedTag(v10, {
      id: 'shared',
      name: 'Shared',
      created: '2026-05-21T00:00:00.000Z',
      updated: '2026-05-21T00:00:00.000Z',
    })
    expect(await readSchemaVersion(v10)).toBe(10)
    const old = new SqliteBlobBackend(transport)
    await old.getMetadata()
    expect(
      await old.tryUpload(
        v10,
        META({ device: 'old', hash: 'sha256:old', migrationVersion: 10 }),
        null,
      ),
    ).toBe(true)
    const local = await newDb()
    await new SyncedSettingsRepository(local).set(HOME_ZONE, 'America/New_York')

    const outcome = await runSync(
      local,
      device(new SqliteBlobBackend(transport), { seedSettings: seedIn('Asia/Tbilisi') }),
    )

    expect(outcome.decision).toBe('merge')
    expect(await zoneOf(local)).toEqual({ value: 'America/New_York', seeded: false })
    const next = new SqliteBlobBackend(transport)
    expect((await next.getMetadata())!.migrationVersion).toBe(CURRENT_SCHEMA)
    const got = await next.downloadDatabase()
    opened.push(got)
    expect(await zoneOf(got)).toEqual({ value: 'America/New_York', seeded: false })
    expect(await got.exec("SELECT 1 FROM tags WHERE id = 'shared'")).toHaveLength(1)
  })
})
