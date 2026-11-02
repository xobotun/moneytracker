<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import Button from 'primevue/button'
import Message from 'primevue/message'

/**
 * What just happened, with a way back for a few seconds (design §9, UX19): "Transaction deleted ·
 * Undo · 10 s". It counts the seconds left down, once a second, from `seconds`; at 0 it emits
 * `expire` once, and the page takes it away (as it does on `undo`). A polite status: what happened
 * is read out, the countdown is not. Shown afresh for each delete (the page keys it), so a second
 * one counts from the start again.
 */
const props = defineProps<{ text: string; seconds: number }>()
const emit = defineEmits<{ undo: []; expire: [] }>()

const left = ref(props.seconds)
const timer = setInterval(() => {
  left.value--
  if (left.value > 0) return
  clearInterval(timer)
  emit('expire')
}, 1000)
onBeforeUnmount(() => clearInterval(timer))

// PrimeVue's Message is an assertive alert; this one only tells, and its seconds change.
const PT = {
  root: {
    role: 'status',
    'aria-live': 'polite',
    'aria-atomic': 'false',
    // Its own taps, in a row that lets them through to the list; Message passes no class on.
    class: 'pointer-events-auto min-w-0 shadow-lg',
  },
  content: { class: 'py-1! pr-2!' },
}
</script>

<template>
  <Message severity="contrast" :closable="false" :pt="PT">
    <div class="flex items-center gap-2">
      <span>{{ text }}</span>
      <Button type="button" label="Undo" text size="small" @click="emit('undo')" />
      <span data-seconds-left aria-hidden="true" class="text-sm tabular-nums opacity-70"
        >{{ left }} s</span
      >
    </div>
  </Message>
</template>
