import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database } from '../../db/Database'
import { DAMAGED_DATABASE_MESSAGE } from '../../db/damage'
import { FakeSyncBackend } from './fakes'
import { newMigratedDb, seedTag } from './helpers'
import { readSchemaVersion } from '../schemaVersion'
import { loadSyncError } from '../localState'
import { runOneSync } from '../syncRunner'

// Never upload from a database that fails its integrity check (MTKR-388, APP-13.2): a torn file
// can still be read in part, and its upload would replace the remote's rows with what is left.

vi.mock('../../syncRefresh', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../syncRefresh')>()),
  announceMerge: vi.fn(),
}))

/** Makes `db` answer `PRAGMA integrity_check` with `answer`; every other statement runs as usual. */
function damage(db: Database, answer: () => Promise<Record<string, unknown>[]>): void {
  const real = db.exec.bind(db)
  vi.spyOn(db, 'exec').mockImplementation((async (sql: string, params?: unknown[]) =>
    sql.startsWith('PRAGMA integrity_check') ? answer() : real(sql, params)) as Database['exec'])
}

const AT = '2026-12-02T09:00:00.000Z'

describe('the integrity check before an upload (APP-13.2)', () => {
  let db: Database
  let backend: FakeSyncBackend
  let uploads: number

  beforeEach(async () => {
    localStorage.clear()
    db = await newMigratedDb()
    backend = new FakeSyncBackend()
    uploads = 0
    const real = backend.tryUpload.bind(backend)
    vi.spyOn(backend, 'tryUpload').mockImplementation(async (...args) => {
      uploads++
      return real(...args)
    })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await db.close()
    await backend.close()
  })

  it('APP-13.2 a database that fails its check uploads nothing, and the sync stops with a message pointing to Database repair', async () => {
    await seedTag(db, { id: 'tag000000001', name: 'Corner bakery', created: AT, updated: AT })
    damage(db, async () => [{ integrity_check: 'row 1 missing from index sqlite_autoindex_tags_1' }])

    const result = await runOneSync({ db, backend })

    expect(result.kind).toBe('failed')
    expect(result.kind === 'failed' && result.error.message).toBe(DAMAGED_DATABASE_MESSAGE)
    expect(uploads).toBe(0)
    expect(await backend.getMetadata()).toBeNull() // the remote is as it was: empty
    expect(loadSyncError()?.message).toBe(DAMAGED_DATABASE_MESSAGE)
  })

  it('APP-13.2 a merge into a database that fails its check uploads nothing either', async () => {
    const remote = await newMigratedDb()
    await seedTag(remote, { id: 'tag000000002', name: 'Night market', created: AT, updated: AT })
    const meta = {
      device: 'Laptop',
      uploadedAtUtc: AT,
      hash: await backend.hashDatabase(remote),
      migrationVersion: await readSchemaVersion(remote),
    }
    await backend.setRemote(remote, meta)
    damage(db, async () => {
      throw new Error('database disk image is malformed')
    })

    const result = await runOneSync({ db, backend })

    expect(result.kind === 'failed' && result.error.message).toBe(DAMAGED_DATABASE_MESSAGE)
    expect(uploads).toBe(0)
    expect(await backend.getMetadata()).toEqual(meta)
  })

  it('APP-13.2 a database that passes its check uploads as before', async () => {
    await seedTag(db, { id: 'tag000000001', name: 'Corner bakery', created: AT, updated: AT })

    const result = await runOneSync({ db, backend })

    expect(result.kind === 'synced' && result.outcome.decision).toBe('first-sync-upload')
    expect(uploads).toBe(1)
  })
})
