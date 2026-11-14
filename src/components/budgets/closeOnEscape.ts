import { onBeforeUnmount, ref, watch, type Ref } from 'vue'

/**
 * Whether a dialog closes on Escape (its `close-on-escape`): not while
 * something stacked on it is open (`stacked`: a calendar, a picker, a
 * pop-up), and not during the key press that closed it either. A popover
 * closes itself from its own handler, and the browser lets Vue re-render
 * before the document's listeners run, so a plain `!stacked` is already true
 * again when the dialog hears the same Escape. Turned back on one task later.
 */
export function useCloseOnEscape(stacked: () => boolean): Ref<boolean> {
  const allowed = ref(!stacked())
  let timer: ReturnType<typeof setTimeout> | undefined
  watch(
    stacked,
    (now) => {
      clearTimeout(timer)
      if (now) allowed.value = false
      else timer = setTimeout(() => (allowed.value = true))
    },
    { flush: 'sync' },
  )
  onBeforeUnmount(() => clearTimeout(timer))
  return allowed
}
