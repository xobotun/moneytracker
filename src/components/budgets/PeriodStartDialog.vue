<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import Message from 'primevue/message'
import RadioButton from 'primevue/radiobutton'
import DateInput from '@/components/DateInput.vue'
import type { ShortId } from '@/db/shortId'
import type { Budget } from '@/budgets/types'
import { useBudgetsStore } from '@/stores/budgets'

/**
 * "Start a new period now / on a date…" (design §6.4): a manual start that
 * overrides the named period's own rule from that day on. It asks each time
 * whether the whole named period starts anew ("Calendar month: 3 budgets") or
 * only this budget, which then has its own start while the others keep the
 * period's rule. The store's refusal shows here, and the dialog stays open.
 */
const props = defineProps<{ budget: Budget; periodId: ShortId }>()
const visible = defineModel<boolean>('visible', { required: true })
const emit = defineEmits<{ done: [] }>()

const store = useBudgetsStore()
const when = ref<'now' | 'date'>('now')
const day = ref<string | null>(null)
const dayError = ref<string | null>(null)
const scope = ref<'all' | 'one' | null>(null)
const error = ref<string | null>(null)
const saving = ref(false)
/** How many budgets use the period, worked out once per opening (`budgetsUsing` is not cheap). */
const using = ref(0)
const dateInput = useTemplateRef<InstanceType<typeof DateInput>>('dateInput')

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
    error.value = null
    using.value = store.budgetsUsing(props.periodId).length
  },
  { immediate: true },
)

async function confirm() {
  if (scope.value === null) return
  if (when.value === 'date') dateInput.value?.commit()
  const start = when.value === 'now' ? store.today : day.value
  if (start === null) {
    error.value = dayError.value ?? 'Type the day the new period starts.'
    return
  }
  saving.value = true
  error.value = null
  try {
    await store.startPeriod(props.periodId, scope.value === 'all' ? null : props.budget.id, start)
    emit('done')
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
      <Message v-if="error" severity="error" :closable="false">{{ error }}</Message>
      <div class="flex justify-end gap-2">
        <Button type="button" label="Cancel" severity="secondary" text @click="visible = false" />
        <Button type="submit" label="Start" :loading="saving" :disabled="scope === null" />
      </div>
    </form>
  </Dialog>
</template>
