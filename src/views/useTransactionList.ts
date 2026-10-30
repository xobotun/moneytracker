import { ref, shallowRef, watch, type Ref } from 'vue'
import { getAccountsRepository, getTransactionsRepository } from '@/db/init'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type {
  TransactionListCursor,
  TransactionListFilter,
  TransactionListOrder,
  TransactionListRow,
} from '@/db/repositories/TransactionsRepository'
import type { ShortId } from '@/db/shortId'
import type { UUID } from '@/db/uuid'
import { addDays } from '@/money/dates'
import { endOfDayBalances, runningBalances } from '@/transactions/runningBalance'

/** Rows per page of older days (a page then runs on to the end of its last day). */
export const PAGE_SIZE = 50

export interface TransactionListParams {
  filter: TransactionListFilter
  order: TransactionListOrder
  /** 'YYYY-MM-DD': the list opens at this day; later days form the future block above it. */
  today: string
  /** 'YYYY-MM-DD' to start the list at instead (Jump to a date), with no future block; null for today. */
  startDay: string | null
  /** The one account the list shows, for its running balance; null for all accounts. */
  accountId: ShortId | null
}

/**
 * The rows of the Transactions list (design §3, §6, §10), loaded in pages:
 * `future` holds every row after `today` (none while `startDay` is set),
 * `past` the rows from `startDay ?? today` back, a page at a time —
 * `loadMore` adds the next. A page never ends inside a day: its last day is
 * read to the end, so a day header always adds up the whole day.
 *
 * With one account, `balances` holds the running balance after each of its
 * transactions, computed over all its live legs whatever the other filters
 * (design §6); `dayEnds` the balance at the end of each of its days, from the same legs.
 *
 * `reload` starts over, and so does any change of `params` (by value). Only
 * the newest load counts: results of one overtaken by a later reload are
 * dropped, so a fast run of filter changes never shows an older list. A
 * failed load sets `error` and stops paging until the next reload.
 */
export function useTransactionList(params: Ref<TransactionListParams>): {
  future: Ref<TransactionListRow[]>
  past: Ref<TransactionListRow[]>
  balances: Ref<ReadonlyMap<UUID, MoneyAmount>>
  dayEnds: Ref<ReadonlyMap<string, MoneyAmount>>
  /** The account `dayEnds` belong to; null while none are loaded (before the first load, after a failed one, with no account). */
  endsFor: Ref<ShortId | null>
  loading: Ref<boolean>
  done: Ref<boolean>
  error: Ref<string | null>
  loadMore(): Promise<void>
  reload(): Promise<void>
} {
  // Shallow: rows are replaced, never changed in place, and may be many.
  const future = shallowRef<TransactionListRow[]>([])
  const past = shallowRef<TransactionListRow[]>([])
  const balances = shallowRef<ReadonlyMap<UUID, MoneyAmount>>(new Map())
  const dayEnds = shallowRef<ReadonlyMap<string, MoneyAmount>>(new Map())
  const endsFor = ref<ShortId | null>(null)
  const loading = ref(false)
  const done = ref(false)
  const error = ref<string | null>(null)

  /** Bumped by every reload; a load whose number is no longer current drops its results. */
  let generation = 0
  let latest: Promise<void> = Promise.resolve()

  /** Every row `filter` selects after `before`, page by page. */
  async function allRows(
    filter: TransactionListFilter,
    order: TransactionListOrder,
    before: TransactionListCursor | null,
  ): Promise<TransactionListRow[]> {
    const rows: TransactionListRow[] = []
    for (;;) {
      const page = await getTransactionsRepository().listPage({
        filter,
        order,
        before: rows[rows.length - 1]?.cursor ?? before,
        limit: PAGE_SIZE,
      })
      rows.push(...page)
      if (page.length < PAGE_SIZE) return rows
    }
  }

  /** The page of older rows after `before`, run on to the end of its last day; `last` when nothing is left. */
  async function pageAfter(
    p: TransactionListParams,
    before: TransactionListCursor | null,
  ): Promise<{ rows: TransactionListRow[]; last: boolean }> {
    const rows = await getTransactionsRepository().listPage({
      filter: { ...p.filter, fromDay: p.startDay ?? p.today },
      order: p.order,
      before,
      limit: PAGE_SIZE,
    })
    if (rows.length < PAGE_SIZE) return { rows, last: true }
    const end = rows[rows.length - 1]!
    const restOfDay = await allRows(
      { ...p.filter, fromDay: end.day, afterDay: addDays(end.day, -1) },
      p.order,
      end.cursor,
    )
    return { rows: [...rows, ...restOfDay], last: false }
  }

  /** The running balance after each leg and the balance at the end of each day, from one read of the legs. */
  async function balancesOf(accountId: ShortId | null): Promise<{
    after: ReadonlyMap<UUID, MoneyAmount>
    ends: ReadonlyMap<string, MoneyAmount>
  }> {
    const none = { after: new Map<UUID, MoneyAmount>(), ends: new Map<string, MoneyAmount>() }
    if (accountId === null) return none
    const account = await getAccountsRepository().findById(accountId)
    if (!account) return none
    const legs = await getTransactionsRepository().accountLegs(accountId)
    const after = runningBalances(legs, account.balance.currency)
    return { after, ends: endOfDayBalances(legs, after) }
  }

  function fail(e: unknown): void {
    error.value = `Could not load the transactions. ${(e as Error).message}`
    done.value = true
  }

  async function load(run: number): Promise<void> {
    const p = params.value
    loading.value = true
    error.value = null
    try {
      const [ahead, first, sums] = await Promise.all([
        p.startDay === null
          ? allRows({ ...p.filter, afterDay: p.today }, p.order, null)
          : Promise.resolve([]),
        pageAfter(p, null),
        balancesOf(p.accountId),
      ])
      if (run !== generation) return
      future.value = ahead
      past.value = first.rows
      done.value = first.last
      balances.value = sums.after
      dayEnds.value = sums.ends
      endsFor.value = p.accountId
    } catch (e) {
      if (run !== generation) return
      // Rows of the previous filter would pass for this one's: clear them.
      future.value = []
      past.value = []
      balances.value = new Map()
      dayEnds.value = new Map()
      endsFor.value = null
      fail(e)
    } finally {
      if (run === generation) loading.value = false
    }
  }

  /** Starts over; resolves once the newest load (this one or a later one) has finished. */
  async function reload(): Promise<void> {
    latest = load(++generation)
    let current: Promise<void>
    do {
      current = latest
      await current
    } while (current !== latest)
  }

  async function loadMore(): Promise<void> {
    if (loading.value || done.value) return
    const run = generation
    loading.value = true
    try {
      const next = await pageAfter(params.value, past.value[past.value.length - 1]?.cursor ?? null)
      if (run !== generation) return
      past.value = [...past.value, ...next.rows]
      done.value = next.last
    } catch (e) {
      if (run === generation) fail(e)
    } finally {
      if (run === generation) loading.value = false
    }
  }

  // By value: a recomputed but equal filter is no reason to start over.
  watch(
    () => JSON.stringify(params.value),
    () => void reload(),
  )

  return { future, past, balances, dayEnds, endsFor, loading, done, error, loadMore, reload }
}
