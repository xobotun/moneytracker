import { nextTick } from 'vue'
import type { Router } from 'vue-router'
import { installSelectEscape } from './composables/selectEscape'
import { listenForMerges } from './syncRefresh'
import { installAutoSync } from './autoSync'

// Background work the app starts at startup (the budgets' first load, main.ts)
// waits until the page it opened on has shown its content, so its reads queue
// on the database lock behind the page's own (final review I3). A page that
// reads much as it opens holds that work until its content is on screen
// (`holdStartupWork`: the Transactions page, until its first rows); any other
// page lets it start once mounted.

const holds = new Set<symbol>()
let waiting: (() => void)[] = []

/**
 * Holds the startup's background work until the returned function is called
 * (calling it again does nothing). A page takes it as it is set up, and lets
 * go once its content is on screen, or when it is unmounted first.
 */
export function holdStartupWork(): () => void {
  const hold = Symbol('page')
  holds.add(hold)
  return () => {
    if (!holds.delete(hold) || holds.size > 0) return
    const ready = waiting
    waiting = []
    for (const resolve of ready) resolve()
  }
}

/**
 * Resolves once the page the app opened on has shown its content: after the
 * router's first navigation and the page's mount, once no page holds the
 * work, in a task of its own (after the page's render). A first navigation
 * that failed (a page's code not fetched) shows nothing to wait for: the
 * work starts all the same.
 */
export async function afterFirstPage(router: Pick<Router, 'isReady'>): Promise<void> {
  await router.isReady().catch(() => undefined)
  await nextTick() // the page opened on is mounted: one that holds the work holds it now
  if (holds.size > 0) await new Promise<void>((resolve) => waiting.push(resolve))
  await new Promise((resolve) => setTimeout(resolve, 0))
}

/**
 * Installs the wiring that belongs to the whole app, not to a page: Escape on a
 * closed Select closes its dialog (`installSelectEscape`, APP-08.5), a merge
 * another tab announces is read again (`listenForMerges`, TXLIST-17.4), and the
 * app syncs on its own (`installAutoSync`, SYNC-13; its sync at the app's start
 * is `syncAtAppOpen`, which `main.ts` calls once the first page is shown).
 * `main.ts` calls it after mounting, and the journey tests call it too, so they
 * run the same wiring. The returned function undoes it all.
 */
export function startAppWide(): () => void {
  // One install that fails must not skip the others or leave them without a stop.
  const stops: (() => void)[] = []
  for (const install of [installSelectEscape, listenForMerges, installAutoSync]) {
    try {
      stops.push(install())
    } catch (e) {
      console.warn('An app-wide listener could not be installed.', e)
    }
  }
  let active = true
  return () => {
    if (!active) return
    active = false
    for (const stop of stops) {
      try {
        stop()
      } catch (e) {
        console.warn('An app-wide listener could not be stopped.', e)
      }
    }
  }
}
