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
import { useRoute, useRouter } from 'vue-router'
import Button from 'primevue/button'
import Card from 'primevue/card'
import Message from 'primevue/message'
import { TIME_VAR, columnLayout, timeColumnWidth } from '@/components/transactions/columns'
import TransactionStatementHeader from '@/components/transactions/TransactionStatementHeader.vue'
import TransactionDialog from '@/components/transactions/dialog/TransactionDialog.vue'
import CorrectionDialog from '@/components/transactions/CorrectionDialog.vue'
import UndoToast from '@/components/transactions/UndoToast.vue'
import TransactionColumnLabels from '@/components/transactions/TransactionColumnLabels.vue'
import TransactionDay from '@/components/transactions/TransactionDay.vue'
import TransactionFilterBar from '@/components/transactions/TransactionFilterBar.vue'
import TransactionLaterBar, {
  LATER_DAYS_ID,
} from '@/components/transactions/TransactionLaterBar.vue'
import { FUTURE_BG, useRowSupport } from '@/components/transactions/rowShared'
import { groupByDay } from '@/transactions/groupByDay'
import { focusScrollerOf } from '@/components/focusScroller'
import { getBalanceCorrectionsRepository, getTransactionsRepository } from '@/db/init'
import { zeroMoney, type MoneyAmount } from '@/db/MoneyAmount'
import type { TransactionListOrder } from '@/db/repositories/TransactionsRepository'
import type { BalanceCorrection } from '@/db/types'
import type { ShortId } from '@/db/shortId'
import { addDays } from '@/money/dates'
import {
  isCorrectionRow,
  withCorrections,
  type CorrectionListRow,
  type DayRow,
  type ListEntry,
} from '@/transactions/correctionRows'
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
import { useToday } from '@/composables/useToday'
import { useDialogOpeners } from './useDialogOpeners'
import { usePinnedHeader } from './usePinnedHeader'
import { useDayHeaderHeight } from './useDayHeaderHeight'
import { anchorOffset, firstRowBelow, firstRowEndingBelow, restoreAnchor } from './scrollAnchor'
import { useTransactionList, type TransactionListParams } from './useTransactionList'
import { holdStartupWork } from '@/startupWork'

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
const filtering = computed(
  () =>
    activeFilterCount(state.value) > 0 || state.value.q !== '' || state.value.importedAt !== null,
)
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

// The descriptions, for the search (the transactions' own and the balance corrections' notes):
// read when first searched, and again after a write while
// searching (`refreshInPlace`; a write while not searching forgets them instead). Until they
// arrive the search covers tag names only; their arrival changes the list's params, which
// reloads it (an overtaken load is dropped).
const descriptions = shallowRef<{ id: UUID; description: string }[] | null>(null)
let descriptionsRead: Promise<void> | null = null
function readDescriptions(): Promise<void> {
  descriptionsRead ??= Promise.all([
    getTransactionsRepository().descriptions(),
    getBalanceCorrectionsRepository().notes(),
  ])
    .then(([rows, notes]) => {
      descriptions.value = [...rows, ...notes]
    })
    .catch((e: unknown) => {
      descriptionsRead = null
      throw e
    })
  return descriptionsRead
}
/** Why the search's last read of the descriptions failed; a later read that works takes it back. */
const searchError = ref<string | null>(null)
function readForSearch(): Promise<void> {
  return readDescriptions().then(
    () => {
      searchError.value = null
    },
    (e: unknown) => {
      searchError.value = loadErrorText(e)
    },
  )
}
const searching = computed(() => state.value.q.trim() !== '')
watch(searching, (on) => {
  if (on) void readForSearch()
  else searchError.value = null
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
  // A new list is the reader's move: the filters in the URL, the day. What they resolve to (tag
  // sub-trees, description matches) changes with a write too, which refreshes in place.
  key: JSON.stringify([state.value, today.value, jumpDay.value]),
}))
const list = useTransactionList(params)
/**
 * The descriptions arriving while there were none (the first search, or the first since a write
 * forgot them) widen the search: the list starts over with the matches they bring (none, none to
 * show). Read again after a write while searching, they come with its refresh.
 */
