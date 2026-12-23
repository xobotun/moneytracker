<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import AutoComplete, { type AutoCompleteCompleteEvent } from 'primevue/autocomplete'
import Chip from 'primevue/chip'
import { DERIVED_CLASS } from '@/components/derived'

/** What a "new" option's hover says: the tag is made with the transaction, not yet in the app. */
const PENDING_NOTE = 'Not made yet: it is made when the transaction is saved or imported'
import IconBadge from '@/components/icons/IconBadge.vue'
import NoCategoriesNote from './NoCategoriesNote.vue'
import TagOptionLabel from '@/components/tags/TagOptionLabel.vue'
import type { ShortId } from '@/db/shortId'
import type { TagKind } from '@/db/types'
import { useTagsStore } from '@/stores/tags'
import { formatMetres } from '@/format/distance'
import { merchantDistances } from '@/transactions/placeMatch'
import { mergedNamesByTag } from '@/tags/otherNames'
import type { NewTag } from '@/transactions/draft'
import type { TransactionKind } from '@/transactions/rowModel'
import {
  KIND_NOUNS,
  heldPickerOption,
  pickerOptions,
  type PickerOption,
} from '@/transactions/tagPicking'

/**
 * Picks a merchant, place, category, journey or #tags by typing (§7). Beside
 * the tags it offers "Create “name”", which only asks the dialog to make the
 * tag on Save (`create`; nothing is written here); an archived namesake is
 * offered, marked, instead. `pending` are the tags made so far in this
 * dialog. Enter in the open list picks the highlighted option (the first match
 * once something is typed; none while the list only browses, so Tab through an
 * empty picker leaves it empty). Enter in an open list (picking or only shutting
 * it) is prevented, so it confirms the field and never also saves the form; with
 * the list shut it is the form's, which saves. A `source` marks the
 * value as derived: the whole field faint (the class is set once, on the wrapper), with the source as
 * its title, also on each chip of a many-value picker (a chip without a source titles itself with its
 * label). `describedby`: the id of
 * what describes the input (the reason under it). `openOnFocus` false keeps
 * the list shut on focus, for what shows under the field (the Place field's
 * nearby chips); typing or the dropdown Button still opens it. `exclude`: tags
 * not offered (a split's categories, in its Add a category). Other
 * attributes go to the wrapper.
 */
const props = withDefaults(
  defineProps<{
    kind: TagKind
    modelValue: ShortId | null | ShortId[]
    multiple?: boolean
    pending: readonly NewTag[]
    /** What the value is derived from; set while it is derived. */
    source?: string | null
    placeholder?: string
    inputId?: string
    invalid?: boolean
    describedby?: string
    /** Whether the focus lists every option while nothing is typed. */
    openOnFocus?: boolean
    exclude?: readonly ShortId[]
    /** The transaction's kind, for a category picker: that kind's categories are listed first (TXN-07.15). */
    forKind?: TransactionKind
    /** Offers no "Create" option: where a new tag cannot be saved (the Import's first-time questions). */
    noCreate?: boolean
    /** A one-value picker's field shows the tag's name alone, not its path (the phone); the list keeps the path. */
    leafOnly?: boolean
    /** A merchant picker's options say how far each merchant is from this position (TXN-07.17). */
    fix?: { lat: number; lon: number } | null
    /** The input's accessible name, where no label names it (a split part's picker). */
    ariaLabel?: string
    /** Classes added to the input (a split part's picker: its placeholder in the text's colour). */
    inputClass?: string
  }>(),
  { openOnFocus: true },
)
const emit = defineEmits<{
  'update:modelValue': [value: ShortId | null | ShortId[]]
  create: [name: string]
  'open-change': [open: boolean]
}>()

const tagsStore = useTagsStore()
const merged = computed(() => mergedNamesByTag(tagsStore.tags))
const PLURALS: Record<TagKind, string> = {
  category: 'categories',
  merchant: 'merchants',
  location: 'places',
  journey: 'journeys',
  tag: 'tags',
}
const noun = computed(() => KIND_NOUNS[props.kind])
const CREATE_NOTE = computed(() => `New ${noun.value}, saved with this transaction`)

