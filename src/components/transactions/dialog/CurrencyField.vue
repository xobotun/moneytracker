<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import CurrencyInput from '@/components/CurrencyInput.vue'
import { currenciesByUse } from '@/components/accounts/accountForm'
import { DERIVED_CLASS } from '@/components/derived'
import { useUnparsedText } from '@/components/unparsedTexts'
import { currencyCodeError, normaliseCurrencyCode } from '@/format/currency'
import { useAccountsStore } from '@/stores/accounts'

/**
 * The price's currency in the transaction dialog (§6.2): a code typed freely or picked, codes in
 * use first. Like the amounts, the text is committed on blur, on Enter or on a pick, not on every
 * keystroke (a half-typed code would retype the price and ask for rates); `commit()` does it at
 * once (Save). A code it commits goes up as `choose`, typed over a derived one even when it is the
 * same. Text that is not a code stays and says why under the field; the dialog keeps it by
 * `inputId` (`useUnparsedText`), so Save refuses on it and the field after a layout swap shows it
 * again, until the field is gone for good (a transfer has none). Typed text not committed yet is
 * `pending`, taken back when the field goes. A `source` marks the code as derived: faint, with
 * the source as its title.
 *
 * It has no reset Button (Pavel: someone who picked another currency rarely wants the usual one
 * back, and the phone has no room to spare). The way back is the list: `offer`, the currency the
 * price would follow (the account's, the journey's), comes first, and committing it follows it
 * again (`reset`); any other code is typed. The field is as wide as a three-letter code and its
 * dropdown.
 *
 * Enter with the list open picks its first option only when that is a code starting with the typed
 * text (`focus-code-match`); a name-only match is never highlighted, so Enter keeps the typed text
 * (a custom code). Tab never picks (MTKR-264).
 */
const props = defineProps<{
  code: string
  source?: string | null
  /** The currency the price would follow; null when nothing derives (an edit). */
  offer?: string | null
  inputId: string
  invalid?: boolean
}>()
const emit = defineEmits<{
  choose: [code: string]
  reset: []
  pending: [pending: boolean]
}>()

const accounts = useAccountsStore()
/** The codes listed first: the one the price would follow, then those in use. */
const preferred = computed(() => {
  const inUse = currenciesByUse(accounts.accounts)
  return props.offer ? [props.offer, ...inUse.filter((c) => c !== props.offer)] : inUse
})

const unparsed = useUnparsedText(() => props.inputId)
const text = ref(unparsed.kept?.text ?? props.code)
/** The text as last committed or shown: typing past it is pending. */
const settled = ref(text.value)
const pending = computed(() => text.value !== settled.value)
const error = ref<string | null>(unparsed.kept?.error ?? null)

watch(pending, (now) => emit('pending', now))
watch(
  () => props.code,
  (code) => {
    if (!pending.value && error.value === null) text.value = settled.value = code
  },
)

function setError(reason: string | null): void {
  if (reason === null) unparsed.release()
  else unparsed.hold(text.value, reason)
  error.value = reason
}

function commit(picked?: string): void {
  if (picked !== undefined) text.value = picked
  // A pick is a choice even of the code the field shows: the offer, typed (as a pin leaves it),
  // follows its source again.
  const followsAgain = picked !== undefined && !props.source && picked === props.offer
  if (!pending.value && !followsAgain) return
  settled.value = text.value
  const reason = currencyCodeError(text.value)
  setError(reason)
  if (reason !== null) return
  const code = normaliseCurrencyCode(text.value)
  text.value = settled.value = code
  // The currency the price would follow: it follows it again (unless it already does).
  if (props.offer && code === props.offer) {
    if (!props.source) emit('reset')
    return
  }
  if (code !== props.code || props.source) emit('choose', code)
}

/** Whether the key being handled picked a code from the list. */
let pickedByKey = false
function onPick(code: string): void {
  pickedByKey = true
  commit(code)
}

const input = ref<{ hide: () => void } | null>(null)
function onKeydownCapture(event: KeyboardEvent): void {
  pickedByKey = false
  // Tab never picks (MTKR-264): PrimeVue would select the highlighted option. The key stops here,
  // the typed text is committed on blur, and the list is shut as PrimeVue's own Tab would.
  if (event.key === 'Tab') {
    event.stopPropagation()
    input.value?.hide()
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.isComposing) return
  // The list was open (PrimeVue shuts it after this key) or a code was typed: Enter confirms it
  // and stops there; with nothing to confirm it is the form's, which saves.
  const listOpen =
    event.target instanceof Element && event.target.getAttribute('aria-expanded') === 'true'
  if (pickedByKey) event.preventDefault()
  else if (listOpen || pending.value) {
    commit()
    event.preventDefault()
  }
}

onBeforeUnmount(() => {
  if (pending.value) emit('pending', false)
})

defineExpose({ commit: () => commit() })
</script>

<template>
  <div class="flex shrink-0 flex-col gap-1" :title="source ?? undefined">
    <div @keydown.capture="onKeydownCapture">
      <CurrencyInput
        ref="input"
        v-model="text"
        :class="['w-[6.75rem]', source && DERIVED_CLASS]"
        :preferred="preferred"
        :input-id="inputId"
        :describedby="error ? `${inputId}-error` : undefined"
        aria-label="Currency"
        fluid
        focus-code-match
        browse-on-focus
        :invalid="invalid || error !== null"
        @blur="commit()"
        @option-select="onPick($event.value)"
        @keydown="onKeydown"
      />
    </div>
    <small v-if="error" :id="`${inputId}-error`" class="text-sm text-red-600 dark:text-red-400">{{
      error
    }}</small>
  </div>
</template>
