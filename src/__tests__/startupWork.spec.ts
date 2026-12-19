import { describe, expect, it, vi } from 'vitest'
import { afterFirstPage, holdStartupWork, startAppWide } from '../startupWork'

// The automatic sync `startAppWide` installs (SYNC-13) hears the app's database: a stand-in here.
const app = vi.hoisted(() => {
  const stopWrites = vi.fn()
  return { stopWrites, db: { onWrite: vi.fn(() => stopWrites) } }
})
vi.mock('../db/init', () => ({ getDatabase: () => app.db, getSyncBackend: () => null }))

const ready = { isReady: () => Promise.resolve() }

/** Lets every queued task run. */
async function drain() {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('afterFirstPage', () => {
  it('starts once the router is ready when no page holds the work', async () => {
    let started = false
    let open!: () => void
    const router = { isReady: () => new Promise<void>((resolve) => (open = resolve)) }
    void afterFirstPage(router).then(() => (started = true))
    await drain()
    expect(started).toBe(false)
    open()
    await drain()
    expect(started).toBe(true)
  })

  it('waits for every page holding the work, and a second release does nothing', async () => {
    const releaseList = holdStartupWork()
    const releaseOther = holdStartupWork()
    let started = false
    void afterFirstPage(ready).then(() => (started = true))
    await drain()
    releaseList()
    releaseList()
    await drain()
    expect(started).toBe(false)
    releaseOther()
    await drain()
    expect(started).toBe(true)
  })

  it('starts even when the first navigation failed', async () => {
    let started = false
    const failed = { isReady: () => Promise.reject(new Error('Failed to fetch a page')) }
    void afterFirstPage(failed).then(() => (started = true))
    await drain()
    expect(started).toBe(true)
  })

  it('a hold let go before the router is ready holds nothing', async () => {
    holdStartupWork()()
    let started = false
    void afterFirstPage(ready).then(() => (started = true))
    await drain()
    expect(started).toBe(true)
  })
})

describe('startAppWide', () => {
  /** A closed Select inside a dialog; Escape typed in it, with the document's own listener counting. */
  function escapeInClosedSelect(): number {
    document.body.innerHTML =
      '<div role="dialog" data-pc-name="dialog"><div data-pc-name="select"><span role="combobox" aria-expanded="false"></span></div></div>'
    let heard = 0
    const count = () => heard++
    document.addEventListener('keydown', count)
    // The Select stops the key itself, as PrimeVue's does.
    const select = document.querySelector('[data-pc-name="select"]')!
    select.addEventListener('keydown', (e) => e.stopPropagation())
    document
      .querySelector('[role="combobox"]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }))
    document.removeEventListener('keydown', count)
    document.body.innerHTML = ''
    return heard
  }

  it('startAppWide installs the Escape handling and its stop removes it', () => {
    expect(escapeInClosedSelect()).toBe(0)
    const stop = startAppWide()
    expect(escapeInClosedSelect()).toBe(1)
    stop()
    expect(escapeInClosedSelect()).toBe(0)
  })

  it('startAppWide starts again after a stop, and a repeated stop does nothing', () => {
    const first = startAppWide()
    first()
    first()
    expect(escapeInClosedSelect()).toBe(0)
    const second = startAppWide()
    expect(escapeInClosedSelect()).toBe(1)
    second()
    expect(escapeInClosedSelect()).toBe(0)
  })

  it('startAppWide: overlapping calls keep the Escape handling until the last stop, and a stop runs once', () => {
    const first = startAppWide()
    const second = startAppWide()
    first()
    first() // again: must not end the second's install
    expect(escapeInClosedSelect()).toBe(1)
    second()
    expect(escapeInClosedSelect()).toBe(0)
  })
  it('startAppWide listens for merges; its stop closes the channel', () => {
    const closed = vi.fn()
    const added = vi.fn()
    class Channel {
      addEventListener = added
      removeEventListener = vi.fn()
      close = closed
    }
    vi.stubGlobal('BroadcastChannel', Channel)
    try {
      const first = startAppWide()
      const second = startAppWide()
      // Two per install: merges (TXLIST-17.4) and other tabs' local changes (SYNC-13.14).
      expect(added).toHaveBeenCalledTimes(4)
      first()
      first() // again: must not close the second's channel
      expect(closed).not.toHaveBeenCalled()
      second()
      expect(closed).toHaveBeenCalledOnce()
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('TXLIST-17.4 startAppWide keeps the Escape handling and stops it when the merge listener throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.resetModules()
    vi.doMock('../syncRefresh', () => ({
      listenForMerges: () => {
        throw new Error('no channel')
      },
    }))
    try {
      const fresh = await import('../startupWork')
      let stop: () => void = () => {}
      expect(() => (stop = fresh.startAppWide())).not.toThrow()
      expect(escapeInClosedSelect()).toBe(1)
      stop()
      expect(escapeInClosedSelect()).toBe(0)
      expect(warn).toHaveBeenCalled()
    } finally {
      vi.doUnmock('../syncRefresh')
      vi.resetModules()
      warn.mockRestore()
    }
  })

  it('SYNC-13.1 startAppWide installs the automatic sync over the app database, and its stop removes it', () => {
    app.db.onWrite.mockClear()
    app.stopWrites.mockClear()
    const stop = startAppWide()
    expect(app.db.onWrite).toHaveBeenCalledOnce()
    stop()
    expect(app.stopWrites).toHaveBeenCalledOnce()
  })

  it('TXLIST-17.4 startAppWide installs when BroadcastChannel refuses to open', () => {
    vi.stubGlobal(
      'BroadcastChannel',
      class {
        constructor() {
          throw new Error('SecurityError')
        }
      },
    )
    try {
      let stop: () => void = () => {}
      expect(() => (stop = startAppWide())).not.toThrow()
      expect(escapeInClosedSelect()).toBe(1)
      stop()
      expect(escapeInClosedSelect()).toBe(0)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
