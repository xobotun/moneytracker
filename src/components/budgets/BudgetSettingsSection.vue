<script setup lang="ts">
import { computed, ref, watch, type Ref } from 'vue'
import InputText from 'primevue/inputtext'
import Message from 'primevue/message'
import Select from 'primevue/select'
import { useLayoutStore } from '@/stores/layout'
import type { BudgetGaugeLook } from '@/stores/layout-types'
import { parseThresholds, thresholdsText } from './thresholdsText'

// Settings → Budgets (design §10.6): how gauges look, and where they turn
// amber. Per device, saved optimistically like the other visual settings: the
// new value shows at once and goes back, with the reason, when it cannot be
// saved.

const layout = useLayoutStore()

interface LookOption {
  name: string
  value: BudgetGaugeLook
}
const LIST_LOOKS: LookOption[] = [
  { name: 'Bars', value: 'bar' },
  { name: 'Dials', value: 'dial' },
]
const PAGE_LOOKS: LookOption[] = [
  { name: 'Dial', value: 'dial' },
  { name: 'Bar', value: 'bar' },
]

const listGaugeError = ref<string | null>(null)
const pageGaugeError = ref<string | null>(null)
const thresholdsSaveError = ref<string | null>(null)

/** Runs a save, keeping its failure in `error` (cleared by the next success). */
async function save(action: () => Promise<void>, error: Ref<string | null>): Promise<boolean> {
  try {
    await action()
    error.value = null
    return true
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e)
    error.value = `Could not save the setting (${reason}); it was changed back.`
    return false
  }
}

// Views of the store, not copies: a revert shows in the select by itself.
const listGauge = computed<BudgetGaugeLook>({
  get: () => layout.budgetListGauge,
  set: (value) => void save(() => layout.setBudgetListGauge(value), listGaugeError),
})
const pageGauge = computed<BudgetGaugeLook>({
  get: () => layout.budgetPageGauge,
  set: (value) => void save(() => layout.setBudgetPageGauge(value), pageGaugeError),
})

// The thresholds field holds what was typed until it is left; then it is
// read, saved, and shown as stored. A text that is not thresholds keeps the
// stored ones and says why.
const thresholds = ref(thresholdsText(layout.budgetThresholds))
const thresholdsError = ref<string | null>(null)
watch(
  () => layout.budgetThresholds,
  (value) => (thresholds.value = thresholdsText(value)),
)

async function onThresholdsChange() {
  const parsed = parseThresholds(thresholds.value)
  if (!Array.isArray(parsed)) {
    thresholdsError.value = parsed.error
    return
  }
  thresholdsError.value = null
  const saved = await save(() => layout.setBudgetThresholds(parsed), thresholdsSaveError)
  thresholds.value = thresholdsText(saved ? parsed : layout.budgetThresholds)
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="flex flex-col gap-1">
      <div class="flex flex-col gap-1 md:flex-row md:items-center md:justify-between">
        <label id="budget-list-gauge-label" for="budget-list-gauge">Gauges in lists</label>
        <Select
          v-model="listGauge"
          input-id="budget-list-gauge"
          aria-labelledby="budget-list-gauge-label"
          :options="LIST_LOOKS"
          option-label="name"
          option-value="value"
        />
      </div>
      <Message v-if="listGaugeError" severity="error" :closable="false" class="text-sm">
        {{ listGaugeError }}
      </Message>
    </div>
    <div class="flex flex-col gap-1">
      <div class="flex flex-col gap-1 md:flex-row md:items-center md:justify-between">
        <label id="budget-page-gauge-label" for="budget-page-gauge">Gauge on a budget's page</label>
        <Select
          v-model="pageGauge"
          input-id="budget-page-gauge"
          aria-labelledby="budget-page-gauge-label"
          :options="PAGE_LOOKS"
          option-label="name"
          option-value="value"
        />
      </div>
      <Message v-if="pageGaugeError" severity="error" :closable="false" class="text-sm">
        {{ pageGaugeError }}
      </Message>
    </div>
    <div class="flex flex-col gap-1">
      <div class="flex flex-col gap-1 md:flex-row md:items-center md:justify-between">
        <label for="budget-thresholds">Warning thresholds</label>
        <InputText
          id="budget-thresholds"
          v-model="thresholds"
          class="md:w-60"
          :invalid="thresholdsError !== null"
          :aria-describedby="thresholdsError ? 'budget-thresholds-error' : 'budget-thresholds-hint'"
          @change="onThresholdsChange"
        />
      </div>
      <small
        v-if="thresholdsError"
        id="budget-thresholds-error"
        class="text-red-600 md:text-right dark:text-red-400"
      >
        {{ thresholdsError }}
      </small>
      <small
        v-else
        id="budget-thresholds-hint"
        class="text-gray-500 md:text-right dark:text-gray-400"
      >
        Percentages of a budget's limit, smallest first. A gauge turns amber from the first one.
      </small>
      <Message v-if="thresholdsSaveError" severity="error" :closable="false" class="text-sm">
        {{ thresholdsSaveError }}
      </Message>
    </div>
  </div>
</template>
