<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue'
import {
  onBeforeRouteLeave,
  onBeforeRouteUpdate,
  useRoute,
  useRouter,
  type LocationQuery,
} from 'vue-router'
import Button from 'primevue/button'
import Card from 'primevue/card'
import Message from 'primevue/message'
import { TIME_VAR, columnLayout, timeColumnWidth } from '@/components/transactions/columns'
import TransactionStatementHeader from '@/components/transactions/TransactionStatementHeader.vue'
import TransactionDialog from '@/components/transactions/dialog/TransactionDialog.vue'
import TransactionColumnLabels from '@/components/transactions/TransactionColumnLabels.vue'
import TransactionDay from '@/components/transactions/TransactionDay.vue'
import TransactionFilterBar from '@/components/transactions/TransactionFilterBar.vue'
import TransactionLaterBar, {
  LATER_DAYS_ID,
} from '@/components/transactions/TransactionLaterBar.vue'
import { FUTURE_BG } from '@/components/transactions/rowShared'
import { focusScrollerOf } from '@/components/focusScroller'
import { getTransactionsRepository } from '@/db/init'
import { zeroMoney, type MoneyAmount } from '@/db/MoneyAmount'
import type {
  TransactionListOrder,
  TransactionListRow,
} from '@/db/repositories/TransactionsRepository'
import type { Transaction } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { deviceZone } from '@/format/date'
import { useAccountsStore } from '@/stores/accounts'
import { useLayoutStore, type TransactionRowStyle } from '@/stores/layout'
import { useMoneySettingsStore } from '@/stores/moneySettings'
import { useTagsStore } from '@/stores/tags'
import { useTransactionsStore } from '@/stores/transactions'
import {
  activeFilterCount,
  EMPTY_FILTER,
  FILTER_PARAMS,
  filterFromQuery,
  filterToQuery,
  focusCategories,
  JUMP_PARAM,
  jumpFromQuery,
  jumpTarget,
  repairFilter,
  statementAccountId,
  toListFilter,
  type ListFilterState,
} from '@/transactions/filter'
import { DIALOG_PARAMS, dialogQuery, dialogTargetFromQuery } from '@/transactions/dialogUrl'
import { happenedOn, type TransactionKind } from '@/transactions/rowModel'
import { useToday } from '@/composables/useToday'
import { useDayRates } from './useDayRates'
import type { DialogTarget } from './useTransactionDialog'
import { usePinnedHeader } from './usePinnedHeader'
import { anchorOffset, firstRowBelow, firstRowEndingBelow, restoreAnchor } from './scrollAnchor'
import { useTransactionList, type TransactionListParams } from './useTransactionList'

// The Transactions list (docs/plans/2026-10-28-transactions-list-design.md):
// read-only, newest first, opening at today; the days after it fold into the
// Later bar above it.

const route = useRoute()
const router = useRouter()
const accounts = useAccountsStore()
const tags = useTagsStore()
const layout = useLayoutStore()
const money = useMoneySettingsStore()

// --- Filters: kept in the URL (the accounts, one parameter per tag kind, q) ---

const FILTER_KEYS: readonly string[] = FILTER_PARAMS
/** Parameters no longer used, dropped on the first change: `date`, Jump to a date while it filtered. */
const RETIRED_KEYS = ['date']
const state = computed(() => filterFromQuery(route.query))
const filtering = computed(() => activeFilterCount(state.value) > 0 || state.value.q !== '')
/** The one account picked, whose statement the list then is; null with none or several (§6). */
const oneAccountId = computed(() => statementAccountId(state.value))

/** The URL's query without `keys`. */
function queryWithout(keys: readonly string[]) {
  return Object.fromEntries(Object.entries(route.query).filter(([key]) => !keys.includes(key)))
}

/**
 * Puts `next` in the URL at once, keeping any other query parameter but the
 * retired ones, with the list to open at `place`: a day (a jump, `at`), or
 * null for today (no `at`). Left out, the URL's `at` stays as it is: a change
 * that is not the reader's, the URL's repair. Never after an await: a
 * snapshot held across one would undo a change made in the meantime (a chip
 * removed, more text typed).
 */
function writeFilter(next: ListFilterState, place?: string | null) {
  const dropped = [...FILTER_KEYS, ...RETIRED_KEYS, ...(place === undefined ? [] : [JUMP_PARAM])]
  const at = typeof place === 'string' ? { [JUMP_PARAM]: place } : {}
  return router.replace({ query: { ...queryWithout(dropped), ...filterToQuery(next), ...at } })
}

/**
 * A change of the filters made by the reader — the search, an account or a
 * tag picked or removed, Clear filters: the new list opens where they are
 * (`placeForChange`), at the day on screen as a jump, or at today from
 * today's position (7N) — after a jump too, once the list is scrolled from
 * the day it landed on.
 */
function changeFilter(next: ListFilterState) {
  return writeFilter(next, placeForChange())
}

/** Clear filters: the button goes with the empty list, taking the focus away; the page's scroller keeps it. */
function clearFilters(event: Event) {
  focusScrollerOf(event.currentTarget)
  return changeFilter(EMPTY_FILTER)
}

