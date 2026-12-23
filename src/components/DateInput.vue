<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import Button from 'primevue/button'
import DatePicker from 'primevue/datepicker'
import InputText from 'primevue/inputtext'
import Popover from 'primevue/popover'
import { DERIVED_CLASS } from '@/components/derived'
import { useIsPhone } from '@/composables/useIsPhone'
import { formatShortDate } from '@/format/date'
import { todayLocal } from '@/money/dates'
import { parseDateInput, stepDateText } from '@/transactions/entryInput'
import { useCommittedText } from './useCommittedText'

/**
 * A day, typed as ISO 8601 ("2026-10-15", also "2026-10-5") whatever the date setting, or picked
 * in a calendar. It replaces PrimeVue's DatePicker for typing (YouTrack MTKR-192: that one
 * rewrote its own field while an ISO date was typed): the text is a plain field, committed on
 * blur and on Enter (`useCommittedText`), so Enter's commit lands before the form reads what
 * refuses Save; `commit()` does it at once. The model is 'YYYY-MM-DD', null while the text is no
 * date; such text stays as typed, marked, and its reason goes up as `error` (the form says it).
 * Empty text is none (null) unless the day is `required`. The Button "Pick a date" (its label from
 * `md` up, its name `pickLabel`) opens a calendar (a `Popover` with an inline `DatePicker`); a
 * pick commits that day and closes it. The focus goes back to the field, which holds nothing to
 * confirm, so the next Enter saves the form (on the Button it would open the calendar again); on
 * a phone it goes back on the Button, as a field focused there raises the keyboard. A `source`
 * marks the day as derived: faint, with the source as its title. `open` (`v-model:open`) is true
 * while the calendar is open, so a dialog holding the field leaves Escape to the calendar: every
 * open dialog hears it. With `shortLabel`, a committed day reads as the app writes a date without
 * its year ("12 Nov", by the Settings choice) until the field is focused, then as the ISO text to
 * type; text typed and not committed, or no date, always shows as typed. Up and Down step the
 * day, month or year under the caret (`stepDateText`, MTKR-376).
 */
const props = defineProps<{
  modelValue: string | null
  inputId: string
  /** Empty text is no date; else it is none. */
  required?: boolean
  invalid?: boolean
  /** What the day is derived from; set while it is derived. */
  source?: string | null
  /** The caller shows the source as a line of its own: no hover title repeating it. */
  sourceShown?: boolean
  /** Names the input when no label points at it. */
  ariaLabel?: string
  /** The ids of what describes the input (its reason, its source). */
  describedby?: string
  /** The calendar Button's name, naming what it picks ("Pick a date" and more). */
  pickLabel?: string
  /** Shows a committed day as `formatShortDate` while the field is not focused. */
  shortLabel?: boolean
}>()
const emit = defineEmits<{
  'update:modelValue': [day: string | null]
  error: [reason: string | null]
  pending: [pending: boolean]
}>()

const NOT_A_DATE = 'Not a date: type it as 2026-10-24'

const { text, error, commit, onEnter, onArrow } = useCommittedText<string>({
  inputId: () => props.inputId,
  model: () => props.modelValue,
  textOf: (day) => day,
  parse: (typed) => {
    if (typed.trim() === '' && !props.required) return { value: null, error: null }
    const day = parseDateInput(typed)
    return { value: day, error: day === null ? NOT_A_DATE : null }
  },
  onCommit: (day) => emit('update:modelValue', day),
  onError: (reason) => emit('error', reason),
  onPending: (now) => emit('pending', now),
  step: stepDateText,
})

const focused = ref(false)
/** What the field shows: the short date of a committed day while not focused (`shortLabel`), else the text. */
const shown = computed(() =>
  props.shortLabel && !focused.value && props.modelValue !== null && text.value === props.modelValue
    ? formatShortDate(props.modelValue, todayLocal())
    : text.value,
)

