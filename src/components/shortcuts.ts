// What a page's keyboard shortcut checks before it acts: the key (N for a new expense on the
// Transactions page, Ctrl/⌘+Z for the Undo toast), and whether the key belongs to something else
// — a field being typed in, or a dialog over the page.

/**
 * Whether `event` is the letter `letter` (lower case): on a Latin layout the letter itself, so
 * Dvorak's B on the QWERTY N key is B; on another layout (Cyrillic) the key where it sits.
 */
export function isLetterKey(event: KeyboardEvent, letter: string): boolean {
  if (/^[a-z]$/i.test(event.key)) return event.key.toLowerCase() === letter
  return event.code === `Key${letter.toUpperCase()}`
}

/** A field that takes typed text: letters, and Ctrl+Z (its own undo), are its own there. */
export function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.closest('input, textarea, select') !== null)
  )
}

/** Whether a dialog, or anything modal, is open over the page. */
export function dialogOpen(): boolean {
  return document.querySelector('[role="dialog"], [aria-modal="true"]') !== null
}
