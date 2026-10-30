<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  ref,
  useTemplateRef,
  watch,
  type ComponentPublicInstance,
} from 'vue'
import Button from 'primevue/button'
import DatePicker from 'primevue/datepicker'
import IconField from 'primevue/iconfield'
import InputIcon from 'primevue/inputicon'
import InputText from 'primevue/inputtext'
import Popover from 'primevue/popover'
import Select from 'primevue/select'
import SelectButton from 'primevue/selectbutton'
import MoneyText from '@/components/MoneyText.vue'
import PageTitle from '@/components/PageTitle.vue'
import { PAGE_ACTIONS_ID, usePageBar } from '@/components/pageBar'
import TagOptionLabel from '@/components/tags/TagOptionLabel.vue'
import { focusScrollerOf } from '@/components/focusScroller'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Tag, TagKind } from '@/db/types'
import { pickerDateFormat } from '@/format/date'
import { todayLocal } from '@/money/dates'
import { useAccountsStore } from '@/stores/accounts'
import type { TransactionRowStyle } from '@/stores/layout'
import { useTagsStore } from '@/stores/tags'
import { effectiveLook, type TagLook } from '@/tags/look'
import { pathLabel, tagPath } from '@/tags/tree'
import { activeFilterCount, type ListFilterState } from '@/transactions/filter'

/**
 * The Transactions page's filter bar (design §2, §7): the search box, the
 * Filter button with the number of active filters, which opens a panel with
 * the account, the tag and Jump to a date (a move of the list, not a filter),
 * and the row density beside them; under it, Back to today while the list is
 * moved, and each active filter as a chip that removes it. It holds no filter
 * of its own: `state` and `jumpedTo` come from the URL and every change is emitted.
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
}>()

const bar = usePageBar()
const accounts = useAccountsStore()
const tags = useTagsStore()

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

/** The Close button: clears the text at once (no debounce wait) and collapses. */
function closeSearch() {
  clearTimeout(timer)
  text.value = ''
  emit('change', { ...props.state, q: '' })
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

// --- The Filter panel ---

const panel = useTemplateRef<InstanceType<typeof Popover>>('panel')
const panelBody = useTemplateRef<HTMLElement>('panelBody')
// PrimeVue's Button type hides $el: the button element is what takes the focus.
const filterButton = useTemplateRef<ComponentPublicInstance>('filterButton')
const panelOpen = ref(false)
const count = computed(() => activeFilterCount(props.state))

/**
 * Tells the page when the panel opens and closes: the page holds the list
 * still meanwhile, as PrimeVue closes a popover whenever its button's
 * scroller scrolls. The panel can still close with the focus in it (the page
 * scrolled by hand, or clamped to a shorter list), and PrimeVue hands the
 * focus back to the Filter button on Escape only: the Filter button takes it
 * then, so it never drops to <body>.
 */
// Kept from opening: by the time the panel says it hides, its template ref is
// already cleared, while its content is still on screen, leaving.
let panelElement: HTMLElement | null = null
function onPanel(open: boolean) {
  panelOpen.value = open
  if (open) {
    panelElement = panelBody.value
  } else {
    const active = document.activeElement
    const inPanel =
      active !== null &&
      (panelElement?.contains(active) ||
        // A field's own list (Select, DatePicker) is drawn outside the panel.
        active.closest('.p-select-overlay, .p-datepicker-panel') !== null)
    if (active === null || active === document.body || inPanel) {
      ;(filterButton.value?.$el as HTMLElement | undefined)?.focus()
    }
    panelElement = null
  }
  emit('panel', open)
}

/**
 * Escape closes the panel, back to the Filter button, also from a field in
 * it: PrimeVue's Select keeps every Escape to itself, and now that a pick no
 * longer closes the panel, Escape is the keyboard's way out. A field with its
 * own list open closes that first.
 */
function onPanelKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  if ((event.target as Element).getAttribute('aria-expanded') === 'true') return
  panel.value?.hide()
  ;(filterButton.value?.$el as HTMLElement | undefined)?.focus()
}

const archivedMark = (archived: boolean) => (archived ? ' (archived)' : '')

/** The active accounts in their order, then the archived ones, marked. */
const accountOptions = computed(() =>
  [...accounts.active, ...accounts.archived].map((a) => ({
    id: a.id,
    label: a.name + archivedMark(a.archived_at_utc !== null),
  })),
)

const KINDS: readonly TagKind[] = ['category', 'merchant', 'location', 'journey', 'tag']
const GROUP_LABELS: Record<TagKind, string> = {
  category: 'Categories',
  merchant: 'Merchants',
  location: 'Locations',
  journey: 'Journeys',
  tag: 'Tags',
}

interface TagChoice extends TagLook {
  id: ShortId
  label: string
}

function tagChoice(tag: Tag): TagChoice {
  return {
    id: tag.id,
    label: pathLabel(tagPath(tag, tags.byId)) + archivedMark(tag.archived_at_utc !== null),
    ...effectiveLook(tag, tags.byId),
  }
}

/** Every live tag by kind, labelled by its path; archived ones last in each kind, marked. */
const tagGroups = computed(() =>
  KINDS.map((kind) => {
    const live = tags.tags.filter((t) => t.kind === kind && t.deleted_at_utc === null)
    const sorted = (archived: boolean) =>
      live
        .filter((t) => (t.archived_at_utc !== null) === archived)
        .map(tagChoice)
        .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }))
    return { label: GROUP_LABELS[kind], items: [...sorted(false), ...sorted(true)] }
  }).filter((group) => group.items.length > 0),
)
const tagById = computed(
  () => new Map(tagGroups.value.flatMap((g) => g.items).map((o) => [o.id, o])),
)

