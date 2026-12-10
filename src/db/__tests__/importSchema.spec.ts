import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { Database } from '../Database'
import { ALL_MIGRATIONS, runMigrations } from '../migrations'
import { seedAccount, seedTransaction } from '@/sync/__tests__/helpers'

const AT = '2026-11-29T10:00:00.000Z'

describe('migration 010: the import tables', () => {
  let db: Database
  beforeEach(async () => {
    db = new Database()
    await db.init()
    await runMigrations(db, ALL_MIGRATIONS)
    await seedAccount(db, { id: 'acc', name: 'Revolut', created: AT, updated: AT })
    await seedTransaction(db, { id: 'tx-1', accountFrom: 'acc', created: AT, updated: AT })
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
  const insertLine = (over: Record<string, unknown> = {}) =>
    insert('import_lines', {
      id: 'line-1',
      source: 'revolut-csv',
      account_id: 'acc',
      line_key: 'Current|2026-01-02T17:41:07Z|2026-01-03T10:20:45Z|-1234|EUR',
      occurrence: 1,
      line_at_utc: '2026-01-02T17:41:07.000Z',
      state: 'imported',
      replaced_by: null,
      transaction_id: 'tx-1',
      text_match: 'lidl',
      kind: 'card_payment',
      raw: '{"Type":"Card Payment","Description":"Lidl"}',
      written: null,
      decision: null,
      created_at_utc: AT,
      updated_at_utc: AT,
      ...over,
    })
  const insertRule = (over: Record<string, unknown> = {}) =>
    insert('import_rules', {
      id: 'rule-1',
      source: null,
      account_id: null,
      pattern: '{"type":"fee"}',
      outcome: '{"category_id":"fees00000001"}',
      created_at_utc: AT,
      updated_at_utc: AT,
      ...over,
    })
  it('creates the import tables at version 10', async () => {
    const tables = await db.exec<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'import%' ORDER BY name`,
    )
    // The review in progress lives in the staging database (stagingSchema.spec.ts).
    expect(tables.map((t) => t.name)).toEqual(['import_lines', 'import_rules'])
    const versions = await db.exec<{ version: number }>(
      'SELECT version FROM migrations WHERE version = 10',
    )
    expect(versions).toEqual([{ version: 10 }])
  })

  it('indexes the lines by key, by bank text, by transaction and by account and moment', async () => {
    const indexes = await db.exec<{ sql: string }>(
      `SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'import_lines'
         AND sql IS NOT NULL ORDER BY name`,
    )
    const columns = indexes.map((i) => /\(([^)]*)\)\s*$/.exec(i.sql)![1]!.replace(/\s+/g, ' '))
    expect(columns.sort()).toEqual(
      [
        'account_id, line_at_utc',
        'source, account_id, line_key',
        'text_match',
        'transaction_id',
      ].sort(),
    )
  })

  it('keeps a line, a replaced pending line and an ignored one', async () => {
    await insertLine({ id: 'line-2', state: 'pending' })
    await insertLine({ id: 'line-1', state: 'replaced', replaced_by: 'line-2' })
    await insertLine({ id: 'line-3', occurrence: 2, state: 'skipped', transaction_id: null })
    await insertLine({
      id: 'line-4',
      state: 'joined',
      written: '{"description__auto":{"text":"Lidl"}}',
      decision: '{"records":[]}',
    })
    expect(await db.exec('SELECT id FROM import_lines')).toHaveLength(4)
  })

  it('refuses a state outside the five', async () => {
    await expect(insertLine({ state: 'matched' })).rejects.toThrow(/CHECK constraint failed/)
  })

  it('refuses a skipped line with a transaction, and any other line without one', async () => {
    await expect(insertLine({ state: 'skipped' })).rejects.toThrow(/CHECK constraint failed/)
    await expect(insertLine({ transaction_id: null })).rejects.toThrow(/CHECK constraint failed/)
  })

  it('refuses a replaced line without replaced_by, and replaced_by on any other line', async () => {
    await expect(insertLine({ state: 'replaced' })).rejects.toThrow(/CHECK constraint failed/)
    await insertLine({ id: 'line-2' })
    await expect(insertLine({ replaced_by: 'line-2' })).rejects.toThrow(/CHECK constraint failed/)
  })

  it('refuses an occurrence below 1', async () => {
    await expect(insertLine({ occurrence: 0 })).rejects.toThrow(/CHECK constraint failed/)
  })

  it('refuses raw, written or decision that is not JSON', async () => {
    await expect(insertLine({ raw: 'Card Payment,Lidl' })).rejects.toThrow(
      /CHECK constraint failed/,
    )
    await expect(insertLine({ written: 'not json' })).rejects.toThrow(/CHECK constraint failed/)
    await expect(insertLine({ decision: 'not json' })).rejects.toThrow(/CHECK constraint failed/)
  })

  it('refuses a line for an unknown account, transaction or replacement', async () => {
    await expect(insertLine({ account_id: 'nobody' })).rejects.toThrow(
      /FOREIGN KEY constraint failed/,
    )
    await expect(insertLine({ transaction_id: 'tx-none' })).rejects.toThrow(
      /FOREIGN KEY constraint failed/,
    )
    await expect(insertLine({ state: 'replaced', replaced_by: 'line-none' })).rejects.toThrow(
      /FOREIGN KEY constraint failed/,
    )
  })

  it('refuses a hard delete of an account or a transaction a line names', async () => {
    await insertLine()
    await expect(db.run(`DELETE FROM transactions WHERE id = 'tx-1'`)).rejects.toThrow(
      /FOREIGN KEY constraint failed/,
    )
    await expect(db.run(`DELETE FROM accounts WHERE id = 'acc'`)).rejects.toThrow(
      /FOREIGN KEY constraint failed/,
    )
  })

  it('keeps a rule for any source and account, and refuses one that is not JSON', async () => {
    await insertRule()
    await insertRule({ id: 'rule-2', source: 'revolut-csv', account_id: 'acc' })
    expect(await db.exec('SELECT id FROM import_rules')).toHaveLength(2)
    await expect(insertRule({ id: 'rule-3', pattern: 'fee' })).rejects.toThrow(
      /CHECK constraint failed/,
    )
    await expect(insertRule({ id: 'rule-3', outcome: 'ignore' })).rejects.toThrow(
      /CHECK constraint failed/,
    )
    await expect(insertRule({ id: 'rule-3', account_id: 'nobody' })).rejects.toThrow(
      /FOREIGN KEY constraint failed/,
    )
  })
})
