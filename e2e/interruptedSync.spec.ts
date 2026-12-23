import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { createJiti } from 'jiti'
import type { BrowserContext, Page } from '@playwright/test'
import SQLiteESMFactory from 'wa-sqlite/dist/wa-sqlite.mjs'
import * as SQLite from 'wa-sqlite'
import { MemoryVFS } from 'wa-sqlite/src/examples/MemoryVFS.js'
import { expect, test } from './helpers'

// MTKR-388: a first sync cut short on a phone left the app's database torn for good ("database
// disk image is malformed"). A first sync's merge is one big transaction; with SQLite's default
// 2 MB page cache it spills pages to the file and relies on a rollback journal, whose size the
// VFS did not keep. These journeys cut such a sync short by leaving the page once the journal
// exists, open the app again, check the file with SQLite's integrity check and sync again.
//
// The remote is the app's own demo data (invented rows): 5,000 transactions, built in Node from
// src/ through jiti and served by a fake GitHub Git Data API. The page's CPU is throttled 4× so
// the merge runs long enough to be cut short. Run by hand (about a minute per project), e.g.
//   npm run test:e2e -- e2e/interruptedSync.spec.ts --workers=1

const REPO = 'example/interrupted-sync'
const DEMO_ROWS = 5000
const DB = '/moneytracker.db'
const JOURNAL = '/moneytracker.db-journal'
const LEFTOVER = '/null_424242' // a temporary file of a run cut short (SYNC-15.2)
const SYNC_LOCK = 'moneytracker-sync'
const OUTCOME = 'moneytracker.sync.lastSyncOutcome'
const SYNC_ERROR = 'moneytracker.sync.lastSyncError'
/** The page cache the app sets (src/db/Database.ts), and SQLite's default, which spills. */
const CACHE_PRAGMA = 'PRAGMA cache_size = -65536'
const DEFAULT_CACHE_PRAGMA = 'PRAGMA cache_size = -2000'
/** Journal blocks in IndexedDB that show the merge has spilled and journals the pages it overwrites. */
const SPILLED = 10

// ---------------------------------------------------------------- the remote

/** The remote's files, path → content, built once per worker from the app's own code. */
let remoteFiles: Promise<Map<string, string>> | null = null

async function buildRemoteFiles(): Promise<Map<string, string>> {
  const src = fileURLToPath(new URL('../src/', import.meta.url))
  // fsCache off: jiti would write its cache into node_modules, which worktrees share.
  const jiti = createJiti(import.meta.url, { alias: { '@/': src }, fsCache: false })
  const { Database } = await jiti.import<typeof import('../src/db/Database')>(`${src}db/Database.ts`)
  const { ALL_MIGRATIONS, runMigrations } = await jiti.import<
    typeof import('../src/db/migrations/index')
  >(`${src}db/migrations/index.ts`)
  const { addDemoTransactions } = await jiti.import<typeof import('../src/transactions/demoData')>(
    `${src}transactions/demoData.ts`,
  )
  const { exportAllTables } = await jiti.import<typeof import('../src/sync/csvCodec')>(
    `${src}sync/csvCodec.ts`,
  )
  const { hashDatabase } = await jiti.import<typeof import('../src/sync/hashDatabase')>(
    `${src}sync/hashDatabase.ts`,
  )
  const db = new Database()
  await db.init()
  try {
    await runMigrations(db, ALL_MIGRATIONS)
    const now = new Date('2026-11-13T10:00:00Z')
    await addDemoTransactions(db, { now, count: DEMO_ROWS, seed: 1, days: 365 })
    const files = new Map<string, string>()
    for (const [table, csvs] of await exportAllTables(db)) {
      csvs.forEach((csv, i) => files.set(`data/${table}-${String(i + 1).padStart(4, '0')}.csv`, csv))
    }
    const metadata = {
      device: 'Laptop (synthetic)',
      uploadedAtUtc: now.toISOString(),
      hash: await hashDatabase(db),
      migrationVersion: ALL_MIGRATIONS.length,
    }
    files.set('metadata.json', JSON.stringify(metadata) + '\n')
    return files
  } finally {
    await db.close()
  }
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': '*',
  'content-type': 'application/json',
}