/**
 * No category exists at all (none live and not archived): the open list then says where to make
 * them (TXN-07.16), instead of not opening. Only the category picker, whose kind is the one a
 * first-time user cannot make from the dialog's own "Create" without knowing the Tags page.
 */
const noCategories = computed(
  () =>
    props.kind === 'category' &&
    !tagsStore.tags.some(
      (t) => t.kind === 'category' && t.deleted_at_utc === null && t.archived_at_utc === null,
    ),
)

const DISTANCE_NOTE = 'Distance from your position to the nearest place of this merchant'
/** Each merchant's distance from the fix; empty for any other kind or with no fix. */
const distances = computed(() =>
  props.kind === 'merchant' && props.fix
    ? merchantDistances(tagsStore.tags, tagsStore.detailsById, props.fix)
    : new Map<ShortId, number>(),
)

const field = ref<{ $el: HTMLElement } | null>(null)
const found = ref<PickerOption[]>([])
/** The text typed into a one-value picker, until a tag is picked or the field loses focus. */
const typed = ref<string | null>(null)

const heldIds = computed<ShortId[]>(() =>
  Array.isArray(props.modelValue) ? props.modelValue : props.modelValue ? [props.modelValue] : [],
)
/** The tags held, as options (a tag the list no longer offers stays shown, marked). */
const held = computed<PickerOption[]>(() =>
  heldIds.value.flatMap((id) => {
    const option = heldPickerOption(id, tagsStore.tags, props.pending)
    return option ? [{ type: 'tag', option, archived: false, pending: false } as const] : []
  }),
)
const shownValue = computed(() => {
  if (props.multiple) return held.value
  return typed.value ?? held.value[0] ?? null
})

/** The text of the one-value field: the leaf alone where `leafOnly` says so, else the path. */
const fieldText = (option: string | PickerOption): string =>
  props.leafOnly && !props.multiple && typeof option !== 'string' && option.type === 'tag'
    ? option.option.name
    : optionText(option)

const optionText = (option: string | PickerOption): string => {
  if (typeof option === 'string') return option
  return option.type === 'create'
    ? `Create “${option.name}”, ${CREATE_NOTE.value}`
    : option.option.label
}

/**
 * Opening on focus with nothing typed lists every option. This calls the
 * AutoComplete's public method `search(event, query, source)` (what its own
 * dropdown Button calls with '' in `dropdown-mode="blank"`): it emits
 * `complete` with that query when `min-length` allows, and the suggestions
 * watcher then opens the list. The cast is because PrimeVue types it loosely.
 */
function browse(event: Event): void {
  const filled = (textInput()?.value ?? '') !== ''
  if (filled && !props.multiple && pointerFocus) {
    // A tap or a click on a filled one-value picker: its text is selected (typing replaces the value)
    // and, where the focus lists options, the alternatives open. The press's own caret is placed
    // after the focus event, so the selection is made again once the press has landed.
    pointerFocus = false
    const input = textInput()
    input?.select()
    setTimeout(() => input?.select(), 0)
    if (!props.openOnFocus) return
  } else if (!props.openOnFocus || filled) return
  ;(field.value as unknown as { search(e: Event, q: string, s: string): void }).search(
    event,
    '',
    'focus',
  )
}

const textInput = () => field.value?.$el.querySelector('input') ?? null

/** Set by a press on the unfocused input (a tap or a click), read by the focus it causes. */
let pointerFocus = false
function onPointerDown(event: PointerEvent): void {
  pointerFocus = event.target === textInput() && document.activeElement !== textInput()
}

/**
 * The list shows every option because nothing is typed: it only browses, so no option is
 * highlighted and Tab or Enter picks none (an arrow key highlights one). Typed, the first match
 * is highlighted, for Enter. Without this, tabbing through an empty picker would fill it in.
 */
const browsing = ref(false)

function complete(event: AutoCompleteCompleteEvent): void {
  browsing.value = event.query.trim() === ''
  const exclude = new Set<ShortId>([
    ...(props.multiple ? heldIds.value : []),
    ...(props.exclude ?? []),
  ])
  const options = pickerOptions(
    tagsStore.tags,
    props.kind,
    event.query,
    merged.value,
    props.pending,
    exclude,
    props.forKind,
  )
  found.value = props.noCreate ? options.filter((o) => o.type !== 'create') : options
}

