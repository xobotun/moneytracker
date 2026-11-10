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
import MultiSelect from 'primevue/multiselect'
import SelectButton from 'primevue/selectbutton'
import MoneyText from '@/components/MoneyText.vue'
import PageTitle from '@/components/PageTitle.vue'
import { PAGE_ACTIONS_ID, usePageBar } from '@/components/pageBar'
import TagOptionLabel from '@/components/tags/TagOptionLabel.vue'
import { focusScrollerOf } from '@/components/focusScroller'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Account, TagKind } from '@/db/types'
import { pickerDateFormat } from '@/format/date'
import { todayLocal } from '@/money/dates'
import { useAccountsStore } from '@/stores/accounts'
import type { TransactionRowStyle } from '@/stores/layout'
import { useTagsStore } from '@/stores/tags'
import { tagTreeOptions, type TagTreeOption } from '@/tags/tree'
import {
  activeFilterCount,
  FILTER_KINDS,
  statementAccountId,
  type ListFilterState,
} from '@/transactions/filter'

/**
 * The Transactions page's filter bar (design §2, §7): the search box, the
 * Filter button with the number of accounts and tags picked, which opens a
 * panel with the accounts, one picker per tag kind (several of each may be
 * picked) and Jump to a date (a move of the list, not a filter: a day picked
 * closes the panel), and the row
 * density beside them, then on the PC Add; under it, Back to today while the list is moved, and
 * each account and tag picked as a chip that removes it. It holds no filter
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
 * scrolled by hand, or clamped to a shorter list, or the calendar took it back
 * after a pick), and PrimeVue hands the focus back to the Filter button on
 * Escape only: the Filter button takes it then, so it never drops to <body>.
 * A panel closed from inside (`closePanel`) has told the page already; its
 * closing on screen only looks after the focus.
 */
// Kept from opening: by the time the panel says it hides, its template ref is
// already cleared, while its content is still on screen, leaving.
let panelElement: HTMLElement | null = null
function onPanel(open: boolean) {
  if (open) {
    panelElement = panelBody.value
    // The fields are new, their searches empty: the last panel's went with it.
    searching.value = new Set()
    typedDay = undefined
    panelOpen.value = true
    emit('panel', true)
    return
  }
  const active = document.activeElement
  const inPanel =
    active !== null &&
    (panelElement?.contains(active) ||
      // A field's own list (MultiSelect, DatePicker) is drawn outside the panel.
      active.closest('.p-multiselect-overlay, .p-datepicker-panel') !== null)
  if (active === null || active === document.body || inPanel) focusFilterButton()
  panelElement = null
  closed()
}

function focusFilterButton() {
  ;(filterButton.value?.$el as HTMLElement | undefined)?.focus()
}

/**
 * Tells the page the panel closed, once. A day picked or typed in Jump to a
 * date and not yet taken moves the list now, told first: a jump wins over
 * whatever the page held back for the closing (a filter picked earlier in the
 * panel waits to open the list), so the list moves once, to the day.
 */
function closed() {
  if (!panelOpen.value) return
  panelOpen.value = false
  const day = typedDay
  typedDay = undefined
  if (day !== undefined) emit('jump', day)
  emit('panel', false)
}

/**
 * Closes the panel from inside it, back to the Filter button: Escape, Enter
 * on a typed day, or a day picked. The page hears it closed at once (after
 * the jump it brings), not a render later, when the panel leaves the screen.
 */
function closePanel() {
  panel.value?.hide()
  focusFilterButton()
  closed()
}

/**
 * Escape closes the panel, back to the Filter button, also from a field in
 * it: PrimeVue's MultiSelect keeps every Escape to itself, and as a filter
 * pick never closes the panel (nor a multi-select's list), Escape is the
 * keyboard's way out. A field with its own list open closes that first.
 * Escape cancels: a day typed and not yet taken goes with the panel (Enter,
 * or a tap outside, takes it).
 */
function onPanelKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  if ((event.target as Element).getAttribute('aria-expanded') === 'true') return
  typedDay = undefined
  closePanel()
}

const archivedMark = (archived: boolean) => (archived ? ' (archived)' : '')
const accountLabel = (a: Account) => a.name + archivedMark(a.archived_at_utc !== null)

/**
 * The accounts as the Accounts page orders them: each group's, then those in
 * no group ("Other accounts", or "Accounts" when there are no groups), then
 * the archived ones, marked (their history still matters).
 */