// The descriptions, for the search: read once per visit, when first searched.
// Until they arrive the search covers tag names only; their arrival changes
// the list's params, which reloads it (an overtaken load is dropped).
const descriptions = shallowRef<{ id: UUID; description: string }[] | null>(null)
let descriptionsRead: Promise<void> | null = null
function readDescriptions(): Promise<void> {
  descriptionsRead ??= getTransactionsRepository()
    .descriptions()
    .then((rows) => {
      descriptions.value = rows
    })
    .catch((e: unknown) => {
      descriptionsRead = null
      throw e
    })
  return descriptionsRead
}
const searching = computed(() => state.value.q.trim() !== '')
watch(searching, (on) => {
  if (on) readDescriptions().catch(reportLoadError)
})

// --- The list ---

// The device's date and moment, kept current: a new date reloads the list and opens it at the new today.
const { today, now } = useToday()

/**
 * Jump to a date moves the list; it filters nothing (no chip, not counted).
 * The day stays in the URL (`at`), so a reload opens there again, until Back
 * to today; a change of the filters writes the reader's place there instead
 * (`changeFilter`). A day from today on is today's list: no jump.
 */
const jumpDay = computed(() => jumpTarget(jumpFromQuery(route.query), today.value))
/**
 * Moves the list to `day` with the filters as they are, or back to today
 * (null, or a day from today on), writing the URL clean of anything else
 * (a day `at` held that was no jump). A move to where the list already is —
 * the same day, or today when it is at today — changes no parameter of the
 * list: it is reloaded by hand, and opens there again from wherever it was
 * scrolled to. Either way the move is the list's next opening: one the Filter
 * panel held back for its closing (a filter picked first in it), or a row it
 * kept in place, goes — the list moves once, to where the jump puts it.
 */
function jumpTo(day: string | null) {
  openPending = false
  heldForPanel = null
  const target = jumpTarget(day, today.value)
  const others = queryWithout([JUMP_PARAM])
  const sameDay = target === jumpDay.value
  const written = router.replace({
    query: target === null ? others : { ...others, [JUMP_PARAM]: target },
  })
  return sameDay ? Promise.all([written, list.reload()]) : written
}
// Read once for every row, like today: a row names its zone when it is another.
const zone = deviceZone()
// With one account, the order of its bank statement: when each transaction happened (§3).
const order = computed<TransactionListOrder>(() =>
  oneAccountId.value ? 'transaction_at' : 'effective',
)
const params = computed<TransactionListParams>(() => ({
  filter: toListFilter(state.value, tags.tags, descriptions.value ?? []),
  order: order.value,
  today: today.value,
  startDay: jumpDay.value,
  accountId: oneAccountId.value,
}))
const list = useTransactionList(params)
/** The one selected account, once it is known (the statement header). */
const statementAccount = computed(() =>
  oneAccountId.value === null
    ? undefined
    : accounts.accounts.find((a) => a.id === oneAccountId.value),
)
const { future, past, balances, dayEnds, endsFor, done, atTop } = list
/**
 * The day the list on screen is moved to, null at today: the URL's (`jumpDay`)
 * once its list has loaded. Back to today shows by it, so the pinned area
 * grows or shrinks in the same render as the rows change and the list opens,
 * not a frame early over the old rows.
 */
const movedTo = list.startDay
/**
 * "Balance now", by the device's Balances setting. Up to today (the default): the account's
 * balance after its last leg on or before today (zero if none), not the cached
 * `account.balance`, which also counts the rows still to come; null until the day ends of this
 * very account have loaded: before the first load, right after switching accounts (the old
 * account's ends are still there) and after a failed load. Including the later rows: the
 * cached balance, as the Accounts page shows it then (`shownBalance`), known at once.
 */
const balanceNow = computed<MoneyAmount | null>(() => {
  const account = statementAccount.value
  if (!account) return null
  if (layout.balanceRows === 'including-later') return accounts.shownBalance(account)
  if (endsFor.value !== account.id) return null
  let latest: string | null = null
  for (const day of dayEnds.value.keys()) {
    if (day <= today.value && (latest === null || day > latest)) latest = day
  }
  return (latest && dayEnds.value.get(latest)) || zeroMoney(account.balance.currency)
})
const focus = computed(() => focusCategories(state.value, tags.tags))

interface Day {
  day: string
  rows: { transaction: Transaction; balance: MoneyAmount | null }[]
}

/** `rows`, in order, grouped by day, each with its running balance (one account only). */
function byDay(rows: readonly TransactionListRow[], sums: ReadonlyMap<UUID, MoneyAmount>): Day[] {
  const result: Day[] = []
  for (const row of rows) {
    const item = { transaction: row.transaction, balance: sums.get(row.transaction.id) ?? null }
    const last = result[result.length - 1]
    if (last?.day === row.day) last.rows.push(item)
    else result.push({ day: row.day, rows: [item] })
  }
  return result
}
/** Rows after today, above the list: only once it reaches today (after a jump, not until then). */
const showsFuture = computed(() => atTop.value && future.value.length > 0)
/** The days after today, newest first: behind the Later bar. */
const laterDays = computed(() => byDay(future.value, balances.value))
/** The first and the last of them, for the bar; null when there are none or they wait for the top (no bar). */
const laterSpan = computed(() => {
  const days = laterDays.value
  const [last, first] = [days[0], days[days.length - 1]]
  return showsFuture.value && last && first ? { first: first.day, last: last.day } : null
})
/** Today and the older days; after a jump, the day jumped to, the older days and the newer ones loaded so far. */
const pastDays = computed(() => byDay(past.value, balances.value))
/** What every day of the list is shown with, folded or not. */
const dayProps = computed(() => ({
  today: today.value,
  mode: layout.transactionRows,
  order: order.value,
  viewAccountId: oneAccountId.value,
  focus: focus.value,
  tableFor,
  now: now.value,
  deviceZone: zone,
}))
const isEmpty = computed(() => !showsFuture.value && past.value.length === 0)

