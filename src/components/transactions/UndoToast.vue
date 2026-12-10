<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Button from 'primevue/button'
import Message from 'primevue/message'
import { dialogOpen, isLetterKey, isTyping } from '@/components/shortcuts'

/**
 * What just happened, with a way back for a few seconds (design §9, UX19): "Transaction deleted ·
 * Undo · 10 s". It counts the seconds left down, once a second, from `seconds`; at 0 it emits
 * `expire` once, and the page takes it away (as it does on a landed `undo`). Each new `attempt`
 * (an Undo that failed, said in `text`, to try again) gets the whole time again, also once the
 * time ran out. A polite status: what happened is read out, the countdown is not. Shown afresh
 * for each delete (the page keys it), so each one counts from the start.
 *
 * Ctrl+Z (⌘Z on an Apple device) asks for Undo too while it shows, the key named on the PC;
 * not in a text field (its own undo) and not while a dialog is open (the dialog's). With several
 * toasts at once (the Transactions page after two deletes) only the newest takes the key: the
 * page turns `keys` off on the others, which then neither answer it nor name it. Read at each
 * press, so an older toast takes the key once the newest goes.
 */
const props = withDefaults(
  defineProps<{ text: string; seconds: number; attempt?: number; keys?: boolean }>(),
  // An absent boolean prop would be false: every toast takes the key unless told otherwise.
  { keys: true },
)
const emit = defineEmits<{ undo: []; expire: [] }>()

const left = ref(props.seconds)
let timer: ReturnType<typeof setInterval> | undefined

/** Counts down from `seconds`, once a second, to `expire`. */
function count(): void {
  clearInterval(timer)
  left.value = props.seconds
  timer = setInterval(() => {
    left.value--
    if (left.value > 0) return
    clearInterval(timer)
    emit('expire')
  }, 1000)
}
count()
watch(() => props.attempt, count)
onBeforeUnmount(() => clearInterval(timer))

// --- the key ------------------------------------------------------------------------------------

const apple = /Mac|iPhone|iPad|iPod/.test(navigator.platform)
const KEY = apple ? { hint: '⌘Z', aria: 'Meta+Z' } : { hint: 'Ctrl+Z', aria: 'Control+Z' }

function onKeydown(event: KeyboardEvent): void {
  if (!props.keys) return
  if (!isLetterKey(event, 'z') || !(event.ctrlKey || event.metaKey)) return
  if (event.shiftKey || event.altKey || event.repeat || event.isComposing) return
  if (event.defaultPrevented || isTyping(event.target) || dialogOpen()) return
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
    // Its own taps, in a row that lets them through to the list; Message passes no class on. It fills
    // its slot, so toasts stacked in a column share the width of the widest (the newest, with the key).
    class: 'pointer-events-auto w-full min-w-0 shadow-lg',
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
        :aria-keyshortcuts="keys ? KEY.aria : undefined"
        @click="emit('undo')"
      >
        <span class="p-button-label">Undo</span>
        <kbd
          v-if="keys"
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
