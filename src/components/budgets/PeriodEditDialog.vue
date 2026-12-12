<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Button from 'primevue/button'
import Checkbox from 'primevue/checkbox'
import Dialog from 'primevue/dialog'
import InputNumber from 'primevue/inputnumber'
import InputText from 'primevue/inputtext'
import Message from 'primevue/message'
import Select from 'primevue/select'
import type { BudgetImpact } from '@/budgets/tagHistory'
import type { ChangeScope } from '@/budgets/versions'
import { sameValue } from '@/budgets/versions'
import type { BudgetPeriod, PeriodDefinition, PeriodRange, Weekday } from '@/budgets/types'
import DateInput from '@/components/DateInput.vue'
import { DERIVED_CLASS } from '@/components/derived'
import FooterQuestion from '@/components/FooterQuestion.vue'
import FormRefusal from '@/components/FormRefusal.vue'
import { useDiscardGuard } from '@/components/useDiscardGuard'
import { INVALID_RING, firstRefused, revealRefusal } from '@/components/refusedSave'
import { useToday } from '@/composables/useToday'
import { useBudgetsStore } from '@/stores/budgets'
import { useTagsStore } from '@/stores/tags'
import ChangeScopeDialog from './ChangeScopeDialog.vue'
import RuleEditor from './RuleEditor.vue'
import { useCloseOnEscape } from './closeOnEscape'
import {
  DEFAULT_SALARY,
  PERIOD_KIND_LABELS,
  WEEKDAY_NAMES,
  defaultDefinition,
  definitionChange,
  validatePeriod,
  weekendShiftFor,
  type PeriodKind,
} from './periodForm'

/**
 * The named period dialog (design §6, §10.3): edits `period`, or makes a new
 * one when it is null. The fields follow the kind. The weekend shift of a
 * payday month is derived from the day until picked (a small reset Button
 * brings the derived one back). Saving a new period creates it from today;
 * renaming asks nothing; a changed definition asks the scope, counted from
 * the named period's own range on screen (never a budget's cut one).
 */
const props = defineProps<{ period: BudgetPeriod | null }>()
const visible = defineModel<boolean>('visible', { required: true })
const emit = defineEmits<{ saved: [period: BudgetPeriod] }>()

/** A deep copy of plain JSON data (a reactive proxy cannot go through structuredClone). */
const cloneJson = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T

const store = useBudgetsStore()
const tags = useTagsStore()
const { today } = useToday()

const KIND_OPTIONS = (Object.keys(PERIOD_KIND_LABELS) as PeriodKind[]).map((value) => ({
  value,
  label: PERIOD_KIND_LABELS[value],
}))
const SHIFT_OPTIONS = [
  { value: 'none', label: 'Stay on that day' },
  { value: 'previous', label: 'Move to the previous working day' },
  { value: 'next', label: 'Move to the next working day' },
]
const START_ON_OPTIONS = [
  { value: 'day', label: 'A fixed day' },
  { value: 'salary', label: 'The salary' },
]
const WEEKDAYS: Weekday[] = [1, 2, 3, 4, 5, 6, 7]

const name = ref('')
const kind = ref<PeriodKind>('months')
const d = ref<PeriodDefinition>(defaultDefinition('months', today.value))
/** The weekend shift was picked (else it is derived from the day). */
const shiftPicked = ref(false)
const attempted = ref(false)
const error = ref<string | null>(null)
const saving = ref(false)
const scopeOpen = ref(false)
// Overlays stacked on this dialog: while one is open, Escape is its own.
const calendarOpen = ref({ anchor: false, start: false, end: false })
const picking = ref(false)
const stacked = computed(
  () =>
    scopeOpen.value ||
    picking.value ||
    calendarOpen.value.anchor ||
    calendarOpen.value.start ||
    calendarOpen.value.end,
)
const closeOnEscape = useCloseOnEscape(() => stacked.value)
let before: PeriodDefinition = d.value
/** The name and definition as saved, when the form opened (JSON): it has changes when they differ. */
let opened = ''
const snapshot = () => JSON.stringify([name.value.trim(), finalDefinition()])

