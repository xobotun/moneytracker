import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { stubBrowser } from '@/components/tags/__tests__/dom'
import { saveLoadAgainStep } from '@/sync/localState'
import { startMode } from '../startMode'
import { mountRecoveryScreen } from '../mountRecoveryScreen'

// What the app shows at its start (MTKR-388, APP-13.1): `main.ts` asks `startMode` before the
// database opens, and shows `mountRecoveryScreen` instead of the app when a start fails.

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('startMode (APP-13.1)', () => {
  it('APP-13.1 opens the app, the repair screen at ?repair, and a Load again under way whatever the address', () => {
    expect(startMode('')).toEqual({ kind: 'app' })
    expect(startMode('?repair')).toEqual({ kind: 'repair' })
    saveLoadAgainStep('swap')
    expect(startMode('')).toEqual({ kind: 'load-again', step: 'swap' })
    saveLoadAgainStep('sync')
    expect(startMode('?repair')).toEqual({ kind: 'load-again', step: 'sync' })
    saveLoadAgainStep('empty')
    expect(startMode('')).toEqual({ kind: 'load-again', step: 'empty' })
  })
})

describe('mountRecoveryScreen (APP-13.1)', () => {
  it('APP-13.1 replaces what the container holds with the startup error screen and its repair actions', async () => {
    stubBrowser()
    const container = document.createElement('div')
    container.innerHTML = '<p>the app, half started</p>'
    document.body.appendChild(container)

    mountRecoveryScreen(container, { mode: 'failed', error: 'database disk image is malformed' })
    await flushPromises()

    const text = container.textContent ?? ''
    expect(text).not.toContain('the app, half started')
    expect(text).toContain("Moneytracker couldn't start")
    expect(text).toContain('database disk image is malformed')
    const labels = [...container.querySelectorAll('button')].map((b) => b.textContent?.trim())
    expect(labels).toContain('Export the database file')
    expect(labels).toContain('Reload')
  })
})
