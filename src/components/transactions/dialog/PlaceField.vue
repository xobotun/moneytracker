<script setup lang="ts">
import { computed, ref } from 'vue'
import Button from 'primevue/button'
import type { ShortId } from '@/db/shortId'
import { formatMetres } from '@/format/distance'
import { useTagsStore } from '@/stores/tags'
import {
  setTag,
  shownTagName,
  type ResolvedDraft,
  type TransactionDraft,
} from '@/transactions/draft'
import TagPicker from './TagPicker.vue'
import { INPUT_IDS } from './inputIds'
import { createdIn, type FieldsPosition } from './useDialogFields'

/**
 * The Place field (2b; UX9–10, §6.7) in both layouts: the place picker, a line under it, and the
 * places near the position as one-tap chips ("Stamba Café 40 m"; "Fabrika here" when the position
 * is inside its circle, a place whose automatic matching is off or an income's), with
 * "New place here" after them. While chips show, or while the position is being taken, the focus
 * leaves the picker's list shut, so it does not cover them; typing or the dropdown Button opens it.
 *
 * The line explains an empty field in a new transaction: "Locating…", then "No saved place here
 * · position ±12 m" when no saved place holds the position (nothing when the places could not be
 * looked up); "Position not available" on the
 * phone only (`variant` line; UX10: on the PC Place just stays empty). On the phone a derived
 * place says its source there instead ("from your position"), as Merchant and Category do; the
 * PC has the title.
 *
 * "New place here" (Rulings on UX round 1, UX9 vs §7), on a new expense with a fix: it empties the
 * place (typed, so a derived one does not come back; its nearby chip picks it again) and types the
 * merchant's name into the picker (nothing without a merchant), so Enter on "Create “Lolita”"
 * names the place; on Save it takes the position, the 10 m radius and the merchant. Incomes and
 * transfers only offer the chips (Plan's call, §6.7).
 *
 * A new income or transfer asks for the position when the field takes the focus (`locate`): the
 * phone's chip focuses it as it opens it, and on the PC every field is open. A new expense asked
 * as the dialog opened, and an edit never asks (§5). Edits go up as draft changes (`change`).
 */
const props = defineProps<{
  variant: 'line' | 'field'
  draft: TransactionDraft
  resolved: ResolvedDraft
  position: FieldsPosition
  /** The phone: the field shows the place's name alone, not its path. */
  leafOnly?: boolean
}>()
const emit = defineEmits<{
  change: [edit: (d: TransactionDraft) => TransactionDraft]
  locate: []
}>()

const tags = useTagsStore()
const picker = ref<InstanceType<typeof TagPicker> | null>(null)

const place = computed(() => props.resolved.place)
const isNew = computed(() => props.draft.mode === 'new')

/** What the position says about an empty field. */
function positionLine(): string | null {
  const { status, accuracy, nearby, lookupFailed } = props.position
  switch (status) {
    case 'locating':
      return 'Locating…'
    case 'fixed':
      // A place offered at 0 m holds the position: there is a saved place here. Without the
      // places (the lookup failed) nothing is known either way.
      return accuracy === null || lookupFailed || nearby.some((n) => n.metres === 0)
        ? null
        : `No saved place here · position ±${formatMetres(accuracy)}`
    case 'unavailable':
      return props.variant === 'line' ? 'Position not available' : null
    case 'idle':
      return null
  }
}

/** The line under the picker: a derived place's source on the phone, else the position's. */
const line = computed(() => {
  if (place.value.value !== null) return props.variant === 'line' ? place.value.source : null
  return isNew.value ? positionLine() : null
})
const LINE_ID = `${INPUT_IDS.place}-line`

/** How far a nearby place's circle is: "40 m", "here" inside it. */
const distance = (metres: number) => (metres === 0 ? 'here' : formatMetres(metres))

const offersNewPlace = computed(
  () => isNew.value && props.draft.kind === 'expense' && props.position.status === 'fixed',
)

/**
 * The focus lists every place only when nothing under the field needs to stay in sight: no chips,
 * and no position on its way (`locating`, or about to be asked as the field takes the focus).
 */
const openOnFocus = computed(() => {
  const { status, nearby } = props.position
  const positionComing = status === 'locating' || (isNew.value && status === 'idle')
  return !positionComing && nearby.length === 0 && !offersNewPlace.value
})

const pick = (id: ShortId | null) => emit('change', (d) => setTag(d, 'place', id))

/**
 * "New place here": the place emptied, the merchant's name typed in for Create. A merchant the
 * old place gave (derived) would go with it, so it stays, typed, for the new place and this row.
 */
function newPlaceHere(): void {
  const merchant = props.resolved.merchant
  if (place.value.value !== null) {
    emit('change', (d) => {
      const kept =
        merchant.value !== null && !merchant.typed ? setTag(d, 'merchant', merchant.value) : d
      return setTag(kept, 'place', null)
    })
  }
  picker.value?.focus(
    merchant.value === null ? '' : (shownTagName(props.draft, merchant.value, tags.byId) ?? ''),
  )
}

function locate(): void {
  if (isNew.value && props.position.status === 'idle') emit('locate')
}

const FAINT = 'text-gray-500 dark:text-gray-400'
</script>

<template>
  <div class="flex min-w-0 flex-col" @focusin="locate">
    <TagPicker
      ref="picker"
      kind="location"
      :model-value="place.value"
      :pending="draft.newTags"
      :source="place.source"
      :input-id="INPUT_IDS.place"
      :describedby="line ? LINE_ID : undefined"
      :open-on-focus="openOnFocus"
      :leaf-only="leafOnly"
      placeholder="Place"
      @update:model-value="pick($event as ShortId | null)"
      @create="emit('change', createdIn('place', $event))"
    />
    <div aria-live="polite">
      <small v-if="line" :id="LINE_ID" :class="['mt-0.5 block text-xs', FAINT]">{{ line }}</small>
    </div>
    <div
      v-if="position.nearby.length > 0 || offersNewPlace"
      class="mt-1.5 flex flex-wrap gap-1.5"
      role="group"
      aria-label="Places nearby"
    >
      <Button
        v-for="nearby in position.nearby"
        :key="nearby.id"
        type="button"
        size="small"
        rounded
        severity="secondary"
        class="max-w-full"
        @click="pick(nearby.id)"
      >
        <span class="truncate">{{ nearby.name }}</span
        >{{ ' ' }}<span :class="['shrink-0', FAINT]">{{ distance(nearby.metres) }}</span>
      </Button>
      <Button
        v-if="offersNewPlace"
        type="button"
        size="small"
        rounded
        outlined
        severity="secondary"
        icon="pi pi-plus"
        label="New place here"
        @click="newPlaceHere"
      />
    </div>
  </div>
</template>
