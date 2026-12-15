import { describe, it, expect, beforeEach, afterEach, onTestFinished, vi } from 'vitest'
import { nextTick, watch } from 'vue'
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
import { newShortId, type ShortId } from '@/db/shortId'
import type { UUID } from '@/db/uuid'
import type { BudgetCountValues, Transaction } from '@/db/types'
import { primeIcon } from '@/icons/sets'
import { ANY_TRANSACTION } from '@/aggregation/rule'
import { setBudgetRepositories } from '@/budgets/init'
import type { BudgetRepositories } from '@/budgets/repository'
import { createSqliteBudgetRepositories } from '@/db/repositories/budgets'
import { EMPTY_COUNTS } from '@/db/repositories/budgets/counts'
import { cutoffDetector } from '@/sync/changeDetection'
import { mergeDatabases } from '@/sync/mergeEngine'
import { DuplicateTagNameError } from '@/db/errors'
import type {
  Arrangement,
  ArrangementVersion,
  BudgetSettings,
  GroupBelow,
  PeriodDefinition,
  PeriodRange,
  StartRuns,
} from '@/budgets/types'
import {
  budgetRule,
  CALENDAR_MONTH,
  CALENDAR_WEEK,
  EUR,
  group,
  OWN,
  payday,
  settings,
  tagRule,
} from '@/budgets/__tests__/fixtures'
import type { BudgetImpact } from '@/budgets/tagHistory'
import { placeInGroup } from '@/budgets/groupsPolicy'
import { formatShortDate } from '@/format/date'
import { addDays } from '@/money/dates'
import { useAccountsStore } from '../accounts'
import { useBudgetsStore, type BudgetEdit } from '../budgets'
import { useTagsStore } from '../tags'
import { useTransactionsStore } from '../transactions'

