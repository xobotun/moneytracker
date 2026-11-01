/**
 * Hands the focus to the page's scroller (the layout's <main>) before `el`,
 * which holds it, goes away — a filter chip that removes itself, "Back to
 * today". Left to the browser the focus would drop to <body>, from where the
 * keyboard scrolls nothing and Tab starts over at the navigation. <main> shows
 * no focus ring and is not scrolled by taking the focus.
 */
export function focusScrollerOf(el: EventTarget | null): void {
  if (!(el instanceof Element)) return
  el.closest('main')?.focus({ preventScroll: true })
}
