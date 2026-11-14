import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PrimeVue from 'primevue/config'
import DemoDataSetting from '../DemoDataSetting.vue'
import type { Database } from '@/db/Database'
import { createSqliteBudgetRepositories } from '@/db/repositories/budgets'
import { setBudgetRepositories } from '@/budgets/init'
import type { BudgetRepositories } from '@/budgets/repository'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { todayLocal } from '@/money/dates'
import { useAccountsStore } from '@/stores/accounts'
import { useBudgetsStore } from '@/stores/budgets'
import { useTagsStore } from '@/stores/tags'

// What the mocked generators do; plain functions, so a rejection is only ever created when called.
let generate: () => Promise<number> = async () => 0
const addBudgets = vi.fn<(...args: unknown[]) => Promise<number>>(async () => 0)
vi.mock('@/db/init', () => ({ getDatabase: () => ({}) }))
vi.mock('@/transactions/demoData', () => ({ addDemoTransactions: () => generate() }))
vi.mock('@/budgets/demoBudgets', () => ({
  addDemoBudgets: (...args: unknown[]) => addBudgets(...args),
}))

async function press() {
  setActivePinia(createPinia())
  const loadAccounts = vi.spyOn(useAccountsStore(), 'load').mockResolvedValue()
  const loadTags = vi.spyOn(useTagsStore(), 'load').mockResolvedValue()
  const wrapper = mount(DemoDataSetting, { global: { plugins: [PrimeVue] } })
  await wrapper.find('button').trigger('click')
  // The generator is a dynamic import: wait until the click has been handled.
  await vi.waitFor(() => expect(loadAccounts).toHaveBeenCalled())
  await flushPromises()
  return { wrapper, loadAccounts, loadTags }
}

describe('DemoDataSetting', () => {
  it('reports the count, warns about syncing, and reloads both stores', async () => {
    generate = async () => 300
    const { wrapper, loadAccounts, loadTags } = await press()
    expect(wrapper.text()).toContain('Added 300 demo transactions.')
    expect(wrapper.text()).toContain('Demo rows sync like any others.')
    expect(loadAccounts).toHaveBeenCalledOnce()
    expect(loadTags).toHaveBeenCalledOnce()
  })

  it('reloads both stores and shows the message when generation fails midway', async () => {
    generate = async () => {
      throw new Error('disk full')
    }
    const { wrapper, loadAccounts, loadTags } = await press()
    expect(wrapper.text()).toContain('disk full')
    expect(wrapper.text()).not.toContain('Added')
    expect(loadAccounts).toHaveBeenCalledOnce()
    expect(loadTags).toHaveBeenCalledOnce()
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
    })

    afterEach(async () => {
      setBudgetRepositories(null)
      await db.close()
    })

    async function pressBudgets(loaded: boolean) {
      setActivePinia(createPinia())
      const loadAccounts = vi.spyOn(useAccountsStore(), 'load').mockResolvedValue()
      const loadTags = vi.spyOn(useTagsStore(), 'load').mockResolvedValue()
      const budgets = useBudgetsStore()
      budgets.loaded = loaded
      const loadBudgets = vi.spyOn(budgets, 'load').mockResolvedValue()
      const wrapper = mount(DemoDataSetting, { global: { plugins: [PrimeVue] } })
      const button = wrapper.findAll('button').find((b) => b.text() === 'Add demo budgets')!
      await button.trigger('click')
      // The generator is a dynamic import: wait until the click has been handled.
      await vi.waitFor(() => expect(addBudgets).toHaveBeenCalled())
      await flushPromises()
      return { wrapper, loadAccounts, loadTags, loadBudgets }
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

    it('shows why it could not add them, and reads no budgets the store has not', async () => {
      addBudgets.mockReset().mockRejectedValue(new Error('Add demo transactions first.'))
      const { wrapper, loadBudgets } = await pressBudgets(false)
      expect(wrapper.text()).toContain('Add demo transactions first.')
      expect(wrapper.text()).not.toContain('Added')
      expect(loadBudgets).not.toHaveBeenCalled()
    })
  })
})