watch(descriptions, (now, was) => {
  if (was === null && now !== null && (params.value.filter.search?.ids.length ?? 0) > 0) {
    void list.reload()
  }
})
/** The one selected account, once it is known (the statement header). */
const statementAccount = computed(() =>
  oneAccountId.value === null
    ? undefined
    : accounts.accounts.find((a) => a.id === oneAccountId.value),
)
const { future, past, corrections, balances, dayEnds, endsFor, done, atTop } = list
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
  rows: DayRow[]
}

/** `rows`, in order, grouped by day, each with its running balance (one account only). */
function byDay(rows: readonly ListEntry[], sums: ReadonlyMap<UUID, MoneyAmount>): Day[] {
  return groupByDay(rows, (row) => row.day).map(({ day, rows }) => ({
    day,
    rows: rows.map((row): DayRow => {
      if (isCorrectionRow(row)) {
        return { correction: row, balance: sums.get(row.correction.id) ?? null }
      }
      return { transaction: row.transaction, balance: sums.get(row.transaction.id) ?? null }
    }),
  }))
}

/**
 * The rows after today with the balance corrections among them (design of corrections §4): the
 * future block holds every row after today, so every correction after today belongs there.
 */
const futureEntries = computed<ListEntry[]>(() =>
  withCorrections(
    future.value,
    corrections.value,
    { from: addDays(today.value, 1), to: '9999-12-31' },
    order.value,
  ),
)
/**
 * Today and the older days loaded, with the corrections among them: those on the days the pages
 * span, from the newest loaded (today, once the list reaches it) down to the oldest loaded day —
 * every older one once the list is read to its end (not when a page failed). A correction on a
 * day not loaded yet comes with the page that reaches it.
 */
const pastEntries = computed<ListEntry[]>(() => {
  const rows = past.value
  // `done` also stops the paging after a failed page: only a list read to its end has no older rows.
  const end = done.value && list.error.value === null
  if (rows.length === 0 && !end) return rows
  const to = atTop.value ? today.value : (rows[0]?.day ?? today.value)
  const from = end ? null : (rows[rows.length - 1]?.day ?? null)
  return withCorrections(rows, corrections.value, { from, to }, order.value)
})
/** Rows after today, above the list: only once it reaches today (after a jump, not until then). */
const showsFuture = computed(() => atTop.value && futureEntries.value.length > 0)
/** The days after today, newest first: behind the Later bar. */
const laterDays = computed(() => byDay(futureEntries.value, balances.value))
/** The first and the last of them, for the bar; null when there are none or they wait for the top (no bar). */
const laterSpan = computed(() => {
  const days = laterDays.value
  const [last, first] = [days[0], days[days.length - 1]]
  return showsFuture.value && last && first ? { first: first.day, last: last.day } : null
})
/** Today and the older days; after a jump, the day jumped to, the older days and the newer ones loaded so far. */
const pastDays = computed(() => byDay(pastEntries.value, balances.value))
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
const isEmpty = computed(() => !showsFuture.value && pastEntries.value.length === 0)

// --- Rates: each shown day's, resolved in the background (§8) ---

const { tableFor } = useRowSupport(() => [...future.value, ...past.value].map((r) => r.transaction))

// --- Loading ---

const ready = ref(false)
/** Why the page's first load failed. */
const loadError = ref<string | null>(null)
function loadErrorText(e: unknown): string {
  return `Could not load the transactions. ${(e as Error).message}`
}
function reportLoadError(e: unknown) {
  loadError.value = loadErrorText(e)
}
/** What the page says above the list: its load's failure, else the search's last read's. */
const pageError = computed(() => loadError.value ?? searchError.value)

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

// The app's background work at startup (the budgets' first load) waits until the first rows are
// on screen, so its reads queue behind the list's (final review I3, src/startupWork.ts).
const releaseStartupWork = holdStartupWork()
onBeforeUnmount(releaseStartupWork)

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
  releaseStartupWork()
})

// --- Opening at today ---

