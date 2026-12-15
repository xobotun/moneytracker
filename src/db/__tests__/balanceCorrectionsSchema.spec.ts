import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { Database } from '../Database'
import { ALL_MIGRATIONS, runMigrations } from '../migrations'
import { seedAccount, seedTag } from '@/sync/__tests__/helpers'

const AT = '2026-11-29T10:00:00.000Z'

describe('migration 009: balance corrections', () => {
  let db: Database
  beforeEach(async () => {
    db = new Database()
    await db.init()
    await runMigrations(db, ALL_MIGRATIONS)
  })
  afterEach(async () => {
    await db.close()
  })

  const insert = (id: string, accountId: string) =>
    db.run(
      `INSERT INTO balance_corrections (id, account_id, balance_value, balance_scale, balance_currency,
         corrected_at_local, corrected_at_zone, created_at_utc, updated_at_utc)
       VALUES (?, ?, 12379, 2, 'USD', '2026-11-29T11:00:00.000+01:00', 'Europe/Berlin', ?, ?)`,
      [id, accountId, AT, AT],
    )

  it('ACCT-07.2 creates the table at version 9, with the affinity-keyword types', async () => {
    const versions = await db.exec<{ version: number }>(
      'SELECT version FROM migrations WHERE version = 9',
    )
    expect(versions).toEqual([{ version: 9 }])
    const columns = await db.exec<{ name: string; type: string; notnull: number }>(
      'PRAGMA table_info(balance_corrections)',
    )
    expect(columns.map((c) => [c.name, c.type, c.notnull])).toEqual([
      ['id', 'TEXT', 0],
      ['account_id', 'TEXT', 1],
      ['balance_value', 'INTEGER', 1],
      ['balance_scale', 'INTEGER', 1],
      ['balance_currency', 'TEXT', 1],
      ['corrected_at_local', 'TEXT', 1],
      ['corrected_at_zone', 'TEXT', 1],
      ['note', 'TEXT', 0],
      ['category_id', 'TEXT', 0],
      ['created_at_utc', 'TEXT', 1],
      ['updated_at_utc', 'TEXT', 1],
      ['deleted_at_utc', 'TEXT', 0],
    ])
  })

  it('refuses an unknown account, and a hard delete of an account it names', async () => {
    await expect(insert('c-1', 'nobody')).rejects.toThrow(/FOREIGN KEY/)
    await seedAccount(db, { id: 'cash', name: 'Cash', created: AT, updated: AT })
    await insert('c-1', 'cash')
    await expect(db.run(`DELETE FROM accounts WHERE id = 'cash'`)).rejects.toThrow(/FOREIGN KEY/)
  })

  it('ACCT-07.14 refuses a category that is no tag, and a hard delete of a tag a correction names', async () => {
    await seedAccount(db, { id: 'cash', name: 'Cash', created: AT, updated: AT })
    await insert('c-1', 'cash')
    const label = (id: string | null) =>
      db.run(`UPDATE balance_corrections SET category_id = ? WHERE id = 'c-1'`, [id])
    await expect(label('nothing')).rejects.toThrow(/FOREIGN KEY/)
    await seedTag(db, {
      id: 'diffs',
      name: 'Cash differences',
      kind: 'category',
      created: AT,
      updated: AT,
    })
    await label('diffs')
    await expect(db.run(`DELETE FROM tags WHERE id = 'diffs'`)).rejects.toThrow(/FOREIGN KEY/)
    await label(null)
    expect(await db.exec('SELECT category_id FROM balance_corrections')).toEqual([
      { category_id: null },
    ])
  })

  it("finds an account's live corrections by its index", async () => {
    const plan = await db.exec<{ detail: string }>(
      `EXPLAIN QUERY PLAN SELECT id FROM balance_corrections
       WHERE deleted_at_utc IS NULL AND account_id = ?
       ORDER BY substr(corrected_at_local, 1, 10), julianday(corrected_at_local), id`,
      ['cash'],
    )
    expect(plan.map((r) => r.detail).join('\n')).toMatch(/idx_balance_corrections_account/)
  })
})
