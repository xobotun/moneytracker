import { ref, type Ref } from 'vue'
import { getAppliedRatesRepository, getRateService } from '@/db/init'
import { RateTable } from '@/money/rates'

type Pair = readonly [string, string]
type Pairs = readonly Pair[]

/** Days whose rates are resolved over the network at the same time. */
const MAX_DAYS_AT_ONCE = 2

interface DayState {
  table: RateTable
  /** Pairs already asked for, in the order given. */
  seen: Set<string>
  /** Pairs asked for but not yet ensured. */
  pending: Pair[]
  /** Whether the day holds a slot (queued or running). */
  queued: boolean
}

/**
 * Exchange-rate tables for the days the Transactions list shows. `need` shows a
 * day's stored rates at once (each pair's newest rate on or before the day: a
 * display fallback, never stored), then resolves the day's pairs through the
 * RateService in the background and reloads the table when it wrote rows. At
 * most two days are resolved at a time; the rest wait their turn. A failure is
 * logged and leaves the stored table. Offline needs no special case: the
 * service downloads nothing then. `version` changes whenever any table does.
 *
 * Needs no component lifecycle, so it works in plain tests as well as in setup.
 */
export function useDayRates(): {
  tableFor(day: string): RateTable
  need(day: string, pairs: Pairs): void
  version: Ref<number>
} {
  const version = ref(0)
  const days = new Map<string, DayState>()
  const waiting: string[] = []
  let running = 0

  function tableFor(day: string): RateTable {
    void version.value // subscribe the caller
    return days.get(day)?.table ?? RateTable.empty
  }

  async function load(day: string, state: DayState): Promise<void> {
    try {
      const rows = await getAppliedRatesRepository().listNewestRates(day)
      state.table = RateTable.fromApplied(rows)
      version.value++
    } catch (e) {
      console.warn(`Could not read the exchange rates for ${day}.`, e)
    }
  }

  async function resolve(day: string, state: DayState): Promise<void> {
    while (state.pending.length > 0) {
      const pairs = state.pending.splice(0)
      try {
        if ((await getRateService().ensure(day, pairs)) > 0) await load(day, state)
      } catch (e) {
        console.warn(`Could not resolve the exchange rates for ${day}.`, e)
      }
    }
  }

  function pump(): void {
    while (running < MAX_DAYS_AT_ONCE && waiting.length > 0) {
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
    state.queued = true
    waiting.push(day)
    pump()
  }

  function need(day: string, pairs: Pairs): void {
    let state = days.get(day)
    const isNew = !state
    if (!state) {
      state = { table: RateTable.empty, seen: new Set(), pending: [], queued: false }
      days.set(day, state)
    }
    let added = false
    for (const pair of pairs) {
      const key = `${pair[0]}|${pair[1]}`
      if (state.seen.has(key)) continue
      state.seen.add(key)
      state.pending.push(pair)
      added = true
    }
    const loaded = isNew ? load(day, state) : Promise.resolve()
    if (!added) return
    // A day already queued or running picks the new pairs up by itself.
    if (!state.queued) {
      state.queued = true
      void loaded.then(() => {
        waiting.push(day)
        pump()
      })
    }
  }

  return { tableFor, need, version }
}
