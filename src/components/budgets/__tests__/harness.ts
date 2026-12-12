import { vi, type Mock } from 'vitest'
import type { Component } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import type { Database } from '@/db/Database'
import { localMoment } from '@/db/LocalMoment'
import { zeroMoney, type MoneyAmount } from '@/db/MoneyAmount'
import { AccountGroupingsRepository } from '@/db/repositories/AccountGroupingsRepository'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import { CurrencyFormatsRepository } from '@/db/repositories/CurrencyFormatsRepository'
import { ExchangeRatesRepository } from '@/db/repositories/ExchangeRatesRepository'
import { ImagesRepository } from '@/db/repositories/ImagesRepository'
import { SettingsRepository } from '@/db/repositories/SettingsRepository'
import { TagDetailsRepository } from '@/db/repositories/TagDetailsRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import {
  TransactionsRepository,
  type TransactionCreateInput,
} from '@/db/repositories/TransactionsRepository'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import type { RuleNode } from '@/aggregation/types'
import { setBudgetRepositories } from '@/budgets/init'
import type { BudgetRepositories } from '@/budgets/repository'
import { createSqliteBudgetRepositories } from '@/db/repositories/budgets'
import type { ArrangedGroup } from '@/budgets/types'
import { CALENDAR_MONTH, EUR, settings } from '@/budgets/__tests__/fixtures'
import { setDateTimeDisplay } from '@/format/date'
import { primeIcon } from '@/icons/sets'
import { routes } from '@/router'
import { useAccountsStore } from '@/stores/accounts'
import { useBudgetsStore } from '@/stores/budgets'
import { useTagsStore } from '@/stores/tags'
import { useTransactionsStore } from '@/stores/transactions'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { settle, stubBrowser } from '@/components/tags/__tests__/dom'
import { held } from './dbInitMock'

// The component-test harness of the budget pages (pages plan, "Component-test
// recipe"): the real stores and engine over a migrated in-memory database,
// the SQLite budget repositories over it and a stub rate service, with a small
// household of budgets seeded. Dates show day first ("1 Nov", "20 Dec 2025"),
// times on a 24-hour clock, whatever the machine's locale. Each spec starts with:
//
//   vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)
//   let h: Harness
//   beforeEach(async () => { h = await setupHarness() })
//   afterEach(() => teardownHarness(h))

/** Today in every harness test: 14 Nov 2026, 12:00 local. */
export const HARNESS_NOW = new Date(2026, 10, 14, 12, 0, 0)

export interface HarnessIds {
  wallet: ShortId // account, EUR
  kztCard: ShortId // account, KZT
  food: ShortId // category
  restaurants: ShortId // category, under Food
  salary: ShortId // category, an income one
  work: ShortId // plain tag #work
  month: ShortId // the named period "Calendar month", from 2020-01-01
  foodBudget: ShortId // Food: category Food, 700 EUR a month, from 2026-10-01
  eatingOut: ShortId // Eating out: Restaurants, 200 EUR
  workMoney: ShortId // Work money: #work, 150 EUR
  personal: ShortId // group: once, keep out of every group below; Work money
  household: ShortId // group: shared, shared; Food, Eating out
}

export interface HarnessMountOptions {
  props?: Record<string, unknown>
  /** The route the memory router starts on; '/budgets' by default. */
  path?: string
}

export interface Harness {
  db: Database
  pinia: Pinia
  repos: BudgetRepositories
  store: ReturnType<typeof useBudgetsStore>
  /** The stub rate service's: resolves 0 (no rate found) unless a test says otherwise. */
  ensureMany: Mock<(days: string[], pairs: [string, string][]) => Promise<number>>
  ids: HarnessIds
  /** The router of the last `mount`; null before one. */
  router: Router | null
  /**
   * Mounts `component` attached to document.body (dialogs teleport there)
   * with PrimeVue (Aura), the harness's Pinia and a memory router over the
   * app's routes, started on `path`; waits for it to settle.
   */
  mount(component: Component, options?: HarnessMountOptions): Promise<VueWrapper>
  /**
   * Adds an expense through the transactions store, and waits until the
   * budgets store has read it and worked the budgets out again. A number is
   * EUR; the account is KZT card for a KZT amount, else Wallet, unless `over`
   * names another.
   */
  expense(
    amount: number | MoneyAmount,
    category: ShortId,
    day: string,
    over?: Partial<TransactionCreateInput>,
  ): Promise<Transaction>
  /**
   * Moves the frozen clock 1 ms on. Before each write a test makes for the
   * order of a list: rows written at one instant sort by their random ids.
   */
  tick(): void
}