/** Whether the key being handled picked an option (reset as each key comes in). */
let pickedByKey = false

function onUpdate(next: unknown): void {
  if (props.multiple) {
    const picks = (next as unknown[]).filter((v): v is PickerOption => typeof v === 'object')
    const made = picks.find((p) => p.type === 'create')
    const ids = picks.flatMap((p) => (p.type === 'tag' ? [p.option.id] : []))
    const changed = ids.join() !== heldIds.value.join()
    pickedByKey = made !== undefined || changed
    if (made?.type === 'create') emit('create', made.name)
    if (changed) emit('update:modelValue', ids)
    return
  }
  if (typeof next === 'string') {
    typed.value = next
    if (next.trim() === '' && props.modelValue !== null) emit('update:modelValue', null)
    return
  }
  typed.value = null
  const pick = next as PickerOption | null
  pickedByKey = pick !== null
  if (pick?.type === 'create') emit('create', pick.name)
  else if (pick) emit('update:modelValue', pick.option.id)
}

/** Text typed into the picker and not picked yet (a many-value picker's is its input's). */
const searching = (): string =>
  (props.multiple ? (textInput()?.value ?? '') : (typed.value ?? '')).trim()

/**
 * Enter confirms the picker before the form saves: in an open list (PrimeVue shuts it after this
 * key) it picks the highlighted option or only shuts it; with a search typed and not picked (its
 * results not in yet, or the list shut by Escape) it lists the matches again, to pick from. Either
 * way it stops here; with nothing to confirm it is the form's, which saves.
 */
function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.isComposing || event.target !== textInput()) return
  const listOpen = textInput()?.getAttribute('aria-expanded') === 'true'
  if (pickedByKey || listOpen) {
    event.preventDefault()
    return
  }
  const query = searching()
  if (query === '') return
  event.preventDefault()
  ;(field.value as unknown as { search(e: Event, q: string, s: string): void }).search(
    event,
    query,
    'input',
  )
}

/**
 * Tab in the picker (capture, before PrimeVue's own): with the list open and an existing tag
 * highlighted, it picks that tag and the key goes on to the next field. PrimeVue's own Tab picks
 * too, but its pick refocuses the input a tick later, after the key has moved the focus on, so the
 * focus came back here and the next typing landed in this field. A "Create" option is never picked
 * by Tab (the text is left to the blur), nor is anything by Shift+Tab, which only moves back.
 */
function onKeydownCapture(event: KeyboardEvent): void {
  pickedByKey = false
  if (event.key !== 'Tab' || event.target !== textInput()) return
  const inner = field.value as unknown as {
    overlayVisible: boolean
    focusedOptionIndex: number
    visibleOptions: PickerOption[]
    onOptionSelect(e: Event, option: PickerOption, hide: boolean): void
    hide(isFocus?: boolean): void
  } | null
  if (!inner?.overlayVisible) return
  event.stopPropagation()
  const highlighted = inner.visibleOptions[inner.focusedOptionIndex]
  if (!event.shiftKey && highlighted?.type === 'tag') inner.onOptionSelect(event, highlighted, false)
  inner.hide()
}

