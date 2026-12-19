import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database } from '../../db/Database'
import { FakeSyncBackend } from './fakes'
import { newMigratedDb, seedTag } from './helpers'
import { readSchemaVersion } from '../schemaVersion'
import type { SyncBackend } from '../SyncBackend'
// Loaded with the file, before any reset: it shares the hash cache with the fake backend.
import { runOneSync } from '../syncRunner'

// One sync at a time across tabs when the app syncs on its own (SYNC-13.7): every tab is a script
// of its own, with its own in-tab flag, and only the browser's Web Lock is shared. Two tabs are
// two copies of the runner's modules (`vi.resetModules`) over one database, as two tabs share one
// IndexedDB database, and one fake lock manager.

vi.mock('../../syncRefresh', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../syncRefresh')>()),
  announceMerge: vi.fn(),
}))

/** Lets every queued promise and short timer run: a sync that could start has started by then. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

type Runner = typeof import('../syncRunner')
type Status = typeof import('../syncStatus')

/** A tab: its own copy of the runner and of the state it keeps. */
async function openTab(): Promise<{ runner: Runner; status: Status }> {
  vi.resetModules()
  return { runner: await import('../syncRunner'), status: await import('../syncStatus') }
}

/** navigator.locks as one browser keeps them for all its tabs: exclusive, queued in request order. */
function queuedLocks() {
  const events: string[] = []
  let held = false
  const queue: (() => void)[] = []
  const manager = {
    async request(
      name: string,
      ...rest: [LockOptions, (lock: Lock | null) => Promise<unknown>] | [(lock: Lock | null) => Promise<unknown>]
    ): Promise<unknown> {
      const [options, callback] = rest.length === 2 ? rest : [{} as LockOptions, rest[0]]
      if (held) {
        if (options.ifAvailable) return callback(null)
        await new Promise<void>((resolve) => queue.push(resolve))
      }
      held = true
      events.push('acquired')
      try {
        return await callback({ name, mode: 'exclusive' } as Lock)
      } finally {
        events.push('released')
        held = false
        queue.shift()?.()
      }
    },
  }
  return { manager, events }
}

describe('two tabs syncing on their own (SYNC-13.7)', () => {
  let db: Database
  let backend: FakeSyncBackend

  beforeEach(async () => {
    localStorage.clear()
    db = await newMigratedDb()
    backend = new FakeSyncBackend()
  })

  afterEach(async () => {
    delete (navigator as { locks?: unknown }).locks
    await db.close()
    await backend.close()
  })

  /** The backend, with each sync's span (its reading of the remote to its end) recorded. */
  function watchedBackend(log: string[], gate?: Promise<void>): SyncBackend {
    return {
      remoteId: backend.remoteId,
      getMetadata: async () => {
        log.push('read remote')
        await gate
        return backend.getMetadata()
      },
      downloadDatabase: () => backend.downloadDatabase(),
      hashDatabase: (d) => backend.hashDatabase(d),
      tryUpload: async (local, meta, expected) => {
        log.push('upload')
        return backend.tryUpload(local, meta, expected)
      },
    }
  }

  it('SYNC-13.7 two tabs syncing on their own at once run one after the other, never together, and neither says another tab is syncing', async () => {
    const locks = queuedLocks()
    Object.defineProperty(navigator, 'locks', { configurable: true, value: locks.manager })
    const tabA = await openTab()
    const tabB = await openTab()
    expect(tabA.status.syncing).not.toBe(tabB.status.syncing) // each tab's own flag
    const log: string[] = []
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const slow = watchedBackend(log, gate)

    const a = tabA.runner.runOneSync({ db, backend: slow }, { wait: true })
    const b = tabB.runner.runOneSync({ db, backend: slow }, { wait: true })
    await vi.waitFor(() => expect(log).toEqual(['read remote']))
    await settle()
    expect(log).toEqual(['read remote']) // B has not begun
    expect(tabA.status.syncing.value).toBe(true)
    expect(tabB.status.syncing.value).toBe(false) // waiting for the lock, not syncing

    release()
    const [ra, rb] = await Promise.all([a, b])

    // A uploads first; B then finds the remote equal to this database and uploads nothing.
    expect(log).toEqual(['read remote', 'upload', 'read remote'])
    expect(locks.events).toEqual(['acquired', 'released', 'acquired', 'released'])
    expect(ra.kind === 'synced' && ra.outcome.decision).toBe('first-sync-upload')
    expect(rb.kind === 'synced' && rb.outcome.decision).toBe('none')
  })

  it('SYNC-13.7 Sync now in a tab while another tab syncs on its own still says another tab is syncing', async () => {
    const locks = queuedLocks()
    Object.defineProperty(navigator, 'locks', { configurable: true, value: locks.manager })
    const tabA = await openTab()
    const tabB = await openTab()
    const log: string[] = []
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))

    const auto = tabA.runner.runOneSync({ db, backend: watchedBackend(log, gate) }, { wait: true })
    await vi.waitFor(() => expect(log).toEqual(['read remote']))
    const pressed = await tabB.runner.runOneSync({ db, backend: watchedBackend(log) })

    expect(pressed).toEqual({ kind: 'another-tab' })
    release()
    await auto
    expect(log).toEqual(['read remote', 'upload'])
  })

  it('SYNC-13.8 an automatic sync asked for during Sync now in the same tab runs right after it', async () => {
    const locks = queuedLocks()
    Object.defineProperty(navigator, 'locks', { configurable: true, value: locks.manager })
    const tab = await openTab()
    const log: string[] = []
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))

    const pressed = tab.runner.runOneSync({ db, backend: watchedBackend(log, gate) })
    await vi.waitFor(() => expect(log).toEqual(['read remote']))
    const auto = tab.runner.runOneSync({ db, backend: watchedBackend(log) }, { wait: true })
    await settle()
    expect(log).toEqual(['read remote'])

    release()
    const [rp, ra] = await Promise.all([pressed, auto])
    expect(log).toEqual(['read remote', 'upload', 'read remote'])
    expect(rp.kind).toBe('synced')
    expect(ra.kind).toBe('synced')
  })

  it('SYNC-13.8 without Web Locks, an automatic sync waits for the running one of its tab', async () => {
    expect('locks' in navigator).toBe(false)
    const tab = await openTab()
    const log: string[] = []
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))

    const first = tab.runner.runOneSync({ db, backend: watchedBackend(log, gate) }, { wait: true })
    await vi.waitFor(() => expect(log).toEqual(['read remote']))
    const second = tab.runner.runOneSync({ db, backend: watchedBackend(log) }, { wait: true })
    await settle()
    expect(log).toEqual(['read remote'])

    release()
    await Promise.all([first, second])
    expect(log).toEqual(['read remote', 'upload', 'read remote'])
  })
})

