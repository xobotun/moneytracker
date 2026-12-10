import { useAccountsStore } from './stores/accounts'
import { useCurrencyFormatsStore } from './stores/currencyFormats'
import { useTagsStore } from './stores/tags'
import { useTransactionsStore } from './stores/transactions'

// A sync that merged rows into this device's database leaves every store that
// cached them stale, and every other open tab too (TXLIST-17.4): the tab that
// merged reads again (`readAgainAfterSync`) and tells the others
// (`announceMerge`), who read again as well (`listenForMerges`). The message
// carries no data: a tab reads what it needs from the database itself.

const CHANNEL_NAME = 'moneytracker-sync'

/**
 * Tells the open Transactions list and the stores that a merge may have
 * changed their rows: the list re-reads when the transactions store's
 * `revision` goes up, then the accounts (balances), the tags, the currency
 * formats and, when there are any, the budgets are read again. A store that
 * fails to read is logged, the others still read.
 */
export async function readAgainAfterSync(): Promise<void> {
  const reads: [string, () => Promise<unknown>][] = [
    ['accounts', () => useAccountsStore().load()],
    ['tags', () => useTagsStore().load()],
    ['currency formats', () => useCurrencyFormatsStore().load()],
    // Imported when needed, as main.ts does: the budgets store and its engine stay out of the first bundle.
    ['budgets', async () => (await import('./stores/budgets')).useBudgetsStore().loadIfAny()],
  ]
  const started = reads.map(([, read]) => read())
  // The list re-reads once the balances and tags it shows are in, so a row that came with a new tag does not flash without it.
  await Promise.allSettled(started.slice(0, 2))
  useTransactionsStore().markChanged()
  const results = await Promise.allSettled(started)
  results.forEach((result, i) => {
    if (result.status === 'rejected') {
      console.warn(`Could not read the ${reads[i]![0]} again after the sync.`, result.reason)
    }
  })
}

// One channel object per document serves the posts and the listener, so a tab
// is not told about its own merge (a channel never hears its own posts).
let shared: BroadcastChannel | null = null
let listeners = 0

function channel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null
  try {
    return (shared ??= new BroadcastChannel(CHANNEL_NAME))
  } catch {
    // The browser refuses one (a sandboxed page): the app works, its tabs just do not tell each other.
    return null
  }
}

function closeIfUnused(): void {
  if (listeners > 0 || shared === null) return
  shared.close()
  shared = null
}

/** Tells the app's other open tabs that a merge committed into the database they share. */
export function announceMerge(): void {
  try {
    channel()?.postMessage({ merged: true })
  } catch {
    // A closed channel or a browser that refuses: the other tabs read again when next shown.
  }
  closeIfUnused()
}

/**
 * Reads again (`onMerge`, by default `readAgainAfterSync`) when another tab
 * announces a merge. Does nothing without BroadcastChannel. The returned
 * function stops this listener and closes the channel once none is left.
 */
export function listenForMerges(onMerge: () => Promise<void> = readAgainAfterSync): () => void {
  const bc = channel()
  if (bc === null) return () => {}
  listeners++
  const handler = () => {
    onMerge().catch((e) => console.warn('Could not read again after a merge in another tab.', e))
  }
  bc.addEventListener('message', handler)
  let active = true
  return () => {
    if (!active) return
    active = false
    bc.removeEventListener('message', handler)
    listeners--
    closeIfUnused()
  }
}
