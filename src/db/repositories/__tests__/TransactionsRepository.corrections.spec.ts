import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { primeIcon } from '@/icons/sets'
import type { Database } from '../../Database'
import { localMoment } from '../../LocalMoment'
import { moneyAmount, zeroMoney, type MoneyAmount } from '../../MoneyAmount'
import { asShortId, type ShortId } from '../../shortId'
import { AccountsRepository } from '../AccountsRepository'
import { BalanceCorrectionsRepository } from '../BalanceCorrectionsRepository'
import { TagsRepository } from '../TagsRepository'
import { TransactionsRepository } from '../TransactionsRepository'

// Turning a starting income into a balance correction, for the import
// (docs/plans/2026-11-29-balance-corrections-design.md §8).

const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
const BUDGET = asShortId('budget000001')

describe('TransactionsRepository.convertIncomeToCorrection', () => {
  let db: Database
  let repo: TransactionsRepository
  let corrections: BalanceCorrectionsRepository
  let accounts: AccountsRepository
  let cash: ShortId
  let bank: ShortId
  let salary: ShortId

  beforeEach(async () => {
    db = await newMigratedDb()
    repo = new TransactionsRepository(db)
    corrections = new BalanceCorrectionsRepository(db)
    accounts = new AccountsRepository(db)
    const account = (name: string) =>
      accounts.create({
        name,
        balance: zeroMoney('EUR'),
        tags: [],
        colour: '#000000',
        icon: primeIcon('wallet'),
        grouping_id: null,
      })
    cash = (await account('Cash')).id
    bank = (await account('Bank')).id
    salary = (await new TagsRepository(db).create({ kind: 'category', name: 'Start' })).id
    repo.setBudgetCounter(() => ({ counted: [BUDGET], not_counted: [] }))
  })
  afterEach(async () => {
    await db.close()
  })

  function move(
    from: ShortId | null,
    to: ShortId | null,
    amount: MoneyAmount,
    local: string,
    note: string | null = null,
  ) {
    return repo.create({
      account_id__from: from,
      account_id__to: to,
      amount__from: amount,
      amount__to: amount,
      transaction_at: localMoment(local, 'Europe/Berlin'),
      date_override: null,
      tags: [],
      categories: [{ category_id: salary, amount__from: amount, amount__to: amount }],
      location_lat: null,
      location_lon: null,
      location_id: null,
      description__user: note,
    })
  }

  const balanceOf = async (id: ShortId) => (await accounts.findById(id))!.balance

  it('TZ-10.3 deletes the income and sets the balance to its amount at its moment', async () => {
    const opening = await move(
      null,
      bank,
      eur(100000),
      '2026-01-01T09:00:00.000+01:00',
      'Already there',
    )
    await move(bank, null, eur(2000), '2026-01-05T09:00:00.000+01:00')
    // A year of history imported from before the opening income: counted twice so far.
    await move(null, bank, eur(50000), '2025-06-01T09:00:00.000+02:00')
    expect(await balanceOf(bank)).toEqual(eur(148000))

    const c = await repo.convertIncomeToCorrection(opening.id)

    expect(c).toMatchObject({
      account_id: bank,
      balance: eur(100000),
      corrected_at: opening.transaction_at,
      note: 'Already there',
    })
    expect(await corrections.findById(c.id)).toEqual(c)
    expect(await repo.findById(opening.id)).toBeNull()
    expect(await balanceOf(bank)).toEqual(eur(98000))
    // The income's budget counts are emptied, as on any delete.
    const [counts] = await db.exec<{ counted: string }>(
      'SELECT counted FROM budget_counts WHERE id = ?',
      [opening.id],
    )
    expect(counts!.counted).toBe('[]')
  })

  it('sets the amount given instead of the income’s', async () => {
    const opening = await move(null, bank, eur(100000), '2026-01-01T09:00:00.000+01:00')
    const c = await repo.convertIncomeToCorrection(opening.id, eur(99000))
    expect(c.balance).toEqual(eur(99000))
    expect(await balanceOf(bank)).toEqual(eur(99000))
  })

  it('refuses anything but a live income, and changes nothing then', async () => {
    const spent = await move(cash, null, eur(100), '2026-01-01T09:00:00.000+01:00')
    const moved = await move(cash, bank, eur(100), '2026-01-01T10:00:00.000+01:00')
    const gone = await move(null, cash, eur(100), '2026-01-01T11:00:00.000+01:00')
    await repo.softDelete(gone.id)
    await expect(repo.convertIncomeToCorrection(spent.id)).rejects.toThrow(/only an income/i)
    await expect(repo.convertIncomeToCorrection(moved.id)).rejects.toThrow(/only an income/i)
    await expect(repo.convertIncomeToCorrection(gone.id)).rejects.toThrow(/not found/)
    expect(await repo.findById(spent.id)).not.toBeNull()
    expect(await corrections.list()).toEqual([])
  })

  it("refuses an income in another currency than the account's, keeping the income", async () => {
    const usd = moneyAmount(100, 2, 'USD')
    const odd = await move(null, cash, usd, '2026-01-01T09:00:00.000+01:00')
    await expect(repo.convertIncomeToCorrection(odd.id)).rejects.toThrow(/in EUR/)
    expect(await repo.findById(odd.id)).not.toBeNull()
    expect(await corrections.list()).toEqual([])
  })
})
