<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import { DERIVED_CLASS } from '@/components/derived'
import { useUnparsedText } from '@/components/unparsedTexts'
import type { MoneyAmount } from '@/db/MoneyAmount'
import { displayAmount } from '@/money/split'
import { useLayoutStore } from '@/stores/layout'
import { sameAmount } from '@/transactions/draftAmounts'
import { amountInputText, parseAmountInput } from '@/transactions/entryInput'

/**
 * An amount, typed with "." or "," as the decimal point (§6.2). The text is committed on blur and
 * on Enter, not on every keystroke, so "Undo last edit" takes back a whole amount; `commit()`
 * does it at once (Save). The model is null while the text is empty or does not parse. Text that
 * does not parse stays as typed, says why under the field and reports it (`error`); a model value
 * that arrives meanwhile (a rate filling a derived amount) does not rewrite it, nor one that
 * arrives while the text is being typed (`pending`: typed, not committed yet). The form keeps
 * such text by `inputId` (`useUnparsedText`): a field that comes back with that id (a layout swap,
 * another account's row) shows it again and reports its reason again. A `source` marks
 * the value as derived: faint, with the source as its title; `resettable` adds a Button that
 * brings the derived value back (`reset`). `reason`: why Save is refused here (the amount is
 * missing), said under the field like a parse error, which comes first. A `placeholder` is
 * written smaller than the digits, to fit a narrow field ("Amount in KZT"); `hint` is the title
 * while nothing is derived. `compact`: a cell of the split's table (body-sized digits,
 * right-aligned, a fixed width, an icon-only reset). `round`: the model shows at its currency's
 * decimals (a split part saved or derived at a finer scale), display-only: typed text is weighed
 * against the model itself, so "33,33" over a saved 33.333334 is typed. `describedby`: the id of
 * what else describes the input (a split's gap line). The keyboard follows the per-device setting.
 */
const model = defineModel<MoneyAmount | null>({ required: true })
const props = defineProps<{
  currency: string
  /** A faint − or + before the amount, from the kind (UX3); none for a transfer. */
  sign: '−' | '+' | ''
  /** What the value is derived from; set while it is derived. */
  source?: string | null
  /** The title while nothing is derived: why the field is empty ("no rate · type it"). */
  hint?: string | null
  placeholder?: string
  resettable?: boolean
  /** The largest text on screen (the phone's amount). */
  big?: boolean
  /** A split part's amount: a table cell. */
  compact?: boolean
  /** Shows the model at its currency's decimals. */
  round?: boolean
  inputId: string
  invalid?: boolean
  /** Why Save is refused at this field, once pressed; null when it is not. */
  reason?: string | null
  /** Names the input when no label points at it. */
  ariaLabel?: string
  /** The id of what else describes the input, after its own reason. */
  describedby?: string
  /** What the amount is, for the reset Button: "Reset the <targetName>". */
  targetName?: string
}>()
const emit = defineEmits<{
  error: [reason: string | null]
  pending: [pending: boolean]
  reset: []
}>()

const layout = useLayoutStore()
const inputmode = computed(() => (layout.amountKeyboard === 'full' ? 'text' : 'decimal'))

/** The model as the text shows it: at its currency's decimals while `round`. */
const shownOf = (amount: MoneyAmount | null) =>
  amount !== null && props.round ? displayAmount(amount) : amount
const textOf = (amount: MoneyAmount | null) => {
  const shown = shownOf(amount)
  return shown === null ? '' : amountInputText(shown)
}
const unparsed = useUnparsedText(() => props.inputId)
const text = ref(unparsed.kept?.text ?? textOf(model.value))
/** The text as last committed or shown: typing past it is pending. */
const settled = ref(text.value)
const pending = computed(() => text.value !== settled.value)
const error = ref<string | null>(null)
/** What is said under the field: its own parse error first, else why Save is refused here. */
const said = computed(() => error.value ?? props.reason ?? null)
const describedBy = computed(
  () =>
    [said.value && `${props.inputId}-error`, props.describedby].filter(Boolean).join(' ') ||
    undefined,
)
/** The digits' size and alignment. */
const sizeClass = computed(() => {
  if (props.compact) return 'text-base! text-right'
  return props.big ? 'text-4xl! font-medium' : 'text-xl! placeholder:text-base'
})

watch(pending, (now) => emit('pending', now))

function setError(next: string | null): void {
  if (next === null) unparsed.release()
  else unparsed.hold(text.value, next)
  if (next === error.value) return
  error.value = next
  emit('error', next)
}
// Back with the text it held (a layout swap, another row): it says why again.
if (unparsed.kept) setError(unparsed.kept.error)

/** Whether the text already says `amount` as shown ("12,5" for 12.5 stays as typed). */
function textSays(amount: MoneyAmount | null): boolean {
  const parsed = parseAmountInput(text.value, props.currency)
  const shown = shownOf(amount)
  if ('empty' in parsed) return shown === null
  if ('error' in parsed || shown === null) return false
  return parsed.amount.value === shown.value && parsed.amount.scale === shown.scale
}

watch([model, () => props.round], ([next]) => {
  if (pending.value || error.value !== null || textSays(next)) return
  text.value = settled.value = textOf(next)
})

function commit(): void {
  if (!pending.value) return
  settled.value = text.value
  const parsed = parseAmountInput(text.value, props.currency)
  setError('error' in parsed ? parsed.error : null)
  const next = 'amount' in parsed ? parsed.amount : null
  // Typed over a derived value, the same amount becomes typed too. Weighed against the model
  // itself, not as shown: a rounded value is not what it holds.
  if (props.source || !sameAmount(next, model.value)) model.value = next
}

function onEnter(event: KeyboardEvent): void {
  if (!event.isComposing) commit()
}

function reset(): void {
  setError(null)
  text.value = settled.value = textOf(model.value)
  emit('reset')
}

// The parent hears the field go; the form's store keeps the text until no field has its id.
onBeforeUnmount(() => {
  if (error.value !== null) emit('error', null)
  if (pending.value) emit('pending', false)
})

defineExpose({ commit })
</script>

<template>
  <div class="flex min-w-0 flex-col gap-1">
    <div class="flex items-center gap-1" :title="source ?? hint ?? undefined">
      <div :class="['relative min-w-0', compact ? 'w-28 flex-none' : 'flex-1']">
        <span
          v-if="sign"
          aria-hidden="true"
          :class="[
            'pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-gray-400 dark:text-gray-500',
            big ? 'text-4xl' : 'text-xl',
          ]"
          >{{ sign }}</span
        >
        <InputText
          :id="inputId"
          v-model="text"
          :inputmode="inputmode"
          autocomplete="off"
          fluid
          :invalid="invalid || error !== null"
          :aria-label="ariaLabel"
          :placeholder="placeholder"
          :aria-describedby="describedBy"
          :class="[
            'tabular-nums',
            sizeClass,
            sign && (big ? 'pl-10!' : 'pl-8!'),
            source && DERIVED_CLASS,
          ]"
          @blur="commit"
          @keydown.enter="onEnter"
        />
      </div>
      <Button
        v-if="resettable"
        type="button"
        icon="pi pi-undo"
        :label="compact ? undefined : 'Reset'"
        text
        size="small"
        severity="secondary"
        :aria-label="`Reset the ${targetName ?? 'amount'}`"
        :pt="{ label: { class: 'hidden md:inline' } }"
        @click="reset"
      />
    </div>
    <small v-if="said" :id="`${inputId}-error`" class="text-red-600 dark:text-red-400">{{
      said
    }}</small>
  </div>
</template>