// Jump to a date: the DatePicker works in Dates at local midnight; the jump is 'YYYY-MM-DD'.
// It shows the day jumped to until the list goes back to today (a filter change does that too).
const date = computed<Date | null>({
  get: () => {
    if (props.jumpedTo === null) return null
    const [y, m, d] = props.jumpedTo.split('-').map(Number)
    return new Date(y!, m! - 1, d!)
  },
  set: (value) => emit('jump', value ? todayLocal(value) : null),
})

function change(patch: Partial<ListFilterState>) {
  emit('change', { ...props.state, ...patch })
}

// --- Chips: one per active filter ---

interface Chip {
  key: 'accountId' | 'tagId'
  label: string
}

const chips = computed<Chip[]>(() => {
  const s = props.state
  const result: Chip[] = []
  if (s.accountId !== null) {
    const label = accountOptions.value.find((o) => o.id === s.accountId)?.label ?? s.accountId
    result.push({ key: 'accountId', label })
  }
  if (s.tagId !== null) {
    const label = tagById.value.get(s.tagId)?.label ?? s.tagId
    result.push({ key: 'tagId', label })
  }
  return result
})

/** A chip goes with its filter, taking the focus away with it: the page's scroller keeps it. */
function removeChip(event: Event, key: Chip['key']) {
  focusScrollerOf(event.currentTarget)
  change({ [key]: null })
}

/** Back to today: the button goes with the jump, taking the focus away: the page's scroller keeps it. */
function backToToday(event: Event) {
  focusScrollerOf(event.currentTarget)
  emit('jump', null)
}

/** With exactly one account selected, its balance shows beside its chip (phone; the PC gets the statement header). */
const selectedAccount = computed(() =>
  props.state.accountId === null
    ? undefined
    : accounts.accounts.find((a) => a.id === props.state.accountId),
)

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
      <Teleport defer :to="'#' + PAGE_ACTIONS_ID" :disabled="!bar.inBar.value">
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
        <Button
          ref="filterButton"
          label="Filter"
          icon="pi pi-filter"
          severity="secondary"
          :outlined="count === 0"
          :badge="count > 0 ? String(count) : undefined"
          :aria-label="count > 0 ? `Filter, ${count} active` : 'Filter'"
          aria-haspopup="dialog"
          :aria-expanded="panelOpen"
          :pt="{ label: { class: 'hidden md:inline' } }"
          @click="panel?.toggle($event)"
        />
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
    </div>

    <!-- The first row of the pinned area when the title row is empty: its own top padding. -->
    <div
      v-if="chips.length > 0 || jumpedTo !== null"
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
        <ul
          v-if="chips.length > 0"
          class="flex shrink-0 gap-2 md:min-w-0 md:shrink md:flex-wrap"
          aria-label="Active filters"
        >
          <li v-for="chip in chips" :key="chip.key" class="shrink-0">
            <Button
              :label="chip.label"
              icon="pi pi-times"
              icon-pos="right"
              severity="secondary"
              size="small"
              rounded
              :aria-label="`Remove filter ${chip.label}`"
              @click="removeChip($event, chip.key)"
            />
          </li>
        </ul>
      </div>
      <!-- Beside the scrolling chips, never inside one: Hide amounts makes the amount a button. -->
      <span
        v-if="selectedAccount && balanceNow"
        data-account-balance
        class="flex shrink-0 items-baseline gap-1 text-sm md:hidden"
      >
        <span class="text-muted-color">balance now</span>
        <MoneyText :amount="balanceNow" signed />
      </span>
    </div>

    <Popover
      ref="panel"
      role="dialog"
      aria-label="Filters"
      @show="onPanel(true)"
      @hide="onPanel(false)"
    >
      <div
        ref="panelBody"
        class="flex w-72 max-w-full flex-col gap-3"
        @keydown.capture="onPanelKeydown"
      >
        <div class="flex flex-col gap-1">
          <label for="transactions-filter-account" class="text-sm font-medium">Account</label>
          <Select
            :model-value="state.accountId"
            input-id="transactions-filter-account"
            :options="accountOptions"
            option-label="label"
            option-value="id"
            placeholder="All accounts"
            show-clear
            fluid
            @update:model-value="(id: ShortId | null) => change({ accountId: id ?? null })"
          />
        </div>
        <div class="flex flex-col gap-1">
          <label for="transactions-filter-tag" class="text-sm font-medium">Tag</label>
          <Select
            :model-value="state.tagId"
            input-id="transactions-filter-tag"
            :options="tagGroups"
            option-group-label="label"
            option-group-children="items"
            option-label="label"
            option-value="id"
            placeholder="Any tag"
            filter
            show-clear
            fluid
            @update:model-value="(id: ShortId | null) => change({ tagId: id ?? null })"
          >
            <template #value="{ value, placeholder }">
              <TagOptionLabel
                :option="value ? tagById.get(value) : undefined"
                :placeholder="placeholder"
              />
            </template>
            <template #option="{ option }">
              <TagOptionLabel :option="option" />
            </template>
          </Select>
        </div>
        <div class="flex flex-col gap-1">
          <label for="transactions-filter-date" class="text-sm font-medium">Jump to a date</label>
          <DatePicker
            v-model="date"
            input-id="transactions-filter-date"
            :date-format="pickerDateFormat()"
            placeholder="Today"
            fluid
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
      </div>
    </Popover>
  </div>
</template>
