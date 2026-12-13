<script setup lang="ts">
import { computed } from 'vue'
import Button from 'primevue/button'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { Converted, Relation } from '@/money/totals'
import { boundLead, boundedParts } from '@/format/bound'
import { formatApprox, formatMoney, roundsToZero } from '@/format/currency'
import { useLayoutStore } from '@/stores/layout'

/**
 * A read-only amount — every one the app shows goes through here. An exact
 * amount (a MoneyAmount) shows in full (formatMoney), a converted one rounded
 * (formatApprox), each in the unit that fits its size (1.2 mBTC, 100 sat).
 *
 * With "Hide amounts" on (a device setting, see the layout store) it shows a
 * placeholder button instead, and neither the value nor its sign reaches the
 * DOM. Pressing it reveals this amount until the component goes away (the
 * page is left, the dialog closed). `v-model:revealed` lets several amounts
 * reveal together, like a balance and its ≈ base-currency amount.
 *
 * With a `prefix` (the relation of a partly-known or approximate amount), `plus` or `keepSign`
 * the sign and the relation are placed together, by the bound style device setting (see
 * src/format/bound.ts): "≥ −10.00€", "≤ −10.00€" or "−≥10.00€" (no space after a sign that comes
 * first; a lone relation keeps it: "≈ 23.40€"). The digits are the magnitude then.
 * Hidden, the sign stays only with `keepSign`, and so does a ≥ or ≤ (its direction follows the sign
 * of the amount or of what is missing); without `keepSign` only a ≈, which never flips, stays.
 *
 * Fields where the user types an amount do not use it.
 */
const props = defineProps<{
  amount: MoneyAmount | Converted
  /** The relation of the true value to this amount, shown hidden or not: '≈', '≥', '≤'. */
  prefix?: Relation
  /** A positive amount shows "+". */
  plus?: boolean
  /** The sign stays visible under Hide amounts (a day header's); otherwise it hides with the value. */
  keepSign?: boolean
  /** Red when negative (only while shown: the colour would give the sign away). */
  signed?: boolean
}>()
// Local state unless the parent binds it.
const revealed = defineModel<boolean>('revealed', { default: false })

const layout = useLayoutStore()
const hidden = computed(() => layout.hideAmounts && !revealed.value)
const placed = computed(() => Boolean(props.prefix || props.plus || props.keepSign))
const parts = computed(() =>
  boundedParts(
    props.amount.value,
    props.prefix,
    props.plus ?? false,
    layout.boundStyle,
    'scale' in props.amount ? undefined : props.amount.currency,
  ),
)
/** The digits: in full for an exact amount, rounded for a converted one; the magnitude once the sign is placed. */
const text = computed(() => {
  const amount = placed.value
    ? { ...props.amount, value: Math.abs(props.amount.value) }
    : props.amount
  return 'scale' in amount ? formatMoney(amount) : formatApprox(amount)
})
/** What stands before the digits, hidden or shown. */
const lead = computed(() => {
  const showSign = !hidden.value || (props.keepSign ?? false)
  // A hidden amount without its sign must not give it away through a flipped ≥ / ≤ either.
  const symbol = showSign || parts.value.symbol === '≈' ? parts.value.symbol : undefined
  return boundLead({ ...parts.value, symbol }, showSign)
})
/** Negative as shown: a converted amount that rounds to zero reads without a minus, so it is not red (RATES-02.13). */
const negative = computed(
  () => props.amount.value < 0 && ('scale' in props.amount || !roundsToZero(props.amount)),
)
const red = computed(() => (props.signed && negative.value ? 'text-red-600 dark:text-red-400' : undefined))
</script>

<template>
  <span v-if="hidden">
    {{ placed ? lead : ''
    }}<Button
      type="button"
      label="•••"
      severity="secondary"
      text
      size="small"
      aria-label="Amount hidden, show it"
      class="-my-0.5 px-1.5! py-0! align-baseline! text-[length:inherit]!"
      @click="revealed = true"
    />
  </span>
  <span v-else :class="red">{{ placed ? `${lead}${text}` : text }}</span>
</template>
