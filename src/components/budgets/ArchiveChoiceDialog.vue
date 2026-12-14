<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import Message from 'primevue/message'
import RadioButton from 'primevue/radiobutton'
import type { BudgetImpact } from '@/budgets/tagHistory'
import type { Budget, PeriodRange } from '@/budgets/types'
import { stopTodayFrom, type ArchiveChoice, type UnarchiveChoice } from '@/budgets/versions'
import { formatShortDate } from '@/format/date'
import { addDays } from '@/money/dates'
import { useBudgetsStore, type ArchiveUndo } from '@/stores/budgets'
import RewriteHistoryField, { rewriteTyped } from './RewriteHistoryField.vue'

/**
 * How archiving ends the current period, or unarchiving starts again (design
 * §10.5). Always the period that holds today, whatever date the page shows:
 * the budget's own closed periods never change (the store refuses any other
 * period), though another budget's can (below). A budget with no period holding today (a finished date
 * range, a journey outside its dates) has no period to end: no choices, one
 * line instead; archiving stops it from tomorrow on (what it counted
 * stays; the stop is stored on tomorrow, as History says it), unarchiving
 * brings it back from today. One that has not started has
 * nothing to stop yet. The store's refusal shows here, and the dialog stays
 * open; `done` hands over what it changed, for Undo.
 *
 * A choice that would change a closed period of another budget (BUDGET-05.9:
 * dropping the period of a budget whose group keeps money out of a shorter
 * budget below gives that money back to it; counting again from the period's
 * start keeps it out again) lists those periods (the store's `pastChangeOf`)
 * and goes on only once "rewrite history" is typed.
 */
const props = defineProps<{ budget: Budget; mode: 'archive' | 'unarchive' }>()
const visible = defineModel<boolean>('visible', { required: true })
const emit = defineEmits<{ done: [undo: ArchiveUndo] }>()

type Choice = ArchiveChoice | UnarchiveChoice

const FIRST_PERIOD =
  "This is the budget's first period: dropping it would leave nothing to unarchive. Stop counting today or at the next period instead."

const store = useBudgetsStore()
const choice = ref<Choice | null>(null)
const error = ref<string | null>(null)
const saving = ref(false)
const typed = ref('')

/** The period holding today: the budget's own, or for unarchiving the one it would have. */
const shown = computed<PeriodRange | null>(() => {
  const today = store.today
  return props.mode === 'archive'
    ? (store.periodsOf(props.budget.id, today, today)[0] ?? null)
    : store.periodIfUnarchived(props.budget.id)
})

const day = (d: string) => formatShortDate(d, store.today)
const next = computed(() =>
  shown.value === null || shown.value.end === null ? null : addDays(shown.value.end, 1),
)

/**
 * With no period holding today, what the button does instead of a choice: archiving stops the
 * budget today, unarchiving brings it back from today. Null for a budget that has not started.
 */
const withoutPeriod = computed<Choice | null>(() => {
  if (props.mode === 'unarchive') return 'today'
  const first = store.versionsOf(props.budget.id)[0]?.from
  return first !== undefined && first > store.today ? null : 'stop_today'
})
/** The line that stands for the choices when no period holds today. */
const withoutPeriodLine = computed(() => {
  const today = day(store.today)
  if (props.mode === 'unarchive') {
    return `It counts again from ${today}; the days it was archived stay uncounted.`
  }
  const first = store.versionsOf(props.budget.id)[0]?.from
  return withoutPeriod.value === null && first !== undefined
    ? `It starts on ${day(first)}: there is nothing to stop yet.`
    : `It counts nothing from ${day(stopTodayFrom(store.today))} on; what it counted stays.`
})

interface Option {
  value: Choice
  label: string
  hint: string | null
  disabled: string | null // why, when it cannot be picked
}

/** The choices for the period holding today; none without one. */
const options = computed<Option[]>(() => {
  const s = shown.value
  if (s === null) return []
  if (props.mode === 'archive') {
    const first = store.versionsOf(props.budget.id)[0]?.from ?? null
    return [
      {
        value: 'drop_current',
        label: 'Drop the current period',
        hint: `It stops at the start of this period, ${day(s.start)}.`,
        disabled: first === null || s.start <= first ? FIRST_PERIOD : null,
      },
      {
        value: 'stop_today',
        label: 'Keep the current period but stop counting',
        hint: 'It ends today, cut short.',
        disabled: null,
      },
      {
        value: 'stop_next',
        label: 'Count this period and stop at the next',
        hint: next.value ? `It stops when the next period starts, ${day(next.value)}.` : null,
        disabled:
          next.value === null
            ? 'This period has no end, so there is no next period to stop at.'
            : null,
      },
    ]
  }
  return [
    {
      value: 'current_start',
      label: 'From the start of the current period',
      hint: `It counts from ${day(s.start)}.`,
      disabled: null,
    },
    {
      value: 'today',
      label: 'From today',
      hint: 'It counts again from today; the days it was archived stay uncounted.',
      disabled: null,
    },
    {
      value: 'next_start',
      label: 'From the next period',
      hint: next.value ? `It counts from ${day(next.value)}.` : null,
      disabled:
        next.value === null
          ? 'This period has no end, so there is no next period to start at.'
          : null,
    },
  ]
})

