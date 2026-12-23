import { describe, expect, it, vi } from 'vitest'
import { Database } from '../Database'

// The databases kept in IndexedDB (the app's and the import's staging database) go through the
// vendored IDBBatchAtomicVFS, which needs IndexedDB; Node has none, so an in-memory VFS stands in.
vi.mock('../vfs/IDBBatchAtomicVFS.js', async () => {
  const { MemoryAsyncVFS } = await import(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    'wa-sqlite/src/examples/MemoryAsyncVFS.js' as any
  )
  class IDBBatchAtomicVFS extends MemoryAsyncVFS {
    constructor(idbDatabaseName = 'wa-sqlite') {
      super()
      this.name = idbDatabaseName
    }
  }
  return { IDBBatchAtomicVFS }
})

const cacheSize = async (db: Database) =>
  Number(Object.values((await db.exec('PRAGMA cache_size'))[0]!)[0])

describe('the page cache of a database', () => {
  // MTKR-388: a first sync's merge that fits in the cache commits as one atomic IndexedDB write,
  // with no rollback journal.
  it('caches up to 64 MiB of pages for a database kept in IndexedDB, the app’s and the staging one', async () => {
    const app = new Database()
    const staging = new Database()
    await app.init({ filePath: 'app.db', persist: true })
    await staging.init({ filePath: 'staging.db', persist: true, idbName: 'moneytracker-import' })
    try {
      expect(await cacheSize(app)).toBe(-65536) // KiB, negative: a size, not a page count
      expect(await cacheSize(staging)).toBe(-65536)
    } finally {
      await app.close()
      await staging.close()
    }
  })

  it('keeps SQLite’s default for an in-memory database, which never spills to a journal', async () => {
    const memory = new Database()
    await memory.init()
    try {
      expect(await cacheSize(memory)).toBe(-2000)
    } finally {
      await memory.close()
    }
  })
})
