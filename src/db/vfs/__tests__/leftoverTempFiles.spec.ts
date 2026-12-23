import { afterEach, describe, expect, it, vi } from 'vitest'
import { isLeftoverTempPath, removeLeftoverTempFiles } from '../leftoverTempFiles'

// The cleanup of temporary files an interrupted run left (MTKR-388). jsdom has no IndexedDB and
// no Web Locks, so both are stood in for: the IndexedDB stand-in holds the keys of the VFS's
// `blocks` store, in IndexedDB's key order (numbers, then strings, then arrays), and answers only
// what the cleanup asks. The real browser's IndexedDB is checked by e2e/interruptedSync.spec.ts.

type Key = [string, number | string, number]

const rank = (v: unknown) => (Array.isArray(v) ? 3 : typeof v === 'string' ? 2 : 1)
function compare(a: unknown, b: unknown): number {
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

interface Range {
  lower: unknown[]
  upper: unknown[]
  lowerOpen: boolean
  upperOpen: boolean
}

/** An IndexedDB with one database, `moneytracker`, whose `blocks` store holds `keys`. */
function fakeIndexedDB(keys: Key[]) {
  const later = (f: () => void) => setTimeout(f, 0)
  const store = {
    getAllKeys(range: Range) {
      const request: { result?: Key[]; onsuccess?: () => void } = {}
      request.result = keys.filter((k) => {
        const lo = compare(k, range.lower)
        const hi = compare(k, range.upper)
        return (range.lowerOpen ? lo > 0 : lo >= 0) && (range.upperOpen ? hi < 0 : hi <= 0)
      })
      later(() => request.onsuccess?.())
      return request
    },
    delete(key: Key) {
      const at = keys.findIndex((k) => compare(k, key) === 0)
      if (at >= 0) keys.splice(at, 1)
    },
  }
  const db = {
    objectStoreNames: { contains: (name: string) => name === 'blocks' },
    transaction: () => {
      const tx: { objectStore: () => typeof store; oncomplete?: () => void } = {
        objectStore: () => store,
      }
      later(() => later(() => tx.oncomplete?.()))
      return tx
    },
    close: vi.fn(),
  }
  const open = vi.fn((name: string) => {
    const request: { result?: unknown; onsuccess?: () => void; onupgradeneeded?: () => void } = {}
    later(() => {
      if (name !== 'moneytracker') throw new Error(`no stand-in for the IndexedDB database ${name}`)
      request.result = db
      request.onsuccess?.()
    })
    return request
  })
  return { open, db }
}

/** Web Locks where `busy` names are held by another tab. */
function fakeLocks(busy: string[] = []) {
  return {
    request: vi.fn(
      async (name: string, options: { ifAvailable?: boolean }, callback: (lock: unknown) => unknown) =>
        callback(options.ifAvailable && busy.includes(name) ? null : { name }),
    ),
  }
}

const IDB_KEY_RANGE = {
  bound: (lower: unknown[], upper: unknown[], lowerOpen = false, upperOpen = false): Range => ({
    lower,
    upper,
    lowerOpen,
    upperOpen,
  }),
}

describe('leftover temporary files', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('SYNC-15.2 only the temporary files SQLite names itself count as leftovers, never a database or its journal', () => {
    expect(isLeftoverTempPath('/null_589472')).toBe(true)
    expect(isLeftoverTempPath('/null_1')).toBe(true)
    for (const kept of [
      '/moneytracker.db',
      '/moneytracker.db-journal',
      '/moneytracker-import.db',
      '/moneytracker-import.db-journal',
      '/null_',
      '/null_12a',
      '/null',
      '/nullable.db',
      'null_589472',
    ]) {
      expect(isLeftoverTempPath(kept), kept).toBe(false)
    }
  })

  it('SYNC-15.2 removes the temporary files an interrupted run left, and keeps the database, its journal and the staging files', async () => {
    const keys: Key[] = [
      ['/moneytracker.db', -8192, 0],
      ['/moneytracker.db', -4096, 0],
      ['/moneytracker.db', 0, 0],
      ['/moneytracker.db', 'purge', 0],
      ['/moneytracker.db-journal', -512, 0],
      ['/moneytracker.db-journal', 0, 0],
      ['/null_589472', -4096, 0],
      ['/null_589472', 0, 0],
      ['/null_77', 0, 0],
      ['/nullable.db', 0, 0],
    ]
    const { open, db } = fakeIndexedDB(keys)
    vi.stubGlobal('indexedDB', { open })
    vi.stubGlobal('IDBKeyRange', IDB_KEY_RANGE)
    vi.stubGlobal('navigator', { locks: fakeLocks() })

    await removeLeftoverTempFiles('moneytracker', 'moneytracker.db')

    expect(keys).toEqual([
      ['/moneytracker.db', -8192, 0],
      ['/moneytracker.db', -4096, 0],
      ['/moneytracker.db', 0, 0],
      ['/moneytracker.db', 'purge', 0],
      ['/moneytracker.db-journal', -512, 0],
      ['/moneytracker.db-journal', 0, 0],
      ['/nullable.db', 0, 0],
    ])
    expect(db.close).toHaveBeenCalledOnce()
  })

  it('SYNC-15.2 deletes nothing while another tab is in a statement on that database', async () => {
    const keys: Key[] = [
      ['/moneytracker.db', 0, 0],
      ['/null_589472', 0, 0],
    ]
    const { open } = fakeIndexedDB(keys)
    const locks = fakeLocks(['/moneytracker.db-outer'])
    vi.stubGlobal('indexedDB', { open })
    vi.stubGlobal('IDBKeyRange', IDB_KEY_RANGE)
    vi.stubGlobal('navigator', { locks })

    await removeLeftoverTempFiles('moneytracker', 'moneytracker.db')

    // The lock the VFS holds from SQLite's first lock on the file to its unlock (WebLocks.js).
    expect(locks.request).toHaveBeenCalledWith(
      '/moneytracker.db-outer',
      { ifAvailable: true },
      expect.any(Function),
    )
    expect(open).not.toHaveBeenCalled()
    expect(keys).toHaveLength(2)
  })
})
