<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import { DERIVED_CLASS } from '@/components/derived'
import { useUnparsedText } from '@/components/unparsedTexts'
import type { MoneyAmount } from '@/db/MoneyAmount'
import { currencyFormatOf } from '@/format/currencyFormats'
import { displayAmount } from '@/money/split'
import { useLayoutStore } from '@/stores/layout'
import { formatGuide } from '@/transactions/amountGuide'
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
 * the value as derived: it reads like a placeholder, the input empty and the value shown faint in
 * full over it (`1.86€`), with the source as its title; the first keystroke replaces it, and text
 * erased to nothing shows it again and commits as "back to derived" (null). `resettable` adds a
 * Button that brings the derived value back (`reset`). `reason`: why Save is refused here (the amount is
 * missing), said under the field like a parse error, which comes first. `hint` is the title
 * while nothing is derived. `compact`: a cell of the split's table (body-sized digits,
 * right-aligned, a fixed width, an icon-only reset).
 *
 * A faint format guide from the currency's row (`formatGuide`) stands in for a placeholder:
 * `000.00€` while empty, then what the typed digits lack (`50` → `.00€`). It is drawn over the
 * input, `aria-hidden`, in the input's font, with the typed text laid out invisibly between its
 * pieces; the input's padding makes room for a symbol that comes first (and, right-aligned, for
 * the suffix), measured. While the typed text overflows the input (it scrolls), the guide hides.
 * `round`: the model shows at its currency's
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
/** The model written out as shown. */
const valueText = (amount: MoneyAmount | null) => {
  const shown = shownOf(amount)
  return shown === null ? '' : amountInputText(shown)
}
/** What the input holds for `amount`: nothing while it is derived (the overlay shows it). */
const textOf = (amount: MoneyAmount | null) => (props.source ? '' : valueText(amount))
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
/** The digits' size, shared by the input and its guide. */
const fontClass = computed(() => {
  if (props.compact) return 'text-base!'
  return props.big ? 'text-4xl! font-medium' : 'text-xl!'
})

watch(pending, (now) => emit('pending', now))

// --- the format guide ----------------------------------------------------------------------------

/** PrimeVue's own horizontal padding of an input. */
const PAD_X = 'var(--p-inputtext-padding-x)'
/** The guide's look: faint, within the 25–50% asked for. */
const GUIDE_CLASS = 'opacity-40'

/** The derived value the overlay shows while the input holds nothing; '' when there is none. */
const derivedText = computed(() =>
  props.source && text.value === '' ? valueText(model.value) : '',
)
/** The guide around what is shown: the typed text, or the derived value in its place. */
const guide = computed(() =>
  formatGuide(currencyFormatOf(props.currency), derivedText.value || text.value),
)

/** Where the typed text starts without the guide: after the sign, if any. */
const padStart = computed(() => {
  if (!props.sign) return PAD_X
  return props.big ? '2.5rem' : '2rem'
})

const box = ref<HTMLElement | null>(null)
const beforeEl = ref<HTMLElement | null>(null)
const afterEl = ref<HTMLElement | null>(null)
/** The widths of the guide's pieces (px), which the input's padding makes room for. */
const room = reactive({ before: 0, after: 0 })
/** The typed text is wider than the input, which scrolls it: the guide would not line up. */
const overflowing = ref(false)

const inputEl = () => box.value?.querySelector('input') ?? null

/** A piece's laid-out width: its used width, which the dialog's opening scale leaves alone. */
const widthOf = (el: HTMLElement | null) => (el && parseFloat(getComputedStyle(el).width)) || 0

function measure(): void {
  room.before = widthOf(beforeEl.value)
  room.after = widthOf(afterEl.value)
  const input = inputEl()
  overflowing.value = input !== null && input.scrollWidth > input.clientWidth
}

/**
 * The typed text starts after the symbol that comes first; right-aligned, it ends before the
 * suffix. The input's width never changes, only where its text sits.
 */
const inputStyle = computed(() => ({
  paddingLeft: `calc(${padStart.value} + ${room.before}px)`,
  paddingRight: props.compact ? `calc(${PAD_X} + ${room.after}px)` : undefined,
}))
const guideStyle = computed(() => ({
  paddingLeft: padStart.value,
  paddingRight: PAD_X,
  color: 'var(--p-inputtext-color)',
}))

// The pieces resize as the text changes and as fonts load; the input as the layout changes.
let observer: ResizeObserver | null = null
onMounted(() => {
  measure()
  if (typeof ResizeObserver === 'undefined') return
  observer = new ResizeObserver(measure)
  for (const el of [beforeEl.value, afterEl.value, inputEl()]) if (el) observer.observe(el)
})
onBeforeUnmount(() => observer?.disconnect())
watch(text, measure, { flush: 'post' })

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

watch([model, () => props.round, () => props.source], ([next]) => {
  if (pending.value || error.value !== null) return
  // Derived (a reset too, whose text was written before its source came), the input is empty.
  if (props.source) text.value = settled.value = ''
  else if (!textSays(next)) text.value = settled.value = textOf(next)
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
      <div ref="box" :class="['relative min-w-0', compact ? 'w-28 flex-none' : 'flex-1']">
        <span
          v-if="sign"
          data-amount-sign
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
          :aria-describedby="describedBy"
          :class="['tabular-nums', fontClass, compact && 'text-right']"
          :style="inputStyle"
          @blur="commit"
          @keydown.enter="onEnter"
        />
        <!-- The format guide, over the input: its pieces faint, the typed text laid out unseen, or
             a derived value in its place. -->
        <div
          data-amount-guide
          aria-hidden="true"
          :class="[
            'pointer-events-none absolute inset-0 flex items-center overflow-hidden border border-transparent whitespace-pre tabular-nums select-none',
            fontClass,
            compact && 'justify-end',
            overflowing && 'invisible',
          ]"
          :style="guideStyle"
        >
          <span ref="beforeEl" data-guide="before" :class="['shrink-0', GUIDE_CLASS]">{{
            guide.before
          }}</span>
          <span data-guide="typed" class="invisible shrink-0">{{ text }}</span>
          <span v-if="derivedText" data-guide="derived" :class="['shrink-0', DERIVED_CLASS]">{{
            derivedText
          }}</span>
          <span ref="afterEl" data-guide="after" :class="['shrink-0', GUIDE_CLASS]">{{
            guide.after
          }}</span>
        </div>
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
