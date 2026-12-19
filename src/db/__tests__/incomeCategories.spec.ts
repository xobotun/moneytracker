import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { Database } from '../Database'
import { ALL_MIGRATIONS, runMigrations } from '../migrations'

describe('migration 007: income categories', () => {
  let db: Database
  beforeEach(async () => {
    db = new Database()
    await db.init()
    await runMigrations(db, ALL_MIGRATIONS)
  })
  afterEach(async () => {
    await db.close()
  })

  const insert = (id: string, isIncome: number | null) =>
    db.run(
      `INSERT INTO tags (id, kind, name, moved_at_utc, created_at_utc, updated_at_utc, is_income)
       VALUES (?, 'category', ?, '2026-11-14T00:00:00.000Z', '2026-11-14T00:00:00.000Z',
               '2026-11-14T00:00:00.000Z', ?)`,
      [id, id, isIncome],
    )

  it('adds a nullable income flag that takes only 0 and 1', async () => {
    await insert('nullnullnull', null)
    await insert('zerozerozero', 0)
    await insert('oneoneoneone', 1)
    await expect(insert('twotwotwotwo', 2)).rejects.toThrow(/CHECK/)

    const columns = await db.exec<{ name: string; type: string; notnull: number }>(
      'PRAGMA table_info(tags)',
    )
    // Later migrations append their columns after it (014: sort_order).
    const last = columns.find((c) => c.name === 'is_income')!
    expect({ name: last.name, type: last.type, notnull: last.notnull }).toEqual({
      name: 'is_income',
      type: 'INTEGER',
      notnull: 0,
    })
  })
})
