// When the app syncs on its own (SYNC-13, MTKR-354; Pavel, 2026-12-19: "60
// seconds after an edit – and whenever the tab opens"). Pure scheduling: what a
// sync is, whether a provider is set and how local changes are heard come in
// as dependencies, so the rules are tested with fake timers and no database.

/** A local change is uploaded this long after the last write (SYNC-13.1). */
export const SYNC_AFTER_CHANGE_MS = 60 * 1000

/** The tab returning syncs at most once in this time, counted from the last automatic sync's start (SYNC-13.3). */
export const SYNC_ON_RETURN_EVERY_MS = 30 * 1000

/** The Network Information API's part the app reads (Chromium only; absent elsewhere). */
export interface NetworkConnection {
  /** The user asked to save data (Data Saver, Lite mode). */
  saveData?: boolean
  /** The kind of connection: `cellular`, `wifi`, `ethernet`, … (Android and ChromeOS only). */
  type?: string
  addEventListener?(type: 'change', listener: () => void): void
  removeEventListener?(type: 'change', listener: () => void): void
}

/**
 * True on a connection the browser says is metered: Data Saver on, or a cellular one (SYNC-13.5).
 * Roaming is not told to a web page; a browser that tells nothing counts as not metered.
 */
export function isMetered(connection: NetworkConnection | null | undefined): boolean {
  return !!connection && (connection.saveData === true || connection.type === 'cellular')
}

type Listening = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>

export interface AutoSyncEnv {
  /**
   * Runs one sync and resolves once it has ended, waiting for another tab's first: false when it
   * failed (it is then due again once the browser is online), else true.
   */
  sync: () => Promise<boolean>
  /** True while a sync provider is set. */
  hasProvider: () => boolean
  /** Calls `onChange` after each local change (`watchLocalChanges`); returns what stops it. */
  watchChanges: (onChange: () => void) => () => void
  /** Told when the scheduler becomes busy or idle (`autoSyncBusy`). */
  onBusy?: (busy: boolean) => void
  doc?: Listening & { visibilityState: DocumentVisibilityState }
  win?: Listening
  nav?: { onLine?: boolean; connection?: NetworkConnection }
  now?: () => number
}

export interface AutoSyncScheduler {
  /** The app has opened and shown its first page: sync once (SYNC-13.2). */
  opened(): void
  /** Stops every timer and listener; a sync running goes on to its end. */
  stop(): void
}

/**
 * Starts the automatic sync:
 * - a local change syncs `SYNC_AFTER_CHANGE_MS` after the last one (SYNC-13.1);
 * - `opened()` syncs once (SYNC-13.2), and the tab returning to the foreground syncs, at most once
 *   per `SYNC_ON_RETURN_EVERY_MS` (SYNC-13.3);
 * - nothing runs while no provider is set (SYNC-13.6); offline or on a metered connection the
 *   sync is due and runs once the browser is online on a connection that is not metered
 *   (SYNC-13.4, SYNC-13.5);
 * - one sync at a time: a trigger while one runs makes one more run right after it (SYNC-13.8);
 *   one that fails is due again, and runs when the browser comes online or the connection changes.
 *
 * Busy (`onBusy`) from the start until the sync `opened()` asks for has ended, and while a sync
 * waits or runs.
 */
export function startAutoSyncScheduler(env: AutoSyncEnv): AutoSyncScheduler {
  const doc = env.doc ?? document
  const win = env.win ?? window
  const nav: { onLine?: boolean; connection?: NetworkConnection } =
    env.nav ??
    (typeof navigator === 'undefined'
      ? {}
      : (navigator as Navigator & { connection?: NetworkConnection }))
  const now = env.now ?? (() => Date.now())

  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let running = false
  /** A trigger came while a sync ran: run one more after it. */
  let again = false
  /** A sync was asked for but could not run (offline, metered): run it when it can. */
  let due = false
  /** The last automatic sync's start, for the tab-return throttle. */
  let lastStart: number | null = null
  /** Until the sync asked for at the app's start has ended. */
  let opening = true
  let busy: boolean | null = null

  function tellBusy(): void {
    const next = !stopped && (opening || running)
    if (next === busy) return
    busy = next
    env.onBusy?.(next)
  }

  function cancelTimer(): void {
    clearTimeout(timer)
    timer = undefined
  }

  /** Why a sync may not run now: `never` with no provider, `later` offline or metered. */
  function hold(): 'never' | 'later' | null {
    if (!env.hasProvider()) return 'never'
    if (nav.onLine === false || isMetered(nav.connection)) return 'later'
    return null
  }

  function request(): void {
    if (stopped) return
    // The sync about to run takes every change written so far: their writes come before its reads.
    cancelTimer()
    if (running) {
      again = true
      return
    }
    void loop()
  }

  async function loop(): Promise<void> {
    running = true
    tellBusy()
    try {
      do {
        again = false
        const held = hold()
        if (held !== null) {
          due = held === 'later'
          break
        }
        due = false
        lastStart = now()
        try {
          // A sync that failed (the network dropped meanwhile) is due again: the changes it was
          // to take, whose wait it ended, go once the browser is back online.
          due = !(await env.sync())
        } catch (e) {
          due = true
          console.warn('The automatic sync failed.', e)
        }
      } while (again && !stopped)
    } finally {
      running = false
      opening = false
      tellBusy()
    }
  }

  function onChange(): void {
    if (stopped || !env.hasProvider()) return
    cancelTimer()
    timer = setTimeout(() => {
      timer = undefined
      request()
    }, SYNC_AFTER_CHANGE_MS)
  }

  function onVisibility(): void {
    if (doc.visibilityState !== 'visible') return
    if (lastStart !== null && now() - lastStart < SYNC_ON_RETURN_EVERY_MS) return
    request()
  }

  // A sync that failed is due as well, and a phone's connection tells `change` often: one that
  // keeps failing (a revoked token) is tried at most once per `SYNC_ON_RETURN_EVERY_MS` this way.
  function onNetwork(): void {
    if (!due) return
    if (lastStart !== null && now() - lastStart < SYNC_ON_RETURN_EVERY_MS) return
    request()
  }

  const stopChanges = env.watchChanges(onChange)
  doc.addEventListener('visibilitychange', onVisibility)
  win.addEventListener('online', onNetwork)
  nav.connection?.addEventListener?.('change', onNetwork)
  tellBusy()

  return {
    opened(): void {
      if (stopped) return
      request()
    },
    stop(): void {
      if (stopped) return
      stopped = true
      cancelTimer()
      stopChanges()
      doc.removeEventListener('visibilitychange', onVisibility)
      win.removeEventListener('online', onNetwork)
      nav.connection?.removeEventListener?.('change', onNetwork)
      tellBusy()
    },
  }
}
