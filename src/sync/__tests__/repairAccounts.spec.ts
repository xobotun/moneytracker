import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { Database } from '../../db/Database'
import type { SyncRow, Uses } from '../types'
import { readRows } from '../rows'
import { repairAccounts } from '../repairAccounts'
import { newMigratedDb, seedAccount, seedTag, seedTransaction } from './helpers'

// repairAccounts on one database holding the merged state, with hand-made
// snapshots of what each side had before the merge. A device refuses to
// delete an account that live transactions or corrections use (ACCT-11.2,
// ACCT-11.3), so a live use of a deleted account came from the other side:
// the sync brings the account back when the side holding its tombstone did
// not have that use (ruling B2).

const CUT = '2026-05-01T00:00:00.000Z'
const T1 = '2026-05-05T00:00:00.000Z'
const T2 = '2026-05-06T00:00:00.000Z'
const AFTER_T1 = '2026-05-05T00:00:00.001Z'
const AFTER_T2 = '2026-05-06T00:00:00.001Z'

describe('repairAccounts', () => {
  let db: Database

  beforeEach(async () => {
    db = await newMigratedDb()
  })

  afterEach(async () => {
    await db.close()
  })

  /** An account, deleted at `deleted` when given. */
  async function account(id: string, opts: { deleted?: string; group?: string } = {}) {
    await seedAccount(db, { id, name: id, created: CUT, updated: opts.deleted ?? CUT })
    if (opts.group) {
      await db.run('UPDATE accounts SET grouping_id = ? WHERE id = ?', [opts.group, id])
    }
    if (opts.deleted) {
      await db.run('UPDATE accounts SET deleted_at_utc = ? WHERE id = ?', [opts.deleted, id])
    }
  }

  /** A 1.00 USD expense from `from`, deleted at `deleted` when given. */
  async function expense(id: string, from: string, deleted?: string) {
    await seedTransaction(db, { id, accountFrom: from, created: CUT, updated: deleted ?? CUT })
    if (deleted) {
      await db.run('UPDATE transactions SET deleted_at_utc = ? WHERE id = ?', [deleted, id])
    }
  }

  async function correction(id: string, accountId: string) {
    await db.run(
      `INSERT INTO balance_corrections (id, account_id, balance_value, balance_scale,
         balance_currency, corrected_at_local, corrected_at_zone, created_at_utc, updated_at_utc)
       VALUES (?, ?, 5000, 2, 'USD', '2026-05-02T09:00:00.000+00:00', 'UTC', ?, ?)`,
      [id, accountId, CUT, CUT],
    )
  }

  /**
   * One side's accounts before the merge: the merged rows, with `changes`
   * applied to the rows that side had otherwise (null: the side lacked the row).
   */
  async function side(changes: Record<string, Partial<SyncRow> | null> = {}) {
    const map = new Map<string, SyncRow>()
    for (const row of await readRows(db, 'accounts')) map.set(row.id as string, row)
    for (const [id, change] of Object.entries(changes)) {
      if (change === null) map.delete(id)
      else map.set(id, { ...map.get(id)!, ...change })
    }
    return map
  }

  /** The live uses a side had of the accounts it held deleted: account id → `<table>:<id>`. */
  const usesOf = (list: Record<string, string[]> = {}): Uses =>
    new Map(Object.entries(list).map(([id, users]) => [id, new Set(users)]))

  const repair = (
    local: Map<string, SyncRow>,
    remote: Map<string, SyncRow>,
    uses: { local?: Record<string, string[]>; remote?: Record<string, string[]> } = {},
  ) =>
    db.transaction((tx) =>
      repairAccounts(tx, {
        local: { accounts: local, accountUses: usesOf(uses.local) },
        remote: { accounts: remote, accountUses: usesOf(uses.remote) },
      }),
    )

  const accountRow = async (id: string) =>
    (await db.exec('SELECT * FROM accounts WHERE id = ?', [id]))[0]!

  it('ACCT-11.6 SYNC-07.3 restores an account deleted on one side that the other side recorded 2 expenses on, and reports it', async () => {
    // The other device deleted the unused Cash; this one, offline, spent from it twice.
    await account('cash', { deleted: T1 })
    await expense('t1', 'cash')
    await expense('t2', 'cash')
    const local = await side({ cash: { deleted_at_utc: null, name: 'Cash AMD', updated_at_utc: CUT } })
    const remote = await side()

    const conflicts = await repair(local, remote)

    expect(await accountRow('cash')).toMatchObject({
      name: 'Cash AMD',
      deleted_at_utc: null,
      updated_at_utc: AFTER_T1,
    })
    expect(conflicts).toEqual([
      {
        table: 'accounts',
        primaryKey: 'cash',
        local: local.get('cash'),
        remote: remote.get('cash'),
        winner: 'local',
        resolution: 'delete-undone',
      },
    ])
  })

  it('ACCT-11.6 SYNC-07.2 restores an account with its plain tags at the end of their merge chains', async () => {
    // This device had Cash tagged K; the other merged K into L (its Cash then
    // named L, and the merge's redirect moved it there) and deleted Cash.
    await seedTag(db, { id: 'l', name: 'L', kind: 'tag', created: CUT, updated: CUT })
    await seedTag(db, { id: 'k', name: 'K', kind: 'tag', created: CUT, updated: T1, deleted: T1 })
    await db.run("UPDATE tags SET merged_into_id = 'l' WHERE id = 'k'")
    await account('cash', { deleted: T1 })
    await db.run(`UPDATE accounts SET tags = '["l"]' WHERE id = 'cash'`)
    await expense('t1', 'cash')
    const local = await side({ cash: { deleted_at_utc: null, tags: '["k"]', updated_at_utc: CUT } })

    await repair(local, await side())

    expect(await accountRow('cash')).toMatchObject({ deleted_at_utc: null, tags: '["l"]' })
  })

  it('ACCT-11.6 SYNC-07.2 follows a merge chain to its end, and leaves a tags value that is not a list as it is', async () => {
    // K was merged into M, and M into L; Odd's tags are not a list.
    await seedTag(db, { id: 'l', name: 'L', kind: 'tag', created: CUT, updated: CUT })
    await seedTag(db, { id: 'm', name: 'M', kind: 'tag', created: CUT, updated: T1, deleted: T1 })
    await seedTag(db, { id: 'k', name: 'K', kind: 'tag', created: CUT, updated: T1, deleted: T1 })
    await db.run("UPDATE tags SET merged_into_id = 'l' WHERE id = 'm'")
    await db.run("UPDATE tags SET merged_into_id = 'm' WHERE id = 'k'")
    await account('cash', { deleted: T1 })
    await account('odd', { deleted: T1 })
    await expense('t1', 'cash')
    await expense('t2', 'odd')
    const local = await side({
      cash: { deleted_at_utc: null, tags: '["k","l"]', updated_at_utc: CUT },
      odd: { deleted_at_utc: null, tags: '{"first":"k"}', updated_at_utc: CUT },
    })

    await repair(local, await side())

    expect(await accountRow('cash')).toMatchObject({ deleted_at_utc: null, tags: '["l"]' })
    expect(await accountRow('odd')).toMatchObject({ deleted_at_utc: null, tags: '{"first":"k"}' })
  })

  it('ACCT-11.6 keeps the live row’s own time when that is later than the delete', async () => {
    await account('cash', { deleted: T1 })
    await expense('t1', 'cash')
    const remote = await side({ cash: { deleted_at_utc: null, name: 'Petty cash', updated_at_utc: T2 } })

    const conflicts = await repair(await side(), remote)

    expect(await accountRow('cash')).toMatchObject({
      name: 'Petty cash',
      deleted_at_utc: null,
      updated_at_utc: T2,
    })
    expect(conflicts).toEqual([
      expect.objectContaining({ primaryKey: 'cash', winner: 'remote', resolution: 'delete-undone' }),
    ])
  })

  it('ACCT-11.6 leaves deleted an account that nothing live uses', async () => {
    await account('cash', { deleted: T1 })
    await expense('t1', 'cash', T1)
    const local = await side({ cash: { deleted_at_utc: null, updated_at_utc: CUT } })
    const before = db.mutationCounter

    expect(await repair(local, await side())).toEqual([])
    expect(await accountRow('cash')).toMatchObject({ deleted_at_utc: T1 })
    expect(db.mutationCounter).toBe(before)
  })

  it('ACCT-11.6 restores an account that only a live balance correction on the other side uses', async () => {
    await account('cash', { deleted: T1 })
    await correction('c1', 'cash')
    const local = await side({ cash: { deleted_at_utc: null, updated_at_utc: CUT } })

    const conflicts = await repair(local, await side())

    expect(await accountRow('cash')).toMatchObject({ deleted_at_utc: null, updated_at_utc: AFTER_T1 })
    expect(conflicts).toEqual([
      expect.objectContaining({ table: 'accounts', primaryKey: 'cash', resolution: 'delete-undone' }),
    ])
  })

  it('ACCT-11.6 restores an account the other side moved a transfer onto', async () => {
    // The deleting side had t1 live, as a transfer between two other accounts.
    await account('cash', { deleted: T1 })
    await account('bank')
    await expense('t1', 'bank')
    await db.run("UPDATE transactions SET account_id__to = 'cash' WHERE id = 't1'")
    const local = await side({ cash: { deleted_at_utc: null, updated_at_utc: CUT } })

    const conflicts = await repair(local, await side(), { remote: {} })

    expect(await accountRow('cash')).toMatchObject({ deleted_at_utc: null })
    expect(conflicts.map((c) => c.primaryKey)).toEqual(['cash'])
  })

  it('ACCT-11.6 leaves an account deleted again after a restore when the other side added no row', async () => {
    // Restored at AFTER_T1; the other device then deleted its two rows and
    // the account (the store's guards allow it); this one added nothing.
    await account('cash', { deleted: T2 })
    await expense('t1', 'cash', T2)
    await expense('t2', 'cash', T2)
    const local = await side({ cash: { deleted_at_utc: null, updated_at_utc: AFTER_T1 } })

    expect(await repair(local, await side())).toEqual([])
    expect(await accountRow('cash')).toMatchObject({ deleted_at_utc: T2 })
  })

  it('ACCT-11.6 leaves an account deleted when the deleting side had its live uses in view', async () => {
    // Past the store's guard (a repository-level delete): the deleting side
    // still had t1 and c1 live on the account.
    await account('cash', { deleted: T1 })
    await expense('t1', 'cash')
    await correction('c1', 'cash')
    const local = await side({ cash: { deleted_at_utc: null, updated_at_utc: CUT } })

    const conflicts = await repair(local, await side(), {
      remote: { cash: ['transactions:t1', 'balance_corrections:c1'] },
    })

    expect(conflicts).toEqual([])
    expect(await accountRow('cash')).toMatchObject({ deleted_at_utc: T1 })
  })

  it('ACCT-11.6 restores an account again when the other side recorded another row after its second delete, as a new conflict', async () => {
    // Restored at AFTER_T1; the other device deleted t1 and the account again
    // at T2, while this one, offline, recorded t2 on it.
    await account('cash', { deleted: T2 })
    await expense('t1', 'cash', T2)
    await expense('t2', 'cash')
    const local = await side({ cash: { deleted_at_utc: null, updated_at_utc: AFTER_T1 } })

    const conflicts = await repair(local, await side())

    expect(await accountRow('cash')).toMatchObject({ deleted_at_utc: null, updated_at_utc: AFTER_T2 })
    expect(conflicts).toEqual([
      expect.objectContaining({ primaryKey: 'cash', winner: 'local', resolution: 'delete-undone' }),
    ])
  })

  it('ACCT-11.6 leaves an account deleted when both sides held its tombstone', async () => {
    await account('cash', { deleted: T1 })
    await expense('t1', 'cash')
    const local = await side({ cash: { deleted_at_utc: T2, updated_at_utc: T2 } })

    expect(await repair(local, await side())).toEqual([])
    expect(await accountRow('cash')).toMatchObject({ deleted_at_utc: T1 })
  })

  it('ACCT-11.6 leaves deleted an account named only by a budget’s rule', async () => {
    await account('joint', { deleted: T1 })
    await db.run(
      `INSERT INTO budgets (id, name, history, created_at_utc, updated_at_utc)
       VALUES ('food', 'Food', ?, ?, ?)`,
      [
        JSON.stringify([{ from: '2026-04-01', set: { rule: { kind: 'account', id: 'joint' } } }]),
        CUT,
        CUT,
      ],
    )
    const local = await side({ joint: { deleted_at_utc: null, updated_at_utc: CUT } })

    expect(await repair(local, await side())).toEqual([])
    expect(await accountRow('joint')).toMatchObject({ deleted_at_utc: T1 })
  })

  it('ACCT-11.6 restores an account whose group was deleted meanwhile; it keeps the group, which stays deleted (shown ungrouped, ACCT-05.8)', async () => {
    await db.run(
      `INSERT INTO account_groupings (id, name, colour, icon, created_at_utc, updated_at_utc, deleted_at_utc)
       VALUES ('daily', 'Daily', '#000000', '{"kind":"set","set":"pi","name":"wallet"}', ?, ?, ?)`,
      [CUT, T1, T1],
    )
    await account('cash', { deleted: T1, group: 'daily' })
    await expense('t1', 'cash')
    const local = await side({ cash: { deleted_at_utc: null, updated_at_utc: CUT } })

    await repair(local, await side())

    expect(await accountRow('cash')).toMatchObject({ deleted_at_utc: null, grouping_id: 'daily' })
    expect(
      (await db.exec("SELECT deleted_at_utc FROM account_groupings WHERE id = 'daily'"))[0],
    ).toEqual({ deleted_at_utc: T1 })
  })
})
