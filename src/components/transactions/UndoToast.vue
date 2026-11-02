<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Button from 'primevue/button'
import Message from 'primevue/message'

/**
 * What just happened, with a way back for a few seconds (design §9, UX19): "Transaction deleted ·
 * Undo · 10 s". It counts the seconds left down, once a second, from `seconds`; at 0 it emits
 * `expire` once, and the page takes it away (as it does on a landed `undo`). A new `text` (an
 * Undo that failed, to try again) gets the whole time again. A polite status: what happened is
 * read out, the countdown is not. Shown afresh for each delete (the page keys it), so a second
 * one counts from the start again.
 *
 * Ctrl+Z (⌘Z on an Apple device) asks for Undo too while it shows, the key named on the PC;
 * not in a text field (its own undo) and not while a dialog is open (the dialog's).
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
watch(
  () => props.text,
  () => {
    left.value = props.seconds
  },
)

// --- the key ------------------------------------------------------------------------------------

const apple = /Mac|iPhone|iPad|iPod/.test(navigator.platform)
const KEY = apple ? { hint: '⌘Z', aria: 'Meta+Z' } : { hint: 'Ctrl+Z', aria: 'Control+Z' }

/** A field that takes typed text: Ctrl+Z is its own there. */
const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.closest('input, textarea, select') !== null)

function onKeydown(event: KeyboardEvent): void {
  // The letter Z on a Latin layout; on another (Cyrillic), the key where Z is.
  const isZ = /^z$/i.test(event.key) || (!/^[a-z]$/i.test(event.key) && event.code === 'KeyZ')
  if (!isZ || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return
  if (event.repeat || event.isComposing || event.defaultPrevented || isTyping(event.target)) return
  if (document.querySelector('[role="dialog"], [aria-modal="true"]') !== null) return
  event.preventDefault()
  emit('undo')
}
onMounted(() => document.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))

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
      <Button
        type="button"
        text
        size="small"
        class="shrink-0"
        aria-label="Undo"
        :aria-keyshortcuts="KEY.aria"
        @click="emit('undo')"
      >
        <span class="p-button-label">Undo</span>
        <kbd
          class="hidden rounded border border-current px-1 font-sans text-xs leading-4 opacity-70 md:inline"
          aria-hidden="true"
          >{{ KEY.hint }}</kbd
        >
      </Button>
      <span
        data-seconds-left
        aria-hidden="true"
        class="shrink-0 text-sm whitespace-nowrap tabular-nums opacity-70"
        >{{ left }} s</span
      >
    </div>
  </Message>
</template>
