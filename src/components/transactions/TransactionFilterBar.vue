<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useTemplateRef,
  watch,
  type ComponentPublicInstance,
} from 'vue'
import Button from 'primevue/button'
import IconField from 'primevue/iconfield'
import InputIcon from 'primevue/inputicon'
import InputText from 'primevue/inputtext'
import SelectButton from 'primevue/selectbutton'
import DateInput from '@/components/DateInput.vue'
import MoneyText from '@/components/MoneyText.vue'
import PageTitle from '@/components/PageTitle.vue'
import { PAGE_ACTIONS_ID, usePageBar } from '@/components/pageBar'
import { focusScrollerOf } from '@/components/focusScroller'
import type { MoneyAmount } from '@/db/MoneyAmount'
import { useAccountsStore } from '@/stores/accounts'
import type { TransactionRowStyle } from '@/stores/layout'
import { activeFilterCount, statementAccountId, type ListFilterState } from '@/transactions/filter'
import TransactionFilterChips from './TransactionFilterChips.vue'
import { CORRECTION_ICON_CLASS } from './correctionLook'
import TransactionFilterPanel from './TransactionFilterPanel.vue'

/**
 * The Transactions page's filter bar (design §2, §7): the search box, the
 * Filter button with the number of accounts and tags picked, which opens a
 * panel with the accounts, one picker per tag kind (several of each may be
 * picked) and Jump to a date (a move of the list, not a filter: a day picked
 * closes the panel), and the row
 * density beside them, then on the PC Add; under it, Back to today while the list is moved, and
 * each account and tag picked as a chip that removes it. The Filter button
 * with its panel (`TransactionFilterPanel`) and the chips
 * (`TransactionFilterChips`) are shared; this bar puts Jump to a date and Rows
 * in the panel. It holds no filter
 * of its own: `state` comes from the URL, `jumpedTo` from the list on screen,
 * and every change is emitted.
 */
const props = defineProps<{
  state: ListFilterState
  /** The day the list was moved to (Jump to a date), shown in its picker; null while it is at today. */
  jumpedTo: string | null
  density: TransactionRowStyle
  /** The Hide amounts setting (per device): amounts show a placeholder until tapped. */
  hideAmounts: boolean
  /** The selected account's "balance now" (beside its chip on a phone; by the Balances setting: as of today, or with the rows still to come); null without one or while it loads. */
  balanceNow: MoneyAmount | null
}>()
const emit = defineEmits<{
  change: [state: ListFilterState]
  /** Jump to a date: move the list to the day, or back to today (null). It filters nothing. */
  jump: [day: string | null]
  density: [style: TransactionRowStyle]
  hideAmounts: [on: boolean]
  /** The Filter panel opened (true) or closed (false). */
  panel: [open: boolean]
  /** The Add button: a new transaction; the button, for the focus to come back to. */
  add: [opener: HTMLElement]
  /** "Correct balance" beside the one account's balance on a phone: a balance correction of it. */
  correct: []
}>()

const bar = usePageBar()
const accounts = useAccountsStore()

// --- Search: typed text reaches the URL after a pause ---

const SEARCH_DELAY_MS = 250
const text = ref(props.state.q)
let timer: ReturnType<typeof setTimeout> | undefined
// On a phone the field hides behind a search button until it is needed; from
// `md` up it is always there (the classes), and this only keeps the title honest.
const SEARCH_ID = 'transactions-search'
const expanded = ref(props.state.q !== '')
const searchField = useTemplateRef<HTMLElement>('searchField')
const searchButton = useTemplateRef<ComponentPublicInstance>('searchButton')
// A change from elsewhere (Clear filters, a link) shows in the box, and opens or closes it.
watch(
  () => props.state.q,
  (q) => {
    if (q !== text.value.trim()) text.value = q
    if (q !== '') expanded.value = true
    else if (!searchField.value?.contains(document.activeElement)) expanded.value = false
  },
)
// The page's title (or the top bar's) gives way to the open field.
watch(
  expanded,
  (open) => {
    bar.titleHidden.value = open
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  bar.titleHidden.value = false
})

