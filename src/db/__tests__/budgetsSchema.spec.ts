import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { Database } from '../Database'
import { ALL_MIGRATIONS, runMigrations } from '../migrations'
import { seedAccount, seedTransaction } from '@/sync/__tests__/helpers'

const AT = '2026-11-14T00:00:00.000Z'
const ICON = '{"kind":"set","set":"pi","name":"wallet"}'

describe('migration 008: the budget tables', () => {
  let db: Database
  beforeEach(async () => {
    db = new Database()
    await db.init()
    await runMigrations(db, ALL_MIGRATIONS)
  })
  afterEach(async () => {
    await db.close()
  })

  const insertPeriod = (id: string, history = '[]') =>
    db.run(
      `INSERT INTO budget_periods (id, name, history, created_at_utc, updated_at_utc)
       VALUES (?, 'Month', ?, ?, ?)`,
      [id, history, AT, AT],
    )
  const insertGroup = (id: string, history = '[]') =>
    db.run(
      `INSERT INTO budget_groups (id, name, icon, colour, history, created_at_utc, updated_at_utc)
       VALUES (?, 'Household', ?, '#00ff00', ?, ?, ?)`,
      [id, ICON, history, AT, AT],
    )
  const insertBudget = (id: string, history = '[]') =>
    db.run(
      `INSERT INTO budgets (id, name, history, created_at_utc, updated_at_utc)
       VALUES (?, 'Food', ?, ?, ?)`,
      [id, history, AT, AT],
    )
  const insertOverride = (id: string, force: string) =>
    db.run(
      `INSERT INTO budget_overrides (id, budget_id, transaction_id, force, created_at_utc, updated_at_utc)
       VALUES (?, 'budget000001', 'tx-1', ?, ?, ?)`,
      [id, force, AT, AT],
    )
  const insertMove = (
    id: string,
    from: { budget: string | null; day: string | null },
    to: { budget: string | null; day: string | null },
  ) =>
    db.run(
      `INSERT INTO budget_moves (id, made_on, budget_id__from, budget_id__to,
                                 period_date__from, period_date__to,
                                 amount_value, amount_scale, amount_currency,
                                 created_at_utc, updated_at_utc)
       VALUES (?, '2026-11-14', ?, ?, ?, ?, 5000, 2, 'EUR', ?, ?)`,
      [id, from.budget, to.budget, from.day, to.day, AT, AT],
    )
  const insertCount = (transactionId: string) =>
    db.run(
      `INSERT INTO budget_counts (id, counted, not_counted, created_at_utc, updated_at_utc)
       VALUES (?, '["budget000001"]', '[]', ?, ?)`,
      [transactionId, AT, AT],
    )
  const seedTransactionRow = async () => {
    await seedAccount(db, { id: 'acc', name: 'Cash', created: AT, updated: AT })
    await seedTransaction(db, { id: 'tx-1', accountFrom: 'acc', created: AT, updated: AT })
  }

  it('creates the six budget tables at version 8', async () => {
    const tables = await db.exec<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'budget%' ORDER BY name`,
    )
    expect(tables.map((t) => t.name)).toEqual([
      'budget_counts',
      'budget_groups',
      'budget_moves',
      'budget_overrides',
      'budget_periods',
      'budgets',
    ])
    const versions = await db.exec<{ version: number }>(
      'SELECT version FROM migrations WHERE version = 8',
    )
    expect(versions).toEqual([{ version: 8 }])
  })

  it('refuses a history that is not JSON', async () => {
    await insertPeriod('period000001')
    await insertGroup('group0000001')
    await insertBudget('budget000001')
    await expect(insertPeriod('period000002', 'not json')).rejects.toThrow(
      /CHECK constraint failed/,
    )
    await expect(insertGroup('group0000002', 'not json')).rejects.toThrow(/CHECK constraint failed/)
    await expect(insertBudget('budget000002', 'not json')).rejects.toThrow(
      /CHECK constraint failed/,
    )
  })

  it('refuses a force other than in or out', async () => {
    await insertBudget('budget000001')
    await seedTransactionRow()
    await insertOverride('override-in', 'in')
    await insertOverride('override-out', 'out')
    await expect(insertOverride('override-maybe', 'maybe')).rejects.toThrow(
      /CHECK constraint failed/,
    )
  })

  it('refuses a move side with a budget and no day', async () => {
    await insertBudget('budget000001')
    const outside = { budget: null, day: null }
    await insertMove('move-1', { budget: 'budget000001', day: '2026-11-01' }, outside)
    await insertMove('move-2', outside, { budget: 'budget000001', day: '2026-11-01' })
    await expect(
      insertMove('move-3', { budget: 'budget000001', day: null }, outside),
    ).rejects.toThrow(/CHECK constraint failed/)
    await expect(
      insertMove('move-4', outside, { budget: 'budget000001', day: null }),
    ).rejects.toThrow(/CHECK constraint failed/)
    await expect(insertMove('move-5', outside, outside)).rejects.toThrow(/CHECK constraint failed/)
  })

  it('refuses a count for a transaction that does not exist', async () => {
    await seedTransactionRow()
    await insertCount('tx-1')
    await expect(insertCount('tx-missing')).rejects.toThrow(/FOREIGN KEY constraint failed/)
  })
})