// --- Rates: each shown day's, resolved in the background (§8) ---

const rates = useDayRates()
/**
 * The day whose rates convert a row that happened on `day`: that day, but
 * never one after today. A day to come has no rates yet, and resolving one
 * would store (and sync) an applied rate dated in the future; such a row
 * shows today's rates instead.
 */
const rateDay = (day: string) => (day > today.value ? today.value : day)
const tableFor = (day: string) => rates.tableFor(rateDay(day))
watch(
  [future, past, () => money.baseCurrency],
  () => {
    const base = money.baseCurrency
    const byDay = new Map<string, Map<string, readonly [string, string]>>()
    for (const { transaction: t } of [...future.value, ...past.value]) {
      for (const currency of [t.amount__from.currency, t.amount__to.currency]) {
        if (currency === base) continue
        const day = rateDay(happenedOn(t))
        const pairs = byDay.get(day) ?? new Map<string, readonly [string, string]>()
        pairs.set(currency, [currency, base])
        byDay.set(day, pairs)
      }
    }
    for (const [day, pairs] of byDay) rates.need(day, [...pairs.values()])
  },
  { immediate: true },
)

// --- Loading ---

const ready = ref(false)
const loadError = ref<string | null>(null)
function reportLoadError(e: unknown) {
  loadError.value = `Could not load the transactions. ${(e as Error).message}`
}

/**
 * The filters in the URL as it should hold them, id by id (`repairFilter`):
 * a merged tag becomes the tag it went into, a tag goes under its own kind
 * (an old `tag` link), a deleted tag or account or an unknown id is dropped,
 * and a repeated one kept once. A parameter written another way (repeated,
 * or empty) is rewritten too, and a retired one (an old `date` link) goes; a
 * jump stays.
 */
async function repairUrl() {
  const next = repairFilter(state.value, tags.byId, accounts.byId)
  const query = filterToQuery(next)
  const written = FILTER_KEYS.every((key) => route.query[key] === query[key])
  const retired = RETIRED_KEYS.some((key) => key in route.query)
  if (!written || retired) await writeFilter(next)
}

onMounted(async () => {
  try {
    await Promise.all([
      accounts.load(),
      tags.load(),
      searching.value ? readDescriptions() : undefined,
    ])
    await repairUrl()
    await list.reload()
  } catch (e) {
    reportLoadError(e)
  }
  ready.value = true
  await nextTick()
  openIfReady()
})

// --- Opening at today ---

const daysList = useTemplateRef<HTMLElement>('daysList')
// The one pinned area: title, toolbar, chips. It stays at the top while the list scrolls.
const pinned = useTemplateRef<HTMLElement>('pinned')
// A control reached with Tab is scrolled to below the pinned area, not under it.
usePinnedHeader(() => pinned.value)

/**
 * The day a new list opens at: today's (the first day up to today) — or after
 * a jump the day it landed on: the day jumped to or the nearest earlier one
 * with rows, else the list's oldest day (the page above it is loaded too).
 */
function openingDay(): string | undefined {
  const rows = past.value
  const jump = jumpDay.value
  if (jump === null) return rows[0]?.day
  return (rows.find((r) => r.day <= jump) ?? rows[rows.length - 1])?.day
}

/**
 * With the Later rows unfolded, puts the first day from today back right under
 * the pinned toolbar, with the later days above it, at once — no animation;
 * after a jump, the day it landed on, with whatever lies above it (the newer
 * days, the future block). scrollIntoView moves whichever element scrolls (the
 * layout's <main>); the day's scroll margin, the toolbar's height as it is now
 * (it wraps on a narrow screen and grows with the chips), keeps the toolbar
 * from covering it. Otherwise nothing lies above to skip — folded, the later
 * days are one row (the Later bar) — so the page opens at its top: toolbar,
 * the bar and the first day in view (call 5). The scroller may still hold the
 * last list's offset, which would hide them.
 */
function openAtToday() {
  const day = openingDay()
  const section =
    day === undefined
      ? null
      : daysList.value?.querySelector<HTMLElement>(`section[data-day="${day}"]`)
  const above =
    jumpDay.value === null
      ? layout.transactionsLaterOpen && showsFuture.value
      : past.value[0]?.day !== day || showsFuture.value
  if (above && section) {
    section.style.scrollMarginTop = `${pinned.value?.offsetHeight ?? 0}px`
    section.scrollIntoView({ block: 'start', behavior: 'instant' })
  } else {
    const main = pinned.value?.closest('main')
    if (main) main.scrollTop = 0
  }
  shownWhenPlaced = dayOnScreen()
}

