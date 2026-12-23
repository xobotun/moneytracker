import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { button, settle, stubBrowser } from '@/components/tags/__tests__/dom'
import { loadProviderConfig, saveLoadAgainStep, saveProviderConfig } from '@/sync/localState'

// The screen the app shows instead of itself (MTKR-388, APP-13.1, APP-13.6, APP-13.7).

const calls = vi.hoisted(() => ({
  continueLoadAgain: vi.fn(
    async (_deps?: unknown, onPhase?: (phase: 'swapping' | 'syncing') => void): Promise<unknown> => {
      onPhase?.('swapping')
      onPhase?.('syncing')
      return { kind: 'synced', outcome: {} }
    },
  ),
  endLoadAgain: vi.fn(),
  requestLoadAgain: vi.fn(),
  restartApp: vi.fn(),
  reloadPage: vi.fn(),
}))
vi.mock('@/recovery/loadAgain', () => ({
  continueLoadAgain: calls.continueLoadAgain,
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

describe('a Load again under way (APP-13.6, APP-13.7, APP-13.8)', () => {
  it('APP-13.7 runs what is left of the Load again, then opens the app', async () => {
    saveLoadAgainStep('swap')
    await show({ mode: 'load-again', step: 'swap' })

    expect(calls.continueLoadAgain).toHaveBeenCalledOnce()
    expect(text()).toContain('Your data is loaded. Opening the app…')
    expect(calls.restartApp).toHaveBeenCalledOnce()
  })

  it('APP-13.7 when another tab finished the Load again while this one waited, the app opens', async () => {
    calls.continueLoadAgain.mockResolvedValueOnce({ kind: 'finished-elsewhere' })
    await show({ mode: 'load-again', step: 'sync' })
    expect(calls.restartApp).toHaveBeenCalledOnce()
  })

  it('APP-13.7 a sync that failed says why and that the database stays empty; Try again runs again, and the app can open without the data', async () => {
    calls.continueLoadAgain.mockResolvedValueOnce({
      kind: 'failed',
      error: { atUtc: '2026-12-02T09:00:00.000Z', message: 'Failed to fetch' },
    })
    await show({ mode: 'load-again', step: 'swap' })

    expect(text()).toContain('Could not load your data from the remote: Failed to fetch')
    expect(text()).toContain('stays empty until a sync works')
    expect(calls.restartApp).not.toHaveBeenCalled()

    button('Try again').click()
    await settle()
    expect(calls.continueLoadAgain).toHaveBeenCalledTimes(2)
    expect(calls.restartApp).toHaveBeenCalledOnce()
  })

  it('APP-13.6 a swap that failed deletes nothing and offers to open the app, which ends the Load again', async () => {
    calls.continueLoadAgain.mockResolvedValueOnce({
      kind: 'swap-failed',
      message: 'The quota has been exceeded.',
    })
    await show({ mode: 'load-again', step: 'swap' })

    expect(text()).toContain('Could not replace the damaged database: The quota has been exceeded.')
    button('Open the app').click()
    expect(calls.endLoadAgain).toHaveBeenCalledOnce()
    expect(calls.restartApp).toHaveBeenCalledOnce()
  })

  it('APP-13.8 Start with an empty database says so, and opens the app once done', async () => {
    calls.continueLoadAgain.mockResolvedValueOnce({ kind: 'emptied' })
    await show({ mode: 'load-again', step: 'empty' })

    expect(text()).toContain('Starting with an empty database')
    expect(text()).toContain('The empty database is ready. Opening the app…')
    expect(calls.restartApp).toHaveBeenCalledOnce()
  })

  it('APP-13.7 with no sync provider to load from, it says so and offers to open the app', async () => {
    calls.continueLoadAgain.mockResolvedValueOnce({ kind: 'not-run' })
    await show({ mode: 'load-again', step: 'sync' })
    expect(text()).toContain('No sync provider is set up on this device')
    button('Open the app').click()
    expect(calls.endLoadAgain).toHaveBeenCalledOnce()
  })
})
