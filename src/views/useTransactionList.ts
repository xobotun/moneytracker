import { ref, shallowRef, watch, type Ref } from 'vue'
import {
  getAccountsRepository,
  getBalanceCorrectionsRepository,
  getTransactionsRepository,
} from '@/db/init'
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
import { jumpTarget } from '@/transactions/filter'
import { showsCorrection, type CorrectionListRow } from '@/transactions/correctionRows'
import { endOfDayBalances, walkBalances } from '@/transactions/runningBalance'

/** Rows per page, down or up (a page then runs on to the end of its last day, or the start of its first). */
export const PAGE_SIZE = 50

export interface TransactionListParams {
  filter: TransactionListFilter
  order: TransactionListOrder
  /** 'YYYY-MM-DD': the list's top is this day; later days form the future block above it. */
  today: string
  /**
   * 'YYYY-MM-DD' to open the list at instead of today (Jump to a date): the
   * same list, its newer days loaded above as `loadNewer` asks. Null, or a day
   * from today on, opens it at today.
   */
  startDay: string | null
  /** The one account the list shows, for its running balance; null for all accounts. */
  accountId: ShortId | null
  /**
   * What makes the list another list, compared by value; left out, the whole of the params.
   * The page gives what the reader chose (the URL's filters, the day), not what that resolves
   * to: tag sub-trees and description matches change with a write, and `filter` as it is then
   * is read by the next load or refresh, which takes it in place.
   */
  key?: string
}

/**
 * The rows of the Transactions list (design §3, §6, §10), loaded in pages:
 * `future` holds every row after `today`, `past` the rows from today back, a
 * page at a time — `loadMore` adds the next older one. After a jump
 * (`startDay`) `past` opens around that day instead (or the nearest earlier
 * day with rows; with none, the list's oldest day): a page down from it and
 * a page above it; `loadNewer` adds the next pages above until the list
 * reaches today (`atTop`), and only then does the future block sit right
 * above it. A page never cuts a day in two: a page down reads
 * its last day to the end, a page up its first day to the start, so a day
 * header always adds up the whole day.
 *
 * With one account, `balances` holds the running balance after each of its
 * transactions and balance corrections, computed over all its live legs and
 * corrections whatever the other filters and however far the pages reach
 * (design §6); `dayEnds` the balance at the end of each of its days, from the
 * same legs.
 *
 * `corrections` holds every live balance correction the filter shows (under a
 * tag filter, only those whose category it picks, and none when it picks
 * another kind; under a search, those whose note or category matched:
 * `showsCorrection`, TXLIST-13.10), each with the
 * balance just before it; the page merges in those that fall among the rows
 * loaded (`withCorrections`). They are few, so they are read whole, with each
 * reload and refresh.
 *
 * `reload` starts over, and so does any change of `params` (by value, or of
 * its `key`). Only the newest load counts: results of one overtaken by a
 * later reload are dropped, so a fast run of filter changes never shows an
 * older list. A failed load sets `error` and stops paging until the next
 * reload or refresh. Each reload that lands counts in `openings`: the page
 * opens the list anew then.
 *
 * `refresh` re-reads what is loaded, in place, after a write (a save, an
 * undo): the rows a reload would bring and the list's pages kept as they are.
 * A row is listed once: a page read across a write may bring one the refresh
 * already shows.
 */
