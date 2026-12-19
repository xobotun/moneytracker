import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database } from '../../db/Database'
import { recalculateBalances } from '../../db/balances'
import { isLocalChange, watchLocalChanges } from '../localChange'
import { runOneSync } from '../syncRunner'
import { startAutoSyncScheduler, SYNC_AFTER_CHANGE_MS } from '../autoSyncScheduler'
import { FakeSyncBackend } from './fakes'
import { newMigratedDb, seedTag } from './helpers'
import { readSchemaVersion } from '../schemaVersion'

// What starts an automatic sync (SYNC-13.9): a user's write to a synced table, told by the
// database's write hook; never the sync's own merge, nor the rows the app works out for itself.

vi.mock('../../syncRefresh', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../syncRefresh')>()),
  announceMerge: vi.fn(),
}))

describe('isLocalChange (SYNC-13.9)', () => {
  it.each([
    ['INSERT INTO transactions (id) VALUES (?)'],
    ['  insert or replace into tags (id) values (?)'],
    ['UPDATE accounts SET name = ?, updated_at_utc = ? WHERE id = ?'],
    ['UPDATE accounts SET balance_value = ?, name = ? WHERE id = ?'],
    ['UPDATE tags SET deleted_at_utc = ?, updated_at_utc = ? WHERE id = ?'],
    ['DELETE FROM synced_settings WHERE id = ?'],
    ['INSERT INTO budgets (id, history) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET history = ?'],
    ['INSERT INTO images (id) VALUES (?)'],
    ['UPDATE "import_lines" SET state = ? WHERE id = ?'],
  ])('SYNC-13.9 a user write to a synced table counts: %s', (sql) => {
    expect(isLocalChange(sql)).toBe(true)
  })

  it.each([
    ['UPDATE accounts SET balance_value = ?, balance_scale = ? WHERE id = ?', 'a balance cache'],
    ['UPDATE accounts SET balance_value = ? WHERE id = ?', 'a balance cache'],
    ['INSERT INTO budget_counts (id) VALUES (?)', "the budgets' counts"],
    ['UPDATE budget_counts SET counted = ? WHERE id = ?', "the budgets' counts"],
    ['INSERT INTO applied_rates (id) VALUES (?)', 'a resolved rate'],
    ['INSERT INTO exchange_rates (id) VALUES (?)', 'the rates library'],
    ['DELETE FROM sync_base', 'the sync base'],
    ['INSERT INTO settings (key, value) VALUES (?, ?)', 'a device setting'],
    ['INSERT INTO migrations (version) VALUES (?)', 'a migration'],
    ['CREATE TABLE t (id TEXT)', 'a schema change'],
    ['SELECT * FROM tags', 'a read'],
  ])('SYNC-13.9 not a local change: %s (%s)', (sql) => {
    expect(isLocalChange(sql)).toBe(false)
  })
})

describe('the write hook over a real database (SYNC-13.9)', () => {
  let db: Database
  let backend: FakeSyncBackend
  const AT = '2026-12-01T09:00:00.000Z'

  beforeEach(async () => {
    localStorage.clear()
    db = await newMigratedDb()
    backend = new FakeSyncBackend()
    // Another device uploaded a tag: this device's sync merges it.
    const remote = await newMigratedDb()
    await seedTag(remote, { id: 'tag000000001', name: 'Corner bakery', created: AT, updated: AT })
    await backend.setRemote(remote, {
      device: 'Phone',
      uploadedAtUtc: AT,
      hash: await backend.hashDatabase(remote),
      migrationVersion: await readSchemaVersion(remote),
    })
  })

  afterEach(async () => {
    vi.useRealTimers()
    await db.close()
    await backend.close()
  })

  it("SYNC-13.9 a sync's merge, its seed and its sync base write no local change; a user's write after it does", async () => {
    const heard = vi.fn()
    const stop = watchLocalChanges(db, heard)

    const result = await runOneSync({ db, backend }, { wait: true })

    expect(result.kind === 'synced' && result.outcome.decision).toBe('merge')
    expect(await db.exec('SELECT id FROM tags')).toHaveLength(1) // the merge wrote it
    expect(heard).not.toHaveBeenCalled()

    await seedTag(db, { id: 'tag000000002', name: 'Night market', created: AT, updated: AT })
    expect(heard).toHaveBeenCalledOnce()
    stop()
  })

  it('SYNC-13.9 a write that changes no row is not a local change', async () => {
    const heard = vi.fn()
    const stop = watchLocalChanges(db, heard)

    await db.run('UPDATE tags SET name = ? WHERE id = ?', ['Night market', 'tag00000none'])
    expect(heard).not.toHaveBeenCalled()
    await seedTag(db, { id: 'tag000000002', name: 'Night market', created: AT, updated: AT })
    await db.run('UPDATE tags SET name = ? WHERE id = ?', ['Night bazaar', 'tag000000002'])
    expect(heard).toHaveBeenCalledTimes(2)
    stop()
  })

  it('SYNC-13.9 rebuilding the balance caches is not a local change', async () => {
    await db.run(
      `INSERT INTO accounts (id, name, balance_currency, balance_value, balance_scale, colour, icon,
                             created_at_utc, updated_at_utc)
       VALUES ('acc000000001', 'Wallet', 'EUR', 999, 2, '#888888', '{}', ?, ?)`,
      [AT, AT],
    )
    const heard = vi.fn()
    const stop = watchLocalChanges(db, heard)

    expect(await recalculateBalances(db)).toBe(1) // the stale 9.99 € became 0

    expect(heard).not.toHaveBeenCalled()
    stop()
  })

  it('SYNC-13.9 an automatic sync that merges starts no second one; a change after it does, 60 s later', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const getMetadata = vi.spyOn(backend, 'getMetadata')
    let idle!: () => void
    let settled = new Promise<void>((resolve) => (idle = resolve))
    const scheduler = startAutoSyncScheduler({
      sync: async () => (await runOneSync({ db, backend }, { wait: true })).kind !== 'failed',
      hasProvider: () => true,
      watchChanges: (onChange) => watchLocalChanges(db, onChange),
      onBusy: (busy) => {
        if (!busy) idle()
      },
      doc: Object.assign(new EventTarget(), { visibilityState: 'visible' as const }),
      win: new EventTarget(),
      nav: { onLine: true },
    })
    try {
      scheduler.opened()
      await settled
      expect(getMetadata).toHaveBeenCalledOnce()
      expect(await db.exec('SELECT id FROM tags')).toHaveLength(1)

      await vi.advanceTimersByTimeAsync(10 * SYNC_AFTER_CHANGE_MS)
      expect(getMetadata).toHaveBeenCalledOnce() // the merge set off nothing

      settled = new Promise<void>((resolve) => (idle = resolve))
      await seedTag(db, { id: 'tag000000002', name: 'Night market', created: AT, updated: AT })
      await vi.advanceTimersByTimeAsync(SYNC_AFTER_CHANGE_MS)
      await settled
      expect(getMetadata).toHaveBeenCalledTimes(2)
      expect(backend.peekMeta()?.hash).toBe(await backend.hashDatabase(db)) // uploaded
    } finally {
      scheduler.stop()
    }
  })
})
