<script setup lang="ts">
import { computed } from 'vue'
import type { BudgetPeriodView } from '@/budgets/engine'
import { useLayoutStore } from '@/stores/layout'
import type { BudgetGaugeLook } from '@/stores/layout-types'
import BudgetBar from './BudgetBar.vue'
import BudgetDial from './BudgetDial.vue'
import { gaugeLabel, gaugeModel } from './gaugeModel'

/**
 * A budget period's gauge (design §10.1, §10.2), as a bar or a dial (the
 * device's Settings → Budgets picks which, per place), turning amber from the
 * device's first warning threshold. One image for assistive tech: its label
 * names the fullness and the verdict, and the amounts only while they are
 * shown (Hide amounts).
 */
const props = withDefaults(
  defineProps<{
    view: BudgetPeriodView
    look: BudgetGaugeLook
    today: string
    size?: 'row' | 'page'
  }>(),
  { size: 'row' },
)

const layout = useLayoutStore()
const model = computed(() => gaugeModel(props.view, props.today, layout.budgetThresholds))
const label = computed(() => gaugeLabel(props.view, model.value, !layout.hideAmounts))
</script>

<template>
  <div role="img" :aria-label="label" :data-tone="model.tone" :data-kind="model.kind">
    <BudgetDial v-if="look === 'dial'" :model="model" :size="size" />
    <BudgetBar v-else :model="model" :size="size" />
  </div>
</template>
