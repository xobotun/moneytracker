import { getCurrentScope, nextTick, onScopeDispose, ref, type Ref } from 'vue'
import { dialogOpen } from '@/components/shortcuts'

/** The `hasChanges` of every guard alive now (a form's setup registers it, its unmount removes it). */
const live = new Set<() => boolean>()

/**
 * Whether a form is open over the page with unsaved changes: what a reload of the app (the new
 * version's Reload, MTKR-283) must not throw away. A guard of a form that is closed is not counted.
 */
export function hasUnsavedWork(): boolean {
  if (!dialogOpen()) return false
  for (const has of live) if (has()) return true
  return false
}

/**
 * Counts a form's `hasChanges` in `hasUnsavedWork` while the calling component lives: what
 * `useDiscardGuard` does, for a form with a close flow of its own (the transaction dialog,
 * MTKR-309). `dialogOpen` looks for any dialog, so a `hasChanges` still true after its form closed
 * counts whenever another dialog is open: one mounted inside another dialog (the account dialog
 * in the transaction dialog) answers false while it is hidden.
 */
export function countAsUnsavedWork(hasChanges: () => boolean): void {
  live.add(hasChanges)
  if (getCurrentScope()) onScopeDispose(() => live.delete(hasChanges))
}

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
  countAsUnsavedWork(o.hasChanges)
  let returnTo: HTMLElement | null = null
  let scope: Element | null = null

  function requestClose() {
    if (asking.value) return keepEditing()
    if (!o.hasChanges()) return o.close()
    returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null
    scope = returnTo?.closest('[role=dialog]') ?? null
    asking.value = true
  }

  /**
   * Back to where the focus was. A control the question's footer replaced (Cancel) is gone: the
   * dialog's first field takes the focus then. One a closed dialog left behind is no longer in
   * the page, and takes nothing.
   */
  function keepEditing() {
    asking.value = false
    const back = returnTo
    const inside = scope
    returnTo = null
    scope = null
    // After the question's footer has gone, and after the dialog's focus trap has moved the focus
    // the removed keep Button held: a task later.
    void nextTick(() =>
      setTimeout(() => {
        if (back?.isConnected) back.focus()
        else if (inside?.isConnected)
          inside.querySelector<HTMLElement>('input:not(:disabled)')?.focus()
      }),
    )
  }

  function discard() {
    asking.value = false
    returnTo = null
    scope = null
    o.close()
  }

  return { asking, requestClose, keepEditing, discard }
}