/** A one-part expense of `amount` on `day`, 09:00 in Berlin, from `account`. */
export function expenseInput(
  amount: MoneyAmount,
  category: ShortId,
  day: string,
  account: ShortId,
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

/** A rule as the budget form writes it: "all of" around one condition. */
export function allOf(...children: RuleNode[]): RuleNode {
  return { type: 'all', negated: false, children }
}

export function tagCondition(id: ShortId, negated = false): RuleNode {
  return { type: 'tag', id, negated }
}

/**
 * Escape pressed inside an open popover (a date field's calendar), in the
 * order a browser delivers it: the popover's own handler closes it, Vue
 * re-renders in the microtask checkpoint between listeners, and only then do
 * the document's listeners (every open dialog's) hear the key. A
 * `document.dispatchEvent` from a test runs them all with no re-render
 * between, which hides that order.
 */
export async function escapeInPopover(): Promise<void> {
  const content = document.querySelector('.p-popover-content')
  if (content === null) throw new Error('no popover open')
  const key = { code: 'Escape', key: 'Escape' }
  content.dispatchEvent(new KeyboardEvent('keydown', key)) // not bubbling: the popover's own
  for (let i = 0; i < 5; i++) await Promise.resolve() // the checkpoint: microtasks only
  document.dispatchEvent(new KeyboardEvent('keydown', key))
}

const wrappers: VueWrapper[] = []

/** `loaded: false` leaves the budgets store unread, as the app starts it. */
export async function setupHarness({ loaded = true }: { loaded?: boolean } = {}): Promise<Harness> {
  // Only Date is faked: the async SQLite build and settle() need real timers.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(HARNESS_NOW)
  const tick = () => vi.setSystemTime(Date.now() + 1)
  stubBrowser()
  // Dates read "1 Nov" whatever the machine's locale orders them as.
  setDateTimeDisplay({ time: '24h', date: 'day-first' })

  const pinia = createPinia()
  setActivePinia(pinia)
  const db = await newMigratedDb()
  const ensureMany = vi.fn<(days: string[], pairs: [string, string][]) => Promise<number>>(
    async () => 0,
  )
  held.db = db
  held.settings = new SettingsRepository(db)
  held.tags = new TagsRepository(db)
  held.tagDetails = new TagDetailsRepository(db)
  held.accounts = new AccountsRepository(db)
  held.accountGroupings = new AccountGroupingsRepository(db)
  held.transactions = new TransactionsRepository(db)
  held.appliedRates = new AppliedRatesRepository(db)
  held.exchangeRates = new ExchangeRatesRepository(db)
  held.currencyFormats = new CurrencyFormatsRepository(db)
  held.images = new ImagesRepository(db)
  held.rateService = { ensure: async () => 0, ensureMany, lastAskFailed: () => false }
  const repos = createSqliteBudgetRepositories(db, () => new Date())
  setBudgetRepositories(repos)

  // The seed: each write one millisecond after the one before, so every list
  // comes in seed order.
  const account = async (name: string, currency: string) => {
    tick()
    return (
      await held.accounts!.create({
        name,
        balance: zeroMoney(currency),
        tags: [],
        colour: '#3b82f6',
        icon: primeIcon('wallet'),
        grouping_id: null,
      })
    ).id
  }
  const wallet = await account('Wallet', 'EUR')
  const kztCard = await account('KZT card', 'KZT')
  const tag = async (input: Parameters<TagsRepository['create']>[0]) => {
    tick()
    return (await held.tags!.create(input)).id
  }
  const food = await tag({ kind: 'category', name: 'Food' })
  const restaurants = await tag({ kind: 'category', name: 'Restaurants', parent_id: food })
  const salary = await tag({ kind: 'category', name: 'Salary', is_income: true })
  const work = await tag({ kind: 'tag', name: 'work' })

  tick()
  const month = (await repos.periods.create('Calendar month', '2020-01-01', CALENDAR_MONTH)).id
  const budget = async (name: string, rule: RuleNode, units: number) => {
    tick()
    const s = settings({ rule, limit: EUR(units), period_id: month })
    return (await repos.budgets.create({ name, colour: null, icon: null }, '2026-10-01', s)).id
  }
  const foodBudget = await budget('Food', allOf(tagCondition(food)), 700)
  const eatingOut = await budget('Eating out', allOf(tagCondition(restaurants)), 200)
  const workMoney = await budget('Work money', allOf(tagCondition(work)), 150)

  tick()
  const personal = (
    await repos.groups.create({ name: 'Personal', icon: primeIcon('user'), colour: '#8b5cf6' })
  ).id
  tick()
  const household = (
    await repos.groups.create({ name: 'Household', icon: primeIcon('home'), colour: '#22c55e' })
  ).id
  const arranged = (
    group_id: ShortId,
    inside: ArrangedGroup['inside'],
    below: ArrangedGroup['below'],
    budget_ids: ShortId[],
  ): ArrangedGroup => ({ group_id, inside, below, budget_ids })
  tick()
  await repos.groups.replaceArrangements([
    {
      from: '2026-10-01',
      value: {
        groups: [
          arranged(personal, 'once', { kind: 'keep_out_all' }, [workMoney]),
          arranged(household, 'shared', { kind: 'shared' }, [foodBudget, eatingOut]),
        ],
        ungrouped: [],
      },
    },
  ])

  for (const [units, day] of [
    [100, '2026-11-02'],
    [200, '2026-11-05'],
    [130, '2026-11-10'],
  ] as const) {
    tick()
    await held.transactions.create(expenseInput(EUR(units), food, day, wallet))
  }

  const store = useBudgetsStore()
  if (loaded) await store.load()

  const ids: HarnessIds = {
    wallet,
    kztCard,
    food,
    restaurants,
    salary,
    work,
    month,
    foodBudget,
    eatingOut,
    workMoney,
    personal,
    household,
  }

  const h: Harness = {
    db,
    pinia,
    repos,
    store,
    ensureMany,
    ids,
    router: null,
    async mount(component, { props = {}, path = '/budgets' } = {}) {
      const router = createRouter({ history: createMemoryHistory(), routes })
      await router.push(path)
      await router.isReady()
      h.router = router
      const wrapper = mount(component, {
        attachTo: document.body,
        props,
        global: { plugins: [pinia, router, [PrimeVue, { theme: { preset: Aura } }]] },
      }) as VueWrapper
      wrappers.push(wrapper)
      await settle()
      return wrapper
    },
    async expense(amount, category, day, over = {}) {
      const money = typeof amount === 'number' ? EUR(amount) : amount
      const from = money.currency === 'KZT' ? kztCard : wallet
      tick()
      const t = await useTransactionsStore().create({
        ...expenseInput(money, category, day, from),
        ...over,
      })
      await vi.waitFor(() => {
        if (!store.transactions.some((x) => x.id === t.id)) throw new Error('not read yet')
      })
      await settle()
      return t
    },
    tick,
  }
  return h
}

/** Unmounts what the test mounted and left mounted, and closes everything the harness opened. */
export async function teardownHarness(h: Harness | undefined): Promise<void> {
  // A test that left a page and entered it again has unmounted the first one itself.
  for (const wrapper of wrappers.splice(0)) if (!wrapper.vm.$.isUnmounted) wrapper.unmount()
  document.body.innerHTML = ''
  setDateTimeDisplay({ time: 'system', date: 'system' })
  if (h === undefined) {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    return
  }
  // Stop this test's stores: their date watchers would read through the next test's repositories.
  for (const s of [
    h.store,
    useTransactionsStore(h.pinia),
    useAccountsStore(h.pinia),
    useTagsStore(h.pinia),
  ])
    s.$dispose()
  // Let reads still running in the background finish before the database
  // closes, and the counts check they may have started.
  await new Promise((resolve) => setTimeout(resolve, 10))
  await h.store.whenCountsWritten()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  setBudgetRepositories(null)
  for (const key of Object.keys(held) as (keyof typeof held)[]) held[key] = null
  await h.db.close()
}
