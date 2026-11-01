import { onScopeDispose, readonly, ref, type Ref } from 'vue'

/**
 * The part of the page the user sees, kept current: `height` shrinks when a phone's keyboard
 * opens (the layout viewport, which `100dvh` and fixed elements follow, does not), and `offsetTop`
 * is how far the browser scrolled it down to show the focused field. For a full-screen dialog
 * whose footer must sit on the keyboard (the transaction dialog, UX1). `height` is null without
 * `window.visualViewport`. Cleans up with its effect scope.
 */
export function useVisualViewport(): {
  height: Readonly<Ref<number | null>>
  offsetTop: Readonly<Ref<number>>
} {
  const viewport = window.visualViewport ?? null
  const height = ref<number | null>(viewport?.height ?? null)
  const offsetTop = ref(viewport?.offsetTop ?? 0)
  if (viewport) {
    const read = () => {
      height.value = viewport.height
      offsetTop.value = viewport.offsetTop
    }
    viewport.addEventListener('resize', read)
    viewport.addEventListener('scroll', read)
    onScopeDispose(() => {
      viewport.removeEventListener('resize', read)
      viewport.removeEventListener('scroll', read)
    })
  }
  return { height: readonly(height), offsetTop: readonly(offsetTop) }
}