const discardGuard = useDiscardGuard({
  hasChanges: () => snapshot() !== opened,
  close: () => (visible.value = false),
})
const { asking: askingDiscard } = discardGuard

/** The definition in effect on the day shown (the first one before any version starts). */
function definitionShown(id: BudgetPeriod['id']): PeriodDefinition | null {
  const versions = store.periodVersions
    .filter((v) => v.period_id === id)
    .sort((a, b) => (a.from < b.from ? -1 : 1))
  const day = store.shownDate
  return (versions.filter((v) => v.from <= day).pop() ?? versions[0])?.definition ?? null
}

function reset() {
  attempted.value = false
  error.value = null
  saving.value = false
  scopeOpen.value = false
  if (props.period === null) {
    name.value = ''
    kind.value = 'months'
    d.value = defaultDefinition('months', today.value)
    shiftPicked.value = false
  } else {
    name.value = props.period.name
    const current = definitionShown(props.period.id) ?? defaultDefinition('months', today.value)
    d.value = cloneJson(current)
    kind.value = current.kind
    shiftPicked.value =
      current.kind === 'months' && current.weekend_shift !== weekendShiftFor(current.day)
  }
  before = cloneJson(d.value)
  opened = snapshot()
  discardGuard.keepEditing()
}
watch(
  visible,
  (open) => {
    if (!open) return
    reset()
    if (!tags.loaded) void tags.load()
  },
  { immediate: true },
)

function onKind(next: PeriodKind) {
  // The old kind's day fields go, and a calendar open in one with them.
  calendarOpen.value = { anchor: false, start: false, end: false }
  kind.value = next
  d.value = defaultDefinition(next, today.value)
  shiftPicked.value = false
}

const shownShift = computed({
  get: () =>
    d.value.kind !== 'months'
      ? 'none'
      : shiftPicked.value
        ? d.value.weekend_shift
        : weekendShiftFor(d.value.day),
  set: (v: 'previous' | 'next' | 'none') => {
    if (d.value.kind !== 'months') return
    shiftPicked.value = true
    d.value.weekend_shift = v
  },
})

const startOn = computed({
  get: () => (d.value.kind === 'months' && d.value.salary !== null ? 'salary' : 'day'),
  set: (v: string) => {
    if (d.value.kind === 'months')
      d.value.salary = v === 'salary' ? cloneJson(DEFAULT_SALARY) : null
  },
})

function toggleWeekday(day: Weekday, on: boolean) {
  if (d.value.kind !== 'months') return
  const set = new Set(d.value.weekend)
  if (on) set.add(day)
  else set.delete(day)
  d.value.weekend = WEEKDAYS.filter((w) => set.has(w))
}

const journeys = computed(() =>
  tags.tags
    .filter((t) => t.kind === 'journey' && t.deleted_at_utc === null)
    .map((t) => ({ value: t.id, label: t.name })),
)

/** The definition as saved: the derived weekend shift filled in. */
function finalDefinition(): PeriodDefinition {
  const out = cloneJson(d.value)
  if (out.kind === 'months' && !shiftPicked.value) out.weekend_shift = weekendShiftFor(out.day)
  return out
}

const errors = computed(() => validatePeriod(name.value, finalDefinition()))
const shown = computed(() => (attempted.value ? errors.value : {}))

/** The controls a definition refusal is about, by what its text starts with: the first takes the focus. */
const DEFINITION_FIELDS: [RegExp, string[]][] = [
  [/^Every/, ['period-every']],
  [/^The day/, ['period-day']],
  [/^Counted from: type a month/, ['period-anchor-month']],
  [/^This block is empty/, ['period-salary-empty']],
  [/^Pick what the salary/, ['period-salary-rule']],
  [/^Days before/, ['period-days-before', 'period-days-after']],
  [/^Pick the day to count/, ['period-anchor']],
  [/^The month/, ['period-month']],
  [/^Counted from: type a year/, ['period-anchor-year']],
  [/^Pick both|^The range/, ['period-range-start', 'period-range-end']],
  [/^Pick a journey/, ['period-journey']],
]
const definitionFields = computed(
  () => DEFINITION_FIELDS.find(([re]) => re.test(errors.value.definition ?? ''))?.[1] ?? [],
)
/** Whether the control `id` is what the shown definition refusal is about. */
function bad(id: string): boolean {
  return attempted.value && definitionFields.value.includes(id)
}
const refusal = computed(() =>
  attempted.value
    ? firstRefused(errors.value, [
        ['name', 'period-name'],
        ['definition', definitionFields.value[0] ?? 'period-kind'],
      ])
    : null,
)

