import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { nextTick } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import type { Database } from '@/db/Database'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { AccountGroupingsRepository } from '@/db/repositories/AccountGroupingsRepository'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import { TagDetailsRepository } from '@/db/repositories/TagDetailsRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import {
  TransactionsRepository,
  type TransactionCreateInput,
} from '@/db/repositories/TransactionsRepository'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount, zeroMoney, type MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import { primeIcon } from '@/icons/sets'
import { setBudgetRepositories } from '@/budgets/init'
import { createMemoryBudgetRepositories } from '@/budgets/memoryRepositories'
import type { BudgetRepositories } from '@/budgets/repository'
import type { Arrangement, BudgetSettings, PeriodRange } from '@/budgets/types'
import { budgetRule, CALENDAR_MONTH, EUR, settings, tagRule } from '@/budgets/__tests__/fixtures'
import { useBudgetsStore } from '../budgets'
import { useTagsStore } from '../tags'
import { useTransactionsStore } from '../transactions'

// Real repositories over an in-memory database, the in-memory budget
// repositories, and a stub rate service: the store is tested against the real
// write-through behaviour and the real engine.
let accountsRepo: AccountsRepository
let groupingsRepo: AccountGroupingsRepository
let transactionsRepo: TransactionsRepository
let tagsRepo: TagsRepository
let detailsRepo: TagDetailsRepository
let appliedRepo: AppliedRatesRepository
let service: {
  ensureMany: ReturnType<
    typeof vi.fn<(days: string[], pairs: [string, string][]) => Promise<number>>
  >
}
vi.mock('@/db/init', () => ({
  getAccountsRepository: () => accountsRepo,
  getAccountGroupingsRepository: () => groupingsRepo,
  getTransactionsRepository: () => transactionsRepo,
  getTagsRepository: () => tagsRepo,
  getTagDetailsRepository: () => detailsRepo,
  getAppliedRatesRepository: () => appliedRepo,
  getRateService: () => service,
}))

const NAME = { colour: null, icon: null }