const accountGroups = computed(() => {
  const sections = accounts.sections.filter((s) => s.accounts.length > 0)
  const grouped = sections.some((s) => s.grouping !== null)
  const groups = sections.map((s) => ({
    label: s.grouping?.name ?? (grouped ? 'Other accounts' : 'Accounts'),
    items: s.accounts.map((a) => ({ id: a.id, label: accountLabel(a) })),
  }))
  if (accounts.archived.length > 0) {
    groups.push({
      label: 'Archived',
      items: accounts.archived.map((a) => ({ id: a.id, label: accountLabel(a) })),
    })
  }
  return groups
})

/** The singular name of a kind: the picker's label and the start of its chips ("Category: Food"). */
const KIND_TITLES: Record<TagKind, string> = {
  category: 'Category',
  merchant: 'Merchant',
  location: 'Location',
  journey: 'Journey',
  tag: 'Tag',
}

/** Each kind's tags in their tree (`tagTreeOptions`): one picker each. */
const tagOptions = computed(
  () =>
    Object.fromEntries(
      FILTER_KINDS.map((kind) => [kind, tagTreeOptions(tags.tags, kind)]),
    ) as Record<TagKind, TagTreeOption[]>,
)

/**
 * The kinds whose picker is narrowed by a search: their options show the
 * whole path, unindented, as a found tag's parents may not be listed. A
 * picker keeps its search text while its list is closed, and so does this;
 * the closed panel takes its pickers with it, so it starts empty each time
 * the panel opens (`onPanel`).
 */
const searching = ref(new Set<TagKind>())
function onSearch(kind: TagKind, text: string) {
  const next = new Set(searching.value)
  if (text.trim() === '') next.delete(kind)
  else next.add(kind)
  searching.value = next
}

/** A tag option as its list shows it: its name indented by its depth, or its path while searching. */
function shownOption(kind: TagKind, option: TagTreeOption) {
  const whole = searching.value.has(kind)
  return {
    option: { ...option, label: whole ? option.label : option.name },
    indent: whole || option.depth === 0 ? undefined : `${Math.min(option.depth, 6) * 1.25}rem`,
  }
}

// Jump to a date: the DatePicker works in Dates at local midnight; the jump is 'YYYY-MM-DD'.
// It shows the day the list is moved to until it goes back to today; a filter change moves it to
// the day on screen (or back to today, from today's position).
const date = computed<Date | null>(() => {
  if (props.jumpedTo === null) return null
  const [y, m, d] = props.jumpedTo.split('-').map(Number)
  return new Date(y!, m! - 1, d!)
})

/**
 * The day in Jump to a date not yet taken: undefined while there is none, null
 * for an emptied field (today). A jump is one move, not a filter: a day picked
 * in the calendar closes the panel and moves the list at once (`pickDay`). A
 * typed one waits for Enter or a tap outside the panel (Escape drops it), as
 * typing passes through days that read as dates ("2026-10-1" is 1 Oct, on the
 * way to "2026-10-15").
 */
let typedDay: string | null | undefined
// One day at a time: the picker is in single mode (PrimeVue's type also allows its other modes' lists).
function dayTyped(value: Date | Date[] | (Date | null)[] | null | undefined) {
  typedDay = value instanceof Date ? todayLocal(value) : null
}
function pickDay(value: Date) {
  dayTyped(value)
  closePanel()
}
/**
 * Enter in the date's field takes a typed day (a day picked with Enter in the
 * calendar is a pick). The key does no more: the Filter button has the focus
 * by then, and the key's press would open the panel again.
 */
function takeTypedDay(event: KeyboardEvent) {
  if (typedDay === undefined) return
  event.preventDefault()
  closePanel()
}

function change(patch: Partial<ListFilterState>) {
  emit('change', { ...props.state, ...patch })
}

function pickTags(kind: TagKind, ids: ShortId[]) {
  change({ tagIds: { ...props.state.tagIds, [kind]: ids } })
}

// --- Chips: one per account and tag picked ---

/**
 * A chip, in parts: on a phone only `name` shows (the row stays short beside
 * an account's balance, as the row chips lead with the leaf); from `md` up the
 * kind and the path above the tag too. Its button is always named whole.
 */
interface Chip {
  key: string
  /** "Account", "Category" */
  kind: string
  /** The path above the tag ("Food" for Food › Groceries); '' for an account or a top-level tag. */
  parents: string
  /** "Revolut EUR", "Groceries", with " (archived)" when it is */
  name: string
  /** The filters without it. */
  without: Partial<ListFilterState>
}

/** "Category: Food › Groceries": what a chip says from `md` up, and its button's name after "Remove filter". */
const chipLabel = (chip: Chip) =>
  `${chip.kind}: ${chip.parents === '' ? '' : `${chip.parents} › `}${chip.name}`