const users = computed(() => {
  if (props.period === null) return []
  const ids = new Set(store.budgetsUsing(props.period.id))
  return store.budgets.filter((b) => ids.has(b.id)).map((b) => b.name)
})
const usedBy = computed(() =>
  users.value.length === 0
    ? 'Not used by any budget.'
    : `Used by ${users.value.length} ${users.value.length === 1 ? 'budget' : 'budgets'}: ${users.value.join(', ')}`,
)

/** The named period's own range holding the day shown. */
const scopeRange = computed<PeriodRange>(() => {
  const id = props.period?.id
  return (
    (id && store.namedPeriodAt(id, store.shownDate)) || {
      start: store.shownDate,
      end: null,
      cut_short: false,
      full_days: null,
      estimated: false,
    }
  )
})

function close() {
  visible.value = false
}

async function run(work: () => Promise<void>) {
  saving.value = true
  error.value = null
  try {
    await work()
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    saving.value = false
  }
}

function currentPeriod(id: BudgetPeriod['id']): BudgetPeriod {
  return store.periods.find((p) => p.id === id) ?? (props.period as BudgetPeriod)
}

async function renameIfNeeded(period: BudgetPeriod) {
  if (name.value.trim() !== period.name) await store.renamePeriod(period.id, name.value.trim())
}

async function save() {
  attempted.value = true
  if (refusal.value) {
    await revealRefusal(refusal.value.inputId)
    return
  }
  const existing = props.period
  await run(async () => {
    if (existing === null) {
      const created = await store.createPeriod(name.value.trim(), finalDefinition(), today.value)
      emit('saved', created)
      close()
    } else if (sameValue(before, finalDefinition())) {
      await renameIfNeeded(existing)
      emit('saved', currentPeriod(existing.id))
      close()
    } else {
      scopeOpen.value = true
    }
  })
}

/**
 * What changing the definition by `scope` would change in closed periods of the budgets on it
 * (BUDGET-05.9): the scope pop-up lists them and asks for "rewrite history".
 */
function scopeImpact(scope: ChangeScope): BudgetImpact[] {
  const existing = props.period
  if (existing === null) return []
  return store.pastChangeOf({
    kind: 'period',
    id: existing.id,
    change: definitionChange(before, finalDefinition()),
    scope,
    shown: scopeRange.value,
  })
}

function applyScope(scope: ChangeScope) {
  const existing = props.period
  if (existing === null) return
  return run(async () => {
    await renameIfNeeded(existing)
    await store.changePeriod(
      existing.id,
      definitionChange(before, finalDefinition()),
      scope,
      scopeRange.value,
    )
    emit('saved', currentPeriod(existing.id))
    close()
  })
}