/**
 * Serves `files` as the branch `main` of REPO through the Git Data API calls the app makes
 * (src/sync/GitHubTransport.ts), and takes its upload. Returns a log of what it answered.
 */
async function serveRemote(context: BrowserContext, files: Map<string, string>) {
  const blobs = new Map<string, string>()
  const trees = new Map<string, Map<string, string>>()
  const commits = new Map<string, string>()
  const tree0 = new Map<string, string>()
  let n = 0
  const fresh = (prefix: string) => `${prefix}${(++n).toString(16).padStart(39, '0')}`
  for (const [path, content] of files) {
    const sha = fresh('b')
    blobs.set(sha, content)
    tree0.set(path, sha)
  }
  trees.set('tree0', tree0)
  commits.set('commit0', 'tree0')
  const remote = { head: 'commit0', blobGets: 0, unexpected: [] as string[] }
  const base = `/repos/${REPO}/git/`

  await context.route('https://api.github.com/**', async (route) => {
    const request = route.request()
    const method = request.method()
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
    const path = new URL(request.url()).pathname
    const body = request.postData() ? JSON.parse(request.postData()!) : null
    const reply = (status: number, json: unknown) =>
      route.fulfill({ status, headers: CORS, body: JSON.stringify(json) }).catch(() => {}) // a page that left
    const rest = path.startsWith(base) ? path.slice(base.length) : null
    let m: RegExpExecArray | null
    if (method === 'GET' && path === `/repos/${REPO}`) return reply(200, { private: true })
    if (method === 'GET' && rest === 'refs/heads/main') return reply(200, { object: { sha: remote.head } })
    if (method === 'GET' && rest && (m = /^commits\/(\w+)$/.exec(rest)))
      return reply(200, { tree: { sha: commits.get(m[1]!) } })
    if (method === 'GET' && rest && (m = /^trees\/(\w+)$/.exec(rest))) {
      const tree = trees.get(m[1]!)!
      const entries = [...tree].map(([p, sha]) => ({ path: p, type: 'blob', sha }))
      return reply(200, { truncated: false, tree: entries })
    }
    if (method === 'GET' && rest && (m = /^blobs\/(\w+)$/.exec(rest))) {
      remote.blobGets++
      const content = Buffer.from(blobs.get(m[1]!)!, 'utf8').toString('base64')
      return reply(200, { encoding: 'base64', content })
    }
    if (method === 'POST' && rest === 'blobs') {
      const sha = fresh('b')
      blobs.set(sha, Buffer.from(body.content, 'base64').toString('utf8'))
      return reply(201, { sha })
    }
    if (method === 'POST' && rest === 'trees') {
      const tree = new Map(body.base_tree ? trees.get(body.base_tree) : [])
      for (const e of body.tree as { path: string; sha: string }[]) tree.set(e.path, e.sha)
      const sha = fresh('t')
      trees.set(sha, tree)
      return reply(201, { sha })
    }
    if (method === 'POST' && rest === 'commits') {
      const sha = fresh('c')
      commits.set(sha, body.tree)
      return reply(201, { sha })
    }
    if (method === 'PATCH' && rest === 'refs/heads/main') {
      remote.head = body.sha
      return reply(200, { object: { sha: body.sha } })
    }
    remote.unexpected.push(`${method} ${path}`)
    return reply(404, { message: 'Not Found' })
  })
  return remote
}

/** A phone that has the sync set up (as a scanned QR code leaves it) and has never synced. */
async function setUpPhone(context: BrowserContext): Promise<void> {
  await context.addInitScript((repo) => {
    localStorage.setItem('moneytracker.sync.deviceName', 'Phone (synthetic)')
    localStorage.setItem(
      'moneytracker.sync.providerConfig',
      JSON.stringify({
        active: 'github',
        github: { repo, branch: 'main', token: 'stub-token-not-real' },
      }),
    )
  }, REPO)
}

// ---------------------------------------------------------------- the files in IndexedDB

interface StoredFile {
  /** The size the VFS reads back (block 0's `fileSize`), and the bytes up to it. */
  size: number
  base64: string
  /** Where the file's stored blocks really end, and the bytes up to there. */
  extent: number
  base64Full: string
}