// Real repositories over an in-memory database, the SQLite budget repositories
// over the same one, and a stub rate service: the store is tested against the
// real write-through behaviour and the real engine.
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
// Counts the passes of every engine the store builds (MTKR-187); the engine itself is the real one.
const enginePasses = vi.hoisted(() => ({ count: 0 }))
vi.mock('@/budgets/engine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/budgets/engine')>()
  return {
    ...actual,
    createBudgetEngine: () => {
      const engine = actual.createBudgetEngine()
      const compute = engine.compute
      return {
        ...engine,
        compute: (...args: Parameters<typeof compute>) => {
          enginePasses.count++
          return compute(...args)
        },
      }
    },
  }
})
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
    repos = createSqliteBudgetRepositories(db, () => new Date())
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
    const budgets = useBudgetsStore()
    // Stop this test's stores: their date watchers (a "page shown again" in a
    // later test) would read through the next test's repositories.
    for (const s of [budgets, useTransactionsStore(), useAccountsStore(), useTagsStore()])
      s.$dispose()
    // Let reads still running in the background finish before the database
    // closes, and the counts check they may have started.
    await new Promise((resolve) => setTimeout(resolve, 10))
    await budgets.whenCountsWritten()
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

  it('TZ-04.7 keeps showing today after midnight, and another date stays', async () => {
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

  // Data design §2: a save writes only the fields it changes.
  it('saveSettings from this period on keeps a later limit', async () => {
    const groceries = (
      await store.createBudget(
        { name: 'Groceries', ...NAME },
        settings({ period_id: month, limit: EUR(700) }),
        '2026-10-01',
      )
    ).id
    await repos.budgets.replaceVersions(groceries, [
      { from: '2026-10-01', value: settings({ period_id: month, limit: EUR(700) }) },
      { from: '2026-12-01', value: settings({ period_id: month, limit: EUR(900) }) },
    ])
    await store.load()
    const nov: PeriodRange = {
      start: '2026-11-01',
      end: '2026-11-30',
      cut_short: false,
      full_days: 30,
      estimated: false,
    }
    const later = () => store.laterChanges(groceries, { limit: EUR(800) }, 'from_this', nov)
    // What the scope pop-up names before the save, and still after it.
    expect(later()).toEqual([{ from: '2026-12-01', field: 'limit', value: EUR(900) }])
    await store.saveSettings(groceries, { limit: EUR(800) }, 'from_this', nov)
    expect(store.versionsOf(groceries).map((v) => [v.from, v.settings?.limit?.value])).toEqual([
      ['2026-10-01', 70000],
      ['2026-11-01', 80000],
      ['2026-12-01', 90000],
    ])
    expect(later()).toEqual([{ from: '2026-12-01', field: 'limit', value: EUR(900) }])
  })

  // Task 3 review, Important 1 (probe S1): 800 from December, 950 from January; then 800 from
  // November. December's 800 overrides nothing; January's 950 still wins, and the note names it.
  it('laterChanges names a later change past one to the same value', async () => {
    const limit = (n: number) => ({ limit: EUR(n) })
    const periodAt = (day: string) => store.periodsOf(foodBudget, day, day)[0]!
    await store.saveSettings(foodBudget, limit(800), 'from_next', periodAt('2026-11-14'))
    await store.saveSettings(foodBudget, limit(950), 'from_next', periodAt('2026-12-15'))
    const nov = periodAt('2026-11-14')
    expect(store.laterChanges(foodBudget, limit(800), 'from_this', nov)).toEqual([
      { from: '2027-01-01', field: 'limit', value: EUR(950) },
    ])
    await store.saveSettings(foodBudget, limit(800), 'from_this', nov)
    expect(store.versionsOf(foodBudget).map((v) => [v.from, v.settings?.limit?.value])).toEqual([
      ['2026-10-01', 70000],
      ['2026-11-01', 80000],
      ['2027-01-01', 95000],
    ])
  })

  it('upcomingChanges lists a limit change saved from the next period', async () => {
    const work = (
      await store.createBudget(
        { name: 'Work money', ...NAME },
        food700({ limit: EUR(150) }),
        '2026-10-01',
      )
    ).id
    const nov = store.periodsOf(work, '2026-11-14', '2026-11-14')[0]!
    await store.changeSettings(work, (s) => ({ ...s, limit: EUR(250) }), 'this_only', nov)
    expect(store.upcomingChanges(work, '2026-11-14')).toEqual([
      { from: '2026-12-01', field: 'limit', value: EUR(150), was: EUR(250) },
    ])
    expect(store.upcomingChanges(work, '2026-12-01')).toEqual([])
  })

  // Task 0b's rule for literal days: "from today on" names today, never a period's start.
  it('a page order saved from today on names no period, whatever today had', async () => {
    const trip = (await tagsRepo.create({ kind: 'journey', name: 'Trip' })).id
    await detailsRepo.setJourney(trip, { start_date: '2026-10-01', end_date: null })
    const tripPeriod = (
      await store.createPeriod('Trip', { kind: 'journey', journey_id: trip }, '2020-01-01')
    ).id
    await store.load()
    const open = store.namedPeriodAt(tripPeriod, '2026-11-14')!
    expect(open).toMatchObject({ start: '2026-10-01', end: null })
    const order = (ids: ShortId[]): Arrangement => ({ groups: [], ungrouped: ids })
    const days = () => store.arrangements.map((a) => [a.from, a.period_id])

    await store.arrange(() => order([foodBudget]), 'from_this', open, tripPeriod)
    expect(days()).toEqual([['2026-11-14', null]])

    // One stored for today as the trip's start gives way to the literal day too. (Stored, an
    // order with no budget in it is no order: the change keeps Food on the page.)
    await repos.groups.replaceArrangements([
      { from: '2026-11-14', value: order([foodBudget]), period_id: tripPeriod },
    ])
    await store.load()
    expect(days()).toEqual([['2026-11-14', tripPeriod]])
    await store.arrange(() => order([foodBudget]), 'from_this', open, tripPeriod)
    expect(days()).toEqual([['2026-11-14', null]])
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

  it('force in counts a transaction its rule does not match', async () => {
    const t = await transactionsRepo.create(expense(EUR(30), furniture, '2026-11-10'))
    await store.load()
    await store.force(foodBudget, t.id, 'in')
    const row = store.view(foodBudget)?.rows.find((r) => r.transaction_id === t.id)
    expect(row?.placement.reason).toEqual({ kind: 'forced_in' })
    expect(store.view(foodBudget)?.shown?.spent.value).toBe(30)
  })

  it('force in counts income in an income category in an income budget', async () => {
    const salary = (await tagsRepo.create({ kind: 'category', name: 'Salary', is_income: true })).id
    const pay = await transactionsRepo.create({
      ...expense(EUR(900), salary, '2026-11-03'),
      account_id__from: null,
      account_id__to: wallet,
    })
    const earnings = (
      await store.createBudget(
        { name: 'Earnings', ...NAME },
        food700({ flow: 'income', limit_kind: 'at_least', rule: tagRule(furniture) }),
        '2026-10-01',
      )
    ).id
    await store.load()
    await store.force(earnings, pay.id, 'in')
    expect(store.view(earnings)?.shown?.spent.value).toBe(900)
  })

  it('force in refuses what the budget can never count, and writes nothing', async () => {
    const transfer = await transactionsRepo.create({
      ...expense(EUR(30), food, '2026-11-10'),
      account_id__to: kztCard,
      amount__to: moneyAmount(1500000, 2, 'KZT'),
      categories: [
        { category_id: food, amount__from: EUR(30), amount__to: moneyAmount(1500000, 2, 'KZT') },
      ],
    })
    const lunch = await transactionsRepo.create(expense(EUR(12), food, '2026-11-11'))
    const envelope = (
      await store.createBudget(
        { name: 'Holiday fund', ...NAME },
        settings({ flow: 'nothing', limit: null, period_id: null }),
        '2026-10-01',
      )
    ).id
    await store.load()

    await expect(store.force(foodBudget, transfer.id, 'in')).rejects.toThrow(
      'Food cannot count this transaction: it counts spending and refunds, and this is neither.',
    )
    await expect(store.force(envelope, lunch.id, 'in')).rejects.toThrow(
      'Holiday fund cannot count this transaction: it is an envelope, which counts no transactions.',
    )
    expect(await repos.overrides.list()).toEqual([])
    expect(store.overrides).toEqual([])
  })

  it('a failed write leaves the state as it was', async () => {
    vi.spyOn(repos.budgets, 'create').mockRejectedValueOnce(new Error('disk full'))
    const before = store.result
    await expect(
      store.createBudget({ name: 'Rent', ...NAME }, food700(), '2026-11-01'),
    ).rejects.toThrow('disk full')
    expect(store.result).toBe(before)
    expect(store.budgets).toHaveLength(1)
  })

  it('archive writes the versions and the mark in one call', async () => {
    const setArchived = vi.spyOn(repos.budgets, 'setArchived')
    const replaceVersions = vi.spyOn(repos.budgets, 'replaceVersions')
    await store.archive(foodBudget, 'drop_current', shownOf(foodBudget))
    expect(setArchived).toHaveBeenCalledExactlyOnceWith(foodBudget, true, [
      { from: '2026-10-01', value: food700(), follows: false },
      { from: '2026-11-01', value: null, follows: true },
    ])
    expect(setArchived.mock.calls[0]).toHaveLength(3)

    await store.unarchive(foodBudget, 'current_start', store.periodIfUnarchived(foodBudget)!)
    expect(setArchived).toHaveBeenCalledTimes(2)
    expect(setArchived).toHaveBeenLastCalledWith(foodBudget, false, [
      { from: '2026-10-01', value: food700(), follows: false },
    ])
    expect(replaceVersions).not.toHaveBeenCalled()
  })

  it('a failed archive changes nothing', async () => {
    vi.spyOn(repos.budgets, 'setArchived').mockRejectedValueOnce(new Error('disk'))
    const before = { versions: store.versionsOf(foodBudget), budgets: store.budgets }
    await expect(store.archive(foodBudget, 'drop_current', shownOf(foodBudget))).rejects.toThrow(
      'disk',
    )
    expect(store.versionsOf(foodBudget)).toEqual(before.versions)
    expect(store.budgets).toBe(before.budgets)
    expect(await versionsOf(foodBudget)).toEqual([['2026-10-01', EUR(700)]])
    expect((await repos.budgets.findById(foodBudget))!.archived_at_utc).toBeNull()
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
      // Each later period named by its middle day (final review L1).
      ['2026-12-16', '2026-11-10', EUR(150), 'Spread: sofa', sofa.id],
      ['2027-01-16', '2026-11-10', EUR(150), 'Spread: sofa', sofa.id],
    ])
    expect(store.view(sofaBudget)?.shown?.ledger.available).toBe(500)
    expect(store.moves).toHaveLength(2)
  })

  describe('a purchase and its spread (PILE-08.9)', () => {
    async function spreadSofa() {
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
      await store.spread(sofaBudget, sofa, [200, 150, 150])
      return { sofaBudget, sofa }
    }

    it('PILE-08.9 deleting the purchase takes its moves off the budget at once, Undo brings them back', async () => {
      const { sofaBudget, sofa } = await spreadSofa()
      expect(store.moves).toHaveLength(2)
      await useTransactionsStore().remove(sofa.id)
      await vi.waitFor(() => expect(store.moves).toHaveLength(0))
      expect(store.spreadMovesOf(sofaBudget, sofa.id)).toEqual([])
      await useTransactionsStore().restore(sofa.id)
      await vi.waitFor(() => expect(store.moves).toHaveLength(2))
      expect(store.spreadMovesOf(sofaBudget, sofa.id)).toHaveLength(2)
    })

    it("PILE-08.9 a purchase spread in two budgets: redoing one budget's spread leaves the other's moves alone", async () => {
      const { sofaBudget, sofa } = await spreadSofa()
      const second = (
        await store.createBudget(
          { name: 'Living room', ...NAME },
          food700({ rule: tagRule(furniture), limit: EUR(250) }),
          '2026-10-01',
        )
      ).id
      await vi.waitFor(() => expect(store.view(second)?.shown?.spent.value).toBe(500))
      await store.spread(second, sofa, [250, 250])
      const ofSecond = store.spreadMovesOf(second, sofa.id).map((m) => m.id)
      expect(ofSecond).toHaveLength(1)
      expect(store.spreadMovesOf(sofaBudget, sofa.id)).toHaveLength(2)

      await store.spread(sofaBudget, sofa, [250, 250], true)

      expect(store.spreadMovesOf(second, sofa.id).map((m) => m.id)).toEqual(ofSecond)
      expect(store.spreadMovesOf(sofaBudget, sofa.id)).toHaveLength(1)
      expect(store.spreadMovesOf(sofaBudget, sofa.id)[0]!.amount).toEqual(EUR(250))
    })

    it('PILE-08.9 redoing the spread replaces the moves in one write', async () => {
      const { sofaBudget, sofa } = await spreadSofa()
      const old = store.moves.map((m) => m.id)
      await store.spread(sofaBudget, sofa, [250, 250], true)
      expect(store.moves).toHaveLength(1)
      expect(old).not.toContain(store.moves[0]!.id)
      expect(store.moves[0]!.amount).toEqual(EUR(250))
      const all = await db.exec('SELECT id FROM budget_moves')
      expect(all).toHaveLength(3)
    })
  })

  describe('a spread purchase changed in its day or budget (PILE-08.11)', () => {
    async function spreadSofa(rule = tagRule(furniture), amount = EUR(500)) {
      const sofaBudget = (
        await store.createBudget(
          { name: 'Furniture', ...NAME },
          food700({ rule, limit: EUR(200) }),
          '2026-10-01',
        )
      ).id
      const sofa = await useTransactionsStore().create({
        ...expense(amount, furniture, '2026-11-10'),
        description__user: 'sofa',
      })
      await vi.waitFor(() => expect(store.view(sofaBudget)?.shown?.spent.value).toBeGreaterThan(0))
      await store.spread(sofaBudget, sofa, [200, 150, 150])
      return { sofaBudget, sofa }
    }
    const onDay = (t: Transaction, day: string): Transaction => ({
      ...t,
      transaction_at: localMoment(`${day}T09:00:00.000+01:00`, 'Europe/Berlin'),
    })
    const liveMoves = async () =>
      (await db.exec<{ id: string }>('SELECT id FROM budget_moves WHERE deleted_at_utc IS NULL'))
        .map((r) => r.id)
        .sort()

    it('PILE-08.11 a day in another period of the budget: redo', async () => {
      const { sofaBudget, sofa } = await spreadSofa()
      expect(store.staleSpreads([sofaBudget], sofa, onDay(sofa, '2026-12-03'))).toEqual([
        { id: sofaBudget, why: 'redo' },
      ])
    })

    it('PILE-08.11 a day in the same period still fits the spread', async () => {
      const { sofaBudget, sofa } = await spreadSofa()
      expect(store.staleSpreads([sofaBudget], sofa, onDay(sofa, '2026-11-25'))).toEqual([])
    })

    it('PILE-08.11 a purchase the budget stops counting because of the edit: remove the moves', async () => {
      const { sofaBudget, sofa } = await spreadSofa()
      const other = (await tagsRepo.create({ kind: 'category', name: 'Garden' })).id
      const moved: Transaction = {
        ...sofa,
        categories: [{ category_id: other, amount__from: EUR(500), amount__to: EUR(500) }],
      }
      expect(store.staleSpreads([sofaBudget], sofa, moved)).toEqual([
        { id: sofaBudget, why: 'remove' },
      ])
    })

    it('PILE-08.11 a purchase the budget had stopped counting before the edit gives nothing, whatever the edit', async () => {
      const { sofaBudget, sofa } = await spreadSofa()
      await store.force(sofaBudget, sofa.id, 'out')
      const left = (await useTransactionsStore().find(sofa.id))!
      await vi.waitFor(() => expect(store.view(sofaBudget)?.shown?.spent.value).toBe(0))
      expect(store.staleSpreads([sofaBudget], left, { ...left, description__user: 'a sofa' })).toEqual(
        [],
      )
      expect(store.staleSpreads([sofaBudget], left, onDay(left, '2026-12-03'))).toEqual([])
    })

    it('PILE-08.11 a re-split with the same total changes what Furniture counts: redo', async () => {
      const garden = (await tagsRepo.create({ kind: 'category', name: 'Garden' })).id
      const sofaBudget = (
        await store.createBudget(
          { name: 'Furniture', ...NAME },
          food700({ rule: tagRule(furniture), limit: EUR(200) }),
          '2026-10-01',
        )
      ).id
      const split = (a: number, b: number): Transaction['categories'] => [
        { category_id: furniture, amount__from: EUR(a), amount__to: EUR(a) },
        { category_id: garden, amount__from: EUR(b), amount__to: EUR(b) },
      ]
      const t = await useTransactionsStore().create({
        ...expense(EUR(700), furniture, '2026-11-10'),
        categories: split(500, 200),
      })
      await vi.waitFor(() => expect(store.view(sofaBudget)?.shown?.spent.value).toBe(500))
      await store.spread(sofaBudget, t, [200, 150, 150])
      expect(store.staleSpreads([sofaBudget], t, { ...t, categories: split(400, 300) })).toEqual([
        { id: sofaBudget, why: 'redo' },
      ])
      expect(store.staleSpreads([sofaBudget], t, { ...t, categories: split(500, 200) })).toEqual([])
    })

    it('PILE-08.11 turning the expense into income in the same category counts it as a refund, which has no row to redo: remove the moves', async () => {
      const { sofaBudget, sofa } = await spreadSofa()
      const income: Transaction = { ...sofa, account_id__from: null, account_id__to: wallet }
      expect(store.staleSpreads([sofaBudget], sofa, income)).toEqual([
        { id: sofaBudget, why: 'remove' },
      ])
    })

    it('PILE-08.11 the same number in another currency is another count: redo', async () => {
      const { sofaBudget, sofa } = await spreadSofa()
      const kzt = moneyAmount(50000, 2, 'KZT')
      const inKzt: Transaction = {
        ...sofa,
        account_id__from: kztCard,
        amount__from: kzt,
        amount__to: kzt,
        categories: [{ category_id: furniture, amount__from: kzt, amount__to: kzt }],
      }
      expect(store.staleSpreads([sofaBudget], sofa, inKzt)).toEqual([
        { id: sofaBudget, why: 'redo' },
      ])
    })

    it('PILE-08.11 a day moved into a period with no later one has no row to redo: remove the moves', async () => {
      const { sofaBudget } = await spreadSofa()
      // From 1 Dec Furniture counts with no period: nothing after it to borrow from.
      await store.changeSettings(
        sofaBudget,
        (st) => ({ ...st, period_id: null }),
        'from_this',
        store.periodsOf(sofaBudget, '2026-12-14', '2026-12-14')[0]!,
      )
      const oct = await useTransactionsStore().create({
        ...expense(EUR(300), furniture, '2026-10-20'),
        description__user: 'desk',
      })
      await vi.waitFor(() => expect(store.transactions.some((t) => t.id === oct.id)).toBe(true))
      expect(store.staleSpreads([sofaBudget], oct, onDay(oct, '2026-12-14'))).toEqual([
        { id: sofaBudget, why: 'remove' },
      ])
      expect(store.staleSpreads([sofaBudget], oct, onDay(oct, '2026-11-14'))).toEqual([
        { id: sofaBudget, why: 'redo' },
      ])
    })

    it('PILE-08.11 an unchanged purchase fits its spread, and saving a new day leaves the moves as they were', async () => {
      const { sofaBudget, sofa } = await spreadSofa()
      expect(store.staleSpreads([sofaBudget], sofa, { ...sofa })).toEqual([])
      const before = await liveMoves()
      expect(before).toHaveLength(2)
      // Declining the note: saving the new day writes no move.
      await useTransactionsStore().update(sofa.id, {
        transaction_at: localMoment('2026-12-03T09:00:00.000+01:00', 'Europe/Berlin'),
      })
      expect(await liveMoves()).toEqual(before)
    })

    it('PILE-08.11 Redo the spread after a day change replaces the moves for the new day', async () => {
      const { sofaBudget, sofa } = await spreadSofa()
      const old = await liveMoves()
      await useTransactionsStore().update(sofa.id, {
        transaction_at: localMoment('2026-12-03T09:00:00.000+01:00', 'Europe/Berlin'),
      })
      const moved = (await useTransactionsStore().find(sofa.id))!
      await store.spread(sofaBudget, moved, [200, 150, 150], true)
      const now = await liveMoves()
      expect(now).toHaveLength(2)
      expect(now.some((id) => old.includes(id))).toBe(false)
      expect(store.spreadMovesOf(sofaBudget, sofa.id).map((m) => m.to_date)).toEqual([
        '2026-12-03',
        '2026-12-03',
      ])
    })
  })

  it("a spread's moves are noted with the row's title", async () => {
    const sofaBudget = (
      await store.createBudget(
        { name: 'Furniture', ...NAME },
        food700({ rule: tagRule(furniture), limit: EUR(200) }),
        '2026-10-01',
      )
    ).id
    const cafe = (await tagsRepo.create({ kind: 'merchant', name: 'Demo Corner Cafe' })).id
    const sofa = await useTransactionsStore().create({
      ...expense(EUR(500), furniture, '2026-11-10'),
      merchant_id: cafe,
      description__user: 'sofa',
    })
    await vi.waitFor(() => expect(store.view(sofaBudget)?.shown?.spent.value).toBe(500))

    const moves = await store.spread(sofaBudget, sofa, [200, 150, 150])
    expect(moves.map((m) => m.note)).toEqual([
      'Spread: Demo Corner Cafe',
      'Spread: Demo Corner Cafe',
    ])
  })

  it('spreads a purchase over a later stretch with no period by the day the spread is made', async () => {
    // Furniture counts by calendar month in October, then with no period from 1 Nov.
    const sofaBudget = (
      await store.createBudget(
        { name: 'Furniture', ...NAME },
        food700({ rule: tagRule(furniture), limit: EUR(200) }),
        '2026-10-01',
      )
    ).id
    await store.changeSettings(
      sofaBudget,
      (s) => ({ ...s, period_id: null }),
      'from_this',
      store.periodsOf(sofaBudget, '2026-11-14', '2026-11-14')[0]!,
    )
    expect(store.periodsOf(sofaBudget, '2026-11-14', '2026-11-14')[0]).toMatchObject({
      start: '2026-11-01',
      end: null,
    })
    const sofa = await useTransactionsStore().create({
      ...expense(EUR(300), furniture, '2026-10-20'),
      description__user: 'sofa',
    })
    await vi.waitFor(() => expect(store.transactions.some((t) => t.id === sofa.id)).toBe(true))

    const moves = await store.spread(sofaBudget, sofa, [200, 100])
    // The open-ended stretch gives from today, the day the spread is made, not from 1 Nov:
    // it holds money from the day it lands, so the loan is not taken at dates before today.
    expect(moves.map((m) => [m.made_on, m.from_date, m.to_date])).toEqual([
      ['2026-11-14', '2026-11-14', '2026-10-20'],
    ])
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

  describe('a budget with no period changes from the day of the change (final review L4)', () => {
    it('keeps the history of its settings through later edits, its limit the latest', async () => {
      const fund = (
        await store.createBudget(
          { name: 'Fund', ...NAME },
          food700({ period_id: null, limit: EUR(100) }),
          '2026-01-01',
        )
      ).id
      await store.changeSettings(
        fund,
        (s) => ({ ...s, limit: EUR(150) }),
        'from_this',
        shownOf(fund),
      )
      await dayIs('2026-11-20')
      await store.changeSettings(
        fund,
        (s) => ({ ...s, rule: tagRule(furniture) }),
        'from_this',
        shownOf(fund),
      )
      // Each change stays where it was made, with its own limit: the page lists them.
      expect(await versionsOf(fund)).toEqual([
        ['2026-01-01', EUR(100)],
        ['2026-11-14', EUR(150)],
        ['2026-11-20', EUR(150)],
      ])
      expect(store.view(fund)?.shown?.settings.limit).toEqual(EUR(150))
    })

    // Probe C: Max's money (no period, keep out of every group below) gets "or Max's card"
    // from this period on; Food is below it. Food's October must not move.
    it("leaves Food's October as it was", async () => {
      const maxTag = (await tagsRepo.create({ kind: 'tag', name: 'max' })).id
      const max = (
        await store.createBudget(
          { name: "Max's money", ...NAME },
          food700({ rule: tagRule(maxTag), period_id: null, limit: EUR(100) }),
          '2026-01-01',
        )
      ).id
      const personal = await store.createGroup({
        name: 'Personal',
        icon: primeIcon('user'),
        colour: '#8b5cf6',
      })
      await store.arrange(
        () => ({
          groups: [
            {
              group_id: personal.id,
              inside: 'once',
              below: { kind: 'keep_out_all' },
              budget_ids: [max],
            },
          ],
          ungrouped: [foodBudget],
        }),
        'all_history',
        shownOf(foodBudget),
      )
      await transactionsRepo.create(expense(EUR(40), food, '2026-10-10', kztCard))
      await transactionsRepo.create(expense(EUR(60), food, '2026-10-12'))
      await store.load()
      const october = () =>
        store.view(foodBudget)!.history.find((p) => p.period.start === '2026-10-01')!.by_end.value
      expect(october()).toBe(100)

      const open = shownOf(max)
      expect(open).toMatchObject({ start: '2026-01-01', end: null })
      await store.changeSettings(
        max,
        (s) => ({
          ...s,
          rule: {
            type: 'any',
            negated: false,
            children: [s.rule, { type: 'account', id: kztCard, negated: false }],
          },
        }),
        'from_this',
        open,
      )
      expect((await versionsOf(max)).map(([from]) => from)).toEqual(['2026-01-01', '2026-11-14'])
      expect(october()).toBe(100)
    })
  })

  describe('a definition change keeps the old definition before it (§7)', () => {
    /** A period made on 14 Nov 2026, so its first definition is from that day, and a budget on it from 1 Jan. */
    async function madeToday() {
      const later = (await store.createPeriod('Months', CALENDAR_MONTH, '2026-11-14')).id
      const budget = (
        await store.createBudget(
          { name: 'Rent', ...NAME },
          food700({ period_id: later }),
          '2026-01-01',
        )
      ).id
      const starts = (from: string, to: string) =>
        store.periodsOf(budget, from, to).map((p) => `${p.start}..${p.end}`)
      return { later, budget, starts }
    }
    const fifteenth = (d: PeriodDefinition): PeriodDefinition =>
      d.kind === 'months' ? { ...d, day: 15 } : d

    it('"from this period on" in the period it was made in leaves the months before it', async () => {
      const { later, starts } = await madeToday()
      const shown = store.namedPeriodAt(later, '2026-11-14')!
      expect(shown).toMatchObject({ start: '2026-11-01', end: '2026-11-30' })
      await store.changePeriod(later, fifteenth, 'from_this', shown)
      expect(starts('2026-09-01', '2026-10-31')).toEqual([
        '2026-09-01..2026-09-30',
        '2026-10-01..2026-10-31',
      ])
      expect(starts('2026-11-01', '2026-12-20')).toEqual([
        '2026-11-01..2026-11-14',
        '2026-11-15..2026-12-14',
        '2026-12-15..2027-01-14',
      ])
    })

    it('"this period only" on a month before its first version changes that month alone', async () => {
      // Probe E of the final review: March shown, the period made in November.
      const { later, starts } = await madeToday()
      const march = store.namedPeriodAt(later, '2026-03-10')!
      expect(march).toMatchObject({ start: '2026-03-01', end: '2026-03-31' })
      await store.changePeriod(later, fifteenth, 'this_only', march)
      expect(starts('2026-01-01', '2026-02-28')).toEqual([
        '2026-01-01..2026-01-31',
        '2026-02-01..2026-02-28',
      ])
      expect(starts('2026-03-01', '2026-04-30')).toEqual([
        '2026-03-01..2026-03-14',
        '2026-03-15..2026-03-31',
        '2026-04-01..2026-04-30',
      ])
    })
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

  // UX fixes task file §6: the new period runs to the period's end or one full period, and the
  // dialog shows the periods and limits before Start.
  describe('how long a period started by hand runs', () => {
    let work: ShortId
    beforeEach(async () => {
      // Work money: 250 for November only, 150 again from 1 Dec (saved as the next period's start).
      work = (
        await store.createBudget(
          { name: 'Work money', ...NAME },
          food700({ limit: EUR(150) }),
          '2026-10-01',
        )
      ).id
      const nov = store.periodsOf(work, '2026-11-14', '2026-11-14')[0]!
      await store.changeSettings(work, (s) => ({ ...s, limit: EUR(250) }), 'this_only', nov)
    })
    const brief = (pieces: ReturnType<typeof store.previewStart>) =>
      pieces.map((p) => [p.period.start, p.period.end, p.limit, p.prorated])

    it('previews the periods a start would make and their limits, writing nothing', async () => {
      expect(
        brief(store.previewStart(work, month, 'budget', '2026-11-18', 'to_period_end')),
      ).toEqual([
        ['2026-11-01', '2026-11-17', EUR(141.67), true],
        ['2026-11-18', '2026-11-30', EUR(108.33), true],
      ])
      expect(brief(store.previewStart(work, month, 'budget', '2026-11-18', 'one_period'))).toEqual([
        ['2026-11-01', '2026-11-17', EUR(141.67), true],
        ['2026-11-18', '2026-12-17', EUR(250), false],
        ['2026-12-18', '2026-12-31', EUR(67.74), true],
      ])
      // For the whole period, the same for this budget; Food's own limit for Food.
      expect(brief(store.previewStart(work, month, 'all', '2026-11-18', 'one_period'))).toEqual(
        brief(store.previewStart(work, month, 'budget', '2026-11-18', 'one_period')),
      )
      expect(store.periodStarts).toEqual([])
      expect(await repos.periods.listStarts()).toEqual([])
      expect(shownOf(work)).toMatchObject({ start: '2026-11-01', end: '2026-11-30' })
    })

    it('starts one full period, which the budget then shows', async () => {
      const made = await store.startPeriod(month, work, '2026-11-14', false, 'one_period')
      expect(made).toMatchObject({ date: '2026-11-14', runs: 'one_period' })
      expect(shownOf(work)).toMatchObject({ start: '2026-11-14', end: '2026-12-13' })
      expect(store.view(work)!.shown!.settings.limit).toEqual(EUR(250))
      // Food, on the same period, keeps its calendar month.
      expect(shownOf(foodBudget)).toMatchObject({ start: '2026-11-01', end: '2026-11-30' })
    })

    // Final review (Logic, cross-area 1): a split one-off broke its page's one-period view.
    it('refuses a start on a one-off period, whatever it runs, and writes nothing', async () => {
      const trip = (await tagsRepo.create({ kind: 'journey', name: 'Trip' })).id
      await detailsRepo.setJourney(trip, { start_date: '2026-11-01', end_date: '2026-11-30' })
      const tripPeriod = (
        await store.createPeriod('Trip', { kind: 'journey', journey_id: trip }, '2020-01-01')
      ).id
      await store.load()
      const refusal = 'A one-off period has its own dates: change them in the period instead.'
      await expect(
        store.startPeriod(tripPeriod, null, '2026-11-14', false, 'one_period'),
      ).rejects.toThrow(refusal)
      await expect(store.startPeriod(tripPeriod, null, '2026-11-14')).rejects.toThrow(refusal)
      // In a one-off that has closed: its reason, not "rewrite history".
      const september = (
        await store.createPeriod(
          'September',
          { kind: 'range', start: '2026-09-01', end: '2026-09-30' },
          '2020-01-01',
        )
      ).id
      await expect(store.startPeriod(september, null, '2026-09-20')).rejects.toThrow(refusal)
      expect(store.periodStarts).toEqual([])
      expect(await repos.periods.listStarts()).toEqual([])
    })

    // E5 review I1: a second action after one full period never swallows the change scheduled
    // for 1 Dec nor stretches a "this period only" limit (Review Focus 1).
    describe('after one full period from 18 Nov, a second action', () => {
      /** Work's periods from 1 Nov to 31 Jan, each with the limit of its first day. */
      const periods = () =>
        store
          .periodsOf(work, '2026-11-01', '2027-01-31')
          .map((p) => [p.start, p.end, store.settingsAt(work, p.start)?.limit])
      const restarted = () => store.periodsOf(work, '2026-11-20', '2026-11-20')[0]!
      /** An edit that leaves the limits alone: Work counts another category from 18 Nov. */
      const editRule = async () => {
        const other = (await tagsRepo.create({ kind: 'category', name: 'Other' })).id
        const counting = (s: BudgetSettings) => ({ ...s, rule: tagRule(other) })
        await store.changeSettings(work, counting, 'from_this', restarted())
      }

      const oneFullPeriod = () => store.startPeriod(month, work, '2026-11-18', false, 'one_period')

      it('an edit, then a restart on 5 Dec: December goes by the change scheduled for it', async () => {
        await oneFullPeriod()
        await editRule()
        await store.startPeriod(month, work, '2026-12-05')
        expect(periods()).toEqual([
          ['2026-11-01', '2026-11-17', EUR(250)],
          ['2026-11-18', '2026-12-04', EUR(250)],
          ['2026-12-05', '2026-12-31', EUR(150)],
          ['2027-01-01', '2027-01-31', EUR(150)],
        ])
      })

      it('"this period only" on it, then a restart on 5 Dec: the limit stays in its period', async () => {
        await oneFullPeriod()
        const limited = (s: BudgetSettings) => ({ ...s, limit: EUR(300) })
        await store.changeSettings(work, limited, 'this_only', restarted())
        await store.startPeriod(month, work, '2026-12-05')
        expect(periods()).toEqual([
          ['2026-11-01', '2026-11-17', EUR(250)],
          ['2026-11-18', '2026-12-04', EUR(300)],
          ['2026-12-05', '2026-12-31', EUR(150)],
          ['2027-01-01', '2027-01-31', EUR(150)],
        ])
      })

      // E5 re-review 2, N2: what was saved for the day after the full period (18 Dec, the start
      // of the period after it) goes to the first start after the restart that made it, a later
      // restart here, whichever day that restart falls on and however long it runs.
      const thisOnly300 = async () => {
        await oneFullPeriod()
        const limited = (s: BudgetSettings) => ({ ...s, limit: EUR(300) })
        await store.changeSettings(work, limited, 'this_only', restarted())
      }

      it('"this period only" on it, then a restart on 3 Dec: the limit stays in its period', async () => {
        await thisOnly300()
        await store.startPeriod(month, work, '2026-12-03')
        expect(periods()).toEqual([
          ['2026-11-01', '2026-11-17', EUR(250)],
          ['2026-11-18', '2026-12-02', EUR(300)],
          ['2026-12-03', '2026-12-31', EUR(150)],
          ['2027-01-01', '2027-01-31', EUR(150)],
        ])
      })

      it.each(['2026-12-02', '2026-12-03'])(
        '"this period only" on it, then one full period from %s: the limit stays in its period',
        async (day) => {
          await thisOnly300()
          await store.startPeriod(month, work, day, false, 'one_period')
          expect(store.periodsOf(work, day, day)[0]?.start).toBe(day)
          expect(store.settingsAt(work, day)?.limit).toEqual(EUR(150))
        },
      )

      it('"this period only" on it, then a restart on 1 Dec: the limit stays in its period', async () => {
        await thisOnly300()
        await store.startPeriod(month, work, '2026-12-01')
        expect(periods()).toEqual([
          ['2026-11-01', '2026-11-17', EUR(250)],
          ['2026-11-18', '2026-11-30', EUR(300)],
          ['2026-12-01', '2026-12-31', EUR(150)],
          ['2027-01-01', '2027-01-31', EUR(150)],
        ])
      })

      it('"from the next period" on it, then a restart on 3 Dec: the change starts with it', async () => {
        await oneFullPeriod()
        const limited = (s: BudgetSettings) => ({ ...s, limit: EUR(400) })
        await store.changeSettings(work, limited, 'from_next', restarted())
        await store.startPeriod(month, work, '2026-12-03')
        expect(periods()).toEqual([
          ['2026-11-01', '2026-11-17', EUR(250)],
          ['2026-11-18', '2026-12-02', EUR(250)],
          ['2026-12-03', '2026-12-31', EUR(400)],
          ['2027-01-01', '2027-01-31', EUR(400)],
        ])
      })

      it('"stop at the next period" saved on it, then a restart on 3 Dec: it stops on 3 Dec', async () => {
        await oneFullPeriod()
        await dayIs('2026-11-20')
        await store.archive(work, 'stop_next', restarted())
        await store.startPeriod(month, work, '2026-12-03')
        expect(periods()).toEqual([
          ['2026-11-01', '2026-11-17', EUR(250)],
          ['2026-11-18', '2026-12-02', EUR(250)],
        ])
      })

      // E5 re-review 3, N2b (the manager's final ruling): a second restart inside the full period,
      // to the period's end, ends on 30 Nov, so 18 Dec sits inside the regular December. What was
      // saved for 18 Dec still lands on the first start after the restart that made it, the second
      // restart, as it does under one full period.
      const SECOND_DAYS = ['2026-11-19', '2026-11-25', '2026-11-30']

      it.each(SECOND_DAYS)(
        '"this period only" on it, then a restart on %s: the limit stays in its period',
        async (day) => {
          await thisOnly300()
          await store.startPeriod(month, work, day)
          expect(periods()).toEqual([
            ['2026-11-01', '2026-11-17', EUR(250)],
            ['2026-11-18', addDays(day, -1), EUR(300)],
            [day, '2026-11-30', EUR(150)],
            ['2026-12-01', '2026-12-31', EUR(150)],
            ['2027-01-01', '2027-01-31', EUR(150)],
          ])
        },
      )

      it.each(SECOND_DAYS)(
        '"from the next period" on it, then a restart on %s: the change starts with it',
        async (day) => {
          await oneFullPeriod()
          const limited = (s: BudgetSettings) => ({ ...s, limit: EUR(400) })
          await store.changeSettings(work, limited, 'from_next', restarted())
          await store.startPeriod(month, work, day)
          expect(periods()).toEqual([
            ['2026-11-01', '2026-11-17', EUR(250)],
            ['2026-11-18', addDays(day, -1), EUR(250)],
            [day, '2026-11-30', EUR(400)],
            ['2026-12-01', '2026-12-31', EUR(400)],
            ['2027-01-01', '2027-01-31', EUR(400)],
          ])
        },
      )

      it.each(SECOND_DAYS)(
        '"stop at the next period" saved on it, then a restart on %s: it stops there',
        async (day) => {
          await oneFullPeriod()
          await dayIs('2026-11-20')
          await store.archive(work, 'stop_next', restarted())
          await store.startPeriod(month, work, day)
          expect(periods()).toEqual([
            ['2026-11-01', '2026-11-17', EUR(250)],
            ['2026-11-18', addDays(day, -1), EUR(250)],
          ])
        },
      )

      it('"this period only" on it, then restarts on 25 Nov and 3 Dec: the limit stays in its period', async () => {
        await thisOnly300()
        await store.startPeriod(month, work, '2026-11-25')
        await store.startPeriod(month, work, '2026-12-03')
        expect(periods()).toEqual([
          ['2026-11-01', '2026-11-17', EUR(250)],
          ['2026-11-18', '2026-11-24', EUR(300)],
          ['2026-11-25', '2026-11-30', EUR(150)],
          ['2026-12-01', '2026-12-02', EUR(150)],
          ['2026-12-03', '2026-12-31', EUR(150)],
          ['2027-01-01', '2027-01-31', EUR(150)],
        ])
      })

      it('"this period only" on it, a restart on 25 Nov, an edit, then that restart removed: the full period is back', async () => {
        await thisOnly300()
        const second = await store.startPeriod(month, work, '2026-11-25')
        const other = (await tagsRepo.create({ kind: 'category', name: 'Other' })).id
        const counting = (s: BudgetSettings) => ({ ...s, rule: tagRule(other) })
        const latest = store.periodsOf(work, '2026-11-26', '2026-11-26')[0]!
        await store.changeSettings(work, counting, 'from_this', latest)
        expect(periods()).toEqual([
          ['2026-11-01', '2026-11-17', EUR(250)],
          ['2026-11-18', '2026-11-24', EUR(300)],
          ['2026-11-25', '2026-11-30', EUR(150)],
          ['2026-12-01', '2026-12-31', EUR(150)],
          ['2027-01-01', '2027-01-31', EUR(150)],
        ])
        // The edit wrote the restore back on 18 Dec, the day it was saved for, not on 1 Jan.
        const froms = store.budgetVersions.filter((v) => v.budget_id === work).map((v) => v.from)
        expect(froms).toContain('2026-12-18')
        expect(froms).not.toContain('2027-01-01')
        await store.removeStart(second.id)
        expect(periods()).toEqual([
          ['2026-11-01', '2026-11-17', EUR(250)],
          ['2026-11-18', '2026-12-17', EUR(300)],
          ['2026-12-18', '2026-12-31', EUR(150)],
          ['2027-01-01', '2027-01-31', EUR(150)],
        ])
      })

      it('"stop at the next period" saved before it, an edit, then a restart on 5 Dec: it stops on 5 Dec', async () => {
        const november = store.periodsOf(work, '2026-11-14', '2026-11-14')[0]!
        await store.archive(work, 'stop_next', november)
        await oneFullPeriod()
        await editRule()
        await store.startPeriod(month, work, '2026-12-05')
        expect(periods()).toEqual([
          ['2026-11-01', '2026-11-17', EUR(250)],
          ['2026-11-18', '2026-12-04', EUR(250)],
        ])
      })

      it('an edit, then Undo of the restart: December goes by the change scheduled for it', async () => {
        const start = await oneFullPeriod()
        await editRule()
        await store.removeStart(start.id)
        expect(periods()).toEqual([
          ['2026-11-01', '2026-11-30', EUR(250)],
          ['2026-12-01', '2026-12-31', EUR(150)],
          ['2027-01-01', '2027-01-31', EUR(150)],
        ])
      })
    })
  })

  // E5 re-review 4: two full periods that end on the same day (from 29 and 30 Jan, both to 28 Feb,
  // in a period on the 15th) both make 1 Mar a start. What was saved on the second for 1 Mar
  // follows a third restart on 10 Feb, the first start after the restart whose stretch it closed.
  describe('two full periods that end on the same day, then a third restart', () => {
    let mid: ShortId
    let midBudget: ShortId
    beforeEach(async () => {
      await dayIs('2027-01-30')
      const fifteenth: PeriodDefinition = {
        kind: 'months',
        every: 1,
        day: 15,
        anchor: '2020-01',
        weekend_shift: 'none',
        weekend: [6, 7],
        salary: null,
      }
      mid = (await store.createPeriod('The 15th', fifteenth, '2020-01-01')).id
      const settings150 = food700({ period_id: mid, limit: EUR(150) })
      midBudget = (await store.createBudget({ name: 'Mid', ...NAME }, settings150, '2026-10-01')).id
      await store.startPeriod(mid, midBudget, '2027-01-29', false, 'one_period')
      await store.startPeriod(mid, midBudget, '2027-01-30', false, 'one_period')
    })
    const second = () => store.periodsOf(midBudget, '2027-01-30', '2027-01-30')[0]!
    /** Mid's periods from 29 Jan to 14 Apr, each with the limit of its first day. */
    const periods = () =>
      store
        .periodsOf(midBudget, '2027-01-29', '2027-04-14')
        .map((p) => [p.start, p.end, store.settingsAt(midBudget, p.start)?.limit])
    /** The periods from the third restart on, by its choice, at `limit`. */
    const fromThird = (runs: StartRuns, limit: MoneyAmount) =>
      runs === 'one_period'
        ? [
            ['2027-02-10', '2027-03-09', limit],
            ['2027-03-10', '2027-03-14', limit],
            ['2027-03-15', '2027-04-14', limit],
          ]
        : [
            ['2027-02-10', '2027-02-14', limit],
            ['2027-02-15', '2027-03-14', limit],
            ['2027-03-15', '2027-04-14', limit],
          ]
    const CHOICES: StartRuns[] = ['to_period_end', 'one_period']

    it.each(CHOICES)(
      '"this period only" on the second: the limit stays in its period (%s)',
      async (runs) => {
        await store.changeSettings(
          midBudget,
          (s) => ({ ...s, limit: EUR(300) }),
          'this_only',
          second(),
        )
        await store.startPeriod(mid, midBudget, '2027-02-10', false, runs)
        expect(periods()).toEqual([
          ['2027-01-29', '2027-01-29', EUR(150)],
          ['2027-01-30', '2027-02-09', EUR(300)],
          ...fromThird(runs, EUR(150)),
        ])
      },
    )

    it.each(CHOICES)(
      '"from the next period" on the second: the change starts with the third (%s)',
      async (runs) => {
        await store.changeSettings(
          midBudget,
          (s) => ({ ...s, limit: EUR(400) }),
          'from_next',
          second(),
        )
        await store.startPeriod(mid, midBudget, '2027-02-10', false, runs)
        expect(periods()).toEqual([
          ['2027-01-29', '2027-01-29', EUR(150)],
          ['2027-01-30', '2027-02-09', EUR(150)],
          ...fromThird(runs, EUR(400)),
        ])
      },
    )

    it.each(CHOICES)(
      '"stop at the next period" on the second: it stops at the third (%s)',
      async (runs) => {
        await store.archive(midBudget, 'stop_next', second())
        await store.startPeriod(mid, midBudget, '2027-02-10', false, runs)
        expect(periods()).toEqual([
          ['2027-01-29', '2027-01-29', EUR(150)],
          ['2027-01-30', '2027-02-09', EUR(150)],
        ])
      },
    )
  })

  describe('a start by hand never re-cuts closed periods unasked (final review P2)', () => {
    it('takes days from the start of the period holding today on', async () => {
      expect(store.periodStartFloor(month, null)).toBe('2026-11-01')
      await store.startPeriod(month, null, '2026-11-01')
      await store.startPeriod(month, null, '2026-11-10')
      expect(store.periodStarts.map((s) => s.date)).toEqual(['2026-11-01', '2026-11-10'])
    })

    it('refuses an earlier day unless history is to be rewritten', async () => {
      await expect(store.startPeriod(month, null, '2026-10-10')).rejects.toThrow('rewrite history')
      expect(store.periodStarts).toEqual([])
      expect(store.view(foodBudget)!.history[0]!.period).toMatchObject({
        start: '2026-10-01',
        end: '2026-10-31',
      })
      await store.startPeriod(month, null, '2026-10-10', true)
      expect(store.periodStarts.map((s) => s.date)).toEqual(['2026-10-10'])
    })

    it("for one budget, counts from that budget's own period", async () => {
      await store.startPeriod(month, foodBudget, '2026-11-10')
      expect(store.periodStartFloor(month, foodBudget)).toBe('2026-11-10')
      expect(store.periodStartFloor(month, null)).toBe('2026-11-01')
      await expect(store.startPeriod(month, foodBudget, '2026-11-05')).rejects.toThrow(
        'rewrite history',
      )
    })

    // Z1 fix, item 2: a start on a journey outside its dates reported success and did nothing.
    it('refuses a day no period holds, and writes nothing', async () => {
      const lisbon = (await tagsRepo.create({ kind: 'journey', name: 'Lisbon' })).id
      await detailsRepo.setJourney(lisbon, { start_date: '2026-12-01', end_date: '2026-12-10' })
      const journey = (
        await store.createPeriod('Lisbon', { kind: 'journey', journey_id: lisbon }, '2020-01-01')
      ).id
      const trip = (
        await store.createBudget(
          { name: 'Lisbon', ...NAME },
          food700({ period_id: journey }),
          '2026-10-01',
        )
      ).id
      await store.load()
      const d = (day: string) => formatShortDate(day, '2026-11-14')
      await expect(store.startPeriod(journey, trip, '2026-11-14')).rejects.toThrow(
        `No period of this budget holds ${d('2026-11-14')}.`,
      )
      await expect(store.startPeriod(journey, null, '2026-11-14', true)).rejects.toThrow(
        `No period of Lisbon holds ${d('2026-11-14')}.`,
      )
      // Before its start, a budget has no period either.
      await expect(store.startPeriod(month, foodBudget, '2026-09-10', true)).rejects.toThrow(
        `No period of this budget holds ${d('2026-09-10')}.`,
      )
      expect(store.periodStarts).toEqual([])
      expect(await repos.periods.listStarts()).toEqual([])
      // A day the journey holds is refused too: a one-off period is not restarted.
      await expect(store.startPeriod(journey, trip, '2026-12-05')).rejects.toThrow(
        'A one-off period has its own dates: change them in the period instead.',
      )
      expect(store.periodStarts).toEqual([])
      expect(await repos.periods.listStarts()).toEqual([])
      // A day a recurring budget's period holds is taken.
      await store.startPeriod(month, foodBudget, '2026-11-14')
      expect(store.periodStarts.map((s) => s.date)).toEqual(['2026-11-14'])
    })
  })

  it('archives a named period only once no budget uses it', async () => {
    await expect(store.archivePeriod(month, true)).rejects.toThrow('It is used by Food.')
    expect(store.periods[0]?.archived_at_utc).toBeNull()

    await store.archive(foodBudget, 'drop_current', shownOf(foodBudget))
    await store.archivePeriod(month, true)
    expect(store.periods[0]?.archived_at_utc).not.toBeNull()
  })

  /** Moves the device's date to `day` (noon) as the page shown again would. */
  async function dayIs(day: string): Promise<void> {
    const [y, m, d] = day.split('-').map(Number)
    vi.setSystemTime(new Date(y!, m! - 1, d!, 12, 0, 0))
    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()
  }

  describe('archive and unarchive count from the period holding today (§7, §10.5)', () => {
    it('refuses to drop or stop at the end of a past period', async () => {
      // October is not this budget's first period, so only the rule below refuses it.
      const old = (await store.createBudget({ name: 'Old', ...NAME }, food700(), '2026-09-01')).id
      store.shownDate = '2026-10-15'
      await nextTick()
      const october = shownOf(old)
      expect(october).toMatchObject({ start: '2026-10-01', end: '2026-10-31' })
      for (const choice of ['drop_current', 'stop_next'] as const) {
        await expect(store.archive(old, choice, october)).rejects.toThrow(
          'the period that holds today',
        )
      }
      expect(await versionsOf(old)).toEqual([['2026-09-01', EUR(700)]])
      expect(store.view(old)?.budget.archived_at_utc).toBeNull()
      // Stopping today needs no period on screen: it is always today.
      await store.archive(old, 'stop_today', october)
      expect(await versionsOf(old)).toEqual([
        ['2026-09-01', EUR(700)],
        ['2026-11-15', null],
      ])
    })

    it('refuses to unarchive from a past period, and offers the one holding today', async () => {
      await store.archive(foodBudget, 'drop_current', shownOf(foodBudget))
      store.shownDate = '2026-10-15'
      await nextTick()
      const october = store.view(foodBudget)!.shown!.period
      for (const choice of ['current_start', 'next_start'] as const) {
        await expect(store.unarchive(foodBudget, choice, october)).rejects.toThrow(
          'the period that holds today',
        )
      }
      expect(store.periodIfUnarchived(foodBudget)).toMatchObject({
        start: '2026-11-01',
        end: '2026-11-30',
      })
    })

    // Z1 fix, item 1: a budget no period of which holds today could not be archived at all.
    it('archives a budget that counts nothing today from today on, and unarchives it from today', async () => {
      const range = (
        await store.createPeriod(
          'September trip',
          { kind: 'range', start: '2026-09-14', end: '2026-09-30' },
          '2020-01-01',
        )
      ).id
      const finished = (
        await store.createBudget(
          { name: 'September trip', ...NAME },
          food700({ period_id: range }),
          '2026-09-14',
        )
      ).id
      const lisbon = (await tagsRepo.create({ kind: 'journey', name: 'Lisbon' })).id
      await detailsRepo.setJourney(lisbon, { start_date: '2026-12-01', end_date: '2026-12-10' })
      const journey = (
        await store.createPeriod('Lisbon', { kind: 'journey', journey_id: lisbon }, '2020-01-01')
      ).id
      const upcoming = (
        await store.createBudget(
          { name: 'Lisbon', ...NAME },
          food700({ period_id: journey }),
          '2026-10-01',
        )
      ).id
      await store.load()
      const past = store.periodsOf(finished, '2026-01-01', '2026-12-31')
      expect(past).toMatchObject([{ start: '2026-09-14', end: '2026-09-30' }])
      expect(store.periodsOf(upcoming, '2026-12-05', '2026-12-05')).toHaveLength(1)

      for (const id of [finished, upcoming]) {
        expect(store.periodsOf(id, '2026-11-14', '2026-11-14')).toEqual([])
        await expect(store.archive(id, 'stop_today', null)).resolves.toMatchObject({ budgetId: id })
        expect(store.view(id)?.budget.archived_at_utc).not.toBeNull()
        // It counts nothing from today on: the journey not started yet never counts.
        expect(store.periodsOf(id, '2026-11-14', '2027-12-31')).toEqual([])
      }
      // What the finished one counted stays.
      expect(store.periodsOf(finished, '2026-01-01', '2026-12-31')).toEqual(past)
      expect(await versionsOf(finished)).toEqual([
        ['2026-09-14', EUR(700)],
        ['2026-11-15', null],
      ])

      // Unarchive, from today, brings back what was there.
      await store.unarchive(finished, 'today', null)
      expect(await versionsOf(finished)).toEqual([['2026-09-14', EUR(700)]])
      expect(store.view(finished)?.budget.archived_at_utc).toBeNull()
      await store.unarchive(upcoming, 'today', null)
      expect(store.periodsOf(upcoming, '2026-12-05', '2026-12-05')).toHaveLength(1)
    })
  })

  // Z1 fix, item 7: Archive and Unarchive had no Undo.
  describe('an archive or an unarchive can be undone exactly', () => {
    /** The budget as stored: its archive and hide stamps, and its versions with their markers. */
    async function stored(id: ShortId) {
      const b = (await repos.budgets.findById(id))!
      return {
        archived: b.archived_at_utc?.getTime() ?? null,
        hidden: b.hidden_at_utc?.getTime() ?? null,
        versions: (await repos.budgets.listVersions())
          .filter((v) => v.budget_id === id)
          .map((v) => [v.from, v.settings, v.follows]),
      }
    }
    /** A minute on: a stamp written again would differ from the one put back. */
    const later = () => vi.setSystemTime(Date.now() + 60_000)

    it.each(['drop_current', 'stop_today', 'stop_next'] as const)(
      'undoes archiving with %s',
      async (choice) => {
        const before = await stored(foodBudget)
        const undo = await store.archive(foodBudget, choice, shownOf(foodBudget))
        expect(await stored(foodBudget)).not.toEqual(before)
        later()
        await store.undoArchive(undo)
        expect(await stored(foodBudget)).toEqual(before)
        expect(shownOf(foodBudget)).toMatchObject({ start: '2026-11-01', end: '2026-11-30' })
      },
    )

    it.each(['current_start', 'today', 'next_start'] as const)(
      'undoes unarchiving with %s: archived on its day and hidden again',
      async (choice) => {
        await store.archive(foodBudget, 'drop_current', shownOf(foodBudget))
        later()
        await store.hide(foodBudget)
        const before = await stored(foodBudget)
        later()
        const undo = await store.unarchive(foodBudget, choice, store.periodIfUnarchived(foodBudget))
        expect(store.view(foodBudget)?.budget.archived_at_utc).toBeNull()
        later()
        await store.undoArchive(undo)
        expect(await stored(foodBudget)).toEqual(before)
        expect(store.view(foodBudget)?.shown).toBeNull()
      },
    )

    it('undoes archiving a budget that does not count today', async () => {
      const range = (
        await store.createPeriod(
          'September trip',
          { kind: 'range', start: '2026-09-14', end: '2026-09-30' },
          '2020-01-01',
        )
      ).id
      const trip = (
        await store.createBudget(
          { name: 'September trip', ...NAME },
          food700({ period_id: range }),
          '2026-09-14',
        )
      ).id
      const before = await stored(trip)
      const undo = await store.archive(trip, 'stop_today', null)
      later()
      await store.undoArchive(undo)
      expect(await stored(trip)).toEqual(before)
    })

    it('refuses once the budget changed since, and changes nothing', async () => {
      const undo = await store.archive(foodBudget, 'stop_next', shownOf(foodBudget))
      await store.changeSettings(
        foodBudget,
        (s) => ({ ...s, limit: EUR(800) }),
        'from_this',
        shownOf(foodBudget),
      )
      const edited = await stored(foodBudget)
      await expect(store.undoArchive(undo)).rejects.toThrow('changed since')
      expect(await stored(foodBudget)).toEqual(edited)
    })
  })

  it('a transaction on a journey with no typed dates gives its budget a period', async () => {
    const lisbon = (await tagsRepo.create({ kind: 'journey', name: 'Lisbon' })).id
    const trip = (
      await store.createPeriod('Lisbon', { kind: 'journey', journey_id: lisbon }, '2020-01-01')
    ).id
    const budget = (
      await store.createBudget(
        { name: 'Lisbon 2026', ...NAME },
        food700({ rule: tagRule(lisbon), period_id: trip }),
        '2026-10-01',
      )
    ).id
    store.shownDate = '2026-11-10'
    await nextTick()
    expect(store.view(budget)?.shown).toBeNull() // no dates yet: no period

    await useTransactionsStore().create({
      ...expense(EUR(40), food, '2026-11-10'),
      journey_id: lisbon,
    })
    await vi.waitFor(() =>
      expect(store.view(budget)?.shown?.period).toMatchObject({
        start: '2026-11-10',
        end: '2026-11-10',
      }),
    )
    expect(store.view(budget)?.shown?.spent.value).toBe(40)
  })

  describe('setStart', () => {
    it('moves the start earlier: earlier periods get the first settings', async () => {
      await store.changeSettings(
        foodBudget,
        (s) => ({ ...s, limit: EUR(800) }),
        'from_this',
        shownOf(foodBudget),
      )
      await store.setStart(foodBudget, '2026-09-01')
      expect(await versionsOf(foodBudget)).toEqual([
        ['2026-09-01', EUR(700)],
        ['2026-11-01', EUR(800)],
      ])
      store.shownDate = '2026-09-15'
      await nextTick()
      expect(store.view(foodBudget)?.shown?.period.start).toBe('2026-09-01')
      expect(store.view(foodBudget)?.shown?.settings.limit).toEqual(EUR(700))
    })

    it('refuses a later start, which would delete history', async () => {
      await expect(store.setStart(foodBudget, '2026-10-02')).rejects.toThrow(
        "A budget's start can only move earlier",
      )
      expect(await versionsOf(foodBudget)).toEqual([['2026-10-01', EUR(700)]])
    })

    // Task 7 review, Important 1: stored, a budget's first place moves with its start (call 36),
    // so the store reads the page orders again too; a later rearrangement keeps that place.
    // Moved before the period that held the old start, it goes there only when asked (all
    // history, call 51; the default stops at that period: "a start moved earlier keeps…").
    it('a place on the old start moves with it (all history), and the store holds the page orders stored', async () => {
      const personal = (
        await store.createGroup({ name: 'Personal', icon: primeIcon('user'), colour: '#8b5cf6' })
      ).id
      const order = (ids: string[]): Arrangement => ({
        groups: [group(personal, 'shared', { kind: 'shared' }, ids)],
        ungrouped: [],
      })
      await repos.groups.replaceArrangements([{ from: '2026-10-01', value: order([foodBudget]) }])
      await store.load()
      // A new budget placed from the period holding today: stored from its start, today.
      const max = (await store.createBudget({ name: 'Max', ...NAME }, food700(), '2026-11-14')).id
      const nov = store.namedPeriodAt(month, '2026-11-14')!
      await store.arrange(() => order([foodBudget, max]), 'from_this', nov, month)
      const orders = (list: readonly ArrangementVersion[]) =>
        list.map((a) => [a.from, a.arrangement.groups[0]!.budget_ids])
      expect(orders(store.arrangements)).toEqual([
        ['2026-10-01', [foodBudget]],
        ['2026-11-14', [foodBudget, max]],
      ])

      await store.setStart(max, '2026-10-01', 'all_history')
      const stored = await repos.groups.listArrangements()
      expect(orders(stored)).toEqual([['2026-10-01', [foodBudget, max]]])
      expect(orders(store.arrangements)).toEqual(orders(stored))

      // Max before Food from December: October and November keep Max where it was stored.
      await store.arrange(() => order([max, foodBudget]), 'from_next', nov, month)
      expect(orders(await repos.groups.listArrangements())).toEqual([
        ['2026-10-01', [foodBudget, max]],
        ['2026-12-01', [max, foodBudget]],
      ])
    })
  })

  // Final review I1 (budgets design §2, anti-goal): a start moved earlier counts the budget's
  // own money back, but its place in a group goes back only to the start of the period that
  // held its old start; placing it there for the earlier periods too is asked ("all history").
  describe("a start moved earlier keeps other budgets' closed periods (final review I1)", () => {
    let top: ShortId
    let groceries: ShortId
    /** Food's October, a closed period (the date shown is in it). */
    const october = () => store.view(foodBudget)!.shown!.spent.value
    /** The page orders stored, as [from, [group, how many budgets in it]…]. */
    async function storedOrders() {
      return (await repos.groups.listArrangements()).map((v) => [
        v.from,
        v.arrangement.groups.map((g) => [
          g.group_id === top ? 'Top' : 'Below',
          g.budget_ids.length,
        ]),
      ])
    }

    beforeEach(async () => {
      await transactionsRepo.create(expense(EUR(10), food, '2026-10-10'))
      const icon = primeIcon('home')
      top = (await store.createGroup({ name: 'Top', icon, colour: '#000000' })).id
      const below = (await store.createGroup({ name: 'Below', icon, colour: '#000000' })).id
      await store.load()
      // Food in Below for all its history; Top above it keeps out every group below.
      await store.arrange(
        () => ({
          groups: [
            group(top, 'shared', { kind: 'keep_out_all' }, []),
            group(below, 'shared', { kind: 'shared' }, [foodBudget]),
          ],
          ungrouped: [],
        }),
        'all_history',
        shownOf(foodBudget),
      )
      // A new budget today, put in Top as the budget form does: from the period holding today.
      groceries = (
        await store.createBudget({ name: 'Groceries', ...NAME }, food700(), '2026-11-14')
      ).id
      await store.arrange(
        (a) => ({
          ...a,
          groups: a.groups.map((g) => (g.group_id === top ? { ...g, budget_ids: [groceries] } : g)),
        }),
        'from_this',
        store.namedPeriodAt(month, '2026-11-14')!,
        month,
      )
      store.shownDate = '2026-10-15'
      await nextTick()
    })

    it('from this period on (the default): placed only from the period that held its old start', async () => {
      expect(october()).toBe(10)
      await store.setStart(groceries, '2026-09-01')
      await nextTick()
      expect(october()).toBe(10)
      expect(await storedOrders()).toEqual([
        [
          '2026-10-01',
          [
            ['Top', 0],
            ['Below', 1],
          ],
        ],
        [
          '2026-11-01',
          [
            ['Top', 1],
            ['Below', 1],
          ],
        ],
      ])
      expect((await versionsOf(groceries))[0]![0]).toBe('2026-09-01')
      // The store holds the page orders as stored (read again after the move).
      expect(store.arrangements.map((a) => a.from)).toEqual(['2026-10-01', '2026-11-01'])
    })

    it('all history (asked): placed from its new start, so it keeps the closed period out', async () => {
      expect(october()).toBe(10)
      await store.setStart(groceries, '2026-09-01', 'all_history')
      await nextTick()
      expect(october()).toBe(0)
      // The groups were first arranged from 1 Oct, so September lists no group at all.
      expect(await storedOrders()).toEqual([
        [
          '2026-10-01',
          [
            ['Top', 1],
            ['Below', 1],
          ],
        ],
      ])
    })

    it('asks about the periods before the one that held the old start, for a budget in a group then', async () => {
      expect(store.placeKeptOnStartMove(groceries, '2026-09-01')?.start).toBe('2026-11-01')
      expect(store.placeKeptOnStartMove(groceries, '2026-11-01')).toBeNull()
      expect(store.placeKeptOnStartMove(foodBudget, '2026-09-01')?.start).toBe('2026-10-01')
      const loose = (await store.createBudget({ name: 'Loose', ...NAME }, food700(), '2026-11-14'))
        .id
      expect(store.placeKeptOnStartMove(loose, '2026-09-01')).toBeNull()
    })

    // The coordinator's refined ruling: never back before the start of the period holding
    // today, the floor a new budget gets (step 1 P1). A budget made in a period now closed keeps
    // its place from its old start.
    /** Food in Below from 1 Aug with 10 EUR on 10 Sep; Early made 14 Sep, put in Top as the form did then. */
    async function madeInSeptember() {
      await store.setStart(foodBudget, '2026-08-01')
      await useTransactionsStore().create(expense(EUR(10), food, '2026-09-10'))
      const below = store.groups.find((g) => g.name === 'Below')!.id
      await store.arrange(
        () => ({
          groups: [
            group(top, 'shared', { kind: 'keep_out_all' }, []),
            group(below, 'shared', { kind: 'shared' }, [foodBudget]),
          ],
          ungrouped: [],
        }),
        'all_history',
        shownOf(foodBudget),
      )
      const september = store.namedPeriodAt(month, '2026-09-14')!
      const early = (await store.createBudget({ name: 'Early', ...NAME }, food700(), '2026-09-14'))
        .id
      await store.arrange(
        (a) => ({
          ...a,
          groups: a.groups.map((g) => (g.group_id === top ? { ...g, budget_ids: [early] } : g)),
        }),
        'from_this',
        september,
        month,
      )
      store.shownDate = '2026-09-15'
      await vi.waitFor(() => expect(store.transactions).toHaveLength(2))
      await nextTick()
      expect(store.arrangement.groups[0]!.budget_ids).toEqual([early]) // in Top in September
      return early
    }
    const foodSeptember = () => store.view(foodBudget)!.shown!.spent.value

    it('made in a period now closed: its place stays from its old start, nothing below loses money', async () => {
      const early = await madeInSeptember()
      expect(foodSeptember()).toBe(10)
      // Its start moved to 5 Sep, today in November: asked about the days before 14 Sep; by
      // default its place stays from 14 Sep, and nothing below changes.
      expect(store.placeKeptOnStartMove(early, '2026-09-05')?.start).toBe('2026-09-14')
      await store.setStart(early, '2026-09-05')
      await nextTick()
      expect(foodSeptember()).toBe(10)
      expect((await versionsOf(early))[0]![0]).toBe('2026-09-05')
      const inTop = (await repos.groups.listArrangements())
        .filter((v) => v.arrangement.groups.some((g) => g.budget_ids.includes(early)))
        .map((v) => v.from)
      expect(inTop[0]).toBe('2026-09-14')
    })

    it('made in a period now closed: placed from its new start only when asked (all history)', async () => {
      const early = await madeInSeptember()
      await store.setStart(early, '2026-09-05', 'all_history')
      await nextTick()
      expect(foodSeptember()).toBe(0)
    })
  })

  // A1's table (stories-build part 2, BUDGET-05.9): a save that would change a closed period of
  // any budget asks "rewrite history" first. The store works out what it would change
  // (`pastChangeOf`), as the write itself would. Today 14 Nov 2026; "Weekly food" (calendar weeks,
  // group Below) counts a 10.00 € food expense on 4 Nov in its closed week 2–8 Nov; group Top
  // above keeps what its budgets count out of every group below.
  describe('BUDGET-05.9 what a save would change in closed periods', () => {
    let week: ShortId
    let top: ShortId
    let below: ShortId
    let weekly: ShortId
    const nov = () => store.namedPeriodAt(month, '2026-11-14')!
    const nameOf = (id: ShortId) => store.budgets.find((b) => b.id === id)?.name ?? id

    /** The closed periods listed, as [budget, period start, total before, total after]. */
    const listed = (impacts: readonly BudgetImpact[]) =>
      impacts.flatMap((i) =>
        i.periods.map((p) => [nameOf(i.budget_id), p.period.start, p.before.value, p.after.value]),
      )

    /** Every budget's closed periods as the pages show them: [budget, start, by the end, result]. */
    const closed = () =>
      store.budgets.flatMap((b) =>
        (store.view(b.id)?.history ?? []).map(
          (p) => [b.name, p.period.start, p.by_end.value, p.ledger.result] as const,
        ),
      )

    /**
     * Lists what `edit` would change, writes it with `write`, and checks the list against what
     * the write changed in the closed periods the pages show (the simulation is the write),
     * leaving out the budgets named in `own`. Returns the list.
     */
    async function listedThenWritten(
      edit: BudgetEdit | BudgetEdit[] | (() => BudgetImpact[]),
      write: () => Promise<unknown>,
      own: readonly string[] = [],
    ) {
      const impacts = typeof edit === 'function' ? edit() : store.pastChangeOf(edit)
      const before = closed()
      await write()
      await nextTick()
      const after = closed()
      const changed = before
        .filter(([name, start, total, result]) => {
          const now = after.find((a) => a[0] === name && a[1] === start)
          return now === undefined || now[2] !== total || Math.abs(now[3] - result) > 1e-9
        })
        .filter(([name]) => !own.includes(name))
        .map(([name, start]) => `${name} ${start}`)
      const said = impacts.flatMap((i) =>
        i.periods.map((p) => `${nameOf(i.budget_id)} ${p.period.start}`),
      )
      expect(said.sort()).toEqual(changed.sort())
      return impacts
    }

    /** A budget counting food, monthly from `start`, put in Top from `from` as the budget form does. */
    async function inTop(name: string, start: string, from: PeriodRange = nov()) {
      const id = (await store.createBudget({ name, ...NAME }, food700(), start)).id
      await store.arrange((a) => placeInGroup(a, id, top), 'from_this', from, month)
      return id
    }

    beforeEach(async () => {
      week = (await store.createPeriod('Calendar week', CALENDAR_WEEK, '2020-01-01')).id
      const icon = primeIcon('home')
      top = (await store.createGroup({ name: 'Top', icon, colour: '#000000' })).id
      below = (await store.createGroup({ name: 'Below', icon, colour: '#000000' })).id
      weekly = (
        await store.createBudget(
          { name: 'Weekly food', ...NAME },
          food700({ period_id: week }),
          '2026-10-05',
        )
      ).id
      await transactionsRepo.create(expense(EUR(10), food, '2026-11-04'))
      await store.load()
      await store.arrange(
        () => ({
          groups: [
            group(top, 'shared', { kind: 'keep_out_all' }, []),
            group(below, 'shared', { kind: 'shared' }, [weekly]),
          ],
          ungrouped: [],
        }),
        'all_history',
        shownOf(weekly),
      )
    })

    it('BUDGET-05.9 a start moved earlier within its current period lists the closed week it keeps money out of (row 2)', async () => {
      const groceries = await inTop('Groceries', '2026-11-10')
      const impacts = await listedThenWritten(
        { kind: 'start', id: groceries, from: '2026-11-01', scope: 'from_this' },
        () => store.setStart(groceries, '2026-11-01'),
      )
      expect(listed(impacts)).toEqual([['Weekly food', '2026-11-02', 10, 0]])
      expect(impacts[0]!.periods[0]!.period.end).toBe('2026-11-08')
    })

    // Review D1: in a group that counts once, a budget above takes its sibling's rows. The
    // repository keeps each budget's place number; worked out from the page orders as read, the
    // sibling's number before the moved budget's old start tied with it, and the random ids
    // decided which came first. Both id orders, and both ways of getting there.
    describe.each([
      ['sorts first', 'a0000000000a'],
      ['sorts last', 'z0000000000z'],
    ])(
      "BUDGET-05.9 a start moved earlier in a group that counts once (Groceries' id %s)",
      (_, groceriesId) => {
        const groceries = groceriesId as ShortId
        const sibling = 'm0000000000m' as ShortId

        /** Groceries, monthly from 10 Nov, and Weekly food, under the ids chosen. */
        async function withIds() {
          const made = (
            await store.createBudget({ name: 'Groceries', ...NAME }, food700(), '2026-11-10')
          ).id
          await db.run('UPDATE budgets SET id = ? WHERE id = ?', [groceries, made])
          await db.run('UPDATE budgets SET id = ? WHERE id = ?', [sibling, weekly])
          weekly = sibling
          await store.load()
        }
        const once = (ids: ShortId[]): Arrangement => ({
          groups: [
            group(top, 'shared', { kind: 'keep_out_all' }, []),
            group(below, 'once', { kind: 'shared' }, ids),
          ],
          ungrouped: [],
        })

        it('BUDGET-05.9 placed above its sibling for all history: lists the closed week, as the write changes it', async () => {
          await withIds()
          await store.arrange(() => once([groceries, sibling]), 'all_history', nov(), month)
          const impacts = await listedThenWritten(
            { kind: 'start', id: groceries, from: '2026-11-01', scope: 'from_this' },
            () => store.setStart(groceries, '2026-11-01'),
            ['Groceries'],
          )
          expect(listed(impacts)).toEqual([['Weekly food', '2026-11-02', 10, 0]])
        })

        it('BUDGET-05.9 put above its sibling by a reorder from this period on: lists the closed week, as the write changes it', async () => {
          await withIds()
          await store.arrange(() => once([sibling]), 'all_history', nov(), month)
          await store.arrange(() => once([groceries, sibling]), 'from_this', nov(), month)
          const impacts = await listedThenWritten(
            { kind: 'start', id: groceries, from: '2026-11-01', scope: 'from_this' },
            () => store.setStart(groceries, '2026-11-01'),
            ['Groceries'],
          )
          expect(listed(impacts)).toEqual([['Weekly food', '2026-11-02', 10, 0]])
        })
      },
    )

    it('BUDGET-05.9 a start moved earlier that changes no closed period below lists nothing (row 3)', async () => {
      const groceries = await inTop('Groceries', '2026-11-10')
      // The expense moves into the running week 9–15 Nov, which Groceries keeps out already.
      const t = store.transactions[0]!
      await useTransactionsStore().update(t.id, {
        transaction_at: localMoment('2026-11-11T09:00:00.000+01:00', 'Europe/Berlin'),
      })
      await vi.waitFor(() => expect(store.transactions[0]!.transaction_at.local).toContain('11-11'))
      const impacts = await listedThenWritten(
        { kind: 'start', id: groceries, from: '2026-11-01', scope: 'from_this' },
        () => store.setStart(groceries, '2026-11-01'),
      )
      expect(impacts).toEqual([])
    })

    it('BUDGET-05.9 a new budget in a group starting within its current period lists the closed week (row 4)', async () => {
      const edit: BudgetEdit = {
        kind: 'new',
        settings: food700(),
        start: '2026-11-01',
        group_id: top,
        scope: 'from_this',
        from: nov(),
        period_id: month,
      }
      const impacts = await listedThenWritten(edit, () => inTop('Groceries', '2026-11-01'))
      expect(listed(impacts)).toEqual([['Weekly food', '2026-11-02', 10, 0]])
    })

    it('BUDGET-05.9 a new budget whose start reaches nothing closed lists nothing (row 5)', async () => {
      const edit: BudgetEdit = {
        kind: 'new',
        settings: food700(),
        start: '2026-11-14',
        group_id: top,
        scope: 'from_this',
        from: nov(),
        period_id: month,
      }
      const impacts = await listedThenWritten(edit, () => inTop('Groceries', '2026-11-14'))
      expect(impacts).toEqual([])
      // Ungrouped, an earlier start keeps nothing out either.
      expect(store.pastChangeOf({ ...edit, start: '2026-11-01', group_id: null })).toEqual([])
    })

    it('BUDGET-05.9 a change from the next period on lists nothing (row 6)', async () => {
      const groceries = await inTop('Groceries', '2026-10-01')
      const later: BudgetEdit[] = [
        {
          kind: 'new',
          settings: food700(),
          start: '2026-10-01',
          group_id: top,
          scope: 'from_next',
          from: nov(),
          period_id: month,
        },
        {
          kind: 'arrange',
          change: (a) => placeInGroup(a, groceries, below),
          scope: 'from_next',
          period: nov(),
          period_id: month,
        },
        {
          kind: 'settings',
          id: groceries,
          patch: { rule: tagRule(furniture) },
          scope: 'from_next',
          period: nov(),
        },
      ]
      for (const edit of later) expect(store.pastChangeOf(edit)).toEqual([])
      // The same from this period on would change the closed week: the list is not empty for nothing.
      expect(
        listed(
          store.pastChangeOf({
            kind: 'settings',
            id: groceries,
            patch: { rule: tagRule(furniture) },
            scope: 'from_this',
            period: nov(),
          }),
        ),
      ).toEqual([['Weekly food', '2026-11-02', 0, 10]])
    })

    it('BUDGET-05.9 a start moved earlier in a list of edits works on the edits before it, not on stored data (MTKR-189)', async () => {
      const groceries = await inTop('Groceries', '2026-11-10')
      const start = {
        kind: 'start',
        id: groceries,
        from: '2026-11-01',
        scope: 'from_this',
      } as const
      // Taken out of Top first: its place moved back to 1 Nov is then no place in Top, so no
      // closed week of Weekly food loses money to it. Stored data still says Top.
      const leaveTop: BudgetEdit = {
        kind: 'arrange',
        change: (a) => ({
          groups: a.groups.map((g) => ({
            ...g,
            budget_ids: g.budget_ids.filter((id) => id !== groceries),
          })),
          ungrouped: [...a.ungrouped, groceries],
        }),
        scope: 'from_this',
        period: nov(),
        period_id: month,
      }
      expect(store.pastChangeOf(leaveTop)).toEqual([])
      expect(store.pastChangeOf([leaveTop, start])).toEqual([])
      // Alone, the start does keep money out of the closed week: the list is not empty for nothing.
      expect(listed(store.pastChangeOf(start))).toEqual([['Weekly food', '2026-11-02', 10, 0]])
    })

    it('BUDGET-05.9 asking again with nothing written works the unchanged budgets out once, with the same answers (MTKR-187)', async () => {
      const groceries = await inTop('Groceries', '2026-11-10')
      const ask = (from: string) =>
        store.pastChangeOf({ kind: 'start', id: groceries, from, scope: 'from_this' })
      const passes = () => enginePasses.count
      const first = passes()
      const answer = ask('2026-11-01')
      const afterFirst = passes()
      expect(afterFirst - first).toBe(2) // the unchanged budgets once, the edited ones once
      const again = ask('2026-11-01')
      expect(passes() - afterFirst).toBe(1) // the unchanged ones are not worked out again
      expect(again).toEqual(answer)
      expect(listed(answer)).toEqual([['Weekly food', '2026-11-02', 10, 0]])
      // A write makes new lists: the next question works the unchanged budgets out again.
      await store.setStart(groceries, '2026-11-01')
      await nextTick()
      const written = passes()
      ask('2026-10-26')
      expect(passes() - written).toBe(2)
    })

    it("BUDGET-05.9 an ungrouped budget's start moved earlier lists nothing: its own periods do not count (row 11)", async () => {
      // Loose: weekly, ungrouped, carrying its leftover; it starts on Wednesday 28 Oct, so its
      // first week is cut short and closed, and the next closed week takes what it carries.
      const carried = food700({
        period_id: week,
        carry_over: { leftover: OWN, overspend: OWN, expiry: { kind: 'never' } },
      })
      const loose = (await store.createBudget({ name: 'Loose', ...NAME }, carried, '2026-10-28')).id
      await useTransactionsStore().create(expense(EUR(5), food, '2026-10-27'))
      await vi.waitFor(() => expect(store.transactions).toHaveLength(2))
      const before = closed().filter(([name]) => name === 'Loose')
      const impacts = await listedThenWritten(
        { kind: 'start', id: loose, from: '2026-10-21', scope: 'from_this' },
        () => store.setStart(loose, '2026-10-21'),
        ['Loose'],
      )
      expect(impacts).toEqual([])
      // Its own closed weeks did change: the week its old start cut, and the next one's result.
      const after = closed().filter(([name]) => name === 'Loose')
      expect(after.find(([, start]) => start === '2026-10-26')?.[2]).toBe(5)
      const nextWeek = (rows: typeof after) => rows.find(([, start]) => start === '2026-11-02')![3]
      expect(nextWeek(after)).not.toBe(nextWeek(before))
    })

    it('BUDGET-05.9 a group switch lists the closed week below it, and lists nothing when no budget is below the group (row 9)', async () => {
      await inTop('Groceries', '2026-10-01') // keeps the 10.00 € out of Weekly food
      const switchBelow = (group: ShortId, below: GroupBelow) => (a: Arrangement) => ({
        ...a,
        groups: a.groups.map((g) => (g.group_id === group ? { ...g, below } : g)),
      })
      const ask = (change: (a: Arrangement) => Arrangement) =>
        store.pastChangeOf({
          kind: 'arrange',
          change,
          scope: 'all_history',
          period: nov(),
          period_id: month,
        })
      // The lowest group keeps money out of nothing: no budget is below it.
      const lowest = switchBelow(below, { kind: 'keep_out_all' })
      expect(ask(lowest)).toEqual([])
      await listedThenWritten(
        () => ask(lowest),
        () => store.arrange(lowest, 'all_history', nov(), month),
      )
      // The group above stops keeping money out of the week below it: that one is listed.
      const impacts = await listedThenWritten(
        () => ask(switchBelow(top, { kind: 'shared' })),
        () => store.arrange(switchBelow(top, { kind: 'shared' }), 'all_history', nov(), month),
      )
      expect(listed(impacts)).toEqual([['Weekly food', '2026-11-02', 0, 10]])
    })

    it('BUDGET-05.9 a closed period whose total stays lists its result when what it carries in changes (row 12)', async () => {
      await store.changeSettings(
        weekly,
        (s) => ({ ...s, carry_over: { leftover: OWN, overspend: OWN, expiry: { kind: 'never' } } }),
        'all_history',
        shownOf(weekly),
      )
      await useTransactionsStore().create(expense(EUR(10), food, '2026-10-28'))
      await vi.waitFor(() => expect(store.transactions).toHaveLength(2))
      // Groceries counts from 1 Oct, but sits in Top only from November (as the form placed it).
      const groceries = await inTop('Groceries', '2026-10-01')
      const october = store.namedPeriodAt(month, '2026-10-15')!
      const impacts = await listedThenWritten(
        {
          kind: 'arrange',
          change: (a) => placeInGroup(a, groceries, top),
          scope: 'from_this',
          period: october,
          period_id: month,
        },
        () => store.arrange((a) => placeInGroup(a, groceries, top), 'from_this', october, month),
      )
      // Food, ungrouped (one last group below), loses October's expense too. (Budgets made in
      // one millisecond come in no fixed order.)
      expect(listed(impacts).sort()).toEqual([
        ['Food', '2026-10-01', 10, 0],
        ['Weekly food', '2026-10-26', 10, 0],
        ['Weekly food', '2026-11-02', 0, 0],
      ])
      // 2–8 Nov counted nothing before and after (Groceries kept its 10.00 € out), but takes 10.00 € more.
      const weeks = impacts.find((i) => i.budget_id === weekly)!.periods
      const result = weeks[0]!.result!
      expect(result.after - result.before).toBeCloseTo(10)
      expect('result' in weeks[1]!).toBe(false)
    })

    it('BUDGET-05.9 working out a change writes nothing (row 13)', async () => {
      const groceries = await inTop('Groceries', '2026-11-10')
      const stored = async () => [
        await repos.budgets.listVersions(),
        await repos.groups.listArrangements(),
        await repos.budgets.list(),
      ]
      const was = await stored()
      expect(
        store.pastChangeOf({
          kind: 'start',
          id: groceries,
          from: '2026-11-01',
          scope: 'from_this',
        }),
      ).not.toEqual([])
      store.pastChangeOf({
        kind: 'new',
        settings: food700(),
        start: '2026-11-01',
        group_id: top,
        scope: 'from_this',
        from: nov(),
        period_id: month,
      })
      expect(await stored()).toEqual(was)
      expect(store.budgets.map((b) => b.name)).not.toContain('')
    })

    it('BUDGET-05.9 archiving with "drop this period" lists the closed week below it gives back (row 14)', async () => {
      const groceries = await inTop('Groceries', '2026-10-01')
      expect(store.view(weekly)!.history[0]!.by_end.value).toBe(0) // kept out by Groceries
      const impacts = await listedThenWritten(
        { kind: 'archive', id: groceries, choice: 'drop_current', shown: shownOf(groceries) },
        () => store.archive(groceries, 'drop_current', shownOf(groceries)),
      )
      expect(listed(impacts)).toEqual([['Weekly food', '2026-11-02', 0, 10]])
    })

    it('BUDGET-05.9 archiving that stops today or at the next period lists nothing (row 15)', async () => {
      const groceries = await inTop('Groceries', '2026-10-01')
      const shown = shownOf(groceries)
      expect(
        store.pastChangeOf({ kind: 'archive', id: groceries, choice: 'stop_today', shown }),
      ).toEqual([])
      expect(
        store.pastChangeOf({ kind: 'archive', id: groceries, choice: 'stop_next', shown }),
      ).toEqual([])
      await listedThenWritten({ kind: 'archive', id: groceries, choice: 'stop_today', shown }, () =>
        store.archive(groceries, 'stop_today', shown),
      )
    })

    it('BUDGET-05.9 a settings change lists what the write then changes (parity)', async () => {
      const groceries = await inTop('Groceries', '2026-10-01')
      const patch = { rule: tagRule(furniture) }
      const impacts = await listedThenWritten(
        { kind: 'settings', id: groceries, patch, scope: 'from_this', period: nov() },
        () => store.saveSettings(groceries, patch, 'from_this', nov()),
      )
      expect(listed(impacts)).toEqual([['Weekly food', '2026-11-02', 0, 10]])
    })

    it("BUDGET-05.9 a named period's change lists what the write then changes (parity)", async () => {
      await useTransactionsStore().create(expense(EUR(10), food, '2026-10-20'))
      await vi.waitFor(() => expect(store.transactions).toHaveLength(2))
      const october = store.namedPeriodAt(month, '2026-10-15')!
      const tenth = (d: PeriodDefinition): PeriodDefinition =>
        ({ ...d, day: 10 }) as PeriodDefinition
      const impacts = await listedThenWritten(
        { kind: 'period', id: month, change: tenth, scope: 'from_this', shown: october },
        () => store.changePeriod(month, tenth, 'from_this', october),
      )
      expect(listed(impacts)).toEqual([['Food', '2026-10-01', 10, 0]])
    })

    // Review M3: two-month periods from October make the closed October part of the running
    // 1 Oct – 30 Nov, which counts its 10.00 € and 4 Nov's 10.00 €.
    it('BUDGET-05.9 a definition change that makes a closed period part of the running one names that period and its total (parity)', async () => {
      await useTransactionsStore().create(expense(EUR(10), food, '2026-10-20'))
      await vi.waitFor(() => expect(store.transactions).toHaveLength(2))
      const october = store.namedPeriodAt(month, '2026-10-15')!
      const twoMonths = (d: PeriodDefinition): PeriodDefinition =>
        ({ ...d, every: 2, anchor: '2026-10' }) as PeriodDefinition
      const impacts = await listedThenWritten(
        { kind: 'period', id: month, change: twoMonths, scope: 'from_this', shown: october },
        () => store.changePeriod(month, twoMonths, 'from_this', october),
      )
      const [change] = impacts.find((i) => i.budget_id === foodBudget)!.periods
      expect([change!.period.start, change!.before.value, change!.after.value]).toEqual([
        '2026-10-01',
        10,
        20,
      ])
      expect(change!.open).toMatchObject({ start: '2026-10-01', end: '2026-11-30' })
    })

    it("BUDGET-05.9 the form's settings and group in one save list what the two writes change (parity)", async () => {
      const groceries = await inTop('Groceries', '2026-10-01')
      const patch = { limit: EUR(500) }
      const toBelow = (a: Arrangement) => placeInGroup(a, groceries, below)
      const impacts = await listedThenWritten(
        [
          { kind: 'settings', id: groceries, patch, scope: 'from_this', period: nov() },
          { kind: 'arrange', change: toBelow, scope: 'from_this', period: nov(), period_id: month },
        ],
        async () => {
          await store.saveSettings(groceries, patch, 'from_this', nov())
          await store.arrange(toBelow, 'from_this', nov(), month)
        },
      )
      expect(listed(impacts)).toEqual([['Weekly food', '2026-11-02', 0, 10]])
    })

    // Row 18 (the manager's ruling on A1, after Pavel's dep-group-start pick A): Cafe (monthly,
    // Category Coffee, from 1 Oct) sits in Top. Keeping history while merging Coffee into Food
    // widens Cafe's rule to Food from 1 Nov, so Top keeps the 4 Nov expense out of Weekly food.
    it('BUDGET-05.9 GAUGE-02.7 keeping history lists the closed week a widened rule keeps money out of (row 18)', async () => {
      const coffee = (await tagsRepo.create({ kind: 'category', name: 'Coffee' })).id
      await useTagsStore().load()
      const cafe = (
        await store.createBudget(
          { name: 'Cafe', ...NAME },
          food700({ rule: tagRule(coffee) }),
          '2026-10-01',
        )
      ).id
      await store.arrange((a) => placeInGroup(a, cafe, top), 'from_this', nov(), month)
      // Moving Coffee, or deleting it, with history kept widens nothing that counts.
      expect(store.keepHistoryImpact({ kind: 'move', id: coffee, parent_id: furniture })).toEqual(
        [],
      )
      expect(store.keepHistoryImpact({ kind: 'delete', id: coffee })).toEqual([])
      const merge = { kind: 'merge', source_id: coffee, target_id: food } as const
      const impacts = await listedThenWritten(
        () => store.keepHistoryImpact(merge),
        async () => {
          await store.keepHistory(merge)
          await vi.waitFor(() => expect(store.view(cafe)).toBeDefined())
        },
      )
      expect(listed(impacts)).toEqual([['Weekly food', '2026-11-02', 10, 0]])
    })

    it('BUDGET-05.9 unarchiving from the start of the current period lists the closed week it keeps money out of again (row 17)', async () => {
      const groceries = await inTop('Groceries', '2026-10-01')
      await store.archive(groceries, 'drop_current', shownOf(groceries))
      const shown = store.periodIfUnarchived(groceries)
      expect(
        store.pastChangeOf({ kind: 'unarchive', id: groceries, choice: 'next_start', shown }),
      ).toEqual([])
      const impacts = await listedThenWritten(
        { kind: 'unarchive', id: groceries, choice: 'current_start', shown },
        () => store.unarchive(groceries, 'current_start', shown),
      )
      expect(listed(impacts)).toEqual([['Weekly food', '2026-11-02', 10, 0]])
    })

    it("BUDGET-05.9 a restart inside the current period lists another budget's closed period it re-cuts (row 16)", async () => {
      // Own's manual start on 10 Nov made its closed period 1–9 Nov; starting the whole month
      // again on 5 Nov (no typed question: the month holding today starts 1 Nov) cuts it at 5 Nov.
      const own = (await store.createBudget({ name: 'Own', ...NAME }, food700(), '2026-10-01')).id
      await store.startPeriod(month, own, '2026-11-10')
      await useTransactionsStore().create(expense(EUR(3), food, '2026-11-06'))
      await vi.waitFor(() => expect(store.transactions).toHaveLength(2))
      expect(store.periodStartFloor(month, null)).toBe('2026-11-01')
      const impacts = await listedThenWritten(
        {
          kind: 'restart',
          period_id: month,
          budget_id: null,
          date: '2026-11-05',
          runs: 'to_period_end',
        },
        () => store.startPeriod(month, null, '2026-11-05'),
      )
      expect(listed(impacts)).toEqual([['Own', '2026-11-01', 13, 10]])
    })

    it("BUDGET-05.9 a restart whose closed piece carries into a shorter budget's closed week lists its result (row 16)", async () => {
      await store.createBudget(
        { name: 'Sender', ...NAME },
        food700({
          rule: tagRule(furniture),
          carry_over: {
            leftover: { to: 'budget', budget_id: weekly },
            overspend: { to: 'drop' },
            expiry: { kind: 'never' },
          },
        }),
        '2026-10-01',
      )
      const impacts = await listedThenWritten(
        {
          kind: 'restart',
          period_id: month,
          budget_id: null,
          date: '2026-11-05',
          runs: 'to_period_end',
        },
        () => store.startPeriod(month, null, '2026-11-05'),
      )
      // 1–4 Nov closes and sends its prorated leftover into Weekly food's week 2–8 Nov.
      expect(listed(impacts)).toEqual([['Weekly food', '2026-11-02', 10, 10]])
      const result = impacts[0]!.periods[0]!.result!
      expect(result.after).toBeGreaterThan(result.before)
    })
  })

  describe('what the pages read', () => {
    it('exposes the transactions as read', async () => {
      await transactionsRepo.create(expense(EUR(100), food, '2026-11-02'))
      await transactionsRepo.create(expense(EUR(200), food, '2026-11-05'))
      await store.load()
      expect(store.transactions).toHaveLength(2)
      const added = await useTransactionsStore().create(expense(EUR(130), food, '2026-11-10'))
      await vi.waitFor(() => expect(store.transactions).toHaveLength(3))
      expect(store.transactions.map((t) => t.id)).toContain(added.id)
    })

    it("works out the month grid's periods while showsMonth is on", async () => {
      const starts = () => store.monthPeriods(foodBudget).map((p) => p.period.start)
      expect(store.monthPeriods(foodBudget)).toEqual([])
      store.showsMonth = true
      await nextTick()
      expect(starts()).toEqual(['2026-10-01', '2026-11-01', '2026-12-01'])
      store.shownDate = '2026-12-10'
      await nextTick()
      expect(starts()).toEqual(['2026-11-01', '2026-12-01', '2027-01-01'])
      store.showsMonth = false
      await nextTick()
      expect(store.monthPeriods(foodBudget)).toEqual([])
    })

    it('shows more history when asked', async () => {
      await store.setStart(foodBudget, '2025-09-01')
      for (let m = 0; m < 14; m++) {
        const day = new Date(Date.UTC(2025, 8 + m, 10)).toISOString().slice(0, 10)
        await transactionsRepo.create(expense(EUR(10), food, day))
      }
      await store.load()
      expect(store.historyLength).toBe(12)
      expect(store.view(foodBudget)?.history).toHaveLength(12)
      store.historyLength = 24
      await nextTick()
      expect(store.view(foodBudget)?.history).toHaveLength(14)
      expect(store.view(foodBudget)?.history[13]?.period.start).toBe('2025-09-01')
    })

    it('suggests a limit and says how many periods it comes from', async () => {
      for (const day of ['2026-08-10', '2026-09-10', '2026-10-10']) {
        await transactionsRepo.create(expense(EUR(200), food, day))
      }
      await store.load()
      expect(store.suggestion(food700(), foodBudget)).toEqual({ value: 200, periods: 3 })
      expect(store.suggest(food700(), foodBudget)).toBe(200)
    })

    it('previews a draft rule over a period', async () => {
      const salary = (await tagsRepo.create({ kind: 'category', name: 'Salary', is_income: true }))
        .id
      for (const [units, day] of [
        [100, '2026-11-02'],
        [200, '2026-11-05'],
        [130, '2026-11-10'],
      ] as const) {
        await transactionsRepo.create(expense(EUR(units), food, day))
      }
      await transactionsRepo.create({
        ...expense(EUR(3000), salary, '2026-11-03'),
        account_id__from: null,
        account_id__to: wallet,
      })
      await store.load()
      const november = shownOf(foodBudget)
      const preview = store.preview(food700(), november, foodBudget)
      expect(preview.transactions).toBe(3)
      expect(preview.total.value).toBe(430)
      // Any transaction: the salary is earnings, which a spending budget lists but never counts.
      const any = store.preview(food700({ rule: ANY_TRANSACTION }), november, null)
      expect(any.transactions).toBe(3)
      expect(any.total.value).toBe(430)
    })

    it('previews what other rules keep out, in the group asked for', async () => {
      const maxTag = (await tagsRepo.create({ kind: 'tag', name: 'max' })).id
      const max = (
        await store.createBudget(
          { name: "Max's money", ...NAME },
          food700({ rule: tagRule(maxTag), limit: EUR(100) }),
          '2026-10-01',
        )
      ).id
      const personal = await store.createGroup({
        name: 'Personal',
        icon: primeIcon('user'),
        colour: '#8b5cf6',
      })
      const household = await store.createGroup({
        name: 'Household',
        icon: primeIcon('home'),
        colour: '#10b981',
      })
      await store.arrange(
        () => ({
          groups: [
            {
              group_id: personal.id,
              inside: 'once',
              below: { kind: 'keep_out', group_ids: [household.id] },
              budget_ids: [max],
            },
            { group_id: household.id, inside: 'shared', below: { kind: 'shared' }, budget_ids: [] },
          ],
          ungrouped: [foodBudget],
        }),
        'all_history',
        shownOf(foodBudget),
      )
      await transactionsRepo.create(expense(EUR(70), food, '2026-11-02'))
      await transactionsRepo.create({ ...expense(EUR(30), food, '2026-11-12'), tags: [maxTag] })
      await store.load()
      const november = shownOf(foodBudget)
      // Personal keeps out Household only: Food, ungrouped, is not kept out...
      expect(store.preview(food700(), november, foodBudget).kept_out.value).toBe(0)
      expect(store.preview(food700(), november, foodBudget, null).kept_out.value).toBe(0)
      // ...unless the form puts it in Household, or in Personal after Max (which counts once).
      expect(store.preview(food700(), november, foodBudget, household.id).kept_out.value).toBe(30)
      expect(store.preview(food700(), november, null, household.id).kept_out.value).toBe(30)
      expect(store.preview(food700(), november, null, personal.id).kept_out.value).toBe(30)
    })
  })

  it("gives a named period's own range, not a budget's cut one", async () => {
    const fresh = await store.createBudget({ name: 'New', ...NAME }, food700(), '2026-11-05')
    await store.startPeriod(month, foodBudget, '2026-11-10') // Food's own start
    expect(shownOf(fresh.id).start).toBe('2026-11-05')
    expect(shownOf(foodBudget).start).toBe('2026-11-10')
    expect(store.namedPeriodAt(month, '2026-11-14')).toMatchObject({
      start: '2026-11-01',
      end: '2026-11-30',
      cut_short: false,
    })
    await store.startPeriod(month, null, '2026-11-12') // the whole period's
    expect(store.namedPeriodAt(month, '2026-11-14')?.start).toBe('2026-11-12')
  })

  // Final review L2: what "the next period" names on a payday month follows the salary.
  describe('choices counted from an estimated payday follow the salary', () => {
    let salary: ShortId
    let paydayMonth: ShortId
    let paydayFood: ShortId
    beforeEach(async () => {
      salary = (await tagsRepo.create({ kind: 'category', name: 'Salary' })).id
      paydayMonth = (await store.createPeriod('Payday', payday(tagRule(salary)), '2020-01-01')).id
      paydayFood = (
        await store.createBudget(
          { name: 'Payday food', ...NAME },
          food700({ period_id: paydayMonth }),
          '2026-10-01',
        )
      ).id
      await paid('2026-10-23')
      await dayIs('2026-11-20')
    })
    async function paid(day: string) {
      await transactionsRepo.create({
        ...expense(EUR(3000), salary, day),
        account_id__from: null,
        account_id__to: wallet,
      })
      await store.load()
    }
    const definitionDays = () =>
      store.periodVersions.filter((v) => v.period_id === paydayMonth).map((v) => v.from)

    it('"stop at the next period" stays on the payday while the salary is awaited, then follows it', async () => {
      expect(shownOf(paydayFood)).toMatchObject({ start: '2026-10-23', end: '2026-11-24' })
      await store.archive(paydayFood, 'stop_next', shownOf(paydayFood))
      expect((await versionsOf(paydayFood)).map(([from]) => from)).toEqual([
        '2026-10-01',
        '2026-11-25',
      ])
      // Saved as the next period's start: it follows the salary.
      expect(await markersOf(paydayFood)).toEqual([
        ['2026-10-01', false],
        ['2026-11-25', true],
      ])
      // 26 Nov, no salary yet: another edit writes the archive back on 25 Nov, not on tomorrow.
      await dayIs('2026-11-26')
      await store.unarchive(paydayFood, 'today', store.periodIfUnarchived(paydayFood)!)
      await store.archive(paydayFood, 'stop_next', shownOf(paydayFood))
      expect((await versionsOf(paydayFood)).map(([from]) => from)).toEqual([
        '2026-10-01',
        '2026-11-25',
      ])
      // The salary comes on the 27th: the running period was counted to its end.
      await paid('2026-11-27')
      await dayIs('2026-11-28')
      expect(store.view(paydayFood)?.shown).toBeNull()
      expect(store.view(paydayFood)?.previous?.period).toMatchObject({
        start: '2026-10-23',
        end: '2026-11-26',
        cut_short: false,
      })
    })

    // E5 re-review 4 (ruling): what follows a period's start, saved on a salary's own day, lands
    // like a settings change once a full period swallows that day: on the first start after it.
    describe('saved on a salary booked ahead, then one full period over it', () => {
      beforeEach(async () => {
        await paid('2026-11-27') // booked ahead: it has arrived, and the next period starts on it
      })
      /** The period holding today, 20 Nov: the next one starts on the salary booked ahead. */
      const running = () => {
        const shown = shownOf(paydayFood)
        expect(shown).toMatchObject({ start: '2026-10-23', end: '2026-11-26' })
        return shown
      }
      const periods = () =>
        store
          .periodsOf(paydayFood, '2026-10-23', '2027-01-24')
          .map((p) => [p.start, p.end, store.settingsAt(paydayFood, p.start)?.limit])

      it('"stop at the next period" counts the full period to its end', async () => {
        await store.archive(paydayFood, 'stop_next', running())
        await store.startPeriod(paydayMonth, paydayFood, '2026-11-20', false, 'one_period')
        expect(periods()).toEqual([
          ['2026-10-23', '2026-11-19', EUR(700)],
          ['2026-11-20', '2026-12-19', EUR(700)],
        ])
      })

      it('"from the next period" applies from the period after the full one', async () => {
        const limited = (s: BudgetSettings) => ({ ...s, limit: EUR(400) })
        await store.changeSettings(paydayFood, limited, 'from_next', running())
        await store.startPeriod(paydayMonth, paydayFood, '2026-11-20', false, 'one_period')
        expect(periods()).toEqual([
          ['2026-10-23', '2026-11-19', EUR(700)],
          ['2026-11-20', '2026-12-19', EUR(700)],
          ['2026-12-20', '2026-12-24', EUR(400)],
          ['2026-12-25', '2027-01-24', EUR(400)],
        ])
      })
    })

    it('a page order from the next period names the payday month, and follows its salary', async () => {
      const group = await store.createGroup({
        name: 'Household',
        icon: primeIcon('home'),
        colour: '#16a34a',
      })
      const order = (inside: 'shared' | 'once'): Arrangement => ({
        groups: [
          { group_id: group.id, inside, below: { kind: 'shared' }, budget_ids: [paydayFood] },
        ],
        ungrouped: [],
      })
      await store.arrange(() => order('shared'), 'all_history', shownOf(paydayFood), paydayMonth)
      await store.arrange(() => order('once'), 'from_next', shownOf(paydayFood), paydayMonth)
      expect(store.arrangements.map((v) => [v.from, v.period_id])).toEqual([
        ['2026-10-01', null],
        ['2026-11-25', paydayMonth],
      ])
      await paid('2026-11-23')
      await dayIs('2026-11-24')
      expect(store.arrangement).toEqual(order('once'))
    })

    // PERIOD-13.5, A2 round 4 (option C): what the store's writers mark. A choice counted from a
    // period that a restart began carries that restart's date on what it creates or changes on the
    // days it names; nothing else does; the marker survives every later write.
    describe('PERIOD-13.5 option C: the store marks what a restart\'s period saves', () => {
      const R22 = '2026-11-22'
      const limit = (units: number) => (s: BudgetSettings) => ({ ...s, limit: EUR(units) })
      /** The budget's stored versions as [from, limit or null, follows, from_restart]. */
      const stored = async (id: ShortId) =>
        (await repos.budgets.listVersions())
          .filter((v) => v.budget_id === id)
          .map((v) => [v.from, v.settings === null ? null : (v.settings.limit?.value ?? 0) / 100, v.follows, v.from_restart])
      const lastOf = <T>(list: readonly T[]): T | undefined => list[list.length - 1]
      /** A restart on Sun 22 Nov (the whole period's, or Pay food's own), then Mon 23 Nov. */
      const restarted = async (owner: ShortId | null = null) => {
        await dayIs('2026-11-22')
        await store.startPeriod(paydayMonth, owner, R22)
        await dayIs('2026-11-23')
      }

      it('PERIOD-13.5 S14 row 3: from the next period is marked only when chosen in the restart period', async () => {
        await restarted()
        await store.changeSettings(paydayFood, limit(350), 'from_next', shownOf(paydayFood))
        expect(await stored(paydayFood)).toEqual([
          ['2026-10-01', 700, false, null],
          ['2026-11-25', 350, true, R22],
        ])
        await paid('2026-11-20')
        await dayIs('2026-11-28')
        expect(store.settingsAt(paydayFood, '2026-11-24')?.limit).toEqual(EUR(700))
        expect(store.settingsAt(paydayFood, '2026-12-25')?.limit).toEqual(EUR(350))
      })

      it('PERIOD-13.5 row 3: chosen before the restart, it is unmarked and starts on the early salary', async () => {
        await store.changeSettings(paydayFood, limit(350), 'from_next', shownOf(paydayFood))
        await restarted()
        expect((await stored(paydayFood))[1]).toEqual(['2026-11-25', 350, true, null])
        await paid('2026-11-20')
        await dayIs('2026-11-28')
        expect(store.settingsAt(paydayFood, '2026-11-20')?.limit).toEqual(EUR(350))
      })

      it("PERIOD-13.5 H1 S5: this period only marks what it writes; an end day already holding the value stays unmarked", async () => {
        await restarted(paydayFood)
        await store.changeSettings(paydayFood, limit(350), 'this_only', shownOf(paydayFood))
        expect(await stored(paydayFood)).toEqual([
          ['2026-10-01', 700, false, null],
          ['2026-11-22', 350, true, R22],
          ['2026-11-25', 700, true, R22],
        ])
        const other = (
          await store.createBudget({ name: 'Other', ...NAME }, food700({ period_id: paydayMonth }), '2026-10-01')
        ).id
        await dayIs('2026-11-21')
        await store.changeSettings(other, limit(400), 'from_next', shownOf(other))
        await dayIs('2026-11-22')
        await store.startPeriod(paydayMonth, other, R22)
        await dayIs('2026-11-23')
        await store.changeSettings(other, limit(350), 'this_only', shownOf(other))
        expect(await stored(other)).toEqual([
          ['2026-10-01', 700, false, null],
          ['2026-11-22', 350, true, R22],
          ['2026-11-25', 400, true, null],
        ])
      })

      it('PERIOD-13.5 R2 U N: stop and unarchive at the next period are marked; a save that changes nothing writes nothing', async () => {
        await restarted()
        const before = (await repos.budgets.findById(paydayFood))!.updated_at_utc
        await store.saveSettings(paydayFood, { limit: EUR(700) }, 'from_this', shownOf(paydayFood))
        expect((await repos.budgets.findById(paydayFood))!.updated_at_utc).toEqual(before)
        expect(await stored(paydayFood)).toEqual([['2026-10-01', 700, false, null]])
        const undo = await store.archive(paydayFood, 'stop_next', shownOf(paydayFood))
        expect(await stored(paydayFood)).toEqual([
          ['2026-10-01', 700, false, null],
          ['2026-11-25', null, true, R22],
        ])
        // The archive's Undo record carries the markers it puts back.
        await store.undoArchive(undo)
        expect(await stored(paydayFood)).toEqual([['2026-10-01', 700, false, null]])
        await store.archive(paydayFood, 'drop_current', shownOf(paydayFood))
        await store.unarchive(paydayFood, 'next_start', store.periodIfUnarchived(paydayFood)!)
        expect(lastOf(await stored(paydayFood))).toEqual(['2026-11-25', 700, true, R22])
      })

      it('PERIOD-13.5 an archive Undo puts a marked version back with its marker', async () => {
        await restarted()
        await store.changeSettings(paydayFood, limit(350), 'from_next', shownOf(paydayFood))
        const undo = await store.archive(paydayFood, 'stop_today', shownOf(paydayFood))
        await store.undoArchive(undo)
        expect(lastOf(await stored(paydayFood))).toEqual(['2026-11-25', 350, true, R22])
      })

      it('PERIOD-13.5 D: a definition from the next period chosen in the restart period is marked', async () => {
        await restarted()
        const fifteenth = (d: PeriodDefinition): PeriodDefinition =>
          d.kind === 'months' ? { ...d, day: 15 } : d
        await store.changePeriod(paydayMonth, fifteenth, 'from_next', store.namedPeriodAt(paydayMonth, '2026-11-23')!)
        expect(
          store.periodVersions.filter((v) => v.period_id === paydayMonth).map((v) => [v.from, v.from_restart]),
        ).toEqual([
          ['2020-01-01', null],
          ['2026-11-25', R22],
        ])
      })

      // The A2 round-4 review, M0: A1's simulation of a definition edit and of a page-order edit,
      // and a page-order write, keep an existing marker; dropped, a save that changes nothing
      // would be asked about a closed period it does not change.
      it('PERIOD-13.5 pastChangeOf of a definition edit keeps a marked definition held', async () => {
        await restarted()
        const fifteenth = (d: PeriodDefinition): PeriodDefinition =>
          d.kind === 'months' ? { ...d, day: 15 } : d
        await store.changePeriod(
          paydayMonth,
          fifteenth,
          'from_next',
          store.namedPeriodAt(paydayMonth, '2026-11-23')!,
        )
        await paid('2026-11-20')
        await spend('2026-11-21', 40)
        await dayIs('2026-11-28')
        const closed = store.namedPeriodAt(paydayMonth, '2026-11-21')
        expect(closed).toMatchObject({ start: '2026-11-20', end: '2026-11-21', full_days: 35 })
        expect(
          store.pastChangeOf({
            kind: 'period',
            id: paydayMonth,
            change: (d) => d,
            scope: 'all_history',
            shown: store.namedPeriodAt(paydayMonth, '2026-11-28')!,
          }),
        ).toEqual([])
      })

      it('PERIOD-13.5 a page-order edit keeps a marked order held, in pastChangeOf and in the write', async () => {
        await restarted()
        const top = await store.createGroup({ name: 'Top', icon: primeIcon('star'), colour: '#f59e0b' })
        const home = await store.createGroup({ name: 'Home', icon: primeIcon('home'), colour: '#16a34a' })
        const treats = (
          await store.createBudget(
            { name: 'Treats', ...NAME },
            food700({ period_id: paydayMonth, limit: EUR(100) }),
            '2026-10-01',
          )
        ).id
        const start: Arrangement = {
          groups: [
            { group_id: top.id, inside: 'once', below: { kind: 'keep_out_all' }, budget_ids: [] },
            { group_id: home.id, inside: 'shared', below: { kind: 'shared' }, budget_ids: [paydayFood] },
          ],
          ungrouped: [treats],
        }
        await store.arrange(() => start, 'all_history', shownOf(paydayFood), paydayMonth)
        // From the next period, chosen in the restart's period: Treats into Top (keeps Food out).
        await store.arrange((a) => placeInGroup(a, treats, top.id), 'from_next', shownOf(paydayFood), paydayMonth)
        const markerOn25 = () => store.arrangements.find((v) => v.from === '2026-11-25')?.from_restart
        expect(markerOn25()).toBe(R22)
        await paid('2026-11-20')
        await spend('2026-11-21', 40)
        await dayIs('2026-11-28')
        const spentFrom20 = () =>
          [...store.view(paydayFood)!.history, store.view(paydayFood)!.previous].find(
            (p) => p?.period.start === '2026-11-20',
          )?.spent.value
        expect(spentFrom20()).toBe(40)
        expect(
          store.pastChangeOf({
            kind: 'arrange',
            change: (a) => a,
            scope: 'all_history',
            period: shownOf(paydayFood),
            period_id: paydayMonth,
          }),
        ).toEqual([])
        // A real change for all history (Home counts each part once) keeps the 25 Nov marker.
        const once = (a: Arrangement): Arrangement => ({
          ...a,
          groups: a.groups.map((g) => (g.group_id === home.id ? { ...g, inside: 'once' } : g)),
        })
        await store.arrange(once, 'all_history', shownOf(paydayFood), paydayMonth)
        expect(markerOn25()).toBe(R22)
        expect(spentFrom20()).toBe(40)
      })

      it('PERIOD-13.5 X2: a page order from the next period chosen in the restart period is marked', async () => {
        await restarted()
        const group = await store.createGroup({ name: 'Household', icon: primeIcon('home'), colour: '#16a34a' })
        const into = (a: Arrangement) => placeInGroup(a, paydayFood, group.id)
        await store.arrange(into, 'from_next', shownOf(paydayFood), paydayMonth)
        expect(store.arrangements.map((v) => [v.from, v.period_id, v.from_restart])).toEqual([
          ['2026-11-25', paydayMonth, R22],
        ])
      })

      it('PERIOD-13.5 keep history and a later save carry a marker they do not set', async () => {
        await restarted()
        await store.changeSettings(paydayFood, limit(350), 'from_next', shownOf(paydayFood))
        await store.keepHistory({ kind: 'merge', source_id: food, target_id: furniture })
        expect(lastOf(await stored(paydayFood))).toEqual(['2026-11-25', 350, true, R22])
        await store.saveSettings(paydayFood, { pace: 'off' }, 'all_history', shownOf(paydayFood))
        expect(lastOf(await stored(paydayFood))).toEqual(['2026-11-25', 350, true, R22])
      })

      it("PERIOD-13.5 pastChangeOf works out a later edit with the marker kept, so nothing closed is listed", async () => {
        await restarted()
        await store.changeSettings(paydayFood, limit(350), 'from_next', shownOf(paydayFood))
        await paid('2026-11-20')
        await spend('2026-11-21', 40)
        await dayIs('2026-11-28')
        // Held: 20–21 Nov closed at 700 €. A limit "from the next period" (25 Dec) adds nothing
        // between the salary and the payday, so only the kept marker holds 350 € off 20 Nov.
        expect(store.settingsAt(paydayFood, '2026-11-21')?.limit).toEqual(EUR(700))
        expect(
          store.pastChangeOf({
            kind: 'settings',
            id: paydayFood,
            patch: { limit: EUR(500) },
            scope: 'from_next',
            period: shownOf(paydayFood),
          }),
        ).toEqual([])
      })
    })

    // PERIOD-13.5 (A2 round 4, option C): "this period only" after a restart before the payday.
    describe('PERIOD-13.5 this period only after a restart before the payday', () => {
      const limit = (units: number) => (s: BudgetSettings) => ({ ...s, limit: EUR(units) })
      const periods = () =>
        store
          .periodsOf(paydayFood, '2026-11-20', '2027-01-24')
          .map((p) => [p.start, p.end, store.settingsAt(paydayFood, p.start)?.limit])
      /** 400 € from the next period, a restart on Sun 22 Nov, then 23 Nov. */
      const restarted = async (salaryFirst: boolean, owner: ShortId | null = null) => {
        await store.changeSettings(paydayFood, limit(400), 'from_next', shownOf(paydayFood))
        if (salaryFirst) await paid('2026-11-20')
        await dayIs('2026-11-22')
        await store.startPeriod(paydayMonth, owner, '2026-11-22')
        await dayIs('2026-11-23')
      }

      it('PERIOD-13.5 S5 first: this period only after the restart, the salary entered first, ends at the next payday', async () => {
        await restarted(true)
        await store.changeSettings(paydayFood, limit(350), 'this_only', shownOf(paydayFood))
        await dayIs('2026-11-28')
        expect(periods()).toEqual([
          ['2026-11-20', '2026-11-21', EUR(400)],
          ['2026-11-22', '2026-12-24', EUR(350)],
          ['2026-12-25', '2027-01-24', EUR(400)],
        ])
      })

    })

    // PERIOD-13.5, A2 review round 2 (R2-I2) and the manager's ruling: a page order changed
    // "from this period on" after a restart before the payday never reaches the days before it,
    // whether the salary came before the edit or after it, and with the salary entered first
    // nothing is asked about periods that have ended. Entered last, the days between the salary
    // and the restart keep the order they had (the rule's stated limit).
    describe('PERIOD-13.5 a page order edited after a restart before the payday', () => {
      /** Up to 23 Nov: the groups, the payday's order waiting, the restart; and Treats-into-Top. */
      const pageOrderSetup = async (salaryFirst: boolean) => {
        const budget = async (name: string) =>
          (
            await store.createBudget(
              { name, ...NAME },
              food700({ period_id: paydayMonth, limit: EUR(100) }),
              '2026-10-01',
            )
          ).id
        const snacks = await budget('Snacks')
        const treats = await budget('Treats')
        const top = await store.createGroup({ name: 'Top', icon: primeIcon('star'), colour: '#f59e0b' })
        const below = await store.createGroup({ name: 'Below', icon: primeIcon('home'), colour: '#16a34a' })
        // Pay food and Snacks share Below; Treats is ungrouped; Top keeps out of every group below.
        const start: Arrangement = {
          groups: [
            { group_id: top.id, inside: 'once', below: { kind: 'keep_out_all' }, budget_ids: [] },
            {
              group_id: below.id,
              inside: 'shared',
              below: { kind: 'shared' },
              budget_ids: [paydayFood, snacks],
            },
          ],
          ungrouped: [treats],
        }
        await store.arrange(() => start, 'all_history', shownOf(paydayFood), paydayMonth)
        // From the next period, saved for the payday: Below counts each part once (Pay food's).
        const once = (a: Arrangement): Arrangement => ({
          ...a,
          groups: a.groups.map((g) => (g.group_id === below.id ? { ...g, inside: 'once' } : g)),
        })
        await store.arrange(once, 'from_next', shownOf(paydayFood), paydayMonth)
        if (salaryFirst) await paid('2026-11-20')
        await dayIs('2026-11-22')
        await store.startPeriod(paydayMonth, null, '2026-11-22')
        await spend('2026-11-21', 40)
        await spend('2026-11-23', 15)
        await dayIs('2026-11-23')
        // Treats into Top, keeping Food out of Below.
        const toTop = (a: Arrangement) => placeInGroup(a, treats, top.id)
        return { snacks, toTop }
      }
      const pageOrderEdit = async (salaryFirst: boolean) => {
        const { snacks, toTop } = await pageOrderSetup(salaryFirst)
        // From this period on (from 22 Nov).
        const asked = store.pastChangeOf({
          kind: 'arrange',
          change: toTop,
          scope: 'from_this',
          period: shownOf(paydayFood),
          period_id: paydayMonth,
        })
        await store.arrange(toTop, 'from_this', shownOf(paydayFood), paydayMonth)
        if (!salaryFirst) await paid('2026-11-20')
        await dayIs('2026-11-28')
        /** Each budget's spent from 20 Nov on, by period. */
        const spentOf = (id: ShortId) => {
          const v = store.view(id)!
          const byStart = new Map<string, [string, string | null, number | null]>()
          for (const p of [...v.history, v.previous, v.shown]) {
            if (p !== null && p.period.start >= '2026-11-20') {
              byStart.set(p.period.start, [p.period.start, p.period.end, p.spent.value])
            }
          }
          return [...byStart.values()].sort((a, b) => (a[0] < b[0] ? -1 : 1))
        }
        return { asked, payFood: spentOf(paydayFood), snacks: spentOf(snacks) }
      }

      it('PERIOD-13.5 with the salary entered first, the edit counts from its day and asks nothing', async () => {
        const { asked, payFood, snacks } = await pageOrderEdit(true)
        expect(asked).toEqual([])
        // 20–21 Nov under the payday's order (Below once: Pay food takes the 40 €), then Top's.
        expect(payFood).toEqual([
          ['2026-11-20', '2026-11-21', 40],
          ['2026-11-22', '2026-12-24', 0],
        ])
        expect(snacks).toEqual([
          ['2026-11-20', '2026-11-21', 0],
          ['2026-11-22', '2026-12-24', 0],
        ])
      })

      it('PERIOD-13.5 with the salary entered last, the edit never reaches the days before it', async () => {
        const { asked, payFood, snacks } = await pageOrderEdit(false)
        expect(asked).toEqual([])
        expect(payFood).toEqual([
          ['2026-11-20', '2026-11-21', 40],
          ['2026-11-22', '2026-12-24', 0],
        ])
        // The stated limit: 20–21 Nov keeps the order it had before the salary was entered
        // (Below shared: Snacks counted the 40 € too); the payday's order counts from 22 Nov.
        expect(snacks).toEqual([
          ['2026-11-20', '2026-11-21', 40],
          ['2026-11-22', '2026-12-24', 0],
        ])
      })
    })

    it('a definition changed from the next period, then again once the salary came', async () => {
      const longer = (d: PeriodDefinition): PeriodDefinition =>
        d.kind === 'months' && d.salary !== null
          ? { ...d, salary: { ...d.salary, days_after: 6 } }
          : d
      await store.changePeriod(
        paydayMonth,
        longer,
        'from_next',
        store.namedPeriodAt(paydayMonth, '2026-11-20')!,
      )
      expect(definitionDays()).toEqual(['2020-01-01', '2026-11-25'])
      await paid('2026-11-23')
      await dayIs('2026-11-24')
      expect(store.namedPeriodAt(paydayMonth, '2026-11-24')).toMatchObject({
        start: '2026-11-23',
        cut_short: false,
      })
      // Again from this period on: the change lands on the definition that applies, from 23 Nov.
      const fifteenth = (d: PeriodDefinition): PeriodDefinition =>
        d.kind === 'months' ? { ...d, day: 15 } : d
      await store.changePeriod(
        paydayMonth,
        fifteenth,
        'from_this',
        store.namedPeriodAt(paydayMonth, '2026-11-24')!,
      )
      expect(definitionDays()).toEqual(['2020-01-01', '2026-11-23'])
      const latest = store.periodVersions.find((v) => v.from === '2026-11-23')!
      expect(latest.definition).toMatchObject({ day: 15, salary: { days_after: 6 } })
      // Written back on the salary's day, it keeps the marker it was saved with.
      expect(latest.follows).toBe(true)
    })

    // Task 0b (final re-review, New Breakage 2 and Minor 3): only a version saved as a period's
    // start follows it. "Stop today" and "unarchive today" keep their day, even when it is an
    // expected payday.
    async function spend(day: string, units: number) {
      await transactionsRepo.create(expense(EUR(units), food, day))
      await store.load()
    }
    /** The budget's stored versions as [from, follows]. */
    async function markersOf(id: ShortId) {
      return (await repos.budgets.listVersions())
        .filter((v) => v.budget_id === id)
        .map((v) => [v.from, v.follows])
    }

    it('stop today keeps its day after an early salary', async () => {
      await paid('2026-11-23')
      await dayIs('2026-11-24')
      await spend('2026-11-23', 30)
      await spend('2026-11-24', 20)
      await store.archive(paydayFood, 'stop_today', shownOf(paydayFood))
      const shown = store.view(paydayFood)!.shown!
      expect(shown.period).toMatchObject({
        start: '2026-11-23',
        end: '2026-11-24',
        cut_short: true,
      })
      expect(shown.spent.value).toBe(50)
    })

    it('stop today keeps its day when the salary comes late', async () => {
      await dayIs('2026-11-24')
      await spend('2026-11-24', 20)
      await store.archive(paydayFood, 'stop_today', shownOf(paydayFood))
      await spend('2026-11-25', 40)
      await spend('2026-11-26', 10)
      await paid('2026-11-27')
      await dayIs('2026-11-28')
      const previous = store.view(paydayFood)!.previous!
      expect(previous.period).toMatchObject({
        start: '2026-10-23',
        end: '2026-11-24',
        cut_short: true,
      })
      expect(previous.spent.value).toBe(20)
    })

    it('unarchive today counts from today while the salary is awaited', async () => {
      await dayIs('2026-11-14')
      await store.archive(paydayFood, 'stop_today', shownOf(paydayFood))
      await dayIs('2026-11-25')
      await spend('2026-11-25', 15)
      await store.unarchive(paydayFood, 'today', store.periodIfUnarchived(paydayFood)!)
      expect(store.view(paydayFood)!.shown).toMatchObject({
        period: { start: '2026-11-25' },
        spent: { value: 15 },
      })
      await dayIs('2026-11-26')
      expect(store.view(paydayFood)!.shown).toMatchObject({
        period: { start: '2026-11-25' },
        spent: { value: 15 },
      })
    })

    it('unarchive today after an early salary counts from today', async () => {
      await dayIs('2026-11-14')
      await store.archive(paydayFood, 'stop_today', shownOf(paydayFood))
      await paid('2026-11-23')
      await spend('2026-11-23', 30)
      await dayIs('2026-11-25')
      await store.unarchive(paydayFood, 'today', store.periodIfUnarchived(paydayFood)!)
      expect(store.view(paydayFood)!.shown).toMatchObject({
        period: { start: '2026-11-25' },
        spent: { value: 0 },
      })
    })

    it('a stored marker survives a later edit', async () => {
      await dayIs('2026-11-24')
      await store.archive(paydayFood, 'stop_next', shownOf(paydayFood))
      expect(await markersOf(paydayFood)).toEqual([
        ['2026-10-01', false],
        ['2026-11-25', true],
      ])
      await store.changeSettings(
        paydayFood,
        (s) => ({ ...s, limit: EUR(800) }),
        'from_this',
        shownOf(paydayFood),
      )
      expect(await markersOf(paydayFood)).toEqual([
        ['2026-10-01', false],
        ['2026-10-23', true],
        ['2026-11-25', true],
      ])
    })

    // The stored version's marker wins over the day a later choice names, as `arrange` keeps a
    // stored row's period: a change "from this period on" names the unarchive's day, the start of
    // the period it cut, and must not make it follow the salary.
    it('a change from this period keeps an unarchive today on its day', async () => {
      await dayIs('2026-11-14')
      await store.archive(paydayFood, 'stop_today', shownOf(paydayFood))
      await dayIs('2026-11-25')
      await spend('2026-11-25', 15)
      await store.unarchive(paydayFood, 'today', store.periodIfUnarchived(paydayFood)!)
      await store.changeSettings(
        paydayFood,
        (s) => ({ ...s, limit: EUR(800) }),
        'from_this',
        shownOf(paydayFood),
      )
      expect(await markersOf(paydayFood)).toEqual([
        ['2026-10-01', false],
        ['2026-11-15', false],
        ['2026-11-25', false],
      ])
      expect(store.view(paydayFood)!.shown).toMatchObject({
        period: { start: '2026-11-25' },
        spent: { value: 15 },
        settings: { limit: EUR(800) },
      })
    })

    // Coordinator ruling (c): "from today on" names today, a literal day, not a period's start.
    it('a switch "from today on" of a budget with no period lands today while the payday is awaited', async () => {
      const fund = (
        await store.createBudget(
          { name: 'Fund', ...NAME },
          food700({ period_id: null }),
          '2026-10-01',
        )
      ).id
      await dayIs('2026-11-25')
      await store.changeSettings(
        fund,
        (s) => ({ ...s, period_id: paydayMonth }),
        'from_this',
        shownOf(fund),
      )
      expect(store.view(fund)!.shown).toMatchObject({
        period: { start: '2026-11-25' },
        settings: { period_id: paydayMonth },
      })
      expect(await markersOf(fund)).toEqual([
        ['2026-10-01', false],
        ['2026-11-25', false],
      ])
    })

    // Coordinator ruling (e): writing back, a marked version keeps its stored day while the start
    // it follows is awaited; the engine snaps it when it computes.
    it('a change saved for the payday stays on it through edits while the salary is late', async () => {
      await dayIs('2026-11-24')
      await store.changeSettings(
        paydayFood,
        (s) => ({ ...s, limit: EUR(800) }),
        'from_next',
        shownOf(paydayFood),
      )
      await dayIs('2026-11-26')
      await store.changeSettings(
        paydayFood,
        (s) => ({ ...s, pace: 'off' }),
        'all_history',
        shownOf(paydayFood),
      )
      await dayIs('2026-11-27')
      await store.changeSettings(
        paydayFood,
        (s) => ({ ...s, pace: 'straight' }),
        'all_history',
        shownOf(paydayFood),
      )
      expect(await markersOf(paydayFood)).toEqual([
        ['2026-10-01', false],
        ['2026-11-25', true],
      ])
      // The salary comes on the 28th: the change applies from it.
      await paid('2026-11-28')
      await dayIs('2026-11-29')
      const v = store.view(paydayFood)!
      expect(v.shown).toMatchObject({
        period: { start: '2026-11-28' },
        settings: { limit: EUR(800) },
      })
      expect(v.previous).toMatchObject({
        period: { start: '2026-10-23', end: '2026-11-27' },
        settings: { limit: EUR(700) },
      })
    })

    // Review fix round 1, Important 1: a literal choice (stop today, unarchive today, from today
    // on) writes its day unmarked, whatever version it replaces there (probes X1–X3).
    it('stop today keeps its day after a change from the next period, the salary late', async () => {
      await store.changeSettings(
        paydayFood,
        (s) => ({ ...s, limit: EUR(800) }),
        'from_next',
        shownOf(paydayFood),
      )
      await dayIs('2026-11-24')
      await spend('2026-11-24', 20)
      await store.archive(paydayFood, 'stop_today', shownOf(paydayFood))
      await spend('2026-11-25', 40)
      await spend('2026-11-26', 10)
      await paid('2026-11-27')
      await dayIs('2026-11-28')
      const previous = store.view(paydayFood)!.previous!
      expect(previous.period).toMatchObject({
        start: '2026-10-23',
        end: '2026-11-24',
        cut_short: true,
      })
      expect(previous.spent.value).toBe(20)
      expect(await markersOf(paydayFood)).toEqual([
        ['2026-10-01', false],
        ['2026-11-25', false],
      ])
    })

    it('stop today keeps its day after a change from the next period, the salary that day', async () => {
      await store.changeSettings(
        paydayFood,
        (s) => ({ ...s, limit: EUR(800) }),
        'from_next',
        shownOf(paydayFood),
      )
      await dayIs('2026-11-24')
      await spend('2026-11-24', 20)
      await store.archive(paydayFood, 'stop_today', shownOf(paydayFood))
      await paid('2026-11-24')
      const shown = store.view(paydayFood)!.shown!
      expect(shown.period).toMatchObject({
        start: '2026-11-24',
        end: '2026-11-24',
        cut_short: true,
      })
      expect(shown.spent.value).toBe(20)
    })

    it('stop today keeps its day after a change for this period only, the salary late', async () => {
      await store.changeSettings(
        paydayFood,
        (s) => ({ ...s, limit: EUR(900) }),
        'this_only',
        shownOf(paydayFood),
      )
      await dayIs('2026-11-24')
      await spend('2026-11-24', 20)
      await store.archive(paydayFood, 'stop_today', shownOf(paydayFood))
      await spend('2026-11-25', 40)
      await spend('2026-11-26', 10)
      await paid('2026-11-27')
      await dayIs('2026-11-28')
      const previous = store.view(paydayFood)!.previous!
      expect(previous.period).toMatchObject({
        start: '2026-10-23',
        end: '2026-11-24',
        cut_short: true,
      })
      expect(previous.spent.value).toBe(20)
    })

    // Review fix round 1, Important 2: what is in effect on a day is what the engine computes
    // with, not the list edits write back (which keeps a marked version on its saved day while
    // the salary is late).
    it('reads the settings in effect as the page shows them while the salary is late', async () => {
      await store.changeSettings(
        paydayFood,
        (s) => ({ ...s, limit: EUR(800) }),
        'from_next',
        shownOf(paydayFood),
      )
      await dayIs('2026-11-26')
      expect(store.view(paydayFood)!.shown!.settings.limit).toEqual(EUR(700))
      expect(store.settingsAt(paydayFood)?.limit).toEqual(EUR(700))
      expect(store.settingsAt(paydayFood, '2026-11-27')?.limit).toEqual(EUR(800))
    })

    it('counts in by the settings the page shows while the salary is late', async () => {
      await store.changeSettings(
        paydayFood,
        (s) => ({ ...s, flow: 'nothing' }),
        'from_next',
        shownOf(paydayFood),
      )
      await dayIs('2026-11-26')
      const t = await transactionsRepo.create(expense(EUR(10), food, '2026-11-26'))
      await store.load()
      expect(store.view(paydayFood)!.shown!.settings.flow).toBe('spending')
      await store.force(paydayFood, t.id, 'in')
      expect((await repos.overrides.list()).map((o) => [o.transaction_id, o.force])).toEqual([
        [t.id, 'in'],
      ])
    })

    it('spreads by the settings the page shows while the salary is late', async () => {
      await store.archive(paydayFood, 'stop_next', shownOf(paydayFood))
      await dayIs('2026-11-26')
      const t = await transactionsRepo.create(expense(EUR(50), food, '2026-11-26'))
      await store.load()
      // The archive waits for the salary: 26 Nov still counts.
      expect(store.view(paydayFood)!.shown!.period).toMatchObject({
        start: '2026-10-23',
        end: '2026-11-26',
      })
      // One share, all in the purchase's own period: no move to write.
      await expect(store.spread(paydayFood, t, [50])).resolves.toEqual([])
    })

    it('a budget switching away from the next period still uses its period while the salary is late', async () => {
      await store.changeSettings(
        paydayFood,
        (s) => ({ ...s, period_id: month }),
        'from_next',
        shownOf(paydayFood),
      )
      await dayIs('2026-11-26')
      expect(store.view(paydayFood)!.shown!.settings.period_id).toBe(paydayMonth)
      expect(store.budgetsUsing(paydayMonth)).toEqual([paydayFood])
    })

    it("the next period before a new budget's start is refused in words", async () => {
      await dayIs('2026-11-26')
      const late = (
        await store.createBudget(
          { name: 'Late', ...NAME },
          food700({ period_id: paydayMonth }),
          '2026-11-26',
        )
      ).id
      const stored = await repos.budgets.listVersions()
      const limit800 = (s: BudgetSettings) => ({ ...s, limit: EUR(800) })
      // "25 Nov" and "26 Nov" in the app's words; the test's locale may order them otherwise.
      const d = (day: string) => formatShortDate(day, '2026-11-26')
      const refusal = (instead: string) =>
        new Error(
          `The next period starts with the salary expected on ${d('2026-11-25')}, on or before this budget's start on ${d('2026-11-26')}. ${instead}`,
        )
      await expect(
        store.changeSettings(late, limit800, 'from_next', shownOf(late)),
      ).rejects.toThrow(refusal('Save it from this period on instead.'))
      await expect(
        store.changeSettings(late, limit800, 'this_only', shownOf(late)),
      ).rejects.toThrow(refusal('Save it from this period on instead.'))
      await expect(store.archive(late, 'stop_next', shownOf(late))).rejects.toThrow(
        refusal('Stop it today instead.'),
      )
      expect(await repos.budgets.listVersions()).toEqual(stored)
      expect((await repos.budgets.findById(late))!.archived_at_utc).toBeNull()
    })

    // Final review M2: made on the expected payday itself, the two days are the same.
    it("the next period on a new budget's start day is refused as on or before it", async () => {
      await dayIs('2026-11-25')
      const onPayday = (
        await store.createBudget(
          { name: 'On payday', ...NAME },
          food700({ period_id: paydayMonth }),
          '2026-11-25',
        )
      ).id
      const d = (day: string) => formatShortDate(day, '2026-11-25')
      await expect(
        store.changeSettings(onPayday, (s) => s, 'from_next', shownOf(onPayday)),
      ).rejects.toThrow(
        `The next period starts with the salary expected on ${d('2026-11-25')}, on or before this budget's start on ${d('2026-11-25')}. Save it from this period on instead.`,
      )
    })
  })

  describe('edits work on the versions as the engine applies them', () => {
    // A payday month on the 25th (Wed 25 Nov 2026), started by a Salary
    // transaction; Payday food: 700 from 1 Oct, then 800 "from the next
    // period", saved on 14 Nov for the expected payday, 25 Nov. The salary
    // comes early, on 20 Nov: the 800 applies from 20 Nov.
    let paydayFood: ShortId
    let week: ShortId
    /** What the setup saw on 14 Nov, before the salary: the period and the saved versions. */
    let before: { shown: PeriodRange; saved: unknown[] }

    beforeEach(async () => {
      const salary = (await tagsRepo.create({ kind: 'category', name: 'Salary' })).id
      const paydayMonth = (
        await store.createPeriod('Payday', payday(tagRule(salary)), '2020-01-01')
      ).id
      week = (await store.createPeriod('Week', CALENDAR_WEEK, '2020-01-01')).id
      paydayFood = (
        await store.createBudget(
          { name: 'Payday food', ...NAME },
          food700({ period_id: paydayMonth }),
          '2026-10-01',
        )
      ).id
      const shown = shownOf(paydayFood)
      await store.changeSettings(
        paydayFood,
        (s) => ({ ...s, limit: EUR(800) }),
        'from_next',
        shownOf(paydayFood),
      )
      before = { shown, saved: await versionsOf(paydayFood) }
      await transactionsRepo.create({
        ...expense(EUR(3000), salary, '2026-11-20'),
        account_id__from: null,
        account_id__to: wallet,
      })
      await store.load()
      await dayIs('2026-11-21')
    })

    it('the setup: 800 saved for 25 Nov applies from the early payday, 20 Nov', () => {
      expect(before.shown).toMatchObject({ start: '2026-10-23', end: '2026-11-24' })
      expect(before.saved).toEqual([
        ['2026-10-01', EUR(700)],
        ['2026-11-25', EUR(800)],
      ])
      expect(shownOf(paydayFood)).toMatchObject({ start: '2026-11-20' })
      expect(store.view(paydayFood)?.shown?.settings.limit).toEqual(EUR(800))
    })

    it('stopping today keeps the change that applies from the early payday', async () => {
      await store.archive(paydayFood, 'stop_today', shownOf(paydayFood))
      expect(await versionsOf(paydayFood)).toEqual([
        ['2026-10-01', EUR(700)],
        ['2026-11-20', EUR(800)],
        ['2026-11-22', null],
      ])
      // The change written back on the salary's day keeps its marker; stopping today has none.
      expect(
        (await repos.budgets.listVersions())
          .filter((v) => v.budget_id === paydayFood)
          .map((v) => v.follows),
      ).toEqual([false, true, false])
      expect(shownOf(paydayFood)).toMatchObject({ start: '2026-11-20', end: '2026-11-21' })
      expect(store.view(paydayFood)?.shown?.settings.limit).toEqual(EUR(800))
    })

    it('a switch to weeks from this period copies the settings in effect', async () => {
      await store.changeSettings(
        paydayFood,
        (s) => ({ ...s, period_id: week }),
        'from_this',
        shownOf(paydayFood),
      )
      expect(shownOf(paydayFood)).toMatchObject({ start: '2026-11-20', end: '2026-11-22' })
      expect(store.view(paydayFood)?.shown?.settings.limit).toEqual(EUR(800))
    })
  })

  describe('tag edits and budget history (§7.2)', () => {
    let coffee: ShortId
    let leisure: ShortId

    beforeEach(async () => {
      coffee = (
        await tagsRepo.create({
          kind: 'category',
          name: 'Coffee',
          parent_id: food,
          description: 'Beans and cups',
          synonyms: ['Café'],
          colour: '#7c3aed',
          icon: primeIcon('star'),
        })
      ).id
      leisure = (await tagsRepo.create({ kind: 'category', name: 'Leisure' })).id
    })

    /** The budget's versions as [from, rule] (null when archived from then). */
    async function rulesOf(id: ShortId) {
      return (await repos.budgets.listVersions())
        .filter((v) => v.budget_id === id)
        .map((v) => [v.from, v.settings === null ? null : v.settings.rule])
    }

    const either = (a: ShortId, b: ShortId) => ({
      type: 'any',
      negated: false,
      children: [tagRule(a), tagRule(b)],
    })

    it('works out the past periods a tag edit changes, for today whatever date is shown', async () => {
      const leisureBudget = (
        await store.createBudget(
          { name: 'Leisure', ...NAME },
          food700({ rule: tagRule(leisure) }),
          '2026-10-01',
        )
      ).id
      await transactionsRepo.create(expense(EUR(5), coffee, '2026-10-10'))
      await transactionsRepo.create(expense(EUR(9), coffee, '2026-11-10')) // the period holding today
      await store.load()
      store.shownDate = '2026-10-15' // October is not history seen from here, but it is past

      const impact = store.tagEditImpact({ kind: 'move', id: coffee, parent_id: leisure })
      // Budgets made in one faked instant come in id order: compare by budget.
      expect(
        Object.fromEntries(
          impact.map((b) => [
            b.budget_id,
            b.periods.map((p) => [p.period.start, p.before.value, p.after.value]),
          ]),
        ),
      ).toEqual({
        [foodBudget]: [['2026-10-01', 5, 0]],
        [leisureBudget]: [['2026-10-01', 0, 5]],
      })
      expect(store.tagEditImpact({ kind: 'move', id: leisure, parent_id: food })).toEqual([])
    })

    it('reads the budgets before working an edit out, and nothing more when there are none', async () => {
      await transactionsRepo.create(expense(EUR(5), coffee, '2026-10-10'))
      /** A new set of stores, the old ones stopped (their date watchers would read on). */
      const freshStores = () => {
        for (const s of [
          useBudgetsStore(),
          useTransactionsStore(),
          useAccountsStore(),
          useTagsStore(),
        ])
          s.$dispose()
        setActivePinia(createPinia())
        return useBudgetsStore()
      }
      const fresh = freshStores()
      const impact = await fresh.impactOfTagEdit({ kind: 'move', id: coffee, parent_id: leisure })
      expect(fresh.loaded).toBe(true)
      expect(impact.map((b) => b.budget_id)).toEqual([foodBudget])

      const emptyDb = await newMigratedDb()
      onTestFinished(() => emptyDb.close())
      setBudgetRepositories(createSqliteBudgetRepositories(emptyDb, () => new Date()))
      const empty = freshStores()
      const list = vi.spyOn(transactionsRepo, 'list')
      expect(await empty.impactOfTagEdit({ kind: 'delete', id: food })).toEqual([])
      expect(empty.loaded).toBe(false)
      expect(list).not.toHaveBeenCalled()
    })

    describe('GAUGE-02.7 an income-flag change', () => {
      let gifts: ShortId
      let joint: ShortId
      const flag = (is_income: boolean | null) =>
        ({ kind: 'income', id: gifts, is_income }) as const

      beforeEach(async () => {
        // Gifts says "not income" under Earnings (income): a 50 € gift into the
        // Wallet in October is a refund to "Joint", which counts all spending.
        const earnings = (
          await tagsRepo.create({ kind: 'category', name: 'Earnings', is_income: true })
        ).id
        gifts = (
          await tagsRepo.create({
            kind: 'category',
            name: 'Gifts',
            parent_id: earnings,
            is_income: false,
          })
        ).id
        joint = (
          await store.createBudget(
            { name: 'Joint', ...NAME },
            food700({ rule: ANY_TRANSACTION }),
            '2026-10-01',
          )
        ).id
        const fifty = EUR(50)
        await transactionsRepo.create({
          ...expense(fifty, gifts, '2026-10-12'),
          account_id__from: null,
          account_id__to: wallet,
        })
        await transactionsRepo.create(expense(EUR(80), food, '2026-10-05'))
        await store.load()
      })

      const rows = (impacts: ReturnType<typeof store.tagEditImpact>) =>
        impacts.flatMap((b) =>
          b.periods.map((p) => [b.budget_id, p.period.start, p.before.value, p.after.value]),
        )

      it('GAUGE-02.7 works a move and a flag change out together, as one save leaves them', () => {
        // Moved to the top level and set to inherit, Gifts inherits "not income":
        // nothing changes. Set to inherit where it is, it inherits Earnings' flag.
        const move = { kind: 'move', id: gifts, parent_id: null } as const
        expect(store.tagEditImpact([move, flag(null)])).toEqual([])
        expect(rows(store.tagEditImpact(flag(null)))).toEqual([[joint, '2026-10-01', 30, 80]])
        // Several outcomes of one save, each against the same tags as they are now.
        const [together, flagHere, moveAlone] = store.tagEditImpacts([
          [move, flag(null)],
          [flag(null)],
          [move],
        ])
        expect(together).toEqual([])
        expect(rows(flagHere!)).toEqual([[joint, '2026-10-01', 30, 80]])
        expect(moveAlone).toEqual([])
      })

      it('GAUGE-02.7 keep history refuses an income-flag change: nothing is archived', async () => {
        // @ts-expect-error an income-flag change keeps no history
        await expect(store.keepHistory(flag(true))).rejects.toThrow('keeps no history')
        expect(await tagsRepo.findById(gifts)).toMatchObject({
          is_income: false,
          archived_at_utc: null,
          description: null,
        })
        expect((await tagsRepo.list('category')).filter((t) => t.name === 'Gifts')).toHaveLength(1)
      })
    })

    it('keep history on a move archives, copies, notes and widens', async () => {
      const coffeeBudget = (
        await store.createBudget(
          { name: 'Coffee', ...NAME },
          food700({ rule: tagRule(coffee, true) }),
          '2026-10-01',
        )
      ).id
      await store.keepHistory({ kind: 'move', id: coffee, parent_id: leisure })

      const old = await tagsRepo.findById(coffee)
      expect(old).toMatchObject({
        parent_id: food,
        description: 'Beans and cups\n\nReplaced by Coffee under Leisure on 14 Nov 2026',
      })
      expect(old!.archived_at_utc).not.toBeNull()
      const copies = (await tagsRepo.list('category')).filter(
        (t) => t.name === 'Coffee' && t.id !== coffee,
      )
      expect(copies).toHaveLength(1)
      const copy = copies[0]!
      expect(copy).toMatchObject({
        parent_id: leisure,
        synonyms: ['Café'],
        colour: '#7c3aed',
        icon: primeIcon('star'),
        is_income: null,
        description: null,
        archived_at_utc: null,
      })
      // "Not Coffee" becomes "not either Coffee" from the current period on.
      expect(await rulesOf(coffeeBudget)).toEqual([
        ['2026-10-01', tagRule(coffee, true)],
        ['2026-11-01', { ...either(coffee, copy.id), negated: true }],
      ])
      expect(await rulesOf(foodBudget)).toEqual([['2026-10-01', tagRule(food)]])
      // The stores show it all.
      expect(useTagsStore().byId.get(copy.id)).toBeDefined()
      expect(store.view(coffeeBudget)?.shown?.settings.rule).toEqual({
        ...either(coffee, copy.id),
        negated: true,
      })
    })

    it('keep history on a merge archives the source instead and its rules count the target too', async () => {
      const groceries = (await tagsRepo.create({ kind: 'category', name: 'Groceries' })).id
      const coffeeBudget = (
        await store.createBudget(
          { name: 'Coffee', ...NAME },
          food700({ rule: tagRule(coffee) }),
          '2026-10-01',
        )
      ).id
      // Written past the transactions store (as a merge's rewrite is): no revision bump.
      await transactionsRepo.create(expense(EUR(4), groceries, '2026-11-10'))
      await store.keepHistory({ kind: 'merge', source_id: coffee, target_id: groceries })

      // Read again afterwards: the widened rule counts the Groceries row.
      expect(store.view(coffeeBudget)?.shown?.spent.value).toBe(4)
      const old = await tagsRepo.findById(coffee)
      expect(old).toMatchObject({
        merged_into_id: null,
        description: 'Beans and cups\n\nReplaced by Groceries on 14 Nov 2026',
      })
      expect(old!.archived_at_utc).not.toBeNull()
      expect(await rulesOf(coffeeBudget)).toEqual([
        ['2026-10-01', tagRule(coffee)],
        ['2026-11-01', either(coffee, groceries)],
      ])
    })

    it('keep history on a delete archives the tag with a note and changes no rule', async () => {
      await store.keepHistory({ kind: 'delete', id: food })
      const old = await tagsRepo.findById(food)
      expect(old).toMatchObject({ description: 'Archived instead of deleted on 14 Nov 2026' })
      expect(old!.archived_at_utc).not.toBeNull()
      expect((await tagsRepo.findById(coffee))!.parent_id).toBe(food)
      expect(await rulesOf(foodBudget)).toEqual([['2026-10-01', tagRule(food)]])
    })

    it('widens a rule naming a tag merged into the old one, and a budget that starts later', async () => {
      const snacks = (await tagsRepo.create({ kind: 'category', name: 'Snacks' })).id
      await tagsRepo.merge(snacks, coffee)
      // A rule written after the merge, as by a device that had not heard of it yet: a merge
      // rewrites the rules there are (T6), not this one, which still names Snacks (plan call 7).
      const snackBudget = (
        await store.createBudget(
          { name: 'Snacks', ...NAME },
          food700({ rule: tagRule(snacks) }),
          '2026-10-01',
        )
      ).id
      const later = (
        await store.createBudget(
          { name: 'Later', ...NAME },
          food700({ rule: tagRule(coffee) }),
          '2026-12-01',
        )
      ).id
      await store.load()
      await store.keepHistory({ kind: 'move', id: coffee, parent_id: leisure })

      const copy = (await tagsRepo.list('category')).find(
        (t) => t.name === 'Coffee' && t.id !== coffee,
      )!
      expect(await rulesOf(snackBudget)).toEqual([
        ['2026-10-01', tagRule(snacks)],
        ['2026-11-01', either(snacks, copy.id)],
      ])
      expect(await rulesOf(later)).toEqual([['2026-12-01', either(coffee, copy.id)]])
    })

    it('widens a rule that names the old tag only from a later period', async () => {
      // Food's rule turns to Coffee from December, saved "from the next period".
      await store.changeSettings(
        foodBudget,
        (s) => ({ ...s, rule: tagRule(coffee) }),
        'from_next',
        shownOf(foodBudget),
      )
      await store.keepHistory({ kind: 'move', id: coffee, parent_id: leisure })
      const copy = (await tagsRepo.list('category')).find(
        (t) => t.name === 'Coffee' && t.id !== coffee,
      )!
      expect(await rulesOf(foodBudget)).toEqual([
        ['2026-10-01', tagRule(food)],
        ['2026-12-01', either(coffee, copy.id)],
      ])
    })

    it('keep history copies a location with its details', async () => {
      const berlin = (await tagsRepo.create({ kind: 'location', name: 'Berlin' })).id
      const munich = (await tagsRepo.create({ kind: 'location', name: 'Munich' })).id
      const luna = (
        await tagsRepo.create({ kind: 'location', name: 'Café Luna', parent_id: berlin })
      ).id
      await detailsRepo.setLocation(luna, {
        address: 'Weg 1',
        latitude: 52.5,
        longitude: 13.4,
        merchant_id: null,
        radius_metres: 40,
        auto_match: false,
      })
      await store.createBudget(
        { name: 'Luna', ...NAME },
        food700({ rule: tagRule(luna) }),
        '2026-10-01',
      )
      await store.keepHistory({ kind: 'move', id: luna, parent_id: munich })

      const copy = (await tagsRepo.list('location')).find(
        (t) => t.name === 'Café Luna' && t.id !== luna,
      )!
      expect(copy.parent_id).toBe(munich)
      expect(await detailsRepo.values(copy.id, 'location')).toEqual(
        await detailsRepo.values(luna, 'location'),
      )
      expect((await detailsRepo.values(copy.id, 'location')).address).toBe('Weg 1')
    })

    it("keep history widens a payday month's salary rule, so the copy's salaries start it", async () => {
      // Salary under Food starts a payday month on the 25th (25 Oct is a
      // Sunday: the 23rd); no salary arrived, so the period holding today
      // runs from the expected 23 Oct.
      const salary = (await tagsRepo.create({ kind: 'category', name: 'Salary', parent_id: food }))
        .id
      const payMonth = (await store.createPeriod('Payday', payday(tagRule(salary)), '2020-01-01'))
        .id
      await store.keepHistory({ kind: 'move', id: salary, parent_id: leisure })

      const copy = (await tagsRepo.list('category')).find(
        (t) => t.name === 'Salary' && t.id !== salary,
      )!
      const definitions = (await repos.periods.listVersions())
        .filter((v) => v.period_id === payMonth)
        .map((v) => [v.from, v.definition.kind === 'months' ? v.definition.salary?.rule : null])
      expect(definitions).toEqual([
        ['2020-01-01', tagRule(salary)],
        ['2026-10-23', either(salary, copy.id)],
      ])
      expect(store.namedPeriodAt(payMonth, '2026-11-14')).toMatchObject({
        start: '2026-10-23',
        cut_short: false,
      })
      // A salary tagged with the copy, booked inside November's window, starts the next period.
      await transactionsRepo.create({
        ...expense(EUR(3000), copy.id, '2026-11-20'),
        account_id__from: null,
        account_id__to: wallet,
      })
      await store.load()
      expect(store.namedPeriodAt(payMonth, '2026-11-21')?.start).toBe('2026-11-20')
    })

    it('reads the journey dates when working an edit out', async () => {
      // A journey period from the trip's typed dates, 1–20 Oct; its budget counts Food.
      const trip = (await tagsRepo.create({ kind: 'journey', name: 'Trip' })).id
      await detailsRepo.setJourney(trip, { start_date: '2026-10-01', end_date: '2026-10-20' })
      const tripPeriod = (
        await store.createPeriod('Trip', { kind: 'journey', journey_id: trip }, '2020-01-01')
      ).id
      const tripBudget = (
        await store.createBudget(
          { name: 'Trip food', ...NAME },
          food700({ period_id: tripPeriod }),
          '2026-10-01',
        )
      ).id
      await transactionsRepo.create(expense(EUR(5), coffee, '2026-10-05'))
      await store.load()

      const impact = store.tagEditImpact({ kind: 'move', id: coffee, parent_id: leisure })
      const forTrip = impact.find((b) => b.budget_id === tripBudget)
      expect(forTrip?.periods.map((p) => [p.period.start, p.period.end, p.after.value])).toEqual([
        ['2026-10-01', '2026-10-20', 0],
      ])
    })

    /** A budget on Coffee, so keeping Coffee's history widens its rule. */
    async function coffeeBudget(): Promise<ShortId> {
      return (
        await store.createBudget(
          { name: 'Coffee', ...NAME },
          food700({ rule: tagRule(coffee) }),
          '2026-10-01',
        )
      ).id
    }

    it('keep history is one transaction: a failing budget write leaves the tags as they were', async () => {
      const budget = await coffeeBudget()
      vi.spyOn(repos, 'writeVersionsIn').mockRejectedValueOnce(new Error('disk'))
      await expect(
        store.keepHistory({ kind: 'move', id: coffee, parent_id: leisure }),
      ).rejects.toThrow('disk')
      expect(await tagsRepo.findById(coffee)).toMatchObject({
        archived_at_utc: null,
        description: 'Beans and cups',
      })
      expect((await tagsRepo.list('category')).filter((t) => t.name === 'Coffee')).toHaveLength(1)
      expect(await rulesOf(budget)).toEqual([['2026-10-01', tagRule(coffee)]])
    })

    it('keep history refused by a taken name writes nothing', async () => {
      const budget = await coffeeBudget()
      const taken = await tagsRepo.create({ kind: 'category', name: 'Coffee', parent_id: leisure })
      await expect(
        store.keepHistory({ kind: 'move', id: coffee, parent_id: leisure }),
      ).rejects.toThrow(DuplicateTagNameError)
      expect(await tagsRepo.findById(coffee)).toMatchObject({
        archived_at_utc: null,
        description: 'Beans and cups',
      })
      expect(
        (await tagsRepo.list('category')).filter((t) => t.name === 'Coffee').map((t) => t.id),
      ).toEqual(expect.arrayContaining([coffee, taken.id]))
      expect((await tagsRepo.list('category')).filter((t) => t.name === 'Coffee')).toHaveLength(2)
      expect(await rulesOf(budget)).toEqual([['2026-10-01', tagRule(coffee)]])
    })
  })

  // `budget_counts` (data design §5): written with each transaction, and
  // checked against what the engine places after every recompute.
  describe('budget counts', () => {
    const countsOf = async (id: UUID) => (await repos.counts.list()).find((c) => c.id === id)

    it('load fills in the counts of transactions written before', async () => {
      await store.whenCountsWritten()
      transactionsRepo.setBudgetCounter(null) // written before the budgets were read
      const t1 = await transactionsRepo.create(expense(EUR(10), food, '2026-11-10'))
      expect(await repos.counts.list()).toEqual([])

      await store.load()
      await store.whenCountsWritten()
      expect(await repos.counts.list()).toMatchObject([
        { id: t1.id, counted: [foodBudget], not_counted: [] },
      ])
    })

    it('GAUGE-19.9 a save, a delete and an Undo leave the gauges and the counts as a full read gives them, reading only the saved row', async () => {
      const old = await transactionsRepo.create(expense(EUR(7), food, '2026-11-02'))
      const same = await transactionsRepo.create(expense(EUR(9), food, '2026-11-10'))
      await store.load()
      await store.whenCountsWritten()
      const txs = useTransactionsStore()
      const list = vi.spyOn(transactionsRepo, 'list')
      const one = vi.spyOn(transactionsRepo, 'findById')
      const deletedList = vi.spyOn(repos.counts, 'deletedTransactionIds')

      /** What a store that reads everything shows, against this store's lists and counts rows. */
      async function expectAsFullRead(): Promise<void> {
        await store.whenCountsWritten()
        const shown = {
          transactions: store.transactions,
          spent: store.view(foodBudget)?.shown?.spent.value,
          counts: await repos.counts.list(),
        }
        const spy = list.mock.calls.length
        await store.load()
        await store.whenCountsWritten()
        expect(list.mock.calls.length).toBeGreaterThan(spy) // the load did read all
        expect(shown.transactions).toEqual(store.transactions)
        expect(shown.spent).toBe(store.view(foodBudget)?.shown?.spent.value)
        expect(shown.counts).toEqual(await repos.counts.list())
        list.mockClear()
        one.mockClear()
        deletedList.mockClear()
      }

      // A save between the two others in time, one on the same moment as one of them (id order).
      const added = await txs.create(expense(EUR(20), food, '2026-11-05'))
      await vi.waitFor(() => expect(store.transactions.some((x) => x.id === added.id)).toBe(true))
      expect(store.view(foodBudget)?.shown?.spent.value).toBe(36)
      expect(list).not.toHaveBeenCalled()
      expect(deletedList).not.toHaveBeenCalled()
      expect(one.mock.calls.map(([id]) => id)).toContain(added.id)
      expect(one.mock.calls.every(([id]) => id === added.id)).toBe(true)
      await expectAsFullRead()

      await txs.update(same.id, {
        amount__from: EUR(11),
        amount__to: EUR(11),
        categories: [{ category_id: food, amount__from: EUR(11), amount__to: EUR(11) }],
      })
      await vi.waitFor(() => expect(store.view(foodBudget)?.shown?.spent.value).toBe(38))
      expect(list).not.toHaveBeenCalled()
      await expectAsFullRead()

      await txs.remove(old.id)
      await vi.waitFor(() => expect(store.transactions.some((x) => x.id === old.id)).toBe(false))
      await vi.waitFor(() => expect(store.view(foodBudget)?.shown?.spent.value).toBe(31))
      expect(list).not.toHaveBeenCalled()
      expect(deletedList).not.toHaveBeenCalled()
      await expectAsFullRead()

      await txs.restore(old.id)
      await vi.waitFor(() => expect(store.transactions.some((x) => x.id === old.id)).toBe(true))
      expect(list).not.toHaveBeenCalled()
      await expectAsFullRead()
    })

    it('a transaction saved after load carries its counts at once', async () => {
      await store.whenCountsWritten()
      const t = await transactionsRepo.create(expense(EUR(10), food, '2026-11-10'))
      // No check has run: the store has not even read the transaction yet.
      expect(store.transactions.some((x) => x.id === t.id)).toBe(false)
      expect(await repos.counts.list()).toMatchObject([
        { id: t.id, counted: [foodBudget], not_counted: [] },
      ])
    })

    // Review focus 4: a change that writes no transaction rewrites exactly what it changes.
    it('a rule change rewrites the counts it changes and no others', async () => {
      const transport = (await tagsRepo.create({ kind: 'category', name: 'Transport' })).id
      const fun = (await tagsRepo.create({ kind: 'category', name: 'Fun' })).id
      const other = (
        await store.createBudget(
          { name: 'Other', ...NAME },
          food700({ rule: tagRule(transport) }),
          '2026-10-01',
        )
      ).id
      const t1 = await transactionsRepo.create(expense(EUR(10), food, '2026-11-03'))
      const t2 = await transactionsRepo.create(expense(EUR(20), food, '2026-11-04'))
      const t3 = await transactionsRepo.create(expense(EUR(30), transport, '2026-11-05'))
      const t4 = await transactionsRepo.create(expense(EUR(40), fun, '2026-11-06'))
      await store.load()
      await store.whenCountsWritten()
      expect(await countsOf(t1.id)).toMatchObject({ counted: [foodBudget], not_counted: [] })
      expect(await countsOf(t2.id)).toMatchObject({ counted: [foodBudget], not_counted: [] })
      expect(await countsOf(t3.id)).toMatchObject({ counted: [other], not_counted: [] })
      expect(await countsOf(t4.id)).toBeUndefined()
      const t3Before = await countsOf(t3.id)

      vi.setSystemTime(new Date(2026, 10, 14, 13, 0, 0)) // a later write would show
      await store.changeSettings(
        foodBudget,
        (s) => ({ ...s, rule: tagRule(fun) }),
        'all_history',
        shownOf(foodBudget),
      )
      await store.whenCountsWritten()

      const emptied = { counted: [], not_counted: [] }
      expect(await countsOf(t1.id)).toMatchObject(emptied)
      expect(await countsOf(t2.id)).toMatchObject(emptied)
      expect((await countsOf(t1.id))!.updated_at_utc).toEqual(new Date(2026, 10, 14, 13, 0, 0))
      expect(await countsOf(t4.id)).toMatchObject({ counted: [foodBudget], not_counted: [] })
      expect(await countsOf(t3.id)).toEqual(t3Before)
    })

    it('checks one at a time: one asked meanwhile runs after it, with the newest counts', async () => {
      const transport = (await tagsRepo.create({ kind: 'category', name: 'Transport' })).id
      const t1 = await transactionsRepo.create(expense(EUR(10), food, '2026-11-03'))
      const t2 = await transactionsRepo.create(expense(EUR(20), transport, '2026-11-04'))
      await store.load()
      await store.whenCountsWritten()

      // The first check's write waits until the second change is made.
      let release!: () => void
      const held = new Promise<void>((resolve) => (release = resolve))
      const write = repos.counts.write.bind(repos.counts)
      let calls = 0
      let running = 0
      let most = 0
      vi.spyOn(repos.counts, 'write').mockImplementation(async (rows) => {
        calls++
        running++
        most = Math.max(most, running)
        try {
          if (calls === 1) await held
          return await write(rows)
        } finally {
          running--
        }
      })
      const ruleOn = (tagId: ShortId) =>
        store.changeSettings(
          foodBudget,
          (s) => ({ ...s, rule: tagRule(tagId) }),
          'all_history',
          shownOf(foodBudget),
        )
      await ruleOn(transport) // t1 leaves Food, t2 joins it: the check waits
      await ruleOn(furniture) // t2 leaves it again
      release()
      await store.whenCountsWritten()

      expect(most).toBe(1)
      expect(calls).toBe(2)
      expect(await countsOf(t1.id)).toMatchObject({ counted: [], not_counted: [] })
      expect(await countsOf(t2.id)).toMatchObject({ counted: [], not_counted: [] })
    })

    /** Not furniture: everything but the Furniture category. */
    async function notFurnitureBudget(): Promise<ShortId> {
      const id = (
        await store.createBudget(
          { name: 'Not furniture', ...NAME },
          food700({ rule: tagRule(furniture, true) }),
          '2026-10-01',
        )
      ).id
      await store.whenCountsWritten()
      return id
    }

    /** Every row the checks hand to `counts.write`, in order (the counter's own writes do not go through it). */
    function recordChecks(): { id: UUID; values: BudgetCountValues }[] {
      const rows: { id: UUID; values: BudgetCountValues }[] = []
      const write = repos.counts.write.bind(repos.counts)
      vi.spyOn(repos.counts, 'write').mockImplementation(async (given) => {
        rows.push(...given)
        return write(given)
      })
      return rows
    }

    /** Waits until the store has read `id` and checked the counts. */
    async function readAndChecked(id: UUID): Promise<void> {
      await vi.waitFor(() => expect(store.transactions.some((x) => x.id === id)).toBe(true))
      await store.whenCountsWritten()
    }

    // Fix round 1 (review Important 1): a save that makes a tag reloads the
    // tags before the store reads the transaction; that computation must not
    // write the row.
    it('a save that makes a tag never leaves its row with the counts from before the save', async () => {
      const notFurniture = await notFurnitureBudget()
      const checks = recordChecks()
      // Chairs, new under Food: the save counts it by the tags it knew (not in Food).
      const chairs = newShortId()
      const t = await useTransactionsStore().create(expense(EUR(80), chairs, '2026-11-10'), [
        { id: chairs, input: { kind: 'category', name: 'Chairs', parent_id: food } },
      ])
      expect(await countsOf(t.id)).toMatchObject({ counted: [notFurniture], not_counted: [] })

      await readAndChecked(t.id)
      const both = [foodBudget, notFurniture].sort()
      const forT = checks.filter((row) => row.id === t.id).map((row) => row.values)
      expect(forT).not.toContainEqual({ counted: [], not_counted: [] })
      expect(forT).toEqual([{ counted: both, not_counted: [] }])
      expect(await countsOf(t.id)).toMatchObject({ counted: both, not_counted: [] })
    })

    it('an update that makes a tag never writes the counts the transaction had before', async () => {
      const transport = (await tagsRepo.create({ kind: 'category', name: 'Transport' })).id
      const other = (
        await store.createBudget(
          { name: 'Other', ...NAME },
          food700({ rule: tagRule(transport) }),
          '2026-10-01',
        )
      ).id
      const t = await useTransactionsStore().create(expense(EUR(10), food, '2026-11-10'))
      await readAndChecked(t.id)
      expect(await countsOf(t.id)).toMatchObject({ counted: [foodBudget] })
      const created = (await countsOf(t.id))!.updated_at_utc

      vi.setSystemTime(new Date(2026, 10, 14, 13, 0, 0))
      const checks = recordChecks()
      const weekend = newShortId()
      await useTransactionsStore().update(
        t.id,
        {
          categories: [{ category_id: transport, amount__from: EUR(10), amount__to: EUR(10) }],
          tags: [weekend],
        },
        [{ id: weekend, input: { kind: 'tag', name: 'weekend' } }],
      )
      expect(await countsOf(t.id)).toMatchObject({ counted: [other], not_counted: [] })
      await vi.waitFor(() =>
        expect(store.transactions.find((x) => x.id === t.id)?.tags).toEqual([weekend]),
      )
      await store.whenCountsWritten()
      expect(
        checks.filter((row) => row.id === t.id).map((row) => row.values.counted),
      ).not.toContainEqual([foodBudget])
      const now = await countsOf(t.id)
      expect(now).toMatchObject({ counted: [other], not_counted: [] })
      // Written once, by the save.
      expect(now!.updated_at_utc).toEqual(new Date(2026, 10, 14, 13, 0, 0))
      expect(now!.updated_at_utc).not.toEqual(created)
    })

    it('a row the save counted by the tags it knew is put right once the store reads it', async () => {
      // Everything but Furniture: Chairs, new under Furniture, is not known to
      // be furniture while the transaction is saved, so the save counts it.
      const notFurniture = await notFurnitureBudget()
      const chairs = newShortId()
      const t = await useTransactionsStore().create(expense(EUR(80), chairs, '2026-11-10'), [
        { id: chairs, input: { kind: 'category', name: 'Chairs', parent_id: furniture } },
      ])
      expect(await countsOf(t.id)).toMatchObject({ counted: [notFurniture] })

      // Read with the tags as they are now, no budget counts it: the row is
      // emptied, though the store never held other counts for it.
      await readAndChecked(t.id)
      expect(await countsOf(t.id)).toMatchObject({ counted: [], not_counted: [] })
    })

    it('a check writes no row for a transaction the store has not read', async () => {
      await store.whenCountsWritten()
      transactionsRepo.setBudgetCounter(null)
      // Between the load's read of the transactions and of the counts, a sync
      // brings a transaction with its row.
      const write = repos.counts.write.bind(repos.counts)
      const list = repos.counts.list.bind(repos.counts)
      let brought: UUID | null = null
      vi.spyOn(repos.counts, 'list').mockImplementationOnce(async () => {
        brought = (await transactionsRepo.create(expense(EUR(10), food, '2026-11-10'))).id
        await write([{ id: brought, values: { counted: [foodBudget], not_counted: [] } }])
        return list()
      })
      const checks = recordChecks()

      await store.load()
      await store.whenCountsWritten()
      expect(store.transactions.some((x) => x.id === brought)).toBe(false)
      expect(checks.filter((row) => row.id === brought)).toEqual([])
      expect(await countsOf(brought!)).toMatchObject({ counted: [foodBudget] })
    })

    it('a transaction deleted behind the store has its row emptied once the store reads it', async () => {
      const t = await transactionsRepo.create(expense(EUR(10), food, '2026-11-10'))
      await store.load()
      await store.whenCountsWritten()
      expect(await countsOf(t.id)).toMatchObject({ counted: [foodBudget] })

      // Deleted where no counter is set (another device, or before the budgets were read).
      transactionsRepo.setBudgetCounter(null)
      await transactionsRepo.softDelete(t.id)
      expect(await countsOf(t.id)).toMatchObject({ counted: [foodBudget] })

      await store.load()
      await store.whenCountsWritten()
      expect(await countsOf(t.id)).toMatchObject({ counted: [], not_counted: [] })
    })

    // Review Minor 1: the transactions store's `revision` is not heard while
    // the budgets are not loaded yet.
    it('a transaction saved while the budgets first load gets its counts', async () => {
      await store.whenCountsWritten()
      for (const s of [store, useTransactionsStore(), useAccountsStore(), useTagsStore()])
        s.$dispose()
      setActivePinia(createPinia())
      transactionsRepo.setBudgetCounter(null)
      const fresh = useBudgetsStore()
      // The load waits, after reading the transactions, until the save is done.
      let release!: () => void
      const saved = new Promise<void>((resolve) => (release = resolve))
      const list = repos.counts.list.bind(repos.counts)
      vi.spyOn(repos.counts, 'list').mockImplementationOnce(async () => {
        await saved
        return list()
      })
      const loading = fresh.load()
      const t = await useTransactionsStore().create(expense(EUR(10), food, '2026-11-10'))
      release()
      await loading
      await fresh.whenCountsWritten()
      expect(fresh.transactions.some((x) => x.id === t.id)).toBe(true)
      expect(await countsOf(t.id)).toMatchObject({ counted: [foodBudget], not_counted: [] })
    })

    // A merge settles a budget_counts conflict silently (RECOMPUTED_TABLES):
    // only the check after the sync (`loadIfAny`, as the Settings page calls
    // it) makes the merged row right again.
    it('a merge leaves no stale counts row once the budgets are read again', async () => {
      await store.whenCountsWritten()
      const t1 = await transactionsRepo.create(expense(EUR(10), food, '2026-11-10'))
      await store.load()
      await store.whenCountsWritten()
      expect(await countsOf(t1.id)).toMatchObject({ counted: [foodBudget] })

      // Another device, whose budgets counted t1 nowhere, synced after this one.
      const remote = await newMigratedDb()
      onTestFinished(() => remote.close())
      await mergeDatabases(remote, db, cutoffDetector('2000-01-01T00:00:00.000Z'))
      const later = new Date(2026, 10, 14, 13, 0, 0)
      await createSqliteBudgetRepositories(remote, () => later).counts.write([
        { id: t1.id, values: EMPTY_COUNTS },
      ])
      await mergeDatabases(db, remote, cutoffDetector(new Date(2026, 10, 14, 12, 30).toISOString()))
      expect(await countsOf(t1.id)).toMatchObject({ counted: [], not_counted: [] })

      vi.setSystemTime(new Date(2026, 10, 14, 13, 5, 0))
      await store.loadIfAny()
      await store.whenCountsWritten()
      expect(await countsOf(t1.id)).toMatchObject({ counted: [foodBudget], not_counted: [] })
    })

    it('a counts write that fails is kept in error, not thrown', async () => {
      await store.whenCountsWritten()
      transactionsRepo.setBudgetCounter(null)
      const t = await transactionsRepo.create(expense(EUR(10), food, '2026-11-10'))
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const write = vi.spyOn(repos.counts, 'write').mockRejectedValueOnce(new Error('disk full'))

      await store.load()
      await store.whenCountsWritten()
      expect(store.error).toMatch(/Could not write which budgets counted the transactions/)
      expect(store.error).toMatch(/disk full/)
      expect(warn).toHaveBeenCalled()
      expect(await countsOf(t.id)).toBeUndefined()

      // The next check writes it.
      await store.load()
      await store.whenCountsWritten()
      expect(write).toHaveBeenCalledTimes(2)
      expect(await countsOf(t.id)).toMatchObject({ counted: [foodBudget] })
    })

    /** `count` more Food expenses like `t`, copied in one statement behind the store's back. */
    async function copies(t: UUID, count: number) {
      const columns = (await db.exec<{ name: string }>('PRAGMA table_info(transactions)'))
        .map((c) => c.name)
        .filter((c) => c !== 'id')
        .join(', ')
      await db.run(
        `INSERT INTO transactions (id, ${columns})
         SELECT printf('019a0000-0000-7000-8000-%012d', n.i), ${columns}
         FROM transactions,
              (WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM k WHERE i < ?)
               SELECT i FROM k) AS n
         WHERE transactions.id = ?`,
        [count, t],
      )
    }

    // Final review I4: the full write held the database lock for every row at once (187 ms for
    // 7,160 rows), so a save landing then waited that long.
    it('the full counts write goes in chunks: a read waits for one chunk, not for all', async () => {
      await store.whenCountsWritten()
      transactionsRepo.setBudgetCounter(null)
      const t = await transactionsRepo.create(expense(EUR(10), food, '2026-11-10'))
      await copies(t.id, 1000)
      const write = repos.counts.write.bind(repos.counts)
      const between: number[] = []
      const sizes: number[] = []
      vi.spyOn(repos.counts, 'write').mockImplementation(async (rows) => {
        sizes.push(rows.length)
        const written = write(rows)
        // Queued right behind this chunk: it runs before the next one is asked for.
        if (sizes.length === 1) {
          void db
            .exec<{ n: number }>('SELECT count(*) AS n FROM budget_counts')
            .then(([row]) => between.push(row!.n))
        }
        return written
      })
      await store.load()
      await store.whenCountsWritten()
      expect(sizes).toEqual([500, 500, 1])
      expect(between).toEqual([500])
      expect((await repos.counts.list()).length).toBe(1001)
    })

    it('a check whose stored copy is stale writes no row the database already holds', async () => {
      await store.whenCountsWritten()
      transactionsRepo.setBudgetCounter(null)
      const t = await transactionsRepo.create(expense(EUR(10), food, '2026-11-10'))
      // Another load's write landed after this store read the stored rows: the row is right,
      // but the store's copy does not have it.
      await repos.counts.write([{ id: t.id, values: { counted: [foodBudget], not_counted: [] } }])
      const stamped = (await countsOf(t.id))!.updated_at_utc
      vi.setSystemTime(new Date(2026, 10, 14, 13, 0, 0))
      const write = vi.spyOn(repos.counts, 'write')
      await useTransactionsStore().update(t.id, { description__user: 'lunch' }) // read again, recomputed
      await vi.waitFor(() => expect(write).toHaveBeenCalled()) // the check asks to write it…
      await store.whenCountsWritten()
      await expect(write.mock.results[0]!.value).resolves.toBe(0) // …and nothing is written
      expect((await countsOf(t.id))!.updated_at_utc).toEqual(stamped)
    })

    it('loadIfAny reads nothing while there is no budget', async () => {
      await store.whenCountsWritten()
      for (const s of [store, useTransactionsStore(), useAccountsStore(), useTagsStore()])
        s.$dispose()
      setActivePinia(createPinia())
      const empty = await newMigratedDb()
      onTestFinished(() => empty.close())
      const emptyRepos = createSqliteBudgetRepositories(empty, () => new Date())
      setBudgetRepositories(emptyRepos)
      const fresh = useBudgetsStore()

      await fresh.loadIfAny()
      expect(fresh.loaded).toBe(false)

      await emptyRepos.budgets.create({ name: 'Food', ...NAME }, '2026-10-01', food700())
      await fresh.loadIfAny()
      expect(fresh.loaded).toBe(true)
      expect(fresh.budgets.map((b) => b.name)).toEqual(['Food'])
    })
  })

  // Final review I2: the startup's load and a page's raced, and the one whose reads the other
  // overtook still marked the store loaded over empty lists ("Add your first budget").
  describe('one load at a time (final review I2)', () => {
    /** The store as the app starts it, none of its lists read, and every moment it says it is loaded while it lists no budget. */
    async function freshStore() {
      await store.whenCountsWritten()
      for (const s of [store, useTransactionsStore(), useAccountsStore(), useTagsStore()])
        s.$dispose()
      setActivePinia(createPinia())
      transactionsRepo.setBudgetCounter(null)
      const fresh = useBudgetsStore()
      const emptyLoaded: number[] = []
      watch(
        () => fresh.loaded && fresh.budgets.length === 0,
        (empty) => {
          if (empty) emptyLoaded.push(fresh.budgets.length)
        },
        { flush: 'sync' },
      )
      return { fresh, emptyLoaded }
    }
    /** Lets the reads a load queued reach the database. */
    async function soon() {
      for (let i = 0; i < 5; i++) await Promise.resolve()
    }

    it('a load asked while one runs joins it, and the store is loaded only with what was read', async () => {
      const { fresh, emptyLoaded } = await freshStore()
      const reads = vi.spyOn(repos.budgets, 'list')
      const startup = fresh.load()
      await soon()
      const page = fresh.load()
      await startup
      expect({ loaded: fresh.loaded, budgets: fresh.budgets.length }).toEqual({
        loaded: true,
        budgets: 1,
      })
      await page
      expect({ loaded: fresh.loaded, budgets: fresh.budgets.length }).toEqual({
        loaded: true,
        budgets: 1,
      })
      expect(reads).toHaveBeenCalledTimes(1)
      expect(emptyLoaded).toEqual([])
    })

    it('a list a write reads again during the first load is read again before the store is loaded', async () => {
      const { fresh, emptyLoaded } = await freshStore()
      // The load's last read waits for `loadGate`; the write's re-read of the budgets for `readGate`.
      let openLoad!: () => void
      const loadGate = new Promise<void>((resolve) => (openLoad = resolve))
      let openRead!: () => void
      const readGate = new Promise<void>((resolve) => (openRead = resolve))
      const moves = repos.moves.list.bind(repos.moves)
      vi.spyOn(repos.moves, 'list').mockImplementationOnce(async () => {
        await loadGate
        return moves()
      })
      const budgets = repos.budgets.list.bind(repos.budgets)
      vi.spyOn(repos.budgets, 'list')
        .mockImplementationOnce(budgets)
        .mockImplementationOnce(async () => {
          await readGate
          return budgets()
        })
      const loading = fresh.load()
      await soon()
      const made = fresh.createBudget({ name: 'Eating out', ...NAME }, food700(), '2026-11-01')
      await vi.waitFor(() => expect(repos.budgets.list).toHaveBeenCalledTimes(2))
      openLoad() // the load's reads land; the write's re-read of the budgets has not
      await loading
      // Made at the same (fake) instant: listed by their random ids.
      const names = () => fresh.budgets.map((b) => b.name).sort()
      expect(emptyLoaded).toEqual([])
      expect(names()).toEqual(['Eating out', 'Food'])
      openRead()
      await made
      expect(names()).toEqual(['Eating out', 'Food'])
    })

    it('a load that failed can be asked again', async () => {
      const { fresh } = await freshStore()
      vi.spyOn(repos.budgets, 'list').mockRejectedValueOnce(new Error('disk gone'))
      await expect(fresh.load()).rejects.toThrow('disk gone')
      expect(fresh.loaded).toBe(false)
      await fresh.load()
      expect(fresh.loaded).toBe(true)
      expect(fresh.error).toBeNull()
    })

    // Refined ruling: a caller after a write the load in flight may not have read (a tag merge,
    // keep history, a sync merge, or its own) awaits it, then one more load, shared by all such.
    it('a load after a write waits for the one in flight, then reads again, once for all who asked', async () => {
      const { fresh } = await freshStore()
      // The page's load has read the budgets and is still running.
      let release!: () => void
      const held = new Promise<void>((resolve) => (release = resolve))
      const moves = repos.moves.list.bind(repos.moves)
      vi.spyOn(repos.moves, 'list').mockImplementationOnce(async () => {
        const rows = await moves()
        await held
        return rows
      })
      const page = fresh.load()
      await vi.waitFor(() => expect(repos.moves.list).toHaveBeenCalled())
      // Written behind the store after the page's reads.
      await repos.budgets.create({ name: 'Eating out', ...NAME }, '2026-11-01', food700())
      const reads = vi.spyOn(repos.budgets, 'list')
      const after = [fresh.loadAfterWrite(), fresh.loadAfterWrite(), fresh.loadAfterWrite()]
      release()
      await page
      expect(fresh.budgets.map((b) => b.name)).toEqual(['Food'])
      await Promise.all(after)
      expect(reads).toHaveBeenCalledTimes(1)
      expect(fresh.budgets.map((b) => b.name).sort()).toEqual(['Eating out', 'Food'])
    })

    it('a load after a write reads nothing while the store has not read the budgets', async () => {
      const { fresh } = await freshStore()
      const reads = vi.spyOn(repos.budgets, 'list')
      await fresh.loadAfterWrite()
      expect(reads).not.toHaveBeenCalled()
      expect(fresh.loaded).toBe(false)
    })

    it('ensureLoaded joins a load in flight, reads nothing once loaded, and loads only when a budget exists', async () => {
      const { fresh, emptyLoaded } = await freshStore()
      const reads = vi.spyOn(repos.budgets, 'list')
      const page = fresh.load()
      await soon()
      await fresh.ensureLoaded()
      expect(fresh.loaded).toBe(true)
      expect(reads).toHaveBeenCalledTimes(1)
      await page
      await fresh.ensureLoaded()
      expect(reads).toHaveBeenCalledTimes(1)
      expect(emptyLoaded).toEqual([])

      // With no budget at all: only the check, as loadIfAny.
      const { fresh: none } = await freshStore()
      const empty = await newMigratedDb()
      onTestFinished(() => empty.close())
      setBudgetRepositories(createSqliteBudgetRepositories(empty, () => new Date()))
      await none.ensureLoaded()
      expect(none.loaded).toBe(false)
      setBudgetRepositories(repos)
    })
  })
})
