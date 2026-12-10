<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Message from 'primevue/message'
import RadioButton from 'primevue/radiobutton'
import DateInput from '@/components/DateInput.vue'
import { DERIVED_CLASS } from '@/components/derived'
import FormRefusal from '@/components/FormRefusal.vue'
import MoneyText from '@/components/MoneyText.vue'
import { INVALID_RING, STICKY_FOOTER, revealRefusal } from '@/components/refusedSave'
import { daysBetween } from '@/budgets/periods'
import type { ShortId } from '@/db/shortId'
import type { BudgetImpact } from '@/budgets/tagHistory'
import type { Budget, PeriodRange, PeriodStart, StartRuns } from '@/budgets/types'
import { formatShortDate } from '@/format/date'
import { useBudgetsStore } from '@/stores/budgets'
import { useCloseOnEscape } from './closeOnEscape'
import PastChangesList from './PastChangesList.vue'
import { periodLabel } from './periodLabel'

/**
 * "Start a new period now / on a date…" (design §6.4): a manual start that
 * overrides the named period's own rule from that day on. It asks each time
 * whether the whole named period starts anew ("Calendar month: 3 budgets") or
 * only this budget, which then has its own start while the others keep the
 * period's rule. A day before the period holding today would re-cut periods
 * that have closed, so it asks for "rewrite history" typed first (final
 * review P2). So does a day inside it that would change a closed period of
 * another budget (BUDGET-05.9: one whose own start made a period the new
 * start cuts, or one a closed piece carries its leftover into), listing those
 * periods (the store's `pastChangeOf`). It also asks how long the new period runs (to the end of the
 * period it cuts, or one full period), and before Start lists the periods
 * and limits the choices make (the store's `previewStart`, nothing computed
 * here). A day no period of the budget holds (a journey outside its dates)
 * has nothing to start anew: the dialog says so as soon as the day is
 * chosen, and Start stays refused. `periodId` is the period the budget is on
 * today; a one-off period is never restarted (the budget's page does not
 * offer this dialog there, and the store refuses it). The store's refusal
 * shows here, and the dialog stays open; `done` hands the start over for
 * Undo.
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
const runs = ref<StartRuns>('to_period_end')
/** The reason Start was refused (the store's, or no day typed) and the field to look at, if any. */
const refusal = ref<{ reason: string; inputId: string | null } | null>(null)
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
    refusal.value = null
    runs.value = 'to_period_end'
    calendarOpen.value = false
    using.value = store.budgetsUsing(props.periodId).length
  },
  { immediate: true },
)

