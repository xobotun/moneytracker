<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import Button from 'primevue/button'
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
 * the source as its title; `resettable` adds a Button that brings the derived code back (`reset`).
 */
const props = defineProps<{
  code: string
  source?: string | null
  resettable?: boolean
  inputId: string
  invalid?: boolean
}>()
const emit = defineEmits<{
  choose: [code: string]
  reset: []
  pending: [pending: boolean]
}>()

const accounts = useAccountsStore()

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
  if (!pending.value) return
  settled.value = text.value
  const reason = currencyCodeError(text.value)
  setError(reason)
  if (reason !== null) return
  const code = normaliseCurrencyCode(text.value)
  text.value = settled.value = code
  if (code !== props.code || props.source) emit('choose', code)
}

function reset(): void {
  setError(null)
  text.value = settled.value = props.code
  emit('reset')
}

/** Whether the key being handled picked a code from the list. */
let pickedByKey = false
function onPick(code: string): void {
  pickedByKey = true
  commit(code)
}

// Enter that picks a code in the list is handled here: it must not also save. Enter that picks
// none (the list shut, or nothing highlighted) commits the typed text and is left to the form.
function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.isComposing) return
  if (pickedByKey) event.preventDefault()
  else commit()
}

onBeforeUnmount(() => {
  if (pending.value) emit('pending', false)
})

defineExpose({ commit: () => commit() })
</script>

<template>
  <div class="flex shrink-0 flex-col gap-1" :title="source ?? undefined">
    <div class="flex items-center gap-1" @keydown.capture="pickedByKey = false">
      <CurrencyInput
        v-model="text"
        :class="['w-32', source && DERIVED_CLASS]"
        :preferred="currenciesByUse(accounts.accounts)"
        :input-id="inputId"
        :describedby="error ? `${inputId}-error` : undefined"
        aria-label="Currency"
        fluid
        :invalid="invalid || error !== null"
        @blur="commit()"
        @option-select="onPick($event.value)"
        @keydown="onKeydown"
      />
      <Button
        v-if="resettable"
        type="button"
        icon="pi pi-undo"
        label="Reset"
        text
        size="small"
        severity="secondary"
        aria-label="Reset the currency"
        :pt="{ label: { class: 'hidden md:inline' } }"
        @click="reset"
      />
    </div>
    <small v-if="error" :id="`${inputId}-error`" class="text-sm text-red-600 dark:text-red-400">{{
      error
    }}</small>
  </div>
</template>
