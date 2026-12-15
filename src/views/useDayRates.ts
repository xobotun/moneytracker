import { getCurrentScope, onScopeDispose, shallowReactive } from 'vue'
import { getAppliedRatesRepository, getRateService } from '@/db/init'
import { RateTable } from '@/money/rates'

type Pair = readonly [string, string]
type Pairs = readonly Pair[]

/** Days whose rates are resolved over the network at the same time. */
const MAX_DAYS_AT_ONCE = 2

interface DayState {
  /** Pairs already asked for, in the order given. */
  seen: Set<string>
  /** Pairs asked for but not yet ensured. */
  pending: Pair[]
  /** Pairs whose last ensure threw or wrote nothing: asked again when the browser comes back online. */
  unresolved: Pair[]
  /** Pairs asked for again on `online` and still without the day's rate: not asked a second time (RATES-08.4, once per visit). */
  retried: Set<string>
  /** Pairs whose last ask threw or could not download a file it needed: the next ask on `online` does not spend the once-per-visit ask (RATES-08.6, RATES-08.11). */
  failed: Set<string>
  /** Whether the day holds a slot (queued or running). */
  queued: boolean
  /** A new visit asked again for pairs: the next ensure may download the day's files again (RATES-08.12). */
  again: boolean
}

/**
 * Exchange-rate tables for the days the Transactions list shows. `need` shows a
 * day's stored rates at once (each pair's newest rate on or before the day: a
 * display fallback, never stored), then resolves the day's pairs through the
 * RateService in the background and reloads the table when it wrote rows. At
 * most two days are resolved at a time; the rest wait their turn. A failure is
 * logged and leaves the stored table. Offline needs no special case: the
 * service downloads nothing then. A pair whose ensure threw or wrote nothing
 * is asked again when the browser comes back online, inside a scope (RATES-08.4: the rates
 * store does the same for the rest of the app); a resolved one never is.
 *
 * `tableFor` is reactive per day: a reader wakes only when its own day's table
 * changes, so rates filling in redraw that day's rows, not the whole list.
 *
 * Works without a component (plain tests). Inside one, or any effect scope, it
 * stops with the scope: the waiting days are dropped and late results ignored;
 * an ensure already running may finish, but nothing new starts.
 */