export function useTransactionList(params: Ref<TransactionListParams>): {
  future: Ref<TransactionListRow[]>
  past: Ref<TransactionListRow[]>
  /** The balance corrections the filter shows, newest first, wherever they lie. */
  corrections: Ref<CorrectionListRow[]>
  balances: Ref<ReadonlyMap<UUID, MoneyAmount>>
  dayEnds: Ref<ReadonlyMap<string, MoneyAmount>>
  /** The account `dayEnds` belong to; null while none are loaded (before the first load, after a failed one, with no account). */
  endsFor: Ref<ShortId | null>
  loading: Ref<boolean>
  /**
   * A page above the top (after a jump) is being read: from the ask until its rows are added, in
   * the same render. `loading` is the other end's and a new list's.
   */
  loadingNewer: Ref<boolean>
  /** Nothing older is left to load (or a load failed). */
  done: Ref<boolean>
  /** The top of `past` is the newest row up to today: nothing lies between it and the future block. */
  atTop: Ref<boolean>
  /**
   * The day the list shown was opened at (`startDay` as a jump), null at today:
   * set with its rows, so what shows it (Back to today) changes with them.
   */
  startDay: Ref<string | null>
  error: Ref<string | null>
  /** Bumped by each reload that lands, rows or a failure: a new list, to open (not by `refresh`). */
  openings: Ref<number>
  loadMore(): Promise<void>
  /**
   * Adds the page of newer rows above the top (after a jump); `beforeAdding`
   * runs right before they are added — and before the future block joins them
   * at the top — so the caller can measure what must stay put on screen.
   */
  loadNewer(beforeAdding?: () => void): Promise<void>
  reload(): Promise<void>
  /**
   * Reads the span on screen again: the future block, and `past` from its
   * first day (today when `atTop`) down to its last loaded day, whole days —
   * to the end when everything is loaded — and the balances. `startDay` and
   * `atTop` stay; `openings` does not move. Landing, it clears a failed
   * page's `error` and lets paging go on. `beforeAdding` runs right before
   * the rows change, as `loadNewer`'s does.
   */
  refresh(beforeAdding?: () => void): Promise<void>
} {
  // Shallow: rows are replaced, never changed in place, and may be many.
  const future = shallowRef<TransactionListRow[]>([])
  const past = shallowRef<TransactionListRow[]>([])
  const corrections = shallowRef<CorrectionListRow[]>([])
  const balances = shallowRef<ReadonlyMap<UUID, MoneyAmount>>(new Map())
  const dayEnds = shallowRef<ReadonlyMap<string, MoneyAmount>>(new Map())
  const endsFor = ref<ShortId | null>(null)
  const loading = ref(false)
  const loadingNewer = ref(false)
  const done = ref(false)
  const atTop = ref(true)
  const startDay = ref<string | null>(null)
  const error = ref<string | null>(null)
  const openings = ref(0)

  /** Bumped by every reload; a load whose number is no longer current drops its results. */
  let generation = 0
  let latest: Promise<void> = Promise.resolve()
  /** Bumped by every refresh; only the newest one's rows land. */
  let refreshRun = 0
  /** The reload whose first page has arrived: until then `past` holds the previous list's rows. */
  let opened = -1
  /** `past` reaches the list's oldest row (`done` also stops paging after a failure). */
  let reachedEnd = false
  /** The reload whose page up is being read; -1 while none is. */
  let newerRun = -1

  /** Every row `filter` selects below `before`, page by page. */
  async function allBelow(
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

  /** Every row `filter` selects above `after`, page by page, in the list's order. */
  async function allAbove(
    filter: TransactionListFilter,
    order: TransactionListOrder,
    after: TransactionListCursor,
  ): Promise<TransactionListRow[]> {
    let rows: TransactionListRow[] = []
    for (;;) {
      const page = await getTransactionsRepository().listPage({
        filter,
        order,
        after: rows[0]?.cursor ?? after,
        limit: PAGE_SIZE,
      })
      rows = [...page, ...rows]
      if (page.length < PAGE_SIZE) return rows
    }
  }

  /**
   * The page of older rows below `before` (from `fromDay` down when there is
   * none), run on to the end of its last day; `last` when nothing is left.
   */
  async function pageBelow(
    p: TransactionListParams,
    before: TransactionListCursor | null,
    fromDay = p.today,
  ): Promise<{ rows: TransactionListRow[]; last: boolean }> {
    const rows = await getTransactionsRepository().listPage({
      filter: { ...p.filter, fromDay },
      order: p.order,
      before,
      limit: PAGE_SIZE,
    })
    if (rows.length < PAGE_SIZE) return { rows, last: true }
    const end = rows[rows.length - 1]!
    const restOfDay = await allBelow(
      { ...p.filter, fromDay: end.day, afterDay: addDays(end.day, -1) },
      p.order,
      end.cursor,
    )
    return { rows: [...rows, ...restOfDay], last: false }
  }

  /**
   * The first page down: from today, or from the day jumped to — or, when
   * nothing lies on or before that day, from the nearest day after it, the
   * list's oldest (up to today; with none, the page stays empty).
   */
  async function firstPage(
    p: TransactionListParams,
    start: string | null,
  ): Promise<{ rows: TransactionListRow[]; last: boolean }> {
    const page = await pageBelow(p, null, start ?? p.today)
    if (start === null || page.rows.length > 0) return page
    const [oldest] = await getTransactionsRepository().listPage({
      filter: { ...p.filter, fromDay: p.today },
      order: p.order,
      after: null,
      limit: 1,
    })
    return oldest ? pageBelow(p, null, oldest.day) : page
  }

  /**
   * What a list opens with: the first page down and, after a jump, the first
   * page above it too, so the day can open right under the pinned area with
   * the list already going on above it. `top`: nothing newer up to today is left.
   */
  async function openingRows(
    p: TransactionListParams,
  ): Promise<{ rows: TransactionListRow[]; last: boolean; top: boolean }> {
    const start = jumpTarget(p.startDay, p.today)
    const below = await firstPage(p, start)
    // Empty after a jump: nothing lies up to today at all.
    if (start === null || below.rows.length === 0) return { ...below, top: true }
    const above = await pageAbove(p, below.rows[0]!.cursor)
    return { rows: [...above.rows, ...below.rows], last: below.last, top: above.last }
  }

  /**
   * The page of newer rows above `after`, up to today, run on to the start of
   * its first (newest) day; `last` when nothing newer up to today is left.
   */
  async function pageAbove(
    p: TransactionListParams,
    after: TransactionListCursor | null,
  ): Promise<{ rows: TransactionListRow[]; last: boolean }> {
    const rows = await getTransactionsRepository().listPage({
      filter: { ...p.filter, fromDay: p.today },
      order: p.order,
      after,
      limit: PAGE_SIZE,
    })
    if (rows.length < PAGE_SIZE) return { rows, last: true }
    const top = rows[0]!
    const restOfDay = await allAbove({ ...p.filter, fromDay: top.day }, p.order, top.cursor)
    return { rows: [...restOfDay, ...rows], last: false }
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
    const { after } = walkBalances(legs, account.balance.currency)
    return { after, ends: endOfDayBalances(legs, after) }
  }

  /**
   * The live corrections `p`'s filter shows, each with the balance just before it, from a walk
   * of its account's history (one read of the legs per account that has any).
   */
  async function correctionsOf(p: TransactionListParams): Promise<CorrectionListRow[]> {
    // A pick of a tag kind other than category hides every correction: nothing to read.
    if (Object.keys(p.filter.tags ?? {}).some((kind) => kind !== 'category')) return []
    const found = (await getBalanceCorrectionsRepository().list(p.filter.accountIds)).filter((c) =>
      showsCorrection(p.filter, c),
    )
    const before = new Map<UUID, MoneyAmount>()
    await Promise.all(
      [...new Set(found.map((c) => c.account_id))].map(async (accountId) => {
        const account = await getAccountsRepository().findById(accountId)
        if (!account) return
        const legs = await getTransactionsRepository().accountLegs(accountId)
        for (const [id, m] of walkBalances(legs, account.balance.currency).before) before.set(id, m)
      }),
    )
    return found.map((correction) => ({
      correction,
      day: correction.corrected_at.local.slice(0, 10),
      before: before.get(correction.id) ?? null,
    }))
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
      const [ahead, first, sums, set] = await Promise.all([
        allBelow({ ...p.filter, afterDay: p.today }, p.order, null),
        openingRows(p),
        balancesOf(p.accountId),
        correctionsOf(p),
      ])
      if (run !== generation) return
      future.value = ahead
      past.value = first.rows
      corrections.value = set
      done.value = reachedEnd = first.last
      atTop.value = first.top
      startDay.value = jumpTarget(p.startDay, p.today)
      balances.value = sums.after
      dayEnds.value = sums.ends
      endsFor.value = p.accountId
      opened = run
      openings.value++
    } catch (e) {
      if (run !== generation) return
      // Rows of the previous filter would pass for this one's: clear them.
      future.value = []
      past.value = []
      corrections.value = []
      balances.value = new Map()
      dayEnds.value = new Map()
      endsFor.value = null
      startDay.value = jumpTarget(p.startDay, p.today)
      fail(e)
      openings.value++
    } finally {
      if (run === generation) loading.value = false
    }
  }

  /** Resolves once the newest load has finished, a later one started meanwhile included. */
  async function settled(): Promise<void> {
    let current: Promise<void>
    do {
      current = latest
      await current
    } while (current !== latest)
  }

  /** Starts over; resolves once the newest load (this one or a later one) has finished. */
  async function reload(): Promise<void> {
    latest = load(++generation)
    await settled()
  }

  async function refresh(beforeAdding?: () => void): Promise<void> {
    // A reload on its way may have read before the write: let it land first.
    await settled()
    // Nothing of this list on screen yet (or its load failed): the next reload reads it all.
    if (opened !== generation) return
    const run = generation
    const mine = ++refreshRun
    const p = params.value
    const rows = past.value
    const top = atTop.value ? p.today : (rows[0]?.day ?? p.today)
    // Once everything is loaded, a row saved below the oldest day belongs on screen too.
    const bottom = reachedEnd ? null : (rows[rows.length - 1]?.day ?? null)
    const span: TransactionListFilter = { ...p.filter, fromDay: top }
    if (bottom !== null) span.afterDay = addDays(bottom, -1)
    try {
      const [ahead, fresh, sums, set] = await Promise.all([
        allBelow({ ...p.filter, afterDay: p.today }, p.order, null),
        allBelow(span, p.order, null),
        balancesOf(p.accountId),
        correctionsOf(p),
      ])
      if (run !== generation || mine !== refreshRun) return
      beforeAdding?.()
      // Pages up or down that landed meanwhile lie outside the span (pages are whole days): kept,
      // but for a row the span now holds (one the write moved into it).
      const now = unlisted(past.value, fresh)
      past.value = [
        ...now.filter((r) => r.day > top),
        ...fresh,
        ...(bottom === null ? [] : now.filter((r) => r.day < bottom)),
      ]
      future.value = ahead
      corrections.value = set
      balances.value = sums.after
      dayEnds.value = sums.ends
      endsFor.value = p.accountId
      // A failed page stopped the paging; the rows are read again now, so it may go on.
      error.value = null
      done.value = reachedEnd
    } catch (e) {
      if (run === generation && mine === refreshRun) fail(e)
    }
  }

  /** `rows` without those `listed` holds: a page read across a write may bring a row twice. */
  function unlisted(
    rows: readonly TransactionListRow[],
    listed: readonly TransactionListRow[],
  ): TransactionListRow[] {
    const ids = new Set(listed.map((r) => r.transaction.id))
    return rows.filter((r) => !ids.has(r.transaction.id))
  }

  async function loadMore(): Promise<void> {
    if (loading.value || done.value) return
    const run = generation
    loading.value = true
    try {
      const next = await pageBelow(params.value, past.value[past.value.length - 1]?.cursor ?? null)
      if (run !== generation) return
      past.value = [...past.value, ...unlisted(next.rows, past.value)]
      done.value = reachedEnd = next.last
    } catch (e) {
      if (run === generation) fail(e)
    } finally {
      if (run === generation) loading.value = false
    }
  }

  // Up and down are separate ends of `past`: a page up may run beside a page down.
  async function loadNewer(beforeAdding?: () => void): Promise<void> {
    if (atTop.value || error.value !== null || opened !== generation || newerRun === generation) {
      return
    }
    const run = generation
    newerRun = run
    loadingNewer.value = true
    try {
      const next = await pageAbove(params.value, past.value[0]?.cursor ?? null)
      if (run !== generation) return
      beforeAdding?.()
      past.value = [...unlisted(next.rows, past.value), ...past.value]
      atTop.value = next.last
    } catch (e) {
      if (run === generation) fail(e)
    } finally {
      if (newerRun === run) {
        newerRun = -1
        loadingNewer.value = false
      }
    }
  }

  // By value: a recomputed but equal filter is no reason to start over. With a key, only it counts.
  watch(
    () => params.value.key ?? JSON.stringify(params.value),
    () => void reload(),
  )

  return {
    future,
    past,
    corrections,
    balances,
    dayEnds,
    endsFor,
    loading,
    loadingNewer,
    done,
    atTop,
    startDay,
    error,
    openings,
    loadMore,
    loadNewer,
    reload,
    refresh,
  }
}