describe('useBudgetsStore', () => {
  let db: Database
  let repos: BudgetRepositories
  let wallet: ShortId
  let kztCard: ShortId
  let food: ShortId
  let furniture: ShortId
  let month: ShortId
  let foodBudget: ShortId
  let store: ReturnType<typeof useBudgetsStore>

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 10, 14, 12, 0, 0)) // today: 14 Nov 2026
    setActivePinia(createPinia())
    db = await newMigratedDb()
    accountsRepo = new AccountsRepository(db)
    groupingsRepo = new AccountGroupingsRepository(db)
    transactionsRepo = new TransactionsRepository(db)
    tagsRepo = new TagsRepository(db)
    detailsRepo = new TagDetailsRepository(db)
    appliedRepo = new AppliedRatesRepository(db)
    service = { ensureMany: vi.fn(async () => 0) }
    repos = createMemoryBudgetRepositories(() => new Date())
    setBudgetRepositories(repos)
    const account = async (name: string, currency: string) =>
      (
        await accountsRepo.create({
          name,
          balance: zeroMoney(currency),
          tags: [],
          colour: '#000000',
          icon: primeIcon('wallet'),
          grouping_id: null,
        })
      ).id
    wallet = await account('Wallet', 'EUR')
    kztCard = await account('KZT card', 'KZT')
    food = (await tagsRepo.create({ kind: 'category', name: 'Food' })).id
    furniture = (await tagsRepo.create({ kind: 'category', name: 'Furniture' })).id

    store = useBudgetsStore()
    month = (await store.createPeriod('Calendar month', CALENDAR_MONTH, '2020-01-01')).id
    foodBudget = (await store.createBudget({ name: 'Food', ...NAME }, food700(), '2026-10-01')).id
    await store.load()
  })

  afterEach(async () => {
    vi.useRealTimers()
    setBudgetRepositories(null)
    await db.close()
  })

  /** Food's settings: the Food category, 700 EUR a calendar month. */
  function food700(over: Partial<BudgetSettings> = {}): BudgetSettings {
    return settings({ rule: tagRule(food), period_id: month, ...over })
  }

  /** An expense of `amount` on `day` from `account`, all in one category. */
  function expense(
    amount: MoneyAmount,
    category: ShortId,
    day: string,
    account: ShortId = wallet,
  ): TransactionCreateInput {
    return {
      account_id__from: account,
      account_id__to: null,
      amount__from: amount,
      amount__to: amount,
      transaction_at: localMoment(`${day}T09:00:00.000+01:00`, 'Europe/Berlin'),
      date_override: null,
      tags: [],
      categories: [{ category_id: category, amount__from: amount, amount__to: amount }],
      location_lat: null,
      location_lon: null,
      location_id: null,
    }
  }

  const shownOf = (id: ShortId): PeriodRange => store.view(id)!.shown!.period

  async function versionsOf(id: ShortId) {
    return (await repos.budgets.listVersions())
      .filter((v) => v.budget_id === id)
      .map((v) => [v.from, v.settings === null ? null : v.settings.limit])
  }

  it('load computes every budget for today', async () => {
    await transactionsRepo.create(expense(EUR(12.5), food, '2026-11-10'))
    const eating = await store.createBudget(
      { name: 'Eating out', ...NAME },
      food700({ limit: EUR(200) }),
      '2026-11-05',
    )
    await store.load()

    expect(store.loaded).toBe(true)
    expect(store.error).toBeNull()
    expect(store.shownDate).toBe('2026-11-14')
    expect(store.result?.budgets.size).toBe(2)
    expect(store.view(foodBudget)?.shown?.period).toMatchObject({
      start: '2026-11-01',
      end: '2026-11-30',
    })
    expect(store.view(foodBudget)?.shown?.spent.value).toBe(12.5)
    expect(store.view(eating.id)?.shown?.period).toMatchObject({
      start: '2026-11-05',
      cut_short: true,
    })
  })

  it('a transaction write recomputes', async () => {
    expect(store.view(foodBudget)?.shown?.spent.value).toBe(0)
    await useTransactionsStore().create(expense(EUR(12.5), food, '2026-11-10'))
    await vi.waitFor(() => expect(store.view(foodBudget)?.shown?.spent.value).toBe(12.5))
  })

  it('shows the periods holding the date to show', async () => {
    store.shownDate = '2026-10-15'
    await nextTick()
    expect(store.view(foodBudget)?.shown?.period.start).toBe('2026-10-01')
  })

  it('keeps showing today after midnight, and another date stays', async () => {
    vi.setSystemTime(new Date(2026, 11, 1, 10, 0, 0)) // the page shown again on 1 Dec
    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()
    expect(store.today).toBe('2026-12-01')
    expect(store.shownDate).toBe('2026-12-01')
    expect(store.view(foodBudget)?.shown?.period.start).toBe('2026-12-01')

    store.shownDate = '2026-10-15'
    vi.setSystemTime(new Date(2026, 11, 2, 10, 0, 0))
    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()
    expect(store.today).toBe('2026-12-02')
    expect(store.shownDate).toBe('2026-10-15')
  })

  it('recomputes when the tags change, without a transaction write', async () => {
    const groceries = (
      await tagsRepo.create({ kind: 'category', name: 'Groceries', parent_id: food })
    ).id
    await transactionsRepo.create(expense(EUR(20), groceries, '2026-11-10'))
    await store.load()
    expect(store.view(foodBudget)?.shown?.spent.value).toBe(20)

    await tagsRepo.move(groceries, null) // no longer under Food
    await useTagsStore().load()
    await nextTick()
    expect(store.view(foodBudget)?.shown?.spent.value).toBe(0)
  })

  it('reads the tags again on load, as a sync may have changed them', async () => {
    // A sync merge brings a sub-category of Food with a row in it; the tags store
    // was read before.
    const groceries = (
      await tagsRepo.create({ kind: 'category', name: 'Groceries', parent_id: food })
    ).id
    await transactionsRepo.create(expense(EUR(20), groceries, '2026-11-10'))
    await store.load()
    expect(store.view(foodBudget)?.shown?.spent.value).toBe(20)
  })

  it('this period only writes two versions', async () => {
    await store.changeSettings(
      foodBudget,
      (s) => ({ ...s, limit: EUR(900) }),
      'this_only',
      shownOf(foodBudget),
    )
    expect(await versionsOf(foodBudget)).toEqual([
      ['2026-10-01', EUR(700)],
      ['2026-11-01', EUR(900)],
      ['2026-12-01', EUR(700)],
    ])
    expect(store.view(foodBudget)?.shown?.settings.limit).toEqual(EUR(900))
  })

  it('an all-history change keeps an archived stretch archived', async () => {
    await store.archive(foodBudget, 'stop_next', shownOf(foodBudget))
    await store.changeSettings(
      foodBudget,
      (s) => ({ ...s, limit: EUR(800) }),
      'all_history',
      shownOf(foodBudget),
    )
    expect(await versionsOf(foodBudget)).toEqual([
      ['2026-10-01', EUR(800)],
      ['2026-12-01', null],
    ])
  })

  it('refuses a change for a period before the budget starts', async () => {
    const before = { ...shownOf(foodBudget), start: '2026-09-01', end: '2026-09-30' }
    await expect(
      store.changeSettings(foodBudget, (s) => ({ ...s, limit: EUR(1) }), 'from_this', before),
    ).rejects.toThrow("That period is before the budget's start.")
    expect(await versionsOf(foodBudget)).toEqual([['2026-10-01', EUR(700)]])
  })

  it('archiving with drop_current leaves no shown period', async () => {
    await store.archive(foodBudget, 'drop_current', shownOf(foodBudget))
    expect(store.view(foodBudget)?.shown).toBeNull()
    expect(store.view(foodBudget)?.budget.archived_at_utc).not.toBeNull()
    expect(await versionsOf(foodBudget)).toEqual([
      ['2026-10-01', EUR(700)],
      ['2026-11-01', null],
    ])
  })

  it('refuses to drop the first period', async () => {
    const fresh = await store.createBudget({ name: 'New', ...NAME }, food700(), '2026-11-05')
    await expect(store.archive(fresh.id, 'drop_current', shownOf(fresh.id))).rejects.toThrow(
      "This is the budget's first period",
    )
    expect(await versionsOf(fresh.id)).toEqual([['2026-11-05', EUR(700)]])
    expect(store.view(fresh.id)?.budget.archived_at_utc).toBeNull()
  })

  it('unarchives from the start of the period it would be in', async () => {
    await store.archive(foodBudget, 'drop_current', shownOf(foodBudget))
    const period = store.periodIfUnarchived(foodBudget)
    expect(period).toMatchObject({ start: '2026-11-01', end: '2026-11-30' })
    await store.unarchive(foodBudget, 'current_start', period!)
    expect(await versionsOf(foodBudget)).toEqual([['2026-10-01', EUR(700)]])
    expect(store.view(foodBudget)?.budget.archived_at_utc).toBeNull()
    expect(store.view(foodBudget)?.shown?.period.start).toBe('2026-11-01')
  })

  it('hides and unhides an archived budget', async () => {
    await store.archive(foodBudget, 'stop_today', shownOf(foodBudget))
    await store.hide(foodBudget)
    expect(store.view(foodBudget)?.budget.hidden_at_utc).not.toBeNull()
    await store.unhide(foodBudget)
    expect(store.view(foodBudget)?.budget.hidden_at_utc).toBeNull()
  })

  it('replaces the lists a write touched, and keeps the others', async () => {
    const before = { moves: store.moves, budgets: store.budgets, result: store.result }
    await store.createMoves([
      {
        made_on: '2026-11-14',
        from_budget_id: null,
        from_date: null,
        to_budget_id: foodBudget,
        to_date: '2026-11-14',
        amount: EUR(50),
        note: null,
        spread_of: null,
      },
    ])
    expect(store.moves).not.toBe(before.moves)
    expect(store.budgets).toBe(before.budgets)
    expect(store.result).not.toBe(before.result)
    expect(store.view(foodBudget)?.shown?.ledger.available).toBe(750)
  })

  it('remove and restore moves (Undo)', async () => {
    const available = () => store.view(foodBudget)?.shown?.ledger.available
    const [move] = await store.createMoves([
      {
        made_on: '2026-11-14',
        from_budget_id: null,
        from_date: null,
        to_budget_id: foodBudget,
        to_date: '2026-11-14',
        amount: EUR(50),
        note: 'Birthday money',
        spread_of: null,
      },
    ])
    expect(available()).toBe(750)
    await store.updateMove(move!.id, { amount: EUR(60) })
    expect(available()).toBe(760)
    await store.removeMoves([move!.id])
    expect(available()).toBe(700)
    await store.restoreMoves([move!.id])
    expect(available()).toBe(760)
  })

  it('force out and back', async () => {
    const t = await transactionsRepo.create(expense(EUR(30), food, '2026-11-10'))
    await store.load()
    const row = () => store.view(foodBudget)?.rows.find((r) => r.transaction_id === t.id)
    expect(row()?.placement.reason).toEqual({ kind: 'rule' })

    await store.force(foodBudget, t.id, 'out')
    expect(row()?.placement.reason).toEqual({ kind: 'forced_out' })
    expect(store.view(foodBudget)?.shown?.spent.value).toBe(0)

    await store.force(foodBudget, t.id, null)
    expect(row()?.placement.reason).toEqual({ kind: 'rule' })
    expect(store.view(foodBudget)?.shown?.spent.value).toBe(30)
  })

  it('a failed write leaves the state as it was', async () => {
    setBudgetRepositories({
      ...repos,
      budgets: { ...repos.budgets, create: () => Promise.reject(new Error('disk full')) },
    })
    const before = store.result
    await expect(
      store.createBudget({ name: 'Rent', ...NAME }, food700(), '2026-11-01'),
    ).rejects.toThrow('disk full')
    expect(store.result).toBe(before)
    expect(store.budgets).toHaveLength(1)
  })

  it('re-reads what the first of two writes wrote when the second fails', async () => {
    setBudgetRepositories({
      ...repos,
      budgets: { ...repos.budgets, setArchived: () => Promise.reject(new Error('disk full')) },
    })
    await expect(store.archive(foodBudget, 'drop_current', shownOf(foodBudget))).rejects.toThrow(
      'disk full',
    )
    expect(store.view(foodBudget)?.shown).toBeNull()
    expect(store.view(foodBudget)?.budget.archived_at_utc).toBeNull()
  })

  it('asks for missing rates and recomputes when they arrive', async () => {
    await transactionsRepo.create(
      expense(moneyAmount(500000, 2, 'KZT'), food, '2026-11-10', kztCard),
    )
    let arrive!: () => void
    const arrived = new Promise<void>((resolve) => (arrive = resolve))
    service.ensureMany.mockImplementation(async () => {
      await arrived
      await appliedRepo.setManual('2026-11-10', 'EUR', 'KZT', 500)
      return 1
    })
    const listAll = vi.spyOn(appliedRepo, 'listAll')
    await store.load()

    expect(service.ensureMany).toHaveBeenCalledExactlyOnceWith(['2026-11-10'], [['KZT', 'EUR']])
    expect(store.view(foodBudget)?.shown?.spent.missing_rates).toEqual(['KZT'])
    const reads = listAll.mock.calls.length
    arrive()
    await vi.waitFor(() => expect(store.view(foodBudget)?.shown?.spent.value).toBe(10))
    expect(store.view(foodBudget)?.shown?.spent.missing_rates).toEqual([])
    expect(listAll).toHaveBeenCalledTimes(reads + 1)
    // Asked once: the rate is there now, and nothing asks again.
    expect(service.ensureMany).toHaveBeenCalledOnce()
  })

  it('asks for a missing rate once until the next load', async () => {
    await transactionsRepo.create(
      expense(moneyAmount(500000, 2, 'KZT'), food, '2026-11-10', kztCard),
    )
    const listAll = vi.spyOn(appliedRepo, 'listAll')
    await store.load()
    expect(service.ensureMany).toHaveBeenCalledOnce()
    // Nothing written (the stub found no rate): the rates are not read again.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(listAll).toHaveBeenCalledOnce()
    store.shownDate = '2026-11-20' // a recompute with the same rate still missing
    await nextTick()
    expect(service.ensureMany).toHaveBeenCalledOnce()
    await store.load()
    expect(service.ensureMany).toHaveBeenCalledTimes(2)
  })

  it('refuses a rule that reaches itself', async () => {
    const eating = await store.createBudget(
      { name: 'Eating out', ...NAME },
      food700({ rule: budgetRule(foodBudget) }),
      '2026-10-01',
    )
    await expect(
      store.changeSettings(
        foodBudget,
        (s) => ({ ...s, rule: budgetRule(eating.id) }),
        'from_next',
        shownOf(foodBudget),
      ),
    ).rejects.toThrow('Food → Eating out → Food')
    expect(await versionsOf(foodBudget)).toEqual([['2026-10-01', EUR(700)]])
  })

  it('spreads a purchase', async () => {
    const sofaBudget = (
      await store.createBudget(
        { name: 'Furniture', ...NAME },
        food700({ rule: tagRule(furniture), limit: EUR(200) }),
        '2026-10-01',
      )
    ).id
    const sofa = await useTransactionsStore().create({
      ...expense(EUR(500), furniture, '2026-11-10'),
      description__user: 'sofa',
    })
    await vi.waitFor(() => expect(store.view(sofaBudget)?.shown?.spent.value).toBe(500))

    const moves = await store.spread(sofaBudget, sofa, [200, 150, 150])
    expect(moves.map((m) => [m.from_date, m.to_date, m.amount, m.note, m.spread_of])).toEqual([
      ['2026-12-01', '2026-11-10', EUR(150), 'Spread: sofa', sofa.id],
      ['2027-01-01', '2026-11-10', EUR(150), 'Spread: sofa', sofa.id],
    ])
    expect(store.view(sofaBudget)?.shown?.ledger.available).toBe(500)
    expect(store.moves).toHaveLength(2)
  })

  it('changes a period definition from the next period', async () => {
    await store.changePeriod(
      month,
      (d) => (d.kind === 'months' ? { ...d, day: 5 } : d),
      'from_next',
      shownOf(foodBudget),
    )
    expect((await repos.periods.listVersions()).map((v) => v.from)).toEqual([
      '2020-01-01',
      '2026-12-01',
    ])
    expect(store.periodsOf(foodBudget, '2027-01-10', '2027-01-10')[0]?.start).toBe('2027-01-05')
  })

  it('rearranges groups this period only', async () => {
    const group = await store.createGroup({
      name: 'Household',
      icon: primeIcon('home'),
      colour: '#16a34a',
    })
    const household = (inside: 'shared' | 'once'): Arrangement => ({
      groups: [{ group_id: group.id, inside, below: { kind: 'shared' }, budget_ids: [foodBudget] }],
      ungrouped: [],
    })
    await store.arrange(() => household('shared'), 'from_this', shownOf(foodBudget))
    await store.arrange(
      (a) => ({ ...a, groups: a.groups.map((g) => ({ ...g, inside: 'once' as const })) }),
      'this_only',
      shownOf(foodBudget),
    )
    expect((await repos.groups.listArrangements()).map((v) => [v.from, v.arrangement])).toEqual([
      ['2026-11-01', household('once')],
      ['2026-12-01', household('shared')],
    ])
    expect(store.arrangement).toEqual(household('once'))
    expect(store.groups.map((g) => g.name)).toEqual(['Household'])
  })

  it('starts a period by hand for one budget', async () => {
    const eating = await store.createBudget(
      { name: 'Eating out', ...NAME },
      food700({ limit: EUR(200) }),
      '2026-10-01',
    )
    const start = await store.startPeriod(month, foodBudget, '2026-11-10')
    expect(store.view(foodBudget)?.shown?.period.start).toBe('2026-11-10')
    expect(store.view(eating.id)?.shown?.period.start).toBe('2026-11-01')

    await store.removeStart(start.id)
    expect(store.view(foodBudget)?.shown?.period.start).toBe('2026-11-01')
  })

  it('archives a named period only once no budget uses it', async () => {
    await expect(store.archivePeriod(month, true)).rejects.toThrow('It is used by Food.')
    expect(store.periods[0]?.archived_at_utc).toBeNull()

    await store.archive(foodBudget, 'drop_current', shownOf(foodBudget))
    await store.archivePeriod(month, true)
    expect(store.periods[0]?.archived_at_utc).not.toBeNull()
  })
})