/** Archiving preselects the last choice it can, unarchiving the first. */
function preselected(): Choice | null {
  const open = options.value.filter((o) => o.disabled === null)
  return (props.mode === 'archive' ? open[open.length - 1] : open[0])?.value ?? null
}

watch(
  visible,
  (isOpen) => {
    if (!isOpen) return
    error.value = null
    typed.value = ''
    choice.value = preselected()
  },
  { immediate: true },
)

/** What the button does: the choice picked, or with no period holding today the one it stands for. */
const action = computed(() => (shown.value === null ? withoutPeriod.value : choice.value))

/** The closed periods the action picked would change; none where it would be refused. */
const impact = computed<BudgetImpact[]>(() => {
  const picked = action.value
  if (!visible.value || picked === null) return []
  const id = props.budget.id
  try {
    return store.pastChangeOf(
      props.mode === 'archive'
        ? { kind: 'archive', id, choice: picked as ArchiveChoice, shown: shown.value }
        : { kind: 'unarchive', id, choice: picked as UnarchiveChoice, shown: shown.value },
    )
  } catch {
    return []
  }
})
/** The action may go: chosen, and "rewrite history" typed when it changes closed periods. */
const ready = computed(
  () => action.value !== null && (impact.value.length === 0 || rewriteTyped(typed.value)),
)

async function confirm() {
  const s = shown.value
  const picked = action.value
  if (picked === null || !ready.value) return
  saving.value = true
  error.value = null
  try {
    const undo =
      props.mode === 'archive'
        ? await store.archive(props.budget.id, picked as ArchiveChoice, s)
        : await store.unarchive(props.budget.id, picked as UnarchiveChoice, s)
    emit('done', undo)
    visible.value = false
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    saving.value = false
  }
}

const verb = computed(() => (props.mode === 'archive' ? 'Archive' : 'Unarchive'))
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    :header="`${verb} ${budget.name}`"
    :draggable="false"
    class="w-[30rem] max-w-[calc(100vw-2rem)]"
  >
    <form class="flex flex-col gap-4" novalidate @submit.prevent="confirm">
      <p class="text-sm">
        <template v-if="mode === 'archive'">
          The budget leaves the Budgets page, the totals and the pickers. Its history stays.
        </template>
        <template v-else>The budget comes back with its last settings.</template>
      </p>
      <p v-if="shown === null" class="text-sm" data-without-period>{{ withoutPeriodLine }}</p>
      <fieldset v-else class="flex flex-col gap-3">
        <legend class="mb-2 text-sm">
          {{ mode === 'archive' ? 'How the current period ends:' : 'It counts again:' }}
        </legend>
        <div v-for="o in options" :key="o.value" class="flex items-start gap-2">
          <RadioButton
            v-model="choice"
            :input-id="`archive-choice-${o.value}`"
            name="archive-choice"
            :value="o.value"
            :disabled="o.disabled !== null"
            :aria-describedby="`archive-choice-${o.value}-note`"
          />
          <div class="flex flex-col">
            <label
              :for="`archive-choice-${o.value}`"
              :class="o.disabled ? 'text-gray-400 dark:text-gray-500' : undefined"
            >
              {{ o.label }}
            </label>
            <small :id="`archive-choice-${o.value}-note`" class="text-gray-500 dark:text-gray-400">
              {{ o.disabled ?? o.hint }}
            </small>
          </div>
        </div>
      </fieldset>
      <RewriteHistoryField
        v-if="impact.length > 0"
        v-model:typed="typed"
        input-id="archive-rewrite-history"
        :why="`Why you type it: to ${verb.toLowerCase()} this period the budgets are recounted for periods that have already ended, so their old results would change. The app never does that without this confirmation.`"
        :label="`Type rewrite history to ${verb.toLowerCase()} it anyway.`"
        :impacts="impact"
        data-past-changes
      />
      <Message v-if="error" severity="error" :closable="false">{{ error }}</Message>
      <div class="flex justify-end gap-2">
        <Button type="button" label="Cancel" severity="secondary" text @click="visible = false" />
        <Button
          type="submit"
          :label="verb"
          :severity="impact.length > 0 ? 'danger' : undefined"
          :loading="saving"
          :disabled="!ready"
        />
      </div>
    </form>
  </Dialog>
</template>
