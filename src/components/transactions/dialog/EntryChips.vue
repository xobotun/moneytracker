<script lang="ts">
/** The fields the phone keeps behind a chip until one is tapped (2a, UX5). */
export type ChipField = 'when' | 'place' | 'journey' | 'tags' | 'note' | 'override'

/** A chip's id: the focus goes back to it when its field closes. */
export const chipId = (field: ChipField) => `transaction-chip-${field}`
</script>

<script setup lang="ts">
import { computed } from 'vue'
import Button from 'primevue/button'
import { DERIVED_CLASS } from '@/components/derived'
import type { PositionStatus } from '@/composables/useGeolocation'
import { useToday } from '@/composables/useToday'
import type { ShortId } from '@/db/shortId'
import { dayName, formatShortDate } from '@/format/date'
import { setIconClass } from '@/icons/sets'
import { useTagsStore } from '@/stores/tags'
import { KIND_ICONS } from '@/tags/look'
import {
  shownTagName,
  type ResolvedDraft,
  type Shown,
  type TransactionDraft,
} from '@/transactions/draft'
import { timeInputText } from '@/transactions/entryInput'
import { oneLine } from '@/transactions/oneLine'

/**
 * The phone's row of chips (2a, UX5–6) for the fields that do not fit above the keyboard, in the
 * PC's field order: When, Place (not on a transfer: its Place waits under "More fields",
 * MTKR-314), Journey (not on a transfer: it takes none; Rulings on UX round 1, UX6), Tags, Note,
 * Accounted for. A chip shows its field's value, faint while derived, with the
 * source as its title ("Now, 14:32"); an empty one is outlined with a + ("Tags"). Tapping one asks
 * for its field (`open`); a field in `open` is shown above the row, so its chip leaves the row.
 * While the place is empty the Place chip says what the position does (UX10): "Locating…", and
 * once, faint, "Position not available" (`positionStatus`, idle when left out).
 */
const props = defineProps<{
  resolved: ResolvedDraft
  draft: TransactionDraft
  open: ReadonlySet<ChipField>
  positionStatus?: PositionStatus
}>()
const emit = defineEmits<{ open: [field: ChipField] }>()

const tags = useTagsStore()
const { today } = useToday()

/** The fields whose chip can be empty: all but When, which always has a time. */
type OptionalField = Exclude<ChipField, 'when'>

/**
 * A chip: a value, with its source while derived; or an empty field to fill, with what the
 * position says while it is being taken or could not be (the place).
 */
type Chip =
  | { field: ChipField; value: string; source: string | null; status?: undefined }
  | { field: OptionalField; value: null; source: null; status?: string }

/** The empty Place chip while the position is being taken, or once it could not be (UX10). */
const PLACE_STATUS: Partial<Record<PositionStatus, string>> = {
  locating: 'Locating…',
  unavailable: 'Position not available',
}

/** A tag's name, a new one (made on Save) included. */
const nameOf = (id: ShortId) => shownTagName(props.draft, id, tags.byId) ?? ''

/** An optional field's chip: empty while `value` is null. */
const optional = (
  field: OptionalField,
  value: string | null,
  source: string | null = null,
): Chip => (value === null ? { field, value, source: null } : { field, value, source })

const tagChip = (field: 'place' | 'journey', shown: Shown<ShortId | null>): Chip =>
  optional(field, shown.value === null ? null : nameOf(shown.value), shown.source)

function placeChip(): Chip {
  const chip = tagChip('place', props.resolved.place)
  const status = PLACE_STATUS[props.positionStatus ?? 'idle']
  return chip.value === null && status !== undefined ? { ...chip, status } : chip
}

/** "Now, 14:32" while derived (a remembered day, as typed); typed, "Today, 14:32" or "24 Oct, 19:05"; a date only, its day: "Today", "24 Oct". */
function whenText(): string {
  const { value, typed } = props.resolved.when
  const day = dayName(value.day, today.value) ?? formatShortDate(value.day, today.value)
  if (props.draft.dateOnly) return day
  const time = timeInputText(value.time)
  if (!typed && !props.resolved.whenRemembered) return `Now, ${time}`
  return `${day}, ${time}`
}

const chips = computed<Chip[]>(() => {
  const r = props.resolved
  const d = props.draft
  const all: Chip[] = [
    { field: 'when', value: whenText(), source: r.when.source },
    ...(d.kind === 'transfer' ? [] : [placeChip(), tagChip('journey', r.journey)]),
    optional('tags', d.tags.length === 0 ? null : d.tags.map((id) => `#${nameOf(id)}`).join(' ')),
    optional('note', d.description.trim() === '' ? null : oneLine(d.description)),
    optional(
      'override',
      d.overrideDay === null
        ? null
        : `Accounted for ${formatShortDate(d.overrideDay, today.value)}`,
    ),
  ]
  return all.filter((c) => !props.open.has(c.field))
})

/** A filled chip's icon; a tag chip's value starts with its "#". */
const ICONS: Record<ChipField, string | undefined> = {
  when: 'pi pi-clock',
  place: setIconClass(KIND_ICONS.location) ?? undefined,
  journey: setIconClass(KIND_ICONS.journey) ?? undefined,
  tags: undefined,
  note: 'pi pi-align-left',
  override: 'pi pi-calendar',
}
/** Each field's name: an empty chip's label, and what a filled one's accessible name starts with. */
const NAMES: Record<ChipField, string> = {
  when: 'When',
  place: 'Place',
  journey: 'Journey',
  tags: 'Tags',
  note: 'Note',
  override: 'Accounted for…',
}
/** What an empty chip does, for its accessible name. */
const ADD: Record<OptionalField, string> = {
  place: 'Add a place',
  journey: 'Add a journey',
  tags: 'Add tags',
  note: 'Add a note',
  override: 'Accounted for another day',
}

const ariaLabel = (chip: Chip) =>
  chip.value === null
    ? chip.status === undefined
      ? ADD[chip.field]
      : `${NAMES[chip.field]}: ${chip.status}`
    : chip.field === 'override'
      ? chip.value
      : `${NAMES[chip.field]}: ${chip.value}`

/** An empty chip offers to add (+), unless it says what the position does. */
const iconOf = (chip: Chip) =>
  chip.value !== null || chip.status !== undefined ? ICONS[chip.field] : 'pi pi-plus'
</script>

<template>
  <div data-chips class="flex flex-wrap gap-1.5">
    <Button
      v-for="chip in chips"
      :id="chipId(chip.field)"
      :key="chip.field"
      type="button"
      size="small"
      rounded
      severity="secondary"
      class="max-w-full"
      :outlined="chip.value === null"
      :icon="iconOf(chip)"
      :label="chip.value ?? chip.status ?? NAMES[chip.field]"
      :aria-label="ariaLabel(chip)"
      :title="chip.source ?? undefined"
      :pt="{ label: { class: ['truncate', (chip.source || chip.status) && DERIVED_CLASS] } }"
      @click="emit('open', chip.field)"
    />
  </div>
</template>