const titleClass = computed(() => ['text-xl font-semibold', expanded.value && 'max-md:sr-only'])

async function openSearch() {
  expanded.value = true
  await nextTick()
  searchField.value?.querySelector('input')?.focus()
}

/** Collapses the field; `focusButton` hands the focus to the search button (not when the user moved it). */
async function collapseSearch(focusButton: boolean) {
  expanded.value = false
  if (!focusButton) return
  await nextTick()
  ;(searchButton.value?.$el as HTMLElement | undefined)?.focus()
}

/**
 * The Close button: clears the text at once (no debounce wait) and collapses.
 * Nothing is emitted when no search is active: closing an empty field changes no
 * filter, and a change would open the list again (at the day on screen).
 */
function closeSearch() {
  clearTimeout(timer)
  text.value = ''
  if (props.state.q !== '') emit('change', { ...props.state, q: '' })
  return collapseSearch(true)
}

/** An empty field with the focus gone collapses; a move onto the Close button waits for its click. */
function onSearchBlur(event: FocusEvent) {
  if (text.value.trim() !== '') return
  const to = event.relatedTarget
  if (to instanceof Node && searchField.value?.contains(to)) return
  void collapseSearch(false)
}

function onSearchEscape() {
  if (text.value.trim() === '') void collapseSearch(true)
}
function typed(value: string | undefined) {
  text.value = value ?? ''
  clearTimeout(timer)
  timer = setTimeout(() => {
    const q = text.value.trim()
    if (q !== props.state.q) emit('change', { ...props.state, q })
  }, SEARCH_DELAY_MS)
}
onBeforeUnmount(() => clearTimeout(timer))

// --- The Filter panel (TransactionFilterPanel), with Jump to a date and Rows in it ---

const filterPanel = useTemplateRef<InstanceType<typeof TransactionFilterPanel>>('filterPanel')

/**
 * The Filter panel opened or closed: the page hears it, as it holds the list
 * still meanwhile. A day picked or typed in Jump to a date and not yet taken
 * moves the list as the panel closes, told first: a jump wins over whatever
 * the page held back for the closing (a filter picked earlier in the panel
 * waits to open the list), so the list moves once, to the day.
 */
function onPanel(open: boolean) {
  if (open) {
    // The fields are new: the last panel's typed day went with it.
    typedDay = undefined
    cancelled = false
    userClosing = false
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('click', onKeyboardClick, true)
    emit('panel', true)
    return
  }
  document.removeEventListener('pointerdown', onPointerDown, true)
  document.removeEventListener('click', onKeyboardClick, true)
  // The calendar goes with the panel, whichever way this closed (a wheel over the list, a toast
  // ending): its own `hide` never comes when its panel is taken away.
  calendarOpen.value = false
  removeCalendarKeydown()
  // A day typed and not yet taken moves the list only when the reader closed the panel: Enter or
  // a pick (`taking`), or a tap outside it. A close that came by itself (the list scrolling, a toast
  // ending) takes nothing (TXLIST-11.7).
  const day = typedDay
  const taken = taking || userClosing
  typedDay = undefined
  taking = false
  userClosing = false
  if (day !== undefined && taken) emit('jump', day)
  emit('panel', false)
}

/** Whether the reader closed the panel: set by a tap outside the panel and its calendar. */
let userClosing = false
/** Whether the panel is being closed by Enter or a pick, which take the typed day. */
let taking = false
const INSIDE = '[role="dialog"][aria-label="Filters"], .p-popover, .p-datepicker-panel'
function onPointerDown(event: Event) {
  const target = event.target
  if (!(target instanceof Element)) return
  if (target.closest(INSIDE)) return
  userClosing = true
}
/**
 * A keyboard close: Shift+Tab to the Filter button and Enter (or Space) is a click with no pointer
 * (`detail` 0), which `onPointerDown` never hears. A click outside the panel that way closes it as
 * a tap does, so the reader closed it and a typed day is taken.
 */
