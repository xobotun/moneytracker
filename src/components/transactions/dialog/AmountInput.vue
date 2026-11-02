<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import { DERIVED_CLASS } from '@/components/derived'
import { useUnparsedText } from '@/components/unparsedTexts'
import type { MoneyAmount } from '@/db/MoneyAmount'
import { formatMoney } from '@/format/currency'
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
 * right-aligned, a tighter padding, as wide as what it shows between `COMPACT_CH`'s bounds).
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
/** The derived value as shown (at its currency's decimals while `round`); null while typed or empty. */
const derived = computed(() => (props.source && text.value === '' ? shownOf(model.value) : null))
/**
 * The derived value said to screen readers, which do not see the guide: "4.21€, rate of 1 Nov".
 * The input itself is empty while it is derived.
 */
const derivedSaid = computed(() =>
  derived.value ? `${formatMoney(derived.value)}, ${props.source}` : null,
)
const describedBy = computed(
  () =>
    [
      said.value && `${props.inputId}-error`,
      derivedSaid.value && `${props.inputId}-derived`,
      props.describedby,
    ]
      .filter(Boolean)
      .join(' ') || undefined,
)
/** The digits' size, shared by the input and its guide; the big one's is set inline (`fit`). */
const fontClass = computed(() => {
  if (props.compact) return 'text-base!'
  return props.big ? 'text-4xl font-medium' : 'text-xl!'
})

watch(pending, (now) => emit('pending', now))

// --- the format guide ----------------------------------------------------------------------------

/** PrimeVue's own horizontal padding of an input. */
const PAD_X = 'var(--p-inputtext-padding-x)'
/** The guide's look: faint, within the 25–50% asked for. */
const GUIDE_CLASS = 'opacity-40'

/**
 * The derived value's digits as the overlay shows them while the input holds nothing ('' when
 * there is none), without their sign: one below zero gets U+2212 first, before a symbol that comes
 * first (`−$20.00`, `−20.00€`), as `formatMoney` writes it.
 */
const derivedText = computed(() => {
  const amount = derived.value
  return amount ? valueText({ ...amount, value: Math.abs(amount.value) }) : ''
})
const derivedMinus = computed(() => (derived.value && derived.value.value < 0 ? '−' : ''))
/** The guide around what is shown: the typed text, or the derived value in its place. */
const guide = computed(() =>
  formatGuide(currencyFormatOf(props.currency), derivedText.value || text.value),
)

/** A split cell's own padding: tighter, so its digits get the room. */
const PAD_COMPACT = '0.5rem'
/** The padding after the digits, and before them without a sign. */
const padEnd = computed(() => (props.compact ? PAD_COMPACT : PAD_X))
/**
 * The big amount's font (rem) and its floor: it shrinks to fit what it shows, the guide included,
 * rather than cut a digit, down to the floor, past which the input scrolls. Its line stays, so the
 * row's height never moves.
 */
const BIG = { size: 2.25, floor: 1.5, line: '2.5rem' } as const
/** The big amount's font, as a share of `BIG.size`. */
const fit = ref(1)
/**
 * A split cell's width in its digits' `ch`, the guide included: at least `123.00€`, at most
 * `1234567.89€`. In between it follows what it shows; past it the input scrolls.
 */
const COMPACT_CH = { min: 7, max: 11 } as const

const guideEl = ref<HTMLElement | null>(null)
const signEl = ref<HTMLElement | null>(null)
const minusEl = ref<HTMLElement | null>(null)
const beforeEl = ref<HTMLElement | null>(null)
const typedEl = ref<HTMLElement | null>(null)
const derivedEl = ref<HTMLElement | null>(null)
const afterEl = ref<HTMLElement | null>(null)
/** A split cell's widest content (`COMPACT_CH.max`), in px: a ruler in the cell's font. */
const rulerEl = ref<HTMLElement | null>(null)
/**
 * The widths (px) of the guide's pieces before the digits (the sign, a derived value's minus, a
 * symbol that comes first), which the input's padding makes room for; of the typed text and the
 * derived value between them; and of the suffix.
 */
