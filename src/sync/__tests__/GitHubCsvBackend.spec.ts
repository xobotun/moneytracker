import { describe, it, expect, afterEach } from 'vitest'
import { Database } from '../../db/Database'
import { ALL_MIGRATIONS, runMigrations } from '../../db/migrations'
import { GitHubCsvBackend, GitHubMissingMetadataError } from '../GitHubCsvBackend'
import { exportTableToCsvFiles } from '../csvCodec'
import { seedTags } from './helpers'
import { FakeGitHubRemote } from './fakes'
import { readRows, rowsEqual } from '../rows'
import { mergeDatabases } from '../mergeEngine'
import { cutoffDetector } from '../changeDetection'
import { SYNC_TABLES } from '../syncTables'
import { newId } from '../../db/uuid'
import { SyncedSettingsRepository } from '../../db/repositories/SyncedSettingsRepository'
import { HOME_ZONE } from '../../db/SyncedSettingKey'
import { EPOCH_UTC } from '../types'
import type { RemoteState, SyncMetadata } from '../types'
import {
  GitHubEmptyRepositoryError,
  GitHubBranchBlockedError,
  GitHubInvalidBranchError,
  GitHubTransport,
} from '../GitHubTransport'
import { runSync, type SyncDeps } from '../syncOrchestrator'
import { readSyncBaseInfo, readSyncedRows } from '../syncBase'

async function migratedDb(): Promise<Database> {
  const db = new Database()
  await db.init()
  await runMigrations(db, ALL_MIGRATIONS)
  return db
}

const CUTOFF = '2026-05-01T00:00:00.000Z'
const LATER = '2026-11-29T10:00:00.000Z'
// The schema the databases here are migrated to: a download rebuilds the snapshot at this version.
const CURRENT_SCHEMA = Math.max(...ALL_MIGRATIONS.map((m) => m.version))
const META = (over: Partial<SyncMetadata> = {}): SyncMetadata => ({
  device: 'dev-A',
  uploadedAtUtc: '2026-05-28T10:00:00.000Z',
  hash: 'sha256:placeholder',
  migrationVersion: CURRENT_SCHEMA,
  ...over,
})