function onKeyboardClick(event: MouseEvent) {
  if (event.detail !== 0) return
  onPointerDown(event)
}

/** Escape closed the panel: a day typed and not yet taken goes with it (Enter, or a tap outside, takes it). */
function onPanelCancel() {
  typedDay = undefined
  // Closing takes the focus off the field, which commits its text: that one is dropped too.
  cancelled = true
}

/**
 * The day in Jump to a date not yet taken: undefined while there is none, null
 * for an emptied field (today). A jump is one move, not a filter: a day picked
 * in the calendar closes the panel and moves the list at once (`dayCommitted`). A
 * typed one waits for Enter or a tap outside the panel (Escape drops it), as
 * typing passes through days that read as dates ("2026-10-1" is 1 Oct, on the
 * way to "2026-10-15").
 */
let typedDay: string | null | undefined
/** Escape closed the panel: what the field commits as it loses the focus is not taken. */
let cancelled = false
/** Whether Jump to a date's calendar is open (`DateInput`'s `v-model:open`): a day it commits then is a pick. */
const calendarOpen = ref(false)
/** Why the field's text is no date (`DateInput`'s `error`), null while it reads as one. */
const dayError = ref<string | null>(null)
/**
 * The calendar is drawn outside the panel, so the panel never hears an Escape pressed in it, while
 * PrimeVue's own Escape closes the calendar and the panel both: a day typed before the calendar
 * was opened (the click on its Button commits it) is dropped here, in the capture phase, before
 * the closing reads it (TXLIST-11.7).
 */
function onCalendarKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') onPanelCancel()
}
function removeCalendarKeydown() {
  document.removeEventListener('keydown', onCalendarKeydown, true)
}
watch(calendarOpen, (open) => {
  if (open) document.addEventListener('keydown', onCalendarKeydown, true)
  else removeCalendarKeydown()
})
onBeforeUnmount(() => {
  removeCalendarKeydown()
  document.removeEventListener('pointerdown', onPointerDown, true)
  document.removeEventListener('click', onKeyboardClick, true)
})
/**
 * `DateInput` commits a day on Enter, on blur or by a pick in its calendar, never while it is
 * typed (TXLIST-11.7); a pick closes the panel at once.
 */
function dayCommitted(day: string | null) {
  // Text that is no date commits as none, with its reason: it moves nothing (the field says why).
  if (dayError.value !== null || cancelled) return
  typedDay = day
  if (calendarOpen.value) {
    taking = true
    filterPanel.value?.close()
  }
}
/**
 * Enter in the date's field takes a typed day (a day picked with Enter in the
 * calendar is a pick). The key does no more: the Filter button has the focus
 * by then, and the key's press would open the panel again.
 */
function takeTypedDay(event: KeyboardEvent) {
  if (typedDay === undefined || event.isComposing) return
  event.preventDefault()
  taking = true
  filterPanel.value?.close()
}

// --- Chips (TransactionFilterChips) and Back to today ---

/** Whether a chip shows: one per account and tag picked, and the import's. */
const hasChips = computed(
  () => activeFilterCount(props.state) > 0 || props.state.importedAt !== null,
)

/** Back to today: the button goes with the jump, taking the focus away: the page's scroller keeps it. */
function backToToday(event: Event) {
  focusScrollerOf(event.currentTarget)
  emit('jump', null)
}

/**
 * With exactly one account picked (the list is its statement), its balance
 * shows beside the chips (phone; the PC gets the statement header).
 */
/** The top bar's actions slot, read after the layout flips (it is not there on a PC). */
const actionsTarget = ref<HTMLElement | null>(null)
function lookUpActionsTarget() {
  actionsTarget.value = bar.inBar.value ? document.getElementById(PAGE_ACTIONS_ID) : null
}
watch(() => bar.inBar.value, lookUpActionsTarget, { immediate: true, flush: 'post' })
// On a first render (a reload) the immediate run above happens while the app is not yet in the
// document, so it finds no slot; look again once mounted (MTKR-271).
onMounted(lookUpActionsTarget)

