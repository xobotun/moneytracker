import { onBeforeUnmount, onMounted } from 'vue'

/**
 * A page's pinned header (a sticky toolbar at the top of the layout's
 * <main>, marked `data-pinned`): keeps the header's height in <main>'s
 * `--pinned-height`, which main.css gives everything else in <main> as its
 * scroll margin — so a control reached with Tab or Shift+Tab is scrolled to
 * below the header, not left under it. (Not <main>'s scroll padding: that
 * would count the header's own controls as covered, and focusing the search
 * box would scroll the list.) Measured on mount and whenever the header
 * changes size (it wraps on a narrow screen and grows with chips); cleared
 * when the page goes, as other pages pin nothing. Outside the layout (no
 * <main> around) it does nothing.
 */
export function usePinnedHeader(header: () => HTMLElement | null | undefined): void {
  let main: HTMLElement | null = null
  let observer: ResizeObserver | null = null

  function measure() {
    const el = header()
    main = el?.closest('main') ?? null
    if (el && main) main.style.setProperty('--pinned-height', `${el.offsetHeight}px`)
  }

  onMounted(() => {
    measure()
    const el = header()
    if (el && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure)
      observer.observe(el)
    }
  })
  onBeforeUnmount(() => {
    observer?.disconnect()
    main?.style.removeProperty('--pinned-height')
  })
}
