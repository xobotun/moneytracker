<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import Button from 'primevue/button'
import Checkbox from 'primevue/checkbox'
import DateInput from '@/components/DateInput.vue'
import TimeInput from '@/components/TimeInput.vue'
import ZonePicker from '@/components/ZonePicker.vue'
import { wallOf } from '@/db/LocalMoment'
import type { Transaction } from '@/db/types'
import {
  setDateOnly,
  setOverride,
  setWhen,
  setZone,
  type ResolvedDraft,
  type TransactionDraft,
} from '@/transactions/draft'
import { INPUT_IDS } from './inputIds'

/**
 * When (§6.6; 2a, 2d, 2e) in both layouts, in two parts that each layout puts in a row of its own.
 *
 * `when`: the date (`DateInput`, typed as ISO 8601 whatever the date setting) and the time
 * (`TimeInput`, by the clock preference). A new transaction shows the moment the dialog opened,
 * faint ("now"; on the phone, `variant` line, the source is also said in a line under them, as
 * Merchant's is); typing either makes the pair typed, and nothing brings now back (Pavel,
 * 2026-11-03: no reset Buttons in the dialog). An edit shows the stored local time and keeps its
 * zone: another day is that day in the stored zone (§5). "No exact time" beside them makes it a
 * date only (saved at noon, source `date`): the time input goes, and with it any text in it that
 * does not parse; unticked, the time shown before comes back, typed. A saved date only opens
 * ticked. The zone (`ZonePicker`, stories-build design §8.2) names itself with the offset of the
 * time shown, "Tbilisi time (UTC+4)": a new transaction's is the device's, faint ("This device's
 * zone"), until another is picked; an edit's is the saved one. What a pick does to the time:
 * `setZone`.
 *
 * `override`: the day it is accounted for (the date override, stored on Save at the transaction's
 * wall time, in its zone) and Remove ("Not accounted for another day"), which takes the day away
 * and tells the layout to close the part (`remove-override`). Emptied, it is none.
 *
 * Text that is no date or time stays as typed, its reason said under the row; the dialog keeps it
 * by input id (`useUnparsedText`), so Save refuses on it; the draft keeps its last good value
 * meanwhile. Edits go up as draft changes (`change`), text typed and not committed yet as
 * `pending` with its input id; `commit()` commits typed text at once.
 */
const props = defineProps<{
  variant: 'line' | 'field'
  part: 'when' | 'override'
  draft: TransactionDraft
  resolved: ResolvedDraft
  /** The saved row of an edit (null when new): its offset, while its wall clock shows. */
  stored?: Transaction | null
}>()
const emit = defineEmits<{
  change: [edit: (d: TransactionDraft) => TransactionDraft]
  pending: [inputId: string, pending: boolean]
  'remove-override': []
}>()

const when = computed(() => props.resolved.when)
/** The day and time shown in `d`: what it typed, else what shows (now). */
const shownIn = (d: TransactionDraft) => d.when?.value ?? when.value.value

// --- reasons ---------------------------------------------------------------------------------

/** The reasons said under the row, by input id. */
const errors = reactive(new Map<string, string>())
const INPUTS = { when: [INPUT_IDS.date, INPUT_IDS.time], override: [INPUT_IDS.override] }
const reasons = computed(() =>
  INPUTS[props.part].flatMap((id) => {
    const reason = errors.get(id)
    return reason === undefined ? [] : [{ id: `${id}-error`, reason }]
  }),
)

function onError(inputId: string, reason: string | null): void {
  if (reason === null) errors.delete(inputId)
  else errors.set(inputId, reason)
}

// --- when ------------------------------------------------------------------------------------

function typeDay(day: string | null): void {
  // No date (its reason went up first): the draft keeps the last good one.
  if (day !== null) emit('change', (d) => setWhen(d, { day, time: shownIn(d).time }))
}

function typeTime(time: string | null): void {
  if (time !== null) emit('change', (d) => setWhen(d, { day: shownIn(d).day, time }))
}

function tickDateOnly(on: boolean): void {
  emit('change', (d) => setDateOnly(d, on, shownIn(d)))
}

interface TypedField {
  commit(): void
}
const dateField = ref<TypedField | null>(null)
const timeField = ref<TypedField | null>(null)
const overrideField = ref<TypedField | null>(null)

/** On the phone, a derived date and time say their source in a line under them. */
const sourceLine = computed(() => (props.variant === 'line' ? when.value.source : null))
/**
 * The moment the zone names its offset at: the saved one while its wall clock and zone show (in
 * the hour a fall-back repeats, the wall clock alone could be either offset), else what Save
 * would write.
 */
