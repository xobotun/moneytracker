import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PrimeVue from 'primevue/config'
import DemoDataSetting from '../DemoDataSetting.vue'
import type { Database } from '@/db/Database'
import { createSqliteBudgetRepositories } from '@/db/repositories/budgets'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import { TransactionsRepository } from '@/db/repositories/TransactionsRepository'
import { setBudgetRepositories } from '@/budgets/init'
import type { BudgetRepositories } from '@/budgets/repository'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { settings } from '@/budgets/__tests__/fixtures'
import { todayLocal } from '@/money/dates'
import { useAccountsStore } from '@/stores/accounts'
import { useBudgetsStore } from '@/stores/budgets'
import { useTagsStore } from '@/stores/tags'

// What the mocked generators do; plain functions, so a rejection is only ever created when called.
let generate: () => Promise<number> = async () => 0
const addBudgets = vi.fn<(...args: unknown[]) => Promise<number>>(async () => 0)
// What the budgets store reads when it loads (the demo budgets tests set them).
let transactionsRepo: TransactionsRepository | null = null
let appliedRepo: AppliedRatesRepository | null = null
vi.mock('@/db/init', () => ({
  getDatabase: () => ({}),
  getTransactionsRepository: () => transactionsRepo,
  getAppliedRatesRepository: () => appliedRepo,
}))
vi.mock('@/transactions/demoData', () => ({ addDemoTransactions: () => generate() }))
vi.mock('@/budgets/demoBudgets', () => ({
  addDemoBudgets: (...args: unknown[]) => addBudgets(...args),
}))

async function press() {
  setActivePinia(createPinia())
  const loadAccounts = vi.spyOn(useAccountsStore(), 'load').mockResolvedValue()
  const loadTags = vi.spyOn(useTagsStore(), 'load').mockResolvedValue()
  const loadBudgets = vi.spyOn(useBudgetsStore(), 'loadIfAny').mockResolvedValue()
  const wrapper = mount(DemoDataSetting, { global: { plugins: [PrimeVue] } })
  await wrapper.find('button').trigger('click')
  // The generator is a dynamic import: wait until the click has been handled.
  await vi.waitFor(() => expect(loadAccounts).toHaveBeenCalled())
  await flushPromises()
  return { wrapper, loadAccounts, loadTags, loadBudgets }
}

describe('DemoDataSetting', () => {
  it('reports the count, warns about syncing, and reloads the stores', async () => {
    generate = async () => 300
    const { wrapper, loadAccounts, loadTags, loadBudgets } = await press()
    expect(wrapper.text()).toContain('Added 300 demo transactions.')
    expect(wrapper.text()).toContain('Demo rows sync like any others.')
    expect(loadAccounts).toHaveBeenCalledOnce()
    expect(loadTags).toHaveBeenCalledOnce()
    // The budgets too, when there are any: the demo rows need their counts.
    expect(loadBudgets).toHaveBeenCalledOnce()
  })

  it('reloads the stores and shows the message when generation fails midway', async () => {
    generate = async () => {
      throw new Error('disk full')
    }
    const { wrapper, loadAccounts, loadTags, loadBudgets } = await press()
    expect(wrapper.text()).toContain('disk full')
    expect(wrapper.text()).not.toContain('Added')
    expect(loadAccounts).toHaveBeenCalledOnce()
    expect(loadTags).toHaveBeenCalledOnce()
    expect(loadBudgets).toHaveBeenCalledOnce()
  })

  it('shows a message for a throw that is not an Error', async () => {
    generate = async () => {
      throw 'boom'
    }
    const { wrapper } = await press()
    expect(wrapper.text()).toContain('boom')
  })

  describe('demo budgets', () => {
    let db: Database
    let repos: BudgetRepositories

    beforeEach(async () => {
      db = await newMigratedDb()
      repos = createSqliteBudgetRepositories(db, () => new Date())
      setBudgetRepositories(repos)
      transactionsRepo = new TransactionsRepository(db)
      appliedRepo = new AppliedRatesRepository(db)
    })

    afterEach(async () => {
      // A store that loaded may still be writing the transactions' counts.
      const budgets = useBudgetsStore()
      budgets.$dispose()
      await budgets.whenCountsWritten()
      setBudgetRepositories(null)
      transactionsRepo = null
      appliedRepo = null
      await db.close()
    })

    async function pressBudgets(loaded: boolean) {
      setActivePinia(createPinia())
      const loadAccounts = vi.spyOn(useAccountsStore(), 'load').mockResolvedValue()
      const loadTags = vi.spyOn(useTagsStore(), 'load').mockResolvedValue()
      const budgets = useBudgetsStore()
      budgets.loaded = loaded
      const loadBudgets = vi.spyOn(budgets, 'loadIfAny')
      const wrapper = mount(DemoDataSetting, { global: { plugins: [PrimeVue] } })
      const button = wrapper.findAll('button').find((b) => b.text() === 'Add demo budgets')!
      await button.trigger('click')
      // The generator is a dynamic import: wait until the click has been handled.
      await vi.waitFor(() => expect(addBudgets).toHaveBeenCalled())
      await flushPromises()
      return { wrapper, budgets, loadAccounts, loadTags, loadBudgets }
    }

    it('adds demo budgets', async () => {
      addBudgets.mockReset().mockResolvedValue(6)
      const { wrapper, loadAccounts, loadTags, loadBudgets } = await pressBudgets(true)
      expect(addBudgets).toHaveBeenCalledExactlyOnceWith(repos, [], [], todayLocal())
      // The tags and accounts are read first: the demo transactions may have just made them.
      expect(loadTags).toHaveBeenCalledBefore(addBudgets)
      expect(loadAccounts).toHaveBeenCalledBefore(addBudgets)
      expect(loadBudgets).toHaveBeenCalledOnce()
      expect(wrapper.text()).toContain('Added 6 demo budgets.')
    })

    it('adding demo budgets loads the budgets', async () => {
      addBudgets.mockReset().mockImplementation(async (r) => {
        await (r as BudgetRepositories).budgets.create(
          { name: 'Groceries', colour: null, icon: null },
          '2026-10-01',
          settings(),
        )
        return 1
      })
      const { wrapper, budgets } = await pressBudgets(false)
      expect(wrapper.text()).toContain('Added 1 demo budgets.')
      expect(budgets.loaded).toBe(true)
      expect(budgets.budgets.map((b) => b.name)).toEqual(['Groceries'])
    })

    it('shows why it could not add them, and reads no budgets while there are none', async () => {
      addBudgets.mockReset().mockRejectedValue(new Error('Add demo transactions first.'))
      const { wrapper, budgets, loadBudgets } = await pressBudgets(false)
      expect(wrapper.text()).toContain('Add demo transactions first.')
      expect(wrapper.text()).not.toContain('Added')
      expect(loadBudgets).toHaveBeenCalledOnce()
      expect(budgets.loaded).toBe(false)
    })
  })
})
