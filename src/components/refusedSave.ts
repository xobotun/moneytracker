import { nextTick } from 'vue'

/**
 * A refused Save, one pattern for every form (the transaction dialog and the budgets forms): the
 * first refused field is scrolled into the middle of its scroller, focused and, when it is an
 * input, its text selected; each refused field is marked; `FormRefusal` repeats the first reason
 * beside the footer's buttons, where it stays in view on a phone.
 */

/** The mark for a refused field that is not a PrimeVue input (a block of conditions, a group of radios). */
export const INVALID_RING = 'rounded-md ring-2 ring-red-500 ring-offset-2 dark:ring-red-400'

/**
 * The footer row of a form that scrolls inside its Dialog (eight forms whose footer is part of the
 * form: the five budgets forms, a budget, a group, a move, a spread and a new period's start, and
 * the tag, account and account-group dialogs): it stays at the bottom of the visible part while
 * the body scrolls, so the refusal beside its buttons is seen at once. The negative margins and
 * padding take it over the Dialog content's own padding, so it covers what scrolls under it edge
 * to edge. `-bottom-5`, because a sticky box stops at the scroller's padding edge, 20px above the
 * bottom, and would leave a strip of scrolling content below it. A Dialog with a `#footer` slot
 * needs none of this. Mark the element with `data-form-footer`.
 */
export const STICKY_FOOTER =
  'sticky -bottom-5 z-10 -mx-5 -mb-5 bg-(--p-dialog-background) px-5 pt-3 pb-5'

const FOCUSABLE =
  'input:not(:disabled), select, textarea, button:not(:disabled), [tabindex]:not([tabindex="-1"])'

/**
 * Scrolls the element `inputId` into the middle of its scroller (`scrollIntoView?.`: jsdom has
 * none), focuses it (or, for a block, its first control) and selects an input's text, so what is typed next replaces it (a part's "78"
 * → "80", not "7880").
 */
export async function revealRefusal(inputId: string): Promise<void> {
  await nextTick()
  const el = document.getElementById(inputId)
  if (el === null) return
  el.scrollIntoView?.({ block: 'center' })
  // A block of controls (the salary rule's box) hands the focus to its first one.
  const target = el.matches(FOCUSABLE) ? el : (el.querySelector<HTMLElement>(FOCUSABLE) ?? el)
  target.focus()
  if (target instanceof HTMLInputElement) target.select()
}

/** The first refused field in form order: `order` lists [error key, input id] as the form reads, top to bottom. */
export function firstRefused<K extends string>(
  errors: Partial<Record<K, string | null | undefined>>,
  order: readonly (readonly [K, string])[],
): { key: K; inputId: string; reason: string } | null {
  for (const [key, inputId] of order) {
    const reason = errors[key]
    if (reason) return { key, inputId, reason }
  }
  return null
}
