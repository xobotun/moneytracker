import { afterEach, describe, expect, it, vi } from 'vitest'
import { showRecoveryInstead } from '../showRecovery'

// What main.ts does when a start fails (MTKR-388, APP-13.1): the app it had mounted goes, and the
// recovery screen takes its place; should the screen fail to load, the plain startup error does.

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('showRecoveryInstead (APP-13.1)', () => {
  it('APP-13.1 unmounts the app a failed start had mounted, then shows the recovery screen in its container', async () => {
    const container = document.createElement('div')
    const order: string[] = []
    const app = { unmount: vi.fn(() => order.push('unmount')) }
    const mountRecoveryScreen = vi.fn(() => order.push('mount'))

    await showRecoveryInstead(container, { mode: 'failed', error: 'file is not a database' }, app, async () => ({
      mountRecoveryScreen,
    }))

    expect(order).toEqual(['unmount', 'mount'])
    expect(mountRecoveryScreen).toHaveBeenCalledWith(container, {
      mode: 'failed',
      error: 'file is not a database',
    })
  })

  it('APP-13.1 a recovery screen that cannot load leaves the plain startup error with the reason', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const container = document.createElement('div')

    await showRecoveryInstead(container, { mode: 'failed', error: 'file is not a database' }, null, async () => {
      throw new Error('Failed to fetch dynamically imported module')
    })

    expect(container.textContent).toContain("Moneytracker couldn't start")
    expect(container.textContent).toContain('file is not a database')
  })
})