const noteMoment = computed(() => {
  const saved = props.stored?.transaction_at
  const { day, time } = when.value.value
  if (saved !== undefined && saved.zone === props.draft.zone) {
    const wall = wallOf(saved)
    if (wall.day === day && wall.time === time) return saved
  }
  return props.resolved.moment
})
function pickZone(zone: string): void {
  emit('change', (d) => setZone(d, zone))
}
const SOURCE_ID = `${INPUT_IDS.date}-source`
const ZONE_ID = `${INPUT_IDS.date}-zone`
/** What describes the date or the time: its reason, then the source. */
const describedBy = (inputId: string) =>
  [errors.has(inputId) && `${inputId}-error`, sourceLine.value && SOURCE_ID]
    .filter(Boolean)
    .join(' ') || undefined

// --- the override ----------------------------------------------------------------------------

function typeOverride(day: string | null): void {
  // Null with a reason: no date, the last good day stays. Null without: emptied, so none.
  if (day === null && errors.has(INPUT_IDS.override)) return
  emit('change', (d) => setOverride(d, day))
}

function remove(): void {
  emit('change', (d) => setOverride(d, null))
  emit('remove-override')
}

defineExpose({
  commit(): void {
    dateField.value?.commit()
    timeField.value?.commit()
    overrideField.value?.commit()
  },
})

const REASON = 'text-sm text-red-600 dark:text-red-400'
/** A small text Button, its label from `md` up (CLAUDE.md UI rules). */
const SMALL_BUTTON = {
  type: 'button',
  text: true,
  size: 'small',
  severity: 'secondary',
  pt: { label: { class: 'hidden md:inline' } },
} as const
</script>

<template>
  <div class="flex min-w-0 flex-col gap-1">
    <div v-if="part === 'when'" class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <DateInput
        ref="dateField"
        required
        :input-id="INPUT_IDS.date"
        :model-value="when.value.day"
        :source="when.source"
        :describedby="describedBy(INPUT_IDS.date)"
        @update:model-value="typeDay"
        @error="onError(INPUT_IDS.date, $event)"
        @pending="emit('pending', INPUT_IDS.date, $event)"
      />
      <TimeInput
        v-if="!draft.dateOnly"
        ref="timeField"
        aria-label="Time"
        :input-id="INPUT_IDS.time"
        :model-value="when.value.time"
        :source="when.source"
        :describedby="describedBy(INPUT_IDS.time)"
        @update:model-value="typeTime"
        @error="onError(INPUT_IDS.time, $event)"
        @pending="emit('pending', INPUT_IDS.time, $event)"
      />
      <!-- On a row of its own right under the date and time it names, before the box and the zone. -->
      <small
        v-if="sourceLine"
        :id="SOURCE_ID"
        class="basis-full text-xs text-gray-500 dark:text-gray-400"
        >{{ sourceLine }}</small
      >
      <div class="flex items-center gap-2">
        <Checkbox
          :model-value="draft.dateOnly"
          :input-id="INPUT_IDS.dateOnly"
          binary
          @update:model-value="tickDateOnly"
        />
        <label :for="INPUT_IDS.dateOnly" class="text-sm">No exact time</label>
      </div>
      <ZonePicker
        :model-value="resolved.zone.value"
        label="Time zone"
        :input-id="ZONE_ID"
        :derived="!resolved.zone.typed"
        :source="resolved.zone.source ?? undefined"
        :moment="noteMoment"
        @update:model-value="pickZone"
      />
    </div>
    <div v-else class="flex min-w-0 items-center gap-x-2">
      <DateInput
        ref="overrideField"
        :input-id="INPUT_IDS.override"
        :model-value="draft.overrideDay"
        pick-label="Pick a date to account it for"
        :describedby="errors.has(INPUT_IDS.override) ? `${INPUT_IDS.override}-error` : undefined"
        @update:model-value="typeOverride"
        @error="onError(INPUT_IDS.override, $event)"
        @pending="emit('pending', INPUT_IDS.override, $event)"
      />
      <Button
        v-bind="SMALL_BUTTON"
        icon="pi pi-times"
        label="Remove"
        aria-label="Not accounted for another day"
        @click="remove"
      />
    </div>
    <small v-for="r in reasons" :id="r.id" :key="r.id" :class="REASON">{{ r.reason }}</small>
  </div>
</template>