const room = reactive({ sign: 0, minus: 0, before: 0, typed: 0, derived: 0, after: 0 })
/** Everything before the digits. */
const lead = () => room.sign + room.minus + room.before
/**
 * The typed text is wider than the input, which scrolls it: the guide would not line up, so it
 * hides. Only typed text does: a derived value is the overlay's own, so one too wide is cut by the
 * field's edge, never blank. Weighed from the overlay's own measures, never from the input's
 * scrolling, which the padding set from it would change. A split cell grows with what it shows, so
 * it overflows only past its widest (the ruler), never while its box is still catching up.
 */
const overflowing = ref(false)

/** A piece's laid-out width: its used width, which the dialog's opening scale leaves alone. */
const widthOf = (el: HTMLElement | null) => (el && parseFloat(getComputedStyle(el).width)) || 0

function measure(): void {
  room.sign = widthOf(signEl.value)
  room.minus = widthOf(minusEl.value)
  room.before = widthOf(beforeEl.value)
  room.typed = widthOf(typedEl.value)
  room.derived = widthOf(derivedEl.value)
  room.after = widthOf(afterEl.value)
  const typed = room.typed > 0
  if (props.compact) {
    // Right-aligned, the suffix has its room inside the input.
    const widest = widthOf(rulerEl.value)
    overflowing.value = typed && widest > 0 && lead() + room.typed + room.after > widest + 0.5
    return
  }
  const overlay = guideEl.value
  if (!overlay || overlay.clientWidth === 0) {
    overflowing.value = false
    return
  }
  const style = getComputedStyle(overlay)
  const available =
    overlay.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
  if (props.big) {
    // Every width but the padding follows the font: weighed at full size, so a shrunk font
    // never reads as room to spare.
    const natural = (lead() + room.typed + room.derived + room.after) / fit.value
    const next = Math.min(1, Math.max(BIG.floor / BIG.size, available / natural))
    if (Number.isFinite(next) && Math.abs(next - fit.value) > 0.005) fit.value = next
  }
  // Left-aligned, only the typed text must fit: the suffix after it may be cut.
  overflowing.value = typed && lead() + room.typed > available + 0.5
}

/** The big amount's font, inline on the input and its guide alike. */
const bigFont = computed(() =>
  props.big ? { fontSize: `calc(${BIG.size}rem * ${fit.value})`, lineHeight: BIG.line } : {},
)
/**
 * The typed text starts after what comes first (the sign, a symbol); right-aligned, it ends before
 * the suffix. Both only while the guide shows: hidden (the text overflows), it keeps no room for
 * them. The input's width never follows, only where its text sits; a split cell's box follows what
 * it shows, between its bounds.
 */
const inputStyle = computed(() => ({
  ...bigFont.value,
  paddingLeft: overflowing.value ? padEnd.value : `calc(${padEnd.value} + ${lead()}px)`,
  paddingRight:
    props.compact && !overflowing.value ? `calc(${padEnd.value} + ${room.after}px)` : padEnd.value,
}))
const guideStyle = computed(() => ({
  ...bigFont.value,
  paddingLeft: padEnd.value,
  paddingRight: padEnd.value,
  color: 'var(--p-inputtext-color)',
}))
const boxStyle = computed(() => {
  if (!props.compact) return undefined
  const pads = `${padEnd.value} + ${padEnd.value} + 2px`
  const content = lead() + room.typed + room.derived + room.after
  const [min, max] = [COMPACT_CH.min, COMPACT_CH.max]
  return {
    width: `clamp(calc(${min}ch + ${pads}), calc(${content}px + ${pads}), calc(${max}ch + ${pads}))`,
  }
})

// The pieces resize as the text changes and as fonts load; the overlay as the layout changes.
let observer: ResizeObserver | null = null
onMounted(() => {
  measure()
  if (typeof ResizeObserver === 'undefined') return
  observer = new ResizeObserver(measure)
  const observed = [guideEl, signEl, minusEl, beforeEl, typedEl, derivedEl, afterEl]
  for (const el of observed) if (el.value) observer.observe(el.value)
})
onBeforeUnmount(() => observer?.disconnect())
watch([text, derivedText, guide, () => props.sign], measure, { flush: 'post' })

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

// --- nudging a derived value ------------------------------------------------------------------

