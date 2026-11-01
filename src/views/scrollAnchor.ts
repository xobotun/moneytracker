// Keeping an element still on screen while the content around it changes —
// the Transactions list's Later bar as its rows fold and unfold, and the row
// the reader sees first as the rows switch density. Measured from the
// scroller's top edge, so it holds whatever the page around the scroller does.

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

/**
 * The first row (`li[data-id]`) in `list` whose top edge lies at or below `y` (a viewport y), or null.
 * With `y` the bottom edge of what covers the list's top, the first row that starts in view: the one
 * the reader sees first. A row partly covered is passed over: held by its top, it could slide out of
 * sight as the rows shrink. So is the row `skip` names (one a save may move elsewhere).
 */
export function firstRowBelow(
  list: HTMLElement,
  y: number,
  skip: string | null = null,
): HTMLElement | null {
  for (const row of list.querySelectorAll<HTMLElement>('li[data-id]')) {
    if (row.dataset.id !== skip && row.getBoundingClientRect().top >= y) return row
  }
  return null
}

/**
 * The first row (`li[data-id]`) in `list` whose bottom edge lies below `y` (a viewport y), or null:
 * the row `y` crosses, its lower part showing under what covers the list's top — or, when `y` falls
 * between rows, the first row below it. With `y` that bottom edge, the row at the top edge of the view.
 */
export function firstRowEndingBelow(list: HTMLElement, y: number): HTMLElement | null {
  for (const row of list.querySelectorAll<HTMLElement>('li[data-id]')) {
    if (row.getBoundingClientRect().bottom > y) return row
  }
  return null
}
