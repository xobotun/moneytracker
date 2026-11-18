<script setup lang="ts">
import { computed } from 'vue'
import MoneyText from '@/components/MoneyText.vue'
import { DERIVED_CLASS } from '@/components/derived'
import { missingRateNote } from './gaugeModel'

/**
 * An amount allotted (design §11; the name says "available", the ledger's word), what an envelope holds, or several
 * added together: exact in full, or ≈ with the currencies it lacks a rate
 * for ("no KZT → EUR rate") when a pile, a carry or a move feeding it could
 * not be converted (`missing`: a view's `available_missing_rates`), never a
 * plain number that is off (design §2). Its own period's totals lacking a
 * rate do not make it approximate: they show their own ≈ (TotalText).
 * `derived` names the source of a value worked out rather than counted (a
 * prorated limit, a projection): it then looks derived, the source on hover.
 * `withNote` false leaves the note out, while the ≈ stays, for a caller that
 * writes it once under several amounts (the Budgets page row).
 * Through MoneyText, so Hide amounts holds.
 */
const props = withDefaults(
  defineProps<{
    value: number
    currency: string
    missing: readonly string[]
    derived?: string | null
    withNote?: boolean
  }>(),
  { withNote: true },
)

const approx = computed(() => props.missing.length > 0)
const note = computed(() =>
  props.withNote ? missingRateNote(props.missing, props.currency) : null,
)
</script>

<template>
  <span
    class="tabular-nums"
    :class="derived ? DERIVED_CLASS : undefined"
    :title="derived ?? undefined"
  >
    <MoneyText :amount="{ value, currency }" :prefix="approx ? '≈' : undefined" />
    <template v-if="note">
      {{ ' ' }}<span class="text-xs text-gray-500 dark:text-gray-400">{{ note }}</span>
    </template>
  </span>
</template>