function setArchived(archived: boolean) {
  const existing = props.period
  if (existing === null) return
  return run(async () => {
    await store.archivePeriod(existing.id, archived)
    close()
  })
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    :header="period ? 'Edit period' : 'New period'"
    :draggable="false"
    :close-on-escape="closeOnEscape"
    class="w-[32rem] max-w-[calc(100vw-2rem)]"
    @update:visible="(open: boolean) => (open ? (visible = true) : discardGuard.requestClose())"
  >
    <form class="flex flex-col gap-4" novalidate @submit.prevent="save">
      <div class="flex flex-col gap-1">
        <label for="period-name" class="text-sm font-medium">Name</label>
        <InputText
          id="period-name"
          v-model="name"
          :invalid="!!shown.name"
          :aria-invalid="shown.name ? 'true' : undefined"
          autocomplete="off"
          fluid
        />
        <small v-if="shown.name" class="text-red-600 dark:text-red-400">{{ shown.name }}</small>
      </div>

      <div class="flex flex-col gap-1">
        <label id="period-kind-label" for="period-kind" class="text-sm font-medium">Kind</label>
        <Select
          :model-value="kind"
          input-id="period-kind"
          aria-labelledby="period-kind-label"
          :options="KIND_OPTIONS"
          option-label="label"
          option-value="value"
          fluid
          @update:model-value="onKind"
        />
      </div>

      <template v-if="d.kind === 'months'">
        <div class="grid grid-cols-2 gap-3">
          <div class="flex flex-col gap-1">
            <label for="period-every" class="text-sm font-medium">Every (months)</label>
            <InputNumber
              v-model="d.every"
              input-id="period-every"
              :invalid="bad('period-every')"
              :min="1"
              :use-grouping="false"
              fluid
            />
          </div>
          <div class="flex flex-col gap-1">
            <label id="period-start-on-label" for="period-start-on" class="text-sm font-medium">Start on</label>
            <Select
              v-model="startOn"
              input-id="period-start-on"
              aria-labelledby="period-start-on-label"
              :options="START_ON_OPTIONS"
              option-label="label"
              option-value="value"
              fluid
            />
          </div>
        </div>
        <div class="flex flex-col gap-1">
          <label for="period-day" class="text-sm font-medium">
            {{ d.salary ? 'Expected day of the month' : 'Day of the month' }}
          </label>
          <InputNumber
            v-model="d.day"
            input-id="period-day"
            :invalid="bad('period-day')"
            :min="1"
            :max="31"
            :use-grouping="false"
            aria-describedby="period-day-hint"
            fluid
          />
          <small id="period-day-hint" class="text-gray-500 dark:text-gray-400">
            A day past a month's end means its last day.
          </small>
        </div>
        <template v-if="d.salary">
          <div
            id="period-salary-rule"
            class="flex flex-col gap-1"
            :class="bad('period-salary-rule') ? INVALID_RING : undefined"
            :aria-invalid="bad('period-salary-rule') ? 'true' : undefined"
          >
            <span id="period-salary-label" class="text-sm font-medium">The salary looks like</span>
            <RuleEditor
              v-model="d.salary.rule"
              v-model:picking="picking"
              :owner="null"
              labelledby="period-salary-label"
              heading="The salary is the first transaction that matches"
              :refuse-empty="bad('period-salary-empty')"
              empty-id="period-salary-empty"
            />
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div class="flex flex-col gap-1">
              <label for="period-days-before" class="text-sm font-medium">Days before</label>
              <InputNumber
                v-model="d.salary.days_before"
                input-id="period-days-before"
                :invalid="bad('period-days-before')"
                :min="0"
                :use-grouping="false"
                fluid
              />
            </div>
            <div class="flex flex-col gap-1">
              <label for="period-days-after" class="text-sm font-medium">Days after</label>
              <InputNumber
                v-model="d.salary.days_after"
                input-id="period-days-after"
                :invalid="bad('period-days-after')"
                :min="0"
                :use-grouping="false"
                fluid
              />
            </div>
          </div>
        </template>
        <div class="group flex flex-col gap-1">
          <label id="period-shift-label" for="period-shift" class="text-sm font-medium">On a weekend day</label>
          <div class="flex items-center gap-2">
            <Select
              v-model="shownShift"
              input-id="period-shift"
              aria-labelledby="period-shift-label"
              :options="SHIFT_OPTIONS"
              option-label="label"
              option-value="value"
              :class="[!shiftPicked && DERIVED_CLASS, 'grow']"
              :pt="!shiftPicked ? { label: { 'aria-describedby': 'period-shift-source' } } : undefined"
            />
            <Button
              v-if="shiftPicked"
              label="Use the derived shift"
              icon="pi pi-undo"
              text
              size="small"
              severity="secondary"
              aria-label="Use the derived weekend shift"
              class="md:opacity-0 md:transition-opacity md:focus:opacity-100 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
              @click="shiftPicked = false"
            />
          </div>
          <small v-if="!shiftPicked" id="period-shift-source" data-shift-source :class="DERIVED_CLASS">
            Follows the day: none on the 1st, else the previous working day
          </small>
        </div>
        <!-- The weekend days only matter when the start moves off one (offWeekend in periods.ts). -->
        <fieldset v-if="shownShift !== 'none'" class="flex flex-col gap-1">
          <legend class="mb-1 text-sm font-medium">Weekend days</legend>
          <div class="flex flex-wrap gap-3">
            <div v-for="w in WEEKDAYS" :key="w" class="flex items-center gap-1">
              <Checkbox
                :model-value="d.weekend.includes(w)"
                :input-id="`period-weekend-${w}`"
                binary
                @update:model-value="toggleWeekday(w, $event)"
              />
              <label :for="`period-weekend-${w}`" class="text-sm">{{ WEEKDAY_NAMES[w] }}</label>
            </div>
          </div>
        </fieldset>
        <div v-if="d.every > 1" class="flex flex-col gap-1">
          <label for="period-anchor-month" class="text-sm font-medium"
            >Counted from the month</label
          >
          <InputText
            id="period-anchor-month"
            v-model="d.anchor"
            placeholder="2026-11"
            :invalid="bad('period-anchor-month')"
            fluid
          />
        </div>
      </template>

      <template v-else-if="d.kind === 'calendar_weeks'">
        <div class="grid grid-cols-2 gap-3">
          <div class="flex flex-col gap-1">
            <label for="period-every" class="text-sm font-medium">Every (weeks)</label>
            <InputNumber
              v-model="d.every"
              input-id="period-every"
              :invalid="bad('period-every')"
              :min="1"
              :use-grouping="false"
              fluid
            />
          </div>
          <div class="flex flex-col gap-1">
            <label id="period-week-start-label" for="period-week-start" class="text-sm font-medium">Week starts on</label>
            <Select
              v-model="d.week_start"
              input-id="period-week-start"
              aria-labelledby="period-week-start-label"
              :options="WEEKDAYS.map((w) => ({ value: w, label: WEEKDAY_NAMES[w] }))"
              option-label="label"
              option-value="value"
              fluid
            />
          </div>
        </div>
        <div class="flex items-center gap-2">
          <Checkbox v-model="d.cut_at_month_end" input-id="period-cut" binary />
          <label for="period-cut" class="text-sm font-medium">Cut at the month's end</label>
        </div>
        <div v-if="d.every > 1" class="flex flex-col gap-1">
          <label for="period-anchor" class="text-sm font-medium">Counted from the week of</label>
          <DateInput
            v-model:open="calendarOpen.anchor"
            :model-value="d.anchor"
            input-id="period-anchor"
            :invalid="bad('period-anchor')"
            pick-label="Pick a day of the week it is counted from"
            @update:model-value="d.anchor = $event ?? ''"
          />
        </div>
      </template>

      <p v-else-if="d.kind === 'month_weeks'" class="text-sm text-gray-500 dark:text-gray-400">
        1–7, 8–14, 15–21, 22–28, and a short 29 to the month's end.
      </p>

      <template v-else-if="d.kind === 'week_chain' || d.kind === 'days'">
        <div class="flex flex-col gap-1">
          <label for="period-every" class="text-sm font-medium">
            {{ d.kind === 'days' ? 'Every (days)' : 'Every (weeks of 7 days)' }}
          </label>
          <InputNumber
            v-model="d.every"
            input-id="period-every"
            :invalid="bad('period-every')"
            :min="1"
            :use-grouping="false"
            fluid
          />
        </div>
        <div class="flex flex-col gap-1">
          <label for="period-anchor" class="text-sm font-medium">Counted from</label>
          <DateInput
            v-model:open="calendarOpen.anchor"
            :model-value="d.anchor"
            input-id="period-anchor"
            :invalid="bad('period-anchor')"
            pick-label="Pick the day it is counted from"
            @update:model-value="d.anchor = $event ?? ''"
          />
        </div>
      </template>

      <template v-else-if="d.kind === 'years'">
        <div class="flex flex-col gap-1">
          <label for="period-every" class="text-sm font-medium">Every (years)</label>
          <InputNumber
            v-model="d.every"
            input-id="period-every"
            :invalid="bad('period-every')"
            :min="1"
            :use-grouping="false"
            fluid
          />
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div class="flex flex-col gap-1">
            <label for="period-month" class="text-sm font-medium">Month</label>
            <InputNumber
              v-model="d.month"
              input-id="period-month"
              :invalid="bad('period-month')"
              :min="1"
              :max="12"
              :use-grouping="false"
              fluid
            />
          </div>
          <div class="flex flex-col gap-1">
            <label for="period-day" class="text-sm font-medium">Day</label>
            <InputNumber
              v-model="d.day"
              input-id="period-day"
              :invalid="bad('period-day')"
              :min="1"
              :max="31"
              :use-grouping="false"
              fluid
            />
          </div>
        </div>
        <div v-if="d.every > 1" class="flex flex-col gap-1">
          <label for="period-anchor-year" class="text-sm font-medium">Counted from the year</label>
          <InputNumber
            v-model="d.anchor"
            input-id="period-anchor-year"
            :invalid="bad('period-anchor-year')"
            :use-grouping="false"
            fluid
          />
        </div>
      </template>

      <!-- One per row: side by side, a field's calendar Button loses its label to the wrap. -->
      <div v-else-if="d.kind === 'range'" class="flex flex-col gap-3">
        <div class="flex flex-col gap-1">
          <label for="period-range-start" class="text-sm font-medium">From</label>
          <DateInput
            v-model:open="calendarOpen.start"
            :model-value="d.start"
            input-id="period-range-start"
            :invalid="bad('period-range-start')"
            required
            pick-label="Pick the first day"
            @update:model-value="d.start = $event ?? ''"
          />
        </div>
        <div class="flex flex-col gap-1">
          <label for="period-range-end" class="text-sm font-medium">To (included)</label>
          <DateInput
            v-model:open="calendarOpen.end"
            :model-value="d.end"
            input-id="period-range-end"
            :invalid="bad('period-range-end')"
            required
            pick-label="Pick the last day"
            @update:model-value="d.end = $event ?? ''"
          />
        </div>
      </div>

      <div v-else-if="d.kind === 'journey'" class="flex flex-col gap-1">
        <label id="period-journey-label" for="period-journey" class="text-sm font-medium">Journey</label>
        <Select
          v-model="d.journey_id"
          input-id="period-journey"
          aria-labelledby="period-journey-label"
          :invalid="bad('period-journey')"
          :options="journeys"
          option-label="label"
          option-value="value"
          placeholder="Pick a journey"
          filter
          fluid
        />
      </div>

      <small v-if="shown.definition" class="text-red-600 dark:text-red-400">{{
        shown.definition
      }}</small>
      <p v-if="period" class="text-sm text-gray-500 dark:text-gray-400">{{ usedBy }}</p>
      <Message v-if="error" severity="error" :closable="false">{{ error }}</Message>
    </form>

    <template #footer>
      <FooterQuestion
        v-if="askingDiscard"
        question="Discard your changes?"
        keep-label="Keep editing"
        confirm-label="Discard"
        @keep="discardGuard.keepEditing"
        @confirm="discardGuard.discard"
      />
      <div v-else class="flex w-full flex-wrap items-center gap-2">
        <FormRefusal :text="refusal?.reason ?? null" />
        <Button
          v-if="period && period.archived_at_utc === null"
          label="Archive"
          icon="pi pi-inbox"
          text
          severity="secondary"
          :disabled="saving"
          @click="setArchived(true)"
        />
        <Button
          v-else-if="period"
          label="Unarchive"
          text
          severity="secondary"
          :disabled="saving"
          @click="setArchived(false)"
        />
        <span v-if="!refusal" class="grow" />
        <Button
          label="Cancel"
          text
          severity="secondary"
          :disabled="saving"
          @click="discardGuard.requestClose"
        />
        <Button label="Save" :loading="saving" @click="save" />
      </div>
    </template>
  </Dialog>

  <ChangeScopeDialog
    v-if="period"
    v-model:visible="scopeOpen"
    :period="scopeRange"
    :what="period.name"
    subject="the old definition"
    :impact-of="scopeImpact"
    @confirm="applyScope"
  />
</template>
