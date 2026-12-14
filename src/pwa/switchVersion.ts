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
 * Reload's switch to the new version (APP-05.4, MTKR-301): the page reloads once, never again.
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