const daysList = useTemplateRef<HTMLElement>('daysList')
// The one pinned area: title, toolbar, chips. It stays at the top while the list scrolls.
const pinned = useTemplateRef<HTMLElement>('pinned')
// The page's height as the Filter panel opened, kept while it is open (MTKR-196): a pick may
// make the list shorter than the scroll offset, and the browser's clamp of the scroll would
// close the panel (PrimeVue closes a popover whenever its button's scroller scrolls).
const heldHeight = ref<number | null>(null)
// A control reached with Tab is scrolled to below the pinned area, not under it.
usePinnedHeader(() => pinned.value)
// ... and below the tallest day header stuck under it (MTKR-165), measured, not a fixed 3.5rem.
useDayHeaderHeight(
  () => daysList.value,
  () => [future.value, past.value],
)

/**
 * The day a new list opens at: today's (the first day up to today) — or after
 * a jump the day it landed on: the day jumped to or the nearest earlier one
 * with rows, else the list's oldest day (the page above it is loaded too).
 */
function openingDay(): string | undefined {
  const rows = pastEntries.value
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
  placeList(
    day,
    jumpDay.value === null
      ? todayHasAbove()
      : pastEntries.value[0]?.day !== day || showsFuture.value,
  )
  shownWhenPlaced = dayOnScreen()
}

/** Whether a list at today has days above its first day up to today: the Later rows unfolded. */
const todayHasAbove = () => layout.transactionsLaterOpen && showsFuture.value

/** The section of `day`; null with none. */
const sectionOf = (day: string | undefined) =>
  day === undefined
    ? null
    : (daysList.value?.querySelector<HTMLElement>(`section[data-day="${day}"]`) ?? null)

/**
 * Whether the list sits exactly where a list opened at today puts it: at the page's top, or with
 * the Later rows unfolded, the first day up to today right under the pinned toolbar (a px of
 * slack). Today on screen but scrolled within, or the later rows being read, is not it.
 */
function atTodaysOpening(): boolean {
  const main = pinned.value?.closest('main')
  if (!main) return false
  if (!todayHasAbove()) return main.scrollTop <= 1
  const section = sectionOf(pastEntries.value[0]?.day)
  const area = pinned.value
  if (!section || !area) return false
  return Math.abs(section.getBoundingClientRect().top - area.getBoundingClientRect().bottom) <= 1
}

/**
 * Puts the list back at today's position, as a list opened at today is (`openAtToday`): after a
 * write made there (`refreshInPlace`), also when a jump was scrolled back up to it. With no jump
 * the list now stands where today's opening puts it, so the day on screen is noted as placed
 * (`shownWhenPlaced`): the day's first row saved at the top makes it today, and yesterday's row
 * scrolled to afterwards is the reader's move. After a jump the note stays the day jumped to,
 * which tells `readerPlace` the reader has left it since.
 */
function placeAtToday() {
  placeList(pastEntries.value[0]?.day, todayHasAbove())
  if (jumpDay.value === null) shownWhenPlaced = dayOnScreen()
}

/** `day` right under the pinned toolbar when `above` (something lies above it), else the page's top. */
function placeList(day: string | undefined, above: boolean) {
  const section = sectionOf(day)
  if (above && section) {
    section.style.scrollMarginTop = `${pinned.value?.offsetHeight ?? 0}px`
    section.scrollIntoView({ block: 'start', behavior: 'instant' })
  } else {
    const main = pinned.value?.closest('main')
    if (main) main.scrollTop = 0
  }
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
 * the closing click put it). A new list too short for the old offset does
 * not scroll either: the page keeps the height it had as the panel
 * opened (`heldHeight`) until the panel closes, so the browser has nothing to clamp (MTKR-196).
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
  heldHeight.value = open ? (pinned.value?.closest('[data-transactions-page]')?.getBoundingClientRect().height ?? null) : null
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

/**
 * The day on screen right after the page last put the list in place: a list opened
 * (`openAtToday`), or with no jump, the list put back at today's position after a write
 * (`placeAtToday`).
 */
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
 * A write at today's position puts the list in place too: with no jump, the
 * day on screen then (today, once its first row is saved) is the one the
 * page put it at, so yesterday scrolled to afterwards is the reader's day;
 * after a jump it stays the day jumped to, so today scrolled back up to is
 * the reader's, and a filter change opens there, dropping the jump.
 */
