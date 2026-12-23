// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import * as SQLite from 'wa-sqlite'

// The vendored VFS's size bookkeeping (MTKR-388), driven through its own xOpen, xWrite, xRead and
// xFileSize. Node has no IndexedDB, so IDBContext (the VFS's one door to it) is replaced by an
// in-memory `blocks` store that keeps records in IndexedDB's key order and copies every value on
// put and get, as IndexedDB's structured clone does: upstream puts the live block 0 object, and a
// store that kept the reference would see the newest size whatever the VFS stored.
const idb = vi.hoisted(() => {
  type Key = unknown[]
  interface Range {
    lower: Key
    upper: Key
    lowerOpen: boolean
    upperOpen: boolean
  }
  // IndexedDB orders numbers before strings before arrays (no dates or binaries here).
  const rank = (v: unknown) => (Array.isArray(v) ? 3 : typeof v === 'string' ? 2 : 1)
  const compare = (a: unknown, b: unknown): number => {
    if (rank(a) !== rank(b)) return rank(a) - rank(b)
    if (Array.isArray(a) && Array.isArray(b)) {
      for (let i = 0; i < Math.min(a.length, b.length); i++) {
        const c = compare(a[i], b[i])
        if (c !== 0) return c
      }
      return a.length - b.length
    }
    return (a as number) < (b as number) ? -1 : (a as number) > (b as number) ? 1 : 0
  }
  const isRange = (q: unknown): q is Range => typeof q === 'object' && q !== null && 'lower' in q
  const matches = (key: Key, q: unknown) => {
    if (!isRange(q)) return compare(key, q) === 0
    const lo = compare(key, q.lower)
    const hi = compare(key, q.upper)
    return (q.lowerOpen ? lo > 0 : lo >= 0) && (q.upperOpen ? hi < 0 : hi <= 0)
  }
  const records: { key: Key; value: { path: string; offset: number; version: number } }[] = []
  // A put copies its value at once, as IndexedDB does, and succeeds on a later task.
  let pendingPuts = 0
  const runsWithAPutPending: string[] = []
  const blocks = {
    get: async (q: unknown) => {
      const found = records.find((r) => matches(r.key, q))
      return found ? structuredClone(found.value) : undefined
    },
    getKey: async (q: unknown) => records.find((r) => matches(r.key, q))?.key,
    put: (value: { path: string; offset: number; version: number }) => {
      const key = [value.path, value.offset, value.version]
      const at = records.findIndex((r) => compare(r.key, key) === 0)
      if (at >= 0) records.splice(at, 1)
      records.push({ key, value: structuredClone(value) })
      records.sort((x, y) => compare(x.key, y.key))
      pendingPuts++
      return new Promise<void>((resolve) =>
        setTimeout(() => {
          pendingPuts--
          resolve()
        }, 0),
      )
    },
    delete: async (q: unknown) => {
      for (let i = records.length - 1; i >= 0; i--) if (matches(records[i]!.key, q)) records.splice(i, 1)
    },
  }
  // Like the real IDBContext, runs one function at a time, each after the ones before it, and
  // awaits what the function returns (`return await f(stores)`) before the next one starts. A
  // run that starts while a put is still pending means a function did not return its puts'
  // promise: upstream's write did, and a version that did not raced IDBContext's bookkeeping of
  // its transactions ("disk I/O error" in the browser).
  class IDBContext {
    #chain: Promise<unknown> = Promise.resolve()
    run(mode: string, f: (stores: { blocks: typeof blocks }) => unknown) {
      const result = this.#chain.then(async () => {
        if (pendingPuts > 0) runsWithAPutPending.push(`a ${mode} run`)
        return await f({ blocks })
      })
      this.#chain = result.then(
        () => {},
        () => {},
      )
      return result
    }
    async sync() {
      await this.#chain
    }
    async close() {
      await this.#chain
    }
  }
  const bound = (lower: Key, upper: Key, lowerOpen = false, upperOpen = false): Range => ({
    lower,
    upper,
    lowerOpen,
    upperOpen,
  })
  return { records, IDBContext, bound, runsWithAPutPending }
})
vi.mock('../IDBContext.js', () => ({ IDBContext: idb.IDBContext }))

const { IDBBatchAtomicVFS } = await import('../IDBBatchAtomicVFS.js')

const JOURNAL = '/moneytracker.db-journal'
const HEADER = 512 // a rollback journal's header, padded to the VFS's sector size
const RECORD = 4 + 4096 + 4 // one journaled page: page number, the page, checksum

