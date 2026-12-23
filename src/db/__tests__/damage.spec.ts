import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SQLiteError } from 'wa-sqlite'
import type { Database } from '../Database'
import {
  DatabaseDamagedError,
  assertDatabaseIntact,
  checkIntegrity,
  isDamagedDatabaseError,
} from '../damage'
import { newMigratedDb } from '../../sync/__tests__/helpers'

describe('isDamagedDatabaseError (APP-13.3)', () => {
  it('APP-13.3 tells a damaged database by its SQLite code, extended codes included', () => {
    expect(isDamagedDatabaseError(new SQLiteError('database disk image is malformed', 11))).toBe(true)
    expect(isDamagedDatabaseError(new SQLiteError('file is not a database', 26))).toBe(true)
    // SQLITE_CORRUPT_VTAB (11 | 1 << 8): its primary code is SQLITE_CORRUPT.
    expect(isDamagedDatabaseError(new SQLiteError('some other words', 267))).toBe(true)
    expect(isDamagedDatabaseError(new SQLiteError('UNIQUE constraint failed: tags.id', 19))).toBe(false)
    expect(isDamagedDatabaseError(new SQLiteError('disk I/O error', 10))).toBe(false)
  })

  it("APP-13.3 tells it by SQLite's words in an error or in a page's error line", () => {
    expect(
      isDamagedDatabaseError('Could not load the transactions. database disk image is malformed'),
    ).toBe(true)
    expect(isDamagedDatabaseError('Could not load the accounts. file is not a database')).toBe(true)
    expect(isDamagedDatabaseError('Could not load the tags. malformed database schema (idx_x)')).toBe(true)
    expect(isDamagedDatabaseError(new Error('malformed database schema (idx_x)'))).toBe(true)
    const wrapped = Object.assign(new Error('wrapped'), { cause: new SQLiteError('x', 26) })
    expect(isDamagedDatabaseError(wrapped)).toBe(true)
    expect(isDamagedDatabaseError(new DatabaseDamagedError(['row 1 missing from index']))).toBe(true)
    expect(isDamagedDatabaseError('Could not load the accounts. Failed to fetch')).toBe(false)
    expect(isDamagedDatabaseError(null)).toBe(false)
  })
})

describe('checkIntegrity (APP-13.2)', () => {
  let db: Database
  beforeEach(async () => {
    db = await newMigratedDb()
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await db.close()
  })

  it('APP-13.2 a whole database passes the check', async () => {
    expect(await checkIntegrity(db)).toEqual([])
    await expect(assertDatabaseIntact(db)).resolves.toBeUndefined()
  })

  it("APP-13.2 a check that reports problems, or cannot run, fails", async () => {
    const real = db.exec.bind(db)
    const exec = vi.spyOn(db, 'exec')
    exec.mockImplementation((async (sql: string, params?: unknown[]) =>
      sql.startsWith('PRAGMA integrity_check')
        ? [{ integrity_check: 'row 1 missing from index sqlite_autoindex_accounts_1' }]
        : real(sql, params)) as Database['exec'])
    expect(await checkIntegrity(db)).toEqual([
      'row 1 missing from index sqlite_autoindex_accounts_1',
    ])
    await expect(assertDatabaseIntact(db)).rejects.toBeInstanceOf(DatabaseDamagedError)

    exec.mockRejectedValue(new SQLiteError('database disk image is malformed', 11))
    expect(await checkIntegrity(db)).toEqual(['database disk image is malformed'])
  })
})
