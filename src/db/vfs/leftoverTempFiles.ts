// Leftover temporary files of an interrupted run (MTKR-388). SQLite opens its temporary files
// (sorters, statement journals) with no name, and IDBBatchAtomicVFS stores each under the path
// `/null_<fileId>` in the IndexedDB database of the connection that made it, deleting it on
// xClose. A page that goes away mid-statement never closes it, so its blocks stay; the fileId is
// a WebAssembly pointer, so a later run can open a file of the same name and find old content.
// A database's own files (`/moneytracker.db`, its `-journal`, which a rollback needs, and the
// staging database's) never match.

const TEMP_FILE = /^\/null_\d+$/
// Every key whose path starts with `/null_`: '`' is the character after '_'.
const FROM = ['/null_']
const BEFORE = ['/null`']

/** Is `path` (a key's first part in the VFS's `blocks` store) a temporary file SQLite named itself? */
export function isLeftoverTempPath(path: unknown): boolean {
  return typeof path === 'string' && TEMP_FILE.test(path)
}

/**
 * Deletes the temporary files left in `idbName` (IDBBatchAtomicVFS's store) before `filePath`'s
 * connection opens. Only while no connection, in any tab, is in a statement on that database:
 * the VFS holds the Web Lock `<path>-outer` (WebLocks.js, WebLocksExclusive) from SQLite's first
 * lock to its unlock, and a temporary file lives only within a statement. When another tab holds
 * it, nothing is deleted this time. A failure is logged and never stops the database from opening:
 * a leftover costs storage, not data. Does nothing where IndexedDB or Web Locks are missing (the
 * unit tests' Node and jsdom; the VFS itself needs both).
 */
export async function removeLeftoverTempFiles(idbName: string, filePath: string): Promise<void> {
  if (typeof indexedDB === 'undefined' || typeof navigator === 'undefined' || !navigator.locks) {
    return
  }
  const lock = `${new URL(filePath, 'http://localhost/').pathname}-outer`
  try {
    await navigator.locks.request(lock, { ifAvailable: true }, async (held) => {
      if (held === null) return
      const db = await openExisting(idbName)
      if (db === null) return
      try {
        if (!db.objectStoreNames.contains('blocks')) return
        const tx = db.transaction('blocks', 'readwrite')
        const blocks = tx.objectStore('blocks')
        const keys = await answer(blocks.getAllKeys(IDBKeyRange.bound(FROM, BEFORE, false, true)))
        for (const key of keys) {
          if (Array.isArray(key) && isLeftoverTempPath(key[0])) blocks.delete(key)
        }
        await new Promise<void>((resolve, reject) => {
          tx.oncomplete = () => resolve()
          tx.onabort = () => reject(tx.error)
          tx.onerror = () => reject(tx.error)
        })
      } finally {
        db.close()
      }
    })
  } catch (e) {
    console.warn(`Could not remove leftover temporary files from ${idbName}.`, e)
  }
}

/**
 * Opens `name` at whatever version it has, or answers null when it does not exist yet: the open
 * that would create it is aborted, so the VFS still creates it at its own version.
 */
function openExisting(name: string): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name)
    let created = false
    request.onupgradeneeded = () => {
      created = true
      request.transaction?.abort()
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => (created ? resolve(null) : reject(request.error))
  })
}

function answer<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
