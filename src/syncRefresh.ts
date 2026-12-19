// A sync that merged rows into this device's database leaves every store that
// cached them stale, and every other open tab too (TXLIST-17.4): the tab that
// merged reads again (`readAgainAfterSync`) and tells the others
// (`announceMerge`), who read again as well (`listenForMerges`). The message
// carries no data: a tab reads what it needs from the database itself. The
// merging tab tells the others only once its own re-read has settled, the
// budget counts it rewrites included (`runOneSync`'s `readAgain`, `src/sync/syncRunner.ts`), so
// they read settled rows. The same channel tells the other tabs of a local change
// (`announceLocalChange`), so each arms its automatic sync (SYNC-13.14).

const CHANNEL_NAME = 'moneytracker-sync'

/**
 * Tells the open Transactions list and the stores that a merge may have
 * changed their rows: the list re-reads when the transactions store's
 * `revision` goes up, and an open edit of a transaction reads its row again
 * when its `mergeRevision` does (TXN-12.8), then the accounts (balances), the tags, the currency
 * formats, the time settings (the home zone) and, when there are any, the budgets are read again. A store that
 * fails to read is logged, the others still read.
 */
export async function readAgainAfterSync(): Promise<void> {
  // A tag merge can no longer be undone: the remote may hold it now, and an Undo written
  // with the old stamps would lose to it (TAGS-15.3). Dropped before the tags are read again.
  ;(await import('./stores/tags')).useTagsStore().dropMergeUndo()
  const reads: [string, () => Promise<unknown>][] = [
    // Imported when needed, as main.ts does: the stores and the budgets engine stay out of the first bundle.
    ['accounts', async () => (await import('./stores/accounts')).useAccountsStore().load()],
    ['tags', async () => (await import('./stores/tags')).useTagsStore().load()],
    [
      'currency formats',
      async () => (await import('./stores/currencyFormats')).useCurrencyFormatsStore().load(),
    ],
    ['budgets', async () => (await import('./stores/budgets')).useBudgetsStore().loadIfAny()],
    // A home zone set on another device, or seeded by this sync, is the import's fallback from now on.
    [
      'time settings',
      async () => (await import('./stores/timeSettings')).useTimeSettingsStore().hydrate(),
    ],
  ]
  const started = reads.map(([, read]) => read())
  // The list re-reads once the balances and tags it shows are in, so a row that came with a new tag does not flash without it.
  // It is one more read among the others: a chunk that fails to load is logged and skips only the list.
  const list = Promise.allSettled(started.slice(0, 2)).then(async () =>
    (await import('./stores/transactions')).useTransactionsStore().markChanged(),
  )
  const all: [string, Promise<unknown>][] = [
    ...reads.map(([name], i): [string, Promise<unknown>] => [name, started[i]!]),
    ['list', list],
  ]
  const results = await Promise.allSettled(all.map(([, p]) => p))
  results.forEach((result, i) => {
    if (result.status === 'rejected') {
      console.warn(`Could not read the ${all[i]![0]} again after the sync.`, result.reason)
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

/** Posts `message` to the app's other open tabs, if the browser lets it. */
function post(message: { merged: true } | { changed: true }): void {
  try {
    channel()?.postMessage(message)
  } catch {
    // A closed channel or a browser that refuses: the other tabs read again when next shown.
  }
  closeIfUnused()
}

/** Tells the app's other open tabs that a merge committed into the database they share. */
export function announceMerge(): void {
  post({ merged: true })
}

/**
 * Tells the app's other open tabs that this tab wrote a local change to the database they share,
 * so each arms its automatic sync: the change still goes if this tab is closed before its own
 * sync (SYNC-13.14).
 */
export function announceLocalChange(): void {
  post({ changed: true })
}

/** Calls `heard` on each message of `kind` another tab posts; see `listenForMerges`. */
function listen(kind: 'merged' | 'changed', heard: () => void): () => void {
  const bc = channel()
  if (bc === null) return () => {}
  listeners++
  const handler = (e: MessageEvent) => {
    if ((e.data as Record<string, unknown> | null)?.[kind] === true) heard()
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

/**
 * Reads again (`onMerge`, by default `readAgainAfterSync`) when another tab
 * announces a merge. Does nothing without BroadcastChannel. The returned
 * function stops this listener and closes the channel once none is left.
 */
export function listenForMerges(onMerge: () => Promise<void> = readAgainAfterSync): () => void {
  return listen('merged', () => {
    onMerge().catch((e) => console.warn('Could not read again after a merge in another tab.', e))
  })
}

/** Calls `onChange` when another tab announces a local change (`announceLocalChange`). */
export function listenForLocalChanges(onChange: () => void): () => void {
  return listen('changed', onChange)
}
