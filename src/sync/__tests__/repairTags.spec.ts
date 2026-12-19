import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { settings, tagRule } from '@/budgets/__tests__/fixtures'
import type { Database, SqlExecutor } from '../../db/Database'
import type { SyncRow, Uses } from '../types'
import type { TagKind } from '../../db/types'
import { readRows } from '../rows'
import { repairTags, type TagSnapshot } from '../repairTags'
import { newMigratedDb, seedTag } from './helpers'

// repairTags on one database holding the merged state, with hand-made
// snapshots of what each side had before the merge.

const CUT = '2026-05-01T00:00:00.000Z'
const T1 = '2026-05-05T00:00:00.000Z'
const T2 = '2026-05-06T00:00:00.000Z'
const T3 = '2026-05-07T00:00:00.000Z'

describe('repairTags', () => {
  let db: Database

  beforeEach(async () => {
    db = await newMigratedDb()
  })

  afterEach(async () => {
    await db.close()
  })

  /** A tag (a category unless `kind`), live unless `deleted`; `moved` defaults to `updated` (the last change was a move). */
  async function tag(
    id: string,
    opts: {
      kind?: TagKind
      parent?: string
      updated?: string
      moved?: string
      deleted?: string
      mergedInto?: string
    } = {},
  ): Promise<void> {
    // Rows of a merged state may point at tags seeded after them: foreign keys
    // are off for the insert (turning them on again checks nothing).
    await db.run('PRAGMA foreign_keys = OFF')
    await seedTag(db, {
      id,
      name: id,
      kind: opts.kind ?? 'category',
      parentId: opts.parent ?? null,
      mergedIntoId: opts.mergedInto ?? null,
      created: CUT,
      updated: opts.updated ?? opts.deleted ?? CUT,
      moved: opts.moved,
      deleted: opts.deleted ?? null,
    })
    await db.run('PRAGMA foreign_keys = ON')
  }

  async function txn(
    id: string,
    opts: {
      tags?: unknown
      categories?: unknown
      merchant?: string
      location?: string
      journey?: string
      deleted?: string
    } = {},
  ): Promise<void> {
    await db.run(
      `INSERT INTO transactions (id, amount_value__from, amount_scale__from, amount_currency__from,
         amount_value__to, amount_scale__to, amount_currency__to,
         transaction_at_local, transaction_at_zone, tags, categories, merchant_id,
         location_id, journey_id, created_at_utc, updated_at_utc, deleted_at_utc)
       VALUES (?, 100, 2, 'EUR', 100, 2, 'EUR', '2026-05-01T09:00:00.000+00:00', 'UTC',
               ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        JSON.stringify(opts.tags ?? []),
        JSON.stringify(opts.categories ?? []),
        opts.merchant ?? null,
        opts.location ?? null,
        opts.journey ?? null,
        CUT,
        opts.deleted ?? CUT,
        opts.deleted ?? null,
      ],
    )
  }

  /** A category part of the whole 1.00 EUR. */
  const part = (categoryId: string) => ({
    category_id: categoryId,
    amount_value__from: 100,
    amount_scale__from: 2,
    amount_value__to: 100,
    amount_scale__to: 2,
  })

  /**
   * One side's tags before the merge: the merged rows, with `changes` applied
   * to the rows that side had otherwise (null: the side lacked the row).
   */
  async function side(changes: Record<string, Partial<SyncRow> | null> = {}): Promise<TagSnapshot> {
    const map = new Map<string, SyncRow>()
    for (const row of await readRows(db, 'tags')) map.set(row.id as string, row)
    for (const [id, change] of Object.entries(changes)) {
      if (change === null) map.delete(id)
      else map.set(id, { ...map.get(id)!, ...change })
    }
    return map
  }

  /** The live uses a side had of the tags it held deleted: tag id → transaction ids. */
  type UseList = Record<string, string[]>

  const usesOf = (list: UseList = {}): Uses =>
    new Map(
      Object.entries(list).map(([id, users]) => [id, new Set(users.map((t) => `transactions:${t}`))]),
    )

  const repair = (
    local: TagSnapshot,
    remote: TagSnapshot,
    uses: { local?: UseList; remote?: UseList } = {},
  ) =>
    db.transaction((tx) =>
      repairTags(tx, {
        local: { tags: local, tagUses: usesOf(uses.local) },
        remote: { tags: remote, tagUses: usesOf(uses.remote) },
      }),
    )

  const tagRow = async (id: string) => (await db.exec('SELECT * FROM tags WHERE id = ?', [id]))[0]!

  const parents = async () =>
    Object.fromEntries(
      (
        await db.exec<{ id: string; parent_id: string | null }>('SELECT id, parent_id FROM tags')
      ).map((r) => [r.id, r.parent_id]),
    )

  it('returns no conflicts and writes nothing when there is nothing to repair', async () => {
    await tag('food')
    await tag('fruit', { parent: 'food' })
    await tag('old', { deleted: T1 })
    await txn('t1', { tags: ['food'] })
    const before = db.mutationCounter

    expect(await repair(await side(), await side())).toEqual([])
    expect(db.mutationCounter).toBe(before)
  })

  it('lifts to the nearest live ancestor, or the top level', async () => {
    await tag('root')
    await tag('gone1', { parent: 'root', deleted: T1 })
    await tag('gone2', { parent: 'gone1', deleted: T1 })
    await tag('deep', { parent: 'gone2', updated: T2 })
    await tag('orphanParent', { deleted: T1 })
    await tag('orphan', { parent: 'orphanParent', updated: T2 })
    // A deleted tag under a deleted one is left alone: nobody sees it.
    await tag('deadChild', { parent: 'gone1', deleted: T1 })

    expect(await repair(await side(), await side())).toEqual([])

    expect(await tagRow('deep')).toMatchObject({ parent_id: 'root', updated_at_utc: T2 })
    expect(await tagRow('orphan')).toMatchObject({ parent_id: null, updated_at_utc: T2 })
    expect(await tagRow('deadChild')).toMatchObject({ parent_id: 'gone1' })
  })

  it('TAGS-16.4 a lifted tag loses its stale position', async () => {
    await tag('root')
    await tag('gone', { parent: 'root', deleted: T1 })
    await tag('deep', { parent: 'gone', updated: T2 })
    await db.run("UPDATE tags SET sort_order = 3 WHERE id = 'deep'")

    expect(await repair(await side(), await side())).toEqual([])

    expect(await tagRow('deep')).toMatchObject({ parent_id: 'root', sort_order: null, updated_at_utc: T2 })
  })

  it('TAGS-16.4 a tag whose loop is undone loses its stale position', async () => {
    await tag('p')
    await tag('a', { parent: 'b', updated: T1 })
    await tag('b', { parent: 'c', updated: T2 })
    await tag('c', { parent: 'a', updated: T3 })
    await db.run("UPDATE tags SET sort_order = 4 WHERE id = 'c'")
    const local = await side({ c: { parent_id: 'p', updated_at_utc: CUT } })
    const remote = await side({ a: { parent_id: null, updated_at_utc: CUT } })

    await repair(local, remote)

    expect(await tagRow('c')).toMatchObject({ parent_id: 'p', sort_order: null })
  })

  it('undoes a three-tag loop at its latest move', async () => {
    await tag('p')
    await tag('a', { parent: 'b', updated: T1 })
    await tag('b', { parent: 'c', updated: T2 })
    await tag('c', { parent: 'a', updated: T3 })
    // C's move came from the remote; this device had C under P.
    const local = await side({ c: { parent_id: 'p', updated_at_utc: CUT } })
    const remote = await side({ a: { parent_id: null, updated_at_utc: CUT } })

    const conflicts = await repair(local, remote)

    expect(await parents()).toMatchObject({ a: 'b', b: 'c', c: 'p' })
    expect(conflicts).toEqual([
      {
        table: 'tags',
        primaryKey: 'c',
        local: local.get('c'),
        remote: remote.get('c'),
        winner: 'local',
        resolution: 'loop-undone',
      },
    ])
    expect(((await tagRow('c')).updated_at_utc as string) > T3).toBe(true)
  })

  it('puts the undone tag at the top level when the other side lacks it', async () => {
    await tag('a', { parent: 'b', updated: T1 })
    await tag('b', { parent: 'a', updated: T2 })
    // B was created on the remote, under A.
    const local = await side({ b: null })

    const conflicts = await repair(local, await side())

    expect(await parents()).toMatchObject({ a: 'b', b: null })
    expect(conflicts).toEqual([
      expect.objectContaining({ primaryKey: 'b', local: {}, winner: 'local' }),
    ])
  })

  it('takes the remote parent when the local row won', async () => {
    await tag('q')
    await tag('a', { parent: 'b', updated: T1 })
    await tag('b', { parent: 'a', updated: T2 })
    const remote = await side({ b: { parent_id: 'q', updated_at_utc: CUT } })

    const conflicts = await repair(await side(), remote)

    expect(await parents()).toMatchObject({ a: 'b', b: 'q' })
    expect(conflicts).toEqual([expect.objectContaining({ primaryKey: 'b', winner: 'remote' })])
  })

  it('breaks a tie on moved_at_utc by the greatest id', async () => {
    await tag('p')
    await tag('a', { parent: 'b', updated: T1 })
    await tag('b', { parent: 'a', updated: T1 })
    const local = await side({
      a: { parent_id: 'p', moved_at_utc: CUT, updated_at_utc: CUT },
      b: { parent_id: 'p', moved_at_utc: CUT, updated_at_utc: CUT },
    })

    const conflicts = await repair(local, await side())

    expect(await parents()).toMatchObject({ a: 'b', b: 'p' })
    expect(conflicts.map((c) => c.primaryKey)).toEqual(['b'])
  })

  it('undoes a loop at the tag moved last, not at the one changed last', async () => {
    await tag('p')
    // A was moved first and renamed afterwards; B was moved last.
    await tag('a', { parent: 'b', moved: T1, updated: T3 })
    await tag('b', { parent: 'a', moved: T2, updated: T2 })
    const local = await side({ b: { parent_id: 'p', moved_at_utc: CUT, updated_at_utc: CUT } })

    const conflicts = await repair(local, await side())

    expect(await parents()).toMatchObject({ a: 'b', b: 'p' })
    expect(conflicts.map((c) => c.primaryKey)).toEqual(['b'])
    // The undo is a repair, not a user's move: only updated_at_utc is bumped.
    const b = await tagRow('b')
    expect(b.moved_at_utc).toBe(T2)
    expect((b.updated_at_utc as string) > T2).toBe(true)
  })

  it('moves the undone tag to the top level when its other-side parent keeps a loop', async () => {
    await tag('a', { parent: 'b', updated: T1 })
    await tag('b', { parent: 'c', updated: T2 })
    await tag('c', { parent: 'a', updated: T3 })
    // On this device C sat under B: going back there still loops (B → C → B).
    const local = await side({ c: { parent_id: 'b', updated_at_utc: CUT } })

    const conflicts = await repair(local, await side())

    expect(await parents()).toMatchObject({ a: 'b', b: 'c', c: null })
    expect(conflicts.map((c) => c.primaryKey)).toEqual(['c'])
  })

  it('resolves the other-side parent through merges and deletions', async () => {
    await tag('root')
    await tag('gone', { parent: 'root', deleted: T1 })
    await tag('target')
    await tag('merged', { mergedInto: 'target', deleted: T1 })
    await tag('a', { parent: 'b', updated: T1 })
    await tag('b', { parent: 'a', updated: T2 })
    await tag('c', { parent: 'd', updated: T1 })
    await tag('d', { parent: 'c', updated: T2 })
    // On this device B sat under a tag since deleted, D under one since merged.
    const local = await side({
      b: { parent_id: 'gone', updated_at_utc: CUT },
      d: { parent_id: 'merged', updated_at_utc: CUT },
    })

    await repair(local, await side())

    expect(await parents()).toMatchObject({ b: 'root', d: 'target' })
  })

  it('restores the latest tag of a merge cycle and redirects the others to it', async () => {
    await tag('x', { mergedInto: 'y', deleted: T1 })
    await tag('y', { mergedInto: 'z', deleted: T3 })
    await tag('z', { mergedInto: 'x', deleted: T2 })
    await tag('child', { parent: 'z' })
    await txn('t1', { tags: ['x', 'z'], merchant: 'z', categories: [part('x')] })
    // This device merged Y into Z; on the remote Y is live, and got X's name
    // as a synonym when X was merged into it there.
    const remote = await side({
      y: { merged_into_id: null, deleted_at_utc: null, updated_at_utc: CUT, synonyms: '["x"]' },
    })

    const conflicts = await repair(await side(), remote)

    // Y comes back as the remote had it, one millisecond after the cycle's
    // latest change — the same row on every device that restores it.
    expect(await tagRow('y')).toMatchObject({
      merged_into_id: null,
      deleted_at_utc: null,
      synonyms: '["x"]',
      updated_at_utc: '2026-05-07T00:00:00.001Z',
    })
    expect(await tagRow('x')).toMatchObject({ merged_into_id: 'y' })
    expect(await tagRow('z')).toMatchObject({ merged_into_id: 'x' })
    expect(await tagRow('child')).toMatchObject({ parent_id: 'y' })
    const t1 = (await db.exec('SELECT * FROM transactions'))[0]!
    expect(t1).toMatchObject({ tags: '["y"]', merchant_id: 'y' })
    expect(JSON.parse(t1.categories as string)).toEqual([part('y')])
    expect(conflicts).toEqual([
      expect.objectContaining({ primaryKey: 'y', resolution: 'loop-undone', winner: 'remote' }),
    ])
  })

  it('restores the merged row of a cycle’s tag that no side had live', async () => {
    await tag('x', { mergedInto: 'y', deleted: T1 })
    await tag('y', { mergedInto: 'x', deleted: T2 })
    await db.run(`UPDATE tags SET synonyms = '["kept"]' WHERE id = 'y'`)

    await repair(await side(), await side())

    expect(await tagRow('y')).toMatchObject({
      merged_into_id: null,
      deleted_at_utc: null,
      synonyms: '["kept"]',
      updated_at_utc: '2026-05-06T00:00:00.001Z',
    })
  })

  describe('the stamp of a merge-cycle restore', () => {
    // X merged into Y on this device (T1), Y into X on the other (T2, the
    // later merge): Y is restored as this device has it.
    beforeEach(async () => {
      await tag('x', { mergedInto: 'y', deleted: T1 })
      await tag('y', { mergedInto: 'x', deleted: T2 })
    })
    const liveY = (change: Partial<SyncRow>) =>
      side({ y: { merged_into_id: null, deleted_at_utc: null, ...change } })

    it('is one millisecond after the cycle’s latest change when the live row is older', async () => {
      await repair(await liveY({ updated_at_utc: T1 }), await side())

      expect(await tagRow('y')).toMatchObject({ updated_at_utc: '2026-05-06T00:00:00.001Z' })
    })

    it('is the live row’s own time when that is later, so the edit it carries stays newest', async () => {
      await repair(await liveY({ name: 'labour', updated_at_utc: T3 }), await side())

      expect(await tagRow('y')).toMatchObject({
        name: 'labour',
        deleted_at_utc: null,
        updated_at_utc: T3,
      })
    })

    it('stays the same when the live row is a restore already', async () => {
      // The other device met the cycle first and uploaded its restore.
      const restoredAt = '2026-05-06T00:00:00.001Z'
      await repair(await liveY({ updated_at_utc: restoredAt }), await side())

      expect(await tagRow('y')).toMatchObject({ updated_at_utc: restoredAt })
    })
  })

  it('redirects any number of merged tags in the same number of statements', async () => {
    async function statementsFor(count: number): Promise<number> {
      await db.close()
      db = await newMigratedDb()
      await tag('target')
      for (let i = 0; i < count; i++) {
        await tag(`m${i}`, { mergedInto: 'target', deleted: T1 })
        await txn(`t${i}`, { tags: [`m${i}`], merchant: `m${i}`, categories: [part(`m${i}`)] })
      }
      let statements = 0
      const counted = (tx: SqlExecutor): SqlExecutor => ({
        exec: (sql, params) => {
          statements++
          return tx.exec(sql, params)
        },
        run: (sql, params) => {
          statements++
          return tx.run(sql, params)
        },
      })
      const snapshot = await side()
      const sides = { tags: snapshot, tagUses: usesOf() }
      await db.transaction((tx) => repairTags(counted(tx), { local: sides, remote: sides }))
      const rows = await db.exec<{ tags: string }>('SELECT tags FROM transactions')
      expect(rows.every((r) => r.tags === '["target"]')).toBe(true)
      return statements
    }

    expect(await statementsFor(10)).toBe(await statementsFor(1))
  })

  it('redirects a merged tag inside a budget rule without a stamp', async () => {
    // Review focus 5: the merge reached this device by sync. Every device
    // makes the same rewrite, so none stamps it (a stamp would win the next
    // merge against a real edit made elsewhere).
    const T0 = '2026-04-01T00:00:00.000Z'
    await tag('groceries')
    await tag('coffee', { mergedInto: 'groceries', deleted: T1 })
    const history = (tagId: string) => [
      {
        from: '2026-04-01',
        set: { ...settings({ rule: tagRule(tagId) }), counting: true, group_id: null, place: null },
      },
    ]
    await db.run(
      `INSERT INTO budgets (id, name, history, created_at_utc, updated_at_utc)
       VALUES ('food', 'Food', ?, ?, ?)`,
      [JSON.stringify(history('coffee')), T0, T0],
    )

    await repair(await side(), await side())

    expect(
      (await db.exec("SELECT history, updated_at_utc FROM budgets WHERE id = 'food'"))[0],
    ).toEqual({ history: JSON.stringify(history('groceries')), updated_at_utc: T0 })
  })

  it('repairTags redirects a merged tag inside an import rule without a stamp', async () => {
    // The merge reached this device by sync: every device makes the same rewrite.
    const T0 = '2026-04-01T00:00:00.000Z'
    await tag('groceries')
    await tag('coffee', { mergedInto: 'groceries', deleted: T1 })
    await db.run(
      `INSERT INTO import_rules (id, source, account_id, pattern, outcome,
                                 created_at_utc, updated_at_utc)
       VALUES ('rule', NULL, NULL, '{"type":"fee"}', '{"category_id":"coffee"}', ?, ?)`,
      [T0, T0],
    )

    await repair(await side(), await side())

    expect(
      (await db.exec("SELECT outcome, updated_at_utc FROM import_rules WHERE id = 'rule'"))[0],
    ).toEqual({ outcome: '{"category_id":"groceries"}', updated_at_utc: T0 })
  })

  describe('a deleted category a live expense or income uses', () => {
    it('is restored as the live side had it, one millisecond after its delete, and reported', async () => {
      await tag('fun', { deleted: T1 })
      await txn('t1', { categories: [part('fun')] })
      // This device recorded t1 on Fun (renamed before the other device's
      // delete); the other one deleted Fun.
      const local = await side({
        fun: { deleted_at_utc: null, name: 'Leisure', updated_at_utc: CUT },
      })
      const remote = await side()

      const conflicts = await repair(local, remote)

      expect(await tagRow('fun')).toMatchObject({
        name: 'Leisure',
        deleted_at_utc: null,
        updated_at_utc: '2026-05-05T00:00:00.001Z',
        moved_at_utc: T1,
      })
      expect(conflicts).toEqual([
        {
          table: 'tags',
          primaryKey: 'fun',
          local: local.get('fun'),
          remote: remote.get('fun'),
          winner: 'local',
          resolution: 'delete-undone',
        },
      ])
    })

    it('keeps the live row’s own time when that is later than the delete', async () => {
      await tag('fun', { deleted: T1 })
      await txn('t1', { categories: [part('fun')] })
      // Renamed on this device after the other device's delete.
      const local = await side({
        fun: { deleted_at_utc: null, name: 'Leisure', updated_at_utc: T2 },
      })

      await repair(local, await side())

      expect(await tagRow('fun')).toMatchObject({
        name: 'Leisure',
        deleted_at_utc: null,
        updated_at_utc: T2,
      })
    })

    it('keeps its stamp when the live row is a restore already', async () => {
      // The other device met the deleted category in use first and uploaded its restore.
      await tag('fun', { deleted: T1 })
      await txn('t1', { categories: [part('fun')] })
      const restoredAt = '2026-05-05T00:00:00.001Z'
      const remote = await side({ fun: { deleted_at_utc: null, updated_at_utc: restoredAt } })

      const conflicts = await repair(await side(), remote)

      expect(await tagRow('fun')).toMatchObject({
        deleted_at_utc: null,
        updated_at_utc: restoredAt,
      })
      expect(conflicts).toEqual([
        expect.objectContaining({
          primaryKey: 'fun',
          resolution: 'delete-undone',
          winner: 'remote',
        }),
      ])
    })

    it('restores the tombstone when no side had it live', async () => {
      // A third device's transaction, a category both sides deleted.
      await tag('fun', { deleted: T1 })
      await db.run(`UPDATE tags SET synonyms = '["kept"]' WHERE id = 'fun'`)
      await txn('t1', { categories: [part('fun')] })

      const conflicts = await repair(await side(), await side())

      expect(await tagRow('fun')).toMatchObject({
        deleted_at_utc: null,
        synonyms: '["kept"]',
        updated_at_utc: '2026-05-05T00:00:00.001Z',
      })
      expect(conflicts).toEqual([
        expect.objectContaining({ primaryKey: 'fun', resolution: 'delete-undone' }),
      ])
    })

    it('goes under the end of its parent’s merge chain', async () => {
      // On the live side Fun sat under P, which the other device merged into Q.
      await tag('q')
      await tag('p', { mergedInto: 'q', deleted: T1 })
      await tag('fun', { parent: 'p', deleted: T2 })
      await txn('t1', { categories: [part('fun')] })
      const local = await side({ fun: { deleted_at_utc: null, updated_at_utc: CUT } })

      await repair(local, await side())

      expect(await tagRow('fun')).toMatchObject({ parent_id: 'q', deleted_at_utc: null })
    })

    it('is restored when the redirect moved a transaction onto it, and lifted', async () => {
      // One device merged X into Y; the other deleted Y and its parent.
      await tag('root', { deleted: T1 })
      await tag('y', { parent: 'root', deleted: T2 })
      await tag('x', { mergedInto: 'y', deleted: T1 })
      await txn('t1', { categories: [part('x')] })
      const local = await side({ y: { deleted_at_utc: null, updated_at_utc: CUT } })

      const conflicts = await repair(local, await side())

      expect(await tagRow('y')).toMatchObject({
        deleted_at_utc: null,
        parent_id: null,
        updated_at_utc: '2026-05-06T00:00:00.001Z',
      })
      expect(await tagRow('root')).toMatchObject({ deleted_at_utc: T1 })
      expect(
        JSON.parse((await db.exec('SELECT * FROM transactions'))[0]!.categories as string),
      ).toEqual([part('y')])
      expect(conflicts).toEqual([
        expect.objectContaining({ primaryKey: 'y', resolution: 'delete-undone', winner: 'local' }),
      ])
    })

    it('counts live transactions’ category parts only', async () => {
      await tag('target')
      await tag('merged', { mergedInto: 'target', deleted: T1 })
      await tag('usedByDeleted', { deleted: T1 })
      await tag('malformed', { deleted: T1 })
      // A plain tag is no category, though a live transaction uses it.
      await seedTag(db, {
        id: 'plain',
        name: 'plain',
        kind: 'tag',
        created: CUT,
        updated: T1,
        deleted: T1,
      })
      await txn('t1', { categories: [part('merged')], tags: ['plain'] })
      await txn('t2', { categories: [part('usedByDeleted')], deleted: T2 })
      await txn('t3', { categories: { category_id: 'malformed' } })
      await txn('t4', { categories: ['malformed'] })

      const conflicts = await repair(await side(), await side())

      // The merged category's part moved to its target; nothing was restored.
      expect(conflicts).toEqual([])
      const deleted = await db.exec<{ id: string }>(
        'SELECT id FROM tags WHERE deleted_at_utc IS NOT NULL ORDER BY id',
      )
      expect(deleted.map((r) => r.id)).toEqual(['malformed', 'merged', 'plain', 'usedByDeleted'])
    })
  })

  // TAGS-07.7 (ruling B2): unlike a category, a merchant, place or journey may
  // be deleted while transactions use it (TAGS-07.1); they keep it, hidden
  // (TAGS-07.2). The sync brings one back only for a use that the side
  // holding its tombstone did not have, live, before the merge.
  describe('a deleted merchant, place or journey that a live transaction uses', () => {
    const KINDS = [
      ['merchant', 'merchant'],
      ['place', 'location'],
      ['journey', 'journey'],
    ] as const
    const useOf = (kind: TagKind, id: string) =>
      kind === 'merchant' ? { merchant: id } : kind === 'location' ? { location: id } : { journey: id }

    it.each(KINDS)(
      'TAGS-07.7 SYNC-07.3 restores a %s deleted on one side that the other side recorded a row with, as the live side had it, and reports it',
      async (_name, kind) => {
        await tag('it', { kind, deleted: T1 })
        await txn('t1', useOf(kind, 'it'))
        // This device recorded t1 with it (renamed before the other device's
        // delete); the other device deleted it, and never had t1.
        const local = await side({ it: { deleted_at_utc: null, name: 'Renamed', updated_at_utc: CUT } })
        const remote = await side()

        const conflicts = await repair(local, remote)

        expect(await tagRow('it')).toMatchObject({
          kind,
          name: 'Renamed',
          deleted_at_utc: null,
          merged_into_id: null,
          updated_at_utc: '2026-05-05T00:00:00.001Z',
        })
        expect(conflicts).toEqual([
          {
            table: 'tags',
            primaryKey: 'it',
            local: local.get('it'),
            remote: remote.get('it'),
            winner: 'local',
            resolution: 'delete-undone',
          },
        ])
      },
    )

    it('TAGS-07.7 keeps the live row’s own time when that is later than the delete', async () => {
      await tag('cafe', { kind: 'merchant', deleted: T1 })
      await txn('t1', { merchant: 'cafe' })
      const remote = await side({ cafe: { deleted_at_utc: null, name: 'Café', updated_at_utc: T2 } })

      const conflicts = await repair(await side(), remote)

      expect(await tagRow('cafe')).toMatchObject({ name: 'Café', deleted_at_utc: null, updated_at_utc: T2 })
      expect(conflicts).toEqual([
        expect.objectContaining({ primaryKey: 'cafe', winner: 'remote', resolution: 'delete-undone' }),
      ])
    })

    it('TAGS-07.7 leaves a merchant deleted when the other side’s row with it was deleted too', async () => {
      await tag('cafe', { kind: 'merchant', deleted: T1 })
      await txn('t1', { merchant: 'cafe', deleted: T2 })
      const local = await side({ cafe: { deleted_at_utc: null, updated_at_utc: CUT } })
      const before = db.mutationCounter

      expect(await repair(local, await side())).toEqual([])
      expect(await tagRow('cafe')).toMatchObject({ deleted_at_utc: T1 })
      expect(db.mutationCounter).toBe(before)
    })

    it.each(KINDS)(
      'TAGS-07.7 leaves a %s deleted when the deleting side had every live use in view (a delete in use, as TAGS-07.1 allows)',
      async (_name, kind) => {
        // Deleted on the other device while t1, t2 and t3 used it there: the
        // rows keep it, hidden (TAGS-07.2).
        await tag('it', { kind, deleted: T1 })
        for (const t of ['t1', 't2', 't3']) await txn(t, useOf(kind, 'it'))
        const local = await side({ it: { deleted_at_utc: null, updated_at_utc: CUT } })

        const conflicts = await repair(local, await side(), {
          remote: { it: ['t1', 't2', 't3'] },
        })

        expect(conflicts).toEqual([])
        expect(await tagRow('it')).toMatchObject({ deleted_at_utc: T1 })
      },
    )

    it('TAGS-07.7 restores a merchant when one use is unseen by the deleting side, though it saw the others', async () => {
      await tag('cafe', { kind: 'merchant', deleted: T1 })
      for (const t of ['t1', 't2', 't3', 't4']) await txn(t, { merchant: 'cafe' })
      const local = await side({ cafe: { deleted_at_utc: null, updated_at_utc: CUT } })

      const conflicts = await repair(local, await side(), { remote: { cafe: ['t1', 't2', 't3'] } })

      expect(await tagRow('cafe')).toMatchObject({ deleted_at_utc: null })
      expect(conflicts).toEqual([
        expect.objectContaining({ primaryKey: 'cafe', winner: 'local', resolution: 'delete-undone' }),
      ])
    })

    it('TAGS-07.7 counts a use the deleting side had on another merchant as unseen', async () => {
      // The deleting side had t1 live, but with another merchant: the other
      // side moved it onto the deleted one.
      await tag('cafe', { kind: 'merchant', deleted: T1 })
      await tag('bar', { kind: 'merchant' })
      await txn('t1', { merchant: 'cafe' })
      const local = await side({ cafe: { deleted_at_utc: null, updated_at_utc: CUT } })

      const conflicts = await repair(local, await side(), { remote: {} })

      expect(await tagRow('cafe')).toMatchObject({ deleted_at_utc: null })
      expect(conflicts).toEqual([expect.objectContaining({ primaryKey: 'cafe' })])
    })

    it('TAGS-07.7 restores a merchant deleted on one side when the other side merged a merchant in use into it', async () => {
      // This device merged X into Y; the other device, where t1 used X, deleted Y.
      await tag('y', { kind: 'merchant', deleted: T2 })
      await tag('x', { kind: 'merchant', mergedInto: 'y', deleted: T1 })
      await txn('t1', { merchant: 'x' })
      const local = await side({ y: { deleted_at_utc: null, updated_at_utc: CUT } })
      const remote = await side({ x: { merged_into_id: null, deleted_at_utc: null, updated_at_utc: CUT } })

      const conflicts = await repair(local, remote)

      expect((await db.exec("SELECT merchant_id FROM transactions WHERE id = 't1'"))[0]).toEqual({
        merchant_id: 'y',
      })
      expect(await tagRow('y')).toMatchObject({
        deleted_at_utc: null,
        updated_at_utc: '2026-05-06T00:00:00.001Z',
      })
      expect(conflicts).toEqual([
        expect.objectContaining({ primaryKey: 'y', winner: 'local', resolution: 'delete-undone' }),
      ])
    })

    it('TAGS-07.7 SYNC-07.2 moves a row on a merged merchant to the merge target and restores nothing', async () => {
      await tag('target', { kind: 'merchant' })
      await tag('old', { kind: 'merchant', mergedInto: 'target', deleted: T1 })
      await txn('t1', { merchant: 'old' })
      const local = await side({ old: { merged_into_id: null, deleted_at_utc: null, updated_at_utc: CUT } })

      expect(await repair(local, await side())).toEqual([])
      expect((await db.exec("SELECT merchant_id FROM transactions WHERE id = 't1'"))[0]).toEqual({
        merchant_id: 'target',
      })
      expect(await tagRow('old')).toMatchObject({ merged_into_id: 'target', deleted_at_utc: T1 })
    })

    it('TAGS-07.7 restores a place whose linked merchant stays deleted when no live row uses that merchant', async () => {
      await tag('shop', { kind: 'merchant', deleted: T1 })
      await tag('alex', { kind: 'location', deleted: T1 })
      await db.run(
        `INSERT INTO location_details (tag_id, merchant_id, created_at_utc, updated_at_utc)
         VALUES ('alex', 'shop', ?, ?)`,
        [CUT, CUT],
      )
      await txn('t1', { location: 'alex' })
      const local = await side({
        shop: { deleted_at_utc: null, updated_at_utc: CUT },
        alex: { deleted_at_utc: null, updated_at_utc: CUT },
      })

      const conflicts = await repair(local, await side())

      expect(await tagRow('alex')).toMatchObject({ deleted_at_utc: null })
      expect(await tagRow('shop')).toMatchObject({ deleted_at_utc: T1 })
      expect((await db.exec('SELECT merchant_id FROM location_details'))[0]).toEqual({
        merchant_id: 'shop',
      })
      expect(conflicts.map((c) => c.primaryKey)).toEqual(['alex'])
    })

    it('TAGS-07.7 leaves deleted a merchant or journey named only by an import rule, a journey period or a budget’s rule', async () => {
      const T0 = '2026-04-01T00:00:00.000Z'
      await tag('ruleShop', { kind: 'merchant', deleted: T1 })
      await tag('budgetShop', { kind: 'merchant', deleted: T1 })
      await tag('trip', { kind: 'journey', deleted: T1 })
      await db.run(
        `INSERT INTO import_rules (id, source, account_id, pattern, outcome,
                                   created_at_utc, updated_at_utc)
         VALUES ('rule', NULL, NULL, '{"type":"fee"}', '{"merchant_id":"ruleShop"}', ?, ?)`,
        [T0, T0],
      )
      await db.run(
        `INSERT INTO budgets (id, name, history, created_at_utc, updated_at_utc)
         VALUES ('food', 'Food', ?, ?, ?)`,
        [
          JSON.stringify([
            {
              from: '2026-04-01',
              set: {
                ...settings({ rule: tagRule('budgetShop') }),
                counting: true,
                group_id: null,
                place: null,
              },
            },
          ]),
          T0,
          T0,
        ],
      )
      await db.run(
        `INSERT INTO budget_periods (id, name, history, created_at_utc, updated_at_utc)
         VALUES ('tripPeriod', 'Trip', ?, ?, ?)`,
        [JSON.stringify([{ from: '2026-04-01', set: { kind: 'journey', journey_id: 'trip' } }]), T0, T0],
      )
      const local = await side({
        ruleShop: { deleted_at_utc: null, updated_at_utc: CUT },
        budgetShop: { deleted_at_utc: null, updated_at_utc: CUT },
        trip: { deleted_at_utc: null, updated_at_utc: CUT },
      })

      expect(await repair(local, await side())).toEqual([])
      const deleted = await db.exec<{ id: string }>(
        'SELECT id FROM tags WHERE deleted_at_utc IS NOT NULL ORDER BY id',
      )
      expect(deleted.map((r) => r.id)).toEqual(['budgetShop', 'ruleShop', 'trip'])
    })

    it('TAGS-07.7 brings a restored merchant back under its parent’s nearest live ancestor, or at the top level', async () => {
      await tag('root', { kind: 'merchant' })
      await tag('mid', { kind: 'merchant', parent: 'root', deleted: T1 })
      await tag('leaf', { kind: 'merchant', parent: 'mid', deleted: T1 })
      await tag('gone', { kind: 'merchant', deleted: T1 })
      await tag('orphan', { kind: 'merchant', parent: 'gone', deleted: T1 })
      await txn('t1', { merchant: 'leaf' })
      await txn('t2', { merchant: 'orphan' })
      const local = await side({
        mid: { deleted_at_utc: null, updated_at_utc: CUT },
        leaf: { deleted_at_utc: null, updated_at_utc: CUT },
        gone: { deleted_at_utc: null, updated_at_utc: CUT },
        orphan: { deleted_at_utc: null, updated_at_utc: CUT },
      })

      const conflicts = await repair(local, await side())

      expect(await tagRow('leaf')).toMatchObject({ deleted_at_utc: null, parent_id: 'root' })
      expect(await tagRow('orphan')).toMatchObject({ deleted_at_utc: null, parent_id: null })
      expect(await tagRow('mid')).toMatchObject({ deleted_at_utc: T1 })
      expect(await tagRow('gone')).toMatchObject({ deleted_at_utc: T1 })
      expect(conflicts.map((c) => c.primaryKey).sort()).toEqual(['leaf', 'orphan'])
    })

    it('TAGS-07.7 leaves a merchant deleted when both sides held its tombstone, though a live row uses it', async () => {
      // A limit: no side used it live unseen (t1 came from a third device, or
      // the side that recorded it deleted the merchant later).
      await tag('cafe', { kind: 'merchant', deleted: T1 })
      await txn('t1', { merchant: 'cafe' })
      const local = await side({ cafe: { deleted_at_utc: T2, updated_at_utc: T2 } })

      expect(await repair(local, await side(), { local: { cafe: ['t1'] } })).toEqual([])
      expect(await tagRow('cafe')).toMatchObject({ deleted_at_utc: T1 })
    })

    it('TAGS-07.7 leaves a merchant deleted when the deleting side undid a row’s delete after it', async () => {
      // A limit: on the other device t1 was deleted, then the merchant, then
      // t1's delete was undone — that device had the use in view.
      await tag('cafe', { kind: 'merchant', deleted: T1 })
      await txn('t1', { merchant: 'cafe' })
      const local = await side({ cafe: { deleted_at_utc: null, updated_at_utc: CUT } })

      expect(await repair(local, await side(), { remote: { cafe: ['t1'] } })).toEqual([])
      expect(await tagRow('cafe')).toMatchObject({ deleted_at_utc: T1 })
    })
  })

  it('skips a malformed tags or categories value and leaves it unchanged', async () => {
    await tag('y')
    await tag('x', { mergedInto: 'y', deleted: T1 })
    await txn('good', { tags: ['x'], categories: [part('x')] })
    await txn('tagsObject', { tags: { first: 'x' } })
    await txn('categoriesObject', { categories: { category_id: 'x' } })
    await txn('categoriesOfText', { categories: ['x'] })
    await txn('partWithoutAmounts', { categories: [{ category_id: 'x' }] })

    await repair(await side(), await side())

    const rows = Object.fromEntries(
      (
        await db.exec<{ id: string; tags: string; categories: string }>(
          'SELECT id, tags, categories FROM transactions',
        )
      ).map((r) => [r.id, { tags: r.tags, categories: r.categories }]),
    )
    expect(rows.good).toEqual({ tags: '["y"]', categories: JSON.stringify([part('y')]) })
    expect(rows.tagsObject!.tags).toBe('{"first":"x"}')
    expect(rows.categoriesObject!.categories).toBe('{"category_id":"x"}')
    expect(rows.categoriesOfText!.categories).toBe('["x"]')
    expect(rows.partWithoutAmounts!.categories).toBe('[{"category_id":"x"}]')
  })
})
