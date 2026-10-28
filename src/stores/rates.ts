import { shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { getAppliedRatesRepository, getRateService } from '@/db/init'
import { todayLocal } from '@/money/dates'
import { RateTable } from '@/money/rates'

type Pairs = readonly (readonly [string, string])[]

/**
 * The exchange rates for showing amounts in the base currency: each pair's
 * newest applied rate up to today — today's once resolved; until then, or
 * when today has none, the last one before, whatever its age (rates rarely
 * move much in a few days). The table is re-read from `applied_rates` at once
 * and after each change, like the write-through stores; the rates themselves
 * are resolved and fetched in the background by the RateService. "Today" is
 * the device's date at the time of each call.
 */
export const useRatesStore = defineStore('rates', () => {
  const table = shallowRef(RateTable.empty)
  // The pairs last asked for, so a refresh can resolve them for a new day.
  let pairs: Pairs = []
  let catchingUp: Promise<void> | null = null
  listenForReconnect()

  async function load(): Promise<void> {
    const rows = await getAppliedRatesRepository().listNewestRates(todayLocal())
    table.value = RateTable.fromApplied(rows)
  }

  /**
   * Shows the stored rates at once, then resolves today's rate for each pair
   * (fetching what is missing, unless offline) and shows each as soon as it
   * is written. Rejects with the first failure once every pair is done.
   */
  async function ensure(wanted: Pairs): Promise<void> {
    pairs = wanted
    await load()
    const service = getRateService()
    const today = todayLocal()
    const results = await Promise.allSettled(
      wanted.map(async (pair) => {
        if ((await service.ensure(today, [pair])) > 0) await load()
      }),
    )
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
    if (failed) throw failed.reason
  }

  /**
   * Fetches the newest rates, then resolves the pairs in use for today — which
   * may be a new day since they were asked for. Returns the newest date held.
   * Rejects when offline or no source answered.
   */
  async function refresh(): Promise<string | null> {
    const { newest } = await getRateService().refresh()
    await ensure(pairs)
    return newest
  }

  /**
   * Refreshes when online and the newest rates are older than yesterday (at
   * app start, on reconnecting). True when it refreshed.
   */
  async function refreshIfStale(): Promise<boolean> {
    const service = getRateService()
    if (!service.isOnline() || !(await service.isStale())) return false
    await refresh()
    return true
  }

  /**
   * After the browser comes back online: tries the failed downloads again,
   * then refreshes when stale, or else resolves the pairs in use again. One
   * run at a time: a second call meanwhile returns the running one.
   */
  function catchUp(): Promise<void> {
    catchingUp ??= (async () => {
      getRateService().forgetFailures()
      try {
        if (await refreshIfStale()) return
      } catch (e) {
        console.warn('Could not refresh the exchange rates.', e)
      }
      await ensure(pairs)
    })().finally(() => {
      catchingUp = null
    })
    return catchingUp
  }

  return { table, load, ensure, refresh, refreshIfStale, catchUp }
})

let listening = false

/**
 * One `online` listener per page load, whichever rates store is current (the
 * tests make a new one per pinia). No polling: a connection that comes back
 * without the event is picked up by the next ensure after the retry window.
 */
function listenForReconnect(): void {
  if (listening || typeof window === 'undefined') return
  listening = true
  window.addEventListener('online', () => {
    useRatesStore()
      .catchUp()
      .catch((e) => console.warn('Could not update the exchange rates.', e))
  })
}
