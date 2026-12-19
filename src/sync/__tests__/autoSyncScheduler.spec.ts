import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SYNC_AFTER_CHANGE_MS,
  isMetered,
  startAutoSyncScheduler,
  type AutoSyncScheduler,
  type NetworkConnection,
} from '../autoSyncScheduler'

// When the app syncs on its own (MTKR-354): the scheduler over fake timers, a fake page and a sync
// that only records when it ran. The sync itself, the lock and the database hook are tested in
// syncRunner.spec.ts and localChange.spec.ts.

const START = new Date('2026-12-19T10:00:00.000Z').getTime()

class FakeConnection extends EventTarget implements NetworkConnection {
  constructor(
    public saveData: boolean,
    public type: string,
  ) {
    super()
  }
}

interface Options {
  provider?: boolean
  onLine?: boolean
  connection?: NetworkConnection
  /** Each sync runs until the test ends it (`syncs[i].end()`); otherwise it ends at once. */
  hold?: boolean
}

function harness(options: Options = {}) {
  const doc = Object.assign(new EventTarget(), {
    visibilityState: 'visible' as DocumentVisibilityState,
  })
  const win = new EventTarget()
  const nav = { onLine: options.onLine ?? true, connection: options.connection }
  let provider = options.provider ?? true
  let tell: () => void = () => {}
  /** Each sync's start, in seconds after START. */
  const syncs: { at: number; end: (worked?: boolean) => void }[] = []
  let active = 0
  let mostAtOnce = 0
  const busy: boolean[] = []
  const scheduler: AutoSyncScheduler = startAutoSyncScheduler({
    sync: () =>
      new Promise<boolean>((resolve) => {
        active++
        mostAtOnce = Math.max(mostAtOnce, active)
        const end = (worked = true) => {
          active--
          resolve(worked)
        }
        // In whole seconds: each event dispatched moves a faked clock on by 1 ms (frozenClockEvents).
        syncs.push({ at: Math.floor((Date.now() - START) / 1000), end })
        if (!options.hold) end()
      }),
    hasProvider: () => provider,
    watchChanges: (onChange) => {
      tell = onChange
      return () => {
        tell = () => {}
      }
    },
    onBusy: (b) => busy.push(b),
    doc,
    win,
    nav,
  })
  return {
    scheduler,
    syncs,
    busy,
    nav,
    mostAtOnce: () => mostAtOnce,
    /** A local change was written. */
    change: () => tell(),
    /** The tab goes to the background, or comes back. */
    show: (state: DocumentVisibilityState) => {
      doc.visibilityState = state
      doc.dispatchEvent(new Event('visibilitychange'))
    },
    online: () => {
      nav.onLine = true
      win.dispatchEvent(new Event('online'))
    },
    setProvider: (on: boolean) => {
      provider = on
    },
  }
}

/** Moves the clock on by `ms`, running every timer and promise due meanwhile. */
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)

