<script setup lang="ts">
import {
  computed,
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
import PageTitle from '@/components/PageTitle.vue'
import { PAGE_ACTIONS_ID, usePageBar } from '@/components/pageBar'
import TagOptionLabel from '@/components/tags/TagOptionLabel.vue'
import { focusScrollerOf } from '@/components/focusScroller'
import type { ShortId } from '@/db/shortId'
import type { Tag, TagKind } from '@/db/types'
import { formatDay } from '@/format/date'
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
 * the account, the tag and the date to jump to, and the row density beside
 * them; under it, each active filter as a chip that removes it. It holds no
 * filter of its own: `state` comes from the URL and every change is emitted.
 */
const props = defineProps<{
  state: ListFilterState
  density: TransactionRowStyle
  /** The Hide amounts setting (per device): amounts show a placeholder until tapped. */
  hideAmounts: boolean
}>()
const emit = defineEmits<{
  change: [state: ListFilterState]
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
// A change from elsewhere (Clear filters, a link) shows in the box.
watch(
  () => props.state.q,
  (q) => {
    if (q !== text.value.trim()) text.value = q
  },
)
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

// The DatePicker works in Dates at local midnight; the URL holds 'YYYY-MM-DD'.
const date = computed<Date | null>({
  get: () => {
    if (props.state.date === null) return null
    const [y, m, d] = props.state.date.split('-').map(Number)
    return new Date(y!, m! - 1, d!)
  },
  set: (value) => change({ date: value ? todayLocal(value) : null }),
})

function change(patch: Partial<ListFilterState>) {
  emit('change', { ...props.state, ...patch })
}

// --- Chips: one per active filter ---

interface Chip {
  key: 'accountId' | 'tagId' | 'date'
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
  if (s.date !== null) result.push({ key: 'date', label: formatDay(s.date) })
  return result
})

/** A chip goes with its filter, taking the focus away with it: the page's scroller keeps it. */
function removeChip(event: Event, key: Chip['key']) {
  focusScrollerOf(event.currentTarget)
  change({ [key]: null })
}

/** Back to today: the button goes with the date, taking the focus away: the page's scroller keeps it. */
function backToToday(event: Event) {
  focusScrollerOf(event.currentTarget)
  change({ date: null })
}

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
    <div class="flex flex-wrap items-center gap-2 py-2">
      <PageTitle class="text-xl font-semibold">Transactions</PageTitle>
      <!-- In the app's top bar on a phone with the nav at the top; disabled, it stays
           here (the DOM moves, nothing remounts: typed text and the debounce survive). -->
      <Teleport defer :to="'#' + PAGE_ACTIONS_ID" :disabled="!bar.inBar.value">
        <IconField class="min-w-0 flex-1 basis-48">
          <InputIcon class="pi pi-search" />
          <InputText
            :model-value="text"
            type="search"
            placeholder="Find a transaction"
            aria-label="Find transactions by description or by the name of a tag"
            fluid
            @update:model-value="typed"
          />
        </IconField>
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

    <ul v-if="chips.length > 0" class="flex flex-wrap gap-2 pb-2" aria-label="Active filters">
      <!-- While a date is set, also when nothing is on or before it. -->
      <li v-if="state.date !== null">
        <Button
          label="Back to today"
          icon="pi pi-arrow-up"
          severity="secondary"
          size="small"
          @click="backToToday($event)"
        />
      </li>
      <li v-for="chip in chips" :key="chip.key">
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
            date-format="yy-mm-dd"
            placeholder="Today"
            fluid
          />
        </div>
      </div>
    </Popover>
  </div>
</template>
