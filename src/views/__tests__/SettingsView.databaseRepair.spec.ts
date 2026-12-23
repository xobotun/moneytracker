import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PrimeVue from 'primevue/config'
import type { Database } from '@/db/Database'
import { DAMAGED_DATABASE_MESSAGE, remoteDamagedMessage } from '@/db/damage'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { stubBrowser } from '@/components/tags/__tests__/dom'
import { loadProviderConfig, saveProviderConfig, saveSyncError } from '@/sync/localState'
import { SyncedSettingsRepository } from '@/db/repositories/SyncedSettingsRepository'
import SettingsView from '../SettingsView.vue'

// Settings' Database repair section (MTKR-388, APP-13.4) and the sync error line that leads to it
// (APP-13.3), through the real Settings page.
let db: Database | null = null
vi.mock('@/db/init', () => ({
  getDatabase: () => db,
  getSyncBackend: () => null,
  applyProviderConfig: () => {},
  getSettingsRepository: () => ({
    get: async () => null,
    set: async () => {},
    getAll: async () => ({}),
    delete: async () => {},
  }),
  getSyncedSettingsRepository: () => new SyncedSettingsRepository(db!),
}))

const repair = vi.hoisted(() => ({ openDatabaseRepair: vi.fn() }))
vi.mock('@/recovery/startMode', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/recovery/startMode')>()),
  openDatabaseRepair: repair.openDatabaseRepair,
}))

describe('SettingsView — Database repair', () => {
  let wrapper: VueWrapper | null = null

  beforeEach(async () => {
    localStorage.clear()
    stubBrowser()
    setActivePinia(createPinia())
    db = await newMigratedDb()
    repair.openDatabaseRepair.mockClear()
  })

  afterEach(async () => {
    wrapper?.unmount()
    wrapper = null
    vi.unstubAllGlobals()
    await db?.close()
  })

  async function mountSettings(): Promise<VueWrapper> {
    const w = mount(SettingsView, {
      global: {
        plugins: [PrimeVue],
        stubs: { BaseCurrencySetting: true, BudgetSettingsSection: true },
      },
    })
    await flushPromises()
    return w
  }

  const buttonLabels = (w: VueWrapper) => w.findAll('button').map((b) => b.text())

  it('APP-13.4 the section is always there, and offers Load again only with a complete sync provider', async () => {
    wrapper = await mountSettings()
    expect(wrapper.find('#database-repair').text()).toContain('Database repair')
    expect(buttonLabels(wrapper)).toContain('Export the database file')
    expect(buttonLabels(wrapper)).not.toContain('Load again from the remote')
    expect(wrapper.text()).toContain('Not available: no sync provider is set up on this device.')
    wrapper.unmount()

    saveProviderConfig({
      ...loadProviderConfig(),
      active: 'github',
      github: { repo: 'someone/money-data', branch: 'main', token: 'github_pat_invented' },
    })
    wrapper = await mountSettings()
    expect(buttonLabels(wrapper)).toContain('Load again from the remote')
  })

  it('APP-13.3 a sync stopped by a damaged database offers Database repair beside its error', async () => {
    saveSyncError({
      atUtc: '2026-12-02T09:00:00.000Z',
      message: DAMAGED_DATABASE_MESSAGE,
      kind: 'database-damaged',
    })
    wrapper = await mountSettings()

    expect(wrapper.text()).toContain(DAMAGED_DATABASE_MESSAGE)
    const open = wrapper.findAll('button').find((b) => b.text() === 'Open Database repair')
    await open!.trigger('click')
    expect(repair.openDatabaseRepair).toHaveBeenCalledOnce()
  })

  it("APP-13.3 a sync stopped by the remote's damaged copy offers no repair of this device's database", async () => {
    saveSyncError({
      atUtc: '2026-12-02T09:00:00.000Z',
      message: remoteDamagedMessage('file is not a database'),
    })
    wrapper = await mountSettings()

    expect(wrapper.text()).toContain('the copy on the remote is damaged or is not a database')
    expect(wrapper.findAll('button').map((b) => b.text())).not.toContain('Open Database repair')
  })
})