/** The day the new period starts, as chosen so far. */
const start = computed(() => (when.value === 'now' ? store.today : day.value))
/** Why no start can be made on the day chosen: no period of the budget holds it. */
const noPeriod = computed(() => {
  const d = start.value
  if (d === null || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return null
  return store.periodsOf(props.budget.id, d, d).length > 0
    ? null
    : `No period of this budget holds ${shortDay(d)}.`
})
/** The first day that changes no closed period: the start of the period holding today. */
const floor = computed(() =>
  scope.value === null
    ? null
    : store.periodStartFloor(props.periodId, scope.value === 'all' ? null : props.budget.id),
)
/** A start before the period holding today: it asks for "rewrite history" first. */
const rewriting = computed(
  () =>
    noPeriod.value === null &&
    start.value !== null &&
    floor.value !== null &&
    start.value < floor.value,
)
/** The closed periods the start would change (BUDGET-05.9); none until the scope and a day are chosen. */
const impact = computed<BudgetImpact[]>(() => {
  const d = start.value
  if (!visible.value || scope.value === null || d === null || noPeriod.value !== null) return []
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return []
  try {
    return store.pastChangeOf({
      kind: 'restart',
      period_id: props.periodId,
      budget_id: scope.value === 'all' ? null : props.budget.id,
      date: d,
      runs: runs.value,
    })
  } catch {
    return []
  }
})
/** Start waits for "rewrite history": a day before the floor, or one that changes closed periods. */
const asking = computed(() => rewriting.value || impact.value.length > 0)
/** The periods the start would make, for a choice of how long it runs. */
const piecesFor = (choice: StartRuns) =>
  start.value === null || !/^\d{4}-\d{2}-\d{2}$/.test(start.value)
    ? []
    : store.previewStart(
        props.budget.id,
        props.periodId,
        scope.value === 'one' ? 'budget' : 'all',
        start.value,
        choice,
      )
/** Where the new period would end under a choice; null when open-ended or unknown. */
const endOf = (choice: StartRuns) =>
  piecesFor(choice).find((p) => p.period.start === start.value)?.period.end ?? null
const toEndLabel = computed(() => {
  const end = endOf('to_period_end')
  return `Until this period would have ended${end === null ? '' : ` (${shortDay(end)})`}`
})
const onePeriodLabel = computed(() => {
  const end = endOf('one_period')
  return `One full period${end === null ? '' : ` (until ${shortDay(end)})`}`
})
/** What Start would make, one line per period; nothing until the scope is chosen. */
const preview = computed(() => (scope.value === null ? [] : piecesFor(runs.value)))
const label = (period: PeriodRange) => periodLabel(period, store.today)
const proratedSource = (period: PeriodRange) =>
  period.end === null || period.full_days === null
    ? undefined
    : `Prorated: ${daysBetween(period.start, period.end)} of ${period.full_days} days`
const shortDay = (d: string) => formatShortDate(d, store.today)

async function confirm() {
  if (scope.value === null) return
  if (when.value === 'date') dateInput.value?.commit()
  const chosen = start.value
  if (chosen === null) {
    refusal.value = {
      reason: dayError.value ?? 'Type the day the new period starts.',
      inputId: 'period-start-date',
    }
    await revealRefusal('period-start-date')
    return
  }
  if (noPeriod.value !== null || (asking.value && typed.value !== CONFIRM_TEXT)) return
  saving.value = true
  refusal.value = null
  try {
    const made = await store.startPeriod(
      props.periodId,
      scope.value === 'all' ? null : props.budget.id,
      chosen,
      rewriting.value,
      runs.value,
    )
    emit('done', made)
    visible.value = false
  } catch (e) {
    refusal.value = { reason: e instanceof Error ? e.message : String(e), inputId: null }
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
      <fieldset
        class="flex flex-col gap-3"
        :class="noPeriod !== null && when === 'now' ? INVALID_RING : undefined"
        :aria-invalid="noPeriod !== null && when === 'now' ? 'true' : undefined"
      >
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
            :invalid="noPeriod !== null"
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
      <fieldset class="flex flex-col gap-3" data-runs>
        <legend class="mb-2 text-sm">How long it runs:</legend>
        <div class="flex items-center gap-2">
          <RadioButton
            v-model="runs"
            input-id="period-start-runs-to-period-end"
            name="period-start-runs"
            value="to_period_end"
          />
          <label for="period-start-runs-to-period-end">{{ toEndLabel }}</label>
        </div>
        <div class="flex items-center gap-2">
          <RadioButton
            v-model="runs"
            input-id="period-start-runs-one-period"
            name="period-start-runs"
            value="one_period"
          />
          <label for="period-start-runs-one-period">{{ onePeriodLabel }}</label>
        </div>
      </fieldset>
      <div v-if="preview.length > 0" class="flex flex-col gap-1" data-previews>
        <p class="text-sm">It makes:</p>
        <ul class="flex flex-col gap-1 text-sm">
          <li
            v-for="piece in preview"
            :key="piece.period.start"
            class="flex flex-wrap gap-x-1"
            data-preview
          >
            {{ label(piece.period) }}:
            <span
              v-if="piece.limit"
              class="tabular-nums"
              :class="piece.prorated ? DERIVED_CLASS : undefined"
              :title="piece.prorated ? proratedSource(piece.period) : undefined"
              ><MoneyText :amount="piece.limit"
            /></span>
            <template v-else>no limit</template>
          </li>
        </ul>
      </div>
      <div v-if="asking" class="flex flex-col gap-2" data-rewrite>
        <Message v-if="rewriting && floor" severity="warn" :closable="false">
          {{ shortDay(start!) }} is before this period, which started on {{ shortDay(floor) }}: the
          periods before it have closed, and their verdicts would change.
        </Message>
        <template v-if="impact.length > 0">
          <p class="text-sm">This changes what these budgets counted in periods that have ended:</p>
          <PastChangesList :impacts="impact" />
        </template>
        <label for="period-start-rewrite">Type rewrite history to start it anyway.</label>
        <InputText id="period-start-rewrite" v-model="typed" autocomplete="off" />
      </div>
      <div data-form-footer :class="STICKY_FOOTER">
        <div class="flex flex-wrap items-center justify-end gap-2">
          <FormRefusal :text="noPeriod ?? refusal?.reason ?? null" />
          <Button type="button" label="Cancel" severity="secondary" text @click="visible = false" />
          <Button
            type="submit"
            label="Start"
            :loading="saving"
            :disabled="scope === null || noPeriod !== null || (asking && typed !== CONFIRM_TEXT)"
          />
        </div>
      </div>
    </form>
  </Dialog>
</template>
