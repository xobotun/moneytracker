<script setup lang="ts">
import { computed } from 'vue'
import type { BudgetPeriodView } from '@/budgets/engine'
import MoneyText from '@/components/MoneyText.vue'
import { useLayoutStore } from '@/stores/layout'
import AvailableText from './AvailableText.vue'
import { missingRateNote } from './gaugeModel'
import TotalText from './TotalText.vue'
import { verdictParts, type VerdictMode } from './verdictText'

/**
 * A budget period's verdict on its page (design §11), "Available 120.00€" /
 * "Overspent 241.96€" in the gauge's tone, with the line under it that says what
 * it is worked out from: "<by the end> of <allotted>". The page places it: over
 * the middle of the dial, or above the numbers beside a bar. It lives outside
 * BudgetGauge, whose role=img would hide it from a screen reader, and which a
 * Budgets page row draws as well; the amounts go through MoneyText, so Hide
 * amounts holds. A missing-rate note shows once, under both amounts.
 */
const props = defineProps<{
  view: BudgetPeriodView
  today: string
  compact?: boolean
  /** `history` words a closed period's result ("over by …"); default `page`. */
  mode?: VerdictMode
}>()

const layout = useLayoutStore()
const verdict = computed(() =>
  verdictParts(props.view, props.today, layout.budgetThresholds, props.mode ?? 'page'),
)
/** A relation keeps to its amount: "≈ 195.20€" never breaks after the "≈". */
const glued = (words: string) => words.replace(/([≈≥≤]) $/, '$1\u00a0')
const note = computed(() =>
  missingRateNote(
    [
      ...new Set([...props.view.by_end.missing_rates, ...props.view.available_missing_rates]),
    ].sort(),
    props.view.settings.currency,
  ),
)
</script>

<template>
  <div
    data-verdict-block
    class="flex flex-col"
    :class="compact ? 'items-center text-center text-balance' : undefined"
  >
    <span
      data-verdict
      class="font-medium tabular-nums"
      :class="[verdict.toneClass, compact ? 'text-sm leading-tight' : 'text-lg']"
    >
      <template v-for="(part, i) in verdict.parts" :key="i">
        <template v-if="typeof part === 'string'">{{ glued(part) }}</template>
        <MoneyText v-else :amount="part" />
      </template>
    </span>
    <span
      v-if="view.by_end.value !== null"
      data-verdict-of
      class="text-gray-500 dark:text-gray-400"
      :class="compact ? 'mt-0.5 text-xs leading-tight' : 'text-sm'"
    >
      <TotalText :total="view.by_end" :currency="view.settings.currency" :with-note="false" />
      of
      <AvailableText
        :value="view.ledger.available"
        :currency="view.settings.currency"
        :missing="view.available_missing_rates"
        :with-note="false"
      />
    </span>
    <span
      v-if="note"
      data-verdict-note
      class="text-xs text-gray-500 dark:text-gray-400"
      :class="compact ? 'leading-tight' : undefined"
    >
      {{ note }}
    </span>
  </div>
</template>
