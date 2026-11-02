<script setup lang="ts">
import InputText from 'primevue/inputtext'
import { DERIVED_CLASS } from '@/components/derived'
import { parseTimeInput, timeInputText } from '@/transactions/entryInput'
import { useCommittedText } from './useCommittedText'

/**
 * A time of day, shown by the clock preference ("14:32", "02:32 PM") and typed in any of
 * `parseTimeInput`'s forms ("1432", "905", "14.32", "2:32 pm"). As `DateInput`: committed on blur
 * and on Enter (`useCommittedText`), `commit()` at once; the model is 'HH:MM', null while the
 * text is no time (empty included), which stays as typed, marked, its reason going up as `error`.
 * A `source` marks the time as derived: faint, with the source as its title.
 */
const props = defineProps<{
  modelValue: string | null
  inputId: string
  invalid?: boolean
  /** What the time is derived from; set while it is derived. */
  source?: string | null
  /** Names the input when no label points at it. */
  ariaLabel?: string
  /** The ids of what describes the input (its reason, its source). */
  describedby?: string
}>()
const emit = defineEmits<{
  'update:modelValue': [time: string | null]
  error: [reason: string | null]
  pending: [pending: boolean]
}>()

const NOT_A_TIME = 'Not a time: type it as 14:32'

const { text, error, commit, revert, onEnter } = useCommittedText<string>({
  inputId: () => props.inputId,
  model: () => props.modelValue,
  textOf: timeInputText,
  parse: (typed) => {
    const time = parseTimeInput(typed)
    return { value: time, error: time === null ? NOT_A_TIME : null }
  },
  onCommit: (time) => emit('update:modelValue', time),
  onError: (reason) => emit('error', reason),
  onPending: (now) => emit('pending', now),
})

defineExpose({ commit: () => commit(), revert })
</script>

<template>
  <div class="flex min-w-0" :title="source ?? undefined">
    <InputText
      :id="inputId"
      v-model="text"
      autocomplete="off"
      :aria-label="ariaLabel"
      :aria-describedby="describedby"
      :invalid="invalid || error !== null"
      :class="['w-28 tabular-nums', source && DERIVED_CLASS]"
      @blur="commit()"
      @keydown.enter="onEnter"
    />
  </div>
</template>
