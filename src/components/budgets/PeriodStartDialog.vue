<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Message from 'primevue/message'
import RadioButton from 'primevue/radiobutton'
import DateInput from '@/components/DateInput.vue'
import type { ShortId } from '@/db/shortId'
import type { Budget, PeriodStart } from '@/budgets/types'
import { formatShortDate } from '@/format/date'
import { useBudgetsStore } from '@/stores/budgets'
import { useCloseOnEscape } from './closeOnEscape'

/**
 * "Start a new period now / on a date…" (design §6.4): a manual start that
 * overrides the named period's own rule from that day on. It asks each time
 * whether the whole named period starts anew ("Calendar month: 3 budgets") or
 * only this budget, which then has its own start while the others keep the
 * period's rule. A day before the period holding today would re-cut periods
 * that have closed, so it asks for "rewrite history" typed first (final
 * review P2). `periodId` is the period the budget is on today. The store's
 * refusal shows here, and the dialog stays open; `done` hands the start over
 * for Undo.
 */
const props = defineProps<{ budget: Budget; periodId: ShortId }>()
const visible = defineModel<boolean>('visible', { required: true })
const emit = defineEmits<{ done: [start: PeriodStart] }>()

const CONFIRM_TEXT = 'rewrite history'

const store = useBudgetsStore()
const when = ref<'now' | 'date'>('now')
const day = ref<string | null>(null)
const dayError = ref<string | null>(null)
const scope = ref<'all' | 'one' | null>(null)
const typed = ref('')
const error = ref<string | null>(null)
const saving = ref(false)
/** How many budgets use the period, worked out once per opening (`budgetsUsing` is not cheap). */
const using = ref(0)
const dateInput = useTemplateRef<InstanceType<typeof DateInput>>('dateInput')
// The calendar is stacked on the dialog: while it is open, Escape is its own.
const calendarOpen = ref(false)
const closeOnEscape = useCloseOnEscape(() => calendarOpen.value)

const periodName = computed(
  () => store.periods.find((p) => p.id === props.periodId)?.name ?? 'The period',
)
const allLabel = computed(
  () => `${periodName.value}: ${using.value} budget${using.value === 1 ? '' : 's'}`,
)

watch(
  visible,
  (open) => {
    if (!open) return
    when.value = 'now'
    day.value = store.today
    dayError.value = null
    scope.value = null
    typed.value = ''
    error.value = null
    calendarOpen.value = false
    using.value = store.budgetsUsing(props.periodId).length
  },
  { immediate: true },
)

/** The day the new period starts, as chosen so far. */
const start = computed(() => (when.value === 'now' ? store.today : day.value))
/** The first day that changes no closed period: the start of the period holding today. */
const floor = computed(() =>
  scope.value === null
    ? null
    : store.periodStartFloor(props.periodId, scope.value === 'all' ? null : props.budget.id),
)
/** A start before the period holding today: it asks for "rewrite history" first. */
const rewriting = computed(
  () => start.value !== null && floor.value !== null && start.value < floor.value,
)
const shortDay = (d: string) => formatShortDate(d, store.today)

async function confirm() {
  if (scope.value === null) return
  if (when.value === 'date') dateInput.value?.commit()
  const chosen = start.value
  if (chosen === null) {
    error.value = dayError.value ?? 'Type the day the new period starts.'
    return
  }
  if (rewriting.value && typed.value !== CONFIRM_TEXT) return
  saving.value = true
  error.value = null
  try {
    const made = await store.startPeriod(
      props.periodId,
      scope.value === 'all' ? null : props.budget.id,
      chosen,
      rewriting.value,
    )
    emit('done', made)
    visible.value = false
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    header="Start a new period"
    :draggable="false"
    :close-on-escape="closeOnEscape"
    class="w-[30rem] max-w-[calc(100vw-2rem)]"
  >
    <form class="flex flex-col gap-4" novalidate @submit.prevent="confirm">
      <fieldset class="flex flex-col gap-3">
        <legend class="mb-2 text-sm">It starts:</legend>
        <div class="flex items-center gap-2">
          <RadioButton
            v-model="when"
            input-id="period-start-now"
            name="period-start-when"
            value="now"
          />
          <label for="period-start-now">Now</label>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <RadioButton
            v-model="when"
            input-id="period-start-on-date"
            name="period-start-when"
            value="date"
          />
          <label for="period-start-on-date">On a date</label>
          <DateInput
            v-if="when === 'date'"
            ref="dateInput"
            v-model="day"
            v-model:open="calendarOpen"
            input-id="period-start-date"
            aria-label="The day the new period starts"
            required
            @error="dayError = $event"
          />
        </div>
      </fieldset>
      <fieldset class="flex flex-col gap-3">
        <legend class="mb-2 text-sm">For:</legend>
        <div class="flex items-start gap-2">
          <RadioButton
            v-model="scope"
            input-id="period-start-all"
            name="period-start-scope"
            value="all"
          />
          <div class="flex flex-col">
            <label for="period-start-all">{{ allLabel }}</label>
            <small class="text-gray-500 dark:text-gray-400">
              Every budget on {{ periodName }} starts a new period.
            </small>
          </div>
        </div>
        <div class="flex items-start gap-2">
          <RadioButton
            v-model="scope"
            input-id="period-start-one"
            name="period-start-scope"
            value="one"
          />
          <div class="flex flex-col">
            <label for="period-start-one">Only {{ budget.name }}</label>
            <small class="text-gray-500 dark:text-gray-400">
              The other budgets keep the period's own rule.
            </small>
          </div>
        </div>
      </fieldset>
      <div v-if="rewriting && floor" class="flex flex-col gap-2" data-rewrite>
        <Message severity="warn" :closable="false">
          {{ shortDay(start!) }} is before this period, which started on {{ shortDay(floor) }}: the
          periods before it have closed, and their verdicts would change.
        </Message>
        <label for="period-start-rewrite">Type rewrite history to start it anyway.</label>
        <InputText id="period-start-rewrite" v-model="typed" autocomplete="off" />
      </div>
      <Message v-if="error" severity="error" :closable="false">{{ error }}</Message>
      <div class="flex justify-end gap-2">
        <Button type="button" label="Cancel" severity="secondary" text @click="visible = false" />
        <Button
          type="submit"
          label="Start"
          :loading="saving"
          :disabled="scope === null || (rewriting && typed !== CONFIRM_TEXT)"
        />
      </div>
    </form>
  </Dialog>
</template>