// --- the calendar ----------------------------------------------------------------------------

const calendar = ref<InstanceType<typeof Popover> | null>(null)
const calendarBody = ref<HTMLElement | null>(null)
/** Whether the calendar is open: its Button's `aria-expanded`, and what a dialog around it reads. */
const calendarOpen = defineModel<boolean>('open', { default: false })
const pickId = computed(() => `${props.inputId}-pick`)
const phone = useIsPhone()
const pickName = computed(() => props.pickLabel ?? 'Pick a date')

/**
 * The day as the DatePicker holds it: a Date at local midnight. The text typed so far counts once
 * it reads as a whole ISO day, committed or not, so the calendar opens on that day's month; else
 * the model's day.
 */
const pickerDate = computed(() => {
  const day = parseDateInput(text.value) ?? props.modelValue
  if (day === null) return null
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y!, m! - 1, d!)
})

function toggleCalendar(event: Event): void {
  calendar.value?.toggle(event)
}

/**
 * Opened, the focus goes to the selected day, else today, so the arrow keys move from there. The
 * DatePicker means to make that day the focusable one, but looks for a `data-p-selected` this
 * PrimeVue no longer writes (it marks `aria-selected`), and outside today's month falls back to
 * the first cell shown: it is done here.
 */
function onCalendarShow(): void {
  calendarOpen.value = true
  const body = calendarBody.value
  if (body === null) return
  const cell =
    body.querySelector<HTMLElement>(
      'td:not([data-p-other-month="true"]) > [aria-selected="true"]',
    ) ??
    body.querySelector<HTMLElement>('td[data-p-today="true"] > span') ??
    body.querySelector<HTMLElement>('table [tabindex="0"]')
  if (cell === null) return
  for (const other of body.querySelectorAll<HTMLElement>('table [tabindex="0"]'))
    other.tabIndex = -1
  cell.tabIndex = 0
  cell.focus()
}

async function pick(value: unknown): Promise<void> {
  if (!(value instanceof Date)) return
  commit(todayLocal(value))
  calendar.value?.hide()
  calendarOpen.value = false
  await nextTick()
  document.getElementById(phone.value ? pickId.value : props.inputId)?.focus()
}

/**
 * PrimeVue's Popover binds a `keydown` listener on the document once its panel has entered, and
 * does not unbind it when it unmounts open: its own unbinding is called here.
 */
onBeforeUnmount(() => {
  const popover = calendar.value as unknown as { unbindDocumentKeyDownListener?: () => void } | null
  popover?.unbindDocumentKeyDownListener?.()
})

defineExpose({ commit: () => commit() })
</script>

<template>
  <div class="flex min-w-0 items-center gap-1" :title="sourceShown ? undefined : (source ?? undefined)">
    <InputText
      :id="inputId"
      :model-value="shown"
      autocomplete="off"
      placeholder="YYYY-MM-DD"
      :aria-label="ariaLabel"
      :aria-describedby="describedby"
      :invalid="invalid || error !== null"
      :class="['w-32 tabular-nums', source && DERIVED_CLASS]"
      @update:model-value="text = String($event ?? '')"
      @focus="focused = true"
      @blur="((focused = false), commit())"
      @keydown.enter="onEnter"
      @keydown="onArrow"
    />
    <Button
      :id="pickId"
      type="button"
      icon="pi pi-calendar"
      label="Pick a date"
      text
      severity="secondary"
      :pt="{ label: { class: 'hidden md:inline' } }"
      :aria-label="pickName"
      aria-haspopup="dialog"
      :aria-expanded="calendarOpen"
      @click="toggleCalendar"
    />
    <Popover
      ref="calendar"
      :aria-label="pickName"
      @show="onCalendarShow"
      @hide="calendarOpen = false"
    >
      <div ref="calendarBody">
        <DatePicker inline :model-value="pickerDate" @update:model-value="pick" />
      </div>
    </Popover>
  </div>
</template>
