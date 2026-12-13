import { describe, it, expect, afterEach } from 'vitest'
import { Database } from '../../db/Database'
import { ALL_MIGRATIONS, runMigrations } from '../../db/migrations'
import { BlobMissingSidecarError, SqliteBlobBackend } from '../SqliteBlobBackend'
import type { BlobTransport } from '../BlobTransport'
import { S3Transport } from '../S3Transport'
import { SupabaseStorageTransport } from '../SupabaseStorageTransport'
import { openDatabaseFromBlob } from '../sqliteBlobCodec'
import { runSync, type SyncDeps } from '../syncOrchestrator'
import { readSyncBaseInfo, readSyncedRows } from '../syncBase'
import { FakeBlobTransport, FakeBucket } from './fakes'
import { rowsEqual } from '../rows'
import { SYNC_TABLES } from '../syncTables'
import { newId } from '../../db/uuid'
import type { RemoteState, SyncMetadata } from '../types'

async function migratedDb(): Promise<Database> {
  const db = new Database()
  await db.init()
  await runMigrations(db, ALL_MIGRATIONS)
  return db
}

const CUTOFF = '2026-05-01T00:00:00.000Z'
const META = (over: Partial<SyncMetadata> = {}): SyncMetadata => ({
  device: 'dev-A',
  uploadedAtUtc: '2026-05-28T10:00:00.000Z',
  hash: 'sha256:placeholder',
  migrationVersion: 2,
  ...over,
})

