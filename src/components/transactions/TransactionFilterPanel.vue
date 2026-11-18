<script setup lang="ts">
import { computed, ref, useTemplateRef, type ComponentPublicInstance } from 'vue'
import Button from 'primevue/button'
import MultiSelect from 'primevue/multiselect'
import Popover from 'primevue/popover'
import TagOptionLabel from '@/components/tags/TagOptionLabel.vue'
import type { ShortId } from '@/db/shortId'
import type { TagKind } from '@/db/types'
import { useAccountsStore } from '@/stores/accounts'
import { useTagsStore } from '@/stores/tags'
import { tagTreeOptions, type TagTreeOption } from '@/tags/tree'
import {
  activeFilterCount,
  filterAccountLabel,
  FILTER_KINDS,
  KIND_TITLES,
  type ListFilterState,
} from '@/transactions/filter'

/**
 * The transactions' Filter button, with the number of accounts and tags
 * picked, and the panel it opens: the accounts and one picker per tag kind
 * (several of each may be picked), then the default slot's fields (the
 * Transactions page puts Jump to a date and Rows there). It holds no filter of
 * its own: `state` comes from its user, and every change is emitted.
 */
const props = defineProps<{ state: ListFilterState }>()
const emit = defineEmits<{
  change: [state: ListFilterState]
  /** The panel opened (true) or closed (false). */
  panel: [open: boolean]
  /**
   * Escape closed the panel: what the slot's fields hold and was not yet
   * taken goes with it. Told just before `panel(false)`.
   */
  cancel: []
}>()

const accounts = useAccountsStore()
const tags = useTagsStore()

const panel = useTemplateRef<InstanceType<typeof Popover>>('panel')
const panelBody = useTemplateRef<HTMLElement>('panelBody')
// PrimeVue's Button type hides $el: the button element is what takes the focus.
const filterButton = useTemplateRef<ComponentPublicInstance>('filterButton')
const panelOpen = ref(false)
const count = computed(() => activeFilterCount(props.state))

/**
 * Tells the user when the panel opens and closes: the Transactions page holds
 * the list still meanwhile, as PrimeVue closes a popover whenever its button's
 * scroller scrolls. The panel can still close with the focus in it (the page
 * scrolled by hand, or clamped to a shorter list, or the calendar took it back
 * after a pick), and PrimeVue hands the focus back to the Filter button on
 * Escape only: the Filter button takes it then, so it never drops to <body>.
 * A panel closed from inside (`close`) has told its user already; its closing
 * on screen only looks after the focus.
 */
// Kept from opening: by the time the panel says it hides, its template ref is
// already cleared, while its content is still on screen, leaving.
let panelElement: HTMLElement | null = null
function onPanel(open: boolean) {
  if (open) {
    panelElement = panelBody.value
    // The fields are new, their searches empty: the last panel's went with it.
    searching.value = new Set()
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

/** Tells the user the panel closed, once. */
function closed() {
  if (!panelOpen.value) return
  panelOpen.value = false
  emit('panel', false)
}

/**
 * Closes the panel from inside it, back to the Filter button: Escape, or the
 * slot's own way out (a day picked in Jump to a date). Its user hears it
 * closed at once, not a render later, when the panel leaves the screen.
 */
function close() {
  panel.value?.hide()
  focusFilterButton()
  closed()
}
defineExpose({ close })

/**
 * Escape closes the panel, back to the Filter button, also from a field in
 * it: PrimeVue's MultiSelect keeps every Escape to itself, and as a filter
 * pick never closes the panel (nor a multi-select's list), Escape is the
 * keyboard's way out. A field with its own list open closes that first.
 * Escape cancels (`cancel`): a day typed in the slot and not yet taken goes
 * with the panel.
 */
function onPanelKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  if ((event.target as Element).getAttribute('aria-expanded') === 'true') return
  emit('cancel')
  close()
}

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
    items: s.accounts.map((a) => ({ id: a.id, label: filterAccountLabel(a) })),
  }))
  if (accounts.archived.length > 0) {
    groups.push({
      label: 'Archived',
      items: accounts.archived.map((a) => ({ id: a.id, label: filterAccountLabel(a) })),
    })
  }
  return groups
})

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

function change(patch: Partial<ListFilterState>) {
  emit('change', { ...props.state, ...patch })
}

function pickTags(kind: TagKind, ids: ShortId[]) {
  change({ tagIds: { ...props.state.tagIds, [kind]: ids } })
}
</script>

<template>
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
      <slot />
    </div>
  </Popover>
</template>
