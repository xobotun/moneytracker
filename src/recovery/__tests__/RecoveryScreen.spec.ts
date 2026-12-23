import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { button, settle, stubBrowser } from '@/components/tags/__tests__/dom'
import { loadProviderConfig, saveLoadAgainStep, saveProviderConfig } from '@/sync/localState'

// The screen the app shows instead of itself (MTKR-388, APP-13.1, APP-13.6, APP-13.7).

const calls = vi.hoisted(() => ({
  swapDamagedDatabase: vi.fn(async () => {}),
  syncIntoFreshDatabase: vi.fn(async (): Promise<unknown> => ({ kind: 'synced', outcome: {} })),
  endLoadAgain: vi.fn(),
  requestLoadAgain: vi.fn(),
  restartApp: vi.fn(),
  reloadPage: vi.fn(),
}))
vi.mock('@/recovery/loadAgain', () => ({
  swapDamagedDatabase: calls.swapDamagedDatabase,
  syncIntoFreshDatabase: calls.syncIntoFreshDatabase,
  endLoadAgain: calls.endLoadAgain,
}))
vi.mock('@/recovery/requestLoadAgain', () => ({
  requestLoadAgain: calls.requestLoadAgain,
  requestStartEmpty: vi.fn(),
}))
vi.mock('@/recovery/startMode', () => ({
  restartApp: calls.restartApp,
  reloadPage: calls.reloadPage,
}))
vi.mock('@/recovery/exportFiles', () => ({
  exportRepairFile: vi.fn(async () => {}),
  optionalRepairFiles: vi.fn(async () => ({ importFile: false, keptAtUtc: null })),
}))

import RecoveryScreen from '../RecoveryScreen.vue'

let wrapper: VueWrapper | null = null

async function show(props: {
  mode: 'failed' | 'repair' | 'load-again'
  error?: string
  step?: 'swap' | 'sync' | 'empty'
}) {
  wrapper = mount(RecoveryScreen, { attachTo: document.body, global: { plugins: [PrimeVue] }, props })
  await settle()
}

const text = () => (document.body.textContent ?? '').replace(/\s+/g, ' ')

function connectGitHub(): void {
  const config = loadProviderConfig()
  config.active = 'github'
  config.github.repo = 'someone/money-data'
  config.github.token = 'github_pat_invented'
  saveProviderConfig(config)
}

beforeEach(() => {
  stubBrowser()
  localStorage.clear()
  for (const f of Object.values(calls)) f.mockClear()
  calls.syncIntoFreshDatabase.mockResolvedValue({ kind: 'synced', outcome: {} })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('the startup error screen (APP-13.1)', () => {
  it('APP-13.1 a failed start shows its error and offers Reload, exporting the database file and loading the data again', async () => {
    connectGitHub()
    await show({ mode: 'failed', error: 'file is not a database' })

    expect(text()).toContain("Moneytracker couldn't start")
    expect(text()).toContain('file is not a database')
    button('Export the database file')
    button('Load again from the remote')
    button('Reload').click()
    expect(calls.reloadPage).toHaveBeenCalledOnce()
  })

  it('APP-13.1 the repair screen leads back to the app', async () => {
    await show({ mode: 'repair' })
    expect(text()).toContain('Database repair')
    button('Export the database file')
    button('Back to the app').click()
    expect(calls.restartApp).toHaveBeenCalledOnce()
  })
})

describe('a Load again under way (APP-13.6, APP-13.7)', () => {
  it('APP-13.7 keeps the damaged file, syncs into the fresh database, then opens the app', async () => {
    saveLoadAgainStep('swap')
    await show({ mode: 'load-again', step: 'swap' })

    expect(calls.swapDamagedDatabase).toHaveBeenCalledOnce()
    expect(calls.syncIntoFreshDatabase).toHaveBeenCalledOnce()
    expect(calls.swapDamagedDatabase.mock.invocationCallOrder[0]!).toBeLessThan(
      calls.syncIntoFreshDatabase.mock.invocationCallOrder[0]!,
    )
    expect(text()).toContain('Your data is loaded. Opening the app…')
    expect(calls.restartApp).toHaveBeenCalledOnce()
  })

  it('APP-13.7 a sync that failed says why and that the database stays empty; Try again syncs again without a second swap, and the app can open without the data', async () => {
    calls.syncIntoFreshDatabase.mockResolvedValueOnce({
      kind: 'failed',
      error: { atUtc: '2026-12-02T09:00:00.000Z', message: 'Failed to fetch' },
    })
    await show({ mode: 'load-again', step: 'swap' })

    expect(text()).toContain('Could not load your data from the remote: Failed to fetch')
    expect(text()).toContain('stays empty until a sync works')
    expect(calls.restartApp).not.toHaveBeenCalled()

    button('Try again').click()
    await settle()
    expect(calls.swapDamagedDatabase).toHaveBeenCalledOnce()
    expect(calls.syncIntoFreshDatabase).toHaveBeenCalledTimes(2)
    expect(calls.restartApp).toHaveBeenCalledOnce()
  })

  it('APP-13.6 a swap that failed deletes nothing and offers to open the app, which ends the Load again', async () => {
    calls.swapDamagedDatabase.mockRejectedValueOnce(new Error('The quota has been exceeded.'))
    await show({ mode: 'load-again', step: 'swap' })

    expect(text()).toContain('Could not replace the damaged database: The quota has been exceeded.')
    expect(calls.syncIntoFreshDatabase).not.toHaveBeenCalled()
    button('Open the app').click()
    expect(calls.endLoadAgain).toHaveBeenCalledOnce()
    expect(calls.restartApp).toHaveBeenCalledOnce()
  })

  it('APP-13.8 Start with an empty database keeps the damaged file, syncs nothing, then opens the app', async () => {
    await show({ mode: 'load-again', step: 'empty' })

    expect(text()).toContain('Starting with an empty database')
    expect(calls.swapDamagedDatabase).toHaveBeenCalledWith(undefined, 'end')
    expect(calls.syncIntoFreshDatabase).not.toHaveBeenCalled()
    expect(calls.restartApp).toHaveBeenCalledOnce()
  })

  it('APP-13.7 a start at the sync step skips the swap', async () => {
    await show({ mode: 'load-again', step: 'sync' })
    expect(calls.swapDamagedDatabase).not.toHaveBeenCalled()
    expect(calls.syncIntoFreshDatabase).toHaveBeenCalledOnce()
  })
})