/**
 * Reads the app's files from IndexedDB without SQLite, as IDBBatchAtomicVFS reads them: block 0
 * is the newest version at offset 0, every other block the newest version not newer than block
 * 0's, and the size is block 0's `fileSize`. Runs in a page of the app's origin with no app code.
 */
async function readFiles(page: Page): Promise<Record<string, StoredFile>> {
  return page.evaluate(async () => {
    type Block = { path: string; offset: number | string; version: number; data: Uint8Array; fileSize?: number }
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('moneytracker')
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    if (!db.objectStoreNames.contains('blocks')) {
      db.close()
      return {}
    }
    const all = await new Promise<Block[]>((resolve, reject) => {
      const r = db.transaction('blocks', 'readonly').objectStore('blocks').getAll()
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    db.close()
    const base64 = (bytes: Uint8Array) => {
      let text = ''
      for (let i = 0; i < bytes.length; i += 0x8000)
        text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      return btoa(text)
    }
    const byPath = new Map<string, Block[]>()
    for (const b of all) byPath.set(b.path, [...(byPath.get(b.path) ?? []), b])
    const files: Record<string, StoredFile> = {}
    for (const [path, blocks] of byPath) {
      const block0 = blocks.filter((b) => b.offset === 0).sort((a, b) => a.version - b.version)[0]
      if (!block0) continue
      const newest = new Map<number, Block>()
      for (const b of blocks) {
        if (typeof b.offset !== 'number' || b.offset === 0 || b.version < block0.version) continue
        const seen = newest.get(b.offset)
        if (!seen || b.version < seen.version) newest.set(b.offset, b)
      }
      let extent = block0.data.length
      for (const b of newest.values()) extent = Math.max(extent, -(b.offset as number) + b.data.length)
      const full = new Uint8Array(extent)
      full.set(block0.data, 0)
      for (const b of newest.values()) full.set(b.data, -(b.offset as number))
      const size = block0.fileSize ?? 0
      const asRead = new Uint8Array(size)
      asRead.set(full.subarray(0, Math.min(size, extent)))
      files[path] = { size, base64: base64(asRead), extent, base64Full: base64(full) }
    }
    return files
  })
}

/** Puts a temporary file into the app's IndexedDB, as a run cut short mid-statement leaves one. */
async function plantLeftover(page: Page): Promise<void> {
  await page.evaluate(async (path) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('moneytracker')
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const tx = db.transaction('blocks', 'readwrite')
    const blocks = tx.objectStore('blocks')
    blocks.put({ path, offset: 0, version: 0, data: new Uint8Array(4096).fill(7), fileSize: 8192 })
    blocks.put({ path, offset: -4096, version: 0, data: new Uint8Array(4096).fill(8) })
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  }, LEFTOVER)
}

/** The paths of the files the app's IndexedDB holds now. */
async function storedPaths(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('moneytracker')
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const r = db.transaction('blocks', 'readonly').objectStore('blocks').getAllKeys()
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    db.close()
    return [...new Set(keys.map((k) => String((k as unknown[])[0])))].sort()
  })
}

