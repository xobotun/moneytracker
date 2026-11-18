import { nextTick, ref, type Ref } from 'vue'

/**
 * Closing a form with unsaved changes asks first ("Discard your changes?", answered by a
 * `FooterQuestion` in the form's footer), one guard for every budgets form. `requestClose` is what
 * the close button, Escape and Cancel call: it closes at once when nothing changed, else asks;
 * asked again while asking (Escape once more), it keeps editing. A Save that lands closes the
 * form itself, without asking.
 */
export function useDiscardGuard(o: { hasChanges: () => boolean; close: () => void }): {
  asking: Readonly<Ref<boolean>>
  requestClose(): void
  keepEditing(): void
  discard(): void
} {
  const asking = ref(false)
  let returnTo: HTMLElement | null = null

  function requestClose() {
    if (asking.value) return keepEditing()
    if (!o.hasChanges()) return o.close()
    returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null
    asking.value = true
  }

  /** Back to where the focus was (a field a stale dialog left behind is no longer in the page). */
  function keepEditing() {
    asking.value = false
    const back = returnTo
    returnTo = null
    // After the question's footer has gone: its keep Button held the focus.
    void nextTick(() => {
      if (back?.isConnected) back.focus()
    })
  }

  function discard() {
    asking.value = false
    returnTo = null
    o.close()
  }

  return { asking, requestClose, keepEditing, discard }
}
