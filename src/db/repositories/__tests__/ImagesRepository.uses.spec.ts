import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Database } from '../../Database'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { asShortId } from '../../shortId'
import type { UUID } from '../../uuid'
import { imageIcon, type Icon } from '@/icons/types'
import { EUR, settings } from '@/budgets/__tests__/fixtures'
import { ImagesRepository } from '../ImagesRepository'
import { TagsRepository } from '../TagsRepository'
import { AccountsRepository } from '../AccountsRepository'
import { AccountGroupingsRepository } from '../AccountGroupingsRepository'
import { readDetailValues } from '../TagDetailsRepository'
import { createSqliteBudgetRepositories } from '../budgets'
import { moneyAmount } from '../../MoneyAmount'

// A picture nothing uses may be deleted (TAGS-04.18) while an open dialog in
// another tab holds it as an unsaved pick; or Undo brings a deleted one back
// (TAGS-04.20). On one device no sync runs `repairImages`, so every write that
// saves an owner's icon brings the picture it names back (TAGS-04.21).

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle r="3"/></svg>'
const AT = '2026-11-03T10:00:00.000Z'

describe('a deleted picture and the owners saved with it', () => {
  let db: Database
  let images: ImagesRepository
  let logo: UUID

  beforeEach(async () => {
    db = await newMigratedDb()
    images = new ImagesRepository(db)
    logo = await images.put({ mediaType: 'image/svg+xml', content: SVG, width: 10, height: 10 })
    // Deleted as unused, in another tab say.
    if (!(await images.deleteUnused(logo))) throw new Error('the logo was not deleted')
  })
  afterEach(async () => {
    await db.close()
  })

  const live = async () =>
    (await db.exec('SELECT id FROM images WHERE id = ? AND deleted_at_utc IS NULL', [logo]))
      .length === 1

  const tags = () => new TagsRepository(db)
  const accounts = () => new AccountsRepository(db)
  const groupings = () => new AccountGroupingsRepository(db)
  const budgetRepos = () => createSqliteBudgetRepositories(db, () => new Date(AT))
  const ACCOUNT = {
    name: 'Card',
    balance: moneyAmount(0, 2, 'EUR'),
    tags: [],
    colour: '#3b82f6',
    grouping_id: null,
  }

  const writes: [string, (icon: Icon) => Promise<unknown>][] = [
    ['creating a tag', (icon) => tags().create({ kind: 'merchant', name: 'Shop', icon })],
    [
      'changing a tag’s icon',
      async (icon) => {
        const tag = await tags().create({ kind: 'merchant', name: 'Shop' })
        await tags().update(tag.id, { icon })
      },
    ],
    [
      'saving a tag from its dialog',
      async (icon) => {
        const tag = await tags().create({ kind: 'merchant', name: 'Shop' })
        await tags().save(tag.id, {
          name: tag.name,
          parent_id: tag.parent_id,
          description: tag.description,
          otherNames: { shown: [], kept: [] },
          colour: tag.colour,
          icon,
          is_income: tag.is_income,
          details: await readDetailValues(db, tag.id, tag.kind),
        })
      },
    ],
    ['creating an account', (icon) => accounts().create({ ...ACCOUNT, icon })],
    [
      'changing an account’s icon',
      async (icon) => {
        const account = await accounts().create({ ...ACCOUNT, icon: imageIcon(asUuidOf('x')) })
        await accounts().update(account.id, { icon })
      },
    ],
    [
      'creating an account group',
      (icon) => groupings().create({ name: 'Banks', colour: '#3b82f6', icon }),
    ],
    [
      'changing an account group’s icon',
      async (icon) => {
        const group = await groupings().create({
          name: 'Banks',
          colour: '#3b82f6',
          icon: imageIcon(asUuidOf('x')),
        })
        await groupings().update(group.id, { icon })
      },
    ],
    [
      'creating a budget',
      (icon) =>
        budgetRepos().budgets.create(
          { name: 'Trips', colour: null, icon },
          '2026-11-01',
          settings({ period_id: asShortId('pay'), limit: EUR(650) }),
        ),
    ],
    [
      'changing a budget’s icon',
      async (icon) => {
        const budget = await budgetRepos().budgets.create(
          { name: 'Trips', colour: null, icon: null },
          '2026-11-01',
          settings({ period_id: asShortId('pay'), limit: EUR(650) }),
        )
        await budgetRepos().budgets.update(budget.id, { icon })
      },
    ],
    [
      'creating a budget group',
      (icon) => budgetRepos().groups.create({ name: 'Fun', icon, colour: '#3b82f6' }),
    ],
    [
      'changing a budget group’s icon',
      async (icon) => {
        const group = await budgetRepos().groups.create({
          name: 'Fun',
          icon: imageIcon(asUuidOf('x')),
          colour: '#3b82f6',
        })
        await budgetRepos().groups.update(group.id, { icon })
      },
    ],
  ]

  it.each(writes)('TAGS-04.21 %s with it as the icon brings the picture back', async (_, write) => {
    expect(await live()).toBe(false)
    await write(imageIcon(logo))
    expect(await live()).toBe(true)
    expect(await images.get(logo)).not.toBeNull()
  })

  it('TAGS-04.21 saving an owner with another icon leaves a deleted picture deleted', async () => {
    await tags().create({ kind: 'merchant', name: 'Shop', icon: { kind: 'emoji', emoji: '🛒' } })
    await accounts().create({ ...ACCOUNT, icon: imageIcon(asUuidOf('x')) })
    expect(await live()).toBe(false)
  })
})

/** The id of a picture never stored: an icon naming it draws the default. */
function asUuidOf(seed: string): UUID {
  return `0f0e0d0c-0b0a-5908-8706-0504030201${seed.charCodeAt(0).toString(16).padStart(2, '0')}` as UUID
}
