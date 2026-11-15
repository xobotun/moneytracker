import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { Database } from '@/db/Database'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import { TransactionsRepository } from '@/db/repositories/TransactionsRepository'
import { moneyAmount } from '@/db/MoneyAmount'
import { RateHistory } from '@/money/rateHistory'
import { addDemoTransactions } from '@/transactions/demoData'
import { addDemoBudgets } from '../demoBudgets'
import { createBudgetEngine } from '../engine'
import type { BudgetRepositories } from '../repository'
import { createSqliteBudgetRepositories } from '@/db/repositories/budgets'

const TODAY = '2026-11-14'

describe('addDemoBudgets', () => {
  let db: Database
  let repos: BudgetRepositories

  beforeEach(async () => {
    db = await newMigratedDb()
    repos = createSqliteBudgetRepositories(db)
  })

  afterEach(async () => {
    await db.close()
  })

  const tags = () => new TagsRepository(db).listAll()
  const accounts = () => new AccountsRepository(db).list()

  async function seeded(): Promise<number> {
    await addDemoTransactions(db, { now: new Date('2026-11-14T12:00:00Z') })
    return addDemoBudgets(repos, await tags(), await accounts(), TODAY)
  }

  it('adds six budgets in three groups, and a move into the vacation fund', async () => {
    expect(await seeded()).toBe(6)

    const budgets = await repos.budgets.list()
    expect(budgets.map((b) => b.name).sort()).toEqual([
      'Demo Caucasus trip',
      'Demo Eating out',
      'Demo Food',
      'Demo income',
      'Demo vacation fund',
      'Demo work money',
    ])
    const idOf = (name: string) => budgets.find((b) => b.name === name)!.id

    const groups = await repos.groups.list()
    const nameOf = (id: string) => groups.find((g) => g.id === id)!.name
    const [arrangement, ...more] = await repos.groups.listArrangements()
    expect(more).toEqual([])
    expect(arrangement!.arrangement.groups.map((g) => [nameOf(g.group_id), g.budget_ids])).toEqual([
      ['Personal', [idOf('Demo work money')]],
      ['Household', [idOf('Demo Food'), idOf('Demo Eating out')]],
      ['Trips', [idOf('Demo Caucasus trip')]],
    ])
    expect(arrangement!.arrangement.groups[0]).toMatchObject({
      inside: 'once',
      below: { kind: 'keep_out_all' },
    })

    const moves = await repos.moves.list()
    expect(moves).toHaveLength(1)
    expect(moves[0]).toMatchObject({
      from_budget_id: null,
      to_budget_id: idOf('Demo vacation fund'),
      amount: moneyAmount(12000, 2, 'EUR'),
    })

    const periods = (await repos.periods.list()).map((p) => p.name)
    expect(periods).toEqual(['Calendar month', 'Demo Caucasus trip', 'Demo payday month'])
  })

  it('the demo budgets are read back from the database', async () => {
    await seeded()
    const names = (await createSqliteBudgetRepositories(db).budgets.list()).map((b) => b.name)
    // Listed by when they were made, ties by id: compared as a set.
    expect([...names].sort()).toEqual(
      [
        'Demo Food',
        'Demo Eating out',
        'Demo Caucasus trip',
        'Demo work money',
        'Demo income',
        'Demo vacation fund',
      ].sort(),
    )
  })

  it('gives budgets the engine can show: spending counted, work money kept out of Household', async () => {
    await seeded()
    const engine = createBudgetEngine()
    const budgets = await repos.budgets.list()
    const idOf = (name: string) => budgets.find((b) => b.name === name)!.id
    const snapshot = {
      today: TODAY,
      historyLength: 12,
      transactions: await new TransactionsRepository(db).list(),
      tags: await tags(),
      accounts: await accounts(),
      budgets,
      budgetVersions: await repos.budgets.listVersions(),
      periods: await repos.periods.list(),
      periodVersions: await repos.periods.listVersions(),
      periodStarts: await repos.periods.listStarts(),
      arrangements: await repos.groups.listArrangements(),
      overrides: await repos.overrides.list(),
      moves: await repos.moves.list(),
      rates: RateHistory.fromApplied([]),
      journeyDates: new Map(),
    }
    const months = ['2026-09-15', '2026-10-15', TODAY].map((shownDate) =>
      engine.compute({ ...snapshot, shownDate }),
    )
    // The demo's move is made today: the fund does not hold it the day before.
    const yesterday = engine.compute({ ...snapshot, shownDate: '2026-11-13' })
    expect(yesterday.budgets.get(idOf('Demo vacation fund'))?.shown?.ledger.moves_in).toBe(0)
    const now = months[2]!.budgets
    expect(now.get(idOf('Demo Food'))?.shown?.period).toMatchObject({
      start: '2026-11-01',
      end: '2026-11-30',
    })
    expect(now.get(idOf('Demo Food'))?.rows.length).toBeGreaterThan(0)
    // The fund holds the move and what Food's closed periods sent it, landed by today; nothing
    // from November (lands 1 Dec) or December (1 Jan), periods that have not ended.
    const fund = idOf('Demo vacation fund')
    const landed = now
      .get(idOf('Demo Food'))!
      .history.flatMap((p) => p.ledger.sent)
      .filter((s) => s.budget_id === fund)
      .reduce((sum, s) => sum + s.amount, 0)
    const held = now.get(fund)!.shown!.ledger
    expect(held.moves_in).toBe(120)
    expect(held.carried_in).toBeCloseTo(landed, 9)
    expect(held.available).toBeCloseTo(120 + landed, 9)
    const keptOut = months.flatMap((m) =>
      m.budgets
        .get(idOf('Demo Eating out'))!
        .rows.filter((r) => r.placement.reason.kind === 'kept_out'),
    )
    expect(keptOut.length).toBeGreaterThan(0)
  })

  it('starts monthsBack months back', async () => {
    await addDemoTransactions(db, { now: new Date('2026-11-14T12:00:00Z') })
    expect(
      await addDemoBudgets(repos, await tags(), await accounts(), TODAY, { monthsBack: 36 }),
    ).toBe(6)
    const food = (await repos.budgets.list()).find((b) => b.name === 'Demo Food')!
    const versions = (await repos.budgets.listVersions())
      .filter((v) => v.budget_id === food.id)
      .map((v) => v.from)
      .sort()
    expect(versions[0]).toBe('2023-11-01')
  })

  it('needs the demo transactions first', async () => {
    await expect(addDemoBudgets(repos, await tags(), await accounts(), TODAY)).rejects.toThrow(
      'Add demo transactions first.',
    )
    expect(await repos.budgets.list()).toEqual([])

    // The demo tags without the demo accounts (renamed, say) are not enough either.
    await addDemoTransactions(db, { count: 15, now: new Date('2026-11-14T12:00:00Z') })
    await expect(addDemoBudgets(repos, await tags(), [], TODAY)).rejects.toThrow(
      'Add demo transactions first.',
    )
    expect(await repos.budgets.list()).toEqual([])
  })

  it('adds nothing when the demo budgets are there already', async () => {
    await seeded()
    expect(await addDemoBudgets(repos, await tags(), await accounts(), TODAY)).toBe(0)
    expect(await repos.budgets.list()).toHaveLength(6)
    expect(await repos.moves.list()).toHaveLength(1)
  })
})
