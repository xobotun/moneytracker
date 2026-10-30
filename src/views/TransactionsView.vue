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
import { TIME_VAR, timeColumnWidth } from '@/components/transactions/columns'
import TransactionDay from '@/components/transactions/TransactionDay.vue'
import TransactionFilterBar from '@/components/transactions/TransactionFilterBar.vue'
import { focusScrollerOf } from '@/components/focusScroller'
import { getTransactionsRepository } from '@/db/init'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { TransactionListOrder } from '@/db/repositories/TransactionsRepository'
import type { Transaction } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { deviceZone } from '@/format/date'
import { useAccountsStore } from '@/stores/accounts'
import { useLayoutStore, type TransactionRowStyle } from '@/stores/layout'
import { useMoneySettingsStore } from '@/stores/moneySettings'
import { useTagsStore } from '@/stores/tags'
import {
  activeFilterCount,
  EMPTY_FILTER,
  filterFromQuery,
  filterToQuery,
  focusCategories,
  toListFilter,
  type ListFilterState,
} from '@/transactions/filter'
import { happenedOn, liveTag } from '@/transactions/rowModel'
import { useDayRates } from './useDayRates'
import { usePinnedHeader } from './usePinnedHeader'
import { useToday } from './useToday'
import { useTransactionList, type TransactionListParams } from './useTransactionList'

// The Transactions list (docs/plans/2026-10-28-transactions-list-design.md):
// read-only, newest first, opening at today with later days above.

const route = useRoute()
const router = useRouter()
const accounts = useAccountsStore()
const tags = useTagsStore()
const layout = useLayoutStore()
const money = useMoneySettingsStore()

// --- Filters: kept in the URL (account, tag, date, q) ---

const FILTER_KEYS = ['account', 'tag', 'date', 'q']
const state = computed(() => filterFromQuery(route.query))
const filtering = computed(() => activeFilterCount(state.value) > 0 || state.value.q !== '')

/**
 * Puts `next` in the URL at once, keeping any other query parameter. Never
 * after an await: a snapshot held across one would undo a change made in
 * the meantime (a chip removed, more text typed).
 */
function changeFilter(next: ListFilterState) {
  const others = Object.fromEntries(
    Object.entries(route.query).filter(([key]) => !FILTER_KEYS.includes(key)),
  )
  return router.replace({ query: { ...others, ...filterToQuery(next) } })
}

