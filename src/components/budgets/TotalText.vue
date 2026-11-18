<script setup lang="ts">
import { computed } from 'vue'
import MoneyText from '@/components/MoneyText.vue'
import { DERIVED_CLASS } from '@/components/derived'
import type { Total } from '@/aggregation/types'
import { missingRateNote } from './gaugeModel'

/**
 * A budget total (design §11): exact in full, a converted one with ≈, a
 * bound with ≥ / ≤ and the currencies it lacks a rate for ("no KZT → EUR
 * rate", as on the Accounts page), never a smaller plain number (design §2).
 * No number at all says so. Through MoneyText, so Hide amounts holds.
 * `derived` names the source of a value worked out rather than counted (a
 * projected pile): it then looks derived, the source on hover. `withNote` false
 * leaves the missing-rate note out, for a caller that writes it once under
 * several amounts (the Budgets page row).
 */
const props = withDefaults(
  defineProps<{ total: Total; currency: string; derived?: string | null; withNote?: boolean }>(),
  { withNote: true },
)

const note = computed(() =>
  props.withNote ? missingRateNote(props.total.missing_rates, props.currency) : null,
)
</script>

<template>
  <span
    class="tabular-nums"
    :class="derived ? DERIVED_CLASS : undefined"
    :title="derived ?? undefined"
  >
    <MoneyText v-if="total.exact" :amount="total.exact" />
    <MoneyText
      v-else-if="total.value !== null"
      :amount="{ value: total.value, currency }"
      :prefix="total.relation"
    />
    <span v-else>no number</span>
    <template v-if="note">
      {{ ' ' }}<span class="text-xs text-gray-500 dark:text-gray-400">{{ note }}</span>
    </template>
  </span>
</template>
