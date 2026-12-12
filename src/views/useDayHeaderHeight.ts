import { onBeforeUnmount, watch } from 'vue'

/**
 * A day's header sticks under the pinned area while its rows scroll (TXLIST-07.1), so a row
 * reached with Tab must scroll to below both. Keeps the tallest day header's height in <main>'s
 * `--day-header-height`, which main.css adds to `--pinned-height` as the rows' scroll margin
 * (its fallback, 3.5rem, holds until a header is measured). A header wraps with the width, the
 * density and Hide amounts, so it is measured when the list appears, when it changes size and
 * whenever `changes` yields something else (days added). Cleared when the page goes. Outside the
 * layout (no <main> around), or with no header high (jsdom), it sets nothing.
 */
export function useDayHeaderHeight(
  list: () => HTMLElement | null | undefined,
  changes: () => unknown = () => null,
): void {
  let main: HTMLElement | null = null
  let observer: ResizeObserver | null = null
  let watched: HTMLElement | null = null

  function measure() {
    const el = list()
    main = el?.closest('main') ?? main
    if (!el || !main) return
    let tallest = 0
    for (const header of el.querySelectorAll<HTMLElement>('[data-day-header]')) {
      tallest = Math.max(tallest, header.offsetHeight)
    }
    if (tallest > 0) main.style.setProperty('--day-header-height', `${tallest}px`)
    else main.style.removeProperty('--day-header-height')
  }

  watch(
    [list, changes],
    ([el]) => {
      if (el !== watched) {
        observer?.disconnect()
        watched = el ?? null
        if (el && typeof ResizeObserver !== 'undefined') {
          observer ??= new ResizeObserver(measure)
          observer.observe(el)
        }
      }
      measure()
    },
    { flush: 'post', immediate: true },
  )
  onBeforeUnmount(() => {
    observer?.disconnect()
    main?.style.removeProperty('--day-header-height')
  })
}
