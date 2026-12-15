import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Database } from '../../db/Database'
import { ImagesRepository } from '../../db/repositories/ImagesRepository'
import type { UUID } from '../../db/uuid'
import { iconToJson, imageIcon, setIcon } from '../../icons/types'
import { repairImages } from '../repairImages'
import { newMigratedDb } from './helpers'

// What `repairImages` does to a merged database: a deleted picture that a
// live owner names comes back, stamped from its own row (MTKR-296).

const T0 = '2026-11-01T10:00:00.000Z'
const DELETED = '2026-11-02T10:00:00.000Z'
const SVG = (n: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle r="${n}"/></svg>`

describe('repairImages', () => {
  let db: Database
  let next = 0

  beforeEach(async () => {
    db = await newMigratedDb()
    next = 0
  })
  afterEach(async () => {
    await db.close()
  })

  const id = () => `own${String(next++).padStart(9, '0')}`

  /** A picture deleted at `DELETED`, as a device's delete leaves it. */
  async function deletedPicture(n: number): Promise<UUID> {
    const image = await new ImagesRepository(db).put({
      mediaType: 'image/svg+xml',
      content: SVG(n),
      width: 10,
      height: 10,
    })
    await db.run('UPDATE images SET deleted_at_utc = ?, updated_at_utc = ? WHERE id = ?', [
      DELETED,
      DELETED,
      image,
    ])
    return image
  }

  type Owner = 'tags' | 'accounts' | 'account_groupings' | 'budgets' | 'budget_groups'

  /** A row of `table` whose icon is `image`. */
  async function owner(table: Owner, image: UUID, o: { deleted?: boolean; archived?: boolean } = {}) {
    const icon = iconToJson(imageIcon(image))
    const deleted = o.deleted ? DELETED : null
    const archived = o.archived ? T0 : null
    switch (table) {
      case 'tags':
        return db.run(
          `INSERT INTO tags (id, kind, name, moved_at_utc, icon, archived_at_utc, created_at_utc, updated_at_utc, deleted_at_utc)
           VALUES (?, 'merchant', 'Shop', ?, ?, ?, ?, ?, ?)`,
          [id(), T0, icon, archived, T0, T0, deleted],
        )
      case 'accounts':
        return db.run(
          `INSERT INTO accounts (id, name, balance_currency, balance_value, balance_scale, colour, icon, archived_at_utc, created_at_utc, updated_at_utc, deleted_at_utc)
           VALUES (?, 'Card', 'EUR', 0, 2, '#3b82f6', ?, ?, ?, ?, ?)`,
          [id(), icon, archived, T0, T0, deleted],
        )
      case 'account_groupings':
        return db.run(
          `INSERT INTO account_groupings (id, name, colour, icon, created_at_utc, updated_at_utc, deleted_at_utc)
           VALUES (?, 'Banks', '#3b82f6', ?, ?, ?, ?)`,
          [id(), icon, T0, T0, deleted],
        )
      case 'budgets':
        return db.run(
          `INSERT INTO budgets (id, name, icon, archived_at_utc, created_at_utc, updated_at_utc, deleted_at_utc)
           VALUES (?, 'Trips', ?, ?, ?, ?, ?)`,
          [id(), icon, archived, T0, T0, deleted],
        )
      case 'budget_groups':
        return db.run(
          `INSERT INTO budget_groups (id, name, icon, colour, created_at_utc, updated_at_utc, deleted_at_utc)
           VALUES (?, 'Fun', ?, '#3b82f6', ?, ?, ?)`,
          [id(), icon, T0, T0, deleted],
        )
    }
  }

  const row = async (image: UUID) =>
    (await db.exec('SELECT * FROM images WHERE id = ?', [image]))[0]!

  const OWNERS: Owner[] = ['tags', 'accounts', 'account_groupings', 'budgets', 'budget_groups']

  it.each(OWNERS)(
    'TAGS-04.17 brings back a deleted picture that a live row of %s names, stamped a millisecond after its delete',
    async (table) => {
      const image = await deletedPicture(1)
      const before = await row(image)
      await owner(table, image)
      await db.transaction((tx) => repairImages(tx))
      expect(await row(image)).toEqual({
        ...before,
        deleted_at_utc: null,
        updated_at_utc: '2026-11-02T10:00:00.001Z',
      })
    },
  )

  it('TAGS-04.17 counts archived owners, but leaves deleted what only deleted owners, or nothing, name', async () => {
    const archivedUse = await deletedPicture(1)
    const deletedUse = await deletedPicture(2)
    const unused = await deletedPicture(3)
    await owner('tags', archivedUse, { archived: true })
    await owner('accounts', deletedUse, { deleted: true })
    await owner('budgets', deletedUse, { deleted: true })
    // An icon of another kind names no picture.
    await db.run(
      `INSERT INTO budget_groups (id, name, icon, colour, created_at_utc, updated_at_utc)
       VALUES ('grp000000001', 'Other', ?, '#3b82f6', ?, ?)`,
      [iconToJson(setIcon('pi', 'folder')), T0, T0],
    )
    await db.transaction((tx) => repairImages(tx))
    expect((await row(archivedUse)).deleted_at_utc).toBeNull()
    expect((await row(deletedUse)).deleted_at_utc).toBe(DELETED)
    expect((await row(unused)).deleted_at_utc).toBe(DELETED)
  })

  it('TAGS-04.17 leaves a live picture as it is', async () => {
    const image = await new ImagesRepository(db).put({
      mediaType: 'image/svg+xml',
      content: SVG(1),
      width: 10,
      height: 10,
    })
    await owner('tags', image)
    const before = await row(image)
    await db.transaction((tx) => repairImages(tx))
    expect(await row(image)).toEqual(before)
  })
})
