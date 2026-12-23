import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PrimeVue from 'primevue/config'
import { buildBackend } from '@/sync/backendFactory'
import type { SyncBackend } from '@/sync/SyncBackend'
import type { Database } from '@/db/Database'
import { FakeSyncBackend } from '@/sync/__tests__/fakes'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { stubBrowser } from '@/components/tags/__tests__/dom'
import { loadProviderConfig, saveProviderConfig } from '@/sync/localState'
import { cancelSyncAfterConnect, SYNC_AFTER_CONNECT_MS } from '@/sync/syncAfterConnect'
import { SyncedSettingsRepository } from '@/db/repositories/SyncedSettingsRepository'
import SettingsView from '../SettingsView.vue'
import ShareAppSetting from '@/components/ShareAppSetting.vue'

// The sync after connecting (SYNC-14.4, SYNC-14.5, MTKR-387) through the real Settings page and
// composable: only the remote (a fake backend) is replaced. A sync is counted by the backend's
// `getMetadata`, which every sync reads once.
let db: Database | null = null
let backend: FakeSyncBackend | null = null
let realBackend: SyncBackend | null = null
vi.mock('@/db/init', () => ({
  getDatabase: () => db,
  getSyncBackend: () => realBackend ?? backend,
  applyProviderConfig: () => {},
  getSettingsRepository: () => ({
    get: async () => null,
    set: async () => {},
    getAll: async () => ({}),
    delete: async () => {},
  }),
  getSyncedSettingsRepository: () => new SyncedSettingsRepository(db!),
}))

const readAgain = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('@/syncRefresh', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/syncRefresh')>()),
  readAgainAfterSync: readAgain,
}))

const SCANNED = { repo: 'me/phone-data', branch: 'money', token: 'github_pat_FAKE42' }