/**
 * Every new list opens like the page — at today, or after a jump at its day:
 * on the first render and after each reload — the search, an account or a tag
 * picked or removed (each opening at the reader's place, `changeFilter`), a
 * new start day (a jump, Back to today). The old offset belongs to the old
 * list: kept, it would hide the newest matches above the view. The toolbar is
 * pinned, so the box being typed in stays put, and scrolling never moves the
 * focus. Only reloads count: loading older days (endless scroll) and rates
 * filling in leave the position alone, and newer days loaded above a jump
 * hold the row in view (`loadNewer`).
 *
 * While the Filter panel is open the list stays where it is: PrimeVue closes
 * the panel whenever the page scrolls, which would take the focus away from
 * the field picked in. The panel holds the accounts and the tags of each kind
 * together, so filter picks keep it open; each pick puts the reader's place
 * as the panel opened in the URL (`panelPlace`), and the list opens there
 * once the panel closes (the focus stays with the Filter button, or wherever
 * the closing click put it). Only a new list too short for the old offset
 * still scrolls, and closes the panel: the Filter button then keeps the focus.
 * A day picked in Jump to a date is one move, not a filter: the pick closes
 * the panel, and the bar tells the jump before the closing; `jumpTo` drops an
 * opening held back for the closing (a filter picked first in the same visit)
 * and a row kept by a density switch, so the moved list renders and opens at
 * the day in one go, with no stop at the old offset or at the filters' place.
 * A density switch made in the panel (a phone's switch lives there) waits the
 * same way, and gives way to a new list's opening (`setDensity`).
 */
let filterPanelOpen = false
let openPending = false
/** A row to keep on screen: its transaction, and how far its top lies below the scroller's top. */
interface HeldRow {
  id: string
  offset: number
}
/** The row a density switch made in the open Filter panel holds in place once it closes. */
let heldForPanel: HeldRow | null = null
function openIfReady() {
  if (!ready.value) return
  if (filterPanelOpen) openPending = true
  else openAtToday()
}
// Each reload that lands is a new list; paging and a refresh after a write are not.
watch(list.openings, openIfReady, { flush: 'post' })

/**
 * With scroll anchoring off, a scroll while the panel is open is the reader's
 * (or a clamp to a shorter list): the list is where they took it, and the row
 * a density switch held goes. On the PC, or a phone with the nav at the
 * bottom, that scroll also closes the panel: the list must not jump back.
 * With the Filter button in a phone's top bar the panel stays open, and the
 * reader's place follows the scroll (`panelPlace`) until a pick's list waits
 * for the closing: the rows at the old offset are then that list's, not yet
 * opened anywhere, and no place of the reader's.
 */
function onPanelScroll() {
  heldForPanel = null
  if (!openPending) panelPlace = readerPlace()
}
// The layout's <main> while the panel is open, scroll anchoring off and its scrolls
// watched: it outlives this page.
let unanchored: HTMLElement | null = null
function onFilterPanel(open: boolean) {
  filterPanelOpen = open
  // Nor does the browser move it: the first pick adds the row of chips to the
  // toolbar, and scroll anchoring would scroll the list by its height.
  unanchored?.style.removeProperty('overflow-anchor')
  unanchored?.removeEventListener('scroll', onPanelScroll)
  unanchored = open ? (pinned.value?.closest('main') ?? null) : null
  unanchored?.style.setProperty('overflow-anchor', 'none')
  unanchored?.addEventListener('scroll', onPanelScroll)
  if (open) {
    panelPlace = readerPlace()
    return
  }
  const held = heldForPanel
  heldForPanel = null
  if (openPending) {
    // A new list opens at its own place: the row held belongs to the old one.
    openPending = false
    openIfReady()
  } else if (held) {
    void holdRow(held)
  }
  // No newer days were asked for meanwhile: look at the top again.
  lookAgain(topSentinel.value)
}
// Leaving with the panel open (Back, a link) never reports it closed: the
// other pages keep their scroll anchoring. A pending opening goes with the page.
onBeforeUnmount(() => {
  unanchored?.style.removeProperty('overflow-anchor')
  unanchored?.removeEventListener('scroll', onPanelScroll)
})

// --- The reader's place: where a list changed by a filter opens (7N) ---

/** The day `row` is listed under; undefined with no row. */
const dayOf = (row: HTMLElement | null) =>
  row?.closest<HTMLElement>('section[data-day]')?.dataset.day

/** The day of the row the reader sees first (`firstRowInView`); undefined with none. */
function dayOnScreen(): string | undefined {
  return dayOf(firstRowInView())
}

/** The day on screen right after the page last put the list in place (`openAtToday`). */
let shownWhenPlaced: string | undefined

/**
 * Where the reader is, for a list changed by a filter to open at: the day on
 * screen, as a jump; null at today's position — today or a day after it on
 * screen, or the top of a list that reaches today (its newest day, when today
 * has no row) — where the list opens at today as before. Today's position is
 * told by the row at the top edge of the view, even partly hidden: nudged a
 * little, today's only row slides under its stuck header while the next
 * day's is the first to start in view, and the reader is still at today.
 * While a move is loading (a jump, Back to today, a change of the filters),
 * the old list is still on screen: the place is where the move goes, the
 * URL's day. So it is while the list still shows the day it showed when the
 * page put it in place, or shows no day (nothing matches): the reader has not
 * moved it, and the place is the one it was put at, not the nearest earlier
 * day the list landed on — so a run of changes (typing on) never drifts a
 * day down each time, and one made right after a jump keeps the day jumped
 * to. Once the list shows another day (the reader scrolled), that day wins.
 */
