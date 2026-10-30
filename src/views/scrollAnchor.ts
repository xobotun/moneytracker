// Keeping an element still on screen while the content around it changes —
// the Transactions list's Later bar as its rows fold and unfold. Measured
// from the scroller's top edge, so it holds whatever the page around the
// scroller does.

/** How far `el`'s top lies below `scroller`'s top edge, in px (getBoundingClientRect). */
export function anchorOffset(scroller: HTMLElement, el: Element): number {
  return el.getBoundingClientRect().top - scroller.getBoundingClientRect().top
}

/**
 * Scrolls `scroller` at once (no animation) so `el`'s top is `offset` px below its top edge again.
 * Moves by the difference, so it also undoes what the browser's own scroll anchoring did.
 */
export function restoreAnchor(scroller: HTMLElement, el: Element, offset: number): void {
  scroller.scrollTop += anchorOffset(scroller, el) - offset
}
