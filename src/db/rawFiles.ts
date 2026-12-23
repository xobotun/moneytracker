// The database files as IndexedDB holds them, read and moved without SQLite (MTKR-388, APP-13), so
// they can be saved, kept or replaced when SQLite cannot open them.
//
// wa-sqlite's IDBBatchAtomicVFS (`node_modules/wa-sqlite/src/examples/IDBBatchAtomicVFS.js`) keeps
// each file as records of the object store `blocks`, keyed [path, offset, version]: `offset` is
// minus the block's position in the file, `version` counts down (smaller is newer), block 0 holds
// the file's size (`fileSize`), and a record whose offset is 'purge' lists old versions to delete.

/** One record of the VFS's `blocks` store. */
export interface RawBlock {
  path: string
  /** Minus the block's position in the file; 'purge' for the VFS's own bookkeeping record. */
  offset: number | string
  /** Counts down: the smaller, the newer. */
  version: number
  data: Uint8Array
  /** On block 0 only: the file's size. */
  fileSize?: number
}

/** A database file of the app: where the VFS keeps it. */
export interface RawFileLocation {
  /** The IndexedDB database. */
  idbName: string
  /** The file's path in the VFS (with its leading slash). */
  path: string
}

/** The app's database (`initDatabase`). */
export const APP_DATABASE_FILE: RawFileLocation = { idbName: 'moneytracker', path: '/moneytracker.db' }

/** Its rollback journal, present only while a big write is unfinished. */
export const APP_JOURNAL_FILE: RawFileLocation = {
  idbName: 'moneytracker',
  path: '/moneytracker.db-journal',
}

/** The import's staging database (`initStagingDatabase`). */
export const STAGING_DATABASE_FILE: RawFileLocation = {
  idbName: 'moneytracker-import',
  path: '/moneytracker-import.db',
}

/**
 * Rebuilds a file from its blocks as the VFS reads it: block 0 is the newest version at offset 0;
 * every other offset takes the newest version not newer than block 0's (a newer one belongs to a
 * write never committed); the file is block 0's `fileSize` long, a part no block covers reads as
 * zeros, and where block 0's own data reaches, block 0 wins. Null when there is no block 0 (no
 * such file).
 */
export function assembleFile(blocks: readonly RawBlock[]): Uint8Array | null {
  let block0: RawBlock | null = null
  for (const b of blocks) {
    if (b.offset === 0 && (block0 === null || b.version < block0.version)) block0 = b
  }
  if (block0 === null) return null
  const size = block0.fileSize ?? block0.data.byteLength
  const chosen = new Map<number, RawBlock>()
  for (const b of blocks) {
    if (typeof b.offset !== 'number' || b.offset === 0 || b.version < block0.version) continue
    const held = chosen.get(b.offset)
    if (held === undefined || b.version < held.version) chosen.set(b.offset, b)
  }
  const bytes = new Uint8Array(size)
  // From the start of the file to its end, then block 0 over its own range.
  for (const [offset, b] of [...chosen].sort((x, y) => y[0] - x[0])) {
    const at = -offset
    if (at >= size) continue
    bytes.set(b.data.subarray(0, Math.min(b.data.byteLength, size - at)), at)
  }
  bytes.set(block0.data.subarray(0, Math.min(block0.data.byteLength, size)), 0)
  return bytes
}

/** `idb`, else the browser's IndexedDB; throws (inside the caller's promise) where there is none. */
function idbOf(idb?: IDBFactory): IDBFactory {
  if (idb) return idb
  if (typeof indexedDB === 'undefined') throw new Error('This browser has no IndexedDB.')
  return indexedDB
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('The IndexedDB transaction was aborted.'))
  })
}

/**
 * Opens an IndexedDB database only when it exists: null when it does not, and none is created
 * (a plain `open` would create an empty one).
 */
export function openExisting(name: string, idb?: IDBFactory): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const request = idbOf(idb).open(name)
    let absent = false
    request.onupgradeneeded = (event) => {
      if (event.oldVersion === 0) {
        absent = true
        request.transaction?.abort()
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = (event) => {
      if (absent) {
        event.preventDefault()
        resolve(null)
      } else reject(request.error)
    }
  })
}