function readerPlace(): string | null {
  if (movedTo.value !== jumpDay.value) return jumpDay.value
  const shown = dayOnScreen()
  if (shown === undefined || shown === shownWhenPlaced) return jumpDay.value
  const atEdge = dayOf(rowInView(firstRowEndingBelow)) ?? shown
  const newest = (atTop.value ? past.value[0]?.day : undefined) ?? today.value
  return atEdge >= newest ? null : jumpTarget(shown, today.value)
}

/**
 * The reader's place as the Filter panel opened, or as the reader scrolled
 * the list with it open before the first pick (`onPanelScroll`). The list
 * holds still while the panel is open, and a pick changes the rows under it
 * at the old offset, so every change made meanwhile opens at this one.
 */
let panelPlace: string | null = null

/** Where a change of the filters made now opens the list (`changeFilter`). */
function placeForChange(): string | null {
  return filterPanelOpen ? panelPlace : readerPlace()
}

// --- Endless scroll: older days load as the end comes near; after a jump, newer days as the top does ---

const sentinel = useTemplateRef<HTMLElement>('sentinel')
const topSentinel = useTemplateRef<HTMLElement>('topSentinel')
let observer: IntersectionObserver | null = null
/**
 * Watches `el` with the layout's <main>, the page's scroller, as the root, so
 * the margins reach beyond its visible ends: with the viewport as root, <main>
 * would clip the sentinels until they scrolled into sight. Outside the layout
 * (in a test) the root is the viewport.
 */
function observe(el: HTMLElement) {
  if (typeof IntersectionObserver === 'undefined') return
  observer ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        // Told apart by their own mark: a late report may come for one already gone.
        if (!(entry.target instanceof HTMLElement)) continue
        if (entry.target.dataset.sentinel === 'newer') void loadNewer()
        else if (entry.target.dataset.sentinel === 'older') void list.loadMore()
      }
    },
    { root: el.closest('main'), rootMargin: '600px 0px 600px 0px' },
  )
  observer.observe(el)
}
for (const target of [sentinel, topSentinel]) {
  watch(target, (el, old) => {
    if (old) observer?.unobserve(old)
    if (el) observe(el)
  })
}
/** The browser reports changes only: after a change that may leave `el` in view, look again. */
function lookAgain(el: HTMLElement | null) {
  if (!el || !observer) return
  observer.unobserve(el)
  observer.observe(el)
}
watch(
  [past, done, atTop],
  () => {
    lookAgain(sentinel.value)
    lookAgain(topSentinel.value)
  },
  { flush: 'post' },
)
onBeforeUnmount(() => observer?.disconnect())

/**
 * Loads the newer days above the top after a jump, with the row the reader
 * sees first held where it is on screen: rows (and, at today, the future
 * block) added above would push it down. It is measured right before they
 * are added, so a scroll made while the page was read counts. While the
 * Filter panel is open the list holds still (see `openIfReady`): no page is
 * asked for — the panel's closing looks at the top again — and one already on
 * its way parks its row for the closing to put back, as a density switch does.
 */
async function loadNewer() {
  if (filterPanelOpen) return
  let held = null as HeldRow | null
  await list.loadNewer(() => {
    held = topRow()
  })
  if (!held) return
  if (filterPanelOpen) heldForPanel ??= held
  else await holdRow(held)
}

// --- Row density (per device, see the layout store) ---

/**
 * Where the list comes into view, as a viewport y: below the pinned area and
 * below the day header stuck under it (a day's header sticks while its rows
 * scroll under it; one pushed out by the next day still covers a part). The
 * headers come in order: after the first one clear of the pinned area, none is
 * stuck. A px of slack: the headers stick at the pinned area's whole-px height.
 */
function listShowsFrom(area: HTMLElement, list: HTMLElement): number {
  const pinnedBottom = area.getBoundingClientRect().bottom
  let y = pinnedBottom
  for (const header of list.querySelectorAll('[data-day-header]')) {
    const box = header.getBoundingClientRect()
    if (box.top > pinnedBottom + 1) break
    y = Math.max(y, box.bottom)
  }
  return y
}

/** The row `find` picks against where the list comes into view (`listShowsFrom`). Null with no rows. */
function rowInView(find: (list: HTMLElement, y: number) => HTMLElement | null): HTMLElement | null {
  const area = pinned.value
  const list = daysList.value
  return area && list ? find(list, listShowsFrom(area, list)) : null
}

/** The row the reader sees first: the first to start in view. Null with no rows. */
function firstRowInView(): HTMLElement | null {
  return rowInView(firstRowBelow)
}

/** The row the reader sees first, and how far below the scroller's top it lies. Null with no rows. */
function topRow(): HeldRow | null {
  const main = pinned.value?.closest('main')
  const row = firstRowInView()
  const id = row?.dataset.id
  return main && row && id ? { id, offset: anchorOffset(main, row) } : null
}

/**
 * Puts the row back where it was on screen once the rows have re-rendered —
 * also when a switch and the Filter panel's closing land in one render (on the
 * PC a click on the toolbar's switch closes the open panel). A row no longer
 * listed is let go.
 */