/**
 * Backspace over a derived value (Pavel): its digits become the text, as the field shows them (no
 * symbol, no grouping, a split part's at its currency's decimals), less the last, the caret at the
 * end. The user then moves with the arrows and corrects any digit; the text commits on blur or
 * Enter, typed. Any other key still replaces the derived value. One below zero is left alone: its
 * text could not be committed (a typed amount has no sign). Returns whether it took the value.
 */
function takeDerived(target: EventTarget | null): boolean {
  const amount = derived.value
  if (amount === null || amount.value < 0) return false
  text.value = valueText(amount).slice(0, -1)
  const input = target instanceof HTMLInputElement ? target : null
  void nextTick(() => input?.setSelectionRange(text.value.length, text.value.length))
  return true
}

/** Text made of (or typed over) a derived value and not committed yet: Escape takes it back. */
const revertible = computed(() => Boolean(props.source) && pending.value)

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return
  if (event.key === 'Backspace' && takeDerived(event.target)) {
    event.preventDefault()
  } else if (event.key === 'Escape' && revertible.value) {
    // The dialog's Escape waits for this one (`data-escape-reverts`).
    event.preventDefault()
    text.value = settled.value
  }
}

/** A phone keyboard's Backspace, which comes without a key name. */
function onBeforeInput(event: InputEvent): void {
  if (event.inputType === 'deleteContentBackward' && takeDerived(event.target)) {
    event.preventDefault()
  }
}

/**
 * Enter confirms text typed since the last commit and stops there (prevented): the dialog saves on
 * the next Enter, which finds nothing to confirm (Pavel, 2026-11-02).
 */
function onEnter(event: KeyboardEvent): void {
  if (event.isComposing || !pending.value) return
  commit()
  event.preventDefault()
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
      <div
        :class="['relative min-w-0', compact ? 'flex-none text-base tabular-nums' : 'flex-1']"
        :style="boxStyle"
      >
        <span
          v-if="compact"
          ref="rulerEl"
          aria-hidden="true"
          class="pointer-events-none invisible absolute h-0"
          :style="{ width: `${COMPACT_CH.max}ch` }"
        />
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
          :data-escape-reverts="revertible || undefined"
          @keydown="onKeydown"
          @keydown.enter="onEnter"
          @beforeinput="onBeforeInput"
        />
        <!-- The format guide, over the input: its pieces faint, the typed text laid out unseen, or
             a derived value in its place. Right-aligned it ends safe: a derived value too wide shows
             its start, cut at the end, never its end alone. -->
        <div
          ref="guideEl"
          data-amount-guide
          aria-hidden="true"
          :class="[
            'pointer-events-none absolute inset-0 flex items-center overflow-hidden border border-transparent whitespace-pre tabular-nums select-none',
            fontClass,
            compact && 'justify-end-safe',
            overflowing && 'invisible',
          ]"
          :style="guideStyle"
        >
          <!-- The sign shares the digits' line, size and baseline: U+2212 sits on the math axis. -->
          <span
            v-if="sign"
            ref="signEl"
            data-amount-sign
            class="shrink-0 pr-[0.3em] font-normal text-gray-400 dark:text-gray-500"
            >{{ sign }}</span
          >
          <span
            ref="minusEl"
            data-guide="minus"
            :class="['shrink-0', derivedMinus && DERIVED_CLASS]"
            >{{ derivedMinus }}</span
          >
          <span ref="beforeEl" data-guide="before" :class="['shrink-0', GUIDE_CLASS]">{{
            guide.before
          }}</span>
          <span ref="typedEl" data-guide="typed" class="invisible shrink-0">{{ text }}</span>
          <span
            ref="derivedEl"
            data-guide="derived"
            :class="['shrink-0', derivedText && DERIVED_CLASS]"
            >{{ derivedText }}</span
          >
          <span ref="afterEl" data-guide="after" :class="['shrink-0', GUIDE_CLASS]">{{
            guide.after
          }}</span>
        </div>
        <!-- The derived value for screen readers: the guide is hidden from them. -->
        <span v-if="derivedSaid" :id="`${inputId}-derived`" class="sr-only">{{ derivedSaid }}</span>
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
