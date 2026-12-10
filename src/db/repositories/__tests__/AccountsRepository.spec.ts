import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { RuleNode } from '@/aggregation/types'
import { payday, settings, tagRule } from '@/budgets/__tests__/fixtures'
import { primeIcon } from '@/icons/sets'
import { Database } from '../../Database'
import { ALL_MIGRATIONS, runMigrations } from '../../migrations'
import { AccountsRepository } from '../AccountsRepository'
import { AccountGroupingsRepository } from '../AccountGroupingsRepository'
import { TagsRepository } from '../TagsRepository'
import { moneyAmount } from '../../MoneyAmount'
import { asShortId, type ShortId } from '../../shortId'
import {
  AccountInBudgetsError,
  DeletedTagError,
  DuplicateReferenceError,
  TagKindMismatchError,
  TagNotFoundError,
} from '../../errors'

describe('AccountsRepository', () => {
  let db: Database
  let repo: AccountsRepository
  let groupings: AccountGroupingsRepository
  let tags: TagsRepository

  beforeEach(async () => {
    db = new Database()
    await db.init()
    await runMigrations(db, ALL_MIGRATIONS)
    repo = new AccountsRepository(db)
    groupings = new AccountGroupingsRepository(db)
    tags = new TagsRepository(db)
  })

  /** A live plain tag's id. */
  const plainTag = async (name: string) => (await tags.create({ kind: 'tag', name })).id

  afterEach(async () => {
    await db.close()
  })

  it('creates and finds an account', async () => {
    const account = await repo.create({
      name: 'Checking',
      balance: moneyAmount(10000, 2, 'USD'),
      tags: [],
      grouping_id: null,
      colour: '#000',
      icon: primeIcon('bank'),
    })
    expect(account.id).toMatch(/^[0-9A-Za-z]{12}$/)
    expect(account.name).toBe('Checking')
    expect(account.balance.value).toBe(10000)
    expect(account.balance.scale).toBe(2)
    expect(account.balance.currency).toBe('USD')

    const found = await repo.findById(account.id)
    expect(found).not.toBeNull()
    expect(found?.name).toBe('Checking')
  })

  it('returns null for a missing account', async () => {
    expect(await repo.findById(asShortId('nonexistent'))).toBeNull()
  })

  it('round-trips balance MoneyAmount with scale=2', async () => {
    const account = await repo.create({
      name: 'USD Account',
      balance: moneyAmount(1234, 2, 'USD'),
      tags: [],
      grouping_id: null,
      colour: '#FFF',
      icon: primeIcon('dollar'),
    })
    const found = await repo.findById(account.id)
    expect(found?.balance.value).toBe(1234)
    expect(found?.balance.scale).toBe(2)
    expect(found?.balance.currency).toBe('USD')
  })

  it('round-trips balance MoneyAmount with scale=8 (crypto)', async () => {
    const account = await repo.create({
      name: 'Bitcoin Account',
      balance: moneyAmount(100000000, 8, 'BTC'),
      tags: [],
      grouping_id: null,
      colour: '#F7931A',
      icon: primeIcon('bitcoin'),
    })
    const found = await repo.findById(account.id)
    expect(found?.balance.value).toBe(100000000)
    expect(found?.balance.scale).toBe(8)
    expect(found?.balance.currency).toBe('BTC')
  })

  it('round-trips tags JSON array', async () => {
    const savings = await plainTag('savings')
    const emergency = await plainTag('emergency')
    const account = await repo.create({
      name: 'Tagged Account',
      balance: moneyAmount(5000, 2, 'USD'),
      tags: [savings, emergency],
      grouping_id: null,
      colour: '#0FF',
      icon: primeIcon('wallet'),
    })
    const found = await repo.findById(account.id)
    expect(found?.tags).toEqual([savings, emergency])
  })

  it('ACCT-03.10 is not cash unless told, and round-trips is_cash', async () => {
    const input = {
      name: 'Wallet',
      balance: moneyAmount(0, 2, 'EUR'),
      tags: [],
      grouping_id: null,
      colour: '#0F0',
      icon: primeIcon('wallet'),
    }
    const bank = await repo.create(input)
    expect(bank.is_cash).toBe(false)

    const wallet = await repo.create({ ...input, is_cash: true })
    expect((await repo.findById(wallet.id))?.is_cash).toBe(true)

    await repo.update(wallet.id, { is_cash: false })
    expect((await repo.findById(wallet.id))?.is_cash).toBe(false)
  })

  it('list() returns all non-deleted accounts', async () => {
    await repo.create({
      name: 'Account A',
      balance: moneyAmount(1000, 2, 'USD'),
      tags: [],
      grouping_id: null,
      colour: '#000',
      icon: primeIcon('x'),
    })
    await repo.create({
      name: 'Account B',
      balance: moneyAmount(2000, 2, 'USD'),
      tags: [],
      grouping_id: null,
      colour: '#000',
      icon: primeIcon('x'),
    })
    const list = await repo.list()
    expect(list).toHaveLength(2)
    expect(list.map((a) => a.name)).toEqual(['Account A', 'Account B'])
  })

  it('updates account and bumps updated_at_utc', async () => {
    const account = await repo.create({
      name: 'Original',
      balance: moneyAmount(1000, 2, 'USD'),
      tags: [],
      grouping_id: null,
      colour: '#000',
      icon: primeIcon('bank'),
    })
    const before = (await repo.findById(account.id))!
    await new Promise((r) => setTimeout(r, 5))
    await repo.update(account.id, { name: 'Updated', colour: '#FFF' })
    const after = (await repo.findById(account.id))!
    expect(after.name).toBe('Updated')
    expect(after.colour).toBe('#FFF')
    expect(after.updated_at_utc > before.updated_at_utc).toBe(true)
  })

  it('update changes only provided fields', async () => {
    const original = await plainTag('original')
    const account = await repo.create({
      name: 'Test',
      balance: moneyAmount(1000, 2, 'USD'),
      tags: [original],
      grouping_id: null,
      colour: '#000',
      icon: primeIcon('bank'),
    })
    await repo.update(account.id, { name: 'Changed' })
    const after = await repo.findById(account.id)
    expect(after?.name).toBe('Changed')
    expect(after?.tags).toEqual([original])
    expect(after?.colour).toBe('#000')
  })

  describe('tag references', () => {
    const input = {
      name: 'Wallet',
      balance: moneyAmount(0, 2, 'EUR'),
      tags: [] as ShortId[],
      grouping_id: null,
      colour: '#000',
      icon: primeIcon('wallet'),
    }

    it('takes live plain tags, each once', async () => {
      const daily = await plainTag('daily')
      const berlin = (await tags.create({ kind: 'location', name: 'Berlin' })).id
      const food = (await tags.create({ kind: 'category', name: 'Food' })).id

      const account = await repo.create({ ...input, tags: [daily] })
      expect(await repo.findById(account.id)).toMatchObject({ tags: [daily] })

      await expect(repo.create({ ...input, tags: [food] })).rejects.toThrow(TagKindMismatchError)
      await expect(repo.create({ ...input, tags: [berlin] })).rejects.toThrow(TagKindMismatchError)
      await expect(repo.create({ ...input, tags: [asShortId('NoSuchTag123')] })).rejects.toThrow(
        TagNotFoundError,
      )
      await expect(repo.create({ ...input, tags: [daily, daily] })).rejects.toThrow(
        DuplicateReferenceError,
      )
      await expect(repo.update(account.id, { tags: [food] })).rejects.toThrow(TagKindMismatchError)
      expect(await repo.list()).toHaveLength(1)
      expect(await repo.findById(account.id)).toMatchObject({ tags: [daily] })
    })

    it('keeps a deleted tag the account has but refuses adding one', async () => {
      const daily = await plainTag('daily')
      const trip = await plainTag('trip')
      const account = await repo.create({ ...input, tags: [daily] })
      const other = await repo.create({ ...input, name: 'Card' })
      await tags.softDelete(daily)
      await tags.softDelete(trip)

      // The account keeps them through its edits...
      await repo.update(account.id, { name: 'Pocket' })
      await repo.update(account.id, { tags: [daily] })
      expect(await repo.findById(account.id)).toMatchObject({ name: 'Pocket', tags: [daily] })

      // ...but nothing can newly reference them.
      await expect(repo.update(account.id, { tags: [daily, trip] })).rejects.toThrow(
        DeletedTagError,
      )
      await expect(repo.update(other.id, { tags: [daily] })).rejects.toThrow(DeletedTagError)
      await expect(repo.create({ ...input, tags: [daily] })).rejects.toThrow(DeletedTagError)
      expect(await repo.findById(other.id)).toMatchObject({ tags: [] })
    })
  })

  it('updates balance MoneyAmount', async () => {
    const account = await repo.create({
      name: 'Balance Test',
      balance: moneyAmount(1000, 2, 'USD'),
      tags: [],
      grouping_id: null,
      colour: '#000',
      icon: primeIcon('bank'),
    })
    await repo.update(account.id, { balance: moneyAmount(5000, 2, 'EUR') })
    const after = await repo.findById(account.id)
    expect(after?.balance.value).toBe(5000)
    expect(after?.balance.currency).toBe('EUR')
  })

  it('soft-deletes an account', async () => {
    const account = await repo.create({
      name: 'Temp Account',
      balance: moneyAmount(1000, 2, 'USD'),
      tags: [],
      grouping_id: null,
      colour: '#000',
      icon: primeIcon('x'),
    })
    await repo.softDelete(account.id)
    expect(await repo.findById(account.id)).toBeNull()
    const list = await repo.list()
    expect(list).toHaveLength(0)
  })

  describe('an account named by budgets', () => {
    const AT = '2026-10-01T00:00:00.000Z'
    const account = (name: string) =>
      repo.create({
        name,
        balance: moneyAmount(0, 2, 'EUR'),
        tags: [],
        grouping_id: null,
        colour: '#000',
        icon: primeIcon('wallet'),
      })
    /** A spending budget on groceries from October; `later` is set from December on. */
    const budgetHistory = (later: Record<string, unknown> = { limit: null }) => [
      {
        from: '2026-10-01',
        set: {
          ...settings({ rule: tagRule('groceries') }),
          counting: true,
          group_id: null,
          place: null,
        },
      },
      { from: '2026-12-01', set: later },
    ]
    const insertBudget = (id: string, name: string, history: unknown, deleted = false) =>
      db.run(
        `INSERT INTO budgets (id, name, history, created_at_utc, updated_at_utc, deleted_at_utc)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, name, JSON.stringify(history), AT, AT, deleted ? AT : null],
      )
    const insertPeriod = (id: string, name: string, history: unknown) =>
      db.run(
        `INSERT INTO budget_periods (id, name, history, created_at_utc, updated_at_utc)
         VALUES (?, ?, ?, ?, ?)`,
        [id, name, JSON.stringify(history), AT, AT],
      )
    const anyOf = (...children: RuleNode[]): RuleNode => ({ type: 'any', negated: false, children })
    const accountRule = (id: ShortId): RuleNode => ({ type: 'account', id, negated: true })

    it('refuses to delete an account a budget rule names in a later history entry', async () => {
      const card = await account('Card')
      await insertBudget(
        'food',
        'Food',
        budgetHistory({ rule: anyOf(tagRule('groceries'), accountRule(card.id)) }),
      )

      const refused = repo.softDelete(card.id)
      await expect(refused).rejects.toThrow(AccountInBudgetsError)
      await expect(refused).rejects.toMatchObject({
        names: ['Food'],
        message: 'It is named in the rules of Food.',
      })
      expect(await repo.findById(card.id)).not.toBeNull()
    })

    it("refuses to delete an account in a budget's into_accounts", async () => {
      const savings = await account('Savings')
      await insertBudget(
        'save',
        'Food',
        budgetHistory({ flow: 'transfers_in', into_accounts: [savings.id] }),
      )

      await expect(repo.softDelete(savings.id)).rejects.toMatchObject({ names: ['Food'] })
      expect(await repo.findById(savings.id)).not.toBeNull()
    })

    it("ACCT-11.4 refuses to delete an account a named period's salary rule names", async () => {
      const salaryAccount = await account('Salary account')
      await insertPeriod('payday', 'Payday month', [
        { from: '2026-10-01', set: payday(tagRule('salary')) },
        {
          from: '2026-12-01',
          set: {
            salary: { rule: accountRule(salaryAccount.id), days_before: 7, days_after: 7 },
          },
        },
      ])

      await expect(repo.softDelete(salaryAccount.id)).rejects.toMatchObject({
        names: ['Payday month'],
      })
    })

    it('ACCT-11.4 names every budget and period naming it, sorted', async () => {
      const card = await account('Card')
      await insertBudget('rent', 'Rent', budgetHistory({ rule: accountRule(card.id) }))
      await insertBudget('food', 'Food', budgetHistory({ into_accounts: [card.id] }))
      await insertPeriod('payday', 'Payday month', [
        { from: '2026-10-01', set: payday(accountRule(card.id)) },
      ])

      await expect(repo.softDelete(card.id)).rejects.toMatchObject({
        names: ['Food', 'Payday month', 'Rent'],
        message: 'It is named in the rules of Food, Payday month, Rent.',
      })
    })

    it('deletes an account no rule names', async () => {
      const card = await account('Card')
      const other = await account('Other')
      // Its id as a tag, as a budget and in a deleted budget's rule; another account's rule.
      await insertBudget(
        'tags',
        'Tags',
        budgetHistory({
          rule: anyOf(tagRule(card.id), { type: 'budget', id: card.id, negated: false }),
        }),
      )
      await insertBudget('gone', 'Gone', budgetHistory({ rule: accountRule(card.id) }), true)
      await insertBudget('other', 'Other', budgetHistory({ rule: accountRule(other.id) }))
      await insertPeriod('payday', 'Payday month', [
        { from: '2026-10-01', set: payday(tagRule(card.id)) },
      ])

      await repo.softDelete(card.id)

      expect(await repo.findById(card.id)).toBeNull()
    })
  })

  describe('archive', () => {
    async function card(grouping_id: ShortId | null = null) {
      return repo.create({
        name: 'Card',
        balance: moneyAmount(1000, 2, 'USD'),
        tags: [],
        grouping_id,
        colour: '#000',
        icon: primeIcon('credit-card'),
      })
    }

    it('ACCT-06.3 stamps archived_at_utc and updated_at_utc, keeping the group and place', async () => {
      const trip = await groupings.create({ name: 'Trip', colour: '#000', icon: primeIcon('car') })
      const account = await card(trip.id)
      expect(account.archived_at_utc).toBeNull()

      await repo.archive(account.id)
      const archived = (await repo.findById(account.id))!
      expect(archived.archived_at_utc).not.toBeNull()
      expect(archived.updated_at_utc).toEqual(archived.archived_at_utc)
      expect(archived).toMatchObject({ grouping_id: trip.id, sort_order: 0 })
      expect(archived.balance.value).toBe(1000)
      // Still listed: the store sets it apart.
      expect((await repo.list()).map((a) => a.id)).toEqual([account.id])

      await repo.unarchive(account.id)
      expect(await repo.findById(account.id)).toMatchObject({
        archived_at_utc: null,
        grouping_id: trip.id,
        sort_order: 0,
      })
    })

    it('ACCT-06.5 changes nothing when it is already in that state', async () => {
      const account = await card()
      await repo.unarchive(account.id)
      expect((await repo.findById(account.id))!.updated_at_utc).toEqual(account.updated_at_utc)

      await repo.archive(account.id)
      const once = (await repo.findById(account.id))!
      await new Promise((r) => setTimeout(r, 5))
      await repo.archive(account.id)
      expect(await repo.findById(account.id)).toEqual(once)
    })

    it('ACCT-06.5 takes live accounts only', async () => {
      const account = await card()
      await repo.softDelete(account.id)
      await expect(repo.archive(account.id)).rejects.toThrow(/deleted/)
      await expect(repo.archive(asShortId('nowhere00000'))).rejects.toThrow(/not found/)
    })
  })

  describe('order and groups (grouping_id, sort_order)', () => {
    function createNamed(name: string, grouping_id: ShortId | null = null) {
      return repo.create({
        name,
        balance: moneyAmount(0, 2, 'USD'),
        tags: [],
        grouping_id,
        colour: '#000',
        icon: primeIcon('wallet'),
      })
    }

    const createGrouping = (name: string) =>
      groupings.create({ name, colour: '#000', icon: primeIcon('folder') })

    const namesIn = async (groupingId: ShortId | null) =>
      (await repo.list()).filter((a) => a.grouping_id === groupingId).map((a) => a.name)

    it('ACCT-03.4 appends a new account after the existing ones', async () => {
      const first = await createNamed('Zeta')
      const second = await createNamed('Alpha')
      expect(first.sort_order).toBe(0)
      expect(second.sort_order).toBe(1)
      // Creation order, not alphabetical.
      expect((await repo.list()).map((a) => a.name)).toEqual(['Zeta', 'Alpha'])
    })

    it('appends after the highest position even when it belongs to a deleted account', async () => {
      await createNamed('A')
      const b = await createNamed('B')
      await repo.softDelete(b.id)
      const c = await createNamed('C')
      expect(c.sort_order).toBe(2)
    })

    it('ACCT-03.4 appends within the account’s own group', async () => {
      const trip = await createGrouping('Trip')
      await createNamed('Loose 1')
      await createNamed('Loose 2')
      const card = await createNamed('Card', trip.id)
      expect(card.grouping_id).toBe(trip.id)
      expect(card.sort_order).toBe(0)
      expect((await createNamed('Cash', trip.id)).sort_order).toBe(1)
    })

    it('rejects a group that does not exist', async () => {
      await expect(createNamed('Orphan', asShortId('no-such-grp'))).rejects.toThrow()
    })

    it('arrange() stores the given order', async () => {
      const a = await createNamed('A')
      const b = await createNamed('B')
      const c = await createNamed('C')
      await repo.arrange(null, [c.id, a.id, b.id])
      expect(await namesIn(null)).toEqual(['C', 'A', 'B'])
    })

    it('ACCT-05.7 arrange() bumps updated_at_utc only on accounts whose place changed', async () => {
      const a = await createNamed('A')
      const b = await createNamed('B')
      const c = await createNamed('C')
      await new Promise((r) => setTimeout(r, 5))
      await repo.arrange(null, [a.id, c.id, b.id])
      const after = new Map((await repo.list()).map((x) => [x.name, x]))
      expect(after.get('A')!.updated_at_utc).toEqual(a.updated_at_utc)
      expect(after.get('B')!.updated_at_utc > b.updated_at_utc).toBe(true)
      expect(after.get('C')!.updated_at_utc > c.updated_at_utc).toBe(true)
    })

    it('arrange() moves accounts into another group at the given place', async () => {
      const trip = await createGrouping('Trip')
      const loose = await createNamed('Loose')
      const card = await createNamed('Card', trip.id)
      const cash = await createNamed('Cash', trip.id)
      await repo.arrange(trip.id, [card.id, loose.id, cash.id])
      expect(await namesIn(trip.id)).toEqual(['Card', 'Loose', 'Cash'])
      expect(await namesIn(null)).toEqual([])
    })

    it('arrange() moves an account out of its group', async () => {
      const trip = await createGrouping('Trip')
      const card = await createNamed('Card', trip.id)
      // Same position (0) as before, but a different group: still written.
      await repo.arrange(null, [card.id])
      expect((await repo.findById(card.id))!.grouping_id).toBeNull()
    })

    it('list() breaks equal positions by name', async () => {
      // Two devices can each append an account at the same position; the merge
      // keeps both rows, so equal values must still list deterministically.
      const b = await createNamed('B')
      const a = await createNamed('A')
      await db.run('UPDATE accounts SET sort_order = 0 WHERE id IN (?, ?)', [a.id, b.id])
      expect((await repo.list()).map((x) => x.name)).toEqual(['A', 'B'])
    })

    it('update() leaves the position alone', async () => {
      await createNamed('A')
      const b = await createNamed('B')
      await repo.update(b.id, { name: 'B2' })
      expect((await repo.findById(b.id))!.sort_order).toBe(1)
    })

    it('update() with a new group puts the account at the end of that group', async () => {
      const trip = await createGrouping('Trip')
      await createNamed('Card', trip.id)
      await createNamed('Loose 1')
      const moved = await createNamed('Loose 2')
      await repo.update(moved.id, { grouping_id: trip.id, name: 'Moved' })
      const after = (await repo.findById(moved.id))!
      expect(after).toMatchObject({ grouping_id: trip.id, sort_order: 1, name: 'Moved' })
      expect(await namesIn(trip.id)).toEqual(['Card', 'Moved'])
    })

    it('update() with the same group leaves the position alone', async () => {
      const trip = await createGrouping('Trip')
      const card = await createNamed('Card', trip.id)
      await createNamed('Cash', trip.id)
      await repo.update(card.id, { grouping_id: trip.id })
      expect((await repo.findById(card.id))!.sort_order).toBe(0)
    })
  })
})
