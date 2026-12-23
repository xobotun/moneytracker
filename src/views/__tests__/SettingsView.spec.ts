import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PrimeVue from 'primevue/config'
import type { Database } from '@/db/Database'
import { FakeBucket, FakeGitHubRemote, FakeSyncBackend } from '@/sync/__tests__/fakes'
import { GitHubCsvBackend } from '@/sync/GitHubCsvBackend'
import { SqliteBlobBackend } from '@/sync/SqliteBlobBackend'
import { S3Transport } from '@/sync/S3Transport'
import { newMigratedDb, seedTag } from '@/sync/__tests__/helpers'
import { optionsOf, settle, stubBrowser } from '@/components/tags/__tests__/dom'
import { useBudgetsStore } from '@/stores/budgets'
import { useLayoutStore } from '@/stores/layout'
import { useCurrencyFormatsStore } from '@/stores/currencyFormats'
import {
  loadProviderConfig,
  loadSyncError,
  saveProviderConfig,
  saveLastKnownRemoteState,
  saveSyncError,
  setDeviceName,
} from '@/sync/localState'
import { readSchemaVersion } from '@/sync/schemaVersion'
import { SyncedSettingsRepository } from '@/db/repositories/SyncedSettingsRepository'
import { HOME_ZONE, deviceZone } from '@/db/SyncedSettingKey'
import { zoneName } from '@/format/zoneName'
import { useTimeSettingsStore } from '@/stores/timeSettings'
import SettingsView from '../SettingsView.vue'
import ShareAppSetting from '@/components/ShareAppSetting.vue'
import { lastSyncedAt, readLastSyncedAgain } from '@/sync/syncStatus'

