import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import PrimeVue from 'primevue/config'
import { createMemoryHistory, createRouter } from 'vue-router'
import SyncStaleChip from '../SyncStaleChip.vue'
import { setSyncBackend } from '@/db/init'
import type { SyncBackend } from '@/sync/SyncBackend'
import { autoSyncBusy, databaseDamaged, lastSyncedAt, syncing } from '@/sync/syncStatus'

const repair = vi.hoisted(() => ({ openDatabaseRepair: vi.fn() }))
vi.mock('@/recovery/startMode', () => ({ openDatabaseRepair: repair.openDatabaseRepair }))

// The navigation's warning that this device has not synced for days (SYNC-13.12, MTKR-354).

const NOW = new Date('2026-12-19T10:00:00.000Z')
const PROVIDER = { remoteId: 'github' } as SyncBackend

describe('SyncStaleChip', () => {
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    setSyncBackend(PROVIDER)
    lastSyncedAt.value = null
    syncing.value = false
    autoSyncBusy.value = false
    databaseDamaged.value = false
    repair.openDatabaseRepair.mockClear()
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    setSyncBackend(null)
    vi.useRealTimers()
  })

  async function show(label?: 'wide' | 'always' | 'never') {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { template: '<div />' } },
        { path: '/settings', component: { template: '<div />' } },
      ],
    })
    await router.push('/')
    wrapper = mount(SyncStaleChip, {
      props: label ? { label } : {},
      global: { plugins: [PrimeVue, router] },
    })
    await nextTick()
    return wrapper
  }

  const chip = () => wrapper!.find('[data-testid="sync-stale-chip"]')

  it('SYNC-13.12 with a provider set and no sync for over 3 days, a warning chip says when it last synced and opens Settings', async () => {
    lastSyncedAt.value = '2026-12-15T09:00:00.000Z' // 4 days and 1 hour ago
    await show()

    expect(chip().exists()).toBe(true)
    expect(chip().text()).toBe('Not synced')
    expect(chip().attributes('href')).toBe('/settings')
    expect(chip().attributes('title')).toMatch(/^Last synced 4 days ago \(.+\)\. Open Settings to sync\.$/)
    expect(chip().attributes('aria-label')).toMatch(/^Not synced\. Last synced 4 days ago/)
    // The label shows from md up; on a phone only the icon.
    expect(chip().find('.p-button-label').classes()).toEqual(
      expect.arrayContaining(['hidden', 'md:inline']),
    )
  })

  it('SYNC-13.12 a device with a provider that has never synced shows the chip', async () => {
    await show()
    expect(chip().attributes('title')).toBe('This device has never synced. Open Settings to sync.')
  })

  it('SYNC-13.12 no chip with a sync 3 days old or newer, with no provider, while a sync runs, or while the automatic sync is about to run', async () => {
    lastSyncedAt.value = '2026-12-16T10:00:00.000Z' // exactly 3 days
    await show()
    expect(chip().exists()).toBe(false)

    lastSyncedAt.value = '2026-12-16T09:59:00.000Z'
    await nextTick()
    expect(chip().exists()).toBe(true)

    syncing.value = true
    await nextTick()
    expect(chip().exists()).toBe(false)
    syncing.value = false
    autoSyncBusy.value = true
    await nextTick()
    expect(chip().exists()).toBe(false)
    autoSyncBusy.value = false
    setSyncBackend(null)
    await nextTick()
    expect(chip().exists()).toBe(false)
  })

  it('SYNC-13.12 the chip comes once the 3 days have passed with the app open, and goes when a sync ends', async () => {
    lastSyncedAt.value = '2026-12-16T10:00:30.000Z' // 3 days less 30 s
    await show()
    expect(chip().exists()).toBe(false)

    await vi.advanceTimersByTimeAsync(60_000)
    expect(chip().exists()).toBe(true)

    lastSyncedAt.value = new Date().toISOString()
    await nextTick()
    expect(chip().exists()).toBe(false)
  })

  it('SYNC-13.12 in a collapsed sidebar the chip is an icon only, named for screen readers', async () => {
    await show('never')
    expect(chip().find('.p-button-label').exists()).toBe(false)
    expect(chip().attributes('aria-label')).toMatch(/^Not synced\. This device has never synced/)
  })

  it('APP-13.2 after a sync stopped at a damaged database, the chip says so at once, recent sync or not, and opens Database repair', async () => {
    lastSyncedAt.value = '2026-12-19T09:00:00.000Z' // an hour ago: not stale
    databaseDamaged.value = true
    await show()

    expect(chip().exists()).toBe(false)
    const damaged = wrapper!.find('[data-testid="sync-damaged-chip"]')
    expect(damaged.text()).toBe('Database damaged')
    expect(damaged.attributes('aria-label')).toContain('Open Database repair')
    await damaged.trigger('click')
    expect(repair.openDatabaseRepair).toHaveBeenCalledOnce()
  })
})
