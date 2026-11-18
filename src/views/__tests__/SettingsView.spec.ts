import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PrimeVue from 'primevue/config'
import type { Database } from '@/db/Database'
import { FakeSyncBackend } from '@/sync/__tests__/fakes'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { optionsOf, settle, stubBrowser } from '@/components/tags/__tests__/dom'
import { useBudgetsStore } from '@/stores/budgets'
import { useLayoutStore } from '@/stores/layout'
import { useCurrencyFormatsStore } from '@/stores/currencyFormats'
import SettingsView from '../SettingsView.vue'

// The Settings page's "Sync now" over the real composable and an in-memory
// remote; the stores it reads again afterwards are spied on.
let db: Database | null = null
let backend: FakeSyncBackend | null = null
vi.mock('@/db/init', () => ({
  getDatabase: () => db,
  getSyncBackend: () => backend,
  applyProviderConfig: () => {},
  getSettingsRepository: () => ({
    get: async () => null,
    set: async () => {},
    getAll: async () => ({}),
    delete: async () => {},
  }),
}))

describe('SettingsView', () => {
  let wrapper: VueWrapper | null = null

  beforeAll(() => {
    // PrimeVue's Select watches the orientation; jsdom has no matchMedia.
    vi.stubGlobal(
      'matchMedia',
      (query: string) =>
        ({
          matches: false,
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    )
  })

  afterAll(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(async () => {
    localStorage.clear()
    setActivePinia(createPinia())
    db = await newMigratedDb()
    backend = new FakeSyncBackend()
  })

  afterEach(async () => {
    wrapper?.unmount()
    wrapper = null
    await db?.close()
    await backend?.close()
  })

  it('reads the currency formats and the budgets again after Sync now', async () => {
    const loadFormats = vi.spyOn(useCurrencyFormatsStore(), 'load').mockResolvedValue()
    const loadBudgets = vi.spyOn(useBudgetsStore(), 'loadIfAny').mockResolvedValue()
    wrapper = mount(SettingsView, {
      global: {
        plugins: [PrimeVue],
        stubs: { BaseCurrencySetting: true, BudgetSettingsSection: true },
      },
    })

    const syncNow = wrapper.findAll('button').find((b) => b.text() === 'Sync now')!
    await syncNow.trigger('click')
    expect(syncNow.attributes('disabled')).toBeDefined() // syncing
    await vi.waitFor(() => expect(syncNow.attributes('disabled')).toBeUndefined())
    await flushPromises()

    expect(backend!.peekMeta()).not.toBeNull() // it synced: the first upload
    expect(loadFormats).toHaveBeenCalledOnce()
    expect(loadBudgets).toHaveBeenCalledOnce()
  })

  it('Dates without a year is its own setting', async () => {
    stubBrowser()
    wrapper = mount(SettingsView, {
      attachTo: document.body,
      global: {
        plugins: [PrimeVue],
        stubs: { BaseCurrencySetting: true, BudgetSettingsSection: true },
      },
    })
    expect(wrapper.text()).toContain('Dates without a year')
    const option = (await optionsOf('short-date-format')).find((o) =>
      (o.textContent ?? '').startsWith('Month first'),
    )!
    expect(option.textContent).toMatch(/\u2014 [A-Z][a-z]{2} \d{1,2}$/)
    option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    await settle()
    expect(useLayoutStore().shortDateFormat).toBe('month-first')
    expect(useLayoutStore().dateFormat).toBe('system')
  })
})