const chips = computed<Chip[]>(() => {
  const s = props.state
  const result: Chip[] = s.accountIds.map((id) => {
    const account = accounts.byId.get(id)
    return {
      key: `account:${id}`,
      kind: 'Account',
      parents: '',
      name: account ? accountLabel(account) : id,
      without: { accountIds: s.accountIds.filter((other) => other !== id) },
    }
  })
  for (const kind of FILTER_KINDS) {
    const options = tagOptions.value[kind]
    for (const id of s.tagIds[kind]) {
      const option = options.find((o) => o.id === id)
      result.push({
        key: `${kind}:${id}`,
        kind: KIND_TITLES[kind],
        parents: option?.parents ?? '',
        name: option?.name ?? id,
        without: {
          tagIds: { ...s.tagIds, [kind]: s.tagIds[kind].filter((other) => other !== id) },
        },
      })
    }
  }
  return result
})

/** A chip goes with its account or tag, taking the focus away with it: the page's scroller keeps it. */
function removeChip(event: Event, chip: Chip) {
  focusScrollerOf(event.currentTarget)
  change(chip.without)
}

/** Back to today: the button goes with the jump, taking the focus away: the page's scroller keeps it. */
function backToToday(event: Event) {
  focusScrollerOf(event.currentTarget)
  emit('jump', null)
}

/**
 * With exactly one account picked (the list is its statement), its balance
 * shows beside the chips (phone; the PC gets the statement header).
 */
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
              severity="secondary"
              size="small"
              rounded
              :aria-label="`Remove filter ${chipLabel(chip)}`"
              @click="removeChip($event, chip)"
            >
              <!-- In the button's own slot: a PrimeVue label cannot hide a part of itself.
                   A phone shows the name alone; the kind and the path join it from md up. -->
              <span class="p-button-label">
                <span class="hidden md:inline" data-chip-kind>{{ `${chip.kind}: ` }}</span>
                <span v-if="chip.parents !== ''" class="hidden md:inline" data-chip-parents>{{
                  `${chip.parents} › `
                }}</span>
                <span data-chip-name>{{ chip.name }}</span>
              </span>
              <span class="p-button-icon pi pi-times" aria-hidden="true" />
            </Button>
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
        <!-- Several of each may be picked: any of them within one picker, and every picker
             with a pick (and the search) at once. A pick keeps the field's list open. -->
        <div class="flex flex-col gap-1">
          <label for="transactions-filter-account" class="text-sm font-medium">Account</label>
          <MultiSelect
            :model-value="[...state.accountIds]"
            input-id="transactions-filter-account"
            :options="accountGroups"
            option-group-label="label"
            option-group-children="items"
            option-label="label"
            option-value="id"
            placeholder="All accounts"
            :show-toggle-all="false"
            show-clear
            fluid
            @update:model-value="(ids: ShortId[]) => change({ accountIds: ids })"
          />
        </div>
        <div v-for="kind in FILTER_KINDS" :key="kind" class="flex flex-col gap-1">
          <label :for="`transactions-filter-${kind}`" class="text-sm font-medium">{{
            KIND_TITLES[kind]
          }}</label>
          <MultiSelect
            :model-value="[...state.tagIds[kind]]"
            :input-id="`transactions-filter-${kind}`"
            :options="tagOptions[kind]"
            option-label="label"
            option-value="id"
            :placeholder="`Any ${KIND_TITLES[kind].toLowerCase()}`"
            filter
            :show-toggle-all="false"
            show-clear
            fluid
            @filter="(e: { value: string }) => onSearch(kind, e.value)"
            @update:model-value="(ids: ShortId[]) => pickTags(kind, ids)"
          >
            <!-- Named by its path for screen readers (the option's label); shown by its name
                 under its parent, or by its path while a search narrows the list. -->
            <template #option="{ option }">
              <span
                class="flex min-w-0"
                data-depth
                :style="{ paddingLeft: shownOption(kind, option).indent }"
              >
                <TagOptionLabel :option="shownOption(kind, option).option" />
              </span>
            </template>
          </MultiSelect>
        </div>
        <!-- A move, not a filter: a day picked in the calendar (a new value, then
             date-select) closes the panel; a typed one (a new value only) waits for Enter. -->
        <div class="flex flex-col gap-1" @keydown.enter="takeTypedDay">
          <label for="transactions-filter-date" class="text-sm font-medium">Jump to a date</label>
          <DatePicker
            :model-value="date"
            input-id="transactions-filter-date"
            :date-format="pickerDateFormat()"
            placeholder="Today"
            fluid
            @update:model-value="dayTyped"
            @date-select="pickDay"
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