/** `changeFilter` from a button that the change takes away ("Back to today", "Clear filters"). */
function leaveWith(event: Event, next: ListFilterState) {
  focusScrollerOf(event.currentTarget)
  return changeFilter(next)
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
// Read once for every row, like today: a row names its zone when it is another.
const zone = deviceZone()
// With one account, the order of its bank statement: when each transaction happened (§3).
const order = computed<TransactionListOrder>(() =>
  state.value.accountId ? 'transaction_at' : 'effective',
)
const params = computed<TransactionListParams>(() => ({
  filter: toListFilter(state.value, tags.tags, descriptions.value ?? []),
  order: order.value,
  today: today.value,
  startDay: state.value.date,
  accountId: state.value.accountId,
}))
const list = useTransactionList(params)
const { future, past, balances, dayEnds, done } = list
const focus = computed(() => focusCategories(state.value, tags.tags))

interface Day {
  day: string
  rows: { transaction: Transaction; balance: MoneyAmount | null }[]
}

/** The future block and the older days, in order, grouped by day. */
const days = computed<Day[]>(() => {
  const result: Day[] = []
  const sums = balances.value
  for (const row of [...future.value, ...past.value]) {
    const item = { transaction: row.transaction, balance: sums.get(row.transaction.id) ?? null }
    const last = result[result.length - 1]
    if (last?.day === row.day) last.rows.push(item)
    else result.push({ day: row.day, rows: [item] })
  }
  return result
})
const isEmpty = computed(() => future.value.length === 0 && past.value.length === 0)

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
 * A tag or account in the URL that is no more: a merged tag becomes the tag
 * it went into; a deleted tag or account, or an unknown id, is dropped — no
 * chip should claim a filter that does nothing.
 */
async function repairUrl() {
  const s = state.value
  let next = s
  if (s.tagId !== null) {
    const live = liveTag(s.tagId, tags.byId)
    if (live?.id !== s.tagId) next = { ...next, tagId: live?.id ?? null }
  }
  if (s.accountId !== null && !accounts.accounts.some((a) => a.id === s.accountId)) {
    next = { ...next, accountId: null }
  }
  if (next !== s) await changeFilter(next)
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
 * Puts the first day from today back right under the pinned toolbar, with the
 * later days above it, at once — no animation. scrollIntoView moves whichever
 * element scrolls (the layout's <main>); the day's scroll margin, the
 * toolbar's height as it is now (it wraps on a narrow screen and grows with
 * the chips), keeps the toolbar from covering it. Without later days (a jump
 * to a date has none) there is nothing above to skip: the page opens at its
 * top, toolbar and first day in view — the scroller may still hold the last
 * list's offset, which would hide that day.
 */
function openAtToday() {
  const first = past.value[0]?.day
  const section =
    first === undefined
      ? null
      : daysList.value?.querySelector<HTMLElement>(`section[data-day="${first}"]`)
  if (future.value.length > 0 && section) {
    section.style.scrollMarginTop = `${pinned.value?.offsetHeight ?? 0}px`
    section.scrollIntoView({ block: 'start', behavior: 'instant' })
  } else {
    const main = pinned.value?.closest('main')
    if (main) main.scrollTop = 0
  }
}

/**
 * Every new list opens like the page: on the first render and after each
 * reload — the search, the account, the tag, a new start day (a jump, Back to
 * today). The old offset belongs to the old list: kept, it would hide the
 * newest matches above the view. The toolbar is pinned, so the box being typed
 * in stays put, and scrolling never moves the focus. Only reloads count:
 * loading older days (endless scroll) and rates filling in leave the
 * position alone.
 *
 * While the Filter panel is open the list stays where it is: PrimeVue closes
 * the panel whenever the page scrolls, which would take the focus away from
 * the field picked in. The panel holds the account, the tag and the date
 * together, so picks keep it open; the list opens at its new position once
 * the panel closes (the focus stays with the Filter button, or wherever the
 * closing click put it). Only a new list too short for the old offset still
 * scrolls, and closes the panel: the Filter button then keeps the focus.
 */
let filterPanelOpen = false
let openPending = false
function openIfReady() {
  if (!ready.value) return
  if (filterPanelOpen) openPending = true
  else openAtToday()
}
// Each reload brings a new future block (loadMore never does).
watch(future, openIfReady, { flush: 'post' })

// The layout's <main> while scroll anchoring is off on it: it outlives this page.
let unanchored: HTMLElement | null = null
function onFilterPanel(open: boolean) {
  filterPanelOpen = open
  // Nor does the browser move it: the first pick adds the row of chips to the
  // toolbar, and scroll anchoring would scroll the list by its height.
  unanchored?.style.removeProperty('overflow-anchor')
  unanchored = open ? (pinned.value?.closest('main') ?? null) : null
  unanchored?.style.setProperty('overflow-anchor', 'none')
  if (open || !openPending) return
  openPending = false
  openIfReady()
}
// Leaving with the panel open (Back, a link) never reports it closed: the
// other pages keep their scroll anchoring. A pending opening goes with the page.
onBeforeUnmount(() => unanchored?.style.removeProperty('overflow-anchor'))

// --- Endless scroll: older days load as the end comes near ---

const sentinel = useTemplateRef<HTMLElement>('sentinel')
let observer: IntersectionObserver | null = null
/**
 * Watches `el` with the layout's <main>, the page's scroller, as the root, so
 * the margin reaches below its visible end: with the viewport as root, <main>
 * would clip the sentinel until it scrolled into sight. Outside the layout (in
 * a test) the root is the viewport.
 */
function observe(el: HTMLElement) {
  if (typeof IntersectionObserver === 'undefined') return
  observer ??= new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) void list.loadMore()
    },
    { root: el.closest('main'), rootMargin: '0px 0px 600px 0px' },
  )
  observer.observe(el)
}
watch(sentinel, (el, old) => {
  if (old) observer?.unobserve(old)
  if (el) observe(el)
})
// The browser reports changes only: after a load that leaves the end in view, look again.
watch(
  [past, done],
  () => {
    const el = sentinel.value
    if (!el || !observer) return
    observer.unobserve(el)
    observer.observe(el)
  },
  { flush: 'post' },
)
onBeforeUnmount(() => observer?.disconnect())

// --- Row density (per device, see the layout store) ---

const actionError = ref<string | null>(null)
async function setDensity(style: TransactionRowStyle) {
  actionError.value = null
  try {
    await layout.setTransactionRows(style)
  } catch (e) {
    actionError.value = `Could not keep the row style on this device. ${(e as Error).message}`
  }
}

async function setHideAmounts(on: boolean) {
  actionError.value = null
  try {
    await layout.setHideAmounts(on)
  } catch (e) {
    actionError.value = `Could not change Hide amounts on this device. ${(e as Error).message}`
  }
}

const isDev = import.meta.env.DEV
</script>

<template>
  <Card>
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
            :density="layout.transactionRows"
            :hide-amounts="layout.hideAmounts"
            @change="changeFilter"
            @density="setDensity"
            @hide-amounts="setHideAmounts"
            @panel="onFilterPanel"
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
              @click="leaveWith($event, EMPTY_FILTER)"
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
          <div ref="daysList" class="flex flex-col gap-4">
            <TransactionDay
              v-for="d in days"
              :key="d.day"
              :day="d.day"
              :today="today"
              :rows="d.rows"
              :mode="layout.transactionRows"
              :order="order"
              :view-account-id="state.accountId"
              :focus="focus"
              :table-for="tableFor"
              :now="now"
              :device-zone="zone"
              :end="dayEnds.get(d.day) ?? null"
            />
          </div>
          <div v-if="!done" ref="sentinel" class="h-px" aria-hidden="true" />
          <p
            v-if="list.loading.value"
            role="status"
            class="text-center text-sm text-gray-500 dark:text-gray-400"
          >
            Loading…
          </p>
        </template>
      </div>
    </template>
  </Card>
</template>