describe('the automatic sync scheduler (SYNC-13)', () => {
  let stop: (() => void) | null = null

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(START)
  })

  afterEach(() => {
    stop?.()
    stop = null
    vi.useRealTimers()
  })

  function start(options?: Options) {
    const h = harness(options)
    stop = () => h.scheduler.stop()
    return h
  }

  it('SYNC-13.1 a change syncs 60 s after the last write: each write within the 60 s starts the wait again', async () => {
    const h = start()
    h.scheduler.opened() // the sync at the app open: 10:00:00
    await wait(0)
    h.change() // 10:00:00
    await wait(20_000)
    h.change() // 10:00:20
    await wait(20_000)
    h.change() // 10:00:40
    await wait(SYNC_AFTER_CHANGE_MS - 1)
    expect(h.syncs).toHaveLength(1)

    await wait(1)
    expect(h.syncs.map((s) => s.at)).toEqual([0, 100]) // then 10:01:40, once
    await wait(10 * 60_000)
    expect(h.syncs).toHaveLength(2)
  })

  it('SYNC-13.1 a sync started meanwhile takes the changes along: the 60 s wait is dropped', async () => {
    const h = start()
    h.scheduler.opened()
    await wait(0)
    await wait(40_000)
    h.change()
    await wait(20_000)
    h.show('hidden')
    h.show('visible') // 60 s after the open sync: the tab-return sync runs, taking the change
    await wait(0)
    expect(h.syncs.map((s) => s.at)).toEqual([0, 60])
    await wait(10 * 60_000)
    expect(h.syncs).toHaveLength(2)
  })

  it('SYNC-13.2 the app syncs once when it has opened, and not before', async () => {
    const h = start()
    await wait(5 * 60_000)
    expect(h.syncs).toHaveLength(0)
    expect(h.busy).toEqual([true]) // the chip waits for the sync at the start

    h.scheduler.opened()
    await wait(0)
    expect(h.syncs.map((s) => s.at)).toEqual([300])
    expect(h.busy).toEqual([true, false])
    await wait(10 * 60_000)
    expect(h.syncs).toHaveLength(1)
  })

  it('SYNC-13.2 a trigger before the first page has shown waits for it: the app open runs one sync for all', async () => {
    const h = start()
    h.show('hidden')
    h.show('visible') // the app opened in a background tab, brought to the front while it loads
    h.change()
    await wait(2_000)
    expect(h.syncs).toHaveLength(0)

    h.scheduler.opened() // 2 s: the first page has shown its content
    await wait(10 * 60_000)
    expect(h.syncs.map((s) => s.at)).toEqual([2])
  })

  it('SYNC-13.3 the tab returning syncs, at most once every 30 s since the last automatic sync began', async () => {
    const h = start()
    h.scheduler.opened() // 0 s
    await wait(10_000)
    h.show('hidden')
    h.show('visible') // 10 s after the last one: nothing
    await wait(25_000)
    h.show('hidden')
    expect(h.syncs).toHaveLength(1)
    h.show('visible') // 35 s: syncs
    await wait(29_000)
    h.show('hidden')
    h.show('visible') // 29 s after that: nothing
    await wait(0)

    expect(h.syncs.map((s) => s.at)).toEqual([0, 35])
  })

  it('SYNC-13.3 the tab going to the background syncs nothing', async () => {
    const h = start()
    h.show('hidden')
    await wait(60_000)
    h.show('hidden')
    expect(h.syncs).toHaveLength(0)
  })

  it('SYNC-13.4 offline nothing syncs; once the browser is online, the sync that was due runs once', async () => {
    const h = start({ onLine: false })
    h.scheduler.opened()
    h.change()
    await wait(SYNC_AFTER_CHANGE_MS)
    h.show('hidden')
    h.show('visible')
    await wait(0)
    expect(h.syncs).toHaveLength(0)
    expect(h.busy[h.busy.length - 1]).toBe(false) // nothing is about to run: the chip may show

    h.online()
    await wait(0)
    expect(h.syncs.map((s) => s.at)).toEqual([60])
    h.online() // nothing was due any more
    await wait(0)
    expect(h.syncs).toHaveLength(1)
  })

  it('SYNC-13.4 coming online with nothing due syncs nothing', async () => {
    const h = start()
    h.online()
    await wait(0)
    expect(h.syncs).toHaveLength(0)
  })

  it('SYNC-13.5 never on a metered connection; once it is not metered, the sync that was due runs', async () => {
    const connection = new FakeConnection(true, 'wifi') // Data Saver on
    const h = start({ connection })
    h.scheduler.opened()
    h.change()
    await wait(SYNC_AFTER_CHANGE_MS)
    h.show('hidden')
    h.show('visible')
    await wait(0)
    expect(h.syncs).toHaveLength(0)

    connection.saveData = false
    connection.type = 'cellular' // still metered
    connection.dispatchEvent(new Event('change'))
    await wait(0)
    expect(h.syncs).toHaveLength(0)

    connection.type = 'wifi'
    connection.dispatchEvent(new Event('change'))
    await wait(0)
    expect(h.syncs).toHaveLength(1)
  })

  it('SYNC-13.5 a connection is metered with Data Saver on or when cellular; a browser that tells nothing is not', () => {
    expect(isMetered({ saveData: true, type: 'wifi' })).toBe(true)
    expect(isMetered({ saveData: false, type: 'cellular' })).toBe(true)
    expect(isMetered({ saveData: false, type: 'wifi' })).toBe(false)
    expect(isMetered({ saveData: false })).toBe(false) // desktop Chrome: no type
    expect(isMetered({})).toBe(false)
    expect(isMetered(undefined)).toBe(false) // Firefox, Safari: no navigator.connection
  })

  it('SYNC-13.6 with no provider set nothing syncs on its own, and a change starts no timer', async () => {
    const h = start({ provider: false })
    h.scheduler.opened()
    h.change()
    expect(vi.getTimerCount()).toBe(0)
    await wait(2 * 60_000)
    h.show('hidden')
    h.show('visible')
    h.online()
    await wait(0)
    expect(h.syncs).toHaveLength(0)
    expect(h.busy[h.busy.length - 1]).toBe(false)

    // Set in Settings later: the next trigger syncs.
    h.setProvider(true)
    h.change()
    await wait(SYNC_AFTER_CHANGE_MS)
    expect(h.syncs).toHaveLength(1)
  })

  it('SYNC-13.8 a change whose 60 s end during a sync runs one more sync right after it, never two at once', async () => {
    const h = start({ hold: true })
    h.scheduler.opened()
    await wait(0)
    expect(h.syncs).toHaveLength(1)

    h.change()
    await wait(SYNC_AFTER_CHANGE_MS) // due while the first still runs
    h.change()
    await wait(SYNC_AFTER_CHANGE_MS)
    expect(h.syncs).toHaveLength(1)

    await wait(5_000)
    h.syncs[0]!.end()
    await wait(0)
    expect(h.syncs.map((s) => s.at)).toEqual([0, 125]) // one more, right after
    h.syncs[1]!.end()
    await wait(10 * 60_000)
    expect(h.syncs).toHaveLength(2)
    expect(h.mostAtOnce()).toBe(1)
  })

  it('SYNC-13.8 the tab returning during a long sync runs one more after it', async () => {
    const h = start({ hold: true })
    h.scheduler.opened()
    await wait(40_000)
    h.show('hidden')
    h.show('visible')
    await wait(0)
    expect(h.syncs).toHaveLength(1)

    h.syncs[0]!.end()
    await wait(0)
    expect(h.syncs.map((s) => s.at)).toEqual([0, 40])
    h.syncs[1]!.end()
    await wait(0)
    expect(h.mostAtOnce()).toBe(1)
    expect(h.busy[h.busy.length - 1]).toBe(false)
  })

  it('SYNC-13.8 a sync that fails lets the next trigger sync', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    let calls = 0
    const scheduler = startAutoSyncScheduler({
      sync: async () => {
        calls++
        if (calls === 1) throw new Error('network')
        return true
      },
      hasProvider: () => true,
      watchChanges: () => () => {},
      doc: Object.assign(new EventTarget(), { visibilityState: 'visible' as const }),
      win: new EventTarget(),
      nav: { onLine: true },
    })
    stop = () => scheduler.stop()
    scheduler.opened()
    await wait(0)
    scheduler.opened()
    await wait(0)
    expect(calls).toBe(2)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('SYNC-13.8 a sync that fails is due again: it runs once the browser is back online, 30 s after it began at the earliest', async () => {
    const h = start({ hold: true })
    h.scheduler.opened()
    await wait(0)
    h.syncs[0]!.end(true) // the sync at the app open
    h.change()
    await wait(SYNC_AFTER_CHANGE_MS) // 60 s: the change's sync starts, and the network drops
    h.syncs[1]!.end(false)
    await wait(10_000)
    h.online() // 70 s, 10 s after it began: postponed
    h.online() // told twice: still one retry
    await wait(19_900) // (each event moves the faked clock on by 1 ms)
    expect(h.syncs).toHaveLength(2)

    await wait(100) // 90 s, 30 s after it began: no further event needed
    expect(h.syncs.map((s) => s.at)).toEqual([0, 60, 90])
    h.syncs[2]!.end(true)
    await wait(60_000)
    h.online() // nothing is due any more
    await wait(10 * 60_000)
    expect(h.syncs).toHaveLength(3)
  })

  it('SYNC-13.8 a sync that fails as the network drops is retried when the network is back 20 s later, then nothing more', async () => {
    const h = start({ hold: true })
    h.scheduler.opened()
    await wait(0)
    h.syncs[0]!.end(true)
    h.change() // 0 s
    await wait(SYNC_AFTER_CHANGE_MS)
    h.nav.onLine = false // 60 s: the Wi-Fi drops during the change's sync
    h.syncs[1]!.end(false)
    await wait(20_000)
    h.online() // 80 s: back
    await wait(10 * 60_000) // left alone, the tab in front
    expect(h.syncs.map((s) => s.at)).toEqual([0, 60, 90])
  })

  it('SYNC-13.1 stop drops a pending change and every listener', async () => {
    const h = start()
    h.change()
    h.scheduler.stop()
    await wait(SYNC_AFTER_CHANGE_MS)
    h.show('visible')
    h.online()
    h.scheduler.opened()
    await wait(0)
    expect(h.syncs).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
  })
})