async function holdRow({ id, offset }: HeldRow) {
  await nextTick()
  const main = pinned.value?.closest('main')
  const row = daysList.value?.querySelector(`li[data-id="${id}"]`)
  if (main && row) restoreAnchor(main, row, offset)
}

const actionError = ref<string | null>(null)
/**
 * Switches the rows between full and compact with the row the reader sees
 * first held where it is on screen: every row changes height, and the list
 * would jump to somewhere else. The choice shows at once (optimistic); a save
 * that fails puts the rows back, the row again held, and then says so; nothing
 * is held for the message itself (as `toggleLater`). While the Filter panel is
 * open the list holds still (see `openIfReady`): `hold` only parks the row,
 * and `onFilterPanel` puts it back when the panel closes, after the message
 * (a new list's opening then wins). One row per panel session: after a first
 * switch the list is not yet back in place, and a second would pick another.
 */
async function setDensity(style: TransactionRowStyle) {
  const held = heldForPanel ?? topRow()
  const hold = async () => {
    if (!held) return
    if (filterPanelOpen) heldForPanel = held
    else await holdRow(held)
  }
  actionError.value = null
  // A failure comes back as a value: the rows change, and the row is held, before the save settles.
  const failed = layout.setTransactionRows(style).then(
    () => null,
    (e: unknown) => e as Error,
  )
  await hold()
  const error = await failed
  if (!error) return
  await hold()
  actionError.value = `Could not keep the row style on this device. ${error.message}`
}

async function setHideAmounts(on: boolean) {
  actionError.value = null
  try {
    await layout.setHideAmounts(on)
  } catch (e) {
    actionError.value = `Could not change Hide amounts on this device. ${(e as Error).message}`
  }
}

// --- The Later bar: the rows after today, folded or not (per device, see the layout store) ---

/**
 * Folds or unfolds the rows after today with the bar held where it is on
 * screen: unfolded rows appear under it, folding brings today back under it.
 * The list never jumps (to today or anywhere), and the bar stays the same
 * element, so it keeps the focus. The choice shows at once (optimistic); a
 * save that fails puts it back, the bar again held in place, and then says so:
 * the message above the list pushes the list down and stays in view.
 * The bar is what the reader just tapped: a row held from a density switch in
 * the Filter panel goes (the tap closes the panel, which would put it back).
 */
async function toggleLater(event: MouseEvent) {
  const bar = event.currentTarget
  if (!(bar instanceof Element)) return
  heldForPanel = null
  const main = bar.closest('main')
  const offset = main ? anchorOffset(main, bar) : 0
  const holdBar = async () => {
    await nextTick()
    if (main) restoreAnchor(main, bar, offset)
  }
  const open = !layout.transactionsLaterOpen
  actionError.value = null
  // A failure comes back as a value: the rows change, and the bar is held, before the save settles.
  const failed = layout.setTransactionsLaterOpen(open).then(
    () => null,
    (e: unknown) => e as Error,
  )
  await holdBar()
  const error = await failed
  if (!error) return
  // The rows as they were: the bar where it was. Then the message, with no hold after
  // it — holding the bar would scroll the message up under the pinned area.
  await holdBar()
  actionError.value = `Could not keep the future transactions ${open ? 'open' : 'folded'} on this device. ${error.message}`
}

// --- After a save or an undo: the rows read again where they are (design §4) ---

const transactions = useTransactionsStore()
/** The re-read after the latest write: the focus going back to a row waits for it. */
let rewritten: Promise<void> = Promise.resolve()
/**
 * A write (a save in the dialog, an undo) changes rows on screen, or adds one: the rows on
 * screen are read again in place (`refresh`), the pages loaded and a jump kept, with the row the
 * reader sees first held where it is — a row saved on a day above it would push it down. The
 * list neither moves to today nor anywhere else. While the Filter panel is open the list holds
 * still (see `openIfReady`): the row waits for its closing, as a density switch's does.
 */
async function refreshInPlace() {
  const held = heldForPanel ?? topRow()
  await list.refresh()
  if (!held) return
  if (filterPanelOpen) heldForPanel = held
  else await holdRow(held)
}
watch(
  () => transactions.revision,
  () => {
    rewritten = refreshInPlace()
  },
)

// --- The transaction dialog, kept in the URL (design §4) ---
//
// `?new=<kind>` / `?edit=<id>` open it; the list's other parameters stay. An opener pushes an
// entry, so the phone's Back closes the dialog; the dialog's own closing takes that entry back,
// or, for a deep link (a reload, the home-screen shortcut: nothing of ours to go back to),
// replaces the URL without the dialog's parameters, so it never leaves the app.

const dialogTarget = computed(() => dialogTargetFromQuery(route.query))
const dialog = useTemplateRef<InstanceType<typeof TransactionDialog>>('dialog')
/** Whether this page pushed the history entry the dialog is open on. */
let pushedDialogEntry = false

watch(dialogTarget, (now) => {
  if (now === null) pushedDialogEntry = false
})

/**
 * What opened the dialog, for the focus to go back to once it closes: a button (Add, the
 * floating button, whatever had the focus when N was pressed), or a row by its id — a save may
 * draw the row anew elsewhere, so its Button is looked up then. Null for a deep link.
 */
type Opener = HTMLElement | { row: UUID }
let opener: Opener | null = null

