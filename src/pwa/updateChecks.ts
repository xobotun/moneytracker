/** How often a long-open tab looks for a new version of the app (APP-05.6). */
export const UPDATE_CHECK_EVERY_MS = 60 * 60 * 1000

/**
 * Asks the service worker's registration for a new version when the page is shown again and every
 * hour. A failed check (offline, a server error) is dropped without a message: nothing changes
 * for the user. Returns what stops it.
 */
export function startUpdateChecks(
  registration: { update(): Promise<unknown> },
  doc: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'> = document,
  everyMs: number = UPDATE_CHECK_EVERY_MS,
): () => void {
  function check(): void {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    registration.update().catch(() => {})
  }
  function onVisible(): void {
    if (doc.visibilityState === 'visible') check()
  }
  doc.addEventListener('visibilitychange', onVisible)
  const timer = setInterval(check, everyMs)
  return () => {
    doc.removeEventListener('visibilitychange', onVisible)
    clearInterval(timer)
  }
}
