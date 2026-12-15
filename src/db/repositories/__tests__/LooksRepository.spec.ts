import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Database } from '../../Database'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { ImagesRepository } from '../ImagesRepository'
import { LooksRepository } from '../LooksRepository'
import { TagsRepository } from '../TagsRepository'
import { emojiIcon, iconToJson, imageIcon, setIcon, type Icon } from '@/icons/types'
import type { UUID } from '../../uuid'

const T0 = '2026-11-01T10:00:00.000Z'
const DELETED = '2026-11-02T10:00:00.000Z'
const SVG = (n: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle r="${n}"/></svg>`

describe('LooksRepository', () => {
  let db: Database
  let repo: LooksRepository
  let images: ImagesRepository
  let next = 0

  beforeEach(async () => {
    db = await newMigratedDb()
    repo = new LooksRepository(db)
    images = new ImagesRepository(db)
    next = 0
  })
  afterEach(async () => {
    await db.close()
  })

  const id = () => `look${String(next++).padStart(8, '0')}`
  const icon = (value: Icon | null) => (value === null ? null : iconToJson(value))

  interface Owner {
    name: string
    colour?: string | null
    icon?: Icon | null
    deleted?: boolean
    archived?: boolean
  }

  async function tag(o: Owner) {
    await db.run(
      `INSERT INTO tags (id, kind, name, moved_at_utc, colour, icon, archived_at_utc, created_at_utc, updated_at_utc, deleted_at_utc)
       VALUES (?, 'merchant', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id(), o.name, T0, o.colour ?? null, icon(o.icon ?? null), o.archived ? T0 : null, T0, T0, o.deleted ? DELETED : null],
    )
  }
  async function account(o: Owner) {
    await db.run(
      `INSERT INTO accounts (id, name, balance_currency, balance_value, balance_scale, colour, icon, archived_at_utc, created_at_utc, updated_at_utc, deleted_at_utc)
       VALUES (?, ?, 'EUR', 0, 2, ?, ?, ?, ?, ?, ?)`,
      [id(), o.name, o.colour ?? '#3b82f6', icon(o.icon ?? setIcon('pi', 'wallet')), o.archived ? T0 : null, T0, T0, o.deleted ? DELETED : null],
    )
  }
  async function grouping(o: Owner) {
    await db.run(
      `INSERT INTO account_groupings (id, name, colour, icon, created_at_utc, updated_at_utc, deleted_at_utc)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id(), o.name, o.colour ?? '#3b82f6', icon(o.icon ?? setIcon('pi', 'folder')), T0, T0, o.deleted ? DELETED : null],
    )
  }
  async function budget(o: Owner) {
    await db.run(
      `INSERT INTO budgets (id, name, colour, icon, archived_at_utc, created_at_utc, updated_at_utc, deleted_at_utc)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id(), o.name, o.colour ?? null, icon(o.icon ?? null), o.archived ? T0 : null, T0, T0, o.deleted ? DELETED : null],
    )
  }
  async function budgetGroup(o: Owner) {
    await db.run(
      `INSERT INTO budget_groups (id, name, icon, colour, created_at_utc, updated_at_utc, deleted_at_utc)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id(), o.name, icon(o.icon ?? setIcon('pi', 'folder')), o.colour ?? '#3b82f6', T0, T0, o.deleted ? DELETED : null],
    )
  }

  const picture = (n: number): Promise<UUID> =>
    images.put({ mediaType: 'image/svg+xml', content: SVG(n), width: 10, height: 10 })

  it('TAGS-04.12 the colours in use are the own colours of live tags, accounts, account groups, budgets and budget groups, archived ones included', async () => {
    await tag({ name: 'Revolut', colour: '#7B2FF7' })
    await account({ name: 'Old card', colour: '#7b2ff7', archived: true })
    await grouping({ name: 'Banks', colour: '#0a0b0c' })
    await budget({ name: 'Trips', colour: '#00aa11', archived: true })
    await budgetGroup({ name: 'Fun', colour: '#0a0b0c' })
    await tag({ name: 'Groceries', colour: '#0a0b0c' })
    // Not a use: a deleted (merged) tag, a deleted account, inherited and derived looks.
    await tag({ name: 'Merged away', colour: '#123456', deleted: true })
    await account({ name: 'Closed', colour: '#654321', deleted: true })
    await tag({ name: 'Inherits', colour: null })
    await budget({ name: 'Derives', colour: null })
    // Not offered: a colour the custom input cannot take.
    await tag({ name: 'Short', colour: '#abc' })

    expect(await repo.coloursInUse()).toEqual([
      // Most used first, then by colour code; each one's users by name.
      { colour: '#0a0b0c', users: ['Banks', 'Fun', 'Groceries'] },
      { colour: '#7b2ff7', users: ['Old card', 'Revolut'] },
      { colour: '#00aa11', users: ['Trips'] },
    ])
  })

  it('TAGS-04.12 the pictures in use are the picture icons of live owners whose picture is stored and live', async () => {
    const logo = await picture(1)
    const word = await images.put({
      mediaType: 'image/svg+xml',
      content: SVG(2),
      width: 256,
      height: 256,
      source: { text: 'C&A' },
    })
    const gone = await picture(3)
    await db.run('UPDATE images SET deleted_at_utc = ? WHERE id = ?', [DELETED, gone])
    const missing = '0f0e0d0c-0b0a-5908-8706-050403020100' as UUID

    await tag({ name: 'Revolut', icon: imageIcon(logo) })
    await account({ name: 'Revolut card', icon: imageIcon(logo), archived: true })
    await grouping({ name: 'Banks', icon: imageIcon(word) })
    await budget({ name: 'Trips', icon: imageIcon(logo) })
    await budgetGroup({ name: 'Fun', icon: emojiIcon('🎉') })
    // Not a use: a deleted owner. Not offered: a deleted or a missing picture.
    await tag({ name: 'Merged away', icon: imageIcon(word), deleted: true })
    await tag({ name: 'Old logo', icon: imageIcon(gone) })
    await account({ name: 'Not synced yet', icon: imageIcon(missing) })

    expect(await repo.picturesInUse()).toEqual([
      { image: logo, users: ['Revolut', 'Revolut card', 'Trips'] },
      { image: word, users: ['Banks'] },
    ])
  })

  it('TAGS-04.12 pictures used equally often come oldest first', async () => {
    const later = await picture(1)
    const earlier = await picture(2)
    await db.run('UPDATE images SET created_at_utc = ? WHERE id = ?', ['2026-01-01T00:00:00.000Z', earlier])
    await tag({ name: 'A', icon: imageIcon(later) })
    await tag({ name: 'B', icon: imageIcon(earlier) })
    expect((await repo.picturesInUse()).map((p) => p.image)).toEqual([earlier, later])
  })

  it('TAGS-04.16 the pictures not in use are the stored, live ones no live owner names, oldest first, words with their text', async () => {
    const used = await picture(1)
    const word = await images.put({
      mediaType: 'image/svg+xml',
      content: SVG(2),
      width: 256,
      height: 256,
      source: { text: 'C&A', font: 'sans' },
    })
    const older = await picture(3)
    await db.run('UPDATE images SET created_at_utc = ? WHERE id = ?', ['2026-01-01T00:00:00.000Z', older])
    const gone = await picture(4)
    await db.run('UPDATE images SET deleted_at_utc = ? WHERE id = ?', [DELETED, gone])
    const odd = await picture(5)

    await budgetGroup({ name: 'Fun', icon: imageIcon(used) })
    // A deleted owner is no use.
    await tag({ name: 'Merged away', icon: imageIcon(word), deleted: true })
    // An icon of a shape this app does not know (a newer app's) still names its
    // picture: never offered for deleting, though not offered as in use either.
    await db.run(
      `INSERT INTO tags (id, kind, name, moved_at_utc, icon, created_at_utc, updated_at_utc)
       VALUES ('odd000000001', 'merchant', 'Odd', ?, ?, ?, ?)`,
      [T0, JSON.stringify({ kind: 'image', image: odd, frame: 'round' }), T0, T0],
    )

    expect(await repo.picturesNotInUse()).toEqual([
      { image: older, word: null },
      { image: word, word: 'C&A' },
    ])
    expect((await repo.picturesInUse()).map((p) => p.image)).toEqual([used])
  })

  describe('deleting a picture', () => {
    const live = async (image: UUID) =>
      (await db.exec('SELECT id FROM images WHERE id = ? AND deleted_at_utc IS NULL', [image])).length === 1

    it('TAGS-04.18 deletes a picture nothing uses: a soft delete, stamped now', async () => {
      const logo = await picture(1)
      await account({ name: 'Closed', icon: imageIcon(logo), deleted: true })
      expect(await images.deleteUnused(logo)).toBe(true)
      expect(await images.get(logo)).toBeNull()
      const [row] = await db.exec<{ deleted_at_utc: string; updated_at_utc: string; content: string }>(
        'SELECT deleted_at_utc, updated_at_utc, content FROM images WHERE id = ?',
        [logo],
      )
      expect(row!.deleted_at_utc).toBe(row!.updated_at_utc)
      expect(row!.content).toBe(SVG(1))
      expect(await repo.picturesNotInUse()).toEqual([])
    })

    it.each([
      ['a tag', (icon: Icon) => tag({ name: 'Shop', icon })],
      ['an archived account', (icon: Icon) => account({ name: 'Card', icon, archived: true })],
      ['an account group', (icon: Icon) => grouping({ name: 'Banks', icon })],
      ['a budget', (icon: Icon) => budget({ name: 'Trips', icon })],
      ['a budget group', (icon: Icon) => budgetGroup({ name: 'Fun', icon })],
    ])('TAGS-04.18 deletes nothing when %s uses the picture by then', async (_, use) => {
      const logo = await picture(1)
      await use(imageIcon(logo))
      expect(await images.deleteUnused(logo)).toBe(false)
      expect(await live(logo)).toBe(true)
    })

    it('TAGS-04.19 restoring a deleted tag brings back its picture, deleted meanwhile as unused', async () => {
      const tags = new TagsRepository(db)
      const logo = await picture(1)
      const shop = await tags.create({ kind: 'merchant', name: 'Shop', icon: imageIcon(logo) })
      await tags.softDelete(shop.id)
      // The deleted shop does not count as a use (TAGS-04.12), so the logo may go.
      expect(await images.deleteUnused(logo)).toBe(true)
      await tags.restore(shop.id)
      expect(await live(logo)).toBe(true)
      expect((await repo.picturesInUse()).map((p) => p.image)).toEqual([logo])
    })

    it('TAGS-04.19 undoing a tag merge brings back the merged tag’s picture, deleted meanwhile as unused', async () => {
      const tags = new TagsRepository(db)
      const logo = await picture(1)
      const source = await tags.create({ kind: 'merchant', name: 'Shop', icon: imageIcon(logo) })
      const target = await tags.create({ kind: 'merchant', name: 'Store' })
      const undo = await tags.merge(source.id, target.id)
      expect(await images.deleteUnused(logo)).toBe(true)
      await tags.undoMerge(undo)
      expect((await tags.findById(source.id))!.deleted_at_utc).toBeNull()
      expect(await live(logo)).toBe(true)
    })

    it('TAGS-04.18 deletes nothing when the picture is already deleted, and keeps its first delete time', async () => {
      const logo = await picture(1)
      await db.run('UPDATE images SET deleted_at_utc = ?, updated_at_utc = ? WHERE id = ?', [DELETED, DELETED, logo])
      expect(await images.deleteUnused(logo)).toBe(false)
      const [row] = await db.exec<{ deleted_at_utc: string }>('SELECT deleted_at_utc FROM images WHERE id = ?', [logo])
      expect(row!.deleted_at_utc).toBe(DELETED)
    })
  })
})