/** The element `opener` stands for now, while it is on the page. */
function openerElement(from: Opener): HTMLElement | null {
  const el =
    from instanceof HTMLElement
      ? from
      : (daysList.value?.querySelector<HTMLElement>(
          `li[data-id="${from.row}"] [data-row-button]`,
        ) ?? null)
  return el?.isConnected ? el : null
}

/**
 * Once the dialog has closed, the focus goes back to its opener — after PrimeVue's own return,
 * which knows only what had the focus (not a row clicked on its content, nor a button Safari did
 * not focus), and after the re-read a save brings. With the opener gone (the row deleted), the
 * page's scroller keeps it. Without scrolling: the list keeps its place.
 */
watch(
  dialogTarget,
  async (now, was) => {
    const from = opener
    if (now !== null || was === null || from === null) return
    await rewritten
    await nextTick()
    if (dialogTarget.value !== null) return
    opener = null
    const back = openerElement(from) ?? pinned.value?.closest('main')
    back?.focus({ preventScroll: true })
  },
  { flush: 'post' },
)

/** Opens the dialog for `target` on a new history entry; the focus goes back to `from` on close. */
async function openDialog(target: DialogTarget, from: Opener | null = null) {
  opener = from
  pushedDialogEntry = true
  const failure = await router.push({
    query: { ...queryWithout(DIALOG_PARAMS), ...dialogQuery(target) },
  })
  if (failure) pushedDialogEntry = false
}
defineExpose({ openDialog })

// --- Its openers (design §4, UX17): Add, the floating button, N, a row ---

const NEW_EXPENSE: DialogTarget = { mode: 'new', kind: 'expense' }

/** Add, the floating button, N: a new expense; the focus comes back to `from` (an element). */
function openNew(from: EventTarget | null) {
  return openDialog(
    NEW_EXPENSE,
    from instanceof HTMLElement && from !== document.body ? from : null,
  )
}
/** A row, clicked or pressed: edit it; the focus comes back to the row. */
function openRow(id: UUID) {
  return openDialog({ mode: 'edit', id }, { row: id })
}

/** A field that takes typed letters: N is its own there. */
const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.closest('input, textarea, select') !== null)

/**
 * N opens a new expense (UX17): with no modifier, nothing editable focused, and nothing open
 * over the list — the dialog, the Filter panel, any other dialog, or an open menu or list that
 * has the focus. The letter N on a Latin layout; on another (Cyrillic), the key where N is.
 */
function onKeydown(event: KeyboardEvent) {
  const isN = /^n$/i.test(event.key) || (!/^[a-z]$/i.test(event.key) && event.code === 'KeyN')
  if (!isN || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (event.repeat || event.isComposing || event.defaultPrevented || isTyping(event.target)) return
  if (dialogTarget.value !== null || filterPanelOpen) return
  if (document.querySelector('[role="dialog"], [aria-modal="true"]') !== null) return
  if (event.target instanceof Element && event.target.closest('[aria-expanded="true"]')) return
  event.preventDefault()
  void openNew(document.activeElement)
}
onMounted(() => document.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))

/** The dialog is done (✕, Cancel, Save, Delete, Discard): no entry of its own is left behind. */
function closeDialog() {
  if (dialogTarget.value === null) return
  if (pushedDialogEntry) {
    pushedDialogEntry = false
    router.back()
  } else {
    router.replace({ query: queryWithout(DIALOG_PARAMS) })
  }
}

/** A kind switch in a new dialog rewrites `new=`, with no history entry. In a saved one the kind is only news. */
function onDialogKind(kind: TransactionKind) {
  const target = dialogTarget.value
  if (target?.mode !== 'new' || target.kind === kind) return
  router.replace({
    query: { ...queryWithout(DIALOG_PARAMS), ...dialogQuery({ mode: 'new', kind }) },
  })
}

/**
 * Leaving the dialog's parameters (Back, another page) while something was typed asks first and
 * stays; Discard closes the dialog, which navigates again. Moving to another kind of a new dialog
 * (or filtering the list underneath) is not leaving.
 */
function mayLeaveDialog(from: LocationQuery, to: { path: string; query: LocationQuery }) {
  const was = dialogTargetFromQuery(from)
  if (was === null || dialog.value === null) return true
  const next = to.path === route.path ? dialogTargetFromQuery(to.query) : null
  const same =
    next !== null &&
    next.mode === was.mode &&
    (was.mode === 'new' || (next.mode === 'edit' && next.id === was.id))
  if (same || !dialog.value.hasChanges) return true
  dialog.value.askDiscard()
  return false
}
onBeforeRouteUpdate((to, from) => mayLeaveDialog(from.query, to))
onBeforeRouteLeave((to, from) => mayLeaveDialog(from.query, to))

const isDev = import.meta.env.DEV
</script>

