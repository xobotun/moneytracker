import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { primeIcon } from '@/icons/sets'
import { Database } from '../../Database'
import { ALL_MIGRATIONS, runMigrations } from '../../migrations'
import {
  CategoryInUseError,
  DeletedTagError,
  DuplicateTagNameError,
  InvalidTagDetailsError,
  MergeConflictError,
  MergeUndoStaleError,
  TagKindMismatchError,
  TagLoopError,
  TagNotFoundError,
} from '../../errors'
import { asShortId, newShortId, type ShortId } from '../../shortId'
import type { TagKind } from '../../types'
import { mergedNames } from '@/tags/otherNames'
import { localMoment } from '../../LocalMoment'
import { moneyAmount, zeroMoney } from '../../MoneyAmount'
import { AccountsRepository } from '../AccountsRepository'
import { TransactionsRepository } from '../TransactionsRepository'
import { TagsRepository, type TagSaveInput } from '../TagsRepository'
import {
  TagDetailsRepository,
  noDetails,
  readDetailValues,
  writeDetailValues,
} from '../TagDetailsRepository'
import { effectiveLook } from '@/tags/look'

const AT = '2026-10-01T00:00:00.000Z'

describe('TagsRepository', () => {
  let db: Database
  let repo: TagsRepository

  beforeEach(async () => {
    db = new Database()
    await db.init()
    await runMigrations(db, ALL_MIGRATIONS)
    repo = new TagsRepository(db)
  })

  afterEach(async () => {
    await db.close()
  })

  describe('reorder (TAGS-16)', () => {
    const orderOf = async (kind: TagKind = 'category') =>
      (await repo.list(kind))
        .map((t) => [t.name, t.sort_order] as const)
        .sort((a, b) => (a[1] ?? 99) - (b[1] ?? 99) || a[0].localeCompare(b[0]))

    it('TAGS-16.1 stores positions and writes only the tags whose position changes', async () => {
      const food = await repo.create({ kind: 'category', name: 'Food' })
      const bakery = await repo.create({ kind: 'category', name: 'Bakery' })
      const cars = await repo.create({ kind: 'category', name: 'Cars' })
      expect(food.sort_order).toBeNull() // never placed

      await repo.reorder([cars.id, bakery.id, food.id])
      expect(await orderOf()).toEqual([
        ['Cars', 0],
        ['Bakery', 1],
        ['Food', 2],
      ])

      // Swapping the first two rewrites only those two.
      await db.run("UPDATE tags SET updated_at_utc = ? WHERE kind = 'category'", [AT])
      await repo.reorder([bakery.id, cars.id, food.id])
      const stamps = Object.fromEntries(
        (await repo.list('category')).map((t) => [t.name, t.updated_at_utc.toISOString()]),
      )
      expect(stamps.Food).toBe(AT)
      expect(stamps.Cars).not.toBe(AT)
      expect(stamps.Bakery).not.toBe(AT)
    })

    it('TAGS-16.1 refuses a deleted tag or two kinds and writes nothing', async () => {
      const food = await repo.create({ kind: 'category', name: 'Food' })
      const rewe = await repo.create({ kind: 'merchant', name: 'Rewe' })
      const gone = await repo.create({ kind: 'category', name: 'Gone' })
      await repo.softDelete(gone.id)
      await expect(repo.reorder([food.id, rewe.id])).rejects.toBeInstanceOf(TagKindMismatchError)
      await expect(repo.reorder([food.id, gone.id])).rejects.toBeInstanceOf(DeletedTagError)
      expect((await repo.findById(food.id))!.sort_order).toBeNull()
    })

    it('TAGS-16.4 a moved tag, and the children of a deleted parent, start unplaced', async () => {
      const food = await repo.create({ kind: 'category', name: 'Food' })
      const leisure = await repo.create({ kind: 'category', name: 'Leisure' })
      const a = await repo.create({ kind: 'category', name: 'Cinema', parent_id: leisure.id })
      const b = await repo.create({ kind: 'category', name: 'Coffee', parent_id: food.id })
      const c = await repo.create({ kind: 'category', name: 'Tea', parent_id: food.id })
      await repo.reorder([b.id, c.id])
      await repo.reorder([a.id])
      await repo.move(b.id, leisure.id)
      expect((await repo.findById(b.id))!.sort_order).toBeNull()
      expect((await repo.findById(a.id))!.sort_order).toBe(0) // the others keep theirs

      await repo.softDelete(food.id) // Tea is lifted to the top level
      expect((await repo.findById(c.id))!.sort_order).toBeNull()
      expect((await repo.findById(c.id))!.parent_id).toBeNull()
    })

    it('TAGS-16.4 merging a tag leaves the other tags in their places', async () => {
      const food = await repo.create({ kind: 'category', name: 'Food' })
      const lunch = await repo.create({ kind: 'category', name: 'Lunch' })
      const cars = await repo.create({ kind: 'category', name: 'Cars' })
      await repo.reorder([cars.id, lunch.id, food.id])
      await repo.merge(lunch.id, food.id)
      expect((await repo.findById(cars.id))!.sort_order).toBe(0)
      expect((await repo.findById(food.id))!.sort_order).toBe(2)
    })

    it('TAGS-16.4 the children of a merged tag go last under the target, unplaced', async () => {
      const src = await repo.create({ kind: 'category', name: 'Src' })
      const dst = await repo.create({ kind: 'category', name: 'Dst' })
      const yak = await repo.create({ kind: 'category', name: 'Yak', parent_id: src.id })
      const zed = await repo.create({ kind: 'category', name: 'Zed', parent_id: src.id })
      const bee = await repo.create({ kind: 'category', name: 'Bee', parent_id: dst.id })
      const cat = await repo.create({ kind: 'category', name: 'Cat', parent_id: dst.id })
      await repo.reorder([yak.id, zed.id])
      await repo.reorder([bee.id, cat.id])
      await repo.merge(src.id, dst.id)
      const all = await repo.list('category')
      const level = all.filter((t) => t.parent_id === dst.id)
      expect(level.map((t) => [t.name, t.sort_order])).toEqual(
        expect.arrayContaining([['Yak', null], ['Zed', null], ['Bee', 0], ['Cat', 1]]),
      )
    })

    it('TAGS-16.4 an Undo of a merge brings the order back too', async () => {
      const food = await repo.create({ kind: 'category', name: 'Food' })
      const lunch = await repo.create({ kind: 'category', name: 'Lunch' })
      await repo.reorder([lunch.id, food.id])
      const undo = await repo.merge(lunch.id, food.id)
      await repo.undoMerge(undo)
      expect((await repo.findById(lunch.id))!.sort_order).toBe(0)
      expect((await repo.findById(lunch.id))!.deleted_at_utc).toBeNull()
    })
  })

  /** Inserts a row the way a sync would: no repository rules. */
  async function insertRaw(row: {
    id: string
    kind: TagKind
    name: string
    parent?: string | null
    synonyms?: string[]
    deleted?: string | null
    mergedInto?: string | null
  }): Promise<ShortId> {
    await db.run(
      `INSERT INTO tags (id, kind, name, parent_id, moved_at_utc, synonyms, merged_into_id,
                         created_at_utc, updated_at_utc, deleted_at_utc)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.kind,
        row.name,
        row.parent ?? null,
        AT,
        JSON.stringify(row.synonyms ?? []),
        row.mergedInto ?? null,
        AT,
        AT,
        row.deleted ?? null,
      ],
    )
    return asShortId(row.id)
  }

  it('creates a child of the same kind', async () => {
    const food = await repo.create({
      kind: 'category',
      name: 'Food',
      colour: '#22c55e',
      icon: primeIcon('tag'),
    })
    const groceries = await repo.create({
      kind: 'category',
      name: 'Groceries',
      parent_id: food.id,
      synonyms: ['Supermarket'],
    })

    expect(food.id).toMatch(/^[0-9A-Za-z]{12}$/)
    expect(groceries).toMatchObject({
      kind: 'category',
      name: 'Groceries',
      parent_id: food.id,
      description: null,
      synonyms: ['Supermarket'],
      colour: null,
      icon: null,
      merged_into_id: null,
      deleted_at_utc: null,
    })
    expect(groceries.created_at_utc).toBeInstanceOf(Date)
    expect(await repo.findById(groceries.id)).toEqual(groceries)
  })

  it('refuses a parent of another kind', async () => {
    const food = await repo.create({ kind: 'category', name: 'Food' })
    await expect(
      repo.create({ kind: 'merchant', name: 'Rewe', parent_id: food.id }),
    ).rejects.toThrow(TagKindMismatchError)

    const rewe = await repo.create({ kind: 'merchant', name: 'Rewe' })
    await expect(repo.move(rewe.id, food.id)).rejects.toThrow(TagKindMismatchError)
    expect((await repo.findById(rewe.id))!.parent_id).toBeNull()
  })

  it('refuses a parent that is missing or deleted', async () => {
    const old = await repo.create({ kind: 'tag', name: 'old' })
    await repo.softDelete(old.id)
    await expect(repo.create({ kind: 'tag', name: 'x', parent_id: old.id })).rejects.toThrow(
      DeletedTagError,
    )
    await expect(
      repo.create({ kind: 'tag', name: 'x', parent_id: asShortId('nowhere00000') }),
    ).rejects.toThrow(TagNotFoundError)
  })

  it('refuses a duplicate name among live siblings, synonyms included, ignoring case', async () => {
    await repo.create({ kind: 'merchant', name: 'Wildberries', synonyms: ['WB'] })
    await repo.create({ kind: 'category', name: 'Еда' })

    for (const input of [
      { kind: 'merchant' as const, name: 'wildberries' },
      { kind: 'merchant' as const, name: 'wb' },
      { kind: 'merchant' as const, name: 'Ozon', synonyms: ['Wb'] },
      // Non-ASCII too: SQLite's lower() would miss this one.
      { kind: 'category' as const, name: 'ЕДА' },
    ]) {
      await expect(repo.create(input), input.name).rejects.toThrow(DuplicateTagNameError)
    }
    expect(await repo.list()).toHaveLength(2)
  })

  it('checks names on update and move too, but not against deleted tags', async () => {
    const food = await repo.create({ kind: 'category', name: 'Food' })
    await repo.create({ kind: 'category', name: 'Groceries', parent_id: food.id })
    const snacks = await repo.create({ kind: 'category', name: 'Snacks', parent_id: food.id })
    const groceriesTop = await repo.create({ kind: 'category', name: 'Groceries' })

    await expect(repo.update(snacks.id, { name: 'GROCERIES' })).rejects.toThrow(
      DuplicateTagNameError,
    )
    await expect(repo.update(snacks.id, { synonyms: ['groceries'] })).rejects.toThrow(
      DuplicateTagNameError,
    )
    await expect(repo.move(groceriesTop.id, food.id)).rejects.toThrow(DuplicateTagNameError)
    expect((await repo.findById(snacks.id))!.name).toBe('Snacks')

    await repo.softDelete(snacks.id)
    await repo.create({ kind: 'category', name: 'snacks', parent_id: food.id })
  })

  it('allows the same name in another kind or under another parent', async () => {
    const germany = await repo.create({ kind: 'location', name: 'Germany' })
    const usa = await repo.create({ kind: 'location', name: 'USA' })
    await repo.create({ kind: 'location', name: 'Berlin', parent_id: germany.id })
    await repo.create({ kind: 'location', name: 'Berlin', parent_id: usa.id })
    await repo.create({ kind: 'journey', name: 'Berlin' })

    expect((await repo.list()).filter((t) => t.name === 'Berlin')).toHaveLength(3)
  })

  it('refuses to move a tag under its own descendant', async () => {
    const x = await repo.create({ kind: 'category', name: 'X' })
    const a = await repo.create({ kind: 'category', name: 'A', parent_id: x.id })
    const y = await repo.create({ kind: 'category', name: 'Y', parent_id: a.id })

    const error = await repo.move(x.id, y.id).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(TagLoopError)
    expect((error as TagLoopError).path).toEqual(['X', 'A', 'Y'])
    expect((error as TagLoopError).message).toContain('X > A > Y')

    const self = await repo.move(x.id, x.id).catch((e: unknown) => e)
    expect((self as TagLoopError).path).toEqual(['X'])
    expect((await repo.findById(x.id))!.parent_id).toBeNull()
  })

  it('moves a tag to another parent and back to the top level', async () => {
    const food = await repo.create({ kind: 'category', name: 'Food' })
    const fun = await repo.create({ kind: 'category', name: 'Fun' })
    const snacks = await repo.create({ kind: 'category', name: 'Snacks', parent_id: food.id })

    await repo.move(snacks.id, fun.id)
    expect((await repo.findById(snacks.id))!.parent_id).toBe(fun.id)
    await repo.move(snacks.id, null)
    expect((await repo.findById(snacks.id))!.parent_id).toBeNull()
  })

  it('sets moved_at_utc on create, move and the children a merge moves, and nowhere else', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const at = (day: number) => {
        const instant = new Date(Date.UTC(2026, 9, day))
        vi.setSystemTime(instant)
        return instant
      }
      const movedAt = async (id: ShortId) => (await repo.findById(id))!.moved_at_utc
      const t1 = at(2)
      const food = await repo.create({ kind: 'category', name: 'Food' })
      const fun = await repo.create({ kind: 'category', name: 'Fun' })
      const snacks = await repo.create({ kind: 'category', name: 'Snacks', parent_id: food.id })
      const chips = await repo.create({ kind: 'category', name: 'Chips', parent_id: snacks.id })
      expect(snacks).toMatchObject({ moved_at_utc: t1, created_at_utc: t1 })

      const t2 = at(3)
      await repo.move(snacks.id, fun.id)
      expect(await movedAt(snacks.id)).toEqual(t2)

      at(4)
      await repo.update(snacks.id, { name: 'Snack food' })
      expect(await movedAt(snacks.id)).toEqual(t2)
      // A delete lifts the live children, a restore may lift the tag: neither is a move.
      await repo.softDelete(snacks.id)
      expect(await repo.findById(chips.id)).toMatchObject({ parent_id: fun.id, moved_at_utc: t1 })
      await repo.restore(snacks.id)
      expect(await movedAt(snacks.id)).toEqual(t2)

      const t5 = at(5)
      await repo.merge(fun.id, food.id)
      expect(await repo.findById(snacks.id)).toMatchObject({ parent_id: food.id, moved_at_utc: t5 })
      expect(await repo.findById(chips.id)).toMatchObject({ parent_id: food.id, moved_at_utc: t5 })
      expect(await movedAt(food.id)).toEqual(t1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('rename keeps the id', async () => {
    const tag = await repo.create({ kind: 'tag', name: 'birthday' })
    await new Promise((r) => setTimeout(r, 5))
    await repo.update(tag.id, { name: 'birthdays' })

    const renamed = (await repo.findById(tag.id))!
    expect(renamed.name).toBe('birthdays')
    expect(renamed.updated_at_utc > tag.updated_at_utc).toBe(true)
    expect(await repo.findByName('tag', 'birthday')).toBeNull()
  })

  it('updates the other fields and stores an empty description as NULL', async () => {
    const tag = await repo.create({ kind: 'tag', name: 'work', description: '' })
    expect(tag.description).toBeNull()

    await repo.update(tag.id, {
      description: 'Office',
      synonyms: ['job'],
      colour: '#ef4444',
      icon: primeIcon('briefcase'),
    })
    expect(await repo.findById(tag.id)).toMatchObject({
      description: 'Office',
      synonyms: ['job'],
      colour: '#ef4444',
      icon: primeIcon('briefcase'),
    })

    await repo.update(tag.id, { description: '', colour: null, icon: null })
    expect(await repo.findById(tag.id)).toMatchObject({
      description: null,
      colour: null,
      icon: null,
    })
  })

  it('softDelete moves children up to the deleted tag’s parent', async () => {
    const food = await repo.create({ kind: 'category', name: 'Food' })
    const groceries = await repo.create({ kind: 'category', name: 'Groceries', parent_id: food.id })
    const organic = await repo.create({
      kind: 'category',
      name: 'Organic',
      parent_id: groceries.id,
    })
    const fruit = await repo.create({ kind: 'category', name: 'Fruit', parent_id: groceries.id })

    await repo.softDelete(groceries.id)

    expect(await repo.findById(groceries.id)).toBeNull()
    expect((await repo.findById(organic.id))!.parent_id).toBe(food.id)
    expect((await repo.findById(fruit.id))!.parent_id).toBe(food.id)
    expect((await repo.findById(food.id))!.parent_id).toBeNull()

    // A top-level tag's children become top-level.
    await repo.softDelete(food.id)
    expect((await repo.findById(organic.id))!.parent_id).toBeNull()
  })

  it('TAGS-09.7 GAUGE-18.14 deleting an income parent keeps an inheriting child an income category', async () => {
    const earnings = await repo.create({ kind: 'category', name: 'Earnings', is_income: true })
    const salary = await repo.create({ kind: 'category', name: 'Salary', parent_id: earnings.id })
    const bonus = await repo.create({
      kind: 'category',
      name: 'Bonus',
      parent_id: earnings.id,
      is_income: false,
    })
    const other = await repo.create({ kind: 'category', name: 'Other', is_income: true })
    const nested = await repo.create({ kind: 'category', name: 'Nested', parent_id: other.id })

    await repo.softDelete(earnings.id)
    expect((await repo.findById(salary.id))!.is_income).toBe(true)
    expect((await repo.findById(salary.id))!.parent_id).toBeNull()
    // A child with its own flag keeps it.
    expect((await repo.findById(bonus.id))!.is_income).toBe(false)

    // Lifted under a parent that gives the same value: stays empty (still inheriting).
    const middle = await repo.create({
      kind: 'category',
      name: 'Middle',
      parent_id: other.id,
      is_income: true,
    })
    const leaf = await repo.create({ kind: 'category', name: 'Leaf', parent_id: middle.id })
    await repo.softDelete(middle.id)
    expect((await repo.findById(leaf.id))!.is_income).toBeNull()
    expect((await repo.findById(nested.id))!.is_income).toBeNull()
  })

  it('TAGS-09.7 deleting a parent that is not income writes no flag on its children', async () => {
    const food = await repo.create({ kind: 'category', name: 'Food' })
    const fruit = await repo.create({ kind: 'category', name: 'Fruit', parent_id: food.id })
    await repo.softDelete(food.id)
    expect((await repo.findById(fruit.id))!.is_income).toBeNull()
  })

  it('restore puts a tag whose parent is deleted at the top level', async () => {
    const food = await repo.create({ kind: 'category', name: 'Food' })
    const groceries = await repo.create({ kind: 'category', name: 'Groceries', parent_id: food.id })
    const snacks = await repo.create({ kind: 'category', name: 'Snacks', parent_id: food.id })
    await repo.softDelete(groceries.id)
    await repo.softDelete(snacks.id)

    await repo.restore(snacks.id)
    expect(await repo.findById(snacks.id)).toMatchObject({
      parent_id: food.id,
      deleted_at_utc: null,
    })

    await repo.softDelete(food.id)
    await repo.restore(groceries.id)
    expect(await repo.findById(groceries.id)).toMatchObject({
      parent_id: null,
      deleted_at_utc: null,
    })
  })

  it('restore refuses a merged tag', async () => {
    const target = await insertRaw({ id: 'target000001', kind: 'merchant', name: 'Wildberries' })
    const merged = await insertRaw({
      id: 'merged000001',
      kind: 'merchant',
      name: 'WB',
      deleted: AT,
      mergedInto: target,
    })

    await expect(repo.restore(merged)).rejects.toThrow(DeletedTagError)
    await expect(repo.restore(merged)).rejects.toThrow(/merged/)
    await expect(repo.restore(asShortId('nowhere00000'))).rejects.toThrow(TagNotFoundError)
    expect(await repo.findById(merged)).toBeNull()
  })

  it('finds by synonym ignoring case', async () => {
    const wildberries = await repo.create({
      kind: 'merchant',
      name: 'Wildberries',
      synonyms: ['WB', 'Вайлдберриз'],
    })

    expect((await repo.findByName('merchant', 'wb'))!.id).toBe(wildberries.id)
    expect((await repo.findByName('merchant', 'ВАЙЛДБЕРРИЗ'))!.id).toBe(wildberries.id)
    expect((await repo.findByName('merchant', 'wildberries', null))!.id).toBe(wildberries.id)
    expect(await repo.findByName('category', 'wb')).toBeNull()
  })

  it('findByName looks under the given parent only, and at live tags only', async () => {
    const germany = await repo.create({ kind: 'location', name: 'Germany' })
    const berlin = await repo.create({ kind: 'location', name: 'Berlin', parent_id: germany.id })

    expect((await repo.findByName('location', 'berlin'))!.id).toBe(berlin.id)
    expect((await repo.findByName('location', 'berlin', germany.id))!.id).toBe(berlin.id)
    expect(await repo.findByName('location', 'berlin', null)).toBeNull()

    await repo.softDelete(berlin.id)
    expect(await repo.findByName('location', 'berlin')).toBeNull()
  })

  describe('findByName and archived tags', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('prefers an active tag over an older archived one of the same name', async () => {
      // "Keep history" leaves the archived Coffee under Food and its copy under Leisure.
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-11-14T10:00:00.000Z'))
      const food = await repo.create({ kind: 'category', name: 'Food' })
      const old = await repo.create({ kind: 'category', name: 'Coffee', parent_id: food.id })
      await repo.archive(old.id)
      vi.setSystemTime(new Date('2026-11-14T10:00:01.000Z'))
      const leisure = await repo.create({ kind: 'category', name: 'Leisure' })
      const copy = await repo.create({ kind: 'category', name: 'Coffee', parent_id: leisure.id })

      expect((await repo.findByName('category', 'coffee'))?.id).toBe(copy.id)
      // Only the archived one there: it is still found.
      expect((await repo.findByName('category', 'coffee', food.id))?.id).toBe(old.id)
    })

    it('TAGS-08.8 lets an active synonym beat an archived main name', async () => {
      const lidl = await repo.create({ kind: 'merchant', name: 'Lidl' })
      await repo.archive(lidl.id)
      const shops = await repo.create({ kind: 'merchant', name: 'Shops' })
      await repo.create({
        kind: 'merchant',
        name: 'Discounter',
        parent_id: shops.id,
        synonyms: ['Lidl'],
      })
      const discounter = (await repo.findByName('merchant', 'lidl'))!
      expect(discounter.name).toBe('Discounter')
      expect(discounter.id).not.toBe(lidl.id)
    })

    it('TAGS-08.8 still prefers an active main name to an active synonym', async () => {
      const shop = await repo.create({ kind: 'merchant', name: 'Lidl' })
      const shops = await repo.create({ kind: 'merchant', name: 'Shops' })
      await repo.create({
        kind: 'merchant',
        name: 'Discounter',
        parent_id: shops.id,
        synonyms: ['Lidl'],
      })
      expect((await repo.findByName('merchant', 'lidl'))?.id).toBe(shop.id)
    })
  })

  describe('findByName through merged tags', () => {
    // A chain merged on two devices, as sync leaves it: job → work → employment,
    // with "job" on no live tag (Z took only "work" from Y).
    let employment: ShortId
    beforeEach(async () => {
      employment = await insertRaw({
        id: 'employment01',
        kind: 'tag',
        name: 'employment',
        synonyms: ['work'],
      })
      const work = await insertRaw({
        id: 'work00000001',
        kind: 'tag',
        name: 'work',
        deleted: AT,
        mergedInto: employment,
      })
      await insertRaw({
        id: 'job000000001',
        kind: 'tag',
        name: 'job',
        synonyms: ['occupation'],
        deleted: AT,
        mergedInto: work,
      })
    })

    it('answers a merged name or synonym with the live end of its chain', async () => {
      expect((await repo.findByName('tag', 'JOB'))?.id).toBe(employment)
      expect((await repo.findByName('tag', 'occupation', null))?.id).toBe(employment)
      expect(await repo.findByName('merchant', 'job')).toBeNull()
      // The merged tag sits at the top level, not under another parent.
      const other = await insertRaw({ id: 'other0000001', kind: 'tag', name: 'other' })
      expect(await repo.findByName('tag', 'job', other)).toBeNull()
    })

    it('prefers a live match', async () => {
      const gig = await repo.create({ kind: 'tag', name: 'gig', synonyms: ['job'] })
      expect((await repo.findByName('tag', 'job'))?.id).toBe(gig.id)
    })

    it('skips a chain that ends at a deleted tag, and a cycle', async () => {
      const gone = await insertRaw({ id: 'gone00000001', kind: 'tag', name: 'gone', deleted: AT })
      await insertRaw({
        id: 'side00000001',
        kind: 'tag',
        name: 'side job',
        deleted: AT,
        mergedInto: gone,
      })
      expect(await repo.findByName('tag', 'side job')).toBeNull()

      // Another merged tag of that name (after it in id order) whose chain ends live answers instead.
      await insertRaw({
        id: 'side00000002',
        kind: 'tag',
        name: 'Side job',
        deleted: AT,
        mergedInto: employment,
      })
      expect((await repo.findByName('tag', 'side job'))?.id).toBe(employment)

      // A merge cycle sync brought in (and has not repaired yet) leads nowhere.
      const a = await insertRaw({ id: 'cycleA000001', kind: 'tag', name: 'loop', deleted: AT })
      await insertRaw({ id: 'cycleB000001', kind: 'tag', name: 'b', deleted: AT, mergedInto: a })
      await db.run(`UPDATE tags SET merged_into_id = 'cycleB000001' WHERE id = ?`, [a])
      expect(await repo.findByName('tag', 'loop')).toBeNull()
    })
  })

  it('lists live tags by name, optionally of one kind; listAll includes deleted and merged', async () => {
    await repo.create({ kind: 'tag', name: 'zoo' })
    await repo.create({ kind: 'tag', name: 'art' })
    const gone = await repo.create({ kind: 'tag', name: 'gone' })
    await repo.create({ kind: 'merchant', name: 'Lidl' })
    await repo.softDelete(gone.id)
    const target = await repo.create({ kind: 'merchant', name: 'Rewe' })
    await insertRaw({
      id: 'merged000001',
      kind: 'merchant',
      name: 'REWE Markt',
      deleted: AT,
      mergedInto: target.id,
    })

    expect((await repo.list('tag')).map((t) => t.name)).toEqual(['art', 'zoo'])
    expect((await repo.list()).map((t) => t.name)).toEqual(['Lidl', 'Rewe', 'art', 'zoo'])
    const all = await repo.listAll()
    expect(all.map((t) => t.name).sort()).toEqual(
      ['Lidl', 'REWE Markt', 'Rewe', 'art', 'gone', 'zoo'].sort(),
    )
    expect(all.find((t) => t.name === 'REWE Markt')!.merged_into_id).toBe(target.id)
  })

  it('lists duplicates inserted by sync', async () => {
    const group = await insertRaw({ id: 'group0000001', kind: 'merchant', name: 'Retail' })
    const a = await insertRaw({ id: 'rewe00000001', kind: 'merchant', name: 'Rewe' })
    const b = await insertRaw({ id: 'rewe00000002', kind: 'merchant', name: 'rewe' })
    const c = await insertRaw({
      id: 'rewe00000003',
      kind: 'merchant',
      name: 'REWE Markt',
      synonyms: ['REWE'],
    })
    const aldi1 = await insertRaw({ id: 'aldi00000001', kind: 'merchant', name: 'Aldi' })
    const aldi2 = await insertRaw({ id: 'aldi00000002', kind: 'merchant', name: 'ALDI' })
    // Not duplicates: another kind, another parent, a deleted row.
    await insertRaw({ id: 'rewe00000004', kind: 'location', name: 'Rewe' })
    await insertRaw({ id: 'rewe00000005', kind: 'merchant', name: 'Rewe', parent: group })
    await insertRaw({ id: 'lidl00000001', kind: 'merchant', name: 'Lidl' })
    await insertRaw({ id: 'lidl00000002', kind: 'merchant', name: 'Lidl', deleted: AT })

    const groups = (await repo.duplicates()).map((g) => [...g].sort())
    expect(groups.sort((x, y) => x[0]!.localeCompare(y[0]!))).toEqual([
      [aldi1, aldi2],
      [a, b, c],
    ])
  })

  function wallet(tags: ShortId[] = []) {
    return new AccountsRepository(db).create({
      name: 'Wallet',
      balance: zeroMoney('EUR'),
      tags,
      grouping_id: null,
      colour: '#000000',
      icon: primeIcon('wallet'),
    })
  }

  /** A 5 € expense from `from`, wholly in `category`. */
  function spend(
    from: ShortId,
    category: ShortId,
    refs: { tags?: ShortId[]; merchant_id?: ShortId } = {},
  ) {
    const eur = moneyAmount(500, 2, 'EUR')
    return new TransactionsRepository(db).create({
      account_id__from: from,
      account_id__to: null,
      amount__from: eur,
      amount__to: eur,
      transaction_at: localMoment('2026-10-25T12:00:00.000+02:00', 'Europe/Berlin'),
      date_override: null,
      tags: refs.tags ?? [],
      categories: [{ category_id: category, amount__from: eur, amount__to: eur }],
      merchant_id: refs.merchant_id ?? null,
      location_lat: null,
      location_lon: null,
      location_id: null,
    })
  }

  it('merges a tag into another: references move, the source remembers the target', async () => {
    const x = await repo.create({ kind: 'merchant', name: 'REWE Markt' })
    const y = await repo.create({
      kind: 'merchant',
      name: 'Rewe',
      description: 'Supermarket',
      colour: '#cc0000',
      icon: primeIcon('shop'),
    })
    const food = await repo.create({ kind: 'category', name: 'Food' })
    const t = await spend((await wallet()).id, food.id, { merchant_id: x.id })

    await repo.merge(x.id, y.id)

    expect(await repo.findById(x.id)).toBeNull()
    const merged = (await repo.listAll()).find((tag) => tag.id === x.id)!
    expect(merged.merged_into_id).toBe(y.id)
    expect(merged.deleted_at_utc).toBeInstanceOf(Date)
    expect((await new TransactionsRepository(db).findById(t.id))!.merchant_id).toBe(y.id)
    // The target keeps its own look.
    expect(await repo.findById(y.id)).toMatchObject({
      description: 'Supermarket',
      colour: '#cc0000',
      icon: primeIcon('shop'),
    })
    expect(await repo.usageCount(y.id)).toBe(1)
  })

  it("moves the source's children under the target", async () => {
    const x = await repo.create({ kind: 'category', name: 'Everyday food' })
    const y = await repo.create({ kind: 'category', name: 'Groceries' })
    const snacks = await repo.create({ kind: 'category', name: 'Snacks', parent_id: x.id })
    const milkX = await repo.create({ kind: 'category', name: 'Milk', parent_id: x.id })
    const milkY = await repo.create({ kind: 'category', name: 'Milk', parent_id: y.id })
    const old = await repo.create({ kind: 'category', name: 'Old', parent_id: x.id })
    await repo.softDelete(old.id)

    await repo.merge(x.id, y.id)

    expect((await repo.findById(snacks.id))!.parent_id).toBe(y.id)
    expect((await repo.listAll()).find((tag) => tag.id === old.id)!.parent_id).toBe(y.id)
    // A name clash among the moved children is kept, and shown as a duplicate.
    expect((await repo.findById(milkX.id))!.parent_id).toBe(y.id)
    expect(await repo.duplicates()).toEqual([[milkX.id, milkY.id].sort()])
  })

  it("adds the source's names as synonyms", async () => {
    const y = await repo.create({
      kind: 'merchant',
      name: 'Wildberries',
      synonyms: ['Wildberries RU'],
    })
    const marketplaces = await repo.create({ kind: 'merchant', name: 'Marketplaces' })
    const x = await repo.create({
      kind: 'merchant',
      name: 'WB',
      parent_id: marketplaces.id,
      synonyms: ['wb shop', 'WILDBERRIES', 'wildberries ru', 'Вайлдберриз', 'ВАЙЛДБЕРРИЗ'],
    })

    await repo.merge(x.id, y.id)

    expect((await repo.findById(y.id))!.synonyms).toEqual([
      'Wildberries RU',
      'WB',
      'wb shop',
      'Вайлдберриз',
    ])
    expect((await repo.findByName('merchant', 'wb'))!.id).toBe(y.id)

    // A duplicate from sync adds nothing new.
    const a = await insertRaw({ id: 'rewe00000001', kind: 'merchant', name: 'Rewe' })
    const b = await insertRaw({ id: 'rewe00000002', kind: 'merchant', name: 'REWE' })
    await repo.merge(b, a)
    expect(await repo.findById(a)).toMatchObject({ name: 'Rewe', synonyms: [] })
    expect(await repo.findById(a)).toMatchObject({ updated_at_utc: new Date(AT) })
  })

  it('refuses to merge a tag into its own descendant', async () => {
    const x = await repo.create({ kind: 'category', name: 'X' })
    const a = await repo.create({ kind: 'category', name: 'A', parent_id: x.id })
    const y = await repo.create({ kind: 'category', name: 'Y', parent_id: a.id })

    const error = await repo.merge(x.id, y.id).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(TagLoopError)
    expect((error as TagLoopError).path).toEqual(['X', 'A', 'Y'])
    const self = await repo.merge(x.id, x.id).catch((e: unknown) => e)
    expect((self as TagLoopError).path).toEqual(['X'])
    expect(await repo.findById(x.id)).toMatchObject({ synonyms: [], merged_into_id: null })
    expect((await repo.findById(a.id))!.parent_id).toBe(x.id)

    // Into an ancestor is fine: the children move up to it.
    await repo.merge(a.id, x.id)
    expect((await repo.findById(y.id))!.parent_id).toBe(x.id)
  })

  it('refuses to merge across kinds', async () => {
    const food = await repo.create({ kind: 'category', name: 'Food' })
    const rewe = await repo.create({ kind: 'merchant', name: 'Rewe' })

    await expect(repo.merge(rewe.id, food.id)).rejects.toThrow(TagKindMismatchError)
    expect(await repo.findById(rewe.id)).toMatchObject({ merged_into_id: null })
    expect((await repo.findById(food.id))!.synonyms).toEqual([])

    // Both tags must be live.
    const gone = await repo.create({ kind: 'merchant', name: 'Gone' })
    await repo.softDelete(gone.id)
    await expect(repo.merge(gone.id, rewe.id)).rejects.toThrow(DeletedTagError)
    await expect(repo.merge(rewe.id, gone.id)).rejects.toThrow(DeletedTagError)
    await expect(repo.merge(rewe.id, asShortId('nowhere00000'))).rejects.toThrow(TagNotFoundError)
  })

  it('TAGS-07.4 refuses to delete a category an expense uses', async () => {
    const food = await repo.create({ kind: 'category', name: 'Food' })
    const snacks = await repo.create({ kind: 'category', name: 'Snacks', parent_id: food.id })
    const groceries = await repo.create({ kind: 'category', name: 'Groceries' })
    const work = await repo.create({ kind: 'tag', name: 'work' })
    const acc = await wallet()
    const t = await spend(acc.id, food.id)

    await expect(repo.softDelete(food.id)).rejects.toThrow(CategoryInUseError)
    expect(await repo.findById(food.id)).not.toBeNull()
    expect((await repo.findById(snacks.id))!.parent_id).toBe(food.id)

    // Other kinds can be deleted while in use; their references stay.
    const tagged = await spend(acc.id, groceries.id, { tags: [work.id] })
    await repo.softDelete(work.id)
    expect(await repo.findById(work.id)).toBeNull()
    expect((await new TransactionsRepository(db).findById(tagged.id))!.tags).toEqual([work.id])

    // Once no live transaction uses the category, it can go.
    await new TransactionsRepository(db).softDelete(t.id)
    await repo.softDelete(food.id)
    expect(await repo.findById(food.id)).toBeNull()
  })

  it('usageCount counts transactions and accounts', async () => {
    const work = await repo.create({ kind: 'tag', name: 'work' })
    const food = await repo.create({ kind: 'category', name: 'Food' })
    const unused = await repo.create({ kind: 'tag', name: 'unused' })
    const acc = await wallet([work.id])
    await spend(acc.id, food.id, { tags: [work.id] })
    const deleted = await spend(acc.id, food.id, { tags: [work.id] })
    await new TransactionsRepository(db).softDelete(deleted.id)

    expect(await repo.usageCount(work.id)).toBe(2)
    expect(await repo.usageCount(food.id)).toBe(1)
    expect(await repo.usageCount(unused.id)).toBe(0)
  })

  describe('archive', () => {
    it('stamps archived_at_utc and updated_at_utc, and unarchive clears it', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        vi.setSystemTime(new Date(AT))
        const rewe = await repo.create({ kind: 'merchant', name: 'Rewe' })
        expect(rewe.archived_at_utc).toBeNull()

        vi.setSystemTime(new Date('2026-10-02T00:00:00.000Z'))
        await repo.archive(rewe.id)
        expect(await repo.findById(rewe.id)).toMatchObject({
          archived_at_utc: new Date('2026-10-02T00:00:00.000Z'),
          updated_at_utc: new Date('2026-10-02T00:00:00.000Z'),
          deleted_at_utc: null,
        })

        // Archiving again changes nothing, not even the stamps.
        vi.setSystemTime(new Date('2026-10-03T00:00:00.000Z'))
        await repo.archive(rewe.id)
        expect((await repo.findById(rewe.id))!.updated_at_utc).toEqual(
          new Date('2026-10-02T00:00:00.000Z'),
        )

        await repo.unarchive(rewe.id)
        expect(await repo.findById(rewe.id)).toMatchObject({
          archived_at_utc: null,
          updated_at_utc: new Date('2026-10-03T00:00:00.000Z'),
        })
        vi.setSystemTime(new Date('2026-10-04T00:00:00.000Z'))
        await repo.unarchive(rewe.id)
        expect((await repo.findById(rewe.id))!.updated_at_utc).toEqual(
          new Date('2026-10-03T00:00:00.000Z'),
        )
      } finally {
        vi.useRealTimers()
      }
    })

    it('takes live tags only', async () => {
      const old = await repo.create({ kind: 'merchant', name: 'Old' })
      await repo.softDelete(old.id)
      await expect(repo.archive(old.id)).rejects.toThrow(DeletedTagError)
      await expect(repo.unarchive(old.id)).rejects.toThrow(DeletedTagError)
      await expect(repo.archive(asShortId('nowhere00000'))).rejects.toThrow(TagNotFoundError)
    })

    it('leaves the children as they are', async () => {
      const summer = await repo.create({ kind: 'journey', name: 'Summer' })
      const lisbon = await repo.create({ kind: 'journey', name: 'Lisbon', parent_id: summer.id })
      await repo.archive(summer.id)
      expect(await repo.findById(lisbon.id)).toMatchObject({
        parent_id: summer.id,
        archived_at_utc: null,
      })
    })

    it('keeps an archived tag live: listed, found by name, its names taken, a parent', async () => {
      const rewe = await repo.create({ kind: 'merchant', name: 'Rewe', synonyms: ['REWE Markt'] })
      await repo.archive(rewe.id)

      expect((await repo.list('merchant')).map((t) => t.id)).toEqual([rewe.id])
      expect((await repo.findByName('merchant', 'rewe'))!.id).toBe(rewe.id)
      expect((await repo.findByName('merchant', 'rewe markt', null))!.id).toBe(rewe.id)
      await expect(repo.create({ kind: 'merchant', name: 'REWE' })).rejects.toThrow(
        DuplicateTagNameError,
      )
      const city = await repo.create({ kind: 'merchant', name: 'Rewe City', parent_id: rewe.id })
      expect(city.parent_id).toBe(rewe.id)
    })

    it('stays on what uses it', async () => {
      const work = await repo.create({ kind: 'tag', name: 'work' })
      const food = await repo.create({ kind: 'category', name: 'Food' })
      const acc = await wallet([work.id])
      await spend(acc.id, food.id, { tags: [work.id] })
      await repo.archive(work.id)
      await repo.archive(food.id)
      expect(await repo.usageCount(work.id)).toBe(2)
      expect(await repo.usageCount(food.id)).toBe(1)
      // A transaction may still be written with them.
      await spend(acc.id, food.id, { tags: [work.id] })
      expect(await repo.usageCount(food.id)).toBe(2)
    })

    it('merges into and out of an archived tag; the target stays archived', async () => {
      const rewe = await repo.create({ kind: 'merchant', name: 'Rewe' })
      const reweMarkt = await repo.create({ kind: 'merchant', name: 'Rewe Markt' })
      const edeka = await repo.create({ kind: 'merchant', name: 'Edeka' })
      await repo.archive(rewe.id)
      await repo.archive(edeka.id)

      await repo.merge(reweMarkt.id, rewe.id)
      expect(await repo.findById(rewe.id)).toMatchObject({ synonyms: ['Rewe Markt'] })
      expect((await repo.findById(rewe.id))!.archived_at_utc).not.toBeNull()

      await repo.merge(edeka.id, rewe.id)
      expect(await repo.findById(edeka.id)).toBeNull()
    })
  })

  describe('archiveWithHistory', () => {
    let coffee: ShortId
    let leisure: ShortId

    beforeEach(async () => {
      const food = await repo.create({ kind: 'category', name: 'Food' })
      coffee = (
        await repo.create({
          kind: 'category',
          name: 'Coffee',
          parent_id: food.id,
          description: 'Beans',
          synonyms: ['Café'],
        })
      ).id
      leisure = (await repo.create({ kind: 'category', name: 'Leisure' })).id
    })

    const copyOf = (id: ShortId) => ({
      id,
      input: {
        kind: 'category' as const,
        name: 'Coffee',
        parent_id: leisure,
        synonyms: ['Café'],
      },
    })

    it('inserts the copy, notes and archives the old tag, then runs alongside, in one transaction', async () => {
      const copyId = newShortId()
      const transaction = vi.spyOn(db, 'transaction')
      let seen: unknown[] = []
      await repo.archiveWithHistory(
        { id: coffee, description: 'Beans\n\nReplaced', copy: copyOf(copyId) },
        async (tx) => {
          // What the transaction holds by now: the copy, and the old tag noted and archived.
          seen = await tx.exec(
            `SELECT id, parent_id, description, archived_at_utc IS NOT NULL AS archived
             FROM tags WHERE id IN (?, ?) ORDER BY name, id = ?`,
            [coffee, copyId, copyId],
          )
          await tx.run("UPDATE tags SET colour = '#123456' WHERE id = ?", [leisure])
        },
      )
      expect(transaction).toHaveBeenCalledOnce()
      expect(seen).toEqual([
        {
          id: coffee,
          parent_id: expect.any(String),
          description: 'Beans\n\nReplaced',
          archived: 1,
        },
        { id: copyId, parent_id: leisure, description: null, archived: 0 },
      ])
      expect(await repo.findById(copyId)).toMatchObject({
        name: 'Coffee',
        parent_id: leisure,
        synonyms: ['Café'],
        archived_at_utc: null,
      })
      const old = await repo.findById(coffee)
      expect(old).toMatchObject({ description: 'Beans\n\nReplaced' })
      expect(old!.archived_at_utc).not.toBeNull()
      expect((await repo.findById(leisure))!.colour).toBe('#123456')
    })

    it('rolls all of it back when alongside throws', async () => {
      const copyId = newShortId()
      await expect(
        repo.archiveWithHistory(
          { id: coffee, description: 'Beans\n\nReplaced', copy: copyOf(copyId) },
          async () => {
            throw new Error('disk')
          },
        ),
      ).rejects.toThrow('disk')
      expect(await repo.findById(copyId)).toBeNull()
      expect((await repo.list('category')).filter((t) => t.name === 'Coffee')).toHaveLength(1)
      expect(await repo.findById(coffee)).toMatchObject({
        description: 'Beans',
        archived_at_utc: null,
      })
    })
  })

  describe('save', () => {
    let details: TagDetailsRepository
    beforeEach(() => {
      details = new TagDetailsRepository(db)
    })

    /** The input that saves the tag as it is, as the dialog opened on it now would. */
    async function asIs(id: ShortId): Promise<TagSaveInput> {
      const tag = (await repo.findById(id))!
      const shown = [...tag.synonyms, ...mergedNames(tag, await repo.listAll())]
      return {
        name: tag.name,
        parent_id: tag.parent_id,
        description: tag.description,
        otherNames: { shown, kept: shown },
        colour: tag.colour,
        icon: tag.icon,
        is_income: tag.is_income,
        details: await readDetailValues(db, id, tag.kind),
      }
    }

    it("stores a category's income flag, null by default", async () => {
      const plain = await repo.create({ kind: 'category', name: 'Food' })
      expect(plain.is_income).toBeNull()
      const earnings = await repo.create({ kind: 'category', name: 'Earnings', is_income: true })
      expect(earnings.is_income).toBe(true)
      expect((await repo.findById(earnings.id))!.is_income).toBe(true)

      await repo.save(earnings.id, { ...(await asIs(earnings.id)), is_income: false })
      expect((await repo.findById(earnings.id))!.is_income).toBe(false)

      await repo.update(earnings.id, { is_income: null })
      expect((await repo.findById(earnings.id))!.is_income).toBeNull()
      await repo.update(earnings.id, { is_income: true })
      expect((await repo.findById(earnings.id))!.is_income).toBe(true)
    })

    it('keeps the flag off other kinds', async () => {
      const shop = await repo.create({ kind: 'merchant', name: 'Shop', is_income: true })
      expect(shop.is_income).toBeNull()
      await repo.save(shop.id, { ...(await asIs(shop.id)), is_income: true })
      expect((await repo.findById(shop.id))!.is_income).toBeNull()
      await repo.update(shop.id, { is_income: true })
      expect((await repo.findById(shop.id))!.is_income).toBeNull()
    })

    /** `asIs`, with only `kept` left of the other names it shows. */
    async function keeping(id: ShortId, kept: string[]): Promise<TagSaveInput> {
      const input = await asIs(id)
      return { ...input, otherNames: { shown: input.otherNames.shown, kept } }
    }

    async function shopInBerlin() {
      const berlin = await repo.create({ kind: 'location', name: 'Berlin' })
      const munich = await repo.create({ kind: 'location', name: 'Munich' })
      const shop = await repo.create({ kind: 'location', name: 'Shop', parent_id: berlin.id })
      await details.setLocation(shop.id, {
        address: 'Weg 1',
        latitude: null,
        longitude: null,
        merchant_id: null,
      })
      return { berlin, munich, shop }
    }

    it('keeps an icon from a newer app as it was, and stamps nothing for it', async () => {
      const tag = await repo.create({ kind: 'category', name: 'Food' })
      const newer = '{"kind":"sticker","pack":"cats","id":7}'
      await db.run('UPDATE tags SET icon = ? WHERE id = ?', [newer, tag.id])
      const before = (await repo.findById(tag.id))!
      expect(before.icon).toEqual({ kind: 'unknown', json: newer })

      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        vi.setSystemTime(new Date(Date.UTC(2030, 0, 1)))
        await repo.save(tag.id, await asIs(tag.id))
        await repo.save(tag.id, { ...(await asIs(tag.id)), description: 'Groceries and meals' })
      } finally {
        vi.useRealTimers()
      }
      const rows = await db.exec<{ icon: string }>('SELECT icon FROM tags WHERE id = ?', [tag.id])
      expect(rows[0]!.icon).toBe(newer)
    })

    it('stamps nothing when the icon is the same value read again', async () => {
      const tag = await repo.create({ kind: 'category', name: 'Food', icon: primeIcon('gift') })
      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        vi.setSystemTime(new Date(Date.UTC(2030, 0, 1)))
        await repo.save(tag.id, { ...(await asIs(tag.id)), icon: primeIcon('gift') })
      } finally {
        vi.useRealTimers()
      }
      expect((await repo.findById(tag.id))!.updated_at_utc).toEqual(tag.updated_at_utc)
    })

    it('renames, moves and writes details in one go', async () => {
      const { munich, shop } = await shopInBerlin()
      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        const later = new Date(Date.UTC(2030, 0, 1))
        vi.setSystemTime(later)
        await repo.save(shop.id, {
          ...(await asIs(shop.id)),
          name: 'Rewe',
          parent_id: munich.id,
          otherNames: { shown: [], kept: ['REWE Markt'] },
          details: {
            ...(await asIs(shop.id)).details,
            address: 'Main St 1',
            position: { latitude: 48.1, longitude: 11.6 },
          },
        })
        expect(await repo.findById(shop.id)).toMatchObject({
          name: 'Rewe',
          parent_id: munich.id,
          synonyms: ['REWE Markt'],
          moved_at_utc: later,
          updated_at_utc: later,
        })
        expect(await details.getLocation(shop.id)).toMatchObject({
          address: 'Main St 1',
          latitude: 48.1,
          longitude: 11.6,
        })
      } finally {
        vi.useRealTimers()
      }
    })

    it('changes nothing when the name is taken at the new parent', async () => {
      const { berlin, munich, shop } = await shopInBerlin()
      await repo.create({ kind: 'location', name: 'Rewe', parent_id: munich.id })
      await expect(
        repo.save(shop.id, {
          ...(await asIs(shop.id)),
          name: 'rewe',
          parent_id: munich.id,
          details: { ...(await asIs(shop.id)).details, address: 'Main St 1' },
        }),
      ).rejects.toThrow(DuplicateTagNameError)
      expect(await repo.findById(shop.id)).toMatchObject({ name: 'Shop', parent_id: berlin.id })
      expect(await details.getLocation(shop.id)).toMatchObject({ address: 'Weg 1' })
    })

    it('checks every name at a new parent, not only the changed ones', async () => {
      const { munich, shop } = await shopInBerlin()
      await repo.create({ kind: 'location', name: 'Shop', parent_id: munich.id })
      await expect(
        repo.save(shop.id, { ...(await asIs(shop.id)), parent_id: munich.id }),
      ).rejects.toThrow(DuplicateTagNameError)
    })

    it('refuses a move under its own descendant and changes nothing', async () => {
      const food = await repo.create({ kind: 'category', name: 'Food' })
      const groceries = await repo.create({
        kind: 'category',
        name: 'Groceries',
        parent_id: food.id,
      })
      const error = await repo
        .save(food.id, { ...(await asIs(food.id)), parent_id: groceries.id, description: 'Eats' })
        .catch((e: unknown) => e)
      expect(error).toBeInstanceOf(TagLoopError)
      expect((error as TagLoopError).path).toEqual(['Food', 'Groceries'])
      expect(await repo.findById(food.id)).toMatchObject({ parent_id: null, description: null })
    })

    it('refuses a parent of another kind', async () => {
      const food = await repo.create({ kind: 'category', name: 'Food' })
      const rewe = await repo.create({ kind: 'merchant', name: 'Rewe' })
      await expect(
        repo.save(rewe.id, { ...(await asIs(rewe.id)), parent_id: food.id }),
      ).rejects.toThrow(TagKindMismatchError)
    })

    it('does not bump updated_at_utc when nothing changed', async () => {
      const { shop } = await shopInBerlin()
      const before = (await repo.findById(shop.id))!
      const detailsBefore = await db.exec('SELECT * FROM location_details WHERE tag_id = ?', [
        shop.id,
      ])
      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        vi.setSystemTime(new Date(Date.UTC(2030, 0, 1)))
        // '' is no description and no address, as NULL is.
        const input = await asIs(shop.id)
        await repo.save(shop.id, {
          ...input,
          description: '',
          otherNames: { shown: [], kept: [' '] },
        })
      } finally {
        vi.useRealTimers()
      }
      expect(await repo.findById(shop.id)).toEqual(before)
      expect(await db.exec('SELECT * FROM location_details WHERE tag_id = ?', [shop.id])).toEqual(
        detailsBefore,
      )
    })

    it('does not re-check names the tag already had at its parent', async () => {
      // Two siblings with one name, as a sync leaves them.
      const a = await insertRaw({ id: 'reweA0000001', kind: 'merchant', name: 'Rewe' })
      await insertRaw({ id: 'reweB0000001', kind: 'merchant', name: 'Rewe' })
      await repo.save(a, { ...(await asIs(a)), description: 'The supermarket' })
      expect(await repo.findById(a)).toMatchObject({ description: 'The supermarket' })
    })

    it('trims other names and drops empty ones, the main name and repeats', async () => {
      const rewe = await repo.create({ kind: 'merchant', name: 'Rewe' })
      await repo.save(
        rewe.id,
        await keeping(rewe.id, [' REWE Markt ', '', 'rewe', 'Rewe markt', 'Billa']),
      )
      expect((await repo.findById(rewe.id))!.synonyms).toEqual(['REWE Markt', 'Billa'])
    })

    it('keeps a link to a tag deleted since', async () => {
      const { shop } = await shopInBerlin()
      const rewe = await repo.create({ kind: 'merchant', name: 'Rewe' })
      await details.setLocation(shop.id, {
        address: 'Weg 1',
        latitude: null,
        longitude: null,
        merchant_id: rewe.id,
      })
      await repo.softDelete(rewe.id)
      const input = await asIs(shop.id)
      await repo.save(shop.id, { ...input, details: { ...input.details, address: 'Weg 2' } })
      expect(await details.getLocation(shop.id)).toMatchObject({
        address: 'Weg 2',
        merchant_id: rewe.id,
      })
    })

    it('refuses a new link to a deleted tag', async () => {
      const { shop } = await shopInBerlin()
      const rewe = await repo.create({ kind: 'merchant', name: 'Rewe' })
      await repo.softDelete(rewe.id)
      const input = await asIs(shop.id)
      await expect(
        repo.save(shop.id, { ...input, details: { ...input.details, merchant_id: rewe.id } }),
      ).rejects.toThrow(DeletedTagError)
    })

    it('rolls back the rename and move when the details are refused after them', async () => {
      // The link check runs after the tag row is written: only the
      // transaction keeps the rename and the move from staying.
      const { berlin, munich, shop } = await shopInBerlin()
      const rewe = await repo.create({ kind: 'merchant', name: 'Rewe' })
      await repo.softDelete(rewe.id)
      const input = await asIs(shop.id)
      await expect(
        repo.save(shop.id, {
          ...input,
          name: 'Rewe Mitte',
          parent_id: munich.id,
          details: { ...input.details, merchant_id: rewe.id },
        }),
      ).rejects.toThrow(DeletedTagError)
      expect(await repo.findById(shop.id)).toMatchObject({ name: 'Shop', parent_id: berlin.id })
    })

    it('refuses journey dates that end before they start', async () => {
      const rome = await repo.create({ kind: 'journey', name: 'Rome' })
      const input = await asIs(rome.id)
      await expect(
        repo.save(rome.id, {
          ...input,
          details: { ...input.details, start_date: '2026-05-09', end_date: '2026-05-01' },
        }),
      ).rejects.toThrow(InvalidTagDetailsError)
    })

    it('ignores detail fields of other kinds', async () => {
      const food = await repo.create({ kind: 'category', name: 'Food' })
      const input = await asIs(food.id)
      await repo.save(food.id, { ...input, details: { ...input.details, address: 'Weg 1' } })
      expect(await db.exec('SELECT * FROM location_details')).toEqual([])
    })

    it('refuses a deleted tag', async () => {
      const food = await repo.create({ kind: 'category', name: 'Food' })
      const input = await asIs(food.id)
      await repo.softDelete(food.id)
      await expect(repo.save(food.id, input)).rejects.toThrow(DeletedTagError)
    })

    describe('retired names', () => {
      it('a removed merged name no longer finds the tag', async () => {
        const job = await repo.create({ kind: 'tag', name: 'job', synonyms: ['occupation'] })
        const work = await repo.create({ kind: 'tag', name: 'work' })
        await repo.merge(job.id, work.id)
        await repo.save(work.id, await keeping(work.id, ['occupation']))

        expect(await repo.findById(work.id)).toMatchObject({
          synonyms: ['occupation'],
          retired_names: ['job'],
        })
        expect(await repo.findByName('tag', 'job')).toBeNull()
        expect((await repo.findByName('tag', 'occupation'))?.id).toBe(work.id)
        expect((await repo.findByName('tag', 'work'))?.id).toBe(work.id)
      })

      it('retires a name only the merged tag holds', async () => {
        // A chain merged on two devices: the end never got the name as a synonym.
        const work = await repo.create({ kind: 'tag', name: 'work' })
        await insertRaw({
          id: 'job000000001',
          kind: 'tag',
          name: 'job',
          deleted: AT,
          mergedInto: work.id,
        })
        expect((await repo.findByName('tag', 'job'))?.id).toBe(work.id)

        await repo.save(work.id, await asIs(work.id)) // lists it: nothing changes
        expect((await repo.findById(work.id))!.retired_names).toEqual([])

        await repo.save(work.id, await keeping(work.id, []))
        expect((await repo.findById(work.id))!.retired_names).toEqual(['job'])
        expect(await repo.findByName('tag', 'job')).toBeNull()
      })

      it('keeps a merged-only name that is listed', async () => {
        const work = await repo.create({ kind: 'tag', name: 'work' })
        await insertRaw({
          id: 'job000000001',
          kind: 'tag',
          name: 'job',
          deleted: AT,
          mergedInto: work.id,
        })
        await repo.save(work.id, await keeping(work.id, ['job']))
        expect(await repo.findById(work.id)).toMatchObject({ synonyms: [], retired_names: [] })
        expect((await repo.findByName('tag', 'job'))?.id).toBe(work.id)
      })

      it('a name typed again finds the tag again', async () => {
        const job = await repo.create({ kind: 'tag', name: 'job' })
        const work = await repo.create({ kind: 'tag', name: 'work' })
        await repo.merge(job.id, work.id)
        await repo.save(work.id, await keeping(work.id, []))
        await repo.save(work.id, await keeping(work.id, ['Job']))
        expect(await repo.findById(work.id)).toMatchObject({
          synonyms: ['Job'],
          retired_names: [],
        })

        await repo.update(work.id, { synonyms: [] })
        await repo.save(work.id, await keeping(work.id, []))
        await repo.update(work.id, { synonyms: ['job'] })
        expect((await repo.findById(work.id))!.retired_names).toEqual([])
      })

      it('a retired name stays retired after a further merge', async () => {
        const job = await repo.create({ kind: 'tag', name: 'job' })
        const work = await repo.create({ kind: 'tag', name: 'work' })
        const employment = await repo.create({ kind: 'tag', name: 'employment' })
        await repo.merge(job.id, work.id)
        await repo.save(work.id, await keeping(work.id, []))
        await repo.merge(work.id, employment.id)

        expect(await repo.findById(employment.id)).toMatchObject({
          synonyms: ['work'],
          retired_names: ['job'],
        })
        expect(await repo.findByName('tag', 'job')).toBeNull()
        expect((await repo.findByName('tag', 'work'))?.id).toBe(employment.id)
      })

      it('is skipped on any tag of the chain, not only at its end', async () => {
        const end = await repo.create({ kind: 'tag', name: 'employment' })
        await db.run(
          `INSERT INTO tags (id, kind, name, parent_id, moved_at_utc, synonyms, retired_names,
                             merged_into_id, created_at_utc, updated_at_utc, deleted_at_utc)
           VALUES ('work00000001', 'tag', 'work', NULL, ?, '[]', '["job"]', ?, ?, ?, ?)`,
          [AT, end.id, AT, AT, AT],
        )
        await insertRaw({
          id: 'job000000001',
          kind: 'tag',
          name: 'job',
          deleted: AT,
          mergedInto: 'work00000001',
        })
        expect(await repo.findByName('tag', 'job')).toBeNull()
        expect((await repo.findByName('tag', 'work'))?.id).toBe(end.id)
      })

      it("a merge does not retire the target's own merged name", async () => {
        // The target holds "gig" only through a merged tag (a chain merged on
        // two devices); the source retired a "gig" of its own.
        const work = await repo.create({ kind: 'tag', name: 'work' })
        await insertRaw({
          id: 'gig000000001',
          kind: 'tag',
          name: 'gig',
          deleted: AT,
          mergedInto: work.id,
        })
        const job = await repo.create({ kind: 'tag', name: 'job' })
        await db.run(`UPDATE tags SET retired_names = '["gig"]' WHERE id = ?`, [job.id])
        await repo.merge(job.id, work.id)
        expect((await repo.findById(work.id))!.retired_names).toEqual([])
        expect((await repo.findByName('tag', 'gig'))?.id).toBe(work.id)
      })

      it('defaults to none and round-trips', async () => {
        const work = await repo.create({ kind: 'tag', name: 'work' })
        expect(work.retired_names).toEqual([])
        expect((await repo.listAll())[0]!.retired_names).toEqual([])
      })
    })

    // The dialog sends the other names it showed when it opened and the ones
    // it has on Save; meanwhile another tab, or a sync, may change the tag.
    describe('other names changed since the dialog opened', () => {
      it('keeps names merged in meanwhile, and an unchanged save stamps nothing', async () => {
        const work = await repo.create({ kind: 'tag', name: 'work', synonyms: ['wb'] })
        const opened = await asIs(work.id)
        const job = await repo.create({ kind: 'tag', name: 'job' })
        await repo.merge(job.id, work.id)
        const merged = (await repo.findById(work.id))!

        vi.useFakeTimers({ toFake: ['Date'] })
        try {
          vi.setSystemTime(new Date(Date.UTC(2030, 0, 1)))
          await repo.save(work.id, opened)
        } finally {
          vi.useRealTimers()
        }
        expect(await repo.findById(work.id)).toEqual(merged)
        expect(merged).toMatchObject({ synonyms: ['wb', 'job'], retired_names: [] })
        expect((await repo.findByName('tag', 'job'))?.id).toBe(work.id)
      })

      it('keeps a synonym added meanwhile while applying a removal', async () => {
        const work = await repo.create({ kind: 'tag', name: 'work', synonyms: ['wb'] })
        const opened = await asIs(work.id)
        await repo.update(work.id, { synonyms: ['wb', 'gig'] })
        await repo.save(work.id, { ...opened, otherNames: { shown: ['wb'], kept: [] } })
        expect(await repo.findById(work.id)).toMatchObject({ synonyms: ['gig'], retired_names: [] })
        expect(await repo.findByName('tag', 'wb')).toBeNull()
      })

      it('still retires a removed merged name, and adds a typed one', async () => {
        const job = await repo.create({ kind: 'tag', name: 'job' })
        const work = await repo.create({ kind: 'tag', name: 'work', synonyms: ['wb'] })
        await repo.merge(job.id, work.id)
        const opened = await keeping(work.id, ['wb', 'occupation'])
        expect(opened.otherNames.shown).toEqual(['wb', 'job'])
        await repo.update(work.id, { synonyms: ['wb', 'job', 'gig'] })
        await repo.save(work.id, opened)
        expect(await repo.findById(work.id)).toMatchObject({
          synonyms: ['wb', 'gig', 'occupation'],
          retired_names: ['job'],
        })
        expect(await repo.findByName('tag', 'job')).toBeNull()
      })

      it('does nothing for a removed name that is gone already', async () => {
        const work = await repo.create({ kind: 'tag', name: 'work', synonyms: ['wb'] })
        const opened = await asIs(work.id)
        await repo.update(work.id, { synonyms: [] })
        const before = (await repo.findById(work.id))!
        await repo.save(work.id, { ...opened, otherNames: { shown: ['wb'], kept: [] } })
        expect(await repo.findById(work.id)).toEqual(before)
      })

      it('leaves a name retired meanwhile retired when it was kept untouched', async () => {
        const job = await repo.create({ kind: 'tag', name: 'job' })
        const work = await repo.create({ kind: 'tag', name: 'work' })
        await repo.merge(job.id, work.id)
        const opened = await asIs(work.id)
        expect(opened.otherNames.shown).toEqual(['job'])
        await repo.save(work.id, await keeping(work.id, [])) // another tab removes it
        await repo.save(work.id, opened)
        expect((await repo.findById(work.id))!.retired_names).toEqual(['job'])
        expect(await repo.findByName('tag', 'job')).toBeNull()
      })

      it('checks a typed name at its level, not the names added meanwhile', async () => {
        await repo.create({ kind: 'tag', name: 'gig' })
        const work = await repo.create({ kind: 'tag', name: 'work' })
        const opened = await asIs(work.id)
        // A sync brings a synonym that another tag here is called too.
        await db.run(`UPDATE tags SET synonyms = '["Gig"]' WHERE id = ?`, [work.id])
        await repo.save(work.id, { ...opened, description: 'Paid' })
        expect(await repo.findById(work.id)).toMatchObject({
          synonyms: ['Gig'],
          description: 'Paid',
        })
        await expect(
          repo.save(work.id, { ...opened, otherNames: { shown: [], kept: ['GIG', 'wb'] } }),
        ).resolves.toBeUndefined()
        await repo.create({ kind: 'tag', name: 'Side job' })
        await expect(
          repo.save(work.id, { ...opened, otherNames: { shown: [], kept: ['side job'] } }),
        ).rejects.toThrow(DuplicateTagNameError)
      })
    })
  })

  describe('create with details', () => {
    let details: TagDetailsRepository
    beforeEach(() => {
      details = new TagDetailsRepository(db)
    })

    const none = {
      address: null,
      position: null,
      merchant_id: null,
      radius_metres: null,
      auto_match: null,
      is_online: null,
      default_category_id: null,
      start_date: null,
      end_date: null,
      currency: null,
    }

    it('writes the details in the same transaction', async () => {
      const groceries = await repo.create({ kind: 'category', name: 'Groceries' })
      const rewe = await repo.create({
        kind: 'merchant',
        name: 'Rewe',
        details: { ...none, default_category_id: groceries.id },
      })
      expect(await details.getMerchant(rewe.id)).toEqual({
        tag_id: rewe.id,
        default_category_id: groceries.id,
        auto_match: true,
        is_online: false,
      })
    })

    it('creates no tag when the details are refused', async () => {
      const groceries = await repo.create({ kind: 'category', name: 'Groceries' })
      await repo.softDelete(groceries.id)
      await expect(
        repo.create({
          kind: 'merchant',
          name: 'Rewe',
          details: { ...none, default_category_id: groceries.id },
        }),
      ).rejects.toThrow(DeletedTagError)
      expect(await repo.findByName('merchant', 'Rewe')).toBeNull()
    })

    it("checks a journey's currency and stores it upper-cased", async () => {
      const georgia = await repo.create({
        kind: 'journey',
        name: 'Georgia',
        details: { ...none, currency: ' gel ' },
      })
      expect((await details.getJourney(georgia.id))!.currency).toBe('GEL')
      await expect(
        repo.create({ kind: 'journey', name: 'Armenia', details: { ...none, currency: 'A MD' } }),
      ).rejects.toThrow(InvalidTagDetailsError)
      expect(await repo.findByName('journey', 'Armenia')).toBeNull()

      const save = (currency: string | null) =>
        repo.save(georgia.id, {
          name: 'Georgia',
          parent_id: null,
          description: null,
          otherNames: { shown: [], kept: [] },
          colour: null,
          icon: null,
          is_income: null,
          details: { ...none, currency },
        })
      await save('lari')
      expect((await details.getJourney(georgia.id))!.currency).toBe('LARI')
      await expect(save('la ri')).rejects.toThrow(InvalidTagDetailsError)
      await save('')
      expect((await details.getJourney(georgia.id))!.currency).toBeNull()
    })

    it('writes no details row when every field is empty', async () => {
      await repo.create({ kind: 'journey', name: 'Rome', details: none })
      expect(await db.exec('SELECT * FROM journey_details')).toEqual([])
    })
  })

  describe('merging details', () => {
    let details: TagDetailsRepository
    beforeEach(() => {
      details = new TagDetailsRepository(db)
    })

    async function twoLocations() {
      const a = await repo.create({ kind: 'location', name: 'REWE Mitte' })
      const b = await repo.create({ kind: 'location', name: 'REWE Markt' })
      return { a, b }
    }

    it("fills the target's empty details from the source", async () => {
      const { a, b } = await twoLocations()
      const rewe = await repo.create({ kind: 'merchant', name: 'REWE' })
      await details.setLocation(a.id, {
        address: 'Weg 1',
        latitude: 52.5,
        longitude: 13.4,
        merchant_id: rewe.id,
      })
      await repo.merge(a.id, b.id)
      expect(await details.getLocation(b.id)).toEqual({
        tag_id: b.id,
        address: 'Weg 1',
        latitude: 52.5,
        longitude: 13.4,
        merchant_id: rewe.id,
        radius_metres: 10,
        auto_match: true,
      })
    })

    it('keeps the target value when the source has none, and leaves its row alone', async () => {
      const { a, b } = await twoLocations()
      await details.setLocation(b.id, {
        address: 'Weg 2',
        latitude: null,
        longitude: null,
        merchant_id: null,
      })
      const before = await db.exec('SELECT * FROM location_details WHERE tag_id = ?', [b.id])
      await repo.merge(a.id, b.id)
      expect(await db.exec('SELECT * FROM location_details WHERE tag_id = ?', [b.id])).toEqual(
        before,
      )
    })

    it('asks about a differing radius like any other detail', async () => {
      const { a, b } = await twoLocations()
      const at = { address: null, latitude: null, longitude: null, merchant_id: null }
      await details.setLocation(a.id, { ...at, radius_metres: 80 })
      await details.setLocation(b.id, at)
      expect(await repo.detailConflicts(a.id, b.id)).toEqual([
        { field: 'radius_metres', source: 80, target: 10 },
      ])
      await repo.merge(a.id, b.id, { radius_metres: 80 })
      expect((await details.getLocation(b.id))!.radius_metres).toBe(80)
    })

    it('asks which matching flag to keep when they differ', async () => {
      const { a, b } = await twoLocations()
      const at = { address: null, latitude: null, longitude: null, merchant_id: null }
      await details.setLocation(a.id, { ...at, auto_match: false })
      await details.setLocation(b.id, at)
      expect(await repo.detailConflicts(a.id, b.id)).toEqual([
        { field: 'auto_match', source: false, target: true },
      ])
      await repo.merge(a.id, b.id, { auto_match: false })
      expect((await details.getLocation(b.id))!.auto_match).toBe(false)
    })

    it("fills a journey's currency from the source, and asks when the two differ", async () => {
      const a = await repo.create({ kind: 'journey', name: 'Tbilisi' })
      const b = await repo.create({ kind: 'journey', name: 'Georgia' })
      const c = await repo.create({ kind: 'journey', name: 'Armenia' })
      const dates = { start_date: null, end_date: null }
      await details.setJourney(a.id, { ...dates, currency: 'GEL' })
      await repo.merge(a.id, b.id)
      expect((await details.getJourney(b.id))!.currency).toBe('GEL')

      await details.setJourney(c.id, { ...dates, currency: 'AMD' })
      expect(await repo.detailConflicts(c.id, b.id)).toEqual([
        { field: 'currency', source: 'AMD', target: 'GEL' },
      ])
      await expect(repo.merge(c.id, b.id)).rejects.toThrow(MergeConflictError)
      // Another one, typed: checked and stored like a saved one.
      await expect(repo.merge(c.id, b.id, { currency: 'U SD' })).rejects.toThrow(
        InvalidTagDetailsError,
      )
      expect(await repo.findById(c.id)).not.toBeNull()
      await repo.merge(c.id, b.id, { currency: ' usd ' })
      expect((await details.getJourney(b.id))!.currency).toBe('USD')
    })

    it("asks which of two merchants' matching flags to keep when they differ", async () => {
      const a = await repo.create({ kind: 'merchant', name: 'REWE' })
      const b = await repo.create({ kind: 'merchant', name: 'REWE Markt' })
      await details.setMerchant(a.id, { default_category_id: null })
      await details.setMerchant(b.id, { default_category_id: null, auto_match: false })
      expect(await repo.detailConflicts(a.id, b.id)).toEqual([
        { field: 'auto_match', source: true, target: false },
      ])
      await repo.merge(a.id, b.id, { auto_match: true })
      expect((await details.getMerchant(b.id))!.auto_match).toBe(true)
    })

    it('a merge asks when the merchants differ on online', async () => {
      const a = await repo.create({ kind: 'merchant', name: 'Zalando' })
      const b = await repo.create({ kind: 'merchant', name: 'Zalando DE' })
      await details.setMerchant(a.id, { default_category_id: null, is_online: true })
      await details.setMerchant(b.id, { default_category_id: null })
      expect(await repo.detailConflicts(a.id, b.id)).toEqual([
        { field: 'is_online', source: true, target: false },
      ])
      await repo.merge(a.id, b.id, { is_online: true })
      expect((await details.getMerchant(b.id))!.is_online).toBe(true)
    })

    it('treats equal values as no conflict', async () => {
      const { a, b } = await twoLocations()
      const same = { address: 'Weg 1', latitude: 52.5, longitude: 13.4, merchant_id: null }
      await details.setLocation(a.id, same)
      await details.setLocation(b.id, same)
      expect(await repo.detailConflicts(a.id, b.id)).toEqual([])
      await repo.merge(a.id, b.id)
      expect(await details.getLocation(b.id)).toMatchObject(same)
    })

    it('counts a half-set position as none', async () => {
      const { a, b } = await twoLocations()
      // setLocation refuses a lone coordinate; old data or a sync can still hold one.
      await db.run(
        `INSERT INTO location_details (tag_id, latitude, created_at_utc, updated_at_utc)
         VALUES (?, 1, ?, ?)`,
        [a.id, AT, AT],
      )
      await details.setLocation(b.id, {
        address: null,
        latitude: 5,
        longitude: 6,
        merchant_id: null,
      })
      expect(await repo.detailConflicts(a.id, b.id)).toEqual([])
    })

    it('refuses a conflicting merge without a resolution', async () => {
      const { a, b } = await twoLocations()
      await details.setLocation(a.id, {
        address: 'Weg 1',
        latitude: 52.5,
        longitude: 13.4,
        merchant_id: null,
      })
      await details.setLocation(b.id, {
        address: 'Weg 2',
        latitude: 48.1,
        longitude: 11.6,
        merchant_id: null,
      })
      const error = await repo.merge(a.id, b.id).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(MergeConflictError)
      expect((error as MergeConflictError).conflicts.map((c) => c.field)).toEqual([
        'address',
        'position',
      ])
      expect(await repo.findById(a.id)).toMatchObject({ merged_into_id: null })
      expect(await details.getLocation(b.id)).toMatchObject({ address: 'Weg 2', latitude: 48.1 })
    })

    it('stores a resolved third value, or the source side, or null', async () => {
      const { a, b } = await twoLocations()
      await details.setLocation(a.id, {
        address: 'Weg 1',
        latitude: 52.5,
        longitude: 13.4,
        merchant_id: null,
      })
      await details.setLocation(b.id, {
        address: 'Weg 2',
        latitude: 48.1,
        longitude: 11.6,
        merchant_id: null,
      })
      await repo.merge(a.id, b.id, {
        address: 'Weg 3',
        position: { latitude: 52.5, longitude: 13.4 },
      })
      expect(await details.getLocation(b.id)).toMatchObject({
        address: 'Weg 3',
        latitude: 52.5,
        longitude: 13.4,
      })
    })

    it('lets a resolution clear a field; ignores fields of other kinds', async () => {
      const { a, b } = await twoLocations()
      await details.setLocation(a.id, {
        address: 'Weg 1',
        latitude: null,
        longitude: null,
        merchant_id: null,
      })
      await details.setLocation(b.id, {
        address: 'Weg 2',
        latitude: null,
        longitude: null,
        merchant_id: null,
      })
      await repo.merge(a.id, b.id, { address: null, start_date: '2026-01-01' })
      expect(await details.getLocation(b.id)).toMatchObject({ address: null })
      expect(await db.exec('SELECT * FROM journey_details')).toEqual([])
    })

    it('creates the target row when missing, for merchants and journeys too', async () => {
      const food = await repo.create({ kind: 'category', name: 'Food' })
      const m1 = await repo.create({ kind: 'merchant', name: 'REWE' })
      const m2 = await repo.create({ kind: 'merchant', name: 'REWE Markt' })
      await details.setMerchant(m1.id, { default_category_id: food.id })
      await repo.merge(m1.id, m2.id)
      expect(await details.getMerchant(m2.id)).toEqual({
        tag_id: m2.id,
        default_category_id: food.id,
        auto_match: true,
        is_online: false,
      })

      const j1 = await repo.create({ kind: 'journey', name: 'Rome' })
      const j2 = await repo.create({ kind: 'journey', name: 'Roma' })
      await details.setJourney(j1.id, { start_date: '2026-05-01', end_date: '2026-05-09' })
      await details.setJourney(j2.id, { start_date: '2026-05-02', end_date: null })
      expect((await repo.detailConflicts(j1.id, j2.id)).map((c) => c.field)).toEqual(['start_date'])
      await repo.merge(j1.id, j2.id, { start_date: '2026-05-01' })
      expect(await details.getJourney(j2.id)).toMatchObject({
        start_date: '2026-05-01',
        end_date: '2026-05-09',
      })
    })

    it('requires a resolved link to be a live tag of the right kind', async () => {
      const { a, b } = await twoLocations()
      const food = await repo.create({ kind: 'category', name: 'Food' })
      await expect(repo.merge(a.id, b.id, { merchant_id: food.id })).rejects.toThrow(
        TagKindMismatchError,
      )
      expect(await repo.findById(a.id)).toMatchObject({ merged_into_id: null })
    })

    it('detailConflicts lists the differing fields and refuses dead or mixed-kind tags', async () => {
      const { a, b } = await twoLocations()
      const food = await repo.create({ kind: 'category', name: 'Food' })
      await details.setLocation(a.id, {
        address: 'Weg 1',
        latitude: null,
        longitude: null,
        merchant_id: null,
      })
      await details.setLocation(b.id, {
        address: 'Weg 2',
        latitude: null,
        longitude: null,
        merchant_id: null,
      })
      expect(await repo.detailConflicts(a.id, b.id)).toEqual([
        { field: 'address', source: 'Weg 1', target: 'Weg 2' },
      ])
      await expect(repo.detailConflicts(a.id, food.id)).rejects.toThrow(TagKindMismatchError)
      await expect(repo.detailConflicts(a.id, asShortId('nonexistent1'))).rejects.toThrow(
        TagNotFoundError,
      )
    })

    it('is not blocked by a link the target already has to a tag deleted since', async () => {
      const food = await repo.create({ kind: 'category', name: 'Food' })
      const m1 = await repo.create({ kind: 'merchant', name: 'REWE' })
      const m2 = await repo.create({ kind: 'merchant', name: 'REWE Markt' })
      await details.setMerchant(m2.id, { default_category_id: food.id })
      await repo.softDelete(food.id) // allowed: no transaction uses it

      await repo.merge(m1.id, m2.id)
      expect(await repo.findById(m1.id)).toBeNull()
      expect((await details.getMerchant(m2.id))!.default_category_id).toBe(food.id)
    })

    it("fills the target's empty default category with the source's link to a deleted one", async () => {
      const food = await repo.create({ kind: 'category', name: 'Food' })
      const m1 = await repo.create({ kind: 'merchant', name: 'REWE' })
      const m2 = await repo.create({ kind: 'merchant', name: 'REWE Markt' })
      await details.setMerchant(m1.id, { default_category_id: food.id })
      await repo.softDelete(food.id)

      await repo.merge(m1.id, m2.id)
      expect(await repo.findById(m1.id)).toBeNull()
      expect((await details.getMerchant(m2.id))!.default_category_id).toBe(food.id)
    })

    it("fills the target's empty merchant with the source's link to a merchant deleted since", async () => {
      const { a, b } = await twoLocations()
      const rewe = await repo.create({ kind: 'merchant', name: 'REWE' })
      await details.setLocation(a.id, {
        address: null,
        latitude: null,
        longitude: null,
        merchant_id: rewe.id,
      })
      await repo.softDelete(rewe.id)

      await repo.merge(a.id, b.id)
      expect((await details.getLocation(b.id))!.merchant_id).toBe(rewe.id)
    })

    it('still refuses a resolved link on neither side that is deleted', async () => {
      const food = await repo.create({ kind: 'category', name: 'Food' })
      const drinks = await repo.create({ kind: 'category', name: 'Drinks' })
      const m1 = await repo.create({ kind: 'merchant', name: 'REWE' })
      const m2 = await repo.create({ kind: 'merchant', name: 'REWE Markt' })
      await details.setMerchant(m1.id, { default_category_id: food.id })
      await repo.softDelete(food.id)
      await repo.softDelete(drinks.id)

      await expect(repo.merge(m1.id, m2.id, { default_category_id: drinks.id })).rejects.toThrow(
        DeletedTagError,
      )
      expect(await repo.findById(m1.id)).toMatchObject({ merged_into_id: null })
      expect(await details.getMerchant(m2.id)).toBeNull()
    })

    it("accepts a resolved link equal to the source's deleted one", async () => {
      const { a, b } = await twoLocations()
      const rewe = await repo.create({ kind: 'merchant', name: 'REWE' })
      const edeka = await repo.create({ kind: 'merchant', name: 'EDEKA' })
      const link = (merchant_id: ShortId) => ({
        address: null,
        latitude: null,
        longitude: null,
        merchant_id,
      })
      await details.setLocation(a.id, link(rewe.id))
      await details.setLocation(b.id, link(edeka.id))
      await repo.softDelete(rewe.id)

      await repo.merge(a.id, b.id, { merchant_id: rewe.id })
      expect((await details.getLocation(b.id))!.merchant_id).toBe(rewe.id)
    })

    it('checks changed journey dates', async () => {
      const j1 = await repo.create({ kind: 'journey', name: 'Rome' })
      const j2 = await repo.create({ kind: 'journey', name: 'Roma' })
      await details.setJourney(j1.id, { start_date: '2026-05-10', end_date: null })
      await details.setJourney(j2.id, { start_date: null, end_date: '2026-05-05' })

      // Filling the empty ends would leave the journey ending before it starts.
      await expect(repo.merge(j1.id, j2.id)).rejects.toThrow(InvalidTagDetailsError)
      await expect(repo.merge(j1.id, j2.id, { start_date: '2026-02-30' })).rejects.toThrow(
        InvalidTagDetailsError,
      )
      expect(await repo.findById(j1.id)).toMatchObject({ merged_into_id: null })

      await repo.merge(j1.id, j2.id, { start_date: '2026-05-01' })
      expect(await details.getJourney(j2.id)).toMatchObject({
        start_date: '2026-05-01',
        end_date: '2026-05-05',
      })
    })
  })

  describe('continueJourney', () => {
    const TODAY = '2026-10-28'
    let details: TagDetailsRepository
    beforeEach(() => {
      details = new TagDetailsRepository(db)
    })
    const startingToday = (name: string) => ({
      name,
      details: { ...noDetails(), start_date: TODAY },
    })
    const journeyRows = async () =>
      db.exec<{ id: string; name: string; parent_id: string | null }>(
        "SELECT id, name, parent_id FROM tags WHERE kind = 'journey' ORDER BY name",
      )

    it('puts a top-level journey under a new one named after its months, ends it, starts the next', async () => {
      const georgia = await repo.create({
        kind: 'journey',
        name: 'Georgia',
        colour: '#ef4444',
        details: { ...noDetails(), start_date: '2026-07-14', currency: 'GEL' },
      })
      const armenia = await repo.continueJourney(georgia.id, startingToday('Armenia'), TODAY)

      const parent = (await repo.findByName('journey', 'Jul–Oct 2026', null))!
      expect(parent).toMatchObject({
        parent_id: null,
        colour: '#ef4444', // Georgia's own
        icon: primeIcon('globe'), // Georgia shows its kind's icon: copied as it shows
      })
      expect((await details.getJourney(parent.id))!.currency).toBe('GEL')
      const moved = (await repo.findById(georgia.id))!
      expect(moved.parent_id).toBe(parent.id)
      expect(moved.moved_at_utc.getTime()).toBeGreaterThanOrEqual(georgia.moved_at_utc.getTime())
      expect(await details.getJourney(georgia.id)).toMatchObject({
        start_date: '2026-07-14',
        end_date: TODAY,
        currency: 'GEL',
      })
      expect(armenia).toMatchObject({ name: 'Armenia', kind: 'journey', parent_id: parent.id })
      expect(await details.getJourney(armenia.id)).toMatchObject({
        start_date: TODAY,
        end_date: null,
        currency: null, // inherits GEL from the new parent
      })
    })

    it('copies the look a journey shows: a default colour too', async () => {
      const trip = await repo.create({ kind: 'journey', name: 'Trip', icon: primeIcon('car') })
      await details.setJourney(trip.id, { start_date: '2026-10-01', end_date: null })
      await repo.continueJourney(trip.id, startingToday('Next'), TODAY)
      const parent = (await repo.findByName('journey', 'Oct 2026', null))!
      const shown = (await repo.findById(trip.id))!
      expect(parent.icon).toEqual(primeIcon('car'))
      expect(parent.colour).not.toBeNull()
      // The moved journey, which sets no colour, now shows the same one.
      expect(effectiveLook(shown, new Map([[parent.id, parent]])).colour).toBe(parent.colour)
      expect(await details.getJourney(parent.id)).toBeNull() // no currency: no details row
    })

    it('names the months from a derived start, across years', async () => {
      const winter = await repo.create({ kind: 'journey', name: 'Winter' })
      await db.run(
        `INSERT INTO transactions (id,
           amount_value__from, amount_scale__from, amount_currency__from,
           amount_value__to, amount_scale__to, amount_currency__to,
           transaction_at_local, transaction_at_zone, journey_id, created_at_utc, updated_at_utc)
         VALUES ('t1', 100, 2, 'EUR', 100, 2, 'EUR', '2025-12-20T12:00:00.000+01:00',
                 'Europe/Berlin', ?, ?, ?)`,
        [winter.id, AT, AT],
      )
      await repo.continueJourney(winter.id, startingToday('Spring'), '2026-01-05')
      const parent = (await repo.findById((await repo.findById(winter.id))!.parent_id!))!
      expect(parent.name).toBe('Dec 2025–Jan 2026')
    })

    it('makes the new name unique at the top level, synonyms included', async () => {
      await repo.create({ kind: 'journey', name: 'oct 2026' })
      await repo.create({ kind: 'journey', name: 'Autumn', synonyms: ['Oct 2026 (2)'] })
      const trip = await repo.create({
        kind: 'journey',
        name: 'Trip',
        details: { ...noDetails(), start_date: '2026-10-03' },
      })
      await repo.continueJourney(trip.id, startingToday('Next'), TODAY)
      const parent = (await repo.findById((await repo.findById(trip.id))!.parent_id!))!
      expect(parent.name).toBe('Oct 2026 (3)')
    })

    it('starts the next journey next to one that has a parent; a later end becomes today', async () => {
      const caucasus = await repo.create({ kind: 'journey', name: 'Caucasus' })
      const georgia = await repo.create({
        kind: 'journey',
        name: 'Georgia',
        parent_id: caucasus.id,
        details: { ...noDetails(), start_date: '2026-10-01', end_date: '2026-11-30' },
      })
      const before = await journeyRows()
      const armenia = await repo.continueJourney(georgia.id, startingToday('Armenia'), TODAY)
      expect(armenia.parent_id).toBe(caucasus.id)
      expect(await journeyRows()).toHaveLength(before.length + 1) // no new parent
      expect((await repo.findById(georgia.id))!.parent_id).toBe(caucasus.id)
      expect((await details.getJourney(georgia.id))!.end_date).toBe(TODAY)
    })

    it('keeps an end typed before today', async () => {
      const caucasus = await repo.create({ kind: 'journey', name: 'Caucasus' })
      const georgia = await repo.create({
        kind: 'journey',
        name: 'Georgia',
        parent_id: caucasus.id,
        details: { ...noDetails(), start_date: '2026-10-01', end_date: '2026-10-20' },
      })
      await repo.continueJourney(georgia.id, startingToday('Armenia'), TODAY)
      expect((await details.getJourney(georgia.id))!.end_date).toBe('2026-10-20')
    })

    it('changes nothing when the new journey is refused', async () => {
      const georgia = await repo.create({
        kind: 'journey',
        name: 'Georgia',
        details: { ...noDetails(), start_date: '2026-10-01' },
      })
      const rows = await journeyRows()
      const detailRows = await db.exec('SELECT * FROM journey_details')
      // Its name clashes with Georgia's under the new parent: refused last of all.
      await expect(
        repo.continueJourney(georgia.id, startingToday('georgia'), TODAY),
      ).rejects.toThrow(DuplicateTagNameError)
      expect(await journeyRows()).toEqual(rows)
      expect(await db.exec('SELECT * FROM journey_details')).toEqual(detailRows)

      const caucasus = await repo.create({ kind: 'journey', name: 'Caucasus' })
      await repo.move(georgia.id, caucasus.id)
      await expect(
        repo.continueJourney(georgia.id, startingToday('Georgia'), TODAY),
      ).rejects.toThrow(DuplicateTagNameError)
      expect((await details.getJourney(georgia.id))!.end_date).toBeNull()
    })

    it('refuses a tag that is no journey', async () => {
      const food = await repo.create({ kind: 'category', name: 'Food' })
      await expect(repo.continueJourney(food.id, startingToday('Next'), TODAY)).rejects.toThrow(
        TagKindMismatchError,
      )
    })
  })

  describe('endJourney', () => {
    const TODAY = '2026-10-28'
    let details: TagDetailsRepository
    beforeEach(() => {
      details = new TagDetailsRepository(db)
    })
    const journey = (name: string, dates: { start_date: string | null; end_date: string | null }) =>
      repo.create({
        kind: 'journey',
        name,
        details: { ...noDetails(), ...dates, currency: 'GEL' },
      })

    it('types today as its end, keeping its other details; a later end becomes today', async () => {
      const open = await journey('Georgia', { start_date: '2026-10-01', end_date: null })
      await repo.endJourney(open.id, TODAY)
      expect(await details.getJourney(open.id)).toMatchObject({
        start_date: '2026-10-01',
        end_date: TODAY,
        currency: 'GEL',
      })

      const planned = await journey('Armenia', { start_date: null, end_date: '2026-11-30' })
      await repo.endJourney(planned.id, TODAY)
      expect(await details.getJourney(planned.id)).toMatchObject({
        start_date: null,
        end_date: TODAY,
        currency: 'GEL',
      })
    })

    it('keeps an end typed before today', async () => {
      const ended = await journey('Georgia', { start_date: '2026-10-01', end_date: '2026-10-20' })
      const before = await db.exec('SELECT * FROM journey_details')
      await repo.endJourney(ended.id, TODAY)
      expect(await db.exec('SELECT * FROM journey_details')).toEqual(before)
    })

    it('refuses a tag that is no journey, or a deleted one', async () => {
      const food = await repo.create({ kind: 'category', name: 'Food' })
      await expect(repo.endJourney(food.id, TODAY)).rejects.toThrow(TagKindMismatchError)
      const gone = await journey('Georgia', { start_date: '2026-10-01', end_date: null })
      await repo.softDelete(gone.id)
      await expect(repo.endJourney(gone.id, TODAY)).rejects.toThrow(DeletedTagError)
    })
  })

  describe('undoing a merge', () => {
    /** Every row of every table, as a plain value: what "equal to before" compares. */
    async function dump(): Promise<Record<string, unknown[]>> {
      const tables = await db.exec<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      const out: Record<string, unknown[]> = {}
      for (const { name } of tables) {
        const rows = await db.exec(`SELECT * FROM ${name}`)
        out[name] = rows.map((r) => JSON.stringify(r)).sort()
      }
      return out
    }

    /** Two categories, a child and a merchant on the source, transactions of both with parts to sum, a budget and an import rule naming the source. */
    async function fixture() {
      const x = await repo.create({ kind: 'category', name: 'Everyday food', synonyms: ['eats'] })
      const y = await repo.create({ kind: 'category', name: 'Groceries' })
      await repo.create({ kind: 'category', name: 'Snacks', parent_id: x.id })
      const shop = await repo.create({ kind: 'merchant', name: 'Rewe' })
      await writeDetailValues(
        db,
        shop.id,
        'merchant',
        { ...noDetails(), default_category_id: x.id },
        AT,
      )
      const acc = await wallet()
      const onX = await spend(acc.id, x.id, { merchant_id: shop.id })
      await spend(acc.id, y.id)
      const eur = moneyAmount(500, 2, 'EUR')
      const both = await new TransactionsRepository(db).create({
        account_id__from: acc.id,
        account_id__to: null,
        amount__from: moneyAmount(1000, 2, 'EUR'),
        amount__to: moneyAmount(1000, 2, 'EUR'),
        transaction_at: localMoment('2026-10-26T12:00:00.000+02:00', 'Europe/Berlin'),
        date_override: null,
        tags: [],
        categories: [
          { category_id: x.id, amount__from: eur, amount__to: eur },
          { category_id: y.id, amount__from: eur, amount__to: eur },
        ],
        merchant_id: null,
        location_lat: null,
        location_lon: null,
        location_id: null,
      })
      await db.run(
        `INSERT INTO budgets (id, name, history, created_at_utc, updated_at_utc)
         VALUES ('budget000001', 'Food', ?, ?, ?)`,
        [
          JSON.stringify([
            { from: '2026-10-01', set: { rule: { type: 'tag', negated: false, tag_id: x.id } } },
          ]),
          AT,
          AT,
        ],
      )
      await db.run(
        `INSERT INTO import_rules (id, source, account_id, pattern, outcome,
                                   created_at_utc, updated_at_utc)
         VALUES ('rule00000001', NULL, NULL, '{"type":"fee"}', ?, ?, ?)`,
        [JSON.stringify({ category_id: x.id }), AT, AT],
      )
      return { x, y, onX, both }
    }

    it('TAGS-15.1 puts every row a merge changed back, so the database equals what it was', async () => {
      const { x, y, both } = await fixture()
      const before = await dump()

      const undo = await repo.merge(x.id, y.id)
      expect(await dump()).not.toEqual(before)
      // The merge really rewrote what this test is about: two parts became one.
      expect((await new TransactionsRepository(db).findById(both.id))!.categories).toHaveLength(1)

      await repo.undoMerge(undo)

      expect(await dump()).toEqual(before)
      expect((await repo.findById(x.id))!.deleted_at_utc).toBeNull()
    })

    it('TAGS-15.1 removes the details rows a merge inserted for a target that had none', async () => {
      const cat = await repo.create({ kind: 'category', name: 'Food' })
      const shopA = await repo.create({ kind: 'merchant', name: 'ShopA' })
      const shopB = await repo.create({ kind: 'merchant', name: 'ShopB' })
      await writeDetailValues(
        db,
        shopA.id,
        'merchant',
        { ...noDetails(), default_category_id: cat.id },
        AT,
      )
      const placeA = await repo.create({ kind: 'location', name: 'PlaceA' })
      const placeB = await repo.create({ kind: 'location', name: 'PlaceB' })
      await writeDetailValues(
        db,
        placeA.id,
        'location',
        { ...noDetails(), address: 'Main St 1', position: { latitude: 52.5, longitude: 13.4 } },
        AT,
      )
      const before = await dump()

      const u1 = await repo.merge(shopA.id, shopB.id)
      const u2 = await repo.merge(placeA.id, placeB.id)
      expect(await db.exec('SELECT * FROM merchant_details WHERE tag_id = ?', [shopB.id])).toHaveLength(1)
      expect(await db.exec('SELECT * FROM location_details WHERE tag_id = ?', [placeB.id])).toHaveLength(1)

      await repo.undoMerge(u2)
      await repo.undoMerge(u1)

      expect(await dump()).toEqual(before)
    })

    it('TAGS-15.2 refuses an Undo once a row the merge changed was edited, and changes nothing', async () => {
      const { x, y, onX } = await fixture()
      const undo = await repo.merge(x.id, y.id)
      await db.run('UPDATE transactions SET updated_at_utc = ? WHERE id = ?', [
        '2026-11-01T00:00:00.000Z',
        onX.id,
      ])
      const edited = await dump()

      await expect(repo.undoMerge(undo)).rejects.toThrow(MergeUndoStaleError)
      expect(await dump()).toEqual(edited)
    })

    it('TAGS-15.2 refuses an Undo once the target tag was renamed', async () => {
      const a = await repo.create({ kind: 'merchant', name: 'A' })
      const b = await repo.create({ kind: 'merchant', name: 'B' })
      const undo = await repo.merge(a.id, b.id)
      await db.run("UPDATE tags SET name = 'B2', updated_at_utc = ? WHERE id = ?", [
        '2026-11-01T00:00:00.000Z',
        b.id,
      ])

      await expect(repo.undoMerge(undo)).rejects.toThrow(MergeUndoStaleError)
      expect(await repo.findById(a.id)).toBeNull()
    })
  })
})