/** How many blocks the rollback journal has in IndexedDB now. */
async function journalBlocks(page: Page): Promise<number> {
  return page.evaluate(async (path) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('moneytracker')
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    if (!db.objectStoreNames.contains('blocks')) {
      db.close()
      return 0
    }
    const range = IDBKeyRange.bound([path], [path, []])
    const count = await new Promise<number>((resolve, reject) => {
      const r = db.transaction('blocks', 'readonly').objectStore('blocks').count(range)
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    db.close()
    return count
  }, JOURNAL)
}

// ---------------------------------------------------------------- SQLite's own check, in Node

let sqlite3: SQLiteAPI | null = null
let checks = 0

/** `PRAGMA integrity_check` of the database file, with its journal beside it when given. */
async function integrity(db: string, journal?: string): Promise<string> {
  if (sqlite3 === null) {
    const require = createRequire(import.meta.url)
    const wasmBinary = readFileSync(require.resolve('wa-sqlite/dist/wa-sqlite.wasm'))
    sqlite3 = SQLite.Factory(await SQLiteESMFactory({ wasmBinary }))
  }
  const vfs = new MemoryVFS()
  vfs.name = `integrity-${++checks}`
  const put = (name: string, base64: string) => {
    const bytes = Buffer.from(base64, 'base64')
    const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)
    vfs.mapNameToFile.set(name, { name, flags: 0, size: bytes.length, data })
  }
  put('/check.db', db)
  if (journal !== undefined) put('/check.db-journal', journal)
  sqlite3.vfs_register(vfs as unknown as SQLiteVFS, false)
  const handle = await sqlite3.open_v2('/check.db', SQLite.SQLITE_OPEN_READWRITE, vfs.name)
  const rows: string[] = []
  try {
    await sqlite3.exec(handle, 'PRAGMA integrity_check', (row) => void rows.push(String(row[0])))
  } catch (e) {
    rows.push(`error: ${(e as Error).message}`)
  } finally {
    await sqlite3.close(handle)
  }
  return rows.slice(0, 3).join(' | ')
}

// ---------------------------------------------------------------- the journeys

/** The last sync's record on this device: its outcome or its error, whichever it wrote. */
const syncRecord = (page: Page) =>
  page.evaluate(
    ([outcome, error]) => ({
      outcome: localStorage.getItem(outcome!),
      error: localStorage.getItem(error!),
    }),
    [OUTCOME, SYNC_ERROR],
  )

/**
 * Throttles the app's page 4× and returns the errors it throws. A journey ends with none: a
 * race in the VFS's IndexedDB bookkeeping once showed only as a TypeError here and a sync that
 * failed with "disk I/O error".
 */
async function watchApp(context: BrowserContext, page: Page): Promise<string[]> {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.stack ?? e.message))
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  return errors
}