function pathRange(path: string): IDBKeyRange {
  // Every record of the path, numeric offsets and 'purge' alike (an array sorts after both).
  return IDBKeyRange.bound([path], [path, []])
}

/** Reads every block record of `file`; none when its IndexedDB database or store is absent. */
export async function readBlocks(
  file: RawFileLocation,
  idb?: IDBFactory,
): Promise<RawBlock[]> {
  const db = await openExisting(file.idbName, idb)
  if (db === null) return []
  try {
    if (!db.objectStoreNames.contains('blocks')) return []
    const store = db.transaction('blocks', 'readonly').objectStore('blocks')
    return (await requestResult(store.getAll(pathRange(file.path)))) as RawBlock[]
  } finally {
    db.close()
  }
}

/** True when `file` has a block 0, so the file exists, without reading its data. */
export async function hasFile(file: RawFileLocation, idb?: IDBFactory): Promise<boolean> {
  const db = await openExisting(file.idbName, idb)
  if (db === null) return false
  try {
    if (!db.objectStoreNames.contains('blocks')) return false
    const store = db.transaction('blocks', 'readonly').objectStore('blocks')
    const range = IDBKeyRange.bound([file.path, 0, -Infinity], [file.path, 0, Infinity])
    return (await requestResult(store.count(range))) > 0
  } finally {
    db.close()
  }
}

/** The file's bytes as SQLite would read them, without SQLite; null when there is no such file. */
export async function readRawFile(
  file: RawFileLocation,
  idb?: IDBFactory,
): Promise<Uint8Array | null> {
  return assembleFile(await readBlocks(file, idb))
}

/** Deletes every block of each file in one IndexedDB transaction per database. */
export async function deleteFiles(
  files: readonly RawFileLocation[],
  idb?: IDBFactory,
): Promise<void> {
  for (const idbName of new Set(files.map((f) => f.idbName))) {
    const db = await openExisting(idbName, idb)
    if (db === null) continue
    try {
      if (!db.objectStoreNames.contains('blocks')) continue
      const tx = db.transaction('blocks', 'readwrite')
      const store = tx.objectStore('blocks')
      for (const f of files) if (f.idbName === idbName) store.delete(pathRange(f.path))
      await transactionDone(tx)
    } finally {
      db.close()
    }
  }
}

// The kept copy of a damaged database (APP-13.6): one file, in an IndexedDB database of its own,
// out of the VFS's reach (its purge, a clean-up of leftover files). A newer copy replaces it.

const KEPT_IDB = 'moneytracker-damaged'
const KEPT_STORE = 'files'
const KEPT_KEY = 'moneytracker.db'

/** The damaged database kept on this device by the last Load again. */
export interface KeptCopy {
  bytes: Uint8Array
  /** When it was kept (ISO 8601 UTC). */
  keptAtUtc: string
}

async function openKept(idb?: IDBFactory): Promise<IDBDatabase> {
  const request = idbOf(idb).open(KEPT_IDB, 1)
  request.onupgradeneeded = () => {
    request.result.createObjectStore(KEPT_STORE)
  }
  return requestResult(request)
}

/** Keeps `copy` as the one kept copy, replacing any older one. */
export async function saveKeptCopy(copy: KeptCopy, idb?: IDBFactory): Promise<void> {
  const db = await openKept(idb)
  try {
    const tx = db.transaction(KEPT_STORE, 'readwrite')
    tx.objectStore(KEPT_STORE).put(copy, KEPT_KEY)
    await transactionDone(tx)
  } finally {
    db.close()
  }
}

/** The kept copy, or null when none is kept. */
export async function loadKeptCopy(idb?: IDBFactory): Promise<KeptCopy | null> {
  const db = await openExisting(KEPT_IDB, idb)
  if (db === null) return null
  try {
    if (!db.objectStoreNames.contains(KEPT_STORE)) return null
    const store = db.transaction(KEPT_STORE, 'readonly').objectStore(KEPT_STORE)
    return ((await requestResult(store.get(KEPT_KEY))) as KeptCopy | undefined) ?? null
  } finally {
    db.close()
  }
}
