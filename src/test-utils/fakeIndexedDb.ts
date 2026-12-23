// A small in-memory IndexedDB for the parts `src/db/rawFiles.ts` uses without key ranges: `open`
// with a version and `upgradeneeded` (whose transaction may be aborted, so the database is never
// made), `objectStoreNames.contains`, `createObjectStore`, and `get`/`put` with out-of-line keys
// in a transaction that completes once its requests are done. `fake-indexeddb` is not installed;
// this covers only what those tests need. Every callback runs on a later task, as in a browser.

interface FakeDatabase {
  version: number
  stores: Map<string, Map<unknown, unknown>>
}

type Handler = ((event: Record<string, unknown>) => void) | null

function later(fn: () => void): void {
  setTimeout(fn, 0)
}

function request<T>(compute: () => T): IDBRequest<T> {
  const req = { onsuccess: null as Handler, onerror: null as Handler, result: undefined as T }
  later(() => {
    req.result = compute()
    req.onsuccess?.({ target: req })
  })
  return req as unknown as IDBRequest<T>
}

function connection(db: FakeDatabase): IDBDatabase {
  return {
    get objectStoreNames() {
      return { contains: (name: string) => db.stores.has(name) }
    },
    createObjectStore(name: string) {
      db.stores.set(name, new Map())
    },
    transaction(storeName: string) {
      const tx = { oncomplete: null as Handler, onerror: null as Handler, onabort: null as Handler }
      let pending: ReturnType<typeof setTimeout> | undefined
      const settle = () => {
        clearTimeout(pending)
        pending = setTimeout(() => tx.oncomplete?.({}), 1)
      }
      const store = db.stores.get(storeName)
      if (!store) throw new DOMException(`No object store ${storeName}`, 'NotFoundError')
      return Object.assign(tx, {
        objectStore: () => ({
          get: (key: unknown) => {
            settle()
            return request(() => store.get(key))
          },
          put: (value: unknown, key: unknown) => {
            settle()
            return request(() => {
              store.set(key, value)
              return key
            })
          },
        }),
      })
    },
    close() {},
  } as unknown as IDBDatabase
}

/** A fresh in-memory IndexedDB: `factory` to hand to the code, `databases` to look into. */
export function fakeIndexedDb(): { factory: IDBFactory; databases: Map<string, FakeDatabase> } {
  const databases = new Map<string, FakeDatabase>()
  const factory = {
    open(name: string, version?: number) {
      const req = {
        onsuccess: null as Handler,
        onerror: null as Handler,
        onupgradeneeded: null as Handler,
        result: undefined as unknown,
        error: null as DOMException | null,
        transaction: null as { abort: () => void } | null,
      }
      later(() => {
        const held = databases.get(name)
        const wanted = version ?? held?.version ?? 1
        if (held && wanted <= held.version) {
          req.result = connection(held)
          req.onsuccess?.({ target: req })
          return
        }
        // An upgrade: a copy of what is held, kept only if the upgrade is not aborted.
        const next: FakeDatabase = { version: wanted, stores: new Map(held?.stores ?? []) }
        let aborted = false
        req.result = connection(next)
        req.transaction = { abort: () => (aborted = true) }
        req.onupgradeneeded?.({ oldVersion: held?.version ?? 0, target: req })
        if (aborted) {
          req.result = undefined
          req.error = new DOMException('The upgrade was aborted.', 'AbortError')
          req.onerror?.({ target: req, preventDefault: () => {} })
          return
        }
        databases.set(name, next)
        req.onsuccess?.({ target: req })
      })
      return req
    },
  }
  return { factory: factory as unknown as IDBFactory, databases }
}