describe('SettingsView — a sync after connecting', () => {
  let wrapper: VueWrapper | null = null
  let syncs = 0

  beforeEach(async () => {
    localStorage.clear()
    stubBrowser()
    setActivePinia(createPinia())
    db = await newMigratedDb()
    backend = new FakeSyncBackend()
    syncs = 0
    readAgain.mockClear()
    const original = backend.getMetadata.bind(backend)
    backend.getMetadata = async () => {
      syncs++
      return original()
    }
    saveProviderConfig({
      ...loadProviderConfig(),
      active: 'github',
      github: { repo: 'me/data', branch: 'main', token: 'github_pat_OLD1' },
    })
  })

  afterEach(async () => {
    cancelSyncAfterConnect()
    realBackend = null
    vi.useRealTimers()
    wrapper?.unmount()
    wrapper = null
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    await db?.close()
    await backend?.close()
    backend = null
  })

  function mountSettings(): VueWrapper {
    return mount(SettingsView, {
      global: {
        plugins: [PrimeVue],
        stubs: { BaseCurrencySetting: true, BudgetSettingsSection: true },
      },
    })
  }

  async function typeAndBlur(selector: string, value: string): Promise<void> {
    await wrapper!.find(selector).setValue(value)
    await wrapper!.find(selector).trigger('blur')
  }

  /** Runs `fn` under fake timers (only those the wait uses), then lets the sync it starts finish in real time. */
  async function withClock(fn: (advance: (ms: number) => Promise<void>) => Promise<void>) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await fn(async (ms) => {
        await vi.advanceTimersByTimeAsync(ms)
      })
    } finally {
      vi.useRealTimers()
    }
  }

  async function finishSync(): Promise<void> {
    await vi.waitFor(() => expect(wrapper!.text()).toContain('Synced at'))
  }

  it('SYNC-14.5 a confirmed scan syncs at once, exactly once, with no wait', async () => {
    wrapper = mountSettings()
    await withClock(async () => {
      wrapper!.findComponent(ShareAppSetting).vm.$emit('scanned', SCANNED)
      await flushPromises()
    })
    await finishSync()
    expect(syncs).toBe(1)
    // As after Sync now, the stores are read again.
    expect(readAgain).toHaveBeenCalled()
    // Nothing is left waiting: no second sync follows 2 seconds later.
    await new Promise((r) => setTimeout(r, SYNC_AFTER_CONNECT_MS + 200))
    expect(syncs).toBe(1)
  })

  it('SYNC-14.4 a token edit, then a branch edit within 2 seconds, make one sync after the wait', async () => {
    wrapper = mountSettings()
    await withClock(async (advance) => {
      await typeAndBlur('#gh-token', 'github_pat_NEW2')
      await advance(1500)
      await typeAndBlur('#gh-branch', 'money')
      await advance(1500) // 3 s after the first save, 1.5 s after the last: still waiting
      await flushPromises()
      expect(syncs).toBe(0)
      await advance(600)
    })
    await finishSync()
    expect(syncs).toBe(1)
  })

  it('SYNC-14.4 a repository with no token is not complete: nothing syncs, though the real backend factory builds a backend for it', async () => {
    saveProviderConfig({
      ...loadProviderConfig(),
      github: { repo: '', branch: 'main', token: '' },
    })
    // What the app registers for a half-filled form: a real GitHub backend, its network stubbed.
    const fetched = vi.fn(async () => new Response('{}', { status: 401 }))
    vi.stubGlobal('fetch', fetched)
    backend = null
    realBackend = buildBackend(loadProviderConfig())
    expect(realBackend).not.toBeNull()
    wrapper = mountSettings()
    await withClock(async (advance) => {
      await typeAndBlur('#gh-repo', 'me/new-data')
      await advance(SYNC_AFTER_CONNECT_MS + 500)
    })
    await flushPromises()
    await new Promise((r) => setTimeout(r, 50))
    expect(fetched).not.toHaveBeenCalled()
    expect(wrapper.text()).not.toContain('Sync failed')
  })

  it('SYNC-14.4 a save that changes nothing syncs nothing', async () => {
    wrapper = mountSettings()
    await withClock(async (advance) => {
      await typeAndBlur('#gh-token', 'github_pat_OLD1')
      await typeAndBlur('#gh-repo', 'me/data')
      await advance(SYNC_AFTER_CONNECT_MS + 500)
    })
    await flushPromises()
    expect(syncs).toBe(0)
  })

  it('SYNC-14.4 a new device name syncs nothing', async () => {
    wrapper = mountSettings()
    await withClock(async (advance) => {
      const nameInput = wrapper!.find('#device-name')
      await nameInput.setValue('Pavel phone')
      await nameInput.trigger('blur')
      await advance(SYNC_AFTER_CONNECT_MS + 500)
    })
    await flushPromises()
    expect(syncs).toBe(0)
  })

  it('SYNC-14.4 offline, nothing syncs', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    wrapper = mountSettings()
    await withClock(async (advance) => {
      await typeAndBlur('#gh-token', 'github_pat_NEW2')
      await advance(SYNC_AFTER_CONNECT_MS + 500)
    })
    await flushPromises()
    expect(syncs).toBe(0)
  })

  it('SYNC-14.4 a metered connection does not stop it', async () => {
    Object.defineProperty(navigator, 'connection', {
      configurable: true,
      value: { saveData: true, type: 'cellular' },
    })
    wrapper = mountSettings()
    await withClock(async (advance) => {
      await typeAndBlur('#gh-token', 'github_pat_NEW2')
      await advance(SYNC_AFTER_CONNECT_MS + 100)
    })
    try {
      await finishSync()
      expect(syncs).toBe(1)
    } finally {
      delete (navigator as { connection?: unknown }).connection
    }
  })

  it('SYNC-14.4 another tab holding the sync lock is waited for, not given up on', async () => {
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    const requests: unknown[] = []
    const locks = {
      async request(_name: string, ...rest: unknown[]) {
        const options = rest.length === 2 ? (rest[0] as LockOptions) : {}
        const callback = (rest.length === 2 ? rest[1] : rest[0]) as (l: Lock | null) => Promise<unknown>
        requests.push(options)
        if (options.ifAvailable) return callback(null)
        await held // another tab's sync
        return callback({ name: 'moneytracker-sync', mode: 'exclusive' } as Lock)
      },
    }
    Object.defineProperty(navigator, 'locks', { configurable: true, value: locks })
    try {
      wrapper = mountSettings()
      await withClock(async (advance) => {
        await typeAndBlur('#gh-token', 'github_pat_NEW2')
        await advance(SYNC_AFTER_CONNECT_MS + 100)
      })
      await flushPromises()
      expect(requests).toHaveLength(1)
      expect(syncs).toBe(0) // queued behind the other tab
      expect(wrapper.text()).not.toContain('Another tab is syncing')
      release()
      await finishSync()
      expect(syncs).toBe(1)
      expect(wrapper.text()).not.toContain('Another tab is syncing')
    } finally {
      delete (navigator as { locks?: unknown }).locks
    }
  })

  it('SYNC-14.4 leaving Settings during the wait still syncs', async () => {
    wrapper = mountSettings()
    await withClock(async (advance) => {
      await typeAndBlur('#gh-token', 'github_pat_NEW2')
      wrapper!.unmount()
      wrapper = null
      await advance(SYNC_AFTER_CONNECT_MS + 100)
    })
    await vi.waitFor(() => expect(syncs).toBe(1))
  })

  it('SYNC-14.4 a Supabase connection syncs too', async () => {
    saveProviderConfig({
      ...loadProviderConfig(),
      active: 'supabase',
      supabase: { url: 'https://x.example.test', anonKey: 'key-one', bucket: 'moneytracker' },
    })
    wrapper = mountSettings()
    const key = wrapper.findAll('input').find((i) => (i.element as HTMLInputElement).value === 'key-one')!
    await withClock(async (advance) => {
      await key.setValue('key-two')
      await key.trigger('blur')
      await advance(SYNC_AFTER_CONNECT_MS + 100)
    })
    await finishSync()
    expect(syncs).toBe(1)
  })
})
