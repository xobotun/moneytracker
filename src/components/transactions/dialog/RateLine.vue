<script setup lang="ts">
import { computed } from 'vue'
import Button from 'primevue/button'
import { formatMoney } from '@/format/currency'
import type { ResolvedDraft } from '@/transactions/draft'
import { other } from '@/transactions/draftAmounts'
import { gapText, ownRateText } from './rateLine'

/**
 * A two-currency transaction's own rate, once both amounts are typed (UX8, §6.2): "423.28 AMD per
 * €" — the price per one of the account's currency (a transfer: To per one of From), as
 * `resolved.rate.own` is. In a new transaction its gap to the day's rate follows ("+1.6% over the
 * rate of 24 Oct"), with "Use the rate: 1.86 €", the second amount's reset (`reset`): the amount
 * it shows is the draft's `dayAmount`, what the reset brings back. The reset shows even without a
 * rate to show: a charge typed as 0 has none, and can still go back. An edit looks up no rate
 * (§5), so it shows the own rate only. Nothing while an amount is missing.
 */
const props = defineProps<{ resolved: ResolvedDraft }>()
const emit = defineEmits<{ reset: [] }>()

const line = computed(() => {
  const { rate, currency, priceSide } = props.resolved
  if (rate.own === null) return null
  const over = priceSide ?? 'to'
  const own = ownRateText(rate.own, currency[over], currency[other(over)])
  return rate.gapPercent === null || rate.source === null
    ? own
    : `${own} · ${gapText(rate.gapPercent, rate.source)}`
})

/**
 * "Use the rate", while the second amount is typed and the day's rate has an amount for it (a new
 * draft with the price typed): the dialog's one way back to a derived value by a Button (Pavel,
 * 2026-11-03).
 */
const useTheRate = computed(() => {
  const { amount, second, rate, currency } = props.resolved
  if (!amount[second].typed || rate.dayAmount === null) return null
  const label = `Use the rate: ${formatMoney(rate.dayAmount)}`
  // The shown label first, then what it sets.
  return { label, name: `${label} for the amount in ${currency[second]}` }
})
</script>

<template>
  <!-- The PC: one line; the phone: the text across the row and the Button under it, at the end. -->
  <div
    v-if="line || useTheRate"
    class="flex flex-wrap items-center gap-x-2 text-xs text-gray-600 dark:text-gray-300"
  >
    <span v-if="line" class="min-w-0 basis-full md:flex-1 md:basis-0">{{ line }}</span>
    <!-- py-1: a tap target 26 px tall; -my-1 keeps the line's height. -->
    <Button
      v-if="useTheRate"
      type="button"
      icon="pi pi-replay"
      :label="useTheRate.label"
      :aria-label="useTheRate.name"
      text
      size="small"
      severity="secondary"
      class="-my-1 ml-auto shrink-0 py-1! text-xs!"
      @click="emit('reset')"
    />
  </div>
</template>
