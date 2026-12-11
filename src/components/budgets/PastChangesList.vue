<script setup lang="ts">
import { computed } from 'vue'
import MoneyText from '@/components/MoneyText.vue'
import type { BudgetImpact } from '@/budgets/tagHistory'
import { useToday } from '@/composables/useToday'
import { useBudgetsStore } from '@/stores/budgets'
import TotalText from './TotalText.vue'
import { periodLabel } from './periodLabel'

/**
 * The closed periods a change would alter (design §7.2, BUDGET-05.9): per
 * budget, the newest one, before → after, and how many earlier ones change
 * too. A period whose total stays while what is left changes (an earlier
 * period carries more or less into it) shows that instead, "left" before →
 * after. A closed period an edit makes part of the running one names that
 * period and what it counts so far. The one list the Tags page's history question, the income flag and
 * the budgets' "rewrite history" questions show. Amounts through MoneyText,
 * so Hide amounts holds.
 */
const props = defineProps<{ impacts: readonly BudgetImpact[] }>()

const budgets = useBudgetsStore()
const { today } = useToday()

const rows = computed(() =>
  props.impacts.flatMap((impact) => {
    const [newest, ...earlier] = impact.periods
    if (newest === undefined) return []
    return [
      {
        id: impact.budget_id,
        name: budgets.budgets.find((b) => b.id === impact.budget_id)?.name ?? '',
        change: newest,
        earlier: earlier.length,
      },
    ]
  }),
)
</script>

<template>
  <ul class="flex flex-col gap-1 text-sm" aria-label="Budgets whose past changes">
    <li v-for="row in rows" :key="row.id" data-budget>
      <span class="font-medium">{{ row.name }}</span
      >: {{ periodLabel(row.change.period, today) }}:
      <template v-if="row.change.result">
        left
        <MoneyText
          :amount="{ value: row.change.result.before, currency: row.change.currency }"
          plus
          signed
        />
        →
        <MoneyText
          :amount="{ value: row.change.result.after, currency: row.change.currency }"
          plus
          signed
        />
      </template>
      <template v-else-if="row.change.open">
        <TotalText :total="row.change.before" :currency="row.change.currency" />
        → now part of the running period {{ periodLabel(row.change.open, today) }}:
        <TotalText :total="row.change.after" :currency="row.change.currency" />
        so far
      </template>
      <template v-else>
        <TotalText :total="row.change.before" :currency="row.change.currency" />
        →
        <TotalText :total="row.change.after" :currency="row.change.currency" />
      </template>
      <template v-if="row.earlier > 0"
        >, and {{ row.earlier }} earlier period{{ row.earlier === 1 ? '' : 's' }}</template
      >
    </li>
  </ul>
</template>