<template>
  <!-- As tall as the scroller at least, its content too: the floating button's row, at the end,
       then reaches the screen's bottom corner even on a short list. -->
  <Card
    class="flex min-h-full flex-col"
    :pt="{ body: { class: 'flex-1' }, content: { class: 'flex flex-1 flex-col' } }"
  >
    <template #content>
      <div
        class="mx-auto flex w-full max-w-5xl flex-col gap-3"
        :style="{ [TIME_VAR]: timeColumnWidth() }"
      >
        <!-- Pinned to the top of the scroller while the list scrolls under it. Its rows
             carry the vertical padding: with nothing in them it is 0 px high. -->
        <div ref="pinned" data-pinned class="sticky top-0 z-10 bg-(--p-card-background)">
          <TransactionFilterBar
            :state="state"
            :jumped-to="movedTo"
            :density="layout.transactionRows"
            :hide-amounts="layout.hideAmounts"
            :balance-now="balanceNow"
            @change="changeFilter"
            @jump="jumpTo"
            @density="setDensity"
            @hide-amounts="setHideAmounts"
            @panel="onFilterPanel"
            @add="openNew($event.currentTarget)"
          />
          <TransactionStatementHeader
            v-if="statementAccount"
            :account="statementAccount"
            :balance-now="balanceNow"
          />
          <TransactionColumnLabels
            :layout="columnLayout(layout.transactionRows, oneAccountId !== null)"
            :base="money.baseCurrency"
          />
        </div>

        <Message v-if="loadError" severity="error" :closable="false">{{ loadError }}</Message>
        <Message v-if="list.error.value" severity="error" :closable="false">{{
          list.error.value
        }}</Message>
        <Message v-if="actionError" severity="error" :closable="false">{{ actionError }}</Message>

        <!-- Also while a new list loads after an empty one (Clear filters): the
             old emptiness says nothing about the new list. -->
        <p
          v-if="!ready || (isEmpty && list.loading.value)"
          role="status"
          class="text-gray-500 dark:text-gray-400"
        >
          Loading transactions…
        </p>

        <template v-else-if="isEmpty && !list.error.value && !loadError">
          <div v-if="filtering" class="flex flex-col items-center gap-3 py-10 text-center">
            <span class="pi pi-search text-4xl text-gray-400" aria-hidden="true" />
            <p class="text-gray-600 dark:text-gray-300">Nothing matches</p>
            <Button
              label="Clear filters"
              icon="pi pi-filter-slash"
              severity="secondary"
              @click="clearFilters"
            />
          </div>
          <div v-else class="flex flex-col items-center gap-3 py-10 text-center">
            <span class="pi pi-list text-4xl text-gray-400" aria-hidden="true" />
            <p class="text-gray-600 dark:text-gray-300">No transactions yet</p>
            <template v-if="isDev">
              <p class="max-w-sm text-sm text-gray-500 dark:text-gray-400">
                Development build: Settings has an "Add demo transactions" button.
              </p>
              <Button
                as="router-link"
                to="/settings"
                label="Open Settings"
                icon="pi pi-cog"
                severity="secondary"
                text
              />
            </template>
          </div>
        </template>

        <template v-else-if="!isEmpty">
          <div ref="daysList" class="relative flex flex-col gap-4">
            <!-- After a jump, until the list reaches today: the newer days load as it nears
                 the view. Out of the flow, so it adds no gap above the first day. -->
            <div
              v-if="!atTop"
              ref="topSentinel"
              class="pointer-events-none absolute inset-x-0 top-0 h-px"
              aria-hidden="true"
              data-sentinel="newer"
            />
            <!-- The bar and, unfolded, the future days: one block on its own background, down to Today. -->
            <div
              v-if="laterSpan"
              class="-mx-2 flex flex-col gap-4 rounded-lg p-2"
              :class="FUTURE_BG"
              data-future-block
            >
              <TransactionLaterBar
                :count="future.length"
                :first-day="laterSpan.first"
                :last-day="laterSpan.last"
                :today="today"
                :open="layout.transactionsLaterOpen"
                @toggle="toggleLater"
              />
              <div
                v-if="layout.transactionsLaterOpen"
                :id="LATER_DAYS_ID"
                class="flex flex-col gap-4"
              >
                <TransactionDay
                  v-for="d in laterDays"
                  :key="d.day"
                  v-bind="dayProps"
                  :day="d.day"
                  :rows="d.rows"
                  :end="dayEnds.get(d.day) ?? null"
                  @open="openRow"
                />
              </div>
            </div>
            <TransactionDay
              v-for="d in pastDays"
              :key="d.day"
              v-bind="dayProps"
              :day="d.day"
              :rows="d.rows"
              :end="dayEnds.get(d.day) ?? null"
              @open="openRow"
            />
          </div>
          <div v-if="!done" ref="sentinel" class="h-px" aria-hidden="true" data-sentinel="older" />
          <p
            v-if="list.loading.value"
            role="status"
            class="text-center text-sm text-gray-500 dark:text-gray-400"
          >
            Loading…
          </p>
        </template>
      </div>
      <!-- The phone's Add (§4): a round button in the bottom corner. Sticky in <main>, the page's
           scroller, it sits above a bottom navigation with nothing measured. The row lets taps
           through to the list under it, but on the button. -->
      <div
        class="pointer-events-none sticky bottom-4 z-10 mt-auto flex justify-end md:hidden"
        data-add-corner
      >
        <Button
          icon="pi pi-plus"
          rounded
          aria-label="New expense"
          class="pointer-events-auto h-14! w-14! shadow-lg"
          @click="openNew($event.currentTarget)"
        />
      </div>
      <TransactionDialog
        ref="dialog"
        :target="dialogTarget"
        :list-account-id="oneAccountId"
        @close="closeDialog"
        @kind="onDialogKind"
      />
    </template>
  </Card>
</template>
