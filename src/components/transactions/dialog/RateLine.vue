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
 * it shows is the draft's `dayAmount`, what the reset brings back. An edit looks up no rate (§5),
 * so it shows the own rate only. Nothing while an amount is missing.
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

/** What "Use the rate" brings back, while the typed second amount can go back to it. */
const dayAmount = computed(() => {
  const { amount, second, rate } = props.resolved
  return amount[second].resettable ? rate.dayAmount : null
})
</script>

<template>
  <!-- The PC: one line; the phone: the text across the row and the Button under it, at the end. -->
  <div
    v-if="line"
    class="flex flex-wrap items-center gap-x-2 text-xs text-gray-600 dark:text-gray-300"
  >
    <span class="min-w-0 basis-full md:flex-1 md:basis-0">{{ line }}</span>
    <Button
      v-if="dayAmount"
      type="button"
      icon="pi pi-replay"
      :label="`Use the rate: ${formatMoney(dayAmount)}`"
      text
      size="small"
      severity="secondary"
      class="-my-1 ml-auto shrink-0 py-0.5! text-xs!"
      @click="emit('reset')"
    />
  </div>
</template>