/** `length` bytes, each `fill`: different per record, so a record read back can be told apart. */
const bytes = (length: number, fill: number) => new Uint8Array(length).fill(fill)

/** Waits until every IndexedDB run the VFS queued so far is done: the runs go one after another. */
async function settled(vfs: InstanceType<typeof IDBBatchAtomicVFS>): Promise<void> {
  await vfs.xAccess(JOURNAL, SQLite.SQLITE_ACCESS_EXISTS, new DataView(new ArrayBuffer(4)))
}

describe('the vendored IDBBatchAtomicVFS: a file’s size', () => {
  beforeAll(() => {
    // The VFS opens its IndexedDB database in its constructor; the store above stands in for it.
    vi.stubGlobal('indexedDB', { open: () => ({ addEventListener: () => {} }) })
    vi.stubGlobal('IDBKeyRange', { bound: idb.bound })
  })
  afterAll(() => {
    vi.unstubAllGlobals()
  })

  it('SYNC-15.1 a rollback journal appended to, with no sync and no close, opens again at its whole size', async () => {
    const flags =
      SQLite.SQLITE_OPEN_CREATE | SQLite.SQLITE_OPEN_READWRITE | SQLite.SQLITE_OPEN_MAIN_JOURNAL
    const out = new DataView(new ArrayBuffer(4))
    const tab = new IDBBatchAtomicVFS('moneytracker')
    expect(await tab.xOpen(JOURNAL, 1, flags, out)).toBe(SQLite.SQLITE_OK)

    // A transaction that outgrew the page cache: SQLite writes the journal's header once, at
    // offset 0, then appends one record per page before it overwrites that page in the database.
    // With SAFE_APPEND and SEQUENTIAL it never syncs the journal and never rewrites offset 0.
    expect(await tab.xWrite(1, bytes(HEADER, 0xd9), 0)).toBe(SQLite.SQLITE_OK)
    await settled(tab)
    for (let i = 0; i < 3; i++) {
      expect(await tab.xWrite(1, bytes(RECORD, i + 1), HEADER + i * RECORD)).toBe(SQLite.SQLITE_OK)
    }
    await settled(tab)

    // The page goes away mid-transaction (a reload): no xSync, no xClose. The next start opens
    // the journal from what IndexedDB holds, and SQLite counts its records by its size.
    const reloaded = new IDBBatchAtomicVFS('moneytracker')
    expect(await reloaded.xOpen(JOURNAL, 2, SQLite.SQLITE_OPEN_READWRITE, out)).toBe(
      SQLite.SQLITE_OK,
    )
    const size = new DataView(new ArrayBuffer(8))
    reloaded.xFileSize(2, size)
    expect(Number(size.getBigInt64(0, true))).toBe(HEADER + 3 * RECORD)

    const header = new Uint8Array(HEADER)
    expect(await reloaded.xRead(2, header, 0)).toBe(SQLite.SQLITE_OK)
    expect(header).toEqual(bytes(HEADER, 0xd9))
    const last = new Uint8Array(RECORD)
    expect(await reloaded.xRead(2, last, HEADER + 2 * RECORD)).toBe(SQLite.SQLITE_OK)
    expect(last).toEqual(bytes(RECORD, 3))
  })

  it('lets IDBContext wait for the puts of every write, growing or not, before its next run', async () => {
    const flags =
      SQLite.SQLITE_OPEN_CREATE | SQLite.SQLITE_OPEN_READWRITE | SQLite.SQLITE_OPEN_MAIN_DB
    const tab = new IDBBatchAtomicVFS('moneytracker')
    expect(await tab.xOpen('/other.db', 3, flags, new DataView(new ArrayBuffer(4)))).toBe(
      SQLite.SQLITE_OK,
    )
    // xOpen's own put of a new file's block 0 is upstream's and not awaited: let it land first.
    await new Promise((resolve) => setTimeout(resolve, 10))
    idb.runsWithAPutPending.length = 0

    tab.xWrite(3, bytes(4096, 1), 0) // block 0
    tab.xWrite(3, bytes(4096, 2), 4096) // grows the file: also block 0's new size
    tab.xWrite(3, bytes(4096, 3), 4096) // overwrites: the size stays
    tab.xWrite(3, bytes(4096, 4), 8192) // grows again
    await settled(tab)

    expect(idb.runsWithAPutPending).toEqual([])
  })
})