function readerPlace(): string | null {
  if (movedTo.value !== jumpDay.value) return jumpDay.value
  const shown = dayOnScreen()
  if (shown === undefined || shown === shownWhenPlaced) return jumpDay.value
  const atEdge = dayOf(rowInView(firstRowEndingBelow)) ?? shown
  const newest = (atTop.value ? pastEntries.value[0]?.day : undefined) ?? today.value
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

/**
 * The row the reader sees first — passing over `skip`, a row being saved — and how far below the
 * scroller's top it lies. Null with no rows.
 */
function topRow(skip: string | null = null): HeldRow | null {
  const main = pinned.value?.closest('main')
  const row = rowInView((list, y) => firstRowBelow(list, y, skip))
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

// --- The transaction dialog, kept in the URL (design §4): opened from Add, N and the rows ---

const transactions = useTransactionsStore()
/** The re-read after the latest write (`refreshInPlace`): the focus going back to a row waits for it. */
let rewritten: Promise<void> = Promise.resolve()
const dialog = useTemplateRef<InstanceType<typeof TransactionDialog>>('dialog')
const { dialogTarget, openDialog, openNew, openRow, closeDialog, onDialogKind } = useDialogOpeners({
  dialog: () => dialog.value,
  list: () => daysList.value,
  scroller: () => pinned.value?.closest('main') ?? null,
  panelOpen: () => filterPanelOpen,
  rewritten: () => rewritten,
})
defineExpose({ openDialog })

// --- After a save or an undo: the rows read again where they are (design §4) ---

/**
 * A write (a save in the dialog, an undo) changes rows on screen, or adds one: the rows on
 * screen are read again in place (`refresh`), the pages loaded and a jump kept, with the row the
 * reader sees first held where it is — a row saved on a day above it would push it down. That
 * row is measured right before the rows change, so a scroll made meanwhile counts. It is never
 * `editing`, the row saved, when that row may go elsewhere: held, it would take the list to
 * wherever its new day puts it. The one exception: `editing` is itself the row read first and
 * the row above it is the same after the save (`stayedInPlace`, MTKR-228): it is the row held,
 * since holding the next one would carry it under the pinned area as it changes height.
 *
 * What the filter resolves to may change with the write — new description matches, a new
 * sub-category of a category filtered on. While searching, the search's descriptions are read
 * again first (not searching, they are forgotten: the next search reads them), and the refresh
 * reads the filter as it is then; the list's key is the reader's choice (`params`), so neither
 * starts it over at today. While the Filter panel is open the list holds still (see
 * `openIfReady`): the row waits for its closing, as a density switch's does.
 *
 * At today's position — 7N's (`readerPlace` null), and exactly where a list opened at today sits
 * (`atTodaysOpening`) — the list stays there instead, put back as such a list is (`placeAtToday`):
 * held, the row read first would push a row saved or brought back for today above the view — at
 * the till, the reader is at the top and must see the row they just recorded. Scrolled within
 * today, or reading the later rows, the row read first is held as anywhere else; near today's
 * position but not at it (today's first row still in view), a row that lands for today under the
 * pinned area is brought down to the view's top (`revealNewRow`, MTKR-229). A Filter panel
 * opened meanwhile keeps the list still.
 */
async function refreshInPlace(editing: UUID | null) {
  descriptionsRead = null
  if (searching.value) await readForSearch()
  else descriptions.value = null
  let held = null as HeldRow | null
  let edited = null as (HeldRow & { prev: string | null | undefined }) | null
  let before: Set<string> | null = null
  let atToday = false
  await list.refresh(() => {
    atToday = !filterPanelOpen && readerPlace() === null && atTodaysOpening()
    if (atToday) return
    held = heldForPanel ?? topRow(editing)
    if (heldForPanel) return
    const first = editing ? topRow() : null
    if (first && first.id === editing) edited = { ...first, prev: previousRowId(first.id) }
    if (todaysFirstRowInView()) before = rowIdsShown()
  })
  if (atToday) {
    await nextTick()
    if (!filterPanelOpen) placeAtToday()
    return
  }
  if (!held) return
  if (filterPanelOpen) {
    heldForPanel = held
    return
  }
  await holdRow(stayedInPlace(edited) ? edited! : held)
  if (before) revealNewRow(before, editing)
}

/** The ids of the rows in the list, as it is drawn now. */
function rowIdsShown(): Set<string> {
  const ids = new Set<string>()
  for (const row of daysList.value?.querySelectorAll<HTMLElement>('li[data-id]') ?? []) {
    if (row.dataset.id) ids.add(row.dataset.id)
  }
  return ids
}

/** The id of the row listed before row `id`: null for the first, undefined when `id` is not listed. */
function previousRowId(id: string): string | null | undefined {
  const rows = [...(daysList.value?.querySelectorAll<HTMLElement>('li[data-id]') ?? [])]
  const at = rows.findIndex((r) => r.dataset.id === id)
  return at < 0 ? undefined : (rows[at - 1]?.dataset.id ?? null)
}

/** Whether the row read first before a save, if it was the one saved, is listed after the same row as before. */
function stayedInPlace(edited: (HeldRow & { prev: string | null | undefined }) | null): boolean {
  return edited !== null && previousRowId(edited.id) === edited.prev
}

/**
 * Whether the reader is near today's position: the first row of the first day up to today still
 * shows, at least partly, below the pinned area. Further down, a row saved for today lies far
 * above the view and the reader's place is theirs to keep.
 */
function todaysFirstRowInView(): boolean {
  const area = pinned.value
  const list = daysList.value
  const first = sectionOf(pastEntries.value[0]?.day)?.querySelector('li[data-id]')
  return !!(area && list && first && first.getBoundingClientRect().bottom > listShowsFrom(area, list))
}

/**
 * After a write made near today's position: a row now listed that was not before (or the row
 * saved, `editing`, if it moved), in a day up to today, that lies under the pinned area or the stuck
 * day header is scrolled down to the view's top, so the reader sees what they just recorded.
 */
function revealNewRow(before: Set<string>, editing: UUID | null) {
  const area = pinned.value
  const list = daysList.value
  const main = area?.closest('main')
  if (!area || !list || !main) return
  const days = new Set(pastEntries.value.map((e) => e.day))
  const y = listShowsFrom(area, list)
  for (const row of list.querySelectorAll<HTMLElement>('li[data-id]')) {
    const id = row.dataset.id
    const day = row.closest<HTMLElement>('section[data-day]')?.dataset.day
    if (!id || !day || !days.has(day) || (before.has(id) && id !== editing)) continue
    const top = row.getBoundingClientRect().top
    if (top < y) main.scrollTop += top - y
    return
  }
}
watch(
  () => transactions.revision,
  () => {
    const target = dialogTarget.value
    // A sync's re-read has the tags and accounts in already: a filter naming a tag another device
    // merged or deleted, or an account it deleted, is put right before the rows are read (TXLIST-09.10).
    rewritten = repairUrl()
      .catch(reportLoadError)
      .then(() => refreshInPlace(target?.mode === 'edit' ? target.id : null))
      .then(dropRestoredUndos)
  },
)

// --- Balance corrections: entered and edited in a dialog of their own ---

/** The correction dialog: a new correction for an account, or one to edit. */
const correctionVisible = ref(false)
const correctionFor = ref<ShortId | null>(null)
const correctionEdited = ref<BalanceCorrection | null>(null)

/** "Correct balance" by the statement's balance: a new correction of its account, now. */
function correctBalance() {
  if (oneAccountId.value === null) return
  correctionFor.value = oneAccountId.value
  correctionEdited.value = null
  correctionVisible.value = true
}

/** A correction row, clicked or pressed: edit it. */
function openCorrection(row: CorrectionListRow) {
  correctionFor.value = null
  correctionEdited.value = row.correction
  correctionVisible.value = true
}

// --- After a delete: Undo for a few seconds (design §9, UX19) ---

/**
 * A row the dialogs deleted, while its Undo toast shows. Each delete has a toast of its own
 * (stories-build design §2.3, §4.3): a second delete leaves the first one's Undo, each counts
 * its own time, and the newest takes Ctrl/⌘+Z.
 */
interface UndoEntry {
  id: UUID
  /** Told apart per delete, not per row: a row deleted again gets a toast that counts from the start. */
  serial: number
  /** What the row is: a transaction, or a balance correction. */
  kind: 'transaction' | 'correction'
  /** Why its last Undo failed, said in its toast in place of what happened. */
  error: string | null
  /** Its Undos that failed: each one gives its toast the whole time again. */
  attempts: number
}
/** The rows deleted, oldest first, while their toasts show. */
const undoable = ref<UndoEntry[]>([])
const UNDO_SECONDS = 10
/** The rows an Undo is restoring right now. */
const undoing = new Set<UUID>()

/** The entry of row `id`, from the list as it is now (the reactive one), while it shows. */
const undoEntry = (id: UUID) => undoable.value.find((e) => e.id === id)
function dropUndo(id: UUID) {
  undoable.value = undoable.value.filter((e) => e.id !== id)
}

/** A delete: its toast joins the others, the newest. */
let deleteSerial = 0
function onDeleted(id: UUID, kind: 'transaction' | 'correction' = 'transaction') {
  dropUndo(id)
  undoable.value.push({ id, serial: ++deleteSerial, kind, error: null, attempts: 0 })
}

/**
 * After a re-read (another tab's merge brought a deleted row back): the toasts of rows that are
 * live again go, as their Undo would do nothing. One whose Undo runs here ends by itself.
 */
async function dropRestoredUndos(): Promise<void> {
  for (const entry of undoable.value) {
    if (undoing.has(entry.id)) continue
    try {
      const live =
        entry.kind === 'correction'
          ? await getBalanceCorrectionsRepository().findById(entry.id)
          : await getTransactionsRepository().findById(entry.id)
      // Still the same entry: not one that a new delete of the row put there meanwhile.
      if (live !== null && undoEntry(entry.id) === entry && !undoing.has(entry.id)) dropUndo(entry.id)
    } catch (e) {
      console.warn('Could not check whether a deleted row is back.', e)
    }
  }
}

/** Its time ran out: the toast goes — but not under an Undo still running, which says how it ended. */
function onUndoExpired(id: UUID) {
  if (!undoing.has(id)) dropUndo(id)
}

/**
 * Undo (its Button, or Ctrl/⌘+Z on the newest toast) restores the row as a normal edit (it
 * syncs); its re-read rides the store's `revision`, in place like a save's. A tap while that
 * row's Undo runs writes nothing; another toast's Undo runs meanwhile. Once it landed its toast
 * goes, and its Button with it: the page's scroller takes the focus that Button had. One that
 * fails says why in its toast, which stays, the whole time again to try again with it.
 */
async function undoDelete(id: UUID) {
  const entry = undoEntry(id)
  if (!entry || undoing.has(id)) return
  undoing.add(id)
  try {
    if (entry.kind === 'correction') await transactions.restoreCorrection(id)
    else await transactions.restore(id)
  } catch (e) {
    const shown = undoEntry(id)
    if (shown) {
      shown.error = `Could not undo. ${(e as Error).message}`
      shown.attempts++
    }
    return
  } finally {
    undoing.delete(id)
  }
  if (!undoEntry(id)) return
  // The focus on this toast's Undo (not elsewhere, as for the key, nor on another toast) goes to
  // the scroller before the Button goes.
  if (document.activeElement?.closest(`[data-undo="${id}"]`)) focusScrollerOf(pinned.value)
  dropUndo(id)
}

const isDev = import.meta.env.DEV
</script>

<template>
  <!-- As tall as the scroller at least, its content too: the floating button's row, at the end,
       then reaches the screen's bottom corner even on a short list. -->
  <Card
    class="flex min-h-full flex-col"
    data-transactions-page
    :style="heldHeight ? { minHeight: `${heldHeight}px` } : undefined"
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
            @correct="correctBalance"
            @change="changeFilter"
            @jump="jumpTo"
            @density="setDensity"
            @hide-amounts="setHideAmounts"
            @panel="onFilterPanel"
            @add="openNew"
          />
          <TransactionStatementHeader
            v-if="statementAccount"
            :account="statementAccount"
            :balance-now="balanceNow"
            @correct="correctBalance"
          />
          <TransactionColumnLabels
            :layout="columnLayout(layout.transactionRows, oneAccountId !== null)"
            :base="money.baseCurrency"
          />
        </div>

        <Message v-if="pageError" severity="error" :closable="false">{{ pageError }}</Message>
        <Message v-if="list.error.value" severity="error" :closable="false">{{
          list.error.value
        }}</Message>
        <Message v-if="actionError" severity="error" :closable="false">{{ actionError }}</Message>

        <!-- Also while a new list loads after an empty one (Clear filters): the
             old emptiness says nothing about the new list. While a filter or search is
             still on, "Nothing matches" stays up through the reload, so typing on does
             not flicker. -->
        <p
          v-if="!ready || (isEmpty && list.loading.value && !filtering)"
          role="status"
          class="text-gray-500 dark:text-gray-400"
        >
          Loading transactions…
        </p>

        <template v-else-if="isEmpty && !list.error.value && !pageError">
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
            <!-- While a page above is read (MTKR-167): a pill floating under the pinned area, out of
                 the flow (a zero-height sticky box; -mb-4 takes back the list's gap), so it moves
                 no row. -->
            <div
              v-if="list.loadingNewer.value"
              class="sticky top-[var(--pinned-height,0px)] z-[6] -mb-4 h-0"
            >
              <p
                role="status"
                class="absolute inset-x-0 top-2 mx-auto w-fit rounded-full border border-gray-200 bg-(--p-card-background) px-3 py-1 text-sm text-gray-500 shadow-sm dark:border-gray-700 dark:text-gray-400"
                data-loading-newer
              >
                Loading newer days…
              </p>
            </div>
            <!-- The bar and, unfolded, the future days: one block on its own background, down to Today. -->
            <div
              v-if="laterSpan"
              class="-mx-2 flex flex-col gap-4 rounded-lg p-2"
              :class="FUTURE_BG"
              data-future-block
            >
              <TransactionLaterBar
                :count="futureEntries.length"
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
                  @correction="openCorrection"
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
              @correction="openCorrection"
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
      <!-- The phone's Add (§4): a round button in the bottom corner, and at its left, on the PC
           at the bottom left, the Undo toast after a delete (UX19). Sticky in <main>, the page's
           scroller, the row sits above a bottom navigation with nothing measured. It lets taps
           through to the list under it, but on the button and the toast. -->
      <div
        class="pointer-events-none sticky bottom-4 z-10 mt-auto flex items-center gap-3"
        data-add-corner
      >
        <!-- One toast per delete, the newest at the bottom; only it takes Ctrl/⌘+Z. -->
        <div v-if="undoable.length" class="flex min-w-0 flex-col items-stretch gap-2">
          <div
            v-for="(entry, i) in undoable"
            :key="entry.serial"
            class="flex max-w-full"
            :data-undo="entry.id"
          >
            <UndoToast
              :text="
                entry.error ??
                (entry.kind === 'correction' ? 'Correction deleted' : 'Transaction deleted')
              "
              :seconds="UNDO_SECONDS"
              :attempt="entry.attempts"
              :keys="i === undoable.length - 1"
              @undo="undoDelete(entry.id)"
              @expire="onUndoExpired(entry.id)"
            />
          </div>
        </div>
        <div class="ml-auto shrink-0 md:hidden">
          <Button
            icon="pi pi-plus"
            rounded
            aria-label="New expense"
            class="pointer-events-auto h-14! w-14! shadow-lg"
            @click="(e: MouseEvent) => openNew(e.currentTarget)"
          />
        </div>
      </div>
      <TransactionDialog
        ref="dialog"
        :target="dialogTarget"
        :list-account-id="oneAccountId"
        @close="closeDialog"
        @deleted="onDeleted"
        @kind="onDialogKind"
      />
      <CorrectionDialog
        v-model:visible="correctionVisible"
        :account-id="correctionFor"
        :correction="correctionEdited"
        @deleted="onDeleted($event, 'correction')"
      />
    </template>
  </Card>
</template>
