import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database } from '../../db/Database'
import { DAMAGED_DATABASE_MESSAGE } from '../../db/damage'
import { FakeSyncBackend } from './fakes'
import { newMigratedDb, seedTag } from './helpers'
import { readSchemaVersion } from '../schemaVersion'
import { loadSyncError } from '../localState'

// Never upload from a database that failed its integrity check (MTKR-388, APP-13.2): a torn file
// can still be read in part, and its upload would replace the remote's rows with what is left. The
// check runs once per app session, before its first upload. A session is a page load: each test
// loads the runner afresh (`vi.resetModules`), as a reload would.

vi.mock('../../syncRefresh', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../syncRefresh')>()),
  announceMerge: vi.fn(),
}))

type Runner = typeof import('../syncRunner')

/** A new app session: the runner and the check's state loaded again, as after a reload. */
async function newSession(): Promise<Runner['runOneSync']> {
  vi.resetModules()
  return (await import('../syncRunner')).runOneSync
}

const AT = '2026-12-02T09:00:00.000Z'

describe('the integrity check before an upload (APP-13.2)', () => {
  let db: Database
  let backend: FakeSyncBackend
  let uploads: number
  /** Times `db` was asked `PRAGMA integrity_check`. */
  let checks: number
  /** What `db` answers to it; null runs the real check. */
  let answer: (() => Promise<Record<string, unknown>[]>) | null
  let runOneSync: Runner['runOneSync']

  beforeEach(async () => {
    localStorage.clear()
    db = await newMigratedDb()
    backend = new FakeSyncBackend()
    uploads = 0
    checks = 0
    answer = null
    const realUpload = backend.tryUpload.bind(backend)
    vi.spyOn(backend, 'tryUpload').mockImplementation(async (...args) => {
      uploads++
      return realUpload(...args)
    })
    const realExec = db.exec.bind(db)
    vi.spyOn(db, 'exec').mockImplementation((async (sql: string, params?: unknown[]) => {
      if (!sql.startsWith('PRAGMA integrity_check')) return realExec(sql, params)
      checks++
      return answer ? answer() : realExec(sql, params)
    }) as Database['exec'])
    runOneSync = await newSession()
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await db.close()
    await backend.close()
  })

  it('APP-13.2 a database that fails its check uploads nothing, and the sync stops with a message pointing to Database repair', async () => {
    await seedTag(db, { id: 'tag000000001', name: 'Corner bakery', created: AT, updated: AT })
    answer = async () => [{ integrity_check: 'row 1 missing from index sqlite_autoindex_tags_1' }]

    const result = await runOneSync({ db, backend })

    expect(result.kind).toBe('failed')
    expect(result.kind === 'failed' && result.error.message).toBe(DAMAGED_DATABASE_MESSAGE)
    expect(uploads).toBe(0)
    expect(await backend.getMetadata()).toBeNull() // the remote is as it was: empty
    expect(loadSyncError()?.message).toBe(DAMAGED_DATABASE_MESSAGE)
  })

  it('APP-13.2 a merge into a database whose check cannot run uploads nothing either', async () => {
    const remote = await newMigratedDb()
    await seedTag(remote, { id: 'tag000000002', name: 'Night market', created: AT, updated: AT })
    const meta = {
      device: 'Laptop',
      uploadedAtUtc: AT,
      hash: await backend.hashDatabase(remote),
      migrationVersion: await readSchemaVersion(remote),
    }
    await backend.setRemote(remote, meta)
    answer = async () => {
      throw new Error('database disk image is malformed')
    }

    const result = await runOneSync({ db, backend })

    expect(result.kind === 'failed' && result.error.message).toBe(DAMAGED_DATABASE_MESSAGE)
    expect(uploads).toBe(0)
    expect(await backend.getMetadata()).toEqual(meta)
  })

  it('APP-13.2 the check runs once per session: once it passed, a later upload of the session skips it', async () => {
    await seedTag(db, { id: 'tag000000001', name: 'Corner bakery', created: AT, updated: AT })
    const first = await runOneSync({ db, backend })
    expect(first.kind === 'synced' && first.outcome.decision).toBe('first-sync-upload')
    expect(checks).toBe(1)

    await seedTag(db, { id: 'tag000000002', name: 'Night market', created: AT, updated: AT })
    const second = await runOneSync({ db, backend })

    expect(second.kind === 'synced' && second.outcome.decision).toBe('upload-local')
    expect(uploads).toBe(2)
    expect(checks).toBe(1)
  })

  it('APP-13.2 a failed check blocks every later upload of the session, without checking again', async () => {
    await seedTag(db, { id: 'tag000000001', name: 'Corner bakery', created: AT, updated: AT })
    answer = async () => [{ integrity_check: 'row 1 missing from index sqlite_autoindex_tags_1' }]
    await runOneSync({ db, backend })

    answer = null // were it asked again, the check would pass
    await seedTag(db, { id: 'tag000000002', name: 'Night market', created: AT, updated: AT })
    const again = await runOneSync({ db, backend })

    expect(again.kind === 'failed' && again.error.message).toBe(DAMAGED_DATABASE_MESSAGE)
    expect(uploads).toBe(0)
    expect(checks).toBe(1)
  })

  it('APP-13.2 a new session checks again before its first upload', async () => {
    await seedTag(db, { id: 'tag000000001', name: 'Corner bakery', created: AT, updated: AT })
    await runOneSync({ db, backend })
    expect(checks).toBe(1)

    runOneSync = await newSession() // a reload
    answer = async () => [{ integrity_check: 'row 1 missing from index sqlite_autoindex_tags_1' }]
    await seedTag(db, { id: 'tag000000002', name: 'Night market', created: AT, updated: AT })
    const result = await runOneSync({ db, backend })

    expect(checks).toBe(2)
    expect(result.kind === 'failed' && result.error.message).toBe(DAMAGED_DATABASE_MESSAGE)
    expect(uploads).toBe(1)
  })

  it('APP-13.2 a session that never uploads never runs the check', async () => {
    // The remote is equal to this database: nothing to upload.
    await runOneSync({ db, backend })
    expect(uploads).toBe(1)
    runOneSync = await newSession()
    const result = await runOneSync({ db, backend })

    expect(result.kind === 'synced' && result.outcome.decision).toBe('none')
    expect(checks).toBe(1) // only the first session's upload checked
  })
})