// The Settings page's "Sync now" over the real composable and an in-memory
// remote; the stores it reads again afterwards are spied on.
const providerSaved = vi.hoisted(() => vi.fn())
let db: Database | null = null
let backend: FakeSyncBackend | null = null
/** Set by a test that syncs through the GitHub backend over an in-memory GitHub instead. */
let githubBackend: GitHubCsvBackend | null = null
/** Set by a test that syncs through the Supabase/S3 backend over an in-memory bucket instead. */
let blobBackend: SqliteBlobBackend | null = null
vi.mock('@/db/init', () => ({
  getDatabase: () => db,
  getSyncBackend: () => githubBackend ?? blobBackend ?? backend,
  applyProviderConfig: (cfg: unknown) => providerSaved(cfg),
  getSettingsRepository: () => ({
    get: async () => null,
    set: async () => {},
    getAll: async () => ({}),
    delete: async () => {},
  }),
  getSyncedSettingsRepository: () => new SyncedSettingsRepository(db!),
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

  // Each test's own stubs (BroadcastChannel, fetch) are removed after it, matchMedia with them:
  // this brings matchMedia back for the next test whatever the order.
  beforeEach(() => {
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

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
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
    githubBackend = null
    blobBackend = null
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

  it('SYNC-13.11 Settings says how long ago this device last synced, kept current while it is open, and says when it syncs on its own', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    try {
      vi.setSystemTime(new Date('2026-12-19T10:00:00.000Z'))
      readLastSyncedAgain()
      wrapper = mount(SettingsView, {
        global: {
          plugins: [PrimeVue],
          stubs: { BaseCurrencySetting: true, BudgetSettingsSection: true },
        },
      })
      expect(wrapper.find('[data-testid="last-synced"]').exists()).toBe(false) // never synced
      expect(wrapper.text()).toContain(
        'The app syncs on its own when it opens, when you come back to it and a minute after each change, except offline or on a metered connection.',
      )

      lastSyncedAt.value = '2026-12-19T09:55:00.000Z'
      await flushPromises()
      expect(wrapper.find('[data-testid="last-synced"]').text()).toBe('Last synced 5 minutes ago.')

      await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000)
      expect(wrapper.find('[data-testid="last-synced"]').text()).toBe('Last synced 2 hours ago.')

      const syncNow = wrapper.findAll('button').find((b) => b.text() === 'Sync now')!
      await syncNow.trigger('click')
      await vi.waitFor(() =>
        expect(wrapper!.find('[data-testid="last-synced"]').text()).toBe('Last synced just now.'),
      )
    } finally {
      vi.useRealTimers()
    }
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

  const PRIVATE_HINT =
    "Keep this repository private. It holds all your data as plain CSV files, and imports add the bank's lines as they came: names, IBANs, card and ID numbers."
  const PUBLIC_WARNING =
    'This repository is public: anyone can read your data, the imported bank lines included. Make it private on GitHub.'

  function mountSettings(): VueWrapper {
    return mount(SettingsView, {
      global: {
        plugins: [PrimeVue],
        stubs: { BaseCurrencySetting: true, BudgetSettingsSection: true },
      },
    })
  }

  it('SYNC-01.14 keeps "Create a token" disabled, with its reason, until the repository reads owner/repo', async () => {
    wrapper = mountSettings()
    const button = () =>
      wrapper!.findAll('button').find((b) => b.text().includes('Create a token'))
    expect(button()!.attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('Enter the repository first')
    expect(wrapper.find('a[href^="https://github.com/settings/personal-access-tokens/new"]').exists()).toBe(false)
    await wrapper.find('#gh-repo').setValue('not a repo')
    expect(button()!.attributes('disabled')).toBeDefined()
  })

  it('SYNC-01.14 opens GitHub\'s token page in a new tab once the repository reads owner/repo', async () => {
    wrapper = mountSettings()
    await wrapper.find('#gh-repo').setValue('acme-co/budget-data')
    const link = wrapper.find('a[href^="https://github.com/settings/personal-access-tokens/new"]')
    expect(link.exists()).toBe(true)
    const url = new URL(link.attributes('href')!)
    expect(url.searchParams.get('target_name')).toBe('acme-co')
    expect(url.searchParams.get('contents')).toBe('write')
    expect(link.attributes('target')).toBe('_blank')
    expect(link.attributes('rel')).toBe('noopener noreferrer')
    expect(link.attributes('aria-label')).toBe(
      'Create a GitHub token for acme-co/budget-data (opens GitHub)',
    )
    expect(link.text()).toContain('Create a token')
    expect(wrapper.text()).not.toContain('Enter the repository first')
  })

  it('SYNC-01.15 tells under the token field which repository to pick on GitHub, once the repository reads owner/repo', async () => {
    wrapper = mountSettings()
    const hint = 'On GitHub, under Repository access, choose Only select repositories and pick budget-data.'
    expect(wrapper.text()).not.toContain('Only select repositories')
    await wrapper.find('#gh-repo').setValue('not a repo')
    expect(wrapper.text()).not.toContain('Only select repositories')
    await wrapper.find('#gh-repo').setValue('acme-co/budget-data')
    expect(wrapper.text()).toContain(hint)
    expect(wrapper.text()).not.toContain('pick acme-co')
  })

  it('says under the GitHub repository that it should be private', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    wrapper = mountSettings()
    const row = wrapper.find('#gh-repo').element.parentElement!
    expect(row.nextElementSibling!.textContent!.trim()).toBe(PRIVATE_HINT)
    expect(fetchSpy).not.toHaveBeenCalled() // no network call on open
  })

  async function validateGitHub(isPrivate: boolean): Promise<VueWrapper> {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ private: isPrivate }), { status: 200 })),
    )
    wrapper = mountSettings()
    await wrapper.find('#gh-repo').setValue('me/data')
    await wrapper.find('#gh-token').setValue('ghp_x')
    await wrapper.find('#gh-repo').trigger('blur')
    const validate = wrapper.findAll('button').filter((b) => b.text() === 'Validate')[2]!
    await validate.trigger('click')
    await vi.waitFor(() => expect(wrapper!.text()).toContain('Connected.'))
    return wrapper
  }

  it('warns after Validate when the repository is public', async () => {
    const w = await validateGitHub(false)
    expect(w.text()).toContain(PUBLIC_WARNING)
  })

  it('does not warn after Validate when the repository is private', async () => {
    const w = await validateGitHub(true)
    expect(w.text()).not.toContain(PUBLIC_WARNING)
  })

  const BUCKET_HINT =
    "Keep this bucket private. It holds all your data in one database file, and imports add the bank's lines as they came: names, IBANs, card and ID numbers."

  /** The provider block (Supabase, S3-compatible or GitHub) that holds the field `id`. */
  function blockOf(w: VueWrapper, id: string): Element {
    return w.find(id).element.closest('div.flex-col.gap-2')!
  }

  /** The text right under the field `id`'s row. */
  function noteUnder(w: VueWrapper, id: string): string | undefined {
    return w.find(id).element.parentElement!.nextElementSibling?.textContent?.trim()
  }

  it('SYNC-01.13 the unmasked-lines note shows under GitHub, Supabase and S3', () => {
    wrapper = mountSettings()
    expect(noteUnder(wrapper, '#gh-repo')).toBe(PRIVATE_HINT)
    expect(noteUnder(wrapper, '#sb-bucket')).toBe(BUCKET_HINT)
    expect(noteUnder(wrapper, '#s3-bucket')).toBe(BUCKET_HINT)
  })

  it("SYNC-01.13 the public-repository warning stays GitHub's", async () => {
    const w = await validateGitHub(false)
    const warnings = w.findAll('span').filter((s) => s.text() === PUBLIC_WARNING)
    expect(warnings).toHaveLength(1)
    expect(blockOf(w, '#gh-repo').contains(warnings[0]!.element)).toBe(true)
    expect(blockOf(w, '#sb-bucket').textContent).not.toContain('public')
    expect(blockOf(w, '#s3-bucket').textContent).not.toContain('public')
  })

  const FIRST_COMMIT_HINT =
    'The repository needs at least one commit: create it on GitHub with "Add a README file" ticked.'

  /** The failure Sync now leaves on an empty repository, stored as the sync stores it. */
  function storeEmptyRepoFailure(repo: string, branch = 'main') {
    saveSyncError({
      atUtc: '2026-12-15T10:00:00.000Z',
      message: 'The GitHub repository is empty.',
      kind: 'github-empty-repository',
      repo,
      branch,
    })
  }

  it('SYNC-01.16 once a sync found the repository empty, the GitHub block says, in faint text, that it needs at least one commit', async () => {
    saveProviderConfig({ ...loadProviderConfig(), github: { repo: '', branch: 'main', token: '' } })
    storeEmptyRepoFailure('')
    wrapper = mountSettings()
    const hint = () => wrapper!.findAll('p').filter((p) => p.text() === FIRST_COMMIT_HINT)
    expect(hint()).toHaveLength(1)
    expect(blockOf(wrapper, '#gh-repo').contains(hint()[0]!.element)).toBe(true)
    expect(hint()[0]!.classes()).toEqual(
      expect.arrayContaining(['text-sm', 'text-gray-500', 'dark:text-gray-400']),
    )
    expect(blockOf(wrapper, '#sb-bucket').textContent).not.toContain('commit')
    expect(hint()).toHaveLength(1)
  })

  const readmeButton = (w: VueWrapper) =>
    w.findAll('a, button').find((b) => b.text().includes('Create a README'))

  it('SYNC-01.16 keeps "Create a README" disabled, with its reason, until the repository reads owner/repo', async () => {
    saveProviderConfig({
      ...loadProviderConfig(),
      github: { repo: 'not a repo', branch: 'main', token: '' },
    })
    storeEmptyRepoFailure('not a repo')
    wrapper = mountSettings()
    const button = readmeButton(wrapper)!
    expect(button.element.tagName).toBe('BUTTON')
    expect(button.attributes('disabled')).toBeDefined()
    const reason = wrapper.find(`#${button.attributes('aria-describedby')}`)
    expect(reason.text()).toBe('Enter the repository first')
    expect(wrapper.find('a[href*="/new/"]').exists()).toBe(false)
  })

  it("SYNC-01.16 opens GitHub's new-file page for a README in a new tab once the repository reads owner/repo", async () => {
    saveProviderConfig({
      ...loadProviderConfig(),
      github: { repo: 'acme-co/budget-data', branch: 'main', token: '' },
    })
    storeEmptyRepoFailure('acme-co/budget-data')
    wrapper = mountSettings()
    const link = readmeButton(wrapper)!
    expect(link.element.tagName).toBe('A')
    const url = new URL(link.attributes('href')!)
    expect(url.origin + url.pathname).toBe('https://github.com/acme-co/budget-data/new/main')
    expect(url.searchParams.get('filename')).toBe('README.md')
    expect(link.attributes('target')).toBe('_blank')
    expect(link.attributes('rel')).toBe('noopener noreferrer')
    expect(link.attributes('aria-label')).toBe(
      'Create a README in acme-co/budget-data on GitHub (opens GitHub)',
    )
    expect(link.find('.pi-external-link').exists()).toBe(true)
    // The label shows from md: up; below it the icon alone.
    expect(link.find('.hidden.md\\:inline').text()).toBe('Create a README')

  })

  it('SYNC-01.18 a Branch git would refuse shows its reason under the field, with no sync started, and the field keeps the typed text', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    wrapper = mountSettings()
    const branch = wrapper.find<HTMLInputElement>('#gh-branch')

    await branch.setValue('my data')
    await branch.trigger('blur')

    expect(wrapper.text()).toContain(
      '"my data" is not a valid branch name: it cannot hold a space.',
    )
    expect(branch.element.value).toBe('my data')
    expect(loadProviderConfig().github.branch).toBe('main')
    expect(fetchSpy).not.toHaveBeenCalled()

    await branch.setValue('money')
    await branch.trigger('blur')
    expect(wrapper.text()).not.toContain('is not a valid branch name')
    expect(loadProviderConfig().github.branch).toBe('money')
  })

  it('SYNC-01.18 "Create a README" keeps opening the stored branch while the Branch field holds a refused name', async () => {
    saveProviderConfig({
      ...loadProviderConfig(),
      github: { repo: 'acme-co/budget-data', branch: 'money', token: '' },
    })
    storeEmptyRepoFailure('acme-co/budget-data', 'money')
    wrapper = mountSettings()
    const branch = wrapper.find<HTMLInputElement>('#gh-branch')

    await branch.setValue('my data')
    await branch.trigger('blur')

    expect(new URL(readmeButton(wrapper)!.attributes('href')!).pathname).toBe(
      '/acme-co/budget-data/new/money',
    )
  })

  it('SYNC-01.17 a Branch left empty shows main again once it loses focus, as the README link and the stored setting do', async () => {
    saveProviderConfig({
      ...loadProviderConfig(),
      github: { repo: 'acme-co/budget-data', branch: 'main', token: '' },
    })
    storeEmptyRepoFailure('acme-co/budget-data')
    wrapper = mountSettings()
    const branch = wrapper.find<HTMLInputElement>('#gh-branch')

    await branch.setValue('  ')
    await branch.trigger('blur')

    expect(branch.element.value).toBe('main')
    expect(loadProviderConfig().github.branch).toBe('main')
    expect(new URL(readmeButton(wrapper)!.attributes('href')!).pathname).toBe(
      '/acme-co/budget-data/new/main',
    )

    await branch.setValue(' money ')
    await branch.trigger('blur')

    expect(branch.element.value).toBe('money')
    expect(loadProviderConfig().github.branch).toBe('money')
  })

  it('SYNC-01.17 the README link follows the saved branch after a Branch with spaces loses focus', async () => {
    saveProviderConfig({
      ...loadProviderConfig(),
      github: { repo: 'acme-co/budget-data', branch: 'money', token: '' },
    })
    storeEmptyRepoFailure('acme-co/budget-data', 'money')
    wrapper = mountSettings()
    const branch = wrapper.find<HTMLInputElement>('#gh-branch')

    await branch.setValue(' money ')
    await branch.trigger('blur')

    expect(branch.element.value).toBe('money')
    expect(new URL(readmeButton(wrapper)!.attributes('href')!).pathname).toBe(
      '/acme-co/budget-data/new/money',
    )
  })

  const REFUSED = 'Could not save: this browser does not let the app store settings.'

  /** The device-name field shows a name and the page says it cannot store it. */
  function expectRenderedUnsaved(w: VueWrapper): void {
    const name = w.find<HTMLInputElement>('#device-name')
    expect(name.element.value).toMatch(/^.+ on .+ · [0-9a-f]{8}$/)
    expect(w.text()).toContain('Sync provider')
    expect(w.text()).toContain(REFUSED)
  }

  it('SYNC-01.11 Settings renders when storage refuses writes', async () => {
    const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
    })
    try {
      wrapper = mountSettings()
      expectRenderedUnsaved(wrapper)
      // A rename cannot be kept either: the field goes back to the name in use.
      const name = wrapper.find<HTMLInputElement>('#device-name')
      const inUse = name.element.value
      await name.setValue('Phone')
      await name.trigger('blur')
      expect(name.element.value).toBe(inUse)
      expect(wrapper.text()).toContain(REFUSED)
    } finally {
      refuse.mockRestore()
    }
  })

  it('SYNC-01.11 Settings renders when reading localStorage throws', () => {
    const own = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('The operation is insecure.', 'SecurityError')
      },
    })
    try {
      expect(() => localStorage).toThrow(DOMException)
      wrapper = mountSettings()
      expectRenderedUnsaved(wrapper)
    } finally {
      if (own) Object.defineProperty(globalThis, 'localStorage', own)
      else delete (globalThis as { localStorage?: Storage }).localStorage
    }
  })

  it('SYNC-02.4 Settings says when the remote was written under this name by another device', async () => {
    vi.spyOn(useCurrencyFormatsStore(), 'load').mockResolvedValue()
    vi.spyOn(useBudgetsStore(), 'loadIfAny').mockResolvedValue()
    setDeviceName('Office laptop')
    // Another device, also named "Office laptop", filled the remote; this one never synced.
    const remote = await newMigratedDb()
    const at = '2026-05-21T00:00:00.000Z'
    await seedTag(remote, { id: 'tag000000001', name: 'Home', created: at, updated: at })
    await backend!.setRemote(remote, {
      device: 'Office laptop',
      uploadedAtUtc: at,
      hash: await backend!.hashDatabase(remote),
      migrationVersion: await readSchemaVersion(remote),
    })
    const CLASH =
      "The remote was last written under this device's name by another device. Give each device its own name."
    wrapper = mountSettings()
    expect(wrapper.text()).not.toContain(CLASH)

    const syncNow = wrapper.findAll('button').find((b) => b.text() === 'Sync now')!
    await syncNow.trigger('click')
    await vi.waitFor(() => expect(syncNow.attributes('disabled')).toBeUndefined())
    await flushPromises()

    expect(wrapper.text()).toContain('merged remote changes and uploaded')
    expect(wrapper.text()).toContain(CLASH)
  })

  it('SYNC-03.2 Settings says another tab is syncing, then syncs once that tab is done', async () => {
    vi.spyOn(useCurrencyFormatsStore(), 'load').mockResolvedValue()
    vi.spyOn(useBudgetsStore(), 'loadIfAny').mockResolvedValue()
    let heldElsewhere = true
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: async (
          _name: string,
          _options: LockOptions,
          callback: (lock: Lock | null) => Promise<unknown>,
        ) => callback(heldElsewhere ? null : ({ name: 'moneytracker-sync' } as Lock)),
      },
    })
    try {
      wrapper = mountSettings()
      const press = async () => {
        const syncNow = wrapper!.findAll('button').find((b) => b.text() === 'Sync now')!
        await syncNow.trigger('click')
        await vi.waitFor(() => expect(syncNow.attributes('disabled')).toBeUndefined())
        await flushPromises()
      }
      const TAB = 'Another tab is syncing. Try again when it finishes.'

      await press()
      expect(wrapper.text()).toContain(TAB)
      expect(wrapper.text()).not.toContain('Synced at')

      // The other tab finished (or closed): the browser released its lock.
      heldElsewhere = false
      await press()
      expect(wrapper.text()).not.toContain(TAB)
      expect(wrapper.text()).toContain('first upload to the remote')
    } finally {
      delete (navigator as { locks?: unknown }).locks
    }
  })

  /** Storage that refuses every write from now on; returns the undo. */
  function refuseWrites(): () => void {
    const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
    })
    return () => refuse.mockRestore()
  }

  it('SYNC-01.11 a refused pick of the active provider leaves only the stored provider checked', async () => {
    wrapper = mountSettings()
    const restore = refuseWrites()
    try {
      await wrapper.find('#provider-github').trigger('change')
      await flushPromises()

      const checked = (id: string) => wrapper!.find<HTMLInputElement>(id).element.checked
      expect(checked('#provider-none')).toBe(true)
      expect(checked('#provider-github')).toBe(false)
      const drawn = wrapper
        .findAll('[data-p-checked="true"]')
        .map((r) => r.find('input').attributes('id'))
      expect(drawn).toEqual(['provider-none'])
      expect(wrapper.text()).toContain(REFUSED)
    } finally {
      restore()
    }
  })

  it('SYNC-01.11 a refused provider save shows its message beside the field that failed', async () => {
    wrapper = mountSettings()
    const restore = refuseWrites()
    try {
      const token = wrapper.find<HTMLInputElement>('#gh-token')
      await token.setValue('ghp_typed')
      await token.trigger('blur')
      await flushPromises()

      // Right under the token's row, with the field showing what is stored.
      const row = token.element.closest('div.gap-1')!
      expect(row.nextElementSibling!.textContent!.trim()).toBe(REFUSED)
      expect(token.element.value).toBe('')
      // Once, there: not under the other fields or the provider choice.
      expect(wrapper.findAll('p[role="alert"]').map((a) => a.text())).toEqual([REFUSED])
    } finally {
      restore()
    }
  })

  it('SYNC-01.11 a refused pick of the provider with a token typed shows one message under the choice and the token field goes back to what is stored', async () => {
    wrapper = mountSettings()
    const token = wrapper.find<HTMLInputElement>('#gh-token')
    await token.setValue('ghp_typed')
    const restore = refuseWrites()
    try {
      await wrapper.find('#provider-github').trigger('change')
      await flushPromises()

      // Calls 46 and 52 of the first part: the stored values come back, the one message sits under the Active choice.
      expect(token.element.value).toBe('')
      const alert = wrapper.find('p[role="alert"]').element
      expect(alert.textContent!.trim()).toBe(REFUSED)
      expect(alert.previousElementSibling!.contains(wrapper.find('#provider-github').element)).toBe(
        true,
      )
      expect(wrapper.findAll('p[role="alert"]').map((a) => a.text())).toEqual([REFUSED])
    } finally {
      restore()
    }
  })

  it("TXLIST-17.4 the Settings page of a receiving tab shows the state and the error another tab wrote, even when that tab's upload failed", async () => {
    const channels: BroadcastChannel[] = []
    class Loop {
      onmessage: ((e: MessageEvent) => void) | null = null
      constructor() {
        channels.push(this as unknown as BroadcastChannel)
      }
      addEventListener(_t: string, fn: (e: MessageEvent) => void) {
        this.onmessage = fn
      }
      removeEventListener() {
        this.onmessage = null
      }
      postMessage(data: unknown) {
        for (const c of channels as unknown as Loop[])
          if (c !== this) c.onmessage?.({ data } as MessageEvent)
      }
      close() {}
    }
    vi.stubGlobal('BroadcastChannel', Loop)
    try {
      wrapper = mount(SettingsView, {
        global: {
          plugins: [PrimeVue],
          stubs: { BaseCurrencySetting: true, BudgetSettingsSection: true },
        },
      })
      await flushPromises()
      expect(wrapper.text()).not.toContain('phone-of-another-tab')
      // The other tab's sync merged, its upload failed: it wrote both and announced.
      saveLastKnownRemoteState({
        device: 'phone-of-another-tab',
        uploadedAtUtc: '2026-06-01T00:00:00.000Z',
        hash: 'abcdef123456',
      })
      saveSyncError({ atUtc: '2026-06-01T00:00:01.000Z', message: 'upload refused by the remote' })
      // A second instance stands for the other tab: its own post reaches the page's channel.
      const other = new Loop()
      other.postMessage({ merged: true })
      await flushPromises()

      expect(wrapper.text()).toContain('phone-of-another-tab')
      expect(wrapper.text()).toContain('upload refused by the remote')
    } finally {
      vi.stubGlobal('matchMedia', (q: string) => ({
        matches: false,
        media: q,
        addEventListener: () => {},
        removeEventListener: () => {},
      }))
    }
  })

  it('SYNC-02.4 the name field says each device needs its own name', () => {
    wrapper = mountSettings()
    const help = wrapper.find('#device-name').element.parentElement!.parentElement!.textContent
    expect(help).toContain('Each device needs a name of its own.')
  })

  /** Presses Sync now and waits until the sync is over. */
  async function syncOnce(w: VueWrapper) {
    const syncNow = w.findAll('button').find((b) => b.text() === 'Sync now')!
    await syncNow.trigger('click')
    await vi.waitFor(() => expect(syncNow.attributes('disabled')).toBeUndefined())
    await flushPromises()
    await settle()
  }
  const zoneTitle = () =>
    document.querySelector('[data-zone-shown]')?.closest('[title]')?.getAttribute('title') ?? null

  it('TZ-16.4 TZ-16.5 after a seed whose upload failed, the home time zone shows the seed', async () => {
    stubBrowser()
    vi.spyOn(useCurrencyFormatsStore(), 'load').mockResolvedValue()
    vi.spyOn(useBudgetsStore(), 'loadIfAny').mockResolvedValue()
    backend!.tryUpload = async () => {
      throw new Error('offline')
    }
    wrapper = mount(SettingsView, {
      attachTo: document.body,
      global: {
        plugins: [PrimeVue],
        stubs: { BaseCurrencySetting: true, BudgetSettingsSection: true },
      },
    })
    await settle()
    expect(zoneTitle()).toBe("This device's zone: no home zone is set yet")

    await syncOnce(wrapper)

    expect(wrapper.text()).toContain('offline')
    // The seed is in this device's database, though it never reached the remote.
    expect(await new SyncedSettingsRepository(db!).get(HOME_ZONE)).toMatchObject({ seeded: true })
    expect(useTimeSettingsStore().seeded).toBe(true)
    expect(zoneTitle()).toBe('Taken from the first device that synced')
  })

  it("SYNC-01.16 Sync now to an empty GitHub repository shows the advice to add a first commit, not GitHub's raw answer", async () => {
    vi.spyOn(useCurrencyFormatsStore(), 'load').mockResolvedValue()
    vi.spyOn(useBudgetsStore(), 'loadIfAny').mockResolvedValue()
    const remote = new FakeGitHubRemote({ empty: true })
    githubBackend = new GitHubCsvBackend(
      remote.transport({ repo: 'me/data', branch: 'main', token: 't', path: '' }),
    )
    wrapper = mountSettings()

    await syncOnce(wrapper)

    expect(wrapper.text()).toMatch(
      /Sync failed at .+: The GitHub repository is empty\. Add a first commit on GitHub \(Settings → GitHub → Create a README\), then sync again\./,
    )
    expect(wrapper.text()).not.toContain('409')
    expect(remote.requests.filter((r) => !r.startsWith('GET '))).toEqual([])
  })

  const GITHUB_FORM = { repo: 'me/data', branch: 'main', token: 't' }
  const fakeGitHub = (remote: FakeGitHubRemote) =>
    new GitHubCsvBackend(remote.transport({ ...GITHUB_FORM, path: '' }))

  it('SYNC-01.19 a new user sees no "Create a README" before any sync has failed', async () => {
    saveProviderConfig({ ...loadProviderConfig(), active: 'github', github: GITHUB_FORM })
    wrapper = mountSettings()
    expect(readmeButton(wrapper)).toBeUndefined()
    expect(wrapper.text()).not.toContain(FIRST_COMMIT_HINT)
  })

  it('SYNC-01.19 Sync now to an empty repository shows the line and "Create a README", stores the failure with its repository and branch, and a changed Repository or Branch hides them', async () => {
    vi.spyOn(useCurrencyFormatsStore(), 'load').mockResolvedValue()
    vi.spyOn(useBudgetsStore(), 'loadIfAny').mockResolvedValue()
    saveProviderConfig({ ...loadProviderConfig(), active: 'github', github: GITHUB_FORM })
    githubBackend = fakeGitHub(new FakeGitHubRemote({ empty: true }))
    wrapper = mountSettings()

    await syncOnce(wrapper)

    expect(wrapper.text()).toContain(FIRST_COMMIT_HINT)
    expect(new URL(readmeButton(wrapper)!.attributes('href')!).pathname).toBe('/me/data/new/main')
    expect(loadSyncError()).toMatchObject({
      kind: 'github-empty-repository',
      repo: 'me/data',
      branch: 'main',
    })

    await wrapper.find('#gh-branch').setValue('data')
    expect(readmeButton(wrapper)).toBeUndefined()
    await wrapper.find('#gh-branch').setValue('main')
    expect(readmeButton(wrapper)).toBeDefined()
    await wrapper.find('#gh-repo').setValue('me/other')
    expect(readmeButton(wrapper)).toBeUndefined()
    expect(wrapper.text()).not.toContain(FIRST_COMMIT_HINT)
  })

  it('SYNC-01.19 a successful sync hides "Create a README" again', async () => {
    vi.spyOn(useCurrencyFormatsStore(), 'load').mockResolvedValue()
    vi.spyOn(useBudgetsStore(), 'loadIfAny').mockResolvedValue()
    saveProviderConfig({ ...loadProviderConfig(), active: 'github', github: GITHUB_FORM })
    storeEmptyRepoFailure('me/data')
    githubBackend = fakeGitHub(new FakeGitHubRemote())
    wrapper = mountSettings()
    expect(readmeButton(wrapper)).toBeDefined()

    await syncOnce(wrapper)

    expect(wrapper.text()).not.toContain('Sync failed')
    expect(readmeButton(wrapper)).toBeUndefined()
    expect(loadSyncError()).toBeNull()
  })

  it('SYNC-01.19 a sync that fails for another reason shows no "Create a README"', async () => {
    vi.spyOn(useCurrencyFormatsStore(), 'load').mockResolvedValue()
    vi.spyOn(useBudgetsStore(), 'loadIfAny').mockResolvedValue()
    saveProviderConfig({ ...loadProviderConfig(), active: 'github', github: GITHUB_FORM })
    const remote = new FakeGitHubRemote({ empty: true })
    remote.injectForeignCommit([{ path: 'data/tags-0001.csv', content: 'id,kind,name\n' }])
    githubBackend = fakeGitHub(remote)
    wrapper = mountSettings()

    await syncOnce(wrapper)

    expect(wrapper.text()).toContain('no metadata.json')
    expect(readmeButton(wrapper)).toBeUndefined()
    expect(loadSyncError()?.kind).toBeUndefined()
  })

  it('SYNC-01.19 a later failure of another kind replaces the empty-repository one and hides the button', async () => {
    vi.spyOn(useCurrencyFormatsStore(), 'load').mockResolvedValue()
    vi.spyOn(useBudgetsStore(), 'loadIfAny').mockResolvedValue()
    saveProviderConfig({ ...loadProviderConfig(), active: 'github', github: GITHUB_FORM })
    storeEmptyRepoFailure('me/data')
    const remote = new FakeGitHubRemote({ empty: true })
    remote.injectForeignCommit([{ path: 'data/tags-0001.csv', content: 'id,kind,name\n' }])
    githubBackend = fakeGitHub(remote)
    wrapper = mountSettings()
    expect(readmeButton(wrapper)).toBeDefined()

    await syncOnce(wrapper)

    expect(readmeButton(wrapper)).toBeUndefined()
  })

  it('SYNC-01.19 a stored failure that is malformed, of an unknown kind or without its repository shows no "Create a README"', async () => {
    saveProviderConfig({ ...loadProviderConfig(), github: GITHUB_FORM })
    const key = 'moneytracker.sync.lastSyncError'
    const base = { atUtc: '2026-12-15T10:00:00.000Z', message: 'x' }
    const stored = [
      '{not json',
      '"github-empty-repository"',
      JSON.stringify({ ...base, kind: 'github-empty-repository' }),
      JSON.stringify({ ...base, kind: 'github-empty-repository', repo: 7, branch: 'main' }),
      JSON.stringify({ ...base, kind: 'something-new', repo: 'me/data', branch: 'main' }),
    ]
    for (const raw of stored) {
      localStorage.setItem(key, raw)
      const w = mountSettings()
      expect(readmeButton(w), raw).toBeUndefined()
      w.unmount()
    }
  })

  it("SYNC-01.19 another tab's failed sync, told by the storage event, shows \"Create a README\" here, and its success hides it", async () => {
    saveProviderConfig({ ...loadProviderConfig(), active: 'github', github: GITHUB_FORM })
    wrapper = mountSettings()
    await flushPromises()
    expect(readmeButton(wrapper)).toBeUndefined()
    const key = 'moneytracker.sync.lastSyncError'

    // The other tab's sync found the repository empty: it merged nothing, so no merge is announced.
    storeEmptyRepoFailure('me/data')
    window.dispatchEvent(new StorageEvent('storage', { key, storageArea: localStorage }))
    await flushPromises()
    expect(readmeButton(wrapper)).toBeDefined()

    // A later sync there succeeded and cleared the error.
    localStorage.removeItem(key)
    window.dispatchEvent(new StorageEvent('storage', { key, storageArea: localStorage }))
    await flushPromises()
    expect(readmeButton(wrapper)).toBeUndefined()
  })

  it('SYNC-01.19 a Repository changed while the sync runs does not change the repository the failure is stored for', async () => {
    vi.spyOn(useCurrencyFormatsStore(), 'load').mockResolvedValue()
    vi.spyOn(useBudgetsStore(), 'loadIfAny').mockResolvedValue()
    saveProviderConfig({ ...loadProviderConfig(), active: 'github', github: GITHUB_FORM })
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => (release = r))
    class SlowGitHubBackend extends GitHubCsvBackend {
      override async getMetadata() {
        await gate
        return super.getMetadata()
      }
    }
    githubBackend = new SlowGitHubBackend(
      new FakeGitHubRemote({ empty: true }).transport({ ...GITHUB_FORM, path: '' }),
    )
    wrapper = mountSettings()
    const syncNow = wrapper.findAll('button').find((b) => b.text() === 'Sync now')!
    await syncNow.trigger('click')

    // The field is still editable: the user points it elsewhere, and the setting is saved.
    await wrapper.find('#gh-repo').setValue('me/other')
    await wrapper.find('#gh-repo').trigger('blur')
    release()
    await vi.waitFor(() => expect(syncNow.attributes('disabled')).toBeUndefined())
    await flushPromises()

    expect(loadSyncError()).toMatchObject({ kind: 'github-empty-repository', repo: 'me/data' })
    expect(readmeButton(wrapper)).toBeUndefined()
    await wrapper.find('#gh-repo').setValue('me/data')
    await wrapper.find('#gh-repo').trigger('blur')
    expect(readmeButton(wrapper)).toBeDefined()
  })

  it('SYNC-01.19 Settings renders with no "Create a README" when reading localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    wrapper = mountSettings()
    expect(readmeButton(wrapper)).toBeUndefined()
  })

  it('SYNC-03.10 Sync now to a GitHub repository with data files but no metadata.json names the missing file and the way out, and writes nothing', async () => {
    vi.spyOn(useCurrencyFormatsStore(), 'load').mockResolvedValue()
    vi.spyOn(useBudgetsStore(), 'loadIfAny').mockResolvedValue()
    const remote = new FakeGitHubRemote({ empty: true })
    // Another device's files, with metadata.json deleted on GitHub.
    remote.injectForeignCommit([
      { path: 'README.md', content: '# budget-data\n' },
      { path: 'data/tags-0001.csv', content: 'id,kind,name\n' },
    ])
    const head = remote.headSha()
    githubBackend = new GitHubCsvBackend(
      remote.transport({ repo: 'me/data', branch: 'main', token: 't', path: '' }),
    )
    wrapper = mountSettings()

    await syncOnce(wrapper)

    expect(wrapper.text()).toMatch(
      /Sync failed at .+: The GitHub repository holds data files \(data\/\*\.csv\) but no metadata\.json, so the app can neither merge them nor write over them\. Restore metadata\.json from the repository's history on GitHub, or point Settings → GitHub at another branch or a new repository with a README, then sync again\./,
    )
    expect(remote.requests.filter((r) => !r.startsWith('GET '))).toEqual([])
    expect(remote.headSha()).toBe(head)
  })

  it('SYNC-03.11 Sync now to a bucket with the database file but no sidecar names the missing file and the way out, and writes nothing', async () => {
    vi.spyOn(useCurrencyFormatsStore(), 'load').mockResolvedValue()
    vi.spyOn(useBudgetsStore(), 'loadIfAny').mockResolvedValue()
    const bucket = new FakeBucket()
    const s3 = () =>
      new S3Transport(
        {
          endpoint: 'https://r2.example.com',
          region: 'auto',
          accessKeyId: 'AK',
          secretKey: 'SK',
          bucket: 'moneytracker',
          objectKey: 'moneytracker.sqlite',
        },
        'moneytracker.sqlite',
        'moneytracker.sqlite.json',
        bucket.fetch,
      )
    // Another device's first upload, then its sidecar deleted in the bucket's console.
    const phone = await newMigratedDb()
    const phoneBackend = new SqliteBlobBackend(s3())
    await phoneBackend.getMetadata()
    const phoneMeta = {
      device: 'Phone',
      uploadedAtUtc: '2026-12-01T10:00:00.000Z',
      hash: await phoneBackend.hashDatabase(phone),
      migrationVersion: await readSchemaVersion(phone),
    }
    expect(await phoneBackend.tryUpload(phone, phoneMeta, null)).toBe(true)
    await phone.close()
    bucket.remove('/moneytracker/moneytracker.sqlite.json')
    const phoneFile = bucket.bytesAt('/moneytracker/moneytracker.sqlite')
    const from = bucket.requests.length
    blobBackend = new SqliteBlobBackend(s3())
    wrapper = mountSettings()

    await syncOnce(wrapper)

    expect(wrapper.text()).toMatch(
      /Sync failed at .+: The bucket holds the database file moneytracker\.sqlite but not its metadata file moneytracker\.sqlite\.json, so the app can neither merge it nor write over it\. Restore moneytracker\.sqlite\.json from the bucket's earlier versions if it keeps them, delete moneytracker\.sqlite if a first sync that failed left it there, or point Settings at another bucket or, with S3-compatible, another object key, then sync again\./,
    )
    expect(bucket.writesSince(from)).toEqual([])
    expect(bucket.bytesAt('/moneytracker/moneytracker.sqlite')).toEqual(phoneFile)
  })

  it('SYNC-03.3 TZ-16.5 a sync that found both sides equal and uploaded a seed says so', async () => {
    vi.spyOn(useCurrencyFormatsStore(), 'load').mockResolvedValue()
    vi.spyOn(useBudgetsStore(), 'loadIfAny').mockResolvedValue()
    const remote = await newMigratedDb()
    await backend!.setRemote(remote, {
      device: 'other device',
      uploadedAtUtc: '2026-05-21T00:00:00.000Z',
      hash: await backend!.hashDatabase(db!),
      migrationVersion: await readSchemaVersion(db!),
    })
    wrapper = mountSettings()

    await syncOnce(wrapper)

    expect(wrapper.text()).toContain(
      `set the home time zone to this device's (${zoneName(deviceZone()!)}) and uploaded it.`,
    )
    expect(wrapper.text()).not.toContain('already in sync, nothing to do')

    // A zone picked later is not what that sync did: its line keeps the zone it set.
    await useTimeSettingsStore().setHomeZone('Asia/Tokyo')
    await flushPromises()
    expect(useTimeSettingsStore().homeZone).toBe('Asia/Tokyo')
    expect(wrapper.text()).toContain(
      `set the home time zone to this device's (${zoneName(deviceZone()!)}) and uploaded it.`,
    )
    expect(wrapper.text()).not.toContain("this device's (Tokyo)")
  })

  it('SYNC-14.3 a scanned setup is saved like settings typed by hand: GitHub becomes the provider and the fields show it', async () => {
    providerSaved.mockClear()
    saveProviderConfig({ ...loadProviderConfig(), active: 'none' })
    wrapper = mountSettings()
    wrapper
      .findComponent(ShareAppSetting)
      .vm.$emit('scanned', { repo: 'me/phone-data', branch: 'money', token: 'github_pat_FAKE42' })
    await flushPromises()
    // The one save that typing makes: it rebuilds the backend from what was stored.
    expect(providerSaved).toHaveBeenCalledTimes(1)
    expect(providerSaved.mock.calls[0]![0]).toMatchObject({
      active: 'github',
      github: { repo: 'me/phone-data', branch: 'money', token: 'github_pat_FAKE42' },
    })
    expect(loadProviderConfig().active).toBe('github')
    expect(loadProviderConfig().github).toEqual({
      repo: 'me/phone-data',
      branch: 'money',
      token: 'github_pat_FAKE42',
    })
    expect((wrapper.find('#gh-repo').element as HTMLInputElement).value).toBe('me/phone-data')
    expect((wrapper.find('#gh-branch').element as HTMLInputElement).value).toBe('money')
  })

  it('SYNC-14.3 a refused save of a scanned setup says so beside the scan control, and keeps what was stored', async () => {
    saveProviderConfig({ ...loadProviderConfig(), active: 'none' })
    wrapper = mountSettings()
    const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
    })
    try {
      wrapper
        .findComponent(ShareAppSetting)
        .vm.$emit('scanned', { repo: 'me/phone-data', branch: 'money', token: 'github_pat_FAKE42' })
      await flushPromises()
      expect(wrapper.findComponent(ShareAppSetting).text()).toContain(REFUSED)
    } finally {
      refuse.mockRestore()
    }
    expect(loadProviderConfig().github.repo).not.toBe('me/phone-data')
  })

  const shareButton = (w: VueWrapper) =>
    w.findComponent(ShareAppSetting).findAll('button').find((b) => b.text() === 'Share QR code')!

  it('SYNC-14.1 Share QR code becomes usable as soon as typed settings are saved: token typed last', async () => {
    saveProviderConfig({
      ...loadProviderConfig(),
      active: 'github',
      github: { repo: 'me/data', branch: 'main', token: '' },
    })
    wrapper = mountSettings()
    expect(shareButton(wrapper).attributes('disabled')).toBeDefined()
    expect(wrapper.findComponent(ShareAppSetting).text()).toContain('Fill in the GitHub repository and token')
    await wrapper.find('#gh-token').setValue('github_pat_FAKE42')
    await wrapper.find('#gh-token').trigger('blur')
    await flushPromises()
    expect(shareButton(wrapper).attributes('disabled')).toBeUndefined()
    expect(wrapper.findComponent(ShareAppSetting).text()).not.toContain('Fill in the GitHub repository')
  })

  it('SYNC-14.1 Share QR code becomes usable as soon as typed settings are saved: GitHub picked first, repository typed last', async () => {
    saveProviderConfig({ ...loadProviderConfig(), active: 'none' })
    wrapper = mountSettings()
    await wrapper.find('#provider-github').setValue(true)
    await wrapper.find('#provider-github').trigger('change')
    await wrapper.find('#gh-token').setValue('github_pat_FAKE42')
    await wrapper.find('#gh-token').trigger('blur')
    await flushPromises()
    expect(shareButton(wrapper).attributes('disabled')).toBeDefined()
    await wrapper.find('#gh-repo').setValue('me/data')
    await wrapper.find('#gh-repo').trigger('blur')
    await flushPromises()
    expect(shareButton(wrapper).attributes('disabled')).toBeUndefined()
  })
})
