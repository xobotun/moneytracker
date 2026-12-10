import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { Database } from '../Database'
import { ALL_MIGRATIONS, runMigrations } from '../migrations'

const AT = '2026-12-10T10:00:00.000Z'

describe('migration 011: synced settings', () => {
  let db: Database
  beforeEach(async () => {
    db = new Database()
    await db.init()
    await runMigrations(db, ALL_MIGRATIONS)
  })
  afterEach(async () => {
    await db.close()
  })

  it('TZ-16.1 creates the table at version 11, with the affinity-keyword types', async () => {
    const versions = await db.exec<{ version: number }>(
      'SELECT version FROM migrations WHERE version = 11',
    )
    expect(versions).toEqual([{ version: 11 }])
    const columns = await db.exec<{ name: string; type: string; notnull: number; pk: number }>(
      'PRAGMA table_info(synced_settings)',
    )
    expect(columns.map((c) => [c.name, c.type, c.notnull, c.pk])).toEqual([
      ['id', 'TEXT', 0, 1],
      ['key', 'TEXT', 1, 0],
      ['value', 'TEXT', 1, 0],
      ['created_at_utc', 'TEXT', 1, 0],
      ['updated_at_utc', 'TEXT', 1, 0],
      ['deleted_at_utc', 'TEXT', 0, 0],
    ])
  })

  it('TZ-16.1 seeds no rows and references no table', async () => {
    expect(await db.exec('SELECT * FROM synced_settings')).toEqual([])
    expect(await db.exec('PRAGMA foreign_key_list(synced_settings)')).toEqual([])
  })

  it('TZ-16.1 refuses a value that is not JSON', async () => {
    await expect(
      db.run(
        `INSERT INTO synced_settings (id, key, value, created_at_utc, updated_at_utc)
         VALUES ('x', 'time.homeZone', 'Asia/Tbilisi', ?, ?)`,
        [AT, AT],
      ),
    ).rejects.toThrow()
    await db.run(
      `INSERT INTO synced_settings (id, key, value, created_at_utc, updated_at_utc)
       VALUES ('x', 'time.homeZone', '"Asia/Tbilisi"', ?, ?)`,
      [AT, AT],
    )
  })
})