/** Focuses the input; a `query` replaces its text ('' empties it), caret at the end. */
function focus(query?: string): void {
  const input = textInput()
  if (!input) return
  input.focus()
  if (query === undefined) return
  input.value = query
  input.setSelectionRange(query.length, query.length)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

/** A press on an option keeps the focus in the input, so blurring does not drop the text first. */
const keepFocus = (e: MouseEvent) => e.preventDefault()

/** A chip's hover text: the source while the value is derived, else the tag's own label. */
const chipTitle = (value: string | PickerOption): string => props.source ?? optionText(value)
/**
 * The dropdown Button stays clickable, but is a Tab stop only while the focus does not list the
 * options (the Place field beside its nearby chips): elsewhere it would add a Tab per field to the
 * keyboard-only form (UX16), for a list the focus already shows. It never shrinks: beside the
 * chips' box of a many-value picker PrimeVue lets it give way, which made #tags' narrower.
 */
/**
 * A many-value picker's chips carry the source as a title, which shows on hover only (TXN-14.8):
 * while the value is derived, a visually hidden line names it, and the input is described by it
 * as well as by `describedby` (TXN-14.14).
 */
const sourceNoteId = useId()
const sourceNote = computed(() => (props.multiple && props.source ? props.source : null))
const inputDescription = computed(
  () =>
    [props.describedby, sourceNote.value ? sourceNoteId : undefined].filter(Boolean).join(' ') ||
    undefined,
)
const passThrough = computed(() => ({
  overlay: { onMousedown: keepFocus },
  dropdown: {
    class: 'shrink-0',
    'aria-label': `Show ${PLURALS[props.kind]}`,
    tabindex: props.openOnFocus ? -1 : undefined,
  },
  pcInputText: {
    root: {
      'aria-describedby': inputDescription.value,
      class: props.inputClass === undefined ? 'text-ellipsis' : `text-ellipsis ${props.inputClass}`,
    },
  },
  input: { 'aria-describedby': inputDescription.value },
}))

defineExpose({ focus })
</script>

<template>
  <div
    :class="['flex items-center gap-1', source && DERIVED_CLASS]"
    :title="source ?? undefined"
    @keydown.capture="onKeydownCapture"
    @pointerdown.capture="onPointerDown"
  >
    <AutoComplete
      ref="field"
      class="min-w-0 flex-1"
      fluid
      :model-value="shownValue"
      :multiple="multiple"
      :suggestions="found"
      :option-label="fieldText"
      :input-id="inputId"
      :aria-label="ariaLabel"
      :placeholder="placeholder"
      :invalid="invalid"
      :delay="0"
      :min-length="0"
      dropdown
      dropdown-mode="blank"
      :show-empty-message="noCategories"
      :auto-option-focus="!browsing"
      :pt="passThrough"
      @update:model-value="onUpdate"
      @complete="complete"
      @keydown="onKeydown"
      @focus="browse"
      @blur="typed = null"
      @before-show="emit('open-change', true)"
      @before-hide="emit('open-change', false)"
    >
      <template #option="{ option }">
        <span v-if="option.type === 'create'" class="flex min-w-0 flex-col">
          <span class="truncate">Create “{{ option.name }}”</span>{{ ' ' }}
          <span class="text-xs text-gray-500 dark:text-gray-400">{{ CREATE_NOTE }}</span>
        </span>
        <span
          v-else
          class="flex min-w-0 items-center gap-2"
          :class="option.pending ? DERIVED_CLASS : ''"
          :title="option.pending ? PENDING_NOTE : undefined"
        >
          <TagOptionLabel
            :option="option.depth ? { ...option.option, label: option.option.name } : option.option"
            :style="{ paddingLeft: `${(option.depth ?? 0) * 1.25}rem` }"
            class="min-w-0"
          />
          <span
            v-if="distances.get(option.option.id) !== undefined"
            data-merchant-distance
            :class="['ml-auto shrink-0 pl-2 text-sm tabular-nums', DERIVED_CLASS]"
            :title="DISTANCE_NOTE"
            >{{ formatMetres(distances.get(option.option.id)!) }}</span
          >
          <span
            v-if="option.pending"
            class="shrink-0 rounded border border-gray-300 px-1 text-xs text-gray-500 dark:border-gray-600 dark:text-gray-400"
            >new</span
          >
        </span>
      </template>
      <template #empty><NoCategoriesNote /></template>
      <template #footer="{ suggestions }">
        <NoCategoriesNote v-if="noCategories && suggestions.length > 0" />
      </template>
      <template #chip="{ value, removeCallback }">
        <Chip
          class="p-autocomplete-chip"
          :label="optionText(value)"
          :title="chipTitle(value)"
          removable
          @remove="removeCallback"
        >
          <template v-if="value.type === 'tag'" #default>
            <IconBadge inline v-bind="value.option" />
            <div class="p-chip-label">{{ value.option.label }}</div>
          </template>
        </Chip>
      </template>
    </AutoComplete>
    <span v-if="sourceNote" :id="sourceNoteId" class="sr-only">{{ `From ${sourceNote}` }}</span>
  </div>
</template>
