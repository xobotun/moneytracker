import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { primeIcon } from '@/icons/sets'
import type { Database } from '../../Database'
import { localMoment } from '../../LocalMoment'
import { moneyAmount, zeroMoney } from '../../MoneyAmount'
import { asShortId, type ShortId } from '../../shortId'
import type { BudgetCountValues } from '../../types'
import { AccountsRepository } from '../AccountsRepository'
import { TagsRepository } from '../TagsRepository'
import {
  TransactionsRepository,
  type BudgetCounter,
  type TransactionCreateInput,
} from '../TransactionsRepository'

// `budget_counts` written with each transaction, in the same database
// transaction (data design §5), from the counter the budgets store sets.

const FOOD_BUDGET = asShortId('food00000000')
const OTHER_BUDGET = asShortId('other0000000')
const IN_FOOD: BudgetCountValues = { counted: [FOOD_BUDGET], not_counted: [] }

type CountsRow = {
  id: string
  counted: string
  not_counted: string
  updated_at_utc: string
  deleted_at_utc: string | null
}

describe('TransactionsRepository: budget counts', () => {
  let db: Database
  let repo: TransactionsRepository
  let tags: TagsRepository
  let wallet: ShortId
  let food: ShortId
  let counter: ReturnType<typeof vi.fn<BudgetCounter>>

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-14T12:00:00.000Z'))
    db = await newMigratedDb()
    repo = new TransactionsRepository(db)
    tags = new TagsRepository(db)
    wallet = (
      await new AccountsRepository(db).create({
        name: 'Wallet',
        balance: zeroMoney('EUR'),
        tags: [],
        colour: '#000000',
        icon: primeIcon('wallet'),
        grouping_id: null,
      })
    ).id
    food = (await tags.create({ kind: 'category', name: 'Food' })).id
    counter = vi.fn<BudgetCounter>(() => IN_FOOD)
    repo.setBudgetCounter(counter)
  })

  afterEach(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    await db.close()
  })

  function expense(units: number, category: ShortId = food): TransactionCreateInput {
    const amount = moneyAmount(units * 100, 2, 'EUR')
    return {
      account_id__from: wallet,
      account_id__to: null,
      amount__from: amount,
      amount__to: amount,
      transaction_at: localMoment('2026-11-10T09:00:00.000+01:00', 'Europe/Berlin'),
      date_override: null,
      tags: [],
      categories: [{ category_id: category, amount__from: amount, amount__to: amount }],
      location_lat: null,
      location_lon: null,
      location_id: null,
    }
  }

  const rows = () => db.exec<CountsRow>('SELECT * FROM budget_counts ORDER BY id')
  const later = (minutes: number) =>
    vi.setSystemTime(new Date(Date.parse('2026-11-14T12:00:00.000Z') + minutes * 60_000))

  it('create writes the counts in the same database transaction', async () => {
    const t = await repo.create(expense(10))
    expect(await rows()).toMatchObject([
      { id: t.id, counted: '["food00000000"]', not_counted: '[]', deleted_at_utc: null },
    ])
    // The counter is asked about the row as it was written.
    expect(counter).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: t.id }))
  })

  it('a refused create writes no counts', async () => {
    const gone = (await tags.create({ kind: 'category', name: 'Gone' })).id
    await tags.softDelete(gone)
    await expect(repo.create(expense(10, gone))).rejects.toThrow(/deleted/)
    expect(await rows()).toEqual([])
    expect(await db.exec('SELECT id FROM transactions')).toEqual([])
  })

  it('update rewrites the row only when the values change', async () => {
    const t = await repo.create(expense(10))
    const [first] = await rows()

    later(1)
    await repo.update(t.id, { description__user: 'lunch' })
    expect(await rows()).toEqual([first])

    later(2)
    counter.mockReturnValue({
      counted: [OTHER_BUDGET],
      not_counted: [{ budget_id: FOOD_BUDGET, why: 'once' }],
    })
    await repo.update(t.id, { description__user: 'dinner' })
    const [second] = await rows()
    expect(second).toMatchObject({
      counted: '["other0000000"]',
      not_counted: '[{"budget_id":"food00000000","why":"once"}]',
      updated_at_utc: '2026-11-14T12:02:00.000Z',
    })
    expect(second!.updated_at_utc > first!.updated_at_utc).toBe(true)
  })

  it('delete empties the row and keeps it', async () => {
    const t = await repo.create(expense(10))
    counter.mockClear()
    later(1)
    await repo.softDelete(t.id)
    expect(await rows()).toMatchObject([
      { id: t.id, counted: '[]', not_counted: '[]', deleted_at_utc: null },
    ])
    // A deleted transaction counts nowhere: the counter is not asked.
    expect(counter).not.toHaveBeenCalled()

    // Undo counts it again.
    later(2)
    await repo.restore(t.id)
    expect(await rows()).toMatchObject([{ id: t.id, counted: '["food00000000"]' }])
  })

  it('a counter that throws does not stop the save', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    counter.mockImplementation(() => {
      throw new Error('engine broke')
    })
    const t = await repo.create(expense(10))
    expect(await repo.findById(t.id)).not.toBeNull()
    expect(await rows()).toEqual([])
    expect(warn).toHaveBeenCalledWith(expect.any(String), expect.any(Error))
  })

  it('no counter, no counts', async () => {
    repo.setBudgetCounter(null)
    const t = await repo.create(expense(10))
    await repo.update(t.id, { description__user: 'lunch' })
    await repo.softDelete(t.id)
    expect(await rows()).toEqual([])
  })
})
