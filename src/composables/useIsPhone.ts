import { onScopeDispose, readonly, ref, type Ref } from 'vue'
import { MOBILE_BREAKPOINT } from '@/stores/layout'

/** Below Tailwind's `md`: what `md:` classes call a phone (CLAUDE.md, "One phone width"). */
const PHONE_QUERY = `(max-width: ${MOBILE_BREAKPOINT - 0.02}px)`

/**
 * Whether the window is phone-wide, kept current as it is resized. For layouts that differ in
 * their DOM, not only in CSS (the transaction dialog's fields). False without `matchMedia`.
 * Cleans up with its effect scope.
 */
export function useIsPhone(): Readonly<Ref<boolean>> {
  const query = typeof window.matchMedia === 'function' ? window.matchMedia(PHONE_QUERY) : null
  const phone = ref(query?.matches ?? false)
  if (query) {
    const onChange = (e: { matches: boolean }) => {
      phone.value = e.matches
    }
    query.addEventListener('change', onChange)
    onScopeDispose(() => query.removeEventListener('change', onChange))
  }
  return readonly(phone)
}