test('SYNC-15.1 SYNC-15.2 a first sync cut short after its merge spilled leaves a whole database, and the next sync works', async ({
  page,
  context,
}) => {
  test.setTimeout(420_000)
  const remote = await serveRemote(context, await (remoteFiles ??= buildRemoteFiles()))
  await setUpPhone(context)
  // The app sets a page cache large enough that this merge never spills (SYNC-15.1's second
  // line of defence, the journey below). Served here with SQLite's default instead, so the merge
  // spills, and the journal, which the VFS must keep right, is what this journey tests.
  let smallCache = 0
  await context.route('**/assets/*.js', async (route) => {
    const response = await route.fetch()
    const text = await response.text()
    if (!text.includes(CACHE_PRAGMA)) return route.fulfill({ response, body: text })
    smallCache++
    return route.fulfill({ response, body: text.replace(CACHE_PRAGMA, DEFAULT_CACHE_PRAGMA) })
  })

  // A second page of the origin, with no app code, watches IndexedDB.
  const watcher = await context.newPage()
  await watcher.goto('/share-target-sw.js')
  const errors = await watchApp(context, page)
  await page.goto('/settings') // the sync at app open starts once the page has shown
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
  expect(smallCache, 'the app was served with SQLite’s default page cache').toBeGreaterThan(0)

  // Cut the sync short once its merge has spilled: the journal holds records of pages the merge
  // has overwritten in the file.
  const until = Date.now() + 240_000
  let blocks = 0
  while ((blocks = await journalBlocks(watcher)) < SPILLED) {
    const record = await syncRecord(page)
    expect(record, 'the sync ended before its merge spilled to a journal: nothing was cut short').toEqual({
      outcome: null,
      error: null,
    })
    expect(Date.now(), 'the merge never spilled to a journal').toBeLessThan(until)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  await page.goto('/share-target-sw.js') // the page goes away mid-merge, as with a pull-to-refresh
  expect(remote.blobGets, 'the remote was downloaded before the merge').toBeGreaterThan(0)

  const leftover = await readFiles(watcher)
  const journal = leftover[JOURNAL]
  expect(journal, `the journal (${blocks} blocks when the page left) is still there`).toBeDefined()
  // Upstream's VFS stored the journal's size only with its first chunk.
  expect.soft(journal!.size, 'the journal’s stored size reaches its last stored block').toBe(journal!.extent)
  // What SQLite makes of the file at the next start: it rolls the journal back first.
  expect
    .soft(
      await integrity(leftover[DB]!.base64Full, journal!.base64Full),
      'check of the check: the file with the journal read to its last block',
    )
    .toBe('ok')
  expect.soft(await integrity(leftover[DB]!.base64, journal!.base64), 'the file as SQLite opens it').toBe('ok')

  // Open the app again. The watcher holds the sync lock meanwhile, so the sync at app open waits
  // (SYNC-13.7) and the file is checked as the start left it.
  await plantLeftover(watcher)
  expect(await storedPaths(watcher)).toContain(LEFTOVER)
  await watcher.evaluate(
    ([lock, outcome, error]) => {
      localStorage.removeItem(outcome!)
      localStorage.removeItem(error!)
      void navigator.locks.request(
        lock!,
        () =>
          new Promise<void>((resolve) => {
            ;(window as unknown as { release: () => void }).release = resolve
          }),
      )
    },
    [SYNC_LOCK, OUTCOME, SYNC_ERROR],
  )
  await page.goto('/settings')
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
  // The start rolled the journal back; its delete reaches IndexedDB a moment later.
  await expect.poll(() => storedPaths(watcher)).not.toContain(JOURNAL)
  const paths = await storedPaths(watcher)
  expect(paths, 'the temporary file the cut-short run left is gone').not.toContain(LEFTOVER)
  expect(paths, 'the database file is kept').toContain(DB)
  const reopened = await readFiles(watcher)
  expect(await integrity(reopened[DB]!.base64), 'the database after the start').toBe('ok')

  // Let the sync at app open run: it starts over from the start and works.
  await watcher.evaluate(() => (window as unknown as { release: () => void }).release())
  await expect
    .poll(async () => syncRecord(page), { timeout: 240_000, intervals: [500] })
    .not.toEqual({ outcome: null, error: null })
  const record = await syncRecord(page)
  expect(record.error, 'the next sync failed').toBeNull()
  expect(JSON.parse(record.outcome!).decision).toBe('merge')

  for (const [path, name] of [
    ['/accounts', 'Demo EUR card'],
    ['/transactions', /Demo (Groceries|Restaurants|Taxi|Fuel|Rent|Utilities|Cinema|Books|Salary)/],
  ] as const) {
    await page.goto(path)
    await expect(page.getByText(name).first(), `${path} shows the merged rows`).toBeVisible({
      timeout: 30_000,
    })
    await expect(page.getByText(/Could not load/)).toHaveCount(0)
  }
  await page.goto('/share-target-sw.js')
  const final = await readFiles(watcher)
  expect(await integrity(final[DB]!.base64), 'the database after the next sync').toBe('ok')
  expect(remote.unexpected).toEqual([])
  expect(errors, 'errors the app threw').toEqual([])
})

test('SYNC-15.1 with the page cache the app sets, a first sync of 5,000 transactions writes no rollback journal', async ({
  page,
  context,
}) => {
  test.setTimeout(420_000)
  const remote = await serveRemote(context, await (remoteFiles ??= buildRemoteFiles()))
  await setUpPhone(context)
  const watcher = await context.newPage()
  await watcher.goto('/share-target-sw.js')
  const errors = await watchApp(context, page)
  await page.goto('/settings')
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()

  // From the first download on (the first start's own schema writes may use a journal), until
  // the sync has written its record.
  await expect.poll(() => remote.blobGets, { timeout: 60_000 }).toBeGreaterThan(0)
  let most = 0
  const until = Date.now() + 240_000
  while (Object.values(await syncRecord(page)).every((v) => v === null)) {
    most = Math.max(most, await journalBlocks(watcher))
    expect(Date.now(), 'the sync never ended').toBeLessThan(until)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  const record = await syncRecord(page)
  expect(record.error, 'the sync failed').toBeNull()
  expect(JSON.parse(record.outcome!).decision).toBe('merge')
  expect(most, 'journal blocks seen while the sync ran').toBe(0)
  expect(remote.unexpected).toEqual([])
  expect(errors, 'errors the app threw').toEqual([])
})
