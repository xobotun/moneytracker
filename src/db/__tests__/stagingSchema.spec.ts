import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { Database } from '../Database'
import { ALL_MIGRATIONS, runMigrations } from '../migrations'
import { STAGING_MIGRATIONS } from '../migrations/staging'

const AT = '2026-11-29T10:00:00.000Z'

// The persisted databases go through IDBBatchAtomicVFS, which needs
// IndexedDB; Node has none. The stand-in keeps the files in memory and
// records which IndexedDB database each one was asked to persist to, and
// which files it holds open.
const vfs = vi.hoisted(() => ({
  names: [] as string[],
  openFiles: [] as Map<number, unknown>[],
}))
vi.mock('wa-sqlite/src/examples/IDBBatchAtomicVFS.js', async () => {
  const { MemoryAsyncVFS } = await import(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    'wa-sqlite/src/examples/MemoryAsyncVFS.js' as any
  )
  class IDBBatchAtomicVFS extends MemoryAsyncVFS {
    constructor(idbDatabaseName = 'wa-sqlite') {
      super()
      vfs.names.push(idbDatabaseName)
      vfs.openFiles.push(this.mapIdToFile)
      this.name = idbDatabaseName
    }
  }
  return { IDBBatchAtomicVFS }
})

describe('the staging database: the import tables', () => {
  let db: Database
  beforeEach(async () => {
    db = new Database()
    await db.init()
    await runMigrations(db, STAGING_MIGRATIONS)
  })
  afterEach(async () => {
    await db.close()
  })

  /** Inserts one row, every column named, the given ones over the defaults. */
  const insert = (table: string, row: Record<string, unknown>) => {
    const columns = Object.keys(row)
    return db.run(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
      Object.values(row),
    )
  }
  const insertStagedFile = (over: Record<string, unknown> = {}) =>
    insert('import_staged_files', {
      id: 'file-1',
      name: 'statement.csv',
      format: 'revolut-csv',
      content_hash: 'hash-1',
      added_at_utc: AT,
      zone: 'Europe/Berlin',
      zone_source: 'default',
      ...over,
    })
  const insertStagedLine = (over: Record<string, unknown> = {}) =>
    insert('import_staged_lines', {
      ref: 'file-1:0',
      file_id: 'file-1',
      position: 0,
      line: '{"source":"revolut-csv"}',
      ...over,
    })

  it('creates the staging tables in the staging database', async () => {
    const tables = async (d: Database) =>
      (
        await d.exec<{ name: string }>(
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'import_staged%'
           ORDER BY name`,
        )
      ).map((t) => t.name)
    expect(await tables(db)).toEqual([
      'import_staged_contents',
      'import_staged_files',
      'import_staged_lines',
      'import_staged_values',
    ])

    // The app's database never holds them: nothing staged reaches a sync, a
    // hash, a merge or a SQLite-blob upload.
    const app = new Database()
    await app.init()
    try {
      await runMigrations(app, ALL_MIGRATIONS)
      const versions = await app.exec<{ version: number }>(
        'SELECT version FROM migrations WHERE version = 10',
      )
      expect(versions).toEqual([{ version: 10 }])
      expect(await tables(app)).toEqual([])
    } finally {
      await app.close()
    }
  })

  it('declares the tables with the affinity-keyword types', async () => {
    const columns = async (table: string) =>
      (
        await db.exec<{ name: string; type: string; notnull: number }>(
          `PRAGMA table_info(${table})`,
        )
      ).map((c) => [c.name, c.type, c.notnull])
    expect(await columns('import_staged_files')).toEqual([
      ['id', 'TEXT', 0],
      ['name', 'TEXT', 1],
      ['format', 'TEXT', 1],
      ['content_hash', 'TEXT', 1],
      ['added_at_utc', 'TEXT', 1],
      ['zone', 'TEXT', 1],
      ['zone_source', 'TEXT', 1],
      ['answers', 'TEXT', 1],
      ['hints', 'TEXT', 1],
      ['linked_to', 'TEXT', 0],
      ['note', 'TEXT', 0],
      ['period_from', 'TEXT', 0],
      ['period_to', 'TEXT', 0],
      ['imported_at_utc', 'TEXT', 0],
      ['left_lines', 'TEXT', 1],
      ['kept_answers', 'TEXT', 1],
    ])
    expect(await columns('import_staged_contents')).toEqual([
      ['file_id', 'TEXT', 0],
      ['content', 'BLOB', 1],
    ])
    expect(await columns('import_staged_lines')).toEqual([
      ['ref', 'TEXT', 0],
      ['file_id', 'TEXT', 1],
      ['position', 'INTEGER', 1],
      ['line', 'TEXT', 1],
      ['choice', 'TEXT', 0],
    ])
    expect(await columns('import_staged_values')).toEqual([
      ['key', 'TEXT', 0],
      ['value', 'TEXT', 1],
    ])
  })

  it('indexes the staged lines by file', async () => {
    const indexes = await db.exec<{ sql: string }>(
      `SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'import_staged_lines'
         AND sql IS NOT NULL`,
    )
    expect(indexes.map((i) => /\(([^)]*)\)\s*$/.exec(i.sql)![1])).toEqual(['file_id'])
  })

  it('stages a file once, with empty answers, hints and kept answers by default', async () => {
    await insertStagedFile()
    expect(
      await db.exec<{ answers: string; hints: string; kept_answers: string }>(
        'SELECT answers, hints, kept_answers FROM import_staged_files',
      ),
    ).toEqual([{ answers: '{}', hints: '{}', kept_answers: '{}' }])
    await expect(
      db.run(`UPDATE import_staged_files SET kept_answers = 'not json' WHERE id = 'file-1'`),
    ).rejects.toThrow(/CHECK constraint failed/)
    await expect(insertStagedFile({ id: 'file-2' })).rejects.toThrow(/UNIQUE constraint failed/)
    await expect(
      insertStagedFile({ id: 'file-2', content_hash: 'hash-2', zone_source: 'guessed' }),
    ).rejects.toThrow(/CHECK constraint failed/)
  })

  it("refuses a file's bytes that are missing or belong to no file, and keeps a file with bytes", async () => {
    const insertContent = (content: Uint8Array | null, fileId = 'file-1') =>
      insert('import_staged_contents', { file_id: fileId, content })
    await expect(insertContent(new Uint8Array([1]))).rejects.toThrow(
      /FOREIGN KEY constraint failed/,
    )
    await insertStagedFile()
    await expect(insertContent(null)).rejects.toThrow(/NOT NULL constraint failed/)
    await insertContent(new Uint8Array([1, 2, 3]))
    await expect(db.run(`DELETE FROM import_staged_files WHERE id = 'file-1'`)).rejects.toThrow(
      /FOREIGN KEY constraint failed/,
    )
  })

  it('refuses a staged line of an unknown file, or one that is not JSON', async () => {
    await expect(insertStagedLine()).rejects.toThrow(/FOREIGN KEY constraint failed/)
    await insertStagedFile()
    await expect(insertStagedLine({ line: 'not json' })).rejects.toThrow(/CHECK constraint failed/)
    await expect(insertStagedLine({ choice: 'not json' })).rejects.toThrow(
      /CHECK constraint failed/,
    )
    await insertStagedLine({ choice: '{"ticked":true}' })
    await expect(db.run(`DELETE FROM import_staged_files WHERE id = 'file-1'`)).rejects.toThrow(
      /FOREIGN KEY constraint failed/,
    )
  })

  it('refuses a staged value that is not JSON', async () => {
    await insert('import_staged_values', { key: 'answers', value: '{"cash":{}}' })
    await expect(insert('import_staged_values', { key: 'rules', value: 'x' })).rejects.toThrow(
      /CHECK constraint failed/,
    )
  })
})

describe('the staging database on the device', () => {
  beforeEach(() => {
    vfs.names.length = 0
    vfs.openFiles.length = 0
  })

  it('persists a database to the IndexedDB database it names, moneytracker by default', async () => {
    const app = new Database()
    const staging = new Database()
    await app.init({ filePath: 'app.db', persist: true })
    await staging.init({ filePath: 'staging.db', persist: true, idbName: 'moneytracker-import' })
    await app.close()
    await staging.close()
    expect(vfs.names).toEqual(['moneytracker', 'moneytracker-import'])
  })

  it('opens once in its own IndexedDB database, however many callers wait for it', async () => {
    const { initStagingDatabase, getStagingDatabase, getImportStagingRepository, closeDatabase } =
      await import('../init')
    try {
      await Promise.all([initStagingDatabase(), initStagingDatabase()])
      await initStagingDatabase()
      expect(vfs.names).toEqual(['moneytracker-import'])
      const tables = await getStagingDatabase().exec<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'import_staged%'`,
      )
      expect(tables).toHaveLength(4)
      expect(await getImportStagingRepository().files()).toEqual([])

      await closeDatabase()
      expect(() => getStagingDatabase()).toThrow(/initStagingDatabase/)
      expect(() => getImportStagingRepository()).toThrow(/initStagingDatabase/)
      await initStagingDatabase()
      expect(vfs.names).toEqual(['moneytracker-import', 'moneytracker-import'])
    } finally {
      await closeDatabase()
    }
  })

  it('closes an open still in flight', async () => {
    const { initStagingDatabase, getStagingDatabase, closeDatabase } = await import('../init')
    const opening = initStagingDatabase()
    await closeDatabase()
    await opening
    expect(() => getStagingDatabase()).toThrow(/initStagingDatabase/)
    expect(vfs.openFiles).toHaveLength(1)
    expect(vfs.openFiles[0]!.size).toBe(0)
  })
})
