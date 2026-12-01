// @vitest-environment node
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readSharedInbox } from '../shareInbox'

const SCOPE = 'https://example.test/moneytracker/'
const SOURCE = readFileSync(
  fileURLToPath(new URL('../../../public/share-target-sw.js', import.meta.url)),
  'utf8',
)

/** An in-memory Cache Storage, with the calls the worker and the inbox make. */
function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>()
  const opened: string[] = []
  const storage = {
    has: async (name: string) => stores.has(name),
    open: async (name: string) => {
      opened.push(name)
      let store = stores.get(name)
      if (!store) stores.set(name, (store = new Map()))
      const kept = store
      return {
        put: async (url: string, response: Response) => void kept.set(url, response),
        keys: async () => [...kept.keys()].map((url) => ({ url })),
        match: async (key: { url: string }) => kept.get(key.url)?.clone(),
      }
    },
    delete: async (name: string) => stores.delete(name),
  }
  return { storage: storage as unknown as CacheStorage, stores, opened }
}

type Listener = (event: { request: Request; respondWith?: (r: Promise<Response>) => void }) => void

/** The worker's script run against a fake scope; returns what it does with a request. */
function runWorker(storage: CacheStorage) {
  const listeners: Record<string, Listener> = {}
  const fakeSelf = {
    registration: { scope: SCOPE },
    addEventListener: (type: string, l: Listener) => void (listeners[type] = l),
  }
  new Function('self', 'caches', SOURCE)(fakeSelf, storage)
  return async (request: Request): Promise<Response | undefined> => {
    let answer: Promise<Response> | undefined
    listeners.fetch?.({ request, respondWith: (r) => void (answer = r) })
    return answer
  }
}

function shareRequest(
  files: File[],
  url = `${SCOPE}share-target`,
  headers: Record<string, string> = {},
): Request {
  const form = new FormData()
  for (const file of files) form.append('statements', file)
  return new Request(url, { method: 'POST', body: form, headers })
}

const CSV = new File(['Date,Amount\n2026-11-02,-4.50\n'], 'account-statement.csv', {
  type: 'text/csv',
})
const PDF = new File([new Uint8Array([37, 80, 68, 70, 45, 1, 2, 255, 0])], 'march.pdf', {
  type: 'application/pdf',
})

async function bytes(file: File): Promise<number[]> {
  return [...new Uint8Array(await file.arrayBuffer())]
}

describe('the share target handler', () => {
  it('a share is kept in the inbox and opens the Import page', async () => {
    const { storage, stores } = fakeCaches()
    const handle = runWorker(storage)

    const response = await handle(shareRequest([CSV, PDF]))

    expect(response?.status).toBe(303)
    expect(response?.headers.get('Location')).toBe(`${SCOPE}import?shared=1`)
    expect(stores.get('moneytracker-share-inbox')?.size).toBe(2)
    const { files } = await readSharedInbox(storage)
    expect(files.map((f) => f.name)).toEqual(['account-statement.csv', 'march.pdf'])
    expect(await bytes(files[1]!)).toEqual(await bytes(PDF))
  })

  it('a name in Cyrillic survives the header', async () => {
    const { storage } = fakeCaches()
    const handle = runWorker(storage)
    const named = new File(['a,b\n'], 'Выписка за ноябрь.csv', { type: 'text/csv' })

    await handle(shareRequest([named]))

    expect((await readSharedInbox(storage)).files.map((f) => f.name)).toEqual([
      'Выписка за ноябрь.csv',
    ])
  })

  it('other requests are left to Workbox', async () => {
    const { storage, opened } = fakeCaches()
    const handle = runWorker(storage)

    expect(await handle(new Request(`${SCOPE}share-target`))).toBeUndefined()
    expect(await handle(shareRequest([CSV], `${SCOPE}other`))).toBeUndefined()
    expect(opened).toEqual([])
  })

  it('a body that cannot be read opens the Import page with shared=error', async () => {
    const { storage } = fakeCaches()
    const handle = runWorker(storage)
    const broken = new Request(`${SCOPE}share-target`, {
      method: 'POST',
      headers: { 'Content-Type': 'multipart/form-data; boundary=x' },
      body: 'not a multipart body',
    })

    const response = await handle(broken)

    expect(response?.status).toBe(303)
    expect(response?.headers.get('Location')).toBe(`${SCOPE}import?shared=error`)
  })

  it('the page reads what the worker kept, byte for byte, and clear empties the inbox', async () => {
    const { storage } = fakeCaches()
    const handle = runWorker(storage)
    await handle(shareRequest([CSV, PDF]))

    const inbox = await readSharedInbox(storage)

    expect(inbox.files.map((f) => [f.name, f.type])).toEqual([
      ['account-statement.csv', 'text/csv'],
      ['march.pdf', 'application/pdf'],
    ])
    expect(await bytes(inbox.files[0]!)).toEqual(await bytes(CSV))
    expect(await bytes(inbox.files[1]!)).toEqual(await bytes(PDF))
    await inbox.clear()
    expect((await readSharedInbox(storage)).files).toEqual([])
  })

  it('refuses a form posted by another site, storing nothing', async () => {
    for (const headers of <Record<string, string>[]>[
      { 'Sec-Fetch-Site': 'cross-site' },
      { 'Sec-Fetch-Site': 'same-site' },
      { Origin: 'https://evil.example' },
    ]) {
      const { storage, opened } = fakeCaches()
      const handle = runWorker(storage)

      const response = await handle(shareRequest([CSV], undefined, headers))

      expect(response?.headers.get('Location')).toBe(`${SCOPE}import?shared=error`)
      expect(opened).toEqual([])
    }
  })

  it("accepts the share sheet: no headers, Sec-Fetch-Site none, or this app's own origin", async () => {
    for (const headers of <Record<string, string>[]>[
      {},
      { 'Sec-Fetch-Site': 'none' },
      { 'Sec-Fetch-Site': 'same-origin', Origin: 'https://example.test' },
    ]) {
      const { storage } = fakeCaches()
      const handle = runWorker(storage)

      const response = await handle(shareRequest([CSV], undefined, headers))

      expect(response?.headers.get('Location')).toBe(`${SCOPE}import?shared=1`)
      expect((await readSharedInbox(storage)).files).toHaveLength(1)
    }
  })

  it('refuses a share of more than 20 files, or over 50 MB, whole', async () => {
    const many = Array.from({ length: 21 }, (_, i) => new File(['a'], `s${i}.csv`))
    const big = new File([new Uint8Array(51 * 1024 * 1024)], 'huge.pdf')
    for (const files of [many, [big]]) {
      const { storage, opened } = fakeCaches()
      const handle = runWorker(storage)

      const response = await handle(shareRequest(files))

      expect(response?.headers.get('Location')).toBe(`${SCOPE}import?shared=error`)
      expect(opened).toEqual([])
    }
    const { storage } = fakeCaches()
    await runWorker(storage)(shareRequest(many.slice(0, 20)))
    expect((await readSharedInbox(storage)).files).toHaveLength(20)
  })

  it('a name with a lone surrogate does not lose the share', async () => {
    const { storage } = fakeCaches()
    const handle = runWorker(storage)

    const response = await handle(shareRequest([new File(['a'], 'bad\ud800name.csv')]))

    expect(response?.headers.get('Location')).toBe(`${SCOPE}import?shared=1`)
    expect((await readSharedInbox(storage)).files).toHaveLength(1)
  })
})