describe('reading the stores again after an automatic sync (SYNC-13.13)', () => {
  it('SYNC-13.13 an automatic sync reads the stores again only when it merged rows in; Sync now after every sync', async () => {
    localStorage.clear()
    const tab = await openTab()
    const db = await newMigratedDb()
    const backend = new FakeSyncBackend()
    const afterSync = vi.fn(async () => {})

    const first = await tab.runner.runOneSync(
      { db, backend, afterSync, afterMergeOnly: true },
      { wait: true },
    )
    expect(first.kind === 'synced' && first.outcome.decision).toBe('first-sync-upload')
    expect(afterSync).not.toHaveBeenCalled() // an upload changes nothing here
    await tab.runner.runOneSync({ db, backend, afterSync, afterMergeOnly: true }, { wait: true })
    expect(afterSync).not.toHaveBeenCalled() // nothing to do

    // Another device uploads a tag: the next automatic sync merges it, and reads again.
    const remote = await newMigratedDb()
    const at = '2026-12-02T09:00:00.000Z'
    await seedTag(remote, { id: 'tag000000001', name: 'Corner bakery', created: at, updated: at })
    await backend.setRemote(remote, {
      device: 'Phone',
      uploadedAtUtc: at,
      hash: await backend.hashDatabase(remote),
      migrationVersion: await readSchemaVersion(remote),
    })
    const merged = await tab.runner.runOneSync(
      { db, backend, afterSync, afterMergeOnly: true },
      { wait: true },
    )
    expect(merged.kind === 'synced' && merged.outcome.decision).toBe('merge')
    expect(afterSync).toHaveBeenCalledOnce()

    // Sync now keeps reading again after a sync that only uploads (SYNC-03.8).
    await seedTag(db, { id: 'tag000000002', name: 'Night market', created: at, updated: at })
    await tab.runner.runOneSync({ db, backend, afterSync })
    expect(afterSync).toHaveBeenCalledTimes(2)
    await db.close()
    await backend.close()
  })
})

describe("another tab's writes (SYNC-13.14)", () => {
  it("SYNC-13.14 a change another tab wrote is uploaded by this tab's sync, though this tab's cached hash never saw it", async () => {
    localStorage.clear()
    const tab = { runner: { runOneSync } }
    const db = await newMigratedDb()
    const backend = new FakeSyncBackend()
    await tab.runner.runOneSync({ db, backend }, { wait: true }) // the first upload
    const none = await tab.runner.runOneSync({ db, backend }, { wait: true })
    expect(none.kind === 'synced' && none.outcome.decision).toBe('none') // the hash is cached now

    // The other tab writes through its own connection: this connection counts no write.
    const writes = db.mutationCounter
    await db.exec(
      `INSERT INTO tags (id, kind, name, moved_at_utc, created_at_utc, updated_at_utc)
       VALUES ('tag000000002', 'category', 'Groceries', ?, ?, ?)`,
      ['2026-12-01T09:00:00.000Z', '2026-12-01T09:00:00.000Z', '2026-12-01T09:00:00.000Z'],
    )
    expect(db.mutationCounter).toBe(writes)

    const result = await tab.runner.runOneSync({ db, backend }, { wait: true })

    expect(result.kind === 'synced' && result.outcome.decision).toBe('upload-local')
    expect(backend.peekMeta()?.hash).toBe(await backend.hashDatabase(db))
    await db.close()
    await backend.close()
  })
})
