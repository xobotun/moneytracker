<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import Button from 'primevue/button'
import { DERIVED_CLASS } from '@/components/derived'
import MoneyText from '@/components/MoneyText.vue'
import { unparsedTextsAround } from '@/components/unparsedTexts'
import type { MoneyAmount } from '@/db/MoneyAmount'
import {
  resetAmount,
  typeAmount,
  type ResolvedDraft,
  type TransactionDraft,
} from '@/transactions/draft'
import AmountInput from './AmountInput.vue'
import RateLine from './RateLine.vue'
import { INPUT_IDS } from './inputIds'

/**
 * The second amount (UX7–8, §6.2), next to its account in both layouts: the account amount of an
 * expense or income, a transfer's To amount. With two currencies a new transaction derives it from
 * the price at the day's rate (`resolved.amount[resolved.second]`); typed, it is the bank's real
 * charge.
 *
 * `variant`: the phone's line shows an amount not typed as a dashed Button — "≈ 3,412.50 ₸" over
 * "rate of 1 Nov · tap to type", or "Amount in KZT" over "no rate · type it" — and a tap turns it
 * into the field, focused (as does `open()`, for a refused Save). Left while the amount is still
 * derived (not typed, or cleared), the field is the Button again, red while a refused Save
 * points at it; typed, or holding text that does not parse, it stays a field. The
 * PC's field is always the input: faint while derived with the rate as its title, empty with "no
 * rate · type it" without one. It renders two siblings for the account row, a flex row that wraps:
 * the amount, beside the account, and the rate line, on a line of its own under both, once both
 * amounts are typed; its "Use the rate" is the reset, and the phone's dashed
 * Button comes back with it.
 *
 * Edits go up as draft changes (`change`); the field reports text not committed (`pending`), the
 * dialog keeps text that does not parse (`AmountInput`), and `commit()` commits it. `invalid` and
 * `reason`: a refused Save's mark. The derived amount shows in full under Hide amounts, as the
 * fields' amounts do.
 */
const props = defineProps<{
  variant: 'line' | 'field'
  resolved: ResolvedDraft
  invalid?: boolean
  reason?: string | null
}>()
const emit = defineEmits<{
  change: [edit: (d: TransactionDraft) => TransactionDraft]
  pending: [pending: boolean]
}>()

const side = computed(() => props.resolved.second)
const shown = computed(() => props.resolved.amount[side.value])
const name = computed(() => `Amount in ${props.resolved.currency[side.value]}`)

/** The day's rate that fills the amount in ("rate of 1 Nov"); null: there is none. */
const rateName = computed(() => props.resolved.rate.source)
/** The Button's second line. */
const note = computed(() =>
  rateName.value === null ? 'no rate · type it' : `${rateName.value} · tap to type`,
)
/** The PC's title while the field is empty and no rate can fill it. */
const hint = computed(() =>
  !shown.value.typed && shown.value.value === null && rateName.value === null
    ? 'no rate · type it'
    : null,
)

// --- the phone's Button ------------------------------------------------------------------------

/**
 * The Button has turned into the field: tapped, or the amount typed. It comes back as the field
 * when the dialog kept its text that does not parse (a layout swap, another account's row).
 */
const opened = ref(unparsedTextsAround().has(INPUT_IDS.secondAmount))
watch(
  () => shown.value.typed,
  (typed) => {
    if (typed) opened.value = true
  },
  { immediate: true },
)
const asButton = computed(() => props.variant === 'line' && !opened.value)
/** The field holds text that does not parse: it stays, to say why. */
const unparsed = ref(false)

function onError(reason: string | null): void {
  unparsed.value = reason !== null
}

/**
 * Left while the amount is still derived (not typed, or cleared), the field is the dashed Button
 * again: on a phone only the Button says where the amount comes from. After the field's own
 * commit on blur, which may have typed it.
 */
async function onLeave(): Promise<void> {
  await nextTick()
  if (props.variant === 'line' && !shown.value.typed && !unparsed.value) opened.value = false
}

const button = ref<{ $el: HTMLElement } | null>(null)
const input = ref<{ commit(): void } | null>(null)

/** Turns the Button into the field (on the PC it is one). */
async function open(): Promise<void> {
  opened.value = true
  await nextTick()
}

async function tap(): Promise<void> {
  await open()
  document.getElementById(INPUT_IDS.secondAmount)?.focus()
}

// --- edits ---------------------------------------------------------------------------------------

function type(amount: MoneyAmount | null): void {
  const at = side.value
  emit('change', (d) => typeAmount(d, at, amount))
}

/** "Use the rate": the derived amount comes back, and the focus stays on the amount. */
async function useTheRate(): Promise<void> {
  const at = side.value
  opened.value = false
  emit('change', (d) => resetAmount(d, at))
  await nextTick()
  if (asButton.value) button.value?.$el.focus()
  else document.getElementById(INPUT_IDS.secondAmount)?.focus()
}

function commit(): void {
  input.value?.commit()
}

defineExpose({ commit, open })
</script>

<template>
  <Button
    v-if="asButton"
    ref="button"
    type="button"
    outlined
    severity="secondary"
    data-amount-button
    :aria-invalid="invalid ? 'true' : undefined"
    :class="[
      'shrink-0 flex-col! items-end! gap-0! border-dashed! px-2! py-1! text-right',
      invalid && 'border-red-500! dark:border-red-400!',
    ]"
    @click="tap"
  >
    <span class="text-base tabular-nums">
      <template v-if="shown.value">
        <span class="sr-only">{{ name }}: </span>
        <MoneyText :class="DERIVED_CLASS" :amount="shown.value" prefix="≈" :revealed="true" />
      </template>
      <template v-else>{{ name }}</template>
    </span>
    <span class="text-[11px] text-gray-500 dark:text-gray-400">{{ note }}</span>
  </Button>
  <AmountInput
    v-else
    ref="input"
    :class="['shrink-0', variant === 'field' ? 'w-40' : 'w-36']"
    :input-id="INPUT_IDS.secondAmount"
    :aria-label="name"
    :model-value="shown.value"
    :currency="resolved.currency[side]"
    sign=""
    :source="shown.source"
    :hint="hint"
    :invalid="invalid"
    :reason="reason"
    @update:model-value="type"
    @error="onError"
    @pending="emit('pending', $event)"
    @focusout="onLeave"
  />
  <RateLine class="basis-full" :resolved="resolved" @reset="useTheRate" />
</template>