describe('GitHubCsvBackend', () => {
  let remotes: FakeGitHubRemote[] = []
  let dbs: Database[] = []
  afterEach(async () => {
    for (const db of dbs) await db.close()
    dbs = []
    remotes = []
  })

  function setup(options: { rowsPerFileForTest?: number } = {}) {
    const remote = new FakeGitHubRemote()
    remotes.push(remote)
    const transport = remote.transport({ repo: 'me/mt', branch: 'main', token: 't', path: '' })
    const backend = new GitHubCsvBackend(transport, options)
    return { remote, backend }
  }

  it('names the remote as its transport does', () => {
    const { backend } = setup()
    expect(backend.remoteId).toBe('github:me/mt@main')
  })

  it('getMetadata returns null when the branch does not exist yet (404)', async () => {
    const { backend } = setup()
    expect(await backend.getMetadata()).toBeNull()
  })

  it('first-sync upload creates a branch that does not exist yet (404)', async () => {
    const { backend, remote } = setup()
    const local = await migratedDb()
    dbs.push(local)
    await local.run(
      `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
       VALUES (?, 'location', 'Home', '[]', ?, ?, ?)`,
      [newId(), CUTOFF, CUTOFF, CUTOFF],
    )
    const localHash = await backend.hashDatabase(local)

    await backend.getMetadata() // null
    const ok = await backend.tryUpload(local, META({ hash: localHash }), null)
    expect(ok).toBe(true)
    expect(remote.headSha()).not.toBeNull()
    expect(remote.blobAt('metadata.json')).toContain('"device":"dev-A"')
    expect(remote.blobAt('data/tags-0001.csv')).toContain('Home')
    expect(remote.blobAt('README.md')).toMatch(/Moneytracker/)
    expect(remote.blobAt('.gitattributes')).toMatch(/\.csv text eol=lf/)
  })

  it('SYNC-12.8 a second first-sync upload to the same missing branch loses the race (returns false)', async () => {
    const { backend: first, remote } = setup()
    const second = new GitHubCsvBackend(
      remote.transport({ repo: 'me/mt', branch: 'main', token: 't', path: '' }),
    )
    const local = await migratedDb()
    dbs.push(local)
    // Both devices see the empty repo before either uploads.
    expect(await first.getMetadata()).toBeNull()
    expect(await second.getMetadata()).toBeNull()

    expect(await first.tryUpload(local, META({ device: 'dev-A' }), null)).toBe(true)
    const headAfterFirst = remote.headSha()
    expect(await second.tryUpload(local, META({ device: 'dev-B' }), null)).toBe(false)
    expect(remote.headSha()).toBe(headAfterFirst)
  })

  describe('SYNC-01.16 a repository with no commit, and one whose only commit is a README', () => {
    const cfg = { repo: 'me/mt', branch: 'main', token: 't', path: '' }

    /** A device's sync through `backend`, as Settings runs it; `saved` holds what it recorded. */
    function deviceSync(backend: GitHubCsvBackend) {
      const saved: RemoteState[] = []
      const deps: SyncDeps = {
        backend,
        deviceName: 'Office laptop',
        now: () => new Date(LATER),
        migrate: (db) => runMigrations(db, ALL_MIGRATIONS),
        loadLastKnown: () => saved[saved.length - 1] ?? null,
        saveLastKnown: (state) => {
          saved.push(state)
        },
        sleep: async () => {},
      }
      return { deps, saved }
    }

    async function localWithData(): Promise<Database> {
      const local = await migratedDb()
      dbs.push(local)
      await local.run(
        `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
         VALUES (?, 'location', 'Home', '[]', ?, ?, ?)`,
        [newId(), CUTOFF, CUTOFF, CUTOFF],
      )
      await local.run(
        `INSERT INTO accounts (id, name, balance_currency, balance_value, balance_scale,
                               colour, icon, created_at_utc, updated_at_utc)
         VALUES ('cash00000001', 'Cash', 'EUR', 0, 2, '#000000', '{"kind":"set","set":"pi","name":"wallet"}', ?, ?)`,
        [CUTOFF, CUTOFF],
      )
      return local
    }

    it('SYNC-01.16 a sync to an empty repository fails with the advice to add a first commit, and writes nothing', async () => {
      const remote = new FakeGitHubRemote({ empty: true })
      const local = await localWithData()
      const before = (await readSyncedRows(local)).databaseHash
      const { deps, saved } = deviceSync(new GitHubCsvBackend(remote.transport(cfg)))

      const err: unknown = await runSync(local, deps).catch((e: unknown) => e)

      expect(err).toBeInstanceOf(GitHubEmptyRepositoryError)
      expect((err as Error).message).toBe(
        'The GitHub repository is empty. Add a first commit on GitHub (Settings → GitHub → Create a README), then sync again.',
      )
      // Nothing was sent, nothing recorded as agreed with the remote, the local rows as they were.
      expect(remote.requests.filter((r) => !r.startsWith('GET '))).toEqual([])
      expect(saved).toEqual([])
      expect(await readSyncBaseInfo(local)).toBeNull()
      expect((await readSyncedRows(local)).databaseHash).toBe(before)
    })

    it('SYNC-01.16 a repository whose only commit is a README syncs as a first upload on top of it, and keeps the README', async () => {
      const remote = new FakeGitHubRemote({ empty: true })
      // What GitHub's "Add a README file" commits: README.md alone, no data/ files, no metadata.json.
      remote.injectForeignCommit([{ path: 'README.md', content: '# budget-data\n' }])
      const readmeCommit = remote.headSha()!
      const local = await localWithData()
      const backend = new GitHubCsvBackend(remote.transport(cfg))
      const { deps, saved } = deviceSync(backend)

      const outcome = await runSync(local, deps)

      expect(outcome).toMatchObject({ decision: 'first-sync-upload', uploaded: true })
      // One commit on top of the README's, its tree built on the README's tree.
      expect(remote.parentsOf(remote.headSha()!)).toEqual([readmeCommit])
      expect(remote.blobAt('README.md')).toBe('# budget-data\n')
      for (const t of SYNC_TABLES) {
        expect(remote.blobAt(`data/${t.name}-0001.csv`), t.name).not.toBeNull()
      }
      expect(remote.blobAt('data/tags-0001.csv')).toContain('Home')
      expect(remote.blobAt('data/accounts-0001.csv')).toContain('Cash')
      expect(JSON.parse(remote.blobAt('metadata.json')!)).toMatchObject({
        device: 'Office laptop',
      })
      expect(saved).toHaveLength(1)
      expect(await readSyncBaseInfo(local)).toMatchObject({ remoteId: 'github:me/mt@main' })

      // Another device reads back exactly this device's rows.
      const other = new GitHubCsvBackend(remote.transport(cfg))
      expect(await other.getMetadata()).toMatchObject({ device: 'Office laptop' })
      const downloaded = await other.downloadDatabase()
      dbs.push(downloaded)
      expect(await other.hashDatabase(downloaded)).toBe(await backend.hashDatabase(local))
    })
  })

  describe('two devices create the same missing branch, and GitHub refuses a branch name', () => {
    const cfg = { repo: 'acme-co/budget-data', branch: 'money', token: 't', path: '' }

    function device(local: Database, backend: GitHubCsvBackend, name: string) {
      const saved: RemoteState[] = []
      return () =>
        runSync(local, {
          backend,
          deviceName: name,
          now: () => new Date(LATER),
          migrate: (db) => runMigrations(db, ALL_MIGRATIONS),
          loadLastKnown: () => saved[saved.length - 1] ?? null,
          saveLastKnown: (state) => {
            saved.push(state)
          },
          sleep: async () => {},
        })
    }

    async function localWithPlace(name: string): Promise<Database> {
      const local = await migratedDb()
      dbs.push(local)
      await local.run(
        `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
         VALUES (?, 'location', ?, '[]', ?, ?, ?)`,
        [newId(), name, CUTOFF, CUTOFF, CUTOFF],
      )
      return local
    }

    it('SYNC-12.8 the device that loses the race to create the branch downloads the winner, merges and uploads, losing no row', async () => {
      const remote = new FakeGitHubRemote()
      const winnerDb = await localWithPlace('Home')
      const loserDb = await localWithPlace('Gym')
      const winner = device(winnerDb, new GitHubCsvBackend(remote.transport(cfg)), 'Office laptop')
      const loserBackend = new GitHubCsvBackend(remote.transport(cfg))
      const loser = device(loserDb, loserBackend, 'Phone')

      // The loser read "no branch yet" before the winner's upload lands, then tries to create it.
      const realUpload = loserBackend.tryUpload.bind(loserBackend)
      const uploads: boolean[] = []
      let raced = false
      loserBackend.tryUpload = async (...args) => {
        if (!raced) {
          raced = true
          await winner()
        }
        const ok = await realUpload(...args)
        uploads.push(ok)
        return ok
      }

      const outcome = await loser()

      expect(uploads).toEqual([false, true])
      expect(outcome).toMatchObject({ uploaded: true })
      expect(outcome).not.toMatchObject({ decision: 'first-sync-upload' })
      // The branch holds the winner's commit under the loser's merge commit: nothing overwritten.
      expect(remote.parentsOf(remote.headSha()!)).toHaveLength(1)
      const tags = remote.blobAt('data/tags-0001.csv')!
      expect(tags).toContain('Home')
      expect(tags).toContain('Gym')
      // The loser's own database has the winner's row too, and the two end up identical.
      const names = (await loserDb.exec(`SELECT name FROM tags ORDER BY name`)).map((r) => r.name)
      expect(names).toEqual(['Gym', 'Home'])
      const check = new GitHubCsvBackend(remote.transport(cfg))
      await check.getMetadata()
      const downloaded = await check.downloadDatabase()
      dbs.push(downloaded)
      expect(await check.hashDatabase(downloaded)).toBe(await check.hashDatabase(loserDb))
    })

    it('SYNC-01.18 a branch name GitHub refuses fails the sync at once with a plain message, not after five retries', async () => {
      const remote = new FakeGitHubRemote()
      const local = await localWithPlace('Home')
      const sync = device(
        local,
        new GitHubCsvBackend(remote.transport({ ...cfg, branch: 'my data' })),
        'Office laptop',
      )

      const err: unknown = await sync().catch((e: unknown) => e)

      expect(err).toBeInstanceOf(GitHubInvalidBranchError)
      expect((err as Error).message).toBe(
        'GitHub refused the branch name "my data". Change the Branch field in Settings → GitHub to a valid git branch name, then sync again.',
      )
      expect(
        remote.requests.filter((r) => r === 'POST /repos/acme-co/budget-data/git/refs'),
      ).toHaveLength(1)
    })
  })

  describe('SYNC-01.18 what GitHub answers 422 to on a branch write', () => {
    const answering = (message: string) =>
      new GitHubTransport(
        { repo: 'me/mt', branch: 'money', token: 't' },
        async () => new Response(JSON.stringify({ message }), { status: 422 }),
      )

    it('SYNC-01.18 SYNC-12.8 "Reference already exists" on a valid name is a lost race, never an invalid name', async () => {
      expect(await answering('Reference already exists').createRef('c1')).toBe(false)
      expect(await answering('Update is not a fast forward').updateRef('c1')).toBe(false)
    })

    it('SYNC-01.18 GitHub\'s reported answer to a refused name, "is not a valid ref name", fails at once, on any name', async () => {
      await expect(
        answering('refs/heads/money is not a valid ref name.').createRef('c1'),
      ).rejects.toBeInstanceOf(GitHubInvalidBranchError)
    })

    it('SYNC-01.18 a name git refuses is invalid whatever the body says, so it is never read as a lost race', async () => {
      const bad = new GitHubTransport(
        { repo: 'me/mt', branch: 'my data', token: 't' },
        async () => new Response('{"message":"Reference already exists"}', { status: 422 }),
      )
      await expect(bad.createRef('c1')).rejects.toBeInstanceOf(GitHubInvalidBranchError)
    })

    /** A transport whose branch writes are answered one by one from `script`: [status, message] or 'ok'. */
    function scripted(script: Array<'ok' | string>, branch = 'money') {
      const queue = [...script]
      return new GitHubTransport({ repo: 'me/mt', branch, token: 't' }, async () => {
        const next = queue.shift()
        if (next === undefined) throw new Error('script ran out')
        return next === 'ok'
          ? new Response('{}', { status: 201 })
          : new Response(JSON.stringify({ message: next }), { status: 422 })
      })
    }
    const FAILED = 'Reference update failed'

    it('SYNC-01.18 a lost race between "Reference update failed" answers restarts the count of tries', async () => {
      const t = scripted([
        ...Array(4).fill(FAILED),
        'Reference already exists',
        ...Array(4).fill(FAILED),
      ])
      for (let i = 0; i < 9; i++) expect(await t.createRef('c1')).toBe(false)
    })

    it('SYNC-01.18 the count of tries starts again after the failure is reported', async () => {
      const t = scripted(Array(9).fill(FAILED))
      for (let i = 0; i < 4; i++) expect(await t.createRef('c1')).toBe(false)
      await expect(t.createRef('c1')).rejects.toBeInstanceOf(GitHubBranchBlockedError)
      for (let i = 0; i < 4; i++) expect(await t.createRef('c1')).toBe(false)
    })

    it('SYNC-01.18 a successful update of the branch restarts the count of tries', async () => {
      const t = scripted([...Array(4).fill(FAILED), 'ok', ...Array(4).fill(FAILED)])
      for (let i = 0; i < 4; i++) expect(await t.createRef('c1')).toBe(false)
      expect(await t.updateRef('c2')).toBe(true)
      for (let i = 0; i < 4; i++) expect(await t.createRef('c1')).toBe(false)
    })

    it('SYNC-01.18 an update of a branch GitHub holds is a lost race on any 422, whatever the name reads', async () => {
      const t = scripted(['refs/heads/my data is not a valid ref name.'], 'my data')
      expect(await t.updateRef('c1')).toBe(false)
    })

    it('SYNC-01.18 a branch whose path runs through another branch fails after the retries with GitHub unable to create it, without guessing which branch blocks it', async () => {
      const remote = new FakeGitHubRemote({ collidingBranch: 'money/2026' })
      const local = await migratedDb()
      dbs.push(local)
      const saved: RemoteState[] = []
      const run = () =>
        runSync(local, {
          backend: new GitHubCsvBackend(
            remote.transport({ repo: 'me/mt', branch: 'money/2026', token: 't', path: '' }),
          ),
          deviceName: 'Office laptop',
          now: () => new Date(LATER),
          migrate: (db) => runMigrations(db, ALL_MIGRATIONS),
          loadLastKnown: () => saved[saved.length - 1] ?? null,
          saveLastKnown: (state) => {
            saved.push(state)
          },
          sleep: async () => {},
        })

      const err: unknown = await run().catch((e: unknown) => e)

      expect(err).toBeInstanceOf(GitHubBranchBlockedError)
      expect((err as Error).message).toBe(
        'GitHub could not create the branch "money/2026": another branch\'s name runs through it (for example "money" and "money/2026" cannot both exist). Choose another Branch name in Settings → GitHub, or delete or rename that branch on GitHub.',
      )
      expect(
        remote.requests.filter((r) => r.endsWith('/git/refs') && r.startsWith('POST')),
      ).toHaveLength(5)
    })
  })

  describe('what the first upload writes besides the data, and on which branch', () => {
    const cfg = { repo: 'acme-co/budget-data', branch: 'money', token: 't', path: '' }

    /** A device whose Sync now runs as Settings runs it, remembering what it last agreed on. */
    function device(local: Database, backend: GitHubCsvBackend) {
      const saved: RemoteState[] = []
      return () =>
        runSync(local, {
          backend,
          deviceName: 'Office laptop',
          now: () => new Date(LATER),
          migrate: (db) => runMigrations(db, ALL_MIGRATIONS),
          loadLastKnown: () => saved[saved.length - 1] ?? null,
          saveLastKnown: (state) => {
            saved.push(state)
          },
          sleep: async () => {},
        })
    }

    async function localWithPlace(name: string): Promise<Database> {
      const local = await migratedDb()
      dbs.push(local)
      await addPlace(local, name)
      return local
    }

    async function addPlace(db: Database, name: string): Promise<void> {
      await db.run(
        `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
         VALUES (?, 'location', ?, '[]', ?, ?, ?)`,
        [newId(), name, CUTOFF, CUTOFF, CUTOFF],
      )
    }

    const APP_DATA_FILES = ['metadata.json', ...SYNC_TABLES.map((t) => `data/${t.name}-0001.csv`)]

    it('SYNC-12.7 the first upload on top of a README-only commit also writes .gitattributes, and keeps the README', async () => {
      const remote = new FakeGitHubRemote({ empty: true })
      remote.injectForeignCommit([{ path: 'README.md', content: '# budget-data\n' }])
      const local = await localWithPlace('Home')

      const outcome = await device(local, new GitHubCsvBackend(remote.transport(cfg)))()

      expect(outcome).toMatchObject({ decision: 'first-sync-upload', uploaded: true })
      expect(remote.blobAt('.gitattributes')).toEqual(
        expect.stringMatching(/^\*\.csv text eol=lf$/m),
      )
      expect(remote.blobAt('README.md')).toBe('# budget-data\n')
      expect(remote.pathsAtHead().sort()).toEqual(
        ['.gitattributes', 'README.md', ...APP_DATA_FILES].sort(),
      )
    })

    it('SYNC-12.7 the first upload keeps a README of another name and a .gitattributes the repository already has', async () => {
      const remote = new FakeGitHubRemote({ empty: true })
      remote.injectForeignCommit([
        { path: 'readme.markdown', content: 'Our notes.\n' },
        { path: '.gitattributes', content: '* -text\n' },
      ])
      const local = await localWithPlace('Home')

      await device(local, new GitHubCsvBackend(remote.transport(cfg)))()

      expect(remote.blobAt('readme.markdown')).toBe('Our notes.\n')
      expect(remote.blobAt('.gitattributes')).toBe('* -text\n')
      expect(remote.pathsAtHead().sort()).toEqual(
        ['.gitattributes', 'readme.markdown', ...APP_DATA_FILES].sort(),
      )
    })

    it("SYNC-12.7 an upload to a repository that already holds the app's files adds neither README nor .gitattributes", async () => {
      const remote = new FakeGitHubRemote()
      const local = await localWithPlace('Home')
      const syncNow = device(local, new GitHubCsvBackend(remote.transport(cfg)))
      await syncNow()
      // As a repository synced before SYNC-12.7 was built, or one whose owner deleted both.
      remote.removePath('.gitattributes')
      remote.removePath('README.md')
      await addPlace(local, 'Office')

      const outcome = await syncNow()

      expect(outcome).toMatchObject({ uploaded: true })
      expect(remote.blobAt('data/tags-0001.csv')).toContain('Office')
      expect(remote.pathsAtHead().sort()).toEqual([...APP_DATA_FILES].sort())
    })

    it("SYNC-12.8 a Branch missing from a repository with commits is created by the first sync, with one parentless commit holding only the app's files", async () => {
      // The repository has commits, only not on this branch: GitHub answers 404 for it.
      const remote = new FakeGitHubRemote()
      const fakeFetch = remote.fetch()
      const refsCreated: unknown[] = []
      const transport = new GitHubTransport(cfg, async (url, init) => {
        if (init?.method === 'POST' && url.endsWith('/git/refs')) {
          refsCreated.push(JSON.parse(init.body as string))
        }
        return fakeFetch(url, init)
      })
      const local = await localWithPlace('Home')

      const outcome = await device(local, new GitHubCsvBackend(transport))()

      expect(outcome).toMatchObject({ decision: 'first-sync-upload', uploaded: true })
      const head = remote.headSha()!
      // The branch is made by creating its ref; no other ref is written.
      expect(refsCreated).toEqual([{ ref: 'refs/heads/money', sha: head }])
      expect(remote.requests.filter((r) => r.startsWith('PATCH '))).toEqual([])
      expect(remote.parentsOf(head)).toEqual([])
      expect(remote.pathsAtHead().sort()).toEqual(
        ['.gitattributes', 'README.md', ...APP_DATA_FILES].sort(),
      )
      expect(remote.blobAt('README.md')).toMatch(/Moneytracker/)
      expect(remote.blobAt('data/tags-0001.csv')).toContain('Home')
    })
  })

  it('getMetadata after first sync returns the uploaded metadata', async () => {
    const { backend } = setup()
    const local = await migratedDb()
    dbs.push(local)
    const hash = await backend.hashDatabase(local)
    await backend.getMetadata()
    await backend.tryUpload(local, META({ hash }), null)

    const m = await backend.getMetadata()
    expect(m).toMatchObject({ device: 'dev-A', hash, migrationVersion: CURRENT_SCHEMA })
  })

  it('downloadDatabase rebuilds a Database byte-identical to what was uploaded', async () => {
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
    const hash = await backend.hashDatabase(src)
    await backend.getMetadata()
    await backend.tryUpload(src, META({ hash }), null)

    const downloaded = await backend.downloadDatabase()
    dbs.push(downloaded)
    for (const t of SYNC_TABLES) {
      const a = await src.exec<Record<string, unknown>>(`SELECT * FROM ${t.name} ORDER BY ${t.pk}`)
      const b = await downloaded.exec<Record<string, unknown>>(
        `SELECT * FROM ${t.name} ORDER BY ${t.pk}`,
      )
      expect(b.length, t.name).toBe(a.length)
      for (let i = 0; i < a.length; i++) {
        expect(rowsEqual(a[i]!, b[i]!), `${t.name}[${i}]`).toBe(true)
      }
    }
  })

  it('hash in metadata.json matches hashDatabase(downloadedDb)', async () => {
    const { backend } = setup()
    const src = await migratedDb()
    dbs.push(src)
    await src.run(
      `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
       VALUES (?, 'location', 'A', '[]', ?, ?, ?)`,
      [newId(), CUTOFF, CUTOFF, CUTOFF],
    )
    const srcHash = await backend.hashDatabase(src)
    await backend.getMetadata()
    await backend.tryUpload(src, META({ hash: srcHash }), null)

    const downloaded = await backend.downloadDatabase()
    dbs.push(downloaded)
    expect(await backend.hashDatabase(downloaded)).toBe(srcHash)
  })

  it('tryUpload returns false when a foreign commit lands between getMetadata and tryUpload', async () => {
    const { backend, remote } = setup()
    // Bootstrap.
    const a = await migratedDb()
    dbs.push(a)
    await backend.getMetadata()
    await backend.tryUpload(a, META({ hash: await backend.hashDatabase(a) }), null)

    // First call reads current state, caches HEAD SHA.
    const expectedMeta = await backend.getMetadata()

    // Foreign device pushes between now and our upload.
    remote.injectForeignCommit([
      {
        path: 'metadata.json',
        content: '{"device":"foreigner","uploadedAtUtc":"x","hash":"x","migrationVersion":2}',
      },
      { path: 'foreign-only.txt', content: 'kept' },
    ])

    const b = await migratedDb()
    dbs.push(b)
    await b.run(
      `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
       VALUES (?, 'location', 'B', '[]', ?, ?, ?)`,
      [newId(), CUTOFF, CUTOFF, CUTOFF],
    )
    const ok = await backend.tryUpload(
      b,
      META({ hash: await backend.hashDatabase(b) }),
      expectedMeta,
    )
    expect(ok).toBe(false)

    // Retry path: re-read the remote, then the same upload succeeds on top of the foreign commit.
    const refreshed = await backend.getMetadata()
    expect(refreshed?.device).toBe('foreigner')
    const retried = await backend.tryUpload(
      b,
      META({ device: 'dev-B', hash: await backend.hashDatabase(b) }),
      refreshed,
    )
    expect(retried).toBe(true)
    expect(remote.blobAt('metadata.json')).toContain('"device":"dev-B"')
    // A file only the foreign commit wrote survives (built on its tree via base_tree).
    expect(remote.blobAt('foreign-only.txt')).toBe('kept')
  })

  it('tryUpload throws if called without a prior getMetadata (and remote exists)', async () => {
    const { backend } = setup()
    // Pre-seed the remote by doing a normal first upload.
    const a = await migratedDb()
    dbs.push(a)
    await backend.getMetadata()
    await backend.tryUpload(a, META({ hash: await backend.hashDatabase(a) }), null)

    // New backend instance, no prior getMetadata().
    const remote2 = remotes[0]!
    const fresh = new GitHubCsvBackend(
      remote2.transport({ repo: 'me/mt', branch: 'main', token: 't', path: '' }),
    )
    const meta = META({ hash: await fresh.hashDatabase(a) })
    await expect(fresh.tryUpload(a, meta, meta)).rejects.toThrow(/getMetadata/)
  })

  it('downloadDatabase reads the commit getMetadata saw, even after the branch moved', async () => {
    const { backend, remote } = setup()
    const src = await migratedDb()
    dbs.push(src)
    await src.run(
      `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
       VALUES (?, 'location', 'Home', '[]', ?, ?, ?)`,
      [newId(), CUTOFF, CUTOFF, CUTOFF],
    )
    await backend.getMetadata()
    await backend.tryUpload(src, META({ hash: await backend.hashDatabase(src) }), null)
    await backend.getMetadata()

    // A foreign commit empties tags and rewrites metadata after our getMetadata().
    const empty = await migratedDb()
    dbs.push(empty)
    const tags = SYNC_TABLES.find((t) => t.name === 'tags')!
    remote.injectForeignCommit([
      {
        path: 'data/tags-0001.csv',
        content: (await exportTableToCsvFiles(empty, tags))[0]!,
      },
      { path: 'metadata.json', content: JSON.stringify(META({ device: 'dev-X' })) },
    ])

    const downloaded = await backend.downloadDatabase()
    dbs.push(downloaded)
    const rows = await downloaded.exec<{ name: string }>('SELECT name FROM tags')
    expect(rows.map((r) => r.name)).toEqual(['Home'])
  })

  it('downloadDatabase throws without a prior getMetadata', async () => {
    const { backend, remote } = setup()
    const a = await migratedDb()
    dbs.push(a)
    await backend.getMetadata()
    await backend.tryUpload(a, META({ hash: await backend.hashDatabase(a) }), null)

    const fresh = new GitHubCsvBackend(
      remote.transport({ repo: 'me/mt', branch: 'main', token: 't', path: '' }),
    )
    await expect(fresh.downloadDatabase()).rejects.toThrow(/without prior getMetadata/)
  })

  it('preserves an unrelated file (README.md) when committing a sync', async () => {
    const { backend, remote } = setup()
    // Bootstrap (creates README, metadata, .gitattributes, all six CSVs).
    const a = await migratedDb()
    dbs.push(a)
    await backend.getMetadata()
    await backend.tryUpload(a, META({ hash: await backend.hashDatabase(a) }), null)
    const readmeAfter1 = remote.blobAt('README.md')

    // Second sync — should keep README intact via base_tree.
    await backend.getMetadata()
    await backend.tryUpload(
      a,
      META({ hash: await backend.hashDatabase(a) }),
      await backend.getMetadata(),
    )
    expect(remote.blobAt('README.md')).toBe(readmeAfter1)
  })

  describe('chunked layout', () => {
    async function uploadFrom(backend: GitHubCsvBackend, db: Database) {
      await backend.getMetadata()
      await backend.tryUpload(db, META({ hash: await backend.hashDatabase(db) }), null)
      await backend.getMetadata()
    }

    it('writes data/<table>-0001.csv for every table, header-only when empty', async () => {
      const { backend, remote } = setup()
      const a = await migratedDb()
      dbs.push(a)
      await uploadFrom(backend, a)
      for (const t of SYNC_TABLES) {
        expect(remote.blobAt(`data/${t.name}-0001.csv`), t.name).toMatch(/\n$/)
        expect(remote.blobAt(`data/${t.name}.csv`), t.name).toBeNull()
      }
      expect(remote.blobAt('data/tags-0001.csv')!.trim().split('\n')).toHaveLength(1)
    })

    it('numbers files past -0003: four rows at one row per file give -0001..-0004', async () => {
      const { backend, remote } = setup({ rowsPerFileForTest: 1 })
      const a = await migratedDb()
      dbs.push(a)
      await seedTags(a, 4)
      await uploadFrom(backend, a)
      for (const n of ['0001', '0002', '0003', '0004']) {
        expect(remote.blobAt(`data/tags-${n}.csv`), n).not.toBeNull()
      }
      expect(remote.blobAt('data/tags-0005.csv')).toBeNull()
      const downloaded = await backend.downloadDatabase()
      dbs.push(downloaded)
      expect(await backend.hashDatabase(downloaded)).toBe(await backend.hashDatabase(a))
    })

    it('a 2001-row table uploads as three files and downloads identically', async () => {
      const { backend, remote } = setup()
      const a = await migratedDb()
      dbs.push(a)
      await seedTags(a, 2001)
      await uploadFrom(backend, a)
      for (const n of ['0001', '0002', '0003']) {
        expect(remote.blobAt(`data/tags-${n}.csv`), n).not.toBeNull()
      }
      expect(remote.blobAt('data/tags-0004.csv')).toBeNull()
      const downloaded = await backend.downloadDatabase()
      dbs.push(downloaded)
      expect(await backend.hashDatabase(downloaded)).toBe(await backend.hashDatabase(a))
    })

    it('a later upload sends only metadata.json and the files whose content changed', async () => {
      const { backend, remote } = setup()
      const a = await migratedDb()
      dbs.push(a)
      await seedTags(a, 2001)
      await uploadFrom(backend, a) // leaves the snapshot on the uploaded commit
      await a.run(
        `INSERT INTO account_groupings (id, name, colour, icon, created_at_utc, updated_at_utc)
         VALUES (?, 'New', '#000', '{"kind":"set","set":"pi","name":"x"}', ?, ?)`,
        [newId(), CUTOFF, CUTOFF],
      )

      const postsBefore = remote.blobPosts
      const meta = META({ uploadedAtUtc: '2026-05-29T10:00:00.000Z' })
      expect(
        await backend.tryUpload(a, { ...meta, hash: await backend.hashDatabase(a) }, META()),
      ).toBe(true)
      // metadata.json + data/account_groupings-0001.csv; the three tags files are unchanged.
      expect(remote.blobPosts - postsBefore).toBe(2)

      await backend.getMetadata()
      const downloaded = await backend.downloadDatabase()
      dbs.push(downloaded)
      expect(await backend.hashDatabase(downloaded)).toBe(await backend.hashDatabase(a))
    })

    it('download throws naming the missing file when numbering has a gap', async () => {
      const { backend, remote } = setup()
      const a = await migratedDb()
      dbs.push(a)
      await seedTags(a, 2001)
      await uploadFrom(backend, a)
      remote.removePath('data/tags-0002.csv')
      await backend.getMetadata()
      await expect(backend.downloadDatabase()).rejects.toThrow(/missing data\/tags-0002\.csv/)
    })

    it('download ignores an old-layout data/<table>.csv', async () => {
      const { backend, remote } = setup()
      const a = await migratedDb()
      dbs.push(a)
      await uploadFrom(backend, a)
      const tags = SYNC_TABLES.find((t) => t.name === 'tags')!
      const withTag = await migratedDb()
      dbs.push(withTag)
      await withTag.run(
        `INSERT INTO tags (id, kind, name, colour, icon, moved_at_utc, created_at_utc, updated_at_utc)
         VALUES ('old000000001', 'tag', 'old', '#00ff00', '{"kind":"set","set":"pi","name":"tag"}', ?, ?, ?)`,
        [CUTOFF, CUTOFF, CUTOFF],
      )
      remote.injectForeignCommit([
        { path: 'data/tags.csv', content: (await exportTableToCsvFiles(withTag, tags))[0]! },
      ])
      await backend.getMetadata()
      const downloaded = await backend.downloadDatabase()
      dbs.push(downloaded)
      expect(await downloaded.exec('SELECT id FROM tags')).toEqual([])
    })
  })
  it('downloads a remote written before a later migration, which then migrates and merges', async () => {
    // A remote the last device wrote on the app one migration back: the tags CSV has no
    // `is_income` column (migration 007) and the metadata says schema 6.
    const { backend, remote } = setup()
    const src = await migratedDb()
    dbs.push(src)
    const tagId = newId()
    await src.run(
      `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
       VALUES (?, 'category', 'Food', '[]', ?, ?, ?)`,
      [tagId, CUTOFF, CUTOFF, CUTOFF],
    )
    const tags = SYNC_TABLES.find((t) => t.name === 'tags')!
    const [current] = await exportTableToCsvFiles(src, tags)
    const [header, ...rows] = current!.trimEnd().split('\n')
    const keep = header!.split(',').map((name) => name !== 'is_income')
    const without = (line: string) =>
      line
        .split(',')
        .filter((_, i) => keep[i])
        .join(',')
    expect(header).toContain('is_income')
    remote.injectForeignCommit([
      {
        path: 'metadata.json',
        content: JSON.stringify(META({ migrationVersion: 6, hash: 'sha256:x' })) + '\n',
      },
      { path: 'data/tags-0001.csv', content: [header!, ...rows].map(without).join('\n') + '\n' },
      ...(await Promise.all(
        SYNC_TABLES.filter((t) => t.name !== 'tags').map(async (t) => {
          const cols = (await exportTableToCsvFiles(src, t))[0]!
          return { path: `data/${t.name}-0001.csv`, content: cols }
        }),
      )),
    ])

    await backend.getMetadata()
    const downloaded = await backend.downloadDatabase()
    dbs.push(downloaded)
    const columns = (await downloaded.exec<{ name: string }>('PRAGMA table_info(tags)')).map(
      (c) => c.name,
    )
    expect(columns).not.toContain('is_income')

    await runMigrations(downloaded, ALL_MIGRATIONS)
    const local = await migratedDb()
    dbs.push(local)
    await mergeDatabases(local, downloaded, cutoffDetector(CUTOFF))
    const merged = await readRows(local, 'tags')
    expect(merged.map((r) => [r.id, r.name, r.is_income])).toEqual([[tagId, 'Food', null]])
  })

  it('downloads a remote written before migration 008', async () => {
    // A remote the last device wrote on the app before the budget tables: the
    // metadata says schema 7, and there is no budget CSV file at all.
    const { backend, remote } = setup()
    const src = await migratedDb()
    dbs.push(src)
    const tagId = newId()
    await src.run(
      `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
       VALUES (?, 'category', 'Food', '[]', ?, ?, ?)`,
      [tagId, CUTOFF, CUTOFF, CUTOFF],
    )
    // Nor the balance corrections and the import's tables, which came later still (009, 010).
    const older = SYNC_TABLES.filter(
      (t) =>
        !t.name.startsWith('budget') &&
        t.name !== 'balance_corrections' &&
        t.name !== 'synced_settings' &&
        !t.name.startsWith('import_'),
    )
    expect(older).toHaveLength(10)
    remote.injectForeignCommit([
      {
        path: 'metadata.json',
        content: JSON.stringify(META({ migrationVersion: 7, hash: 'sha256:x' })) + '\n',
      },
      ...(await Promise.all(
        older.map(async (t) => ({
          path: `data/${t.name}-0001.csv`,
          content: (await exportTableToCsvFiles(src, t))[0]!,
        })),
      )),
    ])

    await backend.getMetadata()
    const downloaded = await backend.downloadDatabase()
    dbs.push(downloaded)
    expect(
      await downloaded.exec(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'budgets'",
      ),
    ).toEqual([])

    await runMigrations(downloaded, ALL_MIGRATIONS)
    const local = await migratedDb()
    dbs.push(local)
    await mergeDatabases(local, downloaded, cutoffDetector(CUTOFF))
    const merged = await readRows(local, 'tags')
    expect(merged.map((r) => [r.id, r.name])).toEqual([[tagId, 'Food']])
  })

  it('downloads a remote written before migration 009, and merges a local correction', async () => {
    // A remote from the app before balance corrections: schema 8, no corrections file
    // (nor files for the import's tables, migration 010).
    const { backend, remote } = setup()
    const src = await migratedDb()
    dbs.push(src)
    const older = SYNC_TABLES.filter(
      (t) =>
        t.name !== 'balance_corrections' &&
        t.name !== 'synced_settings' &&
        !t.name.startsWith('import_'),
    )
    remote.injectForeignCommit([
      {
        path: 'metadata.json',
        content: JSON.stringify(META({ migrationVersion: 8, hash: 'sha256:x' })) + '\n',
      },
      ...(await Promise.all(
        older.map(async (t) => ({
          path: `data/${t.name}-0001.csv`,
          content: (await exportTableToCsvFiles(src, t))[0]!,
        })),
      )),
    ])

    await backend.getMetadata()
    const downloaded = await backend.downloadDatabase()
    dbs.push(downloaded)
    expect(
      await downloaded.exec(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'balance_corrections'",
      ),
    ).toEqual([])

    await runMigrations(downloaded, ALL_MIGRATIONS)
    const local = await migratedDb()
    dbs.push(local)
    await local.run(
      `INSERT INTO accounts (id, name, balance_currency, balance_value, balance_scale, tags, colour, icon,
         created_at_utc, updated_at_utc)
       VALUES ('cash00000001', 'Cash', 'EUR', 0, 2, '[]', '#000000',
         '{"kind":"set","set":"pi","name":"wallet"}', ?, ?)`,
      [LATER, LATER],
    )
    await local.run(
      `INSERT INTO balance_corrections (id, account_id, balance_value, balance_scale,
         balance_currency, corrected_at_local, corrected_at_zone, created_at_utc, updated_at_utc)
       VALUES (?, 'cash00000001', 12379, 2, 'EUR', '2026-11-29T11:00:00.000+01:00',
         'Europe/Berlin', ?, ?)`,
      [newId(), LATER, LATER],
    )
    await mergeDatabases(local, downloaded, cutoffDetector(CUTOFF))
    // The local correction stays, and the merge's rebuild sets the balance to it.
    expect((await readRows(local, 'balance_corrections')).map((r) => r.balance_value)).toEqual([
      12379,
    ])
    expect((await readRows(local, 'accounts')).map((r) => r.balance_value)).toEqual([12379])
  })

  it('downloads a remote written before migration 010', async () => {
    // A remote from the app before the import: schema 9, no file for import lines or rules.
    // Its files come from this code, so they have the two columns 002 gained in place: a
    // remote written before that edit is reset, not read.
    const { backend, remote } = setup()
    const src = await migratedDb()
    dbs.push(src)
    const tagId = newId()
    await src.run(
      `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
       VALUES (?, 'category', 'Food', '[]', ?, ?, ?)`,
      [tagId, CUTOFF, CUTOFF, CUTOFF],
    )
    const older = SYNC_TABLES.filter(
      (t) => t.name !== 'synced_settings' && !t.name.startsWith('import_'),
    )
    expect(older).toHaveLength(17)
    remote.injectForeignCommit([
      {
        path: 'metadata.json',
        content: JSON.stringify(META({ migrationVersion: 9, hash: 'sha256:x' })) + '\n',
      },
      ...(await Promise.all(
        older.map(async (t) => ({
          path: `data/${t.name}-0001.csv`,
          content: (await exportTableToCsvFiles(src, t))[0]!,
        })),
      )),
    ])

    await backend.getMetadata()
    const downloaded = await backend.downloadDatabase()
    dbs.push(downloaded)
    expect(
      await downloaded.exec(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'import%'",
      ),
    ).toEqual([])

    await runMigrations(downloaded, ALL_MIGRATIONS)
    expect(
      await downloaded.exec(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'import_lines'",
      ),
    ).toEqual([{ name: 'import_lines' }])
    const local = await migratedDb()
    dbs.push(local)
    await mergeDatabases(local, downloaded, cutoffDetector(CUTOFF))
    const merged = await readRows(local, 'tags')
    expect(merged.map((r) => [r.id, r.name])).toEqual([[tagId, 'Food']])
  })

  it('TZ-16.1 downloads a remote written before migration 011 and keeps the local home zone', async () => {
    // A remote from the app before synced settings: schema 10, no file for the table.
    const { backend, remote } = setup()
    const src = await migratedDb()
    dbs.push(src)
    const older = SYNC_TABLES.filter((t) => t.name !== 'synced_settings')
    remote.injectForeignCommit([
      {
        path: 'metadata.json',
        content: JSON.stringify(META({ migrationVersion: 10, hash: 'sha256:x' })) + '\n',
      },
      ...(await Promise.all(
        older.map(async (t) => ({
          path: `data/${t.name}-0001.csv`,
          content: (await exportTableToCsvFiles(src, t))[0]!,
        })),
      )),
    ])

    await backend.getMetadata()
    const downloaded = await backend.downloadDatabase()
    dbs.push(downloaded)
    expect(
      await downloaded.exec(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'synced_settings'",
      ),
    ).toEqual([])

    await runMigrations(downloaded, ALL_MIGRATIONS)
    const local = await migratedDb()
    dbs.push(local)
    await new SyncedSettingsRepository(local).set(HOME_ZONE, 'Asia/Tbilisi')
    await mergeDatabases(local, downloaded, cutoffDetector(CUTOFF))
    expect(await new SyncedSettingsRepository(local).get(HOME_ZONE)).toEqual({
      value: 'Asia/Tbilisi',
      seeded: false,
    })
  })

  it("TZ-16.1 TZ-16.5 round-trips synced settings through the CSV files, a seed's epoch stamps included", async () => {
    const { backend, remote } = setup()
    const local = await migratedDb()
    dbs.push(local)
    const repo = new SyncedSettingsRepository(local)
    await repo.seed(HOME_ZONE, 'Europe/Berlin')
    const before = await readRows(local, 'synced_settings')
    expect(before).toHaveLength(1)
    expect(before[0]).toMatchObject({ created_at_utc: EPOCH_UTC, updated_at_utc: EPOCH_UTC })

    const hash = await backend.hashDatabase(local)
    await backend.getMetadata()
    expect(await backend.tryUpload(local, META({ hash }), null)).toBe(true)
    expect(remote.blobAt('data/synced_settings-0001.csv')).toContain('time.homeZone')

    const other = new GitHubCsvBackend(
      remote.transport({ repo: 'me/mt', branch: 'main', token: 't', path: '' }),
    )
    await other.getMetadata()
    const downloaded = await other.downloadDatabase()
    dbs.push(downloaded)
    const after = await readRows(downloaded, 'synced_settings')
    expect(rowsEqual(after[0]!, before[0]!)).toBe(true)
    expect(after[0]).toEqual(before[0])
    expect(await new SyncedSettingsRepository(downloaded).get(HOME_ZONE)).toEqual({
      value: 'Europe/Berlin',
      seeded: true,
    })
  })

  describe('SYNC-03.10 a repository that holds data files but no metadata.json', () => {
    const cfg = { repo: 'me/mt', branch: 'main', token: 't', path: '' }
    const MISSING_METADATA =
      "The GitHub repository holds data files (data/*.csv) but no metadata.json, so the app can neither merge them nor write over them. Restore metadata.json from the repository's history on GitHub, or point Settings → GitHub at another branch or a new repository with a README, then sync again."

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

    /** The phone's first upload on top of a README, then metadata.json deleted on GitHub: its data/ files stay. */
    async function remoteWithoutMetadata(): Promise<FakeGitHubRemote> {
      const remote = new FakeGitHubRemote({ empty: true })
      remote.injectForeignCommit([{ path: 'README.md', content: '# budget-data\n' }])
      const phone = await deviceWith('Phone place')
      const phoneBackend = new GitHubCsvBackend(remote.transport(cfg))
      await phoneBackend.getMetadata()
      const hash = await phoneBackend.hashDatabase(phone)
      expect(await phoneBackend.tryUpload(phone, META({ device: 'Phone', hash }), null)).toBe(true)
      remote.removePath('metadata.json')
      expect(remote.blobAt('data/tags-0001.csv')).toContain('Phone place')
      return remote
    }

    /** What `remote` was asked since `from` that is not a read. */
    const writesSince = (remote: FakeGitHubRemote, from: number) =>
      remote.requests.slice(from).filter((r) => !r.startsWith('GET '))

    it('SYNC-03.10 Sync now stops with the way out, and neither merges nor writes over the remote', async () => {
      const remote = await remoteWithoutMetadata()
      const head = remote.headSha()
      const phoneFiles = SYNC_TABLES.map((t) => remote.blobAt(`data/${t.name}-0001.csv`))
      const from = remote.requests.length
      const laptop = await deviceWith('Laptop place')
      const before = (await readSyncedRows(laptop)).databaseHash
      const saved: RemoteState[] = []
      let seeds = 0
      const deps: SyncDeps = {
        backend: new GitHubCsvBackend(remote.transport(cfg)),
        deviceName: 'Office laptop',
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

      const err: unknown = await runSync(laptop, deps).catch((e: unknown) => e)

      // Nothing was sent: the phone's files are on GitHub as they were, metadata.json still missing.
      expect(writesSince(remote, from)).toEqual([])
      expect(remote.headSha()).toBe(head)
      expect(SYNC_TABLES.map((t) => remote.blobAt(`data/${t.name}-0001.csv`))).toEqual(phoneFiles)
      expect(remote.blobAt('data/tags-0001.csv')).toContain('Phone place')
      expect(remote.blobAt('data/tags-0001.csv')).not.toContain('Laptop place')
      expect(remote.blobAt('metadata.json')).toBeNull()
      // The sync failed with the way out, shown as Settings' sync error.
      expect(err).toBeInstanceOf(GitHubMissingMetadataError)
      expect((err as Error).message).toBe(MISSING_METADATA)
      // Nothing written on the laptop either: no seed, nothing recorded as agreed, its rows as they were.
      expect(seeds).toBe(0)
      expect(saved).toEqual([])
      expect(await readSyncBaseInfo(laptop)).toBeNull()
      expect((await readSyncedRows(laptop)).databaseHash).toBe(before)
    })

    it('SYNC-03.10 an upload after that refusal writes nothing either', async () => {
      const remote = await remoteWithoutMetadata()
      const head = remote.headSha()
      const from = remote.requests.length
      const laptop = await deviceWith('Laptop place')
      const backend = new GitHubCsvBackend(remote.transport(cfg))

      await expect(backend.getMetadata()).rejects.toThrow(MISSING_METADATA)
      const hash = await backend.hashDatabase(laptop)
      await expect(
        backend.tryUpload(laptop, META({ device: 'Office laptop', hash }), null),
      ).rejects.toThrow(MISSING_METADATA)

      expect(writesSince(remote, from)).toEqual([])
      expect(remote.headSha()).toBe(head)
      expect(remote.blobAt('data/tags-0001.csv')).toContain('Phone place')
    })

    it('SYNC-03.10 any CSV file in data/ counts, an old-layout data/<table>.csv too', async () => {
      const remote = new FakeGitHubRemote({ empty: true })
      remote.injectForeignCommit([
        { path: 'README.md', content: '# budget-data\n' },
        { path: 'data/tags.csv', content: 'id,kind,name\n' },
      ])
      const from = remote.requests.length
      const backend = new GitHubCsvBackend(remote.transport(cfg))

      await expect(backend.getMetadata()).rejects.toThrow(MISSING_METADATA)
      expect(writesSince(remote, from)).toEqual([])
    })
  })
})