const selectedAccount = computed(() => {
  const id = statementAccountId(props.state)
  return id === null ? undefined : accounts.byId.get(id)
})

// --- Row density (per device, see the layout store) ---

const DENSITIES: { value: TransactionRowStyle; label: string; icon: string }[] = [
  { value: 'full', label: 'Full', icon: 'pi pi-align-left' },
  { value: 'compact', label: 'Compact', icon: 'pi pi-bars' },
]
function pickDensity(style: TransactionRowStyle | null) {
  if (style !== null) emit('density', style) // one is always chosen
}
</script>

<template>
  <div class="flex flex-col">
    <!-- With the actions in the top bar only the screen-reader heading stays here: no padding,
         so the pinned area is 0 px high while no filter is on. -->
    <div :class="['flex flex-wrap items-center gap-2', !bar.inBar.value && 'py-2']">
      <PageTitle :class="titleClass">Transactions</PageTitle>
      <!-- In the app's top bar on a phone with the nav at the top; disabled, it stays
           here (the DOM moves, nothing remounts: typed text and the debounce survive). -->
      <!-- The target is looked up after each flip of the mode, and the Teleport stays disabled
           while there is none: the bar comes and goes with the nav, and Vue throws `insertBefore`
           / `emitsOptions` of null when a Teleport is enabled with a target that was missing
           (MTKR-197). -->
      <Teleport :to="actionsTarget ?? 'body'" :disabled="!(bar.inBar.value && actionsTarget)">
        <!-- Wrapped: a PrimeVue button's own display would beat a responsive class on it. -->
        <span v-if="!expanded" class="md:hidden">
          <Button
            ref="searchButton"
            icon="pi pi-search"
            severity="secondary"
            outlined
            aria-label="Search transactions"
            aria-expanded="false"
            :aria-controls="SEARCH_ID"
            @click="openSearch"
          />
        </span>
        <div
          :id="SEARCH_ID"
          ref="searchField"
          :class="[
            'min-w-0 flex-1 basis-48 items-center gap-1',
            expanded ? 'flex' : 'hidden md:flex',
          ]"
        >
          <IconField class="min-w-0 flex-1">
            <InputIcon class="pi pi-search" />
            <InputText
              :model-value="text"
              type="search"
              placeholder="Find a transaction"
              aria-label="Find transactions by description or by the name of a tag"
              fluid
              class="max-md:[&::-webkit-search-cancel-button]:appearance-none"
              @update:model-value="typed"
              @blur="onSearchBlur"
              @keydown.escape="onSearchEscape"
            />
          </IconField>
          <!-- mousedown is cancelled so the field keeps the focus through the tap: Safari
               does not focus a tapped button, and the blur would collapse the field first. -->
          <span class="md:hidden" @mousedown.prevent>
            <Button
              icon="pi pi-times"
              severity="secondary"
              text
              aria-label="Close search"
              @click="closeSearch"
            />
          </span>
        </div>
        <TransactionFilterPanel
          ref="filterPanel"
          :state="state"
          @change="(next: ListFilterState) => emit('change', next)"
          @panel="onPanel"
          @cancel="onPanelCancel"
        >
          <!-- A move, not a filter: a day picked in the calendar (a new value, then
               date-select) closes the panel; a typed one waits for Enter. -->
          <div class="flex flex-col gap-1" @keydown.enter="takeTypedDay">
            <label for="transactions-filter-date" class="text-sm font-medium">Jump to a date</label>
            <DateInput
              v-model:open="calendarOpen"
              :model-value="jumpedTo"
              input-id="transactions-filter-date"
              @update:model-value="dayCommitted"
              @error="dayError = $event"
            />
          </div>
          <!-- The toolbar's own switch is hidden on a phone: it lives here. -->
          <div class="flex flex-col gap-1 md:hidden">
            <span class="text-sm font-medium">Rows</span>
            <SelectButton
              :model-value="density"
              :options="DENSITIES"
              option-value="value"
              option-label="label"
              :allow-empty="false"
              aria-label="Rows: full or compact (kept on this device)"
              @update:model-value="pickDensity"
            >
              <template #option="{ option }">
                <span :class="option.icon" aria-hidden="true" />
                <span>{{ option.label }}</span>
              </template>
            </SelectButton>
          </div>
        </TransactionFilterPanel>
        <Button
          label="Hide amounts"
          :icon="hideAmounts ? 'pi pi-eye-slash' : 'pi pi-eye'"
          severity="secondary"
          :outlined="!hideAmounts"
          :aria-pressed="hideAmounts"
          aria-label="Hide amounts"
          :pt="{ label: { class: 'hidden md:inline' } }"
          @click="emit('hideAmounts', !hideAmounts)"
        />
      </Teleport>
      <div class="hidden md:flex">
        <SelectButton
          :model-value="density"
          :options="DENSITIES"
          option-value="value"
          option-label="label"
          :allow-empty="false"
          aria-label="Rows: full or compact (kept on this device)"
          @update:model-value="pickDensity"
        >
          <template #option="{ option }">
            <span :class="option.icon" aria-hidden="true" />
            <span class="sr-only md:not-sr-only">{{ option.label }}</span>
          </template>
        </SelectButton>
      </div>
      <!-- The PC's Add (§4, UX17), showing its key; a phone has the page's floating button.
           Named for what it opens, as the floating button is: "New expense".
           The key needs the slot: PrimeVue's default slot stands in for the icon, the label and
           the badge together (Button.vue), so nothing can follow the `label` prop. The slot
           repeats the button's own icon and label markup, then adds the key. -->
      <div class="hidden md:flex">
        <Button
          aria-label="New expense"
          aria-keyshortcuts="N"
          @click="(e: MouseEvent) => emit('add', e.currentTarget as HTMLElement)"
        >
          <span class="p-button-icon pi pi-plus" aria-hidden="true" />
          <span class="p-button-label">Add</span>
          <kbd
            class="rounded border border-current px-1 font-sans text-xs leading-4 opacity-70"
            aria-hidden="true"
            >N</kbd
          >
        </Button>
      </div>
    </div>

    <!-- The first row of the pinned area when the title row is empty: its own top padding. -->
    <div
      v-if="hasChips || jumpedTo !== null"
      :class="['flex items-center gap-2 pb-2', bar.inBar.value && 'pt-2']"
      data-chip-row
    >
      <!-- One line, scrolling sideways on a phone: Back to today while the list is moved to a
           day (it is no filter, so not among them), then the chips. -->
      <div class="flex min-w-0 flex-nowrap gap-2 overflow-x-auto md:flex-wrap md:overflow-visible">
        <span v-if="jumpedTo !== null" class="shrink-0">
          <Button
            label="Back to today"
            icon="pi pi-arrow-up"
            severity="secondary"
            size="small"
            @click="backToToday($event)"
          />
        </span>
        <TransactionFilterChips
          :state="state"
          @change="(next: ListFilterState) => emit('change', next)"
        />
      </div>
      <!-- Beside the scrolling chips, never inside one: Hide amounts makes the amount a button. -->
      <span
        v-if="selectedAccount && balanceNow"
        data-account-balance
        class="flex shrink-0 items-center gap-1 border-l border-gray-200 pl-3 text-sm md:hidden dark:border-gray-700"
      >
        <span class="text-gray-500 dark:text-gray-400">balance now</span>
        <MoneyText :amount="balanceNow" signed />
        <!-- The statement header's "Correct balance", outlined: beside a figure, a bare icon
             would read as part of it. -->
        <Button
          label="Correct"
          :icon="CORRECTION_ICON_CLASS"
          severity="secondary"
          outlined
          size="small"
          class="ml-1"
          :aria-label="`Correct the balance of ${selectedAccount.name}`"
          data-correct-balance
          @click="emit('correct')"
        />
      </span>
    </div>
  </div>
</template>