describe('SqliteBlobBackend', () => {
  let dbs: Database[] = []
  afterEach(async () => {
    for (const db of dbs) await db.close()
    dbs = []
  })

  function setup() {
    const transport = new FakeBlobTransport()
    const backend = new SqliteBlobBackend(transport)
    return { transport, backend }
  }

  it('names the remote as its transport does', () => {
    const backend = new SqliteBlobBackend(new FakeBlobTransport('blob:somewhere'))
    expect(backend.remoteId).toBe('blob:somewhere')
  })

  it('getMetadata returns null when sidecar is empty', async () => {
    const { backend } = setup()
    expect(await backend.getMetadata()).toBeNull()
  })

  it('first-sync upload succeeds with expected = null', async () => {
    const { backend } = setup()
    const local = await migratedDb()
    dbs.push(local)
    await local.run(
      `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
       VALUES (?, 'location', 'Home', '[]', ?, ?, ?)`,
      [newId(), CUTOFF, CUTOFF, CUTOFF],
    )
    await backend.getMetadata()
    const ok = await backend.tryUpload(
      local,
      META({ hash: await backend.hashDatabase(local) }),
      null,
    )
    expect(ok).toBe(true)

    const m = await backend.getMetadata()
    expect(m).toMatchObject({ device: 'dev-A', migrationVersion: 2 })
  })

  it('downloadDatabase rebuilds the uploaded DB byte-for-byte', async () => {
    const { backend } = setup()
    const src = await migratedDb()
    dbs.push(src)
    const locId = newId()
    const accId = newId()
    await src.run(
      `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
       VALUES (?, 'location', 'Home', '[]', ?, ?, ?)`,
      [locId, CUTOFF, CUTOFF, CUTOFF],
    )
    await src.run(
      `INSERT INTO accounts (id, name, balance_currency, balance_value, balance_scale,
                             colour, icon, created_at_utc, updated_at_utc)
       VALUES (?, 'Checking', 'USD', 0, 2, '#000000', '{"kind":"set","set":"pi","name":"wallet"}', ?, ?)`,
      [accId, CUTOFF, CUTOFF],
    )
    await backend.getMetadata()
    await backend.tryUpload(src, META({ hash: await backend.hashDatabase(src) }), null)
    const downloaded = await backend.downloadDatabase()
    dbs.push(downloaded)
    for (const t of SYNC_TABLES) {
      const a = await src.exec<Record<string, unknown>>(`SELECT * FROM ${t.name} ORDER BY ${t.pk}`)
      const b = await downloaded.exec<Record<string, unknown>>(
        `SELECT * FROM ${t.name} ORDER BY ${t.pk}`,
      )
      expect(b.length).toBe(a.length)
      for (let i = 0; i < a.length; i++) {
        expect(rowsEqual(a[i]!, b[i]!), `${t.name}[${i}]`).toBe(true)
      }
    }
  })

  it('tryUpload returns false when sidecar etag drifts (CAS miss)', async () => {
    const { backend, transport } = setup()
    const local = await migratedDb()
    dbs.push(local)
    await backend.getMetadata()
    await backend.tryUpload(local, META({ hash: await backend.hashDatabase(local) }), null)

    const expected = await backend.getMetadata()
    // Foreign device updates the sidecar.
    transport.forceSidecar('{"foreign":"yes"}')
    const ok = await backend.tryUpload(
      local,
      META({ hash: await backend.hashDatabase(local) }),
      expected,
    )
    expect(ok).toBe(false)
  })

  it('tryUpload throws if called without prior getMetadata and expected is non-null', async () => {
    const { backend } = setup()
    const local = await migratedDb()
    dbs.push(local)
    const m = META({ hash: await backend.hashDatabase(local) })
    await expect(backend.tryUpload(local, m, m)).rejects.toThrow(/getMetadata/)
  })

  it('tryUpload throws if called without prior getMetadata even with expected === null', async () => {
    const { backend } = setup()
    const local = await migratedDb()
    dbs.push(local)
    const m = META({ hash: await backend.hashDatabase(local) })
    await expect(backend.tryUpload(local, m, null)).rejects.toThrow(/getMetadata/)
  })

  /** The two real transports over an in-memory bucket, with the keys `buildBackend` gives them. */
  const OVER = [
    {
      name: 'S3-compatible',
      blobKey: 'moneytracker.sqlite',
      sidecarKey: 'moneytracker.sqlite.json',
      blobPath: '/moneytracker/moneytracker.sqlite',
      sidecarPath: '/moneytracker/moneytracker.sqlite.json',
      transport: (bucket: FakeBucket): BlobTransport =>
        new S3Transport(
          {
            endpoint: 'https://r2.example.com',
            region: 'auto',
            accessKeyId: 'AK',
            secretKey: 'SK',
            bucket: 'moneytracker',
            objectKey: 'moneytracker.sqlite',
          },
          'moneytracker.sqlite',
          'moneytracker.sqlite.json',
          bucket.fetch,
        ),
    },
    {
      name: 'Supabase',
      blobKey: 'db.sqlite',
      sidecarKey: 'db.sqlite.json',
      blobPath: '/storage/v1/object/moneytracker/db.sqlite',
      sidecarPath: '/storage/v1/object/moneytracker/db.sqlite.json',
      transport: (bucket: FakeBucket): BlobTransport =>
        new SupabaseStorageTransport(
          { url: 'https://proj.supabase.co', anonKey: 'anon', bucket: 'moneytracker' },
          'db.sqlite',
          'db.sqlite.json',
          bucket.fetch,
        ),
    },
  ]

  describe.each(OVER)('SYNC-03.11 a bucket that holds the database file but no sidecar, over $name', (over) => {
    const LATER = '2026-11-29T10:00:00.000Z'
    const MISSING_SIDECAR = `The bucket holds the database file ${over.blobKey} but not its metadata file ${over.sidecarKey}, so the app can neither merge it nor write over it. Restore ${over.sidecarKey} from the bucket's earlier versions if it keeps them, delete ${over.blobKey} if a first sync that failed left it there, or point Settings at another bucket or, with S3-compatible, another object key, then sync again.`

    /** A device's database holding one place named `place`. */
    async function deviceWith(place: string): Promise<Database> {
      const db = await migratedDb()
      dbs.push(db)
      await db.run(
        `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
         VALUES (?, 'location', ?, '[]', ?, ?, ?)`,
        [newId(), place, CUTOFF, CUTOFF, CUTOFF],
      )
      return db
    }

    /** What a sync of `deviceName` through `backend` needs, with what it records. */
    function syncDeps(backend: SqliteBlobBackend, deviceName: string) {
      const saved: RemoteState[] = []
      let seeds = 0
      const deps: SyncDeps = {
        backend,
        deviceName,
        now: () => new Date(LATER),
        migrate: (db) => runMigrations(db, ALL_MIGRATIONS),
        loadLastKnown: () => saved[saved.length - 1] ?? null,
        saveLastKnown: (state) => {
          saved.push(state)
        },
        seedSettings: async () => {
          seeds++
          return false
        },
        sleep: async () => {},
      }
      return { deps, saved, seeds: () => seeds }
    }

    /** The places in the database file `bytes`. */
    async function placesIn(bytes: Uint8Array): Promise<string[]> {
      const db = await openDatabaseFromBlob(bytes)
      try {
        const rows = await db.exec<{ name: string }>(
          `SELECT name FROM tags WHERE kind = 'location' ORDER BY name`,
        )
        return rows.map((r) => r.name)
      } finally {
        await db.close()
      }
    }

    /** The phone's first sync, then its sidecar deleted in the provider's console: the database file stays. */
    async function bucketWithoutSidecar(): Promise<FakeBucket> {
      const bucket = new FakeBucket()
      const phone = await deviceWith('Phone place')
      const first = await runSync(
        phone,
        syncDeps(new SqliteBlobBackend(over.transport(bucket)), 'Phone').deps,
      )
      expect(first.decision).toBe('first-sync-upload')
      bucket.remove(over.sidecarPath)
      expect(await placesIn(bucket.bytesAt(over.blobPath)!)).toEqual(['Phone place'])
      return bucket
    }

    it('SYNC-03.11 Sync now stops with the way out, and neither merges nor writes over the bucket', async () => {
      const bucket = await bucketWithoutSidecar()
      const phoneFile = bucket.bytesAt(over.blobPath)
      const from = bucket.requests.length
      const laptop = await deviceWith('Laptop place')
      const before = (await readSyncedRows(laptop)).databaseHash
      const sync = syncDeps(new SqliteBlobBackend(over.transport(bucket)), 'Office laptop')

      const err: unknown = await runSync(laptop, sync.deps).catch((e: unknown) => e)

      // Nothing was sent: the phone's database file is in the bucket as it was, its sidecar still missing.
      expect(bucket.writesSince(from)).toEqual([])
      expect(bucket.bytesAt(over.blobPath)).toEqual(phoneFile)
      expect(await placesIn(bucket.bytesAt(over.blobPath)!)).toEqual(['Phone place'])
      expect(bucket.bytesAt(over.sidecarPath)).toBeNull()
      // The sync failed with the way out, shown as Settings' sync error.
      expect(err).toBeInstanceOf(BlobMissingSidecarError)
      expect((err as Error).message).toBe(MISSING_SIDECAR)
      // Nothing written on the laptop either: no seed, nothing recorded as agreed, its rows as they were.
      expect(sync.seeds()).toBe(0)
      expect(sync.saved).toEqual([])
      expect(await readSyncBaseInfo(laptop)).toBeNull()
      expect((await readSyncedRows(laptop)).databaseHash).toBe(before)
    })

    it('SYNC-03.11 an upload after that refusal writes nothing either', async () => {
      const bucket = await bucketWithoutSidecar()
      const phoneFile = bucket.bytesAt(over.blobPath)
      const from = bucket.requests.length
      const laptop = await deviceWith('Laptop place')
      const backend = new SqliteBlobBackend(over.transport(bucket))

      await expect(backend.getMetadata()).rejects.toThrow(MISSING_SIDECAR)
      const hash = await backend.hashDatabase(laptop)
      await expect(
        backend.tryUpload(laptop, META({ device: 'Office laptop', hash }), null),
      ).rejects.toThrow(MISSING_SIDECAR)

      expect(bucket.writesSince(from)).toEqual([])
      expect(bucket.bytesAt(over.blobPath)).toEqual(phoneFile)
    })

    it('SYNC-03.6 SYNC-03.11 Sync now into an empty bucket is still the first upload', async () => {
      const bucket = new FakeBucket()
      const laptop = await deviceWith('Laptop place')
      const sync = syncDeps(new SqliteBlobBackend(over.transport(bucket)), 'Office laptop')

      const outcome = await runSync(laptop, sync.deps)

      expect(outcome.decision).toBe('first-sync-upload')
      expect(bucket.writesSince(0)).toEqual([`PUT ${over.blobPath}`, `PUT ${over.sidecarPath}`])
      expect(await placesIn(bucket.bytesAt(over.blobPath)!)).toEqual(['Laptop place'])
      expect(sync.saved).toHaveLength(1)
    })

    it('SYNC-03.11 once the database file is deleted from the bucket, the next Sync now uploads', async () => {
      const bucket = await bucketWithoutSidecar()
      const laptop = await deviceWith('Laptop place')
      // One backend for both syncs, as the app keeps one for the session.
      const sync = syncDeps(new SqliteBlobBackend(over.transport(bucket)), 'Office laptop')
      await expect(runSync(laptop, sync.deps)).rejects.toThrow(MISSING_SIDECAR)

      bucket.remove(over.blobPath)
      const outcome = await runSync(laptop, sync.deps)

      expect(outcome.decision).toBe('first-sync-upload')
      expect(await placesIn(bucket.bytesAt(over.blobPath)!)).toEqual(['Laptop place'])
      expect(bucket.bytesAt(over.sidecarPath)).not.toBeNull()
    })
  })
})
