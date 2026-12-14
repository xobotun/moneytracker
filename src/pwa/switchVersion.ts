/** How long Reload waits for the new version to take over before it reloads the page anyway. */
export const TAKE_OVER_WAIT_MS = 1000

type Worker = Pick<ServiceWorker, 'state' | 'addEventListener' | 'removeEventListener'>
type Container = Pick<ServiceWorkerContainer, 'controller' | 'addEventListener' | 'removeEventListener'>

export interface SwitchOptions {
  /** The app's registration as the plugin handed it over; undefined until then. */
  registration: { readonly waiting: Worker | null } | undefined
  /** `navigator.serviceWorker`; undefined where the browser has none. */
  container: Container | undefined
  /** Tells the waiting worker to take over: the plugin's `updateServiceWorker`. */
  skipWaiting: () => Promise<unknown>
  reload?: () => void
  waitMs?: number
}

/**
 * Reload's switch to the new version (APP-05.7, MTKR-301): the page reloads once, never again.
 * - No worker waits any more: the page reloads at once. On a page no worker controls (the first
 *   visit, or a hard reload with Ctrl+F5) the new worker activates by itself once no page uses the
 *   old one, and a plain reload opens the page under it.
 * - A page a worker controls: the waiting worker is told to take over, and the plugin reloads the
 *   page when it does (`controllerchange`). When it has not within `waitMs`, the page reloads anyway.
 * - A page no worker controls, with a worker waiting: the worker is told to take over, but the
 *   plugin never reloads such a page. Nothing claims it ('prompt' sets no `clientsClaim`), so no
 *   `controllerchange` comes, and the plugin reloads only when workbox-window's `isUpdate` says a
 *   worker controlled the page when it registered (vite-plugin-pwa issue #789). So the page reloads
 *   itself once the worker is activated, or after `waitMs`; reloading earlier would open it under
 *   the old worker again.
 * Returns what stops the wait, for the notice's unmount.
 */
export function switchToNewVersion(options: SwitchOptions): () => void {
  const {
    registration,
    container,
    skipWaiting,
    reload = () => location.reload(),
    waitMs = TAKE_OVER_WAIT_MS,
  } = options
  // undefined: the registration is not known yet, so a worker may still wait.
  const waiting = registration ? registration.waiting : undefined
  const controlled = Boolean(container?.controller)
  if (waiting === null) {
    reload()
    return () => {}
  }

  let done = false
  const timer = setTimeout(reloadOnce, waitMs)
  function stop(): void {
    done = true
    clearTimeout(timer)
    waiting?.removeEventListener('statechange', onState)
    container?.removeEventListener('controllerchange', onControllerChange)
  }
  function reloadOnce(): void {
    if (done) return
    stop()
    reload()
  }
  function onState(): void {
    if (waiting?.state === 'activated') reloadOnce()
  }
  function onControllerChange(): void {
    // On a page a worker controlled when the plugin registered, the plugin reloads it.
    if (controlled) stop()
    else reloadOnce()
  }

  if (!controlled) waiting?.addEventListener('statechange', onState)
  container?.addEventListener('controllerchange', onControllerChange)
  void skipWaiting()
  return stop
}

export interface KeepOptions {
  /** `navigator.serviceWorker`; undefined where the browser has none. */
  container: Pick<ServiceWorkerContainer, 'addEventListener' | 'removeEventListener'> | undefined
  /** Whether a form holds unsaved changes (`hasUnsavedWork`). */
  hasUnsavedWork: () => boolean
  /** Whether this page's own Reload started the switch. */
  switching: () => boolean
  /** The page was kept: the notice is to show, whatever Later did. */
  onKept: () => void
  reload?: () => void
  everyMs?: number
}

/** How often a page kept for its unsaved work looks whether that work is saved or closed. */
export const HELD_CHECK_EVERY_MS = 500

/**
 * Another tab's Reload (APP-05.8, MTKR-309). One tab's Reload makes the new worker take over every
 * page the old one controlled, and each such page hears `controllerchange`. vite-plugin-pwa then
 * reloads it, whichever tab pressed Reload: in 'prompt' mode `useRegisterSW` adds a `controlling`
 * listener to workbox-window that calls `window.location.reload()` when `event.isUpdate`
 * (vite-plugin-pwa 1.2.0, client/build/register.ts), and no option turns it off. This listener
 * is a capturing one, so it runs before workbox-window's, whenever either was added. While a form
 * holds unsaved changes and the page did not press Reload itself, it stops the event there: the
 * plugin never hears it and the page stays, form and text included, and `onKept` shows the
 * notice. The page then reloads by itself once nothing is unsaved any more (`hasUnsavedWork`
 * turns false, looked at every `everyMs`: a Save closes its form only once the row is written),
 * or on its own Reload, behind the same guard, whichever comes first. With nothing unsaved, the
 * plugin reloads the page at once, as before. The call (MTKR-309): no page stays on the old
 * version under the new worker, which has dropped the old files, so the old version can no
 * longer open a page it had not loaded yet. Returns what removes the listener and the checks.
 */
export function keepUnsavedWorkOnTakeOver(options: KeepOptions): () => void {
  const {
    container,
    hasUnsavedWork,
    switching,
    onKept,
    reload = () => location.reload(),
    everyMs = HELD_CHECK_EVERY_MS,
  } = options
  let timer: ReturnType<typeof setInterval> | undefined
  function stopChecks(): void {
    clearInterval(timer)
    timer = undefined
  }
  function check(): void {
    // The page's own Reload, pressed once nothing was unsaved, reloads it.
    if (switching()) return stopChecks()
    if (hasUnsavedWork()) return
    stopChecks()
    reload()
  }
  function onControllerChange(event: Event): void {
    if (switching() || !hasUnsavedWork()) return
    event.stopImmediatePropagation()
    onKept()
    timer ??= setInterval(check, everyMs)
  }
  container?.addEventListener('controllerchange', onControllerChange, { capture: true })
  return () => {
    stopChecks()
    container?.removeEventListener('controllerchange', onControllerChange, { capture: true })
  }
}