export function useDayRates(): {
  tableFor(day: string): RateTable
  need(day: string, pairs: Pairs): void
  show(shown: ReadonlyMap<string, Pairs>, options?: { newDay?: boolean }): void
} {
  // Shallow: the tables are replaced, never changed in place.
  const tables = shallowReactive(new Map<string, RateTable>())
  const days = new Map<string, DayState>()
  const waiting: string[] = []
  let running = 0
  let disposed = false

  onScopeDispose(() => {
    disposed = true
    waiting.length = 0
    if (typeof window !== 'undefined') window.removeEventListener('online', onOnline)
  }, true)

  function tableFor(day: string): RateTable {
    return tables.get(day) ?? RateTable.empty
  }

  async function load(day: string): Promise<void> {
    try {
      const rows = await getAppliedRatesRepository().listNewestRates(day)
      if (!disposed) tables.set(day, RateTable.fromApplied(rows))
    } catch (e) {
      console.warn(`Could not read the exchange rates for ${day}.`, e)
    }
  }

  async function resolve(day: string, state: DayState): Promise<void> {
    while (!disposed && state.pending.length > 0) {
      const pairs = state.pending.splice(0)
      const again = state.again
      state.again = false
      try {
        const written = await (again
          ? getRateService().ensure(day, pairs, { again: true })
          : getRateService().ensure(day, pairs))
        if (written > 0 && !disposed) await load(day)
      } catch (e) {
        console.warn(`Could not resolve the exchange rates for ${day}.`, e)
        // A batch can write some pairs before it throws: what the table now holds counts.
        if (!disposed) await load(day)
        if (!disposed) settle(day, state, pairs, true)
        continue
      }
      // `ensure` counts the rows it wrote, and writes none for a pair that already holds its
      // rate: so a pair is resolved when the day's table holds a rate dated that day.
      if (!disposed) settle(day, state, pairs, false)
    }
  }

  /**
   * Sorts the pairs just ensured: one holding a rate dated the day is resolved, unless its ask
   * could not download a file it needed (the service resolves on a failed download; RATES-08.11).
   * Another is unresolved, asked again on `online`, unless that ask on `online` already gave no
   * rate of the day without failing: it is not asked a third time (`threw`, or a failed download,
   * asks again).
   */
  function settle(day: string, state: DayState, pairs: Pairs, threw: boolean): void {
    const table = tableFor(day)
    for (const pair of pairs) {
      const unread = !threw && getRateService().lastAskFailed(day, pair[0], pair[1])
      if (!unread && table.source(pair[0], pair[1])?.date === day) continue
      const key = `${pair[0]}|${pair[1]}`
      if (threw || unread) {
        state.failed.add(key)
        state.retried.delete(key)
      } else if (state.retried.has(key)) continue
      state.unresolved.push(pair)
    }
  }

  function pump(): void {
    while (!disposed && running < MAX_DAYS_AT_ONCE && waiting.length > 0) {
      const day = waiting.shift()!
      const state = days.get(day)!
      running++
      void resolve(day, state).finally(() => {
        running--
        state.queued = false
        // Pairs added just after the loop ended.
        if (state.pending.length > 0) enqueue(day, state)
        pump()
      })
    }
  }

  function enqueue(day: string, state: DayState): void {
    if (disposed) return
    state.queued = true
    waiting.push(day)
    pump()
  }

  /** The browser is back online: every day asks again for the pairs that did not resolve. */
  function onOnline(): void {
    if (disposed) return
    getRateService().forgetFailures()
    for (const [day, state] of days) {
      const again = state.unresolved.splice(0)
      for (const pair of again) {
        state.seen.delete(`${pair[0]}|${pair[1]}`)
        const key = `${pair[0]}|${pair[1]}`
        // An ask after a failed one is not the visit's one ask: only an ask that did not fail spends it.
        if (!state.failed.delete(key)) state.retried.add(key)
      }
      if (again.length > 0) add(day, state, again, Promise.resolve())
    }
  }
  // Without a scope nothing would remove it: such a use (a plain test) retries nothing.
  if (getCurrentScope() && typeof window !== 'undefined') window.addEventListener('online', onOnline)

  function need(day: string, pairs: Pairs): void {
    if (disposed) return
    let state = days.get(day)
    const isNew = !state
    if (!state) {
      state = { seen: new Set(), pending: [], unresolved: [], retried: new Set(), failed: new Set(), queued: false, again: false }
      days.set(day, state)
    }
    add(day, state, pairs, isNew ? load(day) : Promise.resolve())
  }

  /** Days that were shown and have left the list since: coming back is a new visit (RATES-08.12). */
  const away = new Set<string>()

  /**
   * The days the list shows now, with their pairs. A day that was shown, left the list (a filter,
   * another page) and is shown again starts a new visit, and so does every shown day when the
   * device's day changed (`newDay`): a pair that holds only an earlier day's rate is asked again,
   * once more, the day's stored table is read again (another writer may have stored its own rate
   * meanwhile) and the service may download the day's files again (RATES-08.12). Showing the same
   * days again, a redraw, asks nothing new, so the reset follows a real change, never rendering.
   */
  function show(shown: ReadonlyMap<string, Pairs>, options: { newDay?: boolean } = {}): void {
    if (disposed) return
    for (const day of days.keys()) if (!shown.has(day)) away.add(day)
    for (const [day, pairs] of shown) {
      const state = days.get(day)
      const returned = away.delete(day)
      const visit = returned || options.newDay === true
      if (state && visit && !state.queued && resetPairs(day, state, pairs)) {
        state.again = true
        add(day, state, pairs, load(day))
        continue
      }
      need(day, pairs)
    }
  }

  /** Forgets that the pairs without their own day's rate were asked; true when it forgot any. */
  function resetPairs(day: string, state: DayState, pairs: Pairs): boolean {
    const table = tableFor(day)
    let reset = false
    for (const pair of pairs) {
      const key = `${pair[0]}|${pair[1]}`
      if (!state.seen.has(key) || table.source(pair[0], pair[1])?.date === day) continue
      reset = true
      state.seen.delete(key)
      state.retried.delete(key)
      state.failed.delete(key)
      const at = state.unresolved.findIndex((p) => p[0] === pair[0] && p[1] === pair[1])
      if (at >= 0) state.unresolved.splice(at, 1)
    }
    return reset
  }

  /** Queues the pairs not asked for yet; `loaded` is the day's stored table being read. */
  function add(day: string, state: DayState, pairs: Pairs, loaded: Promise<void>): void {
    let added = false
    for (const pair of pairs) {
      const key = `${pair[0]}|${pair[1]}`
      if (state.seen.has(key)) continue
      state.seen.add(key)
      state.pending.push(pair)
      added = true
    }
    if (!added) return
    // A day already queued or running picks the new pairs up by itself.
    if (!state.queued) {
      state.queued = true
      void loaded.then(() => enqueue(day, state))
    }
  }

  return { tableFor, need, show }
}
