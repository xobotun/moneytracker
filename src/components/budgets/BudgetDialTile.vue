<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { useBudgetsStore } from '@/stores/budgets'
import { useLayoutStore } from '@/stores/layout'
import BudgetGauge from './BudgetGauge.vue'
import NoteParts from './NoteParts.vue'
import { GAUGE_COLOURS } from './gaugeModel'
import { toneText } from './calendarModel'
import { budgetRoute, noPeriodText, type PageRow } from './budgetsPage'
import { verdictParts } from './verdictText'

/**
 * A budget as a dial on the Budgets page (Dials mode, and below the calendar for a budget
 * with no period): the gauge drawn as a dial (an envelope's too: a bare track), its name,
 * and its verdict in a few words ("120.00€ left", "holds 1,000.00€") in the gauge's tone.
 * With no period on the date shown it says why instead, as the List's row does. It opens
 * the budget's page on that date.
 */
const props = defineProps<{ row: PageRow; today: string; dateQuery: string | null }>()

const store = useBudgetsStore()
const layout = useLayoutStore()

const budget = computed(() => props.row.budget)
const shown = computed(() => props.row.view?.shown ?? null)
const verdict = computed(() =>
  shown.value === null
    ? null
    : verdictParts(shown.value, props.today, layout.budgetThresholds, 'side'),
)
/** Over a cap the words are the gauge's red; otherwise the tone's readable shade (4.5:1), not the bar's colour. */
const verdictClass = computed(() =>
  verdict.value === null
    ? ''
    : verdict.value.toneClass === GAUGE_COLOURS.overSpent
      ? verdict.value.toneClass
      : toneText(verdict.value.tone),
)
const noPeriod = computed(() =>
  noPeriodText(store.versionsOf(budget.value.id), props.dateQuery ?? props.today, props.today),
)
</script>

<template>
  <RouterLink
    :to="budgetRoute(budget.id, dateQuery)"
    data-budget-tile
    :data-budget-id="budget.id"
    class="flex min-w-0 flex-col items-center gap-1 rounded-lg border border-gray-200 bg-(--p-card-background) p-2 text-center transition-colors hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-(--p-primary-color) dark:border-gray-700 dark:hover:bg-gray-800"
  >
    <BudgetGauge v-if="shown" :view="shown" look="dial" :today="today" />
    <span v-else class="size-12" aria-hidden="true" />
    <span
      data-budget-name
      class="w-full truncate text-sm font-medium"
      :title="budget.name"
    >
      {{ budget.name }}
    </span>
    <span
      v-if="verdict"
      data-verdict
      class="w-full text-xs tabular-nums"
      :class="verdictClass"
    >
      <NoteParts :parts="verdict.parts" />
    </span>
    <span v-else data-verdict class="w-full text-xs text-gray-500 dark:text-gray-400">
      {{ noPeriod }}
    </span>
  </RouterLink>
</template>
